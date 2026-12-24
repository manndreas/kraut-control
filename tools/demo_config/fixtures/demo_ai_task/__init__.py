"""Deterministic offline AI Task integration for KrautControl demo screenshots."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

DOMAIN = "demo_ai_task"


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up the offline demo AI Task config entry."""
    await hass.config_entries.async_forward_entry_setups(entry, ["ai_task"])
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload the offline demo AI Task config entry."""
    return await hass.config_entries.async_unload_platforms(entry, ["ai_task"])
