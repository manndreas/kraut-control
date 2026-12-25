"""Unit tests for HA Recorder Long-Term Statistics discovery, parsing, and warnings."""

from __future__ import annotations

import math
from datetime import UTC, datetime, time, timedelta, timezone
from types import MappingProxyType
from unittest.mock import AsyncMock, MagicMock, patch
from zoneinfo import ZoneInfo

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_GENETICS_TYPE,
    CONF_LIGHTS_ON_TIME,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_RECIPE_NAME,
    CONF_ZONE_NAME,
    DOMAIN,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine.climate_series import PhasePhotoperiodWindow
from custom_components.kraut_control.engine.models import GrowthPhase
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.runs.export.statistics import (
    LUNG_STAT_KEYS,
    TENT_STAT_KEYS,
    _async_query_period_statistics,
    _build_daily_metric_statistics,
    _build_hourly_metric_statistics,
    _discover_metric_entities,
    build_run_phase_windows,
    build_statistics_warning,
    resolve_entry_lights_on_time,
)

from ._helpers import make_growbox_entry


def _add_registered_sensor(
    entity_reg: er.EntityRegistry,
    *,
    entry_id: str,
    unique_id: str,
    suggested_object_id: str,
    unit_of_measurement: str | None = None,
) -> str:
    reg_entry = entity_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        unique_id,
        config_entry=None,
        suggested_object_id=suggested_object_id,
        unit_of_measurement=unit_of_measurement,
    )
    updated = entity_reg.async_update_entity(reg_entry.entity_id, config_entry_id=entry_id)
    return updated.entity_id


async def test_discover_metric_entities_tent_lung_and_irrigation_slug_collisions(
    hass: HomeAssistant,
) -> None:
    """Discover tent, lung-room, and irrigation metrics with sentinel-safe slug dedup."""
    entry = make_growbox_entry(name="Discovery Tent", entry_id="entry_disc_1")
    entry.add_to_hass(hass)

    lung_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Basement",
        unique_id=None,
        data=MappingProxyType({}),
        subentry_id="sub_lung_1",
    )
    recipe_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="Custom Bloom",
        unique_id=None,
        data=MappingProxyType({CONF_RECIPE_NAME: "Custom Bloom"}),
        subentry_id="sub_recipe_1",
    )
    zone_conf_name = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Stale Title",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "Coco Drip"}),
        subentry_id="sub_coco",
    )
    zone_title_only = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Perlite Bed",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "   "}),
        subentry_id="sub_perlite",
    )
    zone_emoji = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="🌱🌿",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "🌱🌿"}),
        subentry_id="SUB_EMOJI_1",
    )
    zone_punct = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="---",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "---"}),
        subentry_id="SUB_PUNCT_2",
    )
    zone_blank = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="   ",
        unique_id=None,
        data=MappingProxyType({}),
        subentry_id="SUB_BLANK_3",
    )
    zone_literal_unknown = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Unknown",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "Unknown"}),
        subentry_id="sub_lit_unk",
    )
    zone_dup_a = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 1",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "Zone 1"}),
        subentry_id="sub_dup_a",
    )
    zone_dup_b = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 1",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "Zone 1"}),
        subentry_id="sub_dup_b",
    )
    # Cross-collides with zone_dup_b's disambiguated key `soil_moisture_zone_1_sub_dup_b`.
    zone_cross_collision = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 1 sub_dup_b",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "Zone 1 sub_dup_b"}),
        subentry_id="sub_cross_c",
    )
    zone_without_sensor = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="No Sensor Zone",
        unique_id=None,
        data=MappingProxyType({CONF_ZONE_NAME: "No Sensor Zone"}),
        subentry_id="sub_no_sensor",
    )

    for sub in (
        lung_sub,
        recipe_sub,
        zone_conf_name,
        zone_title_only,
        zone_emoji,
        zone_punct,
        zone_blank,
        zone_literal_unknown,
        zone_dup_a,
        zone_dup_b,
        zone_cross_collision,
        zone_without_sensor,
    ):
        hass.config_entries.async_add_subentry(entry, sub)

    entity_reg = er.async_get(hass)
    temp_eid = _add_registered_sensor(
        entity_reg,
        entry_id=entry.entry_id,
        unique_id=entity_unique_id(entry.entry_id, TENT_STAT_KEYS[0]),
        suggested_object_id="disc_canopy_temp",
    )
    lung_temp_eid = _add_registered_sensor(
        entity_reg,
        entry_id=entry.entry_id,
        unique_id=entity_unique_id(entry.entry_id, LUNG_STAT_KEYS[0], subentry_id="sub_lung_1"),
        suggested_object_id="disc_lung_temp",
    )

    zone_eids: dict[str, str] = {}
    for sub in (
        zone_conf_name,
        zone_title_only,
        zone_emoji,
        zone_punct,
        zone_blank,
        zone_literal_unknown,
        zone_dup_a,
        zone_dup_b,
        zone_cross_collision,
    ):
        zone_eids[sub.subentry_id] = _add_registered_sensor(
            entity_reg,
            entry_id=entry.entry_id,
            unique_id=entity_unique_id(
                entry.entry_id, "soil_moisture", subentry_id=sub.subentry_id
            ),
            suggested_object_id=f"disc_soil_{sub.subentry_id.lower()}",
        )

    discovered = _discover_metric_entities(hass, entry)

    assert discovered["canopy_temperature"] == temp_eid
    assert "canopy_humidity" not in discovered
    assert discovered["lung_room_temperature"] == lung_temp_eid
    assert "lung_room_humidity" not in discovered

    assert discovered["soil_moisture_coco_drip"] == zone_eids["sub_coco"]
    assert discovered["soil_moisture_perlite_bed"] == zone_eids["sub_perlite"]
    assert discovered["soil_moisture_sub_emoji_1"] == zone_eids["SUB_EMOJI_1"]
    assert discovered["soil_moisture_sub_punct_2"] == zone_eids["SUB_PUNCT_2"]
    assert discovered["soil_moisture_sub_blank_3"] == zone_eids["SUB_BLANK_3"]
    assert discovered["soil_moisture_unknown"] == zone_eids["sub_lit_unk"]
    assert discovered["soil_moisture_zone_1_sub_dup_a"] == zone_eids["sub_dup_a"]
    assert discovered["soil_moisture_zone_1_sub_dup_b"] == zone_eids["sub_dup_b"]
    assert discovered["soil_moisture_zone_1_sub_dup_b_2"] == zone_eids["sub_cross_c"]
    assert "soil_moisture_no_sensor_zone" not in discovered
    assert len([k for k in discovered if k.startswith("soil_moisture_")]) == 9


