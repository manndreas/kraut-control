"""Tests for KrautControl native Home Assistant Logbook platform & activity events."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from datetime import UTC, datetime, timedelta
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.logbook import (
    LOGBOOK_ENTRY_CONTEXT_ID,
    LOGBOOK_ENTRY_ENTITY_ID,
    LOGBOOK_ENTRY_ICON,
    LOGBOOK_ENTRY_MESSAGE,
    LOGBOOK_ENTRY_NAME,
    LazyEventPartialState,
)
from homeassistant.components.logbook.models import async_event_to_row
from homeassistant.core import (
    Event,
    HomeAssistant,
    ServiceCall,
    callback,
)
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import device_registry as dr

from custom_components.kraut_control.activity_log import (
    ActivityDebouncer,
    ActuatorActivityTracker,
    async_fire_activity_event,
    async_fire_command_event,
    command_state_transition,
    format_attribution_name,
    is_manual_command_reason,
    resolve_device_and_status_entity,
)
from custom_components.kraut_control.adapters import (
    LightActuatorAdapter,
    ManualOverrideTracker,
    RoomVentilationAdapter,
    SwitchedPowerAdapter,
)
from custom_components.kraut_control.const import (
    CONF_LEAK_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHADING_COVERS,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    EVENT_KRAUT_CONTROL_COMMAND,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator.dispatch import async_dispatch_tent_command
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    GrowthPhase,
    PriorityTier,
)
from custom_components.kraut_control.frontend import build_dashboard_config
from custom_components.kraut_control.identifiers import growbox_device_identifier
from custom_components.kraut_control.logbook import (
    async_describe_events,
    format_activity_message,
    format_command_message,
)

from ._helpers import async_noop_service, get_shared_room, make_growbox_entry


def _capture_events(
    hass: HomeAssistant,
    event_type: str,
) -> tuple[list[Event[Mapping[str, Any]]], Callable[[], None]]:
    """Subscribe a ``@callback`` listener and return ``(captured_events, unsubscribe)``."""
    captured: list[Event[Mapping[str, Any]]] = []

    @callback
    def _on_event(event: Event[Mapping[str, Any]]) -> None:
        captured.append(event)

    return captured, hass.bus.async_listen(event_type, _on_event)


def _cmd(
    actuator_id: str = "fan.exhaust",
    role: ActuatorRole = ActuatorRole.EXHAUST_FAN,
    turn_on: bool = True,
    level_pct: float | None = 40.0,
    priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    reason_key: str = "passive_exhaust_cooling",
) -> ActuatorCommand:
    return ActuatorCommand(
        actuator_id=actuator_id,
        role=role,
        turn_on=turn_on,
        level_pct=level_pct,
        priority=priority,
        reason_key=reason_key,
    )


def _try_log(deb: ActivityDebouncer, cmd: ActuatorCommand) -> bool:
    if not deb.will_log_command(cmd):
        return False
    deb.record_logged_command(cmd)
    return True


def test_activity_debouncer_continuous_ramps_and_binary() -> None:
    """Verify anti-spam debouncing on continuous actuators, ramps, P0/P1, and binary relays."""
    deb = ActivityDebouncer(min_delta_pct=10.0)

    # First continuous command logs; 4% nudge is suppressed; 10% jump logs
    assert _try_log(deb, _cmd(level_pct=40.0)) is True
    assert _try_log(deb, _cmd(level_pct=44.0)) is False
    assert _try_log(deb, _cmd(level_pct=50.0)) is True

    # Reason-key change logs immediately even with identical level
    assert _try_log(deb, _cmd(level_pct=50.0, reason_key="pre_dark_purge")) is True

    # P1 safety command logs immediately on entry, then debounces tiny same-reason steps (<10%)
    assert (
        _try_log(
            deb,
            _cmd(
                level_pct=52.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="mold_guard_purge",
            ),
        )
        is True
    )
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="light.dim",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=98.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="thermal_light_dimming",
            ),
        )
        is True
    )
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="light.dim",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=96.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="thermal_light_dimming",
            ),
        )
        is False
    )
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="light.dim",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=88.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="thermal_light_dimming",
            ),
        )
        is True
    )
    # P0 emergency cutoff always logs immediately
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="light.dim",
                role=ActuatorRole.GROW_LIGHT,
                turn_on=False,
                level_pct=0.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="emergency_thermal_cutoff",
            ),
        )
        is True
    )

    # On -> Off edge logs immediately
    assert _try_log(deb, _cmd(turn_on=False, level_pct=0.0)) is True

    # Sunrise ramp logs start once, suppresses intermediate steps even >=10%, logs completion
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=12.0,
                reason_key="sunrise_ramp",
            ),
        )
        is True
    )
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=35.0,
                reason_key="sunrise_ramp",
            ),
        )
        is False
    )
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=100.0,
                reason_key="photoperiod_day",
            ),
        )
        is True
    )

    # Binary actuators always log immediately on dispatch
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="cover.shutter",
                role=ActuatorRole.SHADING_COVER,
                turn_on=True,
                level_pct=None,
                reason_key="solar_heat_gain_shading",
            ),
        )
        is True
    )
    assert (
        _try_log(
            deb,
            _cmd(
                actuator_id="cover.shutter",
                role=ActuatorRole.SHADING_COVER,
                turn_on=True,
                level_pct=None,
                reason_key="solar_heat_gain_shading",
            ),
        )
        is True
    )

    # Continuous command with None level transitions cleanly & forget()/clear() reset history
    assert _try_log(deb, _cmd(actuator_id="fan.c", level_pct=None)) is True
    assert _try_log(deb, _cmd(actuator_id="fan.c", level_pct=None)) is False
    assert _try_log(deb, _cmd(actuator_id="fan.c", level_pct=30.0)) is True
    assert _try_log(deb, _cmd(actuator_id="fan.c", level_pct=30.0)) is False
    deb.forget("fan.c")
    assert _try_log(deb, _cmd(actuator_id="fan.c", level_pct=30.0)) is True
    deb.clear()
    assert _try_log(deb, _cmd(actuator_id="fan.c", level_pct=30.0)) is True


def test_command_state_transition_and_locale_formatting() -> None:
    """Verify state transitions and EN/DE (+ fallback) rendering across all event kinds."""
    assert command_state_transition(
        _cmd(role=ActuatorRole.SHADING_COVER, turn_on=True, level_pct=None), None
    ) == (None, "closed")
    assert command_state_transition(
        _cmd(role=ActuatorRole.SHADING_COVER, turn_on=False, level_pct=None),
        ActuatorStateSnapshot("cover.s", ActuatorRole.SHADING_COVER, True),
    ) == ("closed", "opened")

    assert command_state_transition(_cmd(level_pct=50.0), None) == (None, 50)
    assert command_state_transition(
        _cmd(level_pct=50.0),
        ActuatorStateSnapshot("fan.e", ActuatorRole.EXHAUST_FAN, False, 0.0),
    ) == (0, 50)
    assert command_state_transition(
        _cmd(level_pct=50.0),
        ActuatorStateSnapshot("fan.e", ActuatorRole.EXHAUST_FAN, True, 40.0),
    ) == (40, 50)
    assert command_state_transition(
        _cmd(level_pct=50.0),
        ActuatorStateSnapshot("fan.e", ActuatorRole.EXHAUST_FAN, True, None),
    ) == (None, 50)
    assert command_state_transition(
        _cmd(turn_on=False, level_pct=0.0),
        ActuatorStateSnapshot("fan.e", ActuatorRole.EXHAUST_FAN, True, 40.0),
    ) == (40, 0)

    assert command_state_transition(
        _cmd(role=ActuatorRole.HUMIDIFIER, turn_on=True, level_pct=None),
        ActuatorStateSnapshot("hum.t", ActuatorRole.HUMIDIFIER, False),
    ) == ("off", "on")

    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": "exhaust_fan",
                "from_state": 40,
                "to_state": 50,
                "reason_key": "passive_exhaust_cooling",
                "priority": "P3",
            },
            language="de-DE",
        )
        == "Abluft 40\u00a0% → 50\u00a0% (Abluft nutzt kühlere Zuluft · P3)"
    )
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": "exhaust_fan",
                "to_state": 60,
                "reason_key": "passive_exhaust_cooling",
            },
            language="en",
        )
        == "Exhaust fan → 60% (exhausting heat with cooler intake air)"
    )
    assert (
        format_activity_message(
            {"kind": "actuator", "role": "humidifier", "to_state": "on", "reason_key": ""},
            language="en",
        )
        == "Humidifier turned on"
    )
    assert "geschlossen" in format_activity_message(
        {
            "kind": "actuator",
            "role": "shading_cover",
            "to_state": "closed",
            "reason_key": "solar_heat_gain_shading",
            "priority": "P3",
        },
        language="de",
    )
    assert "Bed 1" in format_activity_message(
        {
            "kind": "actuator",
            "role": "irrigation_valve",
            "to_state": "on",
            "detail": "Bed 1",
            "reason_key": "active_irrigation_pulse",
            "priority": "P3",
        },
        language="en",
    )
    assert "30" in format_activity_message(
        {"kind": "manual_hold", "role": "exhaust_fan", "detail": "30"},
        language="en",
    )
    assert "fan.custom" in format_activity_message(
        {"kind": "manual_hold", "target_entity_id": "fan.custom", "detail": "15"},
        language="en",
    )
    stripped_hold_msg = format_activity_message(
        {"kind": "manual_hold", "target_entity_id": "heater:climate.dual_unit", "detail": "15"},
        language="en",
    )
    assert "climate.dual_unit" in stripped_hold_msg
    assert "heater:" not in stripped_hold_msg
    assert "P0" in format_activity_message(
        {"kind": "safety", "reason_key": "emergency_leak_lockout", "priority": "P0"},
        language="en",
    )
    assert "Safety alert" in format_activity_message(
        {"kind": "safety", "reason_key": "emergency_leak_lockout"},
        language="en",
    )
    assert "→" in format_activity_message(
        {"kind": "phase_change", "from_state": "early_veg", "to_state": "late_veg"},
        language="de",
    )
    assert "30" in format_activity_message(
        {"kind": "maintenance", "detail": "30"},
        language="fr",
    )
    assert (
        format_activity_message({"kind": "resume_autopilot"}, language=None)
        == "Autopilot resumed (holds & pauses cleared)"
    )
    assert (
        format_activity_message({"kind": "run_started", "to_state": "seedling"}, language="ar")
        == "New grow run started (Seedling / clone)"
    )
    assert (
        format_activity_message(
            {"kind": "run_finished", "to_state": "drying"}, language="xx-UNKNOWN"
        )
        == "Grow run finished → Drying (60/60)"
    )
    assert (
        format_activity_message({"kind": "carbon_filter_replaced", "detail": "6800"}, language="en")
        == "Carbon filter replaced (reset from 6800 h)"
    )
    assert (
        format_activity_message({"kind": "carbon_filter_replaced", "detail": "6800"}, language="de")
        == "Aktivkohlefilter gewechselt (von 6800\u00a0Std. zurückgesetzt)"
    )
    assert (
        format_activity_message(
            {"kind": "other_event", "reason_key": "custom_reason"}, language="en"
        )
        == "custom reason"
    )


async def test_logbook_platform_and_end_to_end_activity_events(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify coordinator + Lung-Room events describe cleanly and dashboard has logbook card."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("cover", ("open_cover", "close_cover")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, async_noop_service)

    hass.states.async_set("sensor.lb_t", "27.0")
    hass.states.async_set("sensor.lb_h", "55.0")
    hass.states.async_set("sensor.lb_room_t", "24.5")
    hass.states.async_set("sensor.lb_room_h", "50.0")
    hass.states.async_set("light.lb_led", "off", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("fan.lb_exh", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("cover.lb_shade", "open")
    hass.states.async_set("binary_sensor.lb_leak", "off")

    captured, unsub = _capture_events(hass, EVENT_KRAUT_CONTROL_ACTIVITY)
    try:
        entry = make_growbox_entry(
            entry_id="01KRAUTLOGBOOKENTRY00000",
            unique_id="logbook_tent",
            name="Logbook Tent",
            temp_sensors=("sensor.lb_t",),
            humidity_sensors=("sensor.lb_h",),
            genetics_type="photoperiod",
            initial_phase="early_flower",
            phase_day=10,
            grow_light="light.lb_led",
            lights_on_time="06:00:00",
            exhaust_fan="fan.lb_exh",
            carbon_filter_installed=True,
            circulation_fans=(),
            operating_mode="autopilot",
            options={
                CONF_LEAK_SENSOR: "binary_sensor.lb_leak",
            },
            subentries_data=[
                {
                    "subentry_id": "01KRAUTLOGBOOKSUBLR00000",
                    "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                    "title": "South Bedroom",
                    "unique_id": "south_bedroom",
                    "data": {
                        CONF_ROOM_NAME: "South Bedroom",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.lb_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lb_room_h"],
                        CONF_SHADING_COVERS: ["cover.lb_shade"],
                    },
                }
            ],
        )
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

        coord = entry.runtime_data.coordinator
        await coord.async_select_phase_option(GrowthPhase.LATE_FLOWER.value)
        await coord.async_start_maintenance_pause(minutes=20)
        await coord.async_resume_autopilot()

        # P0 leak trip fires safety activity once (not repeated on next refresh)
        hass.states.async_set("binary_sensor.lb_leak", "on")
        await hass.async_block_till_done()
        leak_count_1 = sum(
            1
            for e in captured
            if e.data.get("kind") == "safety" and e.data.get("reason_key") == "water_leak_detected"
        )
        assert leak_count_1 == 1
        await coord.async_refresh()
        await hass.async_block_till_done()
        leak_count_2 = sum(
            1
            for e in captured
            if e.data.get("kind") == "safety" and e.data.get("reason_key") == "water_leak_detected"
        )
        assert leak_count_2 == 1

        # Newly latched manual override emits manual_hold event
        coord.override_tracker.restore_holds({"fan.lb_exh": datetime(2099, 1, 1, 0, 0, tzinfo=UTC)})
        await coord.async_refresh()
        await hass.async_block_till_done()
        assert any(e.data.get("kind") == "manual_hold" for e in captured)

        kinds = {e.data.get("kind") for e in captured}
        assert {"actuator", "phase_change", "maintenance", "resume_autopilot", "safety"} <= kinds

        registered: dict[str, Callable[[LazyEventPartialState], dict[str, object]]] = {}

        def _register(
            domain: str,
            event_type: str,
            cb: Callable[[LazyEventPartialState], dict[str, object]],
        ) -> None:
            assert domain == DOMAIN
            registered[event_type] = cb

        async_describe_events(hass, _register)
        assert EVENT_KRAUT_CONTROL_ACTIVITY in registered
        describer = registered[EVENT_KRAUT_CONTROL_ACTIVITY]

        for ev in captured:
            lazy_ev = LazyEventPartialState(async_event_to_row(ev), {})
            row = describer(lazy_ev)
            assert row[LOGBOOK_ENTRY_NAME]
            assert row[LOGBOOK_ENTRY_MESSAGE]
            assert str(row[LOGBOOK_ENTRY_ICON]).startswith("mdi:")
            assert row[LOGBOOK_ENTRY_CONTEXT_ID] == ev.context.id
            if "entity_id" in ev.data:
                assert row[LOGBOOK_ENTRY_ENTITY_ID] == ev.data["entity_id"]

        dash = build_dashboard_config(hass)
        journal_subview = next(
            v for v in dash["views"] if v.get("subview") and str(v["path"]).endswith("-journal")
        )
        assert not any(
            card.get("type") == "logbook"
            for sec in journal_subview["sections"]
            for card in sec["cards"]
        )
        devices_subview = next(
            v for v in dash["views"] if v.get("subview") and str(v["path"]).endswith("-devices")
        )
        assert not any(
            card.get("type") == "logbook"
            for sec in devices_subview["sections"]
            for card in sec["cards"]
        )
        activity_subview = next(
            v for v in dash["views"] if v.get("subview") and str(v["path"]).endswith("-activity")
        )
        activity_cards = [
            card
            for sec in activity_subview["sections"]
            for card in sec["cards"]
            if card.get("type") == "custom:kraut-control-activity-card"
        ]
        assert len(activity_cards) == 1
    finally:
        unsub()


def test_format_activity_message_include_priority_and_window_open_maintenance() -> None:
    """Verify include_priority=False strips inline P-suffixes and window-open formats cleanly."""
    actuator_data = {
        "kind": "actuator",
        "role": ActuatorRole.EXHAUST_FAN.value,
        "from_state": 30,
        "to_state": 60,
        "reason_key": "passive_exhaust_cooling",
        "priority": "P3",
    }
    assert format_activity_message(actuator_data, language="en").endswith("· P3)")
    assert format_activity_message(actuator_data, language="en", include_priority=False) == (
        "Exhaust fan 30% → 60% (exhausting heat with cooler intake air)"
    )

    safety_data = {
        "kind": "safety",
        "reason_key": "water_leak_detected",
        "priority": "P0",
    }
    assert format_activity_message(safety_data, language="en").endswith("(P0)")
    assert format_activity_message(safety_data, language="en", include_priority=False) == (
        "Safety alert: water leak detected"
    )

    window_pause_data = {"kind": "maintenance", "reason_key": "paused_window_open"}
    assert format_activity_message(window_pause_data, language="en") == (
        "Lung Room window open · paused while window open"
    )
    assert format_activity_message(window_pause_data, language="de") == (
        "Lung-Room-Fenster geöffnet · pausiert bei offenem Fenster"
    )
    window_open_only = {"kind": "maintenance", "reason_key": "lung_room_window_open"}
    assert format_activity_message(window_open_only, language="en") == "Lung Room window open"
    assert format_activity_message(window_open_only, language="de") == "Lung-Room-Fenster geöffnet"


async def test_logbook_irrigation_safety_and_lung_room_debouncer_resets(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify irrigation P0/P1 safety events, Lung-Room holds, and KWL restore debouncer reset."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    from custom_components.kraut_control.const import (
        CONF_DAILY_MAX_SECONDS,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_PULSE_SECONDS,
        CONF_ROOM_VENTILATION_ENTITY,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.engine import (
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
        OperatingMode,
    )

    for dom, srvs in (
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("switch", ("turn_on", "turn_off")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, async_noop_service)

    hass.states.async_set("sensor.lb2_t", "24.5")
    hass.states.async_set("sensor.lb2_h", "60.0")
    hass.states.async_set("sensor.lb2_room_t", "22.0")
    hass.states.async_set("sensor.lb2_room_h", "68.0")
    hass.states.async_set("fan.lb2_kwl", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("switch.lb2_pump", "off")

    captured, unsub = _capture_events(hass, EVENT_KRAUT_CONTROL_ACTIVITY)
    try:
        entry = make_growbox_entry(
            entry_id="01KRAUTLOGBOOKENTRY00002",
            unique_id="logbook_tent_2",
            name="Logbook Tent 2",
            temp_sensors=("sensor.lb2_t",),
            humidity_sensors=("sensor.lb2_h",),
            genetics_type="photoperiod",
            initial_phase="early_flower",
            phase_day=10,
            lights_on_time="06:00:00",
            carbon_filter_installed=True,
            circulation_fans=(),
            operating_mode="autopilot",
            subentries_data=[
                {
                    "subentry_id": "01KRAUTLOGBOOKSUBLR00002",
                    "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                    "title": "KWL Room",
                    "unique_id": "kwl_room",
                    "data": {
                        CONF_ROOM_NAME: "KWL Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.lb2_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lb2_room_h"],
                        CONF_ROOM_VENTILATION_ENTITY: "fan.lb2_kwl",
                    },
                },
                {
                    "subentry_id": "01KRAUTLOGBOOKSUBIRR0002",
                    "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                    "title": "Pot Zone",
                    "unique_id": "pot_zone",
                    "data": {
                        CONF_ZONE_NAME: "Pot Zone",
                        CONF_IRRIGATION_ACTUATOR: "switch.lb2_pump",
                        CONF_SUBSTRATE_TYPE: "standard_soil",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                        CONF_INTERVAL_HOURS: 24,
                        CONF_PULSE_SECONDS: 20,
                        CONF_DAILY_MAX_SECONDS: 60,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 30,
                    },
                },
            ],
        )
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

        coord = entry.runtime_data.coordinator

        # 1) First P1 room mold boost logs on KWL
        kwl_boosts_1 = sum(
            1
            for e in captured
            if e.data.get("kind") == "actuator" and e.data.get("target_entity_id") == "fan.lb2_kwl"
        )
        assert kwl_boosts_1 == 1

        # 2) Room RH drops -> KWL restores transient snapshot & forgets debouncer state
        hass.states.async_set("sensor.lb2_room_h", "45.0")
        hass.states.async_set("sensor.lb2_h", "48.0")
        await coord.async_refresh()
        await hass.async_block_till_done()

        # 3) Room RH spikes again -> second identical KWL boost MUST log again (not suppressed!)
        hass.states.async_set("sensor.lb2_room_h", "68.0")
        await coord.async_refresh()
        await hass.async_block_till_done()
        kwl_boosts_2 = sum(
            1
            for e in captured
            if e.data.get("kind") == "actuator" and e.data.get("target_entity_id") == "fan.lb2_kwl"
        )
        assert kwl_boosts_2 == 2

        # 4) Shared Lung-Room manual hold (non-emergency RH) logs once on lung_room_status
        hass.states.async_set("sensor.lb2_room_h", "45.0")
        room_key = coord.room_key
        assert room_key is not None
        room_rt = get_shared_room(coord, room_key)
        room_rt.override_tracker.restore_holds(
            {"fan.lb2_kwl": datetime(2099, 1, 1, 0, 0, tzinfo=UTC)}
        )
        await coord.async_refresh()
        await hass.async_block_till_done()
        room_hold_events = [
            e
            for e in captured
            if e.data.get("kind") == "manual_hold"
            and e.data.get("target_entity_id") == "fan.lb2_kwl"
        ]
        assert len(room_hold_events) == 1
        assert room_hold_events[0].data.get("entity_id") == "sensor.kwl_room_status"
        await coord.async_resume_autopilot()
        await hass.async_block_till_done()

        # 5) Irrigation P1 safety event (no-VWC lockout) logs on irrigation_status (rising edge)
        coord.stored_state.irrigation_zones["01KRAUTLOGBOOKSUBIRR0002"] = (
            IrrigationZonePersistentState(
                locked_status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
            )
        )
        await coord.async_refresh()
        await hass.async_block_till_done()
        irr_safety = [
            e
            for e in captured
            if e.data.get("kind") == "safety"
            and str(e.data.get("reason_key", "")).startswith("irrigation_no_vwc_response")
        ]
        assert len(irr_safety) == 1
        assert irr_safety[0].data.get("entity_id") == "sensor.pot_zone_irrigation_status"
        # Standing lockout does not spam on subsequent ticks
        await coord.async_refresh()
        await hass.async_block_till_done()
        irr_safety_after = [
            e
            for e in captured
            if e.data.get("kind") == "safety"
            and str(e.data.get("reason_key", "")).startswith("irrigation_no_vwc_response")
        ]
        assert len(irr_safety_after) == 1

        await coord.async_set_operating_mode(OperatingMode.STANDBY)
        await hass.async_block_till_done()
    finally:
        unsub()


async def test_meltem_inactive_and_manual_hold_release_logbook_wording(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Meltem inactive avoids false 0% and expired holds annotate resumed commands."""
    from custom_components.kraut_control.const import (
        CONF_MAX_ROOM_RH_PCT,
        CONF_ROOM_VENTILATION_ENTITY,
    )

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    tracker = ManualOverrideTracker(hass)

    # 1) Meltem "inactive" reports level_pct=None (not 0.0) while explicit "off" still reports 0.0
    hass.states.async_set(
        "select.meltem_vent",
        "inactive",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    vent_adapter = RoomVentilationAdapter(
        hass,
        actuator_id="select.meltem_vent",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_vent",
        override_tracker=tracker,
    )
    snap_inactive = vent_adapter.read_snapshot(now_utc=now)
    assert snap_inactive.is_on is False
    assert snap_inactive.level_pct is None

    cmd_vent = ActuatorCommand(
        actuator_id="select.meltem_vent",
        role=ActuatorRole.ROOM_VENTILATION,
        turn_on=True,
        level_pct=20.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="arbiter_room_ventilation_boost",
    )
    from_st, to_st = command_state_transition(cmd_vent, snap_inactive)
    assert from_st is None
    assert to_st == 20

    # Explicit "off" option still preserves numeric 0%
    hass.states.async_set("select.std_vent", "off", {"options": ["off", "low", "high"]})
    std_adapter = RoomVentilationAdapter(
        hass,
        actuator_id="select.std_vent",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.std_vent",
        override_tracker=tracker,
    )
    snap_off = std_adapter.read_snapshot(now_utc=now)
    assert snap_off.level_pct == 0.0
    assert command_state_transition(cmd_vent, snap_off) == (0, 20)

    msg_de_unknown = format_activity_message(
        {
            "kind": "actuator",
            "role": ActuatorRole.ROOM_VENTILATION.value,
            "to_state": 20,
            "reason_key": "arbiter_room_ventilation_boost",
            "priority": "P3",
            "from_manual_hold": True,
        },
        language="de",
    )
    assert msg_de_unknown == "Raumlüftung (manuell gehalten) → 20\u00a0% (Raumlüftungs-Schub · P3)"

    msg_en_unknown = format_activity_message(
        {
            "kind": "actuator",
            "role": ActuatorRole.ROOM_VENTILATION.value,
            "to_state": 20,
            "reason_key": "arbiter_room_ventilation_boost",
            "priority": "P3",
            "from_manual_hold": True,
        },
        language="en",
    )
    assert msg_en_unknown == (
        "Room ventilation (manually held) → 20% (Lung Room ventilation boost · P3)"
    )

    msg_de_known = format_activity_message(
        {
            "kind": "actuator",
            "role": ActuatorRole.ROOM_VENTILATION.value,
            "from_state": 100,
            "to_state": 20,
            "reason_key": "arbiter_room_ventilation_boost",
            "priority": "P3",
            "from_manual_hold": True,
        },
        language="de",
    )
    assert msg_de_known == (
        "Raumlüftung 100\u00a0% → 20\u00a0% (nach manueller Haltezeit · Raumlüftungs-Schub · P3)"
    )

    msg_en_onoff = format_activity_message(
        {
            "kind": "actuator",
            "role": ActuatorRole.HUMIDIFIER.value,
            "to_state": "on",
            "reason_key": "vpd_humidifying",
            "priority": "P3",
            "from_manual_hold": True,
        },
        language="en",
    )
    assert msg_en_onoff == "Humidifier turned on (after manual hold · VPD humidification · P3)"

    # 3) End-to-end hold expiry sets from_manual_hold=True on the first resumed command
    hass.services.async_register("fan", "set_percentage", async_noop_service)
    hass.services.async_register("fan", "turn_on", async_noop_service)
    hass.services.async_register("fan", "turn_off", async_noop_service)
    hass.services.async_register("select", "select_option", async_noop_service)
    hass.states.async_set("sensor.mh_t", "24.0")
    hass.states.async_set("sensor.mh_h", "55.0")
    hass.states.async_set("fan.mh_exh", "on", {"percentage": 20, "supported_features": 1})
    hass.states.async_set("sensor.mh_room_t", "21.0")
    hass.states.async_set("sensor.mh_room_h", "50.0")
    hass.states.async_set(
        "select.mh_kwl",
        "inactive",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )

    captured, unsub = _capture_events(hass, EVENT_KRAUT_CONTROL_ACTIVITY)
    try:
        entry = make_growbox_entry(
            name="Hold Release Tent",
            temp_sensors=("sensor.mh_t",),
            humidity_sensors=("sensor.mh_h",),
            genetics_type="photoperiod",
            initial_phase="early_veg",
            phase_day=1,
            exhaust_fan="fan.mh_exh",
            carbon_filter_installed=True,
            operating_mode="autopilot",
            subentries_data=[
                {
                    "subentry_id": "01KRAUTMHRELEASELR00001",
                    "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                    "title": "Hold Room",
                    "unique_id": "hold_room",
                    "data": {
                        CONF_ROOM_NAME: "Hold Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.mh_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.mh_room_h"],
                        CONF_ROOM_VENTILATION_ENTITY: "select.mh_kwl",
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    },
                },
            ],
        )
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

        coord = entry.runtime_data.coordinator
        room_key = coord.room_key
        assert room_key is not None
        room_rt = get_shared_room(coord, room_key)

        # Latch active holds on both tent exhaust (manually set to 30%) and room ventilation
        hass.states.async_set("fan.mh_exh", "on", {"percentage": 30, "supported_features": 1})
        future_hold = datetime(2099, 1, 1, 0, 0, tzinfo=UTC)
        coord.override_tracker.restore_holds({"fan.mh_exh": future_hold})
        room_rt.override_tracker.restore_holds({"select.mh_kwl": future_hold})
        await coord.async_refresh()
        await hass.async_block_till_done()

        # Expire both holds naturally (without pressing Resume Autopilot) and trigger control
        past_hold = datetime(2020, 1, 1, 0, 0, tzinfo=UTC)
        before_past = past_hold - timedelta(seconds=1)
        coord.override_tracker.restore_holds({"fan.mh_exh": past_hold}, now_utc=before_past)
        room_rt.override_tracker.restore_holds({"select.mh_kwl": past_hold}, now_utc=before_past)
        coord.adapters["fan.mh_exh"]._last_write_monotonic = -1000.0
        room_rt.adapters["select.mh_kwl"]._last_write_monotonic = -1000.0
        freezer.tick(timedelta(seconds=30))
        hass.states.async_set("sensor.mh_t", "30.5")
        hass.states.async_set("sensor.mh_room_h", "68.0")
        captured.clear()
        await coord.async_refresh()
        await hass.async_block_till_done()

        tent_resumed = [
            e
            for e in captured
            if e.data.get("kind") == "actuator" and e.data.get("target_entity_id") == "fan.mh_exh"
        ]
        room_resumed = [
            e
            for e in captured
            if e.data.get("kind") == "actuator"
            and e.data.get("target_entity_id") == "select.mh_kwl"
        ]
        assert tent_resumed and tent_resumed[0].data.get("from_manual_hold") is True
        assert tent_resumed[0].data.get("from_state") == 30
        assert room_resumed and room_resumed[0].data.get("from_manual_hold") is True
        assert "from_state" not in room_resumed[0].data
    finally:
        unsub()


