"""Unit tests for the offline ``demo_ai_task`` screenshot fixture integration."""

from __future__ import annotations

import importlib.util
import json
import sys
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Protocol, cast
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.config_entries import ConfigEntry, ConfigEntryState, ConfigFlow
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import (
    MockConfigEntry,
    MockModule,
    MockPlatform,
    mock_config_flow,
    mock_integration,
    mock_platform,
)

_FIXTURE_DIR = (
    Path(__file__).resolve().parents[3] / "tools" / "demo_config" / "fixtures" / "demo_ai_task"
)
_FIXTURE_INIT_PATH = _FIXTURE_DIR / "__init__.py"
_FIXTURE_MANIFEST_PATH = _FIXTURE_DIR / "manifest.json"


class _DemoAITaskInitModule(Protocol):
    """Structural protocol for ``tools/demo_config/fixtures/demo_ai_task/__init__.py``."""

    __all__: tuple[str, ...]
    DOMAIN: str
    PLATFORMS: tuple[Platform, ...]
    async_setup_entry: Callable[[HomeAssistant, ConfigEntry], Awaitable[bool]]
    async_unload_entry: Callable[[HomeAssistant, ConfigEntry], Awaitable[bool]]


def _load_demo_ai_task_init() -> _DemoAITaskInitModule:
    """Load the fixture ``__init__.py`` without emitting ``__pycache__`` into the fixture tree."""
    # .gitignore allowlists tools/demo_config/fixtures/** after __pycache__/, so normal imports
    # would leave untracked .pyc files in the fixture directory copied by capture_screenshots.py.
    prev_dont_write = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec = importlib.util.spec_from_file_location(
            "_demo_ai_task_fixture_init", _FIXTURE_INIT_PATH
        )
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = prev_dont_write
    return cast(_DemoAITaskInitModule, module)


demo_ai_task = _load_demo_ai_task_init()


def _as_entry(entry: MockConfigEntry) -> ConfigEntry:
    """Cast a ``MockConfigEntry`` to ``ConfigEntry`` for strict type checks."""
    return cast(ConfigEntry, entry)


def test_public_exports_and_manifest_alignment() -> None:
    """Verify public exports, immutable platform tuple, and manifest domain alignment."""
    assert demo_ai_task.__all__ == (
        "DOMAIN",
        "PLATFORMS",
        "async_setup_entry",
        "async_unload_entry",
    )
    assert list(demo_ai_task.__all__) == sorted(demo_ai_task.__all__)
    for symbol in demo_ai_task.__all__:
        assert hasattr(demo_ai_task, symbol)

    manifest = json.loads(_FIXTURE_MANIFEST_PATH.read_text(encoding="utf-8"))
    assert demo_ai_task.DOMAIN == "demo_ai_task"
    assert demo_ai_task.DOMAIN == manifest["domain"]

    assert isinstance(demo_ai_task.PLATFORMS, tuple)
    assert demo_ai_task.PLATFORMS == (Platform.AI_TASK,)
    assert demo_ai_task.PLATFORMS[0].value == "ai_task"


async def test_async_setup_entry_forwards_ai_task_platform(hass: HomeAssistant) -> None:
    """Setup forwards ``PLATFORMS`` to Home Assistant and returns ``True``."""
    entry = MockConfigEntry(domain=demo_ai_task.DOMAIN, title="Demo Advisor", data={})
    entry.add_to_hass(hass)

    with patch.object(
        hass.config_entries,
        "async_forward_entry_setups",
        new_callable=AsyncMock,
    ) as mock_forward:
        result = await demo_ai_task.async_setup_entry(hass, _as_entry(entry))

    assert result is True
    mock_forward.assert_awaited_once_with(entry, demo_ai_task.PLATFORMS)


async def test_async_setup_entry_propagates_forward_failure(hass: HomeAssistant) -> None:
    """Setup does not swallow exceptions raised during platform forwarding."""
    entry = MockConfigEntry(domain=demo_ai_task.DOMAIN, title="Demo Advisor", data={})
    entry.add_to_hass(hass)

    with (
        patch.object(
            hass.config_entries,
            "async_forward_entry_setups",
            new_callable=AsyncMock,
            side_effect=RuntimeError("platform load failed"),
        ),
        pytest.raises(RuntimeError, match="platform load failed"),
    ):
        await demo_ai_task.async_setup_entry(hass, _as_entry(entry))


@pytest.mark.parametrize("unload_ok", [True, False])
async def test_async_unload_entry_delegates_to_platform_unload(
    hass: HomeAssistant, unload_ok: bool
) -> None:
    """Unload delegates ``PLATFORMS`` to HA and returns the platform unload result."""
    entry = MockConfigEntry(domain=demo_ai_task.DOMAIN, title="Demo Advisor", data={})
    entry.add_to_hass(hass)

    with patch.object(
        hass.config_entries,
        "async_unload_platforms",
        new_callable=AsyncMock,
        return_value=unload_ok,
    ) as mock_unload:
        result = await demo_ai_task.async_unload_entry(hass, _as_entry(entry))

    assert result is unload_ok
    mock_unload.assert_awaited_once_with(entry, demo_ai_task.PLATFORMS)


async def test_config_entry_lifecycle_setup_and_unload_with_hass(hass: HomeAssistant) -> None:
    """HA 2026.12 config-entry setup and unload load and cleanly unload ``demo_ai_task``."""
    forwarded_entries: list[str] = []
    unloaded_entries: list[str] = []

    async def _ai_task_setup_entry(_hass: HomeAssistant, entry: ConfigEntry) -> None:
        forwarded_entries.append(entry.entry_id)

    async def _ai_task_unload_entry(_hass: HomeAssistant, entry: ConfigEntry) -> None:
        unloaded_entries.append(entry.entry_id)

    # Mock the built-in ai_task domain so tests stay offline without optional hassil.
    mock_integration(
        hass,
        MockModule(
            Platform.AI_TASK,
            async_setup_entry=_ai_task_setup_entry,
            async_unload_entry=_ai_task_unload_entry,
        ),
        built_in=True,
    )
    mock_integration(
        hass,
        MockModule(
            demo_ai_task.DOMAIN,
            async_setup_entry=demo_ai_task.async_setup_entry,
            async_unload_entry=demo_ai_task.async_unload_entry,
            partial_manifest={"config_flow": True, "dependencies": [Platform.AI_TASK]},
        ),
        built_in=False,
    )
    mock_platform(hass, f"{demo_ai_task.DOMAIN}.config_flow", MockPlatform(), built_in=False)
    mock_platform(
        hass,
        f"{demo_ai_task.DOMAIN}.{Platform.AI_TASK}",
        MockPlatform(),
        built_in=False,
    )

    class _StubConfigFlow(ConfigFlow):
        VERSION = 1

    entry = MockConfigEntry(domain=demo_ai_task.DOMAIN, title="Demo Advisor", data={})
    entry.add_to_hass(hass)

    with mock_config_flow(demo_ai_task.DOMAIN, _StubConfigFlow):
        assert await hass.config_entries.async_setup(entry.entry_id) is True
        await hass.async_block_till_done()
        loaded = hass.config_entries.async_get_entry(entry.entry_id)
        assert loaded is not None and loaded.state is ConfigEntryState.LOADED
        assert forwarded_entries == [entry.entry_id]

        assert await hass.config_entries.async_unload(entry.entry_id) is True
        await hass.async_block_till_done()
        unloaded = hass.config_entries.async_get_entry(entry.entry_id)
        assert unloaded is not None and unloaded.state is ConfigEntryState.NOT_LOADED
        assert unloaded_entries == [entry.entry_id]
