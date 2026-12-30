"""Authenticated HTTP endpoint serving saved grow-run snapshots and timelapses."""

from __future__ import annotations

import asyncio
import logging
import os
import re
import stat
from collections.abc import Mapping, Sequence
from dataclasses import replace
from pathlib import Path, PurePosixPath
from typing import Final

from aiohttp import web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.util.hass_dict import HassKey
from multidict import MultiMapping

from ..cameras import ConfiguredCamera, resolve_configured_cameras
from ..const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DOMAIN,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
)
from ..identifiers import entry_display_name
from ..models import KrautControlConfigEntry
from ..persistence import LastRunSummary, RunJournalEntry
from ..runs.repository import merged_active_run_journal, runs_of
from ..runs.snapshot_service import find_persisted_archived_timelapse
from ..runs.snapshots import (
    CameraMediaBucket,
    TimelapseFrameInput,
    TimelapseInput,
    async_ensure_run_timelapse,
    filter_timelapse_frames,
    group_media_by_camera,
    timelapse_rel_path_for_run,
)
from .const import API_SNAPSHOTS_BASE_URL
from .dashboard.common import _resolve_entry_for_widget

_LOGGER = logging.getLogger(__name__)

# Cap concurrent ZIP/timelapse builds to bound executor threads and temp disk usage.
_MAX_CONCURRENT_MEDIA_BUILDS: Final = 2
_ZIP_SEMAPHORE_KEY: HassKey[asyncio.Semaphore] = HassKey(f"{DOMAIN}_export_zip_semaphore")

_ALLOWED_MIME_BY_SUFFIX: Final[dict[str, str]] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
}
_SAFE_DISPOSITION_RE: Final = re.compile(r"[^A-Za-z0-9._-]+")
# O_NOFOLLOW closes leaf symlink races; O_NONBLOCK prevents hanging executor threads on FIFOs.
_OPEN_FLAGS: Final = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)


def media_build_semaphore(hass: HomeAssistant) -> asyncio.Semaphore:
    """Return the shared per-HA semaphore bounding concurrent ZIP and timelapse builds."""
    sem = hass.data.get(_ZIP_SEMAPHORE_KEY)
    if sem is None:
        sem = asyncio.Semaphore(_MAX_CONCURRENT_MEDIA_BUILDS)
        hass.data[_ZIP_SEMAPHORE_KEY] = sem
    return sem


