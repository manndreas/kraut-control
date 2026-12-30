"""Camera snapshot capture, lights-on scheduling, and timelapse synchronization."""

from __future__ import annotations

import secrets
import time
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import replace
from datetime import datetime
from functools import partial
from typing import TYPE_CHECKING

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..cameras import (
    ConfiguredCamera,
    camera_display_label,
    primary_camera_entity_id,
    resolve_configured_cameras,
)
from ..coercion import safe_int
from ..const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DOMAIN,
    JOURNAL_TAG_SNAPSHOT,
    MAX_JOURNAL_TEXT_LENGTH,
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
from ..persistence import (
    LastRunSummary,
    RunJournalEntry,
    normalize_journal_tags,
    sort_dedup_journal,
)
from ..persistence.codec.primitives import finite_optional_round
from .context import live_climate_context, run_and_phase_days
from .repository import merged_active_run_journal, normalize_run_selector, runs_of
from .snapshots import (
    ProjectedRunMedia,
    TimelapseFrameInput,
    TimelapseInput,
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_generate_run_timelapse,
    async_snapshot_file_exists,
    filter_timelapse_frames,
    iter_run_media,
    select_due_snapshot_slot,
    timelapse_rel_path_for_run,
    unique_run_media,
    unreferenced_state_evicted_paths,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator


def resolve_target_camera(
    coordinator: KrautControlCoordinator,
    *,
    camera_entity_id: str | None = None,
) -> tuple[ConfiguredCamera | None, str | None]:
    """Return ``(target_camera, primary_camera_id)`` or raise when explicit camera is unknown."""
    cameras = resolve_configured_cameras(coordinator.entry.options)
    if not cameras:
        return None, None
    primary_id = cameras[0].entity_id
    stripped = camera_entity_id.strip() if camera_entity_id is not None else ""
    if not stripped:
        return cameras[0], primary_id
    wanted = stripped.lower()
    for cam in cameras:
        if cam.entity_id.lower() == wanted:
            return cam, primary_id
    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="camera_not_configured",
        translation_placeholders={
            "camera_entity_id": stripped,
            "growbox": coordinator.growbox_display_name(),
        },
    )


def _resolve_archived_primary_camera_id(
    existing_tl_paths: tuple[tuple[str, str], ...],
    *,
    fallback_primary_cam_id: str | None,
) -> str | None:
    """Infer an archived run's primary camera ID from its persisted ``timelapse_paths``."""
    for key, path in existing_tl_paths:
        if key != "primary" and path.endswith("/timelapse.gif"):
            return key
    # Never promote a camera already recorded as a secondary timelapse to archived primary.
    if fallback_primary_cam_id is not None and all(
        key != fallback_primary_cam_id for key, _path in existing_tl_paths
    ):
        return fallback_primary_cam_id
    return None


def find_persisted_archived_timelapse(
    existing_tl_paths: Mapping[str, object] | Sequence[tuple[str, str]],
    *,
    effective_cam_id: str | None,
    is_primary: bool,
) -> str | None:
    """Locate a persisted archived timelapse path for a primary or secondary camera."""
    tl_map: Mapping[str, object] = (
        existing_tl_paths if isinstance(existing_tl_paths, Mapping) else dict(existing_tl_paths)
    )
    if (
        effective_cam_id is not None
        and isinstance(matched := tl_map.get(effective_cam_id), str)
        and matched
    ):
        return matched
    if is_primary:
        if isinstance(primary := tl_map.get("primary"), str) and primary:
            return primary
        return next(
            (
                path
                for path in tl_map.values()
                if isinstance(path, str) and path.endswith("/timelapse.gif")
            ),
            None,
        )
    return None


