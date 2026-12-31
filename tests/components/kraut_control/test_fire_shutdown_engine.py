"""Unit tests for P0 fire/smoke/heat detector shutdown: models, persistence, flows, engine, and adapters."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import pytest
from homeassistant.components.climate import (
    ClimateEntityFeature,
    HVACMode,
)
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.adapters.climate import ClimateActuatorAdapter
from custom_components.kraut_control.adapters.entities import SelectActuatorAdapter
from custom_components.kraut_control.adapters.override import (
    ManualOverrideTracker,
    StartupGraceTracker,
)
from custom_components.kraut_control.bindings import (
    ENTITY_BINDING_DOMAINS,
    collect_referenced_sensor_entities,
)
from custom_components.kraut_control.const import (
    CONF_FIRE_DETECTORS,
    CONF_LEAK_SENSOR,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    STORAGE_MINOR_VERSION,
    STORAGE_VERSION,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    FireShutdownLatch,
    GeneticsType,
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    PriorityTier,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_irrigation_zone,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.photoperiod import PhotoperiodWindow
from custom_components.kraut_control.engine.tick_status import (
    HeadlineSignals,
    resolve_headline_status,
)
from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator
from custom_components.kraut_control.persistence.codec import (
    deserialize_stored_state,
    serialize_stored_state,
)
from custom_components.kraut_control.persistence.store import (
    KrautControlStore,
    StoredGrowboxState,
)
from custom_components.kraut_control.telemetry import (
    fuse_growbox_raw_inputs,
    fuse_lung_room_raw_inputs,
    read_fire_detectors,
    read_growbox_raw_inputs,
    read_lung_room_raw_inputs,
)
from tools.simulate_climate import (
    FireAlarmWindow,
    SimulationSummary,
    _print_summary_and_check,
    run_scenario,
)

from ._helpers import make_growbox_entry

_NOW = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def _lung_sub(data: dict[str, object]) -> list[dict[str, object]]:
    """Build a ``subentries_data`` list containing one Lung-Room subentry."""
    room_name = str(data.get(CONF_ROOM_NAME, "Lung Room"))
    return [
        {
            "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
            "title": room_name,
            "data": data,
            "unique_id": f"{SUBENTRY_TYPE_LUNG_ROOM}:{room_name.lower().replace(' ', '_')}",
        }
    ]


def _all_tent_actuators() -> tuple[ActuatorStateSnapshot, ...]:
    """Build snapshots covering every ActuatorRole including multiple circulation fans and a cover."""
    return (
        ActuatorStateSnapshot("light.tent", ActuatorRole.GROW_LIGHT, True, 80.0),
        ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 65.0),
        ActuatorStateSnapshot("fan.circ_1", ActuatorRole.CIRCULATION_FAN, True, 50.0),
        ActuatorStateSnapshot("fan.circ_2", ActuatorRole.CIRCULATION_FAN, True, 40.0),
        ActuatorStateSnapshot("switch.heater", ActuatorRole.HEATER, True),
        ActuatorStateSnapshot("climate.cooler", ActuatorRole.COOLER, True, 21.0),
        ActuatorStateSnapshot("humidifier.tent", ActuatorRole.HUMIDIFIER, True, 60.0),
        ActuatorStateSnapshot("humidifier.dehum", ActuatorRole.DEHUMIDIFIER, True, 45.0),
        ActuatorStateSnapshot("valve.zone1", ActuatorRole.IRRIGATION_VALVE, True),
        ActuatorStateSnapshot("fan.room_vent", ActuatorRole.ROOM_VENTILATION, True, 55.0),
        ActuatorStateSnapshot("cover.shutter", ActuatorRole.SHADING_COVER, True, 85.0),
    )


def _make_snapshot(
    *,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    local_time: time = time(12, 0),
    grow_temp_c: float | None = 24.5,
    grow_rh_pct: float | None = 50.0,
    grow_fire_on: bool = False,
    grow_fire_ids: tuple[str, ...] = (),
    lung_fire_on: bool = False,
    lung_fire_ids: tuple[str, ...] = (),
    leak_detected: bool = False,
    fire_latch: FireShutdownLatch | None = None,
    actuators: tuple[ActuatorStateSnapshot, ...] | None = None,
    maintenance_pause_until: datetime | None = None,
    inspection_light_until: datetime | None = None,
    now_utc: datetime = _NOW,
) -> TickSnapshot:
    targets = resolve_effective_targets(phase, genetics=GeneticsType.PHOTOPERIOD)
    return TickSnapshot(
        now_utc=now_utc,
        local_time=local_time,
        operating_mode=operating_mode,
        targets=targets,
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=grow_temp_c,
            relative_humidity_pct=grow_rh_pct,
            leak_detected=leak_detected,
            fire_alarm_active=grow_fire_on,
            fire_alarm_entity_ids=grow_fire_ids,
            fire_detectors_configured=bool(grow_fire_ids or grow_fire_on),
            thermal_temperature_c=grow_temp_c,
        ),
        lung_room=ZoneEnvironment(
            zone=ZoneKind.LUNG_ROOM,
            temperature_c=21.0,
            relative_humidity_pct=48.0,
            fire_alarm_active=lung_fire_on,
            fire_alarm_entity_ids=lung_fire_ids,
            fire_detectors_configured=bool(lung_fire_ids or lung_fire_on),
        ),
        actuators=_all_tent_actuators() if actuators is None else actuators,
        config=ControllerConfig(lights_on_time=time(6, 0)),
        maintenance_pause_until=maintenance_pause_until,
        inspection_light_until=inspection_light_until,
        fire_shutdown_latch=fire_latch,
    )


async def test_fire_shutdown_codec_roundtrip_and_v1_3_migration(hass: HomeAssistant) -> None:
    """Verify v1.4 fire_shutdown codec round-trip, v1.3 fallback, and corrupt-payload safety."""
    assert (STORAGE_VERSION, STORAGE_MINOR_VERSION) == (1, 6)
    assert (CONFIG_ENTRY_VERSION, CONFIG_ENTRY_MINOR_VERSION) == (1, 2)

    store = KrautControlStore(hass, "fire_codec_entry")
    latch = FireShutdownLatch(
        active=True,
        triggered_at_utc=_NOW,
        triggered_by_entities=(
            "binary_sensor.tent_smoke",
            "BINARY_SENSOR.TENT_SMOKE",
            "  ",
            "binary_sensor.room_heat",
        ),
        origin_zone="sibling_growbox",
        source_growbox_id="entry_a",
        room_key="basement",
    )
    state = StoredGrowboxState(fire_shutdown=latch)
    await store.async_save(state)
    loaded = await store.async_load()
    assert loaded.fire_shutdown == FireShutdownLatch(
        active=True,
        triggered_at_utc=_NOW,
        triggered_by_entities=("binary_sensor.tent_smoke", "binary_sensor.room_heat"),
        origin_zone="sibling_growbox",
        source_growbox_id="entry_a",
        room_key="basement",
    )

    # Inactive latch serializes cleanly to None.
    inactive_encoded = serialize_stored_state(
        StoredGrowboxState(fire_shutdown=FireShutdownLatch(active=False, origin_zone="growbox"))
    )
    assert inactive_encoded["fire_shutdown"] is None

    # Loading a v1.3 store payload without fire_shutdown defaults safely to None.
    v1_3_raw = {"active_phase": "early_flower", "operating_mode": "autopilot"}
    decoded_v1_3 = deserialize_stored_state(StoredGrowboxState, v1_3_raw)
    assert decoded_v1_3.fire_shutdown is None

    # Malformed fire_shutdown payloads and non-persisted LOCKED_FIRE zone status sanitize cleanly.
    for bad_payload in ("bad", 42, {"active": False}, {"active": "true"}):
        res = deserialize_stored_state(StoredGrowboxState, {"fire_shutdown": bad_payload})
        assert res.fire_shutdown is None

    sanitized = deserialize_stored_state(
        StoredGrowboxState,
        {
            "fire_shutdown": {
                "active": True,
                "triggered_at_utc": "not-a-timestamp",
                "triggered_by_entities": "not-a-list",
                "origin_zone": "mars",
                "source_growbox_id": "   ",
                "room_key": "",
            },
            "irrigation_zones": {
                "z1": {"locked_status": IrrigationZoneStatus.LOCKED_FIRE.value},
            },
        },
    )
    assert sanitized.fire_shutdown == FireShutdownLatch(
        active=True,
        triggered_at_utc=None,
        triggered_by_entities=(),
        origin_zone=None,
        source_growbox_id=None,
        room_key=None,
    )
    assert sanitized.irrigation_zones["z1"].locked_status is None


async def test_config_entry_migration_1_1_to_1_2(hass: HomeAssistant) -> None:
    """Verify v1.1 config entries migrate cleanly and idempotently to v1.2."""
    hass.states.async_set("sensor.m12_t", "24.0", {"device_class": "temperature"})
    hass.states.async_set("sensor.m12_h", "50.0", {"device_class": "humidity"})
    entry = make_growbox_entry(
        name="Migrate 1.1 Tent",
        unique_id="migrate_1_1_tent",
        temp_sensors=("sensor.m12_t",),
        humidity_sensors=("sensor.m12_h",),
        version=CONFIG_ENTRY_VERSION,
        minor_version=1,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    assert entry.minor_version == 2


def test_read_fire_detectors_and_zone_telemetry_wiring(hass: HomeAssistant) -> None:
    """Verify fire detector reading never alarms on unavailable/unknown/missing sensors."""
    hass.states.async_set("binary_sensor.smoke_ok", STATE_OFF, {"device_class": "smoke"})
    hass.states.async_set("binary_sensor.smoke_alarm", STATE_ON, {"device_class": "smoke"})
    hass.states.async_set("binary_sensor.smoke_group", STATE_ON)  # HA Group helper without class
    hass.states.async_set("binary_sensor.smoke_unavail", STATE_UNAVAILABLE)
    hass.states.async_set("binary_sensor.smoke_unknown", STATE_UNKNOWN)

    # Unavailable / unknown / missing NEVER trigger fire alarm.
    on, active_ids, unavail_ids = read_fire_detectors(
        hass,
        [
            "binary_sensor.smoke_ok",
            "binary_sensor.smoke_unavail",
            "binary_sensor.smoke_unknown",
            "binary_sensor.smoke_missing",
        ],
    )
    assert on is False
    assert active_ids == ()
    assert unavail_ids == (
        "binary_sensor.smoke_unavail",
        "binary_sensor.smoke_unknown",
        "binary_sensor.smoke_missing",
    )

    # Live ON sensors (including HA Group helper without device_class) deduplicate cleanly.
    on2, active_ids2, unavail_ids2 = read_fire_detectors(
        hass,
        [
            "binary_sensor.smoke_alarm",
            "BINARY_SENSOR.SMOKE_ALARM",
            "binary_sensor.smoke_group",
            "binary_sensor.smoke_unavail",
        ],
    )
    assert on2 is True
    assert active_ids2 == ("binary_sensor.smoke_alarm", "binary_sensor.smoke_group")
    assert unavail_ids2 == ("binary_sensor.smoke_unavail",)

    # Growbox and Lung-Room telemetry readers populate ZoneEnvironment fire fields.
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "50.0")
    raw_gb = read_growbox_raw_inputs(
        hass,
        data={"temp_sensors": ["sensor.t1"], "humidity_sensors": ["sensor.h1"]},
        options={CONF_FIRE_DETECTORS: ["binary_sensor.smoke_alarm", "binary_sensor.smoke_unavail"]},
        now_utc=_NOW,
    )
    assert raw_gb.fire_alarm_active is True
    assert raw_gb.fire_alarm_entity_ids == ("binary_sensor.smoke_alarm",)
    assert raw_gb.fire_detectors_configured is True
    assert raw_gb.fire_unavailable_entity_ids == ("binary_sensor.smoke_unavail",)

    gb_env, _, _ = fuse_growbox_raw_inputs(
        read_growbox_raw_inputs(
            hass,
            data={"temp_sensors": ["sensor.t1"], "humidity_sensors": ["sensor.h1"]},
            options={CONF_FIRE_DETECTORS: ["binary_sensor.smoke_alarm"]},
            now_utc=_NOW,
        ),
        is_lights_on=True,
        minutes_into_period=60.0,
    )
    assert gb_env.fire_alarm_active is True
    assert gb_env.fire_alarm_entity_ids == ("binary_sensor.smoke_alarm",)
    assert gb_env.fire_detectors_configured is True

    entry = make_growbox_entry(
        name="Fire Telemetry Tent",
        subentries_data=_lung_sub(
            {
                CONF_ROOM_NAME: "Basement",
                CONF_ROOM_TEMP_SENSORS: ["sensor.t1"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.h1"],
                CONF_ROOM_FIRE_DETECTORS: [
                    "binary_sensor.smoke_group",
                    "binary_sensor.smoke_unknown",
                ],
            }
        ),
    )
    lung_sub = next(iter(entry.subentries.values()))
    raw_lr = read_lung_room_raw_inputs(hass, lung_sub, now_utc=_NOW)
    assert raw_lr.fire_alarm_active is True
    assert raw_lr.fire_alarm_entity_ids == ("binary_sensor.smoke_group",)
    assert raw_lr.fire_detectors_configured is True
    assert raw_lr.fire_unavailable_entity_ids == ("binary_sensor.smoke_unknown",)

    lr_env, _, _ = fuse_lung_room_raw_inputs(raw_lr)
    assert lr_env.fire_alarm_active is True
    assert lr_env.fire_alarm_entity_ids == ("binary_sensor.smoke_group",)
    assert lr_env.fire_detectors_configured is True


def test_bindings_collect_fire_detectors_and_room_signature(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify bindings, sensor reference collection, and shared room signature conflict detection."""
    assert ENTITY_BINDING_DOMAINS[CONF_FIRE_DETECTORS] == ("binary_sensor",)
    assert ENTITY_BINDING_DOMAINS[CONF_ROOM_FIRE_DETECTORS] == ("binary_sensor",)

    entry = make_growbox_entry(
        name="Bindings Tent",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke", "binary_sensor.tent_heat"]},
        subentries_data=_lung_sub(
            {
                CONF_ROOM_NAME: "Basement",
                CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                CONF_ROOM_FIRE_DETECTORS: ["binary_sensor.room_smoke"],
            }
        ),
    )
    refs = collect_referenced_sensor_entities(entry, include_optional_auxiliary=False)
    assert {
        "binary_sensor.tent_smoke",
        "binary_sensor.tent_heat",
        "binary_sensor.room_smoke",
    } <= refs

    # _RoomConfigSignature detects mismatched room_fire_detectors across sharing growboxes
    # and ignores invalid/non-binary_sensor or scalar values safely.
    entry_a = make_growbox_entry(
        entry_id="tent_a",
        name="Tent A",
        subentries_data=_lung_sub(
            {
                CONF_ROOM_NAME: "Shared Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                CONF_ROOM_FIRE_DETECTORS: ["binary_sensor.room_smoke_1", "sensor.wrong_domain"],
            }
        ),
    )
    entry_b = make_growbox_entry(
        entry_id="tent_b",
        name="Tent B",
        subentries_data=_lung_sub(
            {
                CONF_ROOM_NAME: "Shared Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                CONF_ROOM_FIRE_DETECTORS: ["binary_sensor.room_smoke_2"],
            }
        ),
    )
    entry_c = make_growbox_entry(
        entry_id="tent_c",
        name="Tent C",
        subentries_data=_lung_sub(
            {
                CONF_ROOM_NAME: "Scalar Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                CONF_ROOM_FIRE_DETECTORS: "binary_sensor.not_a_list",
            }
        ),
    )
    grace = StartupGraceTracker(hass)
    tracker = ManualOverrideTracker(hass, startup_grace=grace)
    arbiter = LungRoomDomainCoordinator(hass, startup_grace=grace)

    sub_a = next(iter(entry_a.subentries.values()))
    sub_b = next(iter(entry_b.subentries.values()))
    sub_c = next(iter(entry_c.subentries.values()))
    with caplog.at_level("WARNING"):
        caplog.clear()
        arbiter.register_growbox_room("tent_a", sub_a, tracker)
        assert "Ignoring invalid room_fire_detectors entity 'sensor.wrong_domain'" in caplog.text
        caplog.clear()
        arbiter.register_growbox_room("tent_b", sub_b, tracker)
        assert "conflicting subentry configurations" in caplog.text
        arbiter.register_growbox_room("tent_c", sub_c, tracker)


