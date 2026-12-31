"""Dedicated unit tests for the authenticated streaming ZIP export HTTP view."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import os
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import BinaryIO, Literal
from unittest.mock import AsyncMock, patch

import pytest
from aiohttp import web
from homeassistant.components.http import KEY_HASS
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.cameras import ConfiguredCamera
from custom_components.kraut_control.const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_TENT_CAMERAS,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
)
from custom_components.kraut_control.frontend import export_zip_archive as ez_archive
from custom_components.kraut_control.frontend import export_zip_view as ezv
from custom_components.kraut_control.frontend.const import API_EXPORT_ZIP_BASE_URL
from custom_components.kraut_control.frontend.export_zip_view import (
    _STREAM_CHUNK_BYTES,
    KrautControlExportZipView,
    _attachment_content_disposition,
    _build_media_archive_plan,
    _build_zip_filename,
    _close_and_unlink,
    _extract_run_mappings,
    _first_nonempty_str,
    _journal_item_snapshot_paths,
    _open_verified_snapshot_fd,
    _parse_statistics_resolution,
    _recover_open_handle_or_defer_cleanup,
    _run_id_str,
    _safe_slug,
    _safe_unlink,
    _schedule_deferred_close_cleanup,
    _schedule_orphan_open_cleanup,
    _schedule_orphan_zip_cleanup,
    _snapshot_zip_arcname,
    _unique_arcname,
    _validate_run_selection,
    _validate_zip_arcname,
    _write_export_zip_to_tempfile,
    _zip_date_time,
    async_cleanup_stale_export_temp_files,
    cleanup_stale_export_temp_files,
)
from custom_components.kraut_control.frontend.snapshots_view import media_build_semaphore
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)
from custom_components.kraut_control.persistence import (
    JournalMedia,
    RunJournalEntry,
    StoredGrowboxState,
)
from custom_components.kraut_control.runs.export_schema import ExportPayload, ExportRun

from ._helpers import make_growbox_entry, make_jpeg_bytes

_NOW = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)


@dataclass
class _StubCoordinator:
    """Minimal coordinator double exposing ``stored_state`` and update notifications."""

    stored_state: StoredGrowboxState
    is_unloading: bool = False
    notified_count: int = 0

    def async_notify_journal_updated(self) -> None:
        self.notified_count += 1


def _make_runtime_data(coord: _StubCoordinator) -> KrautControlRuntimeData:
    """Wrap a stub coordinator in a real ``KrautControlRuntimeData`` instance."""
    return KrautControlRuntimeData(
        store=None,  # type: ignore[arg-type]
        state=coord.stored_state,
        startup_grace=None,  # type: ignore[arg-type]
        override_tracker=None,  # type: ignore[arg-type]
        adapters={},
        coordinator=coord,  # type: ignore[arg-type]
    )


@dataclass
class _StubRequest:
    """Minimal request double supporting optional query mappings."""

    app: dict[object, object]
    query: object = field(default_factory=dict)


class _RecordingStreamResponse(web.StreamResponse):
    """StreamResponse subclass capturing streamed bytes in-memory without a live socket."""

    def __init__(self, *args: object, **kwargs: object) -> None:
        super().__init__(*args, **kwargs)  # type: ignore[arg-type]
        self.written_chunks: list[bytes] = []
        self.eof_called = False

    async def prepare(self, request: web.BaseRequest) -> None:
        del request

    async def write(self, data: bytes | bytearray | memoryview) -> None:
        self.written_chunks.append(bytes(data))

    async def write_eof(self, data: bytes = b"") -> None:
        if data:
            self.written_chunks.append(bytes(data))
        self.eof_called = True


def _as_request(stub: object) -> web.Request:
    return stub  # type: ignore[return-value]


def _make_journal_entry(
    entry_id: str,
    file_path: str,
    *,
    offset_minutes: int = 0,
    camera_id: str | None = "camera.top",
    source: Literal["camera", "upload"] = "camera",
) -> RunJournalEntry:
    ts = _NOW + timedelta(minutes=offset_minutes)
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=ts,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("snapshot",),
        media=(
            JournalMedia(
                file_path=file_path,
                captured_at=ts,
                source=source,
                camera_id=camera_id,
            ),
        ),
    )


def _attach_loaded_entry(
    hass: HomeAssistant,
    *,
    entry_id: str = "entry_zip_main",
    name: str = "Export Tent",
    options: dict[str, object] | None = None,
    state: StoredGrowboxState | None = None,
    entry_state: ConfigEntryState = ConfigEntryState.LOADED,
    disabled_by: ConfigEntryDisabler | None = None,
    with_runtime_data: bool = True,
) -> tuple[KrautControlConfigEntry, _StubCoordinator]:
    mock_entry = make_growbox_entry(
        entry_id=entry_id,
        name=name,
        options=options if options is not None else {},
    )
    mock_entry.add_to_hass(hass)
    mock_entry.mock_state(hass, entry_state)
    if disabled_by is not None:
        object.__setattr__(mock_entry, "disabled_by", disabled_by)
    coord = _StubCoordinator(stored_state=state if state is not None else StoredGrowboxState())
    if with_runtime_data:
        mock_entry.runtime_data = _make_runtime_data(coord)
    return mock_entry, coord


def _write_file(export_dir: Path, rel_path: str, data: bytes) -> Path:
    target = export_dir / rel_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return target


def _minimal_run(
    *,
    run_id: str = "run-001",
    display_name: str = "Run #1",
    with_hourly_stats: bool = False,
    snapshots: list[dict[str, object]] | None = None,
    timelapse_paths: dict[str, str] | None = None,
) -> ExportRun:
    run: dict[str, object] = {
        "run_id": run_id,
        "run_number": 1,
        "run_name": None,
        "display_name": display_name,
        "status": "active",
        "genetics_type": "photoperiod",
        "cultivar": None,
        "breeder": None,
        "plant_count": None,
        "substrate_note": None,
        "dry_yield_grams": None,
        "yield_grams_per_kwh": None,
        "started_at": _NOW.isoformat(),
        "finished_at": None,
        "total_days": 5,
        "flower_days": 0,
        "drying_days": None,
        "drying_energy_kwh": None,
        "drying_finished_at": None,
        "total_energy_kwh": 1.2,
        "electricity_price_per_kwh": 0.3,
        "estimated_cost": 0.36,
        "currency": "EUR",
        "average_stability_score": 90.0,
        "phase_history": [],
        "snapshots": snapshots if snapshots is not None else [],
        "journal": [],
        "notes": None,
        "export_path": None,
        "statistics": (
            {
                "canopy_temperature": {
                    "entity_id": "sensor.temp",
                    "unit": "°C",
                    "samples": 1,
                    "min": 24.0,
                    "mean": 24.5,
                    "max": 25.0,
                    "total_change": None,
                    "daily": [],
                    "hourly": [
                        {
                            "t": _NOW.isoformat(),
                            "period": "day",
                            "min": 24.0,
                            "mean": 24.5,
                            "max": 25.0,
                        }
                    ],
                }
            }
            if with_hourly_stats
            else {}
        ),
    }
    if timelapse_paths is not None:
        run["timelapse_paths"] = timelapse_paths
    return run  # type: ignore[return-value]


def _minimal_payload(
    *,
    entry_id: str = "entry_zip_main",
    growbox_name: str = "Export Tent",
    runs: list[ExportRun] | None = None,
) -> ExportPayload:
    return {
        "schema_version": 1,
        "exported_at": _NOW.isoformat(),
        "growbox": {
            "entry_id": entry_id,
            "name": growbox_name,
            "genetics_type": "photoperiod",
            "active_phase": "early_veg",
            "operating_mode": "autopilot",
            "archived_runs_count": 0,
        },
        "run_selection": "current",
        "statistics_available": False,
        "statistics_resolution": "hour",
        "runs": runs if runs is not None else [_minimal_run()],
    }


def test_slug_sentinel_filename_disposition_and_request_parsers() -> None:
    """Verify HA slugify sentinel probing, header sanitization, and query/path validation."""
    # _safe_slug handles empty, emoji/punctuation sentinel, literal "unknown", and normal text
    assert _safe_slug("", fallback="growbox") == "growbox"
    assert _safe_slug("   ", fallback="run") == "run"
    assert _safe_slug("🌿🌱", fallback="growbox") == "growbox"
    assert _safe_slug("!!!", fallback="run") == "run"
    assert _safe_slug("unknown", fallback="growbox") == "unknown"
    assert _safe_slug("Tent #1", fallback="growbox") == "tent_1"

    # Header-safe attachment Content-Disposition
    assert _attachment_content_disposition("kraut-control-tent-run-2026-07-15.zip") == (
        'attachment; filename="kraut-control-tent-run-2026-07-15.zip"'
    )
    assert _attachment_content_disposition('../evil "quoted";\r\nname.zip') == (
        'attachment; filename="evil_quoted_name.zip"'
    )

    # _first_nonempty_str & _run_id_str & _extract_run_mappings
    assert _first_nonempty_str(None, 42, "   ", "  Winter  ", "fallback") == "Winter"
    assert _first_nonempty_str(None, "", "  ") == ""
    assert _run_id_str({"run_id": " run-007 "}) == "run-007"
    assert _run_id_str({"run_id": "   "}) == "run"
    assert _run_id_str({"run_id": 123}) == "run"
    assert _extract_run_mappings("not-a-list") == []
    assert _extract_run_mappings(b"bytes") == []
    assert _extract_run_mappings([{"a": 1}, "skip", 2]) == [{"a": 1}]
    assert _journal_item_snapshot_paths({"snapshot_paths": ("a.jpg", " ", 1)}) == ["a.jpg"]
    assert _journal_item_snapshot_paths({"snapshot_paths": "not-list"}) == []

    # _build_zip_filename handles sentinel names, literal "unknown", fallback labels, and multi-run
    with patch.object(dt_util, "utcnow", return_value=_NOW):
        assert (
            _build_zip_filename("🌿🌱", [{"display_name": "!!!", "run_name": None}], "current")
            == "kraut-control-growbox-run-2026-07-15.zip"
        )
        assert (
            _build_zip_filename("unknown", [{"display_name": "unknown"}], "current")
            == "kraut-control-unknown-unknown-2026-07-15.zip"
        )
        assert (
            _build_zip_filename("Tent A", [{"display_name": " ", "run_name": "Autumn"}], "current")
            == "kraut-control-tent_a-autumn-2026-07-15.zip"
        )
        assert (
            _build_zip_filename("Tent A", [{"display_name": ""}, {"display_name": ""}], "all")
            == "kraut-control-tent_a-all-2026-07-15.zip"
        )
        assert _build_zip_filename("Tent A", [], "!!!") == "kraut-control-tent_a-run-2026-07-15.zip"

    # _validate_run_selection rejects traversal, slashes, dot, empty, and control characters
    assert _validate_run_selection("  run-001  ") == "run-001"
    for bad_sel in (
        "",
        "   ",
        ".",
        "..",
        "../secret",
        "a/b",
        "a\\b",
        "run\x00id",
        "run\r\nid",
        "run\x7fid",
    ):
        assert _validate_run_selection(bad_sel) is None, f"Expected None for {bad_sel!r}"

    # _parse_statistics_resolution supports missing query, hour, day, and rejects invalid values
    assert _parse_statistics_resolution(_as_request(SimpleNamespace())) == "hour"
    assert _parse_statistics_resolution(_as_request(_StubRequest({}, query={}))) == "hour"
    assert (
        _parse_statistics_resolution(_as_request(_StubRequest({}, query={"resolution": "HOUR"})))
        == "hour"
    )
    assert (
        _parse_statistics_resolution(_as_request(_StubRequest({}, query={"resolution": " day "})))
        == "day"
    )
    assert (
        _parse_statistics_resolution(_as_request(_StubRequest({}, query={"resolution": "minute"})))
        is None
    )
    assert (
        _parse_statistics_resolution(_as_request(_StubRequest({}, query={"resolution": ""})))
        is None
    )


async def test_cleanup_stale_export_temp_files_safety_and_executor_offload(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Remove only regular stale ZIPs, ignore symlinks/dirs/FIFOs, and offload startup cleanup."""
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    tmp_dir = export_dir / ".tmp"
    tmp_dir.mkdir(parents=True)

    # Matching regular stale ZIPs + unrelated files + symlink + subdir + FIFO
    stale_1 = tmp_dir / "kraut_control_export_one.zip"
    stale_2 = tmp_dir / "kraut_control_export_two.zip"
    stale_1.write_bytes(b"zip1")
    stale_2.write_bytes(b"zip2")
    (tmp_dir / "other.zip").write_bytes(b"keep")
    (tmp_dir / "kraut_control_export_notzip.tmp").write_bytes(b"keep")
    (tmp_dir / "kraut_control_export_subdir.zip").mkdir()
    outside = tmp_path / "outside.zip"
    outside.write_bytes(b"precious")
    (tmp_dir / "kraut_control_export_link.zip").symlink_to(outside)
    fifo = tmp_dir / "kraut_control_export_pipe.zip"
    os.mkfifo(fifo)

    assert cleanup_stale_export_temp_files(export_dir) == 2
    assert not stale_1.exists()
    assert not stale_2.exists()
    assert outside.exists()
    assert (tmp_dir / "other.zip").exists()
    assert (tmp_dir / "kraut_control_export_subdir.zip").is_dir()
    assert fifo.exists()

    # Vanished file (FileNotFoundError) is not counted; OSError logs and continues
    vanished = tmp_dir / "kraut_control_export_vanished.zip"
    locked = tmp_dir / "kraut_control_export_locked.zip"
    vanished.write_bytes(b"v")
    locked.write_bytes(b"l")
    with patch.object(Path, "unlink", side_effect=[FileNotFoundError("gone"), OSError("busy")]):
        assert cleanup_stale_export_temp_files(export_dir) == 0
    vanished.unlink(missing_ok=True)
    locked.unlink(missing_ok=True)

    # Missing .tmp, symlinked .tmp, regular-file .tmp, and iterdir OSError all return 0 safely
    assert cleanup_stale_export_temp_files(tmp_path / "missing") == 0

    sym_export = tmp_path / "sym_export"
    sym_export.mkdir()
    target_dir = tmp_path / "real_target"
    target_dir.mkdir()
    target_zip = target_dir / "kraut_control_export_do_not_delete.zip"
    target_zip.write_bytes(b"keep")
    (sym_export / ".tmp").symlink_to(target_dir)
    assert cleanup_stale_export_temp_files(sym_export) == 0
    assert target_zip.exists()

    file_export = tmp_path / "file_export"
    file_export.mkdir()
    (file_export / ".tmp").write_bytes(b"not-a-dir")
    assert cleanup_stale_export_temp_files(file_export) == 0

    with patch.object(Path, "iterdir", side_effect=OSError("perm denied")):
        assert cleanup_stale_export_temp_files(export_dir) == 0

    # async_cleanup_stale_export_temp_files offloads to executor
    stale_async = tmp_dir / "kraut_control_export_async.zip"
    stale_async.write_bytes(b"async")
    real_exec = hass.async_add_executor_job
    exec_targets: list[object] = []

    async def _spy_exec[T](target: Callable[..., T], *args: object) -> T:
        exec_targets.append(target)
        return await real_exec(target, *args)

    with patch.object(hass, "async_add_executor_job", side_effect=_spy_exec):
        removed = await async_cleanup_stale_export_temp_files(hass)
    assert removed == 1
    assert cleanup_stale_export_temp_files in exec_targets


