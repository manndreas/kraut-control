"""Pure tick context, counters, power-fault detection, and headline-status resolution."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, time, timedelta
from types import MappingProxyType
from typing import Final, Literal

from ..const import (
    DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
    DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
    DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT,
    DEFAULT_DRYING_INTERVENTION_RESET_SECONDS,
    DEFAULT_EMPTY_TANK_MIN_WATTS,
    DEFAULT_FAN_FAULT_MIN_WATTS,
    DEFAULT_LAMP_WARMUP_MAX_RISE_C,
    DEFAULT_LIGHT_DIM_CURVE_BUCKET_STEP_PCT,
    DEFAULT_LIGHT_DIM_CURVE_EMA_ALPHA,
    DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
    DEFAULT_LIMIT_RELEVANCE_SECONDS,
    DEFAULT_ROOM_TO_TENT_GAIN,
    DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
    DEFAULT_TRANSITION_WINDOW_MINUTES,
)
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GrowthPhase,
    LightsOnShiftState,
    LimitedActuatorSummary,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    PsychrometricMetrics,
    RangeBand,
    RoleLoadCounters,
    SafetyEvent,
    StabilityBreakdown,
    TickSnapshot,
    UnmetDemandCounters,
    UnmetDemandFlags,
    ZoneEnvironment,
    ZoneKind,
    is_vpd_control_active,
)
from .photoperiod import LightScheduleDecision, PhotoperiodWindow, integrate_dli_step
from .psychrometrics import (
    carbon_filter_wear_multiplier,
    compute_psychrometrics,
    effective_leaf_temperature_c,
)

_SECONDS_PER_HOUR: Final = 3600.0


@dataclass(frozen=True, slots=True)
class TickContext:
    """Immutable shared context derived once at the start of ``evaluate_tick``."""

    snapshot: TickSnapshot
    growbox_id: str
    photo_win: PhotoperiodWindow
    light_actuators: tuple[ActuatorStateSnapshot, ...]
    light_decision: LightScheduleDecision
    current_light_pct: float | None
    grow_metrics: PsychrometricMetrics | None
    lung_metrics: PsychrometricMetrics | None
    dt_seconds: float
    crossed_lights_on: bool
    elapsed_since_lights_on_s: float
    elapsed_into_dark_s: float | None
    last_door_open: datetime | None
    debounced_lung_window_open: bool
    tending_active: bool
    manual_maint_active: bool
    manual_inspection_active: bool
    inspection_just_expired: bool
    inspection_dark_cancelled: bool
    leak_detected: bool
    empty_tank_detected: bool
    empty_tank_actuator_ids: frozenset[str]
    burp_ids: tuple[str, ...]
    next_wakeup: datetime
    next_light_transition_utc: datetime | None
    safety_events: tuple[SafetyEvent, ...]
    updated_lights_on_shift: LightsOnShiftState | None = None
    completed_lights_on_time: time | None = None


@dataclass(frozen=True, slots=True)
class HeadlineSignals:
    """Boolean decision signals mapped into the single headline ``ControllerStatus``."""

    snapshot: TickSnapshot
    light_thermal_shutoff: bool
    leak_detected: bool
    empty_tank_detected: bool
    manual_inspection_active: bool
    lung_window_open: bool
    in_pre_dark_purge: bool
    want_cooler: bool
    need_cooling: bool
    can_vent_cool: bool
    want_heater: bool
    need_heating: bool
    can_vent_heat_sufficient: bool = False
    want_dehum: bool = False
    need_drying: bool = False
    can_vent_dry: bool = False
    mold_risk: bool = False
    want_hum: bool = False
    need_humidifying: bool = False
    has_grow_metrics: bool = True
    missing_temp_failsafe: bool = False


@dataclass(frozen=True, slots=True)
class CounterUpdateInput:
    """Inputs for advancing deterministic ``PersistentCounters`` over one tick."""

    dt_seconds: float
    crossed_lights_on: bool
    elapsed_since_lights_on_s: float
    elapsed_into_dark_s: float | None
    prev_light_level_pct: float | None
    is_lights_on: bool
    photo_is_day: bool
    light_level_pct: float
    grow_metrics: PsychrometricMetrics | None
    exhaust_on: bool
    new_pi_integral: float
    active_moisture_intervention: bool
    tending_active: bool
    last_door_open: datetime | None
    ppfd_target_dim_pct: float | None
    thermal_shutoff_latched: bool
    new_exhaust_saturated_seconds: float = 0.0
    new_cooler_latched: bool = False
    new_heater_latched: bool = False
    new_dehumidifier_latched: bool = False
    new_humidifier_latched: bool = False
    new_lung_cool_assist_latched: bool = False
    new_lung_dehum_assist_latched: bool = False
    new_lung_cool_setpoint_offset_c: float = 0.0
    new_room_to_tent_gain: float = DEFAULT_ROOM_TO_TENT_GAIN
    new_lung_cool_baseline_room_temp_c: float | None = None
    new_lung_cool_baseline_tent_temp_c: float | None = None
    new_lung_cool_no_benefit: bool = False
    new_heat_limited_light_cut_pct: float = 0.0
    minutes_into_period: float = 0.0
    new_limit_binding_seconds: tuple[tuple[str, float], ...] = ()
    new_saturation_active_seconds: tuple[tuple[str, float], ...] = ()
    new_role_load: tuple[tuple[str, RoleLoadCounters], ...] | None = None
    unmet_flags: UnmetDemandFlags = field(default_factory=UnmetDemandFlags)


# (zone, role) -> (min_watts, settle_s, code_base, message_key). Growbox lights and
# humidifier/dehumidifier are excluded here because dedicated guards handle them.
_ACTUATOR_POWER_FAULT_POLICIES: Final[
    Mapping[tuple[ZoneKind, ActuatorRole], tuple[float, float, str, str]]
] = MappingProxyType(
    {
        (ZoneKind.GROWBOX, ActuatorRole.EXHAUST_FAN): (
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "exhaust_fan_failure",
            "exhaust_fan_zero_wattage_while_active",
        ),
        (ZoneKind.GROWBOX, ActuatorRole.CIRCULATION_FAN): (
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "circulation_fan_failure",
            "circulation_fan_zero_wattage_while_active",
        ),
        (ZoneKind.GROWBOX, ActuatorRole.HEATER): (
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "heater_no_power",
            "heater_zero_wattage_while_active",
        ),
        (ZoneKind.GROWBOX, ActuatorRole.COOLER): (
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "cooler_no_power",
            "cooler_zero_wattage_while_active",
        ),
        (ZoneKind.LUNG_ROOM, ActuatorRole.ROOM_VENTILATION): (
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (ZoneKind.LUNG_ROOM, ActuatorRole.DEHUMIDIFIER): (
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (ZoneKind.LUNG_ROOM, ActuatorRole.HUMIDIFIER): (
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (ZoneKind.LUNG_ROOM, ActuatorRole.COOLER): (
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (ZoneKind.LUNG_ROOM, ActuatorRole.HEATER): (
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
    }
)


def compute_raw_dt_seconds(now_utc: datetime, last_tick_utc: datetime | None) -> float:
    """Return non-negative elapsed seconds since ``last_tick_utc``."""
    if last_tick_utc is None:
        return 0.0
    return max(0.0, (now_utc - last_tick_utc).total_seconds())


def resolve_transition_temp_band(
    targets: EffectivePhaseTargets,
    *,
    is_lights_on: bool,
    minutes_into_period: float,
    effective_hours_on: float | None = None,
) -> RangeBand:
    """Interpolate day/night temperature bands smoothly over the 45-min transition window."""
    steady_band = targets.day_temp_c if is_lights_on else targets.night_temp_c
    hours_on = targets.hours_on if effective_hours_on is None else effective_hours_on
    has_split = not targets.lock_light_off and 0.0 < hours_on < 24.0
    if not has_split or minutes_into_period >= DEFAULT_TRANSITION_WINDOW_MINUTES:
        return steady_band
    alpha = max(0.0, min(1.0, minutes_into_period / DEFAULT_TRANSITION_WINDOW_MINUTES))
    start_band = targets.night_temp_c if is_lights_on else targets.day_temp_c
    low = start_band.low + alpha * (steady_band.low - start_band.low)
    high = start_band.high + alpha * (steady_band.high - start_band.high)
    return RangeBand(low=round(min(low, high), 3), high=round(max(low, high), 3))


def by_role(
    actuators: tuple[ActuatorStateSnapshot, ...],
    role: ActuatorRole,
) -> tuple[ActuatorStateSnapshot, ...]:
    """Filter actuator snapshots matching ``role``."""
    return tuple(a for a in actuators if a.role is role)


def debounced_contact_open(
    zone: ZoneEnvironment | None,
    *,
    now_utc: datetime,
    delay_seconds: float,
) -> tuple[bool, datetime | None]:
    """Return ``(is_sustained_open, wakeup_deadline_utc)`` for a door/window contact."""
    if zone is None or not zone.contact_open:
        return False, None
    # Fail-safe: missing open timestamp treats an open contact as immediately sustained.
    if delay_seconds <= 0.0 or zone.contact_open_since_utc is None:
        return True, None
    deadline = zone.contact_open_since_utc + timedelta(seconds=delay_seconds)
    if now_utc >= deadline:
        return True, None
    return False, deadline


def zone_metrics(
    snapshot: TickSnapshot,
    *,
    is_lights_on: bool,
    minutes_into_period: float,
) -> PsychrometricMetrics | None:
    """Compute growbox psychrometrics with effective leaf temperature."""
    if snapshot.growbox.temperature_c is None or snapshot.growbox.relative_humidity_pct is None:
        return None
    leaf_t = (
        snapshot.growbox.leaf_temperature_c
        if snapshot.growbox.leaf_temperature_c is not None
        else effective_leaf_temperature_c(
            snapshot.growbox.temperature_c,
            is_lights_on=is_lights_on,
            minutes_since_light_transition=minutes_into_period,
        )
    )
    return compute_psychrometrics(
        snapshot.growbox.temperature_c,
        snapshot.growbox.relative_humidity_pct,
        leaf_temp_c=leaf_t,
        min_dew_point_spread_c=snapshot.targets.min_dew_point_spread_c,
    )


def evaluate_actuator_power_faults(
    actuators: Sequence[ActuatorStateSnapshot],
    commands: Sequence[ActuatorCommand],
    now_utc: datetime,
    *,
    zone: ZoneKind = ZoneKind.GROWBOX,
) -> tuple[SafetyEvent, ...]:
    """Check commanded-on actuators for near-zero wattage using role-safe thresholds."""
    cmd_by_id = {cmd.actuator_id: cmd for cmd in commands}
    events: list[SafetyEvent] = []
    for act in actuators:
        policy = _ACTUATOR_POWER_FAULT_POLICIES.get((zone, act.role))
        if policy is None:
            continue
        if not act.is_on or act.power_sensor_shared or act.power_w is None or act.excluded:
            continue
        if act.manual_hold_until is not None and act.manual_hold_until > now_utc:
            continue
        cmd = cmd_by_id.get(act.actuator_id)
        if cmd is None or not cmd.turn_on or (cmd.level_pct is not None and cmd.level_pct <= 0.0):
            continue
        min_watts, settle_seconds, code_base, message_key = policy
        if act.last_changed_at is not None and (
            (now_utc - act.last_changed_at).total_seconds() < settle_seconds
        ):
            continue
        if act.power_w < min_watts:
            events.append(
                SafetyEvent(
                    code=code_base,
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key=message_key,
                    zone=zone,
                    target_id=act.actuator_id,
                )
            )
    return tuple(events)


def check_empty_tank_wattage(
    actuators: tuple[ActuatorStateSnapshot, ...],
    now_utc: datetime,
    safety_events: list[SafetyEvent],
) -> frozenset[str]:
    """Detect humidifier/dehumidifier empty-tank faults via smart-plug wattage."""
    fault_ids: set[str] = set()
    for act in actuators:
        if (
            act.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER)
            and act.is_on
            and not act.power_sensor_shared
            and not act.excluded
            and not (act.manual_hold_until is not None and act.manual_hold_until > now_utc)
            and act.power_w is not None
            and act.power_w < DEFAULT_EMPTY_TANK_MIN_WATTS
            and (
                act.last_changed_at is None
                or (now_utc - act.last_changed_at).total_seconds()
                >= DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS
            )
        ):
            fault_ids.add(act.actuator_id)
            safety_events.append(
                SafetyEvent(
                    code=f"{act.role.value}_tank_empty_or_idle",
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key="appliance_low_wattage_check_tank",
                    target_id=act.actuator_id,
                )
            )
    return frozenset(fault_ids)


def evaluate_curing_containers(
    containers: tuple[CuringContainerSnapshot, ...],
    safety_events: list[SafetyEvent],
) -> tuple[str, ...]:
    """Emit P1 high-RH burp alerts and P3 low-RH over-dry hints for curing containers."""
    burp: list[str] = []
    for jar in containers:
        if jar.humidity_pct is None:
            continue
        if jar.humidity_pct >= jar.burp_alert_rh_pct:
            burp.append(jar.container_id)
            safety_events.append(
                SafetyEvent(
                    code="curing_burp_needed",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="curing_jar_humidity_high_burp_needed",
                    target_id=jar.container_id,
                )
            )
        elif jar.humidity_pct < jar.dry_alert_rh_pct:
            safety_events.append(
                SafetyEvent(
                    code="curing_jar_too_dry",
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    message_key="curing_jar_humidity_low_rehydrate",
                    target_id=jar.container_id,
                )
            )
    return tuple(burp)


def resolve_headline_status(
    s: HeadlineSignals,
) -> tuple[ControllerStatus, str, PriorityTier]:
    """Resolve the single highest-priority headline status, reason key, and tier."""
    has_manual_hold = any(
        a.manual_hold_until is not None and a.manual_hold_until > s.snapshot.now_utc
        for a in s.snapshot.actuators
    )
    # Strict first-match precedence: P0 emergencies -> P1 mold/failsafe -> P2 faults/holds/
    # inspection/pre-dark purge -> P3 active/passive climate actions -> window pause -> optimal.
    rules: tuple[tuple[bool, ControllerStatus, str, PriorityTier], ...] = (
        (
            s.leak_detected,
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            "water_leak_detected",
            PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        ),
        (
            s.light_thermal_shutoff,
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
            "critical_over_temperature",
            PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        ),
        (
            s.mold_risk and (s.want_dehum or s.can_vent_dry),
            ControllerStatus.DEHUMIDIFYING,
            "mold_ceiling_guard",
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        (
            s.mold_risk,
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_humid",
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        (
            not s.has_grow_metrics and s.missing_temp_failsafe,
            ControllerStatus.OUT_OF_RANGE,
            "sensor_degraded",
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        (
            has_manual_hold,
            ControllerStatus.MANUAL_OVERRIDE,
            "manual_actuator_hold_active",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        ),
        (
            s.empty_tank_detected,
            ControllerStatus.FAULT_EMPTY_TANK,
            "appliance_tank_likely_empty",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        ),
        (
            not s.has_grow_metrics,
            ControllerStatus.OUT_OF_RANGE,
            "sensor_degraded",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        ),
        (
            s.manual_inspection_active,
            ControllerStatus.INSPECTION_LIGHT,
            "inspection_light_active",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        ),
        (
            s.in_pre_dark_purge,
            ControllerStatus.PRE_DARK_PURGE,
            "pre_lights_off_moisture_purge",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        ),
        (
            s.want_dehum,
            ControllerStatus.DEHUMIDIFYING,
            "vpd_dehumidifying",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.want_cooler,
            ControllerStatus.COOLING_ACTIVE,
            "active_cooling_engaged",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.need_cooling and s.can_vent_cool,
            ControllerStatus.COOLING_PASSIVE,
            "passive_exhaust_cooling",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.want_heater,
            ControllerStatus.HEATING,
            "active_heating_engaged",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.need_heating and s.can_vent_heat_sufficient,
            ControllerStatus.HEATING,
            "passive_exhaust_heating",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.want_hum,
            ControllerStatus.HUMIDIFYING,
            "vpd_humidifying",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.need_drying and s.can_vent_dry,
            ControllerStatus.DEHUMIDIFYING,
            "passive_exhaust_dehumidifying",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.lung_window_open,
            ControllerStatus.PAUSED_WINDOW_OPEN,
            "lung_room_window_open",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.need_drying,
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_humid",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.need_cooling,
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_warm",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.need_heating,
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_cold",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
        (
            s.need_humidifying,
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_dry",
            PriorityTier.P3_AGRONOMIC_TARGET,
        ),
    )
    for condition, status, reason, prio in rules:
        if condition:
            return status, reason, prio
    return (
        ControllerStatus.OPTIMAL,
        "vpd_and_climate_in_target_band",
        PriorityTier.P3_AGRONOMIC_TARGET,
    )


def compute_stability_breakdown(
    snapshot: TickSnapshot,
    *,
    photo_is_day: bool,
    grow_metrics: PsychrometricMetrics | None,
) -> StabilityBreakdown:
    """Decompose the current tick's climate optimality into temperature, VPD/RH, and mold terms."""
    if grow_metrics is None:
        return StabilityBreakdown(
            instant_score=None,
            temp_penalty=0.0,
            vpd_penalty=0.0,
            mold_penalty=0.0,
            limiting_factor="sensor_unavailable",
        )

    temp_band = snapshot.targets.day_temp_c if photo_is_day else snapshot.targets.night_temp_c
    temp_penalty = abs(temp_band.signed_error(grow_metrics.air_temp_c)) * 18.0
    vpd_active = is_vpd_control_active(
        is_lights_on=photo_is_day,
        phase=snapshot.targets.phase,
        target_vpd=snapshot.targets.target_leaf_vpd_kpa,
    )
    if vpd_active and snapshot.targets.target_leaf_vpd_kpa is not None:
        vpd_dev = abs(snapshot.targets.target_leaf_vpd_kpa.signed_error(grow_metrics.leaf_vpd_kpa))
        vpd_penalty = vpd_dev * 120.0
    else:
        rh_dev = abs(
            snapshot.targets.target_rh_pct.signed_error(grow_metrics.relative_humidity_pct)
        )
        vpd_penalty = rh_dev * 4.0

    rh_excess = max(0.0, grow_metrics.relative_humidity_pct - snapshot.targets.effective_max_rh_pct)
    mold_penalty = rh_excess * 5.0 + (35.0 if grow_metrics.condensation_risk else 0.0)

    # Discount secondary/tertiary penalties because temp, VPD, and mold risk are psychrometrically
    # coupled; summing them raw would double-penalize a single root cause.
    penalties = sorted((temp_penalty, vpd_penalty, mold_penalty), reverse=True)
    combined_penalty = penalties[0] + 0.35 * penalties[1] + 0.25 * penalties[2]
    instant_score = round(max(0.0, 100.0 - combined_penalty), 2)

    if combined_penalty == 0.0:
        limiting_factor = "optimal"
    elif mold_penalty >= temp_penalty and mold_penalty >= vpd_penalty:
        limiting_factor = "mold_risk" if grow_metrics.condensation_risk else "humidity_ceiling"
    elif vpd_penalty >= temp_penalty:
        limiting_factor = "vpd" if vpd_active else "humidity"
    else:
        limiting_factor = "temperature"

    return StabilityBreakdown(
        instant_score=instant_score,
        temp_penalty=round(temp_penalty, 2),
        vpd_penalty=round(vpd_penalty, 2),
        mold_penalty=round(mold_penalty, 2),
        limiting_factor=limiting_factor,
    )


