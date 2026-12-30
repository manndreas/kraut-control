"""Unit tests for KrautControl Markdown grow-report rendering."""

from __future__ import annotations

from types import MappingProxyType
from typing import cast

import pytest

from custom_components.kraut_control.runs.export import markdown as markdown_mod
from custom_components.kraut_control.runs.export.markdown import (
    _append_day_night_summary_table,
    _append_run_phases_and_stats,
    _fmt_period_cell,
    _fmt_signed_delta,
    _md_alt,
    _md_code,
    _md_inline,
    _md_link_dest,
    _md_table_cell,
    _md_table_code,
    _sparkline_for_metric,
    format_export_markdown,
)


class _HostileInt(int):
    """Int subclass with a Markdown-breaking __str__ to verify plain int coercion."""

    def __str__(self) -> str:
        return "99 | `injected`\n## Evil"


class _HostileFloat(float):
    """Float subclass with a Markdown-breaking __str__ to verify plain float coercion."""

    def __str__(self) -> str:
        return "99.9 | `injected`\n## Evil"


def test_markdown_module_all() -> None:
    """Module exports only format_export_markdown in __all__."""
    assert markdown_mod.__all__ == ["format_export_markdown"]


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, ""),
        ("", ""),
        ("   \r\n\t  ", ""),
        (0, "0"),
        ("Line 1\nLine 2", "Line 1 Line 2"),
        ("Line 1\r\nLine 2", "Line 1 Line 2"),
        ("Line 1\rLine 2", "Line 1 Line 2"),
        ("Line 1\u2028Line 2\u2029Line 3", "Line 1 Line 2 Line 3"),
    ],
)
def test_md_inline_normalizes_line_breaks_and_none(raw: object, expected: str) -> None:
    """_md_inline flattens Unicode line breaks and preserves numeric zero."""
    assert _md_inline(raw) == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, ""),
        ("", ""),
        ("   \r\n\t  ", ""),
        ("photoperiod", "`photoperiod`"),
        ("  spaced  ", "`spaced`"),
        ("a`b", "``a`b``"),
        ("`leading", "`` `leading ``"),
        ("trailing`", "`` trailing` ``"),
        ("`quoted`", "`` `quoted` ``"),
        ("  `padded`  ", "`` `padded` ``"),
        ("`", "`` ` ``"),
        ("x``y", "```x``y```"),
        ("line1\r\n`line2`", "`` line1 `line2` ``"),
    ],
)
def test_md_code_escapes_backticks_and_drops_empty_spans(raw: object, expected: str) -> None:
    """_md_code emits CommonMark-safe code spans and never emits empty `` pairs."""
    assert _md_code(raw) == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, ""),
        ("", ""),
        (0, "0"),
        ("A | B", "A \\| B"),
        ("A | B\r\nC | D", "A \\| B C \\| D"),
        ("  |  ", "\\|"),
    ],
)
def test_md_table_cell_escapes_pipes_and_newlines(raw: object, expected: str) -> None:
    """_md_table_cell flattens line breaks and escapes every pipe."""
    assert _md_table_cell(raw) == expected


