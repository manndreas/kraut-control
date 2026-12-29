"""Tests for climate time series in grow reports: engine, export, CSV, ZIP, service."""

from __future__ import annotations

import csv
import errno
import io
import json
import math
import sys
import zipfile
from collections.abc import Mapping
from dataclasses import replace as dc_replace
from datetime import UTC, datetime, time, timedelta, tzinfo
from pathlib import Path
from types import MappingProxyType
from unittest.mock import AsyncMock, MagicMock, patch
from zoneinfo import ZoneInfo

import pytest
from aiohttp import web
from aiohttp.test_utils import make_mocked_request
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.http import KEY_HASS
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import ATTR_ENTITY_ID
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_RECIPE_NAME,
    DOMAIN,
    EXPORT_DIR_NAME,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_START_NEW_RUN,
    SNAPSHOTS_SUBDIR_NAME,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine import (
    GeneticsType,
    GrowthPhase,
)
from custom_components.kraut_control.engine.climate_series import (
    HourlyMetricSample,
    PhasePhotoperiodWindow,
    _aggregate_samples,
    _select_phase_window,
    aggregate_day_night_series,
    classify_bucket_light_period,
    compute_series_coverage_pct,
    render_unicode_sparkline,
    resolve_phase_photoperiod_hours,
)
from custom_components.kraut_control.frontend.export_zip_view import (
    KrautControlExportZipView,
    _write_export_zip_to_tempfile,
)
from custom_components.kraut_control.persistence import PhaseRecord
from custom_components.kraut_control.runs.export import (
    RUN_SELECTION_ALL,
    RUN_SELECTION_CURRENT,
    async_build_growbox_export,
    build_ai_export_view,
    format_climate_csv,
    format_export_markdown,
)
from custom_components.kraut_control.runs.export.markdown import _fmt_signed_delta
from custom_components.kraut_control.runs.export.statistics import (
    _async_query_period_statistics,
    _build_daily_metric_statistics,
    _build_hourly_metric_statistics,
    build_run_phase_windows,
    build_statistics_warning,
    resolve_entry_lights_on_time,
)
from custom_components.kraut_control.runs.export.writer import _write_unique_text_file
from custom_components.kraut_control.runs.journal import parse_stat_start_utc
from custom_components.kraut_control.runs.snapshots import build_timelapse_gif
from tools.generate_export_schema import OUTPUT_PATH

from ._helpers import create_tent, invoke_zip_view, make_growbox_entry, status_entity_id
from .test_export_schema import _assert_payload_matches_typeddicts, _validate_against_schema


