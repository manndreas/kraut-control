"""Grow Journal CRUD and Snapshot lifecycle operations for KrautControl."""

from __future__ import annotations

import math
import secrets
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import replace
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..advisors.ai import ALL_AI_SECTIONS
from ..cameras import camera_display_label, resolve_configured_cameras
from ..const import (
    AI_CONVERSATION_MAX_TURNS,
    DOMAIN,
    JOURNAL_CATEGORIES,
    JOURNAL_CATEGORY_AI_CHECK,
    JOURNAL_CATEGORY_NOTE,
    MAX_AI_CHECK_ENTRIES_PER_RUN,
    MAX_JOURNAL_BODY_LENGTH,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TEXT_LENGTH,
    MAX_SNAPSHOTS_PER_RUN,
)
from ..engine import (
    GrowthPhase,
)
from ..persistence import (
    AiJournalMetadata,
    LastRunSummary,
    RunJournalEntry,
    RunSnapshotRecord,
    StoredGrowboxState,
    TrichomeReading,
    partition_bounded_snapshots,
)
from .journal import (
    async_backfill_climate_context,
    parse_journal_timestamp,
    sort_and_bound_journal,
    validate_timestamp_in_run_bounds,
)
from .lifecycle import UNSET, resolve_run_context_for_timestamp
from .repository import runs_of
from .snapshots import (
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_save_uploaded_journal_photo,
    unreferenced_evicted_snapshot_paths,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator


def _current_run_and_phase_days(
    stored_state: StoredGrowboxState,
    now_utc: datetime,
) -> tuple[int, int]:
    counters = stored_state.counters
    run_day = (
        max(1, int((now_utc - counters.run_started_at).total_seconds() // 86400) + 1)
        if counters.run_started_at is not None
        else 1
    )
    phase_day = (
        max(1, int((now_utc - counters.phase_started_at).total_seconds() // 86400) + 1)
        if counters.phase_started_at is not None
        else 1
    )
    return run_day, phase_day


def _live_climate_context(
    coordinator: KrautControlCoordinator,
) -> tuple[float | None, float | None, float | None]:
    cur_data = coordinator.data
    if cur_data is None:
        return None, None, None
    temp_c = cur_data.snapshot.growbox.temperature_c
    rh_pct = cur_data.snapshot.growbox.relative_humidity_pct
    vpd_kpa = (
        cur_data.result.growbox_metrics.leaf_vpd_kpa
        if cur_data.result.growbox_metrics is not None
        else None
    )
    return temp_c, rh_pct, vpd_kpa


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
    parsed: list[int] = []
    for v in raw_vals:
        if (
            v is None
            or v is UNSET
            or isinstance(v, bool)
            or not isinstance(v, (int, float))
            or not math.isfinite(v)
            or float(v) != int(v)
        ):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_trichome_reading",
            )
        iv = int(v)
        if iv < 0 or iv > 100:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_trichome_reading",
            )
        parsed.append(iv)
    if sum(parsed) != 100:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_trichome_reading",
        )
    return TrichomeReading(clear_pct=parsed[0], cloudy_pct=parsed[1], amber_pct=parsed[2])


_MAX_AI_TASK_ENTITY_LENGTH = 128
_MAX_AI_LANGUAGE_LENGTH = 16


def _normalize_ai_metadata(
    raw: AiJournalMetadata | Mapping[str, Any] | None,
    *,
    category: str,
) -> AiJournalMetadata | None:
    if isinstance(raw, AiJournalMetadata):
        return raw
    if isinstance(raw, Mapping):
        raw_sections = raw.get("included_sections")
        allowed_sections = frozenset(ALL_AI_SECTIONS)
        sections: tuple[str, ...] = (
            tuple(
                dict.fromkeys(
                    s.strip()
                    for s in raw_sections
                    if isinstance(s, str) and s.strip() in allowed_sections
                )
            )
            if isinstance(raw_sections, (list, tuple))
            else ()
        )
        raw_task = raw.get("ai_task_entity")
        raw_lang = raw.get("language")
        raw_focus = raw.get("focus")
        raw_user_photos = raw.get("user_photos_attached")
        raw_turns = raw.get("turn_count")
        user_photos = (
            min(MAX_JOURNAL_SNAPSHOT_PATHS, max(0, int(raw_user_photos)))
            if isinstance(raw_user_photos, (int, float))
            and not isinstance(raw_user_photos, bool)
            and math.isfinite(raw_user_photos)
            else 0
        )
        turns = (
            min(AI_CONVERSATION_MAX_TURNS, max(1, int(raw_turns)))
            if isinstance(raw_turns, (int, float))
            and not isinstance(raw_turns, bool)
            and math.isfinite(raw_turns)
            else 1
        )
        return AiJournalMetadata(
            source="ai",
            ai_task_entity=(
                raw_task.strip()[:_MAX_AI_TASK_ENTITY_LENGTH]
                if isinstance(raw_task, str) and raw_task.strip()
                else None
            ),
            language=(
                raw_lang.strip()[:_MAX_AI_LANGUAGE_LENGTH]
                if isinstance(raw_lang, str) and raw_lang.strip()
                else None
            ),
            focus=(
                raw_focus.strip()[:MAX_JOURNAL_TEXT_LENGTH]
                if isinstance(raw_focus, str) and raw_focus.strip()
                else None
            ),
            included_sections=sections,
            camera_attached=bool(raw.get("camera_attached", False)),
            user_photos_attached=user_photos,
            turn_count=turns,
        )
    if category == JOURNAL_CATEGORY_AI_CHECK:
        return AiJournalMetadata(source="ai")
    return None


def _ensure_ai_check_capacity(
    entries: Sequence[RunJournalEntry],
    *,
    category: str,
) -> None:
    """Enforce per-run cap on ``ai_check`` journal entries so AI outputs stay bounded (#32)."""
    if category != JOURNAL_CATEGORY_AI_CHECK:
        return
    count = sum(1 for item in entries if item.category == JOURNAL_CATEGORY_AI_CHECK)
    if count >= MAX_AI_CHECK_ENTRIES_PER_RUN:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="journal_ai_check_limit_reached",
            translation_placeholders={"limit": str(MAX_AI_CHECK_ENTRIES_PER_RUN)},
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


async def _async_add_archived_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    req_run_id: str,
    clean_text: str,
    clean_body: str | None,
    resolved_ai_meta: AiJournalMetadata | None,
    trichome_reading: TrichomeReading | None,
    safe_category: str,
    parsed_ts: datetime | None,
    attach_snapshot: bool,
    use_latest_snapshot: bool,
    snapshot_paths: Sequence[str] | None = None,
    uploaded_photos: Sequence[bytes] | None = None,
    burped_container_ids: tuple[str, ...] = (),
) -> tuple[RunJournalEntry, str | None, str]:
    archived_target = coordinator.find_archived_run(req_run_id)
    if archived_target is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="run_not_found",
            translation_placeholders={"run_id": req_run_id},
        )
    _ensure_ai_check_capacity(archived_target.journal, category=safe_category)
    upper_bound = archived_target.drying_finished_at or archived_target.finished_at
    entry_ts = parsed_ts if parsed_ts is not None else upper_bound
    validate_timestamp_in_run_bounds(
        target_utc=entry_ts,
        lower_utc=archived_target.started_at,
        upper_utc=upper_bound,
    )
    run_day, resolved_phase, phase_day = resolve_run_context_for_timestamp(
        timestamp_utc=entry_ts,
        run_started_at=archived_target.started_at,
        phase_history=archived_target.phase_history,
        fallback_phase=(
            archived_target.phase_history[-1].phase
            if archived_target.phase_history
            else GrowthPhase.EARLY_VEG.value
        ),
        fallback_phase_started_at=archived_target.started_at,
    )
    temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(
        coordinator.hass,
        coordinator.entry.entry_id,
        entry_ts,
    )
    snapshot_status: str | None = None
    if attach_snapshot:
        snapshot_status = "skipped_backdated"

    newly_written_paths: list[str] = []
    evicted_paths: list[str] = []
    try:
        uploaded_records = await _async_save_uploaded_journal_photos(
            coordinator,
            uploaded_photos=uploaded_photos,
            expected_run_id=archived_target.run_id,
            run_day=run_day,
            resolved_phase=resolved_phase,
            phase_day=phase_day,
            now_utc=entry_ts,
            temp_c=temp_c,
            rh_pct=rh_pct,
            vpd_kpa=vpd_kpa,
            written_paths=newly_written_paths,
        )

        async with coordinator.tick_lock:
            fresh_archived = coordinator.find_archived_run(archived_target.run_id)
            if fresh_archived is None:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="run_not_found",
                    translation_placeholders={"run_id": archived_target.run_id},
                )
            _ensure_ai_check_capacity(fresh_archived.journal, category=safe_category)
            updated_snapshots = fresh_archived.snapshots
            evicted_records: list[RunSnapshotRecord] = []
            if uploaded_records:
                kept, evicted_records = partition_bounded_snapshots(
                    [*fresh_archived.snapshots, *uploaded_records],
                    max_per_camera=MAX_SNAPSHOTS_PER_RUN,
                )
                updated_snapshots = tuple(kept)

            resolved_paths: list[str] = []
            for rec in uploaded_records:
                if rec.file_path not in resolved_paths:
                    resolved_paths.append(rec.file_path)
            if snapshot_paths:
                validated_explicit = _validate_updated_snapshot_paths(
                    snapshot_paths,
                    run_snapshots=updated_snapshots,
                    existing_snapshot_paths=(),
                )
                for p in validated_explicit:
                    if p not in resolved_paths:
                        resolved_paths.append(p)
            elif not resolved_paths and not attach_snapshot and use_latest_snapshot:
                if updated_snapshots:
                    resolved_paths.append(updated_snapshots[-1].file_path)
                    snapshot_status = "reused_latest"
                else:
                    snapshot_status = "no_snapshot_available"
            linked_paths = tuple(resolved_paths[:MAX_JOURNAL_SNAPSHOT_PATHS])

            entry = RunJournalEntry(
                entry_id=secrets.token_hex(6),
                timestamp_utc=entry_ts,
                run_day=run_day,
                phase=resolved_phase,
                phase_day=phase_day,
                category=safe_category,
                text=clean_text,
                body=clean_body,
                ai_metadata=resolved_ai_meta,
                trichome_reading=trichome_reading,
                canopy_temp_c=temp_c,
                canopy_rh_pct=rh_pct,
                leaf_vpd_kpa=vpd_kpa,
                snapshot_paths=linked_paths,
                burped_container_ids=burped_container_ids,
            )
            updated_journal = tuple(sort_and_bound_journal([*fresh_archived.journal, entry]))
            evicted_paths = unreferenced_evicted_snapshot_paths(evicted_records, updated_journal)
            coordinator.stored_state.update_archived_run(
                replace(
                    fresh_archived,
                    snapshots=updated_snapshots,
                    journal=updated_journal,
                )
            )
            _record_curing_burp_timestamps(coordinator.stored_state, burped_container_ids, entry_ts)
            resolved_run_id = fresh_archived.run_id
            await coordinator.store.async_save(coordinator.stored_state)
    except BaseException:
        for orphan_path in newly_written_paths:
            await async_delete_snapshot_file(coordinator.hass, orphan_path)
        raise

    for evicted_path in evicted_paths:
        await async_delete_snapshot_file(coordinator.hass, evicted_path)

    coordinator.emit_lifecycle_activity(
        kind="journal_entry",
        reason_key=safe_category,
        detail=clean_text[:120],
    )
    coordinator.async_notify_journal_updated()
    return entry, snapshot_status, resolved_run_id


