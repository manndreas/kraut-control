"""Pure 5-layer safe modular irrigation & substrate crop-steering state machine."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from datetime import datetime, time, timedelta
from enum import StrEnum
from types import MappingProxyType
from typing import Final, Literal

from ..coercion import ensure_utc, opt_float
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
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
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
    SubstrateProfile,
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
_MIN_VALID_VWC_PCT: Final = 0.0
_MAX_VALID_VWC_PCT: Final = 100.0
_WATCHDOG_COMPLETION_GRACE_SECONDS: Final = 5.0
_DAILY_CAP_COMPLETION_TOLERANCE_SECONDS: Final = 5.0
_DAILY_CAP_IDLE_TOLERANCE_SECONDS: Final = 0.5
_DRY_RUN_STARTUP_GRACE_SECONDS: Final = 5.0
_MINUTES_PER_DAY: Final = 1440.0


def _non_negative_finite(value: float) -> float:
    return value if (math.isfinite(value) and value > 0.0) else 0.0


def _opt_utc(value: datetime | None) -> datetime | None:
    return ensure_utc(value) if value is not None else None


def _sanitize_vwc_pct(raw: float | None) -> float | None:
    """Return finite VWC within physical ``[0, 100]%`` bounds, or ``None`` if implausible."""
    val = opt_float(raw)
    if val is None or not (_MIN_VALID_VWC_PCT <= val <= _MAX_VALID_VWC_PCT):
        return None
    return val


def _sanitize_telemetry(telemetry: IrrigationZoneTelemetry) -> IrrigationZoneTelemetry:
    return replace(
        telemetry,
        soil_moisture_vwc_pct=_sanitize_vwc_pct(telemetry.soil_moisture_vwc_pct),
        pump_power_w=opt_float(telemetry.pump_power_w),
        ec_ms_cm=opt_float(telemetry.ec_ms_cm),
        ph=opt_float(telemetry.ph),
        water_temp_c=opt_float(telemetry.water_temp_c),
    )


def _sanitize_state(
    state: IrrigationZonePersistentState,
    *,
    operating_mode: OperatingMode,
) -> IrrigationZonePersistentState:
    """Normalize persisted zone state timestamps, bounds, and impossible flag combinations."""
    pulse_started_at = _opt_utc(state.pulse_started_at)
    raw_target = opt_float(state.pulse_target_seconds)
    return replace(
        state,
        daily_runtime_seconds=_non_negative_finite(state.daily_runtime_seconds),
        pulse_started_at=pulse_started_at,
        pulse_target_seconds=max(0.0, raw_target) if raw_target is not None else None,
        # Ignore stray pulse_is_manual without an active pulse so corrupt state cannot bypass
        # Standby/Drying/Curing guards.
        pulse_is_manual=bool(state.pulse_is_manual and pulse_started_at is not None),
        soak_until=_opt_utc(state.soak_until),
        last_completed_watering_at=_opt_utc(state.last_completed_watering_at),
        cycle_baseline_vwc_pct=_sanitize_vwc_pct(state.cycle_baseline_vwc_pct),
        pulses_in_current_cycle=max(0, state.pulses_in_current_cycle),
        locked_status=state.locked_status if state.locked_status in _LOCKOUT_SPECS else None,
        # Advisor mode is strictly read-only and never accepts queued manual watering requests.
        manual_pulse_requested=bool(
            state.manual_pulse_requested and operating_mode is not OperatingMode.ADVISOR
        ),
    )


class IrrigationMode(StrEnum):
    """Supported irrigation operating modes."""

    INTERVAL = IRRIGATION_MODE_INTERVAL
    MOISTURE_AUTOPILOT = IRRIGATION_MODE_MOISTURE_AUTOPILOT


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
    LOCKED_FIRE = "locked_fire"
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
    fire_shutdown_active: bool = False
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


@dataclass(frozen=True, slots=True)
class _ZoneEvalCtx:
    """Sanitized single-tick evaluation context for one irrigation zone."""

    now_utc: datetime
    operating_mode: OperatingMode
    phase: GrowthPhase
    photoperiod: PhotoperiodWindow
    config: IrrigationZoneConfig
    telemetry: IrrigationZoneTelemetry
    state: IrrigationZonePersistentState
    vwc_band: RangeBand
    events: list[SafetyEvent]
    nutrient_drift: bool
    daily_s: float
    safe_pulse_s: float
    safe_watchdog_s: float
    safe_daily_max_s: float
    safe_interval_h: float
    target_pulse_dur: float
    remaining_budget: float
    bounded_pulse_s: float
    elapsed_pulse_s: float | None
    pulse_completing_now: bool
    sub_profile: SubstrateProfile


def _parse_custom_vwc_band(
    custom_low_pct: float | None,
    custom_high_pct: float | None,
) -> RangeBand | None:
    """Return a validated per-zone custom VWC band, or ``None`` if unset or invalid."""
    low = opt_float(custom_low_pct)
    high = opt_float(custom_high_pct)
    if (
        low is None
        or high is None
        or not (MIN_CUSTOM_VWC_PCT <= low <= MAX_CUSTOM_VWC_PCT)
        or not (MIN_CUSTOM_VWC_PCT <= high <= MAX_CUSTOM_VWC_PCT)
        or (high - low) < MIN_CUSTOM_VWC_SPAN_PCT
    ):
        return None
    return RangeBand(low=round(low, 1), high=round(high, 1))


def has_custom_vwc_band(
    custom_low_pct: float | None,
    custom_high_pct: float | None,
) -> bool:
    """Return True when both custom VWC bounds form a valid per-zone target corridor."""
    return _parse_custom_vwc_band(custom_low_pct, custom_high_pct) is not None


def resolve_zone_vwc_band(
    substrate: SubstrateType,
    phase: GrowthPhase,
    *,
    custom_low_pct: float | None = None,
    custom_high_pct: float | None = None,
) -> RangeBand:
    """Return the active VWC target band (per-zone custom override or phase substrate preset)."""
    if (custom_band := _parse_custom_vwc_band(custom_low_pct, custom_high_pct)) is not None:
        return custom_band
    profile = get_substrate_profile(substrate)
    if phase in _FLOWER_STEERING_PHASES:
        return profile.flower_vwc_pct
    return profile.veg_vwc_pct


def _emit_event(
    ctx: _ZoneEvalCtx,
    *,
    code: str,
    priority: PriorityTier,
    message_key: str,
    zone: ZoneKind = ZoneKind.GROWBOX,
) -> None:
    """Append a zone-scoped safety event with uniform ``target_id``."""
    ctx.events.append(
        SafetyEvent(
            code=code,
            priority=priority,
            message_key=message_key,
            zone=zone,
            target_id=ctx.config.zone_id,
        )
    )


def _clear_pulse_state(
    ctx: _ZoneEvalCtx,
    *,
    soak_until: datetime | None = None,
    preserve_soak: bool = True,
) -> IrrigationZonePersistentState:
    """Clear active pulse and lockout fields while preserving cycle and optional soak state."""
    # Cap persisted runtime to the daily budget when a pulse closes within completion jitter
    # so the next idle/standby tick (0.5 s tolerance) does not falsely latch LOCKED_DAILY_CAP.
    persisted_daily_s = (
        min(ctx.daily_s, ctx.safe_daily_max_s) if ctx.pulse_completing_now else ctx.daily_s
    )
    return replace(
        ctx.state,
        daily_runtime_seconds=persisted_daily_s,
        pulse_started_at=None,
        pulse_target_seconds=None,
        pulse_is_manual=False,
        soak_until=ctx.state.soak_until if preserve_soak else soak_until,
        locked_status=None,
        manual_pulse_requested=False,
    )


def _reset_cycle_state(
    ctx: _ZoneEvalCtx,
    *,
    daily_s: float | None = None,
    last_watered: datetime | None = None,
    keep_last_watered: bool = True,
    soak_until: datetime | None = None,
    pulse_started_at: datetime | None = None,
    pulse_target_seconds: float | None = None,
    cycle_baseline_vwc_pct: float | None = None,
    pulses_in_current_cycle: int = 0,
    locked_status: IrrigationZoneStatus | None = None,
) -> IrrigationZonePersistentState:
    """Build a normalized persistent state via ``replace`` so no field is silently dropped."""
    return replace(
        ctx.state,
        daily_runtime_seconds=ctx.daily_s if daily_s is None else daily_s,
        pulse_started_at=pulse_started_at,
        pulse_target_seconds=pulse_target_seconds,
        pulse_is_manual=False,
        soak_until=soak_until,
        last_completed_watering_at=(
            ctx.state.last_completed_watering_at if keep_last_watered else last_watered
        ),
        cycle_baseline_vwc_pct=cycle_baseline_vwc_pct,
        pulses_in_current_cycle=pulses_in_current_cycle,
        locked_status=locked_status,
        manual_pulse_requested=False,
    )


def _result(
    ctx: _ZoneEvalCtx,
    *,
    status: IrrigationZoneStatus,
    turn_on: bool,
    priority: PriorityTier,
    reason_key: str,
    state: IrrigationZonePersistentState,
    level_pct: float | None = None,
    next_transition_utc: datetime | None = None,
    advisor_recommendation: str | None = None,
    advisor_reason_key: str | None = None,
    advisor_pulse_seconds: float | None = None,
) -> IrrigationZoneResult:
    """Build an ``IrrigationZoneResult`` sharing zone identity, VWC band, and events."""
    return IrrigationZoneResult(
        zone_id=ctx.config.zone_id,
        status=status,
        command=ActuatorCommand(
            actuator_id=ctx.config.actuator_id,
            role=ActuatorRole.IRRIGATION_VALVE,
            turn_on=turn_on,
            level_pct=level_pct,
            priority=priority,
            reason_key=reason_key,
        ),
        state=state,
        target_vwc_band=ctx.vwc_band,
        safety_events=tuple(ctx.events),
        nutrient_drift_detected=ctx.nutrient_drift,
        next_transition_utc=next_transition_utc,
        advisor_recommendation=advisor_recommendation,
        advisor_reason_key=advisor_reason_key,
        advisor_pulse_seconds=advisor_pulse_seconds,
    )


@dataclass(frozen=True, slots=True)
class _LockoutSpec:
    """Canonical safety-event and actuator-command metadata for a latched lockout."""

    code: str
    priority: PriorityTier
    message_key: str
    reason_key: str


# Non-persisted zone lockout derived directly from the growbox P0 fire shutdown latch.
_FIRE_LOCKOUT_SPEC: Final = _LockoutSpec(
    code="irrigation_fire_lockout",
    priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
    message_key="irrigation_emergency_fire_cutoff",
    reason_key="emergency_fire_shutdown",
)

_LOCKOUT_SPECS: Final[Mapping[IrrigationZoneStatus, _LockoutSpec]] = MappingProxyType(
    {
        IrrigationZoneStatus.LOCKED_LEAK: _LockoutSpec(
            code="irrigation_leak_lockout",
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            message_key="irrigation_emergency_leak_cutoff",
            reason_key="emergency_leak_lockout",
        ),
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG: _LockoutSpec(
            code="irrigation_pulse_watchdog",
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            message_key="irrigation_max_pulse_watchdog_tripped",
            reason_key="max_pulse_watchdog_cutoff",
        ),
        IrrigationZoneStatus.LOCKED_DAILY_CAP: _LockoutSpec(
            code="irrigation_daily_cap",
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            message_key="irrigation_daily_runtime_cap_reached",
            reason_key="daily_runtime_cap_cutoff",
        ),
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE: _LockoutSpec(
            code="irrigation_no_vwc_response",
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            message_key="irrigation_no_soil_moisture_response",
            reason_key="no_moisture_response_lockout",
        ),
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR: _LockoutSpec(
            code="irrigation_empty_reservoir",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="irrigation_reservoir_empty_or_dry_run",
            reason_key="empty_reservoir_lockout",
        ),
    }
)


def _lockout_with_event(
    ctx: _ZoneEvalCtx,
    status: IrrigationZoneStatus,
) -> IrrigationZoneResult:
    """Emit the canonical safety event and return a fail-safe locked result for ``status``."""
    spec = _LOCKOUT_SPECS[status]
    _emit_event(ctx, code=spec.code, priority=spec.priority, message_key=spec.message_key)
    return _result(
        ctx,
        status=status,
        turn_on=False,
        level_pct=0.0,
        priority=spec.priority,
        reason_key=spec.reason_key,
        state=_reset_cycle_state(ctx, locked_status=status),
    )


def _evaluate_safety_lockouts(ctx: _ZoneEvalCtx) -> IrrigationZoneResult | None:
    """Evaluate Layers 1-5 safety interlocks in strict P0 -> P1 -> P2 priority order."""
    state = ctx.state
    telemetry = ctx.telemetry

    # Layer 0: P0 Fire/Smoke/Heat Shutdown (outranks all irrigation operations & lockouts).
    # Derived from the growbox fire latch rather than persisted on the zone; preserves any
    # pre-existing independent lockout (e.g. LOCKED_LEAK) so acknowledging fire never clears it.
    if telemetry.fire_shutdown_active:
        spec = _FIRE_LOCKOUT_SPEC
        _emit_event(ctx, code=spec.code, priority=spec.priority, message_key=spec.message_key)
        preserved_lock = (
            IrrigationZoneStatus.LOCKED_LEAK if telemetry.leak_detected else state.locked_status
        )
        return _result(
            ctx,
            status=IrrigationZoneStatus.LOCKED_FIRE,
            turn_on=False,
            level_pct=0.0,
            priority=spec.priority,
            reason_key=spec.reason_key,
            state=_reset_cycle_state(ctx, locked_status=preserved_lock),
        )

    # Layer 1: Leak-Sensor Emergency Lockout (P0 — Non-Negotiable)
    if telemetry.leak_detected or state.locked_status is IrrigationZoneStatus.LOCKED_LEAK:
        return _lockout_with_event(ctx, IrrigationZoneStatus.LOCKED_LEAK)

    elapsed_pulse_s = ctx.elapsed_pulse_s

    # Layer 3: Max-Pulse Runtime Watchdog (P0 — catches stuck relays / missed ticks).
    # Monotonic 5s completion grace prevents normal tick completion from tripping P0 lockout
    # while ensuring a larger configured watchdog never produces a smaller effective cutoff.
    effective_watchdog_s = (
        max(
            ctx.safe_watchdog_s,
            min(ctx.safe_pulse_s, ctx.safe_watchdog_s) + _WATCHDOG_COMPLETION_GRACE_SECONDS,
        )
        if ctx.safe_watchdog_s > 0.0
        else 0.0
    )
    if state.locked_status is IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG or (
        elapsed_pulse_s is not None and elapsed_pulse_s >= effective_watchdog_s
    ):
        return _lockout_with_event(ctx, IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG)

    # Layer 4: Persistent Daily Runtime Cap (P1).
    # 5s completion tolerance absorbs tick jitter for a pulse already bounded to remaining budget;
    # 0.5s absorbs float rounding outside completion without allowing overruns.
    cap_tolerance = (
        _DAILY_CAP_COMPLETION_TOLERANCE_SECONDS
        if ctx.pulse_completing_now
        else _DAILY_CAP_IDLE_TOLERANCE_SECONDS
    )
    if (
        state.locked_status is IrrigationZoneStatus.LOCKED_DAILY_CAP
        or ctx.daily_s > ctx.safe_daily_max_s + cap_tolerance
        or (
            ctx.daily_s >= ctx.safe_daily_max_s
            and (
                (state.pulse_started_at is not None and not ctx.pulse_completing_now)
                or state.manual_pulse_requested
            )
        )
    ):
        return _lockout_with_event(ctx, IrrigationZoneStatus.LOCKED_DAILY_CAP)

    # Layer 5: Closed-Loop ΔVWC Response Watchdog (P1 — dislodged dripper/probe)
    if state.locked_status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE:
        return _lockout_with_event(ctx, IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE)

    # Fail-safe (P1): configured leak sensor unavailable blocks automatic and manual watering
    # (does not clear an already latched LOCKED_EMPTY_RESERVOIR state).
    if (
        telemetry.leak_sensor_unavailable
        and state.locked_status is not IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    ):
        _emit_event(
            ctx,
            code="irrigation_leak_sensor_unavailable",
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            message_key="irrigation_leak_sensor_unavailable",
        )
        return _result(
            ctx,
            status=IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
            turn_on=False,
            level_pct=0.0,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            reason_key="leak_sensor_unavailable",
            state=_clear_pulse_state(ctx),
        )

    # Layer 2: Dry-Run & Empty-Reservoir Lockout (P2 — float switch or low pump W).
    # 5s startup grace lets smart-plug power sensors report load before checking dry-run watts.
    low_pump_wattage_dry_run = (
        elapsed_pulse_s is not None
        and elapsed_pulse_s >= _DRY_RUN_STARTUP_GRACE_SECONDS
        and telemetry.pump_power_w is not None
        and telemetry.pump_power_w < DEFAULT_PUMP_MIN_WATTS
    )
    if (
        telemetry.reservoir_empty
        or low_pump_wattage_dry_run
        or state.locked_status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    ):
        return _lockout_with_event(ctx, IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR)

    return None


def _evaluate_active_pulse(ctx: _ZoneEvalCtx) -> IrrigationZoneResult | None:
    """Handle manual Water Now starts, running pulses, and pulse-to-soak completion."""
    state = ctx.state
    if state.manual_pulse_requested and state.pulse_started_at is None:
        if ctx.bounded_pulse_s <= 0.0:
            return _result(
                ctx,
                status=IrrigationZoneStatus.IDLE,
                turn_on=False,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="idle",
                state=replace(
                    state, daily_runtime_seconds=ctx.daily_s, manual_pulse_requested=False
                ),
            )
        end_at = ctx.now_utc + timedelta(seconds=ctx.bounded_pulse_s)
        return _result(
            ctx,
            status=IrrigationZoneStatus.MANUAL_PULSE,
            turn_on=True,
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            reason_key="manual_water_now_pulse",
            state=replace(
                state,
                daily_runtime_seconds=ctx.daily_s,
                pulse_started_at=ctx.now_utc,
                pulse_target_seconds=round(ctx.bounded_pulse_s, 3),
                pulse_is_manual=True,
                soak_until=None,
                locked_status=None,
                manual_pulse_requested=False,
            ),
            next_transition_utc=end_at,
        )

    if ctx.elapsed_pulse_s is None:
        return None

    elapsed_pulse = ctx.elapsed_pulse_s
    # Backward clock jump (NTP step) mid-pulse: fail-safe close immediately so the valve
    # can never stay open beyond its bounded duration.
    if elapsed_pulse < 0.0:
        return _result(
            ctx,
            status=IrrigationZoneStatus.IDLE,
            turn_on=False,
            level_pct=0.0,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            reason_key="pulse_complete",
            state=_clear_pulse_state(ctx),
        )

    if elapsed_pulse < ctx.target_pulse_dur:
        remaining_pulse_s = min(
            ctx.target_pulse_dur - elapsed_pulse,
            max(0.0, ctx.safe_daily_max_s - ctx.daily_s),
        )
        end_at = ctx.now_utc + timedelta(seconds=remaining_pulse_s)
        return _result(
            ctx,
            status=(
                IrrigationZoneStatus.MANUAL_PULSE
                if state.pulse_is_manual
                else IrrigationZoneStatus.PULSING
            ),
            turn_on=True,
            priority=(
                PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
                if state.pulse_is_manual
                else PriorityTier.P3_AGRONOMIC_TARGET
            ),
            reason_key=(
                "manual_water_now_pulse" if state.pulse_is_manual else "active_irrigation_pulse"
            ),
            state=replace(
                state,
                daily_runtime_seconds=ctx.daily_s,
                pulse_target_seconds=ctx.target_pulse_dur,
                soak_until=None,
                locked_status=None,
                manual_pulse_requested=False,
            ),
            next_transition_utc=end_at,
        )

    # Cap persisted runtime to the daily budget on clean completion within jitter tolerance
    # so the next idle tick (0.5 s tolerance) does not falsely latch LOCKED_DAILY_CAP.
    persisted_daily_s = min(ctx.daily_s, ctx.safe_daily_max_s)

    # Manual and interval pulses finish to IDLE; Moisture Autopilot enters soak.
    if state.pulse_is_manual or ctx.config.mode is IrrigationMode.INTERVAL:
        return _result(
            ctx,
            status=IrrigationZoneStatus.IDLE,
            turn_on=False,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="pulse_complete",
            state=_reset_cycle_state(
                ctx,
                daily_s=persisted_daily_s,
                last_watered=ctx.now_utc,
                keep_last_watered=False,
            ),
        )

    soak_end = ctx.now_utc + timedelta(minutes=ctx.sub_profile.soak_minutes)
    return _result(
        ctx,
        status=IrrigationZoneStatus.SOAKING,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="soak_pause",
        state=_reset_cycle_state(
            ctx,
            daily_s=persisted_daily_s,
            last_watered=ctx.now_utc,
            keep_last_watered=False,
            soak_until=soak_end,
            cycle_baseline_vwc_pct=state.cycle_baseline_vwc_pct,
            pulses_in_current_cycle=state.pulses_in_current_cycle + 1,
        ),
        next_transition_utc=soak_end,
    )


def _evaluate_soak_window(
    ctx: _ZoneEvalCtx,
) -> tuple[IrrigationZoneResult | None, float | None, int]:
    """Evaluate active soak timers, target-VWC completion, and ΔVWC fault watchdogs."""
    state = ctx.state
    active_baseline = state.cycle_baseline_vwc_pct
    active_pulses = state.pulses_in_current_cycle
    if state.soak_until is None:
        return None, active_baseline, active_pulses

    if ctx.now_utc < state.soak_until:
        # Clamp soak_until against backward NTP jumps or shortened substrate soak profiles.
        max_soak_s = max(0.0, ctx.sub_profile.soak_minutes) * 60.0
        effective_soak_until = (
            ctx.now_utc + timedelta(seconds=max_soak_s)
            if (state.soak_until - ctx.now_utc).total_seconds() > max_soak_s
            else state.soak_until
        )
        return (
            _result(
                ctx,
                status=IrrigationZoneStatus.SOAKING,
                turn_on=False,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="soak_pause",
                state=_clear_pulse_state(ctx, soak_until=effective_soak_until, preserve_soak=False),
                next_transition_utc=effective_soak_until,
            ),
            active_baseline,
            active_pulses,
        )

    vwc = ctx.telemetry.soil_moisture_vwc_pct
    # Target VWC reached -> complete Pulse & Soak session cleanly before ΔVWC fault check.
    if vwc is not None and vwc >= ctx.vwc_band.high:
        return (
            _result(
                ctx,
                status=IrrigationZoneStatus.IDLE,
                turn_on=False,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="target_vwc_reached",
                state=_reset_cycle_state(ctx),
            ),
            active_baseline,
            active_pulses,
        )

    # Soak finished: verify incremental ΔVWC response across unresponsive pulses.
    if vwc is not None and active_baseline is not None:
        delta_vwc = vwc - active_baseline
        if delta_vwc >= ctx.sub_profile.min_delta_vwc_pct:
            active_baseline = vwc
            active_pulses = 0
        elif active_pulses >= ctx.sub_profile.max_unresponsive_pulses:
            return (
                _lockout_with_event(ctx, IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE),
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
        cap = (
            "watchdog"
            if (safe_watchdog < safe_pulse and safe_watchdog <= safe_budget)
            else "budget"
        )
    return effective, cap


def _shift_to_steering_window(
    eval_utc: datetime,
    eval_local: datetime,
    *,
    pw: PhotoperiodWindow,
    lights_on_time: time,
    day_minutes: float,
    post_delay_m: float,
    pre_cutoff_m: float,
) -> datetime:
    """Shift ``eval_utc`` forward to the next eligible daytime crop-steering window."""
    is_local_aware = eval_local.tzinfo is not None and eval_local.utcoffset() is not None
    if pw.is_lights_on:
        if pw.minutes_into_period < post_delay_m:
            if is_local_aware:
                _, anchor_utc, _, _ = resolve_local_cycle_anchors(eval_local, lights_on_time)
                return anchor_utc + timedelta(minutes=post_delay_m)
            return eval_utc + timedelta(minutes=post_delay_m - pw.minutes_into_period)
        if pw.minutes_until_transition >= pre_cutoff_m:
            return eval_utc
        if not is_local_aware:
            night_min = _MINUTES_PER_DAY - day_minutes
            return eval_utc + timedelta(
                minutes=pw.minutes_until_transition + night_min + post_delay_m
            )

    # Resolve next local lights_on DST-safely when tz-aware instead of assuming 24 h days.
    if is_local_aware:
        _, _, next_on_utc, _ = resolve_local_cycle_anchors(eval_local, lights_on_time)
        return next_on_utc + timedelta(minutes=post_delay_m)
    return eval_utc + timedelta(minutes=pw.minutes_until_transition + post_delay_m)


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
    shorter than the substrate's post-on delay plus pre-off cutoff). Any returned timestamp is
    normalized to be ``>= now_utc``.
    """
    if lock_light_off or not math.isfinite(hours_on) or hours_on <= 0.0:
        return None
    safe_now_utc = ensure_utc(now_utc)
    safe_last_utc = ensure_utc(last_watered_utc)
    safe_interval_h = _non_negative_finite(interval_hours)
    try:
        candidate_utc = safe_last_utc + timedelta(hours=safe_interval_h)
    except OverflowError:
        return None
    eval_utc = candidate_utc if candidate_utc > safe_now_utc else safe_now_utc
    if hours_on >= 24.0:
        return eval_utc

    sub_profile = get_substrate_profile(substrate)
    day_minutes = hours_on * 60.0
    post_delay_m = sub_profile.post_lights_on_delay_minutes
    pre_cutoff_m = sub_profile.pre_lights_off_cutoff_minutes
    if day_minutes < (post_delay_m + pre_cutoff_m):
        return None

    eval_local = to_local(eval_utc)
    pw = evaluate_photoperiod_window(
        eval_local.time(),
        lights_on_time=lights_on_time,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
        local_dt=eval_local,
    )
    return _shift_to_steering_window(
        eval_utc,
        eval_local,
        pw=pw,
        lights_on_time=lights_on_time,
        day_minutes=day_minutes,
        post_delay_m=post_delay_m,
        pre_cutoff_m=pre_cutoff_m,
    )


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
    safe_now_utc = ensure_utc(now_utc)
    clean_state = _sanitize_state(state, operating_mode=operating_mode)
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
    was_running = clean_state.pulse_started_at is not None or clean_telemetry.actuator_is_on
    daily_s = round(
        clean_state.daily_runtime_seconds
        + (_non_negative_finite(dt_seconds) if was_running else 0.0),
        3,
    )

    safe_pulse_s = _non_negative_finite(config.pulse_seconds)
    safe_watchdog_s = _non_negative_finite(config.max_pulse_watchdog_seconds)
    safe_daily_max_s = _non_negative_finite(config.daily_max_seconds)
    safe_interval_h = _non_negative_finite(config.interval_hours)
    base_pulse_dur = min(safe_pulse_s, safe_watchdog_s)
    target_pulse_dur = (
        min(base_pulse_dur, clean_state.pulse_target_seconds)
        if clean_state.pulse_target_seconds is not None
        else base_pulse_dur
    )
    remaining_budget = max(0.0, safe_daily_max_s - daily_s)
    bounded_pulse_s, _ = effective_pulse_seconds(safe_pulse_s, safe_watchdog_s, remaining_budget)
    elapsed_pulse_s = (
        (safe_now_utc - clean_state.pulse_started_at).total_seconds()
        if clean_state.pulse_started_at is not None
        else None
    )
    pulse_completing_now = (
        elapsed_pulse_s is not None
        and elapsed_pulse_s >= 0.0
        and elapsed_pulse_s >= target_pulse_dur
    )

    ctx = _ZoneEvalCtx(
        now_utc=safe_now_utc,
        operating_mode=operating_mode,
        phase=phase,
        photoperiod=photoperiod,
        config=config,
        telemetry=clean_telemetry,
        state=clean_state,
        vwc_band=vwc_band,
        events=events,
        nutrient_drift=nutrient_drift,
        daily_s=daily_s,
        safe_pulse_s=safe_pulse_s,
        safe_watchdog_s=safe_watchdog_s,
        safe_daily_max_s=safe_daily_max_s,
        safe_interval_h=safe_interval_h,
        target_pulse_dur=target_pulse_dur,
        remaining_budget=remaining_budget,
        bounded_pulse_s=bounded_pulse_s,
        elapsed_pulse_s=elapsed_pulse_s,
        pulse_completing_now=pulse_completing_now,
        sub_profile=sub_profile,
    )

    if (lockout_res := _evaluate_safety_lockouts(ctx)) is not None:
        return lockout_res

    # Standby / Drying / Curing: never irrigate automatically unless manual Water Now
    # (and Advisor mode stays strictly read-only even during Drying/Curing).
    allow_manual_pulse = operating_mode is not OperatingMode.ADVISOR and (
        clean_state.manual_pulse_requested or clean_state.pulse_is_manual
    )
    if (
        operating_mode is OperatingMode.STANDBY or phase in _NO_IRRIGATION_PHASES
    ) and not allow_manual_pulse:
        return _result(
            ctx,
            status=IrrigationZoneStatus.STANDBY,
            turn_on=False,
            priority=(
                PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
                if clean_state.pulse_started_at is not None
                else PriorityTier.P3_AGRONOMIC_TARGET
            ),
            reason_key="standby",
            state=_clear_pulse_state(ctx),
        )

    # Switching to Advisor mid-pulse immediately stops any KrautControl-started pulse.
    if operating_mode is OperatingMode.ADVISOR and clean_state.pulse_started_at is not None:
        return _result(
            ctx,
            status=IrrigationZoneStatus.IDLE,
            turn_on=False,
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            reason_key="advisor_observing",
            state=_clear_pulse_state(ctx),
        )

    if (pulse_res := _evaluate_active_pulse(ctx)) is not None:
        return pulse_res

    soak_res, active_baseline, active_pulses = _evaluate_soak_window(ctx)
    if soak_res is not None:
        return soak_res

    # Crop-steering daytime window: enforce post-lights-on ramp & pre-lights-off dryback cutoff.
    in_steering_window = (
        photoperiod.is_lights_on
        and photoperiod.minutes_into_period >= ctx.sub_profile.post_lights_on_delay_minutes
        and photoperiod.minutes_until_transition >= ctx.sub_profile.pre_lights_off_cutoff_minutes
    )

    in_active_soak_cycle = active_pulses > 0 or active_baseline is not None
    early_result, should_start_pulse, reason = _decide_pulse_trigger(
        ctx,
        active_baseline=active_baseline,
        active_pulses=active_pulses,
        in_steering_window=in_steering_window,
        in_active_soak_cycle=in_active_soak_cycle,
    )
    if early_result is not None:
        return early_result

    if should_start_pulse:
        return _start_or_advise_pulse(
            ctx,
            reason=reason,
            active_baseline=active_baseline,
            active_pulses=active_pulses,
            in_active_soak_cycle=in_active_soak_cycle,
        )

    return _result(
        ctx,
        status=IrrigationZoneStatus.IDLE,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
        state=_reset_cycle_state(ctx),
    )


