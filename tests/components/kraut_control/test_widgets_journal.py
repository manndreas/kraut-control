"""Comprehensive unit and integration tests for ``frontend/widgets/journal.py``."""

from __future__ import annotations

import json
import math
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from typing import Literal, cast
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.cameras import ConfiguredCamera
from custom_components.kraut_control.coercion import strict_finite_float as _finite_float
from custom_components.kraut_control.const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_GENETICS_TYPE,
    CONF_LEAK_SENSOR,
    CONF_TENT_CAMERAS,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_SNAPSHOT,
    JOURNAL_TAG_TRAINING,
)
from custom_components.kraut_control.engine import (
    ControllerStatus,
    GrowthPhase,
    OperatingMode,
)
from custom_components.kraut_control.frontend.schemas import (
    JournalAiMetadata,
    JournalPayload,
    JournalPhaseSegment,
    JournalSnapshotItem,
    JournalTimelineItem,
    JournalTrichomeReading,
)
from custom_components.kraut_control.frontend.widgets import journal as journal_widget
from custom_components.kraut_control.frontend.widgets.common import _normalize_timelapse_paths
from custom_components.kraut_control.frontend.widgets.journal import (
    _archived_run_media_counts,
    _clamp_optional_stability,
    _harvest_slot_preference,
    _normalize_archived_timelapse_map,
    _normalize_camera_id,
    _normalize_media_source,
    _primary_timelapse_eligible_count,
    _resolve_primary_tag_and_icon,
    _serialize_ai_metadata,
    _serialize_phases,
    _serialize_snapshot_item,
    _serialize_timeline_items,
    _serialize_trichome_reading,
    _snapshot_api_url,
    build_journal_response,
    resolve_active_timelapse_rel_paths,
)
from custom_components.kraut_control.persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    TrichomeReading,
)
from custom_components.kraut_control.runs.snapshots import (
    ProjectedRunMedia,
    timelapse_rel_path_for_run,
    unique_run_media,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry


def _assert_strict_json_payload(payload: object) -> None:
    """Ensure a serialized payload is strictly JSON-encodable with no NaN/Inf values."""
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded


def _make_projected(
    *,
    entry_id: str = "e-1",
    captured_at: datetime,
    file_path: str = "snapshots/tent/run_001/day010.jpg",
    run_day: int = 10,
    phase: str = "early_flower",
    phase_day: int = 3,
    source: str = "camera",
    camera_id: str | None = "camera.tent_top",
    camera_label: str | None = "Top View",
    slot_key: str | None = "2026-05-20:solar_noon",
    text: str = "",
    tags: tuple[str, ...] = (JOURNAL_TAG_SNAPSHOT,),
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
        source=source,
        camera_id=camera_id,
        camera_label=camera_label,
        slot_key=slot_key,
        exclude_from_timelapse=exclude_from_timelapse,
        starred=starred,
        text=text,
        tags=tags,
        canopy_temp_c=canopy_temp_c,
        canopy_rh_pct=canopy_rh_pct,
        leaf_vpd_kpa=leaf_vpd_kpa,
    )


def _make_journal_photo(
    *,
    entry_id: str,
    captured_at: datetime,
    file_path: str,
    run_day: int = 10,
    phase: str = "early_flower",
    phase_day: int = 3,
    source: Literal["camera", "upload"] = "camera",
    camera_id: str | None = "camera.tent_top",
    camera_label: str | None = "Top View",
    slot_key: str | None = "manual",
    text: str = "",
    tags: tuple[str, ...] = (JOURNAL_TAG_SNAPSHOT,),
    starred: bool = False,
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
        tags=tags,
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
                slot_key=slot_key,
                exclude_from_timelapse=exclude_from_timelapse,
            ),
        ),
    )


def test_pure_normalization_url_and_icon_helpers() -> None:
    """Verify camera ID, finite float, stability, source, harvest slot, URL, and tag helpers."""
    assert _normalize_camera_id(None) is None
    assert _normalize_camera_id("") is None
    assert _normalize_camera_id("   \t ") is None
    assert _normalize_camera_id(123) is None
    assert _normalize_camera_id("  Camera.Tent_Top  ") == "camera.tent_top"

    assert _finite_float(24.5) == 24.5
    assert _finite_float(24) == 24.0
    neg_zero = _finite_float(-0.0)
    assert neg_zero == 0.0 and neg_zero is not None and math.copysign(1.0, neg_zero) == 1.0
    for bad in (None, float("nan"), float("inf"), float("-inf"), True, False, 10**400, "24.5"):
        assert _finite_float(bad) is None

    assert _clamp_optional_stability(None) is None
    assert _clamp_optional_stability(float("nan")) is None
    assert _clamp_optional_stability(float("inf")) is None
    assert _clamp_optional_stability(True) is None
    assert _clamp_optional_stability(10**400) is None
    assert _clamp_optional_stability(-5.0) == 0.0
    stab_zero = _clamp_optional_stability(-0.0)
    assert stab_zero == 0.0 and stab_zero is not None and math.copysign(1.0, stab_zero) == 1.0
    assert _clamp_optional_stability(150.0) == 100.0
    assert _clamp_optional_stability(88.456) == 88.46

    assert _normalize_media_source("upload") == "upload"
    assert _normalize_media_source("  UPLOAD  ") == "upload"
    assert _normalize_media_source("camera") == "camera"
    assert _normalize_media_source("  ") == "camera"
    assert _normalize_media_source(None) == "camera"
    assert _normalize_media_source("unexpected") == "camera"

    assert _harvest_slot_preference("end_of_dark_period") == "end_of_dark_period"
    assert _harvest_slot_preference("  END_OF_DARK_PERIOD  ") == "end_of_dark_period"
    assert _harvest_slot_preference("any_time") == "any_time"
    assert _harvest_slot_preference("   ") == "any_time"
    assert _harvest_slot_preference(None) == "any_time"
    assert _harvest_slot_preference("unexpected") == "any_time"

    assert _normalize_timelapse_paths(None) == frozenset()
    assert _normalize_timelapse_paths(()) == frozenset()
    assert _normalize_timelapse_paths(
        ["  snapshots/t/r/timelapse.gif  ", "", "   ", "snapshots/t/r/timelapse.gif"]
    ) == frozenset({"snapshots/t/r/timelapse.gif"})

    assert _normalize_archived_timelapse_map(
        [
            ("  Camera.Top  ", "  snapshots/t/r1/timelapse.gif  "),
            ("   ", "snapshots/t/r1/ignored.gif"),
            ("camera.blank", "   "),
        ]
    ) == {"camera.top": "snapshots/t/r1/timelapse.gif"}

    assert _snapshot_api_url("e1", None) is None
    assert _snapshot_api_url("e1", "") is None
    assert _snapshot_api_url("e1", "   ") is None
    assert _snapshot_api_url("e1", "///") is None
    assert _snapshot_api_url("e1", "/   ") is None
    assert _snapshot_api_url("", "snapshots/a.jpg") is None
    assert _snapshot_api_url("   ", "snapshots/a.jpg") is None
    assert (
        _snapshot_api_url("  e1  ", "  ///snapshots/a.jpg  ")
        == "/api/kraut_control/snapshots/e1/snapshots/a.jpg"
    )

    assert _resolve_primary_tag_and_icon(["custom", "TRAINING"], has_media=False) == (
        JOURNAL_TAG_TRAINING,
        "mdi:content-cut",
    )
    assert _resolve_primary_tag_and_icon(["custom"], has_media=True) == ("", "mdi:camera-outline")
    assert _resolve_primary_tag_and_icon(["custom"], has_media=False) == (
        "",
        "mdi:note-text-outline",
    )
    assert _resolve_primary_tag_and_icon([], has_media=False) == ("", "mdi:note-text-outline")