async def _async_capture_attached_journal_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    is_backdated: bool,
    now_utc: datetime,
    expected_run_id: str,
    run_day: int,
    resolved_phase: str,
    phase_day: int,
    temp_c: float | None,
    rh_pct: float | None,
    vpd_kpa: float | None,
    camera_entity_id: str | None = None,
) -> tuple[RunSnapshotRecord | None, str | None, str, str | None]:
    if is_backdated:
        return None, None, "skipped_backdated", None
    cameras = resolve_configured_cameras(coordinator.entry.options)
    if not cameras:
        return None, None, "no_camera", None
    primary_id = cameras[0].entity_id
    target_cam = cameras[0]
    if camera_entity_id is not None and camera_entity_id.strip():
        wanted = camera_entity_id.strip().lower()
        matched_cam = next((c for c in cameras if c.entity_id.lower() == wanted), None)
        if matched_cam is None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="camera_not_configured",
                translation_placeholders={
                    "camera_entity_id": camera_entity_id.strip(),
                    "growbox": coordinator.growbox_display_name(),
                },
            )
        target_cam = matched_cam

    if (block_key := coordinator.camera_capture_block_key()) is not None:
        status = (
            "dark_period_flowering_guard"
            if block_key == "dark_period_flowering_snapshot_blocked"
            else "dark_period_guard"
        )
        return None, None, status, primary_id

    rec = await async_capture_run_snapshot(
        coordinator.hass,
        camera_entity_id=target_cam.entity_id,
        growbox_name=coordinator.growbox_display_name(),
        run_id=expected_run_id,
        run_day=run_day,
        phase=resolved_phase,
        phase_day=phase_day,
        now_utc=now_utc,
        slot_key="journal",
        canopy_temp_c=temp_c,
        canopy_rh_pct=rh_pct,
        leaf_vpd_kpa=vpd_kpa,
        camera_label=camera_display_label(coordinator.hass, target_cam),
        include_camera_slug_in_filename=not target_cam.is_primary,
    )
    if rec is None:
        return None, None, "capture_failed", primary_id
    return rec, rec.file_path, "captured", primary_id


