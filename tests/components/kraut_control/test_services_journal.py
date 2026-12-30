"""Unit and integration tests for KrautControl Grow Journal service schemas and handlers."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import probatio as vol
import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    DOMAIN,
    JOURNAL_TAG_IPM,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_TRAINING,
    JOURNAL_TAG_TRICHOME_CHECK,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_DELETE_JOURNAL_ENTRY,
    SERVICE_UPDATE_JOURNAL_ENTRY,
)
from custom_components.kraut_control.engine import GrowthPhase
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
from custom_components.kraut_control.runs.lifecycle import UNSET
from custom_components.kraut_control.services.journal import (
    ADD_JOURNAL_ENTRY_SCHEMA,
    DELETE_JOURNAL_ENTRY_SCHEMA,
    UPDATE_JOURNAL_ENTRY_SCHEMA,
    _handle_add_journal_entry,
    _handle_delete_journal_entry,
    _handle_update_journal_entry,
)

from ._helpers import (
    make_growbox_entry,
    make_jpeg_bytes,
    patch_camera_fetch,
    setup_journal_tent,
    status_entity_id,
)


def _call(hass: HomeAssistant, service: str, data: dict[str, Any]) -> ServiceCall:
    return ServiceCall(hass, DOMAIN, service, data)


def _as_dict(value: object) -> dict[str, Any]:
    assert isinstance(value, dict)
    return value


def _as_dict_list(value: object) -> list[dict[str, Any]]:
    assert isinstance(value, list)
    for item in value:
        assert isinstance(item, dict)
    return value


async def _setup_tent(
    hass: HomeAssistant,
    *,
    entry_id: str,
    name: str,
    suffix: str,
) -> MockConfigEntry:
    temp_eid = f"sensor.jrn_t_{suffix}"
    hum_eid = f"sensor.jrn_h_{suffix}"
    hass.states.async_set(temp_eid, "24.0")
    hass.states.async_set(hum_eid, "55.0")
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"jrn_{suffix}",
        name=name,
        temp_sensors=(temp_eid,),
        humidity_sensors=(hum_eid,),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_add_journal_entry_schema_defaults_sanitization_and_rejections() -> None:
    """ADD_JOURNAL_ENTRY_SCHEMA applies defaults, sanitizes lists/timestamps, and rejects bad data."""
    minimal = ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all"})
    assert minimal["content"] == ""
    assert minimal["starred"] is False
    assert minimal["attach_snapshot"] is False
    assert minimal["use_latest_snapshot"] is False
    assert minimal["exclude_from_timelapse"] is False
    assert "title" not in minimal
    assert "text" not in minimal
    assert "tags" not in minimal
    assert "category" not in minimal
    assert "body" not in minimal

    dst_fold_dt = datetime(2026, 10, 25, 2, 30, fold=1)
    full = ADD_JOURNAL_ENTRY_SCHEMA(
        {
            "entity_id": "all",
            "text": "Checked upper bracts",
            "body": "## Trichome notes\nMostly cloudy.",
            "tags": ("  trichome_check  ", "", "   ", "ipm"),
            "category": "trichome_check",
            "starred": "yes",
            "trichome_clear_pct": 10.0,
            "trichome_cloudy_pct": " 75 ",
            "trichome_amber_pct": 15,
            "attach_snapshot": "false",
            "use_latest_snapshot": "true",
            "snapshot_paths": "  snapshots/tent/run_001/a.jpg  ",
            "exclude_from_timelapse": 1,
            "camera_entity_id": "camera.tent_top",
            "timestamp": dst_fold_dt,
            "run_id": "run-001",
            "curing_container_ids": (" jar_1 ", "", "jar_2"),
        }
    )
    assert full["tags"] == ["trichome_check", "ipm"]
    assert full["starred"] is True
    assert full["trichome_clear_pct"] == 10
    assert type(full["trichome_clear_pct"]) is int
    assert full["trichome_cloudy_pct"] == 75
    assert full["trichome_amber_pct"] == 15
    assert full["attach_snapshot"] is False
    assert full["use_latest_snapshot"] is True
    assert full["snapshot_paths"] == ["snapshots/tent/run_001/a.jpg"]
    assert full["exclude_from_timelapse"] is True
    assert full["timestamp"] == dst_fold_dt
    assert full["timestamp"].fold == 1
    assert full["curing_container_ids"] == ["jar_1", "jar_2"]

    # Blank single string normalizes to empty list rather than [""].
    assert ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", "tags": "   "})["tags"] == []
    assert ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", "tags": []})["tags"] == []

    # Optional fields in ADD reject explicit None (never coerce None into [] or "None").
    for field in (
        "text",
        "body",
        "tags",
        "category",
        "starred",
        "trichome_clear_pct",
        "trichome_cloudy_pct",
        "trichome_amber_pct",
        "attach_snapshot",
        "use_latest_snapshot",
        "snapshot_paths",
        "exclude_from_timelapse",
        "camera_entity_id",
        "timestamp",
        "run_id",
        "curing_container_ids",
    ):
        with pytest.raises(vol.Invalid):
            ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", field: None})

    # Trichome fields reject booleans, fractions, non-finite values, negatives, and >100.
    for tri_field in ("trichome_clear_pct", "trichome_cloudy_pct", "trichome_amber_pct"):
        for bad_pct in (
            True,
            False,
            -1,
            101,
            10.5,
            float("nan"),
            float("inf"),
            float("-inf"),
            "10.5",
            "abc",
            10**400,
        ):
            with pytest.raises(vol.Invalid):
                ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", tri_field: bad_pct})

    # List fields reject non-sequences, bytes, mappings, and non-string items.
    for list_field in ("tags", "snapshot_paths", "curing_container_ids"):
        for bad_list in (
            True,
            123,
            b"note",
            bytearray(b"note"),
            memoryview(b"note"),
            {"note": True},
            ["ok", None],
            ["ok", 123],
            ["ok", True],
            ("ok", ["nested"]),
        ):
            with pytest.raises(vol.Invalid):
                ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", list_field: bad_list})

    # Timestamp rejects non-datetime/non-str types (including plain date, int, bool).
    for bad_ts in (date(2026, 6, 15), 1718452800, True, False, ["2026-06-15T12:00:00Z"]):
        with pytest.raises(vol.Invalid):
            ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", "timestamp": bad_ts})

    # Camera entity ID must be a valid entity ID.
    with pytest.raises(vol.Invalid):
        ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", "camera_entity_id": "not_an_entity"})


def test_update_and_delete_schemas_validation_nullability_and_media_map() -> None:
    """UPDATE/DELETE schemas enforce entry_id, nullable clears, strict trichomes, and media maps."""
    # entry_id strips whitespace and accepts unquoted all-digit YAML hex IDs.
    assert (
        UPDATE_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", "entry_id": "  abc123  "})["entry_id"]
        == "abc123"
    )
    assert (
        DELETE_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", "entry_id": 482910374621})["entry_id"]
        == "482910374621"
    )

    for schema in (UPDATE_JOURNAL_ENTRY_SCHEMA, DELETE_JOURNAL_ENTRY_SCHEMA):
        with pytest.raises(vol.Invalid):
            schema({"entity_id": "all"})
        for bad_id in (
            None,
            "",
            "   ",
            True,
            False,
            1.5,
            float("nan"),
            b"abc",
            bytearray(b"abc"),
            memoryview(b"abc"),
            ("abc",),
            {"abc"},
            frozenset({"abc"}),
            ["abc"],
            {"id": "abc"},
        ):
            with pytest.raises(vol.Invalid):
                schema({"entity_id": "all", "entry_id": bad_id})

    # Explicit None clears are preserved on nullable UPDATE fields.
    cleared = UPDATE_JOURNAL_ENTRY_SCHEMA(
        {
            "entity_id": "all",
            "entry_id": "e1",
            "body": None,
            "tags": None,
            "category": None,
            "trichome_clear_pct": None,
            "trichome_cloudy_pct": None,
            "trichome_amber_pct": None,
            "snapshot_paths": None,
        }
    )
    for nullable_key in (
        "body",
        "tags",
        "category",
        "trichome_clear_pct",
        "trichome_cloudy_pct",
        "trichome_amber_pct",
        "snapshot_paths",
    ):
        assert nullable_key in cleared
        assert cleared[nullable_key] is None

    # Non-nullable UPDATE fields reject explicit None.
    for non_null_key in (
        "text",
        "starred",
        "timestamp",
        "exclude_from_timelapse",
        "media_exclude_from_timelapse",
        "run_id",
    ):
        with pytest.raises(vol.Invalid):
            UPDATE_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", "entry_id": "e1", non_null_key: None})

    # List sanitization and tuple handling work on UPDATE.
    upd_lists = UPDATE_JOURNAL_ENTRY_SCHEMA(
        {
            "entity_id": "all",
            "entry_id": "e1",
            "tags": (" training ", "", "ipm"),
            "snapshot_paths": "  snapshots/t/r1/p1.jpg  ",
            "trichome_clear_pct": 20.0,
            "trichome_cloudy_pct": "70",
            "trichome_amber_pct": 10,
            "timestamp": datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
        }
    )
    assert upd_lists["tags"] == ["training", "ipm"]
    assert upd_lists["snapshot_paths"] == ["snapshots/t/r1/p1.jpg"]
    assert upd_lists["trichome_clear_pct"] == 20
    assert upd_lists["trichome_cloudy_pct"] == 70
    assert upd_lists["trichome_amber_pct"] == 10

    # Invalid trichome values rejected on UPDATE.
    for bad_pct in (True, False, -1, 101, 50.5, float("nan"), float("inf")):
        with pytest.raises(vol.Invalid):
            UPDATE_JOURNAL_ENTRY_SCHEMA(
                {"entity_id": "all", "entry_id": "e1", "trichome_clear_pct": bad_pct}
            )

    # media_exclude_from_timelapse normalizes keys & boolean strings, and rejects invalid maps.
    upd_map = UPDATE_JOURNAL_ENTRY_SCHEMA(
        {
            "entity_id": "all",
            "entry_id": "e1",
            "media_exclude_from_timelapse": {
                " /snapshots/t/r1/a.jpg ": "yes",
                "snapshots/t/r1/b.jpg": "false",
            },
        }
    )
    assert upd_map["media_exclude_from_timelapse"] == {
        "snapshots/t/r1/a.jpg": True,
        "snapshots/t/r1/b.jpg": False,
    }
    assert (
        UPDATE_JOURNAL_ENTRY_SCHEMA(
            {"entity_id": "all", "entry_id": "e1", "media_exclude_from_timelapse": {}}
        )["media_exclude_from_timelapse"]
        == {}
    )

    bad_maps: tuple[object, ...] = (
        None,
        ["snapshots/a.jpg"],
        "snapshots/a.jpg",
        123,
        {123: True},
        {True: False},
        {"": True},
        {"   ": True},
        {"///": True},
        {"snapshots/a.jpg": "maybe"},
        {"snapshots/a.jpg": None},
        {"snapshots/a.jpg": []},
    )
    for bad_map in bad_maps:
        with pytest.raises(vol.Invalid):
            UPDATE_JOURNAL_ENTRY_SCHEMA(
                {"entity_id": "all", "entry_id": "e1", "media_exclude_from_timelapse": bad_map}
            )


async def test_direct_handlers_guard_none_unset_types_and_forward_arguments(
    hass: HomeAssistant,
) -> None:
    """Direct _handle_* calls never turn None into 'None', honor UNSET vs None, and validate."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    dst_fold_dt = datetime(2026, 10, 25, 2, 30, fold=1)
    sample_entry = RunJournalEntry(
        entry_id="e-direct",
        timestamp_utc=now,
        run_day=5,
        phase=GrowthPhase.EARLY_VEG.value,
        phase_day=5,
        tags=(JOURNAL_TAG_NOTE,),
        content="Direct test",
    )

    mock_coord = MagicMock()
    mock_coord.entry = make_growbox_entry(entry_id="01DIRECT_A", name="Direct Tent")
    mock_coord.async_add_journal_entry = AsyncMock(
        return_value=(sample_entry, None, "run-001"),
    )
    mock_coord.async_update_journal_entry = AsyncMock(
        return_value=(sample_entry, "run-001"),
    )
    mock_coord.async_delete_journal_entry = AsyncMock(
        return_value=("run-001", ["snapshots/direct/run_001/a.jpg"]),
    )

    with patch(
        "custom_components.kraut_control.services.journal._resolve_target_coordinators",
        return_value=[mock_coord],
    ):
        # 1) _handle_add_journal_entry with explicit None fields never passes "None" or [] tags.
        add_resp = await _handle_add_journal_entry(
            hass,
            _call(
                hass,
                SERVICE_ADD_JOURNAL_ENTRY,
                {
                    "entity_id": "all",
                    "title": None,
                    "content": None,
                    "text": None,
                    "body": None,
                    "tags": None,
                    "category": None,
                    "starred": "false",
                    "attach_snapshot": "false",
                    "use_latest_snapshot": "false",
                    "exclude_from_timelapse": "false",
                    "camera_entity_id": "   ",
                    "run_id": "   ",
                    "timestamp": dst_fold_dt,
                    "snapshot_paths": None,
                    "curing_container_ids": None,
                },
            ),
        )
        add_payload = _as_dict(add_resp)
        assert add_payload["entry"] == _as_dict_list(add_payload["entries"])[0]
        add_kwargs = mock_coord.async_add_journal_entry.await_args.kwargs
        assert add_kwargs["title"] is None
        assert add_kwargs["content"] == ""
        assert add_kwargs["text"] is None
        assert add_kwargs["body"] is None
        assert add_kwargs["tags"] is UNSET
        assert add_kwargs["category"] is UNSET
        assert add_kwargs["starred"] is False
        assert add_kwargs["attach_snapshot"] is False
        assert add_kwargs["use_latest_snapshot"] is False
        assert add_kwargs["exclude_from_timelapse"] is False
        assert add_kwargs["camera_entity_id"] is None
        assert add_kwargs["run_id"] is None
        assert add_kwargs["timestamp"] is dst_fold_dt
        assert add_kwargs["timestamp"].fold == 1
        assert add_kwargs["snapshot_paths"] is None
        assert add_kwargs["curing_container_ids"] is None

        # 2) _handle_add_journal_entry forwards explicit empty tags, category, stripped IDs, lists.
        mock_coord.async_add_journal_entry.reset_mock()
        await _handle_add_journal_entry(
            hass,
            _call(
                hass,
                SERVICE_ADD_JOURNAL_ENTRY,
                {
                    "entity_id": "all",
                    "title": "Headline",
                    "content": "With tags",
                    "tags": [],
                    "category": "training",
                    "camera_entity_id": "  camera.top  ",
                    "run_id": "  run-002  ",
                    "snapshot_paths": (" snapshots/a.jpg ",),
                    "curing_container_ids": " jar_1 ",
                },
            ),
        )
        add_kwargs2 = mock_coord.async_add_journal_entry.await_args.kwargs
        assert add_kwargs2["title"] == "Headline"
        assert add_kwargs2["content"] == "With tags"
        assert add_kwargs2["tags"] == []
        assert add_kwargs2["category"] == "training"
        assert add_kwargs2["camera_entity_id"] == "camera.top"
        assert add_kwargs2["run_id"] == "run-002"
        assert add_kwargs2["snapshot_paths"] == ["snapshots/a.jpg"]
        assert add_kwargs2["curing_container_ids"] == ["jar_1"]

        # 3) _handle_update_journal_entry with omitted fields passes UNSET for every patch field.
        await _handle_update_journal_entry(
            hass,
            _call(hass, SERVICE_UPDATE_JOURNAL_ENTRY, {"entity_id": "all", "entry_id": " e1 "}),
        )
        upd_omitted = mock_coord.async_update_journal_entry.await_args.kwargs
        assert upd_omitted["entry_id"] == "e1"
        assert upd_omitted["run_id"] is None
        for key in (
            "title",
            "content",
            "text",
            "body",
            "tags",
            "category",
            "starred",
            "trichome_clear_pct",
            "trichome_cloudy_pct",
            "trichome_amber_pct",
            "timestamp",
            "snapshot_paths",
            "exclude_from_timelapse",
            "media_exclude_from_timelapse",
        ):
            assert upd_omitted[key] is UNSET

        # 4) _handle_update_journal_entry with explicit None clears passes None (not UNSET/"None").
        mock_coord.async_update_journal_entry.reset_mock()
        await _handle_update_journal_entry(
            hass,
            _call(
                hass,
                SERVICE_UPDATE_JOURNAL_ENTRY,
                {
                    "entity_id": "all",
                    "entry_id": "e1",
                    "run_id": "  run-001  ",
                    "title": None,
                    "content": None,
                    "body": None,
                    "tags": None,
                    "category": None,
                    "trichome_clear_pct": None,
                    "trichome_cloudy_pct": None,
                    "trichome_amber_pct": None,
                    "snapshot_paths": None,
                    "starred": "false",
                    "exclude_from_timelapse": "false",
                    "media_exclude_from_timelapse": {"/snapshots/a.jpg": "false"},
                    "timestamp": dst_fold_dt,
                },
            ),
        )
        upd_cleared = mock_coord.async_update_journal_entry.await_args.kwargs
        assert upd_cleared["run_id"] == "run-001"
        for key in (
            "title",
            "content",
            "body",
            "tags",
            "category",
            "trichome_clear_pct",
            "trichome_cloudy_pct",
            "trichome_amber_pct",
            "snapshot_paths",
        ):
            assert upd_cleared[key] is None
        assert upd_cleared["starred"] is False
        assert upd_cleared["exclude_from_timelapse"] is False
        assert upd_cleared["media_exclude_from_timelapse"] == {"snapshots/a.jpg": False}
        assert upd_cleared["timestamp"] is dst_fold_dt

        # 5) Direct handler calls reject bad entry_id / non-nullable None / bad trichomes upfront.
        for bad_call_data in (
            {"entity_id": "all"},
            {"entity_id": "all", "entry_id": None},
            {"entity_id": "all", "entry_id": "   "},
            {"entity_id": "all", "entry_id": True},
            {"entity_id": "all", "entry_id": "e1", "text": None},
            {"entity_id": "all", "entry_id": "e1", "starred": None},
            {"entity_id": "all", "entry_id": "e1", "timestamp": None},
            {"entity_id": "all", "entry_id": "e1", "trichome_clear_pct": True},
            {"entity_id": "all", "entry_id": "e1", "trichome_clear_pct": -1},
            {"entity_id": "all", "entry_id": "e1", "media_exclude_from_timelapse": {"": True}},
        ):
            with pytest.raises(vol.Invalid):
                await _handle_update_journal_entry(
                    hass, _call(hass, SERVICE_UPDATE_JOURNAL_ENTRY, bad_call_data)
                )

        for bad_del_data in (
            {"entity_id": "all"},
            {"entity_id": "all", "entry_id": None},
            {"entity_id": "all", "entry_id": "   "},
        ):
            with pytest.raises(vol.Invalid):
                await _handle_delete_journal_entry(
                    hass, _call(hass, SERVICE_DELETE_JOURNAL_ENTRY, bad_del_data)
                )

        # 6) _handle_delete_journal_entry normalizes blank run_id and preserves exact response shape.
        del_resp = await _handle_delete_journal_entry(
            hass,
            _call(
                hass,
                SERVICE_DELETE_JOURNAL_ENTRY,
                {"entity_id": "all", "entry_id": "  e-direct  ", "run_id": "   "},
            ),
        )
        assert del_resp == {
            "deleted": [
                {
                    "growbox": "Direct Tent",
                    "run_id": "run-001",
                    "entry_id": "e-direct",
                    "deleted_files": ["snapshots/direct/run_001/a.jpg"],
                }
            ]
        }
        assert mock_coord.async_delete_journal_entry.await_args.kwargs == {
            "entry_id": "e-direct",
            "run_id": None,
        }


