"""Unit tests for ``custom_components.kraut_control.frontend.subscriptions``."""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path
from types import MappingProxyType
from typing import Any, cast
from unittest.mock import PropertyMock, patch

import pytest
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import (
    DATA_DISPATCHER,
    async_dispatcher_connect,
    async_dispatcher_send,
)

from custom_components.kraut_control.frontend import subscriptions as subs
from custom_components.kraut_control.frontend.const import SIGNAL_FRONTEND_UPDATE
from custom_components.kraut_control.frontend.subscriptions import (
    ALL_SUBSCRIPTION_TOPICS,
    FRONTEND_TOPIC_ALL,
    FRONTEND_TOPIC_CONFIG,
    FRONTEND_TOPIC_JOURNAL,
    FRONTEND_TOPIC_TICK,
    FrontendUpdateTopic,
    _WidgetSubscription,
    async_notify_frontend_update,
    subscribe_widget_payload,
)

from ._helpers import FakeWsConnection


def _as_ws_conn(conn: FakeWsConnection) -> websocket_api.ActiveConnection:
    """Narrow ``FakeWsConnection`` to ``ActiveConnection`` for strict mypy checks."""
    return cast(websocket_api.ActiveConnection, conn)


async def _drain_loop(hass: HomeAssistant) -> None:
    """Yield across next-turn timers and background tasks without wall-clock sleeps."""
    for _ in range(3):
        await asyncio.sleep(0)
        await hass.async_block_till_done(wait_background_tasks=True)


def _dispatcher_listener_count(hass: HomeAssistant) -> int:
    """Return active HA dispatcher listener count for ``SIGNAL_FRONTEND_UPDATE``."""
    dispatchers = hass.data.get(DATA_DISPATCHER)
    if not isinstance(dispatchers, dict):
        return 0
    signal_listeners = dispatchers.get(SIGNAL_FRONTEND_UPDATE)
    return len(signal_listeners) if isinstance(signal_listeners, dict) else 0


def _stop_listener_count(hass: HomeAssistant) -> int:
    """Return active HA bus listener count for ``EVENT_HOMEASSISTANT_STOP``."""
    return hass.bus.async_listeners().get(EVENT_HOMEASSISTANT_STOP, 0)


def test_public_exports_and_immutable_constants() -> None:
    """Verify public ``__all__`` exports and immutable module constants."""
    assert set(subs.__all__) == {
        "ALL_SUBSCRIPTION_TOPICS",
        "FRONTEND_TOPIC_ALL",
        "FRONTEND_TOPIC_CONFIG",
        "FRONTEND_TOPIC_JOURNAL",
        "FRONTEND_TOPIC_TICK",
        "FrontendUpdateTopic",
        "MAX_SUBSCRIPTIONS_PER_CONNECTION",
        "async_notify_frontend_update",
        "subscribe_widget_payload",
    }
    assert subs.MAX_SUBSCRIPTIONS_PER_CONNECTION == 64
    assert isinstance(ALL_SUBSCRIPTION_TOPICS, frozenset)
    assert ALL_SUBSCRIPTION_TOPICS == frozenset({FRONTEND_TOPIC_TICK, FRONTEND_TOPIC_JOURNAL})
    assert isinstance(subs._TOPICS_BY_NAME, MappingProxyType)
    assert isinstance(subs._WILDCARD_TOPICS, frozenset)
    assert isinstance(subs._VOLATILE_CLOCK_KEYS, frozenset)
    assert subs._DEFAULT_COALESCE_DELAY_SECONDS > 0.0
    assert subs._DIGEST_SIZE_BYTES == 16


