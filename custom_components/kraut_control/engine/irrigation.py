"""Pure 5-layer safe modular irrigation & substrate crop-steering state machine."""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime, time, timedelta
from enum import StrEnum
from typing import Final, Literal

from ..const import (
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_MAX_EC_MS_CM,
    DEFAULT_MAX_PH,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_MAX_WATER_TEMP_C,
    DEFAULT_MIN_EC_MS_CM,
    DEFAULT_MIN_PH,
    DEFAULT_MIN_WATER_TEMP_C,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_PUMP_MIN_WATTS,
    MAX_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_SPAN_PCT,
)
from .models import (
    ActuatorCommand,
    ActuatorRole,
    GrowthPhase,
    OperatingMode,
    PriorityTier,
    RangeBand,
    SafetyEvent,
    SubstrateType,
    ZoneKind,
)
from .photoperiod import (
    PhotoperiodWindow,
    evaluate_photoperiod_window,
    resolve_local_cycle_anchors,
)
from .profiles import get_substrate_profile

_FLOWER_STEERING_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
    }
)
_NO_IRRIGATION_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)


def _finite_or_none(value: float | None) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return value


def _non_negative_finite(value: float) -> float:
    return value if (math.isfinite(value) and value > 0.0) else 0.0


def _sanitize_telemetry(telemetry: IrrigationZoneTelemetry) -> IrrigationZoneTelemetry:
    return replace(
        telemetry,
        soil_moisture_vwc_pct=_finite_or_none(telemetry.soil_moisture_vwc_pct),
        pump_power_w=_finite_or_none(telemetry.pump_power_w),
        ec_ms_cm=_finite_or_none(telemetry.ec_ms_cm),
        ph=_finite_or_none(telemetry.ph),
        water_temp_c=_finite_or_none(telemetry.water_temp_c),
    )


class IrrigationMode(StrEnum):
    """Supported irrigation operating modes."""

    INTERVAL = "interval"
    MOISTURE_AUTOPILOT = "moisture_autopilot"


class IrrigationZoneStatus(StrEnum):
    """Recorder-clean ENUM states for an irrigation zone."""

    IDLE = "idle"
    PULSING = "pulsing"
    SOAKING = "soaking"
    MANUAL_PULSE = "manual_pulse"
    DARK_WINDOW_BLOCKED = "dark_window_blocked"
    LEAK_SENSOR_UNAVAILABLE = "leak_sensor_unavailable"
    SENSOR_UNAVAILABLE = "sensor_unavailable"
    LOCKED_LEAK = "locked_leak"
    LOCKED_EMPTY_RESERVOIR = "locked_empty_reservoir"
    LOCKED_DAILY_CAP = "locked_daily_cap"
    LOCKED_PULSE_WATCHDOG = "locked_pulse_watchdog"
    LOCKED_NO_MOISTURE_RESPONSE = "locked_no_moisture_response"
    STANDBY = "standby"


@dataclass(frozen=True, slots=True)
class IrrigationZoneConfig:
    """Immutable configuration of a single modular irrigation zone."""

    zone_id: str
    name: str
    actuator_id: str
    substrate: SubstrateType = SubstrateType.STANDARD_SOIL
    mode: IrrigationMode = IrrigationMode.INTERVAL
    interval_hours: float = DEFAULT_INTERVAL_HOURS
    pulse_seconds: float = DEFAULT_PULSE_SECONDS
    max_pulse_watchdog_seconds: float = DEFAULT_MAX_PULSE_WATCHDOG_SECONDS
    daily_max_seconds: float = DEFAULT_DAILY_MAX_SECONDS
    min_ec_ms_cm: float = DEFAULT_MIN_EC_MS_CM
    max_ec_ms_cm: float = DEFAULT_MAX_EC_MS_CM
    min_ph: float = DEFAULT_MIN_PH
    max_ph: float = DEFAULT_MAX_PH
    min_water_temp_c: float = DEFAULT_MIN_WATER_TEMP_C
    max_water_temp_c: float = DEFAULT_MAX_WATER_TEMP_C
    custom_vwc_low_pct: float | None = None
    custom_vwc_high_pct: float | None = None


@dataclass(frozen=True, slots=True)
class IrrigationZoneTelemetry:
    """Observed sensor inputs for one irrigation zone on the current tick."""

    soil_moisture_vwc_pct: float | None = None
    leak_detected: bool = False
    leak_sensor_unavailable: bool = False
    reservoir_empty: bool = False
    actuator_is_on: bool = False
    pump_power_w: float | None = None
    ec_ms_cm: float | None = None
    ph: float | None = None
    water_temp_c: float | None = None


@dataclass(frozen=True, slots=True)
class IrrigationZonePersistentState:
    """Reboot-persisted state of one irrigation zone across ticks and restarts."""

    daily_runtime_seconds: float = 0.0
    pulse_started_at: datetime | None = None
    pulse_target_seconds: float | None = None
    pulse_is_manual: bool = False
    soak_until: datetime | None = None
    last_completed_watering_at: datetime | None = None
    cycle_baseline_vwc_pct: float | None = None
    pulses_in_current_cycle: int = 0
    locked_status: IrrigationZoneStatus | None = None
    manual_pulse_requested: bool = False


@dataclass(frozen=True, slots=True)
class IrrigationZoneResult:
    """Deterministic decision output for one irrigation zone."""

    zone_id: str
    status: IrrigationZoneStatus
    command: ActuatorCommand
    state: IrrigationZonePersistentState
    target_vwc_band: RangeBand
    safety_events: tuple[SafetyEvent, ...] = ()
    nutrient_drift_detected: bool = False
    next_transition_utc: datetime | None = None
    advisor_recommendation: str | None = None
    advisor_reason_key: str | None = None
    advisor_pulse_seconds: float | None = None


