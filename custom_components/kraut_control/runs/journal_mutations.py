"""Shared journal staging/rollback transaction and update/delete workflows."""

from __future__ import annotations

from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from datetime import datetime
from typing import TYPE_CHECKING

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..cameras import primary_camera_entity_id
from ..const import DOMAIN, JOURNAL_TAG_CUTTINGS
from ..engine import GrowthPhase
from ..persistence import (
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
    TrichomeReading,
    normalize_journal_tags,
    partition_bounded_journal,
)
from .journal import parse_journal_timestamp, validate_timestamp_in_run_bounds
from .journal_media import (
    _apply_timelapse_exclusions,
    _async_cleanup_media_and_timelapses,
    _collect_other_referenced_media_paths,
    _evicted_camera_ids,
    _propagate_timelapse_flags,
    _snapshot_timelapse_sync_context,
    _validate_and_resolve_media_paths,
)
from .journal_validation import (
    _coerce_tags,
    _ensure_entry_has_content,
    _parse_cuttings_count,
    _parse_trichome_reading,
    _recompute_curing_last_burped,
    _resolve_updated_title_and_content,
    locate_journal_entry,
)
from .lifecycle import UNSET, resolve_run_context_for_timestamp
from .repository import normalize_run_selector, runs_of
from .snapshot_service import prune_archived_timelapses_below_threshold
from .snapshots import unreferenced_state_media_paths

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

__all__ = [
    "ClimateBackfillFn",
    "_JournalRollbackGuard",
    "_StagedJournalCleanup",
    "_archived_run_upper_bound",
    "_journal_mutation_transaction",
    "_resolve_run_timestamp_context",
    "async_delete_journal_entry",
    "async_update_journal_entry_impl",
]

type ClimateBackfillFn = Callable[
    [HomeAssistant, str, datetime],
    Awaitable[tuple[float | None, float | None, float | None]],
]
type _TimestampUpdate = tuple[datetime, int, str, int, float | None, float | None, float | None]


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


@dataclass(slots=True)
class _JournalRollbackGuard:
    """Captures mutated stored-state slices and restores them on any staging or save error."""

    coordinator: KrautControlCoordinator
    prev_active_journal: list[RunJournalEntry] | None = None
    prev_archived_run: LastRunSummary | None = None
    prev_curing_last_burped: dict[str, datetime] | None = None

    def apply_journal_update(
        self,
        *,
        is_active: bool,
        arch_run: LastRunSummary | None,
        kept: list[RunJournalEntry],
        affected_cameras: Sequence[str | None],
        primary_cam_id: str | None,
    ) -> str:
        run_id, prev_active, prev_arch = _apply_run_journal_update(
            self.coordinator.stored_state,
            is_active=is_active,
            arch_run=arch_run,
            kept=kept,
            affected_cameras=affected_cameras,
            primary_cam_id=primary_cam_id,
        )
        self.prev_active_journal = prev_active
        self.prev_archived_run = prev_arch
        return run_id

    def snapshot_curing_burps(self) -> None:
        self.prev_curing_last_burped = dict(self.coordinator.stored_state.curing_last_burped)

    def restore(self) -> None:
        state = self.coordinator.stored_state
        if self.prev_active_journal is not None:
            state.current_run_journal = self.prev_active_journal
        if self.prev_archived_run is not None:
            state.update_archived_run(self.prev_archived_run)
        if self.prev_curing_last_burped is not None:
            state.curing_last_burped = self.prev_curing_last_burped


@asynccontextmanager
async def _journal_mutation_transaction(
    coordinator: KrautControlCoordinator,
) -> AsyncIterator[_JournalRollbackGuard]:
    """Acquire ``tick_lock``, persist mutated journal state, and roll back on any failure."""
    async with coordinator.tick_lock:
        guard = _JournalRollbackGuard(coordinator=coordinator)
        try:
            yield guard
            await coordinator.store.async_save(coordinator.stored_state)
        except BaseException:
            guard.restore()
            raise


@dataclass(frozen=True, slots=True)
class _StagedJournalCleanup:
    """Post-lock file deletion and timelapse synchronization payload."""

    resolved_run_id: str
    target_is_active: bool
    paths_to_delete: list[str]
    affected_cameras: list[str | None]
    remaining_journal: list[RunJournalEntry]
    existing_archived_tls: tuple[tuple[str, str], ...]


@dataclass(frozen=True, slots=True)
class _JournalEntryPatchSpec:
    """Validated field patch values applied to an existing journal entry under ``tick_lock``."""

    title: object
    content: object
    text: object
    body: object
    tags: object
    category: object
    starred: object
    trichome_provided: bool
    updated_trichome: TrichomeReading | None
    cuttings_provided: bool
    updated_cuttings: int | None
    snapshot_paths: object
    exclude_from_timelapse: object
    media_exclude_from_timelapse: object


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


