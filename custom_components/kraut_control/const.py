"""Home Assistant-free constants and defaults for KrautControl."""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    DOCS_GIT_REF: str
    DOCS_GUIDE_BASE_URL: str
    DOCS_HARDWARE_RECIPES_URL: str

DOMAIN: Final = "kraut_control"
EVENT_KRAUT_CONTROL_ACTIVITY: Final = "kraut_control_activity"
EVENT_KRAUT_CONTROL_COMMAND: Final = "kraut_control_command"
ACTIVITY_CONTINUOUS_MIN_DELTA_PCT: Final = 10.0
DEFAULT_NAME: Final = "Growbox"

# ConfigSubentry types (ADR-1)
SUBENTRY_TYPE_LUNG_ROOM: Final = "lung_room"
SUBENTRY_TYPE_IRRIGATION_ZONE: Final = "irrigation_zone"
SUBENTRY_TYPE_PHASE_RECIPE: Final = "phase_recipe"
SUBENTRY_TYPE_CURING_CONTAINER: Final = "curing_container"
SUBENTRY_TYPE_DEVICE_BINDING: Final = "device_binding"

# Physical plausibility bounds for environmental sensors
MIN_VALID_TEMP_C: Final = -40.0
MAX_VALID_TEMP_C: Final = 70.0
MIN_VALID_RH_PCT: Final = 1.0
MAX_VALID_RH_PCT: Final = 100.0

# Dynamic leaf-temperature & sensor fusion defaults
DEFAULT_DAY_LEAF_TEMP_OFFSET_C: Final = -1.5
DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C: Final = 0.0
DEFAULT_STOMATAL_RAMP_MINUTES: Final = 15.0
DEFAULT_IR_LEAF_CLAMP_DELTA_C: Final = 5.0
DEFAULT_OUTLIER_MAX_DEV_TEMP_C: Final = 4.0
DEFAULT_OUTLIER_MAX_DEV_RH_PCT: Final = 12.0
DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_TEMP_C: Final = 10.0
DEFAULT_CROSS_STRATUM_OUTLIER_MAX_DEV_RH_PCT: Final = 30.0
DEFAULT_SENSOR_STALENESS_SECONDS: Final = 3600.0
DEFAULT_CURING_SENSOR_STALENESS_SECONDS: Final = 7200.0
DEFAULT_OUTDOOR_STALENESS_SECONDS: Final = 10800.0
DEFAULT_STRATIFICATION_TEMP_DELTA_C: Final = 3.0
DEFAULT_STRATIFICATION_RH_DELTA_PCT: Final = 10.0
DEFAULT_STRATIFICATION_BOOST_STEP_PCT: Final = 15.0
DEFAULT_STRATIFICATION_BOOST_MAX_STEP_PCT: Final = 30.0
DEFAULT_STRATIFICATION_ADVISOR_PCT: Final = 15.0

# Dew-point & condensation margins
DEFAULT_MIN_DEW_POINT_SPREAD_C: Final = 2.5
FLOWER_MIN_DEW_POINT_SPREAD_C: Final = 3.0
LATE_FLOWER_MIN_DEW_POINT_SPREAD_C: Final = 3.5

# Ventilation feasibility & PI asymptotic authority floors
DEFAULT_VENT_TEMP_DEADBAND_C: Final = 0.5
DEFAULT_VENT_AH_DEADBAND_G_M3: Final = 0.5
DEFAULT_COOLING_AUTHORITY_FLOOR_C: Final = 1.2
DEFAULT_DRYING_AUTHORITY_FLOOR_G_M3: Final = 0.6
DEFAULT_EXHAUST_SATURATION_RATIO: Final = 0.95
DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS: Final = 180.0
DEFAULT_LIMIT_MIN_DELTA_PCT: Final = 5.0
DEFAULT_LIMIT_RELEVANCE_SECONDS: Final = 600.0
DEFAULT_APPLIANCE_SATURATION_SECONDS: Final = 1800.0
DEFAULT_OVERSIZING_WARMUP_HOURS: Final = 168.0
DEFAULT_OVERSIZING_MIN_CYCLES_PER_HOUR: Final = 4.0
DEFAULT_OVERSIZING_MIN_GUARD_HITS: Final = 10
DEFAULT_OVERSIZING_IDLE_OVERSHOOT_PCT: Final = 15.0
DEFAULT_OVERSIZING_EXHAUST_MIN_RATIO: Final = 0.90
DEFAULT_OVERSIZING_EXHAUST_MIN_LIT_HOURS: Final = 72.0
DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS: Final = 600.0
DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS: Final = 120.0
DEFAULT_ACTION_HINT_SNOOZE_MINUTES: Final = 120
DEFAULT_ACTION_HINT_MIN_SNOOZE_MINUTES: Final = 15
DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES: Final = 1440
DEFAULT_ACTION_HINT_EFFECTIVENESS_WINDOW_SECONDS: Final = 1800.0
DEFAULT_ACTION_HINT_INEFFECTIVE_COOLDOWN_SECONDS: Final = 21600.0
DEFAULT_ACTION_HINT_FILTER_WEAR_RATIO: Final = 0.85
DEFAULT_LUNG_COOL_MAX_OFFSET_C: Final = 4.0
DEFAULT_LUNG_COOL_STEP_C_PER_10MIN: Final = 0.5
DEFAULT_LUNG_COOL_GAIN_C_PER_C: Final = 1.5
DEFAULT_LUNG_COOL_TRIGGER_ERR_C: Final = 0.3
DEFAULT_ROOM_TO_TENT_GAIN: Final = 0.75
MIN_ROOM_TO_TENT_GAIN: Final = 0.30
MAX_ROOM_TO_TENT_GAIN: Final = 1.00
DEFAULT_ROOM_TO_TENT_GAIN_MIN_ROOM_DELTA_C: Final = 0.5
DEFAULT_ROOM_TO_TENT_GAIN_EMA_ALPHA: Final = 0.20
DEFAULT_FORECAST_INITIAL_LIGHT_SHARE: Final = 0.75
DEFAULT_FORECAST_DRYING_BASELINE_FACTOR: Final = 0.20
DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS: Final = 300.0
DEFAULT_LIGHT_DIM_CURVE_BUCKET_STEP_PCT: Final = 10
DEFAULT_LIGHT_DIM_CURVE_EMA_ALPHA: Final = 0.25
DEFAULT_TRANSITION_WINDOW_MINUTES: Final = 45.0
DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES: Final = 10.0
DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES: Final = 30.0
DEFAULT_LAMP_WARMUP_MAX_RISE_C: Final = 10.0

