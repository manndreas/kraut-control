"""Shared Home Assistant Recorder Long-Term Statistics and event query helpers."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Literal

from homeassistant.core import HomeAssistant
from homeassistant.util.ulid import bytes_to_ulid_or_none

from ..activity_log import RecordedActivityEvent, canonicalize_context_id
from ..coercion import ensure_utc, is_finite_number, opt_str
from ..const import EVENT_KRAUT_CONTROL_ACTIVITY

if TYPE_CHECKING:
    from homeassistant.components.recorder import Recorder

__all__ = [
    "RecorderActivityQueryResult",
    "RecorderStatPeriod",
    "RecorderStatType",
    "async_query_activity_events",
    "async_query_statistics_during_period",
    "extract_stat_rows",
    "get_recorder_instance",
]

type RecorderStatPeriod = Literal["5minute", "day", "hour", "week", "month", "year"]
type RecorderStatType = Literal["change", "last_reset", "max", "mean", "min", "state", "sum"]

_LOGGER: Final = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class RecorderActivityQueryResult:
    """Result of a read-only Recorder query for ``kraut_control_activity`` events."""

    events: tuple[RecordedActivityEvent, ...]
    recorder_unavailable: bool
    truncated: bool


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


def _parse_event_data_json(raw_json: object) -> Mapping[str, object] | None:
    """Parse a Recorder event JSON string into an immutable mapping, or ``None`` on corruption."""
    if not isinstance(raw_json, str) or not raw_json:
        return None
    try:
        parsed: object = json.loads(raw_json)
    except ValueError:
        return None
    if not isinstance(parsed, Mapping):
        return None
    return MappingProxyType({str(k): v for k, v in parsed.items()})


def _parse_event_data_cached(
    data_id: object,
    shared_data: object,
    legacy_data: object,
    cache: dict[int, Mapping[str, object] | None],
) -> Mapping[str, object] | None:
    """Parse and memoize Recorder ``EventData.shared_data`` by ``data_id``."""
    if isinstance(data_id, int) and not isinstance(data_id, bool):
        if data_id in cache:
            return cache[data_id]
        parsed = _parse_event_data_json(shared_data if shared_data is not None else legacy_data)
        cache[data_id] = parsed
        return parsed
    return _parse_event_data_json(shared_data if shared_data is not None else legacy_data)


def _decode_recorder_context_id(ctx_bin: object, ctx_str: object) -> str | None:
    """Decode a canonical ULID context ID from Recorder binary or legacy text columns."""
    if isinstance(ctx_bin, (bytes, bytearray, memoryview)):
        decoded = bytes_to_ulid_or_none(bytes(ctx_bin))
        if decoded is not None:
            return decoded
    return canonicalize_context_id(opt_str(ctx_str))


def _query_activity_events_sync(
    hass: HomeAssistant,
    *,
    start_ts: float,
    end_ts: float,
    scan_limit: int,
    max_events: int,
    match_filter: Callable[[Mapping[str, object]], bool] | None,
) -> RecorderActivityQueryResult:
    """Execute the indexed read-only Recorder query inside the Recorder executor thread."""
    from homeassistant.components.recorder.db_schema import EventData, Events, EventTypes
    from homeassistant.helpers.recorder import session_scope
    from sqlalchemy import select

    with session_scope(hass=hass, read_only=True) as session:
        event_type_id = session.execute(
            select(EventTypes.event_type_id).where(
                EventTypes.event_type == EVENT_KRAUT_CONTROL_ACTIVITY
            )
        ).scalar_one_or_none()
        if event_type_id is None:
            return RecorderActivityQueryResult(
                events=(),
                recorder_unavailable=False,
                truncated=False,
            )

        # Query Events by resolved event_type_id + time_fired_ts so SQLite/MariaDB/PostgreSQL
        # all use the composite ix_events_event_type_id_time_fired_ts index.
        stmt = (
            select(
                Events.event_id,
                Events.time_fired_ts,
                Events.context_id_bin,
                Events.context_id,
                Events.data_id,
                EventData.shared_data,
                Events.event_data,
            )
            .outerjoin(EventData, Events.data_id == EventData.data_id)
            .where(
                Events.event_type_id == event_type_id,
                Events.time_fired_ts >= start_ts,
                Events.time_fired_ts <= end_ts,
            )
            .order_by(Events.time_fired_ts.desc(), Events.event_id.desc())
            .limit(scan_limit)
        )
        rows = session.execute(stmt).all()

    data_cache: dict[int, Mapping[str, object] | None] = {}
    matched: list[RecordedActivityEvent] = []
    truncated = False
    for row in rows:
        _event_id, time_fired_ts, ctx_bin, ctx_str, data_id, shared_data, legacy_data = row
        if not is_finite_number(time_fired_ts):
            continue
        parsed = _parse_event_data_cached(data_id, shared_data, legacy_data, data_cache)
        if parsed is None:
            continue
        if match_filter is not None and not match_filter(parsed):
            continue
        if len(matched) >= max_events:
            truncated = True
            break
        matched.append(
            RecordedActivityEvent(
                time_fired_ts=float(time_fired_ts),
                context_id=_decode_recorder_context_id(ctx_bin, ctx_str),
                data=parsed,
            )
        )
    if not truncated and len(rows) >= scan_limit:
        truncated = True
    return RecorderActivityQueryResult(
        events=tuple(matched),
        recorder_unavailable=False,
        truncated=truncated,
    )


async def async_query_activity_events(
    hass: HomeAssistant,
    *,
    start_utc: datetime,
    end_utc: datetime,
    scan_limit: int,
    max_events: int,
    match_filter: Callable[[Mapping[str, object]], bool] | None = None,
    context: str,
    recorder: Recorder | None = None,
) -> RecorderActivityQueryResult:
    """Query ``kraut_control_activity`` events from HA Recorder without blocking the event loop."""
    resolved = recorder if recorder is not None else get_recorder_instance(hass, context=context)
    if resolved is None:
        return RecorderActivityQueryResult(
            events=(),
            recorder_unavailable=True,
            truncated=False,
        )
    excluded: object = getattr(resolved, "exclude_event_types", ())
    if isinstance(excluded, Collection) and EVENT_KRAUT_CONTROL_ACTIVITY in excluded:
        return RecorderActivityQueryResult(
            events=(),
            recorder_unavailable=True,
            truncated=False,
        )

    start_ts = ensure_utc(start_utc).timestamp()
    end_ts = ensure_utc(end_utc).timestamp()
    if end_ts < start_ts:
        return RecorderActivityQueryResult(
            events=(),
            recorder_unavailable=False,
            truncated=False,
        )

    effective_scan_limit = max(1, int(scan_limit))
    effective_max_events = max(1, int(max_events))
    try:
        return await resolved.async_add_executor_job(
            lambda: _query_activity_events_sync(
                hass,
                start_ts=start_ts,
                end_ts=end_ts,
                scan_limit=effective_scan_limit,
                max_events=effective_max_events,
                match_filter=match_filter,
            )
        )
    except Exception as err:  # noqa: BLE001 - Recorder DB/startup errors degrade cleanly
        _LOGGER.debug("Recorder activity query unavailable for %s: %s", context, err)
        return RecorderActivityQueryResult(
            events=(),
            recorder_unavailable=True,
            truncated=False,
        )
