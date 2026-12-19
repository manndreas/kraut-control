"""Grow Journal CRUD and Snapshot lifecycle operations for KrautControl."""

from __future__ import annotations

import secrets
from collections.abc import Iterable, Sequence
from dataclasses import replace
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from .const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_TENT_CAMERA,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DOMAIN,
    JOURNAL_CATEGORIES,
    JOURNAL_CATEGORY_NOTE,
    MAX_JOURNAL_TEXT_LENGTH,
    SNAPSHOT_FAILURE_COOLDOWN_SECONDS,
)
from .engine import (
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    GrowthPhase,
    OperatingMode,
    PhotoperiodWindow,
    TickResult,
    ZoneEnvironment,
    evaluate_photoperiod_window,
)
from .journal import (
    async_backfill_climate_context,
    parse_journal_timestamp,
    sort_and_bound_journal,
    validate_timestamp_in_run_bounds,
)
from .run_lifecycle import UNSET, resolve_run_context_for_timestamp
from .snapshots import (
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_generate_run_timelapse,
    async_snapshot_file_exists,
    select_due_snapshot_slot,
    timelapse_rel_path_for_run,
)
from .store import LastRunSummary, RunJournalEntry, RunSnapshotRecord, StoredGrowboxState
from .telemetry import opt_str as _opt_str

if TYPE_CHECKING:
    from .coordinator import KrautControlCoordinator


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


def _archived_run_candidates(
    coordinator: KrautControlCoordinator,
    *,
    req_run: str | None,
    raw_run_id: str | None,
) -> list[LastRunSummary]:
    if req_run is not None:
        found = coordinator.find_archived_run(req_run)
        if found is None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="run_not_found",
                translation_placeholders={"run_id": raw_run_id or ""},
            )
        return [found]
    candidates = list(reversed(coordinator.stored_state.run_history))
    latest = coordinator.stored_state.last_run_summary
    if latest is not None and latest not in candidates:
        candidates.insert(0, latest)
    return candidates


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
    for run in stored_state.run_history:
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


def _unlink_snapshot_from_journal(
    entries: list[RunJournalEntry] | tuple[RunJournalEntry, ...],
    clean_path: str,
) -> tuple[list[RunJournalEntry], int]:
    unlinked = 0
    updated: list[RunJournalEntry] = []
    for item in entries:
        if item.snapshot_path == clean_path:
            unlinked += 1
            updated.append(replace(item, snapshot_path=None))
        else:
            updated.append(item)
    return updated, unlinked


async def async_capture_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    allow_dark: bool = False,
    slot_key: str = "manual",
) -> RunSnapshotRecord | None:
    """Capture an on-demand JPEG snapshot from the linked tent camera."""
    camera_id = _opt_str(coordinator.entry.options.get(CONF_TENT_CAMERA))
    if camera_id is None:
        return None

    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    targets = coordinator.build_effective_targets()
    cfg = coordinator.build_controller_config()
    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        local_dt=local_dt,
    )
    # Flowering dark-period guard is unconditional so camera IR/LEDs cannot disrupt dark hours.
    if not photo_win.is_lights_on:
        if targets.dark_period_light_leak_guard:
            msg = "dark_period_flowering_snapshot_blocked"
            raise PermissionError(msg)
        if not allow_dark:
            msg = "dark_period_snapshot_blocked"
            raise PermissionError(msg)

    expected_run_id = coordinator.stored_state.current_run_id
    run_day, phase_day = _current_run_and_phase_days(coordinator.stored_state, now_utc)
    temp_c, rh_pct, vpd_kpa = _live_climate_context(coordinator)
    record = await async_capture_run_snapshot(
        coordinator.hass,
        camera_entity_id=camera_id,
        growbox_name=coordinator.growbox_display_name(),
        run_id=expected_run_id,
        run_day=run_day,
        phase=coordinator.stored_state.active_phase.value,
        phase_day=phase_day,
        now_utc=now_utc,
        slot_key=slot_key,
        canopy_temp_c=temp_c,
        canopy_rh_pct=rh_pct,
        leaf_vpd_kpa=vpd_kpa,
    )
    if record is None:
        return None
    # Camera I/O runs unlocked; discard the file if the active run rolled over mid-capture.
    orphan_path: str | None = None
    async with coordinator.tick_lock:
        if coordinator.stored_state.current_run_id != expected_run_id:
            orphan_path = record.file_path
        else:
            coordinator.stored_state.append_run_snapshot(record)
            await coordinator.store.async_save(coordinator.stored_state)
    if orphan_path is not None:
        await async_delete_snapshot_file(coordinator.hass, orphan_path)
        return None
    coordinator.async_update_listeners()
    return record