def _resolve_patched_media_and_timelapse(
    cur_existing: RunJournalEntry,
    *,
    run_entries: Sequence[RunJournalEntry],
    other_referenced_paths: frozenset[str],
    ts_update: _TimestampUpdate | None,
    patch: _JournalEntryPatchSpec,
) -> tuple[tuple[JournalMedia, ...], dict[str, bool], list[JournalMedia], list[str | None]]:
    """Patch media links, timelapse flags, and unshared media capture timestamps."""
    next_media = (
        _validate_and_resolve_media_paths(
            patch.snapshot_paths,
            run_entries=run_entries,
            existing_media=cur_existing.media,
        )
        if patch.snapshot_paths is not UNSET
        else cur_existing.media
    )
    next_media, changed_tl_flags, affected_cameras = _apply_timelapse_exclusions(
        next_media,
        exclude_from_timelapse=patch.exclude_from_timelapse,
        media_exclude_from_timelapse=patch.media_exclude_from_timelapse,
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

    next_media_paths = {m.file_path for m in next_media}
    removed_media = [m for m in cur_existing.media if m.file_path not in next_media_paths]
    for m in removed_media:
        if m.source == "camera":
            affected_cameras.append(m.camera_id)

    return next_media, changed_tl_flags, removed_media, affected_cameras


def _apply_journal_entry_patch(
    cur_existing: RunJournalEntry,
    *,
    run_entries: Sequence[RunJournalEntry],
    other_referenced_paths: frozenset[str],
    ts_update: _TimestampUpdate | None,
    patch: _JournalEntryPatchSpec,
) -> tuple[RunJournalEntry, dict[str, bool], list[JournalMedia], list[str | None]]:
    """Build patched ``RunJournalEntry`` and report timelapse/media side effects."""
    if patch.tags is not UNSET:
        next_tags = _coerce_tags(patch.tags)
    elif patch.category is not UNSET:
        next_tags = (
            normalize_journal_tags(str(patch.category)) if patch.category is not None else ()
        )
    else:
        next_tags = cur_existing.tags

    next_media, changed_tl_flags, removed_media, affected_cameras = (
        _resolve_patched_media_and_timelapse(
            cur_existing,
            run_entries=run_entries,
            other_referenced_paths=other_referenced_paths,
            ts_update=ts_update,
            patch=patch,
        )
    )
    next_title, next_content = _resolve_updated_title_and_content(
        cur_existing,
        title=patch.title,
        content=patch.content,
        text=patch.text,
        body=patch.body,
    )
    next_trichome = (
        patch.updated_trichome if patch.trichome_provided else cur_existing.trichome_reading
    )
    next_cuttings = (
        patch.updated_cuttings if patch.cuttings_provided else cur_existing.cuttings_count
    )
    if next_cuttings is not None and JOURNAL_TAG_CUTTINGS not in next_tags:
        next_tags = normalize_journal_tags([JOURNAL_TAG_CUTTINGS, *next_tags])
    next_starred = bool(patch.starred) if patch.starred is not UNSET else cur_existing.starred

    _ensure_entry_has_content(
        title=next_title,
        content=next_content,
        media=next_media,
        trichome_reading=next_trichome,
        burped_container_ids=cur_existing.burped_container_ids,
        tags=next_tags,
        cuttings_count=next_cuttings,
    )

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


async def _async_prepare_update_timestamp(
    coordinator: KrautControlCoordinator,
    *,
    timestamp: object,
    is_active: bool,
    arch_run: LastRunSummary | None,
    existing: RunJournalEntry,
    backfill_climate: ClimateBackfillFn,
) -> _TimestampUpdate | None:
    """Validate an updated timestamp and fetch Recorder climate backfill when it changed."""
    if timestamp is UNSET or timestamp is None:
        return None
    if not isinstance(timestamp, (datetime, str)):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_journal_timestamp",
        )
    parsed_ts = parse_journal_timestamp(timestamp)
    if parsed_ts is None or parsed_ts == existing.timestamp_utc:
        return None
    run_day, phase, phase_day = _resolve_run_timestamp_context(
        coordinator,
        is_active=is_active,
        arch_run=arch_run,
        timestamp_utc=parsed_ts,
        archived_fallback_phase=existing.phase,
    )
    temp_c, rh_pct, vpd_kpa = await backfill_climate(
        coordinator.hass,
        coordinator.entry.entry_id,
        parsed_ts,
    )
    return parsed_ts, run_day, phase, phase_day, temp_c, rh_pct, vpd_kpa


