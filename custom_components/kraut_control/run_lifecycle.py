"""Grow run lifecycle state transitions, archiving, and auto-export helpers."""

from __future__ import annotations

import logging
from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from .const import (
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_NAME,
    MAX_JOURNAL_ENTRIES_PER_RUN,
)
from .engine import GrowthPhase, OperatingMode, PersistentCounters, UnmetDemandCounters
from .export import async_build_growbox_export, async_save_export_file
from .snapshots import async_generate_run_timelapse
from .store import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunSnapshotRecord,
    StoredGrowboxState,
)

_LOGGER = logging.getLogger(__name__)

FLOWER_PHASES = frozenset(
    {
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
    }
)
POST_HARVEST_PHASES = frozenset(
    {
        GrowthPhase.DRYING,
        GrowthPhase.CURING,
    }
)


def clean_optional_text(raw: str | None) -> str | None:
    """Normalize optional user text, returning ``None`` for empty strings."""
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    return cleaned if cleaned else None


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
) -> list[PhaseRecord]:
    """Close the trailing open ``PhaseRecord`` (or synthesize one from fallback metadata)."""
    updated = list(history)
    if not updated:
        if fallback_started_at is not None:
            duration = max(1, int((now - fallback_started_at).total_seconds() // 86400) + 1)
            updated.append(
                PhaseRecord(
                    phase=fallback_phase,
                    started_at=fallback_started_at,
                    ended_at=now,
                    duration_days=duration,
                )
            )
        return updated
    last = updated[-1]
    if last.ended_at is None:
        duration = max(1, int((now - last.started_at).total_seconds() // 86400) + 1)
        updated[-1] = replace(last, ended_at=now, duration_days=duration)
    return updated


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
    electricity_price_per_kwh: float | None = None,
    currency: str | None = None,
    phase_history: tuple[PhaseRecord, ...] = (),
    notes: str | None = None,
    snapshots: tuple[RunSnapshotRecord, ...] = (),
    timelapse_path: str | None = None,
    journal: tuple[RunJournalEntry, ...] = (),
) -> LastRunSummary:
    """Build an immutable ``LastRunSummary`` snapshot for archiving."""
    total_days = (
        max(1, int((now - counters.run_started_at).total_seconds() // 86400) + 1)
        if counters.run_started_at is not None
        else 1
    )
    active_flower_days = 0
    if active_phase in FLOWER_PHASES:
        anchor = flower_started_at or counters.phase_started_at
        if anchor is not None:
            active_flower_days = max(1, int((now - anchor).total_seconds() // 86400) + 1)
    flower_days = max(0, completed_flower_days) + active_flower_days
    kwh = round(counters.energy_kwh_current_run, 4)
    estimated_cost = (
        round(kwh * max(0.0, electricity_price_per_kwh), 2)
        if electricity_price_per_kwh is not None
        else None
    )
    avg_stability = (
        round(counters.run_stability_sum_hours / counters.run_stability_hours, 2)
        if counters.run_stability_hours > 0.0
        else round(counters.stability_score_ema, 2)
    )
    return LastRunSummary(
        finished_at=now,
        total_days=total_days,
        flower_days=flower_days,
        total_energy_kwh=kwh,
        average_stability_score=avg_stability,
        run_id=run_id,
        run_number=max(1, run_number),
        run_name=run_name,
        genetics_type=genetics_type,
        started_at=counters.run_started_at,
        electricity_price_per_kwh=(
            round(max(0.0, electricity_price_per_kwh), 4)
            if electricity_price_per_kwh is not None
            else None
        ),
        estimated_cost=estimated_cost,
        currency=currency,
        phase_history=phase_history,
        notes=notes,
        snapshots=snapshots,
        timelapse_path=timelapse_path,
        journal=journal,
    )


def archive_active_cultivation_run(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    now: datetime,
    notes: str | None = None,
) -> LastRunSummary:
    """Archive the currently active cultivation run into ``state.run_history``."""
    prev = state.counters
    closed_phases = close_open_phase_record(
        state.current_run_phase_history,
        now=now,
        fallback_phase=state.active_phase.value,
        fallback_started_at=prev.phase_started_at,
    )
    price = max(
        0.0,
        float(
            entry.options.get(
                CONF_ELECTRICITY_PRICE_PER_KWH,
                DEFAULT_ELECTRICITY_PRICE_PER_KWH,
            )
        ),
    )
    summary = build_run_summary(
        now=now,
        counters=prev,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
        run_id=state.current_run_id,
        run_number=max(1, state.run_counter),
        run_name=state.current_run_name,
        genetics_type=str(entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
        electricity_price_per_kwh=price,
        currency=hass.config.currency,
        phase_history=tuple(closed_phases),
        notes=clean_optional_text(notes),
        snapshots=tuple(state.current_run_snapshots),
        journal=tuple(state.current_run_journal),
    )
    state.append_archived_run(summary)
    return summary


def enrich_latest_run_with_drying(
    state: StoredGrowboxState,
    *,
    now: datetime,
    notes: str | None = None,
) -> LastRunSummary | None:
    """Attach drying duration, energy, and notes to the most recently archived run."""
    latest = state.last_run_summary or (state.run_history[-1] if state.run_history else None)
    if latest is None:
        return None
    counters = state.counters
    anchor = counters.phase_started_at or counters.run_started_at or now
    drying_days = max(1, int((now - anchor).total_seconds() // 86400) + 1)
    drying_kwh = round(counters.energy_kwh_current_run, 4)
    merged_notes = merge_notes(latest.notes, clean_optional_text(notes))
    merged_journal = (*latest.journal, *state.current_run_journal)[-MAX_JOURNAL_ENTRIES_PER_RUN:]
    updated = replace(
        latest,
        drying_days=drying_days,
        drying_energy_kwh=drying_kwh,
        drying_finished_at=now,
        notes=merged_notes,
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
    unmet_demand_override: UnmetDemandCounters | None = None,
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
    growbox_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    want_timelapse = bool(
        entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
    )
    active_summary = summary
    if want_timelapse and len(summary.snapshots) >= 2:
        try:
            timelapse_rel = await async_generate_run_timelapse(
                hass,
                growbox_name=growbox_name,
                run_id=summary.run_id,
                snapshot_rel_paths=[s.file_path for s in summary.snapshots],
            )
            if timelapse_rel is not None:
                active_summary = replace(summary, timelapse_path=timelapse_rel)
                state.update_latest_archived_run(active_summary)
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Timelapse GIF generation failed for %s: %s", summary.run_id, err)

    try:
        payload = await async_build_growbox_export(
            hass,
            entry,
            state,
            run_selection=active_summary.run_id,
            include_statistics=True,
            include_timelapse=False,
            now_utc=now,
            unmet_demand_override=unmet_demand_override,
            advisor_phase_override=advisor_phase_override,
        )
        saved_path = await async_save_export_file(
            hass,
            growbox_name=growbox_name,
            run_label=active_summary.run_name or active_summary.run_id,
            export_format=export_format,
            payload=payload,
            now_utc=now,
        )
    except Exception as err:  # noqa: BLE001
        _LOGGER.warning("Automatic grow run export failed for %s: %s", active_summary.run_id, err)
        return None

    state.update_latest_archived_run(replace(active_summary, export_path=saved_path))
    return saved_path


def _current_run_already_archived(state: StoredGrowboxState) -> bool:
    """Return True when ``state.current_run_id`` already exists as the latest archived run."""
    latest = state.last_run_summary or (state.run_history[-1] if state.run_history else None)
    return latest is not None and latest.run_id == state.current_run_id


def _archive_unarchived_post_harvest_run(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    now: datetime,
    notes: str | None = None,
) -> LastRunSummary:
    """Archive a run that entered Drying/Curing via the phase dropdown without finish_run."""
    summary = archive_active_cultivation_run(hass, entry, state, now=now, notes=notes)
    if state.active_phase is GrowthPhase.DRYING:
        anchor = state.counters.phase_started_at or now
        drying_days = max(1, int((now - anchor).total_seconds() // 86400) + 1)
        summary = replace(
            summary,
            drying_days=drying_days,
            drying_finished_at=now,
        )
        state.update_latest_archived_run(summary)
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
) -> LastRunSummary | None:
    """Archive any active run without clobbering post-harvest archives and reset for a new run."""
    prev = state.counters
    was_post_harvest = state.active_phase in POST_HARVEST_PHASES
    already_archived = _current_run_already_archived(state)
    archived_summary: LastRunSummary | None = None
    should_increment_counter = False

    if state.active_phase is GrowthPhase.DRYING and already_archived:
        archived_summary = enrich_latest_run_with_drying(state, now=now)
        should_increment_counter = True
    elif state.active_phase is GrowthPhase.CURING and already_archived:
        latest = state.last_run_summary or state.run_history[-1]
        if state.current_run_journal:
            merged_journal = (*latest.journal, *state.current_run_journal)[
                -MAX_JOURNAL_ENTRIES_PER_RUN:
            ]
            latest = replace(latest, journal=merged_journal)
            state.update_latest_archived_run(latest)
        archived_summary = latest
        should_increment_counter = True
    elif (
        was_post_harvest
        and not already_archived
        and prev.run_started_at is not None
        and (prev.energy_kwh_current_run > 0.0 or prev.last_tick_utc is not None)
    ):
        archived_summary = _archive_unarchived_post_harvest_run(hass, entry, state, now=now)
        should_increment_counter = True
    elif (
        not was_post_harvest
        and prev.run_started_at is not None
        and (prev.energy_kwh_current_run > 0.0 or prev.last_tick_utc is not None)
    ):
        archived_summary = archive_active_cultivation_run(hass, entry, state, now=now)
        should_increment_counter = True

    if should_increment_counter:
        highest_archived = max((r.run_number for r in state.run_history), default=0)
        state.run_counter = max(
            state.run_counter + 1,
            highest_archived + 1,
        )

    clamped_day = max(1, min(365, int(phase_day)))
    start_ts = now - timedelta(days=clamped_day - 1)
    state.active_phase = initial_phase
    state.custom_recipe_subentry_id = None
    state.current_run_name = clean_optional_text(run_name)
    state.maintenance_pause_until = None
    state.inspection_light_until = None
    state.flower_started_at = start_ts if initial_phase in FLOWER_PHASES else None
    state.completed_flower_days = 0
    state.current_run_phase_history = [PhaseRecord(phase=initial_phase.value, started_at=start_ts)]
    state.current_run_snapshots = []
    state.current_run_journal = []

    if operating_mode is not None:
        state.operating_mode = operating_mode
    elif state.operating_mode is OperatingMode.STANDBY:
        state.operating_mode = OperatingMode.AUTOPILOT

    state.counters = PersistentCounters(
        run_started_at=start_ts,
        phase_started_at=start_ts,
        accumulated_dli_mol_m2_d=0.0,
        daily_irrigation_seconds=prev.daily_irrigation_seconds,
        carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
        energy_kwh_current_run=0.0,
        lifetime_energy_kwh=prev.lifetime_energy_kwh,
        pi_integral_error=0.0,
        drying_equilibrium_hours=0.0,
        last_door_open_utc=None,
        last_tick_utc=now,
        stability_score_ema=100.0,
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
) -> GrowthPhase:
    """Transition ``state`` to ``next_phase`` while preserving flower-day & phase history."""
    prev_phase = state.active_phase
    was_flowering = prev_phase in FLOWER_PHASES
    now_flowering = next_phase in FLOWER_PHASES
    clamped_day = max(1, min(365, int(phase_day)))
    new_phase_start = now - timedelta(days=clamped_day - 1)

    if was_flowering and not now_flowering:
        anchor = state.flower_started_at or state.counters.phase_started_at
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
    state.counters = replace(
        prev,
        run_started_at=run_start,
        phase_started_at=new_phase_start,
        pi_integral_error=0.0,
        drying_equilibrium_hours=0.0,
        ppfd_target_dim_pct=None,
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
            delta = new_phase_start - prev.phase_started_at
            state.flower_started_at = min(
                new_phase_start,
                state.flower_started_at + delta,
            )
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


def apply_finish_run(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    state: StoredGrowboxState,
    *,
    now: datetime,
    next_phase: GrowthPhase = GrowthPhase.DRYING,
    notes: str | None = None,
) -> LastRunSummary | None:
    """Finish the active run, archive/enrich telemetry, and enter Drying or Curing."""
    prev = state.counters
    summary: LastRunSummary | None = None
    already_archived = _current_run_already_archived(state)

    if state.active_phase is GrowthPhase.DRYING and already_archived:
        summary = enrich_latest_run_with_drying(state, now=now, notes=notes)
    elif state.active_phase is GrowthPhase.CURING and already_archived:
        latest = state.last_run_summary or state.run_history[-1]
        cleaned = clean_optional_text(notes)
        merged_journal = (*latest.journal, *state.current_run_journal)[
            -MAX_JOURNAL_ENTRIES_PER_RUN:
        ]
        if cleaned is not None or state.current_run_journal:
            latest = replace(
                latest,
                notes=merge_notes(latest.notes, cleaned),
                journal=merged_journal,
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
        )
    else:
        summary = archive_active_cultivation_run(hass, entry, state, now=now, notes=notes)

    state.active_phase = next_phase
    state.custom_recipe_subentry_id = None
    state.flower_started_at = None
    state.completed_flower_days = 0
    state.current_run_phase_history = [PhaseRecord(phase=next_phase.value, started_at=now)]
    state.current_run_snapshots = []
    state.current_run_journal = []
    if next_phase is GrowthPhase.CURING:
        state.operating_mode = OperatingMode.STANDBY
    state.counters = PersistentCounters(
        run_started_at=now,
        phase_started_at=now,
        accumulated_dli_mol_m2_d=0.0,
        daily_irrigation_seconds=prev.daily_irrigation_seconds,
        carbon_filter_wear_hours=prev.carbon_filter_wear_hours,
        energy_kwh_current_run=0.0,
        lifetime_energy_kwh=prev.lifetime_energy_kwh,
        pi_integral_error=0.0,
        drying_equilibrium_hours=0.0,
        last_door_open_utc=prev.last_door_open_utc,
        last_tick_utc=now,
        stability_score_ema=100.0,
        unmet_demand=prev.unmet_demand,
    )
    return summary
