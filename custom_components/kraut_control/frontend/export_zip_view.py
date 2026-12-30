"""Authenticated streaming ZIP export HTTP endpoint for grow runs."""

from __future__ import annotations

import asyncio
import functools
import json
import logging
import os
import re
import shutil
import stat
import tempfile
import zipfile
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, tzinfo
from pathlib import Path, PurePosixPath
from typing import BinaryIO, Final

from aiohttp import web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ..cameras import ConfiguredCamera, camera_slug, resolve_configured_cameras
from ..const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    EXPORT_DIR_NAME,
    SNAPSHOTS_SUBDIR_NAME,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
)
from ..i18n import normalize_language, t
from ..identifiers import entry_display_name
from ..models import KrautControlConfigEntry
from ..runs.export import (
    async_attach_export_timelapses,
    async_build_growbox_export,
    format_climate_csv,
    format_export_markdown,
)
from ..runs.export_schema import ExportPayload, ExportRun, ExportStatisticsResolution
from ..runs.snapshot_service import find_persisted_archived_timelapse
from ..runs.snapshots import (
    group_snapshot_paths_by_camera,
    timelapse_rel_path_for_run,
)
from .const import API_EXPORT_ZIP_BASE_URL
from .dashboard.common import _resolve_entry_for_widget
from .snapshots_view import (
    _has_symlink_component,
    _normalize_relative_path,
    collect_entry_allowed_snapshot_paths,
    media_build_semaphore,
)

_LOGGER: Final = logging.getLogger(__name__)
_STREAM_CHUNK_BYTES: Final = 256 * 1024
_TMP_SUBDIR_NAME: Final = ".tmp"
_TMP_ZIP_PREFIX: Final = "kraut_control_export_"
_SAFE_DISPOSITION_RE: Final = re.compile(r"[^A-Za-z0-9._-]+")
# O_NOFOLLOW closes leaf symlink races; O_NONBLOCK prevents hanging executor threads on FIFOs.
_OPEN_FLAGS: Final = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
_RESERVED_ZIP_ARCNAMES: Final[frozenset[str]] = frozenset(
    {"report.md", "report.json", "climate.csv"}
)
_MIN_ZIP_DATE_TIME: Final = (1980, 1, 1, 0, 0, 0)
_MAX_ZIP_DATE_TIME: Final = (2107, 12, 31, 23, 59, 59)


def _safe_slug(value: str, *, fallback: str) -> str:
    """Return a non-empty HA slug for path/filename segments, handling HA's ``"unknown"`` sentinel."""
    stripped = value.strip()
    if not stripped:
        return fallback
    normalized = slugify(stripped)
    # HA slugify() returns "unknown" when no slug characters exist (e.g. emoji/punctuation);
    # probe with a suffix so a literal "unknown" does not collapse to the fallback.
    if not normalized or (normalized == "unknown" and slugify(f"{stripped}_x") == "x"):
        return fallback
    return normalized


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


def _is_timelapse_enabled(entry: KrautControlConfigEntry) -> bool:
    """Return True when automatic/export timelapse generation is enabled for ``entry``."""
    return bool(entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF))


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


def _extract_run_mappings(raw_items: object) -> list[Mapping[str, object]]:
    """Return mapping items from a raw sequence field, ignoring invalid container types."""
    if not isinstance(raw_items, Sequence) or isinstance(raw_items, (str, bytes, bytearray)):
        return []
    return [item for item in raw_items if isinstance(item, Mapping)]


def _run_id_str(run: Mapping[str, object]) -> str:
    """Return a non-empty run identifier string for ``run``, defaulting to ``"run"``."""
    raw = run.get("run_id")
    if isinstance(raw, str) and (stripped := raw.strip()):
        return stripped
    return "run"


def _journal_item_snapshot_paths(j_item: Mapping[str, object]) -> list[str]:
    raw_list = j_item.get("snapshot_paths")
    if isinstance(raw_list, (list, tuple)):
        return [p for p in raw_list if isinstance(p, str) and p.strip()]
    return []


def _snapshot_zip_arcname(
    *,
    rel: str,
    raw_cam: object,
    run_slug: str,
    multi_run: bool,
    multi_cam_run: bool,
) -> str:
    base = PurePosixPath(rel.strip()).name
    cam_folder = camera_slug(raw_cam) if isinstance(raw_cam, str) and raw_cam.strip() else "primary"
    if multi_run and multi_cam_run:
        return f"photos/{run_slug}/{cam_folder}/{base}"
    if multi_run:
        return f"photos/{run_slug}/{base}"
    if multi_cam_run:
        return f"photos/{cam_folder}/{base}"
    return f"photos/{base}"


