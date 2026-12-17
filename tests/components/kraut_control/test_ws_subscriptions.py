"""Tests for Home Assistant WebSocket push subscriptions in KrautControl."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
    WS_TYPE_SUBSCRIBE_JOURNAL,
    WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
    WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
)
from custom_components.kraut_control.frontend import async_notify_frontend_update

from ._helpers import create_tent


class _FakeWsConnection:
    """In-memory stand-in for ``websocket_api.ActiveConnection`` (no TCP socket required)."""

    def __init__(self) -> None:
        self.messages: list[dict[str, Any]] = []
        self.results: list[tuple[int, Any]] = []
        self.subscriptions: dict[int, Callable[[], None]] = {}

    def send_message(self, msg: dict[str, Any]) -> None:
        self.messages.append(msg)

    def send_result(self, msg_id: int, result: Any = None) -> None:
        self.results.append((msg_id, result))


async def test_ws_push_subscriptions_deliver_initial_coalesced_and_filtered_updates(
    hass: HomeAssistant,
) -> None:
    """Verify all 4 subscribe_* WS commands push initial + live updates and clean up."""
    entry1 = await create_tent(hass, "Push Tent A", with_uis=True)
    entry2 = await create_tent(hass, "Push Tent B")

    ws_handlers = hass.data["websocket_api"]
    conn = _FakeWsConnection()

    # 1) Subscribe to all 4 reactive widget streams for Tent A (validating schemas too)
    streams: tuple[tuple[int, str, dict[str, Any]], ...] = (
        (1, WS_TYPE_SUBSCRIBE_NAV_SUMMARY, {}),
        (2, WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW, {"scope": "tent"}),
        (3, WS_TYPE_SUBSCRIBE_JOURNAL, {}),
        (4, WS_TYPE_SUBSCRIBE_LIGHT_CYCLE, {}),
    )
    for msg_id, ws_type, extra in streams:
        handler, schema = ws_handlers[ws_type]
        raw_msg = {
            "id": msg_id,
            "type": ws_type,
            "growbox": entry1.title,
            "language": "en",
            **extra,
        }
        validated = schema(raw_msg)
        handler(hass, conn, validated)

    assert len(conn.results) == 4
    assert len(conn.messages) == 4
    assert set(conn.subscriptions.keys()) == {1, 2, 3, 4}
    for msg in conn.messages:
        assert msg["type"] == "event"
        assert msg["event"]["found"] is True
        assert msg["event"]["entry_id"] == entry1.entry_id

    conn.messages.clear()

    # 2) Updates for another tent (Tent B) must be ignored by Tent A's subscriptions
    async_notify_frontend_update(hass, entry_id=entry2.entry_id)
    await asyncio.sleep(0.08)
    assert conn.messages == []

    # 3) Burst of updates for Tent A coalesces into one push per subscription
    coord1 = entry1.runtime_data.coordinator
    await coord1.async_add_journal_entry(text="Push note", category="note")
    async_notify_frontend_update(hass, entry_id=entry1.entry_id)
    async_notify_frontend_update(hass, entry_id=entry1.entry_id)
    await asyncio.sleep(0.08)

    pushed_by_id = {m["id"]: m["event"] for m in conn.messages}
    assert set(pushed_by_id.keys()) == {1, 2, 3, 4}
    assert pushed_by_id[1]["journal_count"] == 1
    assert pushed_by_id[3]["runs"][0]["journal_count"] == 1
    conn.messages.clear()

    # 4) Unsubscribing while a debounced timer is pending cancels cleanly without leaks
    async_notify_frontend_update(hass, entry_id=entry1.entry_id)
    for unsub in list(conn.subscriptions.values()):
        unsub()
    await asyncio.sleep(0.08)
    assert conn.messages == []


async def test_ws_subscription_not_found_and_global_broadcast(
    hass: HomeAssistant,
) -> None:
    """Subscription targeting a not-yet-created box resolves once it appears on broadcast."""
    # Ensure frontend is set up via a first tent, then subscribe to a nonexistent name
    await create_tent(hass, "Existing Tent")
    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_SUBSCRIBE_NAV_SUMMARY]
    conn = _FakeWsConnection()

    msg = schema(
        {
            "id": 10,
            "type": WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
            "growbox": "Future Tent",
            "language": "en",
        }
    )
    handler(hass, conn, msg)
    assert len(conn.messages) == 1
    assert conn.messages[0]["event"]["found"] is False
    conn.messages.clear()

    entry = await create_tent(hass, "Future Tent")
    async_notify_frontend_update(hass)
    await asyncio.sleep(0.08)

    assert len(conn.messages) == 1
    assert conn.messages[0]["id"] == 10
    assert conn.messages[0]["event"]["found"] is True
    assert conn.messages[0]["event"]["entry_id"] == entry.entry_id

    # Unsubscribe cleanly (when no timer is pending)
    conn.subscriptions[10]()
    conn.messages.clear()
    async_notify_frontend_update(hass)
    await asyncio.sleep(0.08)
    assert conn.messages == []
