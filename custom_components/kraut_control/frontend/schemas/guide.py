"""TypedDict schemas for Field Guide and Phase Tip WebSocket payloads."""

from typing import Literal, NotRequired, TypedDict

from .common import (
    CalibrationSensorInfo,
    FieldGuideTabKey,
    NumberBand,
    OverviewAlertKind,
    OverviewAlertSeverity,
)


class PhaseReference(TypedDict):
    """Reference target band for a single growth phase."""

    phase: str
    names: NotRequired[dict[str, str]]
    photoperiod_h: float
    autoflower_h: NotRequired[float]
    day_temp_c: NumberBand
    night_temp_c: NumberBand
    target_rh_pct: NumberBand
    unclipped_rh_pct: NotRequired[NumberBand]
    akf_rh_cap_active: NotRequired[bool]
    hard_max_rh_pct: float
    unclipped_hard_max_rh_pct: NotRequired[float]
    leaf_vpd_kpa: NumberBand | None
    dli_mol_m2_d: NumberBand | None
    ppfd_18h: NumberBand | None
    ppfd_auto: NotRequired[NumberBand | None]
    ppfd_12h: NumberBand | None
    dew_point_spread_c: float
    default_light_pct: float


class SubstrateLocaleFields(TypedDict):
    """Localized substrate reference ranges."""

    ph_range: NotRequired[str]
    ec_veg: NotRequired[str]
    ec_flower: NotRequired[str]


class SubstrateReference(TypedDict):
    """Reference irrigation and substrate parameters."""

    substrate: str
    names: NotRequired[dict[str, str]]
    veg_vwc_pct: NumberBand
    flower_vwc_pct: NumberBand
    pulse_seconds: float
    soak_minutes: float
    lights_on_delay_min: float
    lights_off_cutoff_min: float
    i18n: NotRequired[dict[str, SubstrateLocaleFields]]


class TentZoneEntityRef(TypedDict):
    """Irrigation zone entity references for a tent."""

    name: str
    substrate: str
    vwc: NotRequired[str | None]
    ec: NotRequired[str | None]
    ph: NotRequired[str | None]
    water_temp: NotRequired[str | None]


class TentJarEntityRef(TypedDict):
    """Curing container entity references for a tent."""

    name: str
    rh: NotRequired[str | None]
    burp_threshold: NotRequired[float]


class TentEntities(TypedDict):
    """Home Assistant entity IDs associated with a growbox."""

    status: NotRequired[str | None]
    phase: NotRequired[str | None]
    temp: NotRequired[str | None]
    rh: NotRequired[str | None]
    vpd: NotRequired[str | None]
    dp_spread: NotRequired[str | None]
    condensation_risk: NotRequired[str | None]
    dli: NotRequired[str | None]
    ppfd: NotRequired[str | None]
    drying_eq: NotRequired[str | None]
    room_temp: NotRequired[str | None]
    room_rh: NotRequired[str | None]
    zones: NotRequired[list[TentZoneEntityRef]]
    jars: NotRequired[list[TentJarEntityRef]]


class TentTargets(TypedDict):
    """Effective target ranges for a growbox."""

    day_temp_c: NotRequired[NumberBand | None]
    night_temp_c: NotRequired[NumberBand | None]
    rh_pct: NotRequired[NumberBand | None]
    max_rh_pct: NotRequired[float]
    vpd_kpa: NotRequired[NumberBand | None]
    dli: NotRequired[NumberBand]
    ppfd: NotRequired[NumberBand]
    dp_spread_c: NotRequired[float]
    hours_on: NotRequired[float]


class LiveTelemetrySnapshot(TypedDict):
    """Latest numeric telemetry snapshot for Field Guide calculators."""

    air_temp_c: NotRequired[float]
    rh_pct: NotRequired[float]
    leaf_offset_c: NotRequired[float]
    ppfd: NotRequired[float]
    hours_on: NotRequired[float]
    room_temp_c: NotRequired[float]
    room_rh_pct: NotRequired[float]


class LastAiCheckInfo(TypedDict):
    """Summary of the most recently saved AI Grow Check journal entry for a tent."""

    entry_id: str
    timestamp_utc: str
    run_day: int
    title: NotRequired[str | None]
    content: str


class TentContext(TypedDict):
    """Per-growbox context embedded in Field Guide payloads."""

    entry_id: NotRequired[str]
    name: str
    phase: NotRequired[str]
    genetics: NotRequired[str]
    autoflower_hours_on: NotRequired[float]
    carbon_filter_installed: NotRequired[bool]
    propagation_dome_used: NotRequired[bool]
    substrates: NotRequired[list[str]]
    is_lights_on: NotRequired[bool]
    day_leaf_offset_c: NotRequired[float]
    night_leaf_offset_c: NotRequired[float]
    ai_task_entity: NotRequired[str | None]
    ai_sections: NotRequired[list[str]]
    camera_count: NotRequired[int]
    can_capture_snapshot_now: NotRequired[bool]
    dark_period_light_leak_guard: NotRequired[bool]
    journal_view_path: NotRequired[str | None]
    last_ai_check: NotRequired[LastAiCheckInfo | None]
    targets: NotRequired[TentTargets]
    entities: NotRequired[TentEntities]
    snapshot: NotRequired[LiveTelemetrySnapshot]
    calibration_sensors: NotRequired[list[CalibrationSensorInfo]]


class DeviationLocaleItem(TypedDict):
    """Localized deviation explanation."""

    label: NotRequired[str]
    recommended: NotRequired[str]
    configured: NotRequired[str]
    source: NotRequired[str]