_DEFAULT_ZONE_STATE = IrrigationZonePersistentState()


def has_custom_vwc_band(
    custom_low_pct: float | None,
    custom_high_pct: float | None,
) -> bool:
    """Return True when both custom VWC bounds form a valid per-zone target corridor."""
    low = _finite_or_none(custom_low_pct)
    high = _finite_or_none(custom_high_pct)
    return (
        low is not None
        and high is not None
        and MIN_CUSTOM_VWC_PCT <= low <= MAX_CUSTOM_VWC_PCT
        and MIN_CUSTOM_VWC_PCT <= high <= MAX_CUSTOM_VWC_PCT
        and (high - low) >= MIN_CUSTOM_VWC_SPAN_PCT
    )


def resolve_zone_vwc_band(
    substrate: SubstrateType,
    phase: GrowthPhase,
    *,
    custom_low_pct: float | None = None,
    custom_high_pct: float | None = None,
) -> RangeBand:
    """Return the active VWC target band (per-zone custom override or phase substrate preset)."""
    if has_custom_vwc_band(custom_low_pct, custom_high_pct):
        assert custom_low_pct is not None and custom_high_pct is not None
        return RangeBand(low=round(custom_low_pct, 1), high=round(custom_high_pct, 1))
    profile = get_substrate_profile(substrate)
    if phase in _FLOWER_STEERING_PHASES:
        return profile.flower_vwc_pct
    return profile.veg_vwc_pct


def _evaluate_safety_lockouts(
    *,
    now_utc: datetime,
    config: IrrigationZoneConfig,
    telemetry: IrrigationZoneTelemetry,
    state: IrrigationZonePersistentState,
    daily_s: float,
    safe_pulse_s: float,
    safe_watchdog_s: float,
    safe_daily_max_s: float,
    target_pulse_dur: float,
    vwc_band: RangeBand,
    events: list[SafetyEvent],
    nutrient_drift: bool,
) -> IrrigationZoneResult | None:
    """Evaluate Layers 1–5 safety interlocks in strict P0 -> P1 -> P2 priority order."""
    # Layer 1: Leak-Sensor Emergency Lockout (P0 — Non-Negotiable)
    if telemetry.leak_detected or state.locked_status is IrrigationZoneStatus.LOCKED_LEAK:
        events.append(
            SafetyEvent(
                code=f"irrigation_leak_lockout:{config.zone_id}",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="irrigation_emergency_leak_cutoff",
                zone=ZoneKind.GROWBOX,
                target_id=config.zone_id,
            )
        )
        return _locked_result(
            config=config,
            status=IrrigationZoneStatus.LOCKED_LEAK,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_leak_lockout",
            daily_s=daily_s,
            last_watered=state.last_completed_watering_at,
            vwc_band=vwc_band,
            events=events,
            nutrient_drift=nutrient_drift,
        )

    elapsed_pulse_s = (
        (now_utc - state.pulse_started_at).total_seconds()
        if state.pulse_started_at is not None
        else None
    )

    # Layer 3: Max-Pulse Runtime Watchdog (P0 — catches stuck relays / missed ticks)
    # When watchdog <= pulse_seconds, add 5s grace so normal tick completion finishes cleanly
    # instead of tripping P0 lockout on the completion tick (0s watchdog stays immediate).
    effective_watchdog_s = (
        safe_watchdog_s
        if safe_watchdog_s > safe_pulse_s
        else (safe_watchdog_s + 5.0 if safe_watchdog_s > 0.0 else 0.0)
    )
    if state.locked_status is IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG or (
        elapsed_pulse_s is not None and elapsed_pulse_s >= effective_watchdog_s
    ):
        events.append(
            SafetyEvent(
                code=f"irrigation_pulse_watchdog:{config.zone_id}",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="irrigation_max_pulse_watchdog_tripped",
                target_id=config.zone_id,
            )
        )
        return _locked_result(
            config=config,
            status=IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="max_pulse_watchdog_cutoff",
            daily_s=daily_s,
            last_watered=state.last_completed_watering_at,
            vwc_band=vwc_band,
            events=events,
            nutrient_drift=nutrient_drift,
        )

    # Layer 4: Persistent Daily Runtime Cap (P1)
    pulse_completing_now = (
        elapsed_pulse_s is not None
        and elapsed_pulse_s >= 0.0
        and elapsed_pulse_s >= target_pulse_dur
    )
    # 5s completion tolerance absorbs tick jitter for a pulse already bounded to remaining budget;
    # 0.5s absorbs float rounding outside completion without allowing overruns.
    cap_tolerance = 5.0 if pulse_completing_now else 0.5
    if (
        state.locked_status is IrrigationZoneStatus.LOCKED_DAILY_CAP
        or daily_s > safe_daily_max_s + cap_tolerance
        or (
            daily_s >= safe_daily_max_s
            and (
                (state.pulse_started_at is not None and not pulse_completing_now)
                or state.manual_pulse_requested
            )
        )
    ):
        events.append(
            SafetyEvent(
                code=f"irrigation_daily_cap:{config.zone_id}",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="irrigation_daily_runtime_cap_reached",
                target_id=config.zone_id,
            )
        )
        return _locked_result(
            config=config,
            status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            reason_key="daily_runtime_cap_cutoff",
            daily_s=daily_s,
            last_watered=state.last_completed_watering_at,
            vwc_band=vwc_band,
            events=events,
            nutrient_drift=nutrient_drift,
        )

    # Layer 5: Closed-Loop ΔVWC Response Watchdog (P1 — dislodged dripper/probe)
    if state.locked_status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE:
        events.append(
            SafetyEvent(
                code=f"irrigation_no_vwc_response:{config.zone_id}",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="irrigation_no_soil_moisture_response",
                target_id=config.zone_id,
            )
        )
        return _locked_result(
            config=config,
            status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            reason_key="no_moisture_response_lockout",
            daily_s=daily_s,
            last_watered=state.last_completed_watering_at,
            vwc_band=vwc_band,
            events=events,
            nutrient_drift=nutrient_drift,
        )

    # Fail-safe (P1): configured leak sensor unavailable blocks automatic watering
    # (does not clear an already latched LOCKED_EMPTY_RESERVOIR state)
    if (
        telemetry.leak_sensor_unavailable
        and not state.manual_pulse_requested
        and not state.pulse_is_manual
        and state.locked_status is not IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    ):
        events.append(
            SafetyEvent(
                code=f"irrigation_leak_sensor_unavailable:{config.zone_id}",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="irrigation_leak_sensor_unavailable",
                zone=ZoneKind.GROWBOX,
                target_id=config.zone_id,
            )
        )
        return IrrigationZoneResult(
            zone_id=config.zone_id,
            status=IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
            command=ActuatorCommand(
                actuator_id=config.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                level_pct=0.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="leak_sensor_unavailable",
            ),
            state=replace(
                state,
                daily_runtime_seconds=daily_s,
                pulse_started_at=None,
                pulse_target_seconds=None,
                pulse_is_manual=False,
                locked_status=None,
                manual_pulse_requested=False,
            ),
            target_vwc_band=vwc_band,
            safety_events=tuple(events),
            nutrient_drift_detected=nutrient_drift,
        )

    # Layer 2: Dry-Run & Empty-Reservoir Lockout (P2 — float switch or low pump W)
    # 5s startup grace lets smart-plug power sensors report load before checking dry-run watts.
    low_pump_wattage_dry_run = (
        elapsed_pulse_s is not None
        and elapsed_pulse_s >= 5.0
        and telemetry.pump_power_w is not None
        and telemetry.pump_power_w < DEFAULT_PUMP_MIN_WATTS
    )
    if (
        telemetry.reservoir_empty
        or low_pump_wattage_dry_run
        or state.locked_status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    ):
        events.append(
            SafetyEvent(
                code=f"irrigation_empty_reservoir:{config.zone_id}",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="irrigation_reservoir_empty_or_dry_run",
                target_id=config.zone_id,
            )
        )
        return _locked_result(
            config=config,
            status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            reason_key="empty_reservoir_lockout",
            daily_s=daily_s,
            last_watered=state.last_completed_watering_at,
            vwc_band=vwc_band,
            events=events,
            nutrient_drift=nutrient_drift,
        )

    return None


