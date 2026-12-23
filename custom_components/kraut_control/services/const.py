"""Shared service field attribute constants for KrautControl service modules."""

from __future__ import annotations

from typing import Final

from ..const import (
    CONF_AI_TASK_ENTITY,
    CONF_BREEDER,
    CONF_CULTIVAR,
    CONF_DRY_YIELD_GRAMS,
    CONF_EXPECTED_HARVEST_DAY,
    CONF_GENETICS_TYPE,
    CONF_HARVEST_READY_MARKED,
    CONF_HARVEST_SLOT_PREFERENCE,
    CONF_NEXT_PHASE,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PLANT_COUNT,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_SUBSTRATE_NOTE,
)

ATTR_INITIAL_PHASE: Final = "initial_phase"
ATTR_PHASE_DAY: Final = CONF_PHASE_DAY
ATTR_NEXT_PHASE: Final = CONF_NEXT_PHASE
ATTR_FORMAT: Final = "format"
ATTR_LANGUAGE: Final = "language"
ATTR_RUN_NAME: Final = CONF_RUN_NAME
ATTR_OPERATING_MODE: Final = CONF_OPERATING_MODE
ATTR_NOTES: Final = CONF_RUN_NOTES
ATTR_SAVE_EXPORT: Final = CONF_SAVE_EXPORT
ATTR_RUN_SELECTION: Final = "run_selection"
ATTR_INCLUDE_STATISTICS: Final = "include_statistics"
ATTR_STATISTICS_RESOLUTION: Final = "statistics_resolution"
ATTR_INCLUDE_TIMELAPSE: Final = "include_timelapse"
ATTR_SAVE_TO_FILE: Final = "save_to_file"
ATTR_ALLOW_DARK: Final = "allow_dark"
ATTR_CAMERA_ENTITY_ID: Final = "camera_entity_id"
ATTR_AI_TASK_ENTITY: Final = CONF_AI_TASK_ENTITY
ATTR_FOCUS: Final = "focus"
ATTR_CAMERA_SCOPE: Final = "camera_scope"
ATTR_INCLUDE_SECTIONS: Final = "include_sections"
ATTR_ATTACHMENTS: Final = "attachments"
ATTR_HISTORY: Final = "history"
ATTR_FROZEN_CONTEXT: Final = "frozen_context"
ATTR_REFRESH_CONTEXT: Final = "refresh_context"
ATTR_ACTUATOR_ENTITY_ID: Final = "actuator_entity_id"
ATTR_EXCLUDED: Final = "excluded"
ATTR_DURATION_MINUTES: Final = "duration_minutes"
ATTR_EXTEND: Final = "extend"
ATTR_JOURNAL_TEXT: Final = "text"
ATTR_JOURNAL_BODY: Final = "body"
ATTR_JOURNAL_CATEGORY: Final = "category"
ATTR_JOURNAL_TAGS: Final = "tags"
ATTR_TRICHOME_CLEAR_PCT: Final = "trichome_clear_pct"
ATTR_TRICHOME_CLOUDY_PCT: Final = "trichome_cloudy_pct"
ATTR_TRICHOME_AMBER_PCT: Final = "trichome_amber_pct"
ATTR_ATTACH_SNAPSHOT: Final = "attach_snapshot"
ATTR_USE_LATEST_SNAPSHOT: Final = "use_latest_snapshot"
ATTR_TIMESTAMP: Final = "timestamp"
ATTR_RUN_ID: Final = "run_id"
ATTR_CURING_CONTAINER_IDS: Final = "curing_container_ids"
ATTR_ENTRY_ID: Final = "entry_id"
ATTR_SNAPSHOT_PATHS: Final = "snapshot_paths"
ATTR_STARRED: Final = "starred"
ATTR_EXCLUDE_FROM_TIMELAPSE: Final = "exclude_from_timelapse"
ATTR_MEDIA_EXCLUDE_FROM_TIMELAPSE: Final = "media_exclude_from_timelapse"
ATTR_GENETICS_TYPE: Final = CONF_GENETICS_TYPE
ATTR_CULTIVAR: Final = CONF_CULTIVAR
ATTR_BREEDER: Final = CONF_BREEDER
ATTR_PLANT_COUNT: Final = CONF_PLANT_COUNT
ATTR_SUBSTRATE_NOTE: Final = CONF_SUBSTRATE_NOTE
ATTR_DRY_YIELD_GRAMS: Final = CONF_DRY_YIELD_GRAMS
ATTR_EXPECTED_HARVEST_DAY: Final = CONF_EXPECTED_HARVEST_DAY
ATTR_HARVEST_SLOT_PREFERENCE: Final = CONF_HARVEST_SLOT_PREFERENCE
ATTR_HARVEST_READY_MARKED: Final = CONF_HARVEST_READY_MARKED
ATTR_KEEP_PHASE_PLAN: Final = "keep_phase_plan"
ATTR_TARGET_TIME: Final = "target_time"
ATTR_MAX_MINUTES_PER_DAY: Final = "max_minutes_per_day"
ATTR_CANCEL: Final = "cancel"
ATTR_RESET_TO_DEFAULTS: Final = "reset_to_defaults"
