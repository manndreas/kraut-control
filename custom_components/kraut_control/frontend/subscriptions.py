"""Home Assistant WebSocket push subscriptions for reactive KrautControl cards."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import Awaitable, Callable, Iterable, Mapping
from types import MappingProxyType
from typing import Any, Final, Literal
from weakref import WeakKeyDictionary

from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.helpers.typing import NoEventData

from ..coercion import is_finite_number, opt_str
from .const import SIGNAL_FRONTEND_UPDATE

__all__ = [
    "ALL_SUBSCRIPTION_TOPICS",
    "FRONTEND_TOPIC_ACTIVITY",
    "FRONTEND_TOPIC_ACTIVITY_MARKER",
    "FRONTEND_TOPIC_ALL",
    "FRONTEND_TOPIC_CONFIG",
    "FRONTEND_TOPIC_JOURNAL",
    "FRONTEND_TOPIC_TICK",
    "MAX_SUBSCRIPTIONS_PER_CONNECTION",
    "FrontendUpdateTopic",
    "async_notify_frontend_update",
    "subscribe_widget_payload",
]

_LOGGER: Final = logging.getLogger(__name__)
_DEFAULT_COALESCE_DELAY_SECONDS: Final[float] = 0.05
# Coalesce rapid multi-entity dispatcher bursts into one WS payload build/push.
# Module-level float so tests can set 0.0 for deterministic next-turn flushes.
_COALESCE_DELAY_SECONDS: float = _DEFAULT_COALESCE_DELAY_SECONDS
_DIGEST_SIZE_BYTES: Final[int] = 16
# Bound per-connection push subscriptions to prevent unbounded listener fan-out.
MAX_SUBSCRIPTIONS_PER_CONNECTION: Final = 64

# Track active KrautControl subscriptions per connection without keeping closed
# connections alive. HA's ActiveConnection uses __slots__ without __weakref__,
# so non-weakrefable connections fall back to id(connection) (cleaned on unsubscribe).
_ACTIVE_SUBSCRIPTIONS_WEAK: WeakKeyDictionary[Any, int] = WeakKeyDictionary()
_ACTIVE_SUBSCRIPTIONS_BY_ID: dict[int, int] = {}


def _active_subscription_count(connection: websocket_api.ActiveConnection) -> int:
    try:
        return _ACTIVE_SUBSCRIPTIONS_WEAK.get(connection, 0)
    except TypeError:
        return _ACTIVE_SUBSCRIPTIONS_BY_ID.get(id(connection), 0)


def _increment_subscription_count(connection: websocket_api.ActiveConnection) -> None:
    try:
        _ACTIVE_SUBSCRIPTIONS_WEAK[connection] = _ACTIVE_SUBSCRIPTIONS_WEAK.get(connection, 0) + 1
    except TypeError:
        conn_id = id(connection)
        _ACTIVE_SUBSCRIPTIONS_BY_ID[conn_id] = _ACTIVE_SUBSCRIPTIONS_BY_ID.get(conn_id, 0) + 1


def _decrement_subscription_count(connection: websocket_api.ActiveConnection) -> None:
    try:
        current = _ACTIVE_SUBSCRIPTIONS_WEAK.get(connection, 0)
        if current <= 1:
            _ACTIVE_SUBSCRIPTIONS_WEAK.pop(connection, None)
        else:
            _ACTIVE_SUBSCRIPTIONS_WEAK[connection] = current - 1
    except TypeError:
        conn_id = id(connection)
        current = _ACTIVE_SUBSCRIPTIONS_BY_ID.get(conn_id, 0)
        if current <= 1:
            _ACTIVE_SUBSCRIPTIONS_BY_ID.pop(conn_id, None)
        else:
            _ACTIVE_SUBSCRIPTIONS_BY_ID[conn_id] = current - 1


type FrontendUpdateTopic = Literal[
    "all",
    "tick",
    "journal",
    "config",
    "activity",
    "activity_marker",
]

FRONTEND_TOPIC_ALL: Final[FrontendUpdateTopic] = "all"
FRONTEND_TOPIC_TICK: Final[FrontendUpdateTopic] = "tick"
FRONTEND_TOPIC_JOURNAL: Final[FrontendUpdateTopic] = "journal"
FRONTEND_TOPIC_CONFIG: Final[FrontendUpdateTopic] = "config"
FRONTEND_TOPIC_ACTIVITY: Final[FrontendUpdateTopic] = "activity"
FRONTEND_TOPIC_ACTIVITY_MARKER: Final[FrontendUpdateTopic] = "activity_marker"
ALL_SUBSCRIPTION_TOPICS: Final[frozenset[FrontendUpdateTopic]] = frozenset(
    {FRONTEND_TOPIC_TICK, FRONTEND_TOPIC_JOURNAL}
)
_TOPICS_BY_NAME: Final[Mapping[str, FrontendUpdateTopic]] = MappingProxyType(
    {
        FRONTEND_TOPIC_ALL: FRONTEND_TOPIC_ALL,
        FRONTEND_TOPIC_TICK: FRONTEND_TOPIC_TICK,
        FRONTEND_TOPIC_JOURNAL: FRONTEND_TOPIC_JOURNAL,
        FRONTEND_TOPIC_CONFIG: FRONTEND_TOPIC_CONFIG,
        FRONTEND_TOPIC_ACTIVITY: FRONTEND_TOPIC_ACTIVITY,
        FRONTEND_TOPIC_ACTIVITY_MARKER: FRONTEND_TOPIC_ACTIVITY_MARKER,
    }
)
_WILDCARD_TOPICS: Final[frozenset[FrontendUpdateTopic]] = frozenset(
    {FRONTEND_TOPIC_ALL, FRONTEND_TOPIC_CONFIG}
)
# Pure wall-clock fields whose value drifts every tick even when no domain state changed.
_VOLATILE_CLOCK_KEYS: Final[frozenset[str]] = frozenset(
    {
        "server_now_utc",
        "server_local_minutes",
        "minutes_until_transition",
        "dark_intervals",
    }
)


def _normalize_topic(topic: object) -> FrontendUpdateTopic | None:
    """Return a canonical ``FrontendUpdateTopic`` or ``None`` on invalid/blank input."""
    cleaned = opt_str(topic)
    return _TOPICS_BY_NAME.get(cleaned.lower()) if cleaned is not None else None


def _normalize_topics(topics: Iterable[object]) -> frozenset[FrontendUpdateTopic]:
    """Snapshot subscribed topics into an immutable frozenset of canonical topic literals."""
    return frozenset(
        normalized for topic in topics if (normalized := _normalize_topic(topic)) is not None
    )


def _normalize_entry_ids(raw_ids: Iterable[str] | None) -> frozenset[str] | None:
    """Return a non-empty frozenset of trimmed non-blank entry IDs, or ``None``."""
    if raw_ids is None:
        return None
    cleaned = frozenset(item for raw in raw_ids if (item := opt_str(raw)) is not None)
    return cleaned or None


def _effective_coalesce_delay(delay: object) -> float:
    """Return a finite non-negative coalesce delay, falling back on non-finite values."""
    if not is_finite_number(delay):
        return _DEFAULT_COALESCE_DELAY_SECONDS
    seconds = float(delay)
    return 0.0 if seconds <= 0.0 else seconds


def _hash_json(obj: object) -> bytes:
    encoded = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.blake2b(encoded, digest_size=_DIGEST_SIZE_BYTES).digest()


def _payload_digest(payload: Mapping[str, object]) -> bytes:
    """Hash semantic payload content while ignoring per-tick wall-clock drift fields."""
    semantic = {k: v for k, v in payload.items() if k not in _VOLATILE_CLOCK_KEYS}
    return _hash_json(semantic)


def _topic_matches(topic: str, subscribed_topics: frozenset[FrontendUpdateTopic]) -> bool:
    normalized = _normalize_topic(topic)
    return normalized is not None and (
        normalized in _WILDCARD_TOPICS or normalized in subscribed_topics
    )


@callback
def async_notify_frontend_update(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    topic: FrontendUpdateTopic = FRONTEND_TOPIC_ALL,
) -> None:
    """Broadcast a lightweight topic-scoped frontend-update signal to subscribed WS clients."""
    normalized_topic = _normalize_topic(topic)
    if normalized_topic is None:
        _LOGGER.debug("Ignoring frontend update notification with invalid topic %r", topic)
        return
    clean_entry_id: str | None = None
    if entry_id is not None:
        clean_entry_id = opt_str(entry_id)
        if clean_entry_id is None:
            # Fail closed on explicit blank entry_ids instead of broadening into a global broadcast.
            _LOGGER.debug("Ignoring frontend update notification with blank entry_id")
            return
    async_dispatcher_send(hass, SIGNAL_FRONTEND_UPDATE, clean_entry_id, normalized_topic)


class _WidgetSubscription:
    """Coalesced sync/async push subscription with deduplication and safe disconnect teardown."""

    def __init__(
        self,
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg_id: int,
        *,
        build_payload: Callable[[], Mapping[str, object]] | None = None,
        async_build_payload: Callable[[], Awaitable[Mapping[str, object]]] | None = None,
        topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS,
        on_non_tick_signal: Callable[[], None] | None = None,
        resolve_target_entry_id: Callable[[], str | None] | None = None,
        resolve_target_entry_ids: Callable[[], frozenset[str] | None] | None = None,
        is_authorized: Callable[[], bool] | None = None,
    ) -> None:
        if (build_payload is None) == (async_build_payload is None):
            raise ValueError("Exactly one of build_payload or async_build_payload must be provided")
        self._hass = hass
        self._connection = connection
        self._msg_id = msg_id
        self._build_payload = build_payload
        self._async_build_payload = async_build_payload
        self._topics = _normalize_topics(topics)
        self._on_non_tick_signal = on_non_tick_signal
        self._resolve_target_entry_id = resolve_target_entry_id
        self._resolve_target_entry_ids = resolve_target_entry_ids
        self._is_authorized = is_authorized
        # Populate target entry scope upfront so signals arriving during initial build
        # are already scoped instead of acting as an unintended wildcard.
        self._target_entry_id: str | None = (
            self._resolve_entry_id() if resolve_target_entry_ids is None else None
        )
        self._target_entry_ids: frozenset[str] | None = self._resolve_entry_ids()
        self._last_digest: bytes | None = None
        self._pending_handle: asyncio.TimerHandle | None = None
        self._inflight_task: asyncio.Task[None] | None = None
        self._rerun_requested = False
        self._started = False
        self._active = True
        self._counted = False
        self._unsub_dispatcher: Callable[[], None] | None = None
        self._unsub_stop: Callable[[], None] | None = None

    def _resolve_entry_id(self) -> str | None:
        if self._resolve_target_entry_id is None:
            return None
        try:
            return opt_str(self._resolve_target_entry_id())
        except Exception:
            _LOGGER.debug(
                "Failed resolving target entry_id for subscription %s",
                self._msg_id,
                exc_info=True,
            )
            return None

    def _resolve_entry_ids(self) -> frozenset[str] | None:
        if self._resolve_target_entry_ids is None:
            return None
        try:
            return _normalize_entry_ids(self._resolve_target_entry_ids())
        except Exception:
            _LOGGER.debug(
                "Failed resolving target entry_ids for subscription %s",
                self._msg_id,
                exc_info=True,
            )
            return None

    def _update_target_entry_id(self, payload: Mapping[str, object]) -> None:
        if self._resolve_target_entry_ids is not None:
            # Multi-entry scopes (e.g. shared Lung Room) resolve dynamically from live members
            # so a single payload["entry_id"] never clobbers sibling tent pushes.
            self._target_entry_ids = self._resolve_entry_ids()
            return
        entry_id = opt_str(payload.get("entry_id"))
        if entry_id is not None:
            self._target_entry_id = entry_id
            return
        self._target_entry_id = self._resolve_entry_id()

    def _deliver_payload(self, payload: Mapping[str, object]) -> None:
        if not self._active:
            return
        self._update_target_entry_id(payload)
        try:
            digest: bytes | None = _payload_digest(payload)
        except Exception:
            _LOGGER.debug(
                "Failed hashing WS push payload for subscription %s",
                self._msg_id,
                exc_info=True,
            )
            digest = None
        if digest is not None and digest == self._last_digest:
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

    def _safe_call_unsub(self, unsub: Callable[[], None], label: str) -> None:
        try:
            unsub()
        except Exception:
            _LOGGER.debug(
                "Failed disconnecting %s listener for subscription %s",
                label,
                self._msg_id,
                exc_info=True,
            )

    def _connect_and_register(self) -> None:
        """Connect dispatcher/shutdown hooks, replace stale msg_id hooks, and send result."""
        # Tear down any stale registration sharing this msg_id before replacing it so
        # its dispatcher listener and coalescing timer are never orphaned.
        existing_unsub = self._connection.subscriptions.get(self._msg_id)
        if existing_unsub is not None:
            self._safe_call_unsub(existing_unsub, "previous subscription")
        self._started = True
        self._unsub_dispatcher = async_dispatcher_connect(
            self._hass, SIGNAL_FRONTEND_UPDATE, self._on_signal
        )
        self._unsub_stop = self._hass.bus.async_listen_once(
            EVENT_HOMEASSISTANT_STOP, self._on_hass_stop
        )
        _increment_subscription_count(self._connection)
        self._counted = True
        self._connection.subscriptions[self._msg_id] = self.unsubscribe
        try:
            self._connection.send_result(self._msg_id)
        except BaseException:
            self._connection.subscriptions.pop(self._msg_id, None)
            self.unsubscribe()
            raise

    def _start_async_push(self) -> None:
        task = self._hass.async_create_task(
            self._run_async_push(),
            name=f"kraut_control_ws_push_{self._msg_id}",
        )
        # With HA eager_start=True, a non-suspending coroutine completes (and clears
        # _inflight_task in its finally block) before async_create_task() returns.
        if not task.done():
            self._inflight_task = task

    def start(self) -> None:
        """Register unsubscribe hook, confirm subscription, and push initial payload."""
        if not self._active or self._started:
            return
        if self._hass.is_stopping:
            self._active = False
            return
        # HA WS protocol requires registering unsubscribe and sending result before any event.
        if self._build_payload is not None:
            initial = self._build_payload()
            self._connect_and_register()
            self._deliver_payload(initial)
            return

        self._connect_and_register()
        self._start_async_push()

    async def _run_async_push(self) -> None:
        assert self._async_build_payload is not None
        try:
            payload = await self._async_build_payload()
        except asyncio.CancelledError:
            raise
        except Exception:
            _LOGGER.debug(
                "Failed building async WS push payload for subscription %s",
                self._msg_id,
                exc_info=True,
            )
        else:
            self._deliver_payload(payload)
        finally:
            if self._inflight_task is asyncio.current_task():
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
        if self._is_authorized is not None and not self._is_authorized():
            # Tear down admin-only streams immediately if permissions were revoked mid-session.
            self._connection.subscriptions.pop(self._msg_id, None)
            self.unsubscribe()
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
        if self._inflight_task is not None:
            # Serialize async builds to avoid out-of-order pushes; rerun once current finishes.
            self._rerun_requested = True
            return
        self._start_async_push()

    @callback
    def _schedule_coalesced(self) -> None:
        if self._pending_handle is None and self._active:
            delay = _effective_coalesce_delay(_COALESCE_DELAY_SECONDS)
            self._pending_handle = self._hass.loop.call_later(delay, self._flush)

    def _matches_entry_scope(self, updated_entry_id: str | None) -> bool:
        """Return True when ``updated_entry_id`` matches this subscription's entry scope."""
        # None on either side acts as a wildcard (global broadcast or unresolved growbox).
        if updated_entry_id is None:
            return True
        clean_entry_id = opt_str(updated_entry_id)
        if clean_entry_id is None:
            # Fail closed on non-None blank IDs rather than broadening into a wildcard.
            return False
        if self._resolve_target_entry_ids is not None:
            return self._target_entry_ids is None or clean_entry_id in self._target_entry_ids
        return self._target_entry_id is None or clean_entry_id == self._target_entry_id

    @callback
    def _on_signal(
        self,
        updated_entry_id: str | None,
        topic: str = FRONTEND_TOPIC_ALL,
    ) -> None:
        if not self._active:
            return
        normalized_topic = _normalize_topic(topic)
        if normalized_topic is None or not _topic_matches(normalized_topic, self._topics):
            return
        if not self._matches_entry_scope(updated_entry_id):
            return
        if normalized_topic != FRONTEND_TOPIC_TICK and self._on_non_tick_signal is not None:
            try:
                self._on_non_tick_signal()
            except Exception:
                _LOGGER.debug(
                    "Failed running non-tick callback for subscription %s",
                    self._msg_id,
                    exc_info=True,
                )
        self._schedule_coalesced()

    @callback
    def _on_hass_stop(self, _event: Event[NoEventData]) -> None:
        """Tear down active timers, tasks, and listeners on Home Assistant shutdown."""
        # HA's one-time bus listener removes itself before invoking this callback.
        self._unsub_stop = None
        self.unsubscribe()

    @callback
    def unsubscribe(self) -> None:
        """Cancel pending timers/tasks and disconnect listeners idempotently."""
        self._active = False
        self._rerun_requested = False
        if self._counted:
            self._counted = False
            _decrement_subscription_count(self._connection)
        if self._pending_handle is not None:
            self._pending_handle.cancel()
            self._pending_handle = None
        if self._inflight_task is not None:
            self._inflight_task.cancel()
            self._inflight_task = None
        if self._unsub_dispatcher is not None:
            unsub_dispatcher = self._unsub_dispatcher
            self._unsub_dispatcher = None
            self._safe_call_unsub(unsub_dispatcher, "dispatcher")
        if self._unsub_stop is not None:
            unsub_stop = self._unsub_stop
            self._unsub_stop = None
            self._safe_call_unsub(unsub_stop, "shutdown")


@callback
def subscribe_widget_payload(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg_id: int,
    *,
    build_payload: Callable[[], Mapping[str, object]] | None = None,
    async_build_payload: Callable[[], Awaitable[Mapping[str, object]]] | None = None,
    topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS,
    on_non_tick_signal: Callable[[], None] | None = None,
    resolve_target_entry_id: Callable[[], str | None] | None = None,
    resolve_target_entry_ids: Callable[[], frozenset[str] | None] | None = None,
    is_authorized: Callable[[], bool] | None = None,
) -> None:
    """Subscribe a sync or async widget payload builder with coalescing and safe teardown."""
    if (
        msg_id not in connection.subscriptions
        and _active_subscription_count(connection) >= MAX_SUBSCRIPTIONS_PER_CONNECTION
    ):
        connection.send_error(
            msg_id,
            "too_many_subscriptions",
            "Maximum KrautControl subscriptions per connection reached.",
        )
        return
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
        is_authorized=is_authorized,
    ).start()
