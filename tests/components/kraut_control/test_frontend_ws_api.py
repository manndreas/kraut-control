"""Unit and integration tests for ``custom_components.kraut_control.frontend.ws_api``."""

from __future__ import annotations

import asyncio
import base64
import logging
from collections.abc import Mapping
from dataclasses import FrozenInstanceError
from datetime import UTC, datetime
from pathlib import Path
from types import MappingProxyType, SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import probatio as vol
import pytest
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError, Unauthorized
from homeassistant.util import slugify

from custom_components.kraut_control.advisors.ai import AI_UPLOAD_MAX_BYTES, AI_UPLOAD_MAX_PHOTOS
from custom_components.kraut_control.const import (
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    EXPORT_DIR_NAME,
    JOURNAL_TAG_AI_CHECK,
    SNAPSHOTS_SUBDIR_NAME,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.frontend import subscriptions as ws_subscriptions
from custom_components.kraut_control.frontend import ws_actions, ws_api
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_AI_UPLOAD_PHOTO,
    WS_TYPE_CAMERA_OVERVIEW,
    WS_TYPE_DASHBOARD_CONFIG,
    WS_TYPE_EXPORT_SETTINGS,
    WS_TYPE_FIELD_GUIDE_CONFIG,
    WS_TYPE_IMPORT_SETTINGS,
    WS_TYPE_JOURNAL,
    WS_TYPE_PHASE_TIP,
    WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_SNOOZE_ACTION_HINT,
    WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW,
    WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
    WS_TYPE_SUBSCRIBE_JOURNAL,
    WS_TYPE_SUBSCRIBE_PHASE_TIP,
    WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
    WS_TYPE_UPDATE_SETTING,
)
from custom_components.kraut_control.frontend.subscriptions import (
    FRONTEND_TOPIC_JOURNAL,
    async_notify_frontend_update,
)
from custom_components.kraut_control.frontend.ws_api import (
    WIDGET_COMMAND_SPECS,
    WidgetCommandSpec,
    _active_timelapse_cache_key,
    _coerce_strict_int,
    _decode_uploaded_photos,
    _decode_validated_base64_image,
    _entry_lung_room_key,
    _existing_files,
    _extract_widget_kwargs,
    _live_coordinator,
    _make_oneshot_handler,
    _make_subscribe_handler,
    _resolve_climate_targets_entry_ids,
    _resolve_default_widget_entry_id,
    _resolve_existing_active_timelapses,
    _resolve_settings_catalog_entry_id,
    _send_ws_action_error,
    _strict_int_validator,
    _strip_data_uri_prefix,
    _TimelapseCache,
    _ws_handle_ai_upload_photo,
    _ws_handle_dashboard_config,
    _ws_handle_export_settings,
    _ws_handle_import_settings,
    _ws_handle_save_ai_check_to_journal,
    _ws_handle_snooze_action_hint,
    _ws_handle_update_setting,
    register_ws_commands,
)
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
from custom_components.kraut_control.settings_catalog import SettingValidationError

from ._helpers import FakeWsConnection, create_tent, make_growbox_entry, status_entity_id

_PNG_1X1: bytes = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
)
_JPEG_MINIMAL: bytes = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01"
_WEBP_MINIMAL: bytes = b"RIFF\x12\x00\x00\x00WEBPVP8 \x00\x00\x00\x00"


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _as_ws_conn(conn: FakeWsConnection) -> websocket_api.ActiveConnection:
    return conn  # type: ignore[return-value]


async def _drain_loop(hass: HomeAssistant) -> None:
    """Flush queued next-turn timers and background tasks deterministically."""
    for _ in range(3):
        await asyncio.sleep(0)
        await hass.async_block_till_done(wait_background_tasks=True)


async def test_register_ws_commands_immutability_and_admin_guards(hass: HomeAssistant) -> None:
    """Verify frozen specs, admin-only guards on Settings Hub commands, and one-shot handlers."""
    assert isinstance(WIDGET_COMMAND_SPECS, tuple)
    assert WIDGET_COMMAND_SPECS
    with pytest.raises(FrozenInstanceError):
        WIDGET_COMMAND_SPECS[0].ws_type = "mutated"  # type: ignore[misc]

    entry = await create_tent(hass, "Admin Guard Tent")
    register_ws_commands(hass)
    ws_handlers = hass.data["websocket_api"]

    admin_only_msgs: tuple[tuple[str, dict[str, Any]], ...] = (
        (WS_TYPE_SETTINGS_CATALOG, {"id": 1, "type": WS_TYPE_SETTINGS_CATALOG}),
        (
            WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
            {"id": 2, "type": WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG},
        ),
        (
            WS_TYPE_UPDATE_SETTING,
            {
                "id": 3,
                "type": WS_TYPE_UPDATE_SETTING,
                "key": "electricity_price_per_kwh",
                "value": 0.4,
            },
        ),
        (
            WS_TYPE_EXPORT_SETTINGS,
            {"id": 4, "type": WS_TYPE_EXPORT_SETTINGS, "entry_id": entry.entry_id},
        ),
        (
            WS_TYPE_IMPORT_SETTINGS,
            {
                "id": 5,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "settings": {"electricity_price_per_kwh": 0.4},
                "dry_run": True,
            },
        ),
    )

    for ws_type, raw_msg in admin_only_msgs:
        handler, schema = ws_handlers[ws_type]
        validated = schema(raw_msg)
        for is_admin in (False, None):
            non_admin = FakeWsConnection(is_admin=is_admin)
            with pytest.raises(Unauthorized):
                handler(hass, _as_ws_conn(non_admin), validated)
            assert non_admin.results == []
            assert non_admin.errors == []

    # One-shot and subscribed admin commands succeed for admin users, and factory helpers enforce it.
    admin_conn = FakeWsConnection(is_admin=True)
    cat_handler, cat_schema = ws_handlers[WS_TYPE_SETTINGS_CATALOG]
    cat_handler(
        hass,
        _as_ws_conn(admin_conn),
        cat_schema({"id": 10, "type": WS_TYPE_SETTINGS_CATALOG, "language": "en"}),
    )
    assert admin_conn.results[0][0] == 10
    assert admin_conn.results[0][1]["found"] is True

    sub_cat_handler, sub_cat_schema = ws_handlers[WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG]
    sub_cat_handler(
        hass,
        _as_ws_conn(admin_conn),
        sub_cat_schema({"id": 13, "type": WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG, "language": "en"}),
    )
    assert admin_conn.messages[0]["id"] == 13
    admin_conn.subscriptions[13]()

    # Sync non-admin subscriptions (default entry_id resolver and multi-entry climate_targets).
    sub_conn = FakeWsConnection(is_admin=False)
    for msg_id, sub_type in (
        (14, WS_TYPE_SUBSCRIBE_PHASE_TIP),
        (15, WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS),
    ):
        sub_handler, sub_schema = ws_handlers[sub_type]
        sub_handler(
            hass,
            _as_ws_conn(sub_conn),
            sub_schema({"id": msg_id, "type": sub_type, "growbox": entry.title, "language": "en"}),
        )
        sub_conn.subscriptions[msg_id]()
    assert [m["id"] for m in sub_conn.messages] == [14, 15]

    settings_spec = next(s for s in WIDGET_COMMAND_SPECS if s.ws_type == WS_TYPE_SETTINGS_CATALOG)
    with pytest.raises(Unauthorized):
        _make_oneshot_handler(settings_spec)(
            hass, _as_ws_conn(FakeWsConnection(is_admin=False)), {"id": 11}
        )
    with pytest.raises(Unauthorized):
        _make_subscribe_handler(settings_spec)(
            hass, _as_ws_conn(FakeWsConnection(is_admin=False)), {"id": 12}
        )

    # Non-admin sync & async one-shot widget handlers succeed and forward trimmed extra_fields.
    non_admin = FakeWsConnection(is_admin=False)
    for msg_id, ws_type, extra in (
        (20, WS_TYPE_FIELD_GUIDE_CONFIG, {}),
        (21, WS_TYPE_PHASE_TIP, {"growbox": f"  {entry.title}  "}),
        (22, WS_TYPE_ACTUATOR_OVERVIEW, {"growbox": entry.title, "scope": "  tent  "}),
        (23, WS_TYPE_JOURNAL, {"growbox": entry.title, "run_id": "   "}),
        (24, WS_TYPE_CAMERA_OVERVIEW, {"growbox": entry.title}),
    ):
        handler, schema = ws_handlers[ws_type]
        handler(
            hass,
            _as_ws_conn(non_admin),
            schema({"id": msg_id, "type": ws_type, "language": "en", **extra}),
        )
    await hass.async_block_till_done(wait_background_tasks=True)
    # Async handlers 23 and 24 run concurrently on the executor, so completion order can vary.
    assert sorted(mid for mid, _ in non_admin.results) == [20, 21, 22, 23, 24]
    assert non_admin.errors == []


