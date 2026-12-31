"""Unit and integration tests for ``coordinator.run_actions``."""

from __future__ import annotations

import asyncio
import logging
import math
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_GENETICS_TYPE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_RECIPE_NAME,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import run_actions as ra
from custom_components.kraut_control.engine import (
    ClimateLoopState,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    LightsOnShiftState,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
)
from custom_components.kraut_control.persistence import (
    JournalMedia,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
)
from custom_components.kraut_control.persistence.store import MAX_PHASE_CHANGE_ENTRIES_PER_RUN

from ._helpers import async_noop_service, get_shared_room, setup_tent

_PLUS_2 = timezone(timedelta(hours=2))


def _listen_activity_events(
    hass: HomeAssistant,
) -> tuple[list[Event[dict[str, Any]]], Callable[[], None]]:
    """Attach a synchronous ``@callback`` listener to capture Logbook activity events."""
    events: list[Event[dict[str, Any]]] = []

    @callback
    def _capture(event: Event[dict[str, Any]]) -> None:
        events.append(event)

    return events, hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _capture)


def _register_noop_services(hass: HomeAssistant) -> None:
    for dom, srvs in (
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("light", ("turn_on", "turn_off")),
        ("switch", ("turn_on", "turn_off")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, async_noop_service)


async def _setup_tent(
    hass: HomeAssistant,
    *,
    name: str = "Action Tent",
    entry_id: str = "act_tent_1",
    temp_sensor: str = "sensor.act_t",
    rh_sensor: str = "sensor.act_h",
    initial_phase: str = GrowthPhase.EARLY_FLOWER.value,
    operating_mode: str = OperatingMode.AUTOPILOT.value,
    genetics_type: str = GeneticsType.PHOTOPERIOD.value,
    lights_on_time: str = "06:00:00",
    options: dict[str, Any] | None = None,
    subentries_data: list[dict[str, Any]] | None = None,
) -> MockConfigEntry:
    await hass.config.async_set_time_zone("UTC")
    _register_noop_services(hass)
    return await setup_tent(
        hass,
        entry_id=entry_id,
        unique_id=entry_id.lower(),
        name=name,
        temp_sensor=temp_sensor,
        humidity_sensor=rh_sensor,
        humidity_state="52.0",
        exhaust_fan="fan.act_exh",
        exhaust_fan_attrs={"percentage": 35, "supported_features": 1},
        grow_light="light.act_led",
        grow_light_attrs={"brightness": 180},
        initial_phase=initial_phase,
        operating_mode=operating_mode,
        genetics_type=genetics_type,
        lights_on_time=lights_on_time,
        options=options,
        subentries_data=subentries_data,
    )


def test_public_exports_and_pure_helpers() -> None:
    """Verify explicit exports, timestamp clamping, int coercion, snapping, and state snapshots."""
    assert ra.CUSTOM_PHASE_PREFIX == "recipe:"
    assert set(ra.__all__) == {
        "CUSTOM_PHASE_PREFIX",
        "FireShutdownInspection",
        "LightsOnShiftResult",
        "async_acknowledge_fire_shutdown",
        "async_finish_run",
        "async_reset_carbon_filter_wear",
        "async_reset_setup_recommendations",
        "async_resume_autopilot",
        "async_select_phase_option",
        "async_set_operating_mode",
        "async_set_phase_day",
        "async_set_phase_plan",
        "async_shift_lights_on_time",
        "async_snooze_action_hint",
        "async_start_maintenance_pause",
        "async_start_new_run",
        "async_sync_reconfigured_state",
        "async_trigger_inspection_light",
        "async_update_run_metadata",
        "inspect_entry_fire_shutdown_state",
        "inspect_fire_shutdown_state",
        "seed_missing_manual_targets",
    }

    # _safe_add_minutes normalizes naive and offset timestamps to UTC and clamps at datetime.max
    base_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    assert ra._safe_add_minutes(base_utc, 15.0) == datetime(2026, 6, 15, 12, 15, tzinfo=UTC)
    assert ra._safe_add_minutes(datetime(2026, 6, 15, 12, 0), 10.0) == datetime(
        2026, 6, 15, 12, 10, tzinfo=UTC
    )
    assert ra._safe_add_minutes(datetime(2026, 6, 15, 14, 0, tzinfo=_PLUS_2), 5.0) == datetime(
        2026, 6, 15, 12, 5, tzinfo=UTC
    )
    near_max = datetime.max.replace(tzinfo=UTC) - timedelta(minutes=2)
    assert ra._safe_add_minutes(near_max, 10.0) == datetime.max.replace(tzinfo=UTC)

    # _parse_clamped_int & _sanitize_clamped_int reject bool/non-finite and handle huge ints
    assert ra._parse_clamped_int(14, minimum=1, maximum=365) == 14
    assert ra._parse_clamped_int(0, minimum=1, maximum=365) == 1
    assert ra._parse_clamped_int(10**400, minimum=1, maximum=365) == 365
    assert ra._parse_clamped_int(21.9, minimum=1, maximum=365) == 21
    assert ra._parse_clamped_int(True, minimum=1, maximum=365) is None
    assert ra._parse_clamped_int(False, minimum=1, maximum=365) is None
    assert ra._parse_clamped_int(float("nan"), minimum=1, maximum=365) is None
    assert ra._parse_clamped_int(float("inf"), minimum=1, maximum=365) is None
    assert ra._parse_clamped_int("20", minimum=1, maximum=365) is None
    assert ra._sanitize_clamped_int(True, minimum=5, maximum=120, default=30) == 30
    assert ra._sanitize_clamped_int(45, minimum=5, maximum=120, default=30) == 45

    # _snap_to_bound snaps to step increments and clamps to TUNING_BOUNDS
    assert ra._snap_to_bound(23.24, OPT_MANUAL_TARGET_TEMP_C, step_inv=2.0, decimals=1) == 23.0
    assert ra._snap_to_bound(99.0, OPT_MANUAL_TARGET_TEMP_C, step_inv=2.0, decimals=1) == 32.0
    assert ra._snap_to_bound(-5.0, OPT_MANUAL_TARGET_TEMP_C, step_inv=2.0, decimals=1) == 12.0

    # _snapshot_stored_state / _restore_stored_state restore scalars, dicts, and lists in place
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        operating_mode=OperatingMode.AUTOPILOT,
        manual_holds={"fan.a": base_utc},
        current_run_phase_plan={"early_veg": 20},
        current_run_journal=[
            RunJournalEntry(
                entry_id="e1",
                timestamp_utc=base_utc,
                run_day=1,
                phase=GrowthPhase.EARLY_FLOWER.value,
                phase_day=1,
                content="original",
            )
        ],
    )
    holds_ref = state.manual_holds
    snap = ra._snapshot_stored_state(state)
    state.active_phase = GrowthPhase.CURING
    state.manual_holds.clear()
    state.current_run_phase_plan = {"drying": 10}
    state.current_run_journal = []
    ra._restore_stored_state(state, snap)
    assert state.active_phase is GrowthPhase.EARLY_FLOWER
    assert state.manual_holds is holds_ref
    assert state.manual_holds == {"fan.a": base_utc}
    assert state.current_run_phase_plan == {"early_veg": 20}
    assert len(state.current_run_journal) == 1
    assert state.current_run_journal[0].entry_id == "e1"


