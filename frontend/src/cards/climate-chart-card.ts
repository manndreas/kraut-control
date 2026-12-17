/**
 * Native Lit SVG Climate History Card (`custom:kraut-control-climate-chart-card`, W-06).
 *
 * Displays interactive 6h / 24h / 7d trend charts for Leaf VPD, Canopy Temperature,
 * and Canopy Humidity with:
 * - Metric tab pills displaying live values & target-range status dots,
 * - Shaded green ideal target band (split into day & night bands for Temperature),
 * - Subtle dark-period background shading aligned to the DST-safe photoperiod schedule,
 * - Dashed red mold / AKF humidity ceiling line,
 * - Compressed & uncompressed `history/history_during_period` support (6h / 24h)
 *   with peak-preserving min/max bucket downsampling,
 * - Long-term `recorder/statistics_during_period` support (7d) with min–max envelope,
 * - Interactive pointer/touch & keyboard crosshair tooltip,
 * - Graceful empty/unavailable state when HA's optional `recorder` integration is disabled.
 */

import { css, html, LitElement, nothing, svg, type TemplateResult } from "lit";

import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_TOKENS } from "../styles/tokens.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateTargetsBandConfig,
  ClimateTargetsPayload,
  ClimateTimeInterval,
  HomeAssistant,
  NumberBand,
} from "../types.ts";

export interface ClimateChartCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  default_metric?: ClimateChartMetric;
  default_range?: ClimateChartRange;
  show_header?: boolean;
  language?: string;
}

export interface YDomain {
  min: number;
  max: number;
  ticks: number[];
}

export type MetricStatus = "in_range" | "above" | "below" | "neutral";

export interface LightDarkSegment extends ClimateTimeInterval {
  isDark: boolean;
}

const PLOT_W = 400;
const PLOT_H = 160;
const MAX_DOWNSAMPLE_BUCKETS = 90;
const HISTORY_REFRESH_MS = 5 * 60 * 1000;
const RANGE_HOURS: Record<ClimateChartRange, number> = {
  "6h": 6,
  "24h": 24,
  "7d": 24 * 7,
};

