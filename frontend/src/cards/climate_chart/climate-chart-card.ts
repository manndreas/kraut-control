/**
 * Native Lit SVG Climate History Card (`custom:kraut-control-climate-chart-card`).
 *
 * Orchestrates WebSocket metadata push/fallback (`WidgetDataController`),
 * Recorder history & long-term statistics fetches (6h / 24h / 7d), multi-probe
 * series fetching, and interactive pointer/keyboard hover state, delegating
 * SVG geometry to `plot_model.ts` and templates to `renderers.ts`.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import {
  CLIMATE_CHART_I18N,
  type ClimateChartI18nKey,
} from "../../generated/i18n/climate_chart.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  KC_ALERT_BANNER_STYLES,
  KC_BULLET_GAUGE_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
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
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  dispatchMoreInfo,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import { renderBulletGauge, renderClimatePlotStage } from "./renderers.ts";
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
  formatBandShort,
  formatMetricValue,
  HISTORY_REFRESH_MS,
  isRecorderUnavailableError,
  isTimestampDark,
  type LightDarkSegment,
  type LiveMetricReading,
  MAX_DOWNSAMPLE_BUCKETS,
  METRIC_COLORS,
  METRIC_ICONS,
  type MetricStatus,
  type ProbeSpreadPoint,
  parseHistorySeries,
  parseStatisticsSeries,
  RANGE_HOURS,
  resolveDarkIntervals,
  resolveLiveMetricReading,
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
    KC_ALERT_BANNER_STYLES,
    KC_BUTTON_STYLES,
    KC_BULLET_GAUGE_STYLES,
    KC_CHIP_STYLES,
    KC_SEGMENTED_STYLES,
    CLIMATE_CHART_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _metric: { state: true },
    _range: { state: true },
    _series: { state: true },
    _probeSeries: { state: true },
    _showSensors: { state: true },
    _windowStartMs: { state: true },
    _windowEndMs: { state: true },
    _loadingSeries: { state: true },
    _recorderUnavailable: { state: true },
    _seriesError: { state: true },
    _hoverIdx: { state: true },
    _hoverViaKeyboard: { state: true },
    _liveTick: { state: true },
  };

  static getStubConfig(): ClimateChartCardConfig {
    return cardMeta("kraut-control-climate-chart-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-climate-chart-card");
  }

  private _lastLiveKey = "";
  private _settledSeriesKey = "";
  private _inFlightSeriesKey = "";
  private _seriesSeq = 0;
  private _metricChosenByUser = false;
  private _forceNextSeriesRefresh = false;
  private _seriesMetric: ClimateChartMetric = "vpd";
  private _seriesRange: ClimateChartRange = "24h";
  private _seriesWindowStartMs: number;
  private _seriesWindowEndMs: number;
  private readonly _poll = new IntervalController(this);
  private readonly _widget: WidgetDataController<ClimateTargetsPayload>;

  declare private _config: ClimateChartCardConfig;
  declare private _metric: ClimateChartMetric;
  declare private _range: ClimateChartRange;
  declare private _series: ClimateChartPoint[];
  declare private _probeSeries: Record<string, ClimateChartPoint[]>;
  declare private _showSensors: boolean;
  declare private _windowStartMs: number;
  declare private _windowEndMs: number;
  declare private _loadingSeries: boolean;
  declare private _recorderUnavailable: boolean;
  declare private _seriesError: string | null;
  declare private _hoverIdx: number | null;
  declare private _hoverViaKeyboard: boolean;
  declare private _liveTick: number;

  constructor() {
    super();
    this._config = {};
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
    this._loadingSeries = false;
    this._recorderUnavailable = false;
    this._seriesError = null;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._liveTick = 0;
    this._widget = new WidgetDataController<ClimateTargetsPayload>(this, {
      subscribeType: "kraut_control/subscribe_climate_targets",
      fallbackType: "kraut_control/climate_targets",
      retryCooldownMs: 15_000,
      getParams: () => {
        const params: Record<string, unknown> = { language: this._resolvedLang() };
        if (this._config.growbox) params.growbox = this._config.growbox;
        if (this._config.entity) params.entity_id = this._config.entity;
        return params;
      },
      getWatchKey: () => this._computeMetaWatchKey(),
      onData: (payload) => {
        const forceSeries = this._forceNextSeriesRefresh;
        this._forceNextSeriesRefresh = false;
        this._onMetaPayload(payload, forceSeries);
      },
      onSubscribedHass: () => {
        this._syncLiveTick();
      },
      onFallbackHass: () => {
        this._syncLiveTick();
        return false;
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this._poll.running) {
      this._poll.ensure(() => {
        if (!this._widget.data?.found) return;
        if (typeof document !== "undefined" && document.hidden) return;
        // When live push is active, targets stay fresh over WS; only re-query Recorder history.
        if (this._widget.isSubscribed) {
          void this._fetchSeries(true);
        } else {
          this._forceNextSeriesRefresh = true;
          void this._widget.refresh();
        }
      }, HISTORY_REFRESH_MS);
    }
    // Resume any history fetch that was cancelled while detached (no-ops when already settled).
    if (this._widget.data?.found) {
      void this._fetchSeries(false);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    // Invalidate in-flight history WS responses and clear stale loading flags on detach.
    this._seriesSeq += 1;
    this._inFlightSeriesKey = "";
    this._loadingSeries = false;
    this._poll.stop();
  }

  setConfig(config: ClimateChartCardConfig): void {
    const prevGrowbox = this._config.growbox || "";
    const prevEntity = this._config.entity || "";
    const prevLang = this._config.language || "";
    const prevMetricCfg = this._config.default_metric;
    const prevRangeCfg = this._config.default_range;
    const prevShowHeader = this._config.show_header;
    const prevSuppressMold = this._config.suppress_mold_alert_banner;
    this._config = config || {};
    const targetChanged =
      prevGrowbox !== (this._config.growbox || "") || prevEntity !== (this._config.entity || "");
    const langChanged = prevLang !== (this._config.language || "");

    if (
      this._config.default_metric === "vpd" ||
      this._config.default_metric === "temp" ||
      this._config.default_metric === "rh"
    ) {
      this._metric = this._config.default_metric;
      this._metricChosenByUser = false;
    } else if (prevMetricCfg !== undefined || targetChanged) {
      this._metric = "vpd";
      this._metricChosenByUser = false;
    }

    if (
      this._config.default_range === "6h" ||
      this._config.default_range === "24h" ||
      this._config.default_range === "7d"
    ) {
      this._range = this._config.default_range;
    } else if (prevRangeCfg !== undefined) {
      this._range = "24h";
    }

    // Pure presentation toggles (show_header / suppress_mold_alert_banner) don't need WS refetches.
    const displayOnlyChanged =
      !targetChanged &&
      !langChanged &&
      prevMetricCfg === this._config.default_metric &&
      prevRangeCfg === this._config.default_range &&
      (prevShowHeader !== this._config.show_header ||
        prevSuppressMold !== this._config.suppress_mold_alert_banner) &&
      Boolean(this._widget.data?.found);
    if (displayOnlyChanged) {
      return;
    }

    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._settledSeriesKey = "";
    this._seriesError = null;
    this._recorderUnavailable = false;
    if (targetChanged) {
      this._seriesSeq += 1;
      this._inFlightSeriesKey = "";
      this._series = [];
      this._probeSeries = {};
      this._showSensors = false;
      this._loadingSeries = false;
      this._lastLiveKey = "";
    }
    this._widget.resetForConfig(targetChanged, true);
  }

  set hass(hass: HomeAssistant | null) {
    this._widget.setHass(hass);
    if (hass) {
      this._syncLiveTick();
    }
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    let size = this._config.show_header !== false ? 7 : 6;
    const meta = this._widget.data;
    if (meta?.found) {
      const activeReading = this._readingFor(this._metric);
      const rhReading = this._readingFor("rh");
      const targets = meta.targets;
      if (activeReading.unavailable) size += 1;
      if (
        !this._config.suppress_mold_alert_banner &&
        !rhReading.unavailable &&
        rhReading.value !== null &&
        targets &&
        Number.isFinite(targets.hard_max_rh_pct) &&
        rhReading.value > targets.hard_max_rh_pct
      ) {
        size += 1;
      }
    }
    return size;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-climate-chart-card").gridOptions };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _lbl = (
    key: ClimateChartI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(CLIMATE_CHART_I18N, this._resolvedLang(), key, params);

  private _computeMetaWatchKey(): string {
    const states = this._widget.hass?.states;
    const phaseEid = this._widget.data?.entities?.phase || "";
    const statusEid = this._widget.data?.entities?.status || this._config.entity || "";
    const stPhase = phaseEid && states ? (states[phaseEid]?.state ?? "") : "";
    const stAttrs = statusEid && states ? states[statusEid]?.attributes : undefined;
    const stLights = stAttrs ? String(stAttrs.is_lights_on ?? "") : "";
    const stMode = stAttrs ? String(stAttrs.operating_mode ?? "") : "";
    return `${stPhase}|${stLights}|${stMode}`;
  }

  private _computeLiveKey(): string {
    const states = this._widget.hass?.states;
    const ents = this._widget.data?.entities;
    if (!states || !ents) return "";
    const v = ents.vpd ? (states[ents.vpd]?.state ?? "") : "";
    const t = ents.temp ? (states[ents.temp]?.state ?? "") : "";
    const r = ents.rh ? (states[ents.rh]?.state ?? "") : "";
    return `${v}|${t}|${r}`;
  }

  private _syncLiveTick(): void {
    const liveKey = this._computeLiveKey();
    if (liveKey !== this._lastLiveKey) {
      this._lastLiveKey = liveKey;
      this._liveTick += 1;
    }
  }

  private _availableMetrics(): ClimateChartMetric[] {
    const ents = this._widget.data?.entities;
    const list: ClimateChartMetric[] = [];
    if (ents?.vpd) list.push("vpd");
    if (ents?.temp) list.push("temp");
    if (ents?.rh) list.push("rh");
    return list;
  }

  private _readingFor(metric: ClimateChartMetric): LiveMetricReading {
    return resolveLiveMetricReading(metric, this._widget.hass?.states, this._widget.data);
  }

  private _onMetaPayload(payload: ClimateTargetsPayload, forceSeries: boolean): void {
    this._lastLiveKey = this._computeLiveKey();
    if (!payload.found) return;

    const avail = this._availableMetrics();
    const targets = payload.targets;
    const hasBand = (m: ClimateChartMetric): boolean => {
      if (!targets) return false;
      if (m === "vpd") return Boolean(targets.vpd_kpa);
      if (m === "temp") return Boolean(targets.day_temp_c || targets.night_temp_c);
      return Boolean(targets.rh_pct);
    };
    if (avail.length > 0 && !avail.includes(this._metric)) {
      this._metric = avail[0];
    } else if (
      !this._metricChosenByUser &&
      !this._config.default_metric &&
      !hasBand(this._metric)
    ) {
      // Without a target band on the current metric (drying/curing or manual axis switch),
      // automatically focus an actively regulated axis.
      const preferred: ClimateChartMetric[] = ["vpd", "temp", "rh"];
      const nextActive = preferred.find((m) => avail.includes(m) && hasBand(m));
      if (nextActive) {
        this._metric = nextActive;
      } else if (this._metric === "vpd" && avail.includes("temp")) {
        this._metric = "temp";
      }
    }
    void this._fetchSeries(forceSeries);
  }

  private async _fetchSeries(force: boolean): Promise<void> {
    const hass = this._widget.hass;
    const meta = this._widget.data;
    if (!hass || typeof hass.callWS !== "function" || !meta?.found) return;
    const entityId = meta.entities?.[this._metric];
    if (!entityId) {
      this._series = [];
      return;
    }

    const reqMetric = this._metric;
    const reqRange = this._range;
    const metricProbes = this._probesForMetric(reqMetric);
    const probeIds = metricProbes.length >= 2 ? metricProbes.map((p) => p.entity_id) : [];
    const fetchProbeIds = probeIds.filter((id) => id !== entityId);
    const seriesKey = `${entityId}|${reqRange}|${probeIds.join(",")}`;
    // Skip redundant refetches on periodic meta pushes once this key is settled or already in flight
    // (including empty history, missing Recorder, or error states).
    if (!force && (seriesKey === this._settledSeriesKey || seriesKey === this._inFlightSeriesKey)) {
      return;
    }
    this._inFlightSeriesKey = seriesKey;
    // Keep previous points dimmed (stale-while-revalidate) during metric/range switches
    // so the card never collapses to a skeleton and causes mobile scroll jumps.

    const seq = ++this._seriesSeq;
    this._loadingSeries = true;
    this._recorderUnavailable = false;
    this._seriesError = null;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;

    const nowMs = meta.server_now_utc ? (toEpochMs(meta.server_now_utc) ?? Date.now()) : Date.now();
    // Anchor end to the fresher of server_now_utc or local clock so live appends stay right-aligned.
    const endMs = Math.max(nowMs, Date.now());
    const startMs = endMs - RANGE_HOURS[reqRange] * 3_600_000;
    this._windowStartMs = startMs;
    this._windowEndMs = endMs;

    const allEntityIds = [entityId, ...fetchProbeIds];

    try {
      let parsed: ClimateChartPoint[];
      const nextProbes: Record<string, ClimateChartPoint[]> = {};
      if (reqRange === "7d") {
        const res = await hass.callWS<Record<string, unknown>>({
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
          nextProbes[pid] = pid === entityId ? parsed : parseStatisticsSeries(res, pid);
        }
      } else {
        const res = await hass.callWS<Record<string, unknown>>({
          type: "history/history_during_period",
          start_time: new Date(startMs).toISOString(),
          end_time: new Date(endMs).toISOString(),
          entity_ids: allEntityIds,
          include_start_time_state: true,
          minimal_response: true,
          no_attributes: true,
          significant_changes_only: false,
        });
        if (seq !== this._seriesSeq) return;
        parsed = downsampleSeries(
          parseHistorySeries(res, entityId, startMs),
          MAX_DOWNSAMPLE_BUCKETS,
        );
        for (const pid of probeIds) {
          nextProbes[pid] =
            pid === entityId
              ? parsed
              : downsampleSeries(parseHistorySeries(res, pid, startMs), MAX_DOWNSAMPLE_BUCKETS);
        }
      }
      this._settledSeriesKey = seriesKey;
      this._seriesMetric = reqMetric;
      this._seriesRange = reqRange;
      this._seriesWindowStartMs = startMs;
      this._seriesWindowEndMs = endMs;
      this._series = parsed;
      this._probeSeries = nextProbes;
    } catch (err) {
      if (seq !== this._seriesSeq) return;
      this._settledSeriesKey = seriesKey;
      this._seriesMetric = reqMetric;
      this._seriesRange = reqRange;
      this._seriesWindowStartMs = startMs;
      this._seriesWindowEndMs = endMs;
      this._series = [];
      this._probeSeries = {};
      if (isRecorderUnavailableError(err)) {
        this._recorderUnavailable = true;
      } else {
        this._seriesError = extractHaErrorMessage(err);
      }
    } finally {
      if (seq === this._seriesSeq) {
        this._inFlightSeriesKey = "";
        this._loadingSeries = false;
      }
    }
  }

  private _onRetryClick = (): void => {
    const hadSeriesError = this._seriesError !== null;
    this._seriesError = null;
    if (!this._widget.data || this._widget.error) {
      if (hadSeriesError) {
        this._forceNextSeriesRefresh = true;
      }
      this._widget.retry();
    } else {
      void this._fetchSeries(true);
    }
  };

  private _openMoreInfo(entityId: string | null | undefined): void {
    if (entityId) {
      dispatchMoreInfo(this, entityId);
    }
  }

  private _probesForMetric(metric: ClimateChartMetric): ClimateProbeInfo[] {
    if (metric === "vpd") return [];
    const raw = this._widget.data?.probes;
    if (!Array.isArray(raw)) return [];
    return raw.filter((p) => p.metric === metric);
  }

  private _toggleSensors = (): void => {
    this._showSensors = !this._showSensors;
  };

  private _selectMetric(metric: ClimateChartMetric): void {
    if (this._metric === metric) return;
    this._metric = metric;
    this._metricChosenByUser = true;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    void this._fetchSeries(false);
  }

  private _handleTabsKeydown(ev: KeyboardEvent, avail: readonly ClimateChartMetric[]): void {
    if (avail.length < 2) return;
    const curIdx = avail.indexOf(this._metric);
    if (curIdx === -1) return;
    let nextIdx: number | null = null;
    if (ev.key === "ArrowRight") nextIdx = (curIdx + 1) % avail.length;
    else if (ev.key === "ArrowLeft") nextIdx = (curIdx - 1 + avail.length) % avail.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = avail.length - 1;
    if (nextIdx === null) return;
    ev.preventDefault();
    const nextMetric = avail[nextIdx];
    this._selectMetric(nextMetric);
    const nextBtn = this.shadowRoot?.querySelector<HTMLButtonElement>(
      `button.cc-tab[data-metric="${nextMetric}"]`,
    );
    nextBtn?.focus();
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

  private _handlePointer = (ev: PointerEvent, points: ClimateChartPoint[]): void => {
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
  };

  private _handlePlotKeydown = (ev: KeyboardEvent, points: ClimateChartPoint[]): void => {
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
  };

  private _clearHover = (): void => {
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
  };

  private _renderTargetSummary(lang: string): string {
    const targets = this._widget.data?.targets;
    if (!targets) return "";
    const prefix = this._lbl("target_prefix");
    if (this._metric === "vpd") {
      if (!targets.vpd_kpa) return "";
      return `${prefix}: ${formatBandShort(targets.vpd_kpa, "vpd", lang)}`;
    }
    if (this._metric === "rh") {
      if (!targets.rh_pct) return "";
      return `${prefix}: ${formatBandShort(targets.rh_pct, "rh", lang)}`;
    }
    if (!targets.day_temp_c || !targets.night_temp_c) return "";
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

  private _statusLabelFor = (status: MetricStatus): string => {
    if (status === "neutral") return "";
    if (status === "above_ceiling") {
      return this._lbl(
        this._widget.data?.targets?.akf_cap_active
          ? "status_above_ceiling"
          : "status_above_mold_ceiling",
      );
    }
    return this._lbl(`status_${status}`);
  };

  private _renderAlerts(lang: string): TemplateResult | typeof nothing {
    const activeReading = this._readingFor(this._metric);
    const rhReading = this._readingFor("rh");
    const targets = this._widget.data?.targets;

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
      this._widget.data?.targets,
      isLightsOn,
      reading.unavailable,
    );
    const valStr = reading.unavailable
      ? this._lbl("unavailable_short")
      : formatMetricValue(reading.value, this._metric, lang);
    const statusStr = this._statusLabelFor(status);
    const valueSummary = statusStr ? `${valStr} (${statusStr})` : valStr;
    const minStr = formatMetricValue(bounds.min, this._metric, lang);
    const maxStr = formatMetricValue(bounds.max, this._metric, lang);
    if (!targetSummary) {
      return this._lbl("aria_chart_no_target", {
        metric: metricName,
        range: rangeName,
        value: valueSummary,
        min: minStr,
        max: maxStr,
      });
    }
    return this._lbl("aria_chart", {
      metric: metricName,
      range: rangeName,
      value: valueSummary,
      target: targetSummary,
      min: minStr,
      max: maxStr,
    });
  }

  protected override render(): TemplateResult {
    // Reference `_liveTick` so live sensor state changes trigger tab readout updates.
    void this._liveTick;
    const showHeader = this._config.show_header !== false;
    const meta = this._widget.data;
    const lang = this._config.language
      ? this._resolvedLang()
      : meta?.language || this._resolvedLang();
    const metaError = this._widget.error;

    if (!meta) {
      if (metaError) {
        return html`
          <ha-card>
            ${renderCardErrorBox({
              message: metaError,
              retryLabel: this._lbl("retry"),
              onRetry: this._onRetryClick,
              extraClass: "cc-error",
            })}
          </ha-card>
        `;
      }
      if (this._widget.loading) {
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
          ${renderCardEmptyState({ icon: "mdi:chart-line", message: this._lbl("loading") })}
        </ha-card>
      `;
    }

    if (!meta.found) {
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:information-outline",
            message: meta.empty_message || this._lbl("empty_growbox"),
          })}
        </ha-card>
      `;
    }

    const avail = this._availableMetrics();
    if (avail.length === 0) {
      return html`
        <ha-card>
          ${renderCardEmptyState({ icon: "mdi:thermometer-off", message: this._lbl("no_sensors") })}
        </ha-card>
      `;
    }

    const isLightsOn = meta.photoperiod?.is_lights_on ?? true;
    const targetSummary = this._renderTargetSummary(lang);
    const activeReading = this._readingFor(this._metric);
    const activeEntityId = meta.entities?.[this._metric] ?? null;
    const phaseEntityId = meta.entities?.phase ?? null;
    const points = this._effectiveSeries();
    const bounds = computeSeriesBounds(points);
    const plotMetric = points.length > 0 ? this._seriesMetric : this._metric;
    const plotRange = points.length > 0 ? this._seriesRange : this._range;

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
                  meta.phase_label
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
                                <span>${meta.phase_label}</span>
                                <ha-icon
                                  class="cc-open-hint"
                                  icon="mdi:open-in-new"
                                  aria-hidden="true"
                                ></ha-icon>
                              </button>
                            `
                            : html`
                              <span class="kc-badge cc-phase-badge">${meta.phase_label}</span>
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
          @keydown=${(e: KeyboardEvent) => this._handleTabsKeydown(e, avail)}
        >
          ${avail.map((m) => {
            const reading = this._readingFor(m);
            const status = classifyMetricStatus(
              reading.value,
              m,
              meta.targets,
              isLightsOn,
              reading.unavailable,
            );
            const active = this._metric === m;
            const tabLabel = this._lbl(`tab_${m}`);
            const statusTitle = this._statusLabelFor(status);
            return html`
              <button
                type="button"
                id="cc-tab-${m}"
                role="tab"
                class="cc-tab ${active ? "is-active" : ""}"
                style="--cc-accent:${METRIC_COLORS[m]}"
                aria-selected=${active ? "true" : "false"}
                aria-controls="cc-panel"
                tabindex=${active ? "0" : "-1"}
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
                          aria-hidden="true"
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
                ${statusTitle ? html`<span class="cc-sr-only">${statusTitle}</span>` : nothing}
              </button>
            `;
          })}
        </div>

        <div
          id="cc-panel"
          class="cc-panel"
          role="tabpanel"
          aria-labelledby="cc-tab-${this._metric}"
        >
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
                    class="kc-icon-btn cc-more-info-btn"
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

        ${renderBulletGauge({
          metric: this._metric,
          lang,
          isLightsOn,
          reading: activeReading,
          targets: meta.targets,
          lbl: this._lbl,
          statusLabelFor: this._statusLabelFor,
        })}

        ${renderClimatePlotStage({
          meta,
          lang,
          activeMetric: this._metric,
          plotMetric,
          plotRange,
          points,
          startMs: this._seriesWindowStartMs,
          endMs: this._effectiveEndMs(points),
          plotProbes: this._probesForMetric(plotMetric),
          probeSeries: this._probeSeries,
          showSensors: this._showSensors,
          loadingSeries: this._loadingSeries,
          recorderUnavailable: this._recorderUnavailable,
          seriesError: this._seriesError ?? metaError,
          hoverIdx: this._hoverIdx,
          hoverViaKeyboard: this._hoverViaKeyboard,
          chartAriaLabel: this._buildChartAriaLabel(
            lang,
            isLightsOn,
            activeReading,
            targetSummary,
            this._seriesMetric === this._metric ? bounds : null,
          ),
          lbl: this._lbl,
          onRetry: this._onRetryClick,
          onPointer: this._handlePointer,
          onKeydown: this._handlePlotKeydown,
          onClearHover: this._clearHover,
          onToggleSensors: this._toggleSensors,
        })}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-climate-chart-card", KrautControlClimateChartCard);
registerCustomCard(cardMeta("kraut-control-climate-chart-card").card);
