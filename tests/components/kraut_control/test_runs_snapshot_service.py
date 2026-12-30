"""Unit tests for camera snapshot capture, scheduling, and timelapse synchronization."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Literal
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError

from custom_components.kraut_control.cameras import resolve_configured_cameras
from custom_components.kraut_control.const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_TENT_CAMERAS,
    EXPORT_DIR_NAME,
    JOURNAL_TAG_SNAPSHOT,
    MAX_JOURNAL_TEXT_LENGTH,
    MAX_SNAPSHOTS_PER_RUN,
    SNAPSHOT_FAILURE_COOLDOWN_SECONDS,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine import (
    ControllerConfig,
    ControllerStatus,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    PhotoperiodWindow,
    PriorityTier,
    TickResult,
    ZoneEnvironment,
    ZoneKind,
)
from custom_components.kraut_control.engine.models import PsychrometricMetrics
from custom_components.kraut_control.persistence import (
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
)
from custom_components.kraut_control.runs.snapshot_service import (
    _captured_slot_keys_for_camera,
    _evicted_camera_ids,
    _iter_due_scheduled_cameras,
    _remaining_timelapse_paths_for_camera,
    _resolve_archived_camera_role,
    _resolve_archived_primary_camera_id,
    _scheduled_snapshot_blocked_by_state,
    _scheduled_snapshot_cameras_and_cadence,
    async_capture_snapshot,
    async_commit_journal_entry_with_cleanup,
    async_maybe_capture_scheduled_snapshot,
    async_sync_affected_camera_timelapses,
    find_persisted_archived_timelapse,
    has_due_scheduled_snapshot,
    prune_archived_timelapses_below_threshold,
    resolve_camera_timelapse_target,
    resolve_target_camera,
    update_archived_timelapse_fields,
)
from custom_components.kraut_control.runs.snapshots import (
    ProjectedRunMedia,
    timelapse_rel_path_for_run,
    unique_run_media,
)

from ._helpers import make_growbox_entry, make_jpeg_bytes, patch_camera_fetch

_BASE_NOW = datetime(2026, 8, 10, 12, 0, tzinfo=UTC)


def _lit_window() -> PhotoperiodWindow:
    return PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=360.0,
        minutes_until_transition=720.0,
        in_pre_dark_purge=False,
    )


def _dark_window() -> PhotoperiodWindow:
    return PhotoperiodWindow(
        is_lights_on=False,
        minutes_into_period=120.0,
        minutes_until_transition=240.0,
        in_pre_dark_purge=False,
    )


def _make_tick_result(
    *,
    status: ControllerStatus = ControllerStatus.OPTIMAL,
    thermal_latched: bool = False,
    leaf_vpd_kpa: float = 1.12,
    include_metrics: bool = True,
) -> TickResult:
    metrics = (
        PsychrometricMetrics(
            air_temp_c=24.0,
            relative_humidity_pct=55.0,
            leaf_temp_c=23.0,
            saturation_vapor_pressure_air_kpa=2.98,
            actual_vapor_pressure_kpa=1.64,
            air_vpd_kpa=1.34,
            leaf_vpd_kpa=leaf_vpd_kpa,
            dew_point_c=14.4,
            air_dew_point_spread_c=9.6,
            leaf_dew_point_spread_c=8.6,
            absolute_humidity_g_m3=11.9,
            condensation_risk=False,
        )
        if include_metrics
        else None
    )
    return TickResult(
        status=status,
        reason_key="test",
        active_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        commands=(),
        safety_events=(),
        next_wakeup_utc=_BASE_NOW + timedelta(seconds=30),
        counters=PersistentCounters(thermal_shutoff_latched=thermal_latched),
        is_lights_on=True,
        growbox_metrics=metrics,
    )


def _make_camera_entry(
    *,
    entry_id: str,
    file_path: str,
    ts: datetime = _BASE_NOW,
    camera_id: str | None = "camera.top",
    slot_key: str | None = "2026-08-10:morning",
    source: Literal["camera", "upload"] = "camera",
    exclude_from_timelapse: bool = False,
    text: str = "",
) -> RunJournalEntry:
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=ts,
        run_day=5,
        phase=GrowthPhase.EARLY_VEG.value,
        phase_day=5,
        tags=(JOURNAL_TAG_SNAPSHOT,),
        content=text,
        media=(
            JournalMedia(
                file_path=file_path,
                captured_at=ts,
                source=source,
                camera_id=camera_id,
                slot_key=slot_key,
                exclude_from_timelapse=exclude_from_timelapse,
            ),
        ),
    )


def _make_projected(
    *,
    file_path: str,
    camera_id: str | None,
    source: str = "camera",
    exclude_from_timelapse: bool = False,
) -> ProjectedRunMedia:
    return ProjectedRunMedia(
        entry_id="e1",
        file_path=file_path,
        captured_at=_BASE_NOW,
        run_day=5,
        phase=GrowthPhase.EARLY_VEG.value,
        phase_day=5,
        source=source,
        camera_id=camera_id,
        camera_label="Cam",
        slot_key="manual",
        exclude_from_timelapse=exclude_from_timelapse,
        starred=False,
        text="",
        tags=(JOURNAL_TAG_SNAPSHOT,),
        canopy_temp_c=24.0,
        canopy_rh_pct=55.0,
        leaf_vpd_kpa=1.1,
    )


async def _setup_tent(
    hass: HomeAssistant,
    tmp_path: Path,
    *,
    name: str = "Snap Svc Tent",
    cameras: list[dict[str, str]] | None = None,
    snapshots_per_day: object = 0,
    phase: str = GrowthPhase.EARLY_VEG.value,
) -> KrautControlCoordinator:
    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.ss_temp", "24.0")
    hass.states.async_set("sensor.ss_rh", "55.0")
    options: dict[str, object] = {}
    if cameras is not None:
        for cam in cameras:
            hass.states.async_set(cam["entity_id"], "idle")
        options[CONF_TENT_CAMERAS] = cameras
    if snapshots_per_day is not None:
        options[CONF_CAMERA_SNAPSHOTS_PER_DAY] = snapshots_per_day
    entry = make_growbox_entry(
        name=name,
        temp_sensors=("sensor.ss_temp",),
        humidity_sensors=("sensor.ss_rh",),
        initial_phase=phase,
        options=options,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord: KrautControlCoordinator = entry.runtime_data.coordinator
    return coord


async def test_resolve_target_camera_default_case_insensitive_and_unknown(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Resolve primary, secondary, padded, missing, and empty camera configurations."""
    coord_empty = await _setup_tent(
        hass, tmp_path, name="No Cam Svc", cameras=None, snapshots_per_day=0
    )
    assert resolve_target_camera(coord_empty) == (None, None)
    assert resolve_target_camera(coord_empty, camera_entity_id="camera.top") == (None, None)

    coord = await _setup_tent(
        hass,
        tmp_path,
        name="Multi Cam Svc",
        cameras=[
            {"entity_id": "camera.top", "label": "Top"},
            {"entity_id": "image.side", "label": "Side"},
        ],
    )
    cam_default, prim_default = resolve_target_camera(coord)
    assert cam_default is not None and cam_default.entity_id == "camera.top"
    assert prim_default == "camera.top"

    cam_ws, prim_ws = resolve_target_camera(coord, camera_entity_id="   ")
    assert cam_ws is not None and cam_ws.entity_id == "camera.top"
    assert prim_ws == "camera.top"

    cam_side, prim_side = resolve_target_camera(coord, camera_entity_id="  IMAGE.SIDE ")
    assert cam_side is not None and cam_side.entity_id == "image.side"
    assert prim_side == "camera.top"

    with pytest.raises(ServiceValidationError) as err_info:
        resolve_target_camera(coord, camera_entity_id=" camera.missing ")
    assert err_info.value.translation_key == "camera_not_configured"
    assert err_info.value.translation_placeholders is not None
    assert err_info.value.translation_placeholders["camera_entity_id"] == "camera.missing"


