"""TypedDict schemas for Drying and Curing Overview WebSocket payloads."""

from typing import NotRequired, TypedDict

from .common import (
    CuringEquilibriumState,
    CuringJarRhStatus,
    CuringMetricCheckStatus,
    NumberBand,
)


class CuringClimateCheck(TypedDict):
    """Live drying 60/60 climate check chip (temperature or relative humidity)."""

    value: float | None
    band: NumberBand
    unit: str
    status: CuringMetricCheckStatus
    entity_id: NotRequired[str | None]


class CuringDryingPayload(TypedDict):
    """Drying 60/60 equilibrium readiness telemetry inside ``CuringOverviewPayload``."""

    drying_day: int
    typical_days_band: NumberBand
    planned_drying_days: NotRequired[int | None]
    planned_drying_is_custom: NotRequired[bool]
    equilibrium_hours: float
    equilibrium_target_hours: float
    equilibrium_pct: float
    equilibrium_ready: bool
    equilibrium_state: CuringEquilibriumState
    equilibrium_rh_band: NumberBand
    canopy_rh_pct: float | None
    temp_check: CuringClimateCheck
    rh_check: CuringClimateCheck
    equilibrium_entity_id: NotRequired[str | None]


class CuringContainerEntities(TypedDict):
    """Home Assistant entity IDs associated with a curing jar or Grove Bag."""

    humidity: NotRequired[str | None]
    burp_needed: NotRequired[str | None]
    temperature: NotRequired[str | None]


class CuringContainerPayload(TypedDict):
    """Single curing jar or Grove Bag snapshot inside ``CuringOverviewPayload``."""

    container_id: str
    name: str
    humidity_pct: float | None
    temperature_c: float | None
    has_temp_sensor: bool
    target_rh_band: NumberBand
    burp_alert_rh_pct: float
    burp_needed: bool
    rh_status: CuringJarRhStatus
    last_burped_at: NotRequired[str | None]
    rh_raw_pct: NotRequired[float | None]
    rh_calibration_offset: NotRequired[float | None]
    temp_raw_c: NotRequired[float | None]
    temp_calibration_offset: NotRequired[float | None]
    calibration_due: NotRequired[bool]
    entities: CuringContainerEntities


class CuringOverviewPayload(TypedDict):
    """Payload for ``kraut_control/curing_overview``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    phase_day: NotRequired[int]
    operating_mode: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    journal_path: NotRequired[str | None]
    server_now_utc: NotRequired[str]
    drying: NotRequired[CuringDryingPayload | None]
    containers: list[CuringContainerPayload]
    burp_needed_count: NotRequired[int]
    empty_message: NotRequired[str]