async def test_seed_missing_manual_targets_all_branches(hass: HomeAssistant) -> None:
    """Cover full seeding, partial seeding, post-harvest VPD derivation, and no-op early exit."""
    entry = await _setup_tent(hass, initial_phase=GrowthPhase.LATE_FLOWER.value)
    coord = entry.runtime_data.coordinator

    # Partial pre-populated temp/RH preserves existing values and seeds only missing keys
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            OPT_MANUAL_TARGET_TEMP_C: 26.0,
            OPT_MANUAL_TARGET_RH_PCT: 50.0,
        },
    )
    ra.seed_missing_manual_targets(coord)
    assert entry.options[OPT_MANUAL_TARGET_TEMP_C] == 26.0
    assert entry.options[OPT_MANUAL_TARGET_RH_PCT] == 50.0
    assert OPT_MANUAL_TARGET_VPD_KPA in entry.options

    # All three keys present -> early return without calling update_entry_in_place
    with patch.object(ra, "update_entry_in_place") as mock_upd:
        ra.seed_missing_manual_targets(coord)
        mock_upd.assert_not_called()

    # Missing only temp when VPD & RH are already present
    opts_no_temp = dict(entry.options)
    opts_no_temp.pop(OPT_MANUAL_TARGET_TEMP_C)
    hass.config_entries.async_update_entry(entry, options=opts_no_temp)
    ra.seed_missing_manual_targets(coord)
    assert OPT_MANUAL_TARGET_TEMP_C in entry.options

    # Post-harvest CURING (no VPD band): derives air VPD and sets temp_rh when mode unset
    coord.stored_state.active_phase = GrowthPhase.CURING
    opts_clean = {
        k: v
        for k, v in entry.options.items()
        if k
        not in (
            OPT_MANUAL_TARGET_TEMP_C,
            OPT_MANUAL_TARGET_RH_PCT,
            OPT_MANUAL_TARGET_VPD_KPA,
            OPT_MANUAL_TARGET_MODE,
        )
    }
    hass.config_entries.async_update_entry(entry, options=opts_clean)
    ra.seed_missing_manual_targets(coord)
    assert entry.options[OPT_MANUAL_TARGET_MODE] == ManualTargetMode.TEMP_RH.value
    assert OPT_MANUAL_TARGET_VPD_KPA in entry.options

    # Post-harvest CURING with OPT_MANUAL_TARGET_MODE already set preserves user's axis mode
    opts_custom_mode = dict(opts_clean)
    opts_custom_mode[OPT_MANUAL_TARGET_MODE] = ManualTargetMode.RH_ONLY.value
    hass.config_entries.async_update_entry(entry, options=opts_custom_mode)
    ra.seed_missing_manual_targets(coord)
    assert entry.options[OPT_MANUAL_TARGET_MODE] == ManualTargetMode.RH_ONLY.value


