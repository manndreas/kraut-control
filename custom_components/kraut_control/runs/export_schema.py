"""TypedDict contract for KrautControl grow-report JSON exports.

Single source of truth for ``report.json`` / ``kraut_control.export_run_data``
payloads and for the committed JSON Schema under
``docs/schemas/grow-report.v1.schema.json``.

Keep this module Home Assistant-free so ``tools/generate_export_schema.py`` can
parse it statically via Python's stdlib ``ast`` module without runtime imports.
Run ``python tools/generate_export_schema.py`` (or ``make export-schema``) after
editing any type here.
"""

# Omit ``from __future__ import annotations`` so TypedDict.__optional_keys__
# resolves NotRequired[...] accurately at runtime (matching frontend/schemas/).

from typing import Literal, NotRequired, TypedDict

__all__ = [
    "AiExportGrowbox",
    "AiExportMetricStatistics",
    "AiExportPayload",
    "AiExportRun",
    "AiExportRunBase",
    "AiExportRunEnergy",
    "ExportAiJournalMetadata",
    "ExportDailyStatRow",
    "ExportDayNightDailyRow",
    "ExportDayNightSummary",
    "ExportGeneticsType",
    "ExportGrowbox",
    "ExportGrowthPhase",
    "ExportHourlyStatRow",
    "ExportJournalCategory",
    "ExportJournalEntry",
    "ExportJournalMedia",
    "ExportLightPeriod",
    "ExportMediaSource",
    "ExportMetricStatistics",
    "ExportOperatingMode",
    "ExportPayload",
    "ExportPeriodAggregate",
    "ExportPhase",
    "ExportRecommendationPriority",
    "ExportRun",
    "ExportRunStatus",
    "ExportRunType",
    "ExportSetupAdvisor",
    "ExportSetupAdvisorStatus",
    "ExportSetupCapability",
    "ExportSetupImportance",
    "ExportSetupRecommendation",
    "ExportSetupStage",
    "ExportSetupTier",
    "ExportSetupTierCode",
    "ExportSnapshot",
    "ExportStatistics",
    "ExportStatisticsResolution",
    "ExportStatisticsSource",
    "ExportTrichomeReading",
]

type ExportRunStatus = Literal["active", "completed"]
type ExportRunType = Literal["standard", "mother"]
type ExportGrowthPhase = Literal[
    "propagation",
    "seedling",
    "early_veg",
    "late_veg",
    "stretch",
    "early_flower",
    "late_flower",
    "drying",
    "curing",
]
type ExportOperatingMode = Literal["autopilot", "manual", "advisor", "standby"]
type ExportGeneticsType = Literal["photoperiod", "autoflower"]
type ExportJournalCategory = Literal[
    "note",
    "watering_feeding",
    "training",
    "defoliation",
    "transplant",
    "cuttings",
    "ipm",
    "milestone",
    "trichome_check",
    "ai_check",
    "snapshot",
    "phase_change",
]
type ExportMediaSource = Literal["camera", "upload"]
type ExportSetupTier = Literal["none", "passive", "on_off", "stepped", "variable"]
type ExportSetupTierCode = Literal["T0", "T1", "T2", "T3", "T4"]
type ExportSetupImportance = Literal["core", "high", "situational", "optional", "not_needed"]
type ExportSetupAdvisorStatus = Literal["", "not_needed", "room_ok", "bottleneck"]
type ExportSetupStage = Literal["monitoring", "starter", "precision", "full"]
type ExportRecommendationPriority = Literal["P0", "P1", "P2", "P3", "P4"]
type ExportStatisticsResolution = Literal["day", "hour"]
type ExportStatisticsSource = Literal["recorder_lts"]
type ExportLightPeriod = Literal["day", "night"]


class ExportGrowbox(TypedDict):
    """Growbox metadata envelope included in every export payload."""

    entry_id: str
    name: str
    genetics_type: ExportGeneticsType
    active_phase: ExportGrowthPhase
    operating_mode: ExportOperatingMode
    archived_runs_count: int


class ExportPhase(TypedDict):
    """Single lifecycle phase segment inside a run's ``phase_history``."""

    phase: ExportGrowthPhase
    started_at: str
    ended_at: str | None
    duration_days: int
    custom_recipe_name: str | None
    energy_kwh: NotRequired[float | None]


class ExportSnapshot(TypedDict):
    """Single camera JPEG snapshot recorded during a grow run."""

    captured_at: str
    file_path: str
    run_day: int
    phase: ExportGrowthPhase
    phase_day: int
    slot_key: str | None
    canopy_temp_c: float | None
    canopy_rh_pct: float | None
    leaf_vpd_kpa: float | None
    camera_id: NotRequired[str | None]
    camera_label: NotRequired[str | None]
    source: NotRequired[ExportMediaSource]
    note: NotRequired[str | None]
    starred: NotRequired[bool]
    exclude_from_timelapse: NotRequired[bool]


