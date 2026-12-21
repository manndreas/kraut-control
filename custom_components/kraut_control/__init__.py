"""The KrautControl integration."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
from typing import Any, Final

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util

from .adapters import (
    ManualOverrideTracker,
    build_tent_adapters,
)
from .const import (
    CONF_INITIAL_PHASE,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_PHASE_DAY,
    DEFAULT_SETUP_OVERRIDE_SETTLE_SECONDS,
    DOMAIN,
)
from .coordinator import KrautControlCoordinator
from .engine.models import GrowthPhase, OperatingMode
from .frontend import (
    async_notify_frontend_update,
    async_setup_frontend,
    async_sync_sidebar_dashboard,
)
from .media_source import clear_ephemeral_ai_photos
from .migration import async_migrate_entry
from .models import KrautControlConfigEntry, KrautControlRuntimeData, async_get_domain_data
from .number import cleanup_orphaned_capability_entities
from .repairs import delete_entry_repair_issues
from .services import async_setup_services
from .store import KrautControlStore, PhaseRecord

__all__ = [
    "CONFIG_SCHEMA",
    "PLATFORMS",
    "async_migrate_entry",
    "async_remove_entry",
    "async_setup",
    "async_setup_entry",
    "async_unload_entry",
]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

PLATFORMS: Final[tuple[Platform, ...]] = (
    Platform.SELECT,
    Platform.SENSOR,
    Platform.BINARY_SENSOR,
    Platform.NUMBER,
    Platform.SWITCH,
    Platform.BUTTON,
    Platform.CLIMATE,
)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Set up the KrautControl domain, service actions, and Lovelace strategy."""
    del config
    async_get_domain_data(hass)
    async_setup_services(hass)
    await async_setup_frontend(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> bool:
    """Set up a KrautControl growbox from a ConfigEntry."""
    # Idempotent; HA tests or direct entry setup can bypass async_setup.
    async_setup_services(hass)
    await async_setup_frontend(hass)
    default_phase = _safe_phase(entry.data.get(CONF_INITIAL_PHASE))
    default_mode = _safe_mode(entry.data.get(CONF_OPERATING_MODE))

    store = KrautControlStore(hass, entry.entry_id)
    state = await store.async_load(default_phase=default_phase, default_mode=default_mode)

    # Seed start timestamps and phase history on first boot or pre-history upgrade.
    if state.counters.run_started_at is None or state.counters.phase_started_at is None:
        phase_day = max(1, int(entry.data.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY)))
        now = dt_util.utcnow()
        inferred_start = now - timedelta(days=phase_day - 1)
        prev = state.counters
        state.counters = replace(
            prev,
            run_started_at=prev.run_started_at or inferred_start,
            phase_started_at=prev.phase_started_at or inferred_start,
        )
        if (
            state.active_phase
            in (GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER)
            and state.flower_started_at is None
        ):
            state.flower_started_at = state.counters.phase_started_at
        if not state.current_run_phase_history and state.counters.phase_started_at is not None:
            state.current_run_phase_history = [
                PhaseRecord(
                    phase=state.active_phase.value,
                    started_at=state.counters.phase_started_at,
                )
            ]
        await store.async_save(state)
    elif not state.current_run_phase_history and state.counters.phase_started_at is not None:
        state.current_run_phase_history = [
            PhaseRecord(
                phase=state.active_phase.value,
                started_at=state.counters.phase_started_at,
            )
        ]
        await store.async_save(state)

    domain_data = async_get_domain_data(hass)
    domain_arbiter = domain_data.lung_room
    startup_grace = domain_data.startup_grace

    hold_minutes = float(entry.options.get(CONF_MANUAL_HOLD_MINUTES, DEFAULT_MANUAL_HOLD_MINUTES))
    override_tracker = ManualOverrideTracker(
        hass,
        hold_minutes=hold_minutes,
        settle_seconds=DEFAULT_SETUP_OVERRIDE_SETTLE_SECONDS,
        startup_grace=startup_grace,
    )
    adapters = build_tent_adapters(
        hass,
        data=entry.data,
        options=entry.options,
        override_tracker=override_tracker,
        subentries=entry.subentries.values(),
    )
    override_tracker.restore_holds(
        {aid: until for aid, until in state.manual_holds.items() if aid in adapters}
    )
    override_tracker.restore_exclusions(
        {aid: until for aid, until in state.excluded_actuators.items() if aid in adapters}
    )

    coordinator = KrautControlCoordinator(
        hass,
        entry=entry,
        store=store,
        state=state,
        startup_grace=startup_grace,
        override_tracker=override_tracker,
        adapters=adapters,
        domain_arbiter=domain_arbiter,
    )
    try:
        # Hydrate state before attaching listeners so initial sync cannot trigger false holds.
        await coordinator.async_config_entry_first_refresh()

        def _on_hold_refresh() -> None:
            hass.async_create_task(coordinator.async_request_refresh())

        override_tracker.set_on_hold_changed(_on_hold_refresh)
        domain_arbiter.set_member_refresh_callback(
            coordinator.room_key,
            entry.entry_id,
            _on_hold_refresh,
        )
        override_tracker.async_start()
        entry.async_on_unload(override_tracker.async_stop)
        coordinator.async_start_listeners()
        entry.async_on_unload(coordinator.async_stop_listeners)

        entry.runtime_data = KrautControlRuntimeData(
            store=store,
            state=state,
            startup_grace=startup_grace,
            override_tracker=override_tracker,
            adapters=adapters,
            coordinator=coordinator,
        )
        # Prune orphaned capability entities before platforms register active ones.
        cleanup_orphaned_capability_entities(hass, entry, coordinator)
        await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
        await async_sync_sidebar_dashboard(hass)
        async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")
        # Register reload listener last so setup mutations cannot trigger a reload.
        entry.async_on_unload(entry.add_update_listener(_async_reload_entry))
    except BaseException:
        # Catch BaseException (incl. CancelledError/ConfigEntryNotReady) to avoid leaking hooks.
        override_tracker.set_on_hold_changed(None)
        domain_arbiter.set_member_refresh_callback(coordinator.room_key, entry.entry_id, None)
        override_tracker.async_stop()
        await coordinator.async_shutdown_entry()
        raise
    return True


