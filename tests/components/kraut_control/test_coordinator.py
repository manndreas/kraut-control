"""Integration tests for KrautControlCoordinator orchestration, failure isolation, shared rooms, UIS conflicts, and power faults."""

from __future__ import annotations

from datetime import timedelta
from types import MappingProxyType
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.const import (
    CONF_NAME,
)
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_EXHAUST_FAN,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HEATER,
    CONF_HUMIDIFIER,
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

from ._helpers import require_state, track_service_calls


async def test_advisor_irrigation_non_interference_shared_pump_and_room_vent_hold(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Verify Advisor/Standby never shuts off external pumps, shared-pump dedup, & room vent hold."""
    from homeassistant.core import Context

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
        hass.services.async_register("switch", "turn_on", lambda _c: None)
    if not hass.services.has_service("switch", "turn_off"):
        hass.services.async_register("switch", "turn_off", lambda _c: None)
    if not hass.services.has_service("select", "select_option"):
        hass.services.async_register("select", "select_option", lambda _c: None)

    hass.states.async_set("sensor.adv_t", "24.5")
    hass.states.async_set("sensor.adv_h", "50.0")
    hass.states.async_set("switch.ext_pump", "on")
    hass.states.async_set("sensor.adv_rt", "21.0")
    hass.states.async_set("sensor.adv_rh", "35.0")
    hass.states.async_set(
        "select.adv_hrv", "medium", {"options": ["inactive", "low", "medium", "high"]}
    )

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1["flow_id"])
    await hass.config_entries.flow.async_configure(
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
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    entry = done.get("result")
    assert entry is not None

    # Add two Irrigation Zones sharing switch.ext_pump + a Lung Room with ventilation
    for zname in ("Zone A", "Zone B"):
        iz = await hass.config_entries.subentries.async_init(
            (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.config_entries.subentries.async_configure(
            str(iz["flow_id"]),
            {
                CONF_ZONE_NAME: zname,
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
        await hass.async_block_till_done()

    lr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr["flow_id"]),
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
    await hass.config_entries.subentries.async_configure(
        str(lr["flow_id"]),
        {CONF_STANDBY_BASELINE_PRESET: "low"},
    )
    await hass.async_block_till_done()

    # 1) In Advisor mode, KrautControl must NOT turn off switch.ext_pump or force standby HRV!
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

    # 2) Switch to Autopilot: trigger room ventilation throttle, then user manually changes HRV!
    coord = entry.runtime_data.coordinator
    hass.states.async_set("sensor.adv_h", "35.0")
    await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    room_rt = coord._domain_arbiter._rooms[coord._room_key]
    assert room_rt.ventilation_adapter is not None
    assert room_rt.ventilation_adapter.has_transient_snapshot is True

    # Human manually overrides select.adv_hrv -> hold activates; when humidify demand clears,
    # stale snapshot must be discarded rather than overwriting the user's manual choice!
    hass.states.async_set(
        "select.adv_hrv",
        "high",
        {"options": ["inactive", "low", "medium", "high"]},
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    calls_before = len(calls)
    hass.states.async_set("sensor.adv_h", "62.0")
    await coord.async_refresh()
    assert room_rt.ventilation_adapter.has_transient_snapshot is False
    assert not any(
        c.get("domain") == "select"
        and c.get("service_data", {}).get("entity_id") == "select.adv_hrv"
        for c in calls[calls_before:]
    )

    # 3) Shared pump: when Zone A is pulsing and Zone B is idle, pump stays ON (not turned off!)
    z_a, z_b = coord.irrigation_zone_subentries
    hass.states.async_set("switch.ext_pump", "off")
    await hass.async_block_till_done()
    coord.override_tracker.clear_hold()
    calls_before_pump = len(calls)
    # Mark Zone B recently watered so only Zone A pulses
    from homeassistant.util import dt as dt_util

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
) -> None:
    """Verify humidifier/dehumidifier tank-empty and pump dry-run wattage end-to-end."""
    from datetime import timedelta

    from homeassistant.helpers import issue_registry as ir
    from homeassistant.util import dt as dt_util
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_DEHUMIDIFIER_POWER_SENSOR,
        CONF_HUMIDIFIER_POWER_SENSOR,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_PUMP_POWER_SENSOR,
        CONF_SUBSTRATE_TYPE,
        CONF_TEMP_SENSORS,
        CONF_ZONE_NAME,
        DOMAIN,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.engine import (
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
    )
    from custom_components.kraut_control.repairs import collect_referenced_sensor_entities

    hass.states.async_set("sensor.pwr_t", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.pwr_rh", "40.0", {"unit_of_measurement": "%"})
    hass.states.async_set("switch.pwr_hum", "on")
    hass.states.async_set("sensor.pwr_hum_w", "0.8", {"unit_of_measurement": "W"})
    hass.states.async_set("switch.pwr_dehum", "off")
    hass.states.async_set("switch.pwr_pump", "on")
    hass.states.async_set("sensor.pwr_pump_w", "1.2", {"unit_of_measurement": "W"})

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Power Tent",
        unique_id="power_tent",
        data={
            CONF_NAME: "Power Tent",
            CONF_TEMP_SENSORS: ["sensor.pwr_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.pwr_rh"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_HUMIDIFIER: "switch.pwr_hum",
            CONF_DEHUMIDIFIER: "switch.pwr_dehum",
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_HUMIDIFIER_POWER_SENSOR: "sensor.pwr_hum_w",
            CONF_DEHUMIDIFIER_POWER_SENSOR: "sensor.pwr_dehum_missing_w",
        },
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

    # All three power sensors are tracked for missing-entity repairs & device_fault
    refs = collect_referenced_sensor_entities(entry)
    assert "sensor.pwr_hum_w" in refs
    assert "sensor.pwr_dehum_missing_w" in refs
    assert "sensor.pwr_pump_w" in refs

    # Power telemetry entities are created even without light/exhaust power sensors
    assert hass.states.get("sensor.power_tent_grow_run_energy") is not None
    assert hass.states.get("sensor.power_tent_lifetime_energy") is not None

    coord = entry.runtime_data.coordinator
    coord.startup_grace._started_monotonic = -1000.0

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
    fault_state = hass.states.get("binary_sensor.power_tent_device_or_sensor_fault")
    assert fault_state is not None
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


async def test_service_failure_isolation_priority_order_delayed_save_and_lung_room_conflict(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Verify P0 irrigation runs despite light failure, routine ticks delay-save, & room conflicts."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T06:00:00+00:00")
    import asyncio
    from unittest.mock import patch

    from homeassistant.exceptions import HomeAssistantError

    from custom_components.kraut_control.const import (
        CONF_DAILY_MAX_SECONDS,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_PULSE_SECONDS,
        CONF_ROOM_DEHUMIDIFIER,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        SHARED_LUNG_ROOM_NEW,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.engine import IrrigationZonePersistentState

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
    fid = str(s1["flow_id"])
    await hass.config_entries.flow.async_configure(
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
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.iso_led",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done_a = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry_a = done_a.get("result")
    assert entry_a is not None

    irr = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(irr["flow_id"]),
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
    lr_a = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_a["flow_id"]),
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
    await hass.async_block_till_done()

    loaded_a = hass.config_entries.async_get_entry(entry_a.entry_id)
    assert loaded_a is not None
    coord_a = loaded_a.runtime_data.coordinator
    coord_a.startup_grace._started_monotonic = -1000.0
    sub_id = next(iter(coord_a.irrigation_zone_subentries)).subentry_id

    # 1) P0 watchdog valve close executes BEFORE failing P3 light command, tick stays healthy,
    #    and actuator_command_failed surfaces in device_fault_reasons (tent + room)!
    hass.states.async_set("light.iso_led", "off")
    hass.states.async_set("valve.iso_bed", "open", {"supported_features": 0})
    coord_a.override_tracker.clear_hold()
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

    # 2) Routine idle tick uses async_delay_save (no immediate SD-card write on every 30s tick)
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

    # 3) Second tent registering conflicting hardware under the same room name preserves
    #    canonical targets and surfaces lung_room_config_mismatch
    s2 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid2 = str(s2["flow_id"])
    await hass.config_entries.flow.async_configure(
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
    await hass.config_entries.flow.async_configure(
        fid2,
        {
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done_b = await hass.config_entries.flow.async_configure(
        fid2,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry_b = done_b.get("result")
    assert entry_b is not None

    lr_b_pick = await hass.config_entries.subentries.async_init(
        (entry_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_b_details = await hass.config_entries.subentries.async_configure(
        str(lr_b_pick["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
    )
    # UI flow blocks accidental duplicate room name on a separate new room
    dup_err = await hass.config_entries.subentries.async_configure(
        str(lr_b_details["flow_id"]),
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
    assert dup_err.get("errors") == {CONF_ROOM_NAME: "name_already_exists"}

    # Simulate a legacy/storage-level conflicting subentry directly to verify runtime mismatch guard
    from types import MappingProxyType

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

    room_rt = coord_a._domain_arbiter._rooms[coord_a._room_key]
    assert room_rt.targets.dehumidifier_id == "switch.room_bad_dehum"
    assert coord_a._domain_arbiter.has_config_mismatch(coord_a._room_key) is True
    await coord_a.async_refresh()
    assert "lung_room_config_mismatch" in coord_a.data.device_fault_reasons

    await hass.config_entries.async_unload(entry_b.entry_id)
    assert coord_a._domain_arbiter.has_config_mismatch(coord_a._room_key) is False


async def _setup_uis_and_quiet_room_tents(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> tuple[Any, Any, Any, Any]:
    """Set up two sibling growboxes sharing a Bedroom Lung Room with UIS + smart-plug power sensors."""
    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_EXHAUST_POWER_SENSOR,
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
        CONF_LUNG_ROOM_QUIET_HOURS_END,
        CONF_LUNG_ROOM_QUIET_HOURS_START,
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
        CONFIG_ENTRY_MINOR_VERSION,
        CONFIG_ENTRY_VERSION,
    )
    from custom_components.kraut_control.engine import OperatingMode

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-15T23:00:00+00:00")

    # Register mock external devices for UIS circulation fan & smart-plug power sensors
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

    # Register dummy service handlers so actuator dispatches succeed cleanly
    hass.services.async_register("fan", "set_percentage", lambda _c: None)
    hass.services.async_register("fan", "turn_on", lambda _c: None)
    hass.services.async_register("fan", "turn_off", lambda _c: None)
    hass.services.async_register("number", "set_value", lambda _c: None)
    hass.services.async_register("select", "select_option", lambda _c: None)
    hass.services.async_register("switch", "turn_on", lambda _c: None)
    hass.services.async_register("switch", "turn_off", lambda _c: None)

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
    entry_a = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Fault Tent A",
        data={
            CONF_NAME: "Fault Tent A",
            CONF_TEMP_SENSORS: ["sensor.fault_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.fault_h"],
            CONF_EXHAUST_FAN: "fan.fault_exh",
            CONF_EXHAUST_POWER_SENSOR: "sensor.fault_exh_power",
            CONF_CIRCULATION_FANS: ["number.fault_circ_on_power_level", "switch.fault_circ2"],
            CONF_HEATER: "switch.fault_heater",
            CONF_COOLER: "switch.fault_cooler",
            CONF_OPERATING_MODE: OperatingMode.AUTOPILOT.value,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Bedroom Quiet",
                "unique_id": "lung_room:bedroom_quiet",
                "data": MappingProxyType(dict(lung_sub_data)),
            }
        ],
    )
    entry_b = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Fault Tent B",
        data={
            CONF_NAME: "Fault Tent B",
            CONF_TEMP_SENSORS: ["sensor.fault_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.fault_h"],
            CONF_OPERATING_MODE: OperatingMode.AUTOPILOT.value,
        },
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
    coord_a.startup_grace._started_monotonic = -1000.0
    coord_b.startup_grace._started_monotonic = -1000.0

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

    # UIS circulation fan mode conflict + exhaust/circ/heater/room power faults + Repairs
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

    # 2) Restoring wattage + UIS mode auto-clears power-fault & conflict issues; test cooler fault too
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
    fault_cool = require_state(hass, "binary_sensor.fault_tent_a_device_or_sensor_fault")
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

    # Live Lung-Room quiet hours switch & max-vent slider sync across sharing sibling growboxes
    sw_eid = "switch.bedroom_quiet_room_quiet_hours"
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
    # Sibling Tent B subentry stays automatically in sync!
    sub_b = coord_b.lung_room_subentry
    assert sub_b is not None
    assert sub_b.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True
    assert sub_b.data[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT] == 20.0

    # Status attribute reflects active quiet hours (23:00 local is inside 22:00-07:00)
    lr_status = require_state(hass, "sensor.bedroom_quiet_room_status")
    assert lr_status.attributes["quiet_hours_active"] is True

    # Dashboard Lung-Room tab includes both quiet-hours tiles cleanly paired (6 + 6)
    dash = build_dashboard_config(hass)
    lr_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")
    hw_cards = lr_view["sections"][2]["cards"]
    quiet_tiles = [c for c in hw_cards if str(c.get("entity", "")).startswith((sw_eid, num_eid))]
    assert len(quiet_tiles) == 2
    assert all(c["grid_options"]["columns"] == 6 for c in quiet_tiles)

    # Turning off syncs back cleanly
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
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_COOLER,
        CONF_HEATER,
        CONF_ROOM_VENTILATION_ENTITY,
        CONF_STANDBY_RELEASE_POLICY,
        CONFIG_ENTRY_MINOR_VERSION,
        CONFIG_ENTRY_VERSION,
    )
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

    select_calls: list[dict[str, Any]] = []

    async def _rec_select(call: Any) -> None:
        select_calls.append(dict(call.data))

    hass.services.async_register("select", "select_option", _rec_select)
    hass.services.async_register("climate", "set_hvac_mode", lambda _c: None)
    hass.services.async_register("climate", "set_temperature", lambda _c: None)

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
    entry_a = MockConfigEntry(
        domain=DOMAIN,
        title="R1 Tent A",
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        data={
            CONF_NAME: "R1 Tent A",
            CONF_TEMP_SENSORS: ["sensor.r1_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.r1_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_HEATER: "climate.dual_split",
            CONF_COOLER: "climate.dual_split",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_OPERATING_MODE: "autopilot",
        },
        options={},
        subentries_data=[lung_sub],
    )
    entry_b = MockConfigEntry(
        domain=DOMAIN,
        title="R1 Tent B",
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        data={
            CONF_NAME: "R1 Tent B",
            CONF_TEMP_SENSORS: ["sensor.r1_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.r1_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_OPERATING_MODE: "standby",
        },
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
    coord_a.startup_grace._started_monotonic = -9999.0
    coord_b.startup_grace._started_monotonic = -9999.0

    # 1) Dual-role cooler power fault strips "cooler:" prefix in faults & Repairs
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

    # 2) Excluding dual-role entity excludes BOTH heater & cooler adapters and deduplicates attrs
    await coord_a.async_set_actuator_exclusion("climate.dual_split", excluded=True)
    assert coord_a.override_tracker.is_excluded("climate.dual_split") is True
    assert coord_a.override_tracker.is_excluded("cooler:climate.dual_split") is True
    st_a = require_state(hass, "sensor.r1_tent_a_controller_status")
    assert st_a.attributes["excluded_actuators"] == ["climate.dual_split"]
    assert st_a.attributes["excluded_actuator_names"] == ["Dual Mini Split"]
    await coord_a.async_set_actuator_exclusion("climate.dual_split", excluded=False)
    assert coord_a.override_tracker.is_excluded("cooler:climate.dual_split") is False

    # 3) Excluding Lung-Room ventilation prevents transient snapshot capture on P1 & blocks standby write
    await coord_a.async_set_actuator_exclusion("select.r1_kwl", excluded=True)
    select_calls.clear()
    # P1 room mold breach while excluded -> no transient snapshot captured!
    hass.states.async_set("sensor.r1_room_h", "78.0")
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    room_rt = coord_a._domain_arbiter._rooms[coord_a.room_key]
    assert room_rt.ventilation_adapter is not None
    assert room_rt.ventilation_adapter.has_transient_snapshot is False

    # Switching Tent A to Standby while select.r1_kwl is excluded must NOT invoke async_apply_standby
    coord_a.stored_state.operating_mode = OperatingMode.STANDBY
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    assert not select_calls

    # 4) Unload Tent B while excluded, clear exclusion on Tent A, reload Tent B -> must NOT resurrect!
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
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONFIG_ENTRY_MINOR_VERSION,
        CONFIG_ENTRY_VERSION,
    )
    from custom_components.kraut_control.frontend import build_actuator_overview_response
    from custom_components.kraut_control.identifiers import entity_unique_id
    from custom_components.kraut_control.number import (
        cleanup_orphaned_dimmable_light_entities,
        grow_light_dimmable_status,
    )

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-12-15T12:00:00+00:00")

    async def _noop(_call: ServiceCall) -> None:
        return None

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("climate", ("set_hvac_mode", "set_temperature")),
        ("switch", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)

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

    # Pre-seed orphaned dimmable entities for our entry as left behind by a prior cold boot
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

    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        entry_id=entry_id,
        unique_id="cold_boot_tent",
        title="Cold Boot Tent",
        data={
            CONF_NAME: "Cold Boot Tent",
            CONF_TEMP_SENSORS: ["sensor.cold_boot_tent_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.cold_boot_tent_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
            CONF_GROW_LIGHT: "light.cold_boot_plug_growlight",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "fan.cold_boot_exhaust",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "autopilot",
        },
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

    # All 4 orphaned dimmable entities were cleaned up and NOT re-created on cold boot!
    for dom_name, key in (
        ("switch", "inspection_dim_enabled"),
        ("number", "max_light_intensity"),
        ("number", "sunrise_ramp_duration"),
        ("select", "light_intensity_mode"),
    ):
        assert (
            ent_reg.async_get_entity_id(dom_name, DOMAIN, entity_unique_id(entry_id, key)) is None
        )

    # Cold tent assisted by heat-only Lung-Room TRV reports HEATING (not OUT_OF_RANGE!)
    coord = entry.runtime_data.coordinator
    status_st = require_state(hass, "sensor.cold_boot_tent_controller_status")
    assert status_st.state == "heating"
    assert status_st.attributes["reason_key"] == "lung_room_heating_assist"
    assert coord.stored_state.counters.unmet_demand.unmet_heating_hours == 0.0

    # Heat-only room TRV shows heater role & mdi:radiator (NOT cooler/snowflake!)
    ov = build_actuator_overview_response(hass, growbox="Cold Boot Tent", language="de")
    trv_row = next(d for d in ov["devices"] if d["actuator_id"] == "climate.cold_boot_room_trv")
    assert trv_row["role"] == "heater"
    assert trv_row["icon"] == "mdi:radiator"
    assert trv_row["actual_is_on"] is True

    # Unknown cold-boot light returns 0 removed (does not destructively delete)
    entry_unknown = MockConfigEntry(
        domain=DOMAIN,
        data={CONF_GROW_LIGHT: "light.cold_boot_unknown_cold"},
    )
    assert cleanup_orphaned_dimmable_light_entities(hass, entry_unknown) == 0

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_r4_concurrency_dark_guard_irrigation_cap_cold_boot_and_hardening(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify R4-01, R4-02 (XB-01), R4-03 (XB-02), R4-05, R4-06, R4-07, R4-08 (XB-03), and R4-09."""
    import asyncio
    from unittest.mock import patch

    from homeassistant.core import Context
    from homeassistant.exceptions import HomeAssistantError
    from homeassistant.helpers import device_registry as dr
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_BASE_PHASE,
        CONF_DAILY_MAX_SECONDS,
        CONF_DAY_TEMP_HIGH_C,
        CONF_DAY_TEMP_LOW_C,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_MAX_ROOM_TEMP_C,
        CONF_MIN_ROOM_TEMP_C,
        CONF_PULSE_SECONDS,
        CONF_RECIPE_NAME,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        SUBENTRY_TYPE_PHASE_RECIPE,
    )
    from custom_components.kraut_control.coordinator.config import (
        compute_clamped_lung_room_update,
        profile_from_recipe_subentry,
    )
    from custom_components.kraut_control.coordinator.irrigation import (
        rollover_daily_budget_if_needed,
    )
    from custom_components.kraut_control.engine import (
        GrowthPhase,
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
        OperatingMode,
    )
    from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T22:05:00+00:00")  # Dark period when lights_on=06:00 (12/12)

    # Register services (including controllable failure flags)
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

    async def _srv_number(_call: ServiceCall) -> None:
        return None

    async def _srv_fan(_call: ServiceCall) -> None:
        return None

    hass.services.async_register("switch", "turn_on", _srv_switch)
    hass.services.async_register("switch", "turn_off", _srv_switch)
    hass.services.async_register("climate", "set_hvac_mode", _srv_climate)
    hass.services.async_register("climate", "set_temperature", _srv_climate)
    hass.services.async_register("select", "select_option", _srv_select)
    hass.services.async_register("number", "set_value", _srv_number)
    hass.services.async_register("fan", "turn_on", _srv_fan)
    hass.services.async_register("fan", "turn_off", _srv_fan)
    hass.services.async_register("fan", "set_percentage", _srv_fan)

    # Set up UIS grow light behind a power switch (XB-03)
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
    # Climate starts UNAVAILABLE for Tent A cold-boot test (R4-05)
    hass.states.async_set("climate.r4_trv", "unavailable")

    entry_a = MockConfigEntry(
        domain=DOMAIN,
        title="R4 Tent A",
        unique_id="r4_tent_a",
        data={
            CONF_NAME: "R4 Tent A",
            CONF_TEMP_SENSORS: ["sensor.r4_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.r4_h"],
            CONF_GROW_LIGHT: "number.r4_light_on_power",
            CONF_GROW_LIGHT_POWER_SWITCH: "switch.r4_light_relay",
            CONF_EXHAUST_FAN: "fan.r4_exh",
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_OPERATING_MODE: "autopilot",
        },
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
                "data": MappingProxyType(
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
                ),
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
    coord_a.startup_grace._started_monotonic = -1000.0
    domain_arbiter = LungRoomDomainCoordinator.async_get(hass)

    # R4-05: Now climate.r4_trv boots as heat-only BEFORE Tent B registers with IDENTICAL config!
    hass.states.async_set(
        "climate.r4_trv",
        "off",
        {"hvac_modes": ["off", "heat"], "supported_features": 1, "temperature": 20.0},
    )
    entry_b = MockConfigEntry(
        domain=DOMAIN,
        title="R4 Tent B",
        unique_id="r4_tent_b",
        data={
            CONF_NAME: "R4 Tent B",
            CONF_TEMP_SENSORS: ["sensor.r4_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.r4_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_OPERATING_MODE: "standby",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "R4 Shared Room",
                "unique_id": "r4_shared_room_b",
                "data": MappingProxyType(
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
                ),
            }
        ],
    )
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id) is True
    await hass.async_block_till_done()
    assert domain_arbiter.has_config_mismatch(coord_a.room_key) is False

    # Re-register mock service handlers after platform setups load built-in HA domains
    hass.services.async_register("switch", "turn_on", _srv_switch)
    hass.services.async_register("switch", "turn_off", _srv_switch)
    hass.services.async_register("climate", "set_hvac_mode", _srv_climate)
    hass.services.async_register("climate", "set_temperature", _srv_climate)
    hass.services.async_register("select", "select_option", _srv_select)
    hass.services.async_register("number", "set_value", _srv_number)
    hass.services.async_register("fan", "turn_on", _srv_fan)
    hass.services.async_register("fan", "turn_off", _srv_fan)
    hass.services.async_register("fan", "set_percentage", _srv_fan)

    # R4-08 (XB-03): SwitchedDimmerAdapter wrapping UIS light reports controller_mode_conflict!
    await coord_a.async_refresh()
    assert "controller_mode_conflict" in coord_a.data.device_fault_reasons
    assert "select.r4_light_active_mode" in coord_a.data.device_fault_entities

    # R4-02 (XB-01): inspection_light_until is cleared immediately during guarded dark period!
    coord_a.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(minutes=8)
    await coord_a.async_refresh()
    assert coord_a.stored_state.inspection_light_until is None

    # R4-03 (XB-02): Backward NTP midnight jump does NOT reset daily_runtime_seconds,
    # while Clear Lockout DOES reset daily_runtime_seconds specifically for LOCKED_DAILY_CAP!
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
    # so the next tick does NOT immediately re-lock!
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

    # R4-06a: P1 emergency dispatch clears manual hold and immediately syncs stored_state.manual_holds
    future_hold = dt_util.utcnow() + timedelta(minutes=25)
    coord_a.override_tracker._holds_until_utc["fan.r4_exh"] = future_hold
    coord_a.stored_state.manual_holds["fan.r4_exh"] = future_hold
    hass.states.async_set("sensor.r4_t", "34.0")  # P1 high_temp_override on exhaust!
    await coord_a.async_refresh()
    assert "fan.r4_exh" not in coord_a.override_tracker.active_holds()
    assert "fan.r4_exh" not in coord_a.stored_state.manual_holds

    # R4-06c: Lung-Room commands dispatch P1 mold breach BEFORE P3 climate
    hass.states.async_set("sensor.r4_t", "17.0")  # Cold tent -> P3 room heat demand
    hass.states.async_set("sensor.r4_rt", "16.0")  # Cold room -> P3 room heat demand
    hass.states.async_set("sensor.r4_rh", "75.0")  # P1 room_mold_breach dehumidify + KWL!
    room_call_order.clear()
    await coord_a.async_refresh()
    dehum_idx = next(i for i, c in enumerate(room_call_order) if "switch.r4_dehum" in c)
    clim_idx = next(i for i, c in enumerate(room_call_order) if "climate.r4_trv" in c)
    assert dehum_idx < clim_idx

    # R4-06b: Transient KWL standby failure leaves was_standby=False so next tick retries!
    fail_standby["flag"] = True
    await coord_a.async_set_operating_mode(OperatingMode.STANDBY)
    room_rt = domain_arbiter._rooms[coord_a.room_key]
    assert room_rt.was_standby is False
    fail_standby["flag"] = False
    room_call_order.clear()
    await coord_a.async_refresh()
    assert room_rt.was_standby is True
    assert any("select.r4_hrv" in c for c in room_call_order)

    # R4-08b: Irrigation dispatch clears _pending_hold_release_log
    await coord_a.async_set_operating_mode(OperatingMode.AUTOPILOT)
    coord_a._pending_hold_release_log.add("switch.r4_pump")
    await coord_a.async_water_zone_now(zone_sub.subentry_id)
    assert "switch.r4_pump" not in coord_a._pending_hold_release_log

    # R4-08c: Manual override on Lung-Room actuator triggers immediate member refresh callback
    room_rt.override_tracker._started_monotonic = -1000.0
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

    # R4-07: Interval wakeup > 30s does NOT arm a useless 24h pulse timer
    coord_a.stored_state.irrigation_zones[zone_sub.subentry_id] = IrrigationZonePersistentState(
        last_completed_watering_at=dt_util.utcnow()
    )
    await coord_a.async_refresh()
    assert coord_a._unsub_pulse_timer is None

    # R4-01: Concurrent async_water_zone_now during an in-flight tick waits for _tick_lock
    assert hasattr(room_rt, "lock") and isinstance(room_rt.lock, asyncio.Lock)
    gate = asyncio.Event()
    in_tick = asyncio.Event()
    orig_exec = coord_a._async_execute_tick

    async def _slow_tick():
        in_tick.set()
        await gate.wait()
        return await orig_exec()

    with patch.object(coord_a, "_async_execute_tick", side_effect=_slow_tick):
        tick_task = asyncio.create_task(coord_a._async_update_data())
        await in_tick.wait()
        water_task = asyncio.create_task(coord_a.async_water_zone_now(zone_sub.subentry_id))
        await asyncio.sleep(0)
        # While tick holds _tick_lock, water_task must NOT have mutated stored_state yet!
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

    # R4-09: Non-finite durations, inverted recipe bands, boundary temp clamping, bad recipe phase
    await coord_a.async_start_maintenance_pause(minutes=float("inf"))
    assert coord_a.stored_state.maintenance_pause_until is not None
    await coord_a.async_set_actuator_exclusion(
        "fan.r4_exh", excluded=True, duration_minutes=float("nan")
    )
    assert "fan.r4_exh" in coord_a.stored_state.excluded_actuators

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

    # R4-05b: Unloading conflicting Tent 1 reconciles room hardware to surviving Tent 2's config
    from homeassistant.config_entries import ConfigSubentry

    from custom_components.kraut_control.adapters import ManualOverrideTracker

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


