"""Authenticated streaming ZIP export HTTP endpoint for grow runs."""

from __future__ import annotations

import asyncio
import functools
import logging
import os as os  # Kept available for tests patching export_zip_view.os.open
import re
import stat
from collections.abc import Mapping, Sequence
from pathlib import Path, PurePosixPath
from typing import BinaryIO, Final

from aiohttp import web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ..cameras import ConfiguredCamera, resolve_configured_cameras
from ..const import (
    EXPORT_DIR_NAME,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
)
from ..i18n import normalize_language, t
from ..identifiers import entry_display_name
from ..runs.export import (
    async_attach_export_timelapses,
    async_build_growbox_export,
)
from ..runs.export_schema import ExportPayload, ExportRun, ExportStatisticsResolution
from .const import API_EXPORT_ZIP_BASE_URL
from .entry_lookup import _resolve_entry_for_widget
from .export_zip_archive import (
    _STREAM_CHUNK_BYTES as _STREAM_CHUNK_BYTES,
)
from .export_zip_archive import (
    _TMP_SUBDIR_NAME as _TMP_SUBDIR_NAME,
)
from .export_zip_archive import (
    _TMP_ZIP_PREFIX as _TMP_ZIP_PREFIX,
)
from .export_zip_archive import (
    _build_filtered_runs_for_markdown as _build_filtered_runs_for_markdown,
)
from .export_zip_archive import (
    _build_media_archive_plan as _build_media_archive_plan,
)
from .export_zip_archive import (
    _ensure_staging_tmp_dir as _ensure_staging_tmp_dir,
)
from .export_zip_archive import (
    _extract_run_mappings as _extract_run_mappings,
)
from .export_zip_archive import (
    _filter_journal_for_markdown as _filter_journal_for_markdown,
)
from .export_zip_archive import (
    _filter_snapshots_for_markdown as _filter_snapshots_for_markdown,
)
from .export_zip_archive import (
    _is_multi_camera_run as _is_multi_camera_run,
)
from .export_zip_archive import (
    _journal_item_snapshot_paths as _journal_item_snapshot_paths,
)
from .export_zip_archive import (
    _open_verified_snapshot_fd as _open_verified_snapshot_fd,
)
from .export_zip_archive import (
    _pack_media_entries as _pack_media_entries,
)
from .export_zip_archive import (
    _pack_single_media_file as _pack_single_media_file,
)
from .export_zip_archive import (
    _plan_run_media_entries as _plan_run_media_entries,
)
from .export_zip_archive import (
    _resolve_run_timelapse_archive_entries as _resolve_run_timelapse_archive_entries,
)
from .export_zip_archive import (
    _run_id_str as _run_id_str,
)
from .export_zip_archive import (
    _safe_slug as _safe_slug,
)
from .export_zip_archive import (
    _safe_unlink as _safe_unlink,
)
from .export_zip_archive import (
    _snapshot_zip_arcname as _snapshot_zip_arcname,
)
from .export_zip_archive import (
    _unique_arcname as _unique_arcname,
)
from .export_zip_archive import (
    _validate_zip_arcname as _validate_zip_arcname,
)
from .export_zip_archive import (
    _write_climate_csvs as _write_climate_csvs,
)
from .export_zip_archive import (
    _write_export_zip_to_tempfile as _write_export_zip_to_tempfile,
)
from .export_zip_archive import (
    _zip_date_time as _zip_date_time,
)
from .export_zip_archive import (
    _zip_info_from_stat as _zip_info_from_stat,
)
from .snapshots_view import (
    _has_symlink_component as _has_symlink_component,
)
from .snapshots_view import (
    _is_timelapse_enabled,
    collect_entry_allowed_snapshot_paths,
    media_build_semaphore,
)

_LOGGER: Final = logging.getLogger(__name__)
_SAFE_DISPOSITION_RE: Final = re.compile(r"[^A-Za-z0-9._-]+")