def test_attribution_name_manual_detection_and_command_formatting() -> None:
    """Verify KrautControl attribution labels, manual flags, and command message formatting."""
    assert format_attribution_name(None) == "KrautControl"
    assert format_attribution_name("") == "KrautControl"
    assert format_attribution_name("Zelt 1") == "KrautControl · Zelt 1"
    assert format_attribution_name("KrautControl · Zelt 1") == "KrautControl · Zelt 1"
    assert (
        format_attribution_name("Zelt 1", manual=True, language="de")
        == "KrautControl · Zelt 1 (Manuell)"
    )
    assert (
        format_attribution_name("Tent 1", manual=True, language="en")
        == "KrautControl · Tent 1 (Manual)"
    )

    assert is_manual_command_reason("manual_water_now_pulse") is True
    assert is_manual_command_reason("inspection_light_dim") is True
    assert is_manual_command_reason("ac_infinity_mode_takeover") is True
    assert is_manual_command_reason("paused_tending", maintenance_pause_active=False) is False
    assert is_manual_command_reason("paused_tending", maintenance_pause_active=True) is True
    assert is_manual_command_reason("passive_exhaust_cooling") is False

    assert (
        format_command_message(
            {"role": "exhaust_fan", "reason_key": "passive_exhaust_cooling"},
            language="de",
        )
        == "Abluft angepasst (Abluft nutzt kühlere Zuluft)"
    )
    assert (
        format_command_message(
            {
                "role": "irrigation_valve",
                "detail": "Zone A",
                "reason_key": "manual_water_now_pulse",
            },
            language="en",
        )
        == "Irrigation Zone A adjusted (manual Water Now pulse)"
    )
    assert format_command_message({"role": "exhaust_fan"}, language="en") == "Exhaust fan adjusted"
    assert (
        format_command_message({"reason_key": "ac_infinity_mode_takeover"}, language="de")
        == "UIS-Modus auf manuelle Steuerung umgestellt"
    )
    assert format_command_message({}, language="de") == "Steuerbefehl gesendet"
    assert format_command_message({}, language="en") == "command sent"