class _NullOffsetTz(tzinfo):
    """Minimal tzinfo returning ``None`` offsets to test ``astimezone`` ValueError fallback."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return "NULL"


def _make_recorder_mock(
    *,
    return_value: object = None,
    side_effect: object = None,
) -> MagicMock:
    """Create a Recorder instance stub with an ``AsyncMock`` executor job method."""
    fake_rec = MagicMock()
    if side_effect is not None:
        fake_rec.async_add_executor_job = AsyncMock(side_effect=side_effect)
    else:
        fake_rec.async_add_executor_job = AsyncMock(return_value=return_value)
    return fake_rec


def _require_mapping(value: object) -> Mapping[str, object]:
    """Assert ``value`` is a ``Mapping`` and narrow its type for strict assertions."""
    assert isinstance(value, Mapping), f"Expected mapping, got {type(value).__name__}: {value!r}"
    return value


def _require_list(value: object) -> list[object]:
    """Assert ``value`` is a ``list`` and narrow its type for strict assertions."""
    assert isinstance(value, list), f"Expected list, got {type(value).__name__}: {value!r}"
    return value


def test_engine_photoperiod_resolution_and_day_night_classification_dst_safe() -> None:
    """Verify pure day/night bucket classification across phases, recipes, and DST shifts."""
    assert resolve_phase_photoperiod_hours(GrowthPhase.EARLY_VEG) == (18.0, False)
    assert resolve_phase_photoperiod_hours(GrowthPhase.EARLY_FLOWER) == (12.0, False)
    assert resolve_phase_photoperiod_hours(GrowthPhase.DRYING) == (0.0, True)
    assert resolve_phase_photoperiod_hours(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=20.0,
    ) == (20.0, False)
    assert resolve_phase_photoperiod_hours(
        GrowthPhase.EARLY_FLOWER,
        hours_on_override=14.0,
    ) == (14.0, False)

    berlin = ZoneInfo("Europe/Berlin")
    veg_start = datetime(2026, 3, 28, 0, 0, tzinfo=UTC)
    flower_start = datetime(2026, 3, 30, 0, 0, tzinfo=UTC)
    dry_start = datetime(2026, 10, 26, 0, 0, tzinfo=UTC)
    windows = [
        PhasePhotoperiodWindow(GrowthPhase.EARLY_VEG, veg_start, flower_start, 18.0, False),
        PhasePhotoperiodWindow(GrowthPhase.EARLY_FLOWER, flower_start, dry_start, 12.0, False),
        PhasePhotoperiodWindow(GrowthPhase.DRYING, dry_start, None, 0.0, True),
    ]

    # Spring-forward day (2026-03-29 in Europe/Berlin, 23h local day):
    # lights_on = 06:00 CEST (= 04:00 UTC), 18h on -> lights off at 22:00 UTC (= 00:00+1d CEST).
    assert (
        classify_bucket_light_period(
            datetime(2026, 3, 29, 3, 0, tzinfo=UTC),
            lights_on_time=time(6, 0),
            tz=berlin,
            phase_windows=windows,
        )
        == "night"
    )
    assert (
        classify_bucket_light_period(
            datetime(2026, 3, 29, 4, 0, tzinfo=UTC),
            lights_on_time=time(6, 0),
            tz=berlin,
            phase_windows=windows,
        )
        == "day"
    )
    assert (
        classify_bucket_light_period(
            datetime(2026, 3, 29, 21, 0, tzinfo=UTC),
            lights_on_time=time(6, 0),
            tz=berlin,
            phase_windows=windows,
        )
        == "day"
    )
    assert (
        classify_bucket_light_period(
            datetime(2026, 3, 29, 22, 0, tzinfo=UTC),
            lights_on_time=time(6, 0),
            tz=berlin,
            phase_windows=windows,
        )
        == "night"
    )

    # Fall-back day (2026-10-25 in Europe/Berlin, 25h local day) during 12/12 flower:
    # lights_on = 06:00 CET (= 05:00 UTC), 12h on -> off at 17:00 UTC (= 18:00 CET).
    assert (
        classify_bucket_light_period(
            datetime(2026, 10, 25, 5, 0, tzinfo=UTC),
            lights_on_time=time(6, 0),
            tz=berlin,
            phase_windows=windows,
        )
        == "day"
    )
    assert (
        classify_bucket_light_period(
            datetime(2026, 10, 25, 17, 0, tzinfo=UTC),
            lights_on_time=time(6, 0),
            tz=berlin,
            phase_windows=windows,
        )
        == "night"
    )

    # Drying phase locks light off (0/24).
    assert (
        classify_bucket_light_period(
            datetime(2026, 10, 26, 10, 0, tzinfo=UTC),
            lights_on_time=time(6, 0),
            tz=berlin,
            phase_windows=windows,
        )
        == "night"
    )

    # Majority-of-hour midpoint check + naive datetime + before-first-window & empty-windows fallback.
    assert (
        classify_bucket_light_period(
            datetime(2026, 3, 27, 6, 0),  # naive -> UTC, before veg_start -> first window
            lights_on_time=time(6, 45),
            tz=UTC,
            phase_windows=windows,
        )
        == "night"
    )
    assert (
        classify_bucket_light_period(
            datetime(2026, 3, 27, 6, 0, tzinfo=UTC),
            lights_on_time=time(6, 30),
            tz=UTC,
            phase_windows=windows,
        )
        == "day"
    )
    assert (
        classify_bucket_light_period(
            datetime(2026, 3, 27, 7, 0, tzinfo=UTC),
            lights_on_time=time(6, 45),
            tz=UTC,
            phase_windows=(),
            fallback_hours_on=12.0,
        )
        == "day"
    )
    # Timestamp after a closed window falls back to the last started window.
    closed_windows = [
        PhasePhotoperiodWindow(GrowthPhase.DRYING, veg_start, flower_start, 0.0, True)
    ]
    assert (
        classify_bucket_light_period(
            datetime(2026, 4, 1, 12, 0, tzinfo=UTC),
            lights_on_time=time(6, 0),
            tz=UTC,
            phase_windows=closed_windows,
        )
        == "night"
    )


def test_engine_day_night_aggregation_coverage_and_sparkline() -> None:
    """Verify pure day/night aggregation, coverage clamping, and Unicode sparklines."""
    # Pass out-of-order dates to confirm daily_splits always emit chronologically.
    samples = [
        HourlyMetricSample(
            start_utc=datetime(2026, 7, 2, 22, 0, tzinfo=UTC),
            local_date="2026-07-02",
            period="night",
            min_val=19.5,
            mean_val=20.0,
            max_val=21.0,
        ),
        HourlyMetricSample(
            start_utc=datetime(2026, 7, 1, 6, 0, tzinfo=UTC),
            local_date="2026-07-01",
            period="day",
            min_val=24.0,
            mean_val=25.0,
            max_val=26.0,
        ),
        HourlyMetricSample(
            start_utc=datetime(2026, 7, 1, 7, 0, tzinfo=UTC),
            local_date="2026-07-01",
            period="day",
            min_val=24.5,
            mean_val=26.0,
            max_val=27.0,
        ),
        HourlyMetricSample(
            start_utc=datetime(2026, 7, 1, 22, 0, tzinfo=UTC),
            local_date="2026-07-01",
            period="night",
            min_val=20.0,
            mean_val=21.0,
            max_val=22.0,
        ),
    ]
    daily_splits, summary = aggregate_day_night_series(samples)
    assert [split.date for split in daily_splits] == ["2026-07-01", "2026-07-02"]
    assert daily_splits[0].day is not None
    assert daily_splits[0].day.min_val == 24.0
    assert daily_splits[0].day.mean_val == 25.5
    assert daily_splits[0].day.max_val == 27.0
    assert daily_splits[0].day.samples == 2
    assert daily_splits[0].night is not None
    assert daily_splits[0].night.min_val == 20.0
    assert daily_splits[0].night.mean_val == 21.0
    assert daily_splits[0].night.max_val == 22.0
    assert daily_splits[0].night.samples == 1
    assert daily_splits[1].day is None
    assert daily_splits[1].night is not None
    assert daily_splits[1].night.mean_val == 20.0
    assert summary.day_min == 24.0
    assert summary.day_mean == 25.5
    assert summary.day_max == 27.0
    assert summary.day_samples == 2
    assert summary.night_min == 19.5
    assert summary.night_mean == 20.5
    assert summary.night_max == 22.0
    assert summary.night_samples == 2
    assert summary.day_night_delta == 5.0

    # Day sample lacking mean_val still counts samples but leaves day_night_delta as None.
    no_mean_day = [
        HourlyMetricSample(
            start_utc=datetime(2026, 7, 1, 8, 0, tzinfo=UTC),
            local_date="2026-07-01",
            period="day",
            min_val=23.0,
            mean_val=None,
            max_val=25.0,
        ),
        HourlyMetricSample(
            start_utc=datetime(2026, 7, 1, 22, 0, tzinfo=UTC),
            local_date="2026-07-01",
            period="night",
            min_val=20.0,
            mean_val=21.0,
            max_val=22.0,
        ),
    ]
    _, no_mean_summary = aggregate_day_night_series(no_mean_day)
    assert no_mean_summary.day_samples == 1
    assert no_mean_summary.day_mean is None
    assert no_mean_summary.day_night_delta is None

    # Empty samples -> all None / 0.
    empty_splits, empty_summary = aggregate_day_night_series([])
    assert empty_splits == []
    assert empty_summary.day_night_delta is None
    assert empty_summary.day_samples == 0
    assert empty_summary.night_samples == 0

    # Coverage calculation edge cases.
    t0 = datetime(2026, 7, 1, 0, 0, tzinfo=UTC)
    assert (
        compute_series_coverage_pct(
            observed_samples=24, start_utc=t0, end_utc=t0 + timedelta(hours=24), resolution="hour"
        )
        == 100.0
    )
    assert (
        compute_series_coverage_pct(
            observed_samples=12, start_utc=t0, end_utc=t0 + timedelta(hours=24), resolution="hour"
        )
        == 50.0
    )
    assert (
        compute_series_coverage_pct(
            observed_samples=1, start_utc=t0, end_utc=t0 + timedelta(minutes=10), resolution="hour"
        )
        == 100.0
    )
    assert (
        compute_series_coverage_pct(
            observed_samples=99, start_utc=t0, end_utc=t0 + timedelta(days=2), resolution="day"
        )
        == 100.0
    )
    assert (
        compute_series_coverage_pct(
            observed_samples=0, start_utc=t0, end_utc=t0 + timedelta(days=2), resolution="day"
        )
        == 0.0
    )
    assert (
        compute_series_coverage_pct(observed_samples=5, start_utc=t0, end_utc=t0, resolution="hour")
        == 0.0
    )

    # Sparklines: ramp, flat, downsampled, and degenerate inputs.
    assert render_unicode_sparkline([0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0]) == "▁▂▃▄▅▆▇█"
    assert render_unicode_sparkline([24.0, 24.0, 24.0, 24.0]) == "▄▄▄▄"
    down = render_unicode_sparkline([float(i) for i in range(120)], max_width=24)
    assert len(down) == 24
    assert down[0] == "▁"
    assert down[-1] == "█"
    assert render_unicode_sparkline([24.0]) == ""
    assert render_unicode_sparkline([None, float("nan")]) == ""
    assert render_unicode_sparkline([1.0, 2.0], max_width=1) == ""


async def test_hourly_export_schema_csv_markdown_and_ai_view(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify hourly LTS export, day/night splits, CSV, Markdown sparklines, and AI strip."""
    hass.config.config_dir = str(tmp_path)
    schema = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    entry = await create_tent(hass, "Series Tent")
    coord = entry.runtime_data.coordinator

    # Attach a custom phase recipe subentry to test recipe photoperiod override lookup.
    recipe_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="Custom 14h Flower",
        unique_id=None,
        data=MappingProxyType(
            {
                CONF_RECIPE_NAME: "Custom 14h Flower",
                CONF_BASE_PHASE: GrowthPhase.EARLY_FLOWER.value,
                CONF_PHOTOPERIOD_HOURS_ON: 14.0,
            }
        ),
    )
    hass.config_entries.async_add_subentry(entry, recipe_sub)

    start = datetime(2026, 7, 1, 0, 0, tzinfo=UTC)
    end = start + timedelta(hours=24)
    coord.stored_state.counters = dc_replace(
        coord.stored_state.counters,
        run_started_at=start,
        phase_started_at=start,
    )
    coord.stored_state.current_run_phase_history = [
        PhaseRecord(
            phase=GrowthPhase.EARLY_FLOWER.value,
            started_at=start,
            custom_recipe_name="Custom 14h Flower",
        )
    ]

    # Build 24 hourly rows for canopy_temperature & canopy_humidity (plus 1 malformed start row).
    temp_rows: list[dict[str, object]] = [{"start": "bad-ts", "mean": 99.0}]
    rh_rows: list[dict[str, object]] = []
    for hour in range(24):
        ts_dt = start + timedelta(hours=hour)
        is_day = 6 <= hour < 20  # 14h recipe starting at 06:00 UTC
        temp_val = 25.0 if is_day else 21.0
        rh_val = 50.0 if is_day else 60.0
        # Mix float epoch and datetime start values to test both HA Recorder formats.
        start_val: float | datetime = (
            ts_dt.timestamp() if hour % 2 == 0 else ts_dt.replace(tzinfo=None)
        )
        temp_rows.append(
            {
                "start": start_val,
                "min": temp_val - 0.5,
                "mean": temp_val,
                "max": temp_val + 0.5,
                "change": 0.1,
            }
        )
        rh_rows.append(
            {
                "start": ts_dt.timestamp(),
                "min": rh_val - 2.0,
                "mean": rh_val,
                "max": rh_val + 2.0,
            }
        )

    fake_rec = _make_recorder_mock(
        return_value={
            "sensor.series_tent_canopy_temperature": temp_rows,
            "sensor.series_tent_canopy_humidity": rh_rows,
        }
    )

    with (
        patch("homeassistant.components.recorder.get_instance", return_value=fake_rec),
        patch(
            "custom_components.kraut_control.runs.export.builder.dt_util.get_default_time_zone",
            return_value=UTC,
        ),
    ):
        payload = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            statistics_resolution="hour",
            include_timelapse=False,
            now_utc=end,
        )

    assert payload["statistics_available"] is True
    assert payload["statistics_source"] == "recorder_lts"
    assert payload["statistics_resolution"] == "hour"
    # Other tent sensors were omitted -> honest missing-sensor warning (high coverage on present).
    stats_warning = payload.get("statistics_warning")
    assert isinstance(stats_warning, str)
    assert "No Long-Term Statistics found for:" in stats_warning

    temp_stat = payload["runs"][0]["statistics"]["canopy_temperature"]
    assert temp_stat["samples"] == 24
    assert temp_stat["coverage_pct"] == 100.0
    assert len(temp_stat["daily"]) == 1
    assert len(temp_stat["hourly"]) == 24
    assert temp_stat["day_night_summary"]["day_samples"] == 14
    assert temp_stat["day_night_summary"]["night_samples"] == 10
    assert temp_stat["day_night_summary"]["day_mean"] == 25.0
    assert temp_stat["day_night_summary"]["night_mean"] == 21.0
    assert temp_stat["day_night_summary"]["day_night_delta"] == 4.0

    # Validate full hourly payload against grow-report.v1.schema.json + TypedDicts.
    _validate_against_schema(payload, schema, root=schema)
    _assert_payload_matches_typeddicts(payload)

    # AI view strips bulky hourly & day_night_daily arrays while preserving compact summary.
    ai_view = build_ai_export_view(
        payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    ai_temp = ai_view["runs"][0]["statistics"]["canopy_temperature"]
    assert "hourly" not in ai_temp
    assert "day_night_daily" not in ai_temp
    assert "day_night_summary" in ai_temp
    assert "daily" in ai_temp

    # CSV export produces tidy UTF-8 rows.
    csv_text = format_climate_csv(payload["runs"][0], local_tz=UTC)
    assert csv_text is not None
    parsed_rows = list(csv.DictReader(io.StringIO(csv_text)))
    assert len(parsed_rows) == 48
    assert parsed_rows[0]["timestamp_utc"] == "2026-07-01T00:00:00+00:00"
    assert parsed_rows[0]["local_date"] == "2026-07-01"
    assert parsed_rows[0]["period"] == "night"
    assert parsed_rows[12]["period"] == "day"

    # Markdown report includes sparklines, coverage, Day vs. Night table, and warning blockquote.
    md = format_export_markdown([payload])
    assert "| Metric | Min | Mean | Max | Trend | Coverage | Unit | Samples |" in md
    assert "100.0%" in md
    assert "#### Day vs. Night Climate Summary" in md
    assert "| `canopy_temperature` | 25.0 (24.5–25.5) | 21.0 (20.5–21.5) | +4.00 |" in md
    assert "> **Recorder statistics note:**" in md


def test_climate_csv_and_markdown_formatting_edge_cases() -> None:
    """Verify CSV formula sanitization, empty/overflow guards, and Markdown day/night edge rows."""
    end = datetime(2026, 7, 2, 0, 0, tzinfo=UTC)

    # Formula sanitization (direct & leading whitespace), int/-0.0 formatting, unparseable &
    # overflowing timestamps, non-string/empty cells, and empty/non-hourly guards.
    formula_run: dict[str, object] = {
        "statistics": {
            "custom": {
                "unit": "=CMD()",
                "hourly": [
                    {
                        "t": "2026-07-01T00:00:00+00:00",
                        "period": "night",
                        "min": -0.0,
                        "mean": 42,
                        "max": True,
                        "change": float("nan"),
                    },
                    {"t": " =1+1", "period": " @HYPERLINK()", "mean": 2.0},
                    {"t": "0001-01-01T00:00:00+02:00", "period": None, "mean": 3.0},
                    {"t": "", "period": "night", "mean": 4.0},
                    "not-a-mapping",
                ],
            },
            "plain": {
                "unit": "",
                "hourly": [
                    {"t": "2026-07-01T01:00:00+00:00", "period": "day", "mean": 1.5},
                ],
            },
            "empty_hourly": {"unit": "%", "hourly": []},
            "bad_metric": "not-a-mapping",
        }
    }
    sanitized_csv = format_climate_csv(formula_run, local_tz=UTC)
    assert sanitized_csv is not None
    rows = list(csv.DictReader(io.StringIO(sanitized_csv)))
    assert len(rows) == 4
    # Valid timestamps sort ahead of unparsed/overflowing fallback timestamps.
    assert rows[0]["timestamp_utc"] == "2026-07-01T00:00:00+00:00"
    assert rows[0]["unit"] == "'=CMD()"
    assert rows[0]["min"] == "0.0"
    assert rows[0]["mean"] == "42"
    assert rows[0]["max"] == ""
    assert rows[0]["change"] == ""
    assert rows[1]["metric"] == "plain"
    assert rows[1]["unit"] == ""
    # Unparseable & overflowing rows are preserved after parsed rows with formula guards.
    unparsed_timestamps = [r["timestamp_utc"] for r in rows[2:]]
    assert "'=1+1" in unparsed_timestamps
    assert "0001-01-01T00:00:00+02:00" in unparsed_timestamps
    formula_row = next(r for r in rows if r["timestamp_utc"] == "'=1+1")
    assert formula_row["period"] == "' @HYPERLINK()"
    overflow_row = next(r for r in rows if r["timestamp_utc"] == "0001-01-01T00:00:00+02:00")
    assert overflow_row["period"] == ""

    # Null-offset tzinfo falls back cleanly to UTC date instead of raising ValueError.
    null_tz_csv = format_climate_csv(
        {
            "statistics": {
                "temp": {
                    "unit": None,
                    "hourly": [{"t": "2026-07-01T00:00:00+00:00", "period": "night", "mean": 20.0}],
                }
            }
        },
        local_tz=_NullOffsetTz(),
    )
    assert null_tz_csv is not None
    null_rows = list(csv.DictReader(io.StringIO(null_tz_csv)))
    assert null_rows[0]["local_date"] == "2026-07-01"
    assert null_rows[0]["unit"] == ""

    assert format_climate_csv({"statistics": {}}) is None
    assert format_climate_csv({"statistics": None}) is None
    assert format_climate_csv({"statistics": {"m": {"hourly": [{"t": ""}]}}}) is None

    # Edge cases in Markdown day/night table formatting (mean without min/max, None delta).
    edge_md = format_export_markdown(
        [
            {
                "exported_at": end.isoformat(),
                "growbox": {
                    "name": "Edge",
                    "genetics_type": "photoperiod",
                    "active_phase": "drying",
                },
                "runs": [
                    {
                        "run_id": "run-001",
                        "run_number": 1,
                        "display_name": "Run #1",
                        "status": "active",
                        "statistics": {
                            "temp": {
                                "unit": "°C",
                                "samples": 1,
                                "min": 19.0,
                                "mean": 19.0,
                                "max": 19.0,
                                "daily": [],
                                "day_night_summary": {
                                    "day_min": None,
                                    "day_mean": None,
                                    "day_max": None,
                                    "day_samples": 0,
                                    "night_min": None,
                                    "night_mean": 19.0,
                                    "night_max": None,
                                    "night_samples": 1,
                                    "day_night_delta": None,
                                },
                            },
                            "empty_dn": {
                                "unit": "%",
                                "samples": 0,
                                "daily": [],
                                "day_night_summary": {"day_samples": 0, "night_samples": 0},
                            },
                        },
                    }
                ],
            }
        ]
    )
    assert "| `temp` | — | 19.0 | — | °C |" in edge_md


async def test_export_statistics_warning_branches(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify all honest statistics_warning branches (empty, partial, healthy, no entities)."""
    hass.config.config_dir = str(tmp_path)
    entry = await create_tent(hass, "Warning Tent")
    coord = entry.runtime_data.coordinator
    start = datetime(2026, 7, 1, 0, 0, tzinfo=UTC)
    end = start + timedelta(hours=24)
    coord.stored_state.counters = dc_replace(
        coord.stored_state.counters,
        run_started_at=start,
        phase_started_at=start,
    )

    # 1) Recorder returns empty dict (sensors excluded from Recorder).
    with patch(
        "homeassistant.components.recorder.get_instance",
        return_value=_make_recorder_mock(return_value={}),
    ):
        empty_rec_payload = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            include_timelapse=False,
            now_utc=end,
        )
    assert empty_rec_payload["statistics_available"] is False
    empty_warn = empty_rec_payload.get("statistics_warning")
    assert isinstance(empty_warn, str)
    assert "excluded from Recorder" in empty_warn

    # 2) All discovered metrics present with low (<50%) coverage -> partial coverage only warning.
    ent_reg = er.async_get(hass)
    all_tent_eids = [
        e.entity_id
        for e in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
        if e.domain == "sensor"
    ]
    single_row_stats = {
        eid: [{"start": start.timestamp(), "min": 20.0, "mean": 22.0, "max": 24.0}]
        for eid in all_tent_eids
    }
    with patch(
        "homeassistant.components.recorder.get_instance",
        return_value=_make_recorder_mock(return_value=single_row_stats),
    ):
        low_cov_payload = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            statistics_resolution="hour",
            include_timelapse=False,
            now_utc=end,
        )
    assert low_cov_payload["statistics_available"] is True
    low_cov_warn = low_cov_payload.get("statistics_warning")
    assert isinstance(low_cov_warn, str)
    assert "Partial Recorder coverage" in low_cov_warn
    assert "no Long-Term Statistics found for" not in low_cov_warn

    # 3) All discovered metrics present with >=50% coverage -> no warning at all.
    with patch(
        "homeassistant.components.recorder.get_instance",
        return_value=_make_recorder_mock(return_value=single_row_stats),
    ):
        healthy_payload = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            statistics_resolution="day",
            include_timelapse=False,
            now_utc=end,
        )
    assert healthy_payload["statistics_available"] is True
    assert "statistics_warning" not in healthy_payload

    # 4) No telemetry entities registered -> warning.
    with patch(
        "custom_components.kraut_control.runs.export.builder._discover_metric_entities",
        return_value={},
    ):
        no_ent_payload = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            include_timelapse=False,
            now_utc=end,
        )
    no_ent_warn = no_ent_payload.get("statistics_warning")
    assert isinstance(no_ent_warn, str)
    assert "No KrautControl telemetry sensors" in no_ent_warn


async def test_zip_endpoint_and_service_statistics_resolution(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify ZIP ?resolution=hour|day (climate.csv) and export_run_data statistics_resolution."""
    now = datetime(2026, 7, 5, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    hass.config.config_dir = str(tmp_path)
    entry = await create_tent(hass, "Zip Series Tent")
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator
    coord.stored_state.counters = dc_replace(
        coord.stored_state.counters,
        run_started_at=now - timedelta(hours=6),
        phase_started_at=now - timedelta(hours=6),
    )

    hourly_rows = [
        {
            "start": (now - timedelta(hours=h)).timestamp(),
            "min": 22.0,
            "mean": 24.0,
            "max": 26.0,
        }
        for h in range(6, 0, -1)
    ]
    fake_rec = _make_recorder_mock(
        return_value={"sensor.zip_series_tent_canopy_temperature": hourly_rows}
    )

    # 1) Service action defaults to "day", supports "hour".
    with patch("homeassistant.components.recorder.get_instance", return_value=fake_rec):
        day_resp = _require_mapping(
            await hass.services.async_call(
                DOMAIN,
                SERVICE_EXPORT_RUN_DATA,
                {
                    ATTR_ENTITY_ID: status_eid,
                    "run_selection": "current",
                    "format": "json",
                },
                blocking=True,
                return_response=True,
            )
        )
        day_gb = _require_mapping(_require_list(day_resp["growboxes"])[0])
        assert day_gb["statistics_resolution"] == "day"
        day_run = _require_mapping(_require_list(day_gb["runs"])[0])
        day_temp = _require_mapping(_require_mapping(day_run["statistics"])["canopy_temperature"])
        assert "hourly" not in day_temp

        hour_resp = _require_mapping(
            await hass.services.async_call(
                DOMAIN,
                SERVICE_EXPORT_RUN_DATA,
                {
                    ATTR_ENTITY_ID: status_eid,
                    "run_selection": "current",
                    "format": "markdown",
                    "statistics_resolution": "hour",
                },
                blocking=True,
                return_response=True,
            )
        )
        hour_gb = _require_mapping(_require_list(hour_resp["growboxes"])[0])
        assert hour_gb["statistics_resolution"] == "hour"
        assert "markdown" not in hour_resp
        hour_content = hour_resp["content"]
        assert isinstance(hour_content, str)
        assert "#### Day vs. Night Climate Summary" in hour_content

        # 2) ZIP HTTP endpoint: invalid resolution -> 400; day omits climate.csv; hour includes it.
        bad_status, _, _ = await invoke_zip_view(
            hass, entry.entry_id, "current", query={"resolution": "minute"}
        )
        assert bad_status == 400

        day_status, _, day_zip_bytes = await invoke_zip_view(
            hass, entry.entry_id, "current", query={"resolution": "day"}
        )
        assert day_status == 200
        with zipfile.ZipFile(io.BytesIO(day_zip_bytes)) as zf:
            assert "climate.csv" not in zf.namelist()
            assert {"report.md", "report.json"} <= set(zf.namelist())

        hour_status, _, hour_zip_bytes = await invoke_zip_view(
            hass, entry.entry_id, "current", query={"resolution": "hour"}
        )
        assert hour_status == 200
        with zipfile.ZipFile(io.BytesIO(hour_zip_bytes)) as zf:
            assert {"report.md", "report.json", "climate.csv"} <= set(zf.namelist())
            assert "timestamp_utc,local_date,period,metric,unit,min,mean,max,change" in zf.read(
                "climate.csv"
            ).decode("utf-8")

    # 3) Multi-run ZIP helper writes per-run <run_slug>/climate.csv (including slug collision dedup).
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    (export_dir / SNAPSHOTS_SUBDIR_NAME).mkdir(parents=True, exist_ok=True)
    with patch("homeassistant.components.recorder.get_instance", return_value=fake_rec):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_FINISH_RUN,
            {
                ATTR_ENTITY_ID: status_eid,
                "next_phase": "drying",
                "save_export": False,
            },
            blocking=True,
        )
        await hass.services.async_call(
            DOMAIN,
            SERVICE_START_NEW_RUN,
            {
                ATTR_ENTITY_ID: status_eid,
                "initial_phase": "seedling",
            },
            blocking=True,
        )
        coord.stored_state.counters = dc_replace(
            coord.stored_state.counters,
            run_started_at=now - timedelta(hours=3),
            phase_started_at=now - timedelta(hours=3),
        )
        all_hourly = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_ALL,
            include_statistics=True,
            statistics_resolution="hour",
            include_timelapse=False,
            now_utc=now,
        )
        single_hourly = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            statistics_resolution="hour",
            include_timelapse=False,
            now_utc=now,
        )
        single_daily = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            statistics_resolution="day",
            include_timelapse=False,
            now_utc=now,
        )

    zip_single, _ = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="Zip Series Tent",
        payload=single_hourly,
        file_entries=[],
        local_tz=UTC,
    )
    try:
        with zipfile.ZipFile(zip_single) as zf:
            names = set(zf.namelist())
            assert {"report.md", "report.json", "climate.csv"} <= names
            csv_body = zf.read("climate.csv").decode("utf-8")
            assert "timestamp_utc,local_date,period,metric,unit,min,mean,max,change" in csv_body
    finally:
        zip_single.unlink(missing_ok=True)

    zip_daily, _ = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="Zip Series Tent",
        payload=single_daily,
        file_entries=[],
        local_tz=UTC,
    )
    try:
        with zipfile.ZipFile(zip_daily) as zf:
            assert "climate.csv" not in zf.namelist()
    finally:
        zip_daily.unlink(missing_ok=True)

    zip_multi, _ = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="Zip Series Tent",
        payload=all_hourly,
        file_entries=[],
        local_tz=UTC,
    )
    try:
        with zipfile.ZipFile(zip_multi) as zf:
            names = set(zf.namelist())
            assert "run_001/climate.csv" in names
            assert "run_002/climate.csv" in names
    finally:
        zip_multi.unlink(missing_ok=True)

    # Duplicate run_id slugs in multi-run ZIP deduplicate cleanly (<slug>_2/climate.csv).
    dup_run = all_hourly["runs"][0]
    dup_payload: dict[str, object] = {
        **all_hourly,
        "runs": [dup_run, {**dup_run}],
    }
    zip_dup, _ = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="Zip Series Tent",
        payload=dup_payload,
        file_entries=[],
        local_tz=UTC,
    )
    try:
        with zipfile.ZipFile(zip_dup) as zf:
            names = set(zf.namelist())
            assert "run_001/climate.csv" in names
            assert "run_001_2/climate.csv" in names
    finally:
        zip_dup.unlink(missing_ok=True)


