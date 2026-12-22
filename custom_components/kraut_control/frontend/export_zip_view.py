"""Authenticated streaming ZIP export HTTP endpoint for grow runs."""

from __future__ import annotations

import asyncio
import functools
import json
import logging
import tempfile
import zipfile
from collections.abc import Mapping, Sequence
from pathlib import Path, PurePosixPath
from typing import Any, Final

from aiohttp import web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ..const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
)
from ..identifiers import entry_display_name
from ..runs.export import async_build_growbox_export, format_export_markdown
from ..runs.export_schema import ExportPayload, ExportRun
from ..runs.snapshots import async_ensure_run_timelapse, timelapse_rel_path_for_run
from .const import API_EXPORT_ZIP_BASE_URL
from .snapshots_view import (
    _find_loaded_entry,
    _normalize_relative_path,
    collect_entry_allowed_snapshot_paths,
    media_build_semaphore,
)

_LOGGER = logging.getLogger(__name__)
_STREAM_CHUNK_BYTES: Final = 64 * 1024


def _zip_build_semaphore(hass: HomeAssistant) -> asyncio.Semaphore:
    return media_build_semaphore(hass)


def _build_media_archive_plan(
    *,
    growbox_name: str,
    runs: Sequence[Mapping[str, Any]],
    allowed_paths: set[str],
    include_timelapse: bool = True,
) -> tuple[dict[str, str], list[tuple[str, str]]]:
    """Map allowed relative snapshot & timelapse paths to clean archive member names.

    Returns ``(photo_path_map, file_entries)`` where ``file_entries`` is a list of
    ``(clean_rel_path, zip_arcname)`` pairs.
    """
    multi_run = len(runs) > 1
    photo_path_map: dict[str, str] = {}
    file_entries: list[tuple[str, str]] = []
    used_arcnames: set[str] = set()

    def _register(rel_path: str, preferred_arcname: str) -> None:
        norm = _normalize_relative_path(rel_path)
        if norm is None or norm not in allowed_paths or norm in photo_path_map:
            return
        arc = preferred_arcname
        if arc in used_arcnames:
            pure = PurePosixPath(arc)
            suffix = 2
            while (
                f"{pure.parent.as_posix()}/{pure.stem}_{suffix}{pure.suffix}".lstrip("./")
                in used_arcnames
            ):
                suffix += 1
            parent_prefix = "" if pure.parent.as_posix() == "." else f"{pure.parent.as_posix()}/"
            arc = f"{parent_prefix}{pure.stem}_{suffix}{pure.suffix}"
        used_arcnames.add(arc)
        photo_path_map[norm] = arc
        file_entries.append((norm, arc))

    for run in runs:
        run_id = str(run.get("run_id") or "run")
        run_slug = slugify(run_id) or "run"
        for snap in run.get("snapshots") or ():
            rel = snap.get("file_path") if isinstance(snap, dict) else None
            if isinstance(rel, str) and rel:
                base = PurePosixPath(rel).name
                pref = f"photos/{run_slug}/{base}" if multi_run else f"photos/{base}"
                _register(rel, pref)
        for j_item in run.get("journal") or ():
            rel = j_item.get("snapshot_path") if isinstance(j_item, dict) else None
            if isinstance(rel, str) and rel:
                base = PurePosixPath(rel).name
                pref = f"photos/{run_slug}/{base}" if multi_run else f"photos/{base}"
                _register(rel, pref)

        snap_paths = [
            str(snap["file_path"])
            for snap in (run.get("snapshots") or ())
            if isinstance(snap, dict) and snap.get("file_path")
        ]
        if include_timelapse and len(snap_paths) >= 2:
            # Fall back to the deterministic run path when active-run export omits timelapse_path.
            tl_rel = str(
                run.get("timelapse_path") or timelapse_rel_path_for_run(growbox_name, run_id)
            )
            tl_arc = f"{run_slug}/timelapse.gif" if multi_run else "timelapse.gif"
            _register(tl_rel, tl_arc)

    return photo_path_map, file_entries