def _evaluate_active_pulse(
    *,
    now_utc: datetime,
    config: IrrigationZoneConfig,
    state: IrrigationZonePersistentState,
    daily_s: float,
    safe_daily_max_s: float,
    target_pulse_dur: float,
    bounded_pulse_s: float,
    soak_minutes: float,
    vwc_band: RangeBand,
    events: list[SafetyEvent],
    nutrient_drift: bool,
) -> IrrigationZoneResult | None:
    """Handle manual Water Now starts, running pulses, and pulse-to-soak completion."""
    if state.manual_pulse_requested and state.pulse_started_at is None:
        if bounded_pulse_s <= 0.0:
            return IrrigationZoneResult(
                zone_id=config.zone_id,
                status=IrrigationZoneStatus.IDLE,
                command=ActuatorCommand(
                    actuator_id=config.actuator_id,
                    role=ActuatorRole.IRRIGATION_VALVE,
                    turn_on=False,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    reason_key="idle",
                ),
                state=replace(
                    state,
                    daily_runtime_seconds=daily_s,
                    manual_pulse_requested=False,
                ),
                target_vwc_band=vwc_band,
                safety_events=tuple(events),
                nutrient_drift_detected=nutrient_drift,
            )
        end_at = now_utc + timedelta(seconds=bounded_pulse_s)
        next_state = replace(
            state,
            daily_runtime_seconds=daily_s,
            pulse_started_at=now_utc,
            pulse_target_seconds=round(bounded_pulse_s, 3),
            pulse_is_manual=True,
            soak_until=None,
            locked_status=None,
            manual_pulse_requested=False,
        )
        return IrrigationZoneResult(
            zone_id=config.zone_id,
            status=IrrigationZoneStatus.MANUAL_PULSE,
            command=ActuatorCommand(
                actuator_id=config.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=True,
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                reason_key="manual_water_now_pulse",
            ),
            state=next_state,
            target_vwc_band=vwc_band,
            safety_events=tuple(events),
            nutrient_drift_detected=nutrient_drift,
            next_transition_utc=end_at,
        )

    if state.pulse_started_at is None:
        return None

    elapsed_pulse = (now_utc - state.pulse_started_at).total_seconds()
    # Backward clock jump (NTP step) mid-pulse: fail-safe close immediately so the valve
    # can never stay open beyond its bounded duration.
    if elapsed_pulse < 0.0:
        return IrrigationZoneResult(
            zone_id=config.zone_id,
            status=IrrigationZoneStatus.IDLE,
            command=ActuatorCommand(
                actuator_id=config.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                level_pct=0.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="pulse_complete",
            ),
            state=replace(
                state,
                daily_runtime_seconds=daily_s,
                pulse_started_at=None,
                pulse_target_seconds=None,
                pulse_is_manual=False,
                locked_status=None,
                manual_pulse_requested=False,
            ),
            target_vwc_band=vwc_band,
            safety_events=tuple(events),
            nutrient_drift_detected=nutrient_drift,
        )

    if elapsed_pulse < target_pulse_dur:
        remaining_pulse_s = min(
            target_pulse_dur - elapsed_pulse,
            max(0.0, safe_daily_max_s - daily_s),
        )
        end_at = now_utc + timedelta(seconds=remaining_pulse_s)
        status = (
            IrrigationZoneStatus.MANUAL_PULSE
            if state.pulse_is_manual
            else IrrigationZoneStatus.PULSING
        )
        pulse_priority = (
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
            if state.pulse_is_manual
            else PriorityTier.P3_AGRONOMIC_TARGET
        )
        pulse_reason = (
            "manual_water_now_pulse" if state.pulse_is_manual else "active_irrigation_pulse"
        )
        return IrrigationZoneResult(
            zone_id=config.zone_id,
            status=status,
            command=ActuatorCommand(
                actuator_id=config.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=True,
                priority=pulse_priority,
                reason_key=pulse_reason,
            ),
            state=replace(
                state,
                daily_runtime_seconds=daily_s,
                pulse_target_seconds=target_pulse_dur,
                soak_until=None,
                locked_status=None,
                manual_pulse_requested=False,
            ),
            target_vwc_band=vwc_band,
            safety_events=tuple(events),
            nutrient_drift_detected=nutrient_drift,
            next_transition_utc=end_at,
        )

    # Cap persisted runtime to the daily budget on clean completion within jitter tolerance
    # so the next idle tick (0.5 s tolerance) does not falsely latch LOCKED_DAILY_CAP.
    persisted_daily_s = min(daily_s, safe_daily_max_s)

    # Manual and interval pulses finish to IDLE; Moisture Autopilot enters soak.
    if state.pulse_is_manual or config.mode is IrrigationMode.INTERVAL:
        done_state = IrrigationZonePersistentState(
            daily_runtime_seconds=persisted_daily_s,
            last_completed_watering_at=now_utc,
        )
        return IrrigationZoneResult(
            zone_id=config.zone_id,
            status=IrrigationZoneStatus.IDLE,
            command=ActuatorCommand(
                actuator_id=config.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="pulse_complete",
            ),
            state=done_state,
            target_vwc_band=vwc_band,
            safety_events=tuple(events),
            nutrient_drift_detected=nutrient_drift,
        )

    soak_end = now_utc + timedelta(minutes=soak_minutes)
    soak_state = IrrigationZonePersistentState(
        daily_runtime_seconds=persisted_daily_s,
        soak_until=soak_end,
        last_completed_watering_at=now_utc,
        cycle_baseline_vwc_pct=state.cycle_baseline_vwc_pct,
        pulses_in_current_cycle=state.pulses_in_current_cycle + 1,
    )
    return IrrigationZoneResult(
        zone_id=config.zone_id,
        status=IrrigationZoneStatus.SOAKING,
        command=ActuatorCommand(
            actuator_id=config.actuator_id,
            role=ActuatorRole.IRRIGATION_VALVE,
            turn_on=False,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="soak_pause",
        ),
        state=soak_state,
        target_vwc_band=vwc_band,
        safety_events=tuple(events),
        nutrient_drift_detected=nutrient_drift,
        next_transition_utc=soak_end,
    )


