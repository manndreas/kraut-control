"""Unit tests for shared numeric, attribute, error-formatting, and option-matching helpers."""

from __future__ import annotations

import math
from enum import Enum, IntEnum, StrEnum
from typing import Any

from homeassistant.components.climate import HVACMode
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import State
from homeassistant.exceptions import HomeAssistantError

from custom_components.kraut_control import entity_state
from custom_components.kraut_control.adapters._helpers import (
    attr_float,
    command_wants_off,
    format_adapter_error,
    match_option,
    normalize_option_token,
    supported_features,
)
from custom_components.kraut_control.engine.models import ActuatorCommand, ActuatorRole


class _SampleIntEnum(IntEnum):
    LOW = 1
    HIGH = 2


# Intentionally model legacy third-party (str, Enum) classes whose str() returns "Cls.MEMBER".
class _LegacyStrEnum(str, Enum):  # noqa: UP042
    OFF = "Off"
    HIGH = "High"


class _ModernStrEnum(StrEnum):
    ECO = "Eco"
    BOOST = "Boost"


def test_format_adapter_error_covers_timeouts_and_generic_exceptions() -> None:
    """Include finite non-negative timeout durations on message-less TimeoutError instances."""
    assert format_adapter_error(HomeAssistantError("relay offline")) == "relay offline"
    assert format_adapter_error(HomeAssistantError("relay offline"), timeout_s=5.0) == (
        "relay offline"
    )
    assert format_adapter_error(HomeAssistantError()) == "HomeAssistantError"
    assert format_adapter_error(TimeoutError("gateway timed out"), timeout_s=15.0) == (
        "gateway timed out"
    )

    assert format_adapter_error(TimeoutError(), timeout_s=15.0) == "TimeoutError (15s)"
    assert format_adapter_error(TimeoutError(), timeout_s=0.05) == "TimeoutError (0.05s)"
    assert format_adapter_error(TimeoutError(), timeout_s=0.0) == "TimeoutError (0s)"
    assert format_adapter_error(TimeoutError(), timeout_s=-0.0) == "TimeoutError (0s)"

    # Missing, negative, or non-finite timeouts fall back cleanly to the exception class name.
    assert format_adapter_error(TimeoutError()) == "TimeoutError"
    assert format_adapter_error(TimeoutError(), timeout_s=None) == "TimeoutError"
    assert format_adapter_error(TimeoutError(), timeout_s=-1.0) == "TimeoutError"
    assert format_adapter_error(TimeoutError(), timeout_s=float("nan")) == "TimeoutError"
    assert format_adapter_error(TimeoutError(), timeout_s=float("inf")) == "TimeoutError"


def test_normalize_option_token_trims_and_canonicalizes_unicode() -> None:
    """Strip surrounding whitespace and fold Unicode NFC/NFD equivalents consistently."""
    assert normalize_option_token("  Timer To On \t") == "timer to on"
    assert normalize_option_token("GROß") == normalize_option_token("gross")
    assert normalize_option_token("Cafe\u0301") == normalize_option_token("CAFÉ")
    assert normalize_option_token("   ") == ""


def test_command_wants_off_semantics_and_guards() -> None:
    """Treat turn_on=False or finite level_pct <= 0 as off; ignore non-finite or bool levels."""
    for level in (None, 80.0, 0.0, float("nan")):
        assert (
            command_wants_off(
                ActuatorCommand("fan.x", ActuatorRole.EXHAUST_FAN, False, level_pct=level)
            )
            is True
        )

    for off_level in (0, 0.0, -0.0, -0.01, -50.0):
        assert (
            command_wants_off(
                ActuatorCommand("fan.x", ActuatorRole.EXHAUST_FAN, True, level_pct=off_level)
            )
            is True
        )

    for on_level in (None, 0.001, 1.0, 50.0, 100.0, float("nan"), float("inf"), float("-inf")):
        assert (
            command_wants_off(
                ActuatorCommand("fan.x", ActuatorRole.EXHAUST_FAN, True, level_pct=on_level)
            )
            is False
        )

    # Guard untyped runtime level_pct values defensively (bool False must not read as 0.0).
    for runtime_bad in (False, True, -(10**400), "0"):
        untyped_level: Any = runtime_bad
        assert (
            command_wants_off(
                ActuatorCommand("fan.x", ActuatorRole.EXHAUST_FAN, True, level_pct=untyped_level)
            )
            is False
        )


