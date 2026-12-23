"""Run metadata, phase history, journal, snapshot, and archived run summary codec."""

from __future__ import annotations

import copy
import math
from functools import lru_cache
from typing import Any, Literal

from ...const import (
    JOURNAL_CATEGORIES,
    JOURNAL_CATEGORY_NOTE,
    MAX_CAMERA_LABEL_LENGTH,
    MAX_JOURNAL_BODY_LENGTH,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TEXT_LENGTH,
    MAX_RUN_HISTORY,
    MAX_SNAPSHOT_NOTE_LENGTH,
)
from ...engine.profiles import PLAN_PHASES
from ..store import (
    AiJournalMetadata,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    RunSnapshotRecord,
    TrichomeReading,
    bound_run_snapshots,
)
from .counters import parse_role_energy_pairs
from .primitives import (
    dt_to_iso,
    finite_optional_round,
    finite_round,
    harvest_slot_pref,
    iso_to_dt,
    non_negative_float,
    non_negative_int,
    optional_float,
    optional_harvest_day,
    optional_non_negative_float,
    optional_non_negative_int,
    optional_positive_float,
    optional_positive_int,
    optional_str,
)


def parse_phase_plan(raw: Any) -> dict[str, int]:
    """Parse a mapping of planned phase durations in days."""
    if not isinstance(raw, dict):
        return {}
    valid_keys = {phase.value for phase in PLAN_PHASES}
    plan: dict[str, int] = {}
    for key, val in raw.items():
        if (
            isinstance(key, str)
            and key in valid_keys
            and isinstance(val, (int, float))
            and not isinstance(val, bool)
            and math.isfinite(val)
        ):
            days = int(val)
            if 1 <= days <= 365:
                plan[key] = days
    return plan


def phase_record_to_dict(rec: PhaseRecord) -> dict[str, Any]:
    """Serialize a ``PhaseRecord``."""
    payload: dict[str, Any] = {
        "phase": rec.phase,
        "started_at": dt_to_iso(rec.started_at),
        "ended_at": dt_to_iso(rec.ended_at),
        "duration_days": rec.duration_days,
        "custom_recipe_name": rec.custom_recipe_name,
    }
    if rec.energy_kwh is not None and math.isfinite(rec.energy_kwh) and rec.energy_kwh >= 0.0:
        payload["energy_kwh"] = round(rec.energy_kwh, 4)
    return payload


def phase_record_from_dict(raw: Any) -> PhaseRecord | None:
    """Deserialize a ``PhaseRecord``."""
    if not isinstance(raw, dict):
        return None
    phase = optional_str(raw.get("phase"))
    started_at = iso_to_dt(raw.get("started_at"))
    if phase is None or started_at is None:
        return None
    return PhaseRecord(
        phase=phase,
        started_at=started_at,
        ended_at=iso_to_dt(raw.get("ended_at")),
        duration_days=optional_non_negative_int(raw.get("duration_days")),
        custom_recipe_name=optional_str(raw.get("custom_recipe_name")),
        energy_kwh=optional_non_negative_float(raw.get("energy_kwh")),
    )


def snapshot_record_to_dict(rec: RunSnapshotRecord) -> dict[str, Any]:
    """Serialize a ``RunSnapshotRecord``."""
    payload: dict[str, Any] = {
        "captured_at": dt_to_iso(rec.captured_at),
        "file_path": rec.file_path,
        "run_day": max(1, int(rec.run_day)),
        "phase": rec.phase,
        "phase_day": max(1, int(rec.phase_day)),
        "slot_key": rec.slot_key,
        "canopy_temp_c": finite_optional_round(rec.canopy_temp_c, 2),
        "canopy_rh_pct": finite_optional_round(rec.canopy_rh_pct, 1),
        "leaf_vpd_kpa": finite_optional_round(rec.leaf_vpd_kpa, 2),
    }
    if rec.camera_id is not None:
        payload["camera_id"] = rec.camera_id
    if rec.camera_label is not None:
        payload["camera_label"] = rec.camera_label
    if rec.note is not None:
        payload["note"] = rec.note
    if rec.starred:
        payload["starred"] = True
    if rec.exclude_from_timelapse:
        payload["exclude_from_timelapse"] = True
    if rec.source != "camera":
        payload["source"] = rec.source
    return payload


