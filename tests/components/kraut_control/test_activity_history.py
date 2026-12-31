"""Tests for Unified Activity History, ringbuffer, Recorder queries, zone fixes, and WS API."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import patch

import probatio as vol
import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.recorder.db_schema import Base, EventData, Events, EventTypes
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import Context, Event, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.util.ulid import ulid_now, ulid_to_bytes
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from custom_components.kraut_control.activity_log import (
    ACTIVITY_BUFFER_MAXLEN,
    RecordedActivityEvent,
    async_fire_activity_event,
    canonicalize_context_id,
    classify_chart_marker_tone,
    clear_activity_buffer,
    get_recent_activity_events,
    is_chart_marker_event,
    normalize_base_reason_key,
    prune_activity_buffer,
    resolve_activity_icon,
    resolve_device_and_status_entity,
)
from custom_components.kraut_control.adapters import ManualOverrideTracker, StartupGraceTracker
from custom_components.kraut_control.const import (
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    KrautControlCoordinator,
    LungRoomDomainCoordinator,
)
from custom_components.kraut_control.coordinator.activity import emit_safety_and_hold_activities
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ControllerStatus,
    GrowthPhase,
    IrrigationMode,
    LungRoomDemand,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    TickResult,
    ZoneKind,
)
from custom_components.kraut_control.engine.models import SafetyEvent
from custom_components.kraut_control.frontend import subscriptions as ws_subscriptions
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_ACTIVITY_HISTORY,
    WS_TYPE_DASHBOARD_CONFIG,
    WS_TYPE_SET_SENSOR_CALIBRATION,
    WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
    WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
)
from custom_components.kraut_control.frontend.subscriptions import (
    ALL_SUBSCRIPTION_TOPICS,
    FRONTEND_TOPIC_ACTIVITY,
    FRONTEND_TOPIC_ACTIVITY_MARKER,
    FRONTEND_TOPIC_TICK,
    async_notify_frontend_update,
)
from custom_components.kraut_control.frontend.widgets.activity_history import (
    async_build_activity_history_response,
    classify_activity_category,
    resolve_activity_history_entry_ids,
)
from custom_components.kraut_control.persistence import KrautControlStore, StoredGrowboxState
from custom_components.kraut_control.runs.recorder_queries import (
    RecorderActivityQueryResult,
    _query_activity_events_sync,
    async_query_activity_events,
)

from ._helpers import (
    FakeWsConnection,
    as_ws_conn,
    async_noop_service,
    create_tent,
    make_growbox_entry,
)


def _dispatch_ws(
    hass: HomeAssistant,
    conn: FakeWsConnection,
    raw_msg: dict[str, Any],
) -> None:
    handler, schema = hass.data["websocket_api"][str(raw_msg["type"])]
    handler(hass, as_ws_conn(conn), schema(dict(raw_msg)))


async def _drain_loop(hass: HomeAssistant) -> None:
    for _ in range(3):
        await asyncio.sleep(0)
        await hass.async_block_till_done(wait_background_tasks=True)


def _register_noop_services(hass: HomeAssistant) -> None:
    for dom, srvs in (
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("switch", ("turn_on", "turn_off")),
        ("select", ("select_option",)),
        ("climate", ("turn_on", "turn_off", "set_hvac_mode", "set_temperature")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, async_noop_service)


def _make_fake_recorder(
    *,
    exclude_event_types: set[str] | None = None,
    fail: Exception | None = None,
) -> Any:
    class _FakeRecorder:
        def __init__(self) -> None:
            self.exclude_event_types: set[str] = (
                set(exclude_event_types) if exclude_event_types is not None else set()
            )
            self.calls = 0

        async def async_add_executor_job(
            self,
            target: Callable[..., Any],
            *args: Any,
        ) -> Any:
            self.calls += 1
            if fail is not None:
                raise fail
            return target(*args)

    return _FakeRecorder()


@contextmanager
def _in_memory_recorder_db() -> Iterator[tuple[sessionmaker[Session], Callable[..., Any]]]:
    """Create a real SQLite in-memory HA Recorder schema and a matching ``session_scope``."""
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine)

    @contextmanager
    def _fake_session_scope(
        *,
        hass: HomeAssistant | None = None,
        session: Session | None = None,
        read_only: bool = False,
    ) -> Iterator[Session]:
        del hass, session, read_only
        with factory() as sess:
            yield sess

    try:
        yield factory, _fake_session_scope
    finally:
        engine.dispose()


def test_chart_marker_classification_tones_icons_and_categories() -> None:
    """Verify marker eligibility, severity tones, icons, and mutually exclusive categories."""
    assert normalize_base_reason_key(None) == ""
    assert normalize_base_reason_key("  ") == ""
    assert normalize_base_reason_key("mold_guard_purge:rh_high") == "mold_guard_purge"

    valid_ulid = ulid_now()
    assert canonicalize_context_id(valid_ulid) == valid_ulid
    assert canonicalize_context_id("non-ulid-ctx") is None
    assert canonicalize_context_id("a" * 32) is None
    assert canonicalize_context_id("   ") is None
    assert canonicalize_context_id(None) is None

    # Curated marker eligibility.
    assert is_chart_marker_event(kind="phase_change", reason_key="phase_change") is True
    assert is_chart_marker_event(kind="actuator", reason_key="pre_dark_purge:detail") is True
    assert (
        is_chart_marker_event(kind="actuator", reason_key="flowering_dark_period_door_open") is True
    )
    assert (
        is_chart_marker_event(kind="actuator", reason_key="irrigation_leak_lockout", priority="P0")
        is True
    )
    assert (
        is_chart_marker_event(kind="actuator", reason_key="passive_exhaust_cooling", priority="P3")
        is False
    )

    # Severity tone mapping.
    assert classify_chart_marker_tone(kind="safety", reason_key="x", priority="P0") == "critical"
    assert (
        classify_chart_marker_tone(
            kind="fire_shutdown_acknowledged", reason_key="fire_shutdown_acknowledged"
        )
        == "critical"
    )
    assert (
        classify_chart_marker_tone(kind="actuator", reason_key="thermal_light_dimming")
        == "critical"
    )
    assert classify_chart_marker_tone(kind="actuator", reason_key="x", priority="P1") == "warning"
    assert classify_chart_marker_tone(kind="safety", reason_key="custom") == "warning"
    assert classify_chart_marker_tone(kind="actuator", reason_key="mold_guard_purge") == "warning"
    assert (
        classify_chart_marker_tone(kind="actuator", reason_key="flowering_dark_period_light_on")
        == "warning"
    )
    assert classify_chart_marker_tone(kind="maintenance", reason_key="maintenance") == "info"
    assert classify_chart_marker_tone(kind="actuator", reason_key="pre_dark_purge") == "info"
    assert classify_chart_marker_tone(kind="phase_change", reason_key="phase_change") == "neutral"

    # Icon resolution.
    assert resolve_activity_icon("safety", reason_key="emergency_fire_shutdown") == "mdi:fire-alert"
    assert (
        resolve_activity_icon("maintenance", reason_key="paused_window_open")
        == "mdi:window-open-variant"
    )
    assert resolve_activity_icon("actuator", ActuatorRole.EXHAUST_FAN.value) == "mdi:fan"
    assert resolve_activity_icon("actuator", "unknown_role") == "mdi:greenhouse"
    assert resolve_activity_icon("phase_change") == "mdi:sprout-outline"
    assert resolve_activity_icon("unknown_kind") == "mdi:greenhouse"

    # Mutually exclusive category priority: safety -> irrigation -> climate -> manual_lifecycle.
    assert classify_activity_category({"kind": "safety", "role": "irrigation_valve"}) == "safety"
    assert classify_activity_category({"kind": "actuator", "priority": "P1"}) == "safety"
    assert (
        classify_activity_category(
            {"kind": "actuator", "role": "irrigation_valve", "priority": "P3"}
        )
        == "irrigation"
    )
    assert (
        classify_activity_category({"kind": "actuator", "priority": "P3"}, is_irrigation_zone=True)
        == "irrigation"
    )
    assert (
        classify_activity_category(
            {"kind": "actuator", "role": "exhaust_fan", "priority": "P3", "manual": False}
        )
        == "climate"
    )
    assert (
        classify_activity_category(
            {"kind": "actuator", "role": "exhaust_fan", "priority": "P3", "manual": True}
        )
        == "manual_lifecycle"
    )
    assert classify_activity_category({"kind": "phase_change"}) == "manual_lifecycle"


async def test_ringbuffer_lifecycle_pruning_stop_and_bare_hass_guards(
    hass: HomeAssistant,
) -> None:
    """Verify ringbuffer maxlen, pre-created context/ts, pruning, unload/remove, and bare mocks."""
    # Bare mock hass without dict hass.data degrades safely with no errors.
    bare_events: list[tuple[Any, ...]] = []
    bare_hass = cast(
        HomeAssistant,
        SimpleNamespace(
            data=None,
            bus=SimpleNamespace(
                async_fire=lambda *args, **kwargs: bare_events.append((args, kwargs))
            ),
        ),
    )
    async_fire_activity_event(
        bare_hass,
        name="Bare",
        kind="phase_change",
        reason_key="phase_change",
        entity_id="sensor.bare_status",
    )
    assert len(bare_events) == 1
    assert get_recent_activity_events(bare_hass) == ()
    clear_activity_buffer(bare_hass)
    assert prune_activity_buffer(bare_hass, entry_id="e1") == 0

    # Mock hass with dict hass.data but no async_listen_once / verify_event_loop_thread.
    dict_hass = cast(
        HomeAssistant,
        SimpleNamespace(
            data={},
            bus=SimpleNamespace(async_fire=lambda *args, **kwargs: None),
        ),
    )
    assert get_recent_activity_events(dict_hass) == ()
    assert prune_activity_buffer(dict_hass, entry_id="e1") == 0
    clear_activity_buffer(dict_hass)
    async_fire_activity_event(
        dict_hass,
        name="DictMock",
        kind="phase_change",
        reason_key="phase_change",
        entity_id="sensor.dict_status",
        device_id="dev-dict",
        entry_id="entry-dict",
    )
    assert len(get_recent_activity_events(dict_hass)) == 1
    assert prune_activity_buffer(dict_hass) == 0
    assert prune_activity_buffer(dict_hass, entity_ids=("SENSOR.DICT_STATUS",)) == 1
    assert get_recent_activity_events(dict_hass) == ()

    # Real HA: verify context_id + time_fired_ts alignment, maxlen, pruning, and stop cleanup.
    clear_activity_buffer(hass)
    captured: list[Event[dict[str, Any]]] = []

    @callback
    def _on_ev(event: Event[dict[str, Any]]) -> None:
        captured.append(event)

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_ev)
    try:
        ctx = Context()
        async_fire_activity_event(
            hass,
            name="Tent A",
            kind="phase_change",
            reason_key="phase_change",
            entity_id="sensor.a_status",
            device_id="dev-a",
            context=ctx,
            entry_id="entry-a",
        )
        await hass.async_block_till_done()
    finally:
        unsub()

    buffered = get_recent_activity_events(hass)
    assert len(buffered) == 1
    assert buffered[0].context_id == ctx.id
    assert buffered[0].time_fired_ts == pytest.approx(captured[0].time_fired_timestamp)

    # Prune by device_id and entry_id.
    async_fire_activity_event(
        hass,
        name="Tent B",
        kind="phase_change",
        reason_key="phase_change",
        entity_id="sensor.b_status",
        device_id="dev-b",
        entry_id="entry-b",
    )
    assert prune_activity_buffer(hass, device_ids=("dev-b",)) == 1
    assert len(get_recent_activity_events(hass)) == 1
    assert prune_activity_buffer(hass, device_ids=("dev-nonexistent",)) == 0
    assert prune_activity_buffer(hass, entry_id="entry-a") == 1
    assert get_recent_activity_events(hass) == ()

    # Cap at ACTIVITY_BUFFER_MAXLEN.
    for idx in range(ACTIVITY_BUFFER_MAXLEN + 15):
        async_fire_activity_event(
            hass,
            name=f"Ev {idx}",
            kind="phase_change",
            reason_key="phase_change",
            entry_id="entry-cap",
        )
    assert len(get_recent_activity_events(hass)) == ACTIVITY_BUFFER_MAXLEN

    # EVENT_HOMEASSISTANT_STOP clears buffer cleanly.
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await hass.async_block_till_done()
    assert get_recent_activity_events(hass) == ()

    # Entry unload & remove hooks in __init__.py.
    entry_1 = await create_tent(hass, "Buf Tent 1")
    entry_2 = await create_tent(hass, "Buf Tent 2")
    async_fire_activity_event(
        hass,
        name="Buf Tent 1",
        kind="phase_change",
        reason_key="phase_change",
        entry_id=entry_1.entry_id,
    )
    async_fire_activity_event(
        hass,
        name="Buf Tent 2",
        kind="phase_change",
        reason_key="phase_change",
        entry_id=entry_2.entry_id,
    )
    # Unloading entry_1 while entry_2 stays loaded preserves buffer; removing entry_1 prunes it.
    assert await hass.config_entries.async_unload(entry_1.entry_id)
    assert any(ev.entry_id == entry_2.entry_id for ev in get_recent_activity_events(hass))
    await hass.config_entries.async_remove(entry_1.entry_id)
    assert all(ev.entry_id != entry_1.entry_id for ev in get_recent_activity_events(hass))
    assert any(ev.entry_id == entry_2.entry_id for ev in get_recent_activity_events(hass))
    # Unloading the last remaining growbox clears the ringbuffer completely.
    assert await hass.config_entries.async_unload(entry_2.entry_id)
    assert get_recent_activity_events(hass) == ()


async def test_recorder_activity_query_indexed_edge_cases_and_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Verify read-only Recorder activity query with real SQLite schema and failure modes."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    start = now - timedelta(hours=6)

    # 1) Recorder unavailable.
    with patch(
        "custom_components.kraut_control.runs.recorder_queries.get_recorder_instance",
        return_value=None,
    ):
        res_unavail = await async_query_activity_events(
            hass,
            start_utc=start,
            end_utc=now,
            scan_limit=100,
            max_events=50,
            context="test",
        )
    assert res_unavail == RecorderActivityQueryResult(
        events=(), recorder_unavailable=True, truncated=False
    )

    # 2) Activity event excluded in Recorder config.
    excluded_rec = _make_fake_recorder(exclude_event_types={EVENT_KRAUT_CONTROL_ACTIVITY})
    res_excl = await async_query_activity_events(
        hass,
        start_utc=start,
        end_utc=now,
        scan_limit=100,
        max_events=50,
        context="test",
        recorder=excluded_rec,
    )
    assert res_excl.recorder_unavailable is True
    assert excluded_rec.calls == 0

    # 3) Inverted window returns empty immediately without hitting DB.
    ok_rec = _make_fake_recorder()
    res_inv = await async_query_activity_events(
        hass,
        start_utc=now,
        end_utc=start,
        scan_limit=100,
        max_events=50,
        context="test",
        recorder=ok_rec,
    )
    assert res_inv == RecorderActivityQueryResult(
        events=(), recorder_unavailable=False, truncated=False
    )
    assert ok_rec.calls == 0

    # 4) Executor error degrades cleanly without raising.
    boom_rec = _make_fake_recorder(fail=RuntimeError("db migrating"))
    res_err = await async_query_activity_events(
        hass,
        start_utc=start,
        end_utc=now,
        scan_limit=100,
        max_events=50,
        context="test",
        recorder=boom_rec,
    )
    assert res_err == RecorderActivityQueryResult(
        events=(), recorder_unavailable=True, truncated=False
    )

    # 5) Real SQLite Recorder tables: missing event_type_id, then populated rows + cache/corrupt.
    with _in_memory_recorder_db() as (session_factory, fake_scope):
        with patch("homeassistant.helpers.recorder.session_scope", fake_scope):
            res_empty_type = await async_query_activity_events(
                hass,
                start_utc=start,
                end_utc=now,
                scan_limit=100,
                max_events=50,
                context="test",
                recorder=ok_rec,
            )
            assert res_empty_type == RecorderActivityQueryResult(
                events=(), recorder_unavailable=False, truncated=False
            )

            ctx_a = ulid_now()
            ctx_b = ulid_now()
            with session_factory() as sess:
                ev_type = EventTypes(event_type=EVENT_KRAUT_CONTROL_ACTIVITY)
                sess.add(ev_type)
                sess.flush()

                shared_ok = EventData(
                    hash=1,
                    shared_data=json.dumps(
                        {
                            "name": "Tent 1",
                            "kind": "phase_change",
                            "reason_key": "phase_change",
                            "entity_id": "sensor.t1_status",
                        }
                    ),
                )
                shared_bad_json = EventData(hash=2, shared_data="{corrupt")
                shared_list_json = EventData(hash=3, shared_data="[1, 2]")
                shared_filtered = EventData(
                    hash=4,
                    shared_data=json.dumps(
                        {
                            "name": "Other",
                            "kind": "actuator",
                            "reason_key": "passive_exhaust_cooling",
                            "entity_id": "sensor.other_status",
                        }
                    ),
                )
                sess.add_all([shared_ok, shared_bad_json, shared_list_json, shared_filtered])
                sess.flush()

                base_ts = (now - timedelta(minutes=30)).timestamp()
                sess.add_all(
                    [
                        # Event 1: binary ULID context + shared_data cache miss
                        Events(
                            event_type_id=ev_type.event_type_id,
                            data_id=shared_ok.data_id,
                            time_fired_ts=base_ts + 40,
                            context_id_bin=ulid_to_bytes(ctx_a),
                        ),
                        # Event 2: same data_id (hits JSON cache!) + corrupt context_id_bin fallback
                        Events(
                            event_type_id=ev_type.event_type_id,
                            data_id=shared_ok.data_id,
                            time_fired_ts=base_ts + 30,
                            context_id_bin=b"short",
                            context_id=ctx_b,
                        ),
                        # Event 3: legacy event_data without data_id
                        Events(
                            event_type_id=ev_type.event_type_id,
                            data_id=None,
                            event_data=json.dumps(
                                {
                                    "name": "Tent 1",
                                    "kind": "maintenance",
                                    "reason_key": "maintenance",
                                    "entity_id": "sensor.t1_status",
                                }
                            ),
                            time_fired_ts=base_ts + 20,
                            context_id=None,
                        ),
                        # Event 4: filtered out by match_filter
                        Events(
                            event_type_id=ev_type.event_type_id,
                            data_id=shared_filtered.data_id,
                            time_fired_ts=base_ts + 15,
                        ),
                        # Corrupt JSON, non-dict JSON, empty event_data, non-finite timestamp
                        Events(
                            event_type_id=ev_type.event_type_id,
                            data_id=shared_bad_json.data_id,
                            time_fired_ts=base_ts + 10,
                        ),
                        Events(
                            event_type_id=ev_type.event_type_id,
                            data_id=shared_list_json.data_id,
                            time_fired_ts=base_ts + 9,
                        ),
                        Events(
                            event_type_id=ev_type.event_type_id,
                            data_id=None,
                            event_data="",
                            time_fired_ts=base_ts + 8,
                        ),
                        Events(
                            event_type_id=ev_type.event_type_id,
                            data_id=shared_ok.data_id,
                            time_fired_ts=None,
                        ),
                    ]
                )
                sess.commit()

            # Filtered query matching all 3 Tent 1 events.
            res_all = await async_query_activity_events(
                hass,
                start_utc=start,
                end_utc=now,
                scan_limit=100,
                max_events=10,
                match_filter=lambda d: d.get("entity_id") == "sensor.t1_status",
                context="test",
                recorder=ok_rec,
            )
            assert res_all.recorder_unavailable is False
            assert res_all.truncated is False
            assert len(res_all.events) == 3
            assert res_all.events[0].context_id == ctx_a
            assert res_all.events[1].context_id == ctx_b
            assert res_all.events[2].context_id is None

            # max_events truncation.
            res_max = await async_query_activity_events(
                hass,
                start_utc=start,
                end_utc=now,
                scan_limit=100,
                max_events=2,
                match_filter=lambda d: d.get("entity_id") == "sensor.t1_status",
                context="test",
                recorder=ok_rec,
            )
            assert res_max.truncated is True
            assert len(res_max.events) == 2

            # scan_limit truncation (without match_filter).
            res_scan = await async_query_activity_events(
                hass,
                start_utc=start,
                end_utc=now,
                scan_limit=2,
                max_events=50,
                context="test",
                recorder=ok_rec,
            )
            assert res_scan.truncated is True
            assert len(res_scan.events) == 2

    # Non-finite time_fired_ts row returned by DB is skipped safely.
    class _NanSession:
        def __init__(self) -> None:
            self._step = 0

        def execute(self, _stmt: Any) -> Any:
            self._step += 1
            if self._step == 1:
                return SimpleNamespace(scalar_one_or_none=lambda: 1)
            return SimpleNamespace(
                all=lambda: [
                    (1, float("nan"), None, None, None, None, '{"kind":"phase_change"}'),
                ]
            )

    @contextmanager
    def _nan_session_scope(**_kwargs: Any) -> Iterator[_NanSession]:
        yield _NanSession()

    with patch("homeassistant.helpers.recorder.session_scope", _nan_session_scope):
        nan_res = _query_activity_events_sync(
            hass,
            start_ts=start.timestamp(),
            end_ts=now.timestamp(),
            scan_limit=10,
            max_events=10,
            match_filter=None,
        )
    assert nan_res == RecorderActivityQueryResult(
        events=(), recorder_unavailable=False, truncated=False
    )


async def test_activity_history_builder_scopes_dedupe_fallbacks_and_markers(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify full widget builder: scopes, disabled/device/pre-upgrade attribution, dedupe, clamp."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    clear_activity_buffer(hass)

    # 0) No loaded entries -> not found.
    empty_res = await async_build_activity_history_response(
        hass,
        scope="growbox",
        growbox="Missing",
        range_key="invalid_range",
        language="en",
    )
    assert empty_res["found"] is False
    assert empty_res["range"] == "24h"
    assert empty_res["empty_message"]
    assert resolve_activity_history_entry_ids(hass, {"scope": "all"}) is None

    # Set up two tents sharing one Lung Room, plus an irrigation zone on Tent A.
    _register_noop_services(hass)
    hass.states.async_set("sensor.ah_a_t", "24.5")
    hass.states.async_set("sensor.ah_a_h", "55.0")
    hass.states.async_set("sensor.ah_b_t", "24.0")
    hass.states.async_set("sensor.ah_b_h", "54.0")
    hass.states.async_set("sensor.ah_lr_t", "21.0")
    hass.states.async_set("sensor.ah_lr_h", "50.0")
    hass.states.async_set("switch.ah_pump", "off")

    entry_a = make_growbox_entry(
        entry_id="01KRAUTAHENTRYA000000001",
        unique_id="ah_tent_a",
        name="Tent Alpha",
        temp_sensors=("sensor.ah_a_t",),
        humidity_sensors=("sensor.ah_a_h",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement Room",
                "unique_id": "lr_basement",
                "data": {
                    CONF_ROOM_NAME: "Basement Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.ah_lr_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ah_lr_h"],
                },
            },
            {
                "subentry_id": "sub_irr_a",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "irr_bed_1",
                "data": {
                    CONF_ZONE_NAME: "Bed 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.ah_pump",
                    CONF_IRRIGATION_MODE: IrrigationMode.INTERVAL.value,
                },
            },
        ],
    )
    entry_b = make_growbox_entry(
        entry_id="01KRAUTAHENTRYB000000002",
        unique_id="ah_tent_b",
        name="Tent Beta",
        temp_sensors=("sensor.ah_b_t",),
        humidity_sensors=("sensor.ah_b_h",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_b",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement Room",
                "unique_id": "lr_basement",
                "data": {
                    CONF_ROOM_NAME: "Basement Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.ah_lr_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ah_lr_h"],
                },
            }
        ],
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()
    clear_activity_buffer(hass)

    a_dev, a_status = resolve_device_and_status_entity(
        hass, entry_id=entry_a.entry_id, status_key="status"
    )
    lr_a_dev, lr_a_status = resolve_device_and_status_entity(
        hass, entry_id=entry_a.entry_id, status_key="lung_room_status", subentry_id="sub_lr_a"
    )
    lr_b_dev, lr_b_status = resolve_device_and_status_entity(
        hass, entry_id=entry_b.entry_id, status_key="lung_room_status", subentry_id="sub_lr_b"
    )
    irr_dev, irr_status = resolve_device_and_status_entity(
        hass, entry_id=entry_a.entry_id, status_key="irrigation_status", subentry_id="sub_irr_a"
    )
    assert a_status and lr_a_status and lr_b_status and irr_status

    # Disable Tent A's irrigation status entity to verify disabled entities remain attributable.
    ent_reg = er.async_get(hass)
    ent_reg.async_update_entity(irr_status, disabled_by=er.RegistryEntryDisabler.USER)

    # Create custom extra entities on Tent A with device_id and without device_id.
    ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        f"{entry_a.entry_id}_custom_extra",
        config_entry=entry_a,
        device_id=a_dev,
    )
    ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        f"{entry_a.entry_id}_custom_nodev",
        config_entry=entry_a,
        device_id=None,
    )

    now_ts = datetime(2026, 6, 15, 12, 0, tzinfo=UTC).timestamp()
    shared_ctx = ulid_now()
    long_detail = "X" * 900

    # Fire live events into ringbuffer.
    async_fire_activity_event(
        hass,
        name="Tent Alpha",
        kind="actuator",
        reason_key="passive_exhaust_cooling",
        entity_id=a_status,
        device_id=a_dev,
        role=ActuatorRole.EXHAUST_FAN.value,
        target_entity_id="heater:climate.dual_unit",
        from_state=20,
        to_state=50,
        priority="P3",
        detail=long_detail,
        context=Context(id=shared_ctx),
        entry_id=entry_a.entry_id,
    )
    async_fire_activity_event(
        hass,
        name="Basement Room",
        kind="safety",
        reason_key="lung_room_mold_ceiling",
        entity_id=lr_b_status,
        device_id=lr_b_dev,
        priority="P1",
        entry_id=entry_b.entry_id,
    )
    # Disabled irrigation entity event.
    async_fire_activity_event(
        hass,
        name="Bed 1",
        kind="actuator",
        reason_key="active_irrigation_pulse",
        entity_id=irr_status,
        device_id=irr_dev,
        role=ActuatorRole.IRRIGATION_VALVE.value,
        to_state="on",
        priority="P3",
        entry_id=entry_a.entry_id,
    )
    # Pre-upgrade fallback: lung_room_mold_ceiling logged on tent status -> attributed to Lung Room!
    async_fire_activity_event(
        hass,
        name="Tent Alpha",
        kind="actuator",
        reason_key="arbiter_room_ventilation_boost",
        entity_id=a_status,
        device_id=a_dev,
        role=ActuatorRole.ROOM_VENTILATION.value,
        to_state=80,
        priority="P3",
        entry_id=entry_a.entry_id,
    )

    # Mock Recorder returning duplicate of shared_ctx + device-only fallback + unknown entity event.
    recorder_events = (
        # Exact duplicate of ringbuffer shared_ctx -> must collapse to 1 item!
        RecordedActivityEvent(
            time_fired_ts=now_ts,
            context_id=shared_ctx,
            data=MappingProxyType(
                {
                    "name": "Tent Alpha",
                    "kind": "actuator",
                    "reason_key": "passive_exhaust_cooling",
                    "entity_id": a_status,
                    "device_id": a_dev,
                    "role": ActuatorRole.EXHAUST_FAN.value,
                    "target_entity_id": "heater:climate.dual_unit",
                    "from_state": 20,
                    "to_state": 50,
                    "priority": "P3",
                    "detail": long_detail,
                }
            ),
        ),
        # Device-ID fallback event (no entity_id key, context_id=None -> timestamp dedupe).
        RecordedActivityEvent(
            time_fired_ts=now_ts - 120.0,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": "Tent Alpha",
                    "kind": "phase_change",
                    "reason_key": "phase_change",
                    "device_id": a_dev,
                    "from_state": "early_veg",
                    "to_state": "late_veg",
                }
            ),
        ),
        # Unowned event (neither entity nor device belongs to any loaded entry) -> ignored.
        RecordedActivityEvent(
            time_fired_ts=now_ts - 60.0,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": "Ghost",
                    "kind": "phase_change",
                    "reason_key": "phase_change",
                    "entity_id": "sensor.ghost_status",
                }
            ),
        ),
    )

    async def _fake_query(*args: Any, **kwargs: Any) -> RecorderActivityQueryResult:
        del args
        match_filter = kwargs.get("match_filter")
        filtered = tuple(
            ev for ev in recorder_events if match_filter is None or match_filter(ev.data)
        )
        return RecorderActivityQueryResult(
            events=filtered,
            recorder_unavailable=False,
            truncated=False,
        )

    with patch(
        "custom_components.kraut_control.frontend.widgets.activity_history.async_query_activity_events",
        side_effect=_fake_query,
    ):
        # Scope="all": 5 unique events (1 climate deduped, 1 safety on LR, 1 irr disabled,
        # 1 pre-upgrade LR ventilation, 1 device-fallback phase_change).
        all_res = await async_build_activity_history_response(
            hass,
            scope="all",
            range_key="24h",
            language="en",
        )
        assert all_res["found"] is True
        assert all_res["category_counts"]["all"] == 5
        assert (
            all_res["category_counts"]["safety"]
            + all_res["category_counts"]["climate"]
            + all_res["category_counts"]["irrigation"]
            + all_res["category_counts"]["manual_lifecycle"]
            == 5
        )
        assert len(all_res["items"]) == 5
        assert all_res["markers"] == []
        # target_entity_id stripped of role prefix, priority omitted from message, detail clamped.
        exhaust_item = next(
            it for it in all_res["items"] if it["reason_key"] == "passive_exhaust_cooling"
        )
        assert exhaust_item["target_entity_id"] == "climate.dual_unit"
        assert exhaust_item["priority"] == "P3"
        assert "P3" not in exhaust_item["message"]
        assert len(exhaust_item["message"]) < 650

        # Pre-upgrade ventilation event was attributed to Basement Room (lung_room).
        vent_item = next(
            it for it in all_res["items"] if it["reason_key"] == "arbiter_room_ventilation_boost"
        )
        assert vent_item["zone_kind"] == "lung_room"
        assert vent_item["zone_name"] == "Basement Room"

        # Scope="growbox" with include_linked_lung_room=False vs True.
        gb_only = await async_build_activity_history_response(
            hass,
            scope="growbox",
            growbox="Tent Alpha",
            include_linked_lung_room=False,
            range_key="6h",
        )
        assert gb_only["found"] is True
        assert gb_only["entry_id"] == entry_a.entry_id
        assert gb_only["room_name"] == "Basement Room"
        assert all(it["zone_kind"] == "growbox" for it in gb_only["items"])

        gb_with_lr = await async_build_activity_history_response(
            hass,
            scope="growbox",
            growbox="Tent Alpha",
            include_linked_lung_room=True,
            range_key="6h",
        )
        assert any(it["zone_kind"] == "lung_room" for it in gb_with_lr["items"])

        # Scope="lung_room" by room_key, room name, slug, external room sensor, tent entity, default.
        room_key = gb_only["room_key"]
        assert room_key is not None
        lr_variants: tuple[tuple[str | None, str | None, str | None, str | None], ...] = (
            ("lung_room", None, room_key, None),
            ("lung_room", None, "basement room", None),
            ("lung_room", None, "basement-room", None),
            ("lung_room", None, None, "sensor.ah_lr_t"),
            ("lung_room", None, None, a_status),
            ("lung_room", "Tent Alpha", None, None),
            ("lung_room", None, None, None),
            (None, None, None, "sensor.ah_lr_t"),
            (None, None, "Basement Room", None),
        )
        for v_scope, v_gb, v_room, v_eid in lr_variants:
            lr_res = await async_build_activity_history_response(
                hass,
                scope=v_scope,
                growbox=v_gb,
                room=v_room,
                entity_id=v_eid,
            )
            assert lr_res["found"] is True
            assert lr_res["scope"] == "lung_room"
            assert lr_res["room_key"] == room_key
            assert len(lr_res["items"]) == 2

        # Explicit scope="growbox" with a lung-room sensor entity_id falls back cleanly.
        gb_from_lr_sensor = await async_build_activity_history_response(
            hass, scope="growbox", entity_id="sensor.ah_lr_t"
        )
        assert gb_from_lr_sensor["found"] is True
        assert gb_from_lr_sensor["scope"] == "growbox"

        # Implicit growbox inference from external tent sensor (including non-first Tent B!) & growbox.
        ext_tent_b_res = await async_build_activity_history_response(
            hass, entity_id="sensor.ah_b_t"
        )
        assert ext_tent_b_res["found"] is True
        assert ext_tent_b_res["scope"] == "growbox"
        assert ext_tent_b_res["entry_id"] == entry_b.entry_id

        implicit_gb_res = await async_build_activity_history_response(hass, growbox="Tent Alpha")
        assert implicit_gb_res["found"] is True
        assert implicit_gb_res["scope"] == "growbox"

        implicit_all_res = await async_build_activity_history_response(
            hass, scope="unsupported_scope"
        )
        assert implicit_all_res["found"] is True
        assert implicit_all_res["scope"] == "all"

        # Not-found cases for unknown room (including punctuation-only slug), unknown entity_id, growbox.
        assert (
            await async_build_activity_history_response(
                hass, scope="lung_room", room="No Such Room"
            )
        )["found"] is False
        assert (await async_build_activity_history_response(hass, scope="lung_room", room="!!!"))[
            "found"
        ] is False
        assert (
            await async_build_activity_history_response(
                hass, scope="lung_room", entity_id="sensor.unknown_xyz"
            )
        )["found"] is False
        assert (
            await async_build_activity_history_response(
                hass, scope="growbox", growbox="No Such Tent"
            )
        )["found"] is False

        # markers_only=True returns ascending markers and empty items.
        markers_res = await async_build_activity_history_response(
            hass,
            scope="all",
            range_key="7d",
            markers_only=True,
        )
        assert markers_res["found"] is True
        assert markers_res["items"] == []
        assert len(markers_res["markers"]) == 2
        assert (
            markers_res["markers"][0]["timestamp_utc"] <= markers_res["markers"][1]["timestamp_utc"]
        )

        # max_events truncation across merged buffer + recorder events.
        capped_res = await async_build_activity_history_response(
            hass,
            scope="all",
            max_events=2,
        )
        assert capped_res["truncated"] is True
        assert len(capped_res["items"]) == 2

    # Subscription entry-ID scope resolution.
    assert resolve_activity_history_entry_ids(
        hass, {"scope": "growbox", "growbox": "Tent Alpha", "include_linked_lung_room": False}
    ) == frozenset({entry_a.entry_id})
    assert resolve_activity_history_entry_ids(
        hass, {"scope": "growbox", "growbox": "Tent Alpha", "include_linked_lung_room": True}
    ) == frozenset({entry_a.entry_id, entry_b.entry_id})
    assert resolve_activity_history_entry_ids(
        hass, {"scope": "lung_room", "room": "Basement Room"}
    ) == frozenset({entry_a.entry_id, entry_b.entry_id})


async def test_zone_attribution_fixes_exclusions_calibration_safety_and_window_open(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify zone-attribution fixes across exclusions, calibration, safety, and window-open."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    _register_noop_services(hass)

    hass.states.async_set("sensor.za_a_t", "24.5")
    hass.states.async_set("sensor.za_a_h", "55.0")
    hass.states.async_set("sensor.za_b_t", "24.5")
    hass.states.async_set("sensor.za_b_h", "55.0")
    hass.states.async_set("sensor.za_lr_t", "21.0")
    hass.states.async_set("sensor.za_lr_h", "50.0")
    hass.states.async_set("binary_sensor.za_win", "off")
    hass.states.async_set(
        "select.za_vent",
        "low",
        {"options": ["inactive", "low", "medium", "high"]},
    )

    lr_sub_data = {
        CONF_ROOM_NAME: "Utility Room",
        CONF_ROOM_TEMP_SENSORS: ["sensor.za_lr_t"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.za_lr_h"],
        CONF_ROOM_VENTILATION_ENTITY: "select.za_vent",
        CONF_WINDOW_SENSORS: ["binary_sensor.za_win"],
    }
    entry_a = make_growbox_entry(
        entry_id="01KRAUTZAENTRYA000000001",
        unique_id="za_tent_a",
        name="ZA Tent A",
        temp_sensors=("sensor.za_a_t",),
        humidity_sensors=("sensor.za_a_h",),
        subentries_data=[
            {
                "subentry_id": "za_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Utility Room",
                "unique_id": "lr_utility",
                "data": lr_sub_data,
            }
        ],
    )
    entry_b = make_growbox_entry(
        entry_id="01KRAUTZAENTRYB000000002",
        unique_id="za_tent_b",
        name="ZA Tent B",
        temp_sensors=("sensor.za_b_t",),
        humidity_sensors=("sensor.za_b_h",),
        subentries_data=[
            {
                "subentry_id": "za_lr_b",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Utility Room",
                "unique_id": "lr_utility",
                "data": lr_sub_data,
            }
        ],
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    _, lr_a_status = resolve_device_and_status_entity(
        hass, entry_id=entry_a.entry_id, status_key="lung_room_status", subentry_id="za_lr_a"
    )
    _, lr_b_status = resolve_device_and_status_entity(
        hass, entry_id=entry_b.entry_id, status_key="lung_room_status", subentry_id="za_lr_b"
    )
    assert lr_a_status and lr_b_status

    # 1) Exclusions: Lung-Room actuator exclusion logs on lung_room_status.
    clear_activity_buffer(hass)
    await coord_a.async_set_actuator_exclusion("select.za_vent", excluded=True, duration_minutes=30)
    excl_events = [
        ev for ev in get_recent_activity_events(hass) if ev.data.get("kind") == "actuator_exclusion"
    ]
    assert len(excl_events) == 1
    assert excl_events[0].data["entity_id"] == lr_a_status
    assert excl_events[0].data["name"] == "Utility Room"
    await coord_a.async_set_actuator_exclusion("select.za_vent", excluded=False)

    # 2) Calibration: Lung-Room sensor calibration logs on lung_room_status.
    clear_activity_buffer(hass)
    conn = FakeWsConnection(is_admin=True)
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 1,
            "type": WS_TYPE_SET_SENSOR_CALIBRATION,
            "entry_id": entry_a.entry_id,
            "entity_id": "sensor.za_lr_t",
            "offset": 0.5,
            "calibrated_at": "2026-06-15",
            "language": "en",
        },
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    cal_events = [
        ev for ev in get_recent_activity_events(hass) if ev.data.get("kind") == "sensor_calibration"
    ]
    assert len(cal_events) == 1
    assert cal_events[0].data["entity_id"] == lr_a_status
    assert cal_events[0].data["name"] == "Utility Room"

    # 3) Safety events: ZoneKind.LUNG_ROOM logs on lung_room_status and deduplicates across siblings!
    clear_activity_buffer(hass)
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    lr_safety_tick = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        commands=(),
        safety_events=(
            SafetyEvent(
                code="lung_room_mold_ceiling",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="lung_room_mold_ceiling",
                zone=ZoneKind.LUNG_ROOM,
            ),
        ),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
    )
    emit_safety_and_hold_activities(coord_a, lr_safety_tick, {}, now_utc=now_utc)
    emit_safety_and_hold_activities(coord_b, lr_safety_tick, {}, now_utc=now_utc)
    safety_events = [
        ev
        for ev in get_recent_activity_events(hass)
        if ev.data.get("reason_key") == "lung_room_mold_ceiling"
    ]
    assert len(safety_events) == 1
    assert safety_events[0].data["entity_id"] == lr_a_status
    assert safety_events[0].data["name"] == "Utility Room"

    # Standby sibling must NOT clear the active room safety dedupe code.
    standby_tick = TickResult(
        status=ControllerStatus.STANDBY,
        reason_key="standby",
        active_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
    )
    emit_safety_and_hold_activities(coord_b, standby_tick, {}, now_utc=now_utc)
    emit_safety_and_hold_activities(coord_a, lr_safety_tick, {}, now_utc=now_utc)
    assert (
        sum(
            1
            for ev in get_recent_activity_events(hass)
            if ev.data.get("reason_key") == "lung_room_mold_ceiling"
        )
        == 1
    )

    # Fallback when no shared room runtime is registered on domain_arbiter.
    fallback_grace = StartupGraceTracker(hass)
    empty_arbiter = LungRoomDomainCoordinator(hass, startup_grace=fallback_grace)
    coord_fallback = KrautControlCoordinator(
        hass,
        entry=entry_a,
        store=KrautControlStore(hass, entry_a.entry_id),
        state=StoredGrowboxState(),
        startup_grace=fallback_grace,
        override_tracker=ManualOverrideTracker(hass, startup_grace=fallback_grace),
        adapters={},
        domain_arbiter=empty_arbiter,
    )
    # Force unregistered room_key to hit the per-coordinator fallback path.
    coord_fallback._room_key = "unregistered_room"
    clear_activity_buffer(hass)
    emit_safety_and_hold_activities(coord_fallback, lr_safety_tick, {}, now_utc=now_utc)
    emit_safety_and_hold_activities(coord_fallback, lr_safety_tick, {}, now_utc=now_utc)
    fb_events = [
        ev
        for ev in get_recent_activity_events(hass)
        if ev.data.get("reason_key") == "lung_room_mold_ceiling"
    ]
    assert len(fb_events) == 1
    assert fb_events[0].data["entity_id"] == lr_a_status

    # 4) Lung-Room window_open_paused rising edge emits maintenance/paused_window_open when no
    # actuator command logged paused_window_open, and does NOT duplicate on steady state.
    assert coord_a.room_key is not None
    # Make sure no room actuators are commanded on window-open by using a sensor-only room!
    hass.states.async_set("sensor.wo_t", "24.5")
    hass.states.async_set("sensor.wo_h", "55.0")
    hass.states.async_set("sensor.wo_lr_t", "21.0")
    hass.states.async_set("sensor.wo_lr_h", "50.0")
    hass.states.async_set("binary_sensor.wo_win", "off")
    wo_entry = make_growbox_entry(
        entry_id="01KRAUTWOENTRY0000000001",
        unique_id="wo_tent",
        name="WO Tent",
        temp_sensors=("sensor.wo_t",),
        humidity_sensors=("sensor.wo_h",),
        subentries_data=[
            {
                "subentry_id": "wo_lr",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Sensor Room",
                "unique_id": "lr_sensor_room",
                "data": {
                    CONF_ROOM_NAME: "Sensor Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.wo_lr_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.wo_lr_h"],
                    CONF_WINDOW_SENSORS: ["binary_sensor.wo_win"],
                },
            }
        ],
    )
    wo_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(wo_entry.entry_id)
    await hass.async_block_till_done()
    wo_coord = wo_entry.runtime_data.coordinator
    _, wo_lr_status = resolve_device_and_status_entity(
        hass, entry_id=wo_entry.entry_id, status_key="lung_room_status", subentry_id="wo_lr"
    )
    assert wo_coord.room_key is not None

    clear_activity_buffer(hass)
    demand_closed = LungRoomDemand(
        growbox_id=wo_entry.entry_id,
        phase=GrowthPhase.EARLY_VEG,
        operating_mode=OperatingMode.AUTOPILOT,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        window_open=False,
    )
    demand_open = LungRoomDemand(
        growbox_id=wo_entry.entry_id,
        phase=GrowthPhase.EARLY_VEG,
        operating_mode=OperatingMode.AUTOPILOT,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        window_open=True,
    )
    arbiter = wo_coord.domain_arbiter
    await arbiter.async_update_demand(
        wo_coord.room_key, wo_entry.entry_id, demand_closed, now_utc=now_utc
    )
    await arbiter.async_update_demand(
        wo_coord.room_key, wo_entry.entry_id, demand_open, now_utc=now_utc
    )
    await arbiter.async_update_demand(
        wo_coord.room_key, wo_entry.entry_id, demand_open, now_utc=now_utc
    )

    wo_events = [
        ev
        for ev in get_recent_activity_events(hass)
        if ev.data.get("kind") == "maintenance"
        and ev.data.get("reason_key") == "paused_window_open"
    ]
    assert len(wo_events) == 1
    assert wo_events[0].data["entity_id"] == wo_lr_status
    assert wo_events[0].data["name"] == "Sensor Room"

    # Also verify primary_entry_id=None branch of _emit_window_open_pause_event is a safe no-op.
    wo_room = arbiter._rooms[wo_coord.room_key]
    arbiter._emit_window_open_pause_event(wo_room, primary_entry_id=None)
    assert arbiter.room_activity_tracker(wo_coord.room_key) is wo_room.activity
    assert arbiter.room_activity_tracker(None) is None

    # When a room actuator DOES dispatch a paused_window_open command on the rising edge,
    # no duplicate maintenance/paused_window_open event is emitted.
    hass.states.async_set("switch.za_dehum", "on")
    hass.states.async_set("binary_sensor.za_win_act", "off")
    hass.states.async_set("sensor.za_act_t", "24.5")
    hass.states.async_set("sensor.za_act_h", "55.0")
    hass.states.async_set("sensor.za_act_lr_t", "21.0")
    hass.states.async_set("sensor.za_act_lr_h", "65.0")
    from custom_components.kraut_control.const import CONF_ROOM_DEHUMIDIFIER

    act_wo_entry = make_growbox_entry(
        entry_id="01KRAUTWOACTENTRY0000001",
        unique_id="wo_act_tent",
        name="WO Act Tent",
        temp_sensors=("sensor.za_act_t",),
        humidity_sensors=("sensor.za_act_h",),
        subentries_data=[
            {
                "subentry_id": "wo_act_lr",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Dehum Room",
                "unique_id": "lr_dehum_room",
                "data": {
                    CONF_ROOM_NAME: "Dehum Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.za_act_lr_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.za_act_lr_h"],
                    CONF_WINDOW_SENSORS: ["binary_sensor.za_win_act"],
                    CONF_ROOM_DEHUMIDIFIER: "switch.za_dehum",
                },
            }
        ],
    )
    act_wo_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(act_wo_entry.entry_id)
    await hass.async_block_till_done()
    act_wo_coord = act_wo_entry.runtime_data.coordinator
    assert act_wo_coord.room_key is not None
    act_arbiter = act_wo_coord.domain_arbiter

    await act_arbiter.async_update_demand(
        act_wo_coord.room_key,
        act_wo_entry.entry_id,
        LungRoomDemand(
            growbox_id=act_wo_entry.entry_id,
            phase=GrowthPhase.EARLY_VEG,
            operating_mode=OperatingMode.AUTOPILOT,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            window_open=False,
            request_dehumidify=True,
        ),
        now_utc=now_utc,
    )
    clear_activity_buffer(hass)
    hass.states.async_set("switch.za_dehum", "on")
    await act_arbiter.async_update_demand(
        act_wo_coord.room_key,
        act_wo_entry.entry_id,
        LungRoomDemand(
            growbox_id=act_wo_entry.entry_id,
            phase=GrowthPhase.EARLY_VEG,
            operating_mode=OperatingMode.AUTOPILOT,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            window_open=True,
            request_dehumidify=True,
        ),
        now_utc=now_utc + timedelta(minutes=10),
    )
    act_wo_events = get_recent_activity_events(hass)
    assert any(
        ev.data.get("kind") == "actuator" and ev.data.get("reason_key") == "paused_window_open"
        for ev in act_wo_events
    )
    assert not any(
        ev.data.get("kind") == "maintenance" and ev.data.get("reason_key") == "paused_window_open"
        for ev in act_wo_events
    )


async def test_activity_ws_subscriptions_topic_isolation_and_schema_validation(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify activity vs marker topic isolation, zero DB flood on P3 ticks, and WS validation."""
    monkeypatch.setattr(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0)
    assert FRONTEND_TOPIC_ACTIVITY not in ALL_SUBSCRIPTION_TOPICS
    assert FRONTEND_TOPIC_ACTIVITY_MARKER not in ALL_SUBSCRIPTION_TOPICS

    entry_a = await create_tent(hass, "Sub Act Tent A")
    entry_b = await create_tent(hass, "Sub Act Tent B")
    clear_activity_buffer(hass)

    _, status_a = resolve_device_and_status_entity(
        hass, entry_id=entry_a.entry_id, status_key="status"
    )
    _, status_b = resolve_device_and_status_entity(
        hass, entry_id=entry_b.entry_id, status_key="status"
    )
    assert status_a and status_b

    # Validate dashboard_config accepts view="activity".
    ws_handlers = hass.data["websocket_api"]
    _, dash_schema = ws_handlers[WS_TYPE_DASHBOARD_CONFIG]
    validated_dash = dash_schema({"id": 1, "type": WS_TYPE_DASHBOARD_CONFIG, "view": "activity"})
    assert validated_dash["view"] == "activity"

    # Validate activity_history schema rejects invalid scope, range, and bool/oob max_events.
    _, act_schema = ws_handlers[WS_TYPE_ACTIVITY_HISTORY]
    for bad in (
        {"id": 1, "type": WS_TYPE_ACTIVITY_HISTORY, "scope": "invalid"},
        {"id": 1, "type": WS_TYPE_ACTIVITY_HISTORY, "range": "30d"},
        {"id": 1, "type": WS_TYPE_ACTIVITY_HISTORY, "max_events": 0},
        {"id": 1, "type": WS_TYPE_ACTIVITY_HISTORY, "max_events": 601},
        {"id": 1, "type": WS_TYPE_ACTIVITY_HISTORY, "max_events": True},
    ):
        with pytest.raises(vol.Invalid):
            act_schema(bad)

    # Subscribe to: (1) full activity for Tent A, (2) markers_only for Tent A, (3) nav_summary for Tent A.
    conn = FakeWsConnection()
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 10,
            "type": WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
            "scope": "growbox",
            "growbox": entry_a.title,
            "range": "24h",
            "language": "en",
        },
    )
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 11,
            "type": WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
            "scope": "growbox",
            "growbox": entry_a.title,
            "range": "24h",
            "markers_only": True,
            "language": "en",
        },
    )
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 12,
            "type": WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
            "growbox": entry_a.title,
            "language": "en",
        },
    )
    await conn.wait_for_messages(3)
    await _drain_loop(hass)
    conn.messages.clear()

    # 1) Routine TICK does not wake activity or marker streams.
    async_notify_frontend_update(hass, entry_id=entry_a.entry_id, topic=FRONTEND_TOPIC_TICK)
    await _drain_loop(hass)
    assert conn.messages == []

    # 2) Activity event on Tent B does not wake Tent A's streams.
    async_fire_activity_event(
        hass,
        name=entry_b.title,
        kind="safety",
        reason_key="water_leak_detected",
        entity_id=status_b,
        priority="P0",
    )
    await _drain_loop(hass)
    assert conn.messages == []

    # 3) Routine P3 actuator event on Tent A wakes ONLY stream 10 (activity), NOT 11 (markers) or 12 (nav)!
    async_fire_activity_event(
        hass,
        name=entry_a.title,
        kind="actuator",
        reason_key="passive_exhaust_cooling",
        entity_id=status_a,
        role=ActuatorRole.EXHAUST_FAN.value,
        to_state=45,
        priority="P3",
    )
    await conn.wait_for_messages(1)
    await _drain_loop(hass)
    assert [m["id"] for m in conn.messages] == [10]
    assert len(conn.messages[0]["event"]["items"]) == 1
    conn.messages.clear()

    # 4) Marker event (phase_change) on Tent A wakes BOTH stream 10 and stream 11, NOT 12 (nav)!
    async_fire_activity_event(
        hass,
        name=entry_a.title,
        kind="phase_change",
        reason_key="phase_change",
        entity_id=status_a,
        from_state="early_veg",
        to_state="late_veg",
    )
    await conn.wait_for_messages(2)
    await _drain_loop(hass)
    pushed_ids = {m["id"] for m in conn.messages}
    assert pushed_ids == {10, 11}
    marker_push = next(m["event"] for m in conn.messages if m["id"] == 11)
    assert len(marker_push["markers"]) == 1
    assert marker_push["markers"][0]["tone"] == "neutral"

    # Clean unsubscribe.
    for unsub in list(conn.subscriptions.values()):
        unsub()


