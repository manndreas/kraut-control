"""Tests for the Advisory Harvest Readiness Assistant."""

from __future__ import annotations

import math
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from pathlib import Path
from types import MappingProxyType
from zoneinfo import ZoneInfo

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.automation import AUTOMATION_SPECS
from custom_components.kraut_control.const import (
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    DOMAIN,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    JOURNAL_TAG_TRICHOME_CHECK,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SERVICE_UPDATE_RUN_METADATA,
    STORAGE_MINOR_VERSION,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    GeneticsType,
    GrowthPhase,
    TrichomeSample,
    evaluate_harvest_readiness,
)
from custom_components.kraut_control.engine.harvest import (
    classify_trichome_stage,
    default_harvest_reference_window,
    evaluate_drying_readiness,
    evaluate_harvest_slot_window,
    evaluate_trichome_trend,
    normalize_harvest_slot_preference,
)
from custom_components.kraut_control.frontend.widgets import (
    build_journal_response,
    build_run_overview_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.persistence import (
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    TrichomeReading,
)
from custom_components.kraut_control.runs.export import format_export_markdown

from ._helpers import make_growbox_entry, status_entity_id


def test_harvest_reference_windows_and_trichome_trends() -> None:
    """Verify genetics reference windows, breeder target override, and trichome trend math."""
    assert STORAGE_MINOR_VERSION == 2
    assert normalize_harvest_slot_preference("END_OF_DARK_PERIOD") == HARVEST_SLOT_END_OF_DARK
    assert normalize_harvest_slot_preference("unknown") == HARVEST_SLOT_ANY_TIME
    assert normalize_harvest_slot_preference(None) == HARVEST_SLOT_ANY_TIME

    assert default_harvest_reference_window(GeneticsType.PHOTOPERIOD) == ("flower_day", 56, 70)
    assert default_harvest_reference_window(GeneticsType.AUTOFLOWER) == ("total_day", 65, 85)
    assert default_harvest_reference_window(GeneticsType.PHOTOPERIOD, expected_harvest_day=63) == (
        "flower_day",
        58,
        68,
    )

    assert classify_trichome_stage(50, 50, 0) == "immature"
    assert classify_trichome_stage(25, 70, 5) == "approaching"
    assert classify_trichome_stage(10, 75, 15) == "peak_window"
    assert classify_trichome_stage(5, 50, 45) == "late_amber"

    empty = evaluate_trichome_trend([])
    assert empty.sample_count == 0
    assert empty.stage == "none"
    assert empty.estimated_days_to_target is None

    t0 = datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    single = evaluate_trichome_trend([TrichomeSample(t0, 50, 60, 40, 0)])
    assert single.sample_count == 1
    assert single.stage == "immature"
    assert single.estimated_days_to_target is None

    # Approaching maturity over 4 days (+20% cloudy+amber -> +5%/day -> 20% left = 4 days)
    approaching = evaluate_trichome_trend(
        [
            TrichomeSample(t0, 50, 60, 40, 0),
            TrichomeSample(t0 + timedelta(days=4), 54, 40, 55, 5),
        ]
    )
    assert approaching.stage == "immature"
    assert approaching.amber_rate_pct_per_day == 1.25
    assert approaching.estimated_days_to_target == 4

    # Approaching with steady clear % (25%) while cloudy converts to amber (+2%/day toward 15%)
    amber_climb = evaluate_trichome_trend(
        [
            TrichomeSample(t0, 55, 25, 73, 2),
            TrichomeSample(t0 + timedelta(days=3), 58, 25, 67, 8),
        ]
    )
    assert amber_climb.stage == "approaching"
    assert amber_climb.estimated_days_to_target == 4

    # Peak window returns 0 estimated days remaining
    peak = evaluate_trichome_trend(
        [
            TrichomeSample(t0, 55, 25, 70, 5),
            TrichomeSample(t0 + timedelta(days=5), 60, 10, 75, 15),
        ]
    )
    assert peak.stage == "peak_window"
    assert peak.estimated_days_to_target == 0

    # Too short a span (< 6h) yields no velocity / ETA estimate
    short_span = evaluate_trichome_trend(
        [
            TrichomeSample(t0, 55, 45, 55, 0),
            TrichomeSample(t0 + timedelta(hours=2), 55, 35, 60, 5),
        ]
    )
    assert short_span.amber_rate_pct_per_day is None
    assert short_span.estimated_days_to_target is None

    # Flat/regressing samples produce no ETA estimate
    flat_trend = evaluate_trichome_trend(
        [
            TrichomeSample(t0, 55, 30, 60, 10),
            TrichomeSample(t0 + timedelta(days=3), 58, 30, 60, 10),
        ]
    )
    assert flat_trend.stage == "approaching"
    assert flat_trend.amber_rate_pct_per_day == 0.0
    assert flat_trend.estimated_days_to_target is None


def test_harvest_slot_window_dst_transitions() -> None:
    """Verify DST-safe end-of-dark harvest slot on normal, spring-forward (23h), and fall-back (25h) days."""
    berlin = ZoneInfo("Europe/Berlin")

    # Disabled when preference is any_time or light locked off / 24h
    any_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_ANY_TIME,
        now_utc=datetime(2026, 6, 15, 3, 0, tzinfo=UTC),
        local_dt=datetime(2026, 6, 15, 5, 0, tzinfo=berlin),
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert any_slot.is_available is False
    assert any_slot.is_open_now is False

    locked = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=datetime(2026, 6, 15, 3, 0, tzinfo=UTC),
        local_dt=datetime(2026, 6, 15, 5, 0, tzinfo=berlin),
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=True,
    )
    assert locked.is_available is False

    # Normal day: 06:00 lights-on (12/12) -> slot is 04:00..06:00 local
    # At 10:00 CEST (lights on), next slot is tomorrow 04:00..06:00 CEST
    day_local = datetime(2026, 6, 15, 10, 0, tzinfo=berlin)
    upcoming = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=day_local.astimezone(UTC),
        local_dt=day_local,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert upcoming.is_available is True
    assert upcoming.is_open_now is False
    assert upcoming.window_start_utc == datetime(2026, 6, 16, 4, 0, tzinfo=berlin).astimezone(UTC)
    assert upcoming.window_end_utc == datetime(2026, 6, 16, 6, 0, tzinfo=berlin).astimezone(UTC)

    # Spring-forward night (2026-03-29 Europe/Berlin: clocks jump 02:00 CET -> 03:00 CEST)
    # Lights on at 06:00 CEST (04:00 UTC) -> 2h slot before lights-on is 04:00..06:00 CEST (02:00..04:00 UTC)
    spring_open = datetime(2026, 3, 29, 4, 30, tzinfo=berlin)
    spring_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=spring_open.astimezone(UTC),
        local_dt=spring_open,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert spring_slot.is_available is True
    assert spring_slot.is_open_now is True
    assert spring_slot.window_start_utc == datetime(2026, 3, 29, 2, 0, tzinfo=UTC)
    assert spring_slot.window_end_utc == datetime(2026, 3, 29, 4, 0, tzinfo=UTC)
    assert spring_slot.minutes_until_close == 90.0

    # 23h spring-forward day with 23.5h photoperiod (off_utc >= next_on_utc) falls forward cleanly
    spring_23h = datetime(2026, 3, 28, 12, 0, tzinfo=berlin)
    short_dark = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=spring_23h.astimezone(UTC),
        local_dt=spring_23h,
        lights_on_time=time(6, 0),
        hours_on=23.5,
    )
    assert short_dark.is_available is True
    assert short_dark.is_open_now is False
    assert short_dark.window_start_utc == datetime(2026, 3, 30, 5, 30, tzinfo=berlin).astimezone(
        UTC
    )
    assert short_dark.window_end_utc == datetime(2026, 3, 30, 6, 0, tzinfo=berlin).astimezone(UTC)

    # Fall-back night (2026-10-25 Europe/Berlin: clocks repeat 02:00..03:00)
    # Lights on at 06:00 CET (05:00 UTC) -> 2h slot is 04:00..06:00 CET (03:00..05:00 UTC)
    fall_open = datetime(2026, 10, 25, 4, 15, tzinfo=berlin)
    fall_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=fall_open.astimezone(UTC),
        local_dt=fall_open,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert fall_slot.is_available is True
    assert fall_slot.is_open_now is True
    assert fall_slot.window_start_utc == datetime(2026, 10, 25, 3, 0, tzinfo=UTC)
    assert fall_slot.window_end_utc == datetime(2026, 10, 25, 5, 0, tzinfo=UTC)


