"""Grow run telemetry export engine (JSON, Markdown + HA Long-Term Statistics)."""

from __future__ import annotations

import json
import logging
import math
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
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
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    EXPORT_DIR_NAME,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    export_schema_url,
)
from ..engine.models import GrowthPhase, UnmetDemandCounters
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
    AiExportPayload,
    AiExportRun,
    AiExportRunBase,
    AiExportRunEnergy,
    ExportDailyStatRow,
    ExportGeneticsType,
    ExportGrowbox,
    ExportGrowthPhase,
    ExportMetricStatistics,
    ExportPayload,
    ExportPhase,
    ExportRun,
    ExportSetupAdvisor,
    ExportSnapshot,
    ExportStatistics,
)
from .journal import journal_entry_to_dict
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
_AI_STAT_BASE_KEYS: Final[tuple[str, ...]] = tuple(
    key for key in _TENT_STAT_KEYS if key != "run_energy"
)
_AI_SOIL_STAT_PREFIX: Final = "soil_moisture_"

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
                if is_primary:
                    run_dict["timelapse_path"] = timelapse_rel
                if cam_id is not None:
                    tl_map[cam_id] = timelapse_rel
        if len(tl_map) > 1 or any(v != run_dict.get("timelapse_path") for v in tl_map.values()):
            run_dict["timelapse_paths"] = tl_map


async def async_build_growbox_export(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    *,
    run_selection: str = RUN_SELECTION_LATEST,
    include_statistics: bool = True,
    include_timelapse: bool | None = None,
    now_utc: datetime | None = None,
    unmet_demand_override: UnmetDemandCounters | None = None,
    advisor_phase_override: GrowthPhase | None = None,
    include_setup_advisor: bool = True,
) -> ExportPayload:
    """Build a structured export payload for one growbox and selected run(s)."""
    now = now_utc or dt_util.utcnow()
    growbox_name = entry_display_name(entry)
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

    if include_statistics and metric_entities:
        for run_dict in selected_runs:
            start_dt = _parse_iso(run_dict.get("started_at"))
            end_dt = _parse_iso(run_dict.get("finished_at")) or now
            if start_dt is None or end_dt <= start_dt:
                run_dict["statistics"] = {}
                continue
            available, stats = await _async_query_period_statistics(
                hass,
                start_time=start_dt,
                end_time=end_dt,
                metric_entities=metric_entities,
            )
            statistics_available = statistics_available or available
            run_dict["statistics"] = stats
    else:
        for run_dict in selected_runs:
            run_dict["statistics"] = {}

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
        advisor_dict = evaluate_setup_advisor(
            hass,
            entry,
            unmet_demand=(
                unmet_demand_override
                if unmet_demand_override is not None
                else state.counters.unmet_demand
            ),
            role_load=state.counters.role_load,
            action_hint_counts=state.counters.action_hint_counts,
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
        "runs": selected_runs,
    }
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
        view["statistics"] = {
            key: value
            for key, value in stats.items()
            if key in stat_keys or (include_irrigation and key.startswith(_AI_SOIL_STAT_PREFIX))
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
                "| Metric | Min | Mean | Max | Unit | Days |",
                "| --- | --- | --- | --- | --- | --- |",
            ]
        )
        for metric_key, summary in stats.items():
            lines.append(
                f"| `{metric_key}` | {_fmt_opt(summary.get('min'))} | "
                f"{_fmt_opt(summary.get('mean'))} | {_fmt_opt(summary.get('max'))} | "
                f"{summary.get('unit') or ''} | {summary.get('samples', 0)} |"
            )
        lines.append("")


