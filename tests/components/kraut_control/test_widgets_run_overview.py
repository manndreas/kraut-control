"""Focused unit and integration tests for ``frontend.widgets.run_overview``."""

from __future__ import annotations

import json
import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, timezone
from typing import cast
from unittest.mock import patch

from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.capabilities import LiveGrowboxPower
from custom_components.kraut_control.const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_LIGHTS_ON_TIME,
    CONF_POWER_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    JOURNAL_TAG_SNAPSHOT,
    JOURNAL_TAG_TRICHOME_CHECK,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator.read_models import (
    CarbonFilterWear,
    RunEnergyProjection,
    StabilitySummary,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    ProjectedRunCost,
    create_lights_on_shift,
)
from custom_components.kraut_control.engine.harvest import (
    DryingReadinessAssessment,
    HarvestReadinessEvaluation,
    HarvestSlotWindow,
    TrichomeTrend,
)
from custom_components.kraut_control.frontend import build_run_overview_response
from custom_components.kraut_control.frontend.schemas import RunOverviewPayload
from custom_components.kraut_control.frontend.widgets.common import (
    _format_utc_iso,
    _round_finite_opt,
)
from custom_components.kraut_control.frontend.widgets.common import (
    _non_negative_finite_or as _non_negative_finite,
)
from custom_components.kraut_control.frontend.widgets.run_overview import (
    _build_role_energy_breakdown,
    _non_negative_int,
    _optional_non_negative_int,
    _optional_positive_int,
    _optional_utc,
    _plausible_rh,
    _positive_finite,
    _resolve_live_power,
    _round_non_negative_opt,
    _round_rh_opt,
    _serialize_latest_trichomes,
)
from custom_components.kraut_control.persistence import (
    JournalMedia,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    TrichomeReading,
)

from ._helpers import assert_matches_typeddict, make_growbox_entry

_BASE_UTC = datetime(2026, 6, 16, 4, 30, tzinfo=UTC)


def _is_positive_zero(value: float) -> bool:
    """Return True when ``value`` is ``+0.0`` and not IEEE-754 ``-0.0``."""
    return value == 0.0 and math.copysign(1.0, value) == 1.0


def _assert_run_overview_contract(payload: RunOverviewPayload, *, label: str) -> None:
    """Verify TypedDict schema conformance and strict JSON serializability (no NaN/Inf)."""
    assert_matches_typeddict(payload, RunOverviewPayload, label=label)
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded.startswith("{")


