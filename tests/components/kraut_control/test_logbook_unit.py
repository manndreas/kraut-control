"""Dedicated unit tests for the KrautControl native Home Assistant Logbook platform."""

from __future__ import annotations

from collections.abc import Callable
from types import MappingProxyType, SimpleNamespace
from typing import cast

import pytest
from homeassistant.components.logbook import (
    LOGBOOK_ENTRY_CONTEXT_ID,
    LOGBOOK_ENTRY_ENTITY_ID,
    LOGBOOK_ENTRY_ICON,
    LOGBOOK_ENTRY_MESSAGE,
    LOGBOOK_ENTRY_NAME,
    LazyEventPartialState,
)
from homeassistant.core import HomeAssistant

from custom_components.kraut_control import logbook
from custom_components.kraut_control.activity_log import KIND_ICONS, ROLE_ICONS
from custom_components.kraut_control.const import (
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    EVENT_KRAUT_CONTROL_COMMAND,
)
from custom_components.kraut_control.engine.models import ActuatorRole
from custom_components.kraut_control.logbook import (
    _format_shift_rate_detail,
    _opt_scalar_text,
    async_describe_events,
    format_activity_message,
    format_command_message,
)


def _fake_lazy_event(
    data: object,
    *,
    context_id: str | None = "01KRAUTCTX0000000000000001",
) -> LazyEventPartialState:
    return cast(LazyEventPartialState, SimpleNamespace(data=data, context_id=context_id))


def _fake_hass(language: object = "en") -> HomeAssistant:
    return cast(HomeAssistant, SimpleNamespace(config=SimpleNamespace(language=language)))


def _register_describers(
    hass: HomeAssistant,
) -> dict[str, Callable[[LazyEventPartialState], dict[str, object]]]:
    registered: dict[str, Callable[[LazyEventPartialState], dict[str, object]]] = {}

    def _register(
        domain: str,
        event_type: str,
        cb: Callable[[LazyEventPartialState], dict[str, object]],
    ) -> None:
        assert domain == DOMAIN
        registered[event_type] = cb

    async_describe_events(hass, _register)
    return registered


def test_module_exports_and_immutable_mapping_support() -> None:
    """Verify explicit public API exports and MappingProxyType payload compatibility."""
    assert logbook.__all__ == [
        "async_describe_events",
        "format_activity_message",
        "format_command_message",
    ]
    activity_payload = MappingProxyType(
        {
            "kind": "actuator",
            "role": ActuatorRole.EXHAUST_FAN.value,
            "from_state": 30,
            "to_state": 60,
            "reason_key": "passive_exhaust_cooling",
            "priority": "P3",
        }
    )
    command_payload = MappingProxyType(
        {
            "role": ActuatorRole.EXHAUST_FAN.value,
            "detail": "Main",
            "reason_key": "passive_exhaust_cooling",
        }
    )
    assert (
        format_activity_message(activity_payload, language="en")
        == "Exhaust fan 30% → 60% (exhausting heat with cooler intake air · P3)"
    )
    assert (
        format_command_message(command_payload, language="en")
        == "Exhaust fan Main adjusted (exhausting heat with cooler intake air)"
    )


@pytest.mark.parametrize(
    ("raw_value", "expected"),
    [
        ("  Bed 1  ", "Bed 1"),
        ("", None),
        ("   ", None),
        (None, None),
        (0, "0"),
        (30, "30"),
        (30.0, "30"),
        (-0.0, "0"),
        (12.5, "12.5"),
        (True, None),
        (False, None),
        (float("nan"), None),
        (float("inf"), None),
        (float("-inf"), None),
        (10**400, None),
        (["bed"], None),
        ({"k": "v"}, None),
    ],
)
def test_opt_scalar_text_coercion_and_rejection(raw_value: object, expected: str | None) -> None:
    """Scalar text coercion trims strings, normalizes finite numbers, and rejects corrupt types."""
    assert _opt_scalar_text(raw_value) == expected


