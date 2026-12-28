"""Unit tests for persistence codec primitive parsing and serialization helpers."""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime, time
from enum import IntEnum
from types import MappingProxyType
from typing import Any

from custom_components.kraut_control.const import (
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    MAX_EXPECTED_HARVEST_DAY,
    MIN_EXPECTED_HARVEST_DAY,
)
from custom_components.kraut_control.persistence.codec.primitives import (
    bounded_float,
    dt_to_iso,
    finite_optional_round,
    finite_round,
    harvest_slot_pref,
    iso_to_dt,
    non_negative_float,
    non_negative_int,
    optional_float,
    optional_harvest_day,
    optional_non_negative_float,
    optional_non_negative_int,
    optional_positive_float,
    optional_positive_int,
    parse_hhmm,
    parse_str_dt_pairs,
    parse_str_float_pairs,
    parse_str_int_pairs,
    signed_float,
    time_to_hhmm,
)


class _SampleIntEnum(IntEnum):
    LOW = 1
    HIGH = 25


_INVALID_NUMBERS: tuple[object, ...] = (
    None,
    True,
    False,
    float("nan"),
    float("inf"),
    float("-inf"),
    10**400,
    -(10**400),
    "12.5",
    b"12.5",
    [],
    {},
)


def _is_positive_zero(value: float) -> bool:
    return value == 0.0 and math.copysign(1.0, value) == 1.0


def test_optional_float_and_rounding_helpers() -> None:
    """Validate finite numeric checks, bool/overflow rejection, and +0.0 normalization."""
    assert optional_float(3) == 3.0
    assert optional_float(-2.5) == -2.5
    assert optional_float(_SampleIntEnum.HIGH) == 25.0
    zero_val = optional_float(-0.0)
    assert zero_val is not None and _is_positive_zero(zero_val)

    for bad in _INVALID_NUMBERS:
        assert optional_float(bad) is None
        untyped_bad: Any = bad
        assert finite_optional_round(untyped_bad, 2) is None
        assert finite_round(untyped_bad, 2, fallback=7.5) == 7.5

    # Rounding returns canonical floats and never emits IEEE-754 negative zero in JSON.
    rounded_int = finite_round(5, 2)
    assert rounded_int == 5.0 and type(rounded_int) is float
    assert finite_round(3.14159, 2) == 3.14
    assert finite_optional_round(3.14159, 3) == 3.142

    neg_zero_rounded = finite_round(-0.0001, 2)
    assert _is_positive_zero(neg_zero_rounded)
    assert json.dumps(neg_zero_rounded) == "0.0"

    opt_neg_zero = finite_optional_round(-0.0, 2)
    assert opt_neg_zero is not None and _is_positive_zero(opt_neg_zero)

    fallback_neg_zero = finite_round(float("nan"), 2, fallback=-0.0)
    assert _is_positive_zero(fallback_neg_zero)


def test_time_hhmm_formatting_and_parsing() -> None:
    """Cover zero-padded HH:MM serialization, whitespace trimming, and invalid inputs."""
    assert time_to_hhmm(time(0, 0)) == "00:00"
    assert time_to_hhmm(time(6, 5, 42, 123456)) == "06:05"
    assert time_to_hhmm(time(23, 59, tzinfo=UTC)) == "23:59"

    assert parse_hhmm("06:30") == time(6, 30)
    assert parse_hhmm("  06:30  ") == time(6, 30)
    assert parse_hhmm("6:05") == time(6, 5)
    assert parse_hhmm("06:30:45") == time(6, 30)
    assert parse_hhmm("00:00") == time(0, 0)
    assert parse_hhmm("23:59") == time(23, 59)

    for bad in (None, "", "   ", "24:00", "06:60", "bad", "06", 630, True):
        assert parse_hhmm(bad) is None