async def test_set_operating_mode_advisor_clears_inspection_and_rolls_back(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Switching to ADVISOR clears inspection_light_until; save failures roll back cleanly."""
    freezer.move_to("2026-06-15T12:00:00+00:00")
    entry = await _setup_tent(hass)
    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # Active inspection light in AUTOPILOT is cleared immediately upon switching to ADVISOR
    coord.stored_state.inspection_light_until = now + timedelta(minutes=10)
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    assert coord.stored_state.operating_mode.value == OperatingMode.ADVISOR.value
    assert coord.stored_state.inspection_light_until is None

    # Even if a stale timer existed while already in ADVISOR, setting ADVISOR clears it
    coord.stored_state.inspection_light_until = now + timedelta(minutes=5)
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    assert coord.stored_state.inspection_light_until is None

    # Switching ADVISOR -> STANDBY does not reset climate loop before saving or seed manual targets
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            pi_integral_error=4.5,
            room_to_tent_gain=0.6,
            lung_cool_no_benefit=True,
        ),
    )
    saved_loops: list[ClimateLoopState] = []
    orig_save = coord.store.async_save

    async def _record_save(state: StoredGrowboxState) -> None:
        saved_loops.append(state.counters.climate_loop)
        await orig_save(state)

    with patch.object(coord.store, "async_save", side_effect=_record_save):
        await coord.async_set_operating_mode(OperatingMode.STANDBY)
    assert saved_loops[-1].pi_integral_error == 4.5
    assert OPT_MANUAL_TARGET_TEMP_C not in entry.options

    # Save failure switching STANDBY -> MANUAL rolls back state AND leaves entry.options untouched
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            pi_integral_error=4.5,
            room_to_tent_gain=0.6,
            lung_cool_no_benefit=True,
        ),
    )
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("disk full")),
        pytest.raises(OSError, match="disk full"),
    ):
        await coord.async_set_operating_mode(OperatingMode.MANUAL)
    assert coord.stored_state.operating_mode.value == OperatingMode.STANDBY.value
    assert coord.stored_state.counters.climate_loop.pi_integral_error == 4.5
    assert OPT_MANUAL_TARGET_TEMP_C not in entry.options

    # CancelledError during save switching to ADVISOR preserves inspection_light_until
    coord.stored_state.inspection_light_until = now + timedelta(minutes=8)
    with (
        patch.object(coord.store, "async_save", side_effect=asyncio.CancelledError()),
        pytest.raises(asyncio.CancelledError),
    ):
        await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    assert coord.stored_state.operating_mode.value == OperatingMode.STANDBY.value
    assert coord.stored_state.inspection_light_until == now + timedelta(minutes=8)

    # Successful switch into MANUAL resets PI (keeping learned gain) and seeds options;
    # re-selecting MANUAL does not reset PI before saving.
    saved_loops.clear()
    with patch.object(coord.store, "async_save", side_effect=_record_save):
        await coord.async_set_operating_mode(OperatingMode.MANUAL)
    assert coord.stored_state.operating_mode.value == OperatingMode.MANUAL.value
    assert saved_loops[0].pi_integral_error == 0.0
    assert saved_loops[0].room_to_tent_gain == 0.6
    assert saved_loops[0].lung_cool_no_benefit is True
    assert OPT_MANUAL_TARGET_TEMP_C in entry.options

    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(pi_integral_error=3.25),
    )
    saved_loops.clear()
    with patch.object(coord.store, "async_save", side_effect=_record_save):
        await coord.async_set_operating_mode(OperatingMode.MANUAL)
    assert saved_loops[-1].pi_integral_error == 3.25

    # Leaving MANUAL -> ADVISOR resets climate loop AND clears inspection_light_until
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(pi_integral_error=3.25),
    )
    coord.stored_state.inspection_light_until = now + timedelta(minutes=5)
    saved_loops.clear()
    with patch.object(coord.store, "async_save", side_effect=_record_save):
        await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    assert coord.stored_state.inspection_light_until is None
    assert saved_loops[-1].pi_integral_error == 0.0

    # Leaving ADVISOR -> AUTOPILOT clears frozen pre-Advisor smoothing latches and slew anchor
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            pi_integral_error=2.0,
            mold_guard_latched=True,
            high_temp_override_latched=True,
            circ_heat_boost_latched=True,
            circ_rh_boost_latched=True,
            circ_stratification_latched=True,
            circ_anti_stagnation_latched=True,
            room_mold_breach_latched=True,
            last_exhaust_pct=77.5,
        ),
    )
    saved_loops.clear()
    with patch.object(coord.store, "async_save", side_effect=_record_save):
        await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    assert saved_loops[0].pi_integral_error == 2.0
    assert saved_loops[0].mold_guard_latched is False
    assert saved_loops[0].high_temp_override_latched is False
    assert saved_loops[0].circ_heat_boost_latched is False
    assert saved_loops[0].circ_rh_boost_latched is False
    assert saved_loops[0].circ_stratification_latched is False
    assert saved_loops[0].circ_anti_stagnation_latched is False
    assert saved_loops[0].room_mold_breach_latched is False
    assert saved_loops[0].last_exhaust_pct is None

    # Active-control handoff AUTOPILOT -> MANUAL preserves last_exhaust_pct & room_mold_breach
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            pi_integral_error=2.0,
            mold_guard_latched=True,
            room_mold_breach_latched=True,
            last_exhaust_pct=48.0,
        ),
    )
    saved_loops.clear()
    with patch.object(coord.store, "async_save", side_effect=_record_save):
        await coord.async_set_operating_mode(OperatingMode.MANUAL)
    assert saved_loops[0].pi_integral_error == 0.0
    assert saved_loops[0].mold_guard_latched is False
    assert saved_loops[0].room_mold_breach_latched is True
    assert saved_loops[0].last_exhaust_pct == pytest.approx(48.0)

    # ADVISOR -> MANUAL clears frozen pre-Advisor last_exhaust_pct and room_mold_breach_latched
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            room_mold_breach_latched=True,
            last_exhaust_pct=65.0,
        ),
    )
    saved_loops.clear()
    with patch.object(coord.store, "async_save", side_effect=_record_save):
        await coord.async_set_operating_mode(OperatingMode.MANUAL)
    assert saved_loops[0].room_mold_breach_latched is False
    assert saved_loops[0].last_exhaust_pct is None


async def test_select_phase_option_recipes_eviction_isolation_and_rollback(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Cover built-in/custom phase switches, no-ops, eviction isolation, and save rollback."""
    hass.config.config_dir = str(tmp_path)
    events, unsub = _listen_activity_events(hass)
    try:
        entry = await _setup_tent(
            hass,
            initial_phase=GrowthPhase.EARLY_VEG.value,
            subentries_data=[
                {
                    "subentry_id": "rec_bloom",
                    "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                    "title": "Cool Finish",
                    "unique_id": "rec_bloom",
                    "data": {
                        CONF_RECIPE_NAME: "Cool Finish",
                        CONF_BASE_PHASE: GrowthPhase.LATE_FLOWER.value,
                    },
                }
            ],
        )
        coord = entry.runtime_data.coordinator
        events.clear()

        # Unknown built-in and unknown custom recipe raise ValueError without saving
        with pytest.raises(ValueError, match="not a valid GrowthPhase"):
            await coord.async_select_phase_option("not_a_real_phase")
        with pytest.raises(ValueError, match="Unknown custom phase recipe"):
            await coord.async_select_phase_option("recipe:missing_id")

        # Selecting the already active built-in option is a pure no-op
        with patch.object(coord.store, "async_save", new_callable=AsyncMock) as mock_save:
            await coord.async_select_phase_option(GrowthPhase.EARLY_VEG.value)
            mock_save.assert_not_awaited()
        assert events == []

        # Activate custom recipe
        await coord.async_select_phase_option("recipe:rec_bloom")
        assert coord.stored_state.active_phase is GrowthPhase.LATE_FLOWER
        assert coord.stored_state.custom_recipe_subentry_id == "rec_bloom"
        assert any(ev.data.get("kind") == "phase_change" for ev in events)

        # Selecting the same active custom recipe is a no-op
        with patch.object(coord.store, "async_save", new_callable=AsyncMock) as mock_save:
            await coord.async_select_phase_option("recipe:rec_bloom")
            mock_save.assert_not_awaited()

        # Stale deleted recipe ID with same base phase is NOT skipped by early return
        coord.stored_state.custom_recipe_subentry_id = "deleted_recipe"
        await coord.async_select_phase_option(GrowthPhase.LATE_FLOWER.value)
        assert coord.stored_state.custom_recipe_subentry_id is None

        # Save failure rolls back state, skips Logbook event, and deletes no evicted snapshots
        base_ts = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
        coord.stored_state.current_run_journal = [
            RunJournalEntry(
                entry_id=f"pc_{i:03d}",
                timestamp_utc=base_ts + timedelta(minutes=i),
                run_day=1,
                phase=GrowthPhase.LATE_FLOWER.value,
                phase_day=1,
                tags=("phase_change",),
                media=(
                    (
                        JournalMedia(
                            file_path="snapshots/act/run_001/evict_1.jpg",
                            captured_at=base_ts,
                        ),
                        JournalMedia(
                            file_path="snapshots/act/run_001/evict_2.jpg",
                            captured_at=base_ts,
                        ),
                        JournalMedia(
                            file_path="snapshots/act/run_001/evict_3.jpg",
                            captured_at=base_ts,
                        ),
                    )
                    if i == 0
                    else ()
                ),
            )
            for i in range(MAX_PHASE_CHANGE_ENTRIES_PER_RUN)
        ]
        events_before = len(events)
        with (
            patch.object(coord.store, "async_save", side_effect=OSError("write failed")),
            patch.object(ra, "async_delete_snapshot_file", new_callable=AsyncMock) as mock_del,
            pytest.raises(OSError, match="write failed"),
        ):
            await coord.async_select_phase_option(GrowthPhase.DRYING.value)
        assert coord.stored_state.active_phase.value == GrowthPhase.LATE_FLOWER.value
        assert len(coord.stored_state.current_run_journal) == MAX_PHASE_CHANGE_ENTRIES_PER_RUN
        assert len(events) == events_before
        mock_del.assert_not_awaited()

        # Per-file (OSError, HomeAssistantError) isolation during evicted snapshot deletion
        deleted_ok: list[str] = []

        async def _flaky_delete(_hass: HomeAssistant, rel_path: str) -> bool:
            if rel_path.endswith("evict_1.jpg"):
                raise OSError("locked")
            if rel_path.endswith("evict_2.jpg"):
                raise HomeAssistantError("io error")
            deleted_ok.append(rel_path)
            return True

        with (
            caplog.at_level(logging.WARNING, logger=ra.__name__),
            patch.object(ra, "async_delete_snapshot_file", side_effect=_flaky_delete),
        ):
            await coord.async_select_phase_option(GrowthPhase.DRYING.value)
        assert coord.stored_state.active_phase.value == GrowthPhase.DRYING.value
        assert deleted_ok == ["snapshots/act/run_001/evict_3.jpg"]
        assert "evict_1.jpg" in caplog.text
        assert "evict_2.jpg" in caplog.text
    finally:
        unsub()


async def test_maintenance_pause_and_inspection_light_validation_and_rollback(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover mode/P0/dark-period guards, duration/UTC handling, and save rollback."""
    freezer.move_to("2026-06-15T12:00:00+00:00")
    events, unsub = _listen_activity_events(hass)
    try:
        hass.states.async_set("binary_sensor.act_leak", "off")
        entry = await _setup_tent(
            hass,
            initial_phase=GrowthPhase.EARLY_FLOWER.value,
            options={CONF_LEAK_SENSOR: "binary_sensor.act_leak"},
        )
        coord = entry.runtime_data.coordinator
        events.clear()

        # Maintenance pause refused in STANDBY and ADVISOR
        coord.stored_state.operating_mode = OperatingMode.STANDBY
        with pytest.raises(ServiceValidationError) as standby_err:
            await coord.async_start_maintenance_pause(minutes=15)
        assert standby_err.value.translation_key == "maintenance_pause_requires_autopilot"

        coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
        hass.states.async_set("binary_sensor.act_leak", "on")
        with pytest.raises(ServiceValidationError) as leak_err:
            await coord.async_start_maintenance_pause(minutes=15)
        assert leak_err.value.translation_key == "emergency_lockout_action_blocked"

        # Save failure rolls back maintenance_pause_until and suppresses Logbook event
        hass.states.async_set("binary_sensor.act_leak", "off")
        with (
            patch.object(coord.store, "async_save", side_effect=OSError("fail")),
            pytest.raises(OSError, match="fail"),
        ):
            await coord.async_start_maintenance_pause(minutes=20)
        assert coord.stored_state.maintenance_pause_until is None
        assert not any(ev.data.get("kind") == "maintenance" for ev in events)

        # Success with naive utcnow normalizes to UTC and emits activity
        with patch(
            "custom_components.kraut_control.coordinator.run_actions.dt_util.utcnow",
            return_value=datetime(2026, 6, 15, 12, 0),
        ):
            await coord.async_start_maintenance_pause(minutes=20)
        assert coord.stored_state.maintenance_pause_until == datetime(
            2026, 6, 15, 12, 20, tzinfo=UTC
        )
        maint_events = [ev for ev in events if ev.data.get("kind") == "maintenance"]
        assert len(maint_events) == 1
        assert maint_events[0].data["detail"] == "20"

        # Inspection light refused in ADVISOR, P0 leak, and guarded flowering dark period
        coord.stored_state.operating_mode = OperatingMode.ADVISOR
        with pytest.raises(ServiceValidationError) as adv_err:
            await coord.async_trigger_inspection_light(minutes=5)
        assert adv_err.value.translation_key == "advisor_mode_inspection_blocked"

        coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
        hass.states.async_set("binary_sensor.act_leak", "on")
        with pytest.raises(ServiceValidationError) as insp_leak_err:
            await coord.async_trigger_inspection_light(minutes=5)
        assert insp_leak_err.value.translation_key == "emergency_lockout_action_blocked"

        hass.states.async_set("binary_sensor.act_leak", "off")
        with (
            patch.object(coord, "is_currently_lights_on", return_value=False),
            pytest.raises(ServiceValidationError) as dark_err,
        ):
            await coord.async_trigger_inspection_light(minutes=5)
        assert dark_err.value.translation_key == "dark_period_inspection_blocked"

        # Save failure rolls back inspection_light_until
        with (
            patch.object(coord, "is_currently_lights_on", return_value=True),
            patch.object(coord.store, "async_save", side_effect=OSError("fail")),
            pytest.raises(OSError, match="fail"),
        ):
            await coord.async_trigger_inspection_light(minutes=10)
        assert coord.stored_state.inspection_light_until is None

        # Allowed during flowering lights-on and non-flowering dark (DRYING)
        with patch.object(coord, "is_currently_lights_on", return_value=True):
            await coord.async_trigger_inspection_light(minutes=10)
        assert coord.stored_state.inspection_light_until == datetime(
            2026, 6, 15, 12, 10, tzinfo=UTC
        )

        coord.stored_state.active_phase = GrowthPhase.DRYING
        with patch.object(coord, "is_currently_lights_on", return_value=False):
            await coord.async_trigger_inspection_light(minutes=7)
        assert coord.stored_state.inspection_light_until == datetime(2026, 6, 15, 12, 7, tzinfo=UTC)
    finally:
        unsub()


async def test_resume_autopilot_persist_before_mutate_and_sibling_sync(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Resume autopilot rolls back cleanly on save error and skips unloading siblings."""
    freezer.move_to("2026-06-15T12:00:00+00:00")
    events, unsub = _listen_activity_events(hass)
    try:
        hass.states.async_set("sensor.shared_rt", "21.0")
        hass.states.async_set("switch.shared_dehum", "off")
        room_sub = {
            "subentry_id": "lr_shared",
            "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
            "title": "Shared Room",
            "unique_id": "lr_shared",
            "data": {
                CONF_ROOM_NAME: "Shared Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.shared_rt"],
                CONF_ROOM_DEHUMIDIFIER: "switch.shared_dehum",
            },
        }
        entry_a = await _setup_tent(
            hass,
            name="Tent A",
            entry_id="tent_a",
            temp_sensor="sensor.ta",
            rh_sensor="sensor.ha",
            subentries_data=[room_sub],
        )
        entry_b = await _setup_tent(
            hass,
            name="Tent B",
            entry_id="tent_b",
            temp_sensor="sensor.tb",
            rh_sensor="sensor.hb",
            subentries_data=[{**room_sub, "subentry_id": "lr_shared_b", "unique_id": "lr_b"}],
        )
        coord_a = entry_a.runtime_data.coordinator
        coord_b = entry_b.runtime_data.coordinator
        assert coord_a.room_key is not None
        room_rt = get_shared_room(coord_a.domain_arbiter, coord_a.room_key)

        now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
        until = now + timedelta(minutes=30)
        coord_a.stored_state.maintenance_pause_until = until
        coord_a.stored_state.inspection_light_until = until
        coord_a.stored_state.manual_holds["fan.act_exh"] = until
        coord_a.stored_state.excluded_actuators["fan.act_exh"] = until
        coord_a.stored_state.excluded_actuators["switch.shared_dehum"] = until
        coord_b.stored_state.excluded_actuators["switch.shared_dehum"] = until
        coord_a.override_tracker.set_exclusion("fan.act_exh", until)
        coord_a.domain_arbiter.set_room_exclusion(coord_a.room_key, "switch.shared_dehum", until)
        coord_a.activity.logged_manual_holds.add("fan.act_exh")
        events.clear()

        # Save failure rolls back stored_state and leaves live trackers/arbiter/Logbook untouched
        holds_ref = coord_a.stored_state.manual_holds
        excl_ref = coord_a.stored_state.excluded_actuators
        with (
            patch.object(coord_a.store, "async_save", side_effect=OSError("save error")),
            pytest.raises(OSError, match="save error"),
        ):
            await coord_a.async_resume_autopilot()
        assert coord_a.stored_state.maintenance_pause_until == until
        assert coord_a.stored_state.inspection_light_until == until
        assert coord_a.stored_state.manual_holds is holds_ref
        assert coord_a.stored_state.excluded_actuators is excl_ref
        assert "fan.act_exh" in coord_a.stored_state.manual_holds
        assert "switch.shared_dehum" in coord_a.stored_state.excluded_actuators
        assert coord_a.override_tracker.is_excluded("fan.act_exh", now_utc=now) is True
        assert "switch.shared_dehum" in room_rt.override_tracker.active_exclusions(now_utc=now)
        assert "fan.act_exh" in coord_a.activity.logged_manual_holds
        assert events == []

        # Success clears stored state, live trackers, arbiter, emits event, and refreshes sibling
        with patch.object(coord_b, "async_refresh", new_callable=AsyncMock) as mock_sib_refresh:
            await coord_a.async_resume_autopilot()
            mock_sib_refresh.assert_awaited_once()
        assert coord_a.stored_state.maintenance_pause_until is None
        assert coord_a.stored_state.inspection_light_until is None
        assert coord_a.stored_state.manual_holds == {}
        assert coord_a.stored_state.excluded_actuators == {}
        assert "switch.shared_dehum" not in coord_b.stored_state.excluded_actuators
        assert coord_a.override_tracker.is_excluded("fan.act_exh", now_utc=now) is False
        assert room_rt.override_tracker.active_exclusions(now_utc=now) == {}
        assert coord_a.activity.logged_manual_holds == set()
        assert events[-1].data["kind"] == "resume_autopilot"

        # Sibling transitioning to unloading before its post-sync refresh is safely skipped
        coord_b.stored_state.excluded_actuators["switch.shared_dehum"] = until
        orig_refresh = coord_a.async_refresh

        async def _mark_sibling_unloading() -> None:
            coord_b._unloading = True
            await orig_refresh()

        with (
            patch.object(coord_a, "async_refresh", side_effect=_mark_sibling_unloading),
            patch.object(coord_b, "async_refresh", new_callable=AsyncMock) as mock_sib_skip,
        ):
            await coord_a.async_resume_autopilot()
            mock_sib_skip.assert_not_awaited()
        coord_b._unloading = False
    finally:
        unsub()


async def test_snooze_action_hint_persistence_and_rollback(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Snooze/dismiss persists action hints and rolls back cleanly on save error."""
    freezer.move_to("2026-06-15T12:00:00+00:00")
    entry = await _setup_tent(hass)
    coord = entry.runtime_data.coordinator

    coord.activity.logged_action_hint_codes.add("open_window_cool")
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("disk error")),
        pytest.raises(OSError, match="disk error"),
    ):
        await coord.async_snooze_action_hint("open_window_cool", snooze_minutes=60)
    assert coord.stored_state.counters.action_hints.snoozed_until == ()
    assert "open_window_cool" in coord.activity.logged_action_hint_codes

    await coord.async_snooze_action_hint("open_window_cool", snooze_minutes=60)
    assert any(
        code == "open_window_cool"
        for code, _until in coord.stored_state.counters.action_hints.snoozed_until
    )
    assert "open_window_cool" not in coord.activity.logged_action_hint_codes

    with patch.object(coord, "async_refresh", new_callable=AsyncMock):
        await coord.async_snooze_action_hint("open_window_cool", dismiss=True)
    assert "open_window_cool" in coord.stored_state.counters.action_hints.dismissed_codes

    with pytest.raises(ValueError, match="Unknown action hint code"):
        await coord.async_snooze_action_hint("nonexistent_hint")


async def test_shift_lights_on_time_all_branches_and_rollback(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover shift start/cancel/noop, step sanitization, and rollback on save failure."""
    freezer.move_to("2026-06-15T10:00:00+00:00")
    events, unsub = _listen_activity_events(hass)
    try:
        entry = await _setup_tent(hass, lights_on_time="06:00:00")
        coord = entry.runtime_data.coordinator
        events.clear()

        # Missing target_time without cancel raises ServiceValidationError
        with pytest.raises(ServiceValidationError) as req_err:
            await coord.async_shift_lights_on_time()
        assert req_err.value.translation_key == "shift_target_time_required"

        # Cancel when no shift is active skips redundant store save and emits no event
        with patch.object(coord.store, "async_save", new_callable=AsyncMock) as mock_save:
            res_noop_cancel = await coord.async_shift_lights_on_time(cancel=True)
            mock_save.assert_not_awaited()
        assert res_noop_cancel == {
            "active": False,
            "cancelled": False,
            "current_time": "06:00",
        }
        assert events == []

        # Start later shift with bool max_minutes_per_day falls back safely to default 30 min/d
        res_later = await coord.async_shift_lights_on_time(
            target_time=time(8, 0),
            max_minutes_per_day=True,  # bool is a subclass of int; must fall back to default 30
        )
        assert res_later["active"] is True
        assert res_later["direction"] == "later"
        assert res_later["max_minutes_per_day"] == 30
        assert res_later["total_steps"] == 4
        assert events[-1].data["kind"] == "lights_on_shift_started"

        # Save failure when starting an earlier shift rolls back counters and emits no event
        prev_shift = coord.stored_state.counters.lights_on_shift
        events_before = len(events)
        with (
            patch.object(coord.store, "async_save", side_effect=OSError("disk error")),
            pytest.raises(OSError, match="disk error"),
        ):
            await coord.async_shift_lights_on_time(target_time=time(4, 0), max_minutes_per_day=60)
        assert coord.stored_state.counters.lights_on_shift == prev_shift
        assert len(events) == events_before

        # Start earlier shift with huge int clamped to MAX_LIGHTS_ON_SHIFT_STEP_MINUTES (120)
        res_earlier = await coord.async_shift_lights_on_time(
            target_time=time(4, 0),
            max_minutes_per_day=10**400,
        )
        assert res_earlier["active"] is True
        assert res_earlier["direction"] == "earlier"
        assert res_earlier["max_minutes_per_day"] == 120

        # Simulate one step reached (05:30), then test save failure during cancel leaves
        # entry.data[CONF_LIGHTS_ON_TIME] and stored shift intact!
        assert coord.stored_state.counters.lights_on_shift is not None
        stepped_shift = replace(
            coord.stored_state.counters.lights_on_shift,
            current_time=time(5, 30),
        )
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            lights_on_shift=stepped_shift,
        )
        events_before_cancel = len(events)
        with (
            patch.object(coord.store, "async_save", side_effect=OSError("cancel fail")),
            pytest.raises(OSError, match="cancel fail"),
        ):
            await coord.async_shift_lights_on_time(cancel=True)
        assert coord.stored_state.counters.lights_on_shift == stepped_shift
        assert entry.data[CONF_LIGHTS_ON_TIME] == "06:00:00"
        assert len(events) == events_before_cancel

        # Successful cancel persists reached 05:30 into entry.data and emits cancel activity
        res_cancel = await coord.async_shift_lights_on_time(cancel=True)
        assert res_cancel == {
            "active": False,
            "cancelled": True,
            "current_time": "05:30",
        }
        assert entry.data[CONF_LIGHTS_ON_TIME] == "05:30:00"
        assert coord.stored_state.counters.lights_on_shift is None
        assert events[-1].data["kind"] == "lights_on_shift_cancelled"

        # Already-at-target save failure rolls back and leaves entry.data untouched
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            lights_on_shift=LightsOnShiftState(
                start_time=time(5, 30),
                current_time=time(5, 30),
                target_time=time(7, 0),
            ),
        )
        with (
            patch.object(coord.store, "async_save", side_effect=OSError("noop save fail")),
            pytest.raises(OSError, match="noop save fail"),
        ):
            await coord.async_shift_lights_on_time(target_time=time(5, 30, 45))
        assert coord.stored_state.counters.lights_on_shift is not None

        # Already-at-target success clears shift and normalizes seconds
        res_same = await coord.async_shift_lights_on_time(target_time=time(5, 30, 45))
        assert res_same == {
            "active": False,
            "current_time": "05:30",
            "target_time": "05:30",
        }
        assert coord.stored_state.counters.lights_on_shift is None
    finally:
        unsub()


