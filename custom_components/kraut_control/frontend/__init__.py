"""Built-in Lovelace dashboard strategy and frontend helpers for KrautControl."""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.util.hass_dict import HassKey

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
    "build_view_config",
]

_REGISTERED_KEY: HassKey[bool] = HassKey("kraut_control_frontend_registered")


async def async_setup_frontend(hass: HomeAssistant) -> None:
    """Register WebSocket commands, HTTP views, and static frontend assets once."""
    if hass.data.get(_REGISTERED_KEY):
        return
    hass.data[_REGISTERED_KEY] = True

    register_ws_commands(hass)
    register_entity_registry_sync(hass)
    await async_register_static_assets(hass)
    await async_cleanup_stale_export_temp_files(hass)
