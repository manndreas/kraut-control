"""Grow run lifecycle state transitions, archiving, and auto-export helpers."""

from __future__ import annotations

import logging
import math
import secrets
from collections.abc import Sequence
from dataclasses import replace
from datetime import datetime, timedelta
from enum import Enum
from typing import Any, Final, Literal

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from ..cameras import primary_camera_entity_id, resolve_configured_cameras
from ..coercion import (
    clamp_finite_float,
    days_since,
    ensure_utc,
    is_finite_number,
    is_strict_int,
    opt_str,
    safe_float,
)
from ..const import (
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    EXPORT_FORMATS,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_PREFERENCES,
    JOURNAL_TAG_PHASE_CHANGE,
    MAX_LINEAGE_TEXT_LENGTH,
)
from ..engine import (
    PLAN_PHASES,
    ActionHintState,
    ClimateLoopState,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    RunType,
    normalize_run_type,
)
from ..engine.models import UnmetDemandCounters
from ..identifiers import entry_display_name
from ..persistence import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    partition_bounded_journal,
    sort_dedup_journal,
)
from ..persistence.codec.primitives import (
    optional_harvest_day,
    optional_positive_float,
    optional_positive_int,
)
from .export import async_build_growbox_export, async_save_export_file
from .metrics import FLOWER_PHASES, compute_run_summary_view, run_display_name
from .repository import runs_of
from .snapshots import (
    async_generate_run_timelapses_by_camera,
    filter_timelapse_frames,
    group_media_by_camera,
    unique_run_media,
)

__all__ = [
    "POST_HARVEST_PHASES",
    "UNSET",
    "UnsetType",
    "apply_finish_run",
    "apply_phase_change",
    "apply_reconfigured_state",
    "apply_reset_setup_recommendations",
    "apply_set_phase_day",
    "apply_start_new_run",
    "apply_update_run_metadata",
    "archive_active_cultivation_run",
    "async_maybe_auto_export",
    "build_run_summary",
    "clean_harvest_slot_preference",
    "clean_optional_genetics",
    "close_open_phase_record",
    "enrich_latest_run_with_drying",
    "merge_notes",
    "resolve_run_context_for_timestamp",
]

_LOGGER = logging.getLogger(__name__)


class _UnsetType(Enum):
    """Sentinel enum distinguishing omitted arguments from explicit ``None``."""

    UNSET = "UNSET"


# Sentinel distinguishing omitted metadata/journal args from explicit None (which clears the field).
UNSET: Final = _UnsetType.UNSET
type UnsetType = Literal[_UnsetType.UNSET]

POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {
        GrowthPhase.DRYING,
        GrowthPhase.CURING,
    }
)
_VALID_GENETICS: Final[frozenset[str]] = frozenset(g.value for g in GeneticsType)
_PLAN_PHASE_SET: Final[frozenset[GrowthPhase]] = frozenset(PLAN_PHASES)


def _record_completed_phase_actual_days(
    state: StoredGrowboxState,
    *,
    phase: GrowthPhase,
    closed_history: Sequence[PhaseRecord],
) -> None:
    """Persist accumulated completed duration (days) for ``phase`` on phase transitions."""
    if phase not in _PLAN_PHASE_SET:
        return
    phase_key = phase.value
    total_days = sum(
        max(1, rec.duration_days)
        for rec in closed_history
        if rec.ended_at is not None
        and is_strict_int(rec.duration_days)
        and (rec_phase := opt_str(rec.phase)) is not None
        and rec_phase.lower() == phase_key
    )
    if total_days > 0:
        state.current_run_phase_actual_days[phase_key] = _clamp_phase_day(total_days)


def apply_reset_setup_recommendations(state: StoredGrowboxState) -> int:
    """Clear only Setup Advisor hardware observation counters, preserving all other state."""
    cleared = len(state.counters.role_load)
    if cleared:
        state.counters = replace(state.counters, role_load=())
    return cleared


def _clamp_phase_day(phase_day: int) -> int:
    return max(1, min(365, int(phase_day)))


def _bounded_lineage(raw: object) -> str | None:
    """Return a stripped non-empty lineage string bounded to ``MAX_LINEAGE_TEXT_LENGTH``."""
    text = opt_str(raw)
    if text is None:
        return None
    return text[:MAX_LINEAGE_TEXT_LENGTH].rstrip() or None


def _optional_positive_energy_kwh(value: float | None) -> float | None:
    """Return finite ``value`` rounded to 4 decimals when strictly positive after rounding."""
    if not is_finite_number(value) or value <= 0.0:
        return None
    rounded = round(float(value), 4) + 0.0
    return rounded if rounded > 0.0 else None


def _safe_price_and_cost(
    energy_kwh: float,
    price_per_kwh: float | None,
) -> tuple[float | None, float | None]:
    """Return ``(price_per_kwh, estimated_cost)`` safely clamped against non-finite/overflow."""
    if price_per_kwh is None or not is_finite_number(price_per_kwh):
        return None, None
    clamped_price = clamp_finite_float(price_per_kwh, minimum=0.0)
    resolved_price = round(clamped_price, 4) + 0.0
    raw_cost = energy_kwh * clamped_price
    estimated_cost = round(raw_cost, 2) + 0.0 if math.isfinite(raw_cost) else None
    return resolved_price, estimated_cost


def _resolve_genetics(primary: object, entry: ConfigEntry[Any]) -> str:
    """Resolve a validated genetics value from run metadata, entry data, or default."""
    return (
        clean_optional_genetics(primary)
        or clean_optional_genetics(entry.data.get(CONF_GENETICS_TYPE))
        or GeneticsType.PHOTOPERIOD.value
    )


def merge_notes(existing: str | None, extra: str | None) -> str | None:
    """Combine existing and newly supplied run notes."""
    clean_existing = opt_str(existing)
    clean_extra = opt_str(extra)
    if clean_existing and clean_extra:
        return f"{clean_existing}\n{clean_extra}"
    return clean_extra or clean_existing