async def test_set_phase_plan_validation_defaults_and_rollback(hass: HomeAssistant) -> None:
    """Cover phase-plan sanitization, default pruning, empty calls, reset, and save rollback."""
    entry = await _setup_tent(hass)
    coord = entry.runtime_data.coordinator

    # Set valid overrides while skipping invalid keys and bool/non-finite values
    mixed_days: dict[str, Any] = {
        "early_veg": 22,
        "drying": 0,  # clamps to 1
        "late_flower": 10**400,  # clamps to 365
        "stretch": 18.8,  # finite float -> 18
        "seedling": True,  # bool skipped
        "late_veg": float("nan"),  # NaN skipped
        "unknown_phase": 12,  # unknown key skipped
    }
    resolved = await coord.async_set_phase_plan(phase_days=mixed_days)
    assert resolved["early_veg"] == 22
    assert resolved["drying"] == 1
    assert resolved["late_flower"] == 365
    assert resolved["stretch"] == 18
    assert coord.stored_state.current_run_phase_plan == {
        "early_veg": 22,
        "drying": 1,
        "late_flower": 365,
        "stretch": 18,
    }

    # Setting a phase back to its genetics default removes it from deviations map
    resolved_pop = await coord.async_set_phase_plan(phase_days={"early_veg": 15})
    assert resolved_pop["early_veg"] == 15
    assert "early_veg" not in coord.stored_state.current_run_phase_plan

    # Calling with phase_days=None and reset_to_defaults=False preserves current deviations
    resolved_keep = await coord.async_set_phase_plan()
    assert resolved_keep["drying"] == 1

    # Save failure rolls back current_run_phase_plan
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("plan fail")),
        pytest.raises(OSError, match="plan fail"),
    ):
        await coord.async_set_phase_plan(reset_to_defaults=True)
    assert coord.stored_state.current_run_phase_plan == {
        "drying": 1,
        "late_flower": 365,
        "stretch": 18,
    }

    # Successful reset clears all overrides
    await coord.async_set_phase_plan(reset_to_defaults=True)
    assert coord.stored_state.current_run_phase_plan == {}


