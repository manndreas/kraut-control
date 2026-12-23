"""Authenticated HTTP endpoint serving saved grow-run snapshots and timelapses."""

from __future__ import annotations

import asyncio
from pathlib import Path, PurePosixPath
from typing import Final

from aiohttp import web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.util.hass_dict import HassKey

from ..cameras import resolve_configured_cameras
from ..const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DOMAIN,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
)
from ..identifiers import entry_display_name
from ..models import KrautControlConfigEntry
from ..runs.repository import runs_of
from ..runs.snapshots import (
    async_ensure_run_timelapse,
    filter_timelapse_snapshots,
    group_snapshots_by_camera,
    timelapse_rel_path_for_run,
)
from .const import API_SNAPSHOTS_BASE_URL
from .dashboard.common import _loaded_entries

# Cap concurrent ZIP/timelapse builds to bound executor threads and temp disk usage.
_MAX_CONCURRENT_MEDIA_BUILDS: Final = 2
_ZIP_SEMAPHORE_KEY: HassKey[asyncio.Semaphore] = HassKey(f"{DOMAIN}_export_zip_semaphore")


def media_build_semaphore(hass: HomeAssistant) -> asyncio.Semaphore:
    """Return the shared per-HA semaphore bounding concurrent ZIP and timelapse builds."""
    sem = hass.data.get(_ZIP_SEMAPHORE_KEY)
    if sem is None:
        sem = asyncio.Semaphore(_MAX_CONCURRENT_MEDIA_BUILDS)
        hass.data[_ZIP_SEMAPHORE_KEY] = sem
    return sem


_ALLOWED_MIME_BY_SUFFIX: Final[dict[str, str]] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
}


def _normalize_relative_path(raw: str) -> str | None:
    """Normalize a relative snapshot POSIX path and reject traversal or absolute paths."""
    if not raw or "\x00" in raw or "\\" in raw:
        return None
    stripped = raw.strip()
    if not stripped or stripped.startswith("/"):
        return None
    pure = PurePosixPath(stripped)
    if any(part in ("", ".", "..") for part in pure.parts):
        return None
    suffix = pure.suffix.lower()
    if suffix not in _ALLOWED_MIME_BY_SUFFIX:
        return None
    return pure.as_posix()


def collect_entry_allowed_snapshot_paths(entry: KrautControlConfigEntry) -> set[str]:
    """Return exact set of relative media paths persisted for ``entry``."""
    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    configured_cams = resolve_configured_cameras(entry.options)
    allowed: set[str] = set()

    def _add(path: str | None) -> None:
        if path and (norm := _normalize_relative_path(path)) is not None:
            allowed.add(norm)

    gb_name = entry_display_name(entry)
    for snap in state.current_run_snapshots:
        _add(snap.file_path)
    for j_entry in state.current_run_journal:
        for p in j_entry.snapshot_paths:
            _add(p)

    # Allow deterministic active-run timelapse paths for primary + every configured/historical camera.
    _add(timelapse_rel_path_for_run(gb_name, state.current_run_id))
    for bucket in group_snapshots_by_camera(
        state.current_run_snapshots, configured_cameras=configured_cams
    ):
        _add(
            timelapse_rel_path_for_run(
                gb_name,
                state.current_run_id,
                camera_id=bucket.camera_id,
                is_primary=bucket.is_primary,
            )
        )

    archived = runs_of(state).archived

    for run in archived:
        for _cam_id, tl_rel in run.timelapse_paths:
            _add(tl_rel)
        _add(timelapse_rel_path_for_run(gb_name, run.run_id))
        for bucket in group_snapshots_by_camera(run.snapshots, configured_cameras=configured_cams):
            _add(
                timelapse_rel_path_for_run(
                    gb_name,
                    run.run_id,
                    camera_id=bucket.camera_id,
                    is_primary=bucket.is_primary,
                )
            )
        for snap in run.snapshots:
            _add(snap.file_path)
        for j_entry in run.journal:
            for p in j_entry.snapshot_paths:
                _add(p)

    return allowed


def _find_loaded_entry(hass: HomeAssistant, entry_id: str) -> KrautControlConfigEntry | None:
    return next((entry for entry in _loaded_entries(hass) if entry.entry_id == entry_id), None)


