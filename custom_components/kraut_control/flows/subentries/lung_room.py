"""Lung Room ConfigSubentryFlow, selector schemas, sibling sharing, and validators."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final

import probatio as vol
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import (
    ConfigSubentry,
    ConfigSubentryFlow,
    SubentryFlowResult,
)
from homeassistant.const import UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector, translation

from ...binding_uniqueness import (
    ActuatorSlot,
    collect_entry_actuator_slots,
    lung_room_actuator_slots,
    validate_actuator_uniqueness,
)
from ...bindings import binding_domains
from ...calibration import normalize_sensor_calibrations
from ...coercion import (
    clamp_float,
    clean_entity_id_list,
    opt_str,
    safe_bool,
    safe_enum,
    safe_float,
)
from ...const import (
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SHADING_COVERS,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_NAME,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DEFAULT_VENTILATION_RECOVERY_TYPE,
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    DOMAIN,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_QUIET_HOURS,
    SECTION_LUNG_ROOM_VENTILATION,
    SHARED_LUNG_ROOM_NEW,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from ...coordinator.config import update_entry_in_place
from ...engine.models import StandbyReleasePolicy, VentilationRecoveryType
from ...entity_state import supported_features
from ...lung_room_siblings import (
    iter_lung_room_siblings,
    lung_room_key,
    normalize_lung_room_name,
)
from ...settings_catalog import get_numeric_bounds, get_setting_spec
from ..selectors import (
    catalog_bool_field,
    catalog_number_field,
    finish_reconfigure,
    flatten_sections,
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
from .common import (
    EntryRef,
    FlowData,
    FlowMapping,
    clamped_int,
    has_any_entity,
    is_present,
    live_coordinator,
    normalize_time_value,
    prune_entry_calibrations_in_place,
    select_default,
    subentry_unique_id,
    text_field,
)

__all__ = [
    "LungRoomSubentryFlow",
    "build_lung_room_schema",
    "build_lung_room_standby_schema",
    "check_lung_room_uniqueness",
    "copy_shared_room_calibrations",
    "discover_shareable_lung_rooms",
    "has_conflicting_lung_room_name",
    "normalize_lung_room_commit_data",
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
_LUNG_ROOM_OPTIONAL_SINGLE_ENTITIES: Final[tuple[str, ...]] = (
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_CLIMATE,
)
_LUNG_ROOM_OPTIONAL_MULTI_ENTITIES: Final[tuple[str, ...]] = (
    CONF_ROOM_FIRE_DETECTORS,
    CONF_WINDOW_SENSORS,
    CONF_SHADING_COVERS,
)
_LUNG_ROOM_SECTIONS: Final[tuple[str, ...]] = (
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_QUIET_HOURS,
)
_LUNG_ROOM_BOOL_DEFAULTS: Final[tuple[tuple[str, bool], ...]] = (
    (CONF_VENTILATION_SUMMER_BYPASS, DEFAULT_VENTILATION_SUMMER_BYPASS),
    (CONF_ODOR_NEGATIVE_PRESSURE_ENABLED, DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED),
    (CONF_LUNG_ROOM_QUIET_HOURS_ENABLED, False),
    (CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES, False),
)
_LUNG_ROOM_TIME_DEFAULTS: Final[tuple[tuple[str, str], ...]] = (
    (CONF_LUNG_ROOM_QUIET_HOURS_START, DEFAULT_QUIET_HOURS_START),
    (CONF_LUNG_ROOM_QUIET_HOURS_END, DEFAULT_QUIET_HOURS_END),
)
_LUNG_ROOM_CATALOG_FLOAT_KEYS: Final[tuple[tuple[str, str], ...]] = (
    (CONF_MAX_ROOM_RH_PCT, "lung_room_max_rh"),
    (CONF_MIN_ROOM_TEMP_C, "lung_room_min_temp"),
    (CONF_MAX_ROOM_TEMP_C, "lung_room_max_temp"),
    (CONF_MIN_ROOM_VENTILATION_PCT, "lung_room_min_ventilation"),
    (CONF_MAX_ROOM_VENTILATION_PCT, "lung_room_max_ventilation"),
    (CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT, "lung_room_quiet_max_ventilation"),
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

_WINDOW_OPEN_DELAY_MIN_S: Final = 0
_WINDOW_OPEN_DELAY_MAX_S: Final = 300
_WINDOW_OPEN_DELAY_STEP_S: Final = 5
_STANDBY_FAN_PCT_MIN: Final = 0.0
_STANDBY_FAN_PCT_MAX: Final = 100.0
_STANDBY_FAN_PCT_STEP: Final = 5.0


def _bool_field(key: str, default: bool) -> tuple[vol.Required, selector.BooleanSelector]:
    """Build a required boolean selector field."""
    return vol.Required(key, default=default), selector.BooleanSelector()


def _time_field(
    key: str,
    raw: object,
    fallback: str,
) -> tuple[vol.Required, selector.TimeSelector]:
    """Build a required time selector field with normalized ``HH:MM:SS`` fallback."""
    return vol.Required(key, default=normalize_time_value(raw, fallback)), selector.TimeSelector()


def _clean_preset_options(raw: object) -> list[str]:
    """Return ordered unique non-empty preset strings from a state attribute."""
    if not isinstance(raw, (list, tuple)):
        return []
    return list(dict.fromkeys(opt for item in raw if (opt := opt_str(item)) is not None))


def _build_lung_room_ventilation_section(
    defaults: FlowMapping,
) -> tuple[vol.Optional, section]:
    """Build the collapsible Ventilation & Odor section for a Lung Room subentry."""
    vent_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_VENTILATION)
    vent_recovery = select_default(
        vent_defaults.get(CONF_VENTILATION_RECOVERY_TYPE),
        _VENTILATION_RECOVERY_OPTIONS,
        DEFAULT_VENTILATION_RECOVERY_TYPE,
    )
    vent_summer_bypass = safe_bool(
        vent_defaults.get(CONF_VENTILATION_SUMMER_BYPASS),
        DEFAULT_VENTILATION_SUMMER_BYPASS,
    )
    odor_neg_enabled = safe_bool(
        vent_defaults.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED),
        DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    )
    odor_neg_offset = clamp_float(
        safe_float(
            vent_defaults.get(CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT),
            DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        ),
        MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    )
    window_open_delay = clamped_int(
        vent_defaults.get(CONF_WINDOW_OPEN_DELAY_SECONDS),
        int(DEFAULT_WINDOW_OPEN_DELAY_SECONDS),
        min_value=_WINDOW_OPEN_DELAY_MIN_S,
        max_value=_WINDOW_OPEN_DELAY_MAX_S,
    )
    has_vent = (
        has_any_entity(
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
    defaults: FlowMapping,
) -> tuple[vol.Optional, section]:
    """Build the collapsible Room Appliances section for a Lung Room subentry."""
    appliances_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_APPLIANCES)
    has_appliances = has_any_entity(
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
    defaults: FlowMapping,
) -> tuple[vol.Optional, section]:
    """Build the collapsible Comfort & Standby Limits section for a Lung Room subentry."""
    limits_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_LIMITS)
    standby_policy = select_default(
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
    defaults: FlowMapping,
) -> tuple[vol.Optional, section]:
    """Build the collapsible Quiet Hours section for a Lung Room subentry."""
    room_quiet_defaults = section_defaults(defaults, SECTION_LUNG_ROOM_QUIET_HOURS)
    room_quiet_enabled = has_custom_catalog_values(
        room_quiet_defaults, _LUNG_ROOM_QUIET_TRIGGER_KEYS
    )
    pause_appliances = safe_bool(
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


def build_lung_room_schema(defaults: FlowMapping) -> vol.Schema:
    """Schema for configuring or editing a Lung Room subentry."""
    return schema_from_fields(
        text_field(CONF_ROOM_NAME, defaults.get(CONF_ROOM_NAME), DEFAULT_LUNG_ROOM_NAME),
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
    defaults: FlowMapping,
) -> vol.Schema:
    """Context-aware schema asking for standby preset or percentage based on entity capabilities."""
    vent_id = opt_str(defaults.get(CONF_ROOM_VENTILATION_ENTITY))
    preset_opts = _resolve_standby_preset_options(hass, vent_id)
    if preset_opts is not None:
        cur = opt_str(defaults.get(CONF_STANDBY_BASELINE_PRESET))
        fallback_opt = (
            DEFAULT_STANDBY_BASELINE_PRESET
            if DEFAULT_STANDBY_BASELINE_PRESET in preset_opts
            else preset_opts[0]
        )
        default_opt = cur if cur is not None and cur in preset_opts else fallback_opt
        return schema_from_fields(
            select_field(CONF_STANDBY_BASELINE_PRESET, default_opt, preset_opts, custom_value=True)
        )

    default_pct = clamp_float(
        safe_float(defaults.get(CONF_STANDBY_BASELINE_FAN_PCT), DEFAULT_STANDBY_BASELINE_FAN_PCT),
        _STANDBY_FAN_PCT_MIN,
        _STANDBY_FAN_PCT_MAX,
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


def copy_shared_room_calibrations(
    hass: HomeAssistant,
    target_entry: EntryRef,
    source_entry: EntryRef | None,
    room_data: FlowMapping,
) -> None:
    """Copy matching room-sensor calibrations from ``source_entry`` onto ``target_entry``."""
    if source_entry is None:
        return
    room_sensor_ids = {
        eid.lower()
        for key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS)
        for eid in clean_entity_id_list(room_data.get(key))
    }
    if not room_sensor_ids:
        return
    source_cals = normalize_sensor_calibrations(source_entry.options.get(CONF_SENSOR_CALIBRATIONS))
    copied = {eid: cal for eid, cal in source_cals.items() if eid.lower() in room_sensor_ids}
    if not copied:
        return
    raw_target_cals = target_entry.options.get(CONF_SENSOR_CALIBRATIONS)
    copied_lower = {eid.lower() for eid in copied}
    merged_cals: dict[object, object] = (
        {
            k: v
            for k, v in raw_target_cals.items()
            if not (isinstance(k, str) and k.strip().lower() in copied_lower)
        }
        if isinstance(raw_target_cals, Mapping)
        else {}
    )
    for eid, cal in copied.items():
        record: dict[str, object] = {"offset": cal.offset}
        if cal.calibrated_at is not None:
            record["calibrated_at"] = cal.calibrated_at
        merged_cals[eid] = record
    new_opts: dict[str, object] = {
        **target_entry.options,
        CONF_SENSOR_CALIBRATIONS: merged_cals,
    }
    update_entry_in_place(
        hass,
        target_entry,
        options=new_opts,
        coordinator=live_coordinator(target_entry),
    )


def discover_shareable_lung_rooms(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str,
) -> dict[str, tuple[str, ConfigSubentry]]:
    """Find Lung Room subentries configured on sibling growboxes for 1-click sharing."""
    found: dict[str, tuple[str, ConfigSubentry]] = {}
    for entry, subentry in iter_lung_room_siblings(hass, exclude_entry_id=exclude_entry_id):
        token = f"{entry.entry_id}:{subentry.subentry_id}"
        room_title = (
            opt_str(subentry.title)
            or opt_str(subentry.data.get(CONF_ROOM_NAME))
            or DEFAULT_LUNG_ROOM_NAME
        )
        entry_title = opt_str(entry.title) or entry.entry_id
        found[token] = (f"{room_title} ({entry_title})", subentry)
    return found


def _normalize_lung_room_numerics(cleaned: FlowData) -> None:
    """Clamp and sanitize present numeric Lung-Room fields in-place."""
    for opt_key, catalog_key in _LUNG_ROOM_CATALOG_FLOAT_KEYS:
        if opt_key in cleaned:
            min_val, max_val, _ = get_numeric_bounds(catalog_key)
            default_val = safe_float(get_setting_spec(catalog_key).default, min_val)
            cleaned[opt_key] = clamp_float(
                safe_float(cleaned[opt_key], default_val), min_val, max_val
            )
    if CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT in cleaned:
        cleaned[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT] = clamp_float(
            safe_float(
                cleaned[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT],
                DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            ),
            MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        )
    if CONF_WINDOW_OPEN_DELAY_SECONDS in cleaned:
        cleaned[CONF_WINDOW_OPEN_DELAY_SECONDS] = clamped_int(
            cleaned[CONF_WINDOW_OPEN_DELAY_SECONDS],
            int(DEFAULT_WINDOW_OPEN_DELAY_SECONDS),
            min_value=_WINDOW_OPEN_DELAY_MIN_S,
            max_value=_WINDOW_OPEN_DELAY_MAX_S,
        )


def normalize_lung_room_commit_data(data: FlowMapping, room_name: str) -> FlowData:
    """Sanitize validated Lung-Room fields (booleans, times, enums, finite clamped numerics)."""
    cleaned: FlowData = dict(data)
    cleaned[CONF_ROOM_NAME] = room_name
    for key, default_bool in _LUNG_ROOM_BOOL_DEFAULTS:
        if key in cleaned:
            cleaned[key] = safe_bool(cleaned[key], default_bool)
    for key, default_time in _LUNG_ROOM_TIME_DEFAULTS:
        if key in cleaned:
            cleaned[key] = normalize_time_value(cleaned[key], default_time)
    _normalize_lung_room_numerics(cleaned)
    if CONF_VENTILATION_RECOVERY_TYPE in cleaned:
        cleaned[CONF_VENTILATION_RECOVERY_TYPE] = safe_enum(
            VentilationRecoveryType,
            cleaned[CONF_VENTILATION_RECOVERY_TYPE],
            VentilationRecoveryType.NONE,
        ).value
    if CONF_STANDBY_RELEASE_POLICY in cleaned:
        cleaned[CONF_STANDBY_RELEASE_POLICY] = safe_enum(
            StandbyReleasePolicy,
            cleaned[CONF_STANDBY_RELEASE_POLICY],
            StandbyReleasePolicy.RELEASE_ONLY,
        ).value
    return cleaned


def _sync_shared_lung_room_siblings(
    hass: HomeAssistant,
    *,
    source_entry_id: str,
    old_room_key: str,
    room_name: str,
    data: FlowMapping,
) -> None:
    """Propagate Lung Room reconfigure changes to sibling growboxes sharing the same room."""
    new_uid = subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name)
    for other_entry, other_sub in iter_lung_room_siblings(
        hass, exclude_entry_id=source_entry_id, room_keys={old_room_key}
    ):
        prune_entry_calibrations_in_place(
            hass,
            other_entry,
            subentry_overrides={other_sub.subentry_id: data},
        )
        hass.config_entries.async_update_subentry(
            other_entry,
            other_sub,
            title=room_name,
            data=dict(data),
            unique_id=new_uid,
        )


def has_conflicting_lung_room_name(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str,
    room_name: str,
    ignore_room_key: str | None = None,
) -> bool:
    """Return True if another growbox owns a distinct Lung Room with the same normalized key."""
    new_key = normalize_lung_room_name(room_name)
    if new_key is None:
        return False
    for _, other_sub in iter_lung_room_siblings(hass, exclude_entry_id=exclude_entry_id):
        other_key = lung_room_key(other_sub)
        # Ignore sibling tents that already share the Lung Room being reconfigured.
        if ignore_room_key is not None and other_key == ignore_room_key:
            continue
        if other_key == new_key:
            return True
    return False


def _collect_lung_room_conflict_slots(
    hass: HomeAssistant,
    entry: EntryRef,
    *,
    ignore_room_key: str | None = None,
) -> list[ActuatorSlot]:
    """Collect actuator slots that cannot collide with a Lung Room on ``entry``."""
    existing = collect_entry_actuator_slots(entry, include_lung_room=False)
    for other_entry in hass.config_entries.async_entries(DOMAIN):
        if other_entry.entry_id == entry.entry_id:
            continue
        existing.extend(
            collect_entry_actuator_slots(
                other_entry,
                include_tent=False,
                include_lung_room=False,
                include_device_bindings=False,
            )
        )
    for _, other_sub in iter_lung_room_siblings(hass, exclude_entry_id=entry.entry_id):
        if ignore_room_key is not None and lung_room_key(other_sub) == ignore_room_key:
            continue
        existing.extend(
            lung_room_actuator_slots(
                other_sub.data,
                room_scope=f"lung_room:{other_sub.subentry_id}",
            )
        )
    return existing


def check_lung_room_uniqueness(
    hass: HomeAssistant,
    entry: EntryRef,
    data: FlowMapping,
    *,
    ignore_room_key: str | None = None,
    check_shared_siblings: bool = False,
) -> bool:
    """Return True when Lung-Room actuators in ``data`` do not collide with any active slot."""
    room_candidates = lung_room_actuator_slots(data)
    if not room_candidates:
        return True
    existing = _collect_lung_room_conflict_slots(
        hass,
        entry,
        ignore_room_key=ignore_room_key,
    )
    if validate_actuator_uniqueness(room_candidates, existing):
        return False
    if check_shared_siblings and ignore_room_key is not None:
        for other_entry, other_sub in iter_lung_room_siblings(
            hass,
            exclude_entry_id=entry.entry_id,
            room_keys={ignore_room_key},
        ):
            sibling_slots = collect_entry_actuator_slots(
                other_entry,
                exclude_subentry_id=other_sub.subentry_id,
            )
            if validate_actuator_uniqueness(room_candidates, sibling_slots):
                return False
    return True


def _validate_lung_room_limits(flat_input: FlowMapping) -> str | None:
    """Validate Lung-Room temperature, ventilation, and odor negative-pressure invariants."""
    min_temp = safe_float(flat_input.get(CONF_MIN_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MIN_TEMP_C)
    max_temp = safe_float(flat_input.get(CONF_MAX_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MAX_TEMP_C)
    if min_temp >= max_temp:
        return "invalid_range"
    min_vent = safe_float(
        flat_input.get(CONF_MIN_ROOM_VENTILATION_PCT), DEFAULT_MIN_ROOM_VENTILATION_PCT
    )
    max_vent = safe_float(
        flat_input.get(CONF_MAX_ROOM_VENTILATION_PCT), DEFAULT_MAX_ROOM_VENTILATION_PCT
    )
    if min_vent > max_vent:
        return "invalid_ventilation_range"
    # Negative pressure requires a dedicated extract fan distinct from the main ventilation.
    if safe_bool(flat_input.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED), False):
        vent_id = opt_str(flat_input.get(CONF_ROOM_VENTILATION_ENTITY))
        extract_id = opt_str(flat_input.get(CONF_ROOM_EXTRACT_FAN))
        if vent_id is None or extract_id is None or vent_id.lower() == extract_id.lower():
            return "extract_fan_required"
    return None


def _validate_lung_room_input(
    hass: HomeAssistant,
    entry: EntryRef,
    flat_input: FlowMapping,
    *,
    exclude_entry_id: str,
    ignore_room_key: str | None = None,
) -> tuple[str, dict[str, str]]:
    """Validate flattened Lung Room inputs and return ``(trimmed_name, errors)``."""
    errors: dict[str, str] = {}
    room_name = opt_str(flat_input.get(CONF_ROOM_NAME)) or ""
    if not room_name:
        errors[CONF_ROOM_NAME] = "invalid_name"
    elif has_conflicting_lung_room_name(
        hass,
        exclude_entry_id=exclude_entry_id,
        room_name=room_name,
        ignore_room_key=ignore_room_key,
    ):
        errors[CONF_ROOM_NAME] = "name_already_exists"

    if not clean_entity_id_list(flat_input.get(CONF_ROOM_TEMP_SENSORS)):
        errors[CONF_ROOM_TEMP_SENSORS] = "sensors_required"
    if not clean_entity_id_list(flat_input.get(CONF_ROOM_HUMIDITY_SENSORS)):
        errors[CONF_ROOM_HUMIDITY_SENSORS] = "sensors_required"

    if (limit_err := _validate_lung_room_limits(flat_input)) is not None:
        errors["base"] = limit_err
    elif not check_lung_room_uniqueness(
        hass,
        entry,
        flat_input,
        ignore_room_key=ignore_room_key,
        check_shared_siblings=ignore_room_key is not None,
    ):
        errors["base"] = "actuator_already_assigned"

    return room_name, errors


class LungRoomSubentryFlow(ConfigSubentryFlow):
    """Add (or 1-click share) a Lung Room module, or reconfigure an existing one."""

    def __init__(self) -> None:
        super().__init__()
        self._draft: FlowData = {}
        self._is_reconfigure = False

    async def _async_build_share_schema(
        self,
        shareable: Mapping[str, tuple[str, ConfigSubentry]],
        *,
        default_value: str,
    ) -> vol.Schema:
        """Build the 1-click shared Lung Room dropdown schema."""
        # Resolve only the sentinel option via translations; sibling tokens use dynamic labels.
        translations = await translation.async_get_translations(
            self.hass,
            self.hass.config.language,
            "selector",
            {DOMAIN},
        )
        new_room_label = translations.get(
            f"component.{DOMAIN}.selector.shared_lung_room.options.{SHARED_LUNG_ROOM_NEW}",
            "Configure a separate new Lung Room",
        )
        options = [
            selector.SelectOptionDict(value=token, label=label)
            for token, (label, _) in shareable.items()
        ]
        options.append(
            selector.SelectOptionDict(
                value=SHARED_LUNG_ROOM_NEW,
                label=new_room_label,
            )
        )
        return vol.Schema(
            {
                vol.Required(
                    CONF_SHARED_LUNG_ROOM_SOURCE,
                    default=default_value,
                ): selector.SelectSelector(
                    selector.SelectSelectorConfig(
                        options=options,
                        mode=selector.SelectSelectorMode.DROPDOWN,
                    )
                )
            }
        )

    def _try_adopt_shared_lung_room(
        self,
        entry: EntryRef,
        source_sub: ConfigSubentry,
        *,
        source_entry: EntryRef | None = None,
    ) -> SubentryFlowResult | None:
        """Create a shared Lung Room subentry when its actuators do not collide on ``entry``."""
        data: FlowData = dict(source_sub.data)
        room_name = (
            opt_str(data.get(CONF_ROOM_NAME)) or opt_str(source_sub.title) or DEFAULT_LUNG_ROOM_NAME
        )
        data[CONF_ROOM_NAME] = room_name
        if not check_lung_room_uniqueness(
            self.hass,
            entry,
            data,
            ignore_room_key=lung_room_key(source_sub),
        ):
            return None
        copy_shared_room_calibrations(self.hass, entry, source_entry, data)
        return self.async_create_entry(
            title=room_name,
            data=data,
            unique_id=subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name),
        )

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Offer 1-click room sharing when another tent already has a Lung Room, else details."""
        entry = self._get_entry()
        if any(sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM for sub in entry.subentries.values()):
            return self.async_abort(reason="already_configured")

        shareable = discover_shareable_lung_rooms(self.hass, exclude_entry_id=entry.entry_id)
        if not shareable:
            return await self.async_step_details()

        errors: dict[str, str] = {}
        default_choice = next(iter(shareable))
        if user_input is not None:
            choice = opt_str(user_input.get(CONF_SHARED_LUNG_ROOM_SOURCE))
            if choice is None or choice == SHARED_LUNG_ROOM_NEW or choice not in shareable:
                return await self.async_step_details()
            default_choice = choice
            _, source_sub = shareable[choice]
            source_entry_id, _, _ = choice.partition(":")
            source_entry = self.hass.config_entries.async_get_entry(source_entry_id)
            if (
                result := self._try_adopt_shared_lung_room(
                    entry,
                    source_sub,
                    source_entry=source_entry,
                )
            ) is not None:
                return result
            errors["base"] = "actuator_already_assigned"

        return self.async_show_form(
            step_id="user",
            data_schema=await self._async_build_share_schema(
                shareable,
                default_value=default_choice,
            ),
            errors=errors,
        )

    async def _async_handle_details_step(
        self,
        *,
        step_id: str,
        user_input: FlowMapping | None,
        subentry: ConfigSubentry | None,
    ) -> SubentryFlowResult:
        entry = self._get_entry()
        self._is_reconfigure = subentry is not None
        errors: dict[str, str] = {}
        form_defaults: FlowMapping = subentry.data if subentry is not None else self._draft
        if user_input is not None:
            flat_input = flatten_sections(user_input, _LUNG_ROOM_SECTIONS)
            raw_room_name = opt_str(flat_input.get(CONF_ROOM_NAME)) or ""
            base_data: FlowMapping = subentry.data if subentry is not None else {}
            candidate = self._merge_lung_room_input(base_data, flat_input, raw_room_name)
            old_room_key = lung_room_key(subentry) if subentry is not None else None
            room_name, errors = _validate_lung_room_input(
                self.hass,
                entry,
                candidate,
                exclude_entry_id=entry.entry_id,
                ignore_room_key=old_room_key,
            )
            form_defaults = candidate
            if not errors:
                normalized = normalize_lung_room_commit_data(candidate, room_name)
                self._draft = normalized
                if self._needs_standby_baseline_step(normalized):
                    return await self.async_step_standby_baseline()
                normalized.pop(CONF_STANDBY_BASELINE_PRESET, None)
                normalized.pop(CONF_STANDBY_BASELINE_FAN_PCT, None)
                return self._finish_lung_room_commit(room_name, normalized, subentry=subentry)

        return self.async_show_form(
            step_id=step_id,
            data_schema=build_lung_room_schema(form_defaults),
            errors=errors,
        )

    async def async_step_details(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Configure sensors, actuators, mold ceiling, and standby policy of a Lung Room."""
        return await self._async_handle_details_step(
            step_id="details", user_input=user_input, subentry=None
        )

    async def async_step_reconfigure(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Edit an existing Lung Room subentry."""
        return await self._async_handle_details_step(
            step_id="reconfigure",
            user_input=user_input,
            subentry=self._get_reconfigure_subentry(),
        )

    async def async_step_standby_baseline(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Ask for standby preset or fan percentage only when 'apply_baseline_preset' is chosen."""
        errors: dict[str, str] = {}
        if user_input is not None:
            merged: FlowData = dict(self._draft)
            if CONF_STANDBY_BASELINE_FAN_PCT in user_input:
                merged.pop(CONF_STANDBY_BASELINE_PRESET, None)
                merged[CONF_STANDBY_BASELINE_FAN_PCT] = clamp_float(
                    safe_float(
                        user_input[CONF_STANDBY_BASELINE_FAN_PCT],
                        DEFAULT_STANDBY_BASELINE_FAN_PCT,
                    ),
                    _STANDBY_FAN_PCT_MIN,
                    _STANDBY_FAN_PCT_MAX,
                )
            else:
                preset_val = opt_str(user_input.get(CONF_STANDBY_BASELINE_PRESET))
                if preset_val is None:
                    errors[CONF_STANDBY_BASELINE_PRESET] = "invalid_preset"
                else:
                    merged.pop(CONF_STANDBY_BASELINE_FAN_PCT, None)
                    merged[CONF_STANDBY_BASELINE_PRESET] = preset_val

            if not errors:
                subentry = self._get_reconfigure_subentry() if self._is_reconfigure else None
                room_name = opt_str(merged.get(CONF_ROOM_NAME)) or DEFAULT_LUNG_ROOM_NAME
                return self._finish_lung_room_commit(room_name, merged, subentry=subentry)

        return self.async_show_form(
            step_id="standby_baseline",
            data_schema=build_lung_room_standby_schema(self.hass, self._draft),
            errors=errors,
        )

    def _finish_lung_room_commit(
        self,
        room_name: str,
        data: FlowData,
        *,
        subentry: ConfigSubentry | None,
    ) -> SubentryFlowResult:
        uid = subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name)
        if subentry is not None:
            entry = self._get_entry()
            # Sync siblings before finishing so renames stay linked by old_room_key.
            _sync_shared_lung_room_siblings(
                self.hass,
                source_entry_id=entry.entry_id,
                old_room_key=lung_room_key(subentry),
                room_name=room_name,
                data=data,
            )
            prune_entry_calibrations_in_place(
                self.hass,
                entry,
                subentry_overrides={subentry.subentry_id: data},
            )
            return finish_reconfigure(
                self, entry, subentry, title=room_name, data=data, unique_id=uid
            )
        return self.async_create_entry(title=room_name, data=data, unique_id=uid)

    @staticmethod
    def _needs_standby_baseline_step(data: FlowMapping) -> bool:
        return (
            opt_str(data.get(CONF_STANDBY_RELEASE_POLICY))
            == StandbyReleasePolicy.APPLY_BASELINE_PRESET.value
            and opt_str(data.get(CONF_ROOM_VENTILATION_ENTITY)) is not None
        )

    @staticmethod
    def _merge_lung_room_input(
        existing: FlowMapping,
        flat_input: FlowMapping,
        room_name: str,
    ) -> FlowData:
        cleaned: FlowData = dict(existing)
        # Cleared optional selectors are omitted by HA; drop old values first.
        for key in (*_LUNG_ROOM_OPTIONAL_SINGLE_ENTITIES, *_LUNG_ROOM_OPTIONAL_MULTI_ENTITIES):
            cleaned.pop(key, None)
        for key, val in flat_input.items():
            if key in _LUNG_ROOM_OPTIONAL_SINGLE_ENTITIES:
                if (entity_id := opt_str(val)) is not None:
                    cleaned[key] = entity_id
            elif key in _LUNG_ROOM_OPTIONAL_MULTI_ENTITIES:
                if entity_ids := clean_entity_id_list(val):
                    cleaned[key] = entity_ids
            elif is_present(val):
                cleaned[key] = val
        cleaned[CONF_ROOM_NAME] = room_name
        cleaned[CONF_ROOM_TEMP_SENSORS] = clean_entity_id_list(
            flat_input.get(CONF_ROOM_TEMP_SENSORS)
        )
        cleaned[CONF_ROOM_HUMIDITY_SENSORS] = clean_entity_id_list(
            flat_input.get(CONF_ROOM_HUMIDITY_SENSORS)
        )
        return cleaned
