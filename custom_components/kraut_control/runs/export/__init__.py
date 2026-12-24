"""Grow run telemetry export engine (JSON, Markdown, CSV + HA Long-Term Statistics)."""

from __future__ import annotations

import os

from homeassistant.util import dt as dt_util

from ..snapshots import async_generate_run_timelapse
from .ai_view import (
    _AI_GROWBOX_KEYS,
    _AI_RUN_BASE_KEYS,
    _AI_RUN_ENERGY_KEYS,
    build_ai_export_view,
)
from .builder import (
    EXPORT_SCHEMA_VERSION,
    RUN_SELECTION_ALL,
    RUN_SELECTION_CURRENT,
    RUN_SELECTION_LATEST,
    _group_export_snapshot_paths_by_camera,
    async_build_growbox_export,
)
from .csv_export import format_climate_csv
from .markdown import (
    _append_day_night_summary_table,
    _md_code,
    _md_inline,
    _md_table_cell,
    format_export_markdown,
)
from .statistics import (
    _async_query_period_statistics,
    _build_daily_metric_statistics,
    _build_hourly_metric_statistics,
    _discover_metric_entities,
)
from .statistics import (
    build_run_phase_windows as _build_run_phase_windows,
)
from .statistics import (
    resolve_entry_lights_on_time as _resolve_entry_lights_on_time,
)
from .writer import _write_unique_text_file, async_save_export_file

__all__ = [
    "EXPORT_SCHEMA_VERSION",
    "RUN_SELECTION_ALL",
    "RUN_SELECTION_CURRENT",
    "RUN_SELECTION_LATEST",
    "_AI_GROWBOX_KEYS",
    "_AI_RUN_BASE_KEYS",
    "_AI_RUN_ENERGY_KEYS",
    "_append_day_night_summary_table",
    "_async_query_period_statistics",
    "_build_daily_metric_statistics",
    "_build_hourly_metric_statistics",
    "_build_run_phase_windows",
    "_discover_metric_entities",
    "_group_export_snapshot_paths_by_camera",
    "_md_code",
    "_md_inline",
    "_md_table_cell",
    "_resolve_entry_lights_on_time",
    "_write_unique_text_file",
    "async_build_growbox_export",
    "async_generate_run_timelapse",
    "async_save_export_file",
    "build_ai_export_view",
    "dt_util",
    "format_climate_csv",
    "format_export_markdown",
    "os",
]