async def test_options_and_lung_room_subentry_fire_detector_flows(hass: HomeAssistant) -> None:
    """Verify OptionsFlow and Lung-Room SubentryFlow add/edit/clear and sibling sync."""
    hass.states.async_set("sensor.f_t", "24.0")
    hass.states.async_set("sensor.f_h", "50.0")
    hass.states.async_set("binary_sensor.smoke_tent", STATE_OFF)
    hass.states.async_set("binary_sensor.smoke_tent_2", STATE_OFF)
    hass.states.async_set("binary_sensor.smoke_room", STATE_OFF)
    hass.states.async_set("binary_sensor.smoke_room_2", STATE_OFF)

    entry = make_growbox_entry(
        name="Flow Tent A",
        unique_id="flow_tent_a",
        temp_sensors=("sensor.f_t",),
        humidity_sensors=("sensor.f_h",),
        subentries_data=_lung_sub(
            {
                CONF_ROOM_NAME: "Utility Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.f_t"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.f_h"],
            }
        ),
    )
    sibling = make_growbox_entry(
        name="Flow Tent B",
        unique_id="flow_tent_b",
        temp_sensors=("sensor.f_t",),
        humidity_sensors=("sensor.f_h",),
        subentries_data=_lung_sub(
            {
                CONF_ROOM_NAME: "Utility Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.f_t"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.f_h"],
            }
        ),
    )
    entry.add_to_hass(hass)
    sibling.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    if sibling.state is ConfigEntryState.NOT_LOADED:
        await hass.config_entries.async_setup(sibling.entry_id)
    await hass.async_block_till_done()

    # 1) OptionsFlow: set deduplicated fire_detectors, then clear back to empty.
    opt_init = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        opt_init["flow_id"],
        {"next_step_id": "auxiliary_sensors"},
    )
    assert opt_aux["type"] is FlowResultType.FORM
    opt_saved = await hass.config_entries.options.async_configure(
        opt_aux["flow_id"],
        {
            CONF_LEAK_SENSOR: "binary_sensor.smoke_tent",
            CONF_FIRE_DETECTORS: [
                "binary_sensor.smoke_tent",
                "BINARY_SENSOR.SMOKE_TENT",
                "binary_sensor.smoke_tent_2",
            ],
        },
    )
    assert opt_saved["type"] is FlowResultType.CREATE_ENTRY
    assert entry.options[CONF_FIRE_DETECTORS] == [
        "binary_sensor.smoke_tent",
        "binary_sensor.smoke_tent_2",
    ]

    # Bare string input also normalizes cleanly; empty list strips the key.
    opt_init2 = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux2 = await hass.config_entries.options.async_configure(
        opt_init2["flow_id"],
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_saved2 = await hass.config_entries.options.async_configure(
        opt_aux2["flow_id"],
        {CONF_FIRE_DETECTORS: []},
    )
    assert opt_saved2["type"] is FlowResultType.CREATE_ENTRY
    assert CONF_FIRE_DETECTORS not in entry.options

    # 2) Lung-Room Subentry reconfigure: add room_fire_detectors -> mirrored to sibling.
    sub_a = next(iter(entry.subentries.values()))
    reconf = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": "reconfigure", "subentry_id": sub_a.subentry_id},
    )
    assert reconf["type"] is FlowResultType.FORM
    reconf_done = await hass.config_entries.subentries.async_configure(
        reconf["flow_id"],
        {
            CONF_ROOM_NAME: "Utility Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.f_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.f_h"],
            CONF_ROOM_FIRE_DETECTORS: [
                "binary_sensor.smoke_room",
                "BINARY_SENSOR.SMOKE_ROOM",
                "binary_sensor.smoke_room_2",
            ],
        },
    )
    assert reconf_done["type"] is FlowResultType.ABORT
    updated_sub_a = entry.subentries[sub_a.subentry_id]
    updated_sub_b = next(iter(sibling.subentries.values()))
    expected_room_detectors = ["binary_sensor.smoke_room", "binary_sensor.smoke_room_2"]
    assert updated_sub_a.data[CONF_ROOM_FIRE_DETECTORS] == expected_room_detectors
    assert updated_sub_b.data[CONF_ROOM_FIRE_DETECTORS] == expected_room_detectors

    # Clearing room_fire_detectors removes the key from both siblings.
    reconf2 = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": "reconfigure", "subentry_id": sub_a.subentry_id},
    )
    reconf2_done = await hass.config_entries.subentries.async_configure(
        reconf2["flow_id"],
        {
            CONF_ROOM_NAME: "Utility Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.f_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.f_h"],
            CONF_ROOM_FIRE_DETECTORS: [],
        },
    )
    assert reconf2_done["type"] is FlowResultType.ABORT
    assert CONF_ROOM_FIRE_DETECTORS not in entry.subentries[sub_a.subentry_id].data
    assert CONF_ROOM_FIRE_DETECTORS not in next(iter(sibling.subentries.values())).data