def _normalize_explicit_snapshot_args(
    snapshot_paths: Sequence[str] | None,
) -> list[str]:
    merged: list[str] = []
    if snapshot_paths is not None:
        for item in snapshot_paths:
            if isinstance(item, str) and item.strip() and item.strip() not in merged:
                merged.append(item.strip())
    return merged


def _resolve_active_entry_snapshot_paths(
    coordinator: KrautControlCoordinator,
    *,
    captured_record: RunSnapshotRecord | None,
    captured_path: str | None,
    uploaded_records: Sequence[RunSnapshotRecord],
    primary_cam_id: str | None,
    explicit_snaps: Sequence[str],
    use_latest_snapshot: bool,
    snapshot_status: str | None,
) -> tuple[tuple[str, ...], str | None, list[RunSnapshotRecord]]:
    resolved_paths: list[str] = []
    evicted_records: list[RunSnapshotRecord] = []
    if captured_record is not None:
        evicted_records.extend(
            coordinator.stored_state.append_run_snapshot(
                captured_record, primary_camera_id=primary_cam_id
            )
        )
        if captured_path is not None:
            resolved_paths.append(captured_path)
    for rec in uploaded_records:
        evicted_records.extend(
            coordinator.stored_state.append_run_snapshot(rec, primary_camera_id=primary_cam_id)
        )
        if rec.file_path not in resolved_paths:
            resolved_paths.append(rec.file_path)
    if explicit_snaps:
        validated_explicit = _validate_updated_snapshot_paths(
            explicit_snaps,
            run_snapshots=coordinator.stored_state.current_run_snapshots,
            existing_snapshot_paths=(),
        )
        for p in validated_explicit:
            if p not in resolved_paths:
                resolved_paths.append(p)
    elif not resolved_paths and use_latest_snapshot:
        if coordinator.stored_state.current_run_snapshots:
            resolved_paths.append(coordinator.stored_state.current_run_snapshots[-1].file_path)
            snapshot_status = "reused_latest"
        else:
            snapshot_status = "no_snapshot_available"
    return tuple(resolved_paths[:MAX_JOURNAL_SNAPSHOT_PATHS]), snapshot_status, evicted_records