def _resolve_archived_camera_role(
    *,
    snapshot_camera_id: str | None,
    fallback_primary_cam_id: str | None,
    existing_tl_paths: tuple[tuple[str, str], ...],
) -> tuple[str | None, bool, str | None, str | None]:
    """Resolve ``(effective_cam_id, is_primary, persisted_tl_path, filter_primary_cam_id)``
    for an archived run without letting later Options camera reordering clobber persisted
    archived timelapse ownership.
    """
    tl_map = dict(existing_tl_paths)
    archived_primary_cam_id = _resolve_archived_primary_camera_id(
        existing_tl_paths,
        fallback_primary_cam_id=fallback_primary_cam_id,
    )
    if snapshot_camera_id is not None and snapshot_camera_id in tl_map:
        persisted = tl_map[snapshot_camera_id]
        return (
            snapshot_camera_id,
            persisted.endswith("/timelapse.gif"),
            persisted,
            archived_primary_cam_id,
        )

    if snapshot_camera_id is None:
        eff_cam = archived_primary_cam_id
        persisted_primary = find_persisted_archived_timelapse(
            existing_tl_paths,
            effective_cam_id=eff_cam,
            is_primary=True,
        )
        return eff_cam, True, persisted_primary, archived_primary_cam_id

    has_other_primary_gif = any(
        key != snapshot_camera_id and path.endswith("/timelapse.gif")
        for key, path in existing_tl_paths
    )
    if has_other_primary_gif:
        if "primary" in tl_map and archived_primary_cam_id == snapshot_camera_id:
            return snapshot_camera_id, True, tl_map["primary"], archived_primary_cam_id
        return snapshot_camera_id, False, None, archived_primary_cam_id

    is_primary = archived_primary_cam_id is None or snapshot_camera_id == archived_primary_cam_id
    return snapshot_camera_id, is_primary, None, archived_primary_cam_id


def _remaining_timelapse_frames_for_camera(
    all_media: Sequence[ProjectedRunMedia],
    *,
    effective_cam_id: str | None,
    primary_cam_id: str | None,
) -> list[TimelapseFrameInput]:
    """Return eligible timelapse frame inputs for one camera (or unassigned legacy bucket)."""
    if effective_cam_id is None:
        return filter_timelapse_frames([rec for rec in all_media if rec.camera_id is None])
    return filter_timelapse_frames(
        all_media,
        camera_id=effective_cam_id,
        primary_camera_id=primary_cam_id,
    )


def _remaining_timelapse_paths_for_camera(
    all_media: Sequence[ProjectedRunMedia],
    *,
    effective_cam_id: str | None,
    primary_cam_id: str | None,
) -> list[str]:
    """Return eligible timelapse paths for one camera (or unassigned legacy primary bucket)."""
    return [
        frame.rel_path
        for frame in _remaining_timelapse_frames_for_camera(
            all_media,
            effective_cam_id=effective_cam_id,
            primary_cam_id=primary_cam_id,
        )
    ]


def resolve_camera_timelapse_target(
    *,
    gb_name: str,
    run_id: str,
    snapshot_camera_id: str | None,
    primary_cam_id: str | None,
    existing_tl_paths: tuple[tuple[str, str], ...] = (),
    is_archived: bool = False,
) -> tuple[str | None, bool, str, str | None]:
    """Return ``(effective_cam_id, is_primary, expected_tl_path, filter_primary_cam_id)``."""
    if is_archived:
        effective_cam_id, is_primary, existing, filter_primary = _resolve_archived_camera_role(
            snapshot_camera_id=snapshot_camera_id,
            fallback_primary_cam_id=primary_cam_id,
            existing_tl_paths=existing_tl_paths,
        )
    else:
        effective_cam_id = snapshot_camera_id or primary_cam_id
        is_primary = (
            snapshot_camera_id is None
            or primary_cam_id is None
            or snapshot_camera_id == primary_cam_id
        )
        existing = None
        filter_primary = primary_cam_id
    expected = existing or timelapse_rel_path_for_run(
        gb_name, run_id, camera_id=effective_cam_id, is_primary=is_primary
    )
    return effective_cam_id, is_primary, expected, filter_primary


def update_archived_timelapse_fields(
    arch: LastRunSummary,
    *,
    effective_cam_id: str | None,
    is_primary: bool,
    final_tl_path: str | None,
) -> LastRunSummary:
    """Update or clear one camera's entry in ``arch.timelapse_paths``."""
    tl_key = effective_cam_id or ("primary" if is_primary else None)
    if tl_key is None:
        return arch
    tl_map = dict(arch.timelapse_paths)
    if final_tl_path is not None:
        if is_primary and tl_key != "primary":
            tl_map.pop("primary", None)
        tl_map[tl_key] = final_tl_path
    else:
        tl_map.pop(tl_key, None)
        if is_primary:
            tl_map.pop("primary", None)
    return replace(arch, timelapse_paths=tuple(sorted(tl_map.items())))


