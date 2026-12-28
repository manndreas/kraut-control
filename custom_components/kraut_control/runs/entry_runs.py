"""Run lifecycle and lockout actions for loaded *and* unloaded entries.

Reconfigure flows and repair flows must work while an entry is not loaded (no coordinator).
They used to re-implement the coordinator logic; this module is the single owner of the
"loaded -> coordinator, unloaded -> store + pure ``apply_*``" split.
"""

from __future__ import annotations

import logging
from dataclasses import replace
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.util import dt as dt_util

from ..cameras import primary_camera_entity_id
from ..coercion import opt_str, safe_enum, safe_int
from ..const import (
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_RESERVOIR_EMPTY_SENSOR,
    DEFAULT_PHASE_DAY,
)
from ..engine import ClimateLoopState, IrrigationZonePersistentState, IrrigationZoneStatus
from ..engine.models import GrowthPhase, OperatingMode
from ..entity_state import is_missing_or_unavailable
from ..models import KrautControlRuntimeData
from ..persistence import KrautControlStore, RunJournalEntry, StoredGrowboxState
from ..telemetry import read_binary
from .lifecycle import apply_reconfigured_state
from .snapshots import async_delete_snapshot_file, unreferenced_state_evicted_paths

_LOGGER = logging.getLogger(__name__)


def _loaded_runtime(entry: ConfigEntry[Any]) -> KrautControlRuntimeData | None:
    """Return runtime_data only when the entry is actively loaded and not unloading."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
        return None
    return runtime


def _entry_defaults(entry: ConfigEntry[Any]) -> tuple[GrowthPhase, OperatingMode]:
    return (
        safe_enum(GrowthPhase, entry.data.get(CONF_INITIAL_PHASE), GrowthPhase.EARLY_VEG),
        safe_enum(OperatingMode, entry.data.get(CONF_OPERATING_MODE), OperatingMode.AUTOPILOT),
    )


async def async_load_entry_state(
    entry: ConfigEntry[Any],
    hass: HomeAssistant,
    *,
    store: KrautControlStore | None = None,
    persist_migration: bool = True,
) -> StoredGrowboxState:
    """Load the persisted state of an entry using the entry's configured defaults."""
    default_phase, default_mode = _entry_defaults(entry)
    active_store = store if store is not None else KrautControlStore(hass, entry.entry_id)
    return await active_store.async_load(
        default_phase=default_phase,
        default_mode=default_mode,
        persist_migration=persist_migration,
    )


def is_irrigation_lockout_condition_active(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    zone_id: str,
    locked_status: IrrigationZoneStatus | None,
) -> bool:
    """Return True when live safety sensors still block clearing a zone lockout."""
    leak_eid = opt_str(entry.options.get(CONF_LEAK_SENSOR))
    # P0 flood safety: refuse clearing any zone lockout while a floor leak is active.
    if leak_eid is not None and read_binary(hass, leak_eid):
        return True
    if locked_status is IrrigationZoneStatus.LOCKED_LEAK:
        # Fail closed: cannot verify a latched leak cleared while the leak sensor is offline.
        return leak_eid is not None and is_missing_or_unavailable(hass, leak_eid)
    if locked_status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR:
        sub = entry.subentries.get(zone_id)
        res_eid = opt_str(sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR)) if sub is not None else None
        # Fail closed: cannot verify reservoir refill while float sensor is active or offline.
        return res_eid is not None and (
            read_binary(hass, res_eid) or is_missing_or_unavailable(hass, res_eid)
        )
    return False


def cleared_irrigation_zone_state(
    prev: IrrigationZonePersistentState,
) -> IrrigationZonePersistentState:
    """Return cleared zone state, zeroing daily runtime only for daily-cap lockouts."""
    # Only zero daily runtime when clearing a daily-cap lockout (else it would re-trip
    # immediately); preserve actual daily budget spent when clearing other lockouts.
    reset_daily_cap = prev.locked_status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    return IrrigationZonePersistentState(
        daily_runtime_seconds=0.0 if reset_daily_cap else prev.daily_runtime_seconds,
        last_completed_watering_at=prev.last_completed_watering_at,
    )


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
    # Defer any v1.2 migration write so blocked checks stay read-only and clears write once.
    state = await async_load_entry_state(entry, hass, store=store, persist_migration=False)
    prev = state.irrigation_zones.get(zone_id, IrrigationZonePersistentState())
    if is_irrigation_lockout_condition_active(hass, entry, zone_id, prev.locked_status):
        return False
    state.irrigation_zones[zone_id] = cleared_irrigation_zone_state(prev)
    await store.async_save(state)
    return True


async def async_load_live_entry_state(
    hass: HomeAssistant, entry: ConfigEntry[Any]
) -> StoredGrowboxState:
    """Return the in-memory state of a loaded entry or the persisted state of an unloaded one."""
    runtime = _loaded_runtime(entry)
    if runtime is not None:
        return runtime.state
    return await async_load_entry_state(entry, hass, persist_migration=False)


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
        return await runtime.coordinator.async_sync_reconfigured_state(
            new_mode=new_mode,
            new_phase=new_phase,
            phase_day=phase_day,
            baseline=baseline,
            cancel_lights_on_shift=cancel_lights_on_shift,
        )
    store = KrautControlStore(hass, entry.entry_id)
    # Defer any v1.2 migration write so no-op reconfigures stay read-only and mutations write once.
    state = await async_load_entry_state(entry, hass, store=store, persist_migration=False)
    prev_mode = state.operating_mode
    fallback_day = max(1, min(365, safe_int(entry.data.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY)))
    evicted_entries: list[RunJournalEntry] = []
    changed = apply_reconfigured_state(
        state,
        now=dt_util.utcnow(),
        new_mode=new_mode,
        new_phase=new_phase,
        phase_day=phase_day,
        fallback_day=fallback_day,
        baseline=baseline,
        cancel_lights_on_shift=cancel_lights_on_shift,
        primary_camera_id=primary_camera_entity_id(entry.options),
        evicted_journal_entries=evicted_entries,
    )
    if changed:
        # Match loaded coordinator behavior: drop stale PI/latch state when entering/leaving Manual.
        if prev_mode is not state.operating_mode and (
            prev_mode is OperatingMode.MANUAL or state.operating_mode is OperatingMode.MANUAL
        ):
            prev_loop = state.counters.climate_loop
            state.counters = replace(
                state.counters,
                climate_loop=ClimateLoopState(
                    room_to_tent_gain=prev_loop.room_to_tent_gain,
                    lung_cool_no_benefit=prev_loop.lung_cool_no_benefit,
                ),
            )
        await store.async_save(state)
        for rel_path in unreferenced_state_evicted_paths(evicted_entries, state):
            try:
                await async_delete_snapshot_file(hass, rel_path)
            except (OSError, HomeAssistantError) as err:
                _LOGGER.warning(
                    "Failed to delete evicted snapshot %s during reconfigure: %s",
                    rel_path,
                    err,
                )
    return changed
