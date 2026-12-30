"""Unified Grow Journal CRUD operations for KrautControl."""

from __future__ import annotations

import secrets
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from itertools import chain
from typing import TYPE_CHECKING

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..advisors.ai import ALL_AI_SECTIONS
from ..cameras import camera_display_label, primary_camera_entity_id
from ..coercion import is_strict_int
from ..const import (
    AI_CONVERSATION_MAX_TURNS,
    DOMAIN,
    JOURNAL_TAG_CUTTINGS,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    JOURNAL_TAG_TRICHOME_CHECK,
    MAX_AI_CHECK_ENTRIES_PER_RUN,
    MAX_CUTTINGS_COUNT,
    MAX_JOURNAL_CONTENT_LENGTH,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TITLE_LENGTH,
)
from ..engine import GrowthPhase
from ..persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
    TrichomeReading,
    normalize_journal_content,
    normalize_journal_tags,
    normalize_journal_title,
    partition_bounded_journal,
    sort_dedup_journal,
)
from ..persistence.codec.runs import (
    ai_metadata_from_dict,
    migrate_legacy_journal_text_body,
    parse_trichome_values,
)
from .context import live_climate_context
from .journal import (
    async_backfill_climate_context,
    parse_journal_timestamp,
    validate_timestamp_in_run_bounds,
)
from .lifecycle import UNSET, resolve_run_context_for_timestamp
from .repository import (
    ACTIVE_RUN_SELECTOR,
    merged_active_run_journal,
    normalize_run_selector,
    runs_of,
)
from .snapshot_service import (
    async_sync_affected_camera_timelapses,
    prune_archived_timelapses_below_threshold,
    resolve_target_camera,
)
from .snapshots import (
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_save_uploaded_journal_photo,
    unique_run_media,
    unreferenced_state_evicted_paths,
    unreferenced_state_media_paths,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

_MAX_AI_TASK_ENTITY_LENGTH = 128
_MAX_AI_LANGUAGE_LENGTH = 16


def _merge_legacy_into_content(raw_text: object, raw_body: object) -> str:
    """Combine legacy ``text`` and/or ``body`` into a single bounded content string."""
    clean_text = normalize_journal_content(raw_text)
    clean_body = normalize_journal_content(raw_body)
    if clean_text and clean_body:
        return f"{clean_text}\n\n{clean_body}"[:MAX_JOURNAL_CONTENT_LENGTH].rstrip()
    return clean_text or clean_body


def _resolve_added_title_and_content(
    *,
    title: object,
    content: object,
    text: object,
    body: object,
) -> tuple[str | None, str]:
    """Resolve canonical ``(title, content)`` for new entries, supporting legacy ``text``/``body``."""
    clean_title = normalize_journal_title(title)
    clean_content = normalize_journal_content(content)
    if clean_title is not None or clean_content:
        if not clean_content:
            clean_content = _merge_legacy_into_content(text, body)
        return clean_title, clean_content
    return migrate_legacy_journal_text_body(text, body)


def _resolve_updated_title_and_content(
    cur_existing: RunJournalEntry,
    *,
    title: object,
    content: object,
    text: object,
    body: object,
) -> tuple[str | None, str]:
    """Resolve patched ``(title, content)`` preserving UNSET semantics and legacy aliases."""
    next_title = normalize_journal_title(title) if title is not UNSET else cur_existing.title
    if content is not UNSET:
        return next_title, normalize_journal_content(content)
    if text is not UNSET and body is not UNSET:
        clean_text = normalize_journal_content(text)
        clean_body = normalize_journal_content(body)
        if clean_text and clean_body:
            if title is UNSET:
                return migrate_legacy_journal_text_body(clean_text, clean_body)
            return next_title, _merge_legacy_into_content(clean_text, clean_body)
        return next_title, clean_text or clean_body
    if text is not UNSET:
        return next_title, normalize_journal_content(text)
    if body is not UNSET:
        return next_title, normalize_journal_content(body)
    return next_title, cur_existing.content


def _coerce_tags(raw: object) -> tuple[str, ...]:
    """Normalize arbitrary caller-supplied tag input without relying on loose ``Any``."""
    if isinstance(raw, str):
        return normalize_journal_tags(raw)
    if isinstance(raw, Sequence) and not isinstance(raw, (bytes, bytearray)):
        return normalize_journal_tags([item for item in raw if isinstance(item, str)])
    return ()


def _parse_trichome_reading(
    clear_pct: object,
    cloudy_pct: object,
    amber_pct: object,
) -> TrichomeReading | None:
    """Validate optional trichome percentage split (0..100 integers summing to 100)."""
    raw_vals = (clear_pct, cloudy_pct, amber_pct)
    # Require all three to be None (explicit clear) or all three UNSET; partial mixes fail.
    if all(v is None for v in raw_vals) or all(v is UNSET for v in raw_vals):
        return None
    parsed = parse_trichome_values(*raw_vals, require_exact_int=True)
    if parsed is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_trichome_reading",
        )
    return parsed


def _normalize_ai_metadata(
    raw: AiJournalMetadata | Mapping[str, object] | None,
) -> AiJournalMetadata | None:
    """Normalize explicit AI provenance metadata (never inferred from mutable tags)."""
    if isinstance(raw, AiJournalMetadata):
        return raw
    return ai_metadata_from_dict(
        raw,
        allowed_sections=frozenset(ALL_AI_SECTIONS),
        max_task_entity_length=_MAX_AI_TASK_ENTITY_LENGTH,
        max_language_length=_MAX_AI_LANGUAGE_LENGTH,
        max_user_photos=MAX_JOURNAL_SNAPSHOT_PATHS,
        max_turns=AI_CONVERSATION_MAX_TURNS,
    )


