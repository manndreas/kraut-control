"""OptionsFlow for KrautControl growbox fine-tuning, auxiliary sensors, and camera."""

from __future__ import annotations

import math
from typing import Any

from homeassistant.config_entries import ConfigFlowResult, OptionsFlow

from ..cameras import normalize_tent_cameras
from ..coercion import safe_enum as _safe_enum
from ..const import (
    CONF_AI_TASK_ENTITY,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CO2_SENSOR,
    CONF_EXTRA_CAMERA_2,
    CONF_EXTRA_CAMERA_2_LABEL,
    CONF_EXTRA_CAMERA_3,
    CONF_EXTRA_CAMERA_3_LABEL,
    CONF_EXTRA_CAMERA_4,
    CONF_EXTRA_CAMERA_4_LABEL,
    CONF_GENETICS_TYPE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_SENSOR_PLACEMENTS,
    CONF_TENT_CAMERA_LABEL,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    SECTION_ADDITIONAL_CAMERAS,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
)
from ..engine.models import SensorPlacement
from ..settings_catalog import normalize_options_mapping, validate_setting_value
from .helpers import (
    build_options_auxiliary_sensors_schema,
    build_options_camera_schema,
    build_options_sensor_placements_schema,
    build_options_tuning_schema,
    build_sensor_placement_groups,
)
from .options_schemas import FORM_PRIMARY_CAMERA
from .selectors import flatten_sections

_TUNING_SECTIONS = (
    SECTION_QUIET_HOURS,
    SECTION_EXPERT_OFFSETS,
    SECTION_DASHBOARD_EXPORT,
)

_AUX_TOP_ENTITY_KEYS = (
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_CO2_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_AI_TASK_ENTITY,
)

_AUX_POWER_ENTITY_KEYS = (CONF_POWER_SENSOR,)

_CAMERA_FORM_SLOTS = (
    (FORM_PRIMARY_CAMERA, CONF_TENT_CAMERA_LABEL),
    (CONF_EXTRA_CAMERA_2, CONF_EXTRA_CAMERA_2_LABEL),
    (CONF_EXTRA_CAMERA_3, CONF_EXTRA_CAMERA_3_LABEL),
    (CONF_EXTRA_CAMERA_4, CONF_EXTRA_CAMERA_4_LABEL),
)

