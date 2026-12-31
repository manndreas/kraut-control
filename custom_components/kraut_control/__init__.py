"""The KrautControl integration."""

from __future__ import annotations

import copy
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_platform
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from .activity_log import clear_activity_buffer, ensure_activity_buffer, prune_activity_buffer
from .adapters import (
    HardwareAdapter,
    ManualOverrideTracker,
    build_tent_adapters,
)
from .cameras import normalize_tent_cameras
from .coercion import (
    clamp_finite_float,
    ensure_utc,
    iter_entity_ids,
    opt_float,
    opt_str,
    safe_enum,
    safe_float,
    safe_int,
    strict_finite_float,
)
from .const import (
    CONF_CO2_SENSOR,
    CONF_FIRE_DETECTORS,
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MIN_DIM_PERCENT,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_MIN_DIM_PERCENT,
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
from .models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
    async_get_domain_data,
    get_loaded_runtime_data,
)
from .persistence import (
    KrautControlStore,
    StoredGrowboxState,
    async_migrate_entry,
    seed_initial_run_state,
)
from .repairs import delete_entry_repair_issues
from .services import async_setup_services
from .settings_catalog import SETTING_DEFINITIONS_BY_OPTION_KEY, get_numeric_bounds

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
    Platform.CALENDAR,
)

# Options whose changes refresh the sidebar dashboard without tearing down entities.
_SIDEBAR_SYNC_OPTION_KEYS: Final[frozenset[str]] = frozenset(
    {
        CONF_TENT_CAMERAS,
        *(
            key
            for key, defn in SETTING_DEFINITIONS_BY_OPTION_KEY.items()
            if defn.value_spec is not None and defn.value_spec.sync_sidebar
        ),
    }
)


@dataclass(frozen=True, slots=True)
class _SetupSnapshot:
    """Structural config-entry fingerprint that requires a full entry reload on change."""

    title: str
    data: dict[str, object]
    subentries: dict[str, tuple[str, str, dict[str, object]]]
    manual_hold_minutes: float
    min_dim_percent: float
    power_sensor: str | None
    tent_door_sensor: str | None
    leak_sensor: str | None
    fire_detectors: tuple[str, ...]
    co2_sensor: str | None
    ppfd_sensor: str | None
    has_calibrated_nominal_ppfd: bool


@dataclass(frozen=True, slots=True)
class _EntrySnapshots:
    """Cached structural and sidebar-sync snapshots for a loaded config entry."""

    setup: _SetupSnapshot
    sidebar: dict[str, object]


_ENTRY_SNAPSHOTS_KEY: Final[HassKey[dict[str, _EntrySnapshots]]] = HassKey(
    "kraut_control_entry_snapshots"
)


def _entry_snapshots(hass: HomeAssistant) -> dict[str, _EntrySnapshots]:
    """Return or initialize the per-instance config-entry snapshot registry."""
    snapshots = hass.data.get(_ENTRY_SNAPSHOTS_KEY)
    if snapshots is None:
        snapshots = {}
        hass.data[_ENTRY_SNAPSHOTS_KEY] = snapshots
    return snapshots


def _setup_snapshot(entry: ConfigEntry[Any]) -> _SetupSnapshot:
    """Return the structural inputs setup, adapters, listeners, and platforms depend on."""
    opts = entry.options
    nominal_ppfd = strict_finite_float(opts.get(CONF_NOMINAL_PPFD_UMOL))
    # Normalize structural defaults so saving an OptionsFlow with untouched defaults never
    # triggers a spurious reload when an omitted key is materialized at its default value.
    return _SetupSnapshot(
        title=entry.title,
        data=copy.deepcopy(dict(entry.data)),
        subentries={
            sub_id: (sub.subentry_type, sub.title, copy.deepcopy(dict(sub.data)))
            for sub_id, sub in sorted(entry.subentries.items())
        },
        manual_hold_minutes=_resolve_manual_hold_minutes(opts.get(CONF_MANUAL_HOLD_MINUTES)),
        min_dim_percent=clamp_finite_float(
            safe_float(opts.get(CONF_MIN_DIM_PERCENT), DEFAULT_MIN_DIM_PERCENT),
            minimum=0.0,
            maximum=100.0,
        ),
        power_sensor=opt_str(opts.get(CONF_POWER_SENSOR)),
        tent_door_sensor=opt_str(opts.get(CONF_TENT_DOOR_SENSOR)),
        leak_sensor=opt_str(opts.get(CONF_LEAK_SENSOR)),
        fire_detectors=tuple(
            sorted(eid.lower() for eid in iter_entity_ids(opts.get(CONF_FIRE_DETECTORS)))
        ),
        co2_sensor=opt_str(opts.get(CONF_CO2_SENSOR)),
        ppfd_sensor=opt_str(opts.get(CONF_PPFD_SENSOR)),
        has_calibrated_nominal_ppfd=nominal_ppfd is not None and nominal_ppfd > 0.0,
    )


def _sidebar_snapshot(entry: ConfigEntry[Any]) -> dict[str, object]:
    """Return normalized values of live options that affect the sidebar dashboard layout."""
    opts = entry.options
    snapshot: dict[str, object] = {}
    for key in _SIDEBAR_SYNC_OPTION_KEYS:
        if key == CONF_TENT_CAMERAS:
            snapshot[key] = normalize_tent_cameras(opts.get(CONF_TENT_CAMERAS))
            continue
        defn = SETTING_DEFINITIONS_BY_OPTION_KEY[key]
        assert defn.value_spec is not None
        raw = opts.get(key, defn.value_spec.default)
        if defn.value_spec.value_type == "number":
            snapshot[key] = safe_float(raw, float(defn.value_spec.default)) + 0.0
        else:
            snapshot[key] = copy.deepcopy(raw)
    return snapshot