def _integrate_tick_dli(snapshot: TickSnapshot, inp: CounterUpdateInput) -> float:
    """Integrate DLI for one tick, splitting partial ticks across lights-on and lights-off."""
    base_dli = (
        0.0
        if (
            inp.crossed_lights_on
            or snapshot.targets.lock_light_off
            or snapshot.targets.hours_on <= 0.0
        )
        else snapshot.counters.accumulated_dli_mol_m2_d
    )
    was_lit_before_dark = (
        inp.prev_light_level_pct is not None and inp.prev_light_level_pct > 0.0
    ) or (
        not by_role(snapshot.actuators, ActuatorRole.GROW_LIGHT)
        and snapshot.operating_mode is OperatingMode.AUTOPILOT
        and not snapshot.counters.thermal_shutoff_latched
    )
    if inp.is_lights_on:
        dli_dt_seconds = (
            min(inp.dt_seconds, inp.elapsed_since_lights_on_s)
            if inp.crossed_lights_on
            else inp.dt_seconds
        )
        dli_is_lit = True
        dli_level_pct = inp.light_level_pct
    elif (
        not inp.crossed_lights_on
        and was_lit_before_dark
        and inp.elapsed_into_dark_s is not None
        and 0.0 < inp.elapsed_into_dark_s < inp.dt_seconds
    ):
        # Credit the lit fraction of a tick that straddled the lights-off boundary.
        dli_dt_seconds = inp.dt_seconds - inp.elapsed_into_dark_s
        dli_is_lit = True
        dli_level_pct = (
            inp.prev_light_level_pct
            if inp.prev_light_level_pct is not None
            else snapshot.targets.default_light_intensity_pct
        )
    else:
        dli_dt_seconds = inp.dt_seconds
        dli_is_lit = False
        dli_level_pct = inp.light_level_pct

    return integrate_dli_step(
        base_dli,
        dt_seconds=dli_dt_seconds,
        is_lights_on=dli_is_lit,
        measured_ppfd_umol=snapshot.growbox.ppfd_umol,
        nominal_ppfd_umol=snapshot.config.nominal_ppfd_umol,
        dim_level_pct=dli_level_pct,
    )


