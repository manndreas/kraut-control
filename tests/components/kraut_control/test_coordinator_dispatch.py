"""Unit tests for coordinator actuator command deduplication and dispatch."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta, timezone
from typing import TYPE_CHECKING, Any, cast

import pytest
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.activity_log import ActuatorActivityTracker
from custom_components.kraut_control.adapters import (
    AdapterWriteResult,
    HardwareAdapter,
    ManualOverrideTracker,
    WriteGuardConfig,
)
from custom_components.kraut_control.coordinator import dispatch as dispatch_mod
from custom_components.kraut_control.coordinator.dispatch import (
    async_dispatch_irrigation_entry,
    async_dispatch_tent_command,
    async_dispatch_tick_commands,
    select_winning_irrigation_commands,
)
from custom_components.kraut_control.coordinator.irrigation import IrrigationZoneRuntime
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    resolve_effective_targets,
)
from custom_components.kraut_control.identifiers import entry_display_name
from custom_components.kraut_control.persistence import StoredGrowboxState

from ._helpers import make_growbox_entry

if TYPE_CHECKING:
    from custom_components.kraut_control.coordinator import KrautControlCoordinator

_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


class _RecordingAdapter(HardwareAdapter):
    """Configurable deterministic adapter recording dispatches and sibling syncs."""

    def __init__(
        self,
        hass: HomeAssistant,
        actuator_id: str,
        *,
        role: ActuatorRole = ActuatorRole.EXHAUST_FAN,
        watched_entity_ids: tuple[str, ...] | None = None,
        override_tracker: ManualOverrideTracker | None = None,
        write_result: AdapterWriteResult | None = None,
        apply_result_override: AdapterWriteResult | None = None,
        raise_on_apply: BaseException | None = None,
        raise_on_sync: Exception | None = None,
        dispatch_log: list[str] | None = None,
        converged: bool = False,
    ) -> None:
        self._watched = watched_entity_ids if watched_entity_ids is not None else (actuator_id,)
        self._write_result = write_result or AdapterWriteResult(dispatched=True)
        self._apply_result_override = apply_result_override
        self._raise_on_apply = raise_on_apply
        self._raise_on_sync = raise_on_sync
        self._dispatch_log = dispatch_log
        self._converged = converged
        self.dispatched_commands: list[ActuatorCommand] = []
        self.synced_commands: list[ActuatorCommand] = []
        self.seen_now_utc: list[datetime] = []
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
        return self._converged

    async def async_apply(
        self,
        command: ActuatorCommand,
        *,
        now_utc: datetime,
        before_dispatch: Any = None,
    ) -> AdapterWriteResult:
        self.seen_now_utc.append(now_utc)
        if self._raise_on_apply is not None:
            raise self._raise_on_apply
        if self._apply_result_override is not None:
            return self._apply_result_override
        return await super().async_apply(
            command,
            now_utc=now_utc,
            before_dispatch=before_dispatch,
        )

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        self.dispatched_commands.append(command)
        if self._dispatch_log is not None:
            self._dispatch_log.append(
                f"{command.actuator_id}:{command.priority.name}:{'on' if command.turn_on else 'off'}"
            )
        return self._write_result

    def sync_sibling_command(self, command: ActuatorCommand) -> None:
        if self._raise_on_sync is not None:
            raise self._raise_on_sync
        self.synced_commands.append(command)
        super().sync_sibling_command(command)


class _RecordingActivity(ActuatorActivityTracker):
    """Activity tracker recording arguments passed to ``async_apply_tracked_command``."""

    def __init__(self) -> None:
        super().__init__()
        self.calls: list[dict[str, Any]] = []

    async def async_apply_tracked_command(
        self,
        hass: HomeAssistant,
        adapter: HardwareAdapter,
        cmd: ActuatorCommand,
        prev_snap: ActuatorStateSnapshot | None,
        *,
        now_utc: datetime,
        name: str | None,
        entry_id: str | None,
        status_key: str = "status",
        subentry_id: str | None = None,
        detail: str | None = None,
        manual: bool = False,
    ) -> AdapterWriteResult:
        self.calls.append(
            {
                "actuator_id": cmd.actuator_id,
                "reason_key": cmd.reason_key,
                "priority": cmd.priority,
                "turn_on": cmd.turn_on,
                "now_utc": now_utc,
                "prev_snap": prev_snap,
                "name": name,
                "entry_id": entry_id,
                "status_key": status_key,
                "subentry_id": subentry_id,
                "detail": detail,
                "manual": manual,
            }
        )
        return await super().async_apply_tracked_command(
            hass,
            adapter,
            cmd,
            prev_snap,
            now_utc=now_utc,
            name=name,
            entry_id=entry_id,
            status_key=status_key,
            subentry_id=subentry_id,
            detail=detail,
            manual=manual,
        )


class _FakeCoordinator:
    """Minimal coordinator test harness matching the dispatch module contract."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        name: str = "Dispatch Tent",
        operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
        maintenance_pause_until: datetime | None = None,
        adapters: dict[str, HardwareAdapter] | None = None,
        override_tracker: ManualOverrideTracker | None = None,
    ) -> None:
        self.hass = hass
        self.entry = make_growbox_entry(name=name)
        self.stored_state = StoredGrowboxState(
            operating_mode=operating_mode,
            maintenance_pause_until=maintenance_pause_until,
        )
        self.override_tracker = override_tracker or ManualOverrideTracker(hass)
        self.adapters: dict[str, HardwareAdapter] = dict(adapters or {})
        self.activity = _RecordingActivity()

    def growbox_display_name(self) -> str:
        return entry_display_name(self.entry)


def _as_coord(fake: _FakeCoordinator) -> KrautControlCoordinator:
    return cast("KrautControlCoordinator", fake)


def _make_zone_runtime(
    zone_id: str,
    *,
    name: str = "Bed 1",
    actuator_id: str = "valve.bed_1",
    status: IrrigationZoneStatus = IrrigationZoneStatus.IDLE,
    command: ActuatorCommand | None = None,
    locked_status: IrrigationZoneStatus | None = None,
) -> IrrigationZoneRuntime:
    cmd = command or ActuatorCommand(
        actuator_id=actuator_id,
        role=ActuatorRole.IRRIGATION_VALVE,
        turn_on=status in (IrrigationZoneStatus.PULSING, IrrigationZoneStatus.MANUAL_PULSE),
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_irrigation_pulse" if status is IrrigationZoneStatus.PULSING else "idle",
    )
    return IrrigationZoneRuntime(
        config=IrrigationZoneConfig(
            zone_id=zone_id,
            name=name,
            actuator_id=actuator_id,
            mode=IrrigationMode.INTERVAL,
        ),
        telemetry=IrrigationZoneTelemetry(),
        result=IrrigationZoneResult(
            zone_id=zone_id,
            status=status,
            command=cmd,
            state=IrrigationZonePersistentState(locked_status=locked_status),
            target_vwc_band=RangeBand(35.0, 55.0),
        ),
    )


