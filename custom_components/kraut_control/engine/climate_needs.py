"""Pure thermal/moisture need analysis, transition feedforward, and VPD headroom."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Final

from ..coercion import finite_or, strict_finite_float
from ..const import (
    DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES,
    DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES,
    DEFAULT_TRANSITION_WINDOW_MINUTES,
    DEFAULT_VENT_TEMP_DEADBAND_C,
    STABILITY_MOLD_PENALTY_PER_RH,
    STABILITY_TEMP_PENALTY_PER_C,
    STABILITY_VPD_PENALTY_PER_KPA,
)
from .models import (
    GrowthPhase,
    PriorityTier,
    RangeBand,
    SafetyEvent,
    VentilationFeasibility,
    ZoneKind,
)
from .psychrometrics import (
    compute_psychrometrics,
    does_intake_worsen_dryness,
    estimate_rh_at_temperature_pct,
    evaluate_ventilation_feasibility,
    rh_pct_for_leaf_vpd,
)
from .tick_status import TickContext, compute_climate_errors, resolve_transition_temp_band

PRE_DARK_PURGE_FULL_RH_EXCESS_PCT: Final = 10.0
VPD_HEADROOM_MARGIN_C: Final = 0.1
VPD_HEADROOM_HEATER_RELEASE_OFFSET_C: Final = 0.15

_SUNRISE_HEATER_BYPASS_DEFICIT_C: Final = -3.0
_SUNRISE_HEATER_HARD_FLOOR_MARGIN_C: Final = 1.0
_SUNSET_COOLER_BYPASS_EXCESS_C: Final = 2.5
_LAMP_WARMUP_EXTRA_HORIZON_MINUTES: Final = 15.0
_PRE_DARK_PURGE_COLD_ABORT_MARGIN_C: Final = 0.3
_VPD_HEADROOM_MIN_BAND_WIDTH_C: Final = 0.4
_VPD_HEADROOM_ACTIVE_OFFSET_C: Final = 0.25
_PASSIVE_HEAT_AUTHORITY_MARGIN_C: Final = 0.5
_MOLD_GUARD_RELEASE_HYSTERESIS_RH_PCT: Final = 1.5
_MOLD_APPROACH_FLOOR_OFFSET_RH_PCT: Final = 2.5
_HUMIDIFIER_MOLD_BLOCK_MARGIN_RH_PCT: Final = 2.0


@dataclass(frozen=True, slots=True)
class ClimateNeeds:
    """Evaluated thermal/moisture error signals and passive ventilation authority."""

    temp_band: RangeBand
    t_tent: float | None
    rh_tent: float | None
    temp_err: float
    vpd_err: float
    vpd_control_active: bool
    rh_excess: float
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
    mold_rh_breach_pct: float | None = None
    mold_approach_excess: float = 0.0
    mold_guard_latched: bool = False
    missing_temp_pending: bool = False


@dataclass(frozen=True, slots=True)
class _MoldEvaluation:
    """Resolved P1 mold/AKF status, worst-case RH, breach excess, and active-control latch."""

    mold_risk: bool
    akf_ceiling_hit: bool
    mold_rh: float | None
    mold_rh_breach_pct: float | None
    mold_guard_latched: bool


@dataclass(frozen=True, slots=True)
class _VentAuthority:
    """Physical air-exchange feasibility separate from asymptotic PI authority floors."""

    can_vent_cool: bool
    can_vent_heat: bool
    can_vent_dry: bool
    cooling_gradient_exhausted: bool
    drying_gradient_exhausted: bool


def _urgency_share(primary: float, secondary: float) -> float | None:
    """Return ``primary / (primary + secondary)`` rounded to 4 decimals when finite and > 0."""
    total = primary + secondary
    if not math.isfinite(total) or total <= 0.0:
        return None
    return round(primary / total, 4)


def _evaluate_mold_risk(
    ctx: TickContext,
    *,
    rh_tent: float | None,
    safety_events: list[SafetyEvent],
) -> _MoldEvaluation:
    """Evaluate P1 mold/condensation risk, release hysteresis, and AKF ceiling across probes."""
    targets = ctx.snapshot.targets
    gb = ctx.snapshot.growbox
    grow_metrics = ctx.grow_metrics
    grow_rh = (
        strict_finite_float(grow_metrics.relative_humidity_pct)
        if grow_metrics is not None
        else None
    )
    # Decouple pure RH mold/AKF ceilings from grow_metrics so a temperature-sensor dropout
    # never blinds P1 mold protection; dew-point condensation still requires full psychrometrics.
    rh_candidates = [
        v
        for v in (
            grow_rh if grow_rh is not None else rh_tent,
            strict_finite_float(gb.mold_relative_humidity_pct),
        )
        if v is not None
    ]
    mold_rh = max(rh_candidates) if rh_candidates else None
    mold_condensation = False
    if grow_metrics is not None:
        # P1 mold/dew-point always evaluates worst-case across canopy + lower (never less
        # conservative than fused grow_metrics regardless of P3 fusion_strategy).
        mold_condensation = grow_metrics.condensation_risk
        air_temp = strict_finite_float(grow_metrics.air_temp_c)
        leaf_temp = strict_finite_float(grow_metrics.leaf_temp_c)
        if (
            not mold_condensation
            and mold_rh is not None
            and air_temp is not None
            and leaf_temp is not None
        ):
            gb_mold_temp = strict_finite_float(gb.mold_temperature_c)
            mold_temp = min(air_temp, gb_mold_temp) if gb_mold_temp is not None else air_temp
            if grow_rh is None or mold_rh > grow_rh or mold_temp < air_temp:
                leaf_delta = leaf_temp - air_temp
                mold_psych = compute_psychrometrics(
                    mold_temp,
                    mold_rh,
                    leaf_temp_c=min(mold_temp, mold_temp + leaf_delta),
                    min_dew_point_spread_c=targets.min_dew_point_spread_c,
                )
                mold_condensation = mold_psych.condensation_risk

    is_active_control = ctx.snapshot.operating_mode.is_active_control
    prev_latched = is_active_control and ctx.snapshot.counters.climate_loop.mold_guard_latched
    rh_breach = mold_rh is not None and mold_rh > targets.effective_max_rh_pct
    release_floor = targets.effective_max_rh_pct - _MOLD_GUARD_RELEASE_HYSTERESIS_RH_PCT
    latch_hold = prev_latched and mold_rh is not None and mold_rh > release_floor
    mold_risk = mold_condensation or rh_breach or latch_hold
    akf_ceiling_hit = targets.akf_rh_cap_active and rh_breach
    mold_guard_latched = mold_risk and is_active_control
    # Fail closed to None on condensation or missing RH so P1 purge stays at full authority.
    mold_rh_breach_pct = (
        round(mold_rh - targets.effective_max_rh_pct, 3)
        if (mold_risk and not mold_condensation and mold_rh is not None)
        else None
    )
    if mold_risk and targets.phase in (GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING):
        safety_events.append(
            SafetyEvent(
                code="botrytis_mold_ceiling",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="high_humidity_or_dew_point_mold_guard",
            )
        )
    return _MoldEvaluation(
        mold_risk=mold_risk,
        akf_ceiling_hit=akf_ceiling_hit,
        mold_rh=mold_rh,
        mold_rh_breach_pct=mold_rh_breach_pct,
        mold_guard_latched=mold_guard_latched,
    )


def _evaluate_vent_authority(
    feasibility: VentilationFeasibility | None,
    *,
    has_exhaust: bool,
    thermal_emergency: bool,
    thermal_temp_c: float | None,
    lung_temp_c: float | None,
) -> _VentAuthority:
    """Resolve passive exhaust feasibility separate from asymptotic PI authority floors."""
    # Without lung-room sensors on an axis, assume exhaust can help rather than stall.
    # Keep physical feasibility (can_vent_*) separate from the asymptotic authority floor
    # (*_gradient_exhausted) so the P-term holds steady airflow instead of dropping to
    # min_exhaust, while freezing PI windup and triggering appliance/room assist.
    if not has_exhaust:
        return _VentAuthority(
            can_vent_cool=False,
            can_vent_heat=False,
            can_vent_dry=False,
            cooling_gradient_exhausted=True,
            drying_gradient_exhausted=True,
        )
    if feasibility is None or not feasibility.temp_axis_known:
        can_vent_cool = True
        can_vent_heat = False
        cooling_gradient_exhausted = False
    else:
        can_vent_cool = feasibility.can_cool_target or (
            thermal_emergency
            and thermal_temp_c is not None
            and lung_temp_c is not None
            and lung_temp_c < thermal_temp_c - DEFAULT_VENT_TEMP_DEADBAND_C
        )
        can_vent_heat = feasibility.can_heat_target
        cooling_gradient_exhausted = not can_vent_cool or feasibility.cooling_authority_exhausted

    if feasibility is None or not feasibility.humidity_axis_known:
        can_vent_dry = True
        drying_gradient_exhausted = False
    else:
        can_vent_dry = feasibility.can_dehumidify_target
        drying_gradient_exhausted = not can_vent_dry or feasibility.drying_authority_exhausted

    return _VentAuthority(
        can_vent_cool=can_vent_cool,
        can_vent_heat=can_vent_heat,
        can_vent_dry=can_vent_dry,
        cooling_gradient_exhausted=cooling_gradient_exhausted,
        drying_gradient_exhausted=drying_gradient_exhausted,
    )


def _intake_worsens_dryness(ctx: TickContext, *, vpd_active: bool) -> bool:
    """Return True when pulling Lung-Room air worsens tent dryness (fails closed if unknown)."""
    if ctx.grow_metrics is None or ctx.lung_metrics is None:
        return True
    target_vpd = ctx.snapshot.targets.target_leaf_vpd_kpa
    return does_intake_worsen_dryness(
        tent_temp_c=ctx.grow_metrics.air_temp_c,
        tent_rh_pct=ctx.grow_metrics.relative_humidity_pct,
        tent_leaf_temp_c=ctx.grow_metrics.leaf_temp_c,
        source_temp_c=ctx.lung_metrics.air_temp_c,
        source_rh_pct=ctx.lung_metrics.relative_humidity_pct,
        vpd_active=vpd_active,
        target_vpd_high_kpa=target_vpd.high if target_vpd is not None else None,
    )


def transition_feedforward_suppression(
    ctx: TickContext,
    *,
    t_tent: float | None,
    temp_err: float,
    high_temp_override: bool,
) -> tuple[bool, bool]:
    """Suppress post-lights-on heating and post-lights-off active cooling while lamp heat shifts."""
    safe_temp = strict_finite_float(t_tent)
    mins = ctx.photo_win.minutes_into_period
    if (
        not ctx.snapshot.targets.is_split_photoperiod
        or safe_temp is None
        or not ctx.snapshot.targets.control_temperature
        or not math.isfinite(temp_err)
        or not math.isfinite(mins)
        or mins < 0.0
    ):
        return False, False
    snapshot = ctx.snapshot
    targets = snapshot.targets
    cfg = snapshot.config

    if ctx.photo_win.is_lights_on:
        # Bypass hold if error vs. interpolated band is large or tent falls below night hard floor.
        hard_cold_bypass = temp_err < _SUNRISE_HEATER_BYPASS_DEFICIT_C or (
            safe_temp < targets.night_temp_c.low - _SUNRISE_HEATER_HARD_FLOOR_MARGIN_C
        )
        if hard_cold_bypass:
            return False, False
        ramp_minutes = cfg.sunrise_ramp_minutes if math.isfinite(cfg.sunrise_ramp_minutes) else 0.0
        hold_minutes = max(0.0, ramp_minutes) + DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES
        if mins < hold_minutes:
            return True, False
        learned_rise = strict_finite_float(snapshot.counters.lamp_warmup_rise_c)
        warmup_horizon = max(
            DEFAULT_TRANSITION_WINDOW_MINUTES,
            hold_minutes + _LAMP_WARMUP_EXTRA_HORIZON_MINUTES,
        )
        if learned_rise is not None and learned_rise > 0.0 and mins < warmup_horizon:
            remaining_rise = learned_rise * max(0.0, 1.0 - mins / warmup_horizon)
            if safe_temp + remaining_rise >= targets.day_temp_c.low:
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


def evaluate_pre_dark_purge_need(
    ctx: TickContext,
    *,
    can_vent_dry: bool,
    t_tent: float | None,
) -> tuple[bool, bool, float]:
    """Evaluate pre-dark night-RH risk (blocks humidifying) and dry-exhaust purge need."""
    targets = ctx.snapshot.targets
    if not targets.control_temperature:
        return False, False, 0.0
    safe_temp = strict_finite_float(t_tent)
    cold_abort = (
        safe_temp is not None
        and safe_temp < targets.day_temp_c.low - _PRE_DARK_PURGE_COLD_ABORT_MARGIN_C
    )
    if not ctx.photo_win.in_pre_dark_purge or cold_abort:
        return False, False, 0.0
    grow_metrics = ctx.grow_metrics
    if grow_metrics is None or not (
        math.isfinite(grow_metrics.air_temp_c) and math.isfinite(grow_metrics.relative_humidity_pct)
    ):
        if ctx.missing_temp_pending:
            return False, False, 0.0
        return True, can_vent_dry, PRE_DARK_PURGE_FULL_RH_EXCESS_PCT
    night_t = targets.night_temp_c.midpoint
    predicted_night_rh = estimate_rh_at_temperature_pct(
        grow_metrics.air_temp_c,
        grow_metrics.relative_humidity_pct,
        night_t,
    )
    if targets.control_rh:
        rh_ceiling = min(targets.target_rh_pct.high, targets.effective_max_rh_pct)
    elif targets.vpd_control_24h and targets.target_leaf_vpd_kpa is not None:
        # At night T_leaf converges to T_air; purge if cooldown would breach the low VPD bound.
        rh_ceiling = rh_pct_for_leaf_vpd(
            night_t,
            night_t,
            targets.target_leaf_vpd_kpa.low,
            max_rh_pct=targets.effective_max_rh_pct,
        )
    else:
        rh_ceiling = targets.effective_max_rh_pct
    rh_excess = predicted_night_rh - rh_ceiling
    if rh_excess <= 0.0:
        return False, False, 0.0
    return True, can_vent_dry, round(rh_excess, 3)


def evaluate_vpd_temp_headroom(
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
    safe_temp = strict_finite_float(t_tent)
    safe_rh = strict_finite_float(rh_tent)
    if (
        blocked
        or not vpd_active
        or safe_temp is None
        or safe_rh is None
        or temp_err != 0.0
        or not math.isfinite(vpd_err)
        or not math.isfinite(target_rh_low)
        or not math.isfinite(target_rh_high)
        or (temp_band.high - temp_band.low) < _VPD_HEADROOM_MIN_BAND_WIDTH_C
    ):
        return False, False, 0.0
    warm_cutoff_offset = (
        VPD_HEADROOM_HEATER_RELEASE_OFFSET_C
        if heater_headroom_latched
        else _VPD_HEADROOM_ACTIVE_OFFSET_C
    )
    if (
        has_heat_source
        and vpd_err < 0.0
        and safe_rh <= target_rh_high
        and safe_temp < temp_band.high - warm_cutoff_offset
    ):
        return True, False, 0.0
    if (
        vpd_err > 0.0
        and target_rh_low <= safe_rh <= target_rh_high
        and can_vent_cool
        and not intake_worsens_dryness
        and safe_temp > temp_band.low + _VPD_HEADROOM_ACTIVE_OFFSET_C
    ):
        cool_err = max(0.0, safe_temp - (temp_band.low + VPD_HEADROOM_MARGIN_C))
        return False, True, round(cool_err, 3)
    return False, False, 0.0


def _resolve_lung_feasibility(
    ctx: TickContext,
    *,
    t_tent: float | None,
    rh_tent: float | None,
) -> tuple[float | None, bool, VentilationFeasibility | None]:
    """Read Lung-Room temperature/RH and evaluate passive ventilation feasibility into the tent."""
    lung_room = ctx.snapshot.lung_room
    lung_temp_c = strict_finite_float(lung_room.temperature_c) if lung_room is not None else None
    lung_rh_pct = (
        strict_finite_float(lung_room.relative_humidity_pct) if lung_room is not None else None
    )
    lung_temp_unknown = lung_room is not None and lung_temp_c is None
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
    return lung_temp_c, lung_temp_unknown, feasibility


def _evaluate_moisture_needs(
    ctx: TickContext,
    *,
    rh_tent: float | None,
    mold_rh: float | None,
    mold_approach_excess: float,
    rh_excess: float,
    rh_deficit: float,
    vpd_active: bool,
    vpd_err: float,
    need_heating: bool,
    mold_risk: bool,
    akf_ceiling_hit: bool,
    pre_dark_humidity_risk: bool,
) -> tuple[bool, bool]:
    """Evaluate mutually coherent ``(need_drying, need_humidifying)`` moisture demands."""
    targets = ctx.snapshot.targets
    # When the tent is too cold and RH is at or below target_rh.high, low VPD is a purely thermal
    # artifact — heating back to target temperature raises VPD without stripping moisture.
    cold_low_vpd_only = need_heating and not mold_risk and rh_tent is not None and rh_excess == 0.0
    need_drying = (
        mold_risk
        or (vpd_active and vpd_err < 0.0 and not cold_low_vpd_only)
        or (targets.control_rh and rh_excess > 0.0)
    )
    # Stop humidifying 2 %RH below the mold/AKF ceiling or once the P3 mold-approach ramp activates
    # so misting never fights passive drying into a P1 mold guard breach.
    near_mold_ceiling = mold_approach_excess > 0.0 or (
        mold_rh is not None
        and mold_rh >= targets.effective_max_rh_pct - _HUMIDIFIER_MOLD_BLOCK_MARGIN_RH_PCT
    )
    need_humidifying = (
        not mold_risk
        and not akf_ceiling_hit
        and not near_mold_ceiling
        and not pre_dark_humidity_risk
        and not need_drying
        and ((vpd_active and vpd_err > 0.0) or (not vpd_active and rh_deficit > 0.0))
    )
    return need_drying, need_humidifying


def _evaluate_conflict_urgency_shares(
    ctx: TickContext,
    *,
    need_cooling: bool,
    need_heating: bool,
    need_drying: bool,
    need_humidifying: bool,
    mold_risk: bool,
    high_temp_override: bool,
    can_vent_heat: bool,
    temp_err: float,
    vpd_active: bool,
    vpd_err: float,
    rh_excess: float,
    rh_deficit: float,
) -> tuple[float | None, float | None]:
    """Compute relative urgency shares when cooling/humidifying or drying/thermal axes compete."""
    cooling_vs_humidity_share: float | None = None
    if (
        need_cooling
        and need_humidifying
        and not high_temp_override
        and not ctx.light_decision.thermal_shutoff_active
    ):
        cool_urgency = temp_err * STABILITY_TEMP_PENALTY_PER_C
        # Match the active moisture trigger axis so crossing vpd_err == 0 never steps on rh_deficit.
        dry_urgency = (
            vpd_err * STABILITY_VPD_PENALTY_PER_KPA
            if vpd_active
            else rh_deficit * STABILITY_MOLD_PENALTY_PER_RH
        )
        cooling_vs_humidity_share = _urgency_share(cool_urgency, dry_urgency)

    drying_vs_thermal_share: float | None = None
    if need_drying and not mold_risk and (need_heating or (need_cooling and can_vent_heat)):
        humid_urgency = max(
            abs(min(0.0, vpd_err)) * STABILITY_VPD_PENALTY_PER_KPA if vpd_active else 0.0,
            rh_excess * STABILITY_MOLD_PENALTY_PER_RH,
        )
        thermal_urgency = abs(temp_err) * STABILITY_TEMP_PENALTY_PER_C
        drying_vs_thermal_share = _urgency_share(humid_urgency, thermal_urgency)

    return cooling_vs_humidity_share, drying_vs_thermal_share


def _evaluate_intake_and_headroom(
    ctx: TickContext,
    *,
    temp_band: RangeBand,
    t_tent: float | None,
    rh_tent: float | None,
    temp_err: float,
    vpd_active: bool,
    vpd_err: float,
    mold_risk: bool,
    akf_ceiling_hit: bool,
    mold_approach_excess: float,
    high_temp_override: bool,
    pre_dark_humidity_risk: bool,
    need_cooling: bool,
    need_drying: bool,
    need_humidifying: bool,
    vent: _VentAuthority,
    has_heater: bool,
) -> tuple[bool, bool, bool, float]:
    """Evaluate intake-dryness impact and in-band VPD thermal headroom opportunities."""
    targets = ctx.snapshot.targets
    rh_upper_ref = (
        targets.target_rh_pct.high if targets.control_rh else targets.effective_max_rh_pct
    )
    # Block VPD headroom whenever pre-dark night-RH risk or P3 mold-approach drying is active
    # so retain_for_heating never pins exhaust at min while a probe climbs toward the mold ceiling.
    headroom_blocked = (
        not targets.control_temperature
        or mold_risk
        or akf_ceiling_hit
        or mold_approach_excess > 0.0
        or pre_dark_humidity_risk
        or high_temp_override
        or ctx.light_decision.thermal_shutoff_active
    )
    need_cool_dry_check = need_cooling and need_humidifying
    need_headroom_cool_check = (
        not headroom_blocked
        and not need_drying
        and vpd_active
        and temp_err == 0.0
        and vpd_err > 0.0
        and vent.can_vent_cool
    )
    intake_dry_result = (
        _intake_worsens_dryness(ctx, vpd_active=vpd_active)
        if (need_cool_dry_check or need_headroom_cool_check)
        else True
    )
    intake_worsens_dryness = intake_dry_result if need_cool_dry_check else False
    # Use in-band temperature headroom to nudge Leaf VPD before moving moisture.
    vpd_headroom_warm, vpd_headroom_cool, vpd_headroom_cool_err = evaluate_vpd_temp_headroom(
        vpd_active=vpd_active,
        t_tent=t_tent,
        rh_tent=rh_tent,
        temp_band=temp_band,
        temp_err=temp_err,
        vpd_err=vpd_err,
        target_rh_low=targets.target_rh_pct.low if targets.control_rh else 0.0,
        target_rh_high=rh_upper_ref,
        can_vent_cool=vent.can_vent_cool,
        intake_worsens_dryness=intake_dry_result,
        has_heat_source=has_heater or vent.can_vent_heat or ctx.photo_win.is_lights_on,
        heater_headroom_latched=has_heater
        and ctx.snapshot.counters.climate_loop.heater_latched
        and not vent.can_vent_heat,
        blocked=headroom_blocked,
    )
    return intake_worsens_dryness, vpd_headroom_warm, vpd_headroom_cool, vpd_headroom_cool_err


def evaluate_climate_needs(
    ctx: TickContext,
    *,
    has_exhaust: bool,
    has_heater: bool,
    safety_events: list[SafetyEvent],
) -> ClimateNeeds:
    """Evaluate thermal/moisture errors, mold/AKF ceilings, and passive ventilation feasibility."""
    snapshot = ctx.snapshot
    temp_band = resolve_transition_temp_band(
        snapshot.targets,
        is_lights_on=ctx.photo_win.is_lights_on,
        minutes_into_period=ctx.photo_win.minutes_into_period,
    )
    t_tent = strict_finite_float(snapshot.growbox.temperature_c)
    rh_tent = strict_finite_float(snapshot.growbox.relative_humidity_pct)
    lung_temp_c, lung_temp_unknown, feasibility = _resolve_lung_feasibility(
        ctx,
        t_tent=t_tent,
        rh_tent=rh_tent,
    )
    mold = _evaluate_mold_risk(
        ctx,
        rh_tent=rh_tent,
        safety_events=safety_events,
    )
    mold_risk = mold.mold_risk
    akf_ceiling_hit = mold.akf_ceiling_hit
    errors = compute_climate_errors(
        snapshot,
        ctx.grow_metrics,
        is_lights_on=ctx.photo_win.is_lights_on,
        temp_band=temp_band,
        thermal_dimming_active=ctx.light_decision.thermal_dimming_active,
        thermal_shutoff_active=ctx.light_decision.thermal_shutoff_active,
        use_raw_growbox_fallback=True,
    )
    thermal_temp_c = strict_finite_float(errors.thermal_temp_c)
    high_temp_override = errors.high_temp_override
    thermal_emergency = errors.thermal_emergency
    temp_err = finite_or(errors.temp_err, 0.0)
    vpd_active = errors.vpd_active
    vpd_err = finite_or(errors.vpd_err, 0.0)
    rh_deficit = finite_or(errors.rh_deficit, 0.0)
    rh_excess = finite_or(errors.rh_excess, 0.0)

    need_cooling = temp_err > 0.0 or thermal_emergency
    need_heating = temp_err < 0.0 and not thermal_emergency
    vent = _evaluate_vent_authority(
        feasibility,
        has_exhaust=has_exhaust,
        thermal_emergency=thermal_emergency,
        thermal_temp_c=thermal_temp_c,
        lung_temp_c=lung_temp_c,
    )
    targets = snapshot.targets
    mold_approach_floor = min(
        targets.effective_max_rh_pct - _MOLD_GUARD_RELEASE_HYSTERESIS_RH_PCT,
        max(
            targets.target_rh_pct.high if targets.control_rh else 0.0,
            targets.effective_max_rh_pct - _MOLD_APPROACH_FLOOR_OFFSET_RH_PCT,
        ),
    )
    mold_approach_excess = (
        round(max(0.0, mold.mold_rh - mold_approach_floor), 3)
        if (not mold_risk and vent.can_vent_dry and mold.mold_rh is not None)
        else 0.0
    )
    pre_dark_humidity_risk, pre_dark_purge_active, pre_dark_purge_rh_excess = (
        evaluate_pre_dark_purge_need(
            ctx,
            can_vent_dry=vent.can_vent_dry,
            t_tent=t_tent,
        )
    )
    suppress_heater, suppress_cooler = transition_feedforward_suppression(
        ctx,
        t_tent=t_tent,
        temp_err=temp_err,
        high_temp_override=high_temp_override,
    )
    need_drying, need_humidifying = _evaluate_moisture_needs(
        ctx,
        rh_tent=rh_tent,
        mold_rh=mold.mold_rh,
        mold_approach_excess=mold_approach_excess,
        rh_excess=rh_excess,
        rh_deficit=rh_deficit,
        vpd_active=vpd_active,
        vpd_err=vpd_err,
        need_heating=need_heating,
        mold_risk=mold_risk,
        akf_ceiling_hit=akf_ceiling_hit,
        pre_dark_humidity_risk=pre_dark_humidity_risk,
    )
    intake_worsens_dryness, vpd_headroom_warm, vpd_headroom_cool, vpd_headroom_cool_err = (
        _evaluate_intake_and_headroom(
            ctx,
            temp_band=temp_band,
            t_tent=t_tent,
            rh_tent=rh_tent,
            temp_err=temp_err,
            vpd_active=vpd_active,
            vpd_err=vpd_err,
            mold_risk=mold_risk,
            akf_ceiling_hit=akf_ceiling_hit,
            mold_approach_excess=mold_approach_excess,
            high_temp_override=high_temp_override,
            pre_dark_humidity_risk=pre_dark_humidity_risk,
            need_cooling=need_cooling,
            need_drying=need_drying,
            need_humidifying=need_humidifying,
            vent=vent,
            has_heater=has_heater,
        )
    )
    cooling_vs_humidity_share, drying_vs_thermal_share = _evaluate_conflict_urgency_shares(
        ctx,
        need_cooling=need_cooling,
        need_heating=need_heating,
        need_drying=need_drying,
        need_humidifying=need_humidifying,
        mold_risk=mold_risk,
        high_temp_override=high_temp_override,
        can_vent_heat=vent.can_vent_heat,
        temp_err=temp_err,
        vpd_active=vpd_active,
        vpd_err=vpd_err,
        rh_excess=rh_excess,
        rh_deficit=rh_deficit,
    )

    # Use warm Lung-Room intake to passively heat a cold tent unless intake worsens high RH.
    passive_heat_allowed = (
        need_heating
        and vent.can_vent_heat
        and not mold_risk
        and not (need_drying and not vent.can_vent_dry)
    )
    passive_heat_sufficient = (
        passive_heat_allowed
        and lung_temp_c is not None
        and lung_temp_c >= temp_band.low + _PASSIVE_HEAT_AUTHORITY_MARGIN_C
    )

    return ClimateNeeds(
        temp_band=temp_band,
        t_tent=t_tent,
        rh_tent=rh_tent,
        temp_err=temp_err,
        vpd_err=vpd_err,
        vpd_control_active=vpd_active,
        rh_excess=rh_excess,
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
        can_vent_cool=vent.can_vent_cool,
        can_vent_heat=vent.can_vent_heat,
        can_vent_dry=vent.can_vent_dry,
        cooling_gradient_exhausted=vent.cooling_gradient_exhausted,
        drying_gradient_exhausted=vent.drying_gradient_exhausted,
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
        mold_rh_breach_pct=mold.mold_rh_breach_pct,
        mold_approach_excess=mold_approach_excess,
        mold_guard_latched=mold.mold_guard_latched,
        missing_temp_pending=ctx.missing_temp_pending,
    )
