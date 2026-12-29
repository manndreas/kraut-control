"""Built-in Lovelace dashboard strategy and frontend helpers for KrautControl."""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Final

from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntry,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.typing import NoEventData
from homeassistant.util.hass_dict import HassKey

from ..const import DOMAIN
from .dashboard import (
    build_dashboard_config,
    build_field_guide_payload,
    build_section_config,
    build_view_config,
)
from .export_zip_view import KrautControlExportZipView, async_cleanup_stale_export_temp_files
from .panel import (
    KrautControlLovelaceDashboard,
    async_register_static_assets,
    async_sync_sidebar_dashboard,
    register_entity_registry_sync,
)
from .snapshots_view import KrautControlSnapshotView
from .subscriptions import async_notify_frontend_update
from .widgets import (
    build_actuator_overview_response,
    build_climate_targets_response,
    build_curing_overview_response,
    build_growbox_overview_response,
    build_irrigation_overview_response,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
    build_phase_tip_response,
    build_run_overview_response,
    build_settings_catalog_response,
    build_status_telemetry_response,
)
from .ws_api import register_ws_commands

__all__ = [
    "KrautControlExportZipView",
    "KrautControlLovelaceDashboard",
    "KrautControlSnapshotView",
    "async_notify_frontend_update",
    "async_setup_frontend",
    "async_sync_sidebar_dashboard",
    "build_actuator_overview_response",
    "build_climate_targets_response",
    "build_curing_overview_response",
    "build_dashboard_config",
    "build_field_guide_payload",
    "build_growbox_overview_response",
    "build_irrigation_overview_response",
    "build_journal_response",
    "build_light_cycle_response",
    "build_nav_summary_response",
    "build_phase_tip_response",
    "build_run_overview_response",
    "build_section_config",
    "build_settings_catalog_response",
    "build_status_telemetry_response",
    "build_view_config",
]

_LOGGER: Final = logging.getLogger(__name__)
_WS_REGISTERED_KEY: Final[HassKey[bool]] = HassKey("kraut_control_frontend_ws_registered")
_LIFECYCLE_LISTENER_KEY: Final[HassKey[bool]] = HassKey("kraut_control_frontend_lifecycle_listener")
_ER_SYNC_REGISTERED_KEY: Final[HassKey[bool]] = HassKey("kraut_control_frontend_er_sync_registered")
_EXPORT_CLEANUP_DONE_KEY: Final[HassKey[bool]] = HassKey(
    "kraut_control_frontend_export_cleanup_done"
)
_EXPORT_CLEANUP_LOCK_KEY: Final[HassKey[asyncio.Lock]] = HassKey(
    "kraut_control_frontend_export_cleanup_lock"
)
# Non-running config-entry states that can leave an orphaned sidebar panel behind.
_UNLOADED_SYNC_STATES: Final[frozenset[ConfigEntryState]] = frozenset(
    {
        ConfigEntryState.NOT_LOADED,
        ConfigEntryState.SETUP_ERROR,
        ConfigEntryState.SETUP_RETRY,
        ConfigEntryState.FAILED_UNLOAD,
        ConfigEntryState.MIGRATION_ERROR,
    }
)


def _bind_stop_cleanup(
    hass: HomeAssistant,
    key: HassKey[bool],
    unsub: CALLBACK_TYPE,
) -> None:
    """Attach a one-time HA stop listener to ``unsub`` and mark ``key`` only after success."""

    @callback
    def _on_stop(_event: Event[NoEventData]) -> None:
        hass.data.pop(key, None)
        unsub()

    try:
        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, _on_stop)
    except BaseException:
        unsub()
        raise
    hass.data[key] = True


def _register_ws_commands_once(hass: HomeAssistant) -> None:
    """Register KrautControl WebSocket commands once per HA instance."""
    if hass.data.get(_WS_REGISTERED_KEY):
        return
    register_ws_commands(hass)
    hass.data[_WS_REGISTERED_KEY] = True