# Carbon filter (AKF), safety & connoisseur curing thresholds
DEFAULT_CARBON_FILTER_INSTALLED: Final = True
DEFAULT_CARBON_FILTER_MAX_RH_PCT: Final = 68.0
CARBON_FILTER_WEAR_BASE_RH_PCT: Final = 60.0
CARBON_FILTER_WEAR_RECOMMENDED_HOURS: Final = 8000.0
DEFAULT_THERMAL_DIM_START_TEMP_C: Final = 31.0
DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C: Final = 43.0
DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C: Final = 3.0
DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: Final = 0.0
MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: Final = 20.0
DEFAULT_HEAT_LIMITED_LIGHT_TRIGGER_ERR_C: Final = 0.8
DEFAULT_HEAT_LIMITED_LIGHT_STEP_PCT: Final = 2.0
DEFAULT_CO2_DEPLETION_PPM: Final = 400.0
DEFAULT_CO2_HIGH_PPM: Final = 1200.0
DEFAULT_CO2_VENT_BOOST_PCT: Final = 50.0
DEFAULT_MISSING_TEMP_LIGHT_CAP_PCT: Final = 70.0
DEFAULT_MISSING_TEMP_EXHAUST_FLOOR_PCT: Final = 60.0
DEFAULT_LUNG_ROOM_MAX_RH_PCT: Final = 62.0
DEFAULT_LUNG_ROOM_MIN_TEMP_C: Final = 16.0
DEFAULT_LUNG_ROOM_MAX_TEMP_C: Final = 26.0
DEFAULT_MIN_ROOM_VENTILATION_PCT: Final = 0.0
DEFAULT_MAX_ROOM_VENTILATION_PCT: Final = 75.0
DEFAULT_CURING_JAR_BURP_RH_PCT: Final = 64.0
DEFAULT_CURING_JAR_MIN_RH_PCT: Final = 55.0
DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT: Final = 55.0
DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT: Final = 62.0
DEFAULT_DRYING_INTERVENTION_RESET_SECONDS: Final = 900.0

