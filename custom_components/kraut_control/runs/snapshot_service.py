"""Coordinator snapshot capture, scheduling, metadata edits, deletion, and timelapse sync."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime
from typing import TYPE_CHECKING, Any

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..cameras import (
    ConfiguredCamera,
    camera_display_label,
    primary_camera_entity_id,
    resolve_configured_cameras,
)
from ..const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DOMAIN,
    MAX_SNAPSHOT_NOTE_LENGTH,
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
from .context import live_climate_context, run_and_phase_days
from .lifecycle import UNSET
from .repository import runs_of
from .snapshots import (
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_generate_run_timelapse,
    async_snapshot_file_exists,
    filter_timelapse_snapshots,
    select_due_snapshot_slot,
    timelapse_rel_path_for_run,
    unreferenced_evicted_snapshot_paths,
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
        if clean_path in item.snapshot_paths:
            unlinked += 1
            remaining = tuple(p for p in item.snapshot_paths if p != clean_path)
            updated.append(item.with_snapshot_paths(remaining))
        else:
            updated.append(item)
    return updated, unlinked


def _resolve_target_camera(
    coordinator: KrautControlCoordinator,
    *,
    camera_entity_id: str | None = None,
) -> tuple[ConfiguredCamera | None, str | None]:
    """Return ``(target_camera, primary_camera_id)`` or raise when explicit camera is unknown."""
    cameras = resolve_configured_cameras(coordinator.entry.options)
    if not cameras:
        return None, None
    primary_id = cameras[0].entity_id
    if camera_entity_id is None or not camera_entity_id.strip():
        return cameras[0], primary_id
    wanted = camera_entity_id.strip().lower()
    for cam in cameras:
        if cam.entity_id.lower() == wanted:
            return cam, primary_id
    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="camera_not_configured",
        translation_placeholders={
            "camera_entity_id": camera_entity_id.strip(),
            "growbox": coordinator.growbox_display_name(),
        },
    )


def _clean_snapshot_path(file_path: str) -> str:
    clean_path = file_path.strip().lstrip("/") if isinstance(file_path, str) else ""
    if (
        not clean_path
        or "\x00" in clean_path
        or "\\" in clean_path
        or ".." in clean_path.split("/")
    ):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_not_found",
            translation_placeholders={"file_path": str(file_path)},
        )
    return clean_path


def _clean_snapshot_note(raw_note: Any) -> str | None:
    if not isinstance(raw_note, str):
        return None
    cleaned = raw_note.strip()[:MAX_SNAPSHOT_NOTE_LENGTH].strip()
    return cleaned or None


def _find_persisted_archived_timelapse(
    existing_tl_paths: tuple[tuple[str, str], ...],
    *,
    effective_cam_id: str | None,
    is_primary: bool,
) -> str | None:
    tl_map = dict(existing_tl_paths)
    if is_primary:
        return (
            (tl_map.get(effective_cam_id) if effective_cam_id is not None else None)
            or tl_map.get("primary")
            or next(
                (path for path in tl_map.values() if path.endswith("/timelapse.gif")),
                None,
            )
        )
    return tl_map.get(effective_cam_id) if effective_cam_id is not None else None


def _resolve_snapshot_timelapse_target(
    *,
    gb_name: str,
    run_id: str,
    snapshot_camera_id: str | None,
    primary_cam_id: str | None,
    existing_tl_paths: tuple[tuple[str, str], ...] = (),
) -> tuple[str | None, bool, str]:
    """Return ``(effective_camera_id, is_primary, expected_tl_path)`` for a snapshot's camera."""
    effective_cam_id = snapshot_camera_id or primary_cam_id
    is_primary = (
        snapshot_camera_id is None or primary_cam_id is None or snapshot_camera_id == primary_cam_id
    )
    existing = _find_persisted_archived_timelapse(
        existing_tl_paths,
        effective_cam_id=effective_cam_id,
        is_primary=is_primary,
    )
    expected = existing or timelapse_rel_path_for_run(
        gb_name, run_id, camera_id=effective_cam_id, is_primary=is_primary
    )
    return effective_cam_id, is_primary, expected


