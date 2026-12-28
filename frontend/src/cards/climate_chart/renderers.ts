/**
 * Stateless Lit template renderers for `custom:kraut-control-climate-chart-card`:
 * - Horizontal target bullet-gauge
 * - SVG trend plot, pixel-aligned HTML axes, and interactive crosshair tooltip
 * - Divider-separated legend, stratification chip, and multi-probe color key
 */

import { html, nothing, svg, type TemplateResult } from "lit";

import {
  type BulletGaugeZone,
  renderBulletGauge as renderSharedBulletGauge,
} from "../../components/bullet_gauge.ts";
import { renderHorizontalAxis } from "../../components/x_axis.ts";
import type { ClimateChartI18nKey } from "../../generated/i18n/climate_chart.ts";
import { formatPercent } from "../../shared/format.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateProbeInfo,
  ClimateTargetsPayload,
} from "../../types.ts";
import { renderCardEmptyState, renderCardErrorBox } from "../shared.ts";
import {
  buildClimatePlotModel,
  type ClimatePlotModel,
  type PlotHoverModel,
  type PlotProbeEntry,
} from "./plot_model.ts";
import {
  computeBulletGauge,
  formatBandShort,
  formatMetricValue,
  formatNum,
  formatTooltipTime,
  type LiveMetricReading,
  METRIC_COLORS,
  type MetricStatus,
  PLACEMENT_COLORS,
  PLOT_H,
  PLOT_W,
  sampleSeriesAtTimestamp,
} from "./series.ts";

const _DEFAULT_ACCENT_COLOR = "#0ea5e9";
const _DEFAULT_PROBE_COLOR = "#9ca3af";

// Keep a null-prototype frozen table so untrusted metric keys cannot resolve Object.prototype properties.
const _METRIC_TAB_KEYS: Readonly<Record<ClimateChartMetric, ClimateChartI18nKey>> = Object.freeze(
  Object.assign(Object.create(null) as Record<ClimateChartMetric, ClimateChartI18nKey>, {
    vpd: "tab_vpd",
    temp: "tab_temp",
    rh: "tab_rh",
  } as const satisfies Readonly<Record<ClimateChartMetric, ClimateChartI18nKey>>),
);

export type ClimateChartLabelFn = (
  key: ClimateChartI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface BulletGaugeRenderArgs {
  metric: ClimateChartMetric;
  metricLabel?: string;
  lang: string;
  isLightsOn: boolean;
  reading: LiveMetricReading;
  targets: ClimateTargetsPayload["targets"];
  lbl: ClimateChartLabelFn;
  statusLabelFor: (status: MetricStatus) => string;
}

export interface ClimatePlotStageRenderArgs {
  meta: ClimateTargetsPayload;
  lang: string;
  activeMetric: ClimateChartMetric;
  plotMetric: ClimateChartMetric;
  plotRange: ClimateChartRange;
  points: ClimateChartPoint[];
  /**
   * Optional contiguous valid segments split across `unavailable`/`unknown` outages
   * (e.g. from `parseHistorySegments`). Forwarded to `buildClimatePlotModel`.
   */
  segments?: readonly (readonly ClimateChartPoint[])[];
  startMs: number;
  endMs: number;
  plotProbes: readonly ClimateProbeInfo[];
  probeSeries: Readonly<Record<string, readonly ClimateChartPoint[]>>;
  /**
   * Optional per-probe contiguous valid segments keyed by `probe.entity_id`.
   * Forwarded to `buildClimatePlotModel`.
   */
  probeSegments?: Readonly<Record<string, readonly (readonly ClimateChartPoint[])[]>>;
  showSensors: boolean;
  loadingSeries: boolean;
  recorderUnavailable: boolean;
  seriesError: string | null;
  hoverIdx: number | null;
  hoverViaKeyboard: boolean;
  chartAriaLabel: string;
  lbl: ClimateChartLabelFn;
  onRetry: () => void;
  onPointer: (ev: PointerEvent, points: ClimateChartPoint[]) => void;
  onKeydown: (ev: KeyboardEvent, points: ClimateChartPoint[]) => void;
  onClearHover: () => void;
  onToggleSensors: () => void;
}

interface HoverProbeRow {
  readonly color: string;
  readonly label: string;
  readonly valueText: string;
}

function _toFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value === 0 ? 0 : value;
}

