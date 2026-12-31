"""Journal entry creation workflow (validation, media acquisition, and atomic staging)."""

from __future__ import annotations

import secrets
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..cameras import primary_camera_entity_id
from ..const import DOMAIN, MAX_JOURNAL_SNAPSHOT_PATHS
from ..persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    TrichomeReading,
    partition_bounded_journal,
)
from .context import live_climate_context
from .journal import parse_journal_timestamp
from .journal_media import (
    SnapshotCaptureFn,
    UploadPhotoSaveFn,
    _apply_timelapse_exclusions,
    _async_capture_attached_journal_snapshot,
    _async_cleanup_media_and_timelapses,
    _async_save_uploaded_journal_photos,
    _compose_entry_media,
    _evicted_camera_ids,
    _normalize_explicit_snapshot_args,
    _propagate_timelapse_flags,
    _snapshot_timelapse_sync_context,
)
from .journal_mutations import (
    ClimateBackfillFn,
    _archived_run_upper_bound,
    _journal_mutation_transaction,
    _JournalRollbackGuard,
    _resolve_run_timestamp_context,
    _StagedJournalCleanup,
)
from .journal_validation import (
    _ensure_ai_check_capacity,
    _ensure_entry_has_content,
    _journal_activity_detail,
    _normalize_ai_metadata,
    _normalize_container_ids,
    _parse_cuttings_count,
    _parse_trichome_reading,
    _record_curing_burp_timestamps,
    _resolve_added_title_and_content,
    _resolve_initial_tags,
)
from .lifecycle import UNSET
from .repository import ACTIVE_RUN_SELECTOR
from .snapshots import async_delete_snapshot_file, unreferenced_state_evicted_paths

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

__all__ = [
    "async_add_journal_entry_impl",
]


@dataclass(frozen=True, slots=True)
class _ValidatedAddInputs:
    """Validated user inputs prepared prior to media I/O for ``async_add_journal_entry``."""

    clean_title: str | None
    clean_content: str
    resolved_ai_meta: AiJournalMetadata | None
    trichome_reading: TrichomeReading | None
    cuttings_count: int | None
    burped_ids: tuple[str, ...]
    explicit_snaps: list[str]
    raw_tags: object
    raw_category: object
    starred: bool
    attach_snapshot: bool
    use_latest_snapshot: bool
    exclude_from_timelapse: bool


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
class _AcquiredAddMedia:
    """Media and climate context fetched unlocked before staging under ``tick_lock``."""

    captured_media: JournalMedia | None
    uploaded_media: list[JournalMedia]
    snapshot_status: str | None
    primary_cam_id: str | None
    temp_c: float | None
    rh_pct: float | None
    vpd_kpa: float | None


@dataclass(frozen=True, slots=True)
class _StagedAddResult:
    """Committed add entry, snapshot status, and post-lock cleanup payload."""

    entry: RunJournalEntry
    snapshot_status: str | None
    cleanup: _StagedJournalCleanup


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


def _validate_add_inputs(
    *,
    title: str | None,
    content: str,
    text: str | None,
    body: str | None,
    tags: object,
    category: object,
    starred: bool,
    ai_metadata: AiJournalMetadata | Mapping[str, object] | None,
    trichome_clear_pct: int | None,
    trichome_cloudy_pct: int | None,
    trichome_amber_pct: int | None,
    cuttings_count: int | None,
    curing_container_ids: Sequence[str] | None,
    snapshot_paths: Sequence[str] | None,
    attach_snapshot: bool,
    use_latest_snapshot: bool,
    exclude_from_timelapse: bool,
    uploaded_photos: Sequence[bytes] | None,
) -> _ValidatedAddInputs:
    """Validate and normalize inputs for ``async_add_journal_entry`` before I/O."""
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
    return _ValidatedAddInputs(
        clean_title=clean_title,
        clean_content=clean_content,
        resolved_ai_meta=resolved_ai_meta,
        trichome_reading=trichome_reading,
        cuttings_count=resolved_cuttings,
        burped_ids=burped_ids,
        explicit_snaps=explicit_snaps,
        raw_tags=tags,
        raw_category=category,
        starred=bool(starred),
        attach_snapshot=attach_snapshot,
        use_latest_snapshot=use_latest_snapshot,
        exclude_from_timelapse=bool(exclude_from_timelapse),
    )