def test_integer_and_harvest_day_parsers() -> None:
    """Cover non-negative/positive int bounds, exact large ints, and harvest day limits."""
    assert non_negative_int(0) == 0
    assert non_negative_int(-5) == 0
    assert non_negative_int(5.9) == 5
    assert non_negative_int(-0.5) == 0

    exact_large = 10**20 + 1
    assert non_negative_int(exact_large) == exact_large
    assert optional_non_negative_int(exact_large) == exact_large
    assert optional_positive_int(exact_large) == exact_large

    enum_int = optional_positive_int(_SampleIntEnum.HIGH)
    assert enum_int == 25 and type(enum_int) is int

    assert optional_non_negative_int(0) == 0
    assert optional_non_negative_int(-5) == 0
    assert optional_non_negative_int(3.8) == 3

    assert optional_positive_int(0) is None
    assert optional_positive_int(-3) is None
    assert optional_positive_int(0.9) is None
    assert optional_positive_int(1.9) == 1

    assert optional_harvest_day(MIN_EXPECTED_HARVEST_DAY) == MIN_EXPECTED_HARVEST_DAY
    assert optional_harvest_day(MAX_EXPECTED_HARVEST_DAY) == MAX_EXPECTED_HARVEST_DAY
    assert optional_harvest_day(MIN_EXPECTED_HARVEST_DAY + 0.9) == MIN_EXPECTED_HARVEST_DAY
    assert optional_harvest_day(MIN_EXPECTED_HARVEST_DAY - 1) is None
    assert optional_harvest_day(MIN_EXPECTED_HARVEST_DAY - 0.1) is None
    assert optional_harvest_day(MAX_EXPECTED_HARVEST_DAY + 1) is None
    assert optional_harvest_day(0) is None
    assert optional_harvest_day(-10) is None

    for bad in _INVALID_NUMBERS:
        assert non_negative_int(bad) == 0
        assert optional_non_negative_int(bad) is None
        assert optional_positive_int(bad) is None
        assert optional_harvest_day(bad) is None


def test_float_parsers_and_harvest_slot_preference() -> None:
    """Cover clamping, positive rounding guards, -0.0 normalization, and slot preferences."""
    assert non_negative_float(3) == 3.0
    assert non_negative_float(-5.0) == 0.0
    assert _is_positive_zero(non_negative_float(-0.0))

    assert optional_non_negative_float(3) == 3.0
    assert optional_non_negative_float(-5.0) == 0.0
    opt_nonneg_zero = optional_non_negative_float(-0.0)
    assert opt_nonneg_zero is not None and _is_positive_zero(opt_nonneg_zero)

    # Tiny positive inputs that round down to 0.0 must return None, not 0.0.
    assert optional_positive_float(0.0) is None
    assert optional_positive_float(-1.5) is None
    assert optional_positive_float(0.001) is None
    assert optional_positive_float(0.004) is None
    assert optional_positive_float(0.005) == 0.01
    assert optional_positive_float(180.006) == 180.01

    assert signed_float(-3.25) == -3.25
    assert signed_float(4) == 4.0
    assert _is_positive_zero(signed_float(-0.0))

    assert bounded_float(5.0, 1.0, 0.0, 10.0) == 5.0
    assert bounded_float(-10.0, 1.0, -5.0, 5.0) == -5.0
    assert bounded_float(10.0, 1.0, -5.0, 5.0) == 5.0
    assert _is_positive_zero(bounded_float(-0.0, 1.0, -5.0, 5.0))
    assert _is_positive_zero(bounded_float(None, -0.0, -5.0, 5.0))
    assert _is_positive_zero(bounded_float(5.0, 1.0, -5.0, -0.0))

    for bad in _INVALID_NUMBERS:
        assert non_negative_float(bad) == 0.0
        assert optional_non_negative_float(bad) is None
        assert optional_positive_float(bad) is None
        assert signed_float(bad) == 0.0
        assert bounded_float(bad, 42.0, 0.0, 100.0) == 42.0

    assert harvest_slot_pref("any_time") == HARVEST_SLOT_ANY_TIME
    assert harvest_slot_pref("  END_OF_DARK_PERIOD \n") == HARVEST_SLOT_END_OF_DARK
    assert harvest_slot_pref("unknown") == HARVEST_SLOT_ANY_TIME
    assert harvest_slot_pref("") == HARVEST_SLOT_ANY_TIME
    assert harvest_slot_pref("   ") == HARVEST_SLOT_ANY_TIME
    assert harvest_slot_pref(None) == HARVEST_SLOT_ANY_TIME
    assert harvest_slot_pref(123) == HARVEST_SLOT_ANY_TIME


