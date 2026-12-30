"""Grow journal timestamp validation, HA Recorder climate backfill, and export serialization."""

from __future__ import annotations

import logging
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Final, Literal, cast

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ..coercion import ensure_utc, opt_float, strict_finite_float
from ..const import DOMAIN
from ..identifiers import entity_unique_id
from ..persistence import RunJournalEntry
from ..persistence.codec.primitives import finite_optional_round
from ..persistence.codec.runs import (
    ai_metadata_to_dict,
    journal_media_to_dict,
    trichome_reading_to_dict,
)
from .export_schema import (
    ExportAiJournalMetadata,
    ExportGrowthPhase,
    ExportJournalCategory,
    ExportJournalEntry,
    ExportJournalMedia,
    ExportTrichomeReading,
)

if TYPE_CHECKING:
    from homeassistant.components.recorder import Recorder

__all__ = [
    "async_backfill_climate_context",
    "journal_entry_to_dict",
    "parse_journal_timestamp",
    "parse_stat_start_utc",
    "validate_timestamp_in_run_bounds",
]

_LOGGER: Final = logging.getLogger(__name__)

_CLIMATE_ENTITY_KEYS: Final[tuple[str, str, str]] = (
    "canopy_temperature",
    "canopy_humidity",
    "leaf_vpd",
)
# Allows clock skew and minute-precision UI pickers near run start/end boundaries.
_BOUND_GRACE: Final[timedelta] = timedelta(seconds=60)
_RAW_HISTORY_HALF_WINDOW: Final[timedelta] = timedelta(hours=1)
_LTS_FALLBACK_WINDOWS: Final[tuple[tuple[Literal["hour", "day"], timedelta], ...]] = (
    ("hour", timedelta(hours=2)),
    ("day", timedelta(days=1)),
)
_UTC_MIN: Final[datetime] = datetime.min.replace(tzinfo=UTC)
_UTC_MAX: Final[datetime] = datetime.max.replace(tzinfo=UTC)


def _local_datetime_to_utc(value: datetime) -> datetime:
    """Normalize a user-supplied ``datetime`` (naive interpreted as HA local time) to UTC."""
    try:
        # Treat naive timestamps (including tzinfo with utcoffset() is None) as HA local time
        # while preserving PEP 495 DST fold on naive datetimes.
        if value.tzinfo is None or value.utcoffset() is None:
            value = value.replace(tzinfo=dt_util.get_default_time_zone())
        return dt_util.as_utc(value)
    except (ValueError, OverflowError) as err:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_journal_timestamp",
        ) from err


def parse_journal_timestamp(raw: object) -> datetime | None:
    """Parse an optional ISO timestamp or ``datetime`` into an aware UTC ``datetime``."""
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return _local_datetime_to_utc(raw)
    if not isinstance(raw, str):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_journal_timestamp",
        )
    text = raw.strip()
    if not text:
        return None
    try:
        parsed = dt_util.parse_datetime(text)
    except (ValueError, OverflowError) as err:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_journal_timestamp",
        ) from err
    if parsed is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_journal_timestamp",
        )
    return _local_datetime_to_utc(parsed)


def validate_timestamp_in_run_bounds(
    *,
    target_utc: datetime,
    lower_utc: datetime | None,
    upper_utc: datetime,
) -> None:
    """Ensure ``target_utc`` lies within the targeted run's valid start/end window."""
    try:
        target = ensure_utc(target_utc)
        upper = ensure_utc(upper_utc)
        lower = ensure_utc(lower_utc) if lower_utc is not None else None
    except (ValueError, OverflowError) as err:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="journal_timestamp_out_of_range",
        ) from err
    # Compare differences rather than shifting bounds to avoid datetime.min/max overflow.
    if (
        (lower is not None and lower > upper)
        or (target - upper) > _BOUND_GRACE
        or (lower is not None and (lower - target) > _BOUND_GRACE)
    ):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="journal_timestamp_out_of_range",
        )


def _epoch_to_utc(epoch: float) -> datetime | None:
    """Convert a finite POSIX epoch timestamp to UTC, or ``None`` if out of range."""
    try:
        return datetime.fromtimestamp(epoch, tz=UTC)
    except OverflowError, OSError, ValueError:
        return None


def _safe_ensure_utc(value: datetime) -> datetime | None:
    """Normalize ``value`` to UTC, returning ``None`` when conversion overflows bounds."""
    try:
        return ensure_utc(value)
    except OverflowError, ValueError:
        return None