def _resolve_locked_add_run(
    coordinator: KrautControlCoordinator,
    *,
    target: _AddTarget,
    has_ai_metadata: bool,
) -> tuple[Sequence[RunJournalEntry], LastRunSummary | None, bool]:
    """Re-resolve active or archived run entries under ``tick_lock`` and verify AI capacity."""
    if target.is_active:
        run_entries: Sequence[RunJournalEntry] = coordinator.stored_state.current_run_journal
        _ensure_ai_check_capacity(run_entries, has_ai_metadata=has_ai_metadata)
        rolled_over = coordinator.stored_state.current_run_id != target.expected_run_id
        return run_entries, None, rolled_over

    fresh_archived = coordinator.find_archived_run(target.expected_run_id)
    if fresh_archived is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="run_not_found",
            translation_placeholders={"run_id": target.expected_run_id},
        )
    _ensure_ai_check_capacity(fresh_archived.journal, has_ai_metadata=has_ai_metadata)
    return fresh_archived.journal, fresh_archived, False


def _resolve_staged_add_media(
    *,
    target: _AddTarget,
    inputs: _ValidatedAddInputs,
    acquired: _AcquiredAddMedia,
    rolled_over: bool,
    run_entries: Sequence[RunJournalEntry],
) -> tuple[
    tuple[JournalMedia, ...],
    str | None,
    dict[str, bool],
    list[str | None],
    list[str],
]:
    """Compose final media attachments, apply exclusions, and collect discarded file paths."""
    changed_tl_flags: dict[str, bool] = {}
    affected_cameras: list[str | None] = []
    snapshot_status = acquired.snapshot_status
    if rolled_over:
        if acquired.captured_media is not None:
            snapshot_status = "discarded_run_changed"
        final_media: tuple[JournalMedia, ...] = ()
    else:
        final_media, snapshot_status = _compose_entry_media(
            captured_media=acquired.captured_media,
            uploaded_media=acquired.uploaded_media,
            explicit_snaps=inputs.explicit_snaps,
            use_latest_snapshot=(
                inputs.use_latest_snapshot
                if target.is_active
                else (not inputs.attach_snapshot and inputs.use_latest_snapshot)
            ),
            run_entries=run_entries,
            snapshot_status=snapshot_status,
        )
        if inputs.exclude_from_timelapse and final_media:
            final_media, changed_tl_flags, affected_cameras = _apply_timelapse_exclusions(
                final_media,
                exclude_from_timelapse=True,
                media_exclude_from_timelapse=UNSET,
                run_entries=run_entries,
            )

    kept_media_paths = {m.file_path for m in final_media}
    discarded_paths: list[str] = []
    if (
        acquired.captured_media is not None
        and acquired.captured_media.file_path not in kept_media_paths
    ):
        discarded_paths.append(acquired.captured_media.file_path)
    discarded_paths.extend(
        item.file_path for item in acquired.uploaded_media if item.file_path not in kept_media_paths
    )
    return final_media, snapshot_status, changed_tl_flags, affected_cameras, discarded_paths


