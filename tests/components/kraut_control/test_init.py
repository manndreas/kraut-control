"""Smoke tests for the KrautControl skeleton."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.const import DEFAULT_NAME, DOMAIN


async def test_config_flow_and_entry_lifecycle(hass: HomeAssistant) -> None:
    """Verify the skeleton config flow creates, loads, and unloads an entry."""
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "user"}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"

    result2 = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_NAME: DEFAULT_NAME}
    )
    assert result2["type"] is FlowResultType.CREATE_ENTRY
    assert result2["title"] == DEFAULT_NAME
    entry = result2["result"]
    assert entry.state is ConfigEntryState.LOADED

    dup = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "user"}
    )
    dup2 = await hass.config_entries.flow.async_configure(
        dup["flow_id"], {CONF_NAME: DEFAULT_NAME}
    )
    assert dup2["type"] is FlowResultType.ABORT
    assert dup2["reason"] == "already_configured"

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert entry.state is ConfigEntryState.NOT_LOADED
