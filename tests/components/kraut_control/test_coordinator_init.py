"""Unit and integration tests for ``custom_components.kraut_control.coordinator.__init__``."""

from __future__ import annotations

import asyncio
import logging
import math
from dataclasses import FrozenInstanceError, replace
from datetime import UTC, datetime, time, timedelta, timezone
from types import MappingProxyType
from typing import Any, cast
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.update_coordinator import UpdateFailed
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import coordinator as coord_mod
from custom_components.kraut_control.adapters import (
    HardwareAdapter,
    ManualOverrideTracker,
    StartupGraceTracker,
    SwitchActuatorAdapter,
)
from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_CONTAINER_NAME,
    CONF_GENETICS_TYPE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_RECIPE_NAME,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_NAME,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_TENT_DOOR_SENSOR,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    OPT_MANUAL_TARGET_MODE,
    OPT_MAX_LIGHT_INTENSITY_PCT,
    OPT_VPD_OFFSET_KPA,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
    KrautControlCoordinator,
    LungRoomDomainCoordinator,
    ResolvedPhotoperiod,
)
from custom_components.kraut_control.coordinator.activity import (
    emit_safety_and_hold_activities,
)
from custom_components.kraut_control.coordinator.tick import ScheduledSnapshotRequest
from custom_components.kraut_control.engine import (
    ActionHintState,
    ActuatorRole,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    LightsOnShiftState,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PhotoperiodWindow,
    PriorityTier,
    TickResult,
    ZoneEnvironment,
    ZoneKind,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import ActionHint
from custom_components.kraut_control.persistence import (
    KrautControlStore,
    LastRunSummary,
    StoredGrowboxState,
)

from ._helpers import make_growbox_entry, make_tick

_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
_PLUS_2 = timezone(timedelta(hours=2))


def _make_coordinator(
    hass: HomeAssistant,
    *,
    entry_id: str = "01KRAUTCOORDINIT00000001",
    name: str = "Init Tent",
    data: dict[str, Any] | None = None,
    options: dict[str, Any] | None = None,
    subentries_data: list[dict[str, Any]] | None = None,
    state: StoredGrowboxState | None = None,
    adapters: dict[str, HardwareAdapter] | None = None,
    domain_arbiter: LungRoomDomainCoordinator | None = None,
    startup_grace: StartupGraceTracker | None = None,
) -> tuple[KrautControlCoordinator, MockConfigEntry]:
    """Build a ``KrautControlCoordinator`` directly without full platform setup."""
    entry_data: dict[str, Any] = {
        CONF_NAME: name,
        CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value,
        CONF_LIGHTS_ON_TIME: "06:00:00",
    }
    if data:
        entry_data.update(data)
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id=entry_id,
        unique_id=entry_id.lower(),
        title=name,
        data=entry_data,
        options=options or {},
        subentries_data=subentries_data or [],
    )
    entry.add_to_hass(hass)
    grace = startup_grace if startup_grace is not None else StartupGraceTracker(hass)
    override_tracker = ManualOverrideTracker(hass, startup_grace=grace)
    arbiter = (
        domain_arbiter
        if domain_arbiter is not None
        else LungRoomDomainCoordinator(hass, startup_grace=grace)
    )
    stored = state if state is not None else StoredGrowboxState()
    coord = KrautControlCoordinator(
        hass,
        entry=entry,
        store=KrautControlStore(hass, entry.entry_id),
        state=stored,
        startup_grace=grace,
        override_tracker=override_tracker,
        adapters=adapters if adapters is not None else {},
        domain_arbiter=arbiter,
    )
    return coord, entry


def _make_coord_data(
    *,
    now_utc: datetime = _NOW,
    status: ControllerStatus = ControllerStatus.OPTIMAL,
    cfg: ControllerConfig | None = None,
    phase: GrowthPhase = GrowthPhase.EARLY_VEG,
    counters: PersistentCounters | None = None,
    completed_lights_on_time: time | None = None,
) -> GrowboxCoordinatorData:
    """Create a minimal ``GrowboxCoordinatorData`` instance for unit tests."""
    resolved_cfg = cfg if cfg is not None else ControllerConfig(lights_on_time=time(6, 0))
    resolved_targets = resolve_effective_targets(phase)
    resolved_counters = counters if counters is not None else PersistentCounters()
    snap = make_tick(
        now_utc,
        targets=resolved_targets,
        counters=resolved_counters,
        config=resolved_cfg,
        local_dt=now_utc,
    )
    result = TickResult(
        status=status,
        reason_key=status.value,
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=resolved_counters,
        completed_lights_on_time=completed_lights_on_time,
    )
    return GrowboxCoordinatorData(
        snapshot=snap,
        result=result,
        room_arbitration=None,
        irrigation_zones={},
        sensor_degraded=False,
        in_startup_grace=False,
    )


def _make_snapshot_request(
    *,
    now_utc: datetime = _NOW,
    cfg: ControllerConfig | None = None,
) -> ScheduledSnapshotRequest:
    """Construct a ``ScheduledSnapshotRequest`` payload for task-scheduling tests."""
    resolved_cfg = cfg if cfg is not None else ControllerConfig(lights_on_time=time(6, 0))
    targets = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    result = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
    )
    return ScheduledSnapshotRequest(
        now_utc=now_utc,
        local_dt=now_utc,
        photo_win=PhotoperiodWindow(
            is_lights_on=True,
            minutes_into_period=60.0,
            minutes_until_transition=660.0,
            in_pre_dark_purge=False,
        ),
        targets=targets,
        cfg=resolved_cfg,
        growbox_env=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=24.0,
            relative_humidity_pct=55.0,
        ),
        result=result,
    )


def _listen_activity(
    hass: HomeAssistant,
) -> tuple[list[Event[dict[str, Any]]], CALLBACK_TYPE]:
    """Attach a ``@callback`` listener capturing Logbook activity events."""
    events: list[Event[dict[str, Any]]] = []

    @callback
    def _capture(event: Event[dict[str, Any]]) -> None:
        events.append(event)

    return events, hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _capture)