def _ensure_ai_check_capacity(
    entries: Sequence[RunJournalEntry],
    *,
    has_ai_metadata: bool,
) -> None:
    """Enforce per-run cap on AI-generated entries (keyed by ``ai_metadata``, not mutable tags)."""
    if not has_ai_metadata:
        return
    count = sum(1 for item in entries if item.ai_metadata is not None)
    if count >= MAX_AI_CHECK_ENTRIES_PER_RUN:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="journal_ai_check_limit_reached",
            translation_placeholders={"limit": str(MAX_AI_CHECK_ENTRIES_PER_RUN)},
        )


def _parse_cuttings_count(raw: object) -> int | None:
    """Validate optional cuttings count as a strict integer in ``1..MAX_CUTTINGS_COUNT``."""
    if raw is None or raw is UNSET:
        return None
    if is_strict_int(raw) and 1 <= raw <= MAX_CUTTINGS_COUNT:
        return raw
    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="invalid_cuttings_count",
        translation_placeholders={"max": str(MAX_CUTTINGS_COUNT)},
    )


def _resolve_initial_tags(
    *,
    tags: object,
    category: object,
    has_title_or_content: bool,
    has_media: bool,
    has_trichomes: bool,
    has_cuttings: bool = False,
) -> tuple[str, ...]:
    if tags is not UNSET:
        resolved = _coerce_tags(tags)
    elif category is not UNSET and category is not None:
        resolved = normalize_journal_tags(str(category))
    elif has_cuttings and not has_media and not has_trichomes:
        resolved = (JOURNAL_TAG_CUTTINGS,)
    elif not has_title_or_content:
        if has_media:
            resolved = (JOURNAL_TAG_SNAPSHOT,)
        elif has_trichomes:
            resolved = (JOURNAL_TAG_TRICHOME_CHECK,)
        else:
            resolved = (JOURNAL_TAG_NOTE,)
    else:
        resolved = (JOURNAL_TAG_NOTE,)
    if has_cuttings and JOURNAL_TAG_CUTTINGS not in resolved:
        return normalize_journal_tags([JOURNAL_TAG_CUTTINGS, *resolved])
    return resolved


def _journal_activity_detail(clean_title: str | None, clean_content: str) -> str:
    """Return a concise single-line activity summary from title or first line of content."""
    if clean_title:
        return clean_title[:MAX_JOURNAL_TITLE_LENGTH]
    if clean_content:
        # normalize_journal_content strips leading whitespace, so line 0 is always non-empty.
        return clean_content.splitlines()[0].strip()[:MAX_JOURNAL_TITLE_LENGTH]
    return ""


def _ensure_entry_has_content(
    *,
    title: str | None,
    content: str,
    media: Sequence[JournalMedia],
    trichome_reading: TrichomeReading | None,
    burped_container_ids: Sequence[str],
    tags: Sequence[str],
    cuttings_count: int | None = None,
) -> None:
    if (
        title
        or content
        or media
        or trichome_reading is not None
        or cuttings_count is not None
        or burped_container_ids
        or JOURNAL_TAG_PHASE_CHANGE in tags
    ):
        return
    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="journal_text_empty",
    )


def _normalize_container_ids(container_ids: Sequence[str] | None) -> tuple[str, ...]:
    """Return deduplicated, stripped non-empty curing container IDs."""
    if not container_ids or isinstance(container_ids, (bytes, bytearray)):
        return ()
    items: Sequence[str] = (container_ids,) if isinstance(container_ids, str) else container_ids
    return tuple(
        dict.fromkeys(cid.strip() for cid in items if isinstance(cid, str) and cid.strip())
    )


def _iter_all_journal_entries(stored_state: StoredGrowboxState) -> Iterator[RunJournalEntry]:
    """Yield every journal entry across the active run and all archived runs."""
    return chain(
        stored_state.current_run_journal,
        *(run.journal for run in runs_of(stored_state).archived),
    )


def _record_curing_burp_timestamps(
    stored_state: StoredGrowboxState,
    container_ids: Iterable[str],
    timestamp_utc: datetime,
) -> None:
    """Advance persisted per-container last-burped timestamps monotonically."""
    for cid in container_ids:
        prev = stored_state.curing_last_burped.get(cid)
        if prev is None or timestamp_utc >= prev:
            stored_state.curing_last_burped[cid] = timestamp_utc


def _recompute_curing_last_burped(
    stored_state: StoredGrowboxState,
    affected_ids: Iterable[str],
) -> None:
    """Recompute persisted last-burped timestamps after editing or deleting a burp note."""
    target_ids = set(affected_ids)
    if not target_ids:
        return
    latest: dict[str, datetime] = {}
    for entry in _iter_all_journal_entries(stored_state):
        for cid in entry.burped_container_ids:
            if cid in target_ids:
                prev = latest.get(cid)
                if prev is None or entry.timestamp_utc > prev:
                    latest[cid] = entry.timestamp_utc
    for cid in target_ids:
        if cid in latest:
            stored_state.curing_last_burped[cid] = latest[cid]
        else:
            stored_state.curing_last_burped.pop(cid, None)


