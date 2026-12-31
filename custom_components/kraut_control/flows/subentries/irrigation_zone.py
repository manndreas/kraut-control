"""Irrigation Zone ConfigSubentryFlow, selector schema, and validators."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Final

import probatio as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector

from ...binding_uniqueness import (
    ActuatorSlot,
    collect_entry_actuator_slots,
    validate_actuator_uniqueness,
)
from ...bindings import binding_domains
from ...coercion import clamp_float, opt_float, opt_str, safe_enum, safe_int
from ...const import (
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_PH_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_PUMP_POWER_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_IRRIGATION_ZONE_NAME,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_PULSE_SECONDS,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    MAX_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_SPAN_PCT,
    SECTION_IRRIGATION_CUSTOM_VWC,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ...engine.models import SubstrateType
from ..selectors import (
    flatten_sections,
    number_field,
    opt_entity,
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
    clamped_int,
    has_any_entity,
    is_present,
    req_entity,
    select_default,
    text_field,
)

__all__ = [
    "IRRIGATION_SCHEDULE_DEFAULTS",
    "IrrigationZoneSubentryFlow",
    "build_irrigation_zone_schema",
    "has_duplicate_irrigation_actuator",
    "merge_irrigation_zone_input",
    "validate_irrigation_zone",
]

IRRIGATION_SCHEDULE_DEFAULTS: Final[Mapping[str, int]] = MappingProxyType(
    {
        CONF_INTERVAL_HOURS: DEFAULT_INTERVAL_HOURS,
        CONF_PULSE_SECONDS: DEFAULT_PULSE_SECONDS,
        CONF_MAX_PULSE_WATCHDOG_SECONDS: DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_DAILY_MAX_SECONDS: DEFAULT_DAILY_MAX_SECONDS,
    }
)
_IRRIGATION_SCHEDULE_SPECS: Final[tuple[tuple[str, int, int, int, str], ...]] = (
    (CONF_INTERVAL_HOURS, 1, 168, 1, UnitOfTime.HOURS),
    (CONF_PULSE_SECONDS, 1, 600, 1, UnitOfTime.SECONDS),
    (CONF_MAX_PULSE_WATCHDOG_SECONDS, 5, 900, 1, UnitOfTime.SECONDS),
    (CONF_DAILY_MAX_SECONDS, 5, 3600, 5, UnitOfTime.SECONDS),
)
_IRRIGATION_ZONE_SECTIONS: Final[tuple[str, ...]] = (
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_CUSTOM_VWC,
    SECTION_IRRIGATION_SENSORS,
)
_IRRIGATION_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)
_IRRIGATION_OPTIONAL_ENTITY_KEYS: Final[tuple[str, ...]] = (
    CONF_SOIL_MOISTURE_SENSOR,
    *_IRRIGATION_SENSOR_KEYS,
)
_SUBSTRATE_TYPE_OPTIONS: Final[tuple[str, ...]] = tuple(s.value for s in SubstrateType)
_IRRIGATION_MODE_OPTIONS: Final[tuple[str, ...]] = (
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
)


def _opt_clamped_float(
    raw: object,
    *,
    min_value: float,
    max_value: float,
) -> float | None:
    """Return finite ``raw`` clamped to ``[min_value, max_value]``, or ``None``."""
    parsed = opt_float(raw)
    return clamp_float(parsed, min_value, max_value) if parsed is not None else None


def _build_irrigation_schedule_section(
    defaults: FlowMapping,
) -> tuple[vol.Optional, section]:
    """Build the collapsible Schedule & Watchdogs section for an Irrigation Zone."""
    schedule_defaults = section_defaults(defaults, SECTION_IRRIGATION_SCHEDULE)
    fields: list[tuple[vol.Required, selector.NumberSelector]] = []
    has_custom_schedule = False
    for key, min_val, max_val, step, unit in _IRRIGATION_SCHEDULE_SPECS:
        default_val = IRRIGATION_SCHEDULE_DEFAULTS[key]
        val = clamped_int(
            schedule_defaults.get(key),
            default_val,
            min_value=min_val,
            max_value=max_val,
        )
        if val != default_val:
            has_custom_schedule = True
        fields.append(
            number_field(
                key,
                val,
                min_value=min_val,
                max_value=max_val,
                step=step,
                unit=unit,
            )
        )
    return section_entry(
        SECTION_IRRIGATION_SCHEDULE,
        fields,
        collapsed=not has_custom_schedule,
    )


def _opt_vwc_marker(key: str, value: float | None) -> vol.Optional:
    """Build an optional VWC bound marker using ``suggested_value`` so clearing works."""
    if value is not None:
        return vol.Optional(key, description={"suggested_value": value})
    return vol.Optional(key)


def _build_irrigation_custom_vwc_section(
    defaults: FlowMapping,
) -> tuple[vol.Optional, section]:
    """Build the collapsible Custom VWC Band section for an Irrigation Zone."""
    custom_vwc_defaults = section_defaults(defaults, SECTION_IRRIGATION_CUSTOM_VWC)
    custom_vwc_low = _opt_clamped_float(
        custom_vwc_defaults.get(CONF_CUSTOM_VWC_LOW_PCT),
        min_value=MIN_CUSTOM_VWC_PCT,
        max_value=MAX_CUSTOM_VWC_PCT,
    )
    custom_vwc_high = _opt_clamped_float(
        custom_vwc_defaults.get(CONF_CUSTOM_VWC_HIGH_PCT),
        min_value=MIN_CUSTOM_VWC_PCT,
        max_value=MAX_CUSTOM_VWC_PCT,
    )
    has_custom_vwc = custom_vwc_low is not None or custom_vwc_high is not None
    vwc_selector = selector.NumberSelector(
        selector.NumberSelectorConfig(
            min=MIN_CUSTOM_VWC_PCT,
            max=MAX_CUSTOM_VWC_PCT,
            step=1.0,
            unit_of_measurement="%",
            mode=selector.NumberSelectorMode.BOX,
        )
    )
    return section_entry(
        SECTION_IRRIGATION_CUSTOM_VWC,
        (
            (_opt_vwc_marker(CONF_CUSTOM_VWC_LOW_PCT, custom_vwc_low), vwc_selector),
            (_opt_vwc_marker(CONF_CUSTOM_VWC_HIGH_PCT, custom_vwc_high), vwc_selector),
        ),
        collapsed=not has_custom_vwc,
    )


def _build_irrigation_sensors_section(
    defaults: FlowMapping,
) -> tuple[vol.Optional, section]:
    """Build the collapsible Reservoir & Water Sensors section for an Irrigation Zone."""
    sensors_defaults = section_defaults(defaults, SECTION_IRRIGATION_SENSORS)
    has_sensors = has_any_entity(sensors_defaults, single_keys=_IRRIGATION_SENSOR_KEYS)
    return section_entry(
        SECTION_IRRIGATION_SENSORS,
        (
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
        ),
        collapsed=not has_sensors,
    )


def build_irrigation_zone_schema(defaults: FlowMapping) -> vol.Schema:
    """Schema for adding or reconfiguring an Irrigation Zone subentry."""
    return schema_from_fields(
        text_field(CONF_ZONE_NAME, defaults.get(CONF_ZONE_NAME), DEFAULT_IRRIGATION_ZONE_NAME),
        req_entity(
            CONF_IRRIGATION_ACTUATOR,
            defaults,
            domain=binding_domains(CONF_IRRIGATION_ACTUATOR),
        ),
        select_field(
            CONF_SUBSTRATE_TYPE,
            select_default(
                defaults.get(CONF_SUBSTRATE_TYPE),
                _SUBSTRATE_TYPE_OPTIONS,
                SubstrateType.STANDARD_SOIL.value,
            ),
            _SUBSTRATE_TYPE_OPTIONS,
            translation_key="substrate_type",
        ),
        select_field(
            CONF_IRRIGATION_MODE,
            select_default(
                defaults.get(CONF_IRRIGATION_MODE),
                _IRRIGATION_MODE_OPTIONS,
                IRRIGATION_MODE_INTERVAL,
            ),
            _IRRIGATION_MODE_OPTIONS,
            translation_key="irrigation_mode",
        ),
        opt_entity(CONF_SOIL_MOISTURE_SENSOR, defaults, domain="sensor"),
        _build_irrigation_schedule_section(defaults),
        _build_irrigation_custom_vwc_section(defaults),
        _build_irrigation_sensors_section(defaults),
    )


def _normalize_irrigation_numerics(cleaned: FlowData) -> None:
    """Coerce and clamp irrigation schedule ints and optional custom VWC floats."""
    schedule: dict[str, int] = {
        key: clamped_int(
            cleaned.get(key),
            IRRIGATION_SCHEDULE_DEFAULTS[key],
            min_value=min_val,
            max_value=max_val,
        )
        for key, min_val, max_val, _, _ in _IRRIGATION_SCHEDULE_SPECS
    }
    pulse = schedule[CONF_PULSE_SECONDS]
    # Keep watchdog and daily cap at or above pulse even if pulse was clamped upward.
    schedule[CONF_MAX_PULSE_WATCHDOG_SECONDS] = max(
        pulse,
        schedule[CONF_MAX_PULSE_WATCHDOG_SECONDS],
    )
    schedule[CONF_DAILY_MAX_SECONDS] = max(pulse, schedule[CONF_DAILY_MAX_SECONDS])
    cleaned.update(schedule)
    for vwc_key in (CONF_CUSTOM_VWC_LOW_PCT, CONF_CUSTOM_VWC_HIGH_PCT):
        if (val := opt_float(cleaned.get(vwc_key))) is not None:
            cleaned[vwc_key] = val + 0.0
        else:
            cleaned.pop(vwc_key, None)


def merge_irrigation_zone_input(existing: FlowMapping, user_input: FlowMapping) -> FlowData:
    """Flatten irrigation zone sections while preserving schedule defaults when omitted."""
    flat = flatten_sections(user_input, _IRRIGATION_ZONE_SECTIONS)
    # HA omits untouched collapsed sections; seed from existing values before applying flat.
    merged: FlowData = {
        key: safe_int(existing.get(key), default)
        for key, default in IRRIGATION_SCHEDULE_DEFAULTS.items()
    }
    for key, val in flat.items():
        if key in IRRIGATION_SCHEDULE_DEFAULTS and not is_present(val):
            continue
        merged[key] = val
    return merged


def has_duplicate_irrigation_actuator(
    hass: HomeAssistant,
    actuator_id: str,
    *,
    exclude_entry_id: str,
    exclude_subentry_id: str | None = None,
) -> bool:
    """Return True if ``actuator_id`` is already claimed by any actuator slot on any growbox."""
    cleaned = opt_str(actuator_id)
    if cleaned is None:
        return False
    existing: list[ActuatorSlot] = []
    for cfg_entry in hass.config_entries.async_entries(DOMAIN):
        excl_sub = exclude_subentry_id if cfg_entry.entry_id == exclude_entry_id else None
        existing.extend(collect_entry_actuator_slots(cfg_entry, exclude_subentry_id=excl_sub))
    candidate = [ActuatorSlot(field_key=CONF_IRRIGATION_ACTUATOR, entity_id=cleaned.lower())]
    return bool(validate_actuator_uniqueness(candidate, existing))


def _validate_irrigation_schedule(user_input: FlowMapping) -> str | None:
    """Verify pulse duration fits inside both the watchdog and daily runtime cap."""
    pulse = safe_int(
        user_input.get(CONF_PULSE_SECONDS),
        IRRIGATION_SCHEDULE_DEFAULTS[CONF_PULSE_SECONDS],
    )
    watchdog = safe_int(
        user_input.get(CONF_MAX_PULSE_WATCHDOG_SECONDS),
        IRRIGATION_SCHEDULE_DEFAULTS[CONF_MAX_PULSE_WATCHDOG_SECONDS],
    )
    daily_cap = safe_int(
        user_input.get(CONF_DAILY_MAX_SECONDS),
        IRRIGATION_SCHEDULE_DEFAULTS[CONF_DAILY_MAX_SECONDS],
    )
    # Safety invariants: a positive pulse must fit inside both the watchdog and daily cap.
    min_required = max(1, pulse)
    if watchdog < min_required:
        return "watchdog_below_pulse"
    if daily_cap < min_required:
        return "daily_cap_below_pulse"
    return None


def _validate_custom_vwc_band(user_input: FlowMapping) -> str | None:
    """Validate optional custom VWC lower/upper override pair."""
    raw_low = user_input.get(CONF_CUSTOM_VWC_LOW_PCT)
    raw_high = user_input.get(CONF_CUSTOM_VWC_HIGH_PCT)
    low_present = is_present(raw_low)
    high_present = is_present(raw_high)
    if low_present != high_present:
        return "custom_vwc_pair_required"
    if not low_present:
        return None
    vwc_low = opt_float(raw_low)
    vwc_high = opt_float(raw_high)
    if (
        vwc_low is None
        or vwc_high is None
        or not (MIN_CUSTOM_VWC_PCT <= vwc_low <= MAX_CUSTOM_VWC_PCT)
        or not (MIN_CUSTOM_VWC_PCT <= vwc_high <= MAX_CUSTOM_VWC_PCT)
        or (vwc_high - vwc_low) < MIN_CUSTOM_VWC_SPAN_PCT
    ):
        return "invalid_custom_vwc_range"
    return None


def validate_irrigation_zone(user_input: FlowMapping) -> dict[str, str]:
    """Validate flattened Irrigation Zone inputs."""
    errors: dict[str, str] = {}
    if opt_str(user_input.get(CONF_ZONE_NAME)) is None:
        errors[CONF_ZONE_NAME] = "invalid_name"
    if opt_str(user_input.get(CONF_IRRIGATION_ACTUATOR)) is None:
        errors[CONF_IRRIGATION_ACTUATOR] = "actuator_required"
    if (
        opt_str(user_input.get(CONF_IRRIGATION_MODE)) == IRRIGATION_MODE_MOISTURE_AUTOPILOT
        and opt_str(user_input.get(CONF_SOIL_MOISTURE_SENSOR)) is None
    ):
        errors[CONF_SOIL_MOISTURE_SENSOR] = "moisture_sensor_required"
    if (schedule_err := _validate_irrigation_schedule(user_input)) is not None:
        errors["base"] = schedule_err
    elif (vwc_err := _validate_custom_vwc_band(user_input)) is not None:
        errors["base"] = vwc_err
    return errors


class IrrigationZoneSubentryFlow(SingleStepSubentryFlow):
    """Add or reconfigure one of ``1..N`` modular Irrigation Zones."""

    subentry_type = SUBENTRY_TYPE_IRRIGATION_ZONE
    name_key = CONF_ZONE_NAME
    default_name_prefix = "Zone"

    def _merge_input(
        self,
        existing: FlowMapping,
        user_input: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> FlowData:
        del entry, subentry
        return merge_irrigation_zone_input(existing, user_input)

    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        errors = validate_irrigation_zone(flat_input)
        actuator_id = opt_str(flat_input.get(CONF_IRRIGATION_ACTUATOR))
        if (
            CONF_IRRIGATION_ACTUATOR not in errors
            and actuator_id is not None
            and has_duplicate_irrigation_actuator(
                self.hass,
                actuator_id,
                exclude_entry_id=entry.entry_id,
                exclude_subentry_id=exclude_subentry_id,
            )
        ):
            errors[CONF_IRRIGATION_ACTUATOR] = "actuator_already_assigned"
        return errors

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        name, cleaned, uid = super()._finalize_submission(flat_input)
        cleaned[CONF_IRRIGATION_ACTUATOR] = opt_str(flat_input.get(CONF_IRRIGATION_ACTUATOR)) or ""
        if CONF_SUBSTRATE_TYPE in cleaned:
            cleaned[CONF_SUBSTRATE_TYPE] = safe_enum(
                SubstrateType,
                cleaned[CONF_SUBSTRATE_TYPE],
                SubstrateType.STANDARD_SOIL,
            ).value
        if CONF_IRRIGATION_MODE in cleaned:
            mode = opt_str(cleaned[CONF_IRRIGATION_MODE])
            cleaned[CONF_IRRIGATION_MODE] = (
                mode if mode in _IRRIGATION_MODE_OPTIONS else IRRIGATION_MODE_INTERVAL
            )
        for key in _IRRIGATION_OPTIONAL_ENTITY_KEYS:
            if (eid := opt_str(cleaned.get(key))) is not None:
                cleaned[key] = eid
            else:
                cleaned.pop(key, None)
        _normalize_irrigation_numerics(cleaned)
        return name, cleaned, uid

    def _build_schema(
        self,
        defaults: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> vol.Schema:
        del entry, subentry
        return build_irrigation_zone_schema(defaults)
