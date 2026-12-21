"""Coordinator snapshot capture, scheduling, deletion, and timelapse sync."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime
from typing import TYPE_CHECKING, Any

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_TENT_CAMERA,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DOMAIN,
    SNAPSHOT_FAILURE_COOLDOWN_SECONDS,
)
from ..engine import (
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    OperatingMode,
    PhotoperiodWindow,
    TickResult,
    ZoneEnvironment,
)
from ..persistence import LastRunSummary, RunJournalEntry, RunSnapshotRecord
from ..telemetry import opt_str as _opt_str
from .journal_service import (
    _archived_run_candidates,
    _current_run_and_phase_days,
    _live_climate_context,
)
from .snapshots import (
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_generate_run_timelapse,
    async_snapshot_file_exists,
    select_due_snapshot_slot,
    timelapse_rel_path_for_run,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator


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
    # Flowering dark-period guard is unconditional so camera IR/LEDs cannot disrupt dark hours.
    if (block_key := coordinator.camera_capture_block_key(allow_dark=allow_dark)) is not None:
        raise PermissionError(block_key)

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
    coordinator.async_notify_journal_updated()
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

    coordinator.async_notify_journal_updated()
    return {
        "growbox": gb_name,
        "run_id": target_run_id,
        "file_path": clean_path,
        "deleted_file": deleted_file,
        "unlinked_journal_entries": unlinked_count,
        "timelapse_path": final_tl_path,
    }
