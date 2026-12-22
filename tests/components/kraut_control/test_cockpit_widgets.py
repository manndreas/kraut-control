"""Tests for cockpit widgets: 24h Light Cycle, Climate Targets, & Live Regulated Devices."""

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
from custom_components.kraut_control.advisors.ai import build_live_context_markdown
from custom_components.kraut_control.coercion import days_since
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
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_LIGHT_CYCLE,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.persistence import StoredGrowboxState


def test_compute_next_light_transition_utc_dst_wrap_and_continuous_modes() -> None:
    """Verify DST-safe transitions, overnight wrap, 0/24, 24/0, and local_dt=None fallback."""
    berlin = ZoneInfo("Europe/Berlin")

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

    # P0 emergency shutoff must bypass exclusion.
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

    missing = build_light_cycle_response(hass, growbox="Nonexistent Tent", language="en")
    assert missing["found"] is False
    assert "Nonexistent Tent" in missing["empty_message"]

    lighting_sec = build_section_config(hass, section="lighting", growbox="Bloom Tent")
    assert any(
        c.get("type") == "custom:kraut-control-light-cycle-card" for c in lighting_sec["cards"]
    )
    lc_sec = build_section_config(hass, section="light_cycle", growbox="Bloom Tent")
    assert any(c.get("type") == "custom:kraut-control-light-cycle-card" for c in lc_sec["cards"])
    act_sec = build_section_config(hass, section="actuators", growbox="Bloom Tent")
    assert any(c.get("type") == "custom:kraut-control-actuators-card" for c in act_sec["cards"])

    coord = entry.runtime_data.coordinator
    await coord.async_select_phase_option(GrowthPhase.DRYING.value)
    dry_lc = build_light_cycle_response(hass, growbox="Bloom Tent")
    assert dry_lc["mode"] == "continuous_dark"
    assert dry_lc["next_transition_utc"] is None
    dry_trans = hass.states.get(trans_eid)
    assert dry_trans is not None
    assert dry_trans.attributes["next_state"] == "continuous_dark"

    # Tent without a grow light omits next_light_transition and falls back to markdown.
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
    # Excluding a shared Lung-Room actuator must sync to sibling growbox stores.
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

    tent_only = build_actuator_overview_response(hass, growbox="Main Tent", scope="tent")
    assert all(d["scope"] != "lung_room" for d in tent_only["devices"])
    room_only = build_actuator_overview_response(hass, growbox="Main Tent", scope="lung_room")
    assert all(d["scope"] == "lung_room" for d in room_only["devices"])
    # Invalid scope falls back to returning all devices.
    assert len(
        build_actuator_overview_response(hass, growbox="Main Tent", scope="bogus")["devices"]
    ) == len(ov["devices"])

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

    # Reload entry -> exclusions survive restart from persisted Store.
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

    assert arbiter.set_room_exclusion(coord.room_key, "fan.unknown_room_act", None) is False
    assert arbiter.clear_room_exclusion(coord.room_key, "fan.unknown_room_act") is False
    assert arbiter.set_room_exclusion(coord.room_key, "fan.wt_kwl", None) is True
    assert arbiter.clear_room_exclusion(coord.room_key, None) is True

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

    from custom_components.kraut_control.frontend import build_nav_summary_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_NAV_SUMMARY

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
    assert nav_res["carbon_filter_status"] == "ok"
    assert nav_res["carbon_filter_wear_pct"] == 0.0
    assert "journal_title" in nav_res["labels"]
    assert nav_res["labels"]["journal_title"] == "Durchgang & Tagebuch"

    # High AKF wear surfaces warning/replace status in nav_summary for Cockpit visibility
    from dataclasses import replace

    orig_nav_counters = coord.stored_state.counters
    try:
        coord.stored_state.counters = replace(orig_nav_counters, carbon_filter_wear_hours=7700.0)
        coord.data = replace(
            coord.data,
            result=replace(coord.data.result, counters=coord.stored_state.counters),
        )
        akf_nav = build_nav_summary_response(hass, growbox="Edge Tent", language="en")
        assert akf_nav["carbon_filter_status"] == "replace"
        assert akf_nav["carbon_filter_wear_pct"] == 96.2
        assert akf_nav["carbon_filter_entity_id"] is None
    finally:
        coord.stored_state.counters = orig_nav_counters
        coord.data = replace(
            coord.data,
            result=replace(coord.data.result, counters=orig_nav_counters),
        )

    hass.states.async_set("sensor.wt_light_w", "75.4")
    coord.adapters["light.wt_lamp"]._power_sensor_entity_id = "sensor.wt_light_w"
    lc_power = build_light_cycle_response(hass, growbox="Edge Tent", language="de")
    assert lc_power["actual_light_is_on"] is True
    assert lc_power["current_light_power_w"] == 75.4
    assert lc_power["light_power_sensor_entity_id"] == "sensor.wt_light_w"
    assert lc_power["labels"]["lamp_label"] == "Lampe"


async def test_capability_honest_actuator_formatting(
    hass: HomeAssistant,
) -> None:
    """Verify capability-honest actuator formatting across all actuator adapter types."""
    from homeassistant.components.cover import CoverEntityFeature
    from homeassistant.components.fan import FanEntityFeature
    from homeassistant.components.valve import ValveEntityFeature

    from custom_components.kraut_control.adapters import (
        ClimateActuatorAdapter,
        CoverActuatorAdapter,
        FanActuatorAdapter,
        HumidifierActuatorAdapter,
        LightActuatorAdapter,
        SwitchActuatorAdapter,
        ValveActuatorAdapter,
    )
    from custom_components.kraut_control.frontend.widgets import (
        _adapter_capability_kind,
        _format_actual_state,
        _format_composite_vent_target,
        _format_target_state,
        _serialize_device_row,
    )
    from custom_components.kraut_control.i18n import t_section

    labels_de = t_section("de", "actuators_card")
    labels_en = t_section("en", "actuators_card")
    now = dt_util.utcnow()

    # Binary fan (no SET_SPEED) must not display fake percentage targets.
    hass.states.async_set("fan.plug_circ", "on", {"supported_features": 0})
    plug_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.plug_circ",
        entity_id="fan.plug_circ",
        role=ActuatorRole.CIRCULATION_FAN,
    )
    assert _adapter_capability_kind(hass, plug_fan) == "binary"
    row_plug = _serialize_device_row(
        hass,
        plug_fan,
        scope="tent",
        scope_label="Growbox",
        cmd=ActuatorCommand("fan.plug_circ", ActuatorRole.CIRCULATION_FAN, True, level_pct=30.0),
        operating_mode="autopilot",
        now_utc=now,
        lang="de",
        labels=labels_de,
    )
    assert row_plug["capability_kind"] == "binary"
    assert row_plug["actual_label"] == "An"
    assert row_plug["target_label"] == "An"
    assert row_plug["actual_level_pct"] is None
    assert row_plug["target_level_pct"] is None
    assert row_plug["is_converged"] is True

    missing_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.missing_circ",
        entity_id="fan.missing_circ",
        role=ActuatorRole.CIRCULATION_FAN,
    )
    assert _adapter_capability_kind(hass, missing_fan) == "binary"
    hass.states.async_set(
        "fan.var_exh",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 40},
    )
    var_fan = FanActuatorAdapter(
        hass, actuator_id="fan.var_exh", entity_id="fan.var_exh", role=ActuatorRole.EXHAUST_FAN
    )
    assert _adapter_capability_kind(hass, var_fan) == "variable"
    row_var = _serialize_device_row(
        hass,
        var_fan,
        scope="tent",
        scope_label="Growbox",
        cmd=ActuatorCommand("fan.var_exh", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert row_var["actual_label"] == "40%"
    assert row_var["target_label"] == "60%"
    assert row_var["is_converged"] is False

    # Binary humidifier plug shows On with target RH hint instead of a fake percentage.
    hass.states.async_set("switch.room_hum_plug", "on")
    hum_plug = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.room_hum_plug",
        entity_id="switch.room_hum_plug",
        role=ActuatorRole.HUMIDIFIER,
    )
    row_hum_plug = _serialize_device_row(
        hass,
        hum_plug,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=ActuatorCommand("switch.room_hum_plug", ActuatorRole.HUMIDIFIER, True, level_pct=57.0),
        operating_mode="autopilot",
        now_utc=now,
        lang="de",
        labels=labels_de,
    )
    assert row_hum_plug["actual_label"] == "An"
    assert row_hum_plug["target_label"] == "An"
    assert row_hum_plug["target_hint"] == "(Ziel 57 % rF)"
    assert row_hum_plug["is_converged"] is True

    hass.states.async_set("humidifier.tent_hum", "on", {"humidity": 55})
    hum_native = HumidifierActuatorAdapter(
        hass,
        actuator_id="humidifier.tent_hum",
        entity_id="humidifier.tent_hum",
        role=ActuatorRole.HUMIDIFIER,
    )
    assert _adapter_capability_kind(hass, hum_native) == "humidity"
    assert (
        _format_actual_state(
            hass, hum_native, is_on=True, level_pct=55.0, is_unavailable=False, labels=labels_en
        )
        == "55% RH"
    )
    assert (
        _format_actual_state(
            hass, hum_native, is_on=True, level_pct=None, is_unavailable=False, labels=labels_en
        )
        == "On"
    )
    assert (
        _format_target_state(
            ActuatorCommand("humidifier.tent_hum", ActuatorRole.HUMIDIFIER, True, level_pct=60.0),
            role=ActuatorRole.HUMIDIFIER,
            labels=labels_en,
            capability="humidity",
        )
        == "60% RH"
    )
    assert (
        _format_target_state(
            ActuatorCommand("humidifier.tent_hum", ActuatorRole.HUMIDIFIER, True),
            role=ActuatorRole.HUMIDIFIER,
            labels=labels_en,
            capability="humidity",
        )
        == "On"
    )

    hass.states.async_set("climate.room_ac", "heat", {"temperature": 22.5})
    clim_native = ClimateActuatorAdapter(
        hass, actuator_id="climate.room_ac", entity_id="climate.room_ac", role=ActuatorRole.HEATER
    )
    assert _adapter_capability_kind(hass, clim_native) == "temperature"
    assert (
        _format_actual_state(
            hass, clim_native, is_on=True, level_pct=22.5, is_unavailable=False, labels=labels_en
        )
        == "22.5 °C"
    )
    assert (
        _format_actual_state(
            hass, clim_native, is_on=True, level_pct=None, is_unavailable=False, labels=labels_en
        )
        == "On"
    )
    assert (
        _format_target_state(
            ActuatorCommand("climate.room_ac", ActuatorRole.HEATER, True, level_pct=23.0),
            role=ActuatorRole.HEATER,
            labels=labels_en,
            capability="temperature",
        )
        == "23 °C"
    )
    assert (
        _format_target_state(
            ActuatorCommand("climate.room_ac", ActuatorRole.HEATER, True),
            role=ActuatorRole.HEATER,
            labels=labels_en,
            capability="temperature",
        )
        == "On"
    )

    valve_missing = ValveActuatorAdapter(
        hass,
        actuator_id="valve.missing",
        entity_id="valve.missing",
        role=ActuatorRole.IRRIGATION_VALVE,
    )
    assert _adapter_capability_kind(hass, valve_missing) == "binary"
    hass.states.async_set(
        "valve.pos", "open", {"supported_features": int(ValveEntityFeature.SET_POSITION)}
    )
    valve_pos = ValveActuatorAdapter(
        hass, actuator_id="valve.pos", entity_id="valve.pos", role=ActuatorRole.IRRIGATION_VALVE
    )
    assert _adapter_capability_kind(hass, valve_pos) == "variable"

    cover_missing = CoverActuatorAdapter(
        hass,
        actuator_id="cover.missing",
        entity_id="cover.missing",
        role=ActuatorRole.SHADING_COVER,
    )
    assert _adapter_capability_kind(hass, cover_missing) == "binary"
    hass.states.async_set(
        "cover.pos",
        "closed",
        {"supported_features": int(CoverEntityFeature.SET_POSITION), "current_position": 20},
    )
    cover_pos = CoverActuatorAdapter(
        hass, actuator_id="cover.pos", entity_id="cover.pos", role=ActuatorRole.SHADING_COVER
    )
    assert _adapter_capability_kind(hass, cover_pos) == "variable"
    assert (
        _format_actual_state(
            hass, cover_pos, is_on=True, level_pct=80.0, is_unavailable=False, labels=labels_en
        )
        == "Closed (80%)"
    )
    assert (
        _format_actual_state(
            hass, var_fan, is_on=True, level_pct=None, is_unavailable=False, labels=labels_en
        )
        == "On"
    )
    assert (
        _format_target_state(
            ActuatorCommand("fan.var_exh", ActuatorRole.EXHAUST_FAN, True),
            role=ActuatorRole.EXHAUST_FAN,
            labels=labels_en,
            capability="variable",
        )
        == "On"
    )
    assert (
        _format_target_state(
            ActuatorCommand("cover.pos", ActuatorRole.SHADING_COVER, True, level_pct=80.0),
            role=ActuatorRole.SHADING_COVER,
            labels=labels_en,
            capability="variable",
        )
        == "Closed (80%)"
    )
    assert _format_composite_vent_target(20.0, 20.0, labels_de) == "20%"
    assert _format_composite_vent_target(20.0, 30.0, labels_de) == "Zu 20 % · Ab 30 %"

    hass.states.async_set("light.onoff_tent", "on", {"supported_color_modes": ["onoff"]})
    light_bin = LightActuatorAdapter(
        hass,
        actuator_id="light.onoff_tent",
        entity_id="light.onoff_tent",
        role=ActuatorRole.GROW_LIGHT,
    )
    assert _adapter_capability_kind(hass, light_bin) == "binary"


async def test_composite_kwl_ventilation_row_and_channel_helpers(hass: HomeAssistant) -> None:
    """Verify composite Meltem KWL ventilation rows and channel percentage helper edge cases."""
    from homeassistant.components.fan import FanEntityFeature

    from custom_components.kraut_control.adapters import RoomVentilationAdapter
    from custom_components.kraut_control.frontend.widgets import (
        _adapter_capability_kind,
        _read_vent_channel_pct,
        _serialize_device_row,
    )
    from custom_components.kraut_control.i18n import t_section

    labels_de = t_section("de", "actuators_card")
    labels_en = t_section("en", "actuators_card")
    now = dt_util.utcnow()

    hass.states.async_set(
        "fan.kwl_supply",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 20},
    )
    hass.states.async_set(
        "fan.kwl_extract",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 20},
    )
    kwl_comp = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_supply",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_supply",
        extract_fan_entity_id="fan.kwl_extract",
    )
    assert _adapter_capability_kind(hass, kwl_comp) == "variable"
    row_kwl = _serialize_device_row(
        hass,
        kwl_comp,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=ActuatorCommand("fan.kwl_supply", ActuatorRole.ROOM_VENTILATION, True, level_pct=20.0),
        operating_mode="autopilot",
        now_utc=now,
        lang="de",
        labels=labels_de,
    )
    assert row_kwl["is_composite_ventilation"] is True
    assert row_kwl["extract_entity_id"] == "fan.kwl_extract"
    assert row_kwl["name"] == "Raumlüftung (Zu-/Abluft)"
    assert row_kwl["actual_label"] == "Zu 20 % · Ab 20 %"
    assert row_kwl["supply_level_pct"] == 20.0
    assert row_kwl["extract_level_pct"] == 20.0
    assert row_kwl["target_supply_pct"] == 20.0
    assert row_kwl["target_extract_pct"] == 20.0
    assert row_kwl["is_converged"] is True

    hass.states.async_set(
        "fan.kwl_supply",
        "off",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 0},
    )
    hass.states.async_set(
        "fan.kwl_extract",
        "off",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 0},
    )
    row_kwl_off = _serialize_device_row(
        hass,
        kwl_comp,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=ActuatorCommand("fan.kwl_supply", ActuatorRole.ROOM_VENTILATION, False),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert row_kwl_off["actual_is_on"] is False
    assert row_kwl_off["actual_label"] == "Off"
    assert row_kwl_off["target_supply_pct"] == 0.0
    assert row_kwl_off["target_extract_pct"] == 0.0

    kwl_select = RoomVentilationAdapter(
        hass,
        actuator_id="select.kwl",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.kwl",
    )
    assert _adapter_capability_kind(hass, kwl_select) == "variable"
    kwl_missing = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_missing",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_missing",
    )
    assert _adapter_capability_kind(hass, kwl_missing) == "variable"
    hass.states.async_set("number.kwl_spd", "5", {"min": 0, "max": 10})
    assert _read_vent_channel_pct(hass, "number.kwl_spd") == (True, 50.0)
    hass.states.async_set("number.kwl_bad", "not_a_num", {"min": 0, "max": 10})
    assert _read_vent_channel_pct(hass, "number.kwl_bad") == (False, None)
    hass.states.async_set("number.kwl_inf", "nan", {"min": 0, "max": 10})
    assert _read_vent_channel_pct(hass, "number.kwl_inf") == (False, None)
    hass.states.async_set("fan.kwl_bin_on", "on", {})
    assert _read_vent_channel_pct(hass, "fan.kwl_bin_on") == (True, None)
    hass.states.async_set("fan.kwl_bin_off", "off", {})
    assert _read_vent_channel_pct(hass, "fan.kwl_bin_off") == (False, 0.0)
    assert _read_vent_channel_pct(hass, "fan.does_not_exist") == (False, None)