/** Clamp a percentage offset to `[0, 100]` while rejecting `NaN`, `±Infinity`, and `-0`. */
export function clampPlotPercent(value: number): number {
  if (!Number.isFinite(value)) return value === Number.POSITIVE_INFINITY ? 100 : 0;
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return value;
}

/** Format an SVG coordinate with 1 decimal place while guarding `NaN`, `±Infinity`, and `-0`. */
export function formatSvgCoord(value: number): string {
  if (!Number.isFinite(value)) return "0.0";
  const fixed = value.toFixed(1);
  return fixed === "-0.0" ? "0.0" : fixed;
}

function _resolveMetricTabKey(metric: ClimateChartMetric): ClimateChartI18nKey {
  return Object.hasOwn(_METRIC_TAB_KEYS, metric) ? _METRIC_TAB_KEYS[metric] : "tab_vpd";
}

function _resolveMetricColor(metric: ClimateChartMetric): string {
  return Object.hasOwn(METRIC_COLORS, metric) ? METRIC_COLORS[metric] : _DEFAULT_ACCENT_COLOR;
}

function _resolveMetricIdSuffix(metric: ClimateChartMetric): ClimateChartMetric {
  return Object.hasOwn(METRIC_COLORS, metric) ? metric : "vpd";
}

function _resolvePlacementColor(placement: string): string {
  return Object.hasOwn(PLACEMENT_COLORS, placement)
    ? PLACEMENT_COLORS[placement as keyof typeof PLACEMENT_COLORS]
    : _DEFAULT_PROBE_COLOR;
}

function _placementModifierClass(placement: string): string {
  return Object.hasOwn(PLACEMENT_COLORS, placement) ? `is-${placement}` : "";
}

function _clampDotPos(pctX: number, pctY: number): string {
  const x = clampPlotPercent(pctX).toFixed(2);
  const y = clampPlotPercent(pctY).toFixed(2);
  // Keep physical left/top because the underlying SVG plot coordinates are always left-to-right.
  return `left:clamp(6px, ${x}%, calc(100% - 6px));top:clamp(6px, ${y}%, calc(100% - 6px));`;
}

function _resolveEffectivePoints(
  points: ClimateChartPoint[],
  segments?: readonly (readonly ClimateChartPoint[])[],
): ClimateChartPoint[] {
  if (points.length > 0 || !segments) return points;
  const flattened: ClimateChartPoint[] = [];
  for (const seg of segments) {
    if (!Array.isArray(seg)) continue;
    for (const pt of seg) {
      flattened.push(pt);
    }
  }
  return flattened;
}

function _resolveHoverMinMax(pt: ClimateChartPoint): readonly [number, number] | null {
  const min = _toFiniteNumber(pt.min);
  const max = _toFiniteNumber(pt.max);
  if (min === null || max === null) return null;
  return min <= max ? [min, max] : [max, min];
}

function _collectDuplicatePlacements(entries: readonly PlotProbeEntry[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const entry of entries) {
    const placement = entry.probe.placement;
    if (seen.has(placement)) {
      duplicates.add(placement);
    } else {
      seen.add(placement);
    }
  }
  return duplicates;
}

function _buildHoverProbeRows(
  probeEntries: readonly PlotProbeEntry[],
  duplicatePlacements: ReadonlySet<string>,
  timestampMs: number,
  plotMetric: ClimateChartMetric,
  lang: string,
): HoverProbeRow[] {
  return probeEntries.map((entry) => {
    const value = sampleSeriesAtTimestamp(entry.pts, timestampMs);
    const placementLabel = entry.probe.placement_label.trim();
    const label =
      duplicatePlacements.has(entry.probe.placement) || !placementLabel
        ? entry.probe.name
        : placementLabel;
    return {
      color: _resolvePlacementColor(entry.probe.placement),
      label,
      valueText: formatMetricValue(value, plotMetric, lang),
    };
  });
}

