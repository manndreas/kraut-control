"""Integration tests for KrautControlCoordinator orchestration, isolation, rooms, and faults."""

from __future__ import annotations

from collections.abc import Callable, Coroutine, Mapping
from datetime import timedelta
from types import MappingProxyType

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.const import (
    CONF_NAME,
)
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_ROOM_RH_PCT,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_TEMP_SENSORS,
    DOMAIN,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    KrautControlCoordinator,
)
from custom_components.kraut_control.coordinator.tick import TickInputs
from custom_components.kraut_control.engine import LungRoomArbitrationResult, TickResult
from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator
from custom_components.kraut_control.models import KrautControlConfigEntry

from ._helpers import (
    expire_startup_grace,
    get_shared_room,
    has_shared_room,
    make_growbox_entry,
    require_state,
    track_service_calls,
)


async def _noop_service(_call: ServiceCall) -> None:
    """Async no-op service handler avoiding HA executor thread dispatch in tests."""
    return None


def _assert_flow_form(result: Mapping[str, object]) -> str:
    """Assert a config/subentry flow step returned an error-free form and return its flow_id."""
    assert result.get("type") == FlowResultType.FORM, result
    assert not result.get("errors"), result
    return str(result["flow_id"])


def _assert_flow_created(result: Mapping[str, object]) -> None:
    """Assert a config/subentry flow step completed by creating an entry or subentry."""
    assert result.get("type") == FlowResultType.CREATE_ENTRY, result


