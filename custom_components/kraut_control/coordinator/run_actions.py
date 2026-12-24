"""Run lifecycle, phase, schedule, and tending action handlers for KrautControlCoordinator."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace
from datetime import time, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..cameras import primary_camera_entity_id
from ..coercion import safe_enum
from ..const import (
    CONF_BASE_PHASE,
    CONF_GENETICS_TYPE,
    CONF_RECIPE_NAME,
    DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    DOMAIN,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
)
from ..engine import (
    PLAN_PHASES,
    ClimateLoopState,
    GrowthPhase,
    ManualTargetMode,
    OperatingMode,
    apply_action_hint_snooze,
    create_lights_on_shift,
    resolve_phase_plan_days,
)
from ..engine.psychrometrics import air_vpd_kpa
from ..frontend import async_notify_frontend_update, async_sync_sidebar_dashboard
from ..identifiers import entry_display_name
from ..persistence import LastRunSummary, RunJournalEntry, RunMetadata, compute_yield_grams_per_kwh
from ..runs.lifecycle import (
    UNSET,
    apply_finish_run,
    apply_phase_change,
    apply_reconfigured_state,
    apply_set_phase_day,
    apply_start_new_run,
    apply_update_run_metadata,
    async_maybe_auto_export,
)
from ..runs.repository import runs_of
from ..runs.snapshots import async_delete_snapshot_file, unreferenced_state_evicted_paths
from ..settings_catalog import TUNING_BOUNDS
from .config import (
    async_sync_room_exclusions_to_siblings,
    sanitize_duration_minutes,
    update_entry_in_place,
)
from .read_models import entry_genetics

if TYPE_CHECKING:
    from . import KrautControlCoordinator

CUSTOM_PHASE_PREFIX = "recipe:"


def _reset_climate_loop_for_target_switch(coord: KrautControlCoordinator) -> None:
    """Reset PI integral and appliance latches when switching target sources/axes."""
    prev_loop = coord.stored_state.counters.climate_loop
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            room_to_tent_gain=prev_loop.room_to_tent_gain,
            lung_cool_no_benefit=prev_loop.lung_cool_no_benefit,
        ),
    )


def seed_missing_manual_targets(coord: KrautControlCoordinator) -> None:
    """Seed unset manual target options once from the active phase's effective midpoints."""
    opts = coord.entry.options
    needed = (
        OPT_MANUAL_TARGET_TEMP_C,
        OPT_MANUAL_TARGET_RH_PCT,
        OPT_MANUAL_TARGET_VPD_KPA,
    )
    if all(key in opts for key in needed):
        return
    base_targets = coord.build_effective_targets(ignore_manual=True)
    seeded = dict(opts)
    b_t = TUNING_BOUNDS[OPT_MANUAL_TARGET_TEMP_C]
    snapped_t = min(
        b_t.maximum,
        max(b_t.minimum, round(round(base_targets.day_temp_c.midpoint * 2.0) / 2.0, 1)),
    )
    if OPT_MANUAL_TARGET_TEMP_C not in seeded:
        seeded[OPT_MANUAL_TARGET_TEMP_C] = snapped_t
    b_rh = TUNING_BOUNDS[OPT_MANUAL_TARGET_RH_PCT]
    snapped_rh = min(
        b_rh.maximum, max(b_rh.minimum, float(round(base_targets.target_rh_pct.midpoint)))
    )
    if OPT_MANUAL_TARGET_RH_PCT not in seeded:
        seeded[OPT_MANUAL_TARGET_RH_PCT] = snapped_rh
    if OPT_MANUAL_TARGET_VPD_KPA not in seeded:
        b_vpd = TUNING_BOUNDS[OPT_MANUAL_TARGET_VPD_KPA]
        if base_targets.target_leaf_vpd_kpa is not None:
            raw_vpd = base_targets.target_leaf_vpd_kpa.midpoint
        else:
            # Post-harvest phases (Drying/Curing) have no VPD band: derive equivalent dark air VPD
            # and default unset target axes to temp_rh so Curing is not dried to 1.1 kPa (~50% RH).
            raw_vpd = air_vpd_kpa(snapped_t, snapped_rh)
            if OPT_MANUAL_TARGET_MODE not in seeded:
                seeded[OPT_MANUAL_TARGET_MODE] = ManualTargetMode.TEMP_RH.value
        snapped_vpd = round(round(raw_vpd * 20.0) / 20.0, 2)
        seeded[OPT_MANUAL_TARGET_VPD_KPA] = min(b_vpd.maximum, max(b_vpd.minimum, snapped_vpd))
    if seeded != opts:
        update_entry_in_place(coord.hass, coord.entry, options=seeded, coordinator=coord)


