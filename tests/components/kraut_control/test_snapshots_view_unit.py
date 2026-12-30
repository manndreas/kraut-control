"""Dedicated unit tests for the authenticated snapshot and timelapse HTTP view."""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Literal
from unittest.mock import AsyncMock, patch

import pytest
from aiohttp import web
from homeassistant.components.http import KEY_HASS
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import HomeAssistant
from multidict import CIMultiDict, CIMultiDictProxy

from custom_components.kraut_control.const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_TENT_CAMERAS,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
)
from custom_components.kraut_control.frontend import snapshots_view as sv
from custom_components.kraut_control.frontend.const import API_SNAPSHOTS_BASE_URL
from custom_components.kraut_control.frontend.snapshots_view import (
    KrautControlSnapshotView,
    _etag_matches,
    _extract_if_none_match,
    _find_run_snapshots_for_timelapse,
    _inline_content_disposition,
    _normalize_relative_path,
    _verify_snapshot_file,
    collect_entry_allowed_snapshot_paths,
    media_build_semaphore,
)
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)
from custom_components.kraut_control.persistence import (
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
)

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
    """Minimal request double supporting configurable ``headers`` objects."""

    app: dict[object, object]
    headers: object = field(default_factory=dict)


def _as_request(stub: _StubRequest) -> web.Request:
    return stub  # type: ignore[return-value]


def _make_journal_entry(
    entry_id: str,
    file_path: str,
    *,
    offset_minutes: int = 0,
    camera_id: str | None = "camera.top",
    source: Literal["camera", "upload"] = "camera",
    exclude_from_timelapse: bool = False,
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
                exclude_from_timelapse=exclude_from_timelapse,
            ),
        ),
    )