def test_serialize_snapshot_item_sanitizes_timestamps_strings_and_non_finite_climate() -> None:
    """Snapshot serialization normalizes UTC timestamps, opt_str fields, and non-finite floats."""
    naive_ts = datetime(2026, 5, 20, 12, 0, 0)
    rec = _make_projected(
        entry_id="  entry-42  ",
        captured_at=naive_ts,
        file_path="  snapshots/tent/run_001/d42.jpg  ",
        run_day=0,
        phase="  early_flower  ",
        phase_day=-2,
        source="  UPLOAD  ",
        slot_key="   ",
        camera_id="  Camera.Tent_Top  ",
        camera_label="  Canopy Cam  ",
        text="   \n\t  ",
        tags=("  snapshot  ", "   ", "custom"),
        starred=True,
        exclude_from_timelapse=True,
        canopy_temp_c=float("nan"),
        canopy_rh_pct=float("inf"),
        leaf_vpd_kpa=float("-inf"),
    )
    serialized = _serialize_snapshot_item("cfg-entry-1", rec, lang="de")
    assert_matches_typeddict(serialized, JournalSnapshotItem, label="sanitized_snapshot")
    _assert_strict_json_payload(serialized)
    assert serialized["entry_id"] == "entry-42"
    assert serialized["captured_at"] == "2026-05-20T12:00:00+00:00"
    assert serialized["file_path"] == "snapshots/tent/run_001/d42.jpg"
    assert serialized["image_url"] == (
        "/api/kraut_control/snapshots/cfg-entry-1/snapshots/tent/run_001/d42.jpg"
    )
    assert serialized["source"] == "upload"
    assert serialized["run_day"] == 1
    assert serialized["phase"] == "early_flower"
    assert serialized["phase_label"] != "early_flower"
    assert serialized["phase_day"] == 1
    assert serialized["slot_key"] is None
    assert serialized["canopy_temp_c"] is None
    assert serialized["canopy_rh_pct"] is None
    assert serialized["leaf_vpd_kpa"] is None
    assert serialized["camera_id"] == "camera.tent_top"
    assert serialized["camera_label"] == "Canopy Cam"
    assert serialized["note"] is None
    assert serialized["tags"] == ["snapshot", "custom"]
    assert serialized["starred"] is True
    assert serialized["exclude_from_timelapse"] is True

    plus_two = timezone(timedelta(hours=2))
    offset_rec = _make_projected(
        entry_id="   ",
        captured_at=datetime(2026, 5, 20, 14, 30, 0, tzinfo=plus_two),
        file_path="   ",
        run_day=12,
        phase="   ",
        phase_day=4,
        source="camera",
        slot_key="  manual  ",
        camera_id="   ",
        camera_label="   ",
        text="  Dense trichomes  ",
        canopy_temp_c=-0.0,
        canopy_rh_pct=52.5,
        leaf_vpd_kpa=1.15,
    )
    serialized_offset = _serialize_snapshot_item("cfg-entry-1", offset_rec, lang="en")
    assert_matches_typeddict(serialized_offset, JournalSnapshotItem, label="offset_snapshot")
    _assert_strict_json_payload(serialized_offset)
    assert serialized_offset["entry_id"] == ""
    assert serialized_offset["captured_at"] == "2026-05-20T12:30:00+00:00"
    assert serialized_offset["file_path"] == ""
    assert serialized_offset["image_url"] is None
    assert serialized_offset["source"] == "camera"
    assert serialized_offset["phase"] == ""
    assert serialized_offset["phase_label"] == ""
    assert serialized_offset["slot_key"] == "manual"
    assert serialized_offset["canopy_temp_c"] == 0.0
    assert serialized_offset["canopy_temp_c"] is not None
    assert math.copysign(1.0, serialized_offset["canopy_temp_c"]) == 1.0
    assert serialized_offset["camera_id"] is None
    assert serialized_offset["camera_label"] is None
    assert serialized_offset["note"] == "Dense trichomes"


