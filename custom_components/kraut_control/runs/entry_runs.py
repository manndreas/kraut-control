"""Run lifecycle and lockout actions for loaded *and* unloaded entries (TD-15).

Options flows and repair flows must work while an entry is not loaded (no coordinator).
They used to re-implement the coordinator logic; this module is the single owner of the
"loaded -> coordinator, unloaded -> store + pure ``apply_*``" split.
"""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..coercion import opt_str, safe_enum, safe_int
from ..const import (
    CONF_GENETICS_TYPE,
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_RESERVOIR_EMPTY_SENSOR,
    DEFAULT_PHASE_DAY,
)
from ..engine import IrrigationZonePersistentState, IrrigationZoneStatus
from ..engine.models import GrowthPhase, OperatingMode
from ..persistence import KrautControlStore, StoredGrowboxState
from ..telemetry import read_binary
from .lifecycle import (
    apply_finish_run,
    apply_reconfigured_state,
    apply_start_new_run,
    async_maybe_auto_export,
)


def _loaded_runtime(entry: ConfigEntry[Any]) -> Any | None:
    """Return runtime_data only when the entry is actively loaded."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    return getattr(entry, "runtime_data", None)


def _entry_defaults(entry: ConfigEntry[Any]) -> tuple[GrowthPhase, OperatingMode]:
    return (
        safe_enum(GrowthPhase, entry.data.get(CONF_INITIAL_PHASE), GrowthPhase.EARLY_VEG),
        safe_enum(OperatingMode, entry.data.get(CONF_OPERATING_MODE), OperatingMode.AUTOPILOT),
    )


async def async_load_entry_state(
    entry: ConfigEntry[Any], hass: HomeAssistant
) -> StoredGrowboxState:
    """Load the persisted state of an entry using the entry's configured defaults."""
    default_phase, default_mode = _entry_defaults(entry)
    return await KrautControlStore(hass, entry.entry_id).async_load(
        default_phase=default_phase, default_mode=default_mode
    )


async def async_start_new_run_for_entry(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    initial_phase: GrowthPhase,
    run_name: str | None,
    phase_day: int,
    operating_mode: OperatingMode,
    genetics_type: str | None,
) -> None:
    """Archive the active run and start a new one (loaded or unloaded entry)."""
    runtime = _loaded_runtime(entry)
    if runtime is not None:
        await runtime.coordinator.async_start_new_run(
            initial_phase=initial_phase,
            run_name=run_name,
            phase_day=phase_day,
            operating_mode=operating_mode,
            genetics_type=genetics_type,
        )
        return
    store = KrautControlStore(hass, entry.entry_id)
    state = await async_load_entry_state(entry, hass)
    now = dt_util.utcnow()
    # Capture pre-reset metrics/phase before apply_start_new_run clears state.
    prev_unmet_demand = state.counters.unmet_demand
    prev_phase = state.active_phase
    archived_summary = apply_start_new_run(
        hass,
        entry,
        state,
        now=now,
        initial_phase=initial_phase,
        run_name=run_name,
        phase_day=phase_day,
        operating_mode=operating_mode,
        genetics_type=genetics_type,
    )
    sanitized_genetics = state.current_run_metadata.genetics_type
    if sanitized_genetics is not None and sanitized_genetics != entry.data.get(CONF_GENETICS_TYPE):
        hass.config_entries.async_update_entry(
            entry, data={**entry.data, CONF_GENETICS_TYPE: sanitized_genetics}
        )
    if archived_summary is not None:
        await async_maybe_auto_export(
            hass,
            entry,
            state,
            archived_summary,
            save_export=None,
            now=now,
            unmet_demand_override=prev_unmet_demand,
            advisor_phase_override=prev_phase,
        )
    await store.async_save(state)