@pytest.mark.parametrize(
    ("language", "expected_snippet"),
    [
        (None, "Autopilot resumed"),
        ("", "Autopilot resumed"),
        ("   ", "Autopilot resumed"),
        ("en", "Autopilot resumed"),
        ("de", "Autopilot fortgesetzt"),
        ("de-AT", "Autopilot fortgesetzt"),
        ("de_CH", "Autopilot fortgesetzt"),
        ("fr-FR", "Autopilot resumed"),
        (cast(str | None, ["de"]), "Autopilot resumed"),
        (cast(str | None, {"lang": "de"}), "Autopilot resumed"),
        (cast(str | None, 123), "Autopilot resumed"),
    ],
)
def test_language_normalization_and_corrupt_language_fallback(
    language: str | None, expected_snippet: str
) -> None:
    """Non-string, unhashable, and unsupported language tags fall back cleanly to English."""
    msg = format_activity_message({"kind": "resume_autopilot"}, language=language)
    assert expected_snippet in msg


def test_actuator_formatting_roles_states_and_edge_cases() -> None:
    """Verify shading cover, irrigation valve, numeric levels, binary states, and parentheticals."""
    # Missing/blank/corrupt kind defaults to actuator; missing/corrupt role uses localized fallback
    assert format_activity_message({}, language="en") == "Actuator turned off"
    assert format_activity_message({"kind": None, "role": None}, language="de") == (
        "Aktor ausgeschaltet"
    )
    assert format_activity_message(
        {"kind": 123, "role": True, "to_state": "on"}, language="en"
    ) == ("Actuator turned on")
    assert (
        format_activity_message(
            {"kind": " actuator ", "role": " custom_relay ", "to_state": "on"}, language="en"
        )
        == "custom_relay turned on"
    )

    # Shading cover closed / opened (with whitespace trim and manual hold annotation)
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.SHADING_COVER.value,
                "to_state": " closed ",
                "from_manual_hold": True,
                "reason_key": "solar_heat_gain_shading:west",
                "priority": " P3 ",
            },
            language="en",
        )
        == "Shading cover closed (after manual hold · solar heat-gain protection · P3)"
    )
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.SHADING_COVER.value,
                "to_state": "opened",
            },
            language="de",
        )
        == "Sonnenschutz-Rollo geöffnet"
    )

    # Irrigation valve started / stopped with zone detail and corrupt detail rejection
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.IRRIGATION_VALVE.value,
                "detail": "  Zone 1  ",
                "to_state": "on",
            },
            language="en",
        )
        == "Irrigation Zone 1: started"
    )
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.IRRIGATION_VALVE.value,
                "detail": ["bad"],
                "to_state": "off",
            },
            language="de",
        )
        == "Bewässerung: beendet"
    )

    # Numeric transitions: -0.0 / -0.4 normalization, known from_state + manual hold, unknown + hold
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.EXHAUST_FAN.value,
                "from_state": -0.0,
                "to_state": -0.4,
            },
            language="de",
        )
        == "Abluft 0\u00a0% → 0\u00a0%"
    )
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.EXHAUST_FAN.value,
                "from_state": 80,
                "to_state": 40,
                "from_manual_hold": True,
                "priority": "P3",
            },
            language="en",
        )
        == "Exhaust fan 80% → 40% (after manual hold · P3)"
    )
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.ROOM_VENTILATION.value,
                "to_state": 25,
                "from_manual_hold": True,
                "reason_key": "arbiter_room_ventilation_boost",
            },
            language="en",
        )
        == "Room ventilation (manually held) → 25% (Lung Room ventilation boost)"
    )

    # Non-boolean from_manual_hold ("false"), corrupt states (bool, NaN, inf, huge int), blank reason/priority
    for corrupt_state in (True, False, float("nan"), float("inf"), float("-inf"), 10**400, ["x"]):
        msg = format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.EXHAUST_FAN.value,
                "from_state": corrupt_state,
                "to_state": corrupt_state,
                "from_manual_hold": "false",
                "reason_key": ":only_detail",
                "priority": True,
            },
            language="en",
        )
        assert msg == "Exhaust fan turned off"

    # Binary actuator with from_manual_hold=True and integer detail
    assert (
        format_activity_message(
            {
                "kind": "actuator",
                "role": ActuatorRole.HUMIDIFIER.value,
                "detail": 2,
                "to_state": "on",
                "from_manual_hold": True,
                "reason_key": None,
                "priority": "   ",
            },
            language="en",
        )
        == "Humidifier 2 turned on (after manual hold)"
    )