_TRACKED_ENERGY_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {
        ActuatorRole.GROW_LIGHT,
        ActuatorRole.EXHAUST_FAN,
        ActuatorRole.CIRCULATION_FAN,
        ActuatorRole.DEHUMIDIFIER,
        ActuatorRole.HUMIDIFIER,
        ActuatorRole.COOLER,
        ActuatorRole.HEATER,
    }
)


def _compute_delta_kwh_by_role(
    actuators: tuple[ActuatorStateSnapshot, ...],
    dt_hours: float,
) -> tuple[float, dict[str, float], bool]:
    """Integrate tick energy (kWh) overall and per role, deduplicating shared power sensors.

    Unavailable/non-finite power readings are skipped (never filled as 0). Shared multi-role
    power sensors are attributed to ``other`` so no single role is overstated.
    """
    seen_power_sensors: set[str] = set()
    total_watts = 0.0
    role_watts: dict[str, float] = {}
    any_valid_reading = False
    for act in actuators:
        if act.power_w is None or not math.isfinite(act.power_w):
            continue
        if act.power_sensor_id is not None:
            if act.power_sensor_id in seen_power_sensors:
                continue
            seen_power_sensors.add(act.power_sensor_id)
        any_valid_reading = True
        watts = max(0.0, act.power_w)
        total_watts += watts
        if watts > 0.0:
            bucket = (
                "other"
                if (act.power_sensor_shared or act.role not in _TRACKED_ENERGY_ROLES)
                else act.role.value
            )
            role_watts[bucket] = role_watts.get(bucket, 0.0) + watts
    total_kwh = (total_watts * dt_hours) / 1000.0
    role_kwh = {role: (watts * dt_hours) / 1000.0 for role, watts in role_watts.items()}
    return total_kwh, role_kwh, any_valid_reading


