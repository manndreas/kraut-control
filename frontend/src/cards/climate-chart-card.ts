/**
 * Native Lit SVG Climate History Card (`custom:kraut-control-climate-chart-card`).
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

import { html, LitElement, nothing, svg, type TemplateResult } from "lit";

import {
  type ClimateChartCardConfig,
  classifyMetricStatus,
  computeYDomain,
  downsampleSeries,
  findNearestPointIndex,
  formatAxisTime,
  formatBandShort,
  formatMetricValue,
  formatNum,
  formatTooltipTime,
  HISTORY_REFRESH_MS,
  isRecorderUnavailableError,
  isTimestampDark,
  type LightDarkSegment,
  MAX_DOWNSAMPLE_BUCKETS,
  METRIC_COLORS,
  type MetricStatus,
  PLOT_H,
  PLOT_W,
  parseFiniteState,
  parseHistorySeries,
  parseStatisticsSeries,
  RANGE_HOURS,
  resolveDarkIntervals,
  resolveYTickDecimals,
  splitLightAndDarkSegments,
  toEpochMs,
  type YDomain,
} from "../climate_chart/series.ts";
import { CLIMATE_CHART_STYLES } from "../climate_chart/styles.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_TOKENS } from "../styles/tokens.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateTargetsPayload,
  HomeAssistant,
  NumberBand,
} from "../types.ts";
import { resolveCardLang, resolveCardLangKey, unrefTimer } from "./shared.ts";

export type { ClimateChartCardConfig, LightDarkSegment, MetricStatus, YDomain };
export {
  classifyMetricStatus,
  computeYDomain,
  downsampleSeries,
  findNearestPointIndex,
  isRecorderUnavailableError,
  isTimestampDark,
  parseHistorySeries,
  parseStatisticsSeries,
  resolveDarkIntervals,
  splitLightAndDarkSegments,
  toEpochMs,
};

export class KrautControlClimateChartCard extends LitElement {
  static override styles = [KC_TOKENS, CLIMATE_CHART_STYLES];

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
        if (this._meta?.found && (typeof document === "undefined" || !document.hidden)) {
          void this._maybeRefreshMeta(true);
        }
      }, HISTORY_REFRESH_MS);
      unrefTimer(this._timerId);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._metaSeq += 1;
    this._seriesSeq += 1;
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
    return resolveCardLang(this._hass, this._config.language);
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
    const stPhase = phaseEid && states ? (states[phaseEid]?.state ?? "") : "";
    const stLights =
      statusEid && states ? String(states[statusEid]?.attributes?.is_lights_on ?? "") : "";
    return `${lang}|${growbox}|${cfgEntity}|${stPhase}|${stLights}`;
  }

  private _computeLiveKey(): string {
    const states = this._hass?.states;
    const ents = this._meta?.entities;
    if (!states || !ents) return "";
    const v = ents.vpd ? (states[ents.vpd]?.state ?? "") : "";
    const t = ents.temp ? (states[ents.temp]?.state ?? "") : "";
    const r = ents.rh ? (states[ents.rh]?.state ?? "") : "";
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

  private async _maybeRefreshMeta(force = false): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextKey = this._computeMetaKey();
    if (
      !force &&
      nextKey === this._lastMetaKey &&
      (this._meta !== null || this._loadingMeta || Date.now() < this._retryAfterMs)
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
        await this._fetchSeries(force);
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
    const keyChanged = seriesKey !== this._lastSeriesKey;
    if (!force && !keyChanged && this._series.length > 0) {
      return;
    }
    this._lastSeriesKey = seriesKey;
    if (keyChanged) {
      this._series = [];
    }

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
        parsed = downsampleSeries(parseHistorySeries(res, entityId), MAX_DOWNSAMPLE_BUCKETS);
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

  private _effectiveEndMs(points: readonly ClimateChartPoint[]): number {
    return points.length > 0
      ? Math.max(this._windowEndMs, points[points.length - 1].t)
      : this._windowEndMs;
  }

  private _handlePointer(ev: PointerEvent, points: ClimateChartPoint[]): void {
    if (points.length === 0) return;
    const el = ev.currentTarget as HTMLElement | null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const endMs = this._effectiveEndMs(points);
    const targetMs = this._windowStartMs + frac * (endMs - this._windowStartMs);
    this._hoverIdx = findNearestPointIndex(points, targetMs);
  }

  private _handlePlotKeydown(ev: KeyboardEvent, points: ClimateChartPoint[]): void {
    if (points.length === 0) return;
    if (ev.key === "Escape") {
      this._hoverIdx = null;
      return;
    }
    if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      this._hoverIdx =
        this._hoverIdx === null ? points.length - 1 : Math.max(0, this._hoverIdx - 1);
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      this._hoverIdx =
        this._hoverIdx === null ? 0 : Math.min(points.length - 1, this._hoverIdx + 1);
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

  private _renderChart(lang: string): TemplateResult | typeof nothing {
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
      if (this._error) {
        return nothing;
      }
      return html`
        <div class="cc-empty-box" data-state="empty">
          <ha-icon icon="mdi:chart-timeline-variant"></ha-icon>
          <span>
            ${this._lbl("no_history", "No history data yet — waiting for Recorder samples.")}
          </span>
        </div>
      `;
    }

    const startMs = this._windowStartMs;
    const endMs = this._effectiveEndMs(points);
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
        const band = this._metric === "vpd" ? targets.vpd_kpa : targets.rh_pct;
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
      .map((pt, idx) => `${idx === 0 ? "M" : "L"}${xOf(pt.t).toFixed(1)},${yOf(pt.v).toFixed(1)}`)
      .join(" ");
    const firstX = xOf(points[0].t).toFixed(1);
    const lastPt = points[points.length - 1];
    const lastXNum = xOf(lastPt.t);
    const lastYNum = yOf(lastPt.v);
    const lastX = lastXNum.toFixed(1);
    const areaPath = `${linePath} L${lastX},${PLOT_H} L${firstX},${PLOT_H} Z`;

    const hasMinMax =
      this._range === "7d" && points.some((pt) => pt.min !== undefined && pt.max !== undefined);
    let minMaxPath = "";
    if (hasMinMax) {
      const upper = points.map(
        (pt, idx) =>
          `${idx === 0 ? "M" : "L"}${xOf(pt.t).toFixed(1)},${yOf(pt.max ?? pt.v).toFixed(1)}`,
      );
      const lower = [...points]
        .reverse()
        .map((pt) => `L${xOf(pt.t).toFixed(1)},${yOf(pt.min ?? pt.v).toFixed(1)}`);
      minMaxPath = `${upper.join(" ")} ${lower.join(" ")} Z`;
    }

    const hardMaxRh = this._metric === "rh" && targets ? targets.hard_max_rh_pct : null;
    const hardMaxY =
      hardMaxRh !== null && hardMaxRh >= domain.min && hardMaxRh <= domain.max
        ? yOf(hardMaxRh)
        : null;

    const hoverPt =
      this._hoverIdx !== null && this._hoverIdx >= 0 && this._hoverIdx < points.length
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

    const yDecimals = resolveYTickDecimals(this._metric, domain.ticks);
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
          @blur=${() => {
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

            ${
              hardMaxY !== null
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
                : nothing
            }

            ${
              minMaxPath
                ? svg`
                  <path
                    class="cc-minmax-area"
                    d=${minMaxPath}
                    fill=${accent}
                    fill-opacity="0.18"
                  />
                `
                : nothing
            }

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

            ${
              hoverPt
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
                : nothing
            }
          </svg>

          ${
            hoverPt
              ? html`
                <span
                  class="cc-dot-marker is-hover"
                  style="left:${((hoverX / PLOT_W) * 100).toFixed(2)}%;top:${((hoverY / PLOT_H) * 100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
                <div
                  class="cc-tooltip"
                  role="status"
                  aria-live="polite"
                  style=${tooltipOnLeft ? "left: 8px;" : "right: 8px;"}
                >
                  <div class="cc-tt-time">
                    <span>${formatTooltipTime(hoverPt.t, this._range, lang)}</span>
                    <span>
                      ${
                        hoverDark
                          ? `☾ ${this._lbl("tooltip_night", "Night")}`
                          : `☀ ${this._lbl("tooltip_day", "Day")}`
                      }
                    </span>
                  </div>
                  <div class="cc-tt-val">
                    ${formatMetricValue(hoverPt.v, this._metric, lang)}
                  </div>
                  ${
                    hoverPt.min !== undefined && hoverPt.max !== undefined
                      ? html`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_min_max", "Range")}:
                          ${formatMetricValue(hoverPt.min, this._metric, lang)} –
                          ${formatMetricValue(hoverPt.max, this._metric, lang)}
                        </div>
                      `
                      : nothing
                  }
                  ${
                    hoverTargetBand
                      ? html`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_target", "Target")}:
                          ${formatBandShort(hoverTargetBand, this._metric, lang)}
                        </div>
                      `
                      : nothing
                  }
                </div>
              `
              : html`
                <span
                  class="cc-dot-marker is-live"
                  style="left:${((lastXNum / PLOT_W) * 100).toFixed(2)}%;top:${((lastYNum / PLOT_H) * 100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
              `
          }
        </div>

        <div class="cc-x-axis" aria-hidden="true">
          ${xLabels.map((lbl) => html`<span>${lbl}</span>`)}
        </div>
      </div>

      <div class="cc-legend" style="--cc-accent:${accent}">
        ${
          targetRects.length > 0
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-band"></span>
                <span>
                  ${
                    showDayNightLegend
                      ? this._lbl("legend_day_night_band", "Current target band (day / night)")
                      : this._lbl("legend_target_band", "Current target band")
                  }
                </span>
              </span>
            `
            : nothing
        }
        ${
          darkIntervals.length > 0
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-dark"></span>
                <span>${this._lbl("legend_dark_period", "Dark period")}</span>
              </span>
            `
            : nothing
        }
        ${
          hardMaxY !== null
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-ceil"></span>
                <span>
                  ${
                    targets?.akf_cap_active
                      ? this._lbl("legend_akf_max_rh", "Mold / AKF ceiling")
                      : this._lbl("legend_hard_max_rh", "Mold ceiling")
                  }
                </span>
              </span>
            `
            : nothing
        }
        ${
          hasMinMax
            ? html`
              <span class="cc-leg-item">
                <span class="cc-swatch is-minmax"></span>
                <span>${this._lbl("legend_min_max", "Min–Max range")}</span>
              </span>
            `
            : nothing
        }
      </div>
    `;
  }

  protected override render(): TemplateResult {
    // Reference `_liveTick` so live sensor state changes trigger tab readout updates
    void this._liveTick;
    const showHeader = this._config.show_header !== false;
    const lang = this._meta?.language || this._resolvedLang();

    const isDe = resolveCardLangKey(this._hass, this._config.language) === "de";

    if (!this._meta) {
      if (this._error) {
        return html`
          <ha-card>
            <div class="cc-error" role="alert">${this._error}</div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:chart-line"></ha-icon>
            <span>
              ${this._lbl("loading", isDe ? "Lade Klimaverlauf…" : "Loading climate history…")}
            </span>
          </div>
        </ha-card>
      `;
    }

    if (!this._meta.found) {
      return html`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:information-outline"></ha-icon>
            <span>
              ${this._meta.empty_message || (isDe ? "Keine Growbox gefunden." : "No growbox found.")}
            </span>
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
        ${
          showHeader
            ? html`
              <div class="cc-head">
                <span class="cc-title">
                  <ha-icon icon="mdi:chart-bell-curve-cumulative"></ha-icon>
                  <span>${this._lbl("heading", "Climate history")}</span>
                </span>
              </div>
            `
            : nothing
        }

        <div
          class="cc-tabs"
          role="tablist"
          aria-label=${isDe ? "Klimamesswerte" : "Climate metrics"}
        >
          ${avail.map((m) => {
            const val = this._liveValueFor(m);
            const status = classifyMetricStatus(val, m, this._meta?.targets, isLightsOn);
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
          <div
            class="cc-ranges"
            role="group"
            aria-label=${isDe ? "Zeitraum" : "Time range"}
          >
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
        ${this._error ? html`<div class="cc-error" role="alert">${this._error}</div>` : nothing}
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
  documentationURL: "https://github.com/hahn-andreas/kraut-control/blob/main/docs/DASHBOARD.md",
});
