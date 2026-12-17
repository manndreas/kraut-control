"""Shared Voluptuous/Probatio selector schemas for KrautControl flows."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import probatio as vol
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import CONF_NAME, UnitOfTemperature, UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector

from .const import (
    CAMERA_SNAPSHOTS_PER_DAY_OPTIONS,
    CAMERA_VIEW_OPTIONS,
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_DRY_YIELD_GRAMS,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NEXT_PHASE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_PHASE_DAY,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_PUMP_POWER_SENSOR,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_RECIPE_NAME,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_SHADING_COVERS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_LIGHT_INTENSITY_PCT,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_CONTAINER_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_IRRIGATION_ZONE_NAME,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_NAME,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_NAME,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_PHASE_DAY,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_VENTILATION_RECOVERY_TYPE,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    EXPORT_FORMATS,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_QUIET_HOURS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
)
from .engine.models import (
    FusionStrategy,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
)


def _section_defaults(defaults: Mapping[str, Any], section_key: str) -> Mapping[str, Any]:
    """Return nested section defaults when present, otherwise fall back to flat stored data."""
    raw = defaults.get(section_key)
    return raw if isinstance(raw, Mapping) else defaults


def _opt_entity(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
    current = defaults.get(key)
    marker = (
        vol.Optional(key, description={"suggested_value": current})
        if current
        else vol.Optional(key)
    )
    cfg = (
        selector.EntitySelectorConfig(domain=domain, device_class=device_class)
        if device_class is not None
        else selector.EntitySelectorConfig(domain=domain)
    )
    return marker, selector.EntitySelector(cfg)


def _opt_entities(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
    raw = defaults.get(key)
    current = (
        [e for e in raw if isinstance(e, str) and e] if isinstance(raw, (list, tuple, set)) else []
    )
    marker = (
        vol.Optional(key, description={"suggested_value": current})
        if current
        else vol.Optional(key)
    )
    cfg = (
        selector.EntitySelectorConfig(domain=domain, device_class=device_class, multiple=True)
        if device_class is not None
        else selector.EntitySelectorConfig(domain=domain, multiple=True)
    )
    return marker, selector.EntitySelector(cfg)


def _req_entities(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
    raw = defaults.get(key)
    current = (
        [e for e in raw if isinstance(e, str) and e] if isinstance(raw, (list, tuple, set)) else []
    )
    marker = (
        vol.Required(key, description={"suggested_value": current})
        if current
        else vol.Required(key)
    )
    cfg = (
        selector.EntitySelectorConfig(domain=domain, device_class=device_class, multiple=True)
        if device_class is not None
        else selector.EntitySelectorConfig(domain=domain, multiple=True)
    )
    return marker, selector.EntitySelector(cfg)


def build_step_user_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Step 1 of 3: Tent name, primary environmental sensors, genetics, and phase."""
    fields: dict[Any, Any] = {
        vol.Required(CONF_NAME, default=defaults.get(CONF_NAME, DEFAULT_NAME)): (
            selector.TextSelector()
        ),
    }
    fields.update(
        dict(
            [
                _req_entities(
                    CONF_TEMP_SENSORS,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.TEMPERATURE,
                ),
                _req_entities(
                    CONF_HUMIDITY_SENSORS,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.HUMIDITY,
                ),
            ]
        )
    )
    fields.update(
        {
            vol.Required(
                CONF_GENETICS_TYPE,
                default=defaults.get(CONF_GENETICS_TYPE, GeneticsType.PHOTOPERIOD.value),
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[g.value for g in GeneticsType],
                    translation_key="genetics_type",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Required(
                CONF_INITIAL_PHASE,
                default=defaults.get(CONF_INITIAL_PHASE, GrowthPhase.EARLY_VEG.value),
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[p.value for p in GrowthPhase],
                    translation_key="growth_phase",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Required(
                CONF_PHASE_DAY,
                default=int(defaults.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY)),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=1,
                    max=365,
                    step=1,
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
        }
    )
    return vol.Schema(fields)


def build_step_actuators_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Step 2 of 3: Core tent actuators and mid-run photoperiod anchor."""
    fields: dict[Any, Any] = dict(
        [
            _opt_entity(
                CONF_GROW_LIGHT,
                defaults,
                domain=["light", "switch", "number", "select"],
            ),
        ]
    )
    raw_adv_light = defaults.get(SECTION_ADVANCED_LIGHT)
    adv_light_defaults: Mapping[str, Any] = (
        raw_adv_light if isinstance(raw_adv_light, Mapping) else defaults
    )
    has_adv_light = bool(adv_light_defaults.get(CONF_GROW_LIGHT_POWER_SWITCH))
    fields[vol.Optional(SECTION_ADVANCED_LIGHT)] = section(
        vol.Schema(
            dict(
                [
                    _opt_entity(
                        CONF_GROW_LIGHT_POWER_SWITCH,
                        adv_light_defaults,
                        domain="switch",
                    ),
                ]
            )
        ),
        {"collapsed": not has_adv_light},
    )
    fields[
        vol.Required(
            CONF_LIGHTS_ON_TIME,
            default=defaults.get(CONF_LIGHTS_ON_TIME, DEFAULT_LIGHTS_ON_TIME),
        )
    ] = selector.TimeSelector()
    fields.update(
        dict(
            [
                _opt_entity(
                    CONF_EXHAUST_FAN,
                    defaults,
                    domain=["fan", "switch", "number", "select"],
                ),
            ]
        )
    )
    fields[
        vol.Required(
            CONF_CARBON_FILTER_INSTALLED,
            default=bool(
                defaults.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
            ),
        )
    ] = selector.BooleanSelector()
    fields.update(
        dict(
            [
                _opt_entities(
                    CONF_CIRCULATION_FANS,
                    defaults,
                    domain=["fan", "switch", "number", "select"],
                )
            ]
        )
    )
    raw_adv = defaults.get(SECTION_ADVANCED_EXHAUST)
    adv_defaults: Mapping[str, Any] = raw_adv if isinstance(raw_adv, Mapping) else defaults
    has_advanced = bool(
        adv_defaults.get(CONF_EXHAUST_MODE_SELECT) or adv_defaults.get(CONF_EXHAUST_POWER_SENSOR)
    )
    advanced_fields: dict[Any, Any] = dict(
        [
            _opt_entity(CONF_EXHAUST_MODE_SELECT, adv_defaults, domain="select"),
            _opt_entity(
                CONF_EXHAUST_POWER_SENSOR,
                adv_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
        ]
    )
    fields[vol.Optional(SECTION_ADVANCED_EXHAUST)] = section(
        vol.Schema(advanced_fields),
        {"collapsed": not has_advanced},
    )
    return vol.Schema(fields)


def build_step_climate_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Step 3 of 3: Optional climate appliances and initial operating mode."""
    fields: dict[Any, Any] = dict(
        [
            _opt_entity(CONF_HUMIDIFIER, defaults, domain=["humidifier", "switch", "fan"]),
            _opt_entity(
                CONF_DEHUMIDIFIER,
                defaults,
                domain=["humidifier", "switch", "fan", "climate"],
            ),
            _opt_entity(CONF_HEATER, defaults, domain=["climate", "switch"]),
            _opt_entity(CONF_COOLER, defaults, domain=["climate", "switch", "fan"]),
        ]
    )
    fields[
        vol.Required(
            CONF_OPERATING_MODE,
            default=defaults.get(CONF_OPERATING_MODE, OperatingMode.AUTOPILOT.value),
        )
    ] = selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=[m.value for m in OperatingMode],
            translation_key="operating_mode",
            mode=selector.SelectSelectorMode.DROPDOWN,
        )
    )
    return vol.Schema(fields)