async def test_resolve_entry_lights_on_time_variants(hass: HomeAssistant) -> None:
    """Resolve valid strings, native time objects, and malformed lights_on_time fallbacks."""
    entry = make_growbox_entry(name="Lights Time Tent", lights_on_time="07:15:30")
    entry.add_to_hass(hass)
    assert resolve_entry_lights_on_time(entry) == time(7, 15, 30)

    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_LIGHTS_ON_TIME: " 08:45 "}
    )
    assert resolve_entry_lights_on_time(entry) == time(8, 45)

    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_LIGHTS_ON_TIME: time(5, 30, tzinfo=UTC, fold=1)}
    )
    resolved_native = resolve_entry_lights_on_time(entry)
    assert resolved_native == time(5, 30)
    assert resolved_native.tzinfo is None
    assert resolved_native.fold == 0

    for bad_value in (
        "bad-time",
        "25:00:00",
        "",
        "   ",
        None,
        123,
        datetime(2026, 7, 1, 9, 0, tzinfo=UTC),
    ):
        hass.config_entries.async_update_entry(
            entry, data={**entry.data, CONF_LIGHTS_ON_TIME: bad_value}
        )
        assert resolve_entry_lights_on_time(entry) == time(6, 0)


async def test_build_run_phase_windows_recipes_autoflower_and_malformed_inputs(
    hass: HomeAssistant,
) -> None:
    """Build photoperiod windows using custom_recipe_label, autoflower options, and safe guards."""
    entry = make_growbox_entry(
        name="Phase Window Tent",
        genetics_type="autoflower",
        options={CONF_AUTOFLOWER_HOURS_ON: 20.0},
    )
    entry.add_to_hass(hass)

    sub_named = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="Ignored Title",
        unique_id=None,
        data=MappingProxyType({CONF_RECIPE_NAME: "Fast Bloom", CONF_PHOTOPERIOD_HOURS_ON: 14.0}),
        subentry_id="rec_named",
    )
    sub_title_fallback = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="Title Recipe",
        unique_id=None,
        data=MappingProxyType({CONF_RECIPE_NAME: "   ", CONF_PHOTOPERIOD_HOURS_ON: 15.0}),
        subentry_id="rec_title",
    )
    sub_id_fallback = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="",
        unique_id=None,
        data=MappingProxyType({CONF_RECIPE_NAME: "   ", CONF_PHOTOPERIOD_HOURS_ON: 16.0}),
        subentry_id="rec_id_only",
    )
    sub_bad_hours = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="Bad Hours",
        unique_id=None,
        data=MappingProxyType({CONF_RECIPE_NAME: "Bad Hours", CONF_PHOTOPERIOD_HOURS_ON: True}),
        subentry_id="rec_bad",
    )
    sub_lung = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Lung",
        unique_id=None,
        data=MappingProxyType({CONF_PHOTOPERIOD_HOURS_ON: 10.0}),
        subentry_id="lung_ignore",
    )
    for sub in (sub_named, sub_title_fallback, sub_id_fallback, sub_bad_hours, sub_lung):
        hass.config_entries.async_add_subentry(entry, sub)

    windows, fb_hours, fb_lock = build_run_phase_windows(
        entry,
        {
            "genetics_type": "bogus_genetics",  # falls back to entry.data autoflower (20h)
            "active_phase": GrowthPhase.EARLY_FLOWER.value,
            "phase_history": [
                "not-a-mapping",
                {"phase": "early_veg", "started_at": None},
                {"phase": "early_veg", "started_at": "9999-12-31T23:59:59-05:00"},
                {"phase": 123, "started_at": "2026-07-01T00:00:00+00:00"},
                {"phase": "bogus_phase", "started_at": "2026-07-01T00:00:00+00:00"},
                {
                    "phase": GrowthPhase.EARLY_FLOWER.value,
                    "started_at": "2026-07-01T00:00:00+00:00",
                    "ended_at": "2026-07-05T00:00:00+00:00",
                    "custom_recipe_name": "Fast Bloom",
                },
                {
                    "phase": GrowthPhase.LATE_FLOWER.value,
                    "started_at": "2026-07-05T00:00:00+00:00",
                    "ended_at": "2026-07-10T00:00:00+00:00",
                    "custom_recipe_name": "Title Recipe",
                },
                {
                    "phase": GrowthPhase.STRETCH.value,
                    "started_at": "2026-07-10T00:00:00+00:00",
                    "ended_at": "9999-12-31T23:59:59-05:00",  # overflows -> open-ended None
                    "custom_recipe_name": "rec_id_only",
                },
                {
                    "phase": GrowthPhase.EARLY_VEG.value,
                    "started_at": "2026-07-15T00:00:00+00:00",
                    "custom_recipe_name": "Bad Hours",
                },
                {
                    "phase": GrowthPhase.DRYING.value,
                    "started_at": "2026-07-20T00:00:00+00:00",
                    "custom_recipe_name": "Fast Bloom",
                },
            ],
        },
    )

    assert [w.hours_on for w in windows] == [14.0, 15.0, 16.0, 20.0, 0.0]
    assert [w.lock_light_off for w in windows] == [False, False, False, False, True]
    assert windows[2].ended_at_utc is None
    assert fb_hours == 20.0
    assert fb_lock is False

    # Non-sequence / string phase_history and photoperiod override with invalid active_phase.
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_GENETICS_TYPE: "autoflower"},
        options={CONF_AUTOFLOWER_HOURS_ON: float("nan")},
    )
    w_str, fb_h2, fb_l2 = build_run_phase_windows(
        entry,
        {
            "genetics_type": "photoperiod",
            "active_phase": "unknown_phase",
            "phase_history": "early_veg",
        },
    )
    assert w_str == []
    assert fb_h2 == 18.0
    assert fb_l2 is False

    w_int, fb_h3, fb_l3 = build_run_phase_windows(
        entry,
        {
            "active_phase": GrowthPhase.DRYING.value,
            "phase_history": 42,
        },
    )
    assert w_int == []
    assert fb_h3 == 0.0
    assert fb_l3 is True