@pytest.mark.parametrize(
    ("raw", "fallback", "expected"),
    [
        (None, "—", "—"),
        ("   ", "—", "—"),
        ("", "", ""),
        ("canopy_temp", "—", "`canopy_temp`"),
        ("a|b", "—", "`a\\|b`"),
        ("a|`b", "—", "``a\\|`b``"),
        ("`|", "—", "`` `\\| ``"),
        ("metric\r\n|x", "—", "`metric \\|x`"),
    ],
)
def test_md_table_code_escapes_pipes_inside_code_spans(
    raw: object, fallback: str, expected: str
) -> None:
    """_md_table_code escapes pipes inside GFM table code spans and falls back when empty."""
    assert _md_table_code(raw, fallback=fallback) == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Simple Title", "Simple Title"),
        ("Tent [Main]", "Tent \\[Main\\]"),
        ("Bad \\] alt\nline2", "Bad \\\\\\] alt line2"),
    ],
)
def test_md_alt_escapes_brackets_and_backslashes(raw: str, expected: str) -> None:
    """_md_alt prevents brackets and backslashes from closing Markdown image syntax."""
    assert _md_alt(raw) == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("snapshots/tent/run_001/day001.jpg", "./snapshots/tent/run_001/day001.jpg"),
        ("./photos/cam1.jpg", "./photos/cam1.jpg"),
        ("././photos/cam1.jpg", "./photos/cam1.jpg"),
        ("   ", ""),
        ("./", ""),
        ("photos/my photo (1).jpg", "./photos/my%20photo%20%281%29.jpg"),
        ("photos/a`b#2?x=1.jpg", "./photos/a%60b%232%3Fx%3D1.jpg"),
        (
            "photos/x.jpg)\n[evil](https://example.com",
            "./photos/x.jpg%29%20%5Bevil%5D%28https%3A//example.com",
        ),
    ],
)
def test_md_link_dest_encodes_unsafe_path_characters(raw: str, expected: str) -> None:
    """_md_link_dest preserves clean paths and percent-encodes spaces, parens, and backticks."""
    assert _md_link_dest(raw) == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (1.25, "+1.25"),
        (-1.25, "−1.25"),
        (0, "+0.00"),
        (0.0, "+0.00"),
        (-0.0, "+0.00"),
        (-0.004, "+0.00"),
        (0.004, "+0.00"),
        (-0.006, "−0.01"),
        (None, "—"),
        (True, "—"),
        (False, "—"),
        (float("nan"), "—"),
        (float("inf"), "—"),
        (float("-inf"), "—"),
        ("1.25", "—"),
        (10**400, "—"),
    ],
)
def test_fmt_signed_delta_normalizes_negative_zero_and_rejects_invalid(
    raw: object, expected: str
) -> None:
    """_fmt_signed_delta never renders −0.00 and rejects bool/NaN/Inf/huge ints."""
    assert _fmt_signed_delta(raw) == expected


@pytest.mark.parametrize(
    ("mean_val", "min_val", "max_val", "expected"),
    [
        (25.0, 24.5, 25.5, "25.0 (24.5–25.5)"),
        (-0.0, -0.0, 0.0, "0.0 (0.0–0.0)"),
        (20, 18, 22, "20 (18–22)"),
        (19.0, None, None, "19.0"),
        (19.0, True, 22.0, "19.0"),
        (19.0, 18.0, float("nan"), "19.0"),
        (None, 18.0, 22.0, "—"),
        (True, 18.0, 22.0, "—"),
        (float("nan"), 18.0, 22.0, "—"),
        (float("inf"), 18.0, 22.0, "—"),
    ],
)
def test_fmt_period_cell_handles_negative_zero_and_invalid_bounds(
    mean_val: object,
    min_val: object,
    max_val: object,
    expected: str,
) -> None:
    """_fmt_period_cell formats finite ranges, normalizes -0.0, and ignores invalid bounds."""
    assert _fmt_period_cell(mean_val, min_val, max_val) == expected


@pytest.mark.parametrize(
    ("bad_hourly",),
    [
        ("24.0, 25.0",),
        (b"hourly-bytes",),
        (bytearray(b"hourly-bytearray"),),
        (42,),
        ({"mean": 24.0},),
        (["not-a-mapping", "also-not"],),
        ([{"mean": 24.0}],),
    ],
)
def test_sparkline_rejects_bare_text_or_invalid_hourly_and_falls_back_to_daily(
    bad_hourly: object,
) -> None:
    """Bare str/bytes/bytearray or degenerate hourly series fall back cleanly to daily."""
    summary = {
        "hourly": bad_hourly,
        "daily": ({"mean": 20.0}, {"mean": 24.0}, {"mean": 28.0}),
    }
    assert _sparkline_for_metric(summary) == "`▁▅█`"


