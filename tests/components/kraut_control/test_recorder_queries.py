"""Unit tests for ``custom_components.kraut_control.runs.recorder_queries``."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.runs.recorder_queries import (
    async_query_statistics_during_period,
    extract_stat_rows,
    get_recorder_instance,
)


def test_get_recorder_instance_returns_instance_or_none(hass: HomeAssistant) -> None:
    """Verify Recorder instance lookup returns the object, None, or catches lookup errors."""
    fake_rec = MagicMock()
    with patch("homeassistant.components.recorder.get_instance", return_value=fake_rec):
        assert get_recorder_instance(hass, context="unit test") is fake_rec

    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        assert get_recorder_instance(hass, context="unit test") is None

    with patch(
        "homeassistant.components.recorder.get_instance",
        side_effect=KeyError("recorder"),
    ):
        assert get_recorder_instance(hass, context="unit test") is None


async def test_async_query_statistics_during_period_paths(hass: HomeAssistant) -> None:
    """Verify LTS query success, pre-resolved recorder, non-mapping guard, errors, and cancel."""
    start = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
    end = datetime(2026, 6, 2, 0, 0, tzinfo=UTC)
    stat_ids = {"sensor.tent_temp"}

    # Missing recorder returns None.
    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        assert (
            await async_query_statistics_during_period(
                hass,
                start_utc=start,
                end_utc=end,
                statistic_ids=stat_ids,
                period="hour",
                types={"mean"},
                context="unit test",
            )
            is None
        )

    # Pre-resolved recorder skips get_instance and returns mapping payload.
    ok_rec = MagicMock()
    payload = {"sensor.tent_temp": [{"start": start, "mean": 24.5}]}
    ok_rec.async_add_executor_job = AsyncMock(return_value=payload)
    with patch("homeassistant.components.recorder.get_instance") as mock_get:
        result = await async_query_statistics_during_period(
            hass,
            start_utc=start,
            end_utc=end,
            statistic_ids=stat_ids,
            period="hour",
            types={"mean"},
            context="unit test",
            recorder=ok_rec,
        )
        mock_get.assert_not_called()
    assert result == payload

    # Non-mapping payload degrades cleanly to None.
    non_map_rec = MagicMock()
    non_map_rec.async_add_executor_job = AsyncMock(return_value=["not-a-mapping"])
    assert (
        await async_query_statistics_during_period(
            hass,
            start_utc=start,
            end_utc=end,
            statistic_ids=stat_ids,
            period="day",
            types={"mean"},
            context="unit test",
            recorder=non_map_rec,
        )
        is None
    )

    # RuntimeError degrades to None; CancelledError propagates.
    err_rec = MagicMock()
    err_rec.async_add_executor_job = AsyncMock(side_effect=RuntimeError("db locked"))
    assert (
        await async_query_statistics_during_period(
            hass,
            start_utc=start,
            end_utc=end,
            statistic_ids=stat_ids,
            period="hour",
            types={"mean"},
            context="unit test",
            recorder=err_rec,
        )
        is None
    )

    cancel_rec = MagicMock()
    cancel_rec.async_add_executor_job = AsyncMock(side_effect=asyncio.CancelledError)
    with pytest.raises(asyncio.CancelledError):
        await async_query_statistics_during_period(
            hass,
            start_utc=start,
            end_utc=end,
            statistic_ids=stat_ids,
            period="hour",
            types={"mean"},
            context="unit test",
            recorder=cancel_rec,
        )


def test_extract_stat_rows_filters_non_sequences_and_non_mappings() -> None:
    """Verify row extraction rejects missing keys, str/bytes, and non-mapping elements."""
    raw: dict[str, object] = {
        "sensor.ok": [{"mean": 1.0}, "bad-row", 42, {"mean": 2.0}],
        "sensor.str": "not-a-row-list",
        "sensor.bytes": b"raw",
        "sensor.none": None,
    }
    assert extract_stat_rows(raw, "sensor.ok") == [{"mean": 1.0}, {"mean": 2.0}]
    assert extract_stat_rows(raw, "sensor.str") == []
    assert extract_stat_rows(raw, "sensor.bytes") == []
    assert extract_stat_rows(raw, "sensor.none") == []
    assert extract_stat_rows(raw, "sensor.missing") == []
