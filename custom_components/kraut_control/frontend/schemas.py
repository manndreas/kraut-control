"""TypedDict schemas for KrautControl WebSocket API payloads.

Single source of truth for the Python <-> TypeScript WebSocket contract.
Run ``python tools/generate_ws_types.py`` (or ``make ws-types``) after editing
any schema here to regenerate ``frontend/src/generated/ws_types.ts``.
"""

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
type ActuatorCapabilityKind = Literal["binary", "variable", "humidity", "temperature"]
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
type JournalTimelineKind = Literal["phase", "journal", "snapshot"]
type JournalRunStatus = Literal["active", "completed"]
type TransitionAction = Literal["on", "off"]
type IrrigationSeverity = Literal["ok", "active", "info", "warning", "error"]
type IrrigationVwcStatus = Literal["in_band", "dry", "wet", "unavailable", "none"]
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
type RunForecastMethod = Literal["light_index", "phase_history", "dim_curve", "actual_final"]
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
type OverviewTimerKind = Literal["maintenance_pause", "manual_hold", "inspection_light"]
type CameraCaptureBlockReason = Literal["dark_period_flowering", "dark_period"]
type CameraViewMode = Literal["auto", "live"]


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
    label: NotRequired[str]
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

    day_temp_c: NotRequired[NumberBand]
    night_temp_c: NotRequired[NumberBand]
    rh_pct: NotRequired[NumberBand]
    max_rh_pct: NotRequired[float]
    vpd_kpa: NotRequired[NumberBand]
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
    """Summary of the most recently saved AI Grow Check journal entry for a tent (#32)."""

    entry_id: str
    timestamp_utc: str
    run_day: int
    text: str


class TentContext(TypedDict):
    """Per-growbox context embedded in Field Guide payloads."""

    entry_id: NotRequired[str]
    name: str
    phase: NotRequired[str]
    genetics: NotRequired[str]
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
    observed_pct: NotRequired[float]


class SetupAdvisorLocaleData(TypedDict):
    """Localized Setup Advisor sections."""

    setup_stage_label: NotRequired[str]
    capabilities: NotRequired[list[SetupCapabilityItem]]
    recommendations: NotRequired[list[SetupRecommendationItem]]


class SetupAdvisorReport(TypedDict):
    """Setup Advisor evaluation report for a growbox."""

    growbox: str
    active_phase: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    setup_stage: NotRequired[str]
    observed_hours: NotRequired[float]
    warmup_hours: NotRequired[float]
    warmup_complete: NotRequired[bool]
    i18n: NotRequired[dict[str, SetupAdvisorLocaleData]]
    capabilities: NotRequired[list[SetupCapabilityItem]]
    recommendations: NotRequired[list[SetupRecommendationItem]]
    setup_stage_label: NotRequired[str]


class FieldGuideConfig(TypedDict):
    """Payload for ``kraut_control/field_guide_config``."""

    type: NotRequired[str]
    language: NotRequired[str]
    available_locales: NotRequired[list[str]]
    locale_base_url: NotRequired[str]
    docs_base_url: NotRequired[str]
    hardware_recipes_url: NotRequired[str]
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


