"""Schema migration for KrautControl config entries."""

from __future__ import annotations

import logging
import math
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from ..bindings import TENT_LEGACY_ACTUATOR_KEYS, normalize_stored_device_bindings
from ..cameras import normalize_tent_cameras
from ..const import (
    CONF_AUTO_EXPORT_FORMAT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DEVICE_BINDINGS,
    CONF_GENETICS_TYPE,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONF_TENT_CAMERAS,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_NAME,
    DEFAULT_PHASE_DAY,
    EXPORT_FORMATS,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
)
from ..engine.models import GeneticsType, GrowthPhase, OperatingMode
from ..identifiers import config_entry_unique_id

_LOGGER = logging.getLogger(__name__)
_LEGACY_CAMERA_OPTION_KEYS = ("camera_card_type", "camera_stream_url")
_VALID_GENETICS = frozenset(g.value for g in GeneticsType)
_VALID_PHASES = frozenset(p.value for p in GrowthPhase)
_VALID_MODES = frozenset(m.value for m in OperatingMode)


def _normalize_entity_list(value: Any) -> list[str]:
    if isinstance(value, (list, tuple, set)):
        return [item.strip() for item in value if isinstance(item, str) and item.strip()]
    return []


def _normalize_phase_day(value: Any) -> int:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(1, min(365, int(value)))
    return DEFAULT_PHASE_DAY


async def async_migrate_entry(hass: HomeAssistant, entry: ConfigEntry[Any]) -> bool:
    """Migrate a KrautControl config entry to the current schema version."""
    if entry.version > CONFIG_ENTRY_VERSION:
        _LOGGER.error(
            "Cannot downgrade KrautControl config entry '%s' from version %s.%s to %s.%s",
            entry.entry_id,
            entry.version,
            entry.minor_version,
            CONFIG_ENTRY_VERSION,
            CONFIG_ENTRY_MINOR_VERSION,
        )
        return False

    # All v1.x schema changes are additive/normalizing, so one idempotent pass upgrades all.
    if entry.version == 1 and entry.minor_version < CONFIG_ENTRY_MINOR_VERSION:
        _LOGGER.info(
            "Migrating KrautControl config entry '%s' from version %s.%s to %s.%s",
            entry.entry_id,
            entry.version,
            entry.minor_version,
            CONFIG_ENTRY_VERSION,
            CONFIG_ENTRY_MINOR_VERSION,
        )
        data = dict(entry.data)
        raw_name = data.get(CONF_NAME)
        cleaned_name = raw_name.strip() if isinstance(raw_name, str) else ""
        name = cleaned_name or entry.title.strip() or DEFAULT_NAME
        data[CONF_NAME] = name
        data[CONF_TEMP_SENSORS] = _normalize_entity_list(data.get(CONF_TEMP_SENSORS))
        data[CONF_HUMIDITY_SENSORS] = _normalize_entity_list(data.get(CONF_HUMIDITY_SENSORS))

        raw_genetics = data.get(CONF_GENETICS_TYPE)
        data[CONF_GENETICS_TYPE] = (
            raw_genetics
            if isinstance(raw_genetics, str) and raw_genetics in _VALID_GENETICS
            else GeneticsType.PHOTOPERIOD.value
        )
        raw_phase = data.get(CONF_INITIAL_PHASE)
        data[CONF_INITIAL_PHASE] = (
            raw_phase
            if isinstance(raw_phase, str) and raw_phase in _VALID_PHASES
            else GrowthPhase.EARLY_VEG.value
        )
        raw_mode = data.get(CONF_OPERATING_MODE)
        data[CONF_OPERATING_MODE] = (
            raw_mode
            if isinstance(raw_mode, str) and raw_mode in _VALID_MODES
            else OperatingMode.AUTOPILOT.value
        )
        data[CONF_PHASE_DAY] = _normalize_phase_day(data.get(CONF_PHASE_DAY))
        raw_lights_on = data.get(CONF_LIGHTS_ON_TIME)
        data[CONF_LIGHTS_ON_TIME] = (
            raw_lights_on.strip()
            if isinstance(raw_lights_on, str) and raw_lights_on.strip()
            else DEFAULT_LIGHTS_ON_TIME
        )
        raw_akf = data.get(CONF_CARBON_FILTER_INSTALLED)
        data[CONF_CARBON_FILTER_INSTALLED] = (
            raw_akf if isinstance(raw_akf, bool) else DEFAULT_CARBON_FILTER_INSTALLED
        )
        # Migrate legacy flat tent actuator keys into canonical device_bindings (v9, #22 Stage 3)
        # and prune the retired flat keys so device_bindings is the single source of truth.
        data[CONF_DEVICE_BINDINGS] = normalize_stored_device_bindings(
            data.get(CONF_DEVICE_BINDINGS),
            legacy_data=data,
        )
        for legacy_key in TENT_LEGACY_ACTUATOR_KEYS:
            data.pop(legacy_key, None)

        options = dict(entry.options)
        for legacy_key in _LEGACY_CAMERA_OPTION_KEYS:
            options.pop(legacy_key, None)
        # Migrate legacy single tent_camera -> ordered tent_cameras list (v8, #24)
        # while mirroring primary into tent_camera for backward compatibility.
        migrated_cameras = normalize_tent_cameras(
            options.get(CONF_TENT_CAMERAS),
            fallback_camera=options.get(CONF_TENT_CAMERA),
        )
        if migrated_cameras:
            options[CONF_TENT_CAMERAS] = migrated_cameras
            options[CONF_TENT_CAMERA] = migrated_cameras[0]["entity_id"]
        else:
            options.pop(CONF_TENT_CAMERAS, None)
            options.pop(CONF_TENT_CAMERA, None)
        raw_fmt = options.get(CONF_AUTO_EXPORT_FORMAT)
        if raw_fmt is not None and str(raw_fmt) not in EXPORT_FORMATS:
            options[CONF_AUTO_EXPORT_FORMAT] = DEFAULT_AUTO_EXPORT_FORMAT
        raw_out_hum = options.get(CONF_OUTDOOR_HUMIDITY_SENSOR)
        if raw_out_hum is not None:
            cleaned_out_hum = raw_out_hum.strip() if isinstance(raw_out_hum, str) else ""
            if cleaned_out_hum:
                options[CONF_OUTDOOR_HUMIDITY_SENSOR] = cleaned_out_hum
            else:
                options.pop(CONF_OUTDOOR_HUMIDITY_SENSOR, None)
        raw_heat_cut = options.get(CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT)
        if raw_heat_cut is not None:
            if (
                isinstance(raw_heat_cut, (int, float))
                and not isinstance(raw_heat_cut, bool)
                and math.isfinite(raw_heat_cut)
            ):
                options[CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT] = round(
                    min(MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT, max(0.0, float(raw_heat_cut))),
                    1,
                )
            else:
                options[CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT] = (
                    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT
                )

        # Preserve existing unique_id across renames (ADR-4); backfill only when missing.
        new_unique_id = entry.unique_id or config_entry_unique_id(name)
        hass.config_entries.async_update_entry(
            entry,
            data=data,
            options=options,
            unique_id=new_unique_id,
            version=CONFIG_ENTRY_VERSION,
            minor_version=CONFIG_ENTRY_MINOR_VERSION,
        )

    return True
