"""HA Recorder Long-Term Statistics queries and daily/hourly metric aggregation."""

from __future__ import annotations

import logging
from collections.abc import Iterator, Mapping, Sequence
from datetime import UTC, datetime, time, tzinfo
from typing import Any, Final, cast

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ...coercion import iso_to_dt, safe_float, strict_finite_float
from ...const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_GENETICS_TYPE,
    CONF_LIGHTS_ON_TIME,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_RECIPE_NAME,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_LIGHTS_ON_TIME,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from ...engine.climate_series import (
    HourlyMetricSample,
    PeriodAggregate,
    PhasePhotoperiodWindow,
    aggregate_day_night_series,
    classify_bucket_light_period,
    compute_series_coverage_pct,
    resolve_phase_photoperiod_hours,
)
from ...engine.models import GeneticsType, GrowthPhase
from ...identifiers import entity_unique_id
from ...models import KrautControlConfigEntry
from ..export_schema import (
    ExportDailyStatRow,
    ExportDayNightDailyRow,
    ExportDayNightSummary,
    ExportHourlyStatRow,
    ExportMetricStatistics,
    ExportPeriodAggregate,
    ExportStatistics,
    ExportStatisticsResolution,
)
from ..journal import parse_stat_start_utc

_LOGGER = logging.getLogger(__name__)

TENT_STAT_KEYS: Final[tuple[str, ...]] = (
    "canopy_temperature",
    "canopy_humidity",
    "leaf_vpd",
    "dew_point",
    "stability_score",
    "daily_light_integral",
    "run_energy",
)

LUNG_STAT_KEYS: Final[tuple[str, ...]] = (
    "lung_room_temperature",
    "lung_room_humidity",
)

_LOW_COVERAGE_WARNING_THRESHOLD_PCT: Final = 50.0


def _discover_metric_entities(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> dict[str, str]:
    entity_reg = er.async_get(hass)
    entries = er.async_entries_for_config_entry(entity_reg, entry.entry_id)
    by_uid = {item.unique_id: item.entity_id for item in entries}

    metrics: dict[str, str] = {}
    for key in TENT_STAT_KEYS:
        uid = entity_unique_id(entry.entry_id, key)
        if uid in by_uid:
            metrics[key] = by_uid[uid]

    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
            for key in LUNG_STAT_KEYS:
                uid = entity_unique_id(entry.entry_id, key, subentry_id=sub.subentry_id)
                if uid in by_uid:
                    metrics[key] = by_uid[uid]
        elif sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            uid = entity_unique_id(entry.entry_id, "soil_moisture", subentry_id=sub.subentry_id)
            if uid in by_uid:
                zone_slug = slugify(sub.title) or sub.subentry_id.lower()
                metric_key = f"soil_moisture_{zone_slug}"
                if metric_key in metrics:
                    metric_key = f"soil_moisture_{zone_slug}_{sub.subentry_id.lower()}"
                metrics[metric_key] = by_uid[uid]

    return metrics


def resolve_entry_lights_on_time(entry: KrautControlConfigEntry) -> time:
    """Resolve the configured lights-on wall-clock time for a growbox entry."""
    raw = entry.data.get(CONF_LIGHTS_ON_TIME)
    if isinstance(raw, str) and raw:
        parsed = dt_util.parse_time(raw)
        if parsed is not None:
            return parsed
    fallback = dt_util.parse_time(DEFAULT_LIGHTS_ON_TIME)
    return fallback if fallback is not None else time(6, 0)


def build_run_phase_windows(
    entry: KrautControlConfigEntry,
    run_dict: Mapping[str, Any],
) -> tuple[list[PhasePhotoperiodWindow], float, bool]:
    """Build per-phase photoperiod windows and fallback schedule for hourly day/night tagging."""
    raw_gen = str(
        run_dict.get("genetics_type") or entry.data.get(CONF_GENETICS_TYPE, "photoperiod")
    )
    genetics = (
        GeneticsType.AUTOFLOWER
        if raw_gen == GeneticsType.AUTOFLOWER.value
        else GeneticsType.PHOTOPERIOD
    )
    auto_hours = safe_float(
        entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON),
        DEFAULT_AUTOFLOWER_HOURS_ON,
    )
    recipe_hours: dict[str, float] = {}
    for sub in entry.subentries.values():
        if sub.subentry_type != SUBENTRY_TYPE_PHASE_RECIPE:
            continue
        if (hours_val := strict_finite_float(sub.data.get(CONF_PHOTOPERIOD_HOURS_ON))) is not None:
            name = str(sub.data.get(CONF_RECIPE_NAME) or sub.title or "").strip()
            if name:
                recipe_hours[name] = hours_val

    windows: list[PhasePhotoperiodWindow] = []
    for ph in run_dict.get("phase_history") or ():
        if not isinstance(ph, Mapping):
            continue
        started = iso_to_dt(ph.get("started_at"))
        if started is None:
            continue
        try:
            phase_enum = GrowthPhase(str(ph.get("phase") or ""))
        except ValueError:
            continue
        rec_name = str(ph.get("custom_recipe_name") or "").strip()
        hours_override = recipe_hours.get(rec_name) if rec_name else None
        hours_on, lock_off = resolve_phase_photoperiod_hours(
            phase_enum,
            genetics=genetics,
            autoflower_hours_on=auto_hours,
            hours_on_override=hours_override,
        )
        windows.append(
            PhasePhotoperiodWindow(
                phase=phase_enum,
                started_at_utc=started,
                ended_at_utc=iso_to_dt(ph.get("ended_at")),
                hours_on=hours_on,
                lock_light_off=lock_off,
            )
        )

    fallback_phase_str = str(run_dict.get("active_phase") or GrowthPhase.EARLY_VEG.value)
    try:
        fallback_phase = GrowthPhase(fallback_phase_str)
    except ValueError:
        fallback_phase = GrowthPhase.EARLY_VEG
    fb_hours, fb_lock = resolve_phase_photoperiod_hours(
        fallback_phase,
        genetics=genetics,
        autoflower_hours_on=auto_hours,
    )
    return windows, fb_hours, fb_lock


