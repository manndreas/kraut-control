"""Unit tests for ``kraut_control/nav_summary`` widget payload builder."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from typing import cast
from unittest.mock import MagicMock, patch

from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.adapters import HardwareAdapter
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DEVICE_BINDINGS,
    CONF_HUMIDITY_SENSORS,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
)
from custom_components.kraut_control.coordinator.read_models import CarbonFilterWear
from custom_components.kraut_control.engine import ActuatorRole, ActuatorStateSnapshot
from custom_components.kraut_control.frontend.const import WS_TYPE_NAV_SUMMARY
from custom_components.kraut_control.frontend.schemas import NavSummaryPayload
from custom_components.kraut_control.frontend.widgets.nav import (
    _collect_actuator_summary,
    _count_configured_sensors,
    _is_snapshot_paused,
    build_nav_summary_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.persistence import (
    JournalMedia,
    RunJournalEntry,
    TrichomeReading,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry


class _StubAdapter:
    """Minimal adapter stub exercising edge-case actuator IDs and snapshots."""

    def __init__(
        self,
        *,
        actuator_id: str,
        watched_entity_ids: tuple[object, ...],
        snapshot: ActuatorStateSnapshot,
        mode_conflict: bool = False,
    ) -> None:
        self.actuator_id = actuator_id
        self.watched_entity_ids = watched_entity_ids
        self._snapshot = snapshot
        self._mode_conflict = mode_conflict

    def read_snapshot(self, *, now_utc: datetime) -> ActuatorStateSnapshot:
        """Return preconfigured snapshot after verifying UTC-aware clock input."""
        assert now_utc.tzinfo is UTC
        return self._snapshot

    def has_controller_mode_conflict(self) -> bool:
        """Return configured mode-conflict state."""
        return self._mode_conflict


async def test_nav_summary_not_found_unloaded_and_whitespace_args(
    hass: HomeAssistant,
) -> None:
    """Missing, unloaded, or disabled growboxes return typed ``found=False`` payloads."""
    hass.config.language = "de"

    # No configured entries: whitespace-only language must inherit HA's locale ("de").
    empty = build_nav_summary_response(hass, language="   ", growbox="   ", entity_id="   ")
    assert empty["found"] is False
    assert empty["language"] == "de"
    assert empty["empty_message"]
    assert_matches_typeddict(empty, NavSummaryPayload, label="nav_empty_default_lang")

    # Explicit unknown growbox names appear in the localized empty message.
    missing = build_nav_summary_response(hass, growbox="  Ghost Box  ", language="en")
    assert missing["found"] is False
    assert missing["language"] == "en"
    assert "Ghost Box" in missing["empty_message"]
    assert_matches_typeddict(missing, NavSummaryPayload, label="nav_missing_named")

    # An entry added to HA but not loaded is ignored by widget resolution.
    unloaded = make_growbox_entry(name="Unloaded Tent")
    unloaded.add_to_hass(hass)
    unloaded_res = build_nav_summary_response(hass, growbox="Unloaded Tent", language="en")
    assert unloaded_res["found"] is False
    assert "Unloaded Tent" in unloaded_res["empty_message"]
    assert_matches_typeddict(unloaded_res, NavSummaryPayload, label="nav_unloaded")


async def test_nav_summary_cold_boot_and_context_resolution(
    hass: HomeAssistant,
) -> None:
    """Cold-boot ``coordinator.data is None`` falls back cleanly to stored counters."""
    hass.config.language = "de"
    hass.states.async_set("sensor.na_t", "24.0")
    hass.states.async_set("sensor.na_h", "55.0")
    hass.states.async_set("fan.na_exhaust", STATE_ON, {"percentage": 50})
    hass.states.async_set("sensor.nb_t", "23.0")
    hass.states.async_set("sensor.nb_h", "50.0")
    hass.states.async_set("camera.nb_cam", "idle")

    entry_a = make_growbox_entry(
        name="Tent Alpha",
        temp_sensors=("sensor.na_t",),
        humidity_sensors=("sensor.na_h",),
        exhaust_fan="fan.na_exhaust",
    )
    entry_b = make_growbox_entry(
        name="Tent Beta",
        temp_sensors=("sensor.nb_t",),
        humidity_sensors=("sensor.nb_h",),
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.nb_cam", "label": "Top Cam"}]},
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    await hass.async_block_till_done()
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()

    # Blank args fall back to HA language ("de") and first loaded entry.
    default_res = build_nav_summary_response(hass, language="  ", growbox="  ", entity_id="  ")
    assert default_res["found"] is True
    assert default_res["language"] == "de"
    assert default_res["entry_id"] == entry_a.entry_id
    assert default_res["growbox"] == "Tent Alpha"
    assert_matches_typeddict(default_res, NavSummaryPayload, label="nav_default_first")

    # Resolve second tent by padded entity_id.
    entity_reg = er.async_get(hass)
    beta_status_uid = entity_unique_id(entry_b.entry_id, "status")
    beta_status_eid = next(
        item.entity_id
        for item in er.async_entries_for_config_entry(entity_reg, entry_b.entry_id)
        if item.unique_id == beta_status_uid
    )
    by_eid = build_nav_summary_response(hass, entity_id=f"  {beta_status_eid}  ", language="en")
    assert by_eid["found"] is True
    assert by_eid["entry_id"] == entry_b.entry_id
    assert by_eid["has_camera"] is True
    assert by_eid["status_entity_id"] == beta_status_eid
    assert by_eid["carbon_filter_status"] is None
    assert by_eid["carbon_filter_wear_pct"] is None
    assert by_eid["carbon_filter_entity_id"] is None
    assert_matches_typeddict(by_eid, NavSummaryPayload, label="nav_by_entity_id")

    # Simulate cold boot before the first refresh finishes (coordinator.data is None).
    coord_a = entry_a.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    orig_data = coord_a.data
    orig_counters = coord_a.stored_state.counters
    try:
        coord_a.data = None
        coord_a.stored_state.counters = replace(
            orig_counters,
            run_started_at=now - timedelta(days=6),
            carbon_filter_wear_hours=6800.0,
        )
        with patch(
            "custom_components.kraut_control.frontend.widgets.nav.dt_util.utcnow",
            return_value=now,
        ):
            cold = build_nav_summary_response(hass, growbox="  Tent Alpha  ", language="en")
        assert cold["found"] is True
        assert cold["run_day"] == 7
        assert cold["carbon_filter_status"] == "warning"
        assert cold["carbon_filter_wear_pct"] == 85.0
        assert cold["devices_total"] == 1
        assert cold["devices_active"] == 1
        assert_matches_typeddict(cold, NavSummaryPayload, label="nav_cold_boot")

        # Unknown or future run_started_at clamps run_day to 1.
        for start in (None, now + timedelta(days=3)):
            coord_a.stored_state.counters = replace(orig_counters, run_started_at=start)
            with patch(
                "custom_components.kraut_control.frontend.widgets.nav.dt_util.utcnow",
                return_value=now,
            ):
                clamped = build_nav_summary_response(hass, growbox="Tent Alpha", language="en")
            assert clamped["run_day"] == 1
    finally:
        coord_a.data = orig_data
        coord_a.stored_state.counters = orig_counters


async def test_nav_summary_device_counters_dual_role_and_watched_dedup(
    hass: HomeAssistant,
) -> None:
    """Device tally deduplicates physical entities, suppresses active on fault, and cleans IDs."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    hass.states.async_set("light.grow", STATE_ON)
    hass.states.async_set("switch.circ", STATE_OFF)
    hass.states.async_set("switch.dead", STATE_UNAVAILABLE)
    hass.states.async_set("number.uis_speed", "5")
    hass.states.async_set("select.uis_mode", "VPD")
    hass.states.async_set("climate.split", "heat")

    adapters = [
        # Blank actuator_id is ignored rather than counting a phantom device.
        _StubAdapter(
            actuator_id="   ",
            watched_entity_ids=("switch.ignored",),
            snapshot=ActuatorStateSnapshot(
                actuator_id="   ",
                role=ActuatorRole.CIRCULATION_FAN,
                is_on=True,
                level_pct=100.0,
            ),
        ),
        # Active running device with whitespace/blank/mixed-case duplicate watched IDs.
        _StubAdapter(
            actuator_id="  light.grow  ",
            watched_entity_ids=("  LIGHT.GROW  ", "", "   ", "light.grow"),
            snapshot=ActuatorStateSnapshot(
                actuator_id="light.grow",
                role=ActuatorRole.GROW_LIGHT,
                is_on=True,
                level_pct=80.0,
            ),
        ),
        # Idle off device (not active, not paused, not fault).
        _StubAdapter(
            actuator_id="switch.circ",
            watched_entity_ids=("switch.circ",),
            snapshot=ActuatorStateSnapshot(
                actuator_id="switch.circ",
                role=ActuatorRole.CIRCULATION_FAN,
                is_on=False,
                level_pct=0.0,
            ),
        ),
        # Unavailable device that is also permanently excluded (counts paused + fault, not active).
        _StubAdapter(
            actuator_id="switch.dead",
            watched_entity_ids=("switch.dead",),
            snapshot=ActuatorStateSnapshot(
                actuator_id="switch.dead",
                role=ActuatorRole.HUMIDIFIER,
                is_on=True,
                level_pct=100.0,
                excluded=True,
                excluded_until=None,
            ),
        ),
        # External controller mode conflict suppresses active even when entity is available & on.
        _StubAdapter(
            actuator_id="number.uis_speed",
            watched_entity_ids=("number.uis_speed", "select.uis_mode"),
            snapshot=ActuatorStateSnapshot(
                actuator_id="number.uis_speed",
                role=ActuatorRole.EXHAUST_FAN,
                is_on=True,
                level_pct=50.0,
            ),
            mode_conflict=True,
        ),
        # Dual-role physical climate entity: heater active, cooler mode-conflict -> fault wins.
        _StubAdapter(
            actuator_id="  heater:Climate.Split  ",
            watched_entity_ids=("climate.split",),
            snapshot=ActuatorStateSnapshot(
                actuator_id="heater:Climate.Split",
                role=ActuatorRole.HEATER,
                is_on=True,
                level_pct=100.0,
            ),
        ),
        _StubAdapter(
            actuator_id="cooler:climate.split",
            watched_entity_ids=("CLIMATE.SPLIT",),
            snapshot=ActuatorStateSnapshot(
                actuator_id="cooler:climate.split",
                role=ActuatorRole.COOLER,
                is_on=False,
                level_pct=0.0,
                manual_hold_until=now + timedelta(minutes=15),
            ),
            mode_conflict=True,
        ),
    ]

    summary = _collect_actuator_summary(
        hass,
        cast(list[HardwareAdapter], adapters),
        now_utc=now,
    )
    assert summary.total == 5
    assert summary.active == 1  # only light.grow; climate.split suppressed by cooler fault
    assert summary.paused == 2  # switch.dead (excluded) + climate.split (held)
    assert summary.fault == 3  # switch.dead (unavail) + uis_speed (conflict) + climate.split
    assert summary.entity_ids == [
        "light.grow",
        "switch.circ",
        "switch.dead",
        "number.uis_speed",
        "select.uis_mode",
        "climate.split",
    ]


