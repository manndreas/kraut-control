/**
 * Native Lit SVG Climate History Card (`custom:kraut-control-climate-chart-card`).
 *
 * Displays interactive 6h / 24h / 7d trend charts for Leaf VPD, Canopy Temperature,
 * and Canopy Humidity with:
 * - Shared HA-native card chrome (`KC_CARD_CHROME_STYLES`) with clickable phase badge,
 * - Top exception alert stack for unavailable live sensors or exceeded mold/AKF RH ceiling,
 * - Metric tabs with MDI icons, live readings, and accessible shape+color target status icons,
 * - Horizontal Target Bullet-Gauge with halo live needle (Blue | Green Target | Amber [| Red]),
 * - Observed window min–max span, `KC_SEGMENTED_STYLES` range switcher, and `more-info` button,
 * - Shaded emerald target band (split into day & night bands for Temperature),
 * - Harmonized indigo dark-period background shading aligned to DST-safe photoperiod windows,
 * - Dashed red mold / AKF humidity ceiling line,
 * - Compressed & uncompressed `history/history_during_period` support (6h / 24h)
 *   with peak-preserving min/max bucket downsampling,
 * - Long-term `recorder/statistics_during_period` support (7d) with min–max envelope,
 * - Interactive pointer/touch & keyboard (`Arrow`, `Shift+Arrow`, `Home`, `End`, `Escape`)
 *   crosshair tooltip with MDI day/night icons,
 * - Zero-CLS loading skeletons, error box with explicit Retry, and WS push updates via
 *   `kraut_control/subscribe_climate_targets`.
 */

import { html, LitElement, nothing, svg, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { WsSubscriptionController } from "../../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { CLIMATE_CHART_I18N, type ClimateChartI18nKey } from "../../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatPercent } from "../../shared/format.ts";
import {
  KC_ALERT_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_SEGMENTED_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateProbeInfo,
  ClimateTargetsPayload,
  HomeAssistant,
  NumberBand,
} from "../../types.ts";
import { cardMeta } from "../meta.ts";
import { dispatchMoreInfo, resolveCardLang, tCard } from "../shared.ts";
import {
  type BulletGaugeGeometry,
  type ClimateChartCardConfig,
  classifyMetricStatus,
  computeBulletGauge,
  computeControlSpreadBand,
  computeSeriesBounds,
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
  type LiveMetricReading,
  MAX_DOWNSAMPLE_BUCKETS,
  METRIC_COLORS,
  METRIC_ICONS,
  type MetricStatus,
  PLACEMENT_COLORS,
  PLACEMENT_DASH,
  PLOT_H,
  PLOT_W,
  type ProbeSpreadPoint,
  parseHistorySeries,
  parseStatisticsSeries,
  RANGE_HOURS,
  resolveDarkIntervals,
  resolveLiveMetricReading,
  resolveYTickDecimals,
  type SeriesBounds,
  STATUS_ICONS,
  sampleSeriesAtTimestamp,
  splitLightAndDarkSegments,
  toEpochMs,
  type YDomain,
} from "./series.ts";
import { CLIMATE_CHART_STYLES } from "./styles.ts";

export type {
  BulletGaugeGeometry,
  ClimateChartCardConfig,
  LightDarkSegment,
  LiveMetricReading,
  MetricStatus,
  ProbeSpreadPoint,
  SeriesBounds,
  YDomain,
};
export {
  classifyMetricStatus,
  computeBulletGauge,
  computeControlSpreadBand,
  computeSeriesBounds,
  computeYDomain,
  downsampleSeries,
  findNearestPointIndex,
  isRecorderUnavailableError,
  isTimestampDark,
  parseHistorySeries,
  parseStatisticsSeries,
  resolveDarkIntervals,
  resolveLiveMetricReading,
  sampleSeriesAtTimestamp,
  splitLightAndDarkSegments,
  toEpochMs,
};