def test_exports_helpers_and_immutable_dataclasses() -> None:
    """Verify public exports, entity-ID normalization, sidebar sync lookup, and frozen defaults."""
    assert coord_mod.__all__ == [
        "FireShutdownInspection",
        "GrowboxCoordinatorData",
        "IrrigationZoneRuntime",
        "KrautControlCoordinator",
        "LungRoomDomainCoordinator",
        "ResolvedPhotoperiod",
        "inspect_fire_shutdown_state",
    ]
    assert coord_mod.IrrigationZoneRuntime is IrrigationZoneRuntime

    # _iter_entity_ids handles bare strings, blanks, non-iterables, mappings, bytes, and dedup.
    assert coord_mod._iter_entity_ids("  binary_sensor.win_a  ") == ("binary_sensor.win_a",)
    assert coord_mod._iter_entity_ids("   ") == ()
    assert coord_mod._iter_entity_ids(None) == ()
    assert coord_mod._iter_entity_ids(42) == ()
    assert coord_mod._iter_entity_ids(b"binary_sensor.win") == ()
    assert coord_mod._iter_entity_ids(bytearray(b"abc")) == ()
    assert coord_mod._iter_entity_ids({"binary_sensor.win": True}) == ()
    assert coord_mod._iter_entity_ids(
        [
            "  binary_sensor.Win_A ",
            "binary_sensor.win_a",
            "",
            "   ",
            123,
            None,
            "binary_sensor.win_b",
        ]
    ) == ("binary_sensor.Win_A", "binary_sensor.win_b")

    # _requires_sidebar_sync covers unknown keys, sync_sidebar=False, and sync_sidebar=True.
    assert coord_mod._requires_sidebar_sync("unknown_option_key") is False
    assert coord_mod._requires_sidebar_sync(OPT_MAX_LIGHT_INTENSITY_PCT) is False
    assert coord_mod._requires_sidebar_sync(OPT_VPD_OFFSET_KPA) is True

    # GrowboxCoordinatorData is frozen and defaults to read-only MappingProxyType instances.
    data = _make_coord_data()
    assert isinstance(data.room_manual_holds, MappingProxyType)
    assert isinstance(data.room_exclusions, MappingProxyType)
    with pytest.raises(FrozenInstanceError):
        data.sensor_degraded = True  # type: ignore[misc]
    with pytest.raises(TypeError):
        cast(dict[str, datetime], data.room_manual_holds)["fan.x"] = _NOW

    resolved = ResolvedPhotoperiod(
        window=PhotoperiodWindow(True, 10.0, 710.0, False),
        next_transition_utc=_NOW,
        effective_lights_on_time=time(6, 0),
        effective_hours_on=12.0,
        active_shift=None,
        completed_lights_on_time=None,
    )
    with pytest.raises(FrozenInstanceError):
        resolved.effective_hours_on = 18.0  # type: ignore[misc]


async def test_boot_seeding_suppresses_duplicate_action_hints_and_holds(
    hass: HomeAssistant,
) -> None:
    """Persisted manual holds and active action hints seed activity tracker on boot."""
    state = StoredGrowboxState(
        manual_holds={
            "fan.exhaust": _NOW + timedelta(minutes=20),
            "   ": _NOW + timedelta(minutes=20),
        },
        counters=PersistentCounters(
            action_hints=ActionHintState(
                active_since=(
                    ("open_window_cool", _NOW - timedelta(minutes=15)),
                    ("   ", _NOW - timedelta(minutes=5)),
                )
            )
        ),
    )
    coord, _ = _make_coordinator(hass, state=state)
    assert coord.activity.logged_manual_holds == {"fan.exhaust"}
    assert coord.activity.logged_action_hint_codes == {"open_window_cool"}

    events, unsub = _listen_activity(hass)
    try:
        # Standing hint and standing hold must NOT emit duplicate Logbook entries on first tick.
        standing_result = TickResult(
            status=ControllerStatus.OPTIMAL,
            reason_key="optimal",
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            commands=(),
            safety_events=(),
            next_wakeup_utc=_NOW + timedelta(seconds=30),
            counters=state.counters,
            action_hints=(ActionHint(code="open_window_cool", severity="warning"),),
        )
        emit_safety_and_hold_activities(coord, standing_result, {}, now_utc=_NOW)
        await hass.async_block_till_done()
        assert events == []

        # Once the hint clears, it drops from logged_action_hint_codes and re-arms.
        clear_result = replace(standing_result, action_hints=())
        emit_safety_and_hold_activities(
            coord, clear_result, {}, now_utc=_NOW + timedelta(seconds=30)
        )
        await hass.async_block_till_done()
        assert coord.activity.logged_action_hint_codes == set()

        emit_safety_and_hold_activities(
            coord, standing_result, {}, now_utc=_NOW + timedelta(seconds=60)
        )
        await hass.async_block_till_done()
        assert [ev.data["reason_key"] for ev in events] == ["open_window_cool"]
    finally:
        unsub()


async def test_lung_room_init_cold_restore_and_sibling_exclusion_adoption(
    hass: HomeAssistant,
) -> None:
    """First tent seeds arbiter from disk; sibling adopts live exclusions and prunes stale keys."""
    hass.states.async_set(
        "select.room_kwl", "low", {"options": ["inactive", "low", "medium", "high"]}
    )
    hass.states.async_set(
        "climate.room_ac",
        "off",
        {"hvac_modes": ["off", "heat", "cool"]},
    )
    grace = StartupGraceTracker(hass)
    arbiter = LungRoomDomainCoordinator(hass, startup_grace=grace)

    lung_sub_data = {
        "subentry_id": "sub_lr_1",
        "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
        "title": "Shared Basement",
        "unique_id": "shared_basement",
        "data": {
            CONF_ROOM_NAME: "Shared Basement",
            CONF_ROOM_VENTILATION_ENTITY: "select.room_kwl",
            CONF_ROOM_CLIMATE: "climate.room_ac",
        },
    }

    # 1) Cold first registration restores persisted room exclusions (incl. naive timestamps).
    naive_future = datetime(2026, 6, 15, 13, 0)
    state_a = StoredGrowboxState(
        excluded_actuators={
            "SELECT.ROOM_KWL": naive_future,
            "fan.tent_a": naive_future,
        }
    )
    with patch(
        "custom_components.kraut_control.coordinator.dt_util.utcnow",
        return_value=datetime(2026, 6, 15, 12, 0),
    ):
        coord_a, _ = _make_coordinator(
            hass,
            entry_id="01KRAUTLRINIT0000000001",
            name="Tent A",
            subentries_data=[lung_sub_data],
            state=state_a,
            domain_arbiter=arbiter,
            startup_grace=grace,
        )
    assert coord_a.room_key is not None
    assert coord_a.is_primary_room_entry is True
    assert "select.room_kwl" in coord_a.room_adapters
    assert coord_a.active_room_exclusions(now_utc=datetime(2026, 6, 15, 12, 0)) == {
        "select.room_kwl": datetime(2026, 6, 15, 13, 0, tzinfo=UTC)
    }
    assert coord_a.active_room_exclusions(now_utc=datetime(2026, 6, 15, 14, 0, tzinfo=_PLUS_2)) == {
        "select.room_kwl": datetime(2026, 6, 15, 13, 0, tzinfo=UTC)
    }
    # build_controller_config detects room climate heating capability.
    assert coord_a.build_controller_config().lung_room_has_heater is True

    # 2) Sibling registration adopts live arbiter exclusions, prunes stale & mixed-case room keys,
    # keeps canonical active keys updated, and leaves non-room & blank keys untouched.
    stale_until = datetime(2026, 6, 15, 12, 30, tzinfo=UTC)
    tent_until = datetime(2026, 6, 15, 14, 0, tzinfo=UTC)
    state_b = StoredGrowboxState(
        excluded_actuators={
            "select.room_kwl": stale_until,
            "SELECT.ROOM_KWL": stale_until,
            "  climate.room_ac  ": stale_until,
            "fan.tent_b": tent_until,
            "   ": tent_until,
        }
    )
    with patch(
        "custom_components.kraut_control.coordinator.dt_util.utcnow",
        return_value=datetime(2026, 6, 15, 12, 0),
    ):
        coord_b, _ = _make_coordinator(
            hass,
            entry_id="01KRAUTLRINIT0000000002",
            name="Tent B",
            subentries_data=[{**lung_sub_data, "subentry_id": "sub_lr_2", "unique_id": "sb_2"}],
            state=state_b,
            domain_arbiter=arbiter,
            startup_grace=grace,
        )
    assert coord_b.room_key == coord_a.room_key
    assert coord_b.stored_state.excluded_actuators == {
        "select.room_kwl": datetime(2026, 6, 15, 13, 0, tzinfo=UTC),
        "fan.tent_b": tent_until,
        "   ": tent_until,
    }


