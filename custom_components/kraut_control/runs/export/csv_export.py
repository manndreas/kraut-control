"""Tidy UTF-8 CSV serialization for hourly run climate telemetry."""

from __future__ import annotations

import csv
import io
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, tzinfo
from operator import itemgetter
from typing import Final, TypeIs

from ...coercion import is_finite_number, iso_to_dt, opt_str
from ..export_schema import ExportRun

__all__ = ["format_climate_csv"]

_CSV_HEADER: Final[tuple[str, ...]] = (
    "timestamp_utc",
    "local_date",
    "period",
    "metric",
    "unit",
    "min",
    "mean",
    "max",
    "change",
)
_CSV_FORMULA_TRIGGERS: Final[frozenset[str]] = frozenset({"=", "+", "-", "@"})
_CSV_DANGEROUS_LEADING_CHARS: Final[frozenset[str]] = _CSV_FORMULA_TRIGGERS | frozenset(
    {"\t", "\r", "\n"}
)
_UNPARSED_SORT_SENTINEL: Final[datetime] = datetime.min.replace(tzinfo=UTC)

type _CsvRow = tuple[str, str, str, str, str, str, str, str, str]
type _SortableCsvRecord = tuple[tuple[int, datetime, str, str], _CsvRow]


def _sanitize_csv_text(value: str) -> str:
    """Neutralize spreadsheet formula triggers in free-text CSV cells."""
    if not value:
        return value
    # Guard against OWASP CSV injection (leading =/+/-/@/tab/CR/LF or whitespace before =/+/-/@).
    if value[0] in _CSV_DANGEROUS_LEADING_CHARS:
        return f"'{value}"
    stripped = value.lstrip()
    if stripped and stripped[0] in _CSV_FORMULA_TRIGGERS:
        return f"'{value}"
    return value


def _format_csv_text(value: object) -> str:
    """Coerce an optional string CSV cell and neutralize formula triggers."""
    if not isinstance(value, str):
        return ""
    return _sanitize_csv_text(value)


def _format_csv_number(value: object) -> str:
    """Format a finite numeric cell, returning ``""`` for missing, bool, or non-finite values."""
    if not is_finite_number(value):
        return ""
    if isinstance(value, int):
        return str(int(value))
    num = float(value)
    # Normalize IEEE-754 negative zero (-0.0) so CSV output never emits "-0.0".
    return "0.0" if num == 0.0 else str(num)


def _is_hourly_sequence(value: object) -> TypeIs[Sequence[object]]:
    """Return True for a non-empty sequence excluding string and bytes objects."""
    return (
        isinstance(value, Sequence)
        and not isinstance(value, (str, bytes, bytearray))
        and bool(value)
    )


def _parse_utc_timestamp(ts_str: str) -> datetime | None:
    """Parse an ISO-8601 timestamp into UTC, returning ``None`` on invalid or overflowing input."""
    try:
        return iso_to_dt(ts_str)
    except OverflowError:
        # iso_to_dt converts offsets via astimezone(UTC), which overflows near datetime.min/max.
        return None


def _format_local_date(parsed_ts: datetime, local_tz: tzinfo) -> str:
    """Convert a UTC timestamp to a local ISO date, falling back to UTC date on overflow."""
    try:
        return parsed_ts.astimezone(local_tz).date().isoformat()
    except OverflowError, ValueError:
        # astimezone overflows near datetime.min/max and raises ValueError for null-offset tzinfo.
        return parsed_ts.date().isoformat()


def _build_hourly_record(
    row: Mapping[str, object],
    *,
    metric_str: str,
    unit_str: str,
    local_tz: tzinfo,
) -> _SortableCsvRecord | None:
    """Build a sortable CSV row from one hourly bucket, or ``None`` if timestamp is missing."""
    ts_str = opt_str(row.get("t"))
    if ts_str is None:
        return None
    parsed_ts = _parse_utc_timestamp(ts_str)
    if parsed_ts is not None:
        timestamp_cell = parsed_ts.isoformat()
        local_date = _format_local_date(parsed_ts, local_tz)
        sort_key = (0, parsed_ts, metric_str, timestamp_cell)
    else:
        timestamp_cell = _sanitize_csv_text(ts_str)
        local_date = _sanitize_csv_text(ts_str[:10])
        sort_key = (1, _UNPARSED_SORT_SENTINEL, timestamp_cell, metric_str)
    csv_row: _CsvRow = (
        timestamp_cell,
        local_date,
        _format_csv_text(row.get("period")),
        metric_str,
        unit_str,
        _format_csv_number(row.get("min")),
        _format_csv_number(row.get("mean")),
        _format_csv_number(row.get("max")),
        _format_csv_number(row.get("change")),
    )
    return sort_key, csv_row


def format_climate_csv(
    run: ExportRun | Mapping[str, object],
    *,
    local_tz: tzinfo = UTC,
) -> str | None:
    """Render tidy UTF-8 hourly climate CSV for one run, or ``None`` if no hourly series exist."""
    stats = run.get("statistics")
    if not isinstance(stats, Mapping):
        return None
    records: list[_SortableCsvRecord] = []
    for metric_key, summary in stats.items():
        if not isinstance(summary, Mapping):
            continue
        hourly = summary.get("hourly")
        if not _is_hourly_sequence(hourly):
            continue
        metric_str = _sanitize_csv_text(str(metric_key))
        unit_str = _format_csv_text(summary.get("unit"))
        for row in hourly:
            if not isinstance(row, Mapping):
                continue
            record = _build_hourly_record(
                row,
                metric_str=metric_str,
                unit_str=unit_str,
                local_tz=local_tz,
            )
            if record is not None:
                records.append(record)
    if not records:
        return None
    records.sort(key=itemgetter(0))
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(_CSV_HEADER)
    writer.writerows(row for _, row in records)
    return buf.getvalue()
