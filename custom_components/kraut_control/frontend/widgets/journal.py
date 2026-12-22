"""Grow-journal, photo-timeline, and run-history widget payload builder."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ...cameras import (
    ConfiguredCamera,
    camera_display_label,
    resolve_configured_cameras,
)
from ...const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    JOURNAL_CATEGORIES,
    SNAPSHOTS_SUBDIR_NAME,
)
from ...engine import evaluate_photoperiod_window
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name, friendly_entity_name
from ...models import KrautControlConfigEntry
from ...persistence import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunSnapshotRecord,
    StoredGrowboxState,
    compute_yield_grams_per_kwh,
)
from ...runs.journal import journal_entry_to_dict
from ...runs.metrics import compute_run_summary_view, resolve_run_display_name
from ...runs.repository import ACTIVE_RUN_SELECTOR, runs_of
from ...runs.snapshots import (
    filter_timelapse_snapshots,
    group_snapshots_by_camera,
    timelapse_rel_path_for_run,
)
from ...telemetry import safe_float
from ..const import API_EXPORT_ZIP_BASE_URL, API_SNAPSHOTS_BASE_URL
from ..schemas import (
    JournalCameraMeta,
    JournalCategoryMeta,
    JournalPayload,
    JournalPhaseSegment,
    JournalRunSummary,
    JournalSnapshotItem,
    JournalTimelineItem,
)
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)

_JOURNAL_CATEGORY_ICONS: Final[dict[str, str]] = {
    "note": "mdi:note-text-outline",
    "watering_feeding": "mdi:watering-can-outline",
    "training": "mdi:content-cut",
    "defoliation": "mdi:leaf-off",
    "transplant": "mdi:pot-outline",
    "ipm": "mdi:shield-bug-outline",
    "milestone": "mdi:flag-variant-outline",
    "trichome_check": "mdi:magnify",
    "ai_check": "mdi:creation",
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
) -> JournalSnapshotItem:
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
        "camera_id": rec.camera_id,
        "camera_label": rec.camera_label,
        "note": rec.note,
        "starred": rec.starred,
        "exclude_from_timelapse": rec.exclude_from_timelapse,
    }


def _timeline_sort_key(item: Mapping[str, Any]) -> float:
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
) -> list[JournalTimelineItem]:
    """Merge phase milestones, journal notes, and standalone snapshots chronologically."""
    items: list[JournalTimelineItem] = []
    linked_snapshot_paths = {p for j in journal for p in j.snapshot_paths}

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
        j_dict = journal_entry_to_dict(j_entry)
        j_paths = list(j_entry.snapshot_paths)
        j_urls = [url for p in j_paths if (url := _snapshot_api_url(entry_id, p)) is not None]
        timeline_entry: JournalTimelineItem = {
            "id": f"journal-{j_entry.entry_id}",
            "kind": "journal",
            "entry_id": j_dict["entry_id"],
            "timestamp_utc": j_dict["timestamp_utc"],
            "run_day": j_dict["run_day"],
            "phase": j_dict["phase"],
            "phase_label": t_or(lang, f"phases.{j_entry.phase}", j_entry.phase),
            "phase_day": j_dict["phase_day"],
            "category": j_dict["category"],
            "category_label": labels.get(f"cat_{j_entry.category}", j_entry.category),
            "category_icon": _JOURNAL_CATEGORY_ICONS.get(j_entry.category, "mdi:note-text-outline"),
            "text": j_dict["text"],
            "canopy_temp_c": j_dict["canopy_temp_c"],
            "canopy_rh_pct": j_dict["canopy_rh_pct"],
            "leaf_vpd_kpa": j_dict["leaf_vpd_kpa"],
            "snapshot_path": j_dict["snapshot_path"],
            "snapshot_paths": j_paths,
            "image_url": _snapshot_api_url(entry_id, j_entry.snapshot_path),
            "image_urls": j_urls,
        }
        if "body" in j_dict and j_dict["body"] is not None:
            timeline_entry["body"] = j_dict["body"]
        if "ai_metadata" in j_dict and j_dict["ai_metadata"] is not None:
            timeline_entry["ai_metadata"] = j_dict["ai_metadata"]
        if "trichome_reading" in j_dict and j_dict["trichome_reading"] is not None:
            timeline_entry["trichome_reading"] = j_dict["trichome_reading"]
        items.append(timeline_entry)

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
                "camera_id": snap.camera_id,
                "camera_label": snap.camera_label,
                "note": snap.note,
                "starred": snap.starred,
                "exclude_from_timelapse": snap.exclude_from_timelapse,
            }
        )

    items.sort(key=_timeline_sort_key, reverse=True)
    return items


def resolve_active_timelapse_rel_paths(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> tuple[str, ...]:
    """Return relative export paths for all active-run per-camera timelapse GIFs."""
    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return ()
    gb_name = entry_display_name(entry)
    state = entry.runtime_data.coordinator.stored_state
    configured_cams = resolve_configured_cameras(entry.options)
    paths: list[str] = [timelapse_rel_path_for_run(gb_name, state.current_run_id)]
    for bucket in group_snapshots_by_camera(
        state.current_run_snapshots, configured_cameras=configured_cams
    ):
        rel = timelapse_rel_path_for_run(
            gb_name,
            state.current_run_id,
            camera_id=bucket.camera_id,
            is_primary=bucket.is_primary,
        )
        if rel not in paths:
            paths.append(rel)
    return tuple(paths)


def resolve_active_timelapse_rel_path(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> str | None:
    """Return the relative export path of the active run's primary ``timelapse.gif``, if resolved."""
    # Kept separate from build_journal_response so async WS handlers can stat off-loop.
    paths = resolve_active_timelapse_rel_paths(hass, growbox=growbox, entity_id=entity_id)
    return paths[0] if paths else None