def test_drying_readiness_and_full_harvest_evaluation() -> None:
    """Verify drying readiness classifications and full harvest evaluation relevance."""
    assert (
        evaluate_drying_readiness(has_lung_room=False, room_temp_c=19.0, room_rh_pct=58.0).status
        == "no_lung_room"
    )
    assert (
        evaluate_drying_readiness(has_lung_room=True, room_temp_c=None, room_rh_pct=None).status
        == "unavailable"
    )
    assert (
        evaluate_drying_readiness(has_lung_room=True, room_temp_c=19.0, room_rh_pct=58.0).status
        == "ready"
    )
    assert (
        evaluate_drying_readiness(has_lung_room=True, room_temp_c=23.5, room_rh_pct=55.0).status
        == "warm"
    )
    assert (
        evaluate_drying_readiness(has_lung_room=True, room_temp_c=19.0, room_rh_pct=67.0).status
        == "humid"
    )
    assert (
        evaluate_drying_readiness(has_lung_room=True, room_temp_c=19.0, room_rh_pct=42.0).status
        == "dry"
    )
    assert (
        evaluate_drying_readiness(has_lung_room=True, room_temp_c=14.0, room_rh_pct=56.0).status
        == "cold"
    )

    now_utc = datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    ev = evaluate_harvest_readiness(
        active_phase=GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        run_day=90,
        flower_day=62,
        expected_harvest_day=64,
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        harvest_ready_marked=True,
        trichome_samples=[TrichomeSample(now_utc - timedelta(hours=2), 90, 10, 75, 15)],
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        has_lung_room=True,
        lung_room_temp_c=19.2,
        lung_room_rh_pct=57.0,
    )
    assert ev.is_relevant is True
    assert ev.window_status == "in_window"
    assert ev.slot_trigger_eligible is True
    assert ev.drying_readiness.status == "ready"

    # Irrelevant in early_veg with no harvest data, and hidden in drying
    veg_ev = evaluate_harvest_readiness(
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        run_day=18,
        flower_day=0,
        expected_harvest_day=None,
        harvest_slot_preference=HARVEST_SLOT_ANY_TIME,
        harvest_ready_marked=False,
        trichome_samples=[],
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=18.0,
        lock_light_off=False,
        has_lung_room=False,
        lung_room_temp_c=None,
        lung_room_rh_pct=None,
    )
    assert veg_ev.is_relevant is False
    assert veg_ev.slot_trigger_eligible is False

    past_ev = evaluate_harvest_readiness(
        active_phase=GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        run_day=110,
        flower_day=78,
        expected_harvest_day=None,
        harvest_slot_preference=HARVEST_SLOT_ANY_TIME,
        harvest_ready_marked=False,
        trichome_samples=[],
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        has_lung_room=False,
        lung_room_temp_c=None,
        lung_room_rh_pct=None,
    )
    assert past_ev.window_status == "past_window"
    assert past_ev.progress_pct == 100.0


