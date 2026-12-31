"""Read-only Daily Grow Digest builder (structured JSON + localized push text)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final, cast

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from homeassistant.util.json import JsonObjectType, JsonValueType

from ..coercion import days_since, ensure_utc, opt_str, safe_enum
from ..const import CONF_GENETICS_TYPE
from ..coordinator.read_models.alerts import GrowboxAlertSnapshot, evaluate_growbox_alerts
from ..engine import (
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    RunType,
    normalize_run_type,
)
from ..engine.models import is_standby_tick
from ..i18n import normalize_language, resolve_hass_language, t, t_or
from ..identifiers import entry_display_name
from ..persistence import sum_journal_cuttings
from .digest_sections import (
    DEFAULT_DIGEST_STALE_JOURNAL_DAYS as DEFAULT_DIGEST_STALE_JOURNAL_DAYS,
)
from .digest_sections import (
    DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS as DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS,
)
from .digest_sections import (
    active_run_all_journal_entries,
    async_build_climate_stability_section,
    build_events_limits_section,
    build_todos_section,
)
from .digest_sections import (
    format_climate_line as _format_climate_line,
)
from .digest_sections import (
    is_manual_grower_note as _is_manual_grower_note,
)
from .metrics import compute_run_summary_view, resolve_run_display_name

if TYPE_CHECKING:
    from ..coordinator import GrowboxCoordinatorData, KrautControlCoordinator

__all__ = [
    "ALL_DIGEST_SECTIONS",
    "DEFAULT_DIGEST_STALE_JOURNAL_DAYS",
    "DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS",
    "DIGEST_SECTION_CLIMATE_STABILITY",
    "DIGEST_SECTION_EVENTS_LIMITS",
    "DIGEST_SECTION_TODOS",
    "_format_climate_line",
    "_is_manual_grower_note",
    "async_build_daily_digest",
    "combine_daily_digests",
]

DIGEST_SECTION_CLIMATE_STABILITY: Final = "climate_stability"
DIGEST_SECTION_EVENTS_LIMITS: Final = "events_limits"
DIGEST_SECTION_TODOS: Final = "todos"
ALL_DIGEST_SECTIONS: Final[tuple[str, ...]] = (
    DIGEST_SECTION_CLIMATE_STABILITY,
    DIGEST_SECTION_EVENTS_LIMITS,
    DIGEST_SECTION_TODOS,
)


@dataclass(frozen=True, slots=True)
class _DigestRunContext:
    """Resolved run state, display labels, and JSON summary for one growbox digest."""

    now_utc: datetime
    local_dt: datetime
    data: GrowboxCoordinatorData | None
    counters: PersistentCounters
    active_phase: GrowthPhase
    phase_label: str
    phase_day: int
    run_day: int
    flower_day: int
    operating_mode: OperatingMode
    run_type: RunType
    total_cuttings: int
    cultivar: str | None
    growbox_name: str
    is_standby: bool
    is_passive_climate: bool
    run_summary: JsonObjectType


def _resolve_sections(include_sections: Sequence[str] | None) -> list[str]:
    """Resolve requested digest sections in canonical order."""
    if include_sections is None:
        return list(ALL_DIGEST_SECTIONS)
    raw_items: Sequence[object] = (
        (include_sections,) if isinstance(include_sections, str) else include_sections
    )
    requested = {
        token for item in raw_items if isinstance(item, str) and (token := item.strip().lower())
    }
    return [sec for sec in ALL_DIGEST_SECTIONS if sec in requested]


def _resolve_digest_run_context(
    coord: KrautControlCoordinator,
    *,
    resolved_lang: str,
) -> _DigestRunContext:
    """Snapshot coordinator run metadata, day counters, and summary payload for a digest."""
    now_utc = ensure_utc(dt_util.utcnow())
    local_dt = dt_util.as_local(now_utc)
    data = coord.data
    stored = coord.stored_state
    counters = data.result.counters if data is not None else stored.counters
    active_phase = stored.active_phase
    operating_mode = stored.operating_mode
    # Keep Standby mode distinct from passive Curing climate so active Curing still delivers
    # morning burp, phase-plan, and journal digests while skipping tent climate/watering noise.
    is_standby = operating_mode is OperatingMode.STANDBY
    is_passive_climate = is_standby_tick(operating_mode, active_phase)

    meta = stored.current_run_metadata
    run_type = normalize_run_type(meta.run_type)
    total_cuttings = sum_journal_cuttings(active_run_all_journal_entries(coord))
    cultivar = opt_str(meta.cultivar)
    genetics = safe_enum(
        GeneticsType,
        opt_str(meta.genetics_type) or coord.entry.data.get(CONF_GENETICS_TYPE),
        GeneticsType.PHOTOPERIOD,
    )
    run_view = compute_run_summary_view(
        now=now_utc,
        counters=counters,
        active_phase=active_phase,
        flower_started_at=stored.flower_started_at,
        completed_flower_days=stored.completed_flower_days,
    )
    phase_day = days_since(counters.phase_started_at, now_utc)
    phase_label = t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value)
    run_name = resolve_run_display_name(
        run_name=meta.run_name,
        cultivar=cultivar,
        started_at=counters.run_started_at,
        run_number=stored.run_counter,
        run_id=stored.current_run_id,
        lang=resolved_lang,
    )
    growbox_name = entry_display_name(coord.entry)

    run_summary: JsonObjectType = {
        "run_name": run_name,
        "cultivar": cultivar,
        "phase": active_phase.value,
        "phase_label": phase_label,
        "phase_day": phase_day,
        "run_day": run_view.total_days,
        "flower_day": run_view.flower_days,
        "genetics_type": genetics.value,
        "operating_mode": operating_mode.value,
        "is_standby": is_standby,
    }
    if run_type is RunType.MOTHER:
        run_summary["run_type"] = RunType.MOTHER.value
    if total_cuttings > 0:
        run_summary["total_cuttings_taken"] = total_cuttings

    return _DigestRunContext(
        now_utc=now_utc,
        local_dt=local_dt,
        data=data,
        counters=counters,
        active_phase=active_phase,
        phase_label=phase_label,
        phase_day=phase_day,
        run_day=run_view.total_days,
        flower_day=run_view.flower_days,
        operating_mode=operating_mode,
        run_type=run_type,
        total_cuttings=total_cuttings,
        cultivar=cultivar,
        growbox_name=growbox_name,
        is_standby=is_standby,
        is_passive_climate=is_passive_climate,
        run_summary=run_summary,
    )


def _format_header_line(
    *,
    lang: str,
    cultivar: str | None,
    phase_label: str,
    run_day: int,
    phase_day: int,
    flower_day: int,
    operating_mode: OperatingMode,
    is_standby: bool,
    run_type: RunType = RunType.STANDARD,
    total_cuttings: int = 0,
) -> str:
    """Format the concise single-line digest header."""
    if is_standby:
        base = t(lang, "daily_digest.header_standby", phase=phase_label, run_day=run_day)
    elif flower_day > 0:
        base = t(
            lang,
            "daily_digest.header_flower",
            phase=phase_label,
            run_day=run_day,
            flower_day=flower_day,
        )
    elif phase_day != run_day:
        base = t(
            lang,
            "daily_digest.header_phase_day",
            phase=phase_label,
            run_day=run_day,
            phase_day=phase_day,
        )
    else:
        base = t(lang, "daily_digest.header_run_day", phase=phase_label, run_day=run_day)

    if run_type is RunType.MOTHER:
        base = f"{base} · {t(lang, 'daily_digest.mother_tag')}"
    if total_cuttings > 0:
        cuttings_text = (
            t(lang, "daily_digest.cuttings_count_one")
            if total_cuttings == 1
            else t(lang, "daily_digest.cuttings_count", count=total_cuttings)
        )
        base = f"{base} · {cuttings_text}"

    if not is_standby and operating_mode is not OperatingMode.AUTOPILOT:
        mode_label = t_or(
            lang,
            f"daily_digest.modes.{operating_mode.value}",
            operating_mode.value,
        )
        base = f"{base} · {mode_label}"

    if cultivar:
        return f"{cultivar} — {base}"
    return base


def _format_digest_message(
    *,
    lang: str,
    header_line: str,
    selected_sections: Sequence[str],
    climate_lines: Sequence[str],
    event_items: Sequence[str],
    todo_items: Sequence[str],
    has_attention_items: bool,
    is_standby: bool,
) -> str:
    """Assemble the concise, mobile-push-friendly localized digest message."""
    blocks: list[str] = [header_line]

    if climate_lines:
        blocks.append("\n".join(climate_lines))

    if event_items:
        heading = t(lang, "daily_digest.section_events_limits")
        bullets = "\n".join(f"• {item}" for item in event_items)
        blocks.append(f"{heading}:\n{bullets}")

    if todo_items:
        heading = t(lang, "daily_digest.section_todos")
        bullets = "\n".join(f"• {item}" for item in todo_items)
        blocks.append(f"{heading}:\n{bullets}")

    if not has_attention_items:
        if is_standby:
            blocks.append(t(lang, "daily_digest.standby_nominal"))
        elif (
            DIGEST_SECTION_EVENTS_LIMITS in selected_sections
            or DIGEST_SECTION_TODOS in selected_sections
        ):
            blocks.append(t(lang, "daily_digest.all_nominal"))

    return "\n\n".join(blocks)


async def _async_populate_digest_sections(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    ctx: _DigestRunContext,
    selected_sections: Sequence[str],
    resolved_lang: str,
    result: JsonObjectType,
) -> tuple[bool, list[str], list[str], list[str]]:
    """Populate requested digest sections into ``result`` and return attention flag + text lists."""
    has_attention = False
    climate_lines: list[str] = []
    event_items: list[str] = []
    todo_items: list[str] = []

    if DIGEST_SECTION_CLIMATE_STABILITY in selected_sections:
        (
            climate_payload,
            climate_attention,
            climate_lines,
        ) = await async_build_climate_stability_section(
            hass,
            coord,
            data=ctx.data,
            counters=ctx.counters,
            now_utc=ctx.now_utc,
            is_passive_climate=ctx.is_passive_climate,
            lang=resolved_lang,
        )
        result[DIGEST_SECTION_CLIMATE_STABILITY] = climate_payload
        has_attention = has_attention or climate_attention

    need_alerts = (
        DIGEST_SECTION_EVENTS_LIMITS in selected_sections
        or DIGEST_SECTION_TODOS in selected_sections
    )
    alerts = evaluate_growbox_alerts(coord, ctx.data) if need_alerts else GrowboxAlertSnapshot()
    resolved_targets = (
        (ctx.data.snapshot.targets if ctx.data is not None else coord.effective_targets())
        if need_alerts
        else None
    )

    if DIGEST_SECTION_EVENTS_LIMITS in selected_sections:
        assert resolved_targets is not None
        cfg = ctx.data.snapshot.config if ctx.data is not None else coord.controller_config()
        events_payload, events_attention, event_items = build_events_limits_section(
            hass,
            coord,
            data=ctx.data,
            alerts=alerts,
            cfg=cfg,
            targets=resolved_targets,
            counters=ctx.counters,
            now_utc=ctx.now_utc,
            local_dt=ctx.local_dt,
            is_passive_climate=ctx.is_passive_climate,
            lang=resolved_lang,
        )
        result[DIGEST_SECTION_EVENTS_LIMITS] = events_payload
        has_attention = has_attention or events_attention

    if DIGEST_SECTION_TODOS in selected_sections:
        assert resolved_targets is not None
        todos_payload, todos_attention, todo_items = build_todos_section(
            hass,
            coord,
            data=ctx.data,
            alerts=alerts,
            targets=resolved_targets,
            counters=ctx.counters,
            active_phase=ctx.active_phase,
            phase_label=ctx.phase_label,
            operating_mode=ctx.operating_mode,
            run_type=ctx.run_type,
            run_day=ctx.run_day,
            is_standby=ctx.is_standby,
            is_passive_climate=ctx.is_passive_climate,
            now_utc=ctx.now_utc,
            local_dt=ctx.local_dt,
            lang=resolved_lang,
        )
        result[DIGEST_SECTION_TODOS] = cast(list[JsonValueType], todos_payload)
        has_attention = has_attention or todos_attention

    return has_attention, climate_lines, event_items, todo_items


async def async_build_daily_digest(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    include_sections: Sequence[str] | None = None,
    language: str | None = None,
) -> JsonObjectType:
    """Build a read-only structured and localized daily digest for one growbox."""
    explicit_lang = opt_str(language)
    resolved_lang = (
        normalize_language(explicit_lang)
        if explicit_lang is not None
        else resolve_hass_language(hass)
    )
    selected_sections = _resolve_sections(include_sections)
    ctx = _resolve_digest_run_context(coord, resolved_lang=resolved_lang)

    result: JsonObjectType = {
        "growbox": ctx.growbox_name,
        "entry_id": coord.entry.entry_id,
        "generated_at": ctx.now_utc.isoformat(),
        "language": resolved_lang,
        "included_sections": cast(list[JsonValueType], selected_sections),
        "is_standby": ctx.is_standby,
        "run": ctx.run_summary,
    }
    has_attention, climate_lines, event_items, todo_items = await _async_populate_digest_sections(
        hass,
        coord,
        ctx=ctx,
        selected_sections=selected_sections,
        resolved_lang=resolved_lang,
        result=result,
    )
    header_line = _format_header_line(
        lang=resolved_lang,
        cultivar=ctx.cultivar,
        phase_label=ctx.phase_label,
        run_day=ctx.run_day,
        phase_day=ctx.phase_day,
        flower_day=ctx.flower_day,
        operating_mode=ctx.operating_mode,
        is_standby=ctx.is_standby,
        run_type=ctx.run_type,
        total_cuttings=ctx.total_cuttings,
    )
    result["has_attention_items"] = has_attention
    result["title"] = t(resolved_lang, "daily_digest.title", growbox=ctx.growbox_name)
    result["message"] = _format_digest_message(
        lang=resolved_lang,
        header_line=header_line,
        selected_sections=selected_sections,
        climate_lines=climate_lines,
        event_items=event_items,
        todo_items=todo_items,
        has_attention_items=has_attention,
        is_standby=ctx.is_standby,
    )
    return result


def combine_daily_digests(
    digests: Sequence[JsonObjectType],
    *,
    language: str,
) -> JsonObjectType:
    """Combine multiple per-growbox daily digests into one multi-growbox response envelope."""
    resolved_lang = normalize_language(language)
    title = t(resolved_lang, "daily_digest.multi_title", count=len(digests))
    sections = [f"[{digest['growbox']}]\n{digest['message']}" for digest in digests]
    return {
        "digests": cast(list[JsonValueType], list(digests)),
        "title": title,
        "message": "\n\n".join(sections),
        "has_attention_items": any(bool(d.get("has_attention_items")) for d in digests),
        "is_standby": bool(digests) and all(bool(d.get("is_standby")) for d in digests),
        "language": resolved_lang,
    }
