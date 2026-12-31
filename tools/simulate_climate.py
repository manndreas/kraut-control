"""Standalone multi-day coupled Growbox + Lung-Room physics & controller simulator."""

from __future__ import annotations

import argparse
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, time, timedelta
from types import MappingProxyType
from typing import Final, Literal

from custom_components.kraut_control.const import (
    DEFAULT_NOMINAL_PPFD_UMOL,
    DEFAULT_SATURATED_RH_MIN_EXHAUST_PCT,
    DEFAULT_STARTUP_GRACE_SECONDS,
    DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    FireShutdownLatch,
    GeneticsType,
    GrowthPhase,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    LungRoomDemand,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PlausibilityInputs,
    PriorityTier,
    RoleLoadCounters,
    SensorPlacement,
    SensorPlausibilityState,
    SensorSample,
    SharedLungRoomTargets,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneFusionInputs,
    ZoneKind,
    absolute_humidity_g_m3,
    arbitrate_lung_room,
    evaluate_sensor_plausibility,
    evaluate_tick,
    fuse_zone_environment,
    reconcile_lung_room_assist,
    resolve_effective_targets,
    resolve_manual_targets,
    saturation_vapor_pressure_kpa,
    time_to_minutes,
)

__all__ = (
    "MAX_SIMULATION_HOURS",
    "MAX_SIMULATION_STEPS",
    "MAX_STEP_SECONDS",
    "SCENARIOS",
    "ActuatorFault",
    "ActuatorFaultKind",
    "DoorOpenWindow",
    "FireAlarmWindow",
    "HaOutageWindow",
    "LungRoomEvent",
    "LungRoomProfile",
    "PhaseTransition",
    "ScenarioSpec",
    "SensorFault",
    "SensorFaultKind",
    "SimulationConfig",
    "SimulationSummary",
    "main",
    "run_scenario",
    "run_simulation",
    "run_simulation_config",
)

type ActuatorFaultKind = Literal["stuck_on", "stuck_off", "unavailable"]
type SensorFaultKind = Literal["saturated_rh", "flatline", "implausible_jump"]

MAX_SIMULATION_HOURS: Final[int] = 24 * 30
MAX_STEP_SECONDS: Final[int] = 86_400
MAX_SIMULATION_STEPS: Final[int] = 50_000

_DEFAULT_HOURS: Final[int] = 24
_DEFAULT_STEP_SECONDS: Final[int] = 60
_DEFAULT_LIGHTS_ON_TIME: Final[time] = time(6, 0)
_DEFAULT_LUNG_ROOM_COOLER_ID: Final[str] = "climate.room_ac"
_SIM_START_DATE: Final[date] = date(2026, 12, 10)
_PHASE_CHOICES: Final[tuple[str, ...]] = tuple(phase.value for phase in GrowthPhase)
_VALID_FAULT_KINDS: Final[frozenset[str]] = frozenset({"stuck_on", "stuck_off", "unavailable"})
_VALID_SENSOR_FAULT_KINDS: Final[frozenset[str]] = frozenset(
    {"saturated_rh", "flatline", "implausible_jump"}
)
_VALID_SENSOR_METRICS: Final[frozenset[str]] = frozenset({"temp", "rh"})
_VALID_FIRE_ZONES: Final[frozenset[str]] = frozenset({"growbox", "lung_room"})
_PRIMARY_TEMP_SENSOR_ID: Final[str] = "sensor.tent_temp"
_PRIMARY_RH_SENSOR_ID: Final[str] = "sensor.tent_rh"
_VARIABLE_SIM_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.EXHAUST_FAN, ActuatorRole.CIRCULATION_FAN, ActuatorRole.GROW_LIGHT}
)
_APPLIANCE_CYCLE_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {
        ActuatorRole.HEATER,
        ActuatorRole.COOLER,
        ActuatorRole.HUMIDIFIER,
        ActuatorRole.DEHUMIDIFIER,
    }
)
_MAX_CAPACITY_SCALE: Final[float] = 5.0
_BAND_TEMP_TOLERANCE_C: Final[float] = 0.5
_BAND_VPD_TOLERANCE_KPA: Final[float] = 0.15
_BAND_RH_TOLERANCE_PCT: Final[float] = 3.0
_BAND_MAX_RH_TOLERANCE_PCT: Final[float] = 2.0

_SECONDS_PER_HOUR: Final[float] = 3600.0
_SECONDS_PER_MINUTE: Final[float] = 60.0
_MINUTES_PER_DAY: Final[float] = 1440.0
_KELVIN_OFFSET_C: Final[float] = 273.15
# Inverse of absolute_humidity_g_m3: (M_w / R) * 1000 in (g*K)/(m^3*kPa).
_WATER_VAPOR_DENSITY_FACTOR: Final[float] = 2166.74

# Cap explicit Euler substeps so coarse tick intervals cannot overshoot or diverge numerically.
_MAX_EULER_DT_MIN: Final[float] = 15.0
_LUNG_DRIFT_RATE_PER_MIN: Final[float] = 0.03
_LUNG_AC_COOLING_C_PER_MIN: Final[float] = -0.18

_MIN_LUNG_TEMP_C: Final[float] = -40.0
_MAX_LUNG_TEMP_C: Final[float] = 60.0
_MAX_LED_HEAT_C_MIN: Final[float] = 10.0
_MIN_SIM_TEMP_C: Final[float] = -40.0
_MAX_SIM_TEMP_C: Final[float] = 80.0

_INITIAL_TENT_TEMP_C: Final[float] = 22.0
_INITIAL_TENT_RH_PCT: Final[float] = 52.0
_MIN_TENT_AH_G_M3: Final[float] = 2.0
_GROW_LIGHT_NOMINAL_POWER_W: Final[float] = 300.0

_BASE_AIR_EXCHANGE_PER_MIN: Final[float] = 0.04
_MAX_EXHAUST_EXCHANGE_PER_MIN: Final[float] = 0.45
_HEATER_RATE_C_MIN: Final[float] = 0.35
_COOLER_RATE_C_MIN: Final[float] = -0.45
_DEHUM_HEAT_C_MIN: Final[float] = 0.14
_HUM_COOL_C_MIN: Final[float] = -0.04
_LIGHT_TRANSPIRATION_G_M3_MIN: Final[float] = 0.32
_DARK_TRANSPIRATION_G_M3_MIN: Final[float] = 0.09
_HUM_ADD_G_M3_MIN: Final[float] = 0.55
_DEHUM_REMOVE_G_M3_MIN: Final[float] = -0.65
_COOLER_DEHUM_G_M3_MIN: Final[float] = -0.18


def _validate_positive_int(name: str, value: object, *, maximum: int) -> int:
    """Validate a positive bounded integer parameter, rejecting booleans and non-integers."""
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        msg = f"{name} must be > 0 (got {value!r})"
        raise ValueError(msg)
    if value > maximum:
        msg = f"{name} must be <= {maximum} (got {value})"
        raise ValueError(msg)
    return value


