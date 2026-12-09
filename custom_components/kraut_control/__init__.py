"""The KrautControl integration."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util

from .adapters import (
    ManualOverrideTracker,
    StartupGraceTracker,
    build_tent_adapters,
)
from .const import (
    CONF_INITIAL_PHASE,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_PHASE_DAY,
    DOMAIN,
)
from .engine.models import GrowthPhase, OperatingMode, PersistentCounters
from .migration import async_migrate_entry
from .models import KrautControlConfigEntry, KrautControlRuntimeData
from .store import KrautControlStore

__all__ = [
    "CONFIG_SCHEMA",
    "async_migrate_entry",
    "async_remove_entry",
    "async_setup",
    "async_setup_entry",
    "async_unload_entry",
]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Set up the KrautControl domain."""
    del hass, config
    return True


async def async_setup_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> bool:
    """Set up a KrautControl growbox from a ConfigEntry."""
    default_phase = _safe_phase(entry.data.get(CONF_INITIAL_PHASE))
    default_mode = _safe_mode(entry.data.get(CONF_OPERATING_MODE))

    store = KrautControlStore(hass, entry.entry_id)
    state = await store.async_load(default_phase=default_phase, default_mode=default_mode)

    if state.counters.run_started_at is None or state.counters.phase_started_at is None:
        phase_day = max(1, int(entry.data.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY)))
        now = dt_util.utcnow()
        inferred_start = now - timedelta(days=phase_day - 1)
        state.counters = PersistentCounters(
            run_started_at=state.counters.run_started_at or inferred_start,
            phase_started_at=state.counters.phase_started_at or inferred_start,
            accumulated_dli_mol_m2_d=state.counters.accumulated_dli_mol_m2_d,
            daily_irrigation_seconds=state.counters.daily_irrigation_seconds,
            carbon_filter_wear_hours=state.counters.carbon_filter_wear_hours,
            energy_kwh_current_run=state.counters.energy_kwh_current_run,
        )
        await store.async_save(state)

    startup_grace = StartupGraceTracker(hass)
    startup_grace.async_start()

    hold_minutes = float(entry.options.get(CONF_MANUAL_HOLD_MINUTES, DEFAULT_MANUAL_HOLD_MINUTES))
    override_tracker = ManualOverrideTracker(hass, hold_minutes=hold_minutes)
    adapters = build_tent_adapters(
        hass,
        data=entry.data,
        options=entry.options,
        override_tracker=override_tracker,
    )
    override_tracker.async_start()

    entry.runtime_data = KrautControlRuntimeData(
        store=store,
        state=state,
        startup_grace=startup_grace,
        override_tracker=override_tracker,
        adapters=adapters,
    )
    entry.async_on_unload(entry.add_update_listener(_async_reload_entry))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> bool:
    """Unload a KrautControl ConfigEntry and clean up active listeners."""
    del hass
    runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)
    if runtime_data is not None:
        runtime_data.override_tracker.async_stop()
        runtime_data.startup_grace.async_stop()
    return True


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry[Any]) -> None:
    """Remove persisted growbox storage when a ConfigEntry is deleted."""
    await KrautControlStore(hass, entry.entry_id).async_remove()


async def _async_reload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> None:
    """Reload a growbox ConfigEntry when options or subentries are modified."""
    await hass.config_entries.async_reload(entry.entry_id)


def _safe_phase(raw: Any) -> GrowthPhase:
    if isinstance(raw, str):
        try:
            return GrowthPhase(raw)
        except ValueError:
            return GrowthPhase.EARLY_VEG
    return GrowthPhase.EARLY_VEG


def _safe_mode(raw: Any) -> OperatingMode:
    if isinstance(raw, str):
        try:
            return OperatingMode(raw)
        except ValueError:
            return OperatingMode.AUTOPILOT
    return OperatingMode.AUTOPILOT
