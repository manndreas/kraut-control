"""Grow run lifecycle state transitions, archiving, and auto-export helpers."""

from __future__ import annotations

import logging
import math
import secrets
from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from ..cameras import primary_camera_entity_id, resolve_configured_cameras
from ..coercion import days_since, opt_str, safe_float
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
)
from ..engine import (
    ActionHintState,
    ClimateLoopState,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
)
from ..identifiers import entry_display_name
from ..persistence import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    partition_bounded_journal,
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
    async_generate_run_timelapse,
    filter_timelapse_media,
    group_media_by_camera,
    timelapse_rel_path_for_run,
    unique_run_media,
)

_LOGGER = logging.getLogger(__name__)
# Sentinel distinguishing omitted metadata args from explicit None (which clears the field).
UNSET: Any = object()

POST_HARVEST_PHASES = frozenset(
    {
        GrowthPhase.DRYING,
        GrowthPhase.CURING,
    }
)


def clean_optional_text(raw: str | None) -> str | None:
    """Normalize optional user text, returning ``None`` for empty strings."""
    return opt_str(raw)


def merge_notes(existing: str | None, extra: str | None) -> str | None:
    """Combine existing and newly supplied run notes."""
    if existing and extra:
        return f"{existing}\n{extra}"
    return extra or existing


def close_open_phase_record(
    history: list[PhaseRecord],
    *,
    now: datetime,
    fallback_phase: str,
    fallback_started_at: datetime | None,
    phase_energy_kwh: float | None = None,
) -> list[PhaseRecord]:
    """Close the trailing open ``PhaseRecord`` (or synthesize one from fallback metadata)."""
    resolved_energy = (
        round(phase_energy_kwh, 4)
        if phase_energy_kwh is not None
        and math.isfinite(phase_energy_kwh)
        and phase_energy_kwh > 0.0
        else None
    )
    updated = list(history)
    if not updated:
        if fallback_started_at is not None:
            duration = days_since(fallback_started_at, now)
            updated.append(
                PhaseRecord(
                    phase=fallback_phase,
                    started_at=fallback_started_at,
                    ended_at=now,
                    duration_days=duration,
                    energy_kwh=resolved_energy,
                )
            )
        return updated
    last = updated[-1]
    if last.ended_at is None:
        duration = days_since(last.started_at, now)
        updated[-1] = replace(
            last,
            ended_at=now,
            duration_days=duration,
            energy_kwh=last.energy_kwh if last.energy_kwh is not None else resolved_energy,
        )
    return updated


def clean_optional_positive_int(raw: Any) -> int | None:
    """Normalize an optional positive integer count (returns ``None`` for ``<= 0`` or empty)."""
    return optional_positive_int(raw)


def clean_optional_positive_float(raw: Any) -> float | None:
    """Normalize an optional positive float (returns ``None`` for ``<= 0`` or empty)."""
    return optional_positive_float(raw)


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


def clean_optional_genetics(raw: Any) -> str | None:
    """Normalize an optional genetics type string against ``GeneticsType``."""
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip().lower()
    valid = {g.value for g in GeneticsType}
    return cleaned if cleaned in valid else None


def clean_optional_harvest_day(raw: Any) -> int | None:
    """Normalize an optional expected harvest day (``21..240``; ``<= 0`` or ``None`` clears)."""
    return optional_harvest_day(raw)


