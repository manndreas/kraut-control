/**
 * Pure time-series parsing, downsampling, dark-period segmentation, Y-axis
 * domain computation, and formatting helpers for
 * `custom:kraut-control-climate-chart-card`.
 */

import { extractHaErrorMessage } from "../../errors.ts";
import {
  formatDecimal,
  formatPercent,
  isGermanLang,
  resolveIntlLocale,
} from "../../shared/format.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateTargetsBandConfig,
  ClimateTargetsPayload,
  ClimateTimeInterval,
  HassEntityState,
  NumberBand,
  SensorPlacementKind,
} from "../../types.ts";

export interface ClimateChartCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  default_metric?: ClimateChartMetric;
  default_range?: ClimateChartRange;
  show_header?: boolean;
  suppress_mold_alert_banner?: boolean;
  language?: string;
}

export interface YDomain {
  min: number;
  max: number;
  ticks: number[];
}

export type MetricStatus =
  "in_range" | "above" | "below" | "above_ceiling" | "unavailable" | "neutral";

export interface LiveMetricReading {
  value: number | null;
  unavailable: boolean;
}

export interface SeriesBounds {
  min: number;
  max: number;
}

export interface ProbeSpreadPoint {
  t: number;
  min: number;
  max: number;
}

export const PLACEMENT_COLORS: Record<SensorPlacementKind, string> = {
  canopy: "#10b981",
  upper: "#ef4444",
  lower: "#6366f1",
  controller_probe: "#a855f7",
  monitor_only: "#9ca3af",
};

export const PLACEMENT_DASH: Record<SensorPlacementKind, string> = {
  canopy: "",
  upper: "4 2",
  lower: "4 2",
  controller_probe: "2 2",
  monitor_only: "1.5 2.5",
};

export interface BulletGaugeGeometry {
  min: number;
  max: number;
  targetLow: number;
  targetHigh: number;
  lowPct: number;
  highPct: number;
  widthPct: number;
  ceilingVal: number | null;
  ceilingPct: number | null;
  needlePct: number | null;
  status: MetricStatus;
}

export interface LightDarkSegment extends ClimateTimeInterval {
  isDark: boolean;
}

export const PLOT_W = 400;
export const PLOT_H = 160;
export const MAX_DOWNSAMPLE_BUCKETS = 90;
export const HISTORY_REFRESH_MS = 5 * 60 * 1000;
export const RANGE_HOURS: Record<ClimateChartRange, number> = {
  "6h": 6,
  "24h": 24,
  "7d": 24 * 7,
};

export const METRIC_COLORS: Record<ClimateChartMetric, string> = {
  vpd: "#0ea5e9",
  temp: "#f59e0b",
  rh: "#3b82f6",
};

export const METRIC_ICONS: Record<ClimateChartMetric, string> = {
  vpd: "mdi:leaf-circle-outline",
  temp: "mdi:thermometer",
  rh: "mdi:water-percent",
};

export const STATUS_ICONS: Record<Exclude<MetricStatus, "neutral">, string> = {
  in_range: "mdi:check-circle",
  above: "mdi:arrow-up-bold-circle",
  below: "mdi:arrow-down-bold-circle",
  above_ceiling: "mdi:alert-circle",
  unavailable: "mdi:minus-circle-outline",
};