def _make_snapshot(
    *,
    now_utc: datetime = _NOW,
    phase: GrowthPhase = GrowthPhase.EARLY_VEG,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    actuators: tuple[ActuatorStateSnapshot, ...] = (),
) -> TickSnapshot:
    targets = resolve_effective_targets(phase)
    return TickSnapshot(
        now_utc=now_utc,
        local_time=now_utc.time(),
        operating_mode=operating_mode,
        targets=targets,
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=24.0,
            relative_humidity_pct=55.0,
        ),
        actuators=actuators,
        counters=PersistentCounters(),
        config=ControllerConfig(),
    )


def _make_tick_result(
    commands: tuple[ActuatorCommand, ...],
    *,
    now_utc: datetime = _NOW,
    is_lights_on: bool = True,
) -> TickResult:
    return TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=commands,
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=is_lights_on,
    )


def test_module_all_exports() -> None:
    """Verify explicit ``__all__`` exports all public coordinator dispatch helpers."""
    assert set(dispatch_mod.__all__) == {
        "async_dispatch_irrigation_entry",
        "async_dispatch_tent_command",
        "async_dispatch_tick_commands",
        "select_winning_irrigation_commands",
    }


def _resolve_tent_winners(
    coord: _FakeCoordinator,
    commands: tuple[ActuatorCommand, ...],
) -> dict[str, ActuatorCommand]:
    """Run active tent eligibility filtering and entity-winner merging."""
    winners: dict[str, ActuatorCommand] = {}
    dispatch_mod._merge_entity_winners(
        _as_coord(coord),
        dispatch_mod._eligible_tent_commands(_as_coord(coord), commands),
        winners,
    )
    return winners