def _not_found_response() -> web.Response:
    """Return a uniform, non-cacheable 404 response to avoid leaking entry or path probes."""
    return web.Response(
        status=404,
        text="Not found",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _normalize_relative_path(raw: str) -> str | None:
    """Normalize a relative snapshot POSIX path and reject traversal or absolute paths."""
    if (
        not raw
        or "\\" in raw
        or ":" in raw
        or "%" in raw
        or any(ord(ch) < 32 or ord(ch) == 127 for ch in raw)
    ):
        return None
    stripped = raw.strip()
    segments = stripped.split("/")
    # Validate raw '/' segments before PurePosixPath collapses '.', '//', or trailing '/'.
    if (
        len(segments) < 2
        or segments[0] != SNAPSHOTS_SUBDIR_NAME
        or any(
            not part or part.startswith(".") or part.endswith(".") or part != part.strip()
            for part in segments
        )
    ):
        return None
    pure = PurePosixPath(*segments)
    if pure.suffix.lower() not in _ALLOWED_MIME_BY_SUFFIX:
        return None
    return pure.as_posix()


def _inline_content_disposition(clean_rel: str) -> str:
    """Return a header-safe inline ``Content-Disposition`` value for ``clean_rel``."""
    safe_name = _SAFE_DISPOSITION_RE.sub("_", PurePosixPath(clean_rel).name)
    return f'inline; filename="{safe_name}"'


def _add_run_allowed_paths(
    allowed: set[str],
    *,
    gb_name: str,
    run_id: str,
    journal: Sequence[RunJournalEntry],
    configured_cams: Sequence[ConfiguredCamera],
    persisted_timelapses: Sequence[tuple[str, str]] = (),
) -> None:
    """Add normalized media and deterministic/persisted timelapse paths for one run."""

    def _add(path: str) -> None:
        if (norm := _normalize_relative_path(path)) is not None:
            allowed.add(norm)

    for _cam_id, tl_rel in persisted_timelapses:
        _add(tl_rel)
    for j_entry in journal:
        for media in j_entry.media:
            _add(media.file_path)

    # Allow deterministic timelapse paths for primary plus every configured/historical camera.
    _add(timelapse_rel_path_for_run(gb_name, run_id))
    for bucket in group_media_by_camera(journal, configured_cameras=configured_cams):
        _add(
            timelapse_rel_path_for_run(
                gb_name,
                run_id,
                camera_id=bucket.camera_id,
                is_primary=bucket.is_primary,
            )
        )


def collect_entry_allowed_snapshot_paths(entry: KrautControlConfigEntry) -> set[str]:
    """Return exact set of relative media paths persisted for ``entry``."""
    state = entry.runtime_data.coordinator.stored_state
    configured_cams = resolve_configured_cameras(entry.options)
    gb_name = entry_display_name(entry)
    allowed: set[str] = set()

    _add_run_allowed_paths(
        allowed,
        gb_name=gb_name,
        run_id=state.current_run_id,
        journal=state.current_run_journal,
        configured_cams=configured_cams,
    )
    for run in runs_of(state).archived:
        _add_run_allowed_paths(
            allowed,
            gb_name=gb_name,
            run_id=run.run_id,
            journal=run.journal,
            configured_cams=configured_cams,
            persisted_timelapses=run.timelapse_paths,
        )
    return allowed


def _extract_if_none_match(headers: object) -> str | None:
    """Read RFC 9110 ``If-None-Match`` values from single or repeated headers."""
    if isinstance(headers, MultiMapping):
        values = [
            value
            for value in headers.getall("If-None-Match", ())
            if isinstance(value, str) and value
        ]
        return ", ".join(values) if values else None
    if isinstance(headers, Mapping):
        raw = headers.get("If-None-Match")
        return raw if isinstance(raw, str) and raw else None
    return None


def _etag_matches(if_none_match: str | None, etag: str) -> bool:
    """Return True if an RFC 9110 ``If-None-Match`` header matches ``etag``."""
    if not if_none_match:
        return False
    stripped = if_none_match.strip()
    if stripped == "*":
        return True
    for raw_candidate in stripped.split(","):
        candidate = raw_candidate.strip()
        if candidate.startswith("W/"):
            candidate = candidate[2:]
        if candidate == etag:
            return True
    return False


def _has_symlink_component(root: Path, rel: PurePosixPath) -> bool:
    """Return True if any path segment under ``root`` along ``rel`` is a symlink."""
    current = root
    for part in rel.parts:
        current = current / part
        if current.is_symlink():
            return True
    return False


def _verify_snapshot_file(
    export_dir: Path,
    clean_rel: str,
    mime_type: str,
    if_none_match: str | None = None,
) -> tuple[Path | None, str, str] | None:
    """Resolve ``clean_rel`` strictly inside ``export_dir/snapshots`` and compute its ETag.

    Returns ``(None, mime_type, etag)`` on a 304 ``If-None-Match`` hit, or ``(target_path,
    mime_type, etag)`` so the view can stream directly from disk via ``web.FileResponse``.
    """
    normalized = _normalize_relative_path(clean_rel)
    if normalized is None:
        return None
    try:
        base_dir = export_dir.resolve()
        # Keep snapshots_root un-resolved so a symlinked snapshots/ root cannot escape containment.
        snapshots_root = base_dir / SNAPSHOTS_SUBDIR_NAME
        pure = PurePosixPath(normalized)
        if _has_symlink_component(base_dir, pure):
            return None
        target = (base_dir / pure.as_posix()).resolve()
        if not target.is_relative_to(snapshots_root):
            return None
        pre_st = target.stat(follow_symlinks=False)
        fd = os.open(target, _OPEN_FLAGS)
        try:
            st = os.fstat(fd)
        finally:
            os.close(fd)
    except OSError:
        return None
    if not stat.S_ISREG(st.st_mode) or st.st_dev != pre_st.st_dev or st.st_ino != pre_st.st_ino:
        return None
    # Nanosecond mtime + size invalidates cached timelapses regenerated in place.
    etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
    if _etag_matches(if_none_match, etag):
        return None, mime_type, etag
    return target, mime_type, etag


def _is_timelapse_filename(clean_rel: str) -> bool:
    """Return True when ``clean_rel`` names a primary or per-camera timelapse GIF."""
    fname = PurePosixPath(clean_rel).name
    return fname == "timelapse.gif" or (fname.startswith("timelapse_") and fname.endswith(".gif"))


def _is_timelapse_enabled(entry: KrautControlConfigEntry) -> bool:
    """Return True when automatic/on-demand timelapse generation is enabled for ``entry``."""
    return bool(entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF))


