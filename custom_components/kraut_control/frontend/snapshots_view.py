"""Authenticated HTTP endpoint serving saved grow-run snapshots and timelapses."""

from __future__ import annotations

import asyncio
from pathlib import Path, PurePosixPath
from typing import Final

from aiohttp import web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.util import slugify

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
from ..runs.snapshots import async_ensure_run_timelapse, timelapse_rel_path_for_run
from .const import API_SNAPSHOTS_BASE_URL

# Cap concurrent ZIP/timelapse builds to bound executor threads and temp disk usage.
_MAX_CONCURRENT_MEDIA_BUILDS: Final = 2
_ZIP_SEMAPHORE_KEY: Final = f"{DOMAIN}_export_zip_semaphore"


def media_build_semaphore(hass: HomeAssistant) -> asyncio.Semaphore:
    """Return the shared per-HA semaphore bounding concurrent ZIP and timelapse builds."""
    sem = hass.data.get(_ZIP_SEMAPHORE_KEY)
    if not isinstance(sem, asyncio.Semaphore):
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
    allowed: set[str] = set()

    def _add(path: str | None) -> None:
        if path and (norm := _normalize_relative_path(path)) is not None:
            allowed.add(norm)

    for snap in state.current_run_snapshots:
        _add(snap.file_path)
    for j_entry in state.current_run_journal:
        _add(j_entry.snapshot_path)

    # Allow the deterministic active-run timelapse path even if not stored on state.
    gb_name = entry_display_name(entry)
    gb_slug = slugify(gb_name) or "growbox"
    cur_run_slug = slugify(state.current_run_id) or "run"
    _add(f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{cur_run_slug}/timelapse.gif")

    archived = runs_of(state).archived

    for run in archived:
        _add(run.timelapse_path)
        run_slug = slugify(run.run_id) or "run"
        _add(f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{run_slug}/timelapse.gif")
        for snap in run.snapshots:
            _add(snap.file_path)
        for j_entry in run.journal:
            _add(j_entry.snapshot_path)

    return allowed


def _find_loaded_entry(hass: HomeAssistant, entry_id: str) -> KrautControlConfigEntry | None:
    for entry in hass.config_entries.async_entries(DOMAIN):
        if (
            entry.entry_id == entry_id
            and entry.state is ConfigEntryState.LOADED
            and entry.disabled_by is None
            and getattr(entry, "runtime_data", None) is not None
        ):
            return entry
    return None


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


def _read_verified_snapshot_file(
    export_dir: Path,
    clean_rel: str,
    mime_type: str,
    if_none_match: str | None = None,
) -> tuple[bytes | None, str, str] | None:
    """Resolve ``clean_rel`` strictly inside ``export_dir/snapshots`` and read bytes + ETag.

    When ``if_none_match`` matches the current file ``ETag``, returns ``(None, mime_type, etag)``
    without reading the file contents from disk.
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
        return target.read_bytes(), mime_type, etag
    except OSError:
        return None


def _find_run_snapshots_for_timelapse(
    entry: KrautControlConfigEntry,
    clean_rel: str,
) -> tuple[str, list[str]] | None:
    """Match a ``timelapse.gif`` request to its run_id and snapshot paths, if eligible."""
    if PurePosixPath(clean_rel).name != "timelapse.gif":
        return None
    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    gb_name = entry_display_name(entry)

    # Check active run first so an ongoing run gets fresh on-demand timelapse generation.
    if timelapse_rel_path_for_run(gb_name, state.current_run_id) == clean_rel:
        paths = [snap.file_path for snap in state.current_run_snapshots if snap.file_path]
        if len(paths) >= 2:
            return state.current_run_id, paths

    for run in runs_of(state).archived:
        if timelapse_rel_path_for_run(gb_name, run.run_id) == clean_rel or (
            run.timelapse_path and _normalize_relative_path(run.timelapse_path) == clean_rel
        ):
            paths = [snap.file_path for snap in run.snapshots if snap.file_path]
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
    ) -> web.Response:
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

        # Lazily build or refresh stale timelapse GIFs on demand for Play Timelapse (UX-06).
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
        loaded = await hass.async_add_executor_job(
            _read_verified_snapshot_file,
            export_dir,
            clean_rel,
            mime_type,
            if_none_match,
        )
        if loaded is None:
            return web.Response(status=404, text="Not found")

        data, content_type, etag = loaded
        headers = {
            # private prevents shared/proxy caching of HA-authenticated media.
            "Cache-Control": "private, max-age=300",
            "ETag": etag,
            "X-Content-Type-Options": "nosniff",
        }
        if data is None:
            return web.Response(status=304, headers=headers)
        return web.Response(
            body=data,
            content_type=content_type,
            headers=headers,
        )
