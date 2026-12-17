"""Authenticated streaming ZIP export HTTP endpoint for grow runs (W-25)."""

from __future__ import annotations

import json
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any, Final

from aiohttp import web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ..const import (
    API_EXPORT_ZIP_BASE_URL,
    DEFAULT_NAME,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
)
from ..export import async_build_growbox_export, format_export_markdown
from ..snapshots import timelapse_rel_path_for_run
from .snapshots_view import (
    _find_loaded_entry,
    _normalize_relative_path,
    collect_entry_allowed_snapshot_paths,
)

_STREAM_CHUNK_BYTES: Final = 64 * 1024


def _build_media_archive_plan(
    *,
    growbox_name: str,
    runs: list[dict[str, Any]],
    allowed_paths: set[str],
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

        tl_rel = str(run.get("timelapse_path") or timelapse_rel_path_for_run(growbox_name, run_id))
        tl_arc = f"{run_slug}/timelapse.gif" if multi_run else "timelapse.gif"
        _register(tl_rel, tl_arc)

    return photo_path_map, file_entries


def _write_export_zip_to_tempfile(
    *,
    export_dir: Path,
    growbox_name: str,
    payload: dict[str, Any],
    file_entries: list[tuple[str, str]],
) -> tuple[Path, int]:
    """Write ``report.md``, ``report.json``, and verified media files into a disk temp ZIP."""
    base_dir = export_dir.resolve()
    snapshots_root = (base_dir / SNAPSHOTS_SUBDIR_NAME).resolve()

    verified_files: list[tuple[Path, str]] = []
    existing_map: dict[str, str] = {}
    for clean_rel, arcname in file_entries:
        target = (base_dir / clean_rel).resolve()
        if target.is_relative_to(snapshots_root) and target.is_file():
            verified_files.append((target, arcname))
            existing_map[clean_rel] = arcname

    # Sync timelapse links in Markdown strictly to GIFs actually packed into the ZIP
    filtered_runs: list[dict[str, Any]] = []
    for run in payload.get("runs") or ():
        run_copy = dict(run)
        tl = run_copy.get("timelapse_path") or timelapse_rel_path_for_run(
            growbox_name,
            str(run_copy.get("run_id") or "run"),
        )
        run_copy["timelapse_path"] = tl if tl in existing_map else None
        filtered_runs.append(run_copy)
    md_payload = {**payload, "runs": filtered_runs}
    markdown_text = format_export_markdown([md_payload], photo_path_map=existing_map)
    json_text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"

    with tempfile.NamedTemporaryFile(
        prefix="kraut_control_export_",
        suffix=".zip",
        delete=False,
    ) as tmp:
        tmp_path = Path(tmp.name)

    try:
        with zipfile.ZipFile(tmp_path, mode="w", allowZip64=True) as zf:
            zf.writestr(
                "report.md", markdown_text.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED
            )
            zf.writestr(
                "report.json", json_text.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED
            )
            for target, arcname in verified_files:
                zf.write(target, arcname=arcname, compress_type=zipfile.ZIP_STORED)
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
                include_timelapse=False,
            )
        except KeyError:
            return web.Response(status=404, text="Run not found")

        gb_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        allowed_paths = collect_entry_allowed_snapshot_paths(entry)
        runs_list = [r for r in (payload.get("runs") or ()) if isinstance(r, dict)]
        _photo_path_map, file_entries = _build_media_archive_plan(
            growbox_name=gb_name,
            runs=runs_list,
            allowed_paths=allowed_paths,
        )

        export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
        tmp_path, total_size = await hass.async_add_executor_job(
            lambda: _write_export_zip_to_tempfile(
                export_dir=export_dir,
                growbox_name=gb_name,
                payload=payload,
                file_entries=file_entries,
            )
        )

        gb_slug = slugify(gb_name) or "growbox"
        sel_slug = slugify(clean_sel) or "run"
        date_str = dt_util.utcnow().strftime("%Y-%m-%d")
        filename = f"kraut-control-{gb_slug}-{sel_slug}-{date_str}.zip"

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
