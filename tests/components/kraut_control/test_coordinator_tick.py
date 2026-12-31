"""Unit and integration tests for ``coordinator/tick.py`` pipeline helpers."""

from __future__ import annotations

import asyncio
import logging
import sys
from dataclasses import FrozenInstanceError, replace
from datetime import UTC, datetime, time, timedelta, timezone
from types import MappingProxyType, SimpleNamespace
from typing import TYPE_CHECKING, Any, cast
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError

from custom_components.kraut_control.activity_log import ActuatorActivityTracker
from custom_components.kraut_control.adapters import (
    AdapterWriteResult,
    HardwareAdapter,
    ManualOverrideTracker,
    WriteGuardConfig,
)
from custom_components.kraut_control.const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    DEFAULT_TICK_INTERVAL_SECONDS,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import tick as tick_mod
from custom_components.kraut_control.coordinator.irrigation import IrrigationZoneRuntime
from custom_components.kraut_control.coordinator.tick import (
    ScheduledSnapshotRequest,
    StateSyncOutcome,
    TickInputs,
    arbitrate_lung_room,
    async_execute_tick,
    commit_tick,
    publish_tick,
    read_tick_inputs,
    sync_stored_state,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerConfig,
    ControllerStatus,
    EnergyCounters,
    FusedChannelResult,
    GrowthPhase,
    HarvestReadinessEvaluation,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LightsOnShiftState,
    LungRoomArbitrationResult,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PhotoperiodWindow,
    PriorityTier,
    RangeBand,
    SharedLungRoomTargets,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.harvest import (
    DryingReadinessAssessment,
    HarvestSlotWindow,
    TrichomeTrend,
)
from custom_components.kraut_control.engine.models import ActionHint
from custom_components.kraut_control.identifiers import entry_display_name
from custom_components.kraut_control.persistence import StoredGrowboxState

from ._helpers import make_growbox_entry

if TYPE_CHECKING:
    from custom_components.kraut_control.coordinator import KrautControlCoordinator

_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
_PLUS_2 = timezone(timedelta(hours=2))


class _FakeAdapter(HardwareAdapter):
    """Minimal deterministic adapter for coordinator tick tests."""

    def __init__(
        self,
        hass: HomeAssistant,
        actuator_id: str,
        *,
        role: ActuatorRole = ActuatorRole.EXHAUST_FAN,
        override_tracker: ManualOverrideTracker | None = None,
        write_result: AdapterWriteResult | None = None,
    ) -> None:
        self._write_result = write_result or AdapterWriteResult(dispatched=True)
        self._watched = (actuator_id,)
        self.dispatched: list[ActuatorCommand] = []
        self.read_now_utcs: list[datetime] = []
        super().__init__(
            hass,
            actuator_id=actuator_id,
            role=role,
            override_tracker=override_tracker,
            write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        )

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return self._watched

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        return False, None, None

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        del command
        return False

    def read_snapshot(self, *, now_utc: datetime) -> Any:
        self.read_now_utcs.append(now_utc)
        return super().read_snapshot(now_utc=now_utc)

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        self.dispatched.append(command)
        return self._write_result


class _FakeStore:
    """In-memory store stub recording immediate and delayed save calls."""

    def __init__(self, *, fail_immediate: BaseException | None = None) -> None:
        self.fail_immediate = fail_immediate
        self.immediate_saves: int = 0
        self.delayed_saves: int = 0
        self.on_immediate_save: Any = None

    async def async_save(self, _state: StoredGrowboxState) -> None:
        self.immediate_saves += 1
        if self.on_immediate_save is not None:
            self.on_immediate_save()
        if self.fail_immediate is not None:
            raise self.fail_immediate

    def async_delay_save(self, _state: StoredGrowboxState, *, delay: float = 15.0) -> None:
        del delay
        self.delayed_saves += 1


class _FakeArbiter:
    """Stub shared Lung-Room arbiter with configurable return values."""

    def __init__(
        self,
        *,
        room_arb: LungRoomArbitrationResult | None = None,
        targets: SharedLungRoomTargets | None = None,
        room_holds: dict[str, datetime] | None = None,
        room_exclusions: dict[str, datetime | None] | None = None,
        unavail_ids: frozenset[str] = frozenset(),
        power_faults: tuple[str, ...] = (),
        on_update_demand: Any = None,
    ) -> None:
        self.room_arb = room_arb
        self._targets = targets
        self._room_holds = room_holds or {}
        self._room_exclusions = room_exclusions or {}
        self._unavail_ids = unavail_ids
        self._power_faults = power_faults
        self.on_update_demand = on_update_demand
        self.update_demand_calls: list[tuple[str, str, LungRoomDemand | None, datetime]] = []
        self.power_fault_calls: int = 0

    async def async_update_demand(
        self,
        room_key: str,
        entry_id: str,
        demand: LungRoomDemand | None,
        *,
        now_utc: datetime,
        fire_shutdown_latch: Any = None,
    ) -> LungRoomArbitrationResult | None:
        del fire_shutdown_latch
        self.update_demand_calls.append((room_key, entry_id, demand, now_utc))
        if self.on_update_demand is not None:
            self.on_update_demand()
        return self.room_arb

    def room_fire_latch(self, _room_key: str | None) -> Any:
        return None

    def room_targets(self, _room_key: str | None) -> SharedLungRoomTargets | None:
        return self._targets

    def active_room_exclusions(
        self, _room_key: str | None, *, now_utc: datetime | None = None
    ) -> dict[str, datetime | None]:
        del now_utc
        return dict(self._room_exclusions)

    def active_room_holds(
        self, _room_key: str | None, *, now_utc: datetime | None = None
    ) -> dict[str, datetime]:
        del now_utc
        return dict(self._room_holds)

    def unavailable_room_actuator_ids(self, _room_key: str | None) -> frozenset[str]:
        return self._unavail_ids

    def power_fault_room_entities(
        self, _room_key: str | None, *, now_utc: datetime | None = None
    ) -> tuple[str, ...]:
        del now_utc
        self.power_fault_calls += 1
        return self._power_faults

    def unavailable_room_entities(self, _room_key: str | None) -> tuple[str, ...]:
        return ()

    def failed_room_entities(self, _room_key: str | None) -> tuple[str, ...]:
        return ()

    def has_config_mismatch(self, _room_key: str | None) -> bool:
        return False


class _FakeCoordinator:
    """Lightweight coordinator stub matching the interface consumed by ``tick.py``."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entry: Any | None = None,
        state: StoredGrowboxState | None = None,
        store: _FakeStore | None = None,
        arbiter: _FakeArbiter | None = None,
        room_key: str | None = None,
        adapters: dict[str, HardwareAdapter] | None = None,
        is_unloading: bool = False,
        in_grace: bool = False,
        cfg: ControllerConfig | None = None,
        phase: GrowthPhase = GrowthPhase.EARLY_VEG,
        photo_win: PhotoperiodWindow | None = None,
    ) -> None:
        self.hass = hass
        self.entry = entry or make_growbox_entry(
            entry_id="01KRAUTTICKTEST00000000",
            unique_id="tick_tent",
            name="Tick Tent",
            temp_sensors=("sensor.tick_t",),
            humidity_sensors=("sensor.tick_h",),
        )
        self.stored_state = state or StoredGrowboxState(active_phase=phase)
        self.store = store or _FakeStore()
        self.override_tracker = ManualOverrideTracker(hass)
        self.activity = ActuatorActivityTracker()
        self.adapters: dict[str, HardwareAdapter] = adapters or {}
        self.domain_arbiter = arbiter or _FakeArbiter()
        self.room_key = room_key
        self.is_unloading = is_unloading
        self.startup_grace: Any = SimpleNamespace(in_grace_period=lambda: in_grace)
        self._cfg = cfg or ControllerConfig()
        self._targets = resolve_effective_targets(self.stored_state.active_phase)
        self._photo_win = photo_win or PhotoperiodWindow(
            is_lights_on=True,
            minutes_into_period=120.0,
            minutes_until_transition=600.0,
            in_pre_dark_purge=False,
        )
        self.synced_lights_on_times: list[time] = []
        self.lifecycle_events: list[dict[str, Any]] = []
        self.queued_snapshots: list[ScheduledSnapshotRequest] = []
        self.scheduled_wakeups: list[datetime | None] = []
        self.data: Any = None
        self.state_revision: int = 1
        self.read_model_cache: Any = SimpleNamespace(harvest_key=None, harvest_value=None)

    @property
    def lung_room_subentry(self) -> Any:
        for sub in self.entry.subentries.values():
            if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                return sub
        return None

    @property
    def curing_container_subentries(self) -> tuple[Any, ...]:
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
        )

    @property
    def irrigation_zone_subentries(self) -> tuple[Any, ...]:
        return ()

    def growbox_display_name(self) -> str:
        return entry_display_name(self.entry)

    def build_controller_config(self) -> ControllerConfig:
        return self._cfg

    def build_effective_targets(self) -> Any:
        return self._targets

    def resolve_effective_photoperiod(
        self,
        now_utc: datetime | None = None,
        local_dt: datetime | None = None,
        *,
        cfg: ControllerConfig | None = None,
        targets: Any = None,
        counters: PersistentCounters | None = None,
    ) -> Any:
        del now_utc, local_dt, cfg, targets, counters
        return SimpleNamespace(window=self._photo_win)

    def _sync_active_entry_lights_on_time(self, lights_on_time: time) -> None:
        self.synced_lights_on_times.append(lights_on_time)

    def emit_lifecycle_activity(
        self,
        *,
        kind: str,
        reason_key: str,
        from_state: str | int | float | None = None,
        to_state: str | int | float | None = None,
        detail: str | None = None,
    ) -> None:
        self.lifecycle_events.append(
            {
                "kind": kind,
                "reason_key": reason_key,
                "from_state": from_state,
                "to_state": to_state,
                "detail": detail,
            }
        )

    def queue_scheduled_snapshot(self, request: ScheduledSnapshotRequest) -> None:
        self.queued_snapshots.append(request)

    def _schedule_pulse_wakeup(self, next_utc: datetime | None) -> None:
        self.scheduled_wakeups.append(next_utc)

    def as_coord(self) -> KrautControlCoordinator:
        return cast("KrautControlCoordinator", self)


def _make_inputs(
    *,
    now_utc: datetime = _NOW,
    dt_seconds: float = 30.0,
    phase: GrowthPhase = GrowthPhase.EARLY_VEG,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    is_lights_on: bool = True,
    growbox_leak: bool = False,
    lung_env: ZoneEnvironment | None = None,
    temp_degraded: bool = False,
    rh_degraded: bool = False,
    counters: PersistentCounters | None = None,
    cfg: ControllerConfig | None = None,
) -> TickInputs:
    targets = resolve_effective_targets(phase)
    resolved_cfg = cfg or ControllerConfig()
    photo_win = PhotoperiodWindow(
        is_lights_on=is_lights_on,
        minutes_into_period=60.0,
        minutes_until_transition=300.0,
        in_pre_dark_purge=False,
    )
    growbox_env = ZoneEnvironment(
        ZoneKind.GROWBOX,
        24.5,
        55.0,
        leak_detected=growbox_leak,
    )
    temp_res = FusedChannelResult(value=24.5, degraded=temp_degraded)
    rh_res = FusedChannelResult(value=55.0, degraded=rh_degraded)
    resolved_counters = counters or PersistentCounters()
    snapshot = TickSnapshot(
        now_utc=now_utc,
        local_time=now_utc.time(),
        operating_mode=operating_mode,
        targets=targets,
        growbox=growbox_env,
        lung_room=lung_env,
        outdoor=None,
        actuators=(),
        counters=resolved_counters,
        config=resolved_cfg,
        local_dt=now_utc,
    )
    return TickInputs(
        now_utc=now_utc,
        local_dt=now_utc,
        dt_seconds=dt_seconds,
        cfg=resolved_cfg,
        targets=targets,
        photo_win=photo_win,
        growbox_env=growbox_env,
        lung_env=lung_env,
        temp_res=temp_res,
        rh_res=rh_res,
        snapshot=snapshot,
    )


def _make_result(
    *,
    now_utc: datetime = _NOW,
    counters: PersistentCounters | None = None,
    commands: tuple[ActuatorCommand, ...] = (),
    action_hints: tuple[ActionHint, ...] = (),
    next_wakeup_utc: datetime | None = None,
    lung_room_demand: LungRoomDemand | None = None,
    completed_lights_on_time: time | None = None,
    is_lights_on: bool = True,
) -> TickResult:
    return TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        commands=commands,
        safety_events=(),
        next_wakeup_utc=next_wakeup_utc or (now_utc + timedelta(seconds=60)),
        counters=counters or PersistentCounters(last_tick_utc=now_utc),
        lung_room_demand=lung_room_demand,
        is_lights_on=is_lights_on,
        action_hints=action_hints,
        completed_lights_on_time=completed_lights_on_time,
    )


_DEFAULT_VWC_BAND = RangeBand(40.0, 55.0)


def _make_zone_runtime(
    zone_id: str,
    *,
    name: str = "Bed A",
    actuator_id: str = "switch.pump_a",
    vwc: float | None = 35.0,
    band: RangeBand = _DEFAULT_VWC_BAND,
    locked_status: IrrigationZoneStatus | None = None,
    daily_runtime_seconds: float = 12.0,
    status: IrrigationZoneStatus = IrrigationZoneStatus.IDLE,
    turn_on: bool = False,
) -> IrrigationZoneRuntime:
    state = IrrigationZonePersistentState(
        daily_runtime_seconds=daily_runtime_seconds,
        locked_status=locked_status,
    )
    return IrrigationZoneRuntime(
        config=IrrigationZoneConfig(
            zone_id=zone_id,
            name=name,
            actuator_id=actuator_id,
        ),
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=vwc),
        result=IrrigationZoneResult(
            zone_id=zone_id,
            status=status,
            command=ActuatorCommand(
                actuator_id=actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=turn_on,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="idle",
            ),
            state=state,
            target_vwc_band=band,
        ),
    )


def _make_harvest_eval(
    *,
    eligible: bool,
    window_end_utc: datetime | None,
) -> HarvestReadinessEvaluation:
    return HarvestReadinessEvaluation(
        is_relevant=True,
        reference_basis="flower_day",
        current_day=60,
        window_start_day=55,
        window_end_day=65,
        expected_harvest_day=60,
        window_status="in_window",
        progress_pct=95.0,
        trichome_trend=TrichomeTrend(
            sample_count=0,
            latest_clear_pct=None,
            latest_cloudy_pct=None,
            latest_amber_pct=None,
            latest_timestamp_utc=None,
            latest_run_day=None,
            stage="none",
            amber_rate_pct_per_day=None,
            estimated_days_to_target=None,
        ),
        slot_window=HarvestSlotWindow(
            preference="end_of_dark_period",
            is_available=eligible,
            is_open_now=eligible,
            window_start_utc=_NOW - timedelta(minutes=15) if window_end_utc else None,
            window_end_utc=window_end_utc,
            minutes_until_open=0.0 if eligible else None,
            minutes_until_close=30.0 if eligible else None,
        ),
        drying_readiness=DryingReadinessAssessment(
            status="ready",
            temp_c=19.0,
            rh_pct=58.0,
        ),
        harvest_ready_marked=True,
        slot_trigger_eligible=eligible,
    )


def test_tick_exports_and_frozen_dataclasses() -> None:
    """Verify public ``__all__`` exports and immutability of tick data structures."""
    expected_exports = {
        "ScheduledSnapshotRequest",
        "StateSyncOutcome",
        "TickInputs",
        "arbitrate_lung_room",
        "async_execute_tick",
        "commit_tick",
        "publish_tick",
        "read_tick_inputs",
        "sync_stored_state",
    }
    assert set(tick_mod.__all__) == expected_exports
    assert list(tick_mod.__all__) == sorted(tick_mod.__all__)

    inp = _make_inputs()
    res = _make_result()
    outcome = StateSyncOutcome(
        result=res,
        irrigation_runtimes={},
        next_irr_wakeup=None,
        prev_zone_states={},
        needs_immediate_save=False,
    )
    req = ScheduledSnapshotRequest(
        now_utc=_NOW,
        local_dt=_NOW,
        photo_win=inp.photo_win,
        targets=inp.targets,
        cfg=inp.cfg,
        growbox_env=inp.growbox_env,
        result=res,
    )
    with pytest.raises(FrozenInstanceError):
        inp.dt_seconds = 10.0  # type: ignore[misc]
    with pytest.raises(FrozenInstanceError):
        outcome.needs_immediate_save = True  # type: ignore[misc]
    with pytest.raises(FrozenInstanceError):
        req.now_utc = _NOW  # type: ignore[misc]


def test_read_tick_inputs_dt_clamping_and_timezone_normalization(hass: HomeAssistant) -> None:
    """Verify dt clamping, clock-jump protection, and naive/mixed-offset UTC normalization."""
    hass.states.async_set("sensor.tick_t", "24.0")
    hass.states.async_set("sensor.tick_h", "55.0")
    hass.states.async_set("sensor.room_t", "21.0")
    hass.states.async_set("sensor.room_h", "50.0")
    hass.states.async_set("sensor.out_t", "18.0")
    hass.states.async_set("sensor.out_h", "60.0")
    hass.states.async_set("sensor.jar_h", "62.0")
    hass.states.async_set("sensor.jar_t", "20.0")

    entry = make_growbox_entry(
        entry_id="01KRAUTTICKREAD000000000",
        unique_id="tick_read_tent",
        name="Read Tent",
        temp_sensors=("sensor.tick_t",),
        humidity_sensors=("sensor.tick_h",),
        options={
            CONF_OUTDOOR_WEATHER_ENTITY: "sensor.out_t",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.out_h",
        },
        subentries_data=[
            {
                "subentry_id": "sub_lr",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Room",
                "unique_id": "room_read",
                "data": {
                    CONF_ROOM_NAME: "Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                },
            },
            {
                "subentry_id": "sub_jar",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "jar_read",
                "data": {
                    CONF_CONTAINER_NAME: "Jar 1",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_h",
                    CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_t",
                },
            },
        ],
    )
    adapter = _FakeAdapter(hass, "fan.tick_exh")
    coord = _FakeCoordinator(hass, entry=entry, adapters={"fan.tick_exh": adapter})

    # 1) No previous tick -> dt_seconds == 0.0; naive now_utc & naive timers normalize to UTC.
    naive_now = datetime(2026, 6, 15, 12, 0)
    coord.stored_state.maintenance_pause_until = datetime(2026, 6, 15, 12, 20)
    coord.stored_state.inspection_light_until = datetime(2026, 6, 15, 14, 10, tzinfo=_PLUS_2)
    inp0 = read_tick_inputs(coord.as_coord(), now_utc=naive_now, local_dt=_NOW)
    assert inp0.dt_seconds == 0.0
    assert inp0.now_utc == _NOW
    assert inp0.snapshot.now_utc == _NOW
    assert inp0.snapshot.maintenance_pause_until == datetime(2026, 6, 15, 12, 20, tzinfo=UTC)
    assert inp0.snapshot.inspection_light_until == datetime(2026, 6, 15, 12, 10, tzinfo=UTC)
    assert inp0.lung_env is not None
    assert inp0.snapshot.outdoor is not None
    assert len(inp0.snapshot.curing_containers) == 1
    assert adapter.read_now_utcs == [_NOW]

    # 2) Naive prev_tick_utc 45s earlier -> dt_seconds == 45.0.
    coord.stored_state.counters = PersistentCounters(
        last_tick_utc=datetime(2026, 6, 15, 11, 59, 15)
    )
    inp_normal = read_tick_inputs(coord.as_coord(), now_utc=_NOW, local_dt=_NOW)
    assert inp_normal.dt_seconds == pytest.approx(45.0)

    # 3) Mixed-offset future prev_tick_utc (backward NTP clock jump) -> clamped to 0.0.
    coord.stored_state.counters = PersistentCounters(
        last_tick_utc=datetime(2026, 6, 15, 14, 5, tzinfo=_PLUS_2)
    )
    inp_back = read_tick_inputs(coord.as_coord(), now_utc=_NOW, local_dt=_NOW)
    assert inp_back.dt_seconds == 0.0

    # 4) Long outage (3 hours ago) -> capped at 600.0s.
    coord.stored_state.counters = PersistentCounters(last_tick_utc=_NOW - timedelta(hours=3))
    inp_capped = read_tick_inputs(coord.as_coord(), now_utc=_NOW, local_dt=_NOW)
    assert inp_capped.dt_seconds == 600.0


async def test_arbitrate_lung_room_guards_and_reconciliation(hass: HomeAssistant) -> None:
    """Verify room-key, unloading, missing-arb/targets guards, and full assist reconciliation."""
    demand = LungRoomDemand(
        growbox_id="01KRAUTTICKTEST00000000",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
    )
    base_res = _make_result(lung_room_demand=demand)
    naive_inp = _make_inputs(now_utc=datetime(2026, 6, 15, 12, 0))

    # 1) No room_key -> skips arbiter.
    arbiter = _FakeArbiter()
    coord_no_room = _FakeCoordinator(hass, arbiter=arbiter, room_key=None)
    res1, arb1 = await arbitrate_lung_room(coord_no_room.as_coord(), naive_inp, base_res)
    assert res1 is base_res
    assert arb1 is None
    assert arbiter.update_demand_calls == []

    # 2) Already unloading before arbitration -> skips arbiter.
    coord_unloading = _FakeCoordinator(hass, arbiter=arbiter, room_key="room_a", is_unloading=True)
    res2, arb2 = await arbitrate_lung_room(coord_unloading.as_coord(), naive_inp, base_res)
    assert res2 is base_res
    assert arb2 is None
    assert arbiter.update_demand_calls == []

    # 3) Arbiter returns None -> returns without reconciling.
    arbiter_none = _FakeArbiter(
        room_arb=None, targets=SharedLungRoomTargets(cooler_id="climate.ac")
    )
    coord_none = _FakeCoordinator(hass, arbiter=arbiter_none, room_key="room_a")
    res3, arb3 = await arbitrate_lung_room(coord_none.as_coord(), naive_inp, base_res)
    assert res3 is base_res
    assert arb3 is None
    assert arbiter_none.update_demand_calls[0][3] == _NOW

    # 4) Unloading flips True during await async_update_demand -> skips reconcile.
    sample_arb = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id=coord_none.entry.entry_id,
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.COOLING,
    )
    coord_mid_unload = _FakeCoordinator(hass, room_key="room_a")
    coord_mid_unload.domain_arbiter = _FakeArbiter(
        room_arb=sample_arb,
        targets=SharedLungRoomTargets(cooler_id="climate.ac"),
        on_update_demand=lambda: setattr(coord_mid_unload, "is_unloading", True),
    )
    with patch.object(tick_mod, "reconcile_lung_room_assist") as spy_reconcile:
        res4, arb4 = await arbitrate_lung_room(coord_mid_unload.as_coord(), naive_inp, base_res)
    assert res4 is base_res
    assert arb4 is sample_arb
    assert spy_reconcile.call_count == 0

    # 5) room_targets is None -> returns (result, room_arb) without reconciling.
    arbiter_no_targets = _FakeArbiter(room_arb=sample_arb, targets=None)
    coord_no_targets = _FakeCoordinator(hass, arbiter=arbiter_no_targets, room_key="room_a")
    with patch.object(tick_mod, "reconcile_lung_room_assist") as spy_reconcile:
        res5, arb5 = await arbitrate_lung_room(coord_no_targets.as_coord(), naive_inp, base_res)
    assert res5 is base_res
    assert arb5 is sample_arb
    assert spy_reconcile.call_count == 0

    # 6) Full path passes paused (exclusions | holds) & unavailable IDs to reconcile_lung_room_assist.
    targets = SharedLungRoomTargets(cooler_id="climate.ac", dehumidifier_id="switch.dehum")
    arbiter_full = _FakeArbiter(
        room_arb=sample_arb,
        targets=targets,
        room_exclusions={"climate.ac": None},
        room_holds={"switch.dehum": _NOW + timedelta(minutes=15)},
        unavail_ids=frozenset({"fan.kwl"}),
    )
    coord_full = _FakeCoordinator(hass, arbiter=arbiter_full, room_key="room_a")
    reconciled_res = replace(base_res, reason_key="lung_room_cooling_assist")
    with patch.object(
        tick_mod, "reconcile_lung_room_assist", return_value=reconciled_res
    ) as spy_reconcile:
        res6, arb6 = await arbitrate_lung_room(coord_full.as_coord(), naive_inp, base_res)
    assert res6 is reconciled_res
    assert arb6 is sample_arb
    assist_ctx = spy_reconcile.call_args.kwargs["assist"]
    assert assist_ctx.targets is targets
    assert assist_ctx.arbitration is sample_arb
    assert assist_ctx.paused_actuator_ids == frozenset({"climate.ac", "switch.dehum"})
    assert assist_ctx.unavailable_actuator_ids == frozenset({"fan.kwl"})


def test_sync_stored_state_irrigation_leaks_and_vwc_hardening(hass: HomeAssistant) -> None:
    """Verify lung-room leak propagation, VWC edge-case clamping, and water_manually hint sync."""
    coord = _FakeCoordinator(hass)

    # 1) Lung-room leak sets tent_leak_detected=True for evaluate_all_irrigation_zones.
    lung_leak = ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0, leak_detected=True)
    inp_lung_leak = _make_inputs(growbox_leak=False, lung_env=lung_leak)
    seen_leak_flags: list[bool] = []

    def _fake_eval_zones(
        _coord: Any,
        *,
        now_utc: datetime,
        dt_seconds: float,
        targets: Any,
        photoperiod: Any,
        tent_leak_detected: bool,
        fire_shutdown_active: bool = False,
    ) -> tuple[dict[str, IrrigationZoneRuntime], datetime | None]:
        del now_utc, dt_seconds, targets, photoperiod, fire_shutdown_active
        seen_leak_flags.append(tent_leak_detected)
        z_locked = _make_zone_runtime(
            "z_locked",
            name="Locked Bed",
            vwc=30.0,
            band=RangeBand(40.0, 55.0),
            locked_status=IrrigationZoneStatus.LOCKED_LEAK,
            daily_runtime_seconds=-5.0,
        )
        z_no_act = _make_zone_runtime(
            "z_no_act",
            name="Manual Pot",
            actuator_id="   ",
            vwc=-1e308,
            band=RangeBand(1e308, 1e308),
            daily_runtime_seconds=float("nan"),
        )
        z_nan = _make_zone_runtime(
            "z_nan",
            name="Bad Sensor",
            vwc=float("nan"),
            band=RangeBand(40.0, 55.0),
            daily_runtime_seconds=15.0,
        )
        inf_band = object.__new__(RangeBand)
        object.__setattr__(inf_band, "low", float("inf"))
        object.__setattr__(inf_band, "high", float("inf"))
        z_inf_band = _make_zone_runtime(
            "z_inf_band",
            name="Inf Band",
            vwc=20.0,
            band=inf_band,
            daily_runtime_seconds=float("inf"),
        )
        z_auto_dry = _make_zone_runtime(
            "z_auto_dry",
            name="Auto Bed",
            actuator_id="switch.auto_pump",
            vwc=35.4,
            band=RangeBand(40.0, 55.0),
            daily_runtime_seconds=22.5,
        )
        runtimes = {
            "z_locked": z_locked,
            "z_no_act": z_no_act,
            "z_nan": z_nan,
            "z_inf_band": z_inf_band,
            "z_auto_dry": z_auto_dry,
        }
        for zid, rt in runtimes.items():
            coord.stored_state.irrigation_zones[zid] = rt.result.state
        # Return naive wakeup to prove sync_stored_state normalizes it to UTC.
        return runtimes, datetime(2026, 6, 15, 12, 0, 10)

    captured_hints: list[Any] = []

    def _capture_hints(_snap: Any, res: TickResult, zones: list[Any]) -> TickResult:
        captured_hints.extend(zones)
        return res

    with (
        patch.object(tick_mod, "evaluate_all_irrigation_zones", side_effect=_fake_eval_zones),
        patch.object(tick_mod, "apply_irrigation_action_hints", side_effect=_capture_hints),
    ):
        outcome = sync_stored_state(
            coord.as_coord(),
            inp_lung_leak,
            _make_result(),
            needs_immediate_save=False,
        )

    assert seen_leak_flags == [True]
    assert outcome.needs_immediate_save is True
    assert outcome.next_irr_wakeup == datetime(2026, 6, 15, 12, 0, 10, tzinfo=UTC)
    by_id = {z.zone_id: z for z in captured_hints}
    assert by_id["z_locked"].needs_manual_watering is True
    assert by_id["z_locked"].vwc_deficit_pct == 10.0
    assert by_id["z_no_act"].needs_manual_watering is True
    assert by_id["z_no_act"].vwc_deficit_pct == 100.0
    assert by_id["z_nan"].needs_manual_watering is False
    assert by_id["z_nan"].vwc_deficit_pct == 0.0
    assert by_id["z_inf_band"].needs_manual_watering is False
    assert by_id["z_inf_band"].vwc_deficit_pct == 0.0
    assert by_id["z_auto_dry"].needs_manual_watering is False
    assert by_id["z_auto_dry"].vwc_deficit_pct == 4.6
    assert dict(outcome.result.counters.daily_irrigation_seconds) == {
        "z_auto_dry": 22.5,
        "z_inf_band": 0.0,
        "z_locked": 0.0,
        "z_nan": 15.0,
        "z_no_act": 0.0,
    }

    # 2) Unchanged irrigation zones + stale water_manually hint still invokes hint reconciliation.
    stale_hint = ActionHint(code="water_manually", severity="info", target_zone=ZoneKind.GROWBOX)
    inp_clean = _make_inputs(growbox_leak=False, lung_env=None)
    with (
        patch.object(tick_mod, "evaluate_all_irrigation_zones", return_value=({}, None)),
        patch.object(
            tick_mod,
            "apply_irrigation_action_hints",
            side_effect=lambda _s, r, _z: replace(r, action_hints=()),
        ) as spy_hints,
    ):
        outcome2 = sync_stored_state(
            coord.as_coord(),
            inp_clean,
            _make_result(action_hints=(stale_hint,)),
            needs_immediate_save=False,
        )
    assert spy_hints.call_count == 1
    assert outcome2.result.action_hints == ()

    # 3) Existing zones with identical state do not force needs_immediate_save; ADVISOR forces manual hint.
    z_same = _make_zone_runtime(
        "z_same", vwc=30.0, band=RangeBand(40.0, 55.0), daily_runtime_seconds=10.0
    )
    coord.stored_state.irrigation_zones = {"z_same": z_same.result.state}
    coord.stored_state.operating_mode = OperatingMode.ADVISOR
    advisor_hints: list[Any] = []

    def _capture_advisor_hints(_snap: Any, res: TickResult, zones: list[Any]) -> TickResult:
        advisor_hints.extend(zones)
        return res

    with (
        patch.object(
            tick_mod, "evaluate_all_irrigation_zones", return_value=({"z_same": z_same}, None)
        ),
        patch.object(
            tick_mod,
            "apply_irrigation_action_hints",
            side_effect=_capture_advisor_hints,
        ),
    ):
        outcome3 = sync_stored_state(
            coord.as_coord(),
            inp_clean,
            _make_result(),
            needs_immediate_save=False,
        )
    assert outcome3.needs_immediate_save is False
    assert advisor_hints[0].needs_manual_watering is True
    assert advisor_hints[0].vwc_deficit_pct == 10.0


def test_sync_stored_state_standalone_power_and_numeric_overflow_hardening(
    hass: HomeAssistant,
) -> None:
    """Verify standalone power clamping, negative/non-finite rejection, and overflow safety."""
    coord = _FakeCoordinator(hass)
    base_energy = EnergyCounters(
        energy_kwh_current_run=1.0,
        lifetime_energy_kwh=5.0,
        phase_energy_kwh=0.5,
        phase_energy_hours=2.0,
        role_energy_kwh=(
            ("grow_light", 0.4),
            ("", 1.0),
            ("corrupt_nan", float("nan")),
            ("corrupt_zero", 0.0),
        ),
    )

    # 1) Valid positive standalone reading adds to 'other', run/lifetime/phase kWh & phase hours.
    inp = _make_inputs(dt_seconds=360.0, counters=PersistentCounters(energy=base_energy))
    res = _make_result(counters=PersistentCounters(last_tick_utc=_NOW, energy=base_energy))
    with patch.object(tick_mod, "read_standalone_power_watts_optional", return_value=200.0):
        out = sync_stored_state(coord.as_coord(), inp, res, needs_immediate_save=False)
    e = out.result.counters.energy
    # 200 W * 0.1 h / 1000 = 0.02 kWh
    assert e.energy_kwh_current_run == pytest.approx(1.02)
    assert e.lifetime_energy_kwh == pytest.approx(5.02)
    assert e.phase_energy_kwh == pytest.approx(0.52)
    assert e.phase_energy_hours == pytest.approx(2.1)
    assert dict(e.role_energy_kwh) == {"grow_light": 0.4, "other": 0.02}

    # 2) 0 W dark reading advances phase_energy_hours only if no actuator already credited it.
    with patch.object(tick_mod, "read_standalone_power_watts_optional", return_value=0.0):
        out_zero = sync_stored_state(coord.as_coord(), inp, res, needs_immediate_save=False)
    assert out_zero.result.counters.energy.energy_kwh_current_run == pytest.approx(1.0)
    assert out_zero.result.counters.energy.phase_energy_hours == pytest.approx(2.1)

    res_already_credited = _make_result(
        counters=PersistentCounters(
            last_tick_utc=_NOW,
            energy=replace(base_energy, phase_energy_hours=2.1),
        )
    )
    with patch.object(tick_mod, "read_standalone_power_watts_optional", return_value=0.0):
        out_no_double = sync_stored_state(
            coord.as_coord(), inp, res_already_credited, needs_immediate_save=False
        )
    assert out_no_double.result.counters.energy.phase_energy_hours == pytest.approx(2.1)

    # 3) Negative, NaN, Inf, and bool standalone watts never decrement energy or advance hours.
    for bad_watts in (-250.0, float("nan"), float("inf"), float("-inf"), True, None):
        with patch.object(tick_mod, "read_standalone_power_watts_optional", return_value=bad_watts):
            out_bad = sync_stored_state(coord.as_coord(), inp, res, needs_immediate_save=False)
        eb = out_bad.result.counters.energy
        assert eb.energy_kwh_current_run == pytest.approx(1.0)
        assert eb.lifetime_energy_kwh == pytest.approx(5.0)
        assert eb.phase_energy_kwh == pytest.approx(0.5)
        assert eb.phase_energy_hours == pytest.approx(2.0)

    # 4) Tiny extra_kwh rounding to 0.0 drops the 'other' role bucket cleanly.
    inp_tiny = _make_inputs(dt_seconds=1.0, counters=PersistentCounters(energy=EnergyCounters()))
    res_tiny = _make_result(
        counters=PersistentCounters(last_tick_utc=_NOW, energy=EnergyCounters())
    )
    with patch.object(tick_mod, "read_standalone_power_watts_optional", return_value=0.001):
        out_tiny = sync_stored_state(
            coord.as_coord(), inp_tiny, res_tiny, needs_immediate_save=False
        )
    assert out_tiny.result.counters.energy.role_energy_kwh == ()

    # 5) Float overflow at sys.float_info.max clamps safely instead of emitting inf.
    mx = sys.float_info.max
    huge_energy = EnergyCounters(
        energy_kwh_current_run=mx,
        lifetime_energy_kwh=mx,
        phase_energy_kwh=mx,
        phase_energy_hours=1.0,
        role_energy_kwh=(("other", mx),),
    )
    inp_huge = _make_inputs(dt_seconds=9999.0, counters=PersistentCounters(energy=huge_energy))
    res_huge = _make_result(counters=PersistentCounters(last_tick_utc=_NOW, energy=huge_energy))
    with patch.object(tick_mod, "read_standalone_power_watts_optional", return_value=1e308):
        out_huge = sync_stored_state(
            coord.as_coord(), inp_huge, res_huge, needs_immediate_save=False
        )
    eh = out_huge.result.counters.energy
    assert eh.energy_kwh_current_run == mx
    assert eh.lifetime_energy_kwh == mx
    assert eh.phase_energy_kwh == mx
    assert dict(eh.role_energy_kwh)["other"] == mx
    # dt_seconds=9999.0 clamped to 600.0s (1/6 h = 0.1667 h)
    assert eh.phase_energy_hours == pytest.approx(1.1667)

    # 6) Non-finite / negative dt_seconds and NaN prior counters sanitize cleanly to 0.0.
    corrupt_energy = EnergyCounters(
        energy_kwh_current_run=float("nan"),
        lifetime_energy_kwh=-10.0,
        phase_energy_kwh=float("inf"),
        phase_energy_hours=float("nan"),
    )
    inp_nan_dt = _make_inputs(
        dt_seconds=float("nan"), counters=PersistentCounters(energy=corrupt_energy)
    )
    res_corrupt = _make_result(
        counters=PersistentCounters(last_tick_utc=_NOW, energy=corrupt_energy)
    )
    with patch.object(tick_mod, "read_standalone_power_watts_optional", return_value=100.0):
        out_nan = sync_stored_state(
            coord.as_coord(), inp_nan_dt, res_corrupt, needs_immediate_save=False
        )
    ec = out_nan.result.counters.energy
    assert ec.energy_kwh_current_run == 0.0
    assert ec.lifetime_energy_kwh == 0.0
    assert ec.phase_energy_kwh == 0.0
    assert ec.phase_energy_hours == 0.0


def test_sync_stored_state_shift_holds_exclusions_timers_and_harvest_latch(
    hass: HomeAssistant,
) -> None:
    """Verify lights-on shift, holds/exclusions, pause/inspection auto-cancel, and harvest latch."""
    coord = _FakeCoordinator(hass, room_key="room_a", phase=GrowthPhase.LATE_FLOWER)

    # 1) Lights-on shift step change & completion syncs entry time, emits lifecycle, passes latch_cfg.
    prev_shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(6, 30),
        target_time=time(7, 0),
        max_minutes_per_day=30,
        step_direction=1,
        next_step_at_utc=_NOW,
        total_steps=2,
        completed_steps=1,
    )
    coord.stored_state.counters = PersistentCounters(lights_on_shift=prev_shift)
    coord.stored_state.harvest_ready_marked = True
    seen_latch_cfgs: list[ControllerConfig] = []

    def _eval_harvest(
        _c: Any,
        *,
        now_utc: datetime,
        local_dt: datetime,
        cfg: ControllerConfig,
        targets: Any,
        counters: Any,
        lung_env: Any,
        lung_metrics: Any,
    ) -> HarvestReadinessEvaluation:
        del now_utc, local_dt, targets, counters, lung_env, lung_metrics
        seen_latch_cfgs.append(cfg)
        # Return naive window_end_utc to verify UTC normalization on latch write.
        return _make_harvest_eval(eligible=True, window_end_utc=datetime(2026, 6, 15, 13, 0))

    # Also test hold change, expired exclusion debouncer forget, and expired naive maintenance pause.
    coord.override_tracker.restore_holds({"fan.exh": _NOW + timedelta(minutes=20)}, now_utc=_NOW)
    coord.stored_state.excluded_actuators = {"fan.old_excl": _NOW - timedelta(minutes=5)}
    coord.activity.debouncer.record_logged_command(
        ActuatorCommand(
            actuator_id="fan.old_excl",
            role=ActuatorRole.EXHAUST_FAN,
            turn_on=True,
            level_pct=50.0,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="cooling",
        )
    )
    coord.stored_state.maintenance_pause_until = datetime(2026, 6, 15, 11, 55)

    inp_shift = _make_inputs(phase=GrowthPhase.LATE_FLOWER, is_lights_on=True)
    res_shift = _make_result(
        counters=PersistentCounters(last_tick_utc=_NOW, lights_on_shift=None),
        completed_lights_on_time=time(7, 0),
    )
    with patch.object(
        tick_mod, "evaluate_coordinator_harvest_readiness", side_effect=_eval_harvest
    ):
        out_shift = sync_stored_state(
            coord.as_coord(), inp_shift, res_shift, needs_immediate_save=False
        )

    assert out_shift.lights_on_shift_changed is True
    assert out_shift.needs_immediate_save is True
    assert coord.synced_lights_on_times == [time(7, 0)]
    assert any(ev["kind"] == "lights_on_shift_completed" for ev in coord.lifecycle_events)
    assert any(ev["kind"] == "harvest_slot_open" for ev in coord.lifecycle_events)
    assert seen_latch_cfgs[0].lights_on_time == time(7, 0)
    assert coord.stored_state.harvest_slot_fired_at == _NOW
    assert coord.stored_state.harvest_slot_active_window_end == datetime(
        2026, 6, 15, 13, 0, tzinfo=UTC
    )
    assert coord.stored_state.maintenance_pause_until is None
    assert "fan.exh" in coord.stored_state.manual_holds
    assert coord.stored_state.excluded_actuators == {}
    # Expired exclusion was forgotten from the debouncer.
    assert coord.activity.debouncer.will_log_command(
        ActuatorCommand(
            actuator_id="fan.old_excl",
            role=ActuatorRole.EXHAUST_FAN,
            turn_on=True,
            level_pct=50.0,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="cooling",
        )
    )

    # 2) One-shot harvest latch does not re-fire; expired mixed-offset window clears cleanly.
    coord.lifecycle_events.clear()
    coord.stored_state.harvest_slot_active_window_end = datetime(
        2026, 6, 15, 13, 59, tzinfo=_PLUS_2
    )
    with patch.object(
        tick_mod,
        "evaluate_coordinator_harvest_readiness",
        return_value=_make_harvest_eval(eligible=True, window_end_utc=_NOW + timedelta(hours=1)),
    ):
        out_expire = sync_stored_state(
            coord.as_coord(), inp_shift, _make_result(), needs_immediate_save=False
        )
    assert out_expire.needs_immediate_save is True
    assert coord.stored_state.harvest_slot_active_window_end is None
    assert coord.lifecycle_events == []

    # 3) Eligible harvest eval with already-elapsed window_end does not latch.
    coord.stored_state.harvest_slot_fired_at = None
    with patch.object(
        tick_mod,
        "evaluate_coordinator_harvest_readiness",
        return_value=_make_harvest_eval(eligible=True, window_end_utc=_NOW),
    ):
        sync_stored_state(coord.as_coord(), inp_shift, _make_result(), needs_immediate_save=False)
    assert coord.stored_state.harvest_slot_fired_at is None
    assert coord.stored_state.harvest_slot_active_window_end is None

    # 3b) Lights-on shift intermediate step marks changed & needs save without completing.
    coord.stored_state.harvest_ready_marked = False
    coord.lifecycle_events.clear()
    coord.synced_lights_on_times.clear()
    step_shift = replace(prev_shift, current_time=time(6, 45), completed_steps=2)
    coord.stored_state.counters = PersistentCounters(lights_on_shift=prev_shift)
    out_step = sync_stored_state(
        coord.as_coord(),
        _make_inputs(phase=GrowthPhase.EARLY_VEG, is_lights_on=True),
        _make_result(counters=PersistentCounters(last_tick_utc=_NOW, lights_on_shift=step_shift)),
        needs_immediate_save=False,
    )
    assert out_step.lights_on_shift_changed is True
    assert out_step.needs_immediate_save is True
    assert coord.synced_lights_on_times == []
    assert coord.lifecycle_events == []

    # 4) Inspection light stays active in STANDBY and AUTOPILOT day, but auto-cancels on:
    #    expiry (naive/mixed), ADVISOR mode, guarded dark period, tent leak, lung leak, thermal latch.
    coord.stored_state.harvest_ready_marked = False
    future_naive = datetime(2026, 6, 15, 12, 10)
    coord.stored_state.operating_mode = OperatingMode.STANDBY
    coord.stored_state.inspection_light_until = future_naive
    coord.stored_state.maintenance_pause_until = future_naive
    inp_day = _make_inputs(
        phase=GrowthPhase.DRYING,
        operating_mode=OperatingMode.STANDBY,
        is_lights_on=False,
    )
    sync_stored_state(coord.as_coord(), inp_day, _make_result(), needs_immediate_save=False)
    assert coord.stored_state.inspection_light_until == future_naive
    assert coord.stored_state.maintenance_pause_until == future_naive

    # ADVISOR auto-cancels lingering inspection_light_until
    coord.stored_state.operating_mode = OperatingMode.ADVISOR
    out_adv = sync_stored_state(
        coord.as_coord(),
        _make_inputs(operating_mode=OperatingMode.ADVISOR),
        _make_result(),
        needs_immediate_save=False,
    )
    assert out_adv.needs_immediate_save is True
    assert coord.stored_state.inspection_light_until is None

    # Tent leak auto-cancels inspection_light_until
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
    coord.stored_state.inspection_light_until = _NOW + timedelta(minutes=8)
    sync_stored_state(
        coord.as_coord(),
        _make_inputs(growbox_leak=True),
        _make_result(),
        needs_immediate_save=False,
    )
    assert coord.stored_state.inspection_light_until is None

    # Lung-room leak auto-cancels inspection_light_until
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
    coord.stored_state.inspection_light_until = _NOW + timedelta(minutes=8)
    sync_stored_state(
        coord.as_coord(),
        _make_inputs(lung_env=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0, leak_detected=True)),
        _make_result(),
        needs_immediate_save=False,
    )
    assert coord.stored_state.inspection_light_until is None

    # Guarded flowering dark period auto-cancels inspection_light_until
    coord.stored_state.inspection_light_until = _NOW + timedelta(minutes=8)
    sync_stored_state(
        coord.as_coord(),
        _make_inputs(phase=GrowthPhase.LATE_FLOWER, is_lights_on=False),
        _make_result(),
        needs_immediate_save=False,
    )
    assert coord.stored_state.inspection_light_until is None

    # Thermal shutoff latch auto-cancels inspection_light_until
    coord.stored_state.inspection_light_until = _NOW + timedelta(minutes=8)
    sync_stored_state(
        coord.as_coord(),
        _make_inputs(phase=GrowthPhase.EARLY_VEG, is_lights_on=True),
        _make_result(counters=PersistentCounters(last_tick_utc=_NOW, thermal_shutoff_latched=True)),
        needs_immediate_save=False,
    )
    assert coord.stored_state.inspection_light_until is None

    # Expired mixed-offset inspection_light_until clears cleanly
    coord.stored_state.inspection_light_until = datetime(2026, 6, 15, 13, 59, tzinfo=_PLUS_2)
    sync_stored_state(
        coord.as_coord(),
        _make_inputs(phase=GrowthPhase.EARLY_VEG, is_lights_on=True),
        _make_result(),
        needs_immediate_save=False,
    )
    assert coord.stored_state.inspection_light_until is None


async def test_commit_tick_persistence_errors_hold_audit_and_unload_gates(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify commit_tick I/O error fallback, pre-clear hold audit order, snapshots, and unload."""
    # 1) Unloading at entry is a complete no-op.
    store1 = _FakeStore()
    coord1 = _FakeCoordinator(hass, store=store1, is_unloading=True)
    inp = _make_inputs()
    sync_immediate = StateSyncOutcome(
        result=_make_result(),
        irrigation_runtimes={},
        next_irr_wakeup=None,
        prev_zone_states={},
        needs_immediate_save=True,
    )
    await commit_tick(coord1.as_coord(), inp, sync_immediate)
    assert store1.immediate_saves == 0
    assert store1.delayed_saves == 0

    # 2) Pre-dispatch OSError falls back to delayed save AND still dispatches P0/P1 commands,
    #    emits pre-clear manual_hold audit BEFORE syncing post_holds, and survives post-save error.
    captured: list[Event[dict[str, Any]]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        captured.append(event)

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    try:
        store2 = _FakeStore(fail_immediate=OSError("disk full"))
        coord2 = _FakeCoordinator(hass, store=store2)
        fan_adapter = _FakeAdapter(
            hass,
            "fan.emg_exh",
            role=ActuatorRole.EXHAUST_FAN,
            override_tracker=coord2.override_tracker,
        )
        coord2.adapters["fan.emg_exh"] = fan_adapter
        future_hold = _NOW + timedelta(minutes=25)
        coord2.override_tracker.restore_holds({"fan.emg_exh": future_hold}, now_utc=_NOW)
        coord2.stored_state.manual_holds = {"fan.emg_exh": future_hold}

        p1_cmd = ActuatorCommand(
            actuator_id="fan.emg_exh",
            role=ActuatorRole.EXHAUST_FAN,
            turn_on=True,
            level_pct=100.0,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            reason_key="mold_guard_purge",
        )
        sync_p1 = StateSyncOutcome(
            result=_make_result(commands=(p1_cmd,)),
            irrigation_runtimes={},
            next_irr_wakeup=None,
            prev_zone_states={},
            needs_immediate_save=True,
        )
        with (
            caplog.at_level(logging.WARNING),
            patch.object(tick_mod, "has_due_scheduled_snapshot", return_value=True),
        ):
            await commit_tick(coord2.as_coord(), inp, sync_p1)
        await hass.async_block_till_done()

        # Both pre-dispatch and post-dispatch saves attempted and fell back to delayed save.
        assert store2.immediate_saves == 2
        assert store2.delayed_saves == 2
        # P1 command still dispatched despite storage failure and cleared the manual hold.
        assert len(fan_adapter.dispatched) == 1
        assert coord2.stored_state.manual_holds == {}
        assert "fan.emg_exh" not in coord2.activity.logged_manual_holds
        # Audit event for the newly latched manual hold fired before post_holds cleared it.
        assert any(e.data.get("kind") == "manual_hold" for e in captured)
        # Due scheduled snapshot was queued after dispatch.
        assert len(coord2.queued_snapshots) == 1
        assert "pre-dispatch" in caplog.text
        assert "post-dispatch holds" in caplog.text
    finally:
        unsub()

    # 3) Delayed save path (needs_immediate_save=False) + HomeAssistantError on post-save.
    store3 = _FakeStore()
    coord3 = _FakeCoordinator(hass, store=store3)
    sync_delayed = StateSyncOutcome(
        result=_make_result(),
        irrigation_runtimes={},
        next_irr_wakeup=None,
        prev_zone_states={},
        needs_immediate_save=False,
    )
    with patch.object(tick_mod, "has_due_scheduled_snapshot", return_value=False):
        await commit_tick(coord3.as_coord(), inp, sync_delayed)
    assert store3.immediate_saves == 0
    assert store3.delayed_saves == 1
    assert coord3.queued_snapshots == []

    # 4) Unloading flips during pre-dispatch save (both failing and succeeding).
    store4 = _FakeStore(fail_immediate=HomeAssistantError("ha io error"))
    coord4 = _FakeCoordinator(hass, store=store4)
    store4.on_immediate_save = lambda: setattr(coord4, "is_unloading", True)
    with patch.object(tick_mod, "async_dispatch_tick_commands", new_callable=AsyncMock) as spy_disp:
        await commit_tick(coord4.as_coord(), inp, sync_immediate)
    assert store4.delayed_saves == 0
    assert spy_disp.call_count == 0

    # 5) Unloading flips during async_dispatch_tick_commands -> skips activity & post-holds.
    store5 = _FakeStore()
    coord5 = _FakeCoordinator(hass, store=store5)

    async def _unload_on_dispatch(*_a: Any, **_kw: Any) -> None:
        coord5.is_unloading = True

    with (
        patch.object(tick_mod, "async_dispatch_tick_commands", side_effect=_unload_on_dispatch),
        patch.object(tick_mod, "emit_safety_and_hold_activities") as spy_act,
    ):
        await commit_tick(coord5.as_coord(), inp, sync_immediate)
    assert spy_act.call_count == 0

    # 6) Unloading flips during post-dispatch holds save -> skips snapshot queuing.
    store6 = _FakeStore()
    coord6 = _FakeCoordinator(hass, store=store6)
    coord6.stored_state.manual_holds = {"fan.a": _NOW + timedelta(minutes=10)}
    save_calls = 0

    def _unload_on_second_save() -> None:
        nonlocal save_calls
        save_calls += 1
        if save_calls == 2:
            coord6.is_unloading = True

    store6.on_immediate_save = _unload_on_second_save
    with (
        patch.object(tick_mod, "async_dispatch_tick_commands", new_callable=AsyncMock),
        patch.object(tick_mod, "has_due_scheduled_snapshot", return_value=True) as spy_snap,
    ):
        await commit_tick(coord6.as_coord(), inp, sync_immediate)
    assert save_calls == 2
    assert spy_snap.call_count == 0
    assert coord6.queued_snapshots == []

    # 7) asyncio.CancelledError during async_save propagates cleanly (never swallowed).
    store_cancel = _FakeStore(fail_immediate=asyncio.CancelledError())
    coord_cancel = _FakeCoordinator(hass, store=store_cancel)
    with pytest.raises(asyncio.CancelledError):
        await commit_tick(coord_cancel.as_coord(), inp, sync_immediate)
    assert store_cancel.delayed_saves == 0


def test_publish_tick_wakeups_grace_immutability_and_unload(hass: HomeAssistant) -> None:
    """Verify sub-tick wakeup selection, startup grace gating, immutable mappings, and unload."""
    arbiter = _FakeArbiter(
        room_holds={"switch.dehum": _NOW + timedelta(minutes=10)},
        room_exclusions={"fan.kwl": None},
        power_faults=("switch.dehum",),
    )
    coord = _FakeCoordinator(hass, arbiter=arbiter, room_key="room_a", in_grace=False)
    inp = _make_inputs(temp_degraded=True)

    # 1) Both wakeups earlier than default_next (naive & +02:00 mixed) -> earliest UTC wins.
    contact_12s = datetime(2026, 6, 15, 12, 0, 12)  # naive -> 12:00:12Z
    irr_5s = datetime(2026, 6, 15, 14, 0, 5, tzinfo=_PLUS_2)  # +02:00 -> 12:00:05Z
    sync_both = StateSyncOutcome(
        result=_make_result(next_wakeup_utc=contact_12s),
        irrigation_runtimes={},
        next_irr_wakeup=irr_5s,
        prev_zone_states={},
        needs_immediate_save=False,
        lights_on_shift_changed=True,
    )
    with (
        patch.object(tick_mod, "sync_coordinator_repairs") as spy_repairs,
        patch.object(tick_mod, "async_notify_frontend_update") as spy_notify,
    ):
        data = publish_tick(coord.as_coord(), inp, sync_both, None)

    assert coord.scheduled_wakeups[-1] == datetime(2026, 6, 15, 12, 0, 5, tzinfo=UTC)
    assert data.sensor_degraded is True
    assert data.in_startup_grace is False
    assert data.room_power_fault_entities == ("switch.dehum",)
    assert isinstance(data.room_manual_holds, MappingProxyType)
    assert isinstance(data.room_exclusions, MappingProxyType)
    assert spy_repairs.call_count == 1
    spy_notify.assert_called_once_with(hass, entry_id=coord.entry.entry_id, topic="config")

    # 2) Neither wakeup earlier than default_next -> schedules None; no shift -> no frontend notify.
    late_wakeup = _NOW + timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS + 10)
    sync_none = StateSyncOutcome(
        result=_make_result(next_wakeup_utc=late_wakeup),
        irrigation_runtimes={},
        next_irr_wakeup=None,
        prev_zone_states={},
        needs_immediate_save=False,
        lights_on_shift_changed=False,
    )
    with (
        patch.object(tick_mod, "sync_coordinator_repairs") as spy_repairs,
        patch.object(tick_mod, "async_notify_frontend_update") as spy_notify,
    ):
        publish_tick(coord.as_coord(), inp, sync_none, None)
    assert coord.scheduled_wakeups[-1] is None
    assert spy_repairs.call_count == 1
    assert spy_notify.call_count == 0

    # 2b) Contact wakeup earlier than irrigation wakeup picks contact wakeup.
    sync_contact_first = StateSyncOutcome(
        result=_make_result(next_wakeup_utc=_NOW + timedelta(seconds=3)),
        irrigation_runtimes={},
        next_irr_wakeup=_NOW + timedelta(seconds=14),
        prev_zone_states={},
        needs_immediate_save=False,
    )
    with patch.object(tick_mod, "sync_coordinator_repairs"):
        publish_tick(coord.as_coord(), inp, sync_contact_first, None)
    assert coord.scheduled_wakeups[-1] == _NOW + timedelta(seconds=3)

    # 3) Startup grace suppresses room_power_fault_entities; unloading suppresses wakeup & repairs.
    coord_grace_unload = _FakeCoordinator(
        hass, arbiter=arbiter, room_key="room_a", in_grace=True, is_unloading=True
    )
    inp_grace = replace(inp, snapshot=replace(inp.snapshot, in_startup_grace=True))
    prior_calls = arbiter.power_fault_calls
    with (
        patch.object(tick_mod, "sync_coordinator_repairs") as spy_repairs,
        patch.object(tick_mod, "async_notify_frontend_update") as spy_notify,
    ):
        data_ul = publish_tick(coord_grace_unload.as_coord(), inp_grace, sync_both, None)
    assert coord_grace_unload.scheduled_wakeups[-1] is None
    assert data_ul.in_startup_grace is True
    assert data_ul.room_power_fault_entities == ()
    assert arbiter.power_fault_calls == prior_calls
    assert spy_repairs.call_count == 0
    assert spy_notify.call_count == 0


async def test_async_execute_tick_full_pipeline_and_unload_abort(hass: HomeAssistant) -> None:
    """Verify full async_execute_tick happy path and mid-tick / pre-entry unload aborts."""
    hass.states.async_set("sensor.tick_t", "24.5")
    hass.states.async_set("sensor.tick_h", "55.0")

    # 1) Full happy-path tick with midnight rollover.
    store = _FakeStore()
    coord = _FakeCoordinator(hass, store=store)
    coord.stored_state.daily_budget_date = "2026-06-14"
    with (
        patch("custom_components.kraut_control.coordinator.tick.dt_util.utcnow", return_value=_NOW),
        patch.object(tick_mod, "sync_coordinator_repairs"),
    ):
        data = await async_execute_tick(coord.as_coord())
    assert data.snapshot.now_utc == _NOW
    assert coord.stored_state.daily_budget_date == "2026-06-15"
    assert store.immediate_saves == 1

    # 2) Unload flips True during arbitrate_lung_room -> skips sync_stored_state & commit_tick.
    store2 = _FakeStore()
    coord2 = _FakeCoordinator(hass, store=store2, room_key="room_a")
    coord2.domain_arbiter = _FakeArbiter(
        on_update_demand=lambda: setattr(coord2, "is_unloading", True),
    )
    with (
        patch("custom_components.kraut_control.coordinator.tick.dt_util.utcnow", return_value=_NOW),
        patch.object(tick_mod, "sync_stored_state") as spy_sync,
        patch.object(tick_mod, "commit_tick", new_callable=AsyncMock) as spy_commit,
    ):
        data2 = await async_execute_tick(coord2.as_coord())
    assert spy_sync.call_count == 0
    assert spy_commit.call_count == 0
    assert data2.irrigation_zones == {}
    assert coord2.scheduled_wakeups[-1] is None

    # 3) Already unloading on entry -> skips daily rollover, room arbitration, sync, and commit.
    coord3 = _FakeCoordinator(hass, room_key="room_a", is_unloading=True)
    coord3.stored_state.daily_budget_date = "2026-06-14"
    with (
        patch("custom_components.kraut_control.coordinator.tick.dt_util.utcnow", return_value=_NOW),
        patch.object(tick_mod, "sync_stored_state") as spy_sync,
        patch.object(tick_mod, "commit_tick", new_callable=AsyncMock) as spy_commit,
    ):
        await async_execute_tick(coord3.as_coord())
    assert coord3.stored_state.daily_budget_date == "2026-06-14"
    assert spy_sync.call_count == 0
    assert spy_commit.call_count == 0


def test_publish_tick_marks_sensor_degraded_on_lung_room_channel_degradation(
    hass: HomeAssistant,
) -> None:
    """publish_tick propagates degraded Lung-Room temperature or humidity channels to sensor_degraded."""
    coord = _FakeCoordinator(hass, room_key="room_a", in_grace=False)
    sync = StateSyncOutcome(
        result=_make_result(),
        irrigation_runtimes={},
        next_irr_wakeup=None,
        prev_zone_states={},
        needs_immediate_save=False,
    )

    base_inp = _make_inputs(temp_degraded=False)
    assert base_inp.temp_res.degraded is False
    assert base_inp.rh_res.degraded is False

    inp_lung_temp_deg = replace(
        base_inp,
        lung_temp_res=FusedChannelResult(
            value=None, rejected_outlier_ids=("sensor.rt",), degraded=True
        ),
        lung_rh_res=FusedChannelResult(
            value=50.0, active_sensor_ids=("sensor.rh",), degraded=False
        ),
    )
    with patch.object(tick_mod, "sync_coordinator_repairs"):
        data_temp = publish_tick(coord.as_coord(), inp_lung_temp_deg, sync, None)
    assert data_temp.sensor_degraded is True

    inp_lung_rh_deg = replace(
        base_inp,
        lung_temp_res=FusedChannelResult(
            value=21.0, active_sensor_ids=("sensor.rt",), degraded=False
        ),
        lung_rh_res=FusedChannelResult(
            value=50.0,
            active_sensor_ids=("sensor.rh1", "sensor.rh2"),
            probe_spread_detected=True,
            degraded=True,
        ),
    )
    with patch.object(tick_mod, "sync_coordinator_repairs"):
        data_rh = publish_tick(coord.as_coord(), inp_lung_rh_deg, sync, None)
    assert data_rh.sensor_degraded is True

    inp_all_healthy = replace(
        base_inp,
        lung_temp_res=FusedChannelResult(
            value=21.0, active_sensor_ids=("sensor.rt",), degraded=False
        ),
        lung_rh_res=FusedChannelResult(
            value=50.0, active_sensor_ids=("sensor.rh",), degraded=False
        ),
    )
    with patch.object(tick_mod, "sync_coordinator_repairs"):
        data_ok = publish_tick(coord.as_coord(), inp_all_healthy, sync, None)
    assert data_ok.sensor_degraded is False


def test_read_tick_inputs_excludes_blocked_and_unavailable_lung_room_cooler(
    hass: HomeAssistant,
) -> None:
    """read_tick_inputs sets lung_room_has_cooler=False when room cooler is excluded or unavailable."""
    # Active cooler -> True
    coord_ok = _FakeCoordinator(
        hass,
        room_key="room_a",
        arbiter=_FakeArbiter(targets=SharedLungRoomTargets(cooler_id="climate.room_ac")),
    )
    inp_ok = read_tick_inputs(coord_ok.as_coord(), now_utc=_NOW, local_dt=_NOW)
    assert inp_ok.snapshot.lung_room_has_cooler is True

    # Excluded cooler -> False
    coord_excl = _FakeCoordinator(
        hass,
        room_key="room_a",
        arbiter=_FakeArbiter(
            targets=SharedLungRoomTargets(cooler_id="climate.room_ac"),
            room_exclusions={"climate.room_ac": None},
        ),
    )
    inp_excl = read_tick_inputs(coord_excl.as_coord(), now_utc=_NOW, local_dt=_NOW)
    assert inp_excl.snapshot.lung_room_has_cooler is False

    # Unavailable cooler -> False
    coord_unavail = _FakeCoordinator(
        hass,
        room_key="room_a",
        arbiter=_FakeArbiter(
            targets=SharedLungRoomTargets(cooler_id="climate.room_ac"),
            unavail_ids=frozenset({"climate.room_ac"}),
        ),
    )
    inp_unavail = read_tick_inputs(coord_unavail.as_coord(), now_utc=_NOW, local_dt=_NOW)
    assert inp_unavail.snapshot.lung_room_has_cooler is False

    # Fallback adapter scan when room_targets is None still respects blocked_room_ids
    cooler_adapter = _FakeAdapter(hass, "climate.room_ac", role=ActuatorRole.COOLER)
    arbiter_fb = _FakeArbiter(
        targets=None,
        unavail_ids=frozenset({"climate.room_ac"}),
    )
    coord_fallback = _FakeCoordinator(
        hass,
        room_key="room_a",
        arbiter=arbiter_fb,
    )
    setattr(coord_fallback, "room_adapters", {"climate.room_ac": cooler_adapter})
    inp_fb_blocked = read_tick_inputs(coord_fallback.as_coord(), now_utc=_NOW, local_dt=_NOW)
    assert inp_fb_blocked.snapshot.lung_room_has_cooler is False

    arbiter_fb._unavail_ids = frozenset()
    inp_fb_ok = read_tick_inputs(coord_fallback.as_coord(), now_utc=_NOW, local_dt=_NOW)
    assert inp_fb_ok.snapshot.lung_room_has_cooler is True
