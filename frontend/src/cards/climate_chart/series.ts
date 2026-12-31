/**
 * Pure time-series parsing, downsampling, dark-period segmentation, Y-axis
 * domain computation, and formatting helpers for
 * `custom:kraut-control-climate-chart-card`.
 */

import { extractHaErrorCode, extractHaErrorMessage } from "../../errors.ts";
import type { ActivityChartMarkerPayload, ActivityMarkerTone } from "../../generated/ws_types.ts";
import { formatDateTime, formatDecimal, formatPercent, isGermanLang } from "../../shared/format.ts";
import { isPlainRecord } from "../../shared/guards.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateTargetsBandConfig,
  ClimateTargetsPayload,
  ClimateTargetsScope,
  ClimateTimeInterval,
  HassEntityState,
  NumberBand,
  SensorPlacementKind,
} from "../../types.ts";

export interface ClimateChartCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  scope?: ClimateTargetsScope;
  default_metric?: ClimateChartMetric;
  default_range?: ClimateChartRange;
  show_header?: boolean;
  suppress_mold_alert_banner?: boolean;
  activity_path?: string | null;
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

export const PLACEMENT_COLORS: Readonly<Record<SensorPlacementKind, string>> = Object.freeze({
  canopy: "#10b981",
  upper: "#ef4444",
  lower: "#6366f1",
  controller_probe: "#a855f7",
  monitor_only: "#9ca3af",
});

export const PLACEMENT_DASH: Readonly<Record<SensorPlacementKind, string>> = Object.freeze({
  canopy: "",
  upper: "4 2",
  lower: "4 2",
  controller_probe: "2 2",
  monitor_only: "1.5 2.5",
});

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
export const RANGE_HOURS: Readonly<Record<ClimateChartRange, number>> = Object.freeze({
  "6h": 6,
  "24h": 24,
  "7d": 24 * 7,
});

export const METRIC_COLORS: Readonly<Record<ClimateChartMetric, string>> = Object.freeze({
  vpd: "#0ea5e9",
  temp: "#f59e0b",
  rh: "#3b82f6",
});

export const METRIC_ICONS: Readonly<Record<ClimateChartMetric, string>> = Object.freeze({
  vpd: "mdi:leaf-circle-outline",
  temp: "mdi:thermometer",
  rh: "mdi:water-percent",
});

export const STATUS_ICONS: Readonly<Record<Exclude<MetricStatus, "neutral">, string>> =
  Object.freeze({
    in_range: "mdi:check-circle",
    above: "mdi:arrow-up-bold-circle",
    below: "mdi:arrow-down-bold-circle",
    above_ceiling: "mdi:alert-circle",
    unavailable: "mdi:minus-circle-outline",
  });

const DAY_MS = 86_400_000;
// ECMA-262 TimeClip limit (±8.64e15 ms) so every parsed timestamp maps to a valid Date.
const MAX_EPOCH_MS = 8_640_000_000_000_000;
// Bound synthetic photoperiod synthesis (~10 years) so corrupt bounds cannot stall the UI thread.
const MAX_PHOTOPERIOD_SPAN_DAYS = 3660;
const MAX_TZ_OFFSET_MINUTES = 1440;
// Strict decimal syntax rejects non-decimal JS literals (0x/0b/0o) and HA sentinel strings.
const DECIMAL_NUM_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function ownProp(obj: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function isValidBand(band: NumberBand | null | undefined): band is NumberBand {
  return (
    Array.isArray(band) &&
    band.length >= 2 &&
    Number.isFinite(band[0]) &&
    Number.isFinite(band[1]) &&
    band[1] >= band[0]
  );
}

function normalizeEpochNumber(n: number): number | null {
  if (!Number.isFinite(n)) return null;
  // Unix seconds (< 1e12) vs Unix milliseconds (>= 1e12).
  const ms = Math.abs(n) < 1e12 ? n * 1000 : n;
  if (Math.abs(ms) > MAX_EPOCH_MS) return null;
  return normalizeZero(ms);
}

/** Parse epoch seconds, epoch milliseconds, or ISO timestamp into epoch ms. */
export function toEpochMs(raw: unknown): number | null {
  if (typeof raw === "number") {
    return normalizeEpochNumber(raw);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (DECIMAL_NUM_RE.test(trimmed)) {
      return normalizeEpochNumber(Number(trimmed));
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? normalizeZero(parsed) : null;
  }
  return null;
}

export function parseFiniteState(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? normalizeZero(raw) : null;
  }
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!DECIMAL_NUM_RE.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? normalizeZero(n) : null;
  }
  return null;
}

