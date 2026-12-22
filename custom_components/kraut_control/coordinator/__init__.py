"""DataUpdateCoordinator for KrautControl."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, time, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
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
from ..coercion import opt_str as _opt_str
from ..coercion import safe_enum as _safe_enum
from ..const import (
    CONF_BASE_PHASE,
    CONF_GENETICS_TYPE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_RECIPE_NAME,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_WINDOW_SENSORS,
    DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    DEFAULT_TICK_INTERVAL_SECONDS,
    DOMAIN,
    JOURNAL_CATEGORY_NOTE,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_VPD_OFFSET_KPA,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from ..engine import (
    PLAN_PHASES,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    GrowthPhase,
    LightsOnShiftState,
    LungRoomArbitrationResult,
    OperatingMode,
    PersistentCounters,
    PhotoperiodWindow,
    TickResult,
    TickSnapshot,
    advance_lights_on_shift,
    apply_action_hint_snooze,
    create_lights_on_shift,
    evaluate_effective_photoperiod,
    resolve_phase_plan_days,
)
from ..frontend import async_notify_frontend_update, async_sync_sidebar_dashboard
from ..identifiers import entry_display_name
from ..lung_room import LungRoomDomainCoordinator
from ..persistence import (
    AiJournalMetadata,
    KrautControlStore,
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    RunSnapshotRecord,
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
from ..runs.lifecycle import (
    UNSET,
    apply_finish_run,
    apply_phase_change,
    apply_reconfigured_state,
    apply_set_phase_day,
    apply_start_new_run,
    apply_update_run_metadata,
    async_maybe_auto_export,
)
from ..runs.repository import runs_of
from ..runs.snapshot_service import (
    async_capture_snapshot as _async_capture_snapshot_impl,
)
from ..runs.snapshot_service import (
    async_delete_snapshot as _async_delete_snapshot_impl,
)
from ..runs.snapshot_service import (
    async_maybe_capture_scheduled_snapshot as _async_maybe_capture_scheduled_snapshot_impl,
)
from ..runs.snapshot_service import (
    async_update_snapshot as _async_update_snapshot_impl,
)
from ..telemetry import read_binary
from .activity import (
    emit_lifecycle_activity as _emit_lifecycle_activity_impl,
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
    sanitize_duration_minutes,
)
from .irrigation import (
    IrrigationZoneRuntime,
)
from .irrigation import (
    async_clear_zone_lockout as _async_clear_zone_lockout_impl,
)
from .irrigation import (
    async_water_zone_now as _async_water_zone_now_impl,
)
from .tick import ScheduledSnapshotRequest, async_execute_tick

__all__ = [
    "GrowboxCoordinatorData",
    "IrrigationZoneRuntime",
    "KrautControlCoordinator",
    "LungRoomDomainCoordinator",
    "ResolvedPhotoperiod",
    "custom_recipe_label",
]

_LOGGER = logging.getLogger(__name__)
_CUSTOM_PHASE_PREFIX = "recipe:"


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
        # Non-reentrant: mutating helpers must release _tick_lock before awaiting async_refresh().
        self._tick_lock = asyncio.Lock()
        self._suppress_reload_count = 0
        self._last_snapshot_failure_by_camera: dict[str, datetime] = {}
        self._pending_snapshot_request: ScheduledSnapshotRequest | None = None
        self._scheduled_snapshot_task: asyncio.Task[None] | None = None
        self._unloading: bool = False
        self._pending_immediate_refresh: bool = False
        self._immediate_refresh_task: asyncio.Task[None] | None = None
        # Seed from persisted holds so HA restarts do not re-emit duplicate Logbook alerts.
        self.activity = ActuatorActivityTracker(logged_manual_holds=state.manual_holds)

        lung_sub = self.lung_room_subentry
        if lung_sub is not None:
            self._room_key = self._domain_arbiter.register_growbox_room(
                entry.entry_id,
                lung_sub,
                override_tracker,
            )
            now_init = dt_util.utcnow()
            # If a sibling already owns this room, adopt live arbiter exclusions and prune
            # stale persisted ones; only seed the arbiter from disk on cold first registration.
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
    def is_unloading(self) -> bool:
        """Return True once entry shutdown/unload has started."""
        return self._unloading

    def last_snapshot_failure_for_camera(self, camera_entity_id: str) -> datetime | None:
        """Return timestamp of the last failed scheduled snapshot attempt for one camera."""
        return self._last_snapshot_failure_by_camera.get(camera_entity_id)

    def set_snapshot_failure_for_camera(
        self, camera_entity_id: str, value: datetime | None
    ) -> None:
        """Record or clear the scheduled snapshot failure cooldown timestamp for one camera."""
        if value is None:
            self._last_snapshot_failure_by_camera.pop(camera_entity_id, None)
        else:
            self._last_snapshot_failure_by_camera[camera_entity_id] = value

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

    @property
    def device_binding_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Return configured Device Binding (cross-device wiring) subentries."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING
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
        """Subscribe to immediate critical binary sensors (door, leak, reservoir, windows)."""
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

    async def async_shutdown_entry(self, *, persist_state: bool = False) -> None:
        """Cancel background tasks, drain in-flight ticks, and unregister on unload."""
        self._unloading = True
        self._pending_snapshot_request = None
        self._pending_immediate_refresh = False
        self.async_stop_listeners()
        for bg_task in (self._immediate_refresh_task, self._scheduled_snapshot_task):
            if bg_task is not None and not bg_task.done():
                bg_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await bg_task
        self._immediate_refresh_task = None
        self._scheduled_snapshot_task = None
        # Drain any in-flight tick under _tick_lock before final save and room unregistration.
        async with self._tick_lock:
            self.async_stop_listeners()
            if persist_state:
                now_utc = dt_util.utcnow()
                self.stored_state.manual_holds = self.override_tracker.active_holds(now_utc=now_utc)
                merged_exclusions = dict(self.override_tracker.active_exclusions(now_utc=now_utc))
                merged_exclusions.update(self.active_room_exclusions(now_utc=now_utc))
                self.stored_state.excluded_actuators = merged_exclusions
                await self.store.async_save(self.stored_state)
            await self._domain_arbiter.async_unregister_growbox(
                self._room_key,
                self.entry.entry_id,
                now_utc=dt_util.utcnow(),
            )

    @callback
    def _request_immediate_refresh(self) -> None:
        """Coalesce rapid critical-sensor and sub-tick wakeup triggers into one refresh task."""
        if self._unloading:
            return
        if self._immediate_refresh_task is not None and not self._immediate_refresh_task.done():
            self._pending_immediate_refresh = True
            return

        async def _runner() -> None:
            try:
                while not self._unloading:
                    self._pending_immediate_refresh = False
                    await self.async_refresh()
                    if not self._pending_immediate_refresh:
                        break
            except asyncio.CancelledError:
                raise
            finally:
                if self._immediate_refresh_task is asyncio.current_task():
                    self._immediate_refresh_task = None

        self._immediate_refresh_task = self.hass.async_create_task(
            _runner(),
            name=f"{DOMAIN}_immediate_refresh_{self.entry.entry_id}",
        )

    @callback
    def _async_on_critical_sensor_event(self, _event: Event[EventStateChangedData]) -> None:
        """Trigger an immediate evaluation tick when door, window, or leak state flips."""
        self._request_immediate_refresh()

    async def async_set_operating_mode(self, mode: OperatingMode) -> None:
        """Switch between ``Autopilot``, ``Advisor``, and ``Standby`` immediately."""
        async with self._tick_lock:
            self.stored_state.operating_mode = mode
            await self.store.async_save(self.stored_state)
        await self.async_refresh()
        async_notify_frontend_update(self.hass, entry_id=self.entry.entry_id, topic="config")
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
            next_phase = _safe_enum(
                GrowthPhase,
                sub.data.get(CONF_BASE_PHASE),
                GrowthPhase.EARLY_FLOWER,
            )
        else:
            next_phase = GrowthPhase(option)

        async with self._tick_lock:
            prev_phase = apply_phase_change(
                self.stored_state,
                now=now,
                next_phase=next_phase,
                custom_recipe_subentry_id=recipe_id,
                custom_recipe_name=recipe_name,
            )
            if prev_phase is not next_phase:
                self.emit_lifecycle_activity(
                    kind="phase_change",
                    reason_key="phase_change",
                    from_state=prev_phase.value,
                    to_state=next_phase.value,
                )
            await self.store.async_save(self.stored_state)
        await self.async_refresh()
        async_notify_frontend_update(self.hass, entry_id=self.entry.entry_id, topic="config")
        await async_sync_sidebar_dashboard(self.hass)

    def is_live_leak_detected(self) -> bool:
        """Return True if a configured growbox leak sensor is currently active."""
        leak_eid = _opt_str(self.entry.options.get(CONF_LEAK_SENSOR))
        return leak_eid is not None and read_binary(self.hass, leak_eid)

    def _active_p0_emergency_reason(self) -> str | None:
        """Return the active P0 safety lockout code if flood or thermal shutoff is engaged."""
        if self.is_live_leak_detected():
            return ControllerStatus.EMERGENCY_LEAK_LOCKOUT.value
        if self.stored_state.counters.thermal_shutoff_latched or (
            self.data is not None
            and self.data.result.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
        ):
            return ControllerStatus.EMERGENCY_THERMAL_CUTOFF.value
        return None

    async def async_start_maintenance_pause(
        self,
        *,
        minutes: float = DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    ) -> None:
        """Engage a timed tending pause and gentle inspection dim."""
        growbox_name = self.growbox_display_name()
        duration = sanitize_duration_minutes(minutes)
        # Validate mode and live P0 lockouts inside _tick_lock so concurrent ticks cannot race.
        async with self._tick_lock:
            if self.stored_state.operating_mode is not OperatingMode.AUTOPILOT:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="maintenance_pause_requires_autopilot",
                    translation_placeholders={"growbox": growbox_name},
                )
            if (p0_reason := self._active_p0_emergency_reason()) is not None:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="emergency_lockout_action_blocked",
                    translation_placeholders={"growbox": growbox_name, "reason": p0_reason},
                )
            self.stored_state.maintenance_pause_until = dt_util.utcnow() + timedelta(
                minutes=duration
            )
            self.emit_lifecycle_activity(
                kind="maintenance",
                reason_key="paused_tending",
                detail=str(round(duration)),
            )
            await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_resume_autopilot(self) -> None:
        """Clear Maintenance Pause, Inspection Light, Manual Holds, and Actuator Exclusions."""
        async with self._tick_lock:
            self.stored_state.maintenance_pause_until = None
            self.stored_state.inspection_light_until = None
            self.stored_state.manual_holds.clear()
            self.stored_state.excluded_actuators.clear()
            self.activity.reset()
            self.override_tracker.clear_hold()
            self.override_tracker.clear_exclusion()
            self._domain_arbiter.clear_room_holds(self._room_key)
            self.emit_lifecycle_activity(
                kind="resume_autopilot",
                reason_key="optimal",
            )
            await self.store.async_save(self.stored_state)
        siblings_to_refresh = await _async_sync_room_exclusions_impl(
            self,
            cleared_all_room=True,
        )
        await self.async_refresh()
        for sibling_coord in siblings_to_refresh:
            await sibling_coord.async_refresh()

    async def async_snooze_action_hint(
        self,
        code: str,
        *,
        snooze_minutes: int = DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
        dismiss: bool = False,
    ) -> None:
        """Snooze or dismiss an active live action hint and persist immediately."""
        now_utc = dt_util.utcnow()
        async with self._tick_lock:
            self.stored_state.counters = apply_action_hint_snooze(
                self.stored_state.counters,
                code=code,
                now_utc=now_utc,
                snooze_minutes=snooze_minutes,
                dismiss=dismiss,
            )
            self.activity.logged_action_hint_codes.discard(code)
            await self.store.async_save(self.stored_state)
        await self.async_refresh()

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
            else:
                self.override_tracker.clear_exclusion(act_id)
                self.override_tracker.clear_hold(act_id)
                self.stored_state.excluded_actuators.pop(act_id, None)
                self.stored_state.manual_holds.pop(act_id, None)
            self.activity.forget_actuator(act_id)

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
        resolved_now = dt_util.utcnow() if now_utc is None else now_utc
        resolved_local = dt_util.as_local(resolved_now) if local_dt is None else local_dt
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
        tick_completed_on = (
            self.data.result.completed_lights_on_time
            if (self.data is not None and not fresh_config and active_shift is None)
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
        attachment, AI check, UI hint). Standby, a latched thermal shutoff, live leaks, and P0
        emergencies count as dark because the grow light is parked, so cameras must stay off.
        """
        status = self.data.result.status if self.data is not None else None
        effectively_lit = (
            self.stored_state.operating_mode is not OperatingMode.STANDBY
            and not self.stored_state.counters.thermal_shutoff_latched
            and not self.is_live_leak_detected()
            and status
            not in (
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

    async def async_trigger_inspection_light(self, *, minutes: float = 10.0) -> None:
        """Temporarily turn on gentle inspection lighting (e.g. for checking drying buds).

        Refused in read-only Advisor mode and during a guarded photoperiod flowering dark period.
        """
        growbox_name = entry_display_name(self.entry)
        duration = sanitize_duration_minutes(minutes)
        # Validate mode, P0 lockouts, and dark-period guard inside _tick_lock to eliminate TOCTOU.
        async with self._tick_lock:
            if self.stored_state.operating_mode is OperatingMode.ADVISOR:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="advisor_mode_inspection_blocked",
                    translation_placeholders={"growbox": growbox_name},
                )
            if (p0_reason := self._active_p0_emergency_reason()) is not None:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="emergency_lockout_action_blocked",
                    translation_placeholders={"growbox": growbox_name, "reason": p0_reason},
                )
            targets = self.build_effective_targets()
            if targets.dark_period_light_leak_guard and not self.is_currently_lights_on():
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="dark_period_inspection_blocked",
                    translation_placeholders={"growbox": growbox_name},
                )
            self.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(
                minutes=duration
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
        # Increment before async_update_entry (HA fires listeners synchronously) and roll back
        # on no-op or exception so a leftover token never swallows a later real reload.
        armed = bool(self.entry.update_listeners)
        if armed:
            self.suppress_next_reload()
        try:
            changed = self.hass.config_entries.async_update_entry(
                self.entry,
                data={**self.entry.data, CONF_GENETICS_TYPE: genetics_type},
            )
        except Exception:
            if armed:
                self.consume_reload_suppression()
            raise
        if armed and not changed:
            self.consume_reload_suppression()

    def _sync_active_entry_lights_on_time(self, lights_on_time: time) -> None:
        """Update ``entry.data[CONF_LIGHTS_ON_TIME]`` in-place without triggering entry reload."""
        formatted = lights_on_time.strftime("%H:%M:%S")
        if str(self.entry.data.get(CONF_LIGHTS_ON_TIME, "")) == formatted:
            return
        armed = bool(self.entry.update_listeners)
        if armed:
            self.suppress_next_reload()
        try:
            changed = self.hass.config_entries.async_update_entry(
                self.entry,
                data={**self.entry.data, CONF_LIGHTS_ON_TIME: formatted},
            )
        except Exception:
            if armed:
                self.consume_reload_suppression()
            raise
        if armed and not changed:
            self.consume_reload_suppression()

    async def async_shift_lights_on_time(
        self,
        *,
        target_time: time | None = None,
        max_minutes_per_day: int = DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
        cancel: bool = False,
    ) -> dict[str, Any]:
        """Start, update, or cancel a gradual daily shift of ``lights_on_time`` (#37)."""
        now_utc = dt_util.utcnow()
        local_dt = dt_util.as_local(now_utc)
        async with self._tick_lock:
            prev_shift = self.stored_state.counters.lights_on_shift
            cfg = self.build_controller_config()
            effective_current = (
                prev_shift.current_time if prev_shift is not None else cfg.lights_on_time
            )
            if cancel:
                # Persist whatever effective time was reached so cancelling never jumps backwards.
                if prev_shift is not None:
                    self._sync_active_entry_lights_on_time(prev_shift.current_time)
                self.stored_state.counters = replace(
                    self.stored_state.counters,
                    lights_on_shift=None,
                )
                if prev_shift is not None:
                    self.emit_lifecycle_activity(
                        kind="lights_on_shift_cancelled",
                        reason_key="lights_on_shift_cancelled",
                        from_state=prev_shift.target_time.strftime("%H:%M"),
                        to_state=prev_shift.current_time.strftime("%H:%M"),
                    )
                await self.store.async_save(self.stored_state)
                result_payload: dict[str, Any] = {
                    "active": False,
                    "cancelled": prev_shift is not None,
                    "current_time": effective_current.strftime("%H:%M"),
                }
            else:
                if target_time is None:
                    raise ServiceValidationError(
                        translation_domain=DOMAIN,
                        translation_key="shift_target_time_required",
                    )
                targets = self.build_effective_targets()
                step_cap = max(
                    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
                    min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, int(max_minutes_per_day)),
                )
                new_shift = create_lights_on_shift(
                    current_time=effective_current,
                    target_time=target_time,
                    max_minutes_per_day=step_cap,
                    hours_on=targets.hours_on,
                    lock_light_off=targets.lock_light_off,
                    now_utc=now_utc,
                    local_dt=local_dt,
                    pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
                )
                if new_shift is None:
                    self._sync_active_entry_lights_on_time(
                        time(target_time.hour, target_time.minute)
                    )
                    self.stored_state.counters = replace(
                        self.stored_state.counters,
                        lights_on_shift=None,
                    )
                    await self.store.async_save(self.stored_state)
                    result_payload = {
                        "active": False,
                        "current_time": f"{target_time.hour:02d}:{target_time.minute:02d}",
                        "target_time": f"{target_time.hour:02d}:{target_time.minute:02d}",
                    }
                else:
                    self.stored_state.counters = replace(
                        self.stored_state.counters,
                        lights_on_shift=new_shift,
                    )
                    self.emit_lifecycle_activity(
                        kind="lights_on_shift_started",
                        reason_key="lights_on_shift_started",
                        from_state=new_shift.current_time.strftime("%H:%M"),
                        to_state=new_shift.target_time.strftime("%H:%M"),
                        detail=f"{new_shift.max_minutes_per_day} min/d",
                    )
                    await self.store.async_save(self.stored_state)
                    result_payload = {
                        "active": True,
                        "start_time": new_shift.start_time.strftime("%H:%M"),
                        "current_time": new_shift.current_time.strftime("%H:%M"),
                        "target_time": new_shift.target_time.strftime("%H:%M"),
                        "max_minutes_per_day": new_shift.max_minutes_per_day,
                        "direction": "later" if new_shift.step_direction >= 0 else "earlier",
                        "completed_steps": new_shift.completed_steps,
                        "total_steps": new_shift.total_steps,
                        "next_step_at_utc": (
                            new_shift.next_step_at_utc.isoformat()
                            if new_shift.next_step_at_utc is not None
                            else None
                        ),
                    }
        await self.async_refresh()
        return result_payload

    async def async_set_phase_plan(
        self,
        *,
        phase_days: Mapping[str, int] | None = None,
        reset_to_defaults: bool = False,
    ) -> dict[str, int]:
        """Update or reset per-phase planned durations (days) for the active run (#37)."""
        from .read_models import entry_genetics

        genetics = entry_genetics(
            self.stored_state.current_run_metadata.genetics_type
            or self.entry.data.get(CONF_GENETICS_TYPE)
        )
        defaults = resolve_phase_plan_days(genetics)
        async with self._tick_lock:
            if reset_to_defaults:
                self.stored_state.current_run_phase_plan = {}
            elif phase_days:
                valid_keys = {phase.value for phase in PLAN_PHASES}
                updated = dict(self.stored_state.current_run_phase_plan)
                for key, raw_days in phase_days.items():
                    if key not in valid_keys:
                        continue
                    days = max(1, min(365, int(raw_days)))
                    # Store only deviations from genetics defaults so genetics changes inherit cleanly.
                    if days == defaults[GrowthPhase(key)]:
                        updated.pop(key, None)
                    else:
                        updated[key] = days
                self.stored_state.current_run_phase_plan = updated
            await self.store.async_save(self.stored_state)
            effective = resolve_phase_plan_days(genetics, self.stored_state.current_run_phase_plan)
        await self.async_refresh()
        return {phase.value: effective[phase] for phase in PLAN_PHASES}

    async def async_update_option_value(self, key: str, value: Any) -> None:
        """Persist a ``CONFIG`` number/switch adjustment into ``entry.options`` without reload."""
        # Compute clamped options before arming suppression so errors cannot leak a token.
        new_opts = compute_clamped_option_update(self.entry.options, key, value)
        armed = bool(self.entry.update_listeners)
        if armed:
            self.suppress_next_reload()
        try:
            changed = self.hass.config_entries.async_update_entry(self.entry, options=new_opts)
        except Exception:
            if armed:
                self.consume_reload_suppression()
            raise
        if armed and not changed:
            self.consume_reload_suppression()
        await self.async_refresh()
        async_notify_frontend_update(self.hass, entry_id=self.entry.entry_id, topic="config")
        # Sidebar dashboard charts embed VPD and temperature target bands derived from offsets.
        if key in (OPT_VPD_OFFSET_KPA, OPT_DAY_TEMP_OFFSET_C, OPT_NIGHT_TEMP_OFFSET_C):
            await async_sync_sidebar_dashboard(self.hass)

    async def async_update_lung_room_setting(self, key: str, value: float | bool) -> None:
        """Persist a Lung-Room ``CONFIG`` number/switch setting and sync shared sibling growboxes."""
        await _async_update_lung_room_setting_impl(self, key, value)

    async def async_water_zone_now(self, subentry_id: str) -> None:
        """Trigger a single watchdog-bounded manual watering pulse on ``subentry_id``."""
        await _async_water_zone_now_impl(self, subentry_id)

    async def async_clear_zone_lockout(self, subentry_id: str) -> None:
        """Reset a latched irrigation lockout on ``subentry_id`` after grower inspection."""
        await _async_clear_zone_lockout_impl(self, subentry_id)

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
        keep_phase_plan: bool = False,
    ) -> None:
        """Archive any active run (without clobbering post-harvest archives) and start a fresh run."""
        now = dt_util.utcnow()
        async with self._tick_lock:
            # Capture pre-reset counters/phase before apply_start_new_run clears them for export.
            prev_counters = self.stored_state.counters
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
                keep_phase_plan=keep_phase_plan,
            )
            if self.stored_state.current_run_metadata.genetics_type:
                self._sync_active_entry_genetics(
                    self.stored_state.current_run_metadata.genetics_type
                )
            if archived_summary is not None:
                await async_maybe_auto_export(
                    self.hass,
                    self.entry,
                    self.stored_state,
                    archived_summary,
                    save_export=None,
                    now=now,
                    advisor_counters_override=prev_counters,
                    advisor_phase_override=prev_phase,
                )
            self.emit_lifecycle_activity(
                kind="run_started",
                reason_key="run_started",
                to_state=initial_phase.value,
            )
            await self.store.async_save(self.stored_state)
        await self.async_refresh()
        async_notify_frontend_update(self.hass, entry_id=self.entry.entry_id, topic="config")
        await async_sync_sidebar_dashboard(self.hass)

    async def async_set_phase_day(self, phase_day: int) -> None:
        """Adjust the current phase day (1..365) for mid-grow onboarding or corrections."""
        async with self._tick_lock:
            apply_set_phase_day(self.stored_state, now=dt_util.utcnow(), phase_day=phase_day)
            await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_reset_carbon_filter_wear(self) -> float:
        """Reset weighted activated-carbon filter wear hours to 0 after filter replacement."""
        async with self._tick_lock:
            previous_hours = round(max(0.0, self.stored_state.counters.carbon_filter_wear_hours), 1)
            self.stored_state.counters = replace(
                self.stored_state.counters,
                carbon_filter_wear_hours=0.0,
            )
            hours_label = (
                f"{round(previous_hours):d}" if previous_hours >= 10.0 else f"{previous_hours:.1f}"
            )
            self.emit_lifecycle_activity(
                kind="carbon_filter_replaced",
                reason_key="carbon_filter_replaced",
                detail=hours_label,
            )
            await self.store.async_save(self.stored_state)
        await self.async_refresh()
        return previous_hours

    async def async_sync_reconfigured_state(
        self,
        *,
        new_mode: OperatingMode,
        new_phase: GrowthPhase,
        phase_day: int,
        baseline: tuple[str, str, int] | None,
        cancel_lights_on_shift: bool = False,
    ) -> bool:
        """Apply reconfigured mode/phase/phase_day under ``_tick_lock`` and persist."""
        now = dt_util.utcnow()
        async with self._tick_lock:
            changed = apply_reconfigured_state(
                self.stored_state,
                now=now,
                new_mode=new_mode,
                new_phase=new_phase,
                phase_day=phase_day,
                baseline=baseline,
                cancel_lights_on_shift=cancel_lights_on_shift,
            )
            if changed:
                await self.store.async_save(self.stored_state)
            return changed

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
        async with self._tick_lock:
            # Capture pre-reset counters/phase before apply_finish_run switches to post-harvest.
            prev_counters = self.stored_state.counters
            prev_phase = self.stored_state.active_phase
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
                    advisor_counters_override=prev_counters,
                    advisor_phase_override=prev_phase,
                )
            self.emit_lifecycle_activity(
                kind="run_finished",
                reason_key="run_finished",
                to_state=next_phase.value,
            )
            await self.store.async_save(self.stored_state)
        self.async_notify_journal_updated()
        await self.async_refresh()
        async_notify_frontend_update(self.hass, entry_id=self.entry.entry_id, topic="config")
        await async_sync_sidebar_dashboard(self.hass)
        return runs_of(self.stored_state).latest_archived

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
        expected_harvest_day: Any = UNSET,
        harvest_slot_preference: Any = UNSET,
        harvest_ready_marked: Any = UNSET,
    ) -> tuple[str, RunMetadata, float | None]:
        """Update cultivar, genetics, harvest target, or dry yield metadata on a run."""
        harvest_control_changed = (
            harvest_slot_preference is not UNSET or harvest_ready_marked is not UNSET
        )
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
                        expected_harvest_day=expected_harvest_day,
                        harvest_slot_preference=harvest_slot_preference,
                        harvest_ready_marked=harvest_ready_marked,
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

        # Genetics changes alter photoperiod rules and harvest-ready edits may latch the slot.
        if is_active and (new_entry_genetics is not None or harvest_control_changed):
            await self.async_refresh()
        else:
            self.async_update_listeners()
        self.async_notify_journal_updated()

        matched_archived = self.find_archived_run(target_run_id)
        if is_active and matched_archived is None:
            total_kwh = self.stored_state.counters.energy.energy_kwh_current_run
        else:
            total_kwh = matched_archived.total_energy_kwh if matched_archived is not None else 0.0
        from ..persistence import compute_yield_grams_per_kwh

        g_per_kwh = compute_yield_grams_per_kwh(updated_meta.dry_yield_grams, total_kwh)
        return target_run_id, updated_meta, g_per_kwh

    def find_archived_run(self, run_id: str) -> LastRunSummary | None:
        """Look up an archived run by ID (case-insensitive)."""
        return runs_of(self.stored_state).find_archived(run_id)

    async def async_capture_snapshot(
        self,
        *,
        allow_dark: bool = False,
        slot_key: str = "manual",
        camera_entity_id: str | None = None,
    ) -> RunSnapshotRecord | None:
        """Capture an on-demand JPEG snapshot from a linked tent camera (defaults to primary)."""
        return await _async_capture_snapshot_impl(
            self,
            allow_dark=allow_dark,
            slot_key=slot_key,
            camera_entity_id=camera_entity_id,
        )

    async def async_update_snapshot(
        self,
        *,
        file_path: str,
        run_id: str | None = None,
        note: Any = UNSET,
        starred: Any = UNSET,
        exclude_from_timelapse: Any = UNSET,
    ) -> dict[str, Any]:
        """Update caption, star flag, or timelapse exclusion for a persisted snapshot."""
        return await _async_update_snapshot_impl(
            self,
            file_path=file_path,
            run_id=run_id,
            note=note,
            starred=starred,
            exclude_from_timelapse=exclude_from_timelapse,
        )

    async def async_add_journal_entry(
        self,
        *,
        text: str,
        category: str = JOURNAL_CATEGORY_NOTE,
        body: str | None = None,
        ai_metadata: AiJournalMetadata | Mapping[str, Any] | None = None,
        trichome_clear_pct: int | None = None,
        trichome_cloudy_pct: int | None = None,
        trichome_amber_pct: int | None = None,
        attach_snapshot: bool = False,
        use_latest_snapshot: bool = False,
        snapshot_paths: Sequence[str] | None = None,
        uploaded_photos: Sequence[bytes] | None = None,
        camera_entity_id: str | None = None,
        timestamp: datetime | str | None = None,
        run_id: str | None = None,
        curing_container_ids: Sequence[str] | None = None,
    ) -> tuple[RunJournalEntry, str | None, str]:
        """Record a dated grow-journal note with climate context (live or Recorder backfill)."""
        return await _async_add_journal_entry_impl(
            self,
            text=text,
            category=category,
            body=body,
            ai_metadata=ai_metadata,
            trichome_clear_pct=trichome_clear_pct,
            trichome_cloudy_pct=trichome_cloudy_pct,
            trichome_amber_pct=trichome_amber_pct,
            attach_snapshot=attach_snapshot,
            use_latest_snapshot=use_latest_snapshot,
            snapshot_paths=snapshot_paths,
            uploaded_photos=uploaded_photos,
            camera_entity_id=camera_entity_id,
            timestamp=timestamp,
            run_id=run_id,
            curing_container_ids=curing_container_ids,
        )

    async def async_update_journal_entry(
        self,
        *,
        entry_id: str,
        text: Any = UNSET,
        body: Any = UNSET,
        category: Any = UNSET,
        trichome_clear_pct: Any = UNSET,
        trichome_cloudy_pct: Any = UNSET,
        trichome_amber_pct: Any = UNSET,
        timestamp: Any = UNSET,
        snapshot_paths: Any = UNSET,
        run_id: str | None = None,
    ) -> tuple[RunJournalEntry, str]:
        """Edit an existing grow journal entry on an active or archived run."""
        return await _async_update_journal_entry_impl(
            self,
            entry_id=entry_id,
            text=text,
            body=body,
            category=category,
            trichome_clear_pct=trichome_clear_pct,
            trichome_cloudy_pct=trichome_cloudy_pct,
            trichome_amber_pct=trichome_amber_pct,
            timestamp=timestamp,
            snapshot_paths=snapshot_paths,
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
        self._pending_snapshot_request = request

    def _start_scheduled_snapshot_task(self, request: ScheduledSnapshotRequest) -> None:
        """Launch at most one concurrent post-tick scheduled snapshot task per growbox."""
        if self._unloading or (
            self._scheduled_snapshot_task is not None and not self._scheduled_snapshot_task.done()
        ):
            return

        async def _runner() -> None:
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

        self._scheduled_snapshot_task = self.hass.async_create_task(
            _runner(),
            name=f"{DOMAIN}_scheduled_snapshot_{self.entry.entry_id}",
        )

    async def _async_update_data(self) -> GrowboxCoordinatorData:
        """Gather live HA states, execute pure ``evaluate_tick``, and apply commands."""
        if self._unloading:
            if self.data is not None:
                return self.data
            raise UpdateFailed("Coordinator is unloading")
        async with self._tick_lock:
            if self._unloading:
                if self.data is not None:
                    return self.data
                raise UpdateFailed("Coordinator is unloading")
            self._pending_snapshot_request = None
            data = await self._async_execute_tick()
            pending_snap = self._pending_snapshot_request
            self._pending_snapshot_request = None
        # Start slow camera HTTP I/O only after _tick_lock is released so emergency interrupts,
        # command dispatch, and pulse-end cutoffs are never blocked by camera timeouts.
        if pending_snap is not None and not self._unloading:
            self._start_scheduled_snapshot_task(pending_snap)
        return data

    async def _async_execute_tick(self) -> GrowboxCoordinatorData:
        """Run one serialized coordinator tick under ``self._tick_lock``."""
        return await async_execute_tick(self)

    def growbox_display_name(self) -> str:
        """Return user-facing display name for this growbox."""
        return entry_display_name(self.entry)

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
        _emit_lifecycle_activity_impl(
            self,
            kind=kind,
            reason_key=reason_key,
            from_state=from_state,
            to_state=to_state,
            detail=detail,
        )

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
        min_fire = dt_util.utcnow() + timedelta(milliseconds=500)
        self._unsub_pulse_timer = async_track_point_in_utc_time(
            self.hass,
            _on_timer,
            max(next_utc, min_fire),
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

    def build_effective_targets(self) -> EffectivePhaseTargets:
        """Resolve active ``EffectivePhaseTargets`` for this growbox entry."""
        return _build_effective_targets_impl(
            self.entry,
            self.stored_state,
            self.custom_recipe_subentries,
        )


def custom_recipe_label(subentry: ConfigSubentry) -> str:
    """Return display name of a custom phase recipe."""
    return str(subentry.data.get(CONF_RECIPE_NAME, subentry.title))
