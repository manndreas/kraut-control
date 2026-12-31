"""Comprehensive unit and integration tests for ``frontend/widgets/camera.py``."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from typing import Literal
from unittest.mock import patch

import pytest
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CAMERA_VIEW_AUTO,
    CAMERA_VIEW_LIVE,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_LEAK_SENSOR,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TENT_CAMERAS,
    MAX_SNAPSHOTS_PER_RUN,
    MAX_TENT_CAMERAS,
)
from custom_components.kraut_control.engine import (
    ControllerStatus,
    GrowthPhase,
    OperatingMode,
)
from custom_components.kraut_control.frontend.schemas import (
    CameraCardSnapshotItem,
    CameraOverviewPayload,
)
from custom_components.kraut_control.frontend.widgets.camera import (
    RECENT_SNAPSHOTS_LIMIT,
    _capture_block_reason,
    _find_compare_snapshot,
    _finite_climate_float,
    _normalize_camera_id,
    _resolve_camera_view,
    _serialize_camera_snapshot,
    build_camera_overview_response,
)
from custom_components.kraut_control.frontend.widgets.common import _normalize_timelapse_paths
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
from custom_components.kraut_control.runs.snapshots import (
    ProjectedRunMedia,
    timelapse_rel_path_for_run,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _make_projected(
    *,
    entry_id: str = "e-1",
    captured_at: datetime,
    file_path: str = "snapshots/tent/run_001/day010.jpg",
    run_day: int = 10,
    phase: str = "early_flower",
    phase_day: int = 3,
    camera_id: str | None = "camera.tent_top",
    camera_label: str | None = "Top View",
    text: str = "",
    starred: bool = False,
    exclude_from_timelapse: bool = False,
    canopy_temp_c: float | None = 24.5,
    canopy_rh_pct: float | None = 54.0,
    leaf_vpd_kpa: float | None = 1.18,
) -> ProjectedRunMedia:
    return ProjectedRunMedia(
        entry_id=entry_id,
        captured_at=captured_at,
        file_path=file_path,
        run_day=run_day,
        phase=phase,
        phase_day=phase_day,
        slot_key=f"day{run_day}",
        source="camera",
        canopy_temp_c=canopy_temp_c,
        canopy_rh_pct=canopy_rh_pct,
        leaf_vpd_kpa=leaf_vpd_kpa,
        camera_id=camera_id,
        camera_label=camera_label,
        starred=starred,
        text=text,
        tags=("snapshot",),
        exclude_from_timelapse=exclude_from_timelapse,
    )


def _make_journal_snapshot(
    *,
    entry_id: str,
    captured_at: datetime,
    file_path: str,
    run_day: int = 10,
    phase: str = "early_flower",
    phase_day: int = 3,
    camera_id: str | None = "camera.tent_top",
    camera_label: str | None = "Top View",
    text: str = "",
    starred: bool = False,
    source: Literal["camera", "upload"] = "camera",
    exclude_from_timelapse: bool = False,
    canopy_temp_c: float | None = 24.5,
    canopy_rh_pct: float | None = 54.0,
    leaf_vpd_kpa: float | None = 1.18,
) -> RunJournalEntry:
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=captured_at,
        run_day=run_day,
        phase=phase,
        phase_day=phase_day,
        tags=("snapshot",),
        content=text,
        starred=starred,
        canopy_temp_c=canopy_temp_c,
        canopy_rh_pct=canopy_rh_pct,
        leaf_vpd_kpa=leaf_vpd_kpa,
        media=(
            JournalMedia(
                file_path=file_path,
                captured_at=captured_at,
                source=source,
                camera_id=camera_id,
                camera_label=camera_label,
                slot_key=f"day{run_day}",
                exclude_from_timelapse=exclude_from_timelapse,
            ),
        ),
    )


def test_pure_normalization_and_block_reason_helpers() -> None:
    """Verify camera ID, finite climate float, view mode, path set, and block-key helpers."""
    assert _normalize_camera_id(None) is None
    assert _normalize_camera_id("") is None
    assert _normalize_camera_id("   \t ") is None
    assert _normalize_camera_id("  Camera.Tent_Top  ") == "camera.tent_top"

    assert _finite_climate_float(24.5) == 24.5
    assert _finite_climate_float(24) == 24.0
    neg_zero = _finite_climate_float(-0.0)
    assert neg_zero == 0.0 and neg_zero is not None and math.copysign(1.0, neg_zero) == 1.0
    for bad in (None, float("nan"), float("inf"), float("-inf"), True, False, "24.5"):
        assert _finite_climate_float(bad) is None

    assert _capture_block_reason(None) is None
    assert _capture_block_reason("") is None
    assert _capture_block_reason("   ") is None
    assert _capture_block_reason("dark_period_flowering_snapshot_blocked") == (
        "dark_period_flowering"
    )
    assert _capture_block_reason("  dark_period_flowering_snapshot_blocked  ") == (
        "dark_period_flowering"
    )
    assert _capture_block_reason("dark_period_snapshot_blocked") == "dark_period"
    assert _capture_block_reason("unknown_future_guard_key") == "dark_period"

    assert _resolve_camera_view("live") == CAMERA_VIEW_LIVE
    assert _resolve_camera_view("  LIVE  ") == CAMERA_VIEW_LIVE
    assert _resolve_camera_view("auto") == CAMERA_VIEW_AUTO
    assert _resolve_camera_view("unexpected") == CAMERA_VIEW_AUTO
    assert _resolve_camera_view("") == CAMERA_VIEW_AUTO
    assert _resolve_camera_view(None) == CAMERA_VIEW_AUTO
    assert _resolve_camera_view(42) == CAMERA_VIEW_AUTO

    assert _normalize_timelapse_paths(None) == frozenset()
    assert _normalize_timelapse_paths(()) == frozenset()
    assert _normalize_timelapse_paths(
        ["  snapshots/t/r/timelapse.gif  ", "", "   ", "snapshots/t/r/timelapse.gif"]
    ) == frozenset({"snapshots/t/r/timelapse.gif"})


def test_serialize_camera_snapshot_sanitizes_timestamps_strings_and_non_finite_climate() -> None:
    """Snapshot serialization normalizes UTC timestamps, opt_str fields, and non-finite floats."""
    naive_ts = datetime(2026, 5, 20, 12, 0, 0)
    rec = _make_projected(
        entry_id="  entry-42  ",
        captured_at=naive_ts,
        file_path="  snapshots/tent/run_001/d42.jpg  ",
        run_day=0,
        phase="  early_flower  ",
        phase_day=-2,
        camera_id="  Camera.Tent_Top  ",
        camera_label="  Canopy Cam  ",
        text="   \n\t  ",
        starred=True,
        exclude_from_timelapse=True,
        canopy_temp_c=float("nan"),
        canopy_rh_pct=float("inf"),
        leaf_vpd_kpa=float("-inf"),
    )
    serialized = _serialize_camera_snapshot("cfg-entry-1", rec, lang="de")
    assert_matches_typeddict(serialized, CameraCardSnapshotItem, label="sanitized_snapshot")
    assert serialized["entry_id"] == "entry-42"
    assert serialized["captured_at"] == "2026-05-20T12:00:00+00:00"
    assert serialized["file_path"] == "snapshots/tent/run_001/d42.jpg"
    assert serialized["image_url"] == (
        "/api/kraut_control/snapshots/cfg-entry-1/snapshots/tent/run_001/d42.jpg"
    )
    assert serialized["run_day"] == 1
    assert serialized["phase"] == "early_flower"
    assert serialized["phase_label"] != "early_flower"
    assert serialized["phase_day"] == 1
    assert serialized["canopy_temp_c"] is None
    assert serialized["canopy_rh_pct"] is None
    assert serialized["leaf_vpd_kpa"] is None
    assert serialized["camera_id"] == "camera.tent_top"
    assert serialized["camera_label"] == "Canopy Cam"
    assert serialized["note"] is None
    assert serialized["starred"] is True
    assert serialized["exclude_from_timelapse"] is True

    # Non-UTC offset converts to UTC; blank path/camera/phase degrade cleanly.
    plus_two = timezone(timedelta(hours=2))
    offset_rec = _make_projected(
        entry_id="   ",
        captured_at=datetime(2026, 5, 20, 14, 30, 0, tzinfo=plus_two),
        file_path="   ",
        run_day=12,
        phase="   ",
        phase_day=4,
        camera_id="   ",
        camera_label="   ",
        text="  Dense trichomes  ",
        canopy_temp_c=-0.0,
        canopy_rh_pct=52.5,
        leaf_vpd_kpa=1.15,
    )
    serialized_offset = _serialize_camera_snapshot("cfg-entry-1", offset_rec, lang="en")
    assert_matches_typeddict(serialized_offset, CameraCardSnapshotItem, label="offset_snapshot")
    assert serialized_offset["entry_id"] == ""
    assert serialized_offset["captured_at"] == "2026-05-20T12:30:00+00:00"
    assert serialized_offset["file_path"] == ""
    assert serialized_offset["image_url"] is None
    assert serialized_offset["phase"] == ""
    assert serialized_offset["phase_label"] == ""
    assert serialized_offset["canopy_temp_c"] == 0.0
    assert serialized_offset["canopy_temp_c"] is not None
    assert math.copysign(1.0, serialized_offset["canopy_temp_c"]) == 1.0
    assert serialized_offset["camera_id"] is None
    assert serialized_offset["camera_label"] is None
    assert serialized_offset["note"] == "Dense trichomes"


def test_find_compare_snapshot_utc_normalization_exclusions_and_tie_breakers() -> None:
    """Compare matcher handles naive/offset datetimes, exclusions, 5d boundary, and 7d ties."""
    now_utc = datetime(2026, 5, 20, 12, 0, tzinfo=UTC)
    latest = _make_projected(entry_id="latest", captured_at=now_utc, file_path="snaps/latest.jpg")

    assert _find_compare_snapshot([]) is None
    assert _find_compare_snapshot([latest]) is None

    # Excluded 7d frame and <5d frame yield no match.
    excluded_7d = _make_projected(
        entry_id="excl-7d",
        captured_at=now_utc - timedelta(days=7),
        file_path="snaps/excl7.jpg",
        exclude_from_timelapse=True,
    )
    too_close = _make_projected(
        entry_id="4d23h",
        captured_at=now_utc - timedelta(days=4, hours=23, minutes=59),
        file_path="snaps/4d23h.jpg",
    )
    future_frame = _make_projected(
        entry_id="future",
        captured_at=now_utc + timedelta(days=6),
        file_path="snaps/future.jpg",
    )
    assert _find_compare_snapshot([latest, excluded_7d, too_close, future_frame]) is None

    # Exact 5-day boundary qualifies.
    exact_5d = _make_projected(
        entry_id="exact-5d",
        captured_at=now_utc - timedelta(days=5),
        file_path="snaps/5d.jpg",
    )
    match_5d = _find_compare_snapshot([latest, exact_5d])
    assert match_5d is not None
    assert match_5d[0].entry_id == "exact-5d"
    assert match_5d[1] == 5

    # Mixed naive + UTC+2 timestamps compute exact UTC delta without TypeError.
    naive_7d = _make_projected(
        entry_id="naive-7d",
        captured_at=datetime(2026, 5, 13, 12, 0),
        file_path="snaps/naive7.jpg",
    )
    plus_two = timezone(timedelta(hours=2))
    offset_9d = _make_projected(
        entry_id="offset-9d",
        captured_at=datetime(2026, 5, 11, 14, 0, tzinfo=plus_two),
        file_path="snaps/offset9.jpg",
    )
    match_mixed = _find_compare_snapshot([latest, offset_9d, naive_7d])
    assert match_mixed is not None
    assert match_mixed[0].entry_id == "naive-7d"
    assert match_mixed[1] == 7

    # Tie-break prefers 6d over 8d regardless of candidate order (exercises both rank branches).
    cand_6d = _make_projected(
        entry_id="cand-6d",
        captured_at=now_utc - timedelta(days=6),
        file_path="snaps/6d.jpg",
    )
    cand_8d = _make_projected(
        entry_id="cand-8d",
        captured_at=now_utc - timedelta(days=8),
        file_path="snaps/8d.jpg",
    )
    for ordered in ([latest, cand_6d, cand_8d], [latest, cand_8d, cand_6d]):
        tie = _find_compare_snapshot(ordered)
        assert tie is not None
        assert tie[0].entry_id == "cand-6d"
        assert tie[1] == 6


async def test_camera_overview_not_found_and_no_cameras(hass: HomeAssistant) -> None:
    """Missing or camera-less growboxes return typed payloads matching CameraOverviewPayload."""
    no_entries = build_camera_overview_response(hass, language="en")
    assert_matches_typeddict(no_entries, CameraOverviewPayload, label="no_entries")
    assert no_entries["found"] is False
    assert no_entries["cameras"] == []
    assert no_entries["empty_message"]

    missing_named = build_camera_overview_response(hass, growbox="Unknown Box", language="de")
    assert_matches_typeddict(missing_named, CameraOverviewPayload, label="missing_named")
    assert missing_named["found"] is False
    assert missing_named["language"] == "de"
    assert "Unknown Box" in missing_named["empty_message"]

    hass.states.async_set("sensor.empty_cam_t", "23.0")
    hass.states.async_set("sensor.empty_cam_h", "55.0")
    entry = make_growbox_entry(
        name="Bare Tent",
        temp_sensors=("sensor.empty_cam_t",),
        humidity_sensors=("sensor.empty_cam_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
            CONF_SHOW_FIELD_GUIDE: False,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    payload = build_camera_overview_response(hass, growbox="Bare Tent", language="de")
    assert_matches_typeddict(payload, CameraOverviewPayload, label="bare_tent")
    assert payload["found"] is True
    assert payload["language"] == "de"
    assert payload["cameras"] == []
    assert payload["can_capture_snapshot_now"] is False
    assert payload["journal_path"] is None
    assert payload["field_guide_path"] is None
    assert payload["max_snapshots_per_camera"] == MAX_SNAPSHOTS_PER_RUN
    assert payload["run_day"] >= 1


@pytest.mark.parametrize(
    ("phase", "mode", "lights_on", "thermal_latch", "leak_state", "expected_reason"),
    [
        (GrowthPhase.EARLY_VEG, OperatingMode.AUTOPILOT, True, False, "off", None),
        (GrowthPhase.EARLY_VEG, OperatingMode.AUTOPILOT, False, False, "off", "dark_period"),
        (
            GrowthPhase.EARLY_FLOWER,
            OperatingMode.AUTOPILOT,
            False,
            False,
            "off",
            "dark_period_flowering",
        ),
        (
            GrowthPhase.EARLY_FLOWER,
            OperatingMode.STANDBY,
            True,
            False,
            "off",
            "dark_period_flowering",
        ),
        (GrowthPhase.EARLY_VEG, OperatingMode.STANDBY, True, False, "off", "dark_period"),
        (
            GrowthPhase.EARLY_FLOWER,
            OperatingMode.AUTOPILOT,
            True,
            True,
            "off",
            "dark_period_flowering",
        ),
        (GrowthPhase.EARLY_VEG, OperatingMode.AUTOPILOT, True, False, "on", "dark_period"),
    ],
)
async def test_camera_overview_cold_boot_and_dark_period_capture_block_parity(
    hass: HomeAssistant,
    phase: GrowthPhase,
    mode: OperatingMode,
    lights_on: bool,
    thermal_latch: bool,
    leak_state: str,
    expected_reason: str | None,
) -> None:
    """Cold-boot (coord.data is None) maintains strict capture-block parity with coordinator."""
    hass.states.async_set("sensor.cb_t", "24.0")
    hass.states.async_set("sensor.cb_h", "55.0")
    hass.states.async_set("light.cb_lamp", "on" if lights_on else "off")
    hass.states.async_set("binary_sensor.cb_leak", leak_state)
    hass.states.async_set("camera.cb_top", "idle")

    entry = make_growbox_entry(
        name="Cold Boot Tent",
        temp_sensors=("sensor.cb_t",),
        humidity_sensors=("sensor.cb_h",),
        grow_light="light.cb_lamp",
        initial_phase=phase.value,
        operating_mode=mode.value,
        options={
            CONF_LEAK_SENSOR: "binary_sensor.cb_leak",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.cb_top", "label": "Top"}],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    coord.data = None
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=thermal_latch,
    )

    with patch.object(coord, "is_currently_lights_on", return_value=lights_on):
        payload = build_camera_overview_response(hass, growbox="Cold Boot Tent")

    assert_matches_typeddict(payload, CameraOverviewPayload, label="cold_boot")
    assert payload["found"] is True
    assert payload["is_lights_on"] is lights_on
    assert payload["capture_block_reason"] == expected_reason
    assert payload["can_capture_snapshot_now"] is (expected_reason is None)
    assert payload["dark_period_light_leak_guard"] is (phase is GrowthPhase.EARLY_FLOWER)


async def test_camera_overview_emergency_lockout_and_whitespace_block_key_parity(
    hass: HomeAssistant,
) -> None:
    """P0 emergency statuses block camera capture; whitespace block keys stay consistent."""
    hass.states.async_set("sensor.em_t", "24.0")
    hass.states.async_set("sensor.em_h", "55.0")
    hass.states.async_set("light.em_lamp", "on")
    hass.states.async_set("camera.em_top", "idle")

    entry = make_growbox_entry(
        name="Emergency Tent",
        temp_sensors=("sensor.em_t",),
        humidity_sensors=("sensor.em_h",),
        grow_light="light.em_lamp",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.em_top", "label": "Top"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF),
    )

    with patch.object(coord, "is_currently_lights_on", return_value=True):
        emergency_payload = build_camera_overview_response(hass, growbox="Emergency Tent")
    assert_matches_typeddict(emergency_payload, CameraOverviewPayload, label="emergency_cutoff")
    assert emergency_payload["capture_block_reason"] == "dark_period_flowering"
    assert emergency_payload["can_capture_snapshot_now"] is False

    # Whitespace-only block key resolves to None consistently across both fields.
    with (
        patch.object(coord, "camera_capture_block_key", return_value="   "),
        patch.object(coord, "is_currently_lights_on", return_value=True),
    ):
        whitespace_payload = build_camera_overview_response(hass, growbox="Emergency Tent")
    assert_matches_typeddict(whitespace_payload, CameraOverviewPayload, label="whitespace_block")
    assert whitespace_payload["capture_block_reason"] is None
    assert whitespace_payload["can_capture_snapshot_now"] is True


async def test_camera_id_normalization_dedup_availability_and_mixed_timestamps(
    hass: HomeAssistant,
) -> None:
    """Configured cameras & journal media normalize/deduplicate cleanly across edge inputs."""
    hass.states.async_set("sensor.norm_t", "24.0")
    hass.states.async_set("sensor.norm_h", "55.0")
    hass.states.async_set("light.norm_lamp", "on")
    hass.states.async_set("camera.top_cam", "idle", {"friendly_name": "Top Friendly"})
    hass.states.async_set("image.side_cam", "2026-05-20T12:00:00+00:00", {"friendly_name": "Side"})
    hass.states.async_set("camera.unknown_cam", "unknown", {"friendly_name": "Unknown Cam"})
    # camera.missing_cam is intentionally absent from hass.states to verify missing->unavailable.

    entry = make_growbox_entry(
        name="Norm Tent",
        temp_sensors=("sensor.norm_t",),
        humidity_sensors=("sensor.norm_h",),
        grow_light="light.norm_lamp",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        options={
            CONF_CAMERA_VIEW: "  LIVE  ",
            CONF_CAMERA_TIMELAPSE_GIF: True,
            CONF_TENT_CAMERAS: [
                {"entity_id": "  Camera.Top_Cam  ", "label": "Primary Top"},
                {"entity_id": "camera.top_cam", "label": "Duplicate Should Drop"},
                {"entity_id": "sensor.not_a_camera", "label": "Invalid Domain"},
                {"entity_id": "Image.Side_Cam"},
                {"entity_id": "camera.unknown_cam"},
                {"entity_id": "camera.missing_cam"},
                {"entity_id": "camera.fifth_over_limit", "label": "Over Max"},
            ],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 5, 20, 12, 0, tzinfo=UTC)
    naive_prev = datetime(2026, 5, 13, 12, 0)  # Exact 7d before now (naive)

    coord.stored_state.current_run_journal = [
        # Canonical camera_id + identical timestamp tie-break + non-finite climate.
        _make_journal_snapshot(
            entry_id="top-canonical",
            captured_at=now,
            file_path="snapshots/norm_tent/run_001/b_latest.jpg",
            run_day=40,
            camera_id="camera.top_cam",
            camera_label="  Primary Top  ",
            text="   ",
            canopy_temp_c=float("nan"),
            canopy_rh_pct=float("inf"),
            leaf_vpd_kpa=-0.0,
        ),
        # Mixed-case camera_id merges into camera.top_cam (previously silently dropped).
        _make_journal_snapshot(
            entry_id="top-mixed-case",
            captured_at=naive_prev,
            file_path="snapshots/norm_tent/run_001/d33_mixed.jpg",
            run_day=33,
            camera_id="  Camera.Top_Cam  ",
            camera_label="Top Mixed",
            text="  Week earlier  ",
        ),
        # Duplicate path with padding on mixed-case camera_id deduplicates against top-canonical.
        _make_journal_snapshot(
            entry_id="top-dup-path",
            captured_at=now - timedelta(hours=1),
            file_path="  snapshots/norm_tent/run_001/b_latest.jpg  ",
            run_day=40,
            camera_id="Camera.Top_Cam",
        ),
        # Blank file_path is skipped cleanly.
        _make_journal_snapshot(
            entry_id="top-blank-path",
            captured_at=now - timedelta(hours=2),
            file_path="   ",
            run_day=40,
            camera_id="camera.top_cam",
        ),
        # Blank/whitespace camera_id folds into primary camera.
        _make_journal_snapshot(
            entry_id="top-blank-cam",
            captured_at=now - timedelta(days=1),
            file_path="snapshots/norm_tent/run_001/d39_blank_cam.jpg",
            run_day=39,
            camera_id="   ",
            camera_label=None,
        ),
        # Legacy None camera_id also folds into primary camera.
        _make_journal_snapshot(
            entry_id="top-legacy-none",
            captured_at=now - timedelta(days=2),
            file_path="snapshots/norm_tent/run_001/d38_legacy.jpg",
            run_day=38,
            camera_id=None,
            camera_label=None,
        ),
        # Additional frames to verify RECENT_SNAPSHOTS_LIMIT cap of 6.
        *(
            _make_journal_snapshot(
                entry_id=f"top-extra-{idx}",
                captured_at=now - timedelta(days=2, hours=idx + 1),
                file_path=f"snapshots/norm_tent/run_001/extra_{idx}.jpg",
                run_day=37 - idx,
                camera_id="camera.top_cam",
            )
            for idx in range(4)
        ),
        # Secondary image.* camera with 1 normal + 1 excluded snap (<2 eligible for timelapse).
        _make_journal_snapshot(
            entry_id="side-1",
            captured_at=now - timedelta(hours=3),
            file_path="snapshots/norm_tent/run_001/side_1.jpg",
            run_day=40,
            camera_id="IMAGE.SIDE_CAM",
            camera_label="Side",
        ),
        _make_journal_snapshot(
            entry_id="side-2-excl",
            captured_at=now - timedelta(days=7),
            file_path="snapshots/norm_tent/run_001/side_2.jpg",
            run_day=33,
            camera_id="image.side_cam",
            exclude_from_timelapse=True,
        ),
        # Retired/unconfigured camera bucket must be ignored.
        _make_journal_snapshot(
            entry_id="retired-1",
            captured_at=now - timedelta(days=3),
            file_path="snapshots/norm_tent/run_001/retired.jpg",
            run_day=37,
            camera_id="camera.retired_cam",
        ),
        # User upload must never appear in Tent Camera strips.
        _make_journal_snapshot(
            entry_id="upload-1",
            captured_at=now - timedelta(minutes=5),
            file_path="snapshots/norm_tent/run_001/upload.jpg",
            run_day=40,
            source="upload",
            camera_id=None,
            exclude_from_timelapse=True,
        ),
    ]

    primary_tl = timelapse_rel_path_for_run(
        "Norm Tent",
        coord.stored_state.current_run_id,
        camera_id="camera.top_cam",
        is_primary=True,
    )
    side_tl = timelapse_rel_path_for_run(
        "Norm Tent",
        coord.stored_state.current_run_id,
        camera_id="image.side_cam",
        is_primary=False,
    )

    with patch.object(coord, "camera_capture_block_key", return_value=None):
        with patch.object(coord, "is_currently_lights_on", return_value=True):
            # Resolve via entity_id and pass whitespace-padded generator of timelapse paths.
            status_eid = next(
                s.entity_id
                for s in hass.states.async_all("sensor")
                if s.entity_id.endswith("_status")
            )
            payload = build_camera_overview_response(
                hass,
                entity_id=status_eid,
                active_timelapse_rel_paths=(p for p in [f"  {primary_tl}  ", "   ", side_tl]),
            )

    assert_matches_typeddict(payload, CameraOverviewPayload, label="norm_tent")
    assert payload["found"] is True
    assert payload["camera_view"] == CAMERA_VIEW_LIVE
    assert len(payload["cameras"]) == MAX_TENT_CAMERAS

    top_cam, side_cam, unknown_cam, missing_cam = payload["cameras"]
    assert top_cam["entity_id"] == "camera.top_cam"
    assert top_cam["label"] == "Primary Top"
    assert top_cam["is_available"] is True
    assert top_cam["snapshot_count"] == 8
    assert len(top_cam["recent_snapshots"]) == RECENT_SNAPSHOTS_LIMIT
    assert top_cam["last_captured_at"] == "2026-05-20T12:00:00+00:00"
    latest_snap = top_cam["recent_snapshots"][0]
    assert latest_snap["entry_id"] == "top-canonical"
    assert latest_snap["note"] is None
    assert latest_snap["canopy_temp_c"] is None
    assert latest_snap["canopy_rh_pct"] is None
    assert latest_snap["leaf_vpd_kpa"] == 0.0
    assert top_cam["compare_snapshot"] is not None
    assert top_cam["compare_snapshot"]["entry_id"] == "top-mixed-case"
    assert top_cam["compare_snapshot"]["camera_id"] == "camera.top_cam"
    assert top_cam["compare_snapshot"]["note"] == "Week earlier"
    assert top_cam["compare_snapshot"]["captured_at"] == "2026-05-13T12:00:00+00:00"
    assert top_cam["compare_days_apart"] == 7
    assert top_cam["has_timelapse"] is True
    assert top_cam["timelapse_url"] == f"/api/kraut_control/snapshots/{entry.entry_id}/{primary_tl}"
    assert top_cam["timelapse_generate_url"] == top_cam["timelapse_url"]

    assert side_cam["entity_id"] == "image.side_cam"
    assert side_cam["label"] == "Side"
    assert side_cam["is_available"] is True
    assert side_cam["snapshot_count"] == 2
    assert side_cam["compare_snapshot"] is None
    assert side_cam["compare_days_apart"] is None
    assert side_cam["has_timelapse"] is True
    assert side_cam["timelapse_url"] == f"/api/kraut_control/snapshots/{entry.entry_id}/{side_tl}"
    assert side_cam["timelapse_generate_url"] is None

    assert unknown_cam["entity_id"] == "camera.unknown_cam"
    assert unknown_cam["label"] == "Unknown Cam"
    assert unknown_cam["is_available"] is False
    assert unknown_cam["snapshot_count"] == 0
    assert unknown_cam["last_captured_at"] is None
    assert unknown_cam["has_timelapse"] is False
    assert unknown_cam["timelapse_url"] is None
    assert unknown_cam["timelapse_generate_url"] is None

    assert missing_cam["entity_id"] == "camera.missing_cam"
    assert missing_cam["label"] == "camera.missing_cam"
    assert missing_cam["is_available"] is False

    # Disabling CONF_CAMERA_TIMELAPSE_GIF keeps existing timelapse_url but suppresses generate URL.
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_CAMERA_TIMELAPSE_GIF: False},
    )
    await hass.async_block_till_done()
    coord_after = entry.runtime_data.coordinator
    coord_after.stored_state.current_run_journal = [
        _make_journal_snapshot(
            entry_id="tl-1",
            captured_at=now,
            file_path="snapshots/norm_tent/run_001/tl1.jpg",
            camera_id="camera.top_cam",
        ),
        _make_journal_snapshot(
            entry_id="tl-2",
            captured_at=now - timedelta(days=1),
            file_path="snapshots/norm_tent/run_001/tl2.jpg",
            camera_id="camera.top_cam",
        ),
    ]
    tl_disabled_payload = build_camera_overview_response(
        hass,
        growbox="Norm Tent",
        active_timelapse_rel_paths={primary_tl},
    )
    assert_matches_typeddict(tl_disabled_payload, CameraOverviewPayload, label="tl_disabled")
    assert tl_disabled_payload["timelapse_enabled"] is False
    assert tl_disabled_payload["cameras"][0]["has_timelapse"] is True
    assert tl_disabled_payload["cameras"][0]["timelapse_url"] is not None
    assert tl_disabled_payload["cameras"][0]["timelapse_generate_url"] is None