async def test_nav_summary_utc_safety_with_naive_and_offset_timestamps(
    hass: HomeAssistant,
) -> None:
    """Naive and non-UTC timestamps never raise TypeError during pause or run_day checks."""
    utc_now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    naive_now = datetime(2026, 6, 15, 12, 0)
    plus_two = timezone(timedelta(hours=2))

    # Active and expired naive deadlines compared against aware UTC now.
    assert _is_snapshot_paused(
        ActuatorStateSnapshot(
            actuator_id="switch.a",
            role=ActuatorRole.HEATER,
            is_on=True,
            level_pct=100.0,
            excluded=True,
            excluded_until=datetime(2026, 6, 15, 13, 0),
        ),
        utc_now,
    )
    assert not _is_snapshot_paused(
        ActuatorStateSnapshot(
            actuator_id="switch.a",
            role=ActuatorRole.HEATER,
            is_on=True,
            level_pct=100.0,
            excluded=True,
            excluded_until=datetime(2026, 6, 15, 11, 0),
        ),
        utc_now,
    )
    # Permanent exclusion (excluded_until=None) and non-UTC offset manual hold.
    assert _is_snapshot_paused(
        ActuatorStateSnapshot(
            actuator_id="switch.a",
            role=ActuatorRole.HEATER,
            is_on=False,
            level_pct=0.0,
            excluded=True,
            excluded_until=None,
        ),
        naive_now,
    )
    assert _is_snapshot_paused(
        ActuatorStateSnapshot(
            actuator_id="switch.a",
            role=ActuatorRole.HEATER,
            is_on=False,
            level_pct=0.0,
            manual_hold_until=datetime(2026, 6, 15, 14, 30, tzinfo=plus_two),
        ),
        naive_now,
    )
    assert not _is_snapshot_paused(
        ActuatorStateSnapshot(
            actuator_id="switch.a",
            role=ActuatorRole.HEATER,
            is_on=False,
            level_pct=0.0,
            manual_hold_until=datetime(2026, 6, 15, 13, 30, tzinfo=plus_two),
        ),
        utc_now,
    )

    # End-to-end build with patched naive dt_util.utcnow(), naive run_started_at, and naive media.
    hass.states.async_set("sensor.tz_t", "24.0")
    hass.states.async_set("sensor.tz_h", "55.0")
    hass.states.async_set("switch.tz_fan", STATE_ON)
    entry = make_growbox_entry(
        name="TZ Tent",
        temp_sensors=("sensor.tz_t",),
        humidity_sensors=("sensor.tz_h",),
        circulation_fans=("switch.tz_fan",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=datetime(2026, 6, 10, 12, 0),
    )
    if coord.data is not None:
        coord.data = replace(
            coord.data,
            result=replace(coord.data.result, counters=coord.stored_state.counters),
        )
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="j-naive",
            timestamp_utc=datetime(2026, 6, 12, 10, 0),
            run_day=3,
            phase="early_veg",
            phase_day=3,
            tags=("snapshot",),
            content="Naive timestamp note",
            media=(
                JournalMedia(
                    file_path="snapshots/tz_tent/run-1/naive.jpg",
                    captured_at=datetime(2026, 6, 12, 10, 0),
                ),
            ),
        )
    ]

    with patch(
        "custom_components.kraut_control.frontend.widgets.nav.dt_util.utcnow",
        return_value=naive_now,
    ):
        payload = build_nav_summary_response(hass, growbox="TZ Tent", language="en")
    assert payload["found"] is True
    assert payload["run_day"] == 6
    assert payload["snapshot_count"] == 1
    assert payload["journal_count"] == 1
    assert_matches_typeddict(payload, NavSummaryPayload, label="nav_naive_timestamps")