def _evaluate_soak_window(
    *,
    now_utc: datetime,
    config: IrrigationZoneConfig,
    telemetry: IrrigationZoneTelemetry,
    state: IrrigationZonePersistentState,
    daily_s: float,
    soak_minutes: float,
    min_delta_vwc_pct: float,
    max_unresponsive_pulses: int,
    vwc_band: RangeBand,
    events: list[SafetyEvent],
    nutrient_drift: bool,
) -> tuple[IrrigationZoneResult | None, float | None, int]:
    """Evaluate active soak timers, target-VWC completion, and ΔVWC fault watchdogs."""
    active_baseline = _finite_or_none(state.cycle_baseline_vwc_pct)
    active_pulses = state.pulses_in_current_cycle
    if state.soak_until is None:
        return None, active_baseline, active_pulses

    if now_utc < state.soak_until:
        # Clamp soak_until against backward NTP jumps or shortened substrate soak profiles.
        max_soak_s = max(0.0, soak_minutes) * 60.0
        effective_soak_until = (
            now_utc + timedelta(seconds=max_soak_s)
            if (state.soak_until - now_utc).total_seconds() > max_soak_s
            else state.soak_until
        )
        return (
            IrrigationZoneResult(
                zone_id=config.zone_id,
                status=IrrigationZoneStatus.SOAKING,
                command=ActuatorCommand(
                    actuator_id=config.actuator_id,
                    role=ActuatorRole.IRRIGATION_VALVE,
                    turn_on=False,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    reason_key="soak_pause",
                ),
                state=replace(
                    state,
                    daily_runtime_seconds=daily_s,
                    pulse_started_at=None,
                    pulse_target_seconds=None,
                    pulse_is_manual=False,
                    soak_until=effective_soak_until,
                    locked_status=None,
                    manual_pulse_requested=False,
                ),
                target_vwc_band=vwc_band,
                safety_events=tuple(events),
                nutrient_drift_detected=nutrient_drift,
                next_transition_utc=effective_soak_until,
            ),
            active_baseline,
            active_pulses,
        )

    # Target VWC reached -> complete Pulse & Soak session cleanly before ΔVWC fault check
    if (
        telemetry.soil_moisture_vwc_pct is not None
        and telemetry.soil_moisture_vwc_pct >= vwc_band.high
    ):
        return (
            IrrigationZoneResult(
                zone_id=config.zone_id,
                status=IrrigationZoneStatus.IDLE,
                command=ActuatorCommand(
                    actuator_id=config.actuator_id,
                    role=ActuatorRole.IRRIGATION_VALVE,
                    turn_on=False,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    reason_key="target_vwc_reached",
                ),
                state=IrrigationZonePersistentState(
                    daily_runtime_seconds=daily_s,
                    last_completed_watering_at=state.last_completed_watering_at,
                ),
                target_vwc_band=vwc_band,
                safety_events=tuple(events),
                nutrient_drift_detected=nutrient_drift,
            ),
            active_baseline,
            active_pulses,
        )

    # Soak finished: verify incremental ΔVWC response across unresponsive pulses
    if telemetry.soil_moisture_vwc_pct is not None and active_baseline is not None:
        delta_vwc = telemetry.soil_moisture_vwc_pct - active_baseline
        if delta_vwc >= min_delta_vwc_pct:
            active_baseline = telemetry.soil_moisture_vwc_pct
            active_pulses = 0
        elif active_pulses >= max_unresponsive_pulses:
            events.append(
                SafetyEvent(
                    code=f"irrigation_no_vwc_response:{config.zone_id}",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="irrigation_no_soil_moisture_response",
                )
            )
            return (
                _locked_result(
                    config=config,
                    status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    reason_key="no_moisture_response_lockout",
                    daily_s=daily_s,
                    last_watered=state.last_completed_watering_at,
                    vwc_band=vwc_band,
                    events=events,
                    nutrient_drift=nutrient_drift,
                ),
                active_baseline,
                active_pulses,
            )

    return None, active_baseline, active_pulses