def test_persistence_v22_to_v23_roundtrip_and_hashability() -> None:
    """Verify backward-compatible v22 load, v23 round-trip, invalid reading fallback, and hashing."""
    v22_raw = {
        "active_phase": "late_flower",
        "operating_mode": "autopilot",
        "current_run_metadata": {"run_name": "Legacy v22"},
        "current_run_journal": [
            {
                "entry_id": "j1",
                "timestamp_utc": "2026-06-15T10:00:00+00:00",
                "run_day": 80,
                "phase": "late_flower",
                "phase_day": 14,
                "category": "note",
                "text": "Pre-v23 entry",
            },
            {
                "entry_id": "j_bad_tri",
                "timestamp_utc": "2026-06-15T11:00:00+00:00",
                "run_day": 80,
                "phase": "late_flower",
                "phase_day": 14,
                "category": "trichome_check",
                "text": "Bad sum",
                "trichome_reading": {"clear_pct": 50, "cloudy_pct": 60, "amber_pct": 10},
            },
            {
                "entry_id": "j_bad_type",
                "timestamp_utc": "2026-06-15T11:05:00+00:00",
                "run_day": 80,
                "phase": "late_flower",
                "phase_day": 14,
                "category": "trichome_check",
                "text": "Bad type",
                "trichome_reading": {"clear_pct": True, "cloudy_pct": 50, "amber_pct": 50},
            },
            {
                "entry_id": "j_bad_neg",
                "timestamp_utc": "2026-06-15T11:10:00+00:00",
                "run_day": 80,
                "phase": "late_flower",
                "phase_day": 14,
                "category": "trichome_check",
                "text": "Negative",
                "trichome_reading": {"clear_pct": -10, "cloudy_pct": 60, "amber_pct": 50},
            },
        ],
    }
    loaded_v22 = StoredGrowboxState.from_dict(v22_raw)
    assert loaded_v22.current_run_metadata.expected_harvest_day is None
    assert loaded_v22.current_run_metadata.harvest_slot_preference == HARVEST_SLOT_ANY_TIME
    assert loaded_v22.harvest_ready_marked is False
    assert loaded_v22.current_run_journal[0].trichome_reading is None
    assert loaded_v22.current_run_journal[1].trichome_reading is None
    assert loaded_v22.current_run_journal[2].trichome_reading is None
    assert loaded_v22.current_run_journal[3].trichome_reading is None

    ts = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    tri_entry = RunJournalEntry(
        entry_id="tri-1",
        timestamp_utc=ts,
        run_day=82,
        phase="late_flower",
        phase_day=16,
        tags=(JOURNAL_TAG_TRICHOME_CHECK,),
        text="Mostly milky",
        trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=75, amber_pct=15),
    )
    archived = LastRunSummary(
        finished_at=ts,
        total_days=90,
        flower_days=63,
        total_energy_kwh=120.5,
        metadata=RunMetadata(
            expected_harvest_day=63,
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        ),
        journal=(tri_entry,),
    )
    # Must remain hashable for lru_cache in persistence/codec.py
    assert isinstance(hash(archived), int)

    state = StoredGrowboxState(
        active_phase=GrowthPhase.LATE_FLOWER,
        current_run_metadata=RunMetadata(
            run_name="Harvest Run",
            expected_harvest_day=65,
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        ),
        harvest_ready_marked=True,
        harvest_slot_fired_at=ts,
        harvest_slot_active_window_end=ts + timedelta(hours=2),
        current_run_journal=[tri_entry],
        run_history=[archived],
    )
    serialized = state.to_dict()
    # Mutating returned nested trichome dict must not poison cached archived summary dict
    serialized["run_history"][0]["journal"][0]["trichome_reading"]["amber_pct"] = 99
    serialized_again = state.to_dict()
    assert serialized_again["run_history"][0]["journal"][0]["trichome_reading"]["amber_pct"] == 15

    roundtrip = StoredGrowboxState.from_dict(serialized_again)
    assert roundtrip.current_run_metadata.expected_harvest_day == 65
    assert roundtrip.current_run_metadata.harvest_slot_preference == HARVEST_SLOT_END_OF_DARK
    assert roundtrip.harvest_ready_marked is True
    assert roundtrip.harvest_slot_fired_at == ts
    assert roundtrip.harvest_slot_active_window_end == ts + timedelta(hours=2)
    assert roundtrip.current_run_journal[0].trichome_reading == TrichomeReading(10, 75, 15)
    assert roundtrip.run_history[0].metadata.expected_harvest_day == 63
    assert roundtrip.run_history[0].metadata.harvest_slot_preference == HARVEST_SLOT_END_OF_DARK


