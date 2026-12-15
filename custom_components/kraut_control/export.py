"""Grow run telemetry export engine (JSON, Markdown, CSV + HA Long-Term Statistics)."""

from __future__ import annotations

import csv
import io
import json
import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from .const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_NAME,
    EXPORT_DIR_NAME,
    EXPORT_FORMAT_CSV,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from .engine.models import GrowthPhase, UnmetDemandCounters
from .identifiers import entity_unique_id
from .models import KrautControlConfigEntry
from .setup_advisor import evaluate_setup_advisor
from .snapshots import async_generate_run_timelapse
from .store import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunSnapshotRecord,
    StoredGrowboxState,
)

_LOGGER = logging.getLogger(__name__)

EXPORT_SCHEMA_VERSION: Final = 1
RUN_SELECTION_LATEST: Final = "latest"
RUN_SELECTION_CURRENT: Final = "current"
RUN_SELECTION_ALL: Final = "all"

_FLOWER_PHASES: Final = frozenset(
    {GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER}
)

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

_FORMAT_EXTENSIONS: Final[dict[str, str]] = {
    EXPORT_FORMAT_JSON: "json",
    EXPORT_FORMAT_MARKDOWN: "md",
    EXPORT_FORMAT_CSV: "csv",
}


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
) -> dict[str, Any]:
    """Build a structured export payload for one growbox and selected run(s)."""
    now = now_utc or dt_util.utcnow()
    growbox_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    price = float(
        entry.options.get(
            CONF_ELECTRICITY_PRICE_PER_KWH,
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        )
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
    selected_runs: list[dict[str, Any]] = []
    if selection == RUN_SELECTION_CURRENT:
        selected_runs = [current_run_dict]
    elif selection == RUN_SELECTION_LATEST:
        if archived_runs:
            selected_runs = [_archived_run_to_dict(archived_runs[-1], currency=currency)]
        else:
            selected_runs = [current_run_dict]
    elif selection == RUN_SELECTION_ALL:
        selected_runs = [
            *(_archived_run_to_dict(run, currency=currency) for run in archived_runs),
            current_run_dict,
        ]
    else:
        matched = [
            _archived_run_to_dict(run, currency=currency)
            for run in archived_runs
            if run.run_id.lower() == selection
        ]
        if not matched and state.current_run_id.lower() == selection:
            matched = [current_run_dict]
        if not matched:
            msg = f"Unknown run_id '{run_selection}' for growbox '{growbox_name}'"
            raise KeyError(msg)
        selected_runs = matched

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
        for run_dict in selected_runs:
            snaps = run_dict.get("snapshots") or []
            if len(snaps) >= 2:
                rel_paths = [str(s["file_path"]) for s in snaps if s.get("file_path")]
                timelapse_rel = await async_generate_run_timelapse(
                    hass,
                    growbox_name=growbox_name,
                    run_id=str(run_dict.get("run_id") or "run"),
                    snapshot_rel_paths=rel_paths,
                )
                if timelapse_rel is not None:
                    run_dict["timelapse_path"] = timelapse_rel

    advisor_report = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=(
            unmet_demand_override
            if unmet_demand_override is not None
            else state.counters.unmet_demand
        ),
        active_phase=(
            advisor_phase_override if advisor_phase_override is not None else state.active_phase
        ),
    )

    return {
        "schema_version": EXPORT_SCHEMA_VERSION,
        "exported_at": now.isoformat(),
        "growbox": {
            "entry_id": entry.entry_id,
            "name": growbox_name,
            "genetics_type": str(entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
            "active_phase": state.active_phase.value,
            "operating_mode": state.operating_mode.value,
            "archived_runs_count": len(archived_runs),
        },
        "run_selection": selection,
        "statistics_available": statistics_available,
        "setup_advisor": advisor_report.to_dict(lang="en"),
        "runs": selected_runs,
    }


def format_export_markdown(growbox_exports: list[dict[str, Any]]) -> str:
    """Render one or more growbox run exports as a human-readable Markdown report."""
    lines: list[str] = ["# KrautControl Grow Run Report", ""]
    for gb_export in growbox_exports:
        gb = gb_export["growbox"]
        lines.append(f"## {gb['name']}")
        lines.append("")
        lines.append(
            f"- **Exported at:** `{gb_export['exported_at']}`"
            f" | **Genetics:** `{gb['genetics_type']}`"
            f" | **Active phase:** `{gb['active_phase']}`"
        )
        lines.append("")

        for run in gb_export.get("runs", ()):
            title_suffix = f" — {run['run_name']}" if run.get("run_name") else ""
            lines.append(f"### {run['run_id']}{title_suffix} ({run['status']})")
            lines.append("")
            lines.append("| Metric | Value |")
            lines.append("| --- | --- |")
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
            if run.get("average_stability_score") is not None:
                lines.append(f"| Stability score | {run['average_stability_score']}% |")
            lines.append("")

            phases = run.get("phase_history") or []
            if phases:
                lines.append("#### Phase Timeline")
                lines.append("")
                lines.append("| Phase | Started | Ended | Days | Recipe |")
                lines.append("| --- | --- | --- | --- | --- |")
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
                lines.append("#### Climate & Telemetry Statistics (HA Long-Term Statistics)")
                lines.append("")
                lines.append("| Metric | Min | Mean | Max | Unit | Days |")
                lines.append("| --- | --- | --- | --- | --- | --- |")
                for metric_key, summary in stats.items():
                    lines.append(
                        f"| `{metric_key}` | {_fmt_opt(summary.get('min'))} | "
                        f"{_fmt_opt(summary.get('mean'))} | {_fmt_opt(summary.get('max'))} | "
                        f"{summary.get('unit') or ''} | {summary.get('samples', 0)} |"
                    )
                lines.append("")

            if run.get("notes"):
                lines.append("#### Notes")
                lines.append("")
                lines.append(str(run["notes"]))
                lines.append("")

            journal = run.get("journal") or []
            if journal:
                lines.append(f"#### Grow Journal ({len(journal)})")
                lines.append("")
                for j_item in journal:
                    meta_parts = [
                        f"Day {j_item.get('run_day', 1)}",
                        f"`{j_item.get('phase', '')}` (day {j_item.get('phase_day', 1)})",
                        f"`{j_item.get('category', 'note')}`",
                    ]
                    j_metrics: list[str] = []
                    if j_item.get("canopy_temp_c") is not None:
                        j_metrics.append(f"{j_item['canopy_temp_c']} °C")
                    if j_item.get("canopy_rh_pct") is not None:
                        j_metrics.append(f"{j_item['canopy_rh_pct']}% RH")
                    if j_item.get("leaf_vpd_kpa") is not None:
                        j_metrics.append(f"{j_item['leaf_vpd_kpa']} kPa VPD")
                    if j_metrics:
                        meta_parts.append(" / ".join(j_metrics))
                    ts_short = str(j_item.get("timestamp_utc") or "")[:16].replace("T", " ")
                    prefix = f"`{ts_short}` · " if ts_short else ""
                    text_line = " ".join(str(j_item.get("text") or "").splitlines()).strip()
                    photo_suffix = (
                        f" ([photo](./{j_item['snapshot_path']}))"
                        if j_item.get("snapshot_path")
                        else ""
                    )
                    lines.append(
                        f"- {prefix}**{' · '.join(meta_parts)}:** {text_line}{photo_suffix}"
                    )
                lines.append("")

            if run.get("timelapse_path"):
                lines.append("#### Timelapse")
                lines.append("")
                lines.append(f"![Timelapse — {run['run_id']}](./{run['timelapse_path']})")
                lines.append("")

            snaps = run.get("snapshots") or []
            if snaps:
                lines.append(f"#### Grow Photos ({len(snaps)})")
                lines.append("")
                for snap in snaps:
                    caption_parts = [
                        f"Day {snap.get('run_day', 1)}",
                        f"{snap.get('phase', '')} (day {snap.get('phase_day', 1)})",
                    ]
                    metrics: list[str] = []
                    if snap.get("canopy_temp_c") is not None:
                        metrics.append(f"{snap['canopy_temp_c']} °C")
                    if snap.get("canopy_rh_pct") is not None:
                        metrics.append(f"{snap['canopy_rh_pct']}% RH")
                    if snap.get("leaf_vpd_kpa") is not None:
                        metrics.append(f"{snap['leaf_vpd_kpa']} kPa VPD")
                    if metrics:
                        caption_parts.append(" / ".join(metrics))
                    caption = " · ".join(caption_parts)
                    lines.append(f"![{caption}](./{snap['file_path']})")
                    lines.append("")

        advisor = gb_export.get("setup_advisor")
        if isinstance(advisor, dict):
            lines.append("### Setup Capabilities & Hardware Recommendations")
            lines.append("")
            lines.append("| Subsystem | Control Tier | Details |")
            lines.append("| --- | --- | --- |")
            for cap in advisor.get("capabilities", ()):
                lines.append(
                    f"| **{cap.get('label', '')}** | `{cap.get('tier_label', '')}` | "
                    f"{cap.get('detail', '')} |"
                )
            lines.append("")
            recs = advisor.get("recommendations") or []
            if recs:
                lines.append("#### Recommendations for Next Run")
                lines.append("")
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

    return "\n".join(lines).rstrip() + "\n"


def format_export_csv(growbox_exports: list[dict[str, Any]]) -> str:
    """Render growbox run summaries and climate averages as RFC-4180 CSV."""
    fieldnames = [
        "growbox",
        "run_id",
        "run_number",
        "run_name",
        "status",
        "genetics_type",
        "started_at",
        "finished_at",
        "total_days",
        "flower_days",
        "drying_days",
        "total_energy_kwh",
        "drying_energy_kwh",
        "estimated_cost",
        "currency",
        "average_stability_score",
        "canopy_temp_min",
        "canopy_temp_mean",
        "canopy_temp_max",
        "canopy_humidity_min",
        "canopy_humidity_mean",
        "canopy_humidity_max",
        "leaf_vpd_min",
        "leaf_vpd_mean",
        "leaf_vpd_max",
        "dli_mean",
        "snapshot_count",
        "timelapse_path",
        "journal_entry_count",
        "notes",
    ]
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fieldnames, lineterminator="\n")
    writer.writeheader()
    for gb_export in growbox_exports:
        gb_name = gb_export["growbox"]["name"]
        for run in gb_export.get("runs", ()):
            stats = run.get("statistics") or {}
            temp = stats.get("canopy_temperature") or {}
            rh = stats.get("canopy_humidity") or {}
            vpd = stats.get("leaf_vpd") or {}
            dli = stats.get("daily_light_integral") or {}
            writer.writerow(
                {
                    "growbox": _csv_safe_text(gb_name),
                    "run_id": _csv_safe_text(run.get("run_id", "")),
                    "run_number": run.get("run_number", ""),
                    "run_name": _csv_safe_text(run.get("run_name") or ""),
                    "status": _csv_safe_text(run.get("status", "")),
                    "genetics_type": _csv_safe_text(run.get("genetics_type") or ""),
                    "started_at": run.get("started_at") or "",
                    "finished_at": run.get("finished_at") or "",
                    "total_days": run.get("total_days", ""),
                    "flower_days": run.get("flower_days", ""),
                    "drying_days": (
                        run["drying_days"] if run.get("drying_days") is not None else ""
                    ),
                    "total_energy_kwh": run.get("total_energy_kwh", ""),
                    "drying_energy_kwh": (
                        run["drying_energy_kwh"] if run.get("drying_energy_kwh") is not None else ""
                    ),
                    "estimated_cost": (
                        run["estimated_cost"] if run.get("estimated_cost") is not None else ""
                    ),
                    "currency": _csv_safe_text(run.get("currency") or ""),
                    "average_stability_score": (
                        run["average_stability_score"]
                        if run.get("average_stability_score") is not None
                        else ""
                    ),
                    "canopy_temp_min": _csv_opt(temp.get("min")),
                    "canopy_temp_mean": _csv_opt(temp.get("mean")),
                    "canopy_temp_max": _csv_opt(temp.get("max")),
                    "canopy_humidity_min": _csv_opt(rh.get("min")),
                    "canopy_humidity_mean": _csv_opt(rh.get("mean")),
                    "canopy_humidity_max": _csv_opt(rh.get("max")),
                    "leaf_vpd_min": _csv_opt(vpd.get("min")),
                    "leaf_vpd_mean": _csv_opt(vpd.get("mean")),
                    "leaf_vpd_max": _csv_opt(vpd.get("max")),
                    "dli_mean": _csv_opt(dli.get("mean")),
                    "snapshot_count": len(run.get("snapshots") or ()),
                    "timelapse_path": _csv_safe_text(run.get("timelapse_path") or ""),
                    "journal_entry_count": len(run.get("journal") or ()),
                    "notes": _csv_safe_text(run.get("notes") or ""),
                }
            )
    return buf.getvalue()