/** Parse epoch seconds, epoch milliseconds, or ISO timestamp into epoch ms. */
export function toEpochMs(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    // Unix seconds (< 1e12) vs Unix milliseconds (>= 1e12)
    return Math.abs(raw) < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum)) {
      return Math.abs(asNum) < 1e12 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseFiniteState(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s || s === "unknown" || s === "unavailable" || s === "none") {
      return null;
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Parse HA `history/history_during_period` response for `entityId`.
 * Supports both compressed (`minimal_response: true` with `s`/`lu`/`lc`)
 * and uncompressed (`state`/`last_updated`/`last_changed`) payloads.
 *
 * When `startMs` is supplied alongside `include_start_time_state: true`, the latest
 * valid reading at or before `startMs` is projected onto `startMs` so flat curves reach
 * the plot's left edge cleanly (unless superseded by an unavailable/unknown state).
 */
export function parseHistorySeries(
  rawResult: unknown,
  entityId: string,
  startMs?: number,
): ClimateChartPoint[] {
  if (!rawResult || typeof rawResult !== "object") return [];
  const rawList = (rawResult as Record<string, unknown>)[entityId];
  if (!Array.isArray(rawList)) return [];

  const entries: Array<{ t: number; v: number | null }> = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawTs = rec.lu ?? rec.lc ?? rec.last_updated ?? rec.last_changed ?? null;
    const ts = toEpochMs(rawTs);
    if (ts === null) continue;
    const rawVal = "s" in rec ? rec.s : rec.state;
    const val = parseFiniteState(rawVal);
    entries.push({ t: ts, v: val });
  }

  entries.sort((a, b) => a.t - b.t);
  const dedupedEntries: Array<{ t: number; v: number | null }> = [];
  for (const entry of entries) {
    if (dedupedEntries.length > 0 && dedupedEntries[dedupedEntries.length - 1].t === entry.t) {
      dedupedEntries[dedupedEntries.length - 1] = entry;
    } else {
      dedupedEntries.push(entry);
    }
  }

  const points: ClimateChartPoint[] = [];
  let carryVal: number | null = null;
  let hasCarry = false;
  for (const entry of dedupedEntries) {
    if (startMs !== undefined && entry.t <= startMs) {
      if (entry.v !== null) {
        carryVal = entry.v;
        hasCarry = true;
      } else {
        carryVal = null;
        hasCarry = false;
      }
      continue;
    }
    if (hasCarry && carryVal !== null && startMs !== undefined) {
      points.push({ t: startMs, v: carryVal });
      hasCarry = false;
    }
    if (entry.v !== null) {
      points.push({ t: entry.t, v: entry.v });
    }
  }
  if (hasCarry && carryVal !== null && startMs !== undefined) {
    points.push({ t: startMs, v: carryVal });
  }
  return points;
}

/**
 * Parse HA `recorder/statistics_during_period` response for `entityId`.
 * Extracts `mean` (or fallback `state`) plus optional `min` and `max` envelope bounds.
 */
export function parseStatisticsSeries(rawResult: unknown, entityId: string): ClimateChartPoint[] {
  if (!rawResult || typeof rawResult !== "object") return [];
  const rawList = (rawResult as Record<string, unknown>)[entityId];
  if (!Array.isArray(rawList)) return [];

  const points: ClimateChartPoint[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const ts = toEpochMs(rec.start ?? rec.end ?? null);
    if (ts === null) continue;
    const meanVal = parseFiniteState(rec.mean);
    const stateVal = parseFiniteState(rec.state);
    const val = meanVal ?? stateVal;
    if (val === null) continue;
    const pt: ClimateChartPoint = { t: ts, v: val };
    const minVal = parseFiniteState(rec.min);
    const maxVal = parseFiniteState(rec.max);
    if (minVal !== null && maxVal !== null) {
      pt.min = Math.min(minVal, val);
      pt.max = Math.max(maxVal, val);
    }
    points.push(pt);
  }
  points.sort((a, b) => a.t - b.t);
  const deduped: ClimateChartPoint[] = [];
  for (const pt of points) {
    if (deduped.length > 0 && deduped[deduped.length - 1].t === pt.t) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }
  return deduped;
}

/**
 * Peak-preserving min/max bucket downsampling so 2,880+ points/24h stay silky smooth
 * on mobile SVG while preserving every genuine humidity or temperature spike.
 */
export function downsampleSeries(
  points: readonly ClimateChartPoint[],
  maxBuckets: number = MAX_DOWNSAMPLE_BUCKETS,
): ClimateChartPoint[] {
  if (points.length <= maxBuckets * 2 || maxBuckets < 2) {
    return [...points];
  }
  const first = points[0];
  const last = points[points.length - 1];
  const innerCount = points.length - 2;
  const bucketCount = Math.max(1, maxBuckets - 1);
  const bucketSize = innerCount / bucketCount;

  const out: ClimateChartPoint[] = [first];
  for (let b = 0; b < bucketCount; b++) {
    const startIdx = 1 + Math.floor(b * bucketSize);
    const endIdx = Math.min(points.length - 1, 1 + Math.floor((b + 1) * bucketSize));
    if (startIdx >= endIdx) continue;
    let minIdx = startIdx;
    let maxIdx = startIdx;
    for (let i = startIdx + 1; i < endIdx; i++) {
      if (points[i].v < points[minIdx].v) minIdx = i;
      if (points[i].v > points[maxIdx].v) maxIdx = i;
    }
    // Emit bucket extrema in chronological order to preserve monotonic timestamps.
    if (minIdx === maxIdx) {
      out.push(points[minIdx]);
    } else if (minIdx < maxIdx) {
      out.push(points[minIdx], points[maxIdx]);
    } else {
      out.push(points[maxIdx], points[minIdx]);
    }
  }
  out.push(last);
  return out;
}

function computePhotoperiodDarkIntervals(
  startMs: number,
  endMs: number,
  photo: NonNullable<ClimateTargetsPayload["photoperiod"]>,
): ClimateTimeInterval[] {
  if (endMs <= startMs) return [];
  if (photo.mode === "continuous_dark" || photo.hours_on <= 0) {
    return [{ startMs, endMs }];
  }
  if (photo.mode === "continuous_light" || photo.hours_on >= 24) {
    return [];
  }

  const DAY_MS = 86_400_000;
  const tzOffsetMs = (photo.tz_offset_minutes ?? 0) * 60_000;
  const onOffsetMs = (((photo.lights_on_minutes % 1440) + 1440) % 1440) * 60_000;
  const onDurationMs = Math.max(0, Math.min(24, photo.hours_on)) * 3_600_000;

  // Iterate local midnight anchors covering `[startMs - 1 day, endMs + 1 day]`
  const firstLocalDayStart =
    Math.floor((startMs + tzOffsetMs) / DAY_MS) * DAY_MS - tzOffsetMs - DAY_MS;
  const intervals: ClimateTimeInterval[] = [];
  for (let dayStart = firstLocalDayStart; dayStart <= endMs + DAY_MS; dayStart += DAY_MS) {
    const onUtc = dayStart + onOffsetMs;
    const offUtc = onUtc + onDurationMs;
    const nextOnUtc = onUtc + DAY_MS;
    const cs = Math.max(offUtc, startMs);
    const ce = Math.min(nextOnUtc, endMs);
    if (ce > cs) {
      intervals.push({ startMs: cs, endMs: ce });
    }
  }
  return intervals;
}

function mergeDarkIntervals(intervals: readonly ClimateTimeInterval[]): ClimateTimeInterval[] {
  if (intervals.length <= 1) return [...intervals];
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);
  const merged: ClimateTimeInterval[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    // 1s tolerance bridges rounding gaps between server intervals and extrapolated tail.
    if (curr.startMs <= prev.endMs + 1000) {
      prev.endMs = Math.max(prev.endMs, curr.endMs);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/**
 * Resolve dark-period intervals within `[startMs, endMs]` (DST-safe from server payload,
 * with a pure photoperiod fallback).
 */
export function resolveDarkIntervals(
  startMs: number,
  endMs: number,
  payload: ClimateTargetsPayload | null,
): ClimateTimeInterval[] {
  if (!payload || endMs <= startMs) return [];

  if (Array.isArray(payload.dark_intervals)) {
    const clipped: ClimateTimeInterval[] = [];
    for (const pair of payload.dark_intervals) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const s = toEpochMs(pair[0]);
      const e = toEpochMs(pair[1]);
      if (s === null || e === null || e <= s) continue;
      const cs = Math.max(s, startMs);
      const ce = Math.min(e, endMs);
      if (ce > cs) {
        clipped.push({ startMs: cs, endMs: ce });
      }
    }
    // If window end advanced past server_now_utc, extend tail seamlessly via photoperiod schedule
    if (payload.photoperiod && payload.server_now_utc) {
      const serverNowMs = toEpochMs(payload.server_now_utc);
      if (serverNowMs !== null && endMs > serverNowMs + 1000) {
        const tailStart = Math.max(startMs, serverNowMs);
        clipped.push(...computePhotoperiodDarkIntervals(tailStart, endMs, payload.photoperiod));
      }
    }
    return mergeDarkIntervals(clipped);
  }

  const photo = payload.photoperiod;
  if (!photo) return [];
  return computePhotoperiodDarkIntervals(startMs, endMs, photo);
}

/**
 * Partition `[startMs, endMs]` into alternating light & dark segments for day/night target bands.
 */
export function splitLightAndDarkSegments(
  startMs: number,
  endMs: number,
  darkIntervals: readonly ClimateTimeInterval[],
): LightDarkSegment[] {
  if (endMs <= startMs) return [];
  const sorted = [...darkIntervals].sort((a, b) => a.startMs - b.startMs);
  const segs: LightDarkSegment[] = [];
  let cursor = startMs;
  for (const d of sorted) {
    const ds = Math.max(d.startMs, cursor);
    const de = Math.min(d.endMs, endMs);
    if (de <= ds) continue;
    if (ds > cursor) {
      segs.push({ startMs: cursor, endMs: ds, isDark: false });
    }
    segs.push({ startMs: ds, endMs: de, isDark: true });
    cursor = de;
  }
  if (cursor < endMs) {
    segs.push({ startMs: cursor, endMs, isDark: false });
  }
  return segs;
}

/** Return true if `tsMs` falls inside any dark-period interval. */
export function isTimestampDark(
  tsMs: number,
  darkIntervals: readonly ClimateTimeInterval[],
): boolean {
  for (const iv of darkIntervals) {
    if (tsMs >= iv.startMs && tsMs <= iv.endMs) return true;
  }
  return false;
}

function niceStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const exp = Math.floor(Math.log10(rawStep));
  const pow = 10 ** exp;
  const frac = rawStep / pow;
  let nice = 1;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 5) nice = 5;
  else nice = 10;
  return nice * pow;
}

