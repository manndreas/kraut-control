"""Run lifecycle, phase, schedule, and tending action handlers for KrautControlCoordinator."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, fields, replace
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.util import dt as dt_util

from ..cameras import primary_camera_entity_id
from ..coercion import (
    clamp_finite_float,
    ensure_utc,
    is_finite_number,
    is_strict_int,
    opt_str,
    safe_enum,
)
from ..const import (
    CONF_BASE_PHASE,
    CONF_GENETICS_TYPE,
    DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    DOMAIN,
    MAX_LINEAGE_TEXT_LENGTH,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
)
from ..engine import (
    MOTHER_ALLOWED_PHASES,
    PLAN_PHASES,
    ClimateLoopState,
    ControllerStatus,
    GrowthPhase,
    ManualTargetMode,
    OperatingMode,
    RunType,
    apply_action_hint_snooze,
    normalize_run_type,
    resolve_phase_plan_days,
)
from ..engine.psychrometrics import air_vpd_kpa
from ..frontend import async_notify_frontend_update, async_sync_sidebar_dashboard
from ..identifiers import custom_recipe_label, entry_display_name
from ..models import KrautControlRuntimeData
from ..persistence import (
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    compute_yield_grams_per_kwh,
)
from ..runs.lifecycle import (
    POST_HARVEST_PHASES,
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
from .fire_shutdown import (
    FireShutdownInspection as FireShutdownInspection,
)
from .fire_shutdown import (
    _async_clear_sibling_fire_latches as _async_clear_sibling_fire_latches,
)
from .fire_shutdown import (
    async_acknowledge_fire_shutdown as async_acknowledge_fire_shutdown,
)
from .fire_shutdown import (
    async_collect_sibling_unavailable_fire_triggers as async_collect_sibling_unavailable_fire_triggers,
)
from .fire_shutdown import (
    collect_entry_scope_fire_detectors as collect_entry_scope_fire_detectors,
)
from .fire_shutdown import (
    inspect_entry_fire_shutdown_state as inspect_entry_fire_shutdown_state,
)
from .fire_shutdown import (
    inspect_fire_shutdown_state as inspect_fire_shutdown_state,
)
from .lights_shift import (
    LightsOnShiftResult as LightsOnShiftResult,
)
from .lights_shift import (
    async_shift_lights_on_time as _async_shift_lights_on_time_impl,
)
from .read_models import entry_genetics

if TYPE_CHECKING:
    from . import KrautControlCoordinator

__all__ = (
    "CUSTOM_PHASE_PREFIX",
    "FireShutdownInspection",
    "LightsOnShiftResult",
    "async_acknowledge_fire_shutdown",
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
    "inspect_entry_fire_shutdown_state",
    "inspect_fire_shutdown_state",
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


def _bounded_lineage(raw: object) -> str | None:
    """Return a stripped non-empty lineage string bounded to ``MAX_LINEAGE_TEXT_LENGTH``."""
    text = opt_str(raw)
    if text is None:
        return None
    return text[:MAX_LINEAGE_TEXT_LENGTH].rstrip() or None


@dataclass(slots=True)
class _StateTransaction:
    """Control handle allowing ``_async_state_transaction`` callers to skip no-op saves."""

    should_save: bool = True


@dataclass(frozen=True, slots=True)
class _ResolvedNewRunStart:
    """Validated and enriched parameters for starting a new cultivation run."""

    run_type: RunType
    initial_phase: GrowthPhase
    phase_day: int
    source_mother_entry_id: str | None
    source_mother_run_id: str | None
    source_mother_label: str | None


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


def _reset_climate_loop_for_target_switch(
    coord: KrautControlCoordinator,
    *,
    preserve_smoothing: bool = True,
) -> None:
    """Reset PI integral and appliance latches when switching target sources/axes."""
    prev_loop = coord.stored_state.counters.climate_loop
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            room_to_tent_gain=prev_loop.room_to_tent_gain,
            lung_cool_no_benefit=prev_loop.lung_cool_no_benefit,
            room_mold_breach_latched=(
                prev_loop.room_mold_breach_latched if preserve_smoothing else False
            ),
            last_exhaust_pct=prev_loop.last_exhaust_pct if preserve_smoothing else None,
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
    leaving_advisor = prev_mode is OperatingMode.ADVISOR and next_mode.is_active_control
    if prev_mode is not next_mode and (
        prev_mode is OperatingMode.MANUAL or next_mode is OperatingMode.MANUAL
    ):
        _reset_climate_loop_for_target_switch(coord, preserve_smoothing=not leaving_advisor)
    elif leaving_advisor:
        # Clear frozen pre-Advisor smoothing latches and slew anchor on return to Autopilot.
        prev_loop = coord.stored_state.counters.climate_loop
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            climate_loop=replace(
                prev_loop,
                mold_guard_latched=False,
                high_temp_override_latched=False,
                circ_heat_boost_latched=False,
                circ_rh_boost_latched=False,
                circ_stratification_latched=False,
                circ_anti_stagnation_latched=False,
                room_mold_breach_latched=False,
                last_exhaust_pct=None,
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
            normalize_run_type(coord.stored_state.current_run_metadata.run_type) is RunType.MOTHER
            and next_phase not in MOTHER_ALLOWED_PHASES
        ):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_mother_phase_transition",
                translation_placeholders={"phase": next_phase.value},
            )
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


async def async_resume_autopilot(
    coord: KrautControlCoordinator,
    *,
    clear_exclusions: bool = True,
) -> None:
    """Clear Maintenance Pause, Inspection Light, Manual Holds, and optionally Exclusions."""
    async with coord.tick_lock:
        if coord.is_fire_shutdown_active():
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="emergency_lockout_action_blocked",
                translation_placeholders={
                    "growbox": coord.growbox_display_name(),
                    "reason": ControllerStatus.EMERGENCY_FIRE_SHUTDOWN.value,
                },
            )
        # Persist before mutating live trackers/arbiter so failed saves never diverge runtime state.
        async with _async_state_transaction(coord):
            coord.stored_state.maintenance_pause_until = None
            coord.stored_state.inspection_light_until = None
            coord.stored_state.manual_holds.clear()
            if clear_exclusions:
                coord.stored_state.excluded_actuators.clear()
        coord.activity.reset()
        coord.override_tracker.clear_hold()
        if clear_exclusions:
            coord.override_tracker.clear_exclusion()
        coord.domain_arbiter.clear_room_holds(
            coord.room_key,
            clear_exclusions=clear_exclusions,
        )
        coord.emit_lifecycle_activity(
            kind="resume_autopilot",
            reason_key="optimal",
        )
    siblings_to_refresh = (
        await async_sync_room_exclusions_to_siblings(
            coord,
            cleared_all_room=True,
        )
        if clear_exclusions
        else []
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


async def async_shift_lights_on_time(
    coord: KrautControlCoordinator,
    *,
    target_time: time | None = None,
    max_minutes_per_day: int = DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    cancel: bool = False,
) -> LightsOnShiftResult:
    """Start, update, or cancel a gradual daily shift of ``lights_on_time``."""
    return await _async_shift_lights_on_time_impl(
        coord,
        target_time=target_time,
        max_minutes_per_day=max_minutes_per_day,
        cancel=cancel,
        notify_frontend=async_notify_frontend_update,
    )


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
        if normalize_run_type(coord.stored_state.current_run_metadata.run_type) is RunType.MOTHER:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="cannot_set_phase_plan_mother",
            )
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


def _enrich_mother_lineage(
    hass: HomeAssistant,
    *,
    self_entry_id: str,
    source_mother_entry_id: str | None,
    source_mother_run_id: str | None,
    source_mother_label: str | None,
) -> tuple[str | None, str | None, str | None]:
    """Auto-fill mother run ID and label from a loaded active mother entry when omitted."""
    clean_entry_id = _bounded_lineage(source_mother_entry_id)
    clean_run_id = _bounded_lineage(source_mother_run_id)
    clean_label = _bounded_lineage(source_mother_label)
    if clean_entry_id is None:
        return None, clean_run_id, clean_label
    if clean_entry_id == self_entry_id:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_self_mother_lineage",
        )

    config_entries = getattr(hass, "config_entries", None)
    mother_entry = (
        config_entries.async_get_entry(clean_entry_id)
        if config_entries is not None and callable(getattr(config_entries, "async_get_entry", None))
        else None
    )
    if (
        mother_entry is not None
        and mother_entry.domain == DOMAIN
        and mother_entry.state is ConfigEntryState.LOADED
    ):
        runtime: object = getattr(mother_entry, "runtime_data", None)
        if isinstance(runtime, KrautControlRuntimeData) and not runtime.coordinator.is_unloading:
            mother_state = runtime.coordinator.stored_state
            mother_meta = mother_state.current_run_metadata
            if (
                normalize_run_type(mother_meta.run_type) is RunType.MOTHER
                and mother_state.active_phase not in POST_HARVEST_PHASES
                and not runs_of(mother_state).current_already_archived
            ):
                if clean_run_id is None:
                    clean_run_id = _bounded_lineage(mother_state.current_run_id)
                if clean_label is None:
                    gb_name = entry_display_name(mother_entry)
                    subject = opt_str(mother_meta.cultivar) or opt_str(mother_meta.run_name)
                    clean_label = _bounded_lineage(f"{gb_name} · {subject}" if subject else gb_name)
    return clean_entry_id, clean_run_id, clean_label


def _resolve_new_run_start(
    hass: HomeAssistant,
    *,
    entry_id: str,
    initial_phase: GrowthPhase | None,
    phase_day: int,
    run_type: str | RunType,
    source_mother_entry_id: str | None,
    source_mother_run_id: str | None,
    source_mother_label: str | None,
) -> _ResolvedNewRunStart:
    """Validate mother initial phase, clamp ``phase_day``, and enrich mother lineage."""
    resolved_run_type = normalize_run_type(run_type)
    resolved_phase = (
        initial_phase
        if initial_phase is not None
        else (
            GrowthPhase.EARLY_VEG if resolved_run_type is RunType.MOTHER else GrowthPhase.SEEDLING
        )
    )
    if resolved_run_type is RunType.MOTHER and resolved_phase not in MOTHER_ALLOWED_PHASES:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_mother_initial_phase",
            translation_placeholders={"phase": resolved_phase.value},
        )
    enriched_entry_id, enriched_run_id, enriched_label = _enrich_mother_lineage(
        hass,
        self_entry_id=entry_id,
        source_mother_entry_id=source_mother_entry_id,
        source_mother_run_id=source_mother_run_id,
        source_mother_label=source_mother_label,
    )
    safe_day = _sanitize_clamped_int(
        phase_day,
        minimum=_MIN_PHASE_DAY,
        maximum=_MAX_PHASE_DAY,
        default=1,
    )
    return _ResolvedNewRunStart(
        run_type=resolved_run_type,
        initial_phase=resolved_phase,
        phase_day=safe_day,
        source_mother_entry_id=enriched_entry_id,
        source_mother_run_id=enriched_run_id,
        source_mother_label=enriched_label,
    )


def _sync_post_run_start_side_effects(
    coord: KrautControlCoordinator,
    *,
    initial_phase: GrowthPhase,
) -> None:
    """Sync active entry genetics, manual targets, and lifecycle activity after a new run."""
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


async def async_start_new_run(
    coord: KrautControlCoordinator,
    *,
    initial_phase: GrowthPhase | None = None,
    run_name: str | None = None,
    phase_day: int = 1,
    operating_mode: OperatingMode | None = None,
    genetics_type: str | None = None,
    cultivar: str | None = None,
    breeder: str | None = None,
    plant_count: int | None = None,
    substrate_note: str | None = None,
    keep_phase_plan: bool = False,
    run_type: str | RunType = RunType.STANDARD,
    source_mother_entry_id: str | None = None,
    source_mother_run_id: str | None = None,
    source_mother_label: str | None = None,
) -> None:
    """Archive any active run (without clobbering post-harvest archives) and start a fresh run."""
    start = _resolve_new_run_start(
        coord.hass,
        entry_id=coord.entry.entry_id,
        initial_phase=initial_phase,
        phase_day=phase_day,
        run_type=run_type,
        source_mother_entry_id=source_mother_entry_id,
        source_mother_run_id=source_mother_run_id,
        source_mother_label=source_mother_label,
    )
    evicted_entries: list[RunJournalEntry] = []
    evicted_paths: list[str] = []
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
                initial_phase=start.initial_phase,
                run_name=run_name,
                phase_day=start.phase_day,
                operating_mode=operating_mode,
                genetics_type=genetics_type,
                cultivar=cultivar,
                breeder=breeder,
                plant_count=plant_count,
                substrate_note=substrate_note,
                keep_phase_plan=keep_phase_plan,
                run_type=start.run_type,
                source_mother_entry_id=start.source_mother_entry_id,
                source_mother_run_id=start.source_mother_run_id,
                source_mother_label=start.source_mother_label,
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
        _sync_post_run_start_side_effects(coord, initial_phase=start.initial_phase)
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
        if normalize_run_type(coord.stored_state.current_run_metadata.run_type) is RunType.MOTHER:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="cannot_finish_mother_run",
            )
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


def _resolve_mother_lineage_patch(
    hass: HomeAssistant,
    *,
    self_entry_id: str,
    existing_entry_id: str | None,
    source_mother_entry_id: object,
    source_mother_run_id: object,
    source_mother_label: object,
) -> tuple[object, object, object]:
    """Resolve mother lineage patch fields, auto-enriching or clearing stale run/label values."""
    if source_mother_entry_id is UNSET:
        return source_mother_entry_id, source_mother_run_id, source_mother_label
    raw_entry_id = _bounded_lineage(source_mother_entry_id)
    entry_id_changed = raw_entry_id != existing_entry_id
    if raw_entry_id is None:
        return (
            None,
            None if (entry_id_changed and source_mother_run_id is UNSET) else source_mother_run_id,
            None if (entry_id_changed and source_mother_label is UNSET) else source_mother_label,
        )
    raw_run_id = None if source_mother_run_id is UNSET else _bounded_lineage(source_mother_run_id)
    raw_label = None if source_mother_label is UNSET else _bounded_lineage(source_mother_label)
    enriched_entry, enriched_run, enriched_label = _enrich_mother_lineage(
        hass,
        self_entry_id=self_entry_id,
        source_mother_entry_id=raw_entry_id,
        source_mother_run_id=raw_run_id,
        source_mother_label=raw_label,
    )
    resolved_run: object = source_mother_run_id
    if source_mother_run_id is UNSET:
        if enriched_run is not None:
            resolved_run = enriched_run
        elif entry_id_changed:
            resolved_run = None
    resolved_label: object = source_mother_label
    if source_mother_label is UNSET:
        if enriched_label is not None:
            resolved_label = enriched_label
        elif entry_id_changed:
            resolved_label = None
    return enriched_entry, resolved_run, resolved_label


def _prepare_run_metadata_update(
    coord: KrautControlCoordinator,
    *,
    run_id: str | None,
    run_type: object,
    source_mother_entry_id: object,
    source_mother_run_id: object,
    source_mother_label: object,
) -> tuple[object, object, object]:
    """Validate mother run-type eligibility and resolve lineage patch values under ``tick_lock``."""
    repo = runs_of(coord.stored_state)
    target = repo.resolve_selector(run_id, prefer_archived_on_id=True)
    if (
        target is not None
        and target.archived is None
        and run_type is not UNSET
        and normalize_run_type(run_type) is RunType.MOTHER
        and (
            coord.stored_state.active_phase not in MOTHER_ALLOWED_PHASES
            or repo.current_already_archived
        )
    ):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_mother_initial_phase",
            translation_placeholders={"phase": coord.stored_state.active_phase.value},
        )
    existing_entry_id = (
        opt_str(
            target.archived.metadata.source_mother_entry_id
            if target.archived is not None
            else coord.stored_state.current_run_metadata.source_mother_entry_id
        )
        if target is not None
        else None
    )
    return _resolve_mother_lineage_patch(
        coord.hass,
        self_entry_id=coord.entry.entry_id,
        existing_entry_id=existing_entry_id,
        source_mother_entry_id=source_mother_entry_id,
        source_mother_run_id=source_mother_run_id,
        source_mother_label=source_mother_label,
    )


def _compute_run_yield_per_kwh(
    coord: KrautControlCoordinator,
    target_run_id: str,
    dry_yield_grams: float | None,
) -> float | None:
    """Compute g/kWh yield efficiency against the persisted run energy counter."""
    matched_archived = coord.find_archived_run(target_run_id)
    total_kwh = (
        matched_archived.total_energy_kwh
        if matched_archived is not None
        else coord.stored_state.counters.energy.energy_kwh_current_run
    )
    return compute_yield_grams_per_kwh(dry_yield_grams, total_kwh)


async def _async_notify_run_metadata_updated(
    coord: KrautControlCoordinator,
    *,
    is_active: bool,
    sync_genetics: str | None,
    harvest_control_changed: bool,
    run_type_changed: bool,
) -> None:
    """Refresh coordinator, journal, frontend, and sidebar after a metadata update."""
    # Genetics changes alter photoperiod rules and harvest/run-type edits may latch or clear state.
    if sync_genetics is not None or (is_active and harvest_control_changed):
        await coord.async_refresh()
    else:
        coord.async_update_listeners()
    coord.async_notify_journal_updated()
    if sync_genetics is not None or (is_active and run_type_changed):
        async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="config")
        await async_sync_sidebar_dashboard(coord.hass)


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
    run_type: object = UNSET,
    source_mother_entry_id: object = UNSET,
    source_mother_run_id: object = UNSET,
    source_mother_label: object = UNSET,
) -> tuple[str, RunMetadata, float | None]:
    """Update cultivar, genetics, lineage, harvest target, or dry yield metadata on a run."""
    harvest_control_changed = (
        harvest_slot_preference is not UNSET
        or harvest_ready_marked is not UNSET
        or run_type is not UNSET
    )
    async with coord.tick_lock:
        (
            resolved_mother_entry_id,
            resolved_mother_run_id,
            resolved_mother_label,
        ) = _prepare_run_metadata_update(
            coord,
            run_id=run_id,
            run_type=run_type,
            source_mother_entry_id=source_mother_entry_id,
            source_mother_run_id=source_mother_run_id,
            source_mother_label=source_mother_label,
        )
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
                        run_type=run_type,
                        source_mother_entry_id=resolved_mother_entry_id,
                        source_mother_run_id=resolved_mother_run_id,
                        source_mother_label=resolved_mother_label,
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
        g_per_kwh = _compute_run_yield_per_kwh(coord, target_run_id, updated_meta.dry_yield_grams)

    await _async_notify_run_metadata_updated(
        coord,
        is_active=is_active,
        sync_genetics=sync_genetics,
        harvest_control_changed=harvest_control_changed,
        run_type_changed=run_type is not UNSET,
    )
    return target_run_id, updated_meta, g_per_kwh