def effective_pulse_seconds(
    pulse_seconds: float,
    max_watchdog_seconds: float,
    remaining_budget_seconds: float,
) -> tuple[float, Literal["budget", "watchdog"] | None]:
    """Return the pulse bounded by watchdog and daily budget plus the cap reason.

    The cap label is ``None`` when uncapped, ``"budget"`` or ``"watchdog"``. A 0 s daily maximum
    leaves 0 s remaining budget, never unlimited.
    """
    safe_pulse = _non_negative_finite(pulse_seconds)
    safe_watchdog = _non_negative_finite(max_watchdog_seconds)
    safe_budget = _non_negative_finite(remaining_budget_seconds)
    effective = min(safe_pulse, safe_watchdog, safe_budget)
    cap: Literal["budget", "watchdog"] | None = None
    if 0.0 < round(effective, 1) < round(safe_pulse, 1):
        if safe_budget < min(safe_pulse, safe_watchdog):
            cap = "budget"
        elif safe_watchdog < safe_pulse:
            cap = "watchdog"
        else:
            cap = "budget"
    return effective, cap


def next_eligible_interval_utc(
    *,
    now_utc: datetime,
    last_watered_utc: datetime,
    interval_hours: float,
    substrate: SubstrateType,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool,
    to_local: Callable[[datetime], datetime],
) -> datetime | None:
    """Return the next eligible automatic interval, honoring crop-steering daytime windows.

    ``None`` means no eligible window exists (lights locked off, no photoperiod, or a day
    shorter than the substrate's post-on delay plus pre-off cutoff).
    """
    candidate_utc = last_watered_utc + timedelta(hours=interval_hours)
    if lock_light_off or hours_on <= 0.0:
        return None
    if hours_on >= 24.0:
        return candidate_utc

    sub_profile = get_substrate_profile(substrate)
    day_minutes = hours_on * 60.0
    if day_minutes < (
        sub_profile.post_lights_on_delay_minutes + sub_profile.pre_lights_off_cutoff_minutes
    ):
        return None

    eval_utc = candidate_utc if candidate_utc > now_utc else now_utc
    eval_local = to_local(eval_utc)
    pw = evaluate_photoperiod_window(
        eval_local.time(),
        lights_on_time=lights_on_time,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
        local_dt=eval_local,
    )
    if pw.is_lights_on:
        if pw.minutes_into_period < sub_profile.post_lights_on_delay_minutes:
            shift_min = sub_profile.post_lights_on_delay_minutes - pw.minutes_into_period
            return eval_utc + timedelta(minutes=shift_min)
        if pw.minutes_until_transition < sub_profile.pre_lights_off_cutoff_minutes:
            # Resolve next local lights_on DST-safely when tz-aware instead of assuming 24 h days.
            if eval_local.tzinfo is not None and eval_local.utcoffset() is not None:
                _, _, next_on_utc, _ = resolve_local_cycle_anchors(eval_local, lights_on_time)
                return next_on_utc + timedelta(minutes=sub_profile.post_lights_on_delay_minutes)
            night_min = 1440.0 - day_minutes
            shift_min = (
                pw.minutes_until_transition + night_min + sub_profile.post_lights_on_delay_minutes
            )
            return eval_utc + timedelta(minutes=shift_min)
        return candidate_utc

    shift_min = pw.minutes_until_transition + sub_profile.post_lights_on_delay_minutes
    return eval_utc + timedelta(minutes=shift_min)