/**
 * Compute clean Y-axis domain & ticks covering the series, optional overlay series,
 * target bands, and hard RH ceiling.
 */
export function computeYDomain(
  metric: ClimateChartMetric,
  points: readonly ClimateChartPoint[],
  targets?: ClimateTargetsBandConfig | null,
  extraSeries?: readonly (readonly ClimateChartPoint[])[],
): YDomain {
  const vals: number[] = [];
  for (const pt of points) {
    vals.push(pt.v);
    if (pt.min !== undefined) vals.push(pt.min);
    if (pt.max !== undefined) vals.push(pt.max);
  }
  if (extraSeries) {
    for (const s of extraSeries) {
      for (const pt of s) {
        vals.push(pt.v);
        if (pt.min !== undefined) vals.push(pt.min);
        if (pt.max !== undefined) vals.push(pt.max);
      }
    }
  }

  if (targets) {
    if (metric === "vpd" && targets.vpd_kpa) {
      vals.push(targets.vpd_kpa[0], targets.vpd_kpa[1]);
    } else if (metric === "temp") {
      vals.push(
        targets.day_temp_c[0],
        targets.day_temp_c[1],
        targets.night_temp_c[0],
        targets.night_temp_c[1],
      );
    } else if (metric === "rh") {
      vals.push(targets.rh_pct[0], targets.rh_pct[1], targets.hard_max_rh_pct);
    }
  }

  if (vals.length === 0) {
    if (metric === "vpd") return { min: 0.4, max: 1.8, ticks: [0.4, 0.8, 1.2, 1.6] };
    if (metric === "temp") return { min: 18, max: 28, ticks: [18, 20, 22, 24, 26, 28] };
    return { min: 40, max: 80, ticks: [40, 50, 60, 70, 80] };
  }

  let lo = Math.min(...vals);
  let hi = Math.max(...vals);

  // Enforce a minimum vertical span so flat readings don't zoom into sensor noise.
  const minSpan = metric === "vpd" ? 0.6 : metric === "temp" ? 6 : 20;
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }

  const pad = (hi - lo) * 0.12;
  lo -= pad;
  hi += pad;

  if (metric === "vpd") {
    lo = Math.max(0, lo);
  } else if (metric === "rh") {
    lo = Math.max(0, lo);
    hi = Math.min(100, hi);
  }

  const step = niceStep((hi - lo) / 4);
  const niceMin =
    metric === "vpd" || metric === "rh"
      ? Math.max(0, Math.floor(lo / step) * step)
      : Math.floor(lo / step) * step;
  const niceMax =
    metric === "rh" ? Math.min(100, Math.ceil(hi / step) * step) : Math.ceil(hi / step) * step;

  const ticks: number[] = [];
  const decimals = metric === "vpd" ? 2 : 1;
  // Small epsilon prevents floating-point drift from dropping the upper tick.
  for (let t = niceMin; t <= niceMax + step * 0.001; t += step) {
    const rounded = Number(t.toFixed(decimals));
    if (ticks.length === 0 || ticks[ticks.length - 1] !== rounded) {
      ticks.push(rounded);
    }
    if (ticks.length > 8) break;
  }
  return {
    min: ticks[0] ?? niceMin,
    max: ticks[ticks.length - 1] ?? niceMax,
    ticks,
  };
}