def prune_archived_timelapses_below_threshold(
    arch: LastRunSummary,
    *,
    affected_camera_ids: Iterable[str | None],
    primary_cam_id: str | None,
    extra_journal: Sequence[RunJournalEntry] = (),
) -> LastRunSummary:
    """Clear archived timelapse pointers for cameras left with fewer than 2 eligible frames."""
    combined_journal = (
        sort_dedup_journal([*arch.journal, *extra_journal]) if extra_journal else arch.journal
    )
    all_media = unique_run_media(combined_journal, camera_only=True)
    updated = arch
    seen_targets: set[tuple[str | None, bool]] = set()
    for raw_cam_id in affected_camera_ids:
        eff_cam, is_primary, _existing_tl, filter_primary = _resolve_archived_camera_role(
            snapshot_camera_id=raw_cam_id,
            fallback_primary_cam_id=primary_cam_id,
            existing_tl_paths=arch.timelapse_paths,
        )
        key = (eff_cam, is_primary)
        if key in seen_targets:
            continue
        seen_targets.add(key)
        remaining = _remaining_timelapse_paths_for_camera(
            all_media,
            effective_cam_id=eff_cam,
            primary_cam_id=filter_primary,
        )
        if len(remaining) < 2:
            updated = update_archived_timelapse_fields(
                updated,
                effective_cam_id=eff_cam,
                is_primary=is_primary,
                final_tl_path=None,
            )
    return updated


async def _async_sync_one_camera_timelapse(
    coordinator: KrautControlCoordinator,
    *,
    target_is_active: bool,
    target_run_id: str,
    gb_name: str,
    effective_cam_id: str | None,
    is_primary: bool,
    remaining_paths: Sequence[TimelapseInput],
    existing_tl_path: str,
    preserve_existing_path: bool = False,
) -> str | None:
    if len(remaining_paths) < 2:
        await async_delete_snapshot_file(coordinator.hass, existing_tl_path)
        return None
    # Only rebuild an already-existing timelapse; never create a new one during deletion/edit.
    if not await async_snapshot_file_exists(coordinator.hass, existing_tl_path):
        return None
    output_tl_path = (
        existing_tl_path
        if (not target_is_active or preserve_existing_path)
        else timelapse_rel_path_for_run(
            gb_name,
            target_run_id,
            camera_id=effective_cam_id,
            is_primary=is_primary,
        )
    )
    final_tl_path = await async_generate_run_timelapse(
        coordinator.hass,
        growbox_name=gb_name,
        run_id=target_run_id,
        snapshot_rel_paths=remaining_paths,
        output_rel_path=output_tl_path,
    )
    # Remove stale timelapse when rebuild fails (<2 decodable frames) or active slug changed.
    if final_tl_path != existing_tl_path:
        await async_delete_snapshot_file(coordinator.hass, existing_tl_path)
    if not target_is_active:
        async with coordinator.tick_lock:
            refreshed_arch = coordinator.find_archived_run(target_run_id)
            if refreshed_arch is not None:
                updated_arch = update_archived_timelapse_fields(
                    refreshed_arch,
                    effective_cam_id=effective_cam_id,
                    is_primary=is_primary,
                    final_tl_path=final_tl_path,
                )
                if updated_arch != refreshed_arch:
                    coordinator.stored_state.update_archived_run(updated_arch)
                    try:
                        await coordinator.store.async_save(coordinator.stored_state)
                    except BaseException:
                        coordinator.stored_state.update_archived_run(refreshed_arch)
                        raise
    return final_tl_path


