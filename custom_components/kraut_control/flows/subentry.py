"""Modular ConfigSubentryFlows for Lung Room, Irrigation, Phase Recipes, Curing, and Device Wiring."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Collection, Mapping
from typing import Any, Final, Literal

import probatio as vol
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigEntryState,
    ConfigSubentry,
    ConfigSubentryFlow,
    SubentryFlowResult,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import selector, translation

from ..binding_uniqueness import (
    ActuatorSlot,
    absorbable_circulation_fan_controls,
    collect_entry_actuator_slots,
    lung_room_actuator_slots,
    validate_actuator_uniqueness,
)
from ..bindings import iter_stored_device_bindings, serialize_device_binding
from ..calibration import (
    collect_calibratable_sensor_ids,
    normalize_sensor_calibrations,
    prune_sensor_calibrations,
)
from ..coercion import opt_float as _opt_float
from ..coercion import opt_str as _opt_str
from ..coercion import safe_enum as _safe_enum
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
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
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
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SHADING_COVERS,
    CONF_SHARED_LUNG_ROOM_SOURCE,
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
    DEFAULT_CURING_JAR_BURP_RH_PCT,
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
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    MAX_CUSTOM_VWC_PCT,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    MIN_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_SPAN_PCT,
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
    SHARED_LUNG_ROOM_NEW,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from ..coordinator.config import update_entry_in_place
from ..engine.models import (
    ActuatorRole,
    GrowthPhase,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
)
from ..identifiers import config_entry_unique_id, friendly_entity_name
from ..lung_room_siblings import (
    iter_lung_room_siblings,
    lung_room_key,
    normalize_lung_room_name,
)
from ..models import KrautControlRuntimeData
from ..settings_catalog import (
    SettingValidationError,
    get_numeric_bounds,
    get_setting_spec,
    normalize_time_str,
)
from .selectors import finish_reconfigure, flatten_sections
from .subentry_schemas import (
    IRRIGATION_SCHEDULE_DEFAULTS,
    PHASE_RECIPE_NUMERIC_DEFAULTS,
    build_curing_container_schema,
    build_device_binding_schema,
    build_irrigation_zone_schema,
    build_lung_room_schema,
    build_lung_room_standby_schema,
    build_phase_recipe_schema,
    collect_bindable_control_entities,
)

__all__ = [
    "CuringContainerSubentryFlow",
    "DeviceBindingSubentryFlow",
    "IrrigationZoneSubentryFlow",
    "LungRoomSubentryFlow",
    "PhaseRecipeSubentryFlow",
]

type FlowMapping = Mapping[str, object]
type FlowData = dict[str, object]
type EntryRef = ConfigEntry[Any]
type AuxSlotKind = Literal["mode_select", "power_switch"]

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
_WINDOW_OPEN_DELAY_MIN_S: Final = 0
_WINDOW_OPEN_DELAY_MAX_S: Final = 300
_STANDBY_FAN_PCT_MIN: Final = 0.0
_STANDBY_FAN_PCT_MAX: Final = 100.0

_IRRIGATION_ZONE_SECTIONS: Final[tuple[str, ...]] = (
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_CUSTOM_VWC,
    SECTION_IRRIGATION_SENSORS,
)
_IRRIGATION_SCHEDULE_BOUNDS: Final[tuple[tuple[str, int, int], ...]] = (
    (CONF_INTERVAL_HOURS, 1, 168),
    (CONF_PULSE_SECONDS, 1, 600),
    (CONF_MAX_PULSE_WATCHDOG_SECONDS, 5, 900),
    (CONF_DAILY_MAX_SECONDS, 5, 3600),
)
_IRRIGATION_OPTIONAL_ENTITY_KEYS: Final[tuple[str, ...]] = (
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)
_IRRIGATION_MODE_OPTIONS: Final[frozenset[str]] = frozenset(
    {IRRIGATION_MODE_INTERVAL, IRRIGATION_MODE_MOISTURE_AUTOPILOT}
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
    (CONF_DAY_TEMP_LOW_C, 10.0, 35.0),
    (CONF_DAY_TEMP_HIGH_C, 10.0, 35.0),
    (CONF_NIGHT_TEMP_LOW_C, 10.0, 35.0),
    (CONF_NIGHT_TEMP_HIGH_C, 10.0, 35.0),
    (CONF_TARGET_RH_LOW_PCT, 20.0, 85.0),
    (CONF_TARGET_RH_HIGH_PCT, 20.0, 85.0),
    (CONF_TARGET_VPD_LOW_KPA, 0.2, 2.5),
    (CONF_TARGET_VPD_HIGH_KPA, 0.2, 2.5),
)
_PHASE_RECIPE_OPTIONAL_FLOAT_BOUNDS: Final[tuple[tuple[str, float, float], ...]] = (
    (CONF_PHOTOPERIOD_HOURS_ON, 0.0, 24.0),
    (CONF_TARGET_LIGHT_INTENSITY_PCT, 0.0, 100.0),
)

_CURING_BURP_RH_MIN_PCT: Final = 55.0
_CURING_BURP_RH_MAX_PCT: Final = 75.0

_BINDING_OPTIONAL_KEYS: Final[tuple[str, ...]] = (
    CONF_BINDING_NAME,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
    CONF_BINDING_POWER_SENSOR,
)


def _safe_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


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
    return int(round(min(max(parsed, float(min_value)), float(max_value))))


def _normalize_time_value(raw: object, fallback: str) -> str:
    """Return normalized ``HH:MM:SS`` time string or normalized ``fallback``."""
    try:
        return normalize_time_str(raw)
    except SettingValidationError:
        return normalize_time_str(fallback)


def _is_present(raw: object) -> bool:
    """Return True when ``raw`` is neither ``None`` nor a blank string."""
    if raw is None:
        return False
    return not (isinstance(raw, str) and not raw.strip())


def _clean_entity_id_list(raw: object) -> list[str]:
    """Return ordered unique non-empty entity IDs extracted from a string, list, or tuple."""
    if isinstance(raw, str):
        cleaned = _opt_str(raw)
        return [cleaned] if cleaned is not None else []
    if not isinstance(raw, (list, tuple)):
        return []
    result: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if (cleaned := _opt_str(item)) is not None and (key := cleaned.lower()) not in seen:
            seen.add(key)
            result.append(cleaned)
    return result


def _live_coordinator(entry: EntryRef) -> Any | None:
    """Return active non-unloading coordinator for ``entry`` when loaded, else ``None``."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime: object = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
        return None
    return runtime.coordinator


