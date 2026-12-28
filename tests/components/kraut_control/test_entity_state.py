"""Unit tests for entity-availability, feature-bitmask, and power helpers in ``entity_state.py``."""

from __future__ import annotations

import math
from types import SimpleNamespace
from typing import Any

from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN, UnitOfPower
from homeassistant.core import HomeAssistant, State

from custom_components.kraut_control.entity_state import (
    is_missing_or_unavailable,
    is_present_but_unavailable,
    is_state_unavailable,
    live_state,
    power_watts_from_state,
    supported_features,
)


def test_is_state_unavailable() -> None:
    """Flag missing states and Home Assistant's unknown/unavailable sentinels only."""
    assert is_state_unavailable(None) is True
    assert is_state_unavailable(State("sensor.x", STATE_UNAVAILABLE)) is True
    assert is_state_unavailable(State("sensor.x", STATE_UNKNOWN)) is True

    for active in ("on", "off", "24.5", "0", ""):
        assert is_state_unavailable(State("sensor.x", active)) is False


def test_live_state_and_availability_semantics(hass: HomeAssistant) -> None:
    """Verify live lookup, missing-vs-present semantics, trimming, and blank short-circuiting."""
    hass.states.async_set("sensor.ok", "24.5")
    hass.states.async_set("sensor.offline", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.mystery", STATE_UNKNOWN)

    ok_state = live_state(hass, "sensor.ok")
    assert ok_state is not None and ok_state.state == "24.5"
    assert live_state(hass, "  sensor.ok  ") is ok_state
    assert is_missing_or_unavailable(hass, "sensor.ok") is False
    assert is_missing_or_unavailable(hass, "  sensor.ok  ") is False
    assert is_present_but_unavailable(hass, "sensor.ok") is False
    assert is_present_but_unavailable(hass, "  sensor.ok  ") is False

    for unavail_id in ("sensor.offline", "sensor.mystery"):
        assert live_state(hass, unavail_id) is None
        assert is_missing_or_unavailable(hass, unavail_id) is True
        assert is_missing_or_unavailable(hass, f"  {unavail_id}  ") is True
        assert is_present_but_unavailable(hass, unavail_id) is True
        assert is_present_but_unavailable(hass, f"  {unavail_id}  ") is True

    assert live_state(hass, "sensor.missing") is None
    assert is_missing_or_unavailable(hass, "sensor.missing") is True
    assert is_present_but_unavailable(hass, "sensor.missing") is False

    # Blank or None entity IDs short-circuit without touching hass.states.get.
    def _fail_get(_entity_id: str) -> State | None:
        raise AssertionError("hass.states.get should not be called for blank entity IDs")

    guard_hass: Any = SimpleNamespace(states=SimpleNamespace(get=_fail_get))
    for blank in ("", "   ", "\t\n"):
        assert live_state(guard_hass, blank) is None
        assert is_missing_or_unavailable(guard_hass, blank) is True
        assert is_present_but_unavailable(guard_hass, blank) is False
    assert live_state(guard_hass, None) is None
    assert is_present_but_unavailable(guard_hass, None) is False


def test_supported_features_valid_intflag_and_invalid_values() -> None:
    """Return plain non-negative bitmasks and reject bools, negatives, floats, and non-ints."""
    assert supported_features(None) == 0
    assert supported_features(State("fan.plain", "on")) == 0
    assert supported_features(State("fan.zero", "on", {"supported_features": 0})) == 0

    plain = supported_features(State("fan.int", "on", {"supported_features": 9}))
    assert plain == 9 and type(plain) is int

    flag_val = FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE
    normalized = supported_features(State("fan.flag", "on", {"supported_features": flag_val}))
    assert normalized == int(flag_val) and type(normalized) is int

    zero_flag = supported_features(
        State("fan.zero_flag", "on", {"supported_features": FanEntityFeature(0)})
    )
    assert zero_flag == 0 and type(zero_flag) is int

    # Offline states retain their last known supported_features attribute for UI classification.
    offline_feat = supported_features(
        State(
            "fan.offline",
            STATE_UNAVAILABLE,
            {"supported_features": int(FanEntityFeature.SET_SPEED)},
        )
    )
    assert offline_feat == int(FanEntityFeature.SET_SPEED)

    invalid_features: tuple[object, ...] = (
        True,
        False,
        -1,
        -64,
        0.0,
        3.5,
        float("nan"),
        float("inf"),
        "1",
        "abc",
        None,
        [],
        {},
    )
    for bad in invalid_features:
        assert supported_features(State("fan.bad", "on", {"supported_features": bad})) == 0


def test_power_watts_from_state_units_rounding_and_guards() -> None:
    """Normalize W/kW/mW/MW to non-negative Watts, reject invalid/overflow, and normalize -0.0."""
    assert power_watts_from_state(None) is None
    assert power_watts_from_state(State("sensor.p", STATE_UNAVAILABLE)) is None
    assert power_watts_from_state(State("sensor.p", STATE_UNKNOWN)) is None

    invalid_states = ("", "   ", "not_a_number", "nan", "inf", "-inf", "1e400", "-0.01", "-10")
    for raw in invalid_states:
        assert power_watts_from_state(State("sensor.p", raw, {"unit_of_measurement": "W"})) is None

    # Guard synthetic non-string / bool state values defensively via opt_float.
    for synthetic_raw in (None, True, False):
        fake_state: Any = SimpleNamespace(state=synthetic_raw, attributes={})
        assert power_watts_from_state(fake_state) is None

    # Zero and negative-zero normalize to +0.0 so JSON/UI never surface "-0.0".
    for zero_raw in ("0", "0.0", "-0.0", "-0.00"):
        zero_res = power_watts_from_state(State("sensor.p", zero_raw, {"unit_of_measurement": "W"}))
        assert zero_res == 0.0
        assert math.copysign(1.0, zero_res) == 1.0

    # Default, W, lowercase/padded W, and non-string unit_of_measurement treat readings as Watts.
    assert power_watts_from_state(State("sensor.p", "  123.456  ")) == 123.46
    assert power_watts_from_state(State("sensor.p", "42", {"unit_of_measurement": None})) == 42.0
    assert power_watts_from_state(State("sensor.p", "42", {"unit_of_measurement": ""})) == 42.0
    assert power_watts_from_state(State("sensor.p", "42", {"unit_of_measurement": 123})) == 42.0
    assert power_watts_from_state(State("sensor.p", "42.5", {"unit_of_measurement": " w "})) == 42.5

    # kW, mW, and MW conversions preserve exact SI semantics (MW is megawatt, not milliwatt).
    assert (
        power_watts_from_state(State("sensor.p", "1.2345", {"unit_of_measurement": "kW"})) == 1234.5
    )
    assert (
        power_watts_from_state(State("sensor.p", "0.25", {"unit_of_measurement": " kw "})) == 250.0
    )
    assert power_watts_from_state(State("sensor.p", "500", {"unit_of_measurement": "mW"})) == 0.5
    assert power_watts_from_state(State("sensor.p", "175", {"unit_of_measurement": " mw "})) == 0.17
    assert (
        power_watts_from_state(
            State("sensor.p", "0.001", {"unit_of_measurement": UnitOfPower.MEGA_WATT})
        )
        == 1000.0
    )
    assert (
        power_watts_from_state(State("sensor.p", "0.0025", {"unit_of_measurement": " MW "}))
        == 2500.0
    )

    # Overflow during unit multiplication returns None instead of +inf.
    assert power_watts_from_state(State("sensor.p", "1e307", {"unit_of_measurement": "kW"})) is None
    assert power_watts_from_state(State("sensor.p", "1e303", {"unit_of_measurement": "MW"})) is None
