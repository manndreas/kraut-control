"""TypedDict schemas for the KrautControl Unified Activity History & Chart Markers WS API."""

from __future__ import annotations

from typing import Literal, NotRequired, TypedDict

type ActivityHistoryScope = Literal["all", "growbox", "lung_room"]
type ActivityHistoryRange = Literal["6h", "24h", "7d"]
type ActivityCategory = Literal["safety", "climate", "irrigation", "manual_lifecycle"]
type ActivityMarkerTone = Literal["critical", "warning", "info", "neutral"]
type ActivityZoneKind = Literal["growbox", "lung_room"]


class ActivityCategoryCountsPayload(TypedDict):
    """Per-category counts for the current activity history query."""

    all: int
    safety: int
    climate: int
    irrigation: int
    manual_lifecycle: int


class ActivityZoneOptionPayload(TypedDict):
    """Selectable growbox or Lung Room zone option for the activity filter dropdown."""

    kind: ActivityZoneKind
    id: str
    name: str
    entry_id: NotRequired[str | None]
    room_key: NotRequired[str | None]


class ActivityEventItemPayload(TypedDict):
    """One formatted timeline item in the unified activity history feed."""

    id: str
    timestamp_utc: str
    zone_kind: ActivityZoneKind
    zone_id: str
    zone_name: str
    category: ActivityCategory
    kind: str
    reason_key: str
    icon: str
    message: str
    priority: NotRequired[str | None]
    role: NotRequired[str | None]
    target_entity_id: NotRequired[str | None]
    entity_id: NotRequired[str | None]
    manual: bool
    is_marker: bool
    marker_tone: NotRequired[ActivityMarkerTone | None]


class ActivityChartMarkerPayload(TypedDict):
    """Compact curated chart event marker for the climate-chart overlay."""

    id: str
    timestamp_utc: str
    tone: ActivityMarkerTone
    kind: str
    reason_key: str
    icon: str
    message: str
    zone_name: str
    priority: NotRequired[str | None]


class ActivityHistoryPayload(TypedDict):
    """WebSocket response payload for ``kraut_control/activity_history``."""

    found: bool
    language: str
    scope: ActivityHistoryScope
    range: ActivityHistoryRange
    entry_id: NotRequired[str | None]
    growbox: NotRequired[str | None]
    room_key: NotRequired[str | None]
    room_name: NotRequired[str | None]
    include_linked_lung_room: bool
    markers_only: bool
    recorder_unavailable: bool
    truncated: bool
    server_now_utc: str
    empty_message: NotRequired[str | None]
    category_counts: ActivityCategoryCountsPayload
    zones: list[ActivityZoneOptionPayload]
    items: list[ActivityEventItemPayload]
    markers: list[ActivityChartMarkerPayload]