async def test_nav_summary_sensors_cameras_journal_akf_and_numeric_guards(
    hass: HomeAssistant,
) -> None:
    """Sensor counting, camera validation, journal counting, AKF wear, and numeric guards."""
    # Direct _count_configured_sensors edge cases: string, iterable, case-dedup, invalid types.
    assert _count_configured_sensors({}) == 0
    assert _count_configured_sensors({CONF_TEMP_SENSORS: "  sensor.t1  "}) == 1
    assert (
        _count_configured_sensors(
            {
                CONF_TEMP_SENSORS: ["sensor.t1", "Sensor.T1", "  ", "", None, 42],
                CONF_HUMIDITY_SENSORS: ("SENSOR.T1", "sensor.h1"),
            }
        )
        == 2
    )
    assert (
        _count_configured_sensors(
            {
                CONF_TEMP_SENSORS: 123,
                CONF_HUMIDITY_SENSORS: {"entity_id": "sensor.fake"},
            }
        )
        == 0
    )
    assert (
        _count_configured_sensors(
            {
                CONF_TEMP_SENSORS: b"sensor.bytes",
                CONF_HUMIDITY_SENSORS: True,
            }
        )
        == 0
    )

    # Full growbox covering AKF enabled/disabled, numeric guards, journal counts, cameras, sidebar.
    hass.states.async_set("sensor.g_t", "24.2")
    hass.states.async_set("sensor.g_h", "52.0")
    hass.states.async_set("fan.g_exh", STATE_ON, {"percentage": 40})
    entry = make_growbox_entry(
        name="Guard Tent",
        temp_sensors=("sensor.g_t",),
        humidity_sensors=("sensor.g_h",),
        exhaust_fan="fan.g_exh",
        options={
            # Malformed camera config must resolve to has_camera=False.
            CONF_TENT_CAMERAS: ["  ", "sensor.not_a_cam", {"entity_id": "  "}],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Enable the optional carbon_filter_wear_hours sensor in entity registry to cover entity lookup.
    entity_reg = er.async_get(hass)
    akf_uid = entity_unique_id(entry.entry_id, "carbon_filter_wear_hours")
    akf_reg = next(
        item
        for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
        if item.unique_id == akf_uid
    )
    entity_reg.async_update_entity(akf_reg.entity_id, disabled_by=None)

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    shared_path = "snapshots/guard_tent/run-1/shared.jpg"
    coord.stored_state.current_run_journal = [
        # Bare photo-only snapshot (whitespace content) -> 1 photo, 0 notes.
        RunJournalEntry(
            entry_id="bare-1",
            timestamp_utc=now - timedelta(hours=5),
            run_day=2,
            phase="early_veg",
            phase_day=2,
            tags=("snapshot",),
            content="   ",
            media=(JournalMedia(file_path=shared_path, captured_at=now - timedelta(hours=5)),),
        ),
        # Note reusing the same photo -> still 1 unique photo, +1 note.
        RunJournalEntry(
            entry_id="note-1",
            timestamp_utc=now - timedelta(hours=4),
            run_day=2,
            phase="early_veg",
            phase_day=2,
            tags=("note",),
            content="Topped main stem",
            media=(JournalMedia(file_path=shared_path, captured_at=now - timedelta(hours=4)),),
        ),
        # Title-only note with uploaded photo -> +1 unique photo, +1 note.
        RunJournalEntry(
            entry_id="body-1",
            timestamp_utc=now - timedelta(hours=3),
            run_day=2,
            phase="early_veg",
            phase_day=2,
            tags=("note",),
            title="Detailed inspection title",
            content="",
            media=(
                JournalMedia(
                    file_path="snapshots/guard_tent/run-1/upload.jpg",
                    captured_at=now - timedelta(hours=3),
                    source="upload",
                ),
            ),
        ),
        # Trichome note without text -> +1 note.
        RunJournalEntry(
            entry_id="trich-1",
            timestamp_utc=now - timedelta(hours=2),
            run_day=2,
            phase="early_veg",
            phase_day=2,
            tags=("trichome_check",),
            content="",
            trichome_reading=TrichomeReading(clear_pct=20, cloudy_pct=70, amber_pct=10),
            media=(
                JournalMedia(
                    file_path="snapshots/guard_tent/run-1/trich.jpg",
                    captured_at=now - timedelta(hours=2),
                ),
            ),
        ),
        # Media-less lifecycle entry -> +1 note.
        RunJournalEntry(
            entry_id="phase-1",
            timestamp_utc=now - timedelta(hours=1),
            run_day=2,
            phase="late_veg",
            phase_day=1,
            tags=("phase_change",),
            content="",
        ),
    ]

    # Non-finite and negative wear hours clamp safely to 0.0 / "ok".
    for bad_hours in (float("nan"), float("inf"), float("-inf"), -120.0):
        bad_counters = replace(coord.stored_state.counters, carbon_filter_wear_hours=bad_hours)
        coord.stored_state.counters = bad_counters
        if coord.data is not None:
            coord.data = replace(
                coord.data, result=replace(coord.data.result, counters=bad_counters)
            )
        res = build_nav_summary_response(hass, growbox="Guard Tent", language="en")
        assert res["found"] is True
        assert res["has_camera"] is False
        assert res["sensors_total"] == 2
        assert res["snapshot_count"] == 3
        assert res["journal_count"] == 4
        assert res["carbon_filter_status"] == "ok"
        assert res["carbon_filter_wear_pct"] == 0.0
        assert math.copysign(1.0, res["carbon_filter_wear_pct"]) > 0.0
        assert res["carbon_filter_entity_id"] == akf_reg.entity_id
        assert res["journal_path"] == "/kraut-control/guard_tent-journal"
        assert res["devices_path"] == "/kraut-control/guard_tent-devices"
        assert_matches_typeddict(res, NavSummaryPayload, label="nav_bad_wear_hours")

    # Guard against malformed CarbonFilterWear.wear_pct (NaN, inf, negative, -0.0).
    for bad_pct in (float("nan"), float("inf"), -7.5, -0.0):
        with patch(
            "custom_components.kraut_control.frontend.widgets.nav.compute_carbon_filter_wear",
            return_value=CarbonFilterWear(
                wear_hours=0.0, max_hours=8000.0, wear_pct=bad_pct, status="ok"
            ),
        ):
            guarded = build_nav_summary_response(hass, growbox="Guard Tent", language="en")
        wear_pct = guarded["carbon_filter_wear_pct"]
        assert wear_pct == 0.0
        assert wear_pct is not None and math.copysign(1.0, wear_pct) > 0.0
        assert_matches_typeddict(guarded, NavSummaryPayload, label="nav_guarded_wear_pct")

    # Overdue wear > 100% is preserved (not capped at 100%).
    overdue_counters = replace(coord.stored_state.counters, carbon_filter_wear_hours=9000.0)
    coord.stored_state.counters = overdue_counters
    if coord.data is not None:
        coord.data = replace(
            coord.data, result=replace(coord.data.result, counters=overdue_counters)
        )
    overdue = build_nav_summary_response(hass, growbox="Guard Tent", language="en")
    assert overdue["carbon_filter_status"] == "replace"
    assert overdue["carbon_filter_wear_pct"] == 112.5

    # Disable AKF & sidebar dashboard -> AKF fields and nav paths become None.
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_CARBON_FILTER_INSTALLED: False},
        options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
    )
    await hass.async_block_till_done()
    no_akf = build_nav_summary_response(hass, growbox="Guard Tent", language="en")
    assert no_akf["carbon_filter_status"] is None
    assert no_akf["carbon_filter_wear_pct"] is None
    assert no_akf["carbon_filter_entity_id"] is None
    assert no_akf["journal_path"] is None
    assert no_akf["devices_path"] is None
    assert_matches_typeddict(no_akf, NavSummaryPayload, label="nav_no_akf_no_sidebar")