def _update_archived_timelapse_fields(
    arch: LastRunSummary,
    *,
    effective_cam_id: str | None,
    is_primary: bool,
    final_tl_path: str | None,
) -> LastRunSummary:
    tl_map = dict(arch.timelapse_paths)
    tl_key = effective_cam_id or ("primary" if is_primary else None)
    if tl_key is not None:
        if final_tl_path is not None:
            if is_primary and tl_key != "primary":
                tl_map.pop("primary", None)
            tl_map[tl_key] = final_tl_path
        else:
            tl_map.pop(tl_key, None)
            if is_primary:
                tl_map.pop("primary", None)
                for k in [k for k, v in tl_map.items() if v.endswith("/timelapse.gif")]:
                    tl_map.pop(k, None)
    return replace(
        arch,
        timelapse_paths=tuple(sorted(tl_map.items())),
    )


async def async_capture_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    allow_dark: bool = False,
    slot_key: str = "manual",
    camera_entity_id: str | None = None,
) -> RunSnapshotRecord | None:
    """Capture an on-demand JPEG snapshot from a linked tent camera (defaults to primary)."""
    target_cam, primary_id = _resolve_target_camera(coordinator, camera_entity_id=camera_entity_id)
    if target_cam is None:
        return None

    now_utc = dt_util.utcnow()
    # Flowering dark-period guard is unconditional so camera IR/LEDs cannot disrupt dark hours.
    if (block_key := coordinator.camera_capture_block_key(allow_dark=allow_dark)) is not None:
        raise PermissionError(block_key)

    expected_run_id = coordinator.stored_state.current_run_id
    run_day, phase_day = run_and_phase_days(coordinator.stored_state, now_utc)
    temp_c, rh_pct, vpd_kpa = live_climate_context(coordinator)
    record = await async_capture_run_snapshot(
        coordinator.hass,
        camera_entity_id=target_cam.entity_id,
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
        camera_label=camera_display_label(coordinator.hass, target_cam),
        include_camera_slug_in_filename=not target_cam.is_primary,
    )
    if record is None:
        return None
    # Camera I/O runs unlocked; discard the file if the active run rolled over mid-capture.
    orphan_path: str | None = None
    evicted_paths: list[str] = []
    async with coordinator.tick_lock:
        if coordinator.stored_state.current_run_id != expected_run_id:
            orphan_path = record.file_path
        else:
            evicted = coordinator.stored_state.append_run_snapshot(
                record, primary_camera_id=primary_id
            )
            evicted_paths = unreferenced_evicted_snapshot_paths(
                evicted, coordinator.stored_state.current_run_journal
            )
            await coordinator.store.async_save(coordinator.stored_state)
    if orphan_path is not None:
        await async_delete_snapshot_file(coordinator.hass, orphan_path)
        return None
    for evicted_path in evicted_paths:
        await async_delete_snapshot_file(coordinator.hass, evicted_path)
    coordinator.async_notify_journal_updated()
    return record


def _scheduled_snapshot_blocked_by_state(
    coordinator: KrautControlCoordinator,
    *,
    photo_win: PhotoperiodWindow,
    result: TickResult,
) -> bool:
    """Return True when mode, P0 emergency/leak, or dark-period guard forbids scheduled capture."""
    return (
        coordinator.stored_state.operating_mode is OperatingMode.STANDBY
        or coordinator.stored_state.counters.thermal_shutoff_latched
        or result.counters.thermal_shutoff_latched
        or result.status
        in (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        )
        or not photo_win.is_lights_on
        or coordinator.camera_capture_block_key() is not None
    )