def _stage_added_entry(
    coordinator: KrautControlCoordinator,
    guard: _JournalRollbackGuard,
    *,
    target: _AddTarget,
    inputs: _ValidatedAddInputs,
    acquired: _AcquiredAddMedia,
) -> _StagedAddResult:
    """Mutate ``coordinator.stored_state`` under ``tick_lock`` for an active or archived add."""
    run_entries, fresh_archived, rolled_over = _resolve_locked_add_run(
        coordinator,
        target=target,
        has_ai_metadata=inputs.resolved_ai_meta is not None,
    )
    # Re-validate explicit timestamp bounds and refresh run/phase day under tick_lock in case
    # start_new_run, finish_run, or phase edits overlapped unlocked backfill/media I/O.
    run_day, resolved_phase, phase_day = _resolve_run_timestamp_context(
        coordinator,
        is_active=target.is_active,
        arch_run=fresh_archived,
        timestamp_utc=target.entry_ts,
        validate_active_bounds=target.has_explicit_timestamp,
    )
    (
        final_media,
        snapshot_status,
        changed_tl_flags,
        affected_cameras,
        discarded_paths,
    ) = _resolve_staged_add_media(
        target=target,
        inputs=inputs,
        acquired=acquired,
        rolled_over=rolled_over,
        run_entries=run_entries,
    )
    resolved_tags = _resolve_initial_tags(
        tags=inputs.raw_tags,
        category=inputs.raw_category,
        has_title_or_content=bool(inputs.clean_title or inputs.clean_content),
        has_media=bool(final_media),
        has_trichomes=inputs.trichome_reading is not None,
        has_cuttings=inputs.cuttings_count is not None,
    )
    _ensure_entry_has_content(
        title=inputs.clean_title,
        content=inputs.clean_content,
        media=final_media,
        trichome_reading=inputs.trichome_reading,
        burped_container_ids=inputs.burped_ids,
        tags=resolved_tags,
        cuttings_count=inputs.cuttings_count,
    )
    entry = RunJournalEntry(
        entry_id=secrets.token_hex(6),
        timestamp_utc=target.entry_ts,
        run_day=run_day,
        phase=resolved_phase,
        phase_day=phase_day,
        tags=resolved_tags,
        title=inputs.clean_title,
        content=inputs.clean_content,
        starred=inputs.starred,
        media=final_media,
        ai_metadata=inputs.resolved_ai_meta,
        trichome_reading=inputs.trichome_reading,
        canopy_temp_c=round(acquired.temp_c, 2) if acquired.temp_c is not None else None,
        canopy_rh_pct=round(acquired.rh_pct, 1) if acquired.rh_pct is not None else None,
        leaf_vpd_kpa=round(acquired.vpd_kpa, 2) if acquired.vpd_kpa is not None else None,
        burped_container_ids=inputs.burped_ids,
        cuttings_count=inputs.cuttings_count,
    )

    base_items = _propagate_timelapse_flags(list(run_entries), changed_tl_flags)
    kept, evicted = partition_bounded_journal(
        [*base_items, entry],
        primary_camera_id=acquired.primary_cam_id,
    )
    affected_cameras.extend(_evicted_camera_ids(evicted, kept))
    resolved_run_id = guard.apply_journal_update(
        is_active=target.is_active,
        arch_run=fresh_archived,
        kept=kept,
        affected_cameras=affected_cameras,
        primary_cam_id=acquired.primary_cam_id,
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
    if inputs.burped_ids and any(item.entry_id == entry.entry_id for item in kept):
        guard.snapshot_curing_burps()
        _record_curing_burp_timestamps(coordinator.stored_state, inputs.burped_ids, target.entry_ts)

    return _StagedAddResult(
        entry=entry,
        snapshot_status=snapshot_status,
        cleanup=_StagedJournalCleanup(
            resolved_run_id=resolved_run_id,
            target_is_active=target.is_active,
            paths_to_delete=paths_to_delete,
            affected_cameras=affected_cameras,
            remaining_journal=remaining_for_sync,
            existing_archived_tls=existing_archived_tls,
        ),
    )


async def _async_acquire_add_context(
    coordinator: KrautControlCoordinator,
    *,
    target: _AddTarget,
    inputs: _ValidatedAddInputs,
    now_utc: datetime,
    camera_entity_id: str | None,
    uploaded_photos: Sequence[bytes] | None,
    newly_written_paths: list[str],
    backfill_climate: ClimateBackfillFn,
    capture_snapshot: SnapshotCaptureFn,
    save_uploaded_photo: UploadPhotoSaveFn,
) -> _AcquiredAddMedia:
    """Resolve climate context, capture optional snapshot, and persist uploaded photos."""
    if target.is_backdated:
        temp_c, rh_pct, vpd_kpa = await backfill_climate(
            coordinator.hass,
            coordinator.entry.entry_id,
            target.entry_ts,
        )
    else:
        temp_c, rh_pct, vpd_kpa = live_climate_context(coordinator)

    captured_media: JournalMedia | None = None
    snapshot_status = target.initial_snapshot_status
    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)

    if target.is_active and inputs.attach_snapshot:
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
            exclude_from_timelapse=inputs.exclude_from_timelapse,
            capture_snapshot=capture_snapshot,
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
        save_photo=save_uploaded_photo,
    )
    return _AcquiredAddMedia(
        captured_media=captured_media,
        uploaded_media=uploaded_media,
        snapshot_status=snapshot_status,
        primary_cam_id=primary_cam_id,
        temp_c=temp_c,
        rh_pct=rh_pct,
        vpd_kpa=vpd_kpa,
    )