async def test_device_activity_context_attribution_hybrid_and_manual(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify HA ContextAugmenter attributes full and debounced service calls to KrautControl."""
    from homeassistant.components.logbook.const import CONTEXT_DOMAIN, CONTEXT_NAME
    from homeassistant.components.logbook.processor import (
        ContextAugmenter,
        EntityNameCache,
        EventCache,
        LogbookRun,
    )
    from homeassistant.const import EVENT_STATE_CHANGED

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    hass.config.language = "de"

    recorded_calls: list[ServiceCall] = []

    async def _apply_state(call: ServiceCall) -> None:
        recorded_calls.append(call)
        entity_id = call.data.get("entity_id")
        if call.domain == "fan" and call.service == "set_percentage" and entity_id:
            hass.states.async_set(
                entity_id,
                "on",
                {"percentage": call.data["percentage"], "supported_features": 1},
                context=call.context,
            )
        elif call.domain == "light" and call.service == "turn_on" and entity_id:
            attrs: dict[str, object] = {"supported_color_modes": ["brightness"]}
            if "brightness_pct" in call.data:
                attrs["brightness"] = round(call.data["brightness_pct"] * 2.55)
            hass.states.async_set(entity_id, "on", attrs, context=call.context)
        elif call.domain == "switch" and entity_id:
            hass.states.async_set(
                entity_id,
                "on" if call.service == "turn_on" else "off",
                context=call.context,
            )

    for dom, srvs in (
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("light", ("turn_on", "turn_off")),
        ("switch", ("turn_on", "turn_off")),
    ):
        for srv in srvs:
            hass.services.async_register(dom, srv, _apply_state)

    hass.states.async_set("sensor.ctx_t", "26.8")
    hass.states.async_set("sensor.ctx_h", "65.0")
    hass.states.async_set("fan.ctx_exh", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("light.ctx_led", "off", {"supported_color_modes": ["brightness"]})

    activity_events, unsub_activity = _capture_events(hass, EVENT_KRAUT_CONTROL_ACTIVITY)
    command_events, unsub_command = _capture_events(hass, EVENT_KRAUT_CONTROL_COMMAND)
    state_events: list[Event[Mapping[str, Any]]] = []

    @callback
    def _on_state_changed(event: Event[Any]) -> None:
        state_events.append(event)

    unsubs = [
        unsub_activity,
        unsub_command,
        hass.bus.async_listen(EVENT_STATE_CHANGED, _on_state_changed),
    ]

    try:
        entry = make_growbox_entry(
            entry_id="01KRAUTCTXATTRIB00000001",
            unique_id="ctx_tent",
            name="Zelt 1",
            temp_sensors=("sensor.ctx_t",),
            humidity_sensors=("sensor.ctx_h",),
            genetics_type="photoperiod",
            initial_phase="early_veg",
            phase_day=5,
            grow_light="light.ctx_led",
            lights_on_time="00:00:00",
            exhaust_fan="fan.ctx_exh",
            carbon_filter_installed=True,
            circulation_fans=(),
            operating_mode="autopilot",
        )
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

        coord = entry.runtime_data.coordinator

        external_events: dict[
            Any, tuple[str, Callable[[LazyEventPartialState], dict[str, object]]]
        ] = {}

        def _reg(
            domain: str,
            event_type: str,
            cb: Callable[[LazyEventPartialState], dict[str, object]],
        ) -> None:
            external_events[event_type] = (domain, cb)

        async_describe_events(hass, _reg)
        assert EVENT_KRAUT_CONTROL_ACTIVITY in external_events
        assert EVENT_KRAUT_CONTROL_COMMAND in external_events

        run = LogbookRun(
            context_lookup={None: None},
            external_events=external_events,
            event_cache=EventCache({}),
            entity_name_cache=EntityNameCache(hass),
            include_entity_name=True,
            timestamp=False,
        )
        augmenter = ContextAugmenter(run)

        # 1) Initial fan command emitted EVENT_KRAUT_CONTROL_ACTIVITY sharing Context with fan call
        fan_calls = [
            c
            for c in recorded_calls
            if c.domain == "fan" and c.data.get("entity_id") == "fan.ctx_exh"
        ]
        assert fan_calls
        first_fan_ctx = fan_calls[0].context
        assert first_fan_ctx.origin_event is not None
        assert first_fan_ctx.origin_event.event_type == EVENT_KRAUT_CONTROL_ACTIVITY
        matching_act = [e for e in activity_events if e.context.id == first_fan_ctx.id]
        assert len(matching_act) == 1

        fan_state_ev = next(
            e
            for e in state_events
            if e.data.get("entity_id") == "fan.ctx_exh" and e.context.id == first_fan_ctx.id
        )
        ctx_row = augmenter.get_context(None, async_event_to_row(fan_state_ev))
        assert ctx_row is not None
        augmented: dict[str, Any] = {}
        augmenter.augment(augmented, ctx_row)
        assert augmented[CONTEXT_DOMAIN] == DOMAIN
        assert augmented[CONTEXT_NAME] == "KrautControl · Zelt 1"

        # 2) Small <10% fan adjustment suppresses Growbox activity but still emits command context
        activity_events.clear()
        command_events.clear()
        recorded_calls.clear()
        state_events.clear()
        fan_adapter = coord.adapters["fan.ctx_exh"]
        fan_adapter._last_write_monotonic = -1000.0
        fan_state = hass.states.get("fan.ctx_exh")
        assert fan_state is not None
        current_pct = int(fan_state.attributes["percentage"])
        nudge_pct = current_pct + 4 if current_pct <= 90 else current_pct - 4
        nudge_cmd = _cmd(
            actuator_id="fan.ctx_exh",
            level_pct=float(nudge_pct),
            reason_key=coord.activity.debouncer._last_by_actuator["fan.ctx_exh"].reason_key,
        )
        await async_dispatch_tent_command(
            coord,
            nudge_cmd,
            now_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            winning_by_entity={"fan.ctx_exh": nudge_cmd},
            prev_by_actuator={},
        )
        await hass.async_block_till_done()

        assert not [e for e in activity_events if e.data.get("kind") == "actuator"]
        assert len(command_events) == 1
        assert "entity_id" not in command_events[0].data
        assert "device_id" not in command_events[0].data
        assert recorded_calls
        assert recorded_calls[0].context.id == command_events[0].context.id
        assert recorded_calls[0].context.origin_event is not None
        assert recorded_calls[0].context.origin_event.event_type == EVENT_KRAUT_CONTROL_COMMAND

        nudge_state_ev = next(
            e
            for e in state_events
            if e.data.get("entity_id") == "fan.ctx_exh"
            and e.context.id == command_events[0].context.id
        )
        nudge_ctx_row = augmenter.get_context(None, async_event_to_row(nudge_state_ev))
        assert nudge_ctx_row is not None
        nudge_aug: dict[str, Any] = {}
        augmenter.augment(nudge_aug, nudge_ctx_row)
        assert nudge_aug[CONTEXT_DOMAIN] == DOMAIN
        assert nudge_aug[CONTEXT_NAME] == "KrautControl · Zelt 1"

        # 3) Manual KrautControl command (e.g. inspection light) gets "(Manuell)" attribution
        activity_events.clear()
        state_events.clear()
        light_adapter = coord.adapters["light.ctx_led"]
        light_adapter._last_write_monotonic = -1000.0
        manual_light_cmd = _cmd(
            actuator_id="light.ctx_led",
            role=ActuatorRole.GROW_LIGHT,
            turn_on=True,
            level_pct=20.0,
            reason_key="inspection_light_dim",
        )
        await async_dispatch_tent_command(
            coord,
            manual_light_cmd,
            now_utc=datetime(2026, 6, 15, 12, 5, tzinfo=UTC),
            winning_by_entity={"light.ctx_led": manual_light_cmd},
            prev_by_actuator={},
        )
        await hass.async_block_till_done()

        manual_act = [
            e for e in activity_events if e.data.get("reason_key") == "inspection_light_dim"
        ]
        assert len(manual_act) == 1
        assert manual_act[0].data.get("manual") is True
        manual_state_ev = next(
            e
            for e in state_events
            if e.data.get("entity_id") == "light.ctx_led"
            and e.context.id == manual_act[0].context.id
        )
        manual_ctx_row = augmenter.get_context(None, async_event_to_row(manual_state_ev))
        assert manual_ctx_row is not None
        manual_aug: dict[str, Any] = {}
        augmenter.augment(manual_aug, manual_ctx_row)
        assert manual_aug[CONTEXT_DOMAIN] == DOMAIN
        assert manual_aug[CONTEXT_NAME] == "KrautControl · Zelt 1 (Manuell)"
    finally:
        for unsub in unsubs:
            unsub()


async def test_composite_ventilation_and_repair_context_attribution(
    hass: HomeAssistant,
) -> None:
    """Verify SwitchedDimmer, RoomVentilation restore/standby, and UIS repair attribution."""
    from custom_components.kraut_control.engine import StandbyReleasePolicy
    from custom_components.kraut_control.repairs import AcInfinityConflictRepairFlow

    recorded_calls: list[ServiceCall] = []

    async def _record(call: ServiceCall) -> None:
        recorded_calls.append(call)

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("switch", ("turn_on", "turn_off")),
        ("select", ("select_option",)),
    ):
        for srv in srvs:
            hass.services.async_register(dom, srv, _record)

    # 1) SwitchedPowerAdapter shares ONE context & ONE hook across relay + dimmer
    hass.states.async_set("switch.ctx_relay", "off")
    hass.states.async_set("light.ctx_dim", "off", {"supported_color_modes": ["brightness"]})
    tracker = ManualOverrideTracker(hass)
    dim_adapter = LightActuatorAdapter(
        hass,
        actuator_id="light.ctx_dim",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.ctx_dim",
    )
    sw_dim = SwitchedPowerAdapter(
        hass,
        actuator_id="light.ctx_dim",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.ctx_relay",
        control_adapter=dim_adapter,
        override_tracker=tracker,
    )
    hook_contexts: list[str] = []
    sw_cmd = _cmd(
        actuator_id="light.ctx_dim",
        role=ActuatorRole.GROW_LIGHT,
        turn_on=True,
        level_pct=60.0,
        reason_key="photoperiod_day",
    )
    res = await sw_dim.async_apply(
        sw_cmd,
        now_utc=datetime(2026, 6, 15, 12, 10, tzinfo=UTC),
        before_dispatch=lambda ctx: hook_contexts.append(ctx.id),
    )
    assert res.dispatched is True
    assert len(hook_contexts) == 1
    assert len(recorded_calls) == 2
    assert recorded_calls[0].context.id == hook_contexts[0]
    assert recorded_calls[1].context.id == hook_contexts[0]

    # 2) RoomVentilationAdapter transient restore & standby baseline invoke before_dispatch
    hass.states.async_set(
        "select.ctx_kwl",
        "low",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    vent = RoomVentilationAdapter(
        hass,
        actuator_id="select.ctx_kwl",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.ctx_kwl",
        override_tracker=tracker,
    )
    cmd_events, unsub = _capture_events(hass, EVENT_KRAUT_CONTROL_COMMAND)
    try:
        recorded_calls.clear()
        vent.capture_transient_snapshot()
        restored = await vent.async_restore_transient_snapshot(
            before_dispatch=lambda ctx: async_fire_command_event(
                hass,
                name="Lungenraum",
                role=ActuatorRole.ROOM_VENTILATION.value,
                reason_key="restore_transient_snapshot",
                target_entity_id="select.ctx_kwl",
                context=ctx,
            )
        )
        await hass.async_block_till_done()
        assert restored is True
        assert len(cmd_events) == 1
        assert recorded_calls[-1].context.id == cmd_events[0].context.id

        recorded_calls.clear()
        cmd_events.clear()
        standby_ok = await vent.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_preset="medium",
            before_dispatch=lambda ctx: async_fire_command_event(
                hass,
                name="Lungenraum",
                role=ActuatorRole.ROOM_VENTILATION.value,
                reason_key="standby_baseline",
                target_entity_id="select.ctx_kwl",
                context=ctx,
            ),
        )
        await hass.async_block_till_done()
        assert standby_ok is True
        assert len(cmd_events) == 1
        assert recorded_calls[-1].context.id == cmd_events[0].context.id

        # 3) AC Infinity repair confirmation emits manual command event sharing select context
        hass.states.async_set("select.uis_mode", "Auto", {"options": ["Off", "On", "Auto"]})
        repair_entry = make_growbox_entry(
            entry_id="01KRAUTREPAIRCTX00000001",
            name="Zelt 2",
        )
        repair_entry.add_to_hass(hass)
        recorded_calls.clear()
        cmd_events.clear()
        flow = AcInfinityConflictRepairFlow(
            {"entry_id": repair_entry.entry_id, "mode_entity_id": "select.uis_mode"}
        )
        flow.hass = hass
        result = await flow.async_step_init(user_input={})
        await hass.async_block_till_done()
        assert result["type"] is FlowResultType.CREATE_ENTRY
        assert result.get("errors") is None
        assert len(cmd_events) == 1
        assert cmd_events[0].data.get("manual") is True
        assert cmd_events[0].data.get("name") == "Zelt 2"
        assert recorded_calls[-1].context.id == cmd_events[0].context.id
    finally:
        unsub()


def test_format_activity_message_rejects_non_finite_numeric_states() -> None:
    """Non-finite NaN/Inf actuator levels do not raise ValueError/OverflowError in logbook."""
    for non_finite in (float("nan"), float("inf"), float("-inf")):
        # Non-finite to_state falls back cleanly instead of crashing round(float(val)).
        msg_to = format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.EXHAUST_FAN.value,
                "from_state": 30,
                "to_state": non_finite,
            },
            language="en",
        )
        assert isinstance(msg_to, str) and msg_to
        assert "nan" not in msg_to.lower() and "inf" not in msg_to.lower()

        # Finite to_state with non-finite from_state renders target level without crashing.
        msg_from = format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.EXHAUST_FAN.value,
                "from_state": non_finite,
                "to_state": 50,
            },
            language="en",
        )
        assert "→ 50%" in msg_from
        assert "nan" not in msg_from.lower() and "inf" not in msg_from.lower()


def test_format_shift_rate_detail_and_lights_on_shift_localization() -> None:
    """Verify _format_shift_rate_detail localizes canonical '<N> min/d' and passes other text through."""
    from custom_components.kraut_control.logbook import _format_shift_rate_detail

    assert _format_shift_rate_detail("30 min/d", "de") == "30\u00a0Min./T."
    assert _format_shift_rate_detail(" 30 min/d ", "en") == "30 min/d"
    assert _format_shift_rate_detail("1200 min/d", "de") == "1.200\u00a0Min./T."
    assert _format_shift_rate_detail("custom rate", "de") == "custom rate"
    assert _format_shift_rate_detail("abc min/d", "de") == "abc min/d"

    msg_de = format_activity_message(
        {
            "kind": "lights_on_shift_started",
            "from_state": "06:00",
            "to_state": "18:00",
            "detail": "30 min/d",
        },
        language="de",
    )
    assert "30\u00a0Min./T." in msg_de

    msg_en = format_activity_message(
        {
            "kind": "lights_on_shift_started",
            "from_state": "06:00",
            "to_state": "18:00",
            "detail": "30 min/d",
        },
        language="en",
    )
    assert "30 min/d" in msg_en

    msg_passthrough = format_activity_message(
        {
            "kind": "lights_on_shift_started",
            "from_state": "06:00",
            "to_state": "18:00",
            "detail": "manual step",
        },
        language="de",
    )
    assert "manual step" in msg_passthrough

    # Huge integers exceeding IEEE-754 float range or Python's int-string digit limit fall back cleanly
    huge_float_overflow = "9" * 400 + " min/d"
    assert _format_shift_rate_detail(huge_float_overflow, "de") == huge_float_overflow
    huge_digit_overflow = "9" * 5000 + " min/d"
    assert _format_shift_rate_detail(huge_digit_overflow, "de") == huge_digit_overflow


def test_activity_debouncer_copy_and_edge_thresholds() -> None:
    """Verify debouncer cloning, threshold sanitization, and negative-zero/NaN level handling."""
    nan_deb = ActivityDebouncer(min_delta_pct=float("nan"))
    assert _try_log(nan_deb, _cmd(level_pct=40.0)) is True
    assert _try_log(nan_deb, _cmd(level_pct=45.0)) is False
    assert _try_log(nan_deb, _cmd(level_pct=50.0)) is True

    zero_deb = ActivityDebouncer(min_delta_pct=-5.0)
    assert _try_log(zero_deb, _cmd(level_pct=-0.0)) is True
    assert _try_log(zero_deb, _cmd(level_pct=0.0)) is True  # delta 0.0 >= 0.0

    # Clone preserves history independently from the original debouncer
    clone = nan_deb.copy()
    assert _try_log(clone, _cmd(level_pct=54.0)) is False
    assert _try_log(clone, _cmd(level_pct=65.0)) is True
    # Original still has 50.0 recorded, so 54.0 is suppressed and 60.0 logs
    assert _try_log(nan_deb, _cmd(level_pct=54.0)) is False
    assert _try_log(nan_deb, _cmd(level_pct=60.0)) is True

    # Non-finite level_pct is normalized to None without crashing
    assert _try_log(nan_deb, _cmd(actuator_id="fan.nan", level_pct=float("nan"))) is True
    assert _try_log(nan_deb, _cmd(actuator_id="fan.nan", level_pct=float("inf"))) is False


async def test_activity_tracker_hold_lifecycle_and_device_resolution(
    hass: HomeAssistant,
) -> None:
    """Verify tracker copy/forget/emit paths, blank-ID resolution, and payload sanitization."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    src = ActuatorActivityTracker(logged_manual_holds={"fan.a", "fan.b"})
    src.pending_hold_release_log.add("fan.c")
    src.debouncer.record_logged_command(_cmd(actuator_id="fan.a", level_pct=40.0))

    dst = ActuatorActivityTracker()
    dst.copy_hold_state_from(src)
    assert dst.logged_manual_holds == {"fan.a", "fan.b"}
    assert dst.pending_hold_release_log == {"fan.c"}
    assert dst.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=44.0)) is False

    # Mutating copy does not affect source; forget_actuator clears only the targeted actuator
    dst.forget_actuator("fan.a")
    assert "fan.a" not in dst.logged_manual_holds
    assert "fan.b" in dst.logged_manual_holds
    assert dst.debouncer.will_log_command(_cmd(actuator_id="fan.a", level_pct=44.0)) is True
    assert "fan.a" in src.logged_manual_holds

    # Coalesced write clears pending hold-release flag without advancing debouncer
    dst.note_dispatch(
        _cmd(actuator_id="fan.c", level_pct=50.0),
        dispatched=False,
        coalesced=True,
        log_full=True,
    )
    assert dst.resumed_from_hold("fan.c") is False
    assert dst.debouncer.will_log_command(_cmd(actuator_id="fan.c", level_pct=50.0)) is True

    # retain_holds drops holds cleared mid-tick by P0/P1 overrides
    dst.retain_holds({"fan.b"})
    assert dst.logged_manual_holds == {"fan.b"}

    # emit_new_manual_holds with announce=False records holds & clears debouncer silently
    activity_events, unsub_act = _capture_events(hass, EVENT_KRAUT_CONTROL_ACTIVITY)
    command_events, unsub_cmd = _capture_events(hass, EVENT_KRAUT_CONTROL_COMMAND)
    try:
        hold_until = now + timedelta(minutes=30)
        dst.debouncer.record_logged_command(_cmd(actuator_id="fan.silent", level_pct=50.0))
        dst.emit_new_manual_holds(
            hass,
            active_holds={"fan.silent": hold_until},
            adapters={},
            now_utc=now,
            name="Tent 1",
            status_eid="sensor.tent_1_status",
            device_id=None,
            announce=False,
        )
        await hass.async_block_till_done()
        assert not activity_events
        assert dst.logged_manual_holds == {"fan.silent"}
        assert (
            dst.debouncer.will_log_command(_cmd(actuator_id="fan.silent", level_pct=50.0)) is True
        )

        # Second call with announce=True skips already-logged fan.silent and announces new fan.new
        dst.emit_new_manual_holds(
            hass,
            active_holds={"fan.silent": hold_until, "fan.new": hold_until},
            adapters={},
            now_utc=now,
            name="Tent 1",
            status_eid="sensor.tent_1_status",
            device_id=None,
            announce=True,
        )
        await hass.async_block_till_done()
        assert len(activity_events) == 1
        assert activity_events[0].data["target_entity_id"] == "fan.new"
        assert "role" not in activity_events[0].data

        # Blank IDs fail closed in resolve_device_and_status_entity
        assert resolve_device_and_status_entity(hass, entry_id="   ", status_key="status") == (
            None,
            None,
        )
        entry = make_growbox_entry(entry_id="01KRAUTDEVRES00000000001", name="Resolve Tent")
        entry.add_to_hass(hass)
        dev_reg = dr.async_get(hass)
        device = dev_reg.async_get_or_create(
            config_entry_id=entry.entry_id,
            identifiers={growbox_device_identifier(entry.entry_id)},
            name="Resolve Tent",
        )
        assert resolve_device_and_status_entity(
            hass,
            entry_id=entry.entry_id,
            status_key="status",
            subentry_id="   ",
        ) == (None, None)
        assert resolve_device_and_status_entity(
            hass,
            entry_id=entry.entry_id,
            status_key="  ",
        ) == (device.id, None)

        # is_manual_command_reason handles blank/None and ':detail' qualifiers
        assert is_manual_command_reason(None) is False
        assert is_manual_command_reason("   ") is False
        assert is_manual_command_reason("manual_water_now_pulse:zone_1") is True
        assert (
            is_manual_command_reason("tending_gentle_exhaust:custom", maintenance_pause_active=True)
            is True
        )

        # Payload sanitization normalizes -0.0/finite floats and drops non-finites/bools/blanks
        activity_events.clear()
        async_fire_activity_event(
            hass,
            name="Tent 1",
            kind="actuator",
            reason_key="passive_exhaust_cooling",
            from_state=-0.0,
            to_state=42.5,
        )
        async_fire_activity_event(
            hass,
            name="Tent 1",
            kind="actuator",
            reason_key="passive_exhaust_cooling",
            from_state=float("nan"),
            to_state=True,
        )
        async_fire_command_event(
            hass,
            name="Tent 1",
            role="irrigation_valve",
            reason_key="manual_water_now_pulse",
            target_entity_id=None,
            detail="Zone A",
            manual=True,
        )
        async_fire_command_event(hass, name="   ", role="", reason_key=None, detail="  ")
        await hass.async_block_till_done()

        assert activity_events[0].data["from_state"] == 0.0
        assert activity_events[0].data["to_state"] == 42.5
        assert "from_state" not in activity_events[1].data
        assert "to_state" not in activity_events[1].data
        assert command_events[0].data == {
            "name": "Tent 1",
            "role": "irrigation_valve",
            "reason_key": "manual_water_now_pulse",
            "detail": "Zone A",
            "manual": True,
        }
        assert command_events[1].data == {}

        # async_apply_tracked_command with blank entry_id falls back to command event
        hass.states.async_set("light.blank_entry", "off", {"supported_color_modes": ["brightness"]})

        hass.services.async_register("light", "turn_on", async_noop_service)
        light_adapter = LightActuatorAdapter(
            hass,
            actuator_id="light.blank_entry",
            role=ActuatorRole.GROW_LIGHT,
            entity_id="light.blank_entry",
        )
        activity_events.clear()
        command_events.clear()
        write_res = await dst.async_apply_tracked_command(
            hass,
            light_adapter,
            _cmd(
                actuator_id="light.blank_entry",
                role=ActuatorRole.GROW_LIGHT,
                turn_on=True,
                level_pct=50.0,
                reason_key="photoperiod_day",
            ),
            None,
            now_utc=now,
            name="Tent 1",
            entry_id="   ",
        )
        await hass.async_block_till_done()
        assert write_res.dispatched is True
        assert not activity_events
        assert len(command_events) == 1
    finally:
        unsub_act()
        unsub_cmd()