@pytest.mark.parametrize(
    ("operating_mode", "phase"),
    [
        (OperatingMode.AUTOPILOT, GrowthPhase.EARLY_FLOWER),
        (OperatingMode.MANUAL, GrowthPhase.LATE_FLOWER),
        (OperatingMode.ADVISOR, GrowthPhase.EARLY_VEG),
        (OperatingMode.STANDBY, GrowthPhase.LATE_VEG),
        (OperatingMode.AUTOPILOT, GrowthPhase.CURING),
        (OperatingMode.AUTOPILOT, GrowthPhase.DRYING),
    ],
)
def test_engine_fire_shutdown_overrides_all_modes_and_shuts_down_every_load(
    operating_mode: OperatingMode,
    phase: GrowthPhase,
) -> None:
    """Verify P0 fire shutdown overrides every OperatingMode/phase and holds SHADING_COVER."""
    snap = _make_snapshot(
        operating_mode=operating_mode,
        phase=phase,
        grow_fire_on=True,
        grow_fire_ids=("binary_sensor.tent_smoke",),
        maintenance_pause_until=_NOW + timedelta(minutes=20),
        inspection_light_until=_NOW + timedelta(minutes=10),
    )
    res = evaluate_tick(snap, growbox_id="tent_1")

    assert res.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert res.reason_key == "emergency_fire_shutdown"
    assert res.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert res.fire_shutdown_latch == FireShutdownLatch(
        active=True,
        triggered_at_utc=_NOW,
        triggered_by_entities=("binary_sensor.tent_smoke",),
        origin_zone="growbox",
        source_growbox_id="tent_1",
        room_key=None,
    )
    assert any(
        ev.code == "emergency_fire_shutdown"
        and ev.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        for ev in res.safety_events
    )
    assert res.lung_room_demand is not None
    assert res.lung_room_demand.fire_shutdown_active is True
    assert res.lung_room_demand.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # Every non-cover actuator (including both circulation fans) gets P0 OFF; cover is omitted.
    by_id = {cmd.actuator_id: cmd for cmd in res.commands}
    assert "cover.shutter" not in by_id
    expected_ids = {
        "light.tent",
        "fan.exhaust",
        "fan.circ_1",
        "fan.circ_2",
        "switch.heater",
        "climate.cooler",
        "humidifier.tent",
        "humidifier.dehum",
        "valve.zone1",
        "fan.room_vent",
    }
    assert set(by_id) == expected_ids
    for cmd in res.commands:
        assert cmd.turn_on is False
        assert cmd.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        assert cmd.reason_key == "emergency_fire_shutdown"
        assert cmd.allow_full_off is True
    assert by_id["light.tent"].level_pct == 0.0
    assert by_id["fan.exhaust"].level_pct == 0.0
    assert by_id["fan.circ_1"].level_pct == 0.0
    assert by_id["valve.zone1"].level_pct == 0.0
    assert by_id["switch.heater"].level_pct is None
    assert by_id["climate.cooler"].level_pct is None

    # Advisor mode still dispatches all P0 OFF commands AND provides a recommendation string.
    if operating_mode is OperatingMode.ADVISOR:
        assert res.advisor_recommendation is not None
        assert "emergency_fire_shutdown" in res.advisor_recommendation
    else:
        assert res.advisor_recommendation is None

    # Action hints stay empty during P0 fire shutdown.
    assert res.action_hints == ()


