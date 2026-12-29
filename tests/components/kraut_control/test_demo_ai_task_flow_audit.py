"""Tests for the single-instance offline Demo AI Task config flow."""

from __future__ import annotations

import importlib
import json
import sys
from pathlib import Path
from types import MappingProxyType, ModuleType
from typing import TYPE_CHECKING, cast
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant import config_entries, loader
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import AbortFlow, FlowResultType

if TYPE_CHECKING:
    from tools.demo_config.fixtures.demo_ai_task.config_flow import DemoAITaskConfigFlow

_DOMAIN = "demo_ai_task"
_PKG_NAME = "tools.demo_config.fixtures.demo_ai_task"
_FIXTURE_DIR = (
    Path(__file__).resolve().parents[3] / "tools" / "demo_config" / "fixtures" / "demo_ai_task"
)


def _load_fixture_modules() -> tuple[ModuleType, ModuleType, type[DemoAITaskConfigFlow]]:
    """Import the demo_ai_task fixture modules without writing __pycache__ into fixtures/."""
    # Avoid emitting __pycache__/.pyc files into fixtures/, which capture_screenshots.py
    # copies verbatim (defense-in-depth alongside .gitignore).
    prev_dont_write = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        pkg_mod = importlib.import_module(_PKG_NAME)
        flow_mod = importlib.import_module(f"{_PKG_NAME}.config_flow")
    finally:
        sys.dont_write_bytecode = prev_dont_write
    flow_cls = cast(type["DemoAITaskConfigFlow"], flow_mod.DemoAITaskConfigFlow)
    return pkg_mod, flow_mod, flow_cls


async def _register_demo_ai_task_integration(
    hass: HomeAssistant,
) -> tuple[ModuleType, ModuleType, type[DemoAITaskConfigFlow]]:
    """Register the offline demo_ai_task fixture package as a custom integration on ``hass``."""
    pkg_mod, flow_mod, flow_cls = _load_fixture_modules()
    manifest = cast(
        loader.Manifest,
        json.loads((_FIXTURE_DIR / "manifest.json").read_text(encoding="utf-8")),
    )
    custom_components = await loader.async_get_custom_components(hass)
    custom_components[_DOMAIN] = loader.Integration(
        hass,
        pkg_mod.__name__,
        _FIXTURE_DIR,
        manifest,
        {entry.name for entry in _FIXTURE_DIR.iterdir()},
    )
    hass.data[loader.DATA_COMPONENTS][_DOMAIN] = pkg_mod
    hass.data[loader.DATA_COMPONENTS][f"{_DOMAIN}.config_flow"] = flow_mod
    return pkg_mod, flow_mod, flow_cls


def test_demo_ai_task_flow_metadata_and_handler_registration() -> None:
    """Verify explicit exports, shared DOMAIN constant, VERSION, and HA HANDLERS registration."""
    pkg_mod, flow_mod, flow_cls = _load_fixture_modules()
    assert flow_mod.__all__ == ("DemoAITaskConfigFlow",)
    assert pkg_mod.DOMAIN == _DOMAIN
    assert flow_cls.VERSION == 1
    assert config_entries.HANDLERS.get(_DOMAIN) is flow_cls


async def test_demo_ai_task_flow_creates_entry_immediately_and_aborts_duplicate(
    hass: HomeAssistant,
) -> None:
    """First user init creates Demo Advisor immediately; duplicates abort cleanly."""
    _, _, flow_cls = await _register_demo_ai_task_integration(hass)

    with patch.object(
        hass.config_entries, "async_setup", new=AsyncMock(return_value=True)
    ) as setup_mock:
        first = await hass.config_entries.flow.async_init(
            _DOMAIN,
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.async_block_till_done()

        assert first.get("type") is FlowResultType.CREATE_ENTRY
        assert first.get("title") == "Demo Advisor"
        assert first.get("data") == {}
        assert first.get("version") == 1
        created_entry = first.get("result")
        assert created_entry is not None
        assert created_entry.domain == _DOMAIN
        assert created_entry.unique_id == _DOMAIN
        assert created_entry.title == "Demo Advisor"
        assert len(hass.config_entries.async_entries(_DOMAIN)) == 1
        setup_mock.assert_awaited_once_with(created_entry.entry_id)

        second = await hass.config_entries.flow.async_init(
            _DOMAIN,
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.async_block_till_done()

        assert second.get("type") is FlowResultType.ABORT
        assert second.get("reason") == "single_instance_allowed"
        assert len(hass.config_entries.async_entries(_DOMAIN)) == 1
        setup_mock.assert_awaited_once()

        # Defense-in-depth: invoking async_step_user directly still aborts via unique_id guard.
        direct_dup = flow_cls()
        direct_dup.hass = hass
        direct_dup.handler = _DOMAIN
        direct_dup.context = {"source": config_entries.SOURCE_USER}
        with pytest.raises(AbortFlow, match="already_configured"):
            await direct_dup.async_step_user(None)


async def test_demo_ai_task_flow_recreates_after_removal_and_accepts_mapping_input(
    hass: HomeAssistant,
) -> None:
    """Removing the entry allows re-creation, and arbitrary Mapping user_input is ignored."""
    _, _, flow_cls = await _register_demo_ai_task_integration(hass)

    with patch.object(hass.config_entries, "async_setup", new=AsyncMock(return_value=True)):
        first = await hass.config_entries.flow.async_init(
            _DOMAIN,
            context={"source": config_entries.SOURCE_USER},
        )
        created_entry = first.get("result")
        assert created_entry is not None

        await hass.config_entries.async_remove(created_entry.entry_id)
        await hass.async_block_till_done()
        assert hass.config_entries.async_entries(_DOMAIN) == []

        flow = flow_cls()
        flow.hass = hass
        flow.handler = _DOMAIN
        flow.context = {"source": config_entries.SOURCE_USER}
        direct = await flow.async_step_user(MappingProxyType({"ignored": "payload"}))
        assert direct.get("type") is FlowResultType.CREATE_ENTRY
        assert direct.get("title") == "Demo Advisor"
        assert direct.get("data") == {}
        assert flow.unique_id == _DOMAIN

        recreated = await hass.config_entries.flow.async_init(
            _DOMAIN,
            context={"source": config_entries.SOURCE_USER},
        )
        assert recreated.get("type") is FlowResultType.CREATE_ENTRY
        assert recreated.get("title") == "Demo Advisor"
        assert len(hass.config_entries.async_entries(_DOMAIN)) == 1