# Actuator & runtime ergonomics defaults
DEFAULT_AUTOFLOWER_HOURS_ON: Final = 18.0
DEFAULT_MIN_DIM_PERCENT: Final = 10.0
DEFAULT_SUNRISE_RAMP_MINUTES: Final = 20.0
DEFAULT_SUNSET_RAMP_MINUTES: Final = 20.0
DEFAULT_PRE_DARK_PURGE_MINUTES: Final = 20.0
DEFAULT_NOMINAL_PPFD_UMOL: Final = 750.0
DEFAULT_MIN_ODOR_EXHAUST_PCT: Final = 25.0
DEFAULT_MAX_EXHAUST_PCT: Final = 100.0
DEFAULT_MIN_CIRCULATION_PCT: Final = 30.0
DEFAULT_MAX_CIRCULATION_PCT: Final = 75.0
DEFAULT_DRYING_CIRCULATION_PCT: Final = 25.0
DEFAULT_HUMIDITY_BOOST_CIRCULATION_PCT: Final = 75.0
DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT: Final = 20.0
DEFAULT_QUIET_MAX_CIRCULATION_PCT: Final = 35.0
DEFAULT_CIRCULATION_BREEZE_VARIATION: Final = False
DEFAULT_BREEZE_VARIATION_AMPLITUDE_PCT: Final = 15.0
DEFAULT_BREEZE_VARIATION_PERIOD_SECONDS: Final = 360.0
DEFAULT_BREEZE_VARIATION_STEP_PCT: Final = 5.0
DEFAULT_MAX_LIGHT_INTENSITY_PCT: Final = 100.0
DEFAULT_LIGHT_SLEW_PCT_PER_TICK: Final = 2.0
# ~3500K-4000K full-spectrum white LED approximation (umol/m2/s per lux)
DEFAULT_LUX_TO_PPFD_FACTOR: Final = 0.0185
DEFAULT_MIN_CYCLE_ON_SECONDS: Final = 180.0
DEFAULT_MIN_CYCLE_OFF_SECONDS: Final = 180.0
DEFAULT_AUTO_TENDING_LINGER_SECONDS: Final = 120.0
DEFAULT_WINDOW_OPEN_DELAY_SECONDS: Final = 30.0
DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS: Final = 10.0
DEFAULT_DRYING_EQUILIBRIUM_HOURS: Final = 24.0
DEFAULT_TICK_INTERVAL_SECONDS: Final = 30.0
DEFAULT_EMPTY_TANK_MIN_WATTS: Final = 2.5
DEFAULT_FAN_FAULT_MIN_WATTS: Final = 0.5
DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS: Final = 0.3
DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS: Final = 60.0
DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS: Final = 90.0
DEFAULT_LAMP_FAULT_MIN_WATTS: Final = 8.0
DEFAULT_GHOST_POWER_MAX_WATTS: Final = 5.0
DEFAULT_LIGHT_POWER_SETTLE_SECONDS: Final = 90.0
DEFAULT_PPFD_OCCLUSION_FLOOR_UMOL: Final = 10.0
DEFAULT_STARTUP_GRACE_SECONDS: Final = 90
DEFAULT_MANUAL_HOLD_MINUTES: Final = 30
DEFAULT_MAINTENANCE_PAUSE_MINUTES: Final = 30
DEFAULT_INSPECTION_LIGHT_DIM_PCT: Final = 15.0
DEFAULT_LIGHTS_ON_TIME: Final = "06:00:00"
DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES: Final = 30
MIN_LIGHTS_ON_SHIFT_STEP_MINUTES: Final = 5
MAX_LIGHTS_ON_SHIFT_STEP_MINUTES: Final = 120
DEFAULT_PHASE_DAY: Final = 1
DEFAULT_QUIET_HOURS_START: Final = "22:00:00"
DEFAULT_QUIET_HOURS_END: Final = "07:00:00"
DEFAULT_QUIET_MAX_FAN_PCT: Final = 45.0
DEFAULT_COMMAND_MIN_INTERVAL_SECONDS: Final = 30.0
DEFAULT_LEVEL_DEADBAND_PCT: Final = 1.0
DEFAULT_ECHO_SUPPRESSION_SECONDS: Final = 15.0
DEFAULT_SETUP_OVERRIDE_SETTLE_SECONDS: Final = 15.0
DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS: Final = 15.0
DEFAULT_STORAGE_SAVE_DELAY_SECONDS: Final = 300.0

# ConfigEntry schema version & persistent storage version
CONFIG_ENTRY_VERSION: Final = 1
CONFIG_ENTRY_MINOR_VERSION: Final = 9
STORAGE_VERSION: Final = 1
STORAGE_MINOR_VERSION: Final = 23
MAX_RUN_HISTORY: Final = 25
MAX_JOURNAL_ENTRIES_PER_RUN: Final = 200
MAX_AI_CHECK_ENTRIES_PER_RUN: Final = 20
MAX_JOURNAL_TEXT_LENGTH: Final = 1000
MAX_JOURNAL_BODY_LENGTH: Final = 8000
MAX_JOURNAL_SNAPSHOT_PATHS: Final = 8
MAX_SNAPSHOT_NOTE_LENGTH: Final = 500

# AI Grow Check stateless conversation & rate-limit bounds (#33)
AI_CONVERSATION_MAX_TURNS: Final = 6
AI_HISTORY_MAX_MESSAGE_CHARS: Final = 4000
AI_HISTORY_MAX_TOTAL_CHARS: Final = 16000
AI_FROZEN_CONTEXT_MAX_CHARS: Final = 16000
AI_MIN_REQUEST_INTERVAL_SECONDS: Final = 2.0

# Grow journal categories
JOURNAL_CATEGORY_NOTE: Final = "note"
JOURNAL_CATEGORY_WATERING_FEEDING: Final = "watering_feeding"
JOURNAL_CATEGORY_TRAINING: Final = "training"
JOURNAL_CATEGORY_DEFOLIATION: Final = "defoliation"
JOURNAL_CATEGORY_TRANSPLANT: Final = "transplant"
JOURNAL_CATEGORY_IPM: Final = "ipm"
JOURNAL_CATEGORY_MILESTONE: Final = "milestone"
JOURNAL_CATEGORY_TRICHOME_CHECK: Final = "trichome_check"
JOURNAL_CATEGORY_AI_CHECK: Final = "ai_check"
JOURNAL_CATEGORIES: Final[tuple[str, ...]] = (
    JOURNAL_CATEGORY_NOTE,
    JOURNAL_CATEGORY_WATERING_FEEDING,
    JOURNAL_CATEGORY_TRAINING,
    JOURNAL_CATEGORY_DEFOLIATION,
    JOURNAL_CATEGORY_TRANSPLANT,
    JOURNAL_CATEGORY_IPM,
    JOURNAL_CATEGORY_MILESTONE,
    JOURNAL_CATEGORY_TRICHOME_CHECK,
    JOURNAL_CATEGORY_AI_CHECK,
)