/** Render the horizontal target-band bullet gauge (or a reserved placeholder slot). */
export function renderBulletGauge(args: BulletGaugeRenderArgs): TemplateResult {
  const { metric, metricLabel, lang, isLightsOn, reading, targets, lbl, statusLabelFor } = args;
  const bullet = computeBulletGauge(
    metric,
    reading.value,
    targets,
    isLightsOn,
    reading.unavailable,
  );
  // Reserve the 14px + 14px bullet slot even when a metric has no target band to prevent layout shift.
  if (!bullet) {
    return html`<div class="cc-bullet is-placeholder" aria-hidden="true"></div>`;
  }

  const metricName = metricLabel?.trim() || lbl(_resolveMetricTabKey(metric));
  const valText = reading.unavailable
    ? lbl("unavailable_short")
    : formatMetricValue(reading.value, metric, lang);
  const statusText = statusLabelFor(bullet.status).trim();
  const valueSummary = statusText ? `${valText} (${statusText})` : valText;
  const bandText = formatBandShort([bullet.targetLow, bullet.targetHigh], metric, lang);
  const ariaText = lbl("aria_bullet", {
    metric: metricName,
    value: valueSummary,
    target: bandText,
  });

  const ceilingPct = bullet.ceilingPct;
  const highEndPct = ceilingPct !== null ? Math.max(bullet.highPct, ceilingPct) : 100;
  const highWidthPct = Math.max(0, highEndPct - bullet.highPct);

  const zones: BulletGaugeZone[] = [
    { leftPct: 0, widthPct: bullet.lowPct, className: "cc-bullet-zone is-low" },
    { leftPct: bullet.highPct, widthPct: highWidthPct, className: "cc-bullet-zone is-high" },
  ];
  if (ceilingPct !== null) {
    zones.push({
      leftPct: highEndPct,
      widthPct: Math.max(0, 100 - highEndPct),
      className: "cc-bullet-zone is-danger",
    });
  }

  return renderSharedBulletGauge({
    wrapperClass: "cc-bullet",
    wrapperStyle: `--cc-accent:${_resolveMetricColor(metric)}`,
    ariaLabel: ariaText,
    zones,
    band: { leftPct: bullet.lowPct, widthPct: bullet.widthPct },
    ticks:
      ceilingPct !== null
        ? [{ leftPct: ceilingPct, className: "cc-bullet-ceil-tick", insideTrack: true }]
        : undefined,
    needlePct: bullet.needlePct,
    needleClass: `cc-bullet-needle is-${bullet.status}`,
  });
}

function _renderStratificationChip(
  meta: ClimateTargetsPayload,
  activeMetric: ClimateChartMetric,
  lang: string,
  lbl: ClimateChartLabelFn,
): TemplateResult | typeof nothing {
  const strat = meta.stratification;
  if (!strat) return nothing;
  const tempDelta = _toFiniteNumber(strat.temp_delta_c);
  const rhDelta = _toFiniteNumber(strat.rh_delta_pct);
  const chipLabel =
    rhDelta !== null && (activeMetric === "rh" || tempDelta === null)
      ? lbl("stratification_rh_chip", {
          delta: formatPercent(Math.abs(rhDelta), 0, lang),
        })
      : tempDelta !== null
        ? lbl("stratification_chip", {
            delta: `${formatNum(Math.abs(tempDelta), lang, 1)} °C`,
          })
        : null;
  if (chipLabel === null) return nothing;

  const detailParts: string[] = [];
  const tempTop = _toFiniteNumber(strat.temp_top_c);
  const tempBottom = _toFiniteNumber(strat.temp_bottom_c);
  if (tempDelta !== null && tempTop !== null && tempBottom !== null) {
    detailParts.push(
      lbl("stratification_top_bottom", {
        top: formatMetricValue(tempTop, "temp", lang),
        bottom: formatMetricValue(tempBottom, "temp", lang),
      }),
    );
  }
  const rhTop = _toFiniteNumber(strat.rh_top_pct);
  const rhBottom = _toFiniteNumber(strat.rh_bottom_pct);
  if (rhDelta !== null && rhTop !== null && rhBottom !== null) {
    detailParts.push(
      lbl("stratification_top_bottom", {
        top: formatMetricValue(rhTop, "rh", lang),
        bottom: formatMetricValue(rhBottom, "rh", lang),
      }),
    );
  }

  const tipText = lbl("stratification_tip", {
    detail: detailParts.join(" · ") || chipLabel,
  });
  const isStratified = strat.is_stratified === true;
  return html`
    <span
      class=${isStratified ? "kc-chip cc-strat-chip is-warn" : "kc-chip cc-strat-chip"}
      data-stratified=${isStratified ? "true" : "false"}
    >
      <ha-icon icon="mdi:swap-vertical" aria-hidden="true"></ha-icon>
      <span>${chipLabel}</span>
      <kc-tooltip .text=${tipText} .label=${chipLabel}></kc-tooltip>
    </span>
  `;
}