def evaluate_irrigation_zone(
    *,
    now_utc: datetime,
    operating_mode: OperatingMode,
    phase: GrowthPhase,
    photoperiod: PhotoperiodWindow,
    config: IrrigationZoneConfig,
    telemetry: IrrigationZoneTelemetry,
    state: IrrigationZonePersistentState = _DEFAULT_ZONE_STATE,
    dt_seconds: float = 0.0,
) -> IrrigationZoneResult:
    """Evaluate 5-layer safety interlocks, crop-steering windows, and Pulse & Soak logic."""
    sub_profile = get_substrate_profile(config.substrate)
    vwc_band = resolve_zone_vwc_band(
        config.substrate,
        phase,
        custom_low_pct=config.custom_vwc_low_pct,
        custom_high_pct=config.custom_vwc_high_pct,
    )
    events: list[SafetyEvent] = []
    clean_telemetry = _sanitize_telemetry(telemetry)

    nutrient_drift = _check_reservoir_telemetry(config, clean_telemetry, events)

    # Accumulate runtime into daily budget even for external/stuck-relay valve activations.
    was_running = state.pulse_started_at is not None or clean_telemetry.actuator_is_on
    daily_s = round(
        _non_negative_finite(state.daily_runtime_seconds)
        + (_non_negative_finite(dt_seconds) if was_running else 0.0),
        3,
    )

    safe_pulse_s = _non_negative_finite(config.pulse_seconds)
    safe_watchdog_s = _non_negative_finite(config.max_pulse_watchdog_seconds)
    safe_daily_max_s = _non_negative_finite(config.daily_max_seconds)
    base_pulse_dur = min(safe_pulse_s, safe_watchdog_s)
    safe_target_s = _finite_or_none(state.pulse_target_seconds)
    target_pulse_dur = (
        min(base_pulse_dur, max(0.0, safe_target_s))
        if safe_target_s is not None
        else base_pulse_dur
    )

    if (
        lockout_res := _evaluate_safety_lockouts(
            now_utc=now_utc,
            config=config,
            telemetry=clean_telemetry,
            state=state,
            daily_s=daily_s,
            safe_pulse_s=safe_pulse_s,
            safe_watchdog_s=safe_watchdog_s,
            safe_daily_max_s=safe_daily_max_s,
            target_pulse_dur=target_pulse_dur,
            vwc_band=vwc_band,
            events=events,
            nutrient_drift=nutrient_drift,
        )
    ) is not None:
        return lockout_res

    # Standby / Drying / Curing: never irrigate automatically unless manual Water Now
    if (
        (operating_mode is OperatingMode.STANDBY or phase in _NO_IRRIGATION_PHASES)
        and not state.manual_pulse_requested
        and not state.pulse_is_manual
    ):
        stop_priority = (
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
            if state.pulse_started_at is not None
            else PriorityTier.P3_AGRONOMIC_TARGET
        )
        return IrrigationZoneResult(
            zone_id=config.zone_id,
            status=IrrigationZoneStatus.STANDBY,
            command=ActuatorCommand(
                actuator_id=config.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                priority=stop_priority,
                reason_key="standby",
            ),
            state=replace(
                state,
                daily_runtime_seconds=daily_s,
                pulse_started_at=None,
                pulse_target_seconds=None,
                pulse_is_manual=False,
                locked_status=None,
                manual_pulse_requested=False,
            ),
            target_vwc_band=vwc_band,
            safety_events=tuple(events),
            nutrient_drift_detected=nutrient_drift,
        )

    # Switching from Autopilot to Advisor mid-pulse immediately stops the automatic pulse
    if (
        operating_mode is OperatingMode.ADVISOR
        and state.pulse_started_at is not None
        and not state.pulse_is_manual
    ):
        return IrrigationZoneResult(
            zone_id=config.zone_id,
            status=IrrigationZoneStatus.IDLE,
            command=ActuatorCommand(
                actuator_id=config.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                reason_key="advisor_observing",
            ),
            state=replace(
                state,
                daily_runtime_seconds=daily_s,
                pulse_started_at=None,
                pulse_target_seconds=None,
                pulse_is_manual=False,
                locked_status=None,
                manual_pulse_requested=False,
            ),
            target_vwc_band=vwc_band,
            safety_events=tuple(events),
            nutrient_drift_detected=nutrient_drift,
        )

    remaining_budget = max(0.0, safe_daily_max_s - daily_s)
    bounded_pulse_s, _ = effective_pulse_seconds(safe_pulse_s, safe_watchdog_s, remaining_budget)

    if (
        pulse_res := _evaluate_active_pulse(
            now_utc=now_utc,
            config=config,
            state=state,
            daily_s=daily_s,
            safe_daily_max_s=safe_daily_max_s,
            target_pulse_dur=target_pulse_dur,
            bounded_pulse_s=bounded_pulse_s,
            soak_minutes=sub_profile.soak_minutes,
            vwc_band=vwc_band,
            events=events,
            nutrient_drift=nutrient_drift,
        )
    ) is not None:
        return pulse_res

    soak_res, active_baseline, active_pulses = _evaluate_soak_window(
        now_utc=now_utc,
        config=config,
        telemetry=clean_telemetry,
        state=state,
        daily_s=daily_s,
        soak_minutes=sub_profile.soak_minutes,
        min_delta_vwc_pct=sub_profile.min_delta_vwc_pct,
        max_unresponsive_pulses=sub_profile.max_unresponsive_pulses,
        vwc_band=vwc_band,
        events=events,
        nutrient_drift=nutrient_drift,
    )
    if soak_res is not None:
        return soak_res

    # Crop-steering daytime window: enforce post-lights-on ramp & pre-lights-off dryback cutoff.
    in_steering_window = (
        photoperiod.is_lights_on
        and photoperiod.minutes_into_period >= sub_profile.post_lights_on_delay_minutes
        and photoperiod.minutes_until_transition >= sub_profile.pre_lights_off_cutoff_minutes
    )

    in_active_soak_cycle = active_pulses > 0 or active_baseline is not None
    early_result, should_start_pulse, reason = _decide_pulse_trigger(
        now_utc=now_utc,
        config=config,
        vwc=clean_telemetry.soil_moisture_vwc_pct,
        state=state,
        daily_s=daily_s,
        active_baseline=active_baseline,
        active_pulses=active_pulses,
        in_steering_window=in_steering_window,
        in_active_soak_cycle=in_active_soak_cycle,
        vwc_band=vwc_band,
        events=events,
        nutrient_drift=nutrient_drift,
    )
    if early_result is not None:
        return early_result

    if should_start_pulse:
        if operating_mode is OperatingMode.ADVISOR:
            return IrrigationZoneResult(
                zone_id=config.zone_id,
                status=IrrigationZoneStatus.IDLE,
                command=ActuatorCommand(
                    actuator_id=config.actuator_id,
                    role=ActuatorRole.IRRIGATION_VALVE,
                    turn_on=False,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    reason_key="advisor_observing",
                ),
                state=IrrigationZonePersistentState(
                    daily_runtime_seconds=daily_s,
                    last_completed_watering_at=state.last_completed_watering_at,
                ),
                target_vwc_band=vwc_band,
                safety_events=tuple(events),
                nutrient_drift_detected=nutrient_drift,
                advisor_recommendation=(
                    f"Irrigate {config.name} for {bounded_pulse_s:.0f}s ({reason})"
                    if bounded_pulse_s > 0.0
                    else None
                ),
                advisor_reason_key=reason if bounded_pulse_s > 0.0 else None,
                advisor_pulse_seconds=round(bounded_pulse_s, 1) if bounded_pulse_s > 0.0 else None,
            )

        if remaining_budget <= 0.0:
            events.append(
                SafetyEvent(
                    code=f"irrigation_daily_cap:{config.zone_id}",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="irrigation_daily_runtime_cap_reached",
                )
            )
            return _locked_result(
                config=config,
                status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="daily_runtime_cap_cutoff",
                daily_s=daily_s,
                last_watered=state.last_completed_watering_at,
                vwc_band=vwc_band,
                events=events,
                nutrient_drift=nutrient_drift,
            )

        if bounded_pulse_s <= 0.0:
            return IrrigationZoneResult(
                zone_id=config.zone_id,
                status=IrrigationZoneStatus.IDLE,
                command=ActuatorCommand(
                    actuator_id=config.actuator_id,
                    role=ActuatorRole.IRRIGATION_VALVE,
                    turn_on=False,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    reason_key="idle",
                ),
                state=IrrigationZonePersistentState(
                    daily_runtime_seconds=daily_s,
                    last_completed_watering_at=state.last_completed_watering_at,
                ),
                target_vwc_band=vwc_band,
                safety_events=tuple(events),
                nutrient_drift_detected=nutrient_drift,
            )

        vwc_now = clean_telemetry.soil_moisture_vwc_pct
        if in_active_soak_cycle and active_baseline is not None and vwc_now is not None:
            # Cap carried baseline by current VWC so overnight dryback cannot trigger a
            # false ΔVWC fault after a repaired dripper raises moisture the next morning.
            baseline: float | None = min(active_baseline, vwc_now)
        else:
            baseline = vwc_now
        end_at = now_utc + timedelta(seconds=bounded_pulse_s)
        return IrrigationZoneResult(
            zone_id=config.zone_id,
            status=IrrigationZoneStatus.PULSING,
            command=ActuatorCommand(
                actuator_id=config.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=True,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key=reason,
            ),
            state=IrrigationZonePersistentState(
                daily_runtime_seconds=daily_s,
                pulse_started_at=now_utc,
                pulse_target_seconds=round(bounded_pulse_s, 3),
                last_completed_watering_at=state.last_completed_watering_at,
                cycle_baseline_vwc_pct=baseline,
                pulses_in_current_cycle=active_pulses,
            ),
            target_vwc_band=vwc_band,
            safety_events=tuple(events),
            nutrient_drift_detected=nutrient_drift,
            next_transition_utc=end_at,
        )

    return IrrigationZoneResult(
        zone_id=config.zone_id,
        status=IrrigationZoneStatus.IDLE,
        command=ActuatorCommand(
            actuator_id=config.actuator_id,
            role=ActuatorRole.IRRIGATION_VALVE,
            turn_on=False,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="idle",
        ),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=daily_s,
            last_completed_watering_at=state.last_completed_watering_at,
        ),
        target_vwc_band=vwc_band,
        safety_events=tuple(events),
        nutrient_drift_detected=nutrient_drift,
    )


