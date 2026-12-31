/**
 * Pure SVG geometry, path generation, tick layout, and hover calculations for
 * `custom:kraut-control-climate-chart-card`.
 */

import type { HorizontalAxisTick } from "../../components/x_axis.ts";
import type { ActivityChartMarkerPayload, ActivityMarkerTone } from "../../generated/ws_types.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateProbeInfo,
  ClimateTargetsPayload,
  ClimateTimeInterval,
  NumberBand,
} from "../../types.ts";
import {
  computeControlSpreadBand,
  computeYDomain,
  formatAxisTime,
  formatNum,
  isTimestampDark,
  type LightDarkSegment,
  PLACEMENT_COLORS,
  PLACEMENT_DASH,
  PLOT_H,
  PLOT_W,
  type ProbeSpreadPoint,
  resolveDarkIntervals,
  resolveYTickDecimals,
  splitLightAndDarkSegments,
  toEpochMs,
  type YDomain,
} from "./series.ts";

const DEFAULT_PROBE_COLOR = "#9ca3af";
const PROBE_TAIL_EXTEND_THRESHOLD_MS = 15_000;
const MIN_Y_SPAN = 0.0001;
// 5.0% of PLOT_W (20 units) for single markers, 6.0% (24 units) once clustered so +N pills never overlap on 320px.
const SINGLE_MARKER_CLUSTER_DX = PLOT_W * 0.05;
const MULTI_MARKER_CLUSTER_DX = PLOT_W * 0.06;
const POINTER_MARKER_MATCH_FRAC = 0.03;

const TONE_SEVERITY: Readonly<Record<ActivityMarkerTone, number>> = Object.freeze({
  critical: 3,
  warning: 2,
  info: 1,
  neutral: 0,
});

export interface PlotActivityCluster {
  readonly x: number;
  readonly xPct: number;
  readonly t: number;
  readonly tone: ActivityMarkerTone;
  readonly count: number;
  readonly items: readonly ActivityChartMarkerPayload[];
}

export interface PlotTargetRect {
  x: number;
  w: number;
  yTop: number;
  h: number;
  isNight: boolean;
}

export interface PlotProbeEntry {
  probe: ClimateProbeInfo;
  pts: ClimateChartPoint[];
}

export interface PlotProbeLinePath {
  probe: ClimateProbeInfo;
  color: string;
  dash: string;
  d: string;
}

export type PlotXTick = HorizontalAxisTick;

export interface PlotHoverModel {
  pt: ClimateChartPoint;
  x: number;
  y: number;
  isDark: boolean;
  targetBand: NumberBand | null;
  tooltipOnLeft: boolean;
  matchedMarkers: readonly ActivityChartMarkerPayload[];
  activeClusterIdx: number | null;
}

export interface PlotScales {
  hasValid: boolean;
  hasValidX: boolean;
  hasValidY: boolean;
  startMs: number;
  endMs: number;
  spanMs: number;
  ySpan: number;
  xOf: (t: number) => number;
  yOf: (v: number) => number;
}

export interface ClimatePlotModel {
  domain: YDomain;
  ySpan: number;
  darkIntervals: ClimateTimeInterval[];
  targetRects: PlotTargetRect[];
  linePath: string;
  areaPath: string;
  lastXNum: number;
  lastYNum: number;
  hasMinMax: boolean;
  minMaxPath: string;
  controlSpreadPath: string;
  probeEntries: PlotProbeEntry[];
  probeLinePaths: PlotProbeLinePath[];
  hardMaxRh: number | null;
  hardMaxY: number | null;
  activityClusters: PlotActivityCluster[];
  hover: PlotHoverModel | null;
  xTicks: PlotXTick[];
  yTickLabels: string[];
  widestYTick: string;
  showDayNightLegend: boolean;
  xOf: (t: number) => number;
  yOf: (v: number) => number;
}