def build_statistics_warning(
    *,
    include_statistics: bool,
    metric_entities: Mapping[str, str],
    recorder_queried: bool,
    recorder_ok: bool,
    statistics_available: bool,
    observed_keys: set[str],
    coverage_samples: Sequence[float],
    resolution: ExportStatisticsResolution,
) -> str | None:
    """Return a concise diagnostic warning when Recorder statistics are missing or sparse."""
    if not include_statistics:
        return None
    if not metric_entities:
        return "No KrautControl telemetry sensors were found in the entity registry."
    if not recorder_queried:
        return None
    if not recorder_ok:
        return "Home Assistant Recorder is unavailable; Long-Term Statistics could not be queried."
    if not statistics_available:
        return (
            "No Long-Term Statistics were returned by Home Assistant Recorder for the selected "
            "run window (sensors may be excluded from Recorder or the run just started)."
        )
    missing = [key for key in metric_entities if key not in observed_keys]
    avg_cov = sum(coverage_samples) / len(coverage_samples) if coverage_samples else 100.0
    low_cov = avg_cov < _LOW_COVERAGE_WARNING_THRESHOLD_PCT
    bucket_label = "hourly" if resolution == STATISTICS_RESOLUTION_HOUR else "daily"
    if missing and low_cov:
        return (
            f"Partial Recorder coverage (average {avg_cov:.1f}% of expected {bucket_label} "
            f"buckets); no Long-Term Statistics found for: {', '.join(missing)}."
        )
    if missing:
        return (
            f"No Long-Term Statistics found for: {', '.join(missing)} "
            "(check Recorder include/exclude filters)."
        )
    if low_cov:
        return (
            f"Partial Recorder coverage (average {avg_cov:.1f}% of expected {bucket_label} "
            "buckets)."
        )
    return None


def _iter_lts_rows(
    rows: Sequence[Mapping[str, Any]],
) -> Iterator[tuple[datetime, float | None, float | None, float | None, float | None]]:
    """Yield non-empty Recorder LTS buckets as ``(start_utc, min, mean, max, change)``."""
    for row in rows:
        start_utc = parse_stat_start_utc(row.get("start"))
        if start_utc is None:
            continue
        min_v = strict_finite_float(row.get("min"))
        mean_v = strict_finite_float(row.get("mean"))
        max_v = strict_finite_float(row.get("max"))
        chg_v = strict_finite_float(row.get("change"))
        # Skip empty LTS buckets so gaps without observations never inflate samples or coverage.
        if min_v is None and mean_v is None and max_v is None and chg_v is None:
            continue
        yield start_utc, min_v, mean_v, max_v, chg_v