function _hasAnyProbeMeta(meta: ClimateTargetsPayload): boolean {
  const strat = meta.stratification;
  if (
    strat &&
    (_toFiniteNumber(strat.temp_delta_c) !== null || _toFiniteNumber(strat.rh_delta_pct) !== null)
  ) {
    return true;
  }
  const probes = meta.probes;
  if (!Array.isArray(probes) || probes.length < 2) return false;
  let tempCount = 0;
  let rhCount = 0;
  for (const probe of probes) {
    if (probe.metric === "temp") tempCount += 1;
    else if (probe.metric === "rh") rhCount += 1;
    if (tempCount >= 2 || rhCount >= 2) return true;
  }
  return false;
}

function _formatHoverLiveText(
  hover: PlotHoverModel,
  hoverMinMax: readonly [number, number] | null,
  hoverProbeRows: readonly HoverProbeRow[],
  plotMetric: ClimateChartMetric,
  plotRange: ClimateChartRange,
  lang: string,
  lbl: ClimateChartLabelFn,
  showDayNightContext: boolean,
): string {
  const parts: string[] = [formatTooltipTime(hover.pt.t, plotRange, lang)];
  if (showDayNightContext) {
    parts.push(hover.isDark ? lbl("tooltip_night") : lbl("tooltip_day"));
  }
  parts.push(formatMetricValue(hover.pt.v, plotMetric, lang));
  if (hoverMinMax) {
    parts.push(
      `${lbl("tooltip_min_max")}: ${formatMetricValue(hoverMinMax[0], plotMetric, lang)} – ${formatMetricValue(hoverMinMax[1], plotMetric, lang)}`,
    );
  }
  if (hover.targetBand) {
    parts.push(`${lbl("tooltip_target")}: ${formatBandShort(hover.targetBand, plotMetric, lang)}`);
  }
  for (const row of hoverProbeRows) {
    parts.push(`${row.label}: ${row.valueText}`);
  }
  return parts.join(", ");
}