export interface BuildClimatePlotModelArgs {
  meta: ClimateTargetsPayload;
  points: readonly ClimateChartPoint[];
  /**
   * Optional contiguous valid segments split across `unavailable`/`unknown` outages
   * (e.g. from `parseHistorySegments`). When provided, paths break cleanly across gaps.
   */
  segments?: readonly (readonly ClimateChartPoint[])[];
  plotMetric: ClimateChartMetric;
  plotRange: ClimateChartRange;
  startMs: number;
  endMs: number;
  lang: string;
  plotProbes: readonly ClimateProbeInfo[];
  probeSeries: Readonly<Record<string, readonly ClimateChartPoint[]>>;
  /**
   * Optional per-probe contiguous valid segments keyed by `probe.entity_id`.
   * When present for a probe, its overlay path breaks cleanly across outages.
   */
  probeSegments?: Readonly<Record<string, readonly (readonly ClimateChartPoint[])[]>>;
  showSensors: boolean;
  isStale: boolean;
  hoverIdx: number | null;
  hoverViaKeyboard?: boolean;
  hoverPointerMs?: number | null;
  markers?: readonly ActivityChartMarkerPayload[];
  showEvents?: boolean;
}

interface FormattedCoord {
  x: string;
  y: string;
}

interface InternalProbeData {
  entry: PlotProbeEntry;
  segments: ClimateChartPoint[][];
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function isFinitePoint(pt: { t: number; v: number } | null | undefined): pt is {
  t: number;
  v: number;
} {
  return pt != null && Number.isFinite(pt.t) && Number.isFinite(pt.v);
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

function isValidTimeWindow(startMs: number, endMs: number): boolean {
  const span = endMs - startMs;
  return Number.isFinite(startMs) && Number.isFinite(endMs) && Number.isFinite(span) && span > 0;
}

function clampCoord(raw: number, max: number): number {
  if (!Number.isFinite(raw)) {
    return raw === Number.POSITIVE_INFINITY ? max : 0;
  }
  return normalizeZero(Math.max(0, Math.min(max, raw)));
}

function toFiniteCoord(value: number): number | null {
  return Number.isFinite(value) ? normalizeZero(value) : null;
}

function fmtCoord(value: number): string {
  const fixed = value.toFixed(1);
  return fixed === "-0.0" ? "0.0" : fixed;
}

/**
 * Create clamped, `-0`-safe X/Y SVG projection scales guarded against non-finite,
 * inverted, overflowing, or zero-span time windows and Y domains.
 */
export function createPlotScales(
  startMs: number,
  endMs: number,
  domainMin: number,
  domainMax: number,
): PlotScales {
  const hasValidX = isValidTimeWindow(startMs, endMs);
  const safeStart = hasValidX ? normalizeZero(startMs) : 0;
  const safeEnd = hasValidX ? normalizeZero(endMs) : 0;
  const spanMs = hasValidX ? safeEnd - safeStart : 1;

  const rawYSpan = domainMax - domainMin;
  const hasValidY =
    Number.isFinite(domainMin) &&
    Number.isFinite(domainMax) &&
    Number.isFinite(rawYSpan) &&
    rawYSpan > 0;
  const safeMin = hasValidY ? normalizeZero(domainMin) : 0;
  const ySpan = hasValidY ? Math.max(MIN_Y_SPAN, rawYSpan) : 1;

  const xOf = (t: number): number =>
    hasValidX ? clampCoord(((t - safeStart) / spanMs) * PLOT_W, PLOT_W) : 0;
  const yOf = (v: number): number =>
    hasValidY ? clampCoord(PLOT_H - ((v - safeMin) / ySpan) * PLOT_H, PLOT_H) : PLOT_H;

  return {
    hasValid: hasValidX && hasValidY,
    hasValidX,
    hasValidY,
    startMs: safeStart,
    endMs: safeEnd,
    spanMs,
    ySpan,
    xOf,
    yOf,
  };
}

function splitFiniteSegments<T extends { t: number; v: number }>(pts: readonly T[]): T[][] {
  const segments: T[][] = [];
  let current: T[] = [];
  for (const pt of pts) {
    if (isFinitePoint(pt)) {
      current.push(pt);
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    segments.push(current);
  }
  return segments;
}

function sanitizeSegments<T extends { t: number; v: number }>(
  segments: readonly (readonly T[])[],
): T[][] {
  const out: T[][] = [];
  for (const seg of segments) {
    if (!Array.isArray(seg) || seg.length === 0) continue;
    for (const clean of splitFiniteSegments(seg)) {
      out.push(clean);
    }
  }
  return out;
}

function collectCoordRuns(
  segments: readonly (readonly { t: number; v: number }[])[],
  xOf: (t: number) => number,
  yOf: (v: number) => number,
): FormattedCoord[][] {
  const runs: FormattedCoord[][] = [];
  for (const seg of segments) {
    if (!Array.isArray(seg) || seg.length === 0) continue;
    let current: FormattedCoord[] = [];
    for (const pt of seg) {
      const finitePt = isFinitePoint(pt);
      const x = finitePt ? toFiniteCoord(xOf(pt.t)) : null;
      const y = finitePt ? toFiniteCoord(yOf(pt.v)) : null;
      if (x === null || y === null) {
        if (current.length > 0) {
          runs.push(current);
          current = [];
        }
        continue;
      }
      current.push({ x: fmtCoord(x), y: fmtCoord(y) });
    }
    if (current.length > 0) {
      runs.push(current);
    }
  }
  return runs;
}

/**
 * Build an SVG path `d` string with disjoint `M...` subpaths across segments so
 * polylines break cleanly across `unavailable`/`unknown` sensor outages.
 */
export function buildSegmentedPolylinePath(
  segments: readonly (readonly { t: number; v: number }[])[],
  xOf: (t: number) => number,
  yOf: (v: number) => number,
): string {
  const subpaths: string[] = [];
  for (const run of collectCoordRuns(segments, xOf, yOf)) {
    if (run.length === 1) {
      // Zero-length L lets stroke-linecap="round" paint an isolated sample instead of vanishing.
      subpaths.push(`M${run[0].x},${run[0].y} L${run[0].x},${run[0].y}`);
    } else {
      subpaths.push(run.map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x},${c.y}`).join(" "));
    }
  }
  return subpaths.join(" ");
}

/**
 * Build a closed SVG area-fill `d` string with disjoint `M...Z` subpaths so
 * shaded fills never bridge across `unavailable`/`unknown` sensor outages.
 */
export function buildSegmentedAreaPath(
  segments: readonly (readonly { t: number; v: number }[])[],
  xOf: (t: number) => number,
  yOf: (v: number) => number,
  baselineY: number = PLOT_H,
): string {
  const safeBaseline = toFiniteCoord(baselineY);
  if (safeBaseline === null) return "";
  const baseStr = fmtCoord(safeBaseline);
  const subpaths: string[] = [];
  for (const run of collectCoordRuns(segments, xOf, yOf)) {
    if (run.length < 2) continue;
    const top = run.map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
    subpaths.push(`${top} L${run[run.length - 1].x},${baseStr} L${run[0].x},${baseStr} Z`);
  }
  return subpaths.join(" ");
}

function buildEnvelopePath<T extends { t: number }>(
  segments: readonly (readonly T[])[],
  xOf: (t: number) => number,
  yOf: (v: number) => number,
  getBounds: (pt: T) => readonly [number, number],
): string {
  const subpaths: string[] = [];
  for (const seg of segments) {
    if (seg.length < 2) continue;
    const upper = seg.map((pt, idx) => {
      const [, hi] = getBounds(pt);
      return `${idx === 0 ? "M" : "L"}${fmtCoord(xOf(pt.t))},${fmtCoord(yOf(hi))}`;
    });
    const lower: string[] = [];
    for (let i = seg.length - 1; i >= 0; i--) {
      const [lo] = getBounds(seg[i]);
      lower.push(`L${fmtCoord(xOf(seg[i].t))},${fmtCoord(yOf(lo))}`);
    }
    subpaths.push(`${upper.join(" ")} ${lower.join(" ")} Z`);
  }
  return subpaths.join(" ");
}

function resolvePointMinMax(pt: ClimateChartPoint): readonly [number, number] {
  const loRaw = typeof pt.min === "number" && Number.isFinite(pt.min) ? pt.min : pt.v;
  const hiRaw = typeof pt.max === "number" && Number.isFinite(pt.max) ? pt.max : pt.v;
  return loRaw <= hiRaw ? [loRaw, hiRaw] : [hiRaw, loRaw];
}

function readOwnProbePoints(
  probeSeries: Readonly<Record<string, readonly ClimateChartPoint[]>> | null | undefined,
  entityId: string,
): readonly ClimateChartPoint[] {
  if (!probeSeries || typeof probeSeries !== "object" || !Object.hasOwn(probeSeries, entityId)) {
    return [];
  }
  const raw = probeSeries[entityId];
  return Array.isArray(raw) ? raw : [];
}

function readOwnProbeSegments(
  probeSegments:
    | Readonly<Record<string, readonly (readonly ClimateChartPoint[])[]>>
    | null
    | undefined,
  entityId: string,
): readonly (readonly ClimateChartPoint[])[] | null {
  if (
    !probeSegments ||
    typeof probeSegments !== "object" ||
    !Object.hasOwn(probeSegments, entityId)
  ) {
    return null;
  }
  const raw = probeSegments[entityId];
  return Array.isArray(raw) ? raw : null;
}

function resolvePlacementColor(placement: string): string {
  return Object.hasOwn(PLACEMENT_COLORS, placement)
    ? PLACEMENT_COLORS[placement as keyof typeof PLACEMENT_COLORS]
    : DEFAULT_PROBE_COLOR;
}

function resolvePlacementDash(placement: string): string {
  return Object.hasOwn(PLACEMENT_DASH, placement)
    ? PLACEMENT_DASH[placement as keyof typeof PLACEMENT_DASH]
    : "";
}

function buildProbeData(
  plotProbes: readonly ClimateProbeInfo[],
  probeSeries: Readonly<Record<string, readonly ClimateChartPoint[]>>,
  probeSegments: Readonly<Record<string, readonly (readonly ClimateChartPoint[])[]>> | undefined,
  endMs: number,
  canExtendTail: boolean,
): InternalProbeData[] {
  if (plotProbes.length < 2) return [];
  const safeEnd = normalizeZero(endMs);
  const results: InternalProbeData[] = [];
  for (const probe of plotProbes) {
    const rawSegs = readOwnProbeSegments(probeSegments, probe.entity_id);
    const cleanSegs =
      rawSegs !== null
        ? sanitizeSegments(rawSegs)
        : splitFiniteSegments(readOwnProbePoints(probeSeries, probe.entity_id));
    if (cleanSegs.length === 0) continue;
    const lastSeg = cleanSegs[cleanSegs.length - 1];
    const last = lastSeg[lastSeg.length - 1];
    // Extend available probes to endMs so overlay lines stay right-aligned with the fused curve.
    if (canExtendTail && !probe.unavailable && safeEnd - last.t > PROBE_TAIL_EXTEND_THRESHOLD_MS) {
      const tailVal =
        typeof probe.value === "number" && Number.isFinite(probe.value) ? probe.value : last.v;
      lastSeg.push({ t: safeEnd, v: normalizeZero(tailVal) });
    }
    results.push({
      entry: { probe, pts: cleanSegs.flat() },
      segments: cleanSegs,
    });
  }
  return results;
}

function resolveTargetBand(
  plotMetric: ClimateChartMetric,
  targets: NonNullable<ClimateTargetsPayload["targets"]>,
  isDark: boolean,
): NumberBand | null {
  const band =
    plotMetric === "vpd"
      ? targets.vpd_kpa
      : plotMetric === "rh"
        ? targets.rh_pct
        : isDark
          ? targets.night_temp_c
          : targets.day_temp_c;
  return isValidBand(band) ? band : null;
}

function buildTargetRects(
  plotMetric: ClimateChartMetric,
  targets: ClimateTargetsPayload["targets"],
  lightDarkSegs: readonly LightDarkSegment[],
  xOf: (t: number) => number,
  yOf: (v: number) => number,
): PlotTargetRect[] {
  if (!targets) return [];
  const rects: PlotTargetRect[] = [];
  if (plotMetric === "temp") {
    for (const seg of lightDarkSegs) {
      const band = resolveTargetBand("temp", targets, seg.isDark);
      if (!band) continue;
      const x1 = xOf(seg.startMs);
      const x2 = xOf(seg.endMs);
      const yTop = yOf(band[1]);
      const yBot = yOf(band[0]);
      if (x2 > x1 && yBot > yTop) {
        rects.push({ x: x1, w: x2 - x1, yTop, h: yBot - yTop, isNight: seg.isDark });
      }
    }
    return rects;
  }
  const band = resolveTargetBand(plotMetric, targets, false);
  if (!band) return rects;
  const yTop = yOf(band[1]);
  const yBot = yOf(band[0]);
  if (yBot > yTop) {
    rects.push({ x: 0, w: PLOT_W, yTop, h: yBot - yTop, isNight: false });
  }
  return rects;
}

function toneSeverity(tone: ActivityMarkerTone): number {
  return Object.hasOwn(TONE_SEVERITY, tone) ? TONE_SEVERITY[tone] : 0;
}

interface PositionedMarker {
  readonly marker: ActivityChartMarkerPayload;
  readonly t: number;
  readonly x: number;
}

/**
 * Filter, sort, and cluster activity event markers within `[startMs, endMs]`.
 * Merges adjacent markers within 5.0% of `PLOT_W` (6.0% once clustered) and clamps
 * HTML overlay `xPct` to `[2, 98]` so edge pins never clip horizontally.
 */
export function clusterChartActivityMarkers(
  markers: readonly ActivityChartMarkerPayload[],
  opts: {
    readonly startMs: number;
    readonly endMs: number;
    readonly xOf: (t: number) => number;
  },
): PlotActivityCluster[] {
  if (
    !Array.isArray(markers) ||
    markers.length === 0 ||
    !isValidTimeWindow(opts.startMs, opts.endMs)
  ) {
    return [];
  }
  const safeStart = normalizeZero(opts.startMs);
  const safeEnd = normalizeZero(opts.endMs);
  const positioned: PositionedMarker[] = [];
  for (const marker of markers) {
    if (!marker || typeof marker.timestamp_utc !== "string") continue;
    const t = toEpochMs(marker.timestamp_utc);
    if (t === null || t < safeStart || t > safeEnd) continue;
    const x = toFiniteCoord(opts.xOf(t));
    if (x === null) continue;
    positioned.push({ marker, t, x: clampCoord(x, PLOT_W) });
  }
  if (positioned.length === 0) return [];

  positioned.sort((a, b) => a.t - b.t || toneSeverity(b.marker.tone) - toneSeverity(a.marker.tone));

  interface RawGroup {
    entries: PositionedMarker[];
    sumX: number;
    sumT: number;
  }

  const groups: RawGroup[] = [];
  for (const entry of positioned) {
    const prev = groups.length > 0 ? groups[groups.length - 1] : null;
    if (prev !== null) {
      const centerX = prev.sumX / prev.entries.length;
      const threshold =
        prev.entries.length >= 2 ? MULTI_MARKER_CLUSTER_DX : SINGLE_MARKER_CLUSTER_DX;
      if (entry.x - centerX <= threshold) {
        prev.entries.push(entry);
        prev.sumX += entry.x;
        prev.sumT += entry.t;
        continue;
      }
    }
    groups.push({ entries: [entry], sumX: entry.x, sumT: entry.t });
  }

  return groups.map((group) => {
    const count = group.entries.length;
    const avgX = clampCoord(group.sumX / count, PLOT_W);
    const avgT = normalizeZero(Math.round(group.sumT / count));
    const xPct = normalizeZero(Math.max(2, Math.min(98, (avgX / PLOT_W) * 100)));
    let topTone: ActivityMarkerTone = "neutral";
    let topRank = -1;
    for (const entry of group.entries) {
      const rank = toneSeverity(entry.marker.tone);
      if (rank > topRank) {
        topRank = rank;
        topTone = entry.marker.tone;
      }
    }
    const sortedItems = [...group.entries]
      .sort((a, b) => toneSeverity(b.marker.tone) - toneSeverity(a.marker.tone) || b.t - a.t)
      .map((entry) => entry.marker);
    return {
      x: avgX,
      xPct,
      t: avgT,
      tone: topTone,
      count,
      items: sortedItems,
    };
  });
}

function matchHoverClusters(
  clusters: readonly PlotActivityCluster[],
  points: readonly ClimateChartPoint[],
  hoverIdx: number,
  hoverPt: { readonly t: number },
  startMs: number,
  endMs: number,
  spanMs: number,
  hoverViaKeyboard: boolean,
  hoverPointerMs: number | null,
): {
  readonly matchedMarkers: readonly ActivityChartMarkerPayload[];
  readonly activeClusterIdx: number | null;
} {
  if (clusters.length === 0) {
    return { matchedMarkers: [], activeClusterIdx: null };
  }

  const matchedIndices: number[] = [];
  let refMs = hoverPt.t;

  if (hoverViaKeyboard) {
    let prevT: number | null = null;
    for (let i = hoverIdx - 1; i >= 0; i -= 1) {
      if (isFinitePoint(points[i])) {
        prevT = points[i].t;
        break;
      }
    }
    let nextT: number | null = null;
    for (let i = hoverIdx + 1; i < points.length; i += 1) {
      if (isFinitePoint(points[i])) {
        nextT = points[i].t;
        break;
      }
    }
    const loMs = prevT !== null ? Math.max(startMs, (prevT + hoverPt.t) / 2) : startMs;
    const hiMs = nextT !== null ? Math.min(endMs, (hoverPt.t + nextT) / 2) : endMs;
    for (let idx = 0; idx < clusters.length; idx += 1) {
      const ct = clusters[idx].t;
      if (ct >= loMs && ct <= hiMs) {
        matchedIndices.push(idx);
      }
    }
  } else {
    refMs =
      typeof hoverPointerMs === "number" && Number.isFinite(hoverPointerMs)
        ? hoverPointerMs
        : hoverPt.t;
    const toleranceMs = spanMs * POINTER_MARKER_MATCH_FRAC;
    for (let idx = 0; idx < clusters.length; idx += 1) {
      if (Math.abs(clusters[idx].t - refMs) <= toleranceMs) {
        matchedIndices.push(idx);
      }
    }
  }

  if (matchedIndices.length === 0) {
    return { matchedMarkers: [], activeClusterIdx: null };
  }

  let activeClusterIdx = matchedIndices[0];
  let bestDist = Math.abs(clusters[activeClusterIdx].t - refMs);
  for (let i = 1; i < matchedIndices.length; i += 1) {
    const idx = matchedIndices[i];
    const dist = Math.abs(clusters[idx].t - refMs);
    if (dist < bestDist) {
      bestDist = dist;
      activeClusterIdx = idx;
    }
  }

  if (matchedIndices.length === 1) {
    return {
      matchedMarkers: clusters[activeClusterIdx].items,
      activeClusterIdx,
    };
  }

  const combined = matchedIndices.flatMap((idx) => clusters[idx].items);
  combined.sort((a, b) => {
    const sevDiff = toneSeverity(b.tone) - toneSeverity(a.tone);
    if (sevDiff !== 0) return sevDiff;
    return (toEpochMs(b.timestamp_utc) ?? 0) - (toEpochMs(a.timestamp_utc) ?? 0);
  });
  return { matchedMarkers: combined, activeClusterIdx };
}

function buildHoverModel(
  points: readonly ClimateChartPoint[],
  hoverIdx: number | null,
  isStale: boolean,
  plotMetric: ClimateChartMetric,
  targets: ClimateTargetsPayload["targets"],
  darkIntervals: readonly ClimateTimeInterval[],
  activityClusters: readonly PlotActivityCluster[],
  scales: PlotScales,
  hoverViaKeyboard: boolean,
  hoverPointerMs: number | null,
): PlotHoverModel | null {
  if (
    isStale ||
    hoverIdx === null ||
    !Number.isInteger(hoverIdx) ||
    hoverIdx < 0 ||
    hoverIdx >= points.length
  ) {
    return null;
  }
  const hoverPt = points[hoverIdx];
  if (!isFinitePoint(hoverPt)) return null;
  const hoverX = scales.xOf(hoverPt.t);
  const hoverY = scales.yOf(hoverPt.v);
  const isDark = isTimestampDark(hoverPt.t, darkIntervals);
  const { matchedMarkers, activeClusterIdx } = matchHoverClusters(
    activityClusters,
    points,
    hoverIdx,
    hoverPt,
    scales.startMs,
    scales.endMs,
    scales.spanMs,
    hoverViaKeyboard,
    hoverPointerMs,
  );
  const refX =
    !hoverViaKeyboard && hoverPointerMs !== null && Number.isFinite(hoverPointerMs)
      ? scales.xOf(hoverPointerMs)
      : activeClusterIdx !== null
        ? activityClusters[activeClusterIdx].x
        : hoverX;
  return {
    pt: hoverPt,
    x: hoverX,
    y: hoverY,
    isDark,
    targetBand: targets ? resolveTargetBand(plotMetric, targets, isDark) : null,
    tooltipOnLeft: refX > PLOT_W * 0.55,
    matchedMarkers,
    activeClusterIdx,
  };
}

function buildXTicks(
  startMs: number,
  endMs: number,
  spanMs: number,
  plotRange: ClimateChartRange,
  lang: string,
): PlotXTick[] {
  const xTicks: PlotXTick[] = [];
  const xCount = 5;
  for (let i = 0; i < xCount; i++) {
    const pct = (i / (xCount - 1)) * 100;
    // Pin the final tick to endMs so float division never drifts a minute early.
    const ts = i === xCount - 1 ? endMs : startMs + (spanMs / (xCount - 1)) * i;
    const align = i === 0 ? "start" : i === xCount - 1 ? "end" : "mid";
    xTicks.push({ pct, label: formatAxisTime(ts, plotRange, lang), align });
  }
  return xTicks;
}

/** Compute the complete SVG path, tick, band, and hover model for the climate plot. */
export function buildClimatePlotModel(args: BuildClimatePlotModelArgs): ClimatePlotModel {
  const {
    meta,
    points,
    segments,
    plotMetric,
    plotRange,
    startMs,
    endMs,
    lang,
    plotProbes,
    probeSeries,
    probeSegments,
    showSensors,
    isStale,
    hoverIdx,
    hoverViaKeyboard = false,
    hoverPointerMs = null,
    markers,
    showEvents = true,
  } = args;

  const plotSegments =
    segments !== undefined ? sanitizeSegments(segments) : splitFiniteSegments(points);
  // Feed only sanitized plotted points into domain scaling so corrupt/null samples cannot skew or crash it.
  const domainPrimaryPoints = plotSegments.flat();

  const hasValidWindow = isValidTimeWindow(startMs, endMs);
  const probeData = buildProbeData(plotProbes, probeSeries, probeSegments, endMs, hasValidWindow);
  const probeEntries = probeData.map((item) => item.entry);
  const controlProbeSeries = probeEntries
    .filter((entry) => entry.probe.is_control)
    .map((entry) => entry.pts);
  const extraDomainSeries =
    showSensors && probeEntries.length > 0
      ? probeEntries.map((entry) => entry.pts)
      : controlProbeSeries.length >= 2
        ? controlProbeSeries
        : undefined;

  const domain = computeYDomain(plotMetric, domainPrimaryPoints, meta.targets, extraDomainSeries);
  const scales = createPlotScales(startMs, endMs, domain.min, domain.max);
  const { xOf, yOf, ySpan } = scales;

  const darkIntervals = scales.hasValid
    ? resolveDarkIntervals(scales.startMs, scales.endMs, meta)
    : [];
  const lightDarkSegs = scales.hasValid
    ? splitLightAndDarkSegments(scales.startMs, scales.endMs, darkIntervals)
    : [];

  const targets = meta.targets;
  // Temp targets differ between day and night, so split bands along dark intervals.
  const targetRects = scales.hasValid
    ? buildTargetRects(plotMetric, targets, lightDarkSegs, xOf, yOf)
    : [];

  const linePath = scales.hasValid ? buildSegmentedPolylinePath(plotSegments, xOf, yOf) : "";
  const areaPath = scales.hasValid ? buildSegmentedAreaPath(plotSegments, xOf, yOf) : "";

  let lastXNum = 0;
  let lastYNum = PLOT_H;
  if (scales.hasValid && plotSegments.length > 0) {
    const lastSeg = plotSegments[plotSegments.length - 1];
    const lastPt = lastSeg[lastSeg.length - 1];
    lastXNum = xOf(lastPt.t);
    lastYNum = yOf(lastPt.v);
  }

  const hasFiniteMinMax =
    plotRange === "7d" &&
    plotSegments.some((seg) =>
      seg.some(
        (pt) =>
          typeof pt.min === "number" &&
          Number.isFinite(pt.min) &&
          typeof pt.max === "number" &&
          Number.isFinite(pt.max),
      ),
    );
  const minMaxPath =
    scales.hasValid && hasFiniteMinMax
      ? buildEnvelopePath(plotSegments, xOf, yOf, resolvePointMinMax)
      : "";
  const hasMinMax = minMaxPath.length > 0;

  const spreadSegments: ProbeSpreadPoint[][] =
    scales.hasValid && controlProbeSeries.length >= 2
      ? plotSegments
          .map((seg) => computeControlSpreadBand(seg, controlProbeSeries))
          .filter((band) => band.length >= 2)
      : [];
  const controlSpreadPath =
    spreadSegments.length > 0
      ? buildEnvelopePath(spreadSegments, xOf, yOf, (pt) => [pt.min, pt.max])
      : "";

  const probeLinePaths: PlotProbeLinePath[] =
    scales.hasValid && showSensors && probeData.length > 0
      ? probeData.map((item) => ({
          probe: item.entry.probe,
          color: resolvePlacementColor(item.entry.probe.placement),
          dash: resolvePlacementDash(item.entry.probe.placement),
          d: buildSegmentedPolylinePath(item.segments, xOf, yOf),
        }))
      : [];

  const rawHardMaxRh = plotMetric === "rh" && targets ? targets.hard_max_rh_pct : null;
  const hardMaxRh =
    typeof rawHardMaxRh === "number" && Number.isFinite(rawHardMaxRh)
      ? normalizeZero(rawHardMaxRh)
      : null;
  const hardMaxY =
    scales.hasValid && hardMaxRh !== null && hardMaxRh >= domain.min && hardMaxRh <= domain.max
      ? yOf(hardMaxRh)
      : null;

  const activityClusters =
    scales.hasValid && showEvents && markers && markers.length > 0
      ? clusterChartActivityMarkers(markers, {
          startMs: scales.startMs,
          endMs: scales.endMs,
          xOf,
        })
      : [];

  const hover = scales.hasValid
    ? buildHoverModel(
        points,
        hoverIdx,
        isStale,
        plotMetric,
        targets,
        darkIntervals,
        activityClusters,
        scales,
        hoverViaKeyboard,
        hoverPointerMs,
      )
    : null;

  const xTicks = scales.hasValid
    ? buildXTicks(scales.startMs, scales.endMs, scales.spanMs, plotRange, lang)
    : [];

  const yDecimals = resolveYTickDecimals(plotMetric, domain.ticks);
  const yTickLabels = domain.ticks.map((tick) => formatNum(tick, lang, yDecimals));
  const widestYTick = yTickLabels.reduce((a, b) => (b.length > a.length ? b : a), "");

  const showDayNightLegend = Boolean(
    plotMetric === "temp" &&
      targets &&
      isValidBand(targets.day_temp_c) &&
      isValidBand(targets.night_temp_c) &&
      (targets.day_temp_c[0] !== targets.night_temp_c[0] ||
        targets.day_temp_c[1] !== targets.night_temp_c[1]),
  );

  return {
    domain,
    ySpan,
    darkIntervals,
    targetRects,
    linePath,
    areaPath,
    lastXNum,
    lastYNum,
    hasMinMax,
    minMaxPath,
    controlSpreadPath,
    probeEntries,
    probeLinePaths,
    hardMaxRh,
    hardMaxY,
    activityClusters,
    hover,
    xTicks,
    yTickLabels,
    widestYTick,
    showDayNightLegend,
    xOf,
    yOf,
  };
}