async def async_unload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> bool:
    """Unload a KrautControl ConfigEntry and clean up active listeners."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)
        if runtime_data is not None:
            # Detach callbacks and flush holds/exclusions before teardown drops debounced saves.
            runtime_data.override_tracker.set_on_hold_changed(None)
            runtime_data.coordinator.domain_arbiter.set_member_refresh_callback(
                runtime_data.coordinator.room_key,
                entry.entry_id,
                None,
            )
            runtime_data.state.manual_holds = runtime_data.override_tracker.active_holds()
            now_utc = dt_util.utcnow()
            merged_exclusions = dict(
                runtime_data.override_tracker.active_exclusions(now_utc=now_utc)
            )
            merged_exclusions.update(
                runtime_data.coordinator.active_room_exclusions(now_utc=now_utc)
            )
            runtime_data.state.excluded_actuators = merged_exclusions
            await runtime_data.store.async_save(runtime_data.state)
            await runtime_data.coordinator.async_shutdown_entry()
            runtime_data.override_tracker.async_stop()
        # Pass unloading_entry_id because HA has not yet transitioned this entry out of LOADED.
        await async_sync_sidebar_dashboard(hass, unloading_entry_id=entry.entry_id)
        async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")
        remaining_loaded = any(
            other.entry_id != entry.entry_id and other.state is ConfigEntryState.LOADED
            for other in hass.config_entries.async_entries(DOMAIN)
        )
        if not remaining_loaded:
            clear_ephemeral_ai_photos(hass)
    return unload_ok


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry[Any]) -> None:
    """Remove persisted growbox storage and repair issues when a ConfigEntry is deleted."""
    delete_entry_repair_issues(hass, entry.entry_id)
    await KrautControlStore(hass, entry.entry_id).async_remove()
    await async_sync_sidebar_dashboard(hass, removing_entry_id=entry.entry_id)
    async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")


async def _async_reload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> None:
    """Reload a growbox ConfigEntry unless an in-place CONFIG entity already handled it."""
    runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)
    if runtime_data is not None and runtime_data.coordinator.consume_reload_suppression():
        return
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