def _merge_role_energy(
    prev_pairs: tuple[tuple[str, float], ...],
    delta_by_role: Mapping[str, float],
) -> tuple[tuple[str, float], ...]:
    if not delta_by_role:
        return prev_pairs
    merged = {k: max(0.0, float(v)) for k, v in prev_pairs if k and v > 0.0}
    for role, dkwh in delta_by_role.items():
        if dkwh > 0.0 and math.isfinite(dkwh):
            merged[role] = round(merged.get(role, 0.0) + dkwh, 5)
    return tuple(sorted((k, v) for k, v in merged.items() if v > 0.0))


def _update_light_dim_curve(
    snapshot: TickSnapshot,
    inp: CounterUpdateInput,
) -> tuple[tuple[tuple[int, float], ...], int | None, float]:
    """Learn (10% dim bucket -> EMA watts) after >= 5 min stable dedicated grow-light operation (#34 S4)."""
    prev = snapshot.counters
    if not inp.is_lights_on or inp.thermal_shutoff_latched or inp.dt_seconds <= 0.0:
        return prev.light_dim_curve, None, 0.0

    dedicated_lights = [
        act
        for act in snapshot.actuators
        if act.role is ActuatorRole.GROW_LIGHT
        and act.is_on
        and not act.power_sensor_shared
        and act.power_w is not None
        and math.isfinite(act.power_w)
        and act.power_w > 0.0
        and act.level_pct is not None
        and math.isfinite(act.level_pct)
        and act.level_pct >= 5.0
    ]
    if not dedicated_lights:
        return prev.light_dim_curve, None, 0.0

    avg_level = sum(float(a.level_pct) for a in dedicated_lights if a.level_pct is not None) / len(
        dedicated_lights
    )
    step = DEFAULT_LIGHT_DIM_CURVE_BUCKET_STEP_PCT
    bucket = max(step, min(100, int(round(avg_level / step) * step)))
    observed_watts = sum(float(a.power_w) for a in dedicated_lights if a.power_w is not None)

    if prev.light_dim_stable_bucket != bucket:
        return prev.light_dim_curve, bucket, 0.0

    stable_s = min(
        DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
        max(0.0, prev.light_dim_stable_seconds) + inp.dt_seconds,
    )
    if stable_s < DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS:
        return prev.light_dim_curve, bucket, round(stable_s, 2)

    curve = dict(prev.light_dim_curve)
    if bucket in curve:
        alpha = DEFAULT_LIGHT_DIM_CURVE_EMA_ALPHA
        curve[bucket] = round(curve[bucket] * (1.0 - alpha) + observed_watts * alpha, 2)
    else:
        curve[bucket] = round(observed_watts, 2)
    return tuple(sorted(curve.items())), bucket, round(stable_s, 2)