def test_normalize_topic_topics_and_topic_matching() -> None:
    """Topic normalization handles case/whitespace/invalid values and snapshots mutables."""
    assert subs._normalize_topic("tick") == FRONTEND_TOPIC_TICK
    assert subs._normalize_topic("  JOURNAL ") == FRONTEND_TOPIC_JOURNAL
    assert subs._normalize_topic("Config") == FRONTEND_TOPIC_CONFIG
    assert subs._normalize_topic("ALL") == FRONTEND_TOPIC_ALL
    for invalid in ("", "   ", "unknown", None, 42):
        assert subs._normalize_topic(invalid) is None

    mutable_topics: set[object] = {" tick ", "invalid", "JOURNAL", ""}
    normalized = subs._normalize_topics(mutable_topics)
    mutable_topics.clear()
    assert normalized == frozenset({FRONTEND_TOPIC_TICK, FRONTEND_TOPIC_JOURNAL})
    assert subs._normalize_topics(()) == frozenset()

    tick_only: frozenset[FrontendUpdateTopic] = frozenset({FRONTEND_TOPIC_TICK})
    assert subs._topic_matches("tick", tick_only) is True
    assert subs._topic_matches(" TICK ", tick_only) is True
    assert subs._topic_matches("all", tick_only) is True
    assert subs._topic_matches("config", tick_only) is True
    assert subs._topic_matches("journal", tick_only) is False
    assert subs._topic_matches("bogus", tick_only) is False
    assert subs._topic_matches("", tick_only) is False


def test_normalize_entry_ids_and_coalesce_delay_sanitization() -> None:
    """Entry ID normalization drops blanks and delay sanitization rejects non-finite inputs."""
    assert subs._normalize_entry_ids(None) is None
    assert subs._normalize_entry_ids(()) is None
    assert subs._normalize_entry_ids(["", "   "]) is None
    assert subs._normalize_entry_ids([" e1 ", "", "e2\t", "   "]) == frozenset({"e1", "e2"})

    assert subs._effective_coalesce_delay(0.0) == 0.0
    assert subs._effective_coalesce_delay(-0.0) == 0.0
    assert subs._effective_coalesce_delay(-3.5) == 0.0
    assert subs._effective_coalesce_delay(0.25) == 0.25
    assert subs._effective_coalesce_delay(1) == 1.0
    for bad_delay in (
        float("nan"),
        float("inf"),
        float("-inf"),
        True,
        False,
        None,
        "0.05",
    ):
        assert subs._effective_coalesce_delay(bad_delay) == subs._DEFAULT_COALESCE_DELAY_SECONDS


def test_payload_digest_ignores_volatile_clock_fields() -> None:
    """Wall-clock drift fields do not alter semantic payload digests."""
    base: dict[str, object] = {
        "entry_id": "box_1",
        "temp": 24.5,
        "captured_at": datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
        "path": Path("snap.jpg"),
        "server_now_utc": "2026-06-15T12:00:00+00:00",
        "server_local_minutes": 720.0,
        "minutes_until_transition": 180.0,
        "dark_intervals": [["2026-06-15T20:00:00Z", "2026-06-16T08:00:00Z"]],
    }
    drifted: dict[str, object] = {
        **base,
        "server_now_utc": "2026-06-15T12:01:00+00:00",
        "server_local_minutes": 721.0,
        "minutes_until_transition": 179.0,
        "dark_intervals": [["2026-06-15T20:01:00Z", "2026-06-16T08:01:00Z"]],
    }
    changed: dict[str, object] = {**base, "temp": 24.6}

    d_base = subs._payload_digest(base)
    assert len(d_base) == subs._DIGEST_SIZE_BYTES
    assert subs._payload_digest(drifted) == d_base
    assert subs._payload_digest(changed) != d_base


async def test_notify_frontend_update_validates_topic_and_entry_id(
    hass: HomeAssistant,
) -> None:
    """Valid notifications normalize whitespace/case; blank entry_id or bad topic fail closed."""
    received: list[tuple[str | None, str]] = []

    @callback
    def _record(entry_id: str | None, topic: str) -> None:
        received.append((entry_id, topic))

    unsub = async_dispatcher_connect(hass, SIGNAL_FRONTEND_UPDATE, _record)
    try:
        async_notify_frontend_update(hass)
        async_notify_frontend_update(
            hass,
            entry_id="  box_1  ",
            topic=cast(FrontendUpdateTopic, " Journal "),
        )
        # Blank entry_id and invalid/blank topics must fail closed without dispatching.
        async_notify_frontend_update(hass, entry_id="", topic=FRONTEND_TOPIC_TICK)
        async_notify_frontend_update(hass, entry_id="   ", topic=FRONTEND_TOPIC_CONFIG)
        async_notify_frontend_update(
            hass,
            entry_id="box_1",
            topic=cast(FrontendUpdateTopic, "bogus"),
        )
        async_notify_frontend_update(hass, topic=cast(FrontendUpdateTopic, "   "))
    finally:
        unsub()

    assert received == [
        (None, FRONTEND_TOPIC_ALL),
        ("box_1", FRONTEND_TOPIC_JOURNAL),
    ]


