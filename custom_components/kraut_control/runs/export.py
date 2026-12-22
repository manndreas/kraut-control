"""Grow run telemetry export engine (JSON, Markdown + HA Long-Term Statistics)."""

from __future__ import annotations

import csv
import io
import json
import logging
import math
import os
import tempfile
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, time, tzinfo
from pathlib import Path
from typing import Any, Final, Literal, cast

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ..advisors.setup import evaluate_setup_advisor
from ..cameras import ConfiguredCamera, resolve_configured_cameras
from ..coercion import safe_float
from ..const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_LIGHTS_ON_TIME,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_RECIPE_NAME,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_LIGHTS_ON_TIME,
    EXPORT_DIR_NAME,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
    STATISTICS_SOURCE_RECORDER_LTS,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
    export_schema_url,
)
from ..engine.climate_series import (
    HourlyMetricSample,
    PeriodAggregate,
    PhasePhotoperiodWindow,
    aggregate_day_night_series,
    classify_bucket_light_period,
    compute_series_coverage_pct,
    render_unicode_sparkline,
    resolve_phase_photoperiod_hours,
)
from ..engine.models import GeneticsType, GrowthPhase, PersistentCounters
from ..identifiers import entity_unique_id, entry_display_name
from ..models import KrautControlConfigEntry
from ..persistence import (
    LastRunSummary,
    PhaseRecord,
    RunSnapshotRecord,
    StoredGrowboxState,
    compute_yield_grams_per_kwh,
)
from .export_schema import (
    AiExportGrowbox,
    AiExportMetricStatistics,
    AiExportPayload,
    AiExportRun,
    AiExportRunBase,
    AiExportRunEnergy,
    ExportDailyStatRow,
    ExportDayNightDailyRow,
    ExportDayNightSummary,
    ExportGeneticsType,
    ExportGrowbox,
    ExportGrowthPhase,
    ExportHourlyStatRow,
    ExportMetricStatistics,
    ExportPayload,
    ExportPeriodAggregate,
    ExportPhase,
    ExportRun,
    ExportSetupAdvisor,
    ExportSnapshot,
    ExportStatistics,
    ExportStatisticsResolution,
)
from .journal import journal_entry_to_dict, parse_stat_start_utc
from .metrics import compute_run_summary_view, resolve_run_display_name, run_display_name
from .repository import runs_of
from .snapshots import (
    async_generate_run_timelapse,
    timelapse_rel_path_for_run,
)

_LOGGER = logging.getLogger(__name__)

EXPORT_SCHEMA_VERSION: Final[Literal[1]] = 1
RUN_SELECTION_LATEST: Final = "latest"
RUN_SELECTION_CURRENT: Final = "current"
RUN_SELECTION_ALL: Final = "all"

_TENT_STAT_KEYS: Final[tuple[str, ...]] = (
    "canopy_temperature",
    "canopy_humidity",
    "leaf_vpd",
    "dew_point",
    "stability_score",
    "daily_light_integral",
    "run_energy",
)

_LUNG_STAT_KEYS: Final[tuple[str, ...]] = (
    "lung_room_temperature",
    "lung_room_humidity",
)

# AI allowlists derived from export_schema.py TypedDicts so privacy filtering cannot drift
# from ExportPayload/ExportRun: journal, snapshots, notes, tariffs, and paths stay excluded.
_AI_GROWBOX_KEYS: Final[tuple[str, ...]] = tuple(AiExportGrowbox.__annotations__)
_AI_RUN_BASE_KEYS: Final[tuple[str, ...]] = tuple(AiExportRunBase.__annotations__)
_AI_RUN_ENERGY_KEYS: Final[tuple[str, ...]] = tuple(AiExportRunEnergy.__annotations__)
_AI_STAT_METRIC_KEYS: Final[tuple[str, ...]] = tuple(AiExportMetricStatistics.__annotations__)
_AI_STAT_BASE_KEYS: Final[tuple[str, ...]] = tuple(
    key for key in _TENT_STAT_KEYS if key != "run_energy"
)
_AI_SOIL_STAT_PREFIX: Final = "soil_moisture_"
_LOW_COVERAGE_WARNING_THRESHOLD_PCT: Final = 50.0
_SPARKLINE_WIDTH: Final = 24
_CSV_FORMULA_PREFIXES: Final = ("=", "+", "-", "@")

_FORMAT_EXTENSIONS: Final[dict[str, str]] = {
    EXPORT_FORMAT_JSON: "json",
    EXPORT_FORMAT_MARKDOWN: "md",
}


def _select_runs_for_export(
    *,
    selection: str,
    raw_selection: str,
    growbox_name: str,
    state: StoredGrowboxState,
    archived_runs: list[LastRunSummary],
    current_run_dict: ExportRun,
    currency: str,
) -> list[ExportRun]:
    if selection == RUN_SELECTION_CURRENT:
        return [current_run_dict]
    if selection == RUN_SELECTION_LATEST:
        if archived_runs:
            return [_archived_run_to_dict(archived_runs[-1], currency=currency)]
        return [current_run_dict]
    if selection == RUN_SELECTION_ALL:
        # Post-harvest, current_run_id may already be archived; merge media instead of duping.
        cur_id_lower = state.current_run_id.lower()
        archived_dicts = [_archived_run_to_dict(run, currency=currency) for run in archived_runs]
        matching_idx = next(
            (
                idx
                for idx, item in enumerate(archived_dicts)
                if str(item.get("run_id") or "").lower() == cur_id_lower
            ),
            None,
        )
        if matching_idx is not None:
            _merge_post_harvest_export_media(archived_dicts[matching_idx], current_run_dict)
            return archived_dicts
        return [*archived_dicts, current_run_dict]

    resolved = runs_of(state).resolve_selector(selection, prefer_archived_on_id=True)
    if resolved is None:
        msg = f"Unknown run_id '{raw_selection}' for growbox '{growbox_name}'"
        raise KeyError(msg)
    if resolved.is_active or resolved.archived is None:
        return [current_run_dict]
    return [_archived_run_to_dict(resolved.archived, currency=currency)]


