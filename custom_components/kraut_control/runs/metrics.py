"""Single typed source for derived run-summary numbers.

Pure helper shared by the archive (``runs/lifecycle``), the export (``runs/export``) and the
journal widget. Rounding is fixed here: energy 4 decimals, stability 2 decimals;
presentation layers round further for display only.
"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime
from types import MappingProxyType
from typing import Final

from ..coercion import clamp_finite_float, days_since, is_finite_number, is_strict_int, opt_str
from ..engine import GrowthPhase, PersistentCounters
from ..i18n import normalize_language, t_or

FLOWER_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
    }
)

# Explicit month abbreviations avoid OS/C-library locale drift across macOS & Linux CI.
_SHORT_MONTHS: Final[Mapping[str, tuple[str, ...]]] = MappingProxyType(
    {
        "en": ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"),
        "de": ("Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"),
    }
)
# Cap parsed run numbers well below Python's 4300-digit int()/str() conversion limit.
_MAX_RUN_ID_DIGITS: Final = 18
_MAX_RUN_NUMBER: Final = 10**_MAX_RUN_ID_DIGITS - 1
_RUN_ID_DIGITS_RE: Final = re.compile(r"(\d+)\Z", re.ASCII)
_ISO_YEAR_MONTH_RE: Final = re.compile(
    r"^(\d{4})-(\d{2})(?:\Z|-(\d{2})(?:\Z|[Tt ]))",
    re.ASCII,
)


def _extract_year_month(started_at: datetime | str | None) -> tuple[int, int] | None:
    if isinstance(started_at, datetime):
        return started_at.year, started_at.month
    text = opt_str(started_at)
    if text is None:
        return None
    match = _ISO_YEAR_MONTH_RE.match(text)
    if match is None:
        return None
    year, month = int(match.group(1)), int(match.group(2))
    if year < 1 or not 1 <= month <= 12:
        return None
    if (raw_day := match.group(3)) is not None:
        try:
            date(year, month, int(raw_day))
        except ValueError:
            return None
    return year, month


def _resolve_run_number(run_number: int | None, run_id: str | None) -> int:
    if is_strict_int(run_number) and 1 <= run_number <= _MAX_RUN_NUMBER:
        return run_number
    clean_id = opt_str(run_id)
    if clean_id is not None and (match := _RUN_ID_DIGITS_RE.search(clean_id)):
        digits = match.group(1).lstrip("0")
        if digits and len(digits) <= _MAX_RUN_ID_DIGITS:
            return int(digits)
    return 1


def resolve_run_display_name(
    *,
    run_name: str | None = None,
    cultivar: str | None = None,
    started_at: datetime | str | None = None,
    run_number: int | None = None,
    run_id: str | None = None,
    lang: str | None = "en",
) -> str:
    """Resolve a human-friendly run display name with a single canonical precedence.

    Precedence:
    1. Explicit ``run_name``
    2. ``"{cultivar} · {Mon YYYY}"`` when cultivar + start date exist (or bare cultivar)
    3. Localized ``default_run_name`` (``Run #N`` / ``Durchgang #N``)
    """
    if (clean_name := opt_str(run_name)) is not None:
        return clean_name

    resolved_lang = normalize_language(lang)
    if (clean_cultivar := opt_str(cultivar)) is not None:
        ym = _extract_year_month(started_at)
        if ym is not None:
            year, month = ym
            months = _SHORT_MONTHS.get(resolved_lang, _SHORT_MONTHS["en"])
            return f"{clean_cultivar} · {months[month - 1]} {year}"
        return clean_cultivar

    num = _resolve_run_number(run_number, run_id)
    return t_or(resolved_lang, "backend_widgets.run.default_run_name", "Run #{num}", num=num)


def run_display_name(run: object, lang: str | None = "en") -> str:
    """Resolve display name from a run dict (``ExportRun`` / ``JournalRunSummary``) or dataclass."""
    if isinstance(run, Mapping):
        raw_num = run.get("run_number")
        raw_started = run.get("started_at")
        return resolve_run_display_name(
            run_name=opt_str(run.get("run_name")),
            cultivar=opt_str(run.get("cultivar")),
            started_at=raw_started if isinstance(raw_started, (datetime, str)) else None,
            run_number=raw_num if is_strict_int(raw_num) else None,
            run_id=opt_str(run.get("run_id")),
            lang=lang,
        )
    meta = getattr(run, "metadata", None)
    raw_num = getattr(run, "run_number", None)
    raw_started = getattr(run, "started_at", None)
    return resolve_run_display_name(
        run_name=opt_str(getattr(meta, "run_name", None)),
        cultivar=opt_str(getattr(meta, "cultivar", None)),
        started_at=raw_started if isinstance(raw_started, (datetime, str)) else None,
        run_number=raw_num if is_strict_int(raw_num) else None,
        run_id=opt_str(getattr(run, "run_id", None)),
        lang=lang,
    )


@dataclass(frozen=True, slots=True)
class RunSummaryView:
    """Derived day/energy/stability numbers of one cultivation run."""

    total_days: int
    flower_days: int
    energy_kwh: float
    average_stability_score: float


def _resolve_average_stability(counters: PersistentCounters) -> float:
    """Return finite run-average stability clamped to ``[0.0, 100.0]`` (2 decimals)."""
    hours = counters.run_stability_hours
    sum_hours = counters.run_stability_sum_hours
    raw: float | None = None
    if is_finite_number(hours) and is_finite_number(sum_hours) and hours > 0.0 and sum_hours >= 0.0:
        ratio = sum_hours / hours
        if math.isfinite(ratio):
            raw = ratio
    if raw is None:
        ema = counters.stability_score_ema
        # Non-finite EMA falls back to 100.0 to match PersistentCounters and engine/counters.py.
        raw = float(ema) if is_finite_number(ema) else 100.0
    return round(min(100.0, max(0.0, raw)), 2) + 0.0


def compute_run_summary_view(
    *,
    now: datetime,
    counters: PersistentCounters,
    active_phase: GrowthPhase,
    flower_started_at: datetime | None,
    completed_flower_days: int,
) -> RunSummaryView:
    """Compute run days, flower days, energy and average stability at ``now``."""
    total_days = days_since(counters.run_started_at, now)
    active_flower_days = 0
    if active_phase in FLOWER_PHASES:
        anchor = flower_started_at if flower_started_at is not None else counters.phase_started_at
        if anchor is not None:
            active_flower_days = days_since(anchor, now)
    base_flower_days = completed_flower_days if is_strict_int(completed_flower_days) else 0
    energy_kwh = (
        round(clamp_finite_float(counters.energy.energy_kwh_current_run, minimum=0.0), 4) + 0.0
    )
    return RunSummaryView(
        total_days=total_days,
        flower_days=max(0, base_flower_days) + active_flower_days,
        energy_kwh=energy_kwh,
        average_stability_score=_resolve_average_stability(counters),
    )