def _resolve_run_timelapse_archive_entries(
    *,
    growbox_name: str,
    run: Mapping[str, object],
    run_id: str,
    run_slug: str,
    snaps: Sequence[Mapping[str, object]],
    multi_run: bool,
    configured_cameras: Sequence[ConfiguredCamera],
) -> list[tuple[str, str]]:
    groups = group_snapshot_paths_by_camera(snaps, configured_cameras=configured_cameras)
    raw_tl_map = run.get("timelapse_paths")
    tl_paths_map: dict[str, object] | None = (
        {k: v for k, v in raw_tl_map.items() if isinstance(k, str)}
        if isinstance(raw_tl_map, Mapping)
        else None
    )
    entries: list[tuple[str, str]] = []
    for cam_id, is_primary, rel_paths in groups:
        if len(rel_paths) < 2:
            continue
        mapped = (
            find_persisted_archived_timelapse(
                tl_paths_map,
                effective_cam_id=cam_id,
                is_primary=is_primary,
            )
            if tl_paths_map is not None
            else None
        )
        mapped_norm = _normalize_relative_path(mapped) if mapped is not None else None
        tl_rel = mapped_norm or timelapse_rel_path_for_run(
            growbox_name, run_id, camera_id=cam_id, is_primary=is_primary
        )
        if is_primary:
            tl_arc = f"{run_slug}/timelapse.gif" if multi_run else "timelapse.gif"
        else:
            cslug = camera_slug(cam_id) if cam_id is not None else "camera"
            tl_arc = f"{run_slug}/timelapse_{cslug}.gif" if multi_run else f"timelapse_{cslug}.gif"
        entries.append((tl_rel, tl_arc))
    return entries


def _unique_arcname(preferred_arcname: str, used_arcnames: set[str]) -> str:
    """Return ``preferred_arcname`` or a collision-free ``<stem>_N<suffix>`` variant."""
    if preferred_arcname not in used_arcnames:
        return preferred_arcname
    pure = PurePosixPath(preferred_arcname)
    parent_posix = pure.parent.as_posix()
    parent_prefix = "" if parent_posix == "." else f"{parent_posix}/"
    suffix = 2
    while (candidate := f"{parent_prefix}{pure.stem}_{suffix}{pure.suffix}") in used_arcnames:
        suffix += 1
    return candidate


def _is_multi_camera_run(snaps: Sequence[Mapping[str, object]]) -> bool:
    """Return True when camera-sourced snapshots in a run span more than one camera."""
    distinct_cams = {
        raw_cam.strip() if isinstance(raw_cam := snap.get("camera_id"), str) else ""
        for snap in snaps
        if isinstance(snap.get("file_path"), str)
        and snap.get("file_path")
        and snap.get("source") in (None, "camera")
    }
    return len(distinct_cams) > 1


def _plan_run_media_entries(
    *,
    growbox_name: str,
    run: Mapping[str, object],
    multi_run: bool,
    include_timelapse: bool,
    configured_cameras: Sequence[ConfiguredCamera],
) -> list[tuple[str, str]]:
    """Return candidate ``(raw_rel_path, preferred_arcname)`` pairs for one run."""
    run_id = _run_id_str(run)
    run_slug = _safe_slug(run_id, fallback="run")
    snaps = _extract_run_mappings(run.get("snapshots"))
    multi_cam_run = _is_multi_camera_run(snaps)
    candidates: list[tuple[str, str]] = []

    for snap in snaps:
        rel = snap.get("file_path")
        if isinstance(rel, str) and rel.strip():
            is_upload = snap.get("source") == "upload"
            pref = _snapshot_zip_arcname(
                rel=rel,
                raw_cam=snap.get("camera_id"),
                run_slug=run_slug,
                multi_run=multi_run,
                multi_cam_run=multi_cam_run and not is_upload,
            )
            candidates.append((rel, pref))

    for j_item in _extract_run_mappings(run.get("journal")):
        for rel in _journal_item_snapshot_paths(j_item):
            base = PurePosixPath(rel.strip()).name
            pref = f"photos/{run_slug}/{base}" if multi_run else f"photos/{base}"
            candidates.append((rel, pref))

    if include_timelapse:
        candidates.extend(
            _resolve_run_timelapse_archive_entries(
                growbox_name=growbox_name,
                run=run,
                run_id=run_id,
                run_slug=run_slug,
                snaps=snaps,
                multi_run=multi_run,
                configured_cameras=configured_cameras,
            )
        )
    return candidates