async def async_maybe_capture_scheduled_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
    photo_win: PhotoperiodWindow,
    targets: EffectivePhaseTargets,
    cfg: ControllerConfig,
    growbox_env: ZoneEnvironment,
    result: TickResult,
) -> bool:
    """Capture a scheduled snapshot slot when due and outside cooldown."""
    if (
        coordinator.stored_state.operating_mode is OperatingMode.STANDBY
        or result.counters.thermal_shutoff_latched
        or result.status
        in (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        )
    ):
        return False
    camera_id = _opt_str(coordinator.entry.options.get(CONF_TENT_CAMERA))
    if camera_id is None:
        return False
    per_day = int(
        coordinator.entry.options.get(
            CONF_CAMERA_SNAPSHOTS_PER_DAY,
            DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
        )
    )
    due_slot = select_due_snapshot_slot(
        snapshots_per_day=per_day,
        active_phase=coordinator.stored_state.active_phase,
        photoperiod=photo_win,
        local_time=local_dt.time(),
        local_date=local_dt.date().isoformat(),
        sunrise_ramp_minutes=cfg.sunrise_ramp_minutes,
        captured_slot_keys=(
            rec.slot_key
            for rec in coordinator.stored_state.current_run_snapshots
            if rec.slot_key is not None
        ),
        hours_on=targets.hours_on,
        local_dt=local_dt,
    )
    if due_slot is None:
        return False
    last_fail = coordinator.last_snapshot_failure_utc
    if (
        last_fail is not None
        and (now_utc - last_fail).total_seconds() < SNAPSHOT_FAILURE_COOLDOWN_SECONDS
    ):
        return False

    run_day, phase_day = _current_run_and_phase_days(coordinator.stored_state, now_utc)
    record = await async_capture_run_snapshot(
        coordinator.hass,
        camera_entity_id=camera_id,
        growbox_name=coordinator.growbox_display_name(),
        run_id=coordinator.stored_state.current_run_id,
        run_day=run_day,
        phase=coordinator.stored_state.active_phase.value,
        phase_day=phase_day,
        now_utc=now_utc,
        slot_key=due_slot,
        canopy_temp_c=growbox_env.temperature_c,
        canopy_rh_pct=growbox_env.relative_humidity_pct,
        leaf_vpd_kpa=(
            result.growbox_metrics.leaf_vpd_kpa if result.growbox_metrics is not None else None
        ),
    )
    if record is None:
        coordinator.last_snapshot_failure_utc = now_utc
        return False
    coordinator.last_snapshot_failure_utc = None
    coordinator.stored_state.append_run_snapshot(record)
    return True


