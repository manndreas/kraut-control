"""Media attachment, photo upload, snapshot capture, and timelapse cleanup helpers for journal CRUD."""

from __future__ import annotations

from collections.abc import Awaitable, Mapping, Sequence
from dataclasses import replace
from datetime import datetime
from typing import TYPE_CHECKING, Protocol

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError

from ..cameras import camera_display_label
from ..const import DOMAIN, MAX_JOURNAL_SNAPSHOT_PATHS
from ..persistence import (
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
    sort_dedup_journal,
)
from .lifecycle import UNSET
from .repository import merged_active_run_journal, normalize_run_selector, runs_of
from .snapshot_service import async_sync_affected_camera_timelapses, resolve_target_camera
from .snapshots import (
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_save_uploaded_journal_photo,
    unique_run_media,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

__all__ = [
    "SnapshotCaptureFn",
    "UploadPhotoSaveFn",
    "_apply_timelapse_exclusions",
    "_async_capture_attached_journal_snapshot",
    "_async_cleanup_media_and_timelapses",
    "_async_save_uploaded_journal_photos",
    "_collect_other_referenced_media_paths",
    "_compose_entry_media",
    "_evicted_camera_ids",
    "_index_run_media_by_path",
    "_normalize_explicit_snapshot_args",
    "_propagate_timelapse_flags",
    "_snapshot_timelapse_sync_context",
    "_validate_and_resolve_media_paths",
]


class SnapshotCaptureFn(Protocol):
    """Callable protocol matching ``runs.snapshots.async_capture_run_snapshot``."""

    def __call__(
        self,
        hass: HomeAssistant,
        *,
        camera_entity_id: str,
        growbox_name: str,
        run_id: str,
        run_day: int,
        now_utc: datetime,
        slot_key: str | None = None,
        camera_label: str | None = None,
        include_camera_slug_in_filename: bool = False,
        exclude_from_timelapse: bool = False,
    ) -> Awaitable[JournalMedia | None]: ...


class UploadPhotoSaveFn(Protocol):
    """Callable protocol matching ``runs.snapshots.async_save_uploaded_journal_photo``."""

    def __call__(
        self,
        hass: HomeAssistant,
        *,
        raw_bytes: bytes,
        growbox_name: str,
        run_id: str,
        run_day: int,
        now_utc: datetime,
    ) -> Awaitable[JournalMedia | None]: ...


def _index_run_media_by_path(entries: Sequence[RunJournalEntry]) -> dict[str, JournalMedia]:
    media_by_path: dict[str, JournalMedia] = {}
    for entry in entries:
        for m in entry.media:
            existing = media_by_path.get(m.file_path)
            if existing is None:
                media_by_path[m.file_path] = m
            elif m.exclude_from_timelapse and not existing.exclude_from_timelapse:
                # Match unique_run_media OR-semantics so linking never introduces a fresh desync.
                media_by_path[m.file_path] = replace(existing, exclude_from_timelapse=True)
    return media_by_path


def _normalize_explicit_snapshot_args(
    snapshot_paths: Sequence[str] | None,
) -> list[str]:
    if snapshot_paths is None or isinstance(snapshot_paths, (bytes, bytearray)):
        return []
    items: Sequence[str] = (snapshot_paths,) if isinstance(snapshot_paths, str) else snapshot_paths
    return list(
        dict.fromkeys(item.strip() for item in items if isinstance(item, str) and item.strip())
    )


def _validate_and_resolve_media_paths(
    raw_paths: object,
    *,
    run_entries: Sequence[RunJournalEntry],
    existing_media: Sequence[JournalMedia],
) -> tuple[JournalMedia, ...]:
    """Validate and resolve requested ``snapshot_paths`` against this run's media."""
    if raw_paths is None:
        return ()
    items = [raw_paths] if isinstance(raw_paths, str) else raw_paths
    if not isinstance(items, (list, tuple)):
        return ()
    known = _index_run_media_by_path(run_entries)
    # Keep the entry's own JournalMedia record when editing so its metadata stays stable.
    for m in existing_media:
        known[m.file_path] = m
    resolved: list[JournalMedia] = []
    seen: set[str] = set()
    for raw_item in items:
        if not isinstance(raw_item, str) or not raw_item.strip():
            continue
        clean = raw_item.strip().lstrip("/")
        if not clean or "\x00" in clean or "\\" in clean or ".." in clean.split("/"):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="snapshot_not_found",
                translation_placeholders={"file_path": clean or raw_item.strip()},
            )
        # Restrict links to this run's existing media to block cross-run/arbitrary path injection.
        matched = known.get(clean)
        if matched is None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="snapshot_not_found",
                translation_placeholders={"file_path": clean},
            )
        if clean not in seen:
            seen.add(clean)
            resolved.append(matched)
            if len(resolved) >= MAX_JOURNAL_SNAPSHOT_PATHS:
                break
    return tuple(resolved)


