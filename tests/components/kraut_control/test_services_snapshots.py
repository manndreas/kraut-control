"""Unit and integration tests for the ``kraut_control.capture_snapshot`` service."""

from __future__ import annotations

import errno
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import probatio as vol
import pytest
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.exceptions import ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_TENT_CAMERAS,
    DOMAIN,
    SERVICE_CAPTURE_SNAPSHOT,
)
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
from custom_components.kraut_control.services import snapshots as snapshots_mod
from custom_components.kraut_control.services.snapshots import (
    CAPTURE_SNAPSHOT_SCHEMA,
    _dark_block_translation_key,
    _handle_capture_snapshot,
    _select_captured_media,
    _serialize_captured_snapshot,
)

from ._helpers import (
    make_growbox_entry,
    make_jpeg_bytes,
    patch_camera_fetch,
    status_entity_id,
)

_EXPECTED_SNAPSHOT_KEYS = frozenset(
    {
        "growbox",
        "run_id",
        "entry_id",
        "file_path",
        "captured_at",
        "run_day",
        "phase",
        "phase_day",
        "camera_id",
        "camera_label",
        "tags",
    }
)


def _service_call(hass: HomeAssistant, data: dict[str, Any]) -> ServiceCall:
    return ServiceCall(hass, DOMAIN, SERVICE_CAPTURE_SNAPSHOT, data)


def _snapshots_from_response(resp: ServiceResponse) -> list[dict[str, Any]]:
    """Validate and narrow the ``{"snapshots": [...]}`` service response payload."""
    assert isinstance(resp, dict)
    assert list(resp.keys()) == ["snapshots"]
    raw_snaps = resp["snapshots"]
    assert isinstance(raw_snaps, list)
    items: list[dict[str, Any]] = []
    for item in raw_snaps:
        assert isinstance(item, dict)
        assert set(item.keys()) == _EXPECTED_SNAPSHOT_KEYS
        items.append(dict(item))
    return items


async def _setup_snapshot_growbox(
    hass: HomeAssistant,
    tmp_path: Path,
    *,
    entry_id: str,
    name: str,
    suffix: str,
    cameras: list[dict[str, str]] | None = None,
    initial_phase: str = "early_veg",
    lights_on_time: str = "06:00:00",
) -> MockConfigEntry:
    hass.config.config_dir = str(tmp_path)
    temp_eid = f"sensor.snap_t_{suffix}"
    hum_eid = f"sensor.snap_h_{suffix}"
    hass.states.async_set(temp_eid, "24.0")
    hass.states.async_set(hum_eid, "55.0")
    options: dict[str, Any] = {CONF_CAMERA_SNAPSHOTS_PER_DAY: 0}
    if cameras is not None:
        options[CONF_TENT_CAMERAS] = cameras
        for cam in cameras:
            hass.states.async_set(cam["entity_id"], "idle")

    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"snap_{suffix}",
        name=name,
        temp_sensors=(temp_eid,),
        humidity_sensors=(hum_eid,),
        initial_phase=initial_phase,
        lights_on_time=lights_on_time,
        options=options,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_capture_snapshot_schema_and_exports() -> None:
    """CAPTURE_SNAPSHOT_SCHEMA applies defaults, normalizes inputs, and rejects bad values."""
    assert set(snapshots_mod.__all__) == {
        "CAPTURE_SNAPSHOT_SCHEMA",
        "_handle_capture_snapshot",
    }

    defaults = CAPTURE_SNAPSHOT_SCHEMA({"entity_id": "sensor.tent_status"})
    assert defaults["allow_dark"] is False
    assert defaults["text"] == ""
    assert "camera_entity_id" not in defaults
    assert "tags" not in defaults

    normalized = CAPTURE_SNAPSHOT_SCHEMA(
        {
            "entity_id": "all",
            "allow_dark": "true",
            "camera_entity_id": "IMAGE.SIDE",
            "text": "Canopy note",
            "tags": "milestone",
        }
    )
    assert normalized["allow_dark"] is True
    assert normalized["camera_entity_id"] == "image.side"
    assert normalized["text"] == "Canopy note"
    assert normalized["tags"] == ["milestone"]

    empty_tags = CAPTURE_SNAPSHOT_SCHEMA({"entity_id": "all", "tags": []})
    assert empty_tags["tags"] == []

    invalid_payloads: tuple[dict[str, Any], ...] = (
        {"entity_id": "all", "camera_entity_id": "not_an_entity"},
        {"entity_id": "all", "camera_entity_id": ""},
        {"entity_id": "all", "camera_entity_id": "   "},
        {"entity_id": "all", "camera_entity_id": None},
        {"entity_id": "all", "allow_dark": "maybe"},
        {"entity_id": "all", "text": None},
        {"entity_id": "all", "tags": [None]},
    )
    for payload in invalid_payloads:
        with pytest.raises(vol.Invalid):
            CAPTURE_SNAPSHOT_SCHEMA(payload)