async def test_subscribe_requires_exactly_one_builder(hass: HomeAssistant) -> None:
    """Reject missing or duplicate sync+async payload builders before registering hooks."""
    conn = FakeWsConnection()
    base_stop_listeners = _stop_listener_count(hass)

    with pytest.raises(ValueError, match="Exactly one"):
        subscribe_widget_payload(hass, _as_ws_conn(conn), 1)

    async def _async_builder() -> dict[str, object]:
        return {"ok": True}

    with pytest.raises(ValueError, match="Exactly one"):
        subscribe_widget_payload(
            hass,
            _as_ws_conn(conn),
            2,
            build_payload=lambda: {"ok": True},
            async_build_payload=_async_builder,
        )

    assert conn.subscriptions == {}
    assert conn.results == []
    assert _dispatcher_listener_count(hass) == 0
    assert _stop_listener_count(hass) == base_stop_listeners


async def test_sync_subscription_coalesces_deduplicates_and_cleans_up(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Sync subscription follows WS order, coalesces bursts, deduplicates, and leaves zero leaks."""
    monkeypatch.setattr(subs, "_COALESCE_DELAY_SECONDS", 0.0)
    base_stop_listeners = _stop_listener_count(hass)
    state = {"seq": 1, "clock": "12:00"}
    builds = 0

    def _builder() -> dict[str, object]:
        nonlocal builds
        builds += 1
        return {
            "entry_id": "box_a",
            "seq": state["seq"],
            "server_now_utc": state["clock"],
        }

    conn = FakeWsConnection()
    sub = _WidgetSubscription(hass, _as_ws_conn(conn), 11, build_payload=_builder)
    sub.start()
    # Second start() is an idempotent no-op and must not duplicate listeners.
    sub.start()

    assert conn.events == ["result:11", "message:11"]
    assert builds == 1
    assert _dispatcher_listener_count(hass) == 1
    assert _stop_listener_count(hass) == base_stop_listeners + 1

    # Rapid burst coalesces into a single rebuild; volatile clock drift alone is suppressed.
    state["clock"] = "12:01"
    for _ in range(4):
        async_notify_frontend_update(hass, entry_id="box_a", topic=FRONTEND_TOPIC_TICK)
    assert sub._pending_handle is not None
    await _drain_loop(hass)
    assert builds == 2
    assert len(conn.messages) == 1

    # Semantic state change pushes a fresh event.
    state["seq"] = 2
    async_notify_frontend_update(hass, entry_id="box_a", topic=FRONTEND_TOPIC_TICK)
    await conn.wait_for_messages(2)
    await _drain_loop(hass)
    assert conn.messages[-1]["event"]["seq"] == 2

    # Unsubscribe cancels listeners cleanly; double unsubscribe & start/flush/schedule are no-ops.
    sub.unsubscribe()
    sub.unsubscribe()
    sub.start()
    sub._flush()
    sub._schedule_coalesced()
    assert sub._pending_handle is None
    assert _dispatcher_listener_count(hass) == 0
    assert _stop_listener_count(hass) == base_stop_listeners
    assert SIGNAL_FRONTEND_UPDATE not in hass.data.get(DATA_DISPATCHER, {})


async def test_duplicate_msg_id_and_send_result_failure_prevent_leaks(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Reusing a msg_id tears down the old hook; failed send_result rolls back cleanly."""
    monkeypatch.setattr(subs, "_COALESCE_DELAY_SECONDS", 0.0)
    base_stop_listeners = _stop_listener_count(hass)
    conn = FakeWsConnection()

    first_builds = 0
    second_builds = 0

    def _first() -> dict[str, object]:
        nonlocal first_builds
        first_builds += 1
        return {"entry_id": "box_1", "owner": "first", "n": first_builds}

    def _second() -> dict[str, object]:
        nonlocal second_builds
        second_builds += 1
        return {"entry_id": "box_1", "owner": "second", "n": second_builds}

    subscribe_widget_payload(hass, _as_ws_conn(conn), 42, build_payload=_first)
    async_notify_frontend_update(hass, entry_id="box_1", topic=FRONTEND_TOPIC_TICK)
    # Replace msg_id 42 while subscription 1 still has a pending timer.
    subscribe_widget_payload(hass, _as_ws_conn(conn), 42, build_payload=_second)
    await _drain_loop(hass)
    assert first_builds == 1
    assert second_builds == 1
    assert _dispatcher_listener_count(hass) == 1

    # Replacing a broken stale unsub callback isolates the error and still registers cleanly.
    def _broken_unsub() -> None:
        raise RuntimeError("stale unsub boom")

    conn.subscriptions[42]()
    conn.subscriptions[42] = _broken_unsub
    subscribe_widget_payload(hass, _as_ws_conn(conn), 42, build_payload=_second)
    assert _dispatcher_listener_count(hass) == 1
    conn.subscriptions[42]()
    assert _dispatcher_listener_count(hass) == 0
    assert _stop_listener_count(hass) == base_stop_listeners

    # Failing send_result rolls back subscriptions entry and both dispatcher + stop listeners.
    class _FailingResultConn(FakeWsConnection):
        def __init__(self, exc: BaseException) -> None:
            super().__init__()
            self._exc = exc

        def send_result(self, msg_id: int, result: Any = None) -> None:
            raise self._exc

    for exc in (RuntimeError("socket closed"), asyncio.CancelledError()):
        bad_conn = _FailingResultConn(exc)
        with pytest.raises(type(exc)):
            subscribe_widget_payload(
                hass,
                _as_ws_conn(bad_conn),
                99,
                build_payload=lambda: {"entry_id": "box_1"},
            )
        assert 99 not in bad_conn.subscriptions
        assert _dispatcher_listener_count(hass) == 0
        assert _stop_listener_count(hass) == base_stop_listeners


async def test_hass_stop_and_is_stopping_prevent_timer_and_task_leaks(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``EVENT_HOMEASSISTANT_STOP`` tears down timers/tasks; ``is_stopping`` skips startup."""
    monkeypatch.setattr(subs, "_COALESCE_DELAY_SECONDS", 60.0)
    base_stop_listeners = _stop_listener_count(hass)
    conn = FakeWsConnection()

    # 1) Sync subscription with a pending coalescing timer
    sync_calls = 0

    def _sync_builder() -> dict[str, object]:
        nonlocal sync_calls
        sync_calls += 1
        return {"entry_id": "box_1", "n": sync_calls}

    subscribe_widget_payload(hass, _as_ws_conn(conn), 51, build_payload=_sync_builder)
    async_notify_frontend_update(hass, entry_id="box_1", topic=FRONTEND_TOPIC_TICK)

    # 2) Async subscription with an in-flight awaiting task
    blocked = asyncio.Event()
    started = asyncio.Event()

    async def _blocking_builder() -> dict[str, object]:
        started.set()
        await blocked.wait()
        return {"entry_id": "box_1", "n": 1}

    subscribe_widget_payload(hass, _as_ws_conn(conn), 52, async_build_payload=_blocking_builder)
    await asyncio.wait_for(started.wait(), timeout=2.0)
    assert _dispatcher_listener_count(hass) == 2
    assert _stop_listener_count(hass) == base_stop_listeners + 2

    # Firing EVENT_HOMEASSISTANT_STOP cancels timers/tasks and disconnects listeners cleanly.
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await _drain_loop(hass)
    assert _dispatcher_listener_count(hass) == 0
    assert _stop_listener_count(hass) == 0
    assert sync_calls == 1
    assert [m["id"] for m in conn.messages] == [51]

    # Subsequent connection teardown invoking unsubscribe callbacks is a safe no-op.
    conn.subscriptions[51]()
    conn.subscriptions[52]()

    # Starting a subscription while hass.is_stopping is True must not connect any hooks.
    stop_conn = FakeWsConnection()
    builder_called = False

    def _should_not_run() -> dict[str, object]:
        nonlocal builder_called
        builder_called = True
        return {"entry_id": "box_1"}

    with patch.object(type(hass), "is_stopping", new_callable=PropertyMock, return_value=True):
        subscribe_widget_payload(hass, _as_ws_conn(stop_conn), 53, build_payload=_should_not_run)

    assert builder_called is False
    assert stop_conn.results == []
    assert stop_conn.subscriptions == {}
    assert _dispatcher_listener_count(hass) == 0
    assert _stop_listener_count(hass) == 0


async def test_entry_scoping_blank_signals_and_resolver_isolation(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Exercise single-entry, multi-entry, blank payload/signal IDs, and resolver errors."""
    monkeypatch.setattr(subs, "_COALESCE_DELAY_SECONDS", 0.0)

    # 1) Single-entry scoping: blank payload entry_id falls back to resolver; blank signals drop.
    resolved_id: str | None = "  box_a  "
    seq = 0
    non_tick_hits = 0

    def _single_builder() -> dict[str, object]:
        nonlocal seq
        seq += 1
        return {"entry_id": "   ", "seq": seq}

    def _on_non_tick() -> None:
        nonlocal non_tick_hits
        non_tick_hits += 1

    conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(conn),
        61,
        build_payload=_single_builder,
        on_non_tick_signal=_on_non_tick,
        resolve_target_entry_id=lambda: resolved_id,
    )
    assert len(conn.messages) == 1

    # Raw dispatcher edge cases: invalid topic, blank entry_id, wrong entry_id -> all ignored.
    async_dispatcher_send(hass, SIGNAL_FRONTEND_UPDATE, "box_a", "bogus")
    async_dispatcher_send(hass, SIGNAL_FRONTEND_UPDATE, "   ", FRONTEND_TOPIC_TICK)
    async_dispatcher_send(hass, SIGNAL_FRONTEND_UPDATE, "box_b", FRONTEND_TOPIC_TICK)
    await _drain_loop(hass)
    assert len(conn.messages) == 1
    assert non_tick_hits == 0

    # Trimmed matching entry_id with mixed-case " TICK " pushes without triggering non-tick hook.
    async_dispatcher_send(hass, SIGNAL_FRONTEND_UPDATE, " box_a ", " TICK ")
    await conn.wait_for_messages(2)
    assert non_tick_hits == 0

    # Global wildcard (None) matches and triggers non-tick hook on journal/config/all.
    async_notify_frontend_update(hass, entry_id=None, topic=FRONTEND_TOPIC_JOURNAL)
    await conn.wait_for_messages(3)
    assert non_tick_hits == 1
    conn.subscriptions[61]()

    # 2) Multi-entry scoping: blank/empty set collapses to wildcard; members filter siblings.
    members: frozenset[str] | None = frozenset({" box_1 ", "box_2", ""})
    multi_seq = 0

    def _multi_builder() -> dict[str, object]:
        nonlocal multi_seq
        multi_seq += 1
        return {"entry_id": "box_1", "seq": multi_seq}

    multi_conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(multi_conn),
        62,
        build_payload=_multi_builder,
        resolve_target_entry_ids=lambda: members,
    )
    assert len(multi_conn.messages) == 1
    async_notify_frontend_update(hass, entry_id="box_3", topic=FRONTEND_TOPIC_TICK)
    await _drain_loop(hass)
    assert len(multi_conn.messages) == 1
    async_notify_frontend_update(hass, entry_id="box_2", topic=FRONTEND_TOPIC_TICK)
    await multi_conn.wait_for_messages(2)

    # Empty/all-blank resolved set collapses to None (wildcard) so box_3 now matches.
    members = frozenset({"   "})
    async_notify_frontend_update(hass, entry_id="box_1", topic=FRONTEND_TOPIC_TICK)
    await multi_conn.wait_for_messages(3)
    async_notify_frontend_update(hass, entry_id="box_3", topic=FRONTEND_TOPIC_TICK)
    await multi_conn.wait_for_messages(4)
    multi_conn.subscriptions[62]()