def _scheduled_snapshot_cameras_and_cadence(
    coordinator: KrautControlCoordinator,
    *,
    photo_win: PhotoperiodWindow,
    result: TickResult,
) -> tuple[tuple[ConfiguredCamera, ...], int] | None:
    """Return ``(cameras, per_day)`` when scheduled capture is eligible, else ``None``."""
    if _scheduled_snapshot_blocked_by_state(coordinator, photo_win=photo_win, result=result):
        return None
    cameras = resolve_configured_cameras(coordinator.entry.options)
    if not cameras:
        return None
    per_day = int(
        coordinator.entry.options.get(
            CONF_CAMERA_SNAPSHOTS_PER_DAY,
            DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
        )
    )
    if per_day <= 0:
        return None
    return cameras, per_day


def has_due_scheduled_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
    photo_win: PhotoperiodWindow,
    targets: EffectivePhaseTargets,
    cfg: ControllerConfig,
    result: TickResult,
) -> bool:
    """Fast pure-memory check whether any configured camera has a due scheduled snapshot slot."""
    eligible = _scheduled_snapshot_cameras_and_cadence(
        coordinator, photo_win=photo_win, result=result
    )
    if eligible is None:
        return False
    cameras, per_day = eligible
    for cam in cameras:
        cam_slot_keys = (
            rec.slot_key
            for rec in coordinator.stored_state.current_run_snapshots
            if rec.slot_key is not None
            and (rec.camera_id == cam.entity_id or (cam.is_primary and rec.camera_id is None))
        )
        due_slot = select_due_snapshot_slot(
            snapshots_per_day=per_day,
            active_phase=coordinator.stored_state.active_phase,
            photoperiod=photo_win,
            local_time=local_dt.time(),
            local_date=local_dt.date().isoformat(),
            sunrise_ramp_minutes=cfg.sunrise_ramp_minutes,
            captured_slot_keys=cam_slot_keys,
            hours_on=targets.hours_on,
            local_dt=local_dt,
        )
        if due_slot is None:
            continue
        last_fail = coordinator.last_snapshot_failure_for_camera(cam.entity_id)
        if (
            last_fail is not None
            and (now_utc - last_fail).total_seconds() < SNAPSHOT_FAILURE_COOLDOWN_SECONDS
        ):
            continue
        return True
    return False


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
    """Capture due scheduled snapshot slots outside ``tick_lock`` across all configured cameras."""
    eligible = _scheduled_snapshot_cameras_and_cadence(
        coordinator, photo_win=photo_win, result=result
    )
    if eligible is None:
        return False
    cameras, per_day = eligible

    primary_id = cameras[0].entity_id
    gb_name = coordinator.growbox_display_name()
    vpd_kpa = result.growbox_metrics.leaf_vpd_kpa if result.growbox_metrics is not None else None
    captured_any = False

    for cam in cameras:
        # Re-check live dark-period, standby, P0, and leak guards before each camera fetch so
        # crossing sunset or a mid-capture leak/thermal fault aborts remaining cameras immediately.
        if _scheduled_snapshot_blocked_by_state(coordinator, photo_win=photo_win, result=result):
            break
        expected_run_id = coordinator.stored_state.current_run_id
        run_day, phase_day = run_and_phase_days(coordinator.stored_state, now_utc)
        cam_slot_keys = tuple(
            rec.slot_key
            for rec in coordinator.stored_state.current_run_snapshots
            if rec.slot_key is not None
            and (rec.camera_id == cam.entity_id or (cam.is_primary and rec.camera_id is None))
        )
        due_slot = select_due_snapshot_slot(
            snapshots_per_day=per_day,
            active_phase=coordinator.stored_state.active_phase,
            photoperiod=photo_win,
            local_time=local_dt.time(),
            local_date=local_dt.date().isoformat(),
            sunrise_ramp_minutes=cfg.sunrise_ramp_minutes,
            captured_slot_keys=cam_slot_keys,
            hours_on=targets.hours_on,
            local_dt=local_dt,
        )
        if due_slot is None:
            continue
        last_fail = coordinator.last_snapshot_failure_for_camera(cam.entity_id)
        if (
            last_fail is not None
            and (now_utc - last_fail).total_seconds() < SNAPSHOT_FAILURE_COOLDOWN_SECONDS
        ):
            continue

        record = await async_capture_run_snapshot(
            coordinator.hass,
            camera_entity_id=cam.entity_id,
            growbox_name=gb_name,
            run_id=expected_run_id,
            run_day=run_day,
            phase=coordinator.stored_state.active_phase.value,
            phase_day=phase_day,
            now_utc=now_utc,
            slot_key=due_slot,
            canopy_temp_c=growbox_env.temperature_c,
            canopy_rh_pct=growbox_env.relative_humidity_pct,
            leaf_vpd_kpa=vpd_kpa,
            camera_label=camera_display_label(coordinator.hass, cam),
            include_camera_slug_in_filename=not cam.is_primary,
        )
        if record is None:
            coordinator.set_snapshot_failure_for_camera(cam.entity_id, now_utc)
            continue

        # Camera HTTP/JPEG I/O ran unlocked; briefly acquire tick_lock only to commit or discard.
        orphan_path: str | None = None
        evicted_paths: list[str] = []
        committed = False
        async with coordinator.tick_lock:
            if coordinator.stored_state.current_run_id != expected_run_id:
                orphan_path = record.file_path
            else:
                already_present = any(
                    rec.slot_key == due_slot
                    and (
                        rec.camera_id == cam.entity_id or (cam.is_primary and rec.camera_id is None)
                    )
                    for rec in coordinator.stored_state.current_run_snapshots
                )
                if already_present:
                    orphan_path = record.file_path
                else:
                    coordinator.set_snapshot_failure_for_camera(cam.entity_id, None)
                    evicted = coordinator.stored_state.append_run_snapshot(
                        record, primary_camera_id=primary_id
                    )
                    evicted_paths = unreferenced_evicted_snapshot_paths(
                        evicted, coordinator.stored_state.current_run_journal
                    )
                    await coordinator.store.async_save(coordinator.stored_state)
                    committed = True
        if orphan_path is not None:
            await async_delete_snapshot_file(coordinator.hass, orphan_path)
            continue
        for evicted_path in evicted_paths:
            await async_delete_snapshot_file(coordinator.hass, evicted_path)
        if committed:
            captured_any = True

    if captured_any:
        coordinator.async_notify_journal_updated()
    return captured_any