async def async_sync_affected_camera_timelapses(
    coordinator: KrautControlCoordinator,
    *,
    target_is_active: bool,
    target_run_id: str,
    affected_camera_ids: Iterable[str | None],
    remaining_journal: Sequence[RunJournalEntry],
    existing_archived_tl_paths: tuple[tuple[str, str], ...] = (),
) -> dict[str, str | None]:
    """Rebuild or remove existing per-camera timelapses affected by a journal edit/delete."""
    gb_name = coordinator.growbox_display_name()
    primary_cam_id = primary_camera_entity_id(coordinator.entry.options)
    repo = runs_of(coordinator.stored_state)
    latest_arch = repo.latest_archived if repo.current_already_archived else None
    is_shared_post_harvest = latest_arch is not None and normalize_run_selector(
        target_run_id
    ) == normalize_run_selector(latest_arch.run_id)
    if is_shared_post_harvest:
        assert latest_arch is not None
        effective_journal: Sequence[RunJournalEntry] = (
            merged_active_run_journal(
                coordinator.stored_state,
                active_journal=remaining_journal,
            )
            if target_is_active
            else sort_dedup_journal(
                [*remaining_journal, *coordinator.stored_state.current_run_journal]
            )
        )
        effective_archived_tl_paths = existing_archived_tl_paths or latest_arch.timelapse_paths
    else:
        effective_journal = remaining_journal
        effective_archived_tl_paths = existing_archived_tl_paths

    use_archived_role = (not target_is_active) or bool(effective_archived_tl_paths)
    all_media = unique_run_media(effective_journal, camera_only=True)
    results: dict[str, str | None] = {}
    seen: set[tuple[str | None, bool]] = set()
    for raw_cam_id in affected_camera_ids:
        eff_cam, is_primary, existing_tl, filter_primary = resolve_camera_timelapse_target(
            gb_name=gb_name,
            run_id=target_run_id,
            snapshot_camera_id=raw_cam_id,
            primary_cam_id=primary_cam_id,
            existing_tl_paths=effective_archived_tl_paths,
            is_archived=use_archived_role,
        )
        key = (eff_cam, is_primary)
        if key in seen:
            continue
        seen.add(key)
        remaining = _remaining_timelapse_frames_for_camera(
            all_media,
            effective_cam_id=eff_cam,
            primary_cam_id=filter_primary,
        )
        final_tl = await _async_sync_one_camera_timelapse(
            coordinator,
            target_is_active=target_is_active,
            target_run_id=target_run_id,
            gb_name=gb_name,
            effective_cam_id=eff_cam,
            is_primary=is_primary,
            remaining_paths=remaining,
            existing_tl_path=existing_tl,
            preserve_existing_path=bool(effective_archived_tl_paths),
        )
        results[eff_cam or "primary"] = final_tl
    return results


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


async def async_commit_journal_entry_with_cleanup(
    coordinator: KrautControlCoordinator,
    *,
    entry: RunJournalEntry,
    media_path: str,
    expected_run_id: str,
    primary_id: str | None,
    is_duplicate: Callable[[], bool] | None = None,
    on_commit: Callable[[], None] | None = None,
) -> bool:
    """Commit a newly captured snapshot entry under ``tick_lock`` or delete the orphan file."""
    evicted_paths: list[str] = []
    affected_cameras: list[str | None] = []
    remaining_journal: list[RunJournalEntry] = []
    existing_archived_tl_paths: tuple[tuple[str, str], ...] = ()
    committed = False
    try:
        async with coordinator.tick_lock:
            if coordinator.stored_state.current_run_id == expected_run_id and not (
                is_duplicate is not None and is_duplicate()
            ):
                prev_journal = list(coordinator.stored_state.current_run_journal)
                evicted = coordinator.stored_state.append_journal_entry(
                    entry, primary_camera_id=primary_id
                )
                if any(
                    item.entry_id == entry.entry_id
                    for item in coordinator.stored_state.current_run_journal
                ):
                    try:
                        await coordinator.store.async_save(coordinator.stored_state)
                    except BaseException:
                        coordinator.stored_state.current_run_journal = prev_journal
                        raise
                    committed = True
                    # Run on_commit only after durable persistence so failed saves keep cooldowns.
                    if on_commit is not None:
                        on_commit()
                    evicted_paths = unreferenced_state_evicted_paths(
                        evicted, coordinator.stored_state
                    )
                    repo = runs_of(coordinator.stored_state)
                    remaining_journal = merged_active_run_journal(coordinator.stored_state)
                    if repo.current_already_archived:
                        existing_archived_tl_paths = repo.require_latest_archived().timelapse_paths
                    affected_cameras = _evicted_camera_ids(evicted, remaining_journal)
                else:
                    # Entry itself was immediately evicted (e.g. backward clock jump past cap).
                    coordinator.stored_state.current_run_journal = prev_journal
    except BaseException:
        if not committed:
            await async_delete_snapshot_file(coordinator.hass, media_path)
        raise

    if not committed:
        await async_delete_snapshot_file(coordinator.hass, media_path)
        return False
    for evicted_path in evicted_paths:
        await async_delete_snapshot_file(coordinator.hass, evicted_path)
    if affected_cameras:
        await async_sync_affected_camera_timelapses(
            coordinator,
            target_is_active=True,
            target_run_id=expected_run_id,
            affected_camera_ids=affected_cameras,
            remaining_journal=remaining_journal,
            existing_archived_tl_paths=existing_archived_tl_paths,
        )
    return True