async def test_resolver_and_callback_exception_isolation_and_cancelled_propagation(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Isolate regular callback errors while propagating ``asyncio.CancelledError``."""
    monkeypatch.setattr(subs, "_COALESCE_DELAY_SECONDS", 0.0)

    # 1) Failing entry_id and entry_ids resolvers fall back cleanly without breaking delivery.
    def _bad_single_resolver() -> str | None:
        raise RuntimeError("single resolver failed")

    def _bad_multi_resolver() -> frozenset[str] | None:
        raise RuntimeError("multi resolver failed")

    conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(conn),
        71,
        build_payload=lambda: {"found": False},
        resolve_target_entry_id=_bad_single_resolver,
    )
    subscribe_widget_payload(
        hass,
        _as_ws_conn(conn),
        72,
        build_payload=lambda: {"found": False},
        resolve_target_entry_ids=_bad_multi_resolver,
    )
    assert len(conn.messages) == 2
    conn.subscriptions[71]()
    conn.subscriptions[72]()

    # CancelledError from a resolver propagates instead of being swallowed.
    def _cancel_resolver() -> str | None:
        raise asyncio.CancelledError

    with pytest.raises(asyncio.CancelledError):
        subscribe_widget_payload(
            hass,
            _as_ws_conn(conn),
            73,
            build_payload=lambda: {"found": False},
            resolve_target_entry_id=_cancel_resolver,
        )

    # 2) on_non_tick_signal RuntimeError is isolated (push still schedules); CancelledError bubbles.
    seq = 0

    def _seq_builder() -> dict[str, object]:
        nonlocal seq
        seq += 1
        return {"entry_id": "box_1", "seq": seq}

    def _failing_non_tick() -> None:
        raise RuntimeError("cache hook failed")

    err_conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(err_conn),
        74,
        build_payload=_seq_builder,
        on_non_tick_signal=_failing_non_tick,
    )
    async_notify_frontend_update(hass, entry_id="box_1", topic=FRONTEND_TOPIC_JOURNAL)
    await err_conn.wait_for_messages(2)
    err_conn.subscriptions[74]()

    cancel_sub = _WidgetSubscription(
        hass,
        _as_ws_conn(err_conn),
        75,
        build_payload=_seq_builder,
        on_non_tick_signal=lambda: (_ for _ in ()).throw(asyncio.CancelledError()),
    )
    cancel_sub.start()
    with pytest.raises(asyncio.CancelledError):
        cancel_sub._on_signal("box_1", FRONTEND_TOPIC_JOURNAL)
    cancel_sub.unsubscribe()


async def test_digest_send_flush_and_unsub_error_isolation(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unhashable payloads, failing sends/builds, and failing unsub hooks isolate safely."""
    monkeypatch.setattr(subs, "_COALESCE_DELAY_SECONDS", 0.0)

    # 1) Unhashable mixed-key payload still delivers cleanly without crashing _deliver_payload.
    unhashable_conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(unhashable_conn),
        81,
        build_payload=lambda: {"entry_id": "box_1", "mixed": {1: "a", "b": 2}},
    )
    assert len(unhashable_conn.messages) == 1
    unhashable_conn.subscriptions[81]()

    # 2) Initial sync send_message error is isolated and leaves _last_digest unset for retry.
    class _FlakySendConn(FakeWsConnection):
        def __init__(self) -> None:
            super().__init__()
            self.should_fail = True

        def send_message(self, msg: dict[str, Any]) -> None:
            if self.should_fail:
                raise RuntimeError("transient write failure")
            super().send_message(msg)

    flaky_conn = _FlakySendConn()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(flaky_conn),
        82,
        build_payload=lambda: {"entry_id": "box_1", "value": 1},
    )
    assert flaky_conn.messages == []
    flaky_conn.should_fail = False
    async_notify_frontend_update(hass, entry_id="box_1", topic=FRONTEND_TOPIC_TICK)
    await flaky_conn.wait_for_messages(1)
    assert flaky_conn.messages[0]["event"]["value"] == 1
    flaky_conn.subscriptions[82]()

    # 3) Sync _flush isolates RuntimeError and propagates CancelledError.
    flush_conn = FakeWsConnection()
    fail_mode: str | None = None

    def _mode_builder() -> dict[str, object]:
        if fail_mode == "runtime":
            raise RuntimeError("build failed")
        if fail_mode == "cancel":
            raise asyncio.CancelledError
        return {"entry_id": "box_1", "mode": fail_mode}

    flush_sub = _WidgetSubscription(hass, _as_ws_conn(flush_conn), 83, build_payload=_mode_builder)
    flush_sub.start()
    fail_mode = "runtime"
    flush_sub._flush()
    assert len(flush_conn.messages) == 1
    fail_mode = "cancel"
    with pytest.raises(asyncio.CancelledError):
        flush_sub._flush()

    # 4) If dispatcher unsub raises RuntimeError, shutdown unsub STILL executes cleanly.
    stop_called = False
    real_stop_unsub = flush_sub._unsub_stop
    assert real_stop_unsub is not None

    def _wrapped_stop_unsub() -> None:
        nonlocal stop_called
        stop_called = True
        real_stop_unsub()

    real_disp_unsub = flush_sub._unsub_dispatcher
    assert real_disp_unsub is not None

    def _failing_disp_unsub() -> None:
        real_disp_unsub()
        raise RuntimeError("dispatcher unsub error")

    flush_sub._unsub_dispatcher = _failing_disp_unsub
    flush_sub._unsub_stop = _wrapped_stop_unsub
    flush_sub.unsubscribe()
    assert stop_called is True
    assert _dispatcher_listener_count(hass) == 0