async def _async_save_uploaded_journal_photos(
    coordinator: KrautControlCoordinator,
    *,
    uploaded_photos: Sequence[bytes] | None,
    expected_run_id: str,
    run_day: int,
    resolved_phase: str,
    phase_day: int,
    now_utc: datetime,
    temp_c: float | None,
    rh_pct: float | None,
    vpd_kpa: float | None,
    written_paths: list[str] | None = None,
) -> list[RunSnapshotRecord]:
    if not uploaded_photos:
        return []
    saved_records: list[RunSnapshotRecord] = []
    for raw_photo in uploaded_photos[:MAX_JOURNAL_SNAPSHOT_PATHS]:
        if not raw_photo:
            continue
        saved_rec = await async_save_uploaded_journal_photo(
            coordinator.hass,
            raw_bytes=raw_photo,
            growbox_name=coordinator.growbox_display_name(),
            run_id=expected_run_id,
            run_day=run_day,
            phase=resolved_phase,
            phase_day=phase_day,
            now_utc=now_utc,
            canopy_temp_c=round(temp_c, 2) if temp_c is not None else None,
            canopy_rh_pct=round(rh_pct, 1) if rh_pct is not None else None,
            leaf_vpd_kpa=round(vpd_kpa, 2) if vpd_kpa is not None else None,
        )
        if saved_rec is not None:
            saved_records.append(saved_rec)
            if written_paths is not None:
                written_paths.append(saved_rec.file_path)
    return saved_records


