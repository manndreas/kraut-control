"""Home Assistant WebSocket push subscriptions for reactive KrautControl cards."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

import probatio as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send

from ..const import (
    SIGNAL_FRONTEND_UPDATE,
    WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
    WS_TYPE_SUBSCRIBE_JOURNAL,
    WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
    WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
)
from .widgets import (
    build_actuator_overview_response,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
)

_COALESCE_DELAY_SECONDS = 0.05


@callback
def async_notify_frontend_update(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
) -> None:
    """Broadcast a lightweight frontend-update signal to subscribed WS clients."""
    async_dispatcher_send(hass, SIGNAL_FRONTEND_UPDATE, entry_id)


def _subscribe_widget_payload(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg_id: int,
    *,
    build_payload: Callable[[], dict[str, Any]],
) -> None:
    """Send initial payload and push coalesced updates until client unsubscribes."""
    initial = build_payload()
    target_entry_id = initial.get("entry_id") if isinstance(initial.get("entry_id"), str) else None
    connection.send_message(websocket_api.event_message(msg_id, initial))
    connection.send_result(msg_id)

    pending_handle: asyncio.TimerHandle | None = None
    active = True

    @callback
    def _flush() -> None:
        nonlocal pending_handle, target_entry_id
        pending_handle = None
        if not active:
            return
        payload = build_payload()
        if isinstance(payload.get("entry_id"), str):
            target_entry_id = payload["entry_id"]
        connection.send_message(websocket_api.event_message(msg_id, payload))

    @callback
    def _on_signal(updated_entry_id: str | None) -> None:
        nonlocal pending_handle
        if (
            target_entry_id is not None
            and updated_entry_id is not None
            and updated_entry_id != target_entry_id
        ):
            return
        if pending_handle is None:
            pending_handle = hass.loop.call_later(_COALESCE_DELAY_SECONDS, _flush)

    unsub_dispatcher = async_dispatcher_connect(hass, SIGNAL_FRONTEND_UPDATE, _on_signal)

    @callback
    def _unsubscribe() -> None:
        nonlocal active, pending_handle
        active = False
        if pending_handle is not None:
            pending_handle.cancel()
            pending_handle = None
        unsub_dispatcher()

    connection.subscriptions[msg_id] = _unsubscribe


@callback
def _ws_subscribe_actuator_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_actuator_overview_response(
            hass,
            language=msg.get("language"),
            growbox=msg.get("growbox"),
            entity_id=msg.get("entity_id"),
            scope=str(msg.get("scope") or "all"),
        ),
    )


@callback
def _ws_subscribe_nav_summary(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_nav_summary_response(
            hass,
            language=msg.get("language"),
            growbox=msg.get("growbox"),
            entity_id=msg.get("entity_id"),
        ),
    )


@callback
def _ws_subscribe_journal(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_journal_response(
            hass,
            language=msg.get("language"),
            growbox=msg.get("growbox"),
            entity_id=msg.get("entity_id"),
            run_id=msg.get("run_id"),
        ),
    )


@callback
def _ws_subscribe_light_cycle(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_light_cycle_response(
            hass,
            language=msg.get("language"),
            growbox=msg.get("growbox"),
            entity_id=msg.get("entity_id"),
        ),
    )


def register_subscription_commands(hass: HomeAssistant) -> None:
    """Register all KrautControl push-subscription WebSocket commands."""
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
        _ws_subscribe_actuator_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
                vol.Optional("scope"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
        _ws_subscribe_nav_summary,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_JOURNAL,
        _ws_subscribe_journal,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_JOURNAL,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
                vol.Optional("run_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
        _ws_subscribe_light_cycle,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