def _store_entry_snapshots(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    setup: _SetupSnapshot | None = None,
    sidebar: dict[str, object] | None = None,
) -> None:
    """Record the latest structural and sidebar snapshots for ``entry``."""
    _entry_snapshots(hass)[entry.entry_id] = _EntrySnapshots(
        setup=_setup_snapshot(entry) if setup is None else setup,
        sidebar=_sidebar_snapshot(entry) if sidebar is None else sidebar,
    )


def _clear_entry_snapshots(hass: HomeAssistant, entry_id: str) -> None:
    """Drop cached snapshots for ``entry_id`` on unload, failed setup, or removal."""
    snapshots = hass.data.get(_ENTRY_SNAPSHOTS_KEY)
    if snapshots is not None:
        snapshots.pop(entry_id, None)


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
        if coordinator.is_unloading:
            return
        if coordinator.is_fire_shutdown_active():
            coordinator.request_immediate_refresh()
            return
        _ = entry.async_create_task(
            hass,
            coordinator.async_request_refresh(),
            name=f"{DOMAIN}_hold_refresh_{entry.entry_id}",
        )

    override_tracker.set_on_hold_changed(_on_hold_refresh)
    override_tracker.set_on_external_state_change(coordinator.handle_external_actuator_change)
    coordinator.domain_arbiter.set_member_refresh_callback(
        coordinator.room_key,
        entry.entry_id,
        _on_hold_refresh,
    )
    override_tracker.async_start()
    coordinator.async_start_listeners()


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
        override_tracker.set_on_external_state_change(None)
        coordinator.domain_arbiter.set_member_refresh_callback(
            coordinator.room_key,
            entry.entry_id,
            None,
        )
        await coordinator.async_shutdown_entry(persist_state=persist_state)
    finally:
        override_tracker.async_stop()
        if not persist_state:
            coordinator.store.close()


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
    _clear_entry_snapshots(hass, entry.entry_id)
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
    return any(
        other.entry_id != excluding_entry_id and get_loaded_runtime_data(other) is not None
        for other in hass.config_entries.async_entries(DOMAIN)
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
    ensure_activity_buffer(hass)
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
        # Snapshot right before registering the listener so setup mutations are captured.
        _store_entry_snapshots(hass, entry)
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
        _clear_entry_snapshots(hass, entry.entry_id)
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
            clear_activity_buffer(hass)
    return unload_ok


async def async_remove_entry[T](hass: HomeAssistant, entry: ConfigEntry[T]) -> None:
    """Remove persisted growbox storage and repair issues when a ConfigEntry is deleted."""
    _clear_entry_snapshots(hass, entry.entry_id)
    ent_ids = (
        tuple(
            item.entity_id
            for item in er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)
        )
        if isinstance(getattr(hass, "data", None), dict) and er.DATA_REGISTRY in hass.data
        else ()
    )
    dev_ids = (
        tuple(
            item.id
            for item in dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
        )
        if isinstance(getattr(hass, "data", None), dict) and dr.DATA_REGISTRY in hass.data
        else ()
    )
    prune_activity_buffer(
        hass,
        entry_id=entry.entry_id,
        entity_ids=ent_ids,
        device_ids=dev_ids,
    )
    delete_entry_repair_issues(hass, entry.entry_id)
    await KrautControlStore(hass, entry.entry_id).async_remove()
    await async_sync_sidebar_dashboard(hass, removing_entry_id=entry.entry_id)
    async_notify_frontend_update(hass, topic="config")


async def _async_reload_entry(hass: HomeAssistant, entry: KrautControlConfigEntry) -> None:
    """Apply live option edits in place, or reload when structural entry config changed."""
    runtime_data = _get_runtime_data(entry)
    if runtime_data is None:
        await hass.config_entries.async_reload(entry.entry_id)
        return

    coordinator = runtime_data.coordinator
    if coordinator.is_unloading:
        return

    snapshots = _entry_snapshots(hass)
    if coordinator.consume_reload_suppression():
        # Keep the stored baseline aligned after suppressed in-place data/subentry updates so
        # a later non-structural OptionsFlow edit does not see a stale structural diff.
        if entry.entry_id in snapshots:
            _store_entry_snapshots(hass, entry)
        return

    prev = snapshots.get(entry.entry_id)
    current_setup = _setup_snapshot(entry)
    if prev is not None and current_setup == prev.setup:
        current_sidebar = _sidebar_snapshot(entry)
        sidebar_changed = current_sidebar != prev.sidebar
        _store_entry_snapshots(hass, entry, setup=current_setup, sidebar=current_sidebar)
        coordinator.bump_state_revision()
        await coordinator.async_refresh()
        if coordinator.is_unloading:
            return
        if sidebar_changed:
            await async_sync_sidebar_dashboard(hass)
        async_notify_frontend_update(
            hass,
            entry_id=None if sidebar_changed else entry.entry_id,
            topic="config",
        )
        return

    await hass.config_entries.async_reload(entry.entry_id)