def test_sparkline_prefers_hourly_and_handles_invalid_daily() -> None:
    """Valid hourly series wins over daily; invalid daily returns em-dash."""
    hourly_wins = {
        "hourly": [{"mean": 10.0}, {"mean": 20.0}],
        "daily": [{"mean": 20.0}, {"mean": 20.0}, {"mean": 20.0}],
    }
    assert _sparkline_for_metric(hourly_wins) == "`▁█`"

    assert _sparkline_for_metric({"hourly": "invalid", "daily": "also-invalid"}) == "—"
    assert _sparkline_for_metric({"hourly": None, "daily": [{"mean": float("nan")}]}) == "—"


def test_format_export_markdown_escapes_headers_summary_and_normalizes_numbers() -> None:
    """Headers, summary tables, costs, energy, yield, and durations escape and sanitize cleanly."""
    payload: dict[str, object] = {
        "exported_at": "2026-07-01T12:00:00+00:00`hdr",
        "statistics_resolution": "hour`res\nline2",
        "statistics_warning": "Partial coverage\r\nsecond line",
        "growbox": {
            "name": "Tent `Alpha`\r\nLine 2",
            "genetics_type": "photo`period",
            "active_phase": "late_flower`1",
            "operating_mode": "auto`pilot",
        },
        "runs": [
            {
                "display_name": "Batch\r\n`#1`",
                "status": "completed\ninjected",
                "cultivar": "Alpine | Kraut\nCut",
                "breeder": "Breeder | Co",
                "genetics_type": "auto|`photo",
                "plant_count": _HostileInt(4),
                "substrate_note": "Coco | Perlite\n70/30",
                "started_at": "2026-05-01`start|1",
                "finished_at": "2026-07-01`end|2",
                "total_days": _HostileInt(62),
                "flower_days": _HostileInt(42),
                "expected_harvest_day": _HostileInt(63),
                "drying_days": 1,
                "drying_energy_kwh": -0.0,
                "total_energy_kwh": -0.0,
                "estimated_cost": -0.001,
                "currency": "EUR|USD\nzone",
                "dry_yield_grams": _HostileFloat(150.5),
                "yield_grams_per_kwh": -0.0,
                "average_stability_score": -0.0,
            },
            {
                "run_id": "run-002",
                "run_number": 2,
                "display_name": "   ",
                "status": "",
                "plant_count": True,
                "total_days": float("nan"),
                "flower_days": True,
                "expected_harvest_day": 10**400,
                "drying_days": True,
                "total_energy_kwh": float("inf"),
                "estimated_cost": float("nan"),
                "dry_yield_grams": True,
                "average_stability_score": float("-inf"),
            },
            {
                "run_id": "run-003",
                "run_number": 3,
                "status": "completed",
                "drying_days": 0,
                "drying_energy_kwh": float("nan"),
                "estimated_cost": -0.0,
                "currency": None,
                "dry_yield_grams": 100.0,
                "yield_grams_per_kwh": True,
            },
        ],
    }

    md = format_export_markdown([payload])

    assert "## Tent `Alpha` Line 2" in md
    assert (
        "- **Exported at:** ``2026-07-01T12:00:00+00:00`hdr``"
        " | **Genetics:** ``photo`period``"
        " | **Active phase:** ``late_flower`1``"
        " | **Operating mode:** ``auto`pilot``"
        " | **Statistics:** ``hour`res line2``"
    ) in md
    assert "> **Recorder statistics note:** Partial coverage second line" in md
    assert "### Batch `#1` (completed injected)" in md
    assert "| Cultivar | Alpine \\| Kraut Cut |" in md
    assert "| Breeder | Breeder \\| Co |" in md
    assert "| Genetics | ``auto\\|`photo`` |" in md
    assert "| Plants | 4 |" in md
    assert "| Substrate | Coco \\| Perlite 70/30 |" in md
    assert "| Started | ``2026-05-01`start\\|1`` |" in md
    assert "| Finished | ``2026-07-01`end\\|2`` |" in md
    assert "| Total days | 62 |" in md
    assert "| Flower days | 42 |" in md
    assert "| Expected harvest day | 63 |" in md
    assert "| Drying | 1 day (0.0 kWh) |" in md
    assert "| Energy | 0.0 kWh |" in md
    assert "| Estimated cost | 0.00 EUR\\|USD zone |" in md
    assert "| Dry yield | 150.5 g (0.0 g/kWh) |" in md
    assert "| Stability score | 0.0% |" in md
    assert "injected`\n" not in md

    # Second run falls back cleanly when display_name is blank, status empty, and numbers invalid.
    assert "### Run #2\n" in md
    assert "| Started | `n/a` |" in md
    assert "| Finished | `active` |" in md
    assert "| Total days | 0 |" in md
    assert "| Flower days | 0 |" in md
    assert "True day" not in md

    # Third run formats zero drying days, cost without currency, and yield without invalid g/kWh.
    assert "### Run #3 (completed)" in md
    assert "| Drying | 0 days |" in md
    assert "| Estimated cost | 0.00 |" in md
    assert "| Dry yield | 100.0 g |" in md


