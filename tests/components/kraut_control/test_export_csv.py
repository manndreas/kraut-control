"""Unit tests for tidy UTF-8 hourly climate CSV export."""

from __future__ import annotations

import csv
import io
from datetime import UTC, datetime, timedelta, timezone, tzinfo
from zoneinfo import ZoneInfo

import pytest

from custom_components.kraut_control.runs.export import csv_export
from custom_components.kraut_control.runs.export.csv_export import (
    _sanitize_csv_text,
    format_climate_csv,
)

EXPECTED_HEADERS = [
    "timestamp_utc",
    "local_date",
    "period",
    "metric",
    "unit",
    "min",
    "mean",
    "max",
    "change",
]


class _NullOffsetTz(tzinfo):
    """Minimal tzinfo returning None offsets to exercise astimezone ValueError fallback."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return "NULL"


class _HostileInt(int):
    """Int subclass with a formula-like __str__ to verify base int coercion."""

    def __str__(self) -> str:
        return "=CMD()"


class _HostileFloat(float):
    """Float subclass with a formula-like __str__ to verify base float coercion."""

    def __str__(self) -> str:
        return "=CMD()"


def _parse_csv(text: str) -> tuple[list[str], list[dict[str, str]]]:
    reader = csv.DictReader(io.StringIO(text))
    assert reader.fieldnames is not None
    return list(reader.fieldnames), list(reader)


def test_csv_export_module_all() -> None:
    """Module exports only format_climate_csv in __all__."""
    assert csv_export.__all__ == ["format_climate_csv"]


@pytest.mark.parametrize(
    "run_payload",
    [
        {},
        {"statistics": None},
        {"statistics": ["not-a-mapping"]},
        {"statistics": {}},
        {"statistics": {"temp": "not-a-mapping"}},
        {"statistics": {"temp": {"unit": "°C"}}},
        {"statistics": {"temp": {"unit": "°C", "hourly": None}}},
        {"statistics": {"temp": {"unit": "°C", "hourly": []}}},
        {"statistics": {"temp": {"unit": "°C", "hourly": ()}}},
        {"statistics": {"temp": {"unit": "°C", "hourly": {"t": "2026-07-01T00:00:00+00:00"}}}},
        {"statistics": {"temp": {"unit": "°C", "hourly": "2026-07-01T00:00:00+00:00"}}},
        {"statistics": {"temp": {"unit": "°C", "hourly": b"2026-07-01T00:00:00+00:00"}}},
        {"statistics": {"temp": {"unit": "°C", "hourly": bytearray(b"hourly")}}},
        {"statistics": {"temp": {"unit": "°C", "hourly": ["bad-row", 42, None]}}},
        {
            "statistics": {
                "temp": {
                    "unit": "°C",
                    "hourly": [
                        {"mean": 24.0},
                        {"t": None, "mean": 24.0},
                        {"t": "", "mean": 24.0},
                        {"t": "   ", "mean": 24.0},
                        {"t": "\t\r\n", "mean": 24.0},
                        {"t": 1700000000, "mean": 24.0},
                        {"t": True, "mean": 24.0},
                        {"t": ["2026-07-01T00:00:00+00:00"], "mean": 24.0},
                    ],
                }
            }
        },
    ],
)
def test_format_climate_csv_returns_none_for_empty_or_invalid_inputs(
    run_payload: dict[str, object],
) -> None:
    """Malformed, missing, bare-string/bytes, or timestampless inputs return None."""
    assert format_climate_csv(run_payload) is None


@pytest.mark.parametrize(
    ("raw_text", "expected"),
    [
        ("", ""),
        ("°C", "°C"),
        ("%", "%"),
        ("mol/m²/d", "mol/m²/d"),
        ("   ", "   "),
        ("  °C", "  °C"),
        ("'=CMD()", "'=CMD()"),
        ("=CMD()", "'=CMD()"),
        ("+1+1", "'+1+1"),
        ("-1+1", "'-1+1"),
        ("@SUM(A1:A2)", "'@SUM(A1:A2)"),
        ("\t=1+1", "'\t=1+1"),
        ("\tfoo", "'\tfoo"),
        ("\r=1+1", "'\r=1+1"),
        ("\rfoo", "'\rfoo"),
        ("\n=1+1", "'\n=1+1"),
        ("\nfoo", "'\nfoo"),
        (" =cmd|' /C calc'!A0", "' =cmd|' /C calc'!A0"),
        ("   +2+2", "'   +2+2"),
        ("  -3+3", "'  -3+3"),
        ("  @HYPERLINK(1)", "'  @HYPERLINK(1)"),
        ("\u00a0=1+1", "'\u00a0=1+1"),
        ("\v=1+1", "'\v=1+1"),
        (" \t=1+1", "' \t=1+1"),
    ],
)
def test_sanitize_csv_text_neutralizes_owasp_triggers(raw_text: str, expected: str) -> None:
    """All OWASP formula prefixes and whitespace-padded triggers are neutralized idempotently."""
    sanitized = _sanitize_csv_text(raw_text)
    assert sanitized == expected
    assert _sanitize_csv_text(sanitized) == sanitized


def test_format_climate_csv_sanitizes_all_free_text_columns() -> None:
    """Formula triggers in metric, unit, period, and unparsed timestamp/local_date are neutralized."""
    run: dict[str, object] = {
        "statistics": {
            "=METRIC_FORMULA()": {
                "unit": " =cmd|' /C calc'!A0",
                "hourly": [
                    {
                        "t": "2026-07-01T00:00:00+00:00",
                        "period": "\t=1+1",
                        "mean": 24.0,
                    },
                    {
                        "t": "=CMD()|' /C calc'!A0",
                        "period": " +day",
                        "mean": 25.0,
                    },
                    {
                        "t": "  -bad-timestamp  ",
                        "period": "\nnight",
                        "mean": 26.0,
                    },
                ],
            },
            " +spaced_metric": {
                "unit": "\r\n=SUM(A1)",
                "hourly": [
                    {
                        "t": "@BAD_TS",
                        "period": True,
                        "mean": 10.0,
                    }
                ],
            },
            "clean_metric": {
                "unit": 123,
                "hourly": [
                    {
                        "t": "2026-07-01T01:00:00+00:00",
                        "period": 999,
                        "mean": 20.0,
                    }
                ],
            },
        }
    }

    csv_text = format_climate_csv(run)
    assert csv_text is not None
    headers, rows = _parse_csv(csv_text)
    assert headers == EXPECTED_HEADERS
    assert len(rows) == 5

    # Parsed rows come first in chronological order.
    assert rows[0]["timestamp_utc"] == "2026-07-01T00:00:00+00:00"
    assert rows[0]["local_date"] == "2026-07-01"
    assert rows[0]["metric"] == "'=METRIC_FORMULA()"
    assert rows[0]["unit"] == "' =cmd|' /C calc'!A0"
    assert rows[0]["period"] == "'\t=1+1"

    assert rows[1]["timestamp_utc"] == "2026-07-01T01:00:00+00:00"
    assert rows[1]["metric"] == "clean_metric"
    assert rows[1]["unit"] == ""
    assert rows[1]["period"] == ""

    # Unparsed rows follow, with both timestamp_utc and local_date neutralized.
    by_ts = {row["timestamp_utc"]: row for row in rows[2:]}
    assert by_ts["'=CMD()|' /C calc'!A0"]["local_date"] == "'=CMD()|' /"
    assert by_ts["'=CMD()|' /C calc'!A0"]["period"] == "' +day"
    assert by_ts["'-bad-timestamp"]["local_date"] == "'-bad-times"
    assert by_ts["'-bad-timestamp"]["period"] == "'\nnight"
    assert by_ts["'@BAD_TS"]["local_date"] == "'@BAD_TS"
    assert by_ts["'@BAD_TS"]["metric"] == "' +spaced_metric"
    assert by_ts["'@BAD_TS"]["unit"] == "'\r\n=SUM(A1)"
    assert by_ts["'@BAD_TS"]["period"] == ""


def test_format_climate_csv_numeric_guards_and_negative_values() -> None:
    """Numeric columns keep valid negative numbers while stripping bool, NaN, Inf, -0.0, and strings."""
    run: dict[str, object] = {
        "statistics": {
            "delta_temp": {
                "unit": "°C",
                "hourly": [
                    {
                        "t": "2026-07-01T00:00:00+00:00",
                        "period": "night",
                        "min": -1.5,
                        "mean": -0.25,
                        "max": -5,
                        "change": -12.3,
                    },
                    {
                        "t": "2026-07-01T01:00:00+00:00",
                        "period": "night",
                        "min": 0,
                        "mean": 0.0,
                        "max": -0.0,
                        "change": 24.5,
                    },
                    {
                        "t": "2026-07-01T02:00:00+00:00",
                        "period": "night",
                        "min": True,
                        "mean": False,
                        "max": float("nan"),
                        "change": float("inf"),
                    },
                    {
                        "t": "2026-07-01T03:00:00+00:00",
                        "period": "night",
                        "min": float("-inf"),
                        "mean": 10**400,
                        "max": "=CMD()",
                        "change": "nan",
                    },
                    {
                        "t": "2026-07-01T04:00:00+00:00",
                        "period": "night",
                        "min": "True",
                        "mean": "24.5",
                        "max": {"bad": 1},
                        "change": None,
                    },
                    {
                        "t": "2026-07-01T05:00:00+00:00",
                        "period": "day",
                        "min": _HostileInt(5),
                        "mean": _HostileFloat(-1.5),
                        "max": _HostileFloat(-0.0),
                        "change": _HostileInt(-2),
                    },
                ],
            }
        }
    }

    csv_text = format_climate_csv(run)
    assert csv_text is not None
    _, rows = _parse_csv(csv_text)
    assert len(rows) == 6

    # Legitimate negative telemetry readings remain unquoted numeric strings.
    assert (rows[0]["min"], rows[0]["mean"], rows[0]["max"], rows[0]["change"]) == (
        "-1.5",
        "-0.25",
        "-5",
        "-12.3",
    )
    # Integer zero stays "0", float -0.0 normalizes to "0.0".
    assert (rows[1]["min"], rows[1]["mean"], rows[1]["max"], rows[1]["change"]) == (
        "0",
        "0.0",
        "0.0",
        "24.5",
    )
    # Booleans, NaN, +/-Inf, huge ints, strings, dicts, and None render as empty cells.
    for idx in (2, 3, 4):
        assert (rows[idx]["min"], rows[idx]["mean"], rows[idx]["max"], rows[idx]["change"]) == (
            "",
            "",
            "",
            "",
        )
    # Hostile int/float subclasses coerce cleanly to base numeric text.
    assert (rows[5]["min"], rows[5]["mean"], rows[5]["max"], rows[5]["change"]) == (
        "5",
        "-1.5",
        "0.0",
        "-2",
    )


def test_format_climate_csv_timezone_dst_and_overflow_protection() -> None:
    """Timestamps convert to local dates across DST and guard against datetime min/max overflows."""
    berlin = ZoneInfo("Europe/Berlin")
    new_york = ZoneInfo("America/New_York")

    run_dst: dict[str, object] = {
        "statistics": {
            "canopy_temperature": {
                "unit": "°C",
                "hourly": [
                    # CET (UTC+1): 23:30 UTC -> next local day 00:30 CET.
                    {"t": "2026-03-28T23:30:00+00:00", "period": "night", "mean": 20.0},
                    # CEST (UTC+2, post spring-forward): 22:30 UTC -> next local day 00:30 CEST.
                    {"t": "2026-03-29T22:30:00+00:00", "period": "night", "mean": 20.5},
                    # CET (UTC+1, post fall-back): 22:30 UTC -> same local day 23:30 CET.
                    {"t": "2026-10-25T22:30:00+00:00", "period": "night", "mean": 19.5},
                    # Naive + whitespace + Z normalization.
                    {"t": "  2026-07-01T23:00:00  ", "period": "night", "mean": 21.0},
                    {"t": " 2026-07-02T02:00:00Z ", "period": "night", "mean": 21.5},
                ],
            }
        }
    }

    berlin_csv = format_climate_csv(run_dst, local_tz=berlin)
    assert berlin_csv is not None
    _, berlin_rows = _parse_csv(berlin_csv)
    assert [(r["timestamp_utc"], r["local_date"]) for r in berlin_rows] == [
        ("2026-03-28T23:30:00+00:00", "2026-03-29"),
        ("2026-03-29T22:30:00+00:00", "2026-03-30"),
        ("2026-07-01T23:00:00+00:00", "2026-07-02"),
        ("2026-07-02T02:00:00+00:00", "2026-07-02"),
        ("2026-10-25T22:30:00+00:00", "2026-10-25"),
    ]

    ny_csv = format_climate_csv(run_dst, local_tz=new_york)
    assert ny_csv is not None
    _, ny_rows = _parse_csv(ny_csv)
    # 2026-07-02T02:00:00Z is 2026-07-01T22:00:00-04:00 in New York.
    assert ny_rows[3]["local_date"] == "2026-07-01"

    # Overflow protection near datetime.min (negative offset) and datetime.max (positive offset),
    # plus iso_to_dt OverflowError when offset pushes past datetime.min/max into UTC.
    min_run: dict[str, object] = {
        "statistics": {
            "temp": {
                "unit": "°C",
                "hourly": [
                    {"t": "0001-01-01T00:00:00+00:00", "mean": 1.0},
                    {"t": "0001-01-01T00:00:00+02:00", "mean": 2.0},
                ],
            }
        }
    }
    min_csv = format_climate_csv(min_run, local_tz=timezone(timedelta(hours=-5)))
    assert min_csv is not None
    _, min_rows = _parse_csv(min_csv)
    assert [(r["timestamp_utc"], r["local_date"], r["mean"]) for r in min_rows] == [
        ("0001-01-01T00:00:00+00:00", "0001-01-01", "1.0"),
        ("0001-01-01T00:00:00+02:00", "0001-01-01", "2.0"),
    ]

    max_run: dict[str, object] = {
        "statistics": {
            "temp": {
                "unit": "°C",
                "hourly": [
                    {"t": "9999-12-31T23:00:00+00:00", "mean": 3.0},
                    {"t": "9999-12-31T23:00:00-02:00", "mean": 4.0},
                ],
            }
        }
    }
    max_csv = format_climate_csv(max_run, local_tz=timezone(timedelta(hours=5)))
    assert max_csv is not None
    _, max_rows = _parse_csv(max_csv)
    assert [(r["timestamp_utc"], r["local_date"], r["mean"]) for r in max_rows] == [
        ("9999-12-31T23:00:00+00:00", "9999-12-31", "3.0"),
        ("9999-12-31T23:00:00-02:00", "9999-12-31", "4.0"),
    ]

    # Null-offset tzinfo raises ValueError in astimezone; falls back to UTC date cleanly.
    null_tz_csv = format_climate_csv(
        {"statistics": {"temp": {"hourly": [{"t": "2026-07-01T12:00:00+00:00", "mean": 22.0}]}}},
        local_tz=_NullOffsetTz(),
    )
    assert null_tz_csv is not None
    _, null_tz_rows = _parse_csv(null_tz_csv)
    assert null_tz_rows[0]["local_date"] == "2026-07-01"


def test_format_climate_csv_chronological_sort_with_mixed_offsets_and_quoting() -> None:
    """Rows sort chronologically by parsed UTC instant, then metric, with unparsed rows last."""
    run: dict[str, object] = {
        "statistics": {
            "canopy_temperature": {
                "unit": '°C, "sensor"',
                "hourly": [
                    # 01:30 UTC (lexicographically earliest raw string due to 2026-06-30!).
                    {"t": "2026-06-30T23:30:00-02:00", "period": "night", "mean": 23.0},
                    # 01:00 UTC.
                    {"t": "2026-07-01T01:00:00+00:00", "period": "night", "mean": 22.0},
                    # 00:00 UTC (lexicographically latest raw string due to T02:00!).
                    {"t": "2026-07-01T02:00:00+02:00", "period": "night", "mean": 20.0},
                    # 00:00:00.500000 UTC (half second after 00:00 UTC).
                    {"t": "2026-07-01T00:00:00.500000Z", "period": "night", "mean": 20.5},
                    # Unparsed rows sort deterministically after all parsed rows.
                    {"t": "unparsed-z", "period": "night", "mean": 99.0},
                    {"t": "unparsed-a", "period": "night", "mean": 98.0},
                ],
            },
            "canopy_humidity": {
                "unit": "%",
                "hourly": [
                    # Same instant (00:00 UTC) as canopy_temperature -> sorted alphabetically first.
                    {"t": "2026-07-01T00:00:00Z", "period": "night", "mean": 55.0},
                ],
            },
        }
    }

    csv_text = format_climate_csv(run, local_tz=UTC)
    assert csv_text is not None
    # Consistent LF-only line endings.
    assert "\r\n" not in csv_text
    assert csv_text.endswith("\n")

    headers, rows = _parse_csv(csv_text)
    assert headers == EXPECTED_HEADERS
    assert [(r["timestamp_utc"], r["metric"], r["mean"]) for r in rows] == [
        ("2026-07-01T00:00:00+00:00", "canopy_humidity", "55.0"),
        ("2026-07-01T00:00:00+00:00", "canopy_temperature", "20.0"),
        ("2026-07-01T00:00:00.500000+00:00", "canopy_temperature", "20.5"),
        ("2026-07-01T01:00:00+00:00", "canopy_temperature", "22.0"),
        ("2026-07-01T01:30:00+00:00", "canopy_temperature", "23.0"),
        ("unparsed-a", "canopy_temperature", "98.0"),
        ("unparsed-z", "canopy_temperature", "99.0"),
    ]
    # RFC 4180 quoting preserves commas and embedded double quotes on round-trip.
    assert rows[1]["unit"] == '°C, "sensor"'
