"""TypedDict schemas for Run Overview WebSocket payloads."""

from typing import NotRequired, TypedDict

from .actuators import LightsOnShiftPayload
from .common import (
    DryingReadinessStatus,
    HarvestReferenceBasis,
    HarvestSlotPreference,
    HarvestWindowStatus,
    RunCarbonFilterSeverity,
    RunCarbonFilterStatus,
    RunForecastMethod,
    RunLimitingFactor,
    RunPhasePlanStatus,
    RunStabilityLevel,
    RunTypeKind,
    TrichomeStage,
)


class RunMotherOption(TypedDict):
    """Selectable active mother-plant growbox option for clone lineage linking."""

    entry_id: str
    run_id: str
    growbox: str
    display_name: str
    cultivar: NotRequired[str | None]
    label: str


class RunEnergyRoleItem(TypedDict):
    """Per-role accumulated energy slice inside ``RunEnergyPayload``."""

    role: str
    label: str
    kwh: float
    pct: float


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
    severity: NotRequired[RunCarbonFilterSeverity]
    current_multiplier: float
    canopy_rh_pct: float | None
    entity_id: NotRequired[str | None]


class RunPhasePlanItem(TypedDict):
    """Single phase segment inside ``RunPhasePlanPayload``."""

    phase: str
    label: str
    planned_days: int
    actual_days: NotRequired[int | None]
    is_actual: NotRequired[bool]
    status: RunPhasePlanStatus
    is_custom: bool
    due: bool


class RunPhasePlanPayload(TypedDict):
    """Editable per-run phase-duration plan and advisory due indicator."""

    items: list[RunPhasePlanItem]
    total_planned_days: int
    is_custom: bool
    active_phase_due: bool
    active_planned_days: NotRequired[int | None]
    phase_plan_due_entity_id: NotRequired[str | None]


class RunLatestTrichomeReading(TypedDict):
    """Latest structured trichome reading shown in ``RunHarvestReadinessPayload``."""

    clear_pct: int
    cloudy_pct: int
    amber_pct: int
    timestamp_utc: str
    run_day: int


class RunHarvestReadinessPayload(TypedDict):
    """Advisory harvest readiness section in ``RunOverviewPayload``."""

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
    run_name: NotRequired[str | None]
    display_name: NotRequired[str]
    phase: NotRequired[str]
    phase_label: NotRequired[str]
    phase_day: NotRequired[int]
    run_day: NotRequired[int]
    genetics_type: NotRequired[str]
    run_type: NotRequired[RunTypeKind]
    source_mother_entry_id: NotRequired[str | None]
    source_mother_run_id: NotRequired[str | None]
    source_mother_label: NotRequired[str | None]
    total_cuttings_taken: NotRequired[int]
    available_mothers: NotRequired[list[RunMotherOption]]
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
    journal_entry_count: NotRequired[int]
    journal_photo_count: NotRequired[int]
    journal_path: NotRequired[str | None]
    devices_path: NotRequired[str | None]
    settings_path: NotRequired[str | None]
    server_now_utc: NotRequired[str]
    empty_message: NotRequired[str]