def test_media_archive_plan_arcnames_collisions_and_timelapses() -> None:
    """Cover single/multi-run, multi-cam, uploads, journal refs, collisions, and timelapses."""
    # All 4 (multi_run, multi_cam_run) combinations + whitespace camera_id -> primary
    assert (
        _snapshot_zip_arcname(
            rel=" snapshots/t/r/a.jpg ",
            raw_cam="   ",
            run_slug="run_1",
            multi_run=False,
            multi_cam_run=False,
        )
        == "photos/a.jpg"
    )
    assert (
        _snapshot_zip_arcname(
            rel="snapshots/t/r/a.jpg",
            raw_cam="camera.top",
            run_slug="run_1",
            multi_run=False,
            multi_cam_run=True,
        )
        == "photos/camera_top/a.jpg"
    )
    assert (
        _snapshot_zip_arcname(
            rel="snapshots/t/r/a.jpg",
            raw_cam=None,
            run_slug="run_1",
            multi_run=True,
            multi_cam_run=False,
        )
        == "photos/run_1/a.jpg"
    )
    assert (
        _snapshot_zip_arcname(
            rel="snapshots/t/r/a.jpg",
            raw_cam="camera.side",
            run_slug="run_1",
            multi_run=True,
            multi_cam_run=True,
        )
        == "photos/run_1/camera_side/a.jpg"
    )

    # _unique_arcname handles root and nested multi-step collisions
    used = {"timelapse.gif", "timelapse_2.gif", "photos/a.jpg", "photos/a_2.jpg"}
    assert _unique_arcname("timelapse.gif", used) == "timelapse_3.gif"
    assert _unique_arcname("photos/a.jpg", used) == "photos/a_3.jpg"
    assert _unique_arcname("photos/fresh.jpg", used) == "photos/fresh.jpg"

    # Single-run plan with journal-only ref, upload, <2 cam frames, and secondary cam with None id
    configured = (
        ConfiguredCamera(entity_id="camera.top", label="Top", slug="camera_top", is_primary=True),
        ConfiguredCamera(
            entity_id="camera.side", label="Side", slug="camera_side", is_primary=False
        ),
    )
    single_run_data: list[dict[str, object]] = [
        {
            "run_id": "🌿🌱",
            "snapshots": [
                {"file_path": "snapshots/t/run/top1.jpg", "camera_id": "camera.top"},
                {"file_path": "snapshots/t/run/top2.jpg", "camera_id": "camera.top"},
                {"file_path": "snapshots/t/run/side1.jpg", "camera_id": "camera.side"},
                {
                    "file_path": "snapshots/t/run/up.jpg",
                    "camera_id": None,
                    "source": "upload",
                },
                {"file_path": "   ", "camera_id": "camera.top"},
            ],
            "journal": [
                "non-mapping",
                {
                    "snapshot_paths": [
                        "snapshots/t/run/top1.jpg",  # duplicate of snapshot
                        "snapshots/t/run/journal_only.jpg",
                        "../disallowed.jpg",
                    ]
                },
            ],
            "timelapse_paths": {
                123: "ignored_non_str_key.gif",
                "camera.top": "../corrupt_persisted.gif",
            },
        }
    ]
    allowed_single = {
        "snapshots/t/run/top1.jpg",
        "snapshots/t/run/top2.jpg",
        "snapshots/t/run/side1.jpg",
        "snapshots/t/run/up.jpg",
        "snapshots/t/run/journal_only.jpg",
        "snapshots/tent/run/timelapse.gif",
    }
    plan_single = _build_media_archive_plan(
        growbox_name="Tent",
        runs=single_run_data,
        allowed_paths=allowed_single,
        include_timelapse=True,
        configured_cameras=configured,
    )
    assert dict(plan_single) == {
        "snapshots/t/run/top1.jpg": "photos/camera_top/top1.jpg",
        "snapshots/t/run/top2.jpg": "photos/camera_top/top2.jpg",
        "snapshots/t/run/side1.jpg": "photos/camera_side/side1.jpg",
        "snapshots/t/run/up.jpg": "photos/up.jpg",
        "snapshots/t/run/journal_only.jpg": "photos/journal_only.jpg",
        "snapshots/tent/run/timelapse.gif": "timelapse.gif",
    }

    # Multi-run plan with persisted archived timelapse, secondary camera timelapse, and disabled tl
    multi_runs: list[dict[str, object]] = [
        {
            "run_id": "run-001",
            "snapshots": [
                {"file_path": "snapshots/t/r1/a1.jpg", "camera_id": "camera.top"},
                {"file_path": "snapshots/t/r1/a2.jpg", "camera_id": "camera.top"},
                {"file_path": "snapshots/t/r1/b1.jpg", "camera_id": "camera.side"},
                {"file_path": "snapshots/t/r1/b2.jpg", "camera_id": "camera.side"},
            ],
            "journal": [{"snapshot_paths": ["snapshots/t/r1/j1.jpg"]}],
            "timelapse_paths": {
                "camera.top": "snapshots/legacy/r1/timelapse.gif",
            },
        },
        {
            "run_id": "run-002",
            "snapshots": [
                {"file_path": "snapshots/t/r2/c1.jpg", "camera_id": "camera.top"},
                {"file_path": "snapshots/t/r2/c2.jpg", "camera_id": "camera.top"},
                {"file_path": "snapshots/t/r2/n1.jpg", "camera_id": None},
                {"file_path": "snapshots/t/r2/n2.jpg", "camera_id": None},
            ],
            "journal": [],
        },
    ]
    allowed_multi = {
        "snapshots/t/r1/a1.jpg",
        "snapshots/t/r1/a2.jpg",
        "snapshots/t/r1/b1.jpg",
        "snapshots/t/r1/b2.jpg",
        "snapshots/t/r1/j1.jpg",
        "snapshots/legacy/r1/timelapse.gif",
        "snapshots/tent/run_001/timelapse_camera_side.gif",
        "snapshots/t/r2/c1.jpg",
        "snapshots/t/r2/c2.jpg",
        "snapshots/t/r2/n1.jpg",
        "snapshots/t/r2/n2.jpg",
        "snapshots/tent/run_002/timelapse.gif",
    }
    plan_multi = dict(
        _build_media_archive_plan(
            growbox_name="Tent",
            runs=multi_runs,
            allowed_paths=allowed_multi,
            include_timelapse=True,
            configured_cameras=(),
        )
    )
    assert plan_multi["snapshots/t/r1/j1.jpg"] == "photos/run_001/j1.jpg"
    assert plan_multi["snapshots/legacy/r1/timelapse.gif"] == "run_001/timelapse.gif"
    assert (
        plan_multi["snapshots/tent/run_001/timelapse_camera_side.gif"]
        == "run_001/timelapse_camera_side.gif"
    )
    assert plan_multi["snapshots/tent/run_002/timelapse.gif"] == "run_002/timelapse.gif"

    # include_timelapse=False excludes all timelapses
    plan_no_tl = dict(
        _build_media_archive_plan(
            growbox_name="Tent",
            runs=multi_runs,
            allowed_paths=allowed_multi,
            include_timelapse=False,
            configured_cameras=configured,
        )
    )
    assert all(not arc.endswith(".gif") for arc in plan_no_tl.values())