def test_attr_float_overloads_missing_and_invalid_values() -> None:
    """Read finite numeric attributes, normalize -0.0, and fall back cleanly on absent/invalid."""
    optional_default: float | None = None
    optional_fallback: float | None = 7.5

    assert attr_float(None, "percentage") is None
    assert attr_float(None, "percentage", None) is None
    assert attr_float(None, "percentage", default=None) is None
    assert attr_float(None, "percentage", 12.5) == 12.5
    assert attr_float(None, "percentage", default=12.5) == 12.5
    assert attr_float(None, "percentage", optional_default) is None
    assert attr_float(None, "percentage", optional_fallback) == 7.5

    plain_state = State(
        "fan.box",
        "on",
        {
            "percentage": 45,
            "step": 2.5,
            "neg_zero": -0.0,
            "enum_val": _SampleIntEnum.LOW,
        },
    )
    assert attr_float(plain_state, "percentage") == 45.0
    assert type(attr_float(plain_state, "percentage")) is float
    assert attr_float(plain_state, "step", 1.0) == 2.5
    assert attr_float(plain_state, "missing") is None
    assert attr_float(plain_state, "missing", 9.0) == 9.0

    neg_zero = attr_float(plain_state, "neg_zero")
    assert neg_zero == 0.0 and math.copysign(1.0, neg_zero) == 1.0

    enum_attr = attr_float(plain_state, "enum_val")
    assert enum_attr == 1.0 and type(enum_attr) is float

    # Offline states retain numeric metadata bounds (e.g. min_temp / max) for dispatch clamping.
    offline_state = State("climate.box", STATE_UNAVAILABLE, {"min_temp": 15.0})
    unknown_state = State("number.box", STATE_UNKNOWN, {"max": 10})
    assert attr_float(offline_state, "min_temp") == 15.0
    assert attr_float(unknown_state, "max", 100.0) == 10.0

    invalid_attrs: tuple[object, ...] = (
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        10**400,
        -(10**400),
        "45",
        "",
        None,
        [],
        {},
    )
    for bad in invalid_attrs:
        bad_state = State("fan.bad", "on", {"percentage": bad})
        assert attr_float(bad_state, "percentage") is None
        assert attr_float(bad_state, "percentage", 33.0) == 33.0


def test_match_option_blank_unavailable_and_non_collection_fallbacks() -> None:
    """Reject blank/non-string desired values and fall back to trimmed desired when options absent."""
    live_state = State("select.mode", "Off", {"options": ["Off", "Low", "High"]})

    for blank in ("", "   ", "\t\n\u00a0"):
        assert match_option(None, "options", blank) is None
        assert match_option(live_state, "options", blank) is None

    for non_str in (None, 123, True):
        untyped_desired: Any = non_str
        assert match_option(None, "options", untyped_desired) is None
        assert match_option(live_state, "options", untyped_desired) is None

    # Missing state returns trimmed plain string.
    assert match_option(None, "options", "Low") == "Low"
    assert match_option(None, "options", "  Low  ") == "Low"
    legacy_fallback = match_option(None, "options", _LegacyStrEnum.HIGH)
    assert legacy_fallback == "High" and type(legacy_fallback) is str

    # Missing, empty, wrong-type, or all-invalid option lists fall back to trimmed desired.
    assert match_option(State("select.no_attr", "on"), "options", "  Low  ") == "Low"
    empty_or_invalid_opts: tuple[object, ...] = (
        None,
        [],
        (),
        set(),
        frozenset(),
        "Low",
        b"Low",
        123,
        {"Low": 1},
        [None, True, 42, "", "   "],
    )
    for empty_or_invalid in empty_or_invalid_opts:
        st = State("select.empty", "on", {"options": empty_or_invalid})
        assert match_option(st, "options", "  Low  ") == "Low"