async def async_set_operating_mode(coord: KrautControlCoordinator, mode: OperatingMode) -> None:
    """Switch between ``Autopilot``, ``Manual``, ``Advisor``, and ``Standby`` immediately."""
    async with coord.tick_lock:
        prev_mode = coord.stored_state.operating_mode
        if mode is OperatingMode.MANUAL and prev_mode is not OperatingMode.MANUAL:
            seed_missing_manual_targets(coord)
        coord.stored_state.operating_mode = mode
        if prev_mode is not mode and (
            prev_mode is OperatingMode.MANUAL or mode is OperatingMode.MANUAL
        ):
            _reset_climate_loop_for_target_switch(coord)
        await coord.store.async_save(coord.stored_state)
    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    await async_sync_sidebar_dashboard(coord.hass)


async def async_select_phase_option(coord: KrautControlCoordinator, option: str) -> None:
    """Activate a built-in ``GrowthPhase`` or custom recipe."""
    now = dt_util.utcnow()
    recipe_id: str | None = None
    recipe_name: str | None = None
    if option.startswith(CUSTOM_PHASE_PREFIX):
        sub_id = option.removeprefix(CUSTOM_PHASE_PREFIX)
        sub = coord.custom_recipe_subentries.get(sub_id)
        if sub is None:
            msg = f"Unknown custom phase recipe '{option}'"
            raise ValueError(msg)
        recipe_id = sub_id
        recipe_name = str(sub.data.get(CONF_RECIPE_NAME, sub.title))
        next_phase = safe_enum(
            GrowthPhase,
            sub.data.get(CONF_BASE_PHASE),
            GrowthPhase.EARLY_FLOWER,
        )
    else:
        next_phase = GrowthPhase(option)

    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
    primary_cam = primary_camera_entity_id(coord.entry.options)
    async with coord.tick_lock:
        if (
            option == coord.active_phase_option()
            and coord.stored_state.custom_recipe_subentry_id == recipe_id
        ):
            return
        prev_recipe_id = coord.stored_state.custom_recipe_subentry_id
        prev_phase = apply_phase_change(
            coord.stored_state,
            now=now,
            next_phase=next_phase,
            custom_recipe_subentry_id=recipe_id,
            custom_recipe_name=recipe_name,
            primary_camera_id=primary_cam,
            evicted_journal_entries=evicted_entries,
        )
        if prev_phase is not next_phase or prev_recipe_id != recipe_id:
            coord.emit_lifecycle_activity(
                kind="phase_change",
                reason_key="phase_change",
                from_state=prev_phase.value,
                to_state=next_phase.value,
            )
        await coord.store.async_save(coord.stored_state)
        evicted_paths = unreferenced_state_evicted_paths(evicted_entries, coord.stored_state)
    for rel_path in evicted_paths:
        await async_delete_snapshot_file(coord.hass, rel_path)
    coord.async_notify_journal_updated()
    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    await async_sync_sidebar_dashboard(coord.hass)


async def async_start_maintenance_pause(
    coord: KrautControlCoordinator,
    *,
    minutes: float = DEFAULT_MAINTENANCE_PAUSE_MINUTES,
) -> None:
    """Engage a timed tending pause and gentle inspection dim."""
    growbox_name = coord.growbox_display_name()
    duration = sanitize_duration_minutes(minutes)
    # Validate mode and live P0 lockouts inside tick_lock so concurrent ticks cannot race.
    async with coord.tick_lock:
        if not coord.stored_state.operating_mode.is_active_control:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="maintenance_pause_requires_autopilot",
                translation_placeholders={"growbox": growbox_name},
            )
        if (p0_reason := coord.active_p0_emergency_reason()) is not None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="emergency_lockout_action_blocked",
                translation_placeholders={"growbox": growbox_name, "reason": p0_reason},
            )
        coord.stored_state.maintenance_pause_until = dt_util.utcnow() + timedelta(minutes=duration)
        coord.emit_lifecycle_activity(
            kind="maintenance",
            reason_key="paused_tending",
            detail=str(round(duration)),
        )
        await coord.store.async_save(coord.stored_state)
    await coord.async_refresh()