DRYING_EQUILIBRIUM_RESET_MARGIN_PCT: Final = 2.0

type DryingEquilibriumState = Literal[
    "ready", "holding", "paused_intervention", "reset_high_rh", "waiting_rh", "unavailable"
]


def drying_equilibrium_state(
    rh_pct: float | None,
    *,
    ready: bool,
    active_moisture_intervention: bool,
) -> DryingEquilibriumState:
    """Classify the Drying 60/60 equilibrium state (single source for engine and UI).

    Returns ``ready``, ``unavailable``, ``paused_intervention``, ``reset_high_rh``,
    ``holding`` or ``waiting_rh``.
    """
    if ready:
        return "ready"
    if rh_pct is None:
        return "unavailable"
    # High-RH breach (> 64%) always triggers an immediate hard reset even while exhaust/dehum runs.
    if rh_pct > DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT + DRYING_EQUILIBRIUM_RESET_MARGIN_PCT:
        return "reset_high_rh"
    if active_moisture_intervention:
        return "paused_intervention"
    if DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT <= rh_pct <= DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT:
        return "holding"
    return "waiting_rh"


def _update_drying_equilibrium(
    prev_eq_hours: float,
    prev_intervention_seconds: float,
    *,
    phase: GrowthPhase,
    grow_metrics: PsychrometricMetrics | None,
    active_moisture_intervention: bool,
    dt_seconds: float,
) -> tuple[float, float]:
    """Track passive 60/60 equilibrium hours; soft-pause brief interventions up to 15 min (CG-24)."""
    if phase is not GrowthPhase.DRYING:
        return 0.0, 0.0
    if grow_metrics is None:
        return prev_eq_hours, prev_intervention_seconds
    state = drying_equilibrium_state(
        grow_metrics.relative_humidity_pct,
        ready=False,
        active_moisture_intervention=active_moisture_intervention,
    )
    if state == "reset_high_rh":
        return 0.0, 0.0
    if state == "paused_intervention":
        new_int_s = prev_intervention_seconds + max(0.0, dt_seconds)
        if new_int_s >= DEFAULT_DRYING_INTERVENTION_RESET_SECONDS:
            return 0.0, round(new_int_s, 2)
        return prev_eq_hours, round(new_int_s, 2)
    if state == "holding":
        return round(prev_eq_hours + (dt_seconds / _SECONDS_PER_HOUR), 4), 0.0
    return prev_eq_hours, 0.0


