"""Dedicated Camera Card widget payload builder."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...cameras import ConfiguredCamera, camera_display_label, resolve_configured_cameras
from ...coercion import ensure_utc, opt_str, strict_finite_float
from ...const import (
    CAMERA_VIEW_AUTO,
    CAMERA_VIEW_LIVE,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    MAX_SNAPSHOTS_PER_RUN,
)
from ...entity_state import is_missing_or_unavailable
from ...i18n import t_or
from ...persistence import RunJournalEntry
from ...runs.metrics import compute_run_summary_view
from ...runs.snapshots import (
    ProjectedRunMedia,
    filter_timelapse_media,
    group_media_by_camera,
    timelapse_rel_path_for_run,
)
from ..schemas import (
    CameraCaptureBlockReason,
    CameraCardCameraItem,
    CameraCardSnapshotItem,
    CameraOverviewPayload,
    CameraViewMode,
)
from .common import resolve_widget_context
from .journal import _snapshot_api_url

RECENT_SNAPSHOTS_LIMIT: Final = 6
COMPARE_MIN_DAYS: Final = 5
COMPARE_TARGET_DAYS: Final = 7


def _normalize_camera_id(raw: str | None) -> str | None:
    cleaned = opt_str(raw)
    return cleaned.lower() if cleaned is not None else None


def _finite_climate_float(raw: object) -> float | None:
    value = strict_finite_float(raw)
    # Normalize -0.0 to +0.0 and drop NaN/Inf so JSON serialization and UI chips stay clean.
    return None if value is None else value + 0.0


def _capture_block_reason(block_key: str | None) -> CameraCaptureBlockReason | None:
    """Map coordinator ``camera_capture_block_key()`` to a typed frontend guard reason."""
    cleaned = opt_str(block_key)
    if cleaned is None:
        return None
    if cleaned == "dark_period_flowering_snapshot_blocked":
        return "dark_period_flowering"
    return "dark_period"


def _resolve_camera_view(raw: object) -> CameraViewMode:
    cleaned = opt_str(raw)
    if cleaned is not None and cleaned.lower() == CAMERA_VIEW_LIVE:
        return CAMERA_VIEW_LIVE
    return CAMERA_VIEW_AUTO


def _normalize_timelapse_paths(raw_paths: Iterable[str] | None) -> frozenset[str]:
    if raw_paths is None:
        return frozenset()
    return frozenset(cleaned for raw in raw_paths if (cleaned := opt_str(raw)) is not None)


def _collect_camera_snapshots(
    journal: Sequence[RunJournalEntry],
    configured_cameras: Sequence[ConfiguredCamera],
) -> dict[str, list[ProjectedRunMedia]]:
    """Group camera snapshots under normalized configured camera entity IDs."""
    if not configured_cameras:
        return {}
    primary_id = configured_cameras[0].entity_id
    by_camera: dict[str, list[ProjectedRunMedia]] = {
        cam.entity_id: [] for cam in configured_cameras
    }
    # Exclude user-uploaded photos (via group_media_by_camera) and merge mixed-case,
    # whitespace-padded, or blank legacy camera IDs into their canonical configured camera.
    for bucket in group_media_by_camera(journal, configured_cameras=configured_cameras):
        target_id = _normalize_camera_id(bucket.camera_id) or primary_id
        if (target_snaps := by_camera.get(target_id)) is not None:
            target_snaps.extend(bucket.media)
    return by_camera


def _serialize_camera_snapshot(
    entry_id: str,
    rec: ProjectedRunMedia,
    *,
    lang: str,
) -> CameraCardSnapshotItem:
    file_path = opt_str(rec.file_path) or ""
    phase = opt_str(rec.phase) or ""
    return {
        "entry_id": opt_str(rec.entry_id) or "",
        "captured_at": ensure_utc(rec.captured_at).isoformat(),
        "file_path": file_path,
        "image_url": _snapshot_api_url(entry_id, file_path),
        "run_day": max(1, rec.run_day),
        "phase": phase,
        "phase_label": t_or(lang, f"phases.{phase}", phase),
        "phase_day": max(1, rec.phase_day),
        "canopy_temp_c": _finite_climate_float(rec.canopy_temp_c),
        "canopy_rh_pct": _finite_climate_float(rec.canopy_rh_pct),
        "leaf_vpd_kpa": _finite_climate_float(rec.leaf_vpd_kpa),
        "camera_id": _normalize_camera_id(rec.camera_id),
        "camera_label": opt_str(rec.camera_label),
        "note": opt_str(rec.text),
        "starred": bool(rec.starred),
        "exclude_from_timelapse": bool(rec.exclude_from_timelapse),
    }


def _find_compare_snapshot(
    newest_first: Sequence[ProjectedRunMedia],
) -> tuple[ProjectedRunMedia, int] | None:
    """Select the snapshot closest to 7 days before the latest frame (requiring >= 5 days span)."""
    if len(newest_first) < 2:
        return None
    latest_utc = ensure_utc(newest_first[0].captured_at)
    best: tuple[float, float, ProjectedRunMedia, int] | None = None
    for candidate in newest_first[1:]:
        if candidate.exclude_from_timelapse:
            continue
        delta_days = (latest_utc - ensure_utc(candidate.captured_at)).total_seconds() / 86400.0
        if delta_days < COMPARE_MIN_DAYS:
            continue
        distance = abs(delta_days - COMPARE_TARGET_DAYS)
        rounded_days = max(COMPARE_MIN_DAYS, round(delta_days))
        # Prefer closest to 7 days; on a tie prefer the more recent frame (smaller delta_days).
        rank = (distance, delta_days)
        if best is None or rank < (best[0], best[1]):
            best = (distance, delta_days, candidate, rounded_days)
    if best is None:
        return None
    return best[2], best[3]


def _build_camera_item(
    hass: HomeAssistant,
    *,
    entry_id: str,
    gb_name: str,
    run_id: str,
    cfg_cam: ConfiguredCamera,
    snaps: Sequence[ProjectedRunMedia],
    existing_tls: frozenset[str],
    timelapse_enabled: bool,
    lang: str,
) -> CameraCardCameraItem:
    newest_first = sorted(
        snaps,
        key=lambda rec: (ensure_utc(rec.captured_at), opt_str(rec.file_path) or ""),
        reverse=True,
    )
    recent = [
        _serialize_camera_snapshot(entry_id, rec, lang=lang)
        for rec in newest_first[:RECENT_SNAPSHOTS_LIMIT]
    ]
    compare_match = _find_compare_snapshot(newest_first)
    compare_item = (
        _serialize_camera_snapshot(entry_id, compare_match[0], lang=lang)
        if compare_match is not None
        else None
    )
    compare_days = compare_match[1] if compare_match is not None else None
    eligible_tl = filter_timelapse_media(snaps)
    canonical_tl = timelapse_rel_path_for_run(
        gb_name,
        run_id,
        camera_id=cfg_cam.entity_id,
        is_primary=cfg_cam.is_primary,
    )
    has_tl = canonical_tl in existing_tls
    return {
        "entity_id": cfg_cam.entity_id,
        "label": camera_display_label(hass, cfg_cam),
        "is_available": not is_missing_or_unavailable(hass, cfg_cam.entity_id),
        "snapshot_count": len(newest_first),
        "last_captured_at": (
            ensure_utc(newest_first[0].captured_at).isoformat() if newest_first else None
        ),
        "has_timelapse": has_tl,
        "timelapse_url": _snapshot_api_url(entry_id, canonical_tl) if has_tl else None,
        "timelapse_generate_url": (
            _snapshot_api_url(entry_id, canonical_tl)
            if timelapse_enabled and len(eligible_tl) >= 2
            else None
        ),
        "recent_snapshots": recent,
        "compare_snapshot": compare_item,
        "compare_days_apart": compare_days,
    }


def build_camera_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    active_timelapse_rel_paths: Iterable[str] | None = None,
) -> CameraOverviewPayload:
    """Build lightweight Tent Camera Card payload for ``kraut_control/camera_overview``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "cameras": [],
        }

    entry = ctx.entry
    coord = ctx.coordinator
    state = coord.stored_state
    gb_name = ctx.growbox
    now_utc = dt_util.utcnow()

    configured_cameras = resolve_configured_cameras(entry.options)
    timelapse_enabled = bool(
        entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
    )
    camera_view = _resolve_camera_view(entry.options.get(CONF_CAMERA_VIEW, DEFAULT_CAMERA_VIEW))
    existing_tls = _normalize_timelapse_paths(active_timelapse_rel_paths)
    snaps_by_camera = _collect_camera_snapshots(state.current_run_journal, configured_cameras)

    cameras_payload = [
        _build_camera_item(
            hass,
            entry_id=entry.entry_id,
            gb_name=gb_name,
            run_id=state.current_run_id,
            cfg_cam=cfg_cam,
            snaps=snaps_by_camera[cfg_cam.entity_id],
            existing_tls=existing_tls,
            timelapse_enabled=timelapse_enabled,
            lang=resolved_lang,
        )
        for cfg_cam in configured_cameras
    ]

    block_reason = _capture_block_reason(coord.camera_capture_block_key())
    targets = coord.build_effective_targets()
    run_view = compute_run_summary_view(
        now=now_utc,
        counters=state.counters,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
    )
    nav_paths = ctx.nav_paths()

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": gb_name,
        "status_entity_id": ctx.entity_id("status"),
        "phase_entity_id": ctx.entity_id("growth_phase"),
        "journal_path": nav_paths.journal_path,
        "field_guide_path": nav_paths.field_guide_path,
        "run_id": state.current_run_id,
        "run_day": max(1, run_view.total_days),
        "phase": state.active_phase.value,
        "phase_label": t_or(
            resolved_lang, f"phases.{state.active_phase.value}", state.active_phase.value
        ),
        "camera_view": camera_view,
        "is_lights_on": coord.is_currently_lights_on(),
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "can_capture_snapshot_now": bool(configured_cameras) and block_reason is None,
        "capture_block_reason": block_reason,
        "timelapse_enabled": timelapse_enabled,
        "max_snapshots_per_camera": MAX_SNAPSHOTS_PER_RUN,
        "cameras": cameras_payload,
    }
