"""Single typed source for derived run-summary numbers (TD-07).

Pure helper shared by the archive (``runs/lifecycle``), the export (``runs/export``) and the
journal widget. Rounding is fixed here: energy 4 decimals, stability 2 decimals;
presentation layers round further for display only.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from ..coercion import days_since
from ..engine import GrowthPhase, PersistentCounters
from ..i18n import normalize_language, t_or

FLOWER_PHASES = frozenset(
    {
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
    }
)

# Explicit month abbreviations avoid OS/C-library locale drift across macOS & Linux CI.
_SHORT_MONTHS: Final[dict[str, tuple[str, ...]]] = {
    "en": ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"),
    "de": ("Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"),
}
_RUN_ID_DIGITS_RE: Final = re.compile(r"(\d+)$")
_ISO_YEAR_MONTH_RE: Final = re.compile(r"^(\d{4})-(\d{2})")


def _extract_year_month(started_at: datetime | str | None) -> tuple[int, int] | None:
    if isinstance(started_at, datetime):
        return started_at.year, started_at.month
    if isinstance(started_at, str) and started_at.strip():
        match = _ISO_YEAR_MONTH_RE.match(started_at.strip())
        if match:
            year, month = int(match.group(1)), int(match.group(2))
            if 1 <= month <= 12:
                return year, month
    return None


def _resolve_run_number(run_number: int | None, run_id: str | None) -> int:
    if isinstance(run_number, int) and not isinstance(run_number, bool) and run_number >= 1:
        return run_number
    if isinstance(run_id, str) and (match := _RUN_ID_DIGITS_RE.search(run_id.strip())):
        parsed = int(match.group(1))
        if parsed >= 1:
            return parsed
    return 1


def resolve_run_display_name(
    *,
    run_name: str | None = None,
    cultivar: str | None = None,
    started_at: datetime | str | None = None,
    run_number: int | None = None,
    run_id: str | None = None,
    lang: str = "en",
) -> str:
    """Resolve a human-friendly run display name with a single canonical precedence (UX-07).

    Precedence:
    1. Explicit ``run_name``
    2. ``"{cultivar} · {Mon YYYY}"`` when cultivar + start date exist (or bare cultivar)
    3. Localized ``default_run_name`` (``Run #N`` / ``Durchgang #N``)
    """
    if isinstance(run_name, str) and run_name.strip():
        return run_name.strip()

    resolved_lang = normalize_language(lang)
    if isinstance(cultivar, str) and cultivar.strip():
        clean_cultivar = cultivar.strip()
        ym = _extract_year_month(started_at)
        if ym is not None:
            year, month = ym
            months = _SHORT_MONTHS.get(resolved_lang, _SHORT_MONTHS["en"])
            return f"{clean_cultivar} · {months[month - 1]} {year}"
        return clean_cultivar

    num = _resolve_run_number(run_number, run_id)
    template = t_or(resolved_lang, "backend_widgets.run.default_run_name", "Run #{num}")
    return template.format(num=num)


def run_display_name(run: Mapping[str, Any] | Any, lang: str = "en") -> str:
    """Resolve display name from a run dict (``ExportRun`` / ``JournalRunSummary``) or dataclass."""
    if isinstance(run, Mapping):
        raw_num = run.get("run_number")
        return resolve_run_display_name(
            run_name=run.get("run_name"),
            cultivar=run.get("cultivar"),
            started_at=run.get("started_at"),
            run_number=raw_num if isinstance(raw_num, int) else None,
            run_id=str(run.get("run_id") or "") or None,
            lang=lang,
        )
    meta = getattr(run, "metadata", None)
    return resolve_run_display_name(
        run_name=getattr(meta, "run_name", None) if meta is not None else None,
        cultivar=getattr(meta, "cultivar", None) if meta is not None else None,
        started_at=getattr(run, "started_at", None),
        run_number=getattr(run, "run_number", None),
        run_id=getattr(run, "run_id", None),
        lang=lang,
    )


@dataclass(frozen=True, slots=True)
class RunSummaryView:
    """Derived day/energy/stability numbers of one cultivation run."""

    total_days: int
    flower_days: int
    energy_kwh: float
    average_stability_score: float


def _elapsed_days(start: datetime, now: datetime) -> int:
    return days_since(start, now)


def compute_run_summary_view(
    *,
    now: datetime,
    counters: PersistentCounters,
    active_phase: GrowthPhase,
    flower_started_at: datetime | None,
    completed_flower_days: int,
) -> RunSummaryView:
    """Compute run days, flower days, energy and average stability at ``now``."""
    total_days = _elapsed_days(counters.run_started_at, now) if counters.run_started_at else 1
    active_flower_days = 0
    if active_phase in FLOWER_PHASES:
        anchor = flower_started_at or counters.phase_started_at
        if anchor is not None:
            active_flower_days = _elapsed_days(anchor, now)
    avg_stability = (
        counters.run_stability_sum_hours / counters.run_stability_hours
        if counters.run_stability_hours > 0.0
        else counters.stability_score_ema
    )
    return RunSummaryView(
        total_days=total_days,
        flower_days=max(0, completed_flower_days) + active_flower_days,
        energy_kwh=round(counters.energy.energy_kwh_current_run, 4),
        average_stability_score=round(avg_stability, 2),
    )