def test_format_activity_message_all_event_kinds_and_fallbacks() -> None:
    """Verify localization and defensive fallbacks across every activity kind and helper."""
    from custom_components.kraut_control.logbook import _safe_t

    # _safe_t returns fallback on missing keys and bad format parameters
    assert _safe_t("en", "logbook.templates.does_not_exist", "fallback") == "fallback"
    assert _safe_t("en", "logbook.templates.manual_hold", "fallback", wrong=1) == "fallback"

    # Generic actuator fallbacks, scalar details, and binary off/opened/stopped actions
    assert format_activity_message({"kind": "actuator", "to_state": "off"}, language="en") == (
        "Actuator turned off"
    )
    assert (
        format_activity_message(
            {"kind": "actuator", "role": "shading_cover", "to_state": "opened"},
            language="en",
        )
        == "Shading cover opened"
    )
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": "irrigation_valve",
                "to_state": "off",
                "detail": 2,
            },
            language="en",
        )
        == "Irrigation 2: stopped"
    )
    assert (
        format_activity_message(
            {"kind": "actuator", "role": "humidifier", "to_state": "on", "detail": 12.5},
            language="en",
        )
        == "Humidifier 12.5 turned on"
    )
    assert (
        format_activity_message(
            {"kind": "actuator", "role": "humidifier", "to_state": "on", "detail": -0.0},
            language="en",
        )
        == "Humidifier 0 turned on"
    )
    assert (
        format_activity_message(
            {"kind": "actuator", "role": "humidifier", "to_state": "on", "detail": True},
            language="en",
        )
        == "Humidifier turned on"
    )

    # Manual hold fallback when neither role nor target_entity_id is set
    assert format_activity_message({"kind": "manual_hold"}, language="en") == (
        "Manual override detected on Actuator (— min hold)"
    )

    # Actuator exclusion: resumed, timed, indefinite, and missing detail
    assert (
        format_activity_message(
            {
                "kind": "actuator_exclusion",
                "role": "exhaust_fan",
                "reason_key": "actuator_resumed",
            },
            language="en",
        )
        == "Exhaust fan resumed under Autopilot control"
    )
    assert (
        format_activity_message(
            {"kind": "actuator_exclusion", "role": "heater", "detail": "45"},
            language="en",
        )
        == "Heater paused from automation (45 min; P0 safety stays active)"
    )
    assert (
        format_activity_message(
            {"kind": "actuator_exclusion", "role": "heater", "detail": "indefinite"},
            language="en",
        )
        == "Heater paused from automation until resumed (P0 safety stays active)"
    )
    assert (
        format_activity_message({"kind": "actuator_exclusion"}, language="en")
        == "Actuator paused from automation until resumed (P0 safety stays active)"
    )

    # Safety without reason_key (with and without priority)
    assert format_activity_message({"kind": "safety", "priority": "P0"}, language="en") == (
        "Safety alert (P0)"
    )
    assert format_activity_message({"kind": "safety"}, language="en") == "Safety alert"

    # Action hints: normal, specialized tank copy (humidifier/dehumidifier), and missing reason
    assert (
        format_activity_message(
            {"kind": "action_hint", "reason_key": "check_filter"},
            language="en",
        )
        == "Action hint: Check carbon filter"
    )
    hum_hint = format_activity_message(
        {
            "kind": "action_hint",
            "reason_key": "refill_or_empty_appliance",
            "detail": "humidifier",
        },
        language="en",
    )
    dehum_hint = format_activity_message(
        {
            "kind": "action_hint",
            "reason_key": "refill_or_empty_appliance",
            "detail": "dehumidifier",
        },
        language="en",
    )
    generic_tank_hint = format_activity_message(
        {"kind": "action_hint", "reason_key": "refill_or_empty_appliance", "detail": "other"},
        language="en",
    )
    assert hum_hint != generic_tank_hint
    assert dehum_hint != generic_tank_hint
    assert hum_hint != dehum_hint
    assert format_activity_message({"kind": "action_hint"}, language="en") == "Action hint: —"

    # Gradual lights-on shift completed & cancelled
    assert (
        format_activity_message(
            {"kind": "lights_on_shift_completed", "to_state": "18:00"},
            language="en",
        )
        == "Gradual lights-on shift completed (18:00)"
    )
    assert (
        format_activity_message(
            {"kind": "lights_on_shift_cancelled", "from_state": "06:00", "to_state": "12:00"},
            language="en",
        )
        == "Gradual lights-on shift canceled (kept 12:00 instead of 06:00)"
    )

    # Missing phase key renders em-dash placeholder
    assert format_activity_message({"kind": "phase_change"}, language="en") == (
        "Growth phase changed: — → —"
    )

    # Carbon filter detail: numeric int/float, decimal string, None/bool, non-finite string, text
    assert (
        format_activity_message({"kind": "carbon_filter_replaced", "detail": 6800}, language="en")
        == "Carbon filter replaced (reset from 6800 h)"
    )
    assert (
        format_activity_message({"kind": "carbon_filter_replaced", "detail": 6800.5}, language="en")
        == "Carbon filter replaced (reset from 6800.5 h)"
    )
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": "6800.5"}, language="de"
        )
        == "Aktivkohlefilter gewechselt (von 6800,5\u00a0Std. zurückgesetzt)"
    )
    assert (
        format_activity_message({"kind": "carbon_filter_replaced", "detail": None}, language="en")
        == "Carbon filter replaced (reset from 0 h)"
    )
    assert (
        format_activity_message({"kind": "carbon_filter_replaced", "detail": "nan"}, language="en")
        == "Carbon filter replaced (reset from 0 h)"
    )
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": "unknown"}, language="en"
        )
        == "Carbon filter replaced (reset from unknown h)"
    )

    # Journal entries: with category + detail, without detail, and empty category fallback
    assert (
        format_activity_message(
            {"kind": "journal_entry", "reason_key": "watering_feeding", "detail": "EC 1.4"},
            language="en",
        )
        == "Journal (Watering / Feeding): EC 1.4"
    )
    assert (
        format_activity_message(
            {"kind": "journal_entry", "reason_key": "training"},
            language="en",
        )
        == "Journal (Training)"
    )
    assert (
        format_activity_message(
            {"kind": "journal_entry", "detail": "All healthy"},
            language="en",
        )
        == "Journal (Note): All healthy"
    )

    # Unknown kind with no reason_key falls back to readable kind
    assert format_activity_message({"kind": "custom_milestone"}, language="en") == (
        "custom milestone"
    )