def test_manual_hold_and_actuator_exclusion_target_coercion() -> None:
    """Guard non-string role, missing target, and corrupt detail in hold & exclusion events."""
    assert (
        format_activity_message(
            {"kind": "manual_hold", "role": " exhaust_fan ", "detail": 30},
            language="en",
        )
        == "Manual override detected on Exhaust fan (30 min hold)"
    )
    # Non-string role falls back to target_entity_id
    assert (
        format_activity_message(
            {
                "kind": "manual_hold",
                "role": 123,
                "target_entity_id": " fan.custom ",
                "detail": "15",
            },
            language="en",
        )
        == "Manual override detected on fan.custom (15 min hold)"
    )
    # Corrupt role + missing target + corrupt detail fall back to localized generic actuator & dash
    assert (
        format_activity_message(
            {
                "kind": "manual_hold",
                "role": ["exhaust_fan"],
                "target_entity_id": True,
                "detail": float("nan"),
            },
            language="de",
        )
        == "Manueller Eingriff an Aktor erkannt (—\u00a0Min. Haltezeit)"
    )

    # Exclusion resumed, timed, and indefinite (including whitespace & corrupt details)
    assert (
        format_activity_message(
            {
                "kind": "actuator_exclusion",
                "reason_key": "actuator_resumed",
                "role": True,
                "target_entity_id": "switch.fan",
            },
            language="en",
        )
        == "switch.fan resumed under Autopilot control"
    )
    assert (
        format_activity_message(
            {
                "kind": "actuator_exclusion",
                "reason_key": "actuator_excluded",
                "role": ActuatorRole.CIRCULATION_FAN.value,
                "detail": 45,
            },
            language="en",
        )
        == "Circulation fan paused from automation (45 min; P0 safety stays active)"
    )
    indef_details: tuple[object, ...] = (
        "indefinite",
        " indefinite ",
        None,
        "",
        "   ",
        True,
        float("inf"),
        [],
    )
    for indef_detail in indef_details:
        msg = format_activity_message(
            {
                "kind": "actuator_exclusion",
                "reason_key": "actuator_excluded",
                "role": None,
                "target_entity_id": None,
                "detail": indef_detail,
            },
            language="de",
        )
        assert (
            msg == "Aktor bis auf Widerruf von der Automatik ausgenommen (P0-Schutz bleibt aktiv)"
        )


def test_safety_message_formatting_and_corrupt_fields() -> None:
    """Safety events strip :detail qualifiers, omit blank/corrupt priorities, and avoid dangling colons."""
    assert (
        format_activity_message(
            {
                "kind": "safety",
                "reason_key": "water_leak_detected:zone_a",
                "priority": "P0",
            },
            language="en",
        )
        == "Safety alert: water leak detected (P0)"
    )
    assert (
        format_activity_message(
            {"kind": "safety", "reason_key": "custom_trip", "priority": ["P0"]},
            language="en",
        )
        == "Safety alert: custom trip"
    )
    assert (
        format_activity_message(
            {"kind": "safety", "reason_key": None, "priority": "P0"},
            language="en",
        )
        == "Safety alert (P0)"
    )
    assert (
        format_activity_message(
            {"kind": "safety", "reason_key": ":only_suffix", "priority": "   "},
            language="de",
        )
        == "Sicherheitsalarm"
    )


def test_action_hint_formatting_and_tank_specialization() -> None:
    """Action hint formatting trims detail_target and specializes humidifier/dehumidifier tanks."""
    assert (
        format_activity_message(
            {
                "kind": "action_hint",
                "reason_key": "refill_or_empty_appliance",
                "detail": "  humidifier  ",
            },
            language="en",
        )
        == "Action hint: Refill humidifier tank"
    )
    assert (
        format_activity_message(
            {
                "kind": "action_hint",
                "reason_key": "refill_or_empty_appliance",
                "detail": "  dehumidifier  ",
            },
            language="de",
        )
        == "Handlungshinweis: Entfeuchter-Tank leeren"
    )
    for generic_detail in (None, "", "   ", "both", 123, True, ["humidifier"]):
        assert (
            format_activity_message(
                {
                    "kind": "action_hint",
                    "reason_key": "refill_or_empty_appliance",
                    "detail": generic_detail,
                },
                language="en",
            )
            == "Action hint: Check humidifier / dehumidifier tank"
        )
    assert (
        format_activity_message(
            {"kind": "action_hint", "reason_key": "open_window_cool"},
            language="en",
        )
        == "Action hint: Open window to cool"
    )
    assert (
        format_activity_message(
            {"kind": "action_hint", "reason_key": "unknown_hint_code"},
            language="en",
        )
        == "Action hint: unknown hint code"
    )
    assert (
        format_activity_message(
            {"kind": "action_hint", "reason_key": None},
            language="en",
        )
        == "Action hint: —"
    )


