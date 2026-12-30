"""Tests for Devices & Control widget, actuator exclusions, manual holds, limits, and capacity."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, time, timedelta

import pytest
from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.condition import ConditionConfig
from homeassistant.helpers.trigger import TriggerConfig
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    ManualOverrideTracker,
    RoomVentilationAdapter,
    SwitchActuatorAdapter,
    SwitchedPowerAdapter,
    ValveActuatorAdapter,
)
from custom_components.kraut_control.advisors.ai import build_live_context_markdown
from custom_components.kraut_control.advisors.capabilities import is_grow_light_dimmable
from custom_components.kraut_control.condition import DeviceAtCapacityCondition
from custom_components.kraut_control.const import (
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    DOMAIN,
    SERVICE_SET_ACTUATOR_EXCLUSION,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    GeneticsType,
    GrowthPhase,
    LimitInfo,
    OperatingMode,
    PriorityTier,
    evaluate_actuator_power_faults,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.capacity import lung_room_role_load_key
from custom_components.kraut_control.engine.models import LimitedActuatorSummary
from custom_components.kraut_control.frontend import (
    build_actuator_overview_response,
    build_light_cycle_response,
    build_nav_summary_response,
)
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_NAV_SUMMARY,
)
from custom_components.kraut_control.frontend.schemas import (
    ActuatorOverviewDevice,
    ActuatorOverviewPayload,
    GrowboxOverviewPayload,
    LightCyclePayload,
    NavSummaryPayload,
)
from custom_components.kraut_control.frontend.widgets.actuators import (
    _collect_ranked_commands,
    _format_actual_state,
    _format_composite_vent_target,
    _format_target_hint,
    _format_target_state,
    _read_vent_channel_pct,
    _resolve_limit_setting_entity_id,
    _serialize_device_row,
)
from custom_components.kraut_control.frontend.widgets.overview import (
    build_growbox_overview_response,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id, friendly_entity_name
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.trigger import DeviceAtCapacityTrigger

from ._helpers import (
    FakeWsConnection,
    assert_matches_typeddict,
    make_growbox_entry,
    make_tick,
    register_recording_services,
    status_entity_id,
)
from ._widget_test_helpers import setup_widget_tent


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
    snap = make_tick(
        now,
        targets=targets,
        temp_c=24.0,
        rh_pct=55.0,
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
    calls = register_recording_services(hass, {"switch": ("turn_on", "turn_off")})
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
    assert calls[0].domain == "switch"
    assert calls[0].service == "turn_off"
    assert calls[0].data == {"entity_id": "switch.heater"}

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


async def test_actuator_overview_ws_exclusion_service_reload_and_shared_room(
    hass: HomeAssistant,
) -> None:
    """Verify actuator_overview WS, set_actuator_exclusion service, reload persistence & siblings."""
    empty_ov = build_actuator_overview_response(hass, language="en")
    assert empty_ov["found"] is False
    assert_matches_typeddict(empty_ov, ActuatorOverviewPayload, label="actuator_overview_empty")

    entry = await setup_widget_tent(hass, name="Main Tent")
    sibling = await setup_widget_tent(
        hass,
        name="Sibling Tent",
        with_light=False,
        with_lung_room=True,
        share_lung_room_from=entry,
        with_irrigation=False,
    )
    status_eid = status_entity_id(hass, entry.entry_id)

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
    conn = FakeWsConnection()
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
    assert conn.errors == []
    assert len(conn.results) == 1
    msg_id, ov = conn.results[0]
    assert msg_id == 2
    assert_matches_typeddict(ov, ActuatorOverviewPayload, label="actuator_overview_ws")
    assert ov["found"] is True
    assert ov["excluded_count"] == 2
    by_id = {d["actuator_id"]: d for d in ov["devices"]}
    assert "light.wt_lamp" in by_id
    assert "number.wt_exhaust" in by_id
    assert "switch.wt_circ" in by_id
    assert "switch.wt_pump" in by_id
    assert "fan.wt_kwl" in by_id
    assert "cover.wt_shade" in by_id
    assert by_id["number.wt_exhaust"]["actual_label"] == "Stufe 4 (40\u00a0%)"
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
    assert_matches_typeddict(tent_only, ActuatorOverviewPayload, label="actuator_overview_tent")
    assert tent_only["devices"]
    assert all(d["scope"] != "lung_room" for d in tent_only["devices"])
    room_only = build_actuator_overview_response(hass, growbox="Main Tent", scope="lung_room")
    assert_matches_typeddict(room_only, ActuatorOverviewPayload, label="actuator_overview_room")
    assert room_only["devices"]
    assert all(d["scope"] == "lung_room" for d in room_only["devices"])
    # Invalid scope falls back to returning all devices.
    bogus_ov = build_actuator_overview_response(hass, growbox="Main Tent", scope="bogus")
    assert_matches_typeddict(bogus_ov, ActuatorOverviewPayload, label="actuator_overview_bogus")
    assert len(bogus_ov["devices"]) == len(ov["devices"])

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
    assert_matches_typeddict(adv_ov, ActuatorOverviewPayload, label="actuator_overview_advisor")
    adv_by_id = {d["actuator_id"]: d for d in adv_ov["devices"]}
    assert adv_by_id["number.wt_exhaust"]["control_state"] == "mode_conflict"
    assert adv_by_id["light.wt_lamp"]["control_state"] == "unavailable"
    assert adv_by_id["light.wt_lamp"]["actual_label"] == "Unavailable"
    assert adv_by_id["switch.wt_pump"]["control_state"] == "advisor"

    await coord.async_set_operating_mode(OperatingMode.STANDBY)
    sb_ov = build_actuator_overview_response(hass, growbox="Main Tent", language="en")
    assert_matches_typeddict(sb_ov, ActuatorOverviewPayload, label="actuator_overview_standby")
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
    assert friendly_entity_name(hass, "sensor.missing_entity") == "sensor.missing_entity"
    assert is_grow_light_dimmable(hass, None) is False
    assert is_grow_light_dimmable(hass, "switch.plug_led") is False
    assert is_grow_light_dimmable(hass, "number.dim_0_10v") is True
    assert is_grow_light_dimmable(hass, "light.unknown_state_led") is True
    hass.states.async_set("light.onoff_only", "on", {"supported_color_modes": ["onoff"]})
    assert is_grow_light_dimmable(hass, "light.onoff_only") is False
    hass.states.async_set("light.no_modes", "on", {})
    assert is_grow_light_dimmable(hass, "light.no_modes") is True
    assert is_grow_light_dimmable(hass, "fan.not_a_light") is False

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

    entry = await setup_widget_tent(hass, name="Edge Tent")
    coord = entry.runtime_data.coordinator
    now = dt_util.utcnow()
    coord.override_tracker.restore_holds(
        {"switch.wt_circ": now + timedelta(minutes=20)}, now_utc=now
    )
    # Non-numeric UIS state and cover without current_position exercise formatting fallbacks
    hass.states.async_set("number.wt_exhaust", "bad", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("cover.wt_shade", "closed", {})
    ov = build_actuator_overview_response(hass, growbox="Edge Tent", language="en")
    assert_matches_typeddict(ov, ActuatorOverviewPayload, label="edge_tent_overview")
    by_id = {d["actuator_id"]: d for d in ov["devices"]}
    assert by_id["switch.wt_circ"]["control_state"] == "manual_hold"
    assert by_id["switch.wt_circ"]["manual_hold_until"] is not None
    assert ov["manual_hold_count"] == 1
    assert by_id["cover.wt_shade"]["actual_label"].startswith("Closed")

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
    assert_matches_typeddict(not_found, ActuatorOverviewPayload, label="edge_not_found")
    assert not_found["found"] is False
    assert "No Such Tent" in not_found["empty_message"]

    # Dual-mode ClimateActuatorAdapter displays dynamic icon/role (idle / heat / cool)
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
    assert_matches_typeddict(row_idle, ActuatorOverviewDevice, label="dual_clim_idle")
    assert row_idle["role"] == "room_climate"
    assert row_idle["icon"] == "mdi:thermostat"
    assert row_idle["role_label"] == "Raumklima"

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
    assert_matches_typeddict(row_heat, ActuatorOverviewDevice, label="dual_clim_heat")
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
    assert_matches_typeddict(row_cool, ActuatorOverviewDevice, label="dual_clim_cool")
    assert row_cool["role"] == "cooler"
    assert row_cool["icon"] == "mdi:snowflake"

    nav_missing = build_nav_summary_response(hass, growbox="Ghost Tent", language="de")
    assert_matches_typeddict(nav_missing, NavSummaryPayload, label="nav_missing")
    assert nav_missing["found"] is False
    assert "Ghost Tent" in nav_missing["empty_message"]

    # Mark one tent actuator excluded and one unavailable to cover all nav_summary counters
    hass.states.async_set("switch.wt_circ", STATE_UNAVAILABLE)
    await coord.async_set_actuator_exclusion("light.wt_lamp", excluded=True, duration_minutes=30)
    ws_handlers = hass.data["websocket_api"]
    nav_ws_handler, _ = ws_handlers[WS_TYPE_NAV_SUMMARY]
    nav_conn = FakeWsConnection()
    nav_ws_handler(
        hass,
        nav_conn,
        {"id": 99, "type": WS_TYPE_NAV_SUMMARY, "growbox": "Edge Tent", "language": "de"},
    )
    assert nav_conn.errors == []
    assert len(nav_conn.results) == 1
    nav_msg_id, nav_res = nav_conn.results[0]
    assert nav_msg_id == 99
    assert_matches_typeddict(nav_res, NavSummaryPayload, label="nav_ws_result")
    assert nav_res["found"] is True
    assert nav_res["devices_total"] >= 2
    assert nav_res["devices_paused"] >= 1
    assert nav_res["devices_fault"] >= 1
    assert nav_res["run_day"] >= 1
    assert nav_res["carbon_filter_status"] == "ok"
    assert nav_res["carbon_filter_wear_pct"] == 0.0
    assert "labels" not in nav_res

    # High AKF wear surfaces warning/replace status in nav_summary for Cockpit visibility
    orig_nav_counters = coord.stored_state.counters
    try:
        coord.stored_state.counters = replace(orig_nav_counters, carbon_filter_wear_hours=7700.0)
        coord.data = replace(
            coord.data,
            result=replace(coord.data.result, counters=coord.stored_state.counters),
        )
        akf_nav = build_nav_summary_response(hass, growbox="Edge Tent", language="en")
        assert_matches_typeddict(akf_nav, NavSummaryPayload, label="nav_akf_replace")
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
    assert_matches_typeddict(lc_power, LightCyclePayload, label="light_cycle_power")
    assert lc_power["actual_light_is_on"] is True
    assert lc_power["current_light_power_w"] == 75.4
    assert lc_power["light_power_sensor_entity_id"] == "sensor.wt_light_w"
    assert "labels" not in lc_power


async def test_capability_honest_fan_humidifier_and_climate_formatting(
    hass: HomeAssistant,
) -> None:
    """Verify capability-honest actuator formatting for fans, humidifiers, and climate adapters."""
    labels_de = t_section("de", "backend_widgets.actuators")
    labels_en = t_section("en", "backend_widgets.actuators")
    now = dt_util.utcnow()

    # Binary fan (no SET_SPEED) must not display fake percentage targets.
    hass.states.async_set("fan.plug_circ", "on", {"supported_features": 0})
    plug_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.plug_circ",
        entity_id="fan.plug_circ",
        role=ActuatorRole.CIRCULATION_FAN,
    )
    assert plug_fan.ui_capability_kind() == "binary"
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
    assert_matches_typeddict(row_plug, ActuatorOverviewDevice, label="row_plug")
    assert row_plug["actual_label"] == "An"
    assert row_plug["target_label"] == "An"
    assert row_plug["is_converged"] is True

    missing_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.missing_circ",
        entity_id="fan.missing_circ",
        role=ActuatorRole.CIRCULATION_FAN,
    )
    assert missing_fan.ui_capability_kind() == "binary"
    hass.states.async_set(
        "fan.var_exh",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 40},
    )
    var_fan = FanActuatorAdapter(
        hass, actuator_id="fan.var_exh", entity_id="fan.var_exh", role=ActuatorRole.EXHAUST_FAN
    )
    assert var_fan.ui_capability_kind() == "variable"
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
    assert_matches_typeddict(row_var, ActuatorOverviewDevice, label="row_var")
    assert row_var["actual_label"] == "40%"
    assert row_var["target_label"] == "60%"
    assert row_var["is_converged"] is False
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
    assert_matches_typeddict(row_hum_plug, ActuatorOverviewDevice, label="row_hum_plug")
    assert row_hum_plug["actual_label"] == "An"
    assert row_hum_plug["target_label"] == "An"
    assert row_hum_plug["target_hint"] == "(Ziel 57\u00a0% rF)"
    assert row_hum_plug["is_converged"] is True

    hass.states.async_set("humidifier.tent_hum", "on", {"humidity": 55})
    hum_native = HumidifierActuatorAdapter(
        hass,
        actuator_id="humidifier.tent_hum",
        entity_id="humidifier.tent_hum",
        role=ActuatorRole.HUMIDIFIER,
    )
    assert hum_native.ui_capability_kind() == "humidity"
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
    assert clim_native.ui_capability_kind() == "temperature"
    assert (
        _format_actual_state(
            hass, clim_native, is_on=True, level_pct=22.5, is_unavailable=False, labels=labels_en
        )
        == "22.5 °C"
    )
    assert (
        _format_actual_state(
            hass,
            clim_native,
            is_on=True,
            level_pct=22.5,
            is_unavailable=False,
            labels=labels_de,
            lang="de",
        )
        == "22,5\u00a0°C"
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


async def test_capability_honest_valve_cover_light_and_composite_vent_formatting(
    hass: HomeAssistant,
) -> None:
    """Verify capability-honest formatting for valves, covers, on/off lights, and composite vents."""
    labels_de = t_section("de", "backend_widgets.actuators")
    labels_en = t_section("en", "backend_widgets.actuators")

    valve_missing = ValveActuatorAdapter(
        hass,
        actuator_id="valve.missing",
        entity_id="valve.missing",
        role=ActuatorRole.IRRIGATION_VALVE,
    )
    assert valve_missing.ui_capability_kind() == "binary"
    hass.states.async_set(
        "valve.pos", "open", {"supported_features": int(ValveEntityFeature.SET_POSITION)}
    )
    valve_pos = ValveActuatorAdapter(
        hass, actuator_id="valve.pos", entity_id="valve.pos", role=ActuatorRole.IRRIGATION_VALVE
    )
    assert valve_pos.ui_capability_kind() == "variable"

    cover_missing = CoverActuatorAdapter(
        hass,
        actuator_id="cover.missing",
        entity_id="cover.missing",
        role=ActuatorRole.SHADING_COVER,
    )
    assert cover_missing.ui_capability_kind() == "binary"
    hass.states.async_set(
        "cover.pos",
        "closed",
        {"supported_features": int(CoverEntityFeature.SET_POSITION), "current_position": 20},
    )
    cover_pos = CoverActuatorAdapter(
        hass, actuator_id="cover.pos", entity_id="cover.pos", role=ActuatorRole.SHADING_COVER
    )
    assert cover_pos.ui_capability_kind() == "variable"
    assert (
        _format_actual_state(
            hass, cover_pos, is_on=True, level_pct=80.0, is_unavailable=False, labels=labels_en
        )
        == "Closed (80%)"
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
    assert (
        _format_target_state(
            ActuatorCommand("cover.pos", ActuatorRole.SHADING_COVER, True, level_pct=80.0),
            role=ActuatorRole.SHADING_COVER,
            labels=labels_de,
            lang="de",
            capability="variable",
        )
        == "Geschlossen (80\u00a0%)"
    )
    assert _format_composite_vent_target(20.0, 20.0, labels_en, lang="en") == "20%"
    assert _format_composite_vent_target(20.0, 20.0, labels_de, lang="de") == "20\u00a0%"
    assert (
        _format_composite_vent_target(20.0, 30.0, labels_de, lang="de")
        == "Zu 20\u00a0% · Ab 30\u00a0%"
    )

    hass.states.async_set("light.onoff_tent", "on", {"supported_color_modes": ["onoff"]})
    light_bin = LightActuatorAdapter(
        hass,
        actuator_id="light.onoff_tent",
        entity_id="light.onoff_tent",
        role=ActuatorRole.GROW_LIGHT,
    )
    assert light_bin.ui_capability_kind() == "binary"


async def test_composite_kwl_ventilation_row_and_channel_helpers(hass: HomeAssistant) -> None:
    """Verify composite Meltem KWL ventilation rows and channel percentage helper edge cases."""
    labels_de = t_section("de", "backend_widgets.actuators")
    labels_en = t_section("en", "backend_widgets.actuators")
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
    assert kwl_comp.ui_capability_kind() == "variable"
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
    assert_matches_typeddict(row_kwl, ActuatorOverviewDevice, label="row_kwl")
    assert row_kwl["extract_entity_id"] == "fan.kwl_extract"
    assert row_kwl["name"] == "Raumlüftung (Zu-/Abluft)"
    assert row_kwl["actual_label"] == "Zu 20\u00a0% · Ab 20\u00a0%"
    assert row_kwl["target_label"] == "20\u00a0%"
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
    assert_matches_typeddict(row_kwl_off, ActuatorOverviewDevice, label="row_kwl_off")
    assert row_kwl_off["actual_is_on"] is False
    assert row_kwl_off["actual_label"] == "Off"
    assert row_kwl_off["target_label"] == "Off"

    kwl_select = RoomVentilationAdapter(
        hass,
        actuator_id="select.kwl",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.kwl",
    )
    assert kwl_select.ui_capability_kind() == "variable"
    kwl_missing = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_missing",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_missing",
    )
    assert kwl_missing.ui_capability_kind() == "variable"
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
    entry = await setup_widget_tent(hass, name="Extend Tent")
    sibling = await setup_widget_tent(
        hass,
        name="Extend Sibling",
        with_light=False,
        with_lung_room=True,
        share_lung_room_from=entry,
        with_irrigation=False,
    )
    status_eid = status_entity_id(hass, entry.entry_id)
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
    assert (
        first_until + timedelta(minutes=59) <= extended_until <= first_until + timedelta(minutes=61)
    )

    # Extending an active manual hold converts it into a timed exclusion beyond the hold deadline.
    hold_deadline = dt_util.utcnow() + timedelta(minutes=25)
    coord.override_tracker.restore_holds({"light.wt_lamp": hold_deadline})
    await coord.async_set_actuator_exclusion(
        "light.wt_lamp", excluded=True, duration_minutes=30, extend=True
    )
    lamp_until = coord.stored_state.excluded_actuators["light.wt_lamp"]
    assert lamp_until is not None
    assert (
        hold_deadline + timedelta(minutes=29) <= lamp_until <= hold_deadline + timedelta(minutes=31)
    )

    # Extending a shared Lung-Room pause syncs the new deadline to sibling stores.
    await coord.async_set_actuator_exclusion("fan.wt_kwl", excluded=True, duration_minutes=45)
    room_first = coord.stored_state.excluded_actuators["fan.wt_kwl"]
    assert room_first is not None
    await coord.async_set_actuator_exclusion(
        "fan.wt_kwl", excluded=True, duration_minutes=30, extend=True
    )
    room_ext = coord.stored_state.excluded_actuators["fan.wt_kwl"]
    assert room_ext is not None
    assert room_first + timedelta(minutes=29) <= room_ext <= room_first + timedelta(minutes=31)
    assert (
        sibling.runtime_data.coordinator.stored_state.excluded_actuators["fan.wt_kwl"] == room_ext
    )


async def test_limited_actuators_in_actuators_overview_and_status_sensor(
    hass: HomeAssistant,
) -> None:
    """Verify limit payloads in Actuators widget, Overview widget, and status sensor attributes."""
    entry = await setup_widget_tent(hass, name="Limit Tent")
    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = {
        ent.unique_id: ent.entity_id
        for ent in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
    }
    lung_sid = coord.lung_room_subentry.subentry_id if coord.lung_room_subentry else None
    assert lung_sid is not None

    expected_max_exhaust = entity_map[entity_unique_id(entry.entry_id, "max_exhaust_speed")]
    expected_min_exhaust = entity_map[entity_unique_id(entry.entry_id, "min_exhaust_speed")]
    expected_quiet_switch = entity_map[entity_unique_id(entry.entry_id, "quiet_hours_enabled")]
    expected_light_max = entity_map[entity_unique_id(entry.entry_id, "max_light_intensity")]
    expected_room_max = entity_map[
        entity_unique_id(entry.entry_id, "lung_room_max_ventilation", subentry_id=lung_sid)
    ]
    expected_room_min = entity_map[
        entity_unique_id(entry.entry_id, "lung_room_min_ventilation", subentry_id=lung_sid)
    ]
    expected_room_quiet = entity_map[
        entity_unique_id(entry.entry_id, "lung_room_quiet_max_ventilation", subentry_id=lung_sid)
    ]

    # Verify exact setting entity resolution across roles & limit kinds
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.EXHAUST_FAN,
            limit=LimitInfo("user_max", 100.0, 60.0, safety_purge_capped=True),
            lung_subentry_id=lung_sid,
            entity_map=entity_map,
        )
        == expected_max_exhaust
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
        == expected_min_exhaust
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
        == expected_quiet_switch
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
        == expected_light_max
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
        == expected_room_max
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
        == expected_room_min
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
        == expected_room_quiet
    )
    assert (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry.entry_id,
            role=ActuatorRole.ROOM_VENTILATION,
            limit=LimitInfo("lung_room_cap", 100.0, 75.0),
            lung_subentry_id=None,
            entity_map=entity_map,
        )
        is None
    )

    # Inject a safety-capped exhaust limit into live coordinator data and verify all 3 surfaces
    exh_limit = LimitInfo("user_max", 100.0, 60.0, safety_purge_capped=True)
    patched_cmds = tuple(
        replace(cmd, limit=exh_limit) if cmd.role is ActuatorRole.EXHAUST_FAN else cmd
        for cmd in coord.data.result.planned_commands
    )
    exh_id = next(cmd.actuator_id for cmd in patched_cmds if cmd.role is ActuatorRole.EXHAUST_FAN)
    patched_result = replace(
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
    coord.async_set_updated_data(replace(coord.data, result=patched_result))
    await hass.async_block_till_done()

    # 1) Status sensor diagnostic attribute
    st = hass.states.get(status_entity_id(hass, entry.entry_id))
    assert st is not None
    lim_attr = st.attributes["limited_actuators"]
    assert len(lim_attr) == 1
    assert lim_attr[0]["kind"] == "user_max"
    assert lim_attr[0]["safety_purge_capped"] is True
    assert lim_attr[0]["relevant"] is True

    # 2) Actuators widget includes row limit with exact setting_entity_id
    act_res = build_actuator_overview_response(hass, growbox="Limit Tent", language="en")
    assert_matches_typeddict(act_res, ActuatorOverviewPayload, label="limit_tent_actuators")
    exh_dev = next(d for d in act_res["devices"] if d["role"] == "exhaust_fan")
    assert "limit" in exh_dev and exh_dev["limit"] is not None
    assert exh_dev["limit"]["kind"] == "user_max"
    assert exh_dev["limit"]["unconstrained_pct"] == 100.0
    assert exh_dev["limit"]["applied_pct"] == 60.0
    assert exh_dev["limit"]["safety_purge_capped"] is True
    assert exh_dev["limit"]["relevant"] is True
    assert exh_dev["limit"]["setting_entity_id"] == expected_max_exhaust
    assert exh_dev["capacity_state"] == "user_limited"

    # 3) Overview widget includes relevant limited_actuators on status
    ov_res = build_growbox_overview_response(hass, growbox="Limit Tent", language="de")
    assert_matches_typeddict(ov_res, GrowboxOverviewPayload, label="limit_tent_overview")
    assert "limited_actuators" in ov_res["status"]
    assert ov_res["status"]["limited_actuators"][0]["safety_purge_capped"] is True


async def test_capacity_states_in_actuators_widget_status_and_binary_sensor(
    hass: HomeAssistant,
) -> None:
    """Verify capacity_state in Actuators widget, status sensor, binary_sensor, and trigger."""
    entry = await setup_widget_tent(hass, name="Cap Tent")
    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)

    # actuator_at_capacity binary sensor is enabled by default so triggers/conditions work out of the box
    cap_bin_entry = next(
        ent
        for ent in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
        if ent.unique_id.endswith("_actuator_at_capacity")
    )
    assert cap_bin_entry.disabled_by is None

    st_bin_off = hass.states.get(cap_bin_entry.entity_id)
    assert st_bin_off is not None
    assert st_bin_off.state == "off"

    # Inject live capacity_states: exhaust at_capacity (ON) and grow_light idle_overshoot
    patched_cmds = tuple(
        replace(cmd, turn_on=True, level_pct=100.0, limit=None)
        if cmd.role is ActuatorRole.EXHAUST_FAN
        else cmd
        for cmd in coord.data.result.planned_commands
    )
    patched_result = replace(
        coord.data.result,
        commands=patched_cmds,
        planned_commands=patched_cmds,
        capacity_states=(
            (ActuatorRole.EXHAUST_FAN.value, "at_capacity"),
            (ActuatorRole.GROW_LIGHT.value, "idle_overshoot"),
        ),
    )
    coord.async_set_updated_data(replace(coord.data, result=patched_result))
    await hass.async_block_till_done()

    # 1) Status sensor exposes capacity_diagnostics
    st = hass.states.get(status_entity_id(hass, entry.entry_id))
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
    assert_matches_typeddict(act_res, ActuatorOverviewPayload, label="cap_tent_actuators")
    exh_dev = next(d for d in act_res["devices"] if d["role"] == "exhaust_fan")
    light_dev = next(d for d in act_res["devices"] if d["role"] == "grow_light")
    assert exh_dev["capacity_state"] == "at_capacity"
    assert light_dev["capacity_state"] == "idle_overshoot"


async def test_dual_role_actuator_entity_id_dedup_and_locale_sensor_rh(
    hass: HomeAssistant,
) -> None:
    """Dual-role bindings emit stripped entity_id, deduplicate override counts, and localize sensor %."""
    hass.states.async_set("sensor.dr_t", "24.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.dr_rh", "46.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "climate.dual_split",
        "heat",
        {"hvac_modes": ["off", "heat", "cool"], "temperature": 23.0},
    )
    entry = make_growbox_entry(
        name="Dual Role Tent",
        temp_sensors=("sensor.dr_t",),
        humidity_sensors=("sensor.dr_rh",),
        heater="climate.dual_split",
        cooler="climate.dual_split",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert "climate.dual_split" in coord.adapters
    assert "cooler:climate.dual_split" in coord.adapters

    await coord.async_set_actuator_exclusion("climate.dual_split", excluded=True)

    ov_en = build_actuator_overview_response(hass, growbox="Dual Role Tent", language="en")
    assert_matches_typeddict(ov_en, ActuatorOverviewPayload, label="dual_role_en")
    by_id = {d["actuator_id"]: d for d in ov_en["devices"]}
    assert by_id["climate.dual_split"]["entity_id"] == "climate.dual_split"
    assert by_id["cooler:climate.dual_split"]["entity_id"] == "climate.dual_split"
    assert by_id["climate.dual_split"]["excluded"] is True
    assert by_id["cooler:climate.dual_split"]["excluded"] is True
    assert ov_en["excluded_count"] == 1

    rh_en = next(s for s in ov_en.get("sensors", []) if s["entity_id"] == "sensor.dr_rh")
    assert rh_en["value_label"] == "46%"

    ov_de = build_actuator_overview_response(hass, growbox="Dual Role Tent", language="de")
    assert_matches_typeddict(ov_de, ActuatorOverviewPayload, label="dual_role_de")
    rh_de = next(s for s in ov_de.get("sensors", []) if s["entity_id"] == "sensor.dr_rh")
    assert rh_de["value_label"] == "46\u00a0%"

    # nav_summary must deduplicate dual-role bindings to 1 physical device and resolve subview URLs
    nav_active = build_nav_summary_response(hass, growbox="Dual Role Tent", language="en")
    assert_matches_typeddict(nav_active, NavSummaryPayload, label="dual_role_nav_active")
    assert nav_active["found"] is True
    assert nav_active["devices_total"] == 1
    assert nav_active["devices_active"] == 0
    assert nav_active["devices_paused"] == 1
    assert nav_active["devices_fault"] == 0
    assert nav_active["journal_path"] == "/kraut-control/dual_role_tent-journal"
    assert nav_active["devices_path"] == "/kraut-control/dual_role_tent-devices"

    # Fault on dual-role physical entity counts once and suppresses devices_active
    hass.states.async_set("climate.dual_split", STATE_UNAVAILABLE)
    nav_fault = build_nav_summary_response(hass, growbox="Dual Role Tent", language="en")
    assert_matches_typeddict(nav_fault, NavSummaryPayload, label="dual_role_nav_fault")
    assert nav_fault["devices_total"] == 1
    assert nav_fault["devices_active"] == 0
    assert nav_fault["devices_paused"] == 1
    assert nav_fault["devices_fault"] == 1

    # Disabling the built-in sidebar dashboard omits standalone nav paths to prevent 404s
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
    )
    await hass.async_block_till_done()
    nav_no_sidebar = build_nav_summary_response(hass, growbox="Dual Role Tent", language="en")
    assert_matches_typeddict(nav_no_sidebar, NavSummaryPayload, label="dual_role_nav_no_sidebar")
    assert nav_no_sidebar["journal_path"] is None
    assert nav_no_sidebar["devices_path"] is None


async def test_dry_mode_climate_and_switched_uis_power_telemetry(hass: HomeAssistant) -> None:
    """Cover dry-mode climate dehumidification, switched UIS step/power, and reason suffixes."""
    labels_en = t_section("en", "backend_widgets.actuators")
    now = dt_util.utcnow()

    # Dry-capable single-role climate adapter must never format RH% as °C when dehumidifying.
    dry_clim = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.room_split",
        role=ActuatorRole.COOLER,
        entity_id="climate.room_split",
        supports_dry=True,
    )
    hass.states.async_set(
        "climate.room_split", "dry", {"hvac_modes": ["off", "cool", "dry"], "temperature": 22.0}
    )
    dry_live_row = _serialize_device_row(
        hass,
        dry_clim,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=None,
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert_matches_typeddict(dry_live_row, ActuatorOverviewDevice, label="dry_clim_live")
    assert dry_live_row["role"] == "dehumidifier"
    assert dry_live_row["actual_label"] == "On"
    assert dry_live_row["target_label"] == "—"
    assert dry_live_row["target_hint"] is None

    dry_cmd_row = _serialize_device_row(
        hass,
        dry_clim,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=ActuatorCommand(
            "climate.room_split",
            ActuatorRole.DEHUMIDIFIER,
            True,
            level_pct=55.0,
            preset_mode="dry",
            reason_key="mold_guard_purge:late_flower",
        ),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert_matches_typeddict(dry_cmd_row, ActuatorOverviewDevice, label="dry_clim_cmd")
    assert dry_cmd_row["role"] == "dehumidifier"
    assert dry_cmd_row["target_label"] == "On"
    assert dry_cmd_row["target_hint"] == "(Target 55% RH)"
    assert dry_cmd_row["reason_key"] == "mold_guard_purge:late_flower"
    assert ":" not in dry_cmd_row["reason_label"]

    # Active cooling command on dry-capable climate switches display role back to cooler.
    cool_cmd_row = _serialize_device_row(
        hass,
        dry_clim,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=ActuatorCommand(
            "climate.room_split",
            ActuatorRole.COOLER,
            True,
            level_pct=21.0,
            reason_key=":empty_base",
        ),
        operating_mode="standby",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert_matches_typeddict(cool_cmd_row, ActuatorOverviewDevice, label="dry_clim_cool_cmd")
    assert cool_cmd_row["role"] == "cooler"
    assert cool_cmd_row["target_label"] == "21 °C"

    # Idle non-dual dry-capable climate falls back to configured base role ("cooler").
    hass.states.async_set("climate.room_split", "off", {"hvac_modes": ["off", "cool", "dry"]})
    idle_dry_row = _serialize_device_row(
        hass,
        dry_clim,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=None,
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert idle_dry_row["role"] == "cooler"

    # Dual-mode climate resolves live heat/cool without active command and handles missing state.
    dual_clim = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.dual_live",
        role=ActuatorRole.COOLER,
        entity_id="climate.dual_live",
        dual_mode=True,
    )
    hass.states.async_set("climate.dual_live", "heat", {"hvac_modes": ["off", "heat", "cool"]})
    assert (
        _serialize_device_row(
            hass,
            dual_clim,
            scope="lung_room",
            scope_label="Room",
            cmd=None,
            operating_mode="autopilot",
            now_utc=now,
            lang="en",
            labels=labels_en,
        )["role"]
        == "heater"
    )
    hass.states.async_set("climate.dual_live", "cool", {"hvac_modes": ["off", "heat", "cool"]})
    assert (
        _serialize_device_row(
            hass,
            dual_clim,
            scope="lung_room",
            scope_label="Room",
            cmd=None,
            operating_mode="autopilot",
            now_utc=now,
            lang="en",
            labels=labels_en,
        )["role"]
        == "cooler"
    )
    hass.states.async_remove("climate.dual_live")
    missing_clim_row = _serialize_device_row(
        hass,
        dual_clim,
        scope="lung_room",
        scope_label="Room",
        cmd=None,
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert missing_clim_row["role"] == "room_climate"
    assert missing_clim_row["is_unavailable"] is True

    # Native humidity adapters and level-less binary moisture commands omit target_hint.
    assert (
        _format_target_hint(
            ActuatorCommand("humidifier.h", ActuatorRole.HUMIDIFIER, True, level_pct=55.0),
            adapter_role=ActuatorRole.HUMIDIFIER,
            base_capability="humidity",
            labels=labels_en,
        )
        is None
    )
    assert (
        _format_target_hint(
            ActuatorCommand("switch.h", ActuatorRole.HUMIDIFIER, True, level_pct=None),
            adapter_role=ActuatorRole.HUMIDIFIER,
            base_capability="binary",
            labels=labels_en,
        )
        is None
    )

    # SwitchedPowerAdapter wrapping AcInfinityUisAdapter formats UIS step + rounds live wattage.
    hass.states.async_set("switch.uis_plug", "on")
    hass.states.async_set("number.uis_exh", "4", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("select.uis_exh_mode", "On", {"options": ["Off", "On", "Auto"]})
    hass.states.async_set("sensor.uis_power", "42.36", {"unit_of_measurement": "W"})
    inner_uis = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_exh",
        mode_select_entity_id="select.uis_exh_mode",
    )
    switched_uis = SwitchedPowerAdapter(
        hass,
        actuator_id="number.uis_exh",
        role=ActuatorRole.EXHAUST_FAN,
        power_switch_entity_id="switch.uis_plug",
        control_adapter=inner_uis,
        power_sensor_entity_id="sensor.uis_power",
    )
    uis_row = _serialize_device_row(
        hass,
        switched_uis,
        scope="tent",
        scope_label="Growbox",
        cmd=ActuatorCommand("number.uis_exh", ActuatorRole.EXHAUST_FAN, True, level_pct=40.0),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert_matches_typeddict(uis_row, ActuatorOverviewDevice, label="switched_uis_row")
    assert uis_row["actual_label"] == "Level 4 (40%)"
    assert uis_row["power_w"] == 42.4
    assert uis_row["power_sensor_entity_id"] == "sensor.uis_power"

    # Negative power reading is rejected to None; missing UIS number falls back to plain percentage.
    hass.states.async_set("sensor.uis_power", "-5.0", {"unit_of_measurement": "W"})
    neg_power_row = _serialize_device_row(
        hass,
        switched_uis,
        scope="tent",
        scope_label="Growbox",
        cmd=None,
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert neg_power_row["power_w"] is None

    hass.states.async_remove("number.uis_exh")
    assert (
        _format_actual_state(
            hass,
            switched_uis,
            is_on=True,
            level_pct=40.0,
            is_unavailable=False,
            labels=labels_en,
            lang="en",
        )
        == "40%"
    )


async def test_composite_ventilation_negative_pressure_and_channel_edge_cases(
    hass: HomeAssistant,
) -> None:
    """Cover asymmetric KWL targets, unavailable/binary channels, and malformed number bounds."""
    labels_en = t_section("en", "backend_widgets.actuators")
    now = dt_util.utcnow()

    hass.states.async_set(
        "fan.kwl_in",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 30},
    )
    hass.states.async_set(
        "fan.kwl_out",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED), "percentage": 45},
    )
    kwl = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_in",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_in",
        extract_fan_entity_id="fan.kwl_out",
    )

    asym_row = _serialize_device_row(
        hass,
        kwl,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=ActuatorCommand(
            "fan.kwl_in",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=30.0,
            secondary_level_pct=45.0,
        ),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert_matches_typeddict(asym_row, ActuatorOverviewDevice, label="kwl_asymmetric")
    assert asym_row["actual_label"] == "In 30% · Out 45%"
    assert asym_row["target_label"] == "In 30% · Out 45%"

    # Preset-mode command preserves preset string instead of overwriting with In/Out percentages.
    preset_row = _serialize_device_row(
        hass,
        kwl,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=ActuatorCommand(
            "fan.kwl_in",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=60.0,
            preset_mode="intensive",
        ),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert preset_row["target_label"] == "intensive"

    # Binary extract channel without percentage keeps fallback actual label without crashing.
    hass.states.async_set("fan.kwl_out", "on", {})
    binary_extract_row = _serialize_device_row(
        hass,
        kwl,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=ActuatorCommand("fan.kwl_in", ActuatorRole.ROOM_VENTILATION, True, level_pct=None),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert binary_extract_row["actual_is_on"] is True
    assert binary_extract_row["target_label"] == "On"

    # Unavailable composite channel preserves Unavailable label.
    hass.states.async_set("fan.kwl_out", STATE_UNAVAILABLE)
    unavail_row = _serialize_device_row(
        hass,
        kwl,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=None,
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert unavail_row["is_unavailable"] is True
    assert unavail_row["actual_label"] == "Unavailable"

    # Malformed channel IDs and number bounds degrade safely without raising.
    assert _format_composite_vent_target(float("nan"), 20.0, labels_en) == "—"
    assert _read_vent_channel_pct(hass, "   ") == (False, None)
    hass.states.async_set("number.kwl_inv", "50", {"min": 100, "max": 0})
    assert _read_vent_channel_pct(hass, "number.kwl_inv") == (True, 50.0)
    hass.states.async_set("number.kwl_zero_span", "5", {"min": 5, "max": 5})
    assert _read_vent_channel_pct(hass, "number.kwl_zero_span") == (False, None)
    hass.states.async_set("number.kwl_overflow", "0", {"min": -1e308, "max": 1e308})
    assert _read_vent_channel_pct(hass, "number.kwl_overflow") == (False, None)


async def test_shared_room_operating_mode_cold_boot_stale_sensors_and_capacity_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Verify truthful shared-room modes, cold boot, unavailable/stale probes, and capacity edges."""
    tent_a = await setup_widget_tent(hass, name="Shared A", with_irrigation=False)
    tent_b = await setup_widget_tent(
        hass,
        name="Shared B",
        with_light=False,
        with_lung_room=True,
        share_lung_room_from=tent_a,
        with_irrigation=False,
    )
    coord_a = tent_a.runtime_data.coordinator
    coord_b = tent_b.runtime_data.coordinator

    # Tent A in STANDBY while Tent B remains in AUTOPILOT: shared room stays active.
    await coord_a.async_set_operating_mode(OperatingMode.STANDBY)
    await coord_a.async_refresh()
    ov_a_mixed = build_actuator_overview_response(
        hass, growbox="Shared A", language="en", scope="lung_room"
    )
    assert_matches_typeddict(ov_a_mixed, ActuatorOverviewPayload, label="shared_room_mixed")
    assert {d["actuator_id"]: d for d in ov_a_mixed["devices"]}["fan.wt_kwl"][
        "control_state"
    ] == "active"

    # When both linked tents leave autopilot, each reflects its own non-autopilot mode.
    await coord_a.async_set_operating_mode(OperatingMode.ADVISOR)
    await coord_b.async_set_operating_mode(OperatingMode.STANDBY)
    await coord_a.async_refresh()
    await coord_b.async_refresh()
    ov_a_adv = build_actuator_overview_response(
        hass, growbox="Shared A", language="en", scope="lung_room"
    )
    ov_b_sb = build_actuator_overview_response(
        hass, growbox="Shared B", language="en", scope="lung_room"
    )
    assert {d["actuator_id"]: d for d in ov_a_adv["devices"]}["fan.wt_kwl"][
        "control_state"
    ] == "advisor"
    assert {d["actuator_id"]: d for d in ov_b_sb["devices"]}["fan.wt_kwl"][
        "control_state"
    ] == "standby"

    # Cold boot (coordinator.data is None) still builds a valid payload with no commands.
    orig_data = coord_a.data
    try:
        coord_a.data = None
        cold_ov = build_actuator_overview_response(hass, growbox="Shared A", language="en")
        assert_matches_typeddict(cold_ov, ActuatorOverviewPayload, label="cold_boot_overview")
        assert cold_ov["found"] is True
        assert all(d["has_command"] is False for d in cold_ov["devices"])
    finally:
        coord_a.data = orig_data

    # Unavailable & stale tent climate sensors render accurate status flags and labels.
    hass.states.async_set("sensor.wt_temp", STATE_UNAVAILABLE)
    stale_rh = hass.states.get("sensor.wt_rh")
    assert stale_rh is not None
    # Backdate last_updated directly on the State object to simulate a stale sensor reading.
    stale_ts = dt_util.utcnow() - timedelta(hours=3)
    object.__setattr__(stale_rh, "last_updated", stale_ts)
    object.__setattr__(stale_rh, "last_reported", stale_ts)

    sensor_ov = build_actuator_overview_response(
        hass, growbox="Shared A", language="en", scope="tent"
    )
    assert_matches_typeddict(sensor_ov, ActuatorOverviewPayload, label="sensor_fault_overview")
    sensors_by_id = {s["entity_id"]: s for s in sensor_ov.get("sensors", [])}
    assert sensors_by_id["sensor.wt_temp"]["is_unavailable"] is True
    assert sensors_by_id["sensor.wt_temp"]["value_label"] == "Unavailable"
    assert sensors_by_id["sensor.wt_rh"]["is_stale"] is True
    assert sensors_by_id["sensor.wt_rh"]["value_label"] == "Stale"

    # Exercise lung-room capacity lookup, non-relevant user_limited, turn_on=False, and NaN limit.
    labels_en = t_section("en", "backend_widgets.actuators")
    now = dt_util.utcnow()
    kwl_adapter = coord_a.room_adapters["fan.wt_kwl"]
    room_load_key = lung_room_role_load_key(ActuatorRole.ROOM_VENTILATION)

    # Lung-room at_capacity active only when command turn_on=True.
    cap_on = _serialize_device_row(
        hass,
        kwl_adapter,
        scope="lung_room",
        scope_label="Living Room",
        cmd=ActuatorCommand("fan.wt_kwl", ActuatorRole.ROOM_VENTILATION, True, level_pct=100.0),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
        capacity_by_role={room_load_key: "at_capacity"},
    )
    assert cap_on["capacity_state"] == "at_capacity"

    cap_off = _serialize_device_row(
        hass,
        kwl_adapter,
        scope="lung_room",
        scope_label="Living Room",
        cmd=ActuatorCommand("fan.wt_kwl", ActuatorRole.ROOM_VENTILATION, False),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
        capacity_by_role={room_load_key: "at_capacity"},
    )
    assert cap_off["capacity_state"] == "ok"

    # Non-relevant limit promoted to user_limited when capacity_by_role reports user_limited.
    cap_limited = _serialize_device_row(
        hass,
        kwl_adapter,
        scope="lung_room",
        scope_label="Living Room",
        cmd=ActuatorCommand(
            "fan.wt_kwl",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=60.0,
            limit=LimitInfo("lung_room_cap", 90.0, 60.0),
        ),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
        capacity_by_role={room_load_key: "user_limited"},
    )
    assert cap_limited["capacity_state"] == "user_limited"

    # Non-finite LimitInfo bounds are omitted from the serialized row.
    nan_limit_row = _serialize_device_row(
        hass,
        kwl_adapter,
        scope="lung_room",
        scope_label="Living Room",
        cmd=ActuatorCommand(
            "fan.wt_kwl",
            ActuatorRole.ROOM_VENTILATION,
            True,
            level_pct=50.0,
            limit=LimitInfo("lung_room_cap", float("nan"), 50.0),
        ),
        operating_mode="autopilot",
        now_utc=now,
        lang="en",
        labels=labels_en,
    )
    assert "limit" not in nan_limit_row

    # Standalone _collect_ranked_commands without an existing target dict deduplicates by priority.
    ranked = _collect_ranked_commands(
        (
            ActuatorCommand(
                "fan.wt_kwl",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=30.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
            ),
            ActuatorCommand(
                "fan.wt_kwl",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=90.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            ),
        )
    )
    assert ranked["fan.wt_kwl"].level_pct == 90.0