async def async_add_journal_entry_impl(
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
    backfill_climate: ClimateBackfillFn,
    capture_snapshot: SnapshotCaptureFn,
    save_uploaded_photo: UploadPhotoSaveFn,
) -> tuple[RunJournalEntry, str | None, str]:
    """Record a unified dated grow-journal entry with climate context (live or Recorder backfill)."""
    inputs = _validate_add_inputs(
        title=title,
        content=content,
        text=text,
        body=body,
        tags=tags,
        category=category,
        starred=starred,
        ai_metadata=ai_metadata,
        trichome_clear_pct=trichome_clear_pct,
        trichome_cloudy_pct=trichome_cloudy_pct,
        trichome_amber_pct=trichome_amber_pct,
        cuttings_count=cuttings_count,
        curing_container_ids=curing_container_ids,
        snapshot_paths=snapshot_paths,
        attach_snapshot=attach_snapshot,
        use_latest_snapshot=use_latest_snapshot,
        exclude_from_timelapse=exclude_from_timelapse,
        uploaded_photos=uploaded_photos,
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
        has_ai_metadata=inputs.resolved_ai_meta is not None,
    )

    newly_written_paths: list[str] = []
    try:
        acquired = await _async_acquire_add_context(
            coordinator,
            target=target,
            inputs=inputs,
            now_utc=now_utc,
            camera_entity_id=camera_entity_id,
            uploaded_photos=uploaded_photos,
            newly_written_paths=newly_written_paths,
            backfill_climate=backfill_climate,
            capture_snapshot=capture_snapshot,
            save_uploaded_photo=save_uploaded_photo,
        )
        # Backfill and camera/upload I/O ran unlocked; re-sync context and drop photos on run
        # rollover or on any validation/save failure inside tick_lock.
        async with _journal_mutation_transaction(coordinator) as guard:
            staged = _stage_added_entry(
                coordinator,
                guard,
                target=target,
                inputs=inputs,
                acquired=acquired,
            )
    except BaseException:
        for orphan_path in newly_written_paths:
            await async_delete_snapshot_file(coordinator.hass, orphan_path)
        raise

    await _async_cleanup_media_and_timelapses(
        coordinator,
        paths_to_delete=staged.cleanup.paths_to_delete,
        target_is_active=staged.cleanup.target_is_active,
        target_run_id=staged.cleanup.resolved_run_id,
        affected_cameras=staged.cleanup.affected_cameras,
        remaining_journal=staged.cleanup.remaining_journal,
        existing_archived_tl_paths=staged.cleanup.existing_archived_tls,
    )
    coordinator.emit_lifecycle_activity(
        kind="journal_entry",
        reason_key=staged.entry.category,
        detail=_journal_activity_detail(inputs.clean_title, inputs.clean_content),
    )
    coordinator.async_notify_journal_updated()
    return staged.entry, staged.snapshot_status, staged.cleanup.resolved_run_id