async def async_add_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    text: str,
    category: str = JOURNAL_CATEGORY_NOTE,
    body: str | None = None,
    ai_metadata: AiJournalMetadata | Mapping[str, Any] | None = None,
    trichome_clear_pct: int | None = None,
    trichome_cloudy_pct: int | None = None,
    trichome_amber_pct: int | None = None,
    attach_snapshot: bool = False,
    use_latest_snapshot: bool = False,
    snapshot_paths: Sequence[str] | None = None,
    uploaded_photos: Sequence[bytes] | None = None,
    camera_entity_id: str | None = None,
    timestamp: datetime | str | None = None,
    run_id: str | None = None,
    curing_container_ids: Sequence[str] | None = None,
) -> tuple[RunJournalEntry, str | None, str]:
    """Record a dated grow-journal note with climate context (live or Recorder backfill)."""
    clean_text = text.strip()[:MAX_JOURNAL_TEXT_LENGTH] if isinstance(text, str) else ""
    if not clean_text:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="journal_text_empty",
        )
    safe_category = (
        category.strip().lower()
        if isinstance(category, str) and category.strip().lower() in JOURNAL_CATEGORIES
        else JOURNAL_CATEGORY_NOTE
    )
    clean_body = _normalize_journal_body(body)
    resolved_ai_meta = _normalize_ai_metadata(ai_metadata, category=safe_category)
    trichome_reading = _parse_trichome_reading(
        trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct
    )
    burped_ids = _normalize_container_ids(curing_container_ids)
    explicit_snaps = _normalize_explicit_snapshot_args(snapshot_paths)

    now_utc = dt_util.utcnow()
    parsed_ts = parse_journal_timestamp(timestamp)
    req_run_id = run_id.strip() if isinstance(run_id, str) and run_id.strip() else None
    cur_run_lower = coordinator.stored_state.current_run_id.lower()
    counters = coordinator.stored_state.counters
    route_to_archived = req_run_id is not None and req_run_id.lower() not in (
        "current",
        cur_run_lower,
    )
    # Post-harvest entries may share current_run_id with the archive; route by timestamp.
    if (
        not route_to_archived
        and req_run_id is not None
        and req_run_id.lower() == cur_run_lower
        and parsed_ts is not None
        and counters.run_started_at is not None
        and parsed_ts < counters.run_started_at - timedelta(seconds=60)
        and coordinator.find_archived_run(req_run_id) is not None
    ):
        route_to_archived = True
    if route_to_archived:
        assert req_run_id is not None
        return await _async_add_archived_journal_entry(
            coordinator,
            req_run_id=req_run_id,
            clean_text=clean_text,
            clean_body=clean_body,
            resolved_ai_meta=resolved_ai_meta,
            trichome_reading=trichome_reading,
            safe_category=safe_category,
            parsed_ts=parsed_ts,
            attach_snapshot=attach_snapshot,
            use_latest_snapshot=use_latest_snapshot,
            snapshot_paths=explicit_snaps,
            uploaded_photos=uploaded_photos,
            burped_container_ids=burped_ids,
        )

    # Pre-check per-run AI entry cap before doing camera or upload disk I/O.
    _ensure_ai_check_capacity(
        coordinator.stored_state.current_run_journal,
        category=safe_category,
    )

    # 120s grace absorbs UI submit lag so "now" entries use live telemetry and fresh photos.
    is_backdated = parsed_ts is not None and abs((now_utc - parsed_ts).total_seconds()) > 120.0
    entry_ts = parsed_ts if parsed_ts is not None else now_utc
    if parsed_ts is not None:
        validate_timestamp_in_run_bounds(
            target_utc=entry_ts,
            lower_utc=counters.run_started_at,
            upper_utc=now_utc,
        )

    run_day, resolved_phase, phase_day = resolve_run_context_for_timestamp(
        timestamp_utc=entry_ts,
        run_started_at=counters.run_started_at,
        phase_history=coordinator.stored_state.current_run_phase_history,
        fallback_phase=coordinator.stored_state.active_phase.value,
        fallback_phase_started_at=counters.phase_started_at,
    )

    if is_backdated:
        temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(
            coordinator.hass,
            coordinator.entry.entry_id,
            entry_ts,
        )
    else:
        temp_c, rh_pct, vpd_kpa = _live_climate_context(coordinator)

    captured_path: str | None = None
    snapshot_status: str | None = None
    captured_record: RunSnapshotRecord | None = None
    primary_cam_id: str | None = None
    expected_run_id = coordinator.stored_state.current_run_id
    # Populate newly_written_paths incrementally so partial capture/upload/save failures
    # clean up every JPEG written to disk without leaking orphan files.
    discarded_snap_paths: list[str] = []
    evicted_snap_paths: list[str] = []
    newly_written_paths: list[str] = []
    try:
        if attach_snapshot:
            (
                captured_record,
                captured_path,
                snapshot_status,
                primary_cam_id,
            ) = await _async_capture_attached_journal_snapshot(
                coordinator,
                is_backdated=is_backdated,
                now_utc=now_utc,
                expected_run_id=expected_run_id,
                run_day=run_day,
                resolved_phase=resolved_phase,
                phase_day=phase_day,
                temp_c=temp_c,
                rh_pct=rh_pct,
                vpd_kpa=vpd_kpa,
                camera_entity_id=camera_entity_id,
            )
            if captured_record is not None:
                newly_written_paths.append(captured_record.file_path)

        uploaded_records = await _async_save_uploaded_journal_photos(
            coordinator,
            uploaded_photos=uploaded_photos,
            expected_run_id=expected_run_id,
            run_day=run_day,
            resolved_phase=resolved_phase,
            phase_day=phase_day,
            now_utc=now_utc,
            temp_c=temp_c,
            rh_pct=rh_pct,
            vpd_kpa=vpd_kpa,
            written_paths=newly_written_paths,
        )

        # Backfill and camera/upload I/O ran unlocked; re-sync context and drop photos on run
        # rollover or on any validation/save failure inside tick_lock.
        async with coordinator.tick_lock:
            _ensure_ai_check_capacity(
                coordinator.stored_state.current_run_journal,
                category=safe_category,
            )
            evicted_records: list[RunSnapshotRecord] = []
            if coordinator.stored_state.current_run_id != expected_run_id:
                cur_counters = coordinator.stored_state.counters
                run_day, resolved_phase, phase_day = resolve_run_context_for_timestamp(
                    timestamp_utc=entry_ts,
                    run_started_at=cur_counters.run_started_at,
                    phase_history=coordinator.stored_state.current_run_phase_history,
                    fallback_phase=coordinator.stored_state.active_phase.value,
                    fallback_phase_started_at=cur_counters.phase_started_at,
                )
                if captured_record is not None:
                    discarded_snap_paths.append(captured_record.file_path)
                    snapshot_status = "discarded_run_changed"
                for rec in uploaded_records:
                    discarded_snap_paths.append(rec.file_path)
                final_paths: tuple[str, ...] = ()
            else:
                final_paths, snapshot_status, evicted_records = (
                    _resolve_active_entry_snapshot_paths(
                        coordinator,
                        captured_record=captured_record,
                        captured_path=captured_path,
                        uploaded_records=uploaded_records,
                        primary_cam_id=primary_cam_id,
                        explicit_snaps=explicit_snaps,
                        use_latest_snapshot=use_latest_snapshot,
                        snapshot_status=snapshot_status,
                    )
                )

            entry = RunJournalEntry(
                entry_id=secrets.token_hex(6),
                timestamp_utc=entry_ts,
                run_day=run_day,
                phase=resolved_phase,
                phase_day=phase_day,
                category=safe_category,
                text=clean_text,
                body=clean_body,
                ai_metadata=resolved_ai_meta,
                trichome_reading=trichome_reading,
                canopy_temp_c=round(temp_c, 2) if temp_c is not None else None,
                canopy_rh_pct=round(rh_pct, 1) if rh_pct is not None else None,
                leaf_vpd_kpa=round(vpd_kpa, 2) if vpd_kpa is not None else None,
                snapshot_paths=final_paths,
                burped_container_ids=burped_ids,
            )
            coordinator.stored_state.current_run_journal = sort_and_bound_journal(
                [*coordinator.stored_state.current_run_journal, entry]
            )
            evicted_snap_paths = unreferenced_evicted_snapshot_paths(
                evicted_records, coordinator.stored_state.current_run_journal
            )
            _record_curing_burp_timestamps(coordinator.stored_state, burped_ids, entry_ts)
            resolved_run_id = coordinator.stored_state.current_run_id
            await coordinator.store.async_save(coordinator.stored_state)
    except BaseException:
        for orphan_path in newly_written_paths:
            await async_delete_snapshot_file(coordinator.hass, orphan_path)
        raise

    for discarded_path in discarded_snap_paths:
        await async_delete_snapshot_file(coordinator.hass, discarded_path)
    for evicted_path in evicted_snap_paths:
        await async_delete_snapshot_file(coordinator.hass, evicted_path)

    coordinator.emit_lifecycle_activity(
        kind="journal_entry",
        reason_key=safe_category,
        detail=clean_text[:120],
    )
    coordinator.async_notify_journal_updated()
    return entry, snapshot_status, resolved_run_id


