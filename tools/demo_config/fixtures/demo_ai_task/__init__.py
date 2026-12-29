"""Deterministic offline AI Task integration for KrautControl demo screenshots."""

from __future__ import annotations

from typing import Final

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant

__all__ = (
    "DOMAIN",
    "PLATFORMS",
    "async_setup_entry",
    "async_unload_entry",
)

DOMAIN: Final[str] = "demo_ai_task"
PLATFORMS: Final[tuple[Platform, ...]] = (Platform.AI_TASK,)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up the offline demo AI Task config entry."""
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload the offline demo AI Task config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
