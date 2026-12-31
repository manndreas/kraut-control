"""Immutable, Home Assistant-free domain models for KrautControl."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime, time
from enum import IntEnum, StrEnum
from typing import Final, Literal

from ..coercion import ensure_utc, is_finite_number
from ..const import (
    DEFAULT_AUTO_TENDING_LINGER_SECONDS,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CIRCULATION_BREEZE_VARIATION,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_CURING_JAR_MIN_RH_PCT,
    DEFAULT_DRYING_CIRCULATION_PCT,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_INSPECTION_LIGHT_DIM_PCT,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MAX_CIRCULATION_PCT,
    DEFAULT_MAX_EXHAUST_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_CIRCULATION_PCT,
    DEFAULT_MIN_CYCLE_OFF_SECONDS,
    DEFAULT_MIN_CYCLE_ON_SECONDS,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_MIN_ODOR_EXHAUST_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_MISSING_TEMP_DEBOUNCE_SECONDS,
    DEFAULT_MISSING_TEMP_EXHAUST_FLOOR_PCT,
    DEFAULT_MISSING_TEMP_LIGHT_CAP_PCT,
    DEFAULT_PRE_DARK_PURGE_MINUTES,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_ROOM_TO_TENT_GAIN,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DEFAULT_SUNSET_RAMP_MINUTES,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C,
    DEFAULT_THERMAL_DIM_START_TEMP_C,
    DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C,
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
)


class OperatingMode(StrEnum):
    """Top-level operating modes of a growbox controller."""

    AUTOPILOT = "autopilot"
    MANUAL = "manual"
    ADVISOR = "advisor"
    STANDBY = "standby"

    @property
    def is_active_control(self) -> bool:
        """Return True for modes that actively dispatch climate & irrigation commands."""
        return self in (OperatingMode.AUTOPILOT, OperatingMode.MANUAL)


class ManualTargetMode(StrEnum):
    """Thermodynamically consistent target-axis combination in ``OperatingMode.MANUAL``."""

    TEMP_VPD = "temp_vpd"
    TEMP_RH = "temp_rh"
    VPD_ONLY = "vpd_only"
    RH_ONLY = "rh_only"
    TEMP_ONLY = "temp_only"

    @property
    def controls_temperature(self) -> bool:
        """Return True when temperature is actively regulated."""
        return self in (
            ManualTargetMode.TEMP_VPD,
            ManualTargetMode.TEMP_RH,
            ManualTargetMode.TEMP_ONLY,
        )

    @property
    def controls_vpd(self) -> bool:
        """Return True when Leaf-VPD governs moisture."""
        return self in (ManualTargetMode.TEMP_VPD, ManualTargetMode.VPD_ONLY)

    @property
    def controls_rh(self) -> bool:
        """Return True when relative humidity governs moisture."""
        return self in (ManualTargetMode.TEMP_RH, ManualTargetMode.RH_ONLY)


class GeneticsType(StrEnum):
    """Plant genetics determining photoperiod coupling across phases."""

    PHOTOPERIOD = "photoperiod"
    AUTOFLOWER = "autoflower"


class GrowthPhase(StrEnum):
    """Lifecycle stages from propagation through drying and curing."""

    PROPAGATION = "propagation"
    SEEDLING = "seedling"
    EARLY_VEG = "early_veg"
    LATE_VEG = "late_veg"
    STRETCH = "stretch"
    EARLY_FLOWER = "early_flower"
    LATE_FLOWER = "late_flower"
    DRYING = "drying"
    CURING = "curing"


class RunType(StrEnum):
    """Cultivation run lifecycle mode (finite standard harvest vs. ongoing mother plant)."""

    STANDARD = "standard"
    MOTHER = "mother"


MOTHER_ALLOWED_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {
        GrowthPhase.PROPAGATION,
        GrowthPhase.SEEDLING,
        GrowthPhase.EARLY_VEG,
        GrowthPhase.LATE_VEG,
    }
)


def normalize_run_type(raw: object) -> RunType:
    """Normalize an arbitrary run-type value to ``RunType.MOTHER`` or ``RunType.STANDARD``."""
    if isinstance(raw, RunType):
        return raw
    if isinstance(raw, str) and raw.strip().lower() == RunType.MOTHER.value:
        return RunType.MOTHER
    return RunType.STANDARD


class SubstrateType(StrEnum):
    """Root-zone media presets for irrigation and crop steering."""

    STANDARD_SOIL = "standard_soil"
    LIVING_SOIL = "living_soil"
    COCO_ROCKWOOL = "coco_rockwool"


class ZoneKind(StrEnum):
    """Coupled environmental zones modeled by the psychrometric engine."""

    GROWBOX = "growbox"
    LUNG_ROOM = "lung_room"
    OUTDOOR = "outdoor"


class SensorPlacement(StrEnum):
    """Physical placement of a sensor inside a zone."""

    CANOPY = "canopy"
    UPPER = "upper"
    LOWER = "lower"
    CONTROLLER_PROBE = "controller_probe"
    MONITOR_ONLY = "monitor_only"


class FusionStrategy(StrEnum):
    """Multi-sensor aggregation strategy."""

    AVERAGE = "average"
    CANOPY_PRIORITY = "canopy_priority"
    WORST_CASE = "worst_case"


class PriorityTier(IntEnum):
    """5-tier conflict-resolution hierarchy (lower value = higher urgency)."""

    P0_LIFE_AND_FLOOD_SAFETY = 0
    P1_CROP_AND_MOLD_GUARD = 1
    P2_EQUIPMENT_AND_FILTER_GUARD = 2
    P3_AGRONOMIC_TARGET = 3
    P4_COMFORT_AND_EFFICIENCY = 4

    def outranks_or_equals(self, other: PriorityTier) -> bool:
        """Return True when this tier has higher or equal urgency than ``other``."""
        return int(self) <= int(other)


class ControllerStatus(StrEnum):
    """Discrete, Recorder-friendly ENUM states for ``sensor.<name>_status``."""

    OPTIMAL = "optimal"
    OUT_OF_RANGE = "out_of_range"
    COOLING_PASSIVE = "cooling_passive"
    COOLING_ACTIVE = "cooling_active"
    HEATING = "heating"
    HUMIDIFYING = "humidifying"
    DEHUMIDIFYING = "dehumidifying"
    PRE_DARK_PURGE = "pre_dark_purge"
    PAUSED_DOOR_OPEN = "paused_door_open"
    PAUSED_WINDOW_OPEN = "paused_window_open"
    PAUSED_MAINTENANCE = "paused_maintenance"
    INSPECTION_LIGHT = "inspection_light"
    MANUAL_OVERRIDE = "manual_override"
    ADVISOR_OBSERVING = "advisor_observing"
    STANDBY = "standby"
    FAULT_EMPTY_TANK = "fault_empty_tank"
    EMERGENCY_THERMAL_CUTOFF = "emergency_thermal_cutoff"
    EMERGENCY_LEAK_LOCKOUT = "emergency_leak_lockout"
    EMERGENCY_FIRE_SHUTDOWN = "emergency_fire_shutdown"


class LightIntensityMode(StrEnum):
    """Grow-light intensity control strategy."""

    MANUAL_PERCENT = "manual_percent"
    PHASE_PRESET = "phase_preset"
    PPFD_TARGET = "ppfd_target"


class LungRoomStatus(StrEnum):
    """Discrete, Recorder-friendly ENUM states for a Coupled Lung Room."""

    IDLE = "idle"
    DEHUMIDIFYING = "dehumidifying"
    HUMIDIFYING = "humidifying"
    COOLING = "cooling"
    HEATING = "heating"
    VENTILATION_BOOST = "ventilation_boost"
    VENTILATION_THROTTLED = "ventilation_throttled"
    MOLD_GUARD = "mold_guard"
    PAUSED_WINDOW_OPEN = "paused_window_open"
    STANDBY = "standby"
    EMERGENCY_FIRE_SHUTDOWN = "emergency_fire_shutdown"


class ActuatorRole(StrEnum):
    """Standardized capability roles mapped by hardware adapters."""

    GROW_LIGHT = "grow_light"
    EXHAUST_FAN = "exhaust_fan"
    CIRCULATION_FAN = "circulation_fan"
    HUMIDIFIER = "humidifier"
    DEHUMIDIFIER = "dehumidifier"
    HEATER = "heater"
    COOLER = "cooler"
    ROOM_VENTILATION = "room_ventilation"
    SHADING_COVER = "shading_cover"
    IRRIGATION_VALVE = "irrigation_valve"


class StandbyReleasePolicy(StrEnum):
    """Lung-room actuator behavior once all sharing growboxes enter standby."""

    RELEASE_ONLY = "release_only"
    APPLY_BASELINE_PRESET = "apply_baseline_preset"


class VentilationRecoveryType(StrEnum):
    """Heat/moisture recovery architecture of a Lung-Room ventilation unit."""

    NONE = "none"
    HEAT_RECOVERY = "heat_recovery"
    ENTHALPY = "enthalpy"


@dataclass(frozen=True, slots=True)
class RangeBand:
    """Closed target interval ``[low, high]``."""

    low: float
    high: float

    def __post_init__(self) -> None:
        if not (is_finite_number(self.low) and is_finite_number(self.high)):
            msg = f"RangeBand bounds ({self.low!r}, {self.high!r}) must be finite numbers"
            raise ValueError(msg)
        if self.low > self.high:
            msg = f"RangeBand low ({self.low}) must be <= high ({self.high})"
            raise ValueError(msg)

    @property
    def midpoint(self) -> float:
        """Return the center of the target band."""
        return (self.low + self.high) / 2.0

    def signed_error(self, value: float) -> float:
        """Return ``0.0`` inside band, negative below ``low``, positive above ``high``."""
        if not is_finite_number(value):
            msg = f"RangeBand.signed_error value ({value!r}) must be a finite number"
            raise ValueError(msg)
        if value < self.low:
            return value - self.low
        if value > self.high:
            return value - self.high
        return 0.0

    def shifted(
        self, delta: float, *, floor: float | None = None, ceiling: float | None = None
    ) -> RangeBand:
        """Return a shifted band optionally clamped to ``[floor, ceiling]``."""
        if not is_finite_number(delta):
            msg = f"RangeBand.shifted delta ({delta!r}) must be a finite number"
            raise ValueError(msg)
        if floor is not None and not is_finite_number(floor):
            msg = f"RangeBand.shifted floor ({floor!r}) must be a finite number"
            raise ValueError(msg)
        if ceiling is not None and not is_finite_number(ceiling):
            msg = f"RangeBand.shifted ceiling ({ceiling!r}) must be a finite number"
            raise ValueError(msg)
        if floor is not None and ceiling is not None and floor > ceiling:
            msg = f"RangeBand.shifted floor ({floor}) must be <= ceiling ({ceiling})"
            raise ValueError(msg)
        low = self.low + delta
        high = self.high + delta
        if floor is not None:
            low = max(floor, low)
            high = max(floor, high)
        if ceiling is not None:
            low = min(ceiling, low)
            high = min(ceiling, high)
        return RangeBand(low=round(low, 4), high=round(high, 4))


type PlausibilityFaultKind = Literal[
    "saturated_rh",
    "flatline",
    "implausible_jump",
    "probe_disagreement",
]


@dataclass(frozen=True, slots=True)
class SensorSample:
    """Single environmental sensor input prior to fusion."""

    sensor_id: str
    value: float | None
    placement: SensorPlacement = SensorPlacement.CANOPY
    is_available: bool = True
    is_stale: bool = False
    raw_value: float | None = None
    calibration_offset: float | None = None
    is_implausible: bool = False
    plausibility_reason: PlausibilityFaultKind | None = None
    transient_spike: bool = False
    reported_at_utc: datetime | None = None


@dataclass(frozen=True, slots=True)
class SensorPlausibilityFault:
    """Structured sensor plausibility fault detected beyond basic staleness."""

    sensor_id: str
    metric: Literal["temp", "rh"]
    kind: PlausibilityFaultKind
    zone: ZoneKind = ZoneKind.GROWBOX
    raw_value: float | None = None
    reference_value: float | None = None


@dataclass(frozen=True, slots=True)
class FusedChannelResult:
    """Result of multi-sensor fusion and outlier/availability filtering."""

    value: float | None
    active_sensor_ids: tuple[str, ...] = ()
    rejected_outlier_ids: tuple[str, ...] = ()
    unavailable_sensor_ids: tuple[str, ...] = ()
    stale_sensor_ids: tuple[str, ...] = ()
    monitor_only_sensor_ids: tuple[str, ...] = ()
    implausible_sensor_ids: tuple[str, ...] = ()
    implausible_reasons: tuple[tuple[str, str], ...] = ()
    probe_spread_detected: bool = False
    degraded: bool = False
    min_value: float | None = None
    max_value: float | None = None
    top_value: float | None = None
    bottom_value: float | None = None
    stratification_delta: float | None = None
    thermal_value: float | None = None
    mold_value: float | None = None


type FireShutdownOriginZone = Literal["growbox", "lung_room", "sibling_growbox"]


@dataclass(frozen=True, slots=True)
class FireShutdownLatch:
    """Reboot-persisted P0 fire/smoke/heat shutdown latch state."""

    active: bool = False
    triggered_at_utc: datetime | None = None
    triggered_by_entities: tuple[str, ...] = ()
    origin_zone: FireShutdownOriginZone | None = None
    source_growbox_id: str | None = None
    room_key: str | None = None


@dataclass(frozen=True, slots=True)
class ZoneEnvironment:
    """Fused environmental state of one zone at a single instant."""

    zone: ZoneKind
    temperature_c: float | None
    relative_humidity_pct: float | None
    leaf_temperature_c: float | None = None
    co2_ppm: float | None = None
    ppfd_umol: float | None = None
    contact_open: bool = False
    contact_open_since_utc: datetime | None = None
    contact_configured: bool = False
    leak_detected: bool = False
    fire_alarm_active: bool = False
    fire_alarm_entity_ids: tuple[str, ...] = ()
    fire_detectors_configured: bool = False
    thermal_temperature_c: float | None = None
    mold_relative_humidity_pct: float | None = None
    mold_temperature_c: float | None = None
    stratification_temp_delta_c: float | None = None
    stratification_rh_delta_pct: float | None = None


@dataclass(frozen=True, slots=True)
class PsychrometricMetrics:
    """Derived psychrometric metrics for a zone."""

    air_temp_c: float
    relative_humidity_pct: float
    leaf_temp_c: float
    saturation_vapor_pressure_air_kpa: float
    actual_vapor_pressure_kpa: float
    air_vpd_kpa: float
    leaf_vpd_kpa: float
    dew_point_c: float
    air_dew_point_spread_c: float
    leaf_dew_point_spread_c: float
    absolute_humidity_g_m3: float
    condensation_risk: bool


@dataclass(frozen=True, slots=True)
class VentilationFeasibility:
    """Physical air-exchange feasibility and PI anti-windup authority state."""

    source_zone: ZoneKind
    target_zone: ZoneKind
    temp_delta_c: float
    absolute_humidity_delta_g_m3: float
    can_cool_target: bool
    can_heat_target: bool
    can_dehumidify_target: bool
    can_humidify_target: bool
    cooling_authority_exhausted: bool
    drying_authority_exhausted: bool
    temp_axis_known: bool = True
    humidity_axis_known: bool = True
    bypass_active: bool = False


@dataclass(frozen=True, slots=True)
class PhaseProfile:
    """Horticultural preset before genetics and hardware adjustments."""

    phase: GrowthPhase
    photoperiod_hours_on: float
    day_temp_c: RangeBand
    night_temp_c: RangeBand
    target_rh_pct: RangeBand
    hard_max_rh_pct: float
    target_leaf_vpd_kpa: RangeBand | None
    target_dli_mol_m2_d: RangeBand | None
    min_dew_point_spread_c: float
    lock_light_off: bool = False
    dark_period_light_leak_guard: bool = False
    allow_circulation_humidity_boost: bool = True
    enforce_odor_negative_pressure: bool = True
    default_light_intensity_pct: float = 100.0


@dataclass(frozen=True, slots=True)
class EffectivePhaseTargets:
    """Resolved targets after applying genetics, AKF caps, and user offsets."""

    phase: GrowthPhase
    genetics: GeneticsType
    hours_on: float
    hours_off: float
    day_temp_c: RangeBand
    night_temp_c: RangeBand
    target_rh_pct: RangeBand
    effective_max_rh_pct: float
    akf_rh_cap_active: bool
    target_leaf_vpd_kpa: RangeBand | None
    target_dli_mol_m2_d: RangeBand | None
    target_ppfd_umol: RangeBand | None
    min_dew_point_spread_c: float
    lock_light_off: bool
    dark_period_light_leak_guard: bool
    allow_circulation_humidity_boost: bool
    enforce_odor_negative_pressure: bool
    default_light_intensity_pct: float = 100.0
    control_temperature: bool = True
    control_rh: bool = True
    vpd_control_24h: bool = False
    is_manual_targets: bool = False
    manual_target_mode: ManualTargetMode | None = None

    @property
    def is_split_photoperiod(self) -> bool:
        """Return True when targets alternate between lit and dark windows."""
        return not self.lock_light_off and 0.0 < self.hours_on < 24.0


@dataclass(frozen=True, slots=True)
class SubstrateProfile:
    """Irrigation and crop-steering parameters for a root-zone medium."""

    substrate: SubstrateType
    veg_vwc_pct: RangeBand
    flower_vwc_pct: RangeBand
    pulse_seconds: int
    soak_minutes: int
    post_lights_on_delay_minutes: int
    pre_lights_off_cutoff_minutes: int
    min_delta_vwc_pct: float
    max_unresponsive_pulses: int


@dataclass(frozen=True, slots=True)
class ActuatorStateSnapshot:
    """Current observed state of a managed hardware actuator."""

    actuator_id: str
    role: ActuatorRole
    is_on: bool
    level_pct: float | None = None
    power_w: float | None = None
    manual_hold_until: datetime | None = None
    excluded: bool = False
    excluded_until: datetime | None = None
    last_changed_at: datetime | None = None
    power_sensor_id: str | None = None
    power_sensor_shared: bool = False
    preset_mode: str | None = None
    is_binary: bool = False

    def is_excluded_at(self, now_utc: datetime | None) -> bool:
        """Return True when an actuator exclusion is active at ``now_utc``."""
        return self.excluded and (
            self.excluded_until is None
            or now_utc is None
            or ensure_utc(self.excluded_until) > ensure_utc(now_utc)
        )

    def is_held_at(self, now_utc: datetime | None) -> bool:
        """Return True when a manual user hold is active at ``now_utc``."""
        return (
            now_utc is not None
            and self.manual_hold_until is not None
            and ensure_utc(self.manual_hold_until) > ensure_utc(now_utc)
        )

    def is_held_or_excluded_at(self, now_utc: datetime | None) -> bool:
        """Return True when this actuator has an active exclusion or manual hold."""
        return self.is_excluded_at(now_utc) or self.is_held_at(now_utc)

    def is_manual_hold_active(self, now_utc: datetime) -> bool:
        """Return True when a manual user hold is active at ``now_utc``."""
        return self.is_held_at(now_utc)

    def is_excluded_active(self, now_utc: datetime) -> bool:
        """Return True when an actuator exclusion is active at ``now_utc``."""
        return self.is_excluded_at(now_utc)

    def is_held_or_excluded(self, now_utc: datetime) -> bool:
        """Return True when this actuator has an active exclusion or manual hold."""
        return self.is_held_or_excluded_at(now_utc)


def by_role(
    actuators: tuple[ActuatorStateSnapshot, ...],
    role: ActuatorRole,
) -> tuple[ActuatorStateSnapshot, ...]:
    """Filter actuator snapshots matching ``role``."""
    return tuple(a for a in actuators if a.role is role)


def has_active_role(
    actuators: tuple[ActuatorStateSnapshot, ...],
    role: ActuatorRole,
    now_utc: datetime | None,
) -> bool:
    """Return True when at least one actuator of ``role`` is not actively excluded."""
    return any(not a.is_excluded_at(now_utc) for a in by_role(actuators, role))


type LimitKind = Literal[
    "user_max",
    "user_min",
    "quiet_hours",
    "drying_cap",
    "lung_room_cap",
    "light_max",
    "light_min_dim",
]

type CapacityState = Literal["ok", "at_capacity", "user_limited", "idle_overshoot"]

type ActionHintSeverity = Literal["info", "warning"]

type ActionHintCode = Literal[
    "refill_or_empty_appliance",
    "open_window_dry",
    "open_window_cool",
    "close_window_heat",
    "raise_light",
    "water_manually",
    "check_filter",
    "open_tent_door_brief",
    "prepare_heat_wave",
]

type HeatWaveRecommendationCode = Literal[
    "shift_lights_to_night",
    "pre_cool_lung_room",
    "dim_grow_light",
    "plan_phase_or_harvest_timing",
]

type HeatWaveSeverity = Literal["info", "warning"]


@dataclass(frozen=True, slots=True)
class WeatherForecastDay:
    """Single calendar-day outdoor forecast summary for heat-wave planning."""

    forecast_date: date
    high_temp_c: float
    low_temp_c: float | None = None
    humidity_pct: float | None = None


@dataclass(frozen=True, slots=True)
class OutdoorWeatherForecast:
    """Multi-day outdoor weather forecast consumed by the pure controller engine."""

    days: tuple[WeatherForecastDay, ...] = ()
    entity_id: str | None = None


@dataclass(frozen=True, slots=True)
class HeatWaveAdvisory:
    """Read-only advisory emitted when upcoming outdoor heat threatens tent climate."""

    severity: HeatWaveSeverity
    start_date: date
    end_date: date
    peak_date: date
    peak_temp_c: float
    threshold_c: float
    excess_c: float
    hot_days_count: int
    days_until_start: int
    cooling_limited: bool
    recommendations: tuple[HeatWaveRecommendationCode, ...]
    suggested_lights_on_time: time | None = None
    source_entity_id: str | None = None


@dataclass(frozen=True, slots=True)
class ActionHint:
    """Advisory live manual intervention hint (strictly read-only, never actuates)."""

    code: ActionHintCode
    severity: ActionHintSeverity
    target_zone: ZoneKind = ZoneKind.GROWBOX
    since_utc: datetime | None = None
    expected_benefit_key: str | None = None
    expected_delta: float | None = None
    window_contact_known: bool = True
    detail_target: str | None = None


@dataclass(frozen=True, slots=True)
class IrrigationHintZone:
    """Minimal per-zone irrigation summary passed into pure action-hint evaluation."""

    zone_id: str
    name: str
    locked: bool = False
    needs_manual_watering: bool = False
    vwc_deficit_pct: float = 0.0


@dataclass(frozen=True, slots=True)
class RoleLoadCounters:
    """Per-role capacity, saturation, and short-cycling counters accumulated per run."""

    demand_hours: float = 0.0
    saturated_hours: float = 0.0
    user_capped_hours: float = 0.0
    idle_overshoot_hours: float = 0.0
    thermal_dimming_hours: float = 0.0
    cycles: int = 0
    cycle_guard_hits: int = 0
    lights_on_min_hours: float = 0.0
    lights_on_hours: float = 0.0


@dataclass(frozen=True, slots=True)
class LimitInfo:
    """User-configured bound currently constraining an actuator command."""

    kind: LimitKind
    unconstrained_pct: float
    applied_pct: float
    safety_purge_capped: bool = False


@dataclass(frozen=True, slots=True)
class LimitedActuatorSummary:
    """Structured diagnostic summary of an active user-limit constraint."""

    role: ActuatorRole
    actuator_id: str
    kind: LimitKind
    unconstrained_pct: float
    applied_pct: float
    relevant: bool
    safety_purge_capped: bool = False
    priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET


@dataclass(frozen=True, slots=True)
class ActuatorCommand:
    """Desired command emitted by the pure controller engine."""

    actuator_id: str
    role: ActuatorRole
    turn_on: bool
    level_pct: float | None = None
    secondary_level_pct: float | None = None
    preset_mode: str | None = None
    priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET
    reason_key: str = "optimal"
    limit: LimitInfo | None = None
    allow_full_off: bool = True


def command_rank(cmd: ActuatorCommand) -> tuple[int, int, int]:
    """Return comparison key where lower wins on a shared entity (P0/P1 safety, then ON > OFF)."""
    is_safety_cutoff = (
        not cmd.turn_on
        and cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        and cmd.reason_key != "idle"
    )
    is_emerg_on = cmd.turn_on and cmd.priority.outranks_or_equals(
        PriorityTier.P1_CROP_AND_MOLD_GUARD
    )
    # Collapse P2-P4 and idle OFFs to bucket 10 so active ON demand beats idle OFF on a shared
    # multi-role entity, while P0/P1 safety cutoffs (buckets 0/1) always outrank normal ON commands.
    bucket = int(cmd.priority) if (is_safety_cutoff or is_emerg_on) else 10
    return (bucket, 0 if cmd.turn_on else 1, int(cmd.priority))


def deduplicate_commands(
    commands: Iterable[ActuatorCommand],
    *,
    existing: Mapping[str, ActuatorCommand] | None = None,
) -> tuple[ActuatorCommand, ...]:
    """Keep at most one priority-winning command per ``actuator_id`` using ``command_rank``."""
    by_id: dict[str, ActuatorCommand] = dict(existing) if existing is not None else {}
    for cmd in commands:
        prev = by_id.get(cmd.actuator_id)
        if prev is None or command_rank(cmd) < command_rank(prev):
            by_id[cmd.actuator_id] = cmd
    return tuple(by_id.values())


def lookup_actuator(
    cmd: ActuatorCommand,
    *,
    act_by_key: Mapping[tuple[str, ActuatorRole], ActuatorStateSnapshot],
    act_by_id: Mapping[str, ActuatorStateSnapshot],
) -> ActuatorStateSnapshot | None:
    """Resolve the snapshot for ``cmd``, preferring exact ``(actuator_id, role)`` matches."""
    return act_by_key.get((cmd.actuator_id, cmd.role)) or act_by_id.get(cmd.actuator_id)


type ClimateConflict = Literal[
    "cooling_vs_humidifying",
    "heating_vs_dehumidifying",
    "dehumidifying_heat_trap",
    "drying_vs_hot_intake",
    "shared_lung_room_priority",
]


def is_vpd_control_active(
    *,
    is_lights_on: bool,
    phase: GrowthPhase,
    target_vpd: RangeBand | None,
    vpd_control_24h: bool = False,
) -> bool:
    """Return True when Leaf-VPD actively governs moisture (daytime, Drying, or 24/7 manual)."""
    return target_vpd is not None and (
        vpd_control_24h or is_lights_on or phase is GrowthPhase.DRYING
    )


def is_standby_tick(operating_mode: OperatingMode, phase: GrowthPhase) -> bool:
    """Return True when the tick must run passive standby monitoring only."""
    # CURING defaults to passive monitoring in Autopilot/Advisor, while explicit MANUAL
    # mode allows active climate conditioning (e.g. 19 °C / 60% RH) with lights locked off.
    return operating_mode is OperatingMode.STANDBY or (
        phase is GrowthPhase.CURING and operating_mode is not OperatingMode.MANUAL
    )


def advance_hysteresis_timer(
    prev_seconds: float,
    *,
    active: bool,
    dt_seconds: float,
    threshold_seconds: float,
    decay_rate: float = 2.0,
    cap_seconds: float | None = None,
) -> tuple[float, bool]:
    """Advance an asymmetric hysteresis timer with configurable decay and optional cap.

    Non-positive or non-finite ``dt_seconds`` holds the clamped previous value.
    """
    safe_cap = (
        max(0.0, cap_seconds)
        if (cap_seconds is not None and is_finite_number(cap_seconds))
        else None
    )
    safe_prev = prev_seconds if (is_finite_number(prev_seconds) and prev_seconds > 0.0) else 0.0
    if safe_cap is not None:
        safe_prev = min(safe_cap, safe_prev)
    threshold_valid = is_finite_number(threshold_seconds)
    if not is_finite_number(dt_seconds) or dt_seconds <= 0.0:
        held = round(safe_prev, 2)
        return held, threshold_valid and held >= threshold_seconds
    if active:
        next_s = safe_prev + dt_seconds
        if safe_cap is not None:
            next_s = min(safe_cap, next_s)
    else:
        safe_decay = decay_rate if (is_finite_number(decay_rate) and decay_rate >= 0.0) else 0.0
        next_s = max(0.0, safe_prev - safe_decay * dt_seconds)
    rounded = round(next_s, 2)
    return rounded, threshold_valid and rounded >= threshold_seconds


@dataclass(frozen=True, slots=True)
class UnmetDemandFlags:
    """Named per-channel unmet-demand and saturation flags passed to counter updates."""

    dehum: bool = False
    hum: bool = False
    heat: bool = False
    cool: bool = False
    heat_humidity_conflict: bool = False
    user_capped_exhaust: bool = False
    user_capped_circulation: bool = False
    user_capped_light: bool = False
    stratified: bool = False


@dataclass(frozen=True, slots=True)
class SafetyEvent:
    """Structured safety or hardware-health event raised during a tick."""

    code: str
    priority: PriorityTier
    message_key: str
    zone: ZoneKind = ZoneKind.GROWBOX
    target_id: str | None = None


@dataclass(frozen=True, slots=True)
class ControllerConfig:
    """Immutable tuning and safety bounds evaluated by the pure controller."""

    lights_on_time: time = time(6, 0)
    sunrise_ramp_minutes: float = DEFAULT_SUNRISE_RAMP_MINUTES
    sunset_ramp_minutes: float = DEFAULT_SUNSET_RAMP_MINUTES
    pre_dark_purge_minutes: float = DEFAULT_PRE_DARK_PURGE_MINUTES
    min_dim_percent: float = DEFAULT_MIN_DIM_PERCENT
    max_light_intensity_pct: float = DEFAULT_MAX_LIGHT_INTENSITY_PCT
    light_intensity_mode: LightIntensityMode = LightIntensityMode.MANUAL_PERCENT
    nominal_ppfd_umol: float | None = None
    thermal_dim_start_c: float = DEFAULT_THERMAL_DIM_START_TEMP_C
    thermal_critical_shutoff_c: float = DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C
    thermal_shutoff_recovery_hysteresis_c: float = DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C
    heat_limited_light_max_cut_pct: float = DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT
    missing_temp_light_cap_pct: float = DEFAULT_MISSING_TEMP_LIGHT_CAP_PCT
    missing_temp_exhaust_floor_pct: float = DEFAULT_MISSING_TEMP_EXHAUST_FLOOR_PCT
    missing_temp_debounce_seconds: float = DEFAULT_MISSING_TEMP_DEBOUNCE_SECONDS
    min_exhaust_pct: float = DEFAULT_MIN_ODOR_EXHAUST_PCT
    max_exhaust_pct: float = DEFAULT_MAX_EXHAUST_PCT
    carbon_filter_installed: bool = DEFAULT_CARBON_FILTER_INSTALLED
    min_circulation_pct: float = DEFAULT_MIN_CIRCULATION_PCT
    max_circulation_pct: float = DEFAULT_MAX_CIRCULATION_PCT
    drying_circulation_pct: float = DEFAULT_DRYING_CIRCULATION_PCT
    circulation_breeze_variation: bool = DEFAULT_CIRCULATION_BREEZE_VARIATION
    quiet_hours_enabled: bool = False
    quiet_hours_start: time = time(22, 0)
    quiet_hours_end: time = time(7, 0)
    quiet_max_fan_pct: float = DEFAULT_QUIET_MAX_FAN_PCT
    quiet_max_circulation_pct: float = DEFAULT_QUIET_MAX_CIRCULATION_PCT
    min_cycle_on_seconds: float = DEFAULT_MIN_CYCLE_ON_SECONDS
    min_cycle_off_seconds: float = DEFAULT_MIN_CYCLE_OFF_SECONDS
    lung_room_max_rh_pct: float = DEFAULT_LUNG_ROOM_MAX_RH_PCT
    lung_room_min_temp_c: float = DEFAULT_LUNG_ROOM_MIN_TEMP_C
    lung_room_max_temp_c: float = DEFAULT_LUNG_ROOM_MAX_TEMP_C
    min_room_ventilation_pct: float = DEFAULT_MIN_ROOM_VENTILATION_PCT
    max_room_ventilation_pct: float = DEFAULT_MAX_ROOM_VENTILATION_PCT
    lung_room_ventilation_recovery_type: VentilationRecoveryType = VentilationRecoveryType.NONE
    lung_room_ventilation_summer_bypass: bool = DEFAULT_VENTILATION_SUMMER_BYPASS
    lung_room_has_heater: bool = False
    lung_room_quiet_hours_enabled: bool = False
    lung_room_quiet_hours_start: time = time(22, 0)
    lung_room_quiet_hours_end: time = time(7, 0)
    lung_room_quiet_max_ventilation_pct: float = DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT
    lung_room_quiet_pause_appliances: bool = False
    window_open_delay_seconds: float = DEFAULT_WINDOW_OPEN_DELAY_SECONDS
    auto_tending_enabled: bool = False
    tent_door_open_delay_seconds: float = DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS
    auto_tending_linger_seconds: float = DEFAULT_AUTO_TENDING_LINGER_SECONDS
    inspection_dim_enabled: bool = True
    inspection_light_dim_pct: float = DEFAULT_INSPECTION_LIGHT_DIM_PCT


@dataclass(frozen=True, slots=True)
class CuringContainerSnapshot:
    """Observed state of a BLE hygrometer inside a curing jar or Grove Bag."""

    container_id: str
    name: str
    humidity_pct: float | None
    temperature_c: float | None = None
    burp_alert_rh_pct: float = DEFAULT_CURING_JAR_BURP_RH_PCT
    dry_alert_rh_pct: float = DEFAULT_CURING_JAR_MIN_RH_PCT


type VentilationBoostAxis = Literal[
    "mold",
    "dehumidify",
    "cool",
    "heat",
    "humidify",
    "co2",
]


@dataclass(frozen=True, slots=True)
class LungRoomDemand:
    """Room-conditioning request emitted by one growbox for multi-tent arbitration."""

    growbox_id: str
    operating_mode: OperatingMode
    phase: GrowthPhase
    priority: PriorityTier
    # Per-axis priorities prevent a P1 emergency on one axis (e.g. mold dehumidification)
    # from bleeding onto unrelated P3 axes and bypassing cycle guards or quiet-hours caps.
    moisture_priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET
    thermal_priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET
    ventilation_priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET
    window_open: bool = False
    request_dehumidify: bool = False
    request_humidify: bool = False
    request_cool: bool = False
    request_heat: bool = False
    request_co2_ventilation: bool = False
    throttle_ventilation: bool = False
    desired_ventilation_pct: float | None = None
    ventilation_boost_axis: VentilationBoostAxis | None = None
    close_shading: bool = False
    room_mold_breach: bool = False
    max_room_rh_pct: float = DEFAULT_LUNG_ROOM_MAX_RH_PCT
    min_room_temp_c: float = DEFAULT_LUNG_ROOM_MIN_TEMP_C
    max_room_temp_c: float = DEFAULT_LUNG_ROOM_MAX_TEMP_C
    min_room_ventilation_pct: float = DEFAULT_MIN_ROOM_VENTILATION_PCT
    max_room_ventilation_pct: float = DEFAULT_MAX_ROOM_VENTILATION_PCT
    quiet_hours_active: bool = False
    quiet_max_room_ventilation_pct: float = DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT
    quiet_pause_appliances: bool = False
    target_room_temp_c: float | None = None
    target_room_rh_pct: float | None = None
    target_room_dehum_rh_pct: float | None = None
    pre_cooling_offset_c: float = 0.0
    base_cool_room_temp_c: float | None = None
    thermal_error_c: float = 0.0
    cooling_vs_humidity_share: float | None = None
    heat_vs_dehum_cold_outdoor: bool = False
    cold_outdoor_unrecovered: bool = False
    fire_shutdown_active: bool = False
    reason_key: str = "optimal"


@dataclass(frozen=True, slots=True)
class UnmetDemandCounters:
    """Compact per-run hours of unmet climate demand & capacity saturation (excl. tending)."""

    observed_hours: float = 0.0
    unmet_dehumidify_hours: float = 0.0
    unmet_humidify_hours: float = 0.0
    unmet_heating_hours: float = 0.0
    unmet_cooling_hours: float = 0.0
    heat_humidity_conflict_hours: float = 0.0
    user_capped_exhaust_hours: float = 0.0
    user_capped_circulation_hours: float = 0.0
    user_capped_light_hours: float = 0.0
    user_capped_lung_ventilation_hours: float = 0.0
    stratification_hours: float = 0.0


@dataclass(frozen=True, slots=True)
class ClimateLoopState:
    """Closed-loop PI, appliance latch, lung-room pre-cool, and heat-dimming state."""

    pi_integral_error: float = 0.0
    exhaust_saturated_seconds: float = 0.0
    cooler_latched: bool = False
    heater_latched: bool = False
    dehumidifier_latched: bool = False
    humidifier_latched: bool = False
    lung_cool_assist_latched: bool = False
    lung_dehum_assist_latched: bool = False
    lung_cool_setpoint_offset_c: float = 0.0
    room_to_tent_gain: float = DEFAULT_ROOM_TO_TENT_GAIN
    lung_cool_baseline_room_temp_c: float | None = None
    lung_cool_baseline_tent_temp_c: float | None = None
    lung_cool_no_benefit: bool = False
    heat_limited_light_cut_pct: float = 0.0
    mold_guard_latched: bool = False
    high_temp_override_latched: bool = False
    circ_heat_boost_latched: bool = False
    circ_rh_boost_latched: bool = False
    circ_stratification_latched: bool = False
    circ_anti_stagnation_latched: bool = False
    room_mold_breach_latched: bool = False
    last_exhaust_pct: float | None = None
    missing_temp_since_utc: datetime | None = None


@dataclass(frozen=True, slots=True)
class EnergyCounters:
    """Per-run, lifetime, per-phase, and per-role energy plus calibrated dim-curve counters."""

    energy_kwh_current_run: float = 0.0
    lifetime_energy_kwh: float = 0.0
    phase_energy_kwh: float = 0.0
    phase_energy_hours: float = 0.0
    role_energy_kwh: tuple[tuple[str, float], ...] = ()
    light_dim_curve: tuple[tuple[int, float], ...] = ()
    light_dim_stable_bucket: int | None = None
    light_dim_stable_seconds: float = 0.0


@dataclass(frozen=True, slots=True)
class ActionHintState:
    """Persisted hysteresis timers, snoozes, dismissals, baselines, and counts for action hints."""

    pending_seconds: tuple[tuple[str, float], ...] = ()
    snoozed_until: tuple[tuple[str, datetime], ...] = ()
    dismissed_codes: tuple[str, ...] = ()
    active_since: tuple[tuple[str, datetime], ...] = ()
    baseline_error: tuple[tuple[str, float], ...] = ()
    counts: tuple[tuple[str, int], ...] = ()


@dataclass(frozen=True, slots=True)
class LightsOnShiftState:
    """Pending gradual shift of ``lights_on_time`` across daily photoperiod cycles."""

    start_time: time
    current_time: time
    target_time: time
    max_minutes_per_day: int = DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES
    step_direction: int = 1
    next_step_at_utc: datetime | None = None
    total_steps: int = 1
    completed_steps: int = 0


@dataclass(frozen=True, slots=True)
class PersistentCounters:
    """Reboot-persisted operational counters carried across ticks."""

    run_started_at: datetime | None = None
    phase_started_at: datetime | None = None
    accumulated_dli_mol_m2_d: float = 0.0
    daily_irrigation_seconds: tuple[tuple[str, float], ...] = ()
    carbon_filter_wear_hours: float = 0.0
    drying_equilibrium_hours: float = 0.0
    drying_intervention_seconds: float = 0.0
    lamp_warmup_rise_c: float | None = None
    lights_on_start_temp_c: float | None = None
    last_door_open_utc: datetime | None = None
    last_tick_utc: datetime | None = None
    stability_score_ema: float = 100.0
    run_stability_sum_hours: float = 0.0
    run_stability_hours: float = 0.0
    ppfd_target_dim_pct: float | None = None
    thermal_shutoff_latched: bool = False
    limit_binding_seconds: tuple[tuple[str, float], ...] = ()
    saturation_active_seconds: tuple[tuple[str, float], ...] = ()
    role_load: tuple[tuple[str, RoleLoadCounters], ...] = ()
    lights_on_shift: LightsOnShiftState | None = None
    climate_loop: ClimateLoopState = field(default_factory=ClimateLoopState)
    energy: EnergyCounters = field(default_factory=EnergyCounters)
    action_hints: ActionHintState = field(default_factory=ActionHintState)
    unmet_demand: UnmetDemandCounters = field(default_factory=UnmetDemandCounters)


@dataclass(frozen=True, slots=True)
class TickSnapshot:
    """Complete immutable input snapshot for a single deterministic engine tick."""

    now_utc: datetime
    local_time: time
    operating_mode: OperatingMode
    targets: EffectivePhaseTargets
    growbox: ZoneEnvironment
    lung_room: ZoneEnvironment | None = None
    outdoor: ZoneEnvironment | None = None
    actuators: tuple[ActuatorStateSnapshot, ...] = ()
    counters: PersistentCounters = field(default_factory=PersistentCounters)
    config: ControllerConfig = field(default_factory=ControllerConfig)
    curing_containers: tuple[CuringContainerSnapshot, ...] = ()
    maintenance_pause_until: datetime | None = None
    inspection_light_until: datetime | None = None
    local_dt: datetime | None = None
    fire_shutdown_latch: FireShutdownLatch | None = None
    outdoor_forecast: OutdoorWeatherForecast | None = None
    lung_room_has_cooler: bool = False
    run_type: RunType = RunType.STANDARD
    in_startup_grace: bool = False


@dataclass(frozen=True, slots=True)
class StabilityBreakdown:
    """Diagnostic decomposition of the current tick's climate stability score."""

    instant_score: float | None
    temp_penalty: float
    vpd_penalty: float
    mold_penalty: float
    limiting_factor: str