async def async_capture_snapshot(
    coordinator: KrautControlCoordinator,
    *,
    allow_dark: bool = False,
    slot_key: str = "manual",
    camera_entity_id: str | None = None,
    text: str | None = "",
    tags: Sequence[str] | str | None = None,
) -> RunJournalEntry | None:
    """Capture an on-demand JPEG snapshot and store it as a unified ``RunJournalEntry``."""
    target_cam, primary_id = resolve_target_camera(coordinator, camera_entity_id=camera_entity_id)
    if target_cam is None:
        return None

    now_utc = dt_util.utcnow()
    # Flowering dark-period guard is unconditional so camera IR/LEDs cannot disrupt dark hours.
    if (block_key := coordinator.camera_capture_block_key(allow_dark=allow_dark)) is not None:
        raise PermissionError(block_key)

    expected_run_id = coordinator.stored_state.current_run_id
    active_phase = coordinator.stored_state.active_phase.value
    run_day, phase_day = run_and_phase_days(coordinator.stored_state, now_utc)
    temp_c, rh_pct, vpd_kpa = live_climate_context(coordinator)
    media = await async_capture_run_snapshot(
        coordinator.hass,
        camera_entity_id=target_cam.entity_id,
        growbox_name=coordinator.growbox_display_name(),
        run_id=expected_run_id,
        run_day=run_day,
        now_utc=now_utc,
        slot_key=slot_key,
        camera_label=camera_display_label(coordinator.hass, target_cam),
        include_camera_slug_in_filename=not target_cam.is_primary,
    )
    if media is None:
        return None

    clean_text = text.strip()[:MAX_JOURNAL_TEXT_LENGTH].rstrip() if isinstance(text, str) else ""
    resolved_tags = normalize_journal_tags(tags) if tags is not None else (JOURNAL_TAG_SNAPSHOT,)
    entry = RunJournalEntry(
        entry_id=secrets.token_hex(6),
        timestamp_utc=now_utc,
        run_day=max(1, run_day),
        phase=active_phase,
        phase_day=max(1, phase_day),
        tags=resolved_tags,
        content=clean_text,
        media=(media,),
        canopy_temp_c=finite_optional_round(temp_c, 2),
        canopy_rh_pct=finite_optional_round(rh_pct, 1),
        leaf_vpd_kpa=finite_optional_round(vpd_kpa, 2),
    )

    # Camera I/O runs unlocked; discard the file if the active run rolled over mid-capture.
    committed = await async_commit_journal_entry_with_cleanup(
        coordinator,
        entry=entry,
        media_path=media.file_path,
        expected_run_id=expected_run_id,
        primary_id=primary_id,
    )
    if not committed:
        return None
    coordinator.async_notify_journal_updated()
    return entry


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
            ControllerStatus.EMERGENCY_FIRE_SHUTDOWN,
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
    cameras = resolve_configured_cameras(coordinator.entry.options)
    if not cameras:
        return None
    per_day = safe_int(
        coordinator.entry.options.get(CONF_CAMERA_SNAPSHOTS_PER_DAY),
        DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    )
    if per_day <= 0:
        return None
    if _scheduled_snapshot_blocked_by_state(coordinator, photo_win=photo_win, result=result):
        return None
    return cameras, per_day


def _captured_slot_keys_for_camera(
    journal: Sequence[RunJournalEntry],
    cam: ConfiguredCamera,
) -> tuple[str, ...]:
    return tuple(
        item.slot_key
        for item in iter_run_media(journal)
        if item.source == "camera"
        and item.slot_key is not None
        and (item.camera_id == cam.entity_id or (cam.is_primary and item.camera_id is None))
    )


def _is_slot_captured(
    coordinator: KrautControlCoordinator,
    cam: ConfiguredCamera,
    slot_key: str,
) -> bool:
    return slot_key in _captured_slot_keys_for_camera(
        coordinator.stored_state.current_run_journal, cam
    )


