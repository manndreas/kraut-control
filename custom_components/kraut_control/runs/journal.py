"""Grow journal timestamp validation, sorting, and HA Recorder climate backfill."""

from __future__ import annotations

import logging
import math
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ..const import DOMAIN
from ..identifiers import entity_unique_id
from ..persistence import RunJournalEntry, bound_run_journal
from .export_schema import (
    ExportAiJournalMetadata,
    ExportGrowthPhase,
    ExportJournalCategory,
    ExportJournalEntry,
    ExportJournalMedia,
    ExportTrichomeReading,
)

_LOGGER = logging.getLogger(__name__)

_CLIMATE_ENTITY_KEYS = ("canopy_temperature", "canopy_humidity", "leaf_vpd")
# Allows clock skew and minute-precision UI pickers near run start/end boundaries.
_BOUND_GRACE_SECONDS = 60.0


def parse_journal_timestamp(raw: datetime | str | None) -> datetime | None:
    """Parse an optional ISO timestamp or ``datetime`` into an aware UTC ``datetime``."""
    if raw is None:
        return None
    if isinstance(raw, datetime):
        # Treat naive user-supplied timestamps as HA local time before normalizing to UTC.
        if raw.tzinfo is None:
            return dt_util.as_utc(raw.replace(tzinfo=dt_util.get_default_time_zone()))
        return dt_util.as_utc(raw)
    text = str(raw).strip()
    if not text:
        return None
    parsed = dt_util.parse_datetime(text)
    if parsed is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_journal_timestamp",
        )
    if parsed.tzinfo is None:
        return dt_util.as_utc(parsed.replace(tzinfo=dt_util.get_default_time_zone()))
    return dt_util.as_utc(parsed)


def validate_timestamp_in_run_bounds(
    *,
    target_utc: datetime,
    lower_utc: datetime | None,
    upper_utc: datetime,
) -> None:
    """Ensure ``target_utc`` lies within the targeted run's valid start/end window."""
    grace = timedelta(seconds=_BOUND_GRACE_SECONDS)
    if target_utc > upper_utc + grace or (lower_utc is not None and target_utc < lower_utc - grace):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="journal_timestamp_out_of_range",
        )


def sort_and_bound_journal(
    entries: list[RunJournalEntry],
    *,
    primary_camera_id: str | None = None,
) -> list[RunJournalEntry]:
    """Return journal entries sorted chronologically ascending with partitioned retention."""
    return bound_run_journal(entries, primary_camera_id=primary_camera_id)


def _parse_numeric_state(raw: Any) -> float | None:
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        fval = float(raw)
        return fval if math.isfinite(fval) else None
    if isinstance(raw, str):
        try:
            fval = float(raw)
        except ValueError:
            return None
        return fval if math.isfinite(fval) else None
    return None


def _pick_closest_history_value(states: list[Any], target_utc: datetime) -> float | None:
    """Select the numeric state closest to ``target_utc`` (preferring samples at or before target)."""
    best_before: tuple[float, float] | None = None
    best_after: tuple[float, float] | None = None
    # Recorder returns State objects or dicts with datetime/epoch/ISO timestamps by HA version.
    for st in states:
        raw_val = getattr(st, "state", None) if not isinstance(st, dict) else st.get("state")
        num = _parse_numeric_state(raw_val)
        if num is None:
            continue
        raw_ts = (
            getattr(st, "last_updated", None)
            if not isinstance(st, dict)
            else st.get("last_updated")
        )
        if isinstance(raw_ts, datetime):
            st_ts = (
                dt_util.as_utc(raw_ts) if raw_ts.tzinfo is not None else raw_ts.replace(tzinfo=UTC)
            )
        elif (
            isinstance(raw_ts, (int, float))
            and not isinstance(raw_ts, bool)
            and math.isfinite(raw_ts)
        ):
            st_ts = datetime.fromtimestamp(float(raw_ts), tz=UTC)
        elif isinstance(raw_ts, str):
            parsed = dt_util.parse_datetime(raw_ts)
            if parsed is None:
                continue
            st_ts = (
                dt_util.as_utc(parsed) if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
            )
        else:
            continue
        delta = (st_ts - target_utc).total_seconds()
        if delta <= 0.0:
            dist = abs(delta)
            if best_before is None or dist < best_before[0]:
                best_before = (dist, num)
        else:
            if best_after is None or delta < best_after[0]:
                best_after = (delta, num)
    if best_before is not None:
        return best_before[1]
    return best_after[1] if best_after is not None else None


def parse_stat_start_utc(raw_start: Any) -> datetime | None:
    """Parse a Recorder Long-Term Statistics ``start`` timestamp (epoch or datetime) to UTC."""
    if (
        isinstance(raw_start, (int, float))
        and not isinstance(raw_start, bool)
        and math.isfinite(raw_start)
    ):
        return datetime.fromtimestamp(float(raw_start), tz=UTC)
    if isinstance(raw_start, datetime):
        return (
            raw_start.replace(tzinfo=UTC) if raw_start.tzinfo is None else raw_start.astimezone(UTC)
        )
    return None


def _pick_closest_stat_mean(
    rows: Sequence[Mapping[str, Any]], target_utc: datetime
) -> float | None:
    """Select the Long-Term Statistics ``mean`` value whose bucket is closest to ``target_utc``."""
    best: tuple[float, float] | None = None
    target_epoch = target_utc.timestamp()
    for row in rows:
        num = _parse_numeric_state(row.get("mean"))
        if num is None:
            continue
        start_utc = parse_stat_start_utc(row.get("start"))
        if start_utc is None:
            continue
        dist = abs(start_utc.timestamp() - target_epoch)
        if best is None or dist < best[0]:
            best = (dist, num)
    return best[1] if best is not None else None