function sortAndDedupByTimestamp<T extends { t: number }>(items: T[]): T[] {
  items.sort((a, b) => a.t - b.t);
  const deduped: T[] = [];
  for (const item of items) {
    if (deduped.length > 0 && deduped[deduped.length - 1].t === item.t) {
      deduped[deduped.length - 1] = item;
    } else {
      deduped.push(item);
    }
  }
  return deduped;
}

function resolveHistoryTimestamp(rec: Record<string, unknown>): number | null {
  return (
    toEpochMs(ownProp(rec, "lu")) ??
    toEpochMs(ownProp(rec, "lc")) ??
    toEpochMs(ownProp(rec, "last_updated")) ??
    toEpochMs(ownProp(rec, "last_changed"))
  );
}

/**
 * Parse HA `history/history_during_period` response for `entityId` into contiguous valid
 * segments, splitting across genuine `unavailable`/`unknown` (or non-numeric) outages.
 *
 * Supports both compressed (`minimal_response: true` with `s`/`lu`/`lc`) and uncompressed
 * (`state`/`last_updated`/`last_changed`) payloads. When a finite `startMs` is supplied
 * alongside `include_start_time_state: true`, the latest valid reading at or before `startMs`
 * is projected onto `startMs` (unless superseded by a pre-window unavailable/unknown state).
 */
export function parseHistorySegments(
  rawResult: unknown,
  entityId: string,
  startMs?: number,
): ClimateChartPoint[][] {
  if (!isPlainRecord(rawResult)) return [];
  const rawList = ownProp(rawResult, entityId);
  if (!Array.isArray(rawList)) return [];

  const anchorStartMs =
    typeof startMs === "number" && Number.isFinite(startMs) && Math.abs(startMs) <= MAX_EPOCH_MS
      ? normalizeZero(startMs)
      : undefined;

  const entries: Array<{ t: number; v: number | null }> = [];
  for (const item of rawList) {
    if (!isPlainRecord(item)) continue;
    const ts = resolveHistoryTimestamp(item);
    if (ts === null) continue;
    const rawVal = Object.hasOwn(item, "s") ? item.s : ownProp(item, "state");
    entries.push({ t: ts, v: parseFiniteState(rawVal) });
  }

  const dedupedEntries = sortAndDedupByTimestamp(entries);
  const segments: ClimateChartPoint[][] = [];
  let current: ClimateChartPoint[] = [];
  let carryPoint: ClimateChartPoint | null = null;

  const flushSegment = (): void => {
    if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  };

  for (const entry of dedupedEntries) {
    if (anchorStartMs !== undefined && entry.t <= anchorStartMs) {
      carryPoint = entry.v !== null ? { t: anchorStartMs, v: entry.v } : null;
      continue;
    }
    if (carryPoint !== null) {
      current.push(carryPoint);
      carryPoint = null;
    }
    if (entry.v !== null) {
      current.push({ t: entry.t, v: entry.v });
    } else {
      flushSegment();
    }
  }
  if (carryPoint !== null) {
    current.push(carryPoint);
  }
  flushSegment();
  return segments;
}

/**
 * Parse HA `history/history_during_period` response for `entityId` into a flat sorted series.
 * Delegates to `parseHistorySegments` so pre-window `startMs` carry-forward and deduplication
 * stay identical across flat and gap-aware consumers.
 */
export function parseHistorySeries(
  rawResult: unknown,
  entityId: string,
  startMs?: number,
): ClimateChartPoint[] {
  return parseHistorySegments(rawResult, entityId, startMs).flat();
}