def _start_or_advise_pulse(
    ctx: _ZoneEvalCtx,
    *,
    reason: str,
    active_baseline: float | None,
    active_pulses: int,
    in_active_soak_cycle: bool,
) -> IrrigationZoneResult:
    """Emit an Advisor watering recommendation, daily-cap lockout, or new automatic pulse."""
    if ctx.operating_mode is OperatingMode.ADVISOR:
        rounded_pulse = round(ctx.bounded_pulse_s, 1)
        has_budget = rounded_pulse > 0.0
        return _result(
            ctx,
            status=IrrigationZoneStatus.IDLE,
            turn_on=False,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="advisor_observing",
            state=_reset_cycle_state(ctx),
            advisor_recommendation=(
                f"Irrigate {ctx.config.name} for {rounded_pulse:.0f}s ({reason})"
                if has_budget
                else None
            ),
            advisor_reason_key=reason if has_budget else None,
            advisor_pulse_seconds=rounded_pulse if has_budget else None,
        )

    if ctx.remaining_budget <= 0.0:
        return _lockout_with_event(ctx, IrrigationZoneStatus.LOCKED_DAILY_CAP)

    if ctx.bounded_pulse_s <= 0.0:
        return _result(
            ctx,
            status=IrrigationZoneStatus.IDLE,
            turn_on=False,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="idle",
            state=_reset_cycle_state(ctx),
        )

    vwc_now = ctx.telemetry.soil_moisture_vwc_pct
    if in_active_soak_cycle and active_baseline is not None and vwc_now is not None:
        # Cap carried baseline by current VWC so overnight dryback cannot trigger a
        # false ΔVWC fault after a repaired dripper raises moisture the next morning.
        baseline: float | None = min(active_baseline, vwc_now)
    else:
        baseline = vwc_now
    end_at = ctx.now_utc + timedelta(seconds=ctx.bounded_pulse_s)
    return _result(
        ctx,
        status=IrrigationZoneStatus.PULSING,
        turn_on=True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key=reason,
        state=_reset_cycle_state(
            ctx,
            pulse_started_at=ctx.now_utc,
            pulse_target_seconds=round(ctx.bounded_pulse_s, 3),
            cycle_baseline_vwc_pct=baseline,
            pulses_in_current_cycle=active_pulses,
        ),
        next_transition_utc=end_at,
    )


