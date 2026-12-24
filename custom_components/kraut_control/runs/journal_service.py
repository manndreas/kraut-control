"""Unified Grow Journal CRUD operations for KrautControl."""

from __future__ import annotations

import secrets
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..advisors.ai import ALL_AI_SECTIONS
from ..cameras import camera_display_label, primary_camera_entity_id
from ..const import (
    AI_CONVERSATION_MAX_TURNS,
    DOMAIN,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    JOURNAL_TAG_TRICHOME_CHECK,
    MAX_AI_CHECK_ENTRIES_PER_RUN,
    MAX_JOURNAL_BODY_LENGTH,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TEXT_LENGTH,
)
from ..engine import GrowthPhase
from ..persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
    TrichomeReading,
    normalize_journal_tags,
    partition_bounded_journal,
)
from ..persistence.codec.runs import ai_metadata_from_dict, parse_trichome_values
from .context import live_climate_context
from .journal import (
    async_backfill_climate_context,
    parse_journal_timestamp,
    validate_timestamp_in_run_bounds,
)
from .lifecycle import UNSET, resolve_run_context_for_timestamp
from .repository import runs_of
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


def _normalize_journal_body(raw_body: str | None) -> str | None:
    if not isinstance(raw_body, str):
        return None
    cleaned = raw_body.strip()[:MAX_JOURNAL_BODY_LENGTH]
    return cleaned if cleaned else None


def _parse_trichome_reading(
    clear_pct: Any,
    cloudy_pct: Any,
    amber_pct: Any,
) -> TrichomeReading | None:
    """Validate optional trichome percentage split (0..100 integers summing to 100)."""
    raw_vals = (clear_pct, cloudy_pct, amber_pct)
    if all(v is None or v is UNSET for v in raw_vals):
        return None
    parsed = parse_trichome_values(*raw_vals, require_exact_int=True)
    if parsed is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_trichome_reading",
        )
    return parsed


_MAX_AI_TASK_ENTITY_LENGTH = 128
_MAX_AI_LANGUAGE_LENGTH = 16


