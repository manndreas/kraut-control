"""Declarative Settings Hub catalog definitions & shared scalar value specs.

Pure-Python single source of truth for user-facing setting groups, scalar option
bounds/defaults, display metadata, expert flags, mid-run risk markers, reload behavior,
and bilingual search keywords.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final, Literal, NamedTuple

from ..const import (
    CAMERA_SNAPSHOTS_PER_DAY_OPTIONS,
    CAMERA_VIEW_OPTIONS,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_FUSION_STRATEGY,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    DEFAULT_CIRCULATION_BREEZE_VARIATION,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
    DEFAULT_MANUAL_TARGET_RH_PCT,
    DEFAULT_MANUAL_TARGET_TEMP_C,
    DEFAULT_MANUAL_TARGET_VPD_KPA,
    DEFAULT_MAX_CIRCULATION_PCT,
    DEFAULT_MAX_EXHAUST_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_CIRCULATION_PCT,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_MIN_ODOR_EXHAUST_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_NOMINAL_PPFD_UMOL,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    EXPORT_FORMATS,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    OPT_AUTO_TENDING_ENABLED,
    OPT_CIRCULATION_BREEZE_VARIATION,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_INSPECTION_DIM_ENABLED,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_NIGHT_TEMP_DROP_C,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MAX_LIGHT_INTENSITY_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_SUNRISE_RAMP_MINUTES,
    OPT_VPD_OFFSET_KPA,
)
from ..engine.models import FusionStrategy, LightIntensityMode, ManualTargetMode

INTEGRATION_SETTINGS_URL: Final = "/config/integrations/integration/kraut_control"
SETTINGS_EXPORT_SCHEMA_VERSION: Final = 1

type CatalogSourceKind = Literal["live_control", "options", "reconfigure", "subentry"]
type SettingValueType = Literal["number", "int", "bool", "select", "time"]
type SettingScopeKind = Literal["growbox", "global", "lung_room"]
type SettingScalarValue = float | int | bool | str


class TuningBound(NamedTuple):
    """Inclusive numeric range shared by flow selectors, number entities, and clamping."""

    minimum: float
    maximum: float


@dataclass(frozen=True, slots=True)
class SettingGroupSpec:
    """Declarative metadata for a single Settings Hub topic group."""

    key: str
    icon: str
    optional: bool = False


@dataclass(frozen=True, slots=True)
class SettingValueSpec:
    """Shared scalar schema & validation rules for one editable setting."""

    option_key: str
    value_type: SettingValueType
    default: SettingScalarValue
    min_value: float | None = None
    max_value: float | None = None
    step: float | None = None
    options: tuple[str, ...] = ()
    store_as_int: bool = False
    mid_run_risky: bool = False
    scope: SettingScopeKind = "growbox"
    sync_sidebar: bool = False
    unset_on_default: bool = False


@dataclass(frozen=True, slots=True)
class SettingDefinition:
    """Declarative metadata for one setting row in the Settings Hub."""

    key: str
    group: str
    source: CatalogSourceKind
    menu_key: str
    keywords: str
    is_expert: bool = False
    requires_reload: bool = False
    unit: str | None = None
    decimals: int | None = None
    enum_section: str | None = None
    value_spec: SettingValueSpec | None = None


GLOBAL_GROUP_SPEC: Final = SettingGroupSpec(
    key="global",
    icon="mdi:earth",
    optional=False,
)

GROWBOX_GROUP_SPECS: Final[tuple[SettingGroupSpec, ...]] = (
    SettingGroupSpec(key="sensors_placement", icon="mdi:thermometer-lines", optional=False),
    SettingGroupSpec(key="light_photoperiod", icon="mdi:white-balance-sunny", optional=True),
    SettingGroupSpec(key="exhaust", icon="mdi:fan", optional=True),
    SettingGroupSpec(key="circulation", icon="mdi:weather-windy", optional=True),
    SettingGroupSpec(key="climate_vpd", icon="mdi:thermometer-water", optional=False),
    SettingGroupSpec(key="appliances", icon="mdi:air-humidifier", optional=True),
    SettingGroupSpec(key="quiet_hours", icon="mdi:weather-night", optional=True),
    SettingGroupSpec(key="lung_room", icon="mdi:home-thermometer-outline", optional=True),
    SettingGroupSpec(key="irrigation", icon="mdi:watering-can-outline", optional=True),
    SettingGroupSpec(key="curing", icon="mdi:jar-outline", optional=True),
    SettingGroupSpec(key="device_wiring", icon="mdi:connection", optional=True),
    SettingGroupSpec(key="auxiliary_safety", icon="mdi:shield-check-outline", optional=False),
    SettingGroupSpec(key="camera_export", icon="mdi:camera-outline", optional=True),
)

VALID_GROUP_KEYS: Final[frozenset[str]] = frozenset(spec.key for spec in GROWBOX_GROUP_SPECS)

SETTING_DEFINITIONS: Final[tuple[SettingDefinition, ...]] = (
    # Global tier
    SettingDefinition(
        key="register_sidebar_dashboard",
        group="global",
        source="options",
        menu_key="options_tuning",
        keywords="sidebar dashboard seitenleiste panel register_sidebar_dashboard",
        value_spec=SettingValueSpec(
            option_key=CONF_REGISTER_SIDEBAR_DASHBOARD,
            value_type="bool",
            default=DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
            scope="global",
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="show_field_guide",
        group="global",
        source="options",
        menu_key="options_tuning",
        keywords="field guide praxis guide tab handbuch show_field_guide",
        value_spec=SettingValueSpec(
            option_key=CONF_SHOW_FIELD_GUIDE,
            value_type="bool",
            default=DEFAULT_SHOW_FIELD_GUIDE,
            scope="global",
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="shared_lung_rooms",
        group="global",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="lung room lungenraum shared raumklima kwl hrv multi tent",
    ),
    SettingDefinition(
        key="ui_language",
        group="global",
        source="options",
        menu_key="ha_profile",
        keywords="language sprache locale deutsch english i18n",
    ),
    # 1. Sensors & placement
    SettingDefinition(
        key="temp_sensors",
        group="sensors_placement",
        source="reconfigure",
        menu_key="reconfigure_sensors",
        keywords="temperature sensor temperatur sonde fühler temp_sensors",
        requires_reload=True,
    ),
    SettingDefinition(
        key="humidity_sensors",
        group="sensors_placement",
        source="reconfigure",
        menu_key="reconfigure_sensors",
        keywords="humidity rh luftfeuchte feuchte sonde humidity_sensors",
        requires_reload=True,
    ),
    SettingDefinition(
        key="sensor_placements",
        group="sensors_placement",
        source="options",
        menu_key="options_placements",
        keywords="placement position canopy upper lower monitor stratification schichtung sensor_placements",
    ),
    SettingDefinition(
        key="fusion_strategy",
        group="sensors_placement",
        source="options",
        menu_key="options_tuning",
        keywords="fusion median average mean outlier sensor_fusion fusion_strategy",
        is_expert=True,
        enum_section="fusion_strategy",
        value_spec=SettingValueSpec(
            option_key=CONF_FUSION_STRATEGY,
            value_type="select",
            default=FusionStrategy.AVERAGE.value,
            options=tuple(f.value for f in FusionStrategy),
            mid_run_risky=True,
        ),
    ),
    # 2. Light & photoperiod
    SettingDefinition(
        key="grow_light",
        group="light_photoperiod",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="grow light lamp lampe led beleuchtung licht grow_light",
        requires_reload=True,
    ),
    SettingDefinition(
        key="genetics_type",
        group="light_photoperiod",
        source="reconfigure",
        menu_key="reconfigure_sensors",
        keywords="genetics photoperiod autoflower genetik 18/6 12/12 genetics_type",
        requires_reload=True,
    ),
    SettingDefinition(
        key="lights_on_time",
        group="light_photoperiod",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="lights on schedule zeitplan photoperiod sonnenaufgang shift lights_on_time",
        requires_reload=True,
    ),
    SettingDefinition(
        key="max_light_intensity",
        group="light_photoperiod",
        source="live_control",
        menu_key="live_device_config",
        keywords="max light intensity dim helligkeit lichtleistung max_light_intensity",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=OPT_MAX_LIGHT_INTENSITY_PCT,
            value_type="number",
            default=DEFAULT_MAX_LIGHT_INTENSITY_PCT,
            min_value=10.0,
            max_value=100.0,
            step=5.0,
        ),
    ),
    SettingDefinition(
        key="light_intensity_mode",
        group="light_photoperiod",
        source="live_control",
        menu_key="live_device_config",
        keywords="light mode manual preset ppfd dli helligkeitsmodus light_intensity_mode",
        enum_section="light_intensity_mode",
        value_spec=SettingValueSpec(
            option_key=OPT_LIGHT_INTENSITY_MODE,
            value_type="select",
            default=LightIntensityMode.MANUAL_PERCENT.value,
            options=tuple(m.value for m in LightIntensityMode),
        ),
    ),
    SettingDefinition(
        key="sunrise_ramp_duration",
        group="light_photoperiod",
        source="live_control",
        menu_key="live_device_config",
        keywords="sunrise sunset ramp sonnenaufgang sonnenuntergang dimmrampe sunrise_ramp_minutes",
        is_expert=True,
        unit="min",
        value_spec=SettingValueSpec(
            option_key=OPT_SUNRISE_RAMP_MINUTES,
            value_type="number",
            default=DEFAULT_SUNRISE_RAMP_MINUTES,
            min_value=0.0,
            max_value=90.0,
            step=5.0,
        ),
    ),
    SettingDefinition(
        key="inspection_dim_enabled",
        group="light_photoperiod",
        source="live_control",
        menu_key="live_device_config",
        keywords="inspection dim tending pflege licht dimmen inspection_dim_enabled",
        value_spec=SettingValueSpec(
            option_key=OPT_INSPECTION_DIM_ENABLED,
            value_type="bool",
            default=True,
        ),
    ),
    SettingDefinition(
        key="autoflower_hours_on",
        group="light_photoperiod",
        source="options",
        menu_key="options_tuning",
        keywords="autoflower hours photoperiod lichtstunden 18 20 autoflower_hours_on",
        unit="h",
        value_spec=SettingValueSpec(
            option_key=CONF_AUTOFLOWER_HOURS_ON,
            value_type="number",
            default=DEFAULT_AUTOFLOWER_HOURS_ON,
            min_value=12.0,
            max_value=24.0,
            step=1.0,
            mid_run_risky=True,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="min_dim_percent",
        group="light_photoperiod",
        source="options",
        menu_key="options_tuning",
        keywords="min dim minimum dimmwert led driver cutoff min_dim_percent",
        is_expert=True,
        requires_reload=True,
        unit="%",
        value_spec=SettingValueSpec(
            option_key=CONF_MIN_DIM_PERCENT,
            value_type="number",
            default=DEFAULT_MIN_DIM_PERCENT,
            min_value=1.0,
            max_value=40.0,
            step=1.0,
            mid_run_risky=True,
        ),
    ),
    SettingDefinition(
        key="heat_limited_light_max_cut_pct",
        group="light_photoperiod",
        source="options",
        menu_key="options_tuning",
        keywords="heat limited light cut dimmen hitze sommer heat_limited_light_max_cut_pct",
        is_expert=True,
        unit="%",
        value_spec=SettingValueSpec(
            option_key=CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
            value_type="number",
            default=DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
            min_value=0.0,
            max_value=MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
            step=1.0,
            mid_run_risky=True,
        ),
    ),
    # 3. Exhaust & carbon filter
    SettingDefinition(
        key="exhaust_fan",
        group="exhaust",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="exhaust fan abluft lüfter rohrlüfter ac infinity uis exhaust_fan",
        requires_reload=True,
    ),
    SettingDefinition(
        key="carbon_filter_installed",
        group="exhaust",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="carbon filter akf aktivkohle geruch 68 rh carbon_filter_installed",
        requires_reload=True,
    ),
    SettingDefinition(
        key="min_exhaust_speed",
        group="exhaust",
        source="live_control",
        menu_key="live_device_config",
        keywords="min exhaust abluft minimum unterdruck geruch min_exhaust_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=OPT_MIN_EXHAUST_PCT,
            value_type="number",
            default=DEFAULT_MIN_ODOR_EXHAUST_PCT,
            min_value=0.0,
            max_value=100.0,
            step=5.0,
        ),
    ),
    SettingDefinition(
        key="max_exhaust_speed",
        group="exhaust",
        source="live_control",
        menu_key="live_device_config",
        keywords="max exhaust abluft maximum lautstärke limit max_exhaust_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=OPT_MAX_EXHAUST_PCT,
            value_type="number",
            default=DEFAULT_MAX_EXHAUST_PCT,
            min_value=20.0,
            max_value=100.0,
            step=5.0,
        ),
    ),
    # 4. Circulation
    SettingDefinition(
        key="circulation_fans",
        group="circulation",
        source="reconfigure",
        menu_key="reconfigure_actuators",
        keywords="circulation fan umluft ventilator canopy airflow circulation_fans",
        requires_reload=True,
    ),
    SettingDefinition(
        key="min_circulation_speed",
        group="circulation",
        source="live_control",
        menu_key="live_device_config",
        keywords="min circulation umluft minimum min_circulation_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=OPT_MIN_CIRCULATION_PCT,
            value_type="number",
            default=DEFAULT_MIN_CIRCULATION_PCT,
            min_value=0.0,
            max_value=100.0,
            step=5.0,
        ),
    ),
    SettingDefinition(
        key="max_circulation_speed",
        group="circulation",
        source="live_control",
        menu_key="live_device_config",
        keywords="max circulation umluft maximum windburn max_circulation_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=OPT_MAX_CIRCULATION_PCT,
            value_type="number",
            default=DEFAULT_MAX_CIRCULATION_PCT,
            min_value=10.0,
            max_value=100.0,
            step=5.0,
        ),
    ),
    SettingDefinition(
        key="circulation_breeze_variation",
        group="circulation",
        source="live_control",
        menu_key="live_device_config",
        keywords="breeze variation windböen naturwind umluft circulation_breeze_variation",
        value_spec=SettingValueSpec(
            option_key=OPT_CIRCULATION_BREEZE_VARIATION,
            value_type="bool",
            default=DEFAULT_CIRCULATION_BREEZE_VARIATION,
        ),
    ),
    # 5. Climate & Leaf VPD
    SettingDefinition(
        key="day_temp_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="day temperature offset tag temperatur korrektur day_temp_offset_c",
        unit="°C",
        decimals=1,
        value_spec=SettingValueSpec(
            option_key=OPT_DAY_TEMP_OFFSET_C,
            value_type="number",
            default=0.0,
            min_value=-5.0,
            max_value=5.0,
            step=0.5,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="night_temp_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="night temperature offset nacht temperatur korrektur night_temp_offset_c",
        unit="°C",
        decimals=1,
        value_spec=SettingValueSpec(
            option_key=OPT_NIGHT_TEMP_OFFSET_C,
            value_type="number",
            default=0.0,
            min_value=-5.0,
            max_value=5.0,
            step=0.5,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="vpd_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="vpd offset leaf dampfdruckdefizit kpa vpd_offset_kpa",
        unit="kPa",
        decimals=2,
        value_spec=SettingValueSpec(
            option_key=OPT_VPD_OFFSET_KPA,
            value_type="number",
            default=0.0,
            min_value=-0.5,
            max_value=0.5,
            step=0.05,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="manual_target_mode",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="manual target mode manuell zielwerte vpd temp rlf rh manual_target_mode",
        enum_section="manual_target_mode",
        value_spec=SettingValueSpec(
            option_key=OPT_MANUAL_TARGET_MODE,
            value_type="select",
            default=ManualTargetMode.TEMP_VPD.value,
            options=tuple(m.value for m in ManualTargetMode),
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="manual_target_temp",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="manual target temperature manuell ziel temperatur sollwert manual_target_temp_c",
        unit="°C",
        decimals=1,
        value_spec=SettingValueSpec(
            option_key=OPT_MANUAL_TARGET_TEMP_C,
            value_type="number",
            default=DEFAULT_MANUAL_TARGET_TEMP_C,
            min_value=12.0,
            max_value=32.0,
            step=0.5,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="manual_target_rh",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="manual target rh humidity manuell ziel rlf luftfeuchte sollwert manual_target_rh_pct",
        unit="%",
        decimals=0,
        value_spec=SettingValueSpec(
            option_key=OPT_MANUAL_TARGET_RH_PCT,
            value_type="number",
            default=DEFAULT_MANUAL_TARGET_RH_PCT,
            min_value=25.0,
            max_value=80.0,
            step=1.0,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="manual_target_vpd",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="manual target vpd leaf manuell ziel dampfdruckdefizit kpa manual_target_vpd_kpa",
        unit="kPa",
        decimals=2,
        value_spec=SettingValueSpec(
            option_key=OPT_MANUAL_TARGET_VPD_KPA,
            value_type="number",
            default=DEFAULT_MANUAL_TARGET_VPD_KPA,
            min_value=0.3,
            max_value=2.2,
            step=0.05,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="manual_night_temp_drop",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="manual night temp drop absenkung nacht temperatur manual_night_temp_drop_c",
        is_expert=True,
        unit="°C",
        decimals=1,
        value_spec=SettingValueSpec(
            option_key=OPT_MANUAL_NIGHT_TEMP_DROP_C,
            value_type="number",
            default=DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
            min_value=0.0,
            max_value=8.0,
            step=0.5,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="day_leaf_temp_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="day leaf temperature offset blatt temperatur vpd day_leaf_temp_offset_c",
        is_expert=True,
        unit="°C",
        decimals=1,
        value_spec=SettingValueSpec(
            option_key=CONF_DAY_LEAF_TEMP_OFFSET_C,
            value_type="number",
            default=DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
            min_value=-5.0,
            max_value=2.0,
            step=0.1,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="night_leaf_temp_offset",
        group="climate_vpd",
        source="live_control",
        menu_key="live_device_config",
        keywords="night leaf temperature offset blatt temperatur nacht night_leaf_temp_offset_c",
        is_expert=True,
        unit="°C",
        decimals=1,
        value_spec=SettingValueSpec(
            option_key=CONF_NIGHT_LEAF_TEMP_OFFSET_C,
            value_type="number",
            default=DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
            min_value=-3.0,
            max_value=2.0,
            step=0.1,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="propagation_dome_used",
        group="climate_vpd",
        source="options",
        menu_key="options_tuning",
        keywords="propagation dome haube anzucht sämling steckling propagation_dome_used",
        value_spec=SettingValueSpec(
            option_key=CONF_PROPAGATION_DOME_USED,
            value_type="bool",
            default=False,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="phase_recipe",
        group="climate_vpd",
        source="subentry",
        menu_key="subentry_phase_recipe",
        keywords="custom phase recipe rezept zielband phase_recipe",
    ),
    # 6. Climate appliances
    SettingDefinition(
        key="humidifier",
        group="appliances",
        source="reconfigure",
        menu_key="reconfigure_climate",
        keywords="humidifier befeuchter luftbefeuchter",
        requires_reload=True,
    ),
    SettingDefinition(
        key="dehumidifier",
        group="appliances",
        source="reconfigure",
        menu_key="reconfigure_climate",
        keywords="dehumidifier entfeuchter luftentfeuchter",
        requires_reload=True,
    ),
    SettingDefinition(
        key="heater",
        group="appliances",
        source="reconfigure",
        menu_key="reconfigure_climate",
        keywords="heater heizung heizmatte tubenheizung",
        requires_reload=True,
    ),
    SettingDefinition(
        key="cooler",
        group="appliances",
        source="reconfigure",
        menu_key="reconfigure_climate",
        keywords="cooler klimaanlage kühlung ac",
        requires_reload=True,
    ),
    # 7. Quiet hours
    SettingDefinition(
        key="quiet_hours_enabled",
        group="quiet_hours",
        source="live_control",
        menu_key="live_device_config",
        keywords="quiet hours nachtruhe leise lautstärke schalter quiet_hours_enabled",
        value_spec=SettingValueSpec(
            option_key=CONF_QUIET_HOURS_ENABLED,
            value_type="bool",
            default=False,
        ),
    ),
    SettingDefinition(
        key="quiet_hours_start",
        group="quiet_hours",
        source="options",
        menu_key="options_tuning",
        keywords="quiet hours window start beginn nachtruhe zeitfenster quiet_hours_start",
        value_spec=SettingValueSpec(
            option_key=CONF_QUIET_HOURS_START,
            value_type="time",
            default=DEFAULT_QUIET_HOURS_START,
        ),
    ),
    SettingDefinition(
        key="quiet_hours_end",
        group="quiet_hours",
        source="options",
        menu_key="options_tuning",
        keywords="quiet hours window end ende nachtruhe zeitfenster quiet_hours_end",
        value_spec=SettingValueSpec(
            option_key=CONF_QUIET_HOURS_END,
            value_type="time",
            default=DEFAULT_QUIET_HOURS_END,
        ),
    ),
    SettingDefinition(
        key="quiet_max_fan_pct",
        group="quiet_hours",
        source="options",
        menu_key="options_tuning",
        keywords="quiet max fan abluft nachtruhe limit quiet_max_fan_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=CONF_QUIET_MAX_FAN_PCT,
            value_type="number",
            default=DEFAULT_QUIET_MAX_FAN_PCT,
            min_value=10.0,
            max_value=100.0,
            step=5.0,
        ),
    ),
    SettingDefinition(
        key="quiet_max_circulation_pct",
        group="quiet_hours",
        source="options",
        menu_key="options_tuning",
        keywords="quiet max circulation umluft nachtruhe limit quiet_max_circulation_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=CONF_QUIET_MAX_CIRCULATION_PCT,
            value_type="number",
            default=DEFAULT_QUIET_MAX_CIRCULATION_PCT,
            min_value=10.0,
            max_value=100.0,
            step=5.0,
        ),
    ),
    # 8. Lung Room
    SettingDefinition(
        key="lung_room_identity",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="lung room lungenraum raum sensors aktoren room_name",
    ),
    SettingDefinition(
        key="lung_room_max_rh",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room max rh mold ceiling schimmelgrenze max_room_rh_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=CONF_MAX_ROOM_RH_PCT,
            value_type="number",
            default=DEFAULT_LUNG_ROOM_MAX_RH_PCT,
            min_value=45.0,
            max_value=75.0,
            step=1.0,
            scope="lung_room",
        ),
    ),
    SettingDefinition(
        key="lung_room_min_temp",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room min temp komfort temperatur min_room_temp_c",
        unit="°C",
        decimals=1,
        value_spec=SettingValueSpec(
            option_key=CONF_MIN_ROOM_TEMP_C,
            value_type="number",
            default=DEFAULT_LUNG_ROOM_MIN_TEMP_C,
            min_value=12.0,
            max_value=26.0,
            step=0.5,
            scope="lung_room",
        ),
    ),
    SettingDefinition(
        key="lung_room_max_temp",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room max temp komfort temperatur max_room_temp_c",
        unit="°C",
        decimals=1,
        value_spec=SettingValueSpec(
            option_key=CONF_MAX_ROOM_TEMP_C,
            value_type="number",
            default=DEFAULT_LUNG_ROOM_MAX_TEMP_C,
            min_value=16.0,
            max_value=32.0,
            step=0.5,
            scope="lung_room",
        ),
    ),
    SettingDefinition(
        key="lung_room_min_ventilation",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room min ventilation kwl hrv wohnraumlüftung min_room_ventilation_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=CONF_MIN_ROOM_VENTILATION_PCT,
            value_type="number",
            default=DEFAULT_MIN_ROOM_VENTILATION_PCT,
            min_value=0.0,
            max_value=100.0,
            step=5.0,
            scope="lung_room",
        ),
    ),
    SettingDefinition(
        key="lung_room_max_ventilation",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room max ventilation kwl hrv wohnraumlüftung max_room_ventilation_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=CONF_MAX_ROOM_VENTILATION_PCT,
            value_type="number",
            default=DEFAULT_MAX_ROOM_VENTILATION_PCT,
            min_value=10.0,
            max_value=100.0,
            step=5.0,
            scope="lung_room",
        ),
    ),
    SettingDefinition(
        key="lung_room_quiet_hours_enabled",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room quiet hours nachtruhe raum lung_room_quiet_hours_enabled",
        value_spec=SettingValueSpec(
            option_key=CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
            value_type="bool",
            default=False,
            scope="lung_room",
        ),
    ),
    SettingDefinition(
        key="lung_room_quiet_max_ventilation",
        group="lung_room",
        source="live_control",
        menu_key="live_lung_room_config",
        keywords="lung room quiet max ventilation kwl nachtruhe lung_room_quiet_max_ventilation_pct",
        unit="%",
        value_spec=SettingValueSpec(
            option_key=CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
            value_type="number",
            default=DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
            min_value=0.0,
            max_value=100.0,
            step=5.0,
            scope="lung_room",
        ),
    ),
    SettingDefinition(
        key="lung_room_quiet_window",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="lung room quiet window pause appliances nachtruhe zeitfenster",
    ),
    SettingDefinition(
        key="lung_room_ventilation_physics",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="wrg erv hrv summer bypass sommerbypass odor unterdruck negative pressure",
        is_expert=True,
    ),
    SettingDefinition(
        key="lung_room_standby_policy",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="standby release policy baseline preset lung room",
        is_expert=True,
    ),
    SettingDefinition(
        key="lung_room_windows",
        group="lung_room",
        source="subentry",
        menu_key="subentry_lung_room",
        keywords="window fenster kontakt pause delay window_sensors",
    ),
    # 9. Irrigation zones
    SettingDefinition(
        key="irrigation_zone_mode",
        group="irrigation",
        source="subentry",
        menu_key="subentry_irrigation",
        keywords="irrigation bewässerung zone substrate substrat mode ventil pumpe",
    ),
    SettingDefinition(
        key="irrigation_zone_vwc",
        group="irrigation",
        source="subentry",
        menu_key="subentry_irrigation",
        keywords="vwc soil moisture bodenfeuchte custom band dryback crop steering",
    ),
    SettingDefinition(
        key="irrigation_zone_watchdogs",
        group="irrigation",
        source="subentry",
        menu_key="subentry_irrigation",
        keywords="pulse watchdog daily budget interval gießdauer sicherheit",
    ),
    SettingDefinition(
        key="irrigation_zone_reservoir",
        group="irrigation",
        source="subentry",
        menu_key="subentry_irrigation",
        keywords="reservoir tank ec ph water temp wassertemperatur pumpe watt",
    ),
    # 10. Curing containers
    SettingDefinition(
        key="curing_container_sensor",
        group="curing",
        source="subentry",
        menu_key="subentry_curing",
        keywords="curing jar glas grove bag humidity sensor burp",
    ),
    SettingDefinition(
        key="curing_container_burp",
        group="curing",
        source="subentry",
        menu_key="subentry_curing",
        keywords="burp alert rh lüften curing schwelle burp_alert_rh_pct",
        unit="%",
    ),
    # 11. Device wiring
    SettingDefinition(
        key="device_binding_row",
        group="device_wiring",
        source="subentry",
        menu_key="subentry_device_wiring",
        keywords="device binding wiring smart plug steckdose power switch mode select",
    ),
    # 12. Auxiliary sensors, energy & safety
    SettingDefinition(
        key="ir_leaf_temp_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="ir leaf temperature infrarot blatt sensor ir_leaf_temp_sensor",
    ),
    SettingDefinition(
        key="tent_door_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="door tür kontakt zelt tending tent_door_sensor",
    ),
    SettingDefinition(
        key="auto_tending_enabled",
        group="auxiliary_safety",
        source="live_control",
        menu_key="live_device_config",
        keywords="auto tending tür automatik pause pflege auto_tending_enabled",
        value_spec=SettingValueSpec(
            option_key=OPT_AUTO_TENDING_ENABLED,
            value_type="bool",
            default=False,
        ),
    ),
    SettingDefinition(
        key="tent_door_open_delay_seconds",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="door delay debounce entprellung sekunden tent_door_open_delay_seconds",
        is_expert=True,
        unit="s",
        value_spec=SettingValueSpec(
            option_key=CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
            value_type="int",
            default=int(DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS),
            min_value=0.0,
            max_value=300.0,
            step=5.0,
        ),
    ),
    SettingDefinition(
        key="leak_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="leak water wasserleck notaus p0 sicherheit leak_sensor",
    ),
    SettingDefinition(
        key="ppfd_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="ppfd lux dli par lichtsensor ppfd_sensor",
    ),
    SettingDefinition(
        key="lux_to_ppfd_factor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="lux ppfd factor umrechnung faktor lux_to_ppfd_factor",
        is_expert=True,
        decimals=4,
        value_spec=SettingValueSpec(
            option_key=CONF_LUX_TO_PPFD_FACTOR,
            value_type="number",
            default=DEFAULT_LUX_TO_PPFD_FACTOR,
            min_value=0.005,
            max_value=0.05,
            step=0.001,
        ),
    ),
    SettingDefinition(
        key="nominal_ppfd_umol",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="nominal ppfd 100 max lamp spektrum nominal_ppfd_umol",
        is_expert=True,
        unit="µmol/m²/s",
        value_spec=SettingValueSpec(
            option_key=CONF_NOMINAL_PPFD_UMOL,
            value_type="number",
            default=DEFAULT_NOMINAL_PPFD_UMOL,
            min_value=50.0,
            max_value=2500.0,
            step=10.0,
            unset_on_default=True,
        ),
    ),
    SettingDefinition(
        key="co2_sensor",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="co2 ppm frischluft kwl co2_sensor",
    ),
    SettingDefinition(
        key="outdoor_sensors",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="outdoor weather außen wetter luftfeuchte outdoor_weather_entity",
    ),
    SettingDefinition(
        key="ai_task_entity",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="ai ki grow check analyse task ai_task_entity",
    ),
    SettingDefinition(
        key="power_sensors",
        group="auxiliary_safety",
        source="options",
        menu_key="options_auxiliary",
        keywords="power watt strom leistung energie fault tank power_sensor",
    ),
    SettingDefinition(
        key="electricity_price_per_kwh",
        group="auxiliary_safety",
        source="options",
        menu_key="options_tuning",
        keywords="electricity price strompreis kwh kosten tarif electricity_price_per_kwh",
        decimals=2,
        value_spec=SettingValueSpec(
            option_key=CONF_ELECTRICITY_PRICE_PER_KWH,
            value_type="number",
            default=DEFAULT_ELECTRICITY_PRICE_PER_KWH,
            min_value=0.0,
            max_value=5.0,
            step=0.01,
        ),
    ),
    SettingDefinition(
        key="manual_hold_minutes",
        group="auxiliary_safety",
        source="options",
        menu_key="options_tuning",
        keywords="manual hold override haltezeit minuten manual_hold_minutes",
        is_expert=True,
        requires_reload=True,
        unit="min",
        value_spec=SettingValueSpec(
            option_key=CONF_MANUAL_HOLD_MINUTES,
            value_type="int",
            default=DEFAULT_MANUAL_HOLD_MINUTES,
            min_value=0.0,
            max_value=240.0,
            step=5.0,
        ),
    ),
    # 13. Camera, timelapse & export
    SettingDefinition(
        key="tent_camera",
        group="camera_export",
        source="options",
        menu_key="options_camera",
        keywords="camera kamera bild stream foto tent_camera",
    ),
    SettingDefinition(
        key="camera_view",
        group="camera_export",
        source="options",
        menu_key="options_camera",
        keywords="camera view live auto stream kameraansicht camera_view",
        enum_section="camera_view",
        value_spec=SettingValueSpec(
            option_key=CONF_CAMERA_VIEW,
            value_type="select",
            default=DEFAULT_CAMERA_VIEW,
            options=CAMERA_VIEW_OPTIONS,
            sync_sidebar=True,
        ),
    ),
    SettingDefinition(
        key="camera_snapshots_per_day",
        group="camera_export",
        source="options",
        menu_key="options_camera",
        keywords="snapshots fotos pro tag zeitraffer camera_snapshots_per_day",
        value_spec=SettingValueSpec(
            option_key=CONF_CAMERA_SNAPSHOTS_PER_DAY,
            value_type="select",
            default=DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
            options=CAMERA_SNAPSHOTS_PER_DAY_OPTIONS,
            store_as_int=True,
        ),
    ),
    SettingDefinition(
        key="camera_timelapse_gif",
        group="camera_export",
        source="options",
        menu_key="options_camera",
        keywords="timelapse gif zeitraffer animation camera_timelapse_gif",
        value_spec=SettingValueSpec(
            option_key=CONF_CAMERA_TIMELAPSE_GIF,
            value_type="bool",
            default=DEFAULT_CAMERA_TIMELAPSE_GIF,
        ),
    ),
    SettingDefinition(
        key="auto_export_on_finish",
        group="camera_export",
        source="options",
        menu_key="options_tuning",
        keywords="auto export bericht report markdown json zip auto_export_on_finish",
        value_spec=SettingValueSpec(
            option_key=CONF_AUTO_EXPORT_ON_FINISH,
            value_type="bool",
            default=DEFAULT_AUTO_EXPORT_ON_FINISH,
        ),
    ),
    SettingDefinition(
        key="auto_export_format",
        group="camera_export",
        source="options",
        menu_key="options_tuning",
        keywords="auto export format markdown json bericht auto_export_format",
        enum_section="export_format",
        value_spec=SettingValueSpec(
            option_key=CONF_AUTO_EXPORT_FORMAT,
            value_type="select",
            default=DEFAULT_AUTO_EXPORT_FORMAT,
            options=EXPORT_FORMATS,
        ),
    ),
)

SETTING_DEFINITIONS_BY_KEY: Final[dict[str, SettingDefinition]] = {
    defn.key: defn for defn in SETTING_DEFINITIONS
}

SETTING_DEFINITIONS_BY_OPTION_KEY: Final[dict[str, SettingDefinition]] = {
    defn.value_spec.option_key: defn for defn in SETTING_DEFINITIONS if defn.value_spec is not None
}

EXPORTABLE_SETTING_KEYS: Final[tuple[str, ...]] = tuple(
    defn.key
    for defn in SETTING_DEFINITIONS
    if defn.value_spec is not None and defn.value_spec.scope == "growbox"
)

# Derived directly from SETTING_DEFINITIONS so clamping, entities, and flows never drift.
TUNING_BOUNDS: Final[Mapping[str, TuningBound]] = {
    defn.value_spec.option_key: TuningBound(
        defn.value_spec.min_value,
        defn.value_spec.max_value,
    )
    for defn in SETTING_DEFINITIONS
    if defn.value_spec is not None
    and defn.value_spec.min_value is not None
    and defn.value_spec.max_value is not None
}