def _normalize_range(
    lo: float,
    hi: float,
    default_lo: float,
    default_hi: float,
) -> tuple[float, float]:
    """Return finite ordered ``(low, high)`` bounds, falling back on NaN/Inf or swapped pairs."""
    safe_lo = lo if math.isfinite(lo) else default_lo
    safe_hi = hi if math.isfinite(hi) else default_hi
    return (safe_lo, safe_hi) if safe_lo <= safe_hi else (safe_hi, safe_lo)


def _check_reservoir_telemetry(
    config: IrrigationZoneConfig,
    telemetry: IrrigationZoneTelemetry,
    events: list[SafetyEvent],
) -> bool:
    """Emit advisory P2 drift events for out-of-range EC/pH/water temp without locking out."""
    ec_lo, ec_hi = _normalize_range(
        config.min_ec_ms_cm, config.max_ec_ms_cm, DEFAULT_MIN_EC_MS_CM, DEFAULT_MAX_EC_MS_CM
    )
    ph_lo, ph_hi = _normalize_range(config.min_ph, config.max_ph, DEFAULT_MIN_PH, DEFAULT_MAX_PH)
    temp_lo, temp_hi = _normalize_range(
        config.min_water_temp_c,
        config.max_water_temp_c,
        DEFAULT_MIN_WATER_TEMP_C,
        DEFAULT_MAX_WATER_TEMP_C,
    )
    checks: tuple[tuple[float | None, float, float, str, str], ...] = (
        (
            telemetry.ec_ms_cm,
            ec_lo,
            ec_hi,
            "reservoir_ec_drift",
            "reservoir_ec_out_of_range",
        ),
        (
            telemetry.ph,
            ph_lo,
            ph_hi,
            "reservoir_ph_drift",
            "reservoir_ph_out_of_range",
        ),
        (
            telemetry.water_temp_c,
            temp_lo,
            temp_hi,
            "reservoir_temp_drift",
            "reservoir_water_temp_out_of_range",
        ),
    )
    drift = False
    for reading, lo, hi, code, message_key in checks:
        if reading is not None and not (lo <= reading <= hi):
            drift = True
            events.append(
                SafetyEvent(
                    code=code,
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key=message_key,
                    target_id=config.zone_id,
                )
            )
    return drift