def _error_response(status: int, text: str) -> web.Response:
    """Return a non-cacheable, nosniff plain-text error response."""
    return web.Response(
        status=status,
        text=text,
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _attachment_content_disposition(filename: str) -> str:
    """Return a header-safe attachment ``Content-Disposition`` value for ``filename``."""
    safe_name = _SAFE_DISPOSITION_RE.sub("_", PurePosixPath(filename).name)
    return f'attachment; filename="{safe_name}"'


def _try_unlink_stale_temp_zip(item: Path) -> bool:
    """Unlink one regular stale export temp ZIP, returning True when actually removed."""
    if not item.name.startswith(_TMP_ZIP_PREFIX) or item.suffix != ".zip":
        return False
    try:
        # Use lstat + S_ISREG in one syscall so symlinks, dirs, and FIFOs are never unlinked.
        if not stat.S_ISREG(item.stat(follow_symlinks=False).st_mode):
            return False
        item.unlink()
    except FileNotFoundError:
        return False
    except OSError:
        _LOGGER.debug("Failed removing stale export temp file %s", item)
        return False
    return True


def cleanup_stale_export_temp_files(export_dir: Path) -> int:
    """Remove leftover temporary ZIP files from ``<export_dir>/.tmp/`` after abrupt restarts."""
    tmp_dir = export_dir / _TMP_SUBDIR_NAME
    try:
        if not stat.S_ISDIR(tmp_dir.stat(follow_symlinks=False).st_mode):
            return 0
        entries = list(tmp_dir.iterdir())
    except OSError:
        return 0
    return sum(1 for item in entries if _try_unlink_stale_temp_zip(item))


async def async_cleanup_stale_export_temp_files(hass: HomeAssistant) -> int:
    """Clean up stale temporary ZIP archives off the event loop during startup."""
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    return await hass.async_add_executor_job(cleanup_stale_export_temp_files, export_dir)


def _open_binary_read(path: Path) -> BinaryIO:
    """Open ``path`` for binary reading inside an executor thread."""
    return path.open("rb")


def _close_and_unlink(fh: BinaryIO | None, path: Path) -> None:
    """Close an optional file handle and unlink the staged temp ZIP."""
    try:
        if fh is not None:
            fh.close()
    except OSError as err:
        _LOGGER.debug("Failed closing export temp ZIP %s: %s", path, err)
    finally:
        _safe_unlink(path)


def _first_nonempty_str(*candidates: object) -> str:
    """Return the first non-empty trimmed string among ``candidates``, or ``""``."""
    for candidate in candidates:
        if isinstance(candidate, str) and (stripped := candidate.strip()):
            return stripped
    return ""


def _build_zip_filename(
    growbox_name: str,
    runs_list: Sequence[Mapping[str, object]],
    clean_sel: str,
) -> str:
    gb_slug = _safe_slug(growbox_name, fallback="growbox")
    if len(runs_list) == 1:
        run_label = _first_nonempty_str(
            runs_list[0].get("display_name"),
            runs_list[0].get("run_name"),
            clean_sel,
        )
        sel_slug = _safe_slug(run_label, fallback="run")
    else:
        sel_slug = _safe_slug(clean_sel, fallback="run")
    date_str = dt_util.utcnow().strftime("%Y-%m-%d")
    return f"kraut-control-{gb_slug}-{sel_slug}-{date_str}.zip"


def _validate_run_selection(run_selection: str) -> str | None:
    """Normalize and validate a URL ``run_selection`` path segment."""
    clean_sel = run_selection.strip()
    if (
        not clean_sel
        or clean_sel == "."
        or "/" in clean_sel
        or "\\" in clean_sel
        or ".." in clean_sel
        or any(ord(ch) < 32 or ord(ch) == 127 for ch in clean_sel)
    ):
        return None
    return clean_sel


def _parse_statistics_resolution(request: web.Request) -> ExportStatisticsResolution | None:
    """Parse optional ``?resolution=`` query param into ``"hour"`` or ``"day"``."""
    raw_query: object = getattr(request, "query", None)
    if not isinstance(raw_query, Mapping):
        return STATISTICS_RESOLUTION_HOUR
    raw_value = raw_query.get("resolution")
    if raw_value is None:
        return STATISTICS_RESOLUTION_HOUR
    normalized = str(raw_value).strip().lower()
    if normalized == STATISTICS_RESOLUTION_HOUR:
        return STATISTICS_RESOLUTION_HOUR
    if normalized == STATISTICS_RESOLUTION_DAY:
        return STATISTICS_RESOLUTION_DAY
    return None


async def _async_attach_timelapses_safe(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    selected_runs: Sequence[ExportRun],
    configured_cameras: Sequence[ConfiguredCamera],
    timelapse_enabled: bool,
) -> bool:
    """Refresh export timelapses, logging unexpected errors without aborting ZIP export."""
    try:
        return await async_attach_export_timelapses(
            hass,
            growbox_name=growbox_name,
            selected_runs=selected_runs,
            configured_cameras=configured_cameras,
            ensure_fresh=True,
            timelapse_enabled=timelapse_enabled,
        )
    except Exception as err:  # noqa: BLE001 - optional timelapse refresh must not abort ZIP export
        _LOGGER.warning("Export ZIP timelapse refresh failed for %s: %s", growbox_name, err)
        return False


def _schedule_orphan_zip_cleanup(
    hass: HomeAssistant,
    build_future: asyncio.Future[tuple[Path, int]],
) -> None:
    """Unlink a temp ZIP once a shielded executor build finishes after cancellation/error."""

    def _cleanup_orphaned_zip(fut: asyncio.Future[tuple[Path, int]]) -> None:
        if not fut.cancelled() and fut.exception() is None:
            orphan_path, _ = fut.result()
            _ = hass.async_add_executor_job(_safe_unlink, orphan_path)

    build_future.add_done_callback(_cleanup_orphaned_zip)


async def _async_build_export_zip_file(
    hass: HomeAssistant,
    *,
    export_dir: Path,
    growbox_name: str,
    payload: ExportPayload,
    file_entries: list[tuple[str, str]],
) -> tuple[Path, int]:
    """Run ``_write_export_zip_to_tempfile`` off the event loop with orphan cleanup on cancel."""
    build_future = hass.async_add_executor_job(
        functools.partial(
            _write_export_zip_to_tempfile,
            export_dir=export_dir,
            growbox_name=growbox_name,
            payload=payload,
            file_entries=file_entries,
            local_tz=dt_util.get_default_time_zone(),
        )
    )
    # Shield the executor job so a client disconnect cannot leave an orphaned temp ZIP;
    # on cancellation/error, clean up the file once the worker thread finishes.
    try:
        return await asyncio.shield(build_future)
    except BaseException:
        _schedule_orphan_zip_cleanup(hass, build_future)
        raise


async def _async_build_archive_under_semaphore(
    hass: HomeAssistant,
    *,
    entry_id: str,
    payload: ExportPayload,
) -> tuple[Path, int, str, bool] | None:
    """Refresh timelapses and stage the export ZIP inside ``media_build_semaphore``."""
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    runs_list = payload["runs"]
    async with media_build_semaphore(hass):
        # Re-resolve after semaphore wait so unloaded/reconfigured entries skip stale builds.
        live_entry = _resolve_entry_for_widget(hass, entry_id=entry_id)
        if live_entry is None:
            return None
        gb_name = entry_display_name(live_entry)
        timelapse_enabled = _is_timelapse_enabled(live_entry)
        configured_cams = resolve_configured_cameras(live_entry.options)
        rebuilt_any = await _async_attach_timelapses_safe(
            hass,
            growbox_name=gb_name,
            selected_runs=runs_list,
            configured_cameras=configured_cams,
            timelapse_enabled=timelapse_enabled,
        )
        # Re-resolve after timelapse refresh in case the entry unloaded mid-build.
        live_entry = _resolve_entry_for_widget(hass, entry_id=entry_id)
        if live_entry is None:
            return None
        gb_name = entry_display_name(live_entry)
        timelapse_enabled = _is_timelapse_enabled(live_entry)
        configured_cams = resolve_configured_cameras(live_entry.options)
        allowed_paths = collect_entry_allowed_snapshot_paths(live_entry)
        file_entries = _build_media_archive_plan(
            growbox_name=gb_name,
            runs=runs_list,
            allowed_paths=allowed_paths,
            include_timelapse=timelapse_enabled,
            configured_cameras=configured_cams,
        )
        tmp_path, total_size = await _async_build_export_zip_file(
            hass,
            export_dir=export_dir,
            growbox_name=gb_name,
            payload=payload,
            file_entries=file_entries,
        )
    return tmp_path, total_size, gb_name, rebuilt_any


def _schedule_orphan_open_cleanup(
    hass: HomeAssistant,
    open_future: asyncio.Future[BinaryIO],
    tmp_path: Path,
) -> None:
    """Close any opened handle and unlink ``tmp_path`` once a pending executor open finishes."""

    def _on_open_done(fut: asyncio.Future[BinaryIO]) -> None:
        opened_fh = fut.result() if not fut.cancelled() and fut.exception() is None else None
        _ = hass.async_add_executor_job(_close_and_unlink, opened_fh, tmp_path)

    open_future.add_done_callback(_on_open_done)


def _recover_open_handle_or_defer_cleanup(
    hass: HomeAssistant,
    open_future: asyncio.Future[BinaryIO],
    tmp_path: Path,
) -> tuple[BinaryIO | None, bool]:
    """Recover an already-opened handle for immediate cleanup, or defer until open finishes."""
    if not open_future.done():
        _schedule_orphan_open_cleanup(hass, open_future, tmp_path)
        return None, True
    if not open_future.cancelled() and open_future.exception() is None:
        return open_future.result(), False
    return None, False


def _schedule_deferred_close_cleanup(
    hass: HomeAssistant,
    read_future: asyncio.Future[bytes],
    fh: BinaryIO,
    tmp_path: Path,
) -> None:
    """Close ``fh`` and unlink ``tmp_path`` only after an in-flight executor read completes."""

    def _on_read_done(fut: asyncio.Future[bytes]) -> None:
        if not fut.cancelled():
            # Retrieve any executor read error so asyncio never logs an unretrieved exception.
            fut.exception()
        _ = hass.async_add_executor_job(_close_and_unlink, fh, tmp_path)

    read_future.add_done_callback(_on_read_done)


async def _async_stream_zip_file(
    hass: HomeAssistant,
    request: web.Request,
    *,
    tmp_path: Path,
    total_size: int,
    filename: str,
) -> web.StreamResponse:
    """Stream ``tmp_path`` in 256 KB chunks and always close + unlink the staged temp ZIP."""
    fh: BinaryIO | None = None
    deferred_cleanup = False
    try:
        response = web.StreamResponse(
            status=200,
            headers={
                "Content-Type": "application/zip",
                "Content-Disposition": _attachment_content_disposition(filename),
                "Content-Length": str(total_size),
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )
        await response.prepare(request)
        open_future = hass.async_add_executor_job(_open_binary_read, tmp_path)
        try:
            fh = await asyncio.shield(open_future)
        except BaseException:
            fh, deferred_cleanup = _recover_open_handle_or_defer_cleanup(
                hass, open_future, tmp_path
            )
            raise
        while True:
            read_future = hass.async_add_executor_job(fh.read, _STREAM_CHUNK_BYTES)
            try:
                chunk = await asyncio.shield(read_future)
            except BaseException:
                if not read_future.done():
                    deferred_cleanup = True
                    _schedule_deferred_close_cleanup(hass, read_future, fh, tmp_path)
                raise
            if not chunk:
                break
            await response.write(chunk)
        await response.write_eof()
        return response
    finally:
        if not deferred_cleanup:
            # Shield cleanup so client disconnects/task cancellation still close and unlink.
            await asyncio.shield(hass.async_add_executor_job(_close_and_unlink, fh, tmp_path))


async def _async_finalize_and_stream_zip(
    hass: HomeAssistant,
    request: web.Request,
    *,
    entry_id: str,
    lang: str,
    tmp_path: Path,
    total_size: int,
    gb_name: str,
    runs_list: Sequence[Mapping[str, object]],
    clean_sel: str,
    rebuilt_any: bool,
) -> web.StreamResponse:
    """Verify the entry is still loaded, notify if needed, and stream ``tmp_path`` safely."""
    handed_off = False
    try:
        final_entry = _resolve_entry_for_widget(hass, entry_id=entry_id)
        if final_entry is None:
            return _error_response(404, t(lang, "backend_widgets.errors.not_found"))
        if rebuilt_any:
            final_entry.runtime_data.coordinator.async_notify_journal_updated()
        filename = _build_zip_filename(gb_name, runs_list, clean_sel)
        handed_off = True
        return await _async_stream_zip_file(
            hass,
            request,
            tmp_path=tmp_path,
            total_size=total_size,
            filename=filename,
        )
    finally:
        if not handed_off:
            await asyncio.shield(hass.async_add_executor_job(_safe_unlink, tmp_path))


class KrautControlExportZipView(HomeAssistantView):
    """Stream an authenticated ZIP bundle (Markdown, JSON, photos, existing timelapse)."""

    url = f"{API_EXPORT_ZIP_BASE_URL}/{{entry_id}}/{{run_selection}}"
    name = "api:kraut_control:export_zip"
    requires_auth = True

    async def get(
        self,
        request: web.Request,
        entry_id: str,
        run_selection: str,
    ) -> web.StreamResponse:
        """Build and stream a ZIP export archive from a temporary file on disk."""
        hass: HomeAssistant = request.app[KEY_HASS]
        lang = normalize_language(getattr(hass.config, "language", "en"))
        entry = _resolve_entry_for_widget(hass, entry_id=entry_id)
        if entry is None:
            return _error_response(404, t(lang, "backend_widgets.errors.not_found"))

        clean_sel = _validate_run_selection(run_selection)
        if clean_sel is None:
            return _error_response(400, t(lang, "backend_widgets.errors.invalid_run_selection"))

        resolution = _parse_statistics_resolution(request)
        if resolution is None:
            return _error_response(
                400,
                t(lang, "backend_widgets.errors.invalid_statistics_resolution"),
            )

        try:
            payload = await async_build_growbox_export(
                hass,
                entry,
                entry.runtime_data.coordinator.stored_state,
                run_selection=clean_sel,
                include_statistics=True,
                statistics_resolution=resolution,
                # Avoid regenerating GIFs on download; refresh them under the build semaphore.
                include_timelapse=False,
            )
        except KeyError:
            return _error_response(404, t(lang, "backend_widgets.errors.run_not_found"))

        built = await _async_build_archive_under_semaphore(
            hass,
            entry_id=entry_id,
            payload=payload,
        )
        if built is None:
            return _error_response(404, t(lang, "backend_widgets.errors.not_found"))

        tmp_path, total_size, gb_name, rebuilt_any = built
        return await _async_finalize_and_stream_zip(
            hass,
            request,
            entry_id=entry_id,
            lang=lang,
            tmp_path=tmp_path,
            total_size=total_size,
            gb_name=gb_name,
            runs_list=payload["runs"],
            clean_sel=clean_sel,
            rebuilt_any=rebuilt_any,
        )
