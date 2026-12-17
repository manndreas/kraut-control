"""Tests for KrautControl native Home Assistant Logbook platform & activity events."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

from homeassistant.components.logbook import (
    LOGBOOK_ENTRY_ENTITY_ID,
    LOGBOOK_ENTRY_ICON,
    LOGBOOK_ENTRY_MESSAGE,
    LOGBOOK_ENTRY_NAME,
    LazyEventPartialState,
)
from homeassistant.const import CONF_NAME
from homeassistant.core import Event, HomeAssistant, ServiceCall, callback
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_EXHAUST_FAN,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHADING_COVERS,
    CONF_TEMP_SENSORS,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    GrowthPhase,
    PriorityTier,
)
from custom_components.kraut_control.frontend import build_dashboard_config
from custom_components.kraut_control.logbook import (
    ActivityDebouncer,
    async_describe_events,
    command_state_transition,
    format_activity_message,
)


def _cmd(
    actuator_id: str = "fan.exhaust",
    role: ActuatorRole = ActuatorRole.EXHAUST_FAN,
    turn_on: bool = True,
    level_pct: float | None = 40.0,
    priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    reason_key: str = "passive_exhaust_modulation",
) -> ActuatorCommand:
    return ActuatorCommand(
        actuator_id=actuator_id,
        role=role,
        turn_on=turn_on,
        level_pct=level_pct,
        priority=priority,
        reason_key=reason_key,
    )


def test_activity_debouncer_continuous_ramps_and_binary() -> None:
    """Verify anti-spam debouncing on continuous actuators, ramps, P0/P1, and binary relays."""
    deb = ActivityDebouncer(min_delta_pct=10.0)

    # First continuous command logs; 4% nudge is suppressed; 10% jump logs
    assert deb.should_log_command(_cmd(level_pct=40.0)) is True
    assert deb.should_log_command(_cmd(level_pct=44.0)) is False
    assert deb.should_log_command(_cmd(level_pct=50.0)) is True

    # Reason-key change logs immediately even with identical level
    assert deb.should_log_command(_cmd(level_pct=50.0, reason_key="pre_dark_purge")) is True

    # P1 safety command always logs immediately
    assert (
        deb.should_log_command(
            _cmd(
                level_pct=52.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="mold_guard_purge",
            )
        )
        is True
    )

    # On -> Off edge logs immediately
    assert deb.should_log_command(_cmd(turn_on=False, level_pct=0.0)) is True

    # Sunrise ramp logs start once, suppresses intermediate 2% steps, logs completion
    assert (
        deb.should_log_command(
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=12.0,
                reason_key="sunrise_ramp",
            )
        )
        is True
    )
    assert (
        deb.should_log_command(
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=35.0,
                reason_key="sunrise_ramp",
            )
        )
        is False
    )
    assert (
        deb.should_log_command(
            _cmd(
                actuator_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                level_pct=100.0,
                reason_key="photoperiod_day",
            )
        )
        is True
    )

    # Binary actuators always log immediately on dispatch
    assert (
        deb.should_log_command(
            _cmd(
                actuator_id="cover.shutter",
                role=ActuatorRole.SHADING_COVER,
                turn_on=True,
                level_pct=None,
                reason_key="solar_heat_gain_shading",
            )
        )
        is True
    )
    assert (
        deb.should_log_command(
            _cmd(
                actuator_id="cover.shutter",
                role=ActuatorRole.SHADING_COVER,
                turn_on=True,
                level_pct=None,
                reason_key="solar_heat_gain_shading",
            )
        )
        is True
    )

    # Continuous command with None level transitions cleanly & forget()/clear() reset history
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=None)) is True
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=None)) is False
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=30.0)) is True
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=30.0)) is False
    deb.forget("fan.c")
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=30.0)) is True
    deb.clear()
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=30.0)) is True


def test_command_state_transition_and_locale_formatting() -> None:
    """Verify state transition formatting and EN/DE (+ fallback) rendering across all event kinds."""
    # Shading cover transitions
    assert command_state_transition(
        _cmd(role=ActuatorRole.SHADING_COVER, turn_on=True, level_pct=None), None
    ) == (None, "closed")
    assert command_state_transition(
        _cmd(role=ActuatorRole.SHADING_COVER, turn_on=False, level_pct=None),
        ActuatorStateSnapshot("cover.s", ActuatorRole.SHADING_COVER, True),
    ) == ("closed", "opened")

    # Continuous transitions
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

    # Binary transition
    assert command_state_transition(
        _cmd(role=ActuatorRole.HUMIDIFIER, turn_on=True, level_pct=None),
        ActuatorStateSnapshot("hum.t", ActuatorRole.HUMIDIFIER, False),
    ) == ("off", "on")

    # Localized messages across event kinds & locales
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": "exhaust_fan",
                "from_state": 40,
                "to_state": 50,
                "reason_key": "passive_exhaust_modulation",
                "priority": "P3",
            },
            language="de-DE",
        )
        == "Abluft 40% → 50% (passive VPD-/Feuchteregelung · P3)"
    )
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": "exhaust_fan",
                "to_state": 60,
                "reason_key": "passive_exhaust_modulation",
            },
            language="en",
        )
        == "Exhaust fan → 60% (passive humidity/VPD modulation)"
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
    assert format_activity_message({"kind": "resume_autopilot"}, language=None)
    assert format_activity_message({"kind": "run_started", "to_state": "seedling"}, language="ar")
    assert format_activity_message(
        {"kind": "run_finished", "to_state": "drying"}, language="xx-UNKNOWN"
    )
    assert (
        format_activity_message(
            {"kind": "other_event", "reason_key": "custom_reason"}, language="en"
        )
        == "custom reason"
    )


async def test_logbook_platform_and_end_to_end_activity_events(
    hass: HomeAssistant,
) -> None:
    """Verify real coordinator + Lung-Room events describe cleanly and dashboard has logbook card."""

    async def _noop(_call: ServiceCall) -> None:
        return None

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("cover", ("open_cover", "close_cover")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)

    hass.states.async_set("sensor.lb_t", "27.0")
    hass.states.async_set("sensor.lb_h", "55.0")
    hass.states.async_set("sensor.lb_room_t", "24.5")
    hass.states.async_set("sensor.lb_room_h", "50.0")
    hass.states.async_set("light.lb_led", "off", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("fan.lb_exh", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("cover.lb_shade", "open")
    hass.states.async_set("binary_sensor.lb_leak", "off")

    captured: list[Event[dict[str, Any]]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        captured.append(event)

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    try:
        entry = MockConfigEntry(
            domain=DOMAIN,
            version=CONFIG_ENTRY_VERSION,
            minor_version=CONFIG_ENTRY_MINOR_VERSION,
            entry_id="01KRAUTLOGBOOKENTRY00000",
            unique_id="logbook_tent",
            title="Logbook Tent",
            data={
                CONF_NAME: "Logbook Tent",
                CONF_TEMP_SENSORS: ["sensor.lb_t"],
                CONF_HUMIDITY_SENSORS: ["sensor.lb_h"],
                CONF_GENETICS_TYPE: "photoperiod",
                CONF_INITIAL_PHASE: "early_flower",
                CONF_PHASE_DAY: 10,
                CONF_GROW_LIGHT: "light.lb_led",
                CONF_LIGHTS_ON_TIME: "06:00:00",
                CONF_EXHAUST_FAN: "fan.lb_exh",
                CONF_CARBON_FILTER_INSTALLED: True,
                CONF_CIRCULATION_FANS: [],
                CONF_OPERATING_MODE: "autopilot",
            },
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
        # Lifecycle events: phase change, maintenance pause, resume autopilot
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
        coord.override_tracker._holds_until_utc["fan.lb_exh"] = datetime(
            2099, 1, 1, 0, 0, tzinfo=UTC
        )
        await coord.async_refresh()
        await hass.async_block_till_done()
        assert any(e.data.get("kind") == "manual_hold" for e in captured)

        kinds = {e.data.get("kind") for e in captured}
        assert {"actuator", "phase_change", "maintenance", "resume_autopilot", "safety"} <= kinds

        # Register logbook describer and format every captured event
        registered: dict[str, Callable[[LazyEventPartialState], dict[str, Any]]] = {}

        def _register(
            domain: str,
            event_type: str,
            cb: Callable[[LazyEventPartialState], dict[str, Any]],
        ) -> None:
            assert domain == DOMAIN
            registered[event_type] = cb

        async_describe_events(hass, _register)
        assert EVENT_KRAUT_CONTROL_ACTIVITY in registered
        describer = registered[EVENT_KRAUT_CONTROL_ACTIVITY]

        for ev in captured:
            fake_lazy = SimpleNamespace(data=ev.data, context_id=ev.context.id)
            row = describer(fake_lazy)  # type: ignore[arg-type]
            assert row[LOGBOOK_ENTRY_NAME]
            assert row[LOGBOOK_ENTRY_MESSAGE]
            assert str(row[LOGBOOK_ENTRY_ICON]).startswith("mdi:")
            if "entity_id" in ev.data:
                assert row[LOGBOOK_ENTRY_ENTITY_ID] == ev.data["entity_id"]

        # Dashboard Journal & History subview contains native Lovelace type: logbook card (24 h)
        dash = build_dashboard_config(hass)
        journal_subview = next(
            v for v in dash["views"] if v.get("subview") and str(v["path"]).endswith("-journal")
        )
        logbook_cards = [
            card
            for sec in journal_subview["sections"]
            for card in sec["cards"]
            if card.get("type") == "logbook"
        ]
        assert len(logbook_cards) == 1
        assert logbook_cards[0]["hours_to_show"] == 24
        assert "sensor.logbook_tent_controller_status" in logbook_cards[0]["entities"]
        assert "sensor.south_bedroom_room_status" in logbook_cards[0]["entities"]
    finally:
        unsub()


async def test_logbook_irrigation_safety_and_lung_room_debouncer_resets(
    hass: HomeAssistant,
    freezer: Any,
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

    async def _noop(_call: ServiceCall) -> None:
        return None

    for dom, srvs in (
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("switch", ("turn_on", "turn_off")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)

    hass.states.async_set("sensor.lb2_t", "24.5")
    hass.states.async_set("sensor.lb2_h", "60.0")
    hass.states.async_set("sensor.lb2_room_t", "22.0")
    hass.states.async_set("sensor.lb2_room_h", "68.0")
    hass.states.async_set("fan.lb2_kwl", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("switch.lb2_pump", "off")

    captured: list[Event[dict[str, Any]]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        captured.append(event)

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    try:
        entry = MockConfigEntry(
            domain=DOMAIN,
            version=CONFIG_ENTRY_VERSION,
            minor_version=CONFIG_ENTRY_MINOR_VERSION,
            entry_id="01KRAUTLOGBOOKENTRY00002",
            unique_id="logbook_tent_2",
            title="Logbook Tent 2",
            data={
                CONF_NAME: "Logbook Tent 2",
                CONF_TEMP_SENSORS: ["sensor.lb2_t"],
                CONF_HUMIDITY_SENSORS: ["sensor.lb2_h"],
                CONF_GENETICS_TYPE: "photoperiod",
                CONF_INITIAL_PHASE: "early_flower",
                CONF_PHASE_DAY: 10,
                CONF_LIGHTS_ON_TIME: "06:00:00",
                CONF_CARBON_FILTER_INSTALLED: True,
                CONF_CIRCULATION_FANS: [],
                CONF_OPERATING_MODE: "autopilot",
            },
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
        room_key = coord._room_key
        assert room_key is not None
        room_rt = coord._domain_arbiter._rooms[room_key]
        room_rt.override_tracker._holds_until_utc["fan.lb2_kwl"] = datetime(
            2099, 1, 1, 0, 0, tzinfo=UTC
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
        assert room_hold_events[0].data.get("entity_id") == "sensor.kwl_room_room_status"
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

        # 6) Standby clears room debouncer cleanly
        await coord.async_set_operating_mode(OperatingMode.STANDBY)
        await hass.async_block_till_done()
    finally:
        unsub()


async def test_meltem_inactive_and_manual_hold_release_logbook_wording(
    hass: HomeAssistant,
) -> None:
    """Verify Meltem inactive avoids false 0% and expired holds annotate resumed commands."""
    from custom_components.kraut_control.adapters.composite import RoomVentilationAdapter
    from custom_components.kraut_control.adapters.override import ManualOverrideTracker
    from custom_components.kraut_control.const import (
        CONF_MAX_ROOM_RH_PCT,
        CONF_ROOM_VENTILATION_ENTITY,
    )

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

    # 2) Logbook formatting for resumed commands after expired manual hold (DE & EN)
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
    assert msg_de_unknown == "Raumlüftung (manuell gehalten) → 20% (Raumlüftungs-Schub · P3)"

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
        "Room ventilation (manually held) → 20% (Lung-Room ventilation boost · P3)"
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
        "Raumlüftung 100% → 20% (nach manueller Haltezeit · Raumlüftungs-Schub · P3)"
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
    async def _noop(_call: ServiceCall) -> None:
        return None

    hass.services.async_register("fan", "set_percentage", _noop)
    hass.services.async_register("fan", "turn_on", _noop)
    hass.services.async_register("fan", "turn_off", _noop)
    hass.services.async_register("select", "select_option", _noop)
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

    captured: list[Event] = []
    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, captured.append)
    try:
        entry = MockConfigEntry(
            domain=DOMAIN,
            version=CONFIG_ENTRY_VERSION,
            minor_version=CONFIG_ENTRY_MINOR_VERSION,
            title="Hold Release Tent",
            data={
                CONF_NAME: "Hold Release Tent",
                CONF_TEMP_SENSORS: ["sensor.mh_t"],
                CONF_HUMIDITY_SENSORS: ["sensor.mh_h"],
                CONF_GENETICS_TYPE: "photoperiod",
                CONF_INITIAL_PHASE: "early_veg",
                CONF_PHASE_DAY: 1,
                CONF_EXHAUST_FAN: "fan.mh_exh",
                CONF_CARBON_FILTER_INSTALLED: True,
                CONF_OPERATING_MODE: "autopilot",
            },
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
        room_key = coord._room_key
        assert room_key is not None
        room_rt = coord._domain_arbiter._rooms[room_key]

        # Latch active holds on both tent exhaust (manually set to 30%) and room ventilation
        hass.states.async_set("fan.mh_exh", "on", {"percentage": 30, "supported_features": 1})
        future_hold = datetime(2099, 1, 1, 0, 0, tzinfo=UTC)
        coord.override_tracker._holds_until_utc["fan.mh_exh"] = future_hold
        room_rt.override_tracker._holds_until_utc["select.mh_kwl"] = future_hold
        await coord.async_refresh()
        await hass.async_block_till_done()

        # Expire both holds naturally (without pressing Resume Autopilot) and trigger control
        past_hold = datetime(2020, 1, 1, 0, 0, tzinfo=UTC)
        coord.override_tracker._holds_until_utc["fan.mh_exh"] = past_hold
        room_rt.override_tracker._holds_until_utc["select.mh_kwl"] = past_hold
        coord.adapters["fan.mh_exh"]._last_write_monotonic = -1000.0
        room_rt.adapters["select.mh_kwl"]._last_write_monotonic = -1000.0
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