async def _async_save_uploaded_journal_photos(
    coordinator: KrautControlCoordinator,
    *,
    uploaded_photos: Sequence[bytes] | None,
    expected_run_id: str,
    run_day: int,
    now_utc: datetime,
    written_paths: list[str],
    max_photos: int = MAX_JOURNAL_SNAPSHOT_PATHS,
    save_photo: UploadPhotoSaveFn = async_save_uploaded_journal_photo,
) -> list[JournalMedia]:
    if not uploaded_photos or max_photos <= 0:
        return []
    saved: list[JournalMedia] = []
    for raw_photo in uploaded_photos:
        if len(saved) >= max_photos:
            break
        if not raw_photo:
            continue
        media = await save_photo(
            coordinator.hass,
            raw_bytes=raw_photo,
            growbox_name=coordinator.growbox_display_name(),
            run_id=expected_run_id,
            run_day=run_day,
            now_utc=now_utc,
        )
        if media is not None:
            saved.append(media)
            written_paths.append(media.file_path)
    return saved


async def _async_capture_attached_journal_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    is_backdated: bool,
    now_utc: datetime,
    expected_run_id: str,
    run_day: int,
    camera_entity_id: str | None = None,
    exclude_from_timelapse: bool = False,
    capture_snapshot: SnapshotCaptureFn = async_capture_run_snapshot,
) -> tuple[JournalMedia | None, str, str | None]:
    if is_backdated:
        return None, "skipped_backdated", None
    target_cam, primary_id = resolve_target_camera(coordinator, camera_entity_id=camera_entity_id)
    if target_cam is None:
        return None, "no_camera", None

    if (block_key := coordinator.camera_capture_block_key()) is not None:
        status = (
            "dark_period_flowering_guard"
            if block_key == "dark_period_flowering_snapshot_blocked"
            else "dark_period_guard"
        )
        return None, status, primary_id

    media = await capture_snapshot(
        coordinator.hass,
        camera_entity_id=target_cam.entity_id,
        growbox_name=coordinator.growbox_display_name(),
        run_id=expected_run_id,
        run_day=run_day,
        now_utc=now_utc,
        slot_key="journal",
        camera_label=camera_display_label(coordinator.hass, target_cam),
        include_camera_slug_in_filename=not target_cam.is_primary,
        exclude_from_timelapse=exclude_from_timelapse,
    )
    if media is None:
        return None, "capture_failed", primary_id
    return media, "captured", primary_id