async def _async_sync_camera_timelapse(
    coordinator: KrautControlCoordinator,
    *,
    target_is_active: bool,
    target_run_id: str,
    gb_name: str,
    effective_cam_id: str | None,
    is_primary: bool,
    remaining_paths: list[str],
    existing_tl_path: str | None,
) -> str | None:
    if len(remaining_paths) < 2:
        if existing_tl_path is not None:
            await async_delete_snapshot_file(coordinator.hass, existing_tl_path)
        return None
    # Only rebuild an already-existing timelapse; never create a new one during deletion/edit.
    if existing_tl_path is None or not await async_snapshot_file_exists(
        coordinator.hass, existing_tl_path
    ):
        return None
    canonical_tl_path = timelapse_rel_path_for_run(
        gb_name,
        target_run_id,
        camera_id=effective_cam_id,
        is_primary=is_primary,
    )
    final_tl_path = await async_generate_run_timelapse(
        coordinator.hass,
        growbox_name=gb_name,
        run_id=target_run_id,
        snapshot_rel_paths=remaining_paths,
        output_rel_path=canonical_tl_path,
    )
    # Remove stale timelapse path if growbox rename changed its canonical slug.
    if final_tl_path is not None and final_tl_path != existing_tl_path:
        await async_delete_snapshot_file(coordinator.hass, existing_tl_path)
    if not target_is_active:
        async with coordinator.tick_lock:
            refreshed_arch = coordinator.find_archived_run(target_run_id)
            if refreshed_arch is not None:
                updated_arch = _update_archived_timelapse_fields(
                    refreshed_arch,
                    effective_cam_id=effective_cam_id,
                    is_primary=is_primary,
                    final_tl_path=final_tl_path,
                )
                if updated_arch != refreshed_arch:
                    coordinator.stored_state.update_archived_run(updated_arch)
                    await coordinator.store.async_save(coordinator.stored_state)
    return final_tl_path


