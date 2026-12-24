"""Markdown report renderer for KrautControl grow run exports."""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Mapping, Sequence
from typing import Any, Final

from ...engine.climate_series import render_unicode_sparkline
from ..export_schema import AiExportPayload, ExportPayload
from ..metrics import run_display_name

_SPARKLINE_WIDTH: Final = 24


def _md_inline(value: Any) -> str:
    """Normalize a Markdown heading/inline string to a single trimmed line."""
    if not value:
        return ""
    return " ".join(str(value).splitlines()).strip()


def _md_code(value: Any) -> str:
    """Format ``value`` as a CommonMark-safe inline code span (escaping embedded backticks)."""
    text = _md_inline(value)
    longest_run = max((len(run) for run in re.findall(r"`+", text)), default=0)
    fence = "`" * (longest_run + 1)
    if text.startswith("`") or text.endswith("`"):
        return f"{fence} {text} {fence}"
    return f"{fence}{text}{fence}"


def _md_table_cell(value: Any) -> str:
    """Escape pipes and line breaks for safe Markdown table cells."""
    if not value:
        return ""
    return " ".join(str(value).splitlines()).replace("|", "\\|").strip()


def _fmt_opt(value: Any) -> str:
    return str(value) if value is not None else "—"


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
    map_media: Callable[[str], str],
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
    map_media: Callable[[str], str],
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
    map_media: Callable[[str], str],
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


def _format_ai_provenance_parts(ai_meta: Mapping[str, Any]) -> list[str]:
    prov: list[str] = []
    if ai_meta.get("ai_task_entity"):
        prov.append(f"model {_md_code(ai_meta['ai_task_entity'])}")
    if ai_meta.get("language"):
        prov.append(f"lang {_md_code(ai_meta['language'])}")
    if isinstance(ai_meta.get("turn_count"), int) and ai_meta["turn_count"] > 1:
        prov.append(f"{ai_meta['turn_count']} turns")
    if ai_meta.get("camera_attached"):
        prov.append("camera attached")
    if isinstance(ai_meta.get("included_sections"), list) and ai_meta["included_sections"]:
        prov.append(f"sections: {', '.join(str(s) for s in ai_meta['included_sections'])}")
    return prov


def _append_journal_entry_markdown(
    lines: list[str],
    j_item: Mapping[str, Any],
    map_media: Callable[[str], str],
) -> None:
    meta_parts = [
        f"Day {j_item.get('run_day', 1)}",
        f"`{j_item.get('phase', '')}` (day {j_item.get('phase_day', 1)})",
    ]
    raw_tags = j_item.get("tags")
    if isinstance(raw_tags, list) and raw_tags:
        meta_parts.append(", ".join(_md_code(tag) for tag in raw_tags if tag))
    elif j_item.get("category"):
        meta_parts.append(_md_code(j_item["category"]))
    if j_item.get("starred"):
        meta_parts.append("★")
    ai_meta = j_item.get("ai_metadata")
    if isinstance(ai_meta, Mapping):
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
    if text_line:
        lines.append(f"- {prefix}**{' · '.join(meta_parts)}:** {text_line}{photo_suffix}")
    else:
        lines.append(f"- {prefix}**{' · '.join(meta_parts)}**{photo_suffix}")
    if isinstance(ai_meta, Mapping):
        prov = _format_ai_provenance_parts(ai_meta)
        if prov:
            lines.append(f"  > _AI provenance: {' · '.join(prov)}_")
    raw_body = j_item.get("body")
    if isinstance(raw_body, str) and raw_body.strip():
        for body_line in raw_body.strip().splitlines():
            lines.append(f"  > {body_line}" if body_line.strip() else "  >")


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
        op_mode = gb.get("operating_mode")
        mode_extra = (
            f" | **Operating mode:** `{op_mode}`" if isinstance(op_mode, str) and op_mode else ""
        )
        lines.extend(
            [
                f"## {_md_inline(gb['name'])}",
                "",
                f"- **Exported at:** `{gb_export['exported_at']}`"
                f" | **Genetics:** `{gb['genetics_type']}`"
                f" | **Active phase:** `{gb['active_phase']}`"
                f"{mode_extra}"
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
