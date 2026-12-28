"""Shared Voluptuous/Probatio selector schemas for KrautControl ConfigFlow steps."""

from __future__ import annotations

from collections.abc import Mapping
from enum import StrEnum
from typing import Final

import probatio as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import CONF_NAME
from homeassistant.helpers import selector

from ..bindings import binding_domains
from ..coercion import opt_str as _opt_str
from ..coercion import safe_enum as _safe_enum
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
from ..settings_catalog import SettingValidationError, normalize_time_str
from .selectors import (
    number_field,
    opt_entities,
    opt_entity,
    req_entities,
    schema_from_fields,
    section_defaults,
    section_entry,
    select_field,
)

__all__ = [
    "build_step_actuators_schema",
    "build_step_climate_schema",
    "build_step_user_schema",
]

_MIN_PHASE_DAY: Final = 1
_MAX_PHASE_DAY: Final = 365
_ADVANCED_LIGHT_KEYS: Final[tuple[str, ...]] = (
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
)
_ADVANCED_EXHAUST_KEYS: Final[tuple[str, ...]] = (
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_EXHAUST_POWER_SENSOR,
)


def _safe_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _safe_time_str(raw: object, default: str) -> str:
    """Normalize ``raw`` to ``HH:MM:SS``, falling back to ``default`` on invalid input."""
    try:
        return normalize_time_str(raw)
    except SettingValidationError:
        return normalize_time_str(default)


def _has_any_entity_default(defaults: Mapping[str, object], keys: tuple[str, ...]) -> bool:
    """Return True when any single-entity selector in ``keys`` has a non-blank string value."""
    return any(_opt_str(defaults.get(key)) is not None for key in keys)


def _enum_select_field[EnumT: StrEnum](
    key: str,
    defaults: Mapping[str, object],
    enum_cls: type[EnumT],
    fallback: EnumT,
    *,
    translation_key: str,
) -> tuple[vol.Required, selector.SelectSelector]:
    """Build a required dropdown selector for a ``StrEnum`` with safe fallback."""
    resolved = _safe_enum(enum_cls, defaults.get(key), fallback)
    return select_field(
        key,
        resolved.value,
        [member.value for member in enum_cls],
        translation_key=translation_key,
    )


def build_step_user_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Step 1 of 3: Tent name, primary environmental sensors, genetics, and phase."""
    name_default = _opt_str(defaults.get(CONF_NAME)) or DEFAULT_NAME
    # Clamp before number_field so huge ints saturate cleanly instead of failing finite checks.
    phase_day_default = max(
        _MIN_PHASE_DAY,
        min(_MAX_PHASE_DAY, _safe_int(defaults.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY)),
    )
    return schema_from_fields(
        (
            vol.Required(CONF_NAME, default=name_default),
            selector.TextSelector(),
        ),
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
        _enum_select_field(
            CONF_GENETICS_TYPE,
            defaults,
            GeneticsType,
            GeneticsType.PHOTOPERIOD,
            translation_key="genetics_type",
        ),
        _enum_select_field(
            CONF_INITIAL_PHASE,
            defaults,
            GrowthPhase,
            GrowthPhase.EARLY_VEG,
            translation_key="growth_phase",
        ),
        number_field(
            CONF_PHASE_DAY,
            phase_day_default,
            min_value=_MIN_PHASE_DAY,
            max_value=_MAX_PHASE_DAY,
            step=1,
        ),
    )


def build_step_actuators_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Step 2 of 3: Core tent actuators and mid-run photoperiod anchor."""
    adv_light_defaults: Mapping[str, object] = section_defaults(defaults, SECTION_ADVANCED_LIGHT)
    has_adv_light = _has_any_entity_default(adv_light_defaults, _ADVANCED_LIGHT_KEYS)
    adv_exhaust_defaults: Mapping[str, object] = section_defaults(
        defaults, SECTION_ADVANCED_EXHAUST
    )
    has_adv_exhaust = _has_any_entity_default(adv_exhaust_defaults, _ADVANCED_EXHAUST_KEYS)
    return schema_from_fields(
        opt_entity(CONF_GROW_LIGHT, defaults, domain=binding_domains(CONF_GROW_LIGHT)),
        section_entry(
            SECTION_ADVANCED_LIGHT,
            (
                opt_entity(CONF_GROW_LIGHT_MODE_SELECT, adv_light_defaults, domain="select"),
                opt_entity(CONF_GROW_LIGHT_POWER_SWITCH, adv_light_defaults, domain="switch"),
            ),
            collapsed=not has_adv_light,
        ),
        (
            vol.Required(
                CONF_LIGHTS_ON_TIME,
                default=_safe_time_str(defaults.get(CONF_LIGHTS_ON_TIME), DEFAULT_LIGHTS_ON_TIME),
            ),
            selector.TimeSelector(),
        ),
        opt_entity(CONF_EXHAUST_FAN, defaults, domain=binding_domains(CONF_EXHAUST_FAN)),
        (
            vol.Required(
                CONF_CARBON_FILTER_INSTALLED,
                default=_safe_bool(
                    defaults.get(CONF_CARBON_FILTER_INSTALLED),
                    DEFAULT_CARBON_FILTER_INSTALLED,
                ),
            ),
            selector.BooleanSelector(),
        ),
        opt_entities(
            CONF_CIRCULATION_FANS,
            defaults,
            domain=binding_domains(CONF_CIRCULATION_FANS),
        ),
        section_entry(
            SECTION_ADVANCED_EXHAUST,
            (
                opt_entity(CONF_EXHAUST_MODE_SELECT, adv_exhaust_defaults, domain="select"),
                opt_entity(CONF_EXHAUST_POWER_SWITCH, adv_exhaust_defaults, domain="switch"),
                opt_entity(
                    CONF_EXHAUST_POWER_SENSOR,
                    adv_exhaust_defaults,
                    domain="sensor",
                    device_class=SensorDeviceClass.POWER,
                ),
            ),
            collapsed=not has_adv_exhaust,
        ),
    )


def build_step_climate_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Step 3 of 3: Optional climate appliances and initial operating mode."""
    return schema_from_fields(
        opt_entity(CONF_HUMIDIFIER, defaults, domain=binding_domains(CONF_HUMIDIFIER)),
        opt_entity(CONF_DEHUMIDIFIER, defaults, domain=binding_domains(CONF_DEHUMIDIFIER)),
        opt_entity(CONF_HEATER, defaults, domain=binding_domains(CONF_HEATER)),
        opt_entity(CONF_COOLER, defaults, domain=binding_domains(CONF_COOLER)),
        _enum_select_field(
            CONF_OPERATING_MODE,
            defaults,
            OperatingMode,
            OperatingMode.AUTOPILOT,
            translation_key="operating_mode",
        ),
    )
