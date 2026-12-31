"""Unit and integration tests for loaded and unloaded entry run actions."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType, SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError

from custom_components.kraut_control.const import (
    CONF_DAILY_MAX_SECONDS,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_PHASE_DAY,
    CONF_PULSE_SECONDS,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    IRRIGATION_MODE_INTERVAL,
    JOURNAL_TAG_PHASE_CHANGE,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine import (
    ClimateLoopState,
    GrowthPhase,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    LightsOnShiftState,
    OperatingMode,
    PersistentCounters,
)
from custom_components.kraut_control.models import KrautControlRuntimeData, get_loaded_runtime_data
from custom_components.kraut_control.persistence import (
    JournalMedia,
    KrautControlStore,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
)
from custom_components.kraut_control.persistence.store import MAX_PHASE_CHANGE_ENTRIES_PER_RUN
from custom_components.kraut_control.runs.entry_runs import (
    async_clear_irrigation_lockout,
    async_load_entry_state,
    async_load_live_entry_state,
    async_sync_reconfigured_state_for_entry,
    cleared_irrigation_zone_state,
    is_irrigation_lockout_condition_active,
)

from ._helpers import make_growbox_entry


def _make_irrigation_entry(
    hass: HomeAssistant,
    *,
    name: str = "Entry Runs Tent",
    leak_sensor: str | None = "binary_sensor.er_leak",
    reservoir_sensor: str | None = "binary_sensor.er_empty",
    zone_id: str = "sub_er_zone",
    initial_phase: str = GrowthPhase.EARLY_VEG.value,
    operating_mode: str = OperatingMode.AUTOPILOT.value,
    extra_data: dict[str, Any] | None = None,
    extra_options: dict[str, Any] | None = None,
) -> Any:
    options: dict[str, Any] = dict(extra_options or {})
    if leak_sensor is not None:
        options[CONF_LEAK_SENSOR] = leak_sensor
    zone_data: dict[str, Any] = {
        CONF_ZONE_NAME: "Bed A",
        CONF_IRRIGATION_ACTUATOR: "switch.er_pump",
        CONF_SUBSTRATE_TYPE: "standard_soil",
        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        CONF_INTERVAL_HOURS: 24.0,
        CONF_PULSE_SECONDS: 20.0,
        CONF_MAX_PULSE_WATCHDOG_SECONDS: 60.0,
        CONF_DAILY_MAX_SECONDS: 180.0,
    }
    if reservoir_sensor is not None:
        zone_data[CONF_RESERVOIR_EMPTY_SENSOR] = reservoir_sensor
    entry = make_growbox_entry(
        name=name,
        unique_id=f"uid_{name.lower().replace(' ', '_')}",
        temp_sensors=("sensor.er_t",),
        humidity_sensors=("sensor.er_h",),
        initial_phase=initial_phase,
        operating_mode=operating_mode,
        extra_data=extra_data,
        options=options,
        subentries_data=[
            {
                "subentry_id": zone_id,
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed A",
                "unique_id": f"irrigation_zone:{zone_id}",
                "data": MappingProxyType(zone_data),
            }
        ],
    )
    entry.add_to_hass(hass)
    return entry


async def test_loaded_runtime_guards_state_type_and_unloading(hass: HomeAssistant) -> None:
    """_loaded_runtime returns runtime_data only for actively loaded, non-unloading entries."""
    entry = make_growbox_entry(name="Runtime Guard Tent")
    entry.add_to_hass(hass)

    # Not loaded -> None even when runtime_data holds a valid KrautControlRuntimeData
    coord = SimpleNamespace(is_unloading=False)
    valid_runtime = KrautControlRuntimeData(
        store=KrautControlStore(hass, entry.entry_id),
        state=StoredGrowboxState(),
        startup_grace=SimpleNamespace(),  # type: ignore[arg-type]
        override_tracker=SimpleNamespace(),  # type: ignore[arg-type]
        adapters={},
        coordinator=coord,  # type: ignore[arg-type]
    )
    entry.runtime_data = valid_runtime
    assert get_loaded_runtime_data(entry) is None

    # Loaded but runtime_data is wrong type or missing -> None
    entry.mock_state(hass, ConfigEntryState.LOADED)
    entry.runtime_data = SimpleNamespace(coordinator=coord)
    assert get_loaded_runtime_data(entry) is None
    entry.runtime_data = None
    assert get_loaded_runtime_data(entry) is None

    # Loaded with valid runtime_data while coordinator is unloading -> None
    coord.is_unloading = True
    entry.runtime_data = valid_runtime
    assert get_loaded_runtime_data(entry) is None

    # Loaded with valid runtime_data and active coordinator -> returned
    coord.is_unloading = False
    assert get_loaded_runtime_data(entry) is valid_runtime


async def test_load_entry_state_defaults_and_store_reuse(hass: HomeAssistant) -> None:
    """async_load_entry_state applies valid defaults, falls back on corrupt data, and reuses store."""
    valid_entry = make_growbox_entry(
        name="Valid Defaults Tent",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        operating_mode=OperatingMode.STANDBY.value,
    )
    valid_entry.add_to_hass(hass)

    loaded_default = await async_load_entry_state(valid_entry, hass)
    assert loaded_default.active_phase is GrowthPhase.LATE_FLOWER
    assert loaded_default.operating_mode is OperatingMode.STANDBY

    # Corrupt enum strings in entry.data fall back to EARLY_VEG + AUTOPILOT
    corrupt_entry = make_growbox_entry(
        name="Corrupt Defaults Tent",
        initial_phase="invalid_phase",
        operating_mode="invalid_mode",
    )
    corrupt_entry.add_to_hass(hass)
    explicit_store = KrautControlStore(hass, corrupt_entry.entry_id)
    with patch.object(
        explicit_store,
        "async_load",
        wraps=explicit_store.async_load,
    ) as load_spy:
        loaded_corrupt = await async_load_entry_state(
            corrupt_entry,
            hass,
            store=explicit_store,
            persist_migration=False,
        )
    assert loaded_corrupt.active_phase is GrowthPhase.EARLY_VEG
    assert loaded_corrupt.operating_mode is OperatingMode.AUTOPILOT
    load_spy.assert_awaited_once_with(
        default_phase=GrowthPhase.EARLY_VEG,
        default_mode=OperatingMode.AUTOPILOT,
        persist_migration=False,
    )


async def test_lockout_condition_active_fail_closed_and_cleared_state(hass: HomeAssistant) -> None:
    """Safety predicate fails closed on active or offline leak/reservoir sensors."""
    entry = _make_irrigation_entry(hass)
    zone_id = "sub_er_zone"

    # Active floor leak blocks clearing EVERY lockout status (including daily cap / none)
    hass.states.async_set("binary_sensor.er_leak", "on")
    hass.states.async_set("binary_sensor.er_empty", "off")
    for status in (
        IrrigationZoneStatus.LOCKED_LEAK,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
        None,
    ):
        assert is_irrigation_lockout_condition_active(hass, entry, zone_id, status) is True

    # Offline / unknown / missing configured leak sensor fails closed for LOCKED_LEAK
    for offline_state in ("unavailable", "unknown"):
        hass.states.async_set("binary_sensor.er_leak", offline_state)
        assert (
            is_irrigation_lockout_condition_active(
                hass, entry, zone_id, IrrigationZoneStatus.LOCKED_LEAK
            )
            is True
        )
        # Non-leak lockouts are not blocked by leak sensor unavailability (engine still pauses)
        assert (
            is_irrigation_lockout_condition_active(
                hass, entry, zone_id, IrrigationZoneStatus.LOCKED_DAILY_CAP
            )
            is False
        )

    hass.states.async_remove("binary_sensor.er_leak")
    assert (
        is_irrigation_lockout_condition_active(
            hass, entry, zone_id, IrrigationZoneStatus.LOCKED_LEAK
        )
        is True
    )

    # Dry online leak sensor allows clearing LOCKED_LEAK
    hass.states.async_set("binary_sensor.er_leak", "off")
    assert (
        is_irrigation_lockout_condition_active(
            hass, entry, zone_id, IrrigationZoneStatus.LOCKED_LEAK
        )
        is False
    )

    # Reservoir sensor active / unavailable / unknown / missing fails closed for LOCKED_EMPTY_RESERVOIR
    for bad_res_state in ("on", "unavailable", "unknown"):
        hass.states.async_set("binary_sensor.er_empty", bad_res_state)
        assert (
            is_irrigation_lockout_condition_active(
                hass, entry, zone_id, IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
            )
            is True
        )

    hass.states.async_remove("binary_sensor.er_empty")
    assert (
        is_irrigation_lockout_condition_active(
            hass, entry, zone_id, IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
        )
        is True
    )

    # Reservoir sensor online and off allows clearing LOCKED_EMPTY_RESERVOIR
    hass.states.async_set("binary_sensor.er_empty", "off")
    assert (
        is_irrigation_lockout_condition_active(
            hass, entry, zone_id, IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
        )
        is False
    )

    # Missing subentry or unconfigured safety sensors never deadlock lockout clearing
    assert (
        is_irrigation_lockout_condition_active(
            hass, entry, "unknown_zone", IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
        )
        is False
    )
    sensorless_entry = _make_irrigation_entry(
        hass,
        name="Sensorless Tent",
        leak_sensor=None,
        reservoir_sensor=None,
        zone_id="sub_no_sens",
    )
    assert (
        is_irrigation_lockout_condition_active(
            hass, sensorless_entry, "sub_no_sens", IrrigationZoneStatus.LOCKED_LEAK
        )
        is False
    )
    assert (
        is_irrigation_lockout_condition_active(
            hass, sensorless_entry, "sub_no_sens", IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
        )
        is False
    )

    # cleared_irrigation_zone_state zeroes daily runtime only for LOCKED_DAILY_CAP
    last_watered = datetime(2026, 7, 1, 9, 0, tzinfo=UTC)
    cap_cleared = cleared_irrigation_zone_state(
        IrrigationZonePersistentState(
            daily_runtime_seconds=180.0,
            pulse_started_at=last_watered,
            pulse_target_seconds=20.0,
            pulse_is_manual=True,
            soak_until=last_watered + timedelta(minutes=10),
            last_completed_watering_at=last_watered,
            cycle_baseline_vwc_pct=42.0,
            pulses_in_current_cycle=3,
            locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
            manual_pulse_requested=True,
        )
    )
    assert cap_cleared == IrrigationZonePersistentState(
        daily_runtime_seconds=0.0,
        last_completed_watering_at=last_watered,
    )

    leak_cleared = cleared_irrigation_zone_state(
        IrrigationZonePersistentState(
            daily_runtime_seconds=75.0,
            last_completed_watering_at=last_watered,
            locked_status=IrrigationZoneStatus.LOCKED_LEAK,
        )
    )
    assert leak_cleared == IrrigationZonePersistentState(
        daily_runtime_seconds=75.0,
        last_completed_watering_at=last_watered,
    )


async def test_clear_irrigation_lockout_loaded_and_unloaded_parity(hass: HomeAssistant) -> None:
    """Loaded and unloaded lockout clearing enforce identical fail-closed sensor checks."""
    hass.states.async_set("sensor.er_t", "24.0")
    hass.states.async_set("sensor.er_h", "55.0")
    hass.states.async_set("switch.er_pump", "off")
    hass.states.async_set("binary_sensor.er_leak", "off")
    hass.states.async_set("binary_sensor.er_empty", "off")

    entry = _make_irrigation_entry(hass, name="Parity Tent")
    zone_id = "sub_er_zone"
    last_watered = datetime(2026, 7, 2, 10, 0, tzinfo=UTC)

    # --- Loaded path ---
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # Loaded: unavailable leak sensor blocks clearing LOCKED_LEAK
    coord.stored_state.irrigation_zones[zone_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=60.0,
        last_completed_watering_at=last_watered,
        locked_status=IrrigationZoneStatus.LOCKED_LEAK,
    )
    hass.states.async_set("binary_sensor.er_leak", "unavailable")
    assert await async_clear_irrigation_lockout(hass, entry, zone_id) is False
    assert coord.stored_state.irrigation_zones[zone_id].locked_status is (
        IrrigationZoneStatus.LOCKED_LEAK
    )

    # Loaded: active leak blocks clearing LOCKED_DAILY_CAP and preserves daily runtime
    coord.stored_state.irrigation_zones[zone_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=180.0,
        last_completed_watering_at=last_watered,
        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
    )
    hass.states.async_set("binary_sensor.er_leak", "on")
    with pytest.raises(ServiceValidationError) as err_live_leak:
        await coord.async_clear_zone_lockout(zone_id)
    assert err_live_leak.value.translation_key == "irrigation_lockout_condition_active"
    assert await async_clear_irrigation_lockout(hass, entry, zone_id) is False
    assert coord.stored_state.irrigation_zones[zone_id].daily_runtime_seconds == 180.0

    # Loaded: unavailable reservoir sensor blocks clearing LOCKED_EMPTY_RESERVOIR
    hass.states.async_set("binary_sensor.er_leak", "off")
    hass.states.async_set("binary_sensor.er_empty", "unavailable")
    coord.stored_state.irrigation_zones[zone_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=45.0,
        last_completed_watering_at=last_watered,
        locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
    )
    assert await async_clear_irrigation_lockout(hass, entry, zone_id) is False

    # Loaded: sensors back to off -> clearing succeeds and preserves daily_runtime_seconds
    hass.states.async_set("binary_sensor.er_empty", "off")
    assert await async_clear_irrigation_lockout(hass, entry, zone_id) is True
    assert coord.stored_state.irrigation_zones[zone_id].locked_status is None
    assert coord.stored_state.irrigation_zones[zone_id].daily_runtime_seconds == 45.0

    # --- Unloaded path ---
    assert await hass.config_entries.async_unload(entry.entry_id) is True
    await hass.async_block_till_done()
    store = KrautControlStore(hass, entry.entry_id)

    # Unloaded: unavailable leak sensor blocks LOCKED_LEAK without writing to store
    st = await store.async_load()
    st.irrigation_zones[zone_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=50.0,
        last_completed_watering_at=last_watered,
        locked_status=IrrigationZoneStatus.LOCKED_LEAK,
    )
    await store.async_save(st)
    hass.states.async_set("binary_sensor.er_leak", "unavailable")
    with patch.object(KrautControlStore, "async_save", autospec=True) as save_spy:
        assert await async_clear_irrigation_lockout(hass, entry, zone_id) is False
        save_spy.assert_not_called()

    # Unloaded: leak sensor returns to off -> clears LOCKED_LEAK & keeps daily_runtime_seconds
    hass.states.async_set("binary_sensor.er_leak", "off")
    assert await async_clear_irrigation_lockout(hass, entry, zone_id) is True
    reloaded = await store.async_load()
    assert reloaded.irrigation_zones[zone_id].locked_status is None
    assert reloaded.irrigation_zones[zone_id].daily_runtime_seconds == 50.0
    assert reloaded.irrigation_zones[zone_id].last_completed_watering_at == last_watered

    # Unloaded: LOCKED_DAILY_CAP resets daily_runtime_seconds to 0.0
    reloaded.irrigation_zones[zone_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=180.0,
        last_completed_watering_at=last_watered,
        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
    )
    await store.async_save(reloaded)
    assert await async_clear_irrigation_lockout(hass, entry, zone_id) is True
    after_cap = await store.async_load()
    assert after_cap.irrigation_zones[zone_id].locked_status is None
    assert after_cap.irrigation_zones[zone_id].daily_runtime_seconds == 0.0
    assert after_cap.irrigation_zones[zone_id].last_completed_watering_at == last_watered


async def test_load_live_entry_state_loaded_vs_unloaded(hass: HomeAssistant) -> None:
    """async_load_live_entry_state returns in-memory state when loaded, persisted when unloaded."""
    hass.states.async_set("sensor.er_t", "24.0")
    hass.states.async_set("sensor.er_h", "55.0")
    entry = _make_irrigation_entry(
        hass,
        name="Live State Tent",
        leak_sensor=None,
        reservoir_sensor=None,
    )

    # Unloaded: loads from store without persisting migrations
    unloaded_state = await async_load_live_entry_state(hass, entry)
    assert unloaded_state.active_phase is GrowthPhase.EARLY_VEG

    # Loaded: returns exact runtime.state reference
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()
    live_state = await async_load_live_entry_state(hass, entry)
    assert live_state is entry.runtime_data.state
    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_sync_reconfigured_state_loaded_and_unloaded_modes_and_shift(
    hass: HomeAssistant,
) -> None:
    """Reconfigure sync delegates when loaded, and matches Manual climate-loop reset unloaded."""
    hass.states.async_set("sensor.er_t", "24.0")
    hass.states.async_set("sensor.er_h", "55.0")
    entry = _make_irrigation_entry(
        hass,
        name="Reconf Parity Tent",
        leak_sensor=None,
        reservoir_sensor=None,
    )

    # Loaded delegation returns True on change and False on no-op
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()
    assert (
        await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.ADVISOR,
            new_phase=GrowthPhase.EARLY_VEG,
            phase_day=1,
            baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.EARLY_VEG.value, 1),
        )
        is True
    )
    assert entry.runtime_data.state.operating_mode is OperatingMode.ADVISOR
    assert (
        await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.ADVISOR,
            new_phase=GrowthPhase.EARLY_VEG,
            phase_day=1,
            baseline=(OperatingMode.ADVISOR.value, GrowthPhase.EARLY_VEG.value, 1),
        )
        is False
    )
    assert await hass.config_entries.async_unload(entry.entry_id) is True
    await hass.async_block_till_done()

    # Corrupt CONF_PHASE_DAY on a brand-new unloaded entry safely falls back to DEFAULT_PHASE_DAY
    corrupt_day_entry = _make_irrigation_entry(
        hass,
        name="Corrupt Day Tent",
        leak_sensor=None,
        reservoir_sensor=None,
        extra_data={CONF_PHASE_DAY: "invalid_day"},
    )
    assert (
        await async_sync_reconfigured_state_for_entry(
            hass,
            corrupt_day_entry,
            new_mode=OperatingMode.AUTOPILOT,
            new_phase=GrowthPhase.EARLY_VEG,
            phase_day=4,
            baseline=None,
        )
        is True
    )
    corrupt_reloaded = await KrautControlStore(hass, corrupt_day_entry.entry_id).async_load()
    assert corrupt_reloaded.counters.phase_started_at is not None

    store = KrautControlStore(hass, entry.entry_id)
    now = datetime(2026, 7, 3, 12, 0, tzinfo=UTC)
    seeded_loop = ClimateLoopState(
        pi_integral_error=1.75,
        exhaust_saturated_seconds=120.0,
        cooler_latched=True,
        heater_latched=True,
        room_to_tent_gain=0.65,
        lung_cool_no_benefit=True,
    )
    state = await store.async_load()
    state.operating_mode = OperatingMode.AUTOPILOT
    state.active_phase = GrowthPhase.EARLY_VEG
    state.counters = replace(
        state.counters,
        phase_started_at=now,
        climate_loop=seeded_loop,
        lights_on_shift=LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(7, 0),
            target_time=time(8, 0),
            max_minutes_per_day=30,
            step_direction=1,
            completed_steps=2,
            total_steps=4,
            next_step_at_utc=now + timedelta(hours=12),
        ),
    )
    await store.async_save(state)

    # Unloaded no-op does not write to store
    with patch.object(KrautControlStore, "async_save", autospec=True) as save_spy:
        assert (
            await async_sync_reconfigured_state_for_entry(
                hass,
                entry,
                new_mode=OperatingMode.AUTOPILOT,
                new_phase=GrowthPhase.EARLY_VEG,
                phase_day=1,
                baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.EARLY_VEG.value, 1),
                cancel_lights_on_shift=False,
            )
            is False
        )
        save_spy.assert_not_called()

    # Unloaded mode switch NOT involving Manual (AUTOPILOT -> ADVISOR) preserves climate_loop
    assert (
        await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.ADVISOR,
            new_phase=GrowthPhase.EARLY_VEG,
            phase_day=1,
            baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.EARLY_VEG.value, 1),
            cancel_lights_on_shift=True,
        )
        is True
    )
    after_advisor = await store.async_load()
    assert after_advisor.operating_mode is OperatingMode.ADVISOR
    assert after_advisor.counters.lights_on_shift is None
    assert after_advisor.counters.climate_loop.pi_integral_error == pytest.approx(1.75)
    assert after_advisor.counters.climate_loop.cooler_latched is True

    # Unloaded switch ADVISOR -> MANUAL clears frozen pre-Advisor smoothing latches and slew anchor
    assert (
        await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.MANUAL,
            new_phase=GrowthPhase.EARLY_VEG,
            phase_day=1,
            baseline=(OperatingMode.ADVISOR.value, GrowthPhase.EARLY_VEG.value, 1),
        )
        is True
    )
    after_manual = await store.async_load()
    assert after_manual.operating_mode is OperatingMode.MANUAL
    assert after_manual.counters.climate_loop.pi_integral_error == 0.0
    assert after_manual.counters.climate_loop.cooler_latched is False
    assert after_manual.counters.climate_loop.heater_latched is False
    assert after_manual.counters.climate_loop.room_mold_breach_latched is False
    assert after_manual.counters.climate_loop.last_exhaust_pct is None
    assert after_manual.counters.climate_loop.room_to_tent_gain == pytest.approx(0.65)
    assert after_manual.counters.climate_loop.lung_cool_no_benefit is True

    # Unloaded switch OUT OF Manual -> Autopilot resets PI/tent latches while preserving smoothing
    seeded_active_loop = replace(
        seeded_loop,
        room_mold_breach_latched=True,
        last_exhaust_pct=42.5,
        mold_guard_latched=True,
    )
    after_manual.counters = replace(after_manual.counters, climate_loop=seeded_active_loop)
    await store.async_save(after_manual)
    assert (
        await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.AUTOPILOT,
            new_phase=GrowthPhase.EARLY_VEG,
            phase_day=1,
            baseline=(OperatingMode.MANUAL.value, GrowthPhase.EARLY_VEG.value, 1),
        )
        is True
    )
    after_auto = await store.async_load()
    assert after_auto.operating_mode is OperatingMode.AUTOPILOT
    assert after_auto.counters.climate_loop.pi_integral_error == 0.0
    assert after_auto.counters.climate_loop.cooler_latched is False
    assert after_auto.counters.climate_loop.mold_guard_latched is False
    assert after_auto.counters.climate_loop.room_mold_breach_latched is True
    assert after_auto.counters.climate_loop.last_exhaust_pct == pytest.approx(42.5)
    assert after_auto.counters.climate_loop.room_to_tent_gain == pytest.approx(0.65)
    assert after_auto.counters.climate_loop.lung_cool_no_benefit is True

    # Unloaded switch ADVISOR -> AUTOPILOT clears frozen pre-Advisor smoothing latches & slew anchor
    after_auto.operating_mode = OperatingMode.ADVISOR
    after_auto.counters = replace(after_auto.counters, climate_loop=seeded_active_loop)
    await store.async_save(after_auto)
    assert (
        await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.AUTOPILOT,
            new_phase=GrowthPhase.EARLY_VEG,
            phase_day=1,
            baseline=(OperatingMode.ADVISOR.value, GrowthPhase.EARLY_VEG.value, 1),
        )
        is True
    )
    after_adv_to_auto = await store.async_load()
    assert after_adv_to_auto.operating_mode is OperatingMode.AUTOPILOT
    assert after_adv_to_auto.counters.climate_loop.mold_guard_latched is False
    assert after_adv_to_auto.counters.climate_loop.room_mold_breach_latched is False
    assert after_adv_to_auto.counters.climate_loop.last_exhaust_pct is None
    assert after_adv_to_auto.counters.climate_loop.pi_integral_error == pytest.approx(1.75)


async def test_sync_reconfigured_state_unloaded_evicted_snapshot_cleanup_resilience(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Unloaded reconfigure deletes unreferenced evicted snapshots and tolerates delete errors."""
    entry = _make_irrigation_entry(
        hass,
        name="Evict Snap Tent",
        leak_sensor=None,
        reservoir_sensor=None,
        extra_options={CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_main"}]},
    )
    store = KrautControlStore(hass, entry.entry_id)
    base_ts = datetime(2026, 6, 1, 8, 0, tzinfo=UTC)

    # Seed MAX_PHASE_CHANGE_ENTRIES_PER_RUN phase_change entries so the next phase change
    # evicts the oldest entry (holding 2 unreferenced files + 1 archived-referenced file).
    unreferenced_fail = "snapshots/evict_snap_tent/run_001/evict_fail.jpg"
    unreferenced_ok = "snapshots/evict_snap_tent/run_001/evict_ok.jpg"
    shared_archived = "snapshots/evict_snap_tent/run_001/shared_arch.jpg"

    oldest_entry = RunJournalEntry(
        entry_id="pc-000",
        timestamp_utc=base_ts,
        run_day=1,
        phase=GrowthPhase.SEEDLING.value,
        phase_day=1,
        tags=(JOURNAL_TAG_PHASE_CHANGE,),
        media=(
            JournalMedia(file_path=unreferenced_fail, captured_at=base_ts),
            JournalMedia(file_path=unreferenced_ok, captured_at=base_ts),
            JournalMedia(file_path=shared_archived, captured_at=base_ts),
        ),
    )
    other_entries = [
        RunJournalEntry(
            entry_id=f"pc-{idx:03d}",
            timestamp_utc=base_ts + timedelta(hours=idx),
            run_day=1,
            phase=GrowthPhase.EARLY_VEG.value,
            phase_day=1,
            tags=(JOURNAL_TAG_PHASE_CHANGE,),
        )
        for idx in range(1, MAX_PHASE_CHANGE_ENTRIES_PER_RUN)
    ]
    archived_run = LastRunSummary(
        finished_at=base_ts - timedelta(days=1),
        total_days=10,
        flower_days=0,
        total_energy_kwh=5.0,
        run_id="run-000",
        run_number=1,
        journal=(
            RunJournalEntry(
                entry_id="arch-ref",
                timestamp_utc=base_ts - timedelta(days=2),
                run_day=1,
                phase=GrowthPhase.LATE_FLOWER.value,
                phase_day=1,
                media=(JournalMedia(file_path=shared_archived, captured_at=base_ts),),
            ),
        ),
    )

    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        operating_mode=OperatingMode.AUTOPILOT,
        run_counter=2,
        counters=PersistentCounters(
            run_started_at=base_ts,
            phase_started_at=base_ts,
        ),
        current_run_journal=[oldest_entry, *other_entries],
        run_history=[archived_run],
    )
    await store.async_save(state)

    deleted_paths: list[str] = []

    async def _flaky_delete(_hass: HomeAssistant, rel_path: str) -> bool:
        deleted_paths.append(rel_path)
        if rel_path == unreferenced_fail:
            raise OSError("disk read-only")
        return True

    caplog.clear()
    with patch(
        "custom_components.kraut_control.runs.entry_runs.async_delete_snapshot_file",
        side_effect=_flaky_delete,
    ):
        changed = await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.AUTOPILOT,
            new_phase=GrowthPhase.EARLY_FLOWER,
            phase_day=3,
            baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.EARLY_VEG.value, 1),
        )

    assert changed is True
    # Only unreferenced evicted files are deleted; failure on first does not abort second.
    assert deleted_paths == [unreferenced_fail, unreferenced_ok]
    assert "Failed to delete evicted snapshot" in caplog.text
    reloaded = await store.async_load()
    assert reloaded.active_phase is GrowthPhase.EARLY_FLOWER
    assert all(e.entry_id != "pc-000" for e in reloaded.current_run_journal)

    # Also verify HomeAssistantError during snapshot delete is handled gracefully
    oldest_again = RunJournalEntry(
        entry_id="pc-001",
        timestamp_utc=base_ts + timedelta(hours=1),
        run_day=1,
        phase=GrowthPhase.EARLY_VEG.value,
        phase_day=1,
        tags=(JOURNAL_TAG_PHASE_CHANGE,),
        media=(
            JournalMedia(
                file_path="snapshots/evict_snap_tent/run_001/ha_err.jpg",
                captured_at=base_ts,
            ),
        ),
    )
    reloaded.current_run_journal[0] = oldest_again
    await store.async_save(reloaded)

    with patch(
        "custom_components.kraut_control.runs.entry_runs.async_delete_snapshot_file",
        new=AsyncMock(side_effect=HomeAssistantError("executor failure")),
    ):
        changed_again = await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.AUTOPILOT,
            new_phase=GrowthPhase.LATE_FLOWER,
            phase_day=1,
            baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.EARLY_FLOWER.value, 3),
        )
    assert changed_again is True
    assert (await store.async_load()).active_phase is GrowthPhase.LATE_FLOWER

    # Unloaded mode switch to MANUAL resets tent latches while preserving last_exhaust_pct and
    # room_mold_breach_latched (matching loaded _reset_climate_loop_for_target_switch).
    from custom_components.kraut_control.engine import ClimateLoopState

    st_before = await store.async_load()
    st_before.counters = replace(
        st_before.counters,
        climate_loop=ClimateLoopState(
            pi_integral_error=5.0,
            mold_guard_latched=True,
            circ_rh_boost_latched=True,
            room_mold_breach_latched=True,
            last_exhaust_pct=38.5,
        ),
    )
    await store.async_save(st_before)
    assert (
        await async_sync_reconfigured_state_for_entry(
            hass,
            entry,
            new_mode=OperatingMode.MANUAL,
            new_phase=GrowthPhase.LATE_FLOWER,
            phase_day=1,
            baseline=(OperatingMode.AUTOPILOT.value, GrowthPhase.LATE_FLOWER.value, 1),
        )
        is True
    )
    st_after = await store.async_load()
    assert st_after.counters.climate_loop.pi_integral_error == pytest.approx(0.0)
    assert st_after.counters.climate_loop.mold_guard_latched is False
    assert st_after.counters.climate_loop.circ_rh_boost_latched is False
    assert st_after.counters.climate_loop.room_mold_breach_latched is True
    assert st_after.counters.climate_loop.last_exhaust_pct == pytest.approx(38.5)