def test_schema_validators_and_widget_kwargs_extraction(hass: HomeAssistant) -> None:
    """Verify strict integer schema validators reject booleans/floats/huge strings and trim kwargs."""
    register_ws_commands(hass)
    ws_handlers = hass.data["websocket_api"]

    # Direct validator checks
    assert _strict_int_validator(42) == 42
    for bad_int in (True, False, 1.5, "42", None):
        with pytest.raises(vol.Invalid):
            _strict_int_validator(bad_int)

    assert _coerce_strict_int(3) == 3
    assert _coerce_strict_int(" 2 ") == 2
    for bad_coerced in (True, False, 2.5, "", "   ", "abc", "-1", "٢", "9" * 20, None):
        with pytest.raises(vol.Invalid):
            _coerce_strict_int(bad_coerced)

    # Dashboard column_span schema enforces 1..4 without accepting booleans or floats.
    _, dash_schema = ws_handlers[WS_TYPE_DASHBOARD_CONFIG]
    assert (
        dash_schema({"id": 1, "type": WS_TYPE_DASHBOARD_CONFIG, "column_span": 2})["column_span"]
        == 2
    )
    assert (
        dash_schema({"id": 2, "type": WS_TYPE_DASHBOARD_CONFIG, "column_span": "4"})["column_span"]
        == 4
    )
    for bad_span in (True, False, 0, 5, 2.5, "0", "5", "9" * 20, "abc"):
        with pytest.raises(vol.Invalid):
            dash_schema({"id": 3, "type": WS_TYPE_DASHBOARD_CONFIG, "column_span": bad_span})

    # Snooze schema rejects booleans for snooze_minutes.
    _, snooze_schema = ws_handlers[WS_TYPE_SNOOZE_ACTION_HINT]
    assert (
        snooze_schema(
            {
                "id": 4,
                "type": WS_TYPE_SNOOZE_ACTION_HINT,
                "code": "open_window_cool",
                "snooze_minutes": 30,
            }
        )["snooze_minutes"]
        == 30
    )
    for bad_mins in (True, False, "30", 1.5):
        with pytest.raises(vol.Invalid):
            snooze_schema(
                {
                    "id": 5,
                    "type": WS_TYPE_SNOOZE_ACTION_HINT,
                    "code": "open_window_cool",
                    "snooze_minutes": bad_mins,
                }
            )

    # _extract_widget_kwargs trims whitespace and falls back to extra_field defaults on blank input.
    act_spec = WidgetCommandSpec(
        ws_type=WS_TYPE_ACTUATOR_OVERVIEW,
        builder=lambda _h, **_k: {},
        include_entity_id=True,
        extra_fields=(("scope", "all"), ("run_id", None)),
    )
    assert _extract_widget_kwargs(
        act_spec,
        {
            "language": " de ",
            "growbox": "   ",
            "entity_id": " sensor.status ",
            "scope": "   ",
            "run_id": " run-1 ",
        },
    ) == {
        "language": "de",
        "growbox": None,
        "entity_id": "sensor.status",
        "scope": "all",
        "run_id": "run-1",
    }

    no_eid_spec = WidgetCommandSpec(
        ws_type=WS_TYPE_FIELD_GUIDE_CONFIG,
        builder=lambda _h, **_k: {},
        include_entity_id=False,
    )
    assert _extract_widget_kwargs(
        no_eid_spec, {"language": "en", "entity_id": "sensor.ignored"}
    ) == {
        "language": "en",
        "growbox": None,
    }


