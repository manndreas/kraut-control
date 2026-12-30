"""ConfigSubentryFlow selector schemas (Lung Room, Irrigation, Phase Recipes, Curing, Device Wiring)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from types import MappingProxyType
from typing import Any, Final

import probatio as vol
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import UnitOfTemperature, UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector

from ..bindings import binding_domains, iter_stored_device_bindings
from ..coercion import opt_float as _opt_float
from ..coercion import opt_str as _opt_str
from ..const import (
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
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
    CONF_ROOM_FIRE_DETECTORS,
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
    DEFAULT_LUNG_ROOM_NAME,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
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
    ActuatorRole,
    GrowthPhase,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
)
from ..entity_state import supported_features
from ..i18n import t_or
from ..identifiers import friendly_entity_name
from ..settings_catalog import SettingValidationError, normalize_time_str
from .selectors import (
    catalog_bool_field,
    catalog_number_field,
    has_custom_catalog_values,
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
    "IRRIGATION_SCHEDULE_DEFAULTS",
    "PHASE_RECIPE_NUMERIC_DEFAULTS",
    "build_curing_container_schema",
    "build_device_binding_schema",
    "build_irrigation_zone_schema",
    "build_lung_room_schema",
    "build_lung_room_standby_schema",
    "build_phase_recipe_schema",
    "collect_bindable_control_entities",
]

_LUNG_ROOM_LIMIT_KEYS: Final[tuple[str, ...]] = (
    "lung_room_max_rh",
    "lung_room_min_temp",
    "lung_room_max_temp",
    "lung_room_min_ventilation",
    "lung_room_max_ventilation",
)
_LUNG_ROOM_QUIET_TRIGGER_KEYS: Final[tuple[str, ...]] = ("lung_room_quiet_hours_enabled",)
_LUNG_ROOM_VENT_ENTITY_KEYS: Final[tuple[str, ...]] = (
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_ROOM_EXTRACT_FAN,
)
_LUNG_ROOM_APPLIANCE_ENTITY_KEYS: Final[tuple[str, ...]] = (
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_CLIMATE,
)
_IRRIGATION_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)

_FALLBACK_SELECT_PRESET_OPTIONS: Final[tuple[str, ...]] = (
    "low",
    "medium",
    "high",
    "away",
    "auto",
    "eco",
)
_VENTILATION_RECOVERY_OPTIONS: Final[tuple[str, ...]] = tuple(
    r.value for r in VentilationRecoveryType
)
_STANDBY_RELEASE_POLICY_OPTIONS: Final[tuple[str, ...]] = tuple(
    p.value for p in StandbyReleasePolicy
)
_SUBSTRATE_TYPE_OPTIONS: Final[tuple[str, ...]] = tuple(s.value for s in SubstrateType)
_IRRIGATION_MODE_OPTIONS: Final[tuple[str, ...]] = (
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
)
_GROWTH_PHASE_OPTIONS: Final[tuple[str, ...]] = tuple(p.value for p in GrowthPhase)

_WINDOW_OPEN_DELAY_MIN_S: Final = 0
_WINDOW_OPEN_DELAY_MAX_S: Final = 300
_WINDOW_OPEN_DELAY_STEP_S: Final = 5

_STANDBY_FAN_PCT_MIN: Final = 0.0
_STANDBY_FAN_PCT_MAX: Final = 100.0
_STANDBY_FAN_PCT_STEP: Final = 5.0

_CURING_BURP_RH_MIN_PCT: Final = 55.0
_CURING_BURP_RH_MAX_PCT: Final = 75.0
_CURING_BURP_RH_STEP_PCT: Final = 0.5

_DEFAULT_RECIPE_PHOTOPERIOD_HOURS: Final = 12.0
_DEFAULT_RECIPE_LIGHT_INTENSITY_PCT: Final = 100.0
_RECIPE_TEMP_MIN_C: Final = 10.0
_RECIPE_TEMP_MAX_C: Final = 35.0
_RECIPE_RH_MIN_PCT: Final = 20.0
_RECIPE_RH_MAX_PCT: Final = 85.0
_RECIPE_VPD_MIN_KPA: Final = 0.2
_RECIPE_VPD_MAX_KPA: Final = 2.5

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


def _safe_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _text_default(raw: object, fallback: str) -> str:
    """Return trimmed non-empty text or ``fallback`` when unset or invalid."""
    return cleaned if (cleaned := _opt_str(raw)) is not None else fallback


def _select_default(raw: object, options: Sequence[str], fallback: str) -> str:
    """Return trimmed ``raw`` when it matches ``options``, else ``fallback``."""
    cleaned = _opt_str(raw)
    return cleaned if cleaned is not None and cleaned in options else fallback


def _time_default(raw: object, fallback: str) -> str:
    """Return normalized ``HH:MM:SS`` time string or normalized ``fallback``."""
    try:
        return normalize_time_str(raw)
    except SettingValidationError:
        return normalize_time_str(fallback)


def _clamped_int(
    raw: object,
    default: int,
    *,
    min_value: int,
    max_value: int,
) -> int:
    """Parse finite numeric ``raw`` to an ``int`` clamped to ``[min_value, max_value]``."""
    parsed = _opt_float(raw)
    if parsed is None:
        return default
    clamped = min(max(parsed, float(min_value)), float(max_value))
    return int(round(clamped))


def _clamped_float(
    raw: object,
    default: float,
    *,
    min_value: float,
    max_value: float,
) -> float:
    """Parse finite numeric ``raw`` to a ``float`` clamped to ``[min_value, max_value]``."""
    parsed = _opt_float(raw)
    val = default if parsed is None else parsed
    return min(max(val, min_value), max_value) + 0.0


def _opt_clamped_float(
    raw: object,
    *,
    min_value: float,
    max_value: float,
) -> float | None:
    """Return finite ``raw`` clamped to ``[min_value, max_value]``, or ``None``."""
    parsed = _opt_float(raw)
    if parsed is None:
        return None
    return min(max(parsed, min_value), max_value) + 0.0


def _has_entity_list(raw: object) -> bool:
    """Return True when ``raw`` contains at least one non-empty entity ID string."""
    if isinstance(raw, str):
        return _opt_str(raw) is not None
    if not isinstance(raw, (list, tuple, set, frozenset)):
        return False
    return any(_opt_str(item) is not None for item in raw)


def _has_any_entity(
    defaults: Mapping[str, object],
    *,
    single_keys: tuple[str, ...] = (),
    list_keys: tuple[str, ...] = (),
) -> bool:
    """Return True when any configured single- or multi-entity selector is non-empty."""
    return any(_opt_str(defaults.get(key)) is not None for key in single_keys) or any(
        _has_entity_list(defaults.get(key)) for key in list_keys
    )


def _text_field(
    key: str,
    raw: object,
    fallback: str,
) -> tuple[vol.Required, selector.TextSelector]:
    """Build a required text field with a sanitized string default."""
    return vol.Required(key, default=_text_default(raw, fallback)), selector.TextSelector()


def _bool_field(key: str, default: bool) -> tuple[vol.Required, selector.BooleanSelector]:
    """Build a required boolean selector field."""
    return vol.Required(key, default=default), selector.BooleanSelector()


def _time_field(
    key: str,
    raw: object,
    fallback: str,
) -> tuple[vol.Required, selector.TimeSelector]:
    """Build a required time selector field with normalized ``HH:MM:SS`` fallback."""
    return vol.Required(key, default=_time_default(raw, fallback)), selector.TimeSelector()


def _req_entity(
    key: str,
    defaults: Mapping[str, object],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[vol.Required, selector.EntitySelector]:
    """Build a required single-entity selector, omitting unset or blank defaults."""
    current = _opt_str(defaults.get(key))
    # Omit default when unset; HA rejects None/empty defaults on EntitySelector.
    marker = vol.Required(key, default=current) if current is not None else vol.Required(key)
    cfg: selector.EntitySelectorConfig = {"domain": domain}
    if device_class is not None:
        cfg["device_class"] = device_class
    return marker, selector.EntitySelector(cfg)


def _clean_preset_options(raw: object) -> list[str]:
    """Return ordered unique non-empty preset strings from a state attribute."""
    if not isinstance(raw, (list, tuple)):
        return []
    return list(dict.fromkeys(opt for item in raw if (opt := _opt_str(item)) is not None))


def _build_lung_room_ventilation_section(
    defaults: Mapping[str, object],
) -> tuple[vol.Optional, section]:
    """Build the collapsible Ventilation & Odor section for a Lung Room subentry."""
    vent_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_VENTILATION)
    vent_recovery = _select_default(
        vent_defaults.get(CONF_VENTILATION_RECOVERY_TYPE),
        _VENTILATION_RECOVERY_OPTIONS,
        DEFAULT_VENTILATION_RECOVERY_TYPE,
    )
    vent_summer_bypass = _safe_bool(
        vent_defaults.get(CONF_VENTILATION_SUMMER_BYPASS),
        DEFAULT_VENTILATION_SUMMER_BYPASS,
    )
    odor_neg_enabled = _safe_bool(
        vent_defaults.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED),
        DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    )
    odor_neg_offset = _clamped_float(
        vent_defaults.get(CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT),
        DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        min_value=MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        max_value=MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    )
    window_open_delay = _clamped_int(
        vent_defaults.get(CONF_WINDOW_OPEN_DELAY_SECONDS),
        int(DEFAULT_WINDOW_OPEN_DELAY_SECONDS),
        min_value=_WINDOW_OPEN_DELAY_MIN_S,
        max_value=_WINDOW_OPEN_DELAY_MAX_S,
    )
    has_vent = (
        _has_any_entity(
            vent_defaults,
            single_keys=_LUNG_ROOM_VENT_ENTITY_KEYS,
            list_keys=(CONF_WINDOW_SENSORS,),
        )
        or vent_recovery != DEFAULT_VENTILATION_RECOVERY_TYPE
        or vent_summer_bypass is not DEFAULT_VENTILATION_SUMMER_BYPASS
        or odor_neg_enabled is not DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED
        or window_open_delay != int(DEFAULT_WINDOW_OPEN_DELAY_SECONDS)
    )
    return section_entry(
        SECTION_LUNG_ROOM_VENTILATION,
        (
            opt_entity(
                CONF_ROOM_VENTILATION_ENTITY,
                vent_defaults,
                domain=binding_domains(CONF_ROOM_VENTILATION_ENTITY),
            ),
            opt_entity(CONF_ROOM_EXTRACT_FAN, vent_defaults, domain="fan"),
            opt_entities(CONF_WINDOW_SENSORS, vent_defaults, domain="binary_sensor"),
            select_field(
                CONF_VENTILATION_RECOVERY_TYPE,
                vent_recovery,
                _VENTILATION_RECOVERY_OPTIONS,
                translation_key="ventilation_recovery_type",
            ),
            _bool_field(CONF_VENTILATION_SUMMER_BYPASS, vent_summer_bypass),
            _bool_field(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED, odor_neg_enabled),
            number_field(
                CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
                odor_neg_offset,
                min_value=MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
                max_value=MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
                step=5.0,
                unit="%",
            ),
            number_field(
                CONF_WINDOW_OPEN_DELAY_SECONDS,
                window_open_delay,
                min_value=_WINDOW_OPEN_DELAY_MIN_S,
                max_value=_WINDOW_OPEN_DELAY_MAX_S,
                step=_WINDOW_OPEN_DELAY_STEP_S,
                unit=UnitOfTime.SECONDS,
            ),
        ),
        collapsed=not has_vent,
    )


def _build_lung_room_appliances_section(
    defaults: Mapping[str, object],
) -> tuple[vol.Optional, section]:
    """Build the collapsible Room Appliances section for a Lung Room subentry."""
    appliances_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_APPLIANCES)
    has_appliances = _has_any_entity(
        appliances_defaults,
        single_keys=_LUNG_ROOM_APPLIANCE_ENTITY_KEYS,
        list_keys=(CONF_SHADING_COVERS,),
    )
    return section_entry(
        SECTION_LUNG_ROOM_APPLIANCES,
        (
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
        ),
        collapsed=not has_appliances,
    )


def _build_lung_room_limits_section(
    defaults: Mapping[str, object],
) -> tuple[vol.Optional, section]:
    """Build the collapsible Comfort & Standby Limits section for a Lung Room subentry."""
    limits_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_LIMITS)
    standby_policy = _select_default(
        limits_defaults.get(CONF_STANDBY_RELEASE_POLICY),
        _STANDBY_RELEASE_POLICY_OPTIONS,
        StandbyReleasePolicy.RELEASE_ONLY.value,
    )
    has_custom_limits = (
        has_custom_catalog_values(limits_defaults, _LUNG_ROOM_LIMIT_KEYS)
        or standby_policy != StandbyReleasePolicy.RELEASE_ONLY.value
    )
    return section_entry(
        SECTION_LUNG_ROOM_LIMITS,
        (
            *(catalog_number_field(key, limits_defaults) for key in _LUNG_ROOM_LIMIT_KEYS),
            select_field(
                CONF_STANDBY_RELEASE_POLICY,
                standby_policy,
                _STANDBY_RELEASE_POLICY_OPTIONS,
                translation_key="standby_release_policy",
            ),
        ),
        collapsed=not has_custom_limits,
    )


def _build_lung_room_quiet_hours_section(
    defaults: Mapping[str, object],
) -> tuple[vol.Optional, section]:
    """Build the collapsible Quiet Hours section for a Lung Room subentry."""
    room_quiet_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_QUIET_HOURS)
    room_quiet_enabled = has_custom_catalog_values(
        room_quiet_defaults, _LUNG_ROOM_QUIET_TRIGGER_KEYS
    )
    pause_appliances = _safe_bool(
        room_quiet_defaults.get(CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES),
        False,
    )
    return section_entry(
        SECTION_LUNG_ROOM_QUIET_HOURS,
        (
            catalog_bool_field("lung_room_quiet_hours_enabled", room_quiet_defaults),
            _time_field(
                CONF_LUNG_ROOM_QUIET_HOURS_START,
                room_quiet_defaults.get(CONF_LUNG_ROOM_QUIET_HOURS_START),
                DEFAULT_QUIET_HOURS_START,
            ),
            _time_field(
                CONF_LUNG_ROOM_QUIET_HOURS_END,
                room_quiet_defaults.get(CONF_LUNG_ROOM_QUIET_HOURS_END),
                DEFAULT_QUIET_HOURS_END,
            ),
            catalog_number_field("lung_room_quiet_max_ventilation", room_quiet_defaults),
            _bool_field(CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES, pause_appliances),
        ),
        collapsed=not room_quiet_enabled,
    )


def build_lung_room_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Schema for configuring or editing a Lung Room subentry."""
    return schema_from_fields(
        _text_field(CONF_ROOM_NAME, defaults.get(CONF_ROOM_NAME), DEFAULT_LUNG_ROOM_NAME),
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
        opt_entities(CONF_ROOM_FIRE_DETECTORS, defaults, domain="binary_sensor"),
        _build_lung_room_ventilation_section(defaults),
        _build_lung_room_appliances_section(defaults),
        _build_lung_room_limits_section(defaults),
        _build_lung_room_quiet_hours_section(defaults),
    )