/**
 * Parse HA `recorder/statistics_during_period` response for `entityId`.
 * Extracts `mean` (or fallback `state`) plus optional `min` and `max` envelope bounds.
 */
export function parseStatisticsSeries(rawResult: unknown, entityId: string): ClimateChartPoint[] {
  if (!isPlainRecord(rawResult)) return [];
  const rawList = ownProp(rawResult, entityId);
  if (!Array.isArray(rawList)) return [];

  const points: ClimateChartPoint[] = [];
  for (const item of rawList) {
    if (!isPlainRecord(item)) continue;
    const ts = toEpochMs(ownProp(item, "start")) ?? toEpochMs(ownProp(item, "end"));
    if (ts === null) continue;
    const val = parseFiniteState(ownProp(item, "mean")) ?? parseFiniteState(ownProp(item, "state"));
    if (val === null) continue;
    const pt: ClimateChartPoint = { t: ts, v: val };
    const minVal = parseFiniteState(ownProp(item, "min"));
    const maxVal = parseFiniteState(ownProp(item, "max"));
    if (minVal !== null && maxVal !== null) {
      pt.min = Math.min(minVal, val);
      pt.max = Math.max(maxVal, val);
    }
    points.push(pt);
  }
  return sortAndDedupByTimestamp(points);
}

/**
 * Peak-preserving min/max bucket downsampling so 2,880+ points/24h stay silky smooth
 * on mobile SVG while preserving every genuine humidity or temperature spike.
 */
export function downsampleSeries(
  points: readonly ClimateChartPoint[],
  maxBuckets: number = MAX_DOWNSAMPLE_BUCKETS,
): ClimateChartPoint[] {
  const safeBuckets = Number.isFinite(maxBuckets) ? Math.floor(maxBuckets) : 0;
  if (safeBuckets < 2 || points.length <= safeBuckets * 2) {
    return points.map((pt) => ({ ...pt }));
  }
  const first = points[0];
  const last = points[points.length - 1];
  const innerCount = points.length - 2;
  const bucketCount = safeBuckets - 1;

  const out: ClimateChartPoint[] = [{ ...first }];
  for (let b = 0; b < bucketCount; b++) {
    const startIdx = 1 + Math.floor((b * innerCount) / bucketCount);
    // Pin the final bucket edge to avoid IEEE-754 floor truncation dropping the penultimate point.
    const endIdx =
      b === bucketCount - 1
        ? points.length - 1
        : 1 + Math.floor(((b + 1) * innerCount) / bucketCount);
    let minIdx = -1;
    let maxIdx = -1;
    for (let i = startIdx; i < endIdx; i++) {
      const v = points[i].v;
      if (!Number.isFinite(v)) continue;
      if (minIdx === -1 || v < points[minIdx].v) minIdx = i;
      if (maxIdx === -1 || v > points[maxIdx].v) maxIdx = i;
    }
    if (minIdx === -1) continue;
    // Emit bucket extrema in chronological order to preserve monotonic timestamps.
    if (minIdx === maxIdx) {
      out.push({ ...points[minIdx] });
    } else if (minIdx < maxIdx) {
      out.push({ ...points[minIdx] }, { ...points[maxIdx] });
    } else {
      out.push({ ...points[maxIdx] }, { ...points[minIdx] });
    }
  }
  out.push({ ...last });
  return out;
}