@dataclass(frozen=True, slots=True)
class _SnapshotUpdateResult:
    target_is_active: bool
    target_run_id: str
    updated_rec: RunSnapshotRecord
    exclude_changed: bool
    effective_cam_id: str | None
    is_primary: bool
    remaining_paths: list[str]
    existing_tl_path: str | None
    persisted_tl_path: str | None


@dataclass(frozen=True, slots=True)
class _SnapshotDeleteResult:
    target_is_active: bool
    target_run_id: str
    effective_cam_id: str | None
    is_primary: bool
    remaining_paths: list[str]
    existing_tl_path: str | None
    unlinked_count: int


def _update_snapshot_in_state(
    coordinator: KrautControlCoordinator,
    *,
    clean_path: str,
    raw_run_id: str | None,
    gb_name: str,
    note: Any,
    starred: Any,
    exclude_from_timelapse: Any,
) -> _SnapshotUpdateResult:
    stored = coordinator.stored_state
    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)
    try:
        search_active, archived_candidates = runs_of(stored).resolve_search_order(raw_run_id)
    except KeyError as err:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="run_not_found",
            translation_placeholders={"run_id": raw_run_id or ""},
        ) from err

    def _apply_updates(rec: RunSnapshotRecord) -> tuple[RunSnapshotRecord, bool]:
        next_note = _clean_snapshot_note(note) if note is not UNSET else rec.note
        next_starred = bool(starred) if starred is not UNSET else rec.starred
        next_exclude = (
            bool(exclude_from_timelapse)
            if exclude_from_timelapse is not UNSET
            else rec.exclude_from_timelapse
        )
        exclude_changed = next_exclude != rec.exclude_from_timelapse
        return (
            replace(
                rec,
                note=next_note,
                starred=next_starred,
                exclude_from_timelapse=next_exclude,
            ),
            exclude_changed,
        )

    if search_active:
        for idx, snap in enumerate(stored.current_run_snapshots):
            if snap.file_path == clean_path:
                updated_rec, exclude_changed = _apply_updates(snap)
                stored.current_run_snapshots[idx] = updated_rec
                eff_cam, is_primary, tl_path = _resolve_snapshot_timelapse_target(
                    gb_name=gb_name,
                    run_id=stored.current_run_id,
                    snapshot_camera_id=updated_rec.camera_id,
                    primary_cam_id=primary_cam_id,
                )
                remaining = filter_timelapse_snapshots(
                    stored.current_run_snapshots,
                    camera_id=eff_cam,
                    primary_camera_id=primary_cam_id,
                )
                return _SnapshotUpdateResult(
                    target_is_active=True,
                    target_run_id=stored.current_run_id,
                    updated_rec=updated_rec,
                    exclude_changed=exclude_changed,
                    effective_cam_id=eff_cam,
                    is_primary=is_primary,
                    remaining_paths=remaining,
                    existing_tl_path=tl_path,
                    persisted_tl_path=None,
                )

    for arch in archived_candidates:
        for idx, snap in enumerate(arch.snapshots):
            if snap.file_path == clean_path:
                updated_rec, exclude_changed = _apply_updates(snap)
                snaps_list = list(arch.snapshots)
                snaps_list[idx] = updated_rec
                eff_cam, is_primary, tl_path = _resolve_snapshot_timelapse_target(
                    gb_name=gb_name,
                    run_id=arch.run_id,
                    snapshot_camera_id=updated_rec.camera_id,
                    primary_cam_id=primary_cam_id,
                    existing_tl_paths=arch.timelapse_paths,
                )
                persisted_tl_path = _find_persisted_archived_timelapse(
                    arch.timelapse_paths,
                    effective_cam_id=eff_cam,
                    is_primary=is_primary,
                )
                remaining = filter_timelapse_snapshots(
                    snaps_list,
                    camera_id=eff_cam,
                    primary_camera_id=primary_cam_id,
                )
                updated_arch = replace(arch, snapshots=tuple(snaps_list))
                if exclude_changed and len(remaining) < 2:
                    updated_arch = _update_archived_timelapse_fields(
                        updated_arch,
                        effective_cam_id=eff_cam,
                        is_primary=is_primary,
                        final_tl_path=None,
                    )
                stored.update_archived_run(updated_arch)
                return _SnapshotUpdateResult(
                    target_is_active=False,
                    target_run_id=arch.run_id,
                    updated_rec=updated_rec,
                    exclude_changed=exclude_changed,
                    effective_cam_id=eff_cam,
                    is_primary=is_primary,
                    remaining_paths=remaining,
                    existing_tl_path=tl_path,
                    persisted_tl_path=persisted_tl_path,
                )

    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="snapshot_not_found",
        translation_placeholders={"file_path": clean_path},
    )