def test_write_export_zip_security_containment_toctou_fifo_nan_and_cleanup(
    tmp_path: Path,
) -> None:
    """Enforce symlink root/dir/leaf blocking, FIFO/dir rejection, zip-slip, allow_nan, and fd IO."""
    # _validate_zip_arcname blocks traversal, absolute, control chars, dot segments, reserved names
    assert _validate_zip_arcname("photos/day001.jpg") == "photos/day001.jpg"
    for bad_arc in (
        "",
        "/etc/passwd",
        "../escape.jpg",
        "photos/../escape.jpg",
        "photos/./a.jpg",
        "photos//a.jpg",
        "photos/a.jpg/",
        "photos\\a.jpg",
        "C:/evil.jpg",
        "photos/a\x00.jpg",
        "photos/a\n.jpg",
        "photos/a\x7f.jpg",
        "photos/.hidden.jpg",
        "photos/dot./a.jpg",
        "photos/ padded.jpg",
        "report.md",
        "REPORT.MD",
        "report.json",
        "climate.csv",
        "run_001/climate.csv",
    ):
        assert _validate_zip_arcname(bad_arc) is None, f"Expected None for {bad_arc!r}"

    # _zip_date_time clamps pre-1980, post-2107, and invalid/overflowing timestamps
    assert _zip_date_time(_NOW.timestamp(), UTC) == (2026, 7, 15, 12, 0, 0)
    assert _zip_date_time(0.0, UTC) == (1980, 1, 1, 0, 0, 0)
    assert _zip_date_time(datetime(2120, 5, 1, tzinfo=UTC).timestamp(), UTC) == (
        2107,
        12,
        31,
        23,
        59,
        59,
    )
    assert _zip_date_time(1e20, UTC) == (1980, 1, 1, 0, 0, 0)

    export_dir = tmp_path / EXPORT_DIR_NAME
    ok_rel = f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/ok.jpg"
    tl_rel = f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/timelapse.gif"
    ok_bytes = make_jpeg_bytes()
    gif_bytes = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;"
    ok_file = _write_file(export_dir, ok_rel, ok_bytes)
    _write_file(export_dir, tl_rel, gif_bytes)

    # Plant attacks: leaf symlinks, intermediate dir symlinks (escaping & cross-tent), dir, FIFO
    outside = tmp_path / "secret.jpg"
    outside.write_bytes(b"SECRET")
    sibling_rel = f"{SNAPSHOTS_SUBDIR_NAME}/tent_b/run_001/private.jpg"
    _write_file(export_dir, sibling_rel, b"PRIVATE")

    leaf_out = export_dir / SNAPSHOTS_SUBDIR_NAME / "tent_a" / "run_001" / "sym_out.jpg"
    leaf_out.symlink_to(outside)
    leaf_in = export_dir / SNAPSHOTS_SUBDIR_NAME / "tent_a" / "run_001" / "sym_in.jpg"
    leaf_in.symlink_to(ok_file)
    (export_dir / SNAPSHOTS_SUBDIR_NAME / "escape_dir").symlink_to(tmp_path)
    (export_dir / SNAPSHOTS_SUBDIR_NAME / "cross_tent").symlink_to(
        export_dir / SNAPSHOTS_SUBDIR_NAME / "tent_b"
    )
    (export_dir / SNAPSHOTS_SUBDIR_NAME / "tent_a" / "run_001" / "fake_dir.jpg").mkdir()
    fifo_path = export_dir / SNAPSHOTS_SUBDIR_NAME / "tent_a" / "run_001" / "pipe.jpg"
    os.mkfifo(fifo_path)

    run_1 = _minimal_run(
        run_id="🌿🌱",
        with_hourly_stats=True,
        timelapse_paths={
            "camera.top": f"  {tl_rel}  ",
            "camera.missing": f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/missing.gif",
            "camera.bad": "../evil.gif",
        },
    )
    run_2 = _minimal_run(run_id="!!!", with_hourly_stats=True)
    run_3 = _minimal_run(run_id="run-no-stats", with_hourly_stats=False)
    payload = _minimal_payload(growbox_name="Tent A", runs=[run_1, run_2, run_3])

    # Confirm ZipFile.write is NEVER called (media streams directly from verified fd!)
    with patch.object(zipfile.ZipFile, "write", side_effect=AssertionError("must not reopen path")):
        zip_path, zip_size = _write_export_zip_to_tempfile(
            export_dir=export_dir,
            growbox_name="Tent A",
            payload=payload,
            file_entries=[
                (ok_rel, "photos/ok.jpg"),
                (ok_rel, "photos/dup_rel.jpg"),
                (tl_rel, "photos/ok.jpg"),  # duplicate arcname rejected
                (tl_rel, "timelapse.gif"),
                ("../outside.jpg", "photos/bad_rel.jpg"),
                (ok_rel, "../zip_slip.jpg"),
                (ok_rel, "report.md"),
                (f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/sym_out.jpg", "photos/sym_out.jpg"),
                (f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/sym_in.jpg", "photos/sym_in.jpg"),
                (f"{SNAPSHOTS_SUBDIR_NAME}/escape_dir/secret.jpg", "photos/escape.jpg"),
                (
                    f"{SNAPSHOTS_SUBDIR_NAME}/cross_tent/run_001/private.jpg",
                    "photos/cross_tent.jpg",
                ),
                (f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/fake_dir.jpg", "photos/fake_dir.jpg"),
                (f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/pipe.jpg", "photos/pipe.jpg"),
                (f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/missing.jpg", "photos/missing.jpg"),
            ],
            local_tz=UTC,
        )
    try:
        assert zip_size > 0
        with zipfile.ZipFile(zip_path) as zf:
            names = set(zf.namelist())
            assert names == {
                "photos/ok.jpg",
                "timelapse.gif",
                "report.md",
                "report.json",
                "run/climate.csv",
                "run_2/climate.csv",
            }
            assert zf.getinfo("photos/ok.jpg").compress_type == zipfile.ZIP_STORED
            assert zf.getinfo("report.json").compress_type == zipfile.ZIP_DEFLATED
            assert zf.read("photos/ok.jpg") == ok_bytes
            assert zf.read("timelapse.gif") == gif_bytes
            md_body = zf.read("report.md").decode("utf-8")
            assert "timelapse.gif" in md_body
            assert "missing.gif" not in md_body
            parsed_json = json.loads(zf.read("report.json").decode("utf-8"))
            assert parsed_json["schema_version"] == 1
    finally:
        zip_path.unlink(missing_ok=True)

    # Symlinked snapshots/ root itself is rejected cleanly
    sym_root_export = tmp_path / "sym_root_export"
    sym_root_export.mkdir()
    (sym_root_export / SNAPSHOTS_SUBDIR_NAME).symlink_to(tmp_path)
    zip_sym_root, _ = _write_export_zip_to_tempfile(
        export_dir=sym_root_export,
        growbox_name="Sym Root",
        payload=_minimal_payload(runs=[_minimal_run()]),
        file_entries=[(f"{SNAPSHOTS_SUBDIR_NAME}/secret.jpg", "photos/secret.jpg")],
    )
    try:
        with zipfile.ZipFile(zip_sym_root) as zf:
            assert "photos/secret.jpg" not in zf.namelist()
    finally:
        zip_sym_root.unlink(missing_ok=True)

    # Legitimate symlinked export_dir mount point still serves valid non-symlink children
    mount_link = tmp_path / "export_mount_link"
    mount_link.symlink_to(export_dir)
    zip_mount, _ = _write_export_zip_to_tempfile(
        export_dir=mount_link,
        growbox_name="Tent A",
        payload=_minimal_payload(runs=[_minimal_run(with_hourly_stats=True)]),
        file_entries=[(ok_rel, "photos/ok.jpg")],
    )
    try:
        with zipfile.ZipFile(zip_mount) as zf:
            assert {"photos/ok.jpg", "climate.csv", "report.md", "report.json"} == set(
                zf.namelist()
            )
    finally:
        zip_mount.unlink(missing_ok=True)

    # Symlinked .tmp staging directory is refused before creating any temp file
    sym_tmp_export = tmp_path / "sym_tmp_export"
    sym_tmp_export.mkdir()
    outside_tmp = tmp_path / "outside_tmp"
    outside_tmp.mkdir()
    (sym_tmp_export / ".tmp").symlink_to(outside_tmp)
    with pytest.raises(ValueError, match="symlink directory"):
        _write_export_zip_to_tempfile(
            export_dir=sym_tmp_export,
            growbox_name="Sym Tmp",
            payload=_minimal_payload(),
            file_entries=[],
        )
    assert list(outside_tmp.iterdir()) == []

    # allow_nan=False rejects NaN/Inf in payload and removes staged temp ZIP
    tmp_dir = export_dir / ".tmp"
    nan_payload: dict[str, object] = {
        **_minimal_payload(),
        "runs": [{**_minimal_run(), "total_energy_kwh": float("nan")}],
    }
    with pytest.raises(ValueError, match="Out of range float"):
        _write_export_zip_to_tempfile(
            export_dir=export_dir,
            growbox_name="Tent A",
            payload=nan_payload,
            file_entries=[],
        )
    assert list(tmp_dir.glob("kraut_control_export_*.zip")) == []

    # BaseException (e.g. KeyboardInterrupt) cleans up staged temp ZIP
    with (
        patch.object(zipfile.ZipFile, "writestr", side_effect=KeyboardInterrupt("abort")),
        pytest.raises(KeyboardInterrupt),
    ):
        _write_export_zip_to_tempfile(
            export_dir=export_dir,
            growbox_name="Tent A",
            payload=_minimal_payload(),
            file_entries=[],
        )
    assert list(tmp_dir.glob("kraut_control_export_*.zip")) == []

    # Defense-in-depth TOCTOU checks in _open_verified_snapshot_fd & _pack_single_media_file
    base_dir = export_dir.resolve()
    snapshots_root = base_dir / SNAPSHOTS_SUBDIR_NAME
    st_ok = ok_file.stat()

    # 1) Escaped symlink caught by is_relative_to(snapshots_root) even if pre-check bypassed
    with patch.object(ez_archive, "_has_symlink_component", return_value=False):
        assert (
            _open_verified_snapshot_fd(
                base_dir, snapshots_root, f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/sym_out.jpg"
            )
            is None
        )

    # 2) Intra-snapshots leaf symlink swap caught by O_NOFOLLOW during os.open
    with (
        patch.object(ez_archive, "_has_symlink_component", return_value=False),
        patch.object(Path, "resolve", return_value=leaf_in),
    ):
        assert (
            _open_verified_snapshot_fd(
                base_dir, snapshots_root, f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/sym_in.jpg"
            )
            is None
        )

    # 3) Inode swap between Path.stat and os.fstat closes fd cleanly and returns None
    swapped_stat = SimpleNamespace(
        st_mode=st_ok.st_mode,
        st_dev=st_ok.st_dev,
        st_ino=st_ok.st_ino + 1,
        st_mtime=st_ok.st_mtime,
        st_size=st_ok.st_size,
    )
    closed_fds: list[int] = []
    real_close = os.close

    def _track_close(fd: int) -> None:
        closed_fds.append(fd)
        real_close(fd)

    with (
        patch.object(os, "fstat", return_value=swapped_stat),
        patch.object(os, "close", side_effect=_track_close),
    ):
        assert _open_verified_snapshot_fd(base_dir, snapshots_root, ok_rel) is None
    assert len(closed_fds) == 1

    # 4) os.fstat OSError closes fd cleanly and returns None
    closed_fds.clear()
    with (
        patch.object(os, "fstat", side_effect=OSError("fstat fail")),
        patch.object(os, "close", side_effect=_track_close),
    ):
        assert _open_verified_snapshot_fd(base_dir, snapshots_root, ok_rel) is None
    assert len(closed_fds) == 1

    # 5) os.fdopen failure closes fd, unlinks staged temp ZIP, and propagates error
    closed_fds.clear()
    with (
        patch.object(os, "fdopen", side_effect=OSError("fdopen fail")),
        patch.object(os, "close", side_effect=_track_close),
        pytest.raises(OSError, match="fdopen fail"),
    ):
        _write_export_zip_to_tempfile(
            export_dir=export_dir,
            growbox_name="Tent A",
            payload=_minimal_payload(),
            file_entries=[(ok_rel, "photos/ok.jpg")],
        )
    assert len(closed_fds) == 1
    assert list(tmp_dir.glob("kraut_control_export_*.zip")) == []


def test_safe_unlink_and_close_and_unlink_resilience(tmp_path: Path) -> None:
    """Suppress transient close/unlink OSErrors while still unlinking temp files."""
    p = tmp_path / "temp.zip"
    p.write_bytes(b"abc")

    class _FailingCloseHandle:
        def close(self) -> None:
            raise OSError("close error")

    # fh.close() raising OSError still unlinks the file in finally
    _close_and_unlink(_FailingCloseHandle(), p)  # type: ignore[arg-type]
    assert not p.exists()

    # _safe_unlink suppresses OSError cleanly
    p2 = tmp_path / "locked.zip"
    p2.write_bytes(b"abc")
    with patch.object(Path, "unlink", side_effect=OSError("locked")):
        _safe_unlink(p2)
    assert p2.exists()
    p2.unlink()


async def test_export_zip_view_http_errors_security_headers_and_streaming(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify auth flag, 400/404 headers, multi-chunk streaming, and coordinator notification."""
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    # Build >256 KB media payload so streaming iterates across multiple chunks.
    big_rel = f"{SNAPSHOTS_SUBDIR_NAME}/export_tent/run_001/big.jpg"
    big_bytes = make_jpeg_bytes() + (b"\x00" * (_STREAM_CHUNK_BYTES + 1024))
    _write_file(export_dir, big_rel, big_bytes)

    state = StoredGrowboxState(
        current_run_journal=[_make_journal_entry("j1", big_rel, camera_id="camera.top")]
    )
    entry, coord = _attach_loaded_entry(
        hass,
        entry_id="entry_ok",
        name="Export Tent",
        options={
            CONF_CAMERA_TIMELAPSE_GIF: True,
            CONF_TENT_CAMERAS: [{"entity_id": "camera.top"}],
        },
        state=state,
    )
    entry_unloaded, _ = _attach_loaded_entry(
        hass,
        entry_id="entry_unloaded",
        entry_state=ConfigEntryState.NOT_LOADED,
    )
    entry_disabled, _ = _attach_loaded_entry(
        hass,
        entry_id="entry_disabled",
        disabled_by=ConfigEntryDisabler.USER,
    )

    view = KrautControlExportZipView()
    assert view.requires_auth is True
    assert view.name == "api:kraut_control:export_zip"
    assert view.url == f"{API_EXPORT_ZIP_BASE_URL}/{{entry_id}}/{{run_selection}}"

    # 1) Uniform security headers on all 404 & 400 responses
    for eid, sel, query, expected_status in (
        ("no_such_entry", "current", {}, 404),
        (entry_unloaded.entry_id, "current", {}, 404),
        (entry_disabled.entry_id, "current", {}, 404),
        (entry.entry_id, "../escape", {}, 400),
        (entry.entry_id, ".", {}, 400),
        (entry.entry_id, "bad\x00sel", {}, 400),
        (entry.entry_id, "current", {"resolution": "minute"}, 400),
        (entry.entry_id, "archived_999", {}, 404),
    ):
        resp_err = await view.get(
            _as_request(_StubRequest({KEY_HASS: hass}, query=query)),
            eid,
            sel,
        )
        assert resp_err.status == expected_status
        assert resp_err.headers["Cache-Control"] == "no-store"
        assert resp_err.headers["X-Content-Type-Options"] == "nosniff"

    # 2) Happy path multi-chunk streaming with rebuilt_any=True notifies coordinator & removes temp
    payload = _minimal_payload(
        entry_id=entry.entry_id,
        growbox_name="Export Tent",
        runs=[
            _minimal_run(
                display_name="Summer Grow",
                with_hourly_stats=True,
                snapshots=[{"file_path": big_rel, "camera_id": "camera.top"}],
            )
        ],
    )
    real_exec = hass.async_add_executor_job
    exec_calls: list[object] = []

    async def _spy_exec[T](target: Callable[..., T], *args: object) -> T:
        exec_calls.append(getattr(target, "func", target))
        return await real_exec(target, *args)

    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=True)),
        patch.object(dt_util, "utcnow", return_value=_NOW),
        patch.object(web, "StreamResponse", _RecordingStreamResponse),
        patch.object(hass, "async_add_executor_job", side_effect=_spy_exec),
    ):
        resp = await view.get(
            _as_request(_StubRequest({KEY_HASS: hass}, query={"resolution": "day"})),
            entry.entry_id,
            "current",
        )

    assert isinstance(resp, _RecordingStreamResponse)
    assert resp.status == 200
    assert resp.eof_called is True
    assert len(resp.written_chunks) >= 2
    assert resp.headers["Content-Type"] == "application/zip"
    assert (
        resp.headers["Content-Disposition"]
        == 'attachment; filename="kraut-control-export_tent-summer_grow-2026-07-15.zip"'
    )
    assert resp.headers["Cache-Control"] == "no-store"
    assert resp.headers["X-Content-Type-Options"] == "nosniff"
    raw_zip = b"".join(resp.written_chunks)
    assert resp.headers["Content-Length"] == str(len(raw_zip))
    with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
        assert {"photos/big.jpg", "report.md", "report.json", "climate.csv"} == set(zf.namelist())
        assert zf.read("photos/big.jpg") == big_bytes
    assert coord.notified_count == 1
    assert _write_export_zip_to_tempfile in exec_calls
    assert _close_and_unlink in exec_calls
    assert list((export_dir / ".tmp").glob("kraut_control_export_*.zip")) == []

    # 3) rebuilt_any=False does not re-notify coordinator
    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=False)),
        patch.object(web, "StreamResponse", _RecordingStreamResponse),
    ):
        resp2 = await view.get(
            _as_request(_StubRequest({KEY_HASS: hass})),
            entry.entry_id,
            "current",
        )
    assert resp2.status == 200
    assert coord.notified_count == 1


async def test_export_zip_view_timelapse_errors_and_unload_races(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify timelapse failure fallback, cancellation release, and all unload-race guards."""
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    entry, coord = _attach_loaded_entry(
        hass,
        entry_id="entry_race",
        name="Race Tent",
        options={CONF_CAMERA_TIMELAPSE_GIF: True},
    )
    raw_entry = hass.config_entries.async_get_entry(entry.entry_id)
    assert raw_entry is not None
    payload = _minimal_payload(entry_id=entry.entry_id, growbox_name="Race Tent")
    view = KrautControlExportZipView()
    req = _as_request(_StubRequest({KEY_HASS: hass}))

    # 1) Unexpected exception in async_attach_export_timelapses logs warning and still streams ZIP
    with (
        caplog.at_level(logging.WARNING),
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(
            ezv,
            "async_attach_export_timelapses",
            new=AsyncMock(side_effect=RuntimeError("gif boom")),
        ),
        patch.object(web, "StreamResponse", _RecordingStreamResponse),
    ):
        resp_ok = await view.get(req, entry.entry_id, "current")
    assert resp_ok.status == 200
    assert "Export ZIP timelapse refresh failed" in caplog.text
    assert coord.notified_count == 0

    # 2) CancelledError in async_attach_export_timelapses propagates and releases semaphore
    sem = media_build_semaphore(hass)
    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(
            ezv,
            "async_attach_export_timelapses",
            new=AsyncMock(side_effect=asyncio.CancelledError),
        ),
        pytest.raises(asyncio.CancelledError),
    ):
        await view.get(req, entry.entry_id, "current")
    assert sem.locked() is False

    # 3) Entry unloaded while waiting on semaphore skips timelapse & ZIP build and returns 404
    await sem.acquire()
    await sem.acquire()
    tl_mock = AsyncMock(return_value=True)
    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=tl_mock),
    ):
        task_wait = asyncio.create_task(view.get(req, entry.entry_id, "current"))
        await asyncio.sleep(0)
        object.__setattr__(raw_entry, "state", ConfigEntryState.UNLOAD_IN_PROGRESS)
        sem.release()
        sem.release()
        resp_unloaded_sem = await task_wait
    assert resp_unloaded_sem.status == 404
    assert resp_unloaded_sem.headers["Cache-Control"] == "no-store"
    assert tl_mock.await_count == 0
    object.__setattr__(raw_entry, "state", ConfigEntryState.LOADED)

    # 4) Entry unloaded DURING async_attach_export_timelapses skips ZIP build and returns 404
    async def _unload_during_tl(*_args: object, **_kwargs: object) -> bool:
        object.__setattr__(raw_entry, "state", ConfigEntryState.NOT_LOADED)
        object.__setattr__(raw_entry, "runtime_data", None)
        return True

    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", side_effect=_unload_during_tl),
    ):
        resp_unloaded_tl = await view.get(req, entry.entry_id, "current")
    assert resp_unloaded_tl.status == 404
    assert resp_unloaded_tl.headers["X-Content-Type-Options"] == "nosniff"
    object.__setattr__(raw_entry, "state", ConfigEntryState.LOADED)
    object.__setattr__(raw_entry, "runtime_data", _make_runtime_data(coord))

    # 5) Entry unloaded DURING ZIP build unlinks staged temp ZIP and returns 404 cleanly
    real_write = _write_export_zip_to_tempfile

    def _unload_during_zip(**kwargs: object) -> tuple[Path, int]:
        result = real_write(**kwargs)  # type: ignore[arg-type]
        object.__setattr__(raw_entry, "state", ConfigEntryState.NOT_LOADED)
        object.__setattr__(raw_entry, "runtime_data", None)
        return result

    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=True)),
        patch.object(ezv, "_write_export_zip_to_tempfile", side_effect=_unload_during_zip),
    ):
        resp_unloaded_zip = await view.get(req, entry.entry_id, "current")
    assert resp_unloaded_zip.status == 404
    assert coord.notified_count == 0
    assert list((export_dir / ".tmp").glob("kraut_control_export_*.zip")) == []
    object.__setattr__(raw_entry, "state", ConfigEntryState.LOADED)
    object.__setattr__(raw_entry, "runtime_data", _make_runtime_data(coord))

    # 6) Error before streaming handoff (e.g. coordinator notify fails) still unlinks temp ZIP
    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=True)),
        patch.object(
            coord, "async_notify_journal_updated", side_effect=RuntimeError("notify fail")
        ),
        pytest.raises(RuntimeError, match="notify fail"),
    ):
        await view.get(req, entry.entry_id, "current")
    assert list((export_dir / ".tmp").glob("kraut_control_export_*.zip")) == []