def _write_export_zip_to_tempfile(
    *,
    export_dir: Path,
    growbox_name: str,
    payload: ExportPayload | Mapping[str, Any],
    file_entries: list[tuple[str, str]],
) -> tuple[Path, int]:
    """Write ``report.md``, ``report.json``, and verified media files into a disk temp ZIP."""
    base_dir = export_dir.resolve()
    snapshots_root = (base_dir / SNAPSHOTS_SUBDIR_NAME).resolve()

    with tempfile.NamedTemporaryFile(
        prefix="kraut_control_export_",
        suffix=".zip",
        delete=False,
    ) as tmp:
        tmp_path = Path(tmp.name)

    try:
        existing_map: dict[str, str] = {}
        with zipfile.ZipFile(tmp_path, mode="w", allowZip64=True) as zf:
            for clean_rel, arcname in file_entries:
                raw_target = base_dir / clean_rel
                # Reject symlinks and resolved paths escaping snapshots_root before reading.
                if raw_target.is_symlink():
                    continue
                target = raw_target.resolve()
                if not target.is_relative_to(snapshots_root) or not target.is_file():
                    continue
                try:
                    # JPEGs/GIFs are already compressed; ZIP_STORED avoids wasted CPU.
                    zf.write(target, arcname=arcname, compress_type=zipfile.ZIP_STORED)
                except OSError as err:
                    _LOGGER.debug("Skipping vanished/unreadable export file %s: %s", target, err)
                    continue
                existing_map[clean_rel] = arcname

            # Sync timelapse links in Markdown strictly to GIFs actually packed into the ZIP
            filtered_runs: list[dict[str, Any]] = []
            for run in payload.get("runs") or ():
                run_copy = dict(run)
                tl = run_copy.get("timelapse_path") or timelapse_rel_path_for_run(
                    growbox_name,
                    str(run_copy.get("run_id") or "run"),
                )
                tl_norm = _normalize_relative_path(str(tl)) if tl else None
                run_copy["timelapse_path"] = (
                    tl_norm if (tl_norm is not None and tl_norm in existing_map) else None
                )
                filtered_runs.append(run_copy)
            md_payload = {**payload, "runs": filtered_runs}
            markdown_text = format_export_markdown([md_payload], photo_path_map=existing_map)
            json_text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"

            zf.writestr(
                "report.md", markdown_text.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED
            )
            zf.writestr(
                "report.json", json_text.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED
            )
        return tmp_path, tmp_path.stat().st_size
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def _read_file_chunk(path: Path, offset: int, size: int) -> bytes:
    with path.open("rb") as fh:
        fh.seek(offset)
        return fh.read(size)


def _unlink_file(path: Path) -> None:
    path.unlink(missing_ok=True)


async def _async_prepare_zip_timelapses(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    runs_list: Sequence[ExportRun],
    timelapse_enabled: bool,
) -> bool:
    """Ensure fresh timelapses for eligible runs (or strip links when disabled); returns rebuilt flag."""
    if not timelapse_enabled:
        for run in runs_list:
            run["timelapse_path"] = None
        return False
    rebuilt_any = False
    for run in runs_list:
        rel_paths = [
            str(s["file_path"])
            for s in (run.get("snapshots") or ())
            if isinstance(s, dict) and s.get("file_path")
        ]
        if len(rel_paths) < 2:
            continue
        tl_rel, rebuilt = await async_ensure_run_timelapse(
            hass,
            growbox_name=growbox_name,
            run_id=str(run.get("run_id") or "run"),
            snapshot_rel_paths=rel_paths,
        )
        if tl_rel is not None:
            run["timelapse_path"] = tl_rel
        rebuilt_any = rebuilt_any or rebuilt
    return rebuilt_any


