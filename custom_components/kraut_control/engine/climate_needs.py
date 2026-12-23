"""Pure thermal/moisture need analysis, transition feedforward, and VPD headroom."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Final

from ..const import (
    DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES,
    DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES,
    DEFAULT_TRANSITION_WINDOW_MINUTES,
    DEFAULT_VENT_TEMP_DEADBAND_C,
)
from .models import (
    GrowthPhase,
    PriorityTier,
    RangeBand,
    SafetyEvent,
    ZoneKind,
    is_vpd_control_active,
)
from .psychrometrics import (
    compute_psychrometrics,
    does_intake_worsen_dryness,
    estimate_rh_at_temperature_pct,
    evaluate_ventilation_feasibility,
    rh_pct_for_leaf_vpd,
)
from .tick_status import TickContext, resolve_transition_temp_band
from .timers import (
    STABILITY_MOLD_PENALTY_PER_RH,
    STABILITY_TEMP_PENALTY_PER_C,
    STABILITY_VPD_PENALTY_PER_KPA,
)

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


@dataclass(frozen=True, slots=True)
class ClimateNeeds:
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


def has_split_photoperiod(ctx: TickContext) -> bool:
    """Return True when the active targets alternate between lit and dark windows."""
    targets = ctx.snapshot.targets
    return not targets.lock_light_off and 0.0 < targets.hours_on < 24.0


def transition_feedforward_suppression(
    ctx: TickContext,
    *,
    t_tent: float | None,
    temp_err: float,
    high_temp_override: bool,
) -> tuple[bool, bool]:
    """Suppress post-lights-on heating and post-lights-off active cooling while lamp heat shifts."""
    if (
        not has_split_photoperiod(ctx)
        or t_tent is None
        or not ctx.snapshot.targets.control_temperature
    ):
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
    cold_abort = (
        t_tent is not None and t_tent < targets.day_temp_c.low - _PRE_DARK_PURGE_COLD_ABORT_MARGIN_C
    )
    if not ctx.photo_win.in_pre_dark_purge or cold_abort:
        return False, False, 0.0
    if ctx.grow_metrics is None:
        return True, can_vent_dry, PRE_DARK_PURGE_FULL_RH_EXCESS_PCT
    night_t = targets.night_temp_c.midpoint
    predicted_night_rh = estimate_rh_at_temperature_pct(
        ctx.grow_metrics.air_temp_c,
        ctx.grow_metrics.relative_humidity_pct,
        night_t,
    )
    if targets.control_rh:
        rh_ceiling = targets.target_rh_pct.high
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
    if (
        blocked
        or not vpd_active
        or t_tent is None
        or temp_err != 0.0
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
        cool_err = max(0.0, t_tent - (temp_band.low + VPD_HEADROOM_MARGIN_C))
        return False, True, round(cool_err, 3)
    return False, False, 0.0


def evaluate_climate_needs(
    ctx: TickContext,
    *,
    has_exhaust: bool,
    has_heater: bool,
    safety_events: list[SafetyEvent],
) -> ClimateNeeds:
    """Evaluate thermal/moisture errors, mold/AKF ceilings, and passive ventilation feasibility."""
    snapshot = ctx.snapshot
    cfg = snapshot.config
    targets = snapshot.targets
    temp_band = resolve_transition_temp_band(
        targets,
        is_lights_on=ctx.photo_win.is_lights_on,
        minutes_into_period=ctx.photo_win.minutes_into_period,
    )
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

    base_temp_err = (
        temp_band.signed_error(t_tent)
        if (t_tent is not None and targets.control_temperature)
        else 0.0
    )
    if thermal_emergency:
        # Under vertical stratification, canopy thermal_temp_c can breach P1/P0 while fused
        # t_tent remains in band; drive cooling error from the hotter thermal channel so exhaust,
        # cooler, and Lung-Room AC engage together with light dimming/shutoff.
        thermal_ref_high = (
            temp_band.high if targets.control_temperature else cfg.thermal_dim_start_c
        )
        thermal_over_band = (
            max(0.0, thermal_temp_c - thermal_ref_high) if thermal_temp_c is not None else 0.0
        )
        temp_err = max(base_temp_err, thermal_over_band)
    else:
        temp_err = base_temp_err
    vpd_active = is_vpd_control_active(
        is_lights_on=ctx.photo_win.is_lights_on,
        phase=targets.phase,
        target_vpd=targets.target_leaf_vpd_kpa,
        vpd_control_24h=targets.vpd_control_24h,
    )
    vpd_err = (
        targets.target_leaf_vpd_kpa.signed_error(ctx.grow_metrics.leaf_vpd_kpa)
        if (ctx.grow_metrics is not None and vpd_active and targets.target_leaf_vpd_kpa is not None)
        else 0.0
    )
    rh_deficit = (
        max(0.0, targets.target_rh_pct.low - rh_tent)
        if (rh_tent is not None and targets.control_rh)
        else 0.0
    )
    rh_excess = (
        max(0.0, rh_tent - targets.target_rh_pct.high)
        if (rh_tent is not None and targets.control_rh)
        else 0.0
    )

    need_cooling = temp_err > 0.0 or thermal_emergency
    need_heating = temp_err < 0.0 and not thermal_emergency
    # When the tent is too cold and RH is at or below target_rh.high, low VPD is a purely thermal
    # artifact — heating back to target temperature raises VPD without stripping moisture.
    rh_upper_ref = (
        targets.target_rh_pct.high if targets.control_rh else targets.effective_max_rh_pct
    )
    cold_low_vpd_only = (
        need_heating and not mold_risk and rh_tent is not None and rh_tent <= rh_upper_ref
    )
    need_drying = (
        mold_risk
        or (vpd_active and vpd_err < 0.0 and not cold_low_vpd_only)
        or (targets.control_rh and rh_tent is not None and rh_tent > targets.target_rh_pct.high)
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
        evaluate_pre_dark_purge_need(
            ctx,
            can_vent_dry=can_vent_dry,
            t_tent=t_tent,
        )
    )
    suppress_heater, suppress_cooler = transition_feedforward_suppression(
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
            or (
                not vpd_active
                and targets.control_rh
                and rh_tent is not None
                and rh_tent < targets.target_rh_pct.low
            )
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
        cool_urgency = temp_err * STABILITY_TEMP_PENALTY_PER_C
        dry_urgency = max(
            vpd_err * STABILITY_VPD_PENALTY_PER_KPA if vpd_active else 0.0,
            rh_deficit * STABILITY_MOLD_PENALTY_PER_RH,
        )
        if cool_urgency + dry_urgency > 0.0:
            cooling_vs_humidity_share = round(cool_urgency / (cool_urgency + dry_urgency), 4)

    drying_vs_thermal_share: float | None = None
    if need_drying and not mold_risk and (need_heating or (need_cooling and can_vent_heat)):
        humid_urgency = max(
            abs(min(0.0, vpd_err)) * STABILITY_VPD_PENALTY_PER_KPA if vpd_active else 0.0,
            rh_excess * STABILITY_MOLD_PENALTY_PER_RH,
        )
        thermal_urgency = abs(temp_err) * STABILITY_TEMP_PENALTY_PER_C
        if humid_urgency + thermal_urgency > 0.0:
            drying_vs_thermal_share = round(humid_urgency / (humid_urgency + thermal_urgency), 4)

    # Use warm Lung-Room intake to passively heat a cold tent unless intake worsens high RH.
    passive_heat_allowed = (
        need_heating and can_vent_heat and not mold_risk and not (need_drying and not can_vent_dry)
    )
    passive_heat_sufficient = (
        passive_heat_allowed
        and lung_temp_c is not None
        and lung_temp_c >= temp_band.low + _PASSIVE_HEAT_AUTHORITY_MARGIN_C
    )
    # Use in-band temperature headroom to nudge Leaf VPD before moving moisture.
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
    vpd_headroom_warm, vpd_headroom_cool, vpd_headroom_cool_err = evaluate_vpd_temp_headroom(
        vpd_active=vpd_active,
        t_tent=t_tent,
        rh_tent=rh_tent,
        temp_band=temp_band,
        temp_err=temp_err,
        vpd_err=vpd_err,
        target_rh_low=targets.target_rh_pct.low if targets.control_rh else 0.0,
        target_rh_high=rh_upper_ref,
        can_vent_cool=can_vent_cool,
        intake_worsens_dryness=vpd_headroom_intake_dry,
        has_heat_source=has_heater or can_vent_heat or ctx.photo_win.is_lights_on,
        heater_headroom_latched=has_heater
        and snapshot.counters.climate_loop.heater_latched
        and not can_vent_heat,
        blocked=(
            not targets.control_temperature
            or mold_risk
            or akf_ceiling_hit
            or pre_dark_purge_active
            or high_temp_override
            or ctx.light_decision.thermal_shutoff_active
        ),
    )

    return ClimateNeeds(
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
