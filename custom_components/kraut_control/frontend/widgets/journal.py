"""Grow-journal, photo-timeline, and run-history widget payload builder."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Final

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ...const import (
    API_EXPORT_ZIP_BASE_URL,
    API_SNAPSHOTS_BASE_URL,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_TENT_CAMERA,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_NAME,
    JOURNAL_CATEGORIES,
    SNAPSHOTS_SUBDIR_NAME,
)
from ...engine import GrowthPhase, evaluate_photoperiod_window
from ...i18n import normalize_language, t_or, t_section
from ...models import KrautControlConfigEntry
from ...store import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunSnapshotRecord,
    StoredGrowboxState,
    compute_yield_grams_per_kwh,
)
from ...telemetry import safe_float
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_payload,
    _resolve_entry_for_widget,
)

ACTIVE_RUN_SELECTOR: Final = "current"
_FLOWER_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER}
)

_JOURNAL_CATEGORY_ICONS: Final[dict[str, str]] = {
    "note": "mdi:note-text-outline",
    "watering_feeding": "mdi:watering-can-outline",
    "training": "mdi:content-cut",
    "defoliation": "mdi:leaf-off",
    "transplant": "mdi:pot-outline",
    "ipm": "mdi:shield-bug-outline",
    "milestone": "mdi:flag-variant-outline",
}


def _snapshot_api_url(entry_id: str, rel_path: str | None) -> str | None:
    if not rel_path or not rel_path.strip():
        return None
    cleaned = rel_path.strip().lstrip("/")
    return f"{API_SNAPSHOTS_BASE_URL}/{entry_id}/{cleaned}"


def _serialize_snapshot_item(
    entry_id: str,
    rec: RunSnapshotRecord,
    *,
    lang: str,
) -> dict[str, Any]:
    return {
        "captured_at": rec.captured_at.isoformat(),
        "file_path": rec.file_path,
        "image_url": _snapshot_api_url(entry_id, rec.file_path),
        "run_day": rec.run_day,
        "phase": rec.phase,
        "phase_label": t_or(lang, f"phases.{rec.phase}", rec.phase),
        "phase_day": rec.phase_day,
        "slot_key": rec.slot_key,
        "canopy_temp_c": rec.canopy_temp_c,
        "canopy_rh_pct": rec.canopy_rh_pct,
        "leaf_vpd_kpa": rec.leaf_vpd_kpa,
    }


def _timeline_sort_key(item: dict[str, Any]) -> float:
    raw_ts = item.get("timestamp_utc")
    if isinstance(raw_ts, str) and raw_ts:
        parsed = dt_util.parse_datetime(raw_ts)
        if parsed is not None:
            return parsed.timestamp()
    return 0.0


def _serialize_timeline_items(
    *,
    entry_id: str,
    phases: list[PhaseRecord] | tuple[PhaseRecord, ...],
    journal: list[RunJournalEntry] | tuple[RunJournalEntry, ...],
    snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...],
    lang: str,
    labels: dict[str, str],
) -> list[dict[str, Any]]:
    """Merge phase milestones, journal notes, and standalone snapshots chronologically."""
    items: list[dict[str, Any]] = []
    linked_snapshot_paths = {j.snapshot_path for j in journal if j.snapshot_path}

    for idx, ph in enumerate(phases):
        items.append(
            {
                "id": f"phase-{idx}-{int(ph.started_at.timestamp())}",
                "kind": "phase",
                "timestamp_utc": ph.started_at.isoformat(),
                "phase": ph.phase,
                "phase_label": t_or(lang, f"phases.{ph.phase}", ph.phase),
                "duration_days": ph.duration_days,
                "ended_at": ph.ended_at.isoformat() if ph.ended_at is not None else None,
                "custom_recipe_name": ph.custom_recipe_name,
            }
        )

    for j_entry in journal:
        items.append(
            {
                "id": f"journal-{j_entry.entry_id}",
                "entry_id": j_entry.entry_id,
                "kind": "journal",
                "timestamp_utc": j_entry.timestamp_utc.isoformat(),
                "run_day": j_entry.run_day,
                "phase": j_entry.phase,
                "phase_label": t_or(lang, f"phases.{j_entry.phase}", j_entry.phase),
                "phase_day": j_entry.phase_day,
                "category": j_entry.category,
                "category_label": labels.get(f"cat_{j_entry.category}", j_entry.category),
                "category_icon": _JOURNAL_CATEGORY_ICONS.get(
                    j_entry.category, "mdi:note-text-outline"
                ),
                "text": j_entry.text,
                "canopy_temp_c": j_entry.canopy_temp_c,
                "canopy_rh_pct": j_entry.canopy_rh_pct,
                "leaf_vpd_kpa": j_entry.leaf_vpd_kpa,
                "snapshot_path": j_entry.snapshot_path,
                "image_url": _snapshot_api_url(entry_id, j_entry.snapshot_path),
            }
        )

    for idx, snap in enumerate(snapshots):
        # Omit snapshots already embedded in a journal card to avoid timeline duplicates.
        if snap.file_path in linked_snapshot_paths:
            continue
        items.append(
            {
                "id": f"snap-{idx}-{int(snap.captured_at.timestamp())}",
                "kind": "snapshot",
                "timestamp_utc": snap.captured_at.isoformat(),
                "run_day": snap.run_day,
                "phase": snap.phase,
                "phase_label": t_or(lang, f"phases.{snap.phase}", snap.phase),
                "phase_day": snap.phase_day,
                "slot_key": snap.slot_key,
                "canopy_temp_c": snap.canopy_temp_c,
                "canopy_rh_pct": snap.canopy_rh_pct,
                "leaf_vpd_kpa": snap.leaf_vpd_kpa,
                "file_path": snap.file_path,
                "image_url": _snapshot_api_url(entry_id, snap.file_path),
            }
        )

    items.sort(key=_timeline_sort_key, reverse=True)
    return items


def resolve_active_timelapse_rel_path(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> str | None:
    """Return the relative export path of the active run's ``timelapse.gif``, if resolved."""
    # Kept separate from build_journal_response so async WS handlers can stat off-loop.
    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return None
    gb_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    gb_slug = slugify(gb_name) or "growbox"
    cur_run_slug = slugify(entry.runtime_data.coordinator.stored_state.current_run_id) or "run"
    return f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{cur_run_slug}/timelapse.gif"


