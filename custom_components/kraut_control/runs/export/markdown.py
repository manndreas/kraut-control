"""Markdown report renderer for KrautControl grow run exports."""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from typing import Final, TypeIs
from urllib.parse import quote

from ...coercion import is_finite_number, is_strict_int, strict_finite_float
from ...engine.climate_series import render_unicode_sparkline
from ..context import format_climate_triplet
from ..export_schema import AiExportPayload, ExportPayload
from ..metrics import run_display_name

__all__ = ["format_export_markdown"]

_SPARKLINE_WIDTH: Final = 24
_BACKTICK_RUN_RE: Final = re.compile(r"`+")


def _is_non_text_sequence(value: object) -> TypeIs[Sequence[object]]:
    """Return True for a sequence excluding ``str``, ``bytes``, and ``bytearray``."""
    return isinstance(value, Sequence) and not isinstance(value, (str, bytes, bytearray))


def _strict_int(value: object) -> int | None:
    """Return a plain ``int`` for finite non-bool integers, else ``None``."""
    return int(value) if is_strict_int(value) and is_finite_number(value) else None


def _fmt_number(value: object) -> str | None:
    """Format a finite ``int``/``float`` (excluding ``bool``), normalizing ``-0.0`` to ``0.0``."""
    if not is_finite_number(value):
        return None
    if isinstance(value, int):
        return str(int(value))
    num = float(value)
    # Normalize IEEE-754 negative zero (-0.0) so Markdown never emits "-0.0".
    return "0.0" if num == 0.0 else str(num)


def _fmt_opt_number(value: object) -> str:
    return formatted if (formatted := _fmt_number(value)) is not None else "—"


def _md_inline(value: object) -> str:
    """Normalize a Markdown heading/inline string to a single trimmed line."""
    if value is None:
        return ""
    return " ".join(str(value).splitlines()).strip()


def _opt_inline(value: object) -> str:
    return _md_inline(value) if isinstance(value, str) else ""


def _md_code(value: object) -> str:
    """Format ``value`` as a CommonMark-safe inline code span (escaping embedded backticks)."""
    text = _md_inline(value)
    if not text:
        return ""
    longest_run = max((len(match.group(0)) for match in _BACKTICK_RUN_RE.finditer(text)), default=0)
    fence = "`" * (longest_run + 1)
    # CommonMark strips one leading+trailing space when padding a span starting/ending with `.
    if text.startswith("`") or text.endswith("`"):
        return f"{fence} {text} {fence}"
    return f"{fence}{text}{fence}"


def _opt_code(value: object) -> str:
    return _md_code(value) if isinstance(value, str) else ""


def _md_table_cell(value: object) -> str:
    """Escape pipes and line breaks for safe Markdown table cells."""
    return _md_inline(value).replace("|", "\\|")


def _opt_table_cell(value: object) -> str:
    return _md_table_cell(value) if isinstance(value, str) else ""


def _md_table_code(value: object, *, fallback: str = "—") -> str:
    """Format ``value`` as a table-safe inline code span, or ``fallback`` when empty."""
    code = _md_code(value)
    if not code:
        return fallback
    # GFM splits table columns on unescaped pipes even inside inline code spans.
    return code.replace("|", "\\|")


def _opt_table_code(value: object) -> str:
    return _md_table_code(value, fallback="") if isinstance(value, str) else ""


def _md_alt(value: object) -> str:
    """Normalize and escape brackets for safe Markdown image alt text."""
    return _md_inline(value).replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")


def _md_link_dest(rel_path: str) -> str:
    """Format a relative media path as a CommonMark-safe link destination."""
    clean = _md_inline(rel_path)
    while clean.startswith("./"):
        clean = clean[2:]
    if not clean:
        return ""
    return f"./{quote(clean, safe='/._-~')}"


def _run_heading_name(run: Mapping[str, object]) -> str:
    return _opt_inline(run.get("display_name")) or _md_inline(run_display_name(run, lang="en"))


