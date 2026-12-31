"""Run media projection, camera grouping, and unreferenced snapshot cleanup helpers."""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime

from ...cameras import ConfiguredCamera, camera_slug
from ...coercion import ensure_utc, is_strict_int, iso_to_dt, opt_str
from ...const import JOURNAL_TAG_SNAPSHOT
from ...persistence import RunJournalEntry, StoredGrowboxState
from .timelapse import TimelapseFrameInput

__all__ = [
    "CameraMediaBucket",
    "ProjectedRunMedia",
    "_iter_ordered_camera_groups",
    "filter_timelapse_frames",
    "filter_timelapse_media",
    "group_media_by_camera",
    "group_snapshot_frames_by_camera",
    "group_snapshot_paths_by_camera",
    "iter_run_media",
    "unique_run_media",
    "unreferenced_media_paths",
    "unreferenced_state_evicted_paths",
    "unreferenced_state_media_paths",
]


@dataclass(frozen=True, slots=True)
class ProjectedRunMedia:
    """Flattened view of one media attachment paired with its owning journal entry's context."""

    entry_id: str
    file_path: str
    captured_at: datetime
    run_day: int
    phase: str
    phase_day: int
    source: str
    camera_id: str | None
    camera_label: str | None
    slot_key: str | None
    exclude_from_timelapse: bool
    starred: bool
    text: str
    tags: tuple[str, ...]
    canopy_temp_c: float | None
    canopy_rh_pct: float | None
    leaf_vpd_kpa: float | None


@dataclass(frozen=True, slots=True)
class CameraMediaBucket:
    """Chronological camera media grouped for one camera (configured or historical)."""

    camera_id: str | None
    label: str | None
    slug: str
    is_primary: bool
    media: tuple[ProjectedRunMedia, ...]


def iter_run_media(
    journal: Sequence[RunJournalEntry],
) -> list[ProjectedRunMedia]:
    """Return every ``ProjectedRunMedia`` item across ``journal`` in chronological entry order."""
    items: list[ProjectedRunMedia] = []
    for entry in journal:
        for m in entry.media:
            items.append(
                ProjectedRunMedia(
                    entry_id=entry.entry_id,
                    file_path=m.file_path,
                    captured_at=m.captured_at,
                    run_day=entry.run_day,
                    phase=entry.phase,
                    phase_day=entry.phase_day,
                    source=m.source,
                    camera_id=m.camera_id,
                    camera_label=m.camera_label,
                    slot_key=m.slot_key,
                    exclude_from_timelapse=m.exclude_from_timelapse,
                    starred=entry.starred,
                    text=entry.title or entry.content,
                    tags=entry.tags,
                    canopy_temp_c=entry.canopy_temp_c,
                    canopy_rh_pct=entry.canopy_rh_pct,
                    leaf_vpd_kpa=entry.leaf_vpd_kpa,
                )
            )
    return items


def _canonical_media_rank(item: ProjectedRunMedia) -> tuple[bool, bool, bool]:
    """Preference key for choosing one canonical owning entry for a shared ``file_path``.

    Prefer a starred entry, then an entry with caption text (title or content), then an entry
    with custom/non-bare-snapshot tags. Ties keep the earliest entry in journal order.
    """
    has_custom_tags = bool(item.tags) and item.tags != (JOURNAL_TAG_SNAPSHOT,)
    return (item.starred, bool(item.text.strip()), has_custom_tags)


def unique_run_media(
    journal: Sequence[RunJournalEntry],
    *,
    camera_only: bool = False,
) -> list[ProjectedRunMedia]:
    """Return deduplicated (by ``file_path``) chronological media projected from ``journal``.

    When multiple journal entries reference the same ``file_path``, all entry-scoped
    fields (``entry_id``, ``starred``, ``text``, ``tags``, ``run_day``, ``phase``,
    ``phase_day``, climate) are sourced consistently from a single canonical entry.
    ``exclude_from_timelapse`` is OR-ed across references as defense-in-depth.
    """
    by_path: dict[str, ProjectedRunMedia] = {}
    excluded_paths: set[str] = set()
    for item in iter_run_media(journal):
        if camera_only and item.source != "camera":
            continue
        if item.exclude_from_timelapse:
            excluded_paths.add(item.file_path)
        existing = by_path.get(item.file_path)
        if existing is None or _canonical_media_rank(item) > _canonical_media_rank(existing):
            by_path[item.file_path] = item

    resolved: list[ProjectedRunMedia] = []
    for path, item in by_path.items():
        if path in excluded_paths and not item.exclude_from_timelapse:
            resolved.append(replace(item, exclude_from_timelapse=True))
        else:
            resolved.append(item)
    return sorted(resolved, key=lambda m: (ensure_utc(m.captured_at), m.file_path))


