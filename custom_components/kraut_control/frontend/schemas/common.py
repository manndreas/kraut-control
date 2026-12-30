"""Shared primitive type aliases and cross-widget TypedDicts for KrautControl WS schemas."""

from typing import Literal, NotRequired, TypedDict

type NumberBand = tuple[float, float]
type FieldGuideTabKey = Literal[
    "diagnostics",
    "ai_check",
    "calculators",
    "targets",
    "setup",
    "chapters",
]
type LightCycleMode = Literal["normal", "continuous_dark", "continuous_light"]
type ActuatorControlState = Literal[
    "active",
    "excluded",
    "manual_hold",
    "advisor",
    "standby",
    "unavailable",
    "mode_conflict",
]
type ActuatorScope = Literal["tent", "irrigation", "lung_room"]
type ActuatorLimitKind = Literal[
    "user_max",
    "user_min",
    "quiet_hours",
    "drying_cap",
    "lung_room_cap",
    "light_max",
    "light_min_dim",
]
type ActuatorCapacityState = Literal["ok", "at_capacity", "user_limited", "idle_overshoot"]
type SensorPlacementKind = Literal[
    "canopy",
    "upper",
    "lower",
    "controller_probe",
    "monitor_only",
]
type ClimateProbeMetric = Literal["temp", "rh"]
type CalibrationSensorScope = Literal["tent", "ir_leaf", "lung_room", "curing"]


class CalibrationSensorInfo(TypedDict):
    """Bound climate sensor with raw/calibrated telemetry and offset metadata."""

    entity_id: str
    name: str
    metric: ClimateProbeMetric
    scope: CalibrationSensorScope
    scope_label: str
    raw_value: float | None
    calibrated_value: float | None
    offset: float | None
    calibrated_at: str | None
    calibration_due: bool
    age_days: int | None
    is_unavailable: bool
    is_stale: bool
    is_implausible: NotRequired[bool]
    plausibility_reason_label: NotRequired[str]
    unit: str
    min_offset: float
    max_offset: float
    shared_tents: NotRequired[list[str]]


type ClimateTargetsScope = Literal["growbox", "lung_room"]
type JournalMediaSource = Literal["camera", "upload"]
type JournalRunStatus = Literal["active", "completed"]
type TransitionAction = Literal["on", "off"]
type IrrigationSeverity = Literal["ok", "active", "info", "warning", "error"]
type IrrigationMetricStatus = Literal["ok", "low", "high", "unavailable"]
type IrrigationPulseCapReason = Literal["budget", "watchdog"]
type CuringEquilibriumState = Literal[
    "ready",
    "holding",
    "paused_intervention",
    "reset_high_rh",
    "waiting_rh",
    "unavailable",
]
type CuringJarRhStatus = Literal[
    "burp_needed",
    "elevated",
    "in_band",
    "dry",
    "too_dry",
    "unavailable",
]
type CuringMetricCheckStatus = Literal["ok", "low", "high", "unavailable"]
type RunStabilityLevel = Literal["good", "warn", "poor", "unknown"]
type RunLimitingFactor = Literal[
    "optimal",
    "temperature",
    "vpd",
    "humidity",
    "mold_risk",
    "humidity_ceiling",
    "sensor_unavailable",
]
type RunCarbonFilterStatus = Literal["ok", "warning", "replace"]
type RunCarbonFilterSeverity = Literal["ok", "warning", "error"]
type RunTypeKind = Literal["standard", "mother"]


class RunMotherOption(TypedDict):
    """Selectable active mother-plant growbox option for clone lineage linking."""

    entry_id: str
    run_id: str
    growbox: str
    display_name: str
    cultivar: NotRequired[str | None]
    label: str


type RunForecastMethod = Literal[
    "light_index",
    "phase_history",
    "dim_curve",
    "actual_final",
    "rolling_30d",
]
type LightsOnShiftDirection = Literal["later", "earlier"]
type RunPhasePlanStatus = Literal["completed", "active", "upcoming"]
type HarvestReferenceBasis = Literal["flower_day", "total_day"]
type HarvestWindowStatus = Literal["early", "in_window", "past_window"]
type TrichomeStage = Literal["none", "immature", "approaching", "peak_window", "late_amber"]
type HarvestSlotPreference = Literal["any_time", "end_of_dark_period"]
type DryingReadinessStatus = Literal[
    "ready",
    "warm",
    "humid",
    "dry",
    "cold",
    "no_lung_room",
    "unavailable",
]
type OverviewMetricStatus = Literal[
    "in_range", "below", "above", "above_ceiling", "unavailable", "neutral"
]
type OverviewAlertSeverity = Literal["error", "warning", "info"]
type OverviewAlertKind = Literal[
    "fire_shutdown",
    "dark_period_light_leak",
    "device_fault",
    "condensation_risk",
    "lung_room_mold_risk",
    "irrigation_lockout",
    "leak_sensor_unavailable",
    "reservoir_nutrient_drift",
    "sensor_degraded",
    "curing_burp_needed",
    "carbon_filter_replace",
]
type FireShutdownOriginZoneKind = Literal["growbox", "lung_room", "sibling_growbox"]


class FireShutdownBannerPayload(TypedDict):
    """Active P0 fire shutdown banner payload for Status and Overview cards."""

    active: bool
    triggered_at_utc: str | None
    origin_zone: FireShutdownOriginZoneKind
    triggered_by_names: list[str]
    active_alarm_names: list[str]
    unavailable_detector_names: list[str]
    can_acknowledge: bool
    requires_unavailable_confirm: bool
    is_admin: bool
    entity_id: NotRequired[str | None]


class AcknowledgeFireShutdownPayload(TypedDict):
    """Response payload for ``kraut_control/acknowledge_fire_shutdown``."""

    acknowledged: bool


type OverviewTimerKind = Literal["maintenance_pause", "manual_hold", "inspection_light"]
type CameraCaptureBlockReason = Literal["dark_period_flowering", "dark_period"]
type CameraViewMode = Literal["auto", "live"]