async def test_export_helper_edge_branches(hass: HomeAssistant) -> None:
    """Cover defensive branches in phase-window parsing, hourly stats, and lights_on fallback."""
    entry = await create_tent(hass, "Edge Helper Tent")
    # Missing/invalid lights_on_time falls back to DEFAULT_LIGHTS_ON_TIME; valid str & time work.
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_LIGHTS_ON_TIME: "bad-time"}
    )
    assert resolve_entry_lights_on_time(entry) == time(6, 0)
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_LIGHTS_ON_TIME: "07:30:00"}
    )
    assert resolve_entry_lights_on_time(entry) == time(7, 30)
    # Use an unregistered entry for tz-aware time because HA's orjson storage rejects tz-aware time.
    tz_time_entry = make_growbox_entry(extra_data={CONF_LIGHTS_ON_TIME: time(8, 15, tzinfo=UTC)})
    assert resolve_entry_lights_on_time(tz_time_entry) == time(8, 15)

    # Non-recipe subentry + malformed recipe hours + malformed phase_history & active_phase.
    hass.config_entries.async_add_subentry(
        entry,
        ConfigSubentry(
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title="Room",
            unique_id=None,
            data=MappingProxyType({}),
        ),
    )
    hass.config_entries.async_add_subentry(
        entry,
        ConfigSubentry(
            subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
            title="Bad Recipe",
            unique_id=None,
            data=MappingProxyType(
                {CONF_RECIPE_NAME: "Bad Recipe", CONF_PHOTOPERIOD_HOURS_ON: True}
            ),
        ),
    )
    hass.config_entries.async_add_subentry(
        entry,
        ConfigSubentry(
            subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
            title="",
            unique_id=None,
            data=MappingProxyType({CONF_RECIPE_NAME: "   ", CONF_PHOTOPERIOD_HOURS_ON: 15.0}),
        ),
    )
    windows, fb_h, fb_lock = build_run_phase_windows(
        entry,
        {
            "active_phase": "unknown_phase",
            "phase_history": [
                "not-a-dict",
                {"phase": "early_veg", "started_at": None},
                {"phase": "bogus_phase", "started_at": "2026-07-01T00:00:00+00:00"},
                {"phase": "early_veg", "started_at": "2026-07-01T00:00:00+00:00"},
            ],
        },
    )
    assert len(windows) == 1
    assert fb_h == 18.0
    assert fb_lock is False

    # Hourly stats with only change (no min/mean/max) and all-invalid rows (empty day/night).
    t0 = datetime(2026, 7, 1, 0, 0, tzinfo=UTC)
    chg_only = _build_hourly_metric_statistics(
        entity_id="sensor.energy",
        unit="kWh",
        rows=[{"start": t0.timestamp(), "change": 0.5}],
        start_time=t0,
        end_time=t0 + timedelta(hours=1),
        lights_on_time=time(6, 0),
        local_tz=UTC,
        phase_windows=(),
        fallback_hours_on=18.0,
        fallback_lock_light_off=False,
    )
    assert chg_only["total_change"] == 0.5
    assert chg_only["min"] is None
    assert chg_only["daily"] == [{"date": "2026-07-01", "change": 0.5}]

    no_valid = _build_hourly_metric_statistics(
        entity_id="sensor.empty",
        unit="°C",
        rows=[{"start": None, "mean": 20.0}, "not-a-mapping"],
        start_time=t0,
        end_time=t0 + timedelta(hours=1),
        lights_on_time=time(6, 0),
        local_tz=UTC,
        phase_windows=(),
        fallback_hours_on=18.0,
        fallback_lock_light_off=False,
    )
    assert no_valid["samples"] == 0
    assert "day_night_summary" not in no_valid