def snapshot_record_from_dict(raw: Any) -> RunSnapshotRecord | None:
    """Deserialize a ``RunSnapshotRecord``."""
    if not isinstance(raw, dict):
        return None
    captured_at = iso_to_dt(raw.get("captured_at"))
    file_path = optional_str(raw.get("file_path"))
    phase = optional_str(raw.get("phase"))
    if captured_at is None or file_path is None or phase is None:
        return None
    raw_label = optional_str(raw.get("camera_label"))
    raw_note = optional_str(raw.get("note"))
    raw_slot_key = optional_str(raw.get("slot_key"))
    raw_source = optional_str(raw.get("source"))
    source: Literal["camera", "upload"] = (
        "upload"
        if raw_source == "upload"
        or (raw_source is None and raw_slot_key in ("ai_upload", "journal_upload"))
        else "camera"
    )
    return RunSnapshotRecord(
        captured_at=captured_at,
        file_path=file_path,
        run_day=max(1, non_negative_int(raw.get("run_day"))),
        phase=phase,
        phase_day=max(1, non_negative_int(raw.get("phase_day"))),
        slot_key=raw_slot_key,
        canopy_temp_c=optional_float(raw.get("canopy_temp_c")),
        canopy_rh_pct=optional_float(raw.get("canopy_rh_pct")),
        leaf_vpd_kpa=optional_float(raw.get("leaf_vpd_kpa")),
        camera_id=optional_str(raw.get("camera_id")),
        camera_label=raw_label[:MAX_CAMERA_LABEL_LENGTH] if raw_label is not None else None,
        note=raw_note[:MAX_SNAPSHOT_NOTE_LENGTH] if raw_note is not None else None,
        starred=bool(raw.get("starred", False)),
        exclude_from_timelapse=bool(raw.get("exclude_from_timelapse", False)),
        source=source,
    )


def ai_metadata_to_dict(meta: AiJournalMetadata) -> dict[str, Any]:
    """Serialize ``AiJournalMetadata``."""
    payload: dict[str, Any] = {
        "source": "ai",
        "camera_attached": bool(meta.camera_attached),
        "user_photos_attached": max(0, int(meta.user_photos_attached)),
        "turn_count": max(1, int(meta.turn_count)),
    }
    if meta.ai_task_entity is not None:
        payload["ai_task_entity"] = meta.ai_task_entity
    if meta.language is not None:
        payload["language"] = meta.language
    if meta.focus is not None:
        payload["focus"] = meta.focus
    if meta.included_sections:
        payload["included_sections"] = list(meta.included_sections)
    return payload


def ai_metadata_from_dict(raw: Any) -> AiJournalMetadata | None:
    """Deserialize ``AiJournalMetadata``."""
    if not isinstance(raw, dict):
        return None
    raw_sections = raw.get("included_sections")
    sections: tuple[str, ...] = (
        tuple(
            dict.fromkeys(sec for item in raw_sections if (sec := optional_str(item)) is not None)
        )
        if isinstance(raw_sections, list)
        else ()
    )
    raw_focus = optional_str(raw.get("focus"))
    return AiJournalMetadata(
        source="ai",
        ai_task_entity=optional_str(raw.get("ai_task_entity")),
        language=optional_str(raw.get("language")),
        focus=raw_focus[:MAX_JOURNAL_TEXT_LENGTH] if raw_focus is not None else None,
        included_sections=sections,
        camera_attached=bool(raw.get("camera_attached", False)),
        user_photos_attached=non_negative_int(raw.get("user_photos_attached")),
        turn_count=max(1, non_negative_int(raw.get("turn_count")) or 1),
    )


def trichome_reading_to_dict(reading: TrichomeReading) -> dict[str, int]:
    """Serialize a ``TrichomeReading``."""
    return {
        "clear_pct": max(0, min(100, int(reading.clear_pct))),
        "cloudy_pct": max(0, min(100, int(reading.cloudy_pct))),
        "amber_pct": max(0, min(100, int(reading.amber_pct))),
    }


def trichome_reading_from_dict(raw: Any) -> TrichomeReading | None:
    """Deserialize a ``TrichomeReading``, requiring percentages to sum to 100."""
    if not isinstance(raw, dict):
        return None
    vals: list[int] = []
    for key in ("clear_pct", "cloudy_pct", "amber_pct"):
        v = raw.get(key)
        if not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(v):
            return None
        iv = int(round(v))
        if iv < 0 or iv > 100:
            return None
        vals.append(iv)
    if sum(vals) != 100:
        return None
    return TrichomeReading(clear_pct=vals[0], cloudy_pct=vals[1], amber_pct=vals[2])