def _validate_finite_float(
    name: str,
    value: object,
    *,
    minimum: float | None = None,
    maximum: float | None = None,
) -> float:
    """Validate a finite numeric parameter (excluding booleans) and optional bounds."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        msg = f"{name} must be a finite number (got {value!r})"
        raise ValueError(msg)
    numeric = float(value)
    if minimum is not None and numeric < minimum:
        msg = f"{name} must be >= {minimum} (got {numeric})"
        raise ValueError(msg)
    if maximum is not None and numeric > maximum:
        msg = f"{name} must be <= {maximum} (got {numeric})"
        raise ValueError(msg)
    return numeric


def _clamp_euler_dt_min(dt_min: float) -> float:
    """Clamp an explicit Euler integration step in minutes into ``[0, _MAX_EULER_DT_MIN]``."""
    if not math.isfinite(dt_min) or dt_min <= 0.0:
        return 0.0
    return min(dt_min, _MAX_EULER_DT_MIN)


def _compute_total_steps(
    hours: float,
    step_seconds: float,
    *,
    max_steps: int = MAX_SIMULATION_STEPS,
) -> int:
    """Compute simulation step count clamped cleanly into ``[1, max_steps]``."""
    safe_max = max(1, max_steps)
    if (
        isinstance(hours, bool)
        or isinstance(step_seconds, bool)
        or not (math.isfinite(hours) and math.isfinite(step_seconds))
        or hours <= 0.0
        or step_seconds <= 0.0
    ):
        return 1
    raw_steps = (hours * _SECONDS_PER_HOUR) // step_seconds
    if not math.isfinite(raw_steps):
        return safe_max
    return max(1, min(safe_max, int(raw_steps)))


@dataclass(frozen=True, slots=True)
class PhaseTransition:
    """Scheduled mid-run growth-phase (and optional lights-on schedule) transition."""

    at_hour: float
    phase: GrowthPhase
    lights_on_time: time | None = None

    def __post_init__(self) -> None:
        _validate_finite_float("at_hour", self.at_hour, minimum=0.0)
        if self.lights_on_time is not None:
            object.__setattr__(self, "lights_on_time", self.lights_on_time.replace(tzinfo=None))


@dataclass(frozen=True, slots=True)
class LungRoomEvent:
    """Additive ambient temperature and RH disturbance over ``[start_hour, end_hour)``."""

    start_hour: float
    end_hour: float
    temp_delta_c: float = 0.0
    rh_delta_pct: float = 0.0

    def __post_init__(self) -> None:
        start_val = _validate_finite_float("start_hour", self.start_hour, minimum=0.0)
        end_val = _validate_finite_float("end_hour", self.end_hour, minimum=0.0)
        if start_val > end_val:
            msg = f"LungRoomEvent start_hour ({start_val}) must be <= end_hour ({end_val})"
            raise ValueError(msg)
        _validate_finite_float("temp_delta_c", self.temp_delta_c, minimum=-50.0, maximum=50.0)
        _validate_finite_float("rh_delta_pct", self.rh_delta_pct, minimum=-100.0, maximum=100.0)


@dataclass(frozen=True, slots=True)
class LungRoomProfile:
    """Time-varying diurnal Lung-Room profile with optional heat-wave or cold-drop events."""

    diurnal_temp_amplitude_c: float = 0.0
    diurnal_rh_amplitude_pct: float = 0.0
    peak_hour: float = 9.0
    events: tuple[LungRoomEvent, ...] = ()

    def __post_init__(self) -> None:
        _validate_finite_float(
            "diurnal_temp_amplitude_c",
            self.diurnal_temp_amplitude_c,
            minimum=-30.0,
            maximum=30.0,
        )
        _validate_finite_float(
            "diurnal_rh_amplitude_pct",
            self.diurnal_rh_amplitude_pct,
            minimum=-50.0,
            maximum=50.0,
        )
        _validate_finite_float("peak_hour", self.peak_hour)


@dataclass(frozen=True, slots=True)
class ActuatorFault:
    """Simulated actuator hardware fault over ``[start_hour, end_hour)`` (or until end)."""

    actuator_id: str
    kind: ActuatorFaultKind
    start_hour: float = 0.0
    end_hour: float | None = None
    stuck_level_pct: float | None = None

    def __post_init__(self) -> None:
        cleaned = self.actuator_id.strip()
        if not cleaned:
            msg = "actuator_id must be a non-empty string"
            raise ValueError(msg)
        object.__setattr__(self, "actuator_id", cleaned)
        if self.kind not in _VALID_FAULT_KINDS:
            msg = f"kind must be one of {sorted(_VALID_FAULT_KINDS)} (got {self.kind!r})"
            raise ValueError(msg)
        start_val = _validate_finite_float("start_hour", self.start_hour, minimum=0.0)
        if self.end_hour is not None:
            end_val = _validate_finite_float("end_hour", self.end_hour, minimum=0.0)
            if start_val > end_val:
                msg = f"ActuatorFault start_hour ({start_val}) must be <= end_hour ({end_val})"
                raise ValueError(msg)
        if self.stuck_level_pct is not None:
            _validate_finite_float(
                "stuck_level_pct", self.stuck_level_pct, minimum=0.0, maximum=100.0
            )


@dataclass(frozen=True, slots=True)
class SensorFault:
    """Simulated sensor plausibility fault over ``[start_hour, end_hour)`` (or until end)."""

    sensor_id: str
    metric: Literal["temp", "rh"]
    kind: SensorFaultKind
    start_hour: float = 0.0
    end_hour: float | None = None
    stuck_value: float | None = None
    jump_delta: float | None = None
    single_tick: bool = False
    calibration_offset: float | None = None
    ramp_minutes: float = 0.0

    def __post_init__(self) -> None:
        cleaned = self.sensor_id.strip()
        if not cleaned:
            msg = "sensor_id must be a non-empty string"
            raise ValueError(msg)
        object.__setattr__(self, "sensor_id", cleaned)
        if self.metric not in _VALID_SENSOR_METRICS:
            msg = f"metric must be one of {sorted(_VALID_SENSOR_METRICS)} (got {self.metric!r})"
            raise ValueError(msg)
        if self.kind not in _VALID_SENSOR_FAULT_KINDS:
            msg = f"kind must be one of {sorted(_VALID_SENSOR_FAULT_KINDS)} (got {self.kind!r})"
            raise ValueError(msg)
        start_val = _validate_finite_float("start_hour", self.start_hour, minimum=0.0)
        if self.end_hour is not None:
            end_val = _validate_finite_float("end_hour", self.end_hour, minimum=0.0)
            if start_val > end_val:
                msg = f"SensorFault start_hour ({start_val}) must be <= end_hour ({end_val})"
                raise ValueError(msg)
        if self.stuck_value is not None:
            _validate_finite_float("stuck_value", self.stuck_value)
        if self.jump_delta is not None:
            _validate_finite_float("jump_delta", self.jump_delta)
        if self.calibration_offset is not None:
            _validate_finite_float("calibration_offset", self.calibration_offset)
        _validate_finite_float("ramp_minutes", self.ramp_minutes, minimum=0.0)


@dataclass(frozen=True, slots=True)
class DoorOpenWindow:
    """Simulated tent door opening window ``[start_hour, end_hour)`` with ambient disturbance."""

    start_hour: float
    end_hour: float
    temp_delta_c: float = 0.0
    rh_delta_pct: float = 0.0

    def __post_init__(self) -> None:
        start_val = _validate_finite_float("start_hour", self.start_hour, minimum=0.0)
        end_val = _validate_finite_float("end_hour", self.end_hour, minimum=0.0)
        if start_val >= end_val:
            msg = f"DoorOpenWindow start_hour ({start_val}) must be < end_hour ({end_val})"
            raise ValueError(msg)
        _validate_finite_float("temp_delta_c", self.temp_delta_c, minimum=-50.0, maximum=50.0)
        _validate_finite_float("rh_delta_pct", self.rh_delta_pct, minimum=-100.0, maximum=100.0)


@dataclass(frozen=True, slots=True)
class FireAlarmWindow:
    """Simulated smoke/heat detector alarm window with optional post-clear manual ack."""

    zone: Literal["growbox", "lung_room"]
    start_hour: float
    end_hour: float
    ack_hour: float | None = None
    entity_id: str = "binary_sensor.smoke_detector"

    def __post_init__(self) -> None:
        if self.zone not in _VALID_FIRE_ZONES:
            msg = f"zone must be one of {sorted(_VALID_FIRE_ZONES)} (got {self.zone!r})"
            raise ValueError(msg)
        start_val = _validate_finite_float("start_hour", self.start_hour, minimum=0.0)
        end_val = _validate_finite_float("end_hour", self.end_hour, minimum=0.0)
        if start_val >= end_val:
            msg = f"FireAlarmWindow start_hour ({start_val}) must be < end_hour ({end_val})"
            raise ValueError(msg)
        if self.ack_hour is not None:
            _validate_finite_float("ack_hour", self.ack_hour, minimum=start_val)
        cleaned = self.entity_id.strip()
        if not cleaned:
            msg = "entity_id must be a non-empty string"
            raise ValueError(msg)
        object.__setattr__(self, "entity_id", cleaned)


@dataclass(frozen=True, slots=True)
class HaOutageWindow:
    """Simulated Home Assistant downtime window freezing relays while thermodynamics advance."""

    start_hour: float
    end_hour: float
    startup_grace_seconds: float = DEFAULT_STARTUP_GRACE_SECONDS

    def __post_init__(self) -> None:
        start_val = _validate_finite_float("start_hour", self.start_hour, minimum=0.0)
        end_val = _validate_finite_float("end_hour", self.end_hour, minimum=0.0)
        if start_val >= end_val:
            msg = f"HaOutageWindow start_hour ({start_val}) must be < end_hour ({end_val})"
            raise ValueError(msg)
        _validate_finite_float("startup_grace_seconds", self.startup_grace_seconds, minimum=0.0)


@dataclass(frozen=True, slots=True)
class SimulationConfig:
    """Validated immutable configuration for a closed-loop climate simulation."""

    phase: GrowthPhase = GrowthPhase.LATE_FLOWER
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT
    manual_target_mode: ManualTargetMode = ManualTargetMode.TEMP_VPD
    manual_target_temp_c: float = 24.0
    manual_target_rh_pct: float = 55.0
    manual_target_vpd_kpa: float = 1.1
    manual_night_temp_drop_c: float = 0.0
    hours: int = _DEFAULT_HOURS
    step_seconds: int = _DEFAULT_STEP_SECONDS
    lung_temp_c: float = 20.5
    lung_rh_pct: float = 46.0
    temp_sensor_outage_hours: tuple[float, float] | None = None
    lung_rh_available: bool = True
    exhaust_hold_pct: float | None = None
    include_tent_cooler: bool = True
    include_lung_room_ac: bool = False
    led_heat_c_min: float = 0.42
    lights_on_time: time = _DEFAULT_LIGHTS_ON_TIME
    lung_room_cooler_id: str = _DEFAULT_LUNG_ROOM_COOLER_ID
    phase_transitions: tuple[PhaseTransition, ...] = ()
    lung_room_profile: LungRoomProfile | None = None
    actuator_faults: tuple[ActuatorFault, ...] = ()
    ha_outage_windows: tuple[HaOutageWindow, ...] = ()
    exhaust_capacity_scale: float = 1.0
    dehum_capacity_scale: float = 1.0
    propagation_dome_used: bool = False
    extra_rh_probes: tuple[str, ...] = ()
    sensor_faults: tuple[SensorFault, ...] = ()
    door_open_windows: tuple[DoorOpenWindow, ...] = ()
    fire_alarm_windows: tuple[FireAlarmWindow, ...] = ()
    force_tent_rh_pct: float | None = None
    min_exhaust_pct: float | None = None
    max_exhaust_pct: float | None = None
    lower_rh_offset_pct: float = 0.0
    exhaust_step_pct: float | None = None

    def __post_init__(self) -> None:
        _validate_positive_int("hours", self.hours, maximum=MAX_SIMULATION_HOURS)
        _validate_positive_int("step_seconds", self.step_seconds, maximum=MAX_STEP_SECONDS)
        _validate_finite_float(
            "lung_temp_c", self.lung_temp_c, minimum=_MIN_LUNG_TEMP_C, maximum=_MAX_LUNG_TEMP_C
        )
        _validate_finite_float(
            "lung_rh_pct", self.lung_rh_pct, minimum=MIN_VALID_RH_PCT, maximum=MAX_VALID_RH_PCT
        )
        _validate_finite_float(
            "led_heat_c_min", self.led_heat_c_min, minimum=0.0, maximum=_MAX_LED_HEAT_C_MIN
        )
        _validate_finite_float("manual_target_temp_c", self.manual_target_temp_c)
        _validate_finite_float("manual_target_rh_pct", self.manual_target_rh_pct)
        _validate_finite_float("manual_target_vpd_kpa", self.manual_target_vpd_kpa)
        _validate_finite_float("manual_night_temp_drop_c", self.manual_night_temp_drop_c)
        _validate_finite_float(
            "exhaust_capacity_scale",
            self.exhaust_capacity_scale,
            minimum=0.0,
            maximum=_MAX_CAPACITY_SCALE,
        )
        _validate_finite_float(
            "dehum_capacity_scale",
            self.dehum_capacity_scale,
            minimum=0.0,
            maximum=_MAX_CAPACITY_SCALE,
        )
        if self.exhaust_hold_pct is not None:
            _validate_finite_float(
                "exhaust_hold_pct", self.exhaust_hold_pct, minimum=0.0, maximum=100.0
            )
        if self.temp_sensor_outage_hours is not None:
            start_h, end_h = self.temp_sensor_outage_hours
            start_val = _validate_finite_float("temp_sensor_outage_hours[0]", start_h, minimum=0.0)
            end_val = _validate_finite_float("temp_sensor_outage_hours[1]", end_h, minimum=0.0)
            if start_val > end_val:
                msg = f"temp_sensor_outage_hours start ({start_val}) must be <= end ({end_val})"
                raise ValueError(msg)
        cleaned_cooler_id = self.lung_room_cooler_id.strip()
        if not cleaned_cooler_id:
            msg = "lung_room_cooler_id must be a non-empty string"
            raise ValueError(msg)
        object.__setattr__(self, "lung_room_cooler_id", cleaned_cooler_id)
        # Strip any tzinfo so lights_on_time always represents naive local wall-clock time.
        object.__setattr__(self, "lights_on_time", self.lights_on_time.replace(tzinfo=None))
        sorted_transitions = tuple(sorted(self.phase_transitions, key=lambda t: t.at_hour))
        seen_hours: set[float] = set()
        for trans in sorted_transitions:
            if trans.at_hour in seen_hours:
                msg = f"Duplicate phase_transitions at_hour ({trans.at_hour})"
                raise ValueError(msg)
            seen_hours.add(trans.at_hour)
        object.__setattr__(self, "phase_transitions", sorted_transitions)
        sorted_outages = tuple(sorted(self.ha_outage_windows, key=lambda w: w.start_hour))
        object.__setattr__(self, "ha_outage_windows", sorted_outages)
        sorted_doors = tuple(sorted(self.door_open_windows, key=lambda w: w.start_hour))
        object.__setattr__(self, "door_open_windows", sorted_doors)
        sorted_fires = tuple(sorted(self.fire_alarm_windows, key=lambda w: w.start_hour))
        object.__setattr__(self, "fire_alarm_windows", sorted_fires)
        if self.force_tent_rh_pct is not None:
            _validate_finite_float(
                "force_tent_rh_pct",
                self.force_tent_rh_pct,
                minimum=MIN_VALID_RH_PCT,
                maximum=MAX_VALID_RH_PCT,
            )
        if self.min_exhaust_pct is not None:
            _validate_finite_float(
                "min_exhaust_pct", self.min_exhaust_pct, minimum=0.0, maximum=100.0
            )
        if self.max_exhaust_pct is not None:
            _validate_finite_float(
                "max_exhaust_pct", self.max_exhaust_pct, minimum=0.0, maximum=100.0
            )
        if (
            self.min_exhaust_pct is not None
            and self.max_exhaust_pct is not None
            and self.min_exhaust_pct > self.max_exhaust_pct
        ):
            msg = (
                f"min_exhaust_pct ({self.min_exhaust_pct}) must be <= "
                f"max_exhaust_pct ({self.max_exhaust_pct})"
            )
            raise ValueError(msg)
        _validate_finite_float(
            "lower_rh_offset_pct", self.lower_rh_offset_pct, minimum=-50.0, maximum=50.0
        )
        if self.exhaust_step_pct is not None:
            _validate_finite_float(
                "exhaust_step_pct", self.exhaust_step_pct, minimum=1.0, maximum=100.0
            )


@dataclass(frozen=True, slots=True)
class ScenarioSpec:
    """Named regression scenario combining a short description and validated config."""

    name: str
    description: str
    config: SimulationConfig


@dataclass(frozen=True, slots=True)
class SimulationSummary:
    """Aggregated immutable outcome of a multi-day closed-loop growbox simulation."""

    steps: int
    simulated_hours: float
    min_temp_c: float
    max_temp_c: float
    min_rh_pct: float
    max_rh_pct: float
    mean_leaf_vpd_kpa: float
    final_dli_mol_m2_d: float
    final_stability_score: float
    simultaneous_heat_and_cool_ticks: int
    simultaneous_hum_and_dehum_ticks: int
    status_counts: Mapping[str, int]
    max_exhaust_pct: float = 0.0
    cooler_on_ticks: int = 0
    cooler_transitions: int = 0
    lung_cool_request_ticks: int = 0
    lung_ac_transitions: int = 0
    min_lung_cool_setpoint_c: float | None = None
    exhaust_min_drop_while_warm_ticks: int = 0
    sunrise_heater_ticks: int = 0
    final_lamp_warmup_rise_c: float | None = None
    at_capacity_ticks: int = 0
    action_hint_ticks: int = 0
    final_role_load: tuple[tuple[str, RoleLoadCounters], ...] = ()
    evaluated_ticks: int = 0
    outage_ticks: int = 0
    startup_grace_ticks: int = 0
    in_target_band_ticks: int = 0
    post_outage_ticks: int = 0
    post_outage_in_band_ticks: int = 0
    dark_period_light_violations: int = 0
    max_appliance_cycles_per_hour: float = 0.0
    appliance_on_cycles: Mapping[str, int] = field(default_factory=lambda: MappingProxyType({}))
    safety_event_counts: Mapping[str, int] = field(default_factory=lambda: MappingProxyType({}))
    final_temp_c: float = 0.0
    final_rh_pct: float = 0.0
    plausibility_fault_counts: Mapping[str, int] = field(
        default_factory=lambda: MappingProxyType({})
    )
    rh_implausible_ticks: int = 0
    dehum_on_ticks: int = 0
    dehum_paused_implausible_ticks: int = 0
    fire_shutdown_ticks: int = 0
    fire_shutdown_active_load_violations: int = 0
    exhaust_step_changes: int = 0

    def __post_init__(self) -> None:
        # Copy into MappingProxyType so callers cannot mutate summary mappings.
        frozen_counts: Mapping[str, int] = MappingProxyType(dict[str, int](self.status_counts))
        frozen_cycles: Mapping[str, int] = MappingProxyType(
            dict[str, int](self.appliance_on_cycles)
        )
        frozen_events: Mapping[str, int] = MappingProxyType(
            dict[str, int](self.safety_event_counts)
        )
        frozen_plaus: Mapping[str, int] = MappingProxyType(
            dict[str, int](self.plausibility_fault_counts)
        )
        object.__setattr__(self, "status_counts", frozen_counts)
        object.__setattr__(self, "appliance_on_cycles", frozen_cycles)
        object.__setattr__(self, "safety_event_counts", frozen_events)
        object.__setattr__(self, "plausibility_fault_counts", frozen_plaus)

    @property
    def in_target_band_ratio(self) -> float:
        """Fraction of evaluated ticks holding within the active target corridor."""
        if self.evaluated_ticks <= 0:
            return 0.0
        return round(self.in_target_band_ticks / self.evaluated_ticks, 4)

    @property
    def post_outage_in_band_ratio(self) -> float:
        """Fraction of post-outage ticks holding within the active target corridor."""
        if self.post_outage_ticks <= 0:
            return 0.0
        return round(self.post_outage_in_band_ticks / self.post_outage_ticks, 4)


def _is_in_target_band(res: TickResult, targets: EffectivePhaseTargets) -> bool:
    """Return True when the evaluated growbox state sits inside the active target corridor."""
    metrics = res.growbox_metrics
    if metrics is None or res.status in (
        ControllerStatus.EMERGENCY_FIRE_SHUTDOWN,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.FAULT_EMPTY_TANK,
    ):
        return False
    if targets.control_temperature:
        active_temp = targets.day_temp_c if res.is_lights_on else targets.night_temp_c
        if not (
            active_temp.low - _BAND_TEMP_TOLERANCE_C
            <= metrics.air_temp_c
            <= active_temp.high + _BAND_TEMP_TOLERANCE_C
        ):
            return False
    if metrics.relative_humidity_pct > targets.effective_max_rh_pct + _BAND_MAX_RH_TOLERANCE_PCT:
        return False
    if targets.target_leaf_vpd_kpa is not None and (res.is_lights_on or targets.vpd_control_24h):
        vpd = targets.target_leaf_vpd_kpa
        return (
            vpd.low - _BAND_VPD_TOLERANCE_KPA
            <= metrics.leaf_vpd_kpa
            <= vpd.high + _BAND_VPD_TOLERANCE_KPA
        )
    if targets.control_rh:
        rh = targets.target_rh_pct
        return (
            rh.low - _BAND_RH_TOLERANCE_PCT
            <= metrics.relative_humidity_pct
            <= rh.high + _BAND_RH_TOLERANCE_PCT
        )
    return True


@dataclass(slots=True)
class _TickMetrics:
    """Internal per-tick telemetry accumulator converted into :class:`SimulationSummary`."""

    min_temp_c: float = math.inf
    max_temp_c: float = -math.inf
    min_rh_pct: float = math.inf
    max_rh_pct: float = -math.inf
    last_temp_c: float = _INITIAL_TENT_TEMP_C
    last_rh_pct: float = _INITIAL_TENT_RH_PCT
    vpd_sum: float = 0.0
    vpd_count: int = 0
    heat_cool_conflicts: int = 0
    hum_dehum_conflicts: int = 0
    max_exhaust_pct: float = 0.0
    cooler_on_ticks: int = 0
    cooler_transitions: int = 0
    lung_cool_request_ticks: int = 0
    lung_ac_transitions: int = 0
    min_lung_cool_setpoint_c: float | None = None
    exhaust_min_drop_while_warm_ticks: int = 0
    sunrise_heater_ticks: int = 0
    at_capacity_ticks: int = 0
    action_hint_ticks: int = 0
    evaluated_ticks: int = 0
    outage_ticks: int = 0
    startup_grace_ticks: int = 0
    in_target_band_ticks: int = 0
    post_outage_ticks: int = 0
    post_outage_in_band_ticks: int = 0
    dark_period_light_violations: int = 0
    status_counts: dict[str, int] = field(default_factory=dict)
    appliance_on_cycles: dict[str, int] = field(default_factory=dict)
    safety_event_counts: dict[str, int] = field(default_factory=dict)
    plausibility_fault_counts: dict[str, int] = field(default_factory=dict)
    rh_implausible_ticks: int = 0
    dehum_on_ticks: int = 0
    dehum_paused_implausible_ticks: int = 0
    fire_shutdown_ticks: int = 0
    fire_shutdown_active_load_violations: int = 0
    exhaust_step_changes: int = 0

    def record_environment(self, tent_temp_c: float, tent_rh_pct: float) -> None:
        """Record observed growbox temperature and humidity extrema for the current tick."""
        self.min_temp_c = min(self.min_temp_c, tent_temp_c)
        self.max_temp_c = max(self.max_temp_c, tent_temp_c)
        self.min_rh_pct = min(self.min_rh_pct, tent_rh_pct)
        self.max_rh_pct = max(self.max_rh_pct, tent_rh_pct)
        self.last_temp_c = tent_temp_c
        self.last_rh_pct = tent_rh_pct

    def record_tick(
        self,
        res: TickResult,
        *,
        targets: EffectivePhaseTargets,
        cfg: ControllerConfig,
        observed_tent_temp: float | None,
        cur_lung_temp: float,
        local_time: time,
        sunrise_window_min: float,
        in_startup_grace: bool = False,
        is_post_outage: bool = False,
    ) -> None:
        """Accumulate status, VPD, lung-room demand, safety events, and band telemetry."""
        self.evaluated_ticks += 1
        if in_startup_grace:
            self.startup_grace_ticks += 1
        in_band = _is_in_target_band(res, targets)
        if in_band:
            self.in_target_band_ticks += 1
        if is_post_outage:
            self.post_outage_ticks += 1
            if in_band:
                self.post_outage_in_band_ticks += 1

        self.at_capacity_ticks += int(
            any(state == "at_capacity" for _, state in res.capacity_states)
        )
        self.action_hint_ticks += int(bool(res.action_hints))
        status_key = res.status.value
        self.status_counts[status_key] = self.status_counts.get(status_key, 0) + 1
        if res.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN:
            self.fire_shutdown_ticks += 1
            self.fire_shutdown_active_load_violations += int(
                any(cmd.turn_on for cmd in res.commands)
            )
        for ev in res.safety_events:
            self.safety_event_counts[ev.code] = self.safety_event_counts.get(ev.code, 0) + 1

        if res.growbox_metrics is not None and math.isfinite(res.growbox_metrics.leaf_vpd_kpa):
            self.vpd_sum += res.growbox_metrics.leaf_vpd_kpa
            self.vpd_count += 1

        demand = res.lung_room_demand
        if demand is not None and demand.request_cool:
            self.lung_cool_request_ticks += 1
            target_room_temp = demand.target_room_temp_c
            if target_room_temp is not None and math.isfinite(target_room_temp):
                self.min_lung_cool_setpoint_c = (
                    target_room_temp
                    if self.min_lung_cool_setpoint_c is None
                    else min(self.min_lung_cool_setpoint_c, target_room_temp)
                )

        self._record_commands(
            res,
            targets=targets,
            cfg=cfg,
            observed_tent_temp=observed_tent_temp,
            cur_lung_temp=cur_lung_temp,
            local_time=local_time,
            sunrise_window_min=sunrise_window_min,
        )

    def _record_commands(
        self,
        res: TickResult,
        *,
        targets: EffectivePhaseTargets,
        cfg: ControllerConfig,
        observed_tent_temp: float | None,
        cur_lung_temp: float,
        local_time: time,
        sunrise_window_min: float,
    ) -> None:
        """Verify mutual-exclusion invariants and update exhaust/sunrise/cooler counters."""
        cmd_by_role = {cmd.role: cmd for cmd in res.commands}
        exh_cmd = cmd_by_role.get(ActuatorRole.EXHAUST_FAN)
        if exh_cmd is not None and exh_cmd.level_pct is not None:
            self.max_exhaust_pct = max(self.max_exhaust_pct, exh_cmd.level_pct)
            active_band = targets.day_temp_c if res.is_lights_on else targets.night_temp_c
            if (
                targets.control_temperature
                and observed_tent_temp is not None
                and observed_tent_temp > active_band.high + 0.2
                and observed_tent_temp > cur_lung_temp + 0.55
                and exh_cmd.level_pct <= cfg.min_exhaust_pct + 0.1
            ):
                self.exhaust_min_drop_while_warm_ticks += 1

        heater_cmd = cmd_by_role.get(ActuatorRole.HEATER)
        cooler_cmd = cmd_by_role.get(ActuatorRole.COOLER)
        self.sunrise_heater_ticks += int(
            heater_cmd is not None
            and heater_cmd.turn_on
            and res.is_lights_on
            and _is_in_sunrise_window(
                local_time,
                lights_on_time=cfg.lights_on_time,
                window_minutes=sunrise_window_min,
            )
        )
        if cooler_cmd is not None and cooler_cmd.turn_on:
            self.cooler_on_ticks += 1
        if (
            heater_cmd is not None
            and cooler_cmd is not None
            and heater_cmd.turn_on
            and cooler_cmd.turn_on
        ):
            self.heat_cool_conflicts += 1

        hum_cmd = cmd_by_role.get(ActuatorRole.HUMIDIFIER)
        dehum_cmd = cmd_by_role.get(ActuatorRole.DEHUMIDIFIER)
        if dehum_cmd is not None:
            if dehum_cmd.turn_on:
                self.dehum_on_ticks += 1
            elif dehum_cmd.reason_key == "sensor_implausible_rh_paused":
                self.dehum_paused_implausible_ticks += 1
        if hum_cmd is not None and dehum_cmd is not None and hum_cmd.turn_on and dehum_cmd.turn_on:
            self.hum_dehum_conflicts += 1

    def record_dark_guard_check(
        self,
        res: TickResult,
        *,
        targets: EffectivePhaseTargets,
        light_act: ActuatorStateSnapshot,
        light_faulted_on: bool,
    ) -> None:
        """Count any flowering dark-period light violation by the controller."""
        if not targets.dark_period_light_leak_guard or res.is_lights_on:
            return
        commanded_on = any(
            cmd.role is ActuatorRole.GROW_LIGHT and cmd.turn_on for cmd in res.commands
        )
        # Exclude physically welded/stuck-on light faults from controller-violation count
        # (those are surfaced via safety_event_counts instead).
        if commanded_on or (light_act.is_on and not light_faulted_on):
            self.dark_period_light_violations += 1

    def to_summary(
        self,
        *,
        total_steps: int,
        step_seconds: int,
        counters: PersistentCounters,
    ) -> SimulationSummary:
        """Freeze accumulated counters into a :class:`SimulationSummary`."""
        controlled_hours = max(
            step_seconds / _SECONDS_PER_HOUR,
            (self.evaluated_ticks * step_seconds) / _SECONDS_PER_HOUR,
        )
        max_cycles = max(self.appliance_on_cycles.values(), default=0)
        max_cycles_per_hour = round(max_cycles / controlled_hours, 2) if max_cycles > 0 else 0.0
        return SimulationSummary(
            steps=total_steps,
            simulated_hours=round((total_steps * step_seconds) / _SECONDS_PER_HOUR, 2),
            min_temp_c=round(self.min_temp_c, 2),
            max_temp_c=round(self.max_temp_c, 2),
            min_rh_pct=round(self.min_rh_pct, 2),
            max_rh_pct=round(self.max_rh_pct, 2),
            mean_leaf_vpd_kpa=round(self.vpd_sum / max(1, self.vpd_count), 3),
            final_dli_mol_m2_d=counters.accumulated_dli_mol_m2_d,
            final_stability_score=counters.stability_score_ema,
            simultaneous_heat_and_cool_ticks=self.heat_cool_conflicts,
            simultaneous_hum_and_dehum_ticks=self.hum_dehum_conflicts,
            status_counts=self.status_counts,
            max_exhaust_pct=round(self.max_exhaust_pct, 1),
            cooler_on_ticks=self.cooler_on_ticks,
            cooler_transitions=self.cooler_transitions,
            lung_cool_request_ticks=self.lung_cool_request_ticks,
            lung_ac_transitions=self.lung_ac_transitions,
            min_lung_cool_setpoint_c=self.min_lung_cool_setpoint_c,
            exhaust_min_drop_while_warm_ticks=self.exhaust_min_drop_while_warm_ticks,
            sunrise_heater_ticks=self.sunrise_heater_ticks,
            final_lamp_warmup_rise_c=counters.lamp_warmup_rise_c,
            at_capacity_ticks=self.at_capacity_ticks,
            action_hint_ticks=self.action_hint_ticks,
            final_role_load=counters.role_load,
            evaluated_ticks=self.evaluated_ticks,
            outage_ticks=self.outage_ticks,
            startup_grace_ticks=self.startup_grace_ticks,
            in_target_band_ticks=self.in_target_band_ticks,
            post_outage_ticks=self.post_outage_ticks,
            post_outage_in_band_ticks=self.post_outage_in_band_ticks,
            dark_period_light_violations=self.dark_period_light_violations,
            max_appliance_cycles_per_hour=max_cycles_per_hour,
            appliance_on_cycles=self.appliance_on_cycles,
            safety_event_counts=self.safety_event_counts,
            final_temp_c=round(self.last_temp_c, 2),
            final_rh_pct=round(self.last_rh_pct, 2),
            plausibility_fault_counts=self.plausibility_fault_counts,
            rh_implausible_ticks=self.rh_implausible_ticks,
            dehum_on_ticks=self.dehum_on_ticks,
            dehum_paused_implausible_ticks=self.dehum_paused_implausible_ticks,
            fire_shutdown_ticks=self.fire_shutdown_ticks,
            fire_shutdown_active_load_violations=self.fire_shutdown_active_load_violations,
            exhaust_step_changes=self.exhaust_step_changes,
        )


def _rh_from_ah(temp_c: float, ah_g_m3: float) -> float:
    """Convert absolute humidity (g/m^3) at ``temp_c`` back to clamped RH% in ``[1, 100]``."""
    if not math.isfinite(ah_g_m3) or ah_g_m3 <= 0.0:
        return MIN_VALID_RH_PCT
    es_kpa = saturation_vapor_pressure_kpa(temp_c)
    if not math.isfinite(es_kpa):
        return MIN_VALID_RH_PCT
    if es_kpa <= 0.0:
        # Below ~-237 °C Magnus SVP underflows to 0.0; any positive moisture is fully saturated.
        return MAX_VALID_RH_PCT
    ea_kpa = (ah_g_m3 * (temp_c + _KELVIN_OFFSET_C)) / _WATER_VAPOR_DENSITY_FACTOR
    # Clamp to [1, 100]% to stay in the valid psychrometric domain (avoids log(0) in dew point).
    return min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, (ea_kpa / es_kpa) * 100.0))


def _is_in_sunrise_window(
    local_time: time,
    *,
    lights_on_time: time,
    window_minutes: float,
) -> bool:
    """Return True when ``local_time`` is inside ``[0, window_minutes)`` after ``lights_on_time``."""
    if not math.isfinite(window_minutes) or window_minutes <= 0.0:
        return False
    elapsed_minutes = (
        time_to_minutes(local_time) - time_to_minutes(lights_on_time)
    ) % _MINUTES_PER_DAY
    return elapsed_minutes < window_minutes


def _clamp_sim_temp(temp_c: float) -> float:
    """Clamp simulated air temperature into the valid Magnus psychrometric domain."""
    return min(_MAX_SIM_TEMP_C, max(_MIN_SIM_TEMP_C, temp_c))


def _evaluate_dynamic_lung_ambient(
    config: SimulationConfig,
    elapsed_h: float,
) -> tuple[float, float]:
    """Evaluate ambient Lung-Room ``(temp_c, rh_pct)`` at ``elapsed_h``."""
    profile = config.lung_room_profile
    if profile is None:
        return config.lung_temp_c, config.lung_rh_pct
    phase_rad = 2.0 * math.pi * ((elapsed_h - profile.peak_hour) / 24.0)
    cos_val = math.cos(phase_rad)
    temp_c = config.lung_temp_c + profile.diurnal_temp_amplitude_c * cos_val
    # Real diurnal humidity varies inversely with temperature unless overridden by an event.
    rh_pct = config.lung_rh_pct - profile.diurnal_rh_amplitude_pct * cos_val
    for ev in profile.events:
        if ev.start_hour <= elapsed_h < ev.end_hour:
            temp_c += ev.temp_delta_c
            rh_pct += ev.rh_delta_pct
    return (
        min(_MAX_LUNG_TEMP_C, max(_MIN_LUNG_TEMP_C, temp_c)),
        min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, rh_pct)),
    )


def _integrate_lung_ah(
    cur_lung_ah: float,
    *,
    baseline_lung_ah: float,
    dt_min: float,
) -> float:
    """Advance lung-room absolute humidity smoothly toward ``baseline_lung_ah``."""
    safe_dt = _clamp_euler_dt_min(dt_min)
    if safe_dt == 0.0:
        return cur_lung_ah
    drift_fraction = min(1.0, _LUNG_DRIFT_RATE_PER_MIN * safe_dt)
    return max(
        _MIN_TENT_AH_G_M3,
        cur_lung_ah + (baseline_lung_ah - cur_lung_ah) * drift_fraction,
    )


def _integrate_lung_temp(
    cur_lung_temp: float,
    *,
    baseline_lung_temp: float,
    dt_min: float,
    ac_state: ActuatorStateSnapshot | None = None,
) -> float:
    """Advance lung-room temperature by one stability-clamped Euler step.

    Relaxes passively toward ``baseline_lung_temp`` when AC is absent or idle, and applies
    setpoint-clamped active cooling while AC is running above its target setpoint.
    """
    safe_dt = _clamp_euler_dt_min(dt_min)
    if safe_dt == 0.0:
        return _clamp_sim_temp(cur_lung_temp)
    drift_fraction = min(1.0, _LUNG_DRIFT_RATE_PER_MIN * safe_dt)
    passive_temp = cur_lung_temp + (baseline_lung_temp - cur_lung_temp) * drift_fraction
    if ac_state is None or not ac_state.is_on:
        return _clamp_sim_temp(passive_temp)
    setpoint = ac_state.level_pct
    if setpoint is not None:
        if not math.isfinite(setpoint) or cur_lung_temp <= setpoint:
            return _clamp_sim_temp(passive_temp)
        cooled_temp = passive_temp + _LUNG_AC_COOLING_C_PER_MIN * safe_dt
        # Prevent coarse Euler steps from overshooting below the AC thermostat setpoint,
        # while still honoring passive drift if ambient is colder than the setpoint.
        return _clamp_sim_temp(max(min(passive_temp, setpoint), cooled_temp))
    return _clamp_sim_temp(passive_temp + _LUNG_AC_COOLING_C_PER_MIN * safe_dt)


def _step_lung_room_ac(
    demand: LungRoomDemand,
    room_targets: SharedLungRoomTargets,
    room_ac_state: ActuatorStateSnapshot,
    *,
    now: datetime,
    cfg: ControllerConfig,
    cur_lung_temp: float,
    baseline_lung_temp: float,
    dt_min: float,
) -> tuple[ActuatorStateSnapshot, float, bool, LungRoomArbitrationResult]:
    """Arbitrate and integrate one coupled Lung-Room AC tick for closed-loop simulation."""
    cooler_id = room_targets.cooler_id
    actuator_states: dict[str, ActuatorStateSnapshot] = (
        {cooler_id: room_ac_state} if cooler_id else {}
    )
    arb = arbitrate_lung_room(
        (demand,),
        room_targets,
        actuator_states=actuator_states,
        now_utc=now,
        min_cycle_on_seconds=cfg.min_cycle_on_seconds,
        min_cycle_off_seconds=cfg.min_cycle_off_seconds,
    )
    if not cooler_id:
        next_lung_temp = _integrate_lung_temp(
            cur_lung_temp,
            baseline_lung_temp=baseline_lung_temp,
            dt_min=dt_min,
        )
        return room_ac_state, next_lung_temp, False, arb
    ac_cmd = next((c for c in arb.commands if c.actuator_id == cooler_id), None)
    transitioned = False
    next_state = room_ac_state
    if ac_cmd is not None:
        transitioned = ac_cmd.turn_on != room_ac_state.is_on
        next_state = ActuatorStateSnapshot(
            cooler_id,
            ActuatorRole.COOLER,
            ac_cmd.turn_on,
            ac_cmd.level_pct,
            last_changed_at=now if transitioned else room_ac_state.last_changed_at,
        )
    next_lung_temp = _integrate_lung_temp(
        cur_lung_temp,
        baseline_lung_temp=baseline_lung_temp,
        dt_min=dt_min,
        ac_state=next_state,
    )
    return next_state, next_lung_temp, transitioned, arb


def _active_faults_by_id(
    faults: Sequence[ActuatorFault],
    elapsed_h: float,
) -> dict[str, ActuatorFault]:
    """Return active actuator faults at ``elapsed_h`` keyed by ``actuator_id``."""
    active: dict[str, ActuatorFault] = {}
    for fault in faults:
        if fault.start_hour <= elapsed_h and (fault.end_hour is None or elapsed_h < fault.end_hour):
            active[fault.actuator_id] = fault
    return active


def _apply_fault_overrides(
    act_state: dict[str, ActuatorStateSnapshot],
    active_faults: Mapping[str, ActuatorFault],
    *,
    now: datetime,
) -> None:
    """Force simulated actuator hardware state for any currently active fault."""
    for aid, fault in active_faults.items():
        prev = act_state.get(aid)
        if prev is None:
            continue
        if fault.kind == "stuck_on":
            if fault.stuck_level_pct is not None:
                level_pct: float | None = fault.stuck_level_pct
            elif prev.role in _VARIABLE_SIM_ROLES:
                level_pct = 100.0
            else:
                level_pct = None
            power_w = (
                _GROW_LIGHT_NOMINAL_POWER_W * ((level_pct or 100.0) / 100.0)
                if prev.role is ActuatorRole.GROW_LIGHT
                else None
            )
            act_state[aid] = ActuatorStateSnapshot(
                actuator_id=aid,
                role=prev.role,
                is_on=True,
                level_pct=level_pct,
                power_w=power_w,
                last_changed_at=prev.last_changed_at if prev.is_on else now,
                manual_hold_until=prev.manual_hold_until,
            )
        elif fault.kind == "stuck_off":
            act_state[aid] = ActuatorStateSnapshot(
                actuator_id=aid,
                role=prev.role,
                is_on=False,
                level_pct=0.0 if prev.role in _VARIABLE_SIM_ROLES else None,
                power_w=None,
                last_changed_at=now if prev.is_on else prev.last_changed_at,
                manual_hold_until=prev.manual_hold_until,
            )
        else:
            # Mirror HardwareAdapter._read_hardware_state on unavailable HA entities.
            act_state[aid] = ActuatorStateSnapshot(
                actuator_id=aid,
                role=prev.role,
                is_on=False,
                level_pct=None,
                power_w=None,
                last_changed_at=None,
                manual_hold_until=prev.manual_hold_until,
            )


def _quantize_exhaust_level_pct(
    prev_level_pct: float | None,
    cmd: ActuatorCommand,
    *,
    step_pct: float | None,
) -> float | None:
    """Quantize an exhaust level to discrete steps using the adapter's Schmitt hysteresis."""
    if step_pct is None or cmd.level_pct is None:
        return cmd.level_pct
    if not cmd.turn_on or cmd.level_pct <= 0.0:
        return 0.0
    clamped_pct = min(100.0, max(1.0, cmd.level_pct))
    is_emergency = cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    if (
        5.0 <= step_pct <= 50.0
        and not is_emergency
        and prev_level_pct is not None
        and prev_level_pct > 0.0
        and 1.5 < clamped_pct < 99.5
    ):
        hyst_steps = 0.5 + min(0.20, 3.0 / step_pct)
        if abs(clamped_pct - prev_level_pct) <= step_pct * hyst_steps + 1e-9:
            return prev_level_pct
    steps = max(1, round(clamped_pct / step_pct))
    return round(min(100.0, steps * step_pct), 2)