async def test_extend_pause_and_manual_hold_on_tent_and_shared_lung_room(
    hass: HomeAssistant,
) -> None:
    """Verify extending existing pauses and manual holds on tent and shared Lung-Room actuators."""
    entry = await _setup_widget_tent(hass, name="Extend Tent")
    sibling = await _setup_widget_tent(
        hass,
        name="Extend Sibling",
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
    coord = entry.runtime_data.coordinator

    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {
            "entity_id": status_eid,
            "actuator_entity_id": "switch.wt_circ",
            "excluded": True,
            "duration_minutes": 30,
        },
        blocking=True,
    )
    first_until = coord.stored_state.excluded_actuators["switch.wt_circ"]
    assert first_until is not None

    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {
            "entity_id": status_eid,
            "actuator_entity_id": "switch.wt_circ",
            "excluded": True,
            "duration_minutes": 60,
            "extend": True,
        },
        blocking=True,
    )
    extended_until = coord.stored_state.excluded_actuators["switch.wt_circ"]
    assert extended_until is not None
    assert extended_until >= first_until + timedelta(minutes=59)

    # Extending an active manual hold converts it into a timed exclusion beyond the hold deadline.
    hold_deadline = dt_util.utcnow() + timedelta(minutes=25)
    coord.override_tracker.restore_holds({"light.wt_lamp": hold_deadline})
    await coord.async_set_actuator_exclusion(
        "light.wt_lamp", excluded=True, duration_minutes=30, extend=True
    )
    lamp_until = coord.stored_state.excluded_actuators["light.wt_lamp"]
    assert lamp_until is not None
    assert lamp_until >= hold_deadline + timedelta(minutes=29)

    # Extending a shared Lung-Room pause syncs the new deadline to sibling stores.
    await coord.async_set_actuator_exclusion("fan.wt_kwl", excluded=True, duration_minutes=45)
    room_first = coord.stored_state.excluded_actuators["fan.wt_kwl"]
    assert room_first is not None
    await coord.async_set_actuator_exclusion(
        "fan.wt_kwl", excluded=True, duration_minutes=30, extend=True
    )
    room_ext = coord.stored_state.excluded_actuators["fan.wt_kwl"]
    assert room_ext is not None
    assert room_ext >= room_first + timedelta(minutes=29)
    assert (
        sibling.runtime_data.coordinator.stored_state.excluded_actuators["fan.wt_kwl"] == room_ext
    )


async def test_climate_targets_ws_and_dark_intervals(hass: HomeAssistant) -> None:
    """Verify climate_targets WS endpoint, DST-safe dark intervals, and edge modes."""
    from datetime import UTC, datetime, time
    from zoneinfo import ZoneInfo

    from custom_components.kraut_control.frontend import build_climate_targets_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_CLIMATE_TARGETS
    from custom_components.kraut_control.frontend.widgets import _compute_dark_intervals_utc

    berlin = ZoneInfo("Europe/Berlin")
    # Spring-forward DST transition week (2026-03-29 in Europe/Berlin)
    now_local = datetime(2026, 3, 30, 12, 0, tzinfo=berlin)
    now_utc = now_local.astimezone(UTC)

    normal_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(6, 0),
        hours_on=18.0,
        lock_light_off=False,
        lookback_days=3,
    )
    assert len(normal_iv) >= 3
    for start_s, end_s in normal_iv:
        assert datetime.fromisoformat(end_s) > datetime.fromisoformat(start_s)

    # Overnight wrap (10:00 -> 04:00)
    overnight_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(10, 0),
        hours_on=18.0,
        lock_light_off=False,
        lookback_days=2,
    )
    assert len(overnight_iv) >= 2

    dark_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(6, 0),
        hours_on=0.0,
        lock_light_off=True,
        lookback_days=2,
    )
    assert len(dark_iv) == 1

    light_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(6, 0),
        hours_on=24.0,
        lock_light_off=False,
        lookback_days=2,
    )
    assert light_iv == []

    # DST spring-forward 23h day with 23.5h lights_on makes next_on_utc <= off_utc;
    # ensure that inverted interval is skipped cleanly.
    short_dst_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(1, 0),
        hours_on=23.5,
        lock_light_off=False,
        lookback_days=2,
    )
    assert isinstance(short_dst_iv, list)

    empty_res = build_climate_targets_response(hass, language="de")
    assert empty_res["found"] is False
    assert "heading" in empty_res["labels"]

    missing_res = build_climate_targets_response(hass, growbox="Ghost Tent", language="de")
    assert missing_res["found"] is False
    assert "Ghost Tent" in missing_res["empty_message"]

    entry = await _setup_widget_tent(hass, name="Chart Tent")
    coord = entry.runtime_data.coordinator
    ws_handlers = hass.data["websocket_api"]
    assert WS_TYPE_CLIMATE_TARGETS in ws_handlers
    ws_handler, _ = ws_handlers[WS_TYPE_CLIMATE_TARGETS]

    conn = MagicMock()
    ws_handler(
        hass,
        conn,
        {"id": 105, "type": WS_TYPE_CLIMATE_TARGETS, "growbox": "Chart Tent", "language": "de"},
    )
    res = conn.send_result.call_args[0][1]
    assert res["found"] is True
    assert res["growbox"] == "Chart Tent"
    assert res["entities"]["vpd"] is not None
    assert res["entities"]["temp"] is not None
    assert res["entities"]["rh"] is not None
    assert res["targets"]["vpd_kpa"] is not None
    assert len(res["targets"]["day_temp_c"]) == 2
    assert len(res["targets"]["night_temp_c"]) == 2
    assert len(res["targets"]["rh_pct"]) == 2
    assert res["targets"]["hard_max_rh_pct"] > 0
    assert res["photoperiod"]["mode"] == "normal"
    assert isinstance(res["dark_intervals"], list)
    assert res["labels"]["tab_vpd"] == "Blatt-VPD"

    await coord.async_select_phase_option("curing")
    await hass.async_block_till_done()
    curing_res = build_climate_targets_response(hass, growbox="Chart Tent", language="en")
    assert curing_res["found"] is True
    assert curing_res["photoperiod"]["mode"] == "continuous_dark"
    assert curing_res["targets"]["vpd_kpa"] is None
    assert len(curing_res["dark_intervals"]) == 1

    from custom_components.kraut_control.const import (
        CONF_AUTOFLOWER_HOURS_ON,
        CONF_GENETICS_TYPE,
    )

    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_GENETICS_TYPE: "autoflower"},
        options={**entry.options, CONF_AUTOFLOWER_HOURS_ON: 24.0},
    )
    await hass.async_block_till_done()
    await entry.runtime_data.coordinator.async_select_phase_option("early_veg")
    await hass.async_block_till_done()
    cont_res = build_climate_targets_response(hass, growbox="Chart Tent", language="en")
    assert cont_res["found"] is True
    assert cont_res["photoperiod"]["mode"] == "continuous_light"
    assert cont_res["dark_intervals"] == []
    assert cont_res["unavailable"] == {"vpd": False, "temp": False, "rh": False}

    # Unavailable entity states surface honest unavailability flags without leaking stale live floats
    temp_eid = cont_res["entities"]["temp"]
    assert isinstance(temp_eid, str)
    hass.states.async_set(temp_eid, "unavailable")
    unavail_res = build_climate_targets_response(hass, growbox="Chart Tent", language="en")
    assert unavail_res["unavailable"]["temp"] is True
    assert unavail_res["live"]["temp_c"] is None


async def test_r10_switched_dimmer_uis_widgets_light_cycle_and_numeric_guards(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """R10-03/R10-05/R10-07: SwitchedDimmer+UIS in light_cycle/actuators/nav & finite guards."""
    from dataclasses import replace

    from homeassistant.components.fan import FanEntityFeature
    from homeassistant.helpers import device_registry as dr

    from custom_components.kraut_control.adapters.base import variable_if_feature
    from custom_components.kraut_control.const import (
        CONF_ELECTRICITY_PRICE_PER_KWH,
        CONF_GROW_LIGHT_POWER_SWITCH,
    )
    from custom_components.kraut_control.frontend import (
        build_journal_response,
        build_nav_summary_response,
    )
    from custom_components.kraut_control.frontend.widgets.actuators import (
        _format_actual_state,
        _read_vent_channel_pct,
    )

    freezer.move_to(datetime(2026, 6, 15, 2, 0, tzinfo=dt_util.get_default_time_zone()))

    hass.states.async_set("sensor.sd_t", "24.0")
    hass.states.async_set("sensor.sd_h", "55.0")
    hass.states.async_set("switch.sd_relay", "on", {"friendly_name": "LED Relay"})
    # Share one device for UIS dimmer + mode select so the factory auto-discovers UIS mode.
    uis_entry = MockConfigEntry(domain="ac_infinity", title="UIS Controller")
    uis_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    uis_dev = dev_reg.async_get_or_create(
        config_entry_id=uis_entry.entry_id,
        identifiers={("ac_infinity", "uis_port_led")},
        name="UIS LED Port",
    )
    ent_reg = er.async_get(hass)
    num_reg = ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "uis_led_on_power",
        suggested_object_id="sd_uis_on_power_level",
        device_id=uis_dev.id,
        config_entry=uis_entry,
    )
    mode_reg = ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "uis_led_active_mode",
        suggested_object_id="sd_uis_active_mode",
        device_id=uis_dev.id,
        config_entry=uis_entry,
    )
    hass.states.async_set(
        num_reg.entity_id,
        "4",
        {"friendly_name": "LED UIS Dimmer", "min": 0, "max": 10, "step": 1},
    )
    hass.states.async_set(mode_reg.entity_id, "Auto", {"options": ["Off", "On", "Auto", "VPD"]})

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Switched UIS Tent",
        data={
            CONF_NAME: "Switched UIS Tent",
            CONF_TEMP_SENSORS: ["sensor.sd_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.sd_h"],
            CONF_INITIAL_PHASE: GrowthPhase.EARLY_FLOWER.value,
            CONF_OPERATING_MODE: OperatingMode.AUTOPILOT.value,
            CONF_LIGHTS_ON_TIME: "10:00:00",
            CONF_GROW_LIGHT: num_reg.entity_id,
            CONF_GROW_LIGHT_POWER_SWITCH: "switch.sd_relay",
        },
        options={
            CONF_ELECTRICITY_PRICE_PER_KWH: None,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    light_adapter = next(a for a in coord.adapters.values() if a.role is ActuatorRole.GROW_LIGHT)

    # R10-05 (XB-03): mode_conflict and UIS step formatting on SwitchedDimmerAdapter
    ov = build_actuator_overview_response(hass, growbox="Switched UIS Tent", language="en")
    light_row = next(d for d in ov["devices"] if d["actuator_id"] == light_adapter.actuator_id)
    assert light_row["control_state"] == "mode_conflict"
    assert light_row["actual_label"] == "Level 4 (40%)"

    nav = build_nav_summary_response(hass, growbox="Switched UIS Tent", language="en")
    assert nav["devices_fault"] == 1
    assert "switch.sd_relay" in nav["actuator_entity_ids"]
    assert num_reg.entity_id in nav["actuator_entity_ids"]
    assert mode_reg.entity_id in nav["actuator_entity_ids"]

    # R10-03: light_cycle suppresses inspection_light_active during guarded dark period
    # and honors thermal_shutoff_latched.
    coord.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(minutes=10)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=True,
    )
    if coord.data is not None:
        coord.data = replace(
            coord.data,
            result=replace(
                coord.data.result,
                counters=replace(coord.data.result.counters, thermal_shutoff_latched=True),
            ),
        )
    lc = build_light_cycle_response(hass, growbox="Switched UIS Tent", language="en")
    assert lc["is_dimmable"] is True
    assert lc["sunrise_ramp_minutes"] > 0.0
    assert lc["sunset_ramp_minutes"] > 0.0
    assert lc["inspection_light_active"] is False
    assert lc["thermal_shutoff_active"] is True

    # R10-03: switch.* primary key backed by SwitchedDimmerAdapter still reports dimmable.
    orig_data = dict(entry.data)
    hass.config_entries.async_update_entry(
        entry,
        data={**orig_data, CONF_GROW_LIGHT: "switch.sd_relay"},
    )
    await hass.async_block_till_done()
    entry.runtime_data.coordinator.adapters["switch.sd_relay"] = light_adapter
    lc_sw = build_light_cycle_response(hass, growbox="Switched UIS Tent", language="en")
    assert lc_sw["is_dimmable"] is True
    assert lc_sw["sunrise_ramp_minutes"] > 0.0
    assert lc_sw["actual_light_unavailable"] is False

    # Unavailable grow-light entity reports actual_light_unavailable honestly instead of "off"
    prev_relay_state = hass.states.get("switch.sd_relay")
    hass.states.async_set("switch.sd_relay", "unavailable")
    lc_unavail = build_light_cycle_response(hass, growbox="Switched UIS Tent", language="en")
    assert lc_unavail["actual_light_unavailable"] is True
    assert lc_unavail["actual_light_is_on"] is None
    assert lc_unavail["current_light_pct"] is None
    if prev_relay_state is not None:
        hass.states.async_set(
            "switch.sd_relay", prev_relay_state.state, prev_relay_state.attributes
        )

    # R10-07: journal survives None electricity_price_per_kwh without crashing
    jr = build_journal_response(hass, growbox="Switched UIS Tent", language="en")
    assert jr["found"] is True
    assert jr["runs"][0]["estimated_cost"] is not None
    assert jr["runs"][0]["estimated_cost"] >= 0.0

    # R10-07: actuators numeric/finite guards
    hass.states.async_set("fan.bool_feat", "on", {"supported_features": True})
    assert variable_if_feature(hass, "fan.bool_feat", FanEntityFeature.SET_SPEED) == "binary"

    hass.states.async_set("number.bad_minmax", "5", {"min": float("nan"), "max": True})
    assert _read_vent_channel_pct(hass, "number.bad_minmax") == (True, 5.0)

    hass.states.async_set(num_reg.entity_id, "inf", {"min": 0, "max": 10})
    lbl = _format_actual_state(
        hass,
        light_adapter,
        is_on=True,
        level_pct=40.0,
        is_unavailable=False,
        labels={
            "state_step": "Step {step} ({pct}%)",
            "state_on": "On",
            "state_off": "Off",
            "state_unavailable": "Unavailable",
        },
        capability="variable",
    )
    assert lbl == "Step 4 (40%)"