def test_carbon_filter_replaced_numeric_and_corrupt_details() -> None:
    """Carbon filter formatting guards against NaN/Inf/bool/huge ints while preserving decimals."""
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": " 6800 "},
            language="en",
        )
        == "Carbon filter replaced (reset from 6800 h)"
    )
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": "4.5"},
            language="de",
        )
        == "Aktivkohlefilter gewechselt (von 4,5\u00a0Std. zurückgesetzt)"
    )
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": "1e-1"},
            language="de",
        )
        == "Aktivkohlefilter gewechselt (von 0,1\u00a0Std. zurückgesetzt)"
    )
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": "-0.0"},
            language="en",
        )
        == "Carbon filter replaced (reset from 0.0 h)"
    )
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": 6800},
            language="en",
        )
        == "Carbon filter replaced (reset from 6800 h)"
    )
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": 4.5},
            language="de",
        )
        == "Aktivkohlefilter gewechselt (von 4,5\u00a0Std. zurückgesetzt)"
    )
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": -0.0},
            language="en",
        )
        == "Carbon filter replaced (reset from 0 h)"
    )
    # Descriptive non-numeric string passes through unchanged
    assert (
        format_activity_message(
            {"kind": "carbon_filter_replaced", "detail": "~6800"},
            language="en",
        )
        == "Carbon filter replaced (reset from ~6800 h)"
    )
    # Corrupt/non-finite/bool/huge-int/missing inputs safely normalize to 0
    for corrupt_detail in (
        None,
        "",
        "   ",
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        10**400,
        "nan",
        "NaN",
        "inf",
        "-inf",
        "Infinity",
        "1e500",
        "-1e500",
        ["6800"],
        {"hours": 10},
    ):
        assert (
            format_activity_message(
                {"kind": "carbon_filter_replaced", "detail": corrupt_detail},
                language="en",
            )
            == "Carbon filter replaced (reset from 0 h)"
        )