def _compose_entry_media(
    *,
    captured_media: JournalMedia | None,
    uploaded_media: Sequence[JournalMedia],
    explicit_snaps: Sequence[str],
    use_latest_snapshot: bool,
    run_entries: Sequence[RunJournalEntry],
    snapshot_status: str | None,
) -> tuple[tuple[JournalMedia, ...], str | None]:
    resolved: list[JournalMedia] = []
    seen_paths: set[str] = set()

    def _add(item: JournalMedia) -> None:
        if item.file_path not in seen_paths and len(resolved) < MAX_JOURNAL_SNAPSHOT_PATHS:
            seen_paths.add(item.file_path)
            resolved.append(item)

    if captured_media is not None:
        _add(captured_media)
    for item in uploaded_media:
        _add(item)
    if explicit_snaps:
        for item in _validate_and_resolve_media_paths(
            explicit_snaps,
            run_entries=run_entries,
            existing_media=(),
        ):
            _add(item)
    elif not resolved and use_latest_snapshot:
        all_media = unique_run_media(run_entries)
        if all_media:
            latest = all_media[-1]
            _add(
                JournalMedia(
                    file_path=latest.file_path,
                    captured_at=latest.captured_at,
                    source="upload" if latest.source == "upload" else "camera",
                    camera_id=latest.camera_id,
                    camera_label=latest.camera_label,
                    slot_key=latest.slot_key,
                    exclude_from_timelapse=latest.exclude_from_timelapse,
                )
            )
            snapshot_status = "reused_latest"
        else:
            snapshot_status = "no_snapshot_available"
    return tuple(resolved), snapshot_status


def _evicted_camera_ids(
    evicted: Sequence[RunJournalEntry],
    remaining_journal: Sequence[RunJournalEntry],
) -> list[str | None]:
    """Return camera IDs of unreferenced camera media dropped by bounded-journal eviction."""
    if not evicted:
        return []
    remaining_paths = {m.file_path for entry in remaining_journal for m in entry.media}
    return [
        m.camera_id
        for entry in evicted
        for m in entry.media
        if m.source == "camera" and m.file_path not in remaining_paths
    ]


async def _async_cleanup_media_and_timelapses(
    coordinator: KrautControlCoordinator,
    *,
    paths_to_delete: Sequence[str],
    target_is_active: bool,
    target_run_id: str,
    affected_cameras: Sequence[str | None],
    remaining_journal: Sequence[RunJournalEntry],
    existing_archived_tl_paths: tuple[tuple[str, str], ...] = (),
) -> list[str]:
    """Remove discarded/evicted media files, sync affected timelapses, and return deleted paths."""
    deleted_files: list[str] = []
    for rel_path in dict.fromkeys(paths_to_delete):
        if await async_delete_snapshot_file(coordinator.hass, rel_path):
            deleted_files.append(rel_path)
    if affected_cameras:
        await async_sync_affected_camera_timelapses(
            coordinator,
            target_is_active=target_is_active,
            target_run_id=target_run_id,
            affected_camera_ids=affected_cameras,
            remaining_journal=remaining_journal,
            existing_archived_tl_paths=existing_archived_tl_paths,
        )
    return deleted_files


def _collect_other_referenced_media_paths(
    state: StoredGrowboxState,
    *,
    is_active: bool,
    arch_run: LastRunSummary | None,
    run_entries: Sequence[RunJournalEntry],
    exclude_idx: int,
) -> frozenset[str]:
    """Return every media path referenced by any entry other than ``run_entries[exclude_idx]``."""
    other_paths = {
        m.file_path
        for idx_i, item in enumerate(run_entries)
        if idx_i != exclude_idx
        for m in item.media
    }
    if not is_active:
        for item in state.current_run_journal:
            for m in item.media:
                other_paths.add(m.file_path)
    for arch in state.run_history:
        if not is_active and arch is arch_run:
            continue
        for item in arch.journal:
            for m in item.media:
                other_paths.add(m.file_path)
    return frozenset(other_paths)


def _snapshot_timelapse_sync_context(
    state: StoredGrowboxState,
    *,
    is_active: bool,
    arch_run: LastRunSummary | None,
    kept: Sequence[RunJournalEntry],
) -> tuple[list[RunJournalEntry], tuple[tuple[str, str], ...]]:
    """Snapshot merged journal and archived timelapse paths under ``tick_lock`` for post-lock sync."""
    repo = runs_of(state)
    if is_active:
        if repo.current_already_archived:
            latest = repo.require_latest_archived()
            return merged_active_run_journal(state, active_journal=kept), latest.timelapse_paths
        return list(kept), ()
    assert arch_run is not None
    if (
        repo.current_already_archived
        and repo.latest_archived is not None
        and normalize_run_selector(arch_run.run_id)
        == normalize_run_selector(repo.latest_archived.run_id)
    ):
        return sort_dedup_journal([*kept, *state.current_run_journal]), arch_run.timelapse_paths
    return list(kept), arch_run.timelapse_paths