async def test_properties_subentries_revisions_cooldowns_and_notifications(
    hass: HomeAssistant,
) -> None:
    """Cover properties, subentry accessors, revision bumps, camera cooldowns, and WS notifies."""
    archived = LastRunSummary(
        finished_at=_NOW,
        total_days=60,
        flower_days=30,
        total_energy_kwh=50.0,
        run_id="Run-Alpha",
    )
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        run_history=[archived],
    )
    coord, entry = _make_coordinator(
        hass,
        name="Full Tent",
        state=state,
        subentries_data=[
            {
                "subentry_id": "rec_z",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Z Recipe",
                "unique_id": "rec_z",
                "data": {CONF_RECIPE_NAME: "Z Recipe", CONF_BASE_PHASE: "late_flower"},
            },
            {
                "subentry_id": "rec_a",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "A Recipe",
                "unique_id": "rec_a",
                "data": {CONF_RECIPE_NAME: "A Recipe", CONF_BASE_PHASE: "early_veg"},
            },
            {
                "subentry_id": "irr_1",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "irr_1",
                "data": {CONF_ZONE_NAME: "Bed 1"},
            },
            {
                "subentry_id": "jar_1",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "jar_1",
                "data": {CONF_CONTAINER_NAME: "Jar 1"},
            },
            {
                "subentry_id": "bind_1",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Bind 1",
                "unique_id": "bind_1",
                "data": {"role": "humidifier"},
            },
        ],
    )

    assert coord.room_key is None
    assert coord.lung_room_subentry is None
    assert coord.room_adapters == {}
    assert coord.active_room_exclusions() == {}
    assert coord.is_primary_room_entry is True
    assert coord.domain_arbiter is not None
    assert coord.tick_lock is not None
    assert coord.is_unloading is False
    assert coord.growbox_display_name() == "Full Tent"
    assert coord.build_controller_config().lung_room_has_heater is False

    # Subentry accessors filter strictly by subentry_type.
    assert sorted(coord.custom_recipe_subentries) == ["rec_a", "rec_z"]
    assert [s.subentry_id for s in coord.irrigation_zone_subentries] == ["irr_1"]
    assert [s.subentry_id for s in coord.curing_container_subentries] == ["jar_1"]
    assert [s.subentry_id for s in coord.device_binding_subentries] == ["bind_1"]

    # Phase options include sorted custom recipes; stale custom_recipe_subentry_id falls back.
    opts = coord.available_phase_options()
    assert opts[-2:] == ["recipe:rec_a", "recipe:rec_z"]
    assert coord.active_phase_option() == GrowthPhase.EARLY_FLOWER.value
    coord.stored_state.custom_recipe_subentry_id = "rec_a"
    assert coord.active_phase_option() == "recipe:rec_a"
    coord.stored_state.custom_recipe_subentry_id = "deleted_recipe"
    assert coord.active_phase_option() == GrowthPhase.EARLY_FLOWER.value

    # Archived run lookup is case-insensitive.
    assert coord.find_archived_run("run-alpha") == archived
    assert coord.find_archived_run("missing") is None

    # State revision bumps on explicit call and store save outside ticks, not during ticks.
    assert coord.state_revision == 0
    assert coord.bump_state_revision() == 1
    assert coord.state_revision == 1
    coord._on_store_saved()
    assert coord.state_revision == 2
    coord._in_tick = True
    coord._on_store_saved()
    assert coord.state_revision == 2
    coord._in_tick = False

    # Reload suppression token counter never goes negative.
    assert coord.consume_reload_suppression() is False
    coord.suppress_next_reload()
    coord.suppress_next_reload()
    assert coord.consume_reload_suppression() is True
    assert coord.consume_reload_suppression() is True
    assert coord.consume_reload_suppression() is False

    # Camera failure cooldown normalizes case/whitespace, drops -0.0, and ignores blanks/non-finite.
    assert coord.last_snapshot_failure_for_camera("   ") is None
    assert coord.last_snapshot_failure_for_camera("camera.top") is None
    coord.set_snapshot_failure_for_camera("   ", 123.0)
    coord.set_snapshot_failure_for_camera(" CAMERA.TOP ", -0.0)
    val = coord.last_snapshot_failure_for_camera("camera.top")
    assert val == 0.0 and math.copysign(1.0, val) == 1.0
    coord.set_snapshot_failure_for_camera("camera.top", 42.5)
    assert coord.last_snapshot_failure_for_camera("CAMERA.TOP") == 42.5
    # Non-finite and bool values do not overwrite an existing valid cooldown.
    for bad_val in (float("nan"), float("inf"), float("-inf"), cast(float, True)):
        coord.set_snapshot_failure_for_camera("camera.top", bad_val)
    assert coord.last_snapshot_failure_for_camera("camera.top") == 42.5
    coord.set_snapshot_failure_for_camera("camera.top", None)
    assert coord.last_snapshot_failure_for_camera("camera.top") is None

    # Listener and frontend notification helpers emit tick and journal topics.
    listener_calls = 0

    @callback
    def _on_update() -> None:
        nonlocal listener_calls
        listener_calls += 1

    unsub = coord.async_add_listener(_on_update)
    try:
        with patch(
            "custom_components.kraut_control.coordinator.async_notify_frontend_update"
        ) as notify_mock:
            coord.async_update_listeners()
            coord.async_notify_journal_updated()
        assert listener_calls == 2
        assert notify_mock.call_args_list[0].kwargs == {"entry_id": entry.entry_id, "topic": "tick"}
        assert notify_mock.call_args_list[1].kwargs == {
            "entry_id": entry.entry_id,
            "topic": "journal",
        }
    finally:
        unsub()


