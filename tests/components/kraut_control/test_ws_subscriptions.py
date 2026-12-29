"""Tests for Home Assistant WebSocket push subscriptions in KrautControl."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from pathlib import Path
from types import MappingProxyType
from typing import Any, cast
from unittest.mock import AsyncMock, PropertyMock, patch

import probatio as vol
import pytest
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError, Unauthorized
from homeassistant.helpers.dispatcher import DATA_DISPATCHER, async_dispatcher_send
from homeassistant.util import slugify

from custom_components.kraut_control.const import (
    CONF_MAX_ROOM_RH_PCT,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import ActuatorRole
from custom_components.kraut_control.frontend import (
    async_notify_frontend_update,
    ws_api,
)
from custom_components.kraut_control.frontend import subscriptions as ws_subscriptions
from custom_components.kraut_control.frontend.const import (
    SIGNAL_FRONTEND_UPDATE,
    WS_TYPE_CAMERA_OVERVIEW,
    WS_TYPE_EXPORT_SETTINGS,
    WS_TYPE_IMPORT_SETTINGS,
    WS_TYPE_JOURNAL,
    WS_TYPE_PHASE_TIP,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_SNOOZE_ACTION_HINT,
    WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
    WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW,
    WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
    WS_TYPE_SUBSCRIBE_CURING_OVERVIEW,
    WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
    WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
    WS_TYPE_SUBSCRIBE_JOURNAL,
    WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
    WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
    WS_TYPE_SUBSCRIBE_PHASE_TIP,
    WS_TYPE_SUBSCRIBE_RUN_OVERVIEW,
    WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
    WS_TYPE_SUBSCRIBE_STATUS_TELEMETRY,
    WS_TYPE_UPDATE_SETTING,
)
from custom_components.kraut_control.frontend.subscriptions import (
    FRONTEND_TOPIC_ALL,
    FRONTEND_TOPIC_CONFIG,
    FRONTEND_TOPIC_JOURNAL,
    FRONTEND_TOPIC_TICK,
    FrontendUpdateTopic,
    _WidgetSubscription,
    subscribe_widget_payload,
)
from custom_components.kraut_control.frontend.widgets import build_journal_response
from custom_components.kraut_control.frontend.ws_api import (
    _build_with_active_timelapses,
    _is_existing_file,
    _live_coordinator,
    _resolve_climate_targets_entry_ids,
    _resolve_settings_catalog_entry_id,
    _TimelapseCache,
    _ws_handle_snooze_action_hint,
)
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
from custom_components.kraut_control.settings_catalog import SettingValidationError

from ._helpers import FakeWsConnection, create_tent, make_growbox_entry

type _WsHandlerEntry = tuple[
    Callable[[HomeAssistant, websocket_api.ActiveConnection, dict[str, Any]], None],
    Callable[[dict[str, Any]], dict[str, Any]],
]


@pytest.fixture(autouse=True)
def _zero_coalesce_delay(monkeypatch: pytest.MonkeyPatch) -> None:
    """Make coalescing timers fire on the next event-loop turn for deterministic tests."""
    monkeypatch.setattr(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0)


def _as_ws_conn(conn: FakeWsConnection) -> websocket_api.ActiveConnection:
    """Narrow ``FakeWsConnection`` to ``ActiveConnection`` for strict mypy checks."""
    return cast(websocket_api.ActiveConnection, conn)


def _dispatch_ws(
    hass: HomeAssistant,
    conn: FakeWsConnection,
    raw_msg: Mapping[str, object],
) -> None:
    """Validate ``raw_msg`` with the registered HA WS schema and invoke its handler."""
    ws_handlers: dict[str, _WsHandlerEntry] = hass.data["websocket_api"]
    handler, schema = ws_handlers[str(raw_msg["type"])]
    handler(hass, _as_ws_conn(conn), schema(dict(raw_msg)))


async def _drain_loop(hass: HomeAssistant) -> None:
    """Yield across scheduled next-turn timers and background tasks without wall-clock sleeps."""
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


async def test_ws_push_subscriptions_deliver_initial_coalesced_and_filtered_updates(
    hass: HomeAssistant,
) -> None:
    """Verify reactive subscribe_* WS commands push initial + live updates and clean up."""
    entry1 = await create_tent(hass, "Push Tent A", with_uis=True)
    entry2 = await create_tent(hass, "Push Tent B")

    base_dispatcher = _dispatcher_listener_count(hass)
    base_stop = _stop_listener_count(hass)
    conn = FakeWsConnection()

    # Subscribe to all 11 non-admin reactive widget streams for Tent A (validating schemas too)
    streams: tuple[tuple[int, str, dict[str, object]], ...] = (
        (1, WS_TYPE_SUBSCRIBE_NAV_SUMMARY, {}),
        (2, WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW, {"scope": "tent"}),
        (3, WS_TYPE_SUBSCRIBE_JOURNAL, {}),
        (4, WS_TYPE_SUBSCRIBE_LIGHT_CYCLE, {}),
        (5, WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS, {}),
        (6, WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW, {}),
        (7, WS_TYPE_SUBSCRIBE_CURING_OVERVIEW, {}),
        (8, WS_TYPE_SUBSCRIBE_RUN_OVERVIEW, {}),
        (9, WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW, {}),
        (10, WS_TYPE_SUBSCRIBE_STATUS_TELEMETRY, {}),
        (11, WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW, {}),
    )
    for msg_id, ws_type, extra in streams:
        _dispatch_ws(
            hass,
            conn,
            {
                "id": msg_id,
                "type": ws_type,
                "growbox": entry1.title,
                "language": "en",
                **extra,
            },
        )
    await conn.wait_for_messages(11)
    await _drain_loop(hass)

    assert conn.errors == []
    assert [msg_id for msg_id, _ in conn.results] == list(range(1, 12))
    assert len(conn.messages) == 11
    assert set(conn.subscriptions.keys()) == set(range(1, 12))
    assert _dispatcher_listener_count(hass) == base_dispatcher + 11
    assert _stop_listener_count(hass) == base_stop + 11
    for msg in conn.messages:
        assert msg["type"] == "event"
        assert msg["event"]["found"] is True
        assert msg["event"]["entry_id"] == entry1.entry_id

    conn.messages.clear()

    # Updates for another tent (Tent B) must be ignored by Tent A's subscriptions
    async_notify_frontend_update(hass, entry_id=entry2.entry_id)
    await _drain_loop(hass)
    assert conn.messages == []

    # Burst of journal updates for Tent A coalesces and pushes ONLY changed journal-scoped streams
    coord1 = entry1.runtime_data.coordinator
    await coord1.async_add_journal_entry(text="Push note", category="note")
    async_notify_frontend_update(hass, entry_id=entry1.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
    async_notify_frontend_update(hass, entry_id=entry1.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
    await conn.wait_for_messages(3)
    await _drain_loop(hass)

    pushed_by_id = {m["id"]: m["event"] for m in conn.messages}
    assert set(pushed_by_id.keys()) == {1, 3, 8}
    assert pushed_by_id[1]["journal_count"] == 1
    assert pushed_by_id[3]["runs"][0]["journal_count"] == 1
    assert pushed_by_id[8]["journal_entry_count"] == 1
    assert pushed_by_id[8]["journal_photo_count"] == 0
    # Static UI labels live in per-card frontend i18n modules and are never sent over WS.
    assert "labels" not in pushed_by_id[1]
    assert "labels" not in pushed_by_id[3]
    assert "labels" not in pushed_by_id[8]
    conn.messages.clear()

    # Unchanged ticks are deduplicated across all 11 streams (ignoring server_now_utc)
    async_notify_frontend_update(hass, entry_id=entry1.entry_id, topic=FRONTEND_TOPIC_TICK)
    await _drain_loop(hass)
    assert conn.messages == []

    # Actuator exclusion change pushes immediately on topic="tick" to status_telemetry
    exhaust_act_id = next(
        aid for aid, adp in coord1.adapters.items() if adp.role is ActuatorRole.EXHAUST_FAN
    )
    await coord1.async_set_actuator_exclusion(exhaust_act_id, excluded=True)
    await _drain_loop(hass)
    status_pushes = [m["event"] for m in conn.messages if m["id"] == 10]
    assert status_pushes
    assert any(
        act["entity_id"] == "number.uis_speed" and act["control_state"] == "excluded"
        for act in status_pushes[-1]["actuators"]
    )
    conn.messages.clear()

    # Unsubscribing while a debounced timer is pending cancels cleanly without leaks
    async_notify_frontend_update(hass, entry_id=entry1.entry_id)
    for unsub in list(conn.subscriptions.values()):
        unsub()
    await _drain_loop(hass)
    assert conn.messages == []
    assert _dispatcher_listener_count(hass) == base_dispatcher
    assert _stop_listener_count(hass) == base_stop


async def test_ws_subscription_not_found_and_global_broadcast(
    hass: HomeAssistant,
) -> None:
    """Subscription targeting a not-yet-created box resolves once it appears on broadcast."""
    await create_tent(hass, "Existing Tent")
    base_dispatcher = _dispatcher_listener_count(hass)
    conn = FakeWsConnection()

    _dispatch_ws(
        hass,
        conn,
        {
            "id": 10,
            "type": WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
            "growbox": "Future Tent",
            "language": "en",
        },
    )
    assert conn.errors == []
    assert conn.results == [(10, None)]
    assert len(conn.messages) == 1
    assert conn.messages[0]["event"]["found"] is False
    conn.messages.clear()

    entry = await create_tent(hass, "Future Tent")
    async_notify_frontend_update(hass)
    await conn.wait_for_messages(1)

    assert len(conn.messages) == 1
    assert conn.messages[0]["id"] == 10
    assert conn.messages[0]["event"]["found"] is True
    assert conn.messages[0]["event"]["entry_id"] == entry.entry_id

    # Unsubscribe cleanly (when no timer is pending)
    conn.subscriptions[10]()
    conn.messages.clear()
    async_notify_frontend_update(hass)
    await _drain_loop(hass)
    assert conn.messages == []
    assert _dispatcher_listener_count(hass) == base_dispatcher


async def test_ws_subscribe_journal_detects_active_timelapse_and_protocol_order(
    hass: HomeAssistant,
) -> None:
    """subscribe_journal detects disk timelapse and follows HA WS order."""
    entry = await create_tent(hass, "Timelapse Push Tent")
    run_id = entry.runtime_data.coordinator.stored_state.current_run_id
    tl_file = Path(
        hass.config.path(
            EXPORT_DIR_NAME,
            SNAPSHOTS_SUBDIR_NAME,
            slugify(entry.title),
            slugify(run_id),
            "timelapse.gif",
        )
    )

    def _write_tl() -> None:
        tl_file.parent.mkdir(parents=True, exist_ok=True)
        tl_file.write_bytes(b"GIF89a")

    await hass.async_add_executor_job(_write_tl)

    conn = FakeWsConnection()
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 21,
            "type": WS_TYPE_SUBSCRIBE_JOURNAL,
            "growbox": f"  {entry.title}  ",
            "language": "  en  ",
        },
    )
    await conn.wait_for_messages(1)
    await _drain_loop(hass)

    # HA WS protocol: send_result MUST precede initial event_message
    assert conn.errors == []
    assert conn.events[:2] == ["result:21", "message:21"]
    assert 21 in conn.subscriptions
    assert len(conn.messages) == 1
    active_run = conn.messages[0]["event"]["runs"][0]
    assert active_run["has_timelapse"] is True
    assert active_run["timelapse_url"].endswith("/timelapse.gif")

    # Removing timelapse file and pushing update reflects False on live push
    await hass.async_add_executor_job(tl_file.unlink)
    conn.messages.clear()
    async_notify_frontend_update(hass, entry_id=entry.entry_id)
    await conn.wait_for_messages(1)
    await _drain_loop(hass)
    assert len(conn.messages) == 1
    assert conn.messages[0]["event"]["runs"][0]["has_timelapse"] is False
    assert conn.messages[0]["event"]["runs"][0]["timelapse_url"] is None

    conn.subscriptions[21]()
    conn.messages.clear()
    async_notify_frontend_update(hass, entry_id=entry.entry_id)
    await _drain_loop(hass)
    assert conn.messages == []


async def test_ws_subscription_unload_recreate_clears_pin_and_guards_flush_errors(
    hass: HomeAssistant,
) -> None:
    """Unload notifies clients, clears dead entry_id pin, and catches flush errors."""
    hass.states.async_set("sensor.re_t", "24.0")
    hass.states.async_set("sensor.re_h", "55.0")
    entry1 = make_growbox_entry(
        name="Transient Tent",
        temp_sensors=("sensor.re_t",),
        humidity_sensors=("sensor.re_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
    )
    entry1.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry1.entry_id)
    await hass.async_block_till_done()

    conn = FakeWsConnection()
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 31,
            "type": WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
            "growbox": "Transient Tent",
            "language": "en",
        },
    )
    assert conn.errors == []
    assert conn.events[:2] == ["result:31", "message:31"]
    assert conn.messages[0]["event"]["found"] is True
    assert conn.messages[0]["event"]["entry_id"] == entry1.entry_id
    conn.messages.clear()

    # Unloading entry1 notifies subscribers with found=False and clears the old entry_id pin
    assert await hass.config_entries.async_unload(entry1.entry_id)
    await conn.wait_for_messages(1)
    assert len(conn.messages) == 1
    assert conn.messages[0]["event"]["found"] is False
    conn.messages.clear()

    # Recreate tent with same name (different entry_id) -> subscriber must resolve the new entry
    entry2 = make_growbox_entry(
        name="Transient Tent",
        temp_sensors=("sensor.re_t",),
        humidity_sensors=("sensor.re_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
    )
    entry2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry2.entry_id)
    await _drain_loop(hass)
    await conn.wait_for_messages(1)
    assert conn.messages[-1]["event"]["found"] is True
    assert conn.messages[-1]["event"]["entry_id"] == entry2.entry_id
    conn.subscriptions[31]()

    # Exception inside _flush build_payload is safely caught and does not crash the loop
    calls = 0
    second_call_event = asyncio.Event()

    def _flaky_builder() -> dict[str, object]:
        nonlocal calls
        calls += 1
        if calls == 2:
            second_call_event.set()
            raise RuntimeError("transient error")
        return {"found": True, "entry_id": entry2.entry_id, "language": "en", "seq": calls}

    err_conn = FakeWsConnection()
    subscribe_widget_payload(hass, _as_ws_conn(err_conn), 99, build_payload=_flaky_builder)
    err_conn.messages.clear()
    async_notify_frontend_update(hass, entry_id=entry2.entry_id)
    await asyncio.wait_for(second_call_event.wait(), timeout=2.0)
    await _drain_loop(hass)
    assert err_conn.messages == []
    # Subsequent update still succeeds
    async_notify_frontend_update(hass, entry_id=entry2.entry_id)
    await err_conn.wait_for_messages(1)
    assert len(err_conn.messages) == 1
    assert err_conn.messages[0]["event"]["seq"] == 3
    err_conn.subscriptions[99]()
    assert await hass.config_entries.async_unload(entry2.entry_id)


async def test_ws_subscription_async_edge_paths_rerun_errors_and_cancel(
    hass: HomeAssistant,
) -> None:
    """Cover sync send_message error and async build/send error, rerun coalescing, & cancel."""

    class _FailingSendConn(FakeWsConnection):
        def __init__(self, *, fail_after: int = 0) -> None:
            super().__init__()
            self._fail_after = fail_after
            self._calls = 0
            self.send_failed_event = asyncio.Event()

        def send_message(self, msg: dict[str, Any]) -> None:
            self._calls += 1
            if self._calls > self._fail_after:
                self.send_failed_event.set()
                raise RuntimeError("socket closed")
            super().send_message(msg)

    base_dispatcher = _dispatcher_listener_count(hass)

    # Sync subscription catches send_message error during _flush
    sync_conn = _FailingSendConn(fail_after=1)
    sync_seq = 0

    def _sync_builder() -> dict[str, object]:
        nonlocal sync_seq
        sync_seq += 1
        return {"found": True, "entry_id": "e1", "language": "en", "seq": sync_seq}

    subscribe_widget_payload(
        hass,
        _as_ws_conn(sync_conn),
        101,
        build_payload=_sync_builder,
    )
    assert len(sync_conn.messages) == 1
    async_notify_frontend_update(hass, entry_id="e1")
    await asyncio.wait_for(sync_conn.send_failed_event.wait(), timeout=2.0)
    sync_conn.subscriptions[101]()

    # Async subscription: signal during in-flight push triggers rerun; build & send errors caught
    gate = asyncio.Event()
    first_started = asyncio.Event()
    second_called = asyncio.Event()
    calls = 0

    async def _async_builder() -> dict[str, object]:
        nonlocal calls
        calls += 1
        if calls == 1:
            first_started.set()
            await gate.wait()
            return {"found": True, "entry_id": "e2", "seq": 1}
        if calls == 2:
            second_called.set()
            raise RuntimeError("async build boom")
        return {"found": True, "entry_id": "e2", "seq": calls}

    async_conn = _FailingSendConn(fail_after=1)
    subscribe_widget_payload(
        hass,
        _as_ws_conn(async_conn),
        102,
        async_build_payload=_async_builder,
    )
    await asyncio.wait_for(first_started.wait(), timeout=2.0)
    # Signal arrives while first push is awaiting gate -> sets rerun_requested
    async_notify_frontend_update(hass, entry_id="e2")
    await asyncio.sleep(0)
    gate.set()
    await asyncio.wait_for(second_called.wait(), timeout=2.0)
    await _drain_loop(hass)
    assert len(async_conn.messages) == 1
    assert async_conn.messages[0]["event"]["seq"] == 1
    assert calls == 2  # initial + coalesced rerun (which raised & was safely caught)

    # Third push triggers send_message failure -> safely caught
    async_notify_frontend_update(hass, entry_id="e2")
    await asyncio.wait_for(async_conn.send_failed_event.wait(), timeout=2.0)
    await _drain_loop(hass)
    assert calls == 3
    async_conn.subscriptions[102]()

    # Unsubscribe while async push is in-flight cancels cleanly without pushing
    never = asyncio.Event()

    async def _blocking_builder() -> dict[str, object]:
        await never.wait()
        return {"found": True, "entry_id": "e3"}

    cancel_conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(cancel_conn),
        103,
        async_build_payload=_blocking_builder,
    )
    await asyncio.sleep(0)
    cancel_conn.subscriptions[103]()
    await hass.async_block_till_done()
    assert cancel_conn.messages == []
    assert _dispatcher_listener_count(hass) == base_dispatcher


async def test_ws_journal_subscription_caches_timelapse_stat_across_ticks(
    hass: HomeAssistant,
) -> None:
    """Routine ticks reuse cached active_timelapse_exists; journal/all and one-shots probe."""
    entry = await create_tent(hass, "Cached Timelapse Tent")
    run_id = entry.runtime_data.coordinator.stored_state.current_run_id
    tl_file = Path(
        hass.config.path(
            EXPORT_DIR_NAME,
            SNAPSHOTS_SUBDIR_NAME,
            slugify(entry.title),
            slugify(run_id),
            "timelapse.gif",
        )
    )

    conn = FakeWsConnection()
    stat_calls = 0
    real_existing_files = ws_api._existing_files

    def _counting_existing_files(export_root: Path, rel_paths: tuple[str, ...]) -> set[str]:
        nonlocal stat_calls
        stat_calls += len(rel_paths)
        return real_existing_files(export_root, rel_paths)

    def _cleanup_tl() -> None:
        if tl_file.exists():
            tl_file.unlink()

    await hass.async_add_executor_job(_cleanup_tl)

    with patch.object(ws_api, "_existing_files", side_effect=_counting_existing_files):
        try:
            # Initial subscribe probes once
            _dispatch_ws(
                hass,
                conn,
                {
                    "id": 201,
                    "type": WS_TYPE_SUBSCRIBE_JOURNAL,
                    "growbox": entry.title,
                    "language": "en",
                },
            )
            await conn.wait_for_messages(1)
            await _drain_loop(hass)
            assert stat_calls == 1
            assert conn.messages[0]["event"]["runs"][0]["has_timelapse"] is False
            assert "labels" not in conn.messages[0]["event"]
            conn.messages.clear()

            # Routine tick reuses cache (zero executor stat calls) and deduplicates unchanged push
            async_notify_frontend_update(hass, entry_id=entry.entry_id, topic=FRONTEND_TOPIC_TICK)
            await _drain_loop(hass)
            assert stat_calls == 1
            assert conn.messages == []

            # Creating timelapse + journal topic invalidates cache, re-probes once, and pushes
            def _write_tl() -> None:
                tl_file.parent.mkdir(parents=True, exist_ok=True)
                tl_file.write_bytes(b"GIF89a")

            await hass.async_add_executor_job(_write_tl)
            async_notify_frontend_update(
                hass, entry_id=entry.entry_id, topic=FRONTEND_TOPIC_JOURNAL
            )
            await conn.wait_for_messages(1)
            await _drain_loop(hass)
            assert stat_calls == 2
            assert conn.messages[0]["event"]["runs"][0]["has_timelapse"] is True
            assert "labels" not in conn.messages[0]["event"]
            conn.subscriptions[201]()

            # Subscribing to a missing growbox does not stat and cleans up cleanly
            missing_conn = FakeWsConnection()
            _dispatch_ws(
                hass,
                missing_conn,
                {
                    "id": 202,
                    "type": WS_TYPE_SUBSCRIBE_JOURNAL,
                    "growbox": "Missing Journal Tent",
                    "language": "en",
                },
            )
            await missing_conn.wait_for_messages(1)
            await _drain_loop(hass)
            assert stat_calls == 2
            assert missing_conn.messages[0]["event"]["found"] is False
            missing_conn.subscriptions[202]()

            # One-shot async handlers bypass per-subscription cache for existing & missing boxes
            oneshot_conn = FakeWsConnection(is_admin=False)
            _dispatch_ws(
                hass,
                oneshot_conn,
                {
                    "id": 203,
                    "type": WS_TYPE_JOURNAL,
                    "growbox": entry.title,
                    "language": "en",
                },
            )
            _dispatch_ws(
                hass,
                oneshot_conn,
                {
                    "id": 204,
                    "type": WS_TYPE_JOURNAL,
                    "growbox": "Missing Journal Tent",
                    "language": "en",
                },
            )
            _dispatch_ws(
                hass,
                oneshot_conn,
                {
                    "id": 205,
                    "type": WS_TYPE_CAMERA_OVERVIEW,
                    "growbox": entry.title,
                    "language": "en",
                },
            )
            await _drain_loop(hass)
            results_by_id = dict(oneshot_conn.results)
            assert set(results_by_id) == {203, 204, 205}
            assert results_by_id[203]["runs"][0]["has_timelapse"] is True
            assert results_by_id[204]["found"] is False
            assert results_by_id[205]["found"] is True
            assert stat_calls == 4
        finally:
            await hass.async_add_executor_job(_cleanup_tl)


async def test_ws_async_subscription_filters_topics(hass: HomeAssistant) -> None:
    """Async subscriptions ignore non-subscribed topics and honor tick/config/all signals."""
    calls = 0

    async def _builder() -> dict[str, object]:
        nonlocal calls
        calls += 1
        return {"found": True, "entry_id": "topic-e1", "seq": calls}

    conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(conn),
        205,
        async_build_payload=_builder,
        topics=frozenset({FRONTEND_TOPIC_TICK}),
    )
    await conn.wait_for_messages(1)
    conn.messages.clear()

    # Non-matching topic ("journal") must be ignored completely
    async_notify_frontend_update(hass, entry_id="topic-e1", topic=FRONTEND_TOPIC_JOURNAL)
    await _drain_loop(hass)
    assert calls == 1
    assert conn.messages == []

    # Matching topic ("tick") pushes
    async_notify_frontend_update(hass, entry_id="topic-e1", topic=FRONTEND_TOPIC_TICK)
    await conn.wait_for_messages(1)
    assert calls == 2
    assert conn.messages[-1]["event"]["seq"] == 2
    conn.messages.clear()

    # Wildcard topics ("config" and "all") also push
    async_notify_frontend_update(hass, entry_id="topic-e1", topic=FRONTEND_TOPIC_CONFIG)
    await conn.wait_for_messages(1)
    assert calls == 3
    conn.messages.clear()

    async_notify_frontend_update(hass, entry_id="topic-e1", topic=FRONTEND_TOPIC_ALL)
    await conn.wait_for_messages(1)
    assert calls == 4
    conn.subscriptions[205]()


async def test_build_journal_async_tl_cache_epoch_prevents_toctou_race(hass: HomeAssistant) -> None:
    """A concurrent epoch bump during executor stat() must not be clobbered."""
    entry = await create_tent(hass, "Epoch Tent")
    tl_cache: _TimelapseCache = {"epoch": 0, "cached_epoch": -1}
    stat_calls = 0

    def _racing_existing_files(export_root: Path, rel_paths: tuple[str, ...]) -> set[str]:
        nonlocal stat_calls
        stat_calls += 1
        if stat_calls == 1:
            # Simulate a concurrent journal/config signal bumping epoch while stat() runs
            tl_cache["epoch"] = tl_cache.get("epoch", 0) + 1
            return set()
        return set(rel_paths)

    kwargs = {"language": "en", "growbox": entry.title}
    with patch.object(ws_api, "_existing_files", side_effect=_racing_existing_files):
        first = await _build_with_active_timelapses(
            hass, build_journal_response, kwargs, timelapse_cache=tl_cache
        )
        assert stat_calls == 1
        assert first["runs"][0]["has_timelapse"] is False
        # Because epoch bumped mid-flight, cached_epoch MUST NOT match the new epoch
        assert tl_cache["cached_epoch"] != tl_cache["epoch"]

        # Next call re-stats and observes True, then caches cleanly at the settled epoch
        second = await _build_with_active_timelapses(
            hass, build_journal_response, kwargs, timelapse_cache=tl_cache
        )
        assert stat_calls == 2
        assert second["runs"][0]["has_timelapse"] is True
        assert tl_cache["cached_epoch"] == tl_cache["epoch"]

        # Subsequent call at same epoch reuses cache without calling stat()
        third = await _build_with_active_timelapses(
            hass, build_journal_response, kwargs, timelapse_cache=tl_cache
        )
        assert stat_calls == 2
        assert third["runs"][0]["has_timelapse"] is True

    # Filesystem OSError during stat() fails closed to False
    with patch.object(Path, "is_file", side_effect=OSError("permission denied")):
        assert _is_existing_file(Path("unreachable/timelapse.gif")) is False


async def test_ws_subscribe_phase_tip_pushes_on_phase_change(hass: HomeAssistant) -> None:
    """Verify phase_tip one-shot and subscribe_phase_tip initial + live phase pushes."""
    entry = await create_tent(hass, "Phase Tip Push Tent")
    assert WS_TYPE_SUBSCRIBE_PHASE_TIP in hass.data["websocket_api"]

    # Sync one-shot handler returns current phase tip for non-admin clients
    oneshot_conn = FakeWsConnection(is_admin=False)
    _dispatch_ws(
        hass,
        oneshot_conn,
        {
            "id": 76,
            "type": WS_TYPE_PHASE_TIP,
            "growbox": entry.title,
            "language": "en",
        },
    )
    assert oneshot_conn.errors == []
    assert oneshot_conn.results[0][0] == 76
    assert oneshot_conn.results[0][1]["found"] is True

    conn = FakeWsConnection()
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 77,
            "type": WS_TYPE_SUBSCRIBE_PHASE_TIP,
            "growbox": entry.title,
            "language": "en",
        },
    )
    await conn.wait_for_messages(1)

    assert conn.errors == []
    initial = conn.messages[0]["event"]
    assert initial["found"] is True
    assert initial["entry_id"] == entry.entry_id
    assert "targets_summary" not in initial
    initial_phase = initial["phase"]

    coord = entry.runtime_data.coordinator
    await coord.async_select_phase_option("late_flower")
    await conn.wait_for_messages(2)
    pushed = conn.messages[-1]["event"]
    assert pushed["phase"] == "late_flower"
    assert pushed["phase"] != initial_phase

    conn.subscriptions[77]()


async def test_ws_subscribe_growbox_overview_pushes_on_journal_snapshot_change(
    hass: HomeAssistant,
) -> None:
    """subscribe_growbox_overview pushes immediately when journal snapshots change."""
    entry = await create_tent(hass, "Overview Snap Push Tent")
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_TENT_CAMERAS: [{"entity_id": "camera.ov_push_cam"}]},
    )
    await hass.async_block_till_done()

    conn = FakeWsConnection()
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 88,
            "type": WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
            "growbox": entry.title,
            "language": "en",
        },
    )
    await conn.wait_for_messages(1)
    assert conn.errors == []
    assert conn.messages[0]["event"]["last_snapshot_url"] is None
    conn.messages.clear()

    # Plain journal note triggers topic="journal" but payload digest stays identical -> zero push
    coord = entry.runtime_data.coordinator
    await coord.async_add_journal_entry(text="Routine note", category="note")
    async_notify_frontend_update(hass, entry_id=entry.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
    await _drain_loop(hass)
    assert conn.messages == []

    # New camera snapshot changes last_snapshot_url -> immediate push on topic="journal"
    coord.stored_state.current_run_journal.append(
        RunJournalEntry(
            entry_id="snap-latest",
            timestamp_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/overview_snap_push_tent/run_001/latest.jpg",
                    captured_at=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
                    camera_id="camera.ov_push_cam",
                ),
            ),
        )
    )
    async_notify_frontend_update(hass, entry_id=entry.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
    await conn.wait_for_messages(1)
    assert conn.messages[-1]["event"]["last_snapshot_url"].endswith("/latest.jpg")

    conn.subscriptions[88]()


async def test_ws_snooze_action_hint_guards_inputs_and_maps_errors(
    hass: HomeAssistant,
) -> None:
    """Validate snooze schema, non-finite fallback, unknown/missing targets, and error mapping."""
    entry = await create_tent(hass, "Snooze Guard Tent")
    coord = entry.runtime_data.coordinator

    # Registered WS schema accepts strict int and rejects booleans, floats, and strings
    ws_handlers: dict[str, _WsHandlerEntry] = hass.data["websocket_api"]
    _, snooze_schema = ws_handlers[WS_TYPE_SNOOZE_ACTION_HINT]
    validated = snooze_schema(
        {
            "id": 1,
            "type": WS_TYPE_SNOOZE_ACTION_HINT,
            "code": "open_window_cool",
            "growbox": entry.title,
            "snooze_minutes": 45,
        }
    )
    assert validated["snooze_minutes"] == 45
    for bad_schema_mins in (True, False, 1.5, "45"):
        with pytest.raises(vol.Invalid):
            snooze_schema(
                {
                    "id": 2,
                    "type": WS_TYPE_SNOOZE_ACTION_HINT,
                    "code": "open_window_cool",
                    "snooze_minutes": bad_schema_mins,
                }
            )

    # Non-finite NaN/Inf or bool values passed directly to handler fall back to default minutes
    for idx, bad_minutes in enumerate(
        (float("nan"), float("inf"), float("-inf"), True, False), start=1
    ):
        conn = FakeWsConnection()
        with patch.object(coord, "async_snooze_action_hint", new_callable=AsyncMock) as mock_snooze:
            _ws_handle_snooze_action_hint(
                hass,
                _as_ws_conn(conn),
                {
                    "id": idx,
                    "type": WS_TYPE_SNOOZE_ACTION_HINT,
                    "code": "open_window_cool",
                    "growbox": entry.title,
                    "snooze_minutes": bad_minutes,
                },
            )
            await hass.async_block_till_done()
            mock_snooze.assert_awaited_once_with(
                "open_window_cool",
                snooze_minutes=DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
                dismiss=False,
            )
            assert conn.results == [
                (idx, {"ok": True, "code": "open_window_cool", "dismissed": False})
            ]
            assert conn.errors == []

    # Invalid action hint code and missing growbox return structured WS errors
    err_conn = FakeWsConnection()
    _dispatch_ws(
        hass,
        err_conn,
        {
            "id": 10,
            "type": WS_TYPE_SNOOZE_ACTION_HINT,
            "code": "not_a_real_hint",
            "growbox": entry.title,
        },
    )
    _dispatch_ws(
        hass,
        err_conn,
        {
            "id": 11,
            "type": WS_TYPE_SNOOZE_ACTION_HINT,
            "code": "open_window_cool",
            "growbox": "Nonexistent Snooze Tent",
        },
    )
    await hass.async_block_till_done()
    assert [(mid, code) for mid, code, _ in err_conn.errors] == [
        (10, "invalid_action_hint_code"),
        (11, "growbox_not_found"),
    ]

    # Coordinator action errors map cleanly without leaking internal RuntimeError text
    error_cases: tuple[tuple[int, Exception, str, str | None], ...] = (
        (
            20,
            SettingValidationError("bad_setting", "Invalid setting value."),
            "bad_setting",
            "Invalid setting value.",
        ),
        (
            21,
            ServiceValidationError("Invalid hint state.", translation_key="invalid_hint_state"),
            "invalid_hint_state",
            "Invalid hint state.",
        ),
        (
            22,
            HomeAssistantError("Storage unavailable.", translation_key="storage_error"),
            "storage_error",
            "Storage unavailable.",
        ),
        (
            23,
            RuntimeError("internal secret traceback detail"),
            websocket_api.ERR_UNKNOWN_ERROR,
            "Unknown error.",
        ),
    )
    for msg_id, exc, expected_code, expected_msg in error_cases:
        action_conn = FakeWsConnection()
        with patch.object(
            coord, "async_snooze_action_hint", new_callable=AsyncMock, side_effect=exc
        ):
            _dispatch_ws(
                hass,
                action_conn,
                {
                    "id": msg_id,
                    "type": WS_TYPE_SNOOZE_ACTION_HINT,
                    "code": "open_window_cool",
                    "growbox": entry.title,
                },
            )
            await hass.async_block_till_done()
        assert action_conn.results == []
        assert action_conn.errors == [(msg_id, expected_code, expected_msg)]


async def test_ws_subscribe_climate_targets_lung_room_receives_sibling_pushes(
    hass: HomeAssistant,
) -> None:
    """scope='lung_room' climate_targets pushes on sibling-tent ticks and isolates other rooms."""
    hass.states.async_set("sensor.sub_lr_t0", "24.0")
    hass.states.async_set("sensor.sub_lr_h0", "55.0")
    hass.states.async_set("sensor.sub_lr_t1", "24.5")
    hass.states.async_set("sensor.sub_lr_h1", "54.0")
    hass.states.async_set("sensor.sub_lr_t2", "23.0")
    hass.states.async_set("sensor.sub_lr_h2", "58.0")
    hass.states.async_set("sensor.sub_lr_t3", "25.0")
    hass.states.async_set("sensor.sub_lr_h3", "50.0")
    hass.states.async_set("sensor.sub_lr_rt1", "20.0")
    hass.states.async_set("sensor.sub_lr_rh1", "46.0")
    hass.states.async_set("sensor.sub_lr_rt2", "19.0")
    hass.states.async_set("sensor.sub_lr_rh2", "44.0")

    # Tent 0 has no Lung Room (loaded[0] tests omitted-growbox fallback scoping too)
    no_lr = make_growbox_entry(
        name="Sub Plain Tent",
        temp_sensors=("sensor.sub_lr_t0",),
        humidity_sensors=("sensor.sub_lr_h0",),
    )
    # Tent A & Tent B share Lung Room "Grow Room"
    tent_a = make_growbox_entry(
        name="Sub Room Tent A",
        temp_sensors=("sensor.sub_lr_t1",),
        humidity_sensors=("sensor.sub_lr_h1",),
        subentries_data=[
            {
                "subentry_id": "01KRAUTSUBLRA000000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": "grow_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Grow Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.sub_lr_rt1"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.sub_lr_rh1"],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        ],
    )
    tent_b = make_growbox_entry(
        name="Sub Room Tent B",
        temp_sensors=("sensor.sub_lr_t2",),
        humidity_sensors=("sensor.sub_lr_h2",),
        subentries_data=[
            {
                "subentry_id": "01KRAUTSUBLRB000000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": "grow_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Grow Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.sub_lr_rt1"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.sub_lr_rh1"],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        ],
    )
    # Tent C is in a separate Lung Room "Other Room"
    tent_c = make_growbox_entry(
        name="Sub Other Room Tent",
        temp_sensors=("sensor.sub_lr_t3",),
        humidity_sensors=("sensor.sub_lr_h3",),
        subentries_data=[
            {
                "subentry_id": "01KRAUTSUBLRC000000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Other Room",
                "unique_id": "other_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Other Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.sub_lr_rt2"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.sub_lr_rh2"],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        ],
    )
    for entry in (no_lr, tent_a, tent_b, tent_c):
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Subscribe with omitted growbox (falls back to Tent A + sibling Tent B in "Grow Room")
    conn_lr = FakeWsConnection()
    _dispatch_ws(
        hass,
        conn_lr,
        {"id": 91, "type": WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS, "scope": "lung_room"},
    )
    await conn_lr.wait_for_messages(1)
    initial_deltas = conn_lr.messages[0]["event"]["room_diagnostics"]["moisture_deltas"]
    assert [d["growbox"] for d in initial_deltas] == ["Sub Room Tent A", "Sub Room Tent B"]
    orig_b_delta = initial_deltas[1]["delta_g_m3"]
    conn_lr.messages.clear()

    # Unrelated Tent C tick is ignored even if Tent B state would differ
    async_notify_frontend_update(hass, entry_id=tent_c.entry_id, topic=FRONTEND_TOPIC_TICK)
    await _drain_loop(hass)
    assert conn_lr.messages == []

    # Sibling Tent B humidity rises -> Tent B tick pushes fresh moisture_deltas to Lung Room sub
    hass.states.async_set("sensor.sub_lr_h2", "72.0")
    await tent_b.runtime_data.coordinator.async_refresh()
    await conn_lr.wait_for_messages(1)
    pushed_deltas = conn_lr.messages[-1]["event"]["room_diagnostics"]["moisture_deltas"]
    assert pushed_deltas[1]["delta_g_m3"] != orig_b_delta

    # Growbox-scoped subscription on Tent A remains strictly isolated from sibling Tent B ticks
    conn_gb = FakeWsConnection()
    _dispatch_ws(
        hass,
        conn_gb,
        {
            "id": 92,
            "type": WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
            "growbox": "Sub Room Tent A",
            "scope": "growbox",
        },
    )
    await conn_gb.wait_for_messages(1)
    conn_gb.messages.clear()
    async_notify_frontend_update(hass, entry_id=tent_b.entry_id, topic=FRONTEND_TOPIC_TICK)
    await _drain_loop(hass)
    assert conn_gb.messages == []

    # Explicit scope='lung_room' on a tent without a Lung Room scopes to that tent alone
    assert _resolve_climate_targets_entry_ids(
        hass, {"growbox": "Sub Plain Tent", "scope": "lung_room"}
    ) == frozenset({no_lr.entry_id})
    # Missing growbox with scope='lung_room' resolves to None cleanly
    assert (
        _resolve_climate_targets_entry_ids(hass, {"growbox": "No Such Tent", "scope": "lung_room"})
        is None
    )

    conn_lr.subscriptions[91]()
    conn_gb.subscriptions[92]()
    for entry in (no_lr, tent_a, tent_b, tent_c):
        assert await hass.config_entries.async_unload(entry.entry_id)

    # With zero loaded entries, climate_targets resolver returns None
    assert _resolve_climate_targets_entry_ids(hass, {"scope": "lung_room"}) is None


async def test_ws_subscribe_settings_catalog_enforces_admin_and_scopes_config_updates(
    hass: HomeAssistant,
) -> None:
    """Admin-only WS commands reject non-admins; subscribe_settings_catalog scopes config pushes."""
    entry1 = await create_tent(hass, "Settings Tent A")
    entry2 = await create_tent(hass, "Settings Tent B")

    # Every admin-only Settings Hub command rejects non-admin and anonymous connections
    admin_only_msgs: tuple[dict[str, object], ...] = (
        {"id": 301, "type": WS_TYPE_SETTINGS_CATALOG},
        {"id": 302, "type": WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG},
        {
            "id": 303,
            "type": WS_TYPE_UPDATE_SETTING,
            "key": "electricity_price_per_kwh",
            "value": 0.45,
        },
        {"id": 304, "type": WS_TYPE_EXPORT_SETTINGS, "entry_id": entry1.entry_id},
        {
            "id": 305,
            "type": WS_TYPE_IMPORT_SETTINGS,
            "entry_id": entry1.entry_id,
            "settings": {"electricity_price_per_kwh": 0.45},
            "dry_run": True,
        },
    )
    for raw_msg in admin_only_msgs:
        for is_admin in (False, None):
            blocked_conn = FakeWsConnection(is_admin=is_admin)
            with pytest.raises(Unauthorized):
                _dispatch_ws(hass, blocked_conn, raw_msg)
            assert blocked_conn.results == []
            assert blocked_conn.errors == []
            assert blocked_conn.subscriptions == {}

    # Admin one-shot settings_catalog succeeds
    admin_conn = FakeWsConnection(is_admin=True)
    _dispatch_ws(
        hass,
        admin_conn,
        {
            "id": 310,
            "type": WS_TYPE_SETTINGS_CATALOG,
            "growbox": entry1.title,
            "language": "en",
        },
    )
    assert admin_conn.errors == []
    assert admin_conn.results[0][0] == 310
    assert admin_conn.results[0][1]["found"] is True

    # Scoped settings_catalog subscription ignores tick/journal & sibling config updates
    _dispatch_ws(
        hass,
        admin_conn,
        {
            "id": 311,
            "type": WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
            "growbox": entry1.title,
            "language": "en",
        },
    )
    await admin_conn.wait_for_messages(1)
    assert admin_conn.messages[0]["event"]["found"] is True
    assert [gb["entry_id"] for gb in admin_conn.messages[0]["event"]["growboxes"]] == [
        entry1.entry_id
    ]
    admin_conn.messages.clear()

    async_notify_frontend_update(hass, entry_id=entry1.entry_id, topic=FRONTEND_TOPIC_TICK)
    async_notify_frontend_update(hass, entry_id=entry1.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
    async_notify_frontend_update(hass, entry_id=entry2.entry_id, topic=FRONTEND_TOPIC_CONFIG)
    await _drain_loop(hass)
    assert admin_conn.messages == []

    # Applying a setting edit on entry1 triggers topic="config" and pushes updated catalog live
    _dispatch_ws(
        hass,
        admin_conn,
        {
            "id": 312,
            "type": WS_TYPE_UPDATE_SETTING,
            "entry_id": entry1.entry_id,
            "key": "electricity_price_per_kwh",
            "value": 0.45,
        },
    )
    await _drain_loop(hass)
    await admin_conn.wait_for_messages(1)
    assert admin_conn.errors == []
    assert admin_conn.messages[-1]["id"] == 311
    assert [gb["entry_id"] for gb in admin_conn.messages[-1]["event"]["growboxes"]] == [
        entry1.entry_id
    ]

    # Verify all settings_catalog entry_id scoping modes
    assert _resolve_settings_catalog_entry_id(hass, {"growbox": entry1.title}) == entry1.entry_id
    assert _resolve_settings_catalog_entry_id(hass, {"growbox": "Unknown Box"}) is None
    assert _resolve_settings_catalog_entry_id(hass, {"scope": "growbox"}) == entry1.entry_id
    assert _resolve_settings_catalog_entry_id(hass, {"scope": "all"}) is None

    admin_conn.subscriptions[311]()
    assert await hass.config_entries.async_unload(entry1.entry_id)
    assert await hass.config_entries.async_unload(entry2.entry_id)

    # Unloaded entry has no live coordinator and empty loaded list resolves to None
    unloaded = make_growbox_entry(name="Unloaded Entry")
    assert _live_coordinator(unloaded) is None
    assert _resolve_settings_catalog_entry_id(hass, {"scope": "growbox"}) is None


async def test_ws_subscription_validation_fail_closed_and_error_recovery(
    hass: HomeAssistant,
) -> None:
    """Validate builder guards, delay sanitization, fail-closed signals, and error recovery."""
    base_dispatcher = _dispatcher_listener_count(hass)
    base_stop = _stop_listener_count(hass)

    # Missing or duplicate payload builders raise before registering any hooks
    conn = FakeWsConnection()
    with pytest.raises(ValueError, match="Exactly one"):
        subscribe_widget_payload(hass, _as_ws_conn(conn), 401)

    async def _async_noop() -> dict[str, object]:
        return {"ok": True}

    with pytest.raises(ValueError, match="Exactly one"):
        subscribe_widget_payload(
            hass,
            _as_ws_conn(conn),
            402,
            build_payload=lambda: {"ok": True},
            async_build_payload=_async_noop,
        )
    assert conn.subscriptions == {}
    assert _dispatcher_listener_count(hass) == base_dispatcher
    assert _stop_listener_count(hass) == base_stop

    # Non-finite coalesce delays fall back to default; negative values clamp to 0.0
    for bad_delay in (float("nan"), float("inf"), float("-inf"), True, False, None):
        assert (
            ws_subscriptions._effective_coalesce_delay(bad_delay)
            == ws_subscriptions._DEFAULT_COALESCE_DELAY_SECONDS
        )
    assert ws_subscriptions._effective_coalesce_delay(-1.5) == 0.0

    # Replacing an existing msg_id invokes the stale unsub (swallowing stale unsub errors)
    stale_called = False

    def _broken_stale_unsub() -> None:
        nonlocal stale_called
        stale_called = True
        raise RuntimeError("stale unsub failed")

    conn.subscriptions[403] = _broken_stale_unsub
    seq = 0
    non_tick_calls = 0

    def _failing_entry_id() -> str | None:
        raise RuntimeError("entry_id resolver boom")

    def _failing_entry_ids() -> frozenset[str] | None:
        raise RuntimeError("entry_ids resolver boom")

    def _failing_non_tick() -> None:
        nonlocal non_tick_calls
        non_tick_calls += 1
        raise RuntimeError("non-tick callback boom")

    def _seq_builder() -> dict[str, object]:
        nonlocal seq
        seq += 1
        return {"found": True, "seq": seq}

    # Subscription with failing single-entry resolver, non-tick callback, and digest error
    with patch.object(ws_subscriptions, "_payload_digest", side_effect=TypeError("unhashable")):
        subscribe_widget_payload(
            hass,
            _as_ws_conn(conn),
            403,
            build_payload=_seq_builder,
            on_non_tick_signal=_failing_non_tick,
            resolve_target_entry_id=_failing_entry_id,
        )
    assert stale_called is True
    assert len(conn.messages) == 1
    conn.messages.clear()

    # Invalid topic and blank entry_id notifications fail closed (even on wildcard scope)
    async_notify_frontend_update(
        hass, entry_id="e1", topic=cast(FrontendUpdateTopic, "invalid_topic")
    )
    async_notify_frontend_update(hass, entry_id="   ", topic=FRONTEND_TOPIC_ALL)
    async_dispatcher_send(hass, SIGNAL_FRONTEND_UPDATE, "   ", FRONTEND_TOPIC_ALL)
    await _drain_loop(hass)
    assert conn.messages == []
    assert non_tick_calls == 0

    # Valid non-tick signal catches on_non_tick_signal error and still flushes payload
    async_notify_frontend_update(hass, entry_id="e1", topic=FRONTEND_TOPIC_JOURNAL)
    await conn.wait_for_messages(1)
    assert non_tick_calls == 1
    assert conn.messages[0]["event"]["seq"] == 2
    conn.subscriptions[403]()

    # Multi-entry resolver returning None or raising falls back cleanly to wildcard scope
    conn_multi = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        _as_ws_conn(conn_multi),
        404,
        build_payload=lambda: {"found": True, "seq": 1},
        resolve_target_entry_ids=lambda: None,
    )
    subscribe_widget_payload(
        hass,
        _as_ws_conn(conn_multi),
        405,
        build_payload=lambda: {"found": True, "seq": 1},
        resolve_target_entry_ids=_failing_entry_ids,
    )
    assert len(conn_multi.messages) == 2
    conn_multi.subscriptions[404]()
    conn_multi.subscriptions[405]()

    # Failure in send_result rolls back subscription registration and listeners before re-raising
    class _FailingResultConn(FakeWsConnection):
        def send_result(self, msg_id: int, result: Any = None) -> None:
            raise RuntimeError("result write failed")

    failing_result_conn = _FailingResultConn()
    with pytest.raises(RuntimeError, match="result write failed"):
        subscribe_widget_payload(
            hass,
            _as_ws_conn(failing_result_conn),
            406,
            build_payload=lambda: {"found": True},
        )
    assert 406 not in failing_result_conn.subscriptions
    assert _dispatcher_listener_count(hass) == base_dispatcher
    assert _stop_listener_count(hass) == base_stop


async def test_ws_subscription_start_guards_inactive_noops_and_ha_stop_cleanup(
    hass: HomeAssistant,
) -> None:
    """Cover idempotent start, is_stopping guard, inactive no-ops, and HA stop teardown."""
    base_dispatcher = _dispatcher_listener_count(hass)
    base_stop = _stop_listener_count(hass)

    # Starting while Home Assistant is stopping registers nothing
    stopping_conn = FakeWsConnection()
    with patch.object(type(hass), "is_stopping", new_callable=PropertyMock, return_value=True):
        subscribe_widget_payload(
            hass,
            _as_ws_conn(stopping_conn),
            501,
            build_payload=lambda: {"found": True},
        )
    assert stopping_conn.subscriptions == {}
    assert stopping_conn.results == []
    assert stopping_conn.messages == []
    assert _dispatcher_listener_count(hass) == base_dispatcher

    # Repeated start() is an idempotent no-op; inactive _deliver_payload/_flush/_on_signal no-op
    conn = FakeWsConnection()
    sub = _WidgetSubscription(
        hass,
        _as_ws_conn(conn),
        502,
        build_payload=lambda: {"found": True, "entry_id": "e502"},
    )
    sub.start()
    sub.start()
    assert len(conn.results) == 1
    assert len(conn.messages) == 1
    assert _dispatcher_listener_count(hass) == base_dispatcher + 1
    assert _stop_listener_count(hass) == base_stop + 1

    conn.messages.clear()
    sub.unsubscribe()
    # Second unsubscribe is cleanly idempotent; inactive hooks must not send messages
    sub.unsubscribe()
    sub._deliver_payload({"found": True, "entry_id": "e502", "seq": 2})
    sub._flush()
    sub._on_signal("e502", FRONTEND_TOPIC_ALL)
    await _drain_loop(hass)
    assert conn.messages == []
    assert _dispatcher_listener_count(hass) == base_dispatcher
    assert _stop_listener_count(hass) == base_stop

    # EVENT_HOMEASSISTANT_STOP tears down active subscriptions and cancels in-flight async tasks
    never = asyncio.Event()
    stop_conn = FakeWsConnection()

    async def _slow_builder() -> dict[str, object]:
        await never.wait()
        return {"found": True}

    subscribe_widget_payload(
        hass,
        _as_ws_conn(stop_conn),
        503,
        async_build_payload=_slow_builder,
    )
    await asyncio.sleep(0)
    assert _dispatcher_listener_count(hass) == base_dispatcher + 1
    assert _stop_listener_count(hass) == base_stop + 1

    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await _drain_loop(hass)
    assert stop_conn.messages == []
    assert _dispatcher_listener_count(hass) == base_dispatcher
    assert _stop_listener_count(hass) == 0
    # Subsequent manual unsubscribe after stop event is a safe no-op
    stop_conn.subscriptions[503]()