def test_phase_history_statistics_and_day_night_tables_handle_malformed_and_edge_rows() -> None:
    """Phase, statistics, and day/night tables escape keys/units and filter malformed entries."""
    lines: list[str] = []
    run: dict[str, object] = {
        "phase_history": [
            "not-a-mapping",
            {
                "phase": "early_veg|`1",
                "started_at": "2026-06-01`start|a",
                "ended_at": "2026-06-15`end|b",
                "duration_days": 14,
                "custom_recipe_name": "Veg | Boost\nExtra",
            },
            {
                "phase": None,
                "started_at": "   ",
                "ended_at": None,
                "duration_days": True,
                "custom_recipe_name": 123,
            },
        ],
        "statistics": {
            "not_a_mapping": "skip-me",
            "temp|`c": {
                "min": -0.0,
                "mean": 24.5,
                "max": float("inf"),
                "coverage_pct": -0.04,
                "unit": "°C | C\nline",
                "samples": _HostileInt(24),
                "hourly": "bare-string-ignored",
                "daily": [{"mean": 22.0}, {"mean": 26.0}],
                "day_night_summary": {
                    "day_samples": 12,
                    "night_samples": 12,
                    "day_min": 24.0,
                    "day_mean": 25.0,
                    "day_max": 26.0,
                    "night_min": -0.0,
                    "night_mean": 25.0,
                    "night_max": 25.5,
                    "day_night_delta": -0.004,
                },
            },
            "bad_dn_types": {
                "min": True,
                "mean": float("nan"),
                "max": None,
                "coverage_pct": float("nan"),
                "unit": 42,
                "samples": True,
                "day_night_summary": "not-a-mapping",
            },
            "bad_dn_samples": {
                "samples": 5,
                "day_night_summary": {
                    "day_samples": "12",
                    "night_samples": True,
                    "day_mean": 25.0,
                },
            },
            "nan_dn_means": {
                "samples": 5,
                "day_night_summary": {
                    "day_samples": 5,
                    "night_samples": 0,
                    "day_mean": float("nan"),
                    "night_mean": True,
                },
            },
        },
    }

    _append_run_phases_and_stats(lines, run)
    rendered = "\n".join(lines)

    assert (
        "| ``early_veg\\|`1`` | ``2026-06-01`start\\|a`` | ``2026-06-15`end\\|b`` | 14 | Veg \\| Boost Extra |"
        in rendered
    )
    assert "| — | — | `active` | — |  |" in rendered
    assert "| ``temp\\|`c`` | 0.0 | 24.5 | — | `▁█` | 0.0% | °C \\| C line | 24 |" in rendered
    assert "| `bad_dn_types` | — | — | — | — | — |  | 0 |" in rendered
    assert (
        "| ``temp\\|`c`` | 25.0 (24.0–26.0) | 25.0 (0.0–25.5) | +0.00 | °C \\| C line |" in rendered
    )
    assert "not_a_mapping" not in rendered
    dn_section = rendered.split("#### Day vs. Night Climate Summary", maxsplit=1)[1]
    assert "`bad_dn_samples`" not in dn_section
    assert "`nan_dn_means`" not in dn_section

    # Direct helper checks: bare string / empty / non-mapping containers emit nothing.
    empty_lines: list[str] = []
    _append_run_phases_and_stats(empty_lines, {"phase_history": "bad", "statistics": "bad"})
    _append_run_phases_and_stats(
        empty_lines,
        {"phase_history": ["bad"], "statistics": {"x": "not-a-mapping"}},
    )
    _append_day_night_summary_table(empty_lines, {"x": "not-a-mapping"})
    assert empty_lines == []