async def test_service_crud_explicit_none_clears_and_dark_guard_end_to_end(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """End-to-end service calls verify UNSET preservation, explicit None clears, and dark guard."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(
        hass,
        name="Service Journal Tent",
        phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="06:00:00",
        with_camera=True,
        with_light=True,
        snapshots_per_day=None,
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now - timedelta(days=10),
        phase_started_at=now - timedelta(days=4),
    )

    # 1) Create an entry with body, tags, trichomes, and captured snapshot during lights-on.
    with patch_camera_fetch(make_jpeg_bytes()):
        add_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Full trichome & canopy check",
                "body": "Detailed inspection notes",
                "tags": [JOURNAL_TAG_TRICHOME_CHECK, JOURNAL_TAG_IPM],
                "starred": True,
                "trichome_clear_pct": 15,
                "trichome_cloudy_pct": 75,
                "trichome_amber_pct": 10,
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )
    add_payload = _as_dict(add_resp)
    assert set(add_payload.keys()) == {"entries", "entry"}
    created = _as_dict(add_payload["entry"])
    assert add_payload["entries"] == [created]
    assert created["growbox"] == "Service Journal Tent"
    assert created["snapshot_status"] == "captured"
    assert created["content"] == "Detailed inspection notes"
    assert created["tags"] == [JOURNAL_TAG_TRICHOME_CHECK, JOURNAL_TAG_IPM]
    assert created["starred"] is True
    assert created["trichome_reading"] == {"clear_pct": 15, "cloudy_pct": 75, "amber_pct": 10}
    snap_paths = created["snapshot_paths"]
    assert isinstance(snap_paths, list)
    assert len(snap_paths) == 1
    entry_id = str(created["entry_id"])
    snap_path = str(snap_paths[0])

    # 2) Patching only starred preserves body, tags, trichomes, and snapshot_paths (UNSET).
    upd_star = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": entry_id, "starred": False},
        blocking=True,
        return_response=True,
    )
    assert isinstance(upd_star, dict)
    assert set(upd_star.keys()) == {"entries", "entry"}
    star_entry = upd_star["entry"]
    assert isinstance(star_entry, dict)
    assert star_entry["content"] == "Detailed inspection notes"
    assert star_entry["tags"] == [JOURNAL_TAG_TRICHOME_CHECK, JOURNAL_TAG_IPM]
    assert star_entry["trichome_reading"] == {"clear_pct": 15, "cloudy_pct": 75, "amber_pct": 10}
    assert star_entry["snapshot_paths"] == [snap_path]
    assert bool(star_entry.get("starred")) is False

    # 3) Per-media timelapse exclusion with leading slash & boolean string updates media flag.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": entry_id,
            "media_exclude_from_timelapse": {f"/{snap_path}": "true"},
        },
        blocking=True,
        return_response=True,
    )
    stored_item = next(e for e in coord.stored_state.current_run_journal if e.entry_id == entry_id)
    assert stored_item.media[0].exclude_from_timelapse is True

    # 4) Partial None trichome clear fails validation in journal_service.
    with pytest.raises(ServiceValidationError) as partial_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_JOURNAL_ENTRY,
            {"entity_id": status_eid, "entry_id": entry_id, "trichome_clear_pct": None},
            blocking=True,
        )
    assert partial_err.value.translation_key == "invalid_trichome_reading"

    # 5) Explicit None on content, tags, all 3 trichome fields, and snapshot_paths clears each one.
    upd_clear = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": entry_id,
            "content": None,
            "tags": None,
            "trichome_clear_pct": None,
            "trichome_cloudy_pct": None,
            "trichome_amber_pct": None,
            "snapshot_paths": None,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(upd_clear, dict)
    cleared_entry = upd_clear["entry"]
    assert isinstance(cleared_entry, dict)
    assert cleared_entry["content"] == ""
    assert "title" not in cleared_entry or cleared_entry["title"] is not None
    assert cleared_entry["tags"] == []
    assert "trichome_reading" not in cleared_entry
    assert cleared_entry["snapshot_paths"] == []

    # 6) category=None (with tags omitted) also clears tags after re-setting category.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": entry_id, "category": JOURNAL_TAG_TRAINING},
        blocking=True,
    )
    upd_cat_none = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": entry_id, "category": None},
        blocking=True,
        return_response=True,
    )
    assert isinstance(upd_cat_none, dict)
    cat_none_entry = upd_cat_none["entry"]
    assert isinstance(cat_none_entry, dict)
    assert cat_none_entry["tags"] == []

    # 7) Python datetime objects are accepted directly by add & update services (e.g. unquoted YAML).
    backdated_dt = now - timedelta(days=2)
    moved_dt = now - timedelta(days=1)
    dt_add_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "text": "YAML datetime entry",
            "timestamp": backdated_dt,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(dt_add_resp, dict)
    dt_entry = dt_add_resp["entry"]
    assert isinstance(dt_entry, dict)
    assert dt_entry["timestamp_utc"] == backdated_dt.isoformat()

    dt_upd_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": dt_entry["entry_id"],
            "timestamp": moved_dt,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(dt_upd_resp, dict)
    dt_upd_entry = dt_upd_resp["entry"]
    assert isinstance(dt_upd_entry, dict)
    assert dt_upd_entry["timestamp_utc"] == moved_dt.isoformat()

    # 8) Flowering dark-period light-leak guard blocks attach_snapshot while saving the note.
    freezer.move_to(datetime(2026, 6, 20, 23, 0, tzinfo=UTC))
    with patch_camera_fetch(make_jpeg_bytes()) as mock_dark_cam:
        dark_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Dark period check",
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )
    mock_dark_cam.assert_not_called()
    assert isinstance(dark_resp, dict)
    dark_entry = dark_resp["entry"]
    assert isinstance(dark_entry, dict)
    assert dark_entry["snapshot_status"] == "dark_period_flowering_guard"
    assert dark_entry["snapshot_paths"] == []

    # 9) Delete returns exact {"deleted": [...]} payload without top-level "entry".
    del_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": entry_id},
        blocking=True,
        return_response=True,
    )
    del_payload = _as_dict(del_resp)
    assert set(del_payload.keys()) == {"deleted"}
    del_items = _as_dict_list(del_payload["deleted"])
    assert len(del_items) == 1
    assert del_items[0]["entry_id"] == entry_id
    assert del_items[0]["growbox"] == "Service Journal Tent"

    # 10) Unmatched targets raise no_target_growbox_found.
    with pytest.raises(ServiceValidationError) as no_tgt_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_DELETE_JOURNAL_ENTRY,
            {"entity_id": "none", "entry_id": entry_id},
            blocking=True,
        )
    assert no_tgt_err.value.translation_key == "no_target_growbox_found"


async def test_service_multi_target_response_shapes_for_add_update_and_delete(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Multi-target add/update omit top-level 'entry' and delete returns all targets sorted."""
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    freezer.move_to(now)

    # Register in reverse entry_id order to verify deterministic sorted multi-target output.
    tent_b = await _setup_tent(hass, entry_id="01JRN_MULTI_B", name="Tent Bravo", suffix="b")
    tent_a = await _setup_tent(hass, entry_id="01JRN_MULTI_A", name="Tent Alpha", suffix="a")

    # 1) Multi-target add_journal_entry omits top-level "entry".
    add_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": "all",
            "text": "Shared feeding day",
            "tags": [JOURNAL_TAG_NOTE],
        },
        blocking=True,
        return_response=True,
    )
    add_payload = _as_dict(add_resp)
    assert set(add_payload.keys()) == {"entries"}
    assert "entry" not in add_payload
    add_items = _as_dict_list(add_payload["entries"])
    assert [item["growbox"] for item in add_items] == ["Tent Alpha", "Tent Bravo"]

    # Seed a shared entry_id on both tents to exercise multi-target update & delete.
    shared_id = "shared-entry-1"
    for entry in (tent_a, tent_b):
        coord = entry.runtime_data.coordinator
        coord.stored_state.current_run_journal.append(
            RunJournalEntry(
                entry_id=shared_id,
                timestamp_utc=now - timedelta(minutes=10),
                run_day=1,
                phase=GrowthPhase.EARLY_VEG.value,
                phase_day=1,
                tags=(JOURNAL_TAG_NOTE,),
                content="Initial shared note",
                media=(
                    JournalMedia(
                        file_path=f"snapshots/{entry.entry_id}/run_001/a.jpg",
                        captured_at=now - timedelta(minutes=10),
                        source="upload",
                    ),
                ),
            )
        )

    # 2) Multi-target update_journal_entry omits top-level "entry".
    upd_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": "all",
            "entry_id": shared_id,
            "text": "Updated shared note",
            "starred": True,
        },
        blocking=True,
        return_response=True,
    )
    upd_payload = _as_dict(upd_resp)
    assert set(upd_payload.keys()) == {"entries"}
    assert "entry" not in upd_payload
    upd_items = _as_dict_list(upd_payload["entries"])
    assert [item["growbox"] for item in upd_items] == ["Tent Alpha", "Tent Bravo"]
    assert all(item["content"] == "Updated shared note" for item in upd_items)
    assert all(item["starred"] is True for item in upd_items)

    # 3) Multi-target delete_journal_entry returns both deleted records in sorted order.
    del_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": "all", "entry_id": shared_id},
        blocking=True,
        return_response=True,
    )
    del_payload = _as_dict(del_resp)
    assert set(del_payload.keys()) == {"deleted"}
    del_items = _as_dict_list(del_payload["deleted"])
    assert [item["growbox"] for item in del_items] == ["Tent Alpha", "Tent Bravo"]
    assert all(item["entry_id"] == shared_id for item in del_items)


