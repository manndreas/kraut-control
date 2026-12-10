"""DataUpdateCoordinator and Domain Lung-Room Arbiter for KrautControl."""

from __future__ import annotations

import logging
import math
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime, time, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import (
    CONF_NAME,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    UnitOfTemperature,
)
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, State, callback
from homeassistant.helpers.event import (
    EventStateChangedData,
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_conversion import TemperatureConverter

from .adapters import (
    HardwareAdapter,
    ManualOverrideTracker,
    RoomVentilationAdapter,
    StartupGraceTracker,
    create_entity_adapter,
)
from .const import (
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_INTERVAL_HOURS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_POWER_SENSOR,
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
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_LIGHT_INTENSITY_PCT,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    DEFAULT_MAX_CIRCULATION_PCT,
    DEFAULT_MAX_EXHAUST_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_MIN_CIRCULATION_PCT,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_MIN_ODOR_EXHAUST_PCT,
    DEFAULT_NAME,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_TICK_INTERVAL_SECONDS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    DOMAIN,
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
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from .engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    FusedChannelResult,
    FusionStrategy,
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
    LungRoomDemand,
    OperatingMode,
    PersistentCounters,
    PhaseProfile,
    PhotoperiodWindow,
    PriorityTier,
    RangeBand,
    SensorPlacement,
    SensorSample,
    SharedLungRoomTargets,
    StandbyReleasePolicy,
    SubstrateType,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_irrigation_zone,
    evaluate_photoperiod_window,
    evaluate_tick,
    fuse_zone_environment,
    get_phase_profile,
    resolve_effective_targets,
)
from .export import async_build_growbox_export, async_save_export_file
from .identifiers import config_entry_unique_id
from .repairs import collect_referenced_sensor_entities, sync_coordinator_repairs
from .store import KrautControlStore, LastRunSummary, PhaseRecord, StoredGrowboxState

_LOGGER = logging.getLogger(__name__)
_CUSTOM_PHASE_PREFIX = "recipe:"
_FLOWER_PHASES = frozenset(
    {
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
    }
)
_POST_HARVEST_PHASES = frozenset(
    {
        GrowthPhase.DRYING,
        GrowthPhase.CURING,
    }
)


@dataclass(slots=True)
class _SharedRoomRuntime:
    """Shared adapters and active per-growbox demands for one Lung Room."""

    room_key: str
    targets: SharedLungRoomTargets
    override_tracker: ManualOverrideTracker
    adapters: dict[str, HardwareAdapter]
    ventilation_adapter: RoomVentilationAdapter | None
    standby_policy: StandbyReleasePolicy
    standby_preset: str
    standby_fan_pct: float | None
    demands: dict[str, LungRoomDemand]
    registered_entries: set[str] = field(default_factory=set)
    was_standby: bool = True
    last_result: LungRoomArbitrationResult | None = None


class LungRoomDomainCoordinator:
    """Domain-singleton coordinating shared Lung-Room hardware across ``1..N`` growboxes."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._hass = hass
        self._rooms: dict[str, _SharedRoomRuntime] = {}

    @property
    def shared_room_count(self) -> int:
        """Return the number of active Lung-Room arbitration groups."""
        return len(self._rooms)

    @classmethod
    def async_get(cls, hass: HomeAssistant) -> LungRoomDomainCoordinator:
        """Return or initialize the domain-level Lung-Room coordinator."""
        existing = hass.data.get(DOMAIN)
        if isinstance(existing, cls):
            return existing
        instance = cls(hass)
        hass.data[DOMAIN] = instance
        return instance

    def register_growbox_room(
        self,
        entry_id: str,
        subentry: ConfigSubentry,
        override_tracker: ManualOverrideTracker,
    ) -> str:
        """Register or refresh a shared Lung Room runtime from ``subentry``."""
        room_key = config_entry_unique_id(str(subentry.data.get("room_name", subentry.title)))
        existing = self._rooms.get(room_key)
        if existing is not None:
            room_tracker = existing.override_tracker
        else:
            room_grace = StartupGraceTracker(self._hass)
            room_grace.async_start()
            room_tracker = ManualOverrideTracker(
                self._hass,
                hold_minutes=override_tracker.hold_minutes,
                settle_seconds=override_tracker.settle_seconds,
                startup_grace=room_grace,
            )
        room_tracker.async_stop()
        room_tracker.reset_registrations()
        room_tracker.set_hold_minutes(override_tracker.hold_minutes)

        data = subentry.data
        vent_id = _opt_str(data.get(CONF_ROOM_VENTILATION_ENTITY))
        extract_id = _opt_str(data.get(CONF_ROOM_EXTRACT_FAN))
        dehum_id = _opt_str(data.get(CONF_ROOM_DEHUMIDIFIER))
        hum_id = _opt_str(data.get(CONF_ROOM_HUMIDIFIER))
        raw_clim_id = _opt_str(data.get(CONF_ROOM_CLIMATE))
        # Only multi-mode climate.* entities can safely handle both cooling and heating
        clim_id = raw_clim_id if (raw_clim_id and raw_clim_id.startswith("climate.")) else None
        if raw_clim_id is not None and clim_id is None:
            _LOGGER.warning(
                "Ignoring non-climate room_climate entity '%s' in lung room '%s' to prevent "
                "turning a single-mode switch on for opposite thermal demands",
                raw_clim_id,
                room_key,
            )
        covers = tuple(c for c in data.get(CONF_SHADING_COVERS, ()) if isinstance(c, str) and c)

        existing_adapters = existing.adapters if existing is not None else {}
        adapters: dict[str, HardwareAdapter] = {}
        vent_adapter: RoomVentilationAdapter | None = None
        if vent_id is not None:
            prev_vent = existing.ventilation_adapter if existing is not None else None
            if (
                prev_vent is not None
                and prev_vent.primary_entity_id == vent_id
                and prev_vent.extract_entity_id == extract_id
            ):
                vent_adapter = prev_vent
                room_tracker.register_actuator(
                    vent_adapter.actuator_id,
                    vent_adapter.watched_entity_ids,
                    convergence_check=vent_adapter.is_converged_with_last_command,
                )
            else:
                vent_adapter = RoomVentilationAdapter(
                    self._hass,
                    actuator_id=vent_id,
                    role=ActuatorRole.ROOM_VENTILATION,
                    primary_entity_id=vent_id,
                    extract_fan_entity_id=extract_id,
                    override_tracker=room_tracker,
                )
                if prev_vent is not None and prev_vent._transient_snapshot is not None:
                    vent_adapter._transient_snapshot = prev_vent._transient_snapshot
            adapters[vent_id] = vent_adapter

        for entity_id, role in (
            (dehum_id, ActuatorRole.DEHUMIDIFIER),
            (hum_id, ActuatorRole.HUMIDIFIER),
            (clim_id, ActuatorRole.COOLER),
        ):
            if entity_id is not None and entity_id not in adapters:
                reused = existing_adapters.get(entity_id)
                if reused is not None and reused.role is role:
                    room_tracker.register_actuator(
                        reused.actuator_id,
                        reused.watched_entity_ids,
                        convergence_check=reused.is_converged_with_last_command,
                    )
                    adapters[entity_id] = reused
                else:
                    adapters[entity_id] = create_entity_adapter(
                        self._hass,
                        entity_id=entity_id,
                        role=role,
                        override_tracker=room_tracker,
                    )
        for cov_id in covers:
            if cov_id not in adapters:
                reused_cov = existing_adapters.get(cov_id)
                if reused_cov is not None and reused_cov.role is ActuatorRole.SHADING_COVER:
                    room_tracker.register_actuator(
                        reused_cov.actuator_id,
                        reused_cov.watched_entity_ids,
                        convergence_check=reused_cov.is_converged_with_last_command,
                    )
                    adapters[cov_id] = reused_cov
                else:
                    adapters[cov_id] = create_entity_adapter(
                        self._hass,
                        entity_id=cov_id,
                        role=ActuatorRole.SHADING_COVER,
                        override_tracker=room_tracker,
                    )

        room_tracker.async_start()

        policy_raw = str(
            data.get(CONF_STANDBY_RELEASE_POLICY, StandbyReleasePolicy.RELEASE_ONLY.value)
        )
        try:
            policy = StandbyReleasePolicy(policy_raw)
        except ValueError:
            policy = StandbyReleasePolicy.RELEASE_ONLY

        targets = SharedLungRoomTargets(
            ventilation_id=vent_id,
            dehumidifier_id=dehum_id,
            humidifier_id=hum_id,
            cooler_id=clim_id,
            heater_id=clim_id,
            shading_cover_ids=covers,
        )
        raw_fan_pct = data.get(CONF_STANDBY_BASELINE_FAN_PCT)
        standby_fan_pct = (
            float(raw_fan_pct)
            if isinstance(raw_fan_pct, (int, float))
            and not isinstance(raw_fan_pct, bool)
            and math.isfinite(raw_fan_pct)
            else None
        )
        raw_preset = data.get(CONF_STANDBY_BASELINE_PRESET)
        standby_preset = (
            str(raw_preset).strip()
            if isinstance(raw_preset, str) and raw_preset.strip()
            else ("" if standby_fan_pct is not None else DEFAULT_STANDBY_BASELINE_PRESET)
        )
        registered = set(existing.registered_entries) if existing is not None else set()
        registered.add(entry_id)
        self._rooms[room_key] = _SharedRoomRuntime(
            room_key=room_key,
            targets=targets,
            override_tracker=room_tracker,
            adapters=adapters,
            ventilation_adapter=vent_adapter,
            standby_policy=policy,
            standby_preset=standby_preset,
            standby_fan_pct=standby_fan_pct,
            demands=existing.demands if existing is not None else {},
            registered_entries=registered,
            was_standby=existing.was_standby if existing is not None else True,
            last_result=existing.last_result if existing is not None else None,
        )
        return room_key

    def clear_room_holds(self, room_key: str | None) -> None:
        """Clear manual override holds on shared Lung-Room actuators."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            room.override_tracker.clear_hold()

    def active_room_holds(
        self,
        room_key: str | None,
        *,
        now_utc: datetime,
    ) -> dict[str, datetime]:
        """Return active manual override holds on shared Lung-Room actuators."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.override_tracker.active_holds(now_utc=now_utc)
        return {}

    def unavailable_room_entities(self, room_key: str | None) -> tuple[str, ...]:
        """Return watched entity IDs on shared Lung-Room actuators that are unavailable."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return ()
        offline: list[str] = []
        for adapter in room.adapters.values():
            for eid in adapter.watched_entity_ids:
                st = self._hass.states.get(eid)
                if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                    offline.append(eid)
        return tuple(offline)

    async def async_update_demand(
        self,
        room_key: str,
        entry_id: str,
        demand: LungRoomDemand | None,
        *,
        now_utc: datetime,
    ) -> LungRoomArbitrationResult | None:
        """Record ``entry_id``'s latest Lung-Room demand and apply arbitrated commands."""
        room = self._rooms.get(room_key)
        if room is None:
            return None

        if demand is None:
            room.demands.pop(entry_id, None)
        else:
            room.demands[entry_id] = demand

        result = arbitrate_lung_room(tuple(room.demands.values()), room.targets)
        room.last_result = result

        if result.all_standby:
            if not room.was_standby:
                room.was_standby = True
                if room.ventilation_adapter is not None:
                    await room.ventilation_adapter.async_apply_standby(
                        room.standby_policy,
                        baseline_preset=room.standby_preset,
                        baseline_fan_pct=room.standby_fan_pct,
                    )
            return result

        room.was_standby = False
        if room.ventilation_adapter is not None and room.targets.ventilation_id is not None:
            vent_id = room.targets.ventilation_id
            vent_cmd = next((c for c in result.commands if c.actuator_id == vent_id), None)
            vent_held = room.override_tracker.is_on_hold(vent_id, now_utc=now_utc)
            if vent_cmd is not None:
                is_vent_emergency = vent_cmd.priority.outranks_or_equals(
                    PriorityTier.P1_CROP_AND_MOLD_GUARD
                )
                if not room.ventilation_adapter.has_transient_snapshot and (
                    is_vent_emergency or not vent_held
                ):
                    room.ventilation_adapter.capture_transient_snapshot()
            elif room.ventilation_adapter.has_transient_snapshot:
                if vent_held:
                    room.ventilation_adapter.clear_transient_snapshot()
                else:
                    await room.ventilation_adapter.async_restore_transient_snapshot()

        for cmd in result.commands:
            adapter = room.adapters.get(cmd.actuator_id)
            if adapter is not None:
                await adapter.async_apply(cmd, now_utc=now_utc)
        return result

    async def async_unregister_growbox(
        self,
        room_key: str | None,
        entry_id: str,
        *,
        now_utc: datetime,
    ) -> None:
        """Remove ``entry_id`` from a shared Lung Room and release hardware if last user."""
        if room_key is None or room_key not in self._rooms:
            return
        room = self._rooms[room_key]
        room.registered_entries.discard(entry_id)
        await self.async_update_demand(room_key, entry_id, None, now_utc=now_utc)
        if not room.demands and not room.registered_entries:
            room.override_tracker.async_stop()
            if room.override_tracker.startup_grace is not None:
                room.override_tracker.startup_grace.async_stop()
            self._rooms.pop(room_key, None)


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
    device_fault_reasons: tuple[str, ...] = ()
    device_fault_entities: tuple[str, ...] = ()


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
        self._suppress_reload_count = 0

        lung_sub = self.lung_room_subentry
        if lung_sub is not None:
            self._room_key = self._domain_arbiter.register_growbox_room(
                entry.entry_id,
                lung_sub,
                override_tracker,
            )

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
        self.hass.async_create_task(self.async_request_refresh())

    async def async_set_operating_mode(self, mode: OperatingMode) -> None:
        """Switch between ``Autopilot``, ``Advisor``, and ``Standby`` immediately."""
        self.stored_state.operating_mode = mode
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_select_phase_option(self, option: str) -> None:
        """Activate a built-in ``GrowthPhase`` or custom recipe and reset temporary offsets."""
        now = dt_util.utcnow()
        was_flowering = self.stored_state.active_phase in _FLOWER_PHASES
        recipe_name: str | None = None
        if option.startswith(_CUSTOM_PHASE_PREFIX):
            sub_id = option.removeprefix(_CUSTOM_PHASE_PREFIX)
            sub = self.custom_recipe_subentries.get(sub_id)
            if sub is None:
                msg = f"Unknown custom phase recipe '{option}'"
                raise ValueError(msg)
            self.stored_state.custom_recipe_subentry_id = sub_id
            recipe_name = str(sub.data.get(CONF_RECIPE_NAME, sub.title))
            base_raw = str(sub.data.get(CONF_BASE_PHASE, GrowthPhase.EARLY_FLOWER.value))
            next_phase = GrowthPhase(base_raw)
        else:
            self.stored_state.custom_recipe_subentry_id = None
            next_phase = GrowthPhase(option)

        now_flowering = next_phase in _FLOWER_PHASES
        if was_flowering and not now_flowering:
            anchor = (
                self.stored_state.flower_started_at or self.stored_state.counters.phase_started_at
            )
            if anchor is not None:
                elapsed_days = max(1, int((now - anchor).total_seconds() // 86400) + 1)
                self.stored_state.completed_flower_days += elapsed_days
            self.stored_state.flower_started_at = None
        elif now_flowering and self.stored_state.flower_started_at is None:
            self.stored_state.flower_started_at = now

        prev = self.stored_state.counters
        closed_history = _close_open_phase_record(
            self.stored_state.current_run_phase_history,
            now=now,
            fallback_phase=self.stored_state.active_phase.value,
            fallback_started_at=prev.phase_started_at,
        )
        closed_history.append(
            PhaseRecord(
                phase=next_phase.value,
                started_at=now,
                custom_recipe_name=recipe_name,
            )
        )
        self.stored_state.current_run_phase_history = closed_history

        self.stored_state.active_phase = next_phase
        self.stored_state.climate_temp_offset_c = 0.0
        self.stored_state.counters = PersistentCounters(
            run_started_at=prev.run_started_at or now,
            phase_started_at=now,
            accumulated_dli_mol_m2_d=prev.accumulated_dli_mol_m2_d,
            daily_irrigation_seconds=prev.daily_irrigation_seconds,
            carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
            energy_kwh_current_run=prev.energy_kwh_current_run,
            pi_integral_error=0.0,
            drying_equilibrium_hours=0.0,
            last_door_open_utc=prev.last_door_open_utc,
            last_tick_utc=prev.last_tick_utc,
            stability_score_ema=prev.stability_score_ema,
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_start_maintenance_pause(
        self,
        *,
        minutes: float = DEFAULT_MAINTENANCE_PAUSE_MINUTES,
    ) -> None:
        """Engage a timed tending pause and gentle inspection dim."""
        self.stored_state.maintenance_pause_until = dt_util.utcnow() + timedelta(
            minutes=max(1.0, minutes)
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_resume_autopilot(self) -> None:
        """Clear Maintenance Pause, Inspection Light, and all Manual Override holds."""
        self.stored_state.maintenance_pause_until = None
        self.stored_state.inspection_light_until = None
        self.override_tracker.clear_hold()
        self._domain_arbiter.clear_room_holds(self._room_key)
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_trigger_inspection_light(self, *, minutes: float = 10.0) -> None:
        """Temporarily turn on gentle inspection lighting (e.g. for checking drying buds)."""
        self.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(
            minutes=max(1.0, minutes)
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_set_climate_temp_offset(self, offset_c: float) -> None:
        """Apply a temporary temperature offset from ``ClimateEntity`` (ADR-4)."""
        self.stored_state.climate_temp_offset_c = round(min(5.0, max(-5.0, offset_c)), 2)
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    def consume_reload_suppression(self) -> bool:
        """Return True once per in-place CONFIG entity option update."""
        if self._suppress_reload_count > 0:
            self._suppress_reload_count -= 1
            return True
        return False

    async def async_update_option_value(self, key: str, value: Any) -> None:
        """Persist a ``CONFIG`` number/switch adjustment into ``entry.options`` without reload."""
        self._suppress_reload_count += 1
        new_opts = {**self.entry.options, key: value}
        changed = self.hass.config_entries.async_update_entry(self.entry, options=new_opts)
        if not changed:
            self._suppress_reload_count = max(0, self._suppress_reload_count - 1)
        await self.async_refresh()

    async def async_water_zone_now(self, subentry_id: str) -> None:
        """Trigger a single watchdog-bounded manual watering pulse on ``subentry_id``."""
        sub = self.entry.subentries.get(subentry_id)
        if sub is not None and (act_id := _opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))):
            self.override_tracker.clear_hold(act_id)
        prev = self.stored_state.irrigation_zones.get(
            subentry_id,
            IrrigationZonePersistentState(),
        )
        self.stored_state.irrigation_zones[subentry_id] = IrrigationZonePersistentState(
            daily_runtime_seconds=prev.daily_runtime_seconds,
            pulse_started_at=prev.pulse_started_at,
            pulse_target_seconds=prev.pulse_target_seconds,
            pulse_is_manual=prev.pulse_is_manual,
            soak_until=prev.soak_until,
            last_completed_watering_at=prev.last_completed_watering_at,
            cycle_baseline_vwc_pct=prev.cycle_baseline_vwc_pct,
            pulses_in_current_cycle=prev.pulses_in_current_cycle,
            locked_status=prev.locked_status,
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

    def _archive_active_cultivation_run(
        self,
        *,
        now: datetime,
        notes: str | None = None,
    ) -> LastRunSummary:
        prev = self.stored_state.counters
        closed_phases = _close_open_phase_record(
            self.stored_state.current_run_phase_history,
            now=now,
            fallback_phase=self.stored_state.active_phase.value,
            fallback_started_at=prev.phase_started_at,
        )
        price = max(
            0.0,
            float(
                self.entry.options.get(
                    CONF_ELECTRICITY_PRICE_PER_KWH,
                    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
                )
            ),
        )
        summary = _build_run_summary(
            now=now,
            counters=prev,
            active_phase=self.stored_state.active_phase,
            flower_started_at=self.stored_state.flower_started_at,
            completed_flower_days=self.stored_state.completed_flower_days,
            run_id=self.stored_state.current_run_id,
            run_number=max(1, self.stored_state.run_counter),
            run_name=self.stored_state.current_run_name,
            genetics_type=str(self.entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
            electricity_price_per_kwh=price,
            currency=self.hass.config.currency,
            phase_history=tuple(closed_phases),
            notes=_clean_optional_text(notes),
        )
        self.stored_state.append_archived_run(summary)
        return summary

    def _enrich_latest_run_with_drying(
        self,
        *,
        now: datetime,
        notes: str | None = None,
    ) -> LastRunSummary | None:
        latest = self.stored_state.last_run_summary or (
            self.stored_state.run_history[-1] if self.stored_state.run_history else None
        )
        if latest is None:
            return None
        counters = self.stored_state.counters
        anchor = counters.phase_started_at or counters.run_started_at or now
        drying_days = max(1, int((now - anchor).total_seconds() // 86400) + 1)
        drying_kwh = round(counters.energy_kwh_current_run, 4)
        merged_notes = _merge_notes(latest.notes, _clean_optional_text(notes))
        updated = replace(
            latest,
            drying_days=drying_days,
            drying_energy_kwh=drying_kwh,
            drying_finished_at=now,
            notes=merged_notes,
        )
        self.stored_state.update_latest_archived_run(updated)
        return updated

    async def _async_maybe_auto_export(
        self,
        summary: LastRunSummary,
        *,
        save_export: bool | None,
        now: datetime,
    ) -> str | None:
        should_export = (
            save_export
            if save_export is not None
            else bool(
                self.entry.options.get(
                    CONF_AUTO_EXPORT_ON_FINISH,
                    DEFAULT_AUTO_EXPORT_ON_FINISH,
                )
            )
        )
        if not should_export:
            return None
        export_format = str(
            self.entry.options.get(
                CONF_AUTO_EXPORT_FORMAT,
                DEFAULT_AUTO_EXPORT_FORMAT,
            )
        )
        try:
            payload = await async_build_growbox_export(
                self.hass,
                self.entry,
                self.stored_state,
                run_selection=summary.run_id,
                include_statistics=True,
                now_utc=now,
            )
            saved_path = await async_save_export_file(
                self.hass,
                growbox_name=str(self.entry.data.get(CONF_NAME, self.entry.title or DEFAULT_NAME)),
                run_label=summary.run_name or summary.run_id,
                export_format=export_format,
                payload=payload,
                now_utc=now,
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Automatic grow run export failed for %s: %s", summary.run_id, err)
            return None

        self.stored_state.update_latest_archived_run(replace(summary, export_path=saved_path))
        return saved_path

    async def async_start_new_run(
        self,
        *,
        initial_phase: GrowthPhase = GrowthPhase.SEEDLING,
        run_name: str | None = None,
        phase_day: int = 1,
        operating_mode: OperatingMode | None = None,
    ) -> None:
        """Archive any active run (without clobbering post-harvest archives) and start a fresh run."""
        now = dt_util.utcnow()
        prev = self.stored_state.counters
        was_post_harvest = self.stored_state.active_phase in _POST_HARVEST_PHASES
        archived_summary: LastRunSummary | None = None
        should_increment_counter = False

        if self.stored_state.active_phase is GrowthPhase.DRYING and (
            self.stored_state.last_run_summary is not None or self.stored_state.run_history
        ):
            self._enrich_latest_run_with_drying(now=now)
            should_increment_counter = True
        elif self.stored_state.active_phase is GrowthPhase.CURING and (
            self.stored_state.last_run_summary is not None or self.stored_state.run_history
        ):
            should_increment_counter = True
        elif (
            not was_post_harvest
            and prev.run_started_at is not None
            and (prev.energy_kwh_current_run > 0.0 or prev.last_tick_utc is not None)
        ):
            archived_summary = self._archive_active_cultivation_run(now=now)
            should_increment_counter = True

        if should_increment_counter:
            highest_archived = max((r.run_number for r in self.stored_state.run_history), default=0)
            self.stored_state.run_counter = max(
                self.stored_state.run_counter + 1,
                highest_archived + 1,
            )

        clamped_day = max(1, min(365, int(phase_day)))
        start_ts = now - timedelta(days=clamped_day - 1)
        self.stored_state.active_phase = initial_phase
        self.stored_state.custom_recipe_subentry_id = None
        self.stored_state.current_run_name = _clean_optional_text(run_name)
        self.stored_state.climate_temp_offset_c = 0.0
        self.stored_state.maintenance_pause_until = None
        self.stored_state.inspection_light_until = None
        self.stored_state.flower_started_at = start_ts if initial_phase in _FLOWER_PHASES else None
        self.stored_state.completed_flower_days = 0
        self.stored_state.current_run_phase_history = [
            PhaseRecord(phase=initial_phase.value, started_at=start_ts)
        ]

        if operating_mode is not None:
            self.stored_state.operating_mode = operating_mode
        elif self.stored_state.operating_mode is OperatingMode.STANDBY:
            self.stored_state.operating_mode = OperatingMode.AUTOPILOT

        self.stored_state.counters = PersistentCounters(
            run_started_at=start_ts,
            phase_started_at=start_ts,
            accumulated_dli_mol_m2_d=0.0,
            daily_irrigation_seconds=prev.daily_irrigation_seconds,
            carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
            energy_kwh_current_run=0.0,
            pi_integral_error=0.0,
            drying_equilibrium_hours=0.0,
            last_door_open_utc=None,
            last_tick_utc=now,
            stability_score_ema=100.0,
        )
        if archived_summary is not None:
            await self._async_maybe_auto_export(archived_summary, save_export=None, now=now)
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_set_phase_day(self, phase_day: int) -> None:
        """Adjust the current phase day (1..365) for mid-grow onboarding or corrections."""
        clamped_day = max(1, min(365, int(phase_day)))
        now = dt_util.utcnow()
        new_phase_start = now - timedelta(days=clamped_day - 1)
        prev = self.stored_state.counters
        run_start = (
            min(prev.run_started_at, new_phase_start)
            if prev.run_started_at is not None
            else new_phase_start
        )
        if self.stored_state.active_phase in _FLOWER_PHASES:
            if (
                self.stored_state.flower_started_at is None
                or prev.phase_started_at is None
                or self.stored_state.flower_started_at == prev.phase_started_at
            ):
                self.stored_state.flower_started_at = new_phase_start
            else:
                delta = new_phase_start - prev.phase_started_at
                self.stored_state.flower_started_at = min(
                    new_phase_start,
                    self.stored_state.flower_started_at + delta,
                )
        if self.stored_state.current_run_phase_history:
            last_rec = self.stored_state.current_run_phase_history[-1]
            if last_rec.ended_at is None and last_rec.phase == self.stored_state.active_phase.value:
                self.stored_state.current_run_phase_history[-1] = replace(
                    last_rec,
                    started_at=new_phase_start,
                )
        else:
            self.stored_state.current_run_phase_history = [
                PhaseRecord(phase=self.stored_state.active_phase.value, started_at=new_phase_start)
            ]
        self.stored_state.counters = PersistentCounters(
            run_started_at=run_start,
            phase_started_at=new_phase_start,
            accumulated_dli_mol_m2_d=prev.accumulated_dli_mol_m2_d,
            daily_irrigation_seconds=prev.daily_irrigation_seconds,
            carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
            energy_kwh_current_run=prev.energy_kwh_current_run,
            pi_integral_error=prev.pi_integral_error,
            drying_equilibrium_hours=prev.drying_equilibrium_hours,
            last_door_open_utc=prev.last_door_open_utc,
            last_tick_utc=prev.last_tick_utc,
            stability_score_ema=prev.stability_score_ema,
            ppfd_target_dim_pct=prev.ppfd_target_dim_pct,
        )
        await self.store.async_save(self.stored_state)
        await self.async_refresh()

    async def async_finish_run(
        self,
        *,
        next_phase: GrowthPhase = GrowthPhase.DRYING,
        notes: str | None = None,
        save_export: bool | None = None,
    ) -> LastRunSummary | None:
        """Finish the active cultivation run, archive telemetry, and enter Drying or Curing."""
        now = dt_util.utcnow()
        prev = self.stored_state.counters
        summary: LastRunSummary | None = None

        if self.stored_state.active_phase is GrowthPhase.DRYING and (
            self.stored_state.last_run_summary is not None or self.stored_state.run_history
        ):
            summary = self._enrich_latest_run_with_drying(now=now, notes=notes)
        elif self.stored_state.active_phase is GrowthPhase.CURING and (
            self.stored_state.last_run_summary is not None or self.stored_state.run_history
        ):
            latest = self.stored_state.last_run_summary or self.stored_state.run_history[-1]
            cleaned = _clean_optional_text(notes)
            if cleaned is not None:
                latest = replace(latest, notes=_merge_notes(latest.notes, cleaned))
                self.stored_state.update_latest_archived_run(latest)
            summary = latest
        else:
            summary = self._archive_active_cultivation_run(now=now, notes=notes)

        self.stored_state.active_phase = next_phase
        self.stored_state.custom_recipe_subentry_id = None
        self.stored_state.climate_temp_offset_c = 0.0
        self.stored_state.flower_started_at = None
        self.stored_state.completed_flower_days = 0
        self.stored_state.current_run_phase_history = [
            PhaseRecord(phase=next_phase.value, started_at=now)
        ]
        if next_phase is GrowthPhase.CURING:
            self.stored_state.operating_mode = OperatingMode.STANDBY
        self.stored_state.counters = PersistentCounters(
            run_started_at=now,
            phase_started_at=now,
            accumulated_dli_mol_m2_d=0.0,
            daily_irrigation_seconds=prev.daily_irrigation_seconds,
            carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
            energy_kwh_current_run=0.0,
            pi_integral_error=0.0,
            drying_equilibrium_hours=0.0,
            last_door_open_utc=prev.last_door_open_utc,
            last_tick_utc=now,
            stability_score_ema=100.0,
        )
        if summary is not None:
            await self._async_maybe_auto_export(summary, save_export=save_export, now=now)
        await self.store.async_save(self.stored_state)
        await self.async_refresh()
        return self.stored_state.last_run_summary

    async def _async_update_data(self) -> GrowboxCoordinatorData:
        """Gather live HA states, execute pure ``evaluate_tick``, and apply commands."""
        now_utc = dt_util.utcnow()
        local_dt = dt_util.as_local(now_utc)
        today_iso = local_dt.date().isoformat()

        # Midnight rollover for daily irrigation runtime caps (DLI resets at lights_on_time)
        if self.stored_state.daily_budget_date != today_iso:
            prev = self.stored_state.counters
            self.stored_state.daily_budget_date = today_iso
            self.stored_state.counters = PersistentCounters(
                run_started_at=prev.run_started_at,
                phase_started_at=prev.phase_started_at,
                accumulated_dli_mol_m2_d=prev.accumulated_dli_mol_m2_d,
                daily_irrigation_seconds=(),
                carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
                energy_kwh_current_run=prev.energy_kwh_current_run,
                pi_integral_error=prev.pi_integral_error,
                drying_equilibrium_hours=prev.drying_equilibrium_hours,
                last_door_open_utc=prev.last_door_open_utc,
                last_tick_utc=prev.last_tick_utc,
                stability_score_ema=prev.stability_score_ema,
                ppfd_target_dim_pct=prev.ppfd_target_dim_pct,
            )
            for z_id, z_st in list(self.stored_state.irrigation_zones.items()):
                self.stored_state.irrigation_zones[z_id] = IrrigationZonePersistentState(
                    daily_runtime_seconds=0.0,
                    pulse_started_at=z_st.pulse_started_at,
                    pulse_target_seconds=z_st.pulse_target_seconds,
                    pulse_is_manual=z_st.pulse_is_manual,
                    soak_until=z_st.soak_until,
                    last_completed_watering_at=z_st.last_completed_watering_at,
                    cycle_baseline_vwc_pct=z_st.cycle_baseline_vwc_pct,
                    pulses_in_current_cycle=z_st.pulses_in_current_cycle,
                    locked_status=z_st.locked_status,
                    manual_pulse_requested=z_st.manual_pulse_requested,
                )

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
        )

        growbox_env, temp_res, rh_res = self._read_growbox_zone(
            is_lights_on=photo_win.is_lights_on,
            minutes_into_period=photo_win.minutes_into_period,
        )
        lung_env = self._read_lung_room_zone()
        outdoor_env = self._read_outdoor_zone()
        jars = self._read_curing_containers()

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
        )

        result = evaluate_tick(snapshot, growbox_id=self.entry.entry_id)
        prev_zone_states = dict(self.stored_state.irrigation_zones)
        irrigation_runtimes, next_irr_wakeup = self._evaluate_all_irrigation_zones(
            now_utc=now_utc,
            dt_seconds=dt_seconds,
            targets=targets,
            photoperiod=photo_win,
            tent_leak_detected=growbox_env.leak_detected,
        )
        daily_irr_pairs = tuple(
            (z_id, rt.result.state.daily_runtime_seconds)
            for z_id, rt in sorted(irrigation_runtimes.items())
        )
        rc = result.counters
        standalone_watts = self._read_standalone_power_watts()
        extra_kwh = (standalone_watts * (dt_seconds / 3600.0)) / 1000.0 if standalone_watts else 0.0
        updated_counters = PersistentCounters(
            run_started_at=rc.run_started_at,
            phase_started_at=rc.phase_started_at,
            accumulated_dli_mol_m2_d=rc.accumulated_dli_mol_m2_d,
            daily_irrigation_seconds=daily_irr_pairs,
            carbon_filter_wear_hours=rc.carbon_filter_wear_hours,
            energy_kwh_current_run=round(rc.energy_kwh_current_run + extra_kwh, 5),
            pi_integral_error=rc.pi_integral_error,
            drying_equilibrium_hours=rc.drying_equilibrium_hours,
            last_door_open_utc=rc.last_door_open_utc,
            last_tick_utc=rc.last_tick_utc,
            stability_score_ema=rc.stability_score_ema,
            ppfd_target_dim_pct=rc.ppfd_target_dim_pct,
        )
        self.stored_state.counters = updated_counters
        if extra_kwh > 0.0:
            result = replace(result, counters=updated_counters)

        if (
            self.stored_state.maintenance_pause_until is not None
            and self.stored_state.maintenance_pause_until <= now_utc
        ):
            self.stored_state.maintenance_pause_until = None
        if (
            self.stored_state.inspection_light_until is not None
            and self.stored_state.inspection_light_until <= now_utc
        ):
            self.stored_state.inspection_light_until = None

        await self.store.async_save(self.stored_state)

        # Deduplicate commands sharing an entity (P0/P1 safety outranks; else on beats off)
        winning_by_entity: dict[str, ActuatorCommand] = {}
        for cmd in result.commands:
            adapter = self.adapters.get(cmd.actuator_id)
            if adapter is None:
                continue
            for eid in adapter.watched_entity_ids:
                prev_cmd = winning_by_entity.get(eid)
                if prev_cmd is None or _command_rank(cmd) < _command_rank(prev_cmd):
                    winning_by_entity[eid] = cmd

        for cmd in result.commands:
            adapter = self.adapters.get(cmd.actuator_id)
            if adapter is None:
                continue
            if any(winning_by_entity.get(eid) is not cmd for eid in adapter.watched_entity_ids):
                continue
            await adapter.async_apply(cmd, now_utc=now_utc)

        # Dispatch irrigation commands; in Advisor/Standby only act on manual pulses or P0 safety
        is_autopilot = self.stored_state.operating_mode is OperatingMode.AUTOPILOT
        irr_winning: dict[str, ActuatorCommand] = {}
        for z_id, rt in irrigation_runtimes.items():
            cmd = rt.result.command
            prev_z = prev_zone_states.get(z_id)
            should_dispatch = (
                is_autopilot
                or rt.result.status is IrrigationZoneStatus.MANUAL_PULSE
                or bool(prev_z is not None and prev_z.pulse_is_manual)
                or cmd.priority.outranks_or_equals(PriorityTier.P0_LIFE_AND_FLOOD_SAFETY)
            )
            if not should_dispatch:
                continue
            prev_irr = irr_winning.get(cmd.actuator_id)
            if prev_irr is None or _command_rank(cmd) < _command_rank(prev_irr):
                irr_winning[cmd.actuator_id] = cmd

        for cmd in irr_winning.values():
            adapter = self.adapters.get(cmd.actuator_id)
            if adapter is not None:
                await adapter.async_apply(cmd, now_utc=now_utc)

        default_next = now_utc + timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS)
        contact_wakeup = result.next_wakeup_utc if result.next_wakeup_utc < default_next else None
        combined_wakeup = (
            min(next_irr_wakeup, contact_wakeup)
            if (next_irr_wakeup is not None and contact_wakeup is not None)
            else (next_irr_wakeup or contact_wakeup)
        )
        self._schedule_pulse_wakeup(combined_wakeup)

        room_arb: LungRoomArbitrationResult | None = None
        if self._room_key is not None:
            room_arb = await self._domain_arbiter.async_update_demand(
                self._room_key,
                self.entry.entry_id,
                result.lung_room_demand,
                now_utc=now_utc,
            )

        in_grace = self.startup_grace.in_grace_period()
        fault_reasons, fault_entities = self._collect_device_faults(
            temp_res=temp_res,
            rh_res=rh_res,
            result=result,
            in_startup_grace=in_grace,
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
            device_fault_reasons=fault_reasons,
            device_fault_entities=fault_entities,
        )
        sync_coordinator_repairs(self, coord_data)
        return coord_data

    def _collect_device_faults(
        self,
        *,
        temp_res: FusedChannelResult,
        rh_res: FusedChannelResult,
        result: TickResult,
        in_startup_grace: bool,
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

        for adapter in self.adapters.values():
            for eid in adapter.watched_entity_ids:
                st = self.hass.states.get(eid)
                if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                    _add_reason("actuator_unavailable")
                    _add_entity(eid)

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
        if any(ev.code == "grow_light_stuck_on" for ev in result.safety_events):
            _add_reason("grow_light_stuck_on")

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
            self.hass.async_create_task(self.async_request_refresh())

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
                soil_moisture_vwc_pct=self._read_numeric(
                    _opt_str(d.get(CONF_SOIL_MOISTURE_SENSOR))
                ),
                leak_detected=tent_leak_detected,
                reservoir_empty=self._read_binary(_opt_str(d.get(CONF_RESERVOIR_EMPTY_SENSOR))),
                actuator_is_on=bool(act_snap and act_snap.is_on),
                pump_power_w=act_snap.power_w if act_snap is not None else None,
                ec_ms_cm=self._read_numeric(_opt_str(d.get(CONF_EC_SENSOR))),
                ph=self._read_numeric(_opt_str(d.get(CONF_PH_SENSOR))),
                water_temp_c=self._read_temperature_c(_opt_str(d.get(CONF_WATER_TEMP_SENSOR))),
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

    def _build_controller_config(self) -> ControllerConfig:
        data = self.entry.data
        opts = self.entry.options
        lung_sub = self.lung_room_subentry
        max_room_rh = (
            float(lung_sub.data.get(CONF_MAX_ROOM_RH_PCT, DEFAULT_LUNG_ROOM_MAX_RH_PCT))
            if lung_sub is not None
            else DEFAULT_LUNG_ROOM_MAX_RH_PCT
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
            min_exhaust_pct=float(opts.get(OPT_MIN_EXHAUST_PCT, DEFAULT_MIN_ODOR_EXHAUST_PCT)),
            max_exhaust_pct=float(opts.get(OPT_MAX_EXHAUST_PCT, DEFAULT_MAX_EXHAUST_PCT)),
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

        day_off = (
            float(opts.get(OPT_DAY_TEMP_OFFSET_C, 0.0)) + self.stored_state.climate_temp_offset_c
        )
        night_off = (
            float(opts.get(OPT_NIGHT_TEMP_OFFSET_C, 0.0)) + self.stored_state.climate_temp_offset_c
        )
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

    def _read_growbox_zone(
        self,
        *,
        is_lights_on: bool,
        minutes_into_period: float,
    ) -> tuple[ZoneEnvironment, Any, Any]:
        data = self.entry.data
        opts = self.entry.options
        strategy = _safe_enum(
            FusionStrategy,
            opts.get(CONF_FUSION_STRATEGY),
            FusionStrategy.AVERAGE,
        )

        temp_samples = self._read_sensor_list(data.get(CONF_TEMP_SENSORS, ()), is_temperature=True)
        rh_samples = self._read_sensor_list(data.get(CONF_HUMIDITY_SENSORS, ()))
        ir_id = _opt_str(opts.get(CONF_IR_LEAF_TEMP_SENSOR))
        ir_samples = self._read_sensor_list((ir_id,) if ir_id else (), is_temperature=True)

        door_open, door_since = self._read_binary_with_since(
            _opt_str(opts.get(CONF_TENT_DOOR_SENSOR))
        )
        return fuse_zone_environment(
            ZoneKind.GROWBOX,
            temperature_samples=temp_samples,
            humidity_samples=rh_samples,
            strategy=strategy,
            is_lights_on=is_lights_on,
            ir_leaf_samples=ir_samples,
            day_leaf_offset_c=float(
                opts.get(CONF_DAY_LEAF_TEMP_OFFSET_C, DEFAULT_DAY_LEAF_TEMP_OFFSET_C)
            ),
            night_leaf_offset_c=float(
                opts.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C, DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C)
            ),
            minutes_since_light_transition=minutes_into_period,
            co2_ppm=self._read_numeric(_opt_str(opts.get(CONF_CO2_SENSOR))),
            ppfd_umol=self._read_ppfd_or_lux(_opt_str(opts.get(CONF_PPFD_SENSOR))),
            contact_open=door_open,
            contact_open_since_utc=door_since,
            leak_detected=self._read_binary(_opt_str(opts.get(CONF_LEAK_SENSOR))),
        )

    def _read_lung_room_zone(self) -> ZoneEnvironment | None:
        sub = self.lung_room_subentry
        if sub is None:
            return None
        temp_samples = self._read_sensor_list(
            sub.data.get(CONF_ROOM_TEMP_SENSORS, ()),
            is_temperature=True,
        )
        rh_samples = self._read_sensor_list(sub.data.get(CONF_ROOM_HUMIDITY_SENSORS, ()))
        open_sinces: list[datetime] = []
        win_open = False
        for wid in sub.data.get(CONF_WINDOW_SENSORS, ()):
            if not isinstance(wid, str):
                continue
            is_open, since = self._read_binary_with_since(wid)
            if is_open:
                win_open = True
                if since is not None:
                    open_sinces.append(since)
        win_since = min(open_sinces) if open_sinces else None
        env, _, _ = fuse_zone_environment(
            ZoneKind.LUNG_ROOM,
            temperature_samples=temp_samples,
            humidity_samples=rh_samples,
            contact_open=win_open,
            contact_open_since_utc=win_since,
        )
        return env

    def _read_outdoor_zone(self) -> ZoneEnvironment | None:
        entity_id = _opt_str(self.entry.options.get(CONF_OUTDOOR_WEATHER_ENTITY))
        if entity_id is None:
            return None
        state: State | None = self.hass.states.get(entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return None
        if entity_id.startswith("weather."):
            raw_t = state.attributes.get("temperature")
            raw_h = state.attributes.get("humidity")
            t_val = (
                _convert_to_celsius(
                    float(raw_t),
                    state.attributes.get("temperature_unit")
                    or self.hass.config.units.temperature_unit,
                )
                if isinstance(raw_t, (int, float))
                and not isinstance(raw_t, bool)
                and math.isfinite(raw_t)
                else None
            )
            h_val = (
                float(raw_h)
                if isinstance(raw_h, (int, float))
                and not isinstance(raw_h, bool)
                and math.isfinite(raw_h)
                else None
            )
            return ZoneEnvironment(ZoneKind.OUTDOOR, t_val, h_val)
        if entity_id.startswith("sensor."):
            if state.attributes.get("device_class") == "humidity":
                val = self._read_numeric(entity_id)
                return ZoneEnvironment(ZoneKind.OUTDOOR, None, val) if val is not None else None
            val = self._read_temperature_c(entity_id)
            return ZoneEnvironment(ZoneKind.OUTDOOR, val, None) if val is not None else None
        return None

    def _read_curing_containers(self) -> tuple[CuringContainerSnapshot, ...]:
        items: list[CuringContainerSnapshot] = []
        for sub in self.curing_container_subentries:
            rh_id = _opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))
            t_id = _opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR))
            items.append(
                CuringContainerSnapshot(
                    container_id=sub.subentry_id,
                    name=str(sub.data.get(CONF_CONTAINER_NAME, sub.title)),
                    humidity_pct=self._read_numeric(rh_id),
                    temperature_c=self._read_temperature_c(t_id),
                    burp_alert_rh_pct=float(
                        sub.data.get(CONF_BURP_ALERT_RH_PCT, DEFAULT_CURING_JAR_BURP_RH_PCT)
                    ),
                )
            )
        return tuple(items)

    def _read_sensor_list(
        self,
        entity_ids: Any,
        *,
        is_temperature: bool = False,
    ) -> tuple[SensorSample, ...]:
        samples: list[SensorSample] = []
        for idx, entity_id in enumerate(entity_ids or ()):
            if not isinstance(entity_id, str) or not entity_id:
                continue
            placement = SensorPlacement.CANOPY if idx == 0 else SensorPlacement.LOWER
            val = (
                self._read_temperature_c(entity_id)
                if is_temperature
                else self._read_numeric(entity_id)
            )
            samples.append(
                SensorSample(
                    sensor_id=entity_id,
                    value=val,
                    placement=placement,
                    is_available=val is not None,
                )
            )
        return tuple(samples)

    def _read_temperature_c(self, entity_id: str | None) -> float | None:
        val = self._read_numeric(entity_id)
        if val is None or entity_id is None:
            return None
        state = self.hass.states.get(entity_id)
        unit = state.attributes.get("unit_of_measurement") if state is not None else None
        return _convert_to_celsius(val, unit)

    def _read_standalone_power_watts(self) -> float:
        """Read CONF_POWER_SENSOR when no configured actuator adapter owns it."""
        power_eid = _opt_str(self.entry.options.get(CONF_POWER_SENSOR))
        if power_eid is None or any(
            adapter.power_sensor_entity_id == power_eid for adapter in self.adapters.values()
        ):
            return 0.0
        val = self._read_numeric(power_eid)
        if val is None or val < 0.0:
            return 0.0
        state = self.hass.states.get(power_eid)
        unit = str(state.attributes.get("unit_of_measurement", "")).strip().lower() if state else ""
        if unit == "kw":
            val *= 1000.0
        elif unit == "mw":
            val /= 1000.0
        return round(val, 2)

    def _read_numeric(self, entity_id: str | None) -> float | None:
        if entity_id is None:
            return None
        state = self.hass.states.get(entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return None
        try:
            val = float(state.state)
        except ValueError:
            return None
        return val if math.isfinite(val) else None

    def _read_ppfd_or_lux(self, entity_id: str | None) -> float | None:
        val = self._read_numeric(entity_id)
        if val is None or entity_id is None:
            return None
        state = self.hass.states.get(entity_id)
        if state is not None:
            dev_class = str(state.attributes.get("device_class", "")).strip().lower()
            unit = str(state.attributes.get("unit_of_measurement", "")).strip().lower()
            if dev_class == "illuminance" or unit in ("lx", "lux"):
                factor = float(
                    self.entry.options.get(CONF_LUX_TO_PPFD_FACTOR, DEFAULT_LUX_TO_PPFD_FACTOR)
                )
                return round(max(0.0, val) * max(0.0001, factor), 2)
        return val

    def _read_binary(self, entity_id: str | None) -> bool:
        if entity_id is None:
            return False
        state = self.hass.states.get(entity_id)
        return state is not None and state.state == STATE_ON

    def _read_binary_with_since(self, entity_id: str | None) -> tuple[bool, datetime | None]:
        if entity_id is None:
            return False, None
        state = self.hass.states.get(entity_id)
        if state is None or state.state != STATE_ON:
            return False, None
        return True, state.last_changed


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


def _convert_to_celsius(value: float, unit: Any) -> float:
    if unit == UnitOfTemperature.FAHRENHEIT:
        return round(
            TemperatureConverter.convert(
                value, UnitOfTemperature.FAHRENHEIT, UnitOfTemperature.CELSIUS
            ),
            3,
        )
    if unit == UnitOfTemperature.KELVIN:
        return round(
            TemperatureConverter.convert(
                value, UnitOfTemperature.KELVIN, UnitOfTemperature.CELSIUS
            ),
            3,
        )
    return value


def _opt_str(val: Any) -> str | None:
    if isinstance(val, str) and val.strip():
        return val.strip()
    return None


def _parse_time(raw: Any, *, default_str: str) -> time:
    candidate = raw if isinstance(raw, str) and raw else default_str
    parsed = dt_util.parse_time(candidate)
    return parsed if parsed is not None else time(6, 0)


def _clean_optional_text(raw: str | None) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    return cleaned if cleaned else None


def _merge_notes(existing: str | None, extra: str | None) -> str | None:
    if existing and extra:
        return f"{existing}\n{extra}"
    return extra or existing


def _close_open_phase_record(
    history: list[PhaseRecord],
    *,
    now: datetime,
    fallback_phase: str,
    fallback_started_at: datetime | None,
) -> list[PhaseRecord]:
    updated = list(history)
    if not updated:
        if fallback_started_at is not None:
            duration = max(1, int((now - fallback_started_at).total_seconds() // 86400) + 1)
            updated.append(
                PhaseRecord(
                    phase=fallback_phase,
                    started_at=fallback_started_at,
                    ended_at=now,
                    duration_days=duration,
                )
            )
        return updated
    last = updated[-1]
    if last.ended_at is None:
        duration = max(1, int((now - last.started_at).total_seconds() // 86400) + 1)
        updated[-1] = replace(last, ended_at=now, duration_days=duration)
    return updated


def _build_run_summary(
    *,
    now: datetime,
    counters: PersistentCounters,
    active_phase: GrowthPhase,
    flower_started_at: datetime | None = None,
    completed_flower_days: int = 0,
    run_id: str = "run-001",
    run_number: int = 1,
    run_name: str | None = None,
    genetics_type: str | None = None,
    electricity_price_per_kwh: float | None = None,
    currency: str | None = None,
    phase_history: tuple[PhaseRecord, ...] = (),
    notes: str | None = None,
) -> LastRunSummary:
    total_days = (
        max(1, int((now - counters.run_started_at).total_seconds() // 86400) + 1)
        if counters.run_started_at is not None
        else 1
    )
    active_flower_days = 0
    if active_phase in _FLOWER_PHASES:
        anchor = flower_started_at or counters.phase_started_at
        if anchor is not None:
            active_flower_days = max(1, int((now - anchor).total_seconds() // 86400) + 1)
    flower_days = max(0, completed_flower_days) + active_flower_days
    kwh = round(counters.energy_kwh_current_run, 4)
    estimated_cost = (
        round(kwh * max(0.0, electricity_price_per_kwh), 2)
        if electricity_price_per_kwh is not None
        else None
    )
    return LastRunSummary(
        finished_at=now,
        total_days=total_days,
        flower_days=flower_days,
        total_energy_kwh=kwh,
        average_stability_score=round(counters.stability_score_ema, 2),
        run_id=run_id,
        run_number=max(1, run_number),
        run_name=run_name,
        genetics_type=genetics_type,
        started_at=counters.run_started_at,
        electricity_price_per_kwh=(
            round(max(0.0, electricity_price_per_kwh), 4)
            if electricity_price_per_kwh is not None
            else None
        ),
        estimated_cost=estimated_cost,
        currency=currency,
        phase_history=phase_history,
        notes=notes,
    )


def _command_rank(cmd: ActuatorCommand) -> tuple[int, int, int]:
    """Return comparison key where lower wins on a shared entity (P0/P1 safety, then ON > OFF)."""
    is_emerg = cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    return (int(cmd.priority) if is_emerg else 10, 0 if cmd.turn_on else 1, int(cmd.priority))


def _safe_enum[EnumT](cls: type[EnumT], raw: Any, fallback: EnumT) -> EnumT:
    if isinstance(raw, str):
        try:
            return cls(raw)  # type: ignore[call-arg]
        except ValueError:
            return fallback
    return fallback
