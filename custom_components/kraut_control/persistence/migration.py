"""Schema migration for KrautControl config entries."""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from ..const import CONFIG_ENTRY_MINOR_VERSION, CONFIG_ENTRY_VERSION

_LOGGER = logging.getLogger(__name__)


async def async_migrate_entry(hass: HomeAssistant, entry: ConfigEntry[Any]) -> bool:
    """Migrate a KrautControl config entry to the current schema version."""
    current_version = (entry.version, entry.minor_version)
    target_version = (CONFIG_ENTRY_VERSION, CONFIG_ENTRY_MINOR_VERSION)

    # HA rejects higher major versions itself, but still invokes us for higher minor versions.
    if current_version > target_version:
        _LOGGER.error(
            "Cannot downgrade KrautControl config entry '%s' from version %s.%s to %s.%s",
            entry.entry_id,
            current_version[0],
            current_version[1],
            CONFIG_ENTRY_VERSION,
            CONFIG_ENTRY_MINOR_VERSION,
        )
        return False

    if entry.version < CONFIG_ENTRY_VERSION or entry.minor_version < 0:
        _LOGGER.error(
            "Cannot migrate KrautControl config entry '%s' from unsupported version %s.%s to %s.%s",
            entry.entry_id,
            current_version[0],
            current_version[1],
            CONFIG_ENTRY_VERSION,
            CONFIG_ENTRY_MINOR_VERSION,
        )
        return False

    if entry.minor_version < CONFIG_ENTRY_MINOR_VERSION:
        # HA does not auto-stamp minor_version after migration; update explicitly so
        # subsequent startups skip migration instead of rewriting core.config_entries.
        hass.config_entries.async_update_entry(
            entry,
            minor_version=CONFIG_ENTRY_MINOR_VERSION,
        )
        _LOGGER.info(
            "Migrated KrautControl config entry '%s' from version %s.%s to %s.%s",
            entry.entry_id,
            current_version[0],
            current_version[1],
            CONFIG_ENTRY_VERSION,
            CONFIG_ENTRY_MINOR_VERSION,
        )

    return True