def locate_journal_entry(
    coordinator: KrautControlCoordinator,
    entry_id: str,
    *,
    run_id: str | None = None,
) -> tuple[bool, LastRunSummary | None, int, RunJournalEntry]:
    """Locate ``entry_id`` in the active run or archived runs."""
    try:
        search_active, archived_candidates = runs_of(coordinator.stored_state).resolve_search_order(
            run_id
        )
    except KeyError as err:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="run_not_found",
            translation_placeholders={"run_id": (run_id or "").strip()},
        ) from err

    if search_active:
        for idx, item in enumerate(coordinator.stored_state.current_run_journal):
            if item.entry_id == entry_id:
                return True, None, idx, item

    for arch in archived_candidates:
        for idx, item in enumerate(arch.journal):
            if item.entry_id == entry_id:
                return False, arch, idx, item

    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="journal_entry_not_found",
        translation_placeholders={"entry_id": entry_id},
    )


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
) -> list[JournalMedia]:
    if not uploaded_photos or max_photos <= 0:
        return []
    saved: list[JournalMedia] = []
    for raw_photo in uploaded_photos:
        if len(saved) >= max_photos:
            break
        if not raw_photo:
            continue
        media = await async_save_uploaded_journal_photo(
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

    media = await async_capture_run_snapshot(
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


def _apply_run_journal_update(
    state: StoredGrowboxState,
    *,
    is_active: bool,
    arch_run: LastRunSummary | None,
    kept: list[RunJournalEntry],
    affected_cameras: Sequence[str | None],
    primary_cam_id: str | None,
) -> tuple[str, list[RunJournalEntry] | None, LastRunSummary | None]:
    """Write ``kept`` to active or archived run and return ``(run_id, prev_active, prev_arch)``."""
    if is_active:
        prev_active = list(state.current_run_journal)
        state.current_run_journal = kept
        return state.current_run_id, prev_active, None
    assert arch_run is not None
    updated_arch = replace(arch_run, journal=tuple(kept))
    if affected_cameras:
        repo = runs_of(state)
        extra_journal: Sequence[RunJournalEntry] = (
            state.current_run_journal
            if repo.current_already_archived
            and repo.latest_archived is not None
            and normalize_run_selector(arch_run.run_id)
            == normalize_run_selector(repo.latest_archived.run_id)
            else ()
        )
        updated_arch = prune_archived_timelapses_below_threshold(
            updated_arch,
            affected_camera_ids=affected_cameras,
            primary_cam_id=primary_cam_id,
            extra_journal=extra_journal,
        )
    state.update_archived_run(updated_arch)
    return arch_run.run_id, None, arch_run


async def _async_save_or_rollback(
    coordinator: KrautControlCoordinator,
    *,
    prev_active_journal: list[RunJournalEntry] | None = None,
    prev_archived_run: LastRunSummary | None = None,
    prev_curing_last_burped: dict[str, datetime] | None = None,
) -> None:
    """Persist ``stored_state``, restoring mutated journal/archive/burp fields on failure."""
    try:
        await coordinator.store.async_save(coordinator.stored_state)
    except BaseException:
        if prev_active_journal is not None:
            coordinator.stored_state.current_run_journal = prev_active_journal
        if prev_archived_run is not None:
            coordinator.stored_state.update_archived_run(prev_archived_run)
        if prev_curing_last_burped is not None:
            coordinator.stored_state.curing_last_burped = prev_curing_last_burped
        raise


def _archived_run_upper_bound(archived: LastRunSummary) -> datetime:
    """Return the latest valid timestamp boundary for an archived run."""
    if archived.drying_finished_at is not None:
        return max(archived.finished_at, archived.drying_finished_at)
    return archived.finished_at


def _resolve_run_timestamp_context(
    coordinator: KrautControlCoordinator,
    *,
    is_active: bool,
    arch_run: LastRunSummary | None,
    timestamp_utc: datetime,
    validate_active_bounds: bool = True,
    active_upper_utc: datetime | None = None,
    archived_fallback_phase: str | None = None,
) -> tuple[int, str, int]:
    """Validate run timestamp bounds and derive ``(run_day, phase, phase_day)``."""
    if is_active:
        counters = coordinator.stored_state.counters
        if validate_active_bounds:
            validate_timestamp_in_run_bounds(
                target_utc=timestamp_utc,
                lower_utc=counters.run_started_at,
                upper_utc=active_upper_utc if active_upper_utc is not None else dt_util.utcnow(),
            )
        return resolve_run_context_for_timestamp(
            timestamp_utc=timestamp_utc,
            run_started_at=counters.run_started_at,
            phase_history=coordinator.stored_state.current_run_phase_history,
            fallback_phase=coordinator.stored_state.active_phase.value,
            fallback_phase_started_at=counters.phase_started_at,
        )
    assert arch_run is not None
    validate_timestamp_in_run_bounds(
        target_utc=timestamp_utc,
        lower_utc=arch_run.started_at,
        upper_utc=_archived_run_upper_bound(arch_run),
    )
    fallback_phase = (
        archived_fallback_phase
        if archived_fallback_phase is not None
        else (
            arch_run.phase_history[-1].phase
            if arch_run.phase_history
            else GrowthPhase.EARLY_VEG.value
        )
    )
    return resolve_run_context_for_timestamp(
        timestamp_utc=timestamp_utc,
        run_started_at=arch_run.started_at,
        phase_history=arch_run.phase_history,
        fallback_phase=fallback_phase,
        fallback_phase_started_at=arch_run.started_at,
    )


@dataclass(frozen=True, slots=True)
class _AddTarget:
    """Resolved active or archived target context for ``async_add_journal_entry``."""

    is_active: bool
    expected_run_id: str
    entry_ts: datetime
    has_explicit_timestamp: bool
    is_backdated: bool
    run_day: int
    phase: str
    phase_day: int
    upload_now_utc: datetime
    initial_snapshot_status: str | None


@dataclass(frozen=True, slots=True)
class _StagedAddResult:
    """Staged mutation outputs and rollback snapshots from ``_prepare_and_stage_added_entry``."""

    entry: RunJournalEntry
    snapshot_status: str | None
    resolved_run_id: str
    paths_to_delete: list[str]
    affected_cameras: list[str | None]
    remaining_journal: list[RunJournalEntry]
    existing_archived_tls: tuple[tuple[str, str], ...]
    prev_active_journal: list[RunJournalEntry] | None
    prev_archived_run: LastRunSummary | None
    prev_curing_last_burped: dict[str, datetime] | None


def _should_route_add_to_archived(
    coordinator: KrautControlCoordinator,
    *,
    req_run_id: str | None,
    parsed_ts: datetime | None,
) -> bool:
    """Decide whether ``add_journal_entry`` should write to an archived run.

    Aligns with ``RunRepository.resolve_selector(..., prefer_archived_on_id=True)``:
    during post-harvest Drying/Curing, an explicit ``req_run_id`` matching both
    ``current_run_id`` and an archived run routes to the archive when ``parsed_ts`` is
    omitted or within the archive window (+60s grace), while later timestamps route to
    the active Drying/Curing run.
    """
    if req_run_id is None:
        return False
    req_lower = req_run_id.lower()
    if req_lower == ACTIVE_RUN_SELECTOR:
        return False
    cur_run_lower = coordinator.stored_state.current_run_id.lower()
    if req_lower != cur_run_lower:
        return True
    arch = coordinator.find_archived_run(req_run_id)
    if arch is None:
        return False
    return parsed_ts is None or parsed_ts <= _archived_run_upper_bound(arch) + timedelta(seconds=60)


def _resolve_add_target(
    coordinator: KrautControlCoordinator,
    *,
    req_run_id: str | None,
    parsed_ts: datetime | None,
    now_utc: datetime,
    attach_snapshot: bool,
    has_ai_metadata: bool,
) -> _AddTarget:
    """Validate bounds, check AI capacity, and resolve active vs. archived target context."""
    if _should_route_add_to_archived(coordinator, req_run_id=req_run_id, parsed_ts=parsed_ts):
        assert req_run_id is not None
        archived = coordinator.find_archived_run(req_run_id)
        if archived is None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="run_not_found",
                translation_placeholders={"run_id": req_run_id},
            )
        _ensure_ai_check_capacity(archived.journal, has_ai_metadata=has_ai_metadata)
        entry_ts = parsed_ts if parsed_ts is not None else _archived_run_upper_bound(archived)
        run_day, phase, phase_day = _resolve_run_timestamp_context(
            coordinator,
            is_active=False,
            arch_run=archived,
            timestamp_utc=entry_ts,
        )
        return _AddTarget(
            is_active=False,
            expected_run_id=archived.run_id,
            entry_ts=entry_ts,
            has_explicit_timestamp=parsed_ts is not None,
            is_backdated=True,
            run_day=run_day,
            phase=phase,
            phase_day=phase_day,
            upload_now_utc=entry_ts,
            initial_snapshot_status="skipped_backdated" if attach_snapshot else None,
        )

    # Pre-check per-run AI entry cap before doing camera or upload disk I/O.
    _ensure_ai_check_capacity(
        coordinator.stored_state.current_run_journal,
        has_ai_metadata=has_ai_metadata,
    )
    # 120s grace absorbs UI submit lag so "now" entries use live telemetry and fresh photos.
    is_backdated = parsed_ts is not None and abs((now_utc - parsed_ts).total_seconds()) > 120.0
    entry_ts = parsed_ts if parsed_ts is not None else now_utc
    run_day, phase, phase_day = _resolve_run_timestamp_context(
        coordinator,
        is_active=True,
        arch_run=None,
        timestamp_utc=entry_ts,
        validate_active_bounds=parsed_ts is not None,
        active_upper_utc=now_utc,
    )
    return _AddTarget(
        is_active=True,
        expected_run_id=coordinator.stored_state.current_run_id,
        entry_ts=entry_ts,
        has_explicit_timestamp=parsed_ts is not None,
        is_backdated=is_backdated,
        run_day=run_day,
        phase=phase,
        phase_day=phase_day,
        upload_now_utc=now_utc,
        initial_snapshot_status=None,
    )


def _prepare_and_stage_added_entry(
    coordinator: KrautControlCoordinator,
    *,
    target: _AddTarget,
    clean_title: str | None,
    clean_content: str,
    resolved_ai_meta: AiJournalMetadata | None,
    trichome_reading: TrichomeReading | None,
    cuttings_count: int | None,
    raw_tags: object,
    raw_category: object,
    starred: bool,
    captured_media: JournalMedia | None,
    uploaded_media: Sequence[JournalMedia],
    explicit_snaps: Sequence[str],
    attach_snapshot: bool,
    use_latest_snapshot: bool,
    exclude_from_timelapse: bool,
    burped_ids: tuple[str, ...],
    primary_cam_id: str | None,
    snapshot_status: str | None,
    temp_c: float | None,
    rh_pct: float | None,
    vpd_kpa: float | None,
) -> _StagedAddResult:
    """Mutate ``coordinator.stored_state`` under ``tick_lock`` for an active or archived add."""
    changed_tl_flags: dict[str, bool] = {}
    affected_cameras: list[str | None] = []
    existing_archived_tls: tuple[tuple[str, str], ...] = ()
    fresh_archived: LastRunSummary | None = None

    if target.is_active:
        run_entries: Sequence[RunJournalEntry] = coordinator.stored_state.current_run_journal
        _ensure_ai_check_capacity(run_entries, has_ai_metadata=resolved_ai_meta is not None)
        rolled_over = coordinator.stored_state.current_run_id != target.expected_run_id
    else:
        fresh_archived = coordinator.find_archived_run(target.expected_run_id)
        if fresh_archived is None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="run_not_found",
                translation_placeholders={"run_id": target.expected_run_id},
            )
        run_entries = fresh_archived.journal
        _ensure_ai_check_capacity(run_entries, has_ai_metadata=resolved_ai_meta is not None)
        existing_archived_tls = fresh_archived.timelapse_paths
        rolled_over = False

    # Re-validate explicit timestamp bounds and refresh run/phase day under tick_lock in case
    # start_new_run, finish_run, or phase edits overlapped unlocked backfill/media I/O.
    run_day, resolved_phase, phase_day = _resolve_run_timestamp_context(
        coordinator,
        is_active=target.is_active,
        arch_run=fresh_archived,
        timestamp_utc=target.entry_ts,
        validate_active_bounds=target.has_explicit_timestamp,
    )

    if rolled_over:
        if captured_media is not None:
            snapshot_status = "discarded_run_changed"
        final_media: tuple[JournalMedia, ...] = ()
    else:
        final_media, snapshot_status = _compose_entry_media(
            captured_media=captured_media,
            uploaded_media=uploaded_media,
            explicit_snaps=explicit_snaps,
            use_latest_snapshot=(
                use_latest_snapshot
                if target.is_active
                else (not attach_snapshot and use_latest_snapshot)
            ),
            run_entries=run_entries,
            snapshot_status=snapshot_status,
        )
        if exclude_from_timelapse and final_media:
            final_media, changed_tl_flags, affected_cameras = _apply_timelapse_exclusions(
                final_media,
                exclude_from_timelapse=True,
                media_exclude_from_timelapse=UNSET,
                run_entries=run_entries,
            )

    kept_media_paths = {m.file_path for m in final_media}
    discarded_paths: list[str] = []
    if captured_media is not None and captured_media.file_path not in kept_media_paths:
        discarded_paths.append(captured_media.file_path)
    discarded_paths.extend(
        item.file_path for item in uploaded_media if item.file_path not in kept_media_paths
    )

    resolved_tags = _resolve_initial_tags(
        tags=raw_tags,
        category=raw_category,
        has_title_or_content=bool(clean_title or clean_content),
        has_media=bool(final_media),
        has_trichomes=trichome_reading is not None,
        has_cuttings=cuttings_count is not None,
    )
    _ensure_entry_has_content(
        title=clean_title,
        content=clean_content,
        media=final_media,
        trichome_reading=trichome_reading,
        burped_container_ids=burped_ids,
        tags=resolved_tags,
        cuttings_count=cuttings_count,
    )

    entry = RunJournalEntry(
        entry_id=secrets.token_hex(6),
        timestamp_utc=target.entry_ts,
        run_day=run_day,
        phase=resolved_phase,
        phase_day=phase_day,
        tags=resolved_tags,
        title=clean_title,
        content=clean_content,
        starred=starred,
        media=final_media,
        ai_metadata=resolved_ai_meta,
        trichome_reading=trichome_reading,
        canopy_temp_c=round(temp_c, 2) if temp_c is not None else None,
        canopy_rh_pct=round(rh_pct, 1) if rh_pct is not None else None,
        leaf_vpd_kpa=round(vpd_kpa, 2) if vpd_kpa is not None else None,
        burped_container_ids=burped_ids,
        cuttings_count=cuttings_count,
    )

    base_items = _propagate_timelapse_flags(list(run_entries), changed_tl_flags)
    kept, evicted = partition_bounded_journal(
        [*base_items, entry],
        primary_camera_id=primary_cam_id,
    )
    affected_cameras.extend(_evicted_camera_ids(evicted, kept))

    resolved_run_id, prev_active, prev_arch = _apply_run_journal_update(
        coordinator.stored_state,
        is_active=target.is_active,
        arch_run=fresh_archived,
        kept=kept,
        affected_cameras=affected_cameras,
        primary_cam_id=primary_cam_id,
    )
    remaining_for_sync, existing_archived_tls = _snapshot_timelapse_sync_context(
        coordinator.stored_state,
        is_active=target.is_active,
        arch_run=fresh_archived,
        kept=kept,
    )
    paths_to_delete = [
        *discarded_paths,
        *unreferenced_state_evicted_paths(evicted, coordinator.stored_state),
    ]

    prev_burped: dict[str, datetime] | None = None
    if burped_ids and any(item.entry_id == entry.entry_id for item in kept):
        prev_burped = dict(coordinator.stored_state.curing_last_burped)
        _record_curing_burp_timestamps(coordinator.stored_state, burped_ids, target.entry_ts)

    return _StagedAddResult(
        entry=entry,
        snapshot_status=snapshot_status,
        resolved_run_id=resolved_run_id,
        paths_to_delete=paths_to_delete,
        affected_cameras=affected_cameras,
        remaining_journal=remaining_for_sync,
        existing_archived_tls=existing_archived_tls,
        prev_active_journal=prev_active,
        prev_archived_run=prev_arch,
        prev_curing_last_burped=prev_burped,
    )