def _update_lamp_warmup_learning(
    snapshot: TickSnapshot,
    inp: CounterUpdateInput,
) -> tuple[float | None, float | None]:
    """Learn 30-min post-lights-on lamp warming rate via EMA for feed-forward hold (CG-07 S2)."""
    prev = snapshot.counters
    targets = snapshot.targets
    has_split = not targets.lock_light_off and 0.0 < targets.hours_on < 24.0
    if not has_split or not inp.photo_is_day:
        return prev.lamp_warmup_rise_c, None
    t_tent = snapshot.growbox.temperature_c
    if t_tent is None or not math.isfinite(t_tent):
        return prev.lamp_warmup_rise_c, prev.lights_on_start_temp_c
    mins = inp.minutes_into_period
    if mins < 5.0 and (inp.crossed_lights_on or prev.lights_on_start_temp_c is None):
        if inp.is_lights_on and inp.light_level_pct > 0.0 and not inp.thermal_shutoff_latched:
            return prev.lamp_warmup_rise_c, round(t_tent, 2)
        return prev.lamp_warmup_rise_c, prev.lights_on_start_temp_c
    if 25.0 <= mins <= 35.0 and prev.lights_on_start_temp_c is not None:
        if inp.is_lights_on and not inp.thermal_shutoff_latched:
            observed = max(
                0.0,
                min(DEFAULT_LAMP_WARMUP_MAX_RISE_C, t_tent - prev.lights_on_start_temp_c),
            )
            ema = (
                observed
                if prev.lamp_warmup_rise_c is None
                else (0.7 * prev.lamp_warmup_rise_c + 0.3 * observed)
            )
            return round(ema, 3), None
        return prev.lamp_warmup_rise_c, None
    if mins > 35.0:
        return prev.lamp_warmup_rise_c, None
    return prev.lamp_warmup_rise_c, prev.lights_on_start_temp_c


