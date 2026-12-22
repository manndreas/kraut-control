"""Home Assistant WebSocket push subscriptions for reactive KrautControl cards."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import Awaitable, Callable, Mapping
from typing import Any, Final, Literal

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send

from .const import SIGNAL_FRONTEND_UPDATE

_LOGGER = logging.getLogger(__name__)
# Coalesce rapid multi-entity dispatcher bursts into one WS payload build/push.
_COALESCE_DELAY_SECONDS = 0.05

type FrontendUpdateTopic = Literal["all", "tick", "journal", "config"]

FRONTEND_TOPIC_ALL: Final[FrontendUpdateTopic] = "all"
FRONTEND_TOPIC_TICK: Final[FrontendUpdateTopic] = "tick"
FRONTEND_TOPIC_JOURNAL: Final[FrontendUpdateTopic] = "journal"
FRONTEND_TOPIC_CONFIG: Final[FrontendUpdateTopic] = "config"
ALL_SUBSCRIPTION_TOPICS: Final[frozenset[FrontendUpdateTopic]] = frozenset(
    {FRONTEND_TOPIC_TICK, FRONTEND_TOPIC_JOURNAL}
)
_WILDCARD_TOPICS: Final[frozenset[str]] = frozenset({FRONTEND_TOPIC_ALL, FRONTEND_TOPIC_CONFIG})
# Pure wall-clock fields whose value drifts every tick even when no domain state changed.
_VOLATILE_CLOCK_KEYS: Final[frozenset[str]] = frozenset(
    {
        "server_now_utc",
        "server_local_minutes",
        "minutes_until_transition",
        "dark_intervals",
    }
)


def _hash_json(obj: Any) -> bytes:
    encoded = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.blake2b(encoded, digest_size=16).digest()


def _payload_digest(payload: Mapping[str, Any]) -> bytes:
    """Hash semantic payload content while ignoring per-tick wall-clock drift fields."""
    semantic = {k: v for k, v in payload.items() if k not in _VOLATILE_CLOCK_KEYS}
    return _hash_json(semantic)


def _prepare_wire_payload(
    payload: Mapping[str, Any],
    sent_labels_digest: bytes | None,
) -> tuple[Mapping[str, Any], bytes | None]:
    """Send static ``labels`` on the initial push (or if changed) and omit them when unchanged."""
    labels = payload.get("labels")
    if not isinstance(labels, Mapping):
        return payload, sent_labels_digest
    labels_digest = _hash_json(labels)
    if sent_labels_digest == labels_digest:
        return {k: v for k, v in payload.items() if k != "labels"}, sent_labels_digest
    return payload, labels_digest


def _topic_matches(topic: str, subscribed_topics: frozenset[FrontendUpdateTopic]) -> bool:
    return topic in _WILDCARD_TOPICS or topic in subscribed_topics


@callback
def async_notify_frontend_update(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    topic: FrontendUpdateTopic = FRONTEND_TOPIC_ALL,
) -> None:
    """Broadcast a lightweight topic-scoped frontend-update signal to subscribed WS clients."""
    async_dispatcher_send(hass, SIGNAL_FRONTEND_UPDATE, entry_id, topic)


def _subscribe_widget_payload(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg_id: int,
    *,
    build_payload: Callable[[], Mapping[str, Any]],
    topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS,
    resolve_target_entry_id: Callable[[], str | None] | None = None,
) -> None:
    """Send initial payload and push coalesced changed updates until client unsubscribes."""
    initial = build_payload()
    target_entry_id = (
        initial["entry_id"]
        if isinstance(initial.get("entry_id"), str)
        else (resolve_target_entry_id() if resolve_target_entry_id is not None else None)
    )
    last_digest: bytes | None = _payload_digest(initial)
    wire_initial, sent_labels_digest = _prepare_wire_payload(initial, None)

    pending_handle: asyncio.TimerHandle | None = None
    active = True

    @callback
    def _flush() -> None:
        nonlocal pending_handle, target_entry_id, last_digest, sent_labels_digest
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
        target_entry_id = (
            payload["entry_id"]
            if isinstance(payload.get("entry_id"), str)
            else (resolve_target_entry_id() if resolve_target_entry_id is not None else None)
        )
        digest = _payload_digest(payload)
        if digest == last_digest:
            return
        wire_payload, next_labels_digest = _prepare_wire_payload(payload, sent_labels_digest)
        try:
            connection.send_message(websocket_api.event_message(msg_id, wire_payload))
        except Exception:
            _LOGGER.debug(
                "Failed sending WS push payload for subscription %s",
                msg_id,
                exc_info=True,
            )
            return
        last_digest = digest
        sent_labels_digest = next_labels_digest

    @callback
    def _on_signal(
        updated_entry_id: str | None,
        topic: str = FRONTEND_TOPIC_ALL,
    ) -> None:
        nonlocal pending_handle
        if not _topic_matches(topic, topics):
            return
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
    connection.send_message(websocket_api.event_message(msg_id, wire_initial))


class _AsyncWidgetSubscription:
    """Coalesced async push subscription with deduplication and safe disconnect teardown."""

    def __init__(
        self,
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg_id: int,
        build_payload: Callable[[], Awaitable[Mapping[str, Any]]],
        *,
        topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS,
        on_non_tick_signal: Callable[[], None] | None = None,
        resolve_target_entry_id: Callable[[], str | None] | None = None,
    ) -> None:
        self._hass = hass
        self._connection = connection
        self._msg_id = msg_id
        self._build_payload = build_payload
        self._topics = topics
        self._on_non_tick_signal = on_non_tick_signal
        self._resolve_target_entry_id = resolve_target_entry_id
        # Populate _target_entry_id before connecting so signals arriving during initial build
        # are already scoped to the target growbox instead of acting as a wildcard.
        self._target_entry_id: str | None = (
            resolve_target_entry_id() if resolve_target_entry_id is not None else None
        )
        self._last_digest: bytes | None = None
        self._sent_labels_digest: bytes | None = None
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
            if not self._active:
                return
            entry_id = payload.get("entry_id")
            if isinstance(entry_id, str):
                self._target_entry_id = entry_id
            elif self._resolve_target_entry_id is not None:
                self._target_entry_id = self._resolve_target_entry_id()
            else:
                self._target_entry_id = None
            digest = _payload_digest(payload)
            if digest != self._last_digest:
                wire_payload, next_labels_digest = _prepare_wire_payload(
                    payload, self._sent_labels_digest
                )
                try:
                    self._connection.send_message(
                        websocket_api.event_message(self._msg_id, wire_payload)
                    )
                except Exception:
                    _LOGGER.debug(
                        "Failed sending async WS push payload for subscription %s",
                        self._msg_id,
                        exc_info=True,
                    )
                    return
                self._last_digest = digest
                self._sent_labels_digest = next_labels_digest
        except asyncio.CancelledError:
            raise
        except Exception:
            _LOGGER.debug(
                "Failed building async WS push payload for subscription %s",
                self._msg_id,
                exc_info=True,
            )
        finally:
            self._inflight_task = None
            # Drain any rerun requested while this build was in flight, even after errors.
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
    def _on_signal(
        self,
        updated_entry_id: str | None,
        topic: str = FRONTEND_TOPIC_ALL,
    ) -> None:
        if not _topic_matches(topic, self._topics):
            return
        # None on either side acts as a wildcard (global broadcast or unresolved growbox).
        if (
            self._target_entry_id is not None
            and updated_entry_id is not None
            and updated_entry_id != self._target_entry_id
        ):
            return
        if topic != FRONTEND_TOPIC_TICK and self._on_non_tick_signal is not None:
            self._on_non_tick_signal()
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
    topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS,
    on_non_tick_signal: Callable[[], None] | None = None,
    resolve_target_entry_id: Callable[[], str | None] | None = None,
) -> None:
    """Subscribe an async payload builder with coalesced updates and safe teardown."""
    _AsyncWidgetSubscription(
        hass,
        connection,
        msg_id,
        build_payload,
        topics=topics,
        on_non_tick_signal=on_non_tick_signal,
        resolve_target_entry_id=resolve_target_entry_id,
    ).start()