async def async_resume_autopilot(coord: KrautControlCoordinator) -> None:
    """Clear Maintenance Pause, Inspection Light, Manual Holds, and Actuator Exclusions."""
    async with coord.tick_lock:
        coord.stored_state.maintenance_pause_until = None
        coord.stored_state.inspection_light_until = None
        coord.stored_state.manual_holds.clear()
        coord.stored_state.excluded_actuators.clear()
        coord.activity.reset()
        coord.override_tracker.clear_hold()
        coord.override_tracker.clear_exclusion()
        coord.domain_arbiter.clear_room_holds(coord.room_key)
        coord.emit_lifecycle_activity(
            kind="resume_autopilot",
            reason_key="optimal",
        )
        await coord.store.async_save(coord.stored_state)
    siblings_to_refresh = await async_sync_room_exclusions_to_siblings(
        coord,
        cleared_all_room=True,
    )
    await coord.async_refresh()
    for sibling_coord in siblings_to_refresh:
        await sibling_coord.async_refresh()


async def async_snooze_action_hint(
    coord: KrautControlCoordinator,
    code: str,
    *,
    snooze_minutes: int = DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    dismiss: bool = False,
) -> None:
    """Snooze or dismiss an active live action hint and persist immediately."""
    now_utc = dt_util.utcnow()
    async with coord.tick_lock:
        coord.stored_state.counters = apply_action_hint_snooze(
            coord.stored_state.counters,
            code=code,
            now_utc=now_utc,
            snooze_minutes=snooze_minutes,
            dismiss=dismiss,
        )
        coord.activity.logged_action_hint_codes.discard(code)
        await coord.store.async_save(coord.stored_state)
    await coord.async_refresh()


async def async_trigger_inspection_light(
    coord: KrautControlCoordinator,
    *,
    minutes: float = 10.0,
) -> None:
    """Temporarily turn on gentle inspection lighting (e.g. for checking drying buds).

    Refused in read-only Advisor mode and during a guarded photoperiod flowering dark period.
    """
    growbox_name = entry_display_name(coord.entry)
    duration = sanitize_duration_minutes(minutes)
    # Validate mode, P0 lockouts, and dark-period guard inside tick_lock to eliminate TOCTOU.
    async with coord.tick_lock:
        if coord.stored_state.operating_mode is OperatingMode.ADVISOR:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="advisor_mode_inspection_blocked",
                translation_placeholders={"growbox": growbox_name},
            )
        if (p0_reason := coord.active_p0_emergency_reason()) is not None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="emergency_lockout_action_blocked",
                translation_placeholders={"growbox": growbox_name, "reason": p0_reason},
            )
        targets = coord.build_effective_targets()
        if targets.dark_period_light_leak_guard and not coord.is_currently_lights_on():
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="dark_period_inspection_blocked",
                translation_placeholders={"growbox": growbox_name},
            )
        coord.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(minutes=duration)
        await coord.store.async_save(coord.stored_state)
    await coord.async_refresh()