def _resolve_standby_preset_options(
    hass: HomeAssistant,
    vent_id: str | None,
) -> list[str] | None:
    """Return selectable standby presets for ``vent_id``, or ``None`` for percentage sliders."""
    if vent_id is None:
        return None
    lowered = vent_id.lower()
    state = hass.states.get(vent_id)
    # Probe live entity capabilities: select/preset-capable fan -> preset dropdown (with
    # fallback options for offline select entities); percentage-only fan/number -> 0-100% slider.
    if lowered.startswith("select."):
        raw_opts = state.attributes.get("options") if state is not None else None
        return _clean_preset_options(raw_opts) or list(_FALLBACK_SELECT_PRESET_OPTIONS)
    if (
        lowered.startswith("fan.")
        and state is not None
        and (supported_features(state) & FanEntityFeature.PRESET_MODE)
    ):
        return _clean_preset_options(state.attributes.get("preset_modes")) or None
    return None


def build_lung_room_standby_schema(
    hass: HomeAssistant,
    defaults: Mapping[str, object],
) -> vol.Schema:
    """Context-aware schema asking for standby preset or percentage based on entity capabilities."""
    vent_id = _opt_str(defaults.get(CONF_ROOM_VENTILATION_ENTITY))
    preset_opts = _resolve_standby_preset_options(hass, vent_id)
    if preset_opts is not None:
        cur = _opt_str(defaults.get(CONF_STANDBY_BASELINE_PRESET))
        fallback_opt = (
            DEFAULT_STANDBY_BASELINE_PRESET
            if DEFAULT_STANDBY_BASELINE_PRESET in preset_opts
            else preset_opts[0]
        )
        default_opt = cur if cur is not None and cur in preset_opts else fallback_opt
        return schema_from_fields(
            select_field(CONF_STANDBY_BASELINE_PRESET, default_opt, preset_opts, custom_value=True)
        )

    default_pct = _clamped_float(
        defaults.get(CONF_STANDBY_BASELINE_FAN_PCT),
        DEFAULT_STANDBY_BASELINE_FAN_PCT,
        min_value=_STANDBY_FAN_PCT_MIN,
        max_value=_STANDBY_FAN_PCT_MAX,
    )
    return schema_from_fields(
        number_field(
            CONF_STANDBY_BASELINE_FAN_PCT,
            default_pct,
            min_value=_STANDBY_FAN_PCT_MIN,
            max_value=_STANDBY_FAN_PCT_MAX,
            step=_STANDBY_FAN_PCT_STEP,
            unit="%",
            mode=selector.NumberSelectorMode.SLIDER,
        )
    )