def _build_zip_filename(
    growbox_name: str,
    runs_list: Sequence[Mapping[str, Any]],
    clean_sel: str,
) -> str:
    gb_slug = slugify(growbox_name) or "growbox"
    if len(runs_list) == 1:
        run_label = str(
            runs_list[0].get("display_name") or runs_list[0].get("run_name") or clean_sel
        )
        sel_slug = slugify(run_label) or "run"
    else:
        sel_slug = slugify(clean_sel) or "run"
    date_str = dt_util.utcnow().strftime("%Y-%m-%d")
    return f"kraut-control-{gb_slug}-{sel_slug}-{date_str}.zip"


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
        entry = _find_loaded_entry(hass, entry_id)
        if entry is None:
            return web.Response(status=404, text="Not found")

        clean_sel = run_selection.strip()
        if not clean_sel or "/" in clean_sel or "\\" in clean_sel or ".." in clean_sel:
            return web.Response(status=400, text="Invalid run selection")

        coord = entry.runtime_data.coordinator
        try:
            payload = await async_build_growbox_export(
                hass,
                entry,
                coord.stored_state,
                run_selection=clean_sel,
                include_statistics=True,
                # Avoid regenerating GIFs on download; pack any existing timelapse from disk.
                include_timelapse=False,
            )
        except KeyError:
            return web.Response(status=404, text="Run not found")

        gb_name = entry_display_name(entry)
        timelapse_enabled = bool(
            entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
        )
        runs_list = [r for r in (payload.get("runs") or ()) if isinstance(r, dict)]
        export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
        sem = _zip_build_semaphore(hass)
        rebuilt_any = False

        async with sem:
            # Generate or refresh stale timelapses inside the build semaphore (UX-06),
            # keeping include_timelapse=False above to avoid duplicate work.
            rebuilt_any = await _async_prepare_zip_timelapses(
                hass,
                growbox_name=gb_name,
                runs_list=runs_list,
                timelapse_enabled=timelapse_enabled,
            )

            allowed_paths = collect_entry_allowed_snapshot_paths(entry)
            _photo_path_map, file_entries = _build_media_archive_plan(
                growbox_name=gb_name,
                runs=runs_list,
                allowed_paths=allowed_paths,
                include_timelapse=timelapse_enabled,
            )

            build_future = hass.async_add_executor_job(
                functools.partial(
                    _write_export_zip_to_tempfile,
                    export_dir=export_dir,
                    growbox_name=gb_name,
                    payload=payload,
                    file_entries=file_entries,
                )
            )
            # Shield the executor job so a client disconnect cannot leave an orphaned temp ZIP;
            # on cancellation/error, clean up the file once the worker thread finishes.
            try:
                tmp_path, total_size = await asyncio.shield(build_future)
            except BaseException:

                def _cleanup_orphaned_zip(fut: asyncio.Future[tuple[Path, int]]) -> None:
                    if not fut.cancelled() and fut.exception() is None:
                        orphan_path, _ = fut.result()
                        hass.async_add_executor_job(_unlink_file, orphan_path)

                build_future.add_done_callback(_cleanup_orphaned_zip)
                raise

        if rebuilt_any:
            coord.async_notify_journal_updated()

        filename = _build_zip_filename(gb_name, runs_list, clean_sel)

        response = web.StreamResponse(
            status=200,
            headers={
                "Content-Type": "application/zip",
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Length": str(total_size),
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )
        try:
            await response.prepare(request)
            offset = 0
            while offset < total_size:
                chunk = await hass.async_add_executor_job(
                    _read_file_chunk,
                    tmp_path,
                    offset,
                    _STREAM_CHUNK_BYTES,
                )
                if not chunk:
                    break
                await response.write(chunk)
                offset += len(chunk)
            await response.write_eof()
            return response
        finally:
            await hass.async_add_executor_job(_unlink_file, tmp_path)