def test_climate_series_ignores_empty_samples_and_unsorted_phase_windows() -> None:
    """Empty/non-finite samples are excluded from counts; unsorted phase_windows classify identically."""
    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    empty_samples = [
        HourlyMetricSample(t0, "2026-07-01", "day", None, None, None),
        HourlyMetricSample(
            t0 + timedelta(hours=1), "2026-07-01", "day", float("nan"), float("inf"), None
        ),
    ]
    assert _aggregate_samples(empty_samples) is None

    mixed = [
        *empty_samples,
        HourlyMetricSample(t0 + timedelta(hours=2), "2026-07-01", "day", 22.0, 23.0, 24.0),
    ]
    agg = _aggregate_samples(mixed)
    assert agg is not None
    assert agg.samples == 1
    assert agg.min_val == 22.0
    assert agg.mean_val == 23.0
    assert agg.max_val == 24.0

    daily, summary = aggregate_day_night_series(empty_samples)
    assert daily[0].day is None
    assert summary.day_samples == 0

    w_veg = PhasePhotoperiodWindow(
        phase=GrowthPhase.EARLY_VEG,
        started_at_utc=datetime(2026, 6, 1, 0, 0, tzinfo=UTC),
        ended_at_utc=datetime(2026, 6, 20, 0, 0, tzinfo=UTC),
        hours_on=18.0,
        lock_light_off=False,
    )
    w_flower = PhasePhotoperiodWindow(
        phase=GrowthPhase.EARLY_FLOWER,
        started_at_utc=datetime(2026, 6, 25, 0, 0, tzinfo=UTC),
        ended_at_utc=None,
        hours_on=12.0,
        lock_light_off=False,
    )
    sorted_wins = (w_veg, w_flower)
    unsorted_wins = (w_flower, w_veg)
    for probe in (
        datetime(2026, 5, 25, 0, 0, tzinfo=UTC),  # before earliest window -> earliest fallback
        datetime(2026, 6, 10, 0, 0, tzinfo=UTC),  # inside w_veg
        datetime(2026, 6, 22, 0, 0, tzinfo=UTC),  # gap between w_veg and w_flower -> w_veg
        datetime(2026, 7, 1, 0, 0, tzinfo=UTC),  # inside w_flower
    ):
        assert _select_phase_window(probe, unsorted_wins) == _select_phase_window(
            probe, sorted_wins
        )