async def test_actuator_overview_lung_room_scope_serializes_room_sensors_and_plausibility(
    hass: HomeAssistant,
) -> None:
    """``scope='lung_room'`` exposes linked Lung Room climate probes with plausibility & calibration."""
    from dataclasses import replace

    from custom_components.kraut_control.const import CONF_SENSOR_CALIBRATIONS
    from custom_components.kraut_control.engine.models import SensorPlausibilityFault, ZoneKind

    entry = await setup_widget_tent(hass, name="Lung Sensor Tent", with_lung_room=True)
    coord = entry.runtime_data.coordinator
    assert coord.lung_room_subentry is not None
    room_t = coord.lung_room_subentry.data["room_temp_sensors"][0]
    room_h = coord.lung_room_subentry.data["room_humidity_sensors"][0]
    hass.states.async_set(room_t, "21.0")
    hass.states.async_set(room_h, "99.8")

    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_SENSOR_CALIBRATIONS: {
                room_t: {"offset": 0.5, "calibrated_at": "2026-12-01"},
            },
        },
    )
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        sensor_plausibility_faults=(
            SensorPlausibilityFault(
                sensor_id=room_h,
                metric="rh",
                kind="saturated_rh",
                zone=ZoneKind.LUNG_ROOM,
                raw_value=99.8,
            ),
        ),
    )

    room_ov = build_actuator_overview_response(
        hass,
        growbox=entry.title,
        scope="lung_room",
        language="en",
    )
    assert_matches_typeddict(
        room_ov,
        ActuatorOverviewPayload,
        label="actuator_overview_lung_room_sensors",
    )
    sensors = {s["entity_id"]: s for s in room_ov.get("sensors", [])}
    assert room_t in sensors
    assert room_h in sensors
    assert sensors[room_t]["scope"] == "lung_room"
    assert sensors[room_t]["calibration_offset_label"] == "+0.5 °C"
    assert "is_implausible" not in sensors[room_t]
    assert sensors[room_h]["scope"] == "lung_room"
    assert sensors[room_h].get("is_implausible") is True
    assert sensors[room_h].get("plausibility_reason") == "saturated_rh"
    assert "saturated" in (sensors[room_h].get("plausibility_reason_label") or "").lower()

    # Tent without a Lung Room subentry omits sensors under scope='lung_room'.
    bare_tent = await setup_widget_tent(
        hass, name="Bare Tent", with_light=False, with_lung_room=False, with_irrigation=False
    )
    bare_room_ov = build_actuator_overview_response(
        hass, growbox=bare_tent.title, scope="lung_room", language="en"
    )
    assert "sensors" not in bare_room_ov