def _stage_updated_entry(
    coordinator: KrautControlCoordinator,
    guard: _JournalRollbackGuard,
    *,
    entry_id: str,
    run_id: str | None,
    primary_cam_id: str | None,
    ts_update: _TimestampUpdate | None,
    patch: _JournalEntryPatchSpec,
) -> tuple[RunJournalEntry, _StagedJournalCleanup]:
    """Re-locate, patch, and stage an updated journal entry under ``tick_lock``."""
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
        ts_update=ts_update,
        patch=patch,
    )

    items = list(run_entries)
    items[cur_idx] = updated
    items = _propagate_timelapse_flags(items, changed_tl_flags)
    kept, evicted = partition_bounded_journal(items, primary_camera_id=primary_cam_id)
    affected_cameras.extend(_evicted_camera_ids(evicted, kept))
    removed_paths = [m.file_path for m in removed_media] + [
        m.file_path for ev_entry in evicted for m in ev_entry.media
    ]

    resolved_run_id = guard.apply_journal_update(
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

    if ts_update is not None and updated.burped_container_ids:
        guard.snapshot_curing_burps()
        _recompute_curing_last_burped(coordinator.stored_state, updated.burped_container_ids)

    return updated, _StagedJournalCleanup(
        resolved_run_id=resolved_run_id,
        target_is_active=cur_is_active,
        paths_to_delete=files_to_delete,
        affected_cameras=affected_cameras,
        remaining_journal=remaining_journal_snapshot,
        existing_archived_tls=existing_archived_tls,
    )


async def async_update_journal_entry_impl(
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
    backfill_climate: ClimateBackfillFn,
) -> tuple[RunJournalEntry, str]:
    """Edit any field of an existing unified grow journal entry on an active or archived run."""
    is_active, arch_run, _idx, existing = locate_journal_entry(coordinator, entry_id, run_id=run_id)
    trichome_provided = any(
        val is not UNSET for val in (trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct)
    )
    cuttings_provided = cuttings_count is not UNSET
    patch = _JournalEntryPatchSpec(
        title=title,
        content=content,
        text=text,
        body=body,
        tags=tags,
        category=category,
        starred=starred,
        trichome_provided=trichome_provided,
        updated_trichome=(
            _parse_trichome_reading(trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct)
            if trichome_provided
            else None
        ),
        cuttings_provided=cuttings_provided,
        updated_cuttings=_parse_cuttings_count(cuttings_count) if cuttings_provided else None,
        snapshot_paths=snapshot_paths,
        exclude_from_timelapse=exclude_from_timelapse,
        media_exclude_from_timelapse=media_exclude_from_timelapse,
    )
    ts_update = await _async_prepare_update_timestamp(
        coordinator,
        timestamp=timestamp,
        is_active=is_active,
        arch_run=arch_run,
        existing=existing,
        backfill_climate=backfill_climate,
    )
    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)

    # Re-locate under tick_lock since unlocked Recorder backfill may overlap state changes.
    async with _journal_mutation_transaction(coordinator) as guard:
        updated, cleanup = _stage_updated_entry(
            coordinator,
            guard,
            entry_id=entry_id,
            run_id=run_id,
            primary_cam_id=primary_cam_id,
            ts_update=ts_update,
            patch=patch,
        )

    await _async_cleanup_media_and_timelapses(
        coordinator,
        paths_to_delete=cleanup.paths_to_delete,
        target_is_active=cleanup.target_is_active,
        target_run_id=cleanup.resolved_run_id,
        affected_cameras=cleanup.affected_cameras,
        remaining_journal=cleanup.remaining_journal,
        existing_archived_tl_paths=cleanup.existing_archived_tls,
    )
    coordinator.async_notify_journal_updated()
    return updated, cleanup.resolved_run_id


async def async_delete_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    entry_id: str,
    run_id: str | None = None,
) -> tuple[str, list[str]]:
    """Delete a unified journal entry, remove unreferenced JPEGs, and sync affected timelapses."""
    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)

    async with _journal_mutation_transaction(coordinator) as guard:
        is_active, arch_run, idx, deleted = locate_journal_entry(
            coordinator, entry_id, run_id=run_id
        )
        affected_cameras: list[str | None] = [
            m.camera_id for m in deleted.media if m.source == "camera"
        ]
        if is_active:
            items = list(coordinator.stored_state.current_run_journal)
        else:
            assert arch_run is not None
            items = list(arch_run.journal)
        del items[idx]

        resolved_run_id = guard.apply_journal_update(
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
        if deleted.burped_container_ids:
            guard.snapshot_curing_burps()
            _recompute_curing_last_burped(coordinator.stored_state, deleted.burped_container_ids)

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
