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
    del hass
    if entry.version > CONFIG_ENTRY_VERSION or (
        entry.version == CONFIG_ENTRY_VERSION and entry.minor_version > CONFIG_ENTRY_MINOR_VERSION
    ):
        _LOGGER.error(
            "Cannot downgrade KrautControl config entry '%s' from version %s.%s to %s.%s",
            entry.entry_id,
            entry.version,
            entry.minor_version,
            CONFIG_ENTRY_VERSION,
            CONFIG_ENTRY_MINOR_VERSION,
        )
        return False

    return True
