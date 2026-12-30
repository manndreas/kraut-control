"""Run selection, serialization, timelapse attachment, and export payload orchestration."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from datetime import UTC, datetime
from typing import Final, Literal, cast

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...advisors.setup import evaluate_setup_advisor
from ...cameras import ConfiguredCamera, resolve_configured_cameras
from ...coercion import (
    clamp_finite_float,
    days_since,
    ensure_utc,
    is_finite_number,
    is_strict_int,
    iso_to_dt,
    opt_float,
    opt_str,
    strict_finite_float,
)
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
from ...engine.models import (
    GeneticsType,
    GrowthPhase,
    PersistentCounters,
    RunType,
    normalize_run_type,
)
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry
from ...persistence import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    compute_yield_grams_per_kwh,
    sum_journal_cuttings,
)
from ...persistence.codec.primitives import (
    finite_optional_round,
    optional_harvest_day,
    optional_positive_float,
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
from ..repository import (
    ACTIVE_RUN_SELECTOR,
    merged_active_run_journal,
    normalize_run_selector,
    runs_of,
)
from ..snapshots import (
    ProjectedRunMedia,
    TimelapseInput,
    async_ensure_run_timelapse,
    async_generate_run_timelapses_by_camera,
    group_snapshot_frames_by_camera,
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

__all__ = [
    "EXPORT_SCHEMA_VERSION",
    "RUN_SELECTION_ALL",
    "RUN_SELECTION_CURRENT",
    "RUN_SELECTION_LATEST",
    "async_attach_export_timelapses",
    "async_build_growbox_export",
]

EXPORT_SCHEMA_VERSION: Final[Literal[1]] = 1
RUN_SELECTION_LATEST: Final = "latest"
RUN_SELECTION_CURRENT: Final = ACTIVE_RUN_SELECTOR
RUN_SELECTION_ALL: Final = "all"

_UTC_MIN: Final[datetime] = datetime.min.replace(tzinfo=UTC)


def _safe_ensure_utc(value: datetime) -> datetime | None:
    """Normalize ``value`` to UTC, returning ``None`` when conversion overflows bounds."""
    try:
        return ensure_utc(value)
    except OverflowError, ValueError:
        return None


def _safe_iso_to_dt(value: object) -> datetime | None:
    """Parse an ISO-8601 string to UTC, returning ``None`` on invalid or overflowing values."""
    try:
        return iso_to_dt(value)
    except OverflowError, ValueError:
        return None


def _dt_to_utc_iso(value: datetime | None) -> str | None:
    """Serialize an optional ``datetime`` as a UTC ISO-8601 string, or ``None`` on overflow."""
    if value is None:
        return None
    normalized = _safe_ensure_utc(value)
    return normalized.isoformat() if normalized is not None else None


def _optional_non_negative_round(value: object, decimals: int) -> float | None:
    """Round non-negative finite numeric ``value`` (rejecting bools) and normalize ``-0.0``."""
    num = strict_finite_float(value)
    if num is None or num < 0.0:
        return None
    return round(num, decimals) + 0.0


def _sanitize_electricity_price(raw: object) -> float:
    """Return a non-negative finite electricity tariff, or the default tariff."""
    parsed = opt_float(raw)
    if parsed is None or parsed < 0.0:
        return DEFAULT_ELECTRICITY_PRICE_PER_KWH
    return parsed + 0.0


def _compute_estimated_cost(energy_kwh: float, price_per_kwh: float) -> float | None:
    """Return rounded electricity cost, or ``None`` on invalid inputs or float overflow."""
    if (
        not is_finite_number(energy_kwh)
        or not is_finite_number(price_per_kwh)
        or energy_kwh < 0.0
        or price_per_kwh < 0.0
    ):
        return None
    product = float(energy_kwh) * float(price_per_kwh)
    if not math.isfinite(product):
        return None
    return round(product, 2) + 0.0


def _parse_optional_genetics_type(raw: object) -> ExportGeneticsType | None:
    """Validate an optional genetics type against ``GeneticsType``, returning ``None`` if invalid."""
    if isinstance(raw, GeneticsType):
        return raw.value
    cleaned = opt_str(raw)
    if cleaned is None:
        return None
    try:
        return GeneticsType(cleaned.lower()).value
    except ValueError:
        return None


def _resolve_entry_genetics_type(entry: KrautControlConfigEntry) -> ExportGeneticsType:
    """Resolve the growbox's validated genetics type, defaulting to photoperiod."""
    return (
        _parse_optional_genetics_type(entry.data.get(CONF_GENETICS_TYPE))
        or GeneticsType.PHOTOPERIOD.value
    )