class _StatAccumulator:
    """Shared bucket accumulator and summary builder for daily and hourly LTS series."""

    __slots__ = ("changes", "maxs", "means", "mins")

    def __init__(self) -> None:
        self.mins: list[float] = []
        self.means: list[float] = []
        self.maxs: list[float] = []
        self.changes: list[float] = []

    def record(
        self,
        row: dict[str, Any],
        min_v: float | None,
        mean_v: float | None,
        max_v: float | None,
        chg_v: float | None,
    ) -> None:
        if min_v is not None:
            self.mins.append(min_v)
            row["min"] = round(min_v, 3)
        if mean_v is not None:
            self.means.append(mean_v)
            row["mean"] = round(mean_v, 3)
        if max_v is not None:
            self.maxs.append(max_v)
            row["max"] = round(max_v, 3)
        if chg_v is not None:
            self.changes.append(chg_v)
            row["change"] = round(chg_v, 3)

    def summarize(
        self,
        *,
        entity_id: str,
        unit: str | None,
        samples: int,
        start_time: datetime,
        end_time: datetime,
        resolution: ExportStatisticsResolution,
        daily_rows: list[ExportDailyStatRow],
    ) -> ExportMetricStatistics:
        return {
            "entity_id": entity_id,
            "unit": unit,
            "samples": samples,
            "min": round(min(self.mins), 2) if self.mins else None,
            "mean": round(sum(self.means) / len(self.means), 2) if self.means else None,
            "max": round(max(self.maxs), 2) if self.maxs else None,
            "total_change": round(sum(self.changes), 3) if self.changes else None,
            "coverage_pct": compute_series_coverage_pct(
                observed_samples=samples,
                start_utc=start_time,
                end_utc=end_time,
                resolution=resolution,
            ),
            "daily": daily_rows,
        }


def _period_agg_to_export_dict(agg: PeriodAggregate | None) -> ExportPeriodAggregate | None:
    if agg is None:
        return None
    return {
        "min": agg.min_val,
        "mean": agg.mean_val,
        "max": agg.max_val,
        "samples": agg.samples,
    }


def _build_daily_rows_from_hourly(
    samples: Sequence[HourlyMetricSample],
) -> list[ExportDailyStatRow]:
    by_date: dict[str, list[HourlyMetricSample]] = {}
    for sample in samples:
        by_date.setdefault(sample.local_date, []).append(sample)
    daily_rows: list[ExportDailyStatRow] = []
    for date_key in sorted(by_date):
        bucket = by_date[date_key]
        row: ExportDailyStatRow = {"date": date_key}
        mins = [s.min_val for s in bucket if s.min_val is not None]
        means = [s.mean_val for s in bucket if s.mean_val is not None]
        maxs = [s.max_val for s in bucket if s.max_val is not None]
        changes = [s.change_val for s in bucket if s.change_val is not None]
        if mins:
            row["min"] = round(min(mins), 3)
        if means:
            row["mean"] = round(sum(means) / len(means), 3)
        if maxs:
            row["max"] = round(max(maxs), 3)
        if changes:
            row["change"] = round(sum(changes), 3)
        daily_rows.append(row)
    return daily_rows


def _build_daily_metric_statistics(
    *,
    entity_id: str,
    unit: str | None,
    rows: Sequence[Mapping[str, Any]],
    start_time: datetime,
    end_time: datetime,
    local_tz: tzinfo = UTC,
) -> ExportMetricStatistics:
    acc = _StatAccumulator()
    daily_rows: list[ExportDailyStatRow] = []
    for start_utc, min_v, mean_v, max_v, chg_v in _iter_lts_rows(rows):
        entry_row: ExportDailyStatRow = {"date": start_utc.astimezone(local_tz).date().isoformat()}
        acc.record(cast(dict[str, Any], entry_row), min_v, mean_v, max_v, chg_v)
        daily_rows.append(entry_row)
    return acc.summarize(
        entity_id=entity_id,
        unit=unit,
        samples=len(daily_rows),
        start_time=start_time,
        end_time=end_time,
        resolution=STATISTICS_RESOLUTION_DAY,
        daily_rows=daily_rows,
    )