def test_archived_primary_inference_lookup_role_resolution_and_pruning() -> None:
    """Cover archived primary inference, lookup edge cases, role resolution, and pruning."""
    top_tl = "snapshots/t/run_001/timelapse.gif"
    side_tl = "snapshots/t/run_001/timelapse_image_side.gif"

    # 1) _resolve_archived_primary_camera_id: named primary, legacy "primary", secondary-only.
    assert (
        _resolve_archived_primary_camera_id(
            (("camera.old", top_tl), ("image.side", side_tl)),
            fallback_primary_cam_id="image.side",
        )
        == "camera.old"
    )
    assert (
        _resolve_archived_primary_camera_id(
            (("primary", top_tl), ("image.side", side_tl)),
            fallback_primary_cam_id="camera.top",
        )
        == "camera.top"
    )
    assert (
        _resolve_archived_primary_camera_id(
            (("primary", top_tl), ("image.side", side_tl)),
            fallback_primary_cam_id="image.side",
        )
        is None
    )
    # Secondary-only map must not promote the recorded secondary camera to archived primary.
    assert (
        _resolve_archived_primary_camera_id(
            (("image.side", side_tl),),
            fallback_primary_cam_id="image.side",
        )
        is None
    )
    assert (
        _resolve_archived_primary_camera_id(
            (("image.side", side_tl),),
            fallback_primary_cam_id="camera.top",
        )
        == "camera.top"
    )
    assert _resolve_archived_primary_camera_id((), fallback_primary_cam_id=None) is None

    # 2) find_persisted_archived_timelapse with Mapping & Sequence, empty/non-str guards.
    assert (
        find_persisted_archived_timelapse(
            {"camera.top": "", "primary": top_tl},
            effective_cam_id="camera.top",
            is_primary=True,
        )
        == top_tl
    )
    assert (
        find_persisted_archived_timelapse(
            {"primary": 42, "camera.old": top_tl},
            effective_cam_id="camera.new",
            is_primary=True,
        )
        == top_tl
    )
    assert (
        find_persisted_archived_timelapse(
            [("image.side", side_tl)],
            effective_cam_id="image.side",
            is_primary=False,
        )
        == side_tl
    )
    assert (
        find_persisted_archived_timelapse(
            {"image.side": side_tl},
            effective_cam_id=None,
            is_primary=True,
        )
        is None
    )
    assert (
        find_persisted_archived_timelapse(
            {"camera.top": top_tl},
            effective_cam_id="image.side",
            is_primary=False,
        )
        is None
    )

    # 3) _resolve_archived_camera_role across all branches.
    assert _resolve_archived_camera_role(
        snapshot_camera_id="image.side",
        fallback_primary_cam_id="image.side",
        existing_tl_paths=(("image.side", side_tl),),
    ) == ("image.side", False, side_tl, None)
    # Legacy unassigned frame never hijacks a secondary camera's timelapse.
    assert _resolve_archived_camera_role(
        snapshot_camera_id=None,
        fallback_primary_cam_id="image.side",
        existing_tl_paths=(("image.side", side_tl),),
    ) == (None, True, None, None)
    assert _resolve_archived_camera_role(
        snapshot_camera_id=None,
        fallback_primary_cam_id=None,
        existing_tl_paths=(("primary", top_tl),),
    ) == (None, True, top_tl, None)
    # Named camera matching legacy "primary" slot promotes it without clobbering.
    assert _resolve_archived_camera_role(
        snapshot_camera_id="camera.top",
        fallback_primary_cam_id="camera.top",
        existing_tl_paths=(("primary", top_tl),),
    ) == ("camera.top", True, top_tl, "camera.top")
    # Unlisted camera while another primary GIF exists stays secondary.
    assert _resolve_archived_camera_role(
        snapshot_camera_id="camera.extra",
        fallback_primary_cam_id="camera.top",
        existing_tl_paths=(("primary", top_tl),),
    ) == ("camera.extra", False, None, "camera.top")
    assert _resolve_archived_camera_role(
        snapshot_camera_id="camera.extra",
        fallback_primary_cam_id="camera.extra",
        existing_tl_paths=(("camera.old", top_tl),),
    ) == ("camera.extra", False, None, "camera.old")
    # No primary GIF persisted yet: primary when fallback matches or is absent.
    assert _resolve_archived_camera_role(
        snapshot_camera_id="camera.top",
        fallback_primary_cam_id=None,
        existing_tl_paths=(),
    ) == ("camera.top", True, None, None)
    assert _resolve_archived_camera_role(
        snapshot_camera_id="image.side",
        fallback_primary_cam_id="camera.top",
        existing_tl_paths=(),
    ) == ("image.side", False, None, "camera.top")

    # 4) _remaining_timelapse_paths_for_camera unassigned legacy bucket vs explicit camera.
    media = [
        _make_projected(file_path="snapshots/t/run_001/u1.jpg", camera_id=None),
        _make_projected(file_path="snapshots/t/run_001/u2.jpg", camera_id=None),
        _make_projected(file_path="snapshots/t/run_001/s1.jpg", camera_id="image.side"),
    ]
    assert _remaining_timelapse_paths_for_camera(
        media, effective_cam_id=None, primary_cam_id=None
    ) == ["snapshots/t/run_001/u1.jpg", "snapshots/t/run_001/u2.jpg"]
    assert _remaining_timelapse_paths_for_camera(
        media, effective_cam_id="image.side", primary_cam_id=None
    ) == ["snapshots/t/run_001/s1.jpg"]

    # 5) resolve_camera_timelapse_target active vs archived.
    assert resolve_camera_timelapse_target(
        gb_name="Tent",
        run_id="run-001",
        snapshot_camera_id=None,
        primary_cam_id="camera.top",
        is_archived=False,
    ) == ("camera.top", True, "snapshots/tent/run_001/timelapse.gif", "camera.top")
    assert resolve_camera_timelapse_target(
        gb_name="Tent",
        run_id="run-001",
        snapshot_camera_id="image.side",
        primary_cam_id="camera.top",
        is_archived=False,
    ) == (
        "image.side",
        False,
        "snapshots/tent/run_001/timelapse_image_side.gif",
        "camera.top",
    )
    assert resolve_camera_timelapse_target(
        gb_name="Tent",
        run_id="run-001",
        snapshot_camera_id="image.side",
        primary_cam_id="image.side",
        existing_tl_paths=(("image.side", side_tl),),
        is_archived=True,
    ) == ("image.side", False, side_tl, None)

    # 6) update_archived_timelapse_fields & prune_archived_timelapses_below_threshold.
    arch = LastRunSummary(
        finished_at=_BASE_NOW,
        total_days=10,
        flower_days=0,
        total_energy_kwh=5.0,
        run_id="run-001",
        timelapse_paths=(
            ("primary", top_tl),
            ("image.side", side_tl),
        ),
        journal=(
            _make_camera_entry(
                entry_id="u1", file_path="snapshots/t/run_001/u1.jpg", camera_id=None
            ),
            _make_camera_entry(
                entry_id="s1", file_path="snapshots/t/run_001/s1.jpg", camera_id="image.side"
            ),
            _make_camera_entry(
                entry_id="s2",
                file_path="snapshots/t/run_001/s2.jpg",
                ts=_BASE_NOW + timedelta(minutes=1),
                camera_id="image.side",
            ),
        ),
    )
    # Non-primary with no camera ID returns the exact same summary object untouched.
    assert (
        update_archived_timelapse_fields(
            arch, effective_cam_id=None, is_primary=False, final_tl_path=None
        )
        is arch
    )
    assert dict(
        update_archived_timelapse_fields(
            arch, effective_cam_id=None, is_primary=True, final_tl_path=top_tl
        ).timelapse_paths
    ) == {"primary": top_tl, "image.side": side_tl}
    assert dict(
        update_archived_timelapse_fields(
            arch, effective_cam_id="image.side", is_primary=False, final_tl_path=side_tl
        ).timelapse_paths
    ) == {"primary": top_tl, "image.side": side_tl}
    assert dict(
        update_archived_timelapse_fields(
            arch, effective_cam_id="camera.top", is_primary=True, final_tl_path=top_tl
        ).timelapse_paths
    ) == {"camera.top": top_tl, "image.side": side_tl}
    assert dict(
        update_archived_timelapse_fields(
            arch, effective_cam_id="image.side", is_primary=False, final_tl_path=None
        ).timelapse_paths
    ) == {"primary": top_tl}

    # Prune deduplicates repeated camera IDs, keeps image.side (2 frames), drops primary (1 frame).
    pruned = prune_archived_timelapses_below_threshold(
        arch,
        affected_camera_ids=[None, None, "image.side", "image.side"],
        primary_cam_id=None,
    )
    assert dict(pruned.timelapse_paths) == {"image.side": side_tl}