def _build_active_run_summary(
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    *,
    now_utc: datetime,
    gb_slug: str,
    currency: str,
    resolved_lang: str,
    active_timelapse_exists: bool,
    timelapse_enabled: bool,
) -> JournalRunSummary:
    counters = state.counters
    view = compute_run_summary_view(
        now=now_utc,
        counters=counters,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
    )
    price = max(
        0.0,
        safe_float(
            entry.options.get(CONF_ELECTRICITY_PRICE_PER_KWH),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        ),
    )
    active_kwh = round(view.energy_kwh, 2)
    cur_run_slug = slugify(state.current_run_id) or "run"
    cur_tl_rel = f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{cur_run_slug}/timelapse.gif"
    cur_has_tl = bool(active_timelapse_exists)
    snap_count = len(state.current_run_snapshots)
    eligible_tl_count = len(filter_timelapse_snapshots(state.current_run_snapshots))
    cur_meta = state.current_run_metadata
    raw_run_name = state.current_run_name or cur_meta.run_name
    run_number = max(1, state.run_counter)
    display_name = resolve_run_display_name(
        run_name=raw_run_name,
        cultivar=cur_meta.cultivar,
        started_at=counters.run_started_at,
        run_number=run_number,
        run_id=state.current_run_id,
        lang=resolved_lang,
    )

    return {
        "run_id": state.current_run_id,
        "selector": ACTIVE_RUN_SELECTOR,
        "run_number": run_number,
        "run_name": raw_run_name,
        "display_name": display_name,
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
            cur_meta.dry_yield_grams, view.energy_kwh
        ),
        "expected_harvest_day": cur_meta.expected_harvest_day,
        "harvest_slot_preference": (
            "end_of_dark_period"
            if cur_meta.harvest_slot_preference == "end_of_dark_period"
            else "any_time"
        ),
        "started_at": (
            counters.run_started_at.isoformat() if counters.run_started_at is not None else None
        ),
        "finished_at": None,
        "total_days": view.total_days,
        "flower_days": view.flower_days,
        "total_energy_kwh": active_kwh,
        "estimated_cost": round(view.energy_kwh * price, 2),
        "currency": currency,
        "average_stability_score": view.average_stability_score,
        "journal_count": len(state.current_run_journal),
        "snapshot_count": snap_count,
        "has_timelapse": cur_has_tl,
        "timelapse_url": _snapshot_api_url(entry.entry_id, cur_tl_rel) if cur_has_tl else None,
        "timelapse_generate_url": (
            _snapshot_api_url(entry.entry_id, cur_tl_rel)
            if timelapse_enabled and eligible_tl_count >= 2
            else None
        ),
        "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/{state.current_run_id}",
        "notes": None,
    }


