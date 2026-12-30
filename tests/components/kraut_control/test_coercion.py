"""Unit tests for pure value-coercion helpers in ``coercion.py``."""

from __future__ import annotations

import ast
import math
from datetime import UTC, datetime, timedelta, timezone, tzinfo
from enum import Enum, IntEnum
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.kraut_control.coercion import (
    accumulate_non_negative,
    clamp_finite_float,
    clamp_float,
    clamp_pct,
    clean_entity_id_list,
    days_since,
    dedupe_entity_ids,
    dt_to_iso,
    ensure_utc,
    finite_or,
    is_finite_number,
    is_non_text_sequence,
    is_strict_int,
    iso_to_dt,
    iter_entity_ids,
    non_negative_finite,
    opt_float,
    opt_str,
    round_clean,
    round_finite,
    safe_bool,
    safe_ensure_utc,
    safe_enum,
    safe_float,
    safe_int,
    strict_finite_float,
)
from custom_components.kraut_control.engine import GrowthPhase


class _NullOffsetTZ(tzinfo):
    """Custom ``tzinfo`` whose ``utcoffset()`` returns ``None`` (naive per Python spec)."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return None


class _InvalidOffsetTZ(tzinfo):
    """Custom ``tzinfo`` whose ``utcoffset()`` raises ``ValueError``."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        msg = "invalid timezone offset"
        raise ValueError(msg)

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return None


class _PlainEnum(Enum):
    ALPHA = 1
    BETA = 2


class _SampleIntEnum(IntEnum):
    LOW = 1
    HIGH = 2


def test_is_strict_int_and_is_finite_number() -> None:
    """Reject bools, non-finite floats, and ints outside IEEE-754 float range."""
    valid_ints: tuple[object, ...] = (0, 1, -42, 10**9, 10**400, _SampleIntEnum.LOW)
    for valid_int in valid_ints:
        assert is_strict_int(valid_int) is True

    invalid_ints: tuple[object, ...] = (True, False, 0.0, 1.0, float("nan"), "1", b"1", None, [])
    for invalid_int in invalid_ints:
        assert is_strict_int(invalid_int) is False

    valid_nums: tuple[object, ...] = (0, 7, -3.5, 0.0, -0.0, 10**308, _SampleIntEnum.HIGH)
    for valid_num in valid_nums:
        assert is_finite_number(valid_num) is True

    invalid_nums: tuple[object, ...] = (
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        10**400,
        -(10**400),
        "2.5",
        b"2.5",
        None,
        {},
    )
    for invalid_num in invalid_nums:
        assert is_finite_number(invalid_num) is False


def test_opt_str_trims_and_rejects_blank_or_non_strings() -> None:
    """Trim non-empty strings without rejecting literal user values like 'unknown'."""
    assert opt_str("  hello  ") == "hello"
    assert opt_str("unknown") == "unknown"
    assert opt_str("unavailable") == "unavailable"
    blanks: tuple[object, ...] = ("", "   ", "\t\n ", None, 123, True, b"hello", [])
    for blank_or_invalid in blanks:
        assert opt_str(blank_or_invalid) is None


def test_safe_enum_accepts_existing_members_and_valid_strings() -> None:
    """Return existing enum members directly and reject invalid values or bools."""
    assert safe_enum(GrowthPhase, GrowthPhase.LATE_FLOWER, GrowthPhase.EARLY_VEG) is (
        GrowthPhase.LATE_FLOWER
    )
    assert safe_enum(GrowthPhase, "late_flower", GrowthPhase.EARLY_VEG) is GrowthPhase.LATE_FLOWER
    assert safe_enum(_PlainEnum, _PlainEnum.BETA, _PlainEnum.ALPHA) is _PlainEnum.BETA
    assert safe_enum(_SampleIntEnum, _SampleIntEnum.LOW, _SampleIntEnum.HIGH) is _SampleIntEnum.LOW

    bad_values: tuple[object, ...] = ("bogus", "", "unknown", "unavailable", None, True, 1, [])
    for bad in bad_values:
        assert safe_enum(GrowthPhase, bad, GrowthPhase.EARLY_VEG) is GrowthPhase.EARLY_VEG
    # Non-string IntEnum/Enum raw values do not coerce bools or ints.
    assert safe_enum(_SampleIntEnum, True, _SampleIntEnum.HIGH) is _SampleIntEnum.HIGH
    assert safe_enum(_SampleIntEnum, "1", _SampleIntEnum.HIGH) is _SampleIntEnum.HIGH