def _format_climate_metric_triplet(item: Mapping[str, object]) -> str | None:
    return format_climate_triplet(
        strict_finite_float(item.get("canopy_temp_c")),
        strict_finite_float(item.get("canopy_rh_pct")),
        strict_finite_float(item.get("leaf_vpd_kpa")),
    )


def _append_run_outcome_rows(lines: list[str], run: Mapping[str, object]) -> None:
    if (energy_kwh := _fmt_number(run.get("total_energy_kwh"))) is not None:
        lines.append(f"| Energy | {energy_kwh} kWh |")
    if (cost_val := strict_finite_float(run.get("estimated_cost"))) is not None:
        curr = _opt_table_cell(run.get("currency"))
        # PEP 682 'z' coerces values that round to -0.00 (e.g. -0.001) into positive zero.
        cost_text = f"{cost_val:z.2f} {curr}".rstrip()
        lines.append(f"| Estimated cost | {cost_text} |")
    if (dry_yield := _fmt_number(run.get("dry_yield_grams"))) is not None:
        g_kwh = _fmt_number(run.get("yield_grams_per_kwh"))
        eff_extra = f" ({g_kwh} g/kWh)" if g_kwh is not None else ""
        lines.append(f"| Dry yield | {dry_yield} g{eff_extra} |")
    if (stability := _fmt_number(run.get("average_stability_score"))) is not None:
        lines.append(f"| Stability score | {stability}% |")


def _append_run_summary_table(lines: list[str], run: Mapping[str, object]) -> None:
    lines.extend(["| Metric | Value |", "| --- | --- |"])
    if run.get("run_type") == "mother":
        lines.append(f"| Run type | {_md_table_code('mother')} |")
    if cultivar := _opt_table_cell(run.get("cultivar")):
        lines.append(f"| Cultivar | {cultivar} |")
    if breeder := _opt_table_cell(run.get("breeder")):
        lines.append(f"| Breeder | {breeder} |")
    if genetics := _opt_table_code(run.get("genetics_type")):
        lines.append(f"| Genetics | {genetics} |")
    if (plants := _strict_int(run.get("plant_count"))) is not None:
        lines.append(f"| Plants | {plants} |")
    if substrate := _opt_table_cell(run.get("substrate_note")):
        lines.append(f"| Substrate | {substrate} |")
    if source_mother := _opt_table_cell(run.get("source_mother_label")):
        lines.append(f"| Source mother | {source_mother} |")
    if (cuttings_total := _strict_int(run.get("total_cuttings_taken"))) is not None and (
        cuttings_total > 0
    ):
        lines.append(f"| Cuttings taken | {cuttings_total} |")
    started_code = _opt_table_code(run.get("started_at")) or _md_table_code("n/a")
    finished_code = _opt_table_code(run.get("finished_at")) or _md_table_code("active")
    total_days = _strict_int(run.get("total_days"))
    flower_days = _strict_int(run.get("flower_days"))
    lines.append(f"| Started | {started_code} |")
    lines.append(f"| Finished | {finished_code} |")
    lines.append(f"| Total days | {total_days if total_days is not None else 0} |")
    lines.append(f"| Flower days | {flower_days if flower_days is not None else 0} |")
    if (harvest_day := _strict_int(run.get("expected_harvest_day"))) is not None:
        lines.append(f"| Expected harvest day | {harvest_day} |")
    if (drying_days := _strict_int(run.get("drying_days"))) is not None:
        dry_kwh = _fmt_number(run.get("drying_energy_kwh"))
        dry_extra = f" ({dry_kwh} kWh)" if dry_kwh is not None else ""
        day_word = "day" if drying_days == 1 else "days"
        lines.append(f"| Drying | {drying_days} {day_word}{dry_extra} |")
    _append_run_outcome_rows(lines, run)
    lines.append("")


def _extract_series_means(raw_series: object) -> list[float | None]:
    if not _is_non_text_sequence(raw_series):
        return []
    return [strict_finite_float(row.get("mean")) for row in raw_series if isinstance(row, Mapping)]