async def test_export_zip_view_orphan_and_deferred_cleanup_callbacks(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Exercise orphan ZIP, open-handle recovery, and deferred open/read cleanup callbacks."""
    hass.config.config_dir = str(tmp_path)
    tmp_dir = Path(hass.config.path(EXPORT_DIR_NAME)) / ".tmp"
    tmp_dir.mkdir(parents=True)

    # 1) Orphan ZIP cleanup callback handles result, exception, and cancelled futures
    orphan_path = tmp_dir / "kraut_control_export_orphan_cb.zip"
    orphan_path.write_bytes(b"orphan")
    fut_ok: asyncio.Future[tuple[Path, int]] = hass.loop.create_future()
    _schedule_orphan_zip_cleanup(hass, fut_ok)
    fut_ok.set_result((orphan_path, 6))
    await asyncio.sleep(0)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert not orphan_path.exists()

    fut_err: asyncio.Future[tuple[Path, int]] = hass.loop.create_future()
    _schedule_orphan_zip_cleanup(hass, fut_err)
    fut_err.set_exception(OSError("build failed"))
    await asyncio.sleep(0)

    fut_cancel: asyncio.Future[tuple[Path, int]] = hass.loop.create_future()
    _schedule_orphan_zip_cleanup(hass, fut_cancel)
    fut_cancel.cancel()
    await asyncio.sleep(0)

    # 2) _recover_open_handle_or_defer_cleanup covers done+result, done+error, done+cancelled
    done_ok_fh = io.BytesIO(b"zip")
    fut_done_ok: asyncio.Future[BinaryIO] = hass.loop.create_future()
    fut_done_ok.set_result(done_ok_fh)
    rec_fh, rec_deferred = _recover_open_handle_or_defer_cleanup(hass, fut_done_ok, tmp_dir / "a")
    assert rec_fh is done_ok_fh
    assert rec_deferred is False
    done_ok_fh.close()

    fut_done_err: asyncio.Future[BinaryIO] = hass.loop.create_future()
    fut_done_err.set_exception(OSError("open failed"))
    assert _recover_open_handle_or_defer_cleanup(hass, fut_done_err, tmp_dir / "b") == (
        None,
        False,
    )

    fut_done_cancel: asyncio.Future[BinaryIO] = hass.loop.create_future()
    fut_done_cancel.cancel()
    assert _recover_open_handle_or_defer_cleanup(hass, fut_done_cancel, tmp_dir / "c") == (
        None,
        False,
    )

    # 3) Deferred open cleanup closes newly opened handle and unlinks temp file on all outcomes
    open_p1 = tmp_dir / "kraut_control_export_open1.zip"
    open_p1.write_bytes(b"1")
    open_fh1 = open_p1.open("rb")
    fut_open1: asyncio.Future[BinaryIO] = hass.loop.create_future()
    _schedule_orphan_open_cleanup(hass, fut_open1, open_p1)
    fut_open1.set_result(open_fh1)
    await asyncio.sleep(0)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert open_fh1.closed
    assert not open_p1.exists()

    open_p2 = tmp_dir / "kraut_control_export_open2.zip"
    open_p2.write_bytes(b"2")
    fut_open2: asyncio.Future[BinaryIO] = hass.loop.create_future()
    _schedule_orphan_open_cleanup(hass, fut_open2, open_p2)
    fut_open2.set_exception(OSError("open fail"))
    await asyncio.sleep(0)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert not open_p2.exists()

    open_p3 = tmp_dir / "kraut_control_export_open3.zip"
    open_p3.write_bytes(b"3")
    fut_open3: asyncio.Future[BinaryIO] = hass.loop.create_future()
    _schedule_orphan_open_cleanup(hass, fut_open3, open_p3)
    fut_open3.cancel()
    await asyncio.sleep(0)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert not open_p3.exists()

    # 4) Deferred read cleanup closes handle & unlinks after read completes/fails/cancels
    for outcome in ("ok", "err", "cancel"):
        rp = tmp_dir / f"kraut_control_export_read_{outcome}.zip"
        rp.write_bytes(b"r")
        rfh = rp.open("rb")
        rfut: asyncio.Future[bytes] = hass.loop.create_future()
        _schedule_deferred_close_cleanup(hass, rfut, rfh, rp)
        if outcome == "ok":
            rfut.set_result(b"chunk")
        elif outcome == "err":
            rfut.set_exception(OSError("read error"))
        else:
            rfut.cancel()
        await asyncio.sleep(0)
        await hass.async_block_till_done(wait_background_tasks=True)
        assert rfh.closed
        assert not rp.exists()


async def test_export_zip_view_build_cancellation_and_disconnect(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Clean up staged temp ZIPs on executor build failure, build cancel, or client disconnect."""
    hass.config.config_dir = str(tmp_path)
    tmp_dir = Path(hass.config.path(EXPORT_DIR_NAME)) / ".tmp"
    tmp_dir.mkdir(parents=True)
    entry, _coord = _attach_loaded_entry(
        hass,
        entry_id="entry_cancel_build",
        name="Cancel Tent",
        options={CONF_CAMERA_TIMELAPSE_GIF: False},
    )
    payload = _minimal_payload(entry_id=entry.entry_id, growbox_name="Cancel Tent")
    view = KrautControlExportZipView()
    req = _as_request(_StubRequest({KEY_HASS: hass}))
    real_exec = hass.async_add_executor_job

    # 1) Build failure on real executor thread hits orphan cleanup hook and propagates
    def _failing_zip_build(**_kwargs: object) -> tuple[Path, int]:
        raise OSError("disk full")

    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=False)),
        patch.object(ezv, "_write_export_zip_to_tempfile", new=_failing_zip_build),
        pytest.raises(OSError, match="disk full"),
    ):
        await view.get(req, entry.entry_id, "current")

    # 2) Cancellation while ZIP build future is pending cleans up orphan ZIP once build finishes
    orphan_build_zip = tmp_dir / "kraut_control_export_cancel_build.zip"
    orphan_build_zip.write_bytes(b"PK\x05\x06" + b"\x00" * 18)
    build_started = asyncio.Event()
    pending_build: asyncio.Future[tuple[Path, int]] = hass.loop.create_future()

    def _intercept_build(fn: Callable[..., object], *args: object) -> asyncio.Future[object]:
        if getattr(fn, "func", fn) is _write_export_zip_to_tempfile:
            build_started.set()
            return pending_build  # type: ignore[return-value]
        return real_exec(fn, *args)

    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=False)),
        patch.object(hass, "async_add_executor_job", side_effect=_intercept_build),
    ):
        task_build_cancel = asyncio.create_task(view.get(req, entry.entry_id, "current"))
        await build_started.wait()
        await asyncio.sleep(0)
        task_build_cancel.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task_build_cancel
    pending_build.set_result((orphan_build_zip, orphan_build_zip.stat().st_size))
    await asyncio.sleep(0)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert not orphan_build_zip.exists()

    # 3) Client disconnect during response.write closes handle and unlinks temp ZIP immediately
    class _DisconnectingStreamResponse(_RecordingStreamResponse):
        async def write(self, data: bytes | bytearray | memoryview) -> None:
            del data
            raise asyncio.CancelledError

    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=False)),
        patch.object(web, "StreamResponse", _DisconnectingStreamResponse),
        pytest.raises(asyncio.CancelledError),
    ):
        await view.get(req, entry.entry_id, "current")
    assert list(tmp_dir.glob("kraut_control_export_*.zip")) == []


