"""TypedDict schemas for Climate Targets and AI Photo Upload WebSocket payloads."""

from typing import NotRequired, TypedDict

from .common import ClimateProbeMetric, LightCycleMode, NumberBand, SensorPlacementKind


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
    """Single configured temp/RH probe metadata for climate-chart overlays."""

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
    """Live vertical top-vs-bottom stratification readout."""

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