def test_engine_fire_latch_accumulation_persistence_and_precedence() -> None:
    """Verify fire latch never auto-clears, accumulates detectors, and outranks thermal + leak."""
    t0 = _NOW
    t1 = _NOW + timedelta(seconds=30)
    t2 = _NOW + timedelta(seconds=60)

    # 1) Simultaneous fire + 46 °C critical overheat + floor water leak: fire wins!
    snap_hot = _make_snapshot(
        grow_temp_c=46.0,
        leak_detected=True,
        lung_fire_on=True,
        lung_fire_ids=("binary_sensor.room_smoke",),
        now_utc=t0,
    )
    res_hot = evaluate_tick(snap_hot, growbox_id="tent_a")
    assert res_hot.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert res_hot.fire_shutdown_latch == FireShutdownLatch(
        active=True,
        triggered_at_utc=t0,
        triggered_by_entities=("binary_sensor.room_smoke",),
        origin_zone="lung_room",
        source_growbox_id=None,
    )
    # Exhaust and cooler MUST be commanded OFF (never 100% thermal purge during a fire).
    cmds_hot = {c.actuator_id: c for c in res_hot.commands}
    assert cmds_hot["fan.exhaust"].turn_on is False
    assert cmds_hot["fan.exhaust"].level_pct == 0.0
    assert cmds_hot["climate.cooler"].turn_on is False
    assert cmds_hot["light.tent"].turn_on is False

    # 2) Second detector trips later: earliest timestamp & origin preserved, entities unioned.
    snap_second = _make_snapshot(
        grow_fire_on=True,
        grow_fire_ids=("binary_sensor.tent_heat", "BINARY_SENSOR.ROOM_SMOKE", " "),
        fire_latch=res_hot.fire_shutdown_latch,
        now_utc=t1,
    )
    res_second = evaluate_tick(snap_second, growbox_id="tent_a")
    assert res_second.fire_shutdown_latch == FireShutdownLatch(
        active=True,
        triggered_at_utc=t0,
        triggered_by_entities=("binary_sensor.room_smoke", "binary_sensor.tent_heat"),
        origin_zone="lung_room",
        source_growbox_id=None,
    )

    # 3) All detectors return OFF: latch MUST remain active until manually cleared.
    snap_cleared = _make_snapshot(
        grow_fire_on=False,
        lung_fire_on=False,
        fire_latch=res_second.fire_shutdown_latch,
        now_utc=t2,
    )
    res_cleared = evaluate_tick(snap_cleared, growbox_id="tent_a")
    assert res_cleared.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert res_cleared.fire_shutdown_latch == res_second.fire_shutdown_latch
    assert all(not c.turn_on for c in res_cleared.commands)

    # 4) Inactive latch object without live alarm runs normal evaluation.
    snap_inactive = _make_snapshot(
        fire_latch=FireShutdownLatch(active=False),
        now_utc=t2,
    )
    res_inactive = evaluate_tick(snap_inactive, growbox_id="tent_a")
    assert res_inactive.status is not ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert res_inactive.fire_shutdown_latch is None

    # 5) Defense in depth: resolve_headline_status ranks fire ahead of leak and thermal shutoff.
    status, reason, prio = resolve_headline_status(
        HeadlineSignals(
            snapshot=snap_hot,
            fire_shutdown_active=True,
            light_thermal_shutoff=True,
            leak_detected=True,
            empty_tank_detected=True,
            manual_inspection_active=False,
            lung_window_open=False,
            in_pre_dark_purge=False,
            want_cooler=False,
            need_cooling=False,
            can_vent_cool=False,
            want_heater=False,
            need_heating=False,
        )
    )
    assert status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert reason == "emergency_fire_shutdown"
    assert prio is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY


def test_arbiter_fire_shutdown_overrides_standby_window_and_holds_covers() -> None:
    """Verify Lung-Room arbiter shuts down all active room loads and holds shading covers."""
    targets = SharedLungRoomTargets(
        ventilation_id="fan.room_supply",
        dehumidifier_id="humidifier.room_dehum",
        humidifier_id="humidifier.room_hum",
        cooler_id="climate.room_hvac",
        heater_id="climate.room_hvac",
        shading_cover_ids=("cover.room_blind_1", "cover.room_blind_2"),
        has_separate_extract_fan=True,
    )
    # Standby + Advisor tents with window open, one carrying fire_shutdown_active=True.
    demands = (
        LungRoomDemand(
            growbox_id="tent_b",
            operating_mode=OperatingMode.STANDBY,
            phase=GrowthPhase.CURING,
            priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
            window_open=True,
        ),
        LungRoomDemand(
            growbox_id="tent_a",
            operating_mode=OperatingMode.ADVISOR,
            phase=GrowthPhase.LATE_FLOWER,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            window_open=True,
            fire_shutdown_active=True,
            reason_key="emergency_fire_shutdown",
        ),
    )
    arb = arbitrate_lung_room(demands, targets)
    assert arb.status is LungRoomStatus.EMERGENCY_FIRE_SHUTDOWN
    assert arb.all_standby is False
    assert arb.winning_growbox_id == "tent_a"
    assert arb.winning_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert arb.window_open_paused is True
    assert arb.transient_ventilation_throttled is False

    by_id = {c.actuator_id: c for c in arb.commands}
    # Shared climate entity is deduplicated; shading covers are intentionally omitted.
    assert set(by_id) == {
        "fan.room_supply",
        "humidifier.room_dehum",
        "humidifier.room_hum",
        "climate.room_hvac",
    }
    vent_cmd = by_id["fan.room_supply"]
    assert vent_cmd.role is ActuatorRole.ROOM_VENTILATION
    assert vent_cmd.turn_on is False
    assert vent_cmd.level_pct == 0.0
    assert vent_cmd.secondary_level_pct == 0.0
    assert vent_cmd.allow_full_off is True
    assert vent_cmd.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert vent_cmd.reason_key == "emergency_fire_shutdown"

    for aid in ("humidifier.room_dehum", "humidifier.room_hum", "climate.room_hvac"):
        assert by_id[aid].turn_on is False
        assert by_id[aid].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        assert by_id[aid].reason_key == "emergency_fire_shutdown"

    # Explicit fire_shutdown_active=True with empty demands still shuts down room loads.
    arb_empty = arbitrate_lung_room(
        (),
        SharedLungRoomTargets(ventilation_id="fan.room_only", has_separate_extract_fan=False),
        fire_shutdown_active=True,
    )
    assert arb_empty.status is LungRoomStatus.EMERGENCY_FIRE_SHUTDOWN
    assert arb_empty.winning_growbox_id is None
    assert len(arb_empty.commands) == 1
    assert arb_empty.commands[0].secondary_level_pct is None