def test_dark_block_translation_key_allowlist() -> None:
    """Only allowlisted dark-period keys pass through; unknown values fall back safely."""
    assert (
        _dark_block_translation_key(PermissionError("dark_period_flowering_snapshot_blocked"))
        == "dark_period_flowering_snapshot_blocked"
    )
    assert (
        _dark_block_translation_key(PermissionError("  dark_period_flowering_snapshot_blocked  "))
        == "dark_period_flowering_snapshot_blocked"
    )
    assert (
        _dark_block_translation_key(PermissionError("dark_period_snapshot_blocked"))
        == "dark_period_snapshot_blocked"
    )
    assert _dark_block_translation_key(PermissionError("unknown")) == "dark_period_snapshot_blocked"
    assert _dark_block_translation_key(PermissionError()) == "dark_period_snapshot_blocked"


def test_select_captured_media_and_utc_serialization() -> None:
    """Media selection matches requested camera_id case-insensitively and emits UTC timestamps."""
    ts_utc = datetime(2026, 6, 15, 12, 30, tzinfo=UTC)
    media_unassigned = JournalMedia(
        file_path="snapshots/tent/run1/legacy.jpg",
        captured_at=ts_utc,
        camera_id=None,
        camera_label="Legacy Cam",
    )
    media_top = JournalMedia(
        file_path="snapshots/tent/run1/top.jpg",
        captured_at=ts_utc,
        camera_id="camera.top",
        camera_label="Top View",
    )
    media_side = JournalMedia(
        file_path="snapshots/tent/run1/side.jpg",
        captured_at=ts_utc,
        camera_id="image.side",
        camera_label="Side Canopy",
    )

    assert _select_captured_media((), camera_entity_id=None) is None
    assert _select_captured_media((), camera_entity_id="camera.top") is None
    assert _select_captured_media((media_top, media_side), camera_entity_id=None) is media_top
    assert (
        _select_captured_media(
            (media_unassigned, media_top, media_side),
            camera_entity_id="IMAGE.SIDE",
        )
        is media_side
    )
    # When no item matches camera_entity_id, fall back to the first media item.
    assert (
        _select_captured_media(
            (media_unassigned, media_top),
            camera_entity_id="camera.other",
        )
        is media_unassigned
    )

    entry = RunJournalEntry(
        entry_id="abc123def456",
        timestamp_utc=ts_utc,
        run_day=5,
        phase="early_veg",
        phase_day=3,
        tags=("snapshot", "milestone"),
        media=(media_side,),
    )
    # Verify naive and non-UTC datetimes on custom media objects normalize to UTC ISO-8601.
    naive_media = SimpleNamespace(
        file_path="snapshots/tent/run1/naive.jpg",
        captured_at=datetime(2026, 6, 15, 12, 30),
        camera_id="camera.top",
        camera_label="Top View",
    )
    offset_media = SimpleNamespace(
        file_path="snapshots/tent/run1/offset.jpg",
        captured_at=datetime(2026, 6, 15, 14, 30, tzinfo=timezone(timedelta(hours=2))),
        camera_id="image.side",
        camera_label="Side Canopy",
    )
    naive_item = _serialize_captured_snapshot(
        growbox="Veg Tent",
        run_id="run-1",
        entry=entry,
        media=naive_media,  # type: ignore[arg-type]
    )
    offset_item = _serialize_captured_snapshot(
        growbox="Veg Tent",
        run_id="run-1",
        entry=entry,
        media=offset_media,  # type: ignore[arg-type]
    )
    assert set(naive_item.keys()) == _EXPECTED_SNAPSHOT_KEYS
    assert naive_item["captured_at"] == "2026-06-15T12:30:00+00:00"
    assert offset_item["captured_at"] == "2026-06-15T12:30:00+00:00"
    assert offset_item["tags"] == ["snapshot", "milestone"]