class ExportAiJournalMetadata(TypedDict):
    """Provenance metadata for an AI-generated journal entry."""

    source: Literal["ai"]
    ai_task_entity: NotRequired[str | None]
    language: NotRequired[str | None]
    focus: NotRequired[str | None]
    included_sections: NotRequired[list[str]]
    camera_attached: NotRequired[bool]
    user_photos_attached: NotRequired[int]
    turn_count: NotRequired[int]


class ExportTrichomeReading(TypedDict):
    """Structured trichome maturity percentages recorded in a journal entry."""

    clear_pct: int
    cloudy_pct: int
    amber_pct: int


class ExportJournalMedia(TypedDict):
    """Single photo/media attachment owned or referenced by a journal entry."""

    file_path: str
    captured_at: str
    source: NotRequired[ExportMediaSource]
    camera_id: NotRequired[str | None]
    camera_label: NotRequired[str | None]
    slot_key: NotRequired[str | None]
    exclude_from_timelapse: NotRequired[bool]


class ExportJournalEntry(TypedDict):
    """Single unified timestamped grow-journal entry inside a grow run."""

    entry_id: str
    timestamp_utc: str
    run_day: int
    phase: ExportGrowthPhase
    phase_day: int
    category: ExportJournalCategory
    tags: NotRequired[list[str]]
    title: NotRequired[str | None]
    content: str
    starred: NotRequired[bool]
    media: NotRequired[list[ExportJournalMedia]]
    ai_metadata: NotRequired[ExportAiJournalMetadata | None]
    trichome_reading: NotRequired[ExportTrichomeReading | None]
    cuttings_count: NotRequired[int | None]
    canopy_temp_c: float | None
    canopy_rh_pct: float | None
    leaf_vpd_kpa: float | None
    snapshot_paths: NotRequired[list[str]]


class ExportDailyStatRow(TypedDict):
    """One daily Home Assistant Long-Term Statistics bucket."""

    date: str
    min: NotRequired[float]
    mean: NotRequired[float]
    max: NotRequired[float]
    change: NotRequired[float]


class ExportHourlyStatRow(TypedDict):
    """One hourly Home Assistant Long-Term Statistics bucket in UTC."""

    t: str
    period: NotRequired[ExportLightPeriod]
    min: NotRequired[float]
    mean: NotRequired[float]
    max: NotRequired[float]
    change: NotRequired[float]


class ExportPeriodAggregate(TypedDict):
    """Aggregated min/mean/max and sample count for a day or night subset."""

    min: float | None
    mean: float | None
    max: float | None
    samples: int


class ExportDayNightDailyRow(TypedDict):
    """Per-local-day lights-on vs. lights-off aggregates derived from hourly LTS."""

    date: str
    day: NotRequired[ExportPeriodAggregate | None]
    night: NotRequired[ExportPeriodAggregate | None]


class ExportDayNightSummary(TypedDict):
    """Run-wide lights-on vs. lights-off summary and mean day-night delta."""

    day_min: float | None
    day_mean: float | None
    day_max: float | None
    day_samples: int
    night_min: float | None
    night_mean: float | None
    night_max: float | None
    night_samples: int
    day_night_delta: float | None


class ExportMetricStatistics(TypedDict):
    """Per-metric Long-Term Statistics summary, daily buckets, and optional hourly series."""

    entity_id: str
    unit: str | None
    samples: int
    min: float | None
    mean: float | None
    max: float | None
    total_change: float | None
    coverage_pct: NotRequired[float]
    daily: list[ExportDailyStatRow]
    hourly: NotRequired[list[ExportHourlyStatRow]]
    day_night_daily: NotRequired[list[ExportDayNightDailyRow]]
    day_night_summary: NotRequired[ExportDayNightSummary]


type ExportStatistics = dict[str, ExportMetricStatistics]


class ExportSetupCapability(TypedDict):
    """One hardware subsystem capability row in the Setup Advisor export."""

    subsystem: str
    label: str
    tier: ExportSetupTier
    tier_code: ExportSetupTierCode
    tier_label: str
    importance: ExportSetupImportance
    importance_label: str
    advisor_status: ExportSetupAdvisorStatus
    advisor_status_label: str
    detail: str
    recommendation_code: NotRequired[str]


class ExportSetupRecommendation(TypedDict):
    """One telemetry-backed hardware upgrade recommendation."""

    code: str
    priority: ExportRecommendationPriority
    title: str
    reason: str
    observed_pct: NotRequired[float]


