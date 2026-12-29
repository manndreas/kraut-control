"""HA Recorder Long-Term Statistics queries and daily/hourly metric aggregation."""

from __future__ import annotations

import logging
import math
from collections import Counter
from collections.abc import Iterator, Mapping, Sequence
from collections.abc import Set as AbstractSet
from datetime import UTC, datetime, time, tzinfo
from typing import Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ...coercion import (
    ensure_utc,
    iso_to_dt,
    opt_str,
    safe_enum,
    safe_float,
    strict_finite_float,
)
from ...const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_GENETICS_TYPE,
    CONF_LIGHTS_ON_TIME,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_ZONE_NAME,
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
from ...identifiers import custom_recipe_label, entity_unique_id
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

__all__ = [
    "LUNG_STAT_KEYS",
    "TENT_STAT_KEYS",
    "build_run_phase_windows",
    "build_statistics_warning",
    "resolve_entry_lights_on_time",
]

_LOGGER: Final = logging.getLogger(__name__)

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
_DEFAULT_LIGHTS_ON_TIME: Final[time] = dt_util.parse_time(DEFAULT_LIGHTS_ON_TIME) or time(6, 0)


def _safe_ensure_utc(value: datetime) -> datetime | None:
    """Normalize ``value`` to UTC, returning ``None`` when conversion overflows bounds."""
    try:
        return ensure_utc(value)
    except OverflowError, ValueError:
        return None


def _safe_iso_to_dt(value: object) -> datetime | None:
    """Parse an ISO-8601 string to UTC, returning ``None`` on invalid or overflowing values."""
    try:
        return iso_to_dt(value)
    except OverflowError, ValueError:
        return None


def _finite_mean(values: Sequence[float]) -> float:
    """Return an overflow-free arithmetic mean for a non-empty sequence of finite floats."""
    lo = min(values)
    hi = max(values)
    if lo == hi:
        return lo
    # Pre-scale each term by 2*n before fsum so partial sums never overflow IEEE-754 float.
    half_denom = 2.0 * len(values)
    est = 2.0 * math.fsum(val / half_denom for val in values)
    return min(hi, max(lo, est))


def _finite_sum(values: Sequence[float]) -> float | None:
    """Return an accurate finite sum of finite ``values``, or ``None`` when empty or overflowing."""
    if not values:
        return None
    try:
        return math.fsum(values)
    except OverflowError:
        return None


def _round_clean(value: float, decimals: int) -> float:
    """Round finite ``value`` to ``decimals`` places and normalize ``-0.0`` to ``0.0``."""
    return round(value, decimals) + 0.0


def _irrigation_zone_slug(subentry: ConfigSubentry) -> str:
    """Return a normalized slug for an irrigation zone, avoiding HA's ``"unknown"`` sentinel."""
    raw_name = opt_str(subentry.data.get(CONF_ZONE_NAME)) or opt_str(subentry.title)
    if raw_name is not None:
        normalized = slugify(raw_name)
        # HA slugify() returns "unknown" when no slug characters exist (e.g. emoji/punctuation);
        # probe with a suffix so a literal "Unknown" zone keeps its slug while emoji fall back.
        if normalized != "unknown" or slugify(f"{raw_name}_x") != "x":
            return normalized
    return subentry.subentry_id.lower()


def _assign_irrigation_metric_keys(
    metrics: dict[str, str],
    irrigation_zones: Sequence[tuple[ConfigSubentry, str, str]],
) -> None:
    """Assign deterministic, collision-free ``soil_moisture_*`` metric keys to ``metrics``."""
    slug_counts = Counter(zone_slug for _, _, zone_slug in irrigation_zones)
    for sub, entity_id, zone_slug in irrigation_zones:
        base_key = (
            f"soil_moisture_{zone_slug}_{sub.subentry_id.lower()}"
            if slug_counts[zone_slug] > 1
            else f"soil_moisture_{zone_slug}"
        )
        metric_key = base_key
        suffix = 2
        while metric_key in metrics:
            metric_key = f"{base_key}_{suffix}"
            suffix += 1
        metrics[metric_key] = entity_id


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

    irrigation_zones: list[tuple[ConfigSubentry, str, str]] = []
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
            for key in LUNG_STAT_KEYS:
                uid = entity_unique_id(entry.entry_id, key, subentry_id=sub.subentry_id)
                if uid in by_uid:
                    metrics[key] = by_uid[uid]
        elif sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            uid = entity_unique_id(entry.entry_id, "soil_moisture", subentry_id=sub.subentry_id)
            if uid in by_uid:
                irrigation_zones.append((sub, by_uid[uid], _irrigation_zone_slug(sub)))

    _assign_irrigation_metric_keys(metrics, irrigation_zones)
    return metrics