function computePhotoperiodDarkIntervals(
  startMs: number,
  endMs: number,
  photo: NonNullable<ClimateTargetsPayload["photoperiod"]>,
): ClimateTimeInterval[] {
  // Fail closed to continuous dark on non-finite hours_on, matching backend photoperiod.py.
  if (photo.mode === "continuous_dark" || !Number.isFinite(photo.hours_on) || photo.hours_on <= 0) {
    return [{ startMs, endMs }];
  }
  if (photo.mode === "continuous_light" || photo.hours_on >= 24) {
    return [];
  }
  if (!Number.isFinite(photo.lights_on_minutes)) {
    return [];
  }
  if (endMs - startMs > MAX_PHOTOPERIOD_SPAN_DAYS * DAY_MS) {
    return [];
  }

  const rawTz = photo.tz_offset_minutes;
  const tzOffsetMin =
    typeof rawTz === "number" && Number.isFinite(rawTz) && Math.abs(rawTz) <= MAX_TZ_OFFSET_MINUTES
      ? rawTz
      : 0;
  const tzOffsetMs = tzOffsetMin * 60_000;
  const onOffsetMs = (((photo.lights_on_minutes % 1440) + 1440) % 1440) * 60_000;
  const onDurationMs = photo.hours_on * 3_600_000;

  // Iterate local midnight anchors covering `[startMs - 1 day, endMs + 1 day]`.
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
      intervals.push({ startMs: normalizeZero(cs), endMs: normalizeZero(ce) });
    }
  }
  return intervals;
}

function mergeDarkIntervals(intervals: readonly ClimateTimeInterval[]): ClimateTimeInterval[] {
  if (intervals.length <= 1) return intervals.map((iv) => ({ ...iv }));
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
  if (
    !payload ||
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    Math.abs(startMs) > MAX_EPOCH_MS ||
    Math.abs(endMs) > MAX_EPOCH_MS ||
    endMs <= startMs
  ) {
    return [];
  }
  const safeStart = normalizeZero(startMs);
  const safeEnd = normalizeZero(endMs);

  if (Array.isArray(payload.dark_intervals)) {
    const clipped: ClimateTimeInterval[] = [];
    for (const pair of payload.dark_intervals) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const s = toEpochMs(pair[0]);
      const e = toEpochMs(pair[1]);
      if (s === null || e === null || e <= s) continue;
      const cs = Math.max(s, safeStart);
      const ce = Math.min(e, safeEnd);
      if (ce > cs) {
        clipped.push({ startMs: normalizeZero(cs), endMs: normalizeZero(ce) });
      }
    }
    // If window end advanced past server_now_utc, extend tail seamlessly via photoperiod schedule.
    if (payload.photoperiod && payload.server_now_utc) {
      const serverNowMs = toEpochMs(payload.server_now_utc);
      if (serverNowMs !== null && safeEnd > serverNowMs + 1000) {
        const tailStart = Math.max(safeStart, serverNowMs);
        clipped.push(...computePhotoperiodDarkIntervals(tailStart, safeEnd, payload.photoperiod));
      }
    }
    return mergeDarkIntervals(clipped);
  }

  const photo = payload.photoperiod;
  if (!photo) return [];
  return computePhotoperiodDarkIntervals(safeStart, safeEnd, photo);
}

/**
 * Partition `[startMs, endMs]` into alternating light & dark segments for day/night target bands.
 */
export function splitLightAndDarkSegments(
  startMs: number,
  endMs: number,
  darkIntervals: readonly ClimateTimeInterval[],
): LightDarkSegment[] {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
  const safeStart = normalizeZero(startMs);
  const safeEnd = normalizeZero(endMs);
  const sorted = darkIntervals
    .filter((d) => Number.isFinite(d.startMs) && Number.isFinite(d.endMs) && d.endMs > d.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const segs: LightDarkSegment[] = [];
  let cursor = safeStart;
  for (const d of sorted) {
    const ds = Math.max(d.startMs, cursor);
    const de = Math.min(d.endMs, safeEnd);
    if (de <= ds) continue;
    if (ds > cursor) {
      segs.push({ startMs: cursor, endMs: normalizeZero(ds), isDark: false });
    }
    segs.push({ startMs: normalizeZero(ds), endMs: normalizeZero(de), isDark: true });
    cursor = normalizeZero(de);
  }
  if (cursor < safeEnd) {
    segs.push({ startMs: cursor, endMs: safeEnd, isDark: false });
  }
  return segs;
}

/** Return true if `tsMs` falls inside any dark-period interval. */
export function isTimestampDark(
  tsMs: number,
  darkIntervals: readonly ClimateTimeInterval[],
): boolean {
  if (!Number.isFinite(tsMs)) return false;
  for (const iv of darkIntervals) {
    if (
      Number.isFinite(iv.startMs) &&
      Number.isFinite(iv.endMs) &&
      iv.endMs > iv.startMs &&
      tsMs >= iv.startMs &&
      tsMs <= iv.endMs
    ) {
      return true;
    }
  }
  return false;
}

// Caller (`computeYDomain`) guarantees a finite, strictly positive `rawStep`.
function niceStep(rawStep: number): number {
  const exp = Math.floor(Math.log10(rawStep));
  const pow = 10 ** exp;
  const frac = rawStep / pow;
  let nice = 10;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 5) nice = 5;
  return nice * pow;
}