async def test_sync_affected_camera_timelapses_active_archived_dedup_and_rollback(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Exercise active/archived timelapse sync, deduplication, missing archive, and save rollback."""
    coord = await _setup_tent(
        hass,
        tmp_path,
        name="Sync Tent",
        cameras=[
            {"entity_id": "camera.top", "label": "Top"},
            {"entity_id": "image.side", "label": "Side"},
        ],
    )
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    run_id = coord.stored_state.current_run_id

    f1 = "snapshots/sync_tent/run_001/f1.jpg"
    f2 = "snapshots/sync_tent/run_001/f2.jpg"
    for rel in (f1, f2):
        path = export_dir / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(make_jpeg_bytes())

    top_tl = timelapse_rel_path_for_run(
        "Sync Tent", run_id, camera_id="camera.top", is_primary=True
    )
    side_tl = timelapse_rel_path_for_run(
        "Sync Tent", run_id, camera_id="image.side", is_primary=False
    )

    # 1) Active run: missing GIF is never created; existing GIF rebuilds; <2 frames deletes GIF;
    #    duplicate affected_camera_ids are deduplicated.
    journal_two = [
        _make_camera_entry(entry_id="e1", file_path=f1, camera_id="camera.top"),
        _make_camera_entry(
            entry_id="e2",
            file_path=f2,
            ts=_BASE_NOW + timedelta(minutes=1),
            camera_id="camera.top",
        ),
    ]
    res_missing = await async_sync_affected_camera_timelapses(
        coord,
        target_is_active=True,
        target_run_id=run_id,
        affected_camera_ids=["camera.top", None],
        remaining_journal=journal_two,
    )
    assert res_missing == {"camera.top": None}
    assert not (export_dir / top_tl).exists()

    (export_dir / top_tl).write_bytes(b"GIF89aOLD")
    (export_dir / side_tl).write_bytes(b"GIF89aSIDE")
    res_active = await async_sync_affected_camera_timelapses(
        coord,
        target_is_active=True,
        target_run_id=run_id,
        affected_camera_ids=["camera.top", "camera.top", "image.side"],
        remaining_journal=journal_two,
    )
    assert res_active == {"camera.top": top_tl, "image.side": None}
    assert (export_dir / top_tl).read_bytes() != b"GIF89aOLD"
    assert not (export_dir / side_tl).exists()

    # 2) Archived run: promotes "primary" -> "camera.top" and saves; second call is a no-op save.
    arch_tl = "snapshots/sync_tent/run_000/timelapse.gif"
    (export_dir / arch_tl).parent.mkdir(parents=True, exist_ok=True)
    (export_dir / arch_tl).write_bytes(b"GIF89aLEGACY")
    arch_summary = LastRunSummary(
        finished_at=_BASE_NOW - timedelta(days=1),
        total_days=10,
        flower_days=0,
        total_energy_kwh=12.0,
        run_id="run-000",
        run_number=0,
        timelapse_paths=(("primary", arch_tl),),
        journal=tuple(journal_two),
    )
    coord.stored_state.run_history.append(arch_summary)

    # Save failure during archived timelapse sync rolls back archived summary cleanly.
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("arch tl save failed")),
        pytest.raises(OSError, match="arch tl save failed"),
    ):
        await async_sync_affected_camera_timelapses(
            coord,
            target_is_active=False,
            target_run_id="run-000",
            affected_camera_ids=["camera.top"],
            remaining_journal=journal_two,
            existing_archived_tl_paths=arch_summary.timelapse_paths,
        )
    rolled_back = coord.find_archived_run("run-000")
    assert rolled_back is not None
    assert rolled_back.timelapse_paths == (("primary", arch_tl),)

    # Successful archived sync promotes "primary" -> "camera.top".
    res_arch = await async_sync_affected_camera_timelapses(
        coord,
        target_is_active=False,
        target_run_id="run-000",
        affected_camera_ids=["camera.top"],
        remaining_journal=journal_two,
        existing_archived_tl_paths=arch_summary.timelapse_paths,
    )
    assert res_arch == {"camera.top": arch_tl}
    promoted = coord.find_archived_run("run-000")
    assert promoted is not None
    assert promoted.timelapse_paths == (("camera.top", arch_tl),)

    # Re-syncing when archived timelapse_paths is already identical skips async_save.
    with patch.object(coord.store, "async_save", new_callable=AsyncMock) as mock_save:
        res_noop = await async_sync_affected_camera_timelapses(
            coord,
            target_is_active=False,
            target_run_id="run-000",
            affected_camera_ids=["camera.top"],
            remaining_journal=journal_two,
            existing_archived_tl_paths=promoted.timelapse_paths,
        )
    assert res_noop == {"camera.top": arch_tl}
    assert mock_save.await_count == 0

    # Corrupt frames cause rebuild failure -> stale GIF deleted and archived pointer cleared.
    (export_dir / f1).write_bytes(b"corrupt")
    res_corrupt = await async_sync_affected_camera_timelapses(
        coord,
        target_is_active=False,
        target_run_id="run-000",
        affected_camera_ids=["camera.top"],
        remaining_journal=journal_two,
        existing_archived_tl_paths=promoted.timelapse_paths,
    )
    assert res_corrupt == {"camera.top": None}
    assert not (export_dir / arch_tl).exists()
    cleared = coord.find_archived_run("run-000")
    assert cleared is not None
    assert cleared.timelapse_paths == ()

    # Archived run removed concurrently before lock acquisition does not raise.
    (export_dir / f1).write_bytes(make_jpeg_bytes())
    (export_dir / arch_tl).write_bytes(b"GIF89aGONE")
    coord.stored_state.run_history.clear()
    res_gone = await async_sync_affected_camera_timelapses(
        coord,
        target_is_active=False,
        target_run_id="run-000",
        affected_camera_ids=["camera.top"],
        remaining_journal=journal_two,
        existing_archived_tl_paths=(("camera.top", arch_tl),),
    )
    assert res_gone == {"camera.top": arch_tl}


async def test_commit_journal_entry_rollback_eviction_timelapse_sync_and_guards(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify save rollback, orphan cleanup, eviction timelapse sync, and immediate-eviction guard."""
    coord = await _setup_tent(
        hass,
        tmp_path,
        name="Commit Tent",
        cameras=[{"entity_id": "camera.top", "label": "Top"}],
    )
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    run_id = coord.stored_state.current_run_id

    # Pure _evicted_camera_ids checks: empty, upload ignored, referenced ignored, unreferenced kept.
    assert _evicted_camera_ids([], []) == []
    ev_upload = _make_camera_entry(
        entry_id="up", file_path="snapshots/commit_tent/run_001/up.jpg", source="upload"
    )
    ev_shared = _make_camera_entry(
        entry_id="sh", file_path="snapshots/commit_tent/run_001/sh.jpg", camera_id="camera.top"
    )
    ev_drop = _make_camera_entry(
        entry_id="dr", file_path="snapshots/commit_tent/run_001/dr.jpg", camera_id="camera.top"
    )
    assert _evicted_camera_ids([ev_upload, ev_shared, ev_drop], [ev_shared]) == ["camera.top"]

    def _write_jpeg(rel: str) -> Path:
        fp = export_dir / rel
        fp.parent.mkdir(parents=True, exist_ok=True)
        fp.write_bytes(make_jpeg_bytes())
        return fp

    # 1) Run rollover deletes orphan JPEG and never calls on_commit.
    roll_rel = "snapshots/commit_tent/run_001/rollover.jpg"
    roll_file = _write_jpeg(roll_rel)
    on_commit_calls = 0

    def _mark_commit() -> None:
        nonlocal on_commit_calls
        on_commit_calls += 1

    committed_roll = await async_commit_journal_entry_with_cleanup(
        coord,
        entry=_make_camera_entry(entry_id="roll", file_path=roll_rel),
        media_path=roll_rel,
        expected_run_id="run-999",
        primary_id="camera.top",
        on_commit=_mark_commit,
    )
    assert committed_roll is False
    assert not roll_file.exists()
    assert on_commit_calls == 0

    # 2) Duplicate slot deletes orphan JPEG and never calls on_commit.
    dup_rel = "snapshots/commit_tent/run_001/dup.jpg"
    dup_file = _write_jpeg(dup_rel)
    committed_dup = await async_commit_journal_entry_with_cleanup(
        coord,
        entry=_make_camera_entry(entry_id="dup", file_path=dup_rel),
        media_path=dup_rel,
        expected_run_id=run_id,
        primary_id="camera.top",
        is_duplicate=lambda: True,
        on_commit=_mark_commit,
    )
    assert committed_dup is False
    assert not dup_file.exists()
    assert on_commit_calls == 0

    # 3) Store save failure rolls back current_run_journal, skips on_commit, deletes orphan JPEG.
    fail_rel = "snapshots/commit_tent/run_001/save_fail.jpg"
    fail_file = _write_jpeg(fail_rel)
    before_journal = list(coord.stored_state.current_run_journal)
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("disk full")),
        pytest.raises(OSError, match="disk full"),
    ):
        await async_commit_journal_entry_with_cleanup(
            coord,
            entry=_make_camera_entry(entry_id="fail", file_path=fail_rel),
            media_path=fail_rel,
            expected_run_id=run_id,
            primary_id="camera.top",
            on_commit=_mark_commit,
        )
    assert coord.stored_state.current_run_journal == before_journal
    assert not fail_file.exists()
    assert on_commit_calls == 0

    # 4) If on_commit raises AFTER async_save already succeeded, persisted JPEG is preserved!
    post_rel = "snapshots/commit_tent/run_001/post_commit_err.jpg"
    post_file = _write_jpeg(post_rel)

    def _boom() -> None:
        raise RuntimeError("callback boom")

    with pytest.raises(RuntimeError, match="callback boom"):
        await async_commit_journal_entry_with_cleanup(
            coord,
            entry=_make_camera_entry(entry_id="post-err", file_path=post_rel),
            media_path=post_rel,
            expected_run_id=run_id,
            primary_id="camera.top",
            on_commit=_boom,
        )
    assert post_file.is_file()
    assert any(e.entry_id == "post-err" for e in coord.stored_state.current_run_journal)

    # 5) Fill bare snapshot bucket to capacity with real JPEGs + an existing active timelapse GIF.
    base_ts = _BASE_NOW - timedelta(days=20)
    oldest_rel = "snapshots/commit_tent/run_001/cap_0000.jpg"
    oldest_file = _write_jpeg(oldest_rel)
    kept_rel = "snapshots/commit_tent/run_001/cap_0001.jpg"
    _write_jpeg(kept_rel)
    coord.stored_state.current_run_journal = [
        _make_camera_entry(
            entry_id=f"cap-{idx:04d}",
            file_path=oldest_rel
            if idx == 0
            else (kept_rel if idx == 1 else f"snapshots/commit_tent/run_001/cap_{idx:04d}.jpg"),
            ts=base_ts + timedelta(minutes=idx),
            slot_key=f"2026-07-20:slot_{idx}",
        )
        for idx in range(MAX_SNAPSHOTS_PER_RUN)
    ]
    active_tl = timelapse_rel_path_for_run(
        "Commit Tent", run_id, camera_id="camera.top", is_primary=True
    )
    tl_file = export_dir / active_tl
    tl_file.write_bytes(b"GIF89aSTALE_BEFORE_EVICT")

    # 5a) Entry older than the full cap is immediately evicted -> rolled back & deleted as orphan!
    stale_rel = "snapshots/commit_tent/run_001/too_old.jpg"
    stale_file = _write_jpeg(stale_rel)
    committed_old = await async_commit_journal_entry_with_cleanup(
        coord,
        entry=_make_camera_entry(
            entry_id="too-old",
            file_path=stale_rel,
            ts=base_ts - timedelta(hours=1),
            slot_key="2026-07-19:old",
        ),
        media_path=stale_rel,
        expected_run_id=run_id,
        primary_id="camera.top",
        on_commit=_mark_commit,
    )
    assert committed_old is False
    assert not stale_file.exists()
    assert on_commit_calls == 0
    assert tl_file.read_bytes() == b"GIF89aSTALE_BEFORE_EVICT"

    # 5b) Newer entry evicts cap-0000 -> deletes oldest_file AND rebuilds the existing active GIF!
    newest_rel = "snapshots/commit_tent/run_001/newest.jpg"
    _write_jpeg(newest_rel)
    committed_new = await async_commit_journal_entry_with_cleanup(
        coord,
        entry=_make_camera_entry(
            entry_id="newest",
            file_path=newest_rel,
            ts=_BASE_NOW,
            slot_key="2026-08-10:newest",
        ),
        media_path=newest_rel,
        expected_run_id=run_id,
        primary_id="camera.top",
        on_commit=_mark_commit,
    )
    assert committed_new is True
    assert on_commit_calls == 1
    assert not oldest_file.exists()
    assert tl_file.is_file()
    assert tl_file.read_bytes() != b"GIF89aSTALE_BEFORE_EVICT"


