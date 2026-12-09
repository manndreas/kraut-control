"""Schema migration for KrautControl config entries."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from .const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_NAME,
    DEFAULT_PHASE_DAY,
)
from .engine.models import GeneticsType, GrowthPhase, OperatingMode
from .identifiers import config_entry_unique_id


async def async_migrate_entry(hass: HomeAssistant, entry: ConfigEntry[Any]) -> bool:
    """Migrate a KrautControl config entry to the current schema version."""
    if entry.version > CONFIG_ENTRY_VERSION:
        return False

    if entry.version == 1 and entry.minor_version < CONFIG_ENTRY_MINOR_VERSION:
        data = dict(entry.data)
        name = str(data.get(CONF_NAME, "")).strip() or entry.title.strip() or DEFAULT_NAME
        data[CONF_NAME] = name
        data.setdefault(CONF_TEMP_SENSORS, [])
        data.setdefault(CONF_HUMIDITY_SENSORS, [])
        data.setdefault(CONF_GENETICS_TYPE, GeneticsType.PHOTOPERIOD.value)
        data.setdefault(CONF_INITIAL_PHASE, GrowthPhase.EARLY_VEG.value)
        data.setdefault(CONF_PHASE_DAY, DEFAULT_PHASE_DAY)
        data.setdefault(CONF_LIGHTS_ON_TIME, DEFAULT_LIGHTS_ON_TIME)
        data.setdefault(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
        data.setdefault(CONF_CIRCULATION_FANS, [])
        data.setdefault(CONF_OPERATING_MODE, OperatingMode.AUTOPILOT.value)

        new_unique_id = entry.unique_id or config_entry_unique_id(name)
        hass.config_entries.async_update_entry(
            entry,
            data=data,
            unique_id=new_unique_id,
            version=CONFIG_ENTRY_VERSION,
            minor_version=CONFIG_ENTRY_MINOR_VERSION,
        )

    return True
