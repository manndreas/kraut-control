"""The KrautControl integration."""

from __future__ import annotations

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
from .coercion import safe_enum, safe_float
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
from .entity_cleanup import cleanup_orphaned_capability_entities
from .frontend import (
    async_notify_frontend_update,
    async_setup_frontend,
    async_sync_sidebar_dashboard,
)
from .media_source import clear_ephemeral_ai_photos
from .models import KrautControlConfigEntry, KrautControlRuntimeData, async_get_domain_data
from .persistence import KrautControlStore, async_migrate_entry, seed_initial_run_state
from .repairs import delete_entry_repair_issues
from .services import async_setup_services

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
    default_phase = safe_enum(
        GrowthPhase, entry.data.get(CONF_INITIAL_PHASE), GrowthPhase.EARLY_VEG
    )
    default_mode = safe_enum(
        OperatingMode, entry.data.get(CONF_OPERATING_MODE), OperatingMode.AUTOPILOT
    )

    store = KrautControlStore(hass, entry.entry_id)
    state = await store.async_load(default_phase=default_phase, default_mode=default_mode)

    # Seed start timestamps and phase history on first boot or pre-history upgrade.
    if seed_initial_run_state(
        state,
        phase_day=int(entry.data.get(CONF_PHASE_DAY, DEFAULT_PHASE_DAY)),
        now_utc=dt_util.utcnow(),
    ):
        await store.async_save(state)

    domain_data = async_get_domain_data(hass)
    domain_arbiter = domain_data.lung_room
    startup_grace = domain_data.startup_grace

    hold_minutes = safe_float(
        entry.options.get(CONF_MANUAL_HOLD_MINUTES), DEFAULT_MANUAL_HOLD_MINUTES
    )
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
        if state.operating_mode is OperatingMode.MANUAL:
            coordinator.seed_missing_manual_targets()
        # Hydrate state before attaching listeners so initial sync cannot trigger false holds.
        await coordinator.async_config_entry_first_refresh()

        def _on_hold_refresh() -> None:
            if not coordinator.is_unloading:
                entry.async_create_task(
                    hass,
                    coordinator.async_request_refresh(),
                    name=f"{DOMAIN}_hold_refresh_{entry.entry_id}",
                )

        override_tracker.set_on_hold_changed(_on_hold_refresh)
        domain_arbiter.set_member_refresh_callback(
            coordinator.room_key,
            entry.entry_id,
            _on_hold_refresh,
        )
        override_tracker.async_start()
        coordinator.async_start_listeners()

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
        # Broadcast globally so sibling growbox cards pick up sidebar/guide/path changes too.
        async_notify_frontend_update(hass, topic="config")
        # Register reload listener last so setup mutations cannot trigger a reload.
        entry.async_on_unload(entry.add_update_listener(_async_reload_entry))
    except BaseException:
        # Catch BaseException (incl. CancelledError/ConfigEntryNotReady) to avoid leaking hooks.
        await _async_teardown_runtime(
            entry,
            coordinator=coordinator,
            override_tracker=override_tracker,
            persist_state=False,
        )
        if hasattr(entry, "runtime_data"):
            delattr(entry, "runtime_data")
        await async_sync_sidebar_dashboard(hass)
        raise
    return True


async def _async_teardown_runtime(
    entry: KrautControlConfigEntry,
    *,
    coordinator: KrautControlCoordinator,
    override_tracker: ManualOverrideTracker,
    persist_state: bool,
) -> None:
    """Detach callbacks, drain active ticks, unregister lung room, and stop listeners."""
    # Detach callbacks before shutting down so holds/exclusions flush cleanly under tick_lock.
    override_tracker.set_on_hold_changed(None)
    coordinator.domain_arbiter.set_member_refresh_callback(
        coordinator.room_key,
        entry.entry_id,
        None,
    )
    await coordinator.async_shutdown_entry(persist_state=persist_state)
    override_tracker.async_stop()


async def async_unload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> bool:
    """Unload a KrautControl ConfigEntry and clean up active listeners."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)
        if runtime_data is not None:
            await _async_teardown_runtime(
                entry,
                coordinator=runtime_data.coordinator,
                override_tracker=runtime_data.override_tracker,
                persist_state=True,
            )
        # Pass unloading_entry_id because HA has not yet transitioned this entry out of LOADED.
        await async_sync_sidebar_dashboard(hass, unloading_entry_id=entry.entry_id)
        async_notify_frontend_update(hass, topic="config")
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
    async_notify_frontend_update(hass, topic="config")


async def _async_reload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> None:
    """Reload a growbox ConfigEntry unless an in-place CONFIG entity already handled it."""
    runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)
    if runtime_data is not None and runtime_data.coordinator.consume_reload_suppression():
        return
    await hass.config_entries.async_reload(entry.entry_id)
