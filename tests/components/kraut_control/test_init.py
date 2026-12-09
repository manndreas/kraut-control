"""Smoke tests for the KrautControl skeleton."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control import adapters, engine, frontend
from custom_components.kraut_control.const import DEFAULT_NAME, DOMAIN


async def test_config_flow_and_entry_lifecycle(hass: HomeAssistant) -> None:
    """Verify the skeleton config flow creates, loads, and unloads an entry."""
    assert adapters is not None
    assert engine is not None
    assert frontend is not None

    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert result.get("type") is FlowResultType.FORM
    assert result.get("step_id") == "user"

    flow_id = result.get("flow_id")
    assert isinstance(flow_id, str)
    result2 = await hass.config_entries.flow.async_configure(flow_id, {CONF_NAME: DEFAULT_NAME})
    assert result2.get("type") is FlowResultType.CREATE_ENTRY
    assert result2.get("title") == DEFAULT_NAME
    entry = result2.get("result")
    assert entry is not None
    assert entry.state is ConfigEntryState.LOADED

    dup = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    dup_flow_id = dup.get("flow_id")
    assert isinstance(dup_flow_id, str)
    dup2 = await hass.config_entries.flow.async_configure(dup_flow_id, {CONF_NAME: DEFAULT_NAME})
    assert dup2.get("type") is FlowResultType.ABORT
    assert dup2.get("reason") == "already_configured"

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert entry.state is ConfigEntryState.NOT_LOADED