def _resolve_statistics_resolution(raw: object) -> ExportStatisticsResolution:
    """Normalize statistics resolution to ``"hour"`` or ``"day"``."""
    if isinstance(raw, str) and raw.strip().lower() == STATISTICS_RESOLUTION_HOUR:
        return STATISTICS_RESOLUTION_HOUR
    return STATISTICS_RESOLUTION_DAY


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
        cur_key = normalize_run_selector(state.current_run_id)
        archived_dicts = [
            _archived_run_to_dict(
                run,
                currency=currency,
                include_journal_and_media=include_journal_and_media,
            )
            for run in archived_runs
        ]
        matching_idx = next(
            (
                idx
                for idx in range(len(archived_dicts) - 1, -1, -1)
                if normalize_run_selector(archived_dicts[idx].get("run_id")) == cur_key
            ),
            None,
        )
        if matching_idx is not None:
            if include_journal_and_media:
                _merge_post_harvest_export_media(archived_dicts[matching_idx], build_current_run())
            return archived_dicts
        return [*archived_dicts, build_current_run()]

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


def _extract_run_snapshots(run_dict: ExportRun) -> list[Mapping[str, object]]:
    raw_snaps = run_dict.get("snapshots")
    if not isinstance(raw_snaps, Sequence) or isinstance(raw_snaps, (str, bytes)):
        return []
    return [snap for snap in raw_snaps if isinstance(snap, Mapping)]