def _sparkline_for_metric(summary: Mapping[str, object]) -> str:
    spark = render_unicode_sparkline(
        _extract_series_means(summary.get("hourly")),
        max_width=_SPARKLINE_WIDTH,
    )
    if not spark:
        spark = render_unicode_sparkline(
            _extract_series_means(summary.get("daily")),
            max_width=_SPARKLINE_WIDTH,
        )
    return f"`{spark}`" if spark else "—"


def _fmt_period_cell(
    mean_val: object,
    min_val: object,
    max_val: object,
) -> str:
    mean_str = _fmt_number(mean_val)
    if mean_str is None:
        return "—"
    min_str = _fmt_number(min_val)
    max_str = _fmt_number(max_val)
    if min_str is not None and max_str is not None:
        return f"{mean_str} ({min_str}–{max_str})"
    return mean_str


def _fmt_signed_delta(value: object) -> str:
    if (num := strict_finite_float(value)) is None:
        return "—"
    # PEP 682 'z' prevents small negative values like -0.004 from rendering as "−0.00".
    formatted = f"{num:+z.2f}"
    return f"−{formatted[1:]}" if formatted.startswith("-") else formatted


def _append_day_night_summary_table(
    lines: list[str],
    stats: Mapping[str, object],
) -> None:
    rows: list[tuple[str, str, str, str, str]] = []
    for metric_key, summary in stats.items():
        if not isinstance(summary, Mapping):
            continue
        dn = summary.get("day_night_summary")
        if not isinstance(dn, Mapping):
            continue
        day_samples = _strict_int(dn.get("day_samples")) or 0
        night_samples = _strict_int(dn.get("night_samples")) or 0
        if day_samples <= 0 and night_samples <= 0:
            continue
        day_cell = _fmt_period_cell(dn.get("day_mean"), dn.get("day_min"), dn.get("day_max"))
        night_cell = _fmt_period_cell(
            dn.get("night_mean"), dn.get("night_min"), dn.get("night_max")
        )
        if day_cell == "—" and night_cell == "—":
            continue
        delta_cell = _fmt_signed_delta(dn.get("day_night_delta"))
        unit_cell = _opt_table_cell(summary.get("unit"))
        rows.append((_md_table_code(metric_key), day_cell, night_cell, delta_cell, unit_cell))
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
    for metric_cell, day_cell, night_cell, delta_cell, unit_cell in rows:
        lines.append(f"| {metric_cell} | {day_cell} | {night_cell} | {delta_cell} | {unit_cell} |")
    lines.append("")


def _append_phase_history_table(lines: list[str], raw_phases: object) -> None:
    if not _is_non_text_sequence(raw_phases):
        return
    phases = [ph for ph in raw_phases if isinstance(ph, Mapping)]
    if not phases:
        return
    lines.extend(
        [
            "#### Phase Timeline",
            "",
            "| Phase | Started | Ended | Days | Recipe |",
            "| --- | --- | --- | --- | --- |",
        ]
    )
    for ph in phases:
        phase_cell = _opt_table_code(ph.get("phase")) or "—"
        started_cell = _opt_table_code(ph.get("started_at")) or "—"
        ended_cell = _opt_table_code(ph.get("ended_at")) or _md_table_code("active")
        days_cell = _fmt_opt_number(ph.get("duration_days"))
        recipe_cell = _opt_table_cell(ph.get("custom_recipe_name"))
        lines.append(
            f"| {phase_cell} | {started_cell} | {ended_cell} | {days_cell} | {recipe_cell} |"
        )
    lines.append("")


