"""Home Assistant WebSocket push subscriptions for reactive KrautControl cards."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path
from typing import Any

import probatio as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send

from ..const import (
    EXPORT_DIR_NAME,
    SIGNAL_FRONTEND_UPDATE,
    WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
    WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
    WS_TYPE_SUBSCRIBE_CURING_OVERVIEW,
    WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
    WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
    WS_TYPE_SUBSCRIBE_JOURNAL,
    WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
    WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
    WS_TYPE_SUBSCRIBE_RUN_OVERVIEW,
)
from .widgets import (
    build_actuator_overview_response,
    build_climate_targets_response,
    build_curing_overview_response,
    build_growbox_overview_response,
    build_irrigation_overview_response,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
    build_run_overview_response,
    resolve_active_timelapse_rel_path,
)

_LOGGER = logging.getLogger(__name__)
# Coalesce rapid multi-entity dispatcher bursts into one WS payload build/push.
_COALESCE_DELAY_SECONDS = 0.05


def _clean_opt_str(value: Any) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None


def _file_exists(path: Path) -> bool:
    return path.is_file()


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


@callback
def _ws_subscribe_actuator_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    scope = _clean_opt_str(msg.get("scope")) or "all"
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_actuator_overview_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
            scope=scope,
        ),
    )


@callback
def _ws_subscribe_nav_summary(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_nav_summary_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
        ),
    )


@callback
def _ws_subscribe_journal(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    run_id = _clean_opt_str(msg.get("run_id"))

    async def _build_journal_async() -> Mapping[str, Any]:
        active_tl_exists = False
        rel_path = resolve_active_timelapse_rel_path(
            hass,
            growbox=growbox,
            entity_id=entity_id,
        )
        if rel_path is not None:
            tl_file = Path(hass.config.path(EXPORT_DIR_NAME, rel_path))
            active_tl_exists = await hass.async_add_executor_job(_file_exists, tl_file)
        return build_journal_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
            run_id=run_id,
            active_timelapse_exists=active_tl_exists,
        )

    # Use the async subscription wrapper so timelapse file probing stays off the event loop.
    _subscribe_async_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=_build_journal_async,
    )


@callback
def _ws_subscribe_light_cycle(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_light_cycle_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
        ),
    )


@callback
def _ws_subscribe_climate_targets(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_climate_targets_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
        ),
    )


@callback
def _ws_subscribe_irrigation_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_irrigation_overview_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
        ),
    )


@callback
def _ws_subscribe_curing_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_curing_overview_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
        ),
    )


@callback
def _ws_subscribe_run_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_run_overview_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
        ),
    )


@callback
def _ws_subscribe_growbox_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    _subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        build_payload=lambda: build_growbox_overview_response(
            hass,
            language=language,
            growbox=growbox,
            entity_id=entity_id,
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
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
        _ws_subscribe_climate_targets,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
        _ws_subscribe_irrigation_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_CURING_OVERVIEW,
        _ws_subscribe_curing_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_CURING_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_RUN_OVERVIEW,
        _ws_subscribe_run_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_RUN_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
        _ws_subscribe_growbox_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
