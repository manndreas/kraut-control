"""Pure tick context, zone metrics, contact debounce, and headline-status resolution."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time, timedelta

from ..const import (
    DEFAULT_TRANSITION_WINDOW_MINUTES,
    STABILITY_MOLD_PENALTY_PER_RH,
    STABILITY_TEMP_PENALTY_PER_C,
    STABILITY_VPD_PENALTY_PER_KPA,
)
from .lighting import LightScheduleDecision
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    LightsOnShiftState,
    PriorityTier,
    PsychrometricMetrics,
    RangeBand,
    SafetyEvent,
    StabilityBreakdown,
    TickSnapshot,
    ZoneEnvironment,
    is_vpd_control_active,
)
from .photoperiod import PhotoperiodWindow
from .psychrometrics import compute_psychrometrics, effective_leaf_temperature_c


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
    empty_tank_actuator_ids: frozenset[str]
    burp_ids: tuple[str, ...]
    next_wakeup: datetime
    next_light_transition_utc: datetime | None
    safety_events: tuple[SafetyEvent, ...]
    updated_lights_on_shift: LightsOnShiftState | None = None
    completed_lights_on_time: time | None = None

    @property
    def empty_tank_detected(self) -> bool:
        """Return True when any appliance has an active empty-tank wattage fault."""
        return bool(self.empty_tank_actuator_ids)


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
    has_split = (
        targets.is_split_photoperiod
        if effective_hours_on is None
        else (not targets.lock_light_off and 0.0 < effective_hours_on < 24.0)
    )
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
    has_manual_hold = any(a.is_manual_hold_active(s.snapshot.now_utc) for a in s.snapshot.actuators)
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

    targets = snapshot.targets
    temp_band = targets.day_temp_c if photo_is_day else targets.night_temp_c
    temp_penalty = (
        abs(temp_band.signed_error(grow_metrics.air_temp_c)) * STABILITY_TEMP_PENALTY_PER_C
        if targets.control_temperature
        else 0.0
    )
    vpd_active = is_vpd_control_active(
        is_lights_on=photo_is_day,
        phase=targets.phase,
        target_vpd=targets.target_leaf_vpd_kpa,
        vpd_control_24h=targets.vpd_control_24h,
    )
    if vpd_active and targets.target_leaf_vpd_kpa is not None:
        vpd_dev = abs(targets.target_leaf_vpd_kpa.signed_error(grow_metrics.leaf_vpd_kpa))
        vpd_penalty = vpd_dev * STABILITY_VPD_PENALTY_PER_KPA
    elif targets.control_rh:
        rh_dev = abs(targets.target_rh_pct.signed_error(grow_metrics.relative_humidity_pct))
        vpd_penalty = rh_dev * STABILITY_MOLD_PENALTY_PER_RH
    else:
        vpd_penalty = 0.0

    rh_excess = max(0.0, grow_metrics.relative_humidity_pct - targets.effective_max_rh_pct)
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