def test_climate_series_dst_transitions_and_phase_window_boundaries() -> None:
    """Verify DST bucket counts across spring/fall shifts and degenerate/overlapping windows."""
    berlin = ZoneInfo("Europe/Berlin")

    # Overnight 12/12 (20:00 on) preserves exact 12 lit buckets across spring-forward (23h cycle)
    # and fall-back (25h cycle) in Europe/Berlin.
    spring_start = datetime(2026, 3, 28, 19, 0, tzinfo=UTC)  # 20:00 CET
    spring_periods = [
        classify_bucket_light_period(
            spring_start + timedelta(hours=h),
            lights_on_time=time(20, 0),
            tz=berlin,
            fallback_hours_on=12.0,
        )
        for h in range(23)
    ]
    assert spring_periods.count("day") == 12
    assert spring_periods.count("night") == 11

    fallback_start = datetime(2026, 10, 24, 18, 0, tzinfo=UTC)  # 20:00 CEST
    fallback_periods = [
        classify_bucket_light_period(
            fallback_start + timedelta(hours=h),
            lights_on_time=time(20, 0),
            tz=berlin,
            fallback_hours_on=12.0,
        )
        for h in range(25)
    ]
    assert fallback_periods.count("day") == 12
    assert fallback_periods.count("night") == 13

    # PEP-495 repeated fall-back hour (02:00 CEST fold=0 vs 02:00 CET fold=1):
    # lights_on=15:00 CEST (13:00 UTC) + 12h -> lights off at 01:00 UTC (exact fold boundary).
    fold0 = datetime(2026, 10, 25, 2, 0, tzinfo=berlin, fold=0)
    fold1 = datetime(2026, 10, 25, 2, 0, tzinfo=berlin, fold=1)
    assert (
        classify_bucket_light_period(
            fold0, lights_on_time=time(15, 0), tz=berlin, fallback_hours_on=12.0
        )
        == "day"
    )
    assert (
        classify_bucket_light_period(
            fold1, lights_on_time=time(15, 0), tz=berlin, fallback_hours_on=12.0
        )
        == "night"
    )

    # Spring-forward with hours_on=23.0 keeps lights continuously on across the 23h cycle.
    mar29_start = datetime(2026, 3, 28, 23, 0, tzinfo=UTC)  # 2026-03-29 00:00 CET
    continuous_day = [
        classify_bucket_light_period(
            mar29_start + timedelta(hours=h),
            lights_on_time=time(6, 0),
            tz=berlin,
            fallback_hours_on=23.0,
        )
        for h in range(23)
    ]
    assert continuous_day.count("day") == 23

    # Inverted and zero-duration windows are ignored; naive probes compare safely.
    t1 = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
    t2 = datetime(2026, 6, 10, 0, 0, tzinfo=UTC)
    t3 = datetime(2026, 6, 15, 0, 0, tzinfo=UTC)
    t4 = datetime(2026, 6, 25, 0, 0, tzinfo=UTC)

    w_inverted = PhasePhotoperiodWindow(GrowthPhase.DRYING, t4, t2, 0.0, True)
    w_zero = PhasePhotoperiodWindow(GrowthPhase.SEEDLING, t1, t1, 18.0, False)
    assert _select_phase_window(t3, (w_inverted, w_zero)) is None
    assert (
        classify_bucket_light_period(
            t3,
            lights_on_time=time(6, 0),
            tz=UTC,
            phase_windows=(w_inverted, w_zero),
            fallback_hours_on=24.0,
        )
        == "day"
    )

    # Overlapping and nested windows select deterministically regardless of input order.
    w_outer = PhasePhotoperiodWindow(
        GrowthPhase.EARLY_VEG, t1.replace(tzinfo=None), t4, 18.0, False
    )
    w_inner = PhasePhotoperiodWindow(GrowthPhase.EARLY_FLOWER, t2, t3, 12.0, False)
    for order in ((w_outer, w_inner, w_inverted, w_zero), (w_zero, w_inverted, w_inner, w_outer)):
        # Before all windows -> earliest valid window (w_outer, never w_zero).
        assert _select_phase_window(datetime(2026, 5, 20, 0, 0), order) == w_outer
        # Inside overlap -> later-starting active window (w_inner).
        assert _select_phase_window(datetime(2026, 6, 12, 0, 0), order) == w_inner
        # Exact transition boundary t3 leaves w_inner and remains inside w_outer.
        assert _select_phase_window(t3, order) == w_outer
        # Gap after all closed windows -> most recently ended valid window (w_outer, not w_inner).
        assert _select_phase_window(datetime(2026, 7, 1, 0, 0, tzinfo=UTC), order) == w_outer