def _decide_pulse_trigger(
    ctx: _ZoneEvalCtx,
    *,
    active_baseline: float | None,
    active_pulses: int,
    in_steering_window: bool,
    in_active_soak_cycle: bool,
) -> tuple[IrrigationZoneResult | None, bool, str]:
    """Determine whether an automatic pulse should start, block on dark window, or flag VWC loss."""
    if ctx.config.mode is IrrigationMode.INTERVAL:
        due = (
            True
            if ctx.state.last_completed_watering_at is None
            else (ctx.now_utc - ctx.state.last_completed_watering_at).total_seconds() / 3600.0
            >= ctx.safe_interval_h
        )
        if not due:
            return None, False, "idle"
        if not in_steering_window:
            return (
                _blocked_window_result(
                    ctx, active_baseline=active_baseline, active_pulses=active_pulses
                ),
                False,
                "idle",
            )
        return None, True, "interval_schedule_due"

    vwc = ctx.telemetry.soil_moisture_vwc_pct
    if vwc is None:
        # Surface VWC sensor loss explicitly in Moisture Autopilot instead of silently
        # reporting IDLE, while preserving soak_until and ΔVWC watchdog state so an expired
        # soak evaluates ΔVWC on the first valid reading rather than firing an unguarded pulse.
        _emit_event(
            ctx,
            code="irrigation_vwc_sensor_unavailable",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="irrigation_vwc_sensor_unavailable",
        )
        return (
            _result(
                ctx,
                status=IrrigationZoneStatus.SENSOR_UNAVAILABLE,
                turn_on=False,
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                reason_key="irrigation_vwc_sensor_unavailable",
                state=_reset_cycle_state(
                    ctx,
                    soak_until=ctx.state.soak_until,
                    cycle_baseline_vwc_pct=active_baseline,
                    pulses_in_current_cycle=active_pulses,
                ),
            ),
            False,
            "idle",
        )

    if vwc <= ctx.vwc_band.low or (in_active_soak_cycle and vwc < ctx.vwc_band.high):
        if not in_steering_window:
            return (
                _blocked_window_result(
                    ctx, active_baseline=active_baseline, active_pulses=active_pulses
                ),
                False,
                "idle",
            )
        reason = "crop_steering_next_pulse" if in_active_soak_cycle else "dryback_reached"
        return None, True, reason

    return None, False, "idle"


def _blocked_window_result(
    ctx: _ZoneEvalCtx,
    *,
    active_baseline: float | None,
    active_pulses: int,
) -> IrrigationZoneResult:
    # Preserve pending unresponsive-pulse state across overnight dark windows so a
    # dislodged dripper cannot escape Layer 5 detection every night.
    preserve_watchdog = active_pulses > 0
    return _result(
        ctx,
        status=IrrigationZoneStatus.DARK_WINDOW_BLOCKED,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="awaiting_daytime_crop_steering_window",
        state=_reset_cycle_state(
            ctx,
            cycle_baseline_vwc_pct=active_baseline if preserve_watchdog else None,
            pulses_in_current_cycle=active_pulses if preserve_watchdog else 0,
        ),
    )