def resolve_entry_lights_on_time(entry: KrautControlConfigEntry) -> time:
    """Resolve the configured lights-on wall-clock time for a growbox entry."""
    raw = entry.data.get(CONF_LIGHTS_ON_TIME)
    if isinstance(raw, time):
        return raw.replace(tzinfo=None, fold=0)
    if (cleaned := opt_str(raw)) is not None and (
        parsed := dt_util.parse_time(cleaned)
    ) is not None:
        return parsed
    return _DEFAULT_LIGHTS_ON_TIME


def _recipe_photoperiod_hours(entry: KrautControlConfigEntry) -> dict[str, float]:
    """Map custom phase-recipe labels to finite photoperiod hour overrides."""
    recipe_hours: dict[str, float] = {}
    for sub in entry.subentries.values():
        if sub.subentry_type != SUBENTRY_TYPE_PHASE_RECIPE:
            continue
        if (hours_val := strict_finite_float(sub.data.get(CONF_PHOTOPERIOD_HOURS_ON))) is None:
            continue
        recipe_hours[custom_recipe_label(sub)] = hours_val
    return recipe_hours


def _parse_phase_window(
    raw_segment: object,
    *,
    genetics: GeneticsType,
    auto_hours: float,
    recipe_hours: Mapping[str, float],
) -> PhasePhotoperiodWindow | None:
    """Parse one serialized ``phase_history`` segment into a ``PhasePhotoperiodWindow``."""
    if not isinstance(raw_segment, Mapping):
        return None
    started = _safe_iso_to_dt(raw_segment.get("started_at"))
    if started is None:
        return None
    raw_phase = raw_segment.get("phase")
    if not isinstance(raw_phase, str):
        return None
    try:
        phase_enum = GrowthPhase(raw_phase)
    except ValueError:
        return None
    rec_name = opt_str(raw_segment.get("custom_recipe_name"))
    hours_override = recipe_hours.get(rec_name) if rec_name is not None else None
    hours_on, lock_off = resolve_phase_photoperiod_hours(
        phase_enum,
        genetics=genetics,
        autoflower_hours_on=auto_hours,
        hours_on_override=hours_override,
    )
    return PhasePhotoperiodWindow(
        phase=phase_enum,
        started_at_utc=started,
        ended_at_utc=_safe_iso_to_dt(raw_segment.get("ended_at")),
        hours_on=hours_on,
        lock_light_off=lock_off,
    )


def build_run_phase_windows(
    entry: KrautControlConfigEntry,
    run_dict: Mapping[str, object],
) -> tuple[list[PhasePhotoperiodWindow], float, bool]:
    """Build per-phase photoperiod windows and fallback schedule for hourly day/night tagging."""
    entry_genetics = safe_enum(
        GeneticsType,
        entry.data.get(CONF_GENETICS_TYPE),
        GeneticsType.PHOTOPERIOD,
    )
    genetics = safe_enum(GeneticsType, run_dict.get("genetics_type"), entry_genetics)
    auto_hours = safe_float(
        entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON),
        DEFAULT_AUTOFLOWER_HOURS_ON,
    )
    recipe_hours = _recipe_photoperiod_hours(entry)

    windows: list[PhasePhotoperiodWindow] = []
    raw_history = run_dict.get("phase_history")
    if isinstance(raw_history, Sequence) and not isinstance(raw_history, (str, bytes)):
        for segment in raw_history:
            if (
                window := _parse_phase_window(
                    segment,
                    genetics=genetics,
                    auto_hours=auto_hours,
                    recipe_hours=recipe_hours,
                )
            ) is not None:
                windows.append(window)

    fallback_phase = safe_enum(
        GrowthPhase,
        run_dict.get("active_phase"),
        GrowthPhase.EARLY_VEG,
    )
    fb_hours, fb_lock = resolve_phase_photoperiod_hours(
        fallback_phase,
        genetics=genetics,
        autoflower_hours_on=auto_hours,
    )
    return windows, fb_hours, fb_lock


