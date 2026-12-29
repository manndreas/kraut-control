"""The KrautControl integration."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from datetime import datetime
from typing import Final

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_platform
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util

from .adapters import (
    HardwareAdapter,
    ManualOverrideTracker,
    build_tent_adapters,
)
from .coercion import ensure_utc, opt_float, safe_enum, safe_int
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
from .persistence import (
    KrautControlStore,
    StoredGrowboxState,
    async_migrate_entry,
    seed_initial_run_state,
)
from .repairs import delete_entry_repair_issues
from .services import async_setup_services
from .settings_catalog import get_numeric_bounds

__all__ = [
    "CONFIG_SCHEMA",
    "PLATFORMS",
    "async_migrate_entry",
    "async_remove_entry",
    "async_setup",
    "async_setup_entry",
    "async_unload_entry",
]

_LOGGER: Final = logging.getLogger(__name__)
CONFIG_SCHEMA: Final = cv.config_entry_only_config_schema(DOMAIN)

PLATFORMS: Final[tuple[Platform, ...]] = (
    Platform.SELECT,
    Platform.SENSOR,
    Platform.BINARY_SENSOR,
    Platform.NUMBER,
    Platform.SWITCH,
    Platform.BUTTON,
    Platform.CLIMATE,
)


def _get_runtime_data[T](entry: ConfigEntry[T]) -> KrautControlRuntimeData | None:
    """Return ``entry.runtime_data`` when it holds a live ``KrautControlRuntimeData``."""
    runtime_data: object = getattr(entry, "runtime_data", None)
    return runtime_data if isinstance(runtime_data, KrautControlRuntimeData) else None


def _resolve_manual_hold_minutes(raw: object) -> float:
    """Resolve and clamp configured manual-hold minutes against catalog bounds."""
    min_hold, max_hold, _step = get_numeric_bounds(CONF_MANUAL_HOLD_MINUTES)
    parsed = opt_float(raw)
    # 0 explicitly disables hold latching (matches catalog min_value=0); reject negatives/non-finite.
    if parsed is None or parsed < min_hold:
        return float(DEFAULT_MANUAL_HOLD_MINUTES)
    return min(max_hold, parsed) + 0.0


def _merge_exclusion_expiry(
    existing: datetime | None,
    candidate: datetime | None,
) -> datetime | None:
    """Return indefinite (``None``) or the later of two UTC exclusion timestamps."""
    if existing is None or candidate is None:
        return None
    return existing if existing >= candidate else candidate


def _resolve_persisted_holds(
    holds: Mapping[str, datetime],
    adapter_by_lower: Mapping[str, str],
) -> dict[str, datetime]:
    """Filter persisted holds to live adapters, normalizing key casing and whitespace."""
    scoped: dict[str, datetime] = {}
    for raw_aid, until in holds.items():
        if (aid := adapter_by_lower.get(raw_aid.strip().lower())) is None:
            continue
        norm_until = ensure_utc(until)
        if aid not in scoped or norm_until > scoped[aid]:
            scoped[aid] = norm_until
    return scoped


def _resolve_persisted_exclusions(
    exclusions: Mapping[str, datetime | None],
    adapter_by_lower: Mapping[str, str],
) -> dict[str, datetime | None]:
    """Filter persisted exclusions to live adapters, merging duplicate-case keys safely."""
    scoped: dict[str, datetime | None] = {}
    for raw_aid, until in exclusions.items():
        if (aid := adapter_by_lower.get(raw_aid.strip().lower())) is None:
            continue
        norm_until = ensure_utc(until) if until is not None else None
        if aid in scoped:
            scoped[aid] = _merge_exclusion_expiry(scoped[aid], norm_until)
        else:
            scoped[aid] = norm_until
    return scoped


def _restore_persisted_overrides(
    override_tracker: ManualOverrideTracker,
    state: StoredGrowboxState,
    adapters: Mapping[str, HardwareAdapter],
    *,
    now_utc: datetime,
) -> None:
    """Restore unexpired persisted exclusions and manual holds for live tent adapters."""
    adapter_by_lower = {aid.strip().lower(): aid for aid in adapters}
    # Restore exclusions before holds so explicit exclusions immediately suppress stale holds.
    override_tracker.restore_exclusions(
        _resolve_persisted_exclusions(state.excluded_actuators, adapter_by_lower),
        now_utc=now_utc,
    )
    override_tracker.restore_holds(
        _resolve_persisted_holds(state.manual_holds, adapter_by_lower),
        now_utc=now_utc,
    )


async def _async_load_and_seed_state(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> tuple[KrautControlStore, StoredGrowboxState]:
    """Load persisted growbox state and seed initial timestamps/phase history if missing."""
    default_phase = safe_enum(
        GrowthPhase, entry.data.get(CONF_INITIAL_PHASE), GrowthPhase.EARLY_VEG
    )
    default_mode = safe_enum(
        OperatingMode, entry.data.get(CONF_OPERATING_MODE), OperatingMode.AUTOPILOT
    )
    store = KrautControlStore(hass, entry.entry_id)
    state = await store.async_load(default_phase=default_phase, default_mode=default_mode)

    # Seed start timestamps and phase history on first boot or pre-history upgrade.
    phase_day = max(1, safe_int(entry.data.get(CONF_PHASE_DAY), DEFAULT_PHASE_DAY))
    if seed_initial_run_state(state, phase_day=phase_day, now_utc=ensure_utc(dt_util.utcnow())):
        await store.async_save(state)
    return store, state


def _attach_runtime_hooks(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    *,
    coordinator: KrautControlCoordinator,
    override_tracker: ManualOverrideTracker,
) -> None:
    """Attach override/lung-room refresh callbacks and start event listeners."""

    @callback
    def _on_hold_refresh() -> None:
        if not coordinator.is_unloading:
            _ = entry.async_create_task(
                hass,
                coordinator.async_request_refresh(),
                name=f"{DOMAIN}_hold_refresh_{entry.entry_id}",
            )

    override_tracker.set_on_hold_changed(_on_hold_refresh)
    coordinator.domain_arbiter.set_member_refresh_callback(
        coordinator.room_key,
        entry.entry_id,
        _on_hold_refresh,
    )
    override_tracker.async_start()
    coordinator.async_start_listeners()


def _cancel_pending_store_save(store: KrautControlStore) -> None:
    """Disarm any queued ``Store`` delayed-write timer and final-write hook."""
    # KrautControlStore wraps HA's Store without a cancel helper; disarm its timer,
    # final-write bus listener, and buffered payload so failed setups never flush later.
    raw_store = store._store
    raw_store._data = None
    raw_store._async_cleanup_delay_listener()
    raw_store._async_cleanup_final_write_listener()
    raw_store.make_read_only()


async def _async_teardown_runtime(
    entry: KrautControlConfigEntry,
    *,
    coordinator: KrautControlCoordinator,
    override_tracker: ManualOverrideTracker,
    persist_state: bool,
) -> None:
    """Detach callbacks, drain active ticks, unregister lung room, and stop listeners."""
    try:
        # Detach callbacks before shutting down so holds/exclusions flush cleanly under tick_lock.
        override_tracker.set_on_hold_changed(None)
        coordinator.domain_arbiter.set_member_refresh_callback(
            coordinator.room_key,
            entry.entry_id,
            None,
        )
        await coordinator.async_shutdown_entry(persist_state=persist_state)
    finally:
        override_tracker.async_stop()
        if not persist_state:
            _cancel_pending_store_save(coordinator.store)


async def _async_unload_loaded_platforms(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> None:
    """Unload any platforms already set up for ``entry`` during an aborted setup."""
    loaded_platforms = tuple(
        dict.fromkeys(
            platform.domain
            for platform in entity_platform.async_get_platforms(hass, DOMAIN)
            if getattr(platform.config_entry, "entry_id", None) == entry.entry_id
        )
    )
    if not loaded_platforms:
        return
    try:
        await hass.config_entries.async_unload_platforms(entry, loaded_platforms)
    except Exception:
        _LOGGER.debug(
            "Failed unloading partially setup platforms %s for %s",
            loaded_platforms,
            entry.entry_id,
            exc_info=True,
        )


async def _async_cleanup_failed_setup(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    *,
    coordinator: KrautControlCoordinator,
    override_tracker: ManualOverrideTracker,
) -> None:
    """Tear down partial runtime state without masking the original setup exception."""
    await _async_unload_loaded_platforms(hass, entry)
    try:
        await _async_teardown_runtime(
            entry,
            coordinator=coordinator,
            override_tracker=override_tracker,
            persist_state=False,
        )
    except Exception:
        _LOGGER.debug(
            "Failed tearing down runtime for %s after setup error",
            entry.entry_id,
            exc_info=True,
        )
    if hasattr(entry, "runtime_data"):
        delattr(entry, "runtime_data")
    try:
        await async_sync_sidebar_dashboard(hass)
    except Exception:
        _LOGGER.debug(
            "Failed syncing sidebar dashboard after setup error for %s",
            entry.entry_id,
            exc_info=True,
        )


def _has_other_active_growbox(hass: HomeAssistant, *, excluding_entry_id: str) -> bool:
    """Return True when another loaded, non-unloading KrautControl growbox remains active."""
    for other in hass.config_entries.async_entries(DOMAIN):
        if other.entry_id == excluding_entry_id or other.state is not ConfigEntryState.LOADED:
            continue
        other_runtime = _get_runtime_data(other)
        if other_runtime is not None and not other_runtime.coordinator.is_unloading:
            return True
    return False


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
    store, state = await _async_load_and_seed_state(hass, entry)

    domain_data = async_get_domain_data(hass)
    startup_grace = domain_data.startup_grace
    override_tracker = ManualOverrideTracker(
        hass,
        hold_minutes=_resolve_manual_hold_minutes(entry.options.get(CONF_MANUAL_HOLD_MINUTES)),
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
    _restore_persisted_overrides(
        override_tracker,
        state,
        adapters,
        now_utc=ensure_utc(dt_util.utcnow()),
    )

    coordinator = KrautControlCoordinator(
        hass,
        entry=entry,
        store=store,
        state=state,
        startup_grace=startup_grace,
        override_tracker=override_tracker,
        adapters=adapters,
        domain_arbiter=domain_data.lung_room,
    )
    try:
        if state.operating_mode is OperatingMode.MANUAL:
            coordinator.seed_missing_manual_targets()
        # Hydrate state before attaching listeners so initial sync cannot trigger false holds.
        await coordinator.async_config_entry_first_refresh()
        _attach_runtime_hooks(
            hass,
            entry,
            coordinator=coordinator,
            override_tracker=override_tracker,
        )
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
        await _async_cleanup_failed_setup(
            hass,
            entry,
            coordinator=coordinator,
            override_tracker=override_tracker,
        )
        raise
    return True


async def async_unload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> bool:
    """Unload a KrautControl ConfigEntry and clean up active listeners."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        runtime_data = _get_runtime_data(entry)
        if runtime_data is not None:
            await _async_teardown_runtime(
                entry,
                coordinator=runtime_data.coordinator,
                override_tracker=runtime_data.override_tracker,
                persist_state=True,
            )
        # Pass unloading_entry_id so sidebar sync recognizes an in-progress unload/reload.
        await async_sync_sidebar_dashboard(hass, unloading_entry_id=entry.entry_id)
        async_notify_frontend_update(hass, topic="config")
        if not _has_other_active_growbox(hass, excluding_entry_id=entry.entry_id):
            clear_ephemeral_ai_photos(hass)
    return unload_ok


async def async_remove_entry[T](hass: HomeAssistant, entry: ConfigEntry[T]) -> None:
    """Remove persisted growbox storage and repair issues when a ConfigEntry is deleted."""
    delete_entry_repair_issues(hass, entry.entry_id)
    await KrautControlStore(hass, entry.entry_id).async_remove()
    await async_sync_sidebar_dashboard(hass, removing_entry_id=entry.entry_id)
    async_notify_frontend_update(hass, topic="config")


async def _async_reload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> None:
    """Reload a growbox ConfigEntry unless an in-place CONFIG entity already handled it."""
    runtime_data = _get_runtime_data(entry)
    if runtime_data is not None and (
        runtime_data.coordinator.is_unloading
        or runtime_data.coordinator.consume_reload_suppression()
    ):
        return
    await hass.config_entries.async_reload(entry.entry_id)