def _prune_entry_calibrations_in_place(
    hass: HomeAssistant,
    entry: EntryRef,
    *,
    subentry_overrides: Mapping[str, FlowMapping] | None = None,
) -> None:
    """Prune orphaned ``CONF_SENSOR_CALIBRATIONS`` on ``entry`` without triggering extra reloads."""
    overrides = subentry_overrides or {}
    active_ids = collect_calibratable_sensor_ids(
        entry.data,
        entry.options,
        (
            (sub.subentry_type, overrides.get(sub.subentry_id, sub.data))
            for sub in entry.subentries.values()
        ),
    )
    pruned_opts = prune_sensor_calibrations(entry.options, active_ids)
    if pruned_opts is not None:
        update_entry_in_place(
            hass,
            entry,
            options=pruned_opts,
            coordinator=_live_coordinator(entry),
        )


def _copy_shared_room_calibrations(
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
        for eid in _clean_entity_id_list(room_data.get(key))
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
        coordinator=_live_coordinator(target_entry),
    )


def _discover_shareable_lung_rooms(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str,
) -> dict[str, tuple[str, ConfigSubentry]]:
    """Find Lung Room subentries configured on sibling growboxes for 1-click sharing."""
    found: dict[str, tuple[str, ConfigSubentry]] = {}
    for entry, subentry in iter_lung_room_siblings(hass, exclude_entry_id=exclude_entry_id):
        token = f"{entry.entry_id}:{subentry.subentry_id}"
        room_title = (
            _opt_str(subentry.title)
            or _opt_str(subentry.data.get(CONF_ROOM_NAME))
            or DEFAULT_LUNG_ROOM_NAME
        )
        entry_title = _opt_str(entry.title) or entry.entry_id
        found[token] = (f"{room_title} ({entry_title})", subentry)
    return found


def _normalize_lung_room_numerics(cleaned: FlowData) -> None:
    """Clamp and sanitize present numeric Lung-Room fields in-place."""
    for opt_key, catalog_key in _LUNG_ROOM_CATALOG_FLOAT_KEYS:
        if opt_key in cleaned:
            min_val, max_val, _ = get_numeric_bounds(catalog_key)
            default_val = _safe_float(get_setting_spec(catalog_key).default, min_val)
            cleaned[opt_key] = _clamped_float(
                cleaned[opt_key],
                default_val,
                min_value=min_val,
                max_value=max_val,
            )
    if CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT in cleaned:
        cleaned[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT] = _clamped_float(
            cleaned[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT],
            DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            min_value=MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            max_value=MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        )
    if CONF_WINDOW_OPEN_DELAY_SECONDS in cleaned:
        cleaned[CONF_WINDOW_OPEN_DELAY_SECONDS] = _clamped_int(
            cleaned[CONF_WINDOW_OPEN_DELAY_SECONDS],
            int(DEFAULT_WINDOW_OPEN_DELAY_SECONDS),
            min_value=_WINDOW_OPEN_DELAY_MIN_S,
            max_value=_WINDOW_OPEN_DELAY_MAX_S,
        )