def _append_statistics_table(lines: list[str], raw_stats: object) -> None:
    if not isinstance(raw_stats, Mapping):
        return
    stat_items = [
        (metric_key, summary)
        for metric_key, summary in raw_stats.items()
        if isinstance(summary, Mapping)
    ]
    if not stat_items:
        return
    lines.extend(
        [
            "#### Climate & Telemetry Statistics (HA Long-Term Statistics)",
            "",
            "| Metric | Min | Mean | Max | Trend | Coverage | Unit | Samples |",
            "| --- | --- | --- | --- | --- | --- | --- | --- |",
        ]
    )
    for metric_key, summary in stat_items:
        cov = strict_finite_float(summary.get("coverage_pct"))
        cov_cell = f"{cov:z.1f}%" if cov is not None else "—"
        unit_cell = _opt_table_cell(summary.get("unit"))
        samples = _strict_int(summary.get("samples"))
        lines.append(
            f"| {_md_table_code(metric_key)} | {_fmt_opt_number(summary.get('min'))} | "
            f"{_fmt_opt_number(summary.get('mean'))} | {_fmt_opt_number(summary.get('max'))} | "
            f"{_sparkline_for_metric(summary)} | {cov_cell} | "
            f"{unit_cell} | {samples if samples is not None else 0} |"
        )
    lines.append("")
    _append_day_night_summary_table(lines, raw_stats)


def _append_run_phases_and_stats(lines: list[str], run: Mapping[str, object]) -> None:
    _append_phase_history_table(lines, run.get("phase_history"))
    _append_statistics_table(lines, run.get("statistics"))


def _format_journal_photo_suffix(
    j_item: Mapping[str, object],
    map_media: Callable[[str], str],
) -> str:
    raw_paths = j_item.get("snapshot_paths")
    if not _is_non_text_sequence(raw_paths):
        return ""
    destinations = [
        dest
        for path in raw_paths
        if isinstance(path, str) and path.strip() and (dest := _md_link_dest(map_media(path)))
    ]
    if len(destinations) == 1:
        return f" ([photo]({destinations[0]}))"
    if len(destinations) > 1:
        links = ", ".join(
            f"[photo {idx}]({dest})" for idx, dest in enumerate(destinations, start=1)
        )
        return f" ({links})"
    return ""


def _append_run_timelapse_markdown(
    lines: list[str],
    run: Mapping[str, object],
    map_media: Callable[[str], str],
) -> None:
    raw_tls = run.get("timelapse_paths")
    if not isinstance(raw_tls, Mapping) or not raw_tls:
        return
    tl_entries: list[tuple[str | None, str]] = []
    seen_tl: set[str] = set()
    ordered_tls = sorted(
        (
            (cam_id, tl_rel)
            for cam_id, tl_rel in raw_tls.items()
            if isinstance(tl_rel, str) and tl_rel.strip()
        ),
        key=lambda kv: (0 if kv[1].endswith("/timelapse.gif") else 1, str(kv[0])),
    )
    for cam_id, tl_rel in ordered_tls:
        if tl_rel in seen_tl:
            continue
        dest = _md_link_dest(map_media(tl_rel))
        if not dest:
            continue
        label = (
            None
            if (cam_id == "primary" or tl_rel.endswith("/timelapse.gif"))
            else _md_inline(cam_id)
        )
        tl_entries.append((label or None, dest))
        seen_tl.add(tl_rel)
    if not tl_entries:
        return
    tl_title = _md_alt(_run_heading_name(run))
    lines.extend(["#### Timelapse", ""])
    for cam_label, dest in tl_entries:
        suffix = f" ({_md_alt(cam_label)})" if cam_label else ""
        lines.append(f"![Timelapse — {tl_title}{suffix}]({dest})")
        lines.append("")


def _append_run_photos_markdown(
    lines: list[str],
    raw_snaps: object,
    map_media: Callable[[str], str],
) -> None:
    if not _is_non_text_sequence(raw_snaps):
        return
    valid_snaps: list[tuple[Mapping[str, object], str]] = []
    for snap in raw_snaps:
        if not isinstance(snap, Mapping):
            continue
        raw_path = snap.get("file_path")
        if not isinstance(raw_path, str) or not raw_path.strip():
            continue
        if dest := _md_link_dest(map_media(raw_path)):
            valid_snaps.append((snap, dest))
    if not valid_snaps:
        return
    lines.extend([f"#### Grow Photos ({len(valid_snaps)})", ""])
    for snap, dest in valid_snaps:
        run_day = _strict_int(snap.get("run_day"))
        phase_day = _strict_int(snap.get("phase_day"))
        phase_label = _opt_inline(snap.get("phase"))
        phase_part = (
            f"{phase_label} (day {phase_day if phase_day is not None else 1})"
            if phase_label
            else f"day {phase_day if phase_day is not None else 1}"
        )
        caption_parts = [
            f"Day {run_day if run_day is not None else 1}",
            phase_part,
        ]
        cam_label = _opt_inline(snap.get("camera_label")) or _opt_inline(snap.get("camera_id"))
        if cam_label:
            caption_parts.append(cam_label)
        if snap.get("starred") is True:
            caption_parts.append("★")
        if metric_str := _format_climate_metric_triplet(snap):
            caption_parts.append(metric_str)
        caption = _md_alt(" · ".join(caption_parts))
        lines.append(f"![{caption}]({dest})")
        if note := _opt_inline(snap.get("note")):
            lines.append(f"_{note}_")
        lines.append("")


