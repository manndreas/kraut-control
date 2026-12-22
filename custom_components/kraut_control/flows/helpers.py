"""Shared Voluptuous/Probatio selector schemas for KrautControl ConfigFlow steps."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import probatio as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import CONF_NAME
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector

from ..bindings import binding_domains
from ..coercion import safe_int as _safe_int
from ..const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_NAME,
    DEFAULT_PHASE_DAY,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
)
from ..engine.models import GeneticsType, GrowthPhase, OperatingMode
from .options_schemas import (
    SensorPlacementGroup,
    build_options_auxiliary_sensors_schema,
    build_options_camera_schema,
    build_options_finish_run_schema,
    build_options_sensor_placements_schema,
    build_options_start_new_run_schema,
    build_options_tuning_schema,
    build_sensor_placement_groups,
)
from .selectors import opt_entities, opt_entity, req_entities, section_defaults
from .subentry_schemas import (
    build_curing_container_schema,
    build_device_binding_schema,
    build_irrigation_zone_schema,
    build_lung_room_schema,
    build_lung_room_standby_schema,
    build_phase_recipe_schema,
)

__all__ = [
    "SensorPlacementGroup",
    "build_curing_container_schema",
    "build_device_binding_schema",
    "build_irrigation_zone_schema",
    "build_lung_room_schema",
    "build_lung_room_standby_schema",
    "build_options_auxiliary_sensors_schema",
    "build_options_camera_schema",
    "build_options_finish_run_schema",
    "build_options_sensor_placements_schema",
    "build_options_start_new_run_schema",
    "build_options_tuning_schema",
    "build_phase_recipe_schema",
    "build_sensor_placement_groups",
    "build_step_actuators_schema",
    "build_step_climate_schema",
    "build_step_user_schema",
]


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
                req_entities(
                    CONF_TEMP_SENSORS,
                    defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.TEMPERATURE,
                ),
                req_entities(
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
                default=max(
                    1, min(365, _safe_int(defaults.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY))
                ),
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
            opt_entity(
                CONF_GROW_LIGHT,
                defaults,
                domain=binding_domains(CONF_GROW_LIGHT),
            ),
        ]
    )
    adv_light_defaults = section_defaults(defaults, SECTION_ADVANCED_LIGHT)
    has_adv_light = bool(
        adv_light_defaults.get(CONF_GROW_LIGHT_MODE_SELECT)
        or adv_light_defaults.get(CONF_GROW_LIGHT_POWER_SWITCH)
    )
    fields[vol.Optional(SECTION_ADVANCED_LIGHT)] = section(
        vol.Schema(
            dict(
                [
                    opt_entity(
                        CONF_GROW_LIGHT_MODE_SELECT,
                        adv_light_defaults,
                        domain="select",
                    ),
                    opt_entity(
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
                opt_entity(
                    CONF_EXHAUST_FAN,
                    defaults,
                    domain=binding_domains(CONF_EXHAUST_FAN),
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
                opt_entities(
                    CONF_CIRCULATION_FANS,
                    defaults,
                    domain=binding_domains(CONF_CIRCULATION_FANS),
                )
            ]
        )
    )
    adv_defaults = section_defaults(defaults, SECTION_ADVANCED_EXHAUST)
    has_advanced = bool(
        adv_defaults.get(CONF_EXHAUST_MODE_SELECT)
        or adv_defaults.get(CONF_EXHAUST_POWER_SWITCH)
        or adv_defaults.get(CONF_EXHAUST_POWER_SENSOR)
    )
    advanced_fields: dict[Any, Any] = dict(
        [
            opt_entity(CONF_EXHAUST_MODE_SELECT, adv_defaults, domain="select"),
            opt_entity(CONF_EXHAUST_POWER_SWITCH, adv_defaults, domain="switch"),
            opt_entity(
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
            opt_entity(CONF_HUMIDIFIER, defaults, domain=binding_domains(CONF_HUMIDIFIER)),
            opt_entity(
                CONF_DEHUMIDIFIER,
                defaults,
                domain=binding_domains(CONF_DEHUMIDIFIER),
            ),
            opt_entity(CONF_HEATER, defaults, domain=binding_domains(CONF_HEATER)),
            opt_entity(CONF_COOLER, defaults, domain=binding_domains(CONF_COOLER)),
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
