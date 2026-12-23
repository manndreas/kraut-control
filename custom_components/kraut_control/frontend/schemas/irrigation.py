"""TypedDict schemas for Irrigation Overview WebSocket payloads."""

from typing import NotRequired, TypedDict

from .common import (
    IrrigationMetricStatus,
    IrrigationPulseCapReason,
    IrrigationSeverity,
    NumberBand,
)


class IrrigationMetricReading(TypedDict):
    """Single optional reservoir telemetry reading (EC, pH, or water temperature)."""

    value: float | None
    min: float
    max: float
    unit: str
    status: IrrigationMetricStatus
    entity_id: NotRequired[str | None]


class IrrigationZoneEntities(TypedDict):
    """Home Assistant entity IDs associated with an irrigation zone."""

    status: NotRequired[str | None]
    soil_moisture: NotRequired[str | None]
    daily_runtime: NotRequired[str | None]
    lockout: NotRequired[str | None]
    nutrient_drift: NotRequired[str | None]
    water_now: NotRequired[str | None]
    reset_lockout: NotRequired[str | None]
    actuator: NotRequired[str | None]


class IrrigationZonePayload(TypedDict):
    """Single irrigation zone snapshot inside ``IrrigationOverviewPayload``."""

    zone_id: str
    name: str
    substrate: str
    substrate_label: str
    mode: str
    mode_label: str
    status: str
    status_label: str
    severity: IrrigationSeverity
    is_locked: bool
    lockout_reason: NotRequired[str | None]
    lockout_condition_active: NotRequired[bool]
    is_pulsing: bool
    is_soaking: bool
    pulse_ends_at_iso: NotRequired[str | None]
    soak_until_iso: NotRequired[str | None]
    last_watered_iso: NotRequired[str | None]
    next_interval_at_iso: str | None
    pulses_in_cycle: int
    advisor_recommendation: NotRequired[str | None]
    has_vwc_sensor: bool
    vwc_pct: float | None
    vwc_unavailable: bool
    target_vwc_band: NumberBand
    custom_vwc_override: NotRequired[bool]
    daily_runtime_s: float
    daily_max_s: float
    daily_budget_pct: float
    pulse_seconds: float
    effective_pulse_seconds: float
    pulse_cap_reason: NotRequired[IrrigationPulseCapReason | None]
    interval_hours: float
    nutrient_drift: bool
    reservoir_empty: bool
    leak_detected: bool
    leak_sensor_unavailable: bool
    actuator_unavailable: NotRequired[bool]
    actuator_excluded: NotRequired[bool]
    ec: NotRequired[IrrigationMetricReading | None]
    ph: NotRequired[IrrigationMetricReading | None]
    water_temp: NotRequired[IrrigationMetricReading | None]
    entities: IrrigationZoneEntities
    can_water_now: bool
    can_reset_lockout: bool


class IrrigationOverviewPayload(TypedDict):
    """Payload for ``kraut_control/irrigation_overview``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    operating_mode: NotRequired[str]
    operating_mode_entity_id: NotRequired[str | None]
    phase_entity_id: NotRequired[str | None]
    server_now_utc: NotRequired[str]
    zones: list[IrrigationZonePayload]
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]