def journal_entry_to_dict(entry: RunJournalEntry) -> dict[str, Any]:
    """Serialize a ``RunJournalEntry``."""
    payload: dict[str, Any] = {
        "entry_id": entry.entry_id,
        "timestamp_utc": dt_to_iso(entry.timestamp_utc),
        "run_day": max(1, int(entry.run_day)),
        "phase": entry.phase,
        "phase_day": max(1, int(entry.phase_day)),
        "category": entry.category,
        "text": entry.text,
        "canopy_temp_c": finite_optional_round(entry.canopy_temp_c, 2),
        "canopy_rh_pct": finite_optional_round(entry.canopy_rh_pct, 1),
        "leaf_vpd_kpa": finite_optional_round(entry.leaf_vpd_kpa, 2),
    }
    if entry.body is not None and entry.body.strip():
        payload["body"] = entry.body
    if entry.ai_metadata is not None:
        payload["ai_metadata"] = ai_metadata_to_dict(entry.ai_metadata)
    if entry.trichome_reading is not None:
        payload["trichome_reading"] = trichome_reading_to_dict(entry.trichome_reading)
    if entry.snapshot_paths:
        payload["snapshot_paths"] = list(entry.snapshot_paths)
    if entry.burped_container_ids:
        payload["burped_container_ids"] = list(entry.burped_container_ids)
    return payload


def journal_entry_from_dict(raw: Any, *, fallback_idx: int) -> RunJournalEntry | None:
    """Deserialize a ``RunJournalEntry``."""
    if not isinstance(raw, dict):
        return None
    ts = iso_to_dt(raw.get("timestamp_utc"))
    text = optional_str(raw.get("text"))
    phase = optional_str(raw.get("phase"))
    if ts is None or text is None or phase is None:
        return None
    raw_cat = optional_str(raw.get("category"))
    category = raw_cat if raw_cat in JOURNAL_CATEGORIES else JOURNAL_CATEGORY_NOTE
    entry_id = optional_str(raw.get("entry_id")) or f"j-{int(ts.timestamp())}-{fallback_idx}"
    raw_body = optional_str(raw.get("body"))
    body = raw_body[:MAX_JOURNAL_BODY_LENGTH] if raw_body is not None else None
    ai_metadata = ai_metadata_from_dict(raw.get("ai_metadata"))
    trichome_reading = trichome_reading_from_dict(raw.get("trichome_reading"))
    raw_cids = raw.get("burped_container_ids")
    burped_ids: tuple[str, ...] = (
        tuple(dict.fromkeys(cid for item in raw_cids if (cid := optional_str(item)) is not None))
        if isinstance(raw_cids, list)
        else ()
    )
    raw_snap_paths = raw.get("snapshot_paths")
    parsed_paths: list[str] = []
    if isinstance(raw_snap_paths, list):
        for item in raw_snap_paths:
            cleaned_p = optional_str(item)
            if cleaned_p is not None and cleaned_p not in parsed_paths:
                parsed_paths.append(cleaned_p)
    bounded_paths = tuple(parsed_paths[:MAX_JOURNAL_SNAPSHOT_PATHS])
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=ts,
        run_day=max(1, non_negative_int(raw.get("run_day"))),
        phase=phase,
        phase_day=max(1, non_negative_int(raw.get("phase_day"))),
        category=category,
        text=text[:MAX_JOURNAL_TEXT_LENGTH],
        body=body,
        ai_metadata=ai_metadata,
        trichome_reading=trichome_reading,
        canopy_temp_c=optional_float(raw.get("canopy_temp_c")),
        canopy_rh_pct=optional_float(raw.get("canopy_rh_pct")),
        leaf_vpd_kpa=optional_float(raw.get("leaf_vpd_kpa")),
        snapshot_paths=bounded_paths,
        burped_container_ids=burped_ids,
    )


def run_metadata_to_dict(meta: RunMetadata) -> dict[str, Any]:
    """Serialize ``RunMetadata``."""
    return {
        "run_name": meta.run_name,
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "genetics_type": meta.genetics_type,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": finite_optional_round(meta.dry_yield_grams, 2),
        "expected_harvest_day": meta.expected_harvest_day,
        "harvest_slot_preference": harvest_slot_pref(meta.harvest_slot_preference),
    }