def _md_table_cell(value: Any) -> str:
    """Escape pipes and line breaks for safe Markdown table cells."""
    if not value:
        return ""
    return " ".join(str(value).splitlines()).replace("|", "\\|").strip()


def _csv_safe_text(value: Any) -> str:
    """Neutralize leading spreadsheet formula characters (CSV formula injection)."""
    text = str(value) if value is not None else ""
    if not text:
        return text
    stripped = text.lstrip()
    if text[0] in ("\t", "\r", "\n") or (stripped and stripped[0] in ("=", "+", "-", "@", "|")):
        return f"'{text}"
    return text


async def async_save_export_file(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_label: str,
    export_format: str,
    payload: dict[str, Any],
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
    elif export_format == EXPORT_FORMAT_CSV:
        serialized = format_export_csv([payload])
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
    suffix = 1
    while True:
        filename = f"{base_name}.{ext}" if suffix == 1 else f"{base_name}_{suffix}.{ext}"
        candidate = (export_dir / filename).resolve()
        try:
            with candidate.open("x", encoding="utf-8") as fh:
                fh.write(content)
            return candidate
        except FileExistsError:
            suffix += 1


def _archived_runs_for_state(state: StoredGrowboxState) -> list[LastRunSummary]:
    if state.run_history:
        return list(state.run_history)
    if state.last_run_summary is not None:
        return [state.last_run_summary]
    return []


def _phase_record_to_export_dict(rec: PhaseRecord, *, now: datetime) -> dict[str, Any]:
    duration = rec.duration_days
    if duration is None:
        end_ref = rec.ended_at or now
        duration = max(1, int((end_ref - rec.started_at).total_seconds() // 86400) + 1)
    return {
        "phase": rec.phase,
        "started_at": rec.started_at.isoformat(),
        "ended_at": rec.ended_at.isoformat() if rec.ended_at is not None else None,
        "duration_days": duration,
        "custom_recipe_name": rec.custom_recipe_name,
    }


def _snapshot_record_to_export_dict(rec: RunSnapshotRecord) -> dict[str, Any]:
    return {
        "captured_at": rec.captured_at.isoformat(),
        "file_path": rec.file_path,
        "run_day": rec.run_day,
        "phase": rec.phase,
        "phase_day": rec.phase_day,
        "slot_key": rec.slot_key,
        "canopy_temp_c": rec.canopy_temp_c,
        "canopy_rh_pct": rec.canopy_rh_pct,
        "leaf_vpd_kpa": rec.leaf_vpd_kpa,
    }


def _journal_entry_to_export_dict(entry: RunJournalEntry) -> dict[str, Any]:
    return {
        "entry_id": entry.entry_id,
        "timestamp_utc": entry.timestamp_utc.isoformat(),
        "run_day": entry.run_day,
        "phase": entry.phase,
        "phase_day": entry.phase_day,
        "category": entry.category,
        "text": entry.text,
        "canopy_temp_c": entry.canopy_temp_c,
        "canopy_rh_pct": entry.canopy_rh_pct,
        "leaf_vpd_kpa": entry.leaf_vpd_kpa,
        "snapshot_path": entry.snapshot_path,
    }


def _archived_run_to_dict(run: LastRunSummary, *, currency: str) -> dict[str, Any]:
    return {
        "run_id": run.run_id,
        "run_number": run.run_number,
        "run_name": run.run_name,
        "status": "completed",
        "genetics_type": run.genetics_type,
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
        "journal": [_journal_entry_to_export_dict(item) for item in run.journal],
        "timelapse_path": run.timelapse_path,
        "notes": run.notes,
        "export_path": run.export_path,
    }


def _build_current_run_dict(
    *,
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    now: datetime,
    price_per_kwh: float,
    currency: str,
) -> dict[str, Any]:
    counters = state.counters
    total_days = (
        max(1, int((now - counters.run_started_at).total_seconds() // 86400) + 1)
        if counters.run_started_at is not None
        else 1
    )
    active_flower_days = 0
    if state.active_phase in _FLOWER_PHASES:
        anchor = state.flower_started_at or counters.phase_started_at
        if anchor is not None:
            active_flower_days = max(1, int((now - anchor).total_seconds() // 86400) + 1)
    flower_days = max(0, state.completed_flower_days) + active_flower_days
    kwh = round(counters.energy_kwh_current_run, 4)
    cost = round(kwh * max(0.0, price_per_kwh), 2)
    avg_stability = (
        round(counters.run_stability_sum_hours / counters.run_stability_hours, 2)
        if counters.run_stability_hours > 0.0
        else round(counters.stability_score_ema, 2)
    )
    phases = state.current_run_phase_history
    if not phases and counters.phase_started_at is not None:
        phases = [PhaseRecord(phase=state.active_phase.value, started_at=counters.phase_started_at)]
    return {
        "run_id": state.current_run_id,
        "run_number": max(1, state.run_counter),
        "run_name": state.current_run_name,
        "status": "active",
        "active_phase": state.active_phase.value,
        "genetics_type": str(entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
        "started_at": (
            counters.run_started_at.isoformat() if counters.run_started_at is not None else None
        ),
        "finished_at": None,
        "total_days": total_days,
        "flower_days": flower_days,
        "drying_days": None,
        "drying_energy_kwh": None,
        "drying_finished_at": None,
        "total_energy_kwh": kwh,
        "electricity_price_per_kwh": round(max(0.0, price_per_kwh), 4),
        "estimated_cost": cost,
        "currency": currency,
        "average_stability_score": avg_stability,
        "phase_history": [_phase_record_to_export_dict(rec, now=now) for rec in phases],
        "snapshots": [_snapshot_record_to_export_dict(rec) for rec in state.current_run_snapshots],
        "journal": [_journal_entry_to_export_dict(item) for item in state.current_run_journal],
        "timelapse_path": None,
        "notes": None,
        "export_path": None,
    }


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
                metrics[f"soil_moisture_{zone_slug}"] = by_uid[uid]

    return metrics


async def _async_query_period_statistics(
    hass: HomeAssistant,
    *,
    start_time: datetime,
    end_time: datetime,
    metric_entities: dict[str, str],
) -> tuple[bool, dict[str, dict[str, Any]]]:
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

    result: dict[str, dict[str, Any]] = {}
    for metric_key, entity_id in metric_entities.items():
        rows = raw_stats.get(entity_id)
        if not rows:
            continue
        mins: list[float] = []
        maxs: list[float] = []
        means: list[float] = []
        changes: list[float] = []
        daily_rows: list[dict[str, Any]] = []
        for row in rows:
            entry_row: dict[str, Any] = {}
            raw_start = row.get("start")
            if isinstance(raw_start, (int, float)):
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
                if isinstance(val, (int, float)) and not isinstance(val, bool):
                    fval = float(val)
                    bucket.append(fval)
                    entry_row[col] = round(fval, 3)
            if entry_row:
                daily_rows.append(entry_row)

        state_obj = hass.states.get(entity_id)
        unit = (
            str(state_obj.attributes.get("unit_of_measurement"))
            if state_obj is not None and state_obj.attributes.get("unit_of_measurement") is not None
            else None
        )
        result[metric_key] = {
            "entity_id": entity_id,
            "unit": unit,
            "samples": len(daily_rows),
            "min": round(min(mins), 2) if mins else None,
            "mean": round(sum(means) / len(means), 2) if means else None,
            "max": round(max(maxs), 2) if maxs else None,
            "total_change": round(sum(changes), 3) if changes else None,
            "daily": daily_rows,
        }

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


def _csv_opt(value: Any) -> str | float:
    return value if value is not None else ""