def locate_journal_entry(
    coordinator: KrautControlCoordinator,
    entry_id: str,
    *,
    run_id: str | None = None,
) -> tuple[bool, LastRunSummary | None, int, RunJournalEntry]:
    """Locate ``entry_id`` in the active run or archived runs."""
    req_run = run_id.strip().lower() if isinstance(run_id, str) and run_id.strip() else None
    cur_run_lower = coordinator.stored_state.current_run_id.lower()
    if req_run is None or req_run in ("current", cur_run_lower):
        for idx, item in enumerate(coordinator.stored_state.current_run_journal):
            if item.entry_id == entry_id:
                return True, None, idx, item
        # After harvest, current_run_id can match an archived run until a new run starts.
        if req_run == "current" or (
            req_run == cur_run_lower and coordinator.find_archived_run(req_run) is None
        ):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="journal_entry_not_found",
                translation_placeholders={"entry_id": entry_id},
            )

    for arch in _archived_run_candidates(coordinator, req_run=req_run, raw_run_id=run_id):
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
    safe_category: str,
    parsed_ts: datetime | None,
    attach_snapshot: bool,
    use_latest_snapshot: bool,
    burped_container_ids: tuple[str, ...] = (),
) -> tuple[RunJournalEntry, str | None, str]:
    archived_target = coordinator.find_archived_run(req_run_id)
    if archived_target is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="run_not_found",
            translation_placeholders={"run_id": req_run_id},
        )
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
    snapshot_path: str | None = None
    snapshot_status: str | None = None
    if attach_snapshot:
        snapshot_status = "skipped_backdated"
    elif use_latest_snapshot:
        if archived_target.snapshots:
            snapshot_path = archived_target.snapshots[-1].file_path
            snapshot_status = "reused_latest"
        else:
            snapshot_status = "no_snapshot_available"

    async with coordinator.tick_lock:
        fresh_archived = coordinator.find_archived_run(archived_target.run_id)
        if fresh_archived is None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="run_not_found",
                translation_placeholders={"run_id": archived_target.run_id},
            )
        entry = RunJournalEntry(
            entry_id=secrets.token_hex(6),
            timestamp_utc=entry_ts,
            run_day=run_day,
            phase=resolved_phase,
            phase_day=phase_day,
            category=safe_category,
            text=clean_text,
            canopy_temp_c=temp_c,
            canopy_rh_pct=rh_pct,
            leaf_vpd_kpa=vpd_kpa,
            snapshot_path=snapshot_path,
            burped_container_ids=burped_container_ids,
        )
        updated_journal = tuple(sort_and_bound_journal([*fresh_archived.journal, entry]))
        coordinator.stored_state.update_archived_run(
            replace(fresh_archived, journal=updated_journal)
        )
        _record_curing_burp_timestamps(coordinator.stored_state, burped_container_ids, entry_ts)
        resolved_run_id = fresh_archived.run_id
        await coordinator.store.async_save(coordinator.stored_state)

    coordinator.emit_lifecycle_activity(
        kind="journal_entry",
        reason_key=safe_category,
        detail=clean_text[:120],
    )
    coordinator.async_update_listeners()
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
) -> tuple[RunSnapshotRecord | None, str | None, str]:
    if is_backdated:
        return None, None, "skipped_backdated"
    camera_id = _opt_str(coordinator.entry.options.get(CONF_TENT_CAMERA))
    if camera_id is None:
        return None, None, "no_camera"

    local_dt = dt_util.as_local(now_utc)
    targets = coordinator.build_effective_targets()
    cfg = coordinator.build_controller_config()
    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        local_dt=local_dt,
    )
    if not photo_win.is_lights_on:
        status = (
            "dark_period_flowering_guard"
            if targets.dark_period_light_leak_guard
            else "dark_period_guard"
        )
        return None, None, status

    rec = await async_capture_run_snapshot(
        coordinator.hass,
        camera_entity_id=camera_id,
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
    )
    if rec is None:
        return None, None, "capture_failed"
    return rec, rec.file_path, "captured"