async def test_journal_cuttings_count_validation_autotag_and_update_clear(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Journal add/update supports cuttings_count validation, auto-tagging, and clearing."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-20T12:00:00+00:00")
    entry = await setup_journal_tent(
        hass,
        name="Mother Cuttings Tent",
        phase=GrowthPhase.EARLY_VEG.value,
    )
    coord = entry.runtime_data.coordinator
    status_eid = status_entity_id(hass, entry.entry_id)

    # 1) Cuttings-only entry (no title/content) succeeds and auto-tags with 'cuttings'.
    add_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {"entity_id": status_eid, "cuttings_count": 12},
        blocking=True,
        return_response=True,
    )
    add_entry = _as_dict(_as_dict(add_resp)["entry"])
    assert add_entry["cuttings_count"] == 12
    assert add_entry["tags"] == ["cuttings"]
    cuttings_entry_id = str(add_entry["entry_id"])

    # 2) Explicit custom tag + cuttings_count keeps custom tag AND auto-includes 'cuttings'.
    add_custom = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "title": "Trimmed canopy",
            "tags": ["training"],
            "cuttings_count": 6,
        },
        blocking=True,
        return_response=True,
    )
    custom_entry = _as_dict(_as_dict(add_custom)["entry"])
    assert custom_entry["cuttings_count"] == 6
    assert "training" in custom_entry["tags"]
    assert "cuttings" in custom_entry["tags"]

    # 3) Update cuttings_count on a regular note auto-adds 'cuttings' tag; clearing to None works
    #    when title/content remains, and fails with journal_text_empty when nothing remains.
    note_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {"entity_id": status_eid, "content": "Prepared rooting tray"},
        blocking=True,
        return_response=True,
    )
    note_id = str(_as_dict(_as_dict(note_resp)["entry"])["entry_id"])
    upd_set = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": note_id, "cuttings_count": 8},
        blocking=True,
        return_response=True,
    )
    upd_set_entry = _as_dict(_as_dict(upd_set)["entry"])
    assert upd_set_entry["cuttings_count"] == 8
    assert "cuttings" in upd_set_entry["tags"]

    upd_clear = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": note_id, "cuttings_count": None},
        blocking=True,
        return_response=True,
    )
    assert "cuttings_count" not in _as_dict(_as_dict(upd_clear)["entry"])

    with pytest.raises(ServiceValidationError) as empty_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_JOURNAL_ENTRY,
            {"entity_id": status_eid, "entry_id": cuttings_entry_id, "cuttings_count": None},
            blocking=True,
        )
    assert empty_err.value.translation_key == "journal_text_empty"

    # 4) Schema and coordinator validation reject invalid cuttings_count values.
    for bad_val in (0, -5, 501, True, 2.5, "abc"):
        with pytest.raises(vol.Invalid):
            ADD_JOURNAL_ENTRY_SCHEMA({"entity_id": "all", "cuttings_count": bad_val})
        with pytest.raises(vol.Invalid):
            UPDATE_JOURNAL_ENTRY_SCHEMA(
                {"entity_id": "all", "entry_id": note_id, "cuttings_count": bad_val}
            )
    with pytest.raises(ServiceValidationError) as bad_coord_err:
        await coord.async_add_journal_entry(content="Bad count", cuttings_count=501)
    assert bad_coord_err.value.translation_key == "invalid_cuttings_count"
    with pytest.raises(ServiceValidationError) as bad_upd_err:
        await coord.async_update_journal_entry(entry_id=note_id, cuttings_count=0)
    assert bad_upd_err.value.translation_key == "invalid_cuttings_count"

    # 5) Auto-tagging prepends 'cuttings' so an entry with 8 existing tags still retains 'cuttings'.
    eight_tags = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]
    full_add = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "content": "Eight tags plus cuttings",
            "tags": eight_tags,
            "cuttings_count": 5,
        },
        blocking=True,
        return_response=True,
    )
    full_add_entry = _as_dict(_as_dict(full_add)["entry"])
    assert len(full_add_entry["tags"]) == 8
    assert full_add_entry["tags"][0] == "cuttings"

    full_upd = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": note_id,
            "tags": eight_tags,
            "cuttings_count": 3,
        },
        blocking=True,
        return_response=True,
    )
    full_upd_entry = _as_dict(_as_dict(full_upd)["entry"])
    assert len(full_upd_entry["tags"]) == 8
    assert full_upd_entry["tags"][0] == "cuttings"