_TRANSIENT_CAMERA_FORM_KEYS = (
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


class KrautControlOptionsFlow(OptionsFlow):
    """Progressive-disclosure OptionsFlow split into tuning, sensor placement, sensors, and camera."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Present a clean 4-item menu rather than an overwhelming wall of settings."""
        del user_input
        return self.async_show_menu(
            step_id="init",
            menu_options=[
                "tuning",
                "sensor_placements",
                "auxiliary_sensors",
                "camera",
            ],
        )

    async def async_step_sensor_placements(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Assign physical placement per probe device for control, safety, and stratification."""
        groups = build_sensor_placement_groups(
            self.hass,
            self.config_entry.data,
            self.config_entry.options,
        )
        if user_input is not None:
            placements: dict[str, str] = {}
            for group in groups:
                chosen = _safe_enum(
                    SensorPlacement,
                    user_input.get(group.field_key),
                    group.default_placement,
                )
                for eid in group.entity_ids:
                    placements[eid] = chosen.value
            cleaned = dict(self.config_entry.options)
            if placements:
                cleaned[CONF_SENSOR_PLACEMENTS] = placements
            else:
                cleaned.pop(CONF_SENSOR_PLACEMENTS, None)
            return self.async_create_entry(title="", data=cleaned)

        return self.async_show_form(
            step_id="sensor_placements",
            data_schema=build_options_sensor_placements_schema(groups),
        )

    async def async_step_tuning(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure sensor fusion, quiet hours, expert offsets, and dashboard/auto-export."""
        if user_input is not None:
            flat = flatten_sections(user_input, _TUNING_SECTIONS)
            merged = {**self.config_entry.options, **normalize_options_mapping(flat)}
            return self.async_create_entry(title="", data=merged)

        return self.async_show_form(
            step_id="tuning",
            data_schema=build_options_tuning_schema(
                self.config_entry.options,
                genetics_type=str(self.config_entry.data.get(CONF_GENETICS_TYPE, "")),
            ),
        )

    async def async_step_auxiliary_sensors(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure optional IR leaf, door, leak, PPFD, CO2, outdoor, and power sensors."""
        if user_input is not None:
            cleaned = dict(self.config_entry.options)
            flat = flatten_sections(user_input, (SECTION_POWER_AND_LUX,))
            # Cleared optional selectors are omitted by HA; prune absent keys.
            for key in (*_AUX_TOP_ENTITY_KEYS, *_AUX_POWER_ENTITY_KEYS):
                if key in flat and flat[key]:
                    cleaned[key] = flat[key]
                else:
                    cleaned.pop(key, None)
            if CONF_TENT_DOOR_OPEN_DELAY_SECONDS in flat:
                cleaned[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] = validate_setting_value(
                    "tent_door_open_delay_seconds",
                    flat[CONF_TENT_DOOR_OPEN_DELAY_SECONDS],
                )
            if CONF_LUX_TO_PPFD_FACTOR in flat:
                cleaned[CONF_LUX_TO_PPFD_FACTOR] = validate_setting_value(
                    "lux_to_ppfd_factor",
                    flat[CONF_LUX_TO_PPFD_FACTOR],
                )
            # Drop empty, zero, or non-finite values so unset nominal PPFD falls back.
            raw_nominal = flat.get(CONF_NOMINAL_PPFD_UMOL)
            if (
                isinstance(raw_nominal, (int, float))
                and not isinstance(raw_nominal, bool)
                and math.isfinite(raw_nominal)
                and float(raw_nominal) > 0.0
            ):
                cleaned[CONF_NOMINAL_PPFD_UMOL] = validate_setting_value(
                    "nominal_ppfd_umol",
                    raw_nominal,
                )
            else:
                cleaned.pop(CONF_NOMINAL_PPFD_UMOL, None)
            return self.async_create_entry(title="", data=cleaned)

        return self.async_show_form(
            step_id="auxiliary_sensors",
            data_schema=build_options_auxiliary_sensors_schema(self.config_entry.options),
        )

    async def async_step_camera(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Configure optional native HA tent cameras (1..4), live view, snapshots, and timelapse."""
        errors: dict[str, str] = {}
        if user_input is not None:
            flat = flatten_sections(user_input, (SECTION_ADDITIONAL_CAMERAS,))
            raw_camera_entries: list[dict[str, Any]] = [
                {"entity_id": flat.get(cam_key), "label": flat.get(lbl_key)}
                for cam_key, lbl_key in _CAMERA_FORM_SLOTS
                if flat.get(cam_key)
            ]
            normalized_cameras = normalize_tent_cameras(raw_camera_entries)
            per_day = int(flat[CONF_CAMERA_SNAPSHOTS_PER_DAY])
            if per_day > 0 and not normalized_cameras:
                errors[CONF_CAMERA_SNAPSHOTS_PER_DAY] = "camera_required_for_snapshots"
            else:
                cleaned = dict(self.config_entry.options)
                for form_key in _TRANSIENT_CAMERA_FORM_KEYS:
                    cleaned.pop(form_key, None)
                if normalized_cameras:
                    cleaned[CONF_TENT_CAMERAS] = normalized_cameras
                else:
                    cleaned.pop(CONF_TENT_CAMERAS, None)
                cleaned[CONF_CAMERA_VIEW] = str(flat[CONF_CAMERA_VIEW])
                cleaned[CONF_CAMERA_SNAPSHOTS_PER_DAY] = per_day
                cleaned[CONF_CAMERA_TIMELAPSE_GIF] = bool(flat[CONF_CAMERA_TIMELAPSE_GIF])
                return self.async_create_entry(title="", data=cleaned)

        return self.async_show_form(
            step_id="camera",
            data_schema=build_options_camera_schema(user_input or self.config_entry.options),
            errors=errors,
        )
