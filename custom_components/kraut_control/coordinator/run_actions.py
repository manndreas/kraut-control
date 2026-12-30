"""Run lifecycle, phase, schedule, and tending action handlers for KrautControlCoordinator."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, fields, replace
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Literal, Required, TypedDict

from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.util import dt as dt_util

from ..cameras import primary_camera_entity_id
from ..coercion import (
    clamp_finite_float,
    dt_to_iso,
    ensure_utc,
    is_finite_number,
    is_strict_int,
    safe_enum,
)
from ..const import (
    CONF_BASE_PHASE,
    CONF_GENETICS_TYPE,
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
    LightsOnShiftState,
    ManualTargetMode,
    OperatingMode,
    apply_action_hint_snooze,
    create_lights_on_shift,
    resolve_phase_plan_days,
)
from ..engine.psychrometrics import air_vpd_kpa
from ..frontend import async_notify_frontend_update, async_sync_sidebar_dashboard
from ..identifiers import custom_recipe_label
from ..persistence import (
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    compute_yield_grams_per_kwh,
)
from ..runs.lifecycle import (
    UNSET,
    apply_finish_run,
    apply_phase_change,
    apply_reconfigured_state,
    apply_reset_setup_recommendations,
    apply_set_phase_day,
    apply_start_new_run,
    apply_update_run_metadata,
    async_maybe_auto_export,
)
from ..runs.repository import runs_of
from ..runs.snapshots import async_delete_snapshot_file, unreferenced_state_evicted_paths
from ..settings_catalog import TUNING_BOUNDS
from .config import (
    sanitize_duration_minutes,
    update_entry_in_place,
)
from .exclusions import async_sync_room_exclusions_to_siblings
from .read_models import entry_genetics

if TYPE_CHECKING:
    from . import KrautControlCoordinator

__all__ = (
    "CUSTOM_PHASE_PREFIX",
    "LightsOnShiftResult",
    "async_finish_run",
    "async_reset_carbon_filter_wear",
    "async_reset_setup_recommendations",
    "async_resume_autopilot",
    "async_select_phase_option",
    "async_set_operating_mode",
    "async_set_phase_day",
    "async_set_phase_plan",
    "async_shift_lights_on_time",
    "async_snooze_action_hint",
    "async_start_maintenance_pause",
    "async_start_new_run",
    "async_sync_reconfigured_state",
    "async_trigger_inspection_light",
    "async_update_run_metadata",
    "seed_missing_manual_targets",
)

_LOGGER: Final = logging.getLogger(__name__)
CUSTOM_PHASE_PREFIX: Final = "recipe:"
_MAX_UTC_TIMESTAMP: Final = datetime.max.replace(tzinfo=UTC)
_MIN_PHASE_DAY: Final = 1
_MAX_PHASE_DAY: Final = 365
_PLAN_PHASE_BY_VALUE: Final[Mapping[str, GrowthPhase]] = MappingProxyType(
    {phase.value: phase for phase in PLAN_PHASES}
)


class LightsOnShiftResult(TypedDict, total=False):
    """Structured response payload returned by ``async_shift_lights_on_time``."""

    active: Required[bool]
    current_time: Required[str]
    cancelled: bool
    start_time: str
    target_time: str
    max_minutes_per_day: int
    direction: Literal["later", "earlier"]
    completed_steps: int
    total_steps: int
    next_step_at_utc: str | None


@dataclass(slots=True)
class _StateTransaction:
    """Control handle allowing ``_async_state_transaction`` callers to skip no-op saves."""

    should_save: bool = True


def _safe_add_minutes(base: datetime, minutes: float) -> datetime:
    """Add ``minutes`` to UTC-normalized ``base``, clamping at ``datetime.max``."""
    base_utc = ensure_utc(base)
    delta = timedelta(minutes=minutes)
    if delta > _MAX_UTC_TIMESTAMP - base_utc:
        return _MAX_UTC_TIMESTAMP
    return base_utc + delta


def _parse_clamped_int(raw: object, *, minimum: int, maximum: int) -> int | None:
    """Coerce a finite non-bool numeric value to ``[minimum, maximum]``, else ``None``."""
    if is_strict_int(raw):
        return max(minimum, min(maximum, raw))
    if is_finite_number(raw):
        return max(minimum, min(maximum, int(raw)))
    return None


def _sanitize_clamped_int(
    raw: object,
    *,
    minimum: int,
    maximum: int,
    default: int,
) -> int:
    """Coerce a finite non-bool numeric value to ``[minimum, maximum]``, else ``default``."""
    parsed = _parse_clamped_int(raw, minimum=minimum, maximum=maximum)
    return parsed if parsed is not None else default


def _snap_to_bound(raw: float, key: str, *, step_inv: float, decimals: int) -> float:
    """Round ``raw`` to ``1 / step_inv`` increments and clamp into ``TUNING_BOUNDS[key]``."""
    bound = TUNING_BOUNDS[key]
    snapped = round(round(raw * step_inv) / step_inv, decimals)
    return min(bound.maximum, max(bound.minimum, float(snapped))) + 0.0


def _snapshot_stored_state(state: StoredGrowboxState) -> dict[str, object]:
    """Capture a shallow-cloned field snapshot of ``state`` for in-place rollback."""
    snapshot: dict[str, object] = {}
    for field_info in fields(state):
        value: object = getattr(state, field_info.name)
        if isinstance(value, dict):
            snapshot[field_info.name] = dict(value)
        elif isinstance(value, list):
            snapshot[field_info.name] = list(value)
        else:
            snapshot[field_info.name] = value
    return snapshot


def _restore_stored_state(state: StoredGrowboxState, snapshot: Mapping[str, object]) -> None:
    """Restore ``state`` fields in place from ``snapshot`` without breaking references."""
    for name, value in snapshot.items():
        if isinstance(value, dict):
            target_dict: dict[object, object] = getattr(state, name)
            target_dict.clear()
            target_dict.update(value)
        elif isinstance(value, list):
            target_list: list[object] = getattr(state, name)
            target_list[:] = value
        else:
            setattr(state, name, value)


@asynccontextmanager
async def _async_state_transaction(
    coord: KrautControlCoordinator,
) -> AsyncIterator[_StateTransaction]:
    """Persist ``coord.stored_state`` atomically or roll back in place on any error."""
    snapshot = _snapshot_stored_state(coord.stored_state)
    tx = _StateTransaction()
    try:
        yield tx
        if tx.should_save:
            await coord.store.async_save(coord.stored_state)
    except BaseException:
        _restore_stored_state(coord.stored_state, snapshot)
        raise


async def _async_delete_evicted_snapshots(
    coord: KrautControlCoordinator,
    evicted_paths: Sequence[str],
) -> None:
    """Delete evicted snapshot files with per-file error isolation."""
    for rel_path in evicted_paths:
        try:
            await async_delete_snapshot_file(coord.hass, rel_path)
        except (OSError, HomeAssistantError) as err:
            # Isolate per-file failures so remaining evicted snapshots still clean up cleanly.
            _LOGGER.warning("Failed to delete evicted snapshot %s: %s", rel_path, err)


async def _async_finalize_run_mutation(
    coord: KrautControlCoordinator,
    evicted_paths: Sequence[str],
    *,
    refresh_and_notify: bool = True,
) -> None:
    """Delete evicted snapshot files and optionally refresh coordinator/frontend/sidebar."""
    await _async_delete_evicted_snapshots(coord, evicted_paths)
    if not refresh_and_notify:
        return
    coord.async_notify_journal_updated()
    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    await async_sync_sidebar_dashboard(coord.hass)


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


def _apply_mode_transition_side_effects(
    coord: KrautControlCoordinator,
    *,
    prev_mode: OperatingMode,
    next_mode: OperatingMode,
) -> None:
    """Apply stored-state side effects required when transitioning operating modes."""
    if next_mode is OperatingMode.ADVISOR:
        # Read-only Advisor never switches grow lights; drop any lingering inspection timer.
        coord.stored_state.inspection_light_until = None
    if prev_mode is not next_mode and (
        prev_mode is OperatingMode.MANUAL or next_mode is OperatingMode.MANUAL
    ):
        _reset_climate_loop_for_target_switch(coord)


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
    snapped_t = _snap_to_bound(
        base_targets.day_temp_c.midpoint,
        OPT_MANUAL_TARGET_TEMP_C,
        step_inv=2.0,
        decimals=1,
    )
    if OPT_MANUAL_TARGET_TEMP_C not in seeded:
        seeded[OPT_MANUAL_TARGET_TEMP_C] = snapped_t
    snapped_rh = _snap_to_bound(
        base_targets.target_rh_pct.midpoint,
        OPT_MANUAL_TARGET_RH_PCT,
        step_inv=1.0,
        decimals=0,
    )
    if OPT_MANUAL_TARGET_RH_PCT not in seeded:
        seeded[OPT_MANUAL_TARGET_RH_PCT] = snapped_rh
    if OPT_MANUAL_TARGET_VPD_KPA not in seeded:
        if base_targets.target_leaf_vpd_kpa is not None:
            raw_vpd = base_targets.target_leaf_vpd_kpa.midpoint
        else:
            # Post-harvest phases (Drying/Curing) have no VPD band: derive equivalent dark air VPD
            # and default unset target axes to temp_rh so Curing is not dried to 1.1 kPa (~50% RH).
            raw_vpd = air_vpd_kpa(snapped_t, snapped_rh)
            if OPT_MANUAL_TARGET_MODE not in seeded:
                seeded[OPT_MANUAL_TARGET_MODE] = ManualTargetMode.TEMP_RH.value
        seeded[OPT_MANUAL_TARGET_VPD_KPA] = _snap_to_bound(
            raw_vpd,
            OPT_MANUAL_TARGET_VPD_KPA,
            step_inv=20.0,
            decimals=2,
        )
    update_entry_in_place(coord.hass, coord.entry, options=seeded, coordinator=coord)


async def async_set_operating_mode(coord: KrautControlCoordinator, mode: OperatingMode) -> None:
    """Switch between ``Autopilot``, ``Manual``, ``Advisor``, and ``Standby`` immediately."""
    async with coord.tick_lock:
        prev_mode = coord.stored_state.operating_mode
        async with _async_state_transaction(coord):
            coord.stored_state.operating_mode = mode
            _apply_mode_transition_side_effects(coord, prev_mode=prev_mode, next_mode=mode)
        # Seed options only after state persistence succeeds so failed saves never dirty entry.options.
        if mode is OperatingMode.MANUAL and prev_mode is not OperatingMode.MANUAL:
            seed_missing_manual_targets(coord)
    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    await async_sync_sidebar_dashboard(coord.hass)


def _resolve_phase_option(
    coord: KrautControlCoordinator,
    option: str,
) -> tuple[GrowthPhase, str | None, str | None]:
    """Resolve a built-in ``GrowthPhase`` or ``recipe:<sub_id>`` token."""
    if option.startswith(CUSTOM_PHASE_PREFIX):
        sub_id = option.removeprefix(CUSTOM_PHASE_PREFIX)
        sub = coord.custom_recipe_subentries.get(sub_id)
        if sub is None:
            msg = f"Unknown custom phase recipe '{option}'"
            raise ValueError(msg)
        next_phase = safe_enum(
            GrowthPhase,
            sub.data.get(CONF_BASE_PHASE),
            GrowthPhase.EARLY_FLOWER,
        )
        return next_phase, sub_id, custom_recipe_label(sub)
    return GrowthPhase(option), None, None


async def async_select_phase_option(coord: KrautControlCoordinator, option: str) -> None:
    """Activate a built-in ``GrowthPhase`` or custom recipe."""
    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
    async with coord.tick_lock:
        next_phase, recipe_id, recipe_name = _resolve_phase_option(coord, option)
        if (
            option == coord.active_phase_option()
            and coord.stored_state.custom_recipe_subentry_id == recipe_id
        ):
            return
        now = ensure_utc(dt_util.utcnow())
        primary_cam = primary_camera_entity_id(coord.entry.options)
        async with _async_state_transaction(coord):
            prev_phase = apply_phase_change(
                coord.stored_state,
                now=now,
                next_phase=next_phase,
                custom_recipe_subentry_id=recipe_id,
                custom_recipe_name=recipe_name,
                primary_camera_id=primary_cam,
                evicted_journal_entries=evicted_entries,
            )
        coord.emit_lifecycle_activity(
            kind="phase_change",
            reason_key="phase_change",
            from_state=prev_phase.value,
            to_state=next_phase.value,
        )
        evicted_paths = unreferenced_state_evicted_paths(evicted_entries, coord.stored_state)
    await _async_finalize_run_mutation(coord, evicted_paths)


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
        async with _async_state_transaction(coord):
            coord.stored_state.maintenance_pause_until = _safe_add_minutes(
                dt_util.utcnow(),
                duration,
            )
        coord.emit_lifecycle_activity(
            kind="maintenance",
            reason_key="paused_tending",
            detail=str(round(duration)),
        )
    await coord.async_refresh()


async def async_resume_autopilot(coord: KrautControlCoordinator) -> None:
    """Clear Maintenance Pause, Inspection Light, Manual Holds, and Actuator Exclusions."""
    async with coord.tick_lock:
        # Persist before mutating live trackers/arbiter so failed saves never diverge runtime state.
        async with _async_state_transaction(coord):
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
    siblings_to_refresh = await async_sync_room_exclusions_to_siblings(
        coord,
        cleared_all_room=True,
    )
    await coord.async_refresh()
    for sibling_coord in siblings_to_refresh:
        if not sibling_coord.is_unloading:
            await sibling_coord.async_refresh()


async def async_snooze_action_hint(
    coord: KrautControlCoordinator,
    code: str,
    *,
    snooze_minutes: int = DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    dismiss: bool = False,
) -> None:
    """Snooze or dismiss an active live action hint and persist immediately."""
    async with coord.tick_lock:
        now_utc = ensure_utc(dt_util.utcnow())
        async with _async_state_transaction(coord):
            coord.stored_state.counters = apply_action_hint_snooze(
                coord.stored_state.counters,
                code=code,
                now_utc=now_utc,
                snooze_minutes=snooze_minutes,
                dismiss=dismiss,
            )
        coord.activity.logged_action_hint_codes.discard(code)
    await coord.async_refresh()


async def async_trigger_inspection_light(
    coord: KrautControlCoordinator,
    *,
    minutes: float = 10.0,
) -> None:
    """Temporarily turn on gentle inspection lighting (e.g. for checking drying buds).

    Refused in read-only Advisor mode and during a guarded photoperiod flowering dark period.
    """
    growbox_name = coord.growbox_display_name()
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
        async with _async_state_transaction(coord):
            coord.stored_state.inspection_light_until = _safe_add_minutes(
                dt_util.utcnow(),
                duration,
            )
    await coord.async_refresh()


def _build_active_shift_payload(shift: LightsOnShiftState) -> LightsOnShiftResult:
    """Build the response payload describing an active gradual lights-on shift."""
    return {
        "active": True,
        "start_time": shift.start_time.strftime("%H:%M"),
        "current_time": shift.current_time.strftime("%H:%M"),
        "target_time": shift.target_time.strftime("%H:%M"),
        "max_minutes_per_day": shift.max_minutes_per_day,
        "direction": "later" if shift.step_direction >= 0 else "earlier",
        "completed_steps": shift.completed_steps,
        "total_steps": shift.total_steps,
        "next_step_at_utc": dt_to_iso(shift.next_step_at_utc),
    }


async def _async_cancel_lights_on_shift(
    coord: KrautControlCoordinator,
    *,
    prev_shift: LightsOnShiftState | None,
    effective_current: time,
) -> LightsOnShiftResult:
    """Cancel an active gradual shift under ``tick_lock`` while preserving reached time."""
    if prev_shift is not None:
        async with _async_state_transaction(coord):
            coord.stored_state.counters = replace(
                coord.stored_state.counters,
                lights_on_shift=None,
            )
        # Persist reached lights_on_time after store save so cancelling never jumps backwards.
        coord._sync_active_entry_lights_on_time(prev_shift.current_time)
        coord.emit_lifecycle_activity(
            kind="lights_on_shift_cancelled",
            reason_key="lights_on_shift_cancelled",
            from_state=prev_shift.target_time.strftime("%H:%M"),
            to_state=prev_shift.current_time.strftime("%H:%M"),
        )
    return {
        "active": False,
        "cancelled": prev_shift is not None,
        "current_time": effective_current.strftime("%H:%M"),
    }


async def _async_start_lights_on_shift(
    coord: KrautControlCoordinator,
    *,
    effective_current: time,
    target_time: time | None,
    max_minutes_per_day: int,
    now_utc: datetime,
    local_dt: datetime,
    pre_dark_purge_minutes: float,
) -> LightsOnShiftResult:
    """Start or update a gradual shift under ``tick_lock``."""
    if target_time is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="shift_target_time_required",
        )
    targets = coord.build_effective_targets()
    step_cap = _sanitize_clamped_int(
        max_minutes_per_day,
        minimum=MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
        maximum=MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
        default=DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    )
    new_shift = create_lights_on_shift(
        current_time=effective_current,
        target_time=target_time,
        max_minutes_per_day=step_cap,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        now_utc=now_utc,
        local_dt=local_dt,
        pre_dark_purge_minutes=pre_dark_purge_minutes,
    )
    async with _async_state_transaction(coord):
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            lights_on_shift=new_shift,
        )
    if new_shift is None:
        target_hhmm = time(target_time.hour, target_time.minute)
        coord._sync_active_entry_lights_on_time(target_hhmm)
        formatted = target_hhmm.strftime("%H:%M")
        return {
            "active": False,
            "current_time": formatted,
            "target_time": formatted,
        }
    coord.emit_lifecycle_activity(
        kind="lights_on_shift_started",
        reason_key="lights_on_shift_started",
        from_state=new_shift.current_time.strftime("%H:%M"),
        to_state=new_shift.target_time.strftime("%H:%M"),
        detail=f"{new_shift.max_minutes_per_day} min/d",
    )
    return _build_active_shift_payload(new_shift)


async def async_shift_lights_on_time(
    coord: KrautControlCoordinator,
    *,
    target_time: time | None = None,
    max_minutes_per_day: int = DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    cancel: bool = False,
) -> LightsOnShiftResult:
    """Start, update, or cancel a gradual daily shift of ``lights_on_time``."""
    async with coord.tick_lock:
        now_utc = ensure_utc(dt_util.utcnow())
        local_dt = dt_util.as_local(now_utc)
        prev_shift = coord.stored_state.counters.lights_on_shift
        cfg = coord.build_controller_config()
        effective_current = (
            prev_shift.current_time if prev_shift is not None else cfg.lights_on_time
        )
        if cancel:
            result_payload = await _async_cancel_lights_on_shift(
                coord,
                prev_shift=prev_shift,
                effective_current=effective_current,
            )
        else:
            result_payload = await _async_start_lights_on_shift(
                coord,
                effective_current=effective_current,
                target_time=target_time,
                max_minutes_per_day=max_minutes_per_day,
                now_utc=now_utc,
                local_dt=local_dt,
                pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
            )
    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    return result_payload


def _merge_phase_plan_overrides(
    current_plan: Mapping[str, int],
    phase_days: Mapping[str, int],
    defaults: Mapping[GrowthPhase, int],
) -> dict[str, int]:
    """Merge valid phase-day overrides, storing only deviations from genetics defaults."""
    updated = dict(current_plan)
    for key, raw_days in phase_days.items():
        if (phase := _PLAN_PHASE_BY_VALUE.get(key)) is None:
            continue
        days = _parse_clamped_int(raw_days, minimum=_MIN_PHASE_DAY, maximum=_MAX_PHASE_DAY)
        if days is None:
            continue
        # Store only deviations from genetics defaults so genetics changes inherit cleanly.
        if days == defaults[phase]:
            updated.pop(key, None)
        else:
            updated[key] = days
    return updated


async def async_set_phase_plan(
    coord: KrautControlCoordinator,
    *,
    phase_days: Mapping[str, int] | None = None,
    reset_to_defaults: bool = False,
) -> dict[str, int]:
    """Update or reset per-phase planned durations (days) for the active run."""
    async with coord.tick_lock:
        genetics = entry_genetics(
            coord.stored_state.current_run_metadata.genetics_type
            or coord.entry.data.get(CONF_GENETICS_TYPE)
        )
        defaults = resolve_phase_plan_days(genetics)
        async with _async_state_transaction(coord):
            if reset_to_defaults:
                coord.stored_state.current_run_phase_plan = {}
            elif phase_days:
                coord.stored_state.current_run_phase_plan = _merge_phase_plan_overrides(
                    coord.stored_state.current_run_phase_plan,
                    phase_days,
                    defaults,
                )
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
    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
    safe_day = _sanitize_clamped_int(
        phase_day,
        minimum=_MIN_PHASE_DAY,
        maximum=_MAX_PHASE_DAY,
        default=1,
    )
    async with coord.tick_lock:
        now = ensure_utc(dt_util.utcnow())
        primary_cam = primary_camera_entity_id(coord.entry.options)
        # Capture pre-reset counters/phase before apply_start_new_run clears them for export.
        prev_counters = coord.stored_state.counters
        prev_phase = coord.stored_state.active_phase
        async with _async_state_transaction(coord):
            archived_summary = apply_start_new_run(
                coord.hass,
                coord.entry,
                coord.stored_state,
                now=now,
                initial_phase=initial_phase,
                run_name=run_name,
                phase_day=safe_day,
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
        # Sync genetics after export + save (so archived exports see prior genetics and failed saves
        # roll back cleanly) and before seeding manual targets (so new genetics govern midpoints).
        if next_genetics := coord.stored_state.current_run_metadata.genetics_type:
            coord._sync_active_entry_genetics(next_genetics)
        if coord.stored_state.operating_mode is OperatingMode.MANUAL:
            seed_missing_manual_targets(coord)
        coord.emit_lifecycle_activity(
            kind="run_started",
            reason_key="run_started",
            to_state=initial_phase.value,
        )
        evicted_paths = unreferenced_state_evicted_paths(evicted_entries, coord.stored_state)
    await _async_finalize_run_mutation(coord, evicted_paths)


async def async_set_phase_day(coord: KrautControlCoordinator, phase_day: int) -> None:
    """Adjust the current phase day (1..365) for mid-grow onboarding or corrections."""
    safe_day = _sanitize_clamped_int(
        phase_day,
        minimum=_MIN_PHASE_DAY,
        maximum=_MAX_PHASE_DAY,
        default=1,
    )
    async with coord.tick_lock:
        now = ensure_utc(dt_util.utcnow())
        async with _async_state_transaction(coord):
            apply_set_phase_day(coord.stored_state, now=now, phase_day=safe_day)
    await coord.async_refresh()


async def async_reset_carbon_filter_wear(coord: KrautControlCoordinator) -> float:
    """Reset weighted activated-carbon filter wear hours to 0 after filter replacement."""
    async with coord.tick_lock:
        safe_wear = clamp_finite_float(
            coord.stored_state.counters.carbon_filter_wear_hours,
            minimum=0.0,
        )
        previous_hours = round(safe_wear, 1) + 0.0
        async with _async_state_transaction(coord):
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
    await coord.async_refresh()
    return previous_hours


async def async_reset_setup_recommendations(coord: KrautControlCoordinator) -> int:
    """Clear Setup Advisor observation counters without affecting run or safety state."""
    async with coord.tick_lock:
        async with _async_state_transaction(coord) as tx:
            cleared_roles = apply_reset_setup_recommendations(coord.stored_state)
            tx.should_save = cleared_roles > 0
        coord.emit_lifecycle_activity(
            kind="setup_recommendations_reset",
            reason_key="setup_recommendations_reset",
        )
    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    return cleared_roles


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
    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
    safe_day = _sanitize_clamped_int(
        phase_day,
        minimum=_MIN_PHASE_DAY,
        maximum=_MAX_PHASE_DAY,
        default=1,
    )
    async with coord.tick_lock:
        now = ensure_utc(dt_util.utcnow())
        primary_cam = primary_camera_entity_id(coord.entry.options)
        prev_mode = coord.stored_state.operating_mode
        async with _async_state_transaction(coord) as tx:
            changed = apply_reconfigured_state(
                coord.stored_state,
                now=now,
                new_mode=new_mode,
                new_phase=new_phase,
                phase_day=safe_day,
                baseline=baseline,
                cancel_lights_on_shift=cancel_lights_on_shift,
                primary_camera_id=primary_cam,
                evicted_journal_entries=evicted_entries,
            )
            tx.should_save = changed
            if changed:
                _apply_mode_transition_side_effects(
                    coord,
                    prev_mode=prev_mode,
                    next_mode=coord.stored_state.operating_mode,
                )
        if changed:
            if coord.stored_state.operating_mode is OperatingMode.MANUAL:
                seed_missing_manual_targets(coord)
            evicted_paths = unreferenced_state_evicted_paths(evicted_entries, coord.stored_state)
    await _async_finalize_run_mutation(coord, evicted_paths, refresh_and_notify=False)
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
    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
    async with coord.tick_lock:
        now = ensure_utc(dt_util.utcnow())
        primary_cam = primary_camera_entity_id(coord.entry.options)
        # Capture pre-reset counters/phase before apply_finish_run switches to post-harvest.
        prev_counters = coord.stored_state.counters
        prev_phase = coord.stored_state.active_phase
        async with _async_state_transaction(coord):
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
        evicted_paths = unreferenced_state_evicted_paths(evicted_entries, coord.stored_state)
        latest_archived = runs_of(coord.stored_state).latest_archived
    await _async_finalize_run_mutation(coord, evicted_paths)
    return latest_archived


async def async_update_run_metadata(
    coord: KrautControlCoordinator,
    *,
    run_id: str | None = None,
    run_name: object = UNSET,
    cultivar: object = UNSET,
    breeder: object = UNSET,
    genetics_type: object = UNSET,
    plant_count: object = UNSET,
    substrate_note: object = UNSET,
    dry_yield_grams: object = UNSET,
    expected_harvest_day: object = UNSET,
    harvest_slot_preference: object = UNSET,
    harvest_ready_marked: object = UNSET,
) -> tuple[str, RunMetadata, float | None]:
    """Update cultivar, genetics, harvest target, or dry yield metadata on a run."""
    harvest_control_changed = (
        harvest_slot_preference is not UNSET or harvest_ready_marked is not UNSET
    )
    async with coord.tick_lock:
        async with _async_state_transaction(coord):
            try:
                is_active, target_run_id, updated_meta, new_entry_genetics = (
                    apply_update_run_metadata(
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
                )
            except KeyError as err:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="run_not_found",
                    translation_placeholders={"run_id": str(run_id or "")},
                ) from err
        sync_genetics = new_entry_genetics if is_active else None
        if sync_genetics is not None:
            coord._sync_active_entry_genetics(sync_genetics)
        # Compute g/kWh under tick_lock against the persisted run snapshot.
        matched_archived = coord.find_archived_run(target_run_id)
        total_kwh = (
            matched_archived.total_energy_kwh
            if matched_archived is not None
            else coord.stored_state.counters.energy.energy_kwh_current_run
        )
        g_per_kwh = compute_yield_grams_per_kwh(updated_meta.dry_yield_grams, total_kwh)

    # Genetics changes alter photoperiod rules and harvest-ready edits may latch the slot.
    if sync_genetics is not None or (is_active and harvest_control_changed):
        await coord.async_refresh()
    else:
        coord.async_update_listeners()
    coord.async_notify_journal_updated()
    if sync_genetics is not None:
        async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
        await async_sync_sidebar_dashboard(coord.hass)

    return target_run_id, updated_meta, g_per_kwh