def _format_trichome_badge(raw_trich: object) -> str | None:
    if not isinstance(raw_trich, Mapping):
        return None
    clear = _fmt_number(raw_trich.get("clear_pct"))
    cloudy = _fmt_number(raw_trich.get("cloudy_pct"))
    amber = _fmt_number(raw_trich.get("amber_pct"))
    if clear is None and cloudy is None and amber is None:
        return None
    return f"[Trichomes: {clear or '0'}% clear / {cloudy or '0'}% cloudy / {amber or '0'}% amber]"


def _format_ai_provenance_parts(ai_meta: Mapping[str, object]) -> list[str]:
    prov: list[str] = []
    if model_code := _opt_code(ai_meta.get("ai_task_entity")):
        prov.append(f"model {model_code}")
    if lang_code := _opt_code(ai_meta.get("language")):
        prov.append(f"lang {lang_code}")
    turn_count = _strict_int(ai_meta.get("turn_count"))
    if turn_count is not None and turn_count > 1:
        prov.append(f"{turn_count} turns")
    if ai_meta.get("camera_attached") is True:
        prov.append("camera attached")
    raw_sections = ai_meta.get("included_sections")
    if _is_non_text_sequence(raw_sections):
        clean_sections = [sec for raw in raw_sections if (sec := _opt_inline(raw))]
        if clean_sections:
            prov.append(f"sections: {', '.join(clean_sections)}")
    return prov


def _format_journal_meta_parts(j_item: Mapping[str, object]) -> list[str]:
    run_day = _strict_int(j_item.get("run_day"))
    phase_day = _strict_int(j_item.get("phase_day"))
    phase_code = _opt_code(j_item.get("phase"))
    phase_part = (
        f"{phase_code} (day {phase_day if phase_day is not None else 1})"
        if phase_code
        else f"day {phase_day if phase_day is not None else 1}"
    )
    meta_parts = [f"Day {run_day if run_day is not None else 1}", phase_part]
    raw_tags = j_item.get("tags")
    tag_codes = (
        [code for tag in raw_tags if (code := _opt_code(tag))]
        if _is_non_text_sequence(raw_tags)
        else []
    )
    if tag_codes:
        meta_parts.append(", ".join(tag_codes))
    elif cat_code := _opt_code(j_item.get("category")):
        meta_parts.append(cat_code)
    if j_item.get("starred") is True:
        meta_parts.append("★")
    if isinstance(j_item.get("ai_metadata"), Mapping):
        meta_parts.append("[AI-generated]")
    if trich_badge := _format_trichome_badge(j_item.get("trichome_reading")):
        meta_parts.append(trich_badge)
    if (cuttings_cnt := _strict_int(j_item.get("cuttings_count"))) is not None and cuttings_cnt > 0:
        meta_parts.append(f"[Cuttings: {cuttings_cnt}]")
    if metric_str := _format_climate_metric_triplet(j_item):
        meta_parts.append(metric_str)
    return meta_parts