export class KrautControlClimateChartCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_ALERT_STYLES,
    KC_SEGMENTED_STYLES,
    CLIMATE_CHART_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _meta: { state: true },
    _metric: { state: true },
    _range: { state: true },
    _series: { state: true },
    _probeSeries: { state: true },
    _showSensors: { state: true },
    _windowStartMs: { state: true },
    _windowEndMs: { state: true },
    _loadingMeta: { state: true },
    _loadingSeries: { state: true },
    _recorderUnavailable: { state: true },
    _error: { state: true },
    _hoverIdx: { state: true },
    _hoverViaKeyboard: { state: true },
    _liveTick: { state: true },
  };

  static getStubConfig(): ClimateChartCardConfig {
    return cardMeta(
      "kraut-control-climate-chart-card",
    ).stubConfig() as unknown as ClimateChartCardConfig;
  }

  private _hass: HomeAssistant | null = null;
  private _lastMetaKey = "";
  private _lastLiveKey = "";
  private _lastSeriesKey = "";
  private _metaSeq = 0;
  private _seriesSeq = 0;
  private _retryAfterMs = 0;
  private _metricChosenByUser = false;
  private _forceNextSeriesRefresh = false;
  private _seriesMetric: ClimateChartMetric = "vpd";
  private _seriesRange: ClimateChartRange = "24h";
  private _seriesWindowStartMs: number;
  private _seriesWindowEndMs: number;
  private readonly _poll = new IntervalController(this);
  private _wsSub: WsSubscriptionController<ClimateTargetsPayload>;

  declare private _config: ClimateChartCardConfig;
  declare private _meta: ClimateTargetsPayload | null;
  declare private _metric: ClimateChartMetric;
  declare private _range: ClimateChartRange;
  declare private _series: ClimateChartPoint[];
  declare private _probeSeries: Record<string, ClimateChartPoint[]>;
  declare private _showSensors: boolean;
  declare private _windowStartMs: number;
  declare private _windowEndMs: number;
  declare private _loadingMeta: boolean;
  declare private _loadingSeries: boolean;
  declare private _recorderUnavailable: boolean;
  declare private _error: string | null;
  declare private _hoverIdx: number | null;
  declare private _hoverViaKeyboard: boolean;
  declare private _liveTick: number;

  constructor() {
    super();
    this._config = {};
    this._meta = null;
    this._metric = "vpd";
    this._range = "24h";
    this._series = [];
    this._probeSeries = {};
    this._showSensors = false;
    const now = Date.now();
    this._windowEndMs = now;
    this._windowStartMs = now - 24 * 3_600_000;
    this._seriesWindowEndMs = this._windowEndMs;
    this._seriesWindowStartMs = this._windowStartMs;
    this._loadingMeta = false;
    this._loadingSeries = false;
    this._recorderUnavailable = false;
    this._error = null;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._liveTick = 0;
    this._wsSub = new WsSubscriptionController<ClimateTargetsPayload>(this, {
      subscribeType: "kraut_control/subscribe_climate_targets",
      fallbackType: "kraut_control/climate_targets",
      onData: (payload) => {
        const forceSeries = this._forceNextSeriesRefresh;
        this._forceNextSeriesRefresh = false;
        this._applyMetaPayload(payload, forceSeries);
      },
      onError: (err) => {
        this._forceNextSeriesRefresh = false;
        this._loadingMeta = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 30000;
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this._poll.running) {
      this._poll.ensure(() => {
        if (this._meta?.found && (typeof document === "undefined" || !document.hidden)) {
          void this._maybeRefreshMeta(true);
        }
      }, HISTORY_REFRESH_MS);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    // Invalidate in-flight metadata and history WS responses after disconnect.
    this._metaSeq += 1;
    this._seriesSeq += 1;
    this._poll.stop();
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
    this._hoverViaKeyboard = false;
    if (this._hass) {
      void this._maybeRefreshMeta();
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (!hass) {
      this._wsSub.sync(null, "", {});
      return;
    }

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

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-climate-chart-card").gridOptions };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
  }

  private _lbl(
    key: ClimateChartI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return tCard(CLIMATE_CHART_I18N, this._resolvedLang(), key, this._meta?.labels, params);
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

  private _readingFor(metric: ClimateChartMetric): LiveMetricReading {
    return resolveLiveMetricReading(metric, this._hass?.states, this._meta);
  }

  private _applyMetaPayload(payload: ClimateTargetsPayload, forceSeries: boolean): void {
    this._meta = payload;
    this._loadingMeta = false;
    this._error = null;
    this._retryAfterMs = 0;
    // Recompute keys with newly-discovered entity IDs to avoid an immediate redundant fetch.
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
      void this._fetchSeries(forceSeries);
    }
  }

  private _syncPushSubscription(force: boolean): boolean {
    if (!this._hass?.connection?.subscribeMessage) return false;
    if (!this._meta && !this._error) {
      this._loadingMeta = true;
    }
    if (force) {
      this._forceNextSeriesRefresh = true;
    }
    const lang = this._resolvedLang();
    const params: Record<string, unknown> = { language: lang };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    const key = `${lang}|${this._config.growbox || ""}|${this._config.entity || ""}`;
    if (force && !this._wsSub.isSubscribed) {
      this._wsSub.sync(null, "", {});
    }
    this._wsSub.sync(this._hass, key, params);
    if (force && this._wsSub.isSubscribed) {
      void this._wsSub.refresh();
    }
    return true;
  }

  private async _maybeRefreshMeta(force = false): Promise<void> {
    if (this._syncPushSubscription(force)) return;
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
      this._applyMetaPayload(payload, force);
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

    const reqMetric = this._metric;
    const reqRange = this._range;
    const metricProbes = this._probesForMetric(reqMetric);
    const probeIds =
      metricProbes.length >= 2
        ? metricProbes.map((p) => p.entity_id).filter((id) => id !== entityId)
        : [];
    const seriesKey = `${entityId}|${reqRange}|${probeIds.join(",")}`;
    const keyChanged = seriesKey !== this._lastSeriesKey;
    if (!force && !keyChanged && this._series.length > 0) {
      return;
    }
    this._lastSeriesKey = seriesKey;
    // Keep previous points dimmed (stale-while-revalidate) during metric/range switches
    // so the card never collapses to a skeleton and causes mobile scroll jumps (UX-01).

    const seq = ++this._seriesSeq;
    this._loadingSeries = true;
    this._recorderUnavailable = false;
    this._error = null;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;

    const nowMs = this._meta.server_now_utc
      ? (toEpochMs(this._meta.server_now_utc) ?? Date.now())
      : Date.now();
    // Anchor end to the fresher of server_now_utc or local clock so live appends stay right-aligned
    const endMs = Math.max(nowMs, Date.now());
    const startMs = endMs - RANGE_HOURS[reqRange] * 3_600_000;
    this._windowStartMs = startMs;
    this._windowEndMs = endMs;

    const allEntityIds = [entityId, ...probeIds];

    try {
      let parsed: ClimateChartPoint[];
      const nextProbes: Record<string, ClimateChartPoint[]> = {};
      if (reqRange === "7d") {
        const res = await this._hass.callWS<Record<string, unknown>>({
          type: "recorder/statistics_during_period",
          start_time: new Date(startMs).toISOString(),
          end_time: new Date(endMs).toISOString(),
          statistic_ids: allEntityIds,
          period: "hour",
          types: ["mean", "min", "max", "state"],
        });
        if (seq !== this._seriesSeq) return;
        parsed = parseStatisticsSeries(res, entityId);
        for (const pid of probeIds) {
          nextProbes[pid] = parseStatisticsSeries(res, pid);
        }
      } else {
        const res = await this._hass.callWS<Record<string, unknown>>({
          type: "history/history_during_period",
          start_time: new Date(startMs).toISOString(),
          end_time: new Date(endMs).toISOString(),
          entity_ids: allEntityIds,
          minimal_response: true,
          no_attributes: true,
          significant_changes_only: false,
        });
        if (seq !== this._seriesSeq) return;
        parsed = downsampleSeries(parseHistorySeries(res, entityId), MAX_DOWNSAMPLE_BUCKETS);
        for (const pid of probeIds) {
          nextProbes[pid] = downsampleSeries(parseHistorySeries(res, pid), MAX_DOWNSAMPLE_BUCKETS);
        }
      }
      this._seriesMetric = reqMetric;
      this._seriesRange = reqRange;
      this._seriesWindowStartMs = startMs;
      this._seriesWindowEndMs = endMs;
      this._series = parsed;
      this._probeSeries = nextProbes;
    } catch (err) {
      if (seq !== this._seriesSeq) return;
      this._seriesMetric = reqMetric;
      this._seriesRange = reqRange;
      this._seriesWindowStartMs = startMs;
      this._seriesWindowEndMs = endMs;
      this._series = [];
      this._probeSeries = {};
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

  private _onRetryClick(): void {
    this._retryAfterMs = 0;
    this._error = null;
    if (!this._meta) {
      this._lastMetaKey = "";
      void this._maybeRefreshMeta(true);
    } else {
      void this._fetchSeries(true);
    }
  }

  private _openMoreInfo(entityId: string | null | undefined): void {
    if (entityId) {
      dispatchMoreInfo(this, entityId);
    }
  }

  private _probesForMetric(metric: ClimateChartMetric): ClimateProbeInfo[] {
    if (metric === "vpd") return [];
    const raw = this._meta?.probes;
    if (!Array.isArray(raw)) return [];
    return raw.filter((p) => p.metric === metric);
  }

  private _toggleSensors(): void {
    this._showSensors = !this._showSensors;
  }

  private _selectMetric(metric: ClimateChartMetric): void {
    if (this._metric === metric) return;
    this._metric = metric;
    this._metricChosenByUser = true;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    void this._fetchSeries(false);
  }

  private _selectRange(range: ClimateChartRange): void {
    if (this._range === range) return;
    this._range = range;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    void this._fetchSeries(false);
  }

  private _effectiveSeries(): ClimateChartPoint[] {
    const pts = [...this._series];
    const plotMetric = this._series.length > 0 ? this._seriesMetric : this._metric;
    // Only append the active live reading when the cached series matches the active metric.
    if (plotMetric === this._metric && pts.length > 0) {
      const reading = this._readingFor(this._metric);
      if (!reading.unavailable && reading.value !== null) {
        const lastPt = pts[pts.length - 1];
        const nowMs = Math.max(this._seriesWindowEndMs, lastPt.t);
        // Extend the curve to "now" with the live reading if history lags by >15s.
        if (nowMs - lastPt.t > 15_000) {
          pts.push({ t: nowMs, v: reading.value });
        }
      }
    }
    return pts;
  }

  private _effectiveEndMs(points: readonly ClimateChartPoint[]): number {
    const endBase = this._series.length > 0 ? this._seriesWindowEndMs : this._windowEndMs;
    return points.length > 0 ? Math.max(endBase, points[points.length - 1].t) : endBase;
  }

  private _handlePointer(ev: PointerEvent, points: ClimateChartPoint[]): void {
    if (points.length === 0) return;
    const el = ev.currentTarget as HTMLElement | null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const startMs = this._series.length > 0 ? this._seriesWindowStartMs : this._windowStartMs;
    const endMs = this._effectiveEndMs(points);
    const targetMs = startMs + frac * (endMs - startMs);
    this._hoverViaKeyboard = false;
    this._hoverIdx = findNearestPointIndex(points, targetMs);
  }

  private _handlePlotKeydown(ev: KeyboardEvent, points: ClimateChartPoint[]): void {
    if (points.length === 0) return;
    if (ev.key === "Escape") {
      this._hoverIdx = null;
      this._hoverViaKeyboard = false;
      return;
    }
    if (ev.key === "Home") {
      ev.preventDefault();
      this._hoverViaKeyboard = true;
      this._hoverIdx = 0;
      return;
    }
    if (ev.key === "End") {
      ev.preventDefault();
      this._hoverViaKeyboard = true;
      this._hoverIdx = points.length - 1;
      return;
    }
    const step = ev.shiftKey ? 10 : 1;
    if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      this._hoverViaKeyboard = true;
      this._hoverIdx =
        this._hoverIdx === null ? points.length - 1 : Math.max(0, this._hoverIdx - step);
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      this._hoverViaKeyboard = true;
      this._hoverIdx =
        this._hoverIdx === null ? 0 : Math.min(points.length - 1, this._hoverIdx + step);
    }
  }

  private _renderTargetSummary(lang: string): string {
    const targets = this._meta?.targets;
    if (!targets) return "";
    const prefix = this._lbl("target_prefix");
    if (this._metric === "vpd") {
      if (!targets.vpd_kpa) return "";
      return `${prefix}: ${formatBandShort(targets.vpd_kpa, "vpd", lang)}`;
    }
    if (this._metric === "rh") {
      return `${prefix}: ${formatBandShort(targets.rh_pct, "rh", lang)}`;
    }
    const dayLbl = this._lbl("day_short");
    const nightLbl = this._lbl("night_short");
    const dayStr = formatBandShort(targets.day_temp_c, "temp", lang);
    const nightStr = formatBandShort(targets.night_temp_c, "temp", lang);
    if (dayStr === nightStr) {
      return `${prefix}: ${dayStr}`;
    }
    return `${dayLbl} ${dayStr} · ${nightLbl} ${nightStr}`;
  }

  private _metricTipText(): string {
    if (this._metric === "vpd") return this._lbl("tip_vpd");
    if (this._metric === "temp") return this._lbl("tip_temp");
    return this._lbl("tip_rh");
  }

  private _statusLabelFor(status: MetricStatus): string {
    if (status === "neutral") return "";
    return this._lbl(`status_${status}`);
  }

  private _renderErrorBox(extraClass = ""): TemplateResult {
    return html`
      <div class="kc-error-box cc-error ${extraClass}" role="alert">
        <span class="kc-error-msg">
          <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
          <span>${this._error}</span>
        </span>
        <button type="button" class="kc-retry-btn" @click=${this._onRetryClick}>
          <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
          <span>${this._lbl("retry")}</span>
        </button>
      </div>
    `;
  }

  private _renderAlerts(lang: string): TemplateResult | typeof nothing {
    const activeReading = this._readingFor(this._metric);
    const rhReading = this._readingFor("rh");
    const targets = this._meta?.targets;

    const alerts: Array<{ tone: "danger" | "warn"; icon: string; text: string }> = [];
    if (activeReading.unavailable) {
      alerts.push({
        tone: "warn",
        icon: "mdi:lan-disconnect",
        text: this._lbl("alert_sensor_unavailable"),
      });
    }
    if (
      !this._config.suppress_mold_alert_banner &&
      !rhReading.unavailable &&
      rhReading.value !== null &&
      targets &&
      Number.isFinite(targets.hard_max_rh_pct) &&
      rhReading.value > targets.hard_max_rh_pct
    ) {
      alerts.push({
        tone: "danger",
        icon: "mdi:water-alert",
        text: this._lbl(targets.akf_cap_active ? "alert_rh_ceiling" : "alert_rh_mold_ceiling", {
          value: formatMetricValue(rhReading.value, "rh", lang),
          max: formatMetricValue(targets.hard_max_rh_pct, "rh", lang),
        }),
      });
    }

    if (alerts.length === 0) return nothing;
    return html`
      <div class="kc-alerts cc-alerts" role="status" aria-live="polite">
        ${alerts.map(
          (a) => html`
            <div class="kc-alert-banner cc-alert-banner is-${a.tone}">
              <ha-icon icon=${a.icon} aria-hidden="true"></ha-icon>
              <span>${a.text}</span>
            </div>
          `,
        )}
      </div>
    `;
  }

  private _renderBulletGauge(
    lang: string,
    isLightsOn: boolean,
    reading: LiveMetricReading,
  ): TemplateResult | typeof nothing {
    const bullet = computeBulletGauge(
      this._metric,
      reading.value,
      this._meta?.targets,
      isLightsOn,
      reading.unavailable,
    );
    // Reserve the 14px + 14px bullet slot even when a metric has no target band (UX-01).
    if (!bullet) {
      return html`<div class="cc-bullet is-placeholder" aria-hidden="true"></div>`;
    }

    const metricName = this._lbl(`tab_${this._metric}`);
    const valText = reading.unavailable
      ? this._lbl("unavailable_short")
      : formatMetricValue(reading.value, this._metric, lang);
    const statusText = this._statusLabelFor(bullet.status) || "—";
    const bandText = formatBandShort([bullet.targetLow, bullet.targetHigh], this._metric, lang);
    const ariaText = this._lbl("aria_bullet", {
      metric: metricName,
      value: valText,
      status: statusText,
      target: bandText,
    });

    const highEndPct =
      bullet.ceilingPct !== null ? Math.max(bullet.highPct, bullet.ceilingPct) : 100;
    const highWidthPct = Math.max(0, highEndPct - bullet.highPct);
    const dangerWidthPct = bullet.ceilingPct !== null ? Math.max(0, 100 - highEndPct) : 0;

    return html`
      <div
        class="cc-bullet"
        style="--cc-accent:${METRIC_COLORS[this._metric]}"
        role="img"
        aria-label=${ariaText}
      >
        <div class="cc-bullet-track">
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
                  class="cc-bullet-needle is-${bullet.status}"
                  style="left:clamp(6px, ${bullet.needlePct.toFixed(2)}%, calc(100% - 6px))"
                  aria-hidden="true"
                ></span>
              `
            : nothing
        }
      </div>
    `;
  }

  private _buildChartAriaLabel(
    lang: string,
    isLightsOn: boolean,
    reading: LiveMetricReading,
    targetSummary: string,
    bounds: SeriesBounds | null,
  ): string {
    const metricName = this._lbl(`tab_${this._metric}`);
    const rangeName = this._lbl(`range_${this._range}`);
    if (!bounds) {
      return `${metricName} (${rangeName})`;
    }
    const status = classifyMetricStatus(
      reading.value,
      this._metric,
      this._meta?.targets,
      isLightsOn,
      reading.unavailable,
    );
    const valStr = reading.unavailable
      ? this._lbl("unavailable_short")
      : formatMetricValue(reading.value, this._metric, lang);
    const statusStr = this._statusLabelFor(status) || "—";
    return this._lbl("aria_chart", {
      metric: metricName,
      range: rangeName,
      value: valStr,
      status: statusStr,
      target: targetSummary || "—",
      min: formatMetricValue(bounds.min, this._metric, lang),
      max: formatMetricValue(bounds.max, this._metric, lang),
    });
  }

  private _renderChart(
    lang: string,
    isLightsOn: boolean,
    reading: LiveMetricReading,
    targetSummary: string,
    points: ClimateChartPoint[],
    bounds: SeriesBounds | null,
  ): TemplateResult {
    const meta = this._meta!;
    const isStale = this._loadingSeries && points.length > 0;
    const plotMetric = points.length > 0 ? this._seriesMetric : this._metric;
    const plotRange = points.length > 0 ? this._seriesRange : this._range;
    const accent = METRIC_COLORS[plotMetric];
    const errorOverlay = this._error
      ? html`<div class="cc-series-error-overlay">${this._renderErrorBox("cc-series-error")}</div>`
      : nothing;

    if (this._recorderUnavailable) {
      return html`
        <div class="cc-chart-stage" aria-busy="false">
          <div class="cc-plot-area">
            <div class="kc-empty-box cc-empty-box" data-state="recorder-unavailable">
              <ha-icon icon="mdi:database-off-outline" aria-hidden="true"></ha-icon>
              <span>${this._lbl("recorder_unavailable")}</span>
            </div>
            ${errorOverlay}
          </div>
          <div class="cc-legend is-placeholder" aria-hidden="true"></div>
        </div>
      `;
    }

    if (this._loadingSeries && points.length === 0) {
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
          <div class="cc-legend is-placeholder" aria-hidden="true"></div>
        </div>
      `;
    }

    if (points.length === 0) {
      return html`
        <div class="cc-chart-stage" aria-busy="false">
          <div class="cc-plot-area">
            ${
              this._error
                ? nothing
                : html`
                    <div class="kc-empty-box cc-empty-box" data-state="empty">
                      <ha-icon icon="mdi:chart-timeline-variant" aria-hidden="true"></ha-icon>
                      <span>${this._lbl("no_history")}</span>
                    </div>
                  `
            }
            ${errorOverlay}
          </div>
          <div class="cc-legend is-placeholder" aria-hidden="true"></div>
        </div>
      `;
    }

    const startMs = this._seriesWindowStartMs;
    const endMs = this._effectiveEndMs(points);
    const spanMs = Math.max(1, endMs - startMs);
    const plotProbes = this._probesForMetric(plotMetric);
    const probeEntries =
      plotProbes.length >= 2
        ? plotProbes
            .map((probe) => ({
              probe,
              pts: this._probeSeries[probe.entity_id] ?? [],
            }))
            .filter((entry) => entry.pts.length > 0)
        : [];
    const controlProbeSeries = probeEntries
      .filter((entry) => entry.probe.is_control)
      .map((entry) => entry.pts);
    const extraDomainSeries =
      this._showSensors && probeEntries.length > 0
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
    const targetRects: Array<{
      x: number;
      w: number;
      yTop: number;
      h: number;
      isNight: boolean;
    }> = [];
    const targets = meta.targets;
    if (targets) {
      if (plotMetric === "temp") {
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
      plotRange === "7d" && points.some((pt) => pt.min !== undefined && pt.max !== undefined);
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

    const spreadBandPts =
      controlProbeSeries.length >= 2 ? computeControlSpreadBand(points, controlProbeSeries) : [];
    let controlSpreadPath = "";
    if (spreadBandPts.length >= 2) {
      const upper = spreadBandPts.map(
        (pt, idx) => `${idx === 0 ? "M" : "L"}${xOf(pt.t).toFixed(1)},${yOf(pt.max).toFixed(1)}`,
      );
      const lower = [...spreadBandPts]
        .reverse()
        .map((pt) => `L${xOf(pt.t).toFixed(1)},${yOf(pt.min).toFixed(1)}`);
      controlSpreadPath = `${upper.join(" ")} ${lower.join(" ")} Z`;
    }
    const probeLinePaths =
      this._showSensors && probeEntries.length > 0
        ? probeEntries.map((entry) => ({
            probe: entry.probe,
            color: PLACEMENT_COLORS[entry.probe.placement] ?? "#9ca3af",
            dash: PLACEMENT_DASH[entry.probe.placement] ?? "",
            d: entry.pts
              .map(
                (pt, idx) =>
                  `${idx === 0 ? "M" : "L"}${xOf(pt.t).toFixed(1)},${yOf(pt.v).toFixed(1)}`,
              )
              .join(" "),
          }))
        : [];

    const hardMaxRh = plotMetric === "rh" && targets ? targets.hard_max_rh_pct : null;
    const hardMaxY =
      hardMaxRh !== null && hardMaxRh >= domain.min && hardMaxRh <= domain.max
        ? yOf(hardMaxRh)
        : null;

    const hoverPt =
      !isStale && this._hoverIdx !== null && this._hoverIdx >= 0 && this._hoverIdx < points.length
        ? points[this._hoverIdx]
        : null;
    const hoverX = hoverPt ? xOf(hoverPt.t) : 0;
    const hoverY = hoverPt ? yOf(hoverPt.v) : 0;
    const hoverDark = hoverPt ? isTimestampDark(hoverPt.t, darkIntervals) : false;
    const hoverTargetBand: NumberBand | null = !targets
      ? null
      : plotMetric === "vpd"
        ? targets.vpd_kpa
        : plotMetric === "rh"
          ? targets.rh_pct
          : hoverDark
            ? targets.night_temp_c
            : targets.day_temp_c;
    const tooltipOnLeft = hoverX > PLOT_W * 0.55;

    const xTicks: Array<{ pct: number; label: string; align: "start" | "mid" | "end" }> = [];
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
    const gradId = `cc-area-${plotMetric}`;

    const showDayNightLegend =
      plotMetric === "temp" &&
      targets &&
      (targets.day_temp_c[0] !== targets.night_temp_c[0] ||
        targets.day_temp_c[1] !== targets.night_temp_c[1]);

    const chartAriaLabel = this._buildChartAriaLabel(
      lang,
      isLightsOn,
      reading,
      targetSummary,
      this._seriesMetric === this._metric ? bounds : null,
    );

    const clampDotPos = (pctX: number, pctY: number): string =>
      `left:clamp(4px, ${pctX.toFixed(2)}%, calc(100% - 4px));top:clamp(4px, ${pctY.toFixed(2)}%, calc(100% - 4px));`;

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
              <span class="cc-y-sizer">${widestYTick}</span>
              ${domain.ticks.map((tick, idx) => {
                const topPct = ((domain.max - tick) / ySpan) * 100;
                const edgeCls =
                  idx === 0 && topPct < 3
                    ? "is-top"
                    : idx === domain.ticks.length - 1 && topPct > 97
                      ? "is-bottom"
                      : "";
                return html`
                  <span class="cc-y-tick ${edgeCls}" style="top:${topPct.toFixed(1)}%">
                    ${yTickLabels[idx]}
                  </span>
                `;
              })}
            </div>

            <div
              class="cc-plot-wrap"
              tabindex="0"
              role="img"
              aria-label=${chartAriaLabel}
              @pointermove=${(e: PointerEvent) => this._handlePointer(e, points)}
              @pointerdown=${(e: PointerEvent) => this._handlePointer(e, points)}
              @pointerleave=${() => {
                this._hoverIdx = null;
                this._hoverViaKeyboard = false;
              }}
              @pointercancel=${() => {
                this._hoverIdx = null;
                this._hoverViaKeyboard = false;
              }}
              @blur=${() => {
                this._hoverIdx = null;
                this._hoverViaKeyboard = false;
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
                    <stop offset="0%" stop-color=${accent} stop-opacity="0.22" />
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
                      fill="rgba(92, 107, 192, 0.14)"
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
                      stroke="rgba(127, 127, 127, 0.2)"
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
                  hardMaxY !== null
                    ? svg`
                      <line
                        class="cc-hard-max-line"
                        x1="0"
                        y1=${hardMaxY.toFixed(1)}
                        x2=${PLOT_W}
                        y2=${hardMaxY.toFixed(1)}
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

                ${
                  controlSpreadPath
                    ? svg`
                      <path
                        class="cc-spread-band"
                        d=${controlSpreadPath}
                        fill=${accent}
                        fill-opacity="0.13"
                      />
                    `
                    : nothing
                }

                ${probeLinePaths.map(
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
                      style=${clampDotPos((hoverX / PLOT_W) * 100, (hoverY / PLOT_H) * 100)}
                      aria-hidden="true"
                    ></span>
                    <div
                      class="cc-tooltip"
                      role=${this._hoverViaKeyboard ? "status" : nothing}
                      aria-live=${this._hoverViaKeyboard ? "polite" : nothing}
                      style=${tooltipOnLeft ? "left: 8px;" : "right: 8px;"}
                    >
                      <div class="cc-tt-time">
                        <span>${formatTooltipTime(hoverPt.t, plotRange, lang)}</span>
                        <span class="cc-tt-period ${hoverDark ? "is-night" : "is-day"}">
                          <ha-icon
                            icon=${hoverDark ? "mdi:weather-night" : "mdi:white-balance-sunny"}
                            aria-hidden="true"
                          ></ha-icon>
                          <span>
                            ${hoverDark ? this._lbl("tooltip_night") : this._lbl("tooltip_day")}
                          </span>
                        </span>
                      </div>
                      <div class="cc-tt-val">
                        ${formatMetricValue(hoverPt.v, plotMetric, lang)}
                      </div>
                      ${
                        hoverPt.min !== undefined && hoverPt.max !== undefined
                          ? html`
                            <div class="cc-tt-meta">
                              ${this._lbl("tooltip_min_max")}:
                              ${formatMetricValue(hoverPt.min, plotMetric, lang)} –
                              ${formatMetricValue(hoverPt.max, plotMetric, lang)}
                            </div>
                          `
                          : nothing
                      }
                      ${
                        hoverTargetBand
                          ? html`
                            <div class="cc-tt-meta">
                              ${this._lbl("tooltip_target")}:
                              ${formatBandShort(hoverTargetBand, plotMetric, lang)}
                            </div>
                          `
                          : nothing
                      }
                      ${
                        this._showSensors && probeEntries.length > 0
                          ? html`
                            <div class="cc-tt-probes">
                              ${probeEntries.map((entry) => {
                                const v = sampleSeriesAtTimestamp(entry.pts, hoverPt.t);
                                const col = PLACEMENT_COLORS[entry.probe.placement] ?? "#9ca3af";
                                return html`
                                  <div class="cc-tt-probe-row">
                                    <span class="cc-tt-probe-dot" style="background:${col}"></span>
                                    <span class="cc-tt-probe-lbl">${entry.probe.placement_label}</span>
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
                      style=${clampDotPos((lastXNum / PLOT_W) * 100, (lastYNum / PLOT_H) * 100)}
                      aria-hidden="true"
                    ></span>
                  `
              }
            </div>

            <div class="cc-x-wrap" aria-hidden="true">
              <div class="cc-x-ticks">
                ${xTicks.map(
                  (tk) => html`
                    <span
                      class="cc-x-tick ${tk.align === "end" ? "is-end" : ""}"
                      style="left:${tk.pct.toFixed(1)}%"
                    ></span>
                  `,
                )}
              </div>
              <div class="cc-x-axis">
                ${xTicks.map(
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

        <div class="cc-legend" style="--cc-accent:${accent}">
          <span class="cc-leg-item">
            <span class="cc-swatch is-line"></span>
            <span>
              ${hasMinMax ? this._lbl("legend_hourly_mean") : this._lbl("legend_measured")}
            </span>
          </span>
          ${
            hasMinMax
              ? html`
                <span class="cc-leg-item">
                  <span class="cc-swatch is-minmax"></span>
                  <span>${this._lbl("legend_min_max")}</span>
                </span>
              `
              : nothing
          }
          ${
            targetRects.length > 0
              ? html`
                <span class="cc-leg-item">
                  <span class="cc-swatch is-band"></span>
                  <span>
                    ${
                      showDayNightLegend
                        ? this._lbl("legend_day_night_band")
                        : this._lbl("legend_target_band")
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
                  <span>${this._lbl("legend_dark_period")}</span>
                </span>
              `
              : nothing
          }
          ${
            controlSpreadPath
              ? html`
                <span class="cc-leg-item">
                  <span class="cc-swatch is-spread"></span>
                  <span>${this._lbl("legend_probe_spread")}</span>
                </span>
              `
              : nothing
          }
          ${
            hardMaxY !== null && hardMaxRh !== null
              ? html`
                <span class="cc-leg-item">
                  <span class="cc-swatch is-ceil"></span>
                  <span>
                    ${
                      targets?.akf_cap_active
                        ? this._lbl("legend_akf_max_rh")
                        : this._lbl("legend_hard_max_rh")
                    }
                    (${formatMetricValue(hardMaxRh, "rh", lang)})
                  </span>
                  <kc-tooltip
                    .text=${this._lbl(
                      targets?.akf_cap_active ? "tip_akf_ceiling" : "tip_mold_ceiling",
                    )}
                  ></kc-tooltip>
                </span>
              `
              : nothing
          }
          ${this._renderStratificationChip(lang)}
          ${
            plotProbes.length >= 2
              ? html`
                <button
                  type="button"
                  class="cc-sensors-toggle ${this._showSensors ? "is-active" : ""}"
                  aria-pressed=${this._showSensors ? "true" : "false"}
                  data-action="toggle-sensors"
                  @click=${() => this._toggleSensors()}
                >
                  <ha-icon icon="mdi:thermometer-lines" aria-hidden="true"></ha-icon>
                  <span>${this._lbl("toggle_sensors")}</span>
                </button>
              `
              : nothing
          }
          ${
            this._showSensors && plotProbes.length >= 2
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

  private _renderStratificationChip(lang: string): TemplateResult | typeof nothing {
    const strat = this._meta?.stratification;
    if (!strat) return nothing;
    const hasTemp = typeof strat.temp_delta_c === "number" && Number.isFinite(strat.temp_delta_c);
    const hasRh = typeof strat.rh_delta_pct === "number" && Number.isFinite(strat.rh_delta_pct);
    if (!hasTemp && !hasRh) return nothing;

    const detailParts: string[] = [];
    if (
      hasTemp &&
      typeof strat.temp_top_c === "number" &&
      typeof strat.temp_bottom_c === "number"
    ) {
      detailParts.push(
        this._lbl("stratification_top_bottom", {
          top: formatMetricValue(strat.temp_top_c, "temp", lang),
          bottom: formatMetricValue(strat.temp_bottom_c, "temp", lang),
        }),
      );
    }
    if (hasRh && typeof strat.rh_top_pct === "number" && typeof strat.rh_bottom_pct === "number") {
      detailParts.push(
        this._lbl("stratification_top_bottom", {
          top: formatMetricValue(strat.rh_top_pct, "rh", lang),
          bottom: formatMetricValue(strat.rh_bottom_pct, "rh", lang),
        }),
      );
    }
    const showRhPrimary = (this._metric === "rh" && hasRh) || !hasTemp;
    const chipLabel = showRhPrimary
      ? this._lbl("stratification_rh_chip", {
          delta: formatPercent(Math.abs(strat.rh_delta_pct!), 0, lang),
        })
      : this._lbl("stratification_chip", {
          delta: `${formatNum(Math.abs(strat.temp_delta_c!), lang, 1)} °C`,
        });
    const tipText = this._lbl("stratification_tip", {
      detail: detailParts.join(" · ") || chipLabel,
    });
    return html`
      <span
        class="cc-strat-chip ${strat.is_stratified ? "is-warn" : ""}"
        data-stratified=${strat.is_stratified ? "true" : "false"}
      >
        <ha-icon icon="mdi:swap-vertical" aria-hidden="true"></ha-icon>
        <span>${chipLabel}</span>
        <kc-tooltip .text=${tipText}></kc-tooltip>
      </span>
    `;
  }

  protected override render(): TemplateResult {
    // Reference `_liveTick` so live sensor state changes trigger tab readout updates
    void this._liveTick;
    const showHeader = this._config.show_header !== false;
    const lang = this._meta?.language || this._resolvedLang();

    if (!this._meta) {
      if (this._error) {
        return html`<ha-card>${this._renderErrorBox()}</ha-card>`;
      }
      if (this._loadingMeta) {
        return html`
          <ha-card>
            <div class="kc-skeleton" aria-busy="true" aria-label=${this._lbl("loading")}>
              <div class="cc-skel-tabs">
                <div class="kc-skel-box cc-skel-tab"></div>
                <div class="kc-skel-box cc-skel-tab"></div>
                <div class="kc-skel-box cc-skel-tab"></div>
              </div>
              <div class="kc-skel-row">
                <div class="kc-skel-box" style="width: 46%;"></div>
                <div class="kc-skel-box" style="width: 34%; height: 28px;"></div>
              </div>
              <div class="kc-skel-box cc-skel-bullet"></div>
              <div class="kc-skel-box cc-skel-plot"></div>
            </div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          <div class="kc-empty-state">
            <ha-icon icon="mdi:chart-line" aria-hidden="true"></ha-icon>
            <span>${this._lbl("loading")}</span>
          </div>
        </ha-card>
      `;
    }

    if (!this._meta.found) {
      return html`
        <ha-card>
          <div class="kc-empty-state">
            <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
            <span>${this._meta.empty_message || this._lbl("empty_growbox")}</span>
          </div>
        </ha-card>
      `;
    }

    const avail = this._availableMetrics();
    if (avail.length === 0) {
      return html`
        <ha-card>
          <div class="kc-empty-state">
            <ha-icon icon="mdi:thermometer-off" aria-hidden="true"></ha-icon>
            <span>${this._lbl("no_sensors")}</span>
          </div>
        </ha-card>
      `;
    }

    const isLightsOn = this._meta.photoperiod?.is_lights_on ?? true;
    const targetSummary = this._renderTargetSummary(lang);
    const activeReading = this._readingFor(this._metric);
    const activeEntityId = this._meta.entities?.[this._metric] ?? null;
    const phaseEntityId = this._meta.entities?.phase ?? null;
    const points = this._effectiveSeries();
    const bounds = computeSeriesBounds(points);

    return html`
      <ha-card>
        ${
          showHeader
            ? html`
              <div class="kc-card-header">
                <span class="kc-card-title">
                  <ha-icon
                    icon="mdi:chart-bell-curve-cumulative"
                    aria-hidden="true"
                  ></ha-icon>
                  <span>${this._lbl("heading")}</span>
                </span>
                ${
                  this._meta.phase_label
                    ? html`
                      <div class="kc-card-header-badges">
                        ${
                          phaseEntityId
                            ? html`
                              <button
                                type="button"
                                class="kc-badge cc-phase-btn"
                                title=${this._lbl("open_phase_details")}
                                @click=${() => this._openMoreInfo(phaseEntityId)}
                              >
                                <span>${this._meta.phase_label}</span>
                                <ha-icon
                                  class="cc-open-hint"
                                  icon="mdi:open-in-new"
                                  aria-hidden="true"
                                ></ha-icon>
                              </button>
                            `
                            : html`
                              <span class="kc-badge cc-phase-badge">
                                ${this._meta.phase_label}
                              </span>
                            `
                        }
                      </div>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        ${this._renderAlerts(lang)}

        <div
          class="cc-tabs"
          role="tablist"
          aria-label=${this._lbl("aria_metrics")}
        >
          ${avail.map((m) => {
            const reading = this._readingFor(m);
            const status = classifyMetricStatus(
              reading.value,
              m,
              this._meta?.targets,
              isLightsOn,
              reading.unavailable,
            );
            const active = this._metric === m;
            const tabLabel = this._lbl(`tab_${m}`);
            const statusTitle = this._statusLabelFor(status);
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
                  <span class="cc-tab-label">
                    <ha-icon
                      class="cc-tab-icon"
                      icon=${METRIC_ICONS[m]}
                      aria-hidden="true"
                    ></ha-icon>
                    <span class="cc-tab-name">${tabLabel}</span>
                  </span>
                  ${
                    status !== "neutral"
                      ? html`
                        <span
                          class="cc-status-ind is-${status}"
                          title=${statusTitle}
                          role="img"
                          aria-label=${statusTitle}
                        >
                          <ha-icon icon=${STATUS_ICONS[status]} aria-hidden="true"></ha-icon>
                        </span>
                      `
                      : nothing
                  }
                </span>
                <span class="cc-tab-val ${reading.unavailable ? "is-unavailable" : ""}">
                  ${
                    reading.unavailable
                      ? this._lbl("unavailable_short")
                      : formatMetricValue(reading.value, m, lang)
                  }
                </span>
              </button>
            `;
          })}
        </div>

        <div class="cc-toolbar">
          <div class="cc-meta-col">
            <span class="cc-target-summary">${
              targetSummary
                ? html`<span>${targetSummary}</span><kc-tooltip .text=${this._metricTipText()}></kc-tooltip>`
                : nothing
            }</span>
            <span class="cc-window-span">${
              bounds && this._seriesMetric === this._metric
                ? this._lbl("window_span", {
                    range: this._lbl(`range_${this._seriesRange}`),
                    band: formatBandShort([bounds.min, bounds.max], this._metric, lang),
                  })
                : nothing
            }</span>
          </div>

          <div class="cc-controls">
            <div
              class="kc-segmented cc-ranges"
              role="group"
              aria-label=${this._lbl("aria_range")}
            >
              ${(["6h", "24h", "7d"] as const).map((r) => {
                const active = this._range === r;
                return html`
                  <button
                    type="button"
                    class="kc-seg-btn cc-range-btn ${active ? "is-active" : ""}"
                    aria-pressed=${active ? "true" : "false"}
                    data-range=${r}
                    @click=${() => this._selectRange(r)}
                  >
                    ${this._lbl(`range_${r}`)}
                  </button>
                `;
              })}
            </div>
            ${
              activeEntityId
                ? html`
                  <button
                    type="button"
                    class="cc-more-info-btn"
                    title=${this._lbl("open_details")}
                    aria-label=${this._lbl("open_details")}
                    @click=${() => this._openMoreInfo(activeEntityId)}
                  >
                    <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                  </button>
                `
                : nothing
            }
          </div>
        </div>

        ${this._renderBulletGauge(lang, isLightsOn, activeReading)}
        ${this._renderChart(lang, isLightsOn, activeReading, targetSummary, points, bounds)}
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-climate-chart-card", KrautControlClimateChartCard);
registerCustomCard(cardMeta("kraut-control-climate-chart-card").card);
