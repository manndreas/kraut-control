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


class _WidgetSubscription:
    """Coalesced sync/async push subscription with deduplication and safe disconnect teardown."""

    def __init__(
        self,
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg_id: int,
        *,
        build_payload: Callable[[], Mapping[str, Any]] | None = None,
        async_build_payload: Callable[[], Awaitable[Mapping[str, Any]]] | None = None,
        topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS,
        on_non_tick_signal: Callable[[], None] | None = None,
        resolve_target_entry_id: Callable[[], str | None] | None = None,
        resolve_target_entry_ids: Callable[[], frozenset[str] | None] | None = None,
    ) -> None:
        self._hass = hass
        self._connection = connection
        self._msg_id = msg_id
        self._build_payload = build_payload
        self._async_build_payload = async_build_payload
        self._topics = topics
        self._on_non_tick_signal = on_non_tick_signal
        self._resolve_target_entry_id = resolve_target_entry_id
        self._resolve_target_entry_ids = resolve_target_entry_ids
        # Populate target entry scope upfront so signals arriving during initial build
        # are already scoped instead of acting as an unintended wildcard.
        self._target_entry_id: str | None = (
            resolve_target_entry_id()
            if resolve_target_entry_ids is None and resolve_target_entry_id is not None
            else None
        )
        self._target_entry_ids: frozenset[str] | None = (
            resolve_target_entry_ids() if resolve_target_entry_ids is not None else None
        )
        self._last_digest: bytes | None = None
        self._pending_handle: asyncio.TimerHandle | None = None
        self._inflight_task: asyncio.Task[None] | None = None
        self._rerun_requested = False
        self._active = True
        self._unsub_dispatcher: Callable[[], None] | None = None

    def _update_target_entry_id(self, payload: Mapping[str, Any]) -> None:
        if self._resolve_target_entry_ids is not None:
            # Multi-entry scopes (e.g. shared Lung Room) resolve dynamically from live members
            # so a single payload["entry_id"] never clobbers sibling tent pushes.
            self._target_entry_ids = self._resolve_target_entry_ids()
            return
        entry_id = payload.get("entry_id")
        if isinstance(entry_id, str):
            self._target_entry_id = entry_id
        elif self._resolve_target_entry_id is not None:
            self._target_entry_id = self._resolve_target_entry_id()
        else:
            self._target_entry_id = None

    def _deliver_payload(self, payload: Mapping[str, Any]) -> None:
        self._update_target_entry_id(payload)
        digest = _payload_digest(payload)
        if digest == self._last_digest:
            return
        try:
            self._connection.send_message(websocket_api.event_message(self._msg_id, payload))
        except Exception:
            _LOGGER.debug(
                "Failed sending WS push payload for subscription %s",
                self._msg_id,
                exc_info=True,
            )
            return
        self._last_digest = digest

    def start(self) -> None:
        """Register unsubscribe hook, confirm subscription, and push initial payload."""
        # HA WS protocol requires registering unsubscribe and sending result before any event.
        if self._build_payload is not None:
            initial = self._build_payload()
            self._update_target_entry_id(initial)
            self._last_digest = _payload_digest(initial)
            self._unsub_dispatcher = async_dispatcher_connect(
                self._hass, SIGNAL_FRONTEND_UPDATE, self._on_signal
            )
            self._connection.subscriptions[self._msg_id] = self.unsubscribe
            self._connection.send_result(self._msg_id)
            self._connection.send_message(websocket_api.event_message(self._msg_id, initial))
            return

        self._unsub_dispatcher = async_dispatcher_connect(
            self._hass, SIGNAL_FRONTEND_UPDATE, self._on_signal
        )
        self._connection.subscriptions[self._msg_id] = self.unsubscribe
        self._connection.send_result(self._msg_id)
        self._inflight_task = self._hass.async_create_task(self._run_async_push())

    async def _run_async_push(self) -> None:
        assert self._async_build_payload is not None
        try:
            payload = await self._async_build_payload()
            if not self._active:
                return
            self._deliver_payload(payload)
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
    def _flush(self) -> None:
        self._pending_handle = None
        if not self._active:
            return
        if self._build_payload is not None:
            try:
                payload = self._build_payload()
            except Exception:
                _LOGGER.debug(
                    "Failed building WS push payload for subscription %s",
                    self._msg_id,
                    exc_info=True,
                )
                return
            self._deliver_payload(payload)
            return
        if self._inflight_task is not None and not self._inflight_task.done():
            # Serialize async builds to avoid out-of-order pushes; rerun once current finishes.
            self._rerun_requested = True
            return
        self._inflight_task = self._hass.async_create_task(self._run_async_push())

    @callback
    def _schedule_coalesced(self) -> None:
        if self._pending_handle is None and self._active:
            self._pending_handle = self._hass.loop.call_later(_COALESCE_DELAY_SECONDS, self._flush)

    @callback
    def _on_signal(
        self,
        updated_entry_id: str | None,
        topic: str = FRONTEND_TOPIC_ALL,
    ) -> None:
        if not _topic_matches(topic, self._topics):
            return
        # None on either side acts as a wildcard (global broadcast or unresolved growbox).
        if updated_entry_id is not None:
            if self._resolve_target_entry_ids is not None:
                if (
                    self._target_entry_ids is not None
                    and updated_entry_id not in self._target_entry_ids
                ):
                    return
            elif self._target_entry_id is not None and updated_entry_id != self._target_entry_id:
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
        if self._unsub_dispatcher is not None:
            self._unsub_dispatcher()
            self._unsub_dispatcher = None


def subscribe_widget_payload(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg_id: int,
    *,
    build_payload: Callable[[], Mapping[str, Any]] | None = None,
    async_build_payload: Callable[[], Awaitable[Mapping[str, Any]]] | None = None,
    topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS,
    on_non_tick_signal: Callable[[], None] | None = None,
    resolve_target_entry_id: Callable[[], str | None] | None = None,
    resolve_target_entry_ids: Callable[[], frozenset[str] | None] | None = None,
) -> None:
    """Subscribe a sync or async widget payload builder with coalescing and safe teardown."""
    _WidgetSubscription(
        hass,
        connection,
        msg_id,
        build_payload=build_payload,
        async_build_payload=async_build_payload,
        topics=topics,
        on_non_tick_signal=on_non_tick_signal,
        resolve_target_entry_id=resolve_target_entry_id,
        resolve_target_entry_ids=resolve_target_entry_ids,
    ).start()
