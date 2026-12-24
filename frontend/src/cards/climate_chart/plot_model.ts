/**
 * Pure SVG geometry, path generation, tick layout, and hover calculations for
 * `custom:kraut-control-climate-chart-card`.
 */

import type { HorizontalAxisTick } from "../../components/x_axis.ts";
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
  PLACEMENT_COLORS,
  PLACEMENT_DASH,
  PLOT_H,
  PLOT_W,
  resolveDarkIntervals,
  resolveYTickDecimals,
  splitLightAndDarkSegments,
  type YDomain,
} from "./series.ts";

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
  plotMetric: ClimateChartMetric;
  plotRange: ClimateChartRange;
  startMs: number;
  endMs: number;
  lang: string;
  plotProbes: readonly ClimateProbeInfo[];
  probeSeries: Readonly<Record<string, ClimateChartPoint[]>>;
  showSensors: boolean;
  isStale: boolean;
  hoverIdx: number | null;
}

function buildPolylinePath(
  pts: readonly { t: number; v: number }[],
  xOf: (t: number) => number,
  yOf: (v: number) => number,
): string {
  return pts
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${xOf(pt.t).toFixed(1)},${yOf(pt.v).toFixed(1)}`)
    .join(" ");
}

function buildEnvelopePath<T extends { t: number }>(
  pts: readonly T[],
  xOf: (t: number) => number,
  yOf: (v: number) => number,
  getMin: (pt: T) => number,
  getMax: (pt: T) => number,
): string {
  const upper = pts.map(
    (pt, idx) => `${idx === 0 ? "M" : "L"}${xOf(pt.t).toFixed(1)},${yOf(getMax(pt)).toFixed(1)}`,
  );
  const lower = [...pts]
    .reverse()
    .map((pt) => `L${xOf(pt.t).toFixed(1)},${yOf(getMin(pt)).toFixed(1)}`);
  return `${upper.join(" ")} ${lower.join(" ")} Z`;
}

/** Compute the complete SVG path, tick, band, and hover model for the climate plot. */
export function buildClimatePlotModel(args: BuildClimatePlotModelArgs): ClimatePlotModel {
  const {
    meta,
    points,
    plotMetric,
    plotRange,
    startMs,
    endMs,
    lang,
    plotProbes,
    probeSeries,
    showSensors,
    isStale,
    hoverIdx,
  } = args;

  const spanMs = Math.max(1, endMs - startMs);
  const probeEntries: PlotProbeEntry[] =
    plotProbes.length >= 2
      ? plotProbes
          .map((probe) => {
            const rawPts = probeSeries[probe.entity_id] ?? [];
            if (rawPts.length === 0) return { probe, pts: rawPts };
            const pts = [...rawPts];
            const last = pts[pts.length - 1];
            // Extend available probes to endMs so overlay lines stay right-aligned with the fused curve.
            if (!probe.unavailable && endMs - last.t > 15_000) {
              const tailVal =
                typeof probe.value === "number" && Number.isFinite(probe.value)
                  ? probe.value
                  : last.v;
              pts.push({ t: endMs, v: tailVal });
            }
            return { probe, pts };
          })
          .filter((entry) => entry.pts.length > 0)
      : [];
  const controlProbeSeries = probeEntries
    .filter((entry) => entry.probe.is_control)
    .map((entry) => entry.pts);
  const extraDomainSeries =
    showSensors && probeEntries.length > 0
      ? probeEntries.map((entry) => entry.pts)
      : controlProbeSeries.length >= 2
        ? controlProbeSeries
        : undefined;

  const domain = computeYDomain(plotMetric, points, meta.targets, extraDomainSeries);
  const ySpan = Math.max(0.0001, domain.max - domain.min);

  const xOf = (t: number): number =>
    Math.max(0, Math.min(PLOT_W, ((t - startMs) / spanMs) * PLOT_W));
  const yOf = (v: number): number =>
    Math.max(0, Math.min(PLOT_H, PLOT_H - ((v - domain.min) / ySpan) * PLOT_H));

  const darkIntervals = resolveDarkIntervals(startMs, endMs, meta);
  const lightDarkSegs = splitLightAndDarkSegments(startMs, endMs, darkIntervals);

  // Temp targets differ between day and night, so split bands along dark intervals.
  const targetRects: PlotTargetRect[] = [];
  const targets = meta.targets;
  if (targets) {
    if (plotMetric === "temp") {
      for (const seg of lightDarkSegs) {
        const band = seg.isDark ? targets.night_temp_c : targets.day_temp_c;
        if (!band) continue;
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
      const band = plotMetric === "vpd" ? targets.vpd_kpa : targets.rh_pct;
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

  const linePath = buildPolylinePath(points, xOf, yOf);
  const firstX = xOf(points[0].t).toFixed(1);
  const lastPt = points[points.length - 1];
  const lastXNum = xOf(lastPt.t);
  const lastYNum = yOf(lastPt.v);
  const lastX = lastXNum.toFixed(1);
  const areaPath = `${linePath} L${lastX},${PLOT_H} L${firstX},${PLOT_H} Z`;

  const hasMinMax =
    plotRange === "7d" && points.some((pt) => pt.min !== undefined && pt.max !== undefined);
  const minMaxPath = hasMinMax
    ? buildEnvelopePath(
        points,
        xOf,
        yOf,
        (pt) => pt.min ?? pt.v,
        (pt) => pt.max ?? pt.v,
      )
    : "";

  const spreadBandPts =
    controlProbeSeries.length >= 2 ? computeControlSpreadBand(points, controlProbeSeries) : [];
  const controlSpreadPath =
    spreadBandPts.length >= 2
      ? buildEnvelopePath(
          spreadBandPts,
          xOf,
          yOf,
          (pt) => pt.min,
          (pt) => pt.max,
        )
      : "";

  const probeLinePaths: PlotProbeLinePath[] =
    showSensors && probeEntries.length > 0
      ? probeEntries.map((entry) => ({
          probe: entry.probe,
          color: PLACEMENT_COLORS[entry.probe.placement] ?? "#9ca3af",
          dash: PLACEMENT_DASH[entry.probe.placement] ?? "",
          d: buildPolylinePath(entry.pts, xOf, yOf),
        }))
      : [];

  const hardMaxRh = plotMetric === "rh" && targets ? targets.hard_max_rh_pct : null;
  const hardMaxY =
    hardMaxRh !== null && hardMaxRh >= domain.min && hardMaxRh <= domain.max
      ? yOf(hardMaxRh)
      : null;

  const hoverPt =
    !isStale && hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length
      ? points[hoverIdx]
      : null;
  let hover: PlotHoverModel | null = null;
  if (hoverPt) {
    const hoverX = xOf(hoverPt.t);
    const hoverY = yOf(hoverPt.v);
    const isDark = isTimestampDark(hoverPt.t, darkIntervals);
    const targetBand: NumberBand | null = !targets
      ? null
      : plotMetric === "vpd"
        ? targets.vpd_kpa
        : plotMetric === "rh"
          ? targets.rh_pct
          : isDark
            ? targets.night_temp_c
            : targets.day_temp_c;
    hover = {
      pt: hoverPt,
      x: hoverX,
      y: hoverY,
      isDark,
      targetBand,
      tooltipOnLeft: hoverX > PLOT_W * 0.55,
    };
  }

  const xTicks: PlotXTick[] = [];
  const xCount = 5;
  for (let i = 0; i < xCount; i++) {
    const pct = (i / (xCount - 1)) * 100;
    const ts = startMs + (spanMs * i) / (xCount - 1);
    const align = i === 0 ? "start" : i === xCount - 1 ? "end" : "mid";
    xTicks.push({ pct, label: formatAxisTime(ts, plotRange, lang), align });
  }

  const yDecimals = resolveYTickDecimals(plotMetric, domain.ticks);
  const yTickLabels = domain.ticks.map((tick) => formatNum(tick, lang, yDecimals));
  const widestYTick = yTickLabels.reduce((a, b) => (b.length > a.length ? b : a), "");

  const showDayNightLegend = Boolean(
    plotMetric === "temp" &&
      targets &&
      targets.day_temp_c &&
      targets.night_temp_c &&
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
    hover,
    xTicks,
    yTickLabels,
    widestYTick,
    showDayNightLegend,
    xOf,
    yOf,
  };
}