def test_irrigation_fire_lockout_aborts_pulse_and_preserves_independent_lockouts() -> None:
    """Verify LOCKED_FIRE aborts pulses, preserves pre-existing lockouts, and clears on ack."""
    cfg = IrrigationZoneConfig(
        zone_id="z1",
        name="Bed 1",
        actuator_id="valve.z1",
        mode=IrrigationMode.INTERVAL,
    )
    day_window = PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=180.0,
        minutes_until_transition=540.0,
        in_pre_dark_purge=False,
    )

    # 1) Active manual pulse is aborted immediately at P0 and daily runtime is preserved.
    active_state = IrrigationZonePersistentState(
        daily_runtime_seconds=25.0,
        pulse_started_at=_NOW - timedelta(seconds=10),
        pulse_target_seconds=20.0,
        pulse_is_manual=True,
        last_completed_watering_at=_NOW - timedelta(hours=1),
        manual_pulse_requested=True,
    )
    res_fire = evaluate_irrigation_zone(
        now_utc=_NOW,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=day_window,
        config=cfg,
        telemetry=IrrigationZoneTelemetry(fire_shutdown_active=True, actuator_is_on=True),
        state=active_state,
        dt_seconds=10.0,
    )
    assert res_fire.status is IrrigationZoneStatus.LOCKED_FIRE
    assert res_fire.command.turn_on is False
    assert res_fire.command.level_pct == 0.0
    assert res_fire.command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert res_fire.command.reason_key == "emergency_fire_shutdown"
    assert res_fire.state.pulse_started_at is None
    assert res_fire.state.pulse_is_manual is False
    assert res_fire.state.manual_pulse_requested is False
    assert res_fire.state.daily_runtime_seconds == 35.0
    assert res_fire.state.locked_status is None
    assert any(ev.code == "irrigation_fire_lockout" for ev in res_fire.safety_events)

    # Once fire shutdown clears, zone returns cleanly to IDLE without double-reset.
    res_after_ack = evaluate_irrigation_zone(
        now_utc=_NOW + timedelta(seconds=30),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=day_window,
        config=cfg,
        telemetry=IrrigationZoneTelemetry(fire_shutdown_active=False),
        state=res_fire.state,
    )
    assert res_after_ack.status is IrrigationZoneStatus.IDLE

    # 2) Pre-existing LOCKED_LEAK is preserved across fire shutdown and restored on ack.
    leak_state = IrrigationZonePersistentState(locked_status=IrrigationZoneStatus.LOCKED_LEAK)
    res_both = evaluate_irrigation_zone(
        now_utc=_NOW,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=day_window,
        config=cfg,
        telemetry=IrrigationZoneTelemetry(fire_shutdown_active=True, leak_detected=False),
        state=leak_state,
    )
    assert res_both.status is IrrigationZoneStatus.LOCKED_FIRE
    assert res_both.state.locked_status is IrrigationZoneStatus.LOCKED_LEAK

    res_post_fire = evaluate_irrigation_zone(
        now_utc=_NOW + timedelta(seconds=30),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=day_window,
        config=cfg,
        telemetry=IrrigationZoneTelemetry(fire_shutdown_active=False, leak_detected=False),
        state=res_both.state,
    )
    assert res_post_fire.status is IrrigationZoneStatus.LOCKED_LEAK

    # 3) New leak during fire shutdown also latches LOCKED_LEAK in state while reporting LOCKED_FIRE.
    res_new_leak = evaluate_irrigation_zone(
        now_utc=_NOW,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=day_window,
        config=cfg,
        telemetry=IrrigationZoneTelemetry(fire_shutdown_active=True, leak_detected=True),
        state=IrrigationZonePersistentState(),
    )
    assert res_new_leak.status is IrrigationZoneStatus.LOCKED_FIRE
    assert res_new_leak.state.locked_status is IrrigationZoneStatus.LOCKED_LEAK