def _average_coverage_pct(coverage_samples: Sequence[float]) -> float:
    """Return clamped average finite coverage percentage, defaulting to 100.0 when empty."""
    finite_samples = [
        val for sample in coverage_samples if (val := strict_finite_float(sample)) is not None
    ]
    if not finite_samples:
        return 100.0
    return min(100.0, max(0.0, _finite_mean(finite_samples)))


def build_statistics_warning(
    *,
    include_statistics: bool,
    metric_entities: Mapping[str, str],
    recorder_queried: bool,
    recorder_ok: bool,
    statistics_available: bool,
    observed_keys: AbstractSet[str],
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
    avg_cov = _average_coverage_pct(coverage_samples)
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
    rows: Sequence[object],
) -> Iterator[tuple[datetime, float | None, float | None, float | None, float | None]]:
    """Yield non-empty Recorder LTS buckets as ``(start_utc, min, mean, max, change)``."""
    for row in rows:
        if not isinstance(row, Mapping):
            continue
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
        row: ExportDailyStatRow | ExportHourlyStatRow,
        min_v: float | None,
        mean_v: float | None,
        max_v: float | None,
        chg_v: float | None,
    ) -> None:
        if min_v is not None:
            self.mins.append(min_v)
            row["min"] = _round_clean(min_v, 3)
        if mean_v is not None:
            self.means.append(mean_v)
            row["mean"] = _round_clean(mean_v, 3)
        if max_v is not None:
            self.maxs.append(max_v)
            row["max"] = _round_clean(max_v, 3)
        if chg_v is not None:
            self.changes.append(chg_v)
            row["change"] = _round_clean(chg_v, 3)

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
        total_change = _finite_sum(self.changes)
        start_utc = _safe_ensure_utc(start_time)
        end_utc = _safe_ensure_utc(end_time)
        coverage_pct = (
            compute_series_coverage_pct(
                observed_samples=samples,
                start_utc=start_utc,
                end_utc=end_utc,
                resolution=resolution,
            )
            if start_utc is not None and end_utc is not None
            else 0.0
        )
        return {
            "entity_id": entity_id,
            "unit": unit,
            "samples": samples,
            "min": _round_clean(min(self.mins), 2) if self.mins else None,
            "mean": _round_clean(_finite_mean(self.means), 2) if self.means else None,
            "max": _round_clean(max(self.maxs), 2) if self.maxs else None,
            "total_change": _round_clean(total_change, 3) if total_change is not None else None,
            "coverage_pct": coverage_pct,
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
            row["min"] = _round_clean(min(mins), 3)
        if means:
            row["mean"] = _round_clean(_finite_mean(means), 3)
        if maxs:
            row["max"] = _round_clean(max(maxs), 3)
        if (total_change := _finite_sum(changes)) is not None:
            row["change"] = _round_clean(total_change, 3)
        daily_rows.append(row)
    return daily_rows


def _build_daily_metric_statistics(
    *,
    entity_id: str,
    unit: str | None,
    rows: Sequence[object],
    start_time: datetime,
    end_time: datetime,
    local_tz: tzinfo = UTC,
) -> ExportMetricStatistics:
    acc = _StatAccumulator()
    daily_rows: list[ExportDailyStatRow] = []
    for start_utc, min_v, mean_v, max_v, chg_v in _iter_lts_rows(rows):
        try:
            local_date = start_utc.astimezone(local_tz).date().isoformat()
        except OverflowError, ValueError:
            continue
        entry_row: ExportDailyStatRow = {"date": local_date}
        acc.record(entry_row, min_v, mean_v, max_v, chg_v)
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
    rows: Sequence[object],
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
        try:
            local_date = start_utc.astimezone(local_tz).date().isoformat()
            period = classify_bucket_light_period(
                start_utc,
                lights_on_time=lights_on_time,
                tz=local_tz,
                phase_windows=phase_windows,
                fallback_hours_on=fallback_hours_on,
                fallback_lock_light_off=fallback_lock_light_off,
            )
        except OverflowError, ValueError:
            continue
        h_row: ExportHourlyStatRow = {"t": start_utc.isoformat(), "period": period}
        acc.record(h_row, min_v, mean_v, max_v, chg_v)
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
        if split.day is not None or split.night is not None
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


def _resolve_entity_unit(hass: HomeAssistant, entity_id: str) -> str | None:
    """Resolve a metric's unit of measurement from live state or entity registry."""
    state_obj = hass.states.get(entity_id)
    if state_obj is not None and (unit := opt_str(state_obj.attributes.get("unit_of_measurement"))):
        return unit
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is not None and (reg_unit := opt_str(reg_entry.unit_of_measurement)):
        return reg_unit
    return None


async def _async_fetch_raw_statistics(
    hass: HomeAssistant,
    *,
    start_utc: datetime,
    end_utc: datetime,
    stat_ids: set[str],
    resolution: ExportStatisticsResolution,
) -> Mapping[str, object] | None:
    """Query HA Recorder LTS in the recorder executor, returning ``None`` if unavailable."""
    try:
        from homeassistant.components.recorder import get_instance
        from homeassistant.components.recorder.statistics import (
            statistics_during_period,
        )

        recorder = get_instance(hass)
    except Exception as err:  # noqa: BLE001 - Recorder integration may be disabled or absent
        _LOGGER.debug("Recorder instance unavailable for export statistics: %s", err)
        return None
    if recorder is None:
        return None

    try:
        raw_stats = await recorder.async_add_executor_job(
            statistics_during_period,
            hass,
            start_utc,
            end_utc,
            stat_ids,
            resolution,
            None,
            {"mean", "min", "max", "change"},
        )
    except Exception as err:  # noqa: BLE001 - Recorder DB errors degrade stats cleanly
        _LOGGER.debug("Recorder statistics query unavailable: %s", err)
        return None

    return raw_stats if isinstance(raw_stats, Mapping) else None


async def _async_query_period_statistics(
    hass: HomeAssistant,
    *,
    start_time: datetime,
    end_time: datetime,
    metric_entities: Mapping[str, str],
    resolution: ExportStatisticsResolution = STATISTICS_RESOLUTION_DAY,
    lights_on_time: time = _DEFAULT_LIGHTS_ON_TIME,
    local_tz: tzinfo = UTC,
    phase_windows: Sequence[PhasePhotoperiodWindow] = (),
    fallback_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    fallback_lock_light_off: bool = False,
) -> tuple[bool, ExportStatistics]:
    """Query Home Assistant Recorder Long-Term Statistics without blocking the event loop."""
    start_utc = _safe_ensure_utc(start_time)
    end_utc = _safe_ensure_utc(end_time)
    if start_utc is None or end_utc is None or end_utc <= start_utc:
        return True, {}

    stat_ids = {eid for eid in metric_entities.values() if eid}
    if not stat_ids:
        return True, {}

    raw_stats = await _async_fetch_raw_statistics(
        hass,
        start_utc=start_utc,
        end_utc=end_utc,
        stat_ids=stat_ids,
        resolution=resolution,
    )
    if raw_stats is None:
        return False, {}

    result: ExportStatistics = {}
    for metric_key, entity_id in metric_entities.items():
        rows = raw_stats.get(entity_id)
        if not isinstance(rows, Sequence) or isinstance(rows, (str, bytes)) or not rows:
            continue
        unit = _resolve_entity_unit(hass, entity_id)
        if resolution == STATISTICS_RESOLUTION_HOUR:
            metric = _build_hourly_metric_statistics(
                entity_id=entity_id,
                unit=unit,
                rows=rows,
                start_time=start_utc,
                end_time=end_utc,
                lights_on_time=lights_on_time,
                local_tz=local_tz,
                phase_windows=phase_windows,
                fallback_hours_on=fallback_hours_on,
                fallback_lock_light_off=fallback_lock_light_off,
            )
        else:
            metric = _build_daily_metric_statistics(
                entity_id=entity_id,
                unit=unit,
                rows=rows,
                start_time=start_utc,
                end_time=end_utc,
                local_tz=local_tz,
            )
        if metric["samples"] > 0:
            result[metric_key] = metric

    return True, result