def _extract_journal_title_and_content(j_item: Mapping[str, object]) -> tuple[str, str]:
    """Extract ``(inline_title, raw_content)`` from canonical or legacy journal dicts."""
    if "title" in j_item or "content" in j_item:
        title_line = _opt_inline(j_item.get("title"))
        raw_content = j_item.get("content")
        content = raw_content.strip() if isinstance(raw_content, str) else ""
        return title_line, content
    # Graceful fallback when a caller passes a legacy v1.4 {text, body} dict directly.
    raw_text = j_item.get("text")
    raw_body = j_item.get("body")
    text = raw_text.strip() if isinstance(raw_text, str) else ""
    body = raw_body.strip() if isinstance(raw_body, str) else ""
    if text and body:
        if "\n" not in text and "\r" not in text:
            return _md_inline(text), body
        return "", f"{text}\n\n{body}"
    return "", text or body


def _append_journal_entry_markdown(
    lines: list[str],
    j_item: Mapping[str, object],
    map_media: Callable[[str], str],
) -> None:
    meta_parts = _format_journal_meta_parts(j_item)
    raw_ts = _opt_inline(j_item.get("timestamp_utc"))
    ts_code = _md_code(raw_ts[:16].replace("T", " ")) if raw_ts else ""
    prefix = f"{ts_code} · " if ts_code else ""
    title_line, content = _extract_journal_title_and_content(j_item)
    photo_suffix = _format_journal_photo_suffix(j_item, map_media)
    is_multiline_content = "\n" in content or "\r" in content

    if title_line:
        lines.append(f"- {prefix}**{' · '.join(meta_parts)}:** **{title_line}**{photo_suffix}")
        blockquote_content = content
    elif content and not is_multiline_content:
        lines.append(f"- {prefix}**{' · '.join(meta_parts)}:** {_md_inline(content)}{photo_suffix}")
        blockquote_content = ""
    else:
        lines.append(f"- {prefix}**{' · '.join(meta_parts)}**{photo_suffix}")
        blockquote_content = content

    ai_meta = j_item.get("ai_metadata")
    if isinstance(ai_meta, Mapping):
        prov = _format_ai_provenance_parts(ai_meta)
        if prov:
            lines.append(f"  > _AI provenance: {' · '.join(prov)}_")
    if blockquote_content:
        for content_line in blockquote_content.splitlines():
            lines.append(f"  > {content_line}" if content_line.strip() else "  >")


def _append_run_journal_and_media(
    lines: list[str],
    run: Mapping[str, object],
    *,
    photo_path_map: Mapping[str, str] | None,
) -> None:
    def _map_media(rel_path: str) -> str:
        if photo_path_map and rel_path in photo_path_map:
            return photo_path_map[rel_path]
        return rel_path

    raw_notes = run.get("notes")
    if isinstance(raw_notes, str) and (clean_notes := "\n".join(raw_notes.strip().splitlines())):
        lines.extend(["#### Notes", "", clean_notes, ""])

    raw_journal = run.get("journal")
    if _is_non_text_sequence(raw_journal):
        journal = [item for item in raw_journal if isinstance(item, Mapping)]
        if journal:
            lines.extend([f"#### Grow Journal ({len(journal)})", ""])
            for j_item in journal:
                _append_journal_entry_markdown(lines, j_item, _map_media)
            lines.append("")

    _append_run_timelapse_markdown(lines, run, _map_media)
    _append_run_photos_markdown(lines, run.get("snapshots"), _map_media)


def _format_setup_recommendation(rec: Mapping[str, object]) -> str | None:
    priority = _opt_inline(rec.get("priority")) or "P3"
    title = _opt_inline(rec.get("title"))
    reason = _opt_inline(rec.get("reason"))
    if not title and not reason:
        return None
    if title and reason:
        return f"- **[{priority}] {title}:** {reason}"
    if title:
        return f"- **[{priority}] {title}**"
    return f"- **[{priority}]** {reason}"