def _assert_positive_zero(value: float | None) -> None:
    """Assert ``value`` is IEEE-754 ``+0.0`` rather than ``-0.0``."""
    assert value == 0.0
    assert value is not None
    assert math.copysign(1.0, value) == 1.0


def test_strict_finite_float_and_clamp_finite_float() -> None:
    """Enforce finite numeric inputs, canonicalize ``-0.0``, and guard OverflowError/TypeError."""
    assert strict_finite_float(3) == 3.0
    assert strict_finite_float(-2.5) == -2.5
    _assert_positive_zero(strict_finite_float(-0.0))
    _assert_positive_zero(strict_finite_float(0.0))
    _assert_positive_zero(strict_finite_float(0))
    bad_floats: tuple[object, ...] = (
        True,
        False,
        "2.5",
        b"2.5",
        float("nan"),
        float("inf"),
        10**400,
        None,
    )
    for bad in bad_floats:
        assert strict_finite_float(bad) is None

    assert clamp_finite_float(-5.0, minimum=0.0, maximum=10.0) == 0.0
    assert clamp_finite_float(15.0, minimum=0.0, maximum=10.0) == 10.0
    assert clamp_finite_float(5.0, minimum=0.0) == 5.0
    _assert_positive_zero(clamp_finite_float(-0.0, minimum=0.0))
    _assert_positive_zero(clamp_finite_float(-0.0, minimum=-10.0, maximum=10.0))
    _assert_positive_zero(clamp_finite_float(-5.0, minimum=-0.0, maximum=10.0))
    _assert_positive_zero(clamp_finite_float(5.0, minimum=-10.0, maximum=-0.0))
    _assert_positive_zero(clamp_finite_float(float("nan"), minimum=-0.0))
    assert clamp_finite_float(float("nan"), minimum=1.0, maximum=10.0) == 1.0
    assert clamp_finite_float(float("inf"), minimum=1.0, maximum=10.0) == 1.0
    assert clamp_finite_float(float("-inf"), minimum=1.0, maximum=10.0) == 1.0
    assert clamp_finite_float(True, minimum=2.0) == 2.0
    assert clamp_finite_float(False, minimum=2.0) == 2.0
    assert clamp_finite_float(10**400, minimum=2.0) == 2.0
    # Guard untyped runtime values reaching clamp_finite_float defensively.
    untyped_none: Any = None
    untyped_str: Any = "bad"
    assert clamp_finite_float(untyped_none, minimum=3.0) == 3.0
    assert clamp_finite_float(untyped_str, minimum=3.0) == 3.0


def test_opt_float_safe_float_and_safe_int_edge_cases() -> None:
    """Cover whitespace, HA sentinels, ``-0.0``, non-finite strings, huge ints, and precision."""
    assert opt_float(24.5) == 24.5
    assert opt_float(35) == 35.0
    assert opt_float("  24.5  ") == 24.5
    assert safe_float("  2.25 ", 1.5) == 2.25
    for neg_zero_input in (-0.0, "-0.0", " -0.0 ", "-0", "-1e-400"):
        _assert_positive_zero(opt_float(neg_zero_input))
        _assert_positive_zero(safe_float(neg_zero_input, 1.5))

    invalid_floats: tuple[object, ...] = (
        None,
        True,
        False,
        "",
        "   ",
        "unknown",
        "unavailable",
        "not-a-number",
        "nan",
        "NaN",
        "inf",
        "-inf",
        "+Infinity",
        "1e400",
        "-1e400",
        math.nan,
        math.inf,
        -math.inf,
        10**400,
        -(10**400),
        b"12.5",
        [],
        {},
    )
    for invalid in invalid_floats:
        assert opt_float(invalid) is None
        assert safe_float(invalid, 1.5) == 1.5

    # safe_int preserves exact large ints without float precision loss and rejects bool/non-finite.
    exact_large = 10**20 + 1
    assert safe_int(exact_large, 7) == exact_large
    assert safe_int(10**400, 7) == 10**400
    plain_tier = safe_int(_SampleIntEnum.HIGH, 7)
    assert plain_tier == 2 and type(plain_tier) is int
    assert safe_int("24.0", 7) == 24
    assert safe_int("  24.9 ", 7) == 24
    assert safe_int(-2.9, 7) == -2

    invalid_ints: tuple[object, ...] = (
        None,
        True,
        False,
        "",
        "   ",
        "unknown",
        "unavailable",
        "bad",
        "nan",
        "inf",
        "1e400",
        math.nan,
        math.inf,
        -math.inf,
        b"24",
        {},
    )
    for invalid_int_raw in invalid_ints:
        assert safe_int(invalid_int_raw, 7) == 7