def _build_hourly_metric_statistics(
    *,
    entity_id: str,
    unit: str | None,
    rows: Sequence[Mapping[str, Any]],
    start_time: datetime,
    end_time: datetime,
    lights_on_time: time,
    local_tz: tzinfo,
    phase_windows: Sequence[PhasePhotoperiodWindow],
    fallback_hours_on: float,
    fallback_lock_light_off: bool,
) -> ExportMetricStatistics:
    acc = _StatAccumulator()
    hourly_rows: list[ExportHourlyStatRow] = []
    samples: list[HourlyMetricSample] = []

    for start_utc, min_v, mean_v, max_v, chg_v in _iter_lts_rows(rows):
        period = classify_bucket_light_period(
            start_utc,
            lights_on_time=lights_on_time,
            tz=local_tz,
            phase_windows=phase_windows,
            fallback_hours_on=fallback_hours_on,
            fallback_lock_light_off=fallback_lock_light_off,
        )
        local_date = start_utc.astimezone(local_tz).date().isoformat()
        h_row: ExportHourlyStatRow = {"t": start_utc.isoformat(), "period": period}
        acc.record(cast(dict[str, Any], h_row), min_v, mean_v, max_v, chg_v)
        hourly_rows.append(h_row)
        samples.append(
            HourlyMetricSample(
                start_utc=start_utc,
                local_date=local_date,
                period=period,
                min_val=min_v,
                mean_val=mean_v,
                max_val=max_v,
                change_val=chg_v,
            )
        )

    daily_rows = _build_daily_rows_from_hourly(samples)
    dn_splits, dn_summary = aggregate_day_night_series(samples)
    dn_daily_dicts: list[ExportDayNightDailyRow] = [
        {
            "date": split.date,
            "day": _period_agg_to_export_dict(split.day),
            "night": _period_agg_to_export_dict(split.night),
        }
        for split in dn_splits
    ]
    dn_summary_dict: ExportDayNightSummary = {
        "day_min": dn_summary.day_min,
        "day_mean": dn_summary.day_mean,
        "day_max": dn_summary.day_max,
        "day_samples": dn_summary.day_samples,
        "night_min": dn_summary.night_min,
        "night_mean": dn_summary.night_mean,
        "night_max": dn_summary.night_max,
        "night_samples": dn_summary.night_samples,
        "day_night_delta": dn_summary.day_night_delta,
    }

    metric = acc.summarize(
        entity_id=entity_id,
        unit=unit,
        samples=len(hourly_rows),
        start_time=start_time,
        end_time=end_time,
        resolution=STATISTICS_RESOLUTION_HOUR,
        daily_rows=daily_rows,
    )
    metric["hourly"] = hourly_rows
    if dn_daily_dicts:
        metric["day_night_daily"] = dn_daily_dicts
        metric["day_night_summary"] = dn_summary_dict
    return metric


async def _async_query_period_statistics(
    hass: HomeAssistant,
    *,
    start_time: datetime,
    end_time: datetime,
    metric_entities: dict[str, str],
    resolution: ExportStatisticsResolution = STATISTICS_RESOLUTION_DAY,
    lights_on_time: time = time(6, 0),
    local_tz: tzinfo = UTC,
    phase_windows: Sequence[PhasePhotoperiodWindow] = (),
    fallback_hours_on: float = 18.0,
    fallback_lock_light_off: bool = False,
) -> tuple[bool, ExportStatistics]:
    """Query Home Assistant Recorder Long-Term Statistics without blocking the event loop."""
    try:
        from homeassistant.components.recorder import get_instance
        from homeassistant.components.recorder.statistics import (
            statistics_during_period,
        )

        recorder = get_instance(hass)
    except Exception:  # noqa: BLE001
        return False, {}

    stat_ids = set(metric_entities.values())
    try:
        raw_stats = await recorder.async_add_executor_job(
            statistics_during_period,
            hass,
            start_time,
            end_time,
            stat_ids,
            resolution,
            None,
            {"mean", "min", "max", "change"},
        )
    except Exception as err:  # noqa: BLE001
        _LOGGER.debug("Recorder statistics query unavailable: %s", err)
        return False, {}

    result: ExportStatistics = {}
    for metric_key, entity_id in metric_entities.items():
        rows = raw_stats.get(entity_id)
        if not rows:
            continue
        state_obj = hass.states.get(entity_id)
        unit = (
            str(state_obj.attributes.get("unit_of_measurement"))
            if state_obj is not None and state_obj.attributes.get("unit_of_measurement") is not None
            else None
        )
        if resolution == STATISTICS_RESOLUTION_HOUR:
            result[metric_key] = _build_hourly_metric_statistics(
                entity_id=entity_id,
                unit=unit,
                rows=rows,
                start_time=start_time,
                end_time=end_time,
                lights_on_time=lights_on_time,
                local_tz=local_tz,
                phase_windows=phase_windows,
                fallback_hours_on=fallback_hours_on,
                fallback_lock_light_off=fallback_lock_light_off,
            )
        else:
            result[metric_key] = _build_daily_metric_statistics(
                entity_id=entity_id,
                unit=unit,
                rows=rows,
                start_time=start_time,
                end_time=end_time,
                local_tz=local_tz,
            )

    return True, result