async def test_r10_shared_lung_room_operating_mode_truthfulness(
    hass: HomeAssistant,
) -> None:
    """R10-06: Shared Lung Room stays 'active' in actuators & anchors on autopilot member."""
    from custom_components.kraut_control.frontend import build_dashboard_config

    tent_standby = await _setup_widget_tent(
        hass,
        name="Standby Box",
        operating_mode=OperatingMode.STANDBY.value,
        with_light=False,
        with_irrigation=False,
        with_lung_room=True,
    )
    tent_auto = await _setup_widget_tent(
        hass,
        name="Active Box",
        operating_mode=OperatingMode.AUTOPILOT.value,
        with_light=False,
        with_irrigation=False,
        with_lung_room=True,
        share_lung_room_from=tent_standby,
    )
    await tent_standby.runtime_data.coordinator.async_refresh()
    await tent_auto.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    # Even when queried via Standby Box, shared room devices MUST show 'active' (not 'standby')
    room_ov = build_actuator_overview_response(
        hass, growbox="Standby Box", scope="lung_room", language="en"
    )
    assert room_ov["found"] is True
    kwl_row = next(d for d in room_ov["devices"] if d["actuator_id"] == "fan.wt_kwl")
    assert kwl_row["control_state"] == "active"

    # Lung Room dashboard tab anchors on Active Box (AUTOPILOT member)
    dash = build_dashboard_config(hass, language="en")
    lr_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")
    act_card = next(
        c
        for sec in lr_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-actuators-card"
    )
    assert act_card["growbox"] == "Active Box"


