/**
 * Stateless Lit template renderers for `custom:kraut-control-climate-chart-card`:
 * - Horizontal target bullet-gauge
 * - SVG trend plot, pixel-aligned HTML axes, and interactive crosshair tooltip
 * - Divider-separated legend, stratification chip, and multi-probe color key
 */

import { html, nothing, svg, type TemplateResult } from "lit";

import type { ClimateChartI18nKey } from "../../generated/i18n/climate_chart.ts";
import { formatPercent } from "../../shared/format.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateProbeInfo,
  ClimateTargetsPayload,
} from "../../types.ts";
import { renderCardErrorBox } from "../shared.ts";
import { buildClimatePlotModel } from "./plot_model.ts";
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

export type ClimateChartLabelFn = (
  key: ClimateChartI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface BulletGaugeRenderArgs {
  metric: ClimateChartMetric;
  lang: string;
  isLightsOn: boolean;
  reading: LiveMetricReading;
  targets: ClimateTargetsPayload["targets"];
  lbl: ClimateChartLabelFn;
  statusLabelFor: (status: MetricStatus) => string;
}

/** Render the horizontal target-band bullet gauge (or a reserved placeholder slot). */
export function renderBulletGauge(args: BulletGaugeRenderArgs): TemplateResult {
  const { metric, lang, isLightsOn, reading, targets, lbl, statusLabelFor } = args;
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

  const metricName = lbl(`tab_${metric}`);
  const valText = reading.unavailable
    ? lbl("unavailable_short")
    : formatMetricValue(reading.value, metric, lang);
  const statusText = statusLabelFor(bullet.status);
  const valueSummary = statusText ? `${valText} (${statusText})` : valText;
  const bandText = formatBandShort([bullet.targetLow, bullet.targetHigh], metric, lang);
  const ariaText = lbl("aria_bullet", {
    metric: metricName,
    value: valueSummary,
    target: bandText,
  });

  const highEndPct = bullet.ceilingPct !== null ? Math.max(bullet.highPct, bullet.ceilingPct) : 100;
  const highWidthPct = Math.max(0, highEndPct - bullet.highPct);
  const dangerWidthPct = bullet.ceilingPct !== null ? Math.max(0, 100 - highEndPct) : 0;

  return html`
    <div
      class="cc-bullet"
      style="--cc-accent:${METRIC_COLORS[metric]}"
      role="img"
      aria-label=${ariaText}
    >
      <div class="kc-gauge-track">
        <span
          class="cc-bullet-zone is-low"
          style="left:0%;width:${bullet.lowPct.toFixed(2)}%"
        ></span>
        <span
          class="cc-bullet-zone is-target"
          style="left:${bullet.lowPct.toFixed(2)}%;width:${bullet.widthPct.toFixed(2)}%"
        ></span>
        <span
          class="cc-bullet-zone is-high"
          style="left:${bullet.highPct.toFixed(2)}%;width:${highWidthPct.toFixed(2)}%"
        ></span>
        ${
          bullet.ceilingPct !== null
            ? html`
                <span
                  class="cc-bullet-zone is-danger"
                  style="left:${highEndPct.toFixed(2)}%;width:${dangerWidthPct.toFixed(2)}%"
                ></span>
                <span
                  class="cc-bullet-ceil-tick"
                  style="left:${bullet.ceilingPct.toFixed(2)}%"
                ></span>
              `
            : nothing
        }
      </div>
      ${
        bullet.needlePct !== null
          ? html`
              <span
                class="kc-gauge-needle cc-bullet-needle is-${bullet.status}"
                style="left:clamp(6px, ${bullet.needlePct.toFixed(2)}%, calc(100% - 6px))"
                aria-hidden="true"
              ></span>
            `
          : nothing
      }
    </div>
  `;
}

function _renderStratificationChip(
  meta: ClimateTargetsPayload,
  activeMetric: ClimateChartMetric,
  lang: string,
  lbl: ClimateChartLabelFn,
): TemplateResult | typeof nothing {
  const strat = meta.stratification;
  if (!strat) return nothing;
  const hasTemp = typeof strat.temp_delta_c === "number" && Number.isFinite(strat.temp_delta_c);
  const hasRh = typeof strat.rh_delta_pct === "number" && Number.isFinite(strat.rh_delta_pct);
  if (!hasTemp && !hasRh) return nothing;

  const detailParts: string[] = [];
  if (hasTemp && typeof strat.temp_top_c === "number" && typeof strat.temp_bottom_c === "number") {
    detailParts.push(
      lbl("stratification_top_bottom", {
        top: formatMetricValue(strat.temp_top_c, "temp", lang),
        bottom: formatMetricValue(strat.temp_bottom_c, "temp", lang),
      }),
    );
  }
  if (hasRh && typeof strat.rh_top_pct === "number" && typeof strat.rh_bottom_pct === "number") {
    detailParts.push(
      lbl("stratification_top_bottom", {
        top: formatMetricValue(strat.rh_top_pct, "rh", lang),
        bottom: formatMetricValue(strat.rh_bottom_pct, "rh", lang),
      }),
    );
  }
  const showRhPrimary = (activeMetric === "rh" && hasRh) || !hasTemp;
  const chipLabel = showRhPrimary
    ? lbl("stratification_rh_chip", {
        delta: formatPercent(Math.abs(strat.rh_delta_pct!), 0, lang),
      })
    : lbl("stratification_chip", {
        delta: `${formatNum(Math.abs(strat.temp_delta_c!), lang, 1)} °C`,
      });
  const tipText = lbl("stratification_tip", {
    detail: detailParts.join(" · ") || chipLabel,
  });
  return html`
    <span
      class="kc-chip cc-strat-chip ${strat.is_stratified ? "is-warn" : ""}"
      data-stratified=${strat.is_stratified ? "true" : "false"}
    >
      <ha-icon icon="mdi:swap-vertical" aria-hidden="true"></ha-icon>
      <span>${chipLabel}</span>
      <kc-tooltip .text=${tipText}></kc-tooltip>
    </span>
  `;
}

export interface ClimatePlotStageRenderArgs {
  meta: ClimateTargetsPayload;
  lang: string;
  activeMetric: ClimateChartMetric;
  plotMetric: ClimateChartMetric;
  plotRange: ClimateChartRange;
  points: ClimateChartPoint[];
  startMs: number;
  endMs: number;
  plotProbes: readonly ClimateProbeInfo[];
  probeSeries: Readonly<Record<string, ClimateChartPoint[]>>;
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

function _clampDotPos(pctX: number, pctY: number): string {
  return `left:clamp(6px, ${pctX.toFixed(2)}%, calc(100% - 6px));top:clamp(6px, ${pctY.toFixed(2)}%, calc(100% - 6px));`;
}

function _hasAnyProbeMeta(meta: ClimateTargetsPayload): boolean {
  if (meta.stratification) {
    const { temp_delta_c, rh_delta_pct } = meta.stratification;
    if (
      (typeof temp_delta_c === "number" && Number.isFinite(temp_delta_c)) ||
      (typeof rh_delta_pct === "number" && Number.isFinite(rh_delta_pct))
    ) {
      return true;
    }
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
  hover: NonNullable<ReturnType<typeof buildClimatePlotModel>["hover"]>,
  plotMetric: ClimateChartMetric,
  plotRange: ClimateChartRange,
  lang: string,
  lbl: ClimateChartLabelFn,
): string {
  const parts: string[] = [
    formatTooltipTime(hover.pt.t, plotRange, lang),
    hover.isDark ? lbl("tooltip_night") : lbl("tooltip_day"),
    formatMetricValue(hover.pt.v, plotMetric, lang),
  ];
  if (hover.pt.min !== undefined && hover.pt.max !== undefined) {
    parts.push(
      `${lbl("tooltip_min_max")}: ${formatMetricValue(hover.pt.min, plotMetric, lang)} – ${formatMetricValue(hover.pt.max, plotMetric, lang)}`,
    );
  }
  if (hover.targetBand) {
    parts.push(`${lbl("tooltip_target")}: ${formatBandShort(hover.targetBand, plotMetric, lang)}`);
  }
  return parts.join(", ");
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
    startMs,
    endMs,
    plotProbes,
    probeSeries,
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

  const isStale = loadingSeries && points.length > 0;
  const hasProbeMeta = _hasAnyProbeMeta(meta);
  const legendMetaCls = hasProbeMeta ? "has-probe-meta" : "";
  const accent = METRIC_COLORS[plotMetric];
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
          <div class="kc-empty-box cc-empty-box" data-state="recorder-unavailable">
            <ha-icon icon="mdi:database-off-outline" aria-hidden="true"></ha-icon>
            <span>${lbl("recorder_unavailable")}</span>
          </div>
          ${errorOverlay}
        </div>
        <div class="cc-legend is-placeholder ${legendMetaCls}" aria-hidden="true"></div>
      </div>
    `;
  }

  if (loadingSeries && points.length === 0) {
    return html`
      <div class="cc-chart-stage" aria-busy="true">
        <div class="cc-plot-area">
          <div class="cc-chart-shell">
            <div class="cc-y-axis" aria-hidden="true"></div>
            <div class="kc-skel-box cc-plot-skeleton" data-state="loading"></div>
            <div class="cc-x-wrap" aria-hidden="true">
              <div class="cc-x-ticks"></div>
              <div class="cc-x-axis"></div>
            </div>
          </div>
        </div>
        <div class="cc-legend is-placeholder ${legendMetaCls}" aria-hidden="true"></div>
      </div>
    `;
  }

  if (points.length === 0) {
    return html`
      <div class="cc-chart-stage" aria-busy="false">
        <div class="cc-plot-area">
          ${
            seriesError
              ? nothing
              : html`
                  <div class="kc-empty-box cc-empty-box" data-state="empty">
                    <ha-icon icon="mdi:chart-timeline-variant" aria-hidden="true"></ha-icon>
                    <span>${lbl("no_history")}</span>
                  </div>
                `
          }
          ${errorOverlay}
        </div>
        <div class="cc-legend is-placeholder ${legendMetaCls}" aria-hidden="true"></div>
      </div>
    `;
  }

  const model = buildClimatePlotModel({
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
  });
  const gradId = `cc-area-${plotMetric}`;
  const targets = meta.targets;
  const placementCounts = new Map<string, number>();
  for (const entry of model.probeEntries) {
    placementCounts.set(
      entry.probe.placement,
      (placementCounts.get(entry.probe.placement) ?? 0) + 1,
    );
  }
  const srHoverAnnouncement =
    hoverViaKeyboard && model.hover
      ? _formatHoverLiveText(model.hover, plotMetric, plotRange, lang, lbl)
      : "";

  // The SVG uses preserveAspectRatio="none" to fill any card width, so axis labels
  // and circular point markers are rendered as HTML overlays to prevent distortion.
  return html`
    <div
      class="cc-chart-stage ${isStale ? "is-stale" : ""}"
      aria-busy=${isStale ? "true" : "false"}
    >
      <div class="cc-plot-area">
        <div class="cc-chart-shell" style="--cc-accent:${accent}">
          <div class="cc-y-axis" aria-hidden="true">
            <span class="cc-y-sizer">${model.widestYTick}</span>
            ${model.domain.ticks.map((tick, idx) => {
              const topPct = ((model.domain.max - tick) / model.ySpan) * 100;
              const edgeCls = topPct < 3 ? "is-top" : topPct > 97 ? "is-bottom" : "";
              return html`
                <span class="cc-y-tick ${edgeCls}" style="top:${topPct.toFixed(1)}%">
                  ${model.yTickLabels[idx]}
                </span>
              `;
            })}
          </div>

          <div
            class="cc-plot-wrap"
            tabindex="0"
            role="img"
            aria-label=${chartAriaLabel}
            @pointermove=${(e: PointerEvent) => onPointer(e, points)}
            @pointerdown=${(e: PointerEvent) => onPointer(e, points)}
            @pointerleave=${onClearHover}
            @pointercancel=${onClearHover}
            @blur=${onClearHover}
            @keydown=${(e: KeyboardEvent) => onKeydown(e, points)}
          >
            <svg
              class="cc-plot-svg"
              viewBox="0 0 ${PLOT_W} ${PLOT_H}"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id=${gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color=${accent} stop-opacity="0.22" />
                  <stop offset="100%" stop-color=${accent} stop-opacity="0.01" />
                </linearGradient>
              </defs>

              ${model.darkIntervals.map((iv) => {
                const x1 = model.xOf(iv.startMs);
                const x2 = model.xOf(iv.endMs);
                return svg`
                  <rect
                    class="cc-dark-band"
                    x=${x1.toFixed(1)}
                    y="0"
                    width=${Math.max(0, x2 - x1).toFixed(1)}
                    height=${PLOT_H}
                    fill="rgba(92, 107, 192, 0.14)"
                  />
                `;
              })}

              ${model.domain.ticks.map((tick) => {
                const y = model.yOf(tick);
                return svg`
                  <line
                    x1="0"
                    y1=${y.toFixed(1)}
                    x2=${PLOT_W}
                    y2=${y.toFixed(1)}
                    stroke="rgba(127, 127, 127, 0.2)"
                    stroke-width="1"
                    vector-effect="non-scaling-stroke"
                  />
                `;
              })}

              ${model.targetRects.map(
                (r) => svg`
                  <rect
                    class="cc-target-band ${r.isNight ? "is-night" : "is-day"}"
                    x=${r.x.toFixed(1)}
                    y=${r.yTop.toFixed(1)}
                    width=${r.w.toFixed(1)}
                    height=${r.h.toFixed(1)}
                    fill="rgba(16, 185, 129, 0.17)"
                  />
                  <line
                    x1=${r.x.toFixed(1)}
                    y1=${r.yTop.toFixed(1)}
                    x2=${(r.x + r.w).toFixed(1)}
                    y2=${r.yTop.toFixed(1)}
                    stroke="rgba(16, 185, 129, 0.58)"
                    stroke-width="1"
                    vector-effect="non-scaling-stroke"
                  />
                  <line
                    x1=${r.x.toFixed(1)}
                    y1=${(r.yTop + r.h).toFixed(1)}
                    x2=${(r.x + r.w).toFixed(1)}
                    y2=${(r.yTop + r.h).toFixed(1)}
                    stroke="rgba(16, 185, 129, 0.58)"
                    stroke-width="1"
                    vector-effect="non-scaling-stroke"
                  />
                `,
              )}

              ${
                model.hardMaxY !== null
                  ? svg`
                    <line
                      class="cc-hard-max-line"
                      x1="0"
                      y1=${model.hardMaxY.toFixed(1)}
                      x2=${PLOT_W}
                      y2=${model.hardMaxY.toFixed(1)}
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

              ${model.probeLinePaths.map(
                (pl) => svg`
                  <path
                    class="cc-probe-line is-${pl.probe.placement}"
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
                `,
              )}

              <path d=${model.areaPath} fill="url(#${gradId})" />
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

              ${
                model.hover
                  ? svg`
                    <line
                      x1=${model.hover.x.toFixed(1)}
                      y1="0"
                      x2=${model.hover.x.toFixed(1)}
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

            ${
              model.hover
                ? html`
                  <span
                    class="cc-dot-marker is-hover"
                    style=${_clampDotPos((model.hover.x / PLOT_W) * 100, (model.hover.y / PLOT_H) * 100)}
                    aria-hidden="true"
                  ></span>
                  <div
                    class="cc-tooltip"
                    aria-hidden="true"
                    style=${model.hover.tooltipOnLeft ? "left: 8px;" : "right: 8px;"}
                  >
                    <div class="cc-tt-time">
                      <span>${formatTooltipTime(model.hover.pt.t, plotRange, lang)}</span>
                      <span class="cc-tt-period ${model.hover.isDark ? "is-night" : "is-day"}">
                        <ha-icon
                          icon=${model.hover.isDark ? "mdi:weather-night" : "mdi:white-balance-sunny"}
                          aria-hidden="true"
                        ></ha-icon>
                        <span>
                          ${model.hover.isDark ? lbl("tooltip_night") : lbl("tooltip_day")}
                        </span>
                      </span>
                    </div>
                    <div class="cc-tt-val">
                      ${formatMetricValue(model.hover.pt.v, plotMetric, lang)}
                    </div>
                    ${
                      model.hover.pt.min !== undefined && model.hover.pt.max !== undefined
                        ? html`
                          <div class="cc-tt-meta">
                            ${lbl("tooltip_min_max")}:
                            ${formatMetricValue(model.hover.pt.min, plotMetric, lang)} –
                            ${formatMetricValue(model.hover.pt.max, plotMetric, lang)}
                          </div>
                        `
                        : nothing
                    }
                    ${
                      model.hover.targetBand
                        ? html`
                          <div class="cc-tt-meta">
                            ${lbl("tooltip_target")}:
                            ${formatBandShort(model.hover.targetBand, plotMetric, lang)}
                          </div>
                        `
                        : nothing
                    }
                    ${
                      showSensors && model.probeEntries.length > 0
                        ? html`
                          <div class="cc-tt-probes">
                            ${model.probeEntries.map((entry) => {
                              const v = sampleSeriesAtTimestamp(entry.pts, model.hover!.pt.t);
                              const col = PLACEMENT_COLORS[entry.probe.placement] ?? "#9ca3af";
                              const duplicatePlacement =
                                (placementCounts.get(entry.probe.placement) ?? 0) > 1;
                              const probeLabel = duplicatePlacement
                                ? entry.probe.name
                                : entry.probe.placement_label;
                              return html`
                                <div class="cc-tt-probe-row">
                                  <span class="cc-tt-probe-dot" style="background:${col}"></span>
                                  <span class="cc-tt-probe-lbl">${probeLabel}</span>
                                  <span class="cc-tt-probe-val">${formatMetricValue(v, plotMetric, lang)}</span>
                                </div>
                              `;
                            })}
                          </div>
                        `
                        : nothing
                    }
                  </div>
                `
                : html`
                  <span
                    class="cc-dot-marker is-live"
                    style=${_clampDotPos((model.lastXNum / PLOT_W) * 100, (model.lastYNum / PLOT_H) * 100)}
                    aria-hidden="true"
                  ></span>
                `
            }
          </div>

          <div class="cc-x-wrap" aria-hidden="true">
            <div class="cc-x-ticks">
              ${model.xTicks.map(
                (tk) => html`
                  <span
                    class="cc-x-tick ${tk.align === "end" ? "is-end" : ""}"
                    style="left:${tk.pct.toFixed(1)}%"
                  ></span>
                `,
              )}
            </div>
            <div class="cc-x-axis">
              ${model.xTicks.map(
                (tk) => html`
                  <span
                    class="cc-x-lbl is-${tk.align}"
                    style=${tk.align === "mid" ? `left:${tk.pct.toFixed(1)}%` : ""}
                  >
                    ${tk.label}
                  </span>
                `,
              )}
            </div>
          </div>
        </div>
        ${errorOverlay}
      </div>

      <div class="cc-sr-live" role="status" aria-live="polite">${srHoverAnnouncement}</div>

      <div class="cc-legend ${legendMetaCls}" style="--cc-accent:${accent}">
        <span class="cc-leg-item">
          <span class="cc-swatch is-line"></span>
          <span>
            ${model.hasMinMax ? lbl("legend_hourly_mean") : lbl("legend_measured")}
          </span>
        </span>
        ${
          model.hasMinMax
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-minmax"></span>
                <span>${lbl("legend_min_max")}</span>
              </span>
            `
            : nothing
        }
        ${
          model.targetRects.length > 0
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-band"></span>
                <span>
                  ${
                    model.showDayNightLegend
                      ? lbl("legend_day_night_band")
                      : lbl("legend_target_band")
                  }
                </span>
              </span>
            `
            : nothing
        }
        ${
          model.darkIntervals.length > 0
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-dark"></span>
                <span>${lbl("legend_dark_period")}</span>
              </span>
            `
            : nothing
        }
        ${
          model.controlSpreadPath
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-spread"></span>
                <span>${lbl("legend_probe_spread")}</span>
              </span>
            `
            : nothing
        }
        ${
          model.hardMaxY !== null && model.hardMaxRh !== null
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-ceil"></span>
                <span>
                  ${targets?.akf_cap_active ? lbl("legend_akf_max_rh") : lbl("legend_hard_max_rh")}
                  (${formatMetricValue(model.hardMaxRh, "rh", lang)})
                </span>
                <kc-tooltip
                  .text=${lbl(targets?.akf_cap_active ? "tip_akf_ceiling" : "tip_mold_ceiling")}
                ></kc-tooltip>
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
                class="kc-chip cc-sensors-toggle ${showSensors ? "is-active" : ""}"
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
                ${plotProbes.map(
                  (probe) => html`
                    <span class="cc-probe-key-item">
                      <span
                        class="cc-probe-key-line is-${probe.placement}"
                        style="border-top-color:${PLACEMENT_COLORS[probe.placement] ?? "#9ca3af"}"
                      ></span>
                      <span>${probe.name} (${probe.placement_label})</span>
                    </span>
                  `,
                )}
              </div>
            `
            : nothing
        }
      </div>
    </div>
  `;
}