def _apply_sim_commands(
    act_state: dict[str, ActuatorStateSnapshot],
    commands: Sequence[ActuatorCommand],
    *,
    now: datetime,
    blocked_actuator_ids: frozenset[str] = frozenset(),
    on_cycles: dict[str, int] | None = None,
    exhaust_step_pct: float | None = None,
) -> int:
    """Apply tick commands to simulated actuator states; return cooler transition count."""
    cooler_toggles = 0
    for cmd in commands:
        if cmd.actuator_id in blocked_actuator_ids:
            continue
        prev = act_state[cmd.actuator_id]
        # Mirror adapters/base.py: P2/P3 commands are skipped while a manual hold is active.
        if (
            prev.manual_hold_until is not None
            and prev.manual_hold_until > now
            and not cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        ):
            continue
        applied_level_pct = (
            _quantize_exhaust_level_pct(prev.level_pct, cmd, step_pct=exhaust_step_pct)
            if cmd.role is ActuatorRole.EXHAUST_FAN
            else cmd.level_pct
        )
        changed_at = now if prev.is_on != cmd.turn_on else (prev.last_changed_at or now)
        if cmd.role is ActuatorRole.COOLER and prev.is_on != cmd.turn_on:
            cooler_toggles += 1
        if on_cycles is not None and cmd.role in _APPLIANCE_CYCLE_ROLES:
            if not prev.is_on and cmd.turn_on:
                on_cycles[cmd.actuator_id] = on_cycles.get(cmd.actuator_id, 0) + 1
        level_pct = 100.0 if applied_level_pct is None else applied_level_pct
        power_w = (
            _GROW_LIGHT_NOMINAL_POWER_W * (level_pct / 100.0)
            if (cmd.role is ActuatorRole.GROW_LIGHT and cmd.turn_on)
            else None
        )
        act_state[cmd.actuator_id] = ActuatorStateSnapshot(
            actuator_id=cmd.actuator_id,
            role=cmd.role,
            is_on=cmd.turn_on,
            level_pct=applied_level_pct,
            power_w=power_w,
            last_changed_at=changed_at,
            manual_hold_until=prev.manual_hold_until,
        )
    return cooler_toggles