# Advisory Harvest Readiness Assistant defaults (#29)
HARVEST_SLOT_ANY_TIME: Final = "any_time"
HARVEST_SLOT_END_OF_DARK: Final = "end_of_dark_period"
HARVEST_SLOT_PREFERENCES: Final[tuple[str, ...]] = (
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
)
DEFAULT_HARVEST_SLOT_WINDOW_MINUTES: Final = 120
PHOTOPERIOD_HARVEST_FLOWER_DAY_WINDOW: Final[tuple[int, int]] = (56, 70)
AUTOFLOWER_HARVEST_TOTAL_DAY_WINDOW: Final[tuple[int, int]] = (65, 85)
MIN_EXPECTED_HARVEST_DAY: Final = 21
MAX_EXPECTED_HARVEST_DAY: Final = 240
DRYING_READY_TEMP_MIN_C: Final = 16.0
DRYING_READY_TEMP_MAX_C: Final = 20.5
DRYING_READY_RH_MIN_PCT: Final = 50.0
DRYING_READY_RH_MAX_PCT: Final = 62.0
SETUP_ADVISOR_WARMUP_HOURS: Final = 72.0
_REPO_BLOB_BASE_URL: Final = "https://github.com/manndreas/kraut-control/blob"
_REPO_RAW_BASE_URL: Final = "https://raw.githubusercontent.com/manndreas/kraut-control"
_SEMVER_RELEASE_RE: Final = re.compile(r"^\d+\.\d+\.\d+(?:[-.][0-9A-Za-z]+)*$")


def resolve_docs_ref(version: str | None) -> str:
    """Return the GitHub ref (``v<version>`` or ``main``) used for docs links."""
    cleaned = (version or "").strip()
    if (
        not cleaned
        or cleaned.startswith("0.0.0")
        or "dev" in cleaned.lower()
        or not _SEMVER_RELEASE_RE.fullmatch(cleaned)
    ):
        return "main"
    return f"v{cleaned}"