def test_mapping_pair_parsers_handle_mixed_keys_rounding_and_iso_reexports() -> None:
    """Filter non-string/blank keys before sorting and validate float, datetime, and int pairs."""
    non_mappings: tuple[object, ...] = (None, [], "bad", 123, True)
    for non_mapping in non_mappings:
        assert parse_str_float_pairs(non_mapping) == ()
        assert parse_str_dt_pairs(non_mapping) == ()
        assert parse_str_int_pairs(non_mapping) == ()

    # Mixed key types (int/None alongside str) must not raise TypeError during sorting.
    mixed_floats: dict[object, object] = {
        1: 5.0,
        None: 3.0,
        "": 2.0,
        "   ": 2.0,
        "z_bad": True,
        "z_nan": float("nan"),
        "z_huge": 10**400,
        "b": 12.3456,
        "a": -5.0,
        "c": 500.0,
    }
    assert parse_str_float_pairs(
        MappingProxyType(mixed_floats),
        ndigits=2,
        min_val=0.0,
        max_val=100.0,
    ) == (("a", 0.0), ("b", 12.35), ("c", 100.0))

    # positive_only drops non-positive inputs before min_val clamping and drops values rounding to 0.
    assert parse_str_float_pairs(
        {"neg": -2.0, "zero": 0.0, "ok": 0.5},
        ndigits=2,
        min_val=1.0,
        positive_only=True,
    ) == (("ok", 1.0),)
    assert parse_str_float_pairs(
        {"tiny": 0.001, "ok": 0.005},
        ndigits=2,
        positive_only=True,
    ) == (("ok", 0.01),)
    assert parse_str_float_pairs({"capped": 5.0}, max_val=0.0, positive_only=True) == ()

    neg_zero_pairs = parse_str_float_pairs({"neg_tiny": -0.0001}, ndigits=2, min_val=-1.0)
    assert len(neg_zero_pairs) == 1 and _is_positive_zero(neg_zero_pairs[0][1])

    # Datetime pairs filter invalid keys/timestamps and normalize offsets/naive strings to UTC.
    t_expected = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    assert dt_to_iso(t_expected) == "2026-06-01T12:00:00+00:00"
    assert iso_to_dt("2026-06-01T12:00:00Z") == t_expected
    mixed_dts: dict[object, object] = {
        1: "2026-06-01T12:00:00Z",
        "": "2026-06-01T12:00:00Z",
        "   ": "2026-06-01T12:00:00Z",
        "bad": "not-a-timestamp",
        "b": "  2026-06-01T14:00:00+02:00  ",
        "a": "2026-06-01T12:00:00",
    }
    assert parse_str_dt_pairs(MappingProxyType(mixed_dts)) == (
        ("a", t_expected),
        ("b", t_expected),
    )

    # Int pairs keep only strictly positive finite ints, rejecting bool/overflow/zero/truncation-to-0.
    exact_large = 10**20 + 1
    mixed_ints: dict[object, object] = {
        1: 5,
        "": 5,
        "   ": 5,
        "zero": 0,
        "neg": -2,
        "frac": 0.9,
        "flag": True,
        "huge": 10**400,
        "str": "5",
        "b": 3.9,
        "a": exact_large,
        "c": _SampleIntEnum.LOW,
    }
    int_pairs = parse_str_int_pairs(MappingProxyType(mixed_ints))
    assert int_pairs == (("a", exact_large), ("b", 3), ("c", 1))
    assert type(dict(int_pairs)["c"]) is int