async def _setup_harvest_tent(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[MockConfigEntry, str, str]:
    """Set up a late-flower harvest readiness tent with a cool lung room at 10:00 UTC."""
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.config.async_set_time_zone("UTC")

    # Start in late_flower during daytime (10:00 UTC, 12/12 lights_on=06:00 UTC)
    freezer.move_to(datetime(2026, 6, 15, 10, 0, tzinfo=UTC))
    hass.states.async_set("sensor.hr_temp", "23.0")
    hass.states.async_set("sensor.hr_rh", "46.0")
    hass.states.async_set("sensor.hr_room_temp", "19.0")
    hass.states.async_set("sensor.hr_room_rh", "57.0")
    hass.states.async_set("light.hr_lamp", "on", {"brightness": 255})

    entry = make_growbox_entry(
        name="Harvest Tent",
        unique_id="harvest_tent_1",
        temp_sensors=("sensor.hr_temp",),
        humidity_sensors=("sensor.hr_rh",),
        grow_light="light.hr_lamp",
        genetics_type="photoperiod",
        initial_phase="late_flower",
        phase_day=60,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={},
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Cool Room",
                "unique_id": "cool_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Cool Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.hr_room_temp"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.hr_room_rh"],
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    slot_uid = entity_unique_id(entry.entry_id, "harvest_slot_open")
    slot_entry = ent_reg.async_get_entity_id("binary_sensor", DOMAIN, slot_uid)
    assert slot_entry is not None
    status_eid = status_entity_id(hass, entry.entry_id)
    return entry, slot_entry, status_eid


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_harvest_services_one_shot_trigger_and_widgets(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """End-to-end test for trichome checks, metadata, one-shot harvest_slot_open, and widgets."""
    assert any(spec.key == "harvest_slot_open" for spec in AUTOMATION_SPECS)
    entry, slot_entry, status_eid = await _setup_harvest_tent(hass, freezer, tmp_path, monkeypatch)
    coord = entry.runtime_data.coordinator

    # 1. Invalid trichome splits (sum != 100, partial fields, out of range) rejected cleanly
    for bad_payload in (
        {"trichome_clear_pct": 20, "trichome_cloudy_pct": 70, "trichome_amber_pct": 20},
        {"trichome_clear_pct": 20, "trichome_cloudy_pct": 80},
    ):
        with pytest.raises(ServiceValidationError):
            await hass.services.async_call(
                DOMAIN,
                SERVICE_ADD_JOURNAL_ENTRY,
                {
                    "entity_id": status_eid,
                    "tags": [JOURNAL_TAG_TRICHOME_CHECK],
                    "text": "Invalid split",
                    **bad_payload,
                },
                blocking=True,
                return_response=True,
            )
    # Out-of-range value rejected directly by coordinator/service helper too
    with pytest.raises(ServiceValidationError):
        await coord.async_add_journal_entry(
            text="Negative split",
            tags=(JOURNAL_TAG_TRICHOME_CHECK,),
            trichome_clear_pct=-5,
            trichome_cloudy_pct=95,
            trichome_amber_pct=10,
        )

    # Before any trichome check is logged, run_overview exposes harvest_readiness with latest_trichomes=None
    initial_run_widget = build_run_overview_response(hass, growbox="Harvest Tent", language="en")
    assert initial_run_widget["harvest_readiness"] is not None
    assert initial_run_widget["harvest_readiness"]["latest_trichomes"] is None

    # 2. Log valid structured trichome check + update it
    add_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "tags": [JOURNAL_TAG_TRICHOME_CHECK],
            "text": "Upper bracts mostly cloudy",
            "trichome_clear_pct": 15,
            "trichome_cloudy_pct": 75,
            "trichome_amber_pct": 10,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(add_resp, dict)
    added_entry = add_resp["entry"]
    assert isinstance(added_entry, dict)
    entry_id = added_entry["entry_id"]
    assert added_entry["trichome_reading"] == {
        "clear_pct": 15,
        "cloudy_pct": 75,
        "amber_pct": 10,
    }

    upd_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": entry_id,
            "trichome_clear_pct": 10,
            "trichome_cloudy_pct": 75,
            "trichome_amber_pct": 15,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(upd_resp, dict)
    updated_entry = upd_resp["entry"]
    assert isinstance(updated_entry, dict)
    assert updated_entry["trichome_reading"] == {
        "clear_pct": 10,
        "cloudy_pct": 75,
        "amber_pct": 15,
    }

    # 3. Update run metadata with expected_harvest_day, end_of_dark_period & harvest_ready_marked
    meta_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": status_eid,
            "expected_harvest_day": 63,
            "harvest_slot_preference": HARVEST_SLOT_END_OF_DARK,
            "harvest_ready_marked": True,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(meta_resp, dict)
    meta_run = meta_resp["run"]
    assert isinstance(meta_run, dict)
    assert meta_run["expected_harvest_day"] == 63
    assert meta_run["harvest_slot_preference"] == HARVEST_SLOT_END_OF_DARK
    assert meta_run["harvest_ready_marked"] is True

    # Daytime: slot is not open yet -> binary sensor OFF
    slot_state = hass.states.get(slot_entry)
    assert slot_state is not None and slot_state.state == STATE_OFF

    # 4. Advance into the 2h end-of-dark slot (04:30 UTC on 2026-06-16, lights-on at 06:00 UTC)
    freezer.move_to(datetime(2026, 6, 16, 4, 30, tzinfo=UTC))
    hass.states.async_set("light.hr_lamp", "off")
    hass.states.async_set("sensor.hr_temp", "20.5")
    hass.states.async_set("sensor.hr_rh", "50.0")
    hass.states.async_set("sensor.hr_room_temp", "19.0")
    hass.states.async_set("sensor.hr_room_rh", "57.0")
    await coord.async_refresh()
    await hass.async_block_till_done()

    slot_state_open = hass.states.get(slot_entry)
    assert slot_state_open is not None and slot_state_open.state == STATE_ON
    assert coord.stored_state.harvest_slot_fired_at is not None
    # Invariant #4: grow light remains strictly OFF and phase never auto-switches
    assert coord.stored_state.active_phase is GrowthPhase.LATE_FLOWER
    assert coord.data.result.is_lights_on is False

    # Check Run & Journal widgets expose harvest_readiness and trichome_reading
    run_widget = build_run_overview_response(hass, growbox="Harvest Tent", language="en")
    assert run_widget["found"] is True
    hr = run_widget["harvest_readiness"]
    assert hr is not None
    assert hr["expected_harvest_day"] == 63
    assert hr["window_status"] == "in_window"
    assert hr["slot_open_now"] is True
    assert hr["drying_readiness_status"] == "ready"
    assert hr["latest_trichomes"] is not None
    assert hr["latest_trichomes"]["amber_pct"] == 15

    journal_widget = build_journal_response(hass, growbox="Harvest Tent", language="en")
    assert journal_widget["found"] is True
    assert journal_widget["selected_run"]["expected_harvest_day"] == 63
    tri_items = [
        item
        for item in journal_widget["timeline"]
        if JOURNAL_TAG_TRICHOME_CHECK in item.get("tags", [])
    ]
    assert len(tri_items) == 1
    assert tri_items[0]["trichome_reading"] == {"clear_pct": 10, "cloudy_pct": 75, "amber_pct": 15}
    assert tri_items[0]["primary_icon"] == "mdi:magnify"

    # 5. After slot closes (06:05 UTC), binary sensor turns OFF
    freezer.move_to(datetime(2026, 6, 16, 6, 5, tzinfo=UTC))
    await coord.async_refresh()
    await hass.async_block_till_done()
    slot_closed = hass.states.get(slot_entry)
    assert slot_closed is not None and slot_closed.state == STATE_OFF

    # 6. Next morning's slot (2026-06-17 04:30 UTC): stays OFF (one-shot!)
    freezer.move_to(datetime(2026, 6, 17, 4, 30, tzinfo=UTC))
    await coord.async_refresh()
    await hass.async_block_till_done()
    slot_next = hass.states.get(slot_entry)
    assert slot_next is not None and slot_next.state == STATE_OFF

    # Toggling harvest_ready_marked off clears the one-shot latch cleanly; clearing expected_harvest_day resets to None
    reset_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": status_eid,
            "expected_harvest_day": 0,
            "harvest_ready_marked": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(reset_resp, dict)
    reset_run = reset_resp["run"]
    assert isinstance(reset_run, dict)
    assert reset_run["expected_harvest_day"] is None
    assert reset_run["harvest_ready_marked"] is False
    assert coord.stored_state.harvest_slot_fired_at is None


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_harvest_export_json_markdown_and_finish_run_reset(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify harvest trichome/metadata JSON & Markdown export and finish_run drying transition."""
    entry, _, status_eid = await _setup_harvest_tent(hass, freezer, tmp_path, monkeypatch)
    coord = entry.runtime_data.coordinator

    await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "tags": [JOURNAL_TAG_TRICHOME_CHECK],
            "text": "Upper bracts mostly cloudy",
            "trichome_clear_pct": 10,
            "trichome_cloudy_pct": 75,
            "trichome_amber_pct": 15,
        },
        blocking=True,
        return_response=True,
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": status_eid,
            "expected_harvest_day": 63,
            "harvest_slot_preference": HARVEST_SLOT_END_OF_DARK,
            "harvest_ready_marked": True,
        },
        blocking=True,
    )

    # Export JSON & Markdown include trichome_reading and expected_harvest_day
    exp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_RUN_DATA,
        {
            "entity_id": status_eid,
            "run_selection": "current",
            "format": "json",
            "include_statistics": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(exp, dict)
    raw_gbs = exp["growboxes"]
    assert isinstance(raw_gbs, list)
    gb_export = raw_gbs[0]
    assert isinstance(gb_export, dict)
    raw_runs = gb_export["runs"]
    assert isinstance(raw_runs, list)
    run_export = raw_runs[0]
    assert isinstance(run_export, dict)
    assert run_export["expected_harvest_day"] == 63
    raw_journal = run_export["journal"]
    assert isinstance(raw_journal, list)
    first_j = raw_journal[0]
    assert isinstance(first_j, dict)
    assert first_j["trichome_reading"] == {
        "clear_pct": 10,
        "cloudy_pct": 75,
        "amber_pct": 15,
    }
    md = format_export_markdown([gb_export])
    assert "Expected harvest day | 63" in md
    assert "[Trichomes: 10% clear / 75% cloudy / 15% amber]" in md

    # Finishing run transitions to Drying and hides harvest_readiness + resets flag
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {"entity_id": status_eid, "next_phase": "drying"},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert coord.stored_state.harvest_ready_marked is False
    run_after = build_run_overview_response(hass, growbox="Harvest Tent", language="en")
    assert run_after.get("harvest_readiness") is None


def test_drying_readiness_missing_single_sensor_is_unavailable() -> None:
    """One in-range sensor with the other missing must never falsely report 60/60 ready."""
    temp_only = evaluate_drying_readiness(has_lung_room=True, room_temp_c=19.0, room_rh_pct=None)
    assert temp_only.status == "unavailable"
    assert temp_only.temp_c == 19.0
    assert temp_only.rh_pct is None

    rh_only = evaluate_drying_readiness(has_lung_room=True, room_temp_c=None, room_rh_pct=58.0)
    assert rh_only.status == "unavailable"
    assert rh_only.temp_c is None
    assert rh_only.rh_pct == 58.0


async def test_update_run_metadata_rejects_out_of_range_harvest_day(
    hass: HomeAssistant,
) -> None:
    """Values 1..20 must be rejected instead of silently clearing expected_harvest_day."""
    import probatio as vol

    await hass.config.async_set_time_zone("UTC")
    hass.states.async_set("sensor.hr2_temp", "24.0")
    hass.states.async_set("sensor.hr2_rh", "48.0")
    hass.states.async_set("light.hr2_lamp", "on", {"brightness": 255})
    entry = make_growbox_entry(
        name="Range Tent",
        unique_id="range_tent_1",
        temp_sensors=("sensor.hr2_temp",),
        humidity_sensors=("sensor.hr2_rh",),
        grow_light="light.hr2_lamp",
        genetics_type="photoperiod",
        initial_phase="late_flower",
        phase_day=55,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    status_eid = status_entity_id(hass, entry.entry_id)
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_RUN_METADATA,
            {"entity_id": status_eid, "expected_harvest_day": 10},
            blocking=True,
            return_response=True,
        )


def test_harvest_readiness_single_sample_peak_input_guards_and_projected_later_shift() -> None:
    """Verify 1-sample peak ETA, immature amber guard, invalid day/NaN guards, and later shift."""
    t0 = datetime(2026, 6, 1, 10, 0, tzinfo=UTC)

    # 1) Single-sample peak_window and late_amber report 0 days remaining (not None).
    peak_one = evaluate_trichome_trend([TrichomeSample(t0, 60, 10, 75, 15)])
    assert peak_one.stage == "peak_window"
    assert peak_one.estimated_days_to_target == 0

    late_one = evaluate_trichome_trend([TrichomeSample(t0, 65, 5, 50, 45)])
    assert late_one.stage == "late_amber"
    assert late_one.estimated_days_to_target == 0

    # 2) Immature reading with regressing maturity must not emit an amber-only countdown.
    immature_regress = evaluate_trichome_trend(
        [
            TrichomeSample(t0, 40, 45, 55, 0),
            TrichomeSample(t0 + timedelta(days=3), 43, 50, 47, 3),
        ]
    )
    assert immature_regress.stage == "immature"
    assert immature_regress.amber_rate_pct_per_day == 1.0
    assert immature_regress.estimated_days_to_target is None

    # 3) expected_harvest_day <= 0 falls back to reference window without 100% progress glitch.
    now_utc = datetime(2026, 6, 15, 4, 15, tzinfo=UTC)
    ev_zero = evaluate_harvest_readiness(
        active_phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        run_day=30,
        flower_day=1,
        expected_harvest_day=0,
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        harvest_ready_marked=False,
        trichome_samples=[],
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        has_lung_room=False,
        lung_room_temp_c=None,
        lung_room_rh_pct=None,
    )
    assert ev_zero.expected_harvest_day is None
    assert ev_zero.window_status == "early"
    assert ev_zero.progress_pct == round((1 / 70) * 100.0, 1)

    # 4) Non-finite hours_on (NaN / Inf) returns unavailable slot cleanly instead of crashing.
    for bad_hours in (float("nan"), float("inf"), float("-inf")):
        bad_slot = evaluate_harvest_slot_window(
            preference=HARVEST_SLOT_END_OF_DARK,
            now_utc=now_utc,
            local_dt=now_utc,
            lights_on_time=time(6, 0),
            hours_on=bad_hours,
        )
        assert bad_slot.is_available is False
        assert bad_slot.window_start_utc is None

    # 5) Projected next_lights_on_utc shifts slot during dark (06:00 -> 06:30 => 04:30..06:30),
    #    and a daytime lights-off transition passed by mistake is ignored safely.
    shifted_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        next_lights_on_utc=datetime(2026, 6, 15, 6, 30, tzinfo=UTC),
    )
    assert shifted_slot.is_available is True
    assert shifted_slot.is_open_now is False
    assert shifted_slot.window_start_utc == datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    assert shifted_slot.window_end_utc == datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    assert shifted_slot.minutes_until_open == 15.0

    daytime_utc = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    day_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=daytime_utc,
        local_dt=daytime_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        next_lights_on_utc=datetime(2026, 6, 15, 18, 0, tzinfo=UTC),
    )
    assert day_slot.window_start_utc == datetime(2026, 6, 16, 4, 0, tzinfo=UTC)
    assert day_slot.window_end_utc == datetime(2026, 6, 16, 6, 0, tzinfo=UTC)


async def test_coordinator_harvest_readiness_uses_projected_later_shift_transition(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Active later-shift harvest slot must align to projected lights-on without jumping at 06:00."""
    from dataclasses import replace

    from custom_components.kraut_control.coordinator.read_models import (
        evaluate_coordinator_harvest_readiness,
    )
    from custom_components.kraut_control.engine import LightsOnShiftState

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T04:15:00+00:00")
    hass.states.async_set("sensor.hls_temp", "20.0")
    hass.states.async_set("sensor.hls_rh", "48.0")
    hass.states.async_set("light.hls_lamp", "off")

    entry = make_growbox_entry(
        name="Harvest Shift Tent",
        unique_id="harvest_shift_tent_1",
        temp_sensors=("sensor.hls_temp",),
        humidity_sensors=("sensor.hls_rh",),
        grow_light="light.hls_lamp",
        genetics_type="photoperiod",
        initial_phase="late_flower",
        phase_day=60,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata,
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
    )
    coord.stored_state.harvest_ready_marked = True
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        lights_on_shift=LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(6, 0),
            target_time=time(8, 0),
            max_minutes_per_day=30,
            step_direction=1,
            next_step_at_utc=datetime(2026, 6, 15, 6, 0, tzinfo=UTC),
            total_steps=4,
            completed_steps=0,
        ),
    )
    await coord.async_refresh()

    # At 04:15 UTC (before old 06:00 step): projected lights-on is 06:30 -> slot 04:30..06:30.
    now_before = datetime(2026, 6, 15, 4, 15, tzinfo=UTC)
    ev_before = evaluate_coordinator_harvest_readiness(
        coord, now_utc=now_before, local_dt=now_before
    )
    assert ev_before.slot_window.window_start_utc == datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    assert ev_before.slot_window.window_end_utc == datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    assert ev_before.slot_window.is_open_now is False
    assert ev_before.slot_window.minutes_until_open == 15.0

    # Advancing past 06:00 to 06:05 UTC keeps the exact same 04:30..06:30 window without jumping.
    freezer.move_to("2026-06-15T06:05:00+00:00")
    await coord.async_refresh()
    now_after = datetime(2026, 6, 15, 6, 5, tzinfo=UTC)
    ev_after = evaluate_coordinator_harvest_readiness(coord, now_utc=now_after, local_dt=now_after)
    assert ev_after.slot_window.window_start_utc == datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    assert ev_after.slot_window.window_end_utc == datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    assert ev_after.slot_window.is_open_now is True
    assert ev_after.slot_window.minutes_until_close == 25.0


def test_trichome_trend_timestamp_normalization_exact_eta_and_clamping() -> None:
    """Verify mixed timestamps, exact integer-day ETA, non-negative zero rate, and clamping."""
    berlin = ZoneInfo("Europe/Berlin")
    t0_naive = datetime(2026, 6, 1, 10, 0)
    t1_berlin = datetime(2026, 6, 8, 12, 0, tzinfo=berlin)  # 10:00 UTC (+7 days)

    # Exact 7-day slope: +20% maturity over 7d with 20% remaining must estimate 7 days (not 8).
    exact_mature = evaluate_trichome_trend(
        [
            TrichomeSample(t1_berlin, 57, 40, 55, 5),
            TrichomeSample(t0_naive, 50, 60, 40, 0),
        ]
    )
    assert exact_mature.latest_timestamp_utc == datetime(2026, 6, 8, 10, 0, tzinfo=UTC)
    assert exact_mature.estimated_days_to_target == 7

    # Exact 7-day amber slope: +5% amber over 7d with 5% left to 15% must estimate 7 days (not 8).
    exact_amber = evaluate_trichome_trend(
        [
            TrichomeSample(t0_naive, 55, 25, 70, 5),
            TrichomeSample(t1_berlin, 62, 25, 65, 10),
        ]
    )
    assert exact_amber.stage == "approaching"
    assert exact_amber.estimated_days_to_target == 7

    # Tiny negative amber delta rounding to zero must emit +0.0 (never -0.0).
    t_base = datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    tiny_neg = evaluate_trichome_trend(
        [
            TrichomeSample(t_base, 40, 30, 60, 10),
            TrichomeSample(t_base + timedelta(days=250), 290, 30, 61, 9),
        ]
    )
    assert tiny_neg.amber_rate_pct_per_day == 0.0
    assert math.copysign(1.0, tiny_neg.amber_rate_pct_per_day) == 1.0

    # Out-of-bounds percentages and non-positive run_day are clamped cleanly.
    clamped = evaluate_trichome_trend(
        [TrichomeSample(datetime(2026, 6, 1, 10, 0, tzinfo=UTC), 0, -10, 120, -5)]
    )
    assert clamped.latest_clear_pct == 0
    assert clamped.latest_cloudy_pct == 100
    assert clamped.latest_amber_pct == 0
    assert clamped.latest_run_day == 1
    assert clamped.stage == "peak_window"


def test_harvest_slot_dst_edge_cases_and_subsecond_guards() -> None:
    """Verify pre-midnight DST gaps, fold normalization, huge window_minutes, and sub-second dark."""
    nuuk = ZoneInfo("America/Nuuk")
    berlin = ZoneInfo("Europe/Berlin")

    # Pre-midnight DST spring-forward gap (America/Nuuk 2026-03-28 22:59 -> 2026-03-29 00:00)
    # At 2026-03-29 01:00 (-01:00) with lights_on=23:30 and 23.5h on, current cycle is 23h.
    nuuk_local = datetime(2026, 3, 29, 1, 0, tzinfo=nuuk)
    nuuk_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=nuuk_local.astimezone(UTC),
        local_dt=nuuk_local,
        lights_on_time=time(23, 30),
        hours_on=23.5,
    )
    assert nuuk_slot.is_available is True
    assert nuuk_slot.window_start_utc == datetime(2026, 3, 30, 23, 0, tzinfo=nuuk).astimezone(UTC)
    assert nuuk_slot.window_end_utc == datetime(2026, 3, 30, 23, 30, tzinfo=nuuk).astimezone(UTC)

    # Fall-back repeated hour (2026-10-25 02:15 CEST fold=0 vs CET fold=1) with lights_on=03:30
    fold0 = datetime(2026, 10, 25, 2, 15, fold=0, tzinfo=berlin)
    fold1 = datetime(2026, 10, 25, 2, 15, fold=1, tzinfo=berlin)
    slot_fold0 = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=fold0.astimezone(UTC),
        local_dt=fold0,
        lights_on_time=time(3, 30),
        hours_on=12.0,
    )
    slot_fold1 = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=fold1.astimezone(UTC),
        local_dt=fold1,
        lights_on_time=time(3, 30),
        hours_on=12.0,
    )
    assert slot_fold0.is_open_now is False
    assert slot_fold0.minutes_until_open == 15.0
    assert slot_fold1.is_open_now is True
    assert slot_fold1.minutes_until_close == 75.0

    # Spring-forward followed by fall-back with fold=1 on lights_on_time must normalize to fold=0.
    class _SpringThenFallTz(tzinfo):
        def utcoffset(self, dt: datetime | None) -> timedelta:
            if dt is None or dt.date() <= date(2026, 6, 14):
                return timedelta(0)
            if dt.date() == date(2026, 6, 15):
                return timedelta(hours=1)
            return timedelta(0) if dt.fold else timedelta(hours=1)

        def dst(self, dt: datetime | None) -> timedelta:
            return timedelta(0)

        def tzname(self, dt: datetime | None) -> str:
            return "SF"

    sf_tz = _SpringThenFallTz()
    sf_local = datetime(2026, 6, 14, 12, 0, tzinfo=sf_tz)
    sf_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=sf_local.astimezone(UTC),
        local_dt=sf_local,
        lights_on_time=time(2, 30, fold=1),
        hours_on=23.5,
    )
    assert sf_slot.is_available is True
    assert sf_slot.window_start_utc == datetime(2026, 6, 16, 1, 0, tzinfo=UTC)
    assert sf_slot.window_end_utc == datetime(2026, 6, 16, 1, 30, tzinfo=UTC)

    # Back-to-back 23h days with hours_on=23.5 leave no dark interval -> unavailable slot.
    class _ConsecutiveSpringTz(tzinfo):
        def utcoffset(self, dt: datetime | None) -> timedelta:
            if dt is None or dt.date() <= date(2026, 6, 14):
                return timedelta(0)
            if dt.date() == date(2026, 6, 15):
                return timedelta(hours=1)
            return timedelta(hours=2)

        def dst(self, dt: datetime | None) -> timedelta:
            return timedelta(0)

        def tzname(self, dt: datetime | None) -> str:
            return "CS"

    cs_tz = _ConsecutiveSpringTz()
    cs_local = datetime(2026, 6, 14, 12, 0, tzinfo=cs_tz)
    cs_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=cs_local.astimezone(UTC),
        local_dt=cs_local,
        lights_on_time=time(6, 0),
        hours_on=23.5,
    )
    assert cs_slot.is_available is False

    # Huge window_minutes clamps cleanly to dark_duration without OverflowError.
    naive_now = datetime(2026, 6, 15, 10, 0)
    huge_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=naive_now,
        local_dt=None,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        window_minutes=10**12,
    )
    assert huge_slot.is_available is True
    assert huge_slot.window_start_utc == datetime(2026, 6, 15, 18, 0, tzinfo=UTC)
    assert huge_slot.window_end_utc == datetime(2026, 6, 16, 6, 0, tzinfo=UTC)

    # Fractional-second dark period ceils slot_start into dark; sub-second dark is unavailable.
    now_utc = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    frac_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=23.999,
    )
    assert frac_slot.is_available is True
    assert frac_slot.window_start_utc == datetime(2026, 6, 16, 5, 59, 57, tzinfo=UTC)
    assert frac_slot.window_end_utc == datetime(2026, 6, 16, 6, 0, 0, tzinfo=UTC)

    subsec_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=23.9999,
    )
    assert subsec_slot.is_available is False


