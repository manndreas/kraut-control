"""Declarative Settings Hub catalog definitions & shared scalar value specs.

Pure-Python single source of truth for user-facing setting groups, scalar option
bounds/defaults, display metadata, expert flags, mid-run risk markers, reload behavior,
and bilingual search keywords.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final, Literal, NamedTuple, TypeGuard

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
    CONF_GENETICS_TYPE,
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
from ..engine.models import FusionStrategy, GeneticsType, LightIntensityMode, ManualTargetMode

INTEGRATION_SETTINGS_URL: Final = "/config/integrations/integration/kraut_control"
SETTINGS_EXPORT_SCHEMA_VERSION: Final = 1

type CatalogSourceKind = Literal["live_control", "options", "reconfigure", "subentry"]
type SettingValueType = Literal["number", "int", "bool", "select", "time"]
type SettingScopeKind = Literal["growbox", "global", "lung_room"]
type SettingScalarValue = float | int | bool | str

_TIME_DEFAULT_RE: Final = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$")


def _is_finite_number(value: object) -> TypeGuard[int | float]:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _validate_numeric_spec(spec: SettingValueSpec) -> None:
    if spec.options or spec.store_as_int:
        raise ValueError(f"Numeric setting '{spec.option_key}' cannot define select options")
    if (
        not _is_finite_number(spec.min_value)
        or not _is_finite_number(spec.max_value)
        or not _is_finite_number(spec.step)
    ):
        raise ValueError(
            f"Numeric setting '{spec.option_key}' requires finite min_value, max_value, and step"
        )
    if spec.min_value >= spec.max_value:
        raise ValueError(
            f"Setting '{spec.option_key}' min_value ({spec.min_value}) must be < "
            f"max_value ({spec.max_value})"
        )
    if spec.step <= 0:
        raise ValueError(f"Setting '{spec.option_key}' step ({spec.step}) must be > 0")
    if spec.value_type == "int":
        if type(spec.default) is not int:
            raise ValueError(f"Int setting '{spec.option_key}' requires an int default")
        default_num = float(spec.default)
    else:
        if not _is_finite_number(spec.default):
            raise ValueError(
                f"Number setting '{spec.option_key}' requires a finite numeric default"
            )
        default_num = float(spec.default)
    if not (spec.min_value <= default_num <= spec.max_value):
        raise ValueError(
            f"Setting '{spec.option_key}' default {spec.default!r} is outside "
            f"[{spec.min_value}, {spec.max_value}]"
        )


def _validate_select_spec(spec: SettingValueSpec) -> None:
    if spec.min_value is not None or spec.max_value is not None or spec.step is not None:
        raise ValueError(f"Select setting '{spec.option_key}' cannot define numeric bounds")
    if not spec.options or len(spec.options) != len(set(spec.options)):
        raise ValueError(f"Select setting '{spec.option_key}' requires non-empty unique options")
    if spec.store_as_int:
        if any(
            not (opt.isascii() and opt.isdigit() and str(int(opt)) == opt) for opt in spec.options
        ):
            raise ValueError(
                f"Integer select setting '{spec.option_key}' options must be canonical digit strings"
            )
        if type(spec.default) is not int or str(spec.default) not in spec.options:
            raise ValueError(
                f"Integer select setting '{spec.option_key}' default {spec.default!r} "
                "must be an int present in options"
            )
    elif not isinstance(spec.default, str) or spec.default not in spec.options:
        raise ValueError(
            f"Select setting '{spec.option_key}' default {spec.default!r} must be in options"
        )


def _validate_bool_or_time_spec(spec: SettingValueSpec) -> None:
    if (
        spec.min_value is not None
        or spec.max_value is not None
        or spec.step is not None
        or spec.options
        or spec.store_as_int
    ):
        raise ValueError(
            f"{spec.value_type.capitalize()} setting '{spec.option_key}' "
            "cannot define bounds or select options"
        )
    if spec.value_type == "bool":
        if not isinstance(spec.default, bool):
            raise ValueError(f"Bool setting '{spec.option_key}' requires a bool default")
    elif not isinstance(spec.default, str) or _TIME_DEFAULT_RE.match(spec.default) is None:
        raise ValueError(
            f"Time setting '{spec.option_key}' default {spec.default!r} must be HH:MM[:SS]"
        )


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

    def __post_init__(self) -> None:
        """Fail fast on invalid bounds, options, or defaults when defining catalog specs."""
        if not self.option_key.strip():
            raise ValueError("SettingValueSpec.option_key must be non-empty")
        if self.value_type in ("number", "int"):
            _validate_numeric_spec(self)
        elif self.value_type == "select":
            _validate_select_spec(self)
        else:
            _validate_bool_or_time_spec(self)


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

    def __post_init__(self) -> None:
        """Reject malformed keys, negative decimals, or misplaced enum sections."""
        if not self.key.strip():
            raise ValueError("SettingDefinition.key must be non-empty")
        if self.decimals is not None and self.decimals < 0:
            raise ValueError(f"Setting '{self.key}' decimals ({self.decimals}) must be >= 0")
        if self.enum_section is not None and (
            self.value_spec is None or self.value_spec.value_type != "select"
        ):
            raise ValueError(
                f"Setting '{self.key}' defines enum_section without a select value_spec"
            )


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
    SettingGroupSpec(key="curing", icon="mdi:bottle-tonic-outline", optional=True),
    SettingGroupSpec(key="device_wiring", icon="mdi:connection", optional=True),
    SettingGroupSpec(key="auxiliary_safety", icon="mdi:shield-check-outline", optional=False),
    SettingGroupSpec(key="camera_export", icon="mdi:camera-outline", optional=False),
)

VALID_GROUP_KEYS: Final[frozenset[str]] = frozenset(spec.key for spec in GROWBOX_GROUP_SPECS)


def _live_setting(
    key: str,
    group: str,
    keywords: str,
    *,
    option_key: str,
    value_type: SettingValueType,
    default: SettingScalarValue,
    min_value: float | None = None,
    max_value: float | None = None,
    step: float | None = None,
    options: tuple[str, ...] = (),
    scope: Literal["growbox", "lung_room"] = "growbox",
    sync_sidebar: bool = False,
    is_expert: bool = False,
    unit: str | None = None,
    decimals: int | None = None,
    enum_section: str | None = None,
) -> SettingDefinition:
    """Build a declarative live-control catalog entry."""
    return SettingDefinition(
        key=key,
        group=group,
        source="live_control",
        menu_key="live_lung_room_config" if scope == "lung_room" else "live_device_config",
        keywords=keywords,
        is_expert=is_expert,
        unit=unit,
        decimals=decimals,
        enum_section=enum_section,
        value_spec=SettingValueSpec(
            option_key=option_key,
            value_type=value_type,
            default=default,
            min_value=min_value,
            max_value=max_value,
            step=step,
            options=options,
            scope=scope,
            sync_sidebar=sync_sidebar,
        ),
    )


def _option_setting(
    key: str,
    group: str,
    keywords: str,
    *,
    option_key: str,
    value_type: SettingValueType,
    default: SettingScalarValue,
    menu_key: str = "options_tuning",
    min_value: float | None = None,
    max_value: float | None = None,
    step: float | None = None,
    options: tuple[str, ...] = (),
    store_as_int: bool = False,
    mid_run_risky: bool = False,
    scope: Literal["growbox", "global"] = "growbox",
    sync_sidebar: bool = False,
    unset_on_default: bool = False,
    is_expert: bool = False,
    requires_reload: bool = False,
    unit: str | None = None,
    decimals: int | None = None,
    enum_section: str | None = None,
) -> SettingDefinition:
    """Build a declarative scalar options-flow catalog entry."""
    return SettingDefinition(
        key=key,
        group=group,
        source="options",
        menu_key=menu_key,
        keywords=keywords,
        is_expert=is_expert,
        requires_reload=requires_reload,
        unit=unit,
        decimals=decimals,
        enum_section=enum_section,
        value_spec=SettingValueSpec(
            option_key=option_key,
            value_type=value_type,
            default=default,
            min_value=min_value,
            max_value=max_value,
            step=step,
            options=options,
            store_as_int=store_as_int,
            mid_run_risky=mid_run_risky,
            scope=scope,
            sync_sidebar=sync_sidebar,
            unset_on_default=unset_on_default,
        ),
    )


def _option_entry(
    key: str,
    group: str,
    menu_key: str,
    keywords: str,
) -> SettingDefinition:
    """Build a non-scalar options-flow navigation entry (entity pickers, placements, profile)."""
    return SettingDefinition(
        key=key,
        group=group,
        source="options",
        menu_key=menu_key,
        keywords=keywords,
    )


def _reconfigure_setting(
    key: str,
    group: str,
    menu_key: str,
    keywords: str,
) -> SettingDefinition:
    """Build a reconfigure-step entry (always reloads on commit)."""
    return SettingDefinition(
        key=key,
        group=group,
        source="reconfigure",
        menu_key=menu_key,
        keywords=keywords,
        requires_reload=True,
    )


def _subentry_setting(
    key: str,
    group: str,
    menu_key: str,
    keywords: str,
    *,
    is_expert: bool = False,
    unit: str | None = None,
) -> SettingDefinition:
    """Build a subentry-managed catalog entry."""
    return SettingDefinition(
        key=key,
        group=group,
        source="subentry",
        menu_key=menu_key,
        keywords=keywords,
        is_expert=is_expert,
        unit=unit,
    )


SETTING_DEFINITIONS: Final[tuple[SettingDefinition, ...]] = (
    # Global tier
    _option_setting(
        "register_sidebar_dashboard",
        "global",
        "sidebar dashboard seitenleiste panel register_sidebar_dashboard",
        option_key=CONF_REGISTER_SIDEBAR_DASHBOARD,
        value_type="bool",
        default=DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
        scope="global",
        sync_sidebar=True,
    ),
    _option_setting(
        "show_field_guide",
        "global",
        "field guide praxis tab handbuch show_field_guide",
        option_key=CONF_SHOW_FIELD_GUIDE,
        value_type="bool",
        default=DEFAULT_SHOW_FIELD_GUIDE,
        scope="global",
        sync_sidebar=True,
    ),
    _subentry_setting(
        "shared_lung_rooms",
        "global",
        "subentry_lung_room",
        "lung room lungenraum shared raumklima kwl hrv multi tent",
    ),
    _option_entry(
        "ui_language",
        "global",
        "ha_profile",
        "language sprache locale deutsch english i18n",
    ),
    # 1. Sensors & placement
    _reconfigure_setting(
        "temp_sensors",
        "sensors_placement",
        "reconfigure_sensors",
        "temperature sensor temperatur sonde fühler temp_sensors",
    ),
    _reconfigure_setting(
        "humidity_sensors",
        "sensors_placement",
        "reconfigure_sensors",
        "humidity rh luftfeuchte feuchte sonde humidity_sensors",
    ),
    _option_entry(
        "sensor_placements",
        "sensors_placement",
        "options_placements",
        "placement position canopy upper lower monitor stratification schichtung sensor_placements",
    ),
    _option_setting(
        "fusion_strategy",
        "sensors_placement",
        "fusion median average mean outlier sensor_fusion fusion_strategy",
        option_key=CONF_FUSION_STRATEGY,
        value_type="select",
        default=FusionStrategy.AVERAGE.value,
        options=tuple(f.value for f in FusionStrategy),
        mid_run_risky=True,
        is_expert=True,
        enum_section="fusion_strategy",
    ),
    _option_entry(
        "fire_detectors",
        "sensors_placement",
        "options_auxiliary",
        "fire smoke heat detector rauchmelder hitzemelder brand p0 notaus fire_detectors",
    ),
    # 2. Light & photoperiod
    _reconfigure_setting(
        "grow_light",
        "light_photoperiod",
        "reconfigure_actuators",
        "grow light lamp lampe led beleuchtung licht grow_light",
    ),
    _option_setting(
        "genetics_type",
        "light_photoperiod",
        "genetics photoperiod autoflower genetik 18/6 12/12 genetics_type",
        option_key=CONF_GENETICS_TYPE,
        value_type="select",
        default=GeneticsType.PHOTOPERIOD.value,
        menu_key="reconfigure_sensors",
        options=tuple(g.value for g in GeneticsType),
        mid_run_risky=True,
        sync_sidebar=True,
        enum_section="genetics_type",
    ),
    _reconfigure_setting(
        "lights_on_time",
        "light_photoperiod",
        "reconfigure_actuators",
        "lights on schedule zeitplan photoperiod sonnenaufgang shift lights_on_time",
    ),
    _live_setting(
        "max_light_intensity",
        "light_photoperiod",
        "max light intensity dim helligkeit lichtleistung max_light_intensity_pct",
        option_key=OPT_MAX_LIGHT_INTENSITY_PCT,
        value_type="number",
        default=DEFAULT_MAX_LIGHT_INTENSITY_PCT,
        min_value=10.0,
        max_value=100.0,
        step=5.0,
        unit="%",
    ),
    _live_setting(
        "light_intensity_mode",
        "light_photoperiod",
        "light mode manual preset ppfd dli helligkeitsmodus light_intensity_mode",
        option_key=OPT_LIGHT_INTENSITY_MODE,
        value_type="select",
        default=LightIntensityMode.MANUAL_PERCENT.value,
        options=tuple(m.value for m in LightIntensityMode),
        enum_section="light_intensity_mode",
    ),
    _live_setting(
        "sunrise_ramp_duration",
        "light_photoperiod",
        "sunrise sunset ramp sonnenaufgang sonnenuntergang dimmrampe sunrise_ramp_minutes",
        option_key=OPT_SUNRISE_RAMP_MINUTES,
        value_type="number",
        default=DEFAULT_SUNRISE_RAMP_MINUTES,
        min_value=0.0,
        max_value=90.0,
        step=5.0,
        is_expert=True,
        unit="min",
    ),
    _live_setting(
        "inspection_dim_enabled",
        "light_photoperiod",
        "inspection dim tending pflege licht dimmen inspection_dim_enabled",
        option_key=OPT_INSPECTION_DIM_ENABLED,
        value_type="bool",
        default=True,
    ),
    _option_setting(
        "autoflower_hours_on",
        "light_photoperiod",
        "autoflower hours photoperiod lichtstunden 18 20 autoflower_hours_on",
        option_key=CONF_AUTOFLOWER_HOURS_ON,
        value_type="number",
        default=DEFAULT_AUTOFLOWER_HOURS_ON,
        min_value=12.0,
        max_value=24.0,
        step=1.0,
        mid_run_risky=True,
        sync_sidebar=True,
        unit="h",
    ),
    _option_setting(
        "min_dim_percent",
        "light_photoperiod",
        "min dim minimum dimmwert led driver cutoff min_dim_percent",
        option_key=CONF_MIN_DIM_PERCENT,
        value_type="number",
        default=DEFAULT_MIN_DIM_PERCENT,
        min_value=1.0,
        max_value=40.0,
        step=1.0,
        mid_run_risky=True,
        is_expert=True,
        requires_reload=True,
        unit="%",
    ),
    _option_setting(
        "heat_limited_light_max_cut_pct",
        "light_photoperiod",
        "heat limited light cut dimmen hitze sommer heat_limited_light_max_cut_pct",
        option_key=CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        value_type="number",
        default=DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        min_value=0.0,
        max_value=MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        step=1.0,
        mid_run_risky=True,
        is_expert=True,
        unit="%",
    ),
    # 3. Exhaust & carbon filter
    _reconfigure_setting(
        "exhaust_fan",
        "exhaust",
        "reconfigure_actuators",
        "exhaust fan abluft lüfter rohrlüfter ac infinity uis exhaust_fan",
    ),
    _reconfigure_setting(
        "carbon_filter_installed",
        "exhaust",
        "reconfigure_actuators",
        "carbon filter akf aktivkohle geruch 68 rh carbon_filter_installed",
    ),
    _live_setting(
        "min_exhaust_speed",
        "exhaust",
        "min exhaust abluft minimum unterdruck geruch min_exhaust_pct",
        option_key=OPT_MIN_EXHAUST_PCT,
        value_type="number",
        default=DEFAULT_MIN_ODOR_EXHAUST_PCT,
        min_value=0.0,
        max_value=100.0,
        step=5.0,
        unit="%",
    ),
    _live_setting(
        "max_exhaust_speed",
        "exhaust",
        "max exhaust abluft maximum lautstärke limit max_exhaust_pct",
        option_key=OPT_MAX_EXHAUST_PCT,
        value_type="number",
        default=DEFAULT_MAX_EXHAUST_PCT,
        min_value=20.0,
        max_value=100.0,
        step=5.0,
        unit="%",
    ),
    # 4. Circulation
    _reconfigure_setting(
        "circulation_fans",
        "circulation",
        "reconfigure_actuators",
        "circulation fan umluft ventilator canopy airflow circulation_fans",
    ),
    _live_setting(
        "min_circulation_speed",
        "circulation",
        "min circulation umluft minimum min_circulation_pct",
        option_key=OPT_MIN_CIRCULATION_PCT,
        value_type="number",
        default=DEFAULT_MIN_CIRCULATION_PCT,
        min_value=0.0,
        max_value=100.0,
        step=5.0,
        unit="%",
    ),
    _live_setting(
        "max_circulation_speed",
        "circulation",
        "max circulation umluft maximum windburn max_circulation_pct",
        option_key=OPT_MAX_CIRCULATION_PCT,
        value_type="number",
        default=DEFAULT_MAX_CIRCULATION_PCT,
        min_value=10.0,
        max_value=100.0,
        step=5.0,
        unit="%",
    ),
    _live_setting(
        "circulation_breeze_variation",
        "circulation",
        "breeze variation windböen naturwind umluft circulation_breeze_variation",
        option_key=OPT_CIRCULATION_BREEZE_VARIATION,
        value_type="bool",
        default=DEFAULT_CIRCULATION_BREEZE_VARIATION,
    ),
    # 5. Climate & Leaf VPD
    _live_setting(
        "day_temp_offset",
        "climate_vpd",
        "day temperature offset tag temperatur korrektur day_temp_offset_c",
        option_key=OPT_DAY_TEMP_OFFSET_C,
        value_type="number",
        default=0.0,
        min_value=-5.0,
        max_value=5.0,
        step=0.5,
        sync_sidebar=True,
        unit="°C",
        decimals=1,
    ),
    _live_setting(
        "night_temp_offset",
        "climate_vpd",
        "night temperature offset nacht temperatur korrektur night_temp_offset_c",
        option_key=OPT_NIGHT_TEMP_OFFSET_C,
        value_type="number",
        default=0.0,
        min_value=-5.0,
        max_value=5.0,
        step=0.5,
        sync_sidebar=True,
        unit="°C",
        decimals=1,
    ),
    _live_setting(
        "vpd_offset",
        "climate_vpd",
        "vpd offset leaf dampfdruckdefizit kpa vpd_offset_kpa",
        option_key=OPT_VPD_OFFSET_KPA,
        value_type="number",
        default=0.0,
        min_value=-0.5,
        max_value=0.5,
        step=0.05,
        sync_sidebar=True,
        unit="kPa",
        decimals=2,
    ),
    _live_setting(
        "manual_target_mode",
        "climate_vpd",
        "manual target mode manuell zielwerte vpd temp rlf rh manual_target_mode",
        option_key=OPT_MANUAL_TARGET_MODE,
        value_type="select",
        default=ManualTargetMode.TEMP_VPD.value,
        options=tuple(m.value for m in ManualTargetMode),
        sync_sidebar=True,
        enum_section="manual_target_mode",
    ),
    _live_setting(
        "manual_target_temp",
        "climate_vpd",
        "manual target temperature manuell ziel temperatur sollwert manual_target_temp_c",
        option_key=OPT_MANUAL_TARGET_TEMP_C,
        value_type="number",
        default=DEFAULT_MANUAL_TARGET_TEMP_C,
        min_value=12.0,
        max_value=32.0,
        step=0.5,
        sync_sidebar=True,
        unit="°C",
        decimals=1,
    ),
    _live_setting(
        "manual_target_rh",
        "climate_vpd",
        "manual target rh humidity manuell ziel rlf luftfeuchte sollwert manual_target_rh_pct",
        option_key=OPT_MANUAL_TARGET_RH_PCT,
        value_type="number",
        default=DEFAULT_MANUAL_TARGET_RH_PCT,
        min_value=25.0,
        max_value=80.0,
        step=1.0,
        sync_sidebar=True,
        unit="%",
        decimals=0,
    ),
    _live_setting(
        "manual_target_vpd",
        "climate_vpd",
        "manual target vpd leaf manuell ziel dampfdruckdefizit kpa manual_target_vpd_kpa",
        option_key=OPT_MANUAL_TARGET_VPD_KPA,
        value_type="number",
        default=DEFAULT_MANUAL_TARGET_VPD_KPA,
        min_value=0.3,
        max_value=2.2,
        step=0.05,
        sync_sidebar=True,
        unit="kPa",
        decimals=2,
    ),
    _live_setting(
        "manual_night_temp_drop",
        "climate_vpd",
        "manual night temp drop absenkung nacht temperatur manual_night_temp_drop_c",
        option_key=OPT_MANUAL_NIGHT_TEMP_DROP_C,
        value_type="number",
        default=DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
        min_value=0.0,
        max_value=8.0,
        step=0.5,
        sync_sidebar=True,
        is_expert=True,
        unit="°C",
        decimals=1,
    ),
    _live_setting(
        "day_leaf_temp_offset",
        "climate_vpd",
        "day leaf temperature offset blatt temperatur vpd day_leaf_temp_offset_c",
        option_key=CONF_DAY_LEAF_TEMP_OFFSET_C,
        value_type="number",
        default=DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
        min_value=-5.0,
        max_value=2.0,
        step=0.1,
        sync_sidebar=True,
        is_expert=True,
        unit="°C",
        decimals=1,
    ),
    _live_setting(
        "night_leaf_temp_offset",
        "climate_vpd",
        "night leaf temperature offset blatt temperatur nacht night_leaf_temp_offset_c",
        option_key=CONF_NIGHT_LEAF_TEMP_OFFSET_C,
        value_type="number",
        default=DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
        min_value=-3.0,
        max_value=2.0,
        step=0.1,
        sync_sidebar=True,
        is_expert=True,
        unit="°C",
        decimals=1,
    ),
    _option_setting(
        "propagation_dome_used",
        "climate_vpd",
        "propagation dome haube anzucht sämling steckling propagation_dome_used",
        option_key=CONF_PROPAGATION_DOME_USED,
        value_type="bool",
        default=False,
        sync_sidebar=True,
    ),
    _subentry_setting(
        "phase_recipe",
        "climate_vpd",
        "subentry_phase_recipe",
        "custom phase recipe rezept zielband phase_recipe",
    ),
    # 6. Climate appliances
    _reconfigure_setting(
        "humidifier",
        "appliances",
        "reconfigure_climate",
        "humidifier befeuchter luftbefeuchter",
    ),
    _reconfigure_setting(
        "dehumidifier",
        "appliances",
        "reconfigure_climate",
        "dehumidifier entfeuchter luftentfeuchter",
    ),
    _reconfigure_setting(
        "heater",
        "appliances",
        "reconfigure_climate",
        "heater heizung heizmatte tubenheizung",
    ),
    _reconfigure_setting(
        "cooler",
        "appliances",
        "reconfigure_climate",
        "cooler klimaanlage kühlung ac",
    ),
    # 7. Quiet hours
    _live_setting(
        "quiet_hours_enabled",
        "quiet_hours",
        "quiet hours nachtruhe leise lautstärke schalter quiet_hours_enabled",
        option_key=CONF_QUIET_HOURS_ENABLED,
        value_type="bool",
        default=False,
    ),
    _option_setting(
        "quiet_hours_start",
        "quiet_hours",
        "quiet hours window start beginn nachtruhe zeitfenster quiet_hours_start",
        option_key=CONF_QUIET_HOURS_START,
        value_type="time",
        default=DEFAULT_QUIET_HOURS_START,
    ),
    _option_setting(
        "quiet_hours_end",
        "quiet_hours",
        "quiet hours window end ende nachtruhe zeitfenster quiet_hours_end",
        option_key=CONF_QUIET_HOURS_END,
        value_type="time",
        default=DEFAULT_QUIET_HOURS_END,
    ),
    _option_setting(
        "quiet_max_fan_pct",
        "quiet_hours",
        "quiet max fan abluft nachtruhe limit quiet_max_fan_pct",
        option_key=CONF_QUIET_MAX_FAN_PCT,
        value_type="number",
        default=DEFAULT_QUIET_MAX_FAN_PCT,
        min_value=10.0,
        max_value=100.0,
        step=5.0,
        unit="%",
    ),
    _option_setting(
        "quiet_max_circulation_pct",
        "quiet_hours",
        "quiet max circulation umluft nachtruhe limit quiet_max_circulation_pct",
        option_key=CONF_QUIET_MAX_CIRCULATION_PCT,
        value_type="number",
        default=DEFAULT_QUIET_MAX_CIRCULATION_PCT,
        min_value=10.0,
        max_value=100.0,
        step=5.0,
        unit="%",
    ),
    # 8. Lung Room
    _subentry_setting(
        "lung_room_identity",
        "lung_room",
        "subentry_lung_room",
        "lung room lungenraum raum sensors aktoren room_name",
    ),
    _live_setting(
        "lung_room_max_rh",
        "lung_room",
        "lung room max rh mold ceiling schimmelgrenze max_room_rh_pct",
        option_key=CONF_MAX_ROOM_RH_PCT,
        value_type="number",
        default=DEFAULT_LUNG_ROOM_MAX_RH_PCT,
        min_value=45.0,
        max_value=75.0,
        step=1.0,
        scope="lung_room",
        unit="%",
    ),
    _live_setting(
        "lung_room_min_temp",
        "lung_room",
        "lung room min temp komfort temperatur min_room_temp_c",
        option_key=CONF_MIN_ROOM_TEMP_C,
        value_type="number",
        default=DEFAULT_LUNG_ROOM_MIN_TEMP_C,
        min_value=12.0,
        max_value=26.0,
        step=0.5,
        scope="lung_room",
        unit="°C",
        decimals=1,
    ),
    _live_setting(
        "lung_room_max_temp",
        "lung_room",
        "lung room max temp komfort temperatur max_room_temp_c",
        option_key=CONF_MAX_ROOM_TEMP_C,
        value_type="number",
        default=DEFAULT_LUNG_ROOM_MAX_TEMP_C,
        min_value=16.0,
        max_value=32.0,
        step=0.5,
        scope="lung_room",
        unit="°C",
        decimals=1,
    ),
    _live_setting(
        "lung_room_min_ventilation",
        "lung_room",
        "lung room min ventilation kwl hrv wohnraumlüftung min_room_ventilation_pct",
        option_key=CONF_MIN_ROOM_VENTILATION_PCT,
        value_type="number",
        default=DEFAULT_MIN_ROOM_VENTILATION_PCT,
        min_value=0.0,
        max_value=100.0,
        step=5.0,
        scope="lung_room",
        unit="%",
    ),
    _live_setting(
        "lung_room_max_ventilation",
        "lung_room",
        "lung room max ventilation kwl hrv wohnraumlüftung max_room_ventilation_pct",
        option_key=CONF_MAX_ROOM_VENTILATION_PCT,
        value_type="number",
        default=DEFAULT_MAX_ROOM_VENTILATION_PCT,
        min_value=10.0,
        max_value=100.0,
        step=5.0,
        scope="lung_room",
        unit="%",
    ),
    _live_setting(
        "lung_room_quiet_hours_enabled",
        "lung_room",
        "lung room quiet hours nachtruhe raum lung_room_quiet_hours_enabled",
        option_key=CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
        value_type="bool",
        default=False,
        scope="lung_room",
    ),
    _live_setting(
        "lung_room_quiet_max_ventilation",
        "lung_room",
        "lung room quiet max ventilation kwl nachtruhe lung_room_quiet_max_ventilation_pct",
        option_key=CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        value_type="number",
        default=DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        min_value=0.0,
        max_value=100.0,
        step=5.0,
        scope="lung_room",
        unit="%",
    ),
    _subentry_setting(
        "lung_room_quiet_window",
        "lung_room",
        "subentry_lung_room",
        "lung room quiet window pause appliances nachtruhe zeitfenster",
    ),
    _subentry_setting(
        "lung_room_ventilation_physics",
        "lung_room",
        "subentry_lung_room",
        "wrg erv hrv summer bypass sommerbypass odor unterdruck negative pressure",
        is_expert=True,
    ),
    _subentry_setting(
        "lung_room_standby_policy",
        "lung_room",
        "subentry_lung_room",
        "standby release policy baseline preset lung room",
        is_expert=True,
    ),
    _subentry_setting(
        "lung_room_windows",
        "lung_room",
        "subentry_lung_room",
        "window fenster kontakt pause delay window_sensors",
    ),
    _subentry_setting(
        "lung_room_fire_detectors",
        "lung_room",
        "subentry_lung_room",
        "fire smoke heat detector rauchmelder hitzemelder brand p0 notaus room_fire_detectors",
    ),
    # 9. Irrigation zones
    _subentry_setting(
        "irrigation_zone_mode",
        "irrigation",
        "subentry_irrigation",
        "irrigation bewässerung zone substrate substrat mode ventil pumpe",
    ),
    _subentry_setting(
        "irrigation_zone_vwc",
        "irrigation",
        "subentry_irrigation",
        "vwc soil moisture bodenfeuchte custom band dryback crop steering",
    ),
    _subentry_setting(
        "irrigation_zone_watchdogs",
        "irrigation",
        "subentry_irrigation",
        "pulse watchdog daily budget interval gießdauer sicherheit",
    ),
    _subentry_setting(
        "irrigation_zone_reservoir",
        "irrigation",
        "subentry_irrigation",
        "reservoir tank ec ph water temp wassertemperatur pumpe watt",
    ),
    # 10. Curing containers
    _subentry_setting(
        "curing_container_sensor",
        "curing",
        "subentry_curing",
        "curing jar glas grove bag humidity sensor burp",
    ),
    _subentry_setting(
        "curing_container_burp",
        "curing",
        "subentry_curing",
        "burp alert rh lüften curing schwelle burp_alert_rh_pct",
        unit="%",
    ),
    # 11. Device wiring
    _subentry_setting(
        "device_binding_row",
        "device_wiring",
        "subentry_device_wiring",
        "device binding wiring smart plug steckdose power switch mode select",
    ),
    # 12. Auxiliary sensors, energy & safety
    _option_entry(
        "ir_leaf_temp_sensor",
        "auxiliary_safety",
        "options_auxiliary",
        "ir leaf temperature infrarot blatt sensor ir_leaf_temp_sensor",
    ),
    _option_entry(
        "tent_door_sensor",
        "auxiliary_safety",
        "options_auxiliary",
        "door tür kontakt zelt tending tent_door_sensor",
    ),
    _live_setting(
        "auto_tending_enabled",
        "auxiliary_safety",
        "auto tending tür automatik pause pflege auto_tending_enabled",
        option_key=OPT_AUTO_TENDING_ENABLED,
        value_type="bool",
        default=False,
    ),
    _option_setting(
        "tent_door_open_delay_seconds",
        "auxiliary_safety",
        "door delay debounce entprellung sekunden tent_door_open_delay_seconds",
        option_key=CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
        value_type="int",
        default=int(DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS),
        menu_key="options_auxiliary",
        min_value=0.0,
        max_value=300.0,
        step=5.0,
        is_expert=True,
        unit="s",
    ),
    _option_entry(
        "leak_sensor",
        "auxiliary_safety",
        "options_auxiliary",
        "leak water wasserleck notaus p0 sicherheit leak_sensor",
    ),
    _option_entry(
        "ppfd_sensor",
        "auxiliary_safety",
        "options_auxiliary",
        "ppfd lux dli par lichtsensor ppfd_sensor",
    ),
    _option_setting(
        "lux_to_ppfd_factor",
        "auxiliary_safety",
        "lux ppfd factor umrechnung faktor lux_to_ppfd_factor",
        option_key=CONF_LUX_TO_PPFD_FACTOR,
        value_type="number",
        default=DEFAULT_LUX_TO_PPFD_FACTOR,
        menu_key="options_auxiliary",
        min_value=0.005,
        max_value=0.05,
        step=0.001,
        is_expert=True,
        decimals=4,
    ),
    _option_setting(
        "nominal_ppfd_umol",
        "auxiliary_safety",
        "nominal ppfd 100 max lamp spektrum nominal_ppfd_umol",
        option_key=CONF_NOMINAL_PPFD_UMOL,
        value_type="number",
        default=DEFAULT_NOMINAL_PPFD_UMOL,
        menu_key="options_auxiliary",
        min_value=50.0,
        max_value=2500.0,
        step=10.0,
        unset_on_default=True,
        is_expert=True,
        unit="µmol/m²/s",
    ),
    _option_entry(
        "co2_sensor",
        "auxiliary_safety",
        "options_auxiliary",
        "co2 ppm frischluft kwl co2_sensor",
    ),
    _option_entry(
        "outdoor_sensors",
        "auxiliary_safety",
        "options_auxiliary",
        "outdoor weather außen wetter luftfeuchte outdoor_weather_entity",
    ),
    _option_entry(
        "ai_task_entity",
        "auxiliary_safety",
        "options_auxiliary",
        "ai ki grow check analyse task ai_task_entity",
    ),
    _option_entry(
        "power_sensors",
        "auxiliary_safety",
        "options_auxiliary",
        "power watt strom leistung energie fault tank power_sensor",
    ),
    _option_setting(
        "electricity_price_per_kwh",
        "auxiliary_safety",
        "electricity price strompreis kwh kosten tarif electricity_price_per_kwh",
        option_key=CONF_ELECTRICITY_PRICE_PER_KWH,
        value_type="number",
        default=DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        min_value=0.0,
        max_value=5.0,
        step=0.01,
        decimals=2,
    ),
    _option_setting(
        "manual_hold_minutes",
        "auxiliary_safety",
        "manual hold override haltezeit minuten manual_hold_minutes",
        option_key=CONF_MANUAL_HOLD_MINUTES,
        value_type="int",
        default=DEFAULT_MANUAL_HOLD_MINUTES,
        min_value=0.0,
        max_value=240.0,
        step=5.0,
        is_expert=True,
        requires_reload=True,
        unit="min",
    ),
    # 13. Camera, timelapse & export
    _option_entry(
        "tent_camera",
        "camera_export",
        "options_camera",
        "camera kamera bild stream foto tent_camera",
    ),
    _option_setting(
        "camera_view",
        "camera_export",
        "camera view live auto stream kameraansicht camera_view",
        option_key=CONF_CAMERA_VIEW,
        value_type="select",
        default=DEFAULT_CAMERA_VIEW,
        menu_key="options_camera",
        options=CAMERA_VIEW_OPTIONS,
        sync_sidebar=True,
        enum_section="camera_view",
    ),
    _option_setting(
        "camera_snapshots_per_day",
        "camera_export",
        "snapshots fotos pro tag zeitraffer camera_snapshots_per_day",
        option_key=CONF_CAMERA_SNAPSHOTS_PER_DAY,
        value_type="select",
        default=DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
        menu_key="options_camera",
        options=CAMERA_SNAPSHOTS_PER_DAY_OPTIONS,
        store_as_int=True,
    ),
    _option_setting(
        "camera_timelapse_gif",
        "camera_export",
        "timelapse gif zeitraffer animation camera_timelapse_gif",
        option_key=CONF_CAMERA_TIMELAPSE_GIF,
        value_type="bool",
        default=DEFAULT_CAMERA_TIMELAPSE_GIF,
        menu_key="options_camera",
    ),
    _option_setting(
        "auto_export_on_finish",
        "camera_export",
        "auto export bericht report markdown json zip auto_export_on_finish",
        option_key=CONF_AUTO_EXPORT_ON_FINISH,
        value_type="bool",
        default=DEFAULT_AUTO_EXPORT_ON_FINISH,
    ),
    _option_setting(
        "auto_export_format",
        "camera_export",
        "auto export format markdown json bericht auto_export_format",
        option_key=CONF_AUTO_EXPORT_FORMAT,
        value_type="select",
        default=DEFAULT_AUTO_EXPORT_FORMAT,
        options=EXPORT_FORMATS,
        enum_section="export_format",
    ),
)


def _index_unique[T](pairs: Iterable[tuple[str, T]], *, label: str) -> Mapping[str, T]:
    """Build an immutable lookup mapping, failing fast on duplicate keys."""
    index: dict[str, T] = {}
    for key, value in pairs:
        if key in index:
            raise ValueError(f"Duplicate {label}: {key!r}")
        index[key] = value
    return MappingProxyType(index)


SETTING_DEFINITIONS_BY_KEY: Final[Mapping[str, SettingDefinition]] = _index_unique(
    ((defn.key, defn) for defn in SETTING_DEFINITIONS),
    label="setting key",
)

SETTING_DEFINITIONS_BY_OPTION_KEY: Final[Mapping[str, SettingDefinition]] = _index_unique(
    (
        (defn.value_spec.option_key, defn)
        for defn in SETTING_DEFINITIONS
        if defn.value_spec is not None
    ),
    label="option key",
)

EXPORTABLE_SETTING_KEYS: Final[tuple[str, ...]] = tuple(
    defn.key
    for defn in SETTING_DEFINITIONS
    if defn.value_spec is not None and defn.value_spec.scope == "growbox"
)

# Derived directly from SETTING_DEFINITIONS so clamping, entities, and flows never drift.
TUNING_BOUNDS: Final[Mapping[str, TuningBound]] = _index_unique(
    (
        (
            defn.value_spec.option_key,
            TuningBound(defn.value_spec.min_value, defn.value_spec.max_value),
        )
        for defn in SETTING_DEFINITIONS
        if defn.value_spec is not None
        and defn.value_spec.min_value is not None
        and defn.value_spec.max_value is not None
    ),
    label="tuning bound",
)