def test_journal_ai_provenance_trichomes_notes_timelapse_and_photos() -> None:
    """Journal, AI provenance, trichomes, notes, timelapses, and photos escape and filter safely."""
    photo_map = MappingProxyType(
        {
            "snapshots/a.jpg": "photos/mapped (1).jpg",
            "snapshots/drop.jpg": "./",
            "snapshots/tl_drop.gif": "   ",
        }
    )
    payload: dict[str, object] = {
        "exported_at": "2026-07-01T12:00:00+00:00",
        "growbox": {
            "name": "Media Tent",
            "genetics_type": "photoperiod",
            "active_phase": "late_flower",
        },
        "runs": [
            {
                "display_name": "Harvest [Run]",
                "status": "active",
                "notes": "  First paragraph\r\n\r\nSecond paragraph  \r\n",
                "journal": (
                    "skip-non-mapping",
                    {
                        "timestamp_utc": "2026-06-15`10:00:00+00:00",
                        "run_day": 45,
                        "phase": "late_flower`1",
                        "phase_day": 25,
                        "tags": ("   ", None, 42),
                        "category": "ai`check",
                        "starred": True,
                        "title": "Checked buds\nsecond line",
                        "content": "### Heading\r\n\r\n- Bullet\r\n",
                        "canopy_temp_c": -0.0,
                        "canopy_rh_pct": 50.0,
                        "leaf_vpd_kpa": float("nan"),
                        "trichome_reading": {"clear_pct": -0.0, "cloudy_pct": 85},
                        "ai_metadata": {
                            "ai_task_entity": "ai_task.llm`v2",
                            "language": "en`us",
                            "turn_count": 3,
                            "camera_attached": True,
                            "included_sections": ("live_climate\ninjected", "  ", 99, "statistics"),
                        },
                        "snapshot_paths": ("snapshots/a.jpg", "snapshots/drop.jpg"),
                    },
                    {
                        "timestamp_utc": "T",
                        "run_day": True,
                        "phase": "",
                        "phase_day": None,
                        "tags": ("tag`1", "tag2"),
                        "starred": "false",
                        "text": "   ",
                        "body": "   \n  ",
                        "trichome_reading": {"clear_pct": True, "cloudy_pct": float("nan")},
                        "ai_metadata": {
                            "ai_task_entity": "   ",
                            "language": None,
                            "turn_count": 1,
                            "camera_attached": "false",
                            "included_sections": "bare-string",
                        },
                        "snapshot_paths": [
                            "snapshots/p1`x.jpg",
                            "   ",
                            123,
                            "snapshots/p2 (2).jpg",
                        ],
                    },
                    {
                        "timestamp_utc": None,
                        "tags": "bare-string",
                        "category": None,
                        "text": "Minimal AI entry",
                        "snapshot_paths": "bare-string",
                        "ai_metadata": {"included_sections": ("   ",)},
                    },
                    {
                        "timestamp_utc": None,
                        "tags": [],
                        "category": None,
                        "text": "Plain non-AI note",
                        "snapshot_paths": ["   ", "snapshots/drop.jpg"],
                    },
                ),
                "timelapse_paths": MappingProxyType(
                    {
                        "z_cam": "snapshots/t/r/timelapse_z (1).gif",
                        "primary": "snapshots/t/r/timelapse.gif",
                        "dup_primary": "snapshots/t/r/timelapse.gif",
                        "blank_cam": "   ",
                        "non_str": 123,
                        "mapped_empty": "snapshots/tl_drop.gif",
                        "   ": "snapshots/t/r/timelapse_blank_key.gif",
                        "cam [side]": "snapshots/t/r/timelapse_side`2.gif",
                    }
                ),
                "snapshots": (
                    "skip-non-mapping",
                    {"file_path": ""},
                    {"file_path": None},
                    {"file_path": "snapshots/drop.jpg"},
                    {
                        "file_path": "snapshots/a.jpg",
                        "run_day": 10,
                        "phase": "late_flower",
                        "phase_day": 5,
                        "camera_label": "   ",
                        "camera_id": "cam [top]",
                        "starred": True,
                        "canopy_temp_c": 24.0,
                        "canopy_rh_pct": 52.0,
                        "leaf_vpd_kpa": 1.2,
                        "note": "Looks healthy\nnext line",
                    },
                    {
                        "file_path": "snapshots/b`1.jpg",
                        "run_day": True,
                        "phase": "",
                        "phase_day": None,
                        "starred": "false",
                        "note": "   ",
                    },
                ),
            },
            {
                "display_name": "Empty Media Run",
                "status": "completed",
                "notes": "   \n  ",
                "journal": "bare-string",
                "timelapse_paths": {"primary": "snapshots/tl_drop.gif"},
                "snapshots": "bare-string",
            },
            {
                "display_name": "No Valid Media Run",
                "status": "completed",
                "journal": ["not-a-mapping"],
                "timelapse_paths": {},
                "snapshots": [{"file_path": "   "}],
            },
        ],
    }

    md = format_export_markdown([payload], photo_path_map=photo_map)

    assert "#### Notes\n\nFirst paragraph\n\nSecond paragraph\n" in md
    assert "#### Grow Journal (4)" in md
    # First entry: whitespace tags fall back to category; backticks & photo URL encoded.
    assert (
        "- ``2026-06-15`10:00`` · **Day 45 · ``late_flower`1`` (day 25) · ``ai`check`` · ★ · "
        "[AI-generated] · [Trichomes: 0.0% clear / 85% cloudy / 0% amber] · 0.0 °C / 50.0% RH:** "
        "**Checked buds second line** ([photo](./photos/mapped%20%281%29.jpg))"
    ) in md
    assert (
        "  > _AI provenance: model ``ai_task.llm`v2`` · lang ``en`us`` · 3 turns · "
        "camera attached · sections: live_climate injected, statistics_"
    ) in md
    assert "  > ### Heading\n  >\n  > - Bullet\n" in md

    # Second entry: "T" timestamp drops empty code span, starred="false" ignored, multi-photo encoded.
    assert (
        "- **Day 1 · day 1 · ``tag`1``, `tag2` · [AI-generated]** "
        "([photo 1](./snapshots/p1%60x.jpg), [photo 2](./snapshots/p2%20%282%29.jpg))"
    ) in md
    assert "camera attached" in md  # from entry 1 only
    assert "1 turns" not in md

    # Third and fourth entries: empty AI provenance omitted and plain non-AI entry rendered cleanly.
    assert "- **Day 1 · day 1 · [AI-generated]:** Minimal AI entry\n" in md
    assert "- **Day 1 · day 1:** Plain non-AI note\n" in md

    # Timelapses: primary sorted first without cam suffix, deduped, brackets escaped, URLs encoded.
    tl_section = md.split("#### Timelapse\n\n", maxsplit=1)[1].split(
        "#### Grow Photos", maxsplit=1
    )[0]
    tl_lines = [line for line in tl_section.splitlines() if line]
    assert tl_lines == [
        "![Timelapse — Harvest \\[Run\\]](./snapshots/t/r/timelapse.gif)",
        "![Timelapse — Harvest \\[Run\\]](./snapshots/t/r/timelapse_blank_key.gif)",
        "![Timelapse — Harvest \\[Run\\] (cam \\[side\\])](./snapshots/t/r/timelapse_side%602.gif)",
        "![Timelapse — Harvest \\[Run\\] (z_cam)](./snapshots/t/r/timelapse_z%20%281%29.gif)",
    ]

    # Grow photos: only the 2 valid photos counted and rendered; whitespace camera_label falls back.
    assert "#### Grow Photos (2)" in md
    assert (
        "![Day 10 · late_flower (day 5) · cam \\[top\\] · ★ · 24.0 °C / 52.0% RH / 1.2 kPa VPD]"
        "(./photos/mapped%20%281%29.jpg)"
    ) in md
    assert "_Looks healthy next line_" in md
    assert "![Day 1 · day 1](./snapshots/b%601.jpg)" in md

    # Runs with empty/invalid notes, journal, timelapses, and snapshots omit those subsections.
    empty_run_md = md.split("### Empty Media Run (completed)", maxsplit=1)[1]
    assert "#### Notes" not in empty_run_md
    assert "#### Grow Journal" not in empty_run_md
    assert "#### Timelapse" not in empty_run_md
    assert "#### Grow Photos" not in empty_run_md