def _step_tent_physics(
    tent_temp_c: float,
    tent_ah_g_m3: float,
    *,
    lung_temp_c: float,
    lung_ah_g_m3: float,
    act_state: Mapping[str, ActuatorStateSnapshot],
    led_heat_c_min: float,
    dt_min: float,
    exhaust_capacity_scale: float = 1.0,
    dehum_capacity_scale: float = 1.0,
) -> tuple[float, float]:
    """Advance lumped tent temperature and absolute humidity by one clamped Euler step."""
    safe_dt = _clamp_euler_dt_min(dt_min)
    light_act = act_state["light.led"]
    exh_act = act_state["fan.exhaust"]
    light_pct = (light_act.level_pct or 0.0) if light_act.is_on else 0.0
    exh_pct = (exh_act.level_pct or 0.0) if exh_act.is_on else 0.0

    air_exchange_rate = _BASE_AIR_EXCHANGE_PER_MIN + (
        _MAX_EXHAUST_EXCHANGE_PER_MIN * exhaust_capacity_scale * (exh_pct / 100.0)
    )
    mix_fraction = min(1.0, air_exchange_rate * safe_dt)

    led_heat_c_min_eff = led_heat_c_min * (light_pct / 100.0)
    heater_c_min = _HEATER_RATE_C_MIN if act_state["heater.tent"].is_on else 0.0
    cooler_act = act_state.get("cooler.tent")
    cooler_on = cooler_act is not None and cooler_act.is_on
    cooler_c_min = _COOLER_RATE_C_MIN if cooler_on else 0.0
    dehum_heat_c_min = _DEHUM_HEAT_C_MIN if act_state["dehum.tent"].is_on else 0.0
    hum_cool_c_min = _HUM_COOL_C_MIN if act_state["hum.tent"].is_on else 0.0

    raw_temp = (
        tent_temp_c
        + (lung_temp_c - tent_temp_c) * mix_fraction
        + (led_heat_c_min_eff + heater_c_min + cooler_c_min + dehum_heat_c_min + hum_cool_c_min)
        * safe_dt
    )
    next_temp = _clamp_sim_temp(raw_temp)

    transpiration_g_m3_min = (
        _LIGHT_TRANSPIRATION_G_M3_MIN if light_pct > 0.0 else _DARK_TRANSPIRATION_G_M3_MIN
    )
    hum_add = _HUM_ADD_G_M3_MIN if act_state["hum.tent"].is_on else 0.0
    dehum_remove = (
        _DEHUM_REMOVE_G_M3_MIN * dehum_capacity_scale if act_state["dehum.tent"].is_on else 0.0
    )
    # Active cooling coils condense moisture from tent air alongside sensible cooling.
    cooler_dehum_remove = _COOLER_DEHUM_G_M3_MIN if cooler_on else 0.0
    # Floor at 2.0 g/m^3 so aggressive dehumidification or coarse steps cannot go <= 0.
    next_ah = max(
        _MIN_TENT_AH_G_M3,
        tent_ah_g_m3
        + (lung_ah_g_m3 - tent_ah_g_m3) * mix_fraction
        + (transpiration_g_m3_min + hum_add + dehum_remove + cooler_dehum_remove) * safe_dt,
    )
    return next_temp, next_ah