async def test_widget_unavailable_and_optional_status_tile_branches(
    hass: HomeAssistant,
) -> None:
    """Cover unavailable telemetry, missing light adapter, and disabled status-card sub-entities."""
    from custom_components.kraut_control.entity_state import (
        is_present_but_unavailable as _is_entity_unavailable,
    )
    from custom_components.kraut_control.frontend.dashboard.common import (
        _build_status_alert_configs,
        _build_status_tiles,
    )
    from custom_components.kraut_control.frontend.widgets.climate import (
        build_climate_targets_response,
    )
    from custom_components.kraut_control.frontend.widgets.light_cycle import (
        _read_light_telemetry,
    )

    assert _is_entity_unavailable(hass, None) is False

    entry = await _setup_widget_tent(
        hass,
        name="Edge Branch Tent",
        with_light=True,
        with_irrigation=True,
        with_lung_room=False,
    )
    coord = entry.runtime_data.coordinator
    now_utc = dt_util.utcnow()

    # Light telemetry: missing adapter falls back to HA state machine; lamp off -> 0.0%.
    from custom_components.kraut_control.bindings import get_role_control

    light_eid = str(get_role_control(entry.data, ActuatorRole.GROW_LIGHT))
    hass.states.async_set(light_eid, STATE_UNAVAILABLE)
    assert _read_light_telemetry(hass, {}, light_eid, now_utc) == (
        None,
        True,
        None,
        None,
        None,
    )
    hass.states.async_set(light_eid, "off")
    off_tel = _read_light_telemetry(hass, coord.adapters, light_eid, now_utc)
    assert off_tel[0] is False
    assert off_tel[1] is False
    assert off_tel[2] == 0.0

    # Climate targets: unavailable VPD & RH mask live readings; coord.data=None leaves live None.
    entity_reg = er.async_get(hass)
    vpd_eid = entity_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "leaf_vpd")
    )
    rh_eid = entity_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "canopy_humidity")
    )
    assert vpd_eid is not None and rh_eid is not None
    hass.states.async_set(vpd_eid, STATE_UNAVAILABLE)
    hass.states.async_set(rh_eid, STATE_UNAVAILABLE)
    clim_unavail = build_climate_targets_response(hass, growbox="Edge Branch Tent", language="en")
    assert clim_unavail["unavailable"]["vpd"] is True
    assert clim_unavail["unavailable"]["rh"] is True
    assert clim_unavail["live"]["vpd_kpa"] is None
    assert clim_unavail["live"]["rh_pct"] is None

    saved_data = coord.data
    coord.data = None
    try:
        clim_no_data = build_climate_targets_response(
            hass, growbox="Edge Branch Tent", language="en"
        )
        assert clim_no_data["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    finally:
        coord.data = saved_data

    # Status card builder: blank irrigation zone label omits alert context; disabling optional
    # resume/timer/alert entities cleanly omits those optional status-card config keys.
    irr_sub = coord.irrigation_zone_subentries[0]
    hass.config_entries.async_update_subentry(
        entry, irr_sub, title="   ", data={**irr_sub.data, CONF_ZONE_NAME: "   "}
    )
    await hass.async_block_till_done()
    alerts_blank = _build_status_alert_configs(entity_reg, entry)
    lock_alert = next(a for a in alerts_blank if a["kind"] == "irrigation_lockout")
    assert "context" not in lock_alert

    for platform, key, sid in (
        ("button", "resume_autopilot", None),
        ("sensor", "maintenance_pause_ends_at", None),
        ("sensor", "manual_hold_ends_at", None),
        ("binary_sensor", "dark_period_light_leak", None),
        ("binary_sensor", "device_fault", None),
        ("binary_sensor", "sensor_degraded", None),
        ("binary_sensor", "condensation_risk", None),
        ("binary_sensor", "irrigation_lockout", irr_sub.subentry_id),
    ):
        eid = entity_reg.async_get_entity_id(
            platform, DOMAIN, entity_unique_id(entry.entry_id, key, subentry_id=sid)
        )
        if eid is not None:
            entity_reg.async_update_entity(eid, disabled_by=er.RegistryEntryDisabler.USER)

    tiles = _build_status_tiles(entity_reg, entry)
    assert len(tiles) == 1
    assert "resume_entity" not in tiles[0]
    assert "maintenance_pause_ends_entity" not in tiles[0]
    assert "manual_hold_ends_entity" not in tiles[0]
    assert "alerts" not in tiles[0]


async def test_step1_mold_alert_detail_and_layout_edge_branches(hass: HomeAssistant) -> None:
    """Cover mold alert detail attributes, lung-room status fallback, and fine-offset spans."""
    from dataclasses import replace

    from custom_components.kraut_control.binary_sensor import (
        KrautControlLungRoomMoldRiskBinarySensor,
        _condensation_risk_attributes,
        _format_mold_alert_detail,
    )
    from custom_components.kraut_control.const import (
        CONF_INITIAL_PHASE,
        CONF_ROOM_TEMP_SENSORS,
        CONF_TEMP_SENSORS,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.frontend.dashboard.lung_rooms_view import (
        _build_lung_room_status_section,
    )
    from custom_components.kraut_control.frontend.dashboard.sections_climate import (
        _build_fine_offsets_section,
    )
    from custom_components.kraut_control.i18n import t_section

    # Combined RH + dew-point spread detail formatting (EN & DE)
    both_en = _format_mold_alert_detail(
        lang="en",
        rh_pct=56.2,
        max_rh_pct=52.0,
        condensation_risk=True,
        dew_point_spread_c=1.8,
        min_dew_point_spread_c=2.5,
    )
    assert "56.2% RH > max 52%" in both_en
    assert "Dew-point spread 1.8 °C < 2.5 °C" in both_en
    assert (
        _format_mold_alert_detail(
            lang="de",
            rh_pct=45.0,
            max_rh_pct=52.0,
            condensation_risk=False,
            dew_point_spread_c=6.0,
            min_dew_point_spread_c=2.5,
        )
        == ""
    )

    hass.states.async_set("sensor.s1_temp", "25.0")
    hass.states.async_set("sensor.s1_rh", "58.0")
    hass.states.async_set("sensor.s1_room_temp", "21.0")
    hass.states.async_set("sensor.s1_room_rh", "68.0")
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Step1 Tent",
        data={
            CONF_NAME: "Step1 Tent",
            CONF_TEMP_SENSORS: ["sensor.s1_temp"],
            CONF_HUMIDITY_SENSORS: ["sensor.s1_rh"],
            CONF_INITIAL_PHASE: GrowthPhase.LATE_FLOWER.value,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Step1 Room",
                "unique_id": "step1_room",
                "data": {
                    CONF_ROOM_NAME: "Step1 Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.s1_room_temp"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.s1_room_rh"],
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    lung_sub = coord.lung_room_subentry
    assert lung_sub is not None

    # Condensation & lung-room mold sensor attributes when metrics present vs None
    cond_attrs = _condensation_risk_attributes(coord)
    assert "detail" in cond_attrs and cond_attrs["relative_humidity_pct"] == 58.0

    lung_mold_sensor = KrautControlLungRoomMoldRiskBinarySensor(coord, lung_sub)
    mold_attrs = lung_mold_sensor.extra_state_attributes
    assert mold_attrs is not None and "detail" in mold_attrs

    orig_data = coord.data
    coord.data = replace(
        orig_data,
        result=replace(orig_data.result, growbox_metrics=None, lung_room_metrics=None),
    )
    try:
        assert _condensation_risk_attributes(coord) == {}
        assert lung_mold_sensor.extra_state_attributes == {}
    finally:
        coord.data = orig_data

    # Lung room status section falls back cleanly to markdown when lung_room_status is disabled,
    # and omits alerts when lung_room_mold_risk is disabled.
    labels = t_section("en", "dashboard")
    mold_eid = entity_reg.async_get_entity_id(
        "binary_sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "lung_room_mold_risk", subentry_id=lung_sub.subentry_id),
    )
    assert mold_eid is not None
    entity_reg.async_update_entity(mold_eid, disabled_by=er.RegistryEntryDisabler.USER)
    sec_no_mold = _build_lung_room_status_section(
        entity_reg,
        entry,
        lung_sub,
        room_key="step1_room",
        room_title="Step1 Room",
        tent_names="Step1 Tent",
        multi_room=False,
        labels=labels,
        include_activity=False,
        shared_room_status_eids={},
    )
    status_card = next(
        c for c in sec_no_mold["cards"] if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "alerts" not in status_card

    room_status_eid = entity_reg.async_get_entity_id(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "lung_room_status", subentry_id=lung_sub.subentry_id),
    )
    assert room_status_eid is not None
    entity_reg.async_update_entity(room_status_eid, disabled_by=er.RegistryEntryDisabler.USER)
    sec_fallback = _build_lung_room_status_section(
        entity_reg,
        entry,
        lung_sub,
        room_key="step1_room",
        room_title="Step1 Room",
        tent_names="Step1 Tent",
        multi_room=False,
        labels=labels,
        include_activity=False,
        shared_room_status_eids={},
    )
    assert any(c.get("type") == "markdown" for c in sec_fallback["cards"])

    # Fine Offsets section: column_span=2 without climate (3 x 8-col row), column_span=1, and <3 tiles
    climate_eid = entity_reg.async_get_entity_id(
        "climate", DOMAIN, entity_unique_id(entry.entry_id, "growbox_climate")
    )
    if climate_eid is not None:
        entity_reg.async_update_entity(climate_eid, disabled_by=er.RegistryEntryDisabler.USER)
    sec_no_climate = _build_fine_offsets_section(entity_reg, entry, labels=labels, column_span=2)
    assert sec_no_climate is not None and sec_no_climate["column_span"] == 2
    assert all(
        c["grid_options"]["columns"] == 8
        for c in sec_no_climate["cards"]
        if c.get("type") == "tile"
    )

    vpd_off_eid = entity_reg.async_get_entity_id(
        "number", DOMAIN, entity_unique_id(entry.entry_id, "vpd_offset")
    )
    assert vpd_off_eid is not None
    entity_reg.async_update_entity(vpd_off_eid, disabled_by=er.RegistryEntryDisabler.USER)
    sec_span1 = _build_fine_offsets_section(entity_reg, entry, labels=labels, column_span=1)
    assert sec_span1 is not None and "column_span" not in sec_span1
    sec_span2 = _build_fine_offsets_section(entity_reg, entry, labels=labels, column_span=2)
    assert sec_span2 is not None and sec_span2["column_span"] == 2


async def test_irrigation_overview_widget_and_ws_handler(hass: HomeAssistant) -> None:
    """Cover irrigation_overview payload builder across modes, VWC bands, drift, lockouts, and WS."""
    from dataclasses import replace

    from custom_components.kraut_control.const import (
        CONF_EC_SENSOR,
        CONF_INITIAL_PHASE,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_PH_SENSOR,
        CONF_PULSE_SECONDS,
        CONF_SOIL_MOISTURE_SENSOR,
        CONF_SUBSTRATE_TYPE,
        CONF_TEMP_SENSORS,
        CONF_WATER_TEMP_SENSOR,
        CONF_ZONE_NAME,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.coordinator.irrigation import IrrigationZoneRuntime
    from custom_components.kraut_control.engine import (
        IrrigationMode,
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
        SubstrateType,
    )
    from custom_components.kraut_control.frontend import build_irrigation_overview_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_IRRIGATION_OVERVIEW
    from custom_components.kraut_control.frontend.widgets.irrigation import (
        _classify_vwc_status,
        _status_severity,
    )

    # Not-found payload when no growboxes exist
    missing = build_irrigation_overview_response(hass, growbox="Ghost Tent", language="en")
    assert missing["found"] is False
    assert missing["zones"] == []

    # Pure severity & VWC classification edge cases
    assert _status_severity(IrrigationZoneStatus.LOCKED_LEAK) == "error"
    assert _status_severity(IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE) == "warning"
    assert _status_severity(IrrigationZoneStatus.SENSOR_UNAVAILABLE) == "warning"
    assert _status_severity(IrrigationZoneStatus.PULSING) == "active"
    assert _status_severity(IrrigationZoneStatus.SOAKING) == "info"
    assert _status_severity(IrrigationZoneStatus.DARK_WINDOW_BLOCKED) == "info"
    assert _status_severity(IrrigationZoneStatus.STANDBY) == "info"
    assert _status_severity(IrrigationZoneStatus.IDLE) == "ok"
    assert _classify_vwc_status(has_vwc_sensor=False, vwc_pct=45.0, low=35.0, high=62.0) == "none"
    assert (
        _classify_vwc_status(has_vwc_sensor=True, vwc_pct=None, low=35.0, high=62.0)
        == "unavailable"
    )
    assert _classify_vwc_status(has_vwc_sensor=True, vwc_pct=30.0, low=35.0, high=62.0) == "dry"
    assert _classify_vwc_status(has_vwc_sensor=True, vwc_pct=70.0, low=35.0, high=62.0) == "wet"
    assert _classify_vwc_status(has_vwc_sensor=True, vwc_pct=46.5, low=35.0, high=62.0) == "in_band"

    # Seed sensors for 2 zones: Zone 1 (Coco VWC + EC/pH/Water temp), Zone 2 (Interval-only)
    hass.states.async_set("sensor.irr_t_temp", "24.8")
    hass.states.async_set("sensor.irr_t_rh", "50.0")
    hass.states.async_set("switch.irr_z1_pump", "off")
    hass.states.async_set("switch.irr_z2_valve", "off")
    hass.states.async_set("sensor.irr_z1_vwc", "46.5")
    hass.states.async_set("sensor.irr_z1_ec", "0.2")  # low drift (< 0.4)
    hass.states.async_set("sensor.irr_z1_ph", "7.3")  # high drift (> 6.8)
    hass.states.async_set("sensor.irr_z1_wtemp", STATE_UNAVAILABLE)

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Irr Widget Tent",
        data={
            CONF_NAME: "Irr Widget Tent",
            CONF_TEMP_SENSORS: ["sensor.irr_t_temp"],
            CONF_HUMIDITY_SENSORS: ["sensor.irr_t_rh"],
            CONF_INITIAL_PHASE: GrowthPhase.LATE_FLOWER.value,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco Drip",
                "unique_id": "irr_z1",
                "data": {
                    CONF_ZONE_NAME: "Coco Drip",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_z1_pump",
                    CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL.value,
                    CONF_IRRIGATION_MODE: IrrigationMode.MOISTURE_AUTOPILOT.value,
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.irr_z1_vwc",
                    CONF_EC_SENSOR: "sensor.irr_z1_ec",
                    CONF_PH_SENSOR: "sensor.irr_z1_ph",
                    CONF_WATER_TEMP_SENSOR: "sensor.irr_z1_wtemp",
                    CONF_PULSE_SECONDS: 15,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Soil Interval",
                "unique_id": "irr_z2",
                "data": {
                    CONF_ZONE_NAME: "Soil Interval",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_z2_valve",
                    CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
                    CONF_IRRIGATION_MODE: IrrigationMode.INTERVAL.value,
                    CONF_INTERVAL_HOURS: 12.5,
                    CONF_PULSE_SECONDS: 20,
                },
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # 1) Normal multi-zone response (EN & DE)
    res_en = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
    assert res_en["found"] is True
    assert len(res_en["zones"]) == 2
    z1, z2 = res_en["zones"]
    assert z1["name"] == "Coco Drip"
    assert z1["target_vwc_band"] == (35.0, 62.0)
    assert z1["vwc_status"] == "in_band"
    assert z1["ec"]["status"] == "low"
    assert z1["ph"]["status"] == "high"
    assert z1["water_temp"]["status"] == "unavailable"
    assert z1["can_water_now"] is True
    assert z1["can_reset_lockout"] is False

    assert z2["name"] == "Soil Interval"
    assert z2["has_vwc_sensor"] is False
    assert z2["vwc_status"] == "none"
    assert z2["mode_label"] == "Interval (12.5h)"
    assert z2["ec"] is None and z2["ph"] is None and z2["water_temp"] is None

    res_de = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="de")
    assert res_de["zones"][0]["substrate_label"] == "Coco / Steinwolle"
    assert res_de["zones"][1]["mode_label"] == "Intervall (12,5 h)"
    assert res_de["operating_mode_entity_id"] is not None
    assert res_de["phase_entity_id"] is not None

    # 2) Active pulse (with & without next_transition_utc), soaking, lockout, and coord.data=None
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    rt1 = orig_data.irrigation_zones[z1_sid]
    now_utc = dt_util.utcnow()

    # Pulsing with explicit next_transition_utc + soaking with soak_until fallback
    pulsing_rt = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.PULSING,
            next_transition_utc=now_utc + timedelta(seconds=12),
            state=replace(rt1.result.state, pulse_started_at=now_utc, pulse_target_seconds=15.0),
        ),
    )
    coord.data = replace(
        orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: pulsing_rt}
    )
    pulsing_res = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
    assert pulsing_res["zones"][0]["is_pulsing"] is True
    assert pulsing_res["zones"][0]["pulse_ends_at_iso"] is not None
    assert pulsing_res["zones"][0]["can_water_now"] is False

    # Pulsing without next_transition_utc uses pulse_started_at + pulse_target_seconds
    pulsing_fallback = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.MANUAL_PULSE,
            next_transition_utc=None,
            state=replace(rt1.result.state, pulse_started_at=now_utc, pulse_target_seconds=15.0),
        ),
    )
    coord.data = replace(
        orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: pulsing_fallback}
    )
    assert (
        build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")["zones"][
            0
        ]["pulse_ends_at_iso"]
        is not None
    )

    # Soaking + last_completed_watering_at + lockout state
    soaking_rt = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.SOAKING,
            next_transition_utc=None,
            state=replace(
                rt1.result.state,
                soak_until=now_utc + timedelta(minutes=5),
                last_completed_watering_at=now_utc - timedelta(minutes=10),
                pulses_in_current_cycle=2,
            ),
        ),
    )
    coord.data = replace(
        orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: soaking_rt}
    )
    soak_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
        "zones"
    ][0]
    assert soak_z["is_soaking"] is True
    assert soak_z["soak_until_iso"] is not None
    assert soak_z["last_watered_iso"] is not None
    assert soak_z["pulses_in_cycle"] == 2

    locked_rt = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
            state=replace(
                rt1.result.state,
                locked_status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
            ),
        ),
    )
    coord.data = replace(
        orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: locked_rt}
    )
    locked_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="de")[
        "zones"
    ][0]
    assert locked_z["is_locked"] is True
    assert locked_z["can_reset_lockout"] is True
    assert locked_z["can_water_now"] is False
    assert locked_z["lockout_reason"] == "kein Bodenfeuchte-Anstieg nach Bewässerung"

    # Advisor localized formatting, budget-capped effective_pulse_seconds, and next_interval_at_iso
    z2_sid = coord.irrigation_zone_subentries[1].subentry_id
    rt2 = orig_data.irrigation_zones[z2_sid]
    advisor_rt = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            advisor_recommendation="Irrigate Coco Drip for 5s (dryback_reached)",
            advisor_reason_key="dryback_reached",
            advisor_pulse_seconds=5.0,
            state=replace(rt1.result.state, daily_runtime_seconds=175.0),
        ),
    )
    interval_rt = IrrigationZoneRuntime(
        config=rt2.config,
        telemetry=rt2.telemetry,
        result=replace(
            rt2.result,
            status=IrrigationZoneStatus.IDLE,
            advisor_recommendation="Legacy custom recommendation",
            advisor_reason_key=None,
            advisor_pulse_seconds=None,
            state=replace(
                rt2.result.state, last_completed_watering_at=now_utc - timedelta(hours=2)
            ),
        ),
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={
            **orig_data.irrigation_zones,
            z1_sid: advisor_rt,
            z2_sid: interval_rt,
        },
    )
    adv_en = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
    adv_de = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="de")
    assert (
        adv_en["zones"][0]["advisor_recommendation"] == "Irrigate for 5 s (dryback target reached)"
    )
    assert adv_de["zones"][0]["advisor_recommendation"] == "Für 5 s gießen (Dryback-Ziel erreicht)"
    assert adv_en["zones"][0]["effective_pulse_seconds"] == 5.0
    assert adv_en["zones"][0]["pulse_cap_reason"] == "budget"
    assert adv_en["zones"][0]["next_interval_at_iso"] is None
    assert adv_en["zones"][1]["advisor_recommendation"] == "Legacy custom recommendation"
    assert adv_en["zones"][1]["next_interval_at_iso"] is not None

    # Watchdog cap vs budget cap, zero daily_max_s, rounded drift boundary, active lockout condition,
    # and actuator unavailable/excluded honesty
    from datetime import time

    from custom_components.kraut_control.frontend.widgets.irrigation import (
        _compute_next_interval_iso,
    )

    watchdog_rt = IrrigationZoneRuntime(
        config=replace(rt1.config, pulse_seconds=60.0, max_pulse_watchdog_seconds=30.0),
        telemetry=replace(rt1.telemetry, water_temp_c=24.04, soil_moisture_vwc_pct=34.96),
        result=replace(rt1.result, state=replace(rt1.result.state, daily_runtime_seconds=0.0)),
    )
    zero_cap_rt = IrrigationZoneRuntime(
        config=replace(rt2.config, daily_max_seconds=0.0),
        telemetry=rt2.telemetry,
        result=rt2.result,
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={
            **orig_data.irrigation_zones,
            z1_sid: watchdog_rt,
            z2_sid: zero_cap_rt,
        },
    )
    cap_res = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
    assert cap_res["zones"][0]["effective_pulse_seconds"] == 30.0
    assert cap_res["zones"][0]["pulse_cap_reason"] == "watchdog"
    assert cap_res["zones"][0]["water_temp"]["value"] == 24.0
    assert cap_res["zones"][0]["water_temp"]["status"] == "ok"
    assert cap_res["zones"][0]["vwc_pct"] == 35.0
    assert cap_res["zones"][0]["vwc_status"] == "in_band"
    assert cap_res["zones"][1]["effective_pulse_seconds"] == 0.0
    assert cap_res["zones"][1]["can_water_now"] is False

    # Tied budget & pulse watchdog boundary (remaining == pulse_seconds > watchdog vs remaining == effective)
    tied_budget_rt = IrrigationZoneRuntime(
        config=replace(rt1.config, pulse_seconds=20.0, max_pulse_watchdog_seconds=60.0),
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            state=replace(rt1.result.state, daily_runtime_seconds=165.0),
        ),
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={**orig_data.irrigation_zones, z1_sid: tied_budget_rt},
    )
    assert (
        build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")["zones"][
            0
        ]["pulse_cap_reason"]
        == "budget"
    )
    # Exact tie where remaining_budget == min(pulse, watchdog) and watchdog == pulse (fallback budget branch)
    tied_eq_rt = IrrigationZoneRuntime(
        config=replace(
            rt1.config,
            pulse_seconds=20.0,
            max_pulse_watchdog_seconds=20.0,
            daily_max_seconds=20.0,
        ),
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            state=replace(rt1.result.state, daily_runtime_seconds=0.05),
        ),
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={**orig_data.irrigation_zones, z1_sid: tied_eq_rt},
    )
    assert (
        build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")["zones"][
            0
        ]["pulse_cap_reason"]
        == "budget"
    )

    # Live leak/empty-reservoir lockout blocks reset_lockout until condition clears
    live_leak_lock = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=replace(rt1.telemetry, leak_detected=True),
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.LOCKED_LEAK,
            state=replace(rt1.result.state, locked_status=IrrigationZoneStatus.LOCKED_LEAK),
        ),
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={**orig_data.irrigation_zones, z1_sid: live_leak_lock},
    )
    leak_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
        "zones"
    ][0]
    assert leak_z["lockout_condition_active"] is True
    assert leak_z["can_reset_lockout"] is False

    # Actuator unavailable & actuator excluded escalate severity to warning and disable Water now
    coord.data = orig_data
    hass.states.async_set("switch.irr_z1_pump", STATE_UNAVAILABLE)
    unavail_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
        "zones"
    ][0]
    assert unavail_z["actuator_unavailable"] is True
    assert unavail_z["severity"] == "warning"
    assert unavail_z["can_water_now"] is False
    hass.states.async_set("switch.irr_z1_pump", "off")

    coord.override_tracker.set_exclusion("switch.irr_z1_pump", None)
    excl_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
        "zones"
    ][0]
    assert excl_z["actuator_excluded"] is True
    assert excl_z["severity"] == "warning"
    assert excl_z["can_water_now"] is False
    coord.override_tracker.clear_exclusion("switch.irr_z1_pump")

    # _compute_next_interval_iso covers all photoperiod steering branches
    base_day = datetime(2026, 6, 15, 0, 0, tzinfo=dt_util.get_default_time_zone())
    cfg_day = replace(orig_data.snapshot.config, lights_on_time=time(6, 0))
    targets_12h = replace(orig_data.snapshot.targets, hours_on=12.0, lock_light_off=False)
    snap_12h = replace(
        orig_data, snapshot=replace(orig_data.snapshot, config=cfg_day, targets=targets_12h)
    )
    # 1) Candidate in daytime steering window (10:00) stays unchanged
    in_win_iso = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=8)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=9)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
    )
    assert in_win_iso == dt_util.as_utc(base_day.replace(hour=10)).isoformat()
    # 2) Candidate during post-lights-on delay (06:10) shifts to 06:30
    ramp_iso = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=5)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=5, minute=10)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
    )
    assert ramp_iso == dt_util.as_utc(base_day.replace(hour=6, minute=30)).isoformat()
    # 3) Candidate during pre-lights-off cutoff (17:00) shifts to next morning 06:30
    cutoff_iso = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=15)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=16)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
    )
    assert (
        cutoff_iso
        == dt_util.as_utc((base_day + timedelta(days=1)).replace(hour=6, minute=30)).isoformat()
    )
    # 4) Candidate during dark period (22:00) shifts to next morning 06:30
    dark_iso = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=20)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=21)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
    )
    assert (
        dark_iso
        == dt_util.as_utc((base_day + timedelta(days=1)).replace(hour=6, minute=30)).isoformat()
    )
    # 5) 24h continuous light returns unshifted candidate; 0h/lock_light_off & short day return None
    snap_24h = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, targets=replace(targets_12h, hours_on=24.0)),
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=2.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_24h,
        )
        == (now_utc + timedelta(hours=2)).isoformat()
    )
    snap_dark = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, targets=replace(targets_12h, hours_on=0.0)),
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=2.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_dark,
        )
        is None
    )
    snap_short = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, targets=replace(targets_12h, hours_on=2.0)),
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=2.0,
            substrate=SubstrateType.COCO_ROCKWOOL,
            coord_data=snap_short,
        )
        is None
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=2.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=None,
        )
        == (now_utc + timedelta(hours=2)).isoformat()
    )

    # Graceful fallback when coord.data is None
    coord.data = None
    coord.stored_state.irrigation_zones[z1_sid] = IrrigationZonePersistentState(
        daily_runtime_seconds=25.0
    )
    try:
        no_data_res = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )
        assert no_data_res["found"] is True
        assert no_data_res["zones"][0]["daily_runtime_s"] == 25.0
        assert no_data_res["zones"][0]["vwc_unavailable"] is True
    finally:
        coord.data = orig_data

    # 3) Direct one-shot WS handler returns the same payload
    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_IRRIGATION_OVERVIEW]
    sent: list[tuple[int, dict[str, Any]]] = []

    class _Conn:
        def send_result(self, msg_id: int, payload: dict[str, Any]) -> None:
            sent.append((msg_id, payload))

    validated = schema(
        {
            "id": 77,
            "type": WS_TYPE_IRRIGATION_OVERVIEW,
            "growbox": "Irr Widget Tent",
            "language": "en",
        }
    )
    handler(hass, _Conn(), validated)
    assert len(sent) == 1
    assert sent[0][0] == 77
    assert sent[0][1]["found"] is True
    assert len(sent[0][1]["zones"]) == 2