def _archived_bucket_timelapse_path(
    run: LastRunSummary,
    bucket: CameraMediaBucket,
    *,
    gb_name: str,
    tl_map: Mapping[str, str],
    claimed_paths: set[str],
) -> str | None:
    """Return the normalized timelapse path owned by ``bucket`` in an archived run."""
    if bucket.camera_id is not None and (exact := tl_map.get(bucket.camera_id)) is not None:
        return _normalize_relative_path(exact)
    # Honor persisted legacy "primary" or canonical path without stealing another camera's file.
    persisted = find_persisted_archived_timelapse(
        run.timelapse_paths,
        effective_cam_id=bucket.camera_id,
        is_primary=bucket.is_primary,
    )
    if (
        persisted is not None
        and (norm := _normalize_relative_path(persisted)) is not None
        and norm not in claimed_paths
    ):
        return norm
    expected = timelapse_rel_path_for_run(
        gb_name,
        run.run_id,
        camera_id=bucket.camera_id,
        is_primary=bucket.is_primary,
    )
    return None if expected in claimed_paths else expected


def _match_archived_run_timelapse(
    run: LastRunSummary,
    clean_rel: str,
    *,
    gb_name: str,
    configured_cams: Sequence[ConfiguredCamera],
) -> list[TimelapseFrameInput] | None:
    """Return eligible timelapse frame inputs if ``clean_rel`` belongs to a camera in ``run``."""
    tl_map = dict(run.timelapse_paths)
    # Paths explicitly persisted under a named camera cannot be hijacked after Options reordering.
    claimed_paths = {
        norm
        for cam_id, raw_path in tl_map.items()
        if cam_id != "primary" and (norm := _normalize_relative_path(raw_path)) is not None
    }
    for bucket in group_media_by_camera(run.journal, configured_cameras=configured_cams):
        target = _archived_bucket_timelapse_path(
            run,
            bucket,
            gb_name=gb_name,
            tl_map=tl_map,
            claimed_paths=claimed_paths,
        )
        if target == clean_rel:
            frames = filter_timelapse_frames(bucket.media)
            if len(frames) >= 2:
                return frames
    return None


def _find_run_snapshots_for_timelapse(
    entry: KrautControlConfigEntry,
    clean_rel: str,
) -> tuple[str, list[TimelapseFrameInput]] | None:
    """Match a primary or per-camera ``timelapse*.gif`` request to eligible frame inputs."""
    if not _is_timelapse_filename(clean_rel):
        return None
    state = entry.runtime_data.coordinator.stored_state
    gb_name = entry_display_name(entry)
    configured_cams = resolve_configured_cameras(entry.options)
    repo = runs_of(state)
    skip_archived: LastRunSummary | None = None

    # During post-harvest Drying/Curing, active current_run_id shares its run_id and timelapse
    # path with the latest archived cultivation run; merge both journals so on-demand refreshes
    # include cultivation + post-harvest frames rather than overwriting with post-harvest only.
    if repo.current_already_archived:
        latest = repo.require_latest_archived()
        skip_archived = latest
        merged_journal = tuple(merged_active_run_journal(state))
        matched_merged = _match_archived_run_timelapse(
            replace(latest, journal=merged_journal),
            clean_rel,
            gb_name=gb_name,
            configured_cams=configured_cams,
        )
        if matched_merged is not None:
            return latest.run_id, matched_merged
        claimed_paths = {
            norm
            for cam_id, raw_path in latest.timelapse_paths
            if cam_id != "primary" and (norm := _normalize_relative_path(raw_path)) is not None
        }
        if clean_rel not in claimed_paths:
            for bucket in group_media_by_camera(merged_journal, configured_cameras=configured_cams):
                expected = timelapse_rel_path_for_run(
                    gb_name,
                    state.current_run_id,
                    camera_id=bucket.camera_id,
                    is_primary=bucket.is_primary,
                )
                if expected == clean_rel:
                    frames = filter_timelapse_frames(bucket.media)
                    if len(frames) >= 2:
                        return state.current_run_id, frames
    else:
        # Check active run first so an ongoing run gets fresh on-demand timelapse generation.
        for bucket in group_media_by_camera(
            state.current_run_journal, configured_cameras=configured_cams
        ):
            expected = timelapse_rel_path_for_run(
                gb_name,
                state.current_run_id,
                camera_id=bucket.camera_id,
                is_primary=bucket.is_primary,
            )
            if expected == clean_rel:
                frames = filter_timelapse_frames(bucket.media)
                if len(frames) >= 2:
                    return state.current_run_id, frames

    for run in repo.archived:
        if run is skip_archived:
            continue
        matched_frames = _match_archived_run_timelapse(
            run,
            clean_rel,
            gb_name=gb_name,
            configured_cams=configured_cams,
        )
        if matched_frames is not None:
            return run.run_id, matched_frames
    return None