async def async_add_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    text: str,
    category: str = JOURNAL_CATEGORY_NOTE,
    attach_snapshot: bool = False,
    use_latest_snapshot: bool = False,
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
    burped_ids = _normalize_container_ids(curing_container_ids)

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
            safe_category=safe_category,
            parsed_ts=parsed_ts,
            attach_snapshot=attach_snapshot,
            use_latest_snapshot=use_latest_snapshot,
            burped_container_ids=burped_ids,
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

    snapshot_path: str | None = None
    snapshot_status: str | None = None
    captured_record: RunSnapshotRecord | None = None
    expected_run_id = coordinator.stored_state.current_run_id
    if attach_snapshot:
        (
            captured_record,
            snapshot_path,
            snapshot_status,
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
        )

    # Backfill and camera I/O ran unlocked; re-sync context and drop photo on run rollover.
    discarded_snap_path: str | None = None
    async with coordinator.tick_lock:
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
                discarded_snap_path = captured_record.file_path
                snapshot_status = "discarded_run_changed"
            snapshot_path = None
            captured_record = None
        elif captured_record is not None:
            coordinator.stored_state.append_run_snapshot(captured_record)
        elif use_latest_snapshot:
            if coordinator.stored_state.current_run_snapshots:
                snapshot_path = coordinator.stored_state.current_run_snapshots[-1].file_path
                snapshot_status = "reused_latest"
            else:
                snapshot_status = "no_snapshot_available"

        entry = RunJournalEntry(
            entry_id=secrets.token_hex(6),
            timestamp_utc=entry_ts,
            run_day=run_day,
            phase=resolved_phase,
            phase_day=phase_day,
            category=safe_category,
            text=clean_text,
            canopy_temp_c=round(temp_c, 2) if temp_c is not None else None,
            canopy_rh_pct=round(rh_pct, 1) if rh_pct is not None else None,
            leaf_vpd_kpa=round(vpd_kpa, 2) if vpd_kpa is not None else None,
            snapshot_path=snapshot_path,
            burped_container_ids=burped_ids,
        )
        coordinator.stored_state.current_run_journal = sort_and_bound_journal(
            [*coordinator.stored_state.current_run_journal, entry]
        )
        _record_curing_burp_timestamps(coordinator.stored_state, burped_ids, entry_ts)
        resolved_run_id = coordinator.stored_state.current_run_id
        await coordinator.store.async_save(coordinator.stored_state)

    if discarded_snap_path is not None:
        await async_delete_snapshot_file(coordinator.hass, discarded_snap_path)

    coordinator.emit_lifecycle_activity(
        kind="journal_entry",
        reason_key=safe_category,
        detail=clean_text[:120],
    )
    coordinator.async_update_listeners()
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
    existing_snapshot_path: str | None,
) -> str | None:
    """Normalize and verify ``snapshot_path`` against the target run's persisted snapshots."""
    if not isinstance(raw_snapshot_path, str) or not raw_snapshot_path.strip():
        return None
    clean = raw_snapshot_path.strip().lstrip("/")
    if not clean or "\x00" in clean or "\\" in clean or ".." in clean.split("/"):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_not_found",
            translation_placeholders={"file_path": clean or raw_snapshot_path.strip()},
        )
    # Restrict links to this run's snapshots (plus any existing link) to block cross-run paths.
    allowed = {s.file_path for s in run_snapshots}
    if existing_snapshot_path is not None:
        allowed.add(existing_snapshot_path)
    if clean not in allowed:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_not_found",
            translation_placeholders={"file_path": clean},
        )
    return clean


async def async_update_journal_entry(
    coordinator: KrautControlCoordinator,
    *,
    entry_id: str,
    text: Any = UNSET,
    category: Any = UNSET,
    timestamp: Any = UNSET,
    snapshot_path: Any = UNSET,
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
        run_snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...] = (
            coordinator.stored_state.current_run_snapshots
            if cur_is_active
            else (cur_arch.snapshots if cur_arch is not None else ())
        )
        next_snap = (
            _validate_updated_snapshot_path(
                snapshot_path,
                run_snapshots=run_snapshots,
                existing_snapshot_path=cur_existing.snapshot_path,
            )
            if snapshot_path is not UNSET
            else cur_existing.snapshot_path
        )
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
            canopy_temp_c=ts_update[4] if ts_update is not None else cur_existing.canopy_temp_c,
            canopy_rh_pct=ts_update[5] if ts_update is not None else cur_existing.canopy_rh_pct,
            leaf_vpd_kpa=ts_update[6] if ts_update is not None else cur_existing.leaf_vpd_kpa,
            snapshot_path=next_snap,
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

    coordinator.async_update_listeners()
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

    coordinator.async_update_listeners()
    return resolved_run_id


def _delete_snapshot_from_state(
    coordinator: KrautControlCoordinator,
    *,
    clean_path: str,
    req_run: str | None,
    raw_run_id: str | None,
    gb_name: str,
) -> tuple[bool, str, list[str], str | None, int]:
    """Mutate stored active/archived run state to remove ``clean_path``."""
    stored = coordinator.stored_state
    cur_run_lower = stored.current_run_id.lower()
    if req_run is None or req_run in ("current", cur_run_lower):
        kept_snaps = [s for s in stored.current_run_snapshots if s.file_path != clean_path]
        if len(kept_snaps) != len(stored.current_run_snapshots):
            stored.current_run_snapshots = kept_snaps
            new_journal, unlinked = _unlink_snapshot_from_journal(
                stored.current_run_journal, clean_path
            )
            stored.current_run_journal = new_journal
            return (
                True,
                stored.current_run_id,
                [s.file_path for s in kept_snaps],
                timelapse_rel_path_for_run(gb_name, stored.current_run_id),
                unlinked,
            )
        # Post-harvest current_run_id may also exist in archive; fall through if archived.
        if req_run == "current" or (
            req_run == cur_run_lower and coordinator.find_archived_run(req_run) is None
        ):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="snapshot_not_found",
                translation_placeholders={"file_path": clean_path},
            )

    matched_arch: LastRunSummary | None = None
    for arch in _archived_run_candidates(coordinator, req_run=req_run, raw_run_id=raw_run_id):
        if any(s.file_path == clean_path for s in arch.snapshots):
            matched_arch = arch
            break
    if matched_arch is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_not_found",
            translation_placeholders={"file_path": clean_path},
        )

    kept_arch_snaps = tuple(s for s in matched_arch.snapshots if s.file_path != clean_path)
    updated_arch_journal, unlinked = _unlink_snapshot_from_journal(matched_arch.journal, clean_path)
    existing_tl_path = matched_arch.timelapse_path or timelapse_rel_path_for_run(
        gb_name, matched_arch.run_id
    )
    stored.update_archived_run(
        replace(
            matched_arch,
            snapshots=kept_arch_snaps,
            journal=tuple(updated_arch_journal),
            timelapse_path=(None if len(kept_arch_snaps) < 2 else matched_arch.timelapse_path),
        )
    )
    return (
        False,
        matched_arch.run_id,
        [s.file_path for s in kept_arch_snaps],
        existing_tl_path,
        unlinked,
    )