@dataclass(frozen=True, slots=True)
class TickResult:
    """Complete deterministic decision output produced by one engine tick."""

    status: ControllerStatus
    reason_key: str
    active_priority: PriorityTier
    commands: tuple[ActuatorCommand, ...]
    safety_events: tuple[SafetyEvent, ...]
    next_wakeup_utc: datetime
    counters: PersistentCounters
    advisor_recommendation: str | None = None
    growbox_metrics: PsychrometricMetrics | None = None
    lung_room_metrics: PsychrometricMetrics | None = None
    lung_room_demand: LungRoomDemand | None = None
    is_lights_on: bool = False
    next_light_transition_utc: datetime | None = None
    planned_commands: tuple[ActuatorCommand, ...] = ()
    drying_equilibrium_reached: bool = False
    active_moisture_intervention: bool = False
    curing_burp_container_ids: tuple[str, ...] = ()
    stability_breakdown: StabilityBreakdown | None = None
    climate_conflict: ClimateConflict | None = None
    limited_actuators: tuple[LimitedActuatorSummary, ...] = ()
    capacity_states: tuple[tuple[str, CapacityState], ...] = ()
    action_hints: tuple[ActionHint, ...] = ()
    completed_lights_on_time: time | None = None
    fire_shutdown_latch: FireShutdownLatch | None = None
    heat_wave_advisory: HeatWaveAdvisory | None = None
