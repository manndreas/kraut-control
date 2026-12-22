"""Frontend, Lovelace dashboard, and WebSocket constants for KrautControl."""

from __future__ import annotations

from typing import Final

from ..const import DOMAIN

# WebSocket API command types (keep in sync with frontend/src/)
WS_TYPE_DASHBOARD_CONFIG: Final = "kraut_control/dashboard_config"
WS_TYPE_FIELD_GUIDE_CONFIG: Final = "kraut_control/field_guide_config"
WS_TYPE_PHASE_TIP: Final = "kraut_control/phase_tip"
WS_TYPE_AI_UPLOAD_PHOTO: Final = "kraut_control/ai_upload_photo"
WS_TYPE_SNOOZE_ACTION_HINT: Final = "kraut_control/snooze_action_hint"
WS_TYPE_LIGHT_CYCLE: Final = "kraut_control/light_cycle"
WS_TYPE_ACTUATOR_OVERVIEW: Final = "kraut_control/actuator_overview"
WS_TYPE_JOURNAL: Final = "kraut_control/journal"
WS_TYPE_NAV_SUMMARY: Final = "kraut_control/nav_summary"
WS_TYPE_CLIMATE_TARGETS: Final = "kraut_control/climate_targets"
WS_TYPE_IRRIGATION_OVERVIEW: Final = "kraut_control/irrigation_overview"
WS_TYPE_CURING_OVERVIEW: Final = "kraut_control/curing_overview"
WS_TYPE_RUN_OVERVIEW: Final = "kraut_control/run_overview"
WS_TYPE_GROWBOX_OVERVIEW: Final = "kraut_control/growbox_overview"
WS_TYPE_SETTINGS_CATALOG: Final = "kraut_control/settings_catalog"
WS_TYPE_UPDATE_SETTING: Final = "kraut_control/update_setting"
WS_TYPE_EXPORT_SETTINGS: Final = "kraut_control/export_settings"
WS_TYPE_IMPORT_SETTINGS: Final = "kraut_control/import_settings"
WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW: Final = "kraut_control/subscribe_actuator_overview"
WS_TYPE_SUBSCRIBE_NAV_SUMMARY: Final = "kraut_control/subscribe_nav_summary"
WS_TYPE_SUBSCRIBE_JOURNAL: Final = "kraut_control/subscribe_journal"
WS_TYPE_SUBSCRIBE_LIGHT_CYCLE: Final = "kraut_control/subscribe_light_cycle"
WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS: Final = "kraut_control/subscribe_climate_targets"
WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW: Final = "kraut_control/subscribe_irrigation_overview"
WS_TYPE_SUBSCRIBE_CURING_OVERVIEW: Final = "kraut_control/subscribe_curing_overview"
WS_TYPE_SUBSCRIBE_RUN_OVERVIEW: Final = "kraut_control/subscribe_run_overview"
WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW: Final = "kraut_control/subscribe_growbox_overview"
WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG: Final = "kraut_control/subscribe_settings_catalog"

SIGNAL_FRONTEND_UPDATE: Final = f"{DOMAIN}_frontend_update"
API_SNAPSHOTS_BASE_URL: Final = "/api/kraut_control/snapshots"
API_EXPORT_ZIP_BASE_URL: Final = "/api/kraut_control/export_zip"
FRONTEND_STATIC_URL: Final = "/kraut_control_static/kraut-control-strategy.js"
FRONTEND_FIELD_GUIDE_STATIC_URL: Final = "/kraut_control_static/kraut-control-field-guide-card.js"
FRONTEND_CHUNKS_STATIC_URL: Final = "/kraut_control_static/chunks"
FRONTEND_FIELD_GUIDE_LOCALE_URL: Final = "/kraut_control_static/field_guide_locale"
DASHBOARD_URL_PATH: Final = "kraut-control"
LUNG_ROOMS_VIEW_PATH: Final = "lung-rooms"
FIELD_GUIDE_VIEW_PATH: Final = "field-guide"
SETTINGS_VIEW_PATH: Final = "settings"