async def async_update_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    file_path: str,
    run_id: str | None = None,
    note: Any = UNSET,
    starred: Any = UNSET,
    exclude_from_timelapse: Any = UNSET,
) -> dict[str, Any]:
    """Update photo caption, star flag, or timelapse exclusion on an active or archived run."""
    clean_path = _clean_snapshot_path(file_path)
    gb_name = coordinator.growbox_display_name()

    async with coordinator.tick_lock:
        upd = _update_snapshot_in_state(
            coordinator,
            clean_path=clean_path,
            raw_run_id=run_id,
            gb_name=gb_name,
            note=note,
            starred=starred,
            exclude_from_timelapse=exclude_from_timelapse,
        )
        await coordinator.store.async_save(coordinator.stored_state)

    final_tl_path: str | None = None
    if upd.exclude_changed:
        final_tl_path = await _async_sync_camera_timelapse(
            coordinator,
            target_is_active=upd.target_is_active,
            target_run_id=upd.target_run_id,
            gb_name=gb_name,
            effective_cam_id=upd.effective_cam_id,
            is_primary=upd.is_primary,
            remaining_paths=upd.remaining_paths,
            existing_tl_path=upd.existing_tl_path,
        )
    elif not upd.target_is_active:
        final_tl_path = upd.persisted_tl_path
    elif upd.existing_tl_path is not None and await async_snapshot_file_exists(
        coordinator.hass, upd.existing_tl_path
    ):
        final_tl_path = upd.existing_tl_path

    coordinator.async_notify_journal_updated()
    return {
        "growbox": gb_name,
        "run_id": upd.target_run_id,
        "file_path": upd.updated_rec.file_path,
        "camera_id": upd.updated_rec.camera_id,
        "camera_label": upd.updated_rec.camera_label,
        "note": upd.updated_rec.note,
        "starred": upd.updated_rec.starred,
        "exclude_from_timelapse": upd.updated_rec.exclude_from_timelapse,
        "timelapse_path": final_tl_path,
    }