async def test_curing_overview_widget_and_ws_handler(hass: HomeAssistant) -> None:
    """Verify drying 60/60 equilibrium states, multi-jar classification, cold start, and WS."""
    from dataclasses import replace

    from custom_components.kraut_control.const import (
        CONF_BURP_ALERT_RH_PCT,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_CONTAINER_TEMP_SENSOR,
        CONF_DEHUMIDIFIER,
        CONF_HUMIDITY_SENSORS,
        CONF_INITIAL_PHASE,
        CONF_OPERATING_MODE,
        CONF_TEMP_SENSORS,
        DOMAIN,
        SUBENTRY_TYPE_CURING_CONTAINER,
    )
    from custom_components.kraut_control.engine import GrowthPhase
    from custom_components.kraut_control.frontend import build_curing_overview_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_CURING_OVERVIEW
    from custom_components.kraut_control.frontend.widgets.curing import (
        _classify_climate_check,
        _classify_jar_rh_status,
        _find_last_burped_by_container,
    )
    from custom_components.kraut_control.persistence import RunJournalEntry

    # Pure helper branch coverage
    now_utc = dt_util.utcnow()
    assert days_since(None, now_utc) == 1
    assert _find_last_burped_by_container([], [("j1", "Jar 1")]) == {}
    assert _find_last_burped_by_container(
        [
            RunJournalEntry(
                entry_id="e0",
                timestamp_utc=now_utc,
                run_day=1,
                phase="curing",
                phase_day=1,
                category="note",
                text="Checked trichomes",
            ),
            RunJournalEntry(
                entry_id="e1",
                timestamp_utc=now_utc,
                run_day=1,
                phase="curing",
                phase_day=1,
                category="note",
                text="Burped Jar 1 Top (65.2% RH)",
            ),
        ],
        [("j1", "Jar 1 Top"), ("j2", "Jar 2 Mid"), ("j3", "   ")],
    ) == {"j1": now_utc.isoformat()}
    assert _find_last_burped_by_container(
        [
            RunJournalEntry(
                entry_id="e2",
                timestamp_utc=now_utc,
                run_day=1,
                phase="curing",
                phase_day=1,
                category="note",
                text="Jar 1 Top gelüftet (65,0 % rF)",
            ),
        ],
        [("j1", "Jar 1 Top")],
    ) == {"j1": now_utc.isoformat()}
    # Prefix-colliding jar names ("Jar 1" vs "Jar 10") and negated notes must not falsely match
    assert _find_last_burped_by_container(
        [
            RunJournalEntry(
                entry_id="e3",
                timestamp_utc=now_utc,
                run_day=1,
                phase="curing",
                phase_day=1,
                category="note",
                text="Burped Jar 10 (65.0% RH)",
            ),
            RunJournalEntry(
                entry_id="e4",
                timestamp_utc=now_utc,
                run_day=1,
                phase="curing",
                phase_day=1,
                category="note",
                text="Checked Jar 1 — no need to burp today",
            ),
        ],
        [("j1", "Jar 1"), ("j10", "Jar 10")],
    ) == {"j10": now_utc.isoformat()}
    # Structured burped_container_ids match even after renaming the container
    assert _find_last_burped_by_container(
        [
            RunJournalEntry(
                entry_id="e5",
                timestamp_utc=now_utc,
                run_day=1,
                phase="curing",
                phase_day=1,
                category="note",
                text="Burped Old Name (64.5% RH)",
                burped_container_ids=("j1",),
            ),
        ],
        [("j1", "Renamed Jar")],
    ) == {"j1": now_utc.isoformat()}
    assert (
        _classify_climate_check(value=None, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "unavailable"
    )
    assert (
        _classify_climate_check(value=16.5, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "low"
    )
    assert (
        _classify_climate_check(value=22.0, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "high"
    )
    assert (
        _classify_climate_check(value=19.0, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "ok"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=None,
            target_low=58.0,
            target_high=62.0,
            burp_alert_rh_pct=64.0,
            burp_needed=False,
        )
        == "unavailable"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=63.0,
            target_low=58.0,
            target_high=62.0,
            burp_alert_rh_pct=64.0,
            burp_needed=False,
        )
        == "elevated"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=56.5,
            target_low=58.0,
            target_high=62.0,
            burp_alert_rh_pct=64.0,
            burp_needed=False,
        )
        == "dry"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=52.0,
            target_low=58.0,
            target_high=62.0,
            burp_alert_rh_pct=64.0,
            burp_needed=False,
        )
        == "too_dry"
    )

    # Not-found response
    missing = build_curing_overview_response(hass, growbox="Ghost Drying Tent", language="en")
    assert missing["found"] is False
    assert missing["containers"] == []

    hass.states.async_set("sensor.cur_t", "19.2")
    hass.states.async_set("sensor.cur_h", "59.8")
    hass.states.async_set("switch.cur_dehum", "off")
    hass.states.async_set("sensor.jar1_rh", "65.5")
    hass.states.async_set("sensor.jar1_temp", "19.4")
    hass.states.async_set("sensor.jar2_rh", "60.2")
    hass.states.async_set("sensor.jar3_rh", "53.8")

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Dry Cure Widget Tent",
        data={
            "name": "Dry Cure Widget Tent",
            CONF_TEMP_SENSORS: ["sensor.cur_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.cur_h"],
            CONF_DEHUMIDIFIER: "switch.cur_dehum",
            CONF_INITIAL_PHASE: GrowthPhase.DRYING.value,
            CONF_OPERATING_MODE: "autopilot",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1 Top",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Jar 1 Top",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
                    CONF_CONTAINER_TEMP_SENSOR: "sensor.jar1_temp",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 2 Mid",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Jar 2 Mid",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar2_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Grove Bag Dry",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Grove Bag Dry",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar3_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # 1) Drying phase holding in 58-62% + 3 jars with burp_needed / in_band / too_dry
    coord = entry.runtime_data.coordinator
    burp_ts = dt_util.utcnow()
    coord.stored_state.current_run_journal.append(
        RunJournalEntry(
            entry_id="burp1",
            timestamp_utc=burp_ts,
            run_day=4,
            phase="drying",
            phase_day=4,
            category="note",
            text="Burped Jar 1 Top (65.5% RH)",
        )
    )
    res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert res["found"] is True
    assert res["phase"] == "drying"
    assert res["burp_needed_count"] == 1
    assert str(res["journal_path"]).endswith("-journal")
    assert res["drying"] is not None
    assert res["drying"]["equilibrium_state"] == "holding"
    assert res["drying"]["temp_check"]["status"] == "ok"
    assert res["drying"]["rh_check"]["status"] == "ok"
    assert [c["rh_status"] for c in res["containers"]] == ["burp_needed", "in_band", "too_dry"]
    assert res["containers"][0]["has_temp_sensor"] is True
    assert res["containers"][0]["temperature_c"] == 19.4
    assert res["containers"][0]["last_burped_at"] == burp_ts.isoformat()
    assert res["containers"][1]["has_temp_sensor"] is False
    assert res["containers"][1]["temperature_c"] is None
    assert res["containers"][1]["last_burped_at"] is None

    # 2) Exercise remaining equilibrium states: ready, paused_intervention, reset_high_rh, waiting_rh, unavailable
    orig_data = coord.data

    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            drying_equilibrium_reached=True,
            counters=replace(orig_data.result.counters, drying_equilibrium_hours=24.0),
        ),
    )
    ready_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="de")
    assert ready_res["drying"]["equilibrium_state"] == "ready"
    assert ready_res["drying"]["equilibrium_pct"] == 100.0

    # Reset due to engine-canonical active moisture intervention
    coord.data = replace(
        orig_data,
        result=replace(orig_data.result, active_moisture_intervention=True),
    )
    paused_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert paused_res["drying"]["equilibrium_state"] == "paused_intervention"
    assert paused_res["drying"]["active_moisture_intervention"] is True

    # Unrounded boundary accuracy: 54.96% stays waiting_rh, 57.96% holds inside aligned 55-62% band,
    # 64.04% triggers reset_high_rh; jar at 63.96% with burp_needed=False stays elevated.
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=54.96),
        ),
    )
    assert (
        build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")[
            "drying"
        ]["equilibrium_state"]
        == "waiting_rh"
    )
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=57.96),
        ),
    )
    assert (
        build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")[
            "drying"
        ]["equilibrium_state"]
        == "holding"
    )
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=64.04),
        ),
    )
    assert (
        build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")[
            "drying"
        ]["equilibrium_state"]
        == "reset_high_rh"
    )
    jar1_snap = orig_data.snapshot.curing_containers[0]
    coord.data = replace(
        orig_data,
        snapshot=replace(
            orig_data.snapshot,
            curing_containers=(
                replace(jar1_snap, humidity_pct=63.96),
                *orig_data.snapshot.curing_containers[1:],
            ),
        ),
        result=replace(orig_data.result, curing_burp_container_ids=()),
    )
    boundary_jar_res = build_curing_overview_response(
        hass, growbox="Dry Cure Widget Tent", language="en"
    )
    assert boundary_jar_res["containers"][0]["burp_needed"] is False
    assert boundary_jar_res["containers"][0]["rh_status"] == "elevated"

    # Reset above 64% RH (> eq_max + 2%)
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=67.0),
        ),
    )
    reset_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert reset_res["drying"]["equilibrium_state"] == "reset_high_rh"

    # Waiting for passive RH (< 55% or 62-64% holds without resetting)
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=53.5),
        ),
    )
    wait_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert wait_res["drying"]["equilibrium_state"] == "waiting_rh"

    # Unavailable canopy sensor
    coord.data = replace(
        orig_data,
        result=replace(orig_data.result, growbox_metrics=None),
    )
    unavail_res = build_curing_overview_response(
        hass, growbox="Dry Cure Widget Tent", language="en"
    )
    assert unavail_res["drying"]["equilibrium_state"] == "unavailable"

    # Cold start (coord.data is None) falls back cleanly to live HA states + stored counters
    coord.data = None
    coord.stored_state.counters = replace(
        coord.stored_state.counters, drying_equilibrium_hours=12.0
    )
    try:
        cold_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert cold_res["found"] is True
        assert cold_res["drying"]["equilibrium_hours"] == 12.0
        assert cold_res["containers"][0]["burp_needed"] is True
    finally:
        coord.data = orig_data

    # Non-drying phase (e.g., curing) hides the drying 60/60 equilibrium block
    coord.stored_state.active_phase = GrowthPhase.CURING
    try:
        curing_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert curing_res["drying"] is None
        assert len(curing_res["containers"]) == 3
    finally:
        coord.stored_state.active_phase = GrowthPhase.DRYING

    # 3) Direct one-shot WS handler returns the same payload
    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_CURING_OVERVIEW]
    sent: list[tuple[int, dict[str, Any]]] = []

    class _CuringConn:
        def send_result(self, msg_id: int, payload: dict[str, Any]) -> None:
            sent.append((msg_id, payload))

    validated = schema(
        {
            "id": 88,
            "type": WS_TYPE_CURING_OVERVIEW,
            "growbox": "Dry Cure Widget Tent",
            "language": "en",
        }
    )
    handler(hass, _CuringConn(), validated)
    assert len(sent) == 1
    assert sent[0][0] == 88
    assert sent[0][1]["found"] is True
    assert len(sent[0][1]["containers"]) == 3

    # Structured burped_container_ids in journal fallback (partial match + early exit)
    assert _find_last_burped_by_container(
        [
            RunJournalEntry(
                entry_id="eb1",
                timestamp_utc=now_utc - timedelta(hours=2),
                run_day=1,
                phase="curing",
                phase_day=1,
                category="note",
                text="Burp batch 1",
                burped_container_ids=("j1",),
            ),
            RunJournalEntry(
                entry_id="eb2",
                timestamp_utc=now_utc,
                run_day=1,
                phase="curing",
                phase_day=1,
                category="note",
                text="Burp batch 2",
                burped_container_ids=("j2",),
            ),
        ],
        [("j1", "Jar 1"), ("j2", "Jar 2")],
    ) == {"j2": now_utc.isoformat(), "j1": (now_utc - timedelta(hours=2)).isoformat()}

    # 4) Structured burp tracking via add/update/delete journal entry + run rollover + night_temp_offset
    # + disabled sidebar journal_path + schema contract conformance
    from custom_components.kraut_control.const import (
        CONF_REGISTER_SIDEBAR_DASHBOARD,
        OPT_NIGHT_TEMP_OFFSET_C,
    )
    from custom_components.kraut_control.frontend.schemas import (
        CuringContainerPayload,
        CuringDryingPayload,
        CuringOverviewPayload,
    )
    from custom_components.kraut_control.frontend.widgets.curing import _resolve_journal_path
    from custom_components.kraut_control.persistence import LastRunSummary
    from custom_components.kraut_control.runs.journal_service import _recompute_curing_last_burped

    # Unknown entry_id falls back to root dashboard path -> _resolve_journal_path returns None
    assert _resolve_journal_path(hass, "nonexistent_entry_id") is None

    # Empty affected_ids is a safe no-op
    _recompute_curing_last_burped(coord.stored_state, ())

    # Ensure current run started at least 2h ago so backdated timestamp edits stay inside run bounds
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(hours=2),
    )

    jar1_id = coord.curing_container_subentries[0].subentry_id
    j_entry, _, _ = await coord.async_add_journal_entry(
        text="Burped Jar 1 Top (65.5% RH)",
        category="note",
        curing_container_ids=[jar1_id],
    )
    assert jar1_id in coord.stored_state.curing_last_burped
    # Backdated burp note must not move curing_last_burped backward (monotonic advance)
    older_note_ts = (j_entry.timestamp_utc - timedelta(minutes=30)).isoformat()
    await coord.async_add_journal_entry(
        text="Earlier burp",
        category="note",
        timestamp=older_note_ts,
        curing_container_ids=[jar1_id],
    )
    assert coord.stored_state.curing_last_burped[jar1_id] == j_entry.timestamp_utc

    # Structured timestamp survives clearing current_run_journal (e.g. run rollover)
    coord.stored_state.current_run_journal.clear()
    coord.stored_state.run_history.append(
        LastRunSummary(
            finished_at=now_utc,
            total_days=60,
            flower_days=40,
            total_energy_kwh=100.0,
            journal=(
                RunJournalEntry(
                    entry_id="arch_burp",
                    timestamp_utc=now_utc,
                    run_day=58,
                    phase="curing",
                    phase_day=2,
                    category="note",
                    text="Burped Jar 2 Mid (64.2% RH)",
                ),
            ),
        )
    )
    rollover_res = build_curing_overview_response(
        hass, growbox="Dry Cure Widget Tent", language="en"
    )
    assert rollover_res["containers"][0]["last_burped_at"] == j_entry.timestamp_utc.isoformat()
    assert rollover_res["containers"][1]["last_burped_at"] == now_utc.isoformat()

    # Re-add structured entry, backdate via update, then delete -> curing_last_burped clears
    j_entry2, _, _ = await coord.async_add_journal_entry(
        text="Burped Jar 1 Top again",
        category="note",
        curing_container_ids=[jar1_id],
    )
    older_ts = (j_entry2.timestamp_utc - timedelta(minutes=10)).isoformat()
    updated_entry, _ = await coord.async_update_journal_entry(
        entry_id=j_entry2.entry_id,
        timestamp=older_ts,
    )
    assert coord.stored_state.curing_last_burped[jar1_id] == updated_entry.timestamp_utc
    await coord.async_delete_journal_entry(entry_id=j_entry2.entry_id)
    assert jar1_id not in coord.stored_state.curing_last_burped

    # night_temp_offset_c shifts Drying temp_check (0/24 dark uses night_temp_c) and disabling
    # sidebar dashboard omits journal_path
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            OPT_NIGHT_TEMP_OFFSET_C: 1.5,
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
        },
    )
    offset_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert offset_res["drying"] is not None
    assert offset_res["drying"]["temp_check"]["band"] == (19.5, 21.5)
    assert offset_res["journal_path"] is None

    # Schema contract conformance: all returned keys must exist on CuringOverviewPayload TypedDicts
    assert set(offset_res.keys()) <= set(CuringOverviewPayload.__annotations__.keys())
    assert set(offset_res["drying"].keys()) <= set(CuringDryingPayload.__annotations__.keys())
    for jar_payload in offset_res["containers"]:
        assert set(jar_payload.keys()) <= set(CuringContainerPayload.__annotations__.keys())