def test_select_winning_tent_commands_deduplication_and_advisor_filtering(
    hass: HomeAssistant,
) -> None:
    """Verify shared-entity rank resolution, case normalization, and Advisor P0 filtering."""
    heater = _RecordingAdapter(
        hass,
        "climate.hvac",
        role=ActuatorRole.HEATER,
        watched_entity_ids=(" Climate.HVAC ", "   "),
    )
    cooler = _RecordingAdapter(
        hass,
        "cooler:climate.hvac",
        role=ActuatorRole.COOLER,
        watched_entity_ids=("climate.hvac",),
    )
    coord = _FakeCoordinator(
        hass,
        adapters={
            heater.actuator_id: heater,
            cooler.actuator_id: cooler,
        },
    )

    # Unknown adapter is ignored; P3 ON beats P3 idle OFF on the same physical entity.
    unknown_cmd = ActuatorCommand("switch.ghost", ActuatorRole.HEATER, True)
    heat_off = ActuatorCommand(
        "climate.hvac",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    cool_on = ActuatorCommand(
        "cooler:climate.hvac",
        ActuatorRole.COOLER,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_cooling",
    )
    winners = _resolve_tent_winners(coord, (unknown_cmd, heat_off, cool_on))
    assert winners == {"climate.hvac": cool_on}

    # Equal-rank tie preserves first-seen winner; P1 safety cutoff beats P3 ON.
    cool_on_tie = ActuatorCommand(
        "cooler:climate.hvac",
        ActuatorRole.COOLER,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_cooling_second",
    )
    assert _resolve_tent_winners(coord, (cool_on, cool_on_tie)) == {"climate.hvac": cool_on}
    heat_p1_cutoff = ActuatorCommand(
        "climate.hvac",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="over_temp_guard",
    )
    assert _resolve_tent_winners(coord, (cool_on, heat_p1_cutoff)) == {
        "climate.hvac": heat_p1_cutoff
    }

    # In Advisor mode, filter non-P0 and P0 turn-ons BEFORE dedup so a P0 heater cutoff wins
    # on a shared combo HVAC unit instead of being masked by a P0 cooler turn-on.
    coord.stored_state.operating_mode = OperatingMode.ADVISOR
    cool_p0_on = ActuatorCommand(
        "cooler:climate.hvac",
        ActuatorRole.COOLER,
        True,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_cooling",
    )
    heat_p0_off = ActuatorCommand(
        "climate.hvac",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )
    advisor_winners = _resolve_tent_winners(
        coord,
        (cool_p0_on, heat_p1_cutoff, heat_p0_off),
    )
    assert advisor_winners == {"climate.hvac": heat_p0_off}


def test_select_winning_irrigation_commands_modes_and_safety_rules(
    hass: HomeAssistant,
) -> None:
    """Verify irrigation eligibility across Autopilot, Standby, Advisor, and shared pumps."""
    coord = _FakeCoordinator(hass, operating_mode=OperatingMode.AUTOPILOT)

    # Active mode skips blank actuator_id and deduplicates shared pump by command_rank.
    blank_rt = _make_zone_runtime("z_monitor", name="Monitor Only", actuator_id="  ")
    shared_off_cmd = ActuatorCommand(
        "switch.pump",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    shared_on_cmd = ActuatorCommand(
        "switch.pump",
        ActuatorRole.IRRIGATION_VALVE,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_irrigation_pulse",
    )
    # Identical command object referenced twice keeps first-seen zone metadata.
    dup_cmd = ActuatorCommand(
        "valve.dup",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    active_selected = select_winning_irrigation_commands(
        _as_coord(coord),
        {
            "z_monitor": blank_rt,
            "z_idle": _make_zone_runtime(
                "z_idle", name="Idle Bed", actuator_id="switch.pump", command=shared_off_cmd
            ),
            "z_pulse": _make_zone_runtime(
                "z_pulse",
                name="Active Bed",
                actuator_id="switch.pump",
                status=IrrigationZoneStatus.PULSING,
                command=shared_on_cmd,
            ),
            "z_dup_1": _make_zone_runtime(
                "z_dup_1", name="First Dup", actuator_id="valve.dup", command=dup_cmd
            ),
            "z_dup_2": _make_zone_runtime(
                "z_dup_2", name="Second Dup", actuator_id="valve.dup", command=dup_cmd
            ),
        },
        {},
    )
    assert active_selected == [
        (shared_on_cmd, "z_pulse", "Active Bed"),
        (dup_cmd, "z_dup_1", "First Dup"),
    ]

    # Standby mode: allows manual pulses, real pulse-end shutoffs, and safety/lockout cutoffs;
    # ignores idle external pumps, automatic turn-ons, and stray pulse_is_manual without start time.
    coord.stored_state.operating_mode = OperatingMode.STANDBY
    manual_on_cmd = ActuatorCommand(
        "valve.manual",
        ActuatorRole.IRRIGATION_VALVE,
        True,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="manual_water_now_pulse",
    )
    end_pulse_cmd = ActuatorCommand(
        "valve.ending",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="standby",
    )
    stray_manual_off_cmd = ActuatorCommand(
        "valve.stray",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="standby",
    )
    auto_on_cmd = ActuatorCommand(
        "valve.auto_blocked",
        ActuatorRole.IRRIGATION_VALVE,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_irrigation_pulse",
    )
    empty_res_cmd = ActuatorCommand(
        "valve.empty",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="empty_reservoir_lockout",
    )
    leak_unavail_cmd = ActuatorCommand(
        "valve.leak_u",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="leak_sensor_unavailable",
    )
    idle_ext_cmd = ActuatorCommand(
        "valve.ext",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="standby",
    )
    runtimes = {
        "z_manual": _make_zone_runtime(
            "z_manual",
            name="Manual",
            actuator_id="valve.manual",
            status=IrrigationZoneStatus.MANUAL_PULSE,
            command=manual_on_cmd,
        ),
        "z_ending": _make_zone_runtime(
            "z_ending",
            name="Ending",
            actuator_id="valve.ending",
            status=IrrigationZoneStatus.STANDBY,
            command=end_pulse_cmd,
        ),
        "z_stray": _make_zone_runtime(
            "z_stray",
            name="Stray",
            actuator_id="valve.stray",
            status=IrrigationZoneStatus.STANDBY,
            command=stray_manual_off_cmd,
        ),
        "z_auto": _make_zone_runtime(
            "z_auto",
            name="Auto Blocked",
            actuator_id="valve.auto_blocked",
            status=IrrigationZoneStatus.PULSING,
            command=auto_on_cmd,
        ),
        "z_empty": _make_zone_runtime(
            "z_empty",
            name="Empty Res",
            actuator_id="valve.empty",
            status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
            command=empty_res_cmd,
            locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        ),
        "z_leak_u": _make_zone_runtime(
            "z_leak_u",
            name="Leak Unavail",
            actuator_id="valve.leak_u",
            status=IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
            command=leak_unavail_cmd,
        ),
        "z_ext": _make_zone_runtime(
            "z_ext",
            name="External",
            actuator_id="valve.ext",
            status=IrrigationZoneStatus.STANDBY,
            command=idle_ext_cmd,
        ),
    }
    prev_states = {
        "z_ending": IrrigationZonePersistentState(pulse_started_at=_NOW - timedelta(seconds=5)),
        "z_auto": IrrigationZonePersistentState(pulse_started_at=_NOW - timedelta(seconds=5)),
        "z_stray": IrrigationZonePersistentState(pulse_started_at=None, pulse_is_manual=True),
    }
    standby_selected = select_winning_irrigation_commands(_as_coord(coord), runtimes, prev_states)
    assert [entry[0] for entry in standby_selected] == [
        manual_on_cmd,
        end_pulse_cmd,
        empty_res_cmd,
        leak_unavail_cmd,
    ]

    # Advisor mode blocks MANUAL_PULSE turn-on while preserving interrupted pulse-end shutoff
    # and safety/lockout cutoffs.
    coord.stored_state.operating_mode = OperatingMode.ADVISOR
    advisor_selected = select_winning_irrigation_commands(_as_coord(coord), runtimes, prev_states)
    assert [entry[0] for entry in advisor_selected] == [
        end_pulse_cmd,
        empty_res_cmd,
        leak_unavail_cmd,
    ]


async def test_dispatch_tent_command_sibling_sync_and_backoff_guards(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify sibling sync skips failed/backoff/rate-limited writes and isolates sync errors."""
    primary = _RecordingAdapter(
        hass,
        "climate.combo",
        role=ActuatorRole.HEATER,
        watched_entity_ids=("Climate.Combo", "  "),
    )
    sibling_bad = _RecordingAdapter(
        hass,
        "cooler:climate.combo",
        role=ActuatorRole.COOLER,
        watched_entity_ids=("climate.combo",),
        raise_on_sync=RuntimeError("sibling sync boom"),
    )
    sibling_ok = _RecordingAdapter(
        hass,
        "dehum:climate.combo",
        role=ActuatorRole.DEHUMIDIFIER,
        watched_entity_ids=("CLIMATE.COMBO",),
    )
    unrelated = _RecordingAdapter(
        hass,
        "fan.other",
        role=ActuatorRole.EXHAUST_FAN,
        watched_entity_ids=("fan.other",),
    )
    empty_watched = _RecordingAdapter(
        hass,
        "switch.empty",
        role=ActuatorRole.HEATER,
        watched_entity_ids=(),
    )
    coord = _FakeCoordinator(
        hass,
        adapters={
            primary.actuator_id: primary,
            sibling_bad.actuator_id: sibling_bad,
            sibling_ok.actuator_id: sibling_ok,
            unrelated.actuator_id: unrelated,
            empty_watched.actuator_id: empty_watched,
        },
    )

    # 1) Unknown adapter and multi-entity loser are skipped without dispatching.
    ghost_cmd = ActuatorCommand("switch.unknown", ActuatorRole.HEATER, True)
    await async_dispatch_tent_command(
        _as_coord(coord),
        ghost_cmd,
        now_utc=_NOW,
        winning_by_entity={"switch.unknown": ghost_cmd},
        prev_by_actuator={},
    )
    assert coord.activity.calls == []

    losing_cmd = ActuatorCommand("climate.combo", ActuatorRole.HEATER, False)
    other_winner = ActuatorCommand("cooler:climate.combo", ActuatorRole.COOLER, True)
    await async_dispatch_tent_command(
        _as_coord(coord),
        losing_cmd,
        now_utc=_NOW,
        winning_by_entity={"climate.combo": other_winner},
        prev_by_actuator={},
    )
    assert primary.dispatched_commands == []

    # 2) Direct mixed-case winning_by_entity lookup succeeds; dispatched command syncs surviving
    #    siblings even when one sibling's sync_sibling_command raises an exception.
    win_cmd = ActuatorCommand("climate.combo", ActuatorRole.HEATER, True, reason_key="heating")
    with caplog.at_level(logging.ERROR):
        await async_dispatch_tent_command(
            _as_coord(coord),
            win_cmd,
            now_utc=_NOW,
            winning_by_entity={"Climate.Combo": win_cmd},
            prev_by_actuator={},
        )
    assert primary.dispatched_commands == [win_cmd]
    assert sibling_ok.synced_commands == [win_cmd]
    assert unrelated.synced_commands == []
    assert "Unexpected error syncing sibling adapter cooler:climate.combo" in caplog.text

    # 3) Coalesced already_converged (non-failed) syncs siblings.
    sibling_bad._raise_on_sync = None
    sibling_bad.synced_commands.clear()
    sibling_ok.synced_commands.clear()
    primary._apply_result_override = AdapterWriteResult(
        dispatched=False,
        coalesced=True,
        failed=False,
        reason="already_converged",
    )
    conv_cmd = ActuatorCommand("climate.combo", ActuatorRole.HEATER, False, reason_key="idle")
    await async_dispatch_tent_command(
        _as_coord(coord),
        conv_cmd,
        now_utc=_NOW,
        winning_by_entity={"climate.combo": conv_cmd},
        prev_by_actuator={},
    )
    assert sibling_bad.synced_commands == [conv_cmd]
    assert sibling_ok.synced_commands == [conv_cmd]

    # 4) Failed coalesced dispatch_backoff, service_call_failed, rate_limited, step_hysteresis,
    #    and skipped results must NOT sync to sibling adapters.
    for blocked_result in (
        AdapterWriteResult(
            dispatched=False, coalesced=True, failed=True, reason="dispatch_backoff"
        ),
        AdapterWriteResult(dispatched=False, failed=True, reason="service_call_failed"),
        AdapterWriteResult(dispatched=False, coalesced=True, failed=False, reason="rate_limited"),
        AdapterWriteResult(
            dispatched=False, coalesced=True, failed=False, reason="step_hysteresis"
        ),
        AdapterWriteResult(dispatched=False, skipped_manual_hold=True, reason="manual_hold_active"),
        AdapterWriteResult(dispatched=False, skipped_excluded=True, reason="actuator_excluded"),
        AdapterWriteResult(dispatched=False, mode_conflict=True, reason="mode_conflict"),
    ):
        sibling_bad.synced_commands.clear()
        sibling_ok.synced_commands.clear()
        primary._apply_result_override = blocked_result
        await async_dispatch_tent_command(
            _as_coord(coord),
            win_cmd,
            now_utc=_NOW,
            winning_by_entity={"climate.combo": win_cmd},
            prev_by_actuator={},
        )
        assert sibling_bad.synced_commands == [], blocked_result.reason
        assert sibling_ok.synced_commands == [], blocked_result.reason

    # 5) Adapter with empty watched_entity_ids dispatches cleanly and skips sibling iteration.
    empty_cmd = ActuatorCommand("switch.empty", ActuatorRole.HEATER, True)
    await async_dispatch_tent_command(
        _as_coord(coord),
        empty_cmd,
        now_utc=_NOW,
        winning_by_entity={},
        prev_by_actuator={},
    )
    assert empty_watched.dispatched_commands == [empty_cmd]


async def test_emergency_dispatch_clears_sibling_manual_holds_on_dual_role_entity(
    hass: HomeAssistant,
) -> None:
    """P0/P1 emergency dispatch clears holds on sibling adapters sharing the physical entity."""
    tracker = ManualOverrideTracker(hass, hold_minutes=30.0)
    heater = _RecordingAdapter(
        hass,
        "climate.dual",
        role=ActuatorRole.HEATER,
        watched_entity_ids=("climate.dual",),
        override_tracker=tracker,
    )
    cooler = _RecordingAdapter(
        hass,
        "cooler:climate.dual",
        role=ActuatorRole.COOLER,
        watched_entity_ids=("climate.dual",),
        override_tracker=tracker,
    )
    excluded_sibling = _RecordingAdapter(
        hass,
        "dehum:climate.dual",
        role=ActuatorRole.DEHUMIDIFIER,
        watched_entity_ids=("climate.dual",),
        override_tracker=tracker,
    )
    other_fan = _RecordingAdapter(
        hass,
        "fan.separate",
        role=ActuatorRole.EXHAUST_FAN,
        watched_entity_ids=("fan.separate",),
        override_tracker=tracker,
    )
    coord = _FakeCoordinator(
        hass,
        adapters={
            heater.actuator_id: heater,
            cooler.actuator_id: cooler,
            excluded_sibling.actuator_id: excluded_sibling,
            other_fan.actuator_id: other_fan,
        },
        override_tracker=tracker,
    )

    hold_until = _NOW + timedelta(minutes=30)
    tracker.set_exclusion(excluded_sibling.actuator_id, None)
    tracker.restore_holds(
        {
            heater.actuator_id: hold_until,
            cooler.actuator_id: hold_until,
            other_fan.actuator_id: hold_until,
        },
        now_utc=_NOW,
    )

    # 1) Routine P3 command is blocked by manual hold and leaves all holds intact.
    p3_cmd = ActuatorCommand(
        "climate.dual",
        ActuatorRole.HEATER,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="heating",
    )
    await async_dispatch_tent_command(
        _as_coord(coord),
        p3_cmd,
        now_utc=_NOW,
        winning_by_entity={"climate.dual": p3_cmd},
        prev_by_actuator={},
    )
    assert tracker.is_on_hold(heater.actuator_id, now_utc=_NOW) is True
    assert tracker.is_on_hold(cooler.actuator_id, now_utc=_NOW) is True

    # 2) Already-converged P1 emergency coalesces without clearing holds (consistent with base.py).
    heater._converged = True
    p1_cmd = ActuatorCommand(
        "climate.dual",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="mold_guard",
    )
    await async_dispatch_tent_command(
        _as_coord(coord),
        p1_cmd,
        now_utc=_NOW,
        winning_by_entity={"climate.dual": p1_cmd},
        prev_by_actuator={},
    )
    assert tracker.is_on_hold(heater.actuator_id, now_utc=_NOW) is True
    assert tracker.is_on_hold(cooler.actuator_id, now_utc=_NOW) is True
    assert cooler.synced_commands == [p1_cmd]

    # 3) Dispatched P1 emergency clears manual holds on BOTH primary and dual-role sibling,
    #    preserves unrelated fan hold, and preserves hard exclusion on excluded_sibling.
    heater._converged = False
    await async_dispatch_tent_command(
        _as_coord(coord),
        p1_cmd,
        now_utc=_NOW,
        winning_by_entity={"climate.dual": p1_cmd},
        prev_by_actuator={},
    )
    assert tracker.is_on_hold(heater.actuator_id, now_utc=_NOW) is False
    assert tracker.is_on_hold(cooler.actuator_id, now_utc=_NOW) is False
    assert tracker.is_on_hold(other_fan.actuator_id, now_utc=_NOW) is True
    assert tracker.is_excluded(excluded_sibling.actuator_id, now_utc=_NOW) is True

    # 4) P0 emergency cutoff also clears sibling hold even if sibling sync_sibling_command fails.
    tracker.restore_holds(
        {
            heater.actuator_id: hold_until,
            cooler.actuator_id: hold_until,
        },
        now_utc=_NOW,
    )
    cooler._raise_on_sync = RuntimeError("broken sync")
    p0_cmd = ActuatorCommand(
        "climate.dual",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )
    await async_dispatch_tent_command(
        _as_coord(coord),
        p0_cmd,
        now_utc=_NOW,
        winning_by_entity={"climate.dual": p0_cmd},
        prev_by_actuator={},
    )
    assert tracker.is_on_hold(heater.actuator_id, now_utc=_NOW) is False
    assert tracker.is_on_hold(cooler.actuator_id, now_utc=_NOW) is False


async def test_dispatch_tent_and_irrigation_direct_advisor_and_timezone_guards(
    hass: HomeAssistant,
) -> None:
    """Verify direct Advisor read-only guards, zone attribution, and UTC normalization."""
    tracker = ManualOverrideTracker(hass, hold_minutes=30.0)
    light = _RecordingAdapter(
        hass,
        "light.led",
        role=ActuatorRole.GROW_LIGHT,
        override_tracker=tracker,
    )
    valve = _RecordingAdapter(
        hass,
        "valve.bed_1",
        role=ActuatorRole.IRRIGATION_VALVE,
        watched_entity_ids=("valve.bed_1", "switch.shared_pump_relay"),
        override_tracker=tracker,
    )
    pump_sibling = _RecordingAdapter(
        hass,
        "fan.on_same_strip",
        role=ActuatorRole.CIRCULATION_FAN,
        watched_entity_ids=("fan.on_same_strip", "switch.shared_pump_relay"),
        override_tracker=tracker,
    )
    coord = _FakeCoordinator(
        hass,
        operating_mode=OperatingMode.ADVISOR,
        # Naive maintenance timestamp intentionally mixed with offset-aware now_utc.
        maintenance_pause_until=datetime(2026, 6, 15, 13, 0, 0),
        adapters={
            light.actuator_id: light,
            valve.actuator_id: valve,
            pump_sibling.actuator_id: pump_sibling,
        },
        override_tracker=tracker,
    )

    # Direct tent dispatch in Advisor: blocks non-P0 and P0 turn-on; allows P0 cutoff.
    non_p0 = ActuatorCommand(
        "light.led", ActuatorRole.GROW_LIGHT, False, priority=PriorityTier.P1_CROP_AND_MOLD_GUARD
    )
    p0_on = ActuatorCommand(
        "light.led", ActuatorRole.GROW_LIGHT, True, priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    )
    p0_off = ActuatorCommand(
        "light.led",
        ActuatorRole.GROW_LIGHT,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )
    for blocked in (non_p0, p0_on):
        await async_dispatch_tent_command(
            _as_coord(coord),
            blocked,
            now_utc=_NOW,
            winning_by_entity={"light.led": blocked},
            prev_by_actuator={},
        )
    assert light.dispatched_commands == []

    # Offset-aware non-UTC timestamp (UTC+2) normalizes to UTC before comparing maintenance pause.
    plus_two = timezone(timedelta(hours=2))
    now_plus_two = datetime(2026, 6, 15, 14, 0, tzinfo=plus_two)  # == 12:00 UTC
    await async_dispatch_tent_command(
        _as_coord(coord),
        p0_off,
        now_utc=now_plus_two,
        winning_by_entity={"light.led": p0_off},
        prev_by_actuator={},
    )
    assert light.dispatched_commands == [p0_off]
    assert light.seen_now_utc == [_NOW]

    # Direct irrigation dispatch in Advisor: blocks turn_on, skips missing adapter & entity loser,
    # and allows cutoff with zone-scoped attribution + sibling emergency hold clear.
    irr_on = ActuatorCommand("valve.bed_1", ActuatorRole.IRRIGATION_VALVE, True)
    await async_dispatch_irrigation_entry(
        _as_coord(coord),
        (irr_on, "z1", "Bed 1"),
        now_utc=_NOW,
        prev_by_actuator={},
    )
    assert valve.dispatched_commands == []

    ghost_irr = ActuatorCommand("valve.missing", ActuatorRole.IRRIGATION_VALVE, False)
    await async_dispatch_irrigation_entry(
        _as_coord(coord),
        (ghost_irr, "z_missing", "Ghost"),
        now_utc=_NOW,
        prev_by_actuator={},
    )

    irr_p0_off = ActuatorCommand(
        "valve.bed_1",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    other_cmd = ActuatorCommand("fan.on_same_strip", ActuatorRole.CIRCULATION_FAN, False)
    await async_dispatch_irrigation_entry(
        _as_coord(coord),
        (irr_p0_off, "z1", "Bed 1"),
        now_utc=_NOW,
        prev_by_actuator={},
        winning_by_entity={"valve.bed_1": irr_p0_off, "switch.shared_pump_relay": other_cmd},
    )
    assert valve.dispatched_commands == []

    # Backwards-compatible call with winning_by_entity=None dispatches and clears sibling hold.
    tracker.restore_holds(
        {pump_sibling.actuator_id: _NOW + timedelta(minutes=20)},
        now_utc=_NOW,
    )
    naive_now = datetime(2026, 6, 15, 12, 0, 0)
    await async_dispatch_irrigation_entry(
        _as_coord(coord),
        (irr_p0_off, "z1", "Bed 1"),
        now_utc=naive_now,
        prev_by_actuator={},
    )
    assert valve.dispatched_commands == [irr_p0_off]
    assert valve.seen_now_utc == [_NOW]
    assert pump_sibling.synced_commands == [irr_p0_off]
    assert tracker.is_on_hold(pump_sibling.actuator_id, now_utc=_NOW) is False
    irr_call = coord.activity.calls[-1]
    assert irr_call["status_key"] == "irrigation_status"
    assert irr_call["subentry_id"] == "z1"
    assert irr_call["detail"] == "Bed 1"
    assert irr_call["manual"] is False

    # Maintenance pause marks tending reasons as manual=True until expired.
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
    tending_cmd = ActuatorCommand(
        "light.led",
        ActuatorRole.GROW_LIGHT,
        False,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="paused_tending",
    )
    await async_dispatch_tent_command(
        _as_coord(coord),
        tending_cmd,
        now_utc=now_plus_two,
        winning_by_entity={"light.led": tending_cmd},
        prev_by_actuator={},
    )
    assert coord.activity.calls[-1]["manual"] is True

    expired_now = datetime(2026, 6, 15, 13, 5, tzinfo=UTC)
    await async_dispatch_tent_command(
        _as_coord(coord),
        tending_cmd,
        now_utc=expired_now,
        winning_by_entity={"light.led": tending_cmd},
        prev_by_actuator={},
    )
    assert coord.activity.calls[-1]["manual"] is False


async def test_dispatch_tick_commands_full_priority_order_and_cross_domain_dedup(
    hass: HomeAssistant,
) -> None:
    """Verify P0->P1->P2->P3->P4 ordering, OFF-before-ON sorting, and cross-domain dedup."""
    dispatch_log: list[str] = []
    adapters: dict[str, HardwareAdapter] = {
        eid: _RecordingAdapter(hass, eid, role=role, dispatch_log=dispatch_log)
        for eid, role in (
            ("valve.irr_p0", ActuatorRole.IRRIGATION_VALVE),
            ("valve.irr_p1", ActuatorRole.IRRIGATION_VALVE),
            ("valve.irr_p2_off", ActuatorRole.IRRIGATION_VALVE),
            ("valve.irr_p2_on", ActuatorRole.IRRIGATION_VALVE),
            ("valve.irr_p3_on", ActuatorRole.IRRIGATION_VALVE),
            ("valve.lung_leak", ActuatorRole.IRRIGATION_VALVE),
            ("light.tent_p0_off", ActuatorRole.GROW_LIGHT),
            ("fan.tent_p0_on", ActuatorRole.EXHAUST_FAN),
            ("heater.tent_p1_off", ActuatorRole.HEATER),
            ("fan.tent_p1_on", ActuatorRole.EXHAUST_FAN),
            ("heater.tent_p2_off", ActuatorRole.HEATER),
            ("light.tent_p2_on", ActuatorRole.GROW_LIGHT),
            ("fan.tent_p3_on", ActuatorRole.EXHAUST_FAN),
            ("fan.tent_p4_on", ActuatorRole.CIRCULATION_FAN),
        )
    }
    coord = _FakeCoordinator(hass, adapters=adapters)

    # Tent and irrigation both emit P0 leak lockout for valve.irr_p0 -> irrigation entry wins tie
    # and runs once with zone attribution (no duplicate tent dispatch).
    # Conversely, tent emits P0 leak lockout for valve.lung_leak while irrigation wants P3 ON ->
    # tent P0 OFF wins and irrigation P3 ON is skipped so the valve is never reopened.
    irr_p0_cmd = ActuatorCommand(
        "valve.irr_p0",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    tent_dup_irr_p0 = ActuatorCommand(
        "valve.irr_p0",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    irr_p1_cmd = ActuatorCommand(
        "valve.irr_p1",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="daily_runtime_cap_cutoff",
    )
    irr_p2_off_cmd = ActuatorCommand(
        "valve.irr_p2_off",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="empty_reservoir_lockout",
    )
    irr_p2_on_cmd = ActuatorCommand(
        "valve.irr_p2_on",
        ActuatorRole.IRRIGATION_VALVE,
        True,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="manual_water_now_pulse",
    )
    irr_p3_on_cmd = ActuatorCommand(
        "valve.irr_p3_on",
        ActuatorRole.IRRIGATION_VALVE,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_irrigation_pulse",
    )
    irr_lung_p3_on = ActuatorCommand(
        "valve.lung_leak",
        ActuatorRole.IRRIGATION_VALVE,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="interval_schedule_due",
    )
    tent_lung_p0_off = ActuatorCommand(
        "valve.lung_leak",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    tent_p4 = ActuatorCommand(
        "fan.tent_p4_on",
        ActuatorRole.CIRCULATION_FAN,
        True,
        priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        reason_key="circulation",
    )
    tent_p3 = ActuatorCommand(
        "fan.tent_p3_on",
        ActuatorRole.EXHAUST_FAN,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="exhaust",
    )
    tent_p2_on = ActuatorCommand(
        "light.tent_p2_on",
        ActuatorRole.GROW_LIGHT,
        True,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="inspection_light_dim",
    )
    tent_p2_off = ActuatorCommand(
        "heater.tent_p2_off",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="filter_guard",
    )
    tent_p1_on = ActuatorCommand(
        "fan.tent_p1_on",
        ActuatorRole.EXHAUST_FAN,
        True,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="mold_guard",
    )
    tent_p1_off = ActuatorCommand(
        "heater.tent_p1_off",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="over_temp_guard",
    )
    tent_p0_on = ActuatorCommand(
        "fan.tent_p0_on",
        ActuatorRole.EXHAUST_FAN,
        True,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_exhaust",
    )
    tent_p0_off = ActuatorCommand(
        "light.tent_p0_off",
        ActuatorRole.GROW_LIGHT,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )

    irrigation_runtimes = {
        "z_p3": _make_zone_runtime(
            "z_p3",
            name="Zone P3",
            actuator_id="valve.irr_p3_on",
            status=IrrigationZoneStatus.PULSING,
            command=irr_p3_on_cmd,
        ),
        "z_p2_on": _make_zone_runtime(
            "z_p2_on",
            name="Zone P2 On",
            actuator_id="valve.irr_p2_on",
            status=IrrigationZoneStatus.MANUAL_PULSE,
            command=irr_p2_on_cmd,
        ),
        "z_p2_off": _make_zone_runtime(
            "z_p2_off",
            name="Zone P2 Off",
            actuator_id="valve.irr_p2_off",
            status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
            command=irr_p2_off_cmd,
            locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        ),
        "z_p1": _make_zone_runtime(
            "z_p1",
            name="Zone P1",
            actuator_id="valve.irr_p1",
            status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
            command=irr_p1_cmd,
            locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
        ),
        "z_p0": _make_zone_runtime(
            "z_p0",
            name="Zone P0",
            actuator_id="valve.irr_p0",
            status=IrrigationZoneStatus.LOCKED_LEAK,
            command=irr_p0_cmd,
            locked_status=IrrigationZoneStatus.LOCKED_LEAK,
        ),
        "z_lung": _make_zone_runtime(
            "z_lung",
            name="Lung Leak Bed",
            actuator_id="valve.lung_leak",
            status=IrrigationZoneStatus.PULSING,
            command=irr_lung_p3_on,
        ),
    }

    # Intentionally scramble input order and duplicate tent_p3 to confirm dedup + sorting.
    result = _make_tick_result(
        (
            tent_p4,
            tent_p3,
            tent_p3,
            tent_p2_on,
            tent_p2_off,
            tent_p1_on,
            tent_p1_off,
            tent_p0_on,
            tent_p0_off,
            tent_dup_irr_p0,
            tent_lung_p0_off,
        ),
    )
    snapshot = _make_snapshot(
        actuators=(
            ActuatorStateSnapshot(
                actuator_id="light.tent_p0_off",
                role=ActuatorRole.GROW_LIGHT,
                is_on=True,
                level_pct=100.0,
            ),
        ),
    )

    await async_dispatch_tick_commands(
        _as_coord(coord),
        now_utc=_NOW,
        snapshot=snapshot,
        result=result,
        irrigation_runtimes=irrigation_runtimes,
        prev_zone_states={},
    )

    assert dispatch_log == [
        # 1) high_irr: P0 OFF before P1 OFF
        "valve.irr_p0:P0_LIFE_AND_FLOOD_SAFETY:off",
        "valve.irr_p1:P1_CROP_AND_MOLD_GUARD:off",
        # 2) high_tent: P0 OFF (light + lung-room leak valve) -> P0 ON -> P1 OFF -> P1 ON
        "light.tent_p0_off:P0_LIFE_AND_FLOOD_SAFETY:off",
        "valve.lung_leak:P0_LIFE_AND_FLOOD_SAFETY:off",
        "fan.tent_p0_on:P0_LIFE_AND_FLOOD_SAFETY:on",
        "heater.tent_p1_off:P1_CROP_AND_MOLD_GUARD:off",
        "fan.tent_p1_on:P1_CROP_AND_MOLD_GUARD:on",
        # 3) low_tent: P2 OFF -> P2 ON -> P3 ON (deduped) -> P4 ON
        "heater.tent_p2_off:P2_EQUIPMENT_AND_FILTER_GUARD:off",
        "light.tent_p2_on:P2_EQUIPMENT_AND_FILTER_GUARD:on",
        "fan.tent_p3_on:P3_AGRONOMIC_TARGET:on",
        "fan.tent_p4_on:P4_COMFORT_AND_EFFICIENCY:on",
        # 4) low_irr: P2 OFF -> P2 ON -> P3 ON (valve.lung_leak P3 ON suppressed by P0 OFF!)
        "valve.irr_p2_off:P2_EQUIPMENT_AND_FILTER_GUARD:off",
        "valve.irr_p2_on:P2_EQUIPMENT_AND_FILTER_GUARD:on",
        "valve.irr_p3_on:P3_AGRONOMIC_TARGET:on",
    ]
    # Verify valve.irr_p0 was logged with irrigation zone attribution (not growbox tent status).
    first_call = coord.activity.calls[0]
    assert first_call["actuator_id"] == "valve.irr_p0"
    assert first_call["status_key"] == "irrigation_status"
    assert first_call["subentry_id"] == "z_p0"
    assert first_call["detail"] == "Zone P0"
    # Verify snapshot prev_by_actuator was forwarded to activity tracker.
    light_call = next(c for c in coord.activity.calls if c["actuator_id"] == "light.tent_p0_off")
    assert light_call["prev_snap"] is not None
    assert light_call["prev_snap"].is_on is True


async def test_dispatch_tick_commands_dark_period_guard_and_advisor_safety(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify flowering dark-period light-leak guard and Advisor read-only dispatch filtering."""
    dispatch_log: list[str] = []
    light = _RecordingAdapter(
        hass, "light.flower", role=ActuatorRole.GROW_LIGHT, dispatch_log=dispatch_log
    )
    exhaust = _RecordingAdapter(
        hass, "fan.exh", role=ActuatorRole.EXHAUST_FAN, dispatch_log=dispatch_log
    )
    valve = _RecordingAdapter(
        hass, "valve.bed", role=ActuatorRole.IRRIGATION_VALVE, dispatch_log=dispatch_log
    )
    coord = _FakeCoordinator(
        hass,
        operating_mode=OperatingMode.AUTOPILOT,
        adapters={
            light.actuator_id: light,
            exhaust.actuator_id: exhaust,
            valve.actuator_id: valve,
        },
    )

    # 1) Guarded flowering dark period blocks any grow_light turn-on command at dispatch boundary,
    #    while still allowing exhaust fan and grow_light turn-off commands.
    flower_snapshot = _make_snapshot(phase=GrowthPhase.EARLY_FLOWER)
    assert flower_snapshot.targets.dark_period_light_leak_guard is True
    bad_light_on = ActuatorCommand(
        "light.flower",
        ActuatorRole.GROW_LIGHT,
        True,
        level_pct=20.0,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="inspection_light_dim",
    )
    exhaust_on = ActuatorCommand(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=50.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="night_exhaust",
    )
    with caplog.at_level(logging.WARNING):
        await async_dispatch_tick_commands(
            _as_coord(coord),
            now_utc=_NOW,
            snapshot=flower_snapshot,
            result=_make_tick_result((bad_light_on, exhaust_on), is_lights_on=False),
            irrigation_runtimes={},
            prev_zone_states={},
        )
    assert dispatch_log == ["fan.exh:P3_AGRONOMIC_TARGET:on"]
    assert "Blocked grow_light turn-on for light.flower" in caplog.text

    # 2) Advisor mode suppresses P1-P4 tent commands, P0 tent turn-ons, and irrigation turn-ons,
    #    while still dispatching P0 tent cutoffs and P0 irrigation leak cutoffs.
    dispatch_log.clear()
    coord.stored_state.operating_mode = OperatingMode.ADVISOR
    p0_light_off = ActuatorCommand(
        "light.flower",
        ActuatorRole.GROW_LIGHT,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )
    p0_fan_on = ActuatorCommand(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        True,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_exhaust",
    )
    p0_valve_off = ActuatorCommand(
        "valve.bed",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    await async_dispatch_tick_commands(
        _as_coord(coord),
        now_utc=_NOW,
        snapshot=_make_snapshot(operating_mode=OperatingMode.ADVISOR),
        result=_make_tick_result((p0_light_off, p0_fan_on, exhaust_on), is_lights_on=True),
        irrigation_runtimes={
            "z_leak": _make_zone_runtime(
                "z_leak",
                name="Leak Bed",
                actuator_id="valve.bed",
                status=IrrigationZoneStatus.LOCKED_LEAK,
                command=p0_valve_off,
                locked_status=IrrigationZoneStatus.LOCKED_LEAK,
            ),
        },
        prev_zone_states={},
    )
    assert dispatch_log == [
        "valve.bed:P0_LIFE_AND_FLOOD_SAFETY:off",
        "light.flower:P0_LIFE_AND_FLOOD_SAFETY:off",
    ]


async def test_dispatch_exception_isolation_and_cancellation_propagation(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """An unexpected exception in one adapter never blocks subsequent P0/P1 safety commands."""
    dispatch_log: list[str] = []
    bad_valve = _RecordingAdapter(
        hass,
        "valve.bad",
        role=ActuatorRole.IRRIGATION_VALVE,
        raise_on_apply=RuntimeError("broken integration schema"),
        dispatch_log=dispatch_log,
    )
    good_valve = _RecordingAdapter(
        hass,
        "valve.good",
        role=ActuatorRole.IRRIGATION_VALVE,
        dispatch_log=dispatch_log,
    )
    bad_light = _RecordingAdapter(
        hass,
        "light.bad",
        role=ActuatorRole.GROW_LIGHT,
        raise_on_apply=ValueError("unexpected value error"),
        dispatch_log=dispatch_log,
    )
    good_light = _RecordingAdapter(
        hass,
        "light.good",
        role=ActuatorRole.GROW_LIGHT,
        dispatch_log=dispatch_log,
    )
    coord = _FakeCoordinator(
        hass,
        adapters={
            bad_valve.actuator_id: bad_valve,
            good_valve.actuator_id: good_valve,
            bad_light.actuator_id: bad_light,
            good_light.actuator_id: good_light,
        },
    )

    bad_irr_cmd = ActuatorCommand(
        "valve.bad",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    good_irr_cmd = ActuatorCommand(
        "valve.good",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    bad_tent_cmd = ActuatorCommand(
        "light.bad",
        ActuatorRole.GROW_LIGHT,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )
    good_tent_cmd = ActuatorCommand(
        "light.good",
        ActuatorRole.GROW_LIGHT,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )

    with caplog.at_level(logging.ERROR):
        await async_dispatch_tick_commands(
            _as_coord(coord),
            now_utc=_NOW,
            snapshot=_make_snapshot(),
            result=_make_tick_result((bad_tent_cmd, good_tent_cmd)),
            irrigation_runtimes={
                "z_bad": _make_zone_runtime(
                    "z_bad",
                    name="Bad Zone",
                    actuator_id="valve.bad",
                    status=IrrigationZoneStatus.LOCKED_LEAK,
                    command=bad_irr_cmd,
                    locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                ),
                "z_good": _make_zone_runtime(
                    "z_good",
                    name="Good Zone",
                    actuator_id="valve.good",
                    status=IrrigationZoneStatus.LOCKED_LEAK,
                    command=good_irr_cmd,
                    locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                ),
            },
            prev_zone_states={},
        )
    assert dispatch_log == [
        "valve.good:P0_LIFE_AND_FLOOD_SAFETY:off",
        "light.good:P0_LIFE_AND_FLOOD_SAFETY:off",
    ]
    assert "Unexpected error dispatching irrigation_valve command to valve.bad" in caplog.text
    assert "Unexpected error dispatching grow_light command to light.bad" in caplog.text

    # asyncio.CancelledError is a BaseException and must propagate cleanly during shutdown.
    cancelling_adapter = _RecordingAdapter(
        hass,
        "fan.cancel",
        role=ActuatorRole.EXHAUST_FAN,
        raise_on_apply=asyncio.CancelledError(),
    )
    coord.adapters[cancelling_adapter.actuator_id] = cancelling_adapter
    cancel_cmd = ActuatorCommand("fan.cancel", ActuatorRole.EXHAUST_FAN, False)
    with pytest.raises(asyncio.CancelledError):
        await async_dispatch_tent_command(
            _as_coord(coord),
            cancel_cmd,
            now_utc=_NOW,
            winning_by_entity={"fan.cancel": cancel_cmd},
            prev_by_actuator={},
        )


async def test_dispatch_tick_commands_shared_relay_between_irrigation_zones_and_dual_role_tent(
    hass: HomeAssistant,
) -> None:
    """P0 cutoffs on shared relays block losing pulses and clear sibling manual holds."""
    tracker = ManualOverrideTracker(hass, hold_minutes=30.0)
    dispatch_log: list[str] = []
    valve_a = _RecordingAdapter(
        hass,
        "valve.z1",
        role=ActuatorRole.IRRIGATION_VALVE,
        watched_entity_ids=("valve.z1", "switch.shared_pump_relay"),
        override_tracker=tracker,
        dispatch_log=dispatch_log,
    )
    valve_b = _RecordingAdapter(
        hass,
        "valve.z2",
        role=ActuatorRole.IRRIGATION_VALVE,
        watched_entity_ids=("valve.z2", "switch.shared_pump_relay"),
        override_tracker=tracker,
        dispatch_log=dispatch_log,
    )
    heater = _RecordingAdapter(
        hass,
        "climate.tent",
        role=ActuatorRole.HEATER,
        watched_entity_ids=("climate.tent",),
        override_tracker=tracker,
        dispatch_log=dispatch_log,
    )
    cooler = _RecordingAdapter(
        hass,
        "cooler:climate.tent",
        role=ActuatorRole.COOLER,
        watched_entity_ids=("climate.tent",),
        override_tracker=tracker,
        dispatch_log=dispatch_log,
    )
    coord = _FakeCoordinator(
        hass,
        adapters={
            valve_a.actuator_id: valve_a,
            valve_b.actuator_id: valve_b,
            heater.actuator_id: heater,
            cooler.actuator_id: cooler,
        },
        override_tracker=tracker,
    )

    hold_until = _NOW + timedelta(minutes=30)
    tracker.restore_holds(
        {
            valve_a.actuator_id: hold_until,
            valve_b.actuator_id: hold_until,
            heater.actuator_id: hold_until,
            cooler.actuator_id: hold_until,
        },
        now_utc=_NOW,
    )

    z1_p0_off = ActuatorCommand(
        "valve.z1",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    z2_p3_on = ActuatorCommand(
        "valve.z2",
        ActuatorRole.IRRIGATION_VALVE,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_irrigation_pulse",
    )
    heat_p0_off = ActuatorCommand(
        "climate.tent",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )
    cool_p3_on = ActuatorCommand(
        "cooler:climate.tent",
        ActuatorRole.COOLER,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_cooling",
    )

    await async_dispatch_tick_commands(
        _as_coord(coord),
        now_utc=_NOW,
        snapshot=_make_snapshot(),
        result=_make_tick_result((cool_p3_on, heat_p0_off)),
        irrigation_runtimes={
            "z1": _make_zone_runtime(
                "z1",
                name="Zone 1",
                actuator_id="valve.z1",
                status=IrrigationZoneStatus.LOCKED_LEAK,
                command=z1_p0_off,
                locked_status=IrrigationZoneStatus.LOCKED_LEAK,
            ),
            "z2": _make_zone_runtime(
                "z2",
                name="Zone 2",
                actuator_id="valve.z2",
                status=IrrigationZoneStatus.PULSING,
                command=z2_p3_on,
            ),
        },
        prev_zone_states={},
    )

    assert dispatch_log == [
        "valve.z1:P0_LIFE_AND_FLOOD_SAFETY:off",
        "climate.tent:P0_LIFE_AND_FLOOD_SAFETY:off",
    ]
    assert valve_b.synced_commands == [z1_p0_off]
    assert cooler.synced_commands == [heat_p0_off]
    assert tracker.active_holds(now_utc=_NOW) == {}