def _resolve_simulation_targets(
    config: SimulationConfig,
    *,
    phase: GrowthPhase | None = None,
) -> EffectivePhaseTargets:
    """Resolve effective phase targets for autopilot/standby or manual target mode."""
    active_phase = config.phase if phase is None else phase
    base_targets = resolve_effective_targets(
        active_phase,
        genetics=config.genetics,
        propagation_dome_used=config.propagation_dome_used,
    )
    if config.operating_mode is OperatingMode.MANUAL:
        return resolve_manual_targets(
            base_targets,
            target_mode=config.manual_target_mode,
            target_temp_c=config.manual_target_temp_c,
            target_rh_pct=config.manual_target_rh_pct,
            target_vpd_kpa=config.manual_target_vpd_kpa,
            night_temp_drop_c=config.manual_night_temp_drop_c,
            propagation_dome_used=config.propagation_dome_used,
        )
    return base_targets


def _build_initial_actuators(
    config: SimulationConfig,
    *,
    hold_until: datetime | None,
) -> dict[str, ActuatorStateSnapshot]:
    """Create deterministic initial actuator snapshots for the simulated growbox."""
    initial_exhaust_pct = (
        config.exhaust_hold_pct
        if config.exhaust_hold_pct is not None
        else (config.min_exhaust_pct if config.min_exhaust_pct is not None else 25.0)
    )
    act_state: dict[str, ActuatorStateSnapshot] = {
        "light.led": ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
        "fan.exhaust": ActuatorStateSnapshot(
            "fan.exhaust",
            ActuatorRole.EXHAUST_FAN,
            initial_exhaust_pct > 0.0,
            initial_exhaust_pct,
            manual_hold_until=hold_until,
        ),
        "fan.circ": ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        "hum.tent": ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        "dehum.tent": ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        "heater.tent": ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    }
    if config.include_tent_cooler:
        act_state["cooler.tent"] = ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False)
    return act_state


def _active_door_window(
    windows: Sequence[DoorOpenWindow],
    elapsed_h: float,
) -> DoorOpenWindow | None:
    """Return the active tent door-open window at ``elapsed_h``, if any."""
    for window in windows:
        if window.start_hour <= elapsed_h < window.end_hour:
            return window
    return None


def _resolve_sim_fire_inputs(
    windows: Sequence[FireAlarmWindow],
    *,
    elapsed_h: float,
    prev_latch: FireShutdownLatch | None,
    acked_windows: set[int],
) -> tuple[bool, tuple[str, ...], bool, tuple[str, ...], FireShutdownLatch | None]:
    """Evaluate active fire alarm windows and manual post-clear acknowledgement timing."""
    grow_ids: list[str] = []
    lung_ids: list[str] = []
    for window in windows:
        if window.start_hour <= elapsed_h < window.end_hour:
            if window.zone == "growbox":
                grow_ids.append(window.entity_id)
            else:
                lung_ids.append(window.entity_id)

    any_live = bool(grow_ids or lung_ids)
    latch = prev_latch
    if latch is not None and latch.active and not any_live:
        for idx, window in enumerate(windows):
            if (
                idx not in acked_windows
                and window.ack_hour is not None
                and elapsed_h >= window.ack_hour
            ):
                acked_windows.add(idx)
                latch = None
                break
    return bool(grow_ids), tuple(grow_ids), bool(lung_ids), tuple(lung_ids), latch


def _sim_climate_activity(act_state: Mapping[str, ActuatorStateSnapshot]) -> tuple[bool, bool]:
    """Return ``(dehumidification_active, climate_activity_active)`` from simulated actuators."""
    dehum_active = False
    climate_active = False
    for act in act_state.values():
        if not act.is_on:
            continue
        if act.role in (ActuatorRole.DEHUMIDIFIER, ActuatorRole.COOLER):
            dehum_active = True
            climate_active = True
        elif act.role in (ActuatorRole.HEATER, ActuatorRole.HUMIDIFIER):
            climate_active = True
        elif act.role is ActuatorRole.GROW_LIGHT:
            if act.level_pct is None or act.level_pct > 0.0:
                climate_active = True
        elif act.role is ActuatorRole.EXHAUST_FAN:
            if act.level_pct is None or act.level_pct >= DEFAULT_SATURATED_RH_MIN_EXHAUST_PCT:
                dehum_active = True
                climate_active = True
    return dehum_active, climate_active


def _build_sim_probe_sample(
    sensor_id: str,
    *,
    metric: Literal["temp", "rh"],
    base_value: float | None,
    placement: SensorPlacement,
    sensor_faults: Sequence[SensorFault],
    elapsed_h: float,
    flatline_latched: dict[int, float],
    fired_single_ticks: set[int],
) -> SensorSample:
    """Build one simulated ``SensorSample`` with optional plausibility fault injection."""
    if base_value is None:
        return SensorSample(
            sensor_id=sensor_id, value=None, placement=placement, is_available=False
        )

    raw_val = base_value
    cal_offset: float | None = None
    for idx, fault in enumerate(sensor_faults):
        if fault.sensor_id != sensor_id or fault.metric != metric:
            continue
        if fault.single_tick:
            if elapsed_h < fault.start_hour or idx in fired_single_ticks:
                continue
            fired_single_ticks.add(idx)
        else:
            if not (
                fault.start_hour <= elapsed_h
                and (fault.end_hour is None or elapsed_h < fault.end_hour)
            ):
                continue
        if fault.kind == "saturated_rh":
            target_val = fault.stuck_value if fault.stuck_value is not None else 100.0
            if fault.ramp_minutes > 0.0:
                elapsed_min = (elapsed_h - fault.start_hour) * _SECONDS_PER_MINUTE
                if elapsed_min < fault.ramp_minutes:
                    frac = max(0.0, min(1.0, elapsed_min / fault.ramp_minutes))
                    raw_val = base_value + (target_val - base_value) * frac
                else:
                    raw_val = target_val
            else:
                raw_val = target_val
        elif fault.kind == "flatline":
            if idx not in flatline_latched:
                flatline_latched[idx] = (
                    fault.stuck_value if fault.stuck_value is not None else base_value
                )
            raw_val = flatline_latched[idx]
        else:
            delta = (
                fault.jump_delta
                if fault.jump_delta is not None
                else (8.0 if metric == "temp" else 35.0)
            )
            raw_val = base_value + delta
        if fault.calibration_offset is not None:
            cal_offset = fault.calibration_offset
        break

    if metric == "temp":
        raw_val = min(MAX_VALID_TEMP_C, max(MIN_VALID_TEMP_C, round(raw_val, 2)))
        calibrated = (
            min(MAX_VALID_TEMP_C, max(MIN_VALID_TEMP_C, round(raw_val + cal_offset, 2)))
            if cal_offset is not None
            else raw_val
        )
    else:
        raw_val = min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, round(raw_val, 2)))
        calibrated = (
            min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, round(raw_val + cal_offset, 2)))
            if cal_offset is not None
            else raw_val
        )
    return SensorSample(
        sensor_id=sensor_id,
        value=calibrated,
        placement=placement,
        is_available=True,
        raw_value=raw_val,
        calibration_offset=cal_offset,
    )


def _active_ha_outage(
    windows: Sequence[HaOutageWindow],
    elapsed_h: float,
) -> HaOutageWindow | None:
    """Return the active HA outage window at ``elapsed_h``, if any."""
    for window in windows:
        if window.start_hour <= elapsed_h < window.end_hour:
            return window
    return None