async def test_r16_multi_tent_shared_lung_room_override_survives_reload(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """R16-05 E2E: Multi-tent shared Lung Room + active manual overrides survive entry reload."""
    from homeassistant.core import Context
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.frontend import build_dashboard_config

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

    entry_a = MockConfigEntry(
        domain=DOMAIN,
        title="Tent Reload A",
        data={
            CONF_NAME: "Tent Reload A",
            CONF_TEMP_SENSORS: ["sensor.rl_ta"],
            CONF_HUMIDITY_SENSORS: ["sensor.rl_ha"],
            CONF_INITIAL_PHASE: "late_flower",
            CONF_EXHAUST_FAN: "fan.rl_exh_a",
            CONF_OPERATING_MODE: "autopilot",
        },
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
    entry_b = MockConfigEntry(
        domain=DOMAIN,
        title="Tent Reload B",
        data={
            CONF_NAME: "Tent Reload B",
            CONF_TEMP_SENSORS: ["sensor.rl_tb"],
            CONF_HUMIDITY_SENSORS: ["sensor.rl_hb"],
            CONF_INITIAL_PHASE: "early_veg",
            CONF_EXHAUST_FAN: "fan.rl_exh_b",
            CONF_OPERATING_MODE: "autopilot",
        },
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
    domain_arbiter = coord_a._domain_arbiter
    room_rt = domain_arbiter._rooms[room_key]
    assert room_rt.registered_entries == {entry_a.entry_id, entry_b.entry_id}
    assert set(room_rt.member_refresh_callbacks) == {entry_a.entry_id, entry_b.entry_id}

    # Advance past 90s startup grace & echo windows, then apply real user manual overrides
    freezer.tick(timedelta(minutes=2))
    coord_a.override_tracker._started_monotonic = -1000.0
    coord_a.override_tracker._pending_echo_by_entity.clear()
    room_rt.override_tracker._started_monotonic = -1000.0
    room_rt.override_tracker._pending_echo_by_entity.clear()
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
    # 1) Tent A manual override persisted and restored across reload
    assert coord_a_reloaded.override_tracker.is_on_hold("fan.rl_exh_a") is True
    # 2) Shared Lung Room stays registered with exact member set & intact room override
    room_rt_after = domain_arbiter._rooms[room_key]
    assert room_rt_after.registered_entries == {entry_a.entry_id, entry_b.entry_id}
    assert set(room_rt_after.member_refresh_callbacks) == {entry_a.entry_id, entry_b.entry_id}
    assert room_rt_after.override_tracker.is_on_hold("switch.rl_room_dehum") is True
    # 3) Sibling Tent B continues arbitrating cleanly after Tent A reload & sees room hold
    await coord_b.async_refresh()
    assert coord_b.data is not None
    assert coord_b.data.room_arbitration is not None
    assert "switch.rl_room_dehum" in coord_b.data.room_manual_holds
    # 4) Dashboard still lists both growboxes & the shared Lung Room view
    dash = build_dashboard_config(hass)
    view_titles = {v.get("title") for v in dash["views"]}
    assert "Tent Reload A" in view_titles
    assert "Tent Reload B" in view_titles

    # 5) Cleanly unloading both entries tears down the shared Lung Room runtime
    assert await hass.config_entries.async_unload(entry_a.entry_id) is True
    assert room_key in domain_arbiter._rooms
    assert domain_arbiter._rooms[room_key].registered_entries == {entry_b.entry_id}
    assert await hass.config_entries.async_unload(entry_b.entry_id) is True
    assert room_key not in domain_arbiter._rooms