def evaluate_limited_actuators(
    commands: Sequence[ActuatorCommand],
    *,
    prev_binding_seconds: Sequence[tuple[str, float]],
    out_of_band_by_role: Mapping[str, bool],
    dt_seconds: float,
    managed_roles: frozenset[str],
) -> tuple[tuple[LimitedActuatorSummary, ...], tuple[tuple[str, float], ...]]:
    """Advance per-role limit-binding timers (10 min + hysteresis) and build summaries."""
    prev_map = dict(prev_binding_seconds)
    next_map = {k: v for k, v in prev_map.items() if k not in managed_roles and v > 0.0}
    cmds_by_role: dict[str, list[ActuatorCommand]] = {}
    for cmd in commands:
        role_key = cmd.role.value
        if role_key in managed_roles and cmd.limit is not None:
            cmds_by_role.setdefault(role_key, []).append(cmd)

    summaries: list[LimitedActuatorSummary] = []
    safe_dt = max(0.0, dt_seconds)
    for role_key in sorted(managed_roles):
        role_cmds = cmds_by_role.get(role_key)
        if not role_cmds:
            continue
        prev_sec = max(0.0, prev_map.get(role_key, 0.0))
        any_safety_capped = any(
            cmd.limit is not None and cmd.limit.safety_purge_capped for cmd in role_cmds
        )
        target_out_of_band = bool(out_of_band_by_role.get(role_key, False))
        if any_safety_capped:
            next_sec = DEFAULT_LIMIT_RELEVANCE_SECONDS
        elif target_out_of_band:
            next_sec = min(DEFAULT_LIMIT_RELEVANCE_SECONDS, prev_sec + safe_dt)
        else:
            # Decay at 2x speed while limit still binds in-band to prevent band-edge flicker.
            next_sec = max(0.0, prev_sec - 2.0 * safe_dt)
        if next_sec > 0.0:
            next_map[role_key] = round(next_sec, 2)
        role_relevant = (
            any_safety_capped
            or next_sec >= DEFAULT_LIMIT_RELEVANCE_SECONDS
            or (
                prev_sec >= DEFAULT_LIMIT_RELEVANCE_SECONDS
                and next_sec >= DEFAULT_LIMIT_RELEVANCE_SECONDS * 0.5
            )
        )
        for cmd in role_cmds:
            lim = cmd.limit
            if lim is None:
                continue
            summaries.append(
                LimitedActuatorSummary(
                    role=cmd.role,
                    actuator_id=cmd.actuator_id,
                    kind=lim.kind,
                    unconstrained_pct=lim.unconstrained_pct,
                    applied_pct=lim.applied_pct,
                    relevant=lim.safety_purge_capped or role_relevant,
                    safety_purge_capped=lim.safety_purge_capped,
                    priority=cmd.priority,
                )
            )
    return tuple(summaries), tuple(sorted(next_map.items()))