def _in_post_outage_startup_grace(
    windows: Sequence[HaOutageWindow],
    elapsed_h: float,
) -> bool:
    """Return True when ``elapsed_h`` falls inside a post-restart startup grace window."""
    for window in windows:
        grace_h = window.startup_grace_seconds / _SECONDS_PER_HOUR
        if grace_h > 0.0 and window.end_hour <= elapsed_h < (window.end_hour + grace_h):
            return True
    return False


def _apply_due_phase_transitions(
    config: SimulationConfig,
    *,
    elapsed_h: float,
    next_idx: int,
    now: datetime,
    targets: EffectivePhaseTargets,
    cfg: ControllerConfig,
    counters: PersistentCounters,
) -> tuple[int, EffectivePhaseTargets, ControllerConfig, PersistentCounters]:
    """Apply any due mid-run phase transitions and return updated simulation control state."""
    transitions = config.phase_transitions
    while next_idx < len(transitions) and elapsed_h >= transitions[next_idx].at_hour:
        trans = transitions[next_idx]
        targets = _resolve_simulation_targets(config, phase=trans.phase)
        if trans.lights_on_time is not None:
            cfg = replace(cfg, lights_on_time=trans.lights_on_time)
        counters = replace(counters, phase_started_at=now)
        next_idx += 1
    return next_idx, targets, cfg, counters


def _advance_lung_environment(
    config: SimulationConfig,
    *,
    res: TickResult | None,
    snap: TickSnapshot | None,
    room_targets: SharedLungRoomTargets | None,
    room_ac_state: ActuatorStateSnapshot | None,
    now: datetime,
    cfg: ControllerConfig,
    cur_lung_temp: float,
    cur_lung_ah: float,
    baseline_lung_temp: float,
    baseline_lung_rh: float,
    dt_min: float,
    metrics: _TickMetrics,
) -> tuple[TickResult | None, ActuatorStateSnapshot | None, float, float]:
    """Update coupled Lung-Room AC arbitration and ambient temperature/humidity integration."""
    if (
        res is not None
        and snap is not None
        and room_targets is not None
        and room_ac_state is not None
        and res.lung_room_demand is not None
    ):
        prev_ac_on = room_ac_state.is_on
        room_ac_state, next_lung_temp, ac_toggled, arb = _step_lung_room_ac(
            res.lung_room_demand,
            room_targets,
            room_ac_state,
            now=now,
            cfg=cfg,
            cur_lung_temp=cur_lung_temp,
            baseline_lung_temp=baseline_lung_temp,
            dt_min=dt_min,
        )
        metrics.lung_ac_transitions += int(ac_toggled)
        if not prev_ac_on and room_ac_state.is_on:
            cid = room_ac_state.actuator_id
            metrics.appliance_on_cycles[cid] = metrics.appliance_on_cycles.get(cid, 0) + 1
        res = reconcile_lung_room_assist(
            res,
            snapshot=snap,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb),
        )
    else:
        # Continue relaxing lung-room temperature toward ambient or the active AC setpoint
        # when demand is absent or HA is offline rather than freezing cur_lung_temp indefinitely.
        next_lung_temp = _integrate_lung_temp(
            cur_lung_temp,
            baseline_lung_temp=baseline_lung_temp,
            dt_min=dt_min,
            ac_state=room_ac_state,
        )

    if config.lung_room_profile is None:
        next_lung_ah = cur_lung_ah
    else:
        baseline_lung_ah = absolute_humidity_g_m3(baseline_lung_temp, baseline_lung_rh)
        next_lung_ah = _integrate_lung_ah(
            cur_lung_ah,
            baseline_lung_ah=baseline_lung_ah,
            dt_min=dt_min,
        )
    return res, room_ac_state, next_lung_temp, next_lung_ah


def run_simulation_config(config: SimulationConfig) -> SimulationSummary:
    """Simulate coupled tent thermodynamics driven by ``evaluate_tick`` for ``config``."""
    targets = _resolve_simulation_targets(config)
    cfg = ControllerConfig(
        lights_on_time=config.lights_on_time,
        min_cycle_on_seconds=120.0,
        nominal_ppfd_umol=DEFAULT_NOMINAL_PPFD_UMOL,
    )
    if config.min_exhaust_pct is not None:
        cfg = replace(cfg, min_exhaust_pct=config.min_exhaust_pct)
    if config.max_exhaust_pct is not None:
        cfg = replace(cfg, max_exhaust_pct=config.max_exhaust_pct)

    now = datetime.combine(_SIM_START_DATE, config.lights_on_time, tzinfo=UTC)
    tent_temp = _INITIAL_TENT_TEMP_C
    tent_ah = absolute_humidity_g_m3(tent_temp, _INITIAL_TENT_RH_PCT)
    init_lung_temp, init_lung_rh = _evaluate_dynamic_lung_ambient(config, 0.0)
    cur_lung_temp = init_lung_temp
    lung_ah = absolute_humidity_g_m3(cur_lung_temp, init_lung_rh)

    total_steps = _compute_total_steps(config.hours, config.step_seconds)
    dt_min = config.step_seconds / _SECONDS_PER_MINUTE
    hold_until = (
        now + timedelta(seconds=(total_steps + 1) * config.step_seconds)
        if config.exhaust_hold_pct is not None
        else None
    )
    last_outage_end_h = max((w.end_hour for w in config.ha_outage_windows), default=None)

    room_targets: SharedLungRoomTargets | None = None
    room_ac_state: ActuatorStateSnapshot | None = None
    if config.include_lung_room_ac:
        room_targets = SharedLungRoomTargets(cooler_id=config.lung_room_cooler_id)
        room_ac_state = ActuatorStateSnapshot(
            config.lung_room_cooler_id,
            ActuatorRole.COOLER,
            False,
            None,
            last_changed_at=now - timedelta(minutes=10),
        )

    act_state = _build_initial_actuators(config, hold_until=hold_until)
    counters = PersistentCounters(run_started_at=now, phase_started_at=now)
    metrics = _TickMetrics()
    next_transition_idx = 0
    use_plausibility = bool(
        config.sensor_faults
        or config.extra_rh_probes
        or config.door_open_windows
        or config.propagation_dome_used
        or config.phase is GrowthPhase.PROPAGATION
        or config.force_tent_rh_pct is not None
    )
    plausibility_state = SensorPlausibilityState()
    flatline_latched: dict[int, float] = {}
    fired_single_ticks: set[int] = set()
    fire_shutdown_latch: FireShutdownLatch | None = None
    acked_fire_windows: set[int] = set()

    for step_idx in range(total_steps):
        tent_rh = _rh_from_ah(tent_temp, tent_ah)
        metrics.record_environment(tent_temp, tent_rh)
        elapsed_h = (step_idx * config.step_seconds) / _SECONDS_PER_HOUR

        next_transition_idx, targets, cfg, counters = _apply_due_phase_transitions(
            config,
            elapsed_h=elapsed_h,
            next_idx=next_transition_idx,
            now=now,
            targets=targets,
            cfg=cfg,
            counters=counters,
        )
        baseline_lung_temp, baseline_lung_rh = _evaluate_dynamic_lung_ambient(config, elapsed_h)
        active_faults = _active_faults_by_id(config.actuator_faults, elapsed_h)
        _apply_fault_overrides(act_state, active_faults, now=now)

        if _active_ha_outage(config.ha_outage_windows, elapsed_h) is not None:
            # HA is offline: freeze actuator commands & persisted counters while physics evolves.
            metrics.outage_ticks += 1
            _, room_ac_state, next_lung_temp, next_lung_ah = _advance_lung_environment(
                config,
                res=None,
                snap=None,
                room_targets=room_targets,
                room_ac_state=room_ac_state,
                now=now,
                cfg=cfg,
                cur_lung_temp=cur_lung_temp,
                cur_lung_ah=lung_ah,
                baseline_lung_temp=baseline_lung_temp,
                baseline_lung_rh=baseline_lung_rh,
                dt_min=dt_min,
                metrics=metrics,
            )
        else:
            temp_outage = (
                config.temp_sensor_outage_hours is not None
                and config.temp_sensor_outage_hours[0]
                <= elapsed_h
                < config.temp_sensor_outage_hours[1]
            )
            observed_tent_temp = None if temp_outage else round(tent_temp, 2)
            cur_lung_rh = _rh_from_ah(cur_lung_temp, lung_ah)
            observed_lung_rh = round(cur_lung_rh, 2) if config.lung_rh_available else None

            rh_sensor_implausible = False
            if use_plausibility:
                door_win = _active_door_window(config.door_open_windows, elapsed_h)
                door_open = door_win is not None
                effective_rh = (
                    config.force_tent_rh_pct if config.force_tent_rh_pct is not None else tent_rh
                )
                probe_temp = (
                    None
                    if observed_tent_temp is None
                    else (
                        observed_tent_temp + door_win.temp_delta_c
                        if door_win is not None
                        else observed_tent_temp
                    )
                )
                probe_rh = (
                    effective_rh + door_win.rh_delta_pct if door_win is not None else effective_rh
                )
                temp_samples = (
                    _build_sim_probe_sample(
                        _PRIMARY_TEMP_SENSOR_ID,
                        metric="temp",
                        base_value=probe_temp,
                        placement=SensorPlacement.CANOPY,
                        sensor_faults=config.sensor_faults,
                        elapsed_h=elapsed_h,
                        flatline_latched=flatline_latched,
                        fired_single_ticks=fired_single_ticks,
                    ),
                )
                rh_probe_ids = (_PRIMARY_RH_SENSOR_ID, *config.extra_rh_probes)
                rh_samples = tuple(
                    _build_sim_probe_sample(
                        sid,
                        metric="rh",
                        base_value=probe_rh,
                        placement=SensorPlacement.CANOPY if idx == 0 else SensorPlacement.LOWER,
                        sensor_faults=config.sensor_faults,
                        elapsed_h=elapsed_h,
                        flatline_latched=flatline_latched,
                        fired_single_ticks=fired_single_ticks,
                    )
                    for idx, sid in enumerate(rh_probe_ids)
                )
                dehum_active, climate_active = _sim_climate_activity(act_state)
                plaus_eval = evaluate_sensor_plausibility(
                    plausibility_state,
                    PlausibilityInputs(
                        temperature_samples=temp_samples,
                        humidity_samples=rh_samples,
                        now_utc=now,
                        zone=ZoneKind.GROWBOX,
                        phase=targets.phase,
                        propagation_dome_used=config.propagation_dome_used,
                        operating_mode=config.operating_mode,
                        is_lights_on=act_state["light.led"].is_on,
                        contact_open=door_open,
                        dehumidification_active=dehum_active,
                        climate_activity_active=climate_active,
                    ),
                )
                plausibility_state = plaus_eval.state
                for pf in plaus_eval.faults:
                    metrics.plausibility_fault_counts[pf.kind] = (
                        metrics.plausibility_fault_counts.get(pf.kind, 0) + 1
                    )
                rh_sensor_implausible = plaus_eval.all_control_rh_implausible
                if rh_sensor_implausible:
                    metrics.rh_implausible_ticks += 1
                growbox_env, _, _ = fuse_zone_environment(
                    ZoneFusionInputs(
                        zone=ZoneKind.GROWBOX,
                        temperature_samples=plaus_eval.temperature_samples,
                        humidity_samples=plaus_eval.humidity_samples,
                        contact_open=door_open,
                        contact_configured=bool(config.door_open_windows),
                    )
                )
                observed_tent_temp = growbox_env.temperature_c
            else:
                growbox_env = ZoneEnvironment(
                    ZoneKind.GROWBOX, observed_tent_temp, round(tent_rh, 2)
                )

            if config.lower_rh_offset_pct != 0.0 and growbox_env.relative_humidity_pct is not None:
                lower_rh = min(
                    MAX_VALID_RH_PCT,
                    max(
                        MIN_VALID_RH_PCT,
                        round(growbox_env.relative_humidity_pct + config.lower_rh_offset_pct, 2),
                    ),
                )
                mold_rh = max(growbox_env.relative_humidity_pct, lower_rh)
                growbox_env = replace(growbox_env, mold_relative_humidity_pct=mold_rh)

            (
                grow_fire_on,
                grow_fire_ids,
                lung_fire_on,
                lung_fire_ids,
                fire_shutdown_latch,
            ) = _resolve_sim_fire_inputs(
                config.fire_alarm_windows,
                elapsed_h=elapsed_h,
                prev_latch=fire_shutdown_latch,
                acked_windows=acked_fire_windows,
            )
            if config.fire_alarm_windows:
                growbox_env = replace(
                    growbox_env,
                    fire_alarm_active=grow_fire_on,
                    fire_alarm_entity_ids=grow_fire_ids,
                    fire_detectors_configured=any(
                        w.zone == "growbox" for w in config.fire_alarm_windows
                    ),
                )

            snap = TickSnapshot(
                now_utc=now,
                local_time=now.time(),
                local_dt=now,
                operating_mode=config.operating_mode,
                targets=targets,
                growbox=growbox_env,
                lung_room=ZoneEnvironment(
                    ZoneKind.LUNG_ROOM,
                    round(cur_lung_temp, 2),
                    observed_lung_rh,
                    fire_alarm_active=lung_fire_on,
                    fire_alarm_entity_ids=lung_fire_ids,
                    fire_detectors_configured=any(
                        w.zone == "lung_room" for w in config.fire_alarm_windows
                    ),
                ),
                actuators=tuple(act_state.values()),
                counters=counters,
                config=cfg,
                fire_shutdown_latch=fire_shutdown_latch,
            )
            res = (
                evaluate_tick(snap, rh_sensor_implausible=True)
                if rh_sensor_implausible
                else evaluate_tick(snap)
            )
            fire_shutdown_latch = res.fire_shutdown_latch
            reconciled_res, room_ac_state, next_lung_temp, next_lung_ah = _advance_lung_environment(
                config,
                res=res,
                snap=snap,
                room_targets=room_targets,
                room_ac_state=room_ac_state,
                now=now,
                cfg=cfg,
                cur_lung_temp=cur_lung_temp,
                cur_lung_ah=lung_ah,
                baseline_lung_temp=baseline_lung_temp,
                baseline_lung_rh=baseline_lung_rh,
                dt_min=dt_min,
                metrics=metrics,
            )
            assert reconciled_res is not None
            res = reconciled_res
            counters = res.counters
            sunrise_window_min = (
                max(0.0, cfg.sunrise_ramp_minutes) + DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES
            )
            metrics.record_tick(
                res,
                targets=targets,
                cfg=cfg,
                observed_tent_temp=observed_tent_temp,
                cur_lung_temp=cur_lung_temp,
                local_time=now.time(),
                sunrise_window_min=sunrise_window_min,
                in_startup_grace=_in_post_outage_startup_grace(config.ha_outage_windows, elapsed_h),
                is_post_outage=(last_outage_end_h is not None and elapsed_h >= last_outage_end_h),
            )
            prev_exh_state = (act_state["fan.exhaust"].is_on, act_state["fan.exhaust"].level_pct)
            metrics.cooler_transitions += _apply_sim_commands(
                act_state,
                res.commands,
                now=now,
                blocked_actuator_ids=frozenset(active_faults),
                on_cycles=metrics.appliance_on_cycles,
                exhaust_step_pct=config.exhaust_step_pct,
            )
            next_exh_state = (act_state["fan.exhaust"].is_on, act_state["fan.exhaust"].level_pct)
            if next_exh_state != prev_exh_state:
                metrics.exhaust_step_changes += 1
            metrics.fire_shutdown_active_load_violations += int(
                res.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
                and room_ac_state is not None
                and room_ac_state.is_on
            )
            light_fault = active_faults.get("light.led")
            metrics.record_dark_guard_check(
                res,
                targets=targets,
                light_act=act_state["light.led"],
                light_faulted_on=light_fault is not None and light_fault.kind == "stuck_on",
            )

        tent_temp, tent_ah = _step_tent_physics(
            tent_temp,
            tent_ah,
            lung_temp_c=cur_lung_temp,
            lung_ah_g_m3=lung_ah,
            act_state=act_state,
            led_heat_c_min=config.led_heat_c_min,
            dt_min=dt_min,
            exhaust_capacity_scale=config.exhaust_capacity_scale,
            dehum_capacity_scale=config.dehum_capacity_scale,
        )
        cur_lung_temp = next_lung_temp
        lung_ah = next_lung_ah
        now += timedelta(seconds=config.step_seconds)

    return metrics.to_summary(
        total_steps=total_steps,
        step_seconds=config.step_seconds,
        counters=counters,
    )