def filter_timelapse_frames(
    media_items: Sequence[ProjectedRunMedia],
    *,
    camera_id: str | None = None,
    primary_camera_id: str | None = None,
) -> list[TimelapseFrameInput]:
    """Return non-excluded camera timelapse frame inputs (optionally filtered per camera)."""
    excluded = {
        rec.file_path for rec in media_items if rec.exclude_from_timelapse and rec.file_path
    }
    frames: list[TimelapseFrameInput] = []
    seen: set[str] = set()
    for rec in media_items:
        if rec.source != "camera" or not rec.file_path or rec.file_path in excluded:
            continue
        if rec.file_path in seen:
            continue
        if camera_id is not None:
            matches = rec.camera_id == camera_id or (
                camera_id == primary_camera_id and rec.camera_id is None
            )
            if not matches:
                continue
        seen.add(rec.file_path)
        frames.append(
            TimelapseFrameInput(
                rel_path=rec.file_path,
                captured_at=rec.captured_at,
                run_day=rec.run_day,
            )
        )
    return frames


def filter_timelapse_media(
    media_items: Sequence[ProjectedRunMedia],
    *,
    camera_id: str | None = None,
    primary_camera_id: str | None = None,
) -> list[str]:
    """Return non-excluded camera media paths for timelapse generation (optionally per camera)."""
    return [
        frame.rel_path
        for frame in filter_timelapse_frames(
            media_items,
            camera_id=camera_id,
            primary_camera_id=primary_camera_id,
        )
    ]


def _iter_ordered_camera_groups[ItemT](
    grouped: dict[str | None, list[ItemT]],
    *,
    configured_cameras: Sequence[ConfiguredCamera],
    include_empty_configured: bool,
) -> Iterator[tuple[str | None, bool, str, list[ItemT]]]:
    """Yield ``(camera_id, is_primary, slug, items)`` with configured cameras first."""
    seen_primary = False
    for cam in configured_cameras:
        items = grouped.pop(cam.entity_id, [])
        if include_empty_configured or items:
            yield cam.entity_id, cam.is_primary, cam.slug, items
        if cam.is_primary:
            seen_primary = True
    for key, items in grouped.items():
        if not items:
            continue
        is_primary = not seen_primary
        seen_primary = True
        yield key, is_primary, (camera_slug(key) if key is not None else "primary"), items


def group_media_by_camera(
    journal: Sequence[RunJournalEntry],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
    precomputed_media: Sequence[ProjectedRunMedia] | None = None,
) -> list[CameraMediaBucket]:
    """Group camera-sourced media deterministically by camera, keeping primary first.

    Legacy snapshots without ``camera_id`` fold into the primary configured camera
    (or form a standalone primary bucket when no cameras are configured).
    """
    primary_cam = configured_cameras[0] if configured_cameras else None
    grouped: dict[str | None, list[ProjectedRunMedia]] = {}
    labels_by_id: dict[str | None, str | None] = {}

    for cam in configured_cameras:
        grouped[cam.entity_id] = []
        labels_by_id[cam.entity_id] = cam.label

    camera_media = (
        (rec for rec in precomputed_media if rec.source == "camera")
        if precomputed_media is not None
        else unique_run_media(journal, camera_only=True)
    )
    for rec in camera_media:
        key = rec.camera_id
        if key is None and primary_cam is not None:
            key = primary_cam.entity_id
        if key not in grouped:
            grouped[key] = []
            labels_by_id[key] = rec.camera_label
        elif labels_by_id.get(key) is None and rec.camera_label is not None:
            labels_by_id[key] = rec.camera_label
        grouped[key].append(rec)

    return [
        CameraMediaBucket(
            camera_id=cam_id,
            label=labels_by_id.get(cam_id),
            slug=slug,
            is_primary=is_primary,
            media=tuple(recs),
        )
        for cam_id, is_primary, slug, recs in _iter_ordered_camera_groups(
            grouped,
            configured_cameras=configured_cameras,
            include_empty_configured=True,
        )
    ]