def _normalize_lung_room_commit_data(data: FlowMapping, room_name: str) -> FlowData:
    """Sanitize validated Lung-Room fields (booleans, times, enums, finite clamped numerics)."""
    cleaned: FlowData = dict(data)
    cleaned[CONF_ROOM_NAME] = room_name
    for key, default_bool in _LUNG_ROOM_BOOL_DEFAULTS:
        if key in cleaned:
            cleaned[key] = _safe_bool(cleaned[key], default_bool)
    for key, default_time in _LUNG_ROOM_TIME_DEFAULTS:
        if key in cleaned:
            cleaned[key] = _normalize_time_value(cleaned[key], default_time)
    _normalize_lung_room_numerics(cleaned)
    if CONF_VENTILATION_RECOVERY_TYPE in cleaned:
        cleaned[CONF_VENTILATION_RECOVERY_TYPE] = _safe_enum(
            VentilationRecoveryType,
            cleaned[CONF_VENTILATION_RECOVERY_TYPE],
            VentilationRecoveryType.NONE,
        ).value
    if CONF_STANDBY_RELEASE_POLICY in cleaned:
        cleaned[CONF_STANDBY_RELEASE_POLICY] = _safe_enum(
            StandbyReleasePolicy,
            cleaned[CONF_STANDBY_RELEASE_POLICY],
            StandbyReleasePolicy.RELEASE_ONLY,
        ).value
    return cleaned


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
            _opt_str(data.get(CONF_ROOM_NAME))
            or _opt_str(source_sub.title)
            or DEFAULT_LUNG_ROOM_NAME
        )
        data[CONF_ROOM_NAME] = room_name
        if not _check_lung_room_uniqueness(
            self.hass,
            entry,
            data,
            ignore_room_key=lung_room_key(source_sub),
        ):
            return None
        _copy_shared_room_calibrations(self.hass, entry, source_entry, data)
        return self.async_create_entry(
            title=room_name,
            data=data,
            unique_id=_subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name),
        )

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Offer 1-click room sharing when another tent already has a Lung Room, else details."""
        entry = self._get_entry()
        if any(sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM for sub in entry.subentries.values()):
            return self.async_abort(reason="already_configured")

        shareable = _discover_shareable_lung_rooms(self.hass, exclude_entry_id=entry.entry_id)
        if not shareable:
            return await self.async_step_details()

        errors: dict[str, str] = {}
        default_choice = next(iter(shareable))
        if user_input is not None:
            choice = _opt_str(user_input.get(CONF_SHARED_LUNG_ROOM_SOURCE))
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
            raw_room_name = _opt_str(flat_input.get(CONF_ROOM_NAME)) or ""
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
                normalized = _normalize_lung_room_commit_data(candidate, room_name)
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
                merged[CONF_STANDBY_BASELINE_FAN_PCT] = _clamped_float(
                    user_input[CONF_STANDBY_BASELINE_FAN_PCT],
                    DEFAULT_STANDBY_BASELINE_FAN_PCT,
                    min_value=_STANDBY_FAN_PCT_MIN,
                    max_value=_STANDBY_FAN_PCT_MAX,
                )
            else:
                preset_val = _opt_str(user_input.get(CONF_STANDBY_BASELINE_PRESET))
                if preset_val is None:
                    errors[CONF_STANDBY_BASELINE_PRESET] = "invalid_preset"
                else:
                    merged.pop(CONF_STANDBY_BASELINE_FAN_PCT, None)
                    merged[CONF_STANDBY_BASELINE_PRESET] = preset_val

            if not errors:
                subentry = self._get_reconfigure_subentry() if self._is_reconfigure else None
                room_name = _opt_str(merged.get(CONF_ROOM_NAME)) or DEFAULT_LUNG_ROOM_NAME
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
        uid = _subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name)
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
            _prune_entry_calibrations_in_place(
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
            _opt_str(data.get(CONF_STANDBY_RELEASE_POLICY))
            == StandbyReleasePolicy.APPLY_BASELINE_PRESET.value
            and _opt_str(data.get(CONF_ROOM_VENTILATION_ENTITY)) is not None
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
                if (entity_id := _opt_str(val)) is not None:
                    cleaned[key] = entity_id
            elif key in _LUNG_ROOM_OPTIONAL_MULTI_ENTITIES:
                if entity_ids := _clean_entity_id_list(val):
                    cleaned[key] = entity_ids
            elif _is_present(val):
                cleaned[key] = val
        cleaned[CONF_ROOM_NAME] = room_name
        cleaned[CONF_ROOM_TEMP_SENSORS] = _clean_entity_id_list(
            flat_input.get(CONF_ROOM_TEMP_SENSORS)
        )
        cleaned[CONF_ROOM_HUMIDITY_SENSORS] = _clean_entity_id_list(
            flat_input.get(CONF_ROOM_HUMIDITY_SENSORS)
        )
        return cleaned


class _SingleStepSubentryFlow(ConfigSubentryFlow, ABC):
    """Shared ``user`` / ``reconfigure`` scaffold for single-step ConfigSubentryFlows."""

    subentry_type: str
    name_key: str
    default_name_prefix: str | None = None
    strip_empty_values: bool = True
    check_unique_name: bool = True

    def _pre_step_abort(self, entry: EntryRef, subentry: ConfigSubentry | None) -> str | None:
        del entry, subentry
        return None

    def _merge_input(
        self,
        existing: FlowMapping,
        user_input: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> FlowData:
        del existing, entry, subentry
        return dict(user_input)

    @abstractmethod
    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]: ...

    @abstractmethod
    def _build_schema(
        self,
        defaults: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> vol.Schema: ...

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        name = _opt_str(flat_input.get(self.name_key)) or ""
        cleaned: FlowData = (
            {k: v for k, v in flat_input.items() if _is_present(v)}
            if self.strip_empty_values
            else dict(flat_input)
        )
        cleaned[self.name_key] = name
        return name, cleaned, _subentry_unique_id(self.subentry_type, name)

    def _validate_submission(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        errors = self._validate_with_context(
            entry, flat_input, exclude_subentry_id=exclude_subentry_id
        )
        if not errors and self.check_unique_name:
            name = _opt_str(flat_input.get(self.name_key)) or ""
            if _has_duplicate_subentry_name(
                entry,
                self.subentry_type,
                name,
                exclude_subentry_id=exclude_subentry_id,
            ):
                errors[self.name_key] = "name_already_exists"
        return errors

    def _resolve_form_defaults(
        self,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
        flat_input: FlowMapping | None,
    ) -> FlowMapping:
        if flat_input is not None:
            return flat_input
        if subentry is not None:
            return subentry.data
        if self.default_name_prefix is not None:
            return {
                self.name_key: _next_default_subentry_name(
                    entry, self.subentry_type, self.default_name_prefix
                )
            }
        return {}

    def _before_commit(
        self,
        entry: EntryRef,
        cleaned: FlowData,
        *,
        subentry: ConfigSubentry | None,
    ) -> None:
        """Optional hook invoked after validation and before creating or updating the subentry."""
        del entry, cleaned, subentry

    async def _async_handle_step(
        self,
        *,
        step_id: str,
        user_input: FlowMapping | None,
        subentry: ConfigSubentry | None,
    ) -> SubentryFlowResult:
        entry = self._get_entry()
        if (abort_reason := self._pre_step_abort(entry, subentry)) is not None:
            return self.async_abort(reason=abort_reason)

        flat_input: FlowData | None = None
        errors: dict[str, str] = {}
        if user_input is not None:
            existing: FlowMapping = subentry.data if subentry is not None else {}
            flat_input = self._merge_input(existing, user_input, entry=entry, subentry=subentry)
            exclude_id = subentry.subentry_id if subentry is not None else None
            errors = self._validate_submission(entry, flat_input, exclude_subentry_id=exclude_id)
            if not errors:
                title, cleaned, uid = self._finalize_submission(flat_input)
                self._before_commit(entry, cleaned, subentry=subentry)
                if subentry is not None:
                    return finish_reconfigure(
                        self,
                        entry,
                        subentry,
                        title=title,
                        data=cleaned,
                        unique_id=uid,
                    )
                return self.async_create_entry(title=title, data=cleaned, unique_id=uid)

        defaults = self._resolve_form_defaults(entry, subentry, flat_input)
        return self.async_show_form(
            step_id=step_id,
            data_schema=self._build_schema(defaults, entry=entry, subentry=subentry),
            errors=errors,
        )

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Create a new subentry."""
        return await self._async_handle_step(step_id="user", user_input=user_input, subentry=None)

    async def async_step_reconfigure(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Edit an existing subentry."""
        return await self._async_handle_step(
            step_id="reconfigure",
            user_input=user_input,
            subentry=self._get_reconfigure_subentry(),
        )


def _normalize_irrigation_numerics(cleaned: FlowData) -> None:
    """Coerce and clamp irrigation schedule ints and optional custom VWC floats."""
    schedule: dict[str, int] = {
        key: _clamped_int(
            cleaned.get(key),
            IRRIGATION_SCHEDULE_DEFAULTS[key],
            min_value=min_val,
            max_value=max_val,
        )
        for key, min_val, max_val in _IRRIGATION_SCHEDULE_BOUNDS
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
        if (val := _opt_float(cleaned.get(vwc_key))) is not None:
            cleaned[vwc_key] = val + 0.0
        else:
            cleaned.pop(vwc_key, None)


class IrrigationZoneSubentryFlow(_SingleStepSubentryFlow):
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
        return _merge_irrigation_zone_input(existing, user_input)

    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        errors = _validate_irrigation_zone(flat_input)
        actuator_id = _opt_str(flat_input.get(CONF_IRRIGATION_ACTUATOR))
        if (
            CONF_IRRIGATION_ACTUATOR not in errors
            and actuator_id is not None
            and _has_duplicate_irrigation_actuator(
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
        cleaned[CONF_IRRIGATION_ACTUATOR] = _opt_str(flat_input.get(CONF_IRRIGATION_ACTUATOR)) or ""
        if CONF_SUBSTRATE_TYPE in cleaned:
            cleaned[CONF_SUBSTRATE_TYPE] = _safe_enum(
                SubstrateType,
                cleaned[CONF_SUBSTRATE_TYPE],
                SubstrateType.STANDARD_SOIL,
            ).value
        if CONF_IRRIGATION_MODE in cleaned:
            mode = _opt_str(cleaned[CONF_IRRIGATION_MODE])
            cleaned[CONF_IRRIGATION_MODE] = (
                mode if mode in _IRRIGATION_MODE_OPTIONS else IRRIGATION_MODE_INTERVAL
            )
        for key in _IRRIGATION_OPTIONAL_ENTITY_KEYS:
            if (eid := _opt_str(cleaned.get(key))) is not None:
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


class PhaseRecipeSubentryFlow(_SingleStepSubentryFlow):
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
        return _merge_phase_recipe_input(existing, user_input)

    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        del entry, exclude_subentry_id
        return _validate_phase_recipe(flat_input)

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        name, cleaned, uid = super()._finalize_submission(flat_input)
        cleaned[CONF_BASE_PHASE] = _safe_enum(
            GrowthPhase,
            cleaned.get(CONF_BASE_PHASE),
            GrowthPhase.EARLY_FLOWER,
        ).value
        for key, min_val, max_val in _PHASE_RECIPE_OPTIONAL_FLOAT_BOUNDS:
            if (val := _opt_float(cleaned.get(key))) is not None:
                cleaned[key] = _clamped_float(val, val, min_value=min_val, max_value=max_val)
            else:
                cleaned.pop(key, None)
        for key, min_val, max_val in _PHASE_RECIPE_FLOAT_BOUNDS:
            cleaned[key] = _clamped_float(
                cleaned.get(key),
                PHASE_RECIPE_NUMERIC_DEFAULTS[key],
                min_value=min_val,
                max_value=max_val,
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


class CuringContainerSubentryFlow(_SingleStepSubentryFlow):
    """Add or edit a BLE curing jar / Grove-Bag hygrometer monitor."""

    subentry_type = SUBENTRY_TYPE_CURING_CONTAINER
    name_key = CONF_CONTAINER_NAME
    default_name_prefix = "Jar"

    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        del entry, exclude_subentry_id
        errors: dict[str, str] = {}
        if _opt_str(flat_input.get(CONF_CONTAINER_NAME)) is None:
            errors[CONF_CONTAINER_NAME] = "invalid_name"
        if _opt_str(flat_input.get(CONF_CONTAINER_HUMIDITY_SENSOR)) is None:
            errors[CONF_CONTAINER_HUMIDITY_SENSOR] = "sensor_required"
        return errors

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        name, cleaned, uid = super()._finalize_submission(flat_input)
        cleaned[CONF_CONTAINER_HUMIDITY_SENSOR] = (
            _opt_str(flat_input.get(CONF_CONTAINER_HUMIDITY_SENSOR)) or ""
        )
        if (temp_eid := _opt_str(flat_input.get(CONF_CONTAINER_TEMP_SENSOR))) is not None:
            cleaned[CONF_CONTAINER_TEMP_SENSOR] = temp_eid
        else:
            cleaned.pop(CONF_CONTAINER_TEMP_SENSOR, None)
        cleaned[CONF_BURP_ALERT_RH_PCT] = _clamped_float(
            flat_input.get(CONF_BURP_ALERT_RH_PCT),
            DEFAULT_CURING_JAR_BURP_RH_PCT,
            min_value=_CURING_BURP_RH_MIN_PCT,
            max_value=_CURING_BURP_RH_MAX_PCT,
        )
        return name, cleaned, uid

    def _before_commit(
        self,
        entry: EntryRef,
        cleaned: FlowData,
        *,
        subentry: ConfigSubentry | None,
    ) -> None:
        if subentry is None:
            return
        _prune_entry_calibrations_in_place(
            self.hass,
            entry,
            subentry_overrides={subentry.subentry_id: cleaned},
        )

    def _build_schema(
        self,
        defaults: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> vol.Schema:
        del entry, subentry
        return build_curing_container_schema(defaults)


class DeviceBindingSubentryFlow(_SingleStepSubentryFlow):
    """Link cross-device mode select, power switch, or power sensor to one physical actuator."""

    subentry_type = SUBENTRY_TYPE_DEVICE_BINDING
    name_key = CONF_BINDING_CONTROL_ENTITY
    check_unique_name = False

    @staticmethod
    def _current_control(subentry: ConfigSubentry | None) -> str | None:
        if subentry is None:
            return None
        return _opt_str(subentry.data.get(CONF_BINDING_CONTROL_ENTITY))

    def _pre_step_abort(self, entry: EntryRef, subentry: ConfigSubentry | None) -> str | None:
        bindable = collect_bindable_control_entities(
            entry, include_entity_id=self._current_control(subentry)
        )
        return None if bindable else "no_actuators_configured"

    def _merge_input(
        self,
        existing: FlowMapping,
        user_input: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> FlowData:
        del existing
        merged = dict(user_input)
        if (raw_control := _opt_str(user_input.get(CONF_BINDING_CONTROL_ENTITY))) is not None:
            bindable = collect_bindable_control_entities(
                entry, include_entity_id=self._current_control(subentry)
            )
            by_lower = {eid.lower(): eid for eid in bindable}
            if (canonical := by_lower.get(raw_control.lower())) is not None:
                merged[CONF_BINDING_CONTROL_ENTITY] = canonical
        return merged

    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        subentry = (
            entry.subentries.get(exclude_subentry_id) if exclude_subentry_id is not None else None
        )
        bindable = collect_bindable_control_entities(
            entry, include_entity_id=self._current_control(subentry)
        )
        return _validate_device_binding(
            entry,
            hass=self.hass,
            control=_opt_str(flat_input.get(CONF_BINDING_CONTROL_ENTITY)) or "",
            binding_name=_opt_str(flat_input.get(CONF_BINDING_NAME)) or "",
            mode_select=_opt_str(flat_input.get(CONF_BINDING_MODE_SELECT)) or "",
            power_switch=_opt_str(flat_input.get(CONF_BINDING_POWER_SWITCH)) or "",
            power_sensor=_opt_str(flat_input.get(CONF_BINDING_POWER_SENSOR)) or "",
            exclude_subentry_id=exclude_subentry_id,
            allowed_controls=bindable,
        )

    def _before_commit(
        self,
        entry: EntryRef,
        cleaned: FlowData,
        *,
        subentry: ConfigSubentry | None,
    ) -> None:
        """Fold promoted standalone circulation-fan entities out of ``entry.data`` on commit."""
        control = _opt_str(cleaned.get(CONF_BINDING_CONTROL_ENTITY))
        promoted_aux = {
            eid.lower()
            for key in (CONF_BINDING_MODE_SELECT, CONF_BINDING_POWER_SWITCH)
            if (eid := _opt_str(cleaned.get(key))) is not None
        }
        if control is None or not promoted_aux:
            return
        exclude_id = subentry.subentry_id if subentry is not None else None
        absorbable = absorbable_circulation_fan_controls(
            entry,
            owner_control=control,
            exclude_subentry_id=exclude_id,
        )
        to_prune = promoted_aux & absorbable
        if not to_prune:
            return
        updated_bindings = [
            serialize_device_binding(binding)
            for binding in iter_stored_device_bindings(entry.data)
            if not (
                binding.role is ActuatorRole.CIRCULATION_FAN
                and binding.control.strip().lower() in to_prune
            )
        ]
        self.hass.config_entries.async_update_entry(
            entry,
            data={**entry.data, CONF_DEVICE_BINDINGS: updated_bindings},
        )

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        control = _opt_str(flat_input.get(CONF_BINDING_CONTROL_ENTITY)) or ""
        binding_name = _opt_str(flat_input.get(CONF_BINDING_NAME))
        cleaned: FlowData = {CONF_BINDING_CONTROL_ENTITY: control}
        for key in _BINDING_OPTIONAL_KEYS:
            if (val := _opt_str(flat_input.get(key))) is not None:
                cleaned[key] = val
        title = binding_name or friendly_entity_name(self.hass, control)
        return title, cleaned, _subentry_unique_id(self.subentry_type, control)

    def _build_schema(
        self,
        defaults: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> vol.Schema:
        return build_device_binding_schema(
            self.hass,
            entry,
            defaults,
            current_control=self._current_control(subentry),
        )


def _validate_device_binding_aux_uniqueness(
    hass: HomeAssistant | None,
    entry: EntryRef,
    *,
    control: str,
    mode_select: str,
    power_switch: str,
    exclude_subentry_id: str | None,
    existing_errors: Mapping[str, str],
) -> dict[str, str]:
    norm_control = control.strip().lower()
    slot_specs: tuple[tuple[str, str, AuxSlotKind], ...] = (
        (CONF_BINDING_MODE_SELECT, mode_select, "mode_select"),
        (CONF_BINDING_POWER_SWITCH, power_switch, "power_switch"),
    )
    aux_candidates = [
        ActuatorSlot(
            field_key=field_key,
            entity_id=entity_id.lower(),
            owner_control=norm_control,
            slot_kind=slot_kind,
        )
        for field_key, raw_entity, slot_kind in slot_specs
        if field_key not in existing_errors and (entity_id := _opt_str(raw_entity)) is not None
    ]
    if not aux_candidates:
        return {}
    absorbable = absorbable_circulation_fan_controls(
        entry,
        owner_control=norm_control,
        exclude_subentry_id=exclude_subentry_id,
    )
    existing = collect_entry_actuator_slots(entry, exclude_subentry_id=exclude_subentry_id)
    if absorbable:
        existing = [
            slot
            for slot in existing
            if not (
                slot.field_key == ActuatorRole.CIRCULATION_FAN.value
                and slot.slot_kind == "control"
                and slot.entity_id in absorbable
            )
        ]
    if hass is not None:
        for other_entry in hass.config_entries.async_entries(DOMAIN):
            if other_entry.entry_id != entry.entry_id:
                existing.extend(
                    collect_entry_actuator_slots(
                        other_entry,
                        include_tent=False,
                        include_lung_room=False,
                        include_device_bindings=False,
                    )
                )
    return validate_actuator_uniqueness(aux_candidates, existing)


def _has_existing_device_binding(
    entry: EntryRef,
    norm_control: str,
    *,
    exclude_subentry_id: str | None,
) -> bool:
    """Return True if another device_binding subentry on ``entry`` already binds ``norm_control``."""
    for sub in entry.subentries.values():
        if sub.subentry_type != SUBENTRY_TYPE_DEVICE_BINDING:
            continue
        if exclude_subentry_id is not None and sub.subentry_id == exclude_subentry_id:
            continue
        existing = _opt_str(sub.data.get(CONF_BINDING_CONTROL_ENTITY))
        if existing is not None and existing.lower() == norm_control:
            return True
    return False


def _validate_device_binding_slots(
    *,
    norm_control: str,
    binding_name: str | None = None,
    norm_mode: str | None,
    norm_switch: str | None,
    norm_sensor: str | None,
) -> dict[str, str]:
    """Validate wiring slot presence, self-binding, and switch-on-switch constraints."""
    errors: dict[str, str] = {}
    if not (_opt_str(binding_name) or norm_mode or norm_switch or norm_sensor):
        errors["base"] = "wiring_slot_required"
    if norm_mode is not None and norm_mode == norm_control:
        errors[CONF_BINDING_MODE_SELECT] = "self_binding_not_allowed"
    if norm_switch is not None and norm_switch == norm_control:
        errors[CONF_BINDING_POWER_SWITCH] = "self_binding_not_allowed"
    elif norm_switch is not None and norm_control.startswith("switch."):
        errors[CONF_BINDING_POWER_SWITCH] = "power_switch_on_switch_control"
    if norm_sensor is not None and norm_sensor == norm_control:
        errors[CONF_BINDING_POWER_SENSOR] = "self_binding_not_allowed"
    return errors


def _validate_device_binding(
    entry: EntryRef,
    *,
    hass: HomeAssistant | None = None,
    control: str,
    binding_name: str = "",
    mode_select: str,
    power_switch: str,
    power_sensor: str,
    exclude_subentry_id: str | None = None,
    allowed_controls: Collection[str] | None = None,
) -> dict[str, str]:
    errors: dict[str, str] = {}
    clean_control = _opt_str(control)
    if clean_control is None:
        errors[CONF_BINDING_CONTROL_ENTITY] = "control_required"
        return errors

    norm_control = clean_control.lower()
    if allowed_controls is not None and norm_control not in {
        cleaned.lower() for item in allowed_controls if (cleaned := _opt_str(item)) is not None
    }:
        errors[CONF_BINDING_CONTROL_ENTITY] = "control_required"
        return errors

    if _has_existing_device_binding(
        entry,
        norm_control,
        exclude_subentry_id=exclude_subentry_id,
    ):
        errors[CONF_BINDING_CONTROL_ENTITY] = "control_already_bound"

    clean_name = _opt_str(binding_name)
    clean_mode = _opt_str(mode_select)
    clean_switch = _opt_str(power_switch)
    clean_sensor = _opt_str(power_sensor)
    errors.update(
        _validate_device_binding_slots(
            norm_control=norm_control,
            binding_name=clean_name,
            norm_mode=clean_mode.lower() if clean_mode is not None else None,
            norm_switch=clean_switch.lower() if clean_switch is not None else None,
            norm_sensor=clean_sensor.lower() if clean_sensor is not None else None,
        )
    )
    errors.update(
        _validate_device_binding_aux_uniqueness(
            hass,
            entry,
            control=norm_control,
            mode_select=clean_mode or "",
            power_switch=clean_switch or "",
            exclude_subentry_id=exclude_subentry_id,
            existing_errors=errors,
        )
    )
    return errors


def _subentry_unique_id(subentry_type: str, name: str) -> str:
    """Return a type-scoped unique_id preventing collisions across different subentry types."""
    return f"{subentry_type}:{config_entry_unique_id(name)}"


def _has_duplicate_subentry_name(
    entry: EntryRef,
    subentry_type: str,
    name: str,
    *,
    exclude_subentry_id: str | None = None,
) -> bool:
    """Return True if another subentry on ``entry`` already claims the same unique_id."""
    typed_uid = _subentry_unique_id(subentry_type, name)
    for sub in entry.subentries.values():
        if exclude_subentry_id is not None and sub.subentry_id == exclude_subentry_id:
            continue
        if sub.unique_id == typed_uid:
            return True
    return False


def _next_default_subentry_name(
    entry: EntryRef,
    subentry_type: str,
    prefix: str,
) -> str:
    """Suggest the first unused numbered name such as ``Zone 1``, ``Zone 2``, ..."""
    idx = 1
    while _has_duplicate_subentry_name(entry, subentry_type, f"{prefix} {idx}"):
        idx += 1
    return f"{prefix} {idx}"


def _sync_shared_lung_room_siblings(
    hass: HomeAssistant,
    *,
    source_entry_id: str,
    old_room_key: str,
    room_name: str,
    data: FlowMapping,
) -> None:
    """Propagate Lung Room reconfigure changes to sibling growboxes sharing the same room."""
    new_uid = _subentry_unique_id(SUBENTRY_TYPE_LUNG_ROOM, room_name)
    for other_entry, other_sub in iter_lung_room_siblings(
        hass, exclude_entry_id=source_entry_id, room_keys={old_room_key}
    ):
        _prune_entry_calibrations_in_place(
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


def _has_conflicting_lung_room_name(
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


def _check_lung_room_uniqueness(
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
    min_temp = _safe_float(flat_input.get(CONF_MIN_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MIN_TEMP_C)
    max_temp = _safe_float(flat_input.get(CONF_MAX_ROOM_TEMP_C), DEFAULT_LUNG_ROOM_MAX_TEMP_C)
    if min_temp >= max_temp:
        return "invalid_range"
    min_vent = _safe_float(
        flat_input.get(CONF_MIN_ROOM_VENTILATION_PCT), DEFAULT_MIN_ROOM_VENTILATION_PCT
    )
    max_vent = _safe_float(
        flat_input.get(CONF_MAX_ROOM_VENTILATION_PCT), DEFAULT_MAX_ROOM_VENTILATION_PCT
    )
    if min_vent > max_vent:
        return "invalid_ventilation_range"
    # Negative pressure requires a dedicated extract fan distinct from the main ventilation.
    if _safe_bool(flat_input.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED), False):
        vent_id = _opt_str(flat_input.get(CONF_ROOM_VENTILATION_ENTITY))
        extract_id = _opt_str(flat_input.get(CONF_ROOM_EXTRACT_FAN))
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
    room_name = _opt_str(flat_input.get(CONF_ROOM_NAME)) or ""
    if not room_name:
        errors[CONF_ROOM_NAME] = "invalid_name"
    elif _has_conflicting_lung_room_name(
        hass,
        exclude_entry_id=exclude_entry_id,
        room_name=room_name,
        ignore_room_key=ignore_room_key,
    ):
        errors[CONF_ROOM_NAME] = "name_already_exists"

    if not _clean_entity_id_list(flat_input.get(CONF_ROOM_TEMP_SENSORS)):
        errors[CONF_ROOM_TEMP_SENSORS] = "sensors_required"
    if not _clean_entity_id_list(flat_input.get(CONF_ROOM_HUMIDITY_SENSORS)):
        errors[CONF_ROOM_HUMIDITY_SENSORS] = "sensors_required"

    if (limit_err := _validate_lung_room_limits(flat_input)) is not None:
        errors["base"] = limit_err
    elif not _check_lung_room_uniqueness(
        hass,
        entry,
        flat_input,
        ignore_room_key=ignore_room_key,
        check_shared_siblings=ignore_room_key is not None,
    ):
        errors["base"] = "actuator_already_assigned"

    return room_name, errors


def _merge_irrigation_zone_input(existing: FlowMapping, user_input: FlowMapping) -> FlowData:
    """Flatten irrigation zone sections while preserving schedule defaults when omitted."""
    flat = flatten_sections(user_input, _IRRIGATION_ZONE_SECTIONS)
    # HA omits untouched collapsed sections; seed from existing values before applying flat.
    merged: FlowData = {
        key: _safe_int(existing.get(key), default)
        for key, default in IRRIGATION_SCHEDULE_DEFAULTS.items()
    }
    for key, val in flat.items():
        if key in IRRIGATION_SCHEDULE_DEFAULTS and not _is_present(val):
            continue
        merged[key] = val
    return merged


def _merge_phase_recipe_input(existing: FlowMapping, user_input: FlowMapping) -> FlowData:
    """Flatten phase recipe sections while preserving target defaults when omitted."""
    flat = flatten_sections(user_input, _PHASE_RECIPE_SECTIONS)
    # HA omits untouched collapsed sections; seed from existing values before applying flat.
    merged: FlowData = {
        key: _safe_float(existing.get(key), default)
        for key, default in PHASE_RECIPE_NUMERIC_DEFAULTS.items()
    }
    for key, val in flat.items():
        if key in PHASE_RECIPE_NUMERIC_DEFAULTS and not _is_present(val):
            continue
        merged[key] = val
    return merged


def _has_duplicate_irrigation_actuator(
    hass: HomeAssistant,
    actuator_id: str,
    *,
    exclude_entry_id: str,
    exclude_subentry_id: str | None = None,
) -> bool:
    """Return True if ``actuator_id`` is already claimed by any actuator slot on any growbox."""
    cleaned = _opt_str(actuator_id)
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
    pulse = _safe_int(
        user_input.get(CONF_PULSE_SECONDS),
        IRRIGATION_SCHEDULE_DEFAULTS[CONF_PULSE_SECONDS],
    )
    watchdog = _safe_int(
        user_input.get(CONF_MAX_PULSE_WATCHDOG_SECONDS),
        IRRIGATION_SCHEDULE_DEFAULTS[CONF_MAX_PULSE_WATCHDOG_SECONDS],
    )
    daily_cap = _safe_int(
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
    low_present = _is_present(raw_low)
    high_present = _is_present(raw_high)
    if low_present != high_present:
        return "custom_vwc_pair_required"
    if not low_present:
        return None
    vwc_low = _opt_float(raw_low)
    vwc_high = _opt_float(raw_high)
    if (
        vwc_low is None
        or vwc_high is None
        or not (MIN_CUSTOM_VWC_PCT <= vwc_low <= MAX_CUSTOM_VWC_PCT)
        or not (MIN_CUSTOM_VWC_PCT <= vwc_high <= MAX_CUSTOM_VWC_PCT)
        or (vwc_high - vwc_low) < MIN_CUSTOM_VWC_SPAN_PCT
    ):
        return "invalid_custom_vwc_range"
    return None


def _validate_irrigation_zone(user_input: FlowMapping) -> dict[str, str]:
    errors: dict[str, str] = {}
    if _opt_str(user_input.get(CONF_ZONE_NAME)) is None:
        errors[CONF_ZONE_NAME] = "invalid_name"
    if _opt_str(user_input.get(CONF_IRRIGATION_ACTUATOR)) is None:
        errors[CONF_IRRIGATION_ACTUATOR] = "actuator_required"
    if (
        _opt_str(user_input.get(CONF_IRRIGATION_MODE)) == IRRIGATION_MODE_MOISTURE_AUTOPILOT
        and _opt_str(user_input.get(CONF_SOIL_MOISTURE_SENSOR)) is None
    ):
        errors[CONF_SOIL_MOISTURE_SENSOR] = "moisture_sensor_required"
    if (schedule_err := _validate_irrigation_schedule(user_input)) is not None:
        errors["base"] = schedule_err
    elif (vwc_err := _validate_custom_vwc_band(user_input)) is not None:
        errors["base"] = vwc_err
    return errors


def _validate_phase_recipe(user_input: FlowMapping) -> dict[str, str]:
    errors: dict[str, str] = {}
    if _opt_str(user_input.get(CONF_RECIPE_NAME)) is None:
        errors[CONF_RECIPE_NAME] = "invalid_name"
    d = PHASE_RECIPE_NUMERIC_DEFAULTS
    if any(
        _safe_float(user_input.get(low_key), d[low_key])
        > _safe_float(user_input.get(high_key), d[high_key])
        for low_key, high_key in _PHASE_RECIPE_RANGE_PAIRS
    ):
        errors["base"] = "min_above_max"
    return errors