def test_serialize_ai_metadata_trichome_and_timeline_sanitization() -> None:
    """Timeline serialization handles AI metadata, trichomes, mixed timestamps, and bad floats."""
    full_ai = _serialize_ai_metadata(
        AiJournalMetadata(
            ai_task_entity="  ai_task.demo  ",
            language="  de  ",
            focus="  climate  ",
            included_sections=("  climate  ", "   ", "light"),
            camera_attached=True,
            user_photos_attached=2,
            turn_count=3,
        )
    )
    assert_matches_typeddict(full_ai, JournalAiMetadata, label="full_ai")
    assert full_ai == {
        "source": "ai",
        "camera_attached": True,
        "user_photos_attached": 2,
        "turn_count": 3,
        "ai_task_entity": "ai_task.demo",
        "language": "de",
        "focus": "climate",
        "included_sections": ["climate", "light"],
    }

    minimal_ai = _serialize_ai_metadata(
        AiJournalMetadata(
            ai_task_entity="   ",
            language="   ",
            focus=None,
            included_sections=("   ", ""),
            camera_attached=False,
            user_photos_attached=-4,
            turn_count=0,
        )
    )
    assert_matches_typeddict(minimal_ai, JournalAiMetadata, label="minimal_ai")
    assert minimal_ai == {
        "source": "ai",
        "camera_attached": False,
        "user_photos_attached": 0,
        "turn_count": 1,
    }

    valid_tri = _serialize_trichome_reading(
        TrichomeReading(clear_pct=10, cloudy_pct=75, amber_pct=15)
    )
    assert valid_tri is not None
    assert_matches_typeddict(valid_tri, JournalTrichomeReading, label="valid_trichome")
    assert valid_tri == {"clear_pct": 10, "cloudy_pct": 75, "amber_pct": 15}

    clamped_tri = _serialize_trichome_reading(
        TrichomeReading(clear_pct=150, cloudy_pct=-10, amber_pct=0)
    )
    assert clamped_tri == {"clear_pct": 100, "cloudy_pct": 0, "amber_pct": 0}

    for bad_tri in (
        TrichomeReading(clear_pct=cast(int, float("nan")), cloudy_pct=50, amber_pct=50),
        TrichomeReading(clear_pct=50, cloudy_pct=cast(int, float("inf")), amber_pct=50),
        TrichomeReading(clear_pct=50, cloudy_pct=50, amber_pct=cast(int, float("-inf"))),
        TrichomeReading(clear_pct=cast(int, True), cloudy_pct=50, amber_pct=50),
        TrichomeReading(clear_pct=10**400, cloudy_pct=50, amber_pct=50),
    ):
        assert _serialize_trichome_reading(bad_tri) is None

    # Build timeline entries with mixed naive/offset timestamps (bypassing __post_init__ for naive).
    plus_two = timezone(timedelta(hours=2))
    older_offset = RunJournalEntry(
        entry_id="  e-older  ",
        timestamp_utc=datetime(2026, 5, 20, 13, 0, tzinfo=plus_two),  # 11:00 UTC
        run_day=0,
        phase="  early_flower  ",
        phase_day=-1,
        tags=("training", "CustomTag"),
        title="  LST tie-down  ",
        content="  Detailed steps  ",
        starred=True,
        ai_metadata=AiJournalMetadata(ai_task_entity="ai_task.demo", turn_count=2),
        trichome_reading=TrichomeReading(clear_pct=20, cloudy_pct=60, amber_pct=20),
        canopy_temp_c=float("nan"),
        canopy_rh_pct=float("inf"),
        leaf_vpd_kpa=-0.0,
        media=(
            JournalMedia(
                file_path="snapshots/t/r1/a.jpg",
                captured_at=datetime(2026, 5, 20, 13, 5, tzinfo=plus_two),
                source="upload",
                camera_id="  Camera.Top  ",
                camera_label="   ",
                slot_key="   ",
                exclude_from_timelapse=True,
            ),
        ),
    )
    newer_naive = RunJournalEntry(
        entry_id="   ",
        timestamp_utc=datetime(2026, 5, 20, 12, 0, tzinfo=UTC),
        run_day=5,
        phase="early_flower",
        phase_day=2,
        tags=(JOURNAL_TAG_NOTE,),
        title="   ",
        content="   ",
        trichome_reading=TrichomeReading(
            clear_pct=cast(int, float("nan")), cloudy_pct=50, amber_pct=50
        ),
    )
    object.__setattr__(newer_naive, "timestamp_utc", datetime(2026, 5, 20, 12, 0))

    items = _serialize_timeline_items(
        entry_id="cfg-1",
        journal=[older_offset, newer_naive],
        lang="en",
        labels={
            "cat_training": "Training",
            "cat_CustomTag": "Custom Display",
            "cat_note": "   ",
        },
    )
    assert len(items) == 2
    for item in items:
        assert_matches_typeddict(item, JournalTimelineItem, label="timeline_item")
    _assert_strict_json_payload(items)

    first, second = items[0], items[1]
    assert first["entry_id"] == ""
    assert first["timestamp_utc"] == "2026-05-20T12:00:00+00:00"
    assert first["content"] == ""
    assert first["tag_labels"] == [JOURNAL_TAG_NOTE]
    assert "title" not in first
    assert "ai_metadata" not in first
    assert "trichome_reading" not in first

    assert second["entry_id"] == "e-older"
    assert second["id"] == "e-older"
    assert second["timestamp_utc"] == "2026-05-20T11:00:00+00:00"
    assert second["run_day"] == 1
    assert second["phase"] == "early_flower"
    assert second["phase_day"] == 1
    assert second["title"] == "LST tie-down"
    assert second["content"] == "Detailed steps"
    assert second["tag_labels"] == ["Training", "Custom Display"]
    assert second["primary_tag"] == JOURNAL_TAG_TRAINING
    assert second["canopy_temp_c"] is None
    assert second["canopy_rh_pct"] is None
    assert second["leaf_vpd_kpa"] == 0.0
    assert second["leaf_vpd_kpa"] is not None
    assert math.copysign(1.0, second["leaf_vpd_kpa"]) == 1.0
    assert second["ai_metadata"] == {
        "source": "ai",
        "camera_attached": False,
        "user_photos_attached": 0,
        "turn_count": 2,
        "ai_task_entity": "ai_task.demo",
    }
    assert second["trichome_reading"] == {"clear_pct": 20, "cloudy_pct": 60, "amber_pct": 20}
    assert len(second["media"]) == 1
    media0 = second["media"][0]
    assert media0["captured_at"] == "2026-05-20T11:05:00+00:00"
    assert media0["source"] == "upload"
    assert media0["camera_id"] == "camera.top"
    assert media0["camera_label"] is None
    assert media0["slot_key"] is None
    assert media0["exclude_from_timelapse"] is True


def test_serialize_phases_sanitizes_timestamps_durations_and_recipe_names() -> None:
    """Phase segment serialization normalizes UTC bounds, durations, and recipe names."""
    plus_two = timezone(timedelta(hours=2))
    ph_closed = PhaseRecord(
        phase="  early_veg  ",
        started_at=datetime(2026, 5, 1, 14, 0, tzinfo=plus_two),
        ended_at=datetime(2026, 5, 15, 14, 0, tzinfo=plus_two),
        duration_days=-3,
        custom_recipe_name="  My Custom Veg  ",
    )
    ph_active = PhaseRecord(
        phase="early_flower",
        started_at=datetime(2026, 5, 15, 12, 0),
        ended_at=None,
        duration_days=cast(int, True),
        custom_recipe_name="   ",
    )
    ph_overflow = PhaseRecord(
        phase="   ",
        started_at=datetime(2026, 5, 20, 12, 0, tzinfo=UTC),
        ended_at=None,
        duration_days=10**400,
        custom_recipe_name=None,
    )
    serialized = _serialize_phases([ph_closed, ph_active, ph_overflow], lang="de")
    for seg in serialized:
        assert_matches_typeddict(seg, JournalPhaseSegment, label="phase_segment")
    _assert_strict_json_payload(serialized)

    assert serialized[0]["phase"] == "early_veg"
    assert serialized[0]["phase_label"] != "early_veg"
    assert serialized[0]["started_at"] == "2026-05-01T12:00:00+00:00"
    assert serialized[0]["ended_at"] == "2026-05-15T12:00:00+00:00"
    assert serialized[0]["duration_days"] == 0
    assert serialized[0]["custom_recipe_name"] == "My Custom Veg"

    assert serialized[1]["started_at"] == "2026-05-15T12:00:00+00:00"
    assert serialized[1]["ended_at"] is None
    assert serialized[1]["duration_days"] is None
    assert serialized[1]["custom_recipe_name"] is None

    assert serialized[2]["phase"] == ""
    assert serialized[2]["phase_label"] == ""
    assert serialized[2]["duration_days"] is None


