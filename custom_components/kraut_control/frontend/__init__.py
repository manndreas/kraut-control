"""Built-in Lovelace dashboard strategy and frontend helpers for KrautControl."""

from __future__ import annotations

from typing import Any, Final

from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntry,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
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

_WS_REGISTERED_KEY: HassKey[bool] = HassKey("kraut_control_frontend_ws_registered")
_LIFECYCLE_LISTENER_KEY: HassKey[bool] = HassKey("kraut_control_frontend_lifecycle_listener")
_ER_SYNC_REGISTERED_KEY: HassKey[bool] = HassKey("kraut_control_frontend_er_sync_registered")
_EXPORT_CLEANUP_DONE_KEY: HassKey[bool] = HassKey("kraut_control_frontend_export_cleanup_done")
_UNLOADED_SYNC_STATES: Final[frozenset[ConfigEntryState]] = frozenset(
    {
        ConfigEntryState.NOT_LOADED,
        ConfigEntryState.SETUP_ERROR,
        ConfigEntryState.SETUP_RETRY,
        ConfigEntryState.FAILED_UNLOAD,
    }
)


async def async_setup_frontend(hass: HomeAssistant) -> None:
    """Register WebSocket commands, static frontend assets, and lifecycle hooks idempotently."""
    if not hass.data.get(_WS_REGISTERED_KEY):
        register_ws_commands(hass)
        hass.data[_WS_REGISTERED_KEY] = True

    if not hass.data.get(_LIFECYCLE_LISTENER_KEY):

        @callback
        def _on_config_entry_changed(change: ConfigEntryChange, entry: ConfigEntry[Any]) -> None:
            if entry.domain != DOMAIN:
                return
            if change is ConfigEntryChange.UPDATED and entry.state in _UNLOADED_SYNC_STATES:
                hass.async_create_task(async_sync_sidebar_dashboard(hass))

        async_dispatcher_connect(hass, SIGNAL_CONFIG_ENTRY_CHANGED, _on_config_entry_changed)
        hass.data[_LIFECYCLE_LISTENER_KEY] = True

    if not hass.data.get(_ER_SYNC_REGISTERED_KEY):
        register_entity_registry_sync(hass)
        hass.data[_ER_SYNC_REGISTERED_KEY] = True

    await async_register_static_assets(hass)

    if not hass.data.get(_EXPORT_CLEANUP_DONE_KEY):
        await async_cleanup_stale_export_temp_files(hass)
        hass.data[_EXPORT_CLEANUP_DONE_KEY] = True