def test_match_option_exact_casefold_unicode_sets_and_non_string_filtering() -> None:
    """Prefer exact matches, preserve raw HA option tokens, handle Unicode, sets, and junk entries."""
    # Exact match wins over an earlier case-only match; padded desired matches trimmed exact too.
    cased_state = State("select.cased", "LOW", {"options": ["LOW", "Low", "low"]})
    assert match_option(cased_state, "options", "low") == "low"
    assert match_option(cased_state, "options", "Low") == "Low"
    assert match_option(cased_state, "options", "  Low  ") == "Low"
    assert match_option(cased_state, "options", "lOw") == "LOW"
    assert match_option(cased_state, "options", "missing") is None

    # Preserve exact entity padding so HA select_option / set_preset_mode validation passes.
    padded_state = State("select.padded", " Off ", {"options": (" Off ", " Low ", "High")})
    assert match_option(padded_state, "options", " Low ") == " Low "
    assert match_option(padded_state, "options", "Low") == " Low "
    assert match_option(padded_state, "options", "  low  ") == " Low "
    assert match_option(padded_state, "options", "  high  ") == "High"

    # Unicode casefold (German sharp s) and NFC/NFD canonical equivalence.
    unicode_state = State(
        "select.de",
        "Aus",
        {"options": ["Aus", "Mäßig", "Groß", "Cafe\u0301"]},
    )
    assert match_option(unicode_state, "options", "GROSS") == "Groß"
    assert match_option(unicode_state, "options", "GROẞ") == "Groß"
    assert match_option(unicode_state, "options", "MÄSSIG") == "Mäßig"
    assert match_option(unicode_state, "options", "Ma\u0308ssig") == "Mäßig"
    assert match_option(unicode_state, "options", "CAFÉ") == "Cafe\u0301"

    # Set / frozenset option containers break case-only ties deterministically.
    set_state = State("fan.set_opts", "on", {"preset_modes": {"Low", "LOW"}})
    frozenset_state = State(
        "fan.fset_opts",
        "on",
        {"preset_modes": frozenset({"Off", "Eco"})},
    )
    assert match_option(set_state, "preset_modes", "Low") == "Low"
    assert match_option(set_state, "preset_modes", "low") == "LOW"
    assert match_option(frozenset_state, "preset_modes", "eco") == "Eco"
    assert match_option(frozenset_state, "preset_modes", "boost") is None

    # Non-string and blank items inside an otherwise valid option list are ignored (never matched).
    mixed_state = State(
        "select.mixed",
        "Off",
        {"options": [None, True, False, 0, {}, "", "   ", "Off", "On"]},
    )
    for bogus in ("none", "true", "false", "0", "{}"):
        assert match_option(mixed_state, "options", bogus) is None
    assert match_option(mixed_state, "options", "on") == "On"

    # StrEnum and legacy (str, Enum) options normalize to plain str values.
    enum_state = State(
        "select.enums",
        "Off",
        {"options": [_LegacyStrEnum.OFF, _LegacyStrEnum.HIGH, _ModernStrEnum.BOOST, HVACMode.HEAT]},
    )
    for query, expected in (
        ("high", "High"),
        (_LegacyStrEnum.HIGH, "High"),
        ("boost", "Boost"),
        ("HEAT", "heat"),
    ):
        matched = match_option(enum_state, "options", query)
        assert matched == expected and type(matched) is str

    # Offline entities still resolve options from their retained attribute list.
    offline_sel = State("select.offline", STATE_UNAVAILABLE, {"options": ["Off", "On"]})
    assert match_option(offline_sel, "options", "on") == "On"
    assert match_option(offline_sel, "options", "auto") is None


def test_supported_features_reexport_matches_entity_state() -> None:
    """Re-export ``entity_state.supported_features`` with identical strict non-negative guards."""
    assert supported_features is entity_state.supported_features
    assert supported_features(None) == 0

    flag = FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE
    resolved = supported_features(State("fan.ok", "on", {"supported_features": flag}))
    assert resolved == int(flag) and type(resolved) is int

    for bad in (True, False, -1, 1.5, float("nan"), "1", None):
        assert supported_features(State("fan.bad", "on", {"supported_features": bad})) == 0