async def test_run_overview_widget_ws_and_akf_reset_service(hass: HomeAssistant) -> None:
    """Verify run overview widget, energy/cost forecast, AKF wear bar, WS, and AKF reset."""
    from dataclasses import replace

    from homeassistant.helpers import entity_registry as er

    from custom_components.kraut_control.const import (
        CONF_CARBON_FILTER_INSTALLED,
        CONF_ELECTRICITY_PRICE_PER_KWH,
        CONF_EXHAUST_FAN,
        CONF_GENETICS_TYPE,
        CONF_HUMIDITY_SENSORS,
        CONF_INITIAL_PHASE,
        CONF_OPERATING_MODE,
        CONF_POWER_SENSOR,
        CONF_TEMP_SENSORS,
        DOMAIN,
        SERVICE_RESET_CARBON_FILTER_WEAR,
    )
    from custom_components.kraut_control.coordinator.read_models import _classify_akf_status
    from custom_components.kraut_control.coordinator.read_models import (
        classify_stability_level as _classify_stability_level,
    )
    from custom_components.kraut_control.engine import (
        ActuatorRole,
        ActuatorStateSnapshot,
        GeneticsType,
        GrowthPhase,
        StabilityBreakdown,
    )
    from custom_components.kraut_control.frontend import build_run_overview_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_RUN_OVERVIEW
    from custom_components.kraut_control.frontend.widgets.run_overview import (
        _resolve_live_power,
    )
    from custom_components.kraut_control.persistence import RunMetadata

    # Pure helper branch coverage
    assert days_since(None, dt_util.utcnow()) == 1
    assert _classify_stability_level(90.0) == "good"
    assert _classify_stability_level(75.0) == "warn"
    assert _classify_stability_level(62.0) == "poor"
    assert _classify_akf_status(40.0) == "ok"
    assert _classify_akf_status(85.0) == "warning"
    assert _classify_akf_status(97.0) == "replace"

    # Not-found response
    missing = build_run_overview_response(hass, growbox="Ghost Run Tent", language="de")
    assert missing["found"] is False

    hass.states.async_set("sensor.run_w_t", "24.5")
    hass.states.async_set("sensor.run_w_h", "65.0")
    hass.states.async_set("fan.run_w_ex", "on", {"percentage": 45})
    hass.states.async_set("sensor.run_w_power", "310")

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Run Widget Tent",
        data={
            "name": "Run Widget Tent",
            CONF_TEMP_SENSORS: ["sensor.run_w_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.run_w_h"],
            CONF_EXHAUST_FAN: "fan.run_w_ex",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_GENETICS_TYPE: GeneticsType.AUTOFLOWER.value,
            CONF_INITIAL_PHASE: GrowthPhase.EARLY_FLOWER.value,
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_POWER_SENSOR: "sensor.run_w_power",
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.35,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now_utc = dt_util.utcnow()
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata, run_name="Summer Auto #2"
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=30),
        phase_started_at=now_utc - timedelta(days=10),
        energy_kwh_current_run=95.5,
        lifetime_energy_kwh=240.0,
        carbon_filter_wear_hours=6800.0,
        stability_score_ema=88.5,
        run_stability_sum_hours=65000.0,
        run_stability_hours=720.0,
    )
    await coord.async_refresh()

    res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert res["found"] is True
    assert res["run_name"] == "Summer Auto #2"
    assert res["genetics_type"] == "autoflower"
    assert res["run_day"] >= 30
    assert res["phase_day"] >= 10
    assert res["stability_run_avg_pct"] == 90.3
    assert res["energy"] is not None
    assert res["energy"]["live_power_w"] == 310.0
    assert res["energy"]["live_power_entity_id"] == "sensor.run_w_power"
    assert res["energy"]["live_power_unavailable"] is False
    assert res["energy"]["power_sensor_entity_ids"] == ["sensor.run_w_power"]
    assert res["energy"]["run_energy_kwh"] == 95.5
    assert res["energy"]["lifetime_energy_kwh"] == 240.0
    assert res["energy"]["warmup_complete"] is True
    assert res["energy"]["projected_cost"] is not None
    # 10d elapsed in Autoflower EARLY_FLOWER trims baseline 26d -> 16d
    assert res["energy"]["assumed_remaining_days"] == 16
    assert res["carbon_filter"] is not None
    assert res["carbon_filter"]["wear_hours"] == 6800.0
    assert res["carbon_filter"]["wear_pct"] == 85.0
    assert res["carbon_filter"]["status"] == "warning"
    assert res["carbon_filter"]["current_multiplier"] > 1.0
    # Disabled-by-default AKF sensor is omitted from clickable entity_id until enabled
    assert res["carbon_filter"]["entity_id"] is None

    # kW / mW unit normalization on CONF_POWER_SENSOR
    hass.states.async_set("sensor.run_w_power", "0.45", {"unit_of_measurement": "kW"})
    kw_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert kw_res["energy"]["live_power_w"] == 450.0
    hass.states.async_set("sensor.run_w_power", "250000", {"unit_of_measurement": "mW"})
    mw_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert mw_res["energy"]["live_power_w"] == 250.0
    hass.states.async_set("sensor.run_w_power", "310", {"unit_of_measurement": "W"})

    # Single offline power sensor reports honest unavailable status + clickable entity_id
    hass.states.async_set("sensor.run_w_power", STATE_UNAVAILABLE)
    unavail_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert unavail_res["energy"]["live_power_w"] is None
    assert unavail_res["energy"]["live_power_unavailable"] is True
    assert unavail_res["energy"]["live_power_entity_id"] == "sensor.run_w_power"
    hass.states.async_set("sensor.run_w_power", "310", {"unit_of_measurement": "W"})

    # run_cost uses unrounded energy_kwh_current_run * price (exact parity with RunCostSensor)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        energy_kwh_current_run=1.014,
        carbon_filter_wear_hours=8800.0,
    )
    hass.config_entries.async_update_entry(
        entry,
        options={CONF_POWER_SENSOR: "sensor.run_w_power", CONF_ELECTRICITY_PRICE_PER_KWH: 3.0},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    parity_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    # 1.014 * 3.0 = 3.042 -> 3.04 (not pre-rounded 1.01 * 3.0 = 3.03)
    assert parity_res["energy"]["run_cost"] == 3.04
    # Overdue AKF wear_pct stays honest above 100%
    assert parity_res["carbon_filter"]["wear_pct"] == 110.0
    assert parity_res["carbon_filter"]["status"] == "replace"

    # Enabling AKF entity exposes clickable entity_id
    ent_reg = er.async_get(hass)
    akf_eid = "sensor.run_widget_tent_carbon_filter_weighted_wear"
    ent_reg.async_update_entity(akf_eid, disabled_by=None)
    res_enabled = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert res_enabled["carbon_filter"]["entity_id"] == akf_eid

    # Multi-sensor live power sums CONF_POWER_SENSOR + separate actuator plugs & omits single entity_id
    orig_data = coord.data
    act_ex_plug = ActuatorStateSnapshot(
        actuator_id="fan.run_w_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=False,
        power_w=35.0,
        power_sensor_id="sensor.exhaust_w",
    )
    coord.data = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, actuators=(act_ex_plug,)),
    )
    summed_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert summed_res["energy"]["live_power_w"] == 345.0
    assert summed_res["energy"]["live_power_entity_id"] is None
    assert summed_res["energy"]["power_sensor_entity_ids"] == [
        "sensor.exhaust_w",
        "sensor.run_w_power",
    ]
    # Exhaust fan OFF suppresses active high-RH wear multiplier warning
    assert summed_res["carbon_filter"]["current_multiplier"] == 1.0

    # Exercise actuator power summation fallback (when CONF_POWER_SENSOR is absent) + limiting_factor
    hass.config_entries.async_update_entry(entry, options={CONF_ELECTRICITY_PRICE_PER_KWH: 0.35})
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    act1 = ActuatorStateSnapshot(
        actuator_id="fan.run_w_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=True,
        power_w=42.0,
        power_sensor_id="sensor.shared_w",
    )
    act2 = ActuatorStateSnapshot(
        actuator_id="fan.dup_ex",
        role=ActuatorRole.CIRCULATION_FAN,
        is_on=True,
        power_w=42.0,
        power_sensor_id="sensor.shared_w",
    )
    act3 = ActuatorStateSnapshot(
        actuator_id="light.aux",
        role=ActuatorRole.GROW_LIGHT,
        is_on=True,
        power_w=None,
    )
    coord.data = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, actuators=(act1, act2, act3)),
        result=replace(
            orig_data.result,
            stability_breakdown=StabilityBreakdown(
                instant_score=72.0,
                temp_penalty=0.0,
                vpd_penalty=28.0,
                mold_penalty=0.0,
                limiting_factor="vpd",
            ),
        ),
    )
    dedup_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="de")
    assert dedup_res["energy"]["live_power_w"] == 42.0
    assert dedup_res["energy"]["live_power_entity_id"] == "sensor.shared_w"
    assert dedup_res["limiting_factor"] == "vpd"

    # Unavailable primary power sensor falls back cleanly without linking the offline entity
    hass.states.async_set("sensor.offline_w", STATE_UNAVAILABLE)
    live_w, live_eid, live_unavail, live_eids = _resolve_live_power(
        hass, coord=coord, power_sensor_eid="sensor.offline_w", data=coord.data
    )
    assert live_w == 42.0
    assert live_eid is None
    assert live_unavail is False
    assert live_eids == ["sensor.offline_w", "sensor.shared_w"]

    # Multiple offline power sensors report unavailable with clickable_eid = None
    act_offline = ActuatorStateSnapshot(
        actuator_id="fan.run_w_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=True,
        power_w=None,
        power_sensor_id="sensor.offline_2",
    )
    off_w, off_eid, off_unavail, _ = _resolve_live_power(
        hass,
        coord=coord,
        power_sensor_eid="sensor.offline_w",
        data=replace(orig_data, snapshot=replace(orig_data.snapshot, actuators=(act_offline,))),
    )
    assert off_w is None
    assert off_eid is None
    assert off_unavail is True

    # Offline climate sensors with zero stability history report None instead of fake 100.0%
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            counters=replace(orig_data.result.counters, run_stability_hours=0.0),
            stability_breakdown=StabilityBreakdown(
                instant_score=None,
                temp_penalty=0.0,
                vpd_penalty=0.0,
                mold_penalty=0.0,
                limiting_factor="sensor_unavailable",
            ),
        ),
    )
    offline_stab_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert offline_stab_res["stability_current_pct"] is None
    assert offline_stab_res["stability_level"] == "poor"
    assert offline_stab_res["limiting_factor"] == "sensor_unavailable"

    # Minimal tent without power sensor or AKF omits both optional blocks cleanly
    bare_entry = MockConfigEntry(
        domain=DOMAIN,
        title="Bare Run Tent",
        data={
            "name": "Bare Run Tent",
            CONF_TEMP_SENSORS: ["sensor.run_w_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.run_w_h"],
            CONF_INITIAL_PHASE: GrowthPhase.EARLY_VEG.value,
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    bare_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(bare_entry.entry_id)
    await hass.async_block_till_done()
    bare_res = build_run_overview_response(hass, growbox="Bare Run Tent", language="en")
    assert bare_res["found"] is True
    assert bare_res["energy"] is None
    assert bare_res["carbon_filter"] is None
    assert _resolve_live_power(
        hass, coord=bare_entry.runtime_data.coordinator, power_sensor_eid=None, data=None
    ) == (None, None, False, [])

    # Metadata run_name fallback when current_run_name is None + cold start (coord.data is None)
    coord.stored_state.current_run_metadata = RunMetadata(run_name="Meta Haze #1")
    coord.data = None
    try:
        meta_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="de")
        assert meta_res["run_name"] == "Meta Haze #1"
        assert meta_res["stability_current_pct"] is None
        assert meta_res["stability_level"] == "unknown"

        coord.stored_state.current_run_metadata = RunMetadata()
        cold_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="de")
        assert cold_res["found"] is True
        assert cold_res["run_name"] == "Durchgang #1"
    finally:
        coord.data = orig_data

    # Service kraut_control.reset_carbon_filter_wear resets AKF counter to 0.0, persists, and logs activity
    from custom_components.kraut_control.const import EVENT_KRAUT_CONTROL_ACTIVITY

    akf_events: list[dict[str, Any]] = []
    unsub_ev = hass.bus.async_listen(
        EVENT_KRAUT_CONTROL_ACTIVITY, lambda ev: akf_events.append(dict(ev.data))
    )
    try:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_RESET_CARBON_FILTER_WEAR,
            {"entity_id": "select.run_widget_tent_growth_phase"},
            blocking=True,
        )
        await hass.async_block_till_done()
    finally:
        unsub_ev()
    assert any(ev.get("kind") == "carbon_filter_replaced" for ev in akf_events)
    after_reset = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert after_reset["carbon_filter"]["wear_hours"] == 0.0
    assert after_reset["carbon_filter"]["status"] == "ok"

    # Direct one-shot WS handler returns payload
    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_RUN_OVERVIEW]
    sent: list[tuple[int, dict[str, Any]]] = []

    class _RunConn:
        def send_result(self, msg_id: int, payload: dict[str, Any]) -> None:
            sent.append((msg_id, payload))

    validated = schema(
        {
            "id": 91,
            "type": WS_TYPE_RUN_OVERVIEW,
            "growbox": "Run Widget Tent",
            "language": "en",
        }
    )
    handler(hass, _RunConn(), validated)
    assert len(sent) == 1
    assert sent[0][0] == 91
    assert sent[0][1]["found"] is True
    assert sent[0][1]["carbon_filter"]["wear_hours"] == 0.0