async def async_add_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    title: str | None = None,
    content: str = "",
    text: str | None = None,
    body: str | None = None,
    tags: object = UNSET,
    category: object = UNSET,
    starred: bool = False,
    ai_metadata: AiJournalMetadata | Mapping[str, object] | None = None,
    trichome_clear_pct: int | None = None,
    trichome_cloudy_pct: int | None = None,
    trichome_amber_pct: int | None = None,
    cuttings_count: int | None = None,
    attach_snapshot: bool = False,
    use_latest_snapshot: bool = False,
    snapshot_paths: Sequence[str] | None = None,
    uploaded_photos: Sequence[bytes] | None = None,
    exclude_from_timelapse: bool = False,
    camera_entity_id: str | None = None,
    timestamp: datetime | str | None = None,
    run_id: str | None = None,
    curing_container_ids: Sequence[str] | None = None,
) -> tuple[RunJournalEntry, str | None, str]:
    """Record a unified dated grow-journal entry with climate context (live or Recorder backfill)."""
    clean_title, clean_content = _resolve_added_title_and_content(
        title=title,
        content=content,
        text=text,
        body=body,
    )
    resolved_ai_meta = _normalize_ai_metadata(ai_metadata)
    trichome_reading = _parse_trichome_reading(
        trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct
    )
    resolved_cuttings = _parse_cuttings_count(cuttings_count)
    burped_ids = _normalize_container_ids(curing_container_ids)
    explicit_snaps = _normalize_explicit_snapshot_args(snapshot_paths)
    has_potential_media = bool(
        attach_snapshot or use_latest_snapshot or explicit_snaps or uploaded_photos
    )
    preliminary_tags = _resolve_initial_tags(
        tags=tags,
        category=category,
        has_title_or_content=bool(clean_title or clean_content),
        has_media=has_potential_media,
        has_trichomes=trichome_reading is not None,
        has_cuttings=resolved_cuttings is not None,
    )
    if not has_potential_media:
        _ensure_entry_has_content(
            title=clean_title,
            content=clean_content,
            media=(),
            trichome_reading=trichome_reading,
            burped_container_ids=burped_ids,
            tags=preliminary_tags,
            cuttings_count=resolved_cuttings,
        )

    now_utc = dt_util.utcnow()
    parsed_ts = parse_journal_timestamp(timestamp)
    req_run_id = run_id.strip() if isinstance(run_id, str) and run_id.strip() else None
    target = _resolve_add_target(
        coordinator,
        req_run_id=req_run_id,
        parsed_ts=parsed_ts,
        now_utc=now_utc,
        attach_snapshot=attach_snapshot,
        has_ai_metadata=resolved_ai_meta is not None,
    )

    if target.is_backdated:
        temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(
            coordinator.hass,
            coordinator.entry.entry_id,
            target.entry_ts,
        )
    else:
        temp_c, rh_pct, vpd_kpa = live_climate_context(coordinator)

    captured_media: JournalMedia | None = None
    snapshot_status = target.initial_snapshot_status
    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)
    newly_written_paths: list[str] = []
    try:
        if target.is_active and attach_snapshot:
            (
                captured_media,
                snapshot_status,
                captured_primary,
            ) = await _async_capture_attached_journal_snapshot(
                coordinator,
                is_backdated=target.is_backdated,
                now_utc=now_utc,
                expected_run_id=target.expected_run_id,
                run_day=target.run_day,
                camera_entity_id=camera_entity_id,
                exclude_from_timelapse=bool(exclude_from_timelapse),
            )
            if captured_primary is not None:
                primary_cam_id = captured_primary
            if captured_media is not None:
                newly_written_paths.append(captured_media.file_path)

        max_uploads = MAX_JOURNAL_SNAPSHOT_PATHS - (1 if captured_media is not None else 0)
        uploaded_media = await _async_save_uploaded_journal_photos(
            coordinator,
            uploaded_photos=uploaded_photos,
            expected_run_id=target.expected_run_id,
            run_day=target.run_day,
            now_utc=target.upload_now_utc,
            written_paths=newly_written_paths,
            max_photos=max_uploads,
        )

        # Backfill and camera/upload I/O ran unlocked; re-sync context and drop photos on run
        # rollover or on any validation/save failure inside tick_lock.
        async with coordinator.tick_lock:
            staged = _prepare_and_stage_added_entry(
                coordinator,
                target=target,
                clean_title=clean_title,
                clean_content=clean_content,
                resolved_ai_meta=resolved_ai_meta,
                trichome_reading=trichome_reading,
                cuttings_count=resolved_cuttings,
                raw_tags=tags,
                raw_category=category,
                starred=bool(starred),
                captured_media=captured_media,
                uploaded_media=uploaded_media,
                explicit_snaps=explicit_snaps,
                attach_snapshot=attach_snapshot,
                use_latest_snapshot=use_latest_snapshot,
                exclude_from_timelapse=bool(exclude_from_timelapse),
                burped_ids=burped_ids,
                primary_cam_id=primary_cam_id,
                snapshot_status=snapshot_status,
                temp_c=temp_c,
                rh_pct=rh_pct,
                vpd_kpa=vpd_kpa,
            )
            await _async_save_or_rollback(
                coordinator,
                prev_active_journal=staged.prev_active_journal,
                prev_archived_run=staged.prev_archived_run,
                prev_curing_last_burped=staged.prev_curing_last_burped,
            )
    except BaseException:
        for orphan_path in newly_written_paths:
            await async_delete_snapshot_file(coordinator.hass, orphan_path)
        raise

    await _async_cleanup_media_and_timelapses(
        coordinator,
        paths_to_delete=staged.paths_to_delete,
        target_is_active=target.is_active,
        target_run_id=staged.resolved_run_id,
        affected_cameras=staged.affected_cameras,
        remaining_journal=staged.remaining_journal,
        existing_archived_tl_paths=staged.existing_archived_tls,
    )

    coordinator.emit_lifecycle_activity(
        kind="journal_entry",
        reason_key=staged.entry.category,
        detail=_journal_activity_detail(clean_title, clean_content),
    )
    coordinator.async_notify_journal_updated()
    return staged.entry, staged.snapshot_status, staged.resolved_run_id