/**
 * Sample a sorted HA state-history series at `targetMs` using step-hold semantics
 * (latest sample at or before `targetMs`, falling back to the first sample if earlier).
 */
export function sampleSeriesAtTimestamp(
  points: readonly ClimateChartPoint[],
  targetMs: number,
): number | null {
  if (points.length === 0) return null;
  if (targetMs <= points[0].t) return points[0].v;
  if (targetMs >= points[points.length - 1].t) return points[points.length - 1].v;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid].t <= targetMs) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return points[lo].v;
}

/**
 * Compute a min–max spread envelope across >= 2 control-probe series aligned to
 * `referencePoints` timestamps (monitor_only probes must be excluded by caller).
 */
export function computeControlSpreadBand(
  referencePoints: readonly ClimateChartPoint[],
  controlSeriesList: readonly (readonly ClimateChartPoint[])[],
): ProbeSpreadPoint[] {
  const nonEmpty = controlSeriesList.filter((s) => s.length > 0);
  if (referencePoints.length < 2 || nonEmpty.length < 2) return [];
  const cursors = nonEmpty.map(() => 0);
  const out: ProbeSpreadPoint[] = [];
  for (const ref of referencePoints) {
    const t = ref.t;
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    let count = 0;
    for (let sIdx = 0; sIdx < nonEmpty.length; sIdx++) {
      const series = nonEmpty[sIdx];
      let c = cursors[sIdx];
      while (c + 1 < series.length && series[c + 1].t <= t) {
        c += 1;
      }
      cursors[sIdx] = c;
      const v = series[c].v;
      if (Number.isFinite(v)) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
        count += 1;
      }
    }
    if (count >= 2) {
      out.push({ t, min: lo, max: hi });
    }
  }
  return out.some((p) => p.max > p.min) ? out : [];
}