async def _async_sync_timelapse_after_delete(
    coordinator: KrautControlCoordinator,
    *,
    target_is_active: bool,
    target_run_id: str,
    gb_name: str,
    remaining_paths: list[str],
    existing_tl_path: str | None,
) -> str | None:
    if len(remaining_paths) < 2:
        if existing_tl_path is not None:
            await async_delete_snapshot_file(coordinator.hass, existing_tl_path)
        return None
    # Only rebuild an already-existing timelapse; never create a new one during deletion.
    if existing_tl_path is None or not await async_snapshot_file_exists(
        coordinator.hass, existing_tl_path
    ):
        return None
    final_tl_path = await async_generate_run_timelapse(
        coordinator.hass,
        growbox_name=gb_name,
        run_id=target_run_id,
        snapshot_rel_paths=remaining_paths,
    )
    # Remove stale timelapse path if growbox rename changed its canonical slug.
    if final_tl_path is not None and final_tl_path != existing_tl_path:
        await async_delete_snapshot_file(coordinator.hass, existing_tl_path)
    if not target_is_active:
        async with coordinator.tick_lock:
            refreshed_arch = coordinator.find_archived_run(target_run_id)
            if refreshed_arch is not None and refreshed_arch.timelapse_path != final_tl_path:
                coordinator.stored_state.update_archived_run(
                    replace(refreshed_arch, timelapse_path=final_tl_path)
                )
                await coordinator.store.async_save(coordinator.stored_state)
    return final_tl_path


async def async_delete_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    file_path: str,
    run_id: str | None = None,
) -> dict[str, Any]:
    """Delete a snapshot from run state, unlink journal refs, remove JPEG, and sync timelapse."""
    clean_path = file_path.strip().lstrip("/") if isinstance(file_path, str) else ""
    if not clean_path or "\\" in clean_path or ".." in clean_path.split("/"):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_not_found",
            translation_placeholders={"file_path": str(file_path)},
        )

    gb_name = coordinator.growbox_display_name()
    req_run = run_id.strip().lower() if isinstance(run_id, str) and run_id.strip() else None

    # Persist state removal under lock first so state never points to an unlinked file.
    async with coordinator.tick_lock:
        (
            target_is_active,
            target_run_id,
            remaining_paths,
            existing_tl_path,
            unlinked_count,
        ) = _delete_snapshot_from_state(
            coordinator,
            clean_path=clean_path,
            req_run=req_run,
            raw_run_id=run_id,
            gb_name=gb_name,
        )
        await coordinator.store.async_save(coordinator.stored_state)

    deleted_file = await async_delete_snapshot_file(coordinator.hass, clean_path)
    final_tl_path = await _async_sync_timelapse_after_delete(
        coordinator,
        target_is_active=target_is_active,
        target_run_id=target_run_id,
        gb_name=gb_name,
        remaining_paths=remaining_paths,
        existing_tl_path=existing_tl_path,
    )

    coordinator.async_update_listeners()
    return {
        "growbox": gb_name,
        "run_id": target_run_id,
        "file_path": clean_path,
        "deleted_file": deleted_file,
        "unlinked_journal_entries": unlinked_count,
        "timelapse_path": final_tl_path,
    }