def test_climate_series_numeric_extremes_sparklines_and_photoperiod_fallbacks() -> None:
    """Verify overflow-free aggregation/sparklines, -0.0 normalization, and non-finite guards."""
    # Non-finite autoflower/override hours fall back cleanly (matching resolve_effective_targets).
    assert resolve_phase_photoperiod_hours(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=float("nan"),
    ) == (18.0, False)
    assert resolve_phase_photoperiod_hours(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=float("inf"),
    ) == (18.0, False)
    assert resolve_phase_photoperiod_hours(
        GrowthPhase.EARLY_FLOWER,
        hours_on_override=float("nan"),
    ) == (12.0, False)
    assert resolve_phase_photoperiod_hours(
        GrowthPhase.CURING,
        hours_on_override=20.0,
    ) == (0.0, True)

    # Extreme finite means never overflow to inf; overflowing day-night delta yields None.
    t0 = datetime(2026, 7, 1, 0, 0, tzinfo=UTC)
    extreme_samples = [
        HourlyMetricSample(t0, "2026-07-01", "day", 1e308, 1e308, 1e308),
        HourlyMetricSample(t0 + timedelta(hours=1), "2026-07-01", "day", 1e308, 1e308, 1e308),
        HourlyMetricSample(t0 + timedelta(hours=12), "2026-07-01", "night", -1e308, -1e308, -1e308),
        HourlyMetricSample(t0 + timedelta(hours=13), "2026-07-01", "night", -1e308, -1e308, -1e308),
    ]
    _, extreme_summary = aggregate_day_night_series(extreme_samples)
    assert extreme_summary.day_mean == 1e308
    assert extreme_summary.night_mean == -1e308
    assert extreme_summary.day_night_delta is None

    # Negative-zero rounding normalizes cleanly to +0.0 across aggregates and delta.
    near_zero_samples = [
        HourlyMetricSample(t0, "2026-07-01", "day", -0.001, -0.001, -0.001),
        HourlyMetricSample(t0 + timedelta(hours=12), "2026-07-01", "night", -0.001, -0.001, -0.001),
    ]
    _, zero_summary = aggregate_day_night_series(near_zero_samples)
    assert zero_summary.day_mean == 0.0
    assert math.copysign(1.0, zero_summary.day_mean) > 0.0
    assert zero_summary.day_night_delta == 0.0
    assert math.copysign(1.0, zero_summary.day_night_delta) > 0.0

    # Coverage handles negative observed_samples, inverted bounds, and mixed naive/aware bounds.
    assert (
        compute_series_coverage_pct(
            observed_samples=-3,
            start_utc=t0,
            end_utc=t0 + timedelta(hours=10),
            resolution="hour",
        )
        == 0.0
    )
    assert (
        compute_series_coverage_pct(
            observed_samples=5,
            start_utc=t0 + timedelta(hours=2),
            end_utc=t0,
            resolution="hour",
        )
        == 0.0
    )
    assert (
        compute_series_coverage_pct(
            observed_samples=6,
            start_utc=t0.replace(tzinfo=None),
            end_utc=t0 + timedelta(hours=12),
            resolution="hour",
        )
        == 50.0
    )

    # Sparklines handle extreme IEEE-754 ranges, constant large downsampled series, and bool/non-finite.
    dbl_max = sys.float_info.max
    assert render_unicode_sparkline([-dbl_max, 0.0, dbl_max]) == "▁▅█"
    assert render_unicode_sparkline([dbl_max] * 6, max_width=3) == "▄▄▄"
    assert render_unicode_sparkline([1e20 / 3] * 100, max_width=24) == "▄" * 24
    assert render_unicode_sparkline([float("-inf"), float("inf"), None]) == ""
    assert render_unicode_sparkline([True, False]) == ""
    assert render_unicode_sparkline([]) == ""