def test_build_statistics_warning_all_branches_and_non_finite_coverage() -> None:
    """Exercise every warning branch, resolution label, and non-finite coverage filtering."""
    entities = {"canopy_temperature": "sensor.t", "canopy_humidity": "sensor.h"}

    assert (
        build_statistics_warning(
            include_statistics=False,
            metric_entities=entities,
            recorder_queried=True,
            recorder_ok=False,
            statistics_available=False,
            observed_keys=set(),
            coverage_samples=[],
            resolution=STATISTICS_RESOLUTION_DAY,
        )
        is None
    )
    assert "No KrautControl telemetry sensors" in str(
        build_statistics_warning(
            include_statistics=True,
            metric_entities={},
            recorder_queried=False,
            recorder_ok=False,
            statistics_available=False,
            observed_keys=set(),
            coverage_samples=[],
            resolution=STATISTICS_RESOLUTION_DAY,
        )
    )
    assert (
        build_statistics_warning(
            include_statistics=True,
            metric_entities=entities,
            recorder_queried=False,
            recorder_ok=False,
            statistics_available=False,
            observed_keys=set(),
            coverage_samples=[],
            resolution=STATISTICS_RESOLUTION_DAY,
        )
        is None
    )
    assert "Recorder is unavailable" in str(
        build_statistics_warning(
            include_statistics=True,
            metric_entities=entities,
            recorder_queried=True,
            recorder_ok=False,
            statistics_available=False,
            observed_keys=set(),
            coverage_samples=[],
            resolution=STATISTICS_RESOLUTION_DAY,
        )
    )
    assert "excluded from Recorder" in str(
        build_statistics_warning(
            include_statistics=True,
            metric_entities=entities,
            recorder_queried=True,
            recorder_ok=True,
            statistics_available=False,
            observed_keys=set(),
            coverage_samples=[],
            resolution=STATISTICS_RESOLUTION_DAY,
        )
    )

    # Healthy at exact threshold (50.0), empty samples, and all-non-finite samples.
    for samples in ([50.0, 50.0], [], [float("nan"), float("inf")], [140.0]):
        assert (
            build_statistics_warning(
                include_statistics=True,
                metric_entities=entities,
                recorder_queried=True,
                recorder_ok=True,
                statistics_available=True,
                observed_keys=frozenset(entities),
                coverage_samples=samples,
                resolution=STATISTICS_RESOLUTION_DAY,
            )
            is None
        )

    # Missing only.
    missing_only = build_statistics_warning(
        include_statistics=True,
        metric_entities=entities,
        recorder_queried=True,
        recorder_ok=True,
        statistics_available=True,
        observed_keys={"canopy_temperature"},
        coverage_samples=[80.0],
        resolution=STATISTICS_RESOLUTION_HOUR,
    )
    assert missing_only is not None
    assert "canopy_humidity" in missing_only
    assert "Partial Recorder coverage" not in missing_only

    # Low coverage only (filters NaN and clamps negative average to 0.0%).
    low_only = build_statistics_warning(
        include_statistics=True,
        metric_entities=entities,
        recorder_queried=True,
        recorder_ok=True,
        statistics_available=True,
        observed_keys=set(entities),
        coverage_samples=[float("nan"), -15.0],
        resolution=STATISTICS_RESOLUTION_HOUR,
    )
    assert low_only == "Partial Recorder coverage (average 0.0% of expected hourly buckets)."

    # Both missing and low coverage (daily label, mixed finite values).
    both = build_statistics_warning(
        include_statistics=True,
        metric_entities=entities,
        recorder_queried=True,
        recorder_ok=True,
        statistics_available=True,
        observed_keys={"canopy_temperature"},
        coverage_samples=[20.0, 40.0, float("inf")],
        resolution=STATISTICS_RESOLUTION_DAY,
    )
    assert both == (
        "Partial Recorder coverage (average 30.0% of expected daily buckets); "
        "no Long-Term Statistics found for: canopy_humidity."
    )