async def test_send_message_and_unsub_propagate_cancelled_error(
    hass: HomeAssistant,
) -> None:
    """``CancelledError`` from ``send_message`` or unsub hooks propagates cleanly."""

    class _CancelSendConn(FakeWsConnection):
        def send_message(self, msg: dict[str, Any]) -> None:
            raise asyncio.CancelledError

    cancel_send_conn = _CancelSendConn()
    with pytest.raises(asyncio.CancelledError):
        subscribe_widget_payload(
            hass,
            _as_ws_conn(cancel_send_conn),
            84,
            build_payload=lambda: {"entry_id": "box_1"},
        )
    cancel_send_conn.subscriptions[84]()

    cancel_unsub_conn = FakeWsConnection()
    cancel_unsub_sub = _WidgetSubscription(
        hass,
        _as_ws_conn(cancel_unsub_conn),
        85,
        build_payload=lambda: {"entry_id": "box_1"},
    )
    cancel_unsub_sub.start()
    real_disp = cancel_unsub_sub._unsub_dispatcher
    assert real_disp is not None

    def _cancel_disp_unsub() -> None:
        real_disp()
        raise asyncio.CancelledError

    cancel_unsub_sub._unsub_dispatcher = _cancel_disp_unsub
    with pytest.raises(asyncio.CancelledError):
        cancel_unsub_sub.unsubscribe()
    cancel_unsub_sub.unsubscribe()
    assert _dispatcher_listener_count(hass) == 0