def close_open_phase_record(
    history: Sequence[PhaseRecord],
    *,
    now: datetime,
    fallback_phase: str,
    fallback_started_at: datetime | None,
    phase_energy_kwh: float | None = None,
) -> list[PhaseRecord]:
    """Close the trailing open ``PhaseRecord`` (or synthesize one from fallback metadata)."""
    now_utc = ensure_utc(now)
    resolved_energy = _optional_positive_energy_kwh(phase_energy_kwh)
    updated = list(history)
    if not updated:
        if fallback_started_at is not None:
            started_utc = ensure_utc(fallback_started_at)
            # Clamp ended_at >= started_at against backward clock skew so phase windows stay valid.
            ended_utc = max(now_utc, started_utc)
            updated.append(
                PhaseRecord(
                    phase=fallback_phase,
                    started_at=started_utc,
                    ended_at=ended_utc,
                    duration_days=days_since(started_utc, ended_utc),
                    energy_kwh=resolved_energy,
                )
            )
        return updated
    last = updated[-1]
    if last.ended_at is None:
        ended_utc = max(now_utc, last.started_at)
        updated[-1] = replace(
            last,
            ended_at=ended_utc,
            duration_days=days_since(last.started_at, ended_utc),
            energy_kwh=last.energy_kwh if last.energy_kwh is not None else resolved_energy,
        )
    return updated


def _merge_run_journal(
    existing: tuple[RunJournalEntry, ...],
    extra: list[RunJournalEntry],
    *,
    primary_camera_id: str | None = None,
    evicted_journal_entries: list[RunJournalEntry] | None = None,
) -> tuple[RunJournalEntry, ...]:
    if not extra:
        return existing
    kept, evicted = partition_bounded_journal(
        [*existing, *extra],
        primary_camera_id=primary_camera_id,
    )
    if evicted_journal_entries is not None and evicted:
        evicted_journal_entries.extend(evicted)
    return tuple(kept)


def clean_optional_genetics(raw: object) -> str | None:
    """Normalize an optional genetics type string against ``GeneticsType``."""
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip().lower()
    return cleaned if cleaned in _VALID_GENETICS else None


def clean_harvest_slot_preference(raw: object) -> str | None:
    """Normalize an optional harvest slot preference against ``HARVEST_SLOT_PREFERENCES``."""
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip().lower()
    return cleaned if cleaned in HARVEST_SLOT_PREFERENCES else None


def build_run_summary(
    *,
    now: datetime,
    counters: PersistentCounters,
    active_phase: GrowthPhase,
    flower_started_at: datetime | None = None,
    completed_flower_days: int = 0,
    run_id: str = "run-001",
    run_number: int = 1,
    run_name: str | None = None,
    genetics_type: str | None = None,
    cultivar: str | None = None,
    breeder: str | None = None,
    plant_count: int | None = None,
    substrate_note: str | None = None,
    dry_yield_grams: float | None = None,
    expected_harvest_day: int | None = None,
    harvest_slot_preference: str = HARVEST_SLOT_ANY_TIME,
    run_type: str | RunType = RunType.STANDARD,
    source_mother_entry_id: str | None = None,
    source_mother_run_id: str | None = None,
    source_mother_label: str | None = None,
    electricity_price_per_kwh: float | None = None,
    currency: str | None = None,
    phase_history: tuple[PhaseRecord, ...] = (),
    role_energy_kwh: tuple[tuple[str, float], ...] = (),
    notes: str | None = None,
    timelapse_paths: tuple[tuple[str, str], ...] = (),
    journal: tuple[RunJournalEntry, ...] = (),
) -> LastRunSummary:
    """Build an immutable ``LastRunSummary`` snapshot for archiving."""
    now_utc = ensure_utc(now)
    view = compute_run_summary_view(
        now=now_utc,
        counters=counters,
        active_phase=active_phase,
        flower_started_at=flower_started_at,
        completed_flower_days=completed_flower_days,
    )
    kwh = view.energy_kwh
    resolved_price, estimated_cost = _safe_price_and_cost(kwh, electricity_price_per_kwh)
    sanitized_role_energy = tuple(
        (role, rounded)
        for role, raw_kwh in role_energy_kwh
        if role and (rounded := _optional_positive_energy_kwh(raw_kwh)) is not None
    )
    resolved_run_number = max(1, run_number) if is_strict_int(run_number) else 1
    resolved_run_type = normalize_run_type(run_type)
    return LastRunSummary(
        finished_at=now_utc,
        total_days=view.total_days,
        flower_days=view.flower_days,
        total_energy_kwh=kwh,
        average_stability_score=view.average_stability_score,
        run_id=run_id,
        run_number=resolved_run_number,
        metadata=RunMetadata(
            run_name=opt_str(run_name),
            cultivar=opt_str(cultivar),
            breeder=opt_str(breeder),
            genetics_type=clean_optional_genetics(genetics_type),
            plant_count=optional_positive_int(plant_count),
            substrate_note=opt_str(substrate_note),
            dry_yield_grams=optional_positive_float(dry_yield_grams),
            expected_harvest_day=(
                None
                if resolved_run_type is RunType.MOTHER
                else optional_harvest_day(expected_harvest_day)
            ),
            harvest_slot_preference=(
                HARVEST_SLOT_ANY_TIME
                if resolved_run_type is RunType.MOTHER
                else (
                    clean_harvest_slot_preference(harvest_slot_preference) or HARVEST_SLOT_ANY_TIME
                )
            ),
            run_type=resolved_run_type.value,
            source_mother_entry_id=_bounded_lineage(source_mother_entry_id),
            source_mother_run_id=_bounded_lineage(source_mother_run_id),
            source_mother_label=_bounded_lineage(source_mother_label),
        ),
        started_at=counters.run_started_at,
        electricity_price_per_kwh=resolved_price,
        estimated_cost=estimated_cost,
        currency=opt_str(currency),
        phase_history=phase_history,
        role_energy_kwh=sanitized_role_energy,
        notes=opt_str(notes),
        timelapse_paths=timelapse_paths,
        journal=journal,
    )