class PhaseTipPayload(TypedDict):
    """Payload for ``kraut_control/phase_tip``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    phase: NotRequired[str]
    phase_entity_id: NotRequired[str | None]
    status_entity_id: NotRequired[str | None]
    heading: str
    phase_title: NotRequired[str]
    custom_recipe_name: NotRequired[str | None]
    targets_label: NotRequired[str]
    targets_summary: NotRequired[str]
    targets: NotRequired[list[PhaseTipTarget]]
    deviates_label: NotRequired[str]
    rec_short: NotRequired[str]
    deviations: NotRequired[list[PhaseTipDeviation]]
    tips: NotRequired[list[str]]
    substrate_tips: NotRequired[list[PhaseTipSubstrateNote]]
    chapter_label: NotRequired[str]
    chapter_url: NotRequired[str]
    field_guide_path: NotRequired[str]
    markdown: NotRequired[str]
    empty_message: NotRequired[str]


class LightsOnShiftPayload(TypedDict):
    """Active gradual daily ``lights_on_time`` shift summary (#37)."""

    start_time: str
    current_time: str
    target_time: str
    max_minutes_per_day: int
    direction: LightsOnShiftDirection
    completed_steps: int
    total_steps: int
    next_step_at_utc: NotRequired[str | None]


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
    lights_off_minutes: NotRequired[float | None]
    hours_on: NotRequired[float]
    hours_off: NotRequired[float]
    lock_light_off: NotRequired[bool]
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
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


class ActuatorLimitInfo(TypedDict):
    """User-configured bound constraining an actuator command (#25)."""

    kind: ActuatorLimitKind
    unconstrained_pct: float
    applied_pct: float
    safety_purge_capped: NotRequired[bool]
    relevant: NotRequired[bool]
    setting_entity_id: NotRequired[str | None]


class ActuatorOverviewDevice(TypedDict):
    """Single regulated actuator row in ``ActuatorOverviewPayload``."""

    actuator_id: str
    name: str
    scope: ActuatorScope
    scope_label: str
    role: str
    role_label: str
    icon: str
    capability_kind: NotRequired[ActuatorCapabilityKind]
    actual_is_on: bool
    actual_level_pct: float | None
    actual_label: str
    is_unavailable: bool
    has_command: bool
    is_converged: NotRequired[bool]
    target_turn_on: bool | None
    target_level_pct: float | None
    target_preset_mode: str | None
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
    is_composite_ventilation: NotRequired[bool]
    extract_entity_id: NotRequired[str | None]
    supply_level_pct: NotRequired[float | None]
    extract_level_pct: NotRequired[float | None]
    target_supply_pct: NotRequired[float | None]
    target_extract_pct: NotRequired[float | None]
    limit: NotRequired[ActuatorLimitInfo | None]
    capacity_state: NotRequired[ActuatorCapacityState]


class ActuatorOverviewSensor(TypedDict):
    """Single configured tent climate probe with placement in Devices & Control (#23)."""

    entity_id: str
    name: str
    metric: ClimateProbeMetric
    placement: SensorPlacementKind
    placement_label: str
    is_control: bool
    value_label: str
    is_unavailable: bool
    is_stale: NotRequired[bool]


class ActuatorOverviewPayload(TypedDict):
    """Payload for ``kraut_control/actuator_overview``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    operating_mode: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    lung_room_name: NotRequired[str | None]
    lung_room_status_entity_id: NotRequired[str | None]
    excluded_count: NotRequired[int]
    manual_hold_count: NotRequired[int]
    server_now_utc: NotRequired[str]
    devices: list[ActuatorOverviewDevice]
    sensors: NotRequired[list[ActuatorOverviewSensor]]
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


class JournalCategoryMeta(TypedDict):
    """Journal category metadata."""

    id: str
    label: str
    icon: str


class JournalPhaseSegment(TypedDict):
    """Recorded lifecycle phase segment for a grow run."""

    phase: str
    phase_label: str
    started_at: str
    ended_at: str | None
    duration_days: int | None
    custom_recipe_name: NotRequired[str | None]


class JournalRunSummary(TypedDict):
    """Run metadata and KPI summary in ``JournalPayload``."""

    run_id: str
    selector: str
    run_number: int
    run_name: str | None
    display_name: NotRequired[str]
    status: JournalRunStatus
    active_phase: str | None
    active_phase_label: str | None
    genetics_type: str | None
    cultivar: NotRequired[str | None]
    breeder: NotRequired[str | None]
    plant_count: NotRequired[int | None]
    substrate_note: NotRequired[str | None]
    dry_yield_grams: NotRequired[float | None]
    yield_grams_per_kwh: NotRequired[float | None]
    expected_harvest_day: NotRequired[int | None]
    harvest_slot_preference: NotRequired[HarvestSlotPreference]
    started_at: str | None
    finished_at: str | None
    total_days: int
    flower_days: int
    drying_days: NotRequired[int | None]
    total_energy_kwh: float
    estimated_cost: float | None
    currency: str | None
    average_stability_score: float | None
    journal_count: int
    snapshot_count: int
    has_timelapse: bool
    timelapse_url: str | None
    timelapse_generate_url: NotRequired[str | None]
    export_zip_url: NotRequired[str | None]
    notes: str | None


class JournalCameraMeta(TypedDict):
    """Configured or historical camera metadata in ``JournalPayload`` (#24)."""

    entity_id: str
    label: str
    slug: str
    is_primary: bool
    snapshot_count: int
    has_timelapse: bool
    timelapse_url: str | None
    timelapse_generate_url: NotRequired[str | None]


class JournalSnapshotItem(TypedDict):
    """Camera snapshot entry in ``JournalPayload``."""

    captured_at: str
    file_path: str
    image_url: str | None
    run_day: int
    phase: str
    phase_label: str
    phase_day: int
    slot_key: str | None
    canopy_temp_c: float | None
    canopy_rh_pct: float | None
    leaf_vpd_kpa: float | None
    camera_id: NotRequired[str | None]
    camera_label: NotRequired[str | None]
    note: NotRequired[str | None]
    starred: NotRequired[bool]
    exclude_from_timelapse: NotRequired[bool]


class JournalAiMetadata(TypedDict):
    """Structured AI provenance metadata attached to an ``ai_check`` journal item (#32)."""

    source: Literal["ai"]
    ai_task_entity: NotRequired[str | None]
    language: NotRequired[str | None]
    focus: NotRequired[str | None]
    included_sections: NotRequired[list[str]]
    camera_attached: NotRequired[bool]
    user_photos_attached: NotRequired[int]
    turn_count: NotRequired[int]


class JournalTrichomeReading(TypedDict):
    """Structured trichome maturity percentages attached to a journal entry (#29)."""

    clear_pct: int
    cloudy_pct: int
    amber_pct: int


class JournalTimelineItem(TypedDict):
    """Merged chronological phase, journal note, or snapshot item."""

    id: str
    kind: JournalTimelineKind
    timestamp_utc: str
    entry_id: NotRequired[str]
    run_day: NotRequired[int]
    phase: str
    phase_label: str
    phase_day: NotRequired[int]
    duration_days: NotRequired[int | None]
    ended_at: NotRequired[str | None]
    custom_recipe_name: NotRequired[str | None]
    category: NotRequired[str]
    category_label: NotRequired[str]
    category_icon: NotRequired[str]
    text: NotRequired[str]
    body: NotRequired[str | None]
    ai_metadata: NotRequired[JournalAiMetadata | None]
    trichome_reading: NotRequired[JournalTrichomeReading | None]
    slot_key: NotRequired[str | None]
    canopy_temp_c: NotRequired[float | None]
    canopy_rh_pct: NotRequired[float | None]
    leaf_vpd_kpa: NotRequired[float | None]
    file_path: NotRequired[str | None]
    snapshot_path: NotRequired[str | None]
    snapshot_paths: NotRequired[list[str]]
    image_url: NotRequired[str | None]
    image_urls: NotRequired[list[str]]
    camera_id: NotRequired[str | None]
    camera_label: NotRequired[str | None]
    note: NotRequired[str | None]
    starred: NotRequired[bool]
    exclude_from_timelapse: NotRequired[bool]


class JournalPayload(TypedDict):
    """Payload for ``kraut_control/journal``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    phase_entity_id: NotRequired[str | None]
    has_camera: NotRequired[bool]
    cameras: NotRequired[list[JournalCameraMeta]]
    is_lights_on: NotRequired[bool]
    dark_period_light_leak_guard: NotRequired[bool]
    can_capture_snapshot_now: NotRequired[bool]
    has_latest_snapshot: NotRequired[bool]
    timelapse_enabled: NotRequired[bool]
    runs: list[JournalRunSummary]
    selected_run: NotRequired[JournalRunSummary]
    export_zip_url: NotRequired[str | None]
    export_zip_all_url: NotRequired[str | None]
    phases: NotRequired[list[JournalPhaseSegment]]
    snapshots: list[JournalSnapshotItem]
    timeline: list[JournalTimelineItem]
    categories: NotRequired[list[JournalCategoryMeta]]
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


class NavSummaryPayload(TypedDict):
    """Payload for ``kraut_control/nav_summary``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    run_day_entity_id: NotRequired[str | None]
    phase_entity_id: NotRequired[str | None]
    run_day: NotRequired[int]
    snapshot_count: NotRequired[int]
    journal_count: NotRequired[int]
    has_camera: NotRequired[bool]
    carbon_filter_status: NotRequired[RunCarbonFilterStatus | None]
    carbon_filter_wear_pct: NotRequired[float | None]
    carbon_filter_entity_id: NotRequired[str | None]
    devices_total: NotRequired[int]
    devices_active: NotRequired[int]
    devices_paused: NotRequired[int]
    devices_fault: NotRequired[int]
    actuator_entity_ids: NotRequired[list[str]]
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


class ClimateTargetsEntities(TypedDict):
    """Entity IDs used by ``climate-chart-card``."""

    vpd: NotRequired[str | None]
    temp: NotRequired[str | None]
    rh: NotRequired[str | None]
    status: NotRequired[str | None]
    phase: NotRequired[str | None]


class ClimateTargetsLive(TypedDict):
    """Latest live values embedded in ``ClimateTargetsPayload``."""

    vpd_kpa: NotRequired[float | None]
    temp_c: NotRequired[float | None]
    rh_pct: NotRequired[float | None]


class ClimateTargetsUnavailable(TypedDict):
    """Per-metric unavailability flags in ``ClimateTargetsPayload``."""

    vpd: NotRequired[bool]
    temp: NotRequired[bool]
    rh: NotRequired[bool]


class ClimateTargetsBandConfig(TypedDict):
    """Target bands rendered on ``climate-chart-card``."""

    vpd_kpa: NumberBand | None
    day_temp_c: NumberBand
    night_temp_c: NumberBand
    rh_pct: NumberBand
    hard_max_rh_pct: float
    akf_cap_active: NotRequired[bool]


class ClimateTargetsPhotoperiod(TypedDict):
    """Photoperiod geometry for ``climate-chart-card``."""

    mode: LightCycleMode
    is_lights_on: bool
    lights_on_minutes: float
    hours_on: float
    tz_offset_minutes: NotRequired[int]


class ClimateProbeInfo(TypedDict):
    """Single configured temp/RH probe metadata for climate-chart overlays (#23)."""

    entity_id: str
    name: str
    metric: ClimateProbeMetric
    placement: SensorPlacementKind
    placement_label: str
    is_control: bool
    value: NotRequired[float | None]
    unavailable: NotRequired[bool]
    stale: NotRequired[bool]


class ClimateStratificationInfo(TypedDict):
    """Live vertical top-vs-bottom stratification readout (#23)."""

    temp_delta_c: NotRequired[float | None]
    rh_delta_pct: NotRequired[float | None]
    temp_top_c: NotRequired[float | None]
    temp_bottom_c: NotRequired[float | None]
    rh_top_pct: NotRequired[float | None]
    rh_bottom_pct: NotRequired[float | None]
    is_stratified: bool


class ClimateTargetsPayload(TypedDict):
    """Payload for ``kraut_control/climate_targets``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    entities: NotRequired[ClimateTargetsEntities]
    live: NotRequired[ClimateTargetsLive]
    unavailable: NotRequired[ClimateTargetsUnavailable]
    targets: NotRequired[ClimateTargetsBandConfig]
    photoperiod: NotRequired[ClimateTargetsPhotoperiod]
    dark_intervals: NotRequired[list[tuple[str, str]]]
    probes: NotRequired[list[ClimateProbeInfo]]
    stratification: NotRequired[ClimateStratificationInfo | None]
    server_now_utc: NotRequired[str]
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


class AiUploadPhotoPayload(TypedDict):
    """Payload for ``kraut_control/ai_upload_photo``."""

    media_content_id: str
    media_content_type: str
    bytes: int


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
    next_interval_at_iso: NotRequired[str | None]
    pulses_in_cycle: int
    advisor_recommendation: NotRequired[str | None]
    has_vwc_sensor: bool
    vwc_pct: float | None
    vwc_unavailable: bool
    target_vwc_band: NumberBand
    custom_vwc_override: NotRequired[bool]
    vwc_status: IrrigationVwcStatus
    daily_runtime_s: float
    daily_max_s: float
    daily_budget_pct: float
    pulse_seconds: float
    effective_pulse_seconds: NotRequired[float]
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


class CuringClimateCheck(TypedDict):
    """Live drying 60/60 climate check chip (temperature or relative humidity)."""

    value: float | None
    band: NumberBand
    unit: str
    status: CuringMetricCheckStatus
    entity_id: NotRequired[str | None]


class CuringDryingPayload(TypedDict):
    """Drying 60/60 equilibrium readiness telemetry inside ``CuringOverviewPayload``."""

    is_drying_phase: bool
    drying_day: int
    typical_days_band: NumberBand
    equilibrium_hours: float
    equilibrium_target_hours: float
    equilibrium_pct: float
    equilibrium_ready: bool
    equilibrium_state: CuringEquilibriumState
    equilibrium_rh_band: NumberBand
    active_moisture_intervention: bool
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
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


class RunEnergyRoleItem(TypedDict):
    """Per-role accumulated energy slice inside ``RunEnergyPayload`` (#34)."""

    role: str
    label: str
    kwh: float
    pct: float


class RunEnergyPhaseItem(TypedDict):
    """Per-phase remaining energy forecast slice inside ``RunEnergyPayload`` (#34)."""

    phase: str
    label: str
    remaining_days: int
    projected_kwh: float
    projected_cost: float
    source: str


class RunEnergyPayload(TypedDict):
    """Run & lifetime energy and electricity cost projection inside ``RunOverviewPayload``."""

    live_power_w: float | None
    live_power_entity_id: NotRequired[str | None]
    live_power_unavailable: NotRequired[bool]
    power_sensor_entity_ids: NotRequired[list[str]]
    run_energy_kwh: float
    lifetime_energy_kwh: float
    run_cost: float
    projected_cost: float | None
    projected_cost_low: NotRequired[float | None]
    projected_cost_high: NotRequired[float | None]
    projected_total_kwh: float | None
    forecast_method: NotRequired[RunForecastMethod | None]
    role_breakdown: NotRequired[list[RunEnergyRoleItem]]
    phase_breakdown: NotRequired[list[RunEnergyPhaseItem]]
    avg_daily_cost: float | None
    assumed_remaining_days: int
    warmup_complete: bool
    warmup_remaining_hours: float
    currency: str
    tariff_per_kwh: float
    run_energy_entity_id: NotRequired[str | None]
    lifetime_energy_entity_id: NotRequired[str | None]
    run_cost_entity_id: NotRequired[str | None]
    projected_cost_entity_id: NotRequired[str | None]


class RunCarbonFilterPayload(TypedDict):
    """Humidity-weighted activated-carbon filter wear telemetry."""

    wear_hours: float
    max_hours: float
    wear_pct: float
    status: RunCarbonFilterStatus
    current_multiplier: float
    canopy_rh_pct: float | None
    entity_id: NotRequired[str | None]


class RunPhasePlanItem(TypedDict):
    """Single phase segment inside ``RunPhasePlanPayload`` (#37)."""

    phase: str
    label: str
    planned_days: int
    actual_days: NotRequired[int | None]
    status: RunPhasePlanStatus
    is_custom: bool
    due: bool


class RunPhasePlanPayload(TypedDict):
    """Editable per-run phase-duration plan and advisory due indicator (#37)."""

    items: list[RunPhasePlanItem]
    total_planned_days: int
    is_custom: bool
    active_phase_due: bool
    active_planned_days: NotRequired[int | None]
    overdue_days: NotRequired[int]
    phase_plan_due_entity_id: NotRequired[str | None]


class RunLatestTrichomeReading(TypedDict):
    """Latest structured trichome reading shown in ``RunHarvestReadinessPayload`` (#29)."""

    clear_pct: int
    cloudy_pct: int
    amber_pct: int
    timestamp_utc: str
    run_day: int


class RunHarvestReadinessPayload(TypedDict):
    """Advisory harvest readiness section in ``RunOverviewPayload`` (#29)."""

    reference_basis: HarvestReferenceBasis
    current_day: int
    window_start_day: int
    window_end_day: int
    expected_harvest_day: int | None
    window_status: HarvestWindowStatus
    progress_pct: float
    trichome_count: int
    latest_trichomes: NotRequired[RunLatestTrichomeReading | None]
    trichome_stage: TrichomeStage
    estimated_days_to_target: NotRequired[int | None]
    harvest_slot_preference: HarvestSlotPreference
    harvest_ready_marked: bool
    slot_available: bool
    slot_open_now: bool
    slot_start_utc: NotRequired[str | None]
    slot_end_utc: NotRequired[str | None]
    drying_readiness_status: DryingReadinessStatus
    drying_room_temp_c: NotRequired[float | None]
    drying_room_rh_pct: NotRequired[float | None]
    harvest_slot_entity_id: NotRequired[str | None]


class RunOverviewEntities(TypedDict):
    """Home Assistant entity IDs linked to the run overview card."""

    status: NotRequired[str | None]
    growth_phase: NotRequired[str | None]
    phase_day: NotRequired[str | None]
    run_day: NotRequired[str | None]
    stability_score: NotRequired[str | None]


class RunOverviewPayload(TypedDict):
    """Payload for ``kraut_control/run_overview``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    run_id: NotRequired[str]
    run_number: NotRequired[int]
    run_name: NotRequired[str]
    display_name: NotRequired[str]
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    phase_day: NotRequired[int]
    run_day: NotRequired[int]
    genetics_type: NotRequired[str]
    stability_current_pct: NotRequired[float | None]
    stability_run_avg_pct: NotRequired[float | None]
    stability_level: NotRequired[RunStabilityLevel]
    limiting_factor: NotRequired[RunLimitingFactor]
    energy: NotRequired[RunEnergyPayload | None]
    carbon_filter: NotRequired[RunCarbonFilterPayload | None]
    phase_plan: NotRequired[RunPhasePlanPayload | None]
    harvest_readiness: NotRequired[RunHarvestReadinessPayload | None]
    lights_on_shift: NotRequired[LightsOnShiftPayload | None]
    entities: NotRequired[RunOverviewEntities]
    server_now_utc: NotRequired[str]
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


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
    """Relevant active user-limit entry for Status and Overview summary chips (#25)."""

    actuator_id: str
    role: str
    role_label: str
    kind: ActuatorLimitKind
    unconstrained_pct: float
    applied_pct: float
    safety_purge_capped: NotRequired[bool]


type OverviewActionHintSeverity = Literal["info", "warning"]


class OverviewActionHintItem(TypedDict):
    """Advisory live manual action hint entry for Status and Overview chips (#30)."""

    code: str
    severity: OverviewActionHintSeverity
    target_zone: str
    title: str
    detail: str
    expected_benefit: NotRequired[str]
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
    advisor_recommendation: NotRequired[str | None]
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
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    phase_day: NotRequired[int]
    operating_mode: NotRequired[str]
    operating_mode_label: NotRequired[str]
    status: NotRequired[OverviewStatusPayload]
    alerts: NotRequired[list[OverviewAlertItem]]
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
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


type SettingsSourceKind = Literal["live_control", "options", "reconfigure", "subentry"]
type SettingsControlDomain = Literal["number", "switch", "select"]
type SettingsHintTone = Literal["info", "warn", "ok"]
type SettingsOptionValueType = Literal["number", "int", "bool", "select", "time"]
type SettingsOptionScope = Literal["growbox", "global"]


class SettingsSelectOption(TypedDict):
    """Single option in an inline ``select`` entity or option control."""

    value: str
    label: str


class SettingsEntityControl(TypedDict):
    """Inline Home Assistant ``EntityCategory.CONFIG`` control metadata (#26 Stage 1)."""

    entity_id: str
    domain: SettingsControlDomain
    min: NotRequired[float | None]
    max: NotRequired[float | None]
    step: NotRequired[float | None]
    unit: NotRequired[str | None]
    options: NotRequired[list[SettingsSelectOption]]
    disabled_in_registry: NotRequired[bool]
    default_value: NotRequired[float | bool | str | None]


class SettingsOptionControl(TypedDict):
    """Inline validated ``entry.options`` control metadata (#26 Stage 2)."""

    value_type: SettingsOptionValueType
    raw_value: float | int | bool | str
    default_value: float | int | bool | str
    min: NotRequired[float | None]
    max: NotRequired[float | None]
    step: NotRequired[float | None]
    unit: NotRequired[str | None]
    options: NotRequired[list[SettingsSelectOption]]
    mid_run_risky: bool
    scope: SettingsOptionScope


class SettingsRowItem(TypedDict):
    """Single setting row inside a ``SettingsGroupPayload`` (#26 Stage 1–3)."""

    id: str
    key: str
    group: str
    label: str
    description: str
    source: SettingsSourceKind
    source_label: str
    menu_path: str
    deep_link: str
    value_display: str
    default_display: NotRequired[str | None]
    unit: NotRequired[str | None]
    is_modified: bool
    is_expert: bool
    requires_reload: bool
    effective_hint: NotRequired[str | None]
    effective_tone: NotRequired[SettingsHintTone | None]
    keywords: str
    entry_id: NotRequired[str | None]
    can_reset: NotRequired[bool]
    entity_control: NotRequired[SettingsEntityControl | None]
    option_control: NotRequired[SettingsOptionControl | None]
    sub_block_id: NotRequired[str | None]
    sub_block_label: NotRequired[str | None]


class SettingsGroupPayload(TypedDict):
    """Grouped topic section inside the Settings Hub."""

    key: str
    title: str
    icon: str
    configured: bool
    modified_count: int
    live_count: int
    expert_count: int
    add_hint: NotRequired[str | None]
    deep_link: str
    rows: list[SettingsRowItem]


class SettingsGrowboxPayload(TypedDict):
    """All topic groups for a single loaded growbox in ``SettingsCatalogPayload``."""

    entry_id: str
    name: str
    phase: str
    phase_label: str
    operating_mode: str
    operating_mode_label: str
    status_entity_id: NotRequired[str | None]
    modified_count: int
    live_count: int
    groups: list[SettingsGroupPayload]


class SettingsCatalogPayload(TypedDict):
    """Admin-only payload for ``kraut_control/settings_catalog`` (#26 Stage 1–3)."""

    found: bool
    language: str
    scope: str
    selected_growbox: NotRequired[str | None]
    growbox_names: list[str]
    integration_url: str
    global_group: NotRequired[SettingsGroupPayload | None]
    growboxes: list[SettingsGrowboxPayload]
    server_now_utc: NotRequired[str]
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]


class SettingsUpdateResultPayload(TypedDict):
    """Admin-only response for ``kraut_control/update_setting`` (#26 Stage 2)."""

    ok: bool
    entry_id: str
    key: str
    value: float | int | bool | str
    reloaded: bool


class SettingsExportPayload(TypedDict):
    """Admin-only scalar settings export payload for ``kraut_control/export_settings`` (#26 Stage 3)."""

    schema_version: int
    exported_at_utc: str
    growbox: str
    entry_id: str
    diff_count: int
    diff: dict[str, float | int | bool | str]
    all_settings: dict[str, float | int | bool | str]


class SettingsImportDiffItem(TypedDict):
    """Single previewed or applied change inside ``SettingsImportResultPayload``."""

    key: str
    label: str
    current_display: str
    next_display: str
    mid_run_risky: bool
    requires_reload: bool


class SettingsImportResultPayload(TypedDict):
    """Admin-only response for ``kraut_control/import_settings`` (#26 Stage 3)."""

    ok: bool
    dry_run: bool
    entry_id: str
    applied_count: int
    skipped_keys: list[str]
    invalid_keys: dict[str, str]
    changes: list[SettingsImportDiffItem]
    requires_reload: bool
    has_mid_run_risky: bool


class SaveAiCheckJournalPayload(TypedDict):
    """Response payload for ``kraut_control/save_ai_check_to_journal`` (#32)."""

    entry_id: str
    run_id: str
    timestamp_utc: str
    run_day: int
    text: str
    snapshot_status: str | None
    snapshot_paths: list[str]


class CameraCardSnapshotItem(TypedDict):
    """Compact snapshot record returned inside ``CameraOverviewPayload``."""

    captured_at: str
    file_path: str
    image_url: str | None
    run_day: int
    phase: str
    phase_label: str
    phase_day: int
    canopy_temp_c: float | None
    canopy_rh_pct: float | None
    leaf_vpd_kpa: float | None
    camera_id: str | None
    camera_label: str | None
    note: str | None
    starred: bool
    exclude_from_timelapse: bool


class CameraCardCameraItem(TypedDict):
    """Per-camera live status, recent strip, compare anchor, and timelapse metadata."""

    entity_id: str
    label: str
    slug: str
    is_primary: bool
    is_available: bool
    snapshot_count: int
    last_captured_at: str | None
    has_timelapse: bool
    timelapse_url: str | None
    timelapse_generate_url: str | None
    recent_snapshots: list[CameraCardSnapshotItem]
    compare_snapshot: CameraCardSnapshotItem | None
    compare_days_apart: int | None


class CameraOverviewPayload(TypedDict):
    """Dedicated camera card payload for ``kraut_control/camera_overview`` (#35)."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    phase_entity_id: NotRequired[str | None]
    run_id: NotRequired[str]
    run_day: NotRequired[int]
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    camera_view: NotRequired[CameraViewMode]
    is_lights_on: NotRequired[bool]
    dark_period_light_leak_guard: NotRequired[bool]
    can_capture_snapshot_now: NotRequired[bool]
    capture_block_reason: NotRequired[CameraCaptureBlockReason | None]
    timelapse_enabled: NotRequired[bool]
    max_snapshots_per_camera: NotRequired[int]
    cameras: list[CameraCardCameraItem]
    labels: NotRequired[dict[str, str]]
    empty_message: NotRequired[str]
