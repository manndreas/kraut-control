"""TypedDict schemas for Light Cycle and Actuator Overview WebSocket payloads."""

from typing import NotRequired, TypedDict

from .common import (
    ActuatorCapacityState,
    ActuatorControlState,
    ActuatorLimitKind,
    ActuatorScope,
    CalibrationSensorScope,
    ClimateProbeMetric,
    LightCycleMode,
    LightsOnShiftDirection,
    SensorPlacementKind,
    TransitionAction,
)


class LightsOnShiftPayload(TypedDict):
    """Active gradual daily ``lights_on_time`` shift summary."""

    start_time: str
    current_time: str
    target_time: str
    max_minutes_per_day: int
    direction: LightsOnShiftDirection
    completed_steps: int
    total_steps: int


class LightCyclePayload(TypedDict):
    """Payload for ``kraut_control/light_cycle``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    genetics_type: NotRequired[str | None]
    has_grow_light: NotRequired[bool]
    grow_light_entity_id: NotRequired[str | None]
    is_dimmable: NotRequired[bool]
    status_entity_id: NotRequired[str | None]
    phase_entity_id: NotRequired[str | None]
    next_transition_entity_id: NotRequired[str | None]
    quiet_hours_entity_id: NotRequired[str | None]
    mode: NotRequired[LightCycleMode]
    is_lights_on: NotRequired[bool]
    actual_light_is_on: NotRequired[bool | None]
    actual_light_unavailable: NotRequired[bool]
    current_light_pct: NotRequired[float | None]
    current_light_power_w: NotRequired[float | None]
    light_power_sensor_entity_id: NotRequired[str | None]
    lights_on_time: NotRequired[str]
    lights_off_time: NotRequired[str | None]
    lights_on_minutes: NotRequired[float]
    hours_on: NotRequired[float]
    effective_hours_on: NotRequired[float]
    hours_off: NotRequired[float]
    next_transition_utc: NotRequired[str | None]
    next_transition_local: NotRequired[str | None]
    next_transition_action: NotRequired[TransitionAction | None]
    minutes_until_transition: NotRequired[float | None]
    sunrise_ramp_minutes: NotRequired[float]
    sunset_ramp_minutes: NotRequired[float]
    pre_dark_purge_minutes: NotRequired[float]
    in_pre_dark_purge: NotRequired[bool]
    quiet_hours_enabled: NotRequired[bool]
    quiet_hours_active_now: NotRequired[bool]
    quiet_hours_start: NotRequired[str]
    quiet_hours_end: NotRequired[str]
    quiet_hours_start_minutes: NotRequired[float]
    quiet_hours_end_minutes: NotRequired[float]
    dark_period_light_leak_guard: NotRequired[bool]
    inspection_light_active: NotRequired[bool]
    thermal_dimming_active: NotRequired[bool]
    thermal_shutoff_active: NotRequired[bool]
    lights_on_shift: NotRequired[LightsOnShiftPayload | None]
    server_now_utc: NotRequired[str]
    server_local_minutes: NotRequired[float]
    empty_message: NotRequired[str]


class ActuatorLimitInfo(TypedDict):
    """User-configured bound constraining an actuator command."""

    kind: ActuatorLimitKind
    unconstrained_pct: float
    applied_pct: float
    safety_purge_capped: NotRequired[bool]
    relevant: NotRequired[bool]
    setting_entity_id: NotRequired[str | None]


class ActuatorOverviewDevice(TypedDict):
    """Single regulated actuator row in ``ActuatorOverviewPayload``."""

    actuator_id: str
    entity_id: NotRequired[str]
    name: str
    scope: ActuatorScope
    scope_label: str
    role: str
    role_label: str
    icon: str
    actual_is_on: bool
    actual_label: str
    is_unavailable: bool
    has_command: bool
    is_converged: NotRequired[bool]
    target_turn_on: bool | None
    target_label: str
    target_hint: NotRequired[str | None]
    priority: str | None
    reason_key: str | None
    reason_label: str
    control_state: ActuatorControlState
    control_state_label: str
    excluded: bool
    excluded_until: str | None
    manual_hold_until: str | None
    power_w: float | None
    power_sensor_entity_id: NotRequired[str | None]
    mode_select_entity_id: NotRequired[str | None]
    power_switch_entity_id: NotRequired[str | None]
    power_switch_is_on: NotRequired[bool | None]
    extract_entity_id: NotRequired[str | None]
    limit: NotRequired[ActuatorLimitInfo | None]
    capacity_state: NotRequired[ActuatorCapacityState]


class ActuatorOverviewSensor(TypedDict):
    """Single configured tent climate probe with placement in Devices & Control."""

    entity_id: str
    name: str
    metric: ClimateProbeMetric
    placement: SensorPlacementKind
    placement_label: str
    is_control: bool
    value_label: str
    is_unavailable: bool
    is_stale: NotRequired[bool]
    is_implausible: NotRequired[bool]
    plausibility_reason: NotRequired[str | None]
    plausibility_reason_label: NotRequired[str | None]
    raw_value_label: NotRequired[str | None]
    calibration_offset_label: NotRequired[str | None]
    calibrated_at: NotRequired[str | None]
    calibration_due: NotRequired[bool]
    scope: NotRequired[CalibrationSensorScope]
    scope_label: NotRequired[str]


class ActuatorOverviewPayload(TypedDict):
    """Payload for ``kraut_control/actuator_overview``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    operating_mode: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    lung_room_status_entity_id: NotRequired[str | None]
    devices_path: NotRequired[str | None]
    settings_path: NotRequired[str | None]
    field_guide_path: NotRequired[str | None]
    excluded_count: NotRequired[int]
    manual_hold_count: NotRequired[int]
    server_now_utc: NotRequired[str]
    devices: list[ActuatorOverviewDevice]
    sensors: NotRequired[list[ActuatorOverviewSensor]]
    empty_message: NotRequired[str]