def _delete_snapshot_from_state(
    coordinator: KrautControlCoordinator,
    *,
    clean_path: str,
    raw_run_id: str | None,
    gb_name: str,
) -> _SnapshotDeleteResult:
    """Mutate stored active/archived run state to remove ``clean_path``."""
    stored = coordinator.stored_state
    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)
    try:
        search_active, archived_candidates = runs_of(stored).resolve_search_order(raw_run_id)
    except KeyError as err:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="run_not_found",
            translation_placeholders={"run_id": raw_run_id or ""},
        ) from err

    if search_active:
        removed_snap = next(
            (s for s in stored.current_run_snapshots if s.file_path == clean_path),
            None,
        )
        if removed_snap is not None:
            kept_snaps = [s for s in stored.current_run_snapshots if s.file_path != clean_path]
            stored.current_run_snapshots = kept_snaps
            new_journal, unlinked = _unlink_snapshot_from_journal(
                stored.current_run_journal, clean_path
            )
            stored.current_run_journal = new_journal
            eff_cam, is_primary, tl_path = _resolve_snapshot_timelapse_target(
                gb_name=gb_name,
                run_id=stored.current_run_id,
                snapshot_camera_id=removed_snap.camera_id,
                primary_cam_id=primary_cam_id,
            )
            remaining = filter_timelapse_snapshots(
                kept_snaps,
                camera_id=eff_cam,
                primary_camera_id=primary_cam_id,
            )
            return _SnapshotDeleteResult(
                target_is_active=True,
                target_run_id=stored.current_run_id,
                effective_cam_id=eff_cam,
                is_primary=is_primary,
                remaining_paths=remaining,
                existing_tl_path=tl_path,
                unlinked_count=unlinked,
            )

    matched_arch: LastRunSummary | None = None
    removed_arch_snap: RunSnapshotRecord | None = None
    for arch in archived_candidates:
        found = next((s for s in arch.snapshots if s.file_path == clean_path), None)
        if found is not None:
            matched_arch = arch
            removed_arch_snap = found
            break
    if matched_arch is None or removed_arch_snap is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_not_found",
            translation_placeholders={"file_path": clean_path},
        )

    kept_arch_snaps = tuple(s for s in matched_arch.snapshots if s.file_path != clean_path)
    updated_arch_journal, unlinked = _unlink_snapshot_from_journal(matched_arch.journal, clean_path)
    eff_cam, is_primary, existing_tl_path = _resolve_snapshot_timelapse_target(
        gb_name=gb_name,
        run_id=matched_arch.run_id,
        snapshot_camera_id=removed_arch_snap.camera_id,
        primary_cam_id=primary_cam_id,
        existing_tl_paths=matched_arch.timelapse_paths,
    )
    remaining = filter_timelapse_snapshots(
        kept_arch_snaps,
        camera_id=eff_cam,
        primary_camera_id=primary_cam_id,
    )
    updated_arch = replace(
        matched_arch,
        snapshots=kept_arch_snaps,
        journal=tuple(updated_arch_journal),
    )
    if len(remaining) < 2:
        updated_arch = _update_archived_timelapse_fields(
            updated_arch,
            effective_cam_id=eff_cam,
            is_primary=is_primary,
            final_tl_path=None,
        )
    stored.update_archived_run(updated_arch)
    return _SnapshotDeleteResult(
        target_is_active=False,
        target_run_id=matched_arch.run_id,
        effective_cam_id=eff_cam,
        is_primary=is_primary,
        remaining_paths=remaining,
        existing_tl_path=existing_tl_path,
        unlinked_count=unlinked,
    )


async def async_delete_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    file_path: str,
    run_id: str | None = None,
) -> dict[str, Any]:
    """Delete a snapshot from run state, unlink journal refs, remove JPEG, and sync timelapse."""
    clean_path = _clean_snapshot_path(file_path)
    gb_name = coordinator.growbox_display_name()

    # Persist state removal under lock first so state never points to an unlinked file.
    async with coordinator.tick_lock:
        deleted = _delete_snapshot_from_state(
            coordinator,
            clean_path=clean_path,
            raw_run_id=run_id,
            gb_name=gb_name,
        )
        await coordinator.store.async_save(coordinator.stored_state)

    deleted_file = await async_delete_snapshot_file(coordinator.hass, clean_path)
    final_tl_path = await _async_sync_camera_timelapse(
        coordinator,
        target_is_active=deleted.target_is_active,
        target_run_id=deleted.target_run_id,
        gb_name=gb_name,
        effective_cam_id=deleted.effective_cam_id,
        is_primary=deleted.is_primary,
        remaining_paths=deleted.remaining_paths,
        existing_tl_path=deleted.existing_tl_path,
    )

    coordinator.async_notify_journal_updated()
    return {
        "growbox": gb_name,
        "run_id": deleted.target_run_id,
        "file_path": clean_path,
        "deleted_file": deleted_file,
        "unlinked_journal_entries": deleted.unlinked_count,
        "timelapse_path": final_tl_path,
    }
