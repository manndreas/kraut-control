"""Dedicated Camera Card widget payload builder (#35)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...cameras import camera_display_label, resolve_configured_cameras
from ...const import (
    CAMERA_VIEW_AUTO,
    CAMERA_VIEW_LIVE,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    MAX_SNAPSHOTS_PER_RUN,
)
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name
from ...persistence import RunSnapshotRecord
from ...runs.metrics import compute_run_summary_view
from ...runs.snapshots import (
    filter_timelapse_snapshots,
    group_snapshots_by_camera,
    timelapse_rel_path_for_run,
)
from ..schemas import (
    CameraCaptureBlockReason,
    CameraCardCameraItem,
    CameraCardSnapshotItem,
    CameraOverviewPayload,
    CameraViewMode,
)
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)
from .journal import _snapshot_api_url

RECENT_SNAPSHOTS_LIMIT: Final = 6
COMPARE_MIN_DAYS: Final = 5
COMPARE_TARGET_DAYS: Final = 7


def _capture_block_reason(block_key: str | None) -> CameraCaptureBlockReason | None:
    """Map coordinator ``camera_capture_block_key()`` to a typed frontend guard reason."""
    if block_key is None:
        return None
    if block_key == "dark_period_flowering_snapshot_blocked":
        return "dark_period_flowering"
    return "dark_period"


def _serialize_camera_snapshot(
    entry_id: str,
    rec: RunSnapshotRecord,
    *,
    lang: str,
) -> CameraCardSnapshotItem:
    return {
        "captured_at": rec.captured_at.isoformat(),
        "file_path": rec.file_path,
        "image_url": _snapshot_api_url(entry_id, rec.file_path),
        "run_day": rec.run_day,
        "phase": rec.phase,
        "phase_label": t_or(lang, f"phases.{rec.phase}", rec.phase),
        "phase_day": rec.phase_day,
        "canopy_temp_c": rec.canopy_temp_c,
        "canopy_rh_pct": rec.canopy_rh_pct,
        "leaf_vpd_kpa": rec.leaf_vpd_kpa,
        "camera_id": rec.camera_id,
        "camera_label": rec.camera_label,
        "note": rec.note,
        "starred": rec.starred,
        "exclude_from_timelapse": rec.exclude_from_timelapse,
    }


def _find_compare_snapshot(
    newest_first: Sequence[RunSnapshotRecord],
) -> tuple[RunSnapshotRecord, int] | None:
    """Select the snapshot closest to 7 days before the latest frame (requiring >= 5 days span)."""
    if len(newest_first) < 2:
        return None
    latest = newest_first[0]
    best: tuple[float, float, RunSnapshotRecord, int] | None = None
    for candidate in newest_first[1:]:
        if candidate.exclude_from_timelapse:
            continue
        delta_days = (latest.captured_at - candidate.captured_at).total_seconds() / 86400.0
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


def _camera_is_available(hass: HomeAssistant, entity_id: str) -> bool:
    state_obj = hass.states.get(entity_id)
    return state_obj is not None and state_obj.state not in ("unavailable", "unknown")


def build_camera_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    active_timelapse_rel_paths: set[str] | None = None,
) -> CameraOverviewPayload:
    """Build lightweight Cockpit Camera Card payload for ``kraut_control/camera_overview``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    card_labels: dict[str, str] = t_section(resolved_lang, "camera_card")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "labels": card_labels,
            "cameras": [],
        }

    coord = entry.runtime_data.coordinator
    state = coord.stored_state
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    gb_name = entry_display_name(entry)
    now_utc = dt_util.utcnow()

    configured_cameras = resolve_configured_cameras(entry.options)
    timelapse_enabled = bool(
        entry.options.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF)
    )
    raw_view = str(entry.options.get(CONF_CAMERA_VIEW, DEFAULT_CAMERA_VIEW))
    camera_view: CameraViewMode = (
        CAMERA_VIEW_LIVE if raw_view == CAMERA_VIEW_LIVE else CAMERA_VIEW_AUTO
    )
    existing_tls = set(active_timelapse_rel_paths or ())

    # Exclude user-uploaded AI close-ups from Cockpit camera strips & 7-day canopy compare.
    camera_snapshots = [rec for rec in state.current_run_snapshots if rec.slot_key != "ai_upload"]
    buckets_by_id = {
        bucket.camera_id: bucket
        for bucket in group_snapshots_by_camera(
            camera_snapshots, configured_cameras=configured_cameras
        )
        if bucket.camera_id is not None
    }

    cameras_payload: list[CameraCardCameraItem] = []
    for cfg_cam in configured_cameras:
        bucket = buckets_by_id.get(cfg_cam.entity_id)
        snaps = list(bucket.snapshots) if bucket is not None else []
        newest_first = sorted(snaps, key=lambda rec: rec.captured_at, reverse=True)
        recent = [
            _serialize_camera_snapshot(entry.entry_id, rec, lang=resolved_lang)
            for rec in newest_first[:RECENT_SNAPSHOTS_LIMIT]
        ]
        compare_match = _find_compare_snapshot(newest_first)
        compare_item = (
            _serialize_camera_snapshot(entry.entry_id, compare_match[0], lang=resolved_lang)
            if compare_match is not None
            else None
        )
        compare_days = compare_match[1] if compare_match is not None else None
        eligible_tl = filter_timelapse_snapshots(snaps)
        canonical_tl = timelapse_rel_path_for_run(
            gb_name,
            state.current_run_id,
            camera_id=cfg_cam.entity_id,
            is_primary=cfg_cam.is_primary,
        )
        has_tl = canonical_tl in existing_tls
        cameras_payload.append(
            {
                "entity_id": cfg_cam.entity_id,
                "label": camera_display_label(hass, cfg_cam),
                "slug": cfg_cam.slug,
                "is_primary": cfg_cam.is_primary,
                "is_available": _camera_is_available(hass, cfg_cam.entity_id),
                "snapshot_count": len(snaps),
                "last_captured_at": (
                    newest_first[0].captured_at.isoformat() if newest_first else None
                ),
                "has_timelapse": has_tl,
                "timelapse_url": _snapshot_api_url(entry.entry_id, canonical_tl)
                if has_tl
                else None,
                "timelapse_generate_url": (
                    _snapshot_api_url(entry.entry_id, canonical_tl)
                    if timelapse_enabled and len(eligible_tl) >= 2
                    else None
                ),
                "recent_snapshots": recent,
                "compare_snapshot": compare_item,
                "compare_days_apart": compare_days,
            }
        )

    block_key = coord.camera_capture_block_key()
    block_reason = _capture_block_reason(block_key)
    targets = coord.effective_targets()
    run_view = compute_run_summary_view(
        now=now_utc,
        counters=state.counters,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
    )

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": gb_name,
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "phase_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
        ),
        "run_id": state.current_run_id,
        "run_day": max(1, run_view.total_days),
        "phase": state.active_phase.value,
        "phase_label": t_or(
            resolved_lang, f"phases.{state.active_phase.value}", state.active_phase.value
        ),
        "camera_view": camera_view,
        "is_lights_on": coord.is_currently_lights_on(),
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "can_capture_snapshot_now": bool(configured_cameras) and block_key is None,
        "capture_block_reason": block_reason,
        "timelapse_enabled": timelapse_enabled,
        "max_snapshots_per_camera": MAX_SNAPSHOTS_PER_RUN,
        "cameras": cameras_payload,
        "labels": card_labels,
    }
