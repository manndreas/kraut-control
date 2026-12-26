"""Tests for Home Assistant WebSocket push subscriptions in KrautControl."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
)
from custom_components.kraut_control.engine import ActuatorRole
from custom_components.kraut_control.frontend import async_notify_frontend_update
from custom_components.kraut_control.frontend import subscriptions as ws_subscriptions
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
    WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
    WS_TYPE_SUBSCRIBE_CURING_OVERVIEW,
    WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
    WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
    WS_TYPE_SUBSCRIBE_JOURNAL,
    WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
    WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
    WS_TYPE_SUBSCRIBE_PHASE_TIP,
    WS_TYPE_SUBSCRIBE_RUN_OVERVIEW,
    WS_TYPE_SUBSCRIBE_STATUS_TELEMETRY,
)
from custom_components.kraut_control.frontend.subscriptions import subscribe_widget_payload

from ._helpers import FakeWsConnection, create_tent, make_growbox_entry


@pytest.fixture(autouse=True)
def _zero_coalesce_delay(monkeypatch: pytest.MonkeyPatch) -> None:
    """Make coalescing timers fire on the next event-loop turn for deterministic tests."""
    monkeypatch.setattr(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0)


async def _drain_loop(hass: HomeAssistant) -> None:
    """Yield across scheduled next-turn timers and background tasks without wall-clock sleeps."""
    for _ in range(3):
        await asyncio.sleep(0)
        await hass.async_block_till_done(wait_background_tasks=True)


async def test_ws_push_subscriptions_deliver_initial_coalesced_and_filtered_updates(
    hass: HomeAssistant,
) -> None:
    """Verify all 10 subscribe_* WS commands push initial + live updates and clean up."""
    entry1 = await create_tent(hass, "Push Tent A", with_uis=True)
    entry2 = await create_tent(hass, "Push Tent B")

    ws_handlers = hass.data["websocket_api"]
    conn = FakeWsConnection()

    # 1) Subscribe to all 10 reactive widget streams for Tent A (validating schemas too)
    streams: tuple[tuple[int, str, dict[str, Any]], ...] = (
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
    await conn.wait_for_messages(10)
    await _drain_loop(hass)

    assert len(conn.results) == 10
    assert len(conn.messages) == 10
    assert set(conn.subscriptions.keys()) == {1, 2, 3, 4, 5, 6, 7, 8, 9, 10}
    for msg in conn.messages:
        assert msg["type"] == "event"
        assert msg["event"]["found"] is True
        assert msg["event"]["entry_id"] == entry1.entry_id

    conn.messages.clear()

    # 2) Updates for another tent (Tent B) must be ignored by Tent A's subscriptions
    async_notify_frontend_update(hass, entry_id=entry2.entry_id)
    await _drain_loop(hass)
    assert conn.messages == []

    # 3) Burst of journal updates for Tent A coalesces and pushes ONLY changed journal-scoped streams
    coord1 = entry1.runtime_data.coordinator
    await coord1.async_add_journal_entry(text="Push note", category="note")
    async_notify_frontend_update(hass, entry_id=entry1.entry_id, topic="journal")
    async_notify_frontend_update(hass, entry_id=entry1.entry_id, topic="journal")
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

    # 3b) Unchanged ticks are deduplicated across all 10 streams (ignoring server_now_utc)
    async_notify_frontend_update(hass, entry_id=entry1.entry_id, topic="tick")
    await _drain_loop(hass)
    assert conn.messages == []

    # 3c) Actuator exclusion change pushes immediately on topic="tick" to status_telemetry
    exhaust_act_id = next(
        aid for aid, adp in coord1.adapters.items() if adp.role is ActuatorRole.EXHAUST_FAN
    )
    await coord1.async_set_actuator_exclusion(exhaust_act_id, excluded=True)
    await _drain_loop(hass)
    status_pushes = [m["event"] for m in conn.messages if m["id"] == 10]
    assert len(status_pushes) >= 1
    assert any(c["control_state"] == "excluded" for c in status_pushes[-1]["actuators"])
    conn.messages.clear()

    # 4) Unsubscribing while a debounced timer is pending cancels cleanly without leaks
    async_notify_frontend_update(hass, entry_id=entry1.entry_id)
    for unsub in list(conn.subscriptions.values()):
        unsub()
    await _drain_loop(hass)
    assert conn.messages == []


async def test_ws_subscription_not_found_and_global_broadcast(
    hass: HomeAssistant,
) -> None:
    """Subscription targeting a not-yet-created box resolves once it appears on broadcast."""
    # Ensure frontend is set up via a first tent, then subscribe to a nonexistent name
    await create_tent(hass, "Existing Tent")
    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_SUBSCRIBE_NAV_SUMMARY]
    conn = FakeWsConnection()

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


async def test_ws_subscribe_journal_detects_active_timelapse_and_protocol_order(
    hass: HomeAssistant,
) -> None:
    """subscribe_journal detects disk timelapse and follows HA WS order."""
    from pathlib import Path

    from homeassistant.util import slugify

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

    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_SUBSCRIBE_JOURNAL]
    conn = FakeWsConnection()

    msg = schema(
        {
            "id": 21,
            "type": WS_TYPE_SUBSCRIBE_JOURNAL,
            "growbox": f"  {entry.title}  ",
            "language": "  en  ",
        }
    )
    handler(hass, conn, msg)
    await conn.wait_for_messages(1)
    await _drain_loop(hass)

    # HA WS protocol: send_result MUST precede initial event_message
    assert conn.events[:2] == ["result:21", "message:21"]
    assert 21 in conn.subscriptions
    assert len(conn.messages) == 1
    active_run = conn.messages[0]["event"]["runs"][0]
    assert active_run["has_timelapse"] is True
    assert active_run["timelapse_url"] is not None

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

    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_SUBSCRIBE_NAV_SUMMARY]
    conn = FakeWsConnection()
    handler(
        hass,
        conn,
        schema(
            {
                "id": 31,
                "type": WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
                "growbox": "Transient Tent",
                "language": "en",
            }
        ),
    )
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
    assert len(conn.messages) >= 1
    assert conn.messages[-1]["event"]["found"] is True
    assert conn.messages[-1]["event"]["entry_id"] == entry2.entry_id
    conn.subscriptions[31]()

    # Exception inside _flush build_payload is safely caught and does not crash the loop
    calls = 0
    second_call_event = asyncio.Event()

    def _flaky_builder() -> dict[str, Any]:
        nonlocal calls
        calls += 1
        if calls == 2:
            second_call_event.set()
            raise RuntimeError("transient error")
        return {"found": True, "entry_id": entry2.entry_id, "language": "en", "seq": calls}

    err_conn = FakeWsConnection()
    subscribe_widget_payload(hass, err_conn, 99, build_payload=_flaky_builder)
    err_conn.messages.clear()
    async_notify_frontend_update(hass, entry_id=entry2.entry_id)
    await asyncio.wait_for(second_call_event.wait(), timeout=2.0)
    await _drain_loop(hass)
    assert err_conn.messages == []
    # Subsequent update still succeeds
    async_notify_frontend_update(hass, entry_id=entry2.entry_id)
    await err_conn.wait_for_messages(1)
    assert len(err_conn.messages) == 1
    err_conn.subscriptions[99]()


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

    # 1) Sync subscription catches send_message error during _flush
    sync_conn = _FailingSendConn(fail_after=1)
    sync_seq = 0

    def _sync_builder() -> dict[str, Any]:
        nonlocal sync_seq
        sync_seq += 1
        return {"found": True, "entry_id": "e1", "language": "en", "seq": sync_seq}

    subscribe_widget_payload(
        hass,
        sync_conn,  # type: ignore[arg-type]
        101,
        build_payload=_sync_builder,
    )
    assert len(sync_conn.messages) == 1
    async_notify_frontend_update(hass, entry_id="e1")
    await asyncio.wait_for(sync_conn.send_failed_event.wait(), timeout=2.0)
    sync_conn.subscriptions[101]()

    # 2) Async subscription: signal during in-flight push triggers rerun; build & send errors caught
    gate = asyncio.Event()
    first_started = asyncio.Event()
    second_called = asyncio.Event()
    calls = 0

    async def _async_builder() -> dict[str, Any]:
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
        async_conn,  # type: ignore[arg-type]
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
    assert calls == 2  # initial + coalesced rerun (which raised & was safely caught)

    # Third push triggers send_message failure -> safely caught
    async_notify_frontend_update(hass, entry_id="e2")
    await asyncio.wait_for(async_conn.send_failed_event.wait(), timeout=2.0)
    await _drain_loop(hass)
    assert calls == 3
    async_conn.subscriptions[102]()

    # 3) Unsubscribe while async push is in-flight cancels cleanly without pushing
    never = asyncio.Event()

    async def _blocking_builder() -> dict[str, Any]:
        await never.wait()
        return {"found": True, "entry_id": "e3"}

    cancel_conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        cancel_conn,  # type: ignore[arg-type]
        103,
        async_build_payload=_blocking_builder,
    )
    await asyncio.sleep(0)
    cancel_conn.subscriptions[103]()
    await hass.async_block_till_done()
    assert cancel_conn.messages == []


async def test_ws_journal_subscription_caches_timelapse_stat_across_ticks(
    hass: HomeAssistant,
) -> None:
    """Routine ticks reuse cached active_timelapse_exists; journal/all re-probes."""
    from pathlib import Path
    from unittest.mock import patch

    from homeassistant.util import slugify

    from custom_components.kraut_control.frontend import ws_api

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

    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_SUBSCRIBE_JOURNAL]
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
            # 1) Initial subscribe probes once
            handler(
                hass,
                conn,
                schema(
                    {
                        "id": 201,
                        "type": WS_TYPE_SUBSCRIBE_JOURNAL,
                        "growbox": entry.title,
                        "language": "en",
                    }
                ),
            )
            await conn.wait_for_messages(1)
            await _drain_loop(hass)
            assert stat_calls == 1
            assert conn.messages[0]["event"]["runs"][0]["has_timelapse"] is False
            assert "labels" not in conn.messages[0]["event"]
            conn.messages.clear()

            # 2) Routine tick reuses cache (ZERO executor stat() calls) and deduplicates unchanged push
            async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="tick")
            await _drain_loop(hass)
            assert stat_calls == 1
            assert conn.messages == []

            # 3) Creating timelapse + journal topic invalidates cache, re-probes once, and pushes
            def _write_tl() -> None:
                tl_file.parent.mkdir(parents=True, exist_ok=True)
                tl_file.write_bytes(b"GIF89a")

            await hass.async_add_executor_job(_write_tl)
            async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="journal")
            await conn.wait_for_messages(1)
            await _drain_loop(hass)
            assert stat_calls == 2
            assert conn.messages[0]["event"]["runs"][0]["has_timelapse"] is True
            assert "labels" not in conn.messages[0]["event"]

            conn.subscriptions[201]()

            # 4) Subscribing to a missing growbox does not stat and cleans up cleanly
            missing_conn = FakeWsConnection()
            handler(
                hass,
                missing_conn,
                schema(
                    {
                        "id": 202,
                        "type": WS_TYPE_SUBSCRIBE_JOURNAL,
                        "growbox": "Missing Journal Tent",
                        "language": "en",
                    }
                ),
            )
            await missing_conn.wait_for_messages(1)
            await _drain_loop(hass)
            assert stat_calls == 2
            assert missing_conn.messages[0]["event"]["found"] is False
            missing_conn.subscriptions[202]()
        finally:
            await hass.async_add_executor_job(_cleanup_tl)


async def test_ws_async_subscription_filters_topics(hass: HomeAssistant) -> None:
    """Async subscriptions ignore signals outside their subscribed topic set."""
    from custom_components.kraut_control.frontend.subscriptions import FRONTEND_TOPIC_TICK

    calls = 0

    async def _builder() -> dict[str, Any]:
        nonlocal calls
        calls += 1
        return {"found": True, "entry_id": "topic-e1", "seq": calls}

    conn = FakeWsConnection()
    subscribe_widget_payload(
        hass,
        conn,  # type: ignore[arg-type]
        205,
        async_build_payload=_builder,
        topics=frozenset({FRONTEND_TOPIC_TICK}),
    )
    await conn.wait_for_messages(1)
    conn.messages.clear()

    # Non-matching topic ("journal") must be ignored completely
    async_notify_frontend_update(hass, entry_id="topic-e1", topic="journal")
    await _drain_loop(hass)
    assert calls == 1
    assert conn.messages == []

    # Matching topic ("tick") pushes
    async_notify_frontend_update(hass, entry_id="topic-e1", topic="tick")
    await conn.wait_for_messages(1)
    assert calls == 2
    conn.subscriptions[205]()


async def test_build_journal_async_tl_cache_epoch_prevents_toctou_race(hass: HomeAssistant) -> None:
    """A concurrent epoch bump during executor stat() must not be clobbered."""
    from pathlib import Path
    from unittest.mock import patch

    from custom_components.kraut_control.frontend.widgets import build_journal_response
    from custom_components.kraut_control.frontend.ws_api import (
        _build_with_active_timelapses,
        _TimelapseCache,
    )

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
    with patch(
        "custom_components.kraut_control.frontend.ws_api._existing_files",
        side_effect=_racing_existing_files,
    ):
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


async def test_ws_subscribe_phase_tip_pushes_on_phase_change(hass: HomeAssistant) -> None:
    """Verify kraut_control/subscribe_phase_tip pushes initial payload and live phase changes."""
    entry = await create_tent(hass, "Phase Tip Push Tent")
    ws_handlers = hass.data["websocket_api"]
    assert WS_TYPE_SUBSCRIBE_PHASE_TIP in ws_handlers

    conn = FakeWsConnection()
    handler, schema = ws_handlers[WS_TYPE_SUBSCRIBE_PHASE_TIP]
    validated = schema(
        {
            "id": 77,
            "type": WS_TYPE_SUBSCRIBE_PHASE_TIP,
            "growbox": entry.title,
            "language": "en",
        }
    )
    handler(hass, conn, validated)
    await conn.wait_for_messages(1)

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
    """subscribe_growbox_overview pushes immediately when journal snapshots change last_snapshot_url."""
    from datetime import UTC, datetime

    from custom_components.kraut_control.const import CONF_TENT_CAMERAS
    from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry

    entry = await create_tent(hass, "Overview Snap Push Tent")
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_TENT_CAMERAS: [{"entity_id": "camera.ov_push_cam"}]},
    )
    await hass.async_block_till_done()

    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW]
    conn = FakeWsConnection()
    handler(
        hass,
        conn,
        schema(
            {
                "id": 88,
                "type": WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
                "growbox": entry.title,
                "language": "en",
            }
        ),
    )
    await conn.wait_for_messages(1)
    assert conn.messages[0]["event"]["last_snapshot_url"] is None
    conn.messages.clear()

    # Plain journal note triggers topic="journal" but payload digest stays identical -> zero push
    coord = entry.runtime_data.coordinator
    await coord.async_add_journal_entry(text="Routine note", category="note")
    async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="journal")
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
    async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="journal")
    await conn.wait_for_messages(1)
    assert conn.messages[-1]["event"]["last_snapshot_url"].endswith("/latest.jpg")

    conn.subscriptions[88]()


async def test_ws_snooze_action_hint_rejects_non_finite_minutes(
    hass: HomeAssistant,
) -> None:
    """Non-finite NaN/Inf or bool snooze_minutes fall back safely to the default duration."""
    from unittest.mock import AsyncMock, MagicMock, patch

    from custom_components.kraut_control.const import DEFAULT_ACTION_HINT_SNOOZE_MINUTES
    from custom_components.kraut_control.frontend.const import WS_TYPE_SNOOZE_ACTION_HINT
    from custom_components.kraut_control.frontend.ws_api import _ws_handle_snooze_action_hint

    entry = await create_tent(hass, "Snooze Guard Tent")
    coord = entry.runtime_data.coordinator

    for idx, bad_minutes in enumerate(
        (float("nan"), float("inf"), float("-inf"), True, False), start=1
    ):
        conn = MagicMock()
        with patch.object(coord, "async_snooze_action_hint", new_callable=AsyncMock) as mock_snooze:
            _ws_handle_snooze_action_hint(
                hass,
                conn,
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
            conn.send_result.assert_called_once_with(
                idx,
                {"ok": True, "code": "open_window_cool", "dismissed": False},
            )


async def test_ws_subscribe_climate_targets_lung_room_receives_sibling_pushes(
    hass: HomeAssistant,
) -> None:
    """scope='lung_room' climate_targets pushes on sibling-tent ticks and ignores other rooms."""
    from types import MappingProxyType

    from custom_components.kraut_control.const import (
        CONF_MAX_ROOM_RH_PCT,
        CONF_ROOM_HUMIDITY_SENSORS,
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        SUBENTRY_TYPE_LUNG_ROOM,
    )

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

    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS]

    # Subscribe with omitted growbox (falls back to Tent A + sibling Tent B in "Grow Room")
    conn_lr = FakeWsConnection()
    handler(
        hass,
        conn_lr,
        schema({"id": 91, "type": WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS, "scope": "lung_room"}),
    )
    await conn_lr.wait_for_messages(1)
    initial_deltas = conn_lr.messages[0]["event"]["room_diagnostics"]["moisture_deltas"]
    assert [d["growbox"] for d in initial_deltas] == ["Sub Room Tent A", "Sub Room Tent B"]
    orig_b_delta = initial_deltas[1]["delta_g_m3"]
    conn_lr.messages.clear()

    # Unrelated Tent C tick is ignored even if Tent B state would differ
    async_notify_frontend_update(hass, entry_id=tent_c.entry_id, topic="tick")
    await _drain_loop(hass)
    assert conn_lr.messages == []

    # Sibling Tent B humidity rises -> Tent B tick pushes fresh moisture_deltas to Lung Room sub!
    hass.states.async_set("sensor.sub_lr_h2", "72.0")
    await tent_b.runtime_data.coordinator.async_refresh()
    await conn_lr.wait_for_messages(1)
    pushed_deltas = conn_lr.messages[-1]["event"]["room_diagnostics"]["moisture_deltas"]
    assert pushed_deltas[1]["delta_g_m3"] != orig_b_delta

    # Growbox-scoped subscription on Tent A remains strictly isolated from sibling Tent B ticks
    conn_gb = FakeWsConnection()
    handler(
        hass,
        conn_gb,
        schema(
            {
                "id": 92,
                "type": WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
                "growbox": "Sub Room Tent A",
                "scope": "growbox",
            }
        ),
    )
    await conn_gb.wait_for_messages(1)
    conn_gb.messages.clear()
    async_notify_frontend_update(hass, entry_id=tent_b.entry_id, topic="tick")
    await _drain_loop(hass)
    assert conn_gb.messages == []

    conn_lr.subscriptions[91]()
    conn_gb.subscriptions[92]()
    for entry in (no_lr, tent_a, tent_b, tent_c):
        assert await hass.config_entries.async_unload(entry.entry_id)