def _parse_per_file_timelapse_flags(raw: object) -> dict[str, bool]:
    per_file: dict[str, bool] = {}
    if isinstance(raw, Mapping):
        for raw_path, raw_flag in raw.items():
            if isinstance(raw_path, str) and (clean := raw_path.strip().lstrip("/")):
                per_file[clean] = bool(raw_flag)
    return per_file


def _camera_timelapse_flags_by_path(entries: Sequence[RunJournalEntry]) -> dict[str, set[bool]]:
    flags_by_path: dict[str, set[bool]] = {}
    for entry in entries:
        for m in entry.media:
            if m.source == "camera":
                flags_by_path.setdefault(m.file_path, set()).add(m.exclude_from_timelapse)
    return flags_by_path


def _apply_timelapse_exclusions(
    media: tuple[JournalMedia, ...],
    *,
    exclude_from_timelapse: object,
    media_exclude_from_timelapse: object,
    run_entries: Sequence[RunJournalEntry] = (),
) -> tuple[tuple[JournalMedia, ...], dict[str, bool], list[str | None]]:
    """Apply entry-wide or per-file timelapse exclusion patches and report changed paths/cameras.

    Uploaded photos (``source != "camera"``) are always kept out of timelapses. When an
    explicit flag disagrees with *any* entry in ``run_entries`` referencing the same path,
    ``changed_flags`` is populated so desyncs across shared references are always resolved.
    """
    if exclude_from_timelapse is UNSET and media_exclude_from_timelapse is UNSET:
        return media, {}, []

    per_file = _parse_per_file_timelapse_flags(media_exclude_from_timelapse)
    flags_by_path = _camera_timelapse_flags_by_path(run_entries)

    updated_media: list[JournalMedia] = []
    changed_flags: dict[str, bool] = {}
    affected_cameras: list[str | None] = []
    for item in media:
        if item.source != "camera":
            updated_media.append(item)
            continue
        explicit = False
        next_excl = item.exclude_from_timelapse
        if item.file_path in per_file:
            next_excl = per_file[item.file_path]
            explicit = True
        elif exclude_from_timelapse is not UNSET:
            next_excl = bool(exclude_from_timelapse)
            explicit = True
        existing_flags = flags_by_path.get(item.file_path, set())
        disagrees_anywhere = explicit and any(f != next_excl for f in existing_flags)
        if next_excl != item.exclude_from_timelapse or disagrees_anywhere:
            changed_flags[item.file_path] = next_excl
            affected_cameras.append(item.camera_id)
        updated_media.append(
            replace(item, exclude_from_timelapse=next_excl)
            if next_excl != item.exclude_from_timelapse
            else item
        )
    return tuple(updated_media), changed_flags, affected_cameras


def _propagate_timelapse_flags(
    entries: list[RunJournalEntry],
    changed_flags: Mapping[str, bool],
) -> list[RunJournalEntry]:
    """Keep ``exclude_from_timelapse`` synchronized when multiple entries reference a photo."""
    if not changed_flags:
        return entries
    result: list[RunJournalEntry] = []
    for entry in entries:
        if any(m.source == "camera" and m.file_path in changed_flags for m in entry.media):
            new_media = tuple(
                replace(m, exclude_from_timelapse=changed_flags[m.file_path])
                if m.source == "camera" and m.file_path in changed_flags
                else m
                for m in entry.media
            )
            result.append(replace(entry, media=new_media))
        else:
            result.append(entry)
    return result