def test_setup_advisor_handles_mappings_escaping_variants_and_empty_sections() -> None:
    """Setup Advisor supports MappingProxyType, escapes tables/recs, and skips empty blocks."""
    exports = [
        {
            "exported_at": "2026-07-01T12:00:00+00:00",
            "growbox": {"name": "Advisor Recs Tent"},
            "runs": [],
            "setup_advisor": MappingProxyType(
                {
                    "capabilities": (
                        "skip-non-mapping",
                        {
                            "label": "Exhaust | Fan",
                            "tier_label": "T4|`var",
                            "detail": "PWM | 0-10V\nline2",
                        },
                        {
                            "label": "   ",
                            "tier_label": "",
                            "detail": None,
                        },
                    ),
                    "recommendations": (
                        "skip-non-mapping",
                        {},
                        {
                            "priority": "P1\n",
                            "title": "Add Dehumidifier\nNow",
                            "reason": "Night RH > 65%\r\nin late flower",
                        },
                        {"priority": "P2", "title": "Title Only", "reason": ""},
                        {"priority": None, "title": "", "reason": "Reason Only"},
                    ),
                    "warmup_complete": False,
                }
            ),
        },
        {
            "growbox": {"name": "Advisor Warmup Tent"},
            "runs": [],
            "setup_advisor": {
                "capabilities": "bare-string",
                "recommendations": "bare-string",
                "warmup_complete": True,
                "observed_hours": -0.0,
            },
        },
        {
            "growbox": {"name": "Advisor Invalid Hours Tent"},
            "runs": [],
            "setup_advisor": {
                "capabilities": [],
                "recommendations": [],
                "warmup_complete": True,
                "observed_hours": float("nan"),
            },
        },
        {
            "growbox": {"name": "Advisor Caps Only Tent"},
            "runs": [],
            "setup_advisor": {
                "capabilities": [{"label": "Light", "tier_label": "on_off", "detail": "Plug"}],
                "recommendations": [],
                "warmup_complete": False,
            },
        },
        {
            "growbox": {"name": "Advisor Empty Tent"},
            "runs": [],
            "setup_advisor": {
                "capabilities": [],
                "recommendations": [],
                "warmup_complete": "false",
            },
        },
    ]

    md = format_export_markdown(exports)

    assert "| **Exhaust \\| Fan** | ``T4\\|`var`` | PWM \\| 0-10V line2 |" in md
    assert "| — | — |  |" in md
    assert "- **[P1] Add Dehumidifier Now:** Night RH > 65% in late flower" in md
    assert "- **[P2] Title Only**" in md
    assert "- **[P3]** Reason Only" in md
    assert "(0.0 h observed) — no hardware upgrade needed ✓**" in md
    assert "(0 h observed) — no hardware upgrade needed ✓**" in md
    assert "| **Light** | `on_off` | Plug |" in md

    caps_only_section = md.split("## Advisor Caps Only Tent", maxsplit=1)[1].split(
        "## Advisor Empty Tent", maxsplit=1
    )[0]
    assert "#### Recommendations for Next Run" not in caps_only_section
    assert "no hardware upgrade needed" not in caps_only_section

    empty_section = md.split("## Advisor Empty Tent", maxsplit=1)[1]
    assert "### Setup Capabilities & Hardware Recommendations" not in empty_section