def test_lifecycle_journal_shift_and_unknown_kinds() -> None:
    """Verify phase/run/maintenance/journal/lights-on-shift/harvest/unknown kind edge cases."""
    # Phase change, run started, run finished with missing/corrupt states -> em-dash
    assert (
        format_activity_message(
            {"kind": "phase_change", "from_state": None, "to_state": "late_veg"},
            language="en",
        )
        == "Growth phase changed: — → Late veg"
    )
    assert (
        format_activity_message(
            {"kind": "phase_change", "from_state": "custom_stage", "to_state": 42},
            language="en",
        )
        == "Growth phase changed: custom stage → —"
    )
    assert (
        format_activity_message({"kind": "run_started", "to_state": None}, language="en")
        == "New grow run started (—)"
    )
    assert (
        format_activity_message({"kind": "run_finished", "to_state": True}, language="de")
        == "Durchgang abgeschlossen → —"
    )

    # Maintenance with numeric and corrupt detail
    assert (
        format_activity_message({"kind": "maintenance", "detail": 20}, language="en")
        == "Maintenance pause started (20 min)"
    )
    assert (
        format_activity_message({"kind": "maintenance", "detail": float("nan")}, language="de")
        == "Wartungspause gestartet (—\u00a0Min.)"
    )

    # Journal entry with missing reason_key and corrupt detail
    assert (
        format_activity_message(
            {"kind": "journal_entry", "reason_key": None, "detail": True},
            language="en",
        )
        == "Journal (Note)"
    )
    assert (
        format_activity_message(
            {"kind": "journal_entry", "reason_key": "custom_cat", "detail": "  Trimmed  "},
            language="de",
        )
        == "Tagebuch (custom cat): Trimmed"
    )

    # Lights-on shift started / completed / cancelled with canonical and corrupt values
    assert (
        format_activity_message(
            {
                "kind": "lights_on_shift_started",
                "from_state": "06:00",
                "to_state": "08:00",
                "detail": "30 min/d",
            },
            language="de",
        )
        == "Schrittweise Verschiebung der Einschaltzeit gestartet: 06:00 → 08:00 (30\u00a0Min./T.)"
    )
    assert (
        format_activity_message(
            {
                "kind": "lights_on_shift_started",
                "from_state": None,
                "to_state": True,
                "detail": float("nan"),
            },
            language="en",
        )
        == "Gradual lights-on shift started: — → — (—)"
    )
    assert (
        format_activity_message(
            {"kind": "lights_on_shift_completed", "to_state": None},
            language="en",
        )
        == "Gradual lights-on shift completed (—)"
    )
    assert (
        format_activity_message(
            {"kind": "lights_on_shift_cancelled", "from_state": "08:00", "to_state": "06:30"},
            language="en",
        )
        == "Gradual lights-on shift canceled (kept 06:30 instead of 08:00)"
    )
    assert (
        format_activity_message(
            {"kind": "lights_on_shift_cancelled", "from_state": None, "to_state": []},
            language="de",
        )
        == "Schrittweise Verschiebung der Einschaltzeit abgebrochen (bei — belassen statt —)"
    )

    # Harvest slot open & unknown kinds (including colon-prefixed keys)
    assert (
        format_activity_message(
            {"kind": "harvest_slot_open", "reason_key": "harvest_slot_open"},
            language="en",
        )
        == "Advisory end-of-dark harvest slot opened"
    )
    assert (
        format_activity_message({"kind": "other_event", "reason_key": ":suffix"}, language="en")
        == "other event"
    )
    assert (
        format_activity_message(
            {"kind": ":colon_kind", "reason_key": ":colon_reason"}, language="en"
        )
        == ":colon_kind"
    )


def test_format_shift_rate_detail_unicode_and_overflow_safety() -> None:
    """Shift-rate localization rejects Unicode superscript digits and huge integers safely."""
    assert _format_shift_rate_detail("0 min/d", "en") == "0 min/d"
    assert _format_shift_rate_detail("1200 min/d", "de") == "1.200\u00a0Min./T."
    assert _format_shift_rate_detail("² min/d", "en") == "² min/d"
    assert _format_shift_rate_detail("٣٠ min/d", "de") == "٣٠ min/d"
    assert _format_shift_rate_detail("-30 min/d", "en") == "-30 min/d"
    assert _format_shift_rate_detail(" min/d", "en") == " min/d"

    overflow_float_rate = f"{'9' * 400} min/d"
    assert _format_shift_rate_detail(overflow_float_rate, "en") == overflow_float_rate

    overflow_int_digits_rate = f"{'9' * 5000} min/d"
    assert _format_shift_rate_detail(overflow_int_digits_rate, "de") == overflow_int_digits_rate


def test_format_command_message_edge_cases() -> None:
    """Command message formatting guards non-string roles, blank details, and colon reasons."""
    assert (
        format_command_message(
            {"role": " exhaust_fan ", "detail": "  Main  ", "reason_key": "odor_baseline:v1"},
            language="en",
        )
        == "Exhaust fan Main adjusted (minimum odor-control exhaust)"
    )
    assert (
        format_command_message(
            {"role": "exhaust_fan", "detail": "   ", "reason_key": ":only_detail"},
            language="en",
        )
        == "Exhaust fan adjusted"
    )
    assert (
        format_command_message(
            {"role": True, "detail": ["x"], "reason_key": "ac_infinity_mode_takeover"},
            language="de",
        )
        == "UIS-Modus auf manuelle Steuerung umgestellt"
    )
    assert (
        format_command_message(
            {"role": 123, "detail": float("nan"), "reason_key": None},
            language="en",
        )
        == "command sent"
    )