def _format_journal_photo_suffix(
    j_item: Mapping[str, Any],
    map_media: Any,
) -> str:
    raw_paths = j_item.get("snapshot_paths")
    j_photos: list[str] = (
        [str(p) for p in raw_paths if isinstance(p, str) and p]
        if isinstance(raw_paths, list) and raw_paths
        else ([str(j_item["snapshot_path"])] if j_item.get("snapshot_path") else [])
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
    primary_tl = run.get("timelapse_path")
    extra_tls = run.get("timelapse_paths")
    tl_entries: list[tuple[str | None, str]] = []
    seen_tl: set[str] = set()
    if isinstance(primary_tl, str) and primary_tl:
        tl_entries.append((None, primary_tl))
        seen_tl.add(primary_tl)
    if isinstance(extra_tls, Mapping):
        for cam_id, tl_rel in extra_tls.items():
            if isinstance(tl_rel, str) and tl_rel and tl_rel not in seen_tl:
                tl_entries.append((str(cam_id), tl_rel))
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
            meta_parts = [
                f"Day {j_item.get('run_day', 1)}",
                f"`{j_item.get('phase', '')}` (day {j_item.get('phase_day', 1)})",
                f"`{j_item.get('category', 'note')}`",
            ]
            if metric_str := _format_climate_metric_triplet(j_item):
                meta_parts.append(metric_str)
            ts_short = str(j_item.get("timestamp_utc") or "")[:16].replace("T", " ")
            prefix = f"`{ts_short}` · " if ts_short else ""
            text_line = " ".join(str(j_item.get("text") or "").splitlines()).strip()
            photo_suffix = _format_journal_photo_suffix(j_item, _map_media)
            lines.append(f"- {prefix}**{' · '.join(meta_parts)}:** {text_line}{photo_suffix}")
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
        lines.extend(
            [
                f"## {_md_inline(gb['name'])}",
                "",
                f"- **Exported at:** `{gb_export['exported_at']}`"
                f" | **Genetics:** `{gb['genetics_type']}`"
                f" | **Active phase:** `{gb['active_phase']}`",
                "",
            ]
        )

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
        # Guard against path traversal and use exclusive create ("x") to avoid races.
        candidate = (base_dir / filename).resolve()
        if not candidate.is_relative_to(base_dir):
            msg = f"Refusing export write outside export directory: {filename}"
            raise ValueError(msg)
        try:
            with candidate.open("x", encoding="utf-8") as fh:
                fh.write(content)
            return candidate
        except FileExistsError:
            suffix += 1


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
    out: ExportRun = {
        "run_id": run.run_id,
        "run_number": run.run_number,
        "run_name": run.run_name,
        "display_name": resolve_run_display_name(
            run_name=run.run_name,
            cultivar=run.cultivar,
            started_at=run.started_at,
            run_number=run.run_number,
            run_id=run.run_id,
            lang="en",
        ),
        "status": "completed",
        "genetics_type": (
            cast(ExportGeneticsType, run.genetics_type) if run.genetics_type is not None else None
        ),
        "cultivar": run.cultivar,
        "breeder": run.breeder,
        "plant_count": run.plant_count,
        "substrate_note": run.substrate_note,
        "dry_yield_grams": run.dry_yield_grams,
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
        "timelapse_path": run.timelapse_path,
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
    raw_run_name = state.current_run_name or meta.run_name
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
                rec, now=now, active_phase_energy_kwh=counters.phase_energy_kwh
            )
            for rec in phases
        ],
        "snapshots": [_snapshot_record_to_export_dict(rec) for rec in state.current_run_snapshots],
        "journal": [journal_entry_to_dict(item) for item in state.current_run_journal],
        "timelapse_path": None,
        "notes": None,
        "export_path": None,
        "statistics": {},
    }
    if counters.role_energy_kwh:
        out["role_energy_kwh"] = {
            role: round(val, 4) for role, val in counters.role_energy_kwh if role and val > 0.0
        }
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


async def _async_query_period_statistics(
    hass: HomeAssistant,
    *,
    start_time: datetime,
    end_time: datetime,
    metric_entities: dict[str, str],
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
            "day",
            None,
            {"mean", "min", "max", "sum", "change"},
        )
    except Exception as err:  # noqa: BLE001
        _LOGGER.debug("Recorder statistics query unavailable: %s", err)
        return False, {}

    result: ExportStatistics = {}
    for metric_key, entity_id in metric_entities.items():
        rows = raw_stats.get(entity_id)
        if not rows:
            continue
        mins: list[float] = []
        maxs: list[float] = []
        means: list[float] = []
        changes: list[float] = []
        daily_rows: list[ExportDailyStatRow] = []
        for row in rows:
            entry_row: ExportDailyStatRow = {}
            raw_start = row.get("start")
            # LTS "start" is a float epoch on newer HA versions and datetime on older ones.
            if (
                isinstance(raw_start, (int, float))
                and not isinstance(raw_start, bool)
                and math.isfinite(raw_start)
            ):
                entry_row["date"] = (
                    dt_util.as_local(datetime.fromtimestamp(raw_start, tz=UTC)).date().isoformat()
                )
            elif isinstance(raw_start, datetime):
                aware_start = (
                    raw_start.replace(tzinfo=UTC) if raw_start.tzinfo is None else raw_start
                )
                entry_row["date"] = dt_util.as_local(aware_start).date().isoformat()
            for col, bucket in (
                ("min", mins),
                ("mean", means),
                ("max", maxs),
                ("change", changes),
            ):
                val = row.get(col)
                if (
                    isinstance(val, (int, float))
                    and not isinstance(val, bool)
                    and math.isfinite(val)
                ):
                    fval = float(val)
                    bucket.append(fval)
                    entry_row[col] = round(fval, 3)  # type: ignore[literal-required]
            if entry_row:
                daily_rows.append(entry_row)

        state_obj = hass.states.get(entity_id)
        unit = (
            str(state_obj.attributes.get("unit_of_measurement"))
            if state_obj is not None and state_obj.attributes.get("unit_of_measurement") is not None
            else None
        )
        metric_summary: ExportMetricStatistics = {
            "entity_id": entity_id,
            "unit": unit,
            "samples": len(daily_rows),
            "min": round(min(mins), 2) if mins else None,
            "mean": round(sum(means) / len(means), 2) if means else None,
            "max": round(max(maxs), 2) if maxs else None,
            "total_change": round(sum(changes), 3) if changes else None,
            "daily": daily_rows,
        }
        result[metric_key] = metric_summary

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