async def _async_resolve_updated_timestamp(
    coordinator: KrautControlCoordinator,
    *,
    is_active: bool,
    arch_run: LastRunSummary | None,
    existing: RunJournalEntry,
    parsed_ts: datetime,
) -> tuple[int, str, int, float | None, float | None, float | None]:
    if is_active:
        counters = coordinator.stored_state.counters
        validate_timestamp_in_run_bounds(
            target_utc=parsed_ts,
            lower_utc=counters.run_started_at,
            upper_utc=dt_util.utcnow(),
        )
        run_day, phase, phase_day = resolve_run_context_for_timestamp(
            timestamp_utc=parsed_ts,
            run_started_at=counters.run_started_at,
            phase_history=coordinator.stored_state.current_run_phase_history,
            fallback_phase=coordinator.stored_state.active_phase.value,
            fallback_phase_started_at=counters.phase_started_at,
        )
    else:
        assert arch_run is not None
        validate_timestamp_in_run_bounds(
            target_utc=parsed_ts,
            lower_utc=arch_run.started_at,
            upper_utc=arch_run.drying_finished_at or arch_run.finished_at,
        )
        run_day, phase, phase_day = resolve_run_context_for_timestamp(
            timestamp_utc=parsed_ts,
            run_started_at=arch_run.started_at,
            phase_history=arch_run.phase_history,
            fallback_phase=existing.phase,
            fallback_phase_started_at=arch_run.started_at,
        )
    temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(
        coordinator.hass,
        coordinator.entry.entry_id,
        parsed_ts,
    )
    return run_day, phase, phase_day, temp_c, rh_pct, vpd_kpa