async def _async_resolve_updated_timestamp(
    coordinator: KrautControlCoordinator,
    *,
    is_active: bool,
    arch_run: LastRunSummary | None,
    existing: RunJournalEntry,
    parsed_ts: datetime,
) -> tuple[int, str, int, float | None, float | None, float | None]:
    run_day, phase, phase_day = _resolve_run_timestamp_context(
        coordinator,
        is_active=is_active,
        arch_run=arch_run,
        timestamp_utc=parsed_ts,
        archived_fallback_phase=existing.phase,
    )
    temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(
        coordinator.hass,
        coordinator.entry.entry_id,
        parsed_ts,
    )
    return run_day, phase, phase_day, temp_c, rh_pct, vpd_kpa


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


def _apply_journal_entry_patch(
    cur_existing: RunJournalEntry,
    *,
    run_entries: Sequence[RunJournalEntry],
    other_referenced_paths: frozenset[str] = frozenset(),
    title: object,
    content: object,
    text: object,
    body: object,
    tags: object,
    category: object,
    starred: object,
    trichome_provided: bool,
    updated_trichome: TrichomeReading | None,
    cuttings_provided: bool,
    updated_cuttings: int | None,
    ts_update: tuple[datetime, int, str, int, float | None, float | None, float | None] | None,
    snapshot_paths: object,
    exclude_from_timelapse: object,
    media_exclude_from_timelapse: object,
) -> tuple[RunJournalEntry, dict[str, bool], list[JournalMedia], list[str | None]]:
    """Build patched ``RunJournalEntry`` and report timelapse/media side effects."""
    if tags is not UNSET:
        next_tags = _coerce_tags(tags)
    elif category is not UNSET:
        next_tags = normalize_journal_tags(str(category)) if category is not None else ()
    else:
        next_tags = cur_existing.tags

    next_media = (
        _validate_and_resolve_media_paths(
            snapshot_paths,
            run_entries=run_entries,
            existing_media=cur_existing.media,
        )
        if snapshot_paths is not UNSET
        else cur_existing.media
    )
    next_media, changed_tl_flags, affected_cameras = _apply_timelapse_exclusions(
        next_media,
        exclude_from_timelapse=exclude_from_timelapse,
        media_exclude_from_timelapse=media_exclude_from_timelapse,
        run_entries=run_entries,
    )
    if ts_update is not None:
        new_ts = ts_update[0]
        synced_media: list[JournalMedia] = []
        for item in next_media:
            if (
                item.captured_at == cur_existing.timestamp_utc
                and item.file_path not in other_referenced_paths
            ):
                synced_media.append(replace(item, captured_at=new_ts))
                if item.source == "camera" and not item.exclude_from_timelapse:
                    affected_cameras.append(item.camera_id)
            else:
                synced_media.append(item)
        next_media = tuple(synced_media)

    next_title, next_content = _resolve_updated_title_and_content(
        cur_existing,
        title=title,
        content=content,
        text=text,
        body=body,
    )
    next_trichome = updated_trichome if trichome_provided else cur_existing.trichome_reading
    next_cuttings = updated_cuttings if cuttings_provided else cur_existing.cuttings_count
    if next_cuttings is not None and JOURNAL_TAG_CUTTINGS not in next_tags:
        next_tags = normalize_journal_tags([JOURNAL_TAG_CUTTINGS, *next_tags])
    next_starred = bool(starred) if starred is not UNSET else cur_existing.starred

    _ensure_entry_has_content(
        title=next_title,
        content=next_content,
        media=next_media,
        trichome_reading=next_trichome,
        burped_container_ids=cur_existing.burped_container_ids,
        tags=next_tags,
        cuttings_count=next_cuttings,
    )

    next_media_paths = {m.file_path for m in next_media}
    removed_media = [m for m in cur_existing.media if m.file_path not in next_media_paths]
    for m in removed_media:
        if m.source == "camera":
            affected_cameras.append(m.camera_id)

    updated = replace(
        cur_existing,
        timestamp_utc=ts_update[0] if ts_update is not None else cur_existing.timestamp_utc,
        run_day=ts_update[1] if ts_update is not None else cur_existing.run_day,
        phase=ts_update[2] if ts_update is not None else cur_existing.phase,
        phase_day=ts_update[3] if ts_update is not None else cur_existing.phase_day,
        tags=next_tags,
        title=next_title,
        content=next_content,
        starred=next_starred,
        media=next_media,
        trichome_reading=next_trichome,
        cuttings_count=next_cuttings,
        canopy_temp_c=ts_update[4] if ts_update is not None else cur_existing.canopy_temp_c,
        canopy_rh_pct=ts_update[5] if ts_update is not None else cur_existing.canopy_rh_pct,
        leaf_vpd_kpa=ts_update[6] if ts_update is not None else cur_existing.leaf_vpd_kpa,
    )
    return updated, changed_tl_flags, removed_media, affected_cameras