def _check_reservoir_telemetry(
    config: IrrigationZoneConfig,
    telemetry: IrrigationZoneTelemetry,
    events: list[SafetyEvent],
) -> bool:
    """Emit advisory P2 drift events for out-of-range EC/pH/water temp without locking out."""
    drift = False
    if telemetry.ec_ms_cm is not None and not (
        config.min_ec_ms_cm <= telemetry.ec_ms_cm <= config.max_ec_ms_cm
    ):
        drift = True
        events.append(
            SafetyEvent(
                code=f"reservoir_ec_drift:{config.zone_id}",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="reservoir_ec_out_of_range",
                target_id=config.zone_id,
            )
        )
    if telemetry.ph is not None and not (config.min_ph <= telemetry.ph <= config.max_ph):
        drift = True
        events.append(
            SafetyEvent(
                code=f"reservoir_ph_drift:{config.zone_id}",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="reservoir_ph_out_of_range",
                target_id=config.zone_id,
            )
        )
    if telemetry.water_temp_c is not None and not (
        config.min_water_temp_c <= telemetry.water_temp_c <= config.max_water_temp_c
    ):
        drift = True
        events.append(
            SafetyEvent(
                code=f"reservoir_temp_drift:{config.zone_id}",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="reservoir_water_temp_out_of_range",
                target_id=config.zone_id,
            )
        )
    return drift