async def _setup_run_tent(
    hass: HomeAssistant,
    *,
    name: str = "Run Unit Tent",
    initial_phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    genetics_type: GeneticsType = GeneticsType.PHOTOPERIOD,
    with_exhaust: bool = True,
    carbon_filter_installed: bool = True,
    with_power_sensor: bool = True,
    with_lung_room: bool = False,
    electricity_price: object = 0.35,
    extra_options: dict[str, object] | None = None,
) -> MockConfigEntry:
    """Create and load a growbox config entry tailored for run-overview widget tests."""
    hass.states.async_set("sensor.ro_temp", "24.2")
    hass.states.async_set("sensor.ro_rh", "66.0")
    if with_exhaust:
        hass.states.async_set("fan.ro_ex", "on", {"percentage": 50})
    if with_power_sensor:
        hass.states.async_set("sensor.ro_power", "240.4", {"unit_of_measurement": "W"})
    if with_lung_room:
        hass.states.async_set("sensor.ro_room_t", "19.5")
        hass.states.async_set("sensor.ro_room_rh", "58.0")

    options: dict[str, object] = {
        CONF_LIGHTS_ON_TIME: "06:00",
        CONF_ELECTRICITY_PRICE_PER_KWH: electricity_price,
    }
    if with_power_sensor:
        options[CONF_POWER_SENSOR] = "sensor.ro_power"
    if extra_options:
        options.update(extra_options)

    subentries_data = (
        [
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Drying Room",
                "unique_id": "ro_lung_room",
                "data": {
                    CONF_ROOM_NAME: "Drying Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.ro_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ro_room_rh"],
                },
            }
        ]
        if with_lung_room
        else None
    )

    entry = make_growbox_entry(
        name=name,
        temp_sensors=("sensor.ro_temp",),
        humidity_sensors=("sensor.ro_rh",),
        exhaust_fan="fan.ro_ex" if with_exhaust else None,
        carbon_filter_installed=carbon_filter_installed,
        genetics_type=genetics_type.value,
        initial_phase=initial_phase.value,
        operating_mode="autopilot",
        options=options,
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_scalar_and_timestamp_helpers() -> None:
    """Verify numeric, RH, integer, and UTC timestamp sanitization helpers."""
    naive = datetime(2026, 6, 16, 10, 0)
    plus_two = datetime(2026, 6, 16, 12, 0, tzinfo=timezone(timedelta(hours=2)))
    assert _optional_utc(None) is None
    assert _optional_utc(naive) == datetime(2026, 6, 16, 10, 0, tzinfo=UTC)
    assert _optional_utc(plus_two) == datetime(2026, 6, 16, 10, 0, tzinfo=UTC)
    assert _format_utc_iso(None) is None
    assert _format_utc_iso(naive) == "2026-06-16T10:00:00+00:00"
    assert _format_utc_iso(plus_two) == "2026-06-16T10:00:00+00:00"

    assert _is_positive_zero(_non_negative_finite(-0.0))
    assert _non_negative_finite(12.5) == 12.5
    for bad in (-1.0, float("nan"), float("inf"), float("-inf"), True, False, None, "5"):
        assert _non_negative_finite(bad) == 0.0
        assert _positive_finite(bad, 99.0) == 99.0
    assert _positive_finite(0.0, 99.0) == 99.0
    assert _positive_finite(15.0, 99.0) == 15.0

    assert _round_finite_opt(-2.34, 1) == -2.3
    zero_f = _round_finite_opt(-0.0, 1)
    assert zero_f is not None and _is_positive_zero(zero_f)
    assert _round_finite_opt(float("nan"), 1) is None
    assert _round_finite_opt(True, 1) is None

    assert _round_non_negative_opt(12.346, 2) == 12.35
    zero_nn = _round_non_negative_opt(-0.0, 2)
    assert zero_nn is not None and _is_positive_zero(zero_nn)
    assert _round_non_negative_opt(-0.1, 2) is None
    assert _round_non_negative_opt(float("inf"), 2) is None
    assert _round_non_negative_opt(False, 2) is None

    zero_rh = _plausible_rh(-0.0)
    assert zero_rh is not None and _is_positive_zero(zero_rh)
    assert _plausible_rh(55.5) == 55.5
    assert _plausible_rh(100.0) == 100.0
    for bad_rh in (-0.1, 100.1, float("nan"), float("inf"), True, None):
        assert _plausible_rh(bad_rh) is None
        assert _round_rh_opt(bad_rh) is None
    assert _round_rh_opt(62.46) == 62.5
    zero_rh_r = _round_rh_opt(-0.0)
    assert zero_rh_r is not None and _is_positive_zero(zero_rh_r)

    assert _non_negative_int(0) == 0
    assert _non_negative_int(5) == 5
    for bad_int in (-1, True, False, 1.5, None, "3"):
        assert _non_negative_int(bad_int, 7) == 7
        assert _optional_non_negative_int(bad_int) is None
        assert _optional_positive_int(bad_int) is None
    assert _optional_non_negative_int(0) == 0
    assert _optional_positive_int(0) is None
    assert _optional_positive_int(4) == 4


def test_role_energy_breakdown_sanitization_dedup_overflow_and_dust() -> None:
    """Verify role breakdown merges duplicates, guards overflow/NaN, and drops rounding dust."""
    assert _build_role_energy_breakdown((), lang="en") == []
    assert (
        _build_role_energy_breakdown(
            (
                ("", 10.0),
                ("   ", 10.0),
                ("grow_light", 0.0),
                ("grow_light", -0.0),
                ("grow_light", -5.0),
                ("grow_light", float("nan")),
                ("grow_light", float("inf")),
                ("grow_light", cast(float, True)),
            ),
            lang="en",
        )
        == []
    )
    # Overflow via distinct roles and via duplicate same-role sum both fail closed to [].
    assert (
        _build_role_energy_breakdown((("grow_light", 1e308), ("exhaust_fan", 1e308)), lang="en")
        == []
    )
    assert (
        _build_role_energy_breakdown((("grow_light", 1e308), ("grow_light", 1e308)), lang="en")
        == []
    )
    # Every slice < 0.05% rounds to 0.0% so meaningful is empty and returns [].
    all_dust = tuple((f"custom_role_{idx}", 1.0) for idx in range(2005))
    assert _build_role_energy_breakdown(all_dust, lang="en") == []

    # Duplicate/mixed-case keys merge, ties sort by role name, and "other"/custom labels resolve.
    merged = _build_role_energy_breakdown(
        (
            (" Grow_Light ", 30.0),
            ("grow_light", 20.0),
            ("exhaust_fan", 25.0),
            ("circulation_fan", 25.0),
            ("OTHER", 20.0),
            ("custom_pump", 10.0),
            ("tiny_sensor", 0.01),
        ),
        lang="de",
    )
    assert [item["role"] for item in merged] == [
        "grow_light",
        "circulation_fan",
        "exhaust_fan",
        "other",
        "custom_pump",
    ]
    assert merged[0]["kwh"] == 50.0
    assert merged[3]["label"] == "Sonstiges / gemeinsam"
    assert merged[4]["label"] == "custom pump"
    assert all(item["pct"] > 0.0 for item in merged)

    # Tiny sole positive role rounds cleanly to +0.0 kWh and 100.0%.
    tiny_only = _build_role_energy_breakdown((("other", 0.001),), lang="en")
    assert len(tiny_only) == 1
    assert _is_positive_zero(tiny_only[0]["kwh"])
    assert tiny_only[0]["pct"] == 100.0


def test_serialize_latest_trichomes_validation_and_utc_normalization() -> None:
    """Verify latest trichome serialization enforces 0..100 strict ints summing to 100 and UTC."""
    plus_two = datetime(2026, 6, 16, 12, 30, tzinfo=timezone(timedelta(hours=2)))
    valid = TrichomeTrend(
        sample_count=2,
        latest_clear_pct=10,
        latest_cloudy_pct=75,
        latest_amber_pct=15,
        latest_timestamp_utc=plus_two,
        latest_run_day=55,
        stage="peak_window",
        amber_rate_pct_per_day=1.5,
        estimated_days_to_target=0,
    )
    serialized = _serialize_latest_trichomes(valid)
    assert serialized == {
        "clear_pct": 10,
        "cloudy_pct": 75,
        "amber_pct": 15,
        "timestamp_utc": "2026-06-16T10:30:00+00:00",
        "run_day": 55,
    }

    for invalid in (
        replace(valid, latest_clear_pct=None),
        replace(valid, latest_timestamp_utc=None),
        replace(valid, latest_clear_pct=cast(int, True), latest_cloudy_pct=84, latest_amber_pct=15),
        replace(valid, latest_clear_pct=10, latest_cloudy_pct=70, latest_amber_pct=10),
        replace(valid, latest_clear_pct=-10, latest_cloudy_pct=95, latest_amber_pct=15),
        replace(valid, latest_run_day=0),
    ):
        assert _serialize_latest_trichomes(invalid) is None


async def test_resolve_live_power_guards_non_finite_negative_and_whitespace(
    hass: HomeAssistant,
) -> None:
    """Verify ``_resolve_live_power`` guards NaN/Inf/negative/-0.0 and trims entity IDs."""
    entry = await _setup_run_tent(hass, name="Power Guard Tent")
    coord = entry.runtime_data.coordinator

    target = (
        "custom_components.kraut_control.frontend.widgets.run_overview."
        "compute_live_growbox_power_watts"
    )
    with patch(
        target,
        return_value=LiveGrowboxPower(
            total_w=-0.0,
            clickable_entity_id="  sensor.ro_power  ",
            is_unavailable=False,
            configured_sensor_ids=["  ", " sensor.ro_power "],
        ),
    ):
        watts, clickable, unavail, eids = _resolve_live_power(
            hass, coord=coord, power_sensor_eid="sensor.ro_power", data=coord.data
        )
        assert watts is not None and _is_positive_zero(watts)
        assert clickable == "sensor.ro_power"
        assert unavail is False
        assert eids == ["sensor.ro_power"]

    for bad_w in (float("nan"), float("inf"), float("-inf"), -12.0, cast(float, True)):
        with patch(
            target,
            return_value=LiveGrowboxPower(
                total_w=bad_w,
                clickable_entity_id="   ",
                is_unavailable=False,
                configured_sensor_ids=["sensor.ro_power"],
            ),
        ):
            watts, clickable, unavail, eids = _resolve_live_power(
                hass, coord=coord, power_sensor_eid="sensor.ro_power", data=coord.data
            )
            assert watts is None
            assert clickable is None
            assert unavail is True
            assert eids == ["sensor.ro_power"]

    # Explicit is_unavailable=True suppresses even a numeric total_w.
    with patch(
        target,
        return_value=LiveGrowboxPower(
            total_w=120.0,
            clickable_entity_id="sensor.ro_power",
            is_unavailable=True,
            configured_sensor_ids=["sensor.ro_power"],
        ),
    ):
        watts, clickable, unavail, _ = _resolve_live_power(
            hass, coord=coord, power_sensor_eid="sensor.ro_power", data=coord.data
        )
        assert watts is None
        assert clickable == "sensor.ro_power"
        assert unavail is True


async def test_run_overview_not_found_and_empty_workspace(hass: HomeAssistant) -> None:
    """Verify typed not-found payloads with and without a requested growbox."""
    no_boxes = build_run_overview_response(hass, language="en")
    assert no_boxes["found"] is False
    assert no_boxes["language"] == "en"
    assert no_boxes["empty_message"]
    _assert_run_overview_contract(no_boxes, label="not_found_empty")

    missing = build_run_overview_response(hass, growbox="Ghost Tent", language="de")
    assert missing["found"] is False
    assert missing["language"] == "de"
    assert "Ghost Tent" in missing["empty_message"]
    _assert_run_overview_contract(missing, label="not_found_named")


async def test_run_overview_cold_boot_full_and_bare_tents(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify cold-boot (``coord.data is None``) works cleanly for full and bare growboxes."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(_BASE_UTC)

    entry = await _setup_run_tent(
        hass,
        name="Cold Boot Full Tent",
        initial_phase=GrowthPhase.LATE_FLOWER,
        genetics_type=GeneticsType.AUTOFLOWER,
        with_exhaust=True,
        carbon_filter_installed=True,
        with_power_sensor=True,
        with_lung_room=True,
    )
    coord = entry.runtime_data.coordinator
    coord.stored_state.current_run_metadata = RunMetadata(
        run_name="  Cold Auto #1  ",
        cultivar="Northern Lights",
        genetics_type="   ",  # Must not shadow autoflower entry genetics.
        expected_harvest_day=75,
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
    )
    coord.stored_state.current_run_phase_plan = {"late_flower": 6}
    coord.stored_state.current_run_phase_history = [
        PhaseRecord(
            phase=" Early_Veg ",
            started_at=_BASE_UTC - timedelta(days=50),
            ended_at=_BASE_UTC - timedelta(days=40),
            duration_days=10,
        ),
        PhaseRecord(
            phase="early_veg",
            started_at=_BASE_UTC - timedelta(days=40),
            ended_at=_BASE_UTC - timedelta(days=39),
            duration_days=0,  # Clamped to 1 day.
        ),
        PhaseRecord(
            phase="   ",
            started_at=_BASE_UTC - timedelta(days=39),
            ended_at=_BASE_UTC - timedelta(days=38),
            duration_days=2,
        ),
        PhaseRecord(
            phase="late_veg",
            started_at=_BASE_UTC - timedelta(days=38),
            ended_at=_BASE_UTC - timedelta(days=30),
            duration_days=cast(int, True),  # Bool ignored.
        ),
        PhaseRecord(
            phase="late_flower",
            started_at=_BASE_UTC - timedelta(days=8),
            ended_at=None,
            duration_days=None,
        ),
    ]
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="tri-1",
            timestamp_utc=_BASE_UTC - timedelta(hours=3),
            run_day=50,
            phase=GrowthPhase.LATE_FLOWER.value,
            phase_day=9,
            tags=(JOURNAL_TAG_TRICHOME_CHECK,),
            content="Mostly cloudy",
            trichome_reading=TrichomeReading(clear_pct=15, cloudy_pct=75, amber_pct=10),
        ),
        RunJournalEntry(
            entry_id="bare-snap",
            timestamp_utc=_BASE_UTC - timedelta(hours=2),
            run_day=50,
            phase=GrowthPhase.LATE_FLOWER.value,
            phase_day=9,
            tags=(JOURNAL_TAG_SNAPSHOT,),
            content="",
            media=(
                JournalMedia(
                    file_path="snapshots/cold/run-001/day050.jpg",
                    captured_at=_BASE_UTC - timedelta(hours=2),
                    slot_key="2026-06-16:solar_noon",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="dup-photo-note",
            timestamp_utc=_BASE_UTC - timedelta(hours=1),
            run_day=50,
            phase=GrowthPhase.LATE_FLOWER.value,
            phase_day=9,
            tags=(JOURNAL_TAG_SNAPSHOT,),
            content="Canopy close-up",
            media=(
                JournalMedia(
                    file_path="snapshots/cold/run-001/day050.jpg",
                    captured_at=_BASE_UTC - timedelta(hours=2),
                    slot_key="2026-06-16:solar_noon",
                ),
            ),
        ),
    ]
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=_BASE_UTC - timedelta(days=50),
        phase_started_at=_BASE_UTC - timedelta(days=8),
        energy=EnergyCounters(
            energy_kwh_current_run=88.25,
            lifetime_energy_kwh=210.0,
            role_energy_kwh=(("grow_light", 70.0), ("exhaust_fan", 18.25)),
        ),
        carbon_filter_wear_hours=4000.0,
        run_stability_sum_hours=9000.0,
        run_stability_hours=100.0,
        lights_on_shift=create_lights_on_shift(
            current_time=time(6, 0),
            target_time=time(8, 0),
            max_minutes_per_day=30,
            now_utc=_BASE_UTC,
        ),
    )

    orig_data = coord.data
    coord.data = None
    try:
        res = build_run_overview_response(hass, growbox="Cold Boot Full Tent", language="en")
    finally:
        coord.data = orig_data

    _assert_run_overview_contract(res, label="cold_boot_full")
    assert res["found"] is True
    assert res["run_name"] == "Cold Auto #1"
    assert res["display_name"] == "Cold Auto #1"
    assert res["genetics_type"] == "autoflower"
    assert res["stability_current_pct"] is None
    assert res["stability_level"] == "unknown"
    assert res["stability_run_avg_pct"] == 90.0
    assert res["limiting_factor"] == "optimal"
    assert res["journal_entry_count"] == 2  # Excludes captionless bare-snap.
    assert res["journal_photo_count"] == 1  # Deduplicates shared file_path.
    assert res["server_now_utc"] == _BASE_UTC.isoformat()

    energy = res["energy"]
    assert energy is not None
    assert energy["live_power_w"] == 240.0
    assert energy["run_energy_kwh"] == 88.25
    assert energy["lifetime_energy_kwh"] == 210.0
    assert energy["warmup_complete"] is True
    assert energy["projected_cost"] is not None
    assert "role_breakdown" in energy

    akf = res["carbon_filter"]
    assert akf is not None
    assert akf["wear_hours"] == 4000.0
    assert akf["canopy_rh_pct"] is None
    assert akf["current_multiplier"] == 1.0

    plan = res["phase_plan"]
    assert plan is not None
    assert plan["is_custom"] is True
    assert plan["active_phase_due"] is True
    assert plan["active_planned_days"] == 6
    by_phase = {item["phase"]: item for item in plan["items"]}
    assert by_phase["early_veg"]["status"] == "completed"
    assert by_phase["early_veg"]["actual_days"] == 11
    assert by_phase["late_veg"]["actual_days"] is None
    assert by_phase["late_flower"]["status"] == "active"
    assert by_phase["late_flower"]["due"] is True
    assert by_phase["drying"]["status"] == "upcoming"
    assert by_phase["drying"]["actual_days"] is None

    hr = res["harvest_readiness"]
    assert hr is not None
    assert hr["reference_basis"] == "total_day"
    assert hr["harvest_slot_preference"] == "end_of_dark_period"
    assert hr["slot_available"] is True
    assert hr["slot_open_now"] is True
    assert hr["latest_trichomes"] is not None
    assert hr["latest_trichomes"]["cloudy_pct"] == 75
    assert hr["drying_readiness_status"] == "unavailable"  # Cold boot has no lung room tick data.

    assert res["lights_on_shift"] is not None
    assert res["lights_on_shift"]["direction"] == "later"

    # Bare tent during cold boot omits optional energy, carbon_filter, harvest_readiness, and shift.
    bare = await _setup_run_tent(
        hass,
        name="Cold Boot Bare Tent",
        initial_phase=GrowthPhase.EARLY_VEG,
        with_exhaust=False,
        carbon_filter_installed=False,
        with_power_sensor=False,
    )
    bare_coord = bare.runtime_data.coordinator
    bare_orig = bare_coord.data
    bare_coord.data = None
    try:
        bare_res = build_run_overview_response(hass, growbox="Cold Boot Bare Tent", language="en")
    finally:
        bare_coord.data = bare_orig
    _assert_run_overview_contract(bare_res, label="cold_boot_bare")
    assert bare_res["energy"] is None
    assert bare_res["carbon_filter"] is None
    assert bare_res["harvest_readiness"] is None
    assert bare_res["lights_on_shift"] is None


async def test_run_overview_metadata_whitespace_currency_and_curing_plan(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify whitespace run_name/genetics/currency normalization and CURING phase-plan status."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(_BASE_UTC)

    entry = await _setup_run_tent(
        hass,
        name="Meta Curing Tent",
        initial_phase=GrowthPhase.CURING,
        genetics_type=GeneticsType.AUTOFLOWER,
        with_power_sensor=True,
    )
    coord = entry.runtime_data.coordinator
    # Non-UTC run_started_at on Jun 30 23:30 -05:00 converts to Jul 1 UTC for display_name.
    minus_five = timezone(timedelta(hours=-5))
    coord.stored_state.run_counter = cast(int, False)
    coord.stored_state.current_run_metadata = RunMetadata(
        run_name="   ",
        cultivar="  White Widow  ",
        genetics_type="   ",
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=datetime(2026, 6, 30, 23, 30, tzinfo=minus_five),
        phase_started_at=_BASE_UTC - timedelta(days=5),
        energy=EnergyCounters(energy_kwh_current_run=0.0, lifetime_energy_kwh=0.0),
    )
    await coord.async_refresh()

    orig_currency = hass.config.currency
    hass.config.currency = "   "
    coord.stored_state.current_run_phase_plan = cast(dict[str, int], None)
    try:
        res = build_run_overview_response(hass, growbox="Meta Curing Tent", language="en")
    finally:
        coord.stored_state.current_run_phase_plan = {}
        hass.config.currency = orig_currency

    _assert_run_overview_contract(res, label="meta_curing")
    assert res["run_id"] == "run-001"
    assert res["run_name"] is None
    assert res["display_name"] == "White Widow · Jul 2026"
    assert res["genetics_type"] == "autoflower"
    assert res["energy"] is not None
    assert res["energy"]["currency"] == "EUR"
    assert "role_breakdown" not in res["energy"]
    assert res["phase_plan"] is not None
    assert res["phase_plan"]["active_phase_due"] is False
    assert res["phase_plan"]["active_planned_days"] is None
    assert all(item["status"] == "completed" for item in res["phase_plan"]["items"])

    # Whitespace cultivar + None run_started_at falls back to localized default Run #N.
    coord.stored_state.current_run_metadata = RunMetadata(run_name=" ", cultivar=" ")
    coord.stored_state.counters = replace(coord.stored_state.counters, run_started_at=None)
    await coord.async_refresh()
    res_fallback = build_run_overview_response(hass, growbox="Meta Curing Tent", language="de")
    _assert_run_overview_contract(res_fallback, label="meta_default_name")
    assert res_fallback["display_name"] == "Durchgang #1"


async def test_run_overview_energy_non_finite_overflow_warmup_and_corrupt_projection(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify energy payload guards NaN/Inf/negative/overflow/-0.0 and corrupt projections."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(_BASE_UTC)

    entry = await _setup_run_tent(
        hass,
        name="Energy Edge Tent",
        initial_phase=GrowthPhase.EARLY_FLOWER,
        with_power_sensor=True,
        electricity_price=-0.5,
    )
    coord = entry.runtime_data.coordinator

    # 1. Warmup incomplete (< 24 h elapsed) + negative tariff clamped to +0.0.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=_BASE_UTC - timedelta(hours=6),
        phase_started_at=_BASE_UTC - timedelta(hours=6),
        energy=EnergyCounters(energy_kwh_current_run=3.5, lifetime_energy_kwh=2.0),
    )
    await coord.async_refresh()
    res_warmup = build_run_overview_response(hass, growbox="Energy Edge Tent", language="en")
    _assert_run_overview_contract(res_warmup, label="energy_warmup")
    assert res_warmup["energy"] is not None
    assert _is_positive_zero(res_warmup["energy"]["tariff_per_kwh"])
    assert _is_positive_zero(res_warmup["energy"]["run_cost"])
    assert res_warmup["energy"]["lifetime_energy_kwh"] == 3.5  # Never below run_energy_kwh.
    assert res_warmup["energy"]["warmup_complete"] is False
    assert res_warmup["energy"]["warmup_remaining_hours"] == 18.0
    assert res_warmup["energy"]["projected_cost"] is None
    assert res_warmup["energy"]["forecast_method"] is None

    # 2. Corrupt NaN/Inf/negative/-0.0 energy counters + corrupt tariff option.
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_ELECTRICITY_PRICE_PER_KWH: float("nan"),
        },
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    for run_val, life_val in (
        (float("nan"), float("inf")),
        (float("inf"), float("nan")),
        (-5.0, -10.0),
        (-0.0, -0.0),
        (cast(float, True), cast(float, False)),
    ):
        coord.data = replace(
            coord.data,
            result=replace(
                coord.data.result,
                counters=replace(
                    coord.data.result.counters,
                    energy=EnergyCounters(
                        energy_kwh_current_run=run_val,
                        lifetime_energy_kwh=life_val,
                    ),
                ),
            ),
        )
        res_bad = build_run_overview_response(hass, growbox="Energy Edge Tent", language="en")
        _assert_run_overview_contract(res_bad, label="energy_corrupt_counters")
        assert res_bad["energy"] is not None
        assert _is_positive_zero(res_bad["energy"]["run_energy_kwh"])
        assert _is_positive_zero(res_bad["energy"]["lifetime_energy_kwh"])
        assert _is_positive_zero(res_bad["energy"]["run_cost"])
        assert res_bad["energy"]["tariff_per_kwh"] == round(DEFAULT_ELECTRICITY_PRICE_PER_KWH, 4)

    # 3. Overflow on raw_run_kwh * price -> finite run_cost == 0.0 and valid strict JSON.
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_ELECTRICITY_PRICE_PER_KWH: 10.0},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=replace(
                coord.data.result.counters,
                energy=EnergyCounters(
                    energy_kwh_current_run=1e308,
                    lifetime_energy_kwh=1e308,
                ),
            ),
        ),
    )
    res_overflow = build_run_overview_response(hass, growbox="Energy Edge Tent", language="en")
    _assert_run_overview_contract(res_overflow, label="energy_cost_overflow")
    assert res_overflow["energy"] is not None
    assert _is_positive_zero(res_overflow["energy"]["run_cost"])
    assert res_overflow["energy"]["projected_cost"] is None

    # 4. Corrupt mocked projection with NaN projected_total_cost clears all forecast fields.
    corrupt_forecast = RunEnergyProjection(
        projection=ProjectedRunCost(
            projected_total_cost=float("nan"),
            projected_total_kwh=float("inf"),
            avg_daily_kwh=1.0,
            avg_daily_cost=-2.0,
            assumed_remaining_days=-5,
            elapsed_days=2.0,
            projected_total_cost_low=float("nan"),
            projected_total_cost_high=float("inf"),
            forecast_method="light_index",
        ),
        elapsed_hours=48.0,
        phase_day=3,
        assumed_remaining_days=-5,
    )
    with patch(
        "custom_components.kraut_control.frontend.widgets.run_overview."
        "compute_run_energy_projection",
        return_value=corrupt_forecast,
    ):
        res_corrupt_proj = build_run_overview_response(
            hass, growbox="Energy Edge Tent", language="en"
        )
    _assert_run_overview_contract(res_corrupt_proj, label="energy_corrupt_projection")
    assert res_corrupt_proj["energy"] is not None
    assert res_corrupt_proj["energy"]["projected_cost"] is None
    assert res_corrupt_proj["energy"]["projected_cost_low"] is None
    assert res_corrupt_proj["energy"]["projected_cost_high"] is None
    assert res_corrupt_proj["energy"]["projected_total_kwh"] is None
    assert res_corrupt_proj["energy"]["forecast_method"] is None
    assert res_corrupt_proj["energy"]["avg_daily_cost"] is None
    assert res_corrupt_proj["energy"]["warmup_complete"] is False
    assert res_corrupt_proj["energy"]["assumed_remaining_days"] == 0


