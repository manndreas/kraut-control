"""Home Assistant backup platform hooks for KrautControl."""

from __future__ import annotations

import asyncio
import logging
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

from .const import DOMAIN
from .models import KrautControlRuntimeData

__all__ = [
    "async_post_backup",
    "async_pre_backup",
]

_LOGGER: Final = logging.getLogger(__name__)
_BACKUP_LOCK_TIMEOUT_SECONDS: Final = 15.0


async def async_pre_backup(hass: HomeAssistant) -> None:
    """Flush pending debounced growbox state to disk before Home Assistant archives config."""
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        runtime_data: object = getattr(entry, "runtime_data", None)
        if (
            not isinstance(runtime_data, KrautControlRuntimeData)
            or runtime_data.coordinator.is_unloading
            or runtime_data.store.is_closed
        ):
            continue

        try:
            async with asyncio.timeout(_BACKUP_LOCK_TIMEOUT_SECONDS):
                async with runtime_data.coordinator.tick_lock:
                    if runtime_data.coordinator.is_unloading or runtime_data.store.is_closed:
                        continue
                    await runtime_data.store.async_save(runtime_data.state)
        except (OSError, HomeAssistantError, TimeoutError) as err:
            _LOGGER.warning(
                "Failed flushing KrautControl state for %s before backup: %s",
                entry.entry_id,
                err,
            )


async def async_post_backup(hass: HomeAssistant) -> None:
    """Log completion after a Home Assistant backup finishes."""
    del hass
    _LOGGER.debug("Completed Home Assistant backup hook for KrautControl")