def _build_active_run_summary(
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    *,
    now_utc: datetime,
    gb_slug: str,
    currency: str,
    resolved_lang: str,
    active_timelapse_exists: bool,
) -> dict[str, Any]:
    counters = state.counters
    active_total_days = (
        max(1, int((now_utc - counters.run_started_at).total_seconds() // 86400) + 1)
        if counters.run_started_at is not None
        else 1
    )
    active_flower_days = 0
    if state.active_phase in _FLOWER_PHASES:
        anchor = state.flower_started_at or counters.phase_started_at
        if anchor is not None:
            active_flower_days = max(1, int((now_utc - anchor).total_seconds() // 86400) + 1)
    total_active_flower_days = max(0, state.completed_flower_days) + active_flower_days
    price = max(
        0.0,
        safe_float(
            entry.options.get(CONF_ELECTRICITY_PRICE_PER_KWH),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
    )
    active_kwh = round(counters.energy_kwh_current_run, 2)
    cur_run_slug = slugify(state.current_run_id) or "run"
    cur_tl_rel = f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{cur_run_slug}/timelapse.gif"
    cur_has_tl = bool(active_timelapse_exists)
    cur_meta = state.current_run_metadata

    return {
        "run_id": state.current_run_id,
        "selector": ACTIVE_RUN_SELECTOR,
        "run_number": max(1, state.run_counter),
        "run_name": state.current_run_name or cur_meta.run_name,
        "status": "active",
        "active_phase": state.active_phase.value,
        "active_phase_label": t_or(
            resolved_lang, f"phases.{state.active_phase.value}", state.active_phase.value
        ),
        "genetics_type": str(
            cur_meta.genetics_type or entry.data.get(CONF_GENETICS_TYPE, "photoperiod")
        ),
        "cultivar": cur_meta.cultivar,
        "breeder": cur_meta.breeder,
        "plant_count": cur_meta.plant_count,
        "substrate_note": cur_meta.substrate_note,
        "dry_yield_grams": cur_meta.dry_yield_grams,
        "yield_grams_per_kwh": compute_yield_grams_per_kwh(
            cur_meta.dry_yield_grams, counters.energy_kwh_current_run
        ),
        "started_at": (
            counters.run_started_at.isoformat() if counters.run_started_at is not None else None
        ),
        "finished_at": None,
        "total_days": active_total_days,
        "flower_days": total_active_flower_days,
        "total_energy_kwh": active_kwh,
        "estimated_cost": round(active_kwh * price, 2),
        "currency": currency,
        "average_stability_score": (
            round(counters.run_stability_sum_hours / counters.run_stability_hours, 1)
            if counters.run_stability_hours > 0.0
            else round(counters.stability_score_ema, 1)
        ),
        "journal_count": len(state.current_run_journal),
        "snapshot_count": len(state.current_run_snapshots),
        "has_timelapse": cur_has_tl,
        "timelapse_url": _snapshot_api_url(entry.entry_id, cur_tl_rel) if cur_has_tl else None,
        "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/{state.current_run_id}",
        "notes": None,
    }


def _build_archived_run_summary(
    entry_id: str,
    run: LastRunSummary,
    *,
    default_currency: str,
) -> dict[str, Any]:
    tl_rel = run.timelapse_path
    has_tl = bool(tl_rel)
    return {
        "run_id": run.run_id,
        "selector": run.run_id,
        "run_number": run.run_number,
        "run_name": run.run_name,
        "status": "completed",
        "active_phase": None,
        "active_phase_label": None,
        "genetics_type": run.genetics_type,
        "cultivar": run.cultivar,
        "breeder": run.breeder,
        "plant_count": run.plant_count,
        "substrate_note": run.substrate_note,
        "dry_yield_grams": run.dry_yield_grams,
        "yield_grams_per_kwh": run.yield_grams_per_kwh,
        "started_at": run.started_at.isoformat() if run.started_at is not None else None,
        "finished_at": run.finished_at.isoformat(),
        "total_days": run.total_days,
        "flower_days": run.flower_days,
        "drying_days": run.drying_days,
        "total_energy_kwh": round(run.total_energy_kwh, 2),
        "estimated_cost": run.estimated_cost,
        "currency": run.currency or default_currency,
        "average_stability_score": run.average_stability_score,
        "journal_count": len(run.journal),
        "snapshot_count": len(run.snapshots),
        "has_timelapse": has_tl,
        "timelapse_url": _snapshot_api_url(entry_id, tl_rel) if has_tl else None,
        "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry_id}/{run.run_id}",
        "notes": run.notes,
    }


def build_journal_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    run_id: str | None = None,
    active_timelapse_exists: bool = False,
) -> dict[str, Any]:
    """Build grow-journal, photo-timeline, and run-history payload for ``kraut_control/journal``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    card_labels: dict[str, str] = t_section(resolved_lang, "journal_card")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return _not_found_payload(
            resolved_lang=resolved_lang,
            growbox=growbox,
            dash_labels=dash_labels,
            widget_labels=card_labels,
            extra={"runs": [], "timeline": [], "snapshots": []},
        )

    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    gb_name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    gb_slug = slugify(gb_name) or "growbox"
    currency = str(getattr(hass.config, "currency", None) or "EUR")

    active_summary = _build_active_run_summary(
        entry,
        state,
        now_utc=now_utc,
        gb_slug=gb_slug,
        currency=currency,
        resolved_lang=resolved_lang,
        active_timelapse_exists=active_timelapse_exists,
    )

    archived_list: list[LastRunSummary] = list(state.run_history)
    # Legacy fallback for persisted states created before multi-run run_history existed.
    if not archived_list and state.last_run_summary is not None:
        archived_list = [state.last_run_summary]

    archived_summaries: list[dict[str, Any]] = []
    archived_by_id: dict[str, LastRunSummary] = {}
    for run in reversed(archived_list):
        archived_by_id[run.run_id.lower()] = run
        archived_summaries.append(
            _build_archived_run_summary(entry.entry_id, run, default_currency=currency)
        )

    runs = [active_summary, *archived_summaries]

    requested_id = run_id.strip().lower() if isinstance(run_id, str) and run_id.strip() else None
    # During Drying/Curing the active run shares its run_id with the archived cultivation run,
    # so the active run is addressed by the unambiguous "current" token; plain IDs keep meaning
    # the archive for backward compatibility.
    if (
        requested_id is not None
        and requested_id != ACTIVE_RUN_SELECTOR
        and (requested_id in archived_by_id)
    ):
        chosen_archived = archived_by_id[requested_id]
        selected_summary = next(
            item for item in archived_summaries if item["run_id"].lower() == requested_id
        )
        selected_phases: list[PhaseRecord] | tuple[PhaseRecord, ...] = chosen_archived.phase_history
        selected_journal: list[RunJournalEntry] | tuple[RunJournalEntry, ...] = (
            chosen_archived.journal
        )
        selected_snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...] = (
            chosen_archived.snapshots
        )
    else:
        selected_summary = active_summary
        selected_phases = state.current_run_phase_history
        # Synthesize an initial milestone for runs predating phase_history tracking.
        if not selected_phases and state.counters.phase_started_at is not None:
            selected_phases = [
                PhaseRecord(
                    phase=state.active_phase.value,
                    started_at=state.counters.phase_started_at,
                )
            ]
        selected_journal = state.current_run_journal
        selected_snapshots = state.current_run_snapshots

    raw_cam = entry.options.get(CONF_TENT_CAMERA)
    has_camera = isinstance(raw_cam, str) and bool(raw_cam.strip())
    targets = coord.effective_targets()
    cfg = coord.controller_config()
    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        local_dt=local_dt,
    )

    categories = [
        {
            "id": cat,
            "label": card_labels.get(f"cat_{cat}", cat),
            "icon": _JOURNAL_CATEGORY_ICONS.get(cat, "mdi:note-text-outline"),
        }
        for cat in JOURNAL_CATEGORIES
    ]

    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": gb_name,
        "language": resolved_lang,
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "phase_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
        ),
        "has_camera": has_camera,
        "is_lights_on": photo_win.is_lights_on,
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "can_capture_snapshot_now": has_camera and coord.camera_capture_block_key() is None,
        "has_latest_snapshot": bool(state.current_run_snapshots),
        "runs": runs,
        "selected_run": selected_summary,
        "export_zip_url": selected_summary["export_zip_url"],
        "export_zip_all_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/all",
        "phases": [
            {
                "phase": ph.phase,
                "phase_label": t_or(resolved_lang, f"phases.{ph.phase}", ph.phase),
                "started_at": ph.started_at.isoformat(),
                "ended_at": ph.ended_at.isoformat() if ph.ended_at is not None else None,
                "duration_days": ph.duration_days,
                "custom_recipe_name": ph.custom_recipe_name,
            }
            for ph in selected_phases
        ],
        "snapshots": [
            _serialize_snapshot_item(entry.entry_id, snap, lang=resolved_lang)
            for snap in selected_snapshots
        ],
        "timeline": _serialize_timeline_items(
            entry_id=entry.entry_id,
            phases=selected_phases,
            journal=selected_journal,
            snapshots=selected_snapshots,
            lang=resolved_lang,
            labels=card_labels,
        ),
        "categories": categories,
        "labels": card_labels,
    }