async def test_advisor_irrigation_non_interference_shared_pump_and_room_vent_hold(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Advisor/Standby never shuts off external pumps, shared-pump dedup, & room vent hold."""
    from homeassistant.core import Context

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-12-10T12:00:00+00:00")
    from custom_components.kraut_control.const import (
        CONF_DAILY_MAX_SECONDS,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_PULSE_SECONDS,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.engine import OperatingMode

    calls = track_service_calls(hass)
    if not hass.services.has_service("switch", "turn_on"):
        hass.services.async_register("switch", "turn_on", _noop_service)
    if not hass.services.has_service("switch", "turn_off"):
        hass.services.async_register("switch", "turn_off", _noop_service)
    if not hass.services.has_service("select", "select_option"):
        hass.services.async_register("select", "select_option", _noop_service)

    hass.states.async_set("sensor.adv_t", "24.5")
    hass.states.async_set("sensor.adv_h", "50.0")
    hass.states.async_set("switch.ext_pump", "on")
    hass.states.async_set("sensor.adv_rt", "21.0")
    hass.states.async_set("sensor.adv_rh", "35.0")
    hass.states.async_set(
        "select.adv_hrv", "medium", {"options": ["inactive", "low", "medium", "high"]}
    )

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = _assert_flow_form(s1)
    s2 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Shadow Irrigation Tent",
            CONF_TEMP_SENSORS: ["sensor.adv_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.adv_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    _assert_flow_form(s2)
    s3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    _assert_flow_form(s3)
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    _assert_flow_created(done)
    entry = done.get("result")
    assert entry is not None

    iz = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    iz_done = await hass.config_entries.subentries.async_configure(
        _assert_flow_form(iz),
        {
            CONF_ZONE_NAME: "Zone A",
            CONF_IRRIGATION_ACTUATOR: "switch.ext_pump",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 20,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                CONF_DAILY_MAX_SECONDS: 180,
            },
        },
    )
    _assert_flow_created(iz_done)
    # Attach a legacy second zone sharing switch.ext_pump directly (pre-guard configs still
    # benefit from runtime shared-pump deduplication in coordinator dispatch).
    hass.config_entries.async_add_subentry(
        entry,
        config_entries.ConfigSubentry(
            data=MappingProxyType(
                {
                    CONF_ZONE_NAME: "Zone B",
                    CONF_IRRIGATION_ACTUATOR: "switch.ext_pump",
                    CONF_SUBSTRATE_TYPE: "standard_soil",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    CONF_INTERVAL_HOURS: 24,
                    CONF_PULSE_SECONDS: 20,
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                    CONF_DAILY_MAX_SECONDS: 180,
                }
            ),
            subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
            title="Zone B",
            unique_id="irrigation_zone:zone_b",
        ),
    )
    await hass.async_block_till_done()

    lr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_step = await hass.config_entries.subentries.async_configure(
        _assert_flow_form(lr),
        {
            CONF_ROOM_NAME: "Shadow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.adv_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.adv_rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.adv_hrv",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    lr_done = await hass.config_entries.subentries.async_configure(
        _assert_flow_form(lr_step),
        {CONF_STANDBY_BASELINE_PRESET: "low"},
    )
    _assert_flow_created(lr_done)
    await hass.async_block_till_done()

    # Advisor mode must not shut off externally running pumps or overwrite HRV state.
    pump_off_calls = [
        c
        for c in calls
        if c.get("domain") == "switch"
        and c.get("service") == "turn_off"
        and c.get("service_data", {}).get("entity_id") == "switch.ext_pump"
    ]
    assert pump_off_calls == []
    hrv_calls = [
        c
        for c in calls
        if c.get("domain") == "select"
        and c.get("service_data", {}).get("entity_id") == "select.adv_hrv"
    ]
    assert hrv_calls == []

    coord = entry.runtime_data.coordinator
    hass.states.async_set("sensor.adv_h", "35.0")
    await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    room_rt = get_shared_room(coord)
    assert room_rt.ventilation_adapter is not None
    assert room_rt.ventilation_adapter.has_transient_snapshot is True

    # Human manually overrides select.adv_hrv -> hold activates; when humidify demand clears,
    # stale snapshot must be discarded rather than overwriting the user's manual choice.
    hass.states.async_set(
        "select.adv_hrv",
        "high",
        {"options": ["inactive", "low", "medium", "high"]},
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    assert room_rt.override_tracker.is_on_hold("select.adv_hrv") is True
    calls_before = len(calls)
    hass.states.async_set("sensor.adv_h", "62.0")
    await coord.async_refresh()
    assert room_rt.ventilation_adapter.has_transient_snapshot is False
    assert not any(
        c.get("domain") == "select"
        and c.get("service_data", {}).get("entity_id") == "select.adv_hrv"
        for c in calls[calls_before:]
    )

    # Shared pump dedup: Zone A pulsing + Zone B idle must only turn_on, never turn_off.
    z_a, z_b = coord.irrigation_zone_subentries
    hass.states.async_set("switch.ext_pump", "off")
    await hass.async_block_till_done()
    coord.override_tracker.clear_hold()
    calls_before_pump = len(calls)
    # Mark Zone B recently watered so only Zone A pulses
    from custom_components.kraut_control.engine import IrrigationZonePersistentState

    coord.stored_state.irrigation_zones[z_b.subentry_id] = IrrigationZonePersistentState(
        last_completed_watering_at=dt_util.utcnow()
    )
    coord.stored_state.irrigation_zones[z_a.subentry_id] = IrrigationZonePersistentState()
    await coord.async_refresh()
    pump_calls_after = [
        c.get("service")
        for c in calls[calls_before_pump:]
        if c.get("domain") == "switch"
        and c.get("service_data", {}).get("entity_id") == "switch.ext_pump"
    ]
    assert pump_calls_after == ["turn_on"]


async def test_appliance_and_pump_power_sensors_end_to_end(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify humidifier/dehumidifier tank-empty and pump dry-run wattage end-to-end."""
    from homeassistant.helpers import issue_registry as ir

    from custom_components.kraut_control.bindings import collect_referenced_sensor_entities
    from custom_components.kraut_control.const import (
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_PUMP_POWER_SENSOR,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.engine import (
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
    )

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")

    hass.states.async_set("sensor.pwr_t", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.pwr_rh", "40.0", {"unit_of_measurement": "%"})
    hass.states.async_set("switch.pwr_hum", "on")
    hass.states.async_set("sensor.pwr_hum_w", "0.8", {"unit_of_measurement": "W"})
    hass.states.async_set("switch.pwr_dehum", "off")
    hass.states.async_set("switch.pwr_pump", "on")
    hass.states.async_set("sensor.pwr_pump_w", "1.2", {"unit_of_measurement": "W"})

    entry = make_growbox_entry(
        name="Power Tent",
        unique_id="power_tent",
        temp_sensors=("sensor.pwr_t",),
        humidity_sensors=("sensor.pwr_rh",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=1,
        lights_on_time="06:00:00",
        operating_mode="autopilot",
        device_bindings=[
            {
                "role": "humidifier",
                "control": "switch.pwr_hum",
                "power_sensor": "sensor.pwr_hum_w",
            },
            {
                "role": "dehumidifier",
                "control": "switch.pwr_dehum",
                "power_sensor": "sensor.pwr_dehum_missing_w",
            },
        ],
        subentries_data=[
            {
                "data": {
                    CONF_ZONE_NAME: "Pump Zone",
                    CONF_IRRIGATION_ACTUATOR: "switch.pwr_pump",
                    CONF_SUBSTRATE_TYPE: "standard_soil",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    CONF_PUMP_POWER_SENSOR: "sensor.pwr_pump_w",
                },
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Pump Zone",
                "unique_id": "pump_zone",
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    refs = collect_referenced_sensor_entities(entry)
    assert "sensor.pwr_hum_w" in refs
    assert "sensor.pwr_dehum_missing_w" in refs
    assert "sensor.pwr_pump_w" in refs

    # Power telemetry entities are created even without light/exhaust power sensors
    assert hass.states.get("sensor.power_tent_run_energy") is not None
    assert hass.states.get("sensor.power_tent_lifetime_energy") is not None

    coord = entry.runtime_data.coordinator
    expire_startup_grace(coord)

    # Simulate humidifier running > 60s at 0.8 W and pump pulsing > 5s at 1.2 W
    hum_state = hass.states.get("switch.pwr_hum")
    assert hum_state is not None
    hum_state.last_changed = dt_util.utcnow() - timedelta(minutes=3)

    zone_sub = next(iter(entry.subentries.values()))
    coord.stored_state.irrigation_zones[zone_sub.subentry_id] = IrrigationZonePersistentState(
        pulse_started_at=dt_util.utcnow() - timedelta(seconds=10),
        pulse_target_seconds=20.0,
    )
    await coord.async_refresh()
    await hass.async_block_till_done()

    assert coord.data.result.status.value == "fault_empty_tank"
    assert coord.data.irrigation_zones[zone_sub.subentry_id].result.status is (
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    )
    fault_state = require_state(hass, "binary_sensor.power_tent_device_or_sensor_fault")
    assert fault_state.state == "on"
    assert "empty_tank" in fault_state.attributes["fault_reasons"]
    assert "sensor.pwr_dehum_missing_w" in fault_state.attributes["affected_entities"]

    issue_reg = ir.async_get(hass)
    assert issue_reg.async_get_issue(DOMAIN, f"empty_tank_{entry.entry_id}") is not None
    assert (
        issue_reg.async_get_issue(
            DOMAIN, f"missing_entity_{entry.entry_id}_sensor.pwr_dehum_missing_w"
        )
        is not None
    )


async def _setup_iso_tent_a(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> tuple[
    KrautControlConfigEntry,
    KrautControlCoordinator,
    list[tuple[str, str]],
    dict[str, bool],
    Callable[[ServiceCall], Coroutine[object, object, None]],
]:
    """Create Iso Tent A with irrigation zone, Conflict Room, and service call recorders."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T06:00:00+00:00")
    from homeassistant.exceptions import HomeAssistantError

    from custom_components.kraut_control.const import (
        CONF_DAILY_MAX_SECONDS,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_PULSE_SECONDS,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )

    dispatch_order: list[tuple[str, str]] = []
    fail_light = {"on": False}

    async def _rec_valve(call: ServiceCall) -> None:
        dispatch_order.append((call.domain, call.service))

    async def _rec_light(call: ServiceCall) -> None:
        dispatch_order.append((call.domain, call.service))
        if fail_light["on"]:
            raise HomeAssistantError("light offline")

    async def _rec_switch(call: ServiceCall) -> None:
        dispatch_order.append((call.domain, call.service))
        if call.data.get("entity_id") == "switch.room_bad_dehum":
            raise HomeAssistantError("dehum offline")

    for srv in ("open_valve", "close_valve", "set_valve_position"):
        hass.services.async_register("valve", srv, _rec_valve)
    for srv in ("turn_on", "turn_off"):
        hass.services.async_register("light", srv, _rec_light)
        hass.services.async_register("switch", srv, _rec_switch)

    hass.states.async_set("sensor.iso_t", "24.5")
    hass.states.async_set("sensor.iso_h", "55.0")
    hass.states.async_set("light.iso_led", "on")
    hass.states.async_set("valve.iso_bed", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.iso_rt", "21.0")
    hass.states.async_set("sensor.iso_rh", "72.0")
    hass.states.async_set("switch.room_bad_dehum", "off")
    hass.states.async_set("switch.room_other_dehum", "off")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = _assert_flow_form(s1)
    s2 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Iso Tent A",
            CONF_TEMP_SENSORS: ["sensor.iso_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.iso_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
        },
    )
    _assert_flow_form(s2)
    s3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.iso_led",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    _assert_flow_form(s3)
    done_a = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    _assert_flow_created(done_a)
    entry_a = done_a.get("result")
    assert entry_a is not None

    irr = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    irr_done = await hass.config_entries.subentries.async_configure(
        _assert_flow_form(irr),
        {
            CONF_ZONE_NAME: "Iso Bed",
            CONF_IRRIGATION_ACTUATOR: "valve.iso_bed",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: "interval",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 30,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                CONF_DAILY_MAX_SECONDS: 120,
            },
        },
    )
    _assert_flow_created(irr_done)
    lr_a = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_a_done = await hass.config_entries.subentries.async_configure(
        _assert_flow_form(lr_a),
        {
            CONF_ROOM_NAME: "Conflict Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.iso_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.iso_rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "switch.room_bad_dehum",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
            },
        },
    )
    _assert_flow_created(lr_a_done)
    await hass.async_block_till_done()

    loaded_a = hass.config_entries.async_get_entry(entry_a.entry_id)
    assert loaded_a is not None
    coord_a = loaded_a.runtime_data.coordinator
    expire_startup_grace(coord_a)
    return loaded_a, coord_a, dispatch_order, fail_light, _rec_switch


async def test_service_failure_isolation_priority_order_and_delayed_save(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify P0 irrigation runs despite light failure and routine ticks use delayed saves."""
    import asyncio
    from unittest.mock import patch

    from custom_components.kraut_control.engine import IrrigationZonePersistentState

    _entry_a, coord_a, dispatch_order, fail_light, _rec_switch = await _setup_iso_tent_a(
        hass, freezer
    )
    sub_id = next(iter(coord_a.irrigation_zone_subentries)).subentry_id

    # P0 watchdog valve close must run before a failing P3 light command; the tick stays healthy
    # and both tent and room command failures surface in device_fault_reasons.
    hass.states.async_set("light.iso_led", "off")
    hass.states.async_set("valve.iso_bed", "open", {"supported_features": 0})
    coord_a.override_tracker.clear_hold()
    # Reset adapter write-guard state so setup dispatches do not throttle this tick via
    # real time.monotonic() without patching the monotonic clock.
    for adapter in coord_a.adapters.values():
        adapter._last_write_monotonic = None
        adapter._last_applied_command = None
    coord_a.stored_state.irrigation_zones[sub_id] = IrrigationZonePersistentState(
        pulse_started_at=dt_util.utcnow() - timedelta(seconds=120),
        pulse_target_seconds=30.0,
    )
    fail_light["on"] = True
    hass.services.async_register("switch", "turn_on", _rec_switch)
    hass.services.async_register("switch", "turn_off", _rec_switch)
    dispatch_order.clear()
    await coord_a.async_refresh()
    assert coord_a.last_update_success is True
    assert ("valve", "close_valve") in dispatch_order
    assert ("light", "turn_on") in dispatch_order
    assert dispatch_order.index(("valve", "close_valve")) < dispatch_order.index(
        ("light", "turn_on")
    )
    assert "actuator_command_failed" in coord_a.data.device_fault_reasons
    assert "light.iso_led" in coord_a.data.device_fault_entities
    assert "switch.room_bad_dehum" in coord_a.data.device_fault_entities
    fail_light["on"] = False

    # Routine idle ticks use async_delay_save to avoid immediate SD-card writes every 30s.
    hass.states.async_set("light.iso_led", "on")
    hass.states.async_set("valve.iso_bed", "closed", {"supported_features": 0})
    await coord_a.async_refresh()
    with (
        patch.object(coord_a.store, "async_save", wraps=coord_a.store.async_save) as spy_save,
        patch.object(
            coord_a.store,
            "async_delay_save",
            wraps=coord_a.store.async_delay_save,
        ) as spy_delay,
    ):
        await asyncio.gather(coord_a.async_refresh(), coord_a.async_refresh())
        assert spy_save.await_count == 0
        assert spy_delay.call_count >= 1


async def test_lung_room_duplicate_name_guard_and_config_mismatch_fault(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Conflicting Lung Room hardware preserves canonical targets and flags config mismatch."""
    from custom_components.kraut_control.const import SHARED_LUNG_ROOM_NEW

    _entry_a, coord_a, _dispatch_order, _fail_light, _rec_switch = await _setup_iso_tent_a(
        hass, freezer
    )

    # Conflicting hardware under the same room name preserves canonical targets and surfaces
    # lung_room_config_mismatch.
    s2 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid2 = _assert_flow_form(s2)
    s2_step1 = await hass.config_entries.flow.async_configure(
        fid2,
        {
            CONF_NAME: "Iso Tent B",
            CONF_TEMP_SENSORS: ["sensor.iso_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.iso_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
        },
    )
    _assert_flow_form(s2_step1)
    s2_step2 = await hass.config_entries.flow.async_configure(
        fid2,
        {
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    _assert_flow_form(s2_step2)
    done_b = await hass.config_entries.flow.async_configure(
        fid2,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    _assert_flow_created(done_b)
    entry_b = done_b.get("result")
    assert entry_b is not None

    lr_b_pick = await hass.config_entries.subentries.async_init(
        (entry_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_b_details = await hass.config_entries.subentries.async_configure(
        _assert_flow_form(lr_b_pick),
        {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
    )
    # UI flow blocks accidental duplicate room name on a separate new room
    dup_err = await hass.config_entries.subentries.async_configure(
        _assert_flow_form(lr_b_details),
        {
            CONF_ROOM_NAME: "Conflict Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.iso_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.iso_rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "switch.room_other_dehum",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
            },
        },
    )
    assert dup_err.get("type") == FlowResultType.FORM
    assert dup_err.get("errors") == {CONF_ROOM_NAME: "name_already_exists"}

    # Simulate a legacy/storage-level conflicting subentry directly to verify runtime mismatch guard
    hass.config_entries.async_add_subentry(
        entry_b,
        config_entries.ConfigSubentry(
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title="Conflict Room",
            unique_id="lung_room:conflict_room",
            data=MappingProxyType(
                {
                    CONF_ROOM_NAME: "Conflict Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.iso_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.iso_rh"],
                    CONF_ROOM_DEHUMIDIFIER: "switch.room_other_dehum",
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                }
            ),
        ),
    )
    await hass.async_block_till_done()

    room_rt = get_shared_room(coord_a)
    assert room_rt.targets.dehumidifier_id == "switch.room_bad_dehum"
    assert coord_a.domain_arbiter.has_config_mismatch(coord_a.room_key) is True
    await coord_a.async_refresh()
    assert "lung_room_config_mismatch" in coord_a.data.device_fault_reasons

    assert await hass.config_entries.async_unload(entry_b.entry_id) is True
    assert coord_a.domain_arbiter.has_config_mismatch(coord_a.room_key) is False


async def _setup_uis_and_quiet_room_tents(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> tuple[MockConfigEntry, MockConfigEntry, KrautControlCoordinator, KrautControlCoordinator]:
    """Set up sibling growboxes sharing a Lung Room with UIS and smart-plug power sensors."""
    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr

    from custom_components.kraut_control.const import (
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
        CONF_LUNG_ROOM_QUIET_HOURS_END,
        CONF_LUNG_ROOM_QUIET_HOURS_START,
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    )
    from custom_components.kraut_control.engine import OperatingMode

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-15T23:00:00+00:00")

    ext_entry = MockConfigEntry(domain="ac_infinity", title="External HW")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    dev_circ = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "fault_circ")},
        name="Umluft Unten",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "fault_circ_spd",
        suggested_object_id="fault_circ_on_power_level",
        device_id=dev_circ.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "fault_circ_mode",
        suggested_object_id="fault_circ_mode",
        device_id=dev_circ.id,
    )

    dev_circ_plug = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "fault_circ2_plug")},
        name="Umluft Oben",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "fault_circ2_sw",
        suggested_object_id="fault_circ2",
        device_id=dev_circ_plug.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "fault_circ2_pw",
        suggested_object_id="fault_circ2_power",
        device_id=dev_circ_plug.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    dev_heater = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "fault_heat_plug")},
        name="Zeltheizung",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "fault_heat_sw",
        suggested_object_id="fault_heater",
        device_id=dev_heater.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "fault_heat_pw",
        suggested_object_id="fault_heater_power",
        device_id=dev_heater.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    dev_cooler = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "fault_cool_plug")},
        name="Zeltkühlung",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "fault_cool_sw",
        suggested_object_id="fault_cooler",
        device_id=dev_cooler.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "fault_cool_pw",
        suggested_object_id="fault_cooler_power",
        device_id=dev_cooler.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    dev_room_dehum = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "fault_rdehum_plug")},
        name="Raumentfeuchter",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "fault_rdehum_sw",
        suggested_object_id="fault_room_dehum",
        device_id=dev_room_dehum.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "fault_rdehum_pw",
        suggested_object_id="fault_room_dehum_power",
        device_id=dev_room_dehum.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    hass.services.async_register("fan", "set_percentage", _noop_service)
    hass.services.async_register("fan", "turn_on", _noop_service)
    hass.services.async_register("fan", "turn_off", _noop_service)
    hass.services.async_register("number", "set_value", _noop_service)
    hass.services.async_register("select", "select_option", _noop_service)
    hass.services.async_register("switch", "turn_on", _noop_service)
    hass.services.async_register("switch", "turn_off", _noop_service)

    hass.states.async_set("sensor.fault_t", "18.0")
    hass.states.async_set("sensor.fault_h", "55.0")
    hass.states.async_set("sensor.fault_rt", "22.0")
    hass.states.async_set("sensor.fault_rh", "70.0")
    hass.states.async_set("fan.fault_exh", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("sensor.fault_exh_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set(
        "number.fault_circ_on_power_level",
        "3",
        {"min": 0, "max": 10, "friendly_name": "Umluft Unten Einschaltstufe"},
    )
    hass.states.async_set(
        "select.fault_circ_mode",
        "Auto",
        {"options": ["Off", "On", "Auto", "VPD", "Cycle", "Schedule"]},
    )
    hass.states.async_set("switch.fault_circ2", "on", {"friendly_name": "Umluft Oben"})
    hass.states.async_set("sensor.fault_circ2_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set("switch.fault_heater", "on", {"friendly_name": "Zeltheizung"})
    hass.states.async_set("sensor.fault_heater_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set("switch.fault_cooler", "off", {"friendly_name": "Zeltkühlung"})
    hass.states.async_set("sensor.fault_cooler_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set(
        "select.fault_kwl",
        "low",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    hass.states.async_set("switch.fault_room_dehum", "on", {"friendly_name": "Raumentfeuchter"})
    hass.states.async_set("sensor.fault_room_dehum_power", "0.0", {"unit_of_measurement": "W"})

    lung_sub_data = {
        CONF_ROOM_NAME: "Bedroom Quiet",
        CONF_ROOM_TEMP_SENSORS: ["sensor.fault_rt"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.fault_rh"],
        CONF_ROOM_VENTILATION_ENTITY: "select.fault_kwl",
        CONF_ROOM_DEHUMIDIFIER: "switch.fault_room_dehum",
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: False,
        CONF_LUNG_ROOM_QUIET_HOURS_START: "22:00:00",
        CONF_LUNG_ROOM_QUIET_HOURS_END: "07:00:00",
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 25.0,
        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: False,
    }
    entry_a = make_growbox_entry(
        name="Fault Tent A",
        temp_sensors=("sensor.fault_t",),
        humidity_sensors=("sensor.fault_h",),
        exhaust_fan="fan.fault_exh",
        exhaust_power_sensor="sensor.fault_exh_power",
        circulation_fans=("number.fault_circ_on_power_level", "switch.fault_circ2"),
        heater="switch.fault_heater",
        cooler="switch.fault_cooler",
        operating_mode=OperatingMode.AUTOPILOT.value,
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Bedroom Quiet",
                "unique_id": "lung_room:bedroom_quiet",
                "data": MappingProxyType(dict(lung_sub_data)),
            }
        ],
    )
    entry_b = make_growbox_entry(
        name="Fault Tent B",
        temp_sensors=("sensor.fault_t",),
        humidity_sensors=("sensor.fault_h",),
        operating_mode=OperatingMode.AUTOPILOT.value,
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Bedroom Quiet",
                "unique_id": "lung_room:bedroom_quiet",
                "data": MappingProxyType(dict(lung_sub_data)),
            }
        ],
    )
    entry_a.add_to_hass(hass)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    await hass.async_block_till_done()

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    expire_startup_grace(coord_a, coord_b)

    # Advance past 90 s settle window and refresh
    freezer.tick(timedelta(seconds=120))
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    return entry_a, entry_b, coord_a, coord_b


async def test_end_to_end_uis_conflict_and_power_loss_fault_repairs(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify UIS circulation conflict, actuator power-loss Repairs, and auto-clear on recovery."""
    from homeassistant.helpers import issue_registry as ir

    from custom_components.kraut_control.repairs import (
        ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
        ISSUE_UIS_CONFLICT_PREFIX,
    )

    entry_a, _entry_b, coord_a, _coord_b = await _setup_uis_and_quiet_room_tents(hass, freezer)

    fault_st = require_state(hass, "binary_sensor.fault_tent_a_device_or_sensor_fault")
    assert fault_st.state == "on"
    reasons = set(fault_st.attributes["fault_reasons"])
    assert "controller_mode_conflict" in reasons
    assert "exhaust_fan_failure" in reasons
    assert "circulation_fan_failure" in reasons
    assert "heater_no_power" in reasons
    assert "lung_room_actuator_no_power" in reasons
    affected = set(fault_st.attributes["affected_entities"])
    assert "select.fault_circ_mode" in affected
    assert "fan.fault_exh" in affected
    assert "switch.fault_circ2" in affected
    assert "switch.fault_heater" in affected
    assert "switch.fault_room_dehum" in affected

    issue_reg = ir.async_get(hass)
    uis_issue = issue_reg.async_get_issue(
        DOMAIN,
        f"{ISSUE_UIS_CONFLICT_PREFIX}{entry_a.entry_id}_number.fault_circ_on_power_level",
    )
    assert uis_issue is not None
    assert uis_issue.data is not None
    assert uis_issue.data["mode_entity_id"] == "select.fault_circ_mode"
    for act_eid in (
        "fan.fault_exh",
        "switch.fault_circ2",
        "switch.fault_heater",
        "switch.fault_room_dehum",
    ):
        pf_issue = issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_a.entry_id}_{act_eid}",
        )
        assert pf_issue is not None
        assert pf_issue.translation_key == "actuator_no_power"

    # Restoring wattage and UIS mode clears prior faults while an unpowered cooler trips a new one.
    hass.states.async_set("select.fault_circ_mode", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    hass.states.async_set("sensor.fault_exh_power", "22.0", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.fault_circ2_power", "1.2", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.fault_heater_power", "200.0", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.fault_room_dehum_power", "180.0", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.fault_t", "32.0")
    hass.states.async_set("switch.fault_cooler", "on", {"friendly_name": "Zeltkühlung"})
    freezer.tick(timedelta(seconds=120))
    await coord_a.async_refresh()
    await hass.async_block_till_done()

    assert (
        issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_a.entry_id}_fan.fault_exh",
        )
        is None
    )
    assert (
        issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_UIS_CONFLICT_PREFIX}{entry_a.entry_id}_number.fault_circ_on_power_level",
        )
        is None
    )
    fault_cool = require_state(hass, "binary_sensor.fault_tent_a_device_or_sensor_fault")
    assert "controller_mode_conflict" not in fault_cool.attributes["fault_reasons"]
    assert "cooler_no_power" in fault_cool.attributes["fault_reasons"]
    assert (
        issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_a.entry_id}_switch.fault_cooler",
        )
        is not None
    )


async def test_lung_room_quiet_hours_sync_across_siblings_and_dashboard(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify live Lung-Room quiet hours switch/slider sync across sharing siblings and dashboard."""
    from custom_components.kraut_control.const import (
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    )
    from custom_components.kraut_control.frontend import build_dashboard_config

    _entry_a, _entry_b, _coord_a, coord_b = await _setup_uis_and_quiet_room_tents(hass, freezer)

    sw_eid = "switch.bedroom_quiet_quiet_hours_schedule"
    num_eid = "number.bedroom_quiet_maximum_room_ventilation_quiet_hours"
    assert require_state(hass, sw_eid).state == "off"
    assert float(require_state(hass, num_eid).state) == 25.0

    await hass.services.async_call(
        "switch",
        "turn_on",
        {"entity_id": sw_eid},
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {"entity_id": num_eid, "value": 20.0},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert require_state(hass, sw_eid).state == "on"
    assert float(require_state(hass, num_eid).state) == 20.0
    # Sibling Tent B subentry stays in sync automatically.
    sub_b = coord_b.lung_room_subentry
    assert sub_b is not None
    assert sub_b.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True
    assert sub_b.data[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT] == 20.0

    # Status attribute reflects active quiet hours (23:00 local is inside 22:00-07:00)
    lr_status = require_state(hass, "sensor.bedroom_quiet_status")
    assert lr_status.attributes["quiet_hours_active"] is True

    # Lung-Room tab stays clean (Room Tuning config tiles live inline in Settings Hub instead)
    from custom_components.kraut_control.frontend import build_settings_catalog_response

    dash = build_dashboard_config(hass)
    lr_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")
    lr_cards = [c for sec in lr_view["sections"] for c in sec["cards"]]
    assert not any(str(c.get("entity", "")).startswith((sw_eid, num_eid)) for c in lr_cards)
    hub_payload = build_settings_catalog_response(hass, language="en")
    hub_str = str(hub_payload)
    assert sw_eid in hub_str and num_eid in hub_str

    await hass.services.async_call(
        "switch",
        "turn_off",
        {"entity_id": sw_eid},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert require_state(hass, sw_eid).state == "off"
    assert coord_b.lung_room_subentry is not None
    assert coord_b.lung_room_subentry.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is False


async def test_dual_role_exclusion_and_shared_room_standby_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify dual-role exclusion/faults, standby exclusion guard, partial reload, and _parse_time."""
    from datetime import time as dt_time

    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import issue_registry as ir

    from custom_components.kraut_control.coordinator.config import parse_time_value as _parse_time
    from custom_components.kraut_control.engine import OperatingMode
    from custom_components.kraut_control.repairs import ISSUE_ACTUATOR_POWER_FAULT_PREFIX

    assert _parse_time("not-a-time", default_str="22:30:00") == dt_time(22, 30)
    assert _parse_time("not-a-time", default_str="also-bad") == dt_time(6, 0)

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-15T12:00:00+00:00")

    ext = MockConfigEntry(domain="test_hw", title="Dual HW")
    ext.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev_dual = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("test_hw", "dual_unit")},
        name="Dual Split",
    )
    ent_reg.async_get_or_create(
        "climate",
        "test_hw",
        "dual_clim",
        suggested_object_id="dual_split",
        device_id=dev_dual.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "test_hw",
        "dual_pw",
        suggested_object_id="dual_split_power",
        device_id=dev_dual.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    hass.states.async_set("sensor.r1_t", "32.0")
    hass.states.async_set("sensor.r1_h", "55.0")
    hass.states.async_set("sensor.r1_room_t", "22.0")
    hass.states.async_set("sensor.r1_room_h", "70.0")
    hass.states.async_set(
        "climate.dual_split",
        "cool",
        {"hvac_modes": ["off", "heat", "cool"], "friendly_name": "Dual Mini Split"},
    )
    hass.states.async_set("sensor.dual_split_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set(
        "select.r1_kwl",
        "medium",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )

    select_calls: list[dict[str, object]] = []

    async def _rec_select(call: ServiceCall) -> None:
        select_calls.append(dict(call.data))

    hass.services.async_register("select", "select_option", _rec_select)
    hass.services.async_register("climate", "set_hvac_mode", _noop_service)
    hass.services.async_register("climate", "set_temperature", _noop_service)

    lung_sub = {
        "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
        "title": "R1 Room",
        "unique_id": "lung_room:r1_room",
        "data": {
            CONF_ROOM_TEMP_SENSORS: ["sensor.r1_room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.r1_room_h"],
            CONF_ROOM_VENTILATION_ENTITY: "select.r1_kwl",
            CONF_STANDBY_RELEASE_POLICY: "restore_baseline",
        },
    }
    entry_a = make_growbox_entry(
        name="R1 Tent A",
        temp_sensors=("sensor.r1_t",),
        humidity_sensors=("sensor.r1_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=5,
        lights_on_time="06:00:00",
        heater="climate.dual_split",
        cooler="climate.dual_split",
        carbon_filter_installed=False,
        operating_mode="autopilot",
        options={},
        subentries_data=[lung_sub],
    )
    entry_b = make_growbox_entry(
        name="R1 Tent B",
        temp_sensors=("sensor.r1_t",),
        humidity_sensors=("sensor.r1_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=5,
        lights_on_time="06:00:00",
        carbon_filter_installed=False,
        operating_mode="standby",
        options={},
        subentries_data=[lung_sub],
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    expire_startup_grace(coord_a, coord_b)

    # Dual-role cooler power fault strips the internal "cooler:" prefix in faults and Repairs.
    freezer.tick(timedelta(seconds=120))
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    fault_st = require_state(hass, "binary_sensor.r1_tent_a_device_or_sensor_fault")
    assert "climate.dual_split" in fault_st.attributes["affected_entities"]
    assert "cooler:climate.dual_split" not in fault_st.attributes["affected_entities"]
    issue_reg = ir.async_get(hass)
    assert (
        issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_a.entry_id}_climate.dual_split",
        )
        is not None
    )

    # Excluding a dual-role entity excludes both heater and cooler adapters and deduplicates attrs.
    await coord_a.async_set_actuator_exclusion("climate.dual_split", excluded=True)
    assert coord_a.override_tracker.is_excluded("climate.dual_split") is True
    assert coord_a.override_tracker.is_excluded("cooler:climate.dual_split") is True
    st_a = require_state(hass, "sensor.r1_tent_a_controller_status")
    assert st_a.attributes["excluded_actuators"] == ["climate.dual_split"]
    assert st_a.attributes["excluded_actuator_names"] == ["Dual Mini Split"]
    await coord_a.async_set_actuator_exclusion("climate.dual_split", excluded=False)
    assert coord_a.override_tracker.is_excluded("cooler:climate.dual_split") is False

    # Excluded Lung-Room vent skips P1 transient snapshot capture and blocks standby writes.
    await coord_a.async_set_actuator_exclusion("select.r1_kwl", excluded=True)
    select_calls.clear()
    hass.states.async_set("sensor.r1_room_h", "78.0")
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    room_rt = get_shared_room(coord_a)
    assert room_rt.ventilation_adapter is not None
    assert room_rt.ventilation_adapter.has_transient_snapshot is False

    # Switching Tent A to Standby while select.r1_kwl is excluded must not write standby.
    coord_a.stored_state.operating_mode = OperatingMode.STANDBY
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    assert not select_calls

    # Clearing an exclusion while Tent B is unloaded must not resurrect it when Tent B reloads.
    assert await hass.config_entries.async_unload(entry_b.entry_id)
    await coord_a.async_set_actuator_exclusion("select.r1_kwl", excluded=False)
    assert not coord_a.active_room_exclusions()
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()
    assert not coord_a.active_room_exclusions()
    assert "select.r1_kwl" not in entry_b.runtime_data.coordinator.stored_state.excluded_actuators


async def test_cold_boot_dimmable_cleanup_and_lung_room_assist_end_to_end(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify cold-boot dimmable entity cleanup, heat-only TRV typing, and Lung-Room assist status."""
    from custom_components.kraut_control.advisors.capabilities import grow_light_dimmable_status
    from custom_components.kraut_control.entity_cleanup import (
        cleanup_orphaned_dimmable_light_entities,
    )
    from custom_components.kraut_control.frontend import build_actuator_overview_response
    from custom_components.kraut_control.identifiers import entity_unique_id

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-12-15T12:00:00+00:00")

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("climate", ("set_hvac_mode", "set_temperature")),
        ("switch", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop_service)

    ent_reg = er.async_get(hass)
    plug_entry = MockConfigEntry(domain="shelly", title="Smart Plug")
    plug_entry.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "light",
        "shelly",
        "plug_growlight_uid",
        suggested_object_id="cold_boot_plug_growlight",
        config_entry=plug_entry,
        capabilities={"supported_color_modes": ["onoff"]},
    )
    ent_reg.async_get_or_create(
        "light",
        "shelly",
        "dim_growlight_uid",
        suggested_object_id="cold_boot_dim_growlight",
        config_entry=plug_entry,
        capabilities={"supported_color_modes": ["brightness"]},
    )
    # Cold boot: live states for both lights are NOT yet populated (None)
    assert grow_light_dimmable_status(hass, "light.cold_boot_plug_growlight") is False
    assert grow_light_dimmable_status(hass, "light.cold_boot_dim_growlight") is True
    assert grow_light_dimmable_status(hass, "light.cold_boot_unknown_cold") is None

    entry_id = "01KRAUTCOLDBOOT000000001"
    hass.states.async_set("sensor.cold_boot_tent_t", "18.5")
    hass.states.async_set("sensor.cold_boot_tent_h", "52.0")
    hass.states.async_set(
        "fan.cold_boot_exhaust", "on", {"percentage": 20, "supported_features": 1}
    )
    hass.states.async_set("sensor.cold_boot_room_t", "19.5")
    hass.states.async_set("sensor.cold_boot_room_h", "50.0")
    hass.states.async_set(
        "climate.cold_boot_room_trv",
        "heat",
        {"hvac_modes": ["off", "heat"], "temperature": 23.0, "supported_features": 1},
    )

    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id="cold_boot_tent",
        name="Cold Boot Tent",
        temp_sensors=("sensor.cold_boot_tent_t",),
        humidity_sensors=("sensor.cold_boot_tent_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=5,
        grow_light="light.cold_boot_plug_growlight",
        lights_on_time="06:00:00",
        exhaust_fan="fan.cold_boot_exhaust",
        carbon_filter_installed=True,
        circulation_fans=(),
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_id": "01KRAUTCOLDBOOTLR0000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Andis Room",
                "unique_id": "andis_room_cold_boot",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Andis Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.cold_boot_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.cold_boot_room_h"],
                        CONF_ROOM_CLIMATE: "climate.cold_boot_room_trv",
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    # Pre-seed orphaned dimmable entities as left behind by a prior cold boot.
    for dom_name, key in (
        ("switch", "inspection_dim_enabled"),
        ("number", "max_light_intensity"),
        ("number", "sunrise_ramp_duration"),
        ("select", "light_intensity_mode"),
    ):
        ent_reg.async_get_or_create(
            dom_name,
            DOMAIN,
            entity_unique_id(entry_id, key),
            config_entry=entry,
        )

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # All 4 orphaned dimmable entities were cleaned up and not re-created on cold boot.
    for dom_name, key in (
        ("switch", "inspection_dim_enabled"),
        ("number", "max_light_intensity"),
        ("number", "sunrise_ramp_duration"),
        ("select", "light_intensity_mode"),
    ):
        assert (
            ent_reg.async_get_entity_id(dom_name, DOMAIN, entity_unique_id(entry_id, key)) is None
        )

    # Cold tent assisted by heat-only Lung-Room TRV reports HEATING (not OUT_OF_RANGE).
    coord = entry.runtime_data.coordinator
    status_st = require_state(hass, "sensor.cold_boot_tent_controller_status")
    assert status_st.state == "heating"
    assert status_st.attributes["reason_key"] == "lung_room_heating_assist"
    assert coord.stored_state.counters.unmet_demand.unmet_heating_hours == 0.0

    # Heat-only room TRV shows heater role & mdi:radiator (not cooler/snowflake).
    ov = build_actuator_overview_response(hass, growbox="Cold Boot Tent", language="de")
    trv_row = next(d for d in ov["devices"] if d["actuator_id"] == "climate.cold_boot_room_trv")
    assert trv_row["role"] == "heater"
    assert trv_row["icon"] == "mdi:radiator"
    assert trv_row["actual_is_on"] is True

    # Unknown cold-boot light returns 0 removed (does not destructively delete)
    entry_unknown = make_growbox_entry(
        grow_light="light.cold_boot_unknown_cold",
    )
    assert cleanup_orphaned_dimmable_light_entities(hass, entry_unknown) == 0

    assert await hass.config_entries.async_unload(entry.entry_id)


async def _setup_hardening_tents(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> tuple[
    MockConfigEntry,
    MockConfigEntry,
    LungRoomDomainCoordinator,
    list[str],
    dict[str, bool],
]:
    """Set up dual-tent shared-room + UIS light + irrigation fixture for coordinator hardening tests."""
    from homeassistant.exceptions import HomeAssistantError
    from homeassistant.helpers import device_registry as dr

    from custom_components.kraut_control.const import (
        CONF_BASE_PHASE,
        CONF_DAILY_MAX_SECONDS,
        CONF_DAY_TEMP_HIGH_C,
        CONF_DAY_TEMP_LOW_C,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_PULSE_SECONDS,
        CONF_RECIPE_NAME,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        SUBENTRY_TYPE_PHASE_RECIPE,
    )

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T22:05:00+00:00")  # Dark period when lights_on=06:00 (12/12)

    room_call_order: list[str] = []
    fail_standby = {"flag": False}

    async def _srv_switch(call: ServiceCall) -> None:
        room_call_order.append(f"{call.domain}.{call.service}:{call.data.get('entity_id')}")

    async def _srv_climate(call: ServiceCall) -> None:
        room_call_order.append(f"{call.domain}.{call.service}:{call.data.get('entity_id')}")

    async def _srv_select(call: ServiceCall) -> None:
        if fail_standby["flag"]:
            raise HomeAssistantError("kwl offline")
        room_call_order.append(f"{call.domain}.{call.service}:{call.data.get('entity_id')}")

    def _register_stubs() -> None:
        hass.services.async_register("switch", "turn_on", _srv_switch)
        hass.services.async_register("switch", "turn_off", _srv_switch)
        hass.services.async_register("climate", "set_hvac_mode", _srv_climate)
        hass.services.async_register("climate", "set_temperature", _srv_climate)
        hass.services.async_register("select", "select_option", _srv_select)
        hass.services.async_register("number", "set_value", _noop_service)
        hass.services.async_register("fan", "turn_on", _noop_service)
        hass.services.async_register("fan", "turn_off", _noop_service)
        hass.services.async_register("fan", "set_percentage", _noop_service)

    _register_stubs()

    # Set up UIS grow light behind a power switch
    ext_entry = MockConfigEntry(domain="ac_infinity", title="UIS R4")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev_uis = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "uis_r4_light")},
        name="UIS R4 Light",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "uis_r4_spd",
        suggested_object_id="r4_light_on_power",
        device_id=dev_uis.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "uis_r4_mod",
        suggested_object_id="r4_light_active_mode",
        device_id=dev_uis.id,
    )
    hass.states.async_set("switch.r4_light_relay", "off")
    hass.states.async_set("number.r4_light_on_power", "0", {"min": 0, "max": 10})
    hass.states.async_set(
        "select.r4_light_active_mode",
        "Schedule",
        {"options": ["Off", "On", "Schedule"]},
    )

    hass.states.async_set("sensor.r4_t", "24.0")
    hass.states.async_set("sensor.r4_h", "55.0")
    hass.states.async_set("fan.r4_exh", "off", {"supported_features": 1})
    hass.states.async_set("switch.r4_pump", "off")
    hass.states.async_set("sensor.r4_rt", "22.0")
    hass.states.async_set("sensor.r4_rh", "50.0")
    hass.states.async_set(
        "select.r4_hrv", "medium", {"options": ["inactive", "low", "medium", "high"]}
    )
    hass.states.async_set("switch.r4_dehum", "off")
    # Climate starts UNAVAILABLE for Tent A cold-boot test
    hass.states.async_set("climate.r4_trv", "unavailable")

    shared_room_data = MappingProxyType(
        {
            CONF_ROOM_NAME: "R4 Shared Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.r4_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.r4_rh"],
            CONF_ROOM_CLIMATE: "climate.r4_trv",
            CONF_ROOM_DEHUMIDIFIER: "switch.r4_dehum",
            CONF_ROOM_VENTILATION_ENTITY: "select.r4_hrv",
            CONF_MAX_ROOM_RH_PCT: 62.0,
            CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            CONF_STANDBY_BASELINE_PRESET: "low",
        }
    )

    entry_a = make_growbox_entry(
        name="R4 Tent A",
        unique_id="r4_tent_a",
        temp_sensors=("sensor.r4_t",),
        humidity_sensors=("sensor.r4_h",),
        grow_light="number.r4_light_on_power",
        grow_light_power_switch="switch.r4_light_relay",
        exhaust_fan="fan.r4_exh",
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=10,
        lights_on_time="06:00:00",
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "R4 Zone 1",
                "unique_id": "r4_zone_1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "R4 Zone 1",
                        CONF_IRRIGATION_ACTUATOR: "switch.r4_pump",
                        CONF_SUBSTRATE_TYPE: "standard_soil",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                        CONF_INTERVAL_HOURS: 24.0,
                        CONF_PULSE_SECONDS: 20.0,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 60.0,
                        CONF_DAILY_MAX_SECONDS: 180.0,
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "R4 Shared Room",
                "unique_id": "r4_shared_room_a",
                "data": shared_room_data,
            },
            {
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Inverted Recipe",
                "unique_id": "r4_bad_recipe",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Inverted Recipe",
                        CONF_BASE_PHASE: "not_a_real_phase",
                        CONF_DAY_TEMP_LOW_C: 28.0,
                        CONF_DAY_TEMP_HIGH_C: 22.0,
                    }
                ),
            },
        ],
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id) is True
    await hass.async_block_till_done()

    coord_a = entry_a.runtime_data.coordinator
    expire_startup_grace(coord_a)
    domain_arbiter = LungRoomDomainCoordinator.async_get(hass)

    # Now climate.r4_trv boots as heat-only BEFORE Tent B registers with identical config.
    hass.states.async_set(
        "climate.r4_trv",
        "off",
        {"hvac_modes": ["off", "heat"], "supported_features": 1, "temperature": 20.0},
    )
    entry_b = make_growbox_entry(
        name="R4 Tent B",
        unique_id="r4_tent_b",
        temp_sensors=("sensor.r4_t",),
        humidity_sensors=("sensor.r4_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=5,
        lights_on_time="06:00:00",
        operating_mode="standby",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "R4 Shared Room",
                "unique_id": "r4_shared_room_b",
                "data": shared_room_data,
            }
        ],
    )
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id) is True
    await hass.async_block_till_done()
    # Re-register mock service handlers after platform setups load built-in HA domains
    _register_stubs()
    return entry_a, entry_b, domain_arbiter, room_call_order, fail_standby


async def test_cold_boot_climate_uis_conflict_dark_guard_and_irrigation_budget_lockout(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify cold-boot climate parity, UIS mode conflict, dark guard, and daily cap lockout."""
    from custom_components.kraut_control.coordinator.irrigation import (
        rollover_daily_budget_if_needed,
    )
    from custom_components.kraut_control.engine import (
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
    )

    entry_a, entry_b, domain_arbiter, _calls, _fail = await _setup_hardening_tents(hass, freezer)
    coord_a = entry_a.runtime_data.coordinator
    assert domain_arbiter.has_config_mismatch(coord_a.room_key) is False

    # SwitchedDimmerAdapter wrapping UIS light reports controller_mode_conflict.
    await coord_a.async_refresh()
    assert "controller_mode_conflict" in coord_a.data.device_fault_reasons
    assert "select.r4_light_active_mode" in coord_a.data.device_fault_entities

    # inspection_light_until is cleared immediately during guarded dark period.
    coord_a.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(minutes=8)
    await coord_a.async_refresh()
    assert coord_a.stored_state.inspection_light_until is None

    # Backward NTP midnight jump does not reset daily_runtime_seconds,
    # while Clear Lockout does reset daily_runtime_seconds specifically for LOCKED_DAILY_CAP.
    zone_sub = coord_a.irrigation_zone_subentries[0]
    coord_a.stored_state.daily_budget_date = "2026-06-16"
    coord_a.stored_state.irrigation_zones[zone_sub.subentry_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=182.0,
        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
    )
    assert rollover_daily_budget_if_needed(coord_a, "2026-06-15") is False
    assert (
        coord_a.stored_state.irrigation_zones[zone_sub.subentry_id].daily_runtime_seconds == 182.0
    )
    # Forward rollover resets daily_runtime_seconds to 0.0 but intentionally keeps LOCKED_DAILY_CAP
    assert rollover_daily_budget_if_needed(coord_a, "2026-06-17") is True
    assert coord_a.stored_state.irrigation_zones[zone_sub.subentry_id].daily_runtime_seconds == 0.0
    assert (
        coord_a.stored_state.irrigation_zones[zone_sub.subentry_id].locked_status
        is IrrigationZoneStatus.LOCKED_DAILY_CAP
    )
    # Same-day LOCKED_DAILY_CAP (182s > 180s): async_clear_zone_lockout resets daily_runtime_seconds
    # so the next tick does not immediately re-lock.
    coord_a.stored_state.irrigation_zones[zone_sub.subentry_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=182.0,
        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
        last_completed_watering_at=dt_util.utcnow(),
    )
    await coord_a.async_clear_zone_lockout(zone_sub.subentry_id)
    z_after_cap = coord_a.data.irrigation_zones[zone_sub.subentry_id]
    assert z_after_cap.result.state.locked_status is None
    assert z_after_cap.result.state.daily_runtime_seconds == 0.0

    # Non-cap lockout (LOCKED_LEAK) preserves daily_runtime_seconds when cleared
    coord_a.stored_state.irrigation_zones[zone_sub.subentry_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=60.0,
        locked_status=IrrigationZoneStatus.LOCKED_LEAK,
        last_completed_watering_at=dt_util.utcnow(),
    )
    await coord_a.async_clear_zone_lockout(zone_sub.subentry_id)
    assert coord_a.stored_state.irrigation_zones[zone_sub.subentry_id].daily_runtime_seconds == 60.0

    assert await hass.config_entries.async_unload(entry_b.entry_id) is True
    assert await hass.config_entries.async_unload(entry_a.entry_id) is True


async def test_p1_hold_clear_room_priority_standby_retry_and_room_override_refresh(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify P1 hold clear, P1-before-P3 room dispatch, standby retry, and room override refresh."""
    from unittest.mock import patch

    from homeassistant.core import Context

    from custom_components.kraut_control.engine import (
        IrrigationZonePersistentState,
        OperatingMode,
    )

    entry_a, entry_b, domain_arbiter, room_call_order, fail_standby = await _setup_hardening_tents(
        hass, freezer
    )
    coord_a = entry_a.runtime_data.coordinator
    zone_sub = coord_a.irrigation_zone_subentries[0]

    # P1 emergency clears manual hold and immediately syncs stored_state.manual_holds.
    future_hold = dt_util.utcnow() + timedelta(minutes=25)
    coord_a.override_tracker.restore_holds({"fan.r4_exh": future_hold})
    coord_a.stored_state.manual_holds["fan.r4_exh"] = future_hold
    hass.states.async_set("sensor.r4_t", "34.0")  # P1 high_temp_override on exhaust
    await coord_a.async_refresh()
    assert "fan.r4_exh" not in coord_a.override_tracker.active_holds()
    assert "fan.r4_exh" not in coord_a.stored_state.manual_holds

    # Lung-Room commands dispatch P1 mold breach BEFORE P3 climate (advance past 5-min
    # min-off cycle guard so the P3 heater is eligible to turn on alongside P1 dehumidification).
    freezer.tick(timedelta(minutes=6))
    hass.states.async_set("sensor.r4_t", "17.0")  # Cold tent -> P3 room heat demand
    hass.states.async_set("sensor.r4_rt", "16.0")  # Cold room -> P3 room heat demand
    hass.states.async_set("sensor.r4_rh", "75.0")  # P1 room_mold_breach dehumidify + KWL
    room_call_order.clear()
    await coord_a.async_refresh()
    dehum_idx = next(i for i, c in enumerate(room_call_order) if "switch.r4_dehum" in c)
    clim_idx = next(i for i, c in enumerate(room_call_order) if "climate.r4_trv" in c)
    assert dehum_idx < clim_idx

    # Transient KWL standby failure leaves was_standby=False so next tick retries.
    fail_standby["flag"] = True
    await coord_a.async_set_operating_mode(OperatingMode.STANDBY)
    room_rt = get_shared_room(domain_arbiter, coord_a.room_key)
    assert room_rt.was_standby is False
    fail_standby["flag"] = False
    room_call_order.clear()
    await coord_a.async_refresh()
    assert room_rt.was_standby is True
    assert any("select.r4_hrv" in c for c in room_call_order)

    # Irrigation dispatch clears _pending_hold_release_log
    await coord_a.async_set_operating_mode(OperatingMode.AUTOPILOT)
    coord_a.activity.pending_hold_release_log.add("switch.r4_pump")
    await coord_a.async_water_zone_now(zone_sub.subentry_id)
    assert "switch.r4_pump" not in coord_a.activity.pending_hold_release_log

    # Manual override on Lung-Room actuator triggers immediate member refresh callback
    expire_startup_grace(room_rt.override_tracker)
    refresh_hits = 0
    orig_req_refresh = coord_a.async_request_refresh

    async def _count_refresh() -> None:
        nonlocal refresh_hits
        refresh_hits += 1
        await orig_req_refresh()

    with patch.object(coord_a, "async_request_refresh", side_effect=_count_refresh):
        hass.states.async_set(
            "switch.r4_dehum",
            "on",
            context=Context(user_id="grower"),
        )
        await hass.async_block_till_done()
    assert refresh_hits >= 1

    # Interval wakeup > 30s does NOT arm a useless 24h pulse timer
    coord_a.stored_state.irrigation_zones[zone_sub.subentry_id] = IrrigationZonePersistentState(
        last_completed_watering_at=dt_util.utcnow()
    )
    await coord_a.async_refresh()
    assert coord_a._unsub_pulse_timer is None

    assert await hass.config_entries.async_unload(entry_b.entry_id) is True
    assert await hass.config_entries.async_unload(entry_a.entry_id) is True


async def test_tick_lock_serializes_concurrent_watering_and_non_finite_recipe_hardening(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify _tick_lock concurrency guard, non-finite durations, inverted recipes, and clamping."""
    import asyncio
    from unittest.mock import patch

    from custom_components.kraut_control.const import (
        CONF_MAX_ROOM_TEMP_C,
        CONF_MIN_ROOM_TEMP_C,
    )
    from custom_components.kraut_control.coordinator.config import (
        compute_clamped_lung_room_update,
        profile_from_recipe_subentry,
    )
    from custom_components.kraut_control.coordinator.tick import async_execute_tick as orig_exec
    from custom_components.kraut_control.engine import GrowthPhase, IrrigationZoneStatus

    entry_a, entry_b, domain_arbiter, _calls, _fail = await _setup_hardening_tents(hass, freezer)
    coord_a = entry_a.runtime_data.coordinator
    zone_sub = coord_a.irrigation_zone_subentries[0]
    room_rt = get_shared_room(domain_arbiter, coord_a.room_key)

    # Concurrent async_water_zone_now during an in-flight tick waits for _tick_lock
    assert hasattr(room_rt, "lock") and isinstance(room_rt.lock, asyncio.Lock)
    gate = asyncio.Event()
    in_tick = asyncio.Event()

    async def _slow_tick(coord: KrautControlCoordinator) -> GrowboxCoordinatorData:
        in_tick.set()
        await gate.wait()
        return await orig_exec(coord)

    with patch(
        "custom_components.kraut_control.coordinator.async_execute_tick",
        side_effect=_slow_tick,
    ):
        tick_task = asyncio.create_task(coord_a.async_refresh())
        await in_tick.wait()
        water_task = asyncio.create_task(coord_a.async_water_zone_now(zone_sub.subentry_id))
        await asyncio.sleep(0)
        # While tick holds _tick_lock, water_task must not have mutated stored_state yet.
        assert (
            coord_a.stored_state.irrigation_zones[zone_sub.subentry_id].manual_pulse_requested
            is False
        )
        gate.set()
        await tick_task
        await water_task
    assert coord_a.data.irrigation_zones[zone_sub.subentry_id].result.status is (
        IrrigationZoneStatus.MANUAL_PULSE
    )

    # Non-finite durations, inverted recipe bands, boundary temp clamping, bad recipe phase
    now_utc = dt_util.utcnow()
    await coord_a.async_start_maintenance_pause(minutes=float("inf"))
    assert coord_a.stored_state.maintenance_pause_until is not None
    assert coord_a.stored_state.maintenance_pause_until > now_utc
    await coord_a.async_set_actuator_exclusion(
        "fan.r4_exh", excluded=True, duration_minutes=float("nan")
    )
    excl_until = coord_a.stored_state.excluded_actuators.get("fan.r4_exh")
    assert excl_until is not None
    assert excl_until > now_utc

    recipe_sub = next(iter(coord_a.custom_recipe_subentries.values()))
    prof = profile_from_recipe_subentry(recipe_sub)
    assert prof.day_temp_c.low <= prof.day_temp_c.high
    await coord_a.async_select_phase_option(f"recipe:{recipe_sub.subentry_id}")
    assert coord_a.stored_state.active_phase is GrowthPhase.EARLY_FLOWER

    clamped_hi, _ = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 26.0},
        CONF_MIN_ROOM_TEMP_C,
        35.0,
    )
    assert clamped_hi[CONF_MIN_ROOM_TEMP_C] < clamped_hi[CONF_MAX_ROOM_TEMP_C]
    clamped_lo, _ = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 26.0},
        CONF_MAX_ROOM_TEMP_C,
        10.0,
    )
    assert clamped_lo[CONF_MIN_ROOM_TEMP_C] < clamped_lo[CONF_MAX_ROOM_TEMP_C]

    assert await hass.config_entries.async_unload(entry_b.entry_id) is True
    assert await hass.config_entries.async_unload(entry_a.entry_id) is True


async def test_unloading_conflicting_tent_reconciles_surviving_room_config(
    hass: HomeAssistant,
) -> None:
    """Unloading conflicting Tent 1 reconciles room hardware to surviving Tent 2's config."""
    from homeassistant.config_entries import ConfigSubentry

    from custom_components.kraut_control.adapters import ManualOverrideTracker

    domain_arbiter = LungRoomDomainCoordinator.async_get(hass)
    sub_conflict_1 = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Reconcile Room",
                CONF_ROOM_DEHUMIDIFIER: "switch.reconcile_dehum_a",
            }
        ),
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Reconcile Room",
        unique_id="reconcile_1",
    )
    sub_conflict_2 = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Reconcile Room",
                CONF_ROOM_DEHUMIDIFIER: "switch.reconcile_dehum_b",
            }
        ),
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Reconcile Room",
        unique_id="reconcile_2",
    )
    rec_tracker = ManualOverrideTracker(hass)
    rec_key = domain_arbiter.register_growbox_room("rec_e1", sub_conflict_1, rec_tracker)
    domain_arbiter.register_growbox_room("rec_e2", sub_conflict_2, rec_tracker)
    assert domain_arbiter.has_config_mismatch(rec_key) is True
    assert "switch.reconcile_dehum_a" in domain_arbiter.room_adapters(rec_key)
    await domain_arbiter.async_unregister_growbox(rec_key, "rec_e1", now_utc=dt_util.utcnow())
    assert domain_arbiter.has_config_mismatch(rec_key) is False
    assert "switch.reconcile_dehum_b" in domain_arbiter.room_adapters(rec_key)
    assert "switch.reconcile_dehum_a" not in domain_arbiter.room_adapters(rec_key)
    await domain_arbiter.async_unregister_growbox(rec_key, "rec_e2", now_utc=dt_util.utcnow())