def _etag_matches(if_none_match: str | None, etag: str) -> bool:
    """Return True if an RFC 9110 ``If-None-Match`` header matches ``etag``."""
    if not if_none_match:
        return False
    for raw_candidate in if_none_match.split(","):
        candidate = raw_candidate.strip()
        if candidate == "*":
            return True
        if candidate.startswith("W/"):
            candidate = candidate[2:].strip()
        if candidate == etag:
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
    base_dir = export_dir.resolve()
    snapshots_root = (base_dir / SNAPSHOTS_SUBDIR_NAME).resolve()
    raw_target = base_dir / clean_rel
    # Reject symlinks before resolving, then verify containment inside snapshots_root.
    if raw_target.is_symlink():
        return None
    target = raw_target.resolve()
    if not target.is_relative_to(snapshots_root) or not target.is_file():
        return None
    try:
        st = target.stat()
        # Nanosecond mtime + size invalidates cached timelapses regenerated in place.
        etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
        if _etag_matches(if_none_match, etag):
            return None, mime_type, etag
        return target, mime_type, etag
    except OSError:
        return None


def _find_run_snapshots_for_timelapse(
    entry: KrautControlConfigEntry,
    clean_rel: str,
) -> tuple[str, list[str]] | None:
    """Match a primary or per-camera ``timelapse*.gif`` request to eligible snapshot paths."""
    fname = PurePosixPath(clean_rel).name
    if not (
        fname == "timelapse.gif" or (fname.startswith("timelapse_") and fname.endswith(".gif"))
    ):
        return None
    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    gb_name = entry_display_name(entry)
    configured_cams = resolve_configured_cameras(entry.options)

    # Check active run first so an ongoing run gets fresh on-demand timelapse generation.
    for bucket in group_snapshots_by_camera(
        state.current_run_snapshots, configured_cameras=configured_cams
    ):
        expected = timelapse_rel_path_for_run(
            gb_name,
            state.current_run_id,
            camera_id=bucket.camera_id,
            is_primary=bucket.is_primary,
        )
        if expected == clean_rel:
            paths = filter_timelapse_snapshots(bucket.snapshots)
            if len(paths) >= 2:
                return state.current_run_id, paths

    for run in runs_of(state).archived:
        archived_tl_map = dict(run.timelapse_paths)
        for bucket in group_snapshots_by_camera(run.snapshots, configured_cameras=configured_cams):
            expected = timelapse_rel_path_for_run(
                gb_name,
                run.run_id,
                camera_id=bucket.camera_id,
                is_primary=bucket.is_primary,
            )
            persisted = (
                archived_tl_map.get(bucket.camera_id)
                if bucket.camera_id
                else archived_tl_map.get("primary")
            )
            if persisted is None and bucket.is_primary:
                persisted = archived_tl_map.get("primary") or next(
                    (p for p in archived_tl_map.values() if p.endswith("/timelapse.gif")),
                    None,
                )
            if expected == clean_rel or (
                persisted is not None and _normalize_relative_path(persisted) == clean_rel
            ):
                paths = filter_timelapse_snapshots(bucket.snapshots)
                if len(paths) >= 2:
                    return run.run_id, paths
    return None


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
        # Return uniform 404 across invalid path, unknown entry, and non-allowlisted file
        # so callers cannot probe entry IDs or filesystem layout.
        clean_rel = _normalize_relative_path(file_path)
        if clean_rel is None:
            return web.Response(status=404, text="Not found")

        entry = _find_loaded_entry(hass, entry_id)
        if entry is None:
            return web.Response(status=404, text="Not found")

        allowed = collect_entry_allowed_snapshot_paths(entry)
        if clean_rel not in allowed:
            return web.Response(status=404, text="Not found")

        # Lazily build or refresh stale timelapse GIFs on demand for Play Timelapse.
        if bool(entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)):
            matched = _find_run_snapshots_for_timelapse(entry, clean_rel)
            if matched is not None:
                run_id, snap_paths = matched
                gb_name = entry_display_name(entry)
                async with media_build_semaphore(hass):
                    _built_rel, rebuilt = await async_ensure_run_timelapse(
                        hass,
                        growbox_name=gb_name,
                        run_id=run_id,
                        snapshot_rel_paths=snap_paths,
                        output_rel_path=clean_rel,
                    )
                if rebuilt:
                    entry.runtime_data.coordinator.async_notify_journal_updated()

        mime_type = _ALLOWED_MIME_BY_SUFFIX[PurePosixPath(clean_rel).suffix.lower()]
        export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
        if_none_match = request.headers.get("If-None-Match")
        verified = await hass.async_add_executor_job(
            _verify_snapshot_file,
            export_dir,
            clean_rel,
            mime_type,
            if_none_match,
        )
        if verified is None:
            return web.Response(status=404, text="Not found")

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
            headers={**headers, "Content-Type": content_type},
        )