def test_utc_iso_and_days_since_helpers() -> None:
    """Cover UTC normalization, whitespace-padded ISO strings, mixed tz, DST, and exact bounds."""
    utc_dt = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    assert ensure_utc(utc_dt) is utc_dt

    naive_dt = datetime(2026, 6, 1, 12, 0)
    assert ensure_utc(naive_dt) == utc_dt

    null_tz_dt = datetime(2026, 6, 1, 12, 0, tzinfo=_NullOffsetTZ())
    assert ensure_utc(null_tz_dt) == utc_dt

    offset_dt = datetime(2026, 6, 1, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    assert ensure_utc(offset_dt) == utc_dt

    assert dt_to_iso(None) is None
    assert dt_to_iso(utc_dt) == "2026-06-01T12:00:00+00:00"
    assert iso_to_dt("2026-06-01T12:00:00Z") == utc_dt
    assert iso_to_dt("  2026-06-01T14:00:00+02:00  ") == utc_dt
    assert iso_to_dt("2026-06-01T12:00:00") == utc_dt
    assert iso_to_dt("9999-12-31T23:59:59+05:00") == datetime(9999, 12, 31, 18, 59, 59, tzinfo=UTC)
    assert iso_to_dt("0001-01-01T00:00:00-05:00") == datetime(1, 1, 1, 5, 0, 0, tzinfo=UTC)
    bad_isos: tuple[object, ...] = (
        None,
        "",
        "   ",
        "not-a-date",
        12345,
        True,
        "9999-12-31T23:59:59-05:00",
        "0001-01-01T00:00:00+05:00",
    )
    for bad_iso in bad_isos:
        assert iso_to_dt(bad_iso) is None

    # Extreme offset datetimes overflow UTC conversion in ensure_utc and fall back cleanly in days_since.
    overflow_max = datetime(9999, 12, 31, 23, 59, 59, tzinfo=timezone(timedelta(hours=-5)))
    overflow_min = datetime(1, 1, 1, 0, 0, 0, tzinfo=timezone(timedelta(hours=5)))
    with pytest.raises(OverflowError):
        ensure_utc(overflow_max)
    with pytest.raises(OverflowError):
        ensure_utc(overflow_min)
    assert days_since(overflow_max, utc_dt) == 1
    assert days_since(utc_dt, overflow_min) == 1

    # days_since: unknown bounds, clock skew, exact microsecond boundaries, mixed tz, and DST.
    assert days_since(None, utc_dt) == 1
    assert days_since(utc_dt, None) == 1
    assert days_since(utc_dt, utc_dt - timedelta(hours=5)) == 1
    assert days_since(utc_dt, utc_dt + timedelta(days=1) - timedelta(microseconds=1)) == 1
    assert days_since(utc_dt, utc_dt + timedelta(days=1)) == 2
    assert days_since(naive_dt, utc_dt + timedelta(days=3, hours=2)) == 4

    # Exact integer day arithmetic stays accurate past 2**53 microseconds (~104,250 days).
    far_now = utc_dt + timedelta(days=200_000) - timedelta(microseconds=1)
    assert days_since(utc_dt, far_now) == 200_000

    # Europe/Berlin spring-forward (2026-03-29): same local wall time is only 23 elapsed hours.
    berlin = ZoneInfo("Europe/Berlin")
    before_dst = datetime(2026, 3, 28, 12, 0, tzinfo=berlin)
    after_dst_23h = datetime(2026, 3, 29, 12, 0, tzinfo=berlin)
    after_dst_24h = datetime(2026, 3, 29, 13, 0, tzinfo=berlin)
    assert days_since(before_dst, after_dst_23h) == 1
    assert days_since(before_dst, after_dst_24h) == 2


def test_coercion_numeric_clamping_rounding_and_bool_helpers() -> None:
    """Cover finite_or, non_negative_finite, accumulate_non_negative, clamp, round, and safe_bool."""
    # finite_or
    assert finite_or(3, 9.0) == 3.0
    assert finite_or(-2.5, 9.0) == -2.5
    _assert_positive_zero(finite_or(-0.0, 9.0))
    _assert_positive_zero(finite_or(math.nan, -0.0))
    for bad in (math.nan, math.inf, -math.inf, True, False, "3.0", None, 10**400):
        assert finite_or(bad, 4.5) == 4.5

    # non_negative_finite
    assert non_negative_finite(5) == 5.0
    _assert_positive_zero(non_negative_finite(0.0, 7.0))
    _assert_positive_zero(non_negative_finite(-0.0, 7.0))
    for bad_nn in (-0.1, -5, math.nan, math.inf, -math.inf, True, False, "1.0", None, 10**400):
        assert non_negative_finite(bad_nn) == 0.0
        assert non_negative_finite(bad_nn, 2.5) == 2.5
    _assert_positive_zero(non_negative_finite(-1.0, -0.0))

    # accumulate_non_negative
    assert accumulate_non_negative(1.25, 0.12345) == 1.3735
    assert accumulate_non_negative(1.25, 0.123456, ndigits=5) == 1.37346
    assert accumulate_non_negative(-5.0, 2.0) == 2.0
    assert accumulate_non_negative(math.nan, 2.0) == 2.0
    assert accumulate_non_negative(3.5, 0.0) == 3.5
    assert accumulate_non_negative(3.5, -1.0) == 3.5
    assert accumulate_non_negative(3.5, math.nan) == 3.5
    assert accumulate_non_negative(3.5, math.inf) == 3.5
    assert accumulate_non_negative(3.5, True) == 3.5
    _assert_positive_zero(accumulate_non_negative(-0.0, 0.0))
    assert accumulate_non_negative(1e308, 1e308) == 1e308

    # clamp_float and clamp_pct
    assert clamp_float(-5.0, 0.0, 10.0) == 0.0
    assert clamp_float(5.0, 0.0, 10.0) == 5.0
    assert clamp_float(15.0, 0.0, 10.0) == 10.0
    _assert_positive_zero(clamp_float(-0.0, -5.0, 5.0))
    _assert_positive_zero(clamp_float(-5.0, -0.0, 5.0))
    _assert_positive_zero(clamp_float(5.0, -5.0, -0.0))

    assert clamp_pct(-10.0) == 0.0
    assert clamp_pct(42.5) == 42.5
    assert clamp_pct(150.0) == 100.0
    assert clamp_pct(15.0, low=20.0, high=80.0) == 20.0
    assert clamp_pct(95.0, low=20.0, high=80.0) == 80.0
    assert clamp_pct(math.nan, default=55.0) == 55.0
    assert clamp_pct(math.inf, default=120.0, low=10.0, high=90.0) == 90.0
    assert clamp_pct(True, default=30.0) == 30.0
    assert clamp_pct("50", default=25.0) == 25.0
    _assert_positive_zero(clamp_pct(-0.0))

    # round_clean and round_finite
    assert round_clean(3.14159) == 3.14
    assert round_clean(3.14159, 3) == 3.142
    assert isinstance(round_clean(3, 0), float)
    _assert_positive_zero(round_clean(-0.001, 2))
    _assert_positive_zero(round_clean(-0.0, 2))

    assert round_finite(3.14159) == 3.14
    assert round_finite(3.14159, 3) == 3.142
    _assert_positive_zero(round_finite(-0.001, 2))
    for bad_rf in (None, True, False, "1.2", math.nan, math.inf, 10**400):
        assert round_finite(bad_rf) is None

    # safe_bool
    assert safe_bool(True) is True
    assert safe_bool(False) is False
    assert safe_bool(False, True) is False
    non_bools: tuple[object, ...] = (None, 0, 1, "true", "false", "", [], {})
    for non_bool in non_bools:
        assert safe_bool(non_bool) is False
        assert safe_bool(non_bool, True) is True


def test_safe_ensure_utc_non_text_sequence_and_entity_id_helpers() -> None:
    """Cover safe_ensure_utc overflow/value errors, is_non_text_sequence, and entity-ID helpers."""
    utc_dt = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    naive_dt = datetime(2026, 6, 1, 12, 0)
    offset_dt = datetime(2026, 6, 1, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    overflow_max = datetime(9999, 12, 31, 23, 59, 59, tzinfo=timezone(timedelta(hours=-5)))
    bad_tz_dt = datetime(2026, 6, 1, 12, 0, tzinfo=_InvalidOffsetTZ())

    assert safe_ensure_utc(None) is None
    assert safe_ensure_utc(utc_dt) is utc_dt
    assert safe_ensure_utc(naive_dt) == utc_dt
    assert safe_ensure_utc(offset_dt) == utc_dt
    assert safe_ensure_utc(overflow_max) is None
    assert safe_ensure_utc(bad_tz_dt) is None
    untyped_non_dt: Any = "2026-06-01T12:00:00Z"
    assert safe_ensure_utc(untyped_non_dt) is None

    # is_non_text_sequence
    for seq in ([], [1, 2], (), ("a",), range(3)):
        assert is_non_text_sequence(seq) is True
    for non_seq in (
        "abc",
        b"abc",
        bytearray(b"abc"),
        memoryview(b"abc"),
        {},
        {"a": 1},
        {1},
        5,
        None,
    ):
        assert is_non_text_sequence(non_seq) is False

    # dedupe_entity_ids
    assert dedupe_entity_ids() == ()
    assert dedupe_entity_ids(
        ("  sensor.A ", "", "   "),
        ("sensor.a", "sensor.B", "SENSOR.b"),
        ["sensor.C"],
    ) == ("sensor.A", "sensor.B", "sensor.C")

    # clean_entity_id_list and iter_entity_ids
    assert clean_entity_id_list("  sensor.temp  ") == ["sensor.temp"]
    assert clean_entity_id_list("   ") == []
    assert iter_entity_ids("  sensor.temp  ") == ("sensor.temp",)
    assert iter_entity_ids("   ") == ()
    for non_ids in (
        None,
        123,
        True,
        b"sensor.a",
        bytearray(b"a"),
        memoryview(b"a"),
        {"sensor.a": 1},
    ):
        assert clean_entity_id_list(non_ids) == []
        assert iter_entity_ids(non_ids) == ()

    raw_mixed: list[object] = [" sensor.A ", "", "  ", 42, None, "sensor.a", "sensor.B", "SENSOR.B"]
    assert clean_entity_id_list(raw_mixed) == ["sensor.A", "sensor.B"]
    assert iter_entity_ids(raw_mixed) == ("sensor.A", "sensor.B")
    assert clean_entity_id_list(raw_mixed, case_insensitive=False) == [
        "sensor.A",
        "sensor.a",
        "sensor.B",
        "SENSOR.B",
    ]
    assert clean_entity_id_list(["sensor.A", "sensor.A"], case_insensitive=False) == ["sensor.A"]


def test_coercion_module_stays_pure() -> None:
    """Ensure ``coercion.py`` (imported by ``engine/``) has zero HA, asyncio, or voluptuous imports."""
    coercion_path = (
        Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control" / "coercion.py"
    )
    tree = ast.parse(coercion_path.read_text(encoding="utf-8"))
    forbidden_roots = {"homeassistant", "asyncio", "time", "voluptuous"}
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            found.add(node.module.split(".")[0])
    assert not (found & forbidden_roots), f"Forbidden imports in coercion.py: {found}"