def run_metadata_from_dict(raw: Any) -> RunMetadata:
    """Deserialize ``RunMetadata``."""
    if not isinstance(raw, dict):
        return RunMetadata()
    return RunMetadata(
        run_name=optional_str(raw.get("run_name")),
        cultivar=optional_str(raw.get("cultivar")),
        breeder=optional_str(raw.get("breeder")),
        genetics_type=optional_str(raw.get("genetics_type")),
        plant_count=optional_positive_int(raw.get("plant_count")),
        substrate_note=optional_str(raw.get("substrate_note")),
        dry_yield_grams=optional_positive_float(raw.get("dry_yield_grams")),
        expected_harvest_day=optional_harvest_day(raw.get("expected_harvest_day")),
        harvest_slot_preference=harvest_slot_pref(raw.get("harvest_slot_preference")),
    )


@lru_cache(maxsize=128)
def _build_cached_run_summary_dict(summary: LastRunSummary) -> dict[str, Any]:
    """Serialize an immutable archived run summary once for reuse across routine tick saves."""
    return {
        "run_id": summary.run_id,
        "run_number": max(1, int(summary.run_number)),
        "metadata": run_metadata_to_dict(summary.metadata),
        "started_at": dt_to_iso(summary.started_at),
        "finished_at": dt_to_iso(summary.finished_at),
        "total_days": max(0, int(summary.total_days)),
        "flower_days": max(0, int(summary.flower_days)),
        "total_energy_kwh": finite_round(summary.total_energy_kwh, 4),
        "electricity_price_per_kwh": finite_optional_round(summary.electricity_price_per_kwh, 4),
        "estimated_cost": finite_optional_round(summary.estimated_cost, 2),
        "currency": summary.currency,
        "average_stability_score": finite_optional_round(summary.average_stability_score, 2),
        "phase_history": [phase_record_to_dict(rec) for rec in summary.phase_history],
        **(
            {
                "role_energy_kwh": {
                    role: finite_round(kwh, 4)
                    for role, kwh in summary.role_energy_kwh
                    if role and kwh > 0.0
                }
            }
            if summary.role_energy_kwh
            else {}
        ),
        "drying_days": summary.drying_days,
        "drying_energy_kwh": finite_optional_round(summary.drying_energy_kwh, 4),
        "drying_finished_at": dt_to_iso(summary.drying_finished_at),
        "notes": summary.notes,
        "export_path": summary.export_path,
        "snapshots": [
            snapshot_record_to_dict(rec) for rec in bound_run_snapshots(summary.snapshots)
        ],
        **(
            {
                "timelapse_paths": {
                    cam_id: rel_path
                    for cam_id, rel_path in summary.timelapse_paths
                    if cam_id and rel_path
                }
            }
            if summary.timelapse_paths
            else {}
        ),
        "journal": [
            journal_entry_to_dict(item) for item in summary.journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]
        ],
    }


def run_summary_to_dict(summary: LastRunSummary) -> dict[str, Any]:
    """Return a deep mutable copy of the cached summary dict so callers cannot poison the cache."""
    return copy.deepcopy(_build_cached_run_summary_dict(summary))