async def test_handle_capture_snapshot_normalizes_optional_fields(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Direct handler calls normalize None text to '' and blank camera_entity_id to None."""
    entry = await _setup_snapshot_growbox(
        hass,
        tmp_path,
        entry_id="01KRAUT_NORM_01",
        name="Norm Tent",
        suffix="norm",
        cameras=[
            {"entity_id": "camera.top", "label": "Top"},
            {"entity_id": "image.side", "label": "Side"},
        ],
    )
    coord = entry.runtime_data.coordinator
    status_eid = status_entity_id(hass, entry.entry_id)

    ts = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    media_top = JournalMedia(
        file_path="snapshots/norm_tent/run1/top.jpg",
        captured_at=ts,
        camera_id="camera.top",
        camera_label="Top",
    )
    media_side = JournalMedia(
        file_path="snapshots/norm_tent/run1/side.jpg",
        captured_at=ts,
        camera_id="image.side",
        camera_label="Side",
    )
    fake_entry = RunJournalEntry(
        entry_id="entry001",
        timestamp_utc=ts,
        run_day=2,
        phase="early_veg",
        phase_day=2,
        tags=("training",),
        media=(media_top, media_side),
    )
    capture_mock = AsyncMock(return_value=fake_entry)

    with patch.object(coord, "async_capture_snapshot", capture_mock):
        # Explicit None text must become "", never "None"; whitespace camera must become None.
        resp_blank = await _handle_capture_snapshot(
            hass,
            _service_call(
                hass,
                {
                    "entity_id": status_eid,
                    "allow_dark": None,
                    "camera_entity_id": "   ",
                    "text": None,
                    "tags": None,
                },
            ),
        )
        capture_mock.assert_awaited_once_with(
            allow_dark=False,
            camera_entity_id=None,
            text="",
            tags=None,
        )
        blank_snaps = _snapshots_from_response(resp_blank)
        assert blank_snaps[0]["camera_id"] == "camera.top"

        # Trimmed explicit camera picks the matching item even when entry.media has multiple items.
        capture_mock.reset_mock()
        resp_side = await _handle_capture_snapshot(
            hass,
            _service_call(
                hass,
                {
                    "entity_id": status_eid,
                    "allow_dark": True,
                    "camera_entity_id": "  IMAGE.SIDE  ",
                    "text": "Side canopy check",
                    "tags": ["training", None, "milestone"],
                },
            ),
        )
        capture_mock.assert_awaited_once_with(
            allow_dark=True,
            camera_entity_id="IMAGE.SIDE",
            text="Side canopy check",
            tags=["training", "milestone"],
        )
        side_snaps = _snapshots_from_response(resp_side)
        assert side_snaps[0]["camera_id"] == "image.side"
        assert side_snaps[0]["file_path"] == "snapshots/norm_tent/run1/side.jpg"


async def test_handle_capture_snapshot_error_and_exception_paths(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify no-camera, unconfigured camera, dark guards, OS permission, and empty-media errors."""
    # 1) No loaded target raises no_target_growbox_found.
    with pytest.raises(ServiceValidationError) as err_no_target:
        await _handle_capture_snapshot(hass, _service_call(hass, {"entity_id": "all"}))
    assert err_no_target.value.translation_domain == DOMAIN
    assert err_no_target.value.translation_key == "no_target_growbox_found"

    # 2) Growbox with no configured camera fails fast before calling async_capture_snapshot.
    no_cam_entry = await _setup_snapshot_growbox(
        hass,
        tmp_path,
        entry_id="01KRAUT_NOCAM",
        name="NoCam Tent",
        suffix="nocam",
        cameras=None,
    )
    no_cam_coord = no_cam_entry.runtime_data.coordinator
    no_cam_eid = status_entity_id(hass, no_cam_entry.entry_id)
    with patch.object(no_cam_coord, "async_capture_snapshot", AsyncMock()) as mock_nocam:
        with pytest.raises(ServiceValidationError) as err_nocam:
            await _handle_capture_snapshot(hass, _service_call(hass, {"entity_id": no_cam_eid}))
        assert err_nocam.value.translation_key == "no_camera_configured"
        assert err_nocam.value.translation_placeholders == {"growbox": "NoCam Tent"}
        mock_nocam.assert_not_awaited()

    # 3) Configured growbox covering all coordinator error returns and raised exceptions.
    cam_entry = await _setup_snapshot_growbox(
        hass,
        tmp_path,
        entry_id="01KRAUT_ERRCAM",
        name="ErrCam Tent",
        suffix="errcam",
        cameras=[{"entity_id": "camera.main", "label": "Main"}],
    )
    cam_coord = cam_entry.runtime_data.coordinator
    cam_eid = status_entity_id(hass, cam_entry.entry_id)

    # Unconfigured explicit camera propagates camera_not_configured ServiceValidationError.
    with pytest.raises(ServiceValidationError) as err_unknown_cam:
        await _handle_capture_snapshot(
            hass,
            _service_call(hass, {"entity_id": cam_eid, "camera_entity_id": "camera.missing"}),
        )
    assert err_unknown_cam.value.translation_key == "camera_not_configured"
    assert err_unknown_cam.value.translation_placeholders == {
        "camera_entity_id": "camera.missing",
        "growbox": "ErrCam Tent",
    }

    # Policy PermissionErrors map via allowlist to translated ServiceValidationError.
    for raw_err, expected_key in (
        (
            PermissionError("dark_period_flowering_snapshot_blocked"),
            "dark_period_flowering_snapshot_blocked",
        ),
        (PermissionError("dark_period_snapshot_blocked"), "dark_period_snapshot_blocked"),
        (PermissionError("unexpected_policy_key"), "dark_period_snapshot_blocked"),
    ):
        with (
            patch.object(cam_coord, "async_capture_snapshot", AsyncMock(side_effect=raw_err)),
            pytest.raises(ServiceValidationError) as err_perm,
        ):
            await _handle_capture_snapshot(hass, _service_call(hass, {"entity_id": cam_eid}))
        assert err_perm.value.translation_domain == DOMAIN
        assert err_perm.value.translation_key == expected_key
        assert err_perm.value.translation_placeholders == {"growbox": "ErrCam Tent"}

    # OS filesystem PermissionError (errno set) must propagate instead of faking a dark-period error.
    os_perm_err = PermissionError(errno.EACCES, "Permission denied", "/config/.storage/test")
    with (
        patch.object(cam_coord, "async_capture_snapshot", AsyncMock(side_effect=os_perm_err)),
        pytest.raises(PermissionError) as err_os,
    ):
        await _handle_capture_snapshot(hass, _service_call(hass, {"entity_id": cam_eid}))
    assert err_os.value.errno == errno.EACCES

    # Unexpected ValueError propagates untouched.
    with (
        patch.object(cam_coord, "async_capture_snapshot", AsyncMock(side_effect=ValueError("bad"))),
        pytest.raises(ValueError, match="bad"),
    ):
        await _handle_capture_snapshot(hass, _service_call(hass, {"entity_id": cam_eid}))

    # None return or entry with empty media raises snapshot_capture_failed.
    empty_media_entry = RunJournalEntry(
        entry_id="empty01",
        timestamp_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
        run_day=1,
        phase="early_veg",
        phase_day=1,
        media=(),
    )
    for bad_return in (None, empty_media_entry):
        with (
            patch.object(cam_coord, "async_capture_snapshot", AsyncMock(return_value=bad_return)),
            pytest.raises(ServiceValidationError) as err_failed,
        ):
            await _handle_capture_snapshot(hass, _service_call(hass, {"entity_id": cam_eid}))
        assert err_failed.value.translation_key == "snapshot_capture_failed"
        assert err_failed.value.translation_placeholders == {"growbox": "ErrCam Tent"}


async def test_capture_snapshot_service_end_to_end_and_multi_target_ordering(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Exercise registered service end-to-end across single/multi-target order and dark guards."""
    # Register in unsorted entry_id order to prove deterministic sorted response ordering.
    entry_z = await _setup_snapshot_growbox(
        hass,
        tmp_path,
        entry_id="01KRAUT_SNAP_Z",
        name="Tent Zulu",
        suffix="zulu",
        cameras=[
            {"entity_id": "camera.zulu_top", "label": "Zulu Top"},
            {"entity_id": "image.zulu_side", "label": "Zulu Side"},
        ],
        initial_phase="early_flower",
    )
    entry_a = await _setup_snapshot_growbox(
        hass,
        tmp_path,
        entry_id="01KRAUT_SNAP_A",
        name="Tent Alpha",
        suffix="alpha",
        cameras=[{"entity_id": "camera.alpha_top", "label": "Alpha Top"}],
        initial_phase="early_veg",
    )
    coord_a = entry_a.runtime_data.coordinator
    coord_z = entry_z.runtime_data.coordinator
    eid_a = status_entity_id(hass, entry_a.entry_id)
    eid_z = status_entity_id(hass, entry_z.entry_id)
    jpeg_bytes = make_jpeg_bytes()

    # 1) Single-target capture with explicit secondary camera, text, and custom tags.
    with (
        patch.object(coord_z, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(jpeg_bytes),
    ):
        resp_single = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {
                "entity_id": eid_z,
                "camera_entity_id": "image.zulu_side",
                "text": "Inspecting canopy",
                "tags": ["training", "milestone"],
            },
            blocking=True,
            return_response=True,
        )
    single_snaps = _snapshots_from_response(resp_single)
    assert len(single_snaps) == 1
    snap_item = single_snaps[0]
    assert snap_item["growbox"] == "Tent Zulu"
    assert snap_item["run_id"] == coord_z.stored_state.current_run_id
    assert snap_item["camera_id"] == "image.zulu_side"
    assert snap_item["camera_label"] == "Zulu Side"
    assert snap_item["phase"] == "early_flower"
    assert snap_item["tags"] == ["training", "milestone"]
    assert str(snap_item["captured_at"]).endswith("+00:00")
    assert coord_z.stored_state.current_run_journal[-1].content == "Inspecting canopy"

    # 2) Multi-target capture returns snapshots ordered deterministically by sorted entry_id.
    with (
        patch.object(coord_a, "camera_capture_block_key", return_value=None),
        patch.object(coord_z, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(jpeg_bytes),
    ):
        resp_all = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {"entity_id": "all"},
            blocking=True,
            return_response=True,
        )
    all_snaps = _snapshots_from_response(resp_all)
    assert len(all_snaps) == 2
    assert [item["growbox"] for item in all_snaps] == ["Tent Alpha", "Tent Zulu"]
    assert [item["camera_id"] for item in all_snaps] == ["camera.alpha_top", "camera.zulu_top"]

    # 3) Flowering dark-period guard refuses even with allow_dark=True; veg allows override.
    with (
        patch.object(coord_z, "is_currently_lights_on", return_value=False),
        patch_camera_fetch(jpeg_bytes) as mock_fetch_blocked,
        pytest.raises(ServiceValidationError) as err_flower_dark,
    ):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {"entity_id": eid_z, "allow_dark": True},
            blocking=True,
            return_response=True,
        )
    assert err_flower_dark.value.translation_key == "dark_period_flowering_snapshot_blocked"
    assert mock_fetch_blocked.await_count == 0

    with (
        patch.object(coord_a, "is_currently_lights_on", return_value=False),
        pytest.raises(ServiceValidationError) as err_veg_dark,
    ):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {"entity_id": eid_a, "allow_dark": False},
            blocking=True,
            return_response=True,
        )
    assert err_veg_dark.value.translation_key == "dark_period_snapshot_blocked"

    with (
        patch.object(coord_a, "is_currently_lights_on", return_value=False),
        patch_camera_fetch(jpeg_bytes),
    ):
        resp_dark_ok = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {"entity_id": eid_a, "allow_dark": True},
            blocking=True,
            return_response=True,
        )
    assert len(_snapshots_from_response(resp_dark_ok)) == 1
