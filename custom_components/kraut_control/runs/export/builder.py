"""Run selection, serialization, timelapse attachment, and export payload orchestration."""

from __future__ import annotations

import logging
import math
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any, Final, Literal, cast

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...advisors.setup import evaluate_setup_advisor
from ...cameras import ConfiguredCamera, resolve_configured_cameras
from ...coercion import days_since, safe_float
from ...const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
    STATISTICS_SOURCE_RECORDER_LTS,
    export_schema_url,
)
from ...engine.models import GrowthPhase, PersistentCounters
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry
from ...persistence import (
    LastRunSummary,
    PhaseRecord,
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
    async_generate_run_timelapse,
    timelapse_rel_path_for_run,
    unique_run_media,
)
from .statistics import (
    _async_query_period_statistics,
    _discover_metric_entities,
    build_run_phase_windows,
    build_statistics_warning,
    parse_iso,
    resolve_entry_lights_on_time,
)

_LOGGER = logging.getLogger(__name__)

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
    current_run_dict: ExportRun,
    currency: str,
) -> list[ExportRun]:
    if selection == RUN_SELECTION_CURRENT:
        return [current_run_dict]
    if selection == RUN_SELECTION_LATEST:
        if archived_runs:
            return [_archived_run_to_dict(archived_runs[-1], currency=currency)]
        return [current_run_dict]
    if selection == RUN_SELECTION_ALL:
        # Post-harvest, current_run_id may already be archived; merge media instead of duping.
        cur_id_lower = state.current_run_id.lower()
        archived_dicts = [_archived_run_to_dict(run, currency=currency) for run in archived_runs]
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
        return [current_run_dict]
    return [_archived_run_to_dict(resolved.archived, currency=currency)]