class ExportSetupAdvisor(TypedDict):
    """English Setup Advisor capability matrix and recommendations snapshot."""

    growbox: str
    setup_stage: ExportSetupStage
    setup_stage_label: str
    observed_hours: float
    warmup_hours: float
    warmup_complete: bool
    capabilities: list[ExportSetupCapability]
    recommendations: list[ExportSetupRecommendation]
    active_phase: NotRequired[ExportGrowthPhase]


class ExportRun(TypedDict):
    """Exported telemetry, media, and metadata for one active or archived grow run."""

    run_id: str
    run_number: int
    run_name: str | None
    display_name: str
    status: ExportRunStatus
    run_type: NotRequired[ExportRunType]
    active_phase: NotRequired[ExportGrowthPhase]
    genetics_type: ExportGeneticsType | None
    cultivar: str | None
    breeder: str | None
    plant_count: int | None
    substrate_note: str | None
    source_mother_entry_id: NotRequired[str | None]
    source_mother_run_id: NotRequired[str | None]
    source_mother_label: NotRequired[str | None]
    total_cuttings_taken: NotRequired[int]
    dry_yield_grams: float | None
    yield_grams_per_kwh: float | None
    expected_harvest_day: NotRequired[int | None]
    started_at: str | None
    finished_at: str | None
    total_days: int
    flower_days: int
    drying_days: int | None
    drying_energy_kwh: float | None
    drying_finished_at: str | None
    total_energy_kwh: float
    role_energy_kwh: NotRequired[dict[str, float]]
    electricity_price_per_kwh: float | None
    estimated_cost: float | None
    currency: str | None
    average_stability_score: float | None
    phase_history: list[ExportPhase]
    snapshots: list[ExportSnapshot]
    journal: list[ExportJournalEntry]
    timelapse_paths: NotRequired[dict[str, str]]
    notes: str | None
    export_path: str | None
    statistics: ExportStatistics


# Functional TypedDict syntax is required for the JSON Schema "$schema" key.
ExportPayload = TypedDict(
    "ExportPayload",
    {
        "$schema": NotRequired[str],
        "schema_version": Literal[1],
        "exported_at": str,
        "growbox": ExportGrowbox,
        "run_selection": str,
        "statistics_available": bool,
        "statistics_source": NotRequired[ExportStatisticsSource],
        "statistics_resolution": NotRequired[ExportStatisticsResolution],
        "statistics_warning": NotRequired[str | None],
        "setup_advisor": NotRequired[ExportSetupAdvisor],
        "runs": list[ExportRun],
    },
)


# Privacy-minimal AI export projections (single source of truth for build_ai_export_view).
class AiExportGrowbox(TypedDict, total=False):
    """Growbox fields explicitly allowlisted for external AI Grow Check prompts."""

    name: str
    genetics_type: ExportGeneticsType
    active_phase: ExportGrowthPhase


class AiExportRunBase(TypedDict, total=False):
    """Non-energy run fields explicitly allowlisted for external AI Grow Check prompts."""

    run_id: str
    run_number: int
    run_name: str | None
    display_name: str
    status: ExportRunStatus
    run_type: ExportRunType
    active_phase: ExportGrowthPhase
    genetics_type: ExportGeneticsType | None
    cultivar: str | None
    breeder: str | None
    plant_count: int | None
    substrate_note: str | None
    total_cuttings_taken: int
    dry_yield_grams: float | None
    started_at: str | None
    finished_at: str | None
    total_days: int
    flower_days: int
    drying_days: int | None
    average_stability_score: float | None
    phase_history: list[ExportPhase]


class AiExportRunEnergy(TypedDict, total=False):
    """Opt-in energy run fields allowlisted when ``AI_SECTION_ENERGY`` is enabled."""

    total_energy_kwh: float
    drying_energy_kwh: float | None
    estimated_cost: float | None
    currency: str | None
    yield_grams_per_kwh: float | None


class AiExportMetricStatistics(TypedDict, total=False):
    """Per-metric statistics fields explicitly allowlisted for external AI Grow Check prompts."""

    unit: str | None
    samples: int
    min: float | None
    mean: float | None
    max: float | None
    total_change: float | None
    coverage_pct: float
    daily: list[ExportDailyStatRow]
    day_night_summary: ExportDayNightSummary


class AiExportRun(AiExportRunBase, AiExportRunEnergy, total=False):
    """Allowlisted run projection passed to ``format_export_markdown`` for AI prompts."""

    statistics: dict[str, AiExportMetricStatistics]


class AiExportPayload(TypedDict):
    """Allowlisted top-level export projection built by ``build_ai_export_view``."""

    exported_at: str
    growbox: AiExportGrowbox
    runs: list[AiExportRun]