def _iter_due_scheduled_cameras(
    coordinator: KrautControlCoordinator,
    *,
    cameras: Sequence[ConfiguredCamera],
    per_day: int,
    local_dt: datetime,
    photo_win: PhotoperiodWindow,
    targets: EffectivePhaseTargets,
    cfg: ControllerConfig,
    result: TickResult,
    recheck_blocked: bool = False,
) -> Iterator[tuple[ConfiguredCamera, str]]:
    """Yield ``(camera, due_slot)`` for each camera with a due non-cooled-down scheduled slot."""
    after_yield = False
    for cam in cameras:
        # Re-check live dark-period, standby, P0, and leak guards after any awaited capture so
        # crossing sunset or a mid-capture leak/thermal fault aborts remaining cameras immediately.
        if recheck_blocked and after_yield:
            if _scheduled_snapshot_blocked_by_state(
                coordinator, photo_win=photo_win, result=result
            ):
                break
            after_yield = False
        cam_slot_keys = _captured_slot_keys_for_camera(
            coordinator.stored_state.current_run_journal, cam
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
            and (time.monotonic() - last_fail) < SNAPSHOT_FAILURE_COOLDOWN_SECONDS
        ):
            continue
        after_yield = True
        yield cam, due_slot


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
    del now_utc
    eligible = _scheduled_snapshot_cameras_and_cadence(
        coordinator, photo_win=photo_win, result=result
    )
    if eligible is None:
        return False
    cameras, per_day = eligible
    return any(
        _iter_due_scheduled_cameras(
            coordinator,
            cameras=cameras,
            per_day=per_day,
            local_dt=local_dt,
            photo_win=photo_win,
            targets=targets,
            cfg=cfg,
            result=result,
        )
    )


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
    canopy_temp_c = finite_optional_round(growbox_env.temperature_c, 2)
    canopy_rh_pct = finite_optional_round(growbox_env.relative_humidity_pct, 1)
    leaf_vpd_kpa = finite_optional_round(vpd_kpa, 2)
    captured_any = False

    try:
        for cam, due_slot in _iter_due_scheduled_cameras(
            coordinator,
            cameras=cameras,
            per_day=per_day,
            local_dt=local_dt,
            photo_win=photo_win,
            targets=targets,
            cfg=cfg,
            result=result,
            recheck_blocked=True,
        ):
            expected_run_id = coordinator.stored_state.current_run_id
            active_phase = coordinator.stored_state.active_phase.value
            run_day, phase_day = run_and_phase_days(coordinator.stored_state, now_utc)
            media = await async_capture_run_snapshot(
                coordinator.hass,
                camera_entity_id=cam.entity_id,
                growbox_name=gb_name,
                run_id=expected_run_id,
                run_day=run_day,
                now_utc=now_utc,
                slot_key=due_slot,
                camera_label=camera_display_label(coordinator.hass, cam),
                include_camera_slug_in_filename=not cam.is_primary,
            )
            if media is None:
                coordinator.set_snapshot_failure_for_camera(cam.entity_id, time.monotonic())
                continue

            entry = RunJournalEntry(
                entry_id=secrets.token_hex(6),
                timestamp_utc=now_utc,
                run_day=max(1, run_day),
                phase=active_phase,
                phase_day=max(1, phase_day),
                tags=(JOURNAL_TAG_SNAPSHOT,),
                content="",
                media=(media,),
                canopy_temp_c=canopy_temp_c,
                canopy_rh_pct=canopy_rh_pct,
                leaf_vpd_kpa=leaf_vpd_kpa,
            )

            # Camera HTTP/JPEG I/O ran unlocked; briefly acquire tick_lock only to commit or discard.
            committed = await async_commit_journal_entry_with_cleanup(
                coordinator,
                entry=entry,
                media_path=media.file_path,
                expected_run_id=expected_run_id,
                primary_id=primary_id,
                is_duplicate=partial(_is_slot_captured, coordinator, cam, due_slot),
                on_commit=partial(coordinator.set_snapshot_failure_for_camera, cam.entity_id, None),
            )
            if committed:
                captured_any = True
    finally:
        if captured_any:
            coordinator.async_notify_journal_updated()
    return captured_any