def _group_export_snapshot_paths_by_camera(
    snaps: Sequence[Mapping[str, Any]],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> list[tuple[str | None, bool, list[str]]]:
    """Group non-excluded exported snapshot paths per camera (primary camera first)."""
    primary_id = configured_cameras[0].entity_id if configured_cameras else None
    ordered_buckets: dict[str | None, list[str]] = {}
    for cam in configured_cameras:
        ordered_buckets[cam.entity_id] = []
    for snap in snaps:
        if snap.get("exclude_from_timelapse"):
            continue
        raw_source = snap.get("source")
        if raw_source is not None and raw_source != "camera":
            continue
        fp = snap.get("file_path")
        if not isinstance(fp, str) or not fp:
            continue
        raw_cam = snap.get("camera_id")
        cam_key = raw_cam if isinstance(raw_cam, str) and raw_cam else primary_id
        ordered_buckets.setdefault(cam_key, []).append(fp)

    groups: list[tuple[str | None, bool, list[str]]] = []
    seen_primary = False
    for cam in configured_cameras:
        paths = ordered_buckets.pop(cam.entity_id, [])
        if paths:
            groups.append((cam.entity_id, cam.is_primary, paths))
        if cam.is_primary:
            seen_primary = True
    for cam_key, paths in ordered_buckets.items():
        if not paths:
            continue
        is_primary = not seen_primary
        seen_primary = True
        groups.append((cam_key, is_primary, paths))
    return groups


async def _async_attach_export_timelapses(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    selected_runs: list[ExportRun],
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> None:
    for run_dict in selected_runs:
        snaps = run_dict.get("snapshots") or []
        if len(snaps) < 2:
            continue
        run_id_str = str(run_dict.get("run_id") or "run")
        groups = _group_export_snapshot_paths_by_camera(
            snaps, configured_cameras=configured_cameras
        )
        tl_map: dict[str, str] = dict(run_dict.get("timelapse_paths") or {})
        for cam_id, is_primary, rel_paths in groups:
            if len(rel_paths) < 2:
                continue
            out_rel = timelapse_rel_path_for_run(
                growbox_name,
                run_id_str,
                camera_id=cam_id,
                is_primary=is_primary,
            )
            try:
                timelapse_rel = await async_generate_run_timelapse(
                    hass,
                    growbox_name=growbox_name,
                    run_id=run_id_str,
                    snapshot_rel_paths=rel_paths,
                    output_rel_path=out_rel,
                )
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Timelapse GIF generation failed for %s: %s", run_id_str, err)
                timelapse_rel = None
            if timelapse_rel is not None:
                tl_map[cam_id or "primary"] = timelapse_rel
        if tl_map:
            run_dict["timelapse_paths"] = tl_map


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


def _archived_runs_for_state(state: StoredGrowboxState) -> list[LastRunSummary]:
    return runs_of(state).archived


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


def _archived_run_to_dict(run: LastRunSummary, *, currency: str) -> ExportRun:
    meta = run.metadata
    out: ExportRun = {
        "run_id": run.run_id,
        "run_number": run.run_number,
        "run_name": meta.run_name,
        "display_name": resolve_run_display_name(
            run_name=meta.run_name,
            cultivar=meta.cultivar,
            started_at=run.started_at,
            run_number=run.run_number,
            run_id=run.run_id,
            lang="en",
        ),
        "status": "completed",
        "genetics_type": (
            cast(ExportGeneticsType, meta.genetics_type) if meta.genetics_type is not None else None
        ),
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": meta.dry_yield_grams,
        "yield_grams_per_kwh": run.yield_grams_per_kwh,
        "started_at": run.started_at.isoformat() if run.started_at is not None else None,
        "finished_at": run.finished_at.isoformat(),
        "total_days": run.total_days,
        "flower_days": run.flower_days,
        "drying_days": run.drying_days,
        "drying_energy_kwh": run.drying_energy_kwh,
        "drying_finished_at": (
            run.drying_finished_at.isoformat() if run.drying_finished_at is not None else None
        ),
        "total_energy_kwh": round(run.total_energy_kwh, 4),
        "electricity_price_per_kwh": run.electricity_price_per_kwh,
        "estimated_cost": run.estimated_cost,
        "currency": run.currency or currency,
        "average_stability_score": run.average_stability_score,
        "phase_history": [
            _phase_record_to_export_dict(rec, now=run.finished_at) for rec in run.phase_history
        ],
        "snapshots": [
            _projected_media_to_export_snapshot(rec) for rec in unique_run_media(run.journal)
        ],
        "journal": [journal_entry_to_dict(item) for item in run.journal],
        "notes": run.notes,
        "export_path": run.export_path,
        "statistics": {},
    }
    if run.timelapse_paths:
        out["timelapse_paths"] = {
            cam_id: rel_path for cam_id, rel_path in run.timelapse_paths if cam_id and rel_path
        }
    if run.role_energy_kwh:
        out["role_energy_kwh"] = {
            role: round(kwh, 4) for role, kwh in run.role_energy_kwh if role and kwh > 0.0
        }
    if meta.expected_harvest_day is not None:
        out["expected_harvest_day"] = meta.expected_harvest_day
    return out


def _build_current_run_dict(
    *,
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    now: datetime,
    price_per_kwh: float,
    currency: str,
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
    cost = round(kwh * max(0.0, price_per_kwh), 2)
    phases = state.current_run_phase_history
    if not phases and counters.phase_started_at is not None:
        phases = [PhaseRecord(phase=state.active_phase.value, started_at=counters.phase_started_at)]
    meta = state.current_run_metadata
    raw_run_name = meta.run_name
    run_number = max(1, state.run_counter)
    out: ExportRun = {
        "run_id": state.current_run_id,
        "run_number": run_number,
        "run_name": raw_run_name,
        "display_name": resolve_run_display_name(
            run_name=raw_run_name,
            cultivar=meta.cultivar,
            started_at=counters.run_started_at,
            run_number=run_number,
            run_id=state.current_run_id,
            lang="en",
        ),
        "status": "active",
        "active_phase": state.active_phase.value,
        "genetics_type": cast(
            ExportGeneticsType,
            str(meta.genetics_type or entry.data.get(CONF_GENETICS_TYPE, "photoperiod")),
        ),
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": meta.dry_yield_grams,
        "yield_grams_per_kwh": compute_yield_grams_per_kwh(meta.dry_yield_grams, kwh),
        "started_at": (
            counters.run_started_at.isoformat() if counters.run_started_at is not None else None
        ),
        "finished_at": None,
        "total_days": view.total_days,
        "flower_days": view.flower_days,
        "drying_days": None,
        "drying_energy_kwh": None,
        "drying_finished_at": None,
        "total_energy_kwh": kwh,
        "electricity_price_per_kwh": round(max(0.0, price_per_kwh), 4),
        "estimated_cost": cost,
        "currency": currency,
        "average_stability_score": view.average_stability_score,
        "phase_history": [
            _phase_record_to_export_dict(
                rec, now=now, active_phase_energy_kwh=counters.energy.phase_energy_kwh
            )
            for rec in phases
        ],
        "snapshots": [
            _projected_media_to_export_snapshot(rec)
            for rec in unique_run_media(state.current_run_journal)
        ],
        "journal": [journal_entry_to_dict(item) for item in state.current_run_journal],
        "notes": None,
        "export_path": None,
        "statistics": {},
    }
    if counters.energy.role_energy_kwh:
        out["role_energy_kwh"] = {
            role: round(val, 4)
            for role, val in counters.energy.role_energy_kwh
            if role and val > 0.0
        }
    if meta.expected_harvest_day is not None:
        out["expected_harvest_day"] = meta.expected_harvest_day
    return out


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

    archived_runs = _archived_runs_for_state(state)
    current_run_dict = _build_current_run_dict(
        entry=entry,
        state=state,
        now=now,
        price_per_kwh=price,
        currency=currency,
    )

    selection = run_selection.strip().lower() if run_selection else RUN_SELECTION_LATEST
    selected_runs = _select_runs_for_export(
        selection=selection,
        raw_selection=run_selection,
        growbox_name=growbox_name,
        state=state,
        archived_runs=archived_runs,
        current_run_dict=current_run_dict,
        currency=currency,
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
            start_dt = parse_iso(run_dict.get("started_at"))
            end_dt = (
                parse_iso(run_dict.get("drying_finished_at"))
                or parse_iso(run_dict.get("finished_at"))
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
        await _async_attach_export_timelapses(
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