def _locked_result(
    *,
    config: IrrigationZoneConfig,
    status: IrrigationZoneStatus,
    priority: PriorityTier,
    reason_key: str,
    daily_s: float,
    last_watered: datetime | None,
    vwc_band: RangeBand,
    events: list[SafetyEvent],
    nutrient_drift: bool,
) -> IrrigationZoneResult:
    return IrrigationZoneResult(
        zone_id=config.zone_id,
        status=status,
        command=ActuatorCommand(
            actuator_id=config.actuator_id,
            role=ActuatorRole.IRRIGATION_VALVE,
            turn_on=False,
            level_pct=0.0,
            priority=priority,
            reason_key=reason_key,
        ),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=daily_s,
            last_completed_watering_at=last_watered,
            locked_status=status,
        ),
        target_vwc_band=vwc_band,
        safety_events=tuple(events),
        nutrient_drift_detected=nutrient_drift,
    )


def _decide_pulse_trigger(
    *,
    now_utc: datetime,
    config: IrrigationZoneConfig,
    vwc: float | None,
    state: IrrigationZonePersistentState,
    daily_s: float,
    active_baseline: float | None,
    active_pulses: int,
    in_steering_window: bool,
    in_active_soak_cycle: bool,
    vwc_band: RangeBand,
    events: list[SafetyEvent],
    nutrient_drift: bool,
) -> tuple[IrrigationZoneResult | None, bool, str]:
    """Determine whether an automatic pulse should start, block on dark window, or flag VWC loss."""
    if config.mode is IrrigationMode.INTERVAL:
        due = (
            True
            if state.last_completed_watering_at is None
            else (now_utc - state.last_completed_watering_at).total_seconds() / 3600.0
            >= config.interval_hours
        )
        if not due:
            return None, False, "idle"
        if not in_steering_window:
            return (
                _blocked_window_result(
                    config=config,
                    daily_s=daily_s,
                    state=state,
                    active_baseline=active_baseline,
                    active_pulses=active_pulses,
                    vwc_band=vwc_band,
                    events=events,
                    nutrient_drift=nutrient_drift,
                ),
                False,
                "idle",
            )
        return None, True, "interval_schedule_due"

    if vwc is None:
        # Surface VWC sensor loss explicitly in Moisture Autopilot instead of silently
        # reporting IDLE, while preserving soak_until and ΔVWC watchdog state so an expired
        # soak evaluates ΔVWC on the first valid reading rather than firing an unguarded pulse.
        events.append(
            SafetyEvent(
                code=f"irrigation_vwc_sensor_unavailable:{config.zone_id}",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="irrigation_vwc_sensor_unavailable",
                zone=ZoneKind.GROWBOX,
                target_id=config.zone_id,
            )
        )
        return (
            IrrigationZoneResult(
                zone_id=config.zone_id,
                status=IrrigationZoneStatus.SENSOR_UNAVAILABLE,
                command=ActuatorCommand(
                    actuator_id=config.actuator_id,
                    role=ActuatorRole.IRRIGATION_VALVE,
                    turn_on=False,
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    reason_key="irrigation_vwc_sensor_unavailable",
                ),
                state=IrrigationZonePersistentState(
                    daily_runtime_seconds=daily_s,
                    soak_until=state.soak_until,
                    last_completed_watering_at=state.last_completed_watering_at,
                    cycle_baseline_vwc_pct=active_baseline,
                    pulses_in_current_cycle=active_pulses,
                ),
                target_vwc_band=vwc_band,
                safety_events=tuple(events),
                nutrient_drift_detected=nutrient_drift,
            ),
            False,
            "idle",
        )

    if vwc <= vwc_band.low or (in_active_soak_cycle and vwc < vwc_band.high):
        if not in_steering_window:
            return (
                _blocked_window_result(
                    config=config,
                    daily_s=daily_s,
                    state=state,
                    active_baseline=active_baseline,
                    active_pulses=active_pulses,
                    vwc_band=vwc_band,
                    events=events,
                    nutrient_drift=nutrient_drift,
                ),
                False,
                "idle",
            )
        reason = "crop_steering_next_pulse" if in_active_soak_cycle else "dryback_reached"
        return None, True, reason

    return None, False, "idle"


def _blocked_window_result(
    *,
    config: IrrigationZoneConfig,
    daily_s: float,
    state: IrrigationZonePersistentState,
    active_baseline: float | None,
    active_pulses: int,
    vwc_band: RangeBand,
    events: list[SafetyEvent],
    nutrient_drift: bool,
) -> IrrigationZoneResult:
    # Preserve pending unresponsive-pulse state across overnight dark windows so a
    # dislodged dripper cannot escape Layer 5 detection every night (CG-14).
    preserve_watchdog = active_pulses > 0
    return IrrigationZoneResult(
        zone_id=config.zone_id,
        status=IrrigationZoneStatus.DARK_WINDOW_BLOCKED,
        command=ActuatorCommand(
            actuator_id=config.actuator_id,
            role=ActuatorRole.IRRIGATION_VALVE,
            turn_on=False,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="awaiting_daytime_crop_steering_window",
        ),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=daily_s,
            last_completed_watering_at=state.last_completed_watering_at,
            cycle_baseline_vwc_pct=active_baseline if preserve_watchdog else None,
            pulses_in_current_cycle=active_pulses if preserve_watchdog else 0,
        ),
        target_vwc_band=vwc_band,
        safety_events=tuple(events),
        nutrient_drift_detected=nutrient_drift,
    )