async def test_multi_tent_shared_lung_room_override_survives_reload(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """E2E: Multi-tent shared Lung Room + active manual overrides survive entry reload."""
    from homeassistant.core import Context

    from custom_components.kraut_control.frontend import build_dashboard_config

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    track_service_calls(hass)
    hass.states.async_set("sensor.rl_ta", "24.5")
    hass.states.async_set("sensor.rl_ha", "48.0")
    hass.states.async_set("sensor.rl_tb", "24.0")
    hass.states.async_set("sensor.rl_hb", "52.0")
    hass.states.async_set("sensor.rl_rt", "21.0")
    hass.states.async_set("sensor.rl_rh", "54.0")
    hass.states.async_set("fan.rl_exh_a", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("fan.rl_exh_b", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set("switch.rl_room_dehum", "off")

    room_data = MappingProxyType(
        {
            CONF_ROOM_NAME: "Shared Reload Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rl_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rl_rh"],
            CONF_ROOM_DEHUMIDIFIER: "switch.rl_room_dehum",
            CONF_MAX_ROOM_RH_PCT: 60.0,
        }
    )

    entry_a = make_growbox_entry(
        name="Tent Reload A",
        temp_sensors=("sensor.rl_ta",),
        humidity_sensors=("sensor.rl_ha",),
        initial_phase="late_flower",
        exhaust_fan="fan.rl_exh_a",
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_id": "rl_room_sub_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Reload Room",
                "unique_id": "shared_reload_room_a",
                "data": room_data,
            }
        ],
    )
    entry_b = make_growbox_entry(
        name="Tent Reload B",
        temp_sensors=("sensor.rl_tb",),
        humidity_sensors=("sensor.rl_hb",),
        initial_phase="early_veg",
        exhaust_fan="fan.rl_exh_b",
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_id": "rl_room_sub_b",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Reload Room",
                "unique_id": "shared_reload_room_b",
                "data": room_data,
            }
        ],
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    assert coord_a.room_key == coord_b.room_key
    room_key = coord_a.room_key
    assert room_key is not None
    domain_arbiter = coord_a.domain_arbiter
    room_rt = get_shared_room(domain_arbiter, room_key)
    assert room_rt.registered_entries == {entry_a.entry_id, entry_b.entry_id}
    assert set(room_rt.member_refresh_callbacks) == {entry_a.entry_id, entry_b.entry_id}

    # Advance past 90s startup grace & echo windows, then apply real user manual overrides
    freezer.tick(timedelta(minutes=2))
    expire_startup_grace(coord_a, room_rt, include_override_settle=True, clear_pending_echoes=True)
    hass.states.async_set(
        "fan.rl_exh_a",
        "off",
        {"percentage": 0, "supported_features": 1},
        context=Context(user_id="grower-a"),
    )
    hass.states.async_set(
        "switch.rl_room_dehum",
        "on",
        context=Context(user_id="grower-room"),
    )
    await hass.async_block_till_done()
    assert coord_a.override_tracker.is_on_hold("fan.rl_exh_a") is True
    assert room_rt.override_tracker.is_on_hold("switch.rl_room_dehum") is True

    # Reload only Tent A while Tent B stays running on the same shared Lung Room
    assert await hass.config_entries.async_reload(entry_a.entry_id) is True
    await hass.async_block_till_done()

    coord_a_reloaded = entry_a.runtime_data.coordinator
    assert coord_a_reloaded is not coord_a
    assert coord_a_reloaded.override_tracker.is_on_hold("fan.rl_exh_a") is True
    room_rt_after = get_shared_room(domain_arbiter, room_key)
    assert room_rt_after.registered_entries == {entry_a.entry_id, entry_b.entry_id}
    assert set(room_rt_after.member_refresh_callbacks) == {entry_a.entry_id, entry_b.entry_id}
    assert room_rt_after.override_tracker.is_on_hold("switch.rl_room_dehum") is True
    await coord_b.async_refresh()
    assert coord_b.data is not None
    assert coord_b.data.room_arbitration is not None
    assert "switch.rl_room_dehum" in coord_b.data.room_manual_holds
    dash = build_dashboard_config(hass)
    view_titles = {v.get("title") for v in dash["views"]}
    assert "Tent Reload A" in view_titles
    assert "Tent Reload B" in view_titles

    assert await hass.config_entries.async_unload(entry_a.entry_id) is True
    assert has_shared_room(domain_arbiter, room_key)
    assert get_shared_room(domain_arbiter, room_key).registered_entries == {entry_b.entry_id}
    assert await hass.config_entries.async_unload(entry_b.entry_id) is True
    assert not has_shared_room(domain_arbiter, room_key)


