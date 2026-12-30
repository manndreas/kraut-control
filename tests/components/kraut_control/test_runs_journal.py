"""Unit tests for ``custom_components.kraut_control.runs.journal``."""

from __future__ import annotations

import asyncio
import json
import math
from datetime import UTC, date, datetime, timedelta, timezone, tzinfo
from types import MappingProxyType
from unittest.mock import AsyncMock, MagicMock, patch
from zoneinfo import ZoneInfo

import pytest
from homeassistant.core import HomeAssistant, State
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.persistence import (
    AiJournalMetadata,
    JournalMedia,
    RunJournalEntry,
    TrichomeReading,
)
from custom_components.kraut_control.runs import journal as journal_mod
from custom_components.kraut_control.runs.journal import (
    _clamped_window,
    _parse_history_timestamp,
    _pick_closest_history_value,
    _pick_closest_stat_mean,
    async_backfill_climate_context,
    journal_entry_to_dict,
    parse_journal_timestamp,
    parse_stat_start_utc,
    validate_timestamp_in_run_bounds,
)


class _NullOffsetTz(tzinfo):
    """Custom tzinfo returning ``None`` from ``utcoffset`` (treated as naive by Python)."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        del dt
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        del dt
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        del dt
        return None


class _EmptyStringObj:
    """Object whose ``__str__`` returns whitespace to ensure non-strings are not stringified."""

    def __str__(self) -> str:
        return "   "


def _register_entry_sensors(
    hass: HomeAssistant,
    entry_id: str,
    keys: tuple[str, ...],
) -> dict[str, str]:
    """Add a MockConfigEntry and real HA entity registry sensor rows for the given keys."""
    config_entry = MockConfigEntry(domain=DOMAIN, entry_id=entry_id)
    config_entry.add_to_hass(hass)
    registry = er.async_get(hass)
    entity_ids: dict[str, str] = {}
    for key in keys:
        reg_entry = registry.async_get_or_create(
            "sensor",
            DOMAIN,
            entity_unique_id(entry_id, key),
            config_entry=config_entry,
        )
        entity_ids[key] = reg_entry.entity_id
    return entity_ids


def test_module_all_exports_public_api() -> None:
    """Verify ``__all__`` exposes the exact public API of ``runs.journal``."""
    expected = {
        "async_backfill_climate_context",
        "journal_entry_to_dict",
        "parse_journal_timestamp",
        "parse_stat_start_utc",
        "validate_timestamp_in_run_bounds",
    }
    assert set(journal_mod.__all__) == expected
    for name in expected:
        assert hasattr(journal_mod, name)


def test_parse_journal_timestamp_valid_inputs_and_dst_handling() -> None:
    """Verify empty, aware, naive, DST fold/gap, and ISO string timestamp parsing."""
    original_tz = dt_util.get_default_time_zone()
    berlin = ZoneInfo("Europe/Berlin")
    dt_util.set_default_time_zone(berlin)
    try:
        assert parse_journal_timestamp(None) is None
        assert parse_journal_timestamp("") is None
        assert parse_journal_timestamp("   \t\n  ") is None

        # Aware UTC and offset datetimes normalize directly to UTC.
        aware_utc = datetime(2026, 6, 10, 12, 0, 15, tzinfo=UTC)
        assert parse_journal_timestamp(aware_utc) == aware_utc

        plus_two = datetime(2026, 6, 10, 14, 0, tzinfo=timezone(timedelta(hours=2)))
        assert parse_journal_timestamp(plus_two) == datetime(2026, 6, 10, 12, 0, tzinfo=UTC)

        # Naive datetimes and tzinfo with utcoffset() == None use HA local time (CEST = UTC+2).
        naive_summer = datetime(2026, 6, 10, 14, 30)
        assert parse_journal_timestamp(naive_summer) == datetime(2026, 6, 10, 12, 30, tzinfo=UTC)
        null_offset_dt = datetime(2026, 6, 10, 14, 30, tzinfo=_NullOffsetTz())
        assert parse_journal_timestamp(null_offset_dt) == datetime(2026, 6, 10, 12, 30, tzinfo=UTC)

        # Winter local time (CET = UTC+1).
        naive_winter = datetime(2026, 1, 15, 13, 0)
        assert parse_journal_timestamp(naive_winter) == datetime(2026, 1, 15, 12, 0, tzinfo=UTC)

        # DST fallback ambiguous hour in Europe/Berlin (2026-10-25 02:30 occurs twice).
        assert parse_journal_timestamp(datetime(2026, 10, 25, 2, 30, fold=0)) == datetime(
            2026, 10, 25, 0, 30, tzinfo=UTC
        )
        assert parse_journal_timestamp(datetime(2026, 10, 25, 2, 30, fold=1)) == datetime(
            2026, 10, 25, 1, 30, tzinfo=UTC
        )
        assert parse_journal_timestamp(
            datetime(2026, 10, 25, 2, 30, tzinfo=berlin, fold=1)
        ) == datetime(2026, 10, 25, 1, 30, tzinfo=UTC)
        assert parse_journal_timestamp("2026-10-25T02:30:00+02:00") == datetime(
            2026, 10, 25, 0, 30, tzinfo=UTC
        )
        assert parse_journal_timestamp("2026-10-25T02:30:00+01:00") == datetime(
            2026, 10, 25, 1, 30, tzinfo=UTC
        )
        assert parse_journal_timestamp("2026-10-25T02:30:00") == datetime(
            2026, 10, 25, 0, 30, tzinfo=UTC
        )

        # DST spring-forward nonexistent local time resolves without error under PEP 495.
        assert parse_journal_timestamp("2026-03-29T02:30:00") == datetime(
            2026, 3, 29, 1, 30, tzinfo=UTC
        )

        # ISO string trimming, Z suffix, microseconds, and date-only strings.
        assert parse_journal_timestamp("  2026-06-10T12:00:00.123456Z  ") == datetime(
            2026, 6, 10, 12, 0, 0, 123456, tzinfo=UTC
        )
        assert parse_journal_timestamp("2026-06-10") == datetime(2026, 6, 9, 22, 0, tzinfo=UTC)
    finally:
        dt_util.set_default_time_zone(original_tz)


@pytest.mark.parametrize(
    "bad_input",
    [
        "not-a-timestamp",
        "2026/06/10 12:00",
        "2026-02-30T12:00:00",
        "2026-06-10T25:00:00",
        "2026-06-10T12:00:00+99:00",
        "0000-01-01T00:00:00Z",
        "10000-01-01T00:00:00Z",
        "9999-12-31T23:59:59-05:00",
        "0001-01-01T00:00:00+05:00",
        datetime(9999, 12, 31, 23, 59, 59, tzinfo=timezone(timedelta(hours=-5))),
        datetime(1, 1, 1, 0, 0, 0, tzinfo=timezone(timedelta(hours=5))),
        True,
        False,
        0,
        1700000000,
        3.14,
        date(2026, 6, 10),
        [],
        {},
        _EmptyStringObj(),
    ],
)
def test_parse_journal_timestamp_rejects_invalid_and_overflowing_inputs(bad_input: object) -> None:
    """Verify malformed strings, non-strings, and UTC overflows raise ServiceValidationError."""
    with pytest.raises(ServiceValidationError) as err_info:
        parse_journal_timestamp(bad_input)
    assert err_info.value.translation_domain == DOMAIN
    assert err_info.value.translation_key == "invalid_journal_timestamp"


def test_validate_timestamp_in_run_bounds_edges_and_overflow_safety() -> None:
    """Verify grace boundaries, naive/aware normalization, extreme bounds, and inverted bounds."""
    lower = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
    upper = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)

    # Normal in-bounds, exact grace boundaries, and unbounded lower.
    validate_timestamp_in_run_bounds(target_utc=lower, lower_utc=lower, upper_utc=upper)
    validate_timestamp_in_run_bounds(target_utc=upper, lower_utc=lower, upper_utc=upper)
    validate_timestamp_in_run_bounds(
        target_utc=lower - timedelta(seconds=60),
        lower_utc=lower,
        upper_utc=upper,
    )
    validate_timestamp_in_run_bounds(
        target_utc=upper + timedelta(seconds=60),
        lower_utc=lower,
        upper_utc=upper,
    )
    validate_timestamp_in_run_bounds(
        target_utc=datetime(2020, 1, 1, tzinfo=UTC),
        lower_utc=None,
        upper_utc=upper,
    )

    # Mixed naive, UTC, and non-UTC offset inputs compare cleanly without TypeError.
    validate_timestamp_in_run_bounds(
        target_utc=datetime(2026, 6, 10, 14, 0, tzinfo=timezone(timedelta(hours=2))),
        lower_utc=datetime(2026, 6, 1, 0, 0),
        upper_utc=datetime(2026, 6, 20, 12, 0),
    )

    # Extreme datetime.min and datetime.max bounds must not raise OverflowError.
    utc_min = datetime.min.replace(tzinfo=UTC)
    utc_max = datetime.max.replace(tzinfo=UTC)
    validate_timestamp_in_run_bounds(target_utc=utc_min, lower_utc=utc_min, upper_utc=upper)
    validate_timestamp_in_run_bounds(target_utc=utc_max, lower_utc=lower, upper_utc=utc_max)

    # Point window (lower == upper) permits target within grace.
    validate_timestamp_in_run_bounds(target_utc=upper, lower_utc=upper, upper_utc=upper)

    # 1 microsecond beyond lower or upper grace raises journal_timestamp_out_of_range.
    for bad_target in (
        lower - timedelta(seconds=60, microseconds=1),
        upper + timedelta(seconds=60, microseconds=1),
    ):
        with pytest.raises(ServiceValidationError) as err_info:
            validate_timestamp_in_run_bounds(
                target_utc=bad_target,
                lower_utc=lower,
                upper_utc=upper,
            )
        assert err_info.value.translation_key == "journal_timestamp_out_of_range"

    # Unbounded lower still rejects targets past upper + grace.
    with pytest.raises(ServiceValidationError) as err_info:
        validate_timestamp_in_run_bounds(
            target_utc=upper + timedelta(seconds=61),
            lower_utc=None,
            upper_utc=upper,
        )
    assert err_info.value.translation_key == "journal_timestamp_out_of_range"

    # Inverted bounds fail closed even when lower - upper is smaller than the grace window.
    inverted_lower = upper + timedelta(seconds=10)
    with pytest.raises(ServiceValidationError) as err_info:
        validate_timestamp_in_run_bounds(
            target_utc=upper + timedelta(seconds=5),
            lower_utc=inverted_lower,
            upper_utc=upper,
        )
    assert err_info.value.translation_key == "journal_timestamp_out_of_range"

    # Overflowing UTC conversion on a bound raises journal_timestamp_out_of_range.
    overflow_dt = datetime(9999, 12, 31, 23, 59, 59, tzinfo=timezone(timedelta(hours=-5)))
    with pytest.raises(ServiceValidationError) as err_info:
        validate_timestamp_in_run_bounds(
            target_utc=overflow_dt,
            lower_utc=lower,
            upper_utc=upper,
        )
    assert err_info.value.translation_key == "journal_timestamp_out_of_range"


def test_parse_stat_start_utc_history_timestamp_and_clamped_window() -> None:
    """Verify LTS start parsing, history timestamp parsing, and UTC window clamping."""
    ref = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    assert parse_stat_start_utc(ref.timestamp()) == ref
    assert parse_stat_start_utc(int(ref.timestamp())) == ref
    assert parse_stat_start_utc(ref) == ref
    assert parse_stat_start_utc(ref.replace(tzinfo=None)) == ref
    assert (
        parse_stat_start_utc(datetime(2026, 6, 10, 14, 0, tzinfo=timezone(timedelta(hours=2))))
        == ref
    )

    overflow_dt = datetime(9999, 12, 31, 23, 59, 59, tzinfo=timezone(timedelta(hours=-5)))
    invalid_starts: tuple[object, ...] = (
        None,
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        1e20,
        -1e20,
        -62135596801.0,
        253402300800.0,
        overflow_dt,
        "2026-06-10T12:00:00Z",
        {},
    )
    for invalid_start in invalid_starts:
        assert parse_stat_start_utc(invalid_start) is None

    # _parse_history_timestamp additionally accepts ISO strings and ignores invalid/blank strings.
    assert _parse_history_timestamp(ref) == ref
    assert _parse_history_timestamp(ref.timestamp()) == ref
    assert _parse_history_timestamp("  2026-06-10T12:00:00Z  ") == ref
    assert _parse_history_timestamp("2026-06-10T12:00:00") == ref
    assert _parse_history_timestamp("   ") is None
    assert _parse_history_timestamp("not-a-timestamp") is None
    assert _parse_history_timestamp("2026-02-30T12:00:00") is None
    assert _parse_history_timestamp("9999-12-31T23:59:59-05:00") is None
    assert _parse_history_timestamp(1e20) is None
    assert _parse_history_timestamp(None) is None

    # _clamped_window clamps safely near datetime.min and datetime.max.
    half = timedelta(hours=2)
    assert _clamped_window(ref, half) == (ref - half, ref + half)
    utc_min = datetime.min.replace(tzinfo=UTC)
    utc_max = datetime.max.replace(tzinfo=UTC)
    assert _clamped_window(utc_min + timedelta(minutes=10), half) == (
        utc_min,
        utc_min + timedelta(minutes=10) + half,
    )
    assert _clamped_window(utc_max - timedelta(minutes=10), half) == (
        utc_max - timedelta(minutes=10) - half,
        utc_max,
    )


def test_pick_closest_history_value_filtering_and_tie_breaking() -> None:
    """Verify history picker handles State/Mapping inputs, bad values, -0.0, and tie-breaking."""
    target = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    assert _pick_closest_history_value([], target) is None

    # Sample-and-hold: prefers latest sample at or before target even when a future sample is closer.
    mixed_states: list[object] = [
        {"state": "unavailable", "last_updated": target},
        {"state": "unknown", "last_updated": target},
        {"state": "nan", "last_updated": target},
        {"state": "inf", "last_updated": target},
        {"state": "-inf", "last_updated": target},
        {"state": True, "last_updated": target},
        {"state": None, "last_updated": target},
        {"state": "24.0", "last_updated": "2026-02-30T12:00:00"},
        {"state": "24.0", "last_updated": 1e20},
        {"state": "24.0", "last_updated": None},
        object(),
        State("sensor.temp", "23.1", last_updated=target - timedelta(minutes=25)),
        MappingProxyType(
            {"state": "24.2", "last_updated": (target - timedelta(minutes=10)).isoformat()}
        ),
        {"state": "21.9", "last_updated": target - timedelta(minutes=40)},
        {"state": "25.9", "last_updated": (target + timedelta(seconds=5)).timestamp()},
    ]
    assert _pick_closest_history_value(mixed_states, target) == 24.2

    # Exact timestamp match beats earlier samples; equal-distance tie prefers sample before target.
    assert (
        _pick_closest_history_value(
            [
                {"state": "23.0", "last_updated": target - timedelta(minutes=5)},
                {"state": "24.5", "last_updated": target},
                {"state": "26.0", "last_updated": target + timedelta(minutes=5)},
            ],
            target,
        )
        == 24.5
    )
    assert (
        _pick_closest_history_value(
            [
                {"state": "26.0", "last_updated": target + timedelta(minutes=5)},
                {"state": "23.0", "last_updated": target - timedelta(minutes=5)},
            ],
            target,
        )
        == 23.0
    )

    # When only future samples exist, picks the earliest future sample regardless of order.
    assert (
        _pick_closest_history_value(
            [
                {"state": "26.0", "last_updated": target + timedelta(minutes=15)},
                {"state": "25.4", "last_updated": target + timedelta(minutes=2)},
                {"state": "25.8", "last_updated": target + timedelta(minutes=8)},
            ],
            target,
        )
        == 25.4
    )

    # Naive target_utc and -0.0 normalization.
    zero_val = _pick_closest_history_value(
        [{"state": "-0.0", "last_updated": target}],
        target.replace(tzinfo=None),
    )
    assert zero_val == 0.0
    assert math.copysign(1.0, zero_val) == 1.0


def test_pick_closest_stat_mean_filtering_and_deterministic_ties() -> None:
    """Verify LTS picker skips invalid rows, handles naive target, normalizes -0.0, and breaks ties."""
    target = datetime(2026, 6, 10, 12, 30, tzinfo=UTC)
    assert _pick_closest_stat_mean([], target) is None

    # Invalid means and starts are skipped cleanly.
    assert (
        _pick_closest_stat_mean(
            [
                {"start": target.timestamp(), "mean": None},
                {"start": target.timestamp(), "mean": True},
                {"start": target.timestamp(), "mean": float("nan")},
                {"start": target.timestamp(), "mean": float("inf")},
                {"start": "bad-start", "mean": 25.0},
                {"start": 1e20, "mean": 25.0},
            ],
            target,
        )
        is None
    )

    # Equal-distance tie (12:00 vs 13:00 around 12:30) always prefers the bucket at/before target.
    before_row = {"start": (target - timedelta(minutes=30)).timestamp(), "mean": 23.4}
    after_row = {"start": (target + timedelta(minutes=30)).timestamp(), "mean": 24.6}
    assert _pick_closest_stat_mean([before_row, after_row], target) == 23.4
    assert _pick_closest_stat_mean([after_row, before_row], target) == 23.4

    # Strictly closer future bucket beats a farther past bucket.
    near_after = {"start": (target + timedelta(minutes=10)).timestamp(), "mean": 24.9}
    assert _pick_closest_stat_mean([before_row, near_after], target) == 24.9

    # Naive target_utc is treated as UTC (not OS local TZ) and -0.0 is normalized to +0.0.
    zero_mean = _pick_closest_stat_mean(
        [{"start": target, "mean": -0.0}],
        target.replace(tzinfo=None),
    )
    assert zero_mean == 0.0
    assert math.copysign(1.0, zero_mean) == 1.0


async def test_async_backfill_climate_context_early_exits_and_recorder_failures(
    hass: HomeAssistant,
) -> None:
    """Verify graceful None returns on missing entities, overflowing target, and Recorder failures."""
    target = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)

    # Empty and unknown entry_ids return early without querying Recorder.
    assert await async_backfill_climate_context(hass, "", target) == (None, None, None)
    assert await async_backfill_climate_context(hass, "missing-entry", target) == (None, None, None)

    # Entry has non-climate entities only -> returns early without querying Recorder.
    _register_entry_sensors(hass, "entry-other", ("status",))
    with patch("homeassistant.components.recorder.get_instance") as mock_get_instance:
        assert await async_backfill_climate_context(hass, "entry-other", target) == (
            None,
            None,
            None,
        )
        mock_get_instance.assert_not_called()

    # Register all 3 climate sensors via HA's real entity registry.
    _register_entry_sensors(hass, "entry-1", ("canopy_temperature", "canopy_humidity", "leaf_vpd"))

    # Overflowing target_utc returns early before touching Recorder.
    overflow_dt = datetime(9999, 12, 31, 23, 59, 59, tzinfo=timezone(timedelta(hours=-5)))
    with patch("homeassistant.components.recorder.get_instance") as mock_get_instance:
        assert await async_backfill_climate_context(hass, "entry-1", overflow_dt) == (
            None,
            None,
            None,
        )
        mock_get_instance.assert_not_called()

    # Recorder disabled (get_instance raises) or returns None.
    with patch("homeassistant.components.recorder.get_instance", side_effect=KeyError("recorder")):
        assert await async_backfill_climate_context(hass, "entry-1", target) == (None, None, None)

    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        assert await async_backfill_climate_context(hass, "entry-1", target) == (None, None, None)

    # CancelledError propagates instead of being swallowed.
    cancel_rec = MagicMock()
    cancel_rec.async_add_executor_job = AsyncMock(side_effect=asyncio.CancelledError)
    with (
        patch("homeassistant.components.recorder.get_instance", return_value=cancel_rec),
        pytest.raises(asyncio.CancelledError),
    ):
        await async_backfill_climate_context(hass, "entry-1", target)


async def test_async_backfill_climate_context_waterfall_and_clamping(
    hass: HomeAssistant,
) -> None:
    """Verify raw history -> hour LTS -> day LTS waterfall, non-mapping guards, and rounding."""
    target = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    eids = _register_entry_sensors(
        hass,
        "entry-2",
        ("canopy_temperature", "canopy_humidity", "leaf_vpd"),
    )
    temp_eid = eids["canopy_temperature"]
    rh_eid = eids["canopy_humidity"]
    vpd_eid = eids["leaf_vpd"]

    # 1) Full raw history hit short-circuits LTS and uses executor job (never sync I/O).
    full_rec = MagicMock()

    async def _full_raw(fn: object, *args: object) -> dict[str, list[State]]:
        assert callable(fn)
        assert getattr(fn, "__name__", "") == "get_significant_states"
        return {
            temp_eid: [State(temp_eid, "-0.001", last_updated=target)],
            rh_eid: [State(rh_eid, "58.46", last_updated=target)],
            vpd_eid: [State(vpd_eid, "1.146", last_updated=target)],
        }

    full_rec.async_add_executor_job = AsyncMock(side_effect=_full_raw)
    with patch("homeassistant.components.recorder.get_instance", return_value=full_rec):
        temp_c, rh_pct, vpd_kpa = await async_backfill_climate_context(hass, "entry-2", target)
    assert (temp_c, rh_pct, vpd_kpa) == (0.0, 58.5, 1.15)
    assert temp_c is not None and math.copysign(1.0, temp_c) == 1.0
    assert full_rec.async_add_executor_job.await_count == 1

    # 2) Partial raw history -> hour LTS fills RH -> day LTS fills VPD.
    waterfall_rec = MagicMock()

    async def _waterfall(fn: object, *args: object) -> dict[str, object]:
        fn_name = getattr(fn, "__name__", "")
        if fn_name == "get_significant_states":
            return {
                temp_eid: [{"state": "24.334", "last_updated": target - timedelta(minutes=2)}],
                rh_eid: [{"state": "unavailable", "last_updated": target}],
            }
        period = args[4]
        if period == "hour":
            return {
                rh_eid: [{"start": target.timestamp(), "mean": 61.24}],
                vpd_eid: [],
            }
        return {
            vpd_eid: [{"start": target.timestamp(), "mean": 1.084}],
        }

    waterfall_rec.async_add_executor_job = AsyncMock(side_effect=_waterfall)
    with patch("homeassistant.components.recorder.get_instance", return_value=waterfall_rec):
        res = await async_backfill_climate_context(hass, "entry-2", target)
    assert res == (24.33, 61.2, 1.08)
    assert waterfall_rec.async_add_executor_job.await_count == 3

    # 3) Non-mapping raw_hist falls back cleanly to hour LTS which resolves all 3 and breaks.
    non_map_rec = MagicMock()

    async def _non_map_then_hour(fn: object, *args: object) -> object:
        if getattr(fn, "__name__", "") == "get_significant_states":
            return None
        return {
            temp_eid: [{"start": target, "mean": 22.0}],
            rh_eid: [{"start": target, "mean": 55.0}],
            vpd_eid: [{"start": target, "mean": 1.1}],
        }

    non_map_rec.async_add_executor_job = AsyncMock(side_effect=_non_map_then_hour)
    with patch("homeassistant.components.recorder.get_instance", return_value=non_map_rec):
        assert await async_backfill_climate_context(hass, "entry-2", target) == (22.0, 55.0, 1.1)
    assert non_map_rec.async_add_executor_job.await_count == 2

    # 4) Raw history exception preserves fallback; non-mapping LTS returns None gracefully;
    #    extreme datetime.min target clamps windows without OverflowError.
    edge_rec = MagicMock()
    captured_windows: list[tuple[object, object]] = []

    async def _fail_raw_none_lts(fn: object, *args: object) -> object:
        captured_windows.append((args[1], args[2]))
        if getattr(fn, "__name__", "") == "get_significant_states":
            raise RuntimeError("history query failed")
        return None

    edge_rec.async_add_executor_job = AsyncMock(side_effect=_fail_raw_none_lts)
    near_min = datetime.min.replace(tzinfo=UTC) + timedelta(minutes=5)
    with patch("homeassistant.components.recorder.get_instance", return_value=edge_rec):
        assert await async_backfill_climate_context(hass, "entry-2", near_min) == (
            None,
            None,
            None,
        )
    assert captured_windows[0][0] == datetime.min.replace(tzinfo=UTC)

    # 5) LTS exception preserves values already fetched from raw history.
    partial_rec = MagicMock()

    async def _raw_ok_lts_err(fn: object, *args: object) -> object:
        if getattr(fn, "__name__", "") == "get_significant_states":
            return {
                temp_eid: [{"state": "23.5", "last_updated": target}],
            }
        raise RuntimeError("lts query failed")

    partial_rec.async_add_executor_job = AsyncMock(side_effect=_raw_ok_lts_err)
    with patch("homeassistant.components.recorder.get_instance", return_value=partial_rec):
        assert await async_backfill_climate_context(hass, "entry-2", target) == (23.5, None, None)

    # 6) Partial subset of climate sensors registered (only temperature, no RH/VPD sensors).
    partial_eids = _register_entry_sensors(hass, "entry-partial", ("canopy_temperature",))
    only_temp_eid = partial_eids["canopy_temperature"]
    subset_rec = MagicMock()
    subset_rec.async_add_executor_job = AsyncMock(
        return_value={only_temp_eid: [{"state": "21.25", "last_updated": target}]}
    )
    with patch("homeassistant.components.recorder.get_instance", return_value=subset_rec):
        assert await async_backfill_climate_context(hass, "entry-partial", target) == (
            21.25,
            None,
            None,
        )
    assert subset_rec.async_add_executor_job.await_count == 1


def test_journal_entry_to_dict_serialization_sanitization_and_optional_fields() -> None:
    """Verify export dict omits empty optionals, clamps days, and sanitizes non-finite/-0.0 metrics."""
    ts = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)

    # Minimal entry with whitespace title, non-finite metrics, and zero/negative days.
    minimal = RunJournalEntry(
        entry_id="j-min",
        timestamp_utc=ts,
        run_day=0,
        phase="early_veg",
        phase_day=-2,
        tags=("note",),
        title="   \n\t  ",
        content="Quick check",
        canopy_temp_c=float("nan"),
        canopy_rh_pct=float("inf"),
        leaf_vpd_kpa=float("-inf"),
    )
    min_dict = journal_entry_to_dict(minimal)
    assert min_dict == {
        "entry_id": "j-min",
        "timestamp_utc": "2026-06-10T12:00:00+00:00",
        "run_day": 1,
        "phase": "early_veg",
        "phase_day": 1,
        "category": "note",
        "tags": ["note"],
        "content": "Quick check",
        "canopy_temp_c": None,
        "canopy_rh_pct": None,
        "leaf_vpd_kpa": None,
        "snapshot_paths": [],
    }
    assert "starred" not in min_dict
    assert "media" not in min_dict
    assert "title" not in min_dict
    assert "ai_metadata" not in min_dict
    assert "trichome_reading" not in min_dict
    # Valid strict JSON without NaN/Infinity.
    assert json.dumps(min_dict, allow_nan=False)

    # Full entry with -0.0/rounding metrics, starred, camera+upload media, title/content, AI metadata, trichomes.
    full = RunJournalEntry(
        entry_id="j-full",
        timestamp_utc=ts,
        run_day=42,
        phase="late_flower",
        phase_day=21,
        tags=("trichome_check", "ai_check"),
        title="Harvest window check",
        content="Mostly cloudy trichomes on top colas.",
        starred=True,
        media=(
            JournalMedia(
                file_path="snapshots/tent/run_001/cam1.jpg",
                captured_at=ts,
                source="camera",
                camera_id="camera.tent_1",
                camera_label="Top Cam",
                slot_key="manual",
            ),
            JournalMedia(
                file_path="snapshots/tent/run_001/upload1.jpg",
                captured_at=ts,
                source="upload",
                exclude_from_timelapse=True,
            ),
        ),
        ai_metadata=AiJournalMetadata(
            ai_task_entity="ai_task.grow_advisor",
            language="en",
            focus="harvest",
            included_sections=("climate", "journal"),
            camera_attached=True,
            user_photos_attached=1,
            turn_count=2,
        ),
        trichome_reading=TrichomeReading(clear_pct=15, cloudy_pct=75, amber_pct=10),
        canopy_temp_c=-0.001,
        canopy_rh_pct=52.36,
        leaf_vpd_kpa=1.246,
    )
    full_dict = journal_entry_to_dict(full)
    assert full_dict["canopy_temp_c"] == 0.0
    assert full_dict["canopy_temp_c"] is not None
    assert math.copysign(1.0, full_dict["canopy_temp_c"]) == 1.0
    assert full_dict["canopy_rh_pct"] == 52.4
    assert full_dict["leaf_vpd_kpa"] == 1.25
    assert full_dict["category"] == "trichome_check"
    assert full_dict["starred"] is True
    assert full_dict["title"] == "Harvest window check"
    assert full_dict["content"] == "Mostly cloudy trichomes on top colas."
    assert full_dict["snapshot_paths"] == [
        "snapshots/tent/run_001/cam1.jpg",
        "snapshots/tent/run_001/upload1.jpg",
    ]
    assert "media" in full_dict
    assert [m.get("source") for m in full_dict["media"]] == ["camera", "upload"]
    assert full_dict["ai_metadata"] == {
        "source": "ai",
        "ai_task_entity": "ai_task.grow_advisor",
        "language": "en",
        "focus": "harvest",
        "included_sections": ["climate", "journal"],
        "camera_attached": True,
        "user_photos_attached": 1,
        "turn_count": 2,
    }
    assert full_dict["trichome_reading"] == {
        "clear_pct": 15,
        "cloudy_pct": 75,
        "amber_pct": 10,
    }
    assert json.dumps(full_dict, allow_nan=False)