async def test_start_and_stop_listeners_guards_windows_and_unloading(
    hass: HomeAssistant,
) -> None:
    """Critical listeners handle bare/invalid window sensors, dedup, unloading, and flips."""
    # 1) No critical sensors configured -> does not register a listener.
    coord_empty, _ = _make_coordinator(hass, entry_id="01KRAUTLSTEMPTY00000001")
    coord_empty.async_start_listeners()
    assert coord_empty._unsub_critical is None
    coord_empty.async_stop_listeners()

    # 2) Door, leak, irrigation reservoir (with one missing), and malformed/bare window sensors.
    coord, entry = _make_coordinator(
        hass,
        entry_id="01KRAUTLSTFULL000000001",
        options={
            CONF_TENT_DOOR_SENSOR: "  binary_sensor.door_1  ",
            CONF_LEAK_SENSOR: "binary_sensor.leak_1",
        },
        subentries_data=[
            {
                "subentry_id": "irr_with_res",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone With Res",
                "unique_id": "irr_with_res",
                "data": {CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.res_1"},
            },
            {
                "subentry_id": "irr_no_res",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone No Res",
                "unique_id": "irr_no_res",
                "data": {CONF_RESERVOIR_EMPTY_SENSOR: "   "},
            },
            {
                "subentry_id": "lr_win",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Win Room",
                "unique_id": "lr_win",
                "data": {
                    CONF_ROOM_NAME: "Win Room",
                    CONF_WINDOW_SENSORS: [
                        " binary_sensor.win_1 ",
                        "BINARY_SENSOR.WIN_1",
                        "   ",
                        42,
                        "binary_sensor.door_1",
                    ],
                },
            },
        ],
    )
    with patch(
        "custom_components.kraut_control.coordinator.async_track_state_change_event",
        wraps=async_track_state_change_event,
    ) as track_spy:
        coord.async_start_listeners()
        assert track_spy.call_count == 1
        assert track_spy.call_args.args[1] == [
            "binary_sensor.door_1",
            "binary_sensor.leak_1",
            "binary_sensor.res_1",
            "binary_sensor.win_1",
        ]
    assert coord._unsub_critical is not None

    # Critical sensor state flip fires _async_on_critical_sensor_event -> _request_immediate_refresh.
    with patch.object(coord, "_request_immediate_refresh") as req_mock:
        hass.states.async_set("binary_sensor.win_1", "on")
        await hass.async_block_till_done()
        req_mock.assert_called_once()

    # Bare-string CONF_WINDOW_SENSORS watches the whole entity ID (not characters), and None/int
    # degrade cleanly without TypeError.
    lung_sub = coord.lung_room_subentry
    assert lung_sub is not None
    hass.config_entries.async_update_subentry(
        entry,
        lung_sub,
        data={**lung_sub.data, CONF_WINDOW_SENSORS: "  binary_sensor.bare_win  "},
    )
    with patch(
        "custom_components.kraut_control.coordinator.async_track_state_change_event",
        wraps=async_track_state_change_event,
    ) as track_spy:
        coord.async_start_listeners()
        assert "binary_sensor.bare_win" in track_spy.call_args.args[1]

    lung_sub = coord.lung_room_subentry
    assert lung_sub is not None
    for bad_windows in (None, 123, {"binary_sensor.bad": True}):
        hass.config_entries.async_update_subentry(
            entry,
            lung_sub,
            data={**lung_sub.data, CONF_WINDOW_SENSORS: bad_windows},
        )
        coord.async_start_listeners()
        assert coord._unsub_critical is not None

    # Calling async_start_listeners while unloading stops existing listeners and skips attaching.
    coord._unloading = True
    coord.async_start_listeners()
    assert coord._unsub_critical is None


async def test_immediate_refresh_and_scheduled_snapshot_tasks_and_update_data(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Cover coalescing, exception logging, cancellation, task-identity guards, and tick cleanup."""
    coord, _ = _make_coordinator(hass, entry_id="01KRAUTTASKS00000000001")

    # 1) Immediate refresh: eager failure clears task immediately without pinning finished Task;
    #    suspended failure also logs and clears task & pending flags.
    with (
        caplog.at_level(logging.ERROR, logger=coord_mod.__name__),
        patch.object(coord, "async_refresh", AsyncMock(side_effect=RuntimeError("boom eager"))),
    ):
        coord._pending_immediate_refresh = True
        coord._request_immediate_refresh()
        assert coord._immediate_refresh_task is None
    assert coord._pending_immediate_refresh is False
    assert "Unexpected error during immediate refresh" in caplog.text

    caplog.clear()
    fail_started = asyncio.Event()
    fail_release = asyncio.Event()

    async def _suspended_fail_refresh() -> None:
        fail_started.set()
        await fail_release.wait()
        raise RuntimeError("boom suspended")

    with (
        caplog.at_level(logging.ERROR, logger=coord_mod.__name__),
        patch.object(coord, "async_refresh", side_effect=_suspended_fail_refresh),
    ):
        coord._request_immediate_refresh()
        fail_task = coord._immediate_refresh_task
        assert fail_task is not None
        await fail_started.wait()
        coord._request_immediate_refresh()
        assert coord._pending_immediate_refresh is True
        fail_release.set()
        await fail_task
    assert coord._immediate_refresh_task is None
    assert coord._pending_immediate_refresh is False
    assert "Unexpected error during immediate refresh" in caplog.text

    # 2) Immediate refresh: coalescing runs two passes and exits cleanly on idle.
    runs = 0
    pass1_started = asyncio.Event()
    pass1_release = asyncio.Event()

    async def _coalesced_refresh() -> None:
        nonlocal runs
        runs += 1
        if runs == 1:
            pass1_started.set()
            await pass1_release.wait()

    with patch.object(coord, "async_refresh", side_effect=_coalesced_refresh):
        coord._request_immediate_refresh()
        coal_task = coord._immediate_refresh_task
        assert coal_task is not None
        await pass1_started.wait()
        coord._request_immediate_refresh()
        assert coord._pending_immediate_refresh is True
        pass1_release.set()
        await coal_task
    assert runs == 2
    assert coord._immediate_refresh_task is None

    # 3) Immediate refresh: CancelledError re-raises and cleans up task ref; unloading is a no-op.
    started = asyncio.Event()
    blocker = asyncio.Event()

    async def _blocking_refresh() -> None:
        started.set()
        await blocker.wait()

    with patch.object(coord, "async_refresh", side_effect=_blocking_refresh):
        coord._request_immediate_refresh()
        task = coord._immediate_refresh_task
        assert task is not None
        await started.wait()
        # Coalescing while task is active sets _pending_immediate_refresh without spawning a 2nd.
        coord._request_immediate_refresh()
        assert coord._pending_immediate_refresh is True
        assert coord._immediate_refresh_task is task
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    assert coord._immediate_refresh_task is None
    assert coord._pending_immediate_refresh is False

    # Unloading short-circuits _request_immediate_refresh and _async_run_immediate_refresh;
    # replaced task reference is preserved by the task-identity guard.
    sentinel_task = asyncio.create_task(asyncio.sleep(0))
    coord._immediate_refresh_task = sentinel_task
    coord._unloading = True
    coord._request_immediate_refresh()
    await coord._async_run_immediate_refresh()
    assert coord._immediate_refresh_task is sentinel_task
    await sentinel_task
    coord._immediate_refresh_task = None
    coord._unloading = False

    # 4) Scheduled snapshot: queue ignored while unloading; eager & suspended runner paths.
    req = _make_snapshot_request()
    coord._unloading = True
    coord.queue_scheduled_snapshot(req)
    assert coord._pending_snapshot_request is None
    coord._start_scheduled_snapshot_task(req)
    assert coord._scheduled_snapshot_task is None
    coord._unloading = False

    # Eager failure does not pin a finished Task.
    caplog.clear()
    with (
        caplog.at_level(logging.ERROR, logger=coord_mod.__name__),
        patch(
            "custom_components.kraut_control.coordinator._async_maybe_capture_scheduled_snapshot_impl",
            AsyncMock(side_effect=RuntimeError("camera boom")),
        ),
    ):
        coord._start_scheduled_snapshot_task(req)
        assert coord._scheduled_snapshot_task is None
    assert "Unexpected error during scheduled snapshot capture" in caplog.text

    # Suspended normal completion clears _scheduled_snapshot_task in finally.
    snap_ok_started = asyncio.Event()
    snap_ok_release = asyncio.Event()

    async def _ok_snap(*_args: object, **_kwargs: object) -> bool:
        snap_ok_started.set()
        await snap_ok_release.wait()
        return True

    with patch(
        "custom_components.kraut_control.coordinator._async_maybe_capture_scheduled_snapshot_impl",
        side_effect=_ok_snap,
    ):
        coord._start_scheduled_snapshot_task(req)
        ok_task = coord._scheduled_snapshot_task
        assert ok_task is not None
        await snap_ok_started.wait()
        snap_ok_release.set()
        await ok_task
    assert coord._scheduled_snapshot_task is None

    # CancelledError re-raises and skips clearing if task ref was already replaced.
    snap_started = asyncio.Event()
    snap_blocker = asyncio.Event()

    async def _slow_snap(*_args: object, **_kwargs: object) -> bool:
        snap_started.set()
        await snap_blocker.wait()
        return False

    with patch(
        "custom_components.kraut_control.coordinator._async_maybe_capture_scheduled_snapshot_impl",
        side_effect=_slow_snap,
    ):
        coord._start_scheduled_snapshot_task(req)
        snap_task = coord._scheduled_snapshot_task
        assert snap_task is not None
        await snap_started.wait()
        # Overlapping start while active is a no-op.
        coord._start_scheduled_snapshot_task(req)
        assert coord._scheduled_snapshot_task is snap_task
        # Replace ref before cancelling to cover the `is not asyncio.current_task()` branch.
        other_task = asyncio.create_task(asyncio.sleep(0))
        coord._scheduled_snapshot_task = other_task
        snap_task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await snap_task
        assert coord._scheduled_snapshot_task is other_task
        await other_task
        coord._scheduled_snapshot_task = None

    # 5) _async_update_data: unloading before lock, unloading while waiting on lock,
    # tick failure clears pending snapshot request, and unloading mid-tick skips snapshot start.
    cached = _make_coord_data()
    coord.data = cached
    coord._unloading = True
    assert await coord._async_update_data() is cached
    coord.data = None
    with pytest.raises(UpdateFailed, match="Coordinator is unloading"):
        await coord._async_update_data()
    coord._unloading = False

    # Flip _unloading while a caller is waiting to enter _tick_lock.
    async with coord.tick_lock:
        waiter = asyncio.create_task(coord._async_update_data())
        await asyncio.sleep(0)
        coord._unloading = True
    with pytest.raises(UpdateFailed, match="Coordinator is unloading"):
        await waiter
    coord._unloading = False

    # Tick queues a snapshot and then fails -> _in_tick and _pending_snapshot_request reset cleanly.
    async def _failing_tick(c: KrautControlCoordinator) -> GrowboxCoordinatorData:
        c.queue_scheduled_snapshot(req)
        raise RuntimeError("tick failure")

    with (
        patch(
            "custom_components.kraut_control.coordinator.async_execute_tick",
            side_effect=_failing_tick,
        ),
        pytest.raises(RuntimeError, match="tick failure"),
    ):
        await coord._async_update_data()
    assert coord._in_tick is False
    assert coord._pending_snapshot_request is None

    # Tick succeeds and queues snapshot, but _unloading flips before lock releases -> no task.
    async def _unloading_tick(c: KrautControlCoordinator) -> GrowboxCoordinatorData:
        c.queue_scheduled_snapshot(req)
        c._unloading = True
        return cached

    with (
        patch(
            "custom_components.kraut_control.coordinator.async_execute_tick",
            side_effect=_unloading_tick,
        ),
        patch.object(coord, "_start_scheduled_snapshot_task") as start_snap_mock,
    ):
        assert await coord._async_update_data() is cached
        start_snap_mock.assert_not_called()
    coord._unloading = False

    # Normal tick with queued snapshot starts the snapshot task after releasing _tick_lock.
    async def _normal_snap_tick(c: KrautControlCoordinator) -> GrowboxCoordinatorData:
        c.queue_scheduled_snapshot(req)
        return cached

    with (
        patch(
            "custom_components.kraut_control.coordinator.async_execute_tick",
            side_effect=_normal_snap_tick,
        ),
        patch.object(coord, "_start_scheduled_snapshot_task") as start_snap_mock,
    ):
        assert await coord._async_update_data() is cached
        start_snap_mock.assert_called_once_with(req)


async def test_schedule_pulse_wakeup_utc_floor_cancel_and_fire(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Pulse wakeup normalizes naive/offset timestamps, applies 500ms floor, and fires refresh."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    coord, _ = _make_coordinator(hass, entry_id="01KRAUTPULSE00000000001")

    # None or unloading does not schedule.
    coord._schedule_pulse_wakeup(None)
    assert coord._unsub_pulse_timer is None
    coord._unloading = True
    coord._schedule_pulse_wakeup(datetime(2026, 6, 15, 12, 0, 5, tzinfo=UTC))
    assert coord._unsub_pulse_timer is None
    coord._unloading = False

    # Past naive datetime is clamped to utcnow + 500ms without raising TypeError.
    scheduled_points: list[datetime] = []
    captured_cb: list[Any] = []
    unsub_calls = 0

    def _fake_track(
        _hass: HomeAssistant,
        action: Any,
        point_in_time: datetime,
    ) -> CALLBACK_TYPE:
        scheduled_points.append(point_in_time)
        captured_cb.append(action)

        def _unsub() -> None:
            nonlocal unsub_calls
            unsub_calls += 1

        return _unsub

    with patch(
        "custom_components.kraut_control.coordinator.async_track_point_in_utc_time",
        side_effect=_fake_track,
    ):
        coord._schedule_pulse_wakeup(datetime(2026, 6, 15, 11, 59, 0))
        assert scheduled_points[-1] == datetime(2026, 6, 15, 12, 0, 0, 500000, tzinfo=UTC)

        # Scheduling a future offset-aware timestamp cancels the previous timer and converts to UTC.
        coord._schedule_pulse_wakeup(datetime(2026, 6, 15, 14, 0, 10, tzinfo=_PLUS_2))
        assert unsub_calls == 1
        assert scheduled_points[-1] == datetime(2026, 6, 15, 12, 0, 10, tzinfo=UTC)

        # Firing the timer callback clears _unsub_pulse_timer and requests immediate refresh.
        with patch.object(coord, "_request_immediate_refresh") as req_mock:
            captured_cb[-1](datetime(2026, 6, 15, 12, 0, 10, tzinfo=UTC))
            assert coord._unsub_pulse_timer is None
            req_mock.assert_called_once()

        # Scheduling then calling async_stop_listeners cancels active pulse timer cleanly.
        coord._schedule_pulse_wakeup(datetime(2026, 6, 15, 12, 0, 20, tzinfo=UTC))
        assert coord._unsub_pulse_timer is not None
        coord.async_stop_listeners()
        assert coord._unsub_pulse_timer is None
        assert unsub_calls == 2


async def test_shutdown_entry_cancels_tasks_and_unregisters_even_on_save_failure(
    hass: HomeAssistant,
) -> None:
    """Shutdown cancels both background tasks and always unregisters room if store save fails."""
    hass.states.async_set(
        "select.sd_kwl", "low", {"options": ["inactive", "low", "medium", "high"]}
    )
    grace = StartupGraceTracker(hass)
    arbiter = LungRoomDomainCoordinator(hass, startup_grace=grace)
    coord, _ = _make_coordinator(
        hass,
        entry_id="01KRAUTSDFAIL0000000001",
        subentries_data=[
            {
                "subentry_id": "sub_sd_lr",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shutdown Room",
                "unique_id": "shutdown_room",
                "data": {
                    CONF_ROOM_NAME: "Shutdown Room",
                    CONF_ROOM_VENTILATION_ENTITY: "select.sd_kwl",
                },
            }
        ],
        domain_arbiter=arbiter,
        startup_grace=grace,
    )
    assert arbiter.shared_room_count == 1
    assert coord.store._on_save is not None

    # Attach two running background tasks to confirm both are cancelled before awaiting.
    gate = asyncio.Event()

    async def _hang() -> None:
        await gate.wait()

    t1 = asyncio.create_task(_hang())
    t2 = asyncio.create_task(_hang())
    coord._immediate_refresh_task = t1
    coord._scheduled_snapshot_task = t2

    # Save failure during persist_state=True must STILL detach store callback and unregister room.
    with (
        patch.object(coord.store, "async_save", AsyncMock(side_effect=OSError("disk full"))),
        pytest.raises(OSError, match="disk full"),
    ):
        await coord.async_shutdown_entry(persist_state=True)

    assert t1.cancelled() and t2.cancelled()
    assert coord._immediate_refresh_task is None
    assert coord._scheduled_snapshot_task is None
    assert coord.store._on_save is None
    assert arbiter.shared_room_count == 0

    # Calling shutdown again with already-done tasks and persist_state=False is an idempotent no-op.
    done_task = asyncio.create_task(asyncio.sleep(0))
    await done_task
    coord._immediate_refresh_task = done_task
    await coord.async_shutdown_entry(persist_state=False)
    assert coord._immediate_refresh_task is None


async def test_safety_guards_camera_blocking_and_tent_exclusion_normalization(
    hass: HomeAssistant,
) -> None:
    """Cover P0 checks, Invariant #4 camera guard, and tent exclusion UTC/bare-str handling."""
    hass.states.async_set("binary_sensor.guard_leak", "off")
    adapter = SwitchActuatorAdapter(
        hass,
        actuator_id="fan.tent_exh",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.tent_exh",
    )
    coord, entry = _make_coordinator(
        hass,
        entry_id="01KRAUTSAFE000000000001",
        options={CONF_LEAK_SENSOR: "binary_sensor.guard_leak"},
        state=StoredGrowboxState(active_phase=GrowthPhase.LATE_FLOWER),
        adapters={"fan.tent_exh": adapter},
    )

    # 1) Live leak detection: off/unavailable/unconfigured -> False; on -> True.
    assert coord.is_live_leak_detected() is False
    hass.states.async_set("binary_sensor.guard_leak", "unavailable")
    assert coord.is_live_leak_detected() is False
    hass.states.async_set("binary_sensor.guard_leak", "on")
    assert coord.is_live_leak_detected() is True
    assert coord.active_p0_emergency_reason() == ControllerStatus.EMERGENCY_LEAK_LOCKOUT.value

    # 2) Thermal shutoff: latched counter OR data.result.status == EMERGENCY_THERMAL_CUTOFF.
    hass.states.async_set("binary_sensor.guard_leak", "off")
    assert coord.active_p0_emergency_reason() is None
    coord.stored_state.counters = PersistentCounters(thermal_shutoff_latched=True)
    assert coord.active_p0_emergency_reason() == ControllerStatus.EMERGENCY_THERMAL_CUTOFF.value
    coord.stored_state.counters = PersistentCounters(thermal_shutoff_latched=False)
    coord.data = _make_coord_data(status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF)
    assert coord.active_p0_emergency_reason() == ControllerStatus.EMERGENCY_THERMAL_CUTOFF.value
    coord.data = _make_coord_data(status=ControllerStatus.OPTIMAL)
    assert coord.active_p0_emergency_reason() is None

    # 3) Camera capture guard: lit allows; leak/thermal/standby/dark block; flowering ignores allow_dark.
    with patch.object(coord, "is_currently_lights_on", return_value=True):
        assert coord.camera_capture_block_key() is None
        # Live leak counts as dark -> flowering guard blocks even with allow_dark=True.
        hass.states.async_set("binary_sensor.guard_leak", "on")
        assert (
            coord.camera_capture_block_key(allow_dark=True)
            == "dark_period_flowering_snapshot_blocked"
        )
        hass.states.async_set("binary_sensor.guard_leak", "off")
        # Previous tick status EMERGENCY_LEAK_LOCKOUT still blocks until next tick restores light.
        coord.data = _make_coord_data(status=ControllerStatus.EMERGENCY_LEAK_LOCKOUT)
        assert (
            coord.camera_capture_block_key(allow_dark=True)
            == "dark_period_flowering_snapshot_blocked"
        )
        # Switch to non-flowering phase (DRYING): allow_dark=False blocks, allow_dark=True permits.
        coord.stored_state.active_phase = GrowthPhase.DRYING
        assert coord.camera_capture_block_key(allow_dark=False) == "dark_period_snapshot_blocked"
        assert coord.camera_capture_block_key(allow_dark=True) is None

    # Unconfigured leak sensor returns False cleanly.
    hass.config_entries.async_update_entry(entry, options={})
    assert coord.is_live_leak_detected() is False

    # 4) apply_tent_actuator_exclusion: bare str, blank IDs, naive/offset UTC normalization, clear.
    coord.stored_state.manual_holds["fan.tent_exh"] = _NOW + timedelta(minutes=20)
    coord.override_tracker.restore_holds({"fan.tent_exh": _NOW + timedelta(minutes=20)})
    coord.apply_tent_actuator_exclusion(
        "  fan.tent_exh  ",
        excluded=True,
        until_utc=datetime(2026, 6, 15, 14, 30, tzinfo=_PLUS_2),
    )
    expected_utc = datetime(2026, 6, 15, 12, 30, tzinfo=UTC)
    assert coord.stored_state.excluded_actuators["fan.tent_exh"] == expected_utc
    assert "fan.tent_exh" not in coord.stored_state.manual_holds
    assert coord.override_tracker.exclusion_state("fan.tent_exh", now_utc=_NOW) == (
        True,
        expected_utc,
    )

    # Naive deadline + blanks in list normalize cleanly to UTC and skip blank IDs.
    coord.apply_tent_actuator_exclusion(
        ["  ", "fan.tent_exh"],
        excluded=True,
        until_utc=datetime(2026, 6, 15, 13, 0),
    )
    assert list(coord.stored_state.excluded_actuators) == ["fan.tent_exh"]
    assert coord.stored_state.excluded_actuators["fan.tent_exh"] == datetime(
        2026, 6, 15, 13, 0, tzinfo=UTC
    )

    # Indefinite exclusion (until_utc=None) and clear (excluded=False).
    coord.apply_tent_actuator_exclusion(["fan.tent_exh"], excluded=True, until_utc=None)
    assert coord.stored_state.excluded_actuators["fan.tent_exh"] is None
    coord.apply_tent_actuator_exclusion(["fan.tent_exh"], excluded=False, until_utc=None)
    assert "fan.tent_exh" not in coord.stored_state.excluded_actuators
    assert coord.override_tracker.is_excluded("fan.tent_exh", now_utc=_NOW) is False


async def test_resolve_effective_photoperiod_utc_and_completion_scoping(
    hass: HomeAssistant,
) -> None:
    """Photoperiod resolution normalizes naive/offset times and scopes shift completion carry-over."""
    await hass.config.async_set_time_zone("UTC")
    coord, _ = _make_coordinator(
        hass,
        entry_id="01KRAUTPHOTO00000000001",
        data={CONF_LIGHTS_ON_TIME: "06:00:00"},
        state=StoredGrowboxState(active_phase=GrowthPhase.EARLY_FLOWER),
    )

    # Before first tick (data is None), controller_config/effective_targets build fresh.
    assert coord.controller_config().lights_on_time == time(6, 0)
    assert coord.effective_targets().phase is GrowthPhase.EARLY_FLOWER

    # Naive now_utc and offset-aware now_utc both evaluate cleanly without TypeError.
    res_naive = coord.resolve_effective_photoperiod(datetime(2026, 6, 15, 12, 0))
    assert res_naive.window.is_lights_on is True
    res_offset = coord.resolve_effective_photoperiod(datetime(2026, 6, 15, 22, 0, tzinfo=_PLUS_2))
    assert res_offset.window.is_lights_on is False
    assert (
        coord.resolve_effective_photoperiod(
            datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            fresh_config=True,
        ).window.is_lights_on
        is True
    )
    with patch(
        "custom_components.kraut_control.coordinator.dt_util.utcnow",
        return_value=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
    ):
        assert coord.is_currently_lights_on() is True

    # Shift completion tick: snapshot.config holds old 06:00, result holds completed 08:00.
    old_cfg = ControllerConfig(lights_on_time=time(6, 0))
    coord.data = _make_coord_data(
        now_utc=datetime(2026, 6, 15, 7, 0, tzinfo=UTC),
        cfg=old_cfg,
        phase=GrowthPhase.EARLY_FLOWER,
        completed_lights_on_time=time(8, 0),
    )
    assert coord.controller_config() is old_cfg
    assert coord.effective_targets() is coord.data.snapshot.targets

    # Default call and explicit cfg=snapshot.config inherit completed_lights_on_time (08:00 -> dark at 07:00).
    at_07 = datetime(2026, 6, 15, 7, 0, tzinfo=UTC)
    res_default = coord.resolve_effective_photoperiod(at_07, at_07)
    assert res_default.effective_lights_on_time == time(8, 0)
    assert res_default.completed_lights_on_time == time(8, 0)
    assert res_default.window.is_lights_on is False

    res_snap_cfg = coord.resolve_effective_photoperiod(at_07, at_07, cfg=old_cfg)
    assert res_snap_cfg.effective_lights_on_time == time(8, 0)

    # Fresh ControllerConfig (e.g. next tick after user changed lights_on_time to 05:00)
    # must NOT be overridden by stale completed_lights_on_time from the previous tick!
    fresh_cfg = ControllerConfig(lights_on_time=time(5, 0))
    res_fresh_cfg = coord.resolve_effective_photoperiod(
        at_07,
        at_07,
        cfg=fresh_cfg,
        targets=coord.build_effective_targets(),
        counters=PersistentCounters(),
    )
    assert res_fresh_cfg.effective_lights_on_time == time(5, 0)
    assert res_fresh_cfg.completed_lights_on_time is None
    assert res_fresh_cfg.window.is_lights_on is True

    # Active shift overrides completed_lights_on_time carry-over.
    active_shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(7, 0),
        target_time=time(9, 0),
        next_step_at_utc=datetime(2026, 6, 16, 7, 0, tzinfo=UTC),
        step_direction=1,
        max_minutes_per_day=30,
        completed_steps=2,
        total_steps=6,
    )
    res_active = coord.resolve_effective_photoperiod(
        at_07,
        at_07,
        counters=PersistentCounters(lights_on_shift=active_shift),
    )
    assert res_active.active_shift is not None
    assert res_active.completed_lights_on_time is None


async def test_sync_entry_helpers_and_update_option_value_rollback_and_unloading(
    hass: HomeAssistant,
) -> None:
    """Cover in-place entry syncs, option rollback on save error, sidebar sync, and unload guards."""
    hass.states.async_set("sensor.opt_t", "24.0")
    hass.states.async_set("sensor.opt_h", "55.0")
    entry = make_growbox_entry(
        entry_id="01KRAUTOPTVAL0000000001",
        unique_id="opt_val_tent",
        name="Option Tent",
        temp_sensors=("sensor.opt_t",),
        humidity_sensors=("sensor.opt_h",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        lights_on_time="06:00:00",
        operating_mode=OperatingMode.MANUAL.value,
        options={OPT_MANUAL_TARGET_MODE: ManualTargetMode.TEMP_VPD.value},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # 1) _sync_active_entry_genetics: blank & unchanged are no-ops; changed updates in place.
    with patch("custom_components.kraut_control.coordinator.update_entry_in_place") as upd_spy:
        coord._sync_active_entry_genetics("   ")
        coord._sync_active_entry_genetics(GeneticsType.PHOTOPERIOD.value)
        upd_spy.assert_not_called()
    coord._sync_active_entry_genetics(f"  {GeneticsType.AUTOFLOWER.value}  ")
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.AUTOFLOWER.value
    assert entry.state is ConfigEntryState.LOADED

    # 2) _sync_active_entry_lights_on_time: unchanged is no-op; changed formats HH:MM:SS in place.
    with patch("custom_components.kraut_control.coordinator.update_entry_in_place") as upd_spy:
        coord._sync_active_entry_lights_on_time(time(6, 0))
        upd_spy.assert_not_called()
    coord._sync_active_entry_lights_on_time(time(7, 30, 15))
    assert entry.data[CONF_LIGHTS_ON_TIME] == "07:30:15"

    # 3) Option without sidebar sync updates & refreshes without calling sidebar sync; unset pops.
    with (
        patch(
            "custom_components.kraut_control.coordinator.async_sync_sidebar_dashboard",
            new_callable=AsyncMock,
        ) as sidebar_mock,
        patch(
            "custom_components.kraut_control.coordinator.async_notify_frontend_update"
        ) as notify_mock,
    ):
        await coord.async_update_option_value(OPT_MAX_LIGHT_INTENSITY_PCT, 80.0)
        assert entry.options[OPT_MAX_LIGHT_INTENSITY_PCT] == 80.0
        sidebar_mock.assert_not_awaited()
        notify_mock.assert_called()

        await coord.async_update_option_value(OPT_MAX_LIGHT_INTENSITY_PCT, None, unset=True)
        assert OPT_MAX_LIGHT_INTENSITY_PCT not in entry.options
        sidebar_mock.assert_not_awaited()

    # 4) Option with sync_sidebar=True invokes async_sync_sidebar_dashboard.
    with patch(
        "custom_components.kraut_control.coordinator.async_sync_sidebar_dashboard",
        new_callable=AsyncMock,
    ) as sidebar_mock:
        await coord.async_update_option_value(OPT_VPD_OFFSET_KPA, 0.1)
        assert entry.options[OPT_VPD_OFFSET_KPA] == 0.1
        sidebar_mock.assert_awaited_once()

    # 5) OPT_MANUAL_TARGET_MODE save failure rolls back BOTH counters AND leaves entry.options intact!
    seeded_loop = ClimateLoopState(
        pi_integral_error=6.5,
        heater_latched=True,
        room_to_tent_gain=0.72,
        lung_cool_no_benefit=True,
    )
    coord.stored_state.counters = replace(coord.stored_state.counters, climate_loop=seeded_loop)
    for exc_cls in (OSError, asyncio.CancelledError):
        with (
            patch.object(coord.store, "async_save", AsyncMock(side_effect=exc_cls("save failed"))),
            patch.object(coord, "async_refresh", new_callable=AsyncMock) as refresh_mock,
            pytest.raises(exc_cls),
        ):
            await coord.async_update_option_value(
                OPT_MANUAL_TARGET_MODE, ManualTargetMode.TEMP_RH.value
            )
        assert coord.stored_state.counters.climate_loop == seeded_loop
        assert entry.options[OPT_MANUAL_TARGET_MODE] == ManualTargetMode.TEMP_VPD.value
        refresh_mock.assert_not_awaited()

    # 6) Successful OPT_MANUAL_TARGET_MODE switch resets PI integral, keeps learned gain, saves.
    with patch.object(coord, "async_refresh", new_callable=AsyncMock):
        await coord.async_update_option_value(
            OPT_MANUAL_TARGET_MODE, ManualTargetMode.TEMP_RH.value
        )
    assert entry.options[OPT_MANUAL_TARGET_MODE] == ManualTargetMode.TEMP_RH.value
    assert coord.stored_state.counters.climate_loop.pi_integral_error == 0.0
    assert coord.stored_state.counters.climate_loop.heater_latched is False
    assert coord.stored_state.counters.climate_loop.room_to_tent_gain == 0.72
    assert coord.stored_state.counters.climate_loop.lung_cool_no_benefit is True

    # Same value or non-MANUAL mode skips climate-loop reset and store save.
    with patch.object(coord.store, "async_save", new_callable=AsyncMock) as save_mock:
        await coord.async_update_option_value(
            OPT_MANUAL_TARGET_MODE, ManualTargetMode.TEMP_RH.value
        )
        save_mock.assert_not_awaited()
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
    with patch.object(coord.store, "async_save", new_callable=AsyncMock) as save_mock:
        await coord.async_update_option_value(
            OPT_MANUAL_TARGET_MODE, ManualTargetMode.VPD_ONLY.value
        )
        save_mock.assert_not_awaited()

    # 7) Unloading guards: before lock, while awaiting lock, and mid-save.
    coord._unloading = True
    with patch.object(coord, "async_refresh", new_callable=AsyncMock) as refresh_mock:
        await coord.async_update_option_value(OPT_VPD_OFFSET_KPA, 0.2)
        assert entry.options[OPT_VPD_OFFSET_KPA] == 0.1
        refresh_mock.assert_not_awaited()
    coord._unloading = False

    # Unloading flips while awaiting tick_lock.
    async with coord.tick_lock:
        opt_task = asyncio.create_task(coord.async_update_option_value(OPT_VPD_OFFSET_KPA, 0.2))
        await asyncio.sleep(0)
        coord._unloading = True
    await opt_task
    assert entry.options[OPT_VPD_OFFSET_KPA] == 0.1
    coord._unloading = False

    # Unloading flips during store.async_save inside tick_lock -> skips post-lock refresh.
    coord.stored_state.operating_mode = OperatingMode.MANUAL
    orig_save = coord.store.async_save

    async def _unload_during_save(st: StoredGrowboxState) -> None:
        await orig_save(st)
        coord._unloading = True

    with (
        patch.object(coord.store, "async_save", side_effect=_unload_during_save),
        patch.object(coord, "async_refresh", new_callable=AsyncMock) as refresh_mock,
    ):
        await coord.async_update_option_value(
            OPT_MANUAL_TARGET_MODE, ManualTargetMode.RH_ONLY.value
        )
        refresh_mock.assert_not_awaited()
    assert entry.options[OPT_MANUAL_TARGET_MODE] == ManualTargetMode.RH_ONLY.value
    coord._unloading = False

    assert await hass.config_entries.async_unload(entry.entry_id)