async def _setup_safety_guard_tent(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> tuple[MockConfigEntry, KrautControlCoordinator, str]:
    """Create Safety Guard Tent with irrigation bed, curing jar, and leak/aux sensors."""
    from homeassistant.config_entries import ConfigSubentry

    from custom_components.kraut_control.const import (
        CONF_CO2_SENSOR,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_CONTAINER_TEMP_SENSOR,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_LEAK_SENSOR,
        CONF_PPFD_SENSOR,
        CONF_SOIL_MOISTURE_SENSOR,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_MOISTURE_AUTOPILOT,
        SUBENTRY_TYPE_CURING_CONTAINER,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    track_service_calls(hass)
    hass.states.async_set("sensor.sf_t", "24.0")
    hass.states.async_set("sensor.sf_h", "55.0")
    hass.states.async_set("sensor.sf_vwc", "20.0")
    hass.states.async_set("sensor.sf_co2", "800")
    hass.states.async_set("sensor.sf_ppfd", "600")
    hass.states.async_set("sensor.sf_jar_rh", "62.0")
    hass.states.async_set("sensor.sf_jar_t", "20.0")
    hass.states.async_set("binary_sensor.sf_leak", "off")
    hass.states.async_set("switch.sf_light", "on")
    hass.states.async_set("switch.sf_pump", "off")
    hass.states.async_set("switch.sf_pump_mains", "on")

    irr_sub = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_ZONE_NAME: "Bed 1",
                CONF_IRRIGATION_ACTUATOR: "switch.sf_pump",
                CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                CONF_SOIL_MOISTURE_SENSOR: "sensor.sf_vwc",
            }
        ),
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Bed 1",
        unique_id="sf_irr_1",
    )
    jar_sub = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_CONTAINER_NAME: "Jar 1",
                CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.sf_jar_rh",
                CONF_CONTAINER_TEMP_SENSOR: "sensor.sf_jar_t",
            }
        ),
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar 1",
        unique_id="sf_jar_1",
    )
    entry = make_growbox_entry(
        name="Safety Guard Tent",
        temp_sensors=("sensor.sf_t",),
        humidity_sensors=("sensor.sf_h",),
        grow_light="switch.sf_light",
        initial_phase="early_flower",
        operating_mode="autopilot",
        options={
            CONF_LEAK_SENSOR: "binary_sensor.sf_leak",
            CONF_CO2_SENSOR: "sensor.sf_co2",
            CONF_PPFD_SENSOR: "sensor.sf_ppfd",
        },
        subentries_data=[
            {
                "data": dict(irr_sub.data),
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "sf_irr_1",
            },
            {
                "data": dict(jar_sub.data),
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "sf_jar_1",
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    coord = entry.runtime_data.coordinator
    expire_startup_grace(entry.runtime_data)
    irr_sid = coord.irrigation_zone_subentries[0].subentry_id
    return entry, coord, irr_sid


async def test_live_leak_guard_toctou_locks_and_fail_closed_watering(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify live leak camera guard, TOCTOU lock validation, and fail-closed manual watering."""
    import asyncio

    from homeassistant.exceptions import ServiceValidationError

    from custom_components.kraut_control.adapters import (
        SwitchActuatorAdapter,
        SwitchedPowerAdapter,
    )
    from custom_components.kraut_control.engine import ActuatorRole, OperatingMode

    entry, coord, irr_sid = await _setup_safety_guard_tent(hass, freezer)

    # 1) Live leak immediately blocks camera_capture_block_key before the next tick refreshes status.
    assert coord.camera_capture_block_key() is None
    hass.states.async_set("binary_sensor.sf_leak", "on")
    assert coord.camera_capture_block_key() == "dark_period_flowering_snapshot_blocked"
    hass.states.async_set("binary_sensor.sf_leak", "off")
    assert coord.camera_capture_block_key() is None

    # 2) TOCTOU protection: conditions flipping while waiting on _tick_lock reject both actions.
    async with coord.tick_lock:
        pause_task = asyncio.create_task(coord.async_start_maintenance_pause(minutes=10.0))
        inspect_task = asyncio.create_task(coord.async_trigger_inspection_light(minutes=5.0))
        await asyncio.sleep(0)
        hass.states.async_set("binary_sensor.sf_leak", "on")
    with pytest.raises(ServiceValidationError) as pause_err:
        await pause_task
    assert pause_err.value.translation_key == "emergency_lockout_action_blocked"
    with pytest.raises(ServiceValidationError) as insp_err:
        await inspect_task
    assert insp_err.value.translation_key == "emergency_lockout_action_blocked"
    assert coord.stored_state.maintenance_pause_until is None
    assert coord.stored_state.inspection_light_until is None

    # Also check mode switch to Advisor inside _tick_lock rejects maintenance pause & inspection.
    hass.states.async_set("binary_sensor.sf_leak", "off")
    async with coord.tick_lock:
        pause_task2 = asyncio.create_task(coord.async_start_maintenance_pause(minutes=10.0))
        inspect_task2 = asyncio.create_task(coord.async_trigger_inspection_light(minutes=5.0))
        await asyncio.sleep(0)
        coord.stored_state.operating_mode = OperatingMode.ADVISOR
    with pytest.raises(ServiceValidationError) as pause_err2:
        await pause_task2
    assert pause_err2.value.translation_key == "maintenance_pause_requires_autopilot"
    with pytest.raises(ServiceValidationError) as insp_err2:
        await inspect_task2
    assert insp_err2.value.translation_key == "advisor_mode_inspection_blocked"
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT

    # 3) async_water_zone_now fails closed when leak sensor is unavailable OR secondary watched
    #    entity on a composite irrigation adapter is unavailable.
    await hass.async_block_till_done()
    await coord.async_clear_zone_lockout(irr_sid)
    hass.states.async_set("binary_sensor.sf_leak", "unavailable")
    with pytest.raises(ServiceValidationError) as leak_unavail_err:
        await coord.async_water_zone_now(irr_sid)
    assert leak_unavail_err.value.translation_key == "irrigation_zone_locked_blocked"
    assert leak_unavail_err.value.translation_placeholders is not None
    assert leak_unavail_err.value.translation_placeholders["reason"] == "leak_sensor_unavailable"

    hass.states.async_set("binary_sensor.sf_leak", "off")
    inner_pump = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.sf_pump",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="switch.sf_pump",
    )
    coord.adapters["switch.sf_pump"] = SwitchedPowerAdapter(
        hass,
        actuator_id="switch.sf_pump",
        role=ActuatorRole.IRRIGATION_VALVE,
        power_switch_entity_id="switch.sf_pump_mains",
        control_adapter=inner_pump,
    )
    hass.states.async_set("switch.sf_pump_mains", "unavailable")
    with pytest.raises(ServiceValidationError) as mains_err:
        await coord.async_water_zone_now(irr_sid)
    assert mains_err.value.translation_key == "irrigation_actuator_unavailable"
    assert mains_err.value.translation_placeholders is not None
    assert mains_err.value.translation_placeholders["entity_id"] == "switch.sf_pump_mains"
    hass.states.async_set("switch.sf_pump_mains", "on")

    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_priority_dispatch_sorting_and_stale_aux_sensor_faults(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify P0-before-P1 dispatch sorting and stale VWC/jar/PPFD/CO2 sensor faults."""
    from datetime import datetime

    from custom_components.kraut_control.adapters import AdapterWriteResult, HardwareAdapter
    from custom_components.kraut_control.const import DEFAULT_CURING_SENSOR_STALENESS_SECONDS
    from custom_components.kraut_control.coordinator.dispatch import async_dispatch_tick_commands
    from custom_components.kraut_control.coordinator.irrigation import IrrigationZoneRuntime
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        ActuatorRole,
        ControllerStatus,
        IrrigationMode,
        IrrigationZoneConfig,
        IrrigationZonePersistentState,
        IrrigationZoneResult,
        IrrigationZoneStatus,
        IrrigationZoneTelemetry,
        PersistentCounters,
        PriorityTier,
        RangeBand,
        TickResult,
    )

    entry, coord, irr_sid = await _setup_safety_guard_tent(hass, freezer)

    # 1) Dispatch ordering sorts high_irr and high_tent so P0 cutoffs always dispatch ahead of P1.
    dispatch_log: list[str] = []

    class _RecordingAdapter(HardwareAdapter):
        def __init__(self, eid: str, role: ActuatorRole) -> None:
            self._eid = eid
            super().__init__(hass, actuator_id=eid, role=role)

        @property
        def watched_entity_ids(self) -> tuple[str, ...]:
            return (self._eid,)

        def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
            return False, None, None

        def _is_already_converged(self, command: ActuatorCommand) -> bool:
            return False

        async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
            dispatch_log.append(
                f"{command.actuator_id}:{command.priority.name}:{'on' if command.turn_on else 'off'}"
            )
            return AdapterWriteResult(dispatched=True)

    coord.adapters["switch.irr_p1"] = _RecordingAdapter(
        "switch.irr_p1", ActuatorRole.IRRIGATION_VALVE
    )
    coord.adapters["switch.irr_p0"] = _RecordingAdapter(
        "switch.irr_p0", ActuatorRole.IRRIGATION_VALVE
    )
    coord.adapters["fan.tent_p1"] = _RecordingAdapter("fan.tent_p1", ActuatorRole.EXHAUST_FAN)
    coord.adapters["switch.tent_p0_on"] = _RecordingAdapter(
        "switch.tent_p0_on", ActuatorRole.EXHAUST_FAN
    )
    coord.adapters["switch.tent_p0_off"] = _RecordingAdapter(
        "switch.tent_p0_off", ActuatorRole.GROW_LIGHT
    )

    now_utc = dt_util.utcnow()
    irr_p1_cmd = ActuatorCommand(
        "switch.irr_p1",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="leak_sensor_unavailable",
    )
    irr_p0_cmd = ActuatorCommand(
        "switch.irr_p0",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    fake_irr_runtimes = {
        "z_p1": IrrigationZoneRuntime(
            config=IrrigationZoneConfig(
                zone_id="z_p1",
                name="Zone P1",
                actuator_id="switch.irr_p1",
                mode=IrrigationMode.INTERVAL,
            ),
            telemetry=IrrigationZoneTelemetry(),
            result=IrrigationZoneResult(
                zone_id="z_p1",
                status=IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
                command=irr_p1_cmd,
                state=IrrigationZonePersistentState(),
                target_vwc_band=RangeBand(35.0, 55.0),
            ),
        ),
        "z_p0": IrrigationZoneRuntime(
            config=IrrigationZoneConfig(
                zone_id="z_p0",
                name="Zone P0",
                actuator_id="switch.irr_p0",
                mode=IrrigationMode.INTERVAL,
            ),
            telemetry=IrrigationZoneTelemetry(),
            result=IrrigationZoneResult(
                zone_id="z_p0",
                status=IrrigationZoneStatus.LOCKED_LEAK,
                command=irr_p0_cmd,
                state=IrrigationZonePersistentState(locked_status=IrrigationZoneStatus.LOCKED_LEAK),
                target_vwc_band=RangeBand(35.0, 55.0),
            ),
        ),
    }
    fake_result = TickResult(
        status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        reason_key="emergency_thermal_cutoff",
        active_priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        commands=(
            ActuatorCommand(
                "fan.tent_p1",
                ActuatorRole.EXHAUST_FAN,
                True,
                level_pct=100.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="mold_guard",
            ),
            ActuatorCommand(
                "switch.tent_p0_on",
                ActuatorRole.EXHAUST_FAN,
                True,
                level_pct=100.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="emergency_exhaust",
            ),
            ActuatorCommand(
                "switch.tent_p0_off",
                ActuatorRole.GROW_LIGHT,
                False,
                level_pct=0.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="emergency_thermal_cutoff",
            ),
        ),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=False,
    )
    await async_dispatch_tick_commands(
        coord,
        now_utc=now_utc,
        snapshot=coord.data.snapshot,
        result=fake_result,
        irrigation_runtimes=fake_irr_runtimes,
        prev_zone_states={},
    )
    assert dispatch_log == [
        "switch.irr_p0:P0_LIFE_AND_FLOOD_SAFETY:off",
        "switch.irr_p1:P1_CROP_AND_MOLD_GUARD:off",
        "switch.tent_p0_off:P0_LIFE_AND_FLOOD_SAFETY:off",
        "switch.tent_p0_on:P0_LIFE_AND_FLOOD_SAFETY:on",
        "fan.tent_p1:P1_CROP_AND_MOLD_GUARD:on",
    ]

    # 2) Stale VWC soil moisture, BLE curing jar, PPFD, and CO2 sensors are ignored as None and
    #    surfaced as sensor_stale faults (keeping primary temp/RH fresh).
    freezer.tick(timedelta(seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS + 120))
    hass.states.async_set("sensor.sf_t", "24.1")
    hass.states.async_set("sensor.sf_h", "55.1")
    await coord.async_refresh()
    irr_rt = coord.data.irrigation_zones[irr_sid]
    assert irr_rt.telemetry.soil_moisture_vwc_pct is None
    assert "sensor_stale" in coord.data.device_fault_reasons
    assert "sensor.sf_vwc" in coord.data.device_fault_entities
    assert "sensor.sf_jar_rh" in coord.data.device_fault_entities
    assert "sensor.sf_jar_t" in coord.data.device_fault_entities
    assert "sensor.sf_co2" in coord.data.device_fault_entities
    assert "sensor.sf_ppfd" in coord.data.device_fault_entities

    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_coordinator_unload_drains_inflight_tick_and_coalesces_critical_events(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unload waits for in-flight ticks, coalesces critical events, and leaks no timers/saves."""
    import asyncio
    from unittest.mock import MagicMock

    from homeassistant.helpers.update_coordinator import UpdateFailed

    from custom_components.kraut_control.const import CONF_TENT_DOOR_SENSOR
    from custom_components.kraut_control.coordinator import tick as tick_mod

    from ._helpers import register_recording_services

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    calls = register_recording_services(
        hass,
        {"fan": ("turn_on", "turn_off", "set_percentage")},
    )
    hass.states.async_set("sensor.ul_t", "24.0")
    hass.states.async_set("sensor.ul_h", "55.0")
    hass.states.async_set("binary_sensor.ul_door", "off")
    hass.states.async_set("fan.ul_exh", "on", {"percentage": 30, "supported_features": 1})

    entry = make_growbox_entry(
        name="Unload Race Tent",
        temp_sensors=("sensor.ul_t",),
        humidity_sensors=("sensor.ul_h",),
        exhaust_fan="fan.ul_exh",
        operating_mode="autopilot",
        options={CONF_TENT_DOOR_SENSOR: "binary_sensor.ul_door"},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator

    # 1) Rapid bouncing critical sensor events coalesce into a single tracked refresh task
    refresh_started = asyncio.Event()
    release_refresh = asyncio.Event()
    refresh_count = 0
    orig_refresh = coord.async_refresh

    async def _gated_refresh() -> None:
        nonlocal refresh_count
        refresh_count += 1
        refresh_started.set()
        await release_refresh.wait()
        await orig_refresh()

    monkeypatch.setattr(coord, "async_refresh", _gated_refresh)
    for flip in ("on", "off", "on", "off", "on"):
        hass.states.async_set("binary_sensor.ul_door", flip)
    await refresh_started.wait()
    assert coord._immediate_refresh_task is not None
    assert coord._pending_immediate_refresh is True
    release_refresh.set()
    await hass.async_block_till_done()
    # 5 rapid flips coalesce into at most 2 refreshes (initial + 1 trailing rerun), not 5
    assert refresh_count == 2
    assert coord._immediate_refresh_task is None
    monkeypatch.setattr(coord, "async_refresh", orig_refresh)

    # 2) Unload waits for an in-flight tick holding _tick_lock and suppresses post-unload side effects
    in_tick = asyncio.Event()
    proceed_tick = asyncio.Event()
    orig_arbitrate = tick_mod.arbitrate_lung_room

    async def _blocking_arbitrate(
        c: KrautControlCoordinator,
        inp: TickInputs,
        result: TickResult,
    ) -> tuple[TickResult, LungRoomArbitrationResult | None]:
        in_tick.set()
        await proceed_tick.wait()
        return await orig_arbitrate(c, inp, result)

    monkeypatch.setattr(tick_mod, "arbitrate_lung_room", _blocking_arbitrate)
    delay_save_spy = MagicMock()
    monkeypatch.setattr(coord.store, "async_delay_save", delay_save_spy)
    calls.clear()

    tick_task = hass.async_create_task(coord.async_refresh())
    await in_tick.wait()

    # Start shutdown while the tick is paused inside _tick_lock
    shutdown_task = hass.async_create_task(coord.async_shutdown_entry(persist_state=True))
    await asyncio.sleep(0)
    assert coord.is_unloading is True
    # Shutdown must still be waiting on _tick_lock while tick is in-flight
    assert not shutdown_task.done()

    # Triggering wakeup/critical refresh while unloading is a no-op
    coord._request_immediate_refresh()
    assert coord._immediate_refresh_task is None

    proceed_tick.set()
    await tick_task
    await shutdown_task

    # In-flight tick saw is_unloading=True in commit_tick/publish_tick: no delayed save,
    # no actuator commands dispatched, and no leaked pulse wakeup timer.
    assert delay_save_spy.call_count == 0
    assert calls == []
    assert coord._unsub_pulse_timer is None
    assert coord._unsub_critical is None

    # Calling _async_update_data after unload returns cached data (or UpdateFailed when None)
    cached = await coord._async_update_data()
    assert cached is coord.data
    coord.data = None
    with pytest.raises(UpdateFailed):
        await coord._async_update_data()


async def test_lung_room_inplace_mutation_and_concurrent_register_unregister(
    hass: HomeAssistant,
) -> None:
    """Shared lung room mutates in-place and concurrent register/unregister leaves no zombies."""
    import asyncio
    from datetime import UTC, datetime

    from homeassistant.config_entries import ConfigSubentry

    from custom_components.kraut_control.adapters import ManualOverrideTracker
    from custom_components.kraut_control.engine import (
        GrowthPhase,
        LungRoomDemand,
        OperatingMode,
        PriorityTier,
        StandbyReleasePolicy,
    )

    standby_started = asyncio.Event()
    release_standby = asyncio.Event()

    async def _slow_fan(_call: ServiceCall) -> None:
        standby_started.set()
        await release_standby.wait()

    hass.services.async_register("fan", "turn_on", _slow_fan)
    hass.services.async_register("fan", "set_percentage", _slow_fan)
    hass.states.async_set("fan.conc_vent", "on", {"percentage": 40, "supported_features": 1})

    arbiter = LungRoomDomainCoordinator.async_get(hass)
    sub_a = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Concurrent Room",
                CONF_ROOM_VENTILATION_ENTITY: "fan.conc_vent",
                CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
            }
        ),
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Concurrent Room",
        unique_id="conc_room_a",
    )
    sub_b = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Concurrent Room",
                CONF_ROOM_VENTILATION_ENTITY: "fan.conc_vent",
                CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
            }
        ),
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Concurrent Room",
        unique_id="conc_room_b",
    )
    tracker_a = ManualOverrideTracker(hass)
    tracker_b = ManualOverrideTracker(hass)
    now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)

    room_key = arbiter.register_growbox_room("box_a", sub_a, tracker_a)
    room_obj = get_shared_room(arbiter, room_key)
    room_lock = room_obj.lock

    await arbiter.async_update_demand(
        room_key,
        "box_a",
        LungRoomDemand(
            growbox_id="box_a",
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            request_dehumidify=True,
        ),
        now_utc=now,
    )
    assert room_obj.last_result is not None

    # Registering a second box mutates _SharedRoomRuntime in-place (identity, lock, demands preserved)
    arbiter.register_growbox_room("box_b", sub_b, tracker_b)
    assert get_shared_room(arbiter, room_key) is room_obj
    assert get_shared_room(arbiter, room_key).lock is room_lock
    assert "box_a" in room_obj.demands
    assert room_obj.last_result is not None

    # Unregister box_b first so box_a is sole remaining member with an active demand
    await arbiter.async_unregister_growbox(room_key, "box_b", now_utc=now)
    assert "box_b" not in room_obj.registered_entries
    assert "box_b" not in room_obj.demands

    # Unregister box_a (triggers standby dispatch); while yielded inside room.lock, register box_b
    unreg_task = hass.async_create_task(
        arbiter.async_unregister_growbox(room_key, "box_a", now_utc=now)
    )
    await standby_started.wait()
    arbiter.register_growbox_room("box_b", sub_b, tracker_b)
    release_standby.set()
    await unreg_task

    # Room stays alive for box_b, and box_a left zero zombie entries or demands behind
    assert has_shared_room(arbiter, room_key)
    assert get_shared_room(arbiter, room_key) is room_obj
    assert room_obj.registered_entries == {"box_b"}
    assert "box_a" not in room_obj.demands

    # Clean up box_b
    await arbiter.async_unregister_growbox(room_key, "box_b", now_utc=now)
    assert not has_shared_room(arbiter, room_key)


async def test_safe_numeric_option_coercion_across_config_irrigation_telemetry_and_factory(
    hass: HomeAssistant,
) -> None:
    """Malformed option/subentry numeric values fall back safely without raising ValueError/TypeError."""
    from datetime import UTC, datetime

    from homeassistant.config_entries import ConfigSubentry

    from custom_components.kraut_control.adapters import (
        ManualOverrideTracker,
        StartupGraceTracker,
        resolve_tent_bindings,
    )
    from custom_components.kraut_control.const import (
        CONF_BASE_PHASE,
        CONF_DAILY_MAX_SECONDS,
        CONF_DAY_TEMP_HIGH_C,
        CONF_DAY_TEMP_LOW_C,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_LUX_TO_PPFD_FACTOR,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_MAX_ROOM_TEMP_C,
        CONF_MIN_DIM_PERCENT,
        CONF_MIN_ROOM_TEMP_C,
        CONF_NOMINAL_PPFD_UMOL,
        CONF_PHOTOPERIOD_HOURS_ON,
        CONF_PULSE_SECONDS,
        CONF_QUIET_MAX_CIRCULATION_PCT,
        CONF_QUIET_MAX_FAN_PCT,
        CONF_TARGET_LIGHT_INTENSITY_PCT,
        CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
        DEFAULT_DAILY_MAX_SECONDS,
        DEFAULT_INTERVAL_HOURS,
        DEFAULT_LUX_TO_PPFD_FACTOR,
        DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
        DEFAULT_MIN_DIM_PERCENT,
        DEFAULT_MIN_ODOR_EXHAUST_PCT,
        DEFAULT_PULSE_SECONDS,
        DEFAULT_SUNRISE_RAMP_MINUTES,
        OPT_MAX_EXHAUST_PCT,
        OPT_MIN_EXHAUST_PCT,
        OPT_SUNRISE_RAMP_MINUTES,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        SUBENTRY_TYPE_PHASE_RECIPE,
    )
    from custom_components.kraut_control.coordinator.config import (
        build_controller_config,
        build_effective_targets,
        compute_clamped_lung_room_update,
        compute_clamped_option_update,
        profile_from_recipe_subentry,
    )
    from custom_components.kraut_control.coordinator.irrigation import evaluate_all_irrigation_zones
    from custom_components.kraut_control.engine import PhotoperiodWindow
    from custom_components.kraut_control.persistence import (
        KrautControlStore,
        StoredGrowboxState,
    )
    from custom_components.kraut_control.telemetry import read_ppfd_or_lux

    malformed_opts = {
        OPT_SUNRISE_RAMP_MINUTES: None,
        CONF_MIN_DIM_PERCENT: "",
        OPT_MIN_EXHAUST_PCT: True,
        OPT_MAX_EXHAUST_PCT: "not-a-number",
        CONF_QUIET_MAX_FAN_PCT: float("nan"),
        CONF_QUIET_MAX_CIRCULATION_PCT: None,
        CONF_TENT_DOOR_OPEN_DELAY_SECONDS: "",
        CONF_NOMINAL_PPFD_UMOL: float("inf"),
        CONF_LUX_TO_PPFD_FACTOR: True,
    }
    entry = make_growbox_entry(
        name="Malformed Opts Tent",
        grow_light="light.mal_led",
        options=malformed_opts,
        subentries_data=[
            {
                "data": {
                    CONF_IRRIGATION_ACTUATOR: "switch.mal_pump",
                    CONF_INTERVAL_HOURS: None,
                    CONF_PULSE_SECONDS: "",
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: True,
                    CONF_DAILY_MAX_SECONDS: "nan",
                },
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bad Zone",
                "unique_id": "bad_zone",
            }
        ],
    )
    entry.add_to_hass(hass)
    cfg = build_controller_config(entry, None, room_has_heater=False)
    assert cfg.sunrise_ramp_minutes == DEFAULT_SUNRISE_RAMP_MINUTES
    assert cfg.min_dim_percent == DEFAULT_MIN_DIM_PERCENT
    assert cfg.min_exhaust_pct == DEFAULT_MIN_ODOR_EXHAUST_PCT
    assert cfg.nominal_ppfd_umol is None

    # Recipe subentry with malformed numeric fields
    bad_recipe = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_BASE_PHASE: "early_flower",
                CONF_PHOTOPERIOD_HOURS_ON: "",
                CONF_DAY_TEMP_LOW_C: None,
                CONF_DAY_TEMP_HIGH_C: True,
                CONF_TARGET_LIGHT_INTENSITY_PCT: "bad",
            }
        ),
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="Bad Recipe",
        unique_id="bad_recipe",
    )
    prof = profile_from_recipe_subentry(bad_recipe)
    assert prof.photoperiod_hours_on == 12.0
    state = StoredGrowboxState(custom_recipe_subentry_id=bad_recipe.subentry_id)
    targets = build_effective_targets(entry, state, {bad_recipe.subentry_id: bad_recipe})
    assert targets.hours_on == 12.0

    # Clamping helpers tolerate malformed stored/incoming values
    clamped_opts = compute_clamped_option_update(
        {OPT_MAX_EXHAUST_PCT: ""}, OPT_MIN_EXHAUST_PCT, "bad"
    )
    assert clamped_opts[OPT_MIN_EXHAUST_PCT] == "bad"
    clamped_room, _ = compute_clamped_lung_room_update(
        {CONF_MAX_ROOM_TEMP_C: None}, CONF_MIN_ROOM_TEMP_C, 20.0
    )
    assert clamped_room[CONF_MIN_ROOM_TEMP_C] == 20.0

    # Lux conversion falls back to DEFAULT_LUX_TO_PPFD_FACTOR on bool/None/empty
    hass.states.async_set("sensor.mal_lux", "10000", {"unit_of_measurement": "lx"})
    ppfd = read_ppfd_or_lux(hass, "sensor.mal_lux", malformed_opts)
    assert ppfd == pytest.approx(round(10000.0 * DEFAULT_LUX_TO_PPFD_FACTOR, 2))

    # Factory resolve_tent_bindings tolerates malformed CONF_MIN_DIM_PERCENT
    res = resolve_tent_bindings(hass, data=entry.data, options=malformed_opts)
    assert res.bindings[0].min_dim_percent == DEFAULT_MIN_DIM_PERCENT

    # Irrigation zone evaluation tolerates None/""/True/"nan" numeric config values
    grace = StartupGraceTracker(hass)
    coord = KrautControlCoordinator(
        hass,
        entry=entry,
        store=KrautControlStore(hass, entry.entry_id),
        state=state,
        startup_grace=grace,
        override_tracker=ManualOverrideTracker(hass, startup_grace=grace),
        adapters={},
        domain_arbiter=LungRoomDomainCoordinator(hass, startup_grace=grace),
    )
    try:
        bad_irr_id = coord.irrigation_zone_subentries[0].subentry_id
        runtimes, _ = evaluate_all_irrigation_zones(
            coord,
            now_utc=datetime(2026, 12, 20, 12, 0, tzinfo=UTC),
            dt_seconds=30.0,
            targets=targets,
            photoperiod=PhotoperiodWindow(
                is_lights_on=True,
                in_pre_dark_purge=False,
                minutes_into_period=60.0,
                minutes_until_transition=600.0,
            ),
            tent_leak_detected=False,
        )
        assert bad_irr_id in runtimes
        irr_cfg = runtimes[bad_irr_id].config
        assert irr_cfg.interval_hours == DEFAULT_INTERVAL_HOURS
        assert irr_cfg.pulse_seconds == DEFAULT_PULSE_SECONDS
        assert irr_cfg.max_pulse_watchdog_seconds == DEFAULT_MAX_PULSE_WATCHDOG_SECONDS
        assert irr_cfg.daily_max_seconds == DEFAULT_DAILY_MAX_SECONDS
    finally:
        await coord.async_shutdown()


async def test_cold_boot_unavailable_light_preserves_dimmable_entities(
    hass: HomeAssistant,
) -> None:
    """Unavailable light.* on cold boot keeps dimmable entities, while onoff/switch do not."""
    from custom_components.kraut_control.advisors.capabilities import has_dimmable_grow_light
    from custom_components.kraut_control.identifiers import entity_unique_id

    ent_reg = er.async_get(hass)
    hass.states.async_set("sensor.cb_t", "23.0")
    hass.states.async_set("sensor.cb_h", "55.0")

    # 1) Cold-boot unavailable light.* (no live state, no registry color modes) creates dimmable entities
    entry_cold = make_growbox_entry(
        entry_id="01KRAUTCOLDLIGHT00000001",
        unique_id="cold_light_tent",
        name="Cold Light Tent",
        temp_sensors=("sensor.cb_t",),
        humidity_sensors=("sensor.cb_h",),
        grow_light="light.offline_led_panel",
    )
    entry_cold.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_cold.entry_id)
    await hass.async_block_till_done()

    assert has_dimmable_grow_light(entry_cold.runtime_data.coordinator) is True
    for dom_name, key in (
        ("number", "max_light_intensity"),
        ("number", "sunrise_ramp_duration"),
        ("switch", "inspection_dim_enabled"),
        ("select", "light_intensity_mode"),
    ):
        assert (
            ent_reg.async_get_entity_id(
                dom_name, DOMAIN, entity_unique_id(entry_cold.entry_id, key)
            )
            is not None
        )
    assert await hass.config_entries.async_unload(entry_cold.entry_id)

    # 2) Demonstrably non-dimmable onoff-only light.* and switch.* do not create dimmable entities
    hass.states.async_set("light.strict_onoff_led", "off", {"supported_color_modes": ["onoff"]})
    for idx, light_eid in enumerate(("light.strict_onoff_led", "switch.dumb_light_plug"), start=2):
        entry_bin = make_growbox_entry(
            entry_id=f"01KRAUTCOLDLIGHT0000000{idx}",
            unique_id=f"binary_light_tent_{idx}",
            name=f"Binary Light Tent {idx}",
            temp_sensors=("sensor.cb_t",),
            humidity_sensors=("sensor.cb_h",),
            grow_light=light_eid,
        )
        entry_bin.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry_bin.entry_id)
        await hass.async_block_till_done()

        assert has_dimmable_grow_light(entry_bin.runtime_data.coordinator) is False
        for dom_name, key in (
            ("number", "max_light_intensity"),
            ("number", "sunrise_ramp_duration"),
            ("switch", "inspection_dim_enabled"),
            ("select", "light_intensity_mode"),
        ):
            assert (
                ent_reg.async_get_entity_id(
                    dom_name, DOMAIN, entity_unique_id(entry_bin.entry_id, key)
                )
                is None
            )
        assert await hass.config_entries.async_unload(entry_bin.entry_id)


async def test_coordinator_shutdown_entry_cancels_refresh_timer_and_debouncer(
    hass: HomeAssistant,
) -> None:
    """async_shutdown_entry delegates to DataUpdateCoordinator.async_shutdown on teardown."""
    hass.states.async_set("sensor.sd_t", "24.0")
    hass.states.async_set("sensor.sd_h", "55.0")
    entry = make_growbox_entry(
        entry_id="01KRAUTSHUTDOWN000000001",
        unique_id="shutdown_timer_tent",
        name="Shutdown Timer Tent",
        temp_sensors=("sensor.sd_t",),
        humidity_sensors=("sensor.sd_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    # An active coordinator with entity listeners has a scheduled periodic refresh callback.
    assert coord._unsub_refresh is not None
    assert coord._shutdown_requested is False

    await coord.async_shutdown_entry(persist_state=False)

    assert coord._shutdown_requested is True
    assert coord._unsub_refresh is None
    assert coord._unsub_shutdown is None
    assert coord._debounced_refresh._shutdown_requested is True

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_in_place_option_update_manual_pi_reset_and_camera_dark_policy(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """In-place option updates avoid reload, reset/rollback Manual PI state, and enforce dark camera policy."""
    from dataclasses import replace
    from unittest.mock import AsyncMock, patch

    from custom_components.kraut_control.const import (
        OPT_MANUAL_TARGET_MODE,
        OPT_MANUAL_TARGET_TEMP_C,
    )
    from custom_components.kraut_control.engine import (
        ControllerStatus,
        ManualTargetMode,
        OperatingMode,
    )

    await hass.config.async_set_time_zone("UTC")
    # 02:00 UTC is dark period for early_veg (lights_on 06:00-00:00), where flowering guard is off.
    freezer.move_to("2026-06-15T02:00:00+00:00")
    hass.states.async_set("sensor.opt_t", "23.0")
    hass.states.async_set("sensor.opt_h", "55.0")

    entry = make_growbox_entry(
        entry_id="01KRAUTOPTIONUPD00000001",
        unique_id="option_update_tent",
        name="Option Update Tent",
        temp_sensors=("sensor.opt_t",),
        humidity_sensors=("sensor.opt_h",),
        initial_phase="early_veg",
        lights_on_time="06:00:00",
        operating_mode="manual",
        options={OPT_MANUAL_TARGET_MODE: ManualTargetMode.TEMP_RH.value},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert coord.stored_state.operating_mode is OperatingMode.MANUAL

    # Non-flowering dark period blocks scheduled capture unless allow_dark=True.
    assert coord.camera_capture_block_key(allow_dark=False) == "dark_period_snapshot_blocked"
    assert coord.camera_capture_block_key(allow_dark=True) is None

    # Latched thermal shutoff reports P0 emergency reason even during dark period.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=True,
    )
    assert coord.active_p0_emergency_reason() == ControllerStatus.EMERGENCY_THERMAL_CUTOFF.value
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=False,
    )

    # Seed non-zero climate PI integral; switching OPT_MANUAL_TARGET_MODE resets it in-place
    # without reloading the entry and triggers sidebar dashboard sync.
    seeded_loop = replace(coord.stored_state.counters.climate_loop, pi_integral_error=4.5)
    coord.stored_state.counters = replace(coord.stored_state.counters, climate_loop=seeded_loop)
    with patch(
        "custom_components.kraut_control.coordinator.async_sync_sidebar_dashboard",
        new=AsyncMock(),
    ) as mock_sidebar_sync:
        await coord.async_update_option_value(
            OPT_MANUAL_TARGET_MODE,
            ManualTargetMode.TEMP_VPD.value,
        )
        assert mock_sidebar_sync.await_count == 1
    assert entry.runtime_data.coordinator is coord
    assert entry.options[OPT_MANUAL_TARGET_MODE] == ManualTargetMode.TEMP_VPD.value
    assert coord.stored_state.counters.climate_loop.pi_integral_error == 0.0

    # If persisting the PI reset fails, stored counters roll back and entry.options stays intact.
    seeded_again = replace(coord.stored_state.counters.climate_loop, pi_integral_error=3.25)
    coord.stored_state.counters = replace(coord.stored_state.counters, climate_loop=seeded_again)
    with (
        patch.object(coord.store, "async_save", new=AsyncMock(side_effect=OSError("disk full"))),
        pytest.raises(OSError, match="disk full"),
    ):
        await coord.async_update_option_value(
            OPT_MANUAL_TARGET_MODE,
            ManualTargetMode.TEMP_RH.value,
        )
    assert coord.stored_state.counters.climate_loop.pi_integral_error == 3.25
    assert entry.options[OPT_MANUAL_TARGET_MODE] == ManualTargetMode.TEMP_VPD.value

    # Setting and unsetting a numeric option mutates entry.options in-place without reloading.
    await coord.async_update_option_value(OPT_MANUAL_TARGET_TEMP_C, 25.5)
    assert entry.options[OPT_MANUAL_TARGET_TEMP_C] == 25.5
    await coord.async_update_option_value(OPT_MANUAL_TARGET_TEMP_C, None, unset=True)
    assert OPT_MANUAL_TARGET_TEMP_C not in entry.options
    assert entry.runtime_data.coordinator is coord

    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_post_tick_scheduled_snapshot_runs_outside_tick_lock_and_cancels_on_unload(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Deferred scheduled snapshots run after tick_lock releases, and cancel cleanly on unload."""
    import asyncio

    from custom_components.kraut_control.const import (
        CONF_CAMERA_SNAPSHOTS_PER_DAY,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_RESERVOIR_EMPTY_SENSOR,
        CONF_SUBSTRATE_TYPE,
        CONF_TENT_CAMERAS,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )

    from ._helpers import patch_camera_fetch

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    hass.services.async_register("switch", "turn_on", _noop_service)
    hass.services.async_register("switch", "turn_off", _noop_service)

    hass.states.async_set("sensor.snap_t", "24.0")
    hass.states.async_set("sensor.snap_h", "55.0")
    hass.states.async_set("camera.snap_cam", "idle")
    hass.states.async_set("switch.snap_pump", "off")
    hass.states.async_set("binary_sensor.snap_res_empty", "off")

    camera_started = asyncio.Event()
    release_camera = asyncio.Event()

    async def _blocking_fetch(_hass: HomeAssistant, _entity_id: str) -> bytes | None:
        camera_started.set()
        await release_camera.wait()
        return None

    entry = make_growbox_entry(
        entry_id="01KRAUTSNAPTASK000000001",
        unique_id="snap_task_tent",
        name="Snap Task Tent",
        temp_sensors=("sensor.snap_t",),
        humidity_sensors=("sensor.snap_h",),
        initial_phase="early_veg",
        lights_on_time="06:00:00",
        operating_mode="autopilot",
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.snap_cam"}],
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 4,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Snap Zone",
                "unique_id": "snap_zone",
                "data": {
                    CONF_ZONE_NAME: "Snap Zone",
                    CONF_IRRIGATION_ACTUATOR: "switch.snap_pump",
                    CONF_SUBSTRATE_TYPE: "standard_soil",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.snap_res_empty",
                },
            }
        ],
    )
    entry.add_to_hass(hass)

    with patch_camera_fetch(new=_blocking_fetch):
        assert await hass.config_entries.async_setup(entry.entry_id) is True
        coord = entry.runtime_data.coordinator
        await asyncio.wait_for(camera_started.wait(), timeout=2.0)

        # While slow camera I/O is blocked, tick_lock is already released so urgent events run.
        assert coord.tick_lock.locked() is False
        assert coord._scheduled_snapshot_task is not None
        assert not coord._scheduled_snapshot_task.done()

        # Flipping the watched reservoir-empty sensor immediately refreshes while snapshot is pending.
        hass.states.async_set("binary_sensor.snap_res_empty", "on")
        await asyncio.sleep(0)
        await coord.async_refresh()
        zone_id = coord.irrigation_zone_subentries[0].subentry_id
        assert coord.data.irrigation_zones[zone_id].telemetry.reservoir_empty is True

        # Unload cancels the blocked scheduled snapshot task cleanly without hanging.
        assert await hass.config_entries.async_unload(entry.entry_id) is True
        assert coord._scheduled_snapshot_task is None
        assert coord.is_unloading is True
