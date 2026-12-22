"""Pure Lung-Room demand generation and post-arbitration assist reconciliation."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from typing import Literal

from ..const import (
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_CO2_DEPLETION_PPM,
    DEFAULT_CO2_HIGH_PPM,
    DEFAULT_CO2_VENT_BOOST_PCT,
    DEFAULT_LUNG_COOL_GAIN_C_PER_C,
    DEFAULT_LUNG_COOL_MAX_OFFSET_C,
    DEFAULT_LUNG_COOL_STEP_C_PER_10MIN,
    DEFAULT_LUNG_COOL_TRIGGER_ERR_C,
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
    DEFAULT_ROOM_TO_TENT_GAIN,
    DEFAULT_ROOM_TO_TENT_GAIN_EMA_ALPHA,
    DEFAULT_ROOM_TO_TENT_GAIN_MIN_ROOM_DELTA_C,
    MAX_ROOM_TO_TENT_GAIN,
    MIN_ROOM_TO_TENT_GAIN,
    RECOVERY_FROST_SHUTOFF_TEMP_C,
    RECOVERY_UNHEATED_CHILL_MARGIN_C,
)
from .action_hints import compute_action_hints
from .arbiter import LungRoomArbitrationResult, SharedLungRoomTargets
from .capacity import LungAssistCapacityInput, reconcile_lung_assist_capacity
from .models import (
    ActuatorRole,
    ClimateConflict,
    ControllerStatus,
    GrowthPhase,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    PriorityTier,
    PsychrometricMetrics,
    RangeBand,
    SafetyEvent,
    TickResult,
    TickSnapshot,
    UnmetDemandCounters,
    VentilationFeasibility,
    VentilationRecoveryType,
    ZoneKind,
    is_vpd_control_active,
)
from .photoperiod import evaluate_effective_photoperiod, is_time_in_window
from .psychrometrics import (
    estimate_rh_at_temperature_pct,
    evaluate_ventilation_feasibility,
)
from .tick_status import (
    compute_raw_dt_seconds,
    evaluate_limited_actuators,
    resolve_transition_temp_band,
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


@dataclass(frozen=True, slots=True)
class LungRoomAssistContext:
    """Pure-engine snapshot of shared Lung-Room capabilities and runtime availability."""

    targets: SharedLungRoomTargets
    arbitration: LungRoomArbitrationResult
    paused_actuator_ids: frozenset[str] = frozenset()
    unavailable_actuator_ids: frozenset[str] = frozenset()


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
    # CG-18: Use free outdoor heat or moisture via KWL when safe against room limits.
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
    # #8 Stage 1: Gentle P3 fresh-air boost on daytime CO2 depletion or high occupied-room CO2.
    if req_co2_vent and not cold_outdoor_blocked:
        return round(max(min_vent, min(max_vent, DEFAULT_CO2_VENT_BOOST_PCT)), 1), "co2"
    return None, None


def _project_room_rh_targets(
    *,
    tent_mid_temp_c: float,
    tent_rh_low_pct: float,
    tent_rh_mid_pct: float,
    room_temp_c: float | None,
    max_room_rh_pct: float,
) -> tuple[float, float]:
    """Derive AH-matched room dehumidification & humidification RH setpoints (CG-22)."""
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
    """Return True when lights-on CO2 depletion or high room CO2 warrants a P3 KWL boost (#8 S1)."""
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
    """Step the Lung-Room cooling setpoint downward using learned gain & capacity guards (#39)."""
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

    # Freeze stepping deeper when the room cooler is already at capacity (#28) or pre-cooling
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


def build_lung_room_demand(
    snapshot: TickSnapshot,
    signals: LungDemandSignals,
    safety_events: list[SafetyEvent],
) -> LungDemandOutcome:
    """Compute a growbox's coupled Lung-Room demand, assist latches, and dynamic cool offset."""
    if snapshot.lung_room is None:
        return LungDemandOutcome(
            demand=None,
            room_to_tent_gain=snapshot.counters.room_to_tent_gain,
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
    dehum_target_rh, hum_target_rh = _project_room_rh_targets(
        tent_mid_temp_c=temp_band.midpoint,
        tent_rh_low_pct=targets.target_rh_pct.low,
        tent_rh_mid_pct=targets.target_rh_pct.midpoint,
        room_temp_c=room_temp_c,
        max_room_rh_pct=cfg.lung_room_max_rh_pct,
    )

    # Latch room dehumidification assist once engaged until tent recovers or room hits target
    # so the room dehumidifier does not flap across the 0.6 g/m³ gradient boundary (CG-04).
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
        snapshot.counters.lung_dehum_assist_latched
        and signals.need_drying
        and not signals.window_open
        and (room_rh_pct is None or room_rh_pct > dehum_target_rh)
    )
    req_dehum = req_dehum_base or dehum_latch_hold
    new_dehum_latch = req_dehum and not signals.window_open

    room_at_or_below_min_temp = room_temp_c is not None and room_temp_c <= cfg.lung_room_min_temp_c
    room_at_or_above_max_temp = room_temp_c is not None and room_temp_c >= cfg.lung_room_max_temp_c
    cold_outdoor_blocked = _is_cold_outdoor_blocked(
        snapshot,
        room_temp_c=room_temp_c,
        outdoor_feas=outdoor_feas,
        room_at_or_below_min_temp=room_at_or_below_min_temp,
    )

    room_min_t = cfg.lung_room_min_temp_c
    room_max_t = max(room_min_t, cfg.lung_room_max_temp_c)
    base_cool_room_temp = round(min(room_max_t, max(room_min_t, temp_band.low - 1.5)), 1)
    sat_map = dict(snapshot.counters.saturation_active_seconds)
    room_cooler_at_capacity = (
        sat_map.get(f"room_assist:{ActuatorRole.COOLER.value}", 0.0)
        >= DEFAULT_APPLIANCE_SATURATION_SECONDS
    )
    tent_temp_c = snapshot.growbox.temperature_c
    gain_learning_active = (
        snapshot.counters.lung_cool_assist_latched
        and signals.need_cooling
        and not signals.window_open
    )
    next_gain, next_base_room_t, next_base_tent_t, no_cooling_benefit = _update_room_to_tent_gain(
        prev_gain=snapshot.counters.room_to_tent_gain,
        baseline_room_temp_c=snapshot.counters.lung_cool_baseline_room_temp_c,
        baseline_tent_temp_c=snapshot.counters.lung_cool_baseline_tent_temp_c,
        room_temp_c=room_temp_c,
        tent_temp_c=tent_temp_c,
        cooling_active=gain_learning_active,
        prev_no_cooling_benefit=snapshot.counters.lung_cool_no_benefit,
    )
    desired_cool_room_temp, new_cool_offset = _compute_dynamic_cool_setpoint(
        base_cool_room_temp=base_cool_room_temp,
        room_min_t=room_min_t,
        room_max_t=room_max_t,
        room_temp_c=room_temp_c,
        room_dew_point_c=lung_metrics.dew_point_c if lung_metrics is not None else None,
        prev_offset_c=snapshot.counters.lung_cool_setpoint_offset_c,
        need_cooling=signals.need_cooling,
        cooling_saturated=signals.cooling_saturated,
        temp_err=signals.temp_err,
        window_open=signals.window_open,
        dt_seconds=signals.dt_seconds,
        room_to_tent_gain=next_gain,
        cooler_at_capacity=room_cooler_at_capacity,
        no_cooling_benefit=no_cooling_benefit
        and snapshot.counters.lung_cool_setpoint_offset_c > 0.0,
    )

    # CG-18: Stage room humidification behind a tent humidifier unless blocked or deficit is large.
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
        snapshot.counters.lung_cool_assist_latched
        and (signals.need_cooling or signals.high_temp_override)
        and not signals.suppress_room_cool
        and not room_at_or_below_min_temp
        and not signals.window_open
        and (room_temp_c is None or room_temp_c > desired_cool_room_temp)
    )
    req_cool = req_cool_base or cool_latch_hold
    new_cool_latch = req_cool and not signals.window_open
    # CG-18: Stage room heating behind a tent heater unless tent deficit reaches >= 1.0 °C.
    tent_heat_needs_assist = not signals.has_tent_heater or signals.temp_err <= -1.0
    req_heat = (
        signals.need_heating
        and tent_heat_needs_assist
        and not signals.suppress_room_heat
        and not req_cool
        and not room_at_or_above_max_temp
    )

    # Prevent exhausting expensive humidifier moisture outdoors when outdoor air is drier
    # (or outdoor RH is unknown), unless an acute P1 high-temperature override requires cooling.
    outdoor_may_dry = (
        outdoor_feas is None
        or not outdoor_feas.humidity_axis_known
        or outdoor_feas.can_dehumidify_target
    )
    throttle_vent = req_hum and not (req_cool and signals.high_temp_override) and outdoor_may_dry
    room_cool_vs_hum_share: float | None = (
        signals.cooling_vs_humidity_share
        if (
            throttle_vent
            and req_cool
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
        and req_heat
        and req_dehum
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
        req_dehum=req_dehum,
        req_cool=req_cool,
        req_heat=req_heat,
        req_hum=req_hum,
        req_co2_vent=req_co2_vent,
        room_at_or_above_max_temp=room_at_or_above_max_temp,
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
        req_cool
        and snapshot.outdoor is not None
        and snapshot.outdoor.temperature_c is not None
        and snapshot.outdoor.temperature_c >= 24.0
    )

    # Compute each axis priority independently so P1 on one axis never bleeds onto P3 axes.
    moisture_prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (
            room_mold_breach
            or signals.mold_risk
            or (req_dehum and targets.phase in (GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING))
        )
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    thermal_prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (req_cool and signals.high_temp_override)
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

    prio = min((moisture_prio, thermal_prio, vent_prio), key=int)

    target_room_temp_c: float | None = None
    # Cool intake room dynamically below tent low target; raise heat setpoint with deficit (CG-18).
    if req_cool:
        target_room_temp_c = desired_cool_room_temp
    elif req_heat:
        heat_boost_c = min(3.0, max(0.0, abs(signals.temp_err)))
        target_room_temp_c = round(
            min(room_max_t, max(room_min_t, temp_band.midpoint + heat_boost_c)),
            1,
        )

    target_room_rh_pct = hum_target_rh if req_hum else None
    target_room_dehum_rh_pct = (
        round(max(30.0, cfg.lung_room_max_rh_pct - 5.0), 1)
        if room_mold_breach
        else (dehum_target_rh if req_dehum else None)
    )

    return LungDemandOutcome(
        demand=LungRoomDemand(
            growbox_id=signals.growbox_id,
            operating_mode=snapshot.operating_mode,
            phase=targets.phase,
            priority=prio,
            moisture_priority=moisture_prio,
            thermal_priority=thermal_prio,
            ventilation_priority=vent_prio,
            window_open=signals.window_open,
            request_dehumidify=req_dehum and not signals.window_open,
            request_humidify=req_hum and not signals.window_open,
            request_cool=req_cool and not signals.window_open,
            request_heat=req_heat and not signals.window_open,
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
            target_room_temp_c=target_room_temp_c,
            target_room_rh_pct=target_room_rh_pct,
            target_room_dehum_rh_pct=target_room_dehum_rh_pct,
            pre_cooling_offset_c=new_cool_offset if (req_cool and not signals.window_open) else 0.0,
            base_cool_room_temp_c=(
                base_cool_room_temp if (req_cool and not signals.window_open) else None
            ),
            thermal_error_c=round(abs(signals.temp_err), 3),
            cooling_vs_humidity_share=room_cool_vs_hum_share,
            heat_vs_dehum_cold_outdoor=heat_vs_dehum_cold_outdoor,
            cold_outdoor_unrecovered=cold_outdoor_unrecovered,
            reason_key="window_open_pause" if signals.window_open else "coupled_room_assist",
        ),
        cool_assist_latched=new_cool_latch,
        dehum_assist_latched=new_dehum_latch,
        cool_setpoint_offset_c=new_cool_offset,
        room_to_tent_gain=next_gain,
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


def _vent_boost_assists_axes(
    demand: LungRoomDemand | None,
    *,
    vent_boost_assisted: bool,
    vent_requested_boost: bool,
) -> tuple[bool, bool, bool, bool]:
    """Return ``(heat, cool, hum, dehum)`` axes actively assisted by a Lung-Room KWL boost."""
    if not (vent_boost_assisted and vent_requested_boost and demand is not None):
        return False, False, False, False
    axis = demand.ventilation_boost_axis
    if axis is not None:
        # CO2-only boosts must never credit thermal or moisture assist on unmet-demand counters.
        return (
            axis == "heat",
            axis == "cool",
            axis == "humidify",
            axis in ("dehumidify", "mold"),
        )
    return (
        bool(
            demand.request_heat
            and not demand.request_dehumidify
            and not demand.cold_outdoor_unrecovered
        ),
        bool(demand.request_cool),
        bool(
            demand.request_humidify
            and not demand.throttle_ventilation
            and not demand.request_cool
            and not demand.request_dehumidify
        ),
        bool(demand.request_dehumidify),
    )


def reconcile_lung_room_assist(
    result: TickResult,
    *,
    snapshot: TickSnapshot,
    assist: LungRoomAssistContext,
) -> TickResult:
    """Reconcile growbox headline status & unmet demand against live Lung-Room arbitration.

    Pure, clock-free engine step executed after domain-level Lung-Room arbitration so that
    a growbox assisted by its linked Lung Room reports honest active status (e.g.
    ``HEATING`` / ``lung_room_heating_assist``) instead of ``OUT_OF_RANGE`` ("no active
    heater") and does not falsely accumulate ``unmet_demand`` hours.
    """
    if (
        snapshot.operating_mode is OperatingMode.STANDBY
        or snapshot.targets.phase is GrowthPhase.CURING
    ):
        return result

    arb = assist.arbitration
    blocked_ids = assist.paused_actuator_ids | assist.unavailable_actuator_ids
    active_roles: set[ActuatorRole] = set()
    vent_boost_assisted = False
    if not arb.all_standby and not arb.window_open_paused:
        for cmd in arb.commands:
            if cmd.turn_on and cmd.actuator_id not in blocked_ids:
                active_roles.add(cmd.role)
                # Only boost/balanced/capped ventilation assists climate; throttle/odor runs do not
                # (coupled with arbiter.py reason_key values).
                if cmd.role is ActuatorRole.ROOM_VENTILATION and cmd.reason_key in (
                    "arbiter_room_ventilation_boost",
                    "arbiter_balanced_cool_humidify",
                    "arbiter_quiet_hours_cap",
                ):
                    vent_boost_assisted = True

    demand = result.lung_room_demand
    vent_requested_boost = (
        demand is not None
        and (not demand.throttle_ventilation or demand.cooling_vs_humidity_share is not None)
        and demand.desired_ventilation_pct is not None
        and demand.desired_ventilation_pct > 0.0
    )
    heat_via_vent, cool_via_vent, hum_via_vent, dehum_via_vent = _vent_boost_assists_axes(
        demand,
        vent_boost_assisted=vent_boost_assisted,
        vent_requested_boost=vent_requested_boost,
    )
    heat_assisted = ActuatorRole.HEATER in active_roles or heat_via_vent
    cool_assisted = ActuatorRole.COOLER in active_roles or cool_via_vent
    hum_assisted = ActuatorRole.HUMIDIFIER in active_roles or hum_via_vent
    dehum_assisted = ActuatorRole.DEHUMIDIFIER in active_roles or dehum_via_vent

    # Roll back this tick's unmet-demand increment for any axis actively assisted by the Lung Room;
    # sustained room-side shortfalls are credited directly into RoleLoadCounters below.
    prev_unmet = snapshot.counters.unmet_demand
    cur_unmet = result.counters.unmet_demand
    dt_obs = max(0.0, cur_unmet.observed_hours - prev_unmet.observed_hours)
    gm = result.growbox_metrics
    targets = snapshot.targets
    cfg = snapshot.config
    base_lights_on = result.completed_lights_on_time or cfg.lights_on_time
    photo_win, _, _, effective_hours_on = evaluate_effective_photoperiod(
        local_time=snapshot.local_time,
        base_lights_on_time=base_lights_on,
        shift=result.counters.lights_on_shift,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
        local_dt=snapshot.local_dt,
        now_utc=snapshot.now_utc,
    )
    temp_band = (
        resolve_transition_temp_band(
            targets,
            is_lights_on=photo_win.is_lights_on,
            minutes_into_period=photo_win.minutes_into_period,
            effective_hours_on=effective_hours_on,
        )
        if photo_win.is_lights_on == result.is_lights_on
        else (targets.day_temp_c if result.is_lights_on else targets.night_temp_c)
    )
    vpd_active = is_vpd_control_active(
        is_lights_on=result.is_lights_on,
        phase=targets.phase,
        target_vpd=targets.target_leaf_vpd_kpa,
    )

    # Reconcile Lung-Room KWL ventilation user limits into limited_actuators & counters.
    room_vent_cmds = (
        tuple(
            cmd
            for cmd in arb.commands
            if cmd.role is ActuatorRole.ROOM_VENTILATION and cmd.actuator_id not in blocked_ids
        )
        if not arb.all_standby and not arb.window_open_paused
        else ()
    )
    room_vent_limited = any(cmd.limit is not None for cmd in room_vent_cmds)
    room_vent_oob = room_vent_limited and (
        demand is not None
        and (
            demand.request_cool
            or demand.request_dehumidify
            or demand.request_heat
            or demand.request_humidify
            or demand.room_mold_breach
        )
    )
    dt_tick_seconds = min(
        600.0, compute_raw_dt_seconds(snapshot.now_utc, snapshot.counters.last_tick_utc)
    )
    room_limited_summaries, merged_binding_seconds = evaluate_limited_actuators(
        room_vent_cmds,
        prev_binding_seconds=result.counters.limit_binding_seconds,
        out_of_band_by_role={ActuatorRole.ROOM_VENTILATION.value: room_vent_oob},
        dt_seconds=dt_tick_seconds,
        managed_roles=frozenset({ActuatorRole.ROOM_VENTILATION.value}),
    )
    merged_limited_actuators = (*result.limited_actuators, *room_limited_summaries)
    room_vent_capped_hours = (
        round(cur_unmet.user_capped_lung_ventilation_hours + dt_obs, 4)
        if (room_vent_oob and dt_obs > 0.0)
        else cur_unmet.user_capped_lung_ventilation_hours
    )

    temp_err = temp_band.signed_error(gm.air_temp_c) if gm is not None else 0.0
    rh_excess = (
        max(0.0, gm.relative_humidity_pct - targets.target_rh_pct.high) if gm is not None else 0.0
    )
    rh_deficit = (
        max(0.0, targets.target_rh_pct.low - gm.relative_humidity_pct) if gm is not None else 0.0
    )
    vpd_err = (
        targets.target_leaf_vpd_kpa.signed_error(gm.leaf_vpd_kpa)
        if (gm is not None and vpd_active and targets.target_leaf_vpd_kpa is not None)
        else 0.0
    )
    skip_capacity = snapshot.operating_mode is OperatingMode.ADVISOR or result.status in (
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.PAUSED_MAINTENANCE,
    )
    if skip_capacity:
        suppress_cool_rb = False
        suppress_heat_rb = False
        suppress_dehum_rb = False
        suppress_hum_rb = False
        reconciled_role_load = result.counters.role_load
        reconciled_sat_sec = result.counters.saturation_active_seconds
        reconciled_cap_states = result.capacity_states
    else:
        lung_cap = reconcile_lung_assist_capacity(
            role_load=result.counters.role_load,
            saturation_active_seconds=result.counters.saturation_active_seconds,
            capacity_states=result.capacity_states,
            room_vent_relevant_limited=any(s.relevant for s in room_limited_summaries),
            inp=LungAssistCapacityInput(
                heat_assisted=heat_assisted,
                cool_assisted=cool_assisted,
                hum_assisted=hum_assisted,
                dehum_assisted=dehum_assisted,
                active_roles=frozenset(active_roles),
                req_heat=bool(demand and demand.request_heat),
                req_cool=bool(demand and demand.request_cool),
                req_hum=bool(demand and demand.request_humidify),
                req_dehum=bool(demand and demand.request_dehumidify),
                temp_err=temp_err,
                rh_excess=rh_excess,
                rh_deficit=rh_deficit,
                vpd_err=vpd_err,
                vpd_control_active=vpd_active,
                room_vent_oob=room_vent_oob,
                climate_conflict=result.climate_conflict,
                dt_seconds=dt_tick_seconds,
                dt_obs_hours=dt_obs,
            ),
        )
        suppress_cool_rb = lung_cap.suppress_unmet_cool_rollback
        suppress_heat_rb = lung_cap.suppress_unmet_heat_rollback
        suppress_dehum_rb = lung_cap.suppress_unmet_dehum_rollback
        suppress_hum_rb = lung_cap.suppress_unmet_hum_rollback
        reconciled_role_load = lung_cap.role_load
        reconciled_sat_sec = lung_cap.saturation_active_seconds
        reconciled_cap_states = lung_cap.capacity_states

    new_unmet = UnmetDemandCounters(
        observed_hours=cur_unmet.observed_hours,
        unmet_dehumidify_hours=(
            prev_unmet.unmet_dehumidify_hours
            if (dehum_assisted and not suppress_dehum_rb)
            else cur_unmet.unmet_dehumidify_hours
        ),
        unmet_humidify_hours=(
            prev_unmet.unmet_humidify_hours
            if (hum_assisted and not suppress_hum_rb)
            else cur_unmet.unmet_humidify_hours
        ),
        unmet_heating_hours=(
            prev_unmet.unmet_heating_hours
            if (heat_assisted and not suppress_heat_rb)
            else cur_unmet.unmet_heating_hours
        ),
        unmet_cooling_hours=(
            prev_unmet.unmet_cooling_hours
            if (cool_assisted and not suppress_cool_rb)
            else cur_unmet.unmet_cooling_hours
        ),
        heat_humidity_conflict_hours=cur_unmet.heat_humidity_conflict_hours,
        user_capped_exhaust_hours=cur_unmet.user_capped_exhaust_hours,
        user_capped_circulation_hours=cur_unmet.user_capped_circulation_hours,
        user_capped_light_hours=cur_unmet.user_capped_light_hours,
        user_capped_lung_ventilation_hours=room_vent_capped_hours,
        stratification_hours=cur_unmet.stratification_hours,
    )
    new_counters = (
        replace(
            result.counters,
            unmet_demand=new_unmet,
            limit_binding_seconds=merged_binding_seconds,
            saturation_active_seconds=reconciled_sat_sec,
            role_load=reconciled_role_load,
        )
        if (
            new_unmet != cur_unmet
            or merged_binding_seconds != result.counters.limit_binding_seconds
            or reconciled_sat_sec != result.counters.saturation_active_seconds
            or reconciled_role_load != result.counters.role_load
        )
        else result.counters
    )

    new_status = result.status
    new_reason = result.reason_key
    new_conflict: ClimateConflict | None = result.climate_conflict

    axis_map: dict[str, tuple[str | None, ControllerStatus, str, bool]] = {
        "out_of_range_too_cold": (
            assist.targets.heater_id,
            ControllerStatus.HEATING,
            "lung_room_heating_assist",
            heat_assisted,
        ),
        "out_of_range_too_warm": (
            assist.targets.cooler_id,
            ControllerStatus.COOLING_ACTIVE,
            "lung_room_cooling_assist",
            cool_assisted,
        ),
        "out_of_range_too_dry": (
            assist.targets.humidifier_id,
            ControllerStatus.HUMIDIFYING,
            "lung_room_humidifying_assist",
            hum_assisted,
        ),
        "out_of_range_too_humid": (
            assist.targets.dehumidifier_id,
            ControllerStatus.DEHUMIDIFYING,
            "lung_room_dehumidifying_assist",
            dehum_assisted,
        ),
    }

    if result.status is ControllerStatus.OUT_OF_RANGE and result.reason_key in axis_map:
        target_id, assist_status, assist_reason, is_assisted = axis_map[result.reason_key]
        if is_assisted:
            new_status = assist_status
            new_reason = assist_reason
        elif _is_sibling_lung_room_preemption(
            original_reason=result.reason_key,
            demand=demand,
            assist=assist,
        ):
            new_reason = "out_of_range_lung_room_sibling_priority"
            new_conflict = "shared_lung_room_priority"
        elif target_id is not None:
            new_reason = _resolve_lung_room_unassisted_reason(
                original_reason=result.reason_key,
                target_id=target_id,
                result=result,
                snapshot=snapshot,
                assist=assist,
            )

    reconciled = replace(
        result,
        status=new_status,
        reason_key=new_reason,
        counters=new_counters,
        climate_conflict=new_conflict,
        limited_actuators=merged_limited_actuators,
        capacity_states=reconciled_cap_states,
    )
    active_vent_axis = (
        demand.ventilation_boost_axis
        if (vent_boost_assisted and vent_requested_boost and demand is not None)
        else None
    )
    # Re-evaluate action hints idempotently from snapshot.counters so live Lung-Room assist
    # immediately suppresses manual window hints when room conditioning is handling the load.
    hints, hinted_counters = compute_action_hints(
        snapshot,
        reconciled,
        room_assist_active_roles=frozenset(active_roles),
        room_vent_boost_axis=active_vent_axis,
    )
    if (
        new_status is result.status
        and new_reason == result.reason_key
        and hinted_counters == result.counters
        and new_conflict == result.climate_conflict
        and merged_limited_actuators == result.limited_actuators
        and reconciled_cap_states == result.capacity_states
        and hints == result.action_hints
    ):
        return result
    return replace(reconciled, action_hints=hints, counters=hinted_counters)


def _is_sibling_lung_room_preemption(
    *,
    original_reason: str,
    demand: LungRoomDemand | None,
    assist: LungRoomAssistContext,
) -> bool:
    """Return True when a different growbox's higher-priority demand preempts this tent."""
    arb = assist.arbitration
    if demand is None or arb.all_standby or arb.window_open_paused:
        return False

    def _other_winner(axis_winner_id: str | None) -> bool:
        winner = axis_winner_id if axis_winner_id is not None else arb.winning_growbox_id
        return winner is not None and winner != demand.growbox_id

    # Room-wide MOLD_GUARD reports the dedicated mold_guard explanation on dry tents;
    # sibling preemption highlights multi-tent contention on the specific opposing axis.
    if original_reason == "out_of_range_too_dry":
        if arb.status is LungRoomStatus.MOLD_GUARD:
            return False
        return (
            (
                arb.status is LungRoomStatus.DEHUMIDIFYING
                or any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in arb.commands)
            )
            and _other_winner(arb.moisture_winner_id)
        ) or (
            arb.status is LungRoomStatus.VENTILATION_BOOST
            and _other_winner(arb.ventilation_winner_id)
        )
    if original_reason == "out_of_range_too_humid":
        return (
            arb.status is LungRoomStatus.HUMIDIFYING
            or any(c.role is ActuatorRole.HUMIDIFIER and c.turn_on for c in arb.commands)
        ) and _other_winner(arb.moisture_winner_id)
    if original_reason == "out_of_range_too_warm":
        return (
            arb.status is LungRoomStatus.HEATING
            or any(c.role is ActuatorRole.HEATER and c.turn_on for c in arb.commands)
        ) and _other_winner(arb.thermal_winner_id)
    return original_reason == "out_of_range_too_cold" and (
        (
            (
                arb.status is LungRoomStatus.COOLING
                or any(c.role is ActuatorRole.COOLER and c.turn_on for c in arb.commands)
            )
            and _other_winner(arb.thermal_winner_id)
        )
        or (
            arb.status is LungRoomStatus.VENTILATION_BOOST
            and _other_winner(arb.ventilation_winner_id)
        )
    )


def _resolve_lung_room_unassisted_reason(
    *,
    original_reason: str,
    target_id: str,
    result: TickResult,
    snapshot: TickSnapshot,
    assist: LungRoomAssistContext,
) -> str:
    """Explain why a configured Lung-Room actuator is currently unable to assist the tent."""
    if target_id in assist.paused_actuator_ids:
        return "out_of_range_lung_room_actuator_paused"
    if target_id in assist.unavailable_actuator_ids:
        return "out_of_range_lung_room_actuator_unavailable"
    arb = assist.arbitration
    if original_reason == "out_of_range_too_dry" and arb.status in (
        LungRoomStatus.MOLD_GUARD,
        LungRoomStatus.DEHUMIDIFYING,
    ):
        return "out_of_range_lung_room_mold_guard"
    if any(
        c.actuator_id == target_id and c.reason_key == "arbiter_quiet_hours_paused"
        for c in arb.commands
    ):
        return "out_of_range_lung_room_quiet_hours"
    lm = result.lung_room_metrics
    room_temp_c = (
        lm.air_temp_c
        if lm is not None
        else (snapshot.lung_room.temperature_c if snapshot.lung_room is not None else None)
    )
    cfg = snapshot.config
    if room_temp_c is not None:
        if (
            original_reason == "out_of_range_too_cold" and room_temp_c >= cfg.lung_room_max_temp_c
        ) or (
            original_reason == "out_of_range_too_warm" and room_temp_c <= cfg.lung_room_min_temp_c
        ):
            return "out_of_range_lung_room_temp_limit"
    if (
        lm is not None
        and original_reason == "out_of_range_too_dry"
        and lm.relative_humidity_pct >= cfg.lung_room_max_rh_pct
    ):
        return "out_of_range_lung_room_humidity_limit"
    return original_reason