def _clamped_window(target_utc: datetime, half_window: timedelta) -> tuple[datetime, datetime]:
    """Return ``(start, end)`` around ``target_utc`` clamped to Python's UTC datetime bounds."""
    start = _UTC_MIN if (target_utc - _UTC_MIN) <= half_window else target_utc - half_window
    end = _UTC_MAX if (_UTC_MAX - target_utc) <= half_window else target_utc + half_window
    return start, end


def parse_stat_start_utc(raw_start: object) -> datetime | None:
    """Parse a Recorder Long-Term Statistics ``start`` timestamp (epoch or datetime) to UTC."""
    if (epoch := strict_finite_float(raw_start)) is not None:
        return _epoch_to_utc(epoch)
    if isinstance(raw_start, datetime):
        return _safe_ensure_utc(raw_start)
    return None


def _parse_history_timestamp(raw_ts: object) -> datetime | None:
    """Parse a Recorder state ``last_updated`` value (datetime, epoch, or ISO string) to UTC."""
    if (parsed := parse_stat_start_utc(raw_ts)) is not None:
        return parsed
    if isinstance(raw_ts, str):
        text = raw_ts.strip()
        if not text:
            return None
        try:
            parsed_str = dt_util.parse_datetime(text)
        except ValueError, OverflowError:
            return None
        return _safe_ensure_utc(parsed_str) if parsed_str is not None else None
    return None


def _pick_closest_history_value(
    states: Sequence[object],
    target_utc: datetime,
) -> float | None:
    """Select the numeric state closest to ``target_utc`` (preferring samples at or before target)."""
    target = ensure_utc(target_utc)
    best_before: tuple[float, float] | None = None
    best_after: tuple[float, float] | None = None
    # Recorder returns State objects or mappings; state history is sample-and-hold, so the latest
    # sample at or before target_utc was active at target_utc (future samples are fallback only).
    for st in states:
        if isinstance(st, Mapping):
            raw_val = st.get("state")
            raw_ts = st.get("last_updated")
        else:
            raw_val = getattr(st, "state", None)
            raw_ts = getattr(st, "last_updated", None)
        num = opt_float(raw_val)
        if num is None:
            continue
        st_ts = _parse_history_timestamp(raw_ts)
        if st_ts is None:
            continue
        val = num + 0.0
        delta = (st_ts - target).total_seconds()
        if delta <= 0.0:
            dist = abs(delta)
            if best_before is None or dist < best_before[0]:
                best_before = (dist, val)
        elif best_after is None or delta < best_after[0]:
            best_after = (delta, val)
    if best_before is not None:
        return best_before[1]
    return best_after[1] if best_after is not None else None


def _pick_closest_stat_mean(
    rows: Sequence[Mapping[str, object]],
    target_utc: datetime,
) -> float | None:
    """Select the Long-Term Statistics ``mean`` value whose bucket is closest to ``target_utc``."""
    target = ensure_utc(target_utc)
    best: tuple[tuple[float, int], float] | None = None
    for row in rows:
        num = opt_float(row.get("mean"))
        if num is None:
            continue
        start_utc = parse_stat_start_utc(row.get("start"))
        if start_utc is None:
            continue
        delta = (start_utc - target).total_seconds()
        # Break equal-distance ties toward the bucket at or before target_utc (contains target).
        rank = (abs(delta), 0 if delta <= 0.0 else 1)
        if best is None or rank < best[0]:
            best = (rank, num + 0.0)
    return best[1] if best is not None else None


async def _async_backfill_from_statistics(
    hass: HomeAssistant,
    recorder: Recorder,
    missing: dict[str, str],
    target_utc: datetime,
    found: dict[str, float],
) -> None:
    try:
        from homeassistant.components.recorder.statistics import statistics_during_period

        for period, half_window in _LTS_FALLBACK_WINDOWS:
            if not missing:
                break
            start_utc, end_utc = _clamped_window(target_utc, half_window)
            raw_stats = await recorder.async_add_executor_job(
                statistics_during_period,
                hass,
                start_utc,
                end_utc,
                set(missing.values()),
                period,
                None,
                {"mean"},
            )
            if isinstance(raw_stats, Mapping):
                for key, eid in list(missing.items()):
                    val = _pick_closest_stat_mean(raw_stats.get(eid) or (), target_utc)
                    if val is not None:
                        found[key] = val
                        missing.pop(key, None)
    except Exception as err:  # noqa: BLE001 - optional Recorder LTS backfill may fail
        _LOGGER.debug("Recorder statistics backfill unavailable: %s", err)