def _register_lifecycle_listener(hass: HomeAssistant) -> None:
    """Sync the sidebar dashboard once a KrautControl entry settles into a non-running state."""
    if hass.data.get(_LIFECYCLE_LISTENER_KEY):
        return

    pending_handle: asyncio.Handle | None = None
    pending_entries: dict[str, ConfigEntry[Any]] = {}

    @callback
    def _flush_sidebar_sync() -> None:
        nonlocal pending_handle
        pending_handle = None
        entries = list(pending_entries.values())
        pending_entries.clear()
        if hass.is_stopping or not any(entry.state in _UNLOADED_SYNC_STATES for entry in entries):
            return
        _ = hass.async_create_task(
            async_sync_sidebar_dashboard(hass),
            name=f"{DOMAIN}_sidebar_sync",
        )

    @callback
    def _on_config_entry_changed[T](change: ConfigEntryChange, entry: ConfigEntry[T]) -> None:
        nonlocal pending_handle
        if (
            hass.is_stopping
            or entry.domain != DOMAIN
            or change is not ConfigEntryChange.UPDATED
            or entry.state not in _UNLOADED_SYNC_STATES
        ):
            return
        # Defer by one loop tick so a reload (NOT_LOADED -> SETUP_IN_PROGRESS in the same
        # turn) does not tear down and flicker the sidebar panel mid-reload.
        pending_entries[entry.entry_id] = entry
        if pending_handle is None:
            pending_handle = hass.loop.call_soon(_flush_sidebar_sync)

    unsub_dispatcher = async_dispatcher_connect(
        hass,
        SIGNAL_CONFIG_ENTRY_CHANGED,
        _on_config_entry_changed,
    )

    @callback
    def _unsub() -> None:
        nonlocal pending_handle
        if pending_handle is not None:
            pending_handle.cancel()
            pending_handle = None
        pending_entries.clear()
        unsub_dispatcher()

    _bind_stop_cleanup(hass, _LIFECYCLE_LISTENER_KEY, _unsub)


def _register_entity_registry_sync_once(hass: HomeAssistant) -> None:
    """Register entity-registry sidebar sync once with clean HA shutdown teardown."""
    if hass.data.get(_ER_SYNC_REGISTERED_KEY):
        return
    unsub = register_entity_registry_sync(hass)
    _bind_stop_cleanup(hass, _ER_SYNC_REGISTERED_KEY, unsub)


def _get_export_cleanup_lock(hass: HomeAssistant) -> asyncio.Lock:
    """Return the per-HA lock serializing startup stale export ZIP cleanup."""
    lock = hass.data.get(_EXPORT_CLEANUP_LOCK_KEY)
    if lock is None:
        lock = asyncio.Lock()
        hass.data[_EXPORT_CLEANUP_LOCK_KEY] = lock
    return lock


async def _async_cleanup_stale_exports_once(hass: HomeAssistant) -> None:
    """Clean up stale export temp ZIPs once per HA instance without aborting setup."""
    if hass.data.get(_EXPORT_CLEANUP_DONE_KEY) or hass.is_stopping:
        return
    # Serialize concurrent multi-tent setups so startup cleanup runs once without racing on .tmp/.
    async with _get_export_cleanup_lock(hass):
        if hass.data.get(_EXPORT_CLEANUP_DONE_KEY) or hass.is_stopping:
            return
        try:
            await async_cleanup_stale_export_temp_files(hass)
        except Exception:
            _LOGGER.warning(
                "Failed cleaning up stale export temp files during frontend setup",
                exc_info=True,
            )
            return
        hass.data[_EXPORT_CLEANUP_DONE_KEY] = True


async def async_setup_frontend(hass: HomeAssistant) -> None:
    """Register WebSocket commands, static frontend assets, and lifecycle hooks idempotently."""
    if hass.is_stopping:
        return
    _register_ws_commands_once(hass)
    _register_lifecycle_listener(hass)
    _register_entity_registry_sync_once(hass)
    await async_register_static_assets(hass)
    await _async_cleanup_stale_exports_once(hass)