def test_daily_and_hourly_stat_parsing_numeric_hygiene_dst_and_overflow() -> None:
    """Verify -0.0 cleanup, overflow-safe sums/means, DST day/night splits, and row guards."""
    berlin = ZoneInfo("Europe/Berlin")
    t0 = datetime(2026, 3, 29, 0, 0, tzinfo=UTC)  # EU spring-forward date
    t1 = t0 + timedelta(days=2)
    overflow_tz = timezone(timedelta(hours=-5))
    overflow_dt = datetime(9999, 12, 31, 23, 59, tzinfo=overflow_tz)
    near_max_utc = datetime(9999, 12, 31, 23, 30, tzinfo=UTC)

    # 1) Daily builder: -0.0 normalization, non-mapping/invalid rows, overflow row & bounds.
    daily_zero = _build_daily_metric_statistics(
        entity_id="sensor.zero",
        unit="°C",
        rows=[
            "not-a-mapping",
            None,
            {"start": "bad", "mean": 10.0},
            {"start": t0.timestamp(), "min": None, "mean": float("nan"), "max": True},
            {"start": near_max_utc, "mean": 12.0},  # overflows Europe/Berlin (+01:00)
            {
                "start": t0.timestamp(),
                "min": -0.0001,
                "mean": -0.0,
                "max": -0.0004,
                "change": -0.0001,
            },
        ],
        start_time=overflow_dt,
        end_time=t1,
        local_tz=berlin,
    )
    assert daily_zero["samples"] == 1
    assert daily_zero["coverage_pct"] == 0.0
    for val in (
        daily_zero["min"],
        daily_zero["mean"],
        daily_zero["max"],
        daily_zero["total_change"],
    ):
        assert isinstance(val, float)
        assert val == 0.0
        assert math.copysign(1.0, val) > 0.0
    row0 = daily_zero["daily"][0]
    for rval in (row0["min"], row0["mean"], row0["max"], row0["change"]):
        assert isinstance(rval, float)
        assert rval == 0.0
        assert math.copysign(1.0, rval) > 0.0

    # 2) Extreme finite floats: overflow-free mean & graceful None on overflowing change sum.
    daily_extreme = _build_daily_metric_statistics(
        entity_id="sensor.extreme",
        unit=None,
        rows=[
            {"start": t0.timestamp(), "mean": 1e308, "change": 1e308},
            {"start": (t0 + timedelta(days=1)).timestamp(), "mean": 1.5e308, "change": 1e308},
        ],
        start_time=t0,
        end_time=t1,
        local_tz=UTC,
    )
    assert daily_extreme["samples"] == 2
    assert daily_extreme["mean"] == pytest.approx(1.25e308)
    assert daily_extreme["total_change"] is None

    # 3) Hourly builder: DST classification, day-only + night-only days, overflow row & change sum.
    windows = [
        PhasePhotoperiodWindow(
            phase=GrowthPhase.EARLY_VEG,
            started_at_utc=t0 - timedelta(days=1),
            ended_at_utc=None,
            hours_on=18.0,
            lock_light_off=False,
        )
    ]
    hourly = _build_hourly_metric_statistics(
        entity_id="sensor.canopy_temp",
        unit="°C",
        rows=[
            "not-a-mapping",
            {"start": near_max_utc, "mean": 25.0},  # overflows Europe/Berlin
            # 2026-03-29 03:00 UTC = 04:00 CEST (night before 06:00 CEST lights-on)
            {
                "start": datetime(2026, 3, 29, 3, 0, tzinfo=UTC),
                "min": 19.0,
                "mean": 20.0,
                "max": 21.0,
                "change": 1e308,
            },
            # 2026-03-29 04:00 UTC = 06:00 CEST (day at lights-on)
            {
                "start": datetime(2026, 3, 29, 4, 0, tzinfo=UTC),
                "min": 23.0,
                "mean": 25.0,
                "max": 27.0,
                "change": 1e308,
            },
            # 2026-03-30 10:00 UTC = 12:00 CEST (day-only day)
            {
                "start": datetime(2026, 3, 30, 10, 0, tzinfo=UTC),
                "mean": 26.0,
            },
        ],
        start_time=t0,
        end_time=t1,
        lights_on_time=time(6, 0),
        local_tz=berlin,
        phase_windows=windows,
        fallback_hours_on=12.0,
        fallback_lock_light_off=False,
    )
    assert hourly["samples"] == 3
    assert hourly["total_change"] is None
    assert [row["period"] for row in hourly["hourly"]] == ["night", "day", "day"]
    # Day 1 overflowing hourly change sum omits "change" instead of emitting Infinity.
    assert hourly["daily"][0] == {"date": "2026-03-29", "min": 19.0, "mean": 22.5, "max": 27.0}
    assert hourly["daily"][1] == {"date": "2026-03-30", "mean": 26.0}
    assert len(hourly["day_night_daily"]) == 2
    assert hourly["day_night_daily"][0]["day"] is not None
    assert hourly["day_night_daily"][0]["night"] is not None
    assert hourly["day_night_daily"][1]["day"] is not None
    assert hourly["day_night_daily"][1]["night"] is None
    assert hourly["day_night_summary"]["day_samples"] == 2
    assert hourly["day_night_summary"]["night_samples"] == 1
    assert hourly["day_night_summary"]["day_night_delta"] == 5.5

    # 4) Hourly change-only metric (e.g. run_energy) omits empty day/night structures.
    energy_hourly = _build_hourly_metric_statistics(
        entity_id="sensor.run_energy",
        unit="kWh",
        rows=[
            {"start": t0.timestamp(), "change": 0.25},
            {"start": (t0 + timedelta(hours=1)).timestamp(), "change": 0.75},
        ],
        start_time=t0,
        end_time=t0 + timedelta(hours=2),
        lights_on_time=time(6, 0),
        local_tz=UTC,
        phase_windows=(),
        fallback_hours_on=18.0,
        fallback_lock_light_off=False,
    )
    assert energy_hourly["samples"] == 2
    assert energy_hourly["total_change"] == 1.0
    assert energy_hourly["daily"] == [{"date": "2026-03-29", "change": 1.0}]
    assert "day_night_daily" not in energy_hourly
    assert "day_night_summary" not in energy_hourly