async def _async_ensure_timelapse_safe(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_id: str,
    snapshot_rel_paths: Sequence[TimelapseInput],
    output_rel_path: str,
) -> bool:
    """Run on-demand timelapse generation, logging unexpected errors without returning 500."""
    try:
        _built_rel, rebuilt = await async_ensure_run_timelapse(
            hass,
            growbox_name=growbox_name,
            run_id=run_id,
            snapshot_rel_paths=snapshot_rel_paths,
            output_rel_path=output_rel_path,
        )
    except Exception as err:  # noqa: BLE001 - optional timelapse refresh must not 500 view
        _LOGGER.warning(
            "On-demand timelapse refresh failed for %s (%s): %s",
            run_id,
            output_rel_path,
            err,
        )
        return False
    return rebuilt


async def _async_refresh_timelapse_if_due(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    clean_rel: str,
) -> bool:
    """Build or refresh a matched timelapse GIF on demand; return False if entry unloaded."""
    if not _is_timelapse_enabled(entry):
        return True
    if _find_run_snapshots_for_timelapse(entry, clean_rel) is None:
        return True

    entry_id = entry.entry_id
    async with media_build_semaphore(hass):
        # Re-resolve after semaphore wait so unloaded/reconfigured entries skip stale builds.
        live_entry = _resolve_entry_for_widget(hass, entry_id=entry_id)
        if live_entry is None:
            return False
        if (
            not _is_timelapse_enabled(live_entry)
            or (matched := _find_run_snapshots_for_timelapse(live_entry, clean_rel)) is None
        ):
            return True
        run_id, snap_paths = matched
        rebuilt = await _async_ensure_timelapse_safe(
            hass,
            growbox_name=entry_display_name(live_entry),
            run_id=run_id,
            snapshot_rel_paths=snap_paths,
            output_rel_path=clean_rel,
        )

    final_entry = _resolve_entry_for_widget(hass, entry_id=entry_id)
    if final_entry is None:
        return False
    if rebuilt:
        final_entry.runtime_data.coordinator.async_notify_journal_updated()
    return True


class KrautControlSnapshotView(HomeAssistantView):
    """Serve saved grow-run JPEG snapshots and timelapse GIFs behind HA authentication."""

    url = f"{API_SNAPSHOTS_BASE_URL}/{{entry_id}}/{{file_path:.+}}"
    name = "api:kraut_control:snapshots"
    requires_auth = True

    async def get(
        self,
        request: web.Request,
        entry_id: str,
        file_path: str,
    ) -> web.StreamResponse:
        """Return an authenticated snapshot or timelapse belonging strictly to ``entry_id``."""
        hass: HomeAssistant = request.app[KEY_HASS]
        clean_rel = _normalize_relative_path(file_path)
        if clean_rel is None:
            return _not_found_response()

        entry = _resolve_entry_for_widget(hass, entry_id=entry_id)
        if entry is None:
            return _not_found_response()

        allowed = collect_entry_allowed_snapshot_paths(entry)
        if clean_rel not in allowed:
            return _not_found_response()

        # Lazily build or refresh stale timelapse GIFs on demand for Play Timelapse.
        if not await _async_refresh_timelapse_if_due(hass, entry, clean_rel):
            return _not_found_response()

        mime_type = _ALLOWED_MIME_BY_SUFFIX[PurePosixPath(clean_rel).suffix.lower()]
        export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
        if_none_match = _extract_if_none_match(request.headers)
        verified = await hass.async_add_executor_job(
            _verify_snapshot_file,
            export_dir,
            clean_rel,
            mime_type,
            if_none_match,
        )
        if verified is None:
            return _not_found_response()

        target_path, content_type, etag = verified
        # Timelapses regenerate in place at a stable URL, so force ETag revalidation (304 on hit);
        # immutable JPEGs can cache privately for 5 minutes.
        cache_control = (
            "private, no-cache" if content_type == "image/gif" else "private, max-age=300"
        )
        headers = {
            "Cache-Control": cache_control,
            "ETag": etag,
            "X-Content-Type-Options": "nosniff",
        }
        if target_path is None:
            return web.Response(status=304, headers=headers)
        return web.FileResponse(
            path=target_path,
            headers={
                **headers,
                "Content-Type": content_type,
                "Content-Disposition": _inline_content_disposition(clean_rel),
            },
        )