def test_format_export_markdown_handles_empty_partial_and_malformed_containers() -> None:
    """Partial AI views, empty export lists, and malformed containers never raise."""
    assert format_export_markdown([]) == "# KrautControl Grow Run Report\n"
    assert (
        format_export_markdown(cast(list[dict[str, object]], "not-a-sequence"))
        == "# KrautControl Grow Run Report\n"
    )

    partial_exports: list[object] = [
        "skip-non-mapping",
        {
            "exported_at": "",
            "growbox": {},
            "runs": "bare-string",
            "setup_advisor": "not-a-mapping",
        },
        {
            "growbox": "not-a-mapping",
            "runs": ["skip-non-mapping", {"run_id": "run-007", "run_number": 7}],
        },
    ]
    md = format_export_markdown(cast(list[dict[str, object]], partial_exports))
    assert md.count("## Growbox") == 2
    assert "**Exported at:**" not in md
    assert "### Run #7\n" in md


def test_journal_markdown_title_content_and_legacy_fallback_rendering() -> None:
    """Verify title-only, multiline content-only, and legacy {text, body} Markdown rendering."""
    payload: dict[str, object] = {
        "growbox": {"name": "Journal MD Tent"},
        "runs": [
            {
                "display_name": "Run #1",
                "status": "active",
                "journal": [
                    {
                        "run_day": 10,
                        "phase": "early_veg",
                        "phase_day": 10,
                        "tags": ["milestone"],
                        "title": "Flipped to 12/12",
                        "content": "",
                    },
                    {
                        "run_day": 11,
                        "phase": "stretch",
                        "phase_day": 1,
                        "tags": ["note"],
                        "content": "Line one\nLine two",
                    },
                    {
                        "run_day": 12,
                        "phase": "stretch",
                        "phase_day": 2,
                        "tags": ["note"],
                        "text": "Legacy single-line title",
                        "body": "Legacy body line",
                    },
                    {
                        "run_day": 13,
                        "phase": "stretch",
                        "phase_day": 3,
                        "tags": ["note"],
                        "text": "Legacy multi\nline text",
                        "body": "Legacy appended body",
                    },
                ],
            }
        ],
    }
    md = format_export_markdown([payload])
    assert "- **Day 10 · `early_veg` (day 10) · `milestone`:** **Flipped to 12/12**\n" in md
    assert "- **Day 11 · `stretch` (day 1) · `note`**\n  > Line one\n  > Line two\n" in md
    assert (
        "- **Day 12 · `stretch` (day 2) · `note`:** **Legacy single-line title**\n"
        "  > Legacy body line\n"
    ) in md
    assert (
        "- **Day 13 · `stretch` (day 3) · `note`**\n"
        "  > Legacy multi\n"
        "  > line text\n"
        "  >\n"
        "  > Legacy appended body\n"
    ) in md


