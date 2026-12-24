"""Tidy UTF-8 CSV serialization for hourly run climate telemetry."""

from __future__ import annotations

import csv
import io
from collections.abc import Mapping, Sequence
from datetime import UTC, tzinfo
from typing import Any, Final

from ...coercion import iso_to_dt
from ..export_schema import ExportRun

_CSV_FORMULA_PREFIXES: Final = ("=", "+", "-", "@")


def _sanitize_csv_text(value: str) -> str:
    # Neutralize spreadsheet formula prefixes (=, +, -, @) in free-text cells like sensor units.
    if value and value[0] in _CSV_FORMULA_PREFIXES:
        return f"'{value}"
    return value


def format_climate_csv(
    run: ExportRun | Mapping[str, Any],
    *,
    local_tz: tzinfo = UTC,
) -> str | None:
    """Render tidy UTF-8 hourly climate CSV for one run, or ``None`` if no hourly series exist."""
    stats = run.get("statistics")
    if not isinstance(stats, Mapping):
        return None
    records: list[tuple[str, str, str, str, str, str, str, str, str]] = []
    for metric_key, summary in stats.items():
        if not isinstance(summary, Mapping):
            continue
        hourly = summary.get("hourly")
        if not isinstance(hourly, Sequence) or not hourly:
            continue
        unit_str = _sanitize_csv_text(str(summary.get("unit") or ""))
        for row in hourly:
            if not isinstance(row, Mapping):
                continue
            ts_str = str(row.get("t") or "")
            if not ts_str:
                continue
            parsed_ts = iso_to_dt(ts_str)
            local_date = (
                parsed_ts.astimezone(local_tz).date().isoformat()
                if parsed_ts is not None
                else ts_str[:10]
            )
            records.append(
                (
                    ts_str,
                    local_date,
                    str(row.get("period") or ""),
                    str(metric_key),
                    unit_str,
                    "" if row.get("min") is None else str(row["min"]),
                    "" if row.get("mean") is None else str(row["mean"]),
                    "" if row.get("max") is None else str(row["max"]),
                    "" if row.get("change") is None else str(row["change"]),
                )
            )
    if not records:
        return None
    records.sort(key=lambda item: (item[0], item[3]))
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(
        ["timestamp_utc", "local_date", "period", "metric", "unit", "min", "mean", "max", "change"]
    )
    writer.writerows(records)
    return buf.getvalue()