def test_drying_readiness_rejects_non_finite_and_implausible_sensors() -> None:
    """Out-of-range, non-finite, or zero-RH sensor faults must never fabricate readiness states."""
    for bad_rh in (float("nan"), float("inf"), float("-inf"), -5.0, 0.0, 120.0):
        res = evaluate_drying_readiness(has_lung_room=True, room_temp_c=19.0, room_rh_pct=bad_rh)
        assert res.status == "unavailable"
        assert res.temp_c == 19.0
        assert res.rh_pct is None

    for bad_temp in (float("nan"), float("inf"), float("-inf"), -50.0, 90.0):
        res = evaluate_drying_readiness(has_lung_room=True, room_temp_c=bad_temp, room_rh_pct=58.0)
        assert res.status == "unavailable"
        assert res.temp_c is None
        assert res.rh_pct == 58.0

    # Valid hazard on one sensor still warns even when the other sensor reports a fault value.
    warm_only = evaluate_drying_readiness(has_lung_room=True, room_temp_c=24.0, room_rh_pct=-5.0)
    assert warm_only.status == "warm"
    assert warm_only.temp_c == 24.0
    assert warm_only.rh_pct is None

    # Negative-zero temperature rounds to +0.0.
    cold_zero = evaluate_drying_readiness(has_lung_room=True, room_temp_c=-0.04, room_rh_pct=58.0)
    assert cold_zero.status == "cold"
    assert cold_zero.temp_c == 0.0
    assert math.copysign(1.0, cold_zero.temp_c) == 1.0
