"""TypedDict schemas for Growbox Overview WebSocket payloads."""

from typing import Literal, NotRequired, TypedDict

from .common import (
    ActuatorLimitKind,
    FireShutdownBannerPayload,
    NumberBand,
    OverviewAlertKind,
    OverviewAlertSeverity,
    OverviewMetricStatus,
    OverviewTimerKind,
    RunStabilityLevel,
    RunTypeKind,
)


class OverviewAlertItem(TypedDict):
    """Single active problem alert inside ``GrowboxOverviewPayload``."""

    kind: OverviewAlertKind
    severity: OverviewAlertSeverity
    title: str
    detail: str
    entity_id: NotRequired[str | None]
    navigation_path: NotRequired[str | None]


class OverviewTimerItem(TypedDict):
    """Single active pause, hold, or inspection-light countdown inside ``GrowboxOverviewPayload``."""

    kind: OverviewTimerKind
    ends_at_utc: str
    entity_id: NotRequired[str | None]


type ClimateConflictKind = Literal[
    "cooling_vs_humidifying",
    "heating_vs_dehumidifying",
    "dehumidifying_heat_trap",
    "drying_vs_hot_intake",
    "shared_lung_room_priority",
]


class OverviewLimitedActuatorItem(TypedDict):
    """Relevant active user-limit entry for Status and Overview summary chips."""

    actuator_id: str
    role: str
    role_label: str
    kind: ActuatorLimitKind
    unconstrained_pct: float
    applied_pct: float
    safety_purge_capped: NotRequired[bool]


type OverviewActionHintSeverity = Literal["info", "warning"]

type HeatWaveRecommendationCode = Literal[
    "shift_lights_to_night",
    "pre_cool_lung_room",
    "dim_grow_light",
    "plan_phase_or_harvest_timing",
]


class HeatWaveAdvisoryPayload(TypedDict):
    """Advisory outdoor heat-wave forecast summary for Status and Overview cards."""

    severity: OverviewActionHintSeverity
    start_date: str
    end_date: str
    peak_date: str
    peak_temp_c: float
    threshold_c: float
    excess_c: float
    hot_days_count: int
    days_until_start: int
    cooling_limited: bool
    recommendations: list[HeatWaveRecommendationCode]
    suggested_lights_on_time: str | None
    source_entity_id: str | None
    summary: NotRequired[str]


class OverviewActionHintItem(TypedDict):
    """Advisory live manual action hint entry for Status and Overview chips."""

    code: str
    severity: OverviewActionHintSeverity
    title: str
    detail: str
    since: NotRequired[str]


class OverviewStatusPayload(TypedDict):
    """Controller status, priority tier, and active overrides inside ``GrowboxOverviewPayload``."""

    state: str
    label: str
    reason: str
    priority: NotRequired[str | None]
    climate_conflict: NotRequired[ClimateConflictKind | None]
    limited_actuators: NotRequired[list[OverviewLimitedActuatorItem]]
    action_hints: NotRequired[list[OverviewActionHintItem]]
    heat_wave_advisory: NotRequired[HeatWaveAdvisoryPayload]
    advisor_recommendation: NotRequired[str | None]
    startup_grace_active: NotRequired[bool]
    manual_override_names: NotRequired[list[str]]
    excluded_actuators_count: int
    excluded_actuator_names: list[str]
    timers: list[OverviewTimerItem]


class OverviewMetricPayload(TypedDict):
    """Single target-band classified climate KPI inside ``GrowboxOverviewPayload``."""

    value: float | None
    unit: str
    target_band: NumberBand | None
    hard_max: NotRequired[float | None]
    status: OverviewMetricStatus
    entity_id: NotRequired[str | None]


class OverviewMetricsPayload(TypedDict):
    """Canopy Temperature, Relative Humidity, and Leaf VPD KPIs."""

    temp: OverviewMetricPayload
    rh: OverviewMetricPayload
    vpd: OverviewMetricPayload


class OverviewLightPayload(TypedDict):
    """Compact grow-light photoperiod summary for lit growboxes."""

    is_on: bool
    scheduled_is_on: NotRequired[bool]
    unavailable: bool
    is_dimmable: bool
    level_pct: float | None
    entity_id: NotRequired[str | None]


class OverviewDryingPayload(TypedDict):
    """Compact drying 60/60 equilibrium summary for drying-phase tents."""

    equilibrium_hours: float
    equilibrium_target_hours: float
    equilibrium_ready: bool
    entity_id: NotRequired[str | None]


class OverviewCuringPayload(TypedDict):
    """Compact curing container summary for tents with configured curing jars."""

    container_count: int
    burp_needed_count: int
    min_rh_pct: float | None
    max_rh_pct: float | None
    entity_id: NotRequired[str | None]


class OverviewEntitiesPayload(TypedDict):
    """Home Assistant entity IDs linked to the growbox overview card."""

    status: NotRequired[str | None]
    temp: NotRequired[str | None]
    rh: NotRequired[str | None]
    vpd: NotRequired[str | None]
    operating_mode: NotRequired[str | None]
    growth_phase: NotRequired[str | None]
    stability_score: NotRequired[str | None]


class GrowboxOverviewPayload(TypedDict):
    """Payload for ``kraut_control/growbox_overview``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    navigation_path: NotRequired[str | None]
    devices_path: NotRequired[str | None]
    journal_path: NotRequired[str | None]
    settings_path: NotRequired[str | None]
    field_guide_path: NotRequired[str | None]
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    phase_day: NotRequired[int]
    run_type: NotRequired[RunTypeKind]
    operating_mode: NotRequired[str]
    operating_mode_label: NotRequired[str]
    status: NotRequired[OverviewStatusPayload]
    alerts: NotRequired[list[OverviewAlertItem]]
    fire_shutdown: NotRequired[FireShutdownBannerPayload | None]
    metrics: NotRequired[OverviewMetricsPayload]
    light: NotRequired[OverviewLightPayload | None]
    drying: NotRequired[OverviewDryingPayload | None]
    curing: NotRequired[OverviewCuringPayload | None]
    is_dark_period: NotRequired[bool]
    dark_period_light_leak_guard: NotRequired[bool]
    stability_current_pct: NotRequired[float | None]
    stability_level: NotRequired[RunStabilityLevel | None]
    camera_entity_id: NotRequired[str | None]
    last_snapshot_url: NotRequired[str | None]
    entities: NotRequired[OverviewEntitiesPayload]
    server_now_utc: NotRequired[str]
    empty_message: NotRequired[str]