async def test_start_new_run_export_ordering_manual_seed_and_rollback(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify export sees prior genetics, save/export errors roll back, and Manual seeds cleanly."""
    hass.config.config_dir = str(tmp_path)
    freezer.move_to("2026-06-15T12:00:00+00:00")
    events, unsub = _listen_activity_events(hass)
    try:
        entry = await _setup_tent(
            hass,
            genetics_type=GeneticsType.PHOTOPERIOD.value,
            initial_phase=GrowthPhase.LATE_FLOWER.value,
        )
        coord = entry.runtime_data.coordinator
        now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
        coord.stored_state.counters = PersistentCounters(
            run_started_at=now - timedelta(days=60),
            phase_started_at=now - timedelta(days=20),
            last_tick_utc=now - timedelta(minutes=1),
            energy=EnergyCounters(energy_kwh_current_run=95.0),
        )
        events.clear()

        # CancelledError during auto-export rolls back state and leaves entry.data/options clean
        with (
            patch.object(ra, "async_maybe_auto_export", side_effect=asyncio.CancelledError()),
            pytest.raises(asyncio.CancelledError),
        ):
            await coord.async_start_new_run(
                initial_phase=GrowthPhase.SEEDLING,
                operating_mode=OperatingMode.MANUAL,
                genetics_type=GeneticsType.AUTOFLOWER.value,
                run_name="Cancelled Run",
            )
        assert coord.stored_state.active_phase is GrowthPhase.LATE_FLOWER
        assert coord.stored_state.run_counter == 1
        assert coord.stored_state.run_history == []
        assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
        assert OPT_MANUAL_TARGET_TEMP_C not in entry.options
        assert events == []

        # Save failure after auto-export also rolls back stored_state and entry.data/options
        with (
            patch.object(ra, "async_maybe_auto_export", new_callable=AsyncMock),
            patch.object(coord.store, "async_save", side_effect=OSError("disk full")),
            pytest.raises(OSError, match="disk full"),
        ):
            await coord.async_start_new_run(
                initial_phase=GrowthPhase.SEEDLING,
                operating_mode=OperatingMode.MANUAL,
                genetics_type=GeneticsType.AUTOFLOWER.value,
            )
        assert coord.stored_state.active_phase is GrowthPhase.LATE_FLOWER
        assert coord.stored_state.run_history == []
        assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
        assert OPT_MANUAL_TARGET_TEMP_C not in entry.options
        assert events == []

        # Successful start_new_run: auto-export observes OLD genetics ("photoperiod"),
        # then new genetics ("autoflower") syncs into entry.data before Manual target seeding!
        observed_export_genetics: list[str] = []

        async def _capture_export_genetics(*args: Any, **kwargs: Any) -> None:
            del args, kwargs
            observed_export_genetics.append(str(entry.data[CONF_GENETICS_TYPE]))

        with patch.object(ra, "async_maybe_auto_export", side_effect=_capture_export_genetics):
            await coord.async_start_new_run(
                initial_phase=GrowthPhase.SEEDLING,
                operating_mode=OperatingMode.MANUAL,
                genetics_type=GeneticsType.AUTOFLOWER.value,
                phase_day=True,  # bool sanitized safely to day 1
                run_name="Auto Run #2",
            )
        assert observed_export_genetics == [GeneticsType.PHOTOPERIOD.value]
        assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.AUTOFLOWER.value
        assert coord.stored_state.operating_mode is OperatingMode.MANUAL
        assert OPT_MANUAL_TARGET_TEMP_C in entry.options
        assert events[-1].data["kind"] == "run_started"

        # Empty run (archived_summary is None) skips auto-export; defensive None genetics skips sync
        coord.stored_state.counters = PersistentCounters(
            run_started_at=None,
            phase_started_at=None,
            last_tick_utc=None,
        )

        def _fake_apply_none_genetics(*args: Any, **kwargs: Any) -> None:
            del args, kwargs
            coord.stored_state.current_run_metadata = RunMetadata(genetics_type=None)
            coord.stored_state.operating_mode = OperatingMode.AUTOPILOT

        with (
            patch.object(ra, "apply_start_new_run", side_effect=_fake_apply_none_genetics),
            patch.object(ra, "async_maybe_auto_export", new_callable=AsyncMock) as mock_exp,
            patch.object(coord, "_sync_active_entry_genetics") as mock_sync_gen,
        ):
            await coord.async_start_new_run(initial_phase=GrowthPhase.EARLY_VEG)
            mock_exp.assert_not_awaited()
            mock_sync_gen.assert_not_called()
    finally:
        unsub()


async def test_set_phase_day_and_reset_carbon_filter_wear_and_rollback(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover phase-day sanitization, non-finite filter wear clamping, formatting, and rollback."""
    freezer.move_to("2026-06-15T12:00:00+00:00")
    events, unsub = _listen_activity_events(hass)
    try:
        entry = await _setup_tent(hass)
        coord = entry.runtime_data.coordinator
        now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

        # async_set_phase_day sanitizes bool/clamps and rolls back on save failure
        orig_started = coord.stored_state.counters.phase_started_at
        with (
            patch.object(coord.store, "async_save", side_effect=OSError("day fail")),
            pytest.raises(OSError, match="day fail"),
        ):
            await coord.async_set_phase_day(25)
        assert coord.stored_state.counters.phase_started_at == orig_started

        await coord.async_set_phase_day(True)  # bool falls back to 1
        assert coord.stored_state.counters.phase_started_at == now
        await coord.async_set_phase_day(10)
        assert coord.stored_state.counters.phase_started_at == now - timedelta(days=9)

        # async_reset_carbon_filter_wear: rollback on save failure suppresses Logbook event
        events.clear()
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            carbon_filter_wear_hours=42.6,
        )
        with (
            patch.object(coord.store, "async_save", side_effect=OSError("filter fail")),
            pytest.raises(OSError, match="filter fail"),
        ):
            await coord.async_reset_carbon_filter_wear()
        assert coord.stored_state.counters.carbon_filter_wear_hours == 42.6
        assert events == []

        # >= 10.0 hours formats as integer detail ("43")
        prev_high = await coord.async_reset_carbon_filter_wear()
        assert prev_high == 42.6
        assert coord.stored_state.counters.carbon_filter_wear_hours == 0.0
        assert events[-1].data["kind"] == "carbon_filter_replaced"
        assert events[-1].data["detail"] == "43"

        # < 10.0 hours formats with 1 decimal ("4.3")
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            carbon_filter_wear_hours=4.34,
        )
        prev_low = await coord.async_reset_carbon_filter_wear()
        assert prev_low == 4.3
        assert events[-1].data["detail"] == "4.3"

        # Non-finite / negative / -0.0 wear clamps safely to +0.0 without OverflowError
        for bad_wear in (float("inf"), float("nan"), -5.0, -0.0):
            coord.stored_state.counters = replace(
                coord.stored_state.counters,
                carbon_filter_wear_hours=bad_wear,
            )
            prev_bad = await coord.async_reset_carbon_filter_wear()
            assert prev_bad == 0.0
            assert math.copysign(1.0, prev_bad) == 1.0
    finally:
        unsub()