async def async_shift_lights_on_time(
    coord: KrautControlCoordinator,
    *,
    target_time: time | None = None,
    max_minutes_per_day: int = DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    cancel: bool = False,
) -> dict[str, Any]:
    """Start, update, or cancel a gradual daily shift of ``lights_on_time``."""
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    async with coord.tick_lock:
        prev_shift = coord.stored_state.counters.lights_on_shift
        cfg = coord.build_controller_config()
        effective_current = (
            prev_shift.current_time if prev_shift is not None else cfg.lights_on_time
        )
        if cancel:
            # Persist whatever effective time was reached so cancelling never jumps backwards.
            if prev_shift is not None:
                coord._sync_active_entry_lights_on_time(prev_shift.current_time)
            coord.stored_state.counters = replace(
                coord.stored_state.counters,
                lights_on_shift=None,
            )
            if prev_shift is not None:
                coord.emit_lifecycle_activity(
                    kind="lights_on_shift_cancelled",
                    reason_key="lights_on_shift_cancelled",
                    from_state=prev_shift.target_time.strftime("%H:%M"),
                    to_state=prev_shift.current_time.strftime("%H:%M"),
                )
            await coord.store.async_save(coord.stored_state)
            result_payload: dict[str, Any] = {
                "active": False,
                "cancelled": prev_shift is not None,
                "current_time": effective_current.strftime("%H:%M"),
            }
        else:
            if target_time is None:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="shift_target_time_required",
                )
            targets = coord.build_effective_targets()
            step_cap = max(
                MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
                min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, int(max_minutes_per_day)),
            )
            new_shift = create_lights_on_shift(
                current_time=effective_current,
                target_time=target_time,
                max_minutes_per_day=step_cap,
                hours_on=targets.hours_on,
                lock_light_off=targets.lock_light_off,
                now_utc=now_utc,
                local_dt=local_dt,
                pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
            )
            if new_shift is None:
                coord._sync_active_entry_lights_on_time(time(target_time.hour, target_time.minute))
                coord.stored_state.counters = replace(
                    coord.stored_state.counters,
                    lights_on_shift=None,
                )
                await coord.store.async_save(coord.stored_state)
                result_payload = {
                    "active": False,
                    "current_time": f"{target_time.hour:02d}:{target_time.minute:02d}",
                    "target_time": f"{target_time.hour:02d}:{target_time.minute:02d}",
                }
            else:
                coord.stored_state.counters = replace(
                    coord.stored_state.counters,
                    lights_on_shift=new_shift,
                )
                coord.emit_lifecycle_activity(
                    kind="lights_on_shift_started",
                    reason_key="lights_on_shift_started",
                    from_state=new_shift.current_time.strftime("%H:%M"),
                    to_state=new_shift.target_time.strftime("%H:%M"),
                    detail=f"{new_shift.max_minutes_per_day} min/d",
                )
                await coord.store.async_save(coord.stored_state)
                result_payload = {
                    "active": True,
                    "start_time": new_shift.start_time.strftime("%H:%M"),
                    "current_time": new_shift.current_time.strftime("%H:%M"),
                    "target_time": new_shift.target_time.strftime("%H:%M"),
                    "max_minutes_per_day": new_shift.max_minutes_per_day,
                    "direction": "later" if new_shift.step_direction >= 0 else "earlier",
                    "completed_steps": new_shift.completed_steps,
                    "total_steps": new_shift.total_steps,
                    "next_step_at_utc": (
                        new_shift.next_step_at_utc.isoformat()
                        if new_shift.next_step_at_utc is not None
                        else None
                    ),
                }
    await coord.async_refresh()
    return result_payload


async def async_set_phase_plan(
    coord: KrautControlCoordinator,
    *,
    phase_days: Mapping[str, int] | None = None,
    reset_to_defaults: bool = False,
) -> dict[str, int]:
    """Update or reset per-phase planned durations (days) for the active run."""
    genetics = entry_genetics(
        coord.stored_state.current_run_metadata.genetics_type
        or coord.entry.data.get(CONF_GENETICS_TYPE)
    )
    defaults = resolve_phase_plan_days(genetics)
    async with coord.tick_lock:
        if reset_to_defaults:
            coord.stored_state.current_run_phase_plan = {}
        elif phase_days:
            valid_keys = {phase.value for phase in PLAN_PHASES}
            updated = dict(coord.stored_state.current_run_phase_plan)
            for key, raw_days in phase_days.items():
                if key not in valid_keys:
                    continue
                days = max(1, min(365, int(raw_days)))
                # Store only deviations from genetics defaults so genetics changes inherit cleanly.
                if days == defaults[GrowthPhase(key)]:
                    updated.pop(key, None)
                else:
                    updated[key] = days
            coord.stored_state.current_run_phase_plan = updated
        await coord.store.async_save(coord.stored_state)
        effective = resolve_phase_plan_days(genetics, coord.stored_state.current_run_phase_plan)
    await coord.async_refresh()
    return {phase.value: effective[phase] for phase in PLAN_PHASES}