async def test_async_subscription_eager_rerun_cancel_and_mid_dispatch_unsubscribe(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Cover eager completion, suspended rerun/cancel, self-unsub, and mid-dispatch unsub."""
    monkeypatch.setattr(subs, "_COALESCE_DELAY_SECONDS", 0.0)

    # 1) Non-suspending async builder completes eagerly and leaves _inflight_task None.
    eager_conn = FakeWsConnection()
    eager_calls = 0

    async def _eager_builder() -> dict[str, object]:
        nonlocal eager_calls
        eager_calls += 1
        return {"entry_id": "box_e", "n": eager_calls}

    eager_sub = _WidgetSubscription(
        hass,
        _as_ws_conn(eager_conn),
        91,
        async_build_payload=_eager_builder,
    )
    eager_sub.start()
    assert eager_conn.events[:2] == ["result:91", "message:91"]
    assert eager_sub._inflight_task is None
    eager_sub.unsubscribe()

    # 2) Suspending async builder: tracks _inflight_task, serializes rerun, handles errors.
    gate = asyncio.Event()
    started = asyncio.Event()
    calls = 0
    susp_conn = FakeWsConnection()

    async def _suspending_builder() -> dict[str, object]:
        nonlocal calls
        calls += 1
        if calls == 1:
            started.set()
            await gate.wait()
            raise RuntimeError("transient async error")
        return {"entry_id": "box_s", "n": calls}

    susp_sub = _WidgetSubscription(
        hass,
        _as_ws_conn(susp_conn),
        92,
        async_build_payload=_suspending_builder,
        resolve_target_entry_id=lambda: "box_s",
    )
    susp_sub.start()
    await asyncio.wait_for(started.wait(), timeout=2.0)
    assert susp_sub._inflight_task is not None
    flushed = asyncio.Event()
    real_flush = susp_sub._flush

    def _spy_flush() -> None:
        real_flush()
        flushed.set()

    with patch.object(susp_sub, "_flush", side_effect=_spy_flush):
        async_notify_frontend_update(hass, entry_id="box_s", topic=FRONTEND_TOPIC_TICK)
        await asyncio.wait_for(flushed.wait(), timeout=2.0)
    assert susp_sub._rerun_requested is True
    gate.set()
    await susp_conn.wait_for_messages(1)
    await _drain_loop(hass)
    assert susp_conn.messages[0]["event"]["n"] == 2
    assert susp_sub._inflight_task is None
    susp_sub.unsubscribe()

    # 2b) Unsubscribing while suspended with a pending rerun cancels task and never reruns.
    cancel_gate = asyncio.Event()
    cancel_started = asyncio.Event()
    cancel_calls = 0
    cancel_conn = FakeWsConnection()

    async def _cancel_builder() -> dict[str, object]:
        nonlocal cancel_calls
        cancel_calls += 1
        cancel_started.set()
        await cancel_gate.wait()
        return {"entry_id": "box_c", "n": cancel_calls}

    cancel_sub = _WidgetSubscription(
        hass,
        _as_ws_conn(cancel_conn),
        96,
        async_build_payload=_cancel_builder,
        resolve_target_entry_id=lambda: "box_c",
    )
    cancel_sub.start()
    await asyncio.wait_for(cancel_started.wait(), timeout=2.0)
    cancel_sub._flush()
    assert cancel_sub._rerun_requested is True
    cancel_sub.unsubscribe()
    await _drain_loop(hass)
    assert cancel_calls == 1
    assert cancel_conn.messages == []
    assert cancel_sub._pending_handle is None

    # 3) Builder that unsubscribes itself before returning must not deliver a payload.
    self_unsub_conn = FakeWsConnection()
    self_sub: _WidgetSubscription

    async def _unsubscribing_builder() -> Mapping[str, object]:
        await asyncio.sleep(0)
        self_sub.unsubscribe()
        return {"entry_id": "box_u", "n": 1}

    self_sub = _WidgetSubscription(
        hass,
        _as_ws_conn(self_unsub_conn),
        93,
        async_build_payload=_unsubscribing_builder,
    )
    self_sub.start()
    await _drain_loop(hass)
    assert self_unsub_conn.messages == []
    assert _dispatcher_listener_count(hass) == 0

    # 4) Mid-dispatch unsubscribe race: listener registered before sub unsubscribes it in same turn.
    race_conn = FakeWsConnection()
    non_tick_ran = False
    target_sub: _WidgetSubscription | None = None

    @callback
    def _unsubscribe_peer(_entry_id: str | None, _topic: str) -> None:
        if target_sub is not None:
            target_sub.unsubscribe()

    unsub_peer = async_dispatcher_connect(hass, SIGNAL_FRONTEND_UPDATE, _unsubscribe_peer)
    try:

        def _mark_non_tick() -> None:
            nonlocal non_tick_ran
            non_tick_ran = True

        target_sub = _WidgetSubscription(
            hass,
            _as_ws_conn(race_conn),
            94,
            build_payload=lambda: {"entry_id": "box_r"},
            on_non_tick_signal=_mark_non_tick,
        )
        target_sub.start()
        async_notify_frontend_update(hass, entry_id="box_r", topic=FRONTEND_TOPIC_JOURNAL)
        await _drain_loop(hass)
        assert non_tick_ran is False
        assert target_sub._pending_handle is None
    finally:
        unsub_peer()


async def test_schedule_coalesced_sanitizes_bad_module_delay(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Non-finite or negative ``_COALESCE_DELAY_SECONDS`` never pass bad delays to the loop."""
    conn = FakeWsConnection()
    recorded_delays: list[float] = []
    real_call_later = hass.loop.call_later

    def _spy_call_later(delay: float, cb: Any, *args: Any) -> asyncio.TimerHandle:
        recorded_delays.append(delay)
        return real_call_later(0.0, cb, *args)

    sub = _WidgetSubscription(
        hass,
        _as_ws_conn(conn),
        95,
        build_payload=lambda: {"entry_id": "box_d"},
    )
    sub.start()
    try:
        with patch.object(hass.loop, "call_later", side_effect=_spy_call_later):
            for bad_delay in (float("nan"), float("inf"), -2.5):
                monkeypatch.setattr(subs, "_COALESCE_DELAY_SECONDS", bad_delay)
                async_notify_frontend_update(hass, entry_id="box_d", topic=FRONTEND_TOPIC_TICK)
                await _drain_loop(hass)
    finally:
        sub.unsubscribe()

    assert recorded_delays == [
        subs._DEFAULT_COALESCE_DELAY_SECONDS,
        subs._DEFAULT_COALESCE_DELAY_SECONDS,
        0.0,
    ]