async def test_growbox_overview_widget_and_ws(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Verify build_growbox_overview_response covers alerts, KPIs, timers, drying, camera & WS."""
    from dataclasses import replace
    from datetime import datetime, timedelta

    from homeassistant import config_entries
    from homeassistant.const import STATE_UNAVAILABLE
    from homeassistant.util import dt as dt_util

    from custom_components.kraut_control.const import (
        CONF_BURP_ALERT_RH_PCT,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_DAILY_MAX_SECONDS,
        CONF_EXHAUST_FAN,
        CONF_GROW_LIGHT,
        CONF_HUMIDITY_SENSORS,
        CONF_INITIAL_PHASE,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_MAX_ROOM_RH_PCT,
        CONF_OPERATING_MODE,
        CONF_PULSE_SECONDS,
        CONF_ROOM_HUMIDITY_SENSORS,
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        CONF_SUBSTRATE_TYPE,
        CONF_TEMP_SENSORS,
        CONF_TENT_CAMERA,
        CONF_ZONE_NAME,
        DOMAIN,
        SECTION_IRRIGATION_SCHEDULE,
        SECTION_LUNG_ROOM_LIMITS,
        SUBENTRY_TYPE_CURING_CONTAINER,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.engine import (
        ActuatorRole,
        ActuatorStateSnapshot,
        ControllerStatus,
        GrowthPhase,
        IrrigationZoneStatus,
        SafetyEvent,
    )
    from custom_components.kraut_control.frontend import build_growbox_overview_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_GROWBOX_OVERVIEW
    from custom_components.kraut_control.frontend.widgets.overview import (
        _classify_overview_metric,
        _resolve_navigation_path,
    )

    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))

    # Pure classifier edge cases
    assert (
        _classify_overview_metric(value=None, unavailable=False, band=(20.0, 26.0)) == "unavailable"
    )
    assert (
        _classify_overview_metric(value=22.0, unavailable=True, band=(20.0, 26.0)) == "unavailable"
    )
    assert _classify_overview_metric(value=18.0, unavailable=False, band=(20.0, 26.0)) == "below"
    assert _classify_overview_metric(value=28.0, unavailable=False, band=(20.0, 26.0)) == "above"
    assert _classify_overview_metric(value=23.0, unavailable=False, band=(20.0, 26.0)) == "in_range"
    assert (
        _classify_overview_metric(value=65.0, unavailable=False, band=(40.0, 50.0), hard_max=55.0)
        == "above_ceiling"
    )
    assert _classify_overview_metric(value=0.8, unavailable=False, band=None) == "neutral"

    # Not-found response when zero growboxes are configured
    missing = build_growbox_overview_response(hass, growbox="No Such Tent", language="de")
    assert missing["found"] is False
    assert "No Such Tent" in missing["empty_message"]
    assert _resolve_navigation_path(hass, "nonexistent") == "/kraut-control"

    # Setup rich lit tent with camera, lung room, irrigation zones, and curing jars
    hass.states.async_set("sensor.ov_t", "25.4")
    hass.states.async_set("sensor.ov_h", "58.0")
    hass.states.async_set("sensor.ov_room_t", "20.5")
    hass.states.async_set("sensor.ov_room_h", "68.0")
    hass.states.async_set(
        "light.ov_lamp", "on", {"brightness": 204, "supported_color_modes": ["brightness"]}
    )
    hass.states.async_set("fan.ov_ex", "on", {"percentage": 45})
    hass.states.async_set("switch.ov_pump", "off")
    hass.states.async_set("switch.ov_pump_2", "off")
    hass.states.async_set("sensor.ov_jar_rh", "66.5")
    hass.states.async_set("sensor.ov_jar_rh_2", "65.1")
    hass.states.async_set(
        "camera.ov_cam", "idle", {"entity_picture": "/api/camera_proxy/camera.ov_cam?token=abc"}
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Overview Tent",
        data={
            "name": "Overview Tent",
            CONF_TEMP_SENSORS: ["sensor.ov_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ov_h"],
            CONF_GROW_LIGHT: "light.ov_lamp",
            CONF_EXHAUST_FAN: "fan.ov_ex",
            CONF_INITIAL_PHASE: GrowthPhase.LATE_FLOWER.value,
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_TENT_CAMERA: "camera.ov_cam",
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    lr_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_flow["flow_id"]),
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.ov_room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ov_room_h"],
            SECTION_LUNG_ROOM_LIMITS: {CONF_MAX_ROOM_RH_PCT: 62.0},
        },
    )
    iz_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(iz_flow["flow_id"]),
        {
            CONF_ZONE_NAME: "Coco Drip",
            CONF_IRRIGATION_ACTUATOR: "switch.ov_pump",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: "interval",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 10,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 120,
            },
        },
    )
    jar_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar_flow["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar Alpha",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.ov_jar_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now_utc = dt_util.utcnow()

    # Inject all alert types + active timers + excluded actuators to exercise full payload
    orig_data = coord.data
    coord.stored_state.maintenance_pause_until = now_utc + timedelta(minutes=20)
    coord.stored_state.inspection_light_until = now_utc + timedelta(minutes=8)

    irr_sid = coord.irrigation_zone_subentries[0].subentry_id
    orig_irr_rt = orig_data.irrigation_zones[irr_sid]
    locked_irr_rt = replace(
        orig_irr_rt,
        result=replace(
            orig_irr_rt.result,
            state=replace(
                orig_irr_rt.result.state,
                locked_status=IrrigationZoneStatus.LOCKED_LEAK,
            ),
        ),
    )
    held_act = ActuatorStateSnapshot(
        actuator_id="fan.ov_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=True,
        excluded=True,
        manual_hold_until=now_utc + timedelta(minutes=12),
    )
    coord.data = replace(
        orig_data,
        in_startup_grace=False,
        sensor_degraded=True,
        device_fault_reasons=("fan_no_power",),
        room_manual_holds={"fan.room_aux": now_utc + timedelta(minutes=25)},
        room_exclusions=frozenset({"fan.room_aux"}),
        irrigation_zones={**orig_data.irrigation_zones, irr_sid: locked_irr_rt},
        snapshot=replace(orig_data.snapshot, actuators=(held_act,)),
        result=replace(
            orig_data.result,
            counters=replace(orig_data.result.counters, carbon_filter_wear_hours=7700.0),
            safety_events=(
                SafetyEvent(
                    code="flowering_dark_period_door_open",
                    priority=orig_data.result.active_priority,
                    message_key="flowering_dark_period_door_open",
                ),
            ),
        ),
    )

    try:
        res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
        assert res["found"] is True
        assert res["growbox"] == "Overview Tent"
        assert res["navigation_path"] == "/kraut-control/overview_tent"
        assert res["operating_mode"] == "autopilot"
        assert res["camera_entity_id"] == "camera.ov_cam"
        assert res["metrics"]["rh"]["status"] == "above_ceiling"
        assert res["light"] is not None
        assert res["light"]["is_on"] is True
        assert res["light"]["scheduled_is_on"] is True
        assert res["light"]["is_dimmable"] is True
        assert res["light"]["level_pct"] == 80.0
        assert res["drying"] is None
        assert res["curing"] is not None
        assert res["curing"]["container_count"] == 1
        assert res["curing"]["burp_needed_count"] == 1
        assert res["curing"]["min_rh_pct"] == 66.5
        assert res["curing"]["max_rh_pct"] == 66.5
        assert res["curing"]["entity_id"] is not None
        assert res["is_dark_period"] is False
        assert res["dark_period_light_leak_guard"] is True

        alert_by_kind = {a["kind"]: a for a in res["alerts"]}
        for expected_kind in (
            "dark_period_light_leak",
            "device_fault",
            "condensation_risk",
            "lung_room_mold_risk",
            "irrigation_lockout",
            "sensor_degraded",
            "curing_burp_needed",
            "carbon_filter_replace",
        ):
            assert expected_kind in alert_by_kind
        # Absolute dashboard paths so standalone cards work outside /kraut-control
        assert (
            alert_by_kind["lung_room_mold_risk"]["navigation_path"] == "/kraut-control/lung-rooms"
        )
        assert (
            alert_by_kind["irrigation_lockout"]["navigation_path"] == "/kraut-control/overview_tent"
        )
        assert (
            alert_by_kind["curing_burp_needed"]["navigation_path"] == "/kraut-control/overview_tent"
        )
        assert (
            alert_by_kind["carbon_filter_replace"]["navigation_path"]
            == "/kraut-control/overview_tent-journal"
        )
        assert alert_by_kind["carbon_filter_replace"]["severity"] == "warning"
        assert "7,700 / 8,000 h" in alert_by_kind["carbon_filter_replace"]["detail"]

        # German alert details format decimals with comma & consistent % rF suffix
        res_de = build_growbox_overview_response(hass, growbox="Overview Tent", language="de")
        de_alerts = {a["kind"]: a for a in res_de["alerts"]}
        assert "58,0 % rF" in de_alerts["condensation_risk"]["detail"]
        assert "66,5 % rF" in de_alerts["curing_burp_needed"]["detail"]
        assert "7.700 / 8.000 h (96 %)" in de_alerts["carbon_filter_replace"]["detail"]

        # Errors always sort ahead of warnings
        severities = [a["severity"] for a in res["alerts"]]
        assert severities.index("warning") > max(
            i for i, sev in enumerate(severities) if sev == "error"
        )
        # Timers, manual_override_names, and excluded actuators surfaced cleanly
        timer_kinds = {t["kind"] for t in res["status"]["timers"]}
        assert timer_kinds == {"maintenance_pause", "manual_hold", "inspection_light"}
        assert len(res["status"]["manual_override_names"]) == 2
        assert res["status"]["excluded_actuators_count"] == 2

        # Single-zone leak_sensor_unavailable & reservoir_nutrient_drift surface warning alerts
        unavail_leak_rt = replace(
            orig_irr_rt,
            telemetry=replace(orig_irr_rt.telemetry, leak_sensor_unavailable=True, ec_ms_cm=2.9),
            result=replace(
                orig_irr_rt.result,
                nutrient_drift_detected=True,
                state=replace(orig_irr_rt.result.state, locked_status=None),
            ),
        )
        coord.data = replace(
            coord.data,
            irrigation_zones={**orig_data.irrigation_zones, irr_sid: unavail_leak_rt},
        )
        leak_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
        leak_alerts = [a for a in leak_res["alerts"] if a["kind"] == "leak_sensor_unavailable"]
        assert len(leak_alerts) == 1
        assert "Coco Drip" in leak_alerts[0]["title"]
        assert leak_alerts[0]["navigation_path"] == "/kraut-control/overview_tent"
        drift_alerts = [a for a in leak_res["alerts"] if a["kind"] == "reservoir_nutrient_drift"]
        assert len(drift_alerts) == 1
        assert "Coco Drip" in drift_alerts[0]["title"]
        assert drift_alerts[0]["navigation_path"] == "/kraut-control/overview_tent"

        # Engine flags a lamp ON during guarded flowering dark period (even without door sensor):
        # overview shares that signal with binary_sensor.dark_period_light_leak (single source)
        # and suppresses the inspection_light timer.
        freezer.move_to(datetime(2026, 6, 15, 2, 0, tzinfo=dt_util.get_default_time_zone()))
        dark_now = dt_util.utcnow()
        coord.stored_state.inspection_light_until = dark_now + timedelta(minutes=10)
        no_event_data = replace(
            orig_data,
            snapshot=replace(orig_data.snapshot, now_utc=dark_now),
            result=replace(orig_data.result, safety_events=()),
        )
        coord.data = no_event_data
        quiet_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
        # Without the engine event, a stale tick must not raise a light-leak alert on its own.
        assert all(a["kind"] != "dark_period_light_leak" for a in quiet_res["alerts"])
        coord.data = replace(
            no_event_data,
            result=replace(
                no_event_data.result,
                safety_events=(
                    SafetyEvent(
                        code="flowering_dark_period_light_on",
                        priority=orig_data.result.active_priority,
                        message_key="grow_light_on_during_flowering_dark_period",
                    ),
                ),
            ),
        )
        dark_leak_res = build_growbox_overview_response(
            hass, growbox="Overview Tent", language="en"
        )
        assert dark_leak_res["is_dark_period"] is True
        dark_leaks = [a for a in dark_leak_res["alerts"] if a["kind"] == "dark_period_light_leak"]
        assert len(dark_leaks) == 1
        assert "Lamp is ON" in dark_leaks[0]["detail"]
        assert dark_leaks[0]["entity_id"] is not None
        assert all(t["kind"] != "inspection_light" for t in dark_leak_res["status"]["timers"])

        # Fractional RH boundary (52.04% > 52.0%) keeps alert and rh.status="above_ceiling" in sync
        # and formats fractional .5 ceilings cleanly without contradictory rounding
        frac_targets = replace(orig_data.snapshot.targets, effective_max_rh_pct=52.5)
        frac_metrics = replace(
            orig_data.result.growbox_metrics,
            relative_humidity_pct=52.54,
            condensation_risk=True,
            leaf_dew_point_spread_c=1.2,
        )
        coord.data = replace(
            orig_data,
            snapshot=replace(
                orig_data.snapshot,
                now_utc=dark_now,
                targets=frac_targets,
                growbox=replace(orig_data.snapshot.growbox, relative_humidity_pct=52.54),
            ),
            result=replace(orig_data.result, growbox_metrics=frac_metrics, safety_events=()),
        )
        frac_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="de")
        assert frac_res["metrics"]["rh"]["status"] == "above_ceiling"
        cond_alert = next(a for a in frac_res["alerts"] if a["kind"] == "condensation_risk")
        assert "52,5 %" in cond_alert["detail"]
        assert "Taupunkt-Abstand" in cond_alert["detail"]

        # Missing light adapter reports unavailable=True & is_on=False (never substitutes schedule)
        saved_adapters = dict(coord.adapters)
        coord.adapters.pop("light.ov_lamp", None)
        try:
            no_adapter_res = build_growbox_overview_response(
                hass, growbox="Overview Tent", language="en"
            )
            assert no_adapter_res["light"] is not None
            assert no_adapter_res["light"]["unavailable"] is True
            assert no_adapter_res["light"]["is_on"] is False
        finally:
            coord.adapters.update(saved_adapters)

        # Restore daytime clock for subsequent assertions
        freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))
    finally:
        coord.data = orig_data
        coord.stored_state.maintenance_pause_until = None
        coord.stored_state.inspection_light_until = None

    # Add a second irrigation zone & second curing jar to verify multi-zone leak grouping
    # and grouped multi-jar burp alerts
    iz2_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(iz2_flow["flow_id"]),
        {
            CONF_ZONE_NAME: "Soil Drip",
            CONF_IRRIGATION_ACTUATOR: "switch.ov_pump_2",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: "interval",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 10,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 120,
            },
        },
    )
    jar2_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar2_flow["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar Beta",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.ov_jar_rh_2",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    await hass.async_block_till_done()

    # Subentry additions reload the entry and replace its coordinator instance.
    coord = entry.runtime_data.coordinator
    multi_orig = coord.data
    multi_irr_zones = {
        sid: replace(
            rt,
            telemetry=replace(rt.telemetry, leak_sensor_unavailable=True, ph=7.4),
            result=replace(
                rt.result,
                nutrient_drift_detected=True,
                state=replace(rt.result.state, locked_status=None),
            ),
        )
        for sid, rt in multi_orig.irrigation_zones.items()
    }
    coord.data = replace(multi_orig, irrigation_zones=multi_irr_zones)
    try:
        grouped_de = build_growbox_overview_response(hass, growbox="Overview Tent", language="de")
        burp_alerts = [a for a in grouped_de["alerts"] if a["kind"] == "curing_burp_needed"]
        assert len(burp_alerts) == 1
        assert "2 Gläser" in burp_alerts[0]["title"]
        assert "66,5 %" in burp_alerts[0]["detail"]
        assert "65,1 %" in burp_alerts[0]["detail"]
        multi_leak = [a for a in grouped_de["alerts"] if a["kind"] == "leak_sensor_unavailable"]
        assert len(multi_leak) == 1
        assert "Coco Drip" in multi_leak[0]["detail"]
        assert "Soil Drip" in multi_leak[0]["detail"]
        multi_drift = [a for a in grouped_de["alerts"] if a["kind"] == "reservoir_nutrient_drift"]
        assert len(multi_drift) == 1
        assert "Coco Drip" in multi_drift[0]["detail"]
        assert "Soil Drip" in multi_drift[0]["detail"]
        assert grouped_de["curing"]["container_count"] == 2
        assert grouped_de["curing"]["min_rh_pct"] == 65.1
        assert grouped_de["curing"]["max_rh_pct"] == 66.5
    finally:
        coord.data = multi_orig

    # Dedicated drying tent (no grow light, drying equilibrium summary, neutral VPD)
    hass.states.async_set("sensor.dry_ov_t", "18.5")
    hass.states.async_set("sensor.dry_ov_h", "59.0")
    dry_entry = MockConfigEntry(
        domain=DOMAIN,
        title="Overview",  # Also exercises reserved slug collision ("overview")!
        data={
            "name": "Overview",
            CONF_TEMP_SENSORS: ["sensor.dry_ov_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.dry_ov_h"],
            CONF_INITIAL_PHASE: GrowthPhase.DRYING.value,
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    dry_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(dry_entry.entry_id)
    await hass.async_block_till_done()

    dry_res = build_growbox_overview_response(hass, growbox="Overview", language="de")
    assert dry_res["found"] is True
    assert dry_res["navigation_path"] is not None
    assert dry_res["navigation_path"].startswith("/kraut-control/overview-")
    assert dry_res["light"] is None
    assert dry_res["drying"] is not None
    assert dry_res["drying"]["equilibrium_target_hours"] == 24.0
    assert dry_res["drying"]["entity_id"] is not None
    assert dry_res["curing"] is None
    assert dry_res["metrics"]["vpd"]["target_band"] is not None

    # Curing phase omits drying equilibrium and treats Leaf VPD as neutral (no target band)
    await dry_entry.runtime_data.coordinator.async_select_phase_option("curing")
    await hass.async_block_till_done()
    cure_res = build_growbox_overview_response(hass, growbox="Overview", language="de")
    assert cure_res["drying"] is None
    assert cure_res["metrics"]["vpd"]["target_band"] is None
    assert cure_res["metrics"]["vpd"]["status"] == "neutral"

    # Unavailable canopy sensors surface honest unavailable status & suppress stale green stability
    hass.states.async_set("sensor.overview_tent_canopy_temperature", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.overview_tent_canopy_humidity", STATE_UNAVAILABLE)
    unavail_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
    assert unavail_res["metrics"]["temp"]["status"] == "unavailable"
    assert unavail_res["metrics"]["temp"]["value"] is None
    assert unavail_res["stability_current_pct"] is None
    assert unavail_res["stability_level"] is None

    # Disabling built-in sidebar dashboard on all entries omits /kraut-control navigation paths
    from custom_components.kraut_control.const import CONF_REGISTER_SIDEBAR_DASHBOARD

    orig_opts_1 = dict(entry.options)
    orig_opts_2 = dict(dry_entry.options)
    hass.config_entries.async_update_entry(
        entry, options={**orig_opts_1, CONF_REGISTER_SIDEBAR_DASHBOARD: False}
    )
    hass.config_entries.async_update_entry(
        dry_entry, options={**orig_opts_2, CONF_REGISTER_SIDEBAR_DASHBOARD: False}
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    no_sidebar_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
    assert no_sidebar_res["navigation_path"] is None
    assert all("navigation_path" not in a for a in no_sidebar_res["alerts"])
    hass.config_entries.async_update_entry(entry, options=orig_opts_1)
    hass.config_entries.async_update_entry(dry_entry, options=orig_opts_2)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # Cold start (coord.data is None) falls back safely to standby, omits stale stability,
    # and still reads curing jars
    cold_orig = coord.data
    coord.data = None
    try:
        cold = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
        assert cold["found"] is True
        assert cold["status"]["state"] == ControllerStatus.STANDBY.value
        assert cold["status"]["manual_override_names"] == []
        assert cold["alerts"] == []
        assert cold["stability_current_pct"] is None
        assert cold["stability_level"] is None
        assert cold["curing"] is not None
        assert cold["curing"]["container_count"] == 2
    finally:
        coord.data = cold_orig

    # Direct one-shot WS handler returns payload
    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_GROWBOX_OVERVIEW]
    sent: list[tuple[int, dict[str, Any]]] = []

    class _OvConn:
        def send_result(self, msg_id: int, payload: dict[str, Any]) -> None:
            sent.append((msg_id, payload))

    validated = schema(
        {
            "id": 92,
            "type": WS_TYPE_GROWBOX_OVERVIEW,
            "growbox": "Overview Tent",
            "language": "en",
        }
    )
    handler(hass, _OvConn(), validated)
    assert len(sent) == 1
    assert sent[0][0] == 92
    assert sent[0][1]["found"] is True
    assert sent[0][1]["growbox"] == "Overview Tent"


async def test_idea25_limited_actuators_in_actuators_overview_and_status_sensor(
    hass: HomeAssistant,
) -> None:
    """Verify #25 limit payloads in Actuators widget, Overview widget, and status sensor attributes."""
    from dataclasses import replace as dc_replace

    from custom_components.kraut_control.engine import (
        LimitedActuatorSummary,
        LimitInfo,
        PriorityTier,
    )
    from custom_components.kraut_control.frontend.widgets.actuators import (
        _resolve_limit_setting_entity_id,
    )
    from custom_components.kraut_control.frontend.widgets.overview import (
        build_growbox_overview_response,
    )

    entry = await _setup_widget_tent(hass, name="Limit Tent")
    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = {
        ent.unique_id: ent.entity_id
        for ent in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
    }
    lung_sid = coord.lung_room_subentry.subentry_id if coord.lung_room_subentry else None

    # Verify setting entity resolution across roles & limit kinds
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.EXHAUST_FAN,
            limit=LimitInfo("user_max", 100.0, 60.0, safety_purge_capped=True),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is not None
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.EXHAUST_FAN,
            limit=LimitInfo("user_min", 0.0, 25.0),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is not None
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.EXHAUST_FAN,
            limit=LimitInfo("quiet_hours", 80.0, 45.0),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is not None
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.GROW_LIGHT,
            limit=LimitInfo("light_max", 100.0, 70.0),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is not None
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.GROW_LIGHT,
            limit=LimitInfo("light_min_dim", 5.0, 15.0),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is None
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.CIRCULATION_FAN,
            limit=LimitInfo("drying_cap", 75.0, 25.0),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is None
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.ROOM_VENTILATION,
            limit=LimitInfo("lung_room_cap", 100.0, 75.0),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is not None
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.ROOM_VENTILATION,
            limit=LimitInfo("lung_room_cap", 0.0, 20.0),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is not None
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.ROOM_VENTILATION,
            limit=LimitInfo("quiet_hours", 75.0, 25.0),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        is not None
    )

    # Inject a safety-capped exhaust limit into live coordinator data and verify all 3 surfaces
    exh_limit = LimitInfo("user_max", 100.0, 60.0, safety_purge_capped=True)
    patched_cmds = tuple(
        dc_replace(cmd, limit=exh_limit) if cmd.role is ActuatorRole.EXHAUST_FAN else cmd
        for cmd in coord.data.result.planned_commands
    )
    exh_id = next(cmd.actuator_id for cmd in patched_cmds if cmd.role is ActuatorRole.EXHAUST_FAN)
    patched_result = dc_replace(
        coord.data.result,
        commands=patched_cmds,
        planned_commands=patched_cmds,
        limited_actuators=(
            LimitedActuatorSummary(
                role=ActuatorRole.EXHAUST_FAN,
                actuator_id=exh_id,
                kind="user_max",
                unconstrained_pct=100.0,
                applied_pct=60.0,
                relevant=True,
                safety_purge_capped=True,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            ),
        ),
    )
    coord.async_set_updated_data(dc_replace(coord.data, result=patched_result))
    await hass.async_block_till_done()

    # 1) Status sensor diagnostic attribute
    st = hass.states.get("sensor.limit_tent_controller_status")
    assert st is not None
    lim_attr = st.attributes["limited_actuators"]
    assert len(lim_attr) == 1
    assert lim_attr[0]["kind"] == "user_max"
    assert lim_attr[0]["safety_purge_capped"] is True
    assert lim_attr[0]["relevant"] is True

    # 2) Actuators widget includes row limit with setting_entity_id
    act_res = build_actuator_overview_response(hass, growbox="Limit Tent", language="en")
    exh_dev = next(d for d in act_res["devices"] if d["role"] == "exhaust_fan")
    assert "limit" in exh_dev and exh_dev["limit"] is not None
    assert exh_dev["limit"]["kind"] == "user_max"
    assert exh_dev["limit"]["safety_purge_capped"] is True
    assert exh_dev["limit"]["setting_entity_id"] is not None

    # 3) Overview widget includes relevant limited_actuators on status
    ov_res = build_growbox_overview_response(hass, growbox="Limit Tent", language="de")
    assert "limited_actuators" in ov_res["status"]
    assert ov_res["status"]["limited_actuators"][0]["safety_purge_capped"] is True