async def async_start_new_run(
    coord: KrautControlCoordinator,
    *,
    initial_phase: GrowthPhase = GrowthPhase.SEEDLING,
    run_name: str | None = None,
    phase_day: int = 1,
    operating_mode: OperatingMode | None = None,
    genetics_type: str | None = None,
    cultivar: str | None = None,
    breeder: str | None = None,
    plant_count: int | None = None,
    substrate_note: str | None = None,
    keep_phase_plan: bool = False,
) -> None:
    """Archive any active run (without clobbering post-harvest archives) and start a fresh run."""
    now = dt_util.utcnow()
    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
    primary_cam = primary_camera_entity_id(coord.entry.options)
    async with coord.tick_lock:
        # Capture pre-reset counters/phase before apply_start_new_run clears them for export.
        prev_counters = coord.stored_state.counters
        prev_phase = coord.stored_state.active_phase
        archived_summary = apply_start_new_run(
            coord.hass,
            coord.entry,
            coord.stored_state,
            now=now,
            initial_phase=initial_phase,
            run_name=run_name,
            phase_day=phase_day,
            operating_mode=operating_mode,
            genetics_type=genetics_type,
            cultivar=cultivar,
            breeder=breeder,
            plant_count=plant_count,
            substrate_note=substrate_note,
            keep_phase_plan=keep_phase_plan,
            primary_camera_id=primary_cam,
            evicted_journal_entries=evicted_entries,
        )
        if coord.stored_state.operating_mode is OperatingMode.MANUAL:
            seed_missing_manual_targets(coord)
        if coord.stored_state.current_run_metadata.genetics_type:
            coord._sync_active_entry_genetics(coord.stored_state.current_run_metadata.genetics_type)
        if archived_summary is not None:
            await async_maybe_auto_export(
                coord.hass,
                coord.entry,
                coord.stored_state,
                archived_summary,
                save_export=None,
                now=now,
                advisor_counters_override=prev_counters,
                advisor_phase_override=prev_phase,
            )
        coord.emit_lifecycle_activity(
            kind="run_started",
            reason_key="run_started",
            to_state=initial_phase.value,
        )
        await coord.store.async_save(coord.stored_state)
        evicted_paths = unreferenced_state_evicted_paths(evicted_entries, coord.stored_state)
    for rel_path in evicted_paths:
        await async_delete_snapshot_file(coord.hass, rel_path)
    coord.async_notify_journal_updated()
    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    await async_sync_sidebar_dashboard(coord.hass)


async def async_set_phase_day(coord: KrautControlCoordinator, phase_day: int) -> None:
    """Adjust the current phase day (1..365) for mid-grow onboarding or corrections."""
    async with coord.tick_lock:
        apply_set_phase_day(coord.stored_state, now=dt_util.utcnow(), phase_day=phase_day)
        await coord.store.async_save(coord.stored_state)
    await coord.async_refresh()


async def async_reset_carbon_filter_wear(coord: KrautControlCoordinator) -> float:
    """Reset weighted activated-carbon filter wear hours to 0 after filter replacement."""
    async with coord.tick_lock:
        previous_hours = round(max(0.0, coord.stored_state.counters.carbon_filter_wear_hours), 1)
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            carbon_filter_wear_hours=0.0,
        )
        hours_label = (
            f"{round(previous_hours):d}" if previous_hours >= 10.0 else f"{previous_hours:.1f}"
        )
        coord.emit_lifecycle_activity(
            kind="carbon_filter_replaced",
            reason_key="carbon_filter_replaced",
            detail=hours_label,
        )
        await coord.store.async_save(coord.stored_state)
    await coord.async_refresh()
    return previous_hours


async def async_sync_reconfigured_state(
    coord: KrautControlCoordinator,
    *,
    new_mode: OperatingMode,
    new_phase: GrowthPhase,
    phase_day: int,
    baseline: tuple[str, str, int] | None,
    cancel_lights_on_shift: bool = False,
) -> bool:
    """Apply reconfigured mode/phase/phase_day under ``tick_lock`` and persist."""
    now = dt_util.utcnow()
    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
    primary_cam = primary_camera_entity_id(coord.entry.options)
    async with coord.tick_lock:
        prev_mode = coord.stored_state.operating_mode
        changed = apply_reconfigured_state(
            coord.stored_state,
            now=now,
            new_mode=new_mode,
            new_phase=new_phase,
            phase_day=phase_day,
            baseline=baseline,
            cancel_lights_on_shift=cancel_lights_on_shift,
            primary_camera_id=primary_cam,
            evicted_journal_entries=evicted_entries,
        )
        if changed:
            if coord.stored_state.operating_mode is OperatingMode.MANUAL:
                seed_missing_manual_targets(coord)
            if prev_mode is not coord.stored_state.operating_mode and (
                prev_mode is OperatingMode.MANUAL
                or coord.stored_state.operating_mode is OperatingMode.MANUAL
            ):
                _reset_climate_loop_for_target_switch(coord)
            await coord.store.async_save(coord.stored_state)
            evicted_paths = unreferenced_state_evicted_paths(evicted_entries, coord.stored_state)
    for rel_path in evicted_paths:
        await async_delete_snapshot_file(coord.hass, rel_path)
    return changed


