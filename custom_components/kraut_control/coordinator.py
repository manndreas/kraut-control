"""DataUpdateCoordinator for KrautControl."""

from __future__ import annotations

import asyncio
import logging
import secrets
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime, time, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import CONF_NAME, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.event import (
    EventStateChangedData,
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from .adapters import (
    AcInfinityUisAdapter,
    HardwareAdapter,
    ManualOverrideTracker,
    StartupGraceTracker,
)
from .const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_EC_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PH_SENSOR,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_RECIPE_NAME,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_LIGHT_INTENSITY_PCT,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TENT_CAMERA,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    DEFAULT_MAX_CIRCULATION_PCT,
    DEFAULT_MAX_EXHAUST_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_CIRCULATION_PCT,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_MIN_ODOR_EXHAUST_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_NAME,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_TICK_INTERVAL_SECONDS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    DOMAIN,
    JOURNAL_CATEGORIES,
    JOURNAL_CATEGORY_NOTE,
    MAX_JOURNAL_TEXT_LENGTH,
    OPT_AUTO_TENDING_ENABLED,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_INSPECTION_DIM_ENABLED,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MAX_LIGHT_INTENSITY_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_SUNRISE_RAMP_MINUTES,
    OPT_VPD_OFFSET_KPA,
    SNAPSHOT_FAILURE_COOLDOWN_SECONDS,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from .engine import (
    ActuatorCommand,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    FusedChannelResult,
    GeneticsType,
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LightIntensityMode,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    OperatingMode,
    PhaseProfile,
    PhotoperiodWindow,
    PriorityTier,
    RangeBand,
    SubstrateType,
    TickResult,
    TickSnapshot,
    VentilationRecoveryType,
    ZoneEnvironment,
    evaluate_irrigation_zone,
    evaluate_photoperiod_window,
    evaluate_tick,
    get_phase_profile,
    reconcile_lung_room_assist,
    resolve_effective_targets,
)
from .frontend import async_sync_sidebar_dashboard
from .identifiers import config_entry_unique_id, strip_actuator_role_prefix
from .journal import (
    async_backfill_climate_context,
    parse_journal_timestamp,
    sort_and_bound_journal,
    validate_timestamp_in_run_bounds,
)
from .logbook import (
    ActivityDebouncer,
    async_fire_activity_event,
    command_state_transition,
    priority_code,
    resolve_device_and_status_entity,
)
from .lung_room import LungRoomDomainCoordinator
from .repairs import collect_referenced_sensor_entities, sync_coordinator_repairs
from .run_lifecycle import (
    UNSET,
    apply_finish_run,
    apply_phase_change,
    apply_set_phase_day,
    apply_start_new_run,
    apply_update_run_metadata,
    async_maybe_auto_export,
    resolve_run_context_for_timestamp,
)
from .snapshots import (
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_generate_run_timelapse,
    async_snapshot_file_exists,
    select_due_snapshot_slot,
    timelapse_rel_path_for_run,
)
from .store import (
    KrautControlStore,
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    RunSnapshotRecord,
    StoredGrowboxState,
)
from .telemetry import (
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
from .telemetry import (
    opt_str as _opt_str,
)
from .telemetry import (
    safe_enum as _safe_enum,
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

    async def async_set_actuator_exclusion(
        self,
        actuator_entity_id: str,
        *,
        excluded: bool = True,
        duration_minutes: float | None = None,
        extend: bool = False,
    ) -> None:
        """Temporarily or indefinitely exclude one managed actuator (P0 cutoffs remain active)."""
        target_id = actuator_entity_id.strip()
        matching_tent_ids = [
            aid
            for aid in self.adapters
            if aid == target_id or strip_actuator_role_prefix(aid) == target_id
        ]
        is_tent_act = bool(matching_tent_ids)
        room_adapters = self.room_adapters
        is_room_act = not is_tent_act and target_id in room_adapters
        if not is_tent_act and not is_room_act:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="actuator_not_managed",
                translation_placeholders={
                    "actuator": target_id,
                    "growbox": self._growbox_display_name(),
                },
            )

        now_utc = dt_util.utcnow()
        adapter = self.adapters[matching_tent_ids[0]] if is_tent_act else room_adapters[target_id]
        until_utc: datetime | None = None
        if excluded and duration_minutes is not None:
            add_delta = timedelta(minutes=max(1.0, float(duration_minutes)))
            base_utc = now_utc
            if extend:
                existing_until: datetime | None = None
                if is_tent_act:
                    for act_id in matching_tent_ids:
                        _, excl_until = self.override_tracker.exclusion_state(
                            act_id, now_utc=now_utc
                        )
                        hold_until = self.override_tracker.hold_until(act_id, now_utc=now_utc)
                        cand = excl_until or hold_until
                        if cand is not None and (existing_until is None or cand > existing_until):
                            existing_until = cand
                else:
                    room_excl = self._domain_arbiter.active_room_exclusions(
                        self._room_key, now_utc=now_utc
                    ).get(target_id)
                    room_hold = self._domain_arbiter.active_room_holds(
                        self._room_key, now_utc=now_utc
                    ).get(target_id)
                    existing_until = room_excl or room_hold
                if existing_until is not None and existing_until > now_utc:
                    base_utc = existing_until
            until_utc = base_utc + add_delta
        siblings_to_refresh: list[KrautControlCoordinator] = []

        if is_tent_act:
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
        else:
            if excluded:
                self._domain_arbiter.set_room_exclusion(self._room_key, target_id, until_utc)
                self.stored_state.excluded_actuators[target_id] = until_utc
            else:
                self._domain_arbiter.clear_room_exclusion(self._room_key, target_id)
                self.stored_state.excluded_actuators.pop(target_id, None)
            siblings_to_refresh = await self._async_sync_room_exclusions_to_siblings(
                actuator_id=target_id,
                excluded=excluded,
                until_utc=until_utc,
            )

        detail: str | None = None
        if excluded:
            detail = (
                str(max(1, round((until_utc - now_utc).total_seconds() / 60.0)))
                if until_utc is not None
                else "indefinite"
            )
        device_id, status_eid = resolve_device_and_status_entity(
            self.hass,
            entry_id=self.entry.entry_id,
            status_key="status",
        )
        async_fire_activity_event(
            self.hass,
            name=self._growbox_display_name(),
            kind="actuator_exclusion",
            reason_key="actuator_excluded" if excluded else "actuator_resumed",
            entity_id=status_eid,
            device_id=device_id,
            role=adapter.role.value,
            target_entity_id=target_id,
            detail=detail,
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()
        for sibling_coord in siblings_to_refresh:
            await sibling_coord.async_refresh()

    async def _async_sync_room_exclusions_to_siblings(
        self,
        *,
        actuator_id: str | None = None,
        excluded: bool = False,
        until_utc: datetime | None = None,
        cleared_all_room: bool = False,
    ) -> list[KrautControlCoordinator]:
        """Mirror shared Lung-Room actuator exclusions into sibling growbox stores."""
        if self._room_key is None:
            return []
        room_adapter_ids = set(self.room_adapters)
        siblings: list[KrautControlCoordinator] = []
        for other_entry in self.hass.config_entries.async_entries(DOMAIN):
            if other_entry.entry_id == self.entry.entry_id:
                continue
            other_runtime = getattr(other_entry, "runtime_data", None)
            other_coord: KrautControlCoordinator | None = (
                other_runtime.coordinator if other_runtime is not None else None
            )
            if other_coord is None or other_coord.room_key != self._room_key:
                continue
            changed = False
            if cleared_all_room:
                for rid in room_adapter_ids:
                    if rid in other_coord.stored_state.excluded_actuators:
                        other_coord.stored_state.excluded_actuators.pop(rid, None)
                        changed = True
            elif actuator_id is not None:
                if excluded:
                    other_coord.stored_state.excluded_actuators[actuator_id] = until_utc
                    changed = True
                elif actuator_id in other_coord.stored_state.excluded_actuators:
                    other_coord.stored_state.excluded_actuators.pop(actuator_id, None)
                    changed = True
            if changed:
                await other_coord.store.async_save(other_coord.stored_state)
                siblings.append(other_coord)
        return siblings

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
        new_opts = {**self.entry.options, key: value}
        if key == OPT_MIN_EXHAUST_PCT:
            cur_max = float(new_opts.get(OPT_MAX_EXHAUST_PCT, DEFAULT_MAX_EXHAUST_PCT))
            if float(value) > cur_max:
                new_opts[OPT_MAX_EXHAUST_PCT] = max(20.0, float(value))
        elif key == OPT_MAX_EXHAUST_PCT:
            cur_min = float(new_opts.get(OPT_MIN_EXHAUST_PCT, DEFAULT_MIN_ODOR_EXHAUST_PCT))
            if float(value) < cur_min:
                new_opts[OPT_MIN_EXHAUST_PCT] = float(value)
        elif key == OPT_MIN_CIRCULATION_PCT:
            cur_max = float(new_opts.get(OPT_MAX_CIRCULATION_PCT, DEFAULT_MAX_CIRCULATION_PCT))
            if float(value) > cur_max:
                new_opts[OPT_MAX_CIRCULATION_PCT] = max(10.0, float(value))
        elif key == OPT_MAX_CIRCULATION_PCT:
            cur_min = float(new_opts.get(OPT_MIN_CIRCULATION_PCT, DEFAULT_MIN_CIRCULATION_PCT))
            if float(value) < cur_min:
                new_opts[OPT_MIN_CIRCULATION_PCT] = float(value)
        changed = self.hass.config_entries.async_update_entry(self.entry, options=new_opts)
        if not changed:
            self._suppress_reload_count = max(0, self._suppress_reload_count - 1)
        await self.async_refresh()
        if key in (OPT_VPD_OFFSET_KPA, OPT_DAY_TEMP_OFFSET_C, OPT_NIGHT_TEMP_OFFSET_C):
            await async_sync_sidebar_dashboard(self.hass)

    async def async_update_lung_room_setting(self, key: str, value: float | bool) -> None:
        """Persist a Lung-Room ``CONFIG`` number/switch setting and sync shared sibling growboxes."""
        lung_sub = self.lung_room_subentry
        if lung_sub is None:
            return
        stored_val: float | bool = value if isinstance(value, bool) else float(value)
        new_data: dict[str, Any] = {**lung_sub.data, key: stored_val}
        changed_keys: dict[str, float | bool] = {key: stored_val}
        if key == CONF_MIN_ROOM_TEMP_C and not isinstance(value, bool):
            cur_max = float(new_data.get(CONF_MAX_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MAX_TEMP_C))
            if float(value) >= cur_max:
                clamped_max = min(32.0, round(float(value) + 0.5, 1))
                new_data[CONF_MAX_ROOM_TEMP_C] = clamped_max
                changed_keys[CONF_MAX_ROOM_TEMP_C] = clamped_max
        elif key == CONF_MAX_ROOM_TEMP_C and not isinstance(value, bool):
            cur_min = float(new_data.get(CONF_MIN_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MIN_TEMP_C))
            if float(value) <= cur_min:
                clamped_min = max(12.0, round(float(value) - 0.5, 1))
                new_data[CONF_MIN_ROOM_TEMP_C] = clamped_min
                changed_keys[CONF_MIN_ROOM_TEMP_C] = clamped_min
        elif key == CONF_MIN_ROOM_VENTILATION_PCT and not isinstance(value, bool):
            cur_max_v = float(
                new_data.get(CONF_MAX_ROOM_VENTILATION_PCT, DEFAULT_MAX_ROOM_VENTILATION_PCT)
            )
            if float(value) > cur_max_v:
                clamped_max_v = max(10.0, float(value))
                new_data[CONF_MAX_ROOM_VENTILATION_PCT] = clamped_max_v
                changed_keys[CONF_MAX_ROOM_VENTILATION_PCT] = clamped_max_v
        elif key == CONF_MAX_ROOM_VENTILATION_PCT and not isinstance(value, bool):
            cur_min_v = float(
                new_data.get(CONF_MIN_ROOM_VENTILATION_PCT, DEFAULT_MIN_ROOM_VENTILATION_PCT)
            )
            if float(value) < cur_min_v:
                new_data[CONF_MIN_ROOM_VENTILATION_PCT] = float(value)
                changed_keys[CONF_MIN_ROOM_VENTILATION_PCT] = float(value)

        self._suppress_reload_count += 1
        updated = self.hass.config_entries.async_update_subentry(
            self.entry,
            lung_sub,
            data=new_data,
        )
        if not updated:
            self._suppress_reload_count = max(0, self._suppress_reload_count - 1)

        room_key = self._room_key or config_entry_unique_id(
            str(lung_sub.data.get("room_name", lung_sub.title))
        )
        siblings_to_refresh: list[KrautControlCoordinator] = []
        for other_entry in self.hass.config_entries.async_entries(DOMAIN):
            if other_entry.entry_id == self.entry.entry_id:
                continue
            for other_sub in list(other_entry.subentries.values()):
                if other_sub.subentry_type != SUBENTRY_TYPE_LUNG_ROOM:
                    continue
                other_key = config_entry_unique_id(
                    str(other_sub.data.get("room_name", other_sub.title))
                )
                if other_key != room_key:
                    continue
                other_runtime = getattr(other_entry, "runtime_data", None)
                other_coord: KrautControlCoordinator | None = (
                    other_runtime.coordinator if other_runtime is not None else None
                )
                if other_coord is not None:
                    other_coord._suppress_reload_count += 1
                sib_updated = self.hass.config_entries.async_update_subentry(
                    other_entry,
                    other_sub,
                    data={**other_sub.data, **changed_keys},
                )
                if not sib_updated and other_coord is not None:
                    other_coord._suppress_reload_count = max(
                        0, other_coord._suppress_reload_count - 1
                    )
                if other_coord is not None:
                    siblings_to_refresh.append(other_coord)

        await self.async_refresh()
        for sibling_coord in siblings_to_refresh:
            await sibling_coord.async_refresh()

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
        from .store import compute_yield_grams_per_kwh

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

    async def async_capture_snapshot(
        self,
        *,
        allow_dark: bool = False,
        slot_key: str = "manual",
    ) -> RunSnapshotRecord | None:
        """Capture an on-demand JPEG snapshot from the linked tent camera."""
        camera_id = _opt_str(self.entry.options.get(CONF_TENT_CAMERA))
        if camera_id is None:
            return None

        now_utc = dt_util.utcnow()
        local_dt = dt_util.as_local(now_utc)
        targets = self._build_effective_targets()
        cfg = self._build_controller_config()
        photo_win = evaluate_photoperiod_window(
            local_dt.time(),
            lights_on_time=cfg.lights_on_time,
            hours_on=targets.hours_on,
            lock_light_off=targets.lock_light_off,
            local_dt=local_dt,
        )
        if not photo_win.is_lights_on:
            if targets.dark_period_light_leak_guard:
                msg = "dark_period_flowering_snapshot_blocked"
                raise PermissionError(msg)
            if not allow_dark:
                msg = "dark_period_snapshot_blocked"
                raise PermissionError(msg)

        counters = self.stored_state.counters
        run_day = (
            max(1, int((now_utc - counters.run_started_at).total_seconds() // 86400) + 1)
            if counters.run_started_at is not None
            else 1
        )
        phase_day = (
            max(1, int((now_utc - counters.phase_started_at).total_seconds() // 86400) + 1)
            if counters.phase_started_at is not None
            else 1
        )
        cur_data = self.data
        temp_c = cur_data.snapshot.growbox.temperature_c if cur_data is not None else None
        rh_pct = cur_data.snapshot.growbox.relative_humidity_pct if cur_data is not None else None
        vpd_kpa = (
            cur_data.result.growbox_metrics.leaf_vpd_kpa
            if cur_data is not None and cur_data.result.growbox_metrics is not None
            else None
        )
        record = await async_capture_run_snapshot(
            self.hass,
            camera_entity_id=camera_id,
            growbox_name=str(self.entry.data.get(CONF_NAME, self.entry.title or DEFAULT_NAME)),
            run_id=self.stored_state.current_run_id,
            run_day=run_day,
            phase=self.stored_state.active_phase.value,
            phase_day=phase_day,
            now_utc=now_utc,
            slot_key=slot_key,
            canopy_temp_c=temp_c,
            canopy_rh_pct=rh_pct,
            leaf_vpd_kpa=vpd_kpa,
        )
        if record is None:
            return None
        self.stored_state.append_run_snapshot(record)
        await self.store.async_save(self.stored_state)
        return record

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
        clean_text = text.strip()[:MAX_JOURNAL_TEXT_LENGTH] if isinstance(text, str) else ""
        if not clean_text:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="journal_text_empty",
            )
        safe_category = (
            category.strip().lower()
            if isinstance(category, str) and category.strip().lower() in JOURNAL_CATEGORIES
            else JOURNAL_CATEGORY_NOTE
        )

        now_utc = dt_util.utcnow()
        parsed_ts = parse_journal_timestamp(timestamp)
        req_run_id = run_id.strip() if isinstance(run_id, str) and run_id.strip() else None
        is_active_target = req_run_id is None or req_run_id.lower() in (
            "current",
            self.stored_state.current_run_id.lower(),
        )

        archived_target: LastRunSummary | None = None
        if not is_active_target:
            archived_target = self._find_archived_run(req_run_id or "")
            if archived_target is None:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="run_not_found",
                    translation_placeholders={"run_id": req_run_id or ""},
                )
            upper_bound = archived_target.drying_finished_at or archived_target.finished_at
            entry_ts = parsed_ts if parsed_ts is not None else upper_bound
            validate_timestamp_in_run_bounds(
                target_utc=entry_ts,
                lower_utc=archived_target.started_at,
                upper_utc=upper_bound,
            )
            run_day, resolved_phase, phase_day = resolve_run_context_for_timestamp(
                timestamp_utc=entry_ts,
                run_started_at=archived_target.started_at,
                phase_history=archived_target.phase_history,
                fallback_phase=(
                    archived_target.phase_history[-1].phase
                    if archived_target.phase_history
                    else GrowthPhase.EARLY_VEG.value
                ),
                fallback_phase_started_at=archived_target.started_at,
            )
            temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(
                self.hass,
                self.entry.entry_id,
                entry_ts,
            )
            snapshot_path: str | None = None
            snapshot_status: str | None = None
            if attach_snapshot:
                snapshot_status = "skipped_backdated"
            elif use_latest_snapshot:
                if archived_target.snapshots:
                    snapshot_path = archived_target.snapshots[-1].file_path
                    snapshot_status = "reused_latest"
                else:
                    snapshot_status = "no_snapshot_available"
            async with self._tick_lock:
                fresh_archived = self._find_archived_run(archived_target.run_id)
                if fresh_archived is None:
                    raise ServiceValidationError(
                        translation_domain=DOMAIN,
                        translation_key="run_not_found",
                        translation_placeholders={"run_id": archived_target.run_id},
                    )
                entry = RunJournalEntry(
                    entry_id=secrets.token_hex(6),
                    timestamp_utc=entry_ts,
                    run_day=run_day,
                    phase=resolved_phase,
                    phase_day=phase_day,
                    category=safe_category,
                    text=clean_text,
                    canopy_temp_c=temp_c,
                    canopy_rh_pct=rh_pct,
                    leaf_vpd_kpa=vpd_kpa,
                    snapshot_path=snapshot_path,
                )
                updated_journal = tuple(sort_and_bound_journal([*fresh_archived.journal, entry]))
                self.stored_state.update_archived_run(
                    replace(fresh_archived, journal=updated_journal)
                )
                await self.store.async_save(self.stored_state)
            self._emit_lifecycle_activity(
                kind="journal_entry",
                reason_key=safe_category,
                detail=clean_text[:120],
            )
            self.async_update_listeners()
            return entry, snapshot_status

        counters = self.stored_state.counters
        is_backdated = parsed_ts is not None and abs((now_utc - parsed_ts).total_seconds()) > 120.0
        entry_ts = parsed_ts if parsed_ts is not None else now_utc
        if parsed_ts is not None:
            validate_timestamp_in_run_bounds(
                target_utc=entry_ts,
                lower_utc=counters.run_started_at,
                upper_utc=now_utc,
            )

        run_day, resolved_phase, phase_day = resolve_run_context_for_timestamp(
            timestamp_utc=entry_ts,
            run_started_at=counters.run_started_at,
            phase_history=self.stored_state.current_run_phase_history,
            fallback_phase=self.stored_state.active_phase.value,
            fallback_phase_started_at=counters.phase_started_at,
        )

        if is_backdated:
            temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(
                self.hass,
                self.entry.entry_id,
                entry_ts,
            )
        else:
            cur_data = self.data
            temp_c = cur_data.snapshot.growbox.temperature_c if cur_data is not None else None
            rh_pct = (
                cur_data.snapshot.growbox.relative_humidity_pct if cur_data is not None else None
            )
            vpd_kpa = (
                cur_data.result.growbox_metrics.leaf_vpd_kpa
                if cur_data is not None and cur_data.result.growbox_metrics is not None
                else None
            )

        snapshot_path = None
        snapshot_status = None
        captured_record: RunSnapshotRecord | None = None
        expected_run_id = self.stored_state.current_run_id

        if attach_snapshot:
            if is_backdated:
                snapshot_status = "skipped_backdated"
            else:
                camera_id = _opt_str(self.entry.options.get(CONF_TENT_CAMERA))
                if camera_id is None:
                    snapshot_status = "no_camera"
                else:
                    local_dt = dt_util.as_local(now_utc)
                    targets = self._build_effective_targets()
                    cfg = self._build_controller_config()
                    photo_win = evaluate_photoperiod_window(
                        local_dt.time(),
                        lights_on_time=cfg.lights_on_time,
                        hours_on=targets.hours_on,
                        lock_light_off=targets.lock_light_off,
                        local_dt=local_dt,
                    )
                    if not photo_win.is_lights_on:
                        snapshot_status = (
                            "dark_period_flowering_guard"
                            if targets.dark_period_light_leak_guard
                            else "dark_period_guard"
                        )
                    else:
                        rec = await async_capture_run_snapshot(
                            self.hass,
                            camera_entity_id=camera_id,
                            growbox_name=str(
                                self.entry.data.get(CONF_NAME, self.entry.title or DEFAULT_NAME)
                            ),
                            run_id=expected_run_id,
                            run_day=run_day,
                            phase=resolved_phase,
                            phase_day=phase_day,
                            now_utc=now_utc,
                            slot_key="journal",
                            canopy_temp_c=temp_c,
                            canopy_rh_pct=rh_pct,
                            leaf_vpd_kpa=vpd_kpa,
                        )
                        if rec is not None:
                            captured_record = rec
                            snapshot_path = rec.file_path
                            snapshot_status = "captured"
                        else:
                            snapshot_status = "capture_failed"

        async with self._tick_lock:
            run_changed = self.stored_state.current_run_id != expected_run_id
            if run_changed:
                cur_counters = self.stored_state.counters
                run_day, resolved_phase, phase_day = resolve_run_context_for_timestamp(
                    timestamp_utc=entry_ts,
                    run_started_at=cur_counters.run_started_at,
                    phase_history=self.stored_state.current_run_phase_history,
                    fallback_phase=self.stored_state.active_phase.value,
                    fallback_phase_started_at=cur_counters.phase_started_at,
                )
                snapshot_path = None
                captured_record = None
            elif captured_record is not None:
                self.stored_state.append_run_snapshot(captured_record)
            elif use_latest_snapshot:
                if self.stored_state.current_run_snapshots:
                    snapshot_path = self.stored_state.current_run_snapshots[-1].file_path
                    snapshot_status = "reused_latest"
                else:
                    snapshot_status = "no_snapshot_available"

            entry = RunJournalEntry(
                entry_id=secrets.token_hex(6),
                timestamp_utc=entry_ts,
                run_day=run_day,
                phase=resolved_phase,
                phase_day=phase_day,
                category=safe_category,
                text=clean_text,
                canopy_temp_c=round(temp_c, 2) if temp_c is not None else None,
                canopy_rh_pct=round(rh_pct, 1) if rh_pct is not None else None,
                leaf_vpd_kpa=round(vpd_kpa, 2) if vpd_kpa is not None else None,
                snapshot_path=snapshot_path,
            )
            self.stored_state.current_run_journal = sort_and_bound_journal(
                [*self.stored_state.current_run_journal, entry]
            )
            await self.store.async_save(self.stored_state)
        self._emit_lifecycle_activity(
            kind="journal_entry",
            reason_key=safe_category,
            detail=clean_text[:120],
        )
        self.async_update_listeners()
        return entry, snapshot_status

    def _locate_journal_entry(
        self,
        entry_id: str,
        *,
        run_id: str | None = None,
    ) -> tuple[bool, LastRunSummary | None, int, RunJournalEntry]:
        """Locate ``entry_id`` in the active run or archived runs."""
        req_run = run_id.strip().lower() if isinstance(run_id, str) and run_id.strip() else None
        if req_run is None or req_run in ("current", self.stored_state.current_run_id.lower()):
            for idx, item in enumerate(self.stored_state.current_run_journal):
                if item.entry_id == entry_id:
                    return True, None, idx, item
            if req_run is not None:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="journal_entry_not_found",
                    translation_placeholders={"entry_id": entry_id},
                )

        candidates: list[LastRunSummary]
        if req_run is not None:
            found_run = self._find_archived_run(req_run)
            if found_run is None:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="run_not_found",
                    translation_placeholders={"run_id": run_id or ""},
                )
            candidates = [found_run]
        else:
            candidates = list(reversed(self.stored_state.run_history))
            if (
                self.stored_state.last_run_summary is not None
                and self.stored_state.last_run_summary not in candidates
            ):
                candidates.insert(0, self.stored_state.last_run_summary)

        for arch in candidates:
            for idx, item in enumerate(arch.journal):
                if item.entry_id == entry_id:
                    return False, arch, idx, item

        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="journal_entry_not_found",
            translation_placeholders={"entry_id": entry_id},
        )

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
        is_active, arch_run, _idx, existing = self._locate_journal_entry(entry_id, run_id=run_id)
        next_text = existing.text
        if text is not UNSET:
            cleaned = str(text).strip()[:MAX_JOURNAL_TEXT_LENGTH] if isinstance(text, str) else ""
            if not cleaned:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="journal_text_empty",
                )
            next_text = cleaned

        next_category = existing.category
        if category is not UNSET and isinstance(category, str):
            cand_cat = category.strip().lower()
            if cand_cat in JOURNAL_CATEGORIES:
                next_category = cand_cat

        next_ts = existing.timestamp_utc
        next_run_day = existing.run_day
        next_phase = existing.phase
        next_phase_day = existing.phase_day
        next_temp = existing.canopy_temp_c
        next_rh = existing.canopy_rh_pct
        next_vpd = existing.leaf_vpd_kpa

        if timestamp is not UNSET and timestamp is not None:
            parsed_ts = parse_journal_timestamp(timestamp)
            if parsed_ts is not None and parsed_ts != existing.timestamp_utc:
                now_utc = dt_util.utcnow()
                if is_active:
                    counters = self.stored_state.counters
                    validate_timestamp_in_run_bounds(
                        target_utc=parsed_ts,
                        lower_utc=counters.run_started_at,
                        upper_utc=now_utc,
                    )
                    next_run_day, next_phase, next_phase_day = resolve_run_context_for_timestamp(
                        timestamp_utc=parsed_ts,
                        run_started_at=counters.run_started_at,
                        phase_history=self.stored_state.current_run_phase_history,
                        fallback_phase=self.stored_state.active_phase.value,
                        fallback_phase_started_at=counters.phase_started_at,
                    )
                else:
                    assert arch_run is not None
                    validate_timestamp_in_run_bounds(
                        target_utc=parsed_ts,
                        lower_utc=arch_run.started_at,
                        upper_utc=arch_run.drying_finished_at or arch_run.finished_at,
                    )
                    next_run_day, next_phase, next_phase_day = resolve_run_context_for_timestamp(
                        timestamp_utc=parsed_ts,
                        run_started_at=arch_run.started_at,
                        phase_history=arch_run.phase_history,
                        fallback_phase=existing.phase,
                        fallback_phase_started_at=arch_run.started_at,
                    )
                next_ts = parsed_ts
                next_temp, next_rh, next_vpd = await async_backfill_climate_context(
                    self.hass,
                    self.entry.entry_id,
                    parsed_ts,
                )

        next_snap = existing.snapshot_path
        if snapshot_path is not UNSET:
            next_snap = (
                str(snapshot_path).strip()
                if isinstance(snapshot_path, str) and snapshot_path.strip()
                else None
            )

        updated = replace(
            existing,
            timestamp_utc=next_ts,
            run_day=next_run_day,
            phase=next_phase,
            phase_day=next_phase_day,
            category=next_category,
            text=next_text,
            canopy_temp_c=next_temp,
            canopy_rh_pct=next_rh,
            leaf_vpd_kpa=next_vpd,
            snapshot_path=next_snap,
        )

        async with self._tick_lock:
            cur_is_active, cur_arch, cur_idx, _ = self._locate_journal_entry(
                entry_id,
                run_id=run_id,
            )
            if cur_is_active:
                items = list(self.stored_state.current_run_journal)
                items[cur_idx] = updated
                self.stored_state.current_run_journal = sort_and_bound_journal(items)
                resolved_run_id = self.stored_state.current_run_id
            else:
                assert cur_arch is not None
                items = list(cur_arch.journal)
                items[cur_idx] = updated
                self.stored_state.update_archived_run(
                    replace(cur_arch, journal=tuple(sort_and_bound_journal(items)))
                )
                resolved_run_id = cur_arch.run_id
            await self.store.async_save(self.stored_state)

        self.async_update_listeners()
        return updated, resolved_run_id

    async def async_delete_journal_entry(
        self,
        *,
        entry_id: str,
        run_id: str | None = None,
    ) -> str:
        """Delete a grow journal entry from an active or archived run."""
        async with self._tick_lock:
            is_active, arch_run, idx, _ = self._locate_journal_entry(entry_id, run_id=run_id)
            if is_active:
                del self.stored_state.current_run_journal[idx]
                resolved_run_id = self.stored_state.current_run_id
            else:
                assert arch_run is not None
                items = list(arch_run.journal)
                del items[idx]
                self.stored_state.update_archived_run(replace(arch_run, journal=tuple(items)))
                resolved_run_id = arch_run.run_id
            await self.store.async_save(self.stored_state)

        self.async_update_listeners()
        return resolved_run_id

    async def async_delete_snapshot(
        self,
        *,
        file_path: str,
        run_id: str | None = None,
    ) -> dict[str, Any]:
        """Delete a snapshot from run state, unlink journal refs, remove JPEG, and sync timelapse."""
        clean_path = file_path.strip().lstrip("/") if isinstance(file_path, str) else ""
        if not clean_path or "\\" in clean_path or ".." in clean_path.split("/"):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="snapshot_not_found",
                translation_placeholders={"file_path": str(file_path)},
            )

        gb_name = str(self.entry.data.get(CONF_NAME, self.entry.title or DEFAULT_NAME))
        req_run = run_id.strip().lower() if isinstance(run_id, str) and run_id.strip() else None

        target_is_active = False
        target_run_id: str | None = None
        remaining_paths: list[str] = []
        existing_tl_path: str | None = None
        unlinked_count = 0

        async with self._tick_lock:
            if req_run is None or req_run in ("current", self.stored_state.current_run_id.lower()):
                kept_snaps = [
                    s for s in self.stored_state.current_run_snapshots if s.file_path != clean_path
                ]
                if len(kept_snaps) != len(self.stored_state.current_run_snapshots):
                    target_is_active = True
                    target_run_id = self.stored_state.current_run_id
                    self.stored_state.current_run_snapshots = kept_snaps
                    new_journal: list[RunJournalEntry] = []
                    for j_item in self.stored_state.current_run_journal:
                        if j_item.snapshot_path == clean_path:
                            unlinked_count += 1
                            new_journal.append(replace(j_item, snapshot_path=None))
                        else:
                            new_journal.append(j_item)
                    self.stored_state.current_run_journal = new_journal
                    remaining_paths = [s.file_path for s in kept_snaps]
                    existing_tl_path = timelapse_rel_path_for_run(gb_name, target_run_id)
                elif req_run is not None:
                    raise ServiceValidationError(
                        translation_domain=DOMAIN,
                        translation_key="snapshot_not_found",
                        translation_placeholders={"file_path": clean_path},
                    )

            if not target_is_active:
                arch_candidates: list[LastRunSummary]
                if req_run is not None:
                    found_arch = self._find_archived_run(req_run)
                    if found_arch is None:
                        raise ServiceValidationError(
                            translation_domain=DOMAIN,
                            translation_key="run_not_found",
                            translation_placeholders={"run_id": run_id or ""},
                        )
                    arch_candidates = [found_arch]
                else:
                    arch_candidates = list(reversed(self.stored_state.run_history))
                    if (
                        self.stored_state.last_run_summary is not None
                        and self.stored_state.last_run_summary not in arch_candidates
                    ):
                        arch_candidates.insert(0, self.stored_state.last_run_summary)

                matched_arch: LastRunSummary | None = None
                for arch in arch_candidates:
                    if any(s.file_path == clean_path for s in arch.snapshots):
                        matched_arch = arch
                        break
                if matched_arch is None:
                    raise ServiceValidationError(
                        translation_domain=DOMAIN,
                        translation_key="snapshot_not_found",
                        translation_placeholders={"file_path": clean_path},
                    )
                target_run_id = matched_arch.run_id
                kept_arch_snaps = tuple(
                    s for s in matched_arch.snapshots if s.file_path != clean_path
                )
                updated_arch_journal: list[RunJournalEntry] = []
                for j_item in matched_arch.journal:
                    if j_item.snapshot_path == clean_path:
                        unlinked_count += 1
                        updated_arch_journal.append(replace(j_item, snapshot_path=None))
                    else:
                        updated_arch_journal.append(j_item)
                existing_tl_path = matched_arch.timelapse_path or timelapse_rel_path_for_run(
                    gb_name, target_run_id
                )
                remaining_paths = [s.file_path for s in kept_arch_snaps]
                updated_arch = replace(
                    matched_arch,
                    snapshots=kept_arch_snaps,
                    journal=tuple(updated_arch_journal),
                    timelapse_path=(
                        None if len(kept_arch_snaps) < 2 else matched_arch.timelapse_path
                    ),
                )
                self.stored_state.update_archived_run(updated_arch)

            await self.store.async_save(self.stored_state)

        assert target_run_id is not None
        deleted_file = await async_delete_snapshot_file(self.hass, clean_path)

        final_tl_path: str | None = None
        if len(remaining_paths) < 2:
            if existing_tl_path is not None:
                await async_delete_snapshot_file(self.hass, existing_tl_path)
            final_tl_path = None
        elif existing_tl_path is not None and await async_snapshot_file_exists(
            self.hass, existing_tl_path
        ):
            final_tl_path = await async_generate_run_timelapse(
                self.hass,
                growbox_name=gb_name,
                run_id=target_run_id,
                snapshot_rel_paths=remaining_paths,
            )
            if not target_is_active:
                async with self._tick_lock:
                    refreshed_arch = self._find_archived_run(target_run_id)
                    if (
                        refreshed_arch is not None
                        and refreshed_arch.timelapse_path != final_tl_path
                    ):
                        self.stored_state.update_archived_run(
                            replace(refreshed_arch, timelapse_path=final_tl_path)
                        )
                        await self.store.async_save(self.stored_state)

        self.async_update_listeners()
        return {
            "growbox": gb_name,
            "run_id": target_run_id,
            "file_path": clean_path,
            "deleted_file": deleted_file,
            "unlinked_journal_entries": unlinked_count,
            "timelapse_path": final_tl_path,
        }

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
        camera_id = _opt_str(self.entry.options.get(CONF_TENT_CAMERA))
        if camera_id is None:
            return False
        per_day = int(
            self.entry.options.get(
                CONF_CAMERA_SNAPSHOTS_PER_DAY,
                DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
            )
        )
        due_slot = select_due_snapshot_slot(
            snapshots_per_day=per_day,
            active_phase=self.stored_state.active_phase,
            photoperiod=photo_win,
            local_time=local_dt.time(),
            local_date=local_dt.date().isoformat(),
            sunrise_ramp_minutes=cfg.sunrise_ramp_minutes,
            captured_slot_keys=(
                rec.slot_key
                for rec in self.stored_state.current_run_snapshots
                if rec.slot_key is not None
            ),
            hours_on=targets.hours_on,
            local_dt=local_dt,
        )
        if due_slot is None:
            return False
        if (
            self._last_snapshot_failure_utc is not None
            and (now_utc - self._last_snapshot_failure_utc).total_seconds()
            < SNAPSHOT_FAILURE_COOLDOWN_SECONDS
        ):
            return False

        counters = self.stored_state.counters
        run_day = (
            max(1, int((now_utc - counters.run_started_at).total_seconds() // 86400) + 1)
            if counters.run_started_at is not None
            else 1
        )
        phase_day = (
            max(1, int((now_utc - counters.phase_started_at).total_seconds() // 86400) + 1)
            if counters.phase_started_at is not None
            else 1
        )
        record = await async_capture_run_snapshot(
            self.hass,
            camera_entity_id=camera_id,
            growbox_name=str(self.entry.data.get(CONF_NAME, self.entry.title or DEFAULT_NAME)),
            run_id=self.stored_state.current_run_id,
            run_day=run_day,
            phase=self.stored_state.active_phase.value,
            phase_day=phase_day,
            now_utc=now_utc,
            slot_key=due_slot,
            canopy_temp_c=growbox_env.temperature_c,
            canopy_rh_pct=growbox_env.relative_humidity_pct,
            leaf_vpd_kpa=(
                result.growbox_metrics.leaf_vpd_kpa if result.growbox_metrics is not None else None
            ),
        )
        if record is None:
            self._last_snapshot_failure_utc = now_utc
            return False
        self._last_snapshot_failure_utc = None
        self.stored_state.append_run_snapshot(record)
        return True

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
        winning_by_entity: dict[str, ActuatorCommand] = {}
        for cmd in result.commands:
            adapter = self.adapters.get(cmd.actuator_id)
            if adapter is None:
                continue
            for eid in adapter.watched_entity_ids:
                prev_cmd = winning_by_entity.get(eid)
                if prev_cmd is None or _command_rank(cmd) < _command_rank(prev_cmd):
                    winning_by_entity[eid] = cmd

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

        prev_by_actuator = {a.actuator_id: a for a in snapshot.actuators}

        async def _dispatch_tent_cmd(cmd: ActuatorCommand) -> None:
            adapter = self.adapters.get(cmd.actuator_id)
            if adapter is None:
                return
            if any(winning_by_entity.get(eid) is not cmd for eid in adapter.watched_entity_ids):
                return
            apply_res = await adapter.async_apply(cmd, now_utc=now_utc)
            if apply_res.coalesced:
                self._pending_hold_release_log.discard(cmd.actuator_id)
            if apply_res.dispatched:
                self._emit_command_activity(cmd, prev_by_actuator.get(cmd.actuator_id))
            if apply_res.dispatched or apply_res.coalesced:
                watched_set = set(adapter.watched_entity_ids)
                for other in self.adapters.values():
                    if other is not adapter and watched_set.intersection(other.watched_entity_ids):
                        other.sync_sibling_command(cmd)

        async def _dispatch_irr_entry(entry_tuple: tuple[ActuatorCommand, str, str]) -> None:
            cmd, z_id, z_name = entry_tuple
            adapter = self.adapters.get(cmd.actuator_id)
            if adapter is None:
                return
            irr_res = await adapter.async_apply(cmd, now_utc=now_utc)
            if irr_res.dispatched:
                self._emit_command_activity(
                    cmd,
                    prev_by_actuator.get(cmd.actuator_id),
                    subentry_id=z_id,
                    status_key="irrigation_status",
                    detail=z_name,
                )

        # Dispatch P0/P1 safety commands (irrigation cutoffs first) before P2-P4 climate calls
        irr_entries = list(irr_winning.values())
        for item in irr_entries:
            if item[0].priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
                await _dispatch_irr_entry(item)
        for cmd in result.commands:
            if cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
                await _dispatch_tent_cmd(cmd)
        for cmd in result.commands:
            if not cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
                await _dispatch_tent_cmd(cmd)
        for item in irr_entries:
            if not item[0].priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
                await _dispatch_irr_entry(item)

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
        # so active Lung-Room assistance is reflected in the same tick with zero 1-tick lag (W-02).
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

    def _growbox_display_name(self) -> str:
        return str(self.entry.data.get(CONF_NAME, self.entry.title or DEFAULT_NAME))

    def _emit_lifecycle_activity(
        self,
        *,
        kind: str,
        reason_key: str,
        from_state: str | None = None,
        to_state: str | None = None,
        detail: str | None = None,
    ) -> None:
        device_id, status_eid = resolve_device_and_status_entity(
            self.hass,
            entry_id=self.entry.entry_id,
            status_key="status",
        )
        async_fire_activity_event(
            self.hass,
            name=self._growbox_display_name(),
            kind=kind,
            reason_key=reason_key,
            entity_id=status_eid,
            device_id=device_id,
            from_state=from_state,
            to_state=to_state,
            detail=detail,
        )

    def _emit_command_activity(
        self,
        cmd: ActuatorCommand,
        prev_snap: ActuatorStateSnapshot | None,
        *,
        subentry_id: str | None = None,
        status_key: str = "status",
        detail: str | None = None,
    ) -> None:
        if not self._activity_debouncer.should_log_command(cmd):
            return
        device_id, status_eid = resolve_device_and_status_entity(
            self.hass,
            entry_id=self.entry.entry_id,
            status_key=status_key,
            subentry_id=subentry_id,
        )
        from_st, to_st = command_state_transition(cmd, prev_snap)
        resumed_from_hold = cmd.actuator_id in self._pending_hold_release_log
        self._pending_hold_release_log.discard(cmd.actuator_id)
        async_fire_activity_event(
            self.hass,
            name=self._growbox_display_name(),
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
        )

    def _emit_safety_and_hold_activities(
        self,
        result: TickResult,
        irrigation_runtimes: dict[str, IrrigationZoneRuntime],
        *,
        now_utc: datetime,
    ) -> None:
        device_id, status_eid = resolve_device_and_status_entity(
            self.hass,
            entry_id=self.entry.entry_id,
            status_key="status",
        )
        name = self._growbox_display_name()

        # P0/P1 safety events (rising edge only so standing alerts do not spam)
        active_high_codes: set[str] = set()
        for ev in result.safety_events:
            if not ev.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
                continue
            active_high_codes.add(ev.code)
            if ev.code not in self._logged_safety_codes:
                async_fire_activity_event(
                    self.hass,
                    name=name,
                    kind="safety",
                    reason_key=ev.code,
                    entity_id=status_eid,
                    device_id=device_id,
                    priority=priority_code(ev.priority),
                )
        self._logged_safety_codes = active_high_codes

        # P0/P1 irrigation-zone safety events (rising edge per zone device)
        active_irr_codes: set[tuple[str, str]] = set()
        for z_id, rt in irrigation_runtimes.items():
            for ev in rt.result.safety_events:
                if not ev.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
                    continue
                irr_key = (z_id, ev.code)
                active_irr_codes.add(irr_key)
                if irr_key not in self._logged_irrigation_safety_codes:
                    z_dev_id, z_status_eid = resolve_device_and_status_entity(
                        self.hass,
                        entry_id=self.entry.entry_id,
                        status_key="irrigation_status",
                        subentry_id=z_id,
                    )
                    async_fire_activity_event(
                        self.hass,
                        name=rt.config.name,
                        kind="safety",
                        reason_key=ev.code,
                        entity_id=z_status_eid,
                        device_id=z_dev_id,
                        priority=priority_code(ev.priority),
                    )
        self._logged_irrigation_safety_codes = active_irr_codes

        # Newly latched manual override holds (and forget debouncer state on hold start/expiry)
        active_holds = self.stored_state.manual_holds
        for changed_id in self._logged_manual_holds ^ set(active_holds):
            self._activity_debouncer.forget(changed_id)
        for act_id, hold_until in active_holds.items():
            if act_id in self._logged_manual_holds:
                continue
            adapter = self.adapters.get(act_id)
            mins = max(1, round((hold_until - now_utc).total_seconds() / 60.0))
            async_fire_activity_event(
                self.hass,
                name=name,
                kind="manual_hold",
                reason_key="manual_hold_active",
                entity_id=status_eid,
                device_id=device_id,
                role=adapter.role.value if adapter is not None else None,
                target_entity_id=act_id,
                detail=str(mins),
            )
        self._logged_manual_holds = set(active_holds)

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
        if in_startup_grace:
            return (), ()

        reasons: list[str] = []
        affected: list[str] = []

        def _add_reason(reason: str) -> None:
            if reason not in reasons:
                reasons.append(reason)

        def _add_entity(entity_id: str) -> None:
            if entity_id not in affected:
                affected.append(entity_id)

        if temp_res.degraded or rh_res.degraded:
            _add_reason("sensor_degraded")
            for eid in (
                *temp_res.unavailable_sensor_ids,
                *temp_res.rejected_outlier_ids,
                *rh_res.unavailable_sensor_ids,
                *rh_res.rejected_outlier_ids,
            ):
                _add_entity(eid)

        for act_id, adapter in self.adapters.items():
            for eid in adapter.watched_entity_ids:
                st = self.hass.states.get(eid)
                if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                    _add_reason("actuator_unavailable")
                    _add_entity(eid)
            if adapter.last_dispatch_failed:
                _add_reason("actuator_command_failed")
                for eid in adapter.watched_entity_ids:
                    _add_entity(eid)
            if isinstance(adapter, AcInfinityUisAdapter) and adapter.has_controller_mode_conflict():
                _add_reason("controller_mode_conflict")
                _add_entity(adapter.mode_entity_id or act_id)

        if (lung_sub := self.lung_room_subentry) is not None:
            for list_key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS):
                for eid in lung_sub.data.get(list_key, ()):
                    if isinstance(eid, str) and eid:
                        st = self.hass.states.get(eid)
                        if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                            _add_reason("lung_room_sensor_unavailable")
                            _add_entity(eid)

        for eid in self._domain_arbiter.unavailable_room_entities(self._room_key):
            _add_reason("lung_room_actuator_unavailable")
            _add_entity(eid)

        for eid in self._domain_arbiter.failed_room_entities(self._room_key):
            _add_reason("actuator_command_failed")
            _add_entity(eid)

        if self._domain_arbiter.has_config_mismatch(self._room_key):
            _add_reason("lung_room_config_mismatch")

        for eid in sorted(collect_referenced_sensor_entities(self.entry)):
            if eid in affected:
                continue
            st = self.hass.states.get(eid)
            if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                _add_reason("sensor_unavailable")
                _add_entity(eid)

        if result.status is ControllerStatus.FAULT_EMPTY_TANK or any(
            ev.code.endswith("_tank_empty_or_idle") for ev in result.safety_events
        ):
            _add_reason("empty_tank")
        if any(ev.code == "grow_light_no_power" for ev in result.safety_events):
            _add_reason("grow_light_no_power")
            if (light_eid := _opt_str(self.entry.data.get(CONF_GROW_LIGHT))) is not None:
                _add_entity(light_eid)
        if any(ev.code == "grow_light_stuck_on" for ev in result.safety_events):
            _add_reason("grow_light_stuck_on")
        for ev in result.safety_events:
            base_code, _, target_id = ev.code.partition(":")
            resolved_target = strip_actuator_role_prefix(target_id) if target_id else ""
            if base_code == "exhaust_fan_failure":
                _add_reason("exhaust_fan_failure")
                if resolved_target:
                    _add_entity(resolved_target)
            elif base_code == "circulation_fan_failure":
                _add_reason("circulation_fan_failure")
                if resolved_target:
                    _add_entity(resolved_target)
            elif base_code == "heater_no_power":
                _add_reason("heater_no_power")
                if resolved_target:
                    _add_entity(resolved_target)
            elif base_code == "cooler_no_power":
                _add_reason("cooler_no_power")
                if resolved_target:
                    _add_entity(resolved_target)
        for eid in room_power_fault_entities:
            _add_reason("lung_room_actuator_no_power")
            _add_entity(eid)
        if any(ev.code == "ppfd_sensor_occluded" for ev in result.safety_events):
            _add_reason("ppfd_sensor_occluded")
            if (ppfd_eid := _opt_str(self.entry.options.get(CONF_PPFD_SENSOR))) is not None:
                _add_entity(ppfd_eid)

        return tuple(reasons), tuple(affected)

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

    def _build_controller_config(self) -> ControllerConfig:
        data = self.entry.data
        opts = self.entry.options
        lung_sub = self.lung_room_subentry
        max_room_rh = (
            float(lung_sub.data.get(CONF_MAX_ROOM_RH_PCT, DEFAULT_LUNG_ROOM_MAX_RH_PCT))
            if lung_sub is not None
            else DEFAULT_LUNG_ROOM_MAX_RH_PCT
        )
        min_room_temp = (
            float(lung_sub.data.get(CONF_MIN_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MIN_TEMP_C))
            if lung_sub is not None
            else DEFAULT_LUNG_ROOM_MIN_TEMP_C
        )
        max_room_temp = (
            float(lung_sub.data.get(CONF_MAX_ROOM_TEMP_C, DEFAULT_LUNG_ROOM_MAX_TEMP_C))
            if lung_sub is not None
            else DEFAULT_LUNG_ROOM_MAX_TEMP_C
        )
        min_room_vent = (
            float(
                lung_sub.data.get(
                    CONF_MIN_ROOM_VENTILATION_PCT,
                    DEFAULT_MIN_ROOM_VENTILATION_PCT,
                )
            )
            if lung_sub is not None
            else DEFAULT_MIN_ROOM_VENTILATION_PCT
        )
        max_room_vent = (
            float(
                lung_sub.data.get(
                    CONF_MAX_ROOM_VENTILATION_PCT,
                    DEFAULT_MAX_ROOM_VENTILATION_PCT,
                )
            )
            if lung_sub is not None
            else DEFAULT_MAX_ROOM_VENTILATION_PCT
        )
        win_delay = (
            float(
                lung_sub.data.get(
                    CONF_WINDOW_OPEN_DELAY_SECONDS,
                    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
                )
            )
            if lung_sub is not None
            else DEFAULT_WINDOW_OPEN_DELAY_SECONDS
        )
        room_quiet_enabled = (
            bool(lung_sub.data.get(CONF_LUNG_ROOM_QUIET_HOURS_ENABLED, False))
            if lung_sub is not None
            else False
        )
        room_quiet_start = _parse_time(
            lung_sub.data.get(CONF_LUNG_ROOM_QUIET_HOURS_START) if lung_sub is not None else None,
            default_str=DEFAULT_QUIET_HOURS_START,
        )
        room_quiet_end = _parse_time(
            lung_sub.data.get(CONF_LUNG_ROOM_QUIET_HOURS_END) if lung_sub is not None else None,
            default_str=DEFAULT_QUIET_HOURS_END,
        )
        room_quiet_max_vent = (
            float(
                lung_sub.data.get(
                    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
                    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
                )
            )
            if lung_sub is not None
            else DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT
        )
        room_quiet_pause_appliances = (
            bool(lung_sub.data.get(CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES, False))
            if lung_sub is not None
            else False
        )
        room_recovery_type = _safe_enum(
            VentilationRecoveryType,
            lung_sub.data.get(CONF_VENTILATION_RECOVERY_TYPE) if lung_sub is not None else None,
            VentilationRecoveryType.NONE,
        )
        room_targets = self._domain_arbiter.room_targets(self._room_key)
        room_has_heater = room_targets is not None and room_targets.heater_id is not None
        raw_nominal = opts.get(CONF_NOMINAL_PPFD_UMOL)
        nominal_ppfd = (
            float(raw_nominal)
            if isinstance(raw_nominal, (int, float))
            and not isinstance(raw_nominal, bool)
            and float(raw_nominal) > 0.0
            else None
        )
        return ControllerConfig(
            lights_on_time=_parse_time(
                data.get(CONF_LIGHTS_ON_TIME),
                default_str=DEFAULT_LIGHTS_ON_TIME,
            ),
            sunrise_ramp_minutes=float(
                opts.get(OPT_SUNRISE_RAMP_MINUTES, DEFAULT_SUNRISE_RAMP_MINUTES)
            ),
            sunset_ramp_minutes=float(
                opts.get(OPT_SUNRISE_RAMP_MINUTES, DEFAULT_SUNRISE_RAMP_MINUTES)
            ),
            min_dim_percent=float(opts.get(CONF_MIN_DIM_PERCENT, DEFAULT_MIN_DIM_PERCENT)),
            max_light_intensity_pct=float(
                opts.get(OPT_MAX_LIGHT_INTENSITY_PCT, DEFAULT_MAX_LIGHT_INTENSITY_PCT)
            ),
            light_intensity_mode=_safe_enum(
                LightIntensityMode,
                opts.get(OPT_LIGHT_INTENSITY_MODE),
                LightIntensityMode.MANUAL_PERCENT,
            ),
            nominal_ppfd_umol=nominal_ppfd,
            min_exhaust_pct=float(opts.get(OPT_MIN_EXHAUST_PCT, DEFAULT_MIN_ODOR_EXHAUST_PCT)),
            max_exhaust_pct=float(opts.get(OPT_MAX_EXHAUST_PCT, DEFAULT_MAX_EXHAUST_PCT)),
            carbon_filter_installed=bool(
                data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
            ),
            min_circulation_pct=float(
                opts.get(OPT_MIN_CIRCULATION_PCT, DEFAULT_MIN_CIRCULATION_PCT)
            ),
            max_circulation_pct=float(
                opts.get(OPT_MAX_CIRCULATION_PCT, DEFAULT_MAX_CIRCULATION_PCT)
            ),
            quiet_hours_enabled=bool(opts.get(CONF_QUIET_HOURS_ENABLED, False)),
            quiet_hours_start=_parse_time(
                opts.get(CONF_QUIET_HOURS_START),
                default_str=DEFAULT_QUIET_HOURS_START,
            ),
            quiet_hours_end=_parse_time(
                opts.get(CONF_QUIET_HOURS_END),
                default_str=DEFAULT_QUIET_HOURS_END,
            ),
            quiet_max_fan_pct=float(opts.get(CONF_QUIET_MAX_FAN_PCT, DEFAULT_QUIET_MAX_FAN_PCT)),
            quiet_max_circulation_pct=float(
                opts.get(CONF_QUIET_MAX_CIRCULATION_PCT, DEFAULT_QUIET_MAX_CIRCULATION_PCT)
            ),
            lung_room_max_rh_pct=max_room_rh,
            lung_room_min_temp_c=min_room_temp,
            lung_room_max_temp_c=max_room_temp,
            min_room_ventilation_pct=min_room_vent,
            max_room_ventilation_pct=max_room_vent,
            lung_room_ventilation_recovery_type=room_recovery_type,
            lung_room_has_heater=room_has_heater,
            lung_room_quiet_hours_enabled=room_quiet_enabled,
            lung_room_quiet_hours_start=room_quiet_start,
            lung_room_quiet_hours_end=room_quiet_end,
            lung_room_quiet_max_ventilation_pct=room_quiet_max_vent,
            lung_room_quiet_pause_appliances=room_quiet_pause_appliances,
            window_open_delay_seconds=win_delay,
            auto_tending_enabled=bool(opts.get(OPT_AUTO_TENDING_ENABLED, False)),
            tent_door_open_delay_seconds=float(
                opts.get(
                    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
                    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
                )
            ),
            inspection_dim_enabled=bool(opts.get(OPT_INSPECTION_DIM_ENABLED, True)),
        )

    def _build_effective_targets(self) -> EffectivePhaseTargets:
        data = self.entry.data
        opts = self.entry.options
        genetics = _safe_enum(
            GeneticsType,
            data.get(CONF_GENETICS_TYPE),
            GeneticsType.PHOTOPERIOD,
        )

        phase_or_profile: GrowthPhase | PhaseProfile = self.stored_state.active_phase
        hours_override: float | None = None
        recipe_id = self.stored_state.custom_recipe_subentry_id
        if recipe_id is not None and (sub := self.custom_recipe_subentries.get(recipe_id)):
            phase_or_profile = _profile_from_recipe_subentry(sub)
            if CONF_PHOTOPERIOD_HOURS_ON in sub.data:
                hours_override = float(sub.data[CONF_PHOTOPERIOD_HOURS_ON])

        day_off = float(opts.get(OPT_DAY_TEMP_OFFSET_C, 0.0))
        night_off = float(opts.get(OPT_NIGHT_TEMP_OFFSET_C, 0.0))
        vpd_off = float(opts.get(OPT_VPD_OFFSET_KPA, 0.0))

        return resolve_effective_targets(
            phase_or_profile,
            genetics=genetics,
            autoflower_hours_on=float(
                opts.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON)
            ),
            hours_on_override=hours_override,
            carbon_filter_installed=bool(
                data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
            ),
            propagation_dome_used=bool(opts.get(CONF_PROPAGATION_DOME_USED, False)),
            day_temp_offset_c=day_off,
            night_temp_offset_c=night_off,
            vpd_offset_kpa=vpd_off,
        )

    def _read_standalone_power_watts(self) -> float:
        """Read ``CONF_POWER_SENSOR`` when no configured actuator adapter owns it."""
        return read_standalone_power_watts(self.hass, self.entry.options, self.adapters)


def _profile_from_recipe_subentry(subentry: ConfigSubentry) -> PhaseProfile:
    d: Mapping[str, Any] = subentry.data
    base = get_phase_profile(
        _safe_enum(GrowthPhase, d.get(CONF_BASE_PHASE), GrowthPhase.EARLY_FLOWER)
    )
    rh_high = float(d.get(CONF_TARGET_RH_HIGH_PCT, base.target_rh_pct.high))
    return PhaseProfile(
        phase=base.phase,
        photoperiod_hours_on=float(d.get(CONF_PHOTOPERIOD_HOURS_ON, base.photoperiod_hours_on)),
        day_temp_c=RangeBand(
            float(d.get(CONF_DAY_TEMP_LOW_C, base.day_temp_c.low)),
            float(d.get(CONF_DAY_TEMP_HIGH_C, base.day_temp_c.high)),
        ),
        night_temp_c=RangeBand(
            float(d.get(CONF_NIGHT_TEMP_LOW_C, base.night_temp_c.low)),
            float(d.get(CONF_NIGHT_TEMP_HIGH_C, base.night_temp_c.high)),
        ),
        target_rh_pct=RangeBand(
            float(d.get(CONF_TARGET_RH_LOW_PCT, base.target_rh_pct.low)),
            rh_high,
        ),
        hard_max_rh_pct=max(rh_high + 4.0, base.hard_max_rh_pct),
        target_leaf_vpd_kpa=RangeBand(
            float(d.get(CONF_TARGET_VPD_LOW_KPA, 1.0)),
            float(d.get(CONF_TARGET_VPD_HIGH_KPA, 1.4)),
        ),
        target_dli_mol_m2_d=base.target_dli_mol_m2_d,
        min_dew_point_spread_c=base.min_dew_point_spread_c,
        lock_light_off=base.lock_light_off,
        dark_period_light_leak_guard=base.dark_period_light_leak_guard,
        allow_circulation_humidity_boost=base.allow_circulation_humidity_boost,
        enforce_odor_negative_pressure=base.enforce_odor_negative_pressure,
        default_light_intensity_pct=float(
            d.get(CONF_TARGET_LIGHT_INTENSITY_PCT, base.default_light_intensity_pct)
        ),
    )


def custom_recipe_label(subentry: ConfigSubentry) -> str:
    """Return display name of a custom phase recipe."""
    return str(subentry.data.get(CONF_RECIPE_NAME, subentry.title))


def _parse_time(raw: Any, *, default_str: str) -> time:
    if isinstance(raw, str) and raw:
        parsed = dt_util.parse_time(raw)
        if parsed is not None:
            return parsed
    fallback = dt_util.parse_time(default_str)
    return fallback if fallback is not None else time(6, 0)


def _command_rank(cmd: ActuatorCommand) -> tuple[int, int, int]:
    """Return comparison key where lower wins on a shared entity (P0/P1 safety, then ON > OFF)."""
    is_emerg = cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return (int(cmd.priority) if is_emerg else 10, 0 if cmd.turn_on else 1, int(cmd.priority))