def _build_irrigation_schedule_section(
    defaults: Mapping[str, object],
) -> tuple[vol.Optional, section]:
    """Build the collapsible Schedule & Watchdogs section for an Irrigation Zone."""
    schedule_defaults = section_defaults(defaults, SECTION_IRRIGATION_SCHEDULE)
    fields: list[tuple[vol.Required, selector.NumberSelector]] = []
    has_custom_schedule = False
    for key, min_val, max_val, step, unit in _IRRIGATION_SCHEDULE_SPECS:
        default_val = IRRIGATION_SCHEDULE_DEFAULTS[key]
        val = _clamped_int(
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
    defaults: Mapping[str, object],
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
    defaults: Mapping[str, object],
) -> tuple[vol.Optional, section]:
    """Build the collapsible Reservoir & Water Sensors section for an Irrigation Zone."""
    sensors_defaults = section_defaults(defaults, SECTION_IRRIGATION_SENSORS)
    has_sensors = _has_any_entity(sensors_defaults, single_keys=_IRRIGATION_SENSOR_KEYS)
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


def build_irrigation_zone_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Schema for adding or reconfiguring an Irrigation Zone subentry."""
    return schema_from_fields(
        _text_field(CONF_ZONE_NAME, defaults.get(CONF_ZONE_NAME), DEFAULT_IRRIGATION_ZONE_NAME),
        _req_entity(
            CONF_IRRIGATION_ACTUATOR,
            defaults,
            domain=binding_domains(CONF_IRRIGATION_ACTUATOR),
        ),
        select_field(
            CONF_SUBSTRATE_TYPE,
            _select_default(
                defaults.get(CONF_SUBSTRATE_TYPE),
                _SUBSTRATE_TYPE_OPTIONS,
                SubstrateType.STANDARD_SOIL.value,
            ),
            _SUBSTRATE_TYPE_OPTIONS,
            translation_key="substrate_type",
        ),
        select_field(
            CONF_IRRIGATION_MODE,
            _select_default(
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


def build_phase_recipe_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Schema for adding or editing a Custom Phase Recipe subentry."""
    temp_defaults = section_defaults(defaults, SECTION_RECIPE_TEMPERATURES)
    rh_vpd_defaults = section_defaults(defaults, SECTION_RECIPE_HUMIDITY_VPD)
    d = PHASE_RECIPE_NUMERIC_DEFAULTS
    return schema_from_fields(
        _text_field(CONF_RECIPE_NAME, defaults.get(CONF_RECIPE_NAME), ""),
        select_field(
            CONF_BASE_PHASE,
            _select_default(
                defaults.get(CONF_BASE_PHASE),
                _GROWTH_PHASE_OPTIONS,
                GrowthPhase.EARLY_FLOWER.value,
            ),
            _GROWTH_PHASE_OPTIONS,
            translation_key="growth_phase",
        ),
        number_field(
            CONF_PHOTOPERIOD_HOURS_ON,
            _clamped_float(
                defaults.get(CONF_PHOTOPERIOD_HOURS_ON),
                _DEFAULT_RECIPE_PHOTOPERIOD_HOURS,
                min_value=0.0,
                max_value=24.0,
            ),
            min_value=0.0,
            max_value=24.0,
            step=0.5,
            unit=UnitOfTime.HOURS,
        ),
        number_field(
            CONF_TARGET_LIGHT_INTENSITY_PCT,
            _clamped_float(
                defaults.get(CONF_TARGET_LIGHT_INTENSITY_PCT),
                _DEFAULT_RECIPE_LIGHT_INTENSITY_PCT,
                min_value=0.0,
                max_value=100.0,
            ),
            min_value=0.0,
            max_value=100.0,
            step=5.0,
            unit="%",
        ),
        section_entry(
            SECTION_RECIPE_TEMPERATURES,
            (
                number_field(
                    key,
                    _clamped_float(
                        temp_defaults.get(key),
                        d[key],
                        min_value=_RECIPE_TEMP_MIN_C,
                        max_value=_RECIPE_TEMP_MAX_C,
                    ),
                    min_value=_RECIPE_TEMP_MIN_C,
                    max_value=_RECIPE_TEMP_MAX_C,
                    step=0.5,
                    unit=UnitOfTemperature.CELSIUS,
                )
                for key in _RECIPE_TEMP_KEYS
            ),
            collapsed=False,
        ),
        section_entry(
            SECTION_RECIPE_HUMIDITY_VPD,
            (
                *(
                    number_field(
                        key,
                        _clamped_float(
                            rh_vpd_defaults.get(key),
                            d[key],
                            min_value=_RECIPE_RH_MIN_PCT,
                            max_value=_RECIPE_RH_MAX_PCT,
                        ),
                        min_value=_RECIPE_RH_MIN_PCT,
                        max_value=_RECIPE_RH_MAX_PCT,
                        step=1.0,
                        unit="%",
                    )
                    for key in _RECIPE_RH_KEYS
                ),
                *(
                    number_field(
                        key,
                        _clamped_float(
                            rh_vpd_defaults.get(key),
                            d[key],
                            min_value=_RECIPE_VPD_MIN_KPA,
                            max_value=_RECIPE_VPD_MAX_KPA,
                        ),
                        min_value=_RECIPE_VPD_MIN_KPA,
                        max_value=_RECIPE_VPD_MAX_KPA,
                        step=0.05,
                        unit="kPa",
                    )
                    for key in _RECIPE_VPD_KEYS
                ),
            ),
            collapsed=False,
        ),
    )