async def test_manual_capture_non_finite_climate_negative_zero_phase_and_text(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Manual capture sanitizes non-finite/-0.0 climate, preserves pre-capture phase, and trims text."""
    coord_empty = await _setup_tent(hass, tmp_path, name="Empty Manual", cameras=None)
    assert await async_capture_snapshot(coord_empty) is None

    coord = await _setup_tent(
        hass,
        tmp_path,
        name="Manual Snap Tent",
        cameras=[{"entity_id": "camera.top", "label": "Top"}],
        phase=GrowthPhase.EARLY_FLOWER.value,
    )

    # Dark-period flowering guard blocks even with allow_dark=True.
    with (
        patch.object(
            coord,
            "camera_capture_block_key",
            return_value="dark_period_flowering_snapshot_blocked",
        ),
        pytest.raises(PermissionError, match="dark_period_flowering_snapshot_blocked"),
    ):
        await async_capture_snapshot(coord, allow_dark=True)

    # Failed camera fetch returns None without committing.
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(None),
    ):
        assert await async_capture_snapshot(coord) is None

    # Non-finite (NaN/+Inf) and tiny negative (-0.001) climate context + None text + mid-fetch phase switch.
    async def _fetch_switching_phase(_hass: HomeAssistant, _entity_id: str) -> bytes | None:
        coord.stored_state.active_phase = GrowthPhase.LATE_FLOWER
        return make_jpeg_bytes()

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch(
            "custom_components.kraut_control.runs.snapshot_service.live_climate_context",
            return_value=(float("nan"), -0.04, float("inf")),
        ),
        patch_camera_fetch(new=_fetch_switching_phase),
    ):
        entry = await async_capture_snapshot(coord, text=None, tags=["custom"])
    assert entry is not None
    assert entry.phase == GrowthPhase.EARLY_FLOWER.value
    assert entry.content == ""
    assert entry.tags == ("custom",)
    assert entry.canopy_temp_c is None
    assert entry.canopy_rh_pct == 0.0
    assert math.copysign(1.0, entry.canopy_rh_pct) > 0.0
    assert entry.leaf_vpd_kpa is None

    # Trailing whitespace after truncation to MAX_JOURNAL_TEXT_LENGTH is stripped cleanly.
    long_text = "x" * (MAX_JOURNAL_TEXT_LENGTH - 3) + "   tail"
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch(
            "custom_components.kraut_control.runs.snapshot_service.live_climate_context",
            return_value=(-0.001, float("-inf"), -0.004),
        ),
        patch_camera_fetch(make_jpeg_bytes()),
    ):
        trimmed_entry = await async_capture_snapshot(coord, text=long_text)
    assert trimmed_entry is not None
    assert trimmed_entry.content == "x" * (MAX_JOURNAL_TEXT_LENGTH - 3)
    assert trimmed_entry.canopy_temp_c == 0.0
    assert math.copysign(1.0, trimmed_entry.canopy_temp_c) > 0.0
    assert trimmed_entry.canopy_rh_pct is None
    assert trimmed_entry.leaf_vpd_kpa == 0.0
    assert math.copysign(1.0, trimmed_entry.leaf_vpd_kpa) > 0.0

    # Run rollover mid-capture discards orphan JPEG and returns None.
    async def _fetch_rolling_run(_hass: HomeAssistant, _entity_id: str) -> bytes | None:
        coord.stored_state.run_counter += 1
        return make_jpeg_bytes()

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(new=_fetch_rolling_run),
    ):
        assert await async_capture_snapshot(coord) is None


async def test_scheduled_snapshot_cadence_guards_non_finite_and_recheck_abort(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify cadence short-circuiting, safety guards, non-finite climate, and mid-loop abort."""
    lit_win = _lit_window()
    dark_win = _dark_window()
    cfg = ControllerConfig()
    ok_res = _make_tick_result()
    env = ZoneEnvironment(
        zone=ZoneKind.GROWBOX,
        temperature_c=float("nan"),
        relative_humidity_pct=-0.04,
    )

    # 1) No cameras short-circuits BEFORE calling camera_capture_block_key.
    coord_no_cam = await _setup_tent(hass, tmp_path, name="No Cam Sched", cameras=None)
    targets_no_cam = coord_no_cam.build_effective_targets()
    with patch.object(
        coord_no_cam, "camera_capture_block_key", side_effect=AssertionError("should short-circuit")
    ):
        assert (
            _scheduled_snapshot_cameras_and_cadence(coord_no_cam, photo_win=lit_win, result=ok_res)
            is None
        )
        assert (
            has_due_scheduled_snapshot(
                coord_no_cam,
                now_utc=_BASE_NOW,
                local_dt=_BASE_NOW,
                photo_win=lit_win,
                targets=targets_no_cam,
                cfg=cfg,
                result=ok_res,
            )
            is False
        )
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord_no_cam,
                now_utc=_BASE_NOW,
                local_dt=_BASE_NOW,
                photo_win=lit_win,
                targets=targets_no_cam,
                cfg=cfg,
                growbox_env=env,
                result=ok_res,
            )
            is False
        )

    # 2) Malformed / disabled cadence values fail safely to None without calling block guard.
    coord = await _setup_tent(
        hass,
        tmp_path,
        name="Sched Tent",
        cameras=[
            {"entity_id": "camera.top", "label": "Top"},
            {"entity_id": "image.mid", "label": "Mid"},
            {"entity_id": "image.side", "label": "Side"},
        ],
        snapshots_per_day=0,
    )
    targets = coord.build_effective_targets()
    for bad_cadence in (0, -2, None, True, "bad", float("nan"), float("inf")):
        coord.suppress_next_reload()
        hass.config_entries.async_update_entry(
            coord.entry,
            options={**coord.entry.options, CONF_CAMERA_SNAPSHOTS_PER_DAY: bad_cadence},
        )
        with patch.object(
            coord, "camera_capture_block_key", side_effect=AssertionError("should short-circuit")
        ):
            assert (
                _scheduled_snapshot_cameras_and_cadence(coord, photo_win=lit_win, result=ok_res)
                is None
            )

    # String numeric cadence ("2") is accepted cleanly.
    coord.suppress_next_reload()
    hass.config_entries.async_update_entry(
        coord.entry,
        options={**coord.entry.options, CONF_CAMERA_SNAPSHOTS_PER_DAY: "2"},
    )
    with patch.object(coord, "camera_capture_block_key", return_value=None):
        eligible = _scheduled_snapshot_cameras_and_cadence(coord, photo_win=lit_win, result=ok_res)
        assert eligible is not None
        assert eligible[1] == 2

    # 3) Every safety/dark guard blocks scheduled capture.
    with patch.object(coord, "camera_capture_block_key", return_value=None):
        assert _scheduled_snapshot_blocked_by_state(coord, photo_win=dark_win, result=ok_res)
        assert _scheduled_snapshot_blocked_by_state(
            coord,
            photo_win=lit_win,
            result=_make_tick_result(status=ControllerStatus.EMERGENCY_LEAK_LOCKOUT),
        )
        assert _scheduled_snapshot_blocked_by_state(
            coord,
            photo_win=lit_win,
            result=_make_tick_result(status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF),
        )
        assert _scheduled_snapshot_blocked_by_state(
            coord,
            photo_win=lit_win,
            result=_make_tick_result(thermal_latched=True),
        )
        coord.stored_state.operating_mode = OperatingMode.STANDBY
        assert _scheduled_snapshot_blocked_by_state(coord, photo_win=lit_win, result=ok_res)
        coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
        coord.stored_state.counters = replace(
            coord.stored_state.counters, thermal_shutoff_latched=True
        )
        assert _scheduled_snapshot_blocked_by_state(coord, photo_win=lit_win, result=ok_res)
        coord.stored_state.counters = replace(
            coord.stored_state.counters, thermal_shutoff_latched=False
        )
    with patch.object(
        coord,
        "camera_capture_block_key",
        return_value="dark_period_flowering_snapshot_blocked",
    ):
        assert _scheduled_snapshot_blocked_by_state(coord, photo_win=lit_win, result=ok_res)
        assert (
            _scheduled_snapshot_cameras_and_cadence(coord, photo_win=lit_win, result=ok_res) is None
        )

    # 4) _captured_slot_keys_for_camera folds legacy camera_id=None into primary camera only.
    cams = resolve_configured_cameras(coord.entry.options)
    sample_journal = [
        _make_camera_entry(
            entry_id="leg", file_path="snapshots/sched_tent/run_001/l.jpg", camera_id=None
        ),
        _make_camera_entry(
            entry_id="up",
            file_path="snapshots/sched_tent/run_001/u.jpg",
            camera_id="camera.top",
            source="upload",
            slot_key="journal_upload",
        ),
    ]
    assert _captured_slot_keys_for_camera(sample_journal, cams[0]) == ("2026-08-10:morning",)
    assert _captured_slot_keys_for_camera(sample_journal, cams[1]) == ()

    # 5) Multi-camera scheduled capture:
    #    - Pre-mark image.mid as already captured for morning so it is skipped without awaiting.
    #    - camera.top succeeds with non-finite/negative-zero climate and triggers mid-fetch phase switch.
    #    - image.side also succeeds on the same pass after image.mid is skipped.
    coord.stored_state.current_run_journal = [
        _make_camera_entry(
            entry_id="mid-done",
            file_path="snapshots/sched_tent/run_001/mid_done.jpg",
            camera_id="image.mid",
            slot_key="2026-08-10:morning",
        )
    ]
    nan_vpd_res = _make_tick_result(leaf_vpd_kpa=float("inf"))
    fetched_order: list[str] = []

    async def _fetch_track(_hass: HomeAssistant, eid: str) -> bytes | None:
        fetched_order.append(eid)
        return make_jpeg_bytes()

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(new=_fetch_track),
    ):
        assert has_due_scheduled_snapshot(
            coord,
            now_utc=_BASE_NOW,
            local_dt=_BASE_NOW,
            photo_win=lit_win,
            targets=targets,
            cfg=cfg,
            result=nan_vpd_res,
        )
        did_capture = await async_maybe_capture_scheduled_snapshot(
            coord,
            now_utc=_BASE_NOW,
            local_dt=_BASE_NOW,
            photo_win=lit_win,
            targets=targets,
            cfg=cfg,
            growbox_env=env,
            result=nan_vpd_res,
        )
    assert did_capture is True
    assert fetched_order == ["camera.top", "image.side"]
    captured_entries = [
        e for e in coord.stored_state.current_run_journal if e.entry_id != "mid-done"
    ]
    assert len(captured_entries) == 2
    for entry in captured_entries:
        assert entry.canopy_temp_c is None
        assert entry.canopy_rh_pct == 0.0
        assert math.copysign(1.0, entry.canopy_rh_pct) > 0.0
        assert entry.leaf_vpd_kpa is None

    # 6) Mid-loop recheck abort: crossing into flowering dark period during camera 1 aborts camera 2!
    coord.stored_state.current_run_journal = []
    block_state: list[str | None] = [None]
    aborted_fetches: list[str] = []

    async def _fetch_triggers_dark(_hass: HomeAssistant, eid: str) -> bytes | None:
        aborted_fetches.append(eid)
        block_state[0] = "dark_period_flowering_snapshot_blocked"
        return make_jpeg_bytes()

    with (
        patch.object(coord, "camera_capture_block_key", side_effect=lambda: block_state[0]),
        patch_camera_fetch(new=_fetch_triggers_dark),
    ):
        did_abort = await async_maybe_capture_scheduled_snapshot(
            coord,
            now_utc=_BASE_NOW,
            local_dt=_BASE_NOW,
            photo_win=lit_win,
            targets=targets,
            cfg=cfg,
            growbox_env=ZoneEnvironment(
                zone=ZoneKind.GROWBOX, temperature_c=None, relative_humidity_pct=None
            ),
            result=_make_tick_result(include_metrics=False),
        )
    assert did_abort is True
    assert aborted_fetches == ["camera.top"]
    assert len(unique_run_media(coord.stored_state.current_run_journal)) == 1

    # 7) Duplicate race during unlocked fetch returns False when no camera commits, and
    #    cooldown expiration retries cleanly.
    coord.stored_state.current_run_journal = []

    async def _fetch_with_concurrent_slot(_hass: HomeAssistant, eid: str) -> bytes | None:
        coord.stored_state.current_run_journal.append(
            _make_camera_entry(
                entry_id=f"race-{eid}",
                file_path=f"snapshots/sched_tent/run_001/race_{eid.replace('.', '_')}.jpg",
                camera_id=eid,
                slot_key="2026-08-10:morning",
            )
        )
        return make_jpeg_bytes()

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(new=_fetch_with_concurrent_slot),
    ):
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord,
                now_utc=_BASE_NOW,
                local_dt=_BASE_NOW,
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                growbox_env=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX, temperature_c=None, relative_humidity_pct=None
                ),
                result=ok_res,
            )
            is False
        )

    # 8) Failed camera fetch records monotonic failure cooldown while remaining cameras succeed;
    #    partial failure in multi-camera save still notifies journal listeners for earlier commits!
    coord.stored_state.current_run_journal = []

    async def _fetch_mid_fails(_hass: HomeAssistant, eid: str) -> bytes | None:
        return None if eid == "image.mid" else make_jpeg_bytes()

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch(
            "custom_components.kraut_control.runs.snapshot_service.time",
            SimpleNamespace(monotonic=lambda: 1_000.0),
        ),
        patch_camera_fetch(new=_fetch_mid_fails),
    ):
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord,
                now_utc=_BASE_NOW,
                local_dt=_BASE_NOW,
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                growbox_env=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX, temperature_c=None, relative_humidity_pct=None
                ),
                result=ok_res,
            )
            is True
        )
    assert coord.last_snapshot_failure_for_camera("image.mid") == 1_000.0
    assert coord.last_snapshot_failure_for_camera("camera.top") is None
    assert coord.last_snapshot_failure_for_camera("image.side") is None

    coord.stored_state.current_run_journal = []
    save_calls = 0
    real_save = coord.store.async_save

    async def _fail_second_save(state: object) -> None:
        nonlocal save_calls
        save_calls += 1
        if save_calls == 2:
            raise OSError("second camera save failed")
        await real_save(coord.stored_state)

    notify_mock = patch.object(coord, "async_notify_journal_updated")
    with (
        notify_mock as mock_notify,
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch(
            "custom_components.kraut_control.runs.snapshot_service.time",
            SimpleNamespace(monotonic=lambda: 1_000.0 + SNAPSHOT_FAILURE_COOLDOWN_SECONDS - 10.0),
        ),
        patch_camera_fetch(make_jpeg_bytes()),
        patch.object(coord.store, "async_save", side_effect=_fail_second_save),
        pytest.raises(OSError, match="second camera save failed"),
    ):
        await async_maybe_capture_scheduled_snapshot(
            coord,
            now_utc=_BASE_NOW,
            local_dt=_BASE_NOW,
            photo_win=lit_win,
            targets=targets,
            cfg=cfg,
            growbox_env=ZoneEnvironment(
                zone=ZoneKind.GROWBOX, temperature_c=None, relative_humidity_pct=None
            ),
            result=ok_res,
        )
    # Camera 1 committed -> finally block notified frontend listeners despite camera 2 save failure.
    assert mock_notify.call_count == 1
    assert len(coord.stored_state.current_run_journal) == 1
    assert coord.stored_state.current_run_journal[0].media[0].camera_id == "camera.top"

    # Direct check on _iter_due_scheduled_cameras with recheck_blocked=False skips cooled camera.
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch(
            "custom_components.kraut_control.runs.snapshot_service.time",
            SimpleNamespace(monotonic=lambda: 1_000.0 + SNAPSHOT_FAILURE_COOLDOWN_SECONDS - 5.0),
        ),
    ):
        due = list(
            _iter_due_scheduled_cameras(
                coord,
                cameras=cams,
                per_day=2,
                local_dt=_BASE_NOW,
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                result=ok_res,
            )
        )
    assert [cam.entity_id for cam, _slot in due] == ["image.side"]