async def test_run_overview_carbon_filter_non_finite_and_missing_metrics(
    hass: HomeAssistant,
) -> None:
    """Verify carbon filter guards missing/non-finite/out-of-range canopy RH and corrupt wear."""
    entry = await _setup_run_tent(
        hass,
        name="AKF Edge Tent",
        with_exhaust=True,
        carbon_filter_installed=True,
        with_power_sensor=False,
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    orig_data = coord.data

    # Active exhaust ON + valid 66% RH -> multiplier > 1.0.
    ex_on = ActuatorStateSnapshot(
        actuator_id="fan.ro_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=True,
    )
    coord.data = replace(orig_data, snapshot=replace(orig_data.snapshot, actuators=(ex_on,)))
    res_on = build_run_overview_response(hass, growbox="AKF Edge Tent", language="en")
    _assert_run_overview_contract(res_on, label="akf_exhaust_on")
    assert res_on["carbon_filter"] is not None
    assert res_on["carbon_filter"]["canopy_rh_pct"] == 66.0
    assert res_on["carbon_filter"]["current_multiplier"] == 1.36

    # Missing growbox_metrics -> canopy_rh_pct=None, multiplier=1.0.
    coord.data = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, actuators=(ex_on,)),
        result=replace(orig_data.result, growbox_metrics=None),
    )
    res_no_metrics = build_run_overview_response(hass, growbox="AKF Edge Tent", language="en")
    _assert_run_overview_contract(res_no_metrics, label="akf_no_metrics")
    assert res_no_metrics["carbon_filter"] is not None
    assert res_no_metrics["carbon_filter"]["canopy_rh_pct"] is None
    assert res_no_metrics["carbon_filter"]["current_multiplier"] == 1.0

    # Non-finite / out-of-range / -0.0 canopy RH handled cleanly.
    assert orig_data.result.growbox_metrics is not None
    for bad_rh in (float("nan"), float("inf"), -5.0, 150.0):
        coord.data = replace(
            orig_data,
            snapshot=replace(orig_data.snapshot, actuators=(ex_on,)),
            result=replace(
                orig_data.result,
                growbox_metrics=replace(
                    orig_data.result.growbox_metrics, relative_humidity_pct=bad_rh
                ),
            ),
        )
        res_bad_rh = build_run_overview_response(hass, growbox="AKF Edge Tent", language="en")
        _assert_run_overview_contract(res_bad_rh, label="akf_bad_rh")
        assert res_bad_rh["carbon_filter"] is not None
        assert res_bad_rh["carbon_filter"]["canopy_rh_pct"] is None
        assert res_bad_rh["carbon_filter"]["current_multiplier"] == 1.0

    coord.data = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, actuators=(ex_on,)),
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=-0.0),
        ),
    )
    res_neg_zero = build_run_overview_response(hass, growbox="AKF Edge Tent", language="en")
    _assert_run_overview_contract(res_neg_zero, label="akf_neg_zero_rh")
    assert res_neg_zero["carbon_filter"] is not None
    assert res_neg_zero["carbon_filter"]["canopy_rh_pct"] is not None
    assert _is_positive_zero(res_neg_zero["carbon_filter"]["canopy_rh_pct"])
    assert res_neg_zero["carbon_filter"]["current_multiplier"] == 1.0

    # Corrupt mocked CarbonFilterWear values fail safe to finite non-negative numbers.
    with patch(
        "custom_components.kraut_control.frontend.widgets.run_overview.compute_carbon_filter_wear",
        return_value=CarbonFilterWear(
            wear_hours=float("nan"),
            max_hours=0.0,
            wear_pct=float("inf"),
            status="ok",
        ),
    ):
        res_bad_wear = build_run_overview_response(hass, growbox="AKF Edge Tent", language="en")
    _assert_run_overview_contract(res_bad_wear, label="akf_corrupt_wear")
    assert res_bad_wear["carbon_filter"] is not None
    assert _is_positive_zero(res_bad_wear["carbon_filter"]["wear_hours"])
    assert res_bad_wear["carbon_filter"]["max_hours"] == float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS)
    assert _is_positive_zero(res_bad_wear["carbon_filter"]["wear_pct"])