def _append_setup_advisor_markdown(lines: list[str], advisor: Mapping[str, object]) -> None:
    raw_caps = advisor.get("capabilities")
    caps = (
        [cap for cap in raw_caps if isinstance(cap, Mapping)]
        if _is_non_text_sequence(raw_caps)
        else []
    )
    raw_recs = advisor.get("recommendations")
    rec_lines = (
        [
            line
            for rec in raw_recs
            if isinstance(rec, Mapping) and (line := _format_setup_recommendation(rec)) is not None
        ]
        if _is_non_text_sequence(raw_recs)
        else []
    )
    warmup_complete = advisor.get("warmup_complete") is True
    if not caps and not rec_lines and not warmup_complete:
        return

    lines.extend(["### Setup Capabilities & Hardware Recommendations", ""])
    if caps:
        lines.extend(
            [
                "| Subsystem | Control Tier | Details |",
                "| --- | --- | --- |",
            ]
        )
        for cap in caps:
            label = _opt_table_cell(cap.get("label"))
            label_cell = f"**{label}**" if label else "—"
            tier_cell = _opt_table_code(cap.get("tier_label")) or "—"
            detail_cell = _opt_table_cell(cap.get("detail"))
            lines.append(f"| {label_cell} | {tier_cell} | {detail_cell} |")
        lines.append("")

    if rec_lines:
        lines.extend(["#### Recommendations for Next Run", "", *rec_lines, ""])
    elif warmup_complete:
        observed_hours = _fmt_number(advisor.get("observed_hours")) or "0"
        lines.append(
            f"**Your current setup covers your room environment well "
            f"({observed_hours} h observed) — no hardware upgrade needed ✓**"
        )
        lines.append("")


def _append_growbox_header(lines: list[str], gb_export: Mapping[str, object]) -> None:
    raw_gb = gb_export.get("growbox")
    gb: Mapping[str, object] = raw_gb if isinstance(raw_gb, Mapping) else {}
    gb_name = _opt_inline(gb.get("name")) or "Growbox"
    lines.extend([f"## {gb_name}", ""])

    header_parts: list[str] = []
    if exported_at := _opt_code(gb_export.get("exported_at")):
        header_parts.append(f"**Exported at:** {exported_at}")
    if genetics := _opt_code(gb.get("genetics_type")):
        header_parts.append(f"**Genetics:** {genetics}")
    if active_phase := _opt_code(gb.get("active_phase")):
        header_parts.append(f"**Active phase:** {active_phase}")
    if op_mode := _opt_code(gb.get("operating_mode")):
        header_parts.append(f"**Operating mode:** {op_mode}")
    if stats_res := _opt_code(gb_export.get("statistics_resolution")):
        header_parts.append(f"**Statistics:** {stats_res}")
    if header_parts:
        lines.extend([f"- {' | '.join(header_parts)}", ""])

    if stats_warning := _opt_inline(gb_export.get("statistics_warning")):
        lines.extend([f"> **Recorder statistics note:** {stats_warning}", ""])


def format_export_markdown(
    growbox_exports: Sequence[ExportPayload | AiExportPayload | Mapping[str, object]],
    *,
    photo_path_map: Mapping[str, str] | None = None,
) -> str:
    """Render one or more growbox run exports as a human-readable Markdown report."""
    lines: list[str] = ["# KrautControl Grow Run Report", ""]
    if _is_non_text_sequence(growbox_exports):
        for gb_export in growbox_exports:
            if not isinstance(gb_export, Mapping):
                continue
            _append_growbox_header(lines, gb_export)

            raw_runs = gb_export.get("runs")
            if _is_non_text_sequence(raw_runs):
                for run in raw_runs:
                    if not isinstance(run, Mapping):
                        continue
                    heading_name = _run_heading_name(run)
                    status_str = _opt_inline(run.get("status"))
                    heading = (
                        f"### {heading_name} ({status_str})"
                        if status_str
                        else f"### {heading_name}"
                    )
                    lines.extend([heading, ""])
                    _append_run_summary_table(lines, run)
                    _append_run_phases_and_stats(lines, run)
                    _append_run_journal_and_media(lines, run, photo_path_map=photo_path_map)

            advisor = gb_export.get("setup_advisor")
            if isinstance(advisor, Mapping):
                _append_setup_advisor_markdown(lines, advisor)

    return "\n".join(lines).rstrip() + "\n"