async def test_lts_empty_buckets_local_tz_and_recorder_query_contract(
    hass: HomeAssistant,
) -> None:
    """Empty LTS rows are skipped, local_tz is respected, and Recorder queries omit sum."""
    berlin = ZoneInfo("Europe/Berlin")
    # 2026-07-01T22:30:00Z is 2026-07-02T00:30:00+02:00 in Europe/Berlin.
    late_utc = datetime(2026, 7, 1, 22, 30, tzinfo=UTC)
    next_utc = datetime(2026, 7, 2, 22, 30, tzinfo=UTC)

    daily = _build_daily_metric_statistics(
        entity_id="sensor.temp",
        unit="°C",
        rows=[
            {"start": late_utc.timestamp(), "min": None, "mean": None, "max": None, "change": None},
            {
                "start": late_utc.timestamp(),
                "min": float("nan"),
                "mean": float("inf"),
                "max": None,
                "change": None,
            },
            {"start": late_utc.timestamp(), "min": 21.0, "mean": 23.0, "max": 25.0},
            {"start": (late_utc + timedelta(hours=2)).timestamp(), "change": 1.25},
        ],
        start_time=late_utc,
        end_time=next_utc,
        local_tz=berlin,
    )
    assert daily["samples"] == 2
    assert daily["daily"] == [
        {"date": "2026-07-02", "min": 21.0, "mean": 23.0, "max": 25.0},
        {"date": "2026-07-02", "change": 1.25},
    ]
    assert daily["total_change"] == 1.25
    assert daily["coverage_pct"] == 100.0

    hourly = _build_hourly_metric_statistics(
        entity_id="sensor.temp",
        unit="°C",
        rows=[
            {"start": late_utc.timestamp(), "min": None, "mean": None, "max": None, "change": None},
            {"start": (late_utc + timedelta(hours=1)).timestamp(), "mean": float("nan")},
            {
                "start": (late_utc + timedelta(hours=2)).timestamp(),
                "min": 20.0,
                "mean": 21.0,
                "max": 22.0,
            },
        ],
        start_time=late_utc,
        end_time=late_utc + timedelta(hours=3),
        lights_on_time=time(6, 0),
        local_tz=berlin,
        phase_windows=(),
        fallback_hours_on=18.0,
        fallback_lock_light_off=False,
    )
    assert hourly["samples"] == 1
    assert len(hourly["hourly"]) == 1
    assert hourly["coverage_pct"] == pytest.approx(33.3, abs=0.1)

    # Recorder query omits unused "sum" statistic type.
    captured_types: list[set[str]] = []

    def _capture_stats(*args: object, **_kwargs: object) -> dict[str, list[dict[str, object]]]:
        raw_types = args[6]
        assert isinstance(raw_types, set)
        captured_types.append({str(item) for item in raw_types})
        return {}

    fake_rec = _make_recorder_mock(side_effect=lambda _fn, *a, **kw: _capture_stats(*a, **kw))
    with patch("homeassistant.components.recorder.get_instance", return_value=fake_rec):
        ok, stats = await _async_query_period_statistics(
            hass,
            start_time=late_utc,
            end_time=next_utc,
            metric_entities={"canopy_temperature": "sensor.temp"},
            resolution="hour",
            local_tz=berlin,
        )
    assert ok is True
    assert stats == {}
    assert captured_types == [{"min", "mean", "max", "change"}]

    # Guard rails: inverted window, empty entity map, and unavailable Recorder.
    assert await _async_query_period_statistics(
        hass,
        start_time=next_utc,
        end_time=late_utc,
        metric_entities={"canopy_temperature": "sensor.temp"},
    ) == (True, {})
    assert await _async_query_period_statistics(
        hass,
        start_time=late_utc,
        end_time=next_utc,
        metric_entities={},
    ) == (True, {})
    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        assert await _async_query_period_statistics(
            hass,
            start_time=late_utc,
            end_time=next_utc,
            metric_entities={"canopy_temperature": "sensor.temp"},
        ) == (False, {})