async def test_export_zip_view_stream_open_and_read_cancellation(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Defer handle close + temp unlink when cancelled mid-open or mid-read, or clean on error."""
    hass.config.config_dir = str(tmp_path)
    tmp_dir = Path(hass.config.path(EXPORT_DIR_NAME)) / ".tmp"
    tmp_dir.mkdir(parents=True)
    entry, _coord = _attach_loaded_entry(
        hass,
        entry_id="entry_cancel_io",
        name="Cancel Tent",
        options={CONF_CAMERA_TIMELAPSE_GIF: False},
    )
    payload = _minimal_payload(entry_id=entry.entry_id, growbox_name="Cancel Tent")
    view = KrautControlExportZipView()
    req = _as_request(_StubRequest({KEY_HASS: hass}))
    real_exec = hass.async_add_executor_job

    # 1) Cancellation while _open_binary_read future is pending defers cleanup cleanly
    open_started = asyncio.Event()
    pending_open: asyncio.Future[BinaryIO] = hass.loop.create_future()
    staged_path_holder: list[Path] = []

    def _intercept_open(fn: Callable[..., object], *args: object) -> asyncio.Future[object]:
        if fn is ezv._open_binary_read:
            assert isinstance(args[0], Path)
            staged_path_holder.append(args[0])
            open_started.set()
            return pending_open  # type: ignore[return-value]
        return real_exec(fn, *args)

    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=False)),
        patch.object(web, "StreamResponse", _RecordingStreamResponse),
        patch.object(hass, "async_add_executor_job", side_effect=_intercept_open),
    ):
        task_open_cancel = asyncio.create_task(view.get(req, entry.entry_id, "current"))
        await open_started.wait()
        await asyncio.sleep(0)
        task_open_cancel.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task_open_cancel
    assert len(staged_path_holder) == 1
    opened_late = staged_path_holder[0].open("rb")
    pending_open.set_result(opened_late)
    await asyncio.sleep(0)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert opened_late.closed
    assert not staged_path_holder[0].exists()

    # 3) Synchronous _open_binary_read failure unlinks temp ZIP immediately
    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=False)),
        patch.object(web, "StreamResponse", _RecordingStreamResponse),
        patch.object(ezv, "_open_binary_read", side_effect=OSError("cannot open")),
        pytest.raises(OSError, match="cannot open"),
    ):
        await view.get(req, entry.entry_id, "current")
    assert list(tmp_dir.glob("kraut_control_export_*.zip")) == []

    # 4) Cancellation while fh.read future is pending defers close+unlink until read finishes
    read_started = asyncio.Event()
    pending_read: asyncio.Future[bytes] = hass.loop.create_future()
    captured_fh: list[BinaryIO] = []

    def _intercept_read(fn: Callable[..., object], *args: object) -> asyncio.Future[object]:
        if getattr(fn, "__name__", None) == "read" and hasattr(fn, "__self__"):
            captured_fh.append(getattr(fn, "__self__"))
            read_started.set()
            return pending_read  # type: ignore[return-value]
        return real_exec(fn, *args)

    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=False)),
        patch.object(web, "StreamResponse", _RecordingStreamResponse),
        patch.object(hass, "async_add_executor_job", side_effect=_intercept_read),
    ):
        task_read_cancel = asyncio.create_task(view.get(req, entry.entry_id, "current"))
        await read_started.wait()
        await asyncio.sleep(0)
        task_read_cancel.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task_read_cancel
    assert len(captured_fh) == 1
    assert not captured_fh[0].closed
    pending_read.set_result(b"late-chunk")
    await asyncio.sleep(0)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert captured_fh[0].closed
    assert list(tmp_dir.glob("kraut_control_export_*.zip")) == []

    # 5) Synchronous fh.read failure closes handle and unlinks temp ZIP immediately
    class _FailingReadHandle:
        def __init__(self) -> None:
            self.closed = False

        def read(self, size: int = -1) -> bytes:
            del size
            raise OSError("disk read error")

        def close(self) -> None:
            self.closed = True

    failing_fh = _FailingReadHandle()
    with (
        patch.object(ezv, "async_build_growbox_export", new=AsyncMock(return_value=payload)),
        patch.object(ezv, "async_attach_export_timelapses", new=AsyncMock(return_value=False)),
        patch.object(web, "StreamResponse", _RecordingStreamResponse),
        patch.object(ezv, "_open_binary_read", return_value=failing_fh),
        pytest.raises(OSError, match="disk read error"),
    ):
        await view.get(req, entry.entry_id, "current")
    assert failing_fh.closed is True
    assert list(tmp_dir.glob("kraut_control_export_*.zip")) == []


def test_write_export_zip_filters_missing_photos_from_markdown_preserving_json(
    tmp_path: Path,
) -> None:
    """Missing snapshot files are dropped from ZIP report.md while report.json stays intact."""
    export_dir = tmp_path / EXPORT_DIR_NAME
    present_rel = f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/present.jpg"
    missing_rel = f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/missing.jpg"
    missing_tl = f"{SNAPSHOTS_SUBDIR_NAME}/tent_a/run_001/timelapse.gif"
    _write_file(export_dir, present_rel, make_jpeg_bytes())

    run_with_missing = _minimal_run(
        run_id="run-001",
        display_name="Restored Run",
        snapshots=[
            {
                "captured_at": _NOW.isoformat(),
                "file_path": f"  {present_rel}  ",
                "run_day": 5,
                "phase": "early_flower",
                "phase_day": 2,
                "camera_id": "camera.top",
                "note": "Present frame",
            },
            {
                "captured_at": _NOW.isoformat(),
                "file_path": missing_rel,
                "run_day": 6,
                "phase": "early_flower",
                "phase_day": 3,
                "camera_id": "camera.top",
                "note": "Missing frame",
            },
            {"captured_at": _NOW.isoformat(), "file_path": "../invalid.jpg"},
            {"captured_at": _NOW.isoformat(), "file_path": 123},
        ],
        timelapse_paths={"camera.top": missing_tl},
    )
    run_with_missing["journal"] = [
        {
            "entry_id": "j-keep",
            "timestamp_utc": _NOW.isoformat(),
            "run_day": 5,
            "phase": "early_flower",
            "phase_day": 2,
            "category": "trichome_check",
            "tags": ["trichome_check", "milestone"],
            "title": "Keep note even when photo vanished",
            "content": "Detailed multi-line observation body",
            "canopy_temp_c": None,
            "canopy_rh_pct": None,
            "leaf_vpd_kpa": None,
            "trichome_reading": {"clear_pct": 10, "cloudy_pct": 80, "amber_pct": 10},
            "ai_metadata": {
                "source": "ai",
                "ai_task_entity": "ai_task.grow",
                "language": "en",
                "turn_count": 2,
            },
            "snapshot_paths": [f" {present_rel} ", missing_rel, "../bad.jpg"],
        },
        {
            "entry_id": "j-only-missing",
            "timestamp_utc": _NOW.isoformat(),
            "run_day": 6,
            "phase": "early_flower",
            "phase_day": 3,
            "category": "note",
            "tags": ["note"],
            "content": "Entry whose only photo is missing",
            "canopy_temp_c": None,
            "canopy_rh_pct": None,
            "leaf_vpd_kpa": None,
            "snapshot_paths": [missing_rel],
        },
        {
            "entry_id": "j-no-snap-key",
            "timestamp_utc": _NOW.isoformat(),
            "run_day": 7,
            "phase": "early_flower",
            "phase_day": 4,
            "category": "note",
            "tags": ["note"],
            "content": "Plain text note without snapshot_paths key",
            "canopy_temp_c": None,
            "canopy_rh_pct": None,
            "leaf_vpd_kpa": None,
        },
    ]

    # Second minimal dict run omits snapshots and journal keys altogether.
    bare_run: dict[str, object] = {"run_id": "run-002", "display_name": "Bare Run"}
    payload: dict[str, object] = {
        **_minimal_payload(growbox_name="Tent A"),
        "runs": [run_with_missing, bare_run],
    }

    zip_path, _ = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="Tent A",
        payload=payload,
        file_entries=[
            (present_rel, "photos/run_001/present.jpg"),
            (missing_rel, "photos/run_001/missing.jpg"),
            (missing_tl, "run_001/timelapse.gif"),
        ],
        local_tz=UTC,
    )
    try:
        with zipfile.ZipFile(zip_path) as zf:
            assert "photos/run_001/present.jpg" in zf.namelist()
            assert "photos/run_001/missing.jpg" not in zf.namelist()
            assert "run_001/timelapse.gif" not in zf.namelist()

            md_text = zf.read("report.md").decode("utf-8")
            assert "./photos/run_001/present.jpg" in md_text
            assert "./snapshots/" not in md_text
            assert "missing.jpg" not in md_text
            assert "timelapse.gif" not in md_text
            assert "#### Grow Photos (1)" in md_text
            # All journal prose, body, tags, trichomes, and AI provenance survive intact.
            assert "Keep note even when photo vanished" in md_text
            assert "Detailed multi-line observation body" in md_text
            assert "[Trichomes: 10% clear / 80% cloudy / 10% amber]" in md_text
            assert "ai_task.grow" in md_text
            assert "Entry whose only photo is missing" in md_text
            assert "Plain text note without snapshot_paths key" in md_text

            # report.json preserves full persisted metadata unmodified.
            parsed_json = json.loads(zf.read("report.json").decode("utf-8"))
            json_run = parsed_json["runs"][0]
            assert [s["file_path"] for s in json_run["snapshots"][:2]] == [
                f"  {present_rel}  ",
                missing_rel,
            ]
            assert json_run["journal"][1]["snapshot_paths"] == [missing_rel]
            assert json_run["timelapse_paths"] == {"camera.top": missing_tl}
    finally:
        zip_path.unlink(missing_ok=True)