def _group_export_snapshot_paths_by_camera(
    snaps: Sequence[Mapping[str, Any]],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> list[tuple[str | None, bool, list[str]]]:
    """Group non-excluded exported snapshot paths per camera (primary camera first)."""
    primary_id = configured_cameras[0].entity_id if configured_cameras else None
    ordered_buckets: dict[str | None, list[str]] = {}
    for cam in configured_cameras:
        ordered_buckets[cam.entity_id] = []
    for snap in snaps:
        if snap.get("exclude_from_timelapse"):
            continue
        fp = snap.get("file_path")
        if not isinstance(fp, str) or not fp:
            continue
        raw_cam = snap.get("camera_id")
        cam_key = raw_cam if isinstance(raw_cam, str) and raw_cam else primary_id
        ordered_buckets.setdefault(cam_key, []).append(fp)

    groups: list[tuple[str | None, bool, list[str]]] = []
    seen_primary = False
    for cam in configured_cameras:
        paths = ordered_buckets.pop(cam.entity_id, [])
        if paths:
            groups.append((cam.entity_id, cam.is_primary, paths))
        if cam.is_primary:
            seen_primary = True
    for cam_key, paths in ordered_buckets.items():
        if not paths:
            continue
        is_primary = not seen_primary
        seen_primary = True
        groups.append((cam_key, is_primary, paths))
    return groups


async def _async_attach_export_timelapses(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    selected_runs: list[ExportRun],
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> None:
    for run_dict in selected_runs:
        snaps = run_dict.get("snapshots") or []
        if len(snaps) < 2:
            continue
        run_id_str = str(run_dict.get("run_id") or "run")
        groups = _group_export_snapshot_paths_by_camera(
            snaps, configured_cameras=configured_cameras
        )
        tl_map: dict[str, str] = dict(run_dict.get("timelapse_paths") or {})
        for cam_id, is_primary, rel_paths in groups:
            if len(rel_paths) < 2:
                continue
            out_rel = timelapse_rel_path_for_run(
                growbox_name,
                run_id_str,
                camera_id=cam_id,
                is_primary=is_primary,
            )
            try:
                timelapse_rel = await async_generate_run_timelapse(
                    hass,
                    growbox_name=growbox_name,
                    run_id=run_id_str,
                    snapshot_rel_paths=rel_paths,
                    output_rel_path=out_rel,
                )
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Timelapse GIF generation failed for %s: %s", run_id_str, err)
                timelapse_rel = None
            if timelapse_rel is not None:
                tl_map[cam_id or "primary"] = timelapse_rel
        if tl_map:
            run_dict["timelapse_paths"] = tl_map


async def async_build_growbox_export(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    *,
    run_selection: str = RUN_SELECTION_LATEST,
    include_statistics: bool = True,
    statistics_resolution: ExportStatisticsResolution = STATISTICS_RESOLUTION_DAY,
    include_timelapse: bool | None = None,
    now_utc: datetime | None = None,
    advisor_counters_override: PersistentCounters | None = None,
    advisor_phase_override: GrowthPhase | None = None,
    include_setup_advisor: bool = True,
) -> ExportPayload:
    """Build a structured export payload for one growbox and selected run(s)."""
    now = now_utc or dt_util.utcnow()
    growbox_name = entry_display_name(entry)
    resolution: ExportStatisticsResolution = (
        STATISTICS_RESOLUTION_HOUR
        if statistics_resolution == STATISTICS_RESOLUTION_HOUR
        else STATISTICS_RESOLUTION_DAY
    )
    price = safe_float(
        entry.options.get(
            CONF_ELECTRICITY_PRICE_PER_KWH,
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
        DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    )
    currency = hass.config.currency

    archived_runs = _archived_runs_for_state(state)
    current_run_dict = _build_current_run_dict(
        entry=entry,
        state=state,
        now=now,
        price_per_kwh=price,
        currency=currency,
    )

    selection = run_selection.strip().lower() if run_selection else RUN_SELECTION_LATEST
    selected_runs = _select_runs_for_export(
        selection=selection,
        raw_selection=run_selection,
        growbox_name=growbox_name,
        state=state,
        archived_runs=archived_runs,
        current_run_dict=current_run_dict,
        currency=currency,
    )

    metric_entities = _discover_metric_entities(hass, entry)
    statistics_available = False
    recorder_queried = False
    recorder_ok = False
    observed_keys: set[str] = set()
    coverage_samples: list[float] = []

    if include_statistics and metric_entities:
        lights_on_time = _resolve_entry_lights_on_time(entry)
        local_tz = dt_util.get_default_time_zone()
        for run_dict in selected_runs:
            start_dt = _parse_iso(run_dict.get("started_at"))
            end_dt = (
                _parse_iso(run_dict.get("drying_finished_at"))
                or _parse_iso(run_dict.get("finished_at"))
                or now
            )
            if start_dt is None or end_dt <= start_dt:
                run_dict["statistics"] = {}
                continue
            recorder_queried = True
            phase_windows, fallback_hours, fallback_lock = _build_run_phase_windows(entry, run_dict)
            ok, stats = await _async_query_period_statistics(
                hass,
                start_time=start_dt,
                end_time=end_dt,
                metric_entities=metric_entities,
                resolution=resolution,
                lights_on_time=lights_on_time,
                local_tz=local_tz,
                phase_windows=phase_windows,
                fallback_hours_on=fallback_hours,
                fallback_lock_light_off=fallback_lock,
            )
            recorder_ok = recorder_ok or ok
            run_dict["statistics"] = stats
            if stats:
                statistics_available = True
                observed_keys.update(stats.keys())
                coverage_samples.extend(
                    float(metric["coverage_pct"])
                    for metric in stats.values()
                    if "coverage_pct" in metric
                )
    else:
        for run_dict in selected_runs:
            run_dict["statistics"] = {}

    statistics_warning = _build_statistics_warning(
        include_statistics=include_statistics,
        metric_entities=metric_entities,
        recorder_queried=recorder_queried,
        recorder_ok=recorder_ok,
        statistics_available=statistics_available,
        observed_keys=observed_keys,
        coverage_samples=coverage_samples,
        resolution=resolution,
    )

    want_timelapse = (
        include_timelapse
        if include_timelapse is not None
        else bool(entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF))
    )
    if want_timelapse:
        await _async_attach_export_timelapses(
            hass,
            growbox_name=growbox_name,
            selected_runs=selected_runs,
            configured_cameras=resolve_configured_cameras(entry.options),
        )

    advisor_dict: ExportSetupAdvisor | None = None
    if include_setup_advisor:
        advisor_counters = (
            advisor_counters_override if advisor_counters_override is not None else state.counters
        )
        advisor_dict = evaluate_setup_advisor(
            hass,
            entry,
            unmet_demand=advisor_counters.unmet_demand,
            role_load=advisor_counters.role_load,
            action_hint_counts=advisor_counters.action_hints.counts,
            active_phase=(
                advisor_phase_override if advisor_phase_override is not None else state.active_phase
            ),
        ).to_dict(lang="en")

    growbox: ExportGrowbox = {
        "entry_id": entry.entry_id,
        "name": growbox_name,
        "genetics_type": cast(
            ExportGeneticsType, str(entry.data.get(CONF_GENETICS_TYPE, "photoperiod"))
        ),
        "active_phase": state.active_phase.value,
        "operating_mode": state.operating_mode.value,
        "archived_runs_count": len(archived_runs),
    }
    payload: ExportPayload = {
        "$schema": export_schema_url(EXPORT_SCHEMA_VERSION),
        "schema_version": EXPORT_SCHEMA_VERSION,
        "exported_at": now.isoformat(),
        "growbox": growbox,
        "run_selection": selection,
        "statistics_available": statistics_available,
        "statistics_source": STATISTICS_SOURCE_RECORDER_LTS,
        "statistics_resolution": resolution,
        "runs": selected_runs,
    }
    if statistics_warning is not None:
        payload["statistics_warning"] = statistics_warning
    if advisor_dict is not None:
        # Standardize export reports on English for portable, deterministic output.
        payload["setup_advisor"] = advisor_dict
    return payload


def build_ai_export_view(
    payload: ExportPayload | Mapping[str, Any],
    *,
    include_energy: bool,
    include_lung_room: bool,
    include_irrigation: bool,
) -> AiExportPayload:
    """Return a privacy-minimal copy of an export payload for an external AI task.

    Allowlist on purpose: a field newly added to the export stays out of AI prompts until it
    is explicitly listed here, instead of leaking through a forgotten denylist entry.
    """
    stat_keys = set(_AI_STAT_BASE_KEYS)
    if include_energy:
        stat_keys.add("run_energy")
    if include_lung_room:
        stat_keys.update(_LUNG_STAT_KEYS)
    run_keys = set(_AI_RUN_BASE_KEYS)
    if include_energy:
        run_keys.update(_AI_RUN_ENERGY_KEYS)

    runs: list[AiExportRun] = []
    for run in payload.get("runs") or ():
        run_map: Mapping[str, Any] = run
        view: dict[str, Any] = {key: run_map[key] for key in run_keys if key in run_map}
        stats = run_map.get("statistics") or {}
        # Allowlist per-metric fields so HA-internal entity_ids, bulky hourly/per-day arrays,
        # and newly added export keys never leak into external AI prompts.
        view["statistics"] = {
            key: {sk: value[sk] for sk in _AI_STAT_METRIC_KEYS if sk in value}
            for key, value in stats.items()
            if isinstance(value, Mapping)
            and (key in stat_keys or (include_irrigation and key.startswith(_AI_SOIL_STAT_PREFIX)))
        }
        runs.append(cast(AiExportRun, view))
    gb_map: Mapping[str, Any] = payload["growbox"]
    return {
        "exported_at": str(payload["exported_at"]),
        "growbox": cast(
            AiExportGrowbox, {key: gb_map[key] for key in _AI_GROWBOX_KEYS if key in gb_map}
        ),
        "runs": runs,
    }


def _format_climate_metric_triplet(item: Mapping[str, Any]) -> str | None:
    metrics: list[str] = []
    if item.get("canopy_temp_c") is not None:
        metrics.append(f"{item['canopy_temp_c']} °C")
    if item.get("canopy_rh_pct") is not None:
        metrics.append(f"{item['canopy_rh_pct']}% RH")
    if item.get("leaf_vpd_kpa") is not None:
        metrics.append(f"{item['leaf_vpd_kpa']} kPa VPD")
    return " / ".join(metrics) if metrics else None


def _append_run_summary_table(lines: list[str], run: Mapping[str, Any]) -> None:
    lines.extend(["| Metric | Value |", "| --- | --- |"])
    if run.get("cultivar"):
        lines.append(f"| Cultivar | {_md_table_cell(run['cultivar'])} |")
    if run.get("breeder"):
        lines.append(f"| Breeder | {_md_table_cell(run['breeder'])} |")
    if run.get("genetics_type"):
        lines.append(f"| Genetics | `{run['genetics_type']}` |")
    if run.get("plant_count") is not None:
        lines.append(f"| Plants | {run['plant_count']} |")
    if run.get("substrate_note"):
        lines.append(f"| Substrate | {_md_table_cell(run['substrate_note'])} |")
    lines.append(f"| Started | `{run.get('started_at') or 'n/a'}` |")
    lines.append(f"| Finished | `{run.get('finished_at') or 'active'}` |")
    lines.append(f"| Total days | {run.get('total_days', 0)} |")
    lines.append(f"| Flower days | {run.get('flower_days', 0)} |")
    if run.get("expected_harvest_day") is not None:
        lines.append(f"| Expected harvest day | {run['expected_harvest_day']} |")
    if run.get("drying_days") is not None:
        dry_kwh = run.get("drying_energy_kwh")
        dry_extra = f" ({dry_kwh} kWh)" if dry_kwh is not None else ""
        lines.append(f"| Drying | {run['drying_days']} days{dry_extra} |")
    if run.get("total_energy_kwh") is not None:
        lines.append(f"| Energy | {run['total_energy_kwh']} kWh |")
    if run.get("estimated_cost") is not None:
        curr = run.get("currency") or ""
        lines.append(f"| Estimated cost | {run['estimated_cost']} {curr}".rstrip() + " |")
    if run.get("dry_yield_grams") is not None:
        g_kwh = run.get("yield_grams_per_kwh")
        eff_extra = f" ({g_kwh} g/kWh)" if g_kwh is not None else ""
        lines.append(f"| Dry yield | {run['dry_yield_grams']} g{eff_extra} |")
    if run.get("average_stability_score") is not None:
        lines.append(f"| Stability score | {run['average_stability_score']}% |")
    lines.append("")


def _sparkline_for_metric(summary: Mapping[str, Any]) -> str:
    hourly = summary.get("hourly")
    if isinstance(hourly, Sequence) and len(hourly) >= 2:
        values = [row.get("mean") for row in hourly if isinstance(row, Mapping)]
    else:
        daily = summary.get("daily") or ()
        values = [row.get("mean") for row in daily if isinstance(row, Mapping)]
    spark = render_unicode_sparkline(values, max_width=_SPARKLINE_WIDTH)
    return f"`{spark}`" if spark else "—"


def _fmt_period_cell(
    mean_val: Any,
    min_val: Any,
    max_val: Any,
) -> str:
    if mean_val is None:
        return "—"
    if min_val is not None and max_val is not None:
        return f"{mean_val} ({min_val}–{max_val})"
    return str(mean_val)


def _fmt_signed_delta(value: Any) -> str:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        return "—"
    return f"{value:+.2f}"


def _append_day_night_summary_table(
    lines: list[str],
    stats: Mapping[str, Any],
) -> None:
    rows: list[tuple[str, Mapping[str, Any], str]] = []
    for metric_key, summary in stats.items():
        if not isinstance(summary, Mapping):
            continue
        dn = summary.get("day_night_summary")
        if not isinstance(dn, Mapping):
            continue
        if (dn.get("day_samples") or 0) <= 0 and (dn.get("night_samples") or 0) <= 0:
            continue
        if dn.get("day_mean") is None and dn.get("night_mean") is None:
            continue
        rows.append((metric_key, dn, str(summary.get("unit") or "")))
    if not rows:
        return
    lines.extend(
        [
            "#### Day vs. Night Climate Summary",
            "",
            "| Metric | Day Mean (Min–Max) | Night Mean (Min–Max) | Δ Day–Night | Unit |",
            "| --- | --- | --- | --- | --- |",
        ]
    )
    for metric_key, dn, unit in rows:
        day_cell = _fmt_period_cell(dn.get("day_mean"), dn.get("day_min"), dn.get("day_max"))
        night_cell = _fmt_period_cell(
            dn.get("night_mean"), dn.get("night_min"), dn.get("night_max")
        )
        delta_cell = _fmt_signed_delta(dn.get("day_night_delta"))
        lines.append(f"| `{metric_key}` | {day_cell} | {night_cell} | {delta_cell} | {unit} |")
    lines.append("")


def _append_run_phases_and_stats(lines: list[str], run: Mapping[str, Any]) -> None:
    phases = run.get("phase_history") or []
    if phases:
        lines.extend(
            [
                "#### Phase Timeline",
                "",
                "| Phase | Started | Ended | Days | Recipe |",
                "| --- | --- | --- | --- | --- |",
            ]
        )
        for ph in phases:
            recipe_cell = _md_table_cell(ph.get("custom_recipe_name"))
            lines.append(
                f"| `{ph['phase']}` | `{ph.get('started_at') or ''}` | "
                f"`{ph.get('ended_at') or 'active'}` | "
                f"{ph.get('duration_days') if ph.get('duration_days') is not None else ''} | "
                f"{recipe_cell} |"
            )
        lines.append("")

    stats = run.get("statistics") or {}
    if stats:
        lines.extend(
            [
                "#### Climate & Telemetry Statistics (HA Long-Term Statistics)",
                "",
                "| Metric | Min | Mean | Max | Trend | Coverage | Unit | Samples |",
                "| --- | --- | --- | --- | --- | --- | --- | --- |",
            ]
        )
        for metric_key, summary in stats.items():
            cov = summary.get("coverage_pct")
            cov_cell = (
                f"{cov:.1f}%"
                if isinstance(cov, (int, float)) and not isinstance(cov, bool)
                else "—"
            )
            lines.append(
                f"| `{metric_key}` | {_fmt_opt(summary.get('min'))} | "
                f"{_fmt_opt(summary.get('mean'))} | {_fmt_opt(summary.get('max'))} | "
                f"{_sparkline_for_metric(summary)} | {cov_cell} | "
                f"{summary.get('unit') or ''} | {summary.get('samples', 0)} |"
            )
        lines.append("")
        _append_day_night_summary_table(lines, stats)


def _format_journal_photo_suffix(
    j_item: Mapping[str, Any],
    map_media: Any,
) -> str:
    raw_paths = j_item.get("snapshot_paths")
    j_photos: list[str] = (
        [str(p) for p in raw_paths if isinstance(p, str) and p]
        if isinstance(raw_paths, list)
        else []
    )
    if len(j_photos) == 1:
        return f" ([photo](./{map_media(j_photos[0])}))"
    if len(j_photos) > 1:
        links = ", ".join(
            f"[photo {idx}](./{map_media(p)})" for idx, p in enumerate(j_photos, start=1)
        )
        return f" ({links})"
    return ""


def _append_run_timelapse_markdown(
    lines: list[str],
    run: Mapping[str, Any],
    map_media: Any,
) -> None:
    raw_tls = run.get("timelapse_paths")
    if not isinstance(raw_tls, Mapping) or not raw_tls:
        return
    tl_entries: list[tuple[str | None, str]] = []
    seen_tl: set[str] = set()
    ordered_tls = sorted(
        raw_tls.items(),
        key=lambda kv: (0 if str(kv[1]).endswith("/timelapse.gif") else 1, str(kv[0])),
    )
    for cam_id, tl_rel in ordered_tls:
        if isinstance(tl_rel, str) and tl_rel and tl_rel not in seen_tl:
            label = (
                None if (cam_id == "primary" or tl_rel.endswith("/timelapse.gif")) else str(cam_id)
            )
            tl_entries.append((label, tl_rel))
            seen_tl.add(tl_rel)
    if not tl_entries:
        return
    tl_title = _md_inline(run.get("display_name") or run_display_name(run, lang="en"))
    lines.extend(["#### Timelapse", ""])
    for cam_id, tl_rel in tl_entries:
        suffix = f" ({_md_inline(cam_id)})" if cam_id else ""
        lines.append(f"![Timelapse — {tl_title}{suffix}](./{map_media(tl_rel)})")
        lines.append("")


def _append_run_photos_markdown(
    lines: list[str],
    snaps: Sequence[Mapping[str, Any]],
    map_media: Any,
) -> None:
    if not snaps:
        return
    lines.extend([f"#### Grow Photos ({len(snaps)})", ""])
    for snap in snaps:
        caption_parts = [
            f"Day {snap.get('run_day', 1)}",
            f"{snap.get('phase', '')} (day {snap.get('phase_day', 1)})",
        ]
        cam_label = snap.get("camera_label") or snap.get("camera_id")
        if isinstance(cam_label, str) and cam_label.strip():
            caption_parts.append(_md_inline(cam_label))
        if snap.get("starred"):
            caption_parts.append("★")
        if metric_str := _format_climate_metric_triplet(snap):
            caption_parts.append(metric_str)
        caption = " · ".join(caption_parts)
        lines.append(f"![{caption}](./{map_media(str(snap['file_path']))})")
        if isinstance(snap.get("note"), str) and snap["note"].strip():
            lines.append(f"_{_md_inline(snap['note'])}_")
        lines.append("")


def _append_journal_entry_markdown(
    lines: list[str],
    j_item: Mapping[str, Any],
    map_media: Any,
) -> None:
    meta_parts = [
        f"Day {j_item.get('run_day', 1)}",
        f"`{j_item.get('phase', '')}` (day {j_item.get('phase_day', 1)})",
        f"`{j_item.get('category', 'note')}`",
    ]
    ai_meta = j_item.get("ai_metadata")
    if j_item.get("category") == "ai_check" or isinstance(ai_meta, Mapping):
        meta_parts.append("[AI-generated]")
    trich = j_item.get("trichome_reading")
    if isinstance(trich, Mapping):
        meta_parts.append(
            f"[Trichomes: {trich.get('clear_pct', 0)}% clear / "
            f"{trich.get('cloudy_pct', 0)}% cloudy / "
            f"{trich.get('amber_pct', 0)}% amber]"
        )
    if metric_str := _format_climate_metric_triplet(j_item):
        meta_parts.append(metric_str)
    ts_short = str(j_item.get("timestamp_utc") or "")[:16].replace("T", " ")
    prefix = f"`{ts_short}` · " if ts_short else ""
    text_line = " ".join(str(j_item.get("text") or "").splitlines()).strip()
    photo_suffix = _format_journal_photo_suffix(j_item, map_media)
    lines.append(f"- {prefix}**{' · '.join(meta_parts)}:** {text_line}{photo_suffix}")
    if isinstance(ai_meta, Mapping):
        prov = _format_ai_provenance_parts(ai_meta)
        if prov:
            lines.append(f"  > _AI provenance: {' · '.join(prov)}_")
    raw_body = j_item.get("body")
    if isinstance(raw_body, str) and raw_body.strip():
        for body_line in raw_body.strip().splitlines():
            lines.append(f"  > {body_line}" if body_line.strip() else "  >")


def _format_ai_provenance_parts(ai_meta: Mapping[str, Any]) -> list[str]:
    prov: list[str] = []
    if ai_meta.get("ai_task_entity"):
        prov.append(f"model `{_md_inline(ai_meta['ai_task_entity'])}`")
    if ai_meta.get("language"):
        prov.append(f"lang `{_md_inline(ai_meta['language'])}`")
    if isinstance(ai_meta.get("turn_count"), int) and ai_meta["turn_count"] > 1:
        prov.append(f"{ai_meta['turn_count']} turns")
    if ai_meta.get("camera_attached"):
        prov.append("camera attached")
    if isinstance(ai_meta.get("included_sections"), list) and ai_meta["included_sections"]:
        prov.append(f"sections: {', '.join(str(s) for s in ai_meta['included_sections'])}")
    return prov


def _append_run_journal_and_media(
    lines: list[str],
    run: Mapping[str, Any],
    *,
    photo_path_map: dict[str, str] | None,
) -> None:
    def _map_media(rel_path: str) -> str:
        if photo_path_map and rel_path in photo_path_map:
            return photo_path_map[rel_path]
        return rel_path

    if run.get("notes"):
        lines.extend(["#### Notes", "", str(run["notes"]), ""])

    journal = run.get("journal") or []
    if journal:
        lines.extend([f"#### Grow Journal ({len(journal)})", ""])
        for j_item in journal:
            _append_journal_entry_markdown(lines, j_item, _map_media)
        lines.append("")

    _append_run_timelapse_markdown(lines, run, _map_media)
    _append_run_photos_markdown(lines, run.get("snapshots") or (), _map_media)


def _append_setup_advisor_markdown(lines: list[str], advisor: Mapping[str, Any]) -> None:
    lines.extend(
        [
            "### Setup Capabilities & Hardware Recommendations",
            "",
            "| Subsystem | Control Tier | Details |",
            "| --- | --- | --- |",
        ]
    )
    for cap in advisor.get("capabilities", ()):
        lines.append(
            f"| **{_md_table_cell(cap.get('label', ''))}** | `{cap.get('tier_label', '')}` | "
            f"{_md_table_cell(cap.get('detail', ''))} |"
        )
    lines.append("")
    recs = advisor.get("recommendations") or []
    if recs:
        lines.extend(["#### Recommendations for Next Run", ""])
        for rec in recs:
            lines.append(
                f"- **[{rec.get('priority', 'P3')}] {rec.get('title', '')}:** "
                f"{rec.get('reason', '')}"
            )
        lines.append("")
    elif advisor.get("warmup_complete"):
        lines.append(
            f"**Your current setup covers your room environment well "
            f"({advisor.get('observed_hours', 0)} h observed) — no hardware upgrade needed ✓**"
        )
        lines.append("")


def format_export_markdown(
    growbox_exports: Sequence[ExportPayload | AiExportPayload | Mapping[str, Any]],
    *,
    photo_path_map: dict[str, str] | None = None,
) -> str:
    """Render one or more growbox run exports as a human-readable Markdown report."""
    lines: list[str] = ["# KrautControl Grow Run Report", ""]
    for gb_export in growbox_exports:
        gb = gb_export["growbox"]
        stats_res = gb_export.get("statistics_resolution")
        res_extra = (
            f" | **Statistics:** `{stats_res}`" if isinstance(stats_res, str) and stats_res else ""
        )
        lines.extend(
            [
                f"## {_md_inline(gb['name'])}",
                "",
                f"- **Exported at:** `{gb_export['exported_at']}`"
                f" | **Genetics:** `{gb['genetics_type']}`"
                f" | **Active phase:** `{gb['active_phase']}`"
                f"{res_extra}",
                "",
            ]
        )
        stats_warning = gb_export.get("statistics_warning")
        if isinstance(stats_warning, str) and stats_warning.strip():
            lines.extend([f"> **Recorder Statistics Note:** {_md_inline(stats_warning)}", ""])

        for run in gb_export.get("runs", ()):
            heading_name = _md_inline(run.get("display_name") or run_display_name(run, lang="en"))
            lines.extend([f"### {heading_name} ({run['status']})", ""])
            _append_run_summary_table(lines, run)
            _append_run_phases_and_stats(lines, run)
            _append_run_journal_and_media(lines, run, photo_path_map=photo_path_map)

        advisor = gb_export.get("setup_advisor")
        if isinstance(advisor, dict):
            _append_setup_advisor_markdown(lines, advisor)

    return "\n".join(lines).rstrip() + "\n"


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
            parsed_ts = _parse_iso(ts_str)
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


def _md_inline(value: Any) -> str:
    """Normalize a Markdown heading/inline string to a single trimmed line."""
    if not value:
        return ""
    return " ".join(str(value).splitlines()).strip()


def _md_table_cell(value: Any) -> str:
    """Escape pipes and line breaks for safe Markdown table cells."""
    if not value:
        return ""
    return " ".join(str(value).splitlines()).replace("|", "\\|").strip()


def _merge_post_harvest_export_media(
    archived_dict: ExportRun,
    current_run_dict: ExportRun,
) -> None:
    """Fold unmerged post-harvest snapshots & journal entries into the archived export copy."""
    extra_snaps = current_run_dict.get("snapshots") or []
    if extra_snaps:
        existing_snaps = list(archived_dict.get("snapshots") or ())
        seen_paths = {str(s.get("file_path") or "") for s in existing_snaps}
        for snap in extra_snaps:
            fp = str(snap.get("file_path") or "")
            if fp and fp not in seen_paths:
                seen_paths.add(fp)
                existing_snaps.append(snap)
        archived_dict["snapshots"] = existing_snaps

    extra_journal = current_run_dict.get("journal") or []
    if extra_journal:
        existing_journal = list(archived_dict.get("journal") or ())
        seen_ids = {str(item.get("entry_id") or "") for item in existing_journal}
        for item in extra_journal:
            eid = str(item.get("entry_id") or "")
            if not eid or eid not in seen_ids:
                if eid:
                    seen_ids.add(eid)
                existing_journal.append(item)
        existing_journal.sort(
            key=lambda item: (str(item.get("timestamp_utc") or ""), str(item.get("entry_id") or ""))
        )
        archived_dict["journal"] = existing_journal


async def async_save_export_file(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_label: str,
    export_format: str,
    payload: ExportPayload | Mapping[str, Any],
    now_utc: datetime | None = None,
) -> str:
    """Write a run export safely under ``<config>/kraut_control_exports/``."""
    now = now_utc or dt_util.utcnow()
    ext = _FORMAT_EXTENSIONS.get(export_format, "json")
    gb_slug = slugify(growbox_name) or "growbox"
    run_slug = slugify(run_label) or "run"
    stamp = now.strftime("%Y%m%d_%H%M%S")
    base_name = f"{gb_slug}_{run_slug}_{stamp}"

    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    if export_format == EXPORT_FORMAT_MARKDOWN:
        serialized = format_export_markdown([payload])
    else:
        serialized = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"

    written_path = await hass.async_add_executor_job(
        _write_unique_text_file,
        export_dir,
        base_name,
        ext,
        serialized,
    )
    return str(written_path)


def _write_unique_text_file(export_dir: Path, base_name: str, ext: str, content: str) -> Path:
    export_dir.mkdir(parents=True, exist_ok=True)
    base_dir = export_dir.resolve()
    suffix = 1
    while True:
        filename = f"{base_name}.{ext}" if suffix == 1 else f"{base_name}_{suffix}.{ext}"
        raw_candidate = base_dir / filename
        if raw_candidate.is_symlink():
            msg = f"Refusing export write to symlink: {filename}"
            raise ValueError(msg)
        candidate = raw_candidate.resolve()
        if not candidate.is_relative_to(base_dir) or raw_candidate.parent != base_dir:
            msg = f"Refusing export write outside export directory: {filename}"
            raise ValueError(msg)
        if raw_candidate.exists():
            suffix += 1
            continue
        # Stage in base_dir so os.replace is an atomic same-filesystem rename.
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=base_dir,
            prefix=".export_",
            suffix=f".{ext}.tmp",
            delete=False,
        ) as tmp:
            tmp.write(content)
            tmp.flush()
            tmp_path = Path(tmp.name)
        try:
            os.replace(tmp_path, raw_candidate)
        except BaseException:
            tmp_path.unlink(missing_ok=True)
            raise
        return candidate


def _archived_runs_for_state(state: StoredGrowboxState) -> list[LastRunSummary]:
    return runs_of(state).archived


def _phase_record_to_export_dict(
    rec: PhaseRecord,
    *,
    now: datetime,
    active_phase_energy_kwh: float | None = None,
) -> ExportPhase:
    duration = rec.duration_days
    if duration is None:
        end_ref = rec.ended_at or now
        duration = max(1, int((end_ref - rec.started_at).total_seconds() // 86400) + 1)
    energy = (
        rec.energy_kwh
        if rec.energy_kwh is not None
        else (
            active_phase_energy_kwh
            if (
                rec.ended_at is None
                and active_phase_energy_kwh is not None
                and active_phase_energy_kwh > 0.0
            )
            else None
        )
    )
    payload: ExportPhase = {
        "phase": cast(ExportGrowthPhase, rec.phase),
        "started_at": rec.started_at.isoformat(),
        "ended_at": rec.ended_at.isoformat() if rec.ended_at is not None else None,
        "duration_days": duration,
        "custom_recipe_name": rec.custom_recipe_name,
    }
    if energy is not None and math.isfinite(energy) and energy >= 0.0:
        payload["energy_kwh"] = round(energy, 4)
    return payload


def _snapshot_record_to_export_dict(rec: RunSnapshotRecord) -> ExportSnapshot:
    return {
        "captured_at": rec.captured_at.isoformat(),
        "file_path": rec.file_path,
        "run_day": rec.run_day,
        "phase": cast(ExportGrowthPhase, rec.phase),
        "phase_day": rec.phase_day,
        "slot_key": rec.slot_key,
        "canopy_temp_c": rec.canopy_temp_c,
        "canopy_rh_pct": rec.canopy_rh_pct,
        "leaf_vpd_kpa": rec.leaf_vpd_kpa,
        "camera_id": rec.camera_id,
        "camera_label": rec.camera_label,
        "note": rec.note,
        "starred": rec.starred,
        "exclude_from_timelapse": rec.exclude_from_timelapse,
    }


def _archived_run_to_dict(run: LastRunSummary, *, currency: str) -> ExportRun:
    meta = run.metadata
    out: ExportRun = {
        "run_id": run.run_id,
        "run_number": run.run_number,
        "run_name": meta.run_name,
        "display_name": resolve_run_display_name(
            run_name=meta.run_name,
            cultivar=meta.cultivar,
            started_at=run.started_at,
            run_number=run.run_number,
            run_id=run.run_id,
            lang="en",
        ),
        "status": "completed",
        "genetics_type": (
            cast(ExportGeneticsType, meta.genetics_type) if meta.genetics_type is not None else None
        ),
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": meta.dry_yield_grams,
        "yield_grams_per_kwh": run.yield_grams_per_kwh,
        "started_at": run.started_at.isoformat() if run.started_at is not None else None,
        "finished_at": run.finished_at.isoformat(),
        "total_days": run.total_days,
        "flower_days": run.flower_days,
        "drying_days": run.drying_days,
        "drying_energy_kwh": run.drying_energy_kwh,
        "drying_finished_at": (
            run.drying_finished_at.isoformat() if run.drying_finished_at is not None else None
        ),
        "total_energy_kwh": round(run.total_energy_kwh, 4),
        "electricity_price_per_kwh": run.electricity_price_per_kwh,
        "estimated_cost": run.estimated_cost,
        "currency": run.currency or currency,
        "average_stability_score": run.average_stability_score,
        "phase_history": [
            _phase_record_to_export_dict(rec, now=run.finished_at) for rec in run.phase_history
        ],
        "snapshots": [_snapshot_record_to_export_dict(rec) for rec in run.snapshots],
        "journal": [journal_entry_to_dict(item) for item in run.journal],
        "notes": run.notes,
        "export_path": run.export_path,
        "statistics": {},
    }
    if run.timelapse_paths:
        out["timelapse_paths"] = {
            cam_id: rel_path for cam_id, rel_path in run.timelapse_paths if cam_id and rel_path
        }
    if run.role_energy_kwh:
        out["role_energy_kwh"] = {
            role: round(kwh, 4) for role, kwh in run.role_energy_kwh if role and kwh > 0.0
        }
    if meta.expected_harvest_day is not None:
        out["expected_harvest_day"] = meta.expected_harvest_day
    return out


def _build_current_run_dict(
    *,
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    now: datetime,
    price_per_kwh: float,
    currency: str,
) -> ExportRun:
    counters = state.counters
    view = compute_run_summary_view(
        now=now,
        counters=counters,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
    )
    kwh = view.energy_kwh
    cost = round(kwh * max(0.0, price_per_kwh), 2)
    phases = state.current_run_phase_history
    if not phases and counters.phase_started_at is not None:
        phases = [PhaseRecord(phase=state.active_phase.value, started_at=counters.phase_started_at)]
    meta = state.current_run_metadata
    raw_run_name = meta.run_name
    run_number = max(1, state.run_counter)
    out: ExportRun = {
        "run_id": state.current_run_id,
        "run_number": run_number,
        "run_name": raw_run_name,
        "display_name": resolve_run_display_name(
            run_name=raw_run_name,
            cultivar=meta.cultivar,
            started_at=counters.run_started_at,
            run_number=run_number,
            run_id=state.current_run_id,
            lang="en",
        ),
        "status": "active",
        "active_phase": state.active_phase.value,
        "genetics_type": cast(
            ExportGeneticsType,
            str(meta.genetics_type or entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
        ),
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": meta.dry_yield_grams,
        "yield_grams_per_kwh": compute_yield_grams_per_kwh(meta.dry_yield_grams, kwh),
        "started_at": (
            counters.run_started_at.isoformat() if counters.run_started_at is not None else None
        ),
        "finished_at": None,
        "total_days": view.total_days,
        "flower_days": view.flower_days,
        "drying_days": None,
        "drying_energy_kwh": None,
        "drying_finished_at": None,
        "total_energy_kwh": kwh,
        "electricity_price_per_kwh": round(max(0.0, price_per_kwh), 4),
        "estimated_cost": cost,
        "currency": currency,
        "average_stability_score": view.average_stability_score,
        "phase_history": [
            _phase_record_to_export_dict(
                rec, now=now, active_phase_energy_kwh=counters.energy.phase_energy_kwh
            )
            for rec in phases
        ],
        "snapshots": [_snapshot_record_to_export_dict(rec) for rec in state.current_run_snapshots],
        "journal": [journal_entry_to_dict(item) for item in state.current_run_journal],
        "notes": None,
        "export_path": None,
        "statistics": {},
    }
    if counters.energy.role_energy_kwh:
        out["role_energy_kwh"] = {
            role: round(val, 4)
            for role, val in counters.energy.role_energy_kwh
            if role and val > 0.0
        }
    if meta.expected_harvest_day is not None:
        out["expected_harvest_day"] = meta.expected_harvest_day
    return out


def _discover_metric_entities(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> dict[str, str]:
    entity_reg = er.async_get(hass)
    entries = er.async_entries_for_config_entry(entity_reg, entry.entry_id)
    by_uid = {item.unique_id: item.entity_id for item in entries}

    metrics: dict[str, str] = {}
    for key in _TENT_STAT_KEYS:
        uid = entity_unique_id(entry.entry_id, key)
        if uid in by_uid:
            metrics[key] = by_uid[uid]

    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
            for key in _LUNG_STAT_KEYS:
                uid = entity_unique_id(entry.entry_id, key, subentry_id=sub.subentry_id)
                if uid in by_uid:
                    metrics[key] = by_uid[uid]
        elif sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            uid = entity_unique_id(entry.entry_id, "soil_moisture", subentry_id=sub.subentry_id)
            if uid in by_uid:
                zone_slug = slugify(sub.title) or sub.subentry_id.lower()
                metric_key = f"soil_moisture_{zone_slug}"
                if metric_key in metrics:
                    metric_key = f"soil_moisture_{zone_slug}_{sub.subentry_id.lower()}"
                metrics[metric_key] = by_uid[uid]

    return metrics


def _resolve_entry_lights_on_time(entry: KrautControlConfigEntry) -> time:
    raw = entry.data.get(CONF_LIGHTS_ON_TIME)
    if isinstance(raw, str) and raw:
        parsed = dt_util.parse_time(raw)
        if parsed is not None:
            return parsed
    fallback = dt_util.parse_time(DEFAULT_LIGHTS_ON_TIME)
    return fallback if fallback is not None else time(6, 0)


def _build_run_phase_windows(
    entry: KrautControlConfigEntry,
    run_dict: Mapping[str, Any],
) -> tuple[list[PhasePhotoperiodWindow], float, bool]:
    raw_gen = str(
        run_dict.get("genetics_type") or entry.data.get(CONF_GENETICS_TYPE, "photoperiod")
    )
    genetics = (
        GeneticsType.AUTOFLOWER
        if raw_gen == GeneticsType.AUTOFLOWER.value
        else GeneticsType.PHOTOPERIOD
    )
    auto_hours = safe_float(
        entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON),
        DEFAULT_AUTOFLOWER_HOURS_ON,
    )
    recipe_hours: dict[str, float] = {}
    for sub in entry.subentries.values():
        if sub.subentry_type != SUBENTRY_TYPE_PHASE_RECIPE:
            continue
        raw_h = sub.data.get(CONF_PHOTOPERIOD_HOURS_ON)
        if isinstance(raw_h, (int, float)) and not isinstance(raw_h, bool) and math.isfinite(raw_h):
            name = str(sub.data.get(CONF_RECIPE_NAME) or sub.title or "").strip()
            if name:
                recipe_hours[name] = float(raw_h)

    windows: list[PhasePhotoperiodWindow] = []
    for ph in run_dict.get("phase_history") or ():
        if not isinstance(ph, Mapping):
            continue
        started = _parse_iso(ph.get("started_at"))
        if started is None:
            continue
        try:
            phase_enum = GrowthPhase(str(ph.get("phase") or ""))
        except ValueError:
            continue
        rec_name = str(ph.get("custom_recipe_name") or "").strip()
        hours_override = recipe_hours.get(rec_name) if rec_name else None
        hours_on, lock_off = resolve_phase_photoperiod_hours(
            phase_enum,
            genetics=genetics,
            autoflower_hours_on=auto_hours,
            hours_on_override=hours_override,
        )
        windows.append(
            PhasePhotoperiodWindow(
                phase=phase_enum,
                started_at_utc=started,
                ended_at_utc=_parse_iso(ph.get("ended_at")),
                hours_on=hours_on,
                lock_light_off=lock_off,
            )
        )

    fallback_phase_str = str(run_dict.get("active_phase") or GrowthPhase.EARLY_VEG.value)
    try:
        fallback_phase = GrowthPhase(fallback_phase_str)
    except ValueError:
        fallback_phase = GrowthPhase.EARLY_VEG
    fb_hours, fb_lock = resolve_phase_photoperiod_hours(
        fallback_phase,
        genetics=genetics,
        autoflower_hours_on=auto_hours,
    )
    return windows, fb_hours, fb_lock


def _build_statistics_warning(
    *,
    include_statistics: bool,
    metric_entities: Mapping[str, str],
    recorder_queried: bool,
    recorder_ok: bool,
    statistics_available: bool,
    observed_keys: set[str],
    coverage_samples: Sequence[float],
    resolution: ExportStatisticsResolution,
) -> str | None:
    if not include_statistics:
        return None
    if not metric_entities:
        return "No KrautControl telemetry sensors were found in the entity registry."
    if not recorder_queried:
        return None
    if not recorder_ok:
        return "Home Assistant Recorder is unavailable; Long-Term Statistics could not be queried."
    if not statistics_available:
        return (
            "No Long-Term Statistics were returned by Home Assistant Recorder for the selected "
            "run window (sensors may be excluded from Recorder or the run just started)."
        )
    missing = [key for key in metric_entities if key not in observed_keys]
    avg_cov = sum(coverage_samples) / len(coverage_samples) if coverage_samples else 100.0
    low_cov = avg_cov < _LOW_COVERAGE_WARNING_THRESHOLD_PCT
    if missing and low_cov:
        return (
            f"Partial Recorder coverage (avg {avg_cov:.1f}% of expected {resolution} buckets); "
            f"no Long-Term Statistics found for: {', '.join(missing)}."
        )
    if missing:
        return (
            f"No Long-Term Statistics found for: {', '.join(missing)} "
            "(check Recorder include/exclude filters)."
        )
    if low_cov:
        return f"Partial Recorder coverage (avg {avg_cov:.1f}% of expected {resolution} buckets)."
    return None


def _extract_stat_float(row: Mapping[str, Any], col: str) -> float | None:
    val = row.get(col)
    if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val):
        return float(val)
    return None


def _period_agg_to_export_dict(agg: PeriodAggregate | None) -> ExportPeriodAggregate | None:
    if agg is None:
        return None
    return {
        "min": agg.min_val,
        "mean": agg.mean_val,
        "max": agg.max_val,
        "samples": agg.samples,
    }


def _build_daily_rows_from_hourly(
    samples: Sequence[HourlyMetricSample],
) -> list[ExportDailyStatRow]:
    by_date: dict[str, list[HourlyMetricSample]] = {}
    for sample in samples:
        by_date.setdefault(sample.local_date, []).append(sample)
    daily_rows: list[ExportDailyStatRow] = []
    for date_key in sorted(by_date):
        bucket = by_date[date_key]
        row: ExportDailyStatRow = {"date": date_key}
        mins = [s.min_val for s in bucket if s.min_val is not None]
        means = [s.mean_val for s in bucket if s.mean_val is not None]
        maxs = [s.max_val for s in bucket if s.max_val is not None]
        changes = [s.change_val for s in bucket if s.change_val is not None]
        if mins:
            row["min"] = round(min(mins), 3)
        if means:
            row["mean"] = round(sum(means) / len(means), 3)
        if maxs:
            row["max"] = round(max(maxs), 3)
        if changes:
            row["change"] = round(sum(changes), 3)
        daily_rows.append(row)
    return daily_rows


def _build_daily_metric_statistics(
    *,
    entity_id: str,
    unit: str | None,
    rows: Sequence[Mapping[str, Any]],
    start_time: datetime,
    end_time: datetime,
    local_tz: tzinfo = UTC,
) -> ExportMetricStatistics:
    mins: list[float] = []
    maxs: list[float] = []
    means: list[float] = []
    changes: list[float] = []
    daily_rows: list[ExportDailyStatRow] = []
    for row in rows:
        start_utc = parse_stat_start_utc(row.get("start"))
        if start_utc is None:
            continue
        min_v = _extract_stat_float(row, "min")
        mean_v = _extract_stat_float(row, "mean")
        max_v = _extract_stat_float(row, "max")
        chg_v = _extract_stat_float(row, "change")
        # Skip empty LTS buckets so gaps without observations never inflate samples or coverage.
        if min_v is None and mean_v is None and max_v is None and chg_v is None:
            continue
        entry_row: ExportDailyStatRow = {"date": start_utc.astimezone(local_tz).date().isoformat()}
        if min_v is not None:
            mins.append(min_v)
            entry_row["min"] = round(min_v, 3)
        if mean_v is not None:
            means.append(mean_v)
            entry_row["mean"] = round(mean_v, 3)
        if max_v is not None:
            maxs.append(max_v)
            entry_row["max"] = round(max_v, 3)
        if chg_v is not None:
            changes.append(chg_v)
            entry_row["change"] = round(chg_v, 3)
        daily_rows.append(entry_row)
    return {
        "entity_id": entity_id,
        "unit": unit,
        "samples": len(daily_rows),
        "min": round(min(mins), 2) if mins else None,
        "mean": round(sum(means) / len(means), 2) if means else None,
        "max": round(max(maxs), 2) if maxs else None,
        "total_change": round(sum(changes), 3) if changes else None,
        "coverage_pct": compute_series_coverage_pct(
            observed_samples=len(daily_rows),
            start_utc=start_time,
            end_utc=end_time,
            resolution=STATISTICS_RESOLUTION_DAY,
        ),
        "daily": daily_rows,
    }


def _build_hourly_metric_statistics(
    *,
    entity_id: str,
    unit: str | None,
    rows: Sequence[Mapping[str, Any]],
    start_time: datetime,
    end_time: datetime,
    lights_on_time: time,
    local_tz: tzinfo,
    phase_windows: Sequence[PhasePhotoperiodWindow],
    fallback_hours_on: float,
    fallback_lock_light_off: bool,
) -> ExportMetricStatistics:
    mins: list[float] = []
    maxs: list[float] = []
    means: list[float] = []
    changes: list[float] = []
    hourly_rows: list[ExportHourlyStatRow] = []
    samples: list[HourlyMetricSample] = []

    for row in rows:
        start_utc = parse_stat_start_utc(row.get("start"))
        if start_utc is None:
            continue
        min_v = _extract_stat_float(row, "min")
        mean_v = _extract_stat_float(row, "mean")
        max_v = _extract_stat_float(row, "max")
        chg_v = _extract_stat_float(row, "change")
        # Skip empty LTS buckets so gaps without observations never inflate samples or coverage.
        if min_v is None and mean_v is None and max_v is None and chg_v is None:
            continue
        period = classify_bucket_light_period(
            start_utc,
            lights_on_time=lights_on_time,
            tz=local_tz,
            phase_windows=phase_windows,
            fallback_hours_on=fallback_hours_on,
            fallback_lock_light_off=fallback_lock_light_off,
        )
        local_date = start_utc.astimezone(local_tz).date().isoformat()
        h_row: ExportHourlyStatRow = {"t": start_utc.isoformat(), "period": period}
        if min_v is not None:
            mins.append(min_v)
            h_row["min"] = round(min_v, 3)
        if mean_v is not None:
            means.append(mean_v)
            h_row["mean"] = round(mean_v, 3)
        if max_v is not None:
            maxs.append(max_v)
            h_row["max"] = round(max_v, 3)
        if chg_v is not None:
            changes.append(chg_v)
            h_row["change"] = round(chg_v, 3)
        hourly_rows.append(h_row)
        samples.append(
            HourlyMetricSample(
                start_utc=start_utc,
                local_date=local_date,
                period=period,
                min_val=min_v,
                mean_val=mean_v,
                max_val=max_v,
                change_val=chg_v,
            )
        )

    daily_rows = _build_daily_rows_from_hourly(samples)
    dn_splits, dn_summary = aggregate_day_night_series(samples)
    dn_daily_dicts: list[ExportDayNightDailyRow] = [
        {
            "date": split.date,
            "day": _period_agg_to_export_dict(split.day),
            "night": _period_agg_to_export_dict(split.night),
        }
        for split in dn_splits
    ]
    dn_summary_dict: ExportDayNightSummary = {
        "day_min": dn_summary.day_min,
        "day_mean": dn_summary.day_mean,
        "day_max": dn_summary.day_max,
        "day_samples": dn_summary.day_samples,
        "night_min": dn_summary.night_min,
        "night_mean": dn_summary.night_mean,
        "night_max": dn_summary.night_max,
        "night_samples": dn_summary.night_samples,
        "day_night_delta": dn_summary.day_night_delta,
    }

    metric: ExportMetricStatistics = {
        "entity_id": entity_id,
        "unit": unit,
        "samples": len(hourly_rows),
        "min": round(min(mins), 2) if mins else None,
        "mean": round(sum(means) / len(means), 2) if means else None,
        "max": round(max(maxs), 2) if maxs else None,
        "total_change": round(sum(changes), 3) if changes else None,
        "coverage_pct": compute_series_coverage_pct(
            observed_samples=len(hourly_rows),
            start_utc=start_time,
            end_utc=end_time,
            resolution=STATISTICS_RESOLUTION_HOUR,
        ),
        "daily": daily_rows,
        "hourly": hourly_rows,
    }
    if dn_daily_dicts:
        metric["day_night_daily"] = dn_daily_dicts
        metric["day_night_summary"] = dn_summary_dict
    return metric


async def _async_query_period_statistics(
    hass: HomeAssistant,
    *,
    start_time: datetime,
    end_time: datetime,
    metric_entities: dict[str, str],
    resolution: ExportStatisticsResolution = STATISTICS_RESOLUTION_DAY,
    lights_on_time: time = time(6, 0),
    local_tz: tzinfo = UTC,
    phase_windows: Sequence[PhasePhotoperiodWindow] = (),
    fallback_hours_on: float = 18.0,
    fallback_lock_light_off: bool = False,
) -> tuple[bool, ExportStatistics]:
    """Query Home Assistant Recorder Long-Term Statistics without blocking the event loop."""
    try:
        from homeassistant.components.recorder import get_instance
        from homeassistant.components.recorder.statistics import (
            statistics_during_period,
        )

        recorder = get_instance(hass)
    except Exception:  # noqa: BLE001
        return False, {}

    stat_ids = set(metric_entities.values())
    try:
        raw_stats = await recorder.async_add_executor_job(
            statistics_during_period,
            hass,
            start_time,
            end_time,
            stat_ids,
            resolution,
            None,
            {"mean", "min", "max", "change"},
        )
    except Exception as err:  # noqa: BLE001
        _LOGGER.debug("Recorder statistics query unavailable: %s", err)
        return False, {}

    result: ExportStatistics = {}
    for metric_key, entity_id in metric_entities.items():
        rows = raw_stats.get(entity_id)
        if not rows:
            continue
        state_obj = hass.states.get(entity_id)
        unit = (
            str(state_obj.attributes.get("unit_of_measurement"))
            if state_obj is not None and state_obj.attributes.get("unit_of_measurement") is not None
            else None
        )
        if resolution == STATISTICS_RESOLUTION_HOUR:
            result[metric_key] = _build_hourly_metric_statistics(
                entity_id=entity_id,
                unit=unit,
                rows=rows,
                start_time=start_time,
                end_time=end_time,
                lights_on_time=lights_on_time,
                local_tz=local_tz,
                phase_windows=phase_windows,
                fallback_hours_on=fallback_hours_on,
                fallback_lock_light_off=fallback_lock_light_off,
            )
        else:
            result[metric_key] = _build_daily_metric_statistics(
                entity_id=entity_id,
                unit=unit,
                rows=rows,
                start_time=start_time,
                end_time=end_time,
                local_tz=local_tz,
            )

    return True, result


def _parse_iso(raw: Any) -> datetime | None:
    if not isinstance(raw, str) or not raw:
        return None
    parsed = dt_util.parse_datetime(raw)
    if parsed is None:
        return None
    return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed


def _fmt_opt(value: Any) -> str:
    return str(value) if value is not None else "—"
