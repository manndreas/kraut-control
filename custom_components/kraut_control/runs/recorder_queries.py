"""Shared Home Assistant Recorder Long-Term Statistics query helpers."""

from __future__ import annotations

import logging
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Final, Literal

from homeassistant.core import HomeAssistant

if TYPE_CHECKING:
    from homeassistant.components.recorder import Recorder

__all__ = [
    "RecorderStatPeriod",
    "RecorderStatType",
    "async_query_statistics_during_period",
    "extract_stat_rows",
    "get_recorder_instance",
]

type RecorderStatPeriod = Literal["5minute", "day", "hour", "week", "month", "year"]
type RecorderStatType = Literal["change", "last_reset", "max", "mean", "min", "state", "sum"]

_LOGGER: Final = logging.getLogger(__name__)


def get_recorder_instance(hass: HomeAssistant, *, context: str) -> Recorder | None:
    """Return the active HA Recorder instance, or ``None`` if disabled or unavailable."""
    try:
        from homeassistant.components.recorder import get_instance

        return get_instance(hass)
    except Exception as err:  # noqa: BLE001 - Recorder integration may be disabled or absent
        _LOGGER.debug("Recorder instance unavailable for %s: %s", context, err)
        return None


async def async_query_statistics_during_period(
    hass: HomeAssistant,
    *,
    start_utc: datetime,
    end_utc: datetime,
    statistic_ids: set[str],
    period: RecorderStatPeriod,
    types: set[RecorderStatType],
    context: str,
    recorder: Recorder | None = None,
) -> Mapping[str, object] | None:
    """Query HA Recorder Long-Term Statistics without blocking the event loop."""
    resolved = recorder if recorder is not None else get_recorder_instance(hass, context=context)
    if resolved is None:
        return None
    try:
        from homeassistant.components.recorder.statistics import statistics_during_period

        raw_stats = await resolved.async_add_executor_job(
            statistics_during_period,
            hass,
            start_utc,
            end_utc,
            statistic_ids,
            period,
            None,
            types,
        )
    except Exception as err:  # noqa: BLE001 - Recorder DB errors degrade cleanly
        _LOGGER.debug("Recorder statistics query unavailable for %s: %s", context, err)
        return None
    return raw_stats if isinstance(raw_stats, Mapping) else None


def extract_stat_rows(
    raw_stats: Mapping[str, object],
    entity_id: str,
) -> list[Mapping[str, object]]:
    """Return mapping rows for ``entity_id`` from a Recorder LTS response."""
    rows = raw_stats.get(entity_id)
    if not isinstance(rows, Sequence) or isinstance(rows, (str, bytes)):
        return []
    return [row for row in rows if isinstance(row, Mapping)]
