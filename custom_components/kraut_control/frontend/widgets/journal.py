"""Unified grow-journal, photo-gallery, and run-history widget payload builder."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from types import MappingProxyType
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...cameras import (
    ConfiguredCamera,
    camera_display_label,
    resolve_configured_cameras,
)
from ...coercion import clamp_finite_float, ensure_utc, opt_str, strict_finite_float
from ...const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_GENETICS_TYPE,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    HARVEST_SLOT_END_OF_DARK,
    JOURNAL_PRESET_TAGS,
    JOURNAL_TAG_AI_CHECK,
    JOURNAL_TAG_CUTTINGS,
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
from ...engine import RunType, normalize_run_type
from ...i18n import t_or, t_section
from ...identifiers import entry_display_name, friendly_entity_name
from ...models import KrautControlConfigEntry
from ...persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    StoredGrowboxState,
    TrichomeReading,
    compute_yield_grams_per_kwh,
    normalize_cuttings_count,
    sum_journal_cuttings,
)
from ...persistence.codec.primitives import (
    finite_optional_round,
    non_negative_int,
    optional_harvest_day,
    optional_non_negative_int,
    optional_positive_float,
    optional_positive_int,
)
from ...runs.lifecycle import POST_HARVEST_PHASES
from ...runs.metrics import compute_run_summary_view, resolve_run_display_name
from ...runs.repository import ACTIVE_RUN_SELECTOR, merged_active_run_journal, runs_of
from ...runs.snapshot_service import find_persisted_archived_timelapse
from ...runs.snapshots import (
    ProjectedRunMedia,
    filter_timelapse_media,
    group_media_by_camera,
    timelapse_rel_path_for_run,
    unique_run_media,
)
from ..const import API_EXPORT_ZIP_BASE_URL, API_SNAPSHOTS_BASE_URL
from ..schemas import (
    HarvestSlotPreference,
    JournalAiMetadata,
    JournalCameraMeta,
    JournalMediaItem,
    JournalMediaSource,
    JournalPayload,
    JournalPhaseSegment,
    JournalRunSummary,
    JournalSnapshotItem,
    JournalTagMeta,
    JournalTimelineItem,
    JournalTrichomeReading,
    RunTypeKind,
)
from .common import _resolve_entry_for_widget, collect_available_mothers, resolve_widget_context

_JOURNAL_TAG_ICONS: Final[Mapping[str, str]] = MappingProxyType(
    {
        JOURNAL_TAG_NOTE: "mdi:note-text-outline",
        JOURNAL_TAG_WATERING_FEEDING: "mdi:watering-can-outline",
        JOURNAL_TAG_TRAINING: "mdi:content-cut",
        JOURNAL_TAG_DEFOLIATION: "mdi:leaf-off",
        JOURNAL_TAG_TRANSPLANT: "mdi:pot-outline",
        JOURNAL_TAG_CUTTINGS: "mdi:sprout",
        JOURNAL_TAG_IPM: "mdi:shield-bug-outline",
        JOURNAL_TAG_MILESTONE: "mdi:flag-variant-outline",
        JOURNAL_TAG_TRICHOME_CHECK: "mdi:magnify",
        JOURNAL_TAG_AI_CHECK: "mdi:creation",
        JOURNAL_TAG_SNAPSHOT: "mdi:camera-outline",
        JOURNAL_TAG_PHASE_CHANGE: "mdi:sprout-outline",
    }
)


@dataclass(frozen=True, slots=True)
class _NormalizedCameraBucket:
    """Merged camera media bucket keyed by canonical lowercase entity ID."""

    camera_id: str | None
    label: str | None
    is_primary: bool
    media: tuple[ProjectedRunMedia, ...]


def _normalize_camera_id(raw: object) -> str | None:
    cleaned = opt_str(raw)
    return cleaned.lower() if cleaned is not None else None


def _finite_float(raw: object) -> float | None:
    value = strict_finite_float(raw)
    # Normalize -0.0 to +0.0 and drop NaN/Inf so JSON serialization stays strict.
    return None if value is None else value + 0.0


def _clamp_optional_stability(raw: object) -> float | None:
    value = strict_finite_float(raw)
    if value is None:
        return None
    return round(min(100.0, max(0.0, value)), 2) + 0.0


def _normalize_media_source(raw: object) -> JournalMediaSource:
    cleaned = opt_str(raw)
    if cleaned is not None and cleaned.lower() == "upload":
        return "upload"
    return "camera"


def _harvest_slot_preference(raw: object) -> HarvestSlotPreference:
    cleaned = opt_str(raw)
    if cleaned is not None and cleaned.lower() == HARVEST_SLOT_END_OF_DARK:
        return "end_of_dark_period"
    return "any_time"


def _normalize_timelapse_paths(raw_paths: Iterable[str] | None) -> frozenset[str]:
    if raw_paths is None:
        return frozenset()
    return frozenset(cleaned for raw in raw_paths if (cleaned := opt_str(raw)) is not None)


def _normalize_archived_timelapse_map(
    raw_paths: Sequence[tuple[str, str]],
) -> dict[str, str]:
    normalized: dict[str, str] = {}
    for raw_key, raw_path in raw_paths:
        if (key := opt_str(raw_key)) is not None and (path := opt_str(raw_path)) is not None:
            normalized[key.lower()] = path
    return normalized


def _snapshot_api_url(entry_id: str, rel_path: str | None) -> str | None:
    clean_entry_id = opt_str(entry_id)
    raw_path = opt_str(rel_path)
    if clean_entry_id is None or raw_path is None:
        return None
    cleaned = opt_str(raw_path.lstrip("/"))
    if cleaned is None:
        return None
    return f"{API_SNAPSHOTS_BASE_URL}/{clean_entry_id}/{cleaned}"


def _normalized_camera_buckets(
    journal: Sequence[RunJournalEntry],
    *,
    configured_cameras: Sequence[ConfiguredCamera],
    precomputed_media: Sequence[ProjectedRunMedia] | None = None,
) -> list[_NormalizedCameraBucket]:
    """Group camera media under normalized lowercase IDs, folding blank IDs into primary."""
    primary_id = configured_cameras[0].entity_id if configured_cameras else None
    media_by_id: dict[str | None, list[ProjectedRunMedia]] = {}
    label_by_id: dict[str | None, str | None] = {}
    primary_by_id: dict[str | None, bool] = {}

    # Merge mixed-case or whitespace-padded camera IDs into their canonical camera bucket so
    # snapshots, camera chips, and timelapse URLs stay consistent under strict equality.
    for bucket in group_media_by_camera(
        journal,
        configured_cameras=configured_cameras,
        precomputed_media=precomputed_media,
    ):
        norm_id = _normalize_camera_id(bucket.camera_id) or primary_id
        bucket_label = opt_str(bucket.label)
        if norm_id not in media_by_id:
            media_by_id[norm_id] = list(bucket.media)
            label_by_id[norm_id] = bucket_label
            primary_by_id[norm_id] = bucket.is_primary
        else:
            media_by_id[norm_id].extend(bucket.media)
            if label_by_id[norm_id] is None:
                label_by_id[norm_id] = bucket_label
            primary_by_id[norm_id] = primary_by_id[norm_id] or bucket.is_primary

    return [
        _NormalizedCameraBucket(
            camera_id=cam_id,
            label=label_by_id[cam_id],
            is_primary=primary_by_id[cam_id],
            media=tuple(items),
        )
        for cam_id, items in media_by_id.items()
    ]


def _serialize_snapshot_item(
    entry_id: str,
    rec: ProjectedRunMedia,
    *,
    lang: str,
) -> JournalSnapshotItem:
    file_path = opt_str(rec.file_path) or ""
    phase = opt_str(rec.phase) or ""
    return {
        "entry_id": opt_str(rec.entry_id) or "",
        "captured_at": ensure_utc(rec.captured_at).isoformat(),
        "file_path": file_path,
        "image_url": _snapshot_api_url(entry_id, file_path),
        "source": _normalize_media_source(rec.source),
        "run_day": max(1, non_negative_int(rec.run_day)),
        "phase": phase,
        "phase_label": t_or(lang, f"phases.{phase}", phase),
        "phase_day": max(1, non_negative_int(rec.phase_day)),
        "slot_key": opt_str(rec.slot_key),
        "canopy_temp_c": _finite_float(rec.canopy_temp_c),
        "canopy_rh_pct": _finite_float(rec.canopy_rh_pct),
        "leaf_vpd_kpa": _finite_float(rec.leaf_vpd_kpa),
        "camera_id": _normalize_camera_id(rec.camera_id),
        "camera_label": opt_str(rec.camera_label),
        "note": opt_str(rec.text),
        "tags": [clean for tag in rec.tags if (clean := opt_str(tag)) is not None],
        "starred": bool(rec.starred),
        "exclude_from_timelapse": bool(rec.exclude_from_timelapse),
    }


def _resolve_primary_tag_and_icon(
    tags: Sequence[str],
    *,
    has_media: bool,
) -> tuple[str, str]:
    for tag in tags:
        canonical = tag.lower()
        if canonical in _JOURNAL_TAG_ICONS:
            return canonical, _JOURNAL_TAG_ICONS[canonical]
    if has_media:
        return "", "mdi:camera-outline"
    return "", "mdi:note-text-outline"


def _serialize_ai_metadata(meta: AiJournalMetadata) -> JournalAiMetadata:
    payload: JournalAiMetadata = {
        "source": "ai",
        "camera_attached": bool(meta.camera_attached),
        "user_photos_attached": non_negative_int(meta.user_photos_attached),
        "turn_count": max(1, non_negative_int(meta.turn_count)),
    }
    if (task_entity := opt_str(meta.ai_task_entity)) is not None:
        payload["ai_task_entity"] = task_entity
    if (language := opt_str(meta.language)) is not None:
        payload["language"] = language
    if (focus := opt_str(meta.focus)) is not None:
        payload["focus"] = focus
    sections = [clean for item in meta.included_sections if (clean := opt_str(item)) is not None]
    if sections:
        payload["included_sections"] = sections
    return payload


def _serialize_trichome_reading(reading: TrichomeReading) -> JournalTrichomeReading | None:
    clear = strict_finite_float(reading.clear_pct)
    cloudy = strict_finite_float(reading.cloudy_pct)
    amber = strict_finite_float(reading.amber_pct)
    # Drop corrupted non-finite readings instead of fabricating 0% maturity values.
    if clear is None or cloudy is None or amber is None:
        return None
    return {
        "clear_pct": max(0, min(100, round(clear))),
        "cloudy_pct": max(0, min(100, round(cloudy))),
        "amber_pct": max(0, min(100, round(amber))),
    }


def _serialize_media_item(entry_id: str, media: JournalMedia) -> JournalMediaItem:
    file_path = opt_str(media.file_path) or ""
    return {
        "file_path": file_path,
        "image_url": _snapshot_api_url(entry_id, file_path),
        "captured_at": ensure_utc(media.captured_at).isoformat(),
        "source": _normalize_media_source(media.source),
        "camera_id": _normalize_camera_id(media.camera_id),
        "camera_label": opt_str(media.camera_label),
        "slot_key": opt_str(media.slot_key),
        "exclude_from_timelapse": bool(media.exclude_from_timelapse),
    }


def _serialize_timeline_entry(
    *,
    entry_id: str,
    j_entry: RunJournalEntry,
    lang: str,
    labels: Mapping[str, str],
) -> JournalTimelineItem:
    clean_id = opt_str(j_entry.entry_id) or ""
    phase = opt_str(j_entry.phase) or ""
    tags = [clean for tag in j_entry.tags if (clean := opt_str(tag)) is not None]
    primary_tag, primary_icon = _resolve_primary_tag_and_icon(tags, has_media=bool(j_entry.media))
    tag_labels = [
        opt_str(labels.get(f"cat_{tag}")) or opt_str(labels.get(f"cat_{tag.lower()}")) or tag
        for tag in tags
    ]
    timeline_entry: JournalTimelineItem = {
        "id": clean_id,
        "entry_id": clean_id,
        "timestamp_utc": ensure_utc(j_entry.timestamp_utc).isoformat(),
        "run_day": max(1, non_negative_int(j_entry.run_day)),
        "phase": phase,
        "phase_label": t_or(lang, f"phases.{phase}", phase),
        "phase_day": max(1, non_negative_int(j_entry.phase_day)),
        "tags": tags,
        "tag_labels": tag_labels,
        "primary_tag": primary_tag,
        "primary_icon": primary_icon,
        "content": opt_str(j_entry.content) or "",
        "starred": bool(j_entry.starred),
        "media": [_serialize_media_item(entry_id, m) for m in j_entry.media],
        "canopy_temp_c": finite_optional_round(j_entry.canopy_temp_c, 2),
        "canopy_rh_pct": finite_optional_round(j_entry.canopy_rh_pct, 1),
        "leaf_vpd_kpa": finite_optional_round(j_entry.leaf_vpd_kpa, 2),
    }
    if (title := opt_str(j_entry.title)) is not None:
        timeline_entry["title"] = title
    if j_entry.ai_metadata is not None:
        timeline_entry["ai_metadata"] = _serialize_ai_metadata(j_entry.ai_metadata)
    if (
        j_entry.trichome_reading is not None
        and (trichome := _serialize_trichome_reading(j_entry.trichome_reading)) is not None
    ):
        timeline_entry["trichome_reading"] = trichome
    if (cuttings := normalize_cuttings_count(j_entry.cuttings_count)) is not None:
        timeline_entry["cuttings_count"] = cuttings
    return timeline_entry


def _serialize_timeline_items(
    *,
    entry_id: str,
    journal: Sequence[RunJournalEntry],
    lang: str,
    labels: Mapping[str, str],
) -> list[JournalTimelineItem]:
    """Serialize unified grow-journal entries newest-first."""
    ordered_journal = sorted(
        journal,
        key=lambda item: (ensure_utc(item.timestamp_utc), opt_str(item.entry_id) or ""),
        reverse=True,
    )
    return [
        _serialize_timeline_entry(
            entry_id=entry_id,
            j_entry=j_entry,
            lang=lang,
            labels=labels,
        )
        for j_entry in ordered_journal
    ]


def _serialize_phases(
    phases: Sequence[PhaseRecord],
    *,
    lang: str,
) -> list[JournalPhaseSegment]:
    segments: list[JournalPhaseSegment] = []
    for ph in phases:
        phase = opt_str(ph.phase) or ""
        segments.append(
            {
                "phase": phase,
                "phase_label": t_or(lang, f"phases.{phase}", phase),
                "started_at": ensure_utc(ph.started_at).isoformat(),
                "ended_at": ensure_utc(ph.ended_at).isoformat()
                if ph.ended_at is not None
                else None,
                "duration_days": optional_non_negative_int(ph.duration_days),
                "custom_recipe_name": opt_str(ph.custom_recipe_name),
            }
        )
    return segments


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
    for bucket in _normalized_camera_buckets(
        state.current_run_journal,
        configured_cameras=configured_cams,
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


def _primary_timelapse_eligible_count(
    journal: Sequence[RunJournalEntry],
    *,
    configured_cameras: tuple[ConfiguredCamera, ...],
    precomputed_media: Sequence[ProjectedRunMedia],
) -> int:
    """Count non-excluded camera media frames in the primary timelapse bucket."""
    for bucket in _normalized_camera_buckets(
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
    existing_active_tl_paths: frozenset[str],
    timelapse_enabled: bool,
    configured_cameras: tuple[ConfiguredCamera, ...],
    current_media: Sequence[ProjectedRunMedia],
) -> JournalRunSummary:
    utc_now = ensure_utc(now_utc)
    counters = state.counters
    view = compute_run_summary_view(
        now=utc_now,
        counters=counters,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
    )
    active_kwh = round(view.energy_kwh, 2) + 0.0
    cur_tl_rel = timelapse_rel_path_for_run(gb_name, state.current_run_id)
    cur_tl_url = (
        _snapshot_api_url(entry.entry_id, cur_tl_rel)
        if cur_tl_rel in existing_active_tl_paths
        else None
    )
    snap_count = len(current_media)
    eligible_tl_count = _primary_timelapse_eligible_count(
        state.current_run_journal,
        configured_cameras=configured_cameras,
        precomputed_media=current_media,
    )
    cur_meta = state.current_run_metadata
    run_name = opt_str(cur_meta.run_name)
    cultivar = opt_str(cur_meta.cultivar)
    run_number = max(1, non_negative_int(state.run_counter))
    started_at_utc = (
        ensure_utc(counters.run_started_at) if counters.run_started_at is not None else None
    )
    display_name = resolve_run_display_name(
        run_name=run_name,
        cultivar=cultivar,
        started_at=started_at_utc,
        run_number=run_number,
        run_id=state.current_run_id,
        lang=resolved_lang,
    )
    clean_dry_yield = optional_positive_float(cur_meta.dry_yield_grams)
    genetics_type = (
        opt_str(cur_meta.genetics_type)
        or opt_str(entry.data.get(CONF_GENETICS_TYPE))
        or "photoperiod"
    )
    run_type = normalize_run_type(cur_meta.run_type)
    run_type_kind: RunTypeKind = "mother" if run_type is RunType.MOTHER else "standard"
    cuttings_journal = (
        state.current_run_journal
        if state.active_phase in POST_HARVEST_PHASES
        else merged_active_run_journal(state)
    )
    total_cuttings = sum_journal_cuttings(cuttings_journal)
    summary: JournalRunSummary = {
        "run_id": state.current_run_id,
        "selector": ACTIVE_RUN_SELECTOR,
        "run_name": run_name,
        "display_name": display_name,
        "status": "active",
        "active_phase": state.active_phase.value,
        "active_phase_label": t_or(
            resolved_lang, f"phases.{state.active_phase.value}", state.active_phase.value
        ),
        "genetics_type": genetics_type,
        "cultivar": cultivar,
        "breeder": opt_str(cur_meta.breeder),
        "plant_count": optional_positive_int(cur_meta.plant_count),
        "substrate_note": opt_str(cur_meta.substrate_note),
        "dry_yield_grams": clean_dry_yield,
        "yield_grams_per_kwh": compute_yield_grams_per_kwh(clean_dry_yield, view.energy_kwh),
        "expected_harvest_day": optional_harvest_day(cur_meta.expected_harvest_day),
        "harvest_slot_preference": _harvest_slot_preference(cur_meta.harvest_slot_preference),
        "run_type": run_type_kind,
        "started_at": started_at_utc.isoformat() if started_at_utc is not None else None,
        "finished_at": None,
        "total_days": max(1, non_negative_int(view.total_days)),
        "flower_days": non_negative_int(view.flower_days),
        "total_energy_kwh": active_kwh,
        "currency": currency,
        "average_stability_score": view.average_stability_score,
        "journal_count": len(state.current_run_journal),
        "snapshot_count": snap_count,
        "has_timelapse": cur_tl_url is not None,
        "timelapse_url": cur_tl_url,
        "timelapse_generate_url": (
            _snapshot_api_url(entry.entry_id, cur_tl_rel)
            if timelapse_enabled and eligible_tl_count >= 2
            else None
        ),
        "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/{ACTIVE_RUN_SELECTOR}",
        "notes": None,
    }
    if (source_entry_id := opt_str(cur_meta.source_mother_entry_id)) is not None:
        summary["source_mother_entry_id"] = source_entry_id
    if (source_run_id := opt_str(cur_meta.source_mother_run_id)) is not None:
        summary["source_mother_run_id"] = source_run_id
    if (source_label := opt_str(cur_meta.source_mother_label)) is not None:
        summary["source_mother_label"] = source_label
    if run_type is RunType.MOTHER or total_cuttings > 0:
        summary["total_cuttings_taken"] = total_cuttings
    return summary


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
    run_number = max(1, non_negative_int(run.run_number))
    clean_run_id = opt_str(run.run_id) or f"run-{run_number:03d}"
    tl_map = _normalize_archived_timelapse_map(run.timelapse_paths)
    tl_rel = find_persisted_archived_timelapse(
        tl_map,
        effective_cam_id=primary_camera_id,
        is_primary=True,
    )
    tl_url = _snapshot_api_url(entry_id, tl_rel)
    canonical_tl_url = tl_url or _snapshot_api_url(
        entry_id, timelapse_rel_path_for_run(gb_name, clean_run_id)
    )
    snap_count, eligible_tl_count = _archived_run_media_counts(run, configured_cameras)
    meta = run.metadata
    run_name = opt_str(meta.run_name)
    cultivar = opt_str(meta.cultivar)
    started_at_utc = ensure_utc(run.started_at) if run.started_at is not None else None
    finished_at_utc = ensure_utc(run.finished_at)
    display_name = resolve_run_display_name(
        run_name=run_name,
        cultivar=cultivar,
        started_at=started_at_utc,
        run_number=run_number,
        run_id=clean_run_id,
        lang=resolved_lang,
    )
    clean_dry_yield = optional_positive_float(meta.dry_yield_grams)
    raw_energy_kwh = clamp_finite_float(run.total_energy_kwh, minimum=0.0)
    run_type = normalize_run_type(meta.run_type)
    run_type_kind: RunTypeKind = "mother" if run_type is RunType.MOTHER else "standard"
    total_cuttings = sum_journal_cuttings(run.journal)
    summary: JournalRunSummary = {
        "run_id": clean_run_id,
        "selector": clean_run_id,
        "run_name": run_name,
        "display_name": display_name,
        "status": "completed",
        "active_phase": None,
        "active_phase_label": None,
        "genetics_type": opt_str(meta.genetics_type),
        "cultivar": cultivar,
        "breeder": opt_str(meta.breeder),
        "plant_count": optional_positive_int(meta.plant_count),
        "substrate_note": opt_str(meta.substrate_note),
        "dry_yield_grams": clean_dry_yield,
        "yield_grams_per_kwh": compute_yield_grams_per_kwh(clean_dry_yield, raw_energy_kwh),
        "expected_harvest_day": optional_harvest_day(meta.expected_harvest_day),
        "harvest_slot_preference": _harvest_slot_preference(meta.harvest_slot_preference),
        "run_type": run_type_kind,
        "started_at": started_at_utc.isoformat() if started_at_utc is not None else None,
        "finished_at": finished_at_utc.isoformat(),
        "total_days": non_negative_int(run.total_days),
        "flower_days": non_negative_int(run.flower_days),
        "total_energy_kwh": round(raw_energy_kwh, 2) + 0.0,
        "currency": opt_str(run.currency) or default_currency,
        "average_stability_score": _clamp_optional_stability(run.average_stability_score),
        "journal_count": len(run.journal),
        "snapshot_count": snap_count,
        "has_timelapse": tl_url is not None,
        "timelapse_url": tl_url,
        "timelapse_generate_url": (
            canonical_tl_url if timelapse_enabled and eligible_tl_count >= 2 else None
        ),
        "export_zip_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry_id}/{clean_run_id}",
        "notes": opt_str(run.notes),
    }
    if (source_entry_id := opt_str(meta.source_mother_entry_id)) is not None:
        summary["source_mother_entry_id"] = source_entry_id
    if (source_run_id := opt_str(meta.source_mother_run_id)) is not None:
        summary["source_mother_run_id"] = source_run_id
    if (source_label := opt_str(meta.source_mother_label)) is not None:
        summary["source_mother_label"] = source_label
    if run_type is RunType.MOTHER or total_cuttings > 0:
        summary["total_cuttings_taken"] = total_cuttings
    return summary


def _resolve_camera_timelapse_urls(
    *,
    entry_id: str,
    canonical_tl: str,
    archived_tl_map: Mapping[str, str] | None,
    existing_active_tl_paths: frozenset[str],
    camera_id: str,
    is_primary: bool,
) -> tuple[str | None, str | None]:
    """Return ``(existing_timelapse_url, generate_target_url)`` for one camera bucket."""
    if archived_tl_map is None:
        tl_rel: str | None = canonical_tl if canonical_tl in existing_active_tl_paths else None
    else:
        tl_rel = find_persisted_archived_timelapse(
            archived_tl_map,
            effective_cam_id=camera_id,
            is_primary=is_primary,
        )
    existing_url = _snapshot_api_url(entry_id, tl_rel)
    generate_target_url = existing_url or _snapshot_api_url(entry_id, canonical_tl)
    return existing_url, generate_target_url


def _build_camera_meta_list(
    hass: HomeAssistant,
    *,
    entry_id: str,
    gb_name: str,
    selected_run_id: str,
    selected_archived: LastRunSummary | None,
    selected_journal: Sequence[RunJournalEntry],
    configured_cameras: tuple[ConfiguredCamera, ...],
    timelapse_enabled: bool,
    existing_active_tl_paths: frozenset[str],
    precomputed_media: Sequence[ProjectedRunMedia],
) -> list[JournalCameraMeta]:
    """Build ordered camera metadata with per-camera snapshot counts and timelapse URLs."""
    configured_by_id = {cam.entity_id: cam for cam in configured_cameras}
    archived_tl_map = (
        _normalize_archived_timelapse_map(selected_archived.timelapse_paths)
        if selected_archived is not None
        else None
    )
    buckets = _normalized_camera_buckets(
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
        tl_url, gen_target_url = _resolve_camera_timelapse_urls(
            entry_id=entry_id,
            canonical_tl=canonical_tl,
            archived_tl_map=archived_tl_map,
            existing_active_tl_paths=existing_active_tl_paths,
            camera_id=bucket.camera_id,
            is_primary=bucket.is_primary,
        )
        cameras_meta.append(
            {
                "entity_id": bucket.camera_id,
                "label": label,
                "snapshot_count": len(bucket.media),
                "has_timelapse": tl_url is not None,
                "timelapse_url": tl_url,
                "timelapse_generate_url": (
                    gen_target_url if timelapse_enabled and len(eligible) >= 2 else None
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
    active_timelapse_rel_paths: Iterable[str] | None = None,
    is_admin: bool = True,
) -> JournalPayload:
    """Build unified grow-journal, photo-gallery, and run-history payload for ``kraut_control/journal``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "runs": [],
            "timeline": [],
            "snapshots": [],
        }

    card_labels = t_section(resolved_lang, "backend_widgets.journal")
    entry = ctx.entry
    coord = ctx.coordinator
    state = coord.stored_state
    now_utc = ensure_utc(dt_util.utcnow())
    gb_name = ctx.growbox
    currency = opt_str(getattr(getattr(hass, "config", None), "currency", None)) or "EUR"

    timelapse_enabled = bool(
        entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
    )
    existing_active_tls = _normalize_timelapse_paths(active_timelapse_rel_paths)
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
    archived_by_obj: dict[int, JournalRunSummary] = {}
    archived_summaries: list[JournalRunSummary] = []
    for run in reversed(repo.archived):
        summary = _build_archived_run_summary(
            entry.entry_id,
            run,
            gb_name=gb_name,
            default_currency=currency,
            resolved_lang=resolved_lang,
            timelapse_enabled=timelapse_enabled,
            primary_camera_id=primary_camera_id,
            configured_cameras=configured_cameras,
        )
        archived_by_obj[id(run)] = summary
        archived_summaries.append(summary)

    runs: list[JournalRunSummary] = [active_summary, *archived_summaries]

    resolved = repo.resolve_selector(run_id, prefer_archived_on_id=True)
    selected_archived = resolved.archived if resolved is not None else None
    if selected_archived is not None:
        selected_summary = archived_by_obj[id(selected_archived)]
        selected_phases: Sequence[PhaseRecord] = selected_archived.phase_history
        selected_journal: Sequence[RunJournalEntry] = selected_archived.journal
        selected_media = unique_run_media(selected_journal)
    else:
        selected_summary = active_summary
        selected_phases = state.current_run_phase_history
        selected_journal = state.current_run_journal
        selected_media = current_media

    has_camera = bool(configured_cameras)
    cameras_meta = _build_camera_meta_list(
        hass,
        entry_id=entry.entry_id,
        gb_name=gb_name,
        selected_run_id=selected_summary["run_id"],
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
            "label": opt_str(card_labels.get(f"cat_{tag}")) or tag,
            "icon": _JOURNAL_TAG_ICONS.get(tag, "mdi:tag-outline"),
        }
        for tag in JOURNAL_PRESET_TAGS
    ]

    payload: JournalPayload = {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": gb_name,
        "language": resolved_lang,
        "status_entity_id": ctx.entity_id("status"),
        "phase_entity_id": ctx.entity_id("growth_phase"),
        "has_camera": has_camera,
        "cameras": cameras_meta,
        "is_lights_on": bool(coord.is_currently_lights_on()),
        "dark_period_light_leak_guard": bool(targets.dark_period_light_leak_guard),
        "can_capture_snapshot_now": has_camera
        and opt_str(coord.camera_capture_block_key()) is None,
        "timelapse_enabled": timelapse_enabled,
        "runs": runs,
        "selected_run": selected_summary,
        "export_zip_all_url": f"{API_EXPORT_ZIP_BASE_URL}/{entry.entry_id}/all",
        "phases": _serialize_phases(selected_phases, lang=resolved_lang),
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
    if is_admin is True:
        available_mothers = collect_available_mothers(
            hass,
            exclude_entry_id=entry.entry_id,
            lang=resolved_lang,
        )
        if available_mothers:
            payload["available_mothers"] = available_mothers
    return payload