@pytest.mark.parametrize(
    "exc_factory",
    [
        lambda: KeyError("missing"),
        lambda: ValueError("malformed"),
        lambda: IndexError("positional"),
    ],
)
def test_safe_template_fallback_on_i18n_errors(
    monkeypatch: pytest.MonkeyPatch,
    exc_factory: Callable[[], Exception],
) -> None:
    """Parameterized template errors (KeyError/ValueError/IndexError) never crash Logbook."""

    def _boom(_lang: str | None, _key: str, /, **_params: object) -> str:
        raise exc_factory()

    monkeypatch.setattr(logbook, "t", _boom)

    payloads: tuple[dict[str, object], ...] = (
        {"kind": "actuator", "role": None, "to_state": "on", "from_manual_hold": True},
        {"kind": "actuator", "role": ActuatorRole.SHADING_COVER.value, "to_state": "closed"},
        {"kind": "actuator", "role": ActuatorRole.IRRIGATION_VALVE.value, "to_state": "on"},
        {
            "kind": "actuator",
            "role": ActuatorRole.EXHAUST_FAN.value,
            "to_state": 50,
            "from_manual_hold": True,
        },
        {"kind": "manual_hold", "role": "exhaust_fan", "detail": "15"},
        {"kind": "actuator_exclusion", "reason_key": "actuator_resumed", "role": "exhaust_fan"},
        {
            "kind": "actuator_exclusion",
            "reason_key": "actuator_excluded",
            "role": "exhaust_fan",
            "detail": "30",
        },
        {"kind": "actuator_exclusion", "reason_key": "actuator_excluded", "role": "exhaust_fan"},
        {"kind": "safety", "reason_key": "water_leak_detected", "priority": "P0"},
        {"kind": "safety", "reason_key": ""},
        {"kind": "action_hint", "reason_key": "open_window_cool"},
        {"kind": "phase_change", "from_state": "early_veg", "to_state": "late_veg"},
        {"kind": "maintenance", "detail": "20"},
        {"kind": "resume_autopilot"},
        {"kind": "run_started", "to_state": "seedling"},
        {"kind": "run_finished", "to_state": "drying"},
        {"kind": "carbon_filter_replaced", "detail": "100"},
        {"kind": "journal_entry", "reason_key": "note", "detail": "Looks healthy"},
        {"kind": "journal_entry", "reason_key": "note"},
        {
            "kind": "lights_on_shift_started",
            "from_state": "06:00",
            "to_state": "08:00",
            "detail": "30 min/d",
        },
        {"kind": "lights_on_shift_completed", "to_state": "08:00"},
        {"kind": "lights_on_shift_cancelled", "from_state": "08:00", "to_state": "06:30"},
    )
    for payload in payloads:
        result = format_activity_message(payload, language="en")
        assert isinstance(result, str) and result

    for cmd_payload in (
        {"role": "exhaust_fan", "reason_key": "odor_baseline"},
        {"role": "exhaust_fan"},
        {},
    ):
        cmd_result = format_command_message(cmd_payload, language="en")
        assert isinstance(cmd_result, str) and cmd_result