def _read_manifest_version(manifest_path: Path | None = None) -> str | None:
    """Read integration ``version`` from ``manifest.json`` on demand."""
    path = manifest_path or (Path(__file__).resolve().parent / "manifest.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return None
    version = data.get("version") if isinstance(data, dict) else None
    return version if isinstance(version, str) else None


@lru_cache(maxsize=1)
def docs_git_ref() -> str:
    """Return the GitHub ref pinning docs links to the installed release tag lazily."""
    # Lazy so importing const.py (incl. the pure engine) never reads manifest.json from disk.
    return resolve_docs_ref(_read_manifest_version())


def docs_guide_base_url() -> str:
    """Return the release-pinned GitHub base URL for the Kraut Field Guide."""
    return f"{_REPO_BLOB_BASE_URL}/{docs_git_ref()}/docs/guide"


def docs_hardware_recipes_url() -> str:
    """Return the release-pinned GitHub URL for ``docs/HARDWARE_RECIPES.md``."""
    return f"{_REPO_BLOB_BASE_URL}/{docs_git_ref()}/docs/HARDWARE_RECIPES.md"


def export_schema_url(schema_version: int = 1) -> str:
    """Return the release-pinned raw GitHub URL for the grow-report JSON Schema."""
    return f"{_REPO_RAW_BASE_URL}/{docs_git_ref()}/docs/schemas/grow-report.v{schema_version}.schema.json"


if not TYPE_CHECKING:

    def __getattr__(name: str) -> str:
        """Lazily expose release-pinned docs URL constants without import-time disk I/O."""
        if name == "DOCS_GIT_REF":
            return docs_git_ref()
        if name == "DOCS_GUIDE_BASE_URL":
            return docs_guide_base_url()
        if name == "DOCS_HARDWARE_RECIPES_URL":
            return docs_hardware_recipes_url()
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


# Main ConfigEntry data keys (3-step setup)
CONF_TEMP_SENSORS: Final = "temp_sensors"
CONF_HUMIDITY_SENSORS: Final = "humidity_sensors"
CONF_GENETICS_TYPE: Final = "genetics_type"
CONF_INITIAL_PHASE: Final = "initial_phase"
CONF_PHASE_DAY: Final = "phase_day"
CONF_GROW_LIGHT: Final = "grow_light"
SECTION_ADVANCED_LIGHT: Final = "advanced_light"
CONF_GROW_LIGHT_MODE_SELECT: Final = "grow_light_mode_select"
CONF_GROW_LIGHT_POWER_SWITCH: Final = "grow_light_power_switch"
CONF_LIGHTS_ON_TIME: Final = "lights_on_time"
CONF_EXHAUST_FAN: Final = "exhaust_fan"
SECTION_ADVANCED_EXHAUST: Final = "advanced_exhaust"
CONF_EXHAUST_MODE_SELECT: Final = "exhaust_mode_select"
CONF_EXHAUST_POWER_SWITCH: Final = "exhaust_power_switch"
CONF_EXHAUST_POWER_SENSOR: Final = "exhaust_power_sensor"
CONF_CARBON_FILTER_INSTALLED: Final = "carbon_filter_installed"
CONF_CIRCULATION_FANS: Final = "circulation_fans"
CONF_HUMIDIFIER: Final = "humidifier"
CONF_DEHUMIDIFIER: Final = "dehumidifier"
CONF_HEATER: Final = "heater"
CONF_COOLER: Final = "cooler"
CONF_DEVICE_BINDINGS: Final = "device_bindings"
CONF_OPERATING_MODE: Final = "operating_mode"

# OptionsFlow keys (fine-tuning & optional tent sensors)
SECTION_QUIET_HOURS: Final = "quiet_hours"
SECTION_EXPERT_OFFSETS: Final = "expert_offsets"
SECTION_DASHBOARD_EXPORT: Final = "dashboard_export"
SECTION_POWER_AND_LUX: Final = "power_and_lux"
CONF_FUSION_STRATEGY: Final = "fusion_strategy"
CONF_SENSOR_PLACEMENTS: Final = "sensor_placements"
CONF_IR_LEAF_TEMP_SENSOR: Final = "ir_leaf_temp_sensor"
CONF_DAY_LEAF_TEMP_OFFSET_C: Final = "day_leaf_temp_offset_c"
CONF_NIGHT_LEAF_TEMP_OFFSET_C: Final = "night_leaf_temp_offset_c"
CONF_MIN_DIM_PERCENT: Final = "min_dim_percent"
CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: Final = "heat_limited_light_max_cut_pct"
CONF_AUTOFLOWER_HOURS_ON: Final = "autoflower_hours_on"
CONF_PROPAGATION_DOME_USED: Final = "propagation_dome_used"
CONF_MANUAL_HOLD_MINUTES: Final = "manual_hold_minutes"
CONF_QUIET_HOURS_ENABLED: Final = "quiet_hours_enabled"
CONF_QUIET_HOURS_START: Final = "quiet_hours_start"
CONF_QUIET_HOURS_END: Final = "quiet_hours_end"
CONF_QUIET_MAX_FAN_PCT: Final = "quiet_max_fan_pct"
CONF_QUIET_MAX_CIRCULATION_PCT: Final = "quiet_max_circulation_pct"
CONF_TENT_DOOR_SENSOR: Final = "tent_door_sensor"
CONF_TENT_DOOR_OPEN_DELAY_SECONDS: Final = "tent_door_open_delay_seconds"
CONF_LEAK_SENSOR: Final = "leak_sensor"
CONF_PPFD_SENSOR: Final = "ppfd_sensor"
CONF_LUX_TO_PPFD_FACTOR: Final = "lux_to_ppfd_factor"
CONF_NOMINAL_PPFD_UMOL: Final = "nominal_ppfd_umol"
CONF_CO2_SENSOR: Final = "co2_sensor"
CONF_POWER_SENSOR: Final = "power_sensor"
CONF_HUMIDIFIER_POWER_SENSOR: Final = "humidifier_power_sensor"
CONF_DEHUMIDIFIER_POWER_SENSOR: Final = "dehumidifier_power_sensor"
CONF_OUTDOOR_WEATHER_ENTITY: Final = "outdoor_weather_entity"
CONF_OUTDOOR_HUMIDITY_SENSOR: Final = "outdoor_humidity_sensor"
CONF_AI_TASK_ENTITY: Final = "ai_task_entity"
CONF_TENT_CAMERA: Final = "tent_camera"
CONF_TENT_CAMERAS: Final = "tent_cameras"
CONF_TENT_CAMERA_LABEL: Final = "tent_camera_label"
SECTION_ADDITIONAL_CAMERAS: Final = "additional_cameras"
CONF_EXTRA_CAMERA_2: Final = "extra_camera_2"
CONF_EXTRA_CAMERA_2_LABEL: Final = "extra_camera_2_label"
CONF_EXTRA_CAMERA_3: Final = "extra_camera_3"
CONF_EXTRA_CAMERA_3_LABEL: Final = "extra_camera_3_label"
CONF_EXTRA_CAMERA_4: Final = "extra_camera_4"
CONF_EXTRA_CAMERA_4_LABEL: Final = "extra_camera_4_label"
MAX_TENT_CAMERAS: Final = 4
MAX_CAMERA_LABEL_LENGTH: Final = 40
CONF_CAMERA_VIEW: Final = "camera_view"
CAMERA_VIEW_AUTO: Final = "auto"
CAMERA_VIEW_LIVE: Final = "live"
CAMERA_VIEW_OPTIONS: Final = (CAMERA_VIEW_AUTO, CAMERA_VIEW_LIVE)
DEFAULT_CAMERA_VIEW: Final = CAMERA_VIEW_AUTO
CONF_CAMERA_SNAPSHOTS_PER_DAY: Final = "camera_snapshots_per_day"
DEFAULT_CAMERA_SNAPSHOTS_PER_DAY: Final = 0
CAMERA_SNAPSHOTS_PER_DAY_OPTIONS: Final = ("0", "1", "2", "4")
CONF_CAMERA_TIMELAPSE_GIF: Final = "camera_timelapse_gif"
DEFAULT_CAMERA_TIMELAPSE_GIF: Final = True
SNAPSHOTS_SUBDIR_NAME: Final = "snapshots"
SNAPSHOT_JPEG_QUALITY: Final = 85
SNAPSHOT_FAILURE_COOLDOWN_SECONDS: Final = 900.0
TIMELAPSE_MAX_WIDTH: Final = 640
TIMELAPSE_FRAME_DURATION_MS: Final = 450
MAX_SNAPSHOTS_PER_RUN: Final = 500
CONF_REGISTER_SIDEBAR_DASHBOARD: Final = "register_sidebar_dashboard"
DEFAULT_REGISTER_SIDEBAR_DASHBOARD: Final = True
CONF_SHOW_FIELD_GUIDE: Final = "show_field_guide"
DEFAULT_SHOW_FIELD_GUIDE: Final = True

# Subentry: Lung Room
CONF_SHARED_LUNG_ROOM_SOURCE: Final = "shared_lung_room_source"
SHARED_LUNG_ROOM_NEW: Final = "new_room"
CONF_ROOM_NAME: Final = "room_name"
CONF_ROOM_TEMP_SENSORS: Final = "room_temp_sensors"
CONF_ROOM_HUMIDITY_SENSORS: Final = "room_humidity_sensors"
CONF_WINDOW_SENSORS: Final = "window_sensors"
CONF_WINDOW_OPEN_DELAY_SECONDS: Final = "window_open_delay_seconds"
CONF_ROOM_VENTILATION_ENTITY: Final = "room_ventilation_entity"
CONF_ROOM_EXTRACT_FAN: Final = "room_extract_fan"
CONF_VENTILATION_RECOVERY_TYPE: Final = "ventilation_recovery_type"
CONF_VENTILATION_SUMMER_BYPASS: Final = "ventilation_summer_bypass"
CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: Final = "odor_negative_pressure_enabled"
CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: Final = "odor_negative_pressure_offset_pct"
CONF_ROOM_DEHUMIDIFIER: Final = "room_dehumidifier"
CONF_ROOM_HUMIDIFIER: Final = "room_humidifier"
CONF_ROOM_CLIMATE: Final = "room_climate"
CONF_SHADING_COVERS: Final = "shading_covers"
CONF_MAX_ROOM_RH_PCT: Final = "max_room_rh_pct"
CONF_MIN_ROOM_TEMP_C: Final = "min_room_temp_c"
CONF_MAX_ROOM_TEMP_C: Final = "max_room_temp_c"
CONF_MIN_ROOM_VENTILATION_PCT: Final = "min_room_ventilation_pct"
CONF_MAX_ROOM_VENTILATION_PCT: Final = "max_room_ventilation_pct"
CONF_STANDBY_RELEASE_POLICY: Final = "standby_release_policy"
CONF_STANDBY_BASELINE_PRESET: Final = "standby_baseline_preset"
CONF_STANDBY_BASELINE_FAN_PCT: Final = "standby_baseline_fan_pct"
SECTION_LUNG_ROOM_VENTILATION: Final = "lung_room_ventilation"
SECTION_LUNG_ROOM_APPLIANCES: Final = "lung_room_appliances"
SECTION_LUNG_ROOM_LIMITS: Final = "lung_room_limits"
SECTION_LUNG_ROOM_QUIET_HOURS: Final = "lung_room_quiet_hours"
CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: Final = "lung_room_quiet_hours_enabled"
CONF_LUNG_ROOM_QUIET_HOURS_START: Final = "lung_room_quiet_hours_start"
CONF_LUNG_ROOM_QUIET_HOURS_END: Final = "lung_room_quiet_hours_end"
CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: Final = "lung_room_quiet_max_ventilation_pct"
CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: Final = "lung_room_quiet_pause_appliances"
DEFAULT_LUNG_ROOM_NAME: Final = "Lung Room"
DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: Final = 25.0
DEFAULT_STANDBY_BASELINE_PRESET: Final = "low"
DEFAULT_STANDBY_BASELINE_FAN_PCT: Final = 25.0
DEFAULT_VENTILATION_RECOVERY_TYPE: Final = "none"
DEFAULT_VENTILATION_SUMMER_BYPASS: Final = False
DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED: Final = False
DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: Final = 10.0
MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: Final = 5.0
MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: Final = 20.0

# Heat/enthalpy recovery efficiencies for Lung-Room HRV (WRG) and ERV units
WRG_THERMAL_RECOVERY_EFFICIENCY: Final = 0.88
WRG_MOISTURE_RECOVERY_EFFICIENCY: Final = 0.0
ERV_THERMAL_RECOVERY_EFFICIENCY: Final = 0.82
ERV_MOISTURE_RECOVERY_EFFICIENCY: Final = 0.58
RECOVERY_FROST_SHUTOFF_TEMP_C: Final = -5.0
RECOVERY_UNHEATED_CHILL_MARGIN_C: Final = 1.5
RECOVERY_MIN_COOLING_DELTA_C: Final = 1.5
DEFAULT_SUMMER_BYPASS_MIN_OUTDOOR_TEMP_C: Final = 10.0

# Subentry: Irrigation Zone
SECTION_IRRIGATION_SCHEDULE: Final = "irrigation_schedule"
SECTION_IRRIGATION_CUSTOM_VWC: Final = "irrigation_custom_vwc"
SECTION_IRRIGATION_SENSORS: Final = "irrigation_sensors"
CONF_ZONE_NAME: Final = "zone_name"
CONF_IRRIGATION_ACTUATOR: Final = "irrigation_actuator"
CONF_SUBSTRATE_TYPE: Final = "substrate_type"
CONF_IRRIGATION_MODE: Final = "irrigation_mode"
IRRIGATION_MODE_INTERVAL: Final = "interval"
IRRIGATION_MODE_MOISTURE_AUTOPILOT: Final = "moisture_autopilot"
CONF_SOIL_MOISTURE_SENSOR: Final = "soil_moisture_sensor"
CONF_INTERVAL_HOURS: Final = "interval_hours"
CONF_PULSE_SECONDS: Final = "pulse_seconds"
CONF_MAX_PULSE_WATCHDOG_SECONDS: Final = "max_pulse_watchdog_seconds"
CONF_DAILY_MAX_SECONDS: Final = "daily_max_seconds"
CONF_CUSTOM_VWC_LOW_PCT: Final = "custom_vwc_low_pct"
CONF_CUSTOM_VWC_HIGH_PCT: Final = "custom_vwc_high_pct"
MIN_CUSTOM_VWC_PCT: Final = 5.0
MAX_CUSTOM_VWC_PCT: Final = 95.0
MIN_CUSTOM_VWC_SPAN_PCT: Final = 3.0
CONF_RESERVOIR_EMPTY_SENSOR: Final = "reservoir_empty_sensor"
CONF_PUMP_POWER_SENSOR: Final = "pump_power_sensor"
CONF_EC_SENSOR: Final = "ec_sensor"
CONF_PH_SENSOR: Final = "ph_sensor"
CONF_WATER_TEMP_SENSOR: Final = "water_temp_sensor"
DEFAULT_IRRIGATION_ZONE_NAME: Final = "Zone 1"
DEFAULT_INTERVAL_HOURS: Final = 24
DEFAULT_PULSE_SECONDS: Final = 20
DEFAULT_MAX_PULSE_WATCHDOG_SECONDS: Final = 60
DEFAULT_DAILY_MAX_SECONDS: Final = 180
DEFAULT_PUMP_MIN_WATTS: Final = 3.0
DEFAULT_MIN_EC_MS_CM: Final = 0.4
DEFAULT_MAX_EC_MS_CM: Final = 3.2
DEFAULT_MIN_PH: Final = 5.4
DEFAULT_MAX_PH: Final = 6.8
DEFAULT_MIN_WATER_TEMP_C: Final = 16.0
DEFAULT_MAX_WATER_TEMP_C: Final = 24.0

# Subentry: Custom Phase Recipe
SECTION_RECIPE_TEMPERATURES: Final = "recipe_temperatures"
SECTION_RECIPE_HUMIDITY_VPD: Final = "recipe_humidity_vpd"
CONF_RECIPE_NAME: Final = "recipe_name"
CONF_BASE_PHASE: Final = "base_phase"
CONF_PHOTOPERIOD_HOURS_ON: Final = "photoperiod_hours_on"
CONF_DAY_TEMP_LOW_C: Final = "day_temp_low_c"
CONF_DAY_TEMP_HIGH_C: Final = "day_temp_high_c"
CONF_NIGHT_TEMP_LOW_C: Final = "night_temp_low_c"
CONF_NIGHT_TEMP_HIGH_C: Final = "night_temp_high_c"
CONF_TARGET_RH_LOW_PCT: Final = "target_rh_low_pct"
CONF_TARGET_RH_HIGH_PCT: Final = "target_rh_high_pct"
CONF_TARGET_VPD_LOW_KPA: Final = "target_vpd_low_kpa"
CONF_TARGET_VPD_HIGH_KPA: Final = "target_vpd_high_kpa"
CONF_TARGET_LIGHT_INTENSITY_PCT: Final = "target_light_intensity_pct"

# Subentry: Curing Container
CONF_CONTAINER_NAME: Final = "container_name"
CONF_CONTAINER_HUMIDITY_SENSOR: Final = "container_humidity_sensor"
CONF_CONTAINER_TEMP_SENSOR: Final = "container_temp_sensor"
CONF_BURP_ALERT_RH_PCT: Final = "burp_alert_rh_pct"
DEFAULT_CURING_CONTAINER_NAME: Final = "Jar 1"

# Subentry: Device Binding (cross-device actuator wiring, internal only)
CONF_BINDING_NAME: Final = "binding_name"
CONF_BINDING_CONTROL_ENTITY: Final = "control_entity"
CONF_BINDING_MODE_SELECT: Final = "mode_select"
CONF_BINDING_POWER_SWITCH: Final = "power_switch"
CONF_BINDING_POWER_SENSOR: Final = "power_sensor"

# Runtime tuning & offset keys (exposed via number / switch / select entities)
OPT_DAY_TEMP_OFFSET_C: Final = "day_temp_offset_c"
OPT_NIGHT_TEMP_OFFSET_C: Final = "night_temp_offset_c"
OPT_VPD_OFFSET_KPA: Final = "vpd_offset_kpa"
OPT_MIN_EXHAUST_PCT: Final = "min_exhaust_pct"
OPT_MAX_EXHAUST_PCT: Final = "max_exhaust_pct"
OPT_MIN_CIRCULATION_PCT: Final = "min_circulation_pct"
OPT_MAX_CIRCULATION_PCT: Final = "max_circulation_pct"
OPT_CIRCULATION_BREEZE_VARIATION: Final = "circulation_breeze_variation"
OPT_MAX_LIGHT_INTENSITY_PCT: Final = "max_light_intensity_pct"
OPT_LIGHT_INTENSITY_MODE: Final = "light_intensity_mode"
OPT_SUNRISE_RAMP_MINUTES: Final = "sunrise_ramp_minutes"
OPT_AUTO_TENDING_ENABLED: Final = "auto_tending_enabled"
OPT_INSPECTION_DIM_ENABLED: Final = "inspection_dim_enabled"
CONF_ELECTRICITY_PRICE_PER_KWH: Final = "electricity_price_per_kwh"
DEFAULT_ELECTRICITY_PRICE_PER_KWH: Final = 0.32
CONF_AUTO_EXPORT_ON_FINISH: Final = "auto_export_on_finish"
DEFAULT_AUTO_EXPORT_ON_FINISH: Final = False
CONF_AUTO_EXPORT_FORMAT: Final = "auto_export_format"
EXPORT_FORMAT_JSON: Final = "json"
EXPORT_FORMAT_MARKDOWN: Final = "markdown"
EXPORT_FORMATS: Final = (EXPORT_FORMAT_JSON, EXPORT_FORMAT_MARKDOWN)
STATISTICS_RESOLUTION_DAY: Final = "day"
STATISTICS_RESOLUTION_HOUR: Final = "hour"
STATISTICS_RESOLUTIONS: Final = (STATISTICS_RESOLUTION_DAY, STATISTICS_RESOLUTION_HOUR)
STATISTICS_SOURCE_RECORDER_LTS: Final = "recorder_lts"
DEFAULT_AUTO_EXPORT_FORMAT: Final = EXPORT_FORMAT_MARKDOWN
EXPORT_DIR_NAME: Final = "kraut_control_exports"

# Run lifecycle form & action keys
CONF_RUN_NAME: Final = "run_name"
CONF_CULTIVAR: Final = "cultivar"
CONF_BREEDER: Final = "breeder"
CONF_PLANT_COUNT: Final = "plant_count"
CONF_SUBSTRATE_NOTE: Final = "substrate_note"
CONF_DRY_YIELD_GRAMS: Final = "dry_yield_grams"
CONF_EXPECTED_HARVEST_DAY: Final = "expected_harvest_day"
CONF_HARVEST_SLOT_PREFERENCE: Final = "harvest_slot_preference"
CONF_HARVEST_READY_MARKED: Final = "harvest_ready_marked"
CONF_RUN_NOTES: Final = "notes"
CONF_SAVE_EXPORT: Final = "save_export"
CONF_NEXT_PHASE: Final = "next_phase"

# Service action names & fields
SERVICE_START_NEW_RUN: Final = "start_new_run"
SERVICE_SET_PHASE_DAY: Final = "set_phase_day"
SERVICE_FINISH_RUN: Final = "finish_run"
SERVICE_UPDATE_RUN_METADATA: Final = "update_run_metadata"
SERVICE_EXPORT_DASHBOARD_CONFIG: Final = "export_dashboard_config"
SERVICE_EXPORT_RUN_DATA: Final = "export_run_data"
SERVICE_CAPTURE_SNAPSHOT: Final = "capture_snapshot"
SERVICE_UPDATE_SNAPSHOT: Final = "update_snapshot"
SERVICE_DELETE_SNAPSHOT: Final = "delete_snapshot"
SERVICE_ANALYZE_GROWBOX: Final = "analyze_growbox"
SERVICE_SET_ACTUATOR_EXCLUSION: Final = "set_actuator_exclusion"
SERVICE_ADD_JOURNAL_ENTRY: Final = "add_journal_entry"
SERVICE_UPDATE_JOURNAL_ENTRY: Final = "update_journal_entry"
SERVICE_DELETE_JOURNAL_ENTRY: Final = "delete_journal_entry"
SERVICE_RESET_CARBON_FILTER_WEAR: Final = "reset_carbon_filter_wear"
SERVICE_SHIFT_LIGHTS_ON_TIME: Final = "shift_lights_on_time"
SERVICE_SET_PHASE_PLAN: Final = "set_phase_plan"