async def test_select_adapter_p0_true_off_priority_and_inactive_fallback(
    hass: HomeAssistant,
) -> None:
    """Verify SelectActuatorAdapter prefers true-off tokens on P0 OFF before falling back."""
    calls: list[dict[str, object]] = []

    async def _record_select(call: object) -> None:
        calls.append(dict(getattr(call, "data", {})))

    hass.services.async_register("select", "select_option", _record_select)
    grace = StartupGraceTracker(hass)
    tracker = ManualOverrideTracker(hass, startup_grace=grace)

    # 1) Meltem select that exposes a true "Aus" / "off" option alongside "inactive":
    # P0 fire OFF picks "Aus" even when currently in "inactive"; P3 OFF uses "inactive".
    hass.states.async_set(
        "select.kwl_with_off",
        "inactive",
        {"options": ["inactive", "Aus", "low", "medium", "high"]},
    )
    adapter = SelectActuatorAdapter(
        hass,
        actuator_id="select.kwl_with_off",
        entity_id="select.kwl_with_off",
        role=ActuatorRole.ROOM_VENTILATION,
        off_option="inactive",
        active_options=("low", "medium", "high"),
        meltem_inactive_semantics=True,
        override_tracker=tracker,
    )
    p3_off = ActuatorCommand(
        actuator_id="select.kwl_with_off",
        role=ActuatorRole.ROOM_VENTILATION,
        turn_on=False,
        level_pct=0.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    assert adapter._is_already_converged(p3_off) is True

    p0_off = ActuatorCommand(
        actuator_id="select.kwl_with_off",
        role=ActuatorRole.ROOM_VENTILATION,
        turn_on=False,
        level_pct=0.0,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_fire_shutdown",
        allow_full_off=True,
    )
    assert adapter._is_already_converged(p0_off) is False
    write_res = await adapter.async_apply(p0_off, now_utc=_NOW)
    assert write_res.dispatched is True
    assert calls[-1] == {"entity_id": "select.kwl_with_off", "option": "Aus"}

    # Reading state while on "Aus" reports OFF at 0.0%.
    hass.states.async_set(
        "select.kwl_with_off",
        "Aus",
        {"options": ["inactive", "Aus", "low", "medium", "high"]},
    )
    snap = adapter.read_snapshot(now_utc=_NOW)
    assert snap.is_on is False
    assert snap.level_pct == 0.0

    # 2) Classic Meltem select without a true-off token falls back cleanly to "inactive".
    hass.states.async_set(
        "select.kwl_classic",
        "high",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    classic = SelectActuatorAdapter(
        hass,
        actuator_id="select.kwl_classic",
        entity_id="select.kwl_classic",
        role=ActuatorRole.ROOM_VENTILATION,
        off_option="inactive",
        active_options=("low", "medium", "high"),
        meltem_inactive_semantics=True,
        override_tracker=tracker,
    )
    calls.clear()
    classic_res = await classic.async_apply(
        ActuatorCommand(
            actuator_id="select.kwl_classic",
            role=ActuatorRole.ROOM_VENTILATION,
            turn_on=False,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_fire_shutdown",
        ),
        now_utc=_NOW,
    )
    assert classic_res.dispatched is True
    assert calls[-1] == {"entity_id": "select.kwl_classic", "option": "inactive"}
    # Helper safely handles None or non-list options attribute.
    assert SelectActuatorAdapter._find_true_off_option(None) is None
    hass.states.async_set("select.kwl_bad", "low", {"options": "not-a-list"})
    assert SelectActuatorAdapter._find_true_off_option(hass.states.get("select.kwl_bad")) is None


async def test_climate_adapter_p0_min_max_temp_setback_when_off_unsupported(
    hass: HomeAssistant,
) -> None:
    """Verify ClimateActuatorAdapter uses min_temp/max_temp setback on P0 OFF lacking OFF mode."""
    temp_calls: list[dict[str, object]] = []
    mode_calls: list[dict[str, object]] = []

    async def _set_temp(call: object) -> None:
        data = dict(getattr(call, "data", {}))
        temp_calls.append(data)

    async def _set_mode(call: object) -> None:
        data = dict(getattr(call, "data", {}))
        mode_calls.append(data)
        eid = str(data["entity_id"])
        prev = hass.states.get(eid)
        if prev is not None:
            hass.states.async_set(eid, str(data["hvac_mode"]), dict(prev.attributes))

    hass.services.async_register("climate", "set_temperature", _set_temp)
    hass.services.async_register("climate", "set_hvac_mode", _set_mode)
    grace = StartupGraceTracker(hass)
    tracker = ManualOverrideTracker(hass, startup_grace=grace)

    # 1) Heating TRV without HVACMode.OFF currently at routine 15.0 °C setback (min_temp=5.0 °C).
    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "supported_features": ClimateEntityFeature.TARGET_TEMPERATURE,
            "min_temp": 5.0,
            "max_temp": 30.0,
            "temperature": 15.0,
        },
    )
    trv = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv",
        entity_id="climate.trv",
        role=ActuatorRole.HEATER,
        override_tracker=tracker,
    )
    p3_off = ActuatorCommand(
        actuator_id="climate.trv",
        role=ActuatorRole.HEATER,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    assert trv._is_already_converged(p3_off) is True

    p0_off = ActuatorCommand(
        actuator_id="climate.trv",
        role=ActuatorRole.HEATER,
        turn_on=False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_fire_shutdown",
    )
    assert trv._is_already_converged(p0_off) is False
    res_trv = await trv.async_apply(p0_off, now_utc=_NOW)
    assert res_trv.dispatched is True
    assert temp_calls[-1] == {"entity_id": "climate.trv", "temperature": 5.0}

    # 2) TRV without min_temp attribute falls back safely to 15.0 °C.
    hass.states.async_set(
        "climate.trv_no_min",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "supported_features": ClimateEntityFeature.TARGET_TEMPERATURE,
            "temperature": 22.0,
        },
    )
    trv_no_min = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv_no_min",
        entity_id="climate.trv_no_min",
        role=ActuatorRole.HEATER,
        override_tracker=tracker,
    )
    res_no_min = await trv_no_min.async_apply(
        ActuatorCommand(
            actuator_id="climate.trv_no_min",
            role=ActuatorRole.HEATER,
            turn_on=False,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_fire_shutdown",
        ),
        now_utc=_NOW,
    )
    assert res_no_min.dispatched is True
    assert temp_calls[-1] == {"entity_id": "climate.trv_no_min", "temperature": 15.0}

    # 3) Cooling-only unit without HVACMode.OFF drives to max_temp on P0 OFF.
    hass.states.async_set(
        "climate.ac_no_off",
        HVACMode.COOL,
        {
            "hvac_modes": [HVACMode.COOL],
            "supported_features": ClimateEntityFeature.TARGET_TEMPERATURE,
            "min_temp": 16.0,
            "max_temp": 32.0,
            "temperature": 22.0,
        },
    )
    ac = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.ac_no_off",
        entity_id="climate.ac_no_off",
        role=ActuatorRole.COOLER,
        override_tracker=tracker,
    )
    res_ac = await ac.async_apply(
        ActuatorCommand(
            actuator_id="climate.ac_no_off",
            role=ActuatorRole.COOLER,
            turn_on=False,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_fire_shutdown",
        ),
        now_utc=_NOW,
    )
    assert res_ac.dispatched is True
    assert temp_calls[-1] == {"entity_id": "climate.ac_no_off", "temperature": 32.0}

    # 4) Unit in DRY without HVACMode.OFF exits DRY to HEAT and applies min_temp setback.
    hass.states.async_set(
        "climate.dry_trv",
        HVACMode.DRY,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.DRY],
            "supported_features": ClimateEntityFeature.TARGET_TEMPERATURE,
            "min_temp": 6.0,
            "max_temp": 28.0,
            "temperature": 21.0,
        },
    )
    dry_unit = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.dry_trv",
        entity_id="climate.dry_trv",
        role=ActuatorRole.HEATER,
        supports_dry=True,
        override_tracker=tracker,
    )
    mode_calls.clear()
    res_dry = await dry_unit.async_apply(
        ActuatorCommand(
            actuator_id="climate.dry_trv",
            role=ActuatorRole.HEATER,
            turn_on=False,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_fire_shutdown",
        ),
        now_utc=_NOW,
    )
    assert res_dry.dispatched is True
    assert mode_calls[-1] == {"entity_id": "climate.dry_trv", "hvac_mode": HVACMode.HEAT}
    assert temp_calls[-1] == {"entity_id": "climate.dry_trv", "temperature": 6.0}

    # 5) Unit supporting HVACMode.OFF uses set_hvac_mode(off) directly.
    hass.states.async_set(
        "climate.split_ac",
        HVACMode.COOL,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.COOL, HVACMode.HEAT],
            "supported_features": ClimateEntityFeature.TARGET_TEMPERATURE,
            "temperature": 21.0,
        },
    )
    split_ac = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split_ac",
        entity_id="climate.split_ac",
        role=ActuatorRole.COOLER,
        dual_mode=True,
        override_tracker=tracker,
    )
    split_res = await split_ac.async_apply(
        ActuatorCommand(
            actuator_id="climate.split_ac",
            role=ActuatorRole.COOLER,
            turn_on=False,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_fire_shutdown",
        ),
        now_utc=_NOW,
    )
    assert split_res.dispatched is True
    assert mode_calls[-1] == {"entity_id": "climate.split_ac", "hvac_mode": HVACMode.OFF}