async def async_backfill_climate_context(
    hass: HomeAssistant,
    entry_id: str,
    target_utc: datetime,
) -> tuple[float | None, float | None, float | None]:
    """Look up historical canopy Temp, RH, and Leaf VPD near ``target_utc`` via HA Recorder.

    Tries raw state history first (accurate for recent days), then falls back to
    Long-Term Statistics (``hour``, then ``day``) for timestamps older than
    Recorder's raw purge window (default 10 days). Gracefully returns ``(None, None, None)``
    when the Recorder integration is disabled or has no data.
    """
    entity_reg = er.async_get(hass)
    entries = er.async_entries_for_config_entry(entity_reg, entry_id)
    if not entries:
        return None, None, None
    by_uid = {item.unique_id: item.entity_id for item in entries}
    metric_eids: dict[str, str] = {}
    for key in _CLIMATE_ENTITY_KEYS:
        uid = entity_unique_id(entry_id, key)
        if uid in by_uid:
            metric_eids[key] = by_uid[uid]
    if not metric_eids:
        return None, None, None

    target = _safe_ensure_utc(target_utc)
    if target is None:
        return None, None, None

    try:
        from homeassistant.components.recorder import get_instance

        recorder = get_instance(hass)
    except Exception as err:  # noqa: BLE001 - Recorder integration may be disabled or absent
        _LOGGER.debug("Recorder instance unavailable for climate backfill: %s", err)
        return None, None, None
    if recorder is None:
        return None, None, None

    found: dict[str, float] = {}

    # 1) Raw Recorder state history (best accuracy within purge_keep_days)
    try:
        from homeassistant.components.recorder.history import get_significant_states

        hist_start, hist_end = _clamped_window(target, _RAW_HISTORY_HALF_WINDOW)
        # include_start_time_state=True catches sensors unchanged inside the +-1h window.
        raw_hist = await recorder.async_add_executor_job(
            get_significant_states,
            hass,
            hist_start,
            hist_end,
            list(metric_eids.values()),
            None,
            True,
            False,
            False,
        )
        if isinstance(raw_hist, Mapping):
            for key, eid in metric_eids.items():
                val = _pick_closest_history_value(raw_hist.get(eid) or (), target)
                if val is not None:
                    found[key] = val
    except Exception as err:  # noqa: BLE001 - Recorder history failure falls back to LTS
        _LOGGER.debug("Recorder history backfill unavailable: %s", err)

    # 2) Long-Term Statistics fallback for metrics outside raw history retention
    missing = {k: eid for k, eid in metric_eids.items() if k not in found}
    if missing:
        await _async_backfill_from_statistics(hass, recorder, missing, target, found)

    temp_c = finite_optional_round(found.get("canopy_temperature"), 2)
    rh_pct = finite_optional_round(found.get("canopy_humidity"), 1)
    vpd_kpa = finite_optional_round(found.get("leaf_vpd"), 2)
    return temp_c, rh_pct, vpd_kpa


def journal_entry_to_dict(entry: RunJournalEntry) -> ExportJournalEntry:
    """Return the canonical public dict of one unified journal entry (export, services, widgets)."""
    result: ExportJournalEntry = {
        "entry_id": entry.entry_id,
        "timestamp_utc": ensure_utc(entry.timestamp_utc).isoformat(),
        "run_day": max(1, int(entry.run_day)),
        "phase": cast(ExportGrowthPhase, entry.phase),
        "phase_day": max(1, int(entry.phase_day)),
        "category": cast(ExportJournalCategory, entry.category),
        "tags": list(entry.tags),
        "content": entry.content,
        "canopy_temp_c": finite_optional_round(entry.canopy_temp_c, 2),
        "canopy_rh_pct": finite_optional_round(entry.canopy_rh_pct, 1),
        "leaf_vpd_kpa": finite_optional_round(entry.leaf_vpd_kpa, 2),
        "snapshot_paths": list(entry.snapshot_paths),
    }
    if entry.title is not None:
        result["title"] = entry.title
    if entry.starred:
        result["starred"] = True
    if entry.media:
        result["media"] = [
            cast(ExportJournalMedia, journal_media_to_dict(m, always_include_source=True))
            for m in entry.media
        ]
    if entry.ai_metadata is not None:
        result["ai_metadata"] = cast(
            ExportAiJournalMetadata, ai_metadata_to_dict(entry.ai_metadata)
        )
    if entry.trichome_reading is not None:
        result["trichome_reading"] = cast(
            ExportTrichomeReading, trichome_reading_to_dict(entry.trichome_reading)
        )
    if entry.cuttings_count is not None:
        result["cuttings_count"] = entry.cuttings_count
    return result