async def test_run_overview_harvest_readiness_preferences_timestamps_and_sanitization(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify harvest slot preferences, UTC timestamps, and sanitization of corrupt readouts."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(_BASE_UTC)

    entry = await _setup_run_tent(
        hass,
        name="Harvest Edge Tent",
        initial_phase=GrowthPhase.LATE_FLOWER,
        with_lung_room=True,
        with_power_sensor=False,
    )
    coord = entry.runtime_data.coordinator

    # Default any_time preference with live lung room readiness.
    coord.stored_state.current_run_metadata = RunMetadata(
        harvest_slot_preference=HARVEST_SLOT_ANY_TIME
    )
    await coord.async_refresh()
    res_any = build_run_overview_response(hass, growbox="Harvest Edge Tent", language="en")
    _assert_run_overview_contract(res_any, label="harvest_any_time")
    assert res_any["harvest_readiness"] is not None
    assert res_any["harvest_readiness"]["harvest_slot_preference"] == "any_time"
    assert res_any["harvest_readiness"]["slot_available"] is False
    assert res_any["harvest_readiness"]["slot_start_utc"] is None
    assert res_any["harvest_readiness"]["slot_end_utc"] is None
    assert res_any["harvest_readiness"]["drying_readiness_status"] == "ready"
    assert res_any["harvest_readiness"]["drying_room_temp_c"] == 19.5
    assert res_any["harvest_readiness"]["drying_room_rh_pct"] == 58.0

    # Corrupt mocked evaluation: naive/non-UTC datetimes, NaN progress/RH, negative room temp.
    plus_two = timezone(timedelta(hours=2))
    corrupt_eval = HarvestReadinessEvaluation(
        is_relevant=True,
        reference_basis="flower_day",
        current_day=0,
        window_start_day=-5,
        window_end_day=cast(int, True),
        expected_harvest_day=-1,
        window_status="in_window",
        progress_pct=float("nan"),
        trichome_trend=TrichomeTrend(
            sample_count=-3,
            latest_clear_pct=50,
            latest_cloudy_pct=50,
            latest_amber_pct=50,  # Sum != 100 -> rejected as None.
            latest_timestamp_utc=datetime(2026, 6, 16, 10, 0),
            latest_run_day=40,
            stage="approaching",
            amber_rate_pct_per_day=None,
            estimated_days_to_target=-2,
        ),
        slot_window=HarvestSlotWindow(
            preference="end_of_dark_period",
            is_available=True,
            is_open_now=True,
            window_start_utc=datetime(2026, 6, 16, 4, 0),  # Naive -> +00:00.
            window_end_utc=datetime(2026, 6, 16, 8, 0, tzinfo=plus_two),  # +02:00 -> 06:00+00:00.
            minutes_until_open=0.0,
            minutes_until_close=90.0,
        ),
        drying_readiness=DryingReadinessAssessment(
            status="cold",
            temp_c=-1.56,
            rh_pct=float("inf"),
        ),
        harvest_ready_marked=True,
        slot_trigger_eligible=True,
    )
    with patch(
        "custom_components.kraut_control.frontend.widgets.run_overview."
        "evaluate_coordinator_harvest_readiness",
        return_value=corrupt_eval,
    ):
        res_corrupt = build_run_overview_response(hass, growbox="Harvest Edge Tent", language="en")

    _assert_run_overview_contract(res_corrupt, label="harvest_corrupt_eval")
    hr = res_corrupt["harvest_readiness"]
    assert hr is not None
    assert hr["current_day"] == 1
    assert hr["window_start_day"] == 1
    assert hr["window_end_day"] == 1
    assert hr["expected_harvest_day"] is None
    assert _is_positive_zero(hr["progress_pct"])
    assert hr["trichome_count"] == 0
    assert hr["latest_trichomes"] is None
    assert hr["estimated_days_to_target"] is None
    assert hr["harvest_slot_preference"] == "end_of_dark_period"
    assert hr["slot_start_utc"] == "2026-06-16T04:00:00+00:00"
    assert hr["slot_end_utc"] == "2026-06-16T06:00:00+00:00"
    assert hr["drying_room_temp_c"] == -1.6
    assert hr["drying_room_rh_pct"] is None


async def test_run_overview_stability_limiting_fallback_and_utc_server_now(
    hass: HomeAssistant,
) -> None:
    """Verify climate unavailability, unknown limiting factor fallback, and UTC ``server_now_utc``."""
    entry = await _setup_run_tent(hass, name="Stability Edge Tent", with_power_sensor=False)
    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    # Both canopy sensors present-but-unavailable -> poor stability + sensor_unavailable.
    hass.states.async_set("sensor.stability_edge_tent_canopy_temperature", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.stability_edge_tent_canopy_humidity", STATE_UNAVAILABLE)
    res_unavail = build_run_overview_response(hass, growbox="Stability Edge Tent", language="en")
    _assert_run_overview_contract(res_unavail, label="stability_unavailable")
    assert res_unavail["stability_current_pct"] is None
    assert res_unavail["stability_level"] == "poor"
    assert res_unavail["limiting_factor"] == "sensor_unavailable"

    # Unknown/blank limiting factor & non-finite stability values + naive utcnow patched.
    naive_now = datetime(2026, 6, 16, 9, 15)
    with (
        patch(
            "custom_components.kraut_control.frontend.widgets.run_overview."
            "resolve_stability_summary",
            return_value=StabilitySummary(
                current_pct=float("nan"),
                level="unknown",
                run_avg_pct=float("inf"),
                run_avg_score=100.0,
                limiting_factor="   unknown_factor  ",
                instant_score=None,
                unavailable=True,
            ),
        ),
        patch.object(dt_util, "utcnow", return_value=naive_now),
    ):
        res_sanitized = build_run_overview_response(
            hass, growbox="Stability Edge Tent", language="en"
        )
    _assert_run_overview_contract(res_sanitized, label="stability_corrupt_and_naive_now")
    assert res_sanitized["stability_current_pct"] is None
    assert res_sanitized["stability_run_avg_pct"] is None
    assert res_sanitized["limiting_factor"] == "optimal"
    assert res_sanitized["server_now_utc"] == "2026-06-16T09:15:00+00:00"


async def test_run_overview_mother_mode_available_mothers_and_propagation_phase_plan_gating(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify mother mode payload, available_mothers sorting, and propagation gating in phase_plan."""
    await hass.config.async_set_time_zone("UTC")
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    freezer.move_to(now)

    hass.states.async_set("sensor.m_z_t", "24.5")
    hass.states.async_set("sensor.m_z_h", "60.0")
    hass.states.async_set("sensor.m_a_t", "24.5")
    hass.states.async_set("sensor.m_a_h", "60.0")
    hass.states.async_set("sensor.m_a_p", "110.0")
    hass.states.async_set("sensor.c_t", "25.0")
    hass.states.async_set("sensor.c_h", "70.0")

    mother_z = make_growbox_entry(
        entry_id="01KRAUT_RO_MZ",
        name="Zeta Mother",
        temp_sensors=("sensor.m_z_t",),
        humidity_sensors=("sensor.m_z_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
    )
    mother_a = make_growbox_entry(
        entry_id="01KRAUT_RO_MA",
        name="Alpha Mother",
        temp_sensors=("sensor.m_a_t",),
        humidity_sensors=("sensor.m_a_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
        options={CONF_POWER_SENSOR: "sensor.m_a_p"},
    )
    clone_entry = make_growbox_entry(
        entry_id="01KRAUT_RO_CL",
        name="Clone Tent",
        temp_sensors=("sensor.c_t",),
        humidity_sensors=("sensor.c_h",),
        initial_phase=GrowthPhase.SEEDLING.value,
    )
    for item in (mother_z, mother_a, clone_entry):
        item.add_to_hass(hass)
        assert await hass.config_entries.async_setup(item.entry_id)
    await hass.async_block_till_done()

    # Configure mother tents (Alpha has cultivar + energy + cuttings; Zeta has no cultivar).
    mz_coord = mother_z.runtime_data.coordinator
    await mz_coord.async_start_new_run(run_type="mother")

    ma_coord = mother_a.runtime_data.coordinator
    await ma_coord.async_start_new_run(run_type="mother", cultivar="Amnesia Core")
    ma_coord.stored_state.counters = replace(
        ma_coord.stored_state.counters,
        run_started_at=now - timedelta(days=6),
        phase_started_at=now - timedelta(days=6),
        energy=replace(
            ma_coord.stored_state.counters.energy,
            energy_kwh_current_run=15.0,
            lifetime_energy_kwh=15.0,
        ),
    )
    await ma_coord.async_refresh()

    # 1) Mother tent overview: phase_plan=None, harvest_readiness=None, rolling_30d, total_cuttings=0,
    #    available_mothers excludes self and lists Zeta Mother.
    ma_resp = build_run_overview_response(hass, growbox="Alpha Mother", language="en")
    assert_matches_typeddict(ma_resp, RunOverviewPayload, label="mother_alpha_overview")
    assert ma_resp["run_type"] == "mother"
    assert ma_resp["phase_plan"] is None
    assert ma_resp["harvest_readiness"] is None
    assert ma_resp["total_cuttings_taken"] == 0
    assert ma_resp["energy"] is not None
    assert ma_resp["energy"]["forecast_method"] == "rolling_30d"
    assert ma_resp["energy"]["assumed_remaining_days"] == 30
    assert [m["growbox"] for m in ma_resp["available_mothers"]] == ["Zeta Mother"]
    assert ma_resp["available_mothers"][0]["label"] == "Zeta Mother"

    await ma_coord.async_add_journal_entry(cuttings_count=10)
    ma_resp_after = build_run_overview_response(hass, growbox="Alpha Mother", language="en")
    assert ma_resp_after["total_cuttings_taken"] == 10

    # 2) Standard seed run (starting in seedling): 7-phase timeline (no propagation!), total 102 d,
    #    available_mothers sorted alphabetically [Alpha Mother, Zeta Mother], total_cuttings omitted.
    seed_resp = build_run_overview_response(hass, growbox="Clone Tent", language="en")
    assert_matches_typeddict(seed_resp, RunOverviewPayload, label="standard_seed_overview")
    assert seed_resp["run_type"] == "standard"
    assert "total_cuttings_taken" not in seed_resp
    assert seed_resp["phase_plan"] is not None
    seed_phases = [item["phase"] for item in seed_resp["phase_plan"]["items"]]
    assert "propagation" not in seed_phases
    assert len(seed_phases) == 7
    assert seed_resp["phase_plan"]["total_planned_days"] == 102
    assert [m["growbox"] for m in seed_resp["available_mothers"]] == [
        "Alpha Mother",
        "Zeta Mother",
    ]
    assert seed_resp["available_mothers"][0]["label"] == "Alpha Mother · Amnesia Core"
    assert seed_resp["available_mothers"][0]["cultivar"] == "Amnesia Core"

    # 3) Clone run starting in propagation + linked mother: 8-phase timeline (includes propagation,
    #    total 112 d) and exposes source_mother_* fields.
    cl_coord = clone_entry.runtime_data.coordinator
    await cl_coord.async_start_new_run(
        initial_phase=GrowthPhase.PROPAGATION,
        source_mother_entry_id=mother_a.entry_id,
    )
    clone_resp = build_run_overview_response(hass, growbox="Clone Tent", language="en")
    assert_matches_typeddict(clone_resp, RunOverviewPayload, label="clone_prop_overview")
    assert clone_resp["source_mother_entry_id"] == mother_a.entry_id
    assert clone_resp["source_mother_run_id"] == ma_coord.stored_state.current_run_id
    assert clone_resp["source_mother_label"] == "Alpha Mother · Amnesia Core"
    assert clone_resp["phase_plan"] is not None
    clone_phases = [item["phase"] for item in clone_resp["phase_plan"]["items"]]
    assert clone_phases[0] == "propagation"
    assert len(clone_phases) == 8
    assert clone_resp["phase_plan"]["total_planned_days"] == 112

    # 4) Non-admin WS users never receive cross-tent available_mothers metadata.
    non_admin_resp = build_run_overview_response(
        hass, growbox="Clone Tent", language="en", is_admin=False
    )
    assert "available_mothers" not in non_admin_resp

    # 5) Standby, post-harvest, and already-archived mother entries are excluded from available_mothers.
    mz_coord.stored_state.operating_mode = OperatingMode.STANDBY
    standby_filtered = build_run_overview_response(hass, growbox="Clone Tent", language="en")
    assert [m["growbox"] for m in standby_filtered["available_mothers"]] == ["Alpha Mother"]

    mz_coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
    mz_coord.stored_state.active_phase = GrowthPhase.DRYING
    drying_filtered = build_run_overview_response(hass, growbox="Clone Tent", language="en")
    assert [m["growbox"] for m in drying_filtered["available_mothers"]] == ["Alpha Mother"]

    # 6) Post-harvest "current" view computes total_cuttings_taken over current_run_journal only
    #    (no ghost archived cuttings from the completed cultivation run).
    await cl_coord.async_add_journal_entry(cuttings_count=7)
    await cl_coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    post_harvest_resp = build_run_overview_response(hass, growbox="Clone Tent", language="en")
    assert "total_cuttings_taken" not in post_harvest_resp