def _validate_updated_snapshot_path(
    raw_snapshot_path: Any,
    *,
    run_snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...],
    existing_snapshot_paths: Sequence[str],
) -> str | None:
    """Normalize and verify one snapshot path against the target run's persisted snapshots."""
    if not isinstance(raw_snapshot_path, str) or not raw_snapshot_path.strip():
        return None
    clean = raw_snapshot_path.strip().lstrip("/")
    if not clean or "\x00" in clean or "\\" in clean or ".." in clean.split("/"):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_not_found",
            translation_placeholders={"file_path": clean or raw_snapshot_path.strip()},
        )
    # Restrict links to this run's snapshots (plus any existing links) to block cross-run paths.
    allowed = {s.file_path for s in run_snapshots}
    allowed.update(existing_snapshot_paths)
    if clean not in allowed:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_not_found",
            translation_placeholders={"file_path": clean},
        )
    return clean


def _validate_updated_snapshot_paths(
    raw_snapshot_paths: Any,
    *,
    run_snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...],
    existing_snapshot_paths: Sequence[str],
) -> tuple[str, ...]:
    """Normalize and verify a sequence of snapshot paths for one journal entry."""
    if raw_snapshot_paths is None:
        return ()
    items = [raw_snapshot_paths] if isinstance(raw_snapshot_paths, str) else raw_snapshot_paths
    if not isinstance(items, (list, tuple)):
        return ()
    validated: list[str] = []
    for raw_item in items:
        clean = _validate_updated_snapshot_path(
            raw_item,
            run_snapshots=run_snapshots,
            existing_snapshot_paths=existing_snapshot_paths,
        )
        if clean is not None and clean not in validated:
            validated.append(clean)
            if len(validated) >= MAX_JOURNAL_SNAPSHOT_PATHS:
                break
    return tuple(validated)