def _attach_loaded_entry(
    hass: HomeAssistant,
    *,
    entry_id: str = "entry_main",
    name: str = "Unit Tent",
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


async def test_media_build_semaphore_singleton_and_concurrency_cap(hass: HomeAssistant) -> None:
    """Verify per-HA media semaphore is created once and bounds concurrent acquisitions."""
    sem_first = media_build_semaphore(hass)
    sem_second = media_build_semaphore(hass)
    assert sem_first is sem_second

    await sem_first.acquire()
    await sem_first.acquire()
    assert sem_first.locked() is True
    sem_first.release()
    sem_first.release()
    assert sem_first.locked() is False


def test_normalize_relative_path_validation_and_traversal_defense() -> None:
    """Reject traversal, control chars, drive prefixes, encoded tricks, and bad segments."""
    assert (
        _normalize_relative_path("snapshots/tent/run_001/day001.jpg")
        == "snapshots/tent/run_001/day001.jpg"
    )
    assert _normalize_relative_path("snapshots/a.jpeg") == "snapshots/a.jpeg"
    assert _normalize_relative_path("snapshots/tent/run_001/TIMELAPSE.GIF") == (
        "snapshots/tent/run_001/TIMELAPSE.GIF"
    )
    assert (
        _normalize_relative_path("  snapshots/tent/run_001/day001.JPG  ")
        == "snapshots/tent/run_001/day001.JPG"
    )

    invalid_paths = (
        "",
        "   ",
        "snapshots/tent/run_001/a.jpg\x00.png",
        "snapshots/tent/run_001/a.jpg\r\nX-Injected: 1",
        "snapshots/tent/run_001/a\t.jpg",
        "snapshots/tent/run_001/a\x7f.jpg",
        "snapshots\\tent\\run_001\\a.jpg",
        "snapshots/tent\\run_001/a.jpg",
        "C:snapshots/tent/a.jpg",
        "C:/snapshots/tent/a.jpg",
        "snapshots/C:/a.jpg",
        "snapshots/tent/a.jpg:stream",
        "snapshots/%2e%2e/secret.jpg",
        "snapshots/tent/%2fsecret.jpg",
        "snapshots/tent/%5csecret.jpg",
        "snapshots/tent/a.jpg%00.png",
        "%2e%2e%2fsecret.jpg",
        "/snapshots/tent/a.jpg",
        "/etc/passwd.jpg",
        "../secret.jpg",
        "snapshots/../secret.jpg",
        "snapshots/tent/../../secret.jpg",
        "snapshots/./tent/a.jpg",
        "snapshots//tent/a.jpg",
        "snapshots/tent/a.jpg/",
        "snapshots/.hidden/a.jpg",
        "snapshots/tent/.snap_tmp.jpg",
        "snapshots/tent/.jpg",
        "snapshots/tent/..jpg",
        "snapshots/tent./a.jpg",
        "snapshots/.../a.jpg",
        "snapshots/ .. /a.jpg",
        "snapshots/tent /a.jpg",
        "snapshots/ tent/a.jpg",
        "secret.jpg",
        "other_dir/a.jpg",
        "snapshots.jpg",
        "snapshots",
        "snapshots/tent/note.md",
        "snapshots/tent/photo.png",
        "snapshots/tent/photo.svg",
        "snapshots/tent/photo.html",
        "snapshots/tent/no_extension",
    )
    for bad_path in invalid_paths:
        assert _normalize_relative_path(bad_path) is None, f"Expected None for {bad_path!r}"


def test_inline_content_disposition_sanitizes_basename() -> None:
    """Produce header-safe inline Content-Disposition filenames."""
    assert _inline_content_disposition("snapshots/tent/run_001/day001.jpg") == (
        'inline; filename="day001.jpg"'
    )
    assert _inline_content_disposition("snapshots/tent/run_001/timelapse_camera_side.gif") == (
        'inline; filename="timelapse_camera_side.gif"'
    )
    assert _inline_content_disposition('snapshots/tent/run_001/my "evil";name.jpg') == (
        'inline; filename="my_evil_name.jpg"'
    )


def test_extract_if_none_match_and_rfc9110_etag_matching() -> None:
    """Combine repeated headers and enforce RFC 9110 weak/wildcard ETag matching rules."""
    empty_multi: CIMultiDictProxy[str] = CIMultiDictProxy(CIMultiDict())
    assert _extract_if_none_match(empty_multi) is None

    multi = CIMultiDictProxy(
        CIMultiDict(
            [
                ("If-None-Match", ""),
                ("if-none-match", '"tag-1"'),
                ("If-None-Match", 'W/"tag-2"'),
            ]
        )
    )
    assert _extract_if_none_match(multi) == '"tag-1", W/"tag-2"'

    assert _extract_if_none_match({"If-None-Match": '"abc"'}) == '"abc"'
    assert _extract_if_none_match({"If-None-Match": ""}) is None
    assert _extract_if_none_match({"If-None-Match": 123}) is None
    assert _extract_if_none_match({}) is None
    assert _extract_if_none_match(object()) is None

    assert _etag_matches(None, '"abc"') is False
    assert _etag_matches("", '"abc"') is False
    assert _etag_matches("   ", '"abc"') is False
    assert _etag_matches("*", '"abc"') is True
    assert _etag_matches(" * ", '"abc"') is True
    assert _etag_matches('"abc"', '"abc"') is True
    assert _etag_matches('W/"abc"', '"abc"') is True
    assert _etag_matches('"other", W/"abc"', '"abc"') is True
    assert _etag_matches('"other", "abc"', '"abc"') is True
    assert _etag_matches('"other"', '"abc"') is False
    assert _etag_matches('"foo,*,bar"', '"abc"') is False
    assert _etag_matches('w/"abc"', '"abc"') is False
    assert _etag_matches('W/ "abc"', '"abc"') is False


def test_verify_snapshot_file_containment_symlinks_non_regular_and_toctou(
    tmp_path: Path,
) -> None:
    """Enforce snapshots-root containment, symlink blocking, FIFO/dir rejection, and ETag hits."""
    export_dir = tmp_path / EXPORT_DIR_NAME
    rel_ok = f"{SNAPSHOTS_SUBDIR_NAME}/tent/run_001/day001.jpg"
    ok_file = _write_file(export_dir, rel_ok, make_jpeg_bytes())

    # Valid regular file and 304 ETag hit
    verified = _verify_snapshot_file(export_dir, rel_ok, "image/jpeg")
    assert verified is not None
    target_path, mime_type, etag = verified
    assert target_path == ok_file.resolve()
    assert mime_type == "image/jpeg"
    st = ok_file.stat()
    assert etag == f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
    assert _verify_snapshot_file(export_dir, rel_ok, "image/jpeg", if_none_match=etag) == (
        None,
        "image/jpeg",
        etag,
    )

    # Legitimate symlinked export_dir mount point still serves non-symlink children inside it
    mount_link = tmp_path / "export_mount_link"
    mount_link.symlink_to(export_dir)
    mounted = _verify_snapshot_file(mount_link, rel_ok, "image/jpeg")
    assert mounted is not None and mounted[0] == ok_file.resolve()

    # Invalid path or missing file returns None
    assert _verify_snapshot_file(export_dir, "../secret.jpg", "image/jpeg") is None
    assert (
        _verify_snapshot_file(export_dir, f"{SNAPSHOTS_SUBDIR_NAME}/tent/missing.jpg", "image/jpeg")
        is None
    )

    # Leaf symlink (outside target, intra-snapshots target, broken target) rejected
    outside = tmp_path / "secret.jpg"
    outside.write_bytes(b"SECRET")
    leaf_outside = export_dir / SNAPSHOTS_SUBDIR_NAME / "tent" / "run_001" / "sym_out.jpg"
    leaf_outside.symlink_to(outside)
    leaf_inside = export_dir / SNAPSHOTS_SUBDIR_NAME / "tent" / "run_001" / "sym_in.jpg"
    leaf_inside.symlink_to(ok_file)
    leaf_broken = export_dir / SNAPSHOTS_SUBDIR_NAME / "tent" / "run_001" / "sym_broken.jpg"
    leaf_broken.symlink_to(tmp_path / "does_not_exist.jpg")

    for bad_rel in (
        f"{SNAPSHOTS_SUBDIR_NAME}/tent/run_001/sym_out.jpg",
        f"{SNAPSHOTS_SUBDIR_NAME}/tent/run_001/sym_in.jpg",
        f"{SNAPSHOTS_SUBDIR_NAME}/tent/run_001/sym_broken.jpg",
    ):
        assert _verify_snapshot_file(export_dir, bad_rel, "image/jpeg") is None

    # Intermediate directory symlink (escaping AND redirecting to sibling tent) rejected
    other_tent_dir = export_dir / SNAPSHOTS_SUBDIR_NAME / "other_tent" / "run_001"
    other_tent_dir.mkdir(parents=True)
    (other_tent_dir / "private.jpg").write_bytes(make_jpeg_bytes())
    (export_dir / SNAPSHOTS_SUBDIR_NAME / "escape_dir").symlink_to(tmp_path)
    (export_dir / SNAPSHOTS_SUBDIR_NAME / "cross_tent").symlink_to(other_tent_dir.parent)
    assert (
        _verify_snapshot_file(
            export_dir, f"{SNAPSHOTS_SUBDIR_NAME}/escape_dir/secret.jpg", "image/jpeg"
        )
        is None
    )
    assert (
        _verify_snapshot_file(
            export_dir, f"{SNAPSHOTS_SUBDIR_NAME}/cross_tent/run_001/private.jpg", "image/jpeg"
        )
        is None
    )

    # Symlinked snapshots/ root itself cannot bypass containment
    sym_export = tmp_path / "sym_export"
    sym_export.mkdir()
    (sym_export / SNAPSHOTS_SUBDIR_NAME).symlink_to(tmp_path)
    assert (
        _verify_snapshot_file(sym_export, f"{SNAPSHOTS_SUBDIR_NAME}/secret.jpg", "image/jpeg")
        is None
    )

    # Non-regular files: directory masquerading as .jpg and real FIFO (must not block)
    fake_dir = export_dir / SNAPSHOTS_SUBDIR_NAME / "tent" / "run_001" / "dir_as_file.jpg"
    fake_dir.mkdir()
    assert (
        _verify_snapshot_file(
            export_dir, f"{SNAPSHOTS_SUBDIR_NAME}/tent/run_001/dir_as_file.jpg", "image/jpeg"
        )
        is None
    )
    fifo_path = export_dir / SNAPSHOTS_SUBDIR_NAME / "tent" / "run_001" / "named_pipe.jpg"
    os.mkfifo(fifo_path)
    assert (
        _verify_snapshot_file(
            export_dir, f"{SNAPSHOTS_SUBDIR_NAME}/tent/run_001/named_pipe.jpg", "image/jpeg"
        )
        is None
    )

    # Defense-in-depth TOCTOU guards when pre-check is bypassed:
    # 1) Escaped symlink caught by is_relative_to(snapshots_root)
    with patch.object(sv, "_has_symlink_component", return_value=False):
        assert (
            _verify_snapshot_file(
                export_dir, f"{SNAPSHOTS_SUBDIR_NAME}/tent/run_001/sym_out.jpg", "image/jpeg"
            )
            is None
        )

    # 2) Intra-snapshots leaf symlink swap caught by O_NOFOLLOW during os.open
    with (
        patch.object(sv, "_has_symlink_component", return_value=False),
        patch.object(Path, "resolve", return_value=leaf_inside),
    ):
        assert (
            _verify_snapshot_file(
                export_dir, f"{SNAPSHOTS_SUBDIR_NAME}/tent/run_001/sym_in.jpg", "image/jpeg"
            )
            is None
        )

    # 3) Inode swap between Path.stat(follow_symlinks=False) and os.fstat(fd) rejected
    swapped_stat = SimpleNamespace(
        st_mode=st.st_mode,
        st_dev=st.st_dev,
        st_ino=st.st_ino + 1,
        st_mtime_ns=st.st_mtime_ns,
        st_size=st.st_size,
    )
    with patch.object(os, "fstat", return_value=swapped_stat):
        assert _verify_snapshot_file(export_dir, rel_ok, "image/jpeg") is None

    # 4) os.fstat OSError still closes opened fd cleanly in finally
    closed_fds: list[int] = []
    real_close = os.close

    def _track_close(fd: int) -> None:
        closed_fds.append(fd)
        real_close(fd)

    with (
        patch.object(os, "fstat", side_effect=OSError("fstat failed")),
        patch.object(os, "close", side_effect=_track_close),
    ):
        assert _verify_snapshot_file(export_dir, rel_ok, "image/jpeg") is None
    assert len(closed_fds) == 1

    # 5) Path.stat OSError returns None cleanly
    with patch.object(Path, "stat", side_effect=OSError("stat failed")):
        assert _verify_snapshot_file(export_dir, rel_ok, "image/jpeg") is None


def test_collect_entry_allowed_snapshot_paths_active_archived_and_filtering(
    hass: HomeAssistant,
) -> None:
    """Collect active/archived media and timelapse paths while filtering invalid paths."""
    state = StoredGrowboxState(
        current_run_journal=[
            _make_journal_entry(
                "a1", "snapshots/unit_tent/run_001/day001.jpg", camera_id="camera.top"
            ),
            _make_journal_entry(
                "a2",
                "snapshots/unit_tent/run_001/upload.jpg",
                offset_minutes=1,
                camera_id=None,
                source="upload",
            ),
            _make_journal_entry("bad", "../escape.jpg", offset_minutes=2, camera_id="camera.top"),
        ],
        run_history=[
            LastRunSummary(
                finished_at=_NOW,
                total_days=20,
                flower_days=10,
                total_energy_kwh=15.0,
                run_id="run-000",
                run_number=0,
                timelapse_paths=(
                    ("primary", "snapshots/legacy_name/run_000/timelapse.gif"),
                    ("camera.bad", "../bad.gif"),
                ),
                journal=(
                    _make_journal_entry(
                        "arch1",
                        "snapshots/unit_tent/run_000/arch_top.jpg",
                        camera_id="camera.top",
                    ),
                    _make_journal_entry(
                        "arch2",
                        "snapshots/unit_tent/run_000/arch_hist.jpg",
                        offset_minutes=5,
                        camera_id="camera.old_side",
                    ),
                ),
            )
        ],
    )
    entry, _coord = _attach_loaded_entry(
        hass,
        options={
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.top"},
                {"entity_id": "camera.side"},
            ]
        },
        state=state,
    )

    allowed = collect_entry_allowed_snapshot_paths(entry)
    assert "snapshots/unit_tent/run_001/day001.jpg" in allowed
    assert "snapshots/unit_tent/run_001/upload.jpg" in allowed
    assert "snapshots/unit_tent/run_001/timelapse.gif" in allowed
    assert "snapshots/unit_tent/run_001/timelapse_camera_side.gif" in allowed
    assert "snapshots/unit_tent/run_000/arch_top.jpg" in allowed
    assert "snapshots/unit_tent/run_000/arch_hist.jpg" in allowed
    assert "snapshots/legacy_name/run_000/timelapse.gif" in allowed
    assert "snapshots/unit_tent/run_000/timelapse.gif" in allowed
    assert "snapshots/unit_tent/run_000/timelapse_camera_old_side.gif" in allowed
    assert "../escape.jpg" not in allowed
    assert "../bad.gif" not in allowed


