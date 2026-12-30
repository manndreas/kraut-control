"""TypedDict schemas for Camera Overview and AI Journal Save WebSocket payloads."""

from typing import NotRequired, TypedDict

from .common import CameraCaptureBlockReason, CameraViewMode


class SaveAiCheckJournalPayload(TypedDict):
    """Response payload for ``kraut_control/save_ai_check_to_journal``."""

    entry_id: str
    run_id: str
    timestamp_utc: str
    run_day: int
    title: NotRequired[str | None]
    content: str
    snapshot_status: str | None
    snapshot_paths: list[str]


class CameraCardSnapshotItem(TypedDict):
    """Compact snapshot record returned inside ``CameraOverviewPayload``."""

    entry_id: str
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
    """Dedicated camera card payload for ``kraut_control/camera_overview``."""

    found: bool
    language: str
    entry_id: NotRequired[str]
    growbox: NotRequired[str]
    status_entity_id: NotRequired[str | None]
    phase_entity_id: NotRequired[str | None]
    journal_path: NotRequired[str | None]
    field_guide_path: NotRequired[str | None]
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
    empty_message: NotRequired[str]