/** Binary search for the nearest point index to `targetMs`. */
export function findNearestPointIndex(
  points: readonly ClimateChartPoint[],
  targetMs: number,
): number {
  if (points.length === 0) return -1;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < targetMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0) {
    const dPrev = Math.abs(points[lo - 1].t - targetMs);
    const dCurr = Math.abs(points[lo].t - targetMs);
    if (dPrev <= dCurr) return lo - 1;
  }
  return lo;
}

/**
 * Classify a live value against the active target band (respecting day/night for temperature,
 * hard mold/AKF ceiling for humidity, and explicit sensor unavailability).
 */
export function classifyMetricStatus(
  value: number | null,
  metric: ClimateChartMetric,
  targets?: ClimateTargetsBandConfig | null,
  isLightsOn: boolean = true,
  isUnavailable: boolean = false,
): MetricStatus {
  if (isUnavailable) return "unavailable";
  if (value === null || !Number.isFinite(value) || !targets) return "neutral";
  if (
    metric === "rh" &&
    Number.isFinite(targets.hard_max_rh_pct) &&
    value > targets.hard_max_rh_pct
  ) {
    return "above_ceiling";
  }
  let band: NumberBand | null = null;
  if (metric === "vpd") band = targets.vpd_kpa;
  else if (metric === "temp") band = isLightsOn ? targets.day_temp_c : targets.night_temp_c;
  else if (metric === "rh") band = targets.rh_pct;
  if (!band) return "neutral";
  if (value < band[0]) return "below";
  if (value > band[1]) return "above";
  return "in_range";
}