async def test_journal_not_found_blank_currency_and_no_camera_tent(hass: HomeAssistant) -> None:
    """Missing or camera-less growboxes emit valid JournalPayload and timelapse paths."""
    no_entries = build_journal_response(hass, language="en")
    assert_matches_typeddict(no_entries, JournalPayload, label="no_entries")
    _assert_strict_json_payload(no_entries)
    assert no_entries["found"] is False
    assert no_entries["runs"] == []
    assert no_entries["timeline"] == []
    assert no_entries["snapshots"] == []
    assert no_entries["empty_message"]
    assert resolve_active_timelapse_rel_paths(hass, growbox="Unknown") == ()

    missing_de = build_journal_response(hass, growbox="Ghost Tent", language="de")
    assert_matches_typeddict(missing_de, JournalPayload, label="missing_de")
    assert missing_de["found"] is False
    assert missing_de["language"] == "de"
    assert "Ghost Tent" in missing_de["empty_message"]

    hass.states.async_set("sensor.bare_j_t", "23.5")
    hass.states.async_set("sensor.bare_j_h", "55.0")
    entry = make_growbox_entry(
        name="Bare Journal Tent",
        temp_sensors=("sensor.bare_j_t",),
        humidity_sensors=("sensor.bare_j_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Blank HA currency falls back cleanly to "EUR".
    hass.config.currency = "   "
    payload = build_journal_response(hass, growbox="Bare Journal Tent", language="en")
    assert_matches_typeddict(payload, JournalPayload, label="bare_tent")
    _assert_strict_json_payload(payload)
    assert payload["found"] is True
    assert payload["has_camera"] is False
    assert payload["cameras"] == []
    assert payload["can_capture_snapshot_now"] is False
    assert payload["selected_run"]["currency"] == "EUR"
    assert payload["selected_run"]["has_timelapse"] is False
    assert payload["selected_run"]["timelapse_url"] is None
    assert payload["selected_run"]["timelapse_generate_url"] is None

    expected_primary_tl = timelapse_rel_path_for_run("Bare Journal Tent", "run-001")
    assert resolve_active_timelapse_rel_paths(hass, growbox="Bare Journal Tent") == (
        expected_primary_tl,
    )


@pytest.mark.parametrize(
    ("phase", "mode", "lights_on", "thermal_latch", "leak_state", "expected_can_capture"),
    [
        (GrowthPhase.EARLY_VEG, OperatingMode.AUTOPILOT, True, False, "off", True),
        (GrowthPhase.EARLY_VEG, OperatingMode.AUTOPILOT, False, False, "off", False),
        (GrowthPhase.EARLY_FLOWER, OperatingMode.AUTOPILOT, False, False, "off", False),
        (GrowthPhase.EARLY_FLOWER, OperatingMode.STANDBY, True, False, "off", False),
        (GrowthPhase.EARLY_FLOWER, OperatingMode.AUTOPILOT, True, True, "off", False),
        (GrowthPhase.EARLY_VEG, OperatingMode.AUTOPILOT, True, False, "on", False),
    ],
)
async def test_journal_cold_boot_and_dark_period_guard_parity(
    hass: HomeAssistant,
    phase: GrowthPhase,
    mode: OperatingMode,
    lights_on: bool,
    thermal_latch: bool,
    leak_state: str,
    expected_can_capture: bool,
) -> None:
    """Cold-boot (coord.data is None) preserves live dark-period and P0 capture gating."""
    hass.states.async_set("sensor.cb_j_t", "24.0")
    hass.states.async_set("sensor.cb_j_h", "55.0")
    hass.states.async_set("light.cb_j_lamp", "on" if lights_on else "off")
    hass.states.async_set("binary_sensor.cb_j_leak", leak_state)
    hass.states.async_set("camera.cb_j_top", "idle")

    entry = make_growbox_entry(
        name="Cold Boot Journal Tent",
        temp_sensors=("sensor.cb_j_t",),
        humidity_sensors=("sensor.cb_j_h",),
        grow_light="light.cb_j_lamp",
        initial_phase=phase.value,
        operating_mode=mode.value,
        options={
            CONF_LEAK_SENSOR: "binary_sensor.cb_j_leak",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.cb_j_top", "label": "Top"}],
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
        payload = build_journal_response(hass, growbox="Cold Boot Journal Tent")

    assert_matches_typeddict(payload, JournalPayload, label="cold_boot")
    _assert_strict_json_payload(payload)
    assert payload["found"] is True
    assert payload["is_lights_on"] is lights_on
    assert payload["can_capture_snapshot_now"] is expected_can_capture
    assert payload["dark_period_light_leak_guard"] is (phase is GrowthPhase.EARLY_FLOWER)


async def test_journal_p0_emergency_and_whitespace_block_key_parity(hass: HomeAssistant) -> None:
    """P0 emergency status blocks capture while whitespace block key resolves cleanly."""
    hass.states.async_set("sensor.em_j_t", "24.0")
    hass.states.async_set("sensor.em_j_h", "55.0")
    hass.states.async_set("light.em_j_lamp", "on")
    hass.states.async_set("camera.em_j_top", "idle")

    entry = make_growbox_entry(
        name="Emergency Journal Tent",
        temp_sensors=("sensor.em_j_t",),
        humidity_sensors=("sensor.em_j_h",),
        grow_light="light.em_j_lamp",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.em_j_top", "label": "Top"}]},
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
        blocked = build_journal_response(hass, growbox="Emergency Journal Tent")
    assert_matches_typeddict(blocked, JournalPayload, label="emergency_blocked")
    assert blocked["can_capture_snapshot_now"] is False

    with (
        patch.object(coord, "camera_capture_block_key", return_value="   "),
        patch.object(coord, "is_currently_lights_on", return_value=True),
    ):
        allowed = build_journal_response(hass, growbox="Emergency Journal Tent")
    assert_matches_typeddict(allowed, JournalPayload, label="whitespace_block_key")
    assert allowed["can_capture_snapshot_now"] is True


async def test_active_run_sanitizes_genetics_numerics_and_timestamps(hass: HomeAssistant) -> None:
    """Active run summary sanitizes blank genetics, non-finite energy/yield, and offset dates."""
    hass.states.async_set("sensor.act_t", "24.0")
    hass.states.async_set("sensor.act_h", "55.0")
    entry = make_growbox_entry(
        name="Active Sanitize Tent",
        temp_sensors=("sensor.act_t",),
        humidity_sensors=("sensor.act_h",),
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # 1) Blank metadata genetics + None entry genetics falls back to "photoperiod" (not "None").
    hass.config_entries.async_update_entry(
        entry,
        data={**dict(entry.data), CONF_GENETICS_TYPE: None},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    plus_two = timezone(timedelta(hours=2))
    coord.stored_state.run_counter = 0
    coord.stored_state.completed_flower_days = 10**400
    coord.stored_state.current_run_metadata = RunMetadata(
        run_name="   ",
        cultivar="  Northern Lights  ",
        breeder="   ",
        genetics_type="   ",
        plant_count=0,
        substrate_note="   ",
        dry_yield_grams=float("nan"),
        expected_harvest_day=10**400,
        harvest_slot_preference="  END_OF_DARK_PERIOD  ",
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=datetime(2026, 6, 1, 0, 30, tzinfo=plus_two),  # 2026-05-31T22:30Z
        run_stability_hours=0.0,
        run_stability_sum_hours=0.0,
        stability_score_ema=float("nan"),
        energy=replace(
            coord.stored_state.counters.energy,
            energy_kwh_current_run=float("nan"),
        ),
    )

    resp = build_journal_response(hass, growbox="Active Sanitize Tent", language="en")
    assert_matches_typeddict(resp, JournalPayload, label="active_corrupted")
    _assert_strict_json_payload(resp)
    run = resp["selected_run"]
    assert run["genetics_type"] == "photoperiod"
    assert run["run_name"] is None
    assert run["cultivar"] == "Northern Lights"
    assert run["display_name"] == "Northern Lights · May 2026"
    assert run["breeder"] is None
    assert run["plant_count"] is None
    assert run["substrate_note"] is None
    assert run["dry_yield_grams"] is None
    assert run["yield_grams_per_kwh"] is None
    assert run["expected_harvest_day"] is None
    assert run["harvest_slot_preference"] == "end_of_dark_period"
    assert run["started_at"] == "2026-05-31T22:30:00+00:00"
    assert run["total_energy_kwh"] == 0.0
    assert math.copysign(1.0, run["total_energy_kwh"]) == 1.0
    assert run["average_stability_score"] == 100.0

    # 2) Valid autoflower genetics, positive yield/energy, and started_at=None.
    coord.stored_state.completed_flower_days = 0
    coord.stored_state.current_run_metadata = RunMetadata(
        run_name="  Spring Batch  ",
        genetics_type="  autoflower  ",
        breeder="  SeedCo  ",
        plant_count=3,
        substrate_note="  Coco/Perlite  ",
        dry_yield_grams=150.0,
        expected_harvest_day=75,
        harvest_slot_preference="any_time",
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=None,
        energy=replace(coord.stored_state.counters.energy, energy_kwh_current_run=100.0),
    )
    resp_ok = build_journal_response(hass, growbox="Active Sanitize Tent", language="en")
    assert_matches_typeddict(resp_ok, JournalPayload, label="active_valid")
    _assert_strict_json_payload(resp_ok)
    run_ok = resp_ok["selected_run"]
    assert run_ok["genetics_type"] == "autoflower"
    assert run_ok["run_name"] == "Spring Batch"
    assert run_ok["display_name"] == "Spring Batch"
    assert run_ok["breeder"] == "SeedCo"
    assert run_ok["plant_count"] == 3
    assert run_ok["substrate_note"] == "Coco/Perlite"
    assert run_ok["dry_yield_grams"] == 150.0
    assert run_ok["yield_grams_per_kwh"] == 1.5
    assert run_ok["expected_harvest_day"] == 75
    assert run_ok["harvest_slot_preference"] == "any_time"
    assert run_ok["started_at"] is None
    assert run_ok["total_energy_kwh"] == 100.0


async def test_archived_run_selection_post_harvest_and_corrupted_numerics(
    hass: HomeAssistant,
) -> None:
    """Archived selection handles shared post-harvest IDs, duplicates, and non-finite numerics."""
    hass.states.async_set("sensor.arch_t", "24.0")
    hass.states.async_set("sensor.arch_h", "55.0")
    hass.states.async_set("camera.arch_top", "idle")
    entry = make_growbox_entry(
        name="Archive Sanitize Tent",
        temp_sensors=("sensor.arch_t",),
        humidity_sensors=("sensor.arch_h",),
        initial_phase=GrowthPhase.DRYING.value,
        options={
            CONF_CAMERA_TIMELAPSE_GIF: True,
            CONF_TENT_CAMERAS: [{"entity_id": "camera.arch_top", "label": "Top"}],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    plus_two = timezone(timedelta(hours=2))

    # Older archived run with blank run_id, corrupted non-finite numerics, and whitespace timelapse.
    arch_corrupted = LastRunSummary(
        run_id="   ",
        run_number=0,
        started_at=None,
        finished_at=datetime(2026, 4, 1, 14, 0, tzinfo=plus_two),
        total_days=-5,
        flower_days=cast(int, True),
        total_energy_kwh=float("nan"),
        average_stability_score=float("inf"),
        currency="   ",
        notes="   ",
        metadata=RunMetadata(
            run_name="   ",
            cultivar="   ",
            breeder="   ",
            genetics_type="   ",
            plant_count=-2,
            substrate_note="   ",
            dry_yield_grams=float("inf"),
            expected_harvest_day=10,
            harvest_slot_preference="unknown",
        ),
        timelapse_paths=(("camera.arch_top", "   "), ("primary", "///")),
    )
    # Older duplicate of run-001 (should be superseded by newer run-001 when selecting "run-001").
    arch_old_dup = LastRunSummary(
        run_id="run-001",
        run_number=1,
        started_at=now - timedelta(days=120),
        finished_at=now - timedelta(days=60),
        total_days=60,
        flower_days=40,
        total_energy_kwh=-0.0,
        average_stability_score=-5.0,
        currency="USD",
        notes="Older duplicate",
    )
    # Newer post-harvest run-001 sharing ID with active run-001, mixed-case timelapse map key.
    arch_post_harvest = LastRunSummary(
        run_id="  run-001  ",
        run_number=1,
        started_at=datetime(2026, 5, 1, 14, 0, tzinfo=plus_two),
        finished_at=now,
        total_days=45,
        flower_days=30,
        total_energy_kwh=120.0,
        average_stability_score=150.0,
        currency="  CHF  ",
        notes="  Smooth finish  ",
        metadata=RunMetadata(
            run_name="  Summer Run  ",
            genetics_type="  photoperiod  ",
            cultivar="  Skunk  ",
            breeder="  BreederX  ",
            plant_count=2,
            substrate_note="  Living soil  ",
            dry_yield_grams=180.0,
            expected_harvest_day=63,
            harvest_slot_preference="end_of_dark_period",
        ),
        timelapse_paths=(
            ("Camera.Arch_Top", "snapshots/archive_sanitize_tent/run_001/timelapse.gif"),
        ),
        phase_history=(
            PhaseRecord(
                phase="early_flower",
                started_at=now - timedelta(days=30),
                ended_at=now,
                duration_days=30,
            ),
        ),
        journal=(
            _make_journal_photo(
                entry_id="a1",
                captured_at=now - timedelta(days=2),
                file_path="snapshots/archive_sanitize_tent/run_001/a1.jpg",
                camera_id="camera.arch_top",
            ),
            _make_journal_photo(
                entry_id="a2",
                captured_at=now - timedelta(days=1),
                file_path="snapshots/archive_sanitize_tent/run_001/a2.jpg",
                camera_id="camera.arch_top",
            ),
        ),
    )
    coord.stored_state.run_history = [arch_corrupted, arch_old_dup, arch_post_harvest]

    # Selecting "current" or unknown ID resolves active run; "RUN-001" selects newest archived run-001.
    resp_active = build_journal_response(
        hass, growbox="Archive Sanitize Tent", run_id="unknown-run-id", language="en"
    )
    assert_matches_typeddict(resp_active, JournalPayload, label="unknown_selector_fallback")
    _assert_strict_json_payload(resp_active)
    assert resp_active["selected_run"]["status"] == "active"
    assert len(resp_active["runs"]) == 4

    # Inspect the corrupted archived summary (last in reversed archived list).
    corrupted_summary = resp_active["runs"][-1]
    assert corrupted_summary["run_id"] == "run-001"
    assert corrupted_summary["total_days"] == 0
    assert corrupted_summary["flower_days"] == 0
    assert corrupted_summary["total_energy_kwh"] == 0.0
    assert math.copysign(1.0, corrupted_summary["total_energy_kwh"]) == 1.0
    assert corrupted_summary["average_stability_score"] is None
    assert corrupted_summary["dry_yield_grams"] is None
    assert corrupted_summary["yield_grams_per_kwh"] is None
    assert corrupted_summary["plant_count"] is None
    assert corrupted_summary["expected_harvest_day"] is None
    assert corrupted_summary["genetics_type"] is None
    assert corrupted_summary["notes"] is None
    assert corrupted_summary["has_timelapse"] is False
    assert corrupted_summary["timelapse_url"] is None
    assert corrupted_summary["started_at"] is None
    assert corrupted_summary["finished_at"] == "2026-04-01T12:00:00+00:00"

    dup_summary = resp_active["runs"][2]
    assert dup_summary["total_energy_kwh"] == 0.0
    assert math.copysign(1.0, dup_summary["total_energy_kwh"]) == 1.0
    assert dup_summary["average_stability_score"] == 0.0
    assert dup_summary["currency"] == "USD"

    resp_archived = build_journal_response(
        hass, growbox="Archive Sanitize Tent", run_id="  RUN-001  ", language="en"
    )
    assert_matches_typeddict(resp_archived, JournalPayload, label="selected_archived")
    _assert_strict_json_payload(resp_archived)
    sel = resp_archived["selected_run"]
    assert sel["status"] == "completed"
    assert sel["run_id"] == "run-001"
    assert sel["run_name"] == "Summer Run"
    assert sel["genetics_type"] == "photoperiod"
    assert sel["currency"] == "CHF"
    assert sel["notes"] == "Smooth finish"
    assert sel["dry_yield_grams"] == 180.0
    assert sel["yield_grams_per_kwh"] == 1.5
    assert sel["average_stability_score"] == 100.0
    assert sel["started_at"] == "2026-05-01T12:00:00+00:00"
    assert sel["has_timelapse"] is True
    assert sel["timelapse_url"] == (
        f"/api/kraut_control/snapshots/{entry.entry_id}/snapshots/archive_sanitize_tent/run_001/timelapse.gif"
    )
    assert sel["timelapse_generate_url"] == sel["timelapse_url"]
    assert len(resp_archived["phases"]) == 1
    assert len(resp_archived["snapshots"]) == 2
    assert len(resp_archived["cameras"]) == 1
    assert resp_archived["cameras"][0]["has_timelapse"] is True
    assert resp_archived["cameras"][0]["timelapse_url"] == sel["timelapse_url"]
    assert resp_archived["cameras"][0]["timelapse_generate_url"] == sel["timelapse_url"]


async def test_camera_bucket_merging_historical_cameras_and_timelapse_gating(
    hass: HomeAssistant,
) -> None:
    """Mixed-case/blank camera IDs merge cleanly; retired & legacy cameras stay accurate."""
    hass.states.async_set("sensor.mc_t", "24.0")
    hass.states.async_set("sensor.mc_h", "55.0")
    hass.states.async_set("camera.top_cam", "idle", {"friendly_name": "Top Friendly"})
    hass.states.async_set("camera.side_cam", "idle", {"friendly_name": "Side Friendly"})
    hass.states.async_set("camera.retired_friendly", "idle", {"friendly_name": "Retired Friendly"})

    entry = make_growbox_entry(
        name="MultiCam Journal Tent",
        temp_sensors=("sensor.mc_t",),
        humidity_sensors=("sensor.mc_h",),
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        options={
            CONF_CAMERA_TIMELAPSE_GIF: True,
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.top_cam", "label": "Primary Top"},
                {"entity_id": "camera.side_cam", "label": "Side View"},
            ],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    coord.stored_state.current_run_journal = [
        # Mixed-case & whitespace camera IDs merge into primary camera.top_cam (2 eligible frames).
        _make_journal_photo(
            entry_id="top-1",
            captured_at=now - timedelta(days=3),
            file_path="snapshots/multicam_journal_tent/run_001/top1.jpg",
            camera_id="  Camera.Top_Cam  ",
            camera_label="Old Top Label",
        ),
        _make_journal_photo(
            entry_id="top-blank-cam",
            captured_at=now - timedelta(days=2),
            file_path="snapshots/multicam_journal_tent/run_001/top2.jpg",
            camera_id="   ",
            camera_label=None,
        ),
        # Uppercase camera.side_cam merges into configured camera.side_cam (2 eligible frames).
        _make_journal_photo(
            entry_id="side-1",
            captured_at=now - timedelta(days=2),
            file_path="snapshots/multicam_journal_tent/run_001/side1.jpg",
            camera_id="CAMERA.SIDE_CAM",
            camera_label="Side Upper",
        ),
        _make_journal_photo(
            entry_id="side-2",
            captured_at=now - timedelta(days=1),
            file_path="snapshots/multicam_journal_tent/run_001/side2.jpg",
            camera_id="camera.side_cam",
            camera_label="Side Lower",
        ),
        # Retired camera with first bucket label=None and second bucket label="Retired Named"
        # (exercises label adoption when merging duplicate mixed-case historical buckets).
        _make_journal_photo(
            entry_id="ret-1",
            captured_at=now - timedelta(hours=4),
            file_path="snapshots/multicam_journal_tent/run_001/ret1.jpg",
            camera_id="camera.retired_named",
            camera_label=None,
        ),
        _make_journal_photo(
            entry_id="ret-2",
            captured_at=now - timedelta(hours=3),
            file_path="snapshots/multicam_journal_tent/run_001/ret2.jpg",
            camera_id="CAMERA.RETIRED_NAMED",
            camera_label="  Retired Named  ",
        ),
        # Retired camera with no stored label falls back to HA friendly_name.
        _make_journal_photo(
            entry_id="ret-3",
            captured_at=now - timedelta(hours=2),
            file_path="snapshots/multicam_journal_tent/run_001/ret3.jpg",
            camera_id="camera.retired_friendly",
            camera_label="   ",
        ),
        # User upload appears in snapshots but NOT in camera counts or timelapse paths.
        _make_journal_photo(
            entry_id="upload-1",
            captured_at=now - timedelta(hours=1),
            file_path="snapshots/multicam_journal_tent/run_001/up1.jpg",
            source="upload",
            camera_id=None,
            camera_label=None,
            exclude_from_timelapse=True,
        ),
    ]

    primary_tl = timelapse_rel_path_for_run("MultiCam Journal Tent", "run-001")
    side_tl = timelapse_rel_path_for_run(
        "MultiCam Journal Tent", "run-001", camera_id="camera.side_cam", is_primary=False
    )
    retired_named_tl = timelapse_rel_path_for_run(
        "MultiCam Journal Tent", "run-001", camera_id="camera.retired_named", is_primary=False
    )
    retired_friendly_tl = timelapse_rel_path_for_run(
        "MultiCam Journal Tent", "run-001", camera_id="camera.retired_friendly", is_primary=False
    )

    assert resolve_active_timelapse_rel_paths(hass, growbox="MultiCam Journal Tent") == (
        primary_tl,
        side_tl,
        retired_named_tl,
        retired_friendly_tl,
    )

    payload = build_journal_response(
        hass,
        growbox="MultiCam Journal Tent",
        active_timelapse_rel_paths=(p for p in [f"  {primary_tl}  ", "   ", side_tl]),
    )
    assert_matches_typeddict(payload, JournalPayload, label="multicam_merged")
    _assert_strict_json_payload(payload)
    assert payload["selected_run"]["snapshot_count"] == 8
    assert payload["selected_run"]["has_timelapse"] is True
    assert payload["selected_run"]["timelapse_generate_url"] is not None

    cams = {c["entity_id"]: c for c in payload["cameras"]}
    assert list(cams) == [
        "camera.top_cam",
        "camera.side_cam",
        "camera.retired_named",
        "camera.retired_friendly",
    ]
    assert cams["camera.top_cam"]["label"] == "Primary Top"
    assert cams["camera.top_cam"]["snapshot_count"] == 2
    assert cams["camera.top_cam"]["has_timelapse"] is True
    assert cams["camera.top_cam"]["timelapse_generate_url"] is not None

    assert cams["camera.side_cam"]["snapshot_count"] == 2
    assert cams["camera.side_cam"]["has_timelapse"] is True
    assert cams["camera.side_cam"]["timelapse_generate_url"] is not None

    assert cams["camera.retired_named"]["label"] == "Retired Named"
    assert cams["camera.retired_named"]["snapshot_count"] == 2
    assert cams["camera.retired_named"]["has_timelapse"] is False
    assert cams["camera.retired_named"]["timelapse_generate_url"] is not None

    assert cams["camera.retired_friendly"]["label"] == "Retired Friendly"
    assert cams["camera.retired_friendly"]["snapshot_count"] == 1
    assert cams["camera.retired_friendly"]["has_timelapse"] is False
    assert cams["camera.retired_friendly"]["timelapse_generate_url"] is None

    # Disabling timelapse_gif keeps existing timelapse_url but suppresses generate URLs.
    hass.config_entries.async_update_entry(
        entry,
        options={**dict(entry.options), CONF_CAMERA_TIMELAPSE_GIF: False, CONF_TENT_CAMERAS: []},
    )
    await hass.async_block_till_done()
    coord_after = entry.runtime_data.coordinator
    # Legacy camera_id=None frames when no cameras are configured: skipped in cameras[] list,
    # while primary bucket still counts them for run-level eligibility when enabled.
    coord_after.stored_state.current_run_journal = [
        _make_journal_photo(
            entry_id="legacy-1",
            captured_at=now - timedelta(days=2),
            file_path="snapshots/multicam_journal_tent/run_001/l1.jpg",
            camera_id=None,
            camera_label=None,
        ),
        _make_journal_photo(
            entry_id="legacy-2",
            captured_at=now - timedelta(days=1),
            file_path="snapshots/multicam_journal_tent/run_001/l2.jpg",
            camera_id="   ",
            camera_label=None,
        ),
    ]
    no_cam_tl_off = build_journal_response(
        hass,
        growbox="MultiCam Journal Tent",
        active_timelapse_rel_paths={primary_tl},
    )
    assert_matches_typeddict(no_cam_tl_off, JournalPayload, label="legacy_nocam_tl_off")
    _assert_strict_json_payload(no_cam_tl_off)
    assert no_cam_tl_off["has_camera"] is False
    assert no_cam_tl_off["cameras"] == []
    assert no_cam_tl_off["selected_run"]["has_timelapse"] is True
    assert no_cam_tl_off["selected_run"]["timelapse_generate_url"] is None


async def test_archived_run_media_counts_cache_and_steady_state_unique_calls(
    hass: HomeAssistant,
) -> None:
    """Archived media counts hit LRU cache and active ticks scan unique_run_media only once."""
    hass.states.async_set("sensor.cache_t", "24.0")
    hass.states.async_set("sensor.cache_h", "55.0")
    entry = make_growbox_entry(
        name="Cache Journal Tent",
        temp_sensors=("sensor.cache_t",),
        humidity_sensors=("sensor.cache_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.cache_top", "label": "Top"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    coord.stored_state.current_run_journal = [
        _make_journal_photo(
            entry_id="cur-1",
            captured_at=now,
            file_path="snapshots/cache_journal_tent/run_001/c1.jpg",
            camera_id="camera.cache_top",
        )
    ]
    coord.stored_state.run_history = [
        LastRunSummary(
            run_id="run-000",
            run_number=0,
            finished_at=now - timedelta(days=5),
            total_days=30,
            flower_days=10,
            total_energy_kwh=25.0,
            journal=(
                _make_journal_photo(
                    entry_id="arch-1",
                    captured_at=now - timedelta(days=10),
                    file_path="snapshots/cache_journal_tent/run_000/a1.jpg",
                    camera_id="camera.cache_top",
                ),
                _make_journal_photo(
                    entry_id="arch-2",
                    captured_at=now - timedelta(days=9),
                    file_path="snapshots/cache_journal_tent/run_000/a2.jpg",
                    camera_id="camera.cache_top",
                ),
            ),
        )
    ]
    _archived_run_media_counts.cache_clear()

    warm = build_journal_response(hass, growbox="Cache Journal Tent", language="en")
    assert_matches_typeddict(warm, JournalPayload, label="cache_warm")
    assert warm["runs"][1]["snapshot_count"] == 2
    hits_after_warm = _archived_run_media_counts.cache_info().hits

    with patch.object(journal_widget, "unique_run_media", wraps=unique_run_media) as spy_unique:
        steady = build_journal_response(hass, growbox="Cache Journal Tent", language="en")
        assert_matches_typeddict(steady, JournalPayload, label="cache_steady")
        assert steady["runs"][0]["snapshot_count"] == 1
        assert steady["runs"][1]["snapshot_count"] == 2
        assert spy_unique.call_count == 1
    assert _archived_run_media_counts.cache_info().hits == hits_after_warm + 1


def test_primary_timelapse_eligible_count_skips_non_primary_and_excluded() -> None:
    """Primary eligible counter finds the primary bucket even when preceded by a secondary cam."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    sec_cam = ConfiguredCamera(
        entity_id="camera.side_cam", label="Side", slug="camera_side_cam", is_primary=False
    )
    pri_cam = ConfiguredCamera(
        entity_id="camera.top_cam", label="Top", slug="camera_top_cam", is_primary=True
    )
    journal = [
        _make_journal_photo(
            entry_id="s1",
            captured_at=now - timedelta(hours=4),
            file_path="snapshots/t/r1/s1.jpg",
            camera_id="camera.side_cam",
        ),
        _make_journal_photo(
            entry_id="p1",
            captured_at=now - timedelta(hours=3),
            file_path="snapshots/t/r1/p1.jpg",
            camera_id="camera.top_cam",
        ),
        _make_journal_photo(
            entry_id="p2",
            captured_at=now - timedelta(hours=2),
            file_path="snapshots/t/r1/p2.jpg",
            camera_id="camera.top_cam",
            exclude_from_timelapse=True,
        ),
        _make_journal_photo(
            entry_id="p3",
            captured_at=now - timedelta(hours=1),
            file_path="snapshots/t/r1/p3.jpg",
            camera_id="CAMERA.TOP_CAM",
        ),
    ]
    media = unique_run_media(journal)
    assert (
        _primary_timelapse_eligible_count(
            journal,
            configured_cameras=(sec_cam, pri_cam),
            precomputed_media=media,
        )
        == 2
    )
    assert (
        _primary_timelapse_eligible_count(
            (),
            configured_cameras=(),
            precomputed_media=(),
        )
        == 0
    )


async def test_journal_entity_id_resolution_and_german_locale(hass: HomeAssistant) -> None:
    """Journal widget and timelapse path resolver accept entity_id and localize German labels."""
    hass.states.async_set("sensor.de_j_t", "24.0")
    hass.states.async_set("sensor.de_j_h", "55.0")
    entry = make_growbox_entry(
        name="Deutsch Tent",
        temp_sensors=("sensor.de_j_t",),
        humidity_sensors=("sensor.de_j_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    status_eid = next(
        s.entity_id for s in hass.states.async_all("sensor") if s.entity_id.endswith("_status")
    )
    rel_paths = resolve_active_timelapse_rel_paths(hass, entity_id=status_eid)
    assert rel_paths == (timelapse_rel_path_for_run("Deutsch Tent", "run-001"),)

    resp_cur = build_journal_response(hass, entity_id=status_eid, run_id="current", language="de")
    assert_matches_typeddict(resp_cur, JournalPayload, label="de_entity_current")
    _assert_strict_json_payload(resp_cur)
    assert resp_cur["found"] is True
    assert resp_cur["language"] == "de"
    assert resp_cur["selected_run"]["selector"] == "current"
    assert resp_cur["selected_run"]["active_phase_label"] != "early_veg"
    assert resp_cur["preset_tags"]

    resp_by_id = build_journal_response(hass, entity_id=status_eid, run_id="run-001", language="de")
    assert_matches_typeddict(resp_by_id, JournalPayload, label="de_entity_run_id")
    assert resp_by_id["selected_run"]["status"] == "active"
    assert resp_by_id["selected_run"]["run_id"] == "run-001"


async def test_journal_widget_cuttings_preset_mother_summary_and_archived_lineage(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Journal widget exposes cuttings preset icon, cuttings_count, run_type, and mother lineage."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-20T12:00:00+00:00")
    hass.states.async_set("sensor.mj_t", "24.0")
    hass.states.async_set("sensor.mj_h", "60.0")
    entry = make_growbox_entry(
        entry_id="01KRAUT_J_MOTHER",
        name="Mother Journal Tent",
        temp_sensors=("sensor.mj_t",),
        humidity_sensors=("sensor.mj_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    await coord.async_start_new_run(
        run_type="mother",
        cultivar="Skunk #1",
        source_mother_entry_id="ext-mother-1",
        source_mother_run_id="run-000",
        source_mother_label="Original Mother",
    )
    await coord.async_add_journal_entry(title="Took 9 clones", cuttings_count=9)
    await coord.async_add_journal_entry(title="Plain note", content="Fed light veg")

    active_resp = build_journal_response(hass, growbox="Mother Journal Tent", language="en")
    assert_matches_typeddict(active_resp, JournalPayload, label="mother_active_journal")
    _assert_strict_json_payload(active_resp)

    cuttings_preset = next(tag for tag in active_resp["preset_tags"] if tag["id"] == "cuttings")
    assert cuttings_preset["icon"] == "mdi:sprout"
    assert cuttings_preset["label"] == "Cuttings"

    sel = active_resp["selected_run"]
    assert sel["run_type"] == "mother"
    assert sel["total_cuttings_taken"] == 9
    assert sel["source_mother_entry_id"] == "ext-mother-1"
    assert sel["source_mother_run_id"] == "run-000"
    assert sel["source_mother_label"] == "Original Mother"

    by_title = {item.get("title"): item for item in active_resp["timeline"]}
    assert by_title["Took 9 clones"]["cuttings_count"] == 9
    assert by_title["Took 9 clones"]["primary_tag"] == "cuttings"
    assert by_title["Took 9 clones"]["primary_icon"] == "mdi:sprout"
    assert "cuttings_count" not in by_title["Plain note"]

    # Archive the mother run by starting a new standard run and verify archived summary preserves all fields.
    archived_run_id = coord.stored_state.current_run_id
    await coord.async_start_new_run(run_type="standard")
    arch_resp = build_journal_response(
        hass,
        growbox="Mother Journal Tent",
        run_id=archived_run_id,
        language="en",
    )
    assert_matches_typeddict(arch_resp, JournalPayload, label="mother_archived_journal")
    arch_sel = arch_resp["selected_run"]
    assert arch_sel["status"] == "completed"
    assert arch_sel["run_type"] == "mother"
    assert arch_sel["total_cuttings_taken"] == 9
    assert arch_sel["source_mother_entry_id"] == "ext-mother-1"
    assert arch_sel["source_mother_run_id"] == "run-000"
    assert arch_sel["source_mother_label"] == "Original Mother"

    # Post-harvest "current" view computes total_cuttings_taken over current_run_journal only
    # (no ghost archived cuttings when drying current_run_journal is empty).
    await coord.async_add_journal_entry(cuttings_count=5)
    finished_run_id = coord.stored_state.current_run_id
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    cur_post = build_journal_response(hass, growbox="Mother Journal Tent", language="en")
    assert "total_cuttings_taken" not in cur_post["selected_run"]
    arch_post = build_journal_response(
        hass, growbox="Mother Journal Tent", run_id=finished_run_id, language="en"
    )
    assert arch_post["selected_run"]["total_cuttings_taken"] == 5

    # Admin-gated available_mothers on journal payload (omitted for non-admins or self).
    hass.states.async_set("sensor.mj_sibling_t", "24.0")
    hass.states.async_set("sensor.mj_sibling_h", "55.0")
    sibling_entry = make_growbox_entry(
        name="Sibling Clone Tent",
        temp_sensors=("sensor.mj_sibling_t",),
        humidity_sensors=("sensor.mj_sibling_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
    )
    sibling_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(sibling_entry.entry_id)
    await hass.async_block_till_done()
    # Put Mother Journal Tent back into active mother mode so Sibling Clone Tent sees it.
    await coord.async_start_new_run(run_type="mother", cultivar="Skunk #1")

    admin_resp = build_journal_response(
        hass, growbox="Sibling Clone Tent", language="en", is_admin=True
    )
    assert_matches_typeddict(admin_resp, JournalPayload, label="sibling_journal_admin_mothers")
    assert len(admin_resp.get("available_mothers", [])) == 1
    assert admin_resp["available_mothers"][0]["entry_id"] == entry.entry_id

    non_admin_resp = build_journal_response(
        hass, growbox="Sibling Clone Tent", language="en", is_admin=False
    )
    assert_matches_typeddict(non_admin_resp, JournalPayload, label="sibling_journal_non_admin")
    assert "available_mothers" not in non_admin_resp

    # Mother tent itself does not list itself as an available mother.
    self_resp = build_journal_response(
        hass, growbox="Mother Journal Tent", language="en", is_admin=True
    )
    assert "available_mothers" not in self_resp
