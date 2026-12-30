"""OptionsFlow for KrautControl growbox fine-tuning, auxiliary sensors, and camera."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final

from homeassistant.config_entries import ConfigFlowResult, OptionsFlow

from ..cameras import normalize_tent_cameras
from ..coercion import opt_str, safe_enum, strict_finite_float
from ..const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CO2_SENSOR,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_EXTRA_CAMERA_2,
    CONF_EXTRA_CAMERA_2_LABEL,
    CONF_EXTRA_CAMERA_3,
    CONF_EXTRA_CAMERA_3_LABEL,
    CONF_EXTRA_CAMERA_4,
    CONF_EXTRA_CAMERA_4_LABEL,
    CONF_FIRE_DETECTORS,
    CONF_GENETICS_TYPE,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MIN_DIM_PERCENT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TENT_CAMERA_LABEL,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    SECTION_ADDITIONAL_CAMERAS,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
)
from ..engine.models import SensorPlacement
from ..settings_catalog import (
    SettingScalarValue,
    SettingValidationError,
    normalize_options_mapping,
    validate_setting_value,
)
from .options_schemas import (
    FORM_PRIMARY_CAMERA,
    SensorPlacementGroup,
    build_options_auxiliary_sensors_schema,
    build_options_camera_schema,
    build_options_sensor_placements_schema,
    build_options_tuning_schema,
    build_sensor_placement_groups,
)
from .selectors import flatten_sections

__all__ = ["KrautControlOptionsFlow"]

_MENU_OPTIONS: Final[tuple[str, ...]] = (
    "tuning",
    "sensor_placements",
    "auxiliary_sensors",
    "camera",
)

_TUNING_SECTIONS: Final[tuple[str, ...]] = (
    SECTION_QUIET_HOURS,
    SECTION_EXPERT_OFFSETS,
    SECTION_DASHBOARD_EXPORT,
)

_TUNING_SECTION_FIELDS: Final[frozenset[str]] = frozenset(
    {
        CONF_QUIET_HOURS_ENABLED,
        CONF_QUIET_HOURS_START,
        CONF_QUIET_HOURS_END,
        CONF_QUIET_MAX_FAN_PCT,
        CONF_QUIET_MAX_CIRCULATION_PCT,
        CONF_DAY_LEAF_TEMP_OFFSET_C,
        CONF_NIGHT_LEAF_TEMP_OFFSET_C,
        CONF_MIN_DIM_PERCENT,
        CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        CONF_REGISTER_SIDEBAR_DASHBOARD,
        CONF_SHOW_FIELD_GUIDE,
        CONF_AUTO_EXPORT_ON_FINISH,
        CONF_AUTO_EXPORT_FORMAT,
    }
)

_AUX_ENTITY_KEYS: Final[tuple[str, ...]] = (
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_CO2_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_AI_TASK_ENTITY,
    CONF_POWER_SENSOR,
)
_AUX_MULTI_ENTITY_KEYS: Final[tuple[str, ...]] = (CONF_FIRE_DETECTORS,)

_AUX_SCALAR_FIELDS: Final[tuple[tuple[str, str, bool], ...]] = (
    ("tent_door_open_delay_seconds", CONF_TENT_DOOR_OPEN_DELAY_SECONDS, False),
    ("lux_to_ppfd_factor", CONF_LUX_TO_PPFD_FACTOR, True),
)

_CAMERA_FORM_SLOTS: Final[tuple[tuple[str, str], ...]] = (
    (FORM_PRIMARY_CAMERA, CONF_TENT_CAMERA_LABEL),
    (CONF_EXTRA_CAMERA_2, CONF_EXTRA_CAMERA_2_LABEL),
    (CONF_EXTRA_CAMERA_3, CONF_EXTRA_CAMERA_3_LABEL),
    (CONF_EXTRA_CAMERA_4, CONF_EXTRA_CAMERA_4_LABEL),
)

_TRANSIENT_CAMERA_FORM_KEYS: Final[tuple[str, ...]] = (
    FORM_PRIMARY_CAMERA,
    CONF_TENT_CAMERA_LABEL,
    CONF_EXTRA_CAMERA_2,
    CONF_EXTRA_CAMERA_2_LABEL,
    CONF_EXTRA_CAMERA_3,
    CONF_EXTRA_CAMERA_3_LABEL,
    CONF_EXTRA_CAMERA_4,
    CONF_EXTRA_CAMERA_4_LABEL,
    SECTION_ADDITIONAL_CAMERAS,
)


def _parse_sensor_placement(raw: object, fallback: SensorPlacement) -> SensorPlacement:
    """Parse a submitted placement token (tolerating case and whitespace) with fallback."""
    if isinstance(raw, SensorPlacement):
        return raw
    if (token := opt_str(raw)) is not None:
        return safe_enum(SensorPlacement, token.lower(), fallback)
    return fallback


def _apply_sensor_placements(
    existing_options: Mapping[str, object],
    groups: Sequence[SensorPlacementGroup],
    user_input: Mapping[str, object],
) -> dict[str, object]:
    """Rebuild ``sensor_placements`` from configured probe groups, pruning stale sensor IDs."""
    placements: dict[str, str] = {}
    for group in groups:
        chosen = _parse_sensor_placement(user_input.get(group.field_key), group.default_placement)
        for eid in group.entity_ids:
            placements[eid] = chosen.value
    cleaned: dict[str, object] = dict(existing_options)
    if placements:
        cleaned[CONF_SENSOR_PLACEMENTS] = placements
    else:
        cleaned.pop(CONF_SENSOR_PLACEMENTS, None)
    return cleaned


def _apply_tuning_input(
    existing_options: Mapping[str, object],
    user_input: Mapping[str, object],
) -> tuple[dict[str, object], dict[str, str]]:
    """Flatten, validate, and merge tuning options while collecting per-field form errors."""
    flat = flatten_sections(user_input, _TUNING_SECTIONS)
    normalized: dict[str, object] = {}
    errors: dict[str, str] = {}
    for option_key, raw_value in flat.items():
        try:
            normalized.update(normalize_options_mapping({option_key: raw_value}))
        except SettingValidationError as err:
            # HA renders flat field errors only for top-level schema keys; map sections to "base".
            target = "base" if option_key in _TUNING_SECTION_FIELDS else option_key
            errors.setdefault(target, err.code)
    merged: dict[str, object] = {**existing_options, **normalized}
    for section_key in _TUNING_SECTIONS:
        merged.pop(section_key, None)
    return merged, errors


def _is_unset_nominal_ppfd(raw: object) -> bool:
    """Return True when optional nominal PPFD was cleared (omitted, blank, or finite zero)."""
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return True
    return strict_finite_float(raw) == 0.0


def _apply_nominal_ppfd(
    cleaned: dict[str, object],
    raw_nominal: object,
    errors: dict[str, str],
) -> None:
    """Clear optional nominal PPFD when unset, or validate finite calibrated values."""
    if _is_unset_nominal_ppfd(raw_nominal):
        cleaned.pop(CONF_NOMINAL_PPFD_UMOL, None)
        return
    try:
        cleaned[CONF_NOMINAL_PPFD_UMOL] = validate_setting_value("nominal_ppfd_umol", raw_nominal)
    except SettingValidationError as err:
        errors.setdefault("base", err.code)


def _clean_entity_id_list(raw: object) -> list[str]:
    """Return ordered unique non-empty entity IDs extracted from a string, list, or tuple."""
    if isinstance(raw, str):
        cleaned = opt_str(raw)
        return [cleaned] if cleaned is not None else []
    if not isinstance(raw, (list, tuple)):
        return []
    result: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if (cleaned := opt_str(item)) is not None and (key := cleaned.lower()) not in seen:
            seen.add(key)
            result.append(cleaned)
    return result


def _apply_auxiliary_sensors_input(
    existing_options: Mapping[str, object],
    user_input: Mapping[str, object],
) -> tuple[dict[str, object], dict[str, str]]:
    """Normalize optional auxiliary sensor entities and validate scalar calibration inputs."""
    cleaned: dict[str, object] = dict(existing_options)
    cleaned.pop(SECTION_POWER_AND_LUX, None)
    flat = flatten_sections(user_input, (SECTION_POWER_AND_LUX,))
    errors: dict[str, str] = {}

    old_ir_leaf = opt_str(existing_options.get(CONF_IR_LEAF_TEMP_SENSOR))
    # Cleared optional selectors are omitted by HA; prune absent or whitespace-only keys.
    for key in _AUX_ENTITY_KEYS:
        if (entity_id := opt_str(flat.get(key))) is not None:
            cleaned[key] = entity_id
        else:
            cleaned.pop(key, None)
    for key in _AUX_MULTI_ENTITY_KEYS:
        if entity_ids := _clean_entity_id_list(flat.get(key)):
            cleaned[key] = entity_ids
        else:
            cleaned.pop(key, None)

    new_ir_leaf = opt_str(cleaned.get(CONF_IR_LEAF_TEMP_SENSOR))
    if (
        old_ir_leaf is not None
        and (new_ir_leaf is None or new_ir_leaf.lower() != old_ir_leaf.lower())
        and isinstance(raw_cals := cleaned.get(CONF_SENSOR_CALIBRATIONS), Mapping)
    ):
        old_lower = old_ir_leaf.lower()
        remaining_cals = {
            k: v
            for k, v in raw_cals.items()
            if not (isinstance(k, str) and k.strip().lower() == old_lower)
        }
        if remaining_cals:
            cleaned[CONF_SENSOR_CALIBRATIONS] = remaining_cals
        else:
            cleaned.pop(CONF_SENSOR_CALIBRATIONS, None)

    for setting_key, option_key, is_section in _AUX_SCALAR_FIELDS:
        if option_key not in flat:
            continue
        try:
            cleaned[option_key] = validate_setting_value(setting_key, flat[option_key])
        except SettingValidationError as err:
            target = "base" if is_section else option_key
            errors.setdefault(target, err.code)

    _apply_nominal_ppfd(cleaned, flat.get(CONF_NOMINAL_PPFD_UMOL), errors)
    return cleaned, errors


def _resolve_camera_setting(
    setting_key: str,
    option_key: str,
    *,
    flat: Mapping[str, object],
    existing_options: Mapping[str, object],
    default: SettingScalarValue,
    errors: dict[str, str],
) -> SettingScalarValue:
    """Validate a submitted camera option, or keep a valid stored/default value when omitted."""
    if option_key in flat:
        try:
            return validate_setting_value(setting_key, flat[option_key])
        except SettingValidationError as err:
            errors[option_key] = err.code
            return default
    if option_key in existing_options:
        try:
            return validate_setting_value(setting_key, existing_options[option_key])
        except SettingValidationError:
            return default
    return default


def _apply_camera_input(
    existing_options: Mapping[str, object],
    user_input: Mapping[str, object],
) -> tuple[dict[str, object], dict[str, str]]:
    """Normalize up to 4 camera slots, validate camera scalars, and prune transient form keys."""
    flat = flatten_sections(user_input, (SECTION_ADDITIONAL_CAMERAS,))
    errors: dict[str, str] = {}
    normalized_cameras = normalize_tent_cameras(
        [
            {"entity_id": flat.get(cam_key), "label": flat.get(lbl_key)}
            for cam_key, lbl_key in _CAMERA_FORM_SLOTS
        ]
    )
    camera_view = _resolve_camera_setting(
        "camera_view",
        CONF_CAMERA_VIEW,
        flat=flat,
        existing_options=existing_options,
        default=DEFAULT_CAMERA_VIEW,
        errors=errors,
    )
    per_day = _resolve_camera_setting(
        "camera_snapshots_per_day",
        CONF_CAMERA_SNAPSHOTS_PER_DAY,
        flat=flat,
        existing_options=existing_options,
        default=DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
        errors=errors,
    )
    timelapse_gif = _resolve_camera_setting(
        "camera_timelapse_gif",
        CONF_CAMERA_TIMELAPSE_GIF,
        flat=flat,
        existing_options=existing_options,
        default=DEFAULT_CAMERA_TIMELAPSE_GIF,
        errors=errors,
    )
    if int(per_day) > 0 and not normalized_cameras:
        errors[CONF_CAMERA_SNAPSHOTS_PER_DAY] = "camera_required_for_snapshots"

    cleaned: dict[str, object] = dict(existing_options)
    for form_key in _TRANSIENT_CAMERA_FORM_KEYS:
        cleaned.pop(form_key, None)
    if normalized_cameras:
        cleaned[CONF_TENT_CAMERAS] = normalized_cameras
    else:
        cleaned.pop(CONF_TENT_CAMERAS, None)
    cleaned[CONF_CAMERA_VIEW] = camera_view
    cleaned[CONF_CAMERA_SNAPSHOTS_PER_DAY] = per_day
    cleaned[CONF_CAMERA_TIMELAPSE_GIF] = timelapse_gif
    return cleaned, errors


class KrautControlOptionsFlow(OptionsFlow):
    """Progressive-disclosure OptionsFlow split into tuning, sensor placement, sensors, and camera."""

    async def async_step_init(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> ConfigFlowResult:
        """Present a clean 4-item menu rather than an overwhelming wall of settings."""
        del user_input
        return self.async_show_menu(
            step_id="init",
            menu_options=list(_MENU_OPTIONS),
        )

    async def async_step_sensor_placements(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> ConfigFlowResult:
        """Assign physical placement per probe device for control, safety, and stratification."""
        groups = build_sensor_placement_groups(
            self.hass,
            self.config_entry.data,
            self.config_entry.options,
        )
        if user_input is not None:
            cleaned = _apply_sensor_placements(self.config_entry.options, groups, user_input)
            return self.async_create_entry(title="", data=cleaned)

        return self.async_show_form(
            step_id="sensor_placements",
            data_schema=build_options_sensor_placements_schema(groups),
        )

    async def async_step_tuning(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> ConfigFlowResult:
        """Configure sensor fusion, quiet hours, expert offsets, and dashboard/auto-export."""
        errors: dict[str, str] = {}
        form_defaults: Mapping[str, object] = self.config_entry.options
        if user_input is not None:
            merged, errors = _apply_tuning_input(self.config_entry.options, user_input)
            if not errors:
                return self.async_create_entry(title="", data=merged)
            form_defaults = {**self.config_entry.options, **user_input}

        return self.async_show_form(
            step_id="tuning",
            data_schema=build_options_tuning_schema(
                form_defaults,
                genetics_type=opt_str(self.config_entry.data.get(CONF_GENETICS_TYPE)),
            ),
            errors=errors,
        )

    async def async_step_auxiliary_sensors(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> ConfigFlowResult:
        """Configure optional IR leaf, door, leak, PPFD, CO2, outdoor, and power sensors."""
        errors: dict[str, str] = {}
        form_defaults: Mapping[str, object] = self.config_entry.options
        if user_input is not None:
            cleaned, errors = _apply_auxiliary_sensors_input(self.config_entry.options, user_input)
            if not errors:
                return self.async_create_entry(title="", data=cleaned)
            form_defaults = user_input

        return self.async_show_form(
            step_id="auxiliary_sensors",
            data_schema=build_options_auxiliary_sensors_schema(form_defaults),
            errors=errors,
        )

    async def async_step_camera(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> ConfigFlowResult:
        """Configure optional native HA tent cameras (1..4), live view, snapshots, and timelapse."""
        errors: dict[str, str] = {}
        form_defaults: Mapping[str, object] = self.config_entry.options
        if user_input is not None:
            cleaned, errors = _apply_camera_input(self.config_entry.options, user_input)
            if not errors:
                return self.async_create_entry(title="", data=cleaned)
            form_defaults = user_input

        return self.async_show_form(
            step_id="camera",
            data_schema=build_options_camera_schema(form_defaults),
            errors=errors,
        )