async def test_live_coordinator_and_entry_scoping_resolvers(hass: HomeAssistant) -> None:
    """Verify runtime_data/is_unloading guards, blank room_key fallback, and all scope resolvers."""
    # Empty HA instance: every resolver returns None cleanly.
    assert _resolve_default_widget_entry_id(hass, {}) is None
    assert _resolve_climate_targets_entry_ids(hass, {"scope": "growbox"}) is None
    assert _resolve_settings_catalog_entry_id(hass, {"scope": "growbox"}) is None
    assert _resolve_settings_catalog_entry_id(hass, {"scope": "all"}) is None

    # Create plain tent (no Lung Room) + two tents sharing a Lung Room + one in another room.
    for sid, val in (
        ("sensor.ws_t0", "24.0"),
        ("sensor.ws_h0", "55.0"),
        ("sensor.ws_t1", "24.0"),
        ("sensor.ws_h1", "55.0"),
        ("sensor.ws_t2", "24.5"),
        ("sensor.ws_h2", "54.0"),
        ("sensor.ws_rt1", "20.0"),
        ("sensor.ws_rh1", "48.0"),
    ):
        hass.states.async_set(sid, val)

    plain = make_growbox_entry(
        name="Plain Tent",
        temp_sensors=("sensor.ws_t0",),
        humidity_sensors=("sensor.ws_h0",),
    )
    plain.add_to_hass(hass)
    assert await hass.config_entries.async_setup(plain.entry_id)
    await hass.async_block_till_done()

    # With only a plain tent (no Lung Room), omitted growbox with scope='lung_room' returns None.
    assert _resolve_climate_targets_entry_ids(hass, {"scope": "lung-room"}) is None
    # Explicit growbox without Lung Room scopes to just that tent.
    assert _resolve_climate_targets_entry_ids(
        hass, {"scope": "lung_room", "growbox": "Plain Tent"}
    ) == frozenset({plain.entry_id})
    # Unknown growbox returns None for both growbox and lung_room scopes.
    assert _resolve_climate_targets_entry_ids(hass, {"scope": "growbox", "growbox": "Nope"}) is None
    assert (
        _resolve_climate_targets_entry_ids(hass, {"scope": "lung_room", "growbox": "Nope"}) is None
    )

    # _live_coordinator rejects missing/foreign runtime_data and unloading coordinators.
    fake_entry_no_rt = SimpleNamespace(runtime_data="not-runtime-data")
    assert _live_coordinator(fake_entry_no_rt) is None  # type: ignore[arg-type]
    assert _entry_lung_room_key(fake_entry_no_rt) is None  # type: ignore[arg-type]

    plain_coord = plain.runtime_data.coordinator
    live_coord = _live_coordinator(plain)
    assert live_coord is not None
    assert live_coord is plain_coord
    live_coord._unloading = True
    try:
        assert _live_coordinator(plain) is None
        assert _entry_lung_room_key(plain) is None
    finally:
        live_coord._unloading = False

    # Add two tents sharing Lung Room "Shared Room".
    def _room_subentry(sub_id: str) -> dict[str, Any]:
        return {
            "subentry_id": sub_id,
            "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
            "title": "Shared Room",
            "unique_id": "shared_room",
            "data": MappingProxyType(
                {
                    CONF_ROOM_NAME: "Shared Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.ws_rt1"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ws_rh1"],
                }
            ),
        }

    room_a = make_growbox_entry(
        name="Room Tent A",
        temp_sensors=("sensor.ws_t1",),
        humidity_sensors=("sensor.ws_h1",),
        subentries_data=[_room_subentry("01KRAUTWSAPI000000000A")],
    )
    room_b = make_growbox_entry(
        name="Room Tent B",
        temp_sensors=("sensor.ws_t2",),
        humidity_sensors=("sensor.ws_h2",),
        subentries_data=[_room_subentry("01KRAUTWSAPI000000000B")],
    )
    for item in (room_a, room_b):
        item.add_to_hass(hass)
        assert await hass.config_entries.async_setup(item.entry_id)
    await hass.async_block_till_done()

    # Whitespace-only coord.room_key on one tent falls back via opt_str to lung_room_key(lung_sub)
    # and still matches sibling tents whose room_key is populated.
    room_a_coord = room_a.runtime_data.coordinator
    orig_room_key_prop = type(room_a_coord).room_key

    def _blank_only_for_a(self: Any) -> str | None:
        if self is room_a_coord:
            return "   "
        return orig_room_key_prop.fget(self) if orig_room_key_prop.fget is not None else None

    with patch.object(type(room_a_coord), "room_key", property(_blank_only_for_a)):
        assert _entry_lung_room_key(room_a) == _entry_lung_room_key(room_b)
        assert _resolve_climate_targets_entry_ids(hass, {"scope": "lung_room"}) == frozenset(
            {room_a.entry_id, room_b.entry_id}
        )

    # Explicit entity_id resolves through the entity registry for growbox and lung_room scopes.
    room_a_status = status_entity_id(hass, room_a.entry_id)
    assert _resolve_default_widget_entry_id(hass, {"entity_id": room_a_status}) == room_a.entry_id
    assert _resolve_climate_targets_entry_ids(
        hass, {"scope": "growbox", "entity_id": room_a_status}
    ) == frozenset({room_a.entry_id})
    assert _resolve_climate_targets_entry_ids(
        hass, {"scope": "lung_room", "entity_id": room_a_status}
    ) == frozenset({room_a.entry_id, room_b.entry_id})

    # Settings catalog scoping: explicit growbox (found/missing), scope='growbox', and scope='all'.
    assert _resolve_settings_catalog_entry_id(hass, {"growbox": "Room Tent B"}) == room_b.entry_id
    assert _resolve_settings_catalog_entry_id(hass, {"growbox": "No Such Box"}) is None
    assert _resolve_settings_catalog_entry_id(hass, {"scope": "growbox"}) == plain.entry_id
    assert _resolve_settings_catalog_entry_id(hass, {"scope": "all"}) is None
    assert _resolve_settings_catalog_entry_id(hass, {"scope": "exhaust"}) is None