function _renderPlotSvg(model: ClimatePlotModel, accent: string, gradId: string): TemplateResult {
  const hardMaxYCoord = model.hardMaxY !== null ? formatSvgCoord(model.hardMaxY) : null;
  const hoverXCoord = model.hover ? formatSvgCoord(model.hover.x) : null;

  return svg`
    <svg
      class="cc-plot-svg"
      viewBox="0 0 ${PLOT_W} ${PLOT_H}"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      ${
        model.areaPath
          ? svg`
            <defs>
              <linearGradient id=${gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color=${accent} stop-opacity="0.22" />
                <stop offset="100%" stop-color=${accent} stop-opacity="0.01" />
              </linearGradient>
            </defs>
          `
          : nothing
      }

      ${model.darkIntervals.map((iv) => {
        const x1 = model.xOf(iv.startMs);
        const x2 = model.xOf(iv.endMs);
        return svg`
          <rect
            class="cc-dark-band"
            x=${formatSvgCoord(x1)}
            y="0"
            width=${formatSvgCoord(Math.max(0, x2 - x1))}
            height=${PLOT_H}
            fill="rgba(92, 107, 192, 0.14)"
          />
        `;
      })}

      ${model.domain.ticks.map((tick) => {
        const y = formatSvgCoord(model.yOf(tick));
        return svg`
          <line
            x1="0"
            y1=${y}
            x2=${PLOT_W}
            y2=${y}
            stroke="rgba(127, 127, 127, 0.2)"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
        `;
      })}

      ${model.targetRects.map((r) => {
        const x1 = formatSvgCoord(r.x);
        const x2 = formatSvgCoord(r.x + r.w);
        const yTop = formatSvgCoord(r.yTop);
        const yBot = formatSvgCoord(r.yTop + r.h);
        return svg`
          <rect
            class=${r.isNight ? "cc-target-band is-night" : "cc-target-band is-day"}
            x=${x1}
            y=${yTop}
            width=${formatSvgCoord(r.w)}
            height=${formatSvgCoord(r.h)}
            fill="rgba(16, 185, 129, 0.17)"
          />
          <line
            x1=${x1}
            y1=${yTop}
            x2=${x2}
            y2=${yTop}
            stroke="rgba(16, 185, 129, 0.58)"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
          <line
            x1=${x1}
            y1=${yBot}
            x2=${x2}
            y2=${yBot}
            stroke="rgba(16, 185, 129, 0.58)"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
        `;
      })}

      ${
        hardMaxYCoord !== null
          ? svg`
            <line
              class="cc-hard-max-line"
              x1="0"
              y1=${hardMaxYCoord}
              x2=${PLOT_W}
              y2=${hardMaxYCoord}
              stroke="var(--error-color, #e53935)"
              stroke-opacity="0.88"
              stroke-width="1.5"
              stroke-dasharray="5 4"
              vector-effect="non-scaling-stroke"
            />
          `
          : nothing
      }

      ${
        model.minMaxPath
          ? svg`
            <path
              class="cc-minmax-area"
              d=${model.minMaxPath}
              fill=${accent}
              fill-opacity="0.18"
            />
          `
          : nothing
      }

      ${
        model.controlSpreadPath
          ? svg`
            <path
              class="cc-spread-band"
              d=${model.controlSpreadPath}
              fill=${accent}
              fill-opacity="0.13"
            />
          `
          : nothing
      }

      ${model.probeLinePaths.map((pl) => {
        const mod = _placementModifierClass(pl.probe.placement);
        return svg`
          <path
            class=${mod ? `cc-probe-line ${mod}` : "cc-probe-line"}
            data-probe-id=${pl.probe.entity_id}
            d=${pl.d}
            fill="none"
            stroke=${pl.color}
            stroke-opacity=${pl.probe.is_control ? "0.78" : "0.55"}
            stroke-width="1.3"
            stroke-dasharray=${pl.dash || nothing}
            stroke-linejoin="round"
            stroke-linecap="round"
            vector-effect="non-scaling-stroke"
          />
        `;
      })}

      ${model.areaPath ? svg`<path d=${model.areaPath} fill="url(#${gradId})" />` : nothing}
      ${
        model.linePath
          ? svg`
            <path
              class="cc-line"
              d=${model.linePath}
              fill="none"
              stroke=${accent}
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
            />
          `
          : nothing
      }

      ${
        hoverXCoord !== null
          ? svg`
            <line
              x1=${hoverXCoord}
              y1="0"
              x2=${hoverXCoord}
              y2=${PLOT_H}
              stroke="var(--primary-text-color)"
              stroke-opacity="0.45"
              stroke-width="1"
              stroke-dasharray="3 3"
              vector-effect="non-scaling-stroke"
            />
          `
          : nothing
      }
    </svg>
  `;
}

function _renderHoverOverlay(
  hover: PlotHoverModel,
  hoverMinMax: readonly [number, number] | null,
  hoverProbeRows: readonly HoverProbeRow[],
  plotMetric: ClimateChartMetric,
  plotRange: ClimateChartRange,
  lang: string,
  lbl: ClimateChartLabelFn,
  showDayNightContext: boolean,
): TemplateResult {
  // Anchor physically opposite the hovered SVG X coordinate so the card never occludes the crosshair in LTR or RTL.
  const tooltipEdgeStyle = hover.tooltipOnLeft ? "left: 8px;" : "right: 8px;";
  return html`
    <span
      class="cc-dot-marker is-hover"
      style=${_clampDotPos((hover.x / PLOT_W) * 100, (hover.y / PLOT_H) * 100)}
      aria-hidden="true"
    ></span>
    <div class="cc-tooltip" aria-hidden="true" style=${tooltipEdgeStyle}>
      <div class="cc-tt-time">
        <span>${formatTooltipTime(hover.pt.t, plotRange, lang)}</span>
        ${
          showDayNightContext
            ? html`
              <span class=${hover.isDark ? "cc-tt-period is-night" : "cc-tt-period is-day"}>
                <ha-icon
                  icon=${hover.isDark ? "mdi:weather-night" : "mdi:white-balance-sunny"}
                  aria-hidden="true"
                ></ha-icon>
                <span>
                  ${hover.isDark ? lbl("tooltip_night") : lbl("tooltip_day")}
                </span>
              </span>
            `
            : nothing
        }
      </div>
      <div class="cc-tt-val">
        ${formatMetricValue(hover.pt.v, plotMetric, lang)}
      </div>
      ${
        hoverMinMax
          ? html`
            <div class="cc-tt-meta">
              ${lbl("tooltip_min_max")}:
              ${formatMetricValue(hoverMinMax[0], plotMetric, lang)} –
              ${formatMetricValue(hoverMinMax[1], plotMetric, lang)}
            </div>
          `
          : nothing
      }
      ${
        hover.targetBand
          ? html`
            <div class="cc-tt-meta">
              ${lbl("tooltip_target")}:
              ${formatBandShort(hover.targetBand, plotMetric, lang)}
            </div>
          `
          : nothing
      }
      ${
        hoverProbeRows.length > 0
          ? html`
            <div class="cc-tt-probes">
              ${hoverProbeRows.map(
                (row) => html`
                  <div class="cc-tt-probe-row">
                    <span
                      class="cc-tt-probe-dot"
                      style="background:${row.color}"
                      aria-hidden="true"
                    ></span>
                    <span class="cc-tt-probe-lbl">${row.label}</span>
                    <span class="cc-tt-probe-val">${row.valueText}</span>
                  </div>
                `,
              )}
            </div>
          `
          : nothing
      }
    </div>
  `;
}

function _renderLegend(args: {
  meta: ClimateTargetsPayload;
  model: ClimatePlotModel;
  activeMetric: ClimateChartMetric;
  plotMetric: ClimateChartMetric;
  plotProbes: readonly ClimateProbeInfo[];
  showSensors: boolean;
  isLungRoom: boolean;
  hasProbeMeta: boolean;
  accent: string;
  lang: string;
  lbl: ClimateChartLabelFn;
  onToggleSensors: () => void;
}): TemplateResult {
  const {
    meta,
    model,
    activeMetric,
    plotMetric,
    plotProbes,
    showSensors,
    isLungRoom,
    hasProbeMeta,
    accent,
    lang,
    lbl,
    onToggleSensors,
  } = args;
  const legendCls = [
    "cc-legend",
    hasProbeMeta ? "has-probe-meta" : "",
    isLungRoom ? "is-lung-room" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const isAkfCap = meta.targets?.akf_cap_active === true;
  const ceilLabel = lbl(isAkfCap ? "legend_akf_max_rh" : "legend_hard_max_rh");
  const ceilTip = lbl(isAkfCap ? "tip_akf_ceiling" : "tip_mold_ceiling");
  const bandLabel =
    isLungRoom && plotMetric === "temp"
      ? lbl("legend_room_temp_band")
      : model.showDayNightLegend
        ? lbl("legend_day_night_band")
        : lbl("legend_target_band");

  return html`
    <div class=${legendCls} style="--cc-accent:${accent}">
      <span class="cc-leg-item">
        <span class="cc-swatch is-line" aria-hidden="true"></span>
        <span>
          ${model.hasMinMax ? lbl("legend_hourly_mean") : lbl("legend_measured")}
        </span>
      </span>
      ${
        model.hasMinMax
          ? html`
            <span class="cc-leg-item">
              <span class="cc-swatch is-minmax" aria-hidden="true"></span>
              <span>${lbl("legend_min_max")}</span>
            </span>
          `
          : nothing
      }
      ${
        model.targetRects.length > 0
          ? html`
            <span class="cc-leg-item">
              <span class="cc-swatch is-band" aria-hidden="true"></span>
              <span>${bandLabel}</span>
            </span>
          `
          : nothing
      }
      ${
        model.darkIntervals.length > 0
          ? html`
            <span class="cc-leg-item">
              <span class="cc-swatch is-dark" aria-hidden="true"></span>
              <span>${lbl("legend_dark_period")}</span>
            </span>
          `
          : nothing
      }
      ${
        model.controlSpreadPath
          ? html`
            <span class="cc-leg-item">
              <span class="cc-swatch is-spread" aria-hidden="true"></span>
              <span>${lbl("legend_probe_spread")}</span>
            </span>
          `
          : nothing
      }
      ${
        model.hardMaxY !== null
          ? html`
            <span class="cc-leg-item">
              <span class="cc-swatch is-ceil" aria-hidden="true"></span>
              <span>
                ${ceilLabel}
                (${formatMetricValue(model.hardMaxRh, "rh", lang)})
              </span>
              <kc-tooltip .text=${ceilTip} .label=${ceilLabel}></kc-tooltip>
            </span>
          `
          : nothing
      }
      ${_renderStratificationChip(meta, activeMetric, lang, lbl)}
      ${
        plotProbes.length >= 2
          ? html`
            <button
              type="button"
              class=${showSensors ? "kc-chip cc-sensors-toggle is-active" : "kc-chip cc-sensors-toggle"}
              aria-pressed=${showSensors ? "true" : "false"}
              data-action="toggle-sensors"
              @click=${onToggleSensors}
            >
              <ha-icon icon="mdi:thermometer-lines" aria-hidden="true"></ha-icon>
              <span>${lbl("toggle_sensors")}</span>
            </button>
          `
          : nothing
      }
      ${
        showSensors && plotProbes.length >= 2
          ? html`
            <div class="cc-probe-key">
              ${plotProbes.map((probe) => {
                const mod = _placementModifierClass(probe.placement);
                const placementLabel = probe.placement_label.trim();
                const keyText = placementLabel ? `${probe.name} (${placementLabel})` : probe.name;
                return html`
                  <span class="cc-probe-key-item">
                    <span
                      class=${mod ? `cc-probe-key-line ${mod}` : "cc-probe-key-line"}
                      style="border-top-color:${_resolvePlacementColor(probe.placement)}"
                      aria-hidden="true"
                    ></span>
                    <span>${keyText}</span>
                  </span>
                `;
              })}
            </div>
          `
          : nothing
      }
    </div>
  `;
}

/** Render the complete chart stage (SVG plot, axes, tooltip, fallbacks, and legend). */
export function renderClimatePlotStage(args: ClimatePlotStageRenderArgs): TemplateResult {
  const {
    meta,
    lang,
    activeMetric,
    plotMetric,
    plotRange,
    points,
    segments,
    startMs,
    endMs,
    plotProbes,
    probeSeries,
    probeSegments,
    showSensors,
    loadingSeries,
    recorderUnavailable,
    seriesError,
    hoverIdx,
    hoverViaKeyboard,
    chartAriaLabel,
    lbl,
    onRetry,
    onPointer,
    onKeydown,
    onClearHover,
    onToggleSensors,
  } = args;

  const effectivePoints = _resolveEffectivePoints(points, segments);
  const isStale = loadingSeries && effectivePoints.length > 0;
  const isLungRoom = meta.scope === "lung_room";
  const hasProbeMeta = _hasAnyProbeMeta(meta);
  const placeholderLegendCls = [
    "cc-legend",
    "is-placeholder",
    hasProbeMeta ? "has-probe-meta" : "",
    isLungRoom ? "is-lung-room" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const accent = _resolveMetricColor(plotMetric);
  const errorOverlay = seriesError
    ? html`
      <div class="cc-series-error-overlay">
        ${renderCardErrorBox({
          message: seriesError,
          retryLabel: lbl("retry"),
          onRetry,
          extraClass: "cc-error cc-series-error",
        })}
      </div>
    `
    : nothing;

  if (recorderUnavailable) {
    return html`
      <div class="cc-chart-stage" aria-busy="false">
        <div class="cc-plot-area">
          ${renderCardEmptyState({
            icon: "mdi:database-off-outline",
            message: lbl("recorder_unavailable"),
            boxed: true,
            extraClass: "cc-empty-box",
            dataState: "recorder-unavailable",
          })}
          ${errorOverlay}
        </div>
        <div class=${placeholderLegendCls} aria-hidden="true"></div>
      </div>
    `;
  }

  if (loadingSeries && effectivePoints.length === 0) {
    return html`
      <div class="cc-chart-stage" role="progressbar" aria-busy="true" aria-label=${lbl("loading")}>
        <div class="cc-plot-area">
          <div class="cc-chart-shell">
            <div class="cc-y-axis" aria-hidden="true"></div>
            <div class="kc-skel-box cc-plot-skeleton" data-state="loading" aria-hidden="true"></div>
            <div class="cc-x-wrap" aria-hidden="true">
              <div class="kc-x-ticks"></div>
              <div class="kc-x-axis"></div>
            </div>
          </div>
        </div>
        <div class=${placeholderLegendCls} aria-hidden="true"></div>
      </div>
    `;
  }

  if (effectivePoints.length === 0) {
    return html`
      <div class="cc-chart-stage" aria-busy="false">
        <div class="cc-plot-area">
          ${
            seriesError
              ? nothing
              : renderCardEmptyState({
                  icon: "mdi:chart-timeline-variant",
                  message: lbl("no_history"),
                  boxed: true,
                  extraClass: "cc-empty-box",
                  dataState: "empty",
                })
          }
          ${errorOverlay}
        </div>
        <div class=${placeholderLegendCls} aria-hidden="true"></div>
      </div>
    `;
  }

  const model = buildClimatePlotModel({
    meta,
    points: effectivePoints,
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
  });
  const gradId = `cc-area-${_resolveMetricIdSuffix(plotMetric)}`;
  const showDayNightContext =
    !isLungRoom && (Boolean(meta.photoperiod) || model.darkIntervals.length > 0);
  const hover = model.hover;
  const hoverMinMax = hover ? _resolveHoverMinMax(hover.pt) : null;
  const hoverProbeRows =
    hover && showSensors && model.probeEntries.length > 0
      ? _buildHoverProbeRows(
          model.probeEntries,
          _collectDuplicatePlacements(model.probeEntries),
          hover.pt.t,
          plotMetric,
          lang,
        )
      : [];
  const srHoverAnnouncement =
    hoverViaKeyboard && hover
      ? _formatHoverLiveText(
          hover,
          hoverMinMax,
          hoverProbeRows,
          plotMetric,
          plotRange,
          lang,
          lbl,
          showDayNightContext,
        )
      : "";
  const resolvedChartAriaLabel = chartAriaLabel.trim() || lbl(_resolveMetricTabKey(plotMetric));

  // The SVG uses preserveAspectRatio="none" to fill any card width, so axis labels
  // and circular point markers are rendered as HTML overlays to prevent distortion.
  return html`
    <div
      class=${isStale ? "cc-chart-stage is-stale" : "cc-chart-stage"}
      aria-busy=${isStale ? "true" : "false"}
    >
      <div class="cc-plot-area">
        <div class="cc-chart-shell" style="--cc-accent:${accent}">
          <div class="cc-y-axis" aria-hidden="true">
            <span class="cc-y-sizer">${model.widestYTick}</span>
            ${model.domain.ticks.map((tick, idx) => {
              const topPct = clampPlotPercent(((model.domain.max - tick) / model.ySpan) * 100);
              const edgeCls = topPct < 3 ? "is-top" : topPct > 97 ? "is-bottom" : "";
              return html`
                <span
                  class=${edgeCls ? `cc-y-tick ${edgeCls}` : "cc-y-tick"}
                  style="top:${topPct.toFixed(1)}%"
                >
                  ${model.yTickLabels[idx]}
                </span>
              `;
            })}
          </div>

          <div
            class="cc-plot-wrap"
            tabindex="0"
            role="img"
            aria-label=${resolvedChartAriaLabel}
            @pointermove=${(e: PointerEvent) => onPointer(e, effectivePoints)}
            @pointerdown=${(e: PointerEvent) => onPointer(e, effectivePoints)}
            @pointerleave=${onClearHover}
            @pointercancel=${onClearHover}
            @blur=${onClearHover}
            @keydown=${(e: KeyboardEvent) => onKeydown(e, effectivePoints)}
          >
            ${_renderPlotSvg(model, accent, gradId)}

            ${
              hover
                ? _renderHoverOverlay(
                    hover,
                    hoverMinMax,
                    hoverProbeRows,
                    plotMetric,
                    plotRange,
                    lang,
                    lbl,
                    showDayNightContext,
                  )
                : model.linePath
                  ? html`
                    <span
                      class="cc-dot-marker is-live"
                      style=${_clampDotPos((model.lastXNum / PLOT_W) * 100, (model.lastYNum / PLOT_H) * 100)}
                      aria-hidden="true"
                    ></span>
                  `
                  : nothing
            }
          </div>

          <div class="cc-x-wrap" aria-hidden="true">
            ${renderHorizontalAxis(model.xTicks)}
          </div>
        </div>
        ${errorOverlay}
      </div>

      <div class="kc-sr-only" data-sr-live="true" role="status" aria-live="polite">${srHoverAnnouncement}</div>

      ${_renderLegend({
        meta,
        model,
        activeMetric,
        plotMetric,
        plotProbes,
        showSensors,
        isLungRoom,
        hasProbeMeta,
        accent,
        lang,
        lbl,
        onToggleSensors,
      })}
    </div>
  `;
}
