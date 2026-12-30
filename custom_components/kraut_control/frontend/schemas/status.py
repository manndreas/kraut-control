"""TypedDict schemas for Controller Status Telemetry WebSocket payloads."""

from typing import Literal, NotRequired, TypedDict

from .common import (
    ActuatorControlState,
    FireShutdownBannerPayload,
    RunLimitingFactor,
    RunStabilityLevel,
)
from .overview import HeatWaveAdvisoryPayload, OverviewAlertItem


class StatusActuatorChip(TypedDict):
    """Compact live climate/airflow actuator chip for ``kraut-control-status-card``."""

    actuator_id: str
    entity_id: NotRequired[str]
    role: str
    role_label: str
    name: str
    icon: str
    actual_is_on: bool
    actual_label: str
    control_state: ActuatorControlState
    is_unavailable: bool
    is_limited: NotRequired[bool]
    safety_purge_capped: NotRequired[bool]
    at_capacity: NotRequired[bool]
    reason_label: NotRequired[str]


class StatusLungRoomContext(TypedDict):
    """Compact linked Lung-Room intake context for ``kraut-control-status-card``."""

    room_name: str
    temp_c: float | None
    rh_pct: float | None
    moisture_delta_g_m3: float | None
    cooling_feasible: NotRequired[bool | None]
    drying_feasible: NotRequired[bool | None]
    status_entity_id: NotRequired[str | None]
    navigation_path: NotRequired[str | None]


class StatusCarbonFilterAlert(TypedDict):
    """Active carbon-filter replacement alert (>= 95% wear) for ``kraut-control-status-card``."""

    wear_hours: float
    max_hours: float
    wear_pct: float
    status: Literal["replace"]
    severity: Literal["warning", "error"]
    detail: str
    entity_id: NotRequired[str | None]
    navigation_path: NotRequired[str | None]


class StatusDevicesNavSummary(TypedDict):
    """Compact reconciled actuator summary for the ``status-card`` Devices footer."""

    path: str | None
    active_count: int
    paused_count: int
    total_count: int
    fault_count: int


class StatusTelemetryPayload(TypedDict):
    """Payload for ``kraut_control/status_telemetry``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    devices_path: NotRequired[str | None]
    journal_path: NotRequired[str | None]
    settings_path: NotRequired[str | None]
    stability_current_pct: NotRequired[float | None]
    stability_run_avg_pct: NotRequired[float | None]
    stability_level: NotRequired[RunStabilityLevel]
    limiting_factor: NotRequired[RunLimitingFactor]
    stability_entity_id: NotRequired[str | None]
    co2_ppm: NotRequired[int | None]
    co2_unavailable: NotRequired[bool]
    co2_entity_id: NotRequired[str | None]
    live_power_w: NotRequired[float | None]
    live_power_unavailable: NotRequired[bool]
    live_power_entity_id: NotRequired[str | None]
    quiet_hours_active: NotRequired[bool]
    quiet_hours_entity_id: NotRequired[str | None]
    door_open: NotRequired[bool]
    door_entity_id: NotRequired[str | None]
    lung_room: NotRequired[StatusLungRoomContext | None]
    advisor_recommendation: NotRequired[str | None]
    startup_grace_active: NotRequired[bool]
    devices_nav: NotRequired[StatusDevicesNavSummary]
    alerts: NotRequired[list[OverviewAlertItem]]
    fire_shutdown: NotRequired[FireShutdownBannerPayload | None]
    carbon_filter_replace: NotRequired[StatusCarbonFilterAlert | None]
    heat_wave_advisory: NotRequired[HeatWaveAdvisoryPayload]
    actuators: NotRequired[list[StatusActuatorChip]]
    empty_message: NotRequired[str]