def build_curing_container_schema(defaults: Mapping[str, object]) -> vol.Schema:
    """Schema for adding or editing a BLE Curing Jar / Grove-Bag subentry."""
    return schema_from_fields(
        _text_field(
            CONF_CONTAINER_NAME,
            defaults.get(CONF_CONTAINER_NAME),
            DEFAULT_CURING_CONTAINER_NAME,
        ),
        _req_entity(
            CONF_CONTAINER_HUMIDITY_SENSOR,
            defaults,
            domain="sensor",
            device_class=SensorDeviceClass.HUMIDITY,
        ),
        opt_entity(
            CONF_CONTAINER_TEMP_SENSOR,
            defaults,
            domain="sensor",
            device_class=SensorDeviceClass.TEMPERATURE,
        ),
        number_field(
            CONF_BURP_ALERT_RH_PCT,
            _clamped_float(
                defaults.get(CONF_BURP_ALERT_RH_PCT),
                DEFAULT_CURING_JAR_BURP_RH_PCT,
                min_value=_CURING_BURP_RH_MIN_PCT,
                max_value=_CURING_BURP_RH_MAX_PCT,
            ),
            min_value=_CURING_BURP_RH_MIN_PCT,
            max_value=_CURING_BURP_RH_MAX_PCT,
            step=_CURING_BURP_RH_STEP_PCT,
            unit="%",
        ),
    )