function defaultYDomain(metric: ClimateChartMetric): YDomain {
  if (metric === "vpd") return { min: 0.4, max: 1.8, ticks: [0.4, 0.8, 1.2, 1.6] };
  if (metric === "temp") return { min: 18, max: 28, ticks: [18, 20, 22, 24, 26, 28] };
  return { min: 40, max: 80, ticks: [40, 50, 60, 70, 80] };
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
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  const include = (v: number | undefined): void => {
    if (typeof v !== "number" || !Number.isFinite(v)) return;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  };
  const includeSeries = (series: readonly ClimateChartPoint[]): void => {
    for (const pt of series) {
      include(pt.v);
      include(pt.min);
      include(pt.max);
    }
  };
  const includeBand = (band: NumberBand | null | undefined): void => {
    if (!isValidBand(band)) return;
    include(band[0]);
    include(band[1]);
  };

  includeSeries(points);
  if (extraSeries) {
    for (const s of extraSeries) {
      includeSeries(s);
    }
  }

  if (targets) {
    if (metric === "vpd") {
      includeBand(targets.vpd_kpa);
    } else if (metric === "temp") {
      includeBand(targets.day_temp_c);
      includeBand(targets.night_temp_c);
    } else {
      includeBand(targets.rh_pct);
      include(targets.hard_max_rh_pct);
    }
  }

  if (!Number.isFinite(lo) || !Number.isFinite(hi - lo)) {
    return defaultYDomain(metric);
  }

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
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !Number.isFinite(hi - lo) || !(hi > lo)) {
    return defaultYDomain(metric);
  }

  if (metric === "vpd") {
    lo = Math.max(0, lo);
    if (hi - lo < minSpan) hi = lo + minSpan;
  } else if (metric === "rh") {
    lo = Math.max(0, lo);
    hi = Math.min(100, hi);
    // Keep a usable span inside [0, 100] even when out-of-range readings clamp against an edge.
    if (hi - lo < minSpan) {
      if (lo >= 100 - minSpan) {
        lo = 100 - minSpan;
        hi = 100;
      } else {
        hi = Math.min(100, lo + minSpan);
      }
    }
  }

  const step = niceStep((hi - lo) / 4);
  const niceMin =
    metric === "vpd" || metric === "rh"
      ? Math.max(0, Math.floor(lo / step) * step)
      : Math.floor(lo / step) * step;
  const niceMax =
    metric === "rh" ? Math.min(100, Math.ceil(hi / step) * step) : Math.ceil(hi / step) * step;
  if (!Number.isFinite(niceMax - niceMin)) {
    return defaultYDomain(metric);
  }

  const ticks: number[] = [];
  const decimals = metric === "vpd" ? 2 : 1;
  // Step by integer index instead of repeated addition to avoid cumulative float drift.
  const stepCount = Math.round((niceMax - niceMin) / step);
  for (let i = 0; i <= stepCount; i++) {
    const rounded = Number((niceMin + i * step).toFixed(decimals));
    ticks.push(normalizeZero(rounded));
  }
  return {
    min: ticks[0],
    max: ticks[ticks.length - 1],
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
  if (points.length === 0 || !Number.isFinite(targetMs)) return null;
  if (targetMs < points[0].t) {
    return Number.isFinite(points[0].v) ? normalizeZero(points[0].v) : null;
  }
  if (targetMs >= points[points.length - 1].t) {
    const lastV = points[points.length - 1].v;
    return Number.isFinite(lastV) ? normalizeZero(lastV) : null;
  }
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (points[mid].t <= targetMs) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const v = points[lo].v;
  return Number.isFinite(v) ? normalizeZero(v) : null;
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
    if (!Number.isFinite(t)) continue;
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    let count = 0;
    for (let sIdx = 0; sIdx < nonEmpty.length; sIdx++) {
      const series = nonEmpty[sIdx];
      let c = cursors[sIdx];
      // Step backward as well as forward so non-monotonic reference timestamps stay accurate.
      while (c > 0 && series[c].t > t) {
        c -= 1;
      }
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
      out.push({ t: normalizeZero(t), min: normalizeZero(lo), max: normalizeZero(hi) });
    }
  }
  return out.length >= 2 && out.some((p) => p.max > p.min) ? out : [];
}