def _build_archived_run_summary(
    entry_id: str,
    run: LastRunSummary,
    *,
    gb_slug: str,
    default_currency: str,
    resolved_lang: str,
    timelapse_enabled: bool,
) -> JournalRunSummary:
    tl_rel = run.timelapse_path
    has_tl = bool(tl_rel)
    run_slug = slugify(run.run_id) or "run"
    default_tl_rel = tl_rel or f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{run_slug}/timelapse.gif"
    snap_count = len(run.snapshots)
    eligible_tl_count = len(filter_timelapse_snapshots(run.snapshots))
    display_name = resolve_run_display_name(
        run_name=run.run_name,
        cultivar=run.cultivar,
        started_at=run.started_at,
        run_number=run.run_number,
        run_id=run.run_id,
        lang=resolved_lang,
    )
    return {
        "run_id": run.run_id,
        "selector": run.run_id,
        "run_number": run.run_number,
        "run_name": run.run_name,
        "display_name": display_name,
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
        "expected_harvest_day": run.expected_harvest_day,
        "harvest_slot_preference": (
            "end_of_dark_period"
            if run.harvest_slot_preference == "end_of_dark_period"
            else "any_time"
        ),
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
        "snapshot_count": snap_count,
        "has_timelapse": has_tl,
        "timelapse_url": _snapshot_api_url(entry_id, tl_rel) if has_tl else None,
        "timelapse_generate_url": (
            _snapshot_api_url(entry_id, default_tl_rel)
            if timelapse_enabled and eligible_tl_count >= 2
            else None
        ),
        "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry_id}/{run.run_id}",
        "notes": run.notes,
    }


def _build_camera_meta_list(
    hass: HomeAssistant,
    *,
    entry_id: str,
    gb_name: str,
    selected_run_id: str,
    selected_is_active: bool,
    selected_archived: LastRunSummary | None,
    selected_snapshots: list[RunSnapshotRecord] | tuple[RunSnapshotRecord, ...],
    configured_cameras: tuple[ConfiguredCamera, ...],
    timelapse_enabled: bool,
    existing_active_tl_paths: set[str],
) -> list[JournalCameraMeta]:
    """Build ordered camera metadata with per-camera snapshot counts and timelapse URLs."""
    configured_by_id = {cam.entity_id: cam for cam in configured_cameras}
    archived_tl_map = (
        dict(selected_archived.timelapse_paths) if selected_archived is not None else {}
    )
    buckets = group_snapshots_by_camera(selected_snapshots, configured_cameras=configured_cameras)
    cameras_meta: list[JournalCameraMeta] = []
    for bucket in buckets:
        if bucket.camera_id is None:
            continue
        cfg_cam = configured_by_id.get(bucket.camera_id)
        label = (
            camera_display_label(hass, cfg_cam)
            if cfg_cam is not None
            else (bucket.label or friendly_entity_name(hass, bucket.camera_id))
        )
        eligible = filter_timelapse_snapshots(bucket.snapshots)
        canonical_tl = timelapse_rel_path_for_run(
            gb_name,
            selected_run_id,
            camera_id=bucket.camera_id,
            is_primary=bucket.is_primary,
        )
        if selected_is_active:
            has_tl = canonical_tl in existing_active_tl_paths
            tl_rel: str | None = canonical_tl if has_tl else None
        else:
            persisted = (
                selected_archived.timelapse_path
                if (selected_archived is not None and bucket.is_primary)
                else archived_tl_map.get(bucket.camera_id)
            )
            has_tl = bool(persisted)
            tl_rel = persisted
        cameras_meta.append(
            {
                "entity_id": bucket.camera_id,
                "label": label,
                "slug": bucket.slug,
                "is_primary": bucket.is_primary,
                "snapshot_count": len(bucket.snapshots),
                "has_timelapse": has_tl,
                "timelapse_url": _snapshot_api_url(entry_id, tl_rel) if has_tl else None,
                "timelapse_generate_url": (
                    _snapshot_api_url(entry_id, tl_rel or canonical_tl)
                    if timelapse_enabled and len(eligible) >= 2
                    else None
                ),
            }
        )
    return cameras_meta