def test_climate_simulator_fire_shutdown_scenarios_and_validation() -> None:
    """Verify deterministic closed-loop fire scenarios and FireAlarmWindow validation."""
    gb_summary = run_scenario("growbox_fire_shutdown_hot_flower")
    assert gb_summary.fire_shutdown_ticks >= 80
    assert gb_summary.fire_shutdown_active_load_violations == 0
    assert gb_summary.safety_event_counts.get("emergency_fire_shutdown", 0) >= 80
    assert gb_summary.status_counts.get(ControllerStatus.EMERGENCY_FIRE_SHUTDOWN.value, 0) >= 80
    # After manual ack at 3.0h, normal control resumes for the remaining 3 hours.
    assert gb_summary.evaluated_ticks > gb_summary.fire_shutdown_ticks

    lr_summary = run_scenario("lung_room_fire_shutdown_recovery")
    assert lr_summary.fire_shutdown_ticks >= 80
    assert lr_summary.fire_shutdown_active_load_violations == 0
    assert lr_summary.safety_event_counts.get("emergency_fire_shutdown", 0) >= 80
    assert lr_summary.final_stability_score >= 90.0

    # FireAlarmWindow input validation
    with pytest.raises(ValueError, match="zone must be one of"):
        FireAlarmWindow(zone="outdoor", start_hour=1.0, end_hour=2.0)  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="start_hour"):
        FireAlarmWindow(zone="growbox", start_hour=2.0, end_hour=2.0)
    with pytest.raises(ValueError, match="ack_hour"):
        FireAlarmWindow(zone="growbox", start_hour=2.0, end_hour=3.0, ack_hour=1.0)
    with pytest.raises(ValueError, match="entity_id"):
        FireAlarmWindow(zone="growbox", start_hour=1.0, end_hour=2.0, entity_id="   ")

    # _print_summary_and_check returns exit code 1 when a fire-shutdown load violation occurs.
    bad_summary = SimulationSummary(
        steps=10,
        simulated_hours=1.0,
        min_temp_c=22.0,
        max_temp_c=25.0,
        min_rh_pct=45.0,
        max_rh_pct=55.0,
        mean_leaf_vpd_kpa=1.2,
        final_dli_mol_m2_d=10.0,
        final_stability_score=95.0,
        simultaneous_heat_and_cool_ticks=0,
        simultaneous_hum_and_dehum_ticks=0,
        status_counts={},
        fire_shutdown_active_load_violations=1,
    )
    assert _print_summary_and_check("ViolationTest", bad_summary) == 1