class DeviationRecord(TypedDict):
    """Custom-recipe / offset deviation record."""

    key: str
    i18n: NotRequired[dict[str, DeviationLocaleItem]]


class ActiveEntrySummary(TypedDict):
    """Active growbox summary for Field Guide Targets tab."""

    entry_id: NotRequired[str]
    name: str
    phase: str
    substrates: NotRequired[list[str]]
    deviations: NotRequired[list[DeviationRecord]]


class SetupCapabilityItem(TypedDict):
    """Single hardware capability row in Setup Advisor."""

    subsystem: NotRequired[str]
    label: NotRequired[str]
    tier: NotRequired[str]
    tier_code: NotRequired[str]
    tier_label: NotRequired[str]
    importance: NotRequired[str]
    importance_label: NotRequired[str]
    detail: NotRequired[str]
    advisor_status: NotRequired[str]
    advisor_status_label: NotRequired[str]
    recommendation_code: NotRequired[str | None]


class SetupRecommendationItem(TypedDict):
    """Single upgrade recommendation in Setup Advisor."""

    code: NotRequired[str]
    priority: NotRequired[str]
    title: NotRequired[str]
    reason: NotRequired[str]


class SetupAdvisorLocaleData(TypedDict):
    """Localized Setup Advisor sections."""

    setup_stage_label: NotRequired[str]
    capabilities: NotRequired[list[SetupCapabilityItem]]
    recommendations: NotRequired[list[SetupRecommendationItem]]


class SetupAdvisorReport(TypedDict):
    """Setup Advisor evaluation report for a growbox."""

    entry_id: NotRequired[str]
    growbox: str
    active_phase: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    setup_stage: NotRequired[str]
    observed_hours: NotRequired[float]
    warmup_hours: NotRequired[float]
    warmup_complete: NotRequired[bool]
    i18n: NotRequired[dict[str, SetupAdvisorLocaleData]]
    # Top-level fallbacks support single-locale/legacy configs when ``i18n`` is absent.
    capabilities: NotRequired[list[SetupCapabilityItem]]
    recommendations: NotRequired[list[SetupRecommendationItem]]
    setup_stage_label: NotRequired[str]


class FieldGuideConfig(TypedDict):
    """Payload for ``kraut_control/field_guide_config`` and Lovelace card config."""

    type: NotRequired[str]
    language: NotRequired[str]
    available_locales: NotRequired[list[str]]
    locale_base_url: NotRequired[str]
    docs_base_url: NotRequired[str]
    hardware_recipes_url: NotRequired[str]
    settings_view_path: NotRequired[str | None]
    is_admin: NotRequired[bool]
    initial_tab: NotRequired[FieldGuideTabKey]
    growbox: NotRequired[str]
    active_phase: NotRequired[str]
    active_substrate: NotRequired[str]
    active_genetics: NotRequired[str]
    autoflower_hours_on: NotRequired[float]
    active_entries: NotRequired[list[ActiveEntrySummary]]
    live_telemetry: NotRequired[LiveTelemetrySnapshot]
    tent_contexts: NotRequired[list[TentContext]]
    setup_advisor: NotRequired[list[SetupAdvisorReport]]
    phases: NotRequired[list[PhaseReference]]
    substrates: NotRequired[list[SubstrateReference]]
    grid_options: NotRequired[dict[str, str | int]]


class PhaseTipTarget(TypedDict):
    """Single structured target metric in ``PhaseTipPayload``."""

    key: Literal["temp", "rh", "vpd", "dli"]
    label: str
    value: str
    detail: NotRequired[str]


class PhaseTipDeviation(TypedDict):
    """Single target deviation row in ``PhaseTipPayload``."""

    label: str
    configured: str
    recommended: str
    source: str


class PhaseTipSubstrateNote(TypedDict):
    """Substrate watering hint in ``PhaseTipPayload``."""

    label: str
    name: str
    vwc_band: str
    tip: str


class StatusAlertConfigPayload(TypedDict):
    """Reactive alert descriptor hydrated for standalone ``kraut-control-status-card``."""

    entity: str
    kind: NotRequired[OverviewAlertKind]
    severity: NotRequired[OverviewAlertSeverity]
    name: NotRequired[str]
    context: NotRequired[str]
    icon: NotRequired[str]
    detail_attribute: NotRequired[str]
    navigation_path: NotRequired[str]
    active_state: NotRequired[str]
    above: NotRequired[float]
    error_above: NotRequired[float]


class PhaseTipPayload(TypedDict):
    """Payload for ``kraut_control/phase_tip``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    phase: NotRequired[str]
    phase_entity_id: NotRequired[str | None]
    status_entity_id: NotRequired[str | None]
    resume_entity_id: NotRequired[str | None]
    maintenance_pause_ends_entity_id: NotRequired[str | None]
    manual_hold_ends_entity_id: NotRequired[str | None]
    status_alerts: NotRequired[list[StatusAlertConfigPayload]]
    heading: str
    phase_title: NotRequired[str]
    custom_recipe_name: NotRequired[str | None]
    targets_label: NotRequired[str]
    targets: NotRequired[list[PhaseTipTarget]]
    deviates_label: NotRequired[str]
    rec_short: NotRequired[str]
    deviations: NotRequired[list[PhaseTipDeviation]]
    tips: NotRequired[list[str]]
    substrate_tips: NotRequired[list[PhaseTipSubstrateNote]]
    chapter_label: NotRequired[str]
    chapter_url: NotRequired[str]
    field_guide_path: NotRequired[str | None]
    empty_message: NotRequired[str]