/**
 * Resolve the live reading for `metric` without masking HA `unavailable`/`unknown`
 * sentinel states behind stale cached payload values.
 */
export function resolveLiveMetricReading(
  metric: ClimateChartMetric,
  states: Record<string, HassEntityState | undefined> | undefined,
  meta: ClimateTargetsPayload | null,
): LiveMetricReading {
  const eid = meta?.entities?.[metric];
  if (eid && states && eid in states) {
    const rawState = states[eid]?.state;
    const normalized = typeof rawState === "string" ? rawState.trim().toLowerCase() : "";
    if (normalized === "unavailable" || normalized === "unknown") {
      return { value: null, unavailable: true };
    }
    const parsed = parseFiniteState(rawState);
    if (parsed !== null) {
      return { value: parsed, unavailable: false };
    }
  }
  if (meta?.unavailable?.[metric] === true) {
    return { value: null, unavailable: true };
  }
  const fallback = meta?.live;
  if (!fallback) return { value: null, unavailable: false };
  const val =
    metric === "vpd"
      ? (fallback.vpd_kpa ?? null)
      : metric === "temp"
        ? (fallback.temp_c ?? null)
        : (fallback.rh_pct ?? null);
  return { value: val !== null && Number.isFinite(val) ? val : null, unavailable: false };
}