async def test_timelapse_probing_oserror_and_subscription_cache_branches(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify OSError resilience, cache reset on missing box, hit/miss, and TOCTOU epoch guard."""
    monkeypatch.setattr(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0)
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))

    # _existing_files handles present files, missing files, and OSError from Path.is_file().
    present_file = tmp_path / "present.gif"
    present_file.write_bytes(b"GIF89a")
    assert _existing_files(tmp_path, ("present.gif", "missing.gif")) == {"present.gif"}
    with patch.object(Path, "is_file", side_effect=PermissionError("denied")):
        assert _existing_files(tmp_path, ("present.gif",)) == set()

    # Missing growbox -> _active_timelapse_cache_key returns None; cache is cleared cleanly.
    assert _active_timelapse_cache_key(hass, growbox="Ghost") is None
    assert await _resolve_existing_active_timelapses(hass, growbox="Ghost") == set()
    cleared_cache: _TimelapseCache = {
        "epoch": 4,
        "cached_epoch": 1,
        "key": (("old.gif",), 2),
        "paths": ("old.gif",),
    }
    assert (
        await _resolve_existing_active_timelapses(
            hass, growbox="Ghost", timelapse_cache=cleared_cache
        )
        == set()
    )
    assert cleared_cache == {"epoch": 4, "cached_epoch": 4, "key": None, "paths": ()}

    # Defensive branch: rel_paths non-empty while _resolve_entry_for_widget returns None -> count=0.
    with patch.object(ws_api, "resolve_active_timelapse_rel_paths", return_value=("a.gif",)):
        assert _active_timelapse_cache_key(hass, growbox="Ghost") == (("a.gif",), 0)

    # Live growbox: uncached one-shot stat, cached hit, and concurrent epoch bump skip.
    entry = await create_tent(hass, "Cache Probe Tent")
    run_id = entry.runtime_data.coordinator.stored_state.current_run_id
    rel_gif = f"{SNAPSHOTS_SUBDIR_NAME}/{slugify(entry.title)}/{slugify(run_id)}/timelapse.gif"
    gif_file = Path(hass.config.path(EXPORT_DIR_NAME)) / rel_gif
    gif_file.parent.mkdir(parents=True, exist_ok=True)
    gif_file.write_bytes(b"GIF89a")

    # Uncached path (timelapse_cache=None) probes directly.
    found_oneshot = await _resolve_existing_active_timelapses(hass, growbox=entry.title)
    assert found_oneshot == {rel_gif}

    # Cached path: miss populates cache, second call hits without re-statting.
    tl_cache: _TimelapseCache = {"epoch": 0, "cached_epoch": -1}
    stat_calls = 0
    real_existing = ws_api._existing_files

    def _counting_existing(root: Path, rels: tuple[str, ...]) -> set[str]:
        nonlocal stat_calls
        stat_calls += 1
        return real_existing(root, rels)

    with patch.object(ws_api, "_existing_files", side_effect=_counting_existing):
        assert await _resolve_existing_active_timelapses(
            hass, growbox=entry.title, timelapse_cache=tl_cache
        ) == {rel_gif}
        assert stat_calls == 1
        assert await _resolve_existing_active_timelapses(
            hass, growbox=entry.title, timelapse_cache=tl_cache
        ) == {rel_gif}
        assert stat_calls == 1

    # Concurrent epoch bump while executor stat() is running must NOT populate stale cache.
    race_cache: _TimelapseCache = {"epoch": 1, "cached_epoch": 0}

    def _bumping_existing(root: Path, rels: tuple[str, ...]) -> set[str]:
        race_cache["epoch"] = 2
        return real_existing(root, rels)

    with patch.object(ws_api, "_existing_files", side_effect=_bumping_existing):
        assert await _resolve_existing_active_timelapses(
            hass, growbox=entry.title, timelapse_cache=race_cache
        ) == {rel_gif}
    assert race_cache["cached_epoch"] == 0

    # Subscribed camera_overview & journal invalidate cache via _mark_dirty on non-tick signals.
    ws_handlers = hass.data["websocket_api"]
    for msg_id, sub_type in (
        (301, WS_TYPE_SUBSCRIBE_JOURNAL),
        (302, WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW),
    ):
        conn = FakeWsConnection()
        handler, schema = ws_handlers[sub_type]
        handler(
            hass,
            _as_ws_conn(conn),
            schema({"id": msg_id, "type": sub_type, "growbox": entry.title, "language": "en"}),
        )
        await conn.wait_for_messages(1)
        async_notify_frontend_update(hass, entry_id=entry.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
        await _drain_loop(hass)
        conn.subscriptions[msg_id]()


async def test_dashboard_config_section_view_and_admin_gating(hass: HomeAssistant) -> None:
    """Verify dashboard_config section bounds, view fallback, and strict boolean admin gating."""
    entry = await create_tent(hass, "Dashboard WS Tent")

    # Section with valid column_span=2 vs invalid/out-of-range/bool spans when called directly.
    conn_sec = FakeWsConnection(is_admin=False)
    _ws_handle_dashboard_config(
        hass,
        _as_ws_conn(conn_sec),
        {
            "id": 1,
            "type": WS_TYPE_DASHBOARD_CONFIG,
            "section": "cockpit",
            "growbox": entry.title,
            "room": "  ",
            "column_span": 2,
            "language": "en",
        },
    )
    assert conn_sec.results[0][0] == 1
    assert conn_sec.results[0][1]["type"] == "grid"

    for idx, bad_span in enumerate((True, 0, 5, -1, "2"), start=2):
        with patch.object(
            ws_actions, "build_section_config", return_value={"ok": True}
        ) as mock_sec:
            _ws_handle_dashboard_config(
                hass,
                _as_ws_conn(conn_sec),
                {
                    "id": idx,
                    "type": WS_TYPE_DASHBOARD_CONFIG,
                    "section": "cockpit",
                    "growbox": entry.title,
                    "column_span": bad_span,
                },
            )
            assert mock_sec.call_args.kwargs["column_span"] is None

    # Blank section falls through to view branch.
    conn_view = FakeWsConnection(is_admin=False)
    _ws_handle_dashboard_config(
        hass,
        _as_ws_conn(conn_view),
        {
            "id": 20,
            "type": WS_TYPE_DASHBOARD_CONFIG,
            "section": "   ",
            "view": "growbox",
            "growbox": entry.title,
            "language": "en",
        },
    )
    assert conn_view.results[0][0] == 20
    assert "sections" in conn_view.results[0][1]

    # Full dashboard requires strict `is_admin is True` (rejects False, None, and truthy strings).
    conn_admin = FakeWsConnection(is_admin=True)
    _ws_handle_dashboard_config(
        hass,
        _as_ws_conn(conn_admin),
        {"id": 30, "type": WS_TYPE_DASHBOARD_CONFIG, "language": "en"},
    )
    assert any(v["path"] == "settings" for v in conn_admin.results[0][1]["views"])

    for idx, user_obj in enumerate(
        (
            None,
            SimpleNamespace(id="u2", is_admin=False),
            SimpleNamespace(id="u3", is_admin="yes"),
        ),
        start=31,
    ):
        conn_non_admin = FakeWsConnection(is_admin=False)
        conn_non_admin.user = user_obj
        _ws_handle_dashboard_config(
            hass,
            _as_ws_conn(conn_non_admin),
            {"id": idx, "type": WS_TYPE_DASHBOARD_CONFIG, "language": "en"},
        )
        assert all(v["path"] != "settings" for v in conn_non_admin.results[0][1]["views"])


async def test_base64_image_decoder_boundaries_and_data_uri_hardening(
    hass: HomeAssistant,
) -> None:
    """Verify exact size bounds, RFC 2397 header parsing, non-ASCII safety, and magic checks."""
    # _strip_data_uri_prefix handles valid RFC 2397 headers and leaves non-base64/malformed intact.
    assert _strip_data_uri_prefix("data:image/jpeg;base64, ABCD ") == "ABCD"
    assert _strip_data_uri_prefix("DATA:IMAGE/PNG;BASE64,EFGH") == "EFGH"
    assert _strip_data_uri_prefix("data:image/svg+xml,<svg/>") == "data:image/svg+xml,<svg/>"
    assert _strip_data_uri_prefix("data:no-comma-here") == "data:no-comma-here"
    # Non-ASCII header chars (like U+0130 whose .lower() expands) are never sliced unsafely.
    assert _strip_data_uri_prefix("data:\u0130;base64,ABCD") == "data:\u0130;base64,ABCD"
    assert _strip_data_uri_prefix("ABCD") == "ABCD"

    # Non-string, oversized raw string, empty, and empty-after-strip reject before executor.
    assert (await _decode_validated_base64_image(hass, None))[1] == "photo_size_exceeded"
    assert (await _decode_validated_base64_image(hass, "A" * 3_000_000))[1] == "photo_size_exceeded"
    assert (await _decode_validated_base64_image(hass, "   "))[1] == "photo_size_exceeded"
    assert (await _decode_validated_base64_image(hass, "data:image/png;base64,   "))[1] == (
        "photo_size_exceeded"
    )

    # Encoded length exceeding exact 2 MiB base64 budget rejects before calling executor.
    too_many_chars = _b64(_JPEG_MINIMAL + b"\x00" * (AI_UPLOAD_MAX_BYTES + 4))
    with patch.object(ws_actions, "_decode_base64_payload") as mock_decode:
        assert (await _decode_validated_base64_image(hass, too_many_chars))[1] == (
            "photo_size_exceeded"
        )
        mock_decode.assert_not_called()

    # Exact boundary: AI_UPLOAD_MAX_BYTES succeeds; AI_UPLOAD_MAX_BYTES + 1 shares the same
    # encoded length (2_796_204) and is rejected post-decode by len(raw_bytes) > AI_UPLOAD_MAX_BYTES.
    exact_max_jpeg = _JPEG_MINIMAL + b"\x00" * (AI_UPLOAD_MAX_BYTES - len(_JPEG_MINIMAL))
    assert len(exact_max_jpeg) == AI_UPLOAD_MAX_BYTES
    decoded_max, err_code, err_msg = await _decode_validated_base64_image(
        hass, _b64(exact_max_jpeg)
    )
    assert err_code is None and err_msg is None
    assert decoded_max == exact_max_jpeg

    one_over_jpeg = exact_max_jpeg + b"\x00"
    assert len(one_over_jpeg) == AI_UPLOAD_MAX_BYTES + 1
    assert (await _decode_validated_base64_image(hass, _b64(one_over_jpeg)))[1] == (
        "photo_size_exceeded"
    )

    # Defensive empty-bytes result from executor decode rejects as photo_size_exceeded.
    with patch.object(ws_actions, "_decode_base64_payload", return_value=b""):
        assert (await _decode_validated_base64_image(hass, "AAAA"))[1] == "photo_size_exceeded"

    # Invalid base64, non-ASCII, and invalid magic bytes return clean error codes.
    assert (await _decode_validated_base64_image(hass, "===="))[1] == "invalid_base64"
    assert (await _decode_validated_base64_image(hass, "éééé"))[1] == "invalid_base64"
    assert (await _decode_validated_base64_image(hass, _b64(b"plain text payload")))[1] == (
        "invalid_image_format"
    )

    # All three supported formats (JPEG, PNG, WebP) decode cleanly.
    for sample in (_JPEG_MINIMAL, _PNG_1X1, _WEBP_MINIMAL):
        raw, code, msg_txt = await _decode_validated_base64_image(
            hass, f"DATA:image/octet-stream;BASE64,{_b64(sample)}"
        )
        assert raw == sample
        assert code is None and msg_txt is None

    # _decode_uploaded_photos ignores non-sequences and str/bytes safely, enforces photo count cap.
    assert await _decode_uploaded_photos(hass, None, lang="en") == ([], None, None)
    assert await _decode_uploaded_photos(hass, _b64(_PNG_1X1), lang="en") == ([], None, None)
    assert await _decode_uploaded_photos(hass, b"raw", lang="en") == ([], None, None)
    photos, code, _ = await _decode_uploaded_photos(
        hass, (_b64(_PNG_1X1),) * (AI_UPLOAD_MAX_PHOTOS + 1), lang="en"
    )
    assert photos is None and code == "photo_limit_exceeded"
    photos_bad, code_bad, _ = await _decode_uploaded_photos(hass, ["===="], lang="en")
    assert photos_bad is None and code_bad == "invalid_base64"
    photos_ok, code_ok, msg_ok = await _decode_uploaded_photos(
        hass, (_b64(_PNG_1X1), _b64(_WEBP_MINIMAL)), lang="en"
    )
    assert photos_ok == [_PNG_1X1, _WEBP_MINIMAL]
    assert code_ok is None and msg_ok is None


async def test_ai_upload_photo_owner_binding_typed_payload_and_errors(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify ai_upload_photo binds owner_id cleanly, returns typed payload, and maps all errors."""
    # Happy path with trimmed owner_id.
    conn_ok = FakeWsConnection(user_id="  user-42  ")
    with patch.object(
        ws_actions,
        "store_ephemeral_ai_photo",
        return_value=("media-source://kraut_control/ai_upload/tok1", "image/png"),
    ) as mock_store:
        _ws_handle_ai_upload_photo(
            hass,
            _as_ws_conn(conn_ok),
            {"id": 1, "type": WS_TYPE_AI_UPLOAD_PHOTO, "data": _b64(_PNG_1X1)},
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    mock_store.assert_called_once_with(hass, _PNG_1X1, owner_id="user-42")
    assert conn_ok.results == [
        (
            1,
            {
                "media_content_id": "media-source://kraut_control/ai_upload/tok1",
                "media_content_type": "image/png",
                "bytes": len(_PNG_1X1),
            },
        )
    ]

    # Missing user / blank user.id / non-string user.id passes owner_id=None.
    for user_obj in (None, SimpleNamespace(id="   "), SimpleNamespace(id=MagicMock())):
        conn_anon = FakeWsConnection(is_admin=None)
        conn_anon.user = user_obj
        with patch.object(
            ws_actions,
            "store_ephemeral_ai_photo",
            return_value=("media-source://kraut_control/ai_upload/tok2", "image/png"),
        ) as mock_store:
            _ws_handle_ai_upload_photo(
                hass,
                _as_ws_conn(conn_anon),
                {"id": 2, "type": WS_TYPE_AI_UPLOAD_PHOTO, "data": _b64(_PNG_1X1)},
            )
            await hass.async_block_till_done(wait_background_tasks=True)
        mock_store.assert_called_once_with(hass, _PNG_1X1, owner_id=None)

    # Decoder error path.
    conn_bad = FakeWsConnection()
    _ws_handle_ai_upload_photo(
        hass,
        _as_ws_conn(conn_bad),
        {"id": 3, "type": WS_TYPE_AI_UPLOAD_PHOTO, "data": "====", "language": "en"},
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert conn_bad.errors[0][:2] == (3, "invalid_base64")

    # store_ephemeral_ai_photo ValueError with empty message falls back to invalid_image_format.
    conn_val_err = FakeWsConnection()
    with patch.object(ws_actions, "store_ephemeral_ai_photo", side_effect=ValueError("   ")):
        _ws_handle_ai_upload_photo(
            hass,
            _as_ws_conn(conn_val_err),
            {"id": 4, "type": WS_TYPE_AI_UPLOAD_PHOTO, "data": _b64(_PNG_1X1)},
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    assert conn_val_err.errors[0][:2] == (4, "invalid_image_format")

    # Unexpected runtime exception logs server-side and hides internals from client.
    conn_boom = FakeWsConnection()
    with (
        caplog.at_level(logging.ERROR),
        patch.object(
            ws_actions,
            "store_ephemeral_ai_photo",
            side_effect=RuntimeError("secret /etc/shadow path"),
        ),
    ):
        _ws_handle_ai_upload_photo(
            hass,
            _as_ws_conn(conn_boom),
            {"id": 5, "type": WS_TYPE_AI_UPLOAD_PHOTO, "data": _b64(_PNG_1X1)},
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    assert conn_boom.errors[0] == (5, websocket_api.ERR_UNKNOWN_ERROR, "Unknown error.")
    assert "secret" not in conn_boom.errors[0][2]
    assert WS_TYPE_AI_UPLOAD_PHOTO in caplog.text


async def test_save_ai_check_to_journal_toctou_validation_and_errors(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify save_ai_check_to_journal guards unload TOCTOU, sanitizes args, and maps errors."""
    entry = await create_tent(hass, "Journal WS Tent")
    coord = entry.runtime_data.coordinator

    # 1) Unknown growbox fails fast before attempting to decode uploaded photos.
    conn_nf = FakeWsConnection()
    with patch.object(ws_actions, "_decode_uploaded_photos", new_callable=AsyncMock) as mock_dec:
        _ws_handle_save_ai_check_to_journal(
            hass,
            _as_ws_conn(conn_nf),
            {
                "id": 1,
                "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
                "growbox": "No Such Tent",
                "text": "Check",
                "uploaded_photos": [_b64(_PNG_1X1)],
            },
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    assert conn_nf.errors[0][:2] == (1, "growbox_not_found")
    mock_dec.assert_not_called()

    # 2) Photo decode error returns clean WS error without invoking coordinator.
    conn_bad_photo = FakeWsConnection()
    _ws_handle_save_ai_check_to_journal(
        hass,
        _as_ws_conn(conn_bad_photo),
        {
            "id": 2,
            "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
            "growbox": entry.title,
            "text": "Check",
            "uploaded_photos": ["===="],
        },
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert conn_bad_photo.errors[0][:2] == (2, "invalid_base64")

    # 3) TOCTOU race: entry starts unloading while awaiting photo decode -> growbox_not_found.
    async def _decode_while_unloading(
        *_args: Any, **_kwargs: Any
    ) -> tuple[list[bytes], None, None]:
        coord._unloading = True
        return ([_PNG_1X1], None, None)

    conn_race = FakeWsConnection()
    try:
        with (
            patch.object(
                ws_actions, "_decode_uploaded_photos", side_effect=_decode_while_unloading
            ),
            patch.object(coord, "async_add_journal_entry", new_callable=AsyncMock) as mock_add,
        ):
            _ws_handle_save_ai_check_to_journal(
                hass,
                _as_ws_conn(conn_race),
                {
                    "id": 3,
                    "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
                    "growbox": entry.title,
                    "text": "Race check",
                    "uploaded_photos": [_b64(_PNG_1X1)],
                },
            )
            await hass.async_block_till_done(wait_background_tasks=True)
        assert conn_race.errors[0][:2] == (3, "growbox_not_found")
        mock_add.assert_not_called()
    finally:
        coord._unloading = False

    # 4) Strict input normalization & typed SaveAiCheckJournalPayload result.
    ts = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    fake_entry = RunJournalEntry(
        entry_id="j-001",
        timestamp_utc=ts,
        run_day=7,
        phase="early_veg",
        phase_day=7,
        tags=(JOURNAL_TAG_AI_CHECK,),
        title="AI Check",
        content="Detailed findings",
        media=(JournalMedia(file_path="snapshots/a.jpg", captured_at=ts),),
    )
    conn_norm = FakeWsConnection()
    with patch.object(
        coord,
        "async_add_journal_entry",
        new_callable=AsyncMock,
        return_value=(fake_entry, "saved", "run-001"),
    ) as mock_add:
        _ws_handle_save_ai_check_to_journal(
            hass,
            _as_ws_conn(conn_norm),
            {
                "id": 4,
                "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
                "growbox": entry.title,
                "title": 123,
                "content": 456,
                "text": 12345,
                "body": 999,
                "ai_metadata": "not-a-mapping",
                "attach_camera_snapshot": "true",
                "uploaded_photos": (_b64(_PNG_1X1),),
            },
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    mock_add.assert_awaited_once_with(
        title=None,
        content="",
        text=None,
        body=None,
        tags=(JOURNAL_TAG_AI_CHECK,),
        ai_metadata={"source": "ai"},
        attach_snapshot=False,
        uploaded_photos=[_PNG_1X1],
    )
    assert conn_norm.results == [
        (
            4,
            {
                "entry_id": "j-001",
                "run_id": "run-001",
                "timestamp_utc": "2026-06-15T12:00:00+00:00",
                "run_day": 7,
                "title": "AI Check",
                "content": "Detailed findings",
                "snapshot_status": "saved",
                "snapshot_paths": ["snapshots/a.jpg"],
            },
        )
    ]

    # 5) Exception mapping: ServiceValidationError, HomeAssistantError, and unexpected Exception.
    error_cases: tuple[tuple[int, Exception, str, str], ...] = (
        (
            5,
            ServiceValidationError(
                "Journal full",
                translation_domain="kraut_control",
                translation_key="journal_ai_check_limit_reached",
            ),
            "journal_ai_check_limit_reached",
            "Journal full",
        ),
        (
            6,
            HomeAssistantError("Disk write failed"),
            websocket_api.ERR_HOME_ASSISTANT_ERROR,
            "Disk write failed",
        ),
        (
            7,
            RuntimeError("internal sqlite path /secret/db"),
            websocket_api.ERR_UNKNOWN_ERROR,
            "Unknown error.",
        ),
    )
    with caplog.at_level(logging.ERROR):
        for msg_id, exc, expected_code, expected_msg in error_cases:
            conn_err = FakeWsConnection()
            with patch.object(coord, "async_add_journal_entry", side_effect=exc):
                _ws_handle_save_ai_check_to_journal(
                    hass,
                    _as_ws_conn(conn_err),
                    {
                        "id": msg_id,
                        "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
                        "growbox": entry.title,
                        "text": "Check",
                        "body": "Body text",
                        "ai_metadata": {"source": "ai"},
                    },
                )
                await hass.async_block_till_done(wait_background_tasks=True)
            assert conn_err.errors == [(msg_id, expected_code, expected_msg)]
            assert "secret" not in conn_err.errors[0][2]

    # 6) End-to-end save_ai_check_to_journal with canonical title/content, content-only, and legacy text/body.
    conn_canon = FakeWsConnection()
    _ws_handle_save_ai_check_to_journal(
        hass,
        _as_ws_conn(conn_canon),
        {
            "id": 8,
            "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
            "growbox": entry.title,
            "title": "AI Canopy Check",
            "content": "## Assessment\nVPD is balanced.",
            "ai_metadata": {"source": "ai"},
        },
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(conn_canon.results) == 1
    canon_payload = conn_canon.results[0][1]
    assert canon_payload["title"] == "AI Canopy Check"
    assert canon_payload["content"] == "## Assessment\nVPD is balanced."

    conn_content_only = FakeWsConnection()
    _ws_handle_save_ai_check_to_journal(
        hass,
        _as_ws_conn(conn_content_only),
        {
            "id": 9,
            "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
            "growbox": entry.title,
            "content": "Content-only AI answer.",
            "ai_metadata": {"source": "ai"},
        },
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(conn_content_only.results) == 1
    content_only_payload = conn_content_only.results[0][1]
    assert "title" not in content_only_payload
    assert content_only_payload["content"] == "Content-only AI answer."

    conn_legacy = FakeWsConnection()
    _ws_handle_save_ai_check_to_journal(
        hass,
        _as_ws_conn(conn_legacy),
        {
            "id": 10,
            "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
            "growbox": entry.title,
            "text": "Legacy AI Title",
            "body": "Legacy AI Markdown body.",
            "ai_metadata": {"source": "ai"},
        },
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(conn_legacy.results) == 1
    legacy_payload = conn_legacy.results[0][1]
    assert legacy_payload["title"] == "Legacy AI Title"
    assert legacy_payload["content"] == "Legacy AI Markdown body."

    conn_empty = FakeWsConnection()
    _ws_handle_save_ai_check_to_journal(
        hass,
        _as_ws_conn(conn_empty),
        {
            "id": 11,
            "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
            "growbox": entry.title,
        },
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert conn_empty.errors[0][:2] == (11, "journal_text_empty")


async def test_snooze_action_hint_validation_and_error_mapping(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify snooze_action_hint input guards, strict bool dismiss, and exception mapping."""
    entry = await create_tent(hass, "Snooze WS Tent")
    coord = entry.runtime_data.coordinator

    # Blank and unknown hint codes return localized invalid_action_hint_code.
    for msg_id, bad_code in ((1, "   "), (2, None), (3, "no_such_hint")):
        conn_bad = FakeWsConnection()
        _ws_handle_snooze_action_hint(
            hass,
            _as_ws_conn(conn_bad),
            {"id": msg_id, "type": WS_TYPE_SNOOZE_ACTION_HINT, "code": bad_code, "language": "en"},
        )
        await hass.async_block_till_done(wait_background_tasks=True)
        assert conn_bad.errors[0][:2] == (msg_id, "invalid_action_hint_code")

    # Missing growbox or unloading entry returns growbox_not_found.
    conn_nf = FakeWsConnection()
    _ws_handle_snooze_action_hint(
        hass,
        _as_ws_conn(conn_nf),
        {
            "id": 4,
            "type": WS_TYPE_SNOOZE_ACTION_HINT,
            "code": "open_window_cool",
            "growbox": "Missing Tent",
        },
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert conn_nf.errors[0][:2] == (4, "growbox_not_found")

    # Overflowing int and non-bool dismiss fail safe; explicit dismiss=True passes through.
    conn_safe = FakeWsConnection()
    with patch.object(coord, "async_snooze_action_hint", new_callable=AsyncMock) as mock_snooze:
        _ws_handle_snooze_action_hint(
            hass,
            _as_ws_conn(conn_safe),
            {
                "id": 5,
                "type": WS_TYPE_SNOOZE_ACTION_HINT,
                "code": "open_window_cool",
                "growbox": entry.title,
                "snooze_minutes": 10**400,
                "dismiss": "true",
            },
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    mock_snooze.assert_awaited_once_with(
        "open_window_cool",
        snooze_minutes=DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
        dismiss=False,
    )
    assert conn_safe.results == [(5, {"ok": True, "code": "open_window_cool", "dismissed": False})]

    conn_dismiss = FakeWsConnection()
    with patch.object(coord, "async_snooze_action_hint", new_callable=AsyncMock) as mock_snooze:
        _ws_handle_snooze_action_hint(
            hass,
            _as_ws_conn(conn_dismiss),
            {
                "id": 6,
                "type": WS_TYPE_SNOOZE_ACTION_HINT,
                "code": "open_window_cool",
                "growbox": entry.title,
                "snooze_minutes": 45,
                "dismiss": True,
            },
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    mock_snooze.assert_awaited_once_with(
        "open_window_cool",
        snooze_minutes=45,
        dismiss=True,
    )
    assert conn_dismiss.results == [
        (6, {"ok": True, "code": "open_window_cool", "dismissed": True})
    ]

    # Unexpected exception from coordinator is logged and hidden behind ERR_UNKNOWN_ERROR.
    conn_err = FakeWsConnection()
    with (
        caplog.at_level(logging.ERROR),
        patch.object(
            coord, "async_snooze_action_hint", side_effect=RuntimeError("internal storage detail")
        ),
    ):
        _ws_handle_snooze_action_hint(
            hass,
            _as_ws_conn(conn_err),
            {
                "id": 7,
                "type": WS_TYPE_SNOOZE_ACTION_HINT,
                "code": "open_window_cool",
                "growbox": entry.title,
            },
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    assert conn_err.errors == [(7, websocket_api.ERR_UNKNOWN_ERROR, "Unknown error.")]
    assert "internal" not in conn_err.errors[0][2]


async def test_settings_hub_handlers_fail_safe_and_error_mapping(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify update/export/import settings handlers fail safe and map every exception type."""
    entry = await create_tent(hass, "Settings WS Tent")
    admin = FakeWsConnection(is_admin=True)

    # 1) update_setting: blank key rejected; non-bool reset fails safe to False; success & error.
    _ws_handle_update_setting(
        hass,
        _as_ws_conn(admin),
        {"id": 1, "type": WS_TYPE_UPDATE_SETTING, "key": "   "},
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert admin.errors[-1][:2] == (1, "unknown_setting")

    with patch.object(
        ws_actions,
        "async_update_setting_action",
        new_callable=AsyncMock,
        return_value={"ok": True, "entry_id": entry.entry_id, "key": "vpd_offset", "value": 0.1},
    ) as mock_upd:
        _ws_handle_update_setting(
            hass,
            _as_ws_conn(admin),
            {
                "id": 2,
                "type": WS_TYPE_UPDATE_SETTING,
                "key": " vpd_offset ",
                "value": 0.1,
                "reset": "true",
                "entry_id": entry.entry_id,
            },
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    assert mock_upd.call_args.kwargs["key"] == "vpd_offset"
    assert mock_upd.call_args.kwargs["reset"] is False
    assert admin.results[-1][0] == 2

    with (
        caplog.at_level(logging.ERROR),
        patch.object(
            ws_actions,
            "async_update_setting_action",
            side_effect=RuntimeError("secret option state"),
        ),
    ):
        _ws_handle_update_setting(
            hass,
            _as_ws_conn(admin),
            {"id": 3, "type": WS_TYPE_UPDATE_SETTING, "key": "vpd_offset", "value": 0.1},
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    assert admin.errors[-1] == (3, websocket_api.ERR_UNKNOWN_ERROR, "Unknown error.")
    assert "secret" not in admin.errors[-1][2]

    # 2) export_settings: success, SettingValidationError, and unexpected Exception.
    _ws_handle_export_settings(
        hass,
        _as_ws_conn(admin),
        {"id": 4, "type": WS_TYPE_EXPORT_SETTINGS, "entry_id": entry.entry_id},
    )
    assert admin.results[-1][0] == 4
    assert isinstance(admin.results[-1][1], Mapping)

    _ws_handle_export_settings(
        hass,
        _as_ws_conn(admin),
        {"id": 5, "type": WS_TYPE_EXPORT_SETTINGS, "growbox": "No Such Tent"},
    )
    assert admin.errors[-1][:2] == (5, "growbox_not_found")

    with patch.object(
        ws_actions,
        "build_export_settings_response",
        side_effect=HomeAssistantError("Export blocked"),
    ):
        _ws_handle_export_settings(
            hass,
            _as_ws_conn(admin),
            {"id": 6, "type": WS_TYPE_EXPORT_SETTINGS, "entry_id": entry.entry_id},
        )
    assert admin.errors[-1] == (6, websocket_api.ERR_HOME_ASSISTANT_ERROR, "Export blocked")

    # 3) import_settings: non-mapping settings rejected; non-bool/omitted dry_run fails safe True.
    for msg_id, bad_settings in ((7, None), (8, ["not", "a", "mapping"])):
        _ws_handle_import_settings(
            hass,
            _as_ws_conn(admin),
            {"id": msg_id, "type": WS_TYPE_IMPORT_SETTINGS, "settings": bad_settings},
        )
        await hass.async_block_till_done(wait_background_tasks=True)
        assert admin.errors[-1][:2] == (msg_id, websocket_api.ERR_INVALID_FORMAT)

    with patch.object(
        ws_actions,
        "async_import_settings_action",
        new_callable=AsyncMock,
        return_value={"ok": True, "dry_run": True, "applied_count": 0},
    ) as mock_imp:
        _ws_handle_import_settings(
            hass,
            _as_ws_conn(admin),
            {
                "id": 9,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "settings": {"vpd_offset": 0.1},
                "dry_run": None,
            },
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    assert mock_imp.call_args.kwargs["dry_run"] is True
    assert admin.results[-1][0] == 9

    with patch.object(
        ws_actions,
        "async_import_settings_action",
        side_effect=SettingValidationError("growbox_not_found", "Growbox not found."),
    ):
        _ws_handle_import_settings(
            hass,
            _as_ws_conn(admin),
            {
                "id": 10,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "settings": {"vpd_offset": 0.1},
                "dry_run": False,
            },
        )
        await hass.async_block_till_done(wait_background_tasks=True)
    assert admin.errors[-1] == (10, "growbox_not_found", "Growbox not found.")


def test_send_ws_action_error_exhaustive_fallbacks(caplog: pytest.LogCaptureFixture) -> None:
    """Verify _send_ws_action_error maps all four exception categories including empty messages."""
    conn = FakeWsConnection()

    _send_ws_action_error(
        _as_ws_conn(conn),
        1,
        SettingValidationError("out_of_range", "Out of range."),
        command=WS_TYPE_UPDATE_SETTING,
    )
    _send_ws_action_error(
        _as_ws_conn(conn),
        2,
        ServiceValidationError(""),
        command=WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
    )
    _send_ws_action_error(
        _as_ws_conn(conn),
        3,
        HomeAssistantError("", translation_domain="kraut_control", translation_key="custom_key"),
        command=WS_TYPE_SNOOZE_ACTION_HINT,
    )
    _send_ws_action_error(
        _as_ws_conn(conn),
        4,
        HomeAssistantError(""),
        command=WS_TYPE_EXPORT_SETTINGS,
    )
    with caplog.at_level(logging.ERROR):
        _send_ws_action_error(
            _as_ws_conn(conn),
            5,
            KeyError("sensitive_internal_key"),
            command=WS_TYPE_IMPORT_SETTINGS,
        )

    assert conn.errors == [
        (1, "out_of_range", "Out of range."),
        (2, "validation_error", "Validation error."),
        (3, "custom_key", "Home Assistant error."),
        (4, websocket_api.ERR_HOME_ASSISTANT_ERROR, "Home Assistant error."),
        (5, websocket_api.ERR_UNKNOWN_ERROR, "Unknown error."),
    ]
    assert "sensitive_internal_key" not in conn.errors[-1][2]
    assert WS_TYPE_IMPORT_SETTINGS in caplog.text
