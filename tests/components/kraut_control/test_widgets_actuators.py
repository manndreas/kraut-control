"""Tests for Devices & Control widget, actuator exclusions, manual holds, limits, and capacity."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Any
from unittest.mock import MagicMock

import pytest
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.adapters import (
    ManualOverrideTracker,
    SwitchActuatorAdapter,
)
from custom_components.kraut_control.advisors.ai import build_live_context_markdown
from custom_components.kraut_control.const import (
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
    OperatingMode,
    PriorityTier,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    evaluate_actuator_power_faults,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.frontend import (
    build_actuator_overview_response,
    build_light_cycle_response,
)
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_ACTUATOR_OVERVIEW,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.persistence import StoredGrowboxState

from ._widget_test_helpers import setup_widget_tent as _setup_widget_tent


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
    from custom_components.kraut_control.advisors.capabilities import (
        is_grow_light_dimmable as _is_grow_light_dimmable,
    )
    from custom_components.kraut_control.frontend.widgets.actuators import _format_target_state
    from custom_components.kraut_control.frontend.widgets.common import _friendly_name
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

    from custom_components.kraut_control.frontend.widgets.actuators import _format_actual_state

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
    from custom_components.kraut_control.frontend.widgets.actuators import _serialize_device_row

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
    assert "labels" not in nav_res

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
    assert "labels" not in lc_power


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
    from custom_components.kraut_control.frontend.widgets.actuators import (
        _adapter_capability_kind,
        _format_actual_state,
        _format_composite_vent_target,
        _format_target_state,
        _serialize_device_row,
    )
    from custom_components.kraut_control.i18n import t_section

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
    assert row_plug["actual_label"] == "An"
    assert row_plug["target_label"] == "An"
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
    assert row_hum_plug["target_hint"] == "(Ziel 57\u00a0% rF)"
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
    assert _format_composite_vent_target(20.0, 20.0, labels_en, lang="en") == "20%"
    assert _format_composite_vent_target(20.0, 20.0, labels_de, lang="de") == "20\u00a0%"
    assert (
        _format_composite_vent_target(20.0, 30.0, labels_de, lang="de")
        == "Zu 20\u00a0% · Ab 30\u00a0%"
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
        == "22,5 °C"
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
    from custom_components.kraut_control.frontend.widgets.actuators import (
        _adapter_capability_kind,
        _read_vent_channel_pct,
        _serialize_device_row,
    )
    from custom_components.kraut_control.i18n import t_section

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
    assert row_kwl_off["actual_is_on"] is False
    assert row_kwl_off["actual_label"] == "Off"
    assert row_kwl_off["target_label"] == "Off"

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


async def test_limited_actuators_in_actuators_overview_and_status_sensor(
    hass: HomeAssistant,
) -> None:
    """Verify limit payloads in Actuators widget, Overview widget, and status sensor attributes."""
    from dataclasses import replace as dc_replace

    from custom_components.kraut_control.engine import (
        LimitInfo,
        PriorityTier,
    )
    from custom_components.kraut_control.engine.models import LimitedActuatorSummary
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


async def test_capacity_states_in_actuators_widget_status_and_binary_sensor(
    hass: HomeAssistant,
) -> None:
    """Verify capacity_state in Actuators widget, status sensor, disabled binary_sensor, & trigger."""
    from dataclasses import replace as dc_replace

    from homeassistant.helpers.condition import ConditionConfig
    from homeassistant.helpers.trigger import TriggerConfig

    from custom_components.kraut_control.condition import DeviceAtCapacityCondition
    from custom_components.kraut_control.const import DOMAIN
    from custom_components.kraut_control.trigger import DeviceAtCapacityTrigger

    entry = await _setup_widget_tent(hass, name="Cap Tent")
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


async def test_dual_role_actuator_entity_id_dedup_and_locale_sensor_rh(
    hass: HomeAssistant,
) -> None:
    """Dual-role bindings emit stripped entity_id, deduplicate override counts, and localize sensor %."""
    from ._helpers import make_growbox_entry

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
    by_id = {d["actuator_id"]: d for d in ov_en["devices"]}
    assert by_id["climate.dual_split"]["entity_id"] == "climate.dual_split"
    assert by_id["cooler:climate.dual_split"]["entity_id"] == "climate.dual_split"
    assert by_id["climate.dual_split"]["excluded"] is True
    assert by_id["cooler:climate.dual_split"]["excluded"] is True
    assert ov_en["excluded_count"] == 1

    rh_en = next(s for s in ov_en.get("sensors", []) if s["entity_id"] == "sensor.dr_rh")
    assert rh_en["value_label"] == "46%"

    ov_de = build_actuator_overview_response(hass, growbox="Dual Role Tent", language="de")
    rh_de = next(s for s in ov_de.get("sensors", []) if s["entity_id"] == "sensor.dr_rh")
    assert rh_de["value_label"] == "46\u00a0%"

    # nav_summary must deduplicate dual-role bindings to 1 physical device and resolve subview URLs
    from custom_components.kraut_control.const import CONF_REGISTER_SIDEBAR_DASHBOARD
    from custom_components.kraut_control.frontend import build_nav_summary_response

    nav_active = build_nav_summary_response(hass, growbox="Dual Role Tent", language="en")
    assert nav_active["found"] is True
    assert nav_active["devices_total"] == 1
    assert nav_active["devices_active"] == 1
    assert nav_active["devices_paused"] == 1
    assert nav_active["devices_fault"] == 0
    assert nav_active["journal_path"] == "/kraut-control/dual_role_tent-journal"
    assert nav_active["devices_path"] == "/kraut-control/dual_role_tent-devices"

    # Fault on dual-role physical entity counts once and suppresses devices_active
    hass.states.async_set("climate.dual_split", STATE_UNAVAILABLE)
    nav_fault = build_nav_summary_response(hass, growbox="Dual Role Tent", language="en")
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
    assert nav_no_sidebar["journal_path"] is None
    assert nav_no_sidebar["devices_path"] is None