async def async_update_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    entry_id: str,
    title: object = UNSET,
    content: object = UNSET,
    text: object = UNSET,
    body: object = UNSET,
    tags: object = UNSET,
    category: object = UNSET,
    starred: object = UNSET,
    trichome_clear_pct: object = UNSET,
    trichome_cloudy_pct: object = UNSET,
    trichome_amber_pct: object = UNSET,
    cuttings_count: object = UNSET,
    timestamp: object = UNSET,
    snapshot_paths: object = UNSET,
    exclude_from_timelapse: object = UNSET,
    media_exclude_from_timelapse: object = UNSET,
    run_id: str | None = None,
) -> tuple[RunJournalEntry, str]:
    """Edit any field of an existing unified grow journal entry on an active or archived run."""
    is_active, arch_run, _idx, existing = locate_journal_entry(coordinator, entry_id, run_id=run_id)

    trichome_provided = any(
        val is not UNSET for val in (trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct)
    )
    updated_trichome = (
        _parse_trichome_reading(trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct)
        if trichome_provided
        else None
    )
    cuttings_provided = cuttings_count is not UNSET
    updated_cuttings = _parse_cuttings_count(cuttings_count) if cuttings_provided else None

    ts_update: tuple[datetime, int, str, int, float | None, float | None, float | None] | None = (
        None
    )
    if timestamp is not UNSET and timestamp is not None:
        if not isinstance(timestamp, (datetime, str)):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_journal_timestamp",
            )
        parsed_ts = parse_journal_timestamp(timestamp)
        if parsed_ts is not None and parsed_ts != existing.timestamp_utc:
            resolved_ts_ctx = await _async_resolve_updated_timestamp(
                coordinator,
                is_active=is_active,
                arch_run=arch_run,
                existing=existing,
                parsed_ts=parsed_ts,
            )
            ts_update = (parsed_ts, *resolved_ts_ctx)

    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)
    files_to_delete: list[str] = []
    affected_cameras: list[str | None] = []
    existing_archived_tls: tuple[tuple[str, str], ...] = ()
    remaining_journal_snapshot: list[RunJournalEntry] = []

    # Re-locate under tick_lock since unlocked Recorder backfill may overlap state changes.
    async with coordinator.tick_lock:
        cur_is_active, cur_arch, cur_idx, cur_existing = locate_journal_entry(
            coordinator,
            entry_id,
            run_id=run_id,
        )
        if ts_update is not None:
            # Re-validate bounds and derive run/phase context under tick_lock in case
            # finish_run, start_new_run, or phase edits overlapped the unlocked backfill.
            cur_run_day, cur_phase, cur_phase_day = _resolve_run_timestamp_context(
                coordinator,
                is_active=cur_is_active,
                arch_run=cur_arch,
                timestamp_utc=ts_update[0],
                archived_fallback_phase=cur_existing.phase,
            )
            ts_update = (
                ts_update[0],
                cur_run_day,
                cur_phase,
                cur_phase_day,
                ts_update[4],
                ts_update[5],
                ts_update[6],
            )
        run_entries: Sequence[RunJournalEntry] = (
            coordinator.stored_state.current_run_journal
            if cur_is_active
            else (cur_arch.journal if cur_arch is not None else ())
        )
        if cur_arch is not None:
            existing_archived_tls = cur_arch.timelapse_paths

        other_referenced_paths = (
            _collect_other_referenced_media_paths(
                coordinator.stored_state,
                is_active=cur_is_active,
                arch_run=cur_arch,
                run_entries=run_entries,
                exclude_idx=cur_idx,
            )
            if ts_update is not None
            else frozenset()
        )

        updated, changed_tl_flags, removed_media, affected_cameras = _apply_journal_entry_patch(
            cur_existing,
            run_entries=run_entries,
            other_referenced_paths=other_referenced_paths,
            title=title,
            content=content,
            text=text,
            body=body,
            tags=tags,
            category=category,
            starred=starred,
            trichome_provided=trichome_provided,
            updated_trichome=updated_trichome,
            cuttings_provided=cuttings_provided,
            updated_cuttings=updated_cuttings,
            ts_update=ts_update,
            snapshot_paths=snapshot_paths,
            exclude_from_timelapse=exclude_from_timelapse,
            media_exclude_from_timelapse=media_exclude_from_timelapse,
        )

        items = list(run_entries)
        items[cur_idx] = updated
        items = _propagate_timelapse_flags(items, changed_tl_flags)
        kept, evicted = partition_bounded_journal(items, primary_camera_id=primary_cam_id)
        affected_cameras.extend(_evicted_camera_ids(evicted, kept))
        removed_paths = [m.file_path for m in removed_media] + [
            m.file_path for ev_entry in evicted for m in ev_entry.media
        ]

        resolved_run_id, prev_active, prev_arch = _apply_run_journal_update(
            coordinator.stored_state,
            is_active=cur_is_active,
            arch_run=cur_arch,
            kept=kept,
            affected_cameras=affected_cameras,
            primary_cam_id=primary_cam_id,
        )
        remaining_journal_snapshot, existing_archived_tls = _snapshot_timelapse_sync_context(
            coordinator.stored_state,
            is_active=cur_is_active,
            arch_run=cur_arch,
            kept=kept,
        )
        files_to_delete = unreferenced_state_media_paths(removed_paths, coordinator.stored_state)

        prev_burped: dict[str, datetime] | None = None
        if ts_update is not None and updated.burped_container_ids:
            prev_burped = dict(coordinator.stored_state.curing_last_burped)
            _recompute_curing_last_burped(coordinator.stored_state, updated.burped_container_ids)
        await _async_save_or_rollback(
            coordinator,
            prev_active_journal=prev_active,
            prev_archived_run=prev_arch,
            prev_curing_last_burped=prev_burped,
        )

    await _async_cleanup_media_and_timelapses(
        coordinator,
        paths_to_delete=files_to_delete,
        target_is_active=cur_is_active,
        target_run_id=resolved_run_id,
        affected_cameras=affected_cameras,
        remaining_journal=remaining_journal_snapshot,
        existing_archived_tl_paths=existing_archived_tls,
    )

    coordinator.async_notify_journal_updated()
    return updated, resolved_run_id


