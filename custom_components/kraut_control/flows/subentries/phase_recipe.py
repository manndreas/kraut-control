"""Custom Phase Recipe ConfigSubentryFlow, selector schema, and validators."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Final

import probatio as vol
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import UnitOfTemperature, UnitOfTime
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector

from ...coercion import clamp_float, opt_float, opt_str, safe_enum, safe_float
from ...const import (
    CONF_BASE_PHASE,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_RECIPE_NAME,
    CONF_TARGET_LIGHT_INTENSITY_PCT,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from ...engine.models import GrowthPhase
from ..selectors import (
    flatten_sections,
    number_field,
    schema_from_fields,
    section_defaults,
    section_entry,
    select_field,
)
from .common import (
    EntryRef,
    FlowData,
    FlowMapping,
    SingleStepSubentryFlow,
    is_present,
    select_default,
    text_field,
)

__all__ = [
    "PHASE_RECIPE_NUMERIC_DEFAULTS",
    "PhaseRecipeSubentryFlow",
    "build_phase_recipe_schema",
    "merge_phase_recipe_input",
    "validate_phase_recipe",
]

_GROWTH_PHASE_OPTIONS: Final[tuple[str, ...]] = tuple(p.value for p in GrowthPhase)
_DEFAULT_RECIPE_PHOTOPERIOD_HOURS: Final = 12.0
_DEFAULT_RECIPE_LIGHT_INTENSITY_PCT: Final = 100.0
_RECIPE_TEMP_MIN_C: Final = 10.0
_RECIPE_TEMP_MAX_C: Final = 35.0
_RECIPE_RH_MIN_PCT: Final = 20.0
_RECIPE_RH_MAX_PCT: Final = 85.0
_RECIPE_VPD_MIN_KPA: Final = 0.2
_RECIPE_VPD_MAX_KPA: Final = 2.5

PHASE_RECIPE_NUMERIC_DEFAULTS: Final[Mapping[str, float]] = MappingProxyType(
    {
        CONF_DAY_TEMP_LOW_C: 23.0,
        CONF_DAY_TEMP_HIGH_C: 25.0,
        CONF_NIGHT_TEMP_LOW_C: 19.0,
        CONF_NIGHT_TEMP_HIGH_C: 21.0,
        CONF_TARGET_RH_LOW_PCT: 48.0,
        CONF_TARGET_RH_HIGH_PCT: 54.0,
        CONF_TARGET_VPD_LOW_KPA: 1.1,
        CONF_TARGET_VPD_HIGH_KPA: 1.4,
    }
)
_RECIPE_TEMP_KEYS: Final[tuple[str, ...]] = (
    CONF_DAY_TEMP_LOW_C,
    CONF_DAY_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NIGHT_TEMP_HIGH_C,
)
_RECIPE_RH_KEYS: Final[tuple[str, ...]] = (
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_RH_HIGH_PCT,
)
_RECIPE_VPD_KEYS: Final[tuple[str, ...]] = (
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TARGET_VPD_HIGH_KPA,
)
_PHASE_RECIPE_SECTIONS: Final[tuple[str, ...]] = (
    SECTION_RECIPE_TEMPERATURES,
    SECTION_RECIPE_HUMIDITY_VPD,
)
_PHASE_RECIPE_RANGE_PAIRS: Final[tuple[tuple[str, str], ...]] = (
    (CONF_DAY_TEMP_LOW_C, CONF_DAY_TEMP_HIGH_C),
    (CONF_NIGHT_TEMP_LOW_C, CONF_NIGHT_TEMP_HIGH_C),
    (CONF_TARGET_RH_LOW_PCT, CONF_TARGET_RH_HIGH_PCT),
    (CONF_TARGET_VPD_LOW_KPA, CONF_TARGET_VPD_HIGH_KPA),
)
_PHASE_RECIPE_FLOAT_BOUNDS: Final[tuple[tuple[str, float, float], ...]] = (
    (CONF_DAY_TEMP_LOW_C, _RECIPE_TEMP_MIN_C, _RECIPE_TEMP_MAX_C),
    (CONF_DAY_TEMP_HIGH_C, _RECIPE_TEMP_MIN_C, _RECIPE_TEMP_MAX_C),
    (CONF_NIGHT_TEMP_LOW_C, _RECIPE_TEMP_MIN_C, _RECIPE_TEMP_MAX_C),
    (CONF_NIGHT_TEMP_HIGH_C, _RECIPE_TEMP_MIN_C, _RECIPE_TEMP_MAX_C),
    (CONF_TARGET_RH_LOW_PCT, _RECIPE_RH_MIN_PCT, _RECIPE_RH_MAX_PCT),
    (CONF_TARGET_RH_HIGH_PCT, _RECIPE_RH_MIN_PCT, _RECIPE_RH_MAX_PCT),
    (CONF_TARGET_VPD_LOW_KPA, _RECIPE_VPD_MIN_KPA, _RECIPE_VPD_MAX_KPA),
    (CONF_TARGET_VPD_HIGH_KPA, _RECIPE_VPD_MIN_KPA, _RECIPE_VPD_MAX_KPA),
)
_PHASE_RECIPE_OPTIONAL_FLOAT_BOUNDS: Final[tuple[tuple[str, float, float], ...]] = (
    (CONF_PHOTOPERIOD_HOURS_ON, 0.0, 24.0),
    (CONF_TARGET_LIGHT_INTENSITY_PCT, 0.0, 100.0),
)


def _clamped_recipe_number_field(
    key: str,
    raw: object,
    default: float,
    *,
    min_value: float,
    max_value: float,
    step: float,
    unit: str,
) -> tuple[vol.Required, selector.NumberSelector]:
    """Build a clamped numeric selector field for a phase recipe target."""
    return number_field(
        key,
        clamp_float(safe_float(raw, default), min_value, max_value),
        min_value=min_value,
        max_value=max_value,
        step=step,
        unit=unit,
    )


def _build_recipe_temperatures_section(defaults: FlowMapping) -> tuple[vol.Optional, section]:
    """Build the Day/Night Temperatures section for a phase recipe."""
    temp_defaults = section_defaults(defaults, SECTION_RECIPE_TEMPERATURES)
    return section_entry(
        SECTION_RECIPE_TEMPERATURES,
        (
            _clamped_recipe_number_field(
                key,
                temp_defaults.get(key),
                PHASE_RECIPE_NUMERIC_DEFAULTS[key],
                min_value=_RECIPE_TEMP_MIN_C,
                max_value=_RECIPE_TEMP_MAX_C,
                step=0.5,
                unit=UnitOfTemperature.CELSIUS,
            )
            for key in _RECIPE_TEMP_KEYS
        ),
        collapsed=False,
    )


def _build_recipe_humidity_vpd_section(defaults: FlowMapping) -> tuple[vol.Optional, section]:
    """Build the Humidity & VPD section for a phase recipe."""
    rh_vpd_defaults = section_defaults(defaults, SECTION_RECIPE_HUMIDITY_VPD)
    rh_fields = (
        _clamped_recipe_number_field(
            key,
            rh_vpd_defaults.get(key),
            PHASE_RECIPE_NUMERIC_DEFAULTS[key],
            min_value=_RECIPE_RH_MIN_PCT,
            max_value=_RECIPE_RH_MAX_PCT,
            step=1.0,
            unit="%",
        )
        for key in _RECIPE_RH_KEYS
    )
    vpd_fields = (
        _clamped_recipe_number_field(
            key,
            rh_vpd_defaults.get(key),
            PHASE_RECIPE_NUMERIC_DEFAULTS[key],
            min_value=_RECIPE_VPD_MIN_KPA,
            max_value=_RECIPE_VPD_MAX_KPA,
            step=0.05,
            unit="kPa",
        )
        for key in _RECIPE_VPD_KEYS
    )
    return section_entry(
        SECTION_RECIPE_HUMIDITY_VPD,
        (*rh_fields, *vpd_fields),
        collapsed=False,
    )


def build_phase_recipe_schema(defaults: FlowMapping) -> vol.Schema:
    """Schema for adding or editing a Custom Phase Recipe subentry."""
    return schema_from_fields(
        text_field(CONF_RECIPE_NAME, defaults.get(CONF_RECIPE_NAME), ""),
        select_field(
            CONF_BASE_PHASE,
            select_default(
                defaults.get(CONF_BASE_PHASE),
                _GROWTH_PHASE_OPTIONS,
                GrowthPhase.EARLY_FLOWER.value,
            ),
            _GROWTH_PHASE_OPTIONS,
            translation_key="growth_phase",
        ),
        _clamped_recipe_number_field(
            CONF_PHOTOPERIOD_HOURS_ON,
            defaults.get(CONF_PHOTOPERIOD_HOURS_ON),
            _DEFAULT_RECIPE_PHOTOPERIOD_HOURS,
            min_value=0.0,
            max_value=24.0,
            step=0.5,
            unit=UnitOfTime.HOURS,
        ),
        _clamped_recipe_number_field(
            CONF_TARGET_LIGHT_INTENSITY_PCT,
            defaults.get(CONF_TARGET_LIGHT_INTENSITY_PCT),
            _DEFAULT_RECIPE_LIGHT_INTENSITY_PCT,
            min_value=0.0,
            max_value=100.0,
            step=5.0,
            unit="%",
        ),
        _build_recipe_temperatures_section(defaults),
        _build_recipe_humidity_vpd_section(defaults),
    )


def merge_phase_recipe_input(existing: FlowMapping, user_input: FlowMapping) -> FlowData:
    """Flatten phase recipe sections while preserving target defaults when omitted."""
    flat = flatten_sections(user_input, _PHASE_RECIPE_SECTIONS)
    # HA omits untouched collapsed sections; seed from existing values before applying flat.
    merged: FlowData = {
        key: safe_float(existing.get(key), default)
        for key, default in PHASE_RECIPE_NUMERIC_DEFAULTS.items()
    }
    for key, val in flat.items():
        if key in PHASE_RECIPE_NUMERIC_DEFAULTS and not is_present(val):
            continue
        merged[key] = val
    return merged


def validate_phase_recipe(user_input: FlowMapping) -> dict[str, str]:
    """Validate flattened Custom Phase Recipe inputs."""
    errors: dict[str, str] = {}
    if opt_str(user_input.get(CONF_RECIPE_NAME)) is None:
        errors[CONF_RECIPE_NAME] = "invalid_name"
    d = PHASE_RECIPE_NUMERIC_DEFAULTS
    if any(
        safe_float(user_input.get(low_key), d[low_key])
        > safe_float(user_input.get(high_key), d[high_key])
        for low_key, high_key in _PHASE_RECIPE_RANGE_PAIRS
    ):
        errors["base"] = "min_above_max"
    return errors


class PhaseRecipeSubentryFlow(SingleStepSubentryFlow):
    """Add or edit a Custom Phase Recipe subentry."""

    subentry_type = SUBENTRY_TYPE_PHASE_RECIPE
    name_key = CONF_RECIPE_NAME
    strip_empty_values = False

    def _merge_input(
        self,
        existing: FlowMapping,
        user_input: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> FlowData:
        del entry, subentry
        return merge_phase_recipe_input(existing, user_input)

    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        del entry, exclude_subentry_id
        return validate_phase_recipe(flat_input)

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        name, cleaned, uid = super()._finalize_submission(flat_input)
        cleaned[CONF_BASE_PHASE] = safe_enum(
            GrowthPhase,
            cleaned.get(CONF_BASE_PHASE),
            GrowthPhase.EARLY_FLOWER,
        ).value
        for key, min_val, max_val in _PHASE_RECIPE_OPTIONAL_FLOAT_BOUNDS:
            if (val := opt_float(cleaned.get(key))) is not None:
                cleaned[key] = clamp_float(val, min_val, max_val)
            else:
                cleaned.pop(key, None)
        for key, min_val, max_val in _PHASE_RECIPE_FLOAT_BOUNDS:
            cleaned[key] = clamp_float(
                safe_float(cleaned.get(key), PHASE_RECIPE_NUMERIC_DEFAULTS[key]),
                min_val,
                max_val,
            )
        return name, cleaned, uid

    def _build_schema(
        self,
        defaults: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> vol.Schema:
        del entry, subentry
        return build_phase_recipe_schema(defaults)