def build_options_tuning_schema(
    defaults: Mapping[str, Any],
    *,
    genetics_type: str | None = None,
) -> vol.Schema:
    """Options form 1: Core tuning plus collapsible quiet hours, expert offsets, and dashboard."""
    raw_quiet = defaults.get(SECTION_QUIET_HOURS)
    quiet_defaults: Mapping[str, Any] = raw_quiet if isinstance(raw_quiet, Mapping) else defaults
    quiet_enabled = bool(quiet_defaults.get(CONF_QUIET_HOURS_ENABLED, False))

    raw_expert = defaults.get(SECTION_EXPERT_OFFSETS)
    expert_defaults: Mapping[str, Any] = raw_expert if isinstance(raw_expert, Mapping) else defaults
    has_custom_expert = (
        float(expert_defaults.get(CONF_DAY_LEAF_TEMP_OFFSET_C, DEFAULT_DAY_LEAF_TEMP_OFFSET_C))
        != DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        or float(
            expert_defaults.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C, DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C)
        )
        != DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        or float(expert_defaults.get(CONF_MIN_DIM_PERCENT, DEFAULT_MIN_DIM_PERCENT))
        != DEFAULT_MIN_DIM_PERCENT
    )

    raw_dash = defaults.get(SECTION_DASHBOARD_EXPORT)
    dash_defaults: Mapping[str, Any] = raw_dash if isinstance(raw_dash, Mapping) else defaults
    has_custom_dash = (
        bool(
            dash_defaults.get(
                CONF_REGISTER_SIDEBAR_DASHBOARD,
                DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
            )
        )
        != DEFAULT_REGISTER_SIDEBAR_DASHBOARD
        or bool(dash_defaults.get(CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE))
        != DEFAULT_SHOW_FIELD_GUIDE
        or bool(
            dash_defaults.get(
                CONF_AUTO_EXPORT_ON_FINISH,
                DEFAULT_AUTO_EXPORT_ON_FINISH,
            )
        )
        != DEFAULT_AUTO_EXPORT_ON_FINISH
        or str(
            dash_defaults.get(
                CONF_AUTO_EXPORT_FORMAT,
                DEFAULT_AUTO_EXPORT_FORMAT,
            )
        )
        != DEFAULT_AUTO_EXPORT_FORMAT
    )

    fields: dict[Any, Any] = {
        vol.Required(
            CONF_FUSION_STRATEGY,
            default=defaults.get(CONF_FUSION_STRATEGY, FusionStrategy.AVERAGE.value),
        ): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=[f.value for f in FusionStrategy],
                translation_key="fusion_strategy",
                mode=selector.SelectSelectorMode.DROPDOWN,
            )
        ),
    }
    if genetics_type != GeneticsType.PHOTOPERIOD.value:
        fields[
            vol.Required(
                CONF_AUTOFLOWER_HOURS_ON,
                default=float(defaults.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON)),
            )
        ] = selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=12.0,
                max=24.0,
                step=1.0,
                unit_of_measurement=UnitOfTime.HOURS,
                mode=selector.NumberSelectorMode.BOX,
            )
        )
    fields.update(
        {
            vol.Required(
                CONF_PROPAGATION_DOME_USED,
                default=bool(defaults.get(CONF_PROPAGATION_DOME_USED, False)),
            ): selector.BooleanSelector(),
            vol.Required(
                CONF_MANUAL_HOLD_MINUTES,
                default=int(defaults.get(CONF_MANUAL_HOLD_MINUTES, DEFAULT_MANUAL_HOLD_MINUTES)),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=0,
                    max=240,
                    step=5,
                    unit_of_measurement=UnitOfTime.MINUTES,
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Required(
                CONF_ELECTRICITY_PRICE_PER_KWH,
                default=float(
                    defaults.get(
                        CONF_ELECTRICITY_PRICE_PER_KWH,
                        DEFAULT_ELECTRICITY_PRICE_PER_KWH,
                    )
                ),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=0.0,
                    max=5.0,
                    step=0.01,
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Optional(SECTION_QUIET_HOURS): section(
                vol.Schema(
                    {
                        vol.Required(
                            CONF_QUIET_HOURS_ENABLED,
                            default=quiet_enabled,
                        ): selector.BooleanSelector(),
                        vol.Required(
                            CONF_QUIET_HOURS_START,
                            default=quiet_defaults.get(
                                CONF_QUIET_HOURS_START,
                                DEFAULT_QUIET_HOURS_START,
                            ),
                        ): selector.TimeSelector(),
                        vol.Required(
                            CONF_QUIET_HOURS_END,
                            default=quiet_defaults.get(
                                CONF_QUIET_HOURS_END,
                                DEFAULT_QUIET_HOURS_END,
                            ),
                        ): selector.TimeSelector(),
                        vol.Required(
                            CONF_QUIET_MAX_FAN_PCT,
                            default=float(
                                quiet_defaults.get(
                                    CONF_QUIET_MAX_FAN_PCT,
                                    DEFAULT_QUIET_MAX_FAN_PCT,
                                )
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=10.0,
                                max=100.0,
                                step=5.0,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_QUIET_MAX_CIRCULATION_PCT,
                            default=float(
                                quiet_defaults.get(
                                    CONF_QUIET_MAX_CIRCULATION_PCT,
                                    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
                                )
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=10.0,
                                max=100.0,
                                step=5.0,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                    }
                ),
                {"collapsed": not quiet_enabled},
            ),
            vol.Optional(SECTION_EXPERT_OFFSETS): section(
                vol.Schema(
                    {
                        vol.Required(
                            CONF_DAY_LEAF_TEMP_OFFSET_C,
                            default=float(
                                expert_defaults.get(
                                    CONF_DAY_LEAF_TEMP_OFFSET_C,
                                    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
                                )
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=-5.0,
                                max=2.0,
                                step=0.1,
                                unit_of_measurement=UnitOfTemperature.CELSIUS,
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_NIGHT_LEAF_TEMP_OFFSET_C,
                            default=float(
                                expert_defaults.get(
                                    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
                                    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
                                )
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=-3.0,
                                max=2.0,
                                step=0.1,
                                unit_of_measurement=UnitOfTemperature.CELSIUS,
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_MIN_DIM_PERCENT,
                            default=float(
                                expert_defaults.get(
                                    CONF_MIN_DIM_PERCENT,
                                    DEFAULT_MIN_DIM_PERCENT,
                                )
                            ),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=1.0,
                                max=40.0,
                                step=1.0,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                    }
                ),
                {"collapsed": not has_custom_expert},
            ),
            vol.Optional(SECTION_DASHBOARD_EXPORT): section(
                vol.Schema(
                    {
                        vol.Required(
                            CONF_REGISTER_SIDEBAR_DASHBOARD,
                            default=bool(
                                dash_defaults.get(
                                    CONF_REGISTER_SIDEBAR_DASHBOARD,
                                    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
                                )
                            ),
                        ): selector.BooleanSelector(),
                        vol.Required(
                            CONF_SHOW_FIELD_GUIDE,
                            default=bool(
                                dash_defaults.get(
                                    CONF_SHOW_FIELD_GUIDE,
                                    DEFAULT_SHOW_FIELD_GUIDE,
                                )
                            ),
                        ): selector.BooleanSelector(),
                        vol.Required(
                            CONF_AUTO_EXPORT_ON_FINISH,
                            default=bool(
                                dash_defaults.get(
                                    CONF_AUTO_EXPORT_ON_FINISH,
                                    DEFAULT_AUTO_EXPORT_ON_FINISH,
                                )
                            ),
                        ): selector.BooleanSelector(),
                        vol.Required(
                            CONF_AUTO_EXPORT_FORMAT,
                            default=(
                                str(dash_defaults.get(CONF_AUTO_EXPORT_FORMAT))
                                if str(dash_defaults.get(CONF_AUTO_EXPORT_FORMAT, ""))
                                in EXPORT_FORMATS
                                else DEFAULT_AUTO_EXPORT_FORMAT
                            ),
                        ): selector.SelectSelector(
                            selector.SelectSelectorConfig(
                                options=list(EXPORT_FORMATS),
                                translation_key="export_format",
                                mode=selector.SelectSelectorMode.DROPDOWN,
                            )
                        ),
                    }
                ),
                {"collapsed": not has_custom_dash},
            ),
        }
    )
    return vol.Schema(fields)


def build_options_start_new_run_schema(
    *,
    default_mode: str = OperatingMode.AUTOPILOT.value,
    default_genetics: str = GeneticsType.PHOTOPERIOD.value,
) -> vol.Schema:
    """Interactive OptionsFlow form to archive the current run and start a fresh grow."""
    safe_genetics = (
        default_genetics
        if default_genetics in {g.value for g in GeneticsType}
        else GeneticsType.PHOTOPERIOD.value
    )
    return vol.Schema(
        {
            vol.Optional(CONF_RUN_NAME): selector.TextSelector(),
            vol.Required(
                CONF_GENETICS_TYPE,
                default=safe_genetics,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[g.value for g in GeneticsType],
                    translation_key="genetics_type",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Required(
                CONF_INITIAL_PHASE,
                default=GrowthPhase.SEEDLING.value,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[p.value for p in GrowthPhase],
                    translation_key="growth_phase",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Required(
                CONF_PHASE_DAY,
                default=DEFAULT_PHASE_DAY,
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=1,
                    max=365,
                    step=1,
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Required(
                CONF_OPERATING_MODE,
                default=default_mode,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[m.value for m in OperatingMode],
                    translation_key="operating_mode",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
        }
    )


def build_options_finish_run_schema(*, default_save_export: bool = False) -> vol.Schema:
    """Interactive OptionsFlow form to finish a run and transition to Drying or Curing."""
    return vol.Schema(
        {
            vol.Required(
                CONF_NEXT_PHASE,
                default=GrowthPhase.DRYING.value,
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[GrowthPhase.DRYING.value, GrowthPhase.CURING.value],
                    translation_key="growth_phase",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Optional(CONF_DRY_YIELD_GRAMS): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=0.0,
                    max=10000.0,
                    step=0.1,
                    unit_of_measurement="g",
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Optional(CONF_RUN_NOTES): selector.TextSelector(
                selector.TextSelectorConfig(multiline=True)
            ),
            vol.Required(
                CONF_SAVE_EXPORT,
                default=default_save_export,
            ): selector.BooleanSelector(),
        }
    )


def build_options_auxiliary_sensors_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Options form 2: Optional IR leaf, door, leak, PPFD, CO2, outdoor, and power sensors."""
    fields: dict[Any, Any] = dict(
        [
            _opt_entity(
                CONF_IR_LEAF_TEMP_SENSOR,
                defaults,
                domain="sensor",
                device_class=SensorDeviceClass.TEMPERATURE,
            ),
            _opt_entity(CONF_TENT_DOOR_SENSOR, defaults, domain="binary_sensor"),
        ]
    )
    fields[
        vol.Required(
            CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
            default=int(
                defaults.get(
                    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
                    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
                )
            ),
        )
    ] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=0,
            max=300,
            step=5,
            unit_of_measurement=UnitOfTime.SECONDS,
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    fields.update(
        dict(
            [
                _opt_entity(CONF_LEAK_SENSOR, defaults, domain="binary_sensor"),
                _opt_entity(CONF_PPFD_SENSOR, defaults, domain="sensor"),
                _opt_entity(
                    CONF_CO2_SENSOR,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.CO2,
                ),
                _opt_entity(CONF_OUTDOOR_WEATHER_ENTITY, defaults, domain=["weather", "sensor"]),
                _opt_entity(CONF_AI_TASK_ENTITY, defaults, domain="ai_task"),
            ]
        )
    )

    raw_power = defaults.get(SECTION_POWER_AND_LUX)
    power_defaults: Mapping[str, Any] = raw_power if isinstance(raw_power, Mapping) else defaults
    has_power_or_lux = bool(
        power_defaults.get(CONF_POWER_SENSOR)
        or power_defaults.get(CONF_HUMIDIFIER_POWER_SENSOR)
        or power_defaults.get(CONF_DEHUMIDIFIER_POWER_SENSOR)
        or power_defaults.get(CONF_NOMINAL_PPFD_UMOL)
        or float(power_defaults.get(CONF_LUX_TO_PPFD_FACTOR, DEFAULT_LUX_TO_PPFD_FACTOR))
        != DEFAULT_LUX_TO_PPFD_FACTOR
    )
    power_fields: dict[Any, Any] = dict(
        [
            _opt_entity(
                CONF_POWER_SENSOR,
                power_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
            _opt_entity(
                CONF_HUMIDIFIER_POWER_SENSOR,
                power_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
            _opt_entity(
                CONF_DEHUMIDIFIER_POWER_SENSOR,
                power_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
        ]
    )
    power_fields[
        vol.Required(
            CONF_LUX_TO_PPFD_FACTOR,
            default=float(power_defaults.get(CONF_LUX_TO_PPFD_FACTOR, DEFAULT_LUX_TO_PPFD_FACTOR)),
        )
    ] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=0.005,
            max=0.05,
            step="any",
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    raw_nominal = power_defaults.get(CONF_NOMINAL_PPFD_UMOL)
    nom_key = (
        vol.Optional(
            CONF_NOMINAL_PPFD_UMOL,
            description={"suggested_value": float(raw_nominal)},
        )
        if isinstance(raw_nominal, (int, float))
        and not isinstance(raw_nominal, bool)
        and float(raw_nominal) > 0.0
        else vol.Optional(CONF_NOMINAL_PPFD_UMOL)
    )
    power_fields[nom_key] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=50,
            max=2500,
            step=10,
            unit_of_measurement="µmol/m²/s",
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    fields[vol.Optional(SECTION_POWER_AND_LUX)] = section(
        vol.Schema(power_fields),
        {"collapsed": not has_power_or_lux},
    )
    return vol.Schema(fields)


def build_options_camera_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Options form 3: Dedicated native Home Assistant Camera & Timelapse settings."""
    fields: dict[Any, Any] = dict(
        [
            _opt_entity(CONF_TENT_CAMERA, defaults, domain=["camera", "image"]),
        ]
    )
    fields[
        vol.Required(
            CONF_CAMERA_VIEW,
            default=str(defaults.get(CONF_CAMERA_VIEW, DEFAULT_CAMERA_VIEW)),
        )
    ] = selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=list(CAMERA_VIEW_OPTIONS),
            mode=selector.SelectSelectorMode.DROPDOWN,
            translation_key="camera_view",
        )
    )
    fields[
        vol.Required(
            CONF_CAMERA_SNAPSHOTS_PER_DAY,
            default=str(
                defaults.get(
                    CONF_CAMERA_SNAPSHOTS_PER_DAY,
                    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
                )
            ),
        )
    ] = selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=list(CAMERA_SNAPSHOTS_PER_DAY_OPTIONS),
            mode=selector.SelectSelectorMode.DROPDOWN,
            translation_key="camera_snapshots_per_day",
        )
    )
    fields[
        vol.Required(
            CONF_CAMERA_TIMELAPSE_GIF,
            default=bool(
                defaults.get(
                    CONF_CAMERA_TIMELAPSE_GIF,
                    DEFAULT_CAMERA_TIMELAPSE_GIF,
                )
            ),
        )
    ] = selector.BooleanSelector()
    return vol.Schema(fields)


def build_lung_room_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Schema for configuring or editing a Lung Room subentry."""
    fields: dict[Any, Any] = {
        vol.Required(
            CONF_ROOM_NAME,
            default=defaults.get(CONF_ROOM_NAME, DEFAULT_LUNG_ROOM_NAME),
        ): selector.TextSelector(),
    }
    fields.update(
        dict(
            [
                _req_entities(
                    CONF_ROOM_TEMP_SENSORS,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.TEMPERATURE,
                ),
                _req_entities(
                    CONF_ROOM_HUMIDITY_SENSORS,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.HUMIDITY,
                ),
            ]
        )
    )

    vent_defaults = _section_defaults(defaults, SECTION_LUNG_ROOM_VENTILATION)
    vent_recovery = str(
        vent_defaults.get(CONF_VENTILATION_RECOVERY_TYPE, DEFAULT_VENTILATION_RECOVERY_TYPE)
    )
    odor_neg_enabled = bool(
        vent_defaults.get(
            CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
            DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
        )
    )
    odor_neg_offset = float(
        vent_defaults.get(
            CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        )
    )
    has_vent = bool(
        vent_defaults.get(CONF_ROOM_VENTILATION_ENTITY)
        or vent_defaults.get(CONF_ROOM_EXTRACT_FAN)
        or vent_defaults.get(CONF_WINDOW_SENSORS)
        or vent_recovery != DEFAULT_VENTILATION_RECOVERY_TYPE
        or odor_neg_enabled
        or int(vent_defaults.get(CONF_WINDOW_OPEN_DELAY_SECONDS, DEFAULT_WINDOW_OPEN_DELAY_SECONDS))
        != DEFAULT_WINDOW_OPEN_DELAY_SECONDS
    )
    vent_fields: dict[Any, Any] = dict(
        [
            _opt_entity(
                CONF_ROOM_VENTILATION_ENTITY,
                vent_defaults,
                domain=["select", "fan", "number"],
            ),
            _opt_entity(CONF_ROOM_EXTRACT_FAN, vent_defaults, domain="fan"),
            _opt_entities(CONF_WINDOW_SENSORS, vent_defaults, domain="binary_sensor"),
        ]
    )
    vent_fields[
        vol.Required(
            CONF_VENTILATION_RECOVERY_TYPE,
            default=vent_recovery,
        )
    ] = selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=[r.value for r in VentilationRecoveryType],
            translation_key="ventilation_recovery_type",
            mode=selector.SelectSelectorMode.DROPDOWN,
        )
    )
    vent_fields[
        vol.Required(
            CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
            default=odor_neg_enabled,
        )
    ] = selector.BooleanSelector()
    vent_fields[
        vol.Required(
            CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            default=odor_neg_offset,
        )
    ] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            max=MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            step=5.0,
            unit_of_measurement="%",
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    vent_fields[
        vol.Required(
            CONF_WINDOW_OPEN_DELAY_SECONDS,
            default=int(
                vent_defaults.get(
                    CONF_WINDOW_OPEN_DELAY_SECONDS,
                    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
                )
            ),
        )
    ] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=0,
            max=300,
            step=5,
            unit_of_measurement=UnitOfTime.SECONDS,
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    fields[vol.Optional(SECTION_LUNG_ROOM_VENTILATION)] = section(
        vol.Schema(vent_fields),
        {"collapsed": not has_vent},
    )

    appliances_defaults = _section_defaults(defaults, SECTION_LUNG_ROOM_APPLIANCES)
    has_appliances = bool(
        appliances_defaults.get(CONF_ROOM_DEHUMIDIFIER)
        or appliances_defaults.get(CONF_ROOM_HUMIDIFIER)
        or appliances_defaults.get(CONF_ROOM_CLIMATE)
        or appliances_defaults.get(CONF_SHADING_COVERS)
    )
    appliances_fields: dict[Any, Any] = dict(
        [
            _opt_entity(
                CONF_ROOM_DEHUMIDIFIER,
                appliances_defaults,
                domain=["humidifier", "switch", "fan", "climate"],
            ),
            _opt_entity(
                CONF_ROOM_HUMIDIFIER,
                appliances_defaults,
                domain=["humidifier", "switch", "fan"],
            ),
            _opt_entity(CONF_ROOM_CLIMATE, appliances_defaults, domain="climate"),
            _opt_entities(CONF_SHADING_COVERS, appliances_defaults, domain="cover"),
        ]
    )
    fields[vol.Optional(SECTION_LUNG_ROOM_APPLIANCES)] = section(
        vol.Schema(appliances_fields),
        {"collapsed": not has_appliances},
    )

    limits_defaults = _section_defaults(defaults, SECTION_LUNG_ROOM_LIMITS)
    max_room_rh = float(limits_defaults.get(CONF_MAX_ROOM_RH_PCT, DEFAULT_LUNG_ROOM_MAX_RH_PCT))
    min_room_temp = float(limits_defaults.get(CONF_MIN_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MIN_TEMP_C))
    max_room_temp = float(limits_defaults.get(CONF_MAX_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MAX_TEMP_C))
    min_room_vent = float(
        limits_defaults.get(CONF_MIN_ROOM_VENTILATION_PCT, DEFAULT_MIN_ROOM_VENTILATION_PCT)
    )
    max_room_vent = float(
        limits_defaults.get(CONF_MAX_ROOM_VENTILATION_PCT, DEFAULT_MAX_ROOM_VENTILATION_PCT)
    )
    standby_policy = limits_defaults.get(
        CONF_STANDBY_RELEASE_POLICY,
        StandbyReleasePolicy.RELEASE_ONLY.value,
    )
    has_custom_limits = bool(
        max_room_rh != DEFAULT_LUNG_ROOM_MAX_RH_PCT
        or min_room_temp != DEFAULT_LUNG_ROOM_MIN_TEMP_C
        or max_room_temp != DEFAULT_LUNG_ROOM_MAX_TEMP_C
        or min_room_vent != DEFAULT_MIN_ROOM_VENTILATION_PCT
        or max_room_vent != DEFAULT_MAX_ROOM_VENTILATION_PCT
        or standby_policy != StandbyReleasePolicy.RELEASE_ONLY.value
    )
    limits_fields: dict[Any, Any] = {
        vol.Required(CONF_MAX_ROOM_RH_PCT, default=max_room_rh): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=45.0,
                max=75.0,
                step=1.0,
                unit_of_measurement="%",
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_MIN_ROOM_TEMP_C, default=min_room_temp): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=12.0,
                max=26.0,
                step=0.5,
                unit_of_measurement=UnitOfTemperature.CELSIUS,
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_MAX_ROOM_TEMP_C, default=max_room_temp): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=16.0,
                max=32.0,
                step=0.5,
                unit_of_measurement=UnitOfTemperature.CELSIUS,
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_MIN_ROOM_VENTILATION_PCT, default=min_room_vent): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=0.0,
                max=100.0,
                step=5.0,
                unit_of_measurement="%",
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_MAX_ROOM_VENTILATION_PCT, default=max_room_vent): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=10.0,
                max=100.0,
                step=5.0,
                unit_of_measurement="%",
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_STANDBY_RELEASE_POLICY, default=standby_policy): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=[p.value for p in StandbyReleasePolicy],
                translation_key="standby_release_policy",
                mode=selector.SelectSelectorMode.DROPDOWN,
            )
        ),
    }
    fields[vol.Optional(SECTION_LUNG_ROOM_LIMITS)] = section(
        vol.Schema(limits_fields),
        {"collapsed": not has_custom_limits},
    )

    room_quiet_defaults = _section_defaults(defaults, SECTION_LUNG_ROOM_QUIET_HOURS)
    room_quiet_enabled = bool(room_quiet_defaults.get(CONF_LUNG_ROOM_QUIET_HOURS_ENABLED, False))
    fields[vol.Optional(SECTION_LUNG_ROOM_QUIET_HOURS)] = section(
        vol.Schema(
            {
                vol.Required(
                    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
                    default=room_quiet_enabled,
                ): selector.BooleanSelector(),
                vol.Required(
                    CONF_LUNG_ROOM_QUIET_HOURS_START,
                    default=room_quiet_defaults.get(
                        CONF_LUNG_ROOM_QUIET_HOURS_START,
                        DEFAULT_QUIET_HOURS_START,
                    ),
                ): selector.TimeSelector(),
                vol.Required(
                    CONF_LUNG_ROOM_QUIET_HOURS_END,
                    default=room_quiet_defaults.get(
                        CONF_LUNG_ROOM_QUIET_HOURS_END,
                        DEFAULT_QUIET_HOURS_END,
                    ),
                ): selector.TimeSelector(),
                vol.Required(
                    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
                    default=float(
                        room_quiet_defaults.get(
                            CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
                            DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
                        )
                    ),
                ): selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=0.0,
                        max=100.0,
                        step=5.0,
                        unit_of_measurement="%",
                        mode=selector.NumberSelectorMode.BOX,
                    )
                ),
                vol.Required(
                    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
                    default=bool(
                        room_quiet_defaults.get(CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES, False)
                    ),
                ): selector.BooleanSelector(),
            }
        ),
        {"collapsed": not room_quiet_enabled},
    )
    return vol.Schema(fields)


def build_lung_room_standby_schema(
    hass: HomeAssistant,
    defaults: Mapping[str, Any],
) -> vol.Schema:
    """Context-aware schema asking for standby preset or percentage based on entity capabilities."""
    vent_id = defaults.get(CONF_ROOM_VENTILATION_ENTITY)
    state = hass.states.get(vent_id) if isinstance(vent_id, str) and vent_id.strip() else None

    if isinstance(vent_id, str) and vent_id.startswith("select."):
        raw_opts = state.attributes.get("options") if state is not None else None
        opts = (
            [str(o) for o in raw_opts]
            if isinstance(raw_opts, (list, tuple)) and raw_opts
            else ["low", "medium", "high", "away", "auto", "eco"]
        )
        cur = str(defaults.get(CONF_STANDBY_BASELINE_PRESET, DEFAULT_STANDBY_BASELINE_PRESET))
        default_opt = cur if cur in opts else ("low" if "low" in opts else opts[0])
        return vol.Schema(
            {
                vol.Required(CONF_STANDBY_BASELINE_PRESET, default=default_opt): (
                    selector.SelectSelector(
                        selector.SelectSelectorConfig(
                            options=opts,
                            custom_value=True,
                            mode=selector.SelectSelectorMode.DROPDOWN,
                        )
                    )
                )
            }
        )

    if isinstance(vent_id, str) and vent_id.startswith("fan.") and state is not None:
        features = int(state.attributes.get("supported_features", 0))
        raw_presets = state.attributes.get("preset_modes")
        if (
            (features & FanEntityFeature.PRESET_MODE)
            and isinstance(raw_presets, (list, tuple))
            and raw_presets
        ):
            opts = [str(p) for p in raw_presets]
            cur = str(defaults.get(CONF_STANDBY_BASELINE_PRESET, DEFAULT_STANDBY_BASELINE_PRESET))
            default_opt = cur if cur in opts else ("low" if "low" in opts else opts[0])
            return vol.Schema(
                {
                    vol.Required(CONF_STANDBY_BASELINE_PRESET, default=default_opt): (
                        selector.SelectSelector(
                            selector.SelectSelectorConfig(
                                options=opts,
                                custom_value=True,
                                mode=selector.SelectSelectorMode.DROPDOWN,
                            )
                        )
                    )
                }
            )

    default_pct = float(
        defaults.get(CONF_STANDBY_BASELINE_FAN_PCT, DEFAULT_STANDBY_BASELINE_FAN_PCT)
    )
    return vol.Schema(
        {
            vol.Required(CONF_STANDBY_BASELINE_FAN_PCT, default=default_pct): (
                selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=0.0,
                        max=100.0,
                        step=5.0,
                        unit_of_measurement="%",
                        mode=selector.NumberSelectorMode.SLIDER,
                    )
                )
            )
        }
    )


def build_irrigation_zone_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Schema for adding or reconfiguring an Irrigation Zone subentry."""
    fields: dict[Any, Any] = {
        vol.Required(
            CONF_ZONE_NAME,
            default=defaults.get(CONF_ZONE_NAME, DEFAULT_IRRIGATION_ZONE_NAME),
        ): selector.TextSelector(),
        vol.Required(
            CONF_IRRIGATION_ACTUATOR,
            **(
                {"default": defaults[CONF_IRRIGATION_ACTUATOR]}
                if CONF_IRRIGATION_ACTUATOR in defaults
                else {}
            ),
        ): selector.EntitySelector(selector.EntitySelectorConfig(domain=["switch", "valve"])),
        vol.Required(
            CONF_SUBSTRATE_TYPE,
            default=defaults.get(CONF_SUBSTRATE_TYPE, SubstrateType.STANDARD_SOIL.value),
        ): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=[s.value for s in SubstrateType],
                translation_key="substrate_type",
                mode=selector.SelectSelectorMode.DROPDOWN,
            )
        ),
        vol.Required(
            CONF_IRRIGATION_MODE,
            default=defaults.get(CONF_IRRIGATION_MODE, IRRIGATION_MODE_INTERVAL),
        ): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=[IRRIGATION_MODE_INTERVAL, IRRIGATION_MODE_MOISTURE_AUTOPILOT],
                translation_key="irrigation_mode",
                mode=selector.SelectSelectorMode.DROPDOWN,
            )
        ),
    }
    fields.update(dict([_opt_entity(CONF_SOIL_MOISTURE_SENSOR, defaults, domain="sensor")]))

    schedule_defaults = _section_defaults(defaults, SECTION_IRRIGATION_SCHEDULE)
    interval_hours = int(schedule_defaults.get(CONF_INTERVAL_HOURS, DEFAULT_INTERVAL_HOURS))
    pulse_seconds = int(schedule_defaults.get(CONF_PULSE_SECONDS, DEFAULT_PULSE_SECONDS))
    max_watchdog_seconds = int(
        schedule_defaults.get(CONF_MAX_PULSE_WATCHDOG_SECONDS, DEFAULT_MAX_PULSE_WATCHDOG_SECONDS)
    )
    daily_max_seconds = int(
        schedule_defaults.get(CONF_DAILY_MAX_SECONDS, DEFAULT_DAILY_MAX_SECONDS)
    )
    has_custom_schedule = bool(
        interval_hours != DEFAULT_INTERVAL_HOURS
        or pulse_seconds != DEFAULT_PULSE_SECONDS
        or max_watchdog_seconds != DEFAULT_MAX_PULSE_WATCHDOG_SECONDS
        or daily_max_seconds != DEFAULT_DAILY_MAX_SECONDS
    )
    fields[vol.Optional(SECTION_IRRIGATION_SCHEDULE)] = section(
        vol.Schema(
            {
                vol.Required(CONF_INTERVAL_HOURS, default=interval_hours): selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=1,
                        max=168,
                        step=1,
                        unit_of_measurement=UnitOfTime.HOURS,
                        mode=selector.NumberSelectorMode.BOX,
                    )
                ),
                vol.Required(CONF_PULSE_SECONDS, default=pulse_seconds): selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=1,
                        max=600,
                        step=1,
                        unit_of_measurement=UnitOfTime.SECONDS,
                        mode=selector.NumberSelectorMode.BOX,
                    )
                ),
                vol.Required(
                    CONF_MAX_PULSE_WATCHDOG_SECONDS,
                    default=max_watchdog_seconds,
                ): selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=5,
                        max=900,
                        step=1,
                        unit_of_measurement=UnitOfTime.SECONDS,
                        mode=selector.NumberSelectorMode.BOX,
                    )
                ),
                vol.Required(
                    CONF_DAILY_MAX_SECONDS,
                    default=daily_max_seconds,
                ): selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=5,
                        max=3600,
                        step=5,
                        unit_of_measurement=UnitOfTime.SECONDS,
                        mode=selector.NumberSelectorMode.BOX,
                    )
                ),
            }
        ),
        {"collapsed": not has_custom_schedule},
    )

    sensors_defaults = _section_defaults(defaults, SECTION_IRRIGATION_SENSORS)
    has_sensors = bool(
        sensors_defaults.get(CONF_RESERVOIR_EMPTY_SENSOR)
        or sensors_defaults.get(CONF_PUMP_POWER_SENSOR)
        or sensors_defaults.get(CONF_EC_SENSOR)
        or sensors_defaults.get(CONF_PH_SENSOR)
        or sensors_defaults.get(CONF_WATER_TEMP_SENSOR)
    )
    sensor_fields: dict[Any, Any] = dict(
        [
            _opt_entity(CONF_RESERVOIR_EMPTY_SENSOR, sensors_defaults, domain="binary_sensor"),
            _opt_entity(
                CONF_PUMP_POWER_SENSOR,
                sensors_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
            _opt_entity(CONF_EC_SENSOR, sensors_defaults, domain="sensor"),
            _opt_entity(CONF_PH_SENSOR, sensors_defaults, domain="sensor"),
            _opt_entity(
                CONF_WATER_TEMP_SENSOR,
                sensors_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.TEMPERATURE,
            ),
        ]
    )
    fields[vol.Optional(SECTION_IRRIGATION_SENSORS)] = section(
        vol.Schema(sensor_fields),
        {"collapsed": not has_sensors},
    )
    return vol.Schema(fields)


def build_phase_recipe_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Schema for adding or editing a Custom Phase Recipe subentry."""
    temp_defaults = _section_defaults(defaults, SECTION_RECIPE_TEMPERATURES)
    rh_vpd_defaults = _section_defaults(defaults, SECTION_RECIPE_HUMIDITY_VPD)
    return vol.Schema(
        {
            vol.Required(
                CONF_RECIPE_NAME,
                default=defaults.get(CONF_RECIPE_NAME, ""),
            ): selector.TextSelector(),
            vol.Required(
                CONF_BASE_PHASE,
                default=defaults.get(CONF_BASE_PHASE, GrowthPhase.EARLY_FLOWER.value),
            ): selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=[p.value for p in GrowthPhase],
                    translation_key="growth_phase",
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Required(
                CONF_PHOTOPERIOD_HOURS_ON,
                default=float(defaults.get(CONF_PHOTOPERIOD_HOURS_ON, 12.0)),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=0.0,
                    max=24.0,
                    step=0.5,
                    unit_of_measurement=UnitOfTime.HOURS,
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Required(
                CONF_TARGET_LIGHT_INTENSITY_PCT,
                default=float(defaults.get(CONF_TARGET_LIGHT_INTENSITY_PCT, 100.0)),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=0.0,
                    max=100.0,
                    step=5.0,
                    unit_of_measurement="%",
                    mode=selector.NumberSelectorMode.BOX,
                )
            ),
            vol.Optional(SECTION_RECIPE_TEMPERATURES): section(
                vol.Schema(
                    {
                        vol.Required(
                            CONF_DAY_TEMP_LOW_C,
                            default=float(temp_defaults.get(CONF_DAY_TEMP_LOW_C, 23.0)),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=10.0,
                                max=35.0,
                                step=0.5,
                                unit_of_measurement=UnitOfTemperature.CELSIUS,
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_DAY_TEMP_HIGH_C,
                            default=float(temp_defaults.get(CONF_DAY_TEMP_HIGH_C, 25.0)),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=10.0,
                                max=35.0,
                                step=0.5,
                                unit_of_measurement=UnitOfTemperature.CELSIUS,
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_NIGHT_TEMP_LOW_C,
                            default=float(temp_defaults.get(CONF_NIGHT_TEMP_LOW_C, 19.0)),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=10.0,
                                max=35.0,
                                step=0.5,
                                unit_of_measurement=UnitOfTemperature.CELSIUS,
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_NIGHT_TEMP_HIGH_C,
                            default=float(temp_defaults.get(CONF_NIGHT_TEMP_HIGH_C, 21.0)),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=10.0,
                                max=35.0,
                                step=0.5,
                                unit_of_measurement=UnitOfTemperature.CELSIUS,
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                    }
                ),
                {"collapsed": False},
            ),
            vol.Optional(SECTION_RECIPE_HUMIDITY_VPD): section(
                vol.Schema(
                    {
                        vol.Required(
                            CONF_TARGET_RH_LOW_PCT,
                            default=float(rh_vpd_defaults.get(CONF_TARGET_RH_LOW_PCT, 48.0)),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=20.0,
                                max=85.0,
                                step=1.0,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_TARGET_RH_HIGH_PCT,
                            default=float(rh_vpd_defaults.get(CONF_TARGET_RH_HIGH_PCT, 54.0)),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=20.0,
                                max=85.0,
                                step=1.0,
                                unit_of_measurement="%",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_TARGET_VPD_LOW_KPA,
                            default=float(rh_vpd_defaults.get(CONF_TARGET_VPD_LOW_KPA, 1.1)),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=0.2,
                                max=2.5,
                                step=0.05,
                                unit_of_measurement="kPa",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                        vol.Required(
                            CONF_TARGET_VPD_HIGH_KPA,
                            default=float(rh_vpd_defaults.get(CONF_TARGET_VPD_HIGH_KPA, 1.4)),
                        ): selector.NumberSelector(
                            selector.NumberSelectorConfig(
                                min=0.2,
                                max=2.5,
                                step=0.05,
                                unit_of_measurement="kPa",
                                mode=selector.NumberSelectorMode.BOX,
                            )
                        ),
                    }
                ),
                {"collapsed": False},
            ),
        }
    )


def build_curing_container_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    """Schema for adding or editing a BLE Curing Jar / Grove-Bag subentry."""
    fields: dict[Any, Any] = {
        vol.Required(
            CONF_CONTAINER_NAME,
            default=defaults.get(CONF_CONTAINER_NAME, DEFAULT_CURING_CONTAINER_NAME),
        ): selector.TextSelector(),
        vol.Required(
            CONF_CONTAINER_HUMIDITY_SENSOR,
            **(
                {"default": defaults[CONF_CONTAINER_HUMIDITY_SENSOR]}
                if CONF_CONTAINER_HUMIDITY_SENSOR in defaults
                else {}
            ),
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(
                domain="sensor",
                device_class=SensorDeviceClass.HUMIDITY,
            )
        ),
    }
    fields.update(
        dict(
            [
                _opt_entity(
                    CONF_CONTAINER_TEMP_SENSOR,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.TEMPERATURE,
                )
            ]
        )
    )
    fields[
        vol.Required(
            CONF_BURP_ALERT_RH_PCT,
            default=float(defaults.get(CONF_BURP_ALERT_RH_PCT, DEFAULT_CURING_JAR_BURP_RH_PCT)),
        )
    ] = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=55.0,
            max=75.0,
            step=0.5,
            unit_of_measurement="%",
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    return vol.Schema(fields)