def archive_active_cultivation_run(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    now: datetime,
    notes: str | None = None,
    dry_yield_grams: float | None = None,
) -> LastRunSummary:
    """Archive the currently active cultivation run into ``state.run_history``."""
    now_utc = ensure_utc(now)
    prev = state.counters
    closed_phases = close_open_phase_record(
        state.current_run_phase_history,
        now=now_utc,
        fallback_phase=state.active_phase.value,
        fallback_started_at=prev.phase_started_at,
        phase_energy_kwh=prev.energy.phase_energy_kwh,
    )
    price = clamp_finite_float(
        safe_float(
            entry.options.get(CONF_ELECTRICITY_PRICE_PER_KWH),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
        minimum=0.0,
    )
    meta = state.current_run_metadata
    resolved_yield = (
        optional_positive_float(dry_yield_grams)
        if dry_yield_grams is not None
        else optional_positive_float(meta.dry_yield_grams)
    )
    # Mirror yield onto current_run_metadata so post-harvest metadata edits cannot erase it.
    state.current_run_metadata = replace(meta, dry_yield_grams=resolved_yield)
    summary = build_run_summary(
        now=now_utc,
        counters=prev,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
        run_id=state.current_run_id,
        run_number=max(1, state.run_counter),
        run_name=meta.run_name,
        genetics_type=_resolve_genetics(meta.genetics_type, entry),
        cultivar=meta.cultivar,
        breeder=meta.breeder,
        plant_count=meta.plant_count,
        substrate_note=meta.substrate_note,
        dry_yield_grams=resolved_yield,
        expected_harvest_day=meta.expected_harvest_day,
        harvest_slot_preference=meta.harvest_slot_preference,
        run_type=meta.run_type,
        source_mother_entry_id=meta.source_mother_entry_id,
        source_mother_run_id=meta.source_mother_run_id,
        source_mother_label=meta.source_mother_label,
        electricity_price_per_kwh=price,
        currency=hass.config.currency,
        phase_history=tuple(closed_phases),
        role_energy_kwh=prev.energy.role_energy_kwh,
        notes=opt_str(notes),
        journal=tuple(sort_dedup_journal(state.current_run_journal)),
    )
    state.append_archived_run(summary)
    return summary


def enrich_latest_run_with_drying(
    state: StoredGrowboxState,
    *,
    now: datetime,
    notes: str | None = None,
    dry_yield_grams: float | None = None,
    primary_camera_id: str | None = None,
    evicted_journal_entries: list[RunJournalEntry] | None = None,
) -> LastRunSummary | None:
    """Attach drying duration, energy, yield, and notes to the most recently archived run."""
    latest = runs_of(state).latest_archived
    if latest is None:
        return None
    now_utc = ensure_utc(now)
    counters = state.counters
    anchor = counters.phase_started_at or counters.run_started_at or now_utc
    drying_days = days_since(anchor, now_utc)
    drying_kwh = (
        round(clamp_finite_float(counters.energy.energy_kwh_current_run, minimum=0.0), 4) + 0.0
    )
    merged_notes = merge_notes(latest.notes, opt_str(notes))
    merged_journal = _merge_run_journal(
        latest.journal,
        state.current_run_journal,
        primary_camera_id=primary_camera_id,
        evicted_journal_entries=evicted_journal_entries,
    )
    resolved_yield = (
        optional_positive_float(dry_yield_grams)
        if dry_yield_grams is not None
        else latest.metadata.dry_yield_grams
    )
    updated = replace(
        latest,
        drying_days=drying_days,
        drying_energy_kwh=drying_kwh,
        drying_finished_at=now_utc,
        notes=merged_notes,
        metadata=replace(latest.metadata, dry_yield_grams=resolved_yield),
        journal=merged_journal,
    )
    state.update_latest_archived_run(updated)
    if runs_of(state).current_already_archived:
        state.current_run_metadata = replace(
            state.current_run_metadata,
            dry_yield_grams=resolved_yield,
        )
    return updated


async def _async_refresh_export_timelapses(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    summary: LastRunSummary,
    *,
    growbox_name: str,
) -> LastRunSummary:
    """Build or refresh per-camera timelapse GIFs before auto-export without aborting it."""
    want_timelapse = bool(
        entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
    )
    if not want_timelapse:
        return summary
    camera_media = unique_run_media(summary.journal, camera_only=True)
    if len(camera_media) < 2:
        return summary
    try:
        configured_cams = resolve_configured_cameras(entry.options)
        buckets = group_media_by_camera(
            summary.journal,
            configured_cameras=configured_cams,
            precomputed_media=camera_media,
        )
        camera_groups = [
            (bucket.camera_id, bucket.is_primary, filter_timelapse_frames(bucket.media))
            for bucket in buckets
        ]
        tl_map = await async_generate_run_timelapses_by_camera(
            hass,
            growbox_name=growbox_name,
            run_id=summary.run_id,
            camera_groups=camera_groups,
            existing_map=dict(summary.timelapse_paths),
        )
    except Exception as err:  # noqa: BLE001 - best-effort timelapse must not abort archival
        _LOGGER.warning(
            "Automatic timelapse generation failed for %s: %s",
            summary.run_id,
            err,
        )
        return summary

    next_tl_pairs = tuple(sorted(tl_map.items()))
    if next_tl_pairs != summary.timelapse_paths:
        updated = replace(summary, timelapse_paths=next_tl_pairs)
        state.update_archived_run(updated)
        return updated
    return summary


async def async_maybe_auto_export(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    summary: LastRunSummary,
    *,
    save_export: bool | None,
    now: datetime,
    advisor_counters_override: PersistentCounters | None = None,
    advisor_phase_override: GrowthPhase | None = None,
) -> str | None:
    """Save an automatic run report when explicitly requested or enabled in options."""
    should_export = (
        save_export
        if save_export is not None
        else bool(
            entry.options.get(
                CONF_AUTO_EXPORT_ON_FINISH,
                DEFAULT_AUTO_EXPORT_ON_FINISH,
            )
        )
    )
    if not should_export:
        return None
    now_utc = ensure_utc(now)
    raw_format = opt_str(entry.options.get(CONF_AUTO_EXPORT_FORMAT))
    export_format = (
        raw_format.lower()
        if raw_format is not None and raw_format.lower() in EXPORT_FORMATS
        else DEFAULT_AUTO_EXPORT_FORMAT
    )
    growbox_name = entry_display_name(entry)
    active_summary = await _async_refresh_export_timelapses(
        hass,
        entry,
        state,
        summary,
        growbox_name=growbox_name,
    )

    try:
        # include_timelapse=False avoids regenerating the GIF already persisted above.
        payload = await async_build_growbox_export(
            hass,
            entry,
            state,
            run_selection=active_summary.run_id,
            include_statistics=True,
            include_timelapse=False,
            now_utc=now_utc,
            advisor_counters_override=advisor_counters_override,
            advisor_phase_override=advisor_phase_override,
        )
        saved_path = await async_save_export_file(
            hass,
            growbox_name=growbox_name,
            run_label=run_display_name(active_summary, lang="en"),
            export_format=export_format,
            payload=payload,
            now_utc=now_utc,
        )
    except Exception as err:  # noqa: BLE001 - best-effort auto-export must not abort archival
        _LOGGER.warning("Automatic grow run export failed for %s: %s", active_summary.run_id, err)
        return None

    state.update_archived_run(replace(active_summary, export_path=saved_path))
    return saved_path


def _archive_unarchived_post_harvest_run(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    now: datetime,
    notes: str | None = None,
    dry_yield_grams: float | None = None,
) -> LastRunSummary:
    """Archive a run that entered Drying/Curing via the phase dropdown without finish_run."""
    now_utc = ensure_utc(now)
    summary = archive_active_cultivation_run(
        hass,
        entry,
        state,
        now=now_utc,
        notes=notes,
        dry_yield_grams=dry_yield_grams,
    )
    if state.active_phase is GrowthPhase.DRYING:
        anchor = state.counters.phase_started_at or now_utc
        drying_days = days_since(anchor, now_utc)
        drying_kwh = _optional_positive_energy_kwh(state.counters.energy.phase_energy_kwh)
        # Keep cultivation and drying accounting disjoint to match finish_run(DRYING -> CURING).
        cultivation_kwh = round(max(0.0, summary.total_energy_kwh - (drying_kwh or 0.0)), 4) + 0.0
        cultivation_days = max(0, summary.total_days - drying_days)
        _, estimated_cost = _safe_price_and_cost(
            cultivation_kwh,
            summary.electricity_price_per_kwh,
        )
        summary = replace(
            summary,
            total_days=cultivation_days,
            total_energy_kwh=cultivation_kwh,
            estimated_cost=estimated_cost,
            drying_days=drying_days,
            drying_energy_kwh=drying_kwh,
            drying_finished_at=now_utc,
        )
        state.update_archived_run(summary)
    return summary


def _archive_or_enrich_active_run(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    now: datetime,
    skip_empty: bool,
    notes: str | None = None,
    dry_yield_grams: float | None = None,
    primary_camera_id: str | None = None,
    evicted_journal_entries: list[RunJournalEntry] | None = None,
) -> LastRunSummary | None:
    """Archive or post-harvest-enrich the active run across all 4 lifecycle branches."""
    now_utc = ensure_utc(now)
    prev = state.counters
    already_archived = runs_of(state).current_already_archived
    resolved_primary = (
        primary_camera_id
        if primary_camera_id is not None
        else primary_camera_entity_id(entry.options)
    )

    if state.active_phase is GrowthPhase.DRYING and already_archived:
        return enrich_latest_run_with_drying(
            state,
            now=now_utc,
            notes=notes,
            dry_yield_grams=dry_yield_grams,
            primary_camera_id=resolved_primary,
            evicted_journal_entries=evicted_journal_entries,
        )
    if state.active_phase is GrowthPhase.CURING and already_archived:
        latest = runs_of(state).require_latest_archived()
        cleaned = opt_str(notes)
        cleaned_yield = (
            optional_positive_float(dry_yield_grams)
            if dry_yield_grams is not None
            else latest.metadata.dry_yield_grams
        )
        if (
            cleaned is not None
            or state.current_run_journal
            or cleaned_yield != latest.metadata.dry_yield_grams
        ):
            latest = replace(
                latest,
                notes=merge_notes(latest.notes, cleaned),
                metadata=replace(latest.metadata, dry_yield_grams=cleaned_yield),
                journal=_merge_run_journal(
                    latest.journal,
                    state.current_run_journal,
                    primary_camera_id=resolved_primary,
                    evicted_journal_entries=evicted_journal_entries,
                ),
            )
            state.update_latest_archived_run(latest)
            state.current_run_metadata = replace(
                state.current_run_metadata,
                dry_yield_grams=cleaned_yield,
            )
        return latest

    has_run_energy = (
        is_finite_number(prev.energy.energy_kwh_current_run)
        and prev.energy.energy_kwh_current_run > 0.0
    )
    if skip_empty and not (
        prev.run_started_at is not None and (has_run_energy or prev.last_tick_utc is not None)
    ):
        return None
    if state.active_phase in POST_HARVEST_PHASES:
        return _archive_unarchived_post_harvest_run(
            hass,
            entry,
            state,
            now=now_utc,
            notes=notes,
            dry_yield_grams=dry_yield_grams,
        )
    return archive_active_cultivation_run(
        hass,
        entry,
        state,
        now=now_utc,
        notes=notes,
        dry_yield_grams=dry_yield_grams,
    )


def _reset_run_transient_state(
    state: StoredGrowboxState,
    *,
    prev: PersistentCounters,
    next_phase: GrowthPhase,
    start_ts: datetime,
    now: datetime,
    preserve_diagnostics: bool,
) -> None:
    """Reset per-run phase, journal, harvest, and counter state for a new run or post-harvest."""
    start_utc = ensure_utc(start_ts)
    now_utc = ensure_utc(now)
    state.active_phase = next_phase
    state.custom_recipe_subentry_id = None
    state.maintenance_pause_until = None
    state.inspection_light_until = None
    state.flower_started_at = start_utc if next_phase in FLOWER_PHASES else None
    state.completed_flower_days = 0
    state.current_run_phase_history = [PhaseRecord(phase=next_phase.value, started_at=start_utc)]
    state.harvest_ready_marked = False
    state.harvest_slot_fired_at = None
    state.harvest_slot_active_window_end = None
    state.current_run_journal = []
    state.counters = PersistentCounters(
        run_started_at=start_utc,
        phase_started_at=start_utc,
        accumulated_dli_mol_m2_d=0.0,
        daily_irrigation_seconds=prev.daily_irrigation_seconds,
        carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
        drying_equilibrium_hours=0.0,
        last_door_open_utc=prev.last_door_open_utc if preserve_diagnostics else None,
        last_tick_utc=now_utc,
        stability_score_ema=100.0,
        role_load=prev.role_load if preserve_diagnostics else (),
        lights_on_shift=prev.lights_on_shift,
        climate_loop=ClimateLoopState(room_to_tent_gain=prev.climate_loop.room_to_tent_gain),
        energy=EnergyCounters(
            lifetime_energy_kwh=prev.energy.lifetime_energy_kwh,
            light_dim_curve=prev.energy.light_dim_curve,
        ),
        action_hints=(
            ActionHintState(counts=prev.action_hints.counts)
            if preserve_diagnostics
            else ActionHintState()
        ),
        unmet_demand=prev.unmet_demand if preserve_diagnostics else UnmetDemandCounters(),
    )


def apply_start_new_run(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    now: datetime,
    initial_phase: GrowthPhase = GrowthPhase.SEEDLING,
    run_name: str | None = None,
    phase_day: int = 1,
    operating_mode: OperatingMode | None = None,
    genetics_type: str | None = None,
    cultivar: str | None = None,
    breeder: str | None = None,
    plant_count: int | None = None,
    substrate_note: str | None = None,
    keep_phase_plan: bool = False,
    run_type: str | RunType = RunType.STANDARD,
    source_mother_entry_id: str | None = None,
    source_mother_run_id: str | None = None,
    source_mother_label: str | None = None,
    primary_camera_id: str | None = None,
    evicted_journal_entries: list[RunJournalEntry] | None = None,
) -> LastRunSummary | None:
    """Archive any active run without clobbering post-harvest archives and reset for a new run."""
    now_utc = ensure_utc(now)
    prev = state.counters
    # Only archive unarchived runs that actually ticked/drew energy (skip brand-new empty state).
    archived_summary = _archive_or_enrich_active_run(
        hass,
        entry,
        state,
        now=now_utc,
        skip_empty=True,
        primary_camera_id=primary_camera_id,
        evicted_journal_entries=evicted_journal_entries,
    )

    # Guard against run_id collisions if imported history exceeds run_counter.
    if archived_summary is not None:
        highest_archived = max((r.run_number for r in state.run_history), default=0)
        state.run_counter = max(
            state.run_counter + 1,
            highest_archived + 1,
        )

    clamped_day = _clamp_phase_day(phase_day)
    start_ts = now_utc - timedelta(days=clamped_day - 1)
    resolved_genetics = _resolve_genetics(genetics_type, entry)
    resolved_run_type = normalize_run_type(run_type)
    state.current_run_metadata = RunMetadata(
        run_name=opt_str(run_name),
        cultivar=opt_str(cultivar),
        breeder=opt_str(breeder),
        genetics_type=resolved_genetics,
        plant_count=optional_positive_int(plant_count),
        substrate_note=opt_str(substrate_note),
        dry_yield_grams=None,
        expected_harvest_day=None,
        harvest_slot_preference=HARVEST_SLOT_ANY_TIME,
        run_type=resolved_run_type.value,
        source_mother_entry_id=_bounded_lineage(source_mother_entry_id),
        source_mother_run_id=_bounded_lineage(source_mother_run_id),
        source_mother_label=_bounded_lineage(source_mother_label),
    )
    # Mother runs are perpetual vegetative cycles and never carry a phase-duration plan.
    if resolved_run_type is RunType.MOTHER or not keep_phase_plan:
        state.current_run_phase_plan = {}
    state.current_run_phase_actual_days = {}

    if operating_mode is not None:
        state.operating_mode = operating_mode
    elif state.operating_mode in (OperatingMode.STANDBY, OperatingMode.MANUAL):
        # Wake Standby or reset Manual targets back to phase Autopilot; keep explicit Advisor.
        state.operating_mode = OperatingMode.AUTOPILOT

    _reset_run_transient_state(
        state,
        prev=prev,
        next_phase=initial_phase,
        start_ts=start_ts,
        now=now_utc,
        preserve_diagnostics=False,
    )
    return archived_summary


def apply_phase_change(
    state: StoredGrowboxState,
    *,
    now: datetime,
    next_phase: GrowthPhase,
    phase_day: int = 1,
    custom_recipe_subentry_id: str | None = None,
    custom_recipe_name: str | None = None,
    primary_camera_id: str | None = None,
    evicted_journal_entries: list[RunJournalEntry] | None = None,
) -> GrowthPhase:
    """Transition ``state`` to ``next_phase`` while preserving flower-day & phase history."""
    now_utc = ensure_utc(now)
    prev_phase = state.active_phase
    prev_recipe_id = state.custom_recipe_subentry_id
    was_flowering = prev_phase in FLOWER_PHASES
    now_flowering = next_phase in FLOWER_PHASES
    clamped_day = _clamp_phase_day(phase_day)
    new_phase_start = now_utc - timedelta(days=clamped_day - 1)
    clean_recipe_name = opt_str(custom_recipe_name)

    if was_flowering and not now_flowering:
        anchor = state.flower_started_at or state.counters.phase_started_at
        # Ignore <1h misclicks; count the final partial day only when harvesting to post-harvest
        # so toggling back to veg/seedling doesn't double-count the current day.
        if anchor is not None:
            elapsed_seconds = (now_utc - ensure_utc(anchor)).total_seconds()
            if elapsed_seconds >= 3600.0:
                whole_days = int(elapsed_seconds // 86400)
                elapsed_days = (
                    max(1, whole_days + 1) if next_phase in POST_HARVEST_PHASES else whole_days
                )
                state.completed_flower_days = max(0, state.completed_flower_days) + elapsed_days
        state.flower_started_at = None
    elif now_flowering:
        if state.flower_started_at is None:
            state.flower_started_at = new_phase_start
        else:
            # Keep flower_started_at <= phase_started_at when backdating into a flower phase.
            state.flower_started_at = min(ensure_utc(state.flower_started_at), new_phase_start)

    closed_history = close_open_phase_record(
        state.current_run_phase_history,
        now=now_utc,
        fallback_phase=prev_phase.value,
        fallback_started_at=state.counters.phase_started_at,
        phase_energy_kwh=state.counters.energy.phase_energy_kwh,
    )
    if prev_phase is not next_phase:
        _record_completed_phase_actual_days(
            state,
            phase=prev_phase,
            closed_history=closed_history,
        )
    closed_history.append(
        PhaseRecord(
            phase=next_phase.value,
            started_at=new_phase_start,
            custom_recipe_name=clean_recipe_name,
        )
    )
    state.current_run_phase_history = closed_history
    state.active_phase = next_phase
    state.custom_recipe_subentry_id = custom_recipe_subentry_id

    prev = state.counters
    run_start_candidates = [new_phase_start]
    if prev.run_started_at is not None:
        run_start_candidates.append(ensure_utc(prev.run_started_at))
    if state.flower_started_at is not None:
        run_start_candidates.append(ensure_utc(state.flower_started_at))
    run_start = min(run_start_candidates)

    # Automatically log phase transitions (including switching to/from custom recipes) as
    # normal editable/deletable journal entries.
    phase_or_recipe_changed = (
        prev_phase is not next_phase
        or prev_recipe_id != custom_recipe_subentry_id
        or (custom_recipe_subentry_id is None and clean_recipe_name is not None)
    )
    if phase_or_recipe_changed:
        evicted = state.append_journal_entry(
            RunJournalEntry(
                entry_id=secrets.token_hex(6),
                timestamp_utc=now_utc,
                run_day=days_since(run_start, now_utc),
                phase=next_phase.value,
                phase_day=clamped_day,
                tags=(JOURNAL_TAG_PHASE_CHANGE,),
                content=clean_recipe_name or "",
            ),
            primary_camera_id=primary_camera_id,
        )
        if evicted_journal_entries is not None and evicted:
            evicted_journal_entries.extend(evicted)
    # Reset phase-specific control accumulators so PI/PPFD loops re-converge to new targets.
    state.counters = replace(
        prev,
        run_started_at=run_start,
        phase_started_at=new_phase_start,
        drying_equilibrium_hours=0.0,
        drying_intervention_seconds=0.0,
        lamp_warmup_rise_c=None,
        lights_on_start_temp_c=None,
        ppfd_target_dim_pct=None,
        limit_binding_seconds=(),
        saturation_active_seconds=(),
        climate_loop=ClimateLoopState(
            room_to_tent_gain=prev.climate_loop.room_to_tent_gain,
            lung_cool_no_benefit=prev.climate_loop.lung_cool_no_benefit,
            room_mold_breach_latched=prev.climate_loop.room_mold_breach_latched,
            last_exhaust_pct=prev.climate_loop.last_exhaust_pct,
        ),
        energy=replace(
            prev.energy,
            phase_energy_kwh=0.0,
            phase_energy_hours=0.0,
        ),
        action_hints=ActionHintState(
            snoozed_until=prev.action_hints.snoozed_until,
            counts=prev.action_hints.counts,
        ),
    )
    return prev_phase


def apply_set_phase_day(
    state: StoredGrowboxState,
    *,
    now: datetime,
    phase_day: int,
) -> None:
    """Adjust the current phase day (1..365) for mid-grow onboarding or corrections."""
    now_utc = ensure_utc(now)
    clamped_day = _clamp_phase_day(phase_day)
    new_phase_start = now_utc - timedelta(days=clamped_day - 1)
    prev = state.counters
    prev_phase_start = (
        ensure_utc(prev.phase_started_at) if prev.phase_started_at is not None else None
    )
    if state.active_phase in FLOWER_PHASES:
        prev_flower_start = (
            ensure_utc(state.flower_started_at) if state.flower_started_at is not None else None
        )
        if (
            prev_flower_start is None
            or prev_phase_start is None
            or prev_flower_start == prev_phase_start
        ):
            state.flower_started_at = new_phase_start
        else:
            # Preserve prior flower sub-phase duration by shifting flower_started_at by delta,
            # clamped so flowering never starts after the current phase.
            delta = new_phase_start - prev_phase_start
            state.flower_started_at = min(
                new_phase_start,
                prev_flower_start + delta,
            )
    # Keep run_started_at <= phase_started_at and flower_started_at when backdating mid-grow.
    candidates = [new_phase_start]
    if prev.run_started_at is not None:
        candidates.append(ensure_utc(prev.run_started_at))
    if state.flower_started_at is not None:
        candidates.append(ensure_utc(state.flower_started_at))
    run_start = min(candidates)
    if state.current_run_phase_history:
        last_rec = state.current_run_phase_history[-1]
        if last_rec.ended_at is None and last_rec.phase == state.active_phase.value:
            state.current_run_phase_history[-1] = replace(
                last_rec,
                started_at=new_phase_start,
            )
    else:
        state.current_run_phase_history = [
            PhaseRecord(phase=state.active_phase.value, started_at=new_phase_start)
        ]
    state.counters = replace(
        prev,
        run_started_at=run_start,
        phase_started_at=new_phase_start,
    )


def apply_reconfigured_state(
    state: StoredGrowboxState,
    *,
    now: datetime,
    new_mode: OperatingMode,
    new_phase: GrowthPhase,
    phase_day: int,
    fallback_day: int = 1,
    baseline: tuple[str, str, int] | None = None,
    cancel_lights_on_shift: bool = False,
    primary_camera_id: str | None = None,
    evicted_journal_entries: list[RunJournalEntry] | None = None,
) -> bool:
    """Apply reconfigured mode, phase, or phase_day edits to ``state``; return True if changed."""
    now_utc = ensure_utc(now)
    current_day = (
        min(365, days_since(state.counters.phase_started_at, now_utc))
        if state.counters.phase_started_at is not None
        else _clamp_phase_day(fallback_day)
    )
    # Compare against the form's opening baseline so unrelated edits don't mutate live state.
    base_mode, base_phase, base_day = baseline or (
        state.operating_mode.value,
        state.active_phase.value,
        current_day,
    )
    changed = False
    if new_mode.value != base_mode:
        state.operating_mode = new_mode
        changed = True
    clamped_day = _clamp_phase_day(phase_day)
    if new_phase.value != base_phase:
        apply_phase_change(
            state,
            now=now_utc,
            next_phase=new_phase,
            phase_day=clamped_day,
            primary_camera_id=primary_camera_id,
            evicted_journal_entries=evicted_journal_entries,
        )
        state.inspection_light_until = None
        changed = True
    elif clamped_day != base_day:
        apply_set_phase_day(state, now=now_utc, phase_day=clamped_day)
        changed = True
    if cancel_lights_on_shift and state.counters.lights_on_shift is not None:
        state.counters = replace(state.counters, lights_on_shift=None)
        changed = True
    return changed


def apply_finish_run(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    now: datetime,
    next_phase: GrowthPhase = GrowthPhase.DRYING,
    notes: str | None = None,
    dry_yield_grams: float | None = None,
    primary_camera_id: str | None = None,
    evicted_journal_entries: list[RunJournalEntry] | None = None,
) -> LastRunSummary | None:
    """Finish the active run, archive/enrich telemetry, and enter Drying or Curing."""
    now_utc = ensure_utc(now)
    prev = state.counters
    prev_phase = state.active_phase
    summary = _archive_or_enrich_active_run(
        hass,
        entry,
        state,
        now=now_utc,
        skip_empty=False,
        notes=notes,
        dry_yield_grams=dry_yield_grams,
        primary_camera_id=primary_camera_id,
        evicted_journal_entries=evicted_journal_entries,
    )
    if prev_phase in _PLAN_PHASE_SET and summary is not None:
        _record_completed_phase_actual_days(
            state,
            phase=prev_phase,
            closed_history=summary.phase_history,
        )

    # Intentionally keep state.run_counter unchanged so current_run_id still matches the
    # archived run during Drying/Curing, letting later finish/edit/start calls enrich it.
    if next_phase is GrowthPhase.CURING:
        # Curing happens in jars outside active tent climate control; park tent in Standby.
        state.operating_mode = OperatingMode.STANDBY
    elif next_phase is GrowthPhase.DRYING and state.operating_mode is OperatingMode.MANUAL:
        # Never carry flower manual setpoints (e.g. 25 °C / 1.5 kPa) into fresh-harvest 60/60 drying.
        state.operating_mode = OperatingMode.AUTOPILOT
    _reset_run_transient_state(
        state,
        prev=prev,
        next_phase=next_phase,
        start_ts=now_utc,
        now=now_utc,
        preserve_diagnostics=True,
    )
    return summary


def _merge_run_metadata(
    base: RunMetadata,
    *,
    run_name: object = UNSET,
    cultivar: object = UNSET,
    breeder: object = UNSET,
    genetics_type: object = UNSET,
    plant_count: object = UNSET,
    substrate_note: object = UNSET,
    dry_yield_grams: object = UNSET,
    expected_harvest_day: object = UNSET,
    harvest_slot_preference: object = UNSET,
    run_type: object = UNSET,
    source_mother_entry_id: object = UNSET,
    source_mother_run_id: object = UNSET,
    source_mother_label: object = UNSET,
) -> RunMetadata:
    next_name = opt_str(run_name) if run_name is not UNSET else base.run_name
    next_cultivar = opt_str(cultivar) if cultivar is not UNSET else base.cultivar
    next_breeder = opt_str(breeder) if breeder is not UNSET else base.breeder
    next_genetics = (
        parsed_gen
        if genetics_type is not UNSET
        and (parsed_gen := clean_optional_genetics(genetics_type)) is not None
        else base.genetics_type
    )
    next_plants = (
        optional_positive_int(plant_count) if plant_count is not UNSET else base.plant_count
    )
    next_substrate = opt_str(substrate_note) if substrate_note is not UNSET else base.substrate_note
    next_yield = (
        optional_positive_float(dry_yield_grams)
        if dry_yield_grams is not UNSET
        else base.dry_yield_grams
    )
    next_run_type = (
        normalize_run_type(run_type) if run_type is not UNSET else normalize_run_type(base.run_type)
    )
    next_harvest_day = (
        None
        if next_run_type is RunType.MOTHER
        else (
            optional_harvest_day(expected_harvest_day)
            if expected_harvest_day is not UNSET
            else base.expected_harvest_day
        )
    )
    next_slot_pref = (
        HARVEST_SLOT_ANY_TIME
        if next_run_type is RunType.MOTHER
        else (
            parsed_pref
            if harvest_slot_preference is not UNSET
            and (parsed_pref := clean_harvest_slot_preference(harvest_slot_preference)) is not None
            else base.harvest_slot_preference
        )
    )
    next_mother_entry = (
        _bounded_lineage(source_mother_entry_id)
        if source_mother_entry_id is not UNSET
        else base.source_mother_entry_id
    )
    next_mother_run = (
        _bounded_lineage(source_mother_run_id)
        if source_mother_run_id is not UNSET
        else base.source_mother_run_id
    )
    next_mother_label = (
        _bounded_lineage(source_mother_label)
        if source_mother_label is not UNSET
        else base.source_mother_label
    )
    return RunMetadata(
        run_name=next_name,
        cultivar=next_cultivar,
        breeder=next_breeder,
        genetics_type=next_genetics,
        plant_count=next_plants,
        substrate_note=next_substrate,
        dry_yield_grams=next_yield,
        expected_harvest_day=next_harvest_day,
        harvest_slot_preference=next_slot_pref,
        run_type=next_run_type.value,
        source_mother_entry_id=next_mother_entry,
        source_mother_run_id=next_mother_run,
        source_mother_label=next_mother_label,
    )


def apply_update_run_metadata(
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    run_id: str | None = None,
    run_name: object = UNSET,
    cultivar: object = UNSET,
    breeder: object = UNSET,
    genetics_type: object = UNSET,
    plant_count: object = UNSET,
    substrate_note: object = UNSET,
    dry_yield_grams: object = UNSET,
    expected_harvest_day: object = UNSET,
    harvest_slot_preference: object = UNSET,
    harvest_ready_marked: object = UNSET,
    run_type: object = UNSET,
    source_mother_entry_id: object = UNSET,
    source_mother_run_id: object = UNSET,
    source_mother_label: object = UNSET,
) -> tuple[bool, str, RunMetadata, str | None]:
    """Update metadata on the active run or an archived run.

    Returns ``(is_active, target_run_id, updated_metadata, new_entry_genetics)``.
    ``new_entry_genetics`` is only populated when editing the active run's genetics;
    editing an archived run NEVER alters ``entry.data[CONF_GENETICS_TYPE]``.
    """
    resolved = runs_of(state).resolve_selector(run_id, prefer_archived_on_id=True)
    if resolved is None:
        raise KeyError(run_id or "")

    if resolved.archived is not None:
        target_run = resolved.archived
        updated_meta = _merge_run_metadata(
            target_run.metadata,
            run_name=run_name,
            cultivar=cultivar,
            breeder=breeder,
            genetics_type=genetics_type,
            plant_count=plant_count,
            substrate_note=substrate_note,
            dry_yield_grams=dry_yield_grams,
            expected_harvest_day=expected_harvest_day,
            harvest_slot_preference=harvest_slot_preference,
            run_type=run_type,
            source_mother_entry_id=source_mother_entry_id,
            source_mother_run_id=source_mother_run_id,
            source_mother_label=source_mother_label,
        )
        updated_summary = replace(target_run, metadata=updated_meta)
        state.update_archived_run(updated_summary)
        return False, updated_summary.run_id, updated_meta, None

    base_meta = replace(
        state.current_run_metadata,
        genetics_type=_resolve_genetics(state.current_run_metadata.genetics_type, entry),
    )
    updated_meta = _merge_run_metadata(
        base_meta,
        run_name=run_name,
        cultivar=cultivar,
        breeder=breeder,
        genetics_type=genetics_type,
        plant_count=plant_count,
        substrate_note=substrate_note,
        dry_yield_grams=dry_yield_grams,
        expected_harvest_day=expected_harvest_day,
        harvest_slot_preference=harvest_slot_preference,
        run_type=run_type,
        source_mother_entry_id=source_mother_entry_id,
        source_mother_run_id=source_mother_run_id,
        source_mother_label=source_mother_label,
    )
    prev_slot_pref = state.current_run_metadata.harvest_slot_preference
    state.current_run_metadata = updated_meta
    # Reset one-shot harvest_slot_open trigger state when preference or ready flag changes.
    if updated_meta.harvest_slot_preference != prev_slot_pref:
        state.harvest_slot_fired_at = None
        state.harvest_slot_active_window_end = None
    if harvest_ready_marked is not UNSET:
        next_ready = bool(harvest_ready_marked)
        if next_ready != state.harvest_ready_marked:
            state.harvest_ready_marked = next_ready
            state.harvest_slot_fired_at = None
            state.harvest_slot_active_window_end = None
    if normalize_run_type(updated_meta.run_type) is RunType.MOTHER:
        state.harvest_ready_marked = False
        state.harvest_slot_fired_at = None
        state.harvest_slot_active_window_end = None
        state.current_run_phase_plan = {}
    # During Drying/Curing the active run_id is already archived; mirror edits there too.
    if runs_of(state).current_already_archived:
        latest = runs_of(state).require_latest_archived()
        state.update_latest_archived_run(replace(latest, metadata=updated_meta))
    new_entry_genetics = (
        updated_meta.genetics_type
        if updated_meta.genetics_type
        and updated_meta.genetics_type != str(entry.data.get(CONF_GENETICS_TYPE, ""))
        else None
    )
    return True, state.current_run_id, updated_meta, new_entry_genetics


def resolve_run_context_for_timestamp(
    *,
    timestamp_utc: datetime,
    run_started_at: datetime | None,
    phase_history: Sequence[PhaseRecord],
    fallback_phase: str,
    fallback_phase_started_at: datetime | None,
) -> tuple[int, str, int]:
    """Derive ``(run_day, phase, phase_day)`` for ``timestamp_utc`` from phase history."""
    ts_utc = ensure_utc(timestamp_utc)
    run_day = days_since(run_started_at, ts_utc)
    # Do not break on first match: at exact phase boundaries, the newly entered phase wins.
    matched: PhaseRecord | None = None
    last_started: PhaseRecord | None = None
    for rec in phase_history:
        if rec.started_at <= ts_utc:
            last_started = rec
            if rec.ended_at is None or ts_utc <= rec.ended_at:
                matched = rec
    if matched is None and phase_history:
        # Fall back to the latest already-started phase (for gaps or post-close timestamps),
        # or to the first recorded phase when timestamp_utc precedes the entire history.
        matched = last_started if last_started is not None else phase_history[0]
    if matched is not None:
        phase_day = days_since(matched.started_at, ts_utc)
        return run_day, matched.phase, phase_day

    phase_day = days_since(fallback_phase_started_at, ts_utc)
    return run_day, fallback_phase, phase_day
