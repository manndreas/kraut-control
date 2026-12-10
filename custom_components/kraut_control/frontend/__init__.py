"""Built-in Lovelace dashboard strategy and frontend helpers for KrautControl."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import probatio as vol
from homeassistant.components import websocket_api
from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant, callback

from ..const import FRONTEND_STATIC_URL, WS_TYPE_DASHBOARD_CONFIG
from .dashboard import build_dashboard_config, export_dashboard_yaml

__all__ = [
    "async_setup_frontend",
    "build_dashboard_config",
    "export_dashboard_yaml",
]

_JS_FILE = Path(__file__).resolve().parent / "kraut-control-strategy.js"
_REGISTERED_KEY = "kraut_control_frontend_registered"


async def async_setup_frontend(hass: HomeAssistant) -> None:
    """Register the dashboard WebSocket command and static ES-module path once."""
    if hass.data.get(_REGISTERED_KEY):
        return
    hass.data[_REGISTERED_KEY] = True

    websocket_api.async_register_command(
        hass,
        WS_TYPE_DASHBOARD_CONFIG,
        _ws_handle_dashboard_config,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {vol.Required("type"): WS_TYPE_DASHBOARD_CONFIG}
        ),
    )

    if getattr(hass, "http", None) is not None:
        await hass.http.async_register_static_paths(
            [
                StaticPathConfig(
                    FRONTEND_STATIC_URL,
                    str(_JS_FILE),
                    cache_headers=False,
                )
            ]
        )

    if DATA_EXTRA_MODULE_URL in hass.data:
        add_extra_js_url(hass, FRONTEND_STATIC_URL)


@callback
def _ws_handle_dashboard_config(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve the dynamically generated Lovelace ``sections`` configuration."""
    connection.send_result(msg["id"], build_dashboard_config(hass))
