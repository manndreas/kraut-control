"""Unified grow-journal, photo-gallery, and run-history widget payload builder."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from functools import lru_cache
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...cameras import (
    ConfiguredCamera,
    camera_display_label,
    resolve_configured_cameras,
)
from ...const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_GENETICS_TYPE,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    JOURNAL_PRESET_TAGS,
    JOURNAL_TAG_AI_CHECK,
    JOURNAL_TAG_DEFOLIATION,
    JOURNAL_TAG_IPM,
    JOURNAL_TAG_MILESTONE,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    JOURNAL_TAG_TRAINING,
    JOURNAL_TAG_TRANSPLANT,
    JOURNAL_TAG_TRICHOME_CHECK,
    JOURNAL_TAG_WATERING_FEEDING,
)
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name, friendly_entity_name
from ...models import KrautControlConfigEntry
from ...persistence import (
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    StoredGrowboxState,
    compute_yield_grams_per_kwh,
)
from ...runs.journal import journal_entry_to_dict
from ...runs.metrics import compute_run_summary_view, resolve_run_display_name
from ...runs.repository import ACTIVE_RUN_SELECTOR, runs_of
from ...runs.snapshots import (
    ProjectedRunMedia,
    filter_timelapse_media,
    group_media_by_camera,
    timelapse_rel_path_for_run,
    unique_run_media,
)
from ..const import API_EXPORT_ZIP_BASE_URL, API_SNAPSHOTS_BASE_URL
from ..schemas import (
    JournalCameraMeta,
    JournalMediaItem,
    JournalPayload,
    JournalPhaseSegment,
    JournalRunSummary,
    JournalSnapshotItem,
    JournalTagMeta,
    JournalTimelineItem,
)
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)

_JOURNAL_TAG_ICONS: Final[dict[str, str]] = {
    JOURNAL_TAG_NOTE: "mdi:note-text-outline",
    JOURNAL_TAG_WATERING_FEEDING: "mdi:watering-can-outline",
    JOURNAL_TAG_TRAINING: "mdi:content-cut",
    JOURNAL_TAG_DEFOLIATION: "mdi:leaf-off",
    JOURNAL_TAG_TRANSPLANT: "mdi:pot-outline",
    JOURNAL_TAG_IPM: "mdi:shield-bug-outline",
    JOURNAL_TAG_MILESTONE: "mdi:flag-variant-outline",
    JOURNAL_TAG_TRICHOME_CHECK: "mdi:magnify",
    JOURNAL_TAG_AI_CHECK: "mdi:creation",
    JOURNAL_TAG_SNAPSHOT: "mdi:camera-outline",
    JOURNAL_TAG_PHASE_CHANGE: "mdi:sprout-outline",
}


def _snapshot_api_url(entry_id: str, rel_path: str | None) -> str | None:
    if not rel_path or not rel_path.strip():
        return None
    cleaned = rel_path.strip().lstrip("/")
    return f"{API_SNAPSHOTS_BASE_URL}/{entry_id}/{cleaned}"


def _serialize_snapshot_item(
    entry_id: str,
    rec: ProjectedRunMedia,
    *,
    lang: str,
) -> JournalSnapshotItem:
    return {
        "entry_id": rec.entry_id,
        "captured_at": rec.captured_at.isoformat(),
        "file_path": rec.file_path,
        "image_url": _snapshot_api_url(entry_id, rec.file_path),
        "source": "upload" if rec.source == "upload" else "camera",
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
        "note": rec.text or None,
        "tags": list(rec.tags),
        "starred": rec.starred,
        "exclude_from_timelapse": rec.exclude_from_timelapse,
    }


def _resolve_primary_tag_and_icon(entry: RunJournalEntry) -> tuple[str, str]:
    for tag in entry.tags:
        if tag in _JOURNAL_TAG_ICONS:
            return tag, _JOURNAL_TAG_ICONS[tag]
    if entry.media:
        return "", "mdi:camera-outline"
    return "", "mdi:note-text-outline"


def _serialize_timeline_items(
    *,
    entry_id: str,
    journal: Sequence[RunJournalEntry],
    lang: str,
    labels: Mapping[str, str],
) -> list[JournalTimelineItem]:
    """Serialize unified grow-journal entries newest-first."""
    items: list[JournalTimelineItem] = []

    ordered_journal = sorted(
        journal,
        key=lambda item: (item.timestamp_utc, item.entry_id),
        reverse=True,
    )
    for j_entry in ordered_journal:
        j_dict = journal_entry_to_dict(j_entry)
        primary_tag, primary_icon = _resolve_primary_tag_and_icon(j_entry)
        tag_labels = [labels.get(f"cat_{tag}", tag) for tag in j_entry.tags]
        media_items: list[JournalMediaItem] = [
            {
                "file_path": m.file_path,
                "image_url": _snapshot_api_url(entry_id, m.file_path),
                "captured_at": m.captured_at.isoformat(),
                "source": m.source,
                "camera_id": m.camera_id,
                "camera_label": m.camera_label,
                "slot_key": m.slot_key,
                "exclude_from_timelapse": m.exclude_from_timelapse,
            }
            for m in j_entry.media
        ]
        timeline_entry: JournalTimelineItem = {
            "id": j_entry.entry_id,
            "entry_id": j_entry.entry_id,
            "timestamp_utc": j_dict["timestamp_utc"],
            "run_day": j_dict["run_day"],
            "phase": j_dict["phase"],
            "phase_label": t_or(lang, f"phases.{j_entry.phase}", j_entry.phase),
            "phase_day": j_dict["phase_day"],
            "tags": list(j_entry.tags),
            "tag_labels": tag_labels,
            "primary_tag": primary_tag,
            "primary_icon": primary_icon,
            "text": j_dict["text"],
            "starred": j_entry.starred,
            "media": media_items,
            "canopy_temp_c": j_dict["canopy_temp_c"],
            "canopy_rh_pct": j_dict["canopy_rh_pct"],
            "leaf_vpd_kpa": j_dict["leaf_vpd_kpa"],
        }
        if "body" in j_dict and j_dict["body"] is not None:
            timeline_entry["body"] = j_dict["body"]
        if "ai_metadata" in j_dict and j_dict["ai_metadata"] is not None:
            timeline_entry["ai_metadata"] = j_dict["ai_metadata"]
        if "trichome_reading" in j_dict and j_dict["trichome_reading"] is not None:
            timeline_entry["trichome_reading"] = j_dict["trichome_reading"]
        items.append(timeline_entry)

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
    for bucket in group_media_by_camera(
        state.current_run_journal, configured_cameras=configured_cams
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


def _primary_archived_timelapse(
    run: LastRunSummary,
    *,
    primary_camera_id: str | None = None,
) -> str | None:
    tl_map = dict(run.timelapse_paths)
    if primary_camera_id is not None and primary_camera_id in tl_map:
        return tl_map[primary_camera_id]
    if "primary" in tl_map:
        return tl_map["primary"]
    return next((p for p in tl_map.values() if p.endswith("/timelapse.gif")), None)


def _primary_timelapse_eligible_count(
    journal: Sequence[RunJournalEntry],
    *,
    configured_cameras: tuple[ConfiguredCamera, ...],
    precomputed_media: Sequence[ProjectedRunMedia] | None = None,
) -> int:
    """Count non-excluded camera media frames in the primary timelapse bucket."""
    for bucket in group_media_by_camera(
        journal,
        configured_cameras=configured_cameras,
        precomputed_media=precomputed_media,
    ):
        if bucket.is_primary:
            return len(filter_timelapse_media(bucket.media))
    return 0


@lru_cache(maxsize=128)
def _archived_run_media_counts(
    run: LastRunSummary,
    configured_cameras: tuple[ConfiguredCamera, ...],
) -> tuple[int, int]:
    """Cache ``(snapshot_count, primary_eligible_timelapse_count)`` for frozen archived runs."""
    media = unique_run_media(run.journal)
    eligible = _primary_timelapse_eligible_count(
        run.journal,
        configured_cameras=configured_cameras,
        precomputed_media=media,
    )
    return len(media), eligible


def _build_active_run_summary(
    entry: KrautControlConfigEntry,
    state: StoredGrowboxState,
    *,
    now_utc: datetime,
    gb_name: str,
    currency: str,
    resolved_lang: str,
    existing_active_tl_paths: set[str],
    timelapse_enabled: bool,
    configured_cameras: tuple[ConfiguredCamera, ...] = (),
    current_media: Sequence[ProjectedRunMedia] | None = None,
) -> JournalRunSummary:
    counters = state.counters
    view = compute_run_summary_view(
        now=now_utc,
        counters=counters,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
    )
    active_kwh = round(view.energy_kwh, 2)
    cur_tl_rel = timelapse_rel_path_for_run(gb_name, state.current_run_id)
    cur_has_tl = cur_tl_rel in existing_active_tl_paths
    resolved_media = (
        current_media if current_media is not None else unique_run_media(state.current_run_journal)
    )
    snap_count = len(resolved_media)
    eligible_tl_count = _primary_timelapse_eligible_count(
        state.current_run_journal,
        configured_cameras=configured_cameras,
        precomputed_media=resolved_media,
    )
    cur_meta = state.current_run_metadata
    raw_run_name = cur_meta.run_name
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
        "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/{ACTIVE_RUN_SELECTOR}",
        "notes": None,
    }


def _build_archived_run_summary(
    entry_id: str,
    run: LastRunSummary,
    *,
    gb_name: str,
    default_currency: str,
    resolved_lang: str,
    timelapse_enabled: bool,
    primary_camera_id: str | None = None,
    configured_cameras: tuple[ConfiguredCamera, ...] = (),
) -> JournalRunSummary:
    tl_rel = _primary_archived_timelapse(run, primary_camera_id=primary_camera_id)
    has_tl = bool(tl_rel)
    default_tl_rel = tl_rel or timelapse_rel_path_for_run(gb_name, run.run_id)
    snap_count, eligible_tl_count = _archived_run_media_counts(run, configured_cameras)
    meta = run.metadata
    display_name = resolve_run_display_name(
        run_name=meta.run_name,
        cultivar=meta.cultivar,
        started_at=run.started_at,
        run_number=run.run_number,
        run_id=run.run_id,
        lang=resolved_lang,
    )
    return {
        "run_id": run.run_id,
        "selector": run.run_id,
        "run_name": meta.run_name,
        "display_name": display_name,
        "status": "completed",
        "active_phase": None,
        "active_phase_label": None,
        "genetics_type": meta.genetics_type,
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": meta.dry_yield_grams,
        "yield_grams_per_kwh": run.yield_grams_per_kwh,
        "expected_harvest_day": meta.expected_harvest_day,
        "harvest_slot_preference": (
            "end_of_dark_period"
            if meta.harvest_slot_preference == "end_of_dark_period"
            else "any_time"
        ),
        "started_at": run.started_at.isoformat() if run.started_at is not None else None,
        "finished_at": run.finished_at.isoformat(),
        "total_days": run.total_days,
        "flower_days": run.flower_days,
        "total_energy_kwh": round(run.total_energy_kwh, 2),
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
    selected_journal: Sequence[RunJournalEntry],
    configured_cameras: tuple[ConfiguredCamera, ...],
    timelapse_enabled: bool,
    existing_active_tl_paths: set[str],
    precomputed_media: Sequence[ProjectedRunMedia] | None = None,
) -> list[JournalCameraMeta]:
    """Build ordered camera metadata with per-camera snapshot counts and timelapse URLs."""
    configured_by_id = {cam.entity_id: cam for cam in configured_cameras}
    archived_tl_map = (
        dict(selected_archived.timelapse_paths) if selected_archived is not None else {}
    )
    buckets = group_media_by_camera(
        selected_journal,
        configured_cameras=configured_cameras,
        precomputed_media=precomputed_media,
    )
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
        eligible = filter_timelapse_media(bucket.media)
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
            persisted = archived_tl_map.get(bucket.camera_id)
            if persisted is None and bucket.is_primary and selected_archived is not None:
                persisted = _primary_archived_timelapse(
                    selected_archived,
                    primary_camera_id=bucket.camera_id,
                )
            has_tl = bool(persisted)
            tl_rel = persisted
        cameras_meta.append(
            {
                "entity_id": bucket.camera_id,
                "label": label,
                "slug": bucket.slug,
                "is_primary": bucket.is_primary,
                "snapshot_count": len(bucket.media),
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
    active_timelapse_rel_paths: set[str] | None = None,
) -> JournalPayload:
    """Build unified grow-journal, photo-gallery, and run-history payload for ``kraut_control/journal``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels = t_section(resolved_lang, "dashboard")
    card_labels = t_section(resolved_lang, "backend_widgets.journal")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "runs": [],
            "timeline": [],
            "snapshots": [],
        }

    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    gb_name = entry_display_name(entry)
    currency = str(getattr(hass.config, "currency", None) or "EUR")

    timelapse_enabled = bool(
        entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
    )
    existing_active_tls: set[str] = set(active_timelapse_rel_paths or ())
    configured_cameras = resolve_configured_cameras(entry.options)
    primary_camera_id = configured_cameras[0].entity_id if configured_cameras else None

    current_media = unique_run_media(state.current_run_journal)

    active_summary = _build_active_run_summary(
        entry,
        state,
        now_utc=now_utc,
        gb_name=gb_name,
        currency=currency,
        resolved_lang=resolved_lang,
        existing_active_tl_paths=existing_active_tls,
        timelapse_enabled=timelapse_enabled,
        configured_cameras=configured_cameras,
        current_media=current_media,
    )

    repo = runs_of(state)
    archived_list: list[LastRunSummary] = repo.archived

    archived_summaries: list[JournalRunSummary] = [
        _build_archived_run_summary(
            entry.entry_id,
            run,
            gb_name=gb_name,
            default_currency=currency,
            resolved_lang=resolved_lang,
            timelapse_enabled=timelapse_enabled,
            primary_camera_id=primary_camera_id,
            configured_cameras=configured_cameras,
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
        selected_phases: Sequence[PhaseRecord] = chosen_archived.phase_history
        selected_journal: Sequence[RunJournalEntry] = chosen_archived.journal
    else:
        selected_summary = active_summary
        selected_phases = state.current_run_phase_history
        selected_journal = state.current_run_journal

    selected_media = (
        current_media if selected_archived is None else unique_run_media(selected_journal)
    )
    has_camera = bool(configured_cameras)
    cameras_meta = _build_camera_meta_list(
        hass,
        entry_id=entry.entry_id,
        gb_name=gb_name,
        selected_run_id=selected_summary["run_id"],
        selected_is_active=selected_archived is None,
        selected_archived=selected_archived,
        selected_journal=selected_journal,
        configured_cameras=configured_cameras,
        timelapse_enabled=timelapse_enabled,
        existing_active_tl_paths=existing_active_tls,
        precomputed_media=selected_media,
    )
    targets = coord.build_effective_targets()

    preset_tags: list[JournalTagMeta] = [
        {
            "id": tag,
            "label": card_labels.get(f"cat_{tag}", tag),
            "icon": _JOURNAL_TAG_ICONS.get(tag, "mdi:tag-outline"),
        }
        for tag in JOURNAL_PRESET_TAGS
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
        "is_lights_on": coord.is_currently_lights_on(),
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "can_capture_snapshot_now": has_camera and coord.camera_capture_block_key() is None,
        "has_latest_snapshot": bool(current_media),
        "timelapse_enabled": timelapse_enabled,
        "runs": runs,
        "selected_run": selected_summary,
        "export_zip_all_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/all",
        "phases": phases_payload,
        "snapshots": [
            _serialize_snapshot_item(entry.entry_id, rec, lang=resolved_lang)
            for rec in selected_media
        ],
        "timeline": _serialize_timeline_items(
            entry_id=entry.entry_id,
            journal=selected_journal,
            lang=resolved_lang,
            labels=card_labels,
        ),
        "preset_tags": preset_tags,
    }