def test_export_atomic_text_writer_and_timelapse_path_safety(tmp_path: Path) -> None:
    """Verify atomic export file publishing, symlink guards, and timelapse path containment."""
    out_dir = tmp_path / "exports"
    first = _write_unique_text_file(out_dir, "report", "json", '{"ok": 1}')
    second = _write_unique_text_file(out_dir, "report", "json", '{"ok": 2}')
    assert first.name == "report.json"
    assert second.name == "report_2.json"
    assert first.read_text(encoding="utf-8") == '{"ok": 1}'
    assert second.read_text(encoding="utf-8") == '{"ok": 2}'
    assert sorted(p.name for p in out_dir.iterdir()) == ["report.json", "report_2.json"]

    outside = tmp_path / "outside.txt"
    outside.write_text("keep", encoding="utf-8")
    symlink_target = out_dir / "sym.json"
    symlink_target.symlink_to(outside)
    with pytest.raises(ValueError, match="symlink"):
        _write_unique_text_file(out_dir, "sym", "json", "overwrite")
    assert outside.read_text(encoding="utf-8") == "keep"

    with (
        patch(
            "custom_components.kraut_control.runs.export.writer.os.link",
            side_effect=OSError(errno.ENOTSUP, "hard links unsupported"),
        ),
        patch(
            "custom_components.kraut_control.runs.export.writer.os.replace",
            side_effect=OSError("boom"),
        ),
        pytest.raises(OSError, match="boom"),
    ):
        _write_unique_text_file(out_dir, "fail_atomic", "json", "{}")
    assert not (out_dir / "fail_atomic.json").exists()
    assert sorted(p.name for p in out_dir.iterdir()) == ["report.json", "report_2.json", "sym.json"]

    # build_timelapse_gif rejects path traversal & symlink frames via verified snapshot target helper.
    snap_root = tmp_path / "snapshots"
    snap_root.mkdir()
    outside_img = tmp_path / "outside.jpg"
    outside_img.write_bytes(b"\xff\xd8\xff\xd9")
    escaped_link = snap_root / "link.jpg"
    escaped_link.symlink_to(outside_img)
    assert (
        build_timelapse_gif(
            snap_root,
            ["../outside.jpg", "link.jpg"],
            "run_001/timelapse.gif",
        )
        is None
    )
    assert build_timelapse_gif(snap_root, [], "../escape.gif") is None


def test_parse_stat_start_utc_formats() -> None:
    """Shared LTS start parser handles finite epoch, aware/naive datetime, and invalid inputs."""
    late_utc = datetime(2026, 7, 1, 22, 30, tzinfo=UTC)
    assert parse_stat_start_utc(late_utc.timestamp()) == late_utc
    assert parse_stat_start_utc(late_utc) == late_utc
    assert parse_stat_start_utc(late_utc.replace(tzinfo=None)) == late_utc
    assert parse_stat_start_utc(float("nan")) is None
    assert parse_stat_start_utc(None) is None
    assert parse_stat_start_utc(True) is None
    assert parse_stat_start_utc("not-a-timestamp") is None


def test_markdown_drying_pluralization_cost_and_signed_delta() -> None:
    """Verify Markdown drying singular/plural, 2-decimal cost, and Unicode minus delta."""
    assert _fmt_signed_delta(-1.25) == "−1.25"
    assert _fmt_signed_delta(1.25) == "+1.25"
    assert _fmt_signed_delta(None) == "—"

    gb_payload: dict[str, object] = {
        "growbox": {
            "name": "Format Tent",
            "genetics_type": "photoperiod",
            "active_phase": "curing",
        },
        "exported_at": "2026-07-02T00:00:00+00:00",
        "runs": [
            {
                "status": "archived",
                "display_name": "One Day Dry",
                "drying_days": 1,
                "drying_energy_kwh": 2.4,
                "estimated_cost": 12.5,
                "currency": "EUR",
            },
            {
                "status": "archived",
                "display_name": "Two Days Dry",
                "drying_days": 2,
                "estimated_cost": 0,
                "currency": "EUR",
            },
        ],
    }
    md = format_export_markdown([gb_payload])
    assert "| Drying | 1 day (2.4 kWh) |" in md
    assert "| Estimated cost | 12.50 EUR |" in md
    assert "| Drying | 2 days |" in md
    assert "| Estimated cost | 0.00 EUR |" in md


def test_statistics_warning_bucket_labels_and_guards() -> None:
    """Verify build_statistics_warning guards and hourly vs. daily bucket labels."""
    assert (
        build_statistics_warning(
            include_statistics=False,
            metric_entities={"canopy_temperature": "sensor.t"},
            recorder_queried=True,
            recorder_ok=True,
            statistics_available=False,
            observed_keys=set(),
            coverage_samples=[],
            resolution="hour",
        )
        is None
    )
    assert (
        build_statistics_warning(
            include_statistics=True,
            metric_entities={"canopy_temperature": "sensor.t"},
            recorder_queried=False,
            recorder_ok=True,
            statistics_available=False,
            observed_keys=set(),
            coverage_samples=[],
            resolution="day",
        )
        is None
    )
    unavail_warn = build_statistics_warning(
        include_statistics=True,
        metric_entities={"canopy_temperature": "sensor.t"},
        recorder_queried=True,
        recorder_ok=False,
        statistics_available=False,
        observed_keys=set(),
        coverage_samples=[],
        resolution="day",
    )
    assert isinstance(unavail_warn, str)
    assert "Recorder is unavailable" in unavail_warn

    hourly_warn = build_statistics_warning(
        include_statistics=True,
        metric_entities={"canopy_temperature": "sensor.t"},
        recorder_queried=True,
        recorder_ok=True,
        statistics_available=True,
        observed_keys={"canopy_temperature"},
        coverage_samples=[45.0],
        resolution="hour",
    )
    assert isinstance(hourly_warn, str)
    assert "average 45.0% of expected hourly buckets" in hourly_warn

    daily_both_warn = build_statistics_warning(
        include_statistics=True,
        metric_entities={"canopy_temperature": "sensor.t", "canopy_humidity": "sensor.h"},
        recorder_queried=True,
        recorder_ok=True,
        statistics_available=True,
        observed_keys={"canopy_temperature"},
        coverage_samples=[40.0],
        resolution="day",
    )
    assert isinstance(daily_both_warn, str)
    assert "average 40.0% of expected daily buckets" in daily_both_warn
    assert "canopy_humidity" in daily_both_warn


async def test_zip_endpoint_localized_error_responses(hass: HomeAssistant) -> None:
    """Verify KrautControlExportZipView localizes 400/404 error bodies to hass.config.language."""
    hass.states.async_set("sensor.zip_de_t", "24.0")
    hass.states.async_set("sensor.zip_de_h", "55.0")
    entry = make_growbox_entry(
        name="Zip DE Tent",
        temp_sensors=("sensor.zip_de_t",),
        humidity_sensors=("sensor.zip_de_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    orig_lang = hass.config.language
    hass.config.language = "de"
    try:
        view = KrautControlExportZipView()
        req_not_found = make_mocked_request(
            "GET",
            "/api/kraut_control/export_zip/no_such_entry/current",
            app={KEY_HASS: hass},
        )
        r_404 = await view.get(req_not_found, "no_such_entry", "current")
        assert isinstance(r_404, web.Response)
        assert r_404.status == 404
        assert r_404.text == "Nicht gefunden."

        req_bad_sel = make_mocked_request(
            "GET",
            f"/api/kraut_control/export_zip/{entry.entry_id}/..",
            app={KEY_HASS: hass},
        )
        r_bad_sel = await view.get(req_bad_sel, entry.entry_id, "../escape")
        assert isinstance(r_bad_sel, web.Response)
        assert r_bad_sel.status == 400
        assert r_bad_sel.text == "Ungültige Durchgangsauswahl."

        req_bad_res = make_mocked_request(
            "GET",
            f"/api/kraut_control/export_zip/{entry.entry_id}/current?resolution=minute",
            app={KEY_HASS: hass},
        )
        r_bad_res = await view.get(req_bad_res, entry.entry_id, "current")
        assert isinstance(r_bad_res, web.Response)
        assert r_bad_res.status == 400
        assert r_bad_res.text == "Ungültige Statistik-Auflösung."

        req_missing_run = make_mocked_request(
            "GET",
            f"/api/kraut_control/export_zip/{entry.entry_id}/archived_99",
            app={KEY_HASS: hass},
        )
        r_missing_run = await view.get(req_missing_run, entry.entry_id, "archived_99")
        assert isinstance(r_missing_run, web.Response)
        assert r_missing_run.status == 404
        assert r_missing_run.text == "Durchgang nicht gefunden."
    finally:
        hass.config.language = orig_lang