async def test_idea28_capacity_states_in_actuators_widget_status_and_binary_sensor(
    hass: HomeAssistant,
) -> None:
    """Verify #28 capacity_state in Actuators widget, status sensor, disabled binary_sensor, & trigger."""
    from dataclasses import replace as dc_replace

    from homeassistant.helpers.condition import ConditionConfig
    from homeassistant.helpers.trigger import TriggerConfig

    from custom_components.kraut_control.condition import DeviceAtCapacityCondition
    from custom_components.kraut_control.const import DOMAIN
    from custom_components.kraut_control.trigger import DeviceAtCapacityTrigger

    entry = await _setup_widget_tent(hass, name="Cap Tent")
    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)

    # actuator_at_capacity binary sensor is registered disabled by default (no new default entity!)
    cap_bin_entry = next(
        ent
        for ent in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
        if ent.unique_id.endswith("_actuator_at_capacity")
    )
    assert cap_bin_entry.disabled_by is er.RegistryEntryDisabler.INTEGRATION

    # Enable it explicitly and reload so its state & trigger/condition filter can be verified
    entity_reg.async_update_entity(cap_bin_entry.entity_id, disabled_by=None)
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    st_bin_off = hass.states.get(cap_bin_entry.entity_id)
    assert st_bin_off is not None
    assert st_bin_off.state == "off"

    # Inject live capacity_states: exhaust at_capacity (ON) and grow_light idle_overshoot
    patched_cmds = tuple(
        dc_replace(cmd, turn_on=True, level_pct=100.0, limit=None)
        if cmd.role is ActuatorRole.EXHAUST_FAN
        else cmd
        for cmd in coord.data.result.planned_commands
    )
    patched_result = dc_replace(
        coord.data.result,
        commands=patched_cmds,
        planned_commands=patched_cmds,
        capacity_states=(
            (ActuatorRole.EXHAUST_FAN.value, "at_capacity"),
            (ActuatorRole.GROW_LIGHT.value, "idle_overshoot"),
        ),
    )
    coord.async_set_updated_data(dc_replace(coord.data, result=patched_result))
    await hass.async_block_till_done()

    # 1) Status sensor exposes capacity_diagnostics
    st = hass.states.get("sensor.cap_tent_controller_status")
    assert st is not None
    assert st.attributes["capacity_diagnostics"] == {
        "exhaust_fan": "at_capacity",
        "grow_light": "idle_overshoot",
    }

    # 2) Enabled diagnostic binary sensor turns ON with attributes & matches device_at_capacity trigger/condition
    st_bin_on = hass.states.get(cap_bin_entry.entity_id)
    assert st_bin_on is not None
    assert st_bin_on.state == "on"
    assert st_bin_on.attributes["at_capacity_roles"] == ["exhaust_fan"]

    all_ids = {s.entity_id for s in hass.states.async_all()}
    trig = DeviceAtCapacityTrigger(
        hass,
        TriggerConfig(
            key=f"{DOMAIN}.device_at_capacity",
            target={"entity_id": sorted(all_ids)},
            options={},
        ),
    )
    assert cap_bin_entry.entity_id in trig.entity_filter(all_ids)
    cond = DeviceAtCapacityCondition(
        hass,
        ConditionConfig(target={"entity_id": sorted(all_ids)}, options={"behavior": "any"}),
    )
    assert cap_bin_entry.entity_id in cond.entity_filter(all_ids)
    cond.async_unload()

    # 3) Actuators widget exposes per-row capacity_state
    act_res = build_actuator_overview_response(hass, growbox="Cap Tent", language="en")
    exh_dev = next(d for d in act_res["devices"] if d["role"] == "exhaust_fan")
    light_dev = next(d for d in act_res["devices"] if d["role"] == "grow_light")
    assert exh_dev["capacity_state"] == "at_capacity"
    assert light_dev["capacity_state"] == "idle_overshoot"


async def test_overview_widget_exposes_primary_last_snapshot_url_excluding_ai_uploads(
    hass: HomeAssistant,
) -> None:
    """Overview payload includes latest stored primary-camera snapshot URL for dark-period display."""
    from custom_components.kraut_control.const import CONF_TENT_CAMERAS
    from custom_components.kraut_control.frontend.widgets.overview import (
        build_growbox_overview_response,
    )
    from custom_components.kraut_control.persistence import RunSnapshotRecord

    entry = await _setup_widget_tent(hass, name="Dark Snap Tent")
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.primary_cam", "label": "Primary"},
                {"entity_id": "camera.side_cam", "label": "Side"},
            ],
        },
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # No stored snapshots yet -> last_snapshot_url is None.
    res_empty = build_growbox_overview_response(hass, growbox="Dark Snap Tent", language="en")
    assert res_empty["camera_entity_id"] == "camera.primary_cam"
    assert res_empty["last_snapshot_url"] is None

    # Add older primary snapshot, newer primary snapshot, secondary snapshot, and newer ai_upload.
    coord.stored_state.current_run_snapshots = [
        RunSnapshotRecord(
            captured_at=datetime(2026, 6, 14, 12, 0, tzinfo=UTC),
            file_path="snapshots/dark_snap_tent/run_001/old.jpg",
            run_day=1,
            phase="early_flower",
            phase_day=1,
            camera_id="camera.primary_cam",
        ),
        RunSnapshotRecord(
            captured_at=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            file_path="snapshots/dark_snap_tent/run_001/latest_primary.jpg",
            run_day=2,
            phase="early_flower",
            phase_day=2,
            camera_id="camera.primary_cam",
        ),
        RunSnapshotRecord(
            captured_at=datetime(2026, 6, 15, 13, 0, tzinfo=UTC),
            file_path="snapshots/dark_snap_tent/run_001/side.jpg",
            run_day=2,
            phase="early_flower",
            phase_day=2,
            camera_id="camera.side_cam",
        ),
        RunSnapshotRecord(
            captured_at=datetime(2026, 6, 15, 14, 0, tzinfo=UTC),
            file_path="snapshots/dark_snap_tent/run_001/ai_closeup.jpg",
            run_day=2,
            phase="early_flower",
            phase_day=2,
            slot_key="ai_upload",
            camera_id="camera.primary_cam",
        ),
    ]
    res_snap = build_growbox_overview_response(hass, growbox="Dark Snap Tent", language="en")
    assert res_snap["last_snapshot_url"] == (
        f"/api/kraut_control/snapshots/{entry.entry_id}/snapshots/dark_snap_tent/run_001/latest_primary.jpg"
    )
