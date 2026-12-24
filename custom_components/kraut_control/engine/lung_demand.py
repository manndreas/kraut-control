"""Pure Lung-Room demand generation, outdoor feasibility, and thermal gain learning."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

from ..const import (
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_CO2_DEPLETION_PPM,
    DEFAULT_CO2_HIGH_PPM,
    DEFAULT_CO2_VENT_BOOST_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_LUNG_COOL_GAIN_C_PER_C,
    DEFAULT_LUNG_COOL_MAX_OFFSET_C,
    DEFAULT_LUNG_COOL_STEP_C_PER_10MIN,
    DEFAULT_LUNG_COOL_TRIGGER_ERR_C,
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_ROOM_TO_TENT_GAIN,
    DEFAULT_ROOM_TO_TENT_GAIN_EMA_ALPHA,
    DEFAULT_ROOM_TO_TENT_GAIN_MIN_ROOM_DELTA_C,
    MAX_ROOM_TO_TENT_GAIN,
    MIN_ROOM_TO_TENT_GAIN,
    RECOVERY_FROST_SHUTOFF_TEMP_C,
    RECOVERY_UNHEATED_CHILL_MARGIN_C,
)
from .capacity import room_assist_saturation_key
from .models import (
    ActuatorRole,
    GrowthPhase,
    LungRoomDemand,
    OperatingMode,
    PriorityTier,
    PsychrometricMetrics,
    RangeBand,
    SafetyEvent,
    TickSnapshot,
    VentilationFeasibility,
    VentilationRecoveryType,
    ZoneKind,
)
from .photoperiod import is_time_in_window
from .psychrometrics import (
    estimate_rh_at_temperature_pct,
    evaluate_ventilation_feasibility,
    rh_pct_for_leaf_vpd,
)


@dataclass(frozen=True, slots=True)
class LungDemandSignals:
    """Tent climate-need signals passed into ``build_lung_room_demand``."""

    growbox_id: str
    is_lights_on: bool
    lung_metrics: PsychrometricMetrics | None
    window_open: bool
    need_cooling: bool
    need_heating: bool
    need_drying: bool
    need_humidifying: bool
    mold_risk: bool
    dehum_heat_blocked: bool
    cooling_saturated: bool
    drying_saturated: bool
    high_temp_override: bool = False
    dry_cooling_constrained: bool = False
    cooling_vs_humidity_share: float | None = None
    temp_err: float = 0.0
    dt_seconds: float = 0.0
    effective_temp_band: RangeBand | None = None
    suppress_room_heat: bool = False
    suppress_room_cool: bool = False
    has_tent_heater: bool = False
    has_tent_humidifier: bool = False
    tent_humidifier_blocked: bool = False
    vpd_err: float = 0.0
    rh_deficit: float = 0.0
    co2_ppm: float | None = None


@dataclass(frozen=True, slots=True)
class LungDemandOutcome:
    """Resolved Lung-Room demand plus updated assist latches, offset, and thermal gain."""

    demand: LungRoomDemand | None
    cool_assist_latched: bool = False
    dehum_assist_latched: bool = False
    cool_setpoint_offset_c: float = 0.0
    room_to_tent_gain: float = DEFAULT_ROOM_TO_TENT_GAIN
    cool_baseline_room_temp_c: float | None = None
    cool_baseline_tent_temp_c: float | None = None
    cool_no_benefit: bool = False


def _is_cold_outdoor_blocked(
    snapshot: TickSnapshot,
    *,
    room_temp_c: float | None,
    outdoor_feas: VentilationFeasibility | None,
    room_at_or_below_min_temp: bool,
) -> bool:
    cfg = snapshot.config
    if cfg.lung_room_ventilation_recovery_type is VentilationRecoveryType.NONE or (
        outdoor_feas is not None and outdoor_feas.bypass_active
    ):
        return (
            room_at_or_below_min_temp
            and outdoor_feas is not None
            and outdoor_feas.temp_axis_known
            and outdoor_feas.can_cool_target
        )

    outdoor_temp_c = snapshot.outdoor.temperature_c if snapshot.outdoor is not None else None
    # Deep-frost shutoff protects WRG/ERV heat exchangers from icing regardless of room temp.
    # Acute P1 room_mold_breach still bypasses this in _select_desired_room_vent_pct so rooms
    # without a dedicated dehumidifier retain wall-condensation/mold protection.
    deep_frost = (
        outdoor_temp_c is not None
        and math.isfinite(outdoor_temp_c)
        and outdoor_temp_c <= RECOVERY_FROST_SHUTOFF_TEMP_C
    )
    if deep_frost:
        return True
    if not room_at_or_below_min_temp:
        return False
    # With WRG/ERV recovery, allow cold outdoor air unless unheated and chilled past margin.
    return (
        not cfg.lung_room_has_heater
        and room_temp_c is not None
        and outdoor_temp_c is not None
        and math.isfinite(outdoor_temp_c)
        and outdoor_temp_c < room_temp_c
        and room_temp_c <= (cfg.lung_room_min_temp_c - RECOVERY_UNHEATED_CHILL_MARGIN_C)
    )


_VentilationBoostAxis = Literal["mold", "dehumidify", "cool", "heat", "humidify", "co2"]


def _select_desired_room_vent_pct(
    *,
    room_mold_breach: bool,
    throttle_vent: bool,
    req_dehum: bool,
    req_cool: bool,
    req_heat: bool,
    req_hum: bool,
    req_co2_vent: bool,
    room_at_or_above_max_temp: bool,
    room_rh_near_ceiling: bool,
    cold_outdoor_blocked: bool,
    outdoor_feas: VentilationFeasibility | None,
    min_vent: float,
    max_vent: float,
) -> tuple[float | None, _VentilationBoostAxis | None]:
    if room_mold_breach and (
        outdoor_feas is None
        or not outdoor_feas.humidity_axis_known
        or outdoor_feas.can_dehumidify_target
    ):
        # P1 mold guard overrides comfort KWL ceiling up to 100%
        return 100.0, "mold"
    # P3 cooling yields to humidification throttling; P1 high_temp_override clears throttle_vent.
    if throttle_vent:
        return min_vent, None
    if (
        req_dehum
        and not cold_outdoor_blocked
        and outdoor_feas is not None
        and outdoor_feas.humidity_axis_known
        and outdoor_feas.can_dehumidify_target
    ):
        return max_vent, "dehumidify"
    if (
        req_cool
        and not cold_outdoor_blocked
        and outdoor_feas is not None
        and outdoor_feas.temp_axis_known
        and outdoor_feas.can_cool_target
    ):
        return max_vent, "cool"
    # Use free outdoor heat or moisture via KWL when safe against room limits.
    if (
        req_heat
        and not room_at_or_above_max_temp
        and outdoor_feas is not None
        and outdoor_feas.temp_axis_known
        and outdoor_feas.can_heat_target
        and not (
            room_rh_near_ceiling
            and outdoor_feas.humidity_axis_known
            and outdoor_feas.can_humidify_target
        )
    ):
        return max_vent, "heat"
    if (
        req_hum
        and not cold_outdoor_blocked
        and not req_dehum
        and outdoor_feas is not None
        and outdoor_feas.humidity_axis_known
        and outdoor_feas.can_humidify_target
    ):
        return max_vent, "humidify"
    # Gentle P3 fresh-air boost on daytime CO2 depletion or high occupied-room CO2.
    if req_co2_vent and not cold_outdoor_blocked:
        return round(max(min_vent, min(max_vent, DEFAULT_CO2_VENT_BOOST_PCT)), 1), "co2"
    return None, None


def _resolve_tent_rh_reference_for_room(
    snapshot: TickSnapshot,
    signals: LungDemandSignals,
    *,
    temp_band: RangeBand,
) -> tuple[float, float, float]:
    """Return ``(tent_ref_temp_c, tent_rh_low_pct, tent_rh_mid_pct)`` for AH projection."""
    targets = snapshot.targets
    tent_temp = snapshot.growbox.temperature_c
    ref_temp = (
        temp_band.midpoint
        if targets.control_temperature
        else (
            tent_temp
            if (tent_temp is not None and math.isfinite(tent_temp))
            else temp_band.midpoint
        )
    )
    if targets.control_rh:
        return ref_temp, targets.target_rh_pct.low, targets.target_rh_pct.midpoint
    if targets.target_leaf_vpd_kpa is not None:
        if (
            tent_temp is not None
            and snapshot.growbox.leaf_temperature_c is not None
            and math.isfinite(tent_temp)
            and math.isfinite(snapshot.growbox.leaf_temperature_c)
        ):
            leaf_delta = snapshot.growbox.leaf_temperature_c - tent_temp
        else:
            leaf_delta = (
                DEFAULT_DAY_LEAF_TEMP_OFFSET_C
                if signals.is_lights_on
                else DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
            )
        ref_leaf = ref_temp + leaf_delta
        cap = targets.effective_max_rh_pct
        rh_low = rh_pct_for_leaf_vpd(
            ref_temp, ref_leaf, targets.target_leaf_vpd_kpa.high, max_rh_pct=cap
        )
        rh_mid = rh_pct_for_leaf_vpd(
            ref_temp, ref_leaf, targets.target_leaf_vpd_kpa.midpoint, max_rh_pct=cap
        )
        return ref_temp, rh_low, rh_mid
    # Temp-only manual mode: only P1 mold/AKF protection can request room dehumidification.
    safe_low = max(30.0, targets.effective_max_rh_pct - 8.0)
    safe_mid = max(30.0, targets.effective_max_rh_pct - 5.0)
    return ref_temp, safe_low, safe_mid


def _project_room_rh_targets(
    *,
    tent_mid_temp_c: float,
    tent_rh_low_pct: float,
    tent_rh_mid_pct: float,
    room_temp_c: float | None,
    max_room_rh_pct: float,
) -> tuple[float, float]:
    """Derive AH-matched room dehumidification & humidification RH setpoints."""
    if room_temp_c is not None and math.isfinite(room_temp_c):
        projected_low = estimate_rh_at_temperature_pct(
            tent_mid_temp_c, tent_rh_low_pct, room_temp_c
        )
        projected_mid = estimate_rh_at_temperature_pct(
            tent_mid_temp_c, tent_rh_mid_pct, room_temp_c
        )
    else:
        projected_low = tent_rh_low_pct
        projected_mid = tent_rh_mid_pct
    dehum_target = round(max(30.0, min(max_room_rh_pct - 5.0, projected_low)), 1)
    # Keep humidification target >= 3% below room mold ceiling to avoid self-triggering mold guard.
    hum_target = round(max(30.0, min(max_room_rh_pct - 3.0, projected_mid)), 1)
    return dehum_target, hum_target


def _should_request_co2_vent(
    signals: LungDemandSignals,
    *,
    room_mold_breach: bool,
    cold_outdoor_blocked: bool,
    throttle_vent: bool,
) -> bool:
    """Return True when lights-on CO2 depletion or high room CO2 warrants a P3 KWL boost."""
    co2 = signals.co2_ppm
    if (
        co2 is None
        or not math.isfinite(co2)
        or signals.window_open
        or room_mold_breach
        or cold_outdoor_blocked
        or throttle_vent
    ):
        return False
    return (signals.is_lights_on and co2 < DEFAULT_CO2_DEPLETION_PPM) or co2 > DEFAULT_CO2_HIGH_PPM


def _update_room_to_tent_gain(
    *,
    prev_gain: float,
    baseline_room_temp_c: float | None,
    baseline_tent_temp_c: float | None,
    room_temp_c: float | None,
    tent_temp_c: float | None,
    cooling_active: bool,
    prev_no_cooling_benefit: bool = False,
) -> tuple[float, float | None, float | None, bool]:
    """Learn bounded ``room_to_tent_gain`` EMA from real cooling periods.

    Returns ``(next_gain, next_base_room, next_base_tent, no_cooling_benefit)``.
    """
    clamped_gain = min(MAX_ROOM_TO_TENT_GAIN, max(MIN_ROOM_TO_TENT_GAIN, prev_gain))
    if not cooling_active:
        return round(clamped_gain, 3), None, None, False
    if (
        room_temp_c is None
        or tent_temp_c is None
        or not (math.isfinite(room_temp_c) and math.isfinite(tent_temp_c))
    ):
        return round(clamped_gain, 3), None, None, prev_no_cooling_benefit

    if baseline_room_temp_c is None or baseline_tent_temp_c is None:
        return (
            round(clamped_gain, 3),
            round(room_temp_c, 2),
            round(tent_temp_c, 2),
            prev_no_cooling_benefit,
        )

    room_drop = baseline_room_temp_c - room_temp_c
    tent_drop = baseline_tent_temp_c - tent_temp_c
    if room_drop < DEFAULT_ROOM_TO_TENT_GAIN_MIN_ROOM_DELTA_C:
        # Keep no-benefit latched across ticks until tent actually starts cooling (or assist ends).
        next_no_benefit = (
            False if (prev_no_cooling_benefit and tent_drop > 0.0) else prev_no_cooling_benefit
        )
        return round(clamped_gain, 3), baseline_room_temp_c, baseline_tent_temp_c, next_no_benefit

    alpha = DEFAULT_ROOM_TO_TENT_GAIN_EMA_ALPHA
    if tent_drop > 0.0:
        observed = min(MAX_ROOM_TO_TENT_GAIN, max(MIN_ROOM_TO_TENT_GAIN, tent_drop / room_drop))
        next_gain = clamped_gain * (1.0 - alpha) + observed * alpha
        return round(next_gain, 3), round(room_temp_c, 2), round(tent_temp_c, 2), False

    # Room dropped >= 0.5 °C with zero tent cooling: nudge gain downward and latch deeper-step freeze.
    next_gain = clamped_gain * (1.0 - alpha) + MIN_ROOM_TO_TENT_GAIN * alpha
    return round(next_gain, 3), round(room_temp_c, 2), round(tent_temp_c, 2), True


def _compute_dynamic_cool_setpoint(
    *,
    base_cool_room_temp: float,
    room_min_t: float,
    room_max_t: float,
    room_temp_c: float | None,
    room_dew_point_c: float | None,
    prev_offset_c: float,
    need_cooling: bool,
    cooling_saturated: bool,
    temp_err: float,
    window_open: bool,
    dt_seconds: float,
    room_to_tent_gain: float = DEFAULT_ROOM_TO_TENT_GAIN,
    cooler_at_capacity: bool = False,
    no_cooling_benefit: bool = False,
) -> tuple[float, float]:
    """Step the Lung-Room cooling setpoint downward using learned gain & capacity guards."""
    dew_floor = (
        room_dew_point_c + DEFAULT_MIN_DEW_POINT_SPREAD_C
        if room_dew_point_c is not None
        else room_min_t
    )
    dynamic_floor = min(room_max_t, max(room_min_t, dew_floor))
    # Cap offset so pre-cooling never breaches room_min_t or room dew-point spread.
    max_effective_offset = max(
        0.0,
        min(DEFAULT_LUNG_COOL_MAX_OFFSET_C, base_cool_room_temp - dynamic_floor),
    )
    prev_offset = max(0.0, min(max_effective_offset, prev_offset_c))
    max_step = (
        DEFAULT_LUNG_COOL_STEP_C_PER_10MIN * (dt_seconds / 600.0) if dt_seconds > 0.0 else 0.0
    )

    # Freeze stepping deeper when the room cooler is already at capacity or pre-cooling
    # stopped reducing tent temperature, avoiding wasted AC energy while holding current assist.
    if (
        need_cooling
        and cooling_saturated
        and not window_open
        and temp_err >= DEFAULT_LUNG_COOL_TRIGGER_ERR_C
        and not cooler_at_capacity
        and not no_cooling_benefit
    ):
        deadband_offset = (
            max(0.0, base_cool_room_temp - room_temp_c) if room_temp_c is not None else 0.0
        )
        safe_gain = min(MAX_ROOM_TO_TENT_GAIN, max(MIN_ROOM_TO_TENT_GAIN, room_to_tent_gain))
        # High thermal coupling needs less room drop (saving AC energy); weak coupling (< 0.5)
        # tapers extra pre-cool depth so poor room-to-tent transfer doesn't slam the AC floor.
        if safe_gain >= 0.50:
            effective_slope = min(DEFAULT_LUNG_COOL_GAIN_C_PER_C, 1.0 / safe_gain)
            extra_cap = max_effective_offset
        else:
            effective_slope = DEFAULT_LUNG_COOL_GAIN_C_PER_C * (safe_gain / 0.50)
            extra_cap = min(
                max_effective_offset,
                deadband_offset
                + max(0.0, max_effective_offset - deadband_offset) * (safe_gain / 0.50),
            )
        error_target = min(
            extra_cap,
            deadband_offset + effective_slope * temp_err,
        )
        # Bridge any idle deadband above current room_temp_c without shocking the AC, then step
        # smoothly toward error_target at 0.5 °C / 10 min while exhaust stays saturated.
        effective_prev = (
            min(max_effective_offset, max(prev_offset, deadband_offset))
            if (deadband_offset > 0.0 and dt_seconds > 0.0)
            else prev_offset
        )
        new_offset = (
            min(error_target, effective_prev + max_step)
            if error_target > effective_prev
            else effective_prev
        )
    elif need_cooling and not window_open:
        new_offset = prev_offset
    else:
        new_offset = max(0.0, prev_offset - max_step)

    new_offset = round(max(0.0, min(max_effective_offset, new_offset)), 3)
    desired_cool_room_temp = round(
        min(room_max_t, max(room_min_t, base_cool_room_temp - new_offset)),
        1,
    )
    return desired_cool_room_temp, new_offset


@dataclass(frozen=True, slots=True)
class _RoomMoistureDemand:
    """Resolved room dehumidification/humidification requests, latch, and RH targets."""

    dehum_target_rh: float
    hum_target_rh: float
    req_dehum: bool
    new_dehum_latch: bool
    req_hum: bool


@dataclass(frozen=True, slots=True)
class _RoomThermalDemand:
    """Resolved room cooling/heating requests, latch, dynamic pre-cool offset, and thermal gain."""

    room_min_t: float
    room_max_t: float
    room_at_or_below_min_temp: bool
    room_at_or_above_max_temp: bool
    base_cool_room_temp: float
    desired_cool_room_temp: float
    new_cool_offset: float
    next_gain: float
    cool_baseline_room_temp_c: float | None
    cool_baseline_tent_temp_c: float | None
    cool_no_benefit: bool
    req_cool: bool
    new_cool_latch: bool
    req_heat: bool


@dataclass(frozen=True, slots=True)
class _RoomPrioritiesAndTargets:
    """Resolved per-axis priority tiers and numeric room target setpoints."""

    priority: PriorityTier
    moisture_priority: PriorityTier
    thermal_priority: PriorityTier
    ventilation_priority: PriorityTier
    target_room_temp_c: float | None
    target_room_rh_pct: float | None
    target_room_dehum_rh_pct: float | None


def _evaluate_room_moisture_demand(
    snapshot: TickSnapshot,
    signals: LungDemandSignals,
    *,
    room_temp_c: float | None,
    room_rh_pct: float | None,
    room_mold_breach: bool,
    temp_band: RangeBand,
) -> _RoomMoistureDemand:
    """Derive AH-projected room RH setpoints and dehumidification/humidification requests."""
    cfg = snapshot.config
    loop = snapshot.counters.climate_loop
    tent_ref_temp_c, tent_rh_low_pct, tent_rh_mid_pct = _resolve_tent_rh_reference_for_room(
        snapshot,
        signals,
        temp_band=temp_band,
    )
    dehum_target_rh, hum_target_rh = _project_room_rh_targets(
        tent_mid_temp_c=tent_ref_temp_c,
        tent_rh_low_pct=tent_rh_low_pct,
        tent_rh_mid_pct=tent_rh_mid_pct,
        room_temp_c=room_temp_c,
        max_room_rh_pct=cfg.lung_room_max_rh_pct,
    )

    # Latch room dehumidification assist once engaged until tent recovers or room hits target
    # so the room dehumidifier does not flap across the 0.6 g/m³ gradient boundary.
    req_dehum_base = (
        room_mold_breach
        or signals.mold_risk
        or (
            signals.need_drying
            and (
                signals.drying_saturated
                or (
                    # Delegate heat-blocked tent drying only if room air is not already drier.
                    signals.dehum_heat_blocked
                    and (room_rh_pct is None or room_rh_pct >= dehum_target_rh)
                )
            )
        )
    )
    dehum_latch_hold = (
        loop.lung_dehum_assist_latched
        and signals.need_drying
        and not signals.window_open
        and (room_rh_pct is None or room_rh_pct > dehum_target_rh)
    )
    req_dehum = req_dehum_base or dehum_latch_hold
    new_dehum_latch = req_dehum and not signals.window_open

    # Stage room humidification behind a tent humidifier unless blocked or deficit is large.
    tent_hum_needs_assist = (
        not signals.has_tent_humidifier
        or signals.tent_humidifier_blocked
        or signals.vpd_err >= 0.20
        or signals.rh_deficit >= 6.0
    )
    req_hum = (
        signals.need_humidifying
        and tent_hum_needs_assist
        and not room_mold_breach
        and not req_dehum
    )
    return _RoomMoistureDemand(
        dehum_target_rh=dehum_target_rh,
        hum_target_rh=hum_target_rh,
        req_dehum=req_dehum,
        new_dehum_latch=new_dehum_latch,
        req_hum=req_hum,
    )


def _evaluate_room_thermal_demand(
    snapshot: TickSnapshot,
    signals: LungDemandSignals,
    *,
    room_temp_c: float | None,
    temp_band: RangeBand,
) -> _RoomThermalDemand:
    """Update learned room-to-tent gain, dynamic pre-cool setpoint, and cool/heat staging."""
    cfg = snapshot.config
    targets = snapshot.targets
    loop = snapshot.counters.climate_loop
    lung_metrics = signals.lung_metrics

    room_min_t = cfg.lung_room_min_temp_c
    room_max_t = max(room_min_t, cfg.lung_room_max_temp_c)
    room_at_or_below_min_temp = room_temp_c is not None and room_temp_c <= room_min_t
    room_at_or_above_max_temp = room_temp_c is not None and room_temp_c >= cfg.lung_room_max_temp_c

    raw_base_cool = (
        temp_band.low - 1.5 if targets.control_temperature else cfg.thermal_dim_start_c - 4.0
    )
    base_cool_room_temp = round(min(room_max_t, max(room_min_t, raw_base_cool)), 1)
    sat_map = dict(snapshot.counters.saturation_active_seconds)
    room_cooler_at_capacity = (
        sat_map.get(room_assist_saturation_key(ActuatorRole.COOLER), 0.0)
        >= DEFAULT_APPLIANCE_SATURATION_SECONDS
    )
    gain_learning_active = (
        loop.lung_cool_assist_latched and signals.need_cooling and not signals.window_open
    )
    next_gain, next_base_room_t, next_base_tent_t, no_cooling_benefit = _update_room_to_tent_gain(
        prev_gain=loop.room_to_tent_gain,
        baseline_room_temp_c=loop.lung_cool_baseline_room_temp_c,
        baseline_tent_temp_c=loop.lung_cool_baseline_tent_temp_c,
        room_temp_c=room_temp_c,
        tent_temp_c=snapshot.growbox.temperature_c,
        cooling_active=gain_learning_active,
        prev_no_cooling_benefit=loop.lung_cool_no_benefit,
    )
    desired_cool_room_temp, new_cool_offset = _compute_dynamic_cool_setpoint(
        base_cool_room_temp=base_cool_room_temp,
        room_min_t=room_min_t,
        room_max_t=room_max_t,
        room_temp_c=room_temp_c,
        room_dew_point_c=lung_metrics.dew_point_c if lung_metrics is not None else None,
        prev_offset_c=loop.lung_cool_setpoint_offset_c,
        need_cooling=signals.need_cooling,
        cooling_saturated=signals.cooling_saturated,
        temp_err=signals.temp_err,
        window_open=signals.window_open,
        dt_seconds=signals.dt_seconds,
        room_to_tent_gain=next_gain,
        cooler_at_capacity=room_cooler_at_capacity,
        no_cooling_benefit=no_cooling_benefit and loop.lung_cool_setpoint_offset_c > 0.0,
    )

    # Request closed-room cooling/shading early when tent exhaust is throttled to preserve VPD,
    # and latch assist until tent recovers or room reaches desired_cool_room_temp.
    req_cool_base = (
        (signals.need_cooling or signals.high_temp_override)
        and not signals.suppress_room_cool
        and not room_at_or_below_min_temp
        and (
            signals.cooling_saturated
            or signals.high_temp_override
            or (
                signals.dry_cooling_constrained
                and (room_temp_c is None or room_temp_c > desired_cool_room_temp + 0.3)
            )
        )
    )
    cool_latch_hold = (
        loop.lung_cool_assist_latched
        and (signals.need_cooling or signals.high_temp_override)
        and not signals.suppress_room_cool
        and not room_at_or_below_min_temp
        and not signals.window_open
        and (room_temp_c is None or room_temp_c > desired_cool_room_temp)
    )
    req_cool = req_cool_base or cool_latch_hold
    new_cool_latch = req_cool and not signals.window_open
    # Stage room heating behind a tent heater unless tent deficit reaches >= 1.0 °C.
    tent_heat_needs_assist = not signals.has_tent_heater or signals.temp_err <= -1.0
    req_heat = (
        signals.need_heating
        and tent_heat_needs_assist
        and not signals.suppress_room_heat
        and not req_cool
        and not room_at_or_above_max_temp
    )
    tent_temp_c = snapshot.growbox.temperature_c
    return _RoomThermalDemand(
        room_min_t=room_min_t,
        room_max_t=room_max_t,
        room_at_or_below_min_temp=room_at_or_below_min_temp,
        room_at_or_above_max_temp=room_at_or_above_max_temp,
        base_cool_room_temp=base_cool_room_temp,
        desired_cool_room_temp=desired_cool_room_temp,
        new_cool_offset=new_cool_offset,
        next_gain=next_gain,
        cool_baseline_room_temp_c=(
            next_base_room_t
            if new_cool_latch and next_base_room_t is not None
            else (
                round(room_temp_c, 2)
                if new_cool_latch and room_temp_c is not None and math.isfinite(room_temp_c)
                else None
            )
        ),
        cool_baseline_tent_temp_c=(
            next_base_tent_t
            if new_cool_latch and next_base_tent_t is not None
            else (
                round(tent_temp_c, 2)
                if new_cool_latch and tent_temp_c is not None and math.isfinite(tent_temp_c)
                else None
            )
        ),
        cool_no_benefit=no_cooling_benefit and new_cool_latch,
        req_cool=req_cool,
        new_cool_latch=new_cool_latch,
        req_heat=req_heat,
    )


def _resolve_room_priorities_and_targets(
    snapshot: TickSnapshot,
    signals: LungDemandSignals,
    *,
    temp_band: RangeBand,
    room_mold_breach: bool,
    moisture: _RoomMoistureDemand,
    thermal: _RoomThermalDemand,
    vent_boost_axis: _VentilationBoostAxis | None,
) -> _RoomPrioritiesAndTargets:
    """Resolve independent per-axis priority tiers and numeric room target setpoints."""
    cfg = snapshot.config
    targets = snapshot.targets

    # Compute each axis priority independently so P1 on one axis never bleeds onto P3 axes.
    moisture_prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (
            room_mold_breach
            or signals.mold_risk
            or (
                moisture.req_dehum
                and targets.phase in (GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING)
            )
        )
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    thermal_prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (thermal.req_cool and signals.high_temp_override)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    if vent_boost_axis == "mold":
        vent_prio = PriorityTier.P1_CROP_AND_MOLD_GUARD
    elif vent_boost_axis == "dehumidify":
        vent_prio = moisture_prio
    elif vent_boost_axis == "cool":
        vent_prio = thermal_prio
    else:
        vent_prio = PriorityTier.P3_AGRONOMIC_TARGET

    target_room_temp_c: float | None = None
    # Cool intake room dynamically below tent low target; raise heat setpoint with deficit.
    if thermal.req_cool:
        target_room_temp_c = thermal.desired_cool_room_temp
    elif thermal.req_heat:
        heat_boost_c = min(3.0, max(0.0, abs(signals.temp_err)))
        target_room_temp_c = round(
            min(thermal.room_max_t, max(thermal.room_min_t, temp_band.midpoint + heat_boost_c)),
            1,
        )

    target_room_rh_pct = moisture.hum_target_rh if moisture.req_hum else None
    target_room_dehum_rh_pct = (
        round(max(30.0, cfg.lung_room_max_rh_pct - 5.0), 1)
        if room_mold_breach
        else (moisture.dehum_target_rh if moisture.req_dehum else None)
    )
    return _RoomPrioritiesAndTargets(
        priority=min((moisture_prio, thermal_prio, vent_prio), key=int),
        moisture_priority=moisture_prio,
        thermal_priority=thermal_prio,
        ventilation_priority=vent_prio,
        target_room_temp_c=target_room_temp_c,
        target_room_rh_pct=target_room_rh_pct,
        target_room_dehum_rh_pct=target_room_dehum_rh_pct,
    )


def build_lung_room_demand(
    snapshot: TickSnapshot,
    signals: LungDemandSignals,
    safety_events: list[SafetyEvent],
) -> LungDemandOutcome:
    """Compute a growbox's coupled Lung-Room demand, assist latches, and dynamic cool offset."""
    loop = snapshot.counters.climate_loop
    if snapshot.lung_room is None:
        return LungDemandOutcome(
            demand=None,
            room_to_tent_gain=loop.room_to_tent_gain,
        )

    cfg = snapshot.config
    targets = snapshot.targets
    lung_metrics = signals.lung_metrics
    room_temp_c = (
        lung_metrics.air_temp_c if lung_metrics is not None else snapshot.lung_room.temperature_c
    )
    room_rh_pct = (
        lung_metrics.relative_humidity_pct
        if lung_metrics is not None
        else snapshot.lung_room.relative_humidity_pct
    )

    # Decouple pure RH ceiling from full psychrometrics so a missing room temperature probe
    # never blinds P1 room mold protection; dew-point condensation still requires lung_metrics.
    room_mold_breach = (
        room_rh_pct is not None
        and math.isfinite(room_rh_pct)
        and room_rh_pct > cfg.lung_room_max_rh_pct
    ) or (lung_metrics is not None and lung_metrics.condensation_risk)
    if room_mold_breach:
        safety_events.append(
            SafetyEvent(
                code="lung_room_mold_ceiling",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="lung_room_humidity_ceiling_exceeded",
                zone=ZoneKind.LUNG_ROOM,
            )
        )

    # Evaluate outdoor feasibility whenever both temperatures are known so a temp-only outdoor
    # sensor.* or missing room RH still enables KWL cooling and cold-outdoor protection.
    outdoor_feas = (
        evaluate_ventilation_feasibility(
            source_zone=ZoneKind.OUTDOOR,
            source_temp_c=snapshot.outdoor.temperature_c,
            source_rh_pct=snapshot.outdoor.relative_humidity_pct,
            target_zone=ZoneKind.LUNG_ROOM,
            target_temp_c=room_temp_c,
            target_rh_pct=room_rh_pct,
            recovery_type=cfg.lung_room_ventilation_recovery_type,
            summer_bypass=cfg.lung_room_ventilation_summer_bypass,
        )
        if room_temp_c is not None
        and snapshot.outdoor is not None
        and snapshot.outdoor.temperature_c is not None
        else None
    )

    temp_band = (
        signals.effective_temp_band
        if signals.effective_temp_band is not None
        else (targets.day_temp_c if signals.is_lights_on else targets.night_temp_c)
    )
    moisture = _evaluate_room_moisture_demand(
        snapshot,
        signals,
        room_temp_c=room_temp_c,
        room_rh_pct=room_rh_pct,
        room_mold_breach=room_mold_breach,
        temp_band=temp_band,
    )
    thermal = _evaluate_room_thermal_demand(
        snapshot,
        signals,
        room_temp_c=room_temp_c,
        temp_band=temp_band,
    )
    cold_outdoor_blocked = _is_cold_outdoor_blocked(
        snapshot,
        room_temp_c=room_temp_c,
        outdoor_feas=outdoor_feas,
        room_at_or_below_min_temp=thermal.room_at_or_below_min_temp,
    )

    # Prevent exhausting expensive humidifier moisture outdoors when outdoor air is drier
    # (or outdoor RH is unknown), unless an acute P1 high-temperature override requires cooling.
    outdoor_may_dry = (
        outdoor_feas is None
        or not outdoor_feas.humidity_axis_known
        or outdoor_feas.can_dehumidify_target
    )
    throttle_vent = (
        moisture.req_hum
        and not (thermal.req_cool and signals.high_temp_override)
        and outdoor_may_dry
    )
    room_cool_vs_hum_share: float | None = (
        signals.cooling_vs_humidity_share
        if (
            throttle_vent
            and thermal.req_cool
            and not cold_outdoor_blocked
            and outdoor_feas is not None
            and outdoor_feas.temp_axis_known
            and outdoor_feas.can_cool_target
            and outdoor_may_dry
            and signals.cooling_vs_humidity_share is not None
        )
        else None
    )
    cold_outdoor_unrecovered = (
        (
            cfg.lung_room_ventilation_recovery_type is VentilationRecoveryType.NONE
            or (outdoor_feas is not None and outdoor_feas.bypass_active)
        )
        and not cold_outdoor_blocked
        and outdoor_feas is not None
        and outdoor_feas.temp_axis_known
        and outdoor_feas.can_cool_target
    )
    heat_vs_dehum_cold_outdoor = (
        cold_outdoor_unrecovered
        and thermal.req_heat
        and moisture.req_dehum
        and not room_mold_breach
        and not signals.mold_risk
        and outdoor_feas is not None
        and outdoor_feas.humidity_axis_known
        and outdoor_feas.can_dehumidify_target
    )
    req_co2_vent = _should_request_co2_vent(
        signals,
        room_mold_breach=room_mold_breach,
        cold_outdoor_blocked=cold_outdoor_blocked,
        throttle_vent=throttle_vent,
    )
    min_vent = max(0.0, min(100.0, cfg.min_room_ventilation_pct))
    max_vent = max(min_vent, min(100.0, cfg.max_room_ventilation_pct))
    in_room_quiet = cfg.lung_room_quiet_hours_enabled and is_time_in_window(
        snapshot.local_time,
        cfg.lung_room_quiet_hours_start,
        cfg.lung_room_quiet_hours_end,
    )
    quiet_max_vent = max(
        min_vent,
        min(max_vent, max(0.0, min(100.0, cfg.lung_room_quiet_max_ventilation_pct))),
    )

    desired_vent_pct, vent_boost_axis = _select_desired_room_vent_pct(
        room_mold_breach=room_mold_breach,
        throttle_vent=throttle_vent,
        req_dehum=moisture.req_dehum,
        req_cool=thermal.req_cool,
        req_heat=thermal.req_heat,
        req_hum=moisture.req_hum,
        req_co2_vent=req_co2_vent,
        room_at_or_above_max_temp=thermal.room_at_or_above_max_temp,
        room_rh_near_ceiling=(
            room_rh_pct is not None and room_rh_pct >= cfg.lung_room_max_rh_pct - 5.0
        ),
        cold_outdoor_blocked=cold_outdoor_blocked,
        outdoor_feas=outdoor_feas,
        min_vent=min_vent,
        max_vent=max_vent,
    )
    # >= 24C outdoor gate avoids closing blinds for cooling on cool/overcast days.
    close_shading = (
        thermal.req_cool
        and snapshot.outdoor is not None
        and snapshot.outdoor.temperature_c is not None
        and snapshot.outdoor.temperature_c >= 24.0
    )

    resolved = _resolve_room_priorities_and_targets(
        snapshot,
        signals,
        temp_band=temp_band,
        room_mold_breach=room_mold_breach,
        moisture=moisture,
        thermal=thermal,
        vent_boost_axis=vent_boost_axis,
    )
    return LungDemandOutcome(
        demand=LungRoomDemand(
            growbox_id=signals.growbox_id,
            operating_mode=snapshot.operating_mode,
            phase=targets.phase,
            priority=resolved.priority,
            moisture_priority=resolved.moisture_priority,
            thermal_priority=resolved.thermal_priority,
            ventilation_priority=resolved.ventilation_priority,
            window_open=signals.window_open,
            request_dehumidify=moisture.req_dehum and not signals.window_open,
            request_humidify=moisture.req_hum and not signals.window_open,
            request_cool=thermal.req_cool and not signals.window_open,
            request_heat=thermal.req_heat and not signals.window_open,
            request_co2_ventilation=req_co2_vent and not signals.window_open,
            throttle_ventilation=throttle_vent,
            desired_ventilation_pct=desired_vent_pct,
            ventilation_boost_axis=vent_boost_axis,
            close_shading=close_shading,
            room_mold_breach=room_mold_breach,
            max_room_rh_pct=cfg.lung_room_max_rh_pct,
            min_room_temp_c=cfg.lung_room_min_temp_c,
            max_room_temp_c=cfg.lung_room_max_temp_c,
            min_room_ventilation_pct=min_vent,
            max_room_ventilation_pct=max_vent,
            quiet_hours_active=in_room_quiet,
            quiet_max_room_ventilation_pct=quiet_max_vent,
            quiet_pause_appliances=cfg.lung_room_quiet_pause_appliances,
            target_room_temp_c=resolved.target_room_temp_c,
            target_room_rh_pct=resolved.target_room_rh_pct,
            target_room_dehum_rh_pct=resolved.target_room_dehum_rh_pct,
            pre_cooling_offset_c=(
                thermal.new_cool_offset if (thermal.req_cool and not signals.window_open) else 0.0
            ),
            base_cool_room_temp_c=(
                thermal.base_cool_room_temp
                if (thermal.req_cool and not signals.window_open)
                else None
            ),
            thermal_error_c=round(abs(signals.temp_err), 3),
            cooling_vs_humidity_share=room_cool_vs_hum_share,
            heat_vs_dehum_cold_outdoor=heat_vs_dehum_cold_outdoor,
            cold_outdoor_unrecovered=cold_outdoor_unrecovered,
            reason_key="window_open_pause" if signals.window_open else "coupled_room_assist",
        ),
        cool_assist_latched=thermal.new_cool_latch,
        dehum_assist_latched=moisture.new_dehum_latch,
        cool_setpoint_offset_c=thermal.new_cool_offset,
        room_to_tent_gain=thermal.next_gain,
        cool_baseline_room_temp_c=thermal.cool_baseline_room_temp_c,
        cool_baseline_tent_temp_c=thermal.cool_baseline_tent_temp_c,
        cool_no_benefit=thermal.cool_no_benefit,
    )


def standby_lung_demand(
    growbox_id: str,
    phase: GrowthPhase,
    max_room_rh_pct: float,
    *,
    window_open: bool = False,
) -> LungRoomDemand:
    """Return a passive standby Lung-Room demand."""
    return LungRoomDemand(
        growbox_id=growbox_id,
        operating_mode=OperatingMode.STANDBY,
        phase=phase,
        priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        moisture_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        thermal_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        ventilation_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        window_open=window_open,
        max_room_rh_pct=max_room_rh_pct,
        reason_key="standby",
    )