/** Compute observed `[min, max]` bounds across a downsampled or hourly-statistics series. */
export function computeSeriesBounds(points: readonly ClimateChartPoint[]): SeriesBounds | null {
  if (points.length === 0) return null;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const pt of points) {
    if (pt.v < min) min = pt.v;
    if (pt.v > max) max = pt.v;
    if (pt.min !== undefined && pt.min < min) min = pt.min;
    if (pt.max !== undefined && pt.max > max) max = pt.max;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

/**
 * Compute horizontal Bullet-Gauge percentages for the active metric's target band,
 * optional hard RH ceiling, and live halo needle position.
 */
export function computeBulletGauge(
  metric: ClimateChartMetric,
  liveValue: number | null,
  targets?: ClimateTargetsBandConfig | null,
  isLightsOn: boolean = true,
  isUnavailable: boolean = false,
): BulletGaugeGeometry | null {
  if (!targets) return null;
  const band: NumberBand | null =
    metric === "vpd"
      ? targets.vpd_kpa
      : metric === "temp"
        ? isLightsOn
          ? targets.day_temp_c
          : targets.night_temp_c
        : targets.rh_pct;
  if (!band || band[1] < band[0]) return null;

  const hasLive = !isUnavailable && liveValue !== null && Number.isFinite(liveValue);
  let scaleMin: number;
  let scaleMax: number;

  if (metric === "vpd") {
    scaleMin = Math.max(0, Math.min(0.2, band[0] - 0.35));
    scaleMax = Math.max(2.2, band[1] + 0.45);
    if (hasLive) {
      scaleMin = Math.min(scaleMin, Math.max(0, liveValue - 0.1));
      scaleMax = Math.max(scaleMax, liveValue + 0.1);
    }
  } else if (metric === "temp") {
    scaleMin = Math.min(targets.day_temp_c[0], targets.night_temp_c[0]) - 3.5;
    scaleMax = Math.max(targets.day_temp_c[1], targets.night_temp_c[1]) + 3.5;
    if (hasLive) {
      scaleMin = Math.min(scaleMin, liveValue - 1.0);
      scaleMax = Math.max(scaleMax, liveValue + 1.0);
    }
  } else {
    const hardMax = Number.isFinite(targets.hard_max_rh_pct) ? targets.hard_max_rh_pct : band[1];
    scaleMin = Math.max(0, Math.min(25, band[0] - 15));
    scaleMax = Math.min(100, Math.max(80, hardMax + 12, band[1] + 15));
    if (hasLive) {
      scaleMin = Math.max(0, Math.min(scaleMin, liveValue - 3));
      scaleMax = Math.min(100, Math.max(scaleMax, liveValue + 3));
    }
  }

  const span = Math.max(0.0001, scaleMax - scaleMin);
  const pctOf = (v: number): number => Math.max(0, Math.min(100, ((v - scaleMin) / span) * 100));

  const lowPct = pctOf(band[0]);
  const highPct = pctOf(band[1]);
  const widthPct = Math.max(1.5, highPct - lowPct);

  const ceilingVal =
    metric === "rh" && Number.isFinite(targets.hard_max_rh_pct) ? targets.hard_max_rh_pct : null;
  const ceilingPct = ceilingVal !== null ? pctOf(ceilingVal) : null;
  const needlePct = hasLive ? pctOf(liveValue) : null;
  const status = classifyMetricStatus(liveValue, metric, targets, isLightsOn, isUnavailable);

  return {
    min: scaleMin,
    max: scaleMax,
    targetLow: band[0],
    targetHigh: band[1],
    lowPct,
    highPct,
    widthPct,
    ceilingVal,
    ceilingPct,
    needlePct,
    status,
  };
}

/** Return true when a WS error indicates the optional HA `recorder` integration is absent. */
export function isRecorderUnavailableError(err: unknown): boolean {
  if (err && typeof err === "object") {
    const code = (err as Record<string, unknown>).code;
    if (code === "unknown_command") return true;
  }
  const msg = extractHaErrorMessage(err).toLowerCase();
  return (
    msg.includes("unknown command") || msg.includes("unknown_command") || msg.includes("recorder")
  );
}

/** Choose Y-axis tick decimals so fractional steps like `0.25` or `2.5` render accurately. */
export function resolveYTickDecimals(metric: ClimateChartMetric, ticks: readonly number[]): number {
  if (metric === "vpd") {
    const hasHundredth = ticks.some((t) => Math.abs(Math.round(t * 10) / 10 - t) > 1e-4);
    return hasHundredth ? 2 : 1;
  }
  const hasFraction = ticks.some((t) => Math.abs(Math.round(t) - t) > 1e-4);
  return hasFraction ? 1 : 0;
}

export function formatNum(value: number, lang: string, decimals: number): string {
  return formatDecimal(value, decimals, lang);
}

export function formatMetricValue(
  value: number | null,
  metric: ClimateChartMetric,
  lang: string,
): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (metric === "vpd") return `${formatNum(value, lang, 2)} kPa`;
  if (metric === "temp") return `${formatNum(value, lang, 1)} °C`;
  return formatPercent(value, 0, lang);
}

export function formatBandShort(
  band: NumberBand,
  metric: ClimateChartMetric,
  lang: string,
): string {
  if (metric === "vpd") {
    return `${formatNum(band[0], lang, 2)}–${formatNum(band[1], lang, 2)} kPa`;
  }
  if (metric === "temp") {
    return `${formatNum(band[0], lang, 1)}–${formatNum(band[1], lang, 1)} °C`;
  }
  const suffix = isGermanLang(lang) ? " %" : "%";
  return `${formatNum(band[0], lang, 0)}–${formatNum(band[1], lang, 0)}${suffix}`;
}

export function formatAxisTime(tsMs: number, range: ClimateChartRange, lang: string): string {
  const locale = resolveIntlLocale(lang);
  const dt = new Date(tsMs);
  if (range === "7d") {
    return new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
    }).format(dt);
  }
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(dt);
}

export function formatTooltipTime(tsMs: number, range: ClimateChartRange, lang: string): string {
  const locale = resolveIntlLocale(lang);
  const dt = new Date(tsMs);
  if (range === "7d") {
    return new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(dt);
  }
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(dt);
}