def _normalize_ai_metadata(
    raw: AiJournalMetadata | Mapping[str, Any] | None,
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


def _resolve_initial_tags(
    *,
    tags: Any,
    category: Any,
    has_text_or_body: bool,
    has_media: bool,
    has_trichomes: bool,
) -> tuple[str, ...]:
    if tags is not UNSET:
        return normalize_journal_tags(tags)
    if category is not UNSET and category is not None:
        return normalize_journal_tags(str(category))
    if not has_text_or_body:
        if has_media:
            return (JOURNAL_TAG_SNAPSHOT,)
        if has_trichomes:
            return (JOURNAL_TAG_TRICHOME_CHECK,)
    return (JOURNAL_TAG_NOTE,)


def _journal_activity_detail(clean_text: str, clean_body: str | None) -> str:
    """Return a concise single-line activity summary from note text or Markdown body."""
    if clean_text:
        return " ".join(clean_text.splitlines()).strip()[:120]
    if clean_body:
        for line in clean_body.splitlines():
            trimmed = line.strip()
            if trimmed:
                return trimmed[:120]
    return ""


def _ensure_entry_has_content(
    *,
    text: str,
    body: str | None,
    media: Sequence[JournalMedia],
    trichome_reading: TrichomeReading | None,
    burped_container_ids: Sequence[str],
    tags: Sequence[str],
) -> None:
    if (
        text
        or (body is not None and body.strip())
        or media
        or trichome_reading is not None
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
    if not container_ids:
        return ()
    return tuple(
        dict.fromkeys(cid.strip() for cid in container_ids if isinstance(cid, str) and cid.strip())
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
    all_entries: list[RunJournalEntry] = list(stored_state.current_run_journal)
    for run in runs_of(stored_state).archived:
        all_entries.extend(run.journal)
    for entry in all_entries:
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
            translation_placeholders={"run_id": run_id or ""},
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
            if m.file_path not in media_by_path:
                media_by_path[m.file_path] = m
    return media_by_path


def _normalize_explicit_snapshot_args(
    snapshot_paths: Sequence[str] | None,
) -> list[str]:
    merged: list[str] = []
    if snapshot_paths is not None:
        for item in snapshot_paths:
            if isinstance(item, str) and item.strip() and item.strip() not in merged:
                merged.append(item.strip())
    return merged


def _validate_and_resolve_media_paths(
    raw_paths: Any,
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
    for m in existing_media:
        known.setdefault(m.file_path, m)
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
    written_paths: list[str] | None = None,
) -> list[JournalMedia]:
    if not uploaded_photos:
        return []
    saved: list[JournalMedia] = []
    for raw_photo in uploaded_photos[:MAX_JOURNAL_SNAPSHOT_PATHS]:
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
            if written_paths is not None:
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
    for rel_path in paths_to_delete:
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


@dataclass(frozen=True, slots=True)
class _AddTarget:
    """Resolved active or archived target context for ``async_add_journal_entry``."""

    is_active: bool
    expected_run_id: str
    entry_ts: datetime
    is_backdated: bool
    run_day: int
    phase: str
    phase_day: int
    upload_now_utc: datetime
    initial_snapshot_status: str | None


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
    if req_lower == "current":
        return False
    cur_run_lower = coordinator.stored_state.current_run_id.lower()
    if req_lower != cur_run_lower:
        return True
    arch = coordinator.find_archived_run(req_run_id)
    if arch is None:
        return False
    arch_upper = arch.drying_finished_at or arch.finished_at
    return parsed_ts is None or parsed_ts <= arch_upper + timedelta(seconds=60)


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
        upper_bound = archived.drying_finished_at or archived.finished_at
        entry_ts = parsed_ts if parsed_ts is not None else upper_bound
        validate_timestamp_in_run_bounds(
            target_utc=entry_ts,
            lower_utc=archived.started_at,
            upper_utc=upper_bound,
        )
        run_day, phase, phase_day = resolve_run_context_for_timestamp(
            timestamp_utc=entry_ts,
            run_started_at=archived.started_at,
            phase_history=archived.phase_history,
            fallback_phase=(
                archived.phase_history[-1].phase
                if archived.phase_history
                else GrowthPhase.EARLY_VEG.value
            ),
            fallback_phase_started_at=archived.started_at,
        )
        return _AddTarget(
            is_active=False,
            expected_run_id=archived.run_id,
            entry_ts=entry_ts,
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
    counters = coordinator.stored_state.counters
    # 120s grace absorbs UI submit lag so "now" entries use live telemetry and fresh photos.
    is_backdated = parsed_ts is not None and abs((now_utc - parsed_ts).total_seconds()) > 120.0
    entry_ts = parsed_ts if parsed_ts is not None else now_utc
    if parsed_ts is not None:
        validate_timestamp_in_run_bounds(
            target_utc=entry_ts,
            lower_utc=counters.run_started_at,
            upper_utc=now_utc,
        )
    run_day, phase, phase_day = resolve_run_context_for_timestamp(
        timestamp_utc=entry_ts,
        run_started_at=counters.run_started_at,
        phase_history=coordinator.stored_state.current_run_phase_history,
        fallback_phase=coordinator.stored_state.active_phase.value,
        fallback_phase_started_at=counters.phase_started_at,
    )
    return _AddTarget(
        is_active=True,
        expected_run_id=coordinator.stored_state.current_run_id,
        entry_ts=entry_ts,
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
    clean_text: str,
    clean_body: str | None,
    resolved_ai_meta: AiJournalMetadata | None,
    trichome_reading: TrichomeReading | None,
    raw_tags: Any,
    raw_category: Any,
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
) -> tuple[
    RunJournalEntry,
    str | None,
    str,
    list[str],
    list[str | None],
    list[RunJournalEntry],
    tuple[tuple[str, str], ...],
]:
    """Mutate ``coordinator.stored_state`` under ``tick_lock`` for an active or archived add."""
    run_day, resolved_phase, phase_day = target.run_day, target.phase, target.phase_day
    discarded_paths: list[str] = []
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

    if rolled_over:
        cur_counters = coordinator.stored_state.counters
        run_day, resolved_phase, phase_day = resolve_run_context_for_timestamp(
            timestamp_utc=target.entry_ts,
            run_started_at=cur_counters.run_started_at,
            phase_history=coordinator.stored_state.current_run_phase_history,
            fallback_phase=coordinator.stored_state.active_phase.value,
            fallback_phase_started_at=cur_counters.phase_started_at,
        )
        if captured_media is not None:
            discarded_paths.append(captured_media.file_path)
            snapshot_status = "discarded_run_changed"
        discarded_paths.extend(item.file_path for item in uploaded_media)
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

    resolved_tags = _resolve_initial_tags(
        tags=raw_tags,
        category=raw_category,
        has_text_or_body=bool(clean_text or clean_body),
        has_media=bool(final_media),
        has_trichomes=trichome_reading is not None,
    )
    _ensure_entry_has_content(
        text=clean_text,
        body=clean_body,
        media=final_media,
        trichome_reading=trichome_reading,
        burped_container_ids=burped_ids,
        tags=resolved_tags,
    )

    entry = RunJournalEntry(
        entry_id=secrets.token_hex(6),
        timestamp_utc=target.entry_ts,
        run_day=run_day,
        phase=resolved_phase,
        phase_day=phase_day,
        tags=resolved_tags,
        text=clean_text,
        body=clean_body,
        starred=starred,
        media=final_media,
        ai_metadata=resolved_ai_meta,
        trichome_reading=trichome_reading,
        canopy_temp_c=round(temp_c, 2) if temp_c is not None else None,
        canopy_rh_pct=round(rh_pct, 1) if rh_pct is not None else None,
        leaf_vpd_kpa=round(vpd_kpa, 2) if vpd_kpa is not None else None,
        burped_container_ids=burped_ids,
    )

    if target.is_active:
        if changed_tl_flags:
            coordinator.stored_state.current_run_journal = _propagate_timelapse_flags(
                coordinator.stored_state.current_run_journal,
                changed_tl_flags,
            )
        evicted = coordinator.stored_state.append_journal_entry(
            entry, primary_camera_id=primary_cam_id
        )
        remaining_journal = list(coordinator.stored_state.current_run_journal)
        resolved_run_id = coordinator.stored_state.current_run_id
    else:
        assert fresh_archived is not None
        base_items = _propagate_timelapse_flags(list(fresh_archived.journal), changed_tl_flags)
        kept, evicted = partition_bounded_journal(
            [*base_items, entry],
            primary_camera_id=primary_cam_id,
        )
        remaining_journal = list(kept)
        updated_arch = replace(fresh_archived, journal=tuple(kept))
        if affected_cameras:
            updated_arch = prune_archived_timelapses_below_threshold(
                updated_arch,
                affected_camera_ids=affected_cameras,
                primary_cam_id=primary_cam_id,
            )
        coordinator.stored_state.update_archived_run(updated_arch)
        resolved_run_id = fresh_archived.run_id

    paths_to_delete = [
        *discarded_paths,
        *unreferenced_state_evicted_paths(evicted, coordinator.stored_state),
    ]
    _record_curing_burp_timestamps(coordinator.stored_state, burped_ids, target.entry_ts)
    return (
        entry,
        snapshot_status,
        resolved_run_id,
        paths_to_delete,
        affected_cameras,
        remaining_journal,
        existing_archived_tls,
    )


async def async_add_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    text: str = "",
    tags: Any = UNSET,
    category: Any = UNSET,
    starred: bool = False,
    body: str | None = None,
    ai_metadata: AiJournalMetadata | Mapping[str, Any] | None = None,
    trichome_clear_pct: int | None = None,
    trichome_cloudy_pct: int | None = None,
    trichome_amber_pct: int | None = None,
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
    clean_text = text.strip()[:MAX_JOURNAL_TEXT_LENGTH] if isinstance(text, str) else ""
    clean_body = _normalize_journal_body(body)
    resolved_ai_meta = _normalize_ai_metadata(ai_metadata)
    trichome_reading = _parse_trichome_reading(
        trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct
    )
    burped_ids = _normalize_container_ids(curing_container_ids)
    explicit_snaps = _normalize_explicit_snapshot_args(snapshot_paths)
    has_potential_media = bool(
        attach_snapshot or use_latest_snapshot or explicit_snaps or uploaded_photos
    )
    preliminary_tags = _resolve_initial_tags(
        tags=tags,
        category=category,
        has_text_or_body=bool(clean_text or clean_body),
        has_media=has_potential_media,
        has_trichomes=trichome_reading is not None,
    )
    if not has_potential_media:
        _ensure_entry_has_content(
            text=clean_text,
            body=clean_body,
            media=(),
            trichome_reading=trichome_reading,
            burped_container_ids=burped_ids,
            tags=preliminary_tags,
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

        uploaded_media = await _async_save_uploaded_journal_photos(
            coordinator,
            uploaded_photos=uploaded_photos,
            expected_run_id=target.expected_run_id,
            run_day=target.run_day,
            now_utc=target.upload_now_utc,
            written_paths=newly_written_paths,
        )

        # Backfill and camera/upload I/O ran unlocked; re-sync context and drop photos on run
        # rollover or on any validation/save failure inside tick_lock.
        async with coordinator.tick_lock:
            (
                entry,
                snapshot_status,
                resolved_run_id,
                paths_to_delete,
                affected_cameras,
                remaining_journal,
                existing_archived_tls,
            ) = _prepare_and_stage_added_entry(
                coordinator,
                target=target,
                clean_text=clean_text,
                clean_body=clean_body,
                resolved_ai_meta=resolved_ai_meta,
                trichome_reading=trichome_reading,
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
            await coordinator.store.async_save(coordinator.stored_state)
    except BaseException:
        for orphan_path in newly_written_paths:
            await async_delete_snapshot_file(coordinator.hass, orphan_path)
        raise

    await _async_cleanup_media_and_timelapses(
        coordinator,
        paths_to_delete=paths_to_delete,
        target_is_active=target.is_active,
        target_run_id=resolved_run_id,
        affected_cameras=affected_cameras,
        remaining_journal=remaining_journal,
        existing_archived_tl_paths=existing_archived_tls,
    )

    coordinator.emit_lifecycle_activity(
        kind="journal_entry",
        reason_key=entry.category,
        detail=_journal_activity_detail(clean_text, clean_body),
    )
    coordinator.async_notify_journal_updated()
    return entry, snapshot_status, resolved_run_id


def _resolve_locked_timestamp_context(
    coordinator: KrautControlCoordinator,
    *,
    is_active: bool,
    arch_run: LastRunSummary | None,
    existing: RunJournalEntry,
    parsed_ts: datetime,
) -> tuple[int, str, int]:
    """Validate ``parsed_ts`` against current run bounds and resolve ``(run_day, phase, phase_day)``."""
    if is_active:
        counters = coordinator.stored_state.counters
        validate_timestamp_in_run_bounds(
            target_utc=parsed_ts,
            lower_utc=counters.run_started_at,
            upper_utc=dt_util.utcnow(),
        )
        return resolve_run_context_for_timestamp(
            timestamp_utc=parsed_ts,
            run_started_at=counters.run_started_at,
            phase_history=coordinator.stored_state.current_run_phase_history,
            fallback_phase=coordinator.stored_state.active_phase.value,
            fallback_phase_started_at=counters.phase_started_at,
        )
    assert arch_run is not None
    validate_timestamp_in_run_bounds(
        target_utc=parsed_ts,
        lower_utc=arch_run.started_at,
        upper_utc=arch_run.drying_finished_at or arch_run.finished_at,
    )
    return resolve_run_context_for_timestamp(
        timestamp_utc=parsed_ts,
        run_started_at=arch_run.started_at,
        phase_history=arch_run.phase_history,
        fallback_phase=existing.phase,
        fallback_phase_started_at=arch_run.started_at,
    )


async def _async_resolve_updated_timestamp(
    coordinator: KrautControlCoordinator,
    *,
    is_active: bool,
    arch_run: LastRunSummary | None,
    existing: RunJournalEntry,
    parsed_ts: datetime,
) -> tuple[int, str, int, float | None, float | None, float | None]:
    run_day, phase, phase_day = _resolve_locked_timestamp_context(
        coordinator,
        is_active=is_active,
        arch_run=arch_run,
        existing=existing,
        parsed_ts=parsed_ts,
    )
    temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(
        coordinator.hass,
        coordinator.entry.entry_id,
        parsed_ts,
    )
    return run_day, phase, phase_day, temp_c, rh_pct, vpd_kpa


def _apply_timelapse_exclusions(
    media: tuple[JournalMedia, ...],
    *,
    exclude_from_timelapse: Any,
    media_exclude_from_timelapse: Any,
    run_entries: Sequence[RunJournalEntry] = (),
) -> tuple[tuple[JournalMedia, ...], dict[str, bool], list[str | None]]:
    """Apply entry-wide or per-file timelapse exclusion patches and report changed paths/cameras.

    Uploaded photos (``source != "camera"``) are always kept out of timelapses. When an
    explicit flag disagrees with *any* entry in ``run_entries`` referencing the same path,
    ``changed_flags`` is populated so desyncs across shared references are always resolved.
    """
    if exclude_from_timelapse is UNSET and media_exclude_from_timelapse is UNSET:
        return media, {}, []

    per_file: dict[str, bool] = {}
    if isinstance(media_exclude_from_timelapse, Mapping):
        for raw_path, raw_flag in media_exclude_from_timelapse.items():
            if isinstance(raw_path, str) and raw_path.strip():
                per_file[raw_path.strip().lstrip("/")] = bool(raw_flag)

    flags_by_path: dict[str, set[bool]] = {}
    for entry in run_entries:
        for m in entry.media:
            if m.source == "camera":
                flags_by_path.setdefault(m.file_path, set()).add(m.exclude_from_timelapse)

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
        if next_excl != item.exclude_from_timelapse:
            updated_media.append(replace(item, exclude_from_timelapse=next_excl))
        else:
            updated_media.append(item)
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
    cleaned_text: str | None,
    body: Any,
    tags: Any,
    category: Any,
    starred: Any,
    trichome_provided: bool,
    updated_trichome: TrichomeReading | None,
    ts_update: tuple[datetime, int, str, int, float | None, float | None, float | None] | None,
    snapshot_paths: Any,
    exclude_from_timelapse: Any,
    media_exclude_from_timelapse: Any,
) -> tuple[RunJournalEntry, dict[str, bool], list[JournalMedia], list[str | None]]:
    """Build patched ``RunJournalEntry`` and report timelapse/media side effects."""
    if tags is not UNSET:
        next_tags = normalize_journal_tags(tags)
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

    next_text = cleaned_text if cleaned_text is not None else cur_existing.text
    next_body = _normalize_journal_body(body) if body is not UNSET else cur_existing.body
    next_trichome = updated_trichome if trichome_provided else cur_existing.trichome_reading
    next_starred = bool(starred) if starred is not UNSET else cur_existing.starred

    _ensure_entry_has_content(
        text=next_text,
        body=next_body,
        media=next_media,
        trichome_reading=next_trichome,
        burped_container_ids=cur_existing.burped_container_ids,
        tags=next_tags,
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
        text=next_text,
        body=next_body,
        starred=next_starred,
        media=next_media,
        trichome_reading=next_trichome,
        canopy_temp_c=ts_update[4] if ts_update is not None else cur_existing.canopy_temp_c,
        canopy_rh_pct=ts_update[5] if ts_update is not None else cur_existing.canopy_rh_pct,
        leaf_vpd_kpa=ts_update[6] if ts_update is not None else cur_existing.leaf_vpd_kpa,
    )
    return updated, changed_tl_flags, removed_media, affected_cameras


async def async_update_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    entry_id: str,
    text: Any = UNSET,
    body: Any = UNSET,
    tags: Any = UNSET,
    category: Any = UNSET,
    starred: Any = UNSET,
    trichome_clear_pct: Any = UNSET,
    trichome_cloudy_pct: Any = UNSET,
    trichome_amber_pct: Any = UNSET,
    timestamp: Any = UNSET,
    snapshot_paths: Any = UNSET,
    exclude_from_timelapse: Any = UNSET,
    media_exclude_from_timelapse: Any = UNSET,
    run_id: str | None = None,
) -> tuple[RunJournalEntry, str]:
    """Edit any field of an existing unified grow journal entry on an active or archived run."""
    is_active, arch_run, _idx, existing = locate_journal_entry(coordinator, entry_id, run_id=run_id)
    cleaned_text: str | None = None
    if text is not UNSET:
        cleaned_text = str(text).strip()[:MAX_JOURNAL_TEXT_LENGTH] if isinstance(text, str) else ""

    trichome_provided = any(
        val is not UNSET for val in (trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct)
    )
    updated_trichome = (
        _parse_trichome_reading(trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct)
        if trichome_provided
        else None
    )

    ts_update: tuple[datetime, int, str, int, float | None, float | None, float | None] | None = (
        None
    )
    if timestamp is not UNSET and timestamp is not None:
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
            cur_run_day, cur_phase, cur_phase_day = _resolve_locked_timestamp_context(
                coordinator,
                is_active=cur_is_active,
                arch_run=cur_arch,
                existing=cur_existing,
                parsed_ts=ts_update[0],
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
            cleaned_text=cleaned_text,
            body=body,
            tags=tags,
            category=category,
            starred=starred,
            trichome_provided=trichome_provided,
            updated_trichome=updated_trichome,
            ts_update=ts_update,
            snapshot_paths=snapshot_paths,
            exclude_from_timelapse=exclude_from_timelapse,
            media_exclude_from_timelapse=media_exclude_from_timelapse,
        )

        items = list(run_entries)
        items[cur_idx] = updated
        items = _propagate_timelapse_flags(items, changed_tl_flags)
        kept, evicted = partition_bounded_journal(items, primary_camera_id=primary_cam_id)
        remaining_journal_snapshot = list(kept)
        removed_paths = [m.file_path for m in removed_media] + [
            m.file_path for ev_entry in evicted for m in ev_entry.media
        ]

        if cur_is_active:
            coordinator.stored_state.current_run_journal = kept
            resolved_run_id = coordinator.stored_state.current_run_id
        else:
            assert cur_arch is not None
            updated_arch = replace(cur_arch, journal=tuple(kept))
            if affected_cameras:
                updated_arch = prune_archived_timelapses_below_threshold(
                    updated_arch,
                    affected_camera_ids=affected_cameras,
                    primary_cam_id=primary_cam_id,
                )
            coordinator.stored_state.update_archived_run(updated_arch)
            resolved_run_id = cur_arch.run_id

        files_to_delete = unreferenced_state_media_paths(removed_paths, coordinator.stored_state)

        if ts_update is not None and updated.burped_container_ids:
            _recompute_curing_last_burped(coordinator.stored_state, updated.burped_container_ids)
        await coordinator.store.async_save(coordinator.stored_state)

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
            del coordinator.stored_state.current_run_journal[idx]
            remaining_journal_snapshot = list(coordinator.stored_state.current_run_journal)
            resolved_run_id = coordinator.stored_state.current_run_id
        else:
            assert arch_run is not None
            existing_archived_tls = arch_run.timelapse_paths
            items = list(arch_run.journal)
            del items[idx]
            remaining_journal_snapshot = list(items)
            updated_arch = replace(arch_run, journal=tuple(items))
            if affected_cameras:
                updated_arch = prune_archived_timelapses_below_threshold(
                    updated_arch,
                    affected_camera_ids=affected_cameras,
                    primary_cam_id=primary_cam_id,
                )
            coordinator.stored_state.update_archived_run(updated_arch)
            resolved_run_id = arch_run.run_id

        files_to_delete = unreferenced_state_media_paths(
            deleted.snapshot_paths, coordinator.stored_state
        )

        if deleted.burped_container_ids:
            _recompute_curing_last_burped(coordinator.stored_state, deleted.burped_container_ids)
        await coordinator.store.async_save(coordinator.stored_state)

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