async def test_audit_hardening_first_boot_dedupe_shared_safety_default_room_and_clamping(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify first-boot attribution, dedupe, shared safety latching, default room, and clamping."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    monkeypatch.setattr(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0)
    _register_noop_services(hass)
    clear_activity_buffer(hass)

    hass.states.async_set("sensor.au_a_t", "24.5")
    hass.states.async_set("sensor.au_a_h", "55.0")
    hass.states.async_set("sensor.au_b_t", "24.0")
    hass.states.async_set("sensor.au_b_h", "54.0")
    hass.states.async_set("sensor.au_c_t", "23.5")
    hass.states.async_set("sensor.au_c_h", "53.0")
    hass.states.async_set("sensor.au_lr1_t", "21.0")
    hass.states.async_set("sensor.au_lr1_h", "50.0")
    hass.states.async_set("sensor.au_lr2_t", "20.5")
    hass.states.async_set("sensor.au_lr2_h", "49.0")
    hass.states.async_set("switch.au_pump", "off")

    # Room 1 ("Alpha Room") is owned by a STANDBY tent; Room 2 ("Zulu Room") is shared by two
    # tents (Tent B AUTOPILOT, Tent C ADVISOR) so default lung room must prefer active Zulu Room.
    lr1_data = {
        CONF_ROOM_NAME: "Alpha Room",
        CONF_ROOM_TEMP_SENSORS: ["sensor.au_lr1_t"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.au_lr1_h"],
    }
    lr2_data = {
        CONF_ROOM_NAME: "Zulu Room",
        CONF_ROOM_TEMP_SENSORS: ["sensor.au_lr2_t"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.au_lr2_h"],
    }
    entry_a = make_growbox_entry(
        entry_id="01KRAUTAUENTRYA000000001",
        unique_id="au_tent_a",
        name="Audit Tent A",
        temp_sensors=("sensor.au_a_t",),
        humidity_sensors=("sensor.au_a_h",),
        subentries_data=[
            {
                "subentry_id": "au_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Alpha Room",
                "unique_id": "lr_alpha",
                "data": lr1_data,
            },
            {
                "subentry_id": "au_irr_a",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "irr_au_1",
                "data": {
                    CONF_ZONE_NAME: "Bed 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.au_pump",
                    CONF_IRRIGATION_MODE: IrrigationMode.INTERVAL.value,
                },
            },
        ],
    )
    entry_b = make_growbox_entry(
        entry_id="01KRAUTAUENTRYB000000002",
        unique_id="au_tent_b",
        name="Audit Tent B",
        temp_sensors=("sensor.au_b_t",),
        humidity_sensors=("sensor.au_b_h",),
        subentries_data=[
            {
                "subentry_id": "au_lr_b",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Zulu Room",
                "unique_id": "lr_zulu",
                "data": lr2_data,
            }
        ],
    )
    entry_c = make_growbox_entry(
        entry_id="01KRAUTAUENTRYC000000003",
        unique_id="au_tent_c",
        name="Audit Tent C",
        temp_sensors=("sensor.au_c_t",),
        humidity_sensors=("sensor.au_c_h",),
        subentries_data=[
            {
                "subentry_id": "au_lr_c",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Zulu Room",
                "unique_id": "lr_zulu",
                "data": lr2_data,
            }
        ],
    )
    for entry in (entry_a, entry_b, entry_c):
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    coord_c = entry_c.runtime_data.coordinator
    coord_a.stored_state.operating_mode = OperatingMode.STANDBY
    coord_b.stored_state.operating_mode = OperatingMode.AUTOPILOT
    coord_c.stored_state.operating_mode = OperatingMode.ADVISOR

    a_dev, a_status = resolve_device_and_status_entity(
        hass, entry_id=entry_a.entry_id, status_key="status"
    )
    b_dev, b_status = resolve_device_and_status_entity(
        hass, entry_id=entry_b.entry_id, status_key="status"
    )
    irr_dev, irr_status = resolve_device_and_status_entity(
        hass, entry_id=entry_a.entry_id, status_key="irrigation_status", subentry_id="au_irr_a"
    )
    assert a_dev and a_status and b_dev and b_status and irr_dev and irr_status

    # Disable irrigation status entity on Tent A to test disabled/stale drill-down omission.
    er.async_get(hass).async_update_entity(irr_status, disabled_by=er.RegistryEntryDisabler.USER)

    # 1) Default Lung-Room resolution prefers active-control Zulu Room over standby Alpha Room.
    with patch(
        "custom_components.kraut_control.frontend.widgets.activity_history.async_query_activity_events",
        return_value=RecorderActivityQueryResult(
            events=(), recorder_unavailable=False, truncated=False
        ),
    ):
        default_lr = await async_build_activity_history_response(hass, scope="lung_room")
    assert default_lr["found"] is True
    assert default_lr["room_name"] == "Zulu Room"

    # 2) First-boot WS scoping: unregistered event for Tent B does NOT wake Tent A subscriber.
    clear_activity_buffer(hass)
    conn = FakeWsConnection()
    _dispatch_ws(
        hass,
        conn,
        {
            "id": 20,
            "type": WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
            "scope": "growbox",
            "growbox": entry_a.title,
            "range": "24h",
            "language": "en",
        },
    )
    await conn.wait_for_messages(1)
    await _drain_loop(hass)
    conn.messages.clear()

    async_fire_activity_event(
        hass,
        name=entry_b.title,
        kind="phase_change",
        reason_key="phase_change",
        entry_id=entry_b.entry_id,
    )
    await _drain_loop(hass)
    assert conn.messages == []
    for unsub in list(conn.subscriptions.values()):
        unsub()

    # 3) First-boot fallback attribution, non-ULID dedupe, device_id dedupe, clamping, and
    # live/renamed/disabled entity_id drill-down mapping.
    clear_activity_buffer(hass)
    now_ts = datetime(2026, 6, 15, 12, 0, tzinfo=UTC).timestamp()

    # Non-ULID UUIDv4 hex context fired into ringbuffer.
    async_fire_activity_event(
        hass,
        name="Audit Tent A",
        kind="phase_change",
        reason_key="phase_change",
        entity_id=a_status,
        device_id=a_dev,
        from_state="early_veg",
        to_state="late_veg",
        context=Context(id="a" * 32),
        entry_id=entry_a.entry_id,
    )
    non_ulid_ts = get_recent_activity_events(hass)[0].time_fired_ts

    # First-boot events (no entity_id, no device_id) across growbox, lung_room, irrigation,
    # and deleted-subentry fallback.
    async_fire_activity_event(
        hass,
        name="Alpha Room",
        kind="safety",
        reason_key="lung_room_mold_ceiling",
        priority="P1",
        entry_id=entry_a.entry_id,
        subentry_id="au_lr_a",
    )
    async_fire_activity_event(
        hass,
        name="Bed 1",
        kind="safety",
        reason_key="irrigation_leak_lockout",
        priority="P0",
        entry_id=entry_a.entry_id,
        subentry_id="au_irr_a",
    )
    async_fire_activity_event(
        hass,
        name="Audit Tent A",
        kind="resume_autopilot",
        reason_key="optimal",
        entry_id=entry_a.entry_id,
        subentry_id="deleted_sub_id",
    )

    huge = "Q" * 800
    recorder_rows = (
        # Matching Recorder row for the non-ULID ringbuffer event (HA stores context_id=None).
        RecordedActivityEvent(
            time_fired_ts=non_ulid_ts,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": "Audit Tent A",
                    "kind": "phase_change",
                    "reason_key": "phase_change",
                    "entity_id": a_status,
                    "device_id": a_dev,
                    "from_state": "early_veg",
                    "to_state": "late_veg",
                }
            ),
        ),
        # Two device-only fallback events on DIFFERENT devices in the exact same millisecond.
        RecordedActivityEvent(
            time_fired_ts=now_ts - 10.0,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": "Audit Tent A",
                    "kind": "maintenance",
                    "reason_key": "maintenance",
                    "device_id": a_dev,
                }
            ),
        ),
        RecordedActivityEvent(
            time_fired_ts=now_ts - 10.0,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": "Audit Tent B",
                    "kind": "maintenance",
                    "reason_key": "maintenance",
                    "device_id": b_dev,
                }
            ),
        ),
        # Renamed historical entity matched via device_id -> remaps to live enabled a_status.
        RecordedActivityEvent(
            time_fired_ts=now_ts - 20.0,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": "Audit Tent A",
                    "kind": "journal_entry",
                    "reason_key": "note",
                    "entity_id": "sensor.old_renamed_tent_a_status",
                    "device_id": a_dev,
                    "detail": "Renamed entity test",
                }
            ),
        ),
        # Disabled entity -> item["entity_id"] omitted.
        RecordedActivityEvent(
            time_fired_ts=now_ts - 30.0,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": "Bed 1",
                    "kind": "actuator",
                    "reason_key": "active_irrigation_pulse",
                    "entity_id": irr_status,
                    "device_id": irr_dev,
                    "role": ActuatorRole.IRRIGATION_VALVE.value,
                    "to_state": "on",
                }
            ),
        ),
        # Renamed historical entity on device whose live status entity is disabled -> omitted.
        RecordedActivityEvent(
            time_fired_ts=now_ts - 40.0,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": "Bed 1",
                    "kind": "actuator",
                    "reason_key": "active_irrigation_pulse",
                    "entity_id": "sensor.old_renamed_irr_status",
                    "device_id": irr_dev,
                    "role": ActuatorRole.IRRIGATION_VALVE.value,
                    "to_state": "off",
                }
            ),
        ),
        # Untrusted oversized fields + container to_state safely clamped and deduped.
        RecordedActivityEvent(
            time_fired_ts=now_ts - 50.0,
            context_id=None,
            data=MappingProxyType(
                {
                    "name": huge,
                    "kind": huge,
                    "reason_key": huge,
                    "role": huge,
                    "priority": huge,
                    "target_entity_id": huge,
                    "entity_id": a_status,
                    "device_id": a_dev,
                    "from_state": huge,
                    "to_state": {"nested": [1, 2, 3]},
                    "detail": huge,
                }
            ),
        ),
    )

    with patch(
        "custom_components.kraut_control.frontend.widgets.activity_history.async_query_activity_events",
        return_value=RecorderActivityQueryResult(
            events=recorder_rows, recorder_unavailable=False, truncated=False
        ),
    ):
        res = await async_build_activity_history_response(hass, scope="all", language="en")

    assert res["found"] is True
    # 1 deduped non-ULID + 3 first-boot + 2 same-ms device-only + 1 renamed live + 2 disabled + 1 oversized = 10
    assert len(res["items"]) == 10

    # Non-ULID event deduplicated to exactly 1 phase_change item.
    assert sum(1 for it in res["items"] if it["kind"] == "phase_change") == 1

    # First-boot subentry attribution checks.
    lr_boot = next(it for it in res["items"] if it["reason_key"] == "lung_room_mold_ceiling")
    assert lr_boot["zone_kind"] == "lung_room"
    assert lr_boot["zone_name"] == "Alpha Room"
    assert "entity_id" not in lr_boot

    irr_boot = next(it for it in res["items"] if it["reason_key"] == "irrigation_leak_lockout")
    assert irr_boot["zone_kind"] == "growbox"
    assert irr_boot["zone_id"] == entry_a.entry_id
    assert irr_boot["category"] == "safety"

    del_sub_boot = next(it for it in res["items"] if it["kind"] == "resume_autopilot")
    assert del_sub_boot["zone_kind"] == "growbox"
    assert del_sub_boot["zone_id"] == entry_a.entry_id

    # Same-ms device-only events on different devices both survived dedupe.
    maint_items = [it for it in res["items"] if it["kind"] == "maintenance"]
    assert {it["zone_id"] for it in maint_items} == {entry_a.entry_id, entry_b.entry_id}

    # Renamed entity mapped to current enabled live status entity; disabled entities omitted.
    renamed_item = next(it for it in res["items"] if it["kind"] == "journal_entry")
    assert renamed_item["entity_id"] == a_status

    irr_items = [it for it in res["items"] if it["reason_key"] == "active_irrigation_pulse"]
    assert len(irr_items) == 2
    assert all("entity_id" not in it for it in irr_items)

    # Oversized untrusted Recorder fields were all clamped to <= 512 chars.
    clamped_item = next(it for it in res["items"] if it["kind"].startswith("QQQ"))
    expected_clamped = "Q" * 512
    assert clamped_item["kind"] == expected_clamped
    assert clamped_item["reason_key"] == expected_clamped
    assert clamped_item.get("role") == expected_clamped
    assert clamped_item.get("priority") == expected_clamped
    assert clamped_item.get("target_entity_id") == expected_clamped

    # 4) Shared Lung-Room safety latch: AUTOPILOT Tent B + ADVISOR Tent C must NEVER ping-pong!
    clear_activity_buffer(hass)
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    lr_mold_tick = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        commands=(),
        safety_events=(
            SafetyEvent(
                code="lung_room_mold_ceiling",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="lung_room_mold_ceiling",
                zone=ZoneKind.LUNG_ROOM,
            ),
        ),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
    )
    advisor_clear_tick = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
    )
    for _ in range(3):
        emit_safety_and_hold_activities(coord_b, lr_mold_tick, {}, now_utc=now_utc)
        emit_safety_and_hold_activities(coord_c, advisor_clear_tick, {}, now_utc=now_utc)
    mold_events = [
        ev
        for ev in get_recent_activity_events(hass)
        if ev.data.get("reason_key") == "lung_room_mold_ceiling"
    ]
    assert len(mold_events) == 1

    # Unloading active Tent B while ADVISOR Tent C remains detaches Tent B's safety codes cleanly.
    arbiter = coord_b.domain_arbiter
    assert arbiter.room_logged_safety_codes(None) is None
    arbiter.update_room_safety_codes(None, entry_b.entry_id, {"lung_room_mold_ceiling"})
    zulu_key = coord_b.room_key
    assert zulu_key is not None
    assert await hass.config_entries.async_unload(entry_b.entry_id)
    assert arbiter.room_logged_safety_codes(zulu_key) == set()

    # Now Tent C detects mold -> fires cleanly; then clears -> re-arms; then unloads last member.
    emit_safety_and_hold_activities(coord_c, lr_mold_tick, {}, now_utc=now_utc)
    assert (
        sum(
            1
            for ev in get_recent_activity_events(hass)
            if ev.data.get("reason_key") == "lung_room_mold_ceiling"
        )
        == 2
    )
    emit_safety_and_hold_activities(coord_c, advisor_clear_tick, {}, now_utc=now_utc)
    assert arbiter.room_logged_safety_codes(zulu_key) == set()

    # Clean up remaining entries and verify scope="lung_room" when no tent has a Lung Room.
    for entry in (entry_a, entry_c):
        assert await hass.config_entries.async_unload(entry.entry_id)
    plain_entry = await create_tent(hass, "No Room Tent")
    assert plain_entry is not None
    no_lr_res = await async_build_activity_history_response(hass, scope="lung_room")
    assert no_lr_res["found"] is False
