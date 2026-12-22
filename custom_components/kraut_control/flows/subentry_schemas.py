"""ConfigSubentryFlow selector schemas (Lung Room, Irrigation, Recipe, Curing)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import probatio as vol
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import UnitOfTemperature, UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector

from ..bindings import TUNING_BOUNDS, binding_domains
from ..coercion import opt_float as _opt_float
from ..coercion import safe_float as _safe_float
from ..coercion import safe_int as _safe_int
from ..const import (
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CIRCULATION_FANS,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEHUMIDIFIER,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_GROW_LIGHT,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_PH_SENSOR,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PULSE_SECONDS,
    CONF_PUMP_POWER_SENSOR,
    CONF_RECIPE_NAME,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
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
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_CURING_CONTAINER_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_IRRIGATION_ZONE_NAME,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_NAME,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DEFAULT_VENTILATION_RECOVERY_TYPE,
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    MAX_CUSTOM_VWC_PCT,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    MIN_CUSTOM_VWC_PCT,
    MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    SECTION_IRRIGATION_CUSTOM_VWC,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_QUIET_HOURS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ..engine.models import (
    GrowthPhase,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
)
from ..identifiers import friendly_entity_name
from .selectors import (
    opt_entities,
    opt_entity,
    req_entities,
    section_defaults,
)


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
                req_entities(
                    CONF_ROOM_TEMP_SENSORS,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.TEMPERATURE,
                ),
                req_entities(
                    CONF_ROOM_HUMIDITY_SENSORS,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.HUMIDITY,
                ),
            ]
        )
    )

    vent_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_VENTILATION)
    vent_recovery = str(
        vent_defaults.get(CONF_VENTILATION_RECOVERY_TYPE) or DEFAULT_VENTILATION_RECOVERY_TYPE
    )
    vent_summer_bypass = bool(
        vent_defaults.get(
            CONF_VENTILATION_SUMMER_BYPASS,
            DEFAULT_VENTILATION_SUMMER_BYPASS,
        )
    )
    odor_neg_enabled = bool(
        vent_defaults.get(
            CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
            DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
        )
    )
    odor_neg_offset = _safe_float(
        vent_defaults.get(CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT),
        DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    )
    window_open_delay = _safe_int(
        vent_defaults.get(CONF_WINDOW_OPEN_DELAY_SECONDS),
        int(DEFAULT_WINDOW_OPEN_DELAY_SECONDS),
    )
    has_vent = bool(
        vent_defaults.get(CONF_ROOM_VENTILATION_ENTITY)
        or vent_defaults.get(CONF_ROOM_EXTRACT_FAN)
        or vent_defaults.get(CONF_WINDOW_SENSORS)
        or vent_recovery != DEFAULT_VENTILATION_RECOVERY_TYPE
        or vent_summer_bypass
        or odor_neg_enabled
        or window_open_delay != DEFAULT_WINDOW_OPEN_DELAY_SECONDS
    )
    vent_fields: dict[Any, Any] = dict(
        [
            opt_entity(
                CONF_ROOM_VENTILATION_ENTITY,
                vent_defaults,
                domain=binding_domains(CONF_ROOM_VENTILATION_ENTITY),
            ),
            opt_entity(CONF_ROOM_EXTRACT_FAN, vent_defaults, domain="fan"),
            opt_entities(CONF_WINDOW_SENSORS, vent_defaults, domain="binary_sensor"),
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
            CONF_VENTILATION_SUMMER_BYPASS,
            default=vent_summer_bypass,
        )
    ] = selector.BooleanSelector()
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
            default=window_open_delay,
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

    appliances_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_APPLIANCES)
    has_appliances = bool(
        appliances_defaults.get(CONF_ROOM_DEHUMIDIFIER)
        or appliances_defaults.get(CONF_ROOM_HUMIDIFIER)
        or appliances_defaults.get(CONF_ROOM_CLIMATE)
        or appliances_defaults.get(CONF_SHADING_COVERS)
    )
    appliances_fields: dict[Any, Any] = dict(
        [
            opt_entity(
                CONF_ROOM_DEHUMIDIFIER,
                appliances_defaults,
                domain=binding_domains(CONF_ROOM_DEHUMIDIFIER),
            ),
            opt_entity(
                CONF_ROOM_HUMIDIFIER,
                appliances_defaults,
                domain=binding_domains(CONF_ROOM_HUMIDIFIER),
            ),
            opt_entity(CONF_ROOM_CLIMATE, appliances_defaults, domain="climate"),
            opt_entities(CONF_SHADING_COVERS, appliances_defaults, domain="cover"),
        ]
    )
    fields[vol.Optional(SECTION_LUNG_ROOM_APPLIANCES)] = section(
        vol.Schema(appliances_fields),
        {"collapsed": not has_appliances},
    )

    limits_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_LIMITS)
    max_room_rh = _safe_float(
        limits_defaults.get(CONF_MAX_ROOM_RH_PCT), DEFAULT_LUNG_ROOM_MAX_RH_PCT
    )
    min_room_temp = _safe_float(
        limits_defaults.get(CONF_MIN_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MIN_TEMP_C
    )
    max_room_temp = _safe_float(
        limits_defaults.get(CONF_MAX_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MAX_TEMP_C
    )
    min_room_vent = _safe_float(
        limits_defaults.get(CONF_MIN_ROOM_VENTILATION_PCT), DEFAULT_MIN_ROOM_VENTILATION_PCT
    )
    max_room_vent = _safe_float(
        limits_defaults.get(CONF_MAX_ROOM_VENTILATION_PCT), DEFAULT_MAX_ROOM_VENTILATION_PCT
    )
    standby_policy = (
        limits_defaults.get(CONF_STANDBY_RELEASE_POLICY) or StandbyReleasePolicy.RELEASE_ONLY.value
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
                min=TUNING_BOUNDS[CONF_MAX_ROOM_RH_PCT].minimum,
                max=TUNING_BOUNDS[CONF_MAX_ROOM_RH_PCT].maximum,
                step=1.0,
                unit_of_measurement="%",
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_MIN_ROOM_TEMP_C, default=min_room_temp): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=TUNING_BOUNDS[CONF_MIN_ROOM_TEMP_C].minimum,
                max=TUNING_BOUNDS[CONF_MIN_ROOM_TEMP_C].maximum,
                step=0.5,
                unit_of_measurement=UnitOfTemperature.CELSIUS,
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_MAX_ROOM_TEMP_C, default=max_room_temp): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=TUNING_BOUNDS[CONF_MAX_ROOM_TEMP_C].minimum,
                max=TUNING_BOUNDS[CONF_MAX_ROOM_TEMP_C].maximum,
                step=0.5,
                unit_of_measurement=UnitOfTemperature.CELSIUS,
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_MIN_ROOM_VENTILATION_PCT, default=min_room_vent): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=TUNING_BOUNDS[CONF_MIN_ROOM_VENTILATION_PCT].minimum,
                max=TUNING_BOUNDS[CONF_MIN_ROOM_VENTILATION_PCT].maximum,
                step=5.0,
                unit_of_measurement="%",
                mode=selector.NumberSelectorMode.BOX,
            )
        ),
        vol.Required(CONF_MAX_ROOM_VENTILATION_PCT, default=max_room_vent): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=TUNING_BOUNDS[CONF_MAX_ROOM_VENTILATION_PCT].minimum,
                max=TUNING_BOUNDS[CONF_MAX_ROOM_VENTILATION_PCT].maximum,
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

    room_quiet_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_QUIET_HOURS)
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
                    default=_safe_float(
                        room_quiet_defaults.get(CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT),
                        DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
                    ),
                ): selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=TUNING_BOUNDS[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT].minimum,
                        max=TUNING_BOUNDS[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT].maximum,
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

    # Probe live entity capabilities: select/preset-capable fan -> preset dropdown (with
    # custom_value for offline entities); percentage-only fan/number -> 0-100% slider.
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
        features = _safe_int(state.attributes.get("supported_features"), 0)
        raw_presets = state.attributes.get("preset_modes")
        if (
            (features & FanEntityFeature.PRESET_MODE)
            and isinstance(raw_presets, (list, tuple))
            and raw_presets
        ):
            opts = [str(p) for p in raw_presets]
            cur = str(defaults.get(CONF_STANDBY_BASELINE_PRESET) or DEFAULT_STANDBY_BASELINE_PRESET)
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

    default_pct = _safe_float(
        defaults.get(CONF_STANDBY_BASELINE_FAN_PCT), DEFAULT_STANDBY_BASELINE_FAN_PCT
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
        # Omit default when unset; HA rejects None/empty defaults on EntitySelector.
        vol.Required(
            CONF_IRRIGATION_ACTUATOR,
            **(
                {"default": defaults[CONF_IRRIGATION_ACTUATOR]}
                if defaults.get(CONF_IRRIGATION_ACTUATOR)
                else {}
            ),
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain=binding_domains(CONF_IRRIGATION_ACTUATOR))
        ),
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
    fields.update(dict([opt_entity(CONF_SOIL_MOISTURE_SENSOR, defaults, domain="sensor")]))

    schedule_defaults = section_defaults(defaults, SECTION_IRRIGATION_SCHEDULE)
    interval_hours = _safe_int(schedule_defaults.get(CONF_INTERVAL_HOURS), DEFAULT_INTERVAL_HOURS)
    pulse_seconds = _safe_int(schedule_defaults.get(CONF_PULSE_SECONDS), DEFAULT_PULSE_SECONDS)
    max_watchdog_seconds = _safe_int(
        schedule_defaults.get(CONF_MAX_PULSE_WATCHDOG_SECONDS),
        DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    )
    daily_max_seconds = _safe_int(
        schedule_defaults.get(CONF_DAILY_MAX_SECONDS), DEFAULT_DAILY_MAX_SECONDS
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

    custom_vwc_defaults = section_defaults(defaults, SECTION_IRRIGATION_CUSTOM_VWC)
    custom_vwc_low = _opt_float(custom_vwc_defaults.get(CONF_CUSTOM_VWC_LOW_PCT))
    custom_vwc_high = _opt_float(custom_vwc_defaults.get(CONF_CUSTOM_VWC_HIGH_PCT))
    has_custom_vwc = custom_vwc_low is not None or custom_vwc_high is not None
    low_marker = (
        vol.Optional(CONF_CUSTOM_VWC_LOW_PCT, description={"suggested_value": custom_vwc_low})
        if custom_vwc_low is not None
        else vol.Optional(CONF_CUSTOM_VWC_LOW_PCT)
    )
    high_marker = (
        vol.Optional(CONF_CUSTOM_VWC_HIGH_PCT, description={"suggested_value": custom_vwc_high})
        if custom_vwc_high is not None
        else vol.Optional(CONF_CUSTOM_VWC_HIGH_PCT)
    )
    fields[vol.Optional(SECTION_IRRIGATION_CUSTOM_VWC)] = section(
        vol.Schema(
            {
                low_marker: selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=MIN_CUSTOM_VWC_PCT,
                        max=MAX_CUSTOM_VWC_PCT,
                        step=1.0,
                        unit_of_measurement="%",
                        mode=selector.NumberSelectorMode.BOX,
                    )
                ),
                high_marker: selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=MIN_CUSTOM_VWC_PCT,
                        max=MAX_CUSTOM_VWC_PCT,
                        step=1.0,
                        unit_of_measurement="%",
                        mode=selector.NumberSelectorMode.BOX,
                    )
                ),
            }
        ),
        {"collapsed": not has_custom_vwc},
    )

    sensors_defaults = section_defaults(defaults, SECTION_IRRIGATION_SENSORS)
    has_sensors = bool(
        sensors_defaults.get(CONF_RESERVOIR_EMPTY_SENSOR)
        or sensors_defaults.get(CONF_PUMP_POWER_SENSOR)
        or sensors_defaults.get(CONF_EC_SENSOR)
        or sensors_defaults.get(CONF_PH_SENSOR)
        or sensors_defaults.get(CONF_WATER_TEMP_SENSOR)
    )
    sensor_fields: dict[Any, Any] = dict(
        [
            opt_entity(CONF_RESERVOIR_EMPTY_SENSOR, sensors_defaults, domain="binary_sensor"),
            opt_entity(
                CONF_PUMP_POWER_SENSOR,
                sensors_defaults,
                domain="sensor",
                device_class=SensorDeviceClass.POWER,
            ),
            opt_entity(CONF_EC_SENSOR, sensors_defaults, domain="sensor"),
            opt_entity(CONF_PH_SENSOR, sensors_defaults, domain="sensor"),
            opt_entity(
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
    temp_defaults = section_defaults(defaults, SECTION_RECIPE_TEMPERATURES)
    rh_vpd_defaults = section_defaults(defaults, SECTION_RECIPE_HUMIDITY_VPD)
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
                default=_safe_float(defaults.get(CONF_PHOTOPERIOD_HOURS_ON), 12.0),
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
                default=_safe_float(defaults.get(CONF_TARGET_LIGHT_INTENSITY_PCT), 100.0),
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
                            default=_safe_float(temp_defaults.get(CONF_DAY_TEMP_LOW_C), 23.0),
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
                            default=_safe_float(temp_defaults.get(CONF_DAY_TEMP_HIGH_C), 25.0),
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
                            default=_safe_float(temp_defaults.get(CONF_NIGHT_TEMP_LOW_C), 19.0),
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
                            default=_safe_float(temp_defaults.get(CONF_NIGHT_TEMP_HIGH_C), 21.0),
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
                            default=_safe_float(rh_vpd_defaults.get(CONF_TARGET_RH_LOW_PCT), 48.0),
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
                            default=_safe_float(rh_vpd_defaults.get(CONF_TARGET_RH_HIGH_PCT), 54.0),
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
                            default=_safe_float(rh_vpd_defaults.get(CONF_TARGET_VPD_LOW_KPA), 1.1),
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
                            default=_safe_float(rh_vpd_defaults.get(CONF_TARGET_VPD_HIGH_KPA), 1.4),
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
        # Omit default when unset; HA rejects None/empty defaults on EntitySelector.
        vol.Required(
            CONF_CONTAINER_HUMIDITY_SENSOR,
            **(
                {"default": defaults[CONF_CONTAINER_HUMIDITY_SENSOR]}
                if defaults.get(CONF_CONTAINER_HUMIDITY_SENSOR)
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
                opt_entity(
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
            default=_safe_float(
                defaults.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT
            ),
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


def collect_bindable_control_entities(
    entry: ConfigEntry[Any],
    *,
    include_entity_id: str | None = None,
) -> list[str]:
    """Return ordered unique actuator control entity IDs configured on ``entry``."""
    controls: list[str] = []
    for key in (
        CONF_GROW_LIGHT,
        CONF_EXHAUST_FAN,
        CONF_HUMIDIFIER,
        CONF_DEHUMIDIFIER,
        CONF_HEATER,
        CONF_COOLER,
    ):
        val = entry.data.get(key)
        if isinstance(val, str) and val.strip():
            controls.append(val.strip())
    for item in entry.data.get(CONF_CIRCULATION_FANS, ()):
        if isinstance(item, str) and item.strip():
            controls.append(item.strip())
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            val = sub.data.get(CONF_IRRIGATION_ACTUATOR)
            if isinstance(val, str) and val.strip():
                controls.append(val.strip())
    if include_entity_id and include_entity_id.strip():
        controls.append(include_entity_id.strip())
    return list(dict.fromkeys(controls))


def build_device_binding_schema(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    defaults: Mapping[str, Any],
    *,
    current_control: str | None = None,
) -> vol.Schema:
    """Schema for adding or editing a cross-device Device Wiring subentry."""
    control_ids = collect_bindable_control_entities(entry, include_entity_id=current_control)
    options: list[selector.SelectOptionDict] = []
    for eid in control_ids:
        fname = friendly_entity_name(hass, eid)
        label = eid if fname == eid else f"{fname} ({eid})"
        options.append(selector.SelectOptionDict(value=eid, label=label))

    raw_control = defaults.get(CONF_BINDING_CONTROL_ENTITY)
    default_control = (
        str(raw_control).strip()
        if isinstance(raw_control, str) and raw_control.strip() in control_ids
        else (control_ids[0] if control_ids else None)
    )

    fields: dict[Any, Any] = {
        vol.Required(
            CONF_BINDING_CONTROL_ENTITY,
            **({"default": default_control} if default_control else {}),
        ): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=options,
                mode=selector.SelectSelectorMode.DROPDOWN,
            )
        ),
    }

    raw_name = defaults.get(CONF_BINDING_NAME)
    clean_name = raw_name.strip() if isinstance(raw_name, str) and raw_name.strip() else ""
    name_key = (
        vol.Optional(CONF_BINDING_NAME, description={"suggested_value": clean_name})
        if clean_name
        else vol.Optional(CONF_BINDING_NAME)
    )
    fields[name_key] = selector.TextSelector()

    fields.update(
        dict(
            [
                opt_entity(CONF_BINDING_MODE_SELECT, defaults, domain="select"),
                opt_entity(CONF_BINDING_POWER_SWITCH, defaults, domain="switch"),
                opt_entity(
                    CONF_BINDING_POWER_SENSOR,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.POWER,
                ),
            ]
        )
    )
    return vol.Schema(fields)
