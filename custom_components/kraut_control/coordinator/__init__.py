"""DataUpdateCoordinator for KrautControl."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import CALLBACK_TYPE, Context, Event, HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.event import (
    EventStateChangedData,
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from ..adapters import (
    HardwareAdapter,
    ManualOverrideTracker,
    StartupGraceTracker,
)
from ..const import (
    CONF_BASE_PHASE,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_PH_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_NAME,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_TICK_INTERVAL_SECONDS,
    DOMAIN,
    JOURNAL_CATEGORY_NOTE,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_VPD_OFFSET_KPA,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from ..engine import (
    ActuatorCommand,
    ActuatorStateSnapshot,
    ControllerConfig,
    EffectivePhaseTargets,
    FusedChannelResult,
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    OperatingMode,
    PhotoperiodWindow,
    PriorityTier,
    SubstrateType,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    evaluate_irrigation_zone,
    evaluate_photoperiod_window,
    evaluate_tick,
    reconcile_lung_room_assist,
)
from ..frontend import async_sync_sidebar_dashboard
from ..journal_service import (
    async_add_journal_entry as _async_add_journal_entry_impl,
)
from ..journal_service import (
    async_capture_snapshot as _async_capture_snapshot_impl,
)
from ..journal_service import (
    async_delete_journal_entry as _async_delete_journal_entry_impl,
)
from ..journal_service import (
    async_delete_snapshot as _async_delete_snapshot_impl,
)
from ..journal_service import (
    async_maybe_capture_scheduled_snapshot as _async_maybe_capture_scheduled_snapshot_impl,
)
from ..journal_service import (
    async_update_journal_entry as _async_update_journal_entry_impl,
)
from ..journal_service import (
    locate_journal_entry as _locate_journal_entry_impl,
)
from ..logbook import (
    ActivityDebouncer,
    async_fire_activity_event,
    async_fire_command_event,
    command_state_transition,
    is_manual_command_reason,
    priority_code,
    resolve_device_and_status_entity,
)
from ..lung_room import LungRoomDomainCoordinator
from ..repairs import sync_coordinator_repairs
from ..run_lifecycle import (
    UNSET,
    apply_finish_run,
    apply_phase_change,
    apply_set_phase_day,
    apply_start_new_run,
    apply_update_run_metadata,
    async_maybe_auto_export,
)
from ..store import (
    KrautControlStore,
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    RunSnapshotRecord,
    StoredGrowboxState,
)
from ..telemetry import (
    is_binary_unavailable,
    read_binary,
    read_curing_containers,
    read_growbox_zone,
    read_lung_room_zone,
    read_numeric,
    read_outdoor_zone,
    read_standalone_power_watts,
    read_temperature_c,
)
from ..telemetry import (
    opt_str as _opt_str,
)
from ..telemetry import (
    safe_enum as _safe_enum,
)
from .config import (
    async_set_actuator_exclusion as _async_set_actuator_exclusion_impl,
)
from .config import (
    async_sync_room_exclusions_to_siblings as _async_sync_room_exclusions_impl,
)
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
)
from .telemetry import (
    collect_device_faults as _collect_device_faults_impl,
)
from .telemetry import (
    emit_safety_and_hold_activities as _emit_safety_and_hold_activities_impl,
)

__all__ = [
    "GrowboxCoordinatorData",
    "IrrigationZoneRuntime",
    "KrautControlCoordinator",
    "LungRoomDomainCoordinator",
    "custom_recipe_label",
]

_LOGGER = logging.getLogger(__name__)
_CUSTOM_PHASE_PREFIX = "recipe:"


@dataclass(frozen=True, slots=True)
class IrrigationZoneRuntime:
    """Evaluated telemetry + decision for one configured Irrigation Zone."""

    config: IrrigationZoneConfig
    telemetry: IrrigationZoneTelemetry
    result: IrrigationZoneResult


@dataclass(frozen=True, slots=True)
class GrowboxCoordinatorData:
    """Latest evaluated snapshot + decision exposed to all KrautControl entities."""

    snapshot: TickSnapshot
    result: TickResult
    room_arbitration: LungRoomArbitrationResult | None
    irrigation_zones: dict[str, IrrigationZoneRuntime]
    sensor_degraded: bool
    in_startup_grace: bool
    room_manual_holds: Mapping[str, datetime] = field(default_factory=dict)
    room_exclusions: Mapping[str, datetime | None] = field(default_factory=dict)
    device_fault_reasons: tuple[str, ...] = ()
    device_fault_entities: tuple[str, ...] = ()
    room_power_fault_entities: tuple[str, ...] = ()


class KrautControlCoordinator(DataUpdateCoordinator[GrowboxCoordinatorData]):
    """Per-growbox coordinator bridging HA states/events to the pure ``engine``."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entry: ConfigEntry[Any],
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
        self.entry = entry
        self.store = store
        self.stored_state = state
        self.startup_grace = startup_grace
        self.override_tracker = override_tracker
        self.adapters = adapters
        self._domain_arbiter = domain_arbiter
        self._room_key: str | None = None
        self._unsub_critical: CALLBACK_TYPE | None = None
        self._unsub_pulse_timer: CALLBACK_TYPE | None = None
        self._tick_lock = asyncio.Lock()
        self._suppress_reload_count = 0
        self._last_snapshot_failure_utc: datetime | None = None
        self._activity_debouncer = ActivityDebouncer()
        self._logged_safety_codes: set[str] = set()
        self._logged_irrigation_safety_codes: set[tuple[str, str]] = set()
        self._logged_manual_holds: set[str] = set(state.manual_holds)
        self._pending_hold_release_log: set[str] = set()

        lung_sub = self.lung_room_subentry
        if lung_sub is not None:
            self._room_key = self._domain_arbiter.register_growbox_room(
                entry.entry_id,
                lung_sub,
                override_tracker,
            )
            now_init = dt_util.utcnow()
            if self._domain_arbiter.has_other_registered_entries(self._room_key, entry.entry_id):
                room_ad = self._domain_arbiter.room_adapters(self._room_key)
                live_room_excl = self._domain_arbiter.active_room_exclusions(
                    self._room_key,
                    now_utc=now_init,
                )
                for aid in list(state.excluded_actuators):
                    if aid in room_ad and aid not in live_room_excl:
                        state.excluded_actuators.pop(aid, None)
                state.excluded_actuators.update(live_room_excl)
            else:
                self._domain_arbiter.restore_room_exclusions(
                    self._room_key,
                    state.excluded_actuators,
                    now_utc=now_init,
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
    def last_snapshot_failure_utc(self) -> datetime | None:
        """Return timestamp of the last failed scheduled snapshot attempt."""
        return self._last_snapshot_failure_utc

    @last_snapshot_failure_utc.setter
    def last_snapshot_failure_utc(self, value: datetime | None) -> None:
        self._last_snapshot_failure_utc = value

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
        current = dt_util.utcnow() if now_utc is None else now_utc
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

    def available_phase_options(self) -> list[str]:
        """Return all selectable built-in phases plus custom recipe tokens."""
        built_in = [p.value for p in GrowthPhase]
        custom = [f"{_CUSTOM_PHASE_PREFIX}{sid}" for sid in sorted(self.custom_recipe_subentries)]
        return [*built_in, *custom]

    def active_phase_option(self) -> str:
        """Return the currently active phase option key."""
        recipe_id = self.stored_state.custom_recipe_subentry_id
        if recipe_id is not None and recipe_id in self.custom_recipe_subentries:
            return f"{_CUSTOM_PHASE_PREFIX}{recipe_id}"
        return self.stored_state.active_phase.value

    def async_start_listeners(self) -> None:
        """Subscribe to immediate critical binary sensors (tent door, leak, windows)."""
        self.async_stop_listeners()
        watched: list[str] = []
        for key in (CONF_TENT_DOOR_SENSOR, CONF_LEAK_SENSOR):
            if (eid := _opt_str(self.entry.options.get(key))) is not None:
                watched.append(eid)
        for irr_sub in self.irrigation_zone_subentries:
            if (res_id := _opt_str(irr_sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR))) is not None:
                watched.append(res_id)
        lung_sub = self.lung_room_subentry
        if lung_sub is not None:
            for win_id in lung_sub.data.get(CONF_WINDOW_SENSORS, ()):
                if isinstance(win_id, str) and win_id:
                    watched.append(win_id)
        if watched:
            self._unsub_critical = async_track_state_change_event(
                self.hass,
                sorted(set(watched)),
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

    async def async_shutdown_entry(self) -> None:
        """Cleanly unregister from the domain Lung-Room arbiter on entry unload."""
        self.async_stop_listeners()
        await self._domain_arbiter.async_unregister_growbox(
            self._room_key,
            self.entry.entry_id,
            now_utc=dt_util.utcnow(),
        )

    @callback
    def _async_on_critical_sensor_event(self, _event: Event[EventStateChangedData]) -> None:
        """Trigger an immediate evaluation tick when door, window, or leak state flips."""
        self.hass.async_create_task(self.async_refresh())

    async def async_set_operating_mode(self, mode: OperatingMode) -> None:
        """Switch between ``Autopilot``, ``Advisor``, and ``Standby`` immediately."""
        self.stored_state.operating_mode = mode
        await self.store.async_save(self.stored_state)
        await self.async_refresh()
        await async_sync_sidebar_dashboard(self.hass)

    async def async_select_phase_option(self, option: str) -> None:
        """Activate a built-in ``GrowthPhase`` or custom recipe."""
        now = dt_util.utcnow()
        recipe_id: str | None = None
        recipe_name: str | None = None
        if option.startswith(_CUSTOM_PHASE_PREFIX):
            sub_id = option.removeprefix(_CUSTOM_PHASE_PREFIX)
            sub = self.custom_recipe_subentries.get(sub_id)
            if sub is None:
                msg = f"Unknown custom phase recipe '{option}'"
                raise ValueError(msg)
            recipe_id = sub_id
            recipe_name = str(sub.data.get(CONF_RECIPE_NAME, sub.title))
            base_raw = str(sub.data.get(CONF_BASE_PHASE, GrowthPhase.EARLY_FLOWER.value))
            next_phase = GrowthPhase(base_raw)
        else:
            next_phase = GrowthPhase(option)

        prev_phase = apply_phase_change(
            self.stored_state,
            now=now,
            next_phase=next_phase,
            custom_recipe_subentry_id=recipe_id,
            custom_recipe_name=recipe_name,
        )
        if prev_phase is not next_phase:
            self._emit_lifecycle_activity(
                kind="phase_change",
                reason_key="phase_change",
                from_state=prev_phase.value,
                to_state=next_phase.value,
            )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()
        await async_sync_sidebar_dashboard(self.hass)

    async def async_start_maintenance_pause(
        self,
        *,
        minutes: float = DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    ) -> None:
        """Engage a timed tending pause and gentle inspection dim."""
        duration = max(1.0, minutes)
        self.stored_state.maintenance_pause_until = dt_util.utcnow() + timedelta(minutes=duration)
        self._emit_lifecycle_activity(
            kind="maintenance",
            reason_key="paused_tending",
            detail=str(round(duration)),
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_resume_autopilot(self) -> None:
        """Clear Maintenance Pause, Inspection Light, Manual Holds, and Actuator Exclusions."""
        self.stored_state.maintenance_pause_until = None
        self.stored_state.inspection_light_until = None
        self.stored_state.manual_holds.clear()
        self.stored_state.excluded_actuators.clear()
        self._logged_manual_holds.clear()
        self._pending_hold_release_log.clear()
        self._activity_debouncer.clear()
        self.override_tracker.clear_hold()
        self.override_tracker.clear_exclusion()
        self._domain_arbiter.clear_room_holds(self._room_key)
        siblings_to_refresh = await self._async_sync_room_exclusions_to_siblings(
            cleared_all_room=True
        )
        self._emit_lifecycle_activity(
            kind="resume_autopilot",
            reason_key="optimal",
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()
        for sibling_coord in siblings_to_refresh:
            await sibling_coord.async_refresh()

    def apply_tent_actuator_exclusion(
        self,
        matching_tent_ids: list[str],
        *,
        excluded: bool,
        until_utc: datetime | None,
    ) -> None:
        """Update override tracker, stored state, and logbook debouncer for tent exclusions."""
        for act_id in matching_tent_ids:
            if excluded:
                self.override_tracker.set_exclusion(act_id, until_utc)
                self.stored_state.excluded_actuators[act_id] = until_utc
                self.stored_state.manual_holds.pop(act_id, None)
                self._logged_manual_holds.discard(act_id)
                self._pending_hold_release_log.discard(act_id)
            else:
                self.override_tracker.clear_exclusion(act_id)
                self.override_tracker.clear_hold(act_id)
                self.stored_state.excluded_actuators.pop(act_id, None)
                self.stored_state.manual_holds.pop(act_id, None)
                self._logged_manual_holds.discard(act_id)
                self._pending_hold_release_log.discard(act_id)
            self._activity_debouncer.forget(act_id)

    async def async_set_actuator_exclusion(
        self,
        actuator_entity_id: str,
        *,
        excluded: bool = True,
        duration_minutes: float | None = None,
        extend: bool = False,
    ) -> None:
        """Temporarily or indefinitely exclude one managed actuator (P0 cutoffs remain active)."""
        await _async_set_actuator_exclusion_impl(
            self,
            actuator_entity_id,
            excluded=excluded,
            duration_minutes=duration_minutes,
            extend=extend,
        )

    async def _async_sync_room_exclusions_to_siblings(
        self,
        *,
        actuator_id: str | None = None,
        excluded: bool = False,
        until_utc: datetime | None = None,
        cleared_all_room: bool = False,
    ) -> list[KrautControlCoordinator]:
        """Mirror shared Lung-Room actuator exclusions into sibling growbox stores."""
        return await _async_sync_room_exclusions_impl(
            self,
            actuator_id=actuator_id,
            excluded=excluded,
            until_utc=until_utc,
            cleared_all_room=cleared_all_room,
        )

    def is_currently_lights_on(self) -> bool:
        """Evaluate the live photoperiod window right now (never relies on cached ticks)."""
        local_now = dt_util.as_local(dt_util.utcnow())
        targets = self._build_effective_targets()
        cfg = self._build_controller_config()
        return evaluate_photoperiod_window(
            local_now.time(),
            lights_on_time=cfg.lights_on_time,
            hours_on=targets.hours_on,
            lock_light_off=targets.lock_light_off,
            local_dt=local_now,
        ).is_lights_on

    async def async_trigger_inspection_light(self, *, minutes: float = 10.0) -> None:
        """Temporarily turn on gentle inspection lighting (e.g. for checking drying buds).

        Refused in read-only Advisor mode and during a guarded photoperiod flowering dark period.
        """
        growbox_name = str(self.entry.data.get(CONF_NAME, self.entry.title or DEFAULT_NAME))
        if self.stored_state.operating_mode is OperatingMode.ADVISOR:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="advisor_mode_inspection_blocked",
                translation_placeholders={"growbox": growbox_name},
            )
        targets = self._build_effective_targets()
        if targets.dark_period_light_leak_guard:
            cfg = self._build_controller_config()
            local_now = dt_util.as_local(dt_util.utcnow())
            photo_win = evaluate_photoperiod_window(
                local_now.time(),
                lights_on_time=cfg.lights_on_time,
                hours_on=targets.hours_on,
                lock_light_off=targets.lock_light_off,
                local_dt=local_now,
            )
            if not photo_win.is_lights_on:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="dark_period_inspection_blocked",
                    translation_placeholders={"growbox": growbox_name},
                )
        self.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(
            minutes=max(1.0, minutes)
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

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
        if str(self.entry.data.get(CONF_GENETICS_TYPE, "")) == genetics_type:
            return
        self.suppress_next_reload()
        changed = self.hass.config_entries.async_update_entry(
            self.entry,
            data={**self.entry.data, CONF_GENETICS_TYPE: genetics_type},
        )
        if not changed:
            self._suppress_reload_count = max(0, self._suppress_reload_count - 1)

    async def async_update_option_value(self, key: str, value: Any) -> None:
        """Persist a ``CONFIG`` number/switch adjustment into ``entry.options`` without reload."""
        self._suppress_reload_count += 1
        new_opts = compute_clamped_option_update(self.entry.options, key, value)
        changed = self.hass.config_entries.async_update_entry(self.entry, options=new_opts)
        if not changed:
            self._suppress_reload_count = max(0, self._suppress_reload_count - 1)
        await self.async_refresh()
        if key in (OPT_VPD_OFFSET_KPA, OPT_DAY_TEMP_OFFSET_C, OPT_NIGHT_TEMP_OFFSET_C):
            await async_sync_sidebar_dashboard(self.hass)

    async def async_update_lung_room_setting(self, key: str, value: float | bool) -> None:
        """Persist a Lung-Room ``CONFIG`` number/switch setting and sync shared sibling growboxes."""
        await _async_update_lung_room_setting_impl(self, key, value)

    async def async_water_zone_now(self, subentry_id: str) -> None:
        """Trigger a single watchdog-bounded manual watering pulse on ``subentry_id``."""
        sub = self.entry.subentries.get(subentry_id)
        if sub is not None and (act_id := _opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))):
            self.override_tracker.clear_hold(act_id)
        prev = self.stored_state.irrigation_zones.get(
            subentry_id,
            IrrigationZonePersistentState(),
        )
        self.stored_state.irrigation_zones[subentry_id] = replace(
            prev,
            manual_pulse_requested=True,
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_clear_zone_lockout(self, subentry_id: str) -> None:
        """Reset a latched irrigation lockout on ``subentry_id`` after grower inspection."""
        prev = self.stored_state.irrigation_zones.get(
            subentry_id,
            IrrigationZonePersistentState(),
        )
        self.stored_state.irrigation_zones[subentry_id] = IrrigationZonePersistentState(
            daily_runtime_seconds=prev.daily_runtime_seconds,
            last_completed_watering_at=prev.last_completed_watering_at,
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_start_new_run(
        self,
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
    ) -> None:
        """Archive any active run (without clobbering post-harvest archives) and start a fresh run."""
        now = dt_util.utcnow()
        prev_unmet_demand = self.stored_state.counters.unmet_demand
        prev_phase = self.stored_state.active_phase
        archived_summary = apply_start_new_run(
            self.hass,
            self.entry,
            self.stored_state,
            now=now,
            initial_phase=initial_phase,
            run_name=run_name,
            phase_day=phase_day,
            operating_mode=operating_mode,
            genetics_type=genetics_type,
            cultivar=cultivar,
            breeder=breeder,
            plant_count=plant_count,
            substrate_note=substrate_note,
        )
        if self.stored_state.current_run_metadata.genetics_type:
            self._sync_active_entry_genetics(self.stored_state.current_run_metadata.genetics_type)
        if archived_summary is not None:
            await async_maybe_auto_export(
                self.hass,
                self.entry,
                self.stored_state,
                archived_summary,
                save_export=None,
                now=now,
                unmet_demand_override=prev_unmet_demand,
                advisor_phase_override=prev_phase,
            )
        self._emit_lifecycle_activity(
            kind="run_started",
            reason_key="run_started",
            to_state=initial_phase.value,
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()
        await async_sync_sidebar_dashboard(self.hass)

    async def async_set_phase_day(self, phase_day: int) -> None:
        """Adjust the current phase day (1..365) for mid-grow onboarding or corrections."""
        apply_set_phase_day(self.stored_state, now=dt_util.utcnow(), phase_day=phase_day)
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_finish_run(
        self,
        *,
        next_phase: GrowthPhase = GrowthPhase.DRYING,
        notes: str | None = None,
        save_export: bool | None = None,
        dry_yield_grams: float | None = None,
    ) -> LastRunSummary | None:
        """Finish the active cultivation run, archive telemetry, and enter Drying or Curing."""
        now = dt_util.utcnow()
        summary = apply_finish_run(
            self.hass,
            self.entry,
            self.stored_state,
            now=now,
            next_phase=next_phase,
            notes=notes,
            dry_yield_grams=dry_yield_grams,
        )
        if summary is not None:
            await async_maybe_auto_export(
                self.hass,
                self.entry,
                self.stored_state,
                summary,
                save_export=save_export,
                now=now,
            )
        self._emit_lifecycle_activity(
            kind="run_finished",
            reason_key="run_finished",
            to_state=next_phase.value,
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()
        await async_sync_sidebar_dashboard(self.hass)
        return self.stored_state.last_run_summary

    async def async_update_run_metadata(
        self,
        *,
        run_id: str | None = None,
        run_name: Any = UNSET,
        cultivar: Any = UNSET,
        breeder: Any = UNSET,
        genetics_type: Any = UNSET,
        plant_count: Any = UNSET,
        substrate_note: Any = UNSET,
        dry_yield_grams: Any = UNSET,
    ) -> tuple[str, RunMetadata, float | None]:
        """Update cultivar, genetics, substrate, or dry yield metadata on an active or archived run."""
        async with self._tick_lock:
            try:
                is_active, target_run_id, updated_meta, new_entry_genetics = (
                    apply_update_run_metadata(
                        self.entry,
                        self.stored_state,
                        run_id=run_id,
                        run_name=run_name,
                        cultivar=cultivar,
                        breeder=breeder,
                        genetics_type=genetics_type,
                        plant_count=plant_count,
                        substrate_note=substrate_note,
                        dry_yield_grams=dry_yield_grams,
                    )
                )
            except KeyError as err:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="run_not_found",
                    translation_placeholders={"run_id": str(run_id or "")},
                ) from err
            if is_active and new_entry_genetics is not None:
                self._sync_active_entry_genetics(new_entry_genetics)
            await self.store.async_save(self.stored_state)

        if is_active and new_entry_genetics is not None:
            await self.async_refresh()
        else:
            self.async_update_listeners()

        if is_active:
            total_kwh = self.stored_state.counters.energy_kwh_current_run
        else:
            matched = self._find_archived_run(target_run_id)
            total_kwh = matched.total_energy_kwh if matched is not None else 0.0
        from ..store import compute_yield_grams_per_kwh

        g_per_kwh = compute_yield_grams_per_kwh(updated_meta.dry_yield_grams, total_kwh)
        return target_run_id, updated_meta, g_per_kwh

    def _find_archived_run(self, run_id: str) -> LastRunSummary | None:
        key = run_id.strip().lower()
        for run in self.stored_state.run_history:
            if run.run_id.lower() == key:
                return run
        latest = self.stored_state.last_run_summary
        if latest is not None and latest.run_id.lower() == key:
            return latest
        return None

    def find_archived_run(self, run_id: str) -> LastRunSummary | None:
        """Look up an archived run by ID (case-insensitive)."""
        return self._find_archived_run(run_id)

    async def async_capture_snapshot(
        self,
        *,
        allow_dark: bool = False,
        slot_key: str = "manual",
    ) -> RunSnapshotRecord | None:
        """Capture an on-demand JPEG snapshot from the linked tent camera."""
        return await _async_capture_snapshot_impl(
            self,
            allow_dark=allow_dark,
            slot_key=slot_key,
        )

    def resolve_target_run_id(self, run_id: str | None) -> str:
        """Return canonical run ID for ``run_id`` (active run or matching archived run)."""
        req = run_id.strip() if isinstance(run_id, str) and run_id.strip() else None
        if req is None or req.lower() in ("current", self.stored_state.current_run_id.lower()):
            return self.stored_state.current_run_id
        found = self._find_archived_run(req)
        return found.run_id if found is not None else req

    async def async_add_journal_entry(
        self,
        *,
        text: str,
        category: str = JOURNAL_CATEGORY_NOTE,
        attach_snapshot: bool = False,
        use_latest_snapshot: bool = False,
        timestamp: datetime | str | None = None,
        run_id: str | None = None,
    ) -> tuple[RunJournalEntry, str | None]:
        """Record a dated grow-journal note with climate context (live or Recorder backfill)."""
        return await _async_add_journal_entry_impl(
            self,
            text=text,
            category=category,
            attach_snapshot=attach_snapshot,
            use_latest_snapshot=use_latest_snapshot,
            timestamp=timestamp,
            run_id=run_id,
        )

    def _locate_journal_entry(
        self,
        entry_id: str,
        *,
        run_id: str | None = None,
    ) -> tuple[bool, LastRunSummary | None, int, RunJournalEntry]:
        """Locate ``entry_id`` in the active run or archived runs."""
        return _locate_journal_entry_impl(self, entry_id, run_id=run_id)

    async def async_update_journal_entry(
        self,
        *,
        entry_id: str,
        text: Any = UNSET,
        category: Any = UNSET,
        timestamp: Any = UNSET,
        snapshot_path: Any = UNSET,
        run_id: str | None = None,
    ) -> tuple[RunJournalEntry, str]:
        """Edit an existing grow journal entry on an active or archived run."""
        return await _async_update_journal_entry_impl(
            self,
            entry_id=entry_id,
            text=text,
            category=category,
            timestamp=timestamp,
            snapshot_path=snapshot_path,
            run_id=run_id,
        )

    async def async_delete_journal_entry(
        self,
        *,
        entry_id: str,
        run_id: str | None = None,
    ) -> str:
        """Delete a grow journal entry from an active or archived run."""
        return await _async_delete_journal_entry_impl(
            self,
            entry_id=entry_id,
            run_id=run_id,
        )

    async def async_delete_snapshot(
        self,
        *,
        file_path: str,
        run_id: str | None = None,
    ) -> dict[str, Any]:
        """Delete a snapshot from run state, unlink journal refs, remove JPEG, and sync timelapse."""
        return await _async_delete_snapshot_impl(
            self,
            file_path=file_path,
            run_id=run_id,
        )

    async def _async_maybe_capture_scheduled_snapshot(
        self,
        *,
        now_utc: datetime,
        local_dt: datetime,
        photo_win: PhotoperiodWindow,
        targets: EffectivePhaseTargets,
        cfg: ControllerConfig,
        growbox_env: ZoneEnvironment,
        result: TickResult,
    ) -> bool:
        return await _async_maybe_capture_scheduled_snapshot_impl(
            self,
            now_utc=now_utc,
            local_dt=local_dt,
            photo_win=photo_win,
            targets=targets,
            cfg=cfg,
            growbox_env=growbox_env,
            result=result,
        )

    async def _async_update_data(self) -> GrowboxCoordinatorData:
        """Gather live HA states, execute pure ``evaluate_tick``, and apply commands."""
        async with self._tick_lock:
            return await self._async_execute_tick()

    def _rollover_daily_budget_if_needed(self, today_iso: str) -> bool:
        """Reset daily irrigation runtime caps on local midnight rollover."""
        if self.stored_state.daily_budget_date == today_iso:
            return False
        self.stored_state.daily_budget_date = today_iso
        self.stored_state.counters = replace(
            self.stored_state.counters,
            daily_irrigation_seconds=(),
        )
        for z_id, z_st in list(self.stored_state.irrigation_zones.items()):
            self.stored_state.irrigation_zones[z_id] = replace(
                z_st,
                daily_runtime_seconds=0.0,
            )
        return True

    def _select_winning_tent_commands(
        self, commands: tuple[ActuatorCommand, ...]
    ) -> dict[str, ActuatorCommand]:
        winning_by_entity: dict[str, ActuatorCommand] = {}
        for cmd in commands:
            adapter = self.adapters.get(cmd.actuator_id)
            if adapter is None:
                continue
            for eid in adapter.watched_entity_ids:
                prev_cmd = winning_by_entity.get(eid)
                if prev_cmd is None or _command_rank(cmd) < _command_rank(prev_cmd):
                    winning_by_entity[eid] = cmd
        return winning_by_entity

    def _select_winning_irrigation_commands(
        self,
        irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
        prev_zone_states: Mapping[str, IrrigationZonePersistentState],
    ) -> list[tuple[ActuatorCommand, str, str]]:
        # Outside Autopilot still dispatch manual pulses, active-pulse shutoffs, and P0/P1 cutoffs
        is_autopilot = self.stored_state.operating_mode is OperatingMode.AUTOPILOT
        irr_winning: dict[str, tuple[ActuatorCommand, str, str]] = {}
        for z_id, rt in irrigation_runtimes.items():
            cmd = rt.result.command
            prev_z = prev_zone_states.get(z_id)
            had_active_pulse = bool(
                prev_z is not None
                and (prev_z.pulse_is_manual or prev_z.pulse_started_at is not None)
            )
            is_safety_cutoff = not cmd.turn_on and (
                cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
                or rt.result.state.locked_status is not None
            )
            if not (
                is_autopilot
                or rt.result.status is IrrigationZoneStatus.MANUAL_PULSE
                or had_active_pulse
                or is_safety_cutoff
            ):
                continue
            prev_entry = irr_winning.get(cmd.actuator_id)
            if prev_entry is None or _command_rank(cmd) < _command_rank(prev_entry[0]):
                irr_winning[cmd.actuator_id] = (cmd, z_id, rt.config.name)
        return list(irr_winning.values())

    async def _async_dispatch_tent_command(
        self,
        cmd: ActuatorCommand,
        *,
        now_utc: datetime,
        winning_by_entity: Mapping[str, ActuatorCommand],
        prev_by_actuator: Mapping[str, ActuatorStateSnapshot],
    ) -> None:
        adapter = self.adapters.get(cmd.actuator_id)
        if adapter is None:
            return
        if any(winning_by_entity.get(eid) is not cmd for eid in adapter.watched_entity_ids):
            return
        log_full, before_dispatch = self._build_command_before_dispatch(
            cmd,
            prev_by_actuator.get(cmd.actuator_id),
            now_utc=now_utc,
        )
        apply_res = await adapter.async_apply(
            cmd,
            now_utc=now_utc,
            before_dispatch=before_dispatch,
        )
        if apply_res.dispatched or apply_res.coalesced:
            self._pending_hold_release_log.discard(cmd.actuator_id)
        if apply_res.dispatched and log_full:
            self._activity_debouncer.record_logged_command(cmd)
        if apply_res.dispatched or apply_res.coalesced:
            watched_set = set(adapter.watched_entity_ids)
            for other in self.adapters.values():
                if other is not adapter and watched_set.intersection(other.watched_entity_ids):
                    other.sync_sibling_command(cmd)

    async def _async_dispatch_irrigation_entry(
        self,
        entry_tuple: tuple[ActuatorCommand, str, str],
        *,
        now_utc: datetime,
        prev_by_actuator: Mapping[str, ActuatorStateSnapshot],
    ) -> None:
        cmd, z_id, z_name = entry_tuple
        adapter = self.adapters.get(cmd.actuator_id)
        if adapter is None:
            return
        log_full, before_dispatch = self._build_command_before_dispatch(
            cmd,
            prev_by_actuator.get(cmd.actuator_id),
            now_utc=now_utc,
            subentry_id=z_id,
            status_key="irrigation_status",
            detail=z_name,
        )
        irr_res = await adapter.async_apply(
            cmd,
            now_utc=now_utc,
            before_dispatch=before_dispatch,
        )
        if irr_res.dispatched and log_full:
            self._activity_debouncer.record_logged_command(cmd)

    async def _async_dispatch_tick_commands(
        self,
        *,
        now_utc: datetime,
        snapshot: TickSnapshot,
        result: TickResult,
        irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
        prev_zone_states: Mapping[str, IrrigationZonePersistentState],
    ) -> None:
        """Deduplicate shared-entity commands and dispatch P0/P1 safety cutoffs first."""
        winning_by_entity = self._select_winning_tent_commands(result.commands)
        irr_entries = self._select_winning_irrigation_commands(
            irrigation_runtimes, prev_zone_states
        )
        prev_by_actuator = {a.actuator_id: a for a in snapshot.actuators}

        # Dispatch P0/P1 safety commands (irrigation cutoffs first) before P2-P4 climate calls
        high_irr = [
            item
            for item in irr_entries
            if item[0].priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        ]
        low_irr = [
            item
            for item in irr_entries
            if not item[0].priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        ]
        high_tent = [
            cmd
            for cmd in result.commands
            if cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        ]
        low_tent = [
            cmd
            for cmd in result.commands
            if not cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        ]
        for item in high_irr:
            await self._async_dispatch_irrigation_entry(
                item, now_utc=now_utc, prev_by_actuator=prev_by_actuator
            )
        for cmd in high_tent:
            await self._async_dispatch_tent_command(
                cmd,
                now_utc=now_utc,
                winning_by_entity=winning_by_entity,
                prev_by_actuator=prev_by_actuator,
            )
        for cmd in low_tent:
            await self._async_dispatch_tent_command(
                cmd,
                now_utc=now_utc,
                winning_by_entity=winning_by_entity,
                prev_by_actuator=prev_by_actuator,
            )
        for item in low_irr:
            await self._async_dispatch_irrigation_entry(
                item, now_utc=now_utc, prev_by_actuator=prev_by_actuator
            )

    async def _async_execute_tick(self) -> GrowboxCoordinatorData:
        """Run one serialized coordinator tick under ``self._tick_lock``."""
        now_utc = dt_util.utcnow()
        local_dt = dt_util.as_local(now_utc)
        needs_immediate_save = self._rollover_daily_budget_if_needed(local_dt.date().isoformat())

        prev_tick_utc = self.stored_state.counters.last_tick_utc
        dt_seconds = (
            min(600.0, max(0.0, (now_utc - prev_tick_utc).total_seconds()))
            if prev_tick_utc is not None
            else 0.0
        )

        cfg = self._build_controller_config()
        targets = self._build_effective_targets()

        photo_win = evaluate_photoperiod_window(
            local_dt.time(),
            lights_on_time=cfg.lights_on_time,
            hours_on=targets.hours_on,
            lock_light_off=targets.lock_light_off,
            pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
            local_dt=local_dt,
        )

        growbox_env, temp_res, rh_res = read_growbox_zone(
            self.hass,
            data=self.entry.data,
            options=self.entry.options,
            is_lights_on=photo_win.is_lights_on,
            minutes_into_period=photo_win.minutes_into_period,
        )
        lung_env = read_lung_room_zone(self.hass, self.lung_room_subentry)
        outdoor_env = read_outdoor_zone(self.hass, self.entry.options)
        jars = read_curing_containers(self.hass, self.curing_container_subentries)
        actuator_snaps = tuple(
            adapter.read_snapshot(now_utc=now_utc) for adapter in self.adapters.values()
        )

        snapshot = TickSnapshot(
            now_utc=now_utc,
            local_time=local_dt.time(),
            operating_mode=self.stored_state.operating_mode,
            targets=targets,
            growbox=growbox_env,
            lung_room=lung_env,
            outdoor=outdoor_env,
            actuators=actuator_snaps,
            counters=self.stored_state.counters,
            config=cfg,
            curing_containers=jars,
            maintenance_pause_until=self.stored_state.maintenance_pause_until,
            inspection_light_until=self.stored_state.inspection_light_until,
            local_dt=local_dt,
        )

        result = evaluate_tick(snapshot, growbox_id=self.entry.entry_id)

        # Arbitrate shared Lung Room BEFORE finalizing unmet_demand counters & headline status
        # so active Lung-Room assistance is reflected in the same tick with zero 1-tick lag.
        room_arb: LungRoomArbitrationResult | None = None
        if self._room_key is not None:
            room_arb = await self._domain_arbiter.async_update_demand(
                self._room_key,
                self.entry.entry_id,
                result.lung_room_demand,
                now_utc=now_utc,
            )
            room_targets = self._domain_arbiter.room_targets(self._room_key)
            if room_arb is not None and room_targets is not None:
                paused_room_ids = frozenset(
                    self._domain_arbiter.active_room_exclusions(self._room_key, now_utc=now_utc)
                ) | frozenset(
                    self._domain_arbiter.active_room_holds(self._room_key, now_utc=now_utc)
                )
                unavail_room_ids = self._domain_arbiter.unavailable_room_actuator_ids(
                    self._room_key
                )
                result = reconcile_lung_room_assist(
                    result,
                    snapshot=snapshot,
                    assist=LungRoomAssistContext(
                        targets=room_targets,
                        arbitration=room_arb,
                        paused_actuator_ids=paused_room_ids,
                        unavailable_actuator_ids=unavail_room_ids,
                    ),
                )

        prev_zone_states = dict(self.stored_state.irrigation_zones)
        irrigation_runtimes, next_irr_wakeup = self._evaluate_all_irrigation_zones(
            now_utc=now_utc,
            dt_seconds=dt_seconds,
            targets=targets,
            photoperiod=photo_win,
            tent_leak_detected=growbox_env.leak_detected,
        )
        if any(
            self.stored_state.irrigation_zones.get(z_id) != prev_zone_states.get(z_id)
            for z_id in irrigation_runtimes
        ):
            needs_immediate_save = True

        daily_irr_pairs = tuple(
            (z_id, rt.result.state.daily_runtime_seconds)
            for z_id, rt in sorted(irrigation_runtimes.items())
        )
        rc = result.counters
        standalone_watts = self._read_standalone_power_watts()
        extra_kwh = (standalone_watts * (dt_seconds / 3600.0)) / 1000.0 if standalone_watts else 0.0
        updated_counters = replace(
            rc,
            daily_irrigation_seconds=daily_irr_pairs,
            energy_kwh_current_run=round(rc.energy_kwh_current_run + extra_kwh, 5),
            lifetime_energy_kwh=round(rc.lifetime_energy_kwh + extra_kwh, 5),
        )
        self.stored_state.counters = updated_counters
        prev_holds = dict(self.stored_state.manual_holds)
        new_holds = self.override_tracker.active_holds(now_utc=now_utc)
        self.stored_state.manual_holds = new_holds
        for expired_id in self._logged_manual_holds - set(new_holds):
            self._activity_debouncer.forget(expired_id)
            self._pending_hold_release_log.add(expired_id)
        for held_id in new_holds:
            self._pending_hold_release_log.discard(held_id)
        if new_holds != prev_holds:
            needs_immediate_save = True
        prev_exclusions = dict(self.stored_state.excluded_actuators)
        active_tent_excl = self.override_tracker.active_exclusions(now_utc=now_utc)
        active_room_excl = self._domain_arbiter.active_room_exclusions(
            self._room_key, now_utc=now_utc
        )
        merged_exclusions: dict[str, datetime | None] = {**active_tent_excl, **active_room_excl}
        for expired_excl_id in set(prev_exclusions) - set(merged_exclusions):
            self._activity_debouncer.forget(expired_excl_id)
        self.stored_state.excluded_actuators = merged_exclusions
        if merged_exclusions != prev_exclusions:
            needs_immediate_save = True
        if updated_counters != result.counters:
            result = replace(result, counters=updated_counters)

        if (
            self.stored_state.maintenance_pause_until is not None
            and self.stored_state.maintenance_pause_until <= now_utc
        ):
            self.stored_state.maintenance_pause_until = None
            needs_immediate_save = True
        if (
            self.stored_state.inspection_light_until is not None
            and self.stored_state.inspection_light_until <= now_utc
        ):
            self.stored_state.inspection_light_until = None
            needs_immediate_save = True

        if await self._async_maybe_capture_scheduled_snapshot(
            now_utc=now_utc,
            local_dt=local_dt,
            photo_win=photo_win,
            targets=targets,
            cfg=cfg,
            growbox_env=growbox_env,
            result=result,
        ):
            needs_immediate_save = True

        if needs_immediate_save:
            await self.store.async_save(self.stored_state)
        else:
            self.store.async_delay_save(self.stored_state)

        await self._async_dispatch_tick_commands(
            now_utc=now_utc,
            snapshot=snapshot,
            result=result,
            irrigation_runtimes=irrigation_runtimes,
            prev_zone_states=prev_zone_states,
        )

        self._emit_safety_and_hold_activities(result, irrigation_runtimes, now_utc=now_utc)

        default_next = now_utc + timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS)
        contact_wakeup = result.next_wakeup_utc if result.next_wakeup_utc < default_next else None
        combined_wakeup = (
            min(next_irr_wakeup, contact_wakeup)
            if (next_irr_wakeup is not None and contact_wakeup is not None)
            else (next_irr_wakeup or contact_wakeup)
        )
        self._schedule_pulse_wakeup(combined_wakeup)

        in_grace = self.startup_grace.in_grace_period()
        room_power_faults = (
            ()
            if in_grace
            else self._domain_arbiter.power_fault_room_entities(
                self._room_key,
                now_utc=now_utc,
            )
        )
        fault_reasons, fault_entities = self._collect_device_faults(
            temp_res=temp_res,
            rh_res=rh_res,
            result=result,
            in_startup_grace=in_grace,
            room_power_fault_entities=room_power_faults,
        )
        coord_data = GrowboxCoordinatorData(
            snapshot=snapshot,
            result=result,
            room_arbitration=room_arb,
            irrigation_zones=irrigation_runtimes,
            sensor_degraded=temp_res.degraded or rh_res.degraded,
            in_startup_grace=in_grace,
            room_manual_holds=self._domain_arbiter.active_room_holds(
                self._room_key,
                now_utc=now_utc,
            ),
            room_exclusions=self._domain_arbiter.active_room_exclusions(
                self._room_key,
                now_utc=now_utc,
            ),
            device_fault_reasons=fault_reasons,
            device_fault_entities=fault_entities,
            room_power_fault_entities=room_power_faults,
        )
        sync_coordinator_repairs(self, coord_data)
        return coord_data

    def growbox_display_name(self) -> str:
        """Return user-facing display name for this growbox."""
        return str(self.entry.data.get(CONF_NAME, self.entry.title or DEFAULT_NAME))

    def _growbox_display_name(self) -> str:
        return self.growbox_display_name()

    def emit_lifecycle_activity(
        self,
        *,
        kind: str,
        reason_key: str,
        from_state: str | None = None,
        to_state: str | None = None,
        detail: str | None = None,
    ) -> None:
        """Fire a lifecycle logbook activity event for this growbox."""
        device_id, status_eid = resolve_device_and_status_entity(
            self.hass,
            entry_id=self.entry.entry_id,
            status_key="status",
        )
        async_fire_activity_event(
            self.hass,
            name=self.growbox_display_name(),
            kind=kind,
            reason_key=reason_key,
            entity_id=status_eid,
            device_id=device_id,
            from_state=from_state,
            to_state=to_state,
            detail=detail,
        )

    def _emit_lifecycle_activity(
        self,
        *,
        kind: str,
        reason_key: str,
        from_state: str | None = None,
        to_state: str | None = None,
        detail: str | None = None,
    ) -> None:
        self.emit_lifecycle_activity(
            kind=kind,
            reason_key=reason_key,
            from_state=from_state,
            to_state=to_state,
            detail=detail,
        )

    def _build_command_before_dispatch(
        self,
        cmd: ActuatorCommand,
        prev_snap: ActuatorStateSnapshot | None,
        *,
        now_utc: datetime,
        subentry_id: str | None = None,
        status_key: str = "status",
        detail: str | None = None,
    ) -> tuple[bool, Callable[[Context], None]]:
        """Create a pre-dispatch Logbook attribution hook sharing the service call ``Context``."""
        log_full = self._activity_debouncer.will_log_command(cmd)
        maint_until = self.stored_state.maintenance_pause_until
        manual = is_manual_command_reason(
            cmd.reason_key,
            maintenance_pause_active=maint_until is not None and maint_until > now_utc,
        )

        def _before_dispatch(ctx: Context) -> None:
            if log_full:
                self._emit_command_activity(
                    cmd,
                    prev_snap,
                    subentry_id=subentry_id,
                    status_key=status_key,
                    detail=detail,
                    manual=manual,
                    context=ctx,
                )
            else:
                async_fire_command_event(
                    self.hass,
                    name=self.growbox_display_name(),
                    role=cmd.role.value,
                    reason_key=cmd.reason_key,
                    target_entity_id=cmd.actuator_id,
                    detail=detail,
                    manual=manual,
                    context=ctx,
                )

        return log_full, _before_dispatch

    def _emit_command_activity(
        self,
        cmd: ActuatorCommand,
        prev_snap: ActuatorStateSnapshot | None,
        *,
        subentry_id: str | None = None,
        status_key: str = "status",
        detail: str | None = None,
        manual: bool = False,
        context: Context | None = None,
    ) -> None:
        device_id, status_eid = resolve_device_and_status_entity(
            self.hass,
            entry_id=self.entry.entry_id,
            status_key=status_key,
            subentry_id=subentry_id,
        )
        from_st, to_st = command_state_transition(cmd, prev_snap)
        resumed_from_hold = cmd.actuator_id in self._pending_hold_release_log
        async_fire_activity_event(
            self.hass,
            name=self.growbox_display_name(),
            kind="actuator",
            reason_key=cmd.reason_key,
            entity_id=status_eid,
            device_id=device_id,
            role=cmd.role.value,
            target_entity_id=cmd.actuator_id,
            from_state=from_st,
            to_state=to_st,
            priority=priority_code(cmd.priority),
            detail=detail,
            from_manual_hold=resumed_from_hold,
            manual=manual,
            context=context,
        )

    def _emit_safety_and_hold_activities(
        self,
        result: TickResult,
        irrigation_runtimes: dict[str, IrrigationZoneRuntime],
        *,
        now_utc: datetime,
    ) -> None:
        (
            self._logged_safety_codes,
            self._logged_irrigation_safety_codes,
            self._logged_manual_holds,
        ) = _emit_safety_and_hold_activities_impl(
            self.hass,
            entry_id=self.entry.entry_id,
            growbox_name=self.growbox_display_name(),
            adapters=self.adapters,
            activity_debouncer=self._activity_debouncer,
            result=result,
            irrigation_runtimes=irrigation_runtimes,
            active_holds=self.stored_state.manual_holds,
            logged_safety_codes=self._logged_safety_codes,
            logged_irrigation_safety_codes=self._logged_irrigation_safety_codes,
            logged_manual_holds=self._logged_manual_holds,
            now_utc=now_utc,
        )

    def _collect_device_faults(
        self,
        *,
        temp_res: FusedChannelResult,
        rh_res: FusedChannelResult,
        result: TickResult,
        in_startup_grace: bool,
        room_power_fault_entities: tuple[str, ...] = (),
    ) -> tuple[tuple[str, ...], tuple[str, ...]]:
        """Collect active device/sensor outage reasons and affected entity IDs."""
        return _collect_device_faults_impl(
            self.hass,
            entry=self.entry,
            adapters=self.adapters,
            domain_arbiter=self._domain_arbiter,
            room_key=self._room_key,
            lung_sub=self.lung_room_subentry,
            temp_res=temp_res,
            rh_res=rh_res,
            result=result,
            in_startup_grace=in_startup_grace,
            room_power_fault_entities=room_power_fault_entities,
        )

    def _schedule_pulse_wakeup(self, next_utc: datetime | None) -> None:
        """Schedule an exact point-in-time refresh so short watering pulses end on the second."""
        if self._unsub_pulse_timer is not None:
            self._unsub_pulse_timer()
            self._unsub_pulse_timer = None
        if next_utc is None:
            return

        @callback
        def _on_timer(_fired_at: datetime) -> None:
            self._unsub_pulse_timer = None
            self.hass.async_create_task(self.async_refresh())

        self._unsub_pulse_timer = async_track_point_in_utc_time(
            self.hass,
            _on_timer,
            next_utc,
        )

    def _evaluate_all_irrigation_zones(
        self,
        *,
        now_utc: datetime,
        dt_seconds: float,
        targets: EffectivePhaseTargets,
        photoperiod: PhotoperiodWindow,
        tent_leak_detected: bool,
    ) -> tuple[dict[str, IrrigationZoneRuntime], datetime | None]:
        runtimes: dict[str, IrrigationZoneRuntime] = {}
        earliest_wakeup: datetime | None = None

        for sub in self.irrigation_zone_subentries:
            d = sub.data
            act_id = str(d.get(CONF_IRRIGATION_ACTUATOR, ""))
            cfg = IrrigationZoneConfig(
                zone_id=sub.subentry_id,
                name=str(d.get(CONF_ZONE_NAME, sub.title)),
                actuator_id=act_id,
                substrate=_safe_enum(
                    SubstrateType,
                    d.get(CONF_SUBSTRATE_TYPE),
                    SubstrateType.STANDARD_SOIL,
                ),
                mode=_safe_enum(
                    IrrigationMode,
                    d.get(CONF_IRRIGATION_MODE),
                    IrrigationMode.INTERVAL,
                ),
                interval_hours=float(d.get(CONF_INTERVAL_HOURS, DEFAULT_INTERVAL_HOURS)),
                pulse_seconds=float(d.get(CONF_PULSE_SECONDS, DEFAULT_PULSE_SECONDS)),
                max_pulse_watchdog_seconds=float(
                    d.get(CONF_MAX_PULSE_WATCHDOG_SECONDS, DEFAULT_MAX_PULSE_WATCHDOG_SECONDS)
                ),
                daily_max_seconds=float(d.get(CONF_DAILY_MAX_SECONDS, DEFAULT_DAILY_MAX_SECONDS)),
            )

            adapter = self.adapters.get(act_id)
            act_snap = adapter.read_snapshot(now_utc=now_utc) if adapter is not None else None
            telemetry = IrrigationZoneTelemetry(
                soil_moisture_vwc_pct=read_numeric(
                    self.hass, _opt_str(d.get(CONF_SOIL_MOISTURE_SENSOR))
                ),
                leak_detected=tent_leak_detected,
                leak_sensor_unavailable=is_binary_unavailable(
                    self.hass, _opt_str(self.entry.options.get(CONF_LEAK_SENSOR))
                ),
                reservoir_empty=read_binary(
                    self.hass, _opt_str(d.get(CONF_RESERVOIR_EMPTY_SENSOR))
                ),
                actuator_is_on=bool(act_snap and act_snap.is_on),
                pump_power_w=act_snap.power_w if act_snap is not None else None,
                ec_ms_cm=read_numeric(self.hass, _opt_str(d.get(CONF_EC_SENSOR))),
                ph=read_numeric(self.hass, _opt_str(d.get(CONF_PH_SENSOR))),
                water_temp_c=read_temperature_c(self.hass, _opt_str(d.get(CONF_WATER_TEMP_SENSOR))),
            )

            prev_state = self.stored_state.irrigation_zones.get(
                sub.subentry_id,
                IrrigationZonePersistentState(),
            )
            irr_res = evaluate_irrigation_zone(
                now_utc=now_utc,
                operating_mode=self.stored_state.operating_mode,
                phase=targets.phase,
                photoperiod=photoperiod,
                config=cfg,
                telemetry=telemetry,
                state=prev_state,
                dt_seconds=dt_seconds,
            )
            self.stored_state.irrigation_zones[sub.subentry_id] = irr_res.state
            runtimes[sub.subentry_id] = IrrigationZoneRuntime(
                config=cfg,
                telemetry=telemetry,
                result=irr_res,
            )
            if irr_res.next_transition_utc is not None and (
                earliest_wakeup is None or irr_res.next_transition_utc < earliest_wakeup
            ):
                earliest_wakeup = irr_res.next_transition_utc

        return runtimes, earliest_wakeup

    def effective_targets(self) -> EffectivePhaseTargets:
        """Return active phase targets (using latest tick snapshot when available)."""
        if self.data is not None:
            return self.data.snapshot.targets
        return self._build_effective_targets()

    def controller_config(self) -> ControllerConfig:
        """Return active controller config (using latest tick snapshot when available)."""
        if self.data is not None:
            return self.data.snapshot.config
        return self._build_controller_config()

    def build_controller_config(self) -> ControllerConfig:
        """Build immutable ``ControllerConfig`` for this growbox entry."""
        room_targets = self._domain_arbiter.room_targets(self._room_key)
        room_has_heater = room_targets is not None and room_targets.heater_id is not None
        return _build_controller_config_impl(
            self.entry,
            self.lung_room_subentry,
            room_has_heater=room_has_heater,
        )

    def _build_controller_config(self) -> ControllerConfig:
        return self.build_controller_config()

    def build_effective_targets(self) -> EffectivePhaseTargets:
        """Resolve active ``EffectivePhaseTargets`` for this growbox entry."""
        return _build_effective_targets_impl(
            self.entry,
            self.stored_state,
            self.custom_recipe_subentries,
        )

    def _build_effective_targets(self) -> EffectivePhaseTargets:
        return self.build_effective_targets()

    def _read_standalone_power_watts(self) -> float:
        """Read ``CONF_POWER_SENSOR`` when no configured actuator adapter owns it."""
        return read_standalone_power_watts(self.hass, self.entry.options, self.adapters)


def custom_recipe_label(subentry: ConfigSubentry) -> str:
    """Return display name of a custom phase recipe."""
    return str(subentry.data.get(CONF_RECIPE_NAME, subentry.title))


def _command_rank(cmd: ActuatorCommand) -> tuple[int, int, int]:
    """Return comparison key where lower wins on a shared entity (P0/P1 safety, then ON > OFF)."""
    is_emerg = cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return (int(cmd.priority) if is_emerg else 10, 0 if cmd.turn_on else 1, int(cmd.priority))
