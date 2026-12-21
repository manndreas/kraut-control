"""Home Assistant WebSocket push subscriptions for reactive KrautControl cards."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Mapping
from typing import Any

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send

from ..const import SIGNAL_FRONTEND_UPDATE

_LOGGER = logging.getLogger(__name__)
# Coalesce rapid multi-entity dispatcher bursts into one WS payload build/push.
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
    build_payload: Callable[[], Mapping[str, Any]],
) -> None:
    """Send initial payload and push coalesced updates until client unsubscribes."""
    initial = build_payload()
    target_entry_id = initial["entry_id"] if isinstance(initial.get("entry_id"), str) else None

    pending_handle: asyncio.TimerHandle | None = None
    active = True

    @callback
    def _flush() -> None:
        nonlocal pending_handle, target_entry_id
        pending_handle = None
        if not active:
            return
        try:
            payload = build_payload()
        except Exception:
            _LOGGER.debug(
                "Failed building WS push payload for subscription %s",
                msg_id,
                exc_info=True,
            )
            return
        target_entry_id = payload["entry_id"] if isinstance(payload.get("entry_id"), str) else None
        try:
            connection.send_message(websocket_api.event_message(msg_id, payload))
        except Exception:
            _LOGGER.debug(
                "Failed sending WS push payload for subscription %s",
                msg_id,
                exc_info=True,
            )

    @callback
    def _on_signal(updated_entry_id: str | None) -> None:
        nonlocal pending_handle
        # None on either side acts as a wildcard (global broadcast or unresolved growbox).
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

    # HA WS protocol requires registering unsubscribe and sending result before any event.
    connection.subscriptions[msg_id] = _unsubscribe
    connection.send_result(msg_id)
    connection.send_message(websocket_api.event_message(msg_id, initial))


class _AsyncWidgetSubscription:
    """Coalesced async push subscription with safe disconnect teardown."""

    def __init__(
        self,
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg_id: int,
        build_payload: Callable[[], Awaitable[Mapping[str, Any]]],
    ) -> None:
        self._hass = hass
        self._connection = connection
        self._msg_id = msg_id
        self._build_payload = build_payload
        self._target_entry_id: str | None = None
        self._pending_handle: asyncio.TimerHandle | None = None
        self._inflight_task: asyncio.Task[None] | None = None
        self._rerun_requested = False
        self._active = True
        self._unsub_dispatcher = async_dispatcher_connect(
            hass, SIGNAL_FRONTEND_UPDATE, self._on_signal
        )

    def start(self) -> None:
        """Register unsubscribe hook, confirm subscription, and push initial payload."""
        # Register unsubscribe and ack result before scheduling the initial event push.
        self._connection.subscriptions[self._msg_id] = self.unsubscribe
        self._connection.send_result(self._msg_id)
        self._inflight_task = self._hass.async_create_task(self._run_push())

    async def _run_push(self) -> None:
        try:
            payload = await self._build_payload()
        except asyncio.CancelledError:
            raise
        except Exception:
            _LOGGER.debug(
                "Failed building async WS push payload for subscription %s",
                self._msg_id,
                exc_info=True,
            )
            return
        finally:
            self._inflight_task = None

        if not self._active:
            return
        entry_id = payload.get("entry_id")
        self._target_entry_id = entry_id if isinstance(entry_id, str) else None
        try:
            self._connection.send_message(websocket_api.event_message(self._msg_id, payload))
        except Exception:
            _LOGGER.debug(
                "Failed sending async WS push payload for subscription %s",
                self._msg_id,
                exc_info=True,
            )
            return

        if self._rerun_requested and self._active:
            self._rerun_requested = False
            self._schedule_coalesced()

    @callback
    def _start_push(self) -> None:
        self._pending_handle = None
        if not self._active:
            return
        if self._inflight_task is not None and not self._inflight_task.done():
            # Serialize async builds to avoid out-of-order pushes; rerun once current finishes.
            self._rerun_requested = True
            return
        self._inflight_task = self._hass.async_create_task(self._run_push())

    @callback
    def _schedule_coalesced(self) -> None:
        if self._pending_handle is None and self._active:
            self._pending_handle = self._hass.loop.call_later(
                _COALESCE_DELAY_SECONDS, self._start_push
            )

    @callback
    def _on_signal(self, updated_entry_id: str | None) -> None:
        # None on either side acts as a wildcard (global broadcast or unresolved growbox).
        if (
            self._target_entry_id is not None
            and updated_entry_id is not None
            and updated_entry_id != self._target_entry_id
        ):
            return
        self._schedule_coalesced()

    @callback
    def unsubscribe(self) -> None:
        """Cancel pending timers/tasks and disconnect dispatcher listener."""
        self._active = False
        self._rerun_requested = False
        if self._pending_handle is not None:
            self._pending_handle.cancel()
            self._pending_handle = None
        if self._inflight_task is not None and not self._inflight_task.done():
            self._inflight_task.cancel()
        self._inflight_task = None
        self._unsub_dispatcher()


def _subscribe_async_widget_payload(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg_id: int,
    *,
    build_payload: Callable[[], Awaitable[Mapping[str, Any]]],
) -> None:
    """Subscribe an async payload builder with coalesced updates and safe teardown."""
    _AsyncWidgetSubscription(hass, connection, msg_id, build_payload).start()
