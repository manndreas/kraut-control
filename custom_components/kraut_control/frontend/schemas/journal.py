"""TypedDict schemas for Grow Journal and Navigation Summary WebSocket payloads."""

from typing import Literal, NotRequired, TypedDict

from .common import (
    HarvestSlotPreference,
    JournalRunStatus,
    JournalTimelineKind,
    RunCarbonFilterStatus,
)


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
    total_energy_kwh: float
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
    """Configured or historical camera metadata in ``JournalPayload``."""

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
    """Structured AI provenance metadata attached to an ``ai_check`` journal item."""

    source: Literal["ai"]
    ai_task_entity: NotRequired[str | None]
    language: NotRequired[str | None]
    focus: NotRequired[str | None]
    included_sections: NotRequired[list[str]]
    camera_attached: NotRequired[bool]
    user_photos_attached: NotRequired[int]
    turn_count: NotRequired[int]


class JournalTrichomeReading(TypedDict):
    """Structured trichome maturity percentages attached to a journal entry."""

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
    export_zip_all_url: NotRequired[str | None]
    phases: NotRequired[list[JournalPhaseSegment]]
    snapshots: list[JournalSnapshotItem]
    timeline: list[JournalTimelineItem]
    categories: NotRequired[list[JournalCategoryMeta]]
    empty_message: NotRequired[str]


class NavSummaryPayload(TypedDict):
    """Payload for ``kraut_control/nav_summary``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    journal_path: NotRequired[str | None]
    devices_path: NotRequired[str | None]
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
    sensors_total: NotRequired[int]
    actuator_entity_ids: NotRequired[list[str]]
    empty_message: NotRequired[str]