def test_find_run_snapshots_for_timelapse_active_archived_and_reordered_cameras(
    hass: HomeAssistant,
) -> None:
    """Match primary/secondary active and archived timelapses without reordered-camera clobber."""
    # Reordered Options: camera.side is now primary ahead of camera.top.
    active_entries = [
        _make_journal_entry(
            "act-s1", "snapshots/unit_tent/run_002/s1.jpg", camera_id="camera.side"
        ),
        _make_journal_entry(
            "act-s2",
            "snapshots/unit_tent/run_002/s2.jpg",
            offset_minutes=10,
            camera_id="camera.side",
        ),
        _make_journal_entry(
            "act-t1",
            "snapshots/unit_tent/run_002/t1.jpg",
            offset_minutes=20,
            camera_id="camera.top",
        ),
    ]
    # Archived run-001 originally had camera.top as primary (timelapse.gif) and camera.side secondary.
    arch_reordered = LastRunSummary(
        finished_at=_NOW - timedelta(days=5),
        total_days=30,
        flower_days=15,
        total_energy_kwh=20.0,
        run_id="run-001",
        run_number=1,
        timelapse_paths=(("camera.top", "snapshots/unit_tent/run_001/timelapse.gif"),),
        journal=(
            _make_journal_entry(
                "r1-t1", "snapshots/unit_tent/run_001/t1.jpg", camera_id="camera.top"
            ),
            _make_journal_entry(
                "r1-t2",
                "snapshots/unit_tent/run_001/t2.jpg",
                offset_minutes=5,
                camera_id="camera.top",
            ),
            _make_journal_entry(
                "r1-s1", "snapshots/unit_tent/run_001/s1.jpg", camera_id="camera.side"
            ),
            _make_journal_entry(
                "r1-s2",
                "snapshots/unit_tent/run_001/s2.jpg",
                offset_minutes=5,
                camera_id="camera.side",
            ),
        ),
    )
    # Archived run-000 has a legacy "primary" renamed-growbox path and an unpersisted camera.
    arch_legacy = LastRunSummary(
        finished_at=_NOW - timedelta(days=40),
        total_days=30,
        flower_days=15,
        total_energy_kwh=20.0,
        run_id="run-000",
        run_number=0,
        timelapse_paths=(("primary", "snapshots/old_tent/run_000/timelapse.gif"),),
        journal=(
            _make_journal_entry(
                "r0-s1", "snapshots/old_tent/run_000/s1.jpg", camera_id="camera.side"
            ),
            _make_journal_entry(
                "r0-s2",
                "snapshots/old_tent/run_000/s2.jpg",
                offset_minutes=5,
                camera_id="camera.side",
            ),
            _make_journal_entry(
                "r0-t1", "snapshots/old_tent/run_000/t1.jpg", camera_id="camera.top"
            ),
            _make_journal_entry(
                "r0-t2",
                "snapshots/old_tent/run_000/t2.jpg",
                offset_minutes=5,
                camera_id="camera.top",
            ),
        ),
    )
    # Archived run-003 has <2 eligible frames and a corrupt persisted entry for camera.top.
    arch_sparse = LastRunSummary(
        finished_at=_NOW - timedelta(days=80),
        total_days=10,
        flower_days=0,
        total_energy_kwh=5.0,
        run_id="run-003",
        run_number=3,
        timelapse_paths=(("camera.top", "../corrupt.gif"),),
        journal=(
            _make_journal_entry(
                "r3-s1", "snapshots/unit_tent/run_003/s1.jpg", camera_id="camera.side"
            ),
        ),
    )

    state = StoredGrowboxState(
        run_counter=2,
        current_run_journal=active_entries,
        run_history=[arch_reordered, arch_legacy, arch_sparse],
    )
    entry, _coord = _attach_loaded_entry(
        hass,
        options={
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.side"},
                {"entity_id": "camera.top"},
            ]
        },
        state=state,
    )

    # Non-timelapse filenames short-circuit immediately
    assert _find_run_snapshots_for_timelapse(entry, "snapshots/unit_tent/run_002/s1.jpg") is None
    assert _find_run_snapshots_for_timelapse(entry, "snapshots/unit_tent/run_002/other.gif") is None
    assert (
        _find_run_snapshots_for_timelapse(entry, "snapshots/unit_tent/run_002/timelapse_foo.jpg")
        is None
    )

    def _matched_paths(rel: str) -> tuple[str, list[str]] | None:
        matched = _find_run_snapshots_for_timelapse(entry, rel)
        if matched is None:
            return None
        run_id, frames = matched
        assert all(frame.captured_at is not None for frame in frames)
        return run_id, [frame.rel_path for frame in frames]

    # Active run primary matches >=2 frames; secondary with only 1 frame returns None
    assert _matched_paths("snapshots/unit_tent/run_002/timelapse.gif") == (
        "run-002",
        ["snapshots/unit_tent/run_002/s1.jpg", "snapshots/unit_tent/run_002/s2.jpg"],
    )
    assert (
        _find_run_snapshots_for_timelapse(
            entry, "snapshots/unit_tent/run_002/timelapse_camera_top.gif"
        )
        is None
    )

    # Reordered archived run-001: camera.top keeps ownership of timelapse.gif (NOT camera.side!)
    assert _matched_paths("snapshots/unit_tent/run_001/timelapse.gif") == (
        "run-001",
        ["snapshots/unit_tent/run_001/t1.jpg", "snapshots/unit_tent/run_001/t2.jpg"],
    )

    # Legacy renamed growbox archived run-000 matches persisted "primary" and unpersisted secondary
    assert _matched_paths("snapshots/old_tent/run_000/timelapse.gif") == (
        "run-000",
        ["snapshots/old_tent/run_000/s1.jpg", "snapshots/old_tent/run_000/s2.jpg"],
    )
    assert _matched_paths("snapshots/unit_tent/run_000/timelapse_camera_top.gif") == (
        "run-000",
        ["snapshots/old_tent/run_000/t1.jpg", "snapshots/old_tent/run_000/t2.jpg"],
    )

    # Sparse (<2 frames) and unmatched archived timelapse paths return None
    assert (
        _find_run_snapshots_for_timelapse(entry, "snapshots/unit_tent/run_003/timelapse.gif")
        is None
    )
    assert (
        _find_run_snapshots_for_timelapse(entry, "snapshots/unit_tent/run_999/timelapse.gif")
        is None
    )