/** Binary search for the nearest point index to `targetMs`. */
export function findNearestPointIndex(
  points: readonly ClimateChartPoint[],
  targetMs: number,
): number {
  if (points.length === 0 || !Number.isFinite(targetMs)) return -1;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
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
  const band: NumberBand | null =
    metric === "vpd"
      ? targets.vpd_kpa
      : metric === "temp"
        ? isLightsOn
          ? targets.day_temp_c
          : targets.night_temp_c
        : targets.rh_pct;
  if (!isValidBand(band)) return "neutral";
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
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  meta: ClimateTargetsPayload | null,
): LiveMetricReading {
  const eid = meta?.entities?.[metric];
  if (eid && states && Object.hasOwn(states, eid)) {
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
  return {
    value: val !== null && Number.isFinite(val) ? normalizeZero(val) : null,
    unavailable: false,
  };
}

/** Compute observed `[min, max]` bounds across a downsampled or hourly-statistics series. */
export function computeSeriesBounds(points: readonly ClimateChartPoint[]): SeriesBounds | null {
  if (points.length === 0) return null;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  const include = (v: number | undefined): void => {
    if (typeof v !== "number" || !Number.isFinite(v)) return;
    if (v < min) min = v;
    if (v > max) max = v;
  };
  for (const pt of points) {
    include(pt.v);
    include(pt.min);
    include(pt.max);
  }
  if (!Number.isFinite(min)) return null;
  return { min: normalizeZero(min), max: normalizeZero(max) };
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
  if (!isValidBand(band)) return null;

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
    const dayBand = isValidBand(targets.day_temp_c) ? targets.day_temp_c : band;
    const nightBand = isValidBand(targets.night_temp_c) ? targets.night_temp_c : band;
    scaleMin = Math.min(dayBand[0], nightBand[0]) - 3.5;
    scaleMax = Math.max(dayBand[1], nightBand[1]) + 3.5;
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

  const rawSpan = scaleMax - scaleMin;
  if (!Number.isFinite(rawSpan) || rawSpan <= 0) return null;
  const span = Math.max(0.0001, rawSpan);
  const pctOf = (v: number): number => Math.max(0, Math.min(100, ((v - scaleMin) / span) * 100));

  const lowPct = pctOf(band[0]);
  const highPct = pctOf(band[1]);
  const widthPct = Math.min(100 - lowPct, Math.max(1.5, highPct - lowPct));

  const ceilingVal =
    metric === "rh" && Number.isFinite(targets.hard_max_rh_pct)
      ? normalizeZero(targets.hard_max_rh_pct)
      : null;
  const ceilingPct = ceilingVal !== null ? pctOf(ceilingVal) : null;
  const needlePct = hasLive ? pctOf(liveValue) : null;
  const status = classifyMetricStatus(liveValue, metric, targets, isLightsOn, isUnavailable);

  return {
    min: normalizeZero(scaleMin),
    max: normalizeZero(scaleMax),
    targetLow: normalizeZero(band[0]),
    targetHigh: normalizeZero(band[1]),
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
  const code = extractHaErrorCode(err)?.toLowerCase();
  if (code === "unknown_command") {
    return true;
  }
  const msg = extractHaErrorMessage(err, undefined, "en").toLowerCase();
  return (
    msg.includes("unknown command") || msg.includes("unknown_command") || msg.includes("recorder")
  );
}

/** Choose Y-axis tick decimals so fractional steps like `0.25` or `2.5` render accurately. */
export function resolveYTickDecimals(metric: ClimateChartMetric, ticks: readonly number[]): number {
  if (metric === "vpd") {
    const hasHundredth = ticks.some(
      (t) => Number.isFinite(t) && Math.abs(Math.round(t * 10) / 10 - t) > 1e-4,
    );
    return hasHundredth ? 2 : 1;
  }
  const hasFraction = ticks.some((t) => Number.isFinite(t) && Math.abs(Math.round(t) - t) > 1e-4);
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
  return formatPercent(value, 1, lang);
}

export function formatBandShort(
  band: NumberBand,
  metric: ClimateChartMetric,
  lang: string,
): string {
  if (!Number.isFinite(band[0]) || !Number.isFinite(band[1])) return "—";
  const [lo, hi] = band[0] <= band[1] ? [band[0], band[1]] : [band[1], band[0]];
  if (metric === "vpd") {
    return `${formatNum(lo, lang, 2)}–${formatNum(hi, lang, 2)} kPa`;
  }
  if (metric === "temp") {
    return `${formatNum(lo, lang, 1)}–${formatNum(hi, lang, 1)} °C`;
  }
  const suffix = isGermanLang(lang) ? "\u00a0%" : "%";
  return `${formatNum(lo, lang, 0)}–${formatNum(hi, lang, 0)}${suffix}`;
}

export function formatAxisTime(tsMs: number, range: ClimateChartRange, lang: string): string {
  if (range === "7d") {
    return formatDateTime(tsMs, { weekday: "short", day: "numeric" }, lang);
  }
  return formatDateTime(tsMs, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, lang);
}

export function formatTooltipTime(tsMs: number, range: ClimateChartRange, lang: string): string {
  if (range === "7d") {
    return formatDateTime(
      tsMs,
      {
        weekday: "short",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      },
      lang,
    );
  }
  return formatDateTime(tsMs, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, lang);
}

/** Format a compact 24-hour `HH:MM` clock string for chart event marker tooltip rows. */
export function formatEventClock(tsMs: number, lang: string): string {
  return formatDateTime(tsMs, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, lang);
}

function isActivityMarkerTone(raw: unknown): raw is ActivityMarkerTone {
  return raw === "critical" || raw === "warning" || raw === "info" || raw === "neutral";
}

function cleanOwnString(obj: Record<string, unknown>, key: string): string {
  const val = ownProp(obj, key);
  return typeof val === "string" ? val.trim() : "";
}

/**
 * Defensively parse a `kraut_control/activity_history` (`markers_only: true`) WS response,
 * silently returning `[]` for incompatible or malformed payloads.
 */
export function parseActivityChartMarkers(rawResult: unknown): ActivityChartMarkerPayload[] {
  if (!isPlainRecord(rawResult) || ownProp(rawResult, "found") !== true) return [];
  const rawMarkers = ownProp(rawResult, "markers");
  if (!Array.isArray(rawMarkers)) return [];

  const out: ActivityChartMarkerPayload[] = [];
  for (const item of rawMarkers) {
    if (!isPlainRecord(item)) continue;
    const rawTs = ownProp(item, "timestamp_utc");
    if (typeof rawTs !== "string") continue;
    const tsMs = toEpochMs(rawTs);
    if (tsMs === null) continue;
    const tone = ownProp(item, "tone");
    if (!isActivityMarkerTone(tone)) continue;
    const message = cleanOwnString(item, "message");
    if (!message) continue;
    const id = cleanOwnString(item, "id") || `${tsMs}|${tone}|${message}`;
    const priority = cleanOwnString(item, "priority");
    out.push({
      id,
      timestamp_utc: rawTs.trim(),
      tone,
      kind: cleanOwnString(item, "kind"),
      reason_key: cleanOwnString(item, "reason_key"),
      icon: cleanOwnString(item, "icon"),
      message,
      zone_name: cleanOwnString(item, "zone_name"),
      priority: priority || null,
    });
  }
  return out;
}