def _build_media_archive_plan(
    *,
    growbox_name: str,
    runs: Sequence[Mapping[str, object]],
    allowed_paths: set[str],
    include_timelapse: bool = True,
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> list[tuple[str, str]]:
    """Map allowed relative snapshot & timelapse paths to ``(clean_rel_path, zip_arcname)`` pairs."""
    multi_run = len(runs) > 1
    seen_rel: set[str] = set()
    used_arcnames: set[str] = set()
    file_entries: list[tuple[str, str]] = []

    for run in runs:
        for rel_path, preferred_arcname in _plan_run_media_entries(
            growbox_name=growbox_name,
            run=run,
            multi_run=multi_run,
            include_timelapse=include_timelapse,
            configured_cameras=configured_cameras,
        ):
            norm = _normalize_relative_path(rel_path)
            if norm is None or norm not in allowed_paths or norm in seen_rel:
                continue
            arc = _unique_arcname(preferred_arcname, used_arcnames)
            used_arcnames.add(arc)
            seen_rel.add(norm)
            file_entries.append((norm, arc))

    return file_entries


def _validate_zip_arcname(arcname: str) -> str | None:
    """Validate a relative POSIX ZIP archive member path against zip-slip and reserved names."""
    if (
        not arcname
        or "\\" in arcname
        or ":" in arcname
        or any(ord(ch) < 32 or ord(ch) == 127 for ch in arcname)
    ):
        return None
    segments = arcname.split("/")
    if any(
        not part or part.startswith(".") or part.endswith(".") or part != part.strip()
        for part in segments
    ):
        return None
    clean = PurePosixPath(*segments).as_posix()
    lowered = clean.lower()
    if lowered in _RESERVED_ZIP_ARCNAMES or lowered.endswith("/climate.csv"):
        return None
    return clean


def _zip_date_time(mtime: float, local_tz: tzinfo) -> tuple[int, int, int, int, int, int]:
    """Convert a POSIX mtime to a DOS-clamped ZIP timestamp tuple in ``local_tz``."""
    try:
        dt = datetime.fromtimestamp(mtime, tz=local_tz)
    except OverflowError, OSError, ValueError:
        return _MIN_ZIP_DATE_TIME
    if dt.year < 1980:
        return _MIN_ZIP_DATE_TIME
    if dt.year > 2107:
        return _MAX_ZIP_DATE_TIME
    return (dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second)


def _zip_info_from_stat(arcname: str, st: os.stat_result, local_tz: tzinfo) -> zipfile.ZipInfo:
    """Build a ``ZIP_STORED`` ``ZipInfo`` header from an already-verified ``os.stat_result``."""
    zinfo = zipfile.ZipInfo(arcname, date_time=_zip_date_time(st.st_mtime, local_tz))
    # JPEGs/GIFs are already compressed; ZIP_STORED avoids wasted CPU.
    zinfo.compress_type = zipfile.ZIP_STORED
    zinfo.external_attr = (st.st_mode & 0xFFFF) << 16
    zinfo.file_size = st.st_size
    return zinfo


def _open_verified_snapshot_fd(
    base_dir: Path,
    snapshots_root: Path,
    normalized_rel: str,
) -> tuple[int, os.stat_result] | None:
    """Open a regular snapshot file strictly inside ``snapshots_root`` without following symlinks."""
    pure = PurePosixPath(normalized_rel)
    try:
        if _has_symlink_component(base_dir, pure):
            return None
        target = (base_dir / pure.as_posix()).resolve()
        if not target.is_relative_to(snapshots_root):
            return None
        pre_st = target.stat(follow_symlinks=False)
        fd = os.open(target, _OPEN_FLAGS)
    except OSError as err:
        _LOGGER.debug("Skipping vanished/unreadable export file %s: %s", normalized_rel, err)
        return None
    try:
        st = os.fstat(fd)
    except OSError as err:
        os.close(fd)
        _LOGGER.debug("Skipping unreadable export file %s: %s", normalized_rel, err)
        return None
    if not stat.S_ISREG(st.st_mode) or st.st_dev != pre_st.st_dev or st.st_ino != pre_st.st_ino:
        os.close(fd)
        return None
    return fd, st


def _pack_single_media_file(
    zf: zipfile.ZipFile,
    *,
    base_dir: Path,
    snapshots_root: Path,
    normalized_rel: str,
    safe_arcname: str,
    local_tz: tzinfo,
) -> bool:
    """Stream one verified regular snapshot file from its open fd directly into ``zf``."""
    opened = _open_verified_snapshot_fd(base_dir, snapshots_root, normalized_rel)
    if opened is None:
        return False
    fd, st = opened
    try:
        src = os.fdopen(fd, "rb")
    except BaseException:
        os.close(fd)
        raise
    with src:
        zinfo = _zip_info_from_stat(safe_arcname, st, local_tz)
        with zf.open(zinfo, "w") as dest:
            shutil.copyfileobj(src, dest, _STREAM_CHUNK_BYTES)
    return True


def _pack_media_entries(
    zf: zipfile.ZipFile,
    *,
    base_dir: Path,
    snapshots_root: Path,
    file_entries: Sequence[tuple[str, str]],
    local_tz: tzinfo,
) -> dict[str, str]:
    """Pack all verified media files into ``zf`` and return ``{clean_rel: zip_arcname}``."""
    existing_map: dict[str, str] = {}
    used_arcnames: set[str] = set()
    for raw_rel, raw_arcname in file_entries:
        normalized_rel = _normalize_relative_path(raw_rel)
        safe_arcname = _validate_zip_arcname(raw_arcname)
        if (
            normalized_rel is None
            or safe_arcname is None
            or normalized_rel in existing_map
            or safe_arcname in used_arcnames
        ):
            continue
        if _pack_single_media_file(
            zf,
            base_dir=base_dir,
            snapshots_root=snapshots_root,
            normalized_rel=normalized_rel,
            safe_arcname=safe_arcname,
            local_tz=local_tz,
        ):
            existing_map[normalized_rel] = safe_arcname
            used_arcnames.add(safe_arcname)
    return existing_map


def _filter_snapshots_for_markdown(
    raw_snapshots: object,
    existing_map: Mapping[str, str],
) -> list[dict[str, object]]:
    """Keep only snapshot items whose normalized file path was packed into the ZIP."""
    kept: list[dict[str, object]] = []
    for snap in _extract_run_mappings(raw_snapshots):
        raw_path = snap.get("file_path")
        if (
            isinstance(raw_path, str)
            and (norm_p := _normalize_relative_path(raw_path)) is not None
            and norm_p in existing_map
        ):
            kept.append({**snap, "file_path": norm_p})
    return kept


def _filter_journal_for_markdown(
    raw_journal: object,
    existing_map: Mapping[str, str],
) -> list[dict[str, object]]:
    """Keep all journal entries intact while filtering ``snapshot_paths`` to packed ZIP files."""
    filtered: list[dict[str, object]] = []
    for j_item in _extract_run_mappings(raw_journal):
        j_copy: dict[str, object] = dict(j_item)
        if "snapshot_paths" in j_copy:
            j_copy["snapshot_paths"] = [
                norm_p
                for raw_p in _journal_item_snapshot_paths(j_item)
                if (norm_p := _normalize_relative_path(raw_p)) is not None
                and norm_p in existing_map
            ]
        filtered.append(j_copy)
    return filtered


def _build_filtered_runs_for_markdown(
    *,
    growbox_name: str,
    payload: ExportPayload | Mapping[str, object],
    existing_map: Mapping[str, str],
) -> list[dict[str, object]]:
    """Sync photo and timelapse links in Markdown strictly to files packed into the ZIP."""
    filtered_runs: list[dict[str, object]] = []
    for run in _extract_run_mappings(payload.get("runs")):
        run_copy: dict[str, object] = dict(run)
        raw_tls = run_copy.get("timelapse_paths")
        if isinstance(raw_tls, Mapping):
            kept_tls = {
                str(cam_id): norm_p
                for cam_id, raw_p in raw_tls.items()
                if isinstance(raw_p, str)
                and (norm_p := _normalize_relative_path(raw_p)) is not None
                and norm_p in existing_map
            }
        else:
            default_tl = timelapse_rel_path_for_run(growbox_name, _run_id_str(run_copy))
            kept_tls = {"primary": default_tl} if default_tl in existing_map else {}
        if kept_tls:
            run_copy["timelapse_paths"] = kept_tls
        else:
            run_copy.pop("timelapse_paths", None)
        if "snapshots" in run_copy:
            run_copy["snapshots"] = _filter_snapshots_for_markdown(
                run_copy.get("snapshots"), existing_map
            )
        if "journal" in run_copy:
            run_copy["journal"] = _filter_journal_for_markdown(
                run_copy.get("journal"), existing_map
            )
        filtered_runs.append(run_copy)
    return filtered_runs


def _write_climate_csvs(
    zf: zipfile.ZipFile,
    filtered_runs: Sequence[Mapping[str, object]],
    *,
    local_tz: tzinfo,
) -> None:
    """Write single-run ``climate.csv`` or multi-run ``<run_slug>/climate.csv`` files."""
    multi_run_csv = len(filtered_runs) > 1
    used_csv_names: set[str] = set()
    for run in filtered_runs:
        csv_text = format_climate_csv(run, local_tz=local_tz)
        if csv_text is None:
            continue
        if multi_run_csv:
            rslug = _safe_slug(_run_id_str(run), fallback="run")
            arc = f"{rslug}/climate.csv"
            suffix = 2
            while arc in used_csv_names:
                arc = f"{rslug}_{suffix}/climate.csv"
                suffix += 1
        else:
            arc = "climate.csv"
        used_csv_names.add(arc)
        zf.writestr(arc, csv_text.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED)


def _ensure_staging_tmp_dir(base_dir: Path) -> Path:
    """Create ``<base_dir>/.tmp`` safely, rejecting symlinked staging directories."""
    tmp_dir = base_dir / _TMP_SUBDIR_NAME
    tmp_dir.mkdir(parents=True, exist_ok=True)
    if not stat.S_ISDIR(tmp_dir.stat(follow_symlinks=False).st_mode):
        msg = f"Refusing export ZIP staging in symlink directory: {tmp_dir.name}"
        raise ValueError(msg)
    return tmp_dir


def _write_export_zip_to_tempfile(
    *,
    export_dir: Path,
    growbox_name: str,
    payload: ExportPayload | Mapping[str, object],
    file_entries: list[tuple[str, str]],
    local_tz: tzinfo = UTC,
) -> tuple[Path, int]:
    """Write ``report.md``, ``report.json``, optional ``climate.csv``, and verified media files."""
    base_dir = export_dir.resolve()
    # Keep snapshots_root un-resolved so a symlinked snapshots/ root cannot escape containment.
    snapshots_root = base_dir / SNAPSHOTS_SUBDIR_NAME
    tmp_dir = _ensure_staging_tmp_dir(base_dir)

    # Stage temp ZIPs under <export_dir>/.tmp/ instead of OS /tmp tmpfs so large exports
    # cannot exhaust RAM-backed temp partitions.
    with tempfile.NamedTemporaryFile(
        dir=tmp_dir,
        prefix=_TMP_ZIP_PREFIX,
        suffix=".zip",
        delete=False,
    ) as tmp:
        tmp_path = Path(tmp.name)

    try:
        with zipfile.ZipFile(tmp_path, mode="w", allowZip64=True) as zf:
            existing_map = _pack_media_entries(
                zf,
                base_dir=base_dir,
                snapshots_root=snapshots_root,
                file_entries=file_entries,
                local_tz=local_tz,
            )
            filtered_runs = _build_filtered_runs_for_markdown(
                growbox_name=growbox_name,
                payload=payload,
                existing_map=existing_map,
            )
            md_payload: dict[str, object] = {**payload, "runs": filtered_runs}
            markdown_text = format_export_markdown([md_payload], photo_path_map=existing_map)
            json_text = json.dumps(payload, indent=2, ensure_ascii=False, allow_nan=False) + "\n"

            zf.writestr(
                "report.md", markdown_text.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED
            )
            zf.writestr(
                "report.json", json_text.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED
            )
            _write_climate_csvs(zf, filtered_runs, local_tz=local_tz)
        return tmp_path, tmp_path.stat().st_size
    except BaseException:
        _safe_unlink(tmp_path)
        raise


def _open_binary_read(path: Path) -> BinaryIO:
    """Open ``path`` for binary reading inside an executor thread."""
    return path.open("rb")


def _safe_unlink(path: Path) -> None:
    """Remove ``path`` if present, suppressing transient filesystem errors."""
    try:
        path.unlink(missing_ok=True)
    except OSError as err:
        _LOGGER.debug("Failed removing export temp ZIP %s: %s", path, err)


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