def run_summary_from_dict(raw: Any, *, fallback_number: int) -> LastRunSummary | None:
    """Deserialize an archived ``LastRunSummary``."""
    if not isinstance(raw, dict):
        return None
    finished_at = iso_to_dt(raw.get("finished_at"))
    if finished_at is None:
        return None
    raw_num = optional_non_negative_int(raw.get("run_number"))
    run_number = max(1, raw_num) if raw_num is not None and raw_num > 0 else max(1, fallback_number)
    run_id = optional_str(raw.get("run_id")) or f"run-{run_number:03d}"
    phases: list[PhaseRecord] = []
    raw_phases = raw.get("phase_history")
    if isinstance(raw_phases, list):
        for item in raw_phases:
            rec = phase_record_from_dict(item)
            if rec is not None:
                phases.append(rec)
    snapshots: list[RunSnapshotRecord] = []
    raw_snaps = raw.get("snapshots")
    if isinstance(raw_snaps, list):
        for item in raw_snaps:
            snap = snapshot_record_from_dict(item)
            if snap is not None:
                snapshots.append(snap)
        snapshots = bound_run_snapshots(snapshots)
    raw_tl_paths = raw.get("timelapse_paths")
    tl_pairs: tuple[tuple[str, str], ...] = ()
    if isinstance(raw_tl_paths, dict):
        tl_pairs = tuple(
            (k_clean, v_clean)
            for k, v in sorted(raw_tl_paths.items())
            if (k_clean := optional_str(k)) is not None and (v_clean := optional_str(v)) is not None
        )
    journal_entries: list[RunJournalEntry] = []
    raw_journal = raw.get("journal")
    if isinstance(raw_journal, list):
        for idx, item in enumerate(raw_journal, start=1):
            j_entry = journal_entry_from_dict(item, fallback_idx=idx)
            if j_entry is not None:
                journal_entries.append(j_entry)
        if len(journal_entries) > MAX_JOURNAL_ENTRIES_PER_RUN:
            journal_entries = journal_entries[-MAX_JOURNAL_ENTRIES_PER_RUN:]
    return LastRunSummary(
        finished_at=finished_at,
        total_days=non_negative_int(raw.get("total_days")),
        flower_days=non_negative_int(raw.get("flower_days")),
        total_energy_kwh=non_negative_float(raw.get("total_energy_kwh")),
        average_stability_score=optional_float(raw.get("average_stability_score")),
        run_id=run_id,
        run_number=run_number,
        metadata=run_metadata_from_dict(raw.get("metadata")),
        started_at=iso_to_dt(raw.get("started_at")),
        electricity_price_per_kwh=optional_non_negative_float(raw.get("electricity_price_per_kwh")),
        estimated_cost=optional_non_negative_float(raw.get("estimated_cost")),
        currency=optional_str(raw.get("currency")),
        phase_history=tuple(phases),
        role_energy_kwh=parse_role_energy_pairs(raw.get("role_energy_kwh")),
        drying_days=optional_non_negative_int(raw.get("drying_days")),
        drying_energy_kwh=optional_non_negative_float(raw.get("drying_energy_kwh")),
        drying_finished_at=iso_to_dt(raw.get("drying_finished_at")),
        notes=optional_str(raw.get("notes")),
        export_path=optional_str(raw.get("export_path")),
        snapshots=tuple(snapshots),
        timelapse_paths=tl_pairs,
        journal=tuple(journal_entries),
    )


def parse_run_collections(
    raw: dict[str, Any],
) -> tuple[
    list[LastRunSummary],
    list[PhaseRecord],
    list[RunSnapshotRecord],
    list[RunJournalEntry],
]:
    """Deserialize run history, phase history, snapshots, and journal entries."""
    run_history: list[LastRunSummary] = []
    raw_history = raw.get("run_history")
    if isinstance(raw_history, list):
        for idx, item in enumerate(raw_history, start=1):
            if (parsed := run_summary_from_dict(item, fallback_number=idx)) is not None:
                run_history.append(parsed)
        if len(run_history) > MAX_RUN_HISTORY:
            run_history = run_history[-MAX_RUN_HISTORY:]

    raw_phases = raw.get("current_run_phase_history")
    phase_history = (
        [rec for item in raw_phases if (rec := phase_record_from_dict(item)) is not None]
        if isinstance(raw_phases, list)
        else []
    )

    raw_snapshots = raw.get("current_run_snapshots")
    current_snapshots = (
        [snap for item in raw_snapshots if (snap := snapshot_record_from_dict(item)) is not None]
        if isinstance(raw_snapshots, list)
        else []
    )
    current_snapshots = bound_run_snapshots(current_snapshots)

    raw_journal = raw.get("current_run_journal")
    current_journal = (
        [
            j_entry
            for idx, item in enumerate(raw_journal, start=1)
            if (j_entry := journal_entry_from_dict(item, fallback_idx=idx)) is not None
        ]
        if isinstance(raw_journal, list)
        else []
    )
    if len(current_journal) > MAX_JOURNAL_ENTRIES_PER_RUN:
        current_journal = current_journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]

    return run_history, phase_history, current_snapshots, current_journal


def parse_run_counter(raw_counter: Any, run_history: list[LastRunSummary]) -> int:
    """Deserialize the monotonic run counter, falling back above archived runs."""
    default_counter = max((r.run_number for r in run_history), default=0) + 1
    if (
        isinstance(raw_counter, (int, float))
        and not isinstance(raw_counter, bool)
        and math.isfinite(raw_counter)
    ):
        return max(1, int(raw_counter))
    return max(1, default_counter if run_history else 1)
