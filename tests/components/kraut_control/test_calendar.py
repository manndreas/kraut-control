"""Tests for the read-only KrautControl Run-Plan calendar entity and planner."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta
from types import MappingProxyType
from typing import Final
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.calendar import CalendarEntityFeature, CalendarEvent
from homeassistant.const import EVENT_STATE_CHANGED, STATE_OFF, STATE_ON, Platform
from homeassistant.core import Event, EventStateChangedData, HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.calendar import (
    PARALLEL_UPDATES,
    KrautControlRunPlanCalendarEntity,
)
from custom_components.kraut_control.const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    DOMAIN,
    HARVEST_SLOT_END_OF_DARK,
    SENSOR_CALIBRATION_REMINDER_DAYS,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine import (
    GrowthPhase,
    HeatWaveAdvisory,
    LightsOnShiftState,
    OperatingMode,
    evaluate_harvest_readiness,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.persistence import (
    LastRunSummary,
    PhaseRecord,
    RunMetadata,
)
from custom_components.kraut_control.runs.calendar_plan import (
    build_run_plan_events,
    filter_events_in_range,
    select_current_or_next_event,
)

from ._helpers import async_noop_service, make_growbox_entry

_BASE_NOW: Final = "2026-06-15T12:00:00+00:00"
_BASE_DT: Final = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


async def _setup_calendar_growbox(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    *,
    name: str = "Calendar Tent",
    unique_id: str = "calendar_tent",
    genetics_type: str = "photoperiod",
    initial_phase: str = "early_veg",
    phase_day: int = 5,
    operating_mode: str = "autopilot",
    lights_on_time: str = "06:00:00",
    options: dict[str, object] | None = None,
    subentries_data: list[dict[str, object]] | None = None,
    now_iso: str = _BASE_NOW,
) -> tuple[str, str, KrautControlCoordinator]:
    """Set up a growbox entry and return ``(entry_id, calendar_entity_id, coordinator)``."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(now_iso)
    for dom, srvs in (("light", ("turn_on", "turn_off")), ("fan", ("turn_on", "turn_off"))):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, async_noop_service)

    hass.states.async_set("sensor.cal_temp", "24.0", {"friendly_name": "Canopy Temp"})
    hass.states.async_set("sensor.cal_rh", "58.0", {"friendly_name": "Canopy Humidity"})
    hass.states.async_set("light.cal_led", "on")

    entry = make_growbox_entry(
        name=name,
        unique_id=unique_id,
        temp_sensors=("sensor.cal_temp",),
        humidity_sensors=("sensor.cal_rh",),
        grow_light="light.cal_led",
        genetics_type=genetics_type,
        initial_phase=initial_phase,
        phase_day=phase_day,
        operating_mode=operating_mode,
        lights_on_time=lights_on_time,
        options=options,
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    cal_eid = ent_reg.async_get_entity_id(
        Platform.CALENDAR,
        DOMAIN,
        entity_unique_id(entry.entry_id, "run_plan"),
    )
    assert cal_eid is not None
    coord: KrautControlCoordinator = entry.runtime_data.coordinator
    return entry.entry_id, cal_eid, coord


def _events_by_uid_suffix(events: list[CalendarEvent], entry_id: str) -> dict[str, CalendarEvent]:
    """Index events by ``<kind>:<qualifier>`` after stripping ``<entry_id>:<run_id>:``."""
    indexed: dict[str, CalendarEvent] = {}
    prefix = f"{entry_id}:"
    for ev in events:
        assert ev.uid is not None and ev.uid.startswith(prefix)
        parts = ev.uid.split(":", 2)
        indexed[parts[2]] = ev
    return indexed


async def test_photoperiod_veg_run_events_and_flip_milestone(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Photoperiod veg emits history, active span, phase_end, upcoming chain, flip & harvest."""
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="early_veg",
        phase_day=5,
    )
    try:
        state = coord.stored_state
        state.current_run_metadata = RunMetadata(cultivar="Northern Lights")
        # Include: closed record with recipe, exact duplicate (deduped), same-day closed record
        # without duration_days (clamped to 1 day), repeated same-day record (disambiguated UID),
        # and an open phase record (ended_at=None, ignored by completed builder).
        seed_rec = PhaseRecord(
            phase="seedling",
            started_at=datetime(2026, 6, 1, 8, 0, tzinfo=UTC),
            ended_at=datetime(2026, 6, 11, 8, 0, tzinfo=UTC),
            duration_days=10,
            custom_recipe_name="Clone Dome",
        )
        same_day_rec = PhaseRecord(
            phase="seedling",
            started_at=datetime(2026, 6, 11, 9, 0, tzinfo=UTC),
            ended_at=datetime(2026, 6, 11, 10, 0, tzinfo=UTC),
            duration_days=None,
        )
        same_day_rec_2 = PhaseRecord(
            phase="seedling",
            started_at=datetime(2026, 6, 11, 11, 0, tzinfo=UTC),
            ended_at=datetime(2026, 6, 11, 12, 0, tzinfo=UTC),
            duration_days=0,
        )
        open_rec = PhaseRecord(
            phase="early_veg",
            started_at=datetime(2026, 6, 11, 12, 0, tzinfo=UTC),
            ended_at=None,
        )
        state.current_run_phase_history = [
            seed_rec,
            seed_rec,
            same_day_rec,
            same_day_rec_2,
            open_rec,
        ]

        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        by_key = _events_by_uid_suffix(events, entry_id)

        assert all(ev.location == "Calendar Tent" for ev in events)

        # Completed phases (deduplicated + disambiguated qualifier).
        comp_seed = by_key["phase_completed:seedling:2026-06-01"]
        assert comp_seed.start == date(2026, 6, 1)
        assert comp_seed.end == date(2026, 6, 11)
        assert "Clone Dome" in comp_seed.summary
        assert "Northern Lights" in (comp_seed.description or "")
        assert "10 d" in (comp_seed.description or "")

        comp_short_1 = by_key["phase_completed:seedling:2026-06-11"]
        comp_short_2 = by_key["phase_completed:seedling:2026-06-11:2"]
        assert comp_short_1.start == date(2026, 6, 11)
        assert comp_short_1.end == date(2026, 6, 12)
        assert comp_short_2.end == date(2026, 6, 12)

        # Active early_veg: phase_day=5 on 2026-06-15 -> started 2026-06-11, default 15 d -> 06-26.
        active_ev = by_key["phase_active:early_veg"]
        assert active_ev.start == date(2026, 6, 11)
        assert active_ev.end == date(2026, 6, 26)
        assert "genetics default plan" in (active_ev.description or "")

        phase_end = by_key["phase_end:early_veg"]
        assert phase_end.start == date(2026, 6, 26)
        assert phase_end.end == date(2026, 6, 27)

        # Upcoming chain: late_veg (10d), stretch (20d), early_flower (21d),
        # late_flower (7d), drying (14d).
        assert by_key["phase_planned:late_veg"].start == date(2026, 6, 26)
        assert by_key["phase_planned:late_veg"].end == date(2026, 7, 6)
        assert by_key["phase_planned:stretch"].start == date(2026, 7, 6)
        assert by_key["phase_planned:stretch"].end == date(2026, 7, 26)
        assert by_key["phase_planned:early_flower"].start == date(2026, 7, 26)
        assert by_key["phase_planned:late_flower"].start == date(2026, 8, 16)
        assert by_key["phase_planned:drying"].start == date(2026, 8, 23)
        assert by_key["phase_planned:drying"].end == date(2026, 9, 6)

        # Flip to flower milestone anchored to stretch start (2026-07-06).
        flip = by_key["milestone:flip_to_flower"]
        assert flip.start == date(2026, 7, 6)
        assert flip.end == date(2026, 7, 7)
        assert flip.summary == "Flip to flower (12/12)"

        # Harvest window anchored to flip_date (photoperiod default flower days 56–70).
        hw = by_key["milestone:harvest_window"]
        assert hw.start == date(2026, 7, 6) + timedelta(days=55)
        assert hw.end == date(2026, 7, 6) + timedelta(days=70)
        assert "56–70" in (hw.description or "")
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_overdue_phase_shifts_downstream_but_anchors_phase_end(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Overdue active phase extends through today and shifts downstream, keeping phase_end fixed."""
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="late_veg",
        phase_day=30,  # Default late_veg is 21d -> 9d overdue.
    )
    try:
        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        by_key = _events_by_uid_suffix(events, entry_id)

        # phase_day=30 on 2026-06-15 -> started 2026-05-17; default late_veg is 10d -> 2026-05-27.
        active = by_key["phase_active:late_veg"]
        assert active.start == date(2026, 5, 17)
        assert active.end == date(2026, 6, 16)  # today + 1

        # phase_end remains anchored at nominal_end (never drifts daily!).
        phase_end = by_key["phase_end:late_veg"]
        assert phase_end.start == date(2026, 5, 27)
        assert phase_end.end == date(2026, 5, 28)

        # Downstream stretch & flip shift forward to active_end (2026-06-16).
        assert by_key["phase_planned:stretch"].start == date(2026, 6, 16)
        assert by_key["milestone:flip_to_flower"].start == date(2026, 6, 16)
        assert by_key["milestone:harvest_window"].start == date(2026, 6, 16) + timedelta(days=55)
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_custom_phase_plan_updates_spans_and_descriptions(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Custom phase plan overrides update durations, flip date, and description provenance."""
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="early_veg",
        phase_day=1,
    )
    try:
        coord.stored_state.current_run_phase_plan = {
            "early_veg": 10,
            "late_veg": 12,
            "stretch": 10,
        }
        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        by_key = _events_by_uid_suffix(events, entry_id)

        active = by_key["phase_active:early_veg"]
        assert active.start == date(2026, 6, 15)
        assert active.end == date(2026, 6, 25)
        assert "custom phase plan" in (active.description or "")

        assert by_key["phase_planned:late_veg"].start == date(2026, 6, 25)
        assert by_key["phase_planned:late_veg"].end == date(2026, 7, 7)
        assert by_key["milestone:flip_to_flower"].start == date(2026, 7, 7)
        assert "custom phase plan" in (by_key["milestone:flip_to_flower"].description or "")
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_photoperiod_flowering_harvest_window_and_timed_slot(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Flowering run emits target-centered harvest window and timed pre-lights-on harvest slot."""
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="late_flower",
        phase_day=15,
        lights_on_time="06:00:00",
    )
    try:
        state = coord.stored_state
        state.flower_started_at = datetime(2026, 4, 20, 12, 0, tzinfo=UTC)
        state.completed_flower_days = 0
        state.current_run_metadata = RunMetadata(
            run_name="Summer Bloom",
            expected_harvest_day=63,
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        )
        state.harvest_ready_marked = True
        coord.bump_state_revision()

        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        by_key = _events_by_uid_suffix(events, entry_id)

        # No flip milestone once already flowering.
        assert "milestone:flip_to_flower" not in by_key

        # Harvest window: flower_day 57 on 2026-06-15 -> flower_day1 = 2026-04-20.
        # Target day 63 -> window days 58..68 -> start = 04-20 + 57d, end = 04-20 + 68d.
        hw = by_key["milestone:harvest_window"]
        assert hw.start == date(2026, 4, 20) + timedelta(days=57)
        assert hw.end == date(2026, 4, 20) + timedelta(days=68)
        assert "Target day 63" in (hw.description or "")
        assert "Marked harvest-ready" in (hw.description or "")

        # Timed end-of-dark harvest slot (04:00–06:00 UTC next morning).
        slot_events = [ev for ev in events if not ev.all_day]
        assert len(slot_events) == 1
        slot = slot_events[0]
        assert isinstance(slot.start, datetime)
        assert isinstance(slot.end, datetime)
        assert slot.start == datetime(2026, 6, 16, 4, 0, tzinfo=UTC)
        assert slot.end == datetime(2026, 6, 16, 6, 0, tzinfo=UTC)
        assert slot.summary == "Advisory harvest slot"

        # Unmarking harvest_ready suppresses the timed slot cleanly.
        state.harvest_ready_marked = False
        coord.bump_state_revision()
        events_unmarked = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        assert not [ev for ev in events_unmarked if not ev.all_day]
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_autoflower_run_and_missing_timestamp_fallbacks(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Autoflower omits flip milestone, anchors harvest to total_day, and handles None starts."""
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        genetics_type="autoflower",
        initial_phase="early_veg",
        phase_day=10,
    )
    try:
        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        by_key = _events_by_uid_suffix(events, entry_id)

        assert "milestone:flip_to_flower" not in by_key
        # Autoflower total_day harvest window (default 65–85) anchored to run_started_at (06-06).
        hw = by_key["milestone:harvest_window"]
        assert hw.start == date(2026, 6, 6) + timedelta(days=64)
        assert hw.end == date(2026, 6, 6) + timedelta(days=85)
        assert "Total days 65–85" in (hw.description or "")

        # Exercise coord.data=None and counters with run_started_at=None / phase_started_at=None.
        monkeypatch.setattr(coord, "data", None)
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            run_started_at=None,
            phase_started_at=None,
        )
        coord.bump_state_revision()
        fallback_events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        fb_by_key = _events_by_uid_suffix(fallback_events, entry_id)
        assert fb_by_key["phase_active:early_veg"].start == date(2026, 6, 15)
        assert fb_by_key["milestone:harvest_window"].start == date(2026, 6, 15) + timedelta(days=64)
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_post_harvest_drying_and_curing_merge_archived_history(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Drying and curing merge archived history and omit cultivation/harvest projections."""
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="drying",
        phase_day=3,
    )
    try:
        state = coord.stored_state
        archived_veg = PhaseRecord(
            phase="early_veg",
            started_at=datetime(2026, 4, 1, 8, 0, tzinfo=UTC),
            ended_at=datetime(2026, 4, 15, 8, 0, tzinfo=UTC),
            duration_days=14,
        )
        state.run_history.append(
            LastRunSummary(
                finished_at=datetime(2026, 6, 13, 8, 0, tzinfo=UTC),
                total_days=73,
                flower_days=56,
                total_energy_kwh=120.0,
                run_id=state.current_run_id,
                run_number=state.run_counter,
                phase_history=(archived_veg,),
            )
        )

        drying_events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        d_keys = _events_by_uid_suffix(drying_events, entry_id)
        assert "phase_completed:early_veg:2026-04-01" in d_keys
        assert "phase_active:drying" in d_keys
        assert "phase_end:drying" in d_keys
        assert "milestone:flip_to_flower" not in d_keys
        assert "milestone:harvest_window" not in d_keys
        assert not any(k.startswith("phase_planned:") for k in d_keys)

        # Transition to CURING with a closed drying record in current_run_phase_history.
        state.active_phase = GrowthPhase.CURING
        state.current_run_phase_history = [
            PhaseRecord(
                phase="drying",
                started_at=datetime(2026, 6, 1, 8, 0, tzinfo=UTC),
                ended_at=datetime(2026, 6, 12, 8, 0, tzinfo=UTC),
                duration_days=11,
            )
        ]
        curing_start = datetime(2026, 6, 12, 8, 0, tzinfo=UTC)
        state.counters = replace(state.counters, phase_started_at=curing_start)
        assert coord.data is not None
        coord.data = replace(
            coord.data,
            result=replace(coord.data.result, counters=state.counters),
        )

        curing_events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        c_keys = _events_by_uid_suffix(curing_events, entry_id)
        assert "phase_completed:early_veg:2026-04-01" in c_keys
        assert "phase_completed:drying:2026-06-01" in c_keys
        assert c_keys["phase_active:curing"].start == date(2026, 6, 12)
        assert c_keys["phase_active:curing"].end == date(2026, 6, 26)  # +14d
        assert "phase_end:curing" not in c_keys
        assert "milestone:harvest_window" not in c_keys

        # Curing without archived run (direct switch) still renders active curing cleanly.
        state.run_history.clear()
        curing_no_archive = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        c_no_arch_keys = _events_by_uid_suffix(curing_no_archive, entry_id)
        assert "phase_completed:early_veg:2026-04-01" not in c_no_arch_keys
        assert "phase_active:curing" in c_no_arch_keys
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_standby_mode_returns_no_events_and_off_state(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Standby mode emits zero run-plan events and keeps calendar entity OFF."""
    entry_id, cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        operating_mode="standby",
    )
    try:
        assert build_run_plan_events(hass, coord, now_utc=_BASE_DT) == []
        state = hass.states.get(cal_eid)
        assert state is not None
        assert state.state == STATE_OFF
        assert "message" not in state.attributes
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_lights_on_shift_and_grouped_sensor_recalibration_events(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Gradual lights-on shift and grouped sensor recalibration milestones emit accurately."""
    hass.states.async_set("sensor.cal_ir", "22.5", {"friendly_name": "IR Leaf Probe"})
    hass.states.async_set("sensor.cal_room_t", "20.0", {"friendly_name": "Lung Room Temp"})
    hass.states.async_set("sensor.cal_room_h", "50.0", {"friendly_name": "Lung Room Humidity"})
    hass.states.async_set("sensor.cal_jar_t", "19.5", {"friendly_name": "Jar Temp"})
    hass.states.async_set("sensor.cal_jar_h", "61.0", {"friendly_name": "Jar Humidity"})

    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.cal_ir",
            CONF_SENSOR_CALIBRATIONS: {
                # Two probes calibrated on the same date -> grouped into one multi-sensor event.
                "sensor.cal_temp": {"offset": 0.4, "calibrated_at": "2026-01-10"},
                "sensor.cal_room_t": {"offset": -0.3, "calibrated_at": "2026-01-10"},
                # Single probe on another date -> single-sensor event.
                "sensor.cal_jar_h": {"offset": 1.2, "calibrated_at": "2026-03-01"},
                # Calibrated offset without a verification date -> skipped.
                "sensor.cal_rh": {"offset": -1.0, "calibrated_at": None},
                # Invalid calibration date -> skipped cleanly.
                "sensor.cal_ir": {"offset": 0.2, "calibrated_at": "not-a-date"},
                # Unbound sensor -> ignored.
                "sensor.unbound_probe": {"offset": 0.5, "calibrated_at": "2026-02-02"},
            },
        },
        subentries_data=[
            {
                "subentry_id": "01CALSUBLUNG00000000000000",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Lung Room",
                "unique_id": "cal_lung",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Lung Room",
                        # Include duplicate sensor.cal_temp to cover deduplication branch.
                        CONF_ROOM_TEMP_SENSORS: ["sensor.cal_room_t", "sensor.cal_temp"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.cal_room_h"],
                    }
                ),
            },
            {
                "subentry_id": "01CALSUBJAR000000000000000",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "cal_jar",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Jar 1",
                        CONF_CONTAINER_TEMP_SENSOR: "sensor.cal_jar_t",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cal_jar_h",
                    }
                ),
            },
        ],
    )
    try:
        shift = LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(7, 0),
            target_time=time(10, 0),
            max_minutes_per_day=60,
            step_direction=1,
            next_step_at_utc=datetime(2026, 6, 16, 6, 0, tzinfo=UTC),
            total_steps=4,
            completed_steps=1,
        )
        coord.stored_state.counters = replace(coord.stored_state.counters, lights_on_shift=shift)
        assert coord.data is not None
        coord.data = replace(
            coord.data,
            result=replace(coord.data.result, counters=coord.stored_state.counters),
        )

        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        by_key = _events_by_uid_suffix(events, entry_id)

        shift_ev = by_key["lights_on_shift:1000"]
        assert shift_ev.start == date(2026, 6, 16)
        assert shift_ev.end == date(2026, 6, 19)  # 4 - 1 = 3 remaining steps
        assert "10:00" in shift_ev.summary
        assert "07:00 → 10:00 (1/4 steps)" in (shift_ev.description or "")

        due_multi = date(2026, 1, 10) + timedelta(days=SENSOR_CALIBRATION_REMINDER_DAYS)
        multi_ev = by_key[f"sensor_calibration:{due_multi.isoformat()}"]
        assert multi_ev.start == due_multi
        assert multi_ev.end == due_multi + timedelta(days=1)
        assert multi_ev.summary == "Sensor recalibration due (2 sensors)"
        assert "Canopy Temp, Lung Room Temp" in (multi_ev.description or "")

        due_one = date(2026, 3, 1) + timedelta(days=SENSOR_CALIBRATION_REMINDER_DAYS)
        one_ev = by_key[f"sensor_calibration:{due_one.isoformat()}"]
        assert one_ev.summary == "Sensor recalibration due: Jar Humidity"
        assert "Jar Humidity" in (one_ev.description or "")

        # Verify next_step_at_utc=None falls back to today cleanly.
        shift_no_next = replace(shift, next_step_at_utc=None)
        coord.stored_state.counters = replace(
            coord.stored_state.counters, lights_on_shift=shift_no_next
        )
        coord.data = replace(
            coord.data,
            result=replace(coord.data.result, counters=coord.stored_state.counters),
        )
        events_no_next = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        assert _events_by_uid_suffix(events_no_next, entry_id)["lights_on_shift:1000"].start == (
            date(2026, 6, 15)
        )
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_curing_subentry_without_temp_or_humidity_calibration(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Curing container without optional temp sensor skips cleanly when calibrations exist."""
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        options={
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.cal_temp": {"offset": 0.5, "calibrated_at": "2026-04-01"},
            }
        },
        subentries_data=[
            {
                "subentry_id": "01CALSUBJARNOTEMP000000000",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar Minimal",
                "unique_id": "cal_jar_min",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Jar Minimal",
                    }
                ),
            }
        ],
    )
    try:
        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        due = date(2026, 4, 1) + timedelta(days=SENSOR_CALIBRATION_REMINDER_DAYS)
        assert f"sensor_calibration:{due.isoformat()}" in _events_by_uid_suffix(events, entry_id)
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_select_current_or_next_event_precedence(hass: HomeAssistant) -> None:
    """Active timed slot beats 1-day milestone, which beats multi-day span; else earliest future."""
    await hass.config.async_set_time_zone("UTC")
    now_local = datetime(2026, 6, 15, 5, 0, tzinfo=UTC)

    multi_day = CalendarEvent(
        start=date(2026, 6, 1),
        end=date(2026, 6, 20),
        summary="Active phase",
        uid="u:multi",
    )
    one_day = CalendarEvent(
        start=date(2026, 6, 15),
        end=date(2026, 6, 16),
        summary="Planned end",
        uid="u:one_day",
    )
    timed_slot = CalendarEvent(
        start=datetime(2026, 6, 15, 4, 0, tzinfo=UTC),
        end=datetime(2026, 6, 15, 6, 0, tzinfo=UTC),
        summary="Harvest slot",
        uid="u:slot",
    )
    future_late = CalendarEvent(
        start=date(2026, 6, 25),
        end=date(2026, 7, 10),
        summary="Later",
        uid="u:late",
    )
    future_early = CalendarEvent(
        start=date(2026, 6, 20),
        end=date(2026, 6, 21),
        summary="Earlier",
        uid="u:early",
    )
    past = CalendarEvent(
        start=date(2026, 5, 1),
        end=date(2026, 5, 10),
        summary="Past",
        uid="u:past",
    )

    assert (
        select_current_or_next_event(
            [multi_day, one_day, timed_slot, future_early],
            now_local=now_local,
        )
        == timed_slot
    )
    assert (
        select_current_or_next_event([multi_day, one_day, future_early], now_local=now_local)
        == one_day
    )
    assert select_current_or_next_event([multi_day, future_early], now_local=now_local) == multi_day
    assert (
        select_current_or_next_event([past, future_late, future_early], now_local=now_local)
        == future_early
    )
    assert select_current_or_next_event([past], now_local=now_local) is None
    assert select_current_or_next_event([], now_local=now_local) is None


async def test_filter_events_in_range_half_open_boundaries(hass: HomeAssistant) -> None:
    """Range filtering uses half-open ``[start, end)`` overlap and deterministic sorting."""
    await hass.config.async_set_time_zone("UTC")
    before = CalendarEvent(
        start=date(2026, 6, 1),
        end=date(2026, 6, 10),  # ends right at start_date -> excluded
        summary="Before",
        uid="u:before",
    )
    inside_b = CalendarEvent(
        start=date(2026, 6, 12),
        end=date(2026, 6, 14),
        summary="Inside B",
        uid="u:b",
    )
    inside_a = CalendarEvent(
        start=date(2026, 6, 12),
        end=date(2026, 6, 13),
        summary="Inside A",
        uid="u:a",
    )
    spanning = CalendarEvent(
        start=date(2026, 6, 5),
        end=date(2026, 6, 25),
        summary="Spanning",
        uid="u:span",
    )
    after = CalendarEvent(
        start=date(2026, 6, 20),  # starts right at end_date -> excluded
        end=date(2026, 6, 22),
        summary="After",
        uid="u:after",
    )

    start_dt = datetime(2026, 6, 10, 0, 0, tzinfo=UTC)
    end_dt = datetime(2026, 6, 20, 0, 0, tzinfo=UTC)
    filtered = filter_events_in_range(
        [after, inside_b, before, inside_a, spanning],
        start_date=start_dt,
        end_date=end_dt,
    )
    assert [ev.uid for ev in filtered] == ["u:span", "u:a", "u:b"]
    assert filter_events_in_range([spanning], start_date=end_dt, end_date=start_dt) == []
    assert filter_events_in_range([spanning], start_date=start_dt, end_date=start_dt) == []


async def test_calendar_entity_recorder_safe_across_coordinator_ticks(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Repeated coordinator ticks without plan/date changes emit zero calendar state writes."""
    entry_id, cal_eid, coord = await _setup_calendar_growbox(hass, freezer)
    try:
        initial = hass.states.get(cal_eid)
        assert initial is not None
        assert initial.state == STATE_ON
        initial_attrs = dict(initial.attributes)

        changes: list[Event[EventStateChangedData]] = []
        unsub = hass.bus.async_listen(
            EVENT_STATE_CHANGED,
            lambda ev: changes.append(ev) if ev.data.get("entity_id") == cal_eid else None,
        )
        try:
            for offset_s in (30, 60, 90):
                freezer.move_to(_BASE_DT + timedelta(seconds=offset_s))
                await coord.async_refresh()
                await hass.async_block_till_done()
        finally:
            unsub()

        assert changes == []
        latest = hass.states.get(cal_eid)
        assert latest is not None
        assert latest.state == initial.state
        assert dict(latest.attributes) == initial_attrs
    finally:
        await hass.config_entries.async_unload(entry_id)


@pytest.mark.parametrize(
    ("language", "expected_flip", "expected_hw"),
    [
        ("en", "Flip to flower (12/12)", "Expected harvest window"),
        ("de", "Umstellung auf Blüte (12/12)", "Erwartetes Erntefenster"),
        ("de-AT", "Umstellung auf Blüte (12/12)", "Erwartetes Erntefenster"),
    ],
)
async def test_calendar_localization_en_de_and_regional_de(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    language: str,
    expected_flip: str,
    expected_hw: str,
) -> None:
    """Calendar summaries and descriptions localize via hass.config.language."""
    hass.config.language = language
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="early_veg",
        phase_day=3,
    )
    try:
        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        by_key = _events_by_uid_suffix(events, entry_id)
        assert by_key["milestone:flip_to_flower"].summary == expected_flip
        assert by_key["milestone:harvest_window"].summary == expected_hw
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_calendar_entity_setup_and_get_events_service(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Calendar entity exposes read-only features and responds to ``calendar.get_events``."""
    assert PARALLEL_UPDATES == 0
    entry_id, cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="early_veg",
        phase_day=5,
    )
    try:
        state = hass.states.get(cal_eid)
        assert state is not None
        assert state.state == STATE_ON
        assert state.attributes["supported_features"] == CalendarEntityFeature(0)
        assert state.attributes["message"] == "Early veg (active)"
        assert state.attributes["all_day"] is True
        assert state.attributes["location"] == "Calendar Tent"

        # Verify standalone entity fallback when hass has not yet been attached (both with
        # live coordinator tick data and when coordinator.data is None).
        standalone = KrautControlRunPlanCalendarEntity(coord)
        assert standalone.hass is None
        standalone_ev = standalone.event
        assert standalone_ev is not None
        assert standalone_ev.summary == "Early veg (active)"

        saved_data = coord.data
        monkeypatch.setattr(coord, "data", None)
        fallback_ev = standalone.event
        assert fallback_ev is not None
        assert fallback_ev.summary == "Early veg (active)"
        monkeypatch.setattr(coord, "data", saved_data)

        # End-to-end Home Assistant calendar.get_events service call.
        response = await hass.services.async_call(
            "calendar",
            "get_events",
            {
                "entity_id": cal_eid,
                "start_date_time": "2026-06-01T00:00:00+00:00",
                "end_date_time": "2026-10-01T00:00:00+00:00",
            },
            blocking=True,
            return_response=True,
        )
        assert isinstance(response, dict)
        entity_payload = response[cal_eid]
        assert isinstance(entity_payload, dict)
        returned = entity_payload["events"]
        assert isinstance(returned, list)
        summaries = [item["summary"] for item in returned]
        assert "Early veg (active)" in summaries
        assert "Planned end of Early veg" in summaries
        assert "Flip to flower (12/12)" in summaries
        assert "Expected harvest window" in summaries
        assert "Drying (60/60) (planned)" in summaries
        # Confirm dt_util.now() default path in build_run_plan_events works cleanly too.
        default_now_events = build_run_plan_events(hass, coord)
        assert len(default_now_events) == len(returned)
        assert dt_util.utcnow() == _BASE_DT
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_calendar_midnight_and_harvest_slot_alarms_have_no_off_glitch(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Point-in-time midnight and harvest-slot-end alarms evaluate fresh wall time without on->off->on."""
    entry_id, cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="late_flower",
        phase_day=10,
        lights_on_time="06:00:00",
        now_iso="2026-06-15T23:59:45+00:00",
    )
    try:
        # 1) Midnight boundary: active phase ends at 2026-06-16T00:00:00 while tick is still 23:59:45.
        coord.stored_state.current_run_phase_plan = {"late_flower": 10}
        coord.bump_state_revision()
        await coord.async_refresh()
        await hass.async_block_till_done()

        comp = hass.data["entity_components"]["calendar"]
        cal_entity = comp.get_entity(cal_eid)
        assert isinstance(cal_entity, KrautControlRunPlanCalendarEntity)

        pre_mid = hass.states.get(cal_eid)
        assert pre_mid is not None and pre_mid.state == STATE_ON

        # Advance wall clock to midnight BEFORE next coordinator tick; fire entity write (simulating alarm).
        freezer.move_to("2026-06-16T00:00:00+00:00")
        cal_entity.async_write_ha_state()
        at_mid = hass.states.get(cal_eid)
        assert at_mid is not None
        assert at_mid.state == STATE_ON
        assert at_mid.attributes["start_time"].startswith("2026-06-16")

        # 2) Harvest slot start & end boundaries BEFORE next coordinator tick.
        coord.stored_state.flower_started_at = datetime(2026, 4, 20, 12, 0, tzinfo=UTC)
        coord.stored_state.current_run_metadata = RunMetadata(
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        )
        coord.stored_state.harvest_ready_marked = True
        coord.bump_state_revision()

        # Tick at 03:59:45 (15s before 04:00-06:00 harvest slot starts).
        freezer.move_to("2026-06-16T03:59:45+00:00")
        await coord.async_refresh()
        await hass.async_block_till_done()
        pre_slot = hass.states.get(cal_eid)
        assert pre_slot is not None and pre_slot.state == STATE_ON

        # Wall clock crosses 04:00:00 before next tick -> immediately selects active harvest slot.
        freezer.move_to("2026-06-16T04:00:00+00:00")
        cal_entity.async_write_ha_state()
        at_slot_start = hass.states.get(cal_eid)
        assert at_slot_start is not None
        assert at_slot_start.state == STATE_ON
        assert at_slot_start.attributes["message"] == "Advisory harvest slot"

        # Tick at 05:59:45 (15s before 06:00:00 harvest slot ends).
        freezer.move_to("2026-06-16T05:59:45+00:00")
        await coord.async_refresh()
        await hass.async_block_till_done()
        in_slot = hass.states.get(cal_eid)
        assert in_slot is not None
        assert in_slot.attributes["message"] == "Advisory harvest slot"

        # Wall clock crosses 06:00:00 before next tick -> stays ON with fresh non-expired event!
        freezer.move_to("2026-06-16T06:00:00+00:00")
        cal_entity.async_write_ha_state()
        at_slot_end = hass.states.get(cal_eid)
        assert at_slot_end is not None
        assert at_slot_end.state == STATE_ON
        assert at_slot_end.attributes["message"] != "Advisory harvest slot"
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_calendar_skips_redundant_writes_on_unchanged_ticks_and_pushes_on_changes(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Unchanged 30 s ticks skip async_write_ha_state & harvest recomputes; changes push immediately."""
    entry_id, cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="early_veg",
        phase_day=5,
    )
    try:
        comp = hass.data["entity_components"]["calendar"]
        cal_entity = comp.get_entity(cal_eid)
        assert isinstance(cal_entity, KrautControlRunPlanCalendarEntity)

        # 1) Unchanged intra-day ticks skip async_write_ha_state AND hit harvest cache (0 extra evals).
        with (
            patch.object(
                cal_entity,
                "async_write_ha_state",
                wraps=cal_entity.async_write_ha_state,
            ) as spy_write,
            patch(
                "custom_components.kraut_control.coordinator.read_models.harvest.evaluate_harvest_readiness",
                wraps=evaluate_harvest_readiness,
            ) as spy_harvest,
        ):
            # Re-deliver current coordinator data without changing tick timestamps -> 0 harvest calls!
            coord.async_update_listeners()
            assert spy_write.call_count == 0
            assert spy_harvest.call_count == 0

            # Advance 30 s ticks with no plan/shift/heat-wave change -> still 0 state writes!
            for offset_s in (30, 60):
                freezer.move_to(_BASE_DT + timedelta(seconds=offset_s))
                await coord.async_refresh()
                await hass.async_block_till_done()
            assert spy_write.call_count == 0

            # 2) Future heat-wave advisory appears -> signature changes -> immediate push!
            assert coord.data is not None
            advisory = HeatWaveAdvisory(
                severity="warning",
                start_date=date(2026, 6, 18),
                end_date=date(2026, 6, 19),
                peak_date=date(2026, 6, 19),
                peak_temp_c=35.0,
                threshold_c=28.0,
                excess_c=7.0,
                hot_days_count=2,
                days_until_start=3,
                cooling_limited=True,
                recommendations=("pre_cool_lung_room",),
                suggested_lights_on_time=None,
                source_entity_id="weather.home",
            )
            coord.data = replace(
                coord.data,
                result=replace(coord.data.result, heat_wave_advisory=advisory),
            )
            coord.async_update_listeners()
            assert spy_write.call_count == 1

            # 3) Gradual lights-on shift starts -> immediate push!
            shift = LightsOnShiftState(
                start_time=time(6, 0),
                current_time=time(7, 0),
                target_time=time(10, 0),
                max_minutes_per_day=60,
                step_direction=1,
                next_step_at_utc=datetime(2026, 6, 16, 6, 0, tzinfo=UTC),
                total_steps=4,
                completed_steps=1,
            )
            coord.stored_state.counters = replace(
                coord.stored_state.counters, lights_on_shift=shift
            )
            coord.data = replace(
                coord.data,
                result=replace(coord.data.result, counters=coord.stored_state.counters),
            )
            coord.async_update_listeners()
            assert spy_write.call_count == 2

            # 4) Availability flip -> immediate push!
            coord.last_update_success = False
            coord.async_update_listeners()
            assert spy_write.call_count == 3
            coord.last_update_success = True
            coord.async_update_listeners()
            assert spy_write.call_count == 4
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_finish_run_drying_then_curing_preserves_completed_drying_calendar_event(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """finish_run(DRYING) -> finish_run(CURING) keeps completed Drying between Late flower and Curing."""
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="late_flower",
        phase_day=12,
        now_iso="2026-06-15T12:00:00+00:00",
    )
    try:
        # 1) Finish cultivation -> enter Drying (archives run with Late flower closed).
        await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
        await hass.async_block_till_done()
        assert coord.stored_state.active_phase.value == GrowthPhase.DRYING.value

        # 2) Dry for 9 days, then finish Drying -> enter Curing.
        freezer.move_to("2026-06-24T12:00:00+00:00")
        await coord.async_finish_run(next_phase=GrowthPhase.CURING, save_export=False)
        await hass.async_block_till_done()
        assert coord.stored_state.active_phase.value == GrowthPhase.CURING.value
        # Re-enable active jar monitoring (finish_run(CURING) parks the tent in Standby).
        coord.stored_state.operating_mode = OperatingMode.AUTOPILOT

        curing_now = datetime(2026, 6, 25, 12, 0, tzinfo=UTC)
        freezer.move_to(curing_now.isoformat())
        events = build_run_plan_events(hass, coord, now_utc=curing_now)
        by_key = _events_by_uid_suffix(events, entry_id)

        assert "phase_completed:late_flower:2026-06-04" in by_key
        assert "phase_completed:drying:2026-06-15" in by_key
        assert "phase_active:curing" in by_key

        late_flower_ev = by_key["phase_completed:late_flower:2026-06-04"]
        drying_ev = by_key["phase_completed:drying:2026-06-15"]
        curing_ev = by_key["phase_active:curing"]

        assert drying_ev.summary == "Drying (60/60) (completed)"
        assert drying_ev.start == date(2026, 6, 15)
        assert drying_ev.end == date(2026, 6, 24)
        assert late_flower_ev.end <= drying_ev.start <= drying_ev.end <= curing_ev.start
    finally:
        await hass.config_entries.async_unload(entry_id)


async def test_calendar_mother_mode_and_propagation_phase(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Mother mode emits open-ended active span without flip/harvest; propagation keeps flip."""
    # 1) Mother mode: open-ended active span + completed phases + calibration; NO flip/harvest/upcoming.
    entry_id, _cal_eid, coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="early_veg",
        phase_day=10,
        options={
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.cal_temp": {"offset": 0.2, "calibrated_at": "2026-06-01"},
            }
        },
    )
    try:
        await coord.async_update_run_metadata(run_type="mother")
        events = build_run_plan_events(hass, coord, now_utc=_BASE_DT)
        by_key = _events_by_uid_suffix(events, entry_id)

        assert "phase_active:early_veg" in by_key
        mother_ev = by_key["phase_active:early_veg"]
        assert "Mother plant" in mother_ev.summary
        assert mother_ev.description is not None
        assert "Perpetual vegetative mother plant" in mother_ev.description
        assert isinstance(mother_ev.start, date) and isinstance(mother_ev.end, date)
        assert mother_ev.end == _BASE_DT.date() + timedelta(days=30)

        # Rolling horizon stays 30 days ahead of today even on day 45+ of a perpetual mother.
        day_45_now = _BASE_DT + timedelta(days=35)
        day_45_events = build_run_plan_events(hass, coord, now_utc=day_45_now)
        day_45_ev = _events_by_uid_suffix(day_45_events, entry_id)["phase_active:early_veg"]
        assert day_45_ev.end == day_45_now.date() + timedelta(days=30)

        assert not any(key.startswith("phase_end:") for key in by_key)
        assert not any(key.startswith("phase_planned:") for key in by_key)
        assert "milestone:flip_to_flower" not in by_key
        assert "milestone:harvest_window" not in by_key
        assert not any(key.startswith("harvest_slot:") for key in by_key)
        assert any(key.startswith("sensor_calibration:") for key in by_key)
    finally:
        await hass.config_entries.async_unload(entry_id)

    # 2) Standard run starting in Propagation includes flip_to_flower and harvest window.
    prop_entry_id, _prop_cal, prop_coord = await _setup_calendar_growbox(
        hass,
        freezer,
        initial_phase="propagation",
        phase_day=2,
    )
    try:
        prop_events = build_run_plan_events(hass, prop_coord, now_utc=_BASE_DT)
        prop_by_key = _events_by_uid_suffix(prop_events, prop_entry_id)
        assert "phase_active:propagation" in prop_by_key
        assert "phase_end:propagation" in prop_by_key
        assert "phase_planned:seedling" in prop_by_key
        assert "milestone:flip_to_flower" in prop_by_key
        assert "milestone:harvest_window" in prop_by_key
    finally:
        await hass.config_entries.async_unload(prop_entry_id)