async def async_finish_run_for_entry(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    next_phase: GrowthPhase,
    notes: str | None,
    save_export: bool,
    dry_yield_grams: float | None,
) -> None:
    """Archive the active run and move to Drying/Curing (loaded or unloaded entry)."""
    runtime = _loaded_runtime(entry)
    if runtime is not None:
        await runtime.coordinator.async_finish_run(
            next_phase=next_phase,
            notes=notes,
            save_export=save_export,
            dry_yield_grams=dry_yield_grams,
        )
        return
    store = KrautControlStore(hass, entry.entry_id)
    state = await async_load_entry_state(entry, hass)
    now = dt_util.utcnow()
    # Capture pre-reset metrics/phase before apply_finish_run clears state.
    prev_unmet_demand = state.counters.unmet_demand
    prev_phase = state.active_phase
    summary = apply_finish_run(
        hass,
        entry,
        state,
        now=now,
        next_phase=next_phase,
        notes=notes,
        dry_yield_grams=dry_yield_grams,
    )
    if summary is not None:
        await async_maybe_auto_export(
            hass,
            entry,
            state,
            summary,
            save_export=save_export,
            now=now,
            unmet_demand_override=prev_unmet_demand,
            advisor_phase_override=prev_phase,
        )
    await store.async_save(state)


def _is_unloaded_lockout_condition_active(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    zone_id: str,
    locked_status: IrrigationZoneStatus | None,
) -> bool:
    """Return True if the live leak or empty-reservoir sensor is still active."""
    if locked_status is IrrigationZoneStatus.LOCKED_LEAK:
        leak_eid = opt_str(entry.options.get(CONF_LEAK_SENSOR))
        return leak_eid is not None and read_binary(hass, leak_eid)
    if locked_status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR:
        sub = entry.subentries.get(zone_id)
        res_eid = opt_str(sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR)) if sub is not None else None
        return res_eid is not None and read_binary(hass, res_eid)
    return False


async def async_clear_irrigation_lockout(
    hass: HomeAssistant, entry: ConfigEntry[Any], zone_id: str
) -> bool:
    """Clear a latched irrigation lockout; return False while its trigger is still active.

    Loaded entries delegate to the coordinator. Unloaded entries re-check the live safety
    sensors, then clear persisted state (zeroing the daily runtime only for the daily cap).
    """
    runtime = _loaded_runtime(entry)
    if runtime is not None:
        try:
            await runtime.coordinator.async_clear_zone_lockout(zone_id)
        except ServiceValidationError:
            return False
        return True
    store = KrautControlStore(hass, entry.entry_id)
    state = await async_load_entry_state(entry, hass)
    prev = state.irrigation_zones.get(zone_id, IrrigationZonePersistentState())
    if _is_unloaded_lockout_condition_active(hass, entry, zone_id, prev.locked_status):
        return False
    reset_daily_cap = prev.locked_status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    state.irrigation_zones[zone_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=0.0 if reset_daily_cap else prev.daily_runtime_seconds,
        last_completed_watering_at=prev.last_completed_watering_at,
    )
    await store.async_save(state)
    return True


async def async_load_live_entry_state(
    hass: HomeAssistant, entry: ConfigEntry[Any]
) -> StoredGrowboxState:
    """Return the in-memory state of a loaded entry or the persisted state of an unloaded one."""
    runtime = _loaded_runtime(entry)
    if runtime is not None:
        live: StoredGrowboxState = runtime.state
        return live
    return await async_load_entry_state(entry, hass)


async def async_sync_reconfigured_state_for_entry(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    new_mode: OperatingMode,
    new_phase: GrowthPhase,
    phase_day: int,
    baseline: tuple[str, str, int] | None,
    cancel_lights_on_shift: bool = False,
) -> bool:
    """Apply reconfigured mode/phase/phase_day to the runtime state (loaded or unloaded)."""
    runtime = _loaded_runtime(entry)
    if runtime is not None:
        return bool(
            await runtime.coordinator.async_sync_reconfigured_state(
                new_mode=new_mode,
                new_phase=new_phase,
                phase_day=phase_day,
                baseline=baseline,
                cancel_lights_on_shift=cancel_lights_on_shift,
            )
        )
    store = KrautControlStore(hass, entry.entry_id)
    state = await async_load_entry_state(entry, hass)
    fallback_day = max(1, min(365, safe_int(entry.data.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY)))
    changed = apply_reconfigured_state(
        state,
        now=dt_util.utcnow(),
        new_mode=new_mode,
        new_phase=new_phase,
        phase_day=phase_day,
        fallback_day=fallback_day,
        baseline=baseline,
        cancel_lights_on_shift=cancel_lights_on_shift,
    )
    if changed:
        await store.async_save(state)
    return changed
