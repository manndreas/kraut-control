"""Tests for AP 9 cockpit widgets: 24h Light Cycle & Live Regulated Devices with Exclusion."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Any
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import pytest
from homeassistant import config_entries
from homeassistant.const import CONF_NAME, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    ManualOverrideTracker,
    SwitchActuatorAdapter,
)
from custom_components.kraut_control.ai_advisor import build_live_context_markdown
from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CIRCULATION_FANS,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_OPERATING_MODE,
    CONF_PULSE_SECONDS,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SERVICE_SET_ACTUATOR_EXCLUSION,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_LIGHT_CYCLE,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PriorityTier,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    compute_next_light_transition_utc,
    evaluate_actuator_power_faults,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.frontend import (
    build_actuator_overview_response,
    build_light_cycle_response,
    build_section_config,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.store import StoredGrowboxState


def test_compute_next_light_transition_utc_dst_wrap_and_continuous_modes() -> None:
    """Verify DST-safe transitions, overnight wrap, 0/24, 24/0, and naive fallback."""
    berlin = ZoneInfo("Europe/Berlin")

    # Normal daytime window 10:00-22:00 (12/12)
    local_day = datetime(2026, 5, 10, 14, 30, tzinfo=berlin)
    next_off = compute_next_light_transition_utc(
        now_utc=local_day.astimezone(UTC),
        local_time=local_day.time(),
        lights_on_time=time(10, 0),
        hours_on=12.0,
        local_dt=local_day,
    )
    assert next_off is not None
    assert next_off.astimezone(berlin) == datetime(2026, 5, 10, 22, 0, tzinfo=berlin)

    # Overnight wrap 20:00-08:00 evaluated at 02:00 -> next switch is 08:00 same day
    local_wrap_lit = datetime(2026, 7, 15, 2, 0, tzinfo=berlin)
    next_wrap_off = compute_next_light_transition_utc(
        now_utc=local_wrap_lit.astimezone(UTC),
        local_time=local_wrap_lit.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=local_wrap_lit,
    )
    assert next_wrap_off is not None
    assert next_wrap_off.astimezone(berlin) == datetime(2026, 7, 15, 8, 0, tzinfo=berlin)

    # Overnight wrap evaluated during dark period at 14:00 -> next switch is 20:00 same day
    local_wrap_dark = datetime(2026, 7, 15, 14, 0, tzinfo=berlin)
    next_wrap_on = compute_next_light_transition_utc(
        now_utc=local_wrap_dark.astimezone(UTC),
        local_time=local_wrap_dark.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=local_wrap_dark,
    )
    assert next_wrap_on is not None
    assert next_wrap_on.astimezone(berlin) == datetime(2026, 7, 15, 20, 0, tzinfo=berlin)

    # Spring-forward DST night in Europe/Berlin (2026-03-29: 02:00 jumps to 03:00).
    # Lights turn on at 20:00 on 2026-03-28 for 12 real hours -> off at 09:00 CEST (UTC+2).
    dst_night = datetime(2026, 3, 28, 23, 0, tzinfo=berlin)
    next_dst_off = compute_next_light_transition_utc(
        now_utc=dst_night.astimezone(UTC),
        local_time=dst_night.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=dst_night,
    )
    assert next_dst_off is not None
    assert (next_dst_off - dst_night.astimezone(UTC)) == timedelta(hours=9)
    assert next_dst_off.astimezone(berlin).hour == 9

    # Continuous dark (0/24 or lock_light_off) and continuous light (24/0) return None
    assert (
        compute_next_light_transition_utc(
            now_utc=local_day.astimezone(UTC),
            local_time=local_day.time(),
            lights_on_time=time(6, 0),
            hours_on=0.0,
            local_dt=local_day,
        )
        is None
    )
    assert (
        compute_next_light_transition_utc(
            now_utc=local_day.astimezone(UTC),
            local_time=local_day.time(),
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=True,
            local_dt=local_day,
        )
        is None
    )
    assert (
        compute_next_light_transition_utc(
            now_utc=local_day.astimezone(UTC),
            local_time=local_day.time(),
            lights_on_time=time(6, 0),
            hours_on=24.0,
            local_dt=local_day,
        )
        is None
    )

    # Fallback without local_dt uses local_time + now_utc cleanly
    fallback_now = datetime(2026, 5, 10, 12, 0, tzinfo=UTC)
    fallback_next = compute_next_light_transition_utc(
        now_utc=fallback_now,
        local_time=time(12, 0),
        lights_on_time=time(6, 0),
        hours_on=18.0,
        local_dt=None,
    )
    assert fallback_next == datetime(2026, 5, 11, 0, 0, tzinfo=UTC)


def test_store_excluded_actuators_roundtrip_and_sanitization() -> None:
    """Verify timed & indefinite exclusions serialize cleanly and malformed input is ignored."""
    until = datetime(2026, 12, 14, 22, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        excluded_actuators={
            "fan.circ_1": until,
            "switch.humidifier": None,
        }
    )
    raw = state.to_dict()
    assert raw["excluded_actuators"] == {
        "fan.circ_1": until.isoformat(),
        "switch.humidifier": None,
    }

    restored = StoredGrowboxState.from_dict(raw)
    assert restored.excluded_actuators == {
        "fan.circ_1": until,
        "switch.humidifier": None,
    }

    # Older storage without excluded_actuators + malformed entries
    legacy = StoredGrowboxState.from_dict(
        {
            "excluded_actuators": {
                "": None,
                "bad.dt": "not-a-timestamp",
                "good.indef": None,
            }
        }
    )
    assert legacy.excluded_actuators == {"good.indef": None}
    assert StoredGrowboxState.from_dict({}).excluded_actuators == {}


def test_excluded_actuators_skip_false_power_and_empty_tank_faults() -> None:
    """Excluded actuators must not emit false power-drop or empty-tank faults."""
    now = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    exh = ActuatorStateSnapshot(
        actuator_id="fan.exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=True,
        level_pct=50.0,
        power_w=0.0,
        excluded=True,
        last_changed_at=now - timedelta(minutes=10),
    )
    cmd = ActuatorCommand(
        actuator_id="fan.exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        turn_on=True,
        level_pct=50.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="odor_baseline",
    )
    assert evaluate_actuator_power_faults((exh,), (cmd,), now) == ()

    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER, genetics=GeneticsType.PHOTOPERIOD)
    snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, temperature_c=24.0, relative_humidity_pct=55.0),
        actuators=(
            ActuatorStateSnapshot(
                actuator_id="light.grow",
                role=ActuatorRole.GROW_LIGHT,
                is_on=True,
                level_pct=100.0,
                power_w=0.0,
                excluded=True,
                last_changed_at=now - timedelta(minutes=10),
            ),
            ActuatorStateSnapshot(
                actuator_id="switch.hum",
                role=ActuatorRole.HUMIDIFIER,
                is_on=True,
                power_w=0.0,
                excluded=True,
                last_changed_at=now - timedelta(minutes=10),
            ),
        ),
        config=ControllerConfig(lights_on_time=time(6, 0)),
    )
    res = evaluate_tick(snap)
    assert not any(ev.code == "grow_light_no_power" for ev in res.safety_events)
    assert not any(ev.code.endswith("_tank_empty_or_idle") for ev in res.safety_events)
    assert res.next_light_transition_utc is not None
    assert res.planned_commands == res.commands


async def test_override_tracker_and_adapter_exclusion_p0_invariant(hass: HomeAssistant) -> None:
    """Verify exclusions block P1-P4 commands while P0 emergency shutoffs stay active."""
    calls: list[tuple[str, str, dict[str, Any]]] = []

    async def _record(call: Any) -> None:
        calls.append((call.domain, call.service, dict(call.data)))

    hass.services.async_register("switch", "turn_on", _record)
    hass.services.async_register("switch", "turn_off", _record)
    hass.states.async_set("switch.heater", "on")

    tracker = ManualOverrideTracker(hass, hold_minutes=30, echo_suppression_seconds=0.0)
    adapter = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.heater",
        entity_id="switch.heater",
        role=ActuatorRole.HEATER,
        override_tracker=tracker,
    )
    now = dt_util.utcnow()

    # Timed exclusion blocks P1..P4
    tracker.set_exclusion("switch.heater", now + timedelta(minutes=60))
    assert tracker.is_excluded("switch.heater", now_utc=now) is True
    assert tracker.active_exclusions(now_utc=now) == {"switch.heater": now + timedelta(minutes=60)}

    snap = adapter.read_snapshot(now_utc=now)
    assert snap.excluded is True
    assert snap.excluded_until == now + timedelta(minutes=60)

    p1_cmd = ActuatorCommand(
        actuator_id="switch.heater",
        role=ActuatorRole.HEATER,
        turn_on=False,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="mold_guard_purge",
    )
    p1_res = await adapter.async_apply(p1_cmd, now_utc=now)
    assert p1_res.dispatched is False
    assert p1_res.skipped_excluded is True
    assert p1_res.reason == "actuator_excluded"
    assert calls == []

    # P0 emergency shutoff MUST bypass exclusion!
    p0_cmd = ActuatorCommand(
        actuator_id="switch.heater",
        role=ActuatorRole.HEATER,
        turn_on=False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    p0_res = await adapter.async_apply(p0_cmd, now_utc=now)
    assert p0_res.dispatched is True
    assert len(calls) == 1
    assert calls[0][1] == "turn_off"

    # External state change while excluded does not latch a redundant manual hold
    tracker.async_start()
    hass.states.async_set("switch.heater", "off")
    await hass.async_block_till_done()
    assert tracker.is_on_hold("switch.heater", now_utc=now) is False
    tracker.async_stop()

    # Timed exclusion expires automatically after deadline
    after_expiry = now + timedelta(minutes=61)
    assert tracker.is_excluded("switch.heater", now_utc=after_expiry) is False
    assert tracker.active_exclusions(now_utc=after_expiry) == {}

    # Restore keeps indefinite and unexpired, drops expired
    tracker.restore_exclusions(
        {
            "switch.indef": None,
            "switch.future": now + timedelta(hours=2),
            "switch.past": now - timedelta(minutes=5),
        },
        now_utc=now,
    )
    assert set(tracker.active_exclusions(now_utc=now)) == {"switch.indef", "switch.future"}
    tracker.clear_exclusion("switch.future")
    assert set(tracker.active_exclusions(now_utc=now)) == {"switch.indef"}
    tracker.clear_exclusion()
    assert tracker.active_exclusions(now_utc=now) == {}


def test_logbook_exclusion_formatting_en_and_de() -> None:
    """Verify localized Logbook messages for timed, indefinite, and resumed exclusions."""
    timed_en = format_activity_message(
        {
            "kind": "actuator_exclusion",
            "reason_key": "actuator_excluded",
            "role": "circulation_fan",
            "detail": "120",
        },
        language="en",
    )
    assert "Circulation fan" in timed_en
    assert "120" in timed_en
    assert "P0" in timed_en

    indef_de = format_activity_message(
        {
            "kind": "actuator_exclusion",
            "reason_key": "actuator_excluded",
            "role": "exhaust_fan",
            "detail": "indefinite",
        },
        language="de",
    )
    assert "Abluft" in indef_de
    assert "Widerruf" in indef_de

    resumed_de = format_activity_message(
        {
            "kind": "actuator_exclusion",
            "reason_key": "actuator_resumed",
            "target_entity_id": "switch.custom_fan",
        },
        language="de",
    )
    assert "switch.custom_fan" in resumed_de
    assert "Autopilot" in resumed_de


async def _setup_widget_tent(
    hass: HomeAssistant,
    *,
    name: str = "Widget Tent",
    with_light: bool = True,
    with_lung_room: bool = True,
    share_lung_room_from: MockConfigEntry | None = None,
    with_irrigation: bool = True,
    operating_mode: str = OperatingMode.AUTOPILOT.value,
    phase: str = GrowthPhase.EARLY_FLOWER.value,
    genetics: str = GeneticsType.PHOTOPERIOD.value,
    autoflower_hours: float = 18.0,
) -> MockConfigEntry:
    """Set up a full growbox entry with optional light, UIS fan, lung room, and irrigation."""
    hass.states.async_set("sensor.wt_temp", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.wt_rh", "54.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "light.wt_lamp",
        "on",
        {"friendly_name": "Main LED", "brightness": 191, "supported_color_modes": ["brightness"]},
    )
    hass.states.async_set(
        "number.wt_exhaust",
        "4",
        {"friendly_name": "Exhaust Level", "min": 0, "max": 10, "step": 1},
    )
    hass.states.async_set(
        "select.wt_exhaust_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )
    hass.states.async_set("switch.wt_circ", "on", {"friendly_name": "Lower Clip Fan"})
    hass.states.async_set("sensor.wt_room_t", "21.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.wt_room_h", "48.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "fan.wt_kwl",
        "on",
        {"friendly_name": "Room KWL", "percentage": 40},
    )
    hass.states.async_set(
        "cover.wt_shade",
        "open",
        {"friendly_name": "South Blind", "current_position": 100},
    )
    hass.states.async_set("switch.wt_pump", "off", {"friendly_name": "Drip Pump"})

    for domain, svc in (
        ("light", "turn_on"),
        ("light", "turn_off"),
        ("number", "set_value"),
        ("select", "select_option"),
        ("switch", "turn_on"),
        ("switch", "turn_off"),
        ("fan", "turn_on"),
        ("fan", "turn_off"),
        ("fan", "set_percentage"),
        ("cover", "open_cover"),
        ("cover", "close_cover"),
    ):
        if not hass.services.has_service(domain, svc):
            hass.services.async_register(domain, svc, lambda _call: None)

    data: dict[str, Any] = {
        CONF_NAME: name,
        CONF_GENETICS_TYPE: genetics,
        CONF_INITIAL_PHASE: phase,
        CONF_OPERATING_MODE: operating_mode,
        CONF_TEMP_SENSORS: ["sensor.wt_temp"],
        CONF_HUMIDITY_SENSORS: ["sensor.wt_rh"],
        CONF_LIGHTS_ON_TIME: "10:00:00",
        CONF_EXHAUST_FAN: "number.wt_exhaust",
        CONF_EXHAUST_MODE_SELECT: "select.wt_exhaust_mode",
        CONF_CIRCULATION_FANS: ["switch.wt_circ"],
    }
    if with_light:
        data[CONF_GROW_LIGHT] = "light.wt_lamp"

    entry = MockConfigEntry(
        domain=DOMAIN,
        title=name,
        data=data,
        options={
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
            CONF_AUTOFLOWER_HOURS_ON: autoflower_hours,
        },
        version=1,
        minor_version=4,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    if with_lung_room:
        lr = await hass.config_entries.subentries.async_init(
            (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
            context={"source": config_entries.SOURCE_USER},
        )
        if share_lung_room_from is not None:
            src_sub_id = next(
                sid
                for sid, sub in share_lung_room_from.subentries.items()
                if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
            )
            await hass.config_entries.subentries.async_configure(
                str(lr.get("flow_id")),
                {"shared_lung_room_source": f"{share_lung_room_from.entry_id}:{src_sub_id}"},
            )
        else:
            await hass.config_entries.subentries.async_configure(
                str(lr.get("flow_id")),
                {
                    CONF_ROOM_NAME: "Living Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.wt_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.wt_room_h"],
                    SECTION_LUNG_ROOM_VENTILATION: {
                        CONF_ROOM_VENTILATION_ENTITY: "fan.wt_kwl",
                    },
                    SECTION_LUNG_ROOM_APPLIANCES: {
                        CONF_SHADING_COVERS: ["cover.wt_shade"],
                    },
                    SECTION_LUNG_ROOM_LIMITS: {
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                        CONF_STANDBY_RELEASE_POLICY: "release_only",
                    },
                },
            )
        await hass.async_block_till_done()

    if with_irrigation:
        irr = await hass.config_entries.subentries.async_init(
            (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.config_entries.subentries.async_configure(
            str(irr.get("flow_id")),
            {
                CONF_ZONE_NAME: "Bed 1",
                CONF_IRRIGATION_ACTUATOR: "switch.wt_pump",
                CONF_SUBSTRATE_TYPE: "standard_soil",
                CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                SECTION_IRRIGATION_SCHEDULE: {
                    CONF_INTERVAL_HOURS: 24,
                    CONF_PULSE_SECONDS: 20,
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                },
            },
        )
        await hass.async_block_till_done()

    return entry


async def test_light_cycle_sensor_ws_and_dashboard_sections(hass: HomeAssistant) -> None:
    """Verify next_light_transition sensor, WS kraut_control/light_cycle, and dashboard sections."""
    # Empty state returns clean not-found payload
    empty_lc = build_light_cycle_response(hass, language="de")
    assert empty_lc["found"] is False

    entry = await _setup_widget_tent(hass, name="Bloom Tent")
    ent_reg = er.async_get(hass)
    trans_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "next_light_transition")
    )
    assert trans_eid is not None
    trans_state = hass.states.get(trans_eid)
    assert trans_state is not None
    assert trans_state.attributes["hours_on"] == 12.0
    assert trans_state.attributes["dark_period_light_leak_guard"] is True
    assert trans_state.attributes["next_state"] in ("on", "off")

    # Invoke real registered WS command for light_cycle
    ws_handler = hass.data["websocket_api"][WS_TYPE_LIGHT_CYCLE][0]
    conn = MagicMock()
    ws_handler(
        hass,
        conn,
        {"id": 1, "type": WS_TYPE_LIGHT_CYCLE, "language": "de", "entity_id": trans_eid},
    )
    conn.send_result.assert_called_once()
    lc_payload = conn.send_result.call_args[0][1]
    assert lc_payload["found"] is True
    assert lc_payload["growbox"] == "Bloom Tent"
    assert lc_payload["mode"] == "normal"
    assert lc_payload["is_dimmable"] is True
    assert lc_payload["lights_on_time"] == "10:00"
    assert lc_payload["lights_off_time"] == "22:00"
    assert lc_payload["quiet_hours_enabled"] is True
    assert lc_payload["dark_period_light_leak_guard"] is True
    assert lc_payload["next_transition_utc"] is not None
    assert lc_payload["next_transition_local"] in ("10:00", "22:00")
    assert lc_payload["labels"]["heading"] == "24h-Lichtzyklus"

    # Unknown growbox returns clean not-found message
    missing = build_light_cycle_response(hass, growbox="Nonexistent Tent", language="en")
    assert missing["found"] is False
    assert "Nonexistent Tent" in missing["empty_message"]

    # Dashboard sections: lighting embeds light-cycle-card; standalone light_cycle & actuators work
    lighting_sec = build_section_config(hass, section="lighting", growbox="Bloom Tent")
    assert any(
        c.get("type") == "custom:kraut-control-light-cycle-card" for c in lighting_sec["cards"]
    )
    lc_sec = build_section_config(hass, section="light_cycle", growbox="Bloom Tent")
    assert any(c.get("type") == "custom:kraut-control-light-cycle-card" for c in lc_sec["cards"])
    act_sec = build_section_config(hass, section="actuators", growbox="Bloom Tent")
    assert any(c.get("type") == "custom:kraut-control-actuators-card" for c in act_sec["cards"])

    # Drying (0/24) -> continuous_dark and next_light_transition is None
    coord = entry.runtime_data.coordinator
    await coord.async_select_phase_option(GrowthPhase.DRYING.value)
    dry_lc = build_light_cycle_response(hass, growbox="Bloom Tent")
    assert dry_lc["mode"] == "continuous_dark"
    assert dry_lc["next_transition_utc"] is None
    dry_trans = hass.states.get(trans_eid)
    assert dry_trans is not None
    assert dry_trans.attributes["next_state"] == "continuous_dark"

    # Second tent: Autoflower 24/0 without grow light omits next_light_transition sensor
    auto_entry = await _setup_widget_tent(
        hass,
        name="Auto Tent",
        with_light=False,
        with_lung_room=False,
        with_irrigation=False,
        phase=GrowthPhase.EARLY_VEG.value,
        genetics=GeneticsType.AUTOFLOWER.value,
        autoflower_hours=24.0,
    )
    assert (
        ent_reg.async_get_entity_id(
            "sensor", DOMAIN, entity_unique_id(auto_entry.entry_id, "next_light_transition")
        )
        is None
    )
    auto_lc = build_light_cycle_response(hass, growbox="Auto Tent")
    assert auto_lc["mode"] == "continuous_light"
    assert auto_lc["has_grow_light"] is False
    assert auto_lc["next_transition_utc"] is None
    # light_cycle section for tent without grow light falls back cleanly
    empty_lc_sec = build_section_config(hass, section="light_cycle", growbox="Auto Tent")
    assert empty_lc_sec["cards"][0]["type"] == "markdown"


async def test_actuator_overview_ws_exclusion_service_reload_and_shared_room(
    hass: HomeAssistant,
) -> None:
    """Verify actuator_overview WS, set_actuator_exclusion service, reload persistence & siblings."""
    assert build_actuator_overview_response(hass, language="en")["found"] is False

    entry = await _setup_widget_tent(hass, name="Main Tent")
    sibling = await _setup_widget_tent(
        hass,
        name="Sibling Tent",
        with_light=False,
        with_lung_room=True,
        share_lung_room_from=entry,
        with_irrigation=False,
    )
    ent_reg = er.async_get(hass)
    status_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "status")
    )
    assert status_eid is not None

    # Exclude tent circulation fan for 120 minutes via service action
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {
            "entity_id": status_eid,
            "actuator_entity_id": "switch.wt_circ",
            "excluded": True,
            "duration_minutes": 120,
        },
        blocking=True,
    )
    # Exclude shared Lung-Room KWL indefinitely -> syncs to sibling growbox store!
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {
            "entity_id": status_eid,
            "actuator_entity_id": "fan.wt_kwl",
            "excluded": True,
        },
        blocking=True,
    )
    await hass.async_block_till_done()

    # Status attributes & AI live context expose excluded actuators
    status_state = hass.states.get(status_eid)
    assert status_state is not None
    assert status_state.attributes["excluded_actuators_count"] == 2
    assert set(status_state.attributes["excluded_actuators"]) == {"switch.wt_circ", "fan.wt_kwl"}
    assert "Lower Clip Fan" in status_state.attributes["excluded_actuator_names"]
    ai_md = build_live_context_markdown(
        hass,
        entry.runtime_data.coordinator,
        selected_sections=["live_climate"],
    )
    assert "excluded_actuators" in ai_md
    assert "fan.wt_kwl" in sibling.runtime_data.coordinator.stored_state.excluded_actuators

    # WS handler kraut_control/actuator_overview returns tent, irrigation, and lung room devices
    ws_handler = hass.data["websocket_api"][WS_TYPE_ACTUATOR_OVERVIEW][0]
    conn = MagicMock()
    ws_handler(
        hass,
        conn,
        {
            "id": 2,
            "type": WS_TYPE_ACTUATOR_OVERVIEW,
            "growbox": "Main Tent",
            "language": "de",
            "scope": "all",
        },
    )
    conn.send_result.assert_called_once()
    ov = conn.send_result.call_args[0][1]
    assert ov["found"] is True
    assert ov["excluded_count"] == 2
    by_id = {d["actuator_id"]: d for d in ov["devices"]}
    assert "light.wt_lamp" in by_id
    assert "number.wt_exhaust" in by_id
    assert "switch.wt_circ" in by_id
    assert "switch.wt_pump" in by_id
    assert "fan.wt_kwl" in by_id
    assert "cover.wt_shade" in by_id
    assert by_id["number.wt_exhaust"]["actual_label"] == "Stufe 4 (40 %)"
    assert by_id["switch.wt_pump"]["scope"] == "irrigation"
    assert by_id["switch.wt_pump"]["scope_label"] == "Bed 1"
    assert by_id["fan.wt_kwl"]["scope"] == "lung_room"
    assert by_id["fan.wt_kwl"]["excluded"] is True
    assert by_id["fan.wt_kwl"]["excluded_until"] is None
    assert by_id["switch.wt_circ"]["excluded"] is True
    assert by_id["switch.wt_circ"]["excluded_until"] is not None
    assert by_id["cover.wt_shade"]["actual_label"].startswith("Offen")
    assert "power_sensor_entity_id" in by_id["light.wt_lamp"]
    assert by_id["light.wt_lamp"]["power_sensor_entity_id"] is None

    # Scope filtering & invalid scope fallback
    tent_only = build_actuator_overview_response(hass, growbox="Main Tent", scope="tent")
    assert all(d["scope"] != "lung_room" for d in tent_only["devices"])
    room_only = build_actuator_overview_response(hass, growbox="Main Tent", scope="lung_room")
    assert all(d["scope"] == "lung_room" for d in room_only["devices"])
    assert len(
        build_actuator_overview_response(hass, growbox="Main Tent", scope="bogus")["devices"]
    ) == len(ov["devices"])

    # Unmanaged actuator raises ServiceValidationError
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_SET_ACTUATOR_EXCLUSION,
            {
                "entity_id": status_eid,
                "actuator_entity_id": "switch.not_managed_here",
                "excluded": True,
            },
            blocking=True,
        )

    # Mode conflict, unavailable, Advisor mode, and Standby mode rendering
    hass.states.async_set("select.wt_exhaust_mode", "Auto")
    hass.states.async_set("light.wt_lamp", STATE_UNAVAILABLE)
    coord = entry.runtime_data.coordinator
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    adv_ov = build_actuator_overview_response(hass, growbox="Main Tent", language="en")
    adv_by_id = {d["actuator_id"]: d for d in adv_ov["devices"]}
    assert adv_by_id["number.wt_exhaust"]["control_state"] == "mode_conflict"
    assert adv_by_id["light.wt_lamp"]["control_state"] == "unavailable"
    assert adv_by_id["light.wt_lamp"]["actual_label"] == "Unavailable"
    assert adv_by_id["switch.wt_pump"]["control_state"] == "advisor"

    await coord.async_set_operating_mode(OperatingMode.STANDBY)
    sb_ov = build_actuator_overview_response(hass, growbox="Main Tent", language="en")
    assert {d["actuator_id"]: d for d in sb_ov["devices"]}["switch.wt_pump"][
        "control_state"
    ] == "standby"

    # Reload entry -> exclusions survive restart from persisted Store!
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    reloaded_coord = entry.runtime_data.coordinator
    assert "switch.wt_circ" in reloaded_coord.stored_state.excluded_actuators
    assert "fan.wt_kwl" in reloaded_coord.stored_state.excluded_actuators

    # Resume single room actuator clears both tent & sibling store
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {
            "entity_id": status_eid,
            "actuator_entity_id": "fan.wt_kwl",
            "excluded": False,
        },
        blocking=True,
    )
    assert "fan.wt_kwl" not in reloaded_coord.stored_state.excluded_actuators
    assert "fan.wt_kwl" not in sibling.runtime_data.coordinator.stored_state.excluded_actuators

    # Resume single tent actuator clears exclusion immediately
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {
            "entity_id": status_eid,
            "actuator_entity_id": "switch.wt_circ",
            "excluded": False,
        },
        blocking=True,
    )
    assert "switch.wt_circ" not in reloaded_coord.stored_state.excluded_actuators

    # Re-exclude both and verify Resume Autopilot clears all tent & shared room exclusions
    await reloaded_coord.async_set_actuator_exclusion("switch.wt_circ", excluded=True)
    await reloaded_coord.async_set_actuator_exclusion("fan.wt_kwl", excluded=True)
    await reloaded_coord.async_resume_autopilot()
    assert reloaded_coord.stored_state.excluded_actuators == {}
    assert sibling.runtime_data.coordinator.stored_state.excluded_actuators == {}


async def test_widget_formatting_and_lung_room_exclusion_edge_cases(hass: HomeAssistant) -> None:
    """Cover dimmability, manual-hold, preset target, friendly-name, and room edge cases."""
    from custom_components.kraut_control.frontend.widgets import (
        _format_target_state,
        _friendly_name,
        _is_grow_light_dimmable,
    )
    from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator

    assert _friendly_name(hass, "sensor.missing_entity") == "sensor.missing_entity"
    assert _is_grow_light_dimmable(hass, None) is False
    assert _is_grow_light_dimmable(hass, "switch.plug_led") is False
    assert _is_grow_light_dimmable(hass, "number.dim_0_10v") is True
    assert _is_grow_light_dimmable(hass, "light.unknown_state_led") is True
    hass.states.async_set("light.onoff_only", "on", {"supported_color_modes": ["onoff"]})
    assert _is_grow_light_dimmable(hass, "light.onoff_only") is False
    hass.states.async_set("light.no_modes", "on", {})
    assert _is_grow_light_dimmable(hass, "light.no_modes") is True
    assert _is_grow_light_dimmable(hass, "fan.not_a_light") is False

    labels = {"state_closed": "Closed", "state_open": "Open", "state_off": "Off", "state_on": "On"}
    preset_cmd = ActuatorCommand(
        actuator_id="fan.kwl",
        role=ActuatorRole.ROOM_VENTILATION,
        turn_on=True,
        preset_mode="intensive",
    )
    assert _format_target_state(preset_cmd, role=ActuatorRole.ROOM_VENTILATION, labels=labels) == (
        "intensive"
    )
    assert _format_target_state(None, role=ActuatorRole.HEATER, labels=labels) == "—"

    arbiter = LungRoomDomainCoordinator.async_get(hass)
    assert arbiter.set_room_exclusion(None, "fan.x", None) is False
    assert arbiter.set_room_exclusion("missing_room", "fan.x", None) is False
    assert arbiter.clear_room_exclusion(None, "fan.x") is False
    assert arbiter.clear_room_exclusion("missing_room", "fan.x") is False

    entry = await _setup_widget_tent(hass, name="Edge Tent")
    coord = entry.runtime_data.coordinator
    now = dt_util.utcnow()
    # Active manual hold shows control_state == manual_hold in actuator_overview
    coord.override_tracker.restore_holds(
        {"switch.wt_circ": now + timedelta(minutes=20)}, now_utc=now
    )
    # Non-numeric UIS state and cover without current_position exercise formatting fallbacks
    hass.states.async_set("number.wt_exhaust", "bad", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("cover.wt_shade", "closed", {})
    ov = build_actuator_overview_response(hass, growbox="Edge Tent", language="en")
    by_id = {d["actuator_id"]: d for d in ov["devices"]}
    assert by_id["switch.wt_circ"]["control_state"] == "manual_hold"
    assert by_id["switch.wt_circ"]["manual_hold_until"] is not None
    assert ov["manual_hold_count"] == 1
    assert by_id["cover.wt_shade"]["actual_label"].startswith("Closed")

    # Direct formatting edge cases (cover without level_pct, on without level_pct)
    from custom_components.kraut_control.frontend.widgets import _format_actual_state

    cover_adapter = coord.room_adapters["cover.wt_shade"]
    assert (
        _format_actual_state(
            hass,
            cover_adapter,
            is_on=True,
            level_pct=None,
            is_unavailable=False,
            labels=labels,
        )
        == "Closed"
    )
    switch_adapter = coord.adapters["switch.wt_circ"]
    assert (
        _format_actual_state(
            hass,
            switch_adapter,
            is_on=True,
            level_pct=None,
            is_unavailable=False,
            labels=labels,
        )
        == "On"
    )

    # Room exclusion edge cases on real room
    assert arbiter.set_room_exclusion(coord.room_key, "fan.unknown_room_act", None) is False
    assert arbiter.clear_room_exclusion(coord.room_key, "fan.unknown_room_act") is False
    assert arbiter.set_room_exclusion(coord.room_key, "fan.wt_kwl", None) is True
    assert arbiter.clear_room_exclusion(coord.room_key, None) is True

    # Unknown growbox on actuator_overview returns clean not-found payload
    not_found = build_actuator_overview_response(hass, growbox="No Such Tent", language="de")
    assert not_found["found"] is False
    assert "No Such Tent" in not_found["empty_message"]

    # Dual-mode ClimateActuatorAdapter displays dynamic icon/role (idle / heat / cool)
    from custom_components.kraut_control.adapters import ClimateActuatorAdapter
    from custom_components.kraut_control.frontend.widgets import _serialize_device_row

    dual_clim = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.wt_dual",
        role=ActuatorRole.COOLER,
        entity_id="climate.wt_dual",
        dual_mode=True,
    )
    now_u = dt_util.utcnow()
    hass.states.async_set("climate.wt_dual", "off", {"hvac_modes": ["off", "heat", "cool"]})
    row_idle = _serialize_device_row(
        hass,
        dual_clim,
        scope="lung_room",
        scope_label="Room",
        cmd=None,
        operating_mode="autopilot",
        now_utc=now_u,
        lang="de",
        labels=labels,
    )
    assert row_idle["role"] == "room_climate"
    assert row_idle["icon"] == "mdi:thermostat"
    assert row_idle["role_label"] == "Raum-Klima"

    hass.states.async_set("climate.wt_dual", "heat", {"hvac_modes": ["off", "heat", "cool"]})
    row_heat = _serialize_device_row(
        hass,
        dual_clim,
        scope="lung_room",
        scope_label="Room",
        cmd=ActuatorCommand("climate.wt_dual", ActuatorRole.HEATER, True),
        operating_mode="autopilot",
        now_utc=now_u,
        lang="de",
        labels=labels,
    )
    assert row_heat["role"] == "heater"
    assert row_heat["icon"] == "mdi:radiator"

    hass.states.async_set("climate.wt_dual", "cool", {"hvac_modes": ["off", "heat", "cool"]})
    row_cool = _serialize_device_row(
        hass,
        dual_clim,
        scope="lung_room",
        scope_label="Room",
        cmd=ActuatorCommand("climate.wt_dual", ActuatorRole.COOLER, True),
        operating_mode="autopilot",
        now_utc=now_u,
        lang="de",
        labels=labels,
    )
    assert row_cool["role"] == "cooler"
    assert row_cool["icon"] == "mdi:snowflake"

    # W-51 & W-60: nav_summary WS endpoint + live grow-light power in light_cycle payload
    from custom_components.kraut_control.const import WS_TYPE_NAV_SUMMARY
    from custom_components.kraut_control.frontend import build_nav_summary_response

    nav_missing = build_nav_summary_response(hass, growbox="Ghost Tent", language="de")
    assert nav_missing["found"] is False
    assert "Ghost Tent" in nav_missing["empty_message"]

    # Mark one tent actuator excluded and one unavailable to cover all nav_summary counters
    hass.states.async_set("switch.wt_circ", STATE_UNAVAILABLE)
    await coord.async_set_actuator_exclusion("light.wt_lamp", excluded=True, duration_minutes=30)
    ws_handlers = hass.data["websocket_api"]
    nav_ws_handler, _ = ws_handlers[WS_TYPE_NAV_SUMMARY]
    nav_conn = MagicMock()
    nav_ws_handler(
        hass,
        nav_conn,
        {"id": 99, "type": WS_TYPE_NAV_SUMMARY, "growbox": "Edge Tent", "language": "de"},
    )
    nav_res = nav_conn.send_result.call_args[0][1]
    assert nav_res["found"] is True
    assert nav_res["devices_total"] >= 2
    assert nav_res["devices_paused"] >= 1
    assert nav_res["devices_fault"] >= 1
    assert nav_res["run_day"] >= 1
    assert "journal_title" in nav_res["labels"]

    # Grow-light power readout in light_cycle payload (W-60)
    hass.states.async_set("sensor.wt_light_w", "75.4")
    coord.adapters["light.wt_lamp"]._power_sensor_entity_id = "sensor.wt_light_w"
    lc_power = build_light_cycle_response(hass, growbox="Edge Tent", language="de")
    assert lc_power["actual_light_is_on"] is True
    assert lc_power["current_light_power_w"] == 75.4
    assert lc_power["light_power_sensor_entity_id"] == "sensor.wt_light_w"
    assert lc_power["labels"]["lamp_label"] == "Lampe"
