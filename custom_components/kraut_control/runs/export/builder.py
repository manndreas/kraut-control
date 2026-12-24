"""Run selection, serialization, timelapse attachment, and export payload orchestration."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from datetime import datetime
from typing import Final, Literal, cast

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...advisors.setup import evaluate_setup_advisor
from ...cameras import ConfiguredCamera, resolve_configured_cameras
from ...coercion import days_since, iso_to_dt, safe_float
from ...const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
    STATISTICS_SOURCE_RECORDER_LTS,
)
from ...docs_links import export_schema_url
from ...engine.models import GrowthPhase, PersistentCounters
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry
from ...persistence import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    compute_yield_grams_per_kwh,
)
from ..export_schema import (
    ExportGeneticsType,
    ExportGrowbox,
    ExportGrowthPhase,
    ExportPayload,
    ExportPhase,
    ExportRun,
    ExportSetupAdvisor,
    ExportSnapshot,
    ExportStatisticsResolution,
)
from ..journal import journal_entry_to_dict
from ..metrics import compute_run_summary_view, resolve_run_display_name
from ..repository import runs_of
from ..snapshots import (
    ProjectedRunMedia,
    async_ensure_run_timelapse,
    async_generate_run_timelapses_by_camera,
    group_snapshot_paths_by_camera,
    timelapse_rel_path_for_run,
    unique_run_media,
)
from .statistics import (
    _async_query_period_statistics,
    _discover_metric_entities,
    build_run_phase_windows,
    build_statistics_warning,
    resolve_entry_lights_on_time,
)

EXPORT_SCHEMA_VERSION: Final[Literal[1]] = 1
RUN_SELECTION_LATEST: Final = "latest"
RUN_SELECTION_CURRENT: Final = "current"
RUN_SELECTION_ALL: Final = "all"


def _select_runs_for_export(
    *,
    selection: str,
    raw_selection: str,
    growbox_name: str,
    state: StoredGrowboxState,
    archived_runs: list[LastRunSummary],
    build_current_run: Callable[[], ExportRun],
    currency: str,
    include_journal_and_media: bool = True,
) -> list[ExportRun]:
    if selection == RUN_SELECTION_CURRENT:
        return [build_current_run()]
    if selection == RUN_SELECTION_LATEST:
        if archived_runs:
            return [
                _archived_run_to_dict(
                    archived_runs[-1],
                    currency=currency,
                    include_journal_and_media=include_journal_and_media,
                )
            ]
        return [build_current_run()]
    if selection == RUN_SELECTION_ALL:
        # Post-harvest, current_run_id may already be archived; merge media instead of duping.
        cur_id_lower = state.current_run_id.lower()
        archived_dicts = [
            _archived_run_to_dict(
                run,
                currency=currency,
                include_journal_and_media=include_journal_and_media,
            )
            for run in archived_runs
        ]
        current_run_dict = build_current_run()
        matching_idx = next(
            (
                idx
                for idx, item in enumerate(archived_dicts)
                if str(item.get("run_id") or "").lower() == cur_id_lower
            ),
            None,
        )
        if matching_idx is not None:
            _merge_post_harvest_export_media(archived_dicts[matching_idx], current_run_dict)
            return archived_dicts
        return [*archived_dicts, current_run_dict]

    resolved = runs_of(state).resolve_selector(selection, prefer_archived_on_id=True)
    if resolved is None:
        msg = f"Unknown run_id '{raw_selection}' for growbox '{growbox_name}'"
        raise KeyError(msg)
    if resolved.is_active or resolved.archived is None:
        return [build_current_run()]
    return [
        _archived_run_to_dict(
            resolved.archived,
            currency=currency,
            include_journal_and_media=include_journal_and_media,
        )
    ]


async def async_attach_export_timelapses(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    selected_runs: Sequence[ExportRun],
    configured_cameras: Sequence[ConfiguredCamera] = (),
    ensure_fresh: bool = False,
    timelapse_enabled: bool = True,
) -> bool:
    """Generate or refresh per-camera timelapses on export run dicts; return whether any rebuilt."""
    if not timelapse_enabled:
        for run_dict in selected_runs:
            run_dict.pop("timelapse_paths", None)
        return False
    rebuilt_any = False
    for run_dict in selected_runs:
        snaps = [s for s in (run_dict.get("snapshots") or ()) if isinstance(s, Mapping)]
        run_id_str = str(run_dict.get("run_id") or "run")
        groups = group_snapshot_paths_by_camera(snaps, configured_cameras=configured_cameras)
        if ensure_fresh:
            tl_map: dict[str, str] = {}
            for cam_id, is_primary, rel_paths in groups:
                if len(rel_paths) < 2:
                    continue
                out_rel = timelapse_rel_path_for_run(
                    growbox_name,
                    run_id_str,
                    camera_id=cam_id,
                    is_primary=is_primary,
                )
                tl_rel, rebuilt = await async_ensure_run_timelapse(
                    hass,
                    growbox_name=growbox_name,
                    run_id=run_id_str,
                    snapshot_rel_paths=rel_paths,
                    output_rel_path=out_rel,
                )
                if tl_rel is not None:
                    tl_map[cam_id or "primary"] = tl_rel
                rebuilt_any = rebuilt_any or rebuilt
            if tl_map:
                run_dict["timelapse_paths"] = tl_map
            else:
                run_dict.pop("timelapse_paths", None)
        elif len(snaps) >= 2:
            tl_map = await async_generate_run_timelapses_by_camera(
                hass,
                growbox_name=growbox_name,
                run_id=run_id_str,
                camera_groups=groups,
                existing_map=run_dict.get("timelapse_paths"),
            )
            if tl_map:
                run_dict["timelapse_paths"] = tl_map
    return rebuilt_any


def _merge_post_harvest_export_media(
    archived_dict: ExportRun,
    current_run_dict: ExportRun,
) -> None:
    """Fold unmerged post-harvest snapshots & journal entries into the archived export copy."""
    extra_snaps = current_run_dict.get("snapshots") or []
    if extra_snaps:
        existing_snaps = list(archived_dict.get("snapshots") or ())
        seen_paths = {str(s.get("file_path") or "") for s in existing_snaps}
        for snap in extra_snaps:
            fp = str(snap.get("file_path") or "")
            if fp and fp not in seen_paths:
                seen_paths.add(fp)
                existing_snaps.append(snap)
        archived_dict["snapshots"] = existing_snaps

    extra_journal = current_run_dict.get("journal") or []
    if extra_journal:
        existing_journal = list(archived_dict.get("journal") or ())
        seen_ids = {str(item.get("entry_id") or "") for item in existing_journal}
        for item in extra_journal:
            eid = str(item.get("entry_id") or "")
            if not eid or eid not in seen_ids:
                if eid:
                    seen_ids.add(eid)
                existing_journal.append(item)
        existing_journal.sort(
            key=lambda item: (str(item.get("timestamp_utc") or ""), str(item.get("entry_id") or ""))
        )
        archived_dict["journal"] = existing_journal


def _phase_record_to_export_dict(
    rec: PhaseRecord,
    *,
    now: datetime,
    active_phase_energy_kwh: float | None = None,
) -> ExportPhase:
    duration = rec.duration_days
    if duration is None:
        end_ref = rec.ended_at or now
        duration = days_since(rec.started_at, end_ref)
    energy = (
        rec.energy_kwh
        if rec.energy_kwh is not None
        else (
            active_phase_energy_kwh
            if (
                rec.ended_at is None
                and active_phase_energy_kwh is not None
                and active_phase_energy_kwh > 0.0
            )
            else None
        )
    )
    payload: ExportPhase = {
        "phase": cast(ExportGrowthPhase, rec.phase),
        "started_at": rec.started_at.isoformat(),
        "ended_at": rec.ended_at.isoformat() if rec.ended_at is not None else None,
        "duration_days": duration,
        "custom_recipe_name": rec.custom_recipe_name,
    }
    if energy is not None and math.isfinite(energy) and energy >= 0.0:
        payload["energy_kwh"] = round(energy, 4)
    return payload


def _projected_media_to_export_snapshot(rec: ProjectedRunMedia) -> ExportSnapshot:
    return {
        "captured_at": rec.captured_at.isoformat(),
        "file_path": rec.file_path,
        "run_day": rec.run_day,
        "phase": cast(ExportGrowthPhase, rec.phase),
        "phase_day": rec.phase_day,
        "slot_key": rec.slot_key,
        "canopy_temp_c": rec.canopy_temp_c,
        "canopy_rh_pct": rec.canopy_rh_pct,
        "leaf_vpd_kpa": rec.leaf_vpd_kpa,
        "camera_id": rec.camera_id,
        "camera_label": rec.camera_label,
        "source": "upload" if rec.source == "upload" else "camera",
        "note": rec.text or None,
        "starred": rec.starred,
        "exclude_from_timelapse": rec.exclude_from_timelapse,
    }


def _build_export_run_dict(
    *,
    run_id: str,
    run_number: int,
    meta: RunMetadata,
    status: Literal["active", "completed"],
    genetics_type: ExportGeneticsType | None,
    yield_grams_per_kwh: float | None,
    started_at: datetime | None,
    finished_at: datetime | None,
    total_days: int,
    flower_days: int,
    total_energy_kwh: float,
    electricity_price_per_kwh: float | None,
    estimated_cost: float | None,
    currency: str,
    average_stability_score: float | None,
    phase_history: list[ExportPhase],
    journal: Sequence[RunJournalEntry],
    role_energy_kwh: Sequence[tuple[str, float]],
    active_phase: ExportGrowthPhase | None = None,
    drying_days: int | None = None,
    drying_energy_kwh: float | None = None,
    drying_finished_at: datetime | None = None,
    notes: str | None = None,
    export_path: str | None = None,
    timelapse_paths: Sequence[tuple[str, str]] = (),
    include_journal_and_media: bool = True,
) -> ExportRun:
    out: ExportRun = {
        "run_id": run_id,
        "run_number": run_number,
        "run_name": meta.run_name,
        "display_name": resolve_run_display_name(
            run_name=meta.run_name,
            cultivar=meta.cultivar,
            started_at=started_at,
            run_number=run_number,
            run_id=run_id,
            lang="en",
        ),
        "status": status,
        "genetics_type": genetics_type,
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": meta.dry_yield_grams,
        "yield_grams_per_kwh": yield_grams_per_kwh,
        "started_at": started_at.isoformat() if started_at is not None else None,
        "finished_at": finished_at.isoformat() if finished_at is not None else None,
        "total_days": total_days,
        "flower_days": flower_days,
        "drying_days": drying_days,
        "drying_energy_kwh": drying_energy_kwh,
        "drying_finished_at": (
            drying_finished_at.isoformat() if drying_finished_at is not None else None
        ),
        "total_energy_kwh": round(total_energy_kwh, 4),
        "electricity_price_per_kwh": electricity_price_per_kwh,
        "estimated_cost": estimated_cost,
        "currency": currency,
        "average_stability_score": average_stability_score,
        "phase_history": phase_history,
        "snapshots": (
            [_projected_media_to_export_snapshot(rec) for rec in unique_run_media(journal)]
            if include_journal_and_media
            else []
        ),
        "journal": (
            [journal_entry_to_dict(item) for item in journal] if include_journal_and_media else []
        ),
        "notes": notes,
        "export_path": export_path,
        "statistics": {},
    }
    if active_phase is not None:
        out["active_phase"] = active_phase
    if timelapse_paths:
        out["timelapse_paths"] = {
            cam_id: rel_path for cam_id, rel_path in timelapse_paths if cam_id and rel_path
        }
    if role_energy_kwh:
        out["role_energy_kwh"] = {
            role: round(kwh, 4) for role, kwh in role_energy_kwh if role and kwh > 0.0
        }
    if meta.expected_harvest_day is not None:
        out["expected_harvest_day"] = meta.expected_harvest_day
    return out


def _archived_run_to_dict(
    run: LastRunSummary,
    *,
    currency: str,
    include_journal_and_media: bool = True,
) -> ExportRun:
    meta = run.metadata
    return _build_export_run_dict(
        run_id=run.run_id,
        run_number=run.run_number,
        meta=meta,
        status="completed",
        genetics_type=(
            cast(ExportGeneticsType, meta.genetics_type) if meta.genetics_type is not None else None
        ),
        yield_grams_per_kwh=run.yield_grams_per_kwh,
        started_at=run.started_at,
        finished_at=run.finished_at,
        total_days=run.total_days,
        flower_days=run.flower_days,
        drying_days=run.drying_days,
        drying_energy_kwh=run.drying_energy_kwh,
        drying_finished_at=run.drying_finished_at,
        total_energy_kwh=run.total_energy_kwh,
        electricity_price_per_kwh=run.electricity_price_per_kwh,
        estimated_cost=run.estimated_cost,
        currency=run.currency or currency,
        average_stability_score=run.average_stability_score,
        phase_history=[
            _phase_record_to_export_dict(rec, now=run.finished_at) for rec in run.phase_history
        ],
        journal=run.journal,
        role_energy_kwh=run.role_energy_kwh,
        notes=run.notes,
        export_path=run.export_path,
        timelapse_paths=run.timelapse_paths,
        include_journal_and_media=include_journal_and_media,
    )


def _build_current_run_dict(
    *,
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    now: datetime,
    price_per_kwh: float,
    currency: str,
    include_journal_and_media: bool = True,
) -> ExportRun:
    counters = state.counters
    view = compute_run_summary_view(
        now=now,
        counters=counters,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
    )
    kwh = view.energy_kwh
    phases = state.current_run_phase_history
    if not phases and counters.phase_started_at is not None:
        phases = [PhaseRecord(phase=state.active_phase.value, started_at=counters.phase_started_at)]
    meta = state.current_run_metadata
    return _build_export_run_dict(
        run_id=state.current_run_id,
        run_number=max(1, state.run_counter),
        meta=meta,
        status="active",
        active_phase=state.active_phase.value,
        genetics_type=cast(
            ExportGeneticsType,
            str(meta.genetics_type or entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
        ),
        yield_grams_per_kwh=compute_yield_grams_per_kwh(meta.dry_yield_grams, kwh),
        started_at=counters.run_started_at,
        finished_at=None,
        total_days=view.total_days,
        flower_days=view.flower_days,
        total_energy_kwh=kwh,
        electricity_price_per_kwh=round(max(0.0, price_per_kwh), 4),
        estimated_cost=round(kwh * max(0.0, price_per_kwh), 2),
        currency=currency,
        average_stability_score=view.average_stability_score,
        phase_history=[
            _phase_record_to_export_dict(
                rec, now=now, active_phase_energy_kwh=counters.energy.phase_energy_kwh
            )
            for rec in phases
        ],
        journal=state.current_run_journal,
        role_energy_kwh=counters.energy.role_energy_kwh,
        include_journal_and_media=include_journal_and_media,
    )


async def async_build_growbox_export(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    *,
    run_selection: str = RUN_SELECTION_LATEST,
    include_statistics: bool = True,
    statistics_resolution: ExportStatisticsResolution = STATISTICS_RESOLUTION_DAY,
    include_timelapse: bool | None = None,
    now_utc: datetime | None = None,
    advisor_counters_override: PersistentCounters | None = None,
    advisor_phase_override: GrowthPhase | None = None,
    include_setup_advisor: bool = True,
    include_journal_and_media: bool = True,
) -> ExportPayload:
    """Build a structured export payload for one growbox and selected run(s)."""
    now = now_utc or dt_util.utcnow()
    growbox_name = entry_display_name(entry)
    resolution: ExportStatisticsResolution = (
        STATISTICS_RESOLUTION_HOUR
        if statistics_resolution == STATISTICS_RESOLUTION_HOUR
        else STATISTICS_RESOLUTION_DAY
    )
    price = safe_float(
        entry.options.get(
            CONF_ELECTRICITY_PRICE_PER_KWH,
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
        DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    )
    currency = hass.config.currency

    archived_runs = runs_of(state).archived
    selection = run_selection.strip().lower() if run_selection else RUN_SELECTION_LATEST
    selected_runs = _select_runs_for_export(
        selection=selection,
        raw_selection=run_selection,
        growbox_name=growbox_name,
        state=state,
        archived_runs=archived_runs,
        build_current_run=lambda: _build_current_run_dict(
            entry=entry,
            state=state,
            now=now,
            price_per_kwh=price,
            currency=currency,
            include_journal_and_media=include_journal_and_media,
        ),
        currency=currency,
        include_journal_and_media=include_journal_and_media,
    )

    metric_entities = _discover_metric_entities(hass, entry)
    statistics_available = False
    recorder_queried = False
    recorder_ok = False
    observed_keys: set[str] = set()
    coverage_samples: list[float] = []

    if include_statistics and metric_entities:
        lights_on_time = resolve_entry_lights_on_time(entry)
        local_tz = dt_util.get_default_time_zone()
        for run_dict in selected_runs:
            start_dt = iso_to_dt(run_dict.get("started_at"))
            end_dt = (
                iso_to_dt(run_dict.get("drying_finished_at"))
                or iso_to_dt(run_dict.get("finished_at"))
                or now
            )
            if start_dt is None or end_dt <= start_dt:
                run_dict["statistics"] = {}
                continue
            recorder_queried = True
            phase_windows, fallback_hours, fallback_lock = build_run_phase_windows(entry, run_dict)
            ok, stats = await _async_query_period_statistics(
                hass,
                start_time=start_dt,
                end_time=end_dt,
                metric_entities=metric_entities,
                resolution=resolution,
                lights_on_time=lights_on_time,
                local_tz=local_tz,
                phase_windows=phase_windows,
                fallback_hours_on=fallback_hours,
                fallback_lock_light_off=fallback_lock,
            )
            recorder_ok = recorder_ok or ok
            run_dict["statistics"] = stats
            if stats:
                statistics_available = True
                observed_keys.update(stats.keys())
                coverage_samples.extend(
                    float(metric["coverage_pct"])
                    for metric in stats.values()
                    if "coverage_pct" in metric
                )
    else:
        for run_dict in selected_runs:
            run_dict["statistics"] = {}

    statistics_warning = build_statistics_warning(
        include_statistics=include_statistics,
        metric_entities=metric_entities,
        recorder_queried=recorder_queried,
        recorder_ok=recorder_ok,
        statistics_available=statistics_available,
        observed_keys=observed_keys,
        coverage_samples=coverage_samples,
        resolution=resolution,
    )

    want_timelapse = (
        include_timelapse
        if include_timelapse is not None
        else bool(entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF))
    )
    if want_timelapse:
        await async_attach_export_timelapses(
            hass,
            growbox_name=growbox_name,
            selected_runs=selected_runs,
            configured_cameras=resolve_configured_cameras(entry.options),
        )

    advisor_dict: ExportSetupAdvisor | None = None
    if include_setup_advisor:
        advisor_counters = (
            advisor_counters_override if advisor_counters_override is not None else state.counters
        )
        advisor_dict = evaluate_setup_advisor(
            hass,
            entry,
            unmet_demand=advisor_counters.unmet_demand,
            role_load=advisor_counters.role_load,
            action_hint_counts=advisor_counters.action_hints.counts,
            active_phase=(
                advisor_phase_override if advisor_phase_override is not None else state.active_phase
            ),
        ).to_dict(lang="en")

    growbox: ExportGrowbox = {
        "entry_id": entry.entry_id,
        "name": growbox_name,
        "genetics_type": cast(
            ExportGeneticsType, str(entry.data.get(CONF_GENETICS_TYPE, "photoperiod"))
        ),
        "active_phase": state.active_phase.value,
        "operating_mode": state.operating_mode.value,
        "archived_runs_count": len(archived_runs),
    }
    payload: ExportPayload = {
        "$schema": export_schema_url(EXPORT_SCHEMA_VERSION),
        "schema_version": EXPORT_SCHEMA_VERSION,
        "exported_at": now.isoformat(),
        "growbox": growbox,
        "run_selection": selection,
        "statistics_available": statistics_available,
        "statistics_source": STATISTICS_SOURCE_RECORDER_LTS,
        "statistics_resolution": resolution,
        "runs": selected_runs,
    }
    if statistics_warning is not None:
        payload["statistics_warning"] = statistics_warning
    if advisor_dict is not None:
        # Standardize export reports on English for portable, deterministic output.
        payload["setup_advisor"] = advisor_dict
    return payload