def test_markdown_renders_mother_mode_lineage_and_cuttings() -> None:
    """Markdown report renders mother run type, source mother label, total and per-entry cuttings."""
    payload = {
        "growbox": {"name": "Mother Tent", "active_phase": "propagation"},
        "runs": [
            {
                "run_id": "run-001",
                "run_number": 1,
                "display_name": "Mother #1",
                "status": "active",
                "run_type": "mother",
                "cultivar": "Alpine Kraut",
                "source_mother_label": "Vault Mother | A",
                "total_cuttings_taken": 18,
                "total_days": 45,
                "flower_days": 0,
                "journal": [
                    {
                        "run_day": 30,
                        "phase": "propagation",
                        "phase_day": 10,
                        "tags": ["cuttings"],
                        "cuttings_count": 12,
                        "content": "Rooted in dome",
                    },
                    {
                        "run_day": 45,
                        "phase": "early_veg",
                        "phase_day": 15,
                        "tags": ["cuttings"],
                        "cuttings_count": 6,
                        "content": "",
                    },
                ],
            }
        ],
    }
    md = format_export_markdown([payload])
    assert "| Run type | `mother` |" in md
    assert "| Source mother | Vault Mother \\| A |" in md
    assert "| Cuttings taken | 18 |" in md
    assert (
        "- **Day 30 · `propagation` (day 10) · `cuttings` · [Cuttings: 12]:** Rooted in dome\n"
        in md
    )
    assert "- **Day 45 · `early_veg` (day 15) · `cuttings` · [Cuttings: 6]**\n" in md