async def async_finish_run(
    coord: KrautControlCoordinator,
    *,
    next_phase: GrowthPhase = GrowthPhase.DRYING,
    notes: str | None = None,
    save_export: bool | None = None,
    dry_yield_grams: float | None = None,
) -> LastRunSummary | None:
    """Finish the active cultivation run, archive telemetry, and enter Drying or Curing."""
    now = dt_util.utcnow()
    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
    primary_cam = primary_camera_entity_id(coord.entry.options)
    async with coord.tick_lock:
        # Capture pre-reset counters/phase before apply_finish_run switches to post-harvest.
        prev_counters = coord.stored_state.counters
        prev_phase = coord.stored_state.active_phase
        summary = apply_finish_run(
            coord.hass,
            coord.entry,
            coord.stored_state,
            now=now,
            next_phase=next_phase,
            notes=notes,
            dry_yield_grams=dry_yield_grams,
            primary_camera_id=primary_cam,
            evicted_journal_entries=evicted_entries,
        )
        if summary is not None:
            await async_maybe_auto_export(
                coord.hass,
                coord.entry,
                coord.stored_state,
                summary,
                save_export=save_export,
                now=now,
                advisor_counters_override=prev_counters,
                advisor_phase_override=prev_phase,
            )
        coord.emit_lifecycle_activity(
            kind="run_finished",
            reason_key="run_finished",
            to_state=next_phase.value,
        )
        await coord.store.async_save(coord.stored_state)
        evicted_paths = unreferenced_state_evicted_paths(evicted_entries, coord.stored_state)
    for rel_path in evicted_paths:
        await async_delete_snapshot_file(coord.hass, rel_path)
    coord.async_notify_journal_updated()
    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    await async_sync_sidebar_dashboard(coord.hass)
    return runs_of(coord.stored_state).latest_archived


async def async_update_run_metadata(
    coord: KrautControlCoordinator,
    *,
    run_id: str | None = None,
    run_name: Any = UNSET,
    cultivar: Any = UNSET,
    breeder: Any = UNSET,
    genetics_type: Any = UNSET,
    plant_count: Any = UNSET,
    substrate_note: Any = UNSET,
    dry_yield_grams: Any = UNSET,
    expected_harvest_day: Any = UNSET,
    harvest_slot_preference: Any = UNSET,
    harvest_ready_marked: Any = UNSET,
) -> tuple[str, RunMetadata, float | None]:
    """Update cultivar, genetics, harvest target, or dry yield metadata on a run."""
    harvest_control_changed = (
        harvest_slot_preference is not UNSET or harvest_ready_marked is not UNSET
    )
    async with coord.tick_lock:
        try:
            is_active, target_run_id, updated_meta, new_entry_genetics = apply_update_run_metadata(
                coord.entry,
                coord.stored_state,
                run_id=run_id,
                run_name=run_name,
                cultivar=cultivar,
                breeder=breeder,
                genetics_type=genetics_type,
                plant_count=plant_count,
                substrate_note=substrate_note,
                dry_yield_grams=dry_yield_grams,
                expected_harvest_day=expected_harvest_day,
                harvest_slot_preference=harvest_slot_preference,
                harvest_ready_marked=harvest_ready_marked,
            )
        except KeyError as err:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="run_not_found",
                translation_placeholders={"run_id": str(run_id or "")},
            ) from err
        if is_active and new_entry_genetics is not None:
            coord._sync_active_entry_genetics(new_entry_genetics)
        await coord.store.async_save(coord.stored_state)

    # Genetics changes alter photoperiod rules and harvest-ready edits may latch the slot.
    if is_active and (new_entry_genetics is not None or harvest_control_changed):
        await coord.async_refresh()
    else:
        coord.async_update_listeners()
    coord.async_notify_journal_updated()
    if is_active and new_entry_genetics is not None:
        async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
        await async_sync_sidebar_dashboard(coord.hass)

    matched_archived = coord.find_archived_run(target_run_id)
    if is_active and matched_archived is None:
        total_kwh = coord.stored_state.counters.energy.energy_kwh_current_run
    else:
        total_kwh = matched_archived.total_energy_kwh if matched_archived is not None else 0.0
    g_per_kwh = compute_yield_grams_per_kwh(updated_meta.dry_yield_grams, total_kwh)
    return target_run_id, updated_meta, g_per_kwh