async def test_post_harvest_timelapse_sync_preserves_archived_cultivation_frames(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Syncing active or archived post-harvest edits merges shared-run_id frames cleanly."""
    coord = await _setup_tent(
        hass,
        tmp_path,
        name="Post Harvest Sync",
        cameras=[{"entity_id": "camera.top", "label": "Top"}],
    )
    export_dir = tmp_path / EXPORT_DIR_NAME
    run_dir = export_dir / "snapshots" / "post_harvest_sync" / "run_001"
    run_dir.mkdir(parents=True)

    c1 = "snapshots/post_harvest_sync/run_001/cult_1.jpg"
    c2 = "snapshots/post_harvest_sync/run_001/cult_2.jpg"
    d1 = "snapshots/post_harvest_sync/run_001/dry_1.jpg"
    tl_rel = "snapshots/post_harvest_sync/run_001/timelapse.gif"
    (export_dir / c1).write_bytes(make_jpeg_bytes(color=(200, 40, 40)))
    (export_dir / c2).write_bytes(make_jpeg_bytes(color=(40, 200, 40)))
    (export_dir / d1).write_bytes(make_jpeg_bytes(color=(40, 40, 200)))
    (export_dir / tl_rel).write_bytes(b"GIF89a")

    arch_entries = (
        _make_camera_entry(entry_id="c1", file_path=c1, ts=_BASE_NOW - timedelta(days=5)),
        _make_camera_entry(entry_id="c2", file_path=c2, ts=_BASE_NOW - timedelta(days=2)),
    )
    arch = LastRunSummary(
        finished_at=_BASE_NOW - timedelta(days=1),
        total_days=40,
        flower_days=20,
        total_energy_kwh=60.0,
        run_id="run-001",
        run_number=1,
        timelapse_paths=(("camera.top", tl_rel),),
        journal=arch_entries,
    )
    coord.stored_state.run_counter = 1
    coord.stored_state.active_phase = GrowthPhase.DRYING
    coord.stored_state.run_history = [arch]
    coord.stored_state.current_run_journal = []

    # Active drying journal is empty (e.g. single drying photo deleted) -> must NOT unlink
    # archived timelapse.gif and must rebuild using archived cultivation frames.
    res_active = await async_sync_affected_camera_timelapses(
        coord,
        target_is_active=True,
        target_run_id="run-001",
        affected_camera_ids=("camera.top",),
        remaining_journal=(),
    )
    assert res_active == {"camera.top": tl_rel}
    assert (export_dir / tl_rel).is_file()

    # Pruning archived pointer respects extra_journal from active drying session.
    single_arch = replace(arch, journal=(arch_entries[0],))
    drying_entry = _make_camera_entry(entry_id="d1", file_path=d1, ts=_BASE_NOW)
    kept_arch = prune_archived_timelapses_below_threshold(
        single_arch,
        affected_camera_ids=("camera.top",),
        primary_cam_id="camera.top",
        extra_journal=(drying_entry,),
    )
    assert kept_arch.timelapse_paths == (("camera.top", tl_rel),)

    # Archived-side sync during post-harvest also merges active drying frames.
    coord.stored_state.run_history = [single_arch]
    coord.stored_state.current_run_journal = [drying_entry]
    res_arch = await async_sync_affected_camera_timelapses(
        coord,
        target_is_active=False,
        target_run_id="run-001",
        affected_camera_ids=("camera.top",),
        remaining_journal=single_arch.journal,
        existing_archived_tl_paths=single_arch.timelapse_paths,
    )
    assert res_arch == {"camera.top": tl_rel}
    assert (export_dir / tl_rel).is_file()
