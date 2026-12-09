"""Home Assistant-free constants and defaults for KrautControl."""

from __future__ import annotations

from typing import Final

DOMAIN: Final = "kraut_control"
DEFAULT_NAME: Final = "Growbox"

# ConfigSubentry types (ADR-1)
SUBENTRY_TYPE_LUNG_ROOM: Final = "lung_room"
SUBENTRY_TYPE_IRRIGATION_ZONE: Final = "irrigation_zone"
SUBENTRY_TYPE_PHASE_RECIPE: Final = "phase_recipe"
SUBENTRY_TYPE_CURING_CONTAINER: Final = "curing_container"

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

# Dew-point & condensation margins
DEFAULT_MIN_DEW_POINT_SPREAD_C: Final = 2.5
FLOWER_MIN_DEW_POINT_SPREAD_C: Final = 3.0
LATE_FLOWER_MIN_DEW_POINT_SPREAD_C: Final = 3.5

# Ventilation feasibility & PI asymptotic authority floors
DEFAULT_VENT_TEMP_DEADBAND_C: Final = 0.5
DEFAULT_VENT_AH_DEADBAND_G_M3: Final = 0.5
DEFAULT_COOLING_AUTHORITY_FLOOR_C: Final = 1.2
DEFAULT_DRYING_AUTHORITY_FLOOR_G_M3: Final = 0.6

# Carbon filter (AKF), safety & connoisseur curing thresholds
DEFAULT_CARBON_FILTER_INSTALLED: Final = True
DEFAULT_CARBON_FILTER_MAX_RH_PCT: Final = 68.0
CARBON_FILTER_WEAR_BASE_RH_PCT: Final = 60.0
DEFAULT_THERMAL_DIM_START_TEMP_C: Final = 31.0
DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C: Final = 43.0
DEFAULT_LUNG_ROOM_MAX_RH_PCT: Final = 62.0
DEFAULT_CURING_JAR_BURP_RH_PCT: Final = 64.0
DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT: Final = 58.0
DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT: Final = 62.0

# Actuator & runtime ergonomics defaults
DEFAULT_AUTOFLOWER_HOURS_ON: Final = 18.0
DEFAULT_MIN_DIM_PERCENT: Final = 10.0
DEFAULT_STARTUP_GRACE_SECONDS: Final = 90
DEFAULT_MANUAL_HOLD_MINUTES: Final = 30
DEFAULT_MAINTENANCE_PAUSE_MINUTES: Final = 30
DEFAULT_INSPECTION_LIGHT_DIM_PCT: Final = 15.0