async def async_update_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    entry_id: str,
    text: Any = UNSET,
    body: Any = UNSET,
    category: Any = UNSET,
    trichome_clear_pct: Any = UNSET,
    trichome_cloudy_pct: Any = UNSET,
    trichome_amber_pct: Any = UNSET,
    timestamp: Any = UNSET,
    snapshot_paths: Any = UNSET,
    run_id: str | None = None,
) -> tuple[RunJournalEntry, str]:
    """Edit an existing grow journal entry on an active or archived run."""
    is_active, arch_run, _idx, existing = locate_journal_entry(coordinator, entry_id, run_id=run_id)
    cleaned_text: str | None = None
    if text is not UNSET:
        cleaned_text = str(text).strip()[:MAX_JOURNAL_TEXT_LENGTH] if isinstance(text, str) else ""
        if not cleaned_text:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="journal_text_empty",
            )

    validated_category: str | None = None
    if category is not UNSET and isinstance(category, str):
        cand_cat = category.strip().lower()
        if cand_cat in JOURNAL_CATEGORIES:
            validated_category = cand_cat

    trichome_provided = any(
        val is not UNSET for val in (trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct)
    )
    updated_trichome: TrichomeReading | None = None
    if trichome_provided:
        updated_trichome = _parse_trichome_reading(
            trichome_clear_pct, trichome_cloudy_pct, trichome_amber_pct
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

    # Re-locate under tick_lock since unlocked Recorder backfill may overlap state changes.
    async with coordinator.tick_lock:
        cur_is_active, cur_arch, cur_idx, cur_existing = locate_journal_entry(
            coordinator,
            entry_id,
            run_id=run_id,
        )
        run_entries: Sequence[RunJournalEntry] = (
            coordinator.stored_state.current_run_journal
            if cur_is_active
            else (cur_arch.journal if cur_arch is not None else ())
        )
        next_category = (
            validated_category if validated_category is not None else cur_existing.category
        )
        # Prevent bypassing the per-run AI cap by re-categorizing a non-AI entry to ai_check.
        if (
            cur_existing.category != JOURNAL_CATEGORY_AI_CHECK
            and next_category == JOURNAL_CATEGORY_AI_CHECK
        ):
            _ensure_ai_check_capacity(run_entries, category=next_category)
        run_snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...] = (
            coordinator.stored_state.current_run_snapshots
            if cur_is_active
            else (cur_arch.snapshots if cur_arch is not None else ())
        )
        if snapshot_paths is not UNSET:
            next_paths = _validate_updated_snapshot_paths(
                snapshot_paths,
                run_snapshots=run_snapshots,
                existing_snapshot_paths=cur_existing.snapshot_paths,
            )
        else:
            next_paths = cur_existing.snapshot_paths
        updated = replace(
            cur_existing,
            timestamp_utc=ts_update[0] if ts_update is not None else cur_existing.timestamp_utc,
            run_day=ts_update[1] if ts_update is not None else cur_existing.run_day,
            phase=ts_update[2] if ts_update is not None else cur_existing.phase,
            phase_day=ts_update[3] if ts_update is not None else cur_existing.phase_day,
            category=(
                validated_category if validated_category is not None else cur_existing.category
            ),
            text=cleaned_text if cleaned_text is not None else cur_existing.text,
            body=(_normalize_journal_body(body) if body is not UNSET else cur_existing.body),
            trichome_reading=(
                updated_trichome if trichome_provided else cur_existing.trichome_reading
            ),
            canopy_temp_c=ts_update[4] if ts_update is not None else cur_existing.canopy_temp_c,
            canopy_rh_pct=ts_update[5] if ts_update is not None else cur_existing.canopy_rh_pct,
            leaf_vpd_kpa=ts_update[6] if ts_update is not None else cur_existing.leaf_vpd_kpa,
            snapshot_paths=next_paths,
        )
        if cur_is_active:
            items = list(coordinator.stored_state.current_run_journal)
            items[cur_idx] = updated
            coordinator.stored_state.current_run_journal = sort_and_bound_journal(items)
            resolved_run_id = coordinator.stored_state.current_run_id
        else:
            assert cur_arch is not None
            items = list(cur_arch.journal)
            items[cur_idx] = updated
            coordinator.stored_state.update_archived_run(
                replace(cur_arch, journal=tuple(sort_and_bound_journal(items)))
            )
            resolved_run_id = cur_arch.run_id
        if ts_update is not None and updated.burped_container_ids:
            _recompute_curing_last_burped(coordinator.stored_state, updated.burped_container_ids)
        await coordinator.store.async_save(coordinator.stored_state)

    coordinator.async_notify_journal_updated()
    return updated, resolved_run_id


async def async_delete_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    entry_id: str,
    run_id: str | None = None,
) -> str:
    """Delete a grow journal entry from an active or archived run."""
    async with coordinator.tick_lock:
        is_active, arch_run, idx, deleted = locate_journal_entry(
            coordinator, entry_id, run_id=run_id
        )
        if is_active:
            del coordinator.stored_state.current_run_journal[idx]
            resolved_run_id = coordinator.stored_state.current_run_id
        else:
            assert arch_run is not None
            items = list(arch_run.journal)
            del items[idx]
            coordinator.stored_state.update_archived_run(replace(arch_run, journal=tuple(items)))
            resolved_run_id = arch_run.run_id
        if deleted.burped_container_ids:
            _recompute_curing_last_burped(coordinator.stored_state, deleted.burped_container_ids)
        await coordinator.store.async_save(coordinator.stored_state)

    coordinator.async_notify_journal_updated()
    return resolved_run_id