async def async_delete_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    entry_id: str,
    run_id: str | None = None,
) -> tuple[str, list[str]]:
    """Delete a unified journal entry, remove unreferenced JPEGs, and sync affected timelapses."""
    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)
    files_to_delete: list[str] = []
    affected_cameras: list[str | None] = []
    existing_archived_tls: tuple[tuple[str, str], ...] = ()
    remaining_journal_snapshot: list[RunJournalEntry] = []

    async with coordinator.tick_lock:
        is_active, arch_run, idx, deleted = locate_journal_entry(
            coordinator, entry_id, run_id=run_id
        )
        for m in deleted.media:
            if m.source == "camera":
                affected_cameras.append(m.camera_id)

        if is_active:
            items = list(coordinator.stored_state.current_run_journal)
        else:
            assert arch_run is not None
            items = list(arch_run.journal)
        del items[idx]

        resolved_run_id, prev_active, prev_arch = _apply_run_journal_update(
            coordinator.stored_state,
            is_active=is_active,
            arch_run=arch_run,
            kept=items,
            affected_cameras=affected_cameras,
            primary_cam_id=primary_cam_id,
        )
        remaining_journal_snapshot, existing_archived_tls = _snapshot_timelapse_sync_context(
            coordinator.stored_state,
            is_active=is_active,
            arch_run=arch_run,
            kept=items,
        )
        files_to_delete = unreferenced_state_media_paths(
            deleted.snapshot_paths, coordinator.stored_state
        )

        prev_burped: dict[str, datetime] | None = None
        if deleted.burped_container_ids:
            prev_burped = dict(coordinator.stored_state.curing_last_burped)
            _recompute_curing_last_burped(coordinator.stored_state, deleted.burped_container_ids)
        await _async_save_or_rollback(
            coordinator,
            prev_active_journal=prev_active,
            prev_archived_run=prev_arch,
            prev_curing_last_burped=prev_burped,
        )

    deleted_files = await _async_cleanup_media_and_timelapses(
        coordinator,
        paths_to_delete=files_to_delete,
        target_is_active=is_active,
        target_run_id=resolved_run_id,
        affected_cameras=affected_cameras,
        remaining_journal=remaining_journal_snapshot,
        existing_archived_tl_paths=existing_archived_tls,
    )

    coordinator.async_notify_journal_updated()
    return resolved_run_id, deleted_files
