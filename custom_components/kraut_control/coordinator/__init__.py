"""DataUpdateCoordinator for KrautControl."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Never

from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_ON
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers.event import (
    EventStateChangedData,
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from ..activity_log import ActuatorActivityTracker
from ..adapters import (
    HardwareAdapter,
    ManualOverrideTracker,
    StartupGraceTracker,
)
from ..coercion import ensure_utc, is_finite_number, safe_enum
from ..coercion import opt_str as _opt_str
from ..const import (
    CONF_BASE_PHASE,
    CONF_GENETICS_TYPE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_WINDOW_SENSORS,
    DEFAULT_TICK_INTERVAL_SECONDS,
    DOMAIN,
    OPT_MANUAL_TARGET_MODE,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from ..engine import (
    MOTHER_ALLOWED_PHASES,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    FireShutdownLatch,
    GrowthPhase,
    LightsOnShiftState,
    LungRoomArbitrationResult,
    OperatingMode,
    OutdoorWeatherForecast,
    PersistentCounters,
    PhotoperiodWindow,
    RunType,
    SensorPlausibilityFault,
    SensorPlausibilityState,
    TickResult,
    TickSnapshot,
    advance_lights_on_shift,
    evaluate_effective_photoperiod,
    normalize_run_type,
)
from ..frontend import async_notify_frontend_update, async_sync_sidebar_dashboard
from ..identifiers import entry_display_name
from ..lung_room import LungRoomDomainCoordinator, merge_fire_shutdown_latches
from ..persistence import (
    KrautControlStore,
    LastRunSummary,
    StoredGrowboxState,
)
from ..runs.journal_service import (
    async_add_journal_entry as _async_add_journal_entry_impl,
)
from ..runs.journal_service import (
    async_delete_journal_entry as _async_delete_journal_entry_impl,
)
from ..runs.journal_service import (
    async_update_journal_entry as _async_update_journal_entry_impl,
)
from ..runs.repository import runs_of
from ..runs.snapshot_service import (
    async_capture_snapshot as _async_capture_snapshot_impl,
)
from ..runs.snapshot_service import (
    async_maybe_capture_scheduled_snapshot as _async_maybe_capture_scheduled_snapshot_impl,
)
from ..settings_catalog import SETTING_DEFINITIONS_BY_OPTION_KEY
from ..telemetry import read_binary, read_fire_detectors
from ..weather_forecast import WeatherForecastCache
from . import run_actions as _run_actions
from .activity import emit_lifecycle_activity as _emit_lifecycle_activity_impl
from .config import (
    async_update_lung_room_setting as _async_update_lung_room_setting_impl,
)
from .config import (
    build_controller_config as _build_controller_config_impl,
)
from .config import (
    build_effective_targets as _build_effective_targets_impl,
)
from .config import (
    compute_clamped_option_update,
    update_entry_in_place,
)
from .exclusions import (
    async_set_actuator_exclusion as _async_set_actuator_exclusion_impl,
)
from .faults import DeviceFaultDetail
from .irrigation import (
    IrrigationZoneRuntime,
)
from .irrigation import (
    async_clear_zone_lockout as _async_clear_zone_lockout_impl,
)
from .irrigation import (
    async_water_zone_now as _async_water_zone_now_impl,
)
from .read_models import ReadModelCache
from .run_actions import (
    CUSTOM_PHASE_PREFIX as _CUSTOM_PHASE_PREFIX,
)
from .run_actions import (
    FireShutdownInspection,
    inspect_fire_shutdown_state,
)
from .tick import ScheduledSnapshotRequest, async_execute_tick

if TYPE_CHECKING:
    from ..models import KrautControlConfigEntry

__all__ = [
    "FireShutdownInspection",
    "GrowboxCoordinatorData",
    "IrrigationZoneRuntime",
    "KrautControlCoordinator",
    "LungRoomDomainCoordinator",
    "ResolvedPhotoperiod",
    "inspect_fire_shutdown_state",
]

_LOGGER: Final = logging.getLogger(__name__)
_EMPTY_MAPPING: Final[Mapping[str, Never]] = MappingProxyType({})


def _iter_entity_ids(raw: object) -> tuple[str, ...]:
    """Normalize a bare string or iterable of entity IDs into deduplicated non-empty strings."""
    if isinstance(raw, str):
        return (cleaned,) if (cleaned := _opt_str(raw)) is not None else ()
    if not isinstance(raw, Iterable) or isinstance(raw, (bytes, bytearray, Mapping)):
        return ()
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if (cleaned := _opt_str(item)) is not None and (key := cleaned.lower()) not in seen:
            seen.add(key)
            out.append(cleaned)
    return tuple(out)


def _requires_sidebar_sync(key: str) -> bool:
    """Return True when updating option ``key`` requires syncing the sidebar dashboard."""
    defn = SETTING_DEFINITIONS_BY_OPTION_KEY.get(key)
    return defn is not None and defn.value_spec is not None and defn.value_spec.sync_sidebar


@dataclass(frozen=True, slots=True)
class ResolvedPhotoperiod:
    """Effective photoperiod evaluation accounting for any active gradual lights-on shift."""

    window: PhotoperiodWindow
    next_transition_utc: datetime | None
    effective_lights_on_time: time
    effective_hours_on: float
    active_shift: LightsOnShiftState | None
    completed_lights_on_time: time | None


@dataclass(frozen=True, slots=True)
class GrowboxCoordinatorData:
    """Latest evaluated snapshot + decision exposed to all KrautControl entities."""

    snapshot: TickSnapshot
    result: TickResult
    room_arbitration: LungRoomArbitrationResult | None
    irrigation_zones: dict[str, IrrigationZoneRuntime]
    sensor_degraded: bool
    in_startup_grace: bool
    room_manual_holds: Mapping[str, datetime] = _EMPTY_MAPPING
    room_exclusions: Mapping[str, datetime | None] = _EMPTY_MAPPING
    device_fault_reasons: tuple[str, ...] = ()
    device_fault_entities: tuple[str, ...] = ()
    device_fault_details: tuple[DeviceFaultDetail, ...] = ()
    room_power_fault_entities: tuple[str, ...] = ()
    sensor_plausibility_faults: tuple[SensorPlausibilityFault, ...] = ()


class KrautControlCoordinator(DataUpdateCoordinator[GrowboxCoordinatorData]):
    """Per-growbox coordinator bridging HA states/events to the pure ``engine``."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entry: KrautControlConfigEntry,
        store: KrautControlStore,
        state: StoredGrowboxState,
        startup_grace: StartupGraceTracker,
        override_tracker: ManualOverrideTracker,
        adapters: dict[str, HardwareAdapter],
        domain_arbiter: LungRoomDomainCoordinator,
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"{DOMAIN}_{entry.entry_id}",
            update_interval=timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS),
        )
        self.entry: KrautControlConfigEntry = entry
        self.store = store
        self.stored_state = state
        self.startup_grace = startup_grace
        self.override_tracker = override_tracker
        self.adapters = adapters
        self._domain_arbiter = domain_arbiter
        self._room_key: str | None = None
        self._unsub_critical: CALLBACK_TYPE | None = None
        self._unsub_pulse_timer: CALLBACK_TYPE | None = None
        self._fire_detector_ids_lower: frozenset[str] = frozenset()
        # Non-reentrant: mutating helpers must release _tick_lock before awaiting async_refresh().
        self._tick_lock = asyncio.Lock()
        self._suppress_reload_count = 0
        self._last_snapshot_failure_by_camera: dict[str, float] = {}
        self._pending_snapshot_request: ScheduledSnapshotRequest | None = None
        self._scheduled_snapshot_task: asyncio.Task[None] | None = None
        self._unloading: bool = False
        self._pending_immediate_refresh: bool = False
        self._immediate_refresh_task: asyncio.Task[None] | None = None
        self._state_revision: int = 0
        self._in_tick: bool = False
        self.plausibility_state: SensorPlausibilityState = SensorPlausibilityState()
        self.lung_plausibility_state: SensorPlausibilityState = SensorPlausibilityState()
        self._weather_forecast_cache = WeatherForecastCache()
        # Seed persisted holds and active action hints so HA restarts/reloads do not re-emit
        # duplicate Logbook alerts.
        self.activity = ActuatorActivityTracker(
            logged_manual_holds=(act_id for act_id in state.manual_holds if act_id.strip())
        )
        self.activity.logged_action_hint_codes.update(
            code
            for raw_code, _since in state.counters.action_hints.active_since
            if (code := _opt_str(raw_code)) is not None
        )
        if state.fire_shutdown is not None and state.fire_shutdown.active:
            self.activity.logged_safety_codes.add("emergency_fire_shutdown")
        self.read_model_cache = ReadModelCache()
        self.store.set_on_save(self._on_store_saved)
        self._register_initial_lung_room()

    def _register_initial_lung_room(self) -> None:
        """Register any configured Lung Room and reconcile persisted room exclusions."""
        lung_sub = self.lung_room_subentry
        if lung_sub is None:
            return
        self._room_key = self._domain_arbiter.register_growbox_room(
            self.entry.entry_id,
            lung_sub,
            self.override_tracker,
        )
        now_init = ensure_utc(dt_util.utcnow())
        # If a sibling already owns this room, adopt live arbiter exclusions and prune
        # stale persisted ones; only seed the arbiter from disk on cold first registration.
        if self._domain_arbiter.has_other_registered_entries(self._room_key, self.entry.entry_id):
            room_ad_lower = {
                aid.lower() for aid in self._domain_arbiter.room_adapters(self._room_key)
            }
            live_room_excl = self._domain_arbiter.active_room_exclusions(
                self._room_key,
                now_utc=now_init,
            )
            excluded = self.stored_state.excluded_actuators
            for aid in list(excluded):
                clean_aid = _opt_str(aid)
                if (
                    clean_aid is not None
                    and clean_aid.lower() in room_ad_lower
                    and aid not in live_room_excl
                ):
                    excluded.pop(aid, None)
            excluded.update(live_room_excl)
        else:
            self._domain_arbiter.restore_room_exclusions(
                self._room_key,
                self.stored_state.excluded_actuators,
                now_utc=now_init,
            )
        # Reconcile persisted P0 fire shutdown latches across sharing growboxes (fail-safe union)
        # so HA restarts or disabling one tent never drop an active shared-room fire latch.
        room_fire_latch = self._domain_arbiter.restore_room_fire_latch(
            self._room_key,
            self.stored_state.fire_shutdown,
        )
        if room_fire_latch is not None and room_fire_latch.active:
            prev_local = self.stored_state.fire_shutdown
            adopted_origin = (
                prev_local.origin_zone
                if (prev_local is not None and prev_local.active and prev_local.origin_zone)
                else (
                    "sibling_growbox"
                    if (
                        room_fire_latch.origin_zone == "growbox"
                        and room_fire_latch.source_growbox_id != self.entry.entry_id
                    )
                    else room_fire_latch.origin_zone
                )
            )
            merged_local = merge_fire_shutdown_latches(
                prev_local, room_fire_latch, room_key=self._room_key
            )
            if merged_local is not None:
                self.stored_state.fire_shutdown = FireShutdownLatch(
                    active=True,
                    triggered_at_utc=merged_local.triggered_at_utc,
                    triggered_by_entities=merged_local.triggered_by_entities,
                    origin_zone=adopted_origin,
                    source_growbox_id=merged_local.source_growbox_id,
                    room_key=self._room_key,
                )

    @property
    def is_primary_room_entry(self) -> bool:
        """Return True when this entry owns shared Lung-Room repair issues."""
        return self._domain_arbiter.is_primary_room_entry(self._room_key, self.entry.entry_id)

    @property
    def room_key(self) -> str | None:
        """Return the shared Lung-Room arbitration key for this growbox, if any."""
        return self._room_key

    @property
    def domain_arbiter(self) -> LungRoomDomainCoordinator:
        """Return the domain-level shared Lung-Room coordinator."""
        return self._domain_arbiter

    @property
    def tick_lock(self) -> asyncio.Lock:
        """Return the per-coordinator serialization lock shared by ticks and journal writes."""
        return self._tick_lock

    @property
    def is_unloading(self) -> bool:
        """Return True once entry shutdown/unload has started."""
        return self._unloading

    @property
    def state_revision(self) -> int:
        """Monotonic counter bumped on ticks, persisted saves, and in-place entry updates."""
        return self._state_revision

    def bump_state_revision(self) -> int:
        """Invalidate revision-keyed read-model caches after a coordinator state mutation."""
        self._state_revision += 1
        return self._state_revision

    def _on_store_saved(self) -> None:
        # Tick execution bumps state_revision once up front so mid-tick cache entries stay valid.
        if not self._in_tick:
            self.bump_state_revision()

    def last_snapshot_failure_for_camera(self, camera_entity_id: str) -> float | None:
        """Return monotonic timestamp of the last failed scheduled snapshot for one camera."""
        if (cam_id := _opt_str(camera_entity_id)) is None:
            return None
        return self._last_snapshot_failure_by_camera.get(cam_id.lower())

    def set_snapshot_failure_for_camera(self, camera_entity_id: str, value: float | None) -> None:
        """Record or clear the monotonic snapshot failure cooldown timestamp for one camera."""
        if (cam_id := _opt_str(camera_entity_id)) is None:
            return
        key = cam_id.lower()
        if value is None:
            self._last_snapshot_failure_by_camera.pop(key, None)
        elif is_finite_number(value):
            self._last_snapshot_failure_by_camera[key] = float(value) + 0.0

    @property
    def room_adapters(self) -> Mapping[str, HardwareAdapter]:
        """Return registered shared Lung-Room hardware adapters, if any."""
        return self._domain_arbiter.room_adapters(self._room_key)

    def active_room_exclusions(
        self,
        *,
        now_utc: datetime | None = None,
    ) -> dict[str, datetime | None]:
        """Return active explicit exclusions on linked shared Lung-Room actuators."""
        current = ensure_utc(dt_util.utcnow() if now_utc is None else now_utc)
        return self._domain_arbiter.active_room_exclusions(self._room_key, now_utc=current)

    @property
    def lung_room_subentry(self) -> ConfigSubentry | None:
        """Return the configured Lung Room subentry, if any."""
        for sub in self.entry.subentries.values():
            if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                return sub
        return None

    @property
    def custom_recipe_subentries(self) -> dict[str, ConfigSubentry]:
        """Return configured Custom Phase Recipe subentries keyed by subentry_id."""
        return {
            sub.subentry_id: sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_PHASE_RECIPE
        }

    @property
    def irrigation_zone_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Return configured Irrigation Zone subentries."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
        )

    @property
    def curing_container_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Return configured Curing Container subentries."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
        )

    @property
    def device_binding_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Return configured Device Binding (cross-device wiring) subentries."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING
        )

    def available_phase_options(self) -> list[str]:
        """Return selectable built-in phases plus custom recipe tokens (vegetative-only for mothers)."""
        if normalize_run_type(self.stored_state.current_run_metadata.run_type) is RunType.MOTHER:
            built_in = [p.value for p in GrowthPhase if p in MOTHER_ALLOWED_PHASES]
            custom = [
                f"{_CUSTOM_PHASE_PREFIX}{sid}"
                for sid in sorted(self.custom_recipe_subentries)
                if safe_enum(
                    GrowthPhase,
                    self.custom_recipe_subentries[sid].data.get(CONF_BASE_PHASE),
                    GrowthPhase.EARLY_FLOWER,
                )
                in MOTHER_ALLOWED_PHASES
            ]
            options = [*built_in, *custom]
            current = self.active_phase_option()
            if current and current not in options:
                options.append(current)
            return options
        built_in = [p.value for p in GrowthPhase]
        custom = [f"{_CUSTOM_PHASE_PREFIX}{sid}" for sid in sorted(self.custom_recipe_subentries)]
        return [*built_in, *custom]

    def active_phase_option(self) -> str:
        """Return the currently active phase option key."""
        recipe_id = self.stored_state.custom_recipe_subentry_id
        if recipe_id is not None and recipe_id in self.custom_recipe_subentries:
            return f"{_CUSTOM_PHASE_PREFIX}{recipe_id}"
        return self.stored_state.active_phase.value

    def fire_detector_entity_ids(self) -> tuple[str, ...]:
        """Return deduplicated fire/smoke/heat detector entity IDs across tent, Lung Room, and siblings."""
        return _run_actions.collect_entry_scope_fire_detectors(
            self.hass,
            self.entry,
            room_key=self._room_key,
        )

    def is_fire_shutdown_active(self) -> bool:
        """Return True when P0 fire shutdown is latched or a bound fire detector is active."""
        if self.stored_state.fire_shutdown is not None and self.stored_state.fire_shutdown.active:
            return True
        if self.data is not None and (
            self.data.result.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
            or (
                self.data.result.fire_shutdown_latch is not None
                and self.data.result.fire_shutdown_latch.active
            )
        ):
            return True
        if self._domain_arbiter.room_fire_latch(self._room_key) is not None:
            return True
        fire_ids = self.fire_detector_entity_ids()
        if fire_ids:
            alarm_on, _, _ = read_fire_detectors(self.hass, fire_ids)
            if alarm_on:
                return True
        return False

    def async_start_listeners(self) -> None:
        """Subscribe to immediate critical binary sensors (door, leak, fire, reservoir, windows)."""
        self.async_stop_listeners()
        if self._unloading:
            return
        watched: list[str] = []
        for key in (CONF_TENT_DOOR_SENSOR, CONF_LEAK_SENSOR):
            if (eid := _opt_str(self.entry.options.get(key))) is not None:
                watched.append(eid)
        fire_ids = self.fire_detector_entity_ids()
        self._fire_detector_ids_lower = frozenset(eid.lower() for eid in fire_ids)
        watched.extend(fire_ids)
        for irr_sub in self.irrigation_zone_subentries:
            if (res_id := _opt_str(irr_sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR))) is not None:
                watched.append(res_id)
        lung_sub = self.lung_room_subentry
        if lung_sub is not None:
            watched.extend(_iter_entity_ids(lung_sub.data.get(CONF_WINDOW_SENSORS)))
        unique_watched = sorted(_iter_entity_ids(watched))
        if unique_watched:
            self._unsub_critical = async_track_state_change_event(
                self.hass,
                unique_watched,
                self._async_on_critical_sensor_event,
            )

    def async_stop_listeners(self) -> None:
        """Unsubscribe critical sensor and pulse wakeup listeners."""
        if self._unsub_critical is not None:
            self._unsub_critical()
            self._unsub_critical = None
        if self._unsub_pulse_timer is not None:
            self._unsub_pulse_timer()
            self._unsub_pulse_timer = None

    async def _async_cancel_background_tasks(self) -> None:
        """Cancel and await tracked background tasks before draining ``_tick_lock``."""
        tasks = [
            task
            for task in (self._immediate_refresh_task, self._scheduled_snapshot_task)
            if task is not None and not task.done()
        ]
        for task in tasks:
            task.cancel()
        for task in tasks:
            with contextlib.suppress(asyncio.CancelledError):
                await task
        self._immediate_refresh_task = None
        self._scheduled_snapshot_task = None

    async def async_shutdown_entry(self, *, persist_state: bool = False) -> None:
        """Cancel background tasks, drain in-flight ticks, and unregister on unload."""
        self._unloading = True
        self._pending_snapshot_request = None
        self._pending_immediate_refresh = False
        self.async_stop_listeners()
        await self.async_shutdown()
        await self._async_cancel_background_tasks()
        # Drain any in-flight tick under _tick_lock before final save and room unregistration.
        async with self._tick_lock:
            self.async_stop_listeners()
            await self.async_shutdown()
            try:
                if persist_state:
                    now_utc = ensure_utc(dt_util.utcnow())
                    self.stored_state.manual_holds = self.override_tracker.active_holds(
                        now_utc=now_utc
                    )
                    merged_exclusions = dict(
                        self.override_tracker.active_exclusions(now_utc=now_utc)
                    )
                    merged_exclusions.update(self.active_room_exclusions(now_utc=now_utc))
                    self.stored_state.excluded_actuators = merged_exclusions
                    await self.store.async_save(self.stored_state)
            finally:
                self.store.set_on_save(None)
                await self._domain_arbiter.async_unregister_growbox(
                    self._room_key,
                    self.entry.entry_id,
                    now_utc=ensure_utc(dt_util.utcnow()),
                )

    async def _async_run_immediate_refresh(self) -> None:
        """Drain coalesced immediate refresh requests until idle or unloading."""
        try:
            while not self._unloading:
                self._pending_immediate_refresh = False
                await self.async_refresh()
                if not self._pending_immediate_refresh:
                    break
        except asyncio.CancelledError:
            raise
        except Exception:
            _LOGGER.exception(
                "Unexpected error during immediate refresh for %s",
                self.entry.entry_id,
            )
        finally:
            if self._immediate_refresh_task is asyncio.current_task():
                self._immediate_refresh_task = None
                self._pending_immediate_refresh = False

    @callback
    def _request_immediate_refresh(self) -> None:
        """Coalesce rapid critical-sensor and sub-tick wakeup triggers into one refresh task."""
        if self._unloading:
            return
        if self._immediate_refresh_task is not None and not self._immediate_refresh_task.done():
            self._pending_immediate_refresh = True
            return
        task = self.hass.async_create_task(
            self._async_run_immediate_refresh(),
            name=f"{DOMAIN}_immediate_refresh_{self.entry.entry_id}",
        )
        # HA runs tasks eagerly; avoid pinning an already-finished task when it completes inline.
        self._immediate_refresh_task = None if task.done() else task

    @callback
    def _async_on_critical_sensor_event(self, event: Event[EventStateChangedData]) -> None:
        """Trigger an immediate evaluation tick when door, window, leak, or fire state flips."""
        self._request_immediate_refresh()
        data = event.data
        entity_id = data.get("entity_id")
        new_state = data.get("new_state")
        if (
            self._room_key is not None
            and isinstance(entity_id, str)
            and entity_id.strip().lower() in self._fire_detector_ids_lower
            and new_state is not None
            and new_state.state == STATE_ON
        ):
            self._domain_arbiter.notify_room_members(
                self._room_key,
                exclude_entry_id=self.entry.entry_id,
            )

    @callback
    def handle_external_actuator_change(self, entity_id: str) -> None:
        """Immediately re-assert P0 OFF if a tent actuator exits P0 cutoff externally during fire."""
        if self._unloading or not self.is_fire_shutdown_active():
            return
        norm_eid = entity_id.strip().lower()
        for adapter in self.adapters.values():
            if not any(w.strip().lower() == norm_eid for w in adapter.watched_entity_ids):
                continue
            # Avoid tight retry loops when the last dispatch failed; the 30 s tick retries P0.
            if adapter.last_dispatch_failed:
                continue
            if adapter.requires_p0_cutoff():
                self._request_immediate_refresh()
                return

    def is_live_leak_detected(self) -> bool:
        """Return True if a configured growbox leak sensor is currently active."""
        leak_eid = _opt_str(self.entry.options.get(CONF_LEAK_SENSOR))
        return leak_eid is not None and read_binary(self.hass, leak_eid)

    def active_p0_emergency_reason(self) -> str | None:
        """Return the active P0 safety lockout code (fire > flood > thermal)."""
        if self.is_fire_shutdown_active():
            return ControllerStatus.EMERGENCY_FIRE_SHUTDOWN.value
        if self.is_live_leak_detected():
            return ControllerStatus.EMERGENCY_LEAK_LOCKOUT.value
        if self.stored_state.counters.thermal_shutoff_latched or (
            self.data is not None
            and self.data.result.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
        ):
            return ControllerStatus.EMERGENCY_THERMAL_CUTOFF.value
        return None

    def apply_tent_actuator_exclusion(
        self,
        matching_tent_ids: Iterable[str],
        *,
        excluded: bool,
        until_utc: datetime | None,
    ) -> None:
        """Update override tracker, stored state, and logbook debouncer for tent exclusions."""
        normalized_until = ensure_utc(until_utc) if (excluded and until_utc is not None) else None
        for act_id in _iter_entity_ids(matching_tent_ids):
            if excluded:
                self.override_tracker.set_exclusion(act_id, normalized_until)
                self.stored_state.excluded_actuators[act_id] = normalized_until
                self.stored_state.manual_holds.pop(act_id, None)
            else:
                self.override_tracker.clear_exclusion(act_id)
                self.override_tracker.clear_hold(act_id)
                self.stored_state.excluded_actuators.pop(act_id, None)
                self.stored_state.manual_holds.pop(act_id, None)
            self.activity.forget_actuator(act_id)

    def _resolve_photoperiod_inputs(
        self,
        *,
        cfg: ControllerConfig | None,
        targets: EffectivePhaseTargets | None,
        counters: PersistentCounters | None,
        fresh_config: bool,
    ) -> tuple[ControllerConfig, EffectivePhaseTargets, LightsOnShiftState | None]:
        """Resolve config, targets, and active shift state for photoperiod evaluation."""
        if cfg is not None:
            resolved_cfg = cfg
        elif fresh_config:
            resolved_cfg = self.build_controller_config()
        else:
            resolved_cfg = self.controller_config()
        if targets is not None:
            resolved_targets = targets
        elif fresh_config:
            resolved_targets = self.build_effective_targets()
        else:
            resolved_targets = self.effective_targets()
        if counters is not None:
            raw_shift = counters.lights_on_shift
        elif fresh_config or self.data is None:
            raw_shift = self.stored_state.counters.lights_on_shift
        else:
            raw_shift = self.data.result.counters.lights_on_shift
        return resolved_cfg, resolved_targets, raw_shift

    def resolve_effective_photoperiod(
        self,
        now_utc: datetime | None = None,
        local_dt: datetime | None = None,
        *,
        cfg: ControllerConfig | None = None,
        targets: EffectivePhaseTargets | None = None,
        counters: PersistentCounters | None = None,
        fresh_config: bool = False,
    ) -> ResolvedPhotoperiod:
        """Evaluate effective photoperiod state honoring any active gradual lights-on shift."""
        resolved_now = ensure_utc(dt_util.utcnow() if now_utc is None else now_utc)
        resolved_local = dt_util.as_local(resolved_now) if local_dt is None else local_dt
        resolved_cfg, resolved_targets, raw_shift = self._resolve_photoperiod_inputs(
            cfg=cfg,
            targets=targets,
            counters=counters,
            fresh_config=fresh_config,
        )
        active_shift, completed_on = advance_lights_on_shift(
            raw_shift,
            now_utc=resolved_now,
            local_dt=resolved_local,
            hours_on=resolved_targets.hours_on,
            lock_light_off=resolved_targets.lock_light_off,
            pre_dark_purge_minutes=resolved_cfg.pre_dark_purge_minutes,
        )
        # On the exact tick a shift finishes, snapshot.config still holds the pre-completion
        # lights_on_time while result.completed_lights_on_time carries the new target time.
        # Scope this carry-over to snapshot.config so callers passing fresh configs are untouched.
        tick_completed_on = (
            self.data.result.completed_lights_on_time
            if (
                self.data is not None
                and not fresh_config
                and active_shift is None
                and resolved_cfg is self.data.snapshot.config
            )
            else None
        )
        effective_completed_on = completed_on or tick_completed_on
        window, next_transition_utc, effective_on, effective_hours_on = (
            evaluate_effective_photoperiod(
                local_time=resolved_local.time(),
                base_lights_on_time=effective_completed_on or resolved_cfg.lights_on_time,
                shift=active_shift,
                hours_on=resolved_targets.hours_on,
                lock_light_off=resolved_targets.lock_light_off,
                pre_dark_purge_minutes=resolved_cfg.pre_dark_purge_minutes,
                local_dt=resolved_local,
                now_utc=resolved_now,
            )
        )
        return ResolvedPhotoperiod(
            window=window,
            next_transition_utc=next_transition_utc,
            effective_lights_on_time=effective_on,
            effective_hours_on=effective_hours_on,
            active_shift=active_shift,
            completed_lights_on_time=effective_completed_on,
        )

    def is_currently_lights_on(self) -> bool:
        """Evaluate the live photoperiod window right now (never relies on cached ticks)."""
        return self.resolve_effective_photoperiod(fresh_config=True).window.is_lights_on

    def camera_capture_block_key(self, *, allow_dark: bool = False) -> str | None:
        """Return the translation key blocking camera capture now, or ``None`` when allowed.

        Single source of truth for every camera trigger (manual, scheduled-style, journal
        attachment, AI check, UI hint). P0 fire shutdown unconditionally blocks snapshots;
        standby, latched thermal shutoff, live leaks, and P0 emergencies count as dark.
        """
        if self.is_fire_shutdown_active():
            return "emergency_fire_shutdown_snapshot_blocked"
        status = self.data.result.status if self.data is not None else None
        effectively_lit = (
            self.stored_state.operating_mode is not OperatingMode.STANDBY
            and not self.stored_state.counters.thermal_shutoff_latched
            and not self.is_live_leak_detected()
            and status
            not in (
                ControllerStatus.EMERGENCY_FIRE_SHUTDOWN,
                ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
                ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
            )
            and self.is_currently_lights_on()
        )
        if effectively_lit:
            return None
        # Flowering dark-period guard is unconditional (Invariant 4), even with allow_dark.
        if self.build_effective_targets().dark_period_light_leak_guard:
            return "dark_period_flowering_snapshot_blocked"
        return None if allow_dark else "dark_period_snapshot_blocked"

    def suppress_next_reload(self) -> None:
        """Suppress the next ``_async_reload_entry`` triggered by an in-place entry update."""
        self._suppress_reload_count += 1

    def consume_reload_suppression(self) -> bool:
        """Return True once per in-place CONFIG entity option update."""
        if self._suppress_reload_count > 0:
            self._suppress_reload_count -= 1
            return True
        return False

    def _sync_active_entry_genetics(self, genetics_type: str) -> None:
        """Update ``entry.data[CONF_GENETICS_TYPE]`` in-place without triggering entry reload."""
        clean_genetics = _opt_str(genetics_type)
        if (
            clean_genetics is None
            or str(self.entry.data.get(CONF_GENETICS_TYPE, "")) == clean_genetics
        ):
            return
        update_entry_in_place(
            self.hass,
            self.entry,
            data={**self.entry.data, CONF_GENETICS_TYPE: clean_genetics},
            coordinator=self,
        )

    def _sync_active_entry_lights_on_time(self, lights_on_time: time) -> None:
        """Update ``entry.data[CONF_LIGHTS_ON_TIME]`` in-place without triggering entry reload."""
        formatted = lights_on_time.strftime("%H:%M:%S")
        if str(self.entry.data.get(CONF_LIGHTS_ON_TIME, "")) == formatted:
            return
        update_entry_in_place(
            self.hass,
            self.entry,
            data={**self.entry.data, CONF_LIGHTS_ON_TIME: formatted},
            coordinator=self,
        )

    async def _async_reset_manual_climate_loop_locked(self) -> None:
        """Reset and persist manual PI state under ``_tick_lock``, rolling back on error."""
        prev_counters = self.stored_state.counters
        _run_actions._reset_climate_loop_for_target_switch(self)
        try:
            await self.store.async_save(self.stored_state)
        except BaseException:
            self.stored_state.counters = prev_counters
            raise

    async def async_update_option_value(
        self,
        key: str,
        value: object,
        *,
        unset: bool = False,
    ) -> None:
        """Persist a ``CONFIG`` number/switch adjustment into ``entry.options`` without reload."""
        if self._unloading:
            return
        async with self.tick_lock:
            if self._unloading:
                return
            prev_val = self.entry.options.get(key)
            if unset:
                new_opts = dict(self.entry.options)
                new_opts.pop(key, None)
            else:
                new_opts = compute_clamped_option_update(self.entry.options, key, value)
            if (
                key == OPT_MANUAL_TARGET_MODE
                and prev_val != new_opts.get(key)
                and self.stored_state.operating_mode is OperatingMode.MANUAL
            ):
                # Persist climate-loop PI reset before updating entry.options so failed saves
                # roll back atomically without leaving entry.options diverged from counters.
                await self._async_reset_manual_climate_loop_locked()
            update_entry_in_place(
                self.hass,
                self.entry,
                options=new_opts,
                coordinator=self,
            )
        if self._unloading:
            return
        await self.async_refresh()
        async_notify_frontend_update(self.hass, entry_id=self.entry.entry_id, topic="config")
        if _requires_sidebar_sync(key):
            await async_sync_sidebar_dashboard(self.hass)

    def find_archived_run(self, run_id: str) -> LastRunSummary | None:
        """Look up an archived run by ID (case-insensitive)."""
        return runs_of(self.stored_state).find_archived(run_id)

    # Delegated run/phase/schedule/tending, irrigation, exclusion, snapshot, and journal actions.
    seed_missing_manual_targets = _run_actions.seed_missing_manual_targets
    async_set_operating_mode = _run_actions.async_set_operating_mode
    async_select_phase_option = _run_actions.async_select_phase_option
    async_start_maintenance_pause = _run_actions.async_start_maintenance_pause
    async_resume_autopilot = _run_actions.async_resume_autopilot
    inspect_fire_shutdown_state = _run_actions.inspect_fire_shutdown_state
    async_acknowledge_fire_shutdown = _run_actions.async_acknowledge_fire_shutdown
    async_snooze_action_hint = _run_actions.async_snooze_action_hint
    async_trigger_inspection_light = _run_actions.async_trigger_inspection_light
    async_shift_lights_on_time = _run_actions.async_shift_lights_on_time
    async_set_phase_plan = _run_actions.async_set_phase_plan
    async_start_new_run = _run_actions.async_start_new_run
    async_set_phase_day = _run_actions.async_set_phase_day
    async_reset_carbon_filter_wear = _run_actions.async_reset_carbon_filter_wear
    async_reset_setup_recommendations = _run_actions.async_reset_setup_recommendations
    async_sync_reconfigured_state = _run_actions.async_sync_reconfigured_state
    async_finish_run = _run_actions.async_finish_run
    async_update_run_metadata = _run_actions.async_update_run_metadata
    async_set_actuator_exclusion = _async_set_actuator_exclusion_impl
    async_update_lung_room_setting = _async_update_lung_room_setting_impl
    async_water_zone_now = _async_water_zone_now_impl
    async_clear_zone_lockout = _async_clear_zone_lockout_impl
    async_capture_snapshot = _async_capture_snapshot_impl
    async_add_journal_entry = _async_add_journal_entry_impl
    async_update_journal_entry = _async_update_journal_entry_impl
    async_delete_journal_entry = _async_delete_journal_entry_impl
    emit_lifecycle_activity = _emit_lifecycle_activity_impl

    @callback
    def async_update_listeners(self) -> None:
        """Notify entity listeners and tick-subscribed KrautControl frontend WS clients."""
        super().async_update_listeners()
        async_notify_frontend_update(self.hass, entry_id=self.entry.entry_id, topic="tick")

    @callback
    def async_notify_journal_updated(self) -> None:
        """Notify entity listeners and journal-subscribed KrautControl frontend WS clients."""
        super().async_update_listeners()
        async_notify_frontend_update(self.hass, entry_id=self.entry.entry_id, topic="journal")

    def queue_scheduled_snapshot(self, request: ScheduledSnapshotRequest) -> None:
        """Record a due scheduled snapshot to run as a tracked task after ``_tick_lock`` releases."""
        if not self._unloading:
            self._pending_snapshot_request = request

    async def _async_run_scheduled_snapshot(self, request: ScheduledSnapshotRequest) -> None:
        """Execute one deferred post-tick scheduled snapshot task safely."""
        try:
            await _async_maybe_capture_scheduled_snapshot_impl(
                self,
                now_utc=request.now_utc,
                local_dt=request.local_dt,
                photo_win=request.photo_win,
                targets=request.targets,
                cfg=request.cfg,
                growbox_env=request.growbox_env,
                result=request.result,
            )
        except asyncio.CancelledError:
            raise
        except Exception:
            _LOGGER.exception(
                "Unexpected error during scheduled snapshot capture for %s",
                self.entry.entry_id,
            )
        finally:
            if self._scheduled_snapshot_task is asyncio.current_task():
                self._scheduled_snapshot_task = None

    def _start_scheduled_snapshot_task(self, request: ScheduledSnapshotRequest) -> None:
        """Launch at most one concurrent post-tick scheduled snapshot task per growbox."""
        if self._unloading or (
            self._scheduled_snapshot_task is not None and not self._scheduled_snapshot_task.done()
        ):
            return
        task = self.hass.async_create_task(
            self._async_run_scheduled_snapshot(request),
            name=f"{DOMAIN}_scheduled_snapshot_{self.entry.entry_id}",
        )
        # HA runs tasks eagerly; avoid pinning an already-finished task when it completes inline.
        self._scheduled_snapshot_task = None if task.done() else task

    def _unloading_data_or_raise(self) -> GrowboxCoordinatorData:
        """Return cached tick data during unload or raise ``UpdateFailed`` when uninitialized."""
        if self.data is not None:
            return self.data
        raise UpdateFailed("Coordinator is unloading")

    async def _async_update_data(self) -> GrowboxCoordinatorData:
        """Gather live HA states, execute pure ``evaluate_tick``, and apply commands."""
        if self._unloading:
            return self._unloading_data_or_raise()
        async with self._tick_lock:
            if self._unloading:
                return self._unloading_data_or_raise()
            self._pending_snapshot_request = None
            self.bump_state_revision()
            self._in_tick = True
            try:
                data = await async_execute_tick(self)
                pending_snap = self._pending_snapshot_request
            finally:
                self._in_tick = False
                self._pending_snapshot_request = None
        # Start slow camera HTTP I/O only after _tick_lock is released so emergency interrupts,
        # command dispatch, and pulse-end cutoffs are never blocked by camera timeouts.
        if pending_snap is not None and not self._unloading:
            self._start_scheduled_snapshot_task(pending_snap)
        return data

    def growbox_display_name(self) -> str:
        """Return user-facing display name for this growbox."""
        return entry_display_name(self.entry)

    def _schedule_pulse_wakeup(self, next_utc: datetime | None) -> None:
        """Schedule a point-in-time refresh for sub-tick pulse or contact-delay deadlines."""
        if self._unsub_pulse_timer is not None:
            self._unsub_pulse_timer()
            self._unsub_pulse_timer = None
        if next_utc is None or self._unloading:
            return

        @callback
        def _on_timer(_fired_at: datetime) -> None:
            self._unsub_pulse_timer = None
            self._request_immediate_refresh()

        # 500ms floor prevents tight zero-delay refresh loops if next_utc already passed.
        target_utc = ensure_utc(next_utc)
        min_fire = ensure_utc(dt_util.utcnow()) + timedelta(milliseconds=500)
        self._unsub_pulse_timer = async_track_point_in_utc_time(
            self.hass,
            _on_timer,
            max(target_utc, min_fire),
        )

    def effective_targets(self) -> EffectivePhaseTargets:
        """Return active phase targets (using latest tick snapshot when available)."""
        if self.data is not None:
            return self.data.snapshot.targets
        return self.build_effective_targets()

    def controller_config(self) -> ControllerConfig:
        """Return active controller config (using latest tick snapshot when available)."""
        if self.data is not None:
            return self.data.snapshot.config
        return self.build_controller_config()

    def build_controller_config(self) -> ControllerConfig:
        """Build immutable ``ControllerConfig`` for this growbox entry."""
        room_targets = self._domain_arbiter.room_targets(self._room_key)
        room_has_heater = room_targets is not None and room_targets.heater_id is not None
        return _build_controller_config_impl(
            self.entry,
            self.lung_room_subentry,
            room_has_heater=room_has_heater,
        )

    def build_effective_targets(self, *, ignore_manual: bool = False) -> EffectivePhaseTargets:
        """Resolve active ``EffectivePhaseTargets`` for this growbox entry."""
        return _build_effective_targets_impl(
            self.entry,
            self.stored_state,
            self.custom_recipe_subentries,
            ignore_manual=ignore_manual,
        )

    async def async_refresh_outdoor_forecast(
        self,
        *,
        now_utc: datetime,
        local_dt: datetime,
    ) -> OutdoorWeatherForecast | None:
        """Fetch cached optional outdoor weather forecast (fails silently on errors)."""
        entity_id = _opt_str(self.entry.options.get(CONF_OUTDOOR_WEATHER_ENTITY))
        if entity_id is None or not entity_id.lower().startswith("weather."):
            self._weather_forecast_cache.clear()
            return None
        return await self._weather_forecast_cache.async_get_outdoor_forecast(
            self.hass,
            entity_id,
            now_utc=now_utc,
            local_dt=local_dt,
        )