def test_logbook_describers_handle_missing_fields_and_command_events(
    hass: HomeAssistant,
) -> None:
    """Verify activity and command event describers handle omitted fields and corrupt payloads."""
    hass.config.language = "en"
    registered: dict[str, Callable[[LazyEventPartialState], dict[str, object]]] = {}

    def _register(
        domain: str,
        event_type: str,
        cb: Callable[[LazyEventPartialState], dict[str, object]],
    ) -> None:
        assert domain == DOMAIN
        registered[event_type] = cb

    async_describe_events(hass, _register)
    act_describer = registered[EVENT_KRAUT_CONTROL_ACTIVITY]
    cmd_describer = registered[EVENT_KRAUT_CONTROL_COMMAND]

    # Activity event without entity_id and unknown kind uses default icon and omits entity_id
    act_ev: Event[Mapping[str, Any]] = Event(
        EVENT_KRAUT_CONTROL_ACTIVITY,
        {"name": "Tent 1", "kind": "unknown_kind", "reason_key": ""},
    )
    act_row = act_describer(LazyEventPartialState(async_event_to_row(act_ev), {}))
    assert act_row[LOGBOOK_ENTRY_NAME] == "KrautControl · Tent 1"
    assert act_row[LOGBOOK_ENTRY_ICON] == "mdi:greenhouse"
    assert LOGBOOK_ENTRY_ENTITY_ID not in act_row

    # Command event with role vs without role (including manual attribution)
    cmd_with_role: Event[Mapping[str, Any]] = Event(
        EVENT_KRAUT_CONTROL_COMMAND,
        {"name": "Tent 1", "role": "exhaust_fan", "reason_key": "passive_exhaust_cooling"},
    )
    row_with_role = cmd_describer(LazyEventPartialState(async_event_to_row(cmd_with_role), {}))
    assert row_with_role[LOGBOOK_ENTRY_NAME] == "KrautControl · Tent 1"
    assert row_with_role[LOGBOOK_ENTRY_ICON] == "mdi:fan"
    assert row_with_role[LOGBOOK_ENTRY_MESSAGE] == (
        "Exhaust fan adjusted (exhausting heat with cooler intake air)"
    )

    cmd_without_role: Event[Mapping[str, Any]] = Event(
        EVENT_KRAUT_CONTROL_COMMAND,
        {"name": "Tent 1", "manual": True},
    )
    row_without_role = cmd_describer(
        LazyEventPartialState(async_event_to_row(cmd_without_role), {})
    )
    assert row_without_role[LOGBOOK_ENTRY_NAME] == "KrautControl · Tent 1 (Manual)"
    assert row_without_role[LOGBOOK_ENTRY_ICON] == "mdi:greenhouse"
    assert row_without_role[LOGBOOK_ENTRY_MESSAGE] == "command sent"

    # Corrupt non-mapping payload falls back cleanly instead of raising AttributeError
    corrupt_lazy = LazyEventPartialState(async_event_to_row(cmd_without_role), {})
    setattr(corrupt_lazy, "data", ["not-a-mapping"])
    corrupt_row = cmd_describer(corrupt_lazy)
    assert corrupt_row[LOGBOOK_ENTRY_NAME] == "KrautControl"
    assert corrupt_row[LOGBOOK_ENTRY_MESSAGE] == "command sent"