def run_simulation(
    *,
    phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    manual_target_mode: ManualTargetMode = ManualTargetMode.TEMP_VPD,
    manual_target_temp_c: float = 24.0,
    manual_target_rh_pct: float = 55.0,
    manual_target_vpd_kpa: float = 1.1,
    manual_night_temp_drop_c: float = 0.0,
    hours: int = _DEFAULT_HOURS,
    step_seconds: int = _DEFAULT_STEP_SECONDS,
    lung_temp_c: float = 20.5,
    lung_rh_pct: float = 46.0,
    temp_sensor_outage_hours: tuple[float, float] | None = None,
    lung_rh_available: bool = True,
    exhaust_hold_pct: float | None = None,
    include_tent_cooler: bool = True,
    include_lung_room_ac: bool = False,
    led_heat_c_min: float = 0.42,
    lights_on_time: time = _DEFAULT_LIGHTS_ON_TIME,
    lung_room_cooler_id: str = _DEFAULT_LUNG_ROOM_COOLER_ID,
    phase_transitions: tuple[PhaseTransition, ...] = (),
    lung_room_profile: LungRoomProfile | None = None,
    actuator_faults: tuple[ActuatorFault, ...] = (),
    ha_outage_windows: tuple[HaOutageWindow, ...] = (),
    exhaust_capacity_scale: float = 1.0,
    dehum_capacity_scale: float = 1.0,
) -> SimulationSummary:
    """Simulate coupled tent thermodynamics driven by ``evaluate_tick`` over ``hours``."""
    return run_simulation_config(
        SimulationConfig(
            phase=phase,
            genetics=genetics,
            operating_mode=operating_mode,
            manual_target_mode=manual_target_mode,
            manual_target_temp_c=manual_target_temp_c,
            manual_target_rh_pct=manual_target_rh_pct,
            manual_target_vpd_kpa=manual_target_vpd_kpa,
            manual_night_temp_drop_c=manual_night_temp_drop_c,
            hours=hours,
            step_seconds=step_seconds,
            lung_temp_c=lung_temp_c,
            lung_rh_pct=lung_rh_pct,
            temp_sensor_outage_hours=temp_sensor_outage_hours,
            lung_rh_available=lung_rh_available,
            exhaust_hold_pct=exhaust_hold_pct,
            include_tent_cooler=include_tent_cooler,
            include_lung_room_ac=include_lung_room_ac,
            led_heat_c_min=led_heat_c_min,
            lights_on_time=lights_on_time,
            lung_room_cooler_id=lung_room_cooler_id,
            phase_transitions=phase_transitions,
            lung_room_profile=lung_room_profile,
            actuator_faults=actuator_faults,
            ha_outage_windows=ha_outage_windows,
            exhaust_capacity_scale=exhaust_capacity_scale,
            dehum_capacity_scale=dehum_capacity_scale,
        )
    )


