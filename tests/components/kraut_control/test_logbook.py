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
    _ROLES,
    _TEMPLATES,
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

    # Continuous command with None level transitions cleanly & clear() resets history
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=None)) is True
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=None)) is False
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=30.0)) is True
    deb.clear()
    assert deb.should_log_command(_cmd(actuator_id="fan.c", level_pct=30.0)) is True


def test_command_state_transition_and_10_locale_formatting() -> None:
    """Verify state transition formatting and 10-language parity across all event kinds."""
    assert set(_ROLES) == set(_TEMPLATES)
    assert len(_ROLES) == 10
    en_role_keys = set(_ROLES["en"])
    en_tpl_keys = set(_TEMPLATES["en"])
    for lang in _ROLES:
        assert set(_ROLES[lang]) == en_role_keys
        assert set(_TEMPLATES[lang]) == en_tpl_keys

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

        # Dashboard cockpit contains native Lovelace type: logbook card (24 h)
        dash = build_dashboard_config(hass)
        tent_view = dash["views"][0]
        logbook_cards = [
            card
            for sec in tent_view["sections"]
            for card in sec["cards"]
            if card.get("type") == "logbook"
        ]
        assert len(logbook_cards) == 1
        assert logbook_cards[0]["hours_to_show"] == 24
        assert "sensor.logbook_tent_controller_status" in logbook_cards[0]["entities"]
        assert "sensor.south_bedroom_room_status" in logbook_cards[0]["entities"]
    finally:
        unsub()