const METRIC_COLORS: Record<ClimateChartMetric, string> = {
  vpd: "#0ea5e9",
  temp: "#f59e0b",
  rh: "#3b82f6",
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

function parseFiniteState(raw: unknown): number | null {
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
 */
export function parseHistorySeries(
  rawResult: unknown,
  entityId: string,
): ClimateChartPoint[] {
  if (!rawResult || typeof rawResult !== "object") return [];
  const rawList = (rawResult as Record<string, unknown>)[entityId];
  if (!Array.isArray(rawList)) return [];

  const points: ClimateChartPoint[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawVal = "s" in rec ? rec.s : rec.state;
    const val = parseFiniteState(rawVal);
    if (val === null) continue;
    const rawTs =
      rec.lu ?? rec.lc ?? rec.last_updated ?? rec.last_changed ?? null;
    const ts = toEpochMs(rawTs);
    if (ts === null) continue;
    points.push({ t: ts, v: val });
  }

  points.sort((a, b) => a.t - b.t);
  // Deduplicate identical timestamps (keep latest reading for same ms)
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
 * Parse HA `recorder/statistics_during_period` response for `entityId`.
 * Extracts `mean` (or fallback `state`) plus optional `min` and `max` envelope bounds.
 */
export function parseStatisticsSeries(
  rawResult: unknown,
  entityId: string,
): ClimateChartPoint[] {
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
  return points;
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
    const endIdx = Math.min(
      points.length - 1,
      1 + Math.floor((b + 1) * bucketSize),
    );
    if (startIdx >= endIdx) continue;
    let minIdx = startIdx;
    let maxIdx = startIdx;
    for (let i = startIdx + 1; i < endIdx; i++) {
      if (points[i].v < points[minIdx].v) minIdx = i;
      if (points[i].v > points[maxIdx].v) maxIdx = i;
    }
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

/** Resolve dark-period intervals within `[startMs, endMs]` (DST-safe from server payload, with pure fallback). */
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
    clipped.sort((a, b) => a.startMs - b.startMs);
    return clipped;
  }

  const photo = payload.photoperiod;
  if (!photo) return [];
  if (photo.mode === "continuous_dark" || photo.hours_on <= 0) {
    return [{ startMs, endMs }];
  }
  if (photo.mode === "continuous_light" || photo.hours_on >= 24) {
    return [];
  }

  const DAY_MS = 86_400_000;
  const tzOffsetMs = (photo.tz_offset_minutes ?? 0) * 60_000;
  const onOffsetMs =
    (((photo.lights_on_minutes % 1440) + 1440) % 1440) * 60_000;
  const onDurationMs = Math.max(0, Math.min(24, photo.hours_on)) * 3_600_000;

  // Iterate local midnight anchors covering `[startMs - 1 day, endMs + 1 day]`
  const firstLocalDayStart =
    Math.floor((startMs + tzOffsetMs) / DAY_MS) * DAY_MS - tzOffsetMs - DAY_MS;
  const intervals: ClimateTimeInterval[] = [];
  for (
    let dayStart = firstLocalDayStart;
    dayStart <= endMs + DAY_MS;
    dayStart += DAY_MS
  ) {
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

/** Partition `[startMs, endMs]` into alternating light & dark segments for day/night target bands. */
export function splitLightAndDarkSegments(
  startMs: number,
  endMs: number,
  darkIntervals: readonly ClimateTimeInterval[],
): LightDarkSegment[] {
  if (endMs <= startMs) return [];
  const segs: LightDarkSegment[] = [];
  let cursor = startMs;
  for (const d of darkIntervals) {
    const ds = Math.max(d.startMs, startMs);
    const de = Math.min(d.endMs, endMs);
    if (de <= ds) continue;
    if (ds > cursor) {
      segs.push({ startMs: cursor, endMs: ds, isDark: false });
    }
    segs.push({ startMs: ds, endMs: de, isDark: true });
    cursor = Math.max(cursor, de);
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

/** Compute clean Y-axis domain & ticks encompassing the series, target bands, and hard RH ceiling. */
export function computeYDomain(
  metric: ClimateChartMetric,
  points: readonly ClimateChartPoint[],
  targets?: ClimateTargetsBandConfig | null,
): YDomain {
  const vals: number[] = [];
  for (const pt of points) {
    vals.push(pt.v);
    if (pt.min !== undefined) vals.push(pt.min);
    if (pt.max !== undefined) vals.push(pt.max);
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
    metric === "rh"
      ? Math.min(100, Math.ceil(hi / step) * step)
      : Math.ceil(hi / step) * step;

  const ticks: number[] = [];
  const decimals = metric === "vpd" ? 2 : 1;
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

/** Classify a live value against the active target band (respecting day/night for temperature). */
export function classifyMetricStatus(
  value: number | null,
  metric: ClimateChartMetric,
  targets?: ClimateTargetsBandConfig | null,
  isLightsOn: boolean = true,
): MetricStatus {
  if (value === null || !Number.isFinite(value) || !targets) return "neutral";
  let band: NumberBand | null = null;
  if (metric === "vpd") band = targets.vpd_kpa;
  else if (metric === "temp") band = isLightsOn ? targets.day_temp_c : targets.night_temp_c;
  else if (metric === "rh") band = targets.rh_pct;
  if (!band) return "neutral";
  if (value < band[0]) return "below";
  if (value > band[1]) return "above";
  return "in_range";
}

/** Return true when a WS error indicates the optional HA `recorder` integration is absent. */
export function isRecorderUnavailableError(err: unknown): boolean {
  if (err && typeof err === "object") {
    const code = (err as Record<string, unknown>).code;
    if (code === "unknown_command") return true;
  }
  const msg = extractHaErrorMessage(err).toLowerCase();
  return (
    msg.includes("unknown command") ||
    msg.includes("unknown_command") ||
    msg.includes("recorder")
  );
}

function formatNum(value: number, lang: string, decimals: number): string {
  const fixed = value.toFixed(decimals);
  return lang.toLowerCase().startsWith("de") ? fixed.replace(".", ",") : fixed;
}

function formatMetricValue(
  value: number | null,
  metric: ClimateChartMetric,
  lang: string,
): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (metric === "vpd") return `${formatNum(value, lang, 2)} kPa`;
  if (metric === "temp") return `${formatNum(value, lang, 1)} °C`;
  return `${formatNum(value, lang, 0)} %`;
}

function formatBandShort(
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
  return `${formatNum(band[0], lang, 0)}–${formatNum(band[1], lang, 0)} %`;
}

function formatAxisTime(
  tsMs: number,
  range: ClimateChartRange,
  lang: string,
): string {
  const locale = lang.toLowerCase().startsWith("de") ? "de-DE" : "en-GB";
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
    hour12: false,
  }).format(dt);
}

function formatTooltipTime(
  tsMs: number,
  range: ClimateChartRange,
  lang: string,
): string {
  const locale = lang.toLowerCase().startsWith("de") ? "de-DE" : "en-GB";
  const dt = new Date(tsMs);
  if (range === "7d") {
    return new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(dt);
  }
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(dt);
}

export class KrautControlClimateChartCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    css`
      ha-card {
        padding: 12px 14px 14px;
        color: var(--primary-text-color);
      }
      .cc-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 10px;
      }
      .cc-title {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        color: var(--primary-text-color);
      }
      .cc-title ha-icon {
        --mdc-icon-size: 20px;
        color: var(--primary-color, #03a9f4);
      }
      .cc-tabs {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
        gap: 6px;
        margin-bottom: 10px;
      }
      .cc-tab {
        appearance: none;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        padding: 7px 10px;
        border-radius: var(--kc-radius-m, 10px);
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        color: var(--primary-text-color);
        font-family: inherit;
        cursor: pointer;
        text-align: left;
        transition: border-color 0.15s ease, background-color 0.15s ease;
      }
      .cc-tab:hover {
        background: var(--kc-hover-bg);
      }
      .cc-tab.is-active {
        border-color: var(--cc-accent, var(--primary-color, #03a9f4));
        background: color-mix(
          in srgb,
          var(--cc-accent, var(--primary-color, #03a9f4)) 12%,
          transparent
        );
      }
      .cc-tab-top {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: var(--kc-font-xs, 0.78rem);
        font-weight: 600;
        color: var(--secondary-text-color);
        line-height: 1.2;
      }
      .cc-tab.is-active .cc-tab-top {
        color: var(--primary-text-color);
      }
      .cc-tab-val {
        font-size: var(--kc-font-m, 0.875rem);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: var(--primary-text-color);
        line-height: 1.25;
      }
      .cc-status-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        display: inline-block;
        flex-shrink: 0;
        background: var(--secondary-text-color);
      }
      .cc-status-dot.is-in_range {
        background: #22c55e;
      }
      .cc-status-dot.is-above {
        background: #f59e0b;
      }
      .cc-status-dot.is-below {
        background: #3b82f6;
      }
      .cc-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px 10px;
        margin-bottom: 8px;
      }
      .cc-target-summary {
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        line-height: 1.3;
      }
      .cc-ranges {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px;
        border-radius: var(--kc-radius-pill, 999px);
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
      }
      .cc-range-btn {
        appearance: none;
        border: none;
        background: transparent;
        color: var(--secondary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-xs, 0.78rem);
        font-weight: 600;
        padding: 3px 9px;
        min-height: 26px;
        border-radius: var(--kc-radius-pill, 999px);
        cursor: pointer;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .cc-range-btn:hover {
        color: var(--primary-text-color);
      }
      .cc-range-btn.is-active {
        background: var(--primary-color, #03a9f4);
        color: #fff;
      }
      .cc-chart-shell {
        display: grid;
        grid-template-columns: 42px 1fr;
        grid-template-rows: 168px auto;
        column-gap: 6px;
        row-gap: 4px;
        align-items: stretch;
      }
      .cc-y-axis {
        position: relative;
        height: 168px;
        user-select: none;
      }
      .cc-y-tick {
        position: absolute;
        right: 0;
        transform: translateY(-50%);
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        line-height: 1;
        white-space: nowrap;
      }
      .cc-plot-wrap {
        position: relative;
        height: 168px;
        border-radius: var(--kc-radius-s, 6px);
        overflow: visible;
        touch-action: pan-y;
        cursor: crosshair;
      }
      .cc-plot-svg {
        display: block;
        width: 100%;
        height: 100%;
        border-radius: var(--kc-radius-s, 6px);
        background: color-mix(
          in srgb,
          var(--secondary-background-color, rgba(127, 127, 127, 0.08)) 65%,
          transparent
        );
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
        box-sizing: border-box;
      }
      .cc-x-axis {
        grid-column: 2;
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        user-select: none;
        padding: 0 2px;
      }
      .cc-dot-marker {
        position: absolute;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: var(--cc-accent, #0ea5e9);
        border: 2px solid var(--ha-card-background, var(--card-background-color, #fff));
        box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
        transform: translate(-50%, -50%);
        pointer-events: none;
        z-index: 3;
      }
      .cc-dot-marker.is-live {
        width: 7px;
        height: 7px;
        border-width: 1.5px;
      }
      .cc-tooltip {
        position: absolute;
        top: 6px;
        z-index: 5;
        pointer-events: none;
        min-width: 132px;
        max-width: 196px;
        padding: 7px 9px;
        border-radius: var(--kc-radius-s, 6px);
        background: var(--ha-card-background, var(--card-background-color, #1c1c1c));
        border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.4));
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
        font-size: var(--kc-font-xs, 0.78rem);
        line-height: 1.35;
        color: var(--primary-text-color);
      }
      .cc-tt-time {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        margin-bottom: 2px;
      }
      .cc-tt-val {
        font-size: var(--kc-font-m, 0.875rem);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .cc-tt-meta {
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .cc-legend {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 14px;
        margin-top: 8px;
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
      }
      .cc-leg-item {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .cc-swatch {
        width: 11px;
        height: 11px;
        border-radius: 3px;
        display: inline-block;
        flex-shrink: 0;
      }
      .cc-swatch.is-band {
        background: rgba(34, 197, 94, 0.24);
        border: 1px solid rgba(34, 197, 94, 0.65);
      }
      .cc-swatch.is-dark {
        background: rgba(99, 102, 241, 0.18);
        border: 1px solid rgba(99, 102, 241, 0.45);
      }
      .cc-swatch.is-minmax {
        background: color-mix(
          in srgb,
          var(--cc-accent, #0ea5e9) 24%,
          transparent
        );
        border: 1px solid
          color-mix(in srgb, var(--cc-accent, #0ea5e9) 55%, transparent);
      }
      .cc-swatch.is-ceil {
        width: 14px;
        height: 0;
        border-radius: 0;
        border-top: 2px dashed rgba(239, 68, 68, 0.85);
      }
      .cc-empty-box {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 14px 12px;
        border-radius: var(--kc-radius-m, 10px);
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        border: 1px dashed var(--kc-divider, rgba(127, 127, 127, 0.3));
        font-size: var(--kc-font-s, 0.8125rem);
        color: var(--secondary-text-color);
        line-height: 1.4;
      }
      .cc-empty-box ha-icon {
        --mdc-icon-size: 18px;
        flex-shrink: 0;
      }
      .cc-error {
        font-size: var(--kc-font-s, 0.8125rem);
        color: var(--error-color, #d9534f);
        margin-top: 6px;
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _meta: { state: true },
    _metric: { state: true },
    _range: { state: true },
    _series: { state: true },
    _windowStartMs: { state: true },
    _windowEndMs: { state: true },
    _loadingMeta: { state: true },
    _loadingSeries: { state: true },
    _recorderUnavailable: { state: true },
    _error: { state: true },
    _hoverIdx: { state: true },
    _liveTick: { state: true },
  };

  static getStubConfig(): ClimateChartCardConfig {
    return {
      type: "custom:kraut-control-climate-chart-card",
      default_metric: "vpd",
      default_range: "24h",
      show_header: true,
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastMetaKey = "";
  private _lastLiveKey = "";
  private _lastSeriesKey = "";
  private _metaSeq = 0;
  private _seriesSeq = 0;
  private _retryAfterMs = 0;
  private _metricChosenByUser = false;
  private _timerId: ReturnType<typeof setInterval> | null = null;

  declare private _config: ClimateChartCardConfig;
  declare private _meta: ClimateTargetsPayload | null;
  declare private _metric: ClimateChartMetric;
  declare private _range: ClimateChartRange;
  declare private _series: ClimateChartPoint[];
  declare private _windowStartMs: number;
  declare private _windowEndMs: number;
  declare private _loadingMeta: boolean;
  declare private _loadingSeries: boolean;
  declare private _recorderUnavailable: boolean;
  declare private _error: string | null;
  declare private _hoverIdx: number | null;
  declare private _liveTick: number;

  constructor() {
    super();
    this._config = {};
    this._meta = null;
    this._metric = "vpd";
    this._range = "24h";
    this._series = [];
    const now = Date.now();
    this._windowEndMs = now;
    this._windowStartMs = now - 24 * 3_600_000;
    this._loadingMeta = false;
    this._loadingSeries = false;
    this._recorderUnavailable = false;
    this._error = null;
    this._hoverIdx = null;
    this._liveTick = 0;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._timerId === null) {
      this._timerId = setInterval(() => {
        if (this._meta?.found) {
          void this._fetchSeries(true);
        }
      }, HISTORY_REFRESH_MS);
      const timerObj = this._timerId as unknown as { unref?: () => void };
      if (typeof timerObj?.unref === "function") {
        timerObj.unref();
      }
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
  }

  setConfig(config: ClimateChartCardConfig): void {
    this._config = config || {};
    if (
      this._config.default_metric === "vpd" ||
      this._config.default_metric === "temp" ||
      this._config.default_metric === "rh"
    ) {
      this._metric = this._config.default_metric;
      this._metricChosenByUser = false;
    }
    if (
      this._config.default_range === "6h" ||
      this._config.default_range === "24h" ||
      this._config.default_range === "7d"
    ) {
      this._range = this._config.default_range;
    }
    this._lastMetaKey = "";
    this._lastSeriesKey = "";
    this._retryAfterMs = 0;
    this._hoverIdx = null;
    if (this._hass) {
      void this._maybeRefreshMeta();
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (!hass) return;

    const liveKey = this._computeLiveKey();
    if (liveKey !== this._lastLiveKey) {
      this._lastLiveKey = liveKey;
      this._liveTick += 1;
    }
    void this._maybeRefreshMeta();
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 4;
  }

  getGridOptions(): { columns: number | string; rows: string } {
    return { columns: 12, rows: "auto" };
  }

  private _resolvedLang(): string {
    return (
      this._config.language ||
      this._hass?.locale?.language ||
      this._hass?.language ||
      "en"
    );
  }

  private _lbl(key: string, fallback: string): string {
    return this._meta?.labels?.[key] ?? fallback;
  }

  private _computeMetaKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const states = this._hass?.states;
    const phaseEid = this._meta?.entities?.phase || "";
    const statusEid = this._meta?.entities?.status || cfgEntity;
    const stPhase = phaseEid && states ? states[phaseEid]?.state ?? "" : "";
    const stLights =
      statusEid && states
        ? String(states[statusEid]?.attributes?.is_lights_on ?? "")
        : "";
    return `${lang}|${growbox}|${cfgEntity}|${stPhase}|${stLights}`;
  }

  private _computeLiveKey(): string {
    const states = this._hass?.states;
    const ents = this._meta?.entities;
    if (!states || !ents) return "";
    const v = ents.vpd ? states[ents.vpd]?.state ?? "" : "";
    const t = ents.temp ? states[ents.temp]?.state ?? "" : "";
    const r = ents.rh ? states[ents.rh]?.state ?? "" : "";
    return `${v}|${t}|${r}`;
  }

  private _availableMetrics(): ClimateChartMetric[] {
    const ents = this._meta?.entities;
    const list: ClimateChartMetric[] = [];
    if (ents?.vpd) list.push("vpd");
    if (ents?.temp) list.push("temp");
    if (ents?.rh) list.push("rh");
    return list;
  }

  private _liveValueFor(metric: ClimateChartMetric): number | null {
    const eid = this._meta?.entities?.[metric];
    if (eid && this._hass?.states?.[eid]) {
      const parsed = parseFiniteState(this._hass.states[eid]?.state);
      if (parsed !== null) return parsed;
    }
    const fallback = this._meta?.live;
    if (!fallback) return null;
    if (metric === "vpd") return fallback.vpd_kpa ?? null;
    if (metric === "temp") return fallback.temp_c ?? null;
    return fallback.rh_pct ?? null;
  }

  private async _maybeRefreshMeta(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextKey = this._computeMetaKey();
    if (
      nextKey === this._lastMetaKey &&
      (this._meta !== null ||
        this._loadingMeta ||
        Date.now() < this._retryAfterMs)
    ) {
      return;
    }
    this._lastMetaKey = nextKey;

    const seq = ++this._metaSeq;
    this._loadingMeta = true;
    this._error = null;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/climate_targets",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) wsMsg.growbox = this._config.growbox;
      if (this._config.entity) wsMsg.entity_id = this._config.entity;

      const payload = await this._hass.callWS<ClimateTargetsPayload>(wsMsg);
      if (seq !== this._metaSeq) return;
      this._meta = payload;
      this._retryAfterMs = 0;
      this._lastMetaKey = this._computeMetaKey();
      this._lastLiveKey = this._computeLiveKey();

      if (payload.found) {
        const avail = this._availableMetrics();
        if (avail.length > 0 && !avail.includes(this._metric)) {
          this._metric = avail[0];
        } else if (
          !this._metricChosenByUser &&
          !this._config.default_metric &&
          this._metric === "vpd" &&
          !payload.targets?.vpd_kpa &&
          avail.includes("temp")
        ) {
          // In drying/curing without a VPD target band, default to Temp
          this._metric = "temp";
        }
        await this._fetchSeries(false);
      }
    } catch (err) {
      if (seq !== this._metaSeq) return;
      this._error = extractHaErrorMessage(err);
      this._retryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._metaSeq) {
        this._loadingMeta = false;
      }
    }
  }

  private async _fetchSeries(force: boolean): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    if (!this._meta?.found) return;
    const entityId = this._meta.entities?.[this._metric];
    if (!entityId) {
      this._series = [];
      return;
    }

    const seriesKey = `${entityId}|${this._range}`;
    if (!force && seriesKey === this._lastSeriesKey && this._series.length > 0) {
      return;
    }
    this._lastSeriesKey = seriesKey;

    const seq = ++this._seriesSeq;
    this._loadingSeries = true;
    this._recorderUnavailable = false;
    this._error = null;
    this._hoverIdx = null;

    const nowMs = this._meta.server_now_utc
      ? (toEpochMs(this._meta.server_now_utc) ?? Date.now())
      : Date.now();
    // Anchor end to the fresher of server_now_utc or local clock so live appends stay right-aligned
    const endMs = Math.max(nowMs, Date.now());
    const startMs = endMs - RANGE_HOURS[this._range] * 3_600_000;
    this._windowStartMs = startMs;
    this._windowEndMs = endMs;

    try {
      let parsed: ClimateChartPoint[];
      if (this._range === "7d") {
        const res = await this._hass.callWS<Record<string, unknown>>({
          type: "recorder/statistics_during_period",
          start_time: new Date(startMs).toISOString(),
          end_time: new Date(endMs).toISOString(),
          statistic_ids: [entityId],
          period: "hour",
          types: ["mean", "min", "max", "state"],
        });
        if (seq !== this._seriesSeq) return;
        parsed = parseStatisticsSeries(res, entityId);
      } else {
        const res = await this._hass.callWS<Record<string, unknown>>({
          type: "history/history_during_period",
          start_time: new Date(startMs).toISOString(),
          end_time: new Date(endMs).toISOString(),
          entity_ids: [entityId],
          minimal_response: true,
          no_attributes: true,
          significant_changes_only: false,
        });
        if (seq !== this._seriesSeq) return;
        parsed = downsampleSeries(
          parseHistorySeries(res, entityId),
          MAX_DOWNSAMPLE_BUCKETS,
        );
      }
      this._series = parsed;
    } catch (err) {
      if (seq !== this._seriesSeq) return;
      this._series = [];
      if (isRecorderUnavailableError(err)) {
        this._recorderUnavailable = true;
      } else {
        this._error = extractHaErrorMessage(err);
      }
    } finally {
      if (seq === this._seriesSeq) {
        this._loadingSeries = false;
      }
    }
  }

  private _selectMetric(metric: ClimateChartMetric): void {
    if (this._metric === metric) return;
    this._metric = metric;
    this._metricChosenByUser = true;
    this._hoverIdx = null;
    void this._fetchSeries(false);
  }

  private _selectRange(range: ClimateChartRange): void {
    if (this._range === range) return;
    this._range = range;
    this._hoverIdx = null;
    void this._fetchSeries(false);
  }

  private _effectiveSeries(): ClimateChartPoint[] {
    const pts = [...this._series];
    const liveVal = this._liveValueFor(this._metric);
    if (liveVal !== null && pts.length > 0) {
      const lastPt = pts[pts.length - 1];
      const nowMs = Math.max(this._windowEndMs, lastPt.t);
      if (nowMs - lastPt.t > 15_000) {
        pts.push({ t: nowMs, v: liveVal });
      }
    }
    return pts;
  }

  private _handlePointer(ev: PointerEvent, points: ClimateChartPoint[]): void {
    if (points.length === 0) return;
    const el = ev.currentTarget as HTMLElement | null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const targetMs =
      this._windowStartMs + frac * (this._windowEndMs - this._windowStartMs);
    this._hoverIdx = findNearestPointIndex(points, targetMs);
  }

  private _handlePlotKeydown(
    ev: KeyboardEvent,
    points: ClimateChartPoint[],
  ): void {
    if (points.length === 0) return;
    if (ev.key === "Escape") {
      this._hoverIdx = null;
      return;
    }
    if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      this._hoverIdx =
        this._hoverIdx === null
          ? points.length - 1
          : Math.max(0, this._hoverIdx - 1);
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      this._hoverIdx =
        this._hoverIdx === null
          ? 0
          : Math.min(points.length - 1, this._hoverIdx + 1);
    }
  }

  private _renderTargetSummary(lang: string): string {
    const targets = this._meta?.targets;
    if (!targets) return "";
    const prefix = this._lbl("target_prefix", "Target");
    if (this._metric === "vpd") {
      if (!targets.vpd_kpa) return "";
      return `${prefix}: ${formatBandShort(targets.vpd_kpa, "vpd", lang)}`;
    }
    if (this._metric === "rh") {
      return `${prefix}: ${formatBandShort(targets.rh_pct, "rh", lang)}`;
    }
    const dayLbl = this._lbl("day_short", "Day");
    const nightLbl = this._lbl("night_short", "Night");
    const dayStr = formatBandShort(targets.day_temp_c, "temp", lang);
    const nightStr = formatBandShort(targets.night_temp_c, "temp", lang);
    if (dayStr === nightStr) {
      return `${prefix}: ${dayStr}`;
    }
    return `${dayLbl} ${dayStr} · ${nightLbl} ${nightStr}`;
  }

  private _renderChart(lang: string): TemplateResult {
    const meta = this._meta!;
    const points = this._effectiveSeries();
    const accent = METRIC_COLORS[this._metric];

    if (this._recorderUnavailable) {
      return html`
        <div class="cc-empty-box" data-state="recorder-unavailable">
          <ha-icon icon="mdi:database-off-outline"></ha-icon>
          <span>
            ${this._lbl(
              "recorder_unavailable",
              "History unavailable — enable the Home Assistant Recorder integration to display climate charts.",
            )}
          </span>
        </div>
      `;
    }

    if (this._loadingSeries && points.length === 0) {
      return html`
        <div class="cc-empty-box" data-state="loading">
          <ha-icon icon="mdi:chart-line"></ha-icon>
          <span>${this._lbl("loading", "Loading climate history…")}</span>
        </div>
      `;
    }

    if (points.length === 0) {
      return html`
        <div class="cc-empty-box" data-state="empty">
          <ha-icon icon="mdi:chart-timeline-variant"></ha-icon>
          <span>
            ${this._lbl(
              "no_history",
              "No history data yet — waiting for Recorder samples.",
            )}
          </span>
        </div>
      `;
    }

    const startMs = this._windowStartMs;
    const endMs = Math.max(this._windowEndMs, points[points.length - 1].t);
    const spanMs = Math.max(1, endMs - startMs);
    const domain = computeYDomain(this._metric, points, meta.targets);
    const ySpan = Math.max(0.0001, domain.max - domain.min);

    const xOf = (t: number): number =>
      Math.max(0, Math.min(PLOT_W, ((t - startMs) / spanMs) * PLOT_W));
    const yOf = (v: number): number =>
      Math.max(0, Math.min(PLOT_H, PLOT_H - ((v - domain.min) / ySpan) * PLOT_H));

    const darkIntervals = resolveDarkIntervals(startMs, endMs, meta);
    const lightDarkSegs = splitLightAndDarkSegments(startMs, endMs, darkIntervals);

    // Build target band rectangles (split day/night for temperature!)
    const targetRects: Array<{
      x: number;
      w: number;
      yTop: number;
      h: number;
      isNight: boolean;
    }> = [];
    const targets = meta.targets;
    if (targets) {
      if (this._metric === "temp") {
        for (const seg of lightDarkSegs) {
          const band = seg.isDark ? targets.night_temp_c : targets.day_temp_c;
          const x1 = xOf(seg.startMs);
          const x2 = xOf(seg.endMs);
          const yTop = yOf(band[1]);
          const yBot = yOf(band[0]);
          if (x2 > x1 && yBot > yTop) {
            targetRects.push({
              x: x1,
              w: x2 - x1,
              yTop,
              h: yBot - yTop,
              isNight: seg.isDark,
            });
          }
        }
      } else {
        const band =
          this._metric === "vpd" ? targets.vpd_kpa : targets.rh_pct;
        if (band) {
          const yTop = yOf(band[1]);
          const yBot = yOf(band[0]);
          if (yBot > yTop) {
            targetRects.push({
              x: 0,
              w: PLOT_W,
              yTop,
              h: yBot - yTop,
              isNight: false,
            });
          }
        }
      }
    }

    // Build SVG line, gradient area, and optional 7d min/max envelope
    const linePath = points
      .map(
        (pt, idx) =>
          `${idx === 0 ? "M" : "L"}${xOf(pt.t).toFixed(1)},${yOf(pt.v).toFixed(1)}`,
      )
      .join(" ");
    const firstX = xOf(points[0].t).toFixed(1);
    const lastPt = points[points.length - 1];
    const lastXNum = xOf(lastPt.t);
    const lastYNum = yOf(lastPt.v);
    const lastX = lastXNum.toFixed(1);
    const areaPath = `${linePath} L${lastX},${PLOT_H} L${firstX},${PLOT_H} Z`;

    const hasMinMax =
      this._range === "7d" &&
      points.some((pt) => pt.min !== undefined && pt.max !== undefined);
    let minMaxPath = "";
    if (hasMinMax) {
      const upper = points.map(
        (pt, idx) =>
          `${idx === 0 ? "M" : "L"}${xOf(pt.t).toFixed(1)},${yOf(pt.max ?? pt.v).toFixed(1)}`,
      );
      const lower = [...points]
        .reverse()
        .map(
          (pt) =>
            `L${xOf(pt.t).toFixed(1)},${yOf(pt.min ?? pt.v).toFixed(1)}`,
        );
      minMaxPath = `${upper.join(" ")} ${lower.join(" ")} Z`;
    }

    const hardMaxRh =
      this._metric === "rh" && targets ? targets.hard_max_rh_pct : null;
    const hardMaxY =
      hardMaxRh !== null && hardMaxRh >= domain.min && hardMaxRh <= domain.max
        ? yOf(hardMaxRh)
        : null;

    const hoverPt =
      this._hoverIdx !== null &&
      this._hoverIdx >= 0 &&
      this._hoverIdx < points.length
        ? points[this._hoverIdx]
        : null;
    const hoverX = hoverPt ? xOf(hoverPt.t) : 0;
    const hoverY = hoverPt ? yOf(hoverPt.v) : 0;
    const hoverDark = hoverPt ? isTimestampDark(hoverPt.t, darkIntervals) : false;
    const hoverTargetBand: NumberBand | null = !targets
      ? null
      : this._metric === "vpd"
        ? targets.vpd_kpa
        : this._metric === "rh"
          ? targets.rh_pct
          : hoverDark
            ? targets.night_temp_c
            : targets.day_temp_c;
    const tooltipOnLeft = hoverX > PLOT_W * 0.55;

    // 5 evenly spaced X-axis labels
    const xLabels: string[] = [];
    const xCount = 5;
    for (let i = 0; i < xCount; i++) {
      const ts = startMs + (spanMs * i) / (xCount - 1);
      xLabels.push(formatAxisTime(ts, this._range, lang));
    }

    const yDecimals = this._metric === "vpd" ? 1 : 0;
    const gradId = `cc-area-${this._metric}`;

    const showDayNightLegend =
      this._metric === "temp" &&
      targets &&
      (targets.day_temp_c[0] !== targets.night_temp_c[0] ||
        targets.day_temp_c[1] !== targets.night_temp_c[1]);

    return html`
      <div class="cc-chart-shell" style="--cc-accent:${accent}">
        <div class="cc-y-axis" aria-hidden="true">
          ${domain.ticks.map((tick) => {
            const topPct = ((domain.max - tick) / ySpan) * 100;
            return html`
              <span class="cc-y-tick" style="top:${topPct.toFixed(1)}%">
                ${formatNum(tick, lang, yDecimals)}
              </span>
            `;
          })}
        </div>

        <div
          class="cc-plot-wrap"
          tabindex="0"
          role="img"
          aria-label="${this._lbl(`tab_${this._metric}`, this._metric)} (${this._range})"
          @pointermove=${(e: PointerEvent) => this._handlePointer(e, points)}
          @pointerdown=${(e: PointerEvent) => this._handlePointer(e, points)}
          @pointerleave=${() => {
            this._hoverIdx = null;
          }}
          @pointercancel=${() => {
            this._hoverIdx = null;
          }}
          @keydown=${(e: KeyboardEvent) => this._handlePlotKeydown(e, points)}
        >
          <svg
            class="cc-plot-svg"
            viewBox="0 0 ${PLOT_W} ${PLOT_H}"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id=${gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color=${accent} stop-opacity="0.24" />
                <stop offset="100%" stop-color=${accent} stop-opacity="0.01" />
              </linearGradient>
            </defs>

            ${darkIntervals.map((iv) => {
              const x1 = xOf(iv.startMs);
              const x2 = xOf(iv.endMs);
              return svg`
                <rect
                  class="cc-dark-band"
                  x=${x1.toFixed(1)}
                  y="0"
                  width=${Math.max(0, x2 - x1).toFixed(1)}
                  height=${PLOT_H}
                  fill="rgba(99, 102, 241, 0.11)"
                />
              `;
            })}

            ${domain.ticks.map((tick) => {
              const y = yOf(tick);
              return svg`
                <line
                  x1="0"
                  y1=${y.toFixed(1)}
                  x2=${PLOT_W}
                  y2=${y.toFixed(1)}
                  stroke="rgba(127, 127, 127, 0.22)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `;
            })}

            ${targetRects.map(
              (r) => svg`
                <rect
                  class="cc-target-band ${r.isNight ? "is-night" : "is-day"}"
                  x=${r.x.toFixed(1)}
                  y=${r.yTop.toFixed(1)}
                  width=${r.w.toFixed(1)}
                  height=${r.h.toFixed(1)}
                  fill="rgba(34, 197, 94, 0.17)"
                />
                <line
                  x1=${r.x.toFixed(1)}
                  y1=${r.yTop.toFixed(1)}
                  x2=${(r.x + r.w).toFixed(1)}
                  y2=${r.yTop.toFixed(1)}
                  stroke="rgba(34, 197, 94, 0.55)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
                <line
                  x1=${r.x.toFixed(1)}
                  y1=${(r.yTop + r.h).toFixed(1)}
                  x2=${(r.x + r.w).toFixed(1)}
                  y2=${(r.yTop + r.h).toFixed(1)}
                  stroke="rgba(34, 197, 94, 0.55)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `,
            )}

            ${hardMaxY !== null
              ? svg`
                  <line
                    class="cc-hard-max-line"
                    x1="0"
                    y1=${hardMaxY.toFixed(1)}
                    x2=${PLOT_W}
                    y2=${hardMaxY.toFixed(1)}
                    stroke="rgba(239, 68, 68, 0.85)"
                    stroke-width="1.5"
                    stroke-dasharray="5 4"
                    vector-effect="non-scaling-stroke"
                  />
                `
              : nothing}

            ${minMaxPath
              ? svg`
                  <path
                    class="cc-minmax-area"
                    d=${minMaxPath}
                    fill=${accent}
                    fill-opacity="0.18"
                  />
                `
              : nothing}

            <path class="cc-area" d=${areaPath} fill="url(#${gradId})" />
            <path
              class="cc-line"
              d=${linePath}
              fill="none"
              stroke=${accent}
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
            />

            ${hoverPt
              ? svg`
                  <line
                    class="cc-crosshair"
                    x1=${hoverX.toFixed(1)}
                    y1="0"
                    x2=${hoverX.toFixed(1)}
                    y2=${PLOT_H}
                    stroke="var(--primary-text-color)"
                    stroke-opacity="0.45"
                    stroke-width="1"
                    stroke-dasharray="3 3"
                    vector-effect="non-scaling-stroke"
                  />
                `
              : nothing}
          </svg>

          ${hoverPt
            ? html`
                <span
                  class="cc-dot-marker is-hover"
                  style="left:${((hoverX / PLOT_W) * 100).toFixed(2)}%;top:${((hoverY / PLOT_H) * 100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
                <div
                  class="cc-tooltip"
                  style=${tooltipOnLeft ? "left: 8px;" : "right: 8px;"}
                >
                  <div class="cc-tt-time">
                    <span>${formatTooltipTime(hoverPt.t, this._range, lang)}</span>
                    <span>
                      ${hoverDark
                        ? `☾ ${this._lbl("tooltip_night", "Night")}`
                        : `☀ ${this._lbl("tooltip_day", "Day")}`}
                    </span>
                  </div>
                  <div class="cc-tt-val">
                    ${formatMetricValue(hoverPt.v, this._metric, lang)}
                  </div>
                  ${hoverPt.min !== undefined && hoverPt.max !== undefined
                    ? html`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_min_max", "Range")}:
                          ${formatMetricValue(hoverPt.min, this._metric, lang)} –
                          ${formatMetricValue(hoverPt.max, this._metric, lang)}
                        </div>
                      `
                    : nothing}
                  ${hoverTargetBand
                    ? html`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_target", "Target")}:
                          ${formatBandShort(hoverTargetBand, this._metric, lang)}
                        </div>
                      `
                    : nothing}
                </div>
              `
            : html`
                <span
                  class="cc-dot-marker is-live"
                  style="left:${((lastXNum / PLOT_W) * 100).toFixed(2)}%;top:${((lastYNum / PLOT_H) * 100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
              `}
        </div>

        <div class="cc-x-axis" aria-hidden="true">
          ${xLabels.map((lbl) => html`<span>${lbl}</span>`)}
        </div>
      </div>

      <div class="cc-legend" style="--cc-accent:${accent}">
        ${targetRects.length > 0
          ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-band"></span>
                <span>
                  ${showDayNightLegend
                    ? this._lbl(
                        "legend_day_night_band",
                        "Current target band (day / night)",
                      )
                    : this._lbl("legend_target_band", "Current target band")}
                </span>
              </span>
            `
          : nothing}
        ${darkIntervals.length > 0
          ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-dark"></span>
                <span>${this._lbl("legend_dark_period", "Dark period")}</span>
              </span>
            `
          : nothing}
        ${hardMaxY !== null
          ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-ceil"></span>
                <span>
                  ${targets?.akf_cap_active
                    ? this._lbl("legend_akf_max_rh", "Mold / AKF ceiling")
                    : this._lbl("legend_hard_max_rh", "Mold ceiling")}
                </span>
              </span>
            `
          : nothing}
        ${hasMinMax
          ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-minmax"></span>
                <span>${this._lbl("legend_min_max", "Min–Max range")}</span>
              </span>
            `
          : nothing}
      </div>
    `;
  }

  protected override render(): TemplateResult {
    // Reference `_liveTick` so live sensor state changes trigger tab readout updates
    void this._liveTick;
    const showHeader = this._config.show_header !== false;
    const lang = this._meta?.language || this._resolvedLang();

    if (!this._meta) {
      if (this._error) {
        return html`
          <ha-card>
            <div class="cc-error">${this._error}</div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:chart-line"></ha-icon>
            <span>${this._lbl("loading", "Loading climate history…")}</span>
          </div>
        </ha-card>
      `;
    }

    if (!this._meta.found) {
      return html`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:information-outline"></ha-icon>
            <span>${this._meta.empty_message || "No growbox found."}</span>
          </div>
        </ha-card>
      `;
    }

    const avail = this._availableMetrics();
    if (avail.length === 0) {
      return html`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:thermometer-off"></ha-icon>
            <span>
              ${this._lbl("no_sensors", "No canopy climate sensors configured.")}
            </span>
          </div>
        </ha-card>
      `;
    }

    const isLightsOn = this._meta.photoperiod?.is_lights_on ?? true;
    const targetSummary = this._renderTargetSummary(lang);

    return html`
      <ha-card>
        ${showHeader
          ? html`
              <div class="cc-head">
                <span class="cc-title">
                  <ha-icon icon="mdi:chart-bell-curve-cumulative"></ha-icon>
                  <span>${this._lbl("heading", "Climate history")}</span>
                </span>
              </div>
            `
          : nothing}

        <div class="cc-tabs" role="tablist">
          ${avail.map((m) => {
            const val = this._liveValueFor(m);
            const status = classifyMetricStatus(
              val,
              m,
              this._meta?.targets,
              isLightsOn,
            );
            const active = this._metric === m;
            const tabLabel = this._lbl(
              `tab_${m}`,
              m === "vpd" ? "Leaf VPD" : m === "temp" ? "Temp" : "RH",
            );
            return html`
              <button
                type="button"
                role="tab"
                class="cc-tab ${active ? "is-active" : ""}"
                style="--cc-accent:${METRIC_COLORS[m]}"
                aria-selected=${active ? "true" : "false"}
                data-metric=${m}
                @click=${() => this._selectMetric(m)}
              >
                <span class="cc-tab-top">
                  <span
                    class="cc-status-dot is-${status}"
                    title=${this._lbl(`status_${status}`, "")}
                  ></span>
                  <span>${tabLabel}</span>
                </span>
                <span class="cc-tab-val">
                  ${formatMetricValue(val, m, lang)}
                </span>
              </button>
            `;
          })}
        </div>

        <div class="cc-toolbar">
          <span class="cc-target-summary">${targetSummary}</span>
          <div class="cc-ranges" role="group">
            ${(["6h", "24h", "7d"] as const).map((r) => {
              const active = this._range === r;
              return html`
                <button
                  type="button"
                  class="cc-range-btn ${active ? "is-active" : ""}"
                  aria-pressed=${active ? "true" : "false"}
                  data-range=${r}
                  @click=${() => this._selectRange(r)}
                >
                  ${this._lbl(`range_${r}`, r)}
                </button>
              `;
            })}
          </div>
        </div>

        ${this._renderChart(lang)}
        ${this._error ? html`<div class="cc-error">${this._error}</div>` : nothing}
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-climate-chart-card", KrautControlClimateChartCard);
registerCustomCard({
  type: "kraut-control-climate-chart-card",
  name: "KrautControl Climate History",
  description:
    "Interactive Leaf VPD, Temperature, and Humidity trend chart with green target bands and dark-period shading.",
  preview: false,
  documentationURL:
    "https://github.com/hahn-andreas/kraut-control/blob/main/docs/DASHBOARD.md",
});