def clean_harvest_slot_preference(raw: Any) -> str | None:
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
    electricity_price_per_kwh: float | None = None,
    currency: str | None = None,
    phase_history: tuple[PhaseRecord, ...] = (),
    role_energy_kwh: tuple[tuple[str, float], ...] = (),
    notes: str | None = None,
    timelapse_paths: tuple[tuple[str, str], ...] = (),
    journal: tuple[RunJournalEntry, ...] = (),
) -> LastRunSummary:
    """Build an immutable ``LastRunSummary`` snapshot for archiving."""
    view = compute_run_summary_view(
        now=now,
        counters=counters,
        active_phase=active_phase,
        flower_started_at=flower_started_at,
        completed_flower_days=completed_flower_days,
    )
    kwh = view.energy_kwh
    estimated_cost = (
        round(kwh * max(0.0, electricity_price_per_kwh), 2)
        if electricity_price_per_kwh is not None
        else None
    )
    return LastRunSummary(
        finished_at=now,
        total_days=view.total_days,
        flower_days=view.flower_days,
        total_energy_kwh=kwh,
        average_stability_score=view.average_stability_score,
        run_id=run_id,
        run_number=max(1, run_number),
        metadata=RunMetadata(
            run_name=run_name,
            cultivar=cultivar,
            breeder=breeder,
            genetics_type=genetics_type,
            plant_count=plant_count,
            substrate_note=substrate_note,
            dry_yield_grams=dry_yield_grams,
            expected_harvest_day=expected_harvest_day,
            harvest_slot_preference=harvest_slot_preference,
        ),
        started_at=counters.run_started_at,
        electricity_price_per_kwh=(
            round(max(0.0, electricity_price_per_kwh), 4)
            if electricity_price_per_kwh is not None
            else None
        ),
        estimated_cost=estimated_cost,
        currency=currency,
        phase_history=phase_history,
        role_energy_kwh=role_energy_kwh,
        notes=notes,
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
    prev = state.counters
    closed_phases = close_open_phase_record(
        state.current_run_phase_history,
        now=now,
        fallback_phase=state.active_phase.value,
        fallback_started_at=prev.phase_started_at,
        phase_energy_kwh=prev.energy.phase_energy_kwh,
    )
    price = max(
        0.0,
        safe_float(
            entry.options.get(CONF_ELECTRICITY_PRICE_PER_KWH),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
    )
    meta = state.current_run_metadata
    resolved_yield = (
        clean_optional_positive_float(dry_yield_grams)
        if dry_yield_grams is not None
        else meta.dry_yield_grams
    )
    summary = build_run_summary(
        now=now,
        counters=prev,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
        run_id=state.current_run_id,
        run_number=max(1, state.run_counter),
        run_name=meta.run_name,
        genetics_type=str(meta.genetics_type or entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
        cultivar=meta.cultivar,
        breeder=meta.breeder,
        plant_count=meta.plant_count,
        substrate_note=meta.substrate_note,
        dry_yield_grams=resolved_yield,
        expected_harvest_day=meta.expected_harvest_day,
        harvest_slot_preference=meta.harvest_slot_preference,
        electricity_price_per_kwh=price,
        currency=hass.config.currency,
        phase_history=tuple(closed_phases),
        role_energy_kwh=prev.energy.role_energy_kwh,
        notes=clean_optional_text(notes),
        journal=tuple(state.current_run_journal),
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
    counters = state.counters
    anchor = counters.phase_started_at or counters.run_started_at or now
    drying_days = days_since(anchor, now)
    drying_kwh = round(counters.energy.energy_kwh_current_run, 4)
    merged_notes = merge_notes(latest.notes, clean_optional_text(notes))
    merged_journal = _merge_run_journal(
        latest.journal,
        state.current_run_journal,
        primary_camera_id=primary_camera_id,
        evicted_journal_entries=evicted_journal_entries,
    )
    resolved_yield = (
        clean_optional_positive_float(dry_yield_grams)
        if dry_yield_grams is not None
        else latest.metadata.dry_yield_grams
    )
    updated = replace(
        latest,
        drying_days=drying_days,
        drying_energy_kwh=drying_kwh,
        drying_finished_at=now,
        notes=merged_notes,
        metadata=replace(latest.metadata, dry_yield_grams=resolved_yield),
        journal=merged_journal,
    )
    state.update_latest_archived_run(updated)
    return updated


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
    export_format = str(
        entry.options.get(
            CONF_AUTO_EXPORT_FORMAT,
            DEFAULT_AUTO_EXPORT_FORMAT,
        )
    )
    if export_format not in EXPORT_FORMATS:
        export_format = DEFAULT_AUTO_EXPORT_FORMAT
    growbox_name = entry_display_name(entry)
    want_timelapse = bool(
        entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
    )
    active_summary = summary
    if want_timelapse and len(unique_run_media(summary.journal, camera_only=True)) >= 2:
        configured_cams = resolve_configured_cameras(entry.options)
        buckets = group_media_by_camera(summary.journal, configured_cameras=configured_cams)
        tl_map: dict[str, str] = dict(summary.timelapse_paths)
        for bucket in buckets:
            eligible_paths = filter_timelapse_media(bucket.media)
            if len(eligible_paths) < 2:
                continue
            out_rel = timelapse_rel_path_for_run(
                growbox_name,
                summary.run_id,
                camera_id=bucket.camera_id,
                is_primary=bucket.is_primary,
            )
            try:
                timelapse_rel = await async_generate_run_timelapse(
                    hass,
                    growbox_name=growbox_name,
                    run_id=summary.run_id,
                    snapshot_rel_paths=eligible_paths,
                    output_rel_path=out_rel,
                )
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Timelapse GIF generation failed for %s: %s", summary.run_id, err)
                timelapse_rel = None
            if timelapse_rel is not None:
                tl_map[bucket.camera_id or "primary"] = timelapse_rel
        next_tl_pairs = tuple(sorted(tl_map.items()))
        if next_tl_pairs != summary.timelapse_paths:
            active_summary = replace(
                summary,
                timelapse_paths=next_tl_pairs,
            )
            state.update_archived_run(active_summary)

    try:
        # include_timelapse=False avoids regenerating the GIF already persisted above.
        payload = await async_build_growbox_export(
            hass,
            entry,
            state,
            run_selection=active_summary.run_id,
            include_statistics=True,
            include_timelapse=False,
            now_utc=now,
            advisor_counters_override=advisor_counters_override,
            advisor_phase_override=advisor_phase_override,
        )
        saved_path = await async_save_export_file(
            hass,
            growbox_name=growbox_name,
            run_label=run_display_name(active_summary, lang="en"),
            export_format=export_format,
            payload=payload,
            now_utc=now,
        )
    except Exception as err:  # noqa: BLE001
        _LOGGER.warning("Automatic grow run export failed for %s: %s", active_summary.run_id, err)
        return None

    state.update_archived_run(replace(active_summary, export_path=saved_path))
    return saved_path


def _current_run_already_archived(state: StoredGrowboxState) -> bool:
    """Return True when ``state.current_run_id`` already exists as the latest archived run."""
    return runs_of(state).current_already_archived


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
    summary = archive_active_cultivation_run(
        hass,
        entry,
        state,
        now=now,
        notes=notes,
        dry_yield_grams=dry_yield_grams,
    )
    if state.active_phase is GrowthPhase.DRYING:
        anchor = state.counters.phase_started_at or now
        drying_days = days_since(anchor, now)
        drying_kwh = (
            round(state.counters.energy.phase_energy_kwh, 4)
            if state.counters.energy.phase_energy_kwh > 0.0
            else None
        )
        # Keep cultivation and drying accounting disjoint to match finish_run(DRYING -> CURING).
        cultivation_kwh = round(max(0.0, summary.total_energy_kwh - (drying_kwh or 0.0)), 4)
        cultivation_days = max(0, summary.total_days - drying_days)
        estimated_cost = (
            round(cultivation_kwh * max(0.0, summary.electricity_price_per_kwh), 2)
            if summary.electricity_price_per_kwh is not None
            else None
        )
        summary = replace(
            summary,
            total_days=cultivation_days,
            total_energy_kwh=cultivation_kwh,
            estimated_cost=estimated_cost,
            drying_days=drying_days,
            drying_energy_kwh=drying_kwh,
            drying_finished_at=now,
        )
        state.update_archived_run(summary)
    return summary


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
    primary_camera_id: str | None = None,
    evicted_journal_entries: list[RunJournalEntry] | None = None,
) -> LastRunSummary | None:
    """Archive any active run without clobbering post-harvest archives and reset for a new run."""
    prev = state.counters
    was_post_harvest = state.active_phase in POST_HARVEST_PHASES
    already_archived = _current_run_already_archived(state)
    archived_summary: LastRunSummary | None = None
    should_increment_counter = False
    resolved_primary = (
        primary_camera_id
        if primary_camera_id is not None
        else primary_camera_entity_id(entry.options)
    )

    if state.active_phase is GrowthPhase.DRYING and already_archived:
        archived_summary = enrich_latest_run_with_drying(
            state,
            now=now,
            primary_camera_id=resolved_primary,
            evicted_journal_entries=evicted_journal_entries,
        )
        should_increment_counter = True
    elif state.active_phase is GrowthPhase.CURING and already_archived:
        latest = runs_of(state).require_latest_archived()
        if state.current_run_journal:
            latest = replace(
                latest,
                journal=_merge_run_journal(
                    latest.journal,
                    state.current_run_journal,
                    primary_camera_id=resolved_primary,
                    evicted_journal_entries=evicted_journal_entries,
                ),
            )
            state.update_latest_archived_run(latest)
        archived_summary = latest
        should_increment_counter = True
    # Only archive unarchived runs that actually ticked/drew energy (skip brand-new empty state).
    elif (
        was_post_harvest
        and not already_archived
        and prev.run_started_at is not None
        and (prev.energy.energy_kwh_current_run > 0.0 or prev.last_tick_utc is not None)
    ):
        archived_summary = _archive_unarchived_post_harvest_run(hass, entry, state, now=now)
        should_increment_counter = True
    elif (
        not was_post_harvest
        and prev.run_started_at is not None
        and (prev.energy.energy_kwh_current_run > 0.0 or prev.last_tick_utc is not None)
    ):
        archived_summary = archive_active_cultivation_run(hass, entry, state, now=now)
        should_increment_counter = True

    # Guard against run_id collisions if imported history exceeds run_counter.
    if should_increment_counter:
        highest_archived = max((r.run_number for r in state.run_history), default=0)
        state.run_counter = max(
            state.run_counter + 1,
            highest_archived + 1,
        )

    clamped_day = max(1, min(365, int(phase_day)))
    start_ts = now - timedelta(days=clamped_day - 1)
    cleaned_name = clean_optional_text(run_name)
    resolved_genetics = clean_optional_genetics(genetics_type) or str(
        entry.data.get(CONF_GENETICS_TYPE, GeneticsType.PHOTOPERIOD.value)
    )
    state.active_phase = initial_phase
    state.custom_recipe_subentry_id = None
    state.current_run_metadata = RunMetadata(
        run_name=cleaned_name,
        cultivar=clean_optional_text(cultivar),
        breeder=clean_optional_text(breeder),
        genetics_type=resolved_genetics,
        plant_count=clean_optional_positive_int(plant_count),
        substrate_note=clean_optional_text(substrate_note),
        dry_yield_grams=None,
    )
    state.maintenance_pause_until = None
    state.inspection_light_until = None
    state.flower_started_at = start_ts if initial_phase in FLOWER_PHASES else None
    state.completed_flower_days = 0
    state.current_run_phase_history = [PhaseRecord(phase=initial_phase.value, started_at=start_ts)]
    if not keep_phase_plan:
        state.current_run_phase_plan = {}
    state.harvest_ready_marked = False
    state.harvest_slot_fired_at = None
    state.harvest_slot_active_window_end = None
    state.current_run_journal = []

    if operating_mode is not None:
        state.operating_mode = operating_mode
    elif state.operating_mode in (OperatingMode.STANDBY, OperatingMode.MANUAL):
        # Wake Standby or reset Manual targets back to phase Autopilot; keep explicit Advisor.
        state.operating_mode = OperatingMode.AUTOPILOT

    state.counters = PersistentCounters(
        run_started_at=start_ts,
        phase_started_at=start_ts,
        accumulated_dli_mol_m2_d=0.0,
        daily_irrigation_seconds=prev.daily_irrigation_seconds,
        carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
        drying_equilibrium_hours=0.0,
        last_door_open_utc=None,
        last_tick_utc=now,
        stability_score_ema=100.0,
        lights_on_shift=prev.lights_on_shift,
        climate_loop=ClimateLoopState(room_to_tent_gain=prev.climate_loop.room_to_tent_gain),
        energy=EnergyCounters(
            lifetime_energy_kwh=prev.energy.lifetime_energy_kwh,
            light_dim_curve=prev.energy.light_dim_curve,
        ),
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
    prev_phase = state.active_phase
    prev_recipe_id = state.custom_recipe_subentry_id
    was_flowering = prev_phase in FLOWER_PHASES
    now_flowering = next_phase in FLOWER_PHASES
    clamped_day = max(1, min(365, int(phase_day)))
    new_phase_start = now - timedelta(days=clamped_day - 1)

    if was_flowering and not now_flowering:
        anchor = state.flower_started_at or state.counters.phase_started_at
        # Ignore <1h misclicks; count the final partial day only when harvesting to post-harvest
        # so toggling back to veg/seedling doesn't double-count the current day.
        if anchor is not None and (now - anchor).total_seconds() >= 3600.0:
            whole_days = int((now - anchor).total_seconds() // 86400)
            elapsed_days = (
                max(1, whole_days + 1) if next_phase in POST_HARVEST_PHASES else whole_days
            )
            state.completed_flower_days += elapsed_days
        state.flower_started_at = None
    elif now_flowering and state.flower_started_at is None:
        state.flower_started_at = new_phase_start

    closed_history = close_open_phase_record(
        state.current_run_phase_history,
        now=now,
        fallback_phase=prev_phase.value,
        fallback_started_at=state.counters.phase_started_at,
        phase_energy_kwh=state.counters.energy.phase_energy_kwh,
    )
    closed_history.append(
        PhaseRecord(
            phase=next_phase.value,
            started_at=new_phase_start,
            custom_recipe_name=custom_recipe_name,
        )
    )
    state.current_run_phase_history = closed_history
    state.active_phase = next_phase
    state.custom_recipe_subentry_id = custom_recipe_subentry_id

    prev = state.counters
    run_start = (
        min(prev.run_started_at, new_phase_start)
        if prev.run_started_at is not None
        else new_phase_start
    )
    # Automatically log phase transitions (including switching to/from custom recipes) as
    # normal editable/deletable journal entries.
    phase_or_recipe_changed = (
        prev_phase is not next_phase
        or prev_recipe_id != custom_recipe_subentry_id
        or (custom_recipe_subentry_id is None and bool(custom_recipe_name))
    )
    if phase_or_recipe_changed:
        evicted = state.append_journal_entry(
            RunJournalEntry(
                entry_id=secrets.token_hex(6),
                timestamp_utc=now,
                run_day=days_since(run_start, now),
                phase=next_phase.value,
                phase_day=clamped_day,
                tags=(JOURNAL_TAG_PHASE_CHANGE,),
                text=custom_recipe_name.strip() if custom_recipe_name else "",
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
    clamped_day = max(1, min(365, int(phase_day)))
    new_phase_start = now - timedelta(days=clamped_day - 1)
    prev = state.counters
    if state.active_phase in FLOWER_PHASES:
        if (
            state.flower_started_at is None
            or prev.phase_started_at is None
            or state.flower_started_at == prev.phase_started_at
        ):
            state.flower_started_at = new_phase_start
        else:
            # Preserve prior flower sub-phase duration by shifting flower_started_at by delta,
            # clamped so flowering never starts after the current phase.
            delta = new_phase_start - prev.phase_started_at
            state.flower_started_at = min(
                new_phase_start,
                state.flower_started_at + delta,
            )
    # Keep run_started_at <= phase_started_at and flower_started_at when backdating mid-grow.
    candidates = [new_phase_start]
    if prev.run_started_at is not None:
        candidates.append(prev.run_started_at)
    if state.flower_started_at is not None:
        candidates.append(state.flower_started_at)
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
    current_day = (
        min(365, days_since(state.counters.phase_started_at, now))
        if state.counters.phase_started_at is not None
        else max(1, min(365, fallback_day))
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
    clamped_day = max(1, min(365, phase_day))
    if new_phase.value != base_phase:
        apply_phase_change(
            state,
            now=now,
            next_phase=new_phase,
            phase_day=clamped_day,
            primary_camera_id=primary_camera_id,
            evicted_journal_entries=evicted_journal_entries,
        )
        state.inspection_light_until = None
        changed = True
    elif clamped_day != base_day:
        apply_set_phase_day(state, now=now, phase_day=clamped_day)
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
    prev = state.counters
    summary: LastRunSummary | None = None
    already_archived = _current_run_already_archived(state)
    resolved_primary = (
        primary_camera_id
        if primary_camera_id is not None
        else primary_camera_entity_id(entry.options)
    )

    if state.active_phase is GrowthPhase.DRYING and already_archived:
        summary = enrich_latest_run_with_drying(
            state,
            now=now,
            notes=notes,
            dry_yield_grams=dry_yield_grams,
            primary_camera_id=resolved_primary,
            evicted_journal_entries=evicted_journal_entries,
        )
    elif state.active_phase is GrowthPhase.CURING and already_archived:
        latest = runs_of(state).require_latest_archived()
        cleaned = clean_optional_text(notes)
        cleaned_yield = (
            clean_optional_positive_float(dry_yield_grams)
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
        summary = latest
    elif state.active_phase in POST_HARVEST_PHASES and not already_archived:
        summary = _archive_unarchived_post_harvest_run(
            hass,
            entry,
            state,
            now=now,
            notes=notes,
            dry_yield_grams=dry_yield_grams,
        )
    else:
        summary = archive_active_cultivation_run(
            hass,
            entry,
            state,
            now=now,
            notes=notes,
            dry_yield_grams=dry_yield_grams,
        )

    # Intentionally keep state.run_counter unchanged so current_run_id still matches the
    # archived run during Drying/Curing, letting later finish/edit/start calls enrich it.
    state.active_phase = next_phase
    state.custom_recipe_subentry_id = None
    state.maintenance_pause_until = None
    state.inspection_light_until = None
    state.flower_started_at = None
    state.completed_flower_days = 0
    state.current_run_phase_history = [PhaseRecord(phase=next_phase.value, started_at=now)]
    state.harvest_ready_marked = False
    state.harvest_slot_fired_at = None
    state.harvest_slot_active_window_end = None
    state.current_run_journal = []
    if next_phase is GrowthPhase.CURING:
        # Curing happens in jars outside active tent climate control; park tent in Standby.
        state.operating_mode = OperatingMode.STANDBY
    elif next_phase is GrowthPhase.DRYING and state.operating_mode is OperatingMode.MANUAL:
        # Never carry flower manual setpoints (e.g. 25 °C / 1.5 kPa) into fresh-harvest 60/60 drying.
        state.operating_mode = OperatingMode.AUTOPILOT
    state.counters = PersistentCounters(
        run_started_at=now,
        phase_started_at=now,
        accumulated_dli_mol_m2_d=0.0,
        daily_irrigation_seconds=prev.daily_irrigation_seconds,
        carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
        drying_equilibrium_hours=0.0,
        last_door_open_utc=prev.last_door_open_utc,
        last_tick_utc=now,
        stability_score_ema=100.0,
        role_load=prev.role_load,
        lights_on_shift=prev.lights_on_shift,
        climate_loop=ClimateLoopState(room_to_tent_gain=prev.climate_loop.room_to_tent_gain),
        energy=EnergyCounters(
            lifetime_energy_kwh=prev.energy.lifetime_energy_kwh,
            light_dim_curve=prev.energy.light_dim_curve,
        ),
        action_hints=ActionHintState(counts=prev.action_hints.counts),
        unmet_demand=prev.unmet_demand,
    )
    return summary


def apply_update_run_metadata(
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    run_id: str | None = None,
    run_name: Any = UNSET,
    cultivar: Any = UNSET,
    breeder: Any = UNSET,
    genetics_type: Any = UNSET,
    plant_count: Any = UNSET,
    substrate_note: Any = UNSET,
    dry_yield_grams: Any = UNSET,
    expected_harvest_day: Any = UNSET,
    harvest_slot_preference: Any = UNSET,
    harvest_ready_marked: Any = UNSET,
) -> tuple[bool, str, RunMetadata, str | None]:
    """Update metadata on the active run or an archived run.

    Returns ``(is_active, target_run_id, updated_metadata, new_entry_genetics)``.
    ``new_entry_genetics`` is only populated when editing the active run's genetics;
    editing an archived run NEVER alters ``entry.data[CONF_GENETICS_TYPE]``.
    """
    resolved = runs_of(state).resolve_selector(run_id, prefer_archived_on_id=True)
    if resolved is None:
        raise KeyError(run_id or "")
    is_active = resolved.is_active

    def _merge_meta(base: RunMetadata) -> RunMetadata:
        next_name = clean_optional_text(run_name) if run_name is not UNSET else base.run_name
        next_cultivar = clean_optional_text(cultivar) if cultivar is not UNSET else base.cultivar
        next_breeder = clean_optional_text(breeder) if breeder is not UNSET else base.breeder
        next_genetics = base.genetics_type
        if genetics_type is not UNSET:
            parsed_gen = clean_optional_genetics(genetics_type)
            if parsed_gen is not None:
                next_genetics = parsed_gen
        next_plants = (
            clean_optional_positive_int(plant_count)
            if plant_count is not UNSET
            else base.plant_count
        )
        next_substrate = (
            clean_optional_text(substrate_note)
            if substrate_note is not UNSET
            else base.substrate_note
        )
        next_yield = (
            clean_optional_positive_float(dry_yield_grams)
            if dry_yield_grams is not UNSET
            else base.dry_yield_grams
        )
        next_harvest_day = (
            clean_optional_harvest_day(expected_harvest_day)
            if expected_harvest_day is not UNSET
            else base.expected_harvest_day
        )
        next_slot_pref = base.harvest_slot_preference
        if harvest_slot_preference is not UNSET:
            parsed_pref = clean_harvest_slot_preference(harvest_slot_preference)
            if parsed_pref is not None:
                next_slot_pref = parsed_pref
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
        )

    if is_active:
        base_meta = replace(
            state.current_run_metadata,
            genetics_type=state.current_run_metadata.genetics_type
            or str(entry.data.get(CONF_GENETICS_TYPE, GeneticsType.PHOTOPERIOD.value)),
        )
        updated_meta = _merge_meta(base_meta)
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
        # During Drying/Curing the active run_id is already archived; mirror edits there too.
        if _current_run_already_archived(state):
            latest = runs_of(state).require_latest_archived()
            state.update_latest_archived_run(replace(latest, metadata=updated_meta))
        new_entry_genetics = (
            updated_meta.genetics_type
            if updated_meta.genetics_type
            and updated_meta.genetics_type != str(entry.data.get(CONF_GENETICS_TYPE, ""))
            else None
        )
        return True, state.current_run_id, updated_meta, new_entry_genetics

    target_run = resolved.archived
    if target_run is None:
        raise KeyError(run_id or "")

    updated_meta = _merge_meta(target_run.metadata)
    updated_summary = replace(target_run, metadata=updated_meta)
    state.update_archived_run(updated_summary)
    return False, updated_summary.run_id, updated_meta, None


def resolve_run_context_for_timestamp(
    *,
    timestamp_utc: datetime,
    run_started_at: datetime | None,
    phase_history: tuple[PhaseRecord, ...] | list[PhaseRecord],
    fallback_phase: str,
    fallback_phase_started_at: datetime | None,
) -> tuple[int, str, int]:
    """Derive ``(run_day, phase, phase_day)`` for ``timestamp_utc`` from phase history."""
    run_day = days_since(run_started_at, timestamp_utc)
    # Do not break on first match: at exact phase boundaries, the newly entered phase wins.
    matched: PhaseRecord | None = None
    for rec in phase_history:
        if rec.started_at <= timestamp_utc and (
            rec.ended_at is None or timestamp_utc <= rec.ended_at
        ):
            matched = rec
    if matched is None and phase_history:
        if timestamp_utc < phase_history[0].started_at:
            matched = phase_history[0]
        else:
            matched = phase_history[-1]
    if matched is not None:
        phase_day = days_since(matched.started_at, timestamp_utc)
        return run_day, matched.phase, phase_day

    phase_day = days_since(fallback_phase_started_at, timestamp_utc)
    return run_day, fallback_phase, phase_day