def build_journal_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    run_id: str | None = None,
    active_timelapse_exists: bool = False,
    active_timelapse_rel_paths: set[str] | None = None,
) -> JournalPayload:
    """Build grow-journal, photo-timeline, and run-history payload for ``kraut_control/journal``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    card_labels: dict[str, str] = t_section(resolved_lang, "journal_card")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "labels": card_labels,
            "runs": [],
            "timeline": [],
            "snapshots": [],
        }

    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    gb_name = entry_display_name(entry)
    gb_slug = slugify(gb_name) or "growbox"
    currency = str(getattr(hass.config, "currency", None) or "EUR")

    timelapse_enabled = bool(
        entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
    )
    primary_active_tl = timelapse_rel_path_for_run(gb_name, state.current_run_id)
    existing_active_tls: set[str] = set(active_timelapse_rel_paths or ())
    if active_timelapse_exists:
        existing_active_tls.add(primary_active_tl)

    active_summary = _build_active_run_summary(
        entry,
        state,
        now_utc=now_utc,
        gb_slug=gb_slug,
        currency=currency,
        resolved_lang=resolved_lang,
        active_timelapse_exists=primary_active_tl in existing_active_tls,
        timelapse_enabled=timelapse_enabled,
    )

    repo = runs_of(state)
    archived_list: list[LastRunSummary] = repo.archived

    archived_summaries: list[JournalRunSummary] = [
        _build_archived_run_summary(
            entry.entry_id,
            run,
            gb_slug=gb_slug,
            default_currency=currency,
            resolved_lang=resolved_lang,
            timelapse_enabled=timelapse_enabled,
        )
        for run in reversed(archived_list)
    ]

    runs: list[JournalRunSummary] = [active_summary, *archived_summaries]

    resolved = repo.resolve_selector(run_id, prefer_archived_on_id=True)
    selected_archived: LastRunSummary | None = None
    if resolved is not None and not resolved.is_active and resolved.archived is not None:
        chosen_archived = resolved.archived
        selected_archived = chosen_archived
        chosen_lower = chosen_archived.run_id.strip().lower()
        selected_summary = next(
            item for item in archived_summaries if item["run_id"].strip().lower() == chosen_lower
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

    configured_cameras = resolve_configured_cameras(entry.options)
    has_camera = bool(configured_cameras)
    cameras_meta = _build_camera_meta_list(
        hass,
        entry_id=entry.entry_id,
        gb_name=gb_name,
        selected_run_id=selected_summary["run_id"],
        selected_is_active=selected_archived is None,
        selected_archived=selected_archived,
        selected_snapshots=selected_snapshots,
        configured_cameras=configured_cameras,
        timelapse_enabled=timelapse_enabled,
        existing_active_tl_paths=existing_active_tls,
    )
    targets = coord.effective_targets()
    cfg = coord.controller_config()
    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        local_dt=local_dt,
    )

    categories: list[JournalCategoryMeta] = [
        {
            "id": cat,
            "label": card_labels.get(f"cat_{cat}", cat),
            "icon": _JOURNAL_CATEGORY_ICONS.get(cat, "mdi:note-text-outline"),
        }
        for cat in JOURNAL_CATEGORIES
    ]

    phases_payload: list[JournalPhaseSegment] = [
        {
            "phase": ph.phase,
            "phase_label": t_or(resolved_lang, f"phases.{ph.phase}", ph.phase),
            "started_at": ph.started_at.isoformat(),
            "ended_at": ph.ended_at.isoformat() if ph.ended_at is not None else None,
            "duration_days": ph.duration_days,
            "custom_recipe_name": ph.custom_recipe_name,
        }
        for ph in selected_phases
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
        "cameras": cameras_meta,
        "is_lights_on": photo_win.is_lights_on,
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "can_capture_snapshot_now": has_camera and coord.camera_capture_block_key() is None,
        "has_latest_snapshot": bool(state.current_run_snapshots),
        "timelapse_enabled": timelapse_enabled,
        "runs": runs,
        "selected_run": selected_summary,
        "export_zip_url": selected_summary.get("export_zip_url"),
        "export_zip_all_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/all",
        "phases": phases_payload,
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