def _build_scenario_registry() -> Mapping[str, ScenarioSpec]:
    """Construct the immutable named closed-loop regression scenario registry."""
    specs: tuple[ScenarioSpec, ...] = (
        ScenarioSpec(
            name="baseline_late_flower",
            description="24h Late Flower baseline in a temperate Lung Room.",
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=24,
                step_seconds=120,
            ),
        ),
        ScenarioSpec(
            name="veg_to_flower_flip",
            description="36h mid-run flip from Late Veg (18/6) to Early Flower (12/12).",
            config=SimulationConfig(
                phase=GrowthPhase.LATE_VEG,
                hours=36,
                step_seconds=120,
                phase_transitions=(PhaseTransition(at_hour=14.0, phase=GrowthPhase.EARLY_FLOWER),),
            ),
        ),
        ScenarioSpec(
            name="summer_heatwave_lung_room",
            description="24h Early Flower with diurnal Lung-Room swing and +4.5°C heat-wave + room AC.",
            config=SimulationConfig(
                phase=GrowthPhase.EARLY_FLOWER,
                hours=24,
                step_seconds=120,
                lung_temp_c=22.0,
                lung_rh_pct=46.0,
                include_tent_cooler=False,
                include_lung_room_ac=True,
                led_heat_c_min=0.75,
                lung_room_profile=LungRoomProfile(
                    diurnal_temp_amplitude_c=2.5,
                    diurnal_rh_amplitude_pct=6.0,
                    peak_hour=9.0,
                    events=(
                        LungRoomEvent(
                            start_hour=5.0,
                            end_hour=9.0,
                            temp_delta_c=4.5,
                            rh_delta_pct=-4.0,
                        ),
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="cold_night_drop",
            description="24h Late Flower with diurnal swing and -3.5°C cold-night Lung-Room drop.",
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=24,
                step_seconds=120,
                lung_temp_c=19.0,
                lung_rh_pct=46.0,
                lung_room_profile=LungRoomProfile(
                    diurnal_temp_amplitude_c=2.0,
                    diurnal_rh_amplitude_pct=5.0,
                    peak_hour=9.0,
                    events=(
                        LungRoomEvent(
                            start_hour=13.0,
                            end_hour=21.0,
                            temp_delta_c=-3.5,
                            rh_delta_pct=6.0,
                        ),
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="stuck_on_heater_thermal_shutoff",
            description=(
                "8h Early Flower with stuck-on heater, unavailable exhaust, and heat spike "
                "triggering P1 dimming and P0 thermal light shutoff before safe recovery."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.EARLY_FLOWER,
                hours=8,
                step_seconds=60,
                lung_temp_c=22.5,
                lung_rh_pct=45.0,
                include_tent_cooler=False,
                led_heat_c_min=0.95,
                lung_room_profile=LungRoomProfile(
                    events=(
                        LungRoomEvent(
                            start_hour=1.5,
                            end_hour=3.5,
                            temp_delta_c=11.0,
                        ),
                    ),
                ),
                actuator_faults=(
                    ActuatorFault(
                        actuator_id="heater.tent",
                        kind="stuck_on",
                        start_hour=1.5,
                        end_hour=3.5,
                    ),
                    ActuatorFault(
                        actuator_id="fan.exhaust",
                        kind="unavailable",
                        start_hour=1.5,
                        end_hour=3.5,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="stuck_on_humidifier_mold_guard",
            description="8h Late Flower with stuck-on humidifier triggering P1 mold ceiling guard.",
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=8,
                step_seconds=60,
                lung_temp_c=21.0,
                lung_rh_pct=46.0,
                dehum_capacity_scale=0.35,
                actuator_faults=(
                    ActuatorFault(
                        actuator_id="hum.tent",
                        kind="stuck_on",
                        start_hour=1.5,
                        end_hour=4.0,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="unavailable_exhaust_and_dehum_degradation",
            description="10h Late Flower with unavailable exhaust/dehum degrading safely and recovering.",
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=10,
                step_seconds=120,
                lung_temp_c=22.0,
                lung_rh_pct=50.0,
                led_heat_c_min=0.75,
                actuator_faults=(
                    ActuatorFault(
                        actuator_id="fan.exhaust",
                        kind="unavailable",
                        start_hour=2.0,
                        end_hour=5.0,
                    ),
                    ActuatorFault(
                        actuator_id="dehum.tent",
                        kind="unavailable",
                        start_hour=2.0,
                        end_hour=5.0,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="undersized_exhaust_and_dehum_saturation",
            description="12h Early Flower with undersized exhaust and dehumidifier detecting capacity saturation.",
            config=SimulationConfig(
                phase=GrowthPhase.EARLY_FLOWER,
                hours=12,
                step_seconds=120,
                lung_temp_c=25.0,
                lung_rh_pct=62.0,
                include_tent_cooler=False,
                led_heat_c_min=0.85,
                exhaust_capacity_scale=0.15,
                dehum_capacity_scale=0.15,
            ),
        ),
        ScenarioSpec(
            name="sensor_outage_failsafe",
            description="8h Early Flower with 2h canopy temperature outage verifying P1 fail-safe derating.",
            config=SimulationConfig(
                phase=GrowthPhase.EARLY_FLOWER,
                hours=8,
                step_seconds=120,
                temp_sensor_outage_hours=(2.0, 4.0),
                led_heat_c_min=0.65,
            ),
        ),
        ScenarioSpec(
            name="ha_outage_lights_off_recovery",
            description="24h Late Flower with 60m HA downtime across 18:00 lights-off and dark recovery.",
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=24,
                step_seconds=60,
                ha_outage_windows=(
                    HaOutageWindow(
                        start_hour=11.5,
                        end_hour=12.5,
                        startup_grace_seconds=DEFAULT_STARTUP_GRACE_SECONDS,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="ha_outage_daytime_heat_recovery",
            description="12h Early Flower with 60m daytime HA downtime during warm LED ramp and recovery.",
            config=SimulationConfig(
                phase=GrowthPhase.EARLY_FLOWER,
                hours=12,
                step_seconds=60,
                lung_temp_c=23.0,
                lung_rh_pct=48.0,
                led_heat_c_min=0.95,
                ha_outage_windows=(
                    HaOutageWindow(
                        start_hour=0.25,
                        end_hour=1.25,
                        startup_grace_seconds=DEFAULT_STARTUP_GRACE_SECONDS,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="saturated_rh_sensor_guard",
            description=(
                "4h Late Flower with single RH probe stuck at 100% raw (-3% cal offset) while "
                "dehumidifier runs; flagged saturated_rh after 30m and moisture appliances pause."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=4,
                step_seconds=60,
                lung_temp_c=20.5,
                lung_rh_pct=48.0,
                lung_room_profile=LungRoomProfile(diurnal_temp_amplitude_c=1.0),
                sensor_faults=(
                    SensorFault(
                        sensor_id=_PRIMARY_RH_SENSOR_ID,
                        metric="rh",
                        kind="saturated_rh",
                        start_hour=0.5,
                        stuck_value=100.0,
                        calibration_offset=-3.0,
                        ramp_minutes=5.0,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="saturated_rh_multi_probe_fallback",
            description=(
                "4h Late Flower with two RH probes where probe 1 saturates at 100% and is "
                "excluded after 30m while probe 2 sustains smooth climate control."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=4,
                step_seconds=60,
                lung_temp_c=20.5,
                lung_rh_pct=48.0,
                lung_room_profile=LungRoomProfile(diurnal_temp_amplitude_c=1.0),
                extra_rh_probes=("sensor.tent_rh_2",),
                sensor_faults=(
                    SensorFault(
                        sensor_id=_PRIMARY_RH_SENSOR_ID,
                        metric="rh",
                        kind="saturated_rh",
                        start_hour=0.5,
                        stuck_value=100.0,
                        ramp_minutes=5.0,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="flatline_sensor_guard",
            description=(
                "6h Late Flower where canopy temperature sensor freezes for 5h during active "
                "climate control and triggers flatline after 3h before recovering."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=6,
                step_seconds=120,
                lung_temp_c=20.5,
                lung_rh_pct=48.0,
                sensor_faults=(
                    SensorFault(
                        sensor_id=_PRIMARY_TEMP_SENSOR_ID,
                        metric="temp",
                        kind="flatline",
                        start_hour=0.5,
                        end_hour=5.5,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="implausible_jump_door_safe",
            description=(
                "4h Late Flower with open-door drop (zero false alarm), single-tick +8°C glitch "
                "(absorbed), and persistent closed-door +8°C jump raising implausible_jump."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=4,
                step_seconds=60,
                lung_temp_c=20.5,
                lung_rh_pct=48.0,
                door_open_windows=(
                    DoorOpenWindow(
                        start_hour=0.5,
                        end_hour=0.6,
                        temp_delta_c=-6.5,
                        rh_delta_pct=-28.0,
                    ),
                ),
                sensor_faults=(
                    SensorFault(
                        sensor_id=_PRIMARY_TEMP_SENSOR_ID,
                        metric="temp",
                        kind="implausible_jump",
                        start_hour=1.5,
                        jump_delta=8.0,
                        single_tick=True,
                    ),
                    SensorFault(
                        sensor_id=_PRIMARY_TEMP_SENSOR_ID,
                        metric="temp",
                        kind="implausible_jump",
                        start_hour=2.5,
                        end_hour=3.2,
                        jump_delta=8.0,
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="propagation_dome_high_rh_safe",
            description=(
                "3h Seedling with propagation dome active at 99.5% RH confirming zero false "
                "saturated_rh alarms."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.SEEDLING,
                hours=3,
                step_seconds=60,
                lung_temp_c=22.0,
                lung_rh_pct=55.0,
                propagation_dome_used=True,
                force_tent_rh_pct=99.5,
            ),
        ),
        ScenarioSpec(
            name="propagation_clone_rooting_safe",
            description=(
                "6h Propagation clone rooting under a propagation dome (~80-85% RH) verifying "
                "safe climate control and zero false saturated_rh or flatline probe lockouts."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.PROPAGATION,
                hours=6,
                step_seconds=60,
                lung_temp_c=23.0,
                lung_rh_pct=65.0,
                led_heat_c_min=0.25,
                propagation_dome_used=True,
            ),
        ),
        ScenarioSpec(
            name="propagation_domed_high_rh_no_false_condensation",
            description=(
                "2h domed Propagation held at 84.5% RH lights-on verifying zero false "
                "condensation_risk or 100% exhaust mold_guard_purge inside the target band."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.PROPAGATION,
                hours=2,
                step_seconds=60,
                lung_temp_c=23.0,
                lung_rh_pct=55.0,
                led_heat_c_min=0.25,
                propagation_dome_used=True,
                force_tent_rh_pct=84.5,
            ),
        ),
        ScenarioSpec(
            name="propagation_undomed_akf_capped_stable",
            description=(
                "12h undomed Propagation with carbon-filter RH cap active verifying smooth "
                "climate stabilization without P3 humidification vs P1 mold-guard chattering."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.PROPAGATION,
                hours=12,
                step_seconds=60,
                lung_temp_c=22.0,
                lung_rh_pct=50.0,
                led_heat_c_min=0.25,
                propagation_dome_used=False,
            ),
        ),
        ScenarioSpec(
            name="growbox_fire_shutdown_hot_flower",
            description=(
                "6h Early Flower with heat spike and Growbox smoke alarm overriding thermal "
                "cutoff, cutting all tent and Lung-Room loads OFF until manual acknowledgement."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.EARLY_FLOWER,
                hours=6,
                step_seconds=60,
                lung_temp_c=23.0,
                lung_rh_pct=46.0,
                include_tent_cooler=False,
                include_lung_room_ac=True,
                led_heat_c_min=0.95,
                lung_room_profile=LungRoomProfile(
                    events=(
                        LungRoomEvent(
                            start_hour=1.0,
                            end_hour=2.5,
                            temp_delta_c=10.0,
                        ),
                    ),
                ),
                fire_alarm_windows=(
                    FireAlarmWindow(
                        zone="growbox",
                        start_hour=1.5,
                        end_hour=2.0,
                        ack_hour=3.0,
                        entity_id="binary_sensor.tent_smoke",
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="lung_room_fire_shutdown_recovery",
            description=(
                "6h Late Flower where a Lung-Room smoke alarm latches P0 fire shutdown across "
                "tent and room AC, stays latched after clear, and recovers cleanly after ack."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.LATE_FLOWER,
                hours=6,
                step_seconds=60,
                lung_temp_c=22.0,
                lung_rh_pct=48.0,
                include_tent_cooler=False,
                include_lung_room_ac=True,
                led_heat_c_min=0.75,
                fire_alarm_windows=(
                    FireAlarmWindow(
                        zone="lung_room",
                        start_hour=1.0,
                        end_hour=1.5,
                        ack_hour=2.5,
                        entity_id="binary_sensor.room_smoke",
                    ),
                ),
            ),
        ),
        ScenarioSpec(
            name="early_veg_dark_sensor_spread_stepped_exhaust",
            description=(
                "24h Early Veg (18/6) with +3.5% RH lower/controller probe spread, 10–80% "
                "10-stepped exhaust fan, and cool dry Lung Room verifying zero P1 bang-bang "
                "cycling and calm discrete step equilibrium across day, pre-dark, and dark."
            ),
            config=SimulationConfig(
                phase=GrowthPhase.EARLY_VEG,
                hours=24,
                step_seconds=60,
                lung_temp_c=19.8,
                lung_rh_pct=42.0,
                include_tent_cooler=False,
                led_heat_c_min=0.30,
                min_exhaust_pct=10.0,
                max_exhaust_pct=80.0,
                lower_rh_offset_pct=3.5,
                exhaust_step_pct=10.0,
            ),
        ),
    )
    return MappingProxyType({spec.name: spec for spec in specs})


SCENARIOS: Final[Mapping[str, ScenarioSpec]] = _build_scenario_registry()


def run_scenario(name: str) -> SimulationSummary:
    """Run a registered named scenario from :data:`SCENARIOS`."""
    spec = SCENARIOS.get(name)
    if spec is None:
        valid = ", ".join(sorted(SCENARIOS))
        msg = f"Unknown scenario {name!r}; available scenarios: {valid}"
        raise ValueError(msg)
    return run_simulation_config(spec.config)


class _CliArgs(argparse.Namespace):
    """Typed CLI namespace for :func:`main`."""

    phase: str = GrowthPhase.LATE_FLOWER.value
    hours: int = _DEFAULT_HOURS
    scenario: str | None = None
    all_scenarios: bool = False


def _parse_positive_hours(raw: str) -> int:
    """Parse and validate a positive bounded CLI ``--hours`` integer argument."""
    try:
        hours = int(raw)
    except ValueError as err:
        msg = f"invalid integer value: {raw!r}"
        raise argparse.ArgumentTypeError(msg) from err
    if not (1 <= hours <= MAX_SIMULATION_HOURS):
        msg = f"must be between 1 and {MAX_SIMULATION_HOURS} (got {hours})"
        raise argparse.ArgumentTypeError(msg)
    return hours


def _build_parser() -> argparse.ArgumentParser:
    """Build the strict CLI parser for standalone climate simulations."""
    # Disable prefix abbreviation so partial flags like ``--ho`` fail explicitly.
    parser = argparse.ArgumentParser(
        description="Simulate KrautControl climate autopilot.",
        allow_abbrev=False,
    )
    parser.add_argument(
        "--phase",
        choices=_PHASE_CHOICES,
        default=GrowthPhase.LATE_FLOWER.value,
    )
    parser.add_argument(
        "--hours",
        type=_parse_positive_hours,
        default=_DEFAULT_HOURS,
        help=f"Simulation duration in hours (1..{MAX_SIMULATION_HOURS}, default: {_DEFAULT_HOURS}).",
    )
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument(
        "--scenario",
        choices=tuple(SCENARIOS),
        default=None,
        help="Run a named multi-condition regression scenario.",
    )
    mode_group.add_argument(
        "--all-scenarios",
        action="store_true",
        default=False,
        help="Run every named regression scenario in the registry.",
    )
    return parser


def _print_summary_and_check(label: str, summary: SimulationSummary) -> int:
    """Print one formatted summary line and return 1 if any hard invariant failed."""
    optimal_status = ControllerStatus.OPTIMAL.value
    print(
        f"{label} Hours={summary.simulated_hours} "
        f"Temp=[{summary.min_temp_c}, {summary.max_temp_c}]°C "
        f"RH=[{summary.min_rh_pct}, {summary.max_rh_pct}]% "
        f"MeanLeafVPD={summary.mean_leaf_vpd_kpa} kPa "
        f"DLI={summary.final_dli_mol_m2_d} mol/m²/d "
        f"Stability={summary.final_stability_score}% "
        f"Status={optimal_status}:{summary.status_counts.get(optimal_status, 0)}"
    )
    rc = 0
    if summary.simultaneous_heat_and_cool_ticks > 0 or summary.simultaneous_hum_and_dehum_ticks > 0:
        print(
            f"ERROR: mutual-exclusion conflict detected "
            f"(heat/cool={summary.simultaneous_heat_and_cool_ticks}, "
            f"hum/dehum={summary.simultaneous_hum_and_dehum_ticks})"
        )
        rc = 1
    if summary.dark_period_light_violations > 0:
        print(
            f"ERROR: flowering dark-period light violation detected "
            f"(ticks={summary.dark_period_light_violations})"
        )
        rc = 1
    if summary.fire_shutdown_active_load_violations > 0:
        print(
            f"ERROR: active load commanded during P0 fire shutdown "
            f"(ticks={summary.fire_shutdown_active_load_violations})"
        )
        rc = 1
    return rc


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for running deterministic scenario simulations."""
    parser = _build_parser()
    args = parser.parse_args(argv, namespace=_CliArgs())

    if args.all_scenarios:
        rc = 0
        for name in SCENARIOS:
            summary = run_scenario(name)
            rc = max(rc, _print_summary_and_check(f"Scenario={name}", summary))
        return rc

    if args.scenario is not None:
        summary = run_scenario(args.scenario)
        return _print_summary_and_check(f"Scenario={args.scenario}", summary)

    phase = GrowthPhase(args.phase)
    summary = run_simulation(phase=phase, hours=args.hours)
    return _print_summary_and_check(f"Phase={phase.value}", summary)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