def collect_bindable_control_entities(
    entry: ConfigEntry[Any],
    *,
    include_entity_id: str | None = None,
) -> list[str]:
    """Return ordered unique actuator control entity IDs configured on ``entry``."""
    controls: list[str] = []
    seen: set[str] = set()

    def _add(raw: object) -> None:
        if (eid := _opt_str(raw)) is not None and (key := eid.lower()) not in seen:
            seen.add(key)
            controls.append(eid)

    for binding in iter_stored_device_bindings(entry.data):
        _add(binding.control)
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            _add(sub.data.get(CONF_IRRIGATION_ACTUATOR))
    _add(include_entity_id)
    return controls


def _resolve_default_control(
    raw_control: object,
    control_ids: Sequence[str],
) -> str | None:
    """Return matching control entity ID from ``control_ids``, falling back to the first."""
    if not control_ids:
        return None
    if (cleaned := _opt_str(raw_control)) is not None:
        if cleaned in control_ids:
            return cleaned
        by_lower = {eid.lower(): eid for eid in control_ids}
        if (matched := by_lower.get(cleaned.lower())) is not None:
            return matched
    return control_ids[0]


def _collect_bindable_control_roles(entry: ConfigEntry[Any]) -> dict[str, ActuatorRole]:
    """Map lowercased bindable control entity IDs on ``entry`` to their primary role."""
    roles: dict[str, ActuatorRole] = {}
    for binding in iter_stored_device_bindings(entry.data):
        roles.setdefault(binding.control.strip().lower(), binding.role)
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            if (eid := _opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None:
                roles.setdefault(eid.lower(), ActuatorRole.IRRIGATION_VALVE)
    return roles


def build_device_binding_schema(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    defaults: Mapping[str, object],
    *,
    current_control: str | None = None,
) -> vol.Schema:
    """Schema for adding or editing a cross-device Device Wiring subentry."""
    control_ids = collect_bindable_control_entities(entry, include_entity_id=current_control)
    roles_by_control = _collect_bindable_control_roles(entry)
    lang = getattr(getattr(hass, "config", None), "language", None)
    options: list[selector.SelectOptionDict] = []
    for eid in control_ids:
        fname = friendly_entity_name(hass, eid)
        entity_label = eid if fname == eid else f"{fname} ({eid})"
        role = roles_by_control.get(eid.lower())
        if role is not None:
            role_label = t_or(lang, f"logbook.roles.{role.value}", role.value)
            label = f"{role_label} · {entity_label}"
        else:
            label = entity_label
        options.append(selector.SelectOptionDict(value=eid, label=label))

    default_control = _resolve_default_control(
        defaults.get(CONF_BINDING_CONTROL_ENTITY),
        control_ids,
    )
    control_marker = (
        vol.Required(CONF_BINDING_CONTROL_ENTITY, default=default_control)
        if default_control is not None
        else vol.Required(CONF_BINDING_CONTROL_ENTITY)
    )

    clean_name = _opt_str(defaults.get(CONF_BINDING_NAME))
    name_key = (
        vol.Optional(CONF_BINDING_NAME, description={"suggested_value": clean_name})
        if clean_name is not None
        else vol.Optional(CONF_BINDING_NAME)
    )

    return schema_from_fields(
        (
            control_marker,
            selector.SelectSelector(
                selector.SelectSelectorConfig(
                    options=options,
                    mode=selector.SelectSelectorMode.DROPDOWN,
                )
            ),
        ),
        (name_key, selector.TextSelector()),
        opt_entity(CONF_BINDING_MODE_SELECT, defaults, domain="select"),
        opt_entity(CONF_BINDING_POWER_SWITCH, defaults, domain="switch"),
        opt_entity(
            CONF_BINDING_POWER_SENSOR,
            defaults,
            domain="sensor",
            device_class=SensorDeviceClass.POWER,
        ),
    )