def group_snapshot_frames_by_camera(
    snaps: Sequence[Mapping[str, object]],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> list[tuple[str | None, bool, list[TimelapseFrameInput]]]:
    """Group non-excluded exported camera snapshots as frame inputs per camera (primary first)."""
    primary_id = configured_cameras[0].entity_id if configured_cameras else None
    excluded_paths = {
        fp
        for snap in snaps
        if snap.get("exclude_from_timelapse") and (fp := opt_str(snap.get("file_path"))) is not None
    }
    grouped: dict[str | None, list[TimelapseFrameInput]] = {
        cam.entity_id: [] for cam in configured_cameras
    }
    seen: set[str] = set()
    for snap in snaps:
        raw_source = snap.get("source")
        if raw_source is not None and raw_source != "camera":
            continue
        fp = opt_str(snap.get("file_path"))
        if fp is None or fp in excluded_paths or fp in seen:
            continue
        seen.add(fp)
        cam_key = opt_str(snap.get("camera_id")) or primary_id
        raw_cap = snap.get("captured_at")
        captured_at = ensure_utc(raw_cap) if isinstance(raw_cap, datetime) else iso_to_dt(raw_cap)
        raw_day = snap.get("run_day")
        run_day = int(raw_day) if is_strict_int(raw_day) and raw_day >= 1 else None
        grouped.setdefault(cam_key, []).append(
            TimelapseFrameInput(rel_path=fp, captured_at=captured_at, run_day=run_day)
        )

    return [
        (cam_id, is_primary, frames)
        for cam_id, is_primary, _slug, frames in _iter_ordered_camera_groups(
            grouped,
            configured_cameras=configured_cameras,
            include_empty_configured=False,
        )
    ]


def group_snapshot_paths_by_camera(
    snaps: Sequence[Mapping[str, object]],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> list[tuple[str | None, bool, list[str]]]:
    """Group non-excluded exported camera snapshot paths per camera (primary camera first)."""
    return [
        (cam_id, is_primary, [frame.rel_path for frame in frames])
        for cam_id, is_primary, frames in group_snapshot_frames_by_camera(
            snaps,
            configured_cameras=configured_cameras,
        )
    ]


def unreferenced_media_paths(
    candidate_paths: Sequence[str],
    remaining_journal: Sequence[RunJournalEntry],
) -> list[str]:
    """Return file paths from ``candidate_paths`` not referenced by any remaining journal entry."""
    if not candidate_paths:
        return []
    referenced = {m.file_path for entry in remaining_journal for m in entry.media}
    result: list[str] = []
    seen: set[str] = set()
    for path in candidate_paths:
        if path and path not in referenced and path not in seen:
            seen.add(path)
            result.append(path)
    return result


def unreferenced_state_media_paths(
    candidate_paths: Sequence[str],
    state: StoredGrowboxState,
) -> list[str]:
    """Return paths from ``candidate_paths`` unreferenced across active and all archived runs."""
    if not candidate_paths:
        return []
    remaining: list[RunJournalEntry] = list(state.current_run_journal)
    for archived in state.run_history:
        remaining.extend(archived.journal)
    return unreferenced_media_paths(candidate_paths, remaining)


def unreferenced_state_evicted_paths(
    evicted: Sequence[RunJournalEntry],
    state: StoredGrowboxState,
) -> list[str]:
    """Return paths from ``evicted`` unreferenced across the active run and all archived runs."""
    if not evicted:
        return []
    candidates = [m.file_path for entry in evicted for m in entry.media]
    return unreferenced_state_media_paths(candidates, state)