async def test_snapshot_view_http_headers_caching_isolation_and_entry_states(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify auth flag, headers, 304 caching, entry isolation, and non-loaded entry rejection."""
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    jpg_rel = f"{SNAPSHOTS_SUBDIR_NAME}/vault_a/run_001/day001.jpg"
    gif_rel = f"{SNAPSHOTS_SUBDIR_NAME}/vault_a/run_001/timelapse.gif"
    _write_file(export_dir, jpg_rel, make_jpeg_bytes())
    _write_file(export_dir, gif_rel, b"GIF89a\x01\x00\x01\x00\x00\x00\x00;")

    state_a = StoredGrowboxState(
        current_run_journal=[_make_journal_entry("j1", jpg_rel, camera_id="camera.top")]
    )
    entry_a, _coord_a = _attach_loaded_entry(
        hass,
        entry_id="entry_a",
        name="Vault A",
        options={CONF_CAMERA_TIMELAPSE_GIF: False},
        state=state_a,
    )
    entry_b, _coord_b = _attach_loaded_entry(hass, entry_id="entry_b", name="Vault B")
    entry_unloaded, _ = _attach_loaded_entry(
        hass,
        entry_id="entry_unloaded",
        name="Vault A",
        state=state_a,
        entry_state=ConfigEntryState.NOT_LOADED,
    )
    entry_unloading, _ = _attach_loaded_entry(
        hass,
        entry_id="entry_unloading",
        name="Vault A",
        state=state_a,
        entry_state=ConfigEntryState.UNLOAD_IN_PROGRESS,
    )
    entry_disabled, _ = _attach_loaded_entry(
        hass,
        entry_id="entry_disabled",
        name="Vault A",
        state=state_a,
        disabled_by=ConfigEntryDisabler.USER,
    )
    entry_no_rt, _ = _attach_loaded_entry(
        hass,
        entry_id="entry_no_rt",
        name="Vault A",
        state=state_a,
        with_runtime_data=False,
    )

    view = KrautControlSnapshotView()
    assert view.requires_auth is True
    assert view.name == "api:kraut_control:snapshots"
    assert view.url == f"{API_SNAPSHOTS_BASE_URL}/{{entry_id}}/{{file_path:.+}}"

    # 1) Valid JPEG -> 200 FileResponse with strict headers and executor offloading
    real_exec = hass.async_add_executor_job
    exec_targets: list[object] = []

    async def _spy_exec[T](
        target: Callable[..., T],
        *args: object,
    ) -> T:
        exec_targets.append(target)
        return await real_exec(target, *args)

    with patch.object(hass, "async_add_executor_job", side_effect=_spy_exec):
        resp_jpg = await view.get(
            _as_request(_StubRequest({KEY_HASS: hass})), entry_a.entry_id, jpg_rel
        )

    assert isinstance(resp_jpg, web.FileResponse)
    assert resp_jpg.status == 200
    assert resp_jpg.content_type == "image/jpeg"
    assert resp_jpg.headers["Content-Disposition"] == 'inline; filename="day001.jpg"'
    assert resp_jpg.headers["Cache-Control"] == "private, max-age=300"
    assert resp_jpg.headers["X-Content-Type-Options"] == "nosniff"
    assert _verify_snapshot_file in exec_targets

    # 2) Repeated CIMultiDictProxy If-None-Match headers -> 304 Not Modified
    jpg_etag = resp_jpg.headers["ETag"]
    req_304 = _StubRequest(
        app={KEY_HASS: hass},
        headers=CIMultiDictProxy(
            CIMultiDict([("If-None-Match", '"stale"'), ("if-none-match", f"W/{jpg_etag}")])
        ),
    )
    resp_304 = await view.get(_as_request(req_304), entry_a.entry_id, jpg_rel)
    assert resp_304.status == 304
    assert resp_304.headers["ETag"] == jpg_etag
    assert resp_304.headers["Cache-Control"] == "private, max-age=300"
    assert resp_304.headers["X-Content-Type-Options"] == "nosniff"

    # 3) Valid GIF -> private, no-cache and inline disposition
    resp_gif = await view.get(
        _as_request(_StubRequest({KEY_HASS: hass})), entry_a.entry_id, gif_rel
    )
    assert isinstance(resp_gif, web.FileResponse)
    assert resp_gif.status == 200
    assert resp_gif.content_type == "image/gif"
    assert resp_gif.headers["Content-Disposition"] == 'inline; filename="timelapse.gif"'
    assert resp_gif.headers["Cache-Control"] == "private, no-cache"
    assert resp_gif.headers["X-Content-Type-Options"] == "nosniff"

    # 4) Uniform non-cacheable 404 across invalid paths, non-loaded/disabled entries, and isolation
    for bad_eid, bad_path in (
        (entry_a.entry_id, "../secret.jpg"),
        (entry_a.entry_id, "snapshots/./vault_a/run_001/day001.jpg"),
        (entry_a.entry_id, "snapshots/%2e%2e/secret.jpg"),
        (entry_a.entry_id, "C:/snapshots/vault_a/run_001/day001.jpg"),
        ("missing-entry-id", jpg_rel),
        (entry_unloaded.entry_id, jpg_rel),
        (entry_unloading.entry_id, jpg_rel),
        (entry_disabled.entry_id, jpg_rel),
        (entry_no_rt.entry_id, jpg_rel),
        (entry_b.entry_id, jpg_rel),
        (entry_a.entry_id, f"{SNAPSHOTS_SUBDIR_NAME}/vault_a/run_001/not_in_allowlist.jpg"),
    ):
        resp_404 = await view.get(_as_request(_StubRequest({KEY_HASS: hass})), bad_eid, bad_path)
        assert resp_404.status == 404
        assert resp_404.headers["Cache-Control"] == "no-store"
        assert resp_404.headers["X-Content-Type-Options"] == "nosniff"

    # 5) Missing allowlisted file on disk returns 404 with no-store & nosniff
    (export_dir / jpg_rel).unlink()
    resp_missing = await view.get(
        _as_request(_StubRequest({KEY_HASS: hass})), entry_a.entry_id, jpg_rel
    )
    assert resp_missing.status == 404
    assert resp_missing.headers["Cache-Control"] == "no-store"
    assert resp_missing.headers["X-Content-Type-Options"] == "nosniff"


async def test_snapshot_view_timelapse_on_demand_errors_and_unload_races(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Exercise on-demand timelapse rebuild, failure isolation, cancellation, and unload races."""
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    s1_rel = f"{SNAPSHOTS_SUBDIR_NAME}/tl_tent/run_001/day001.jpg"
    s2_rel = f"{SNAPSHOTS_SUBDIR_NAME}/tl_tent/run_001/day002.jpg"
    tl_rel = f"{SNAPSHOTS_SUBDIR_NAME}/tl_tent/run_001/timelapse.gif"
    _write_file(export_dir, s1_rel, make_jpeg_bytes(color=(200, 40, 40)))
    _write_file(export_dir, s2_rel, make_jpeg_bytes(color=(40, 200, 40)))

    state = StoredGrowboxState(
        current_run_journal=[
            _make_journal_entry("s1", s1_rel, camera_id="camera.top"),
            _make_journal_entry("s2", s2_rel, offset_minutes=60, camera_id="camera.top"),
        ]
    )
    entry, coord = _attach_loaded_entry(
        hass,
        entry_id="tl_entry",
        name="TL Tent",
        options={
            CONF_CAMERA_TIMELAPSE_GIF: True,
            CONF_TENT_CAMERAS: [{"entity_id": "camera.top"}],
        },
        state=state,
    )
    view = KrautControlSnapshotView()
    req = _as_request(_StubRequest({KEY_HASS: hass}))

    # 0) Regular JPEG with timelapse enabled bypasses semaphore and on-demand timelapse builder
    resp_snap = await view.get(req, entry.entry_id, s1_rel)
    assert isinstance(resp_snap, web.FileResponse)
    assert resp_snap.status == 200
    assert resp_snap.content_type == "image/jpeg"
    assert coord.notified_count == 0

    # 1) First request builds missing GIF on demand and notifies coordinator
    resp_built = await view.get(req, entry.entry_id, tl_rel)
    assert isinstance(resp_built, web.FileResponse)
    assert resp_built.status == 200
    assert resp_built.content_type == "image/gif"
    assert coord.notified_count == 1
    assert (export_dir / tl_rel).is_file()

    # 2) Second request reuses fresh GIF without re-notifying coordinator
    resp_cached = await view.get(req, entry.entry_id, tl_rel)
    assert resp_cached.status == 200
    assert coord.notified_count == 1

    # 3) Unexpected exception in async_ensure_run_timelapse logs warning and still serves disk GIF
    with (
        caplog.at_level(logging.WARNING),
        patch.object(
            sv,
            "async_ensure_run_timelapse",
            new=AsyncMock(side_effect=RuntimeError("unexpected gif crash")),
        ),
    ):
        resp_fallback = await view.get(req, entry.entry_id, tl_rel)
    assert resp_fallback.status == 200
    assert "On-demand timelapse refresh failed" in caplog.text

    # 4) Unexpected exception with no GIF on disk returns uniform 404 (never 500)
    (export_dir / tl_rel).unlink()
    with patch.object(
        sv,
        "async_ensure_run_timelapse",
        new=AsyncMock(side_effect=RuntimeError("boom")),
    ):
        resp_err_404 = await view.get(req, entry.entry_id, tl_rel)
    assert resp_err_404.status == 404
    assert resp_err_404.headers["Cache-Control"] == "no-store"

    # 5) CancelledError propagates cleanly and releases media_build_semaphore
    sem = media_build_semaphore(hass)
    with (
        patch.object(
            sv,
            "async_ensure_run_timelapse",
            new=AsyncMock(side_effect=asyncio.CancelledError),
        ),
        pytest.raises(asyncio.CancelledError),
    ):
        await view.get(req, entry.entry_id, tl_rel)
    assert sem.locked() is False

    # 6) Entry reconfigured/pruned below 2 frames while waiting on semaphore skips build cleanly
    await sem.acquire()
    await sem.acquire()
    ensure_mock = AsyncMock(return_value=(tl_rel, True))
    with patch.object(sv, "async_ensure_run_timelapse", new=ensure_mock):
        task_pruned = asyncio.create_task(view.get(req, entry.entry_id, tl_rel))
        await asyncio.sleep(0)
        # Drop second frame while task_pruned is queued on semaphore
        state.current_run_journal = [state.current_run_journal[0]]
        sem.release()
        sem.release()
        resp_pruned = await task_pruned
    assert resp_pruned.status == 404
    assert ensure_mock.await_count == 0

    # Restore second frame and test disabling timelapse option while queued on semaphore
    state.current_run_journal.append(
        _make_journal_entry("s2", s2_rel, offset_minutes=60, camera_id="camera.top")
    )
    raw_entry = hass.config_entries.async_get_entry(entry.entry_id)
    assert raw_entry is not None
    await sem.acquire()
    await sem.acquire()
    ensure_mock_disabled = AsyncMock(return_value=(tl_rel, True))
    with patch.object(sv, "async_ensure_run_timelapse", new=ensure_mock_disabled):
        task_disabled = asyncio.create_task(view.get(req, entry.entry_id, tl_rel))
        await asyncio.sleep(0)
        hass.config_entries.async_update_entry(
            raw_entry, options={**raw_entry.options, CONF_CAMERA_TIMELAPSE_GIF: False}
        )
        sem.release()
        sem.release()
        resp_disabled_wait = await task_disabled
    assert resp_disabled_wait.status == 404
    assert ensure_mock_disabled.await_count == 0
    hass.config_entries.async_update_entry(
        raw_entry, options={**raw_entry.options, CONF_CAMERA_TIMELAPSE_GIF: True}
    )

    # 7) Entry unloaded while waiting on semaphore skips build and returns 404
    await sem.acquire()
    await sem.acquire()
    ensure_mock_unload = AsyncMock(return_value=(tl_rel, True))
    with patch.object(sv, "async_ensure_run_timelapse", new=ensure_mock_unload):
        task_unloaded = asyncio.create_task(view.get(req, entry.entry_id, tl_rel))
        await asyncio.sleep(0)
        object.__setattr__(raw_entry, "state", ConfigEntryState.UNLOAD_IN_PROGRESS)
        sem.release()
        sem.release()
        resp_unloaded_wait = await task_unloaded
    assert resp_unloaded_wait.status == 404
    assert ensure_mock_unload.await_count == 0

    # Restore entry state to LOADED
    object.__setattr__(raw_entry, "state", ConfigEntryState.LOADED)

    # 8) Entry unloaded DURING timelapse build returns 404 without crashing on cleared runtime_data
    async def _unload_during_build(*_args: object, **_kwargs: object) -> tuple[str, bool]:
        object.__setattr__(raw_entry, "state", ConfigEntryState.NOT_LOADED)
        object.__setattr__(raw_entry, "runtime_data", None)
        return tl_rel, True

    with patch.object(sv, "async_ensure_run_timelapse", side_effect=_unload_during_build):
        resp_unloaded_mid = await view.get(req, entry.entry_id, tl_rel)
    assert resp_unloaded_mid.status == 404
    assert coord.notified_count == 1


def test_find_run_snapshots_for_timelapse_merges_post_harvest_archived_and_active_frames(
    hass: HomeAssistant,
) -> None:
    """During post-harvest Drying/Curing, on-demand timelapse merges archived + active frames."""
    arch_run = LastRunSummary(
        finished_at=_NOW,
        total_days=60,
        flower_days=35,
        total_energy_kwh=120.0,
        run_id="run-001",
        run_number=1,
        timelapse_paths=(("camera.top", "snapshots/unit_tent/run_001/timelapse.gif"),),
        journal=(
            _make_journal_entry(
                "cult-1",
                "snapshots/unit_tent/run_001/cult_1.jpg",
                offset_minutes=-200,
                camera_id="camera.top",
            ),
            _make_journal_entry(
                "cult-2",
                "snapshots/unit_tent/run_001/cult_2.jpg",
                offset_minutes=-100,
                camera_id="camera.top",
            ),
        ),
    )
    drying_entries = [
        _make_journal_entry(
            "dry-1",
            "snapshots/unit_tent/run_001/dry_1.jpg",
            offset_minutes=60,
            camera_id="camera.top",
        ),
        _make_journal_entry(
            "dry-2",
            "snapshots/unit_tent/run_001/dry_2.jpg",
            offset_minutes=120,
            camera_id="camera.top",
        ),
    ]
    state = StoredGrowboxState(
        run_counter=1,
        current_run_journal=drying_entries,
        run_history=[arch_run],
    )
    entry, _coord = _attach_loaded_entry(
        hass,
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.top"}]},
        state=state,
    )

    matched = _find_run_snapshots_for_timelapse(entry, "snapshots/unit_tent/run_001/timelapse.gif")
    assert matched is not None
    run_id, frames = matched
    assert run_id == "run-001"
    assert [f.rel_path for f in frames] == [
        "snapshots/unit_tent/run_001/cult_1.jpg",
        "snapshots/unit_tent/run_001/cult_2.jpg",
        "snapshots/unit_tent/run_001/dry_1.jpg",
        "snapshots/unit_tent/run_001/dry_2.jpg",
    ]

    # Renamed growbox during post-harvest still resolves canonical active path with merged frames
    # without allowing a different camera to hijack another camera's claimed path.
    renamed_entry, _ = _attach_loaded_entry(
        hass,
        entry_id="entry_renamed",
        name="Renamed Tent",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.top"}]},
        state=state,
    )
    matched_renamed = _find_run_snapshots_for_timelapse(
        renamed_entry, "snapshots/renamed_tent/run_001/timelapse.gif"
    )
    assert matched_renamed is not None
    assert [f.rel_path for f in matched_renamed[1]] == [
        "snapshots/unit_tent/run_001/cult_1.jpg",
        "snapshots/unit_tent/run_001/cult_2.jpg",
        "snapshots/unit_tent/run_001/dry_1.jpg",
        "snapshots/unit_tent/run_001/dry_2.jpg",
    ]