async def test_nav_summary_ws_command_and_monitor_only_tent(
    hass: HomeAssistant,
) -> None:
    """Registered WS handler returns a valid payload even for a monitor-only (zero-actuator) tent."""
    hass.states.async_set("sensor.mo_t", "22.5")
    hass.states.async_set("sensor.mo_h", "50.0")
    entry = make_growbox_entry(
        name="Monitor Tent",
        temp_sensors=("sensor.mo_t",),
        humidity_sensors=("sensor.mo_h",),
        options={CONF_DEVICE_BINDINGS: []},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ws_handler, ws_schema = hass.data["websocket_api"][WS_TYPE_NAV_SUMMARY]
    conn = MagicMock()
    ws_handler(
        hass,
        conn,
        ws_schema(
            {"id": 42, "type": WS_TYPE_NAV_SUMMARY, "growbox": "Monitor Tent", "language": "en"}
        ),
    )
    conn.send_result.assert_called_once()
    msg_id, payload = conn.send_result.call_args[0]
    assert msg_id == 42
    assert payload["found"] is True
    assert payload["devices_total"] == 0
    assert payload["devices_active"] == 0
    assert payload["devices_paused"] == 0
    assert payload["devices_fault"] == 0
    assert payload["sensors_total"] == 2
    assert payload["actuator_entity_ids"] == []
    assert_matches_typeddict(payload, NavSummaryPayload, label="nav_ws_monitor_only")