async def _async_backfill_from_statistics(
    hass: HomeAssistant,
    recorder: Any,
    missing: dict[str, str],
    target_utc: datetime,
    found: dict[str, float],
) -> None:
    try:
        from homeassistant.components.recorder.statistics import statistics_during_period

        for period, half_window in (
            ("hour", timedelta(hours=2)),
            ("day", timedelta(days=1)),
        ):
            if not missing:
                break
            raw_stats = await recorder.async_add_executor_job(
                statistics_during_period,
                hass,
                target_utc - half_window,
                target_utc + half_window,
                set(missing.values()),
                period,
                None,
                {"mean"},
            )
            if isinstance(raw_stats, dict):
                for key, eid in list(missing.items()):
                    val = _pick_closest_stat_mean(raw_stats.get(eid) or [], target_utc)
                    if val is not None:
                        found[key] = val
                        missing.pop(key, None)
    except Exception as err:  # noqa: BLE001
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
    by_uid = {item.unique_id: item.entity_id for item in entries}
    metric_eids: dict[str, str] = {}
    for key in _CLIMATE_ENTITY_KEYS:
        uid = entity_unique_id(entry_id, key)
        if uid in by_uid:
            metric_eids[key] = by_uid[uid]
    if not metric_eids:
        return None, None, None

    try:
        from homeassistant.components.recorder import get_instance

        recorder = get_instance(hass)
    except Exception:  # noqa: BLE001
        return None, None, None

    found: dict[str, float] = {}

    # 1) Raw Recorder state history (best accuracy within purge_keep_days)
    try:
        from homeassistant.components.recorder.history import get_significant_states

        # include_start_time_state=True catches sensors unchanged inside the +-1h window.
        raw_hist = await recorder.async_add_executor_job(
            get_significant_states,
            hass,
            target_utc - timedelta(hours=1),
            target_utc + timedelta(hours=1),
            list(metric_eids.values()),
            None,
            True,
            False,
            False,
        )
        if isinstance(raw_hist, dict):
            for key, eid in metric_eids.items():
                val = _pick_closest_history_value(raw_hist.get(eid) or [], target_utc)
                if val is not None:
                    found[key] = val
    except Exception as err:  # noqa: BLE001
        _LOGGER.debug("Recorder history backfill unavailable: %s", err)

    # 2) Long-Term Statistics fallback for metrics outside raw history retention
    missing = {k: eid for k, eid in metric_eids.items() if k not in found}
    if missing:
        await _async_backfill_from_statistics(hass, recorder, missing, target_utc, found)

    temp_c = round(found["canopy_temperature"], 2) if "canopy_temperature" in found else None
    rh_pct = round(found["canopy_humidity"], 1) if "canopy_humidity" in found else None
    vpd_kpa = round(found["leaf_vpd"], 2) if "leaf_vpd" in found else None
    return temp_c, rh_pct, vpd_kpa


type JournalEntryDict = ExportJournalEntry


def journal_entry_to_dict(entry: RunJournalEntry) -> ExportJournalEntry:
    """Return the canonical public dict of one unified journal entry (export, services, widgets)."""
    result: ExportJournalEntry = {
        "entry_id": entry.entry_id,
        "timestamp_utc": entry.timestamp_utc.isoformat(),
        "run_day": entry.run_day,
        "phase": cast(ExportGrowthPhase, entry.phase),
        "phase_day": entry.phase_day,
        "category": cast(ExportJournalCategory, entry.category),
        "tags": list(entry.tags),
        "text": entry.text,
        "canopy_temp_c": entry.canopy_temp_c,
        "canopy_rh_pct": entry.canopy_rh_pct,
        "leaf_vpd_kpa": entry.leaf_vpd_kpa,
        "snapshot_paths": list(entry.snapshot_paths),
    }
    if entry.starred:
        result["starred"] = True
    if entry.media:
        media_list: list[ExportJournalMedia] = []
        for m in entry.media:
            m_dict: ExportJournalMedia = {
                "file_path": m.file_path,
                "captured_at": m.captured_at.isoformat(),
                "source": m.source,
            }
            if m.camera_id is not None:
                m_dict["camera_id"] = m.camera_id
            if m.camera_label is not None:
                m_dict["camera_label"] = m.camera_label
            if m.slot_key is not None:
                m_dict["slot_key"] = m.slot_key
            if m.exclude_from_timelapse:
                m_dict["exclude_from_timelapse"] = True
            media_list.append(m_dict)
        result["media"] = media_list
    if entry.body is not None and entry.body.strip():
        result["body"] = entry.body
    if entry.ai_metadata is not None:
        meta = entry.ai_metadata
        ai_meta: ExportAiJournalMetadata = {
            "source": "ai",
            "camera_attached": meta.camera_attached,
            "user_photos_attached": meta.user_photos_attached,
            "turn_count": meta.turn_count,
        }
        if meta.ai_task_entity is not None:
            ai_meta["ai_task_entity"] = meta.ai_task_entity
        if meta.language is not None:
            ai_meta["language"] = meta.language
        if meta.focus is not None:
            ai_meta["focus"] = meta.focus
        if meta.included_sections:
            ai_meta["included_sections"] = list(meta.included_sections)
        result["ai_metadata"] = ai_meta
    if entry.trichome_reading is not None:
        tr = entry.trichome_reading
        trichome_dict: ExportTrichomeReading = {
            "clear_pct": tr.clear_pct,
            "cloudy_pct": tr.cloudy_pct,
            "amber_pct": tr.amber_pct,
        }
        result["trichome_reading"] = trichome_dict
    return result