def test_async_describe_events_icons_attribution_and_corrupt_rows() -> None:
    """Verify activity & command event describers handle icons, entity_id, manual flag, and corrupt rows."""
    hass_de = _fake_hass("de-DE")
    describers = _register_describers(hass_de)
    assert set(describers) == {EVENT_KRAUT_CONTROL_ACTIVITY, EVENT_KRAUT_CONTROL_COMMAND}
    describe_activity = describers[EVENT_KRAUT_CONTROL_ACTIVITY]
    describe_command = describers[EVENT_KRAUT_CONTROL_COMMAND]

    # Activity: actuator known role + entity_id + manual=True
    row_act = describe_activity(
        _fake_lazy_event(
            {
                "name": "Zelt 1",
                "kind": "actuator",
                "role": ActuatorRole.GROW_LIGHT.value,
                "to_state": 80,
                "entity_id": " sensor.zelt_1_status ",
                "manual": True,
            },
            context_id="01CTXACT",
        )
    )
    assert row_act[LOGBOOK_ENTRY_NAME] == "KrautControl · Zelt 1 (Manuell)"
    assert row_act[LOGBOOK_ENTRY_ICON] == ROLE_ICONS[ActuatorRole.GROW_LIGHT.value]
    assert row_act[LOGBOOK_ENTRY_ENTITY_ID] == "sensor.zelt_1_status"
    assert row_act[LOGBOOK_ENTRY_CONTEXT_ID] == "01CTXACT"
    assert "80\u00a0%" in str(row_act[LOGBOOK_ENTRY_MESSAGE])

    # Activity: actuator with unknown/missing role falls back to greenhouse icon; corrupt entity_id omitted
    row_unknown_role = describe_activity(
        _fake_lazy_event(
            {
                "name": 123,
                "kind": "actuator",
                "role": "mystery_role",
                "entity_id": ["sensor.bad"],
                "manual": "false",
            },
            context_id=None,
        )
    )
    assert row_unknown_role[LOGBOOK_ENTRY_NAME] == "KrautControl"
    assert row_unknown_role[LOGBOOK_ENTRY_ICON] == "mdi:greenhouse"
    assert LOGBOOK_ENTRY_ENTITY_ID not in row_unknown_role
    assert row_unknown_role[LOGBOOK_ENTRY_CONTEXT_ID] is None

    # Activity: non-actuator kind uses KIND_ICONS even when role is present
    row_safety = describe_activity(
        _fake_lazy_event(
            {
                "name": "KrautControl · Zelt 1",
                "kind": "safety",
                "role": ActuatorRole.EXHAUST_FAN.value,
                "reason_key": "water_leak_detected",
                "entity_id": "   ",
            }
        )
    )
    assert row_safety[LOGBOOK_ENTRY_ICON] == KIND_ICONS["safety"]
    assert LOGBOOK_ENTRY_ENTITY_ID not in row_safety

    # Activity: unknown kind uses fallback icon
    row_other = describe_activity(_fake_lazy_event({"kind": "future_kind", "reason_key": "hi"}))
    assert row_other[LOGBOOK_ENTRY_ICON] == "mdi:greenhouse"
    assert row_other[LOGBOOK_ENTRY_MESSAGE] == "hi"

    # Activity: corrupt non-mapping event.data never raises
    for corrupt_data in (None, ["not", "a", "mapping"], "raw-string", 42):
        corrupt_row = describe_activity(_fake_lazy_event(corrupt_data))
        assert corrupt_row[LOGBOOK_ENTRY_NAME] == "KrautControl"
        assert corrupt_row[LOGBOOK_ENTRY_ICON] == "mdi:greenhouse"
        assert corrupt_row[LOGBOOK_ENTRY_MESSAGE] == "Aktor ausgeschaltet"
        assert LOGBOOK_ENTRY_ENTITY_ID not in corrupt_row

    # Command: known role, unknown role, missing/corrupt role, corrupt data, never includes entity_id
    cmd_known = describe_command(
        _fake_lazy_event(
            {
                "name": "Zelt 1",
                "role": ActuatorRole.EXHAUST_FAN.value,
                "reason_key": "odor_baseline",
                "entity_id": "sensor.should_not_appear",
                "manual": True,
            },
            context_id="01CTXCMD",
        )
    )
    assert cmd_known[LOGBOOK_ENTRY_NAME] == "KrautControl · Zelt 1 (Manuell)"
    assert cmd_known[LOGBOOK_ENTRY_ICON] == ROLE_ICONS[ActuatorRole.EXHAUST_FAN.value]
    assert cmd_known[LOGBOOK_ENTRY_CONTEXT_ID] == "01CTXCMD"
    assert LOGBOOK_ENTRY_ENTITY_ID not in cmd_known

    cmd_unknown_role = describe_command(
        _fake_lazy_event({"role": "unknown_role", "manual": "true"})
    )
    assert cmd_unknown_role[LOGBOOK_ENTRY_NAME] == "KrautControl"
    assert cmd_unknown_role[LOGBOOK_ENTRY_ICON] == "mdi:greenhouse"

    cmd_corrupt = describe_command(_fake_lazy_event(["bad"]))
    assert cmd_corrupt[LOGBOOK_ENTRY_NAME] == "KrautControl"
    assert cmd_corrupt[LOGBOOK_ENTRY_ICON] == "mdi:greenhouse"
    assert cmd_corrupt[LOGBOOK_ENTRY_MESSAGE] == "Steuerbefehl gesendet"

    # Non-string hass.config.language falls back safely to English
    en_describers = _register_describers(_fake_hass(language=["de"]))
    row_en = en_describers[EVENT_KRAUT_CONTROL_COMMAND](_fake_lazy_event({}))
    assert row_en[LOGBOOK_ENTRY_MESSAGE] == "command sent"