async def _async_ensure_run_timelapses_fresh(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_id: str,
    camera_groups: Sequence[tuple[str | None, bool, Sequence[TimelapseInput]]],
) -> tuple[dict[str, str], bool]:
    tl_map: dict[str, str] = {}
    rebuilt_any = False
    for cam_id, is_primary, rel_paths in camera_groups:
        if len(rel_paths) < 2:
            continue
        out_rel = timelapse_rel_path_for_run(
            growbox_name,
            run_id,
            camera_id=cam_id,
            is_primary=is_primary,
        )
        tl_rel, rebuilt = await async_ensure_run_timelapse(
            hass,
            growbox_name=growbox_name,
            run_id=run_id,
            snapshot_rel_paths=rel_paths,
            output_rel_path=out_rel,
        )
        if tl_rel is not None:
            tl_map[cam_id or "primary"] = tl_rel
        rebuilt_any = rebuilt_any or rebuilt
    return tl_map, rebuilt_any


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
        snaps = _extract_run_snapshots(run_dict)
        run_id_str = opt_str(run_dict.get("run_id")) or "run"
        groups = group_snapshot_frames_by_camera(snaps, configured_cameras=configured_cameras)
        if ensure_fresh:
            tl_map, rebuilt = await _async_ensure_run_timelapses_fresh(
                hass,
                growbox_name=growbox_name,
                run_id=run_id_str,
                camera_groups=groups,
            )
            rebuilt_any = rebuilt_any or rebuilt
            if tl_map:
                run_dict["timelapse_paths"] = tl_map
            else:
                run_dict.pop("timelapse_paths", None)
        elif any(len(paths) >= 2 for _, _, paths in groups):
            raw_existing = run_dict.get("timelapse_paths")
            existing_map = raw_existing if isinstance(raw_existing, Mapping) else None
            tl_map = await async_generate_run_timelapses_by_camera(
                hass,
                growbox_name=growbox_name,
                run_id=run_id_str,
                camera_groups=groups,
                existing_map=existing_map,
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
        seen_paths = {
            fp for snap in existing_snaps if (fp := opt_str(snap.get("file_path"))) is not None
        }
        for snap in extra_snaps:
            fp = opt_str(snap.get("file_path"))
            if fp is not None and fp not in seen_paths:
                seen_paths.add(fp)
                existing_snaps.append(snap)
        existing_snaps.sort(
            key=lambda item: (
                _safe_iso_to_dt(item.get("captured_at")) or _UTC_MIN,
                opt_str(item.get("file_path")) or "",
            )
        )
        archived_dict["snapshots"] = existing_snaps

    extra_journal = current_run_dict.get("journal") or []
    if extra_journal:
        existing_journal = list(archived_dict.get("journal") or ())
        seen_ids = {
            eid for item in existing_journal if (eid := opt_str(item.get("entry_id"))) is not None
        }
        for item in extra_journal:
            eid = opt_str(item.get("entry_id"))
            if eid is None or eid not in seen_ids:
                if eid is not None:
                    seen_ids.add(eid)
                existing_journal.append(item)
        existing_journal.sort(
            key=lambda item: (
                _safe_iso_to_dt(item.get("timestamp_utc")) or _UTC_MIN,
                opt_str(item.get("entry_id")) or "",
            )
        )
        archived_dict["journal"] = existing_journal
        merged_cuttings = sum(
            cnt
            for item in existing_journal
            if is_strict_int(cnt := item.get("cuttings_count")) and cnt > 0
        )
        if merged_cuttings > 0:
            archived_dict["total_cuttings_taken"] = merged_cuttings


def _phase_record_to_export_dict(
    rec: PhaseRecord,
    *,
    now: datetime,
    active_phase_energy_kwh: float | None = None,
) -> ExportPhase:
    # Export schema requires duration_days >= 1; recompute from timestamps on missing/zero values.
    duration = (
        rec.duration_days
        if is_strict_int(rec.duration_days) and rec.duration_days >= 1
        else days_since(rec.started_at, rec.ended_at or now)
    )
    if rec.energy_kwh is not None:
        energy = _optional_non_negative_round(rec.energy_kwh, 4)
    elif rec.ended_at is None:
        candidate = _optional_non_negative_round(active_phase_energy_kwh, 4)
        energy = candidate if candidate is not None and candidate > 0.0 else None
    else:
        energy = None

    payload: ExportPhase = {
        "phase": cast(ExportGrowthPhase, rec.phase),
        "started_at": ensure_utc(rec.started_at).isoformat(),
        "ended_at": ensure_utc(rec.ended_at).isoformat() if rec.ended_at is not None else None,
        "duration_days": duration,
        "custom_recipe_name": rec.custom_recipe_name,
    }
    if energy is not None:
        payload["energy_kwh"] = energy
    return payload


def _projected_media_to_export_snapshot(rec: ProjectedRunMedia) -> ExportSnapshot:
    return {
        "captured_at": ensure_utc(rec.captured_at).isoformat(),
        "file_path": rec.file_path,
        "run_day": max(1, rec.run_day) if is_strict_int(rec.run_day) else 1,
        "phase": cast(ExportGrowthPhase, rec.phase),
        "phase_day": max(1, rec.phase_day) if is_strict_int(rec.phase_day) else 1,
        "slot_key": rec.slot_key,
        "canopy_temp_c": finite_optional_round(rec.canopy_temp_c, 2),
        "canopy_rh_pct": finite_optional_round(rec.canopy_rh_pct, 1),
        "leaf_vpd_kpa": finite_optional_round(rec.leaf_vpd_kpa, 2),
        "camera_id": rec.camera_id,
        "camera_label": rec.camera_label,
        "source": "upload" if rec.source == "upload" else "camera",
        "note": opt_str(rec.text),
        "starred": bool(rec.starred),
        "exclude_from_timelapse": bool(rec.exclude_from_timelapse),
    }


def _build_export_run_dict(
    *,
    run_id: str,
    run_number: int,
    meta: RunMetadata,
    status: Literal["active", "completed"],
    genetics_type: ExportGeneticsType | None,
    started_at: datetime | None,
    finished_at: datetime | None,
    total_days: int,
    flower_days: int,
    total_energy_kwh: float,
    electricity_price_per_kwh: float | None,
    estimated_cost: float | None,
    currency: str | None,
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
    clean_run_number = max(1, run_number) if is_strict_int(run_number) else 1
    clean_run_id = opt_str(run_id) or f"run-{clean_run_number:03d}"
    clean_energy_kwh = round(clamp_finite_float(total_energy_kwh, minimum=0.0), 4) + 0.0
    clean_dry_yield = optional_positive_float(meta.dry_yield_grams)
    clean_plant_count = (
        meta.plant_count if is_strict_int(meta.plant_count) and meta.plant_count >= 1 else None
    )
    clean_stability = (
        round(min(100.0, max(0.0, float(average_stability_score))), 2) + 0.0
        if is_finite_number(average_stability_score)
        else None
    )
    started_at_iso = _dt_to_utc_iso(started_at)

    out: ExportRun = {
        "run_id": clean_run_id,
        "run_number": clean_run_number,
        "run_name": meta.run_name,
        "display_name": resolve_run_display_name(
            run_name=meta.run_name,
            cultivar=meta.cultivar,
            started_at=started_at_iso,
            run_number=clean_run_number,
            run_id=clean_run_id,
            lang="en",
        ),
        "status": status,
        "genetics_type": genetics_type,
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "plant_count": clean_plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": clean_dry_yield,
        "yield_grams_per_kwh": compute_yield_grams_per_kwh(clean_dry_yield, clean_energy_kwh),
        "started_at": started_at_iso,
        "finished_at": _dt_to_utc_iso(finished_at),
        "total_days": max(0, total_days) if is_strict_int(total_days) else 0,
        "flower_days": max(0, flower_days) if is_strict_int(flower_days) else 0,
        "drying_days": max(0, drying_days) if is_strict_int(drying_days) else None,
        "drying_energy_kwh": _optional_non_negative_round(drying_energy_kwh, 4),
        "drying_finished_at": _dt_to_utc_iso(drying_finished_at),
        "total_energy_kwh": clean_energy_kwh,
        "electricity_price_per_kwh": _optional_non_negative_round(electricity_price_per_kwh, 4),
        "estimated_cost": _optional_non_negative_round(estimated_cost, 2),
        "currency": opt_str(currency),
        "average_stability_score": clean_stability,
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
    if normalize_run_type(meta.run_type) is RunType.MOTHER:
        out["run_type"] = "mother"
    if (mother_entry_id := opt_str(meta.source_mother_entry_id)) is not None:
        out["source_mother_entry_id"] = mother_entry_id
    if (mother_run_id := opt_str(meta.source_mother_run_id)) is not None:
        out["source_mother_run_id"] = mother_run_id
    if (mother_label := opt_str(meta.source_mother_label)) is not None:
        out["source_mother_label"] = mother_label
    if include_journal_and_media and (total_cuttings := sum_journal_cuttings(journal)) > 0:
        out["total_cuttings_taken"] = total_cuttings
    clean_timelapses = {
        cam_clean: path_clean
        for cam_id, rel_path in timelapse_paths
        if (cam_clean := opt_str(cam_id)) is not None
        and (path_clean := opt_str(rel_path)) is not None
    }
    if clean_timelapses:
        out["timelapse_paths"] = clean_timelapses
    clean_role_energy = {
        role_clean: rounded
        for role, kwh in role_energy_kwh
        if (role_clean := opt_str(role)) is not None
        and (rounded := _optional_non_negative_round(kwh, 4)) is not None
        and rounded > 0.0
    }
    if clean_role_energy:
        out["role_energy_kwh"] = clean_role_energy
    if (harvest_day := optional_harvest_day(meta.expected_harvest_day)) is not None:
        out["expected_harvest_day"] = harvest_day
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
        genetics_type=_parse_optional_genetics_type(meta.genetics_type),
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
        currency=opt_str(run.currency) or opt_str(currency),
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
    clean_price = _sanitize_electricity_price(price_per_kwh)
    phases = state.current_run_phase_history
    if (
        not phases
        and counters.phase_started_at is not None
        and (phase_start_utc := _safe_ensure_utc(counters.phase_started_at)) is not None
    ):
        phases = [PhaseRecord(phase=state.active_phase.value, started_at=phase_start_utc)]
    meta = state.current_run_metadata
    genetics_type = _parse_optional_genetics_type(
        meta.genetics_type
    ) or _resolve_entry_genetics_type(entry)
    return _build_export_run_dict(
        run_id=state.current_run_id,
        run_number=max(1, state.run_counter),
        meta=meta,
        status="active",
        active_phase=state.active_phase.value,
        genetics_type=genetics_type,
        started_at=counters.run_started_at,
        finished_at=None,
        total_days=view.total_days,
        flower_days=view.flower_days,
        total_energy_kwh=kwh,
        electricity_price_per_kwh=clean_price,
        estimated_cost=_compute_estimated_cost(kwh, clean_price),
        currency=currency,
        average_stability_score=view.average_stability_score,
        phase_history=[
            _phase_record_to_export_dict(
                rec, now=now, active_phase_energy_kwh=counters.energy.phase_energy_kwh
            )
            for rec in phases
        ],
        journal=merged_active_run_journal(state),
        role_energy_kwh=counters.energy.role_energy_kwh,
        include_journal_and_media=include_journal_and_media,
    )


def _resolve_run_stats_window(
    run_dict: ExportRun,
    *,
    now: datetime,
) -> tuple[datetime, datetime] | None:
    start_dt = _safe_iso_to_dt(run_dict.get("started_at"))
    if start_dt is None:
        return None
    finished_dt = _safe_iso_to_dt(run_dict.get("finished_at"))
    drying_finished_dt = _safe_iso_to_dt(run_dict.get("drying_finished_at"))
    if finished_dt is not None and drying_finished_dt is not None:
        end_dt = max(finished_dt, drying_finished_dt)
    else:
        end_dt = drying_finished_dt or finished_dt or now
    if end_dt <= start_dt:
        return None
    return start_dt, end_dt


async def _async_populate_run_statistics(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    selected_runs: Sequence[ExportRun],
    *,
    include_statistics: bool,
    resolution: ExportStatisticsResolution,
    now: datetime,
) -> tuple[bool, str | None]:
    """Query Recorder LTS for ``selected_runs`` and return ``(available, warning)``."""
    if not include_statistics:
        return False, None

    metric_entities = _discover_metric_entities(hass, entry)
    if not metric_entities:
        return False, build_statistics_warning(
            include_statistics=True,
            metric_entities=metric_entities,
            recorder_queried=False,
            recorder_ok=False,
            statistics_available=False,
            observed_keys=frozenset(),
            coverage_samples=(),
            resolution=resolution,
        )

    lights_on_time = resolve_entry_lights_on_time(entry)
    local_tz = dt_util.get_default_time_zone()
    statistics_available = False
    recorder_queried = False
    recorder_ok = False
    observed_keys: set[str] = set()
    coverage_samples: list[float] = []

    for run_dict in selected_runs:
        window = _resolve_run_stats_window(run_dict, now=now)
        if window is None:
            continue
        start_dt, end_dt = window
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
            for metric in stats.values():
                if (cov := strict_finite_float(metric.get("coverage_pct"))) is not None:
                    coverage_samples.append(cov)

    warning = build_statistics_warning(
        include_statistics=True,
        metric_entities=metric_entities,
        recorder_queried=recorder_queried,
        recorder_ok=recorder_ok,
        statistics_available=statistics_available,
        observed_keys=observed_keys,
        coverage_samples=coverage_samples,
        resolution=resolution,
    )
    return statistics_available, warning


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
    now = (
        (_safe_ensure_utc(now_utc) or dt_util.utcnow()) if now_utc is not None else dt_util.utcnow()
    )
    growbox_name = entry_display_name(entry)
    resolution = _resolve_statistics_resolution(statistics_resolution)
    price = _sanitize_electricity_price(
        entry.options.get(
            CONF_ELECTRICITY_PRICE_PER_KWH,
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        )
    )
    currency = hass.config.currency

    archived_runs = runs_of(state).archived
    selection = normalize_run_selector(run_selection) or RUN_SELECTION_LATEST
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

    statistics_available, statistics_warning = await _async_populate_run_statistics(
        hass,
        entry,
        selected_runs,
        include_statistics=include_statistics,
        resolution=resolution,
        now=now,
    )

    # Explicit include_timelapse=False skips disk work without stripping persisted archived paths
    # (used by auto-export and ZIP downloads before their own semaphore-guarded refresh).
    if include_timelapse is not False:
        timelapse_enabled = (
            True
            if include_timelapse is True
            else bool(entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF))
        )
        await async_attach_export_timelapses(
            hass,
            growbox_name=growbox_name,
            selected_runs=selected_runs,
            configured_cameras=(
                resolve_configured_cameras(entry.options) if timelapse_enabled else ()
            ),
            timelapse_enabled=timelapse_enabled,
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
        "genetics_type": _resolve_entry_genetics_type(entry),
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