async def test_sync_reconfigured_state_and_finish_run_edge_cases_and_rollback(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover reconfigure no-op/Manual/Advisor/rollback and finish_run export/null/rollback."""
    freezer.move_to("2026-06-15T12:00:00+00:00")
    events, unsub = _listen_activity_events(hass)
    try:
        entry = await _setup_tent(hass, initial_phase=GrowthPhase.EARLY_FLOWER.value)
        coord = entry.runtime_data.coordinator
        now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

        # No-op reconfigure skips store.async_save and returns False
        with patch.object(coord.store, "async_save", new_callable=AsyncMock) as mock_save:
            changed_noop = await coord.async_sync_reconfigured_state(
                new_mode=OperatingMode.AUTOPILOT,
                new_phase=GrowthPhase.EARLY_FLOWER,
                phase_day=1,
                baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.EARLY_FLOWER.value, 1),
            )
            mock_save.assert_not_awaited()
        assert changed_noop is False

        # Save failure during reconfigure into MANUAL rolls back and does not seed options
        with (
            patch.object(coord.store, "async_save", side_effect=OSError("reconf fail")),
            pytest.raises(OSError, match="reconf fail"),
        ):
            await coord.async_sync_reconfigured_state(
                new_mode=OperatingMode.MANUAL,
                new_phase=GrowthPhase.LATE_FLOWER,
                phase_day=5,
                baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.EARLY_FLOWER.value, 1),
            )
        assert coord.stored_state.operating_mode.value == OperatingMode.AUTOPILOT.value
        assert coord.stored_state.active_phase.value == GrowthPhase.EARLY_FLOWER.value
        assert OPT_MANUAL_TARGET_TEMP_C not in entry.options

        # Reconfigure into MANUAL resets climate loop and seeds options
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            climate_loop=ClimateLoopState(pi_integral_error=6.0, cooler_latched=True),
        )
        changed_manual = await coord.async_sync_reconfigured_state(
            new_mode=OperatingMode.MANUAL,
            new_phase=GrowthPhase.EARLY_FLOWER,
            phase_day=1,
            baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.EARLY_FLOWER.value, 1),
        )
        assert changed_manual is True
        assert coord.stored_state.operating_mode.value == OperatingMode.MANUAL.value
        assert coord.stored_state.counters.climate_loop.pi_integral_error == 0.0
        assert OPT_MANUAL_TARGET_TEMP_C in entry.options

        # Reconfigure from MANUAL -> ADVISOR without phase change clears inspection_light_until
        coord.stored_state.inspection_light_until = now + timedelta(minutes=10)
        changed_adv = await coord.async_sync_reconfigured_state(
            new_mode=OperatingMode.ADVISOR,
            new_phase=GrowthPhase.EARLY_FLOWER,
            phase_day=1,
            baseline=(OperatingMode.MANUAL.value, GrowthPhase.EARLY_FLOWER.value, 1),
        )
        assert changed_adv is True
        assert coord.stored_state.operating_mode.value == OperatingMode.ADVISOR.value
        assert coord.stored_state.inspection_light_until is None

        # async_finish_run: rollback on CancelledError during auto-export or OSError on save
        events.clear()
        coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
        coord.stored_state.counters = PersistentCounters(
            run_started_at=now - timedelta(days=50),
            phase_started_at=now - timedelta(days=20),
            last_tick_utc=now - timedelta(minutes=1),
            energy=EnergyCounters(energy_kwh_current_run=100.0),
        )
        with (
            patch.object(ra, "async_maybe_auto_export", side_effect=asyncio.CancelledError()),
            pytest.raises(asyncio.CancelledError),
        ):
            await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=True)
        assert coord.stored_state.active_phase is GrowthPhase.EARLY_FLOWER
        assert coord.stored_state.run_history == []
        assert events == []

        with (
            patch.object(coord.store, "async_save", side_effect=OSError("finish fail")),
            pytest.raises(OSError, match="finish fail"),
        ):
            await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
        assert coord.stored_state.active_phase is GrowthPhase.EARLY_FLOWER
        assert coord.stored_state.run_history == []
        assert events == []

        # Defensive None summary from apply_finish_run skips auto-export cleanly
        with (
            patch.object(ra, "apply_finish_run", return_value=None),
            patch.object(ra, "async_maybe_auto_export", new_callable=AsyncMock) as mock_exp,
        ):
            res_none = await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=True)
            mock_exp.assert_not_awaited()
        assert res_none is None

        # Normal finish returns archived summary and emits run_finished event
        archived = await coord.async_finish_run(
            next_phase=GrowthPhase.DRYING,
            dry_yield_grams=120.0,
            save_export=False,
        )
        assert archived is not None
        assert archived.run_id == "run-001"
        assert archived.metadata.dry_yield_grams == 120.0
        assert any(ev.data.get("kind") == "run_finished" for ev in events)
    finally:
        unsub()


async def test_update_run_metadata_all_branches_and_rollback(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover active/archived metadata edits, g/kWh math, notifications, errors, and rollback."""
    freezer.move_to("2026-06-15T12:00:00+00:00")
    entry = await _setup_tent(
        hass,
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.LATE_FLOWER.value,
    )
    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=60),
        phase_started_at=now - timedelta(days=20),
        last_tick_utc=now - timedelta(minutes=1),
        energy=EnergyCounters(energy_kwh_current_run=200.0),
    )

    # Unknown run_id raises ServiceValidationError("run_not_found")
    with pytest.raises(ServiceValidationError) as missing_err:
        await coord.async_update_run_metadata(run_id="run-999", cultivar="Ghost")
    assert missing_err.value.translation_key == "run_not_found"
    assert missing_err.value.translation_placeholders == {"run_id": "run-999"}

    # Active run non-genetics/non-harvest edit updates listeners (no full refresh) & computes g/kWh
    with (
        patch.object(coord, "async_refresh", new_callable=AsyncMock) as mock_ref,
        patch.object(coord, "async_update_listeners", MagicMock()) as mock_upd,
        patch.object(ra, "async_notify_frontend_update") as mock_fe,
    ):
        rid, meta, g_per_kwh = await coord.async_update_run_metadata(
            run_name="Active Batch",
            dry_yield_grams=150.0,
        )
        mock_ref.assert_not_awaited()
        mock_upd.assert_called_once()
        mock_fe.assert_not_called()
    assert rid == "run-001"
    assert meta.run_name == "Active Batch"
    assert g_per_kwh == pytest.approx(0.75)

    # Active run harvest_ready_marked triggers async_refresh without sidebar/config sync
    with (
        patch.object(coord, "async_refresh", new_callable=AsyncMock) as mock_ref,
        patch.object(ra, "async_sync_sidebar_dashboard", new_callable=AsyncMock) as mock_sb,
    ):
        await coord.async_update_run_metadata(harvest_ready_marked=True)
        mock_ref.assert_awaited_once()
        mock_sb.assert_not_awaited()
    assert coord.stored_state.harvest_ready_marked is True

    # Save failure changing active genetics rolls back stored_state AND leaves entry.data intact
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("meta fail")),
        pytest.raises(OSError, match="meta fail"),
    ):
        await coord.async_update_run_metadata(
            genetics_type=GeneticsType.AUTOFLOWER.value,
            cultivar="Should Rollback",
        )
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
    assert coord.stored_state.current_run_metadata.cultivar is None

    # Active run genetics change syncs entry.data, refreshes, emits config update, syncs sidebar
    with (
        patch.object(coord, "async_refresh", new_callable=AsyncMock) as mock_ref,
        patch.object(ra, "async_notify_frontend_update") as mock_fe,
        patch.object(ra, "async_sync_sidebar_dashboard", new_callable=AsyncMock) as mock_sb,
    ):
        await coord.async_update_run_metadata(genetics_type=GeneticsType.AUTOFLOWER.value)
        mock_ref.assert_awaited_once()
        mock_sb.assert_awaited_once()
        assert any(call.kwargs.get("topic") == "config" for call in mock_fe.call_args_list)
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.AUTOFLOWER.value

    # Finish run to Drying (active run_id is now also archived) and start run-002
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    # Editing active Drying run uses archived cultivation kWh (200.0), not drying kWh (0.0)
    rid_dry, _meta_dry, g_dry = await coord.async_update_run_metadata(
        run_id="current",
        dry_yield_grams=100.0,
    )
    assert rid_dry == "run-001"
    assert g_dry == pytest.approx(0.5)

    # Start run-002, then edit archived run-001: never touches entry.data genetics
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)
    with patch.object(coord, "async_refresh", new_callable=AsyncMock) as mock_ref:
        rid_arch, meta_arch, g_arch = await coord.async_update_run_metadata(
            run_id="run-001",
            genetics_type=GeneticsType.PHOTOPERIOD.value,
            dry_yield_grams=200.0,
            harvest_slot_preference="end_of_dark",
        )
        mock_ref.assert_not_awaited()
    assert rid_arch == "run-001"
    assert meta_arch.genetics_type == GeneticsType.PHOTOPERIOD.value
    assert g_arch == pytest.approx(1.0)
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.AUTOFLOWER.value