def update_counters(
    snapshot: TickSnapshot,
    inp: CounterUpdateInput,
) -> tuple[PersistentCounters, StabilityBreakdown]:
    """Advance DLI, AKF wear, energy, drying equilibrium, stability EMA, and unmet demand."""
    prev = snapshot.counters
    dt_hours = inp.dt_seconds / _SECONDS_PER_HOUR

    dli = _integrate_tick_dli(snapshot, inp)

    akf_wear = prev.carbon_filter_wear_hours
    if snapshot.config.carbon_filter_installed and inp.exhaust_on and dt_hours > 0.0:
        rh = inp.grow_metrics.relative_humidity_pct if inp.grow_metrics is not None else 55.0
        akf_wear = round(akf_wear + dt_hours * carbon_filter_wear_multiplier(rh), 4)

    delta_kwh, role_delta_kwh, any_power_reading = _compute_delta_kwh_by_role(
        snapshot.actuators, dt_hours
    )
    energy_kwh = round(prev.energy_kwh_current_run + delta_kwh, 5)
    lifetime_kwh = round(prev.lifetime_energy_kwh + delta_kwh, 5)
    phase_energy_kwh = round(prev.phase_energy_kwh + delta_kwh, 5)
    # Only advance phase energy hours on ticks with valid power readings so unavailable sensor
    # gaps do not artificially depress the phase's kWh/day rate (#34).
    phase_energy_hours = (
        round(prev.phase_energy_hours + dt_hours, 4)
        if (any_power_reading and dt_hours > 0.0)
        else prev.phase_energy_hours
    )
    role_energy_kwh = _merge_role_energy(prev.role_energy_kwh, role_delta_kwh)
    light_dim_curve, light_dim_bucket, light_dim_stable_s = _update_light_dim_curve(snapshot, inp)

    eq_hours, eq_int_seconds = _update_drying_equilibrium(
        prev.drying_equilibrium_hours,
        prev.drying_intervention_seconds,
        phase=snapshot.targets.phase,
        grow_metrics=inp.grow_metrics,
        active_moisture_intervention=inp.active_moisture_intervention,
        dt_seconds=inp.dt_seconds,
    )
    lamp_warmup_rise_c, lights_on_start_temp_c = _update_lamp_warmup_learning(snapshot, inp)

    breakdown = compute_stability_breakdown(
        snapshot,
        photo_is_day=inp.photo_is_day,
        grow_metrics=inp.grow_metrics,
    )
    stability = (
        prev.stability_score_ema
        if breakdown.instant_score is None
        else round(prev.stability_score_ema * 0.9 + breakdown.instant_score * 0.1, 2)
    )

    run_stab_sum = prev.run_stability_sum_hours
    run_stab_hours = prev.run_stability_hours
    unmet = prev.unmet_demand
    # Exclude tending/standby ticks so open-door maintenance does not skew run averages or demand.
    if not inp.tending_active and dt_hours > 0.0 and breakdown.instant_score is not None:
        run_stab_sum = round(run_stab_sum + breakdown.instant_score * dt_hours, 4)
        run_stab_hours = round(run_stab_hours + dt_hours, 4)
        if snapshot.targets.phase is not GrowthPhase.CURING:
            flags = inp.unmet_flags
            unmet = UnmetDemandCounters(
                observed_hours=round(unmet.observed_hours + dt_hours, 4),
                unmet_dehumidify_hours=round(
                    unmet.unmet_dehumidify_hours + (dt_hours if flags.dehum else 0.0), 4
                ),
                unmet_humidify_hours=round(
                    unmet.unmet_humidify_hours + (dt_hours if flags.hum else 0.0), 4
                ),
                unmet_heating_hours=round(
                    unmet.unmet_heating_hours + (dt_hours if flags.heat else 0.0), 4
                ),
                unmet_cooling_hours=round(
                    unmet.unmet_cooling_hours + (dt_hours if flags.cool else 0.0), 4
                ),
                heat_humidity_conflict_hours=round(
                    unmet.heat_humidity_conflict_hours
                    + (dt_hours if flags.heat_humidity_conflict else 0.0),
                    4,
                ),
                user_capped_exhaust_hours=round(
                    unmet.user_capped_exhaust_hours
                    + (dt_hours if flags.user_capped_exhaust else 0.0),
                    4,
                ),
                user_capped_circulation_hours=round(
                    unmet.user_capped_circulation_hours
                    + (dt_hours if flags.user_capped_circulation else 0.0),
                    4,
                ),
                user_capped_light_hours=round(
                    unmet.user_capped_light_hours + (dt_hours if flags.user_capped_light else 0.0),
                    4,
                ),
                user_capped_lung_ventilation_hours=unmet.user_capped_lung_ventilation_hours,
                stratification_hours=round(
                    unmet.stratification_hours + (dt_hours if flags.stratified else 0.0),
                    4,
                ),
            )

    return (
        replace(
            prev,
            accumulated_dli_mol_m2_d=dli,
            carbon_filter_wear_hours=akf_wear,
            energy_kwh_current_run=energy_kwh,
            lifetime_energy_kwh=lifetime_kwh,
            phase_energy_kwh=phase_energy_kwh,
            phase_energy_hours=phase_energy_hours,
            role_energy_kwh=role_energy_kwh,
            light_dim_curve=light_dim_curve,
            light_dim_stable_bucket=light_dim_bucket,
            light_dim_stable_seconds=light_dim_stable_s,
            pi_integral_error=inp.new_pi_integral,
            exhaust_saturated_seconds=inp.new_exhaust_saturated_seconds,
            cooler_latched=inp.new_cooler_latched,
            heater_latched=inp.new_heater_latched,
            dehumidifier_latched=inp.new_dehumidifier_latched,
            humidifier_latched=inp.new_humidifier_latched,
            lung_cool_assist_latched=inp.new_lung_cool_assist_latched,
            lung_dehum_assist_latched=inp.new_lung_dehum_assist_latched,
            lung_cool_setpoint_offset_c=inp.new_lung_cool_setpoint_offset_c,
            room_to_tent_gain=inp.new_room_to_tent_gain,
            lung_cool_baseline_room_temp_c=inp.new_lung_cool_baseline_room_temp_c,
            lung_cool_baseline_tent_temp_c=inp.new_lung_cool_baseline_tent_temp_c,
            lung_cool_no_benefit=inp.new_lung_cool_no_benefit,
            drying_equilibrium_hours=eq_hours,
            drying_intervention_seconds=eq_int_seconds,
            lamp_warmup_rise_c=lamp_warmup_rise_c,
            lights_on_start_temp_c=lights_on_start_temp_c,
            last_door_open_utc=inp.last_door_open,
            last_tick_utc=snapshot.now_utc,
            stability_score_ema=stability,
            run_stability_sum_hours=run_stab_sum,
            run_stability_hours=run_stab_hours,
            ppfd_target_dim_pct=inp.ppfd_target_dim_pct,
            heat_limited_light_cut_pct=inp.new_heat_limited_light_cut_pct,
            thermal_shutoff_latched=inp.thermal_shutoff_latched,
            limit_binding_seconds=inp.new_limit_binding_seconds,
            saturation_active_seconds=inp.new_saturation_active_seconds,
            role_load=prev.role_load if inp.new_role_load is None else inp.new_role_load,
            unmet_demand=unmet,
        ),
        breakdown,
    )


def format_advisor_summary(
    status: ControllerStatus,
    reason_key: str,
    commands: tuple[ActuatorCommand, ...],
) -> str:
    """Format a compact read-only recommendation string for Advisor mode."""
    parts = [f"{status.value} ({reason_key})"]
    for cmd in commands:
        state_txt = (
            f"{cmd.level_pct:.0f}%"
            if (cmd.turn_on and cmd.level_pct is not None)
            else ("on" if cmd.turn_on else "off")
        )
        parts.append(f"{cmd.role.value}={state_txt}")
    return " · ".join(parts)