async def test_async_query_period_statistics_recorder_states_bounds_and_units(
    hass: HomeAssistant,
) -> None:
    """Verify Recorder query guards, bounds normalization, empty filtering, and unit fallback."""
    t0 = datetime(2026, 7, 1, 0, 0, tzinfo=UTC)
    t1 = t0 + timedelta(hours=4)
    overflow_dt = datetime(9999, 12, 31, 23, 59, tzinfo=timezone(timedelta(hours=-5)))

    # 1) Inverted, equal, overflowing bounds and empty metric_entities skip Recorder completely.
    with patch(
        "homeassistant.components.recorder.get_instance",
        side_effect=AssertionError("Recorder must not be called"),
    ):
        assert await _async_query_period_statistics(
            hass,
            start_time=t1,
            end_time=t0,
            metric_entities={"canopy_temperature": "sensor.t"},
        ) == (True, {})
        assert await _async_query_period_statistics(
            hass,
            start_time=t0,
            end_time=t0,
            metric_entities={"canopy_temperature": "sensor.t"},
        ) == (True, {})
        assert await _async_query_period_statistics(
            hass,
            start_time=overflow_dt,
            end_time=t1,
            metric_entities={"canopy_temperature": "sensor.t"},
        ) == (True, {})
        assert await _async_query_period_statistics(
            hass,
            start_time=t0,
            end_time=t1,
            metric_entities={},
        ) == (True, {})
        assert await _async_query_period_statistics(
            hass,
            start_time=t0,
            end_time=t1,
            metric_entities={"canopy_temperature": ""},
        ) == (True, {})

    # 2) Recorder unavailable: raises, returns None, executor raises, or returns non-mapping.
    with patch("homeassistant.components.recorder.get_instance", side_effect=KeyError("recorder")):
        assert await _async_query_period_statistics(
            hass,
            start_time=t0,
            end_time=t1,
            metric_entities={"canopy_temperature": "sensor.t"},
        ) == (False, {})

    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        assert await _async_query_period_statistics(
            hass,
            start_time=t0,
            end_time=t1,
            metric_entities={"canopy_temperature": "sensor.t"},
        ) == (False, {})

    failing_rec = MagicMock()
    failing_rec.async_add_executor_job = AsyncMock(side_effect=RuntimeError("db locked"))
    with patch("homeassistant.components.recorder.get_instance", return_value=failing_rec):
        assert await _async_query_period_statistics(
            hass,
            start_time=t0,
            end_time=t1,
            metric_entities={"canopy_temperature": "sensor.t"},
        ) == (False, {})

    bad_payload_rec = MagicMock()
    bad_payload_rec.async_add_executor_job = AsyncMock(return_value=["not-a-mapping"])
    with patch("homeassistant.components.recorder.get_instance", return_value=bad_payload_rec):
        assert await _async_query_period_statistics(
            hass,
            start_time=t0,
            end_time=t1,
            metric_entities={"canopy_temperature": "sensor.t"},
        ) == (False, {})

    # 3) Unit resolution (live state > entity registry > None), naive bounds, and row filtering.
    entry = make_growbox_entry(name="Unit Query Tent", entry_id="entry_unit_1")
    entry.add_to_hass(hass)
    entity_reg = er.async_get(hass)

    eid_live = _add_registered_sensor(
        entity_reg,
        entry_id=entry.entry_id,
        unique_id=entity_unique_id(entry.entry_id, "canopy_temperature"),
        suggested_object_id="unit_live_temp",
        unit_of_measurement="K",
    )
    hass.states.async_set(eid_live, "24.5", {"unit_of_measurement": "°C"})

    eid_blank_live = _add_registered_sensor(
        entity_reg,
        entry_id=entry.entry_id,
        unique_id=entity_unique_id(entry.entry_id, "canopy_humidity"),
        suggested_object_id="unit_blank_live_rh",
        unit_of_measurement="%",
    )
    hass.states.async_set(eid_blank_live, "55.0", {"unit_of_measurement": "   "})

    eid_reg_only = _add_registered_sensor(
        entity_reg,
        entry_id=entry.entry_id,
        unique_id=entity_unique_id(entry.entry_id, "leaf_vpd"),
        suggested_object_id="unit_reg_only_vpd",
        unit_of_measurement="kPa",
    )

    eid_no_unit = _add_registered_sensor(
        entity_reg,
        entry_id=entry.entry_id,
        unique_id=entity_unique_id(entry.entry_id, "stability_score"),
        suggested_object_id="unit_none_score",
        unit_of_measurement=None,
    )

    captured_calls: list[tuple[object, ...]] = []

    async def _fake_exec(fn: object, *args: object) -> dict[str, object]:
        del fn
        captured_calls.append(args)
        return {
            eid_live: [{"start": t0.timestamp(), "min": 23.0, "mean": 24.0, "max": 25.0}],
            eid_blank_live: [{"start": t0.timestamp(), "mean": 55.0}],
            eid_reg_only: [{"start": t0.timestamp(), "mean": 1.15}],
            eid_no_unit: [{"start": t0.timestamp(), "mean": 92.0}],
            "sensor.corrupt_str": "not-a-row-list",
            "sensor.empty_buckets": [{"start": t0.timestamp(), "mean": None}],
            "sensor.missing_rows": [],
        }

    ok_rec = MagicMock()
    ok_rec.async_add_executor_job = AsyncMock(side_effect=_fake_exec)

    metric_entities = {
        "canopy_temperature": eid_live,
        "canopy_humidity": eid_blank_live,
        "leaf_vpd": eid_reg_only,
        "stability_score": eid_no_unit,
        "corrupt": "sensor.corrupt_str",
        "empty_buckets": "sensor.empty_buckets",
        "missing_rows": "sensor.missing_rows",
    }

    with patch("homeassistant.components.recorder.get_instance", return_value=ok_rec):
        ok_day, day_stats = await _async_query_period_statistics(
            hass,
            start_time=t0.replace(tzinfo=None),
            end_time=t1.replace(tzinfo=None),
            metric_entities=metric_entities,
            resolution=STATISTICS_RESOLUTION_DAY,
        )
        ok_hour, hour_stats = await _async_query_period_statistics(
            hass,
            start_time=t0,
            end_time=t1,
            metric_entities={"canopy_temperature": eid_live, "empty": "sensor.empty_buckets"},
            resolution=STATISTICS_RESOLUTION_HOUR,
        )

    assert ok_day is True
    assert set(day_stats) == {
        "canopy_temperature",
        "canopy_humidity",
        "leaf_vpd",
        "stability_score",
    }
    assert day_stats["canopy_temperature"]["unit"] == "°C"
    assert day_stats["canopy_humidity"]["unit"] == "%"
    assert day_stats["leaf_vpd"]["unit"] == "kPa"
    assert day_stats["stability_score"]["unit"] is None

    # Naive bounds were normalized to UTC before querying Recorder.
    assert captured_calls[0][1] == t0
    assert captured_calls[0][2] == t1
    assert captured_calls[0][6] == {"mean", "min", "max", "change"}

    assert ok_hour is True
    assert set(hour_stats) == {"canopy_temperature"}
    assert len(hour_stats["canopy_temperature"]["hourly"]) == 1
