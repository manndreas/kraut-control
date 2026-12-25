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
import { isGermanLang } from "../../shared/format.ts";
import {
  KC_ALERT_BANNER_STYLES,
  KC_BULLET_GAUGE_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_SEGMENTED_STYLES,
  KC_TOKENS,
  KC_X_AXIS_STYLES,
} from "../../styles/tokens.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateChartRange,
  ClimateProbeInfo,
  ClimateRoomDiagnostics,
  ClimateTargetsPayload,
  ClimateTargetsScope,
  HomeAssistant,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  dispatchMoreInfo,
  handleRovingTabKeydown,
  renderCardEmptyState,
  renderCardErrorBox,
  renderCardHeader,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import { renderBulletGauge, renderClimatePlotStage } from "./renderers.ts";
import {
  type ClimateChartCardConfig,
  classifyMetricStatus,
  computeSeriesBounds,
  downsampleSeries,
  findNearestPointIndex,
  formatBandShort,
  formatMetricValue,
  formatNum,
  HISTORY_REFRESH_MS,
  isRecorderUnavailableError,
  type LiveMetricReading,
  MAX_DOWNSAMPLE_BUCKETS,
  METRIC_COLORS,
  METRIC_ICONS,
  type MetricStatus,
  parseFiniteState,
  parseHistorySeries,
  parseStatisticsSeries,
  RANGE_HOURS,
  resolveLiveMetricReading,
  type SeriesBounds,
  STATUS_ICONS,
  toEpochMs,
} from "./series.ts";
import { CLIMATE_CHART_STYLES } from "./styles.ts";

export class KrautControlClimateChartCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_ALERT_BANNER_STYLES,
    KC_BUTTON_STYLES,
    KC_BULLET_GAUGE_STYLES,
    KC_CHIP_STYLES,
    KC_SEGMENTED_STYLES,
    KC_X_AXIS_STYLES,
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
        const params = buildStandardWsParams(this._resolvedLang(), this._config);
        const scope = this._normalizedScope();
        if (scope) {
          params.scope = scope;
        }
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
      this._poll.ensure(
        () => {
          if (!this._widget.data?.found) return;
          // When live push is active, targets stay fresh over WS; only re-query Recorder history.
          if (this._widget.isSubscribed) {
            void this._fetchSeries(true);
          } else {
            this._forceNextSeriesRefresh = true;
            void this._widget.refresh();
          }
        },
        HISTORY_REFRESH_MS,
        { pauseWhenHidden: true },
      );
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
  }

  setConfig(config: ClimateChartCardConfig): void {
    const prevGrowbox = this._config.growbox || "";
    const prevEntity = this._config.entity || "";
    const prevScope = this._normalizedScope();
    const prevLang = this._config.language || "";
    const prevMetricCfg = this._config.default_metric;
    const prevRangeCfg = this._config.default_range;
    this._config = config || {};
    const nextScope = this._normalizedScope();
    const targetChanged =
      prevGrowbox !== (this._config.growbox || "") || prevEntity !== (this._config.entity || "");
    const scopeChanged = prevScope !== nextScope;
    const resetTarget = targetChanged || scopeChanged;
    const langChanged = prevLang !== (this._config.language || "");

    if (
      this._config.default_metric === "vpd" ||
      this._config.default_metric === "temp" ||
      this._config.default_metric === "rh"
    ) {
      this._metric = this._config.default_metric;
      this._metricChosenByUser = false;
    } else if (prevMetricCfg !== undefined || resetTarget) {
      this._metric = nextScope === "lung_room" ? "temp" : "vpd";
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

    // Identical or pure presentation toggles don't need WS refetches once loaded.
    if (
      !resetTarget &&
      !langChanged &&
      prevMetricCfg === this._config.default_metric &&
      prevRangeCfg === this._config.default_range &&
      this._widget.data?.found
    ) {
      return;
    }

    // Changing only default_metric / default_range while meta is already loaded must fetch
    // the new Recorder series directly (resetForConfig skips refresh under live WS push).
    if (!resetTarget && !langChanged && this._widget.data?.found) {
      const avail = this._availableMetrics();
      if (avail.length > 0 && !avail.includes(this._metric)) {
        this._metric = avail[0];
      }
      this._hoverIdx = null;
      this._hoverViaKeyboard = false;
      this._settledSeriesKey = "";
      this._seriesError = null;
      this._recorderUnavailable = false;
      void this._fetchSeries(false);
      return;
    }

    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._settledSeriesKey = "";
    this._seriesError = null;
    this._recorderUnavailable = false;
    if (resetTarget) {
      this._seriesSeq += 1;
      this._inFlightSeriesKey = "";
      this._series = [];
      this._probeSeries = {};
      this._showSensors = false;
      this._loadingSeries = false;
      this._lastLiveKey = "";
    }
    this._widget.resetForConfig(resetTarget, true);
  }

  set hass(hass: HomeAssistant | null) {
    this._widget.setHass(hass);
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
      if (!this._config.suppress_mold_alert_banner && activeReading.unavailable) size += 1;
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
      if (this._hasRoomDiagnostics(meta.room_diagnostics)) {
        size += 1;
      }
    }
    return size;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-climate-chart-card").gridOptions };
  }

  private _normalizedScope(): ClimateTargetsScope | undefined {
    return this._config.scope === "lung_room" || this._config.scope === "growbox"
      ? this._config.scope
      : undefined;
  }

  private _isLungRoom(): boolean {
    return this._normalizedScope() === "lung_room" || this._widget.data?.scope === "lung_room";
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
    const stObj = statusEid && states ? states[statusEid] : undefined;
    const stState = stObj?.state ?? "";
    const stAttrs = stObj?.attributes;
    const stLights = stAttrs ? String(stAttrs.is_lights_on ?? "") : "";
    const stMode = stAttrs ? String(stAttrs.operating_mode ?? "") : "";
    const stMaxRoomRh = stAttrs ? String(stAttrs.effective_max_room_rh_pct ?? "") : "";
    const stPreCool = stAttrs ? String(stAttrs.pre_cooling_target_temp_c ?? "") : "";
    return `${stPhase}|${stState}|${stLights}|${stMode}|${stMaxRoomRh}|${stPreCool}`;
  }

  private _computeLiveKey(): string {
    const states = this._widget.hass?.states;
    const meta = this._widget.data;
    const ents = meta?.entities;
    if (!states || !ents) return "";
    const v = ents.vpd ? (states[ents.vpd]?.state ?? "") : "";
    const t = ents.temp ? (states[ents.temp]?.state ?? "") : "";
    const r = ents.rh ? (states[ents.rh]?.state ?? "") : "";
    const diag = meta?.room_diagnostics;
    if (!diag) return `${v}|${t}|${r}`;
    const dp = diag.dew_point_entity_id ? (states[diag.dew_point_entity_id]?.state ?? "") : "";
    const ah = diag.abs_humidity_entity_id
      ? (states[diag.abs_humidity_entity_id]?.state ?? "")
      : "";
    const deltas = Array.isArray(diag.moisture_deltas)
      ? diag.moisture_deltas
          .map((d) => (d.entity_id ? (states[d.entity_id]?.state ?? "") : ""))
          .join(",")
      : "";
    return `${v}|${t}|${r}|${dp}|${ah}|${deltas}`;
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
    const order: readonly ClimateChartMetric[] = this._isLungRoom()
      ? ["temp", "rh", "vpd"]
      : ["vpd", "temp", "rh"];
    return order.filter((m) => Boolean(ents?.[m]));
  }

  private _metricTabLabel(metric: ClimateChartMetric, isLungRoom: boolean): string {
    if (isLungRoom && metric === "vpd") {
      return this._lbl("tab_air_vpd");
    }
    return this._lbl(`tab_${metric}`);
  }

  private _readingFor(metric: ClimateChartMetric): LiveMetricReading {
    return resolveLiveMetricReading(metric, this._widget.hass?.states, this._widget.data);
  }

  private _onMetaPayload(payload: ClimateTargetsPayload, forceSeries: boolean): void {
    this._lastLiveKey = this._computeLiveKey();
    if (!payload.found) {
      this._hoverIdx = null;
      this._hoverViaKeyboard = false;
      return;
    }

    const isLungRoom = this._isLungRoom();
    const avail = this._availableMetrics();
    if (avail.length === 0) {
      this._hoverIdx = null;
      this._hoverViaKeyboard = false;
    }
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
      // Without a target band on the current metric (drying/curing, Lung Room, or manual axis switch),
      // automatically focus an actively regulated axis.
      const preferred: ClimateChartMetric[] = isLungRoom
        ? ["temp", "rh", "vpd"]
        : ["vpd", "temp", "rh"];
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
        this._seriesError = extractHaErrorMessage(err, undefined, this._resolvedLang());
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
    handleRovingTabKeydown(ev, avail, this._metric, (nextMetric) => {
      this._selectMetric(nextMetric);
      const nextBtn = this.shadowRoot?.querySelector<HTMLButtonElement>(
        `button.cc-tab[data-metric="${nextMetric}"]`,
      );
      nextBtn?.focus();
    });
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

  private _renderTargetSummary(lang: string, isLungRoom: boolean): string {
    const targets = this._widget.data?.targets;
    if (!targets) return "";
    const prefix = this._lbl("target_prefix");
    if (this._metric === "vpd") {
      if (!targets.vpd_kpa) return "";
      return `${prefix}: ${formatBandShort(targets.vpd_kpa, "vpd", lang)}`;
    }
    if (this._metric === "rh") {
      if (targets.rh_pct) {
        return `${prefix}: ${formatBandShort(targets.rh_pct, "rh", lang)}`;
      }
      if (isLungRoom && Number.isFinite(targets.hard_max_rh_pct)) {
        return this._lbl("room_mold_ceiling", {
          max: formatMetricValue(targets.hard_max_rh_pct, "rh", lang),
        });
      }
      return "";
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

  private _metricTipText(isLungRoom: boolean): string {
    if (isLungRoom) {
      if (this._metric === "vpd") return this._lbl("tip_air_vpd");
      if (this._metric === "temp") return this._lbl("tip_room_temp");
      return this._lbl("tip_room_rh");
    }
    if (this._metric === "vpd") return this._lbl("tip_vpd");
    if (this._metric === "temp") return this._lbl("tip_temp");
    return this._lbl("tip_rh");
  }

  private _resolveDiagValue(
    entityId: string | null | undefined,
    fallback: number | null,
  ): number | null {
    const states = this._widget.hass?.states;
    if (entityId && states && entityId in states) {
      const rawState = states[entityId]?.state;
      const normalized = typeof rawState === "string" ? rawState.trim().toLowerCase() : "";
      if (normalized === "unavailable" || normalized === "unknown") {
        return null;
      }
      const parsed = parseFiniteState(rawState);
      if (parsed !== null) return parsed;
    }
    return typeof fallback === "number" && Number.isFinite(fallback) ? fallback : null;
  }

  private _hasRoomDiagnostics(diag: ClimateRoomDiagnostics | undefined): boolean {
    if (!diag) return false;
    if (this._resolveDiagValue(diag.dew_point_entity_id, diag.dew_point_c) !== null) return true;
    if (this._resolveDiagValue(diag.abs_humidity_entity_id, diag.abs_humidity_g_m3) !== null) {
      return true;
    }
    if (Array.isArray(diag.moisture_deltas)) {
      for (const item of diag.moisture_deltas) {
        if (this._resolveDiagValue(item.entity_id, item.delta_g_m3) !== null) return true;
      }
    }
    return false;
  }

  private _renderRoomDiagChip(
    kind: string,
    icon: string,
    label: string,
    valStr: string,
    entityId: string | null | undefined,
  ): TemplateResult {
    if (entityId) {
      return html`
        <button
          type="button"
          class="kc-chip cc-diag-chip"
          data-diag=${kind}
          title=${this._lbl("open_details")}
          @click=${() => dispatchMoreInfo(this, entityId)}
        >
          <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
          <span class="cc-diag-lbl">${label}</span>
          <span class="cc-diag-val kc-tabular">${valStr}</span>
          <ha-icon class="kc-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
        </button>
      `;
    }
    return html`
      <span class="kc-chip cc-diag-chip is-static" data-diag=${kind}>
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <span class="cc-diag-lbl">${label}</span>
        <span class="cc-diag-val kc-tabular">${valStr}</span>
      </span>
    `;
  }

  private _renderRoomDiagnostics(
    diag: ClimateRoomDiagnostics | undefined,
    lang: string,
  ): TemplateResult | typeof nothing {
    if (!diag) return nothing;
    const dewPoint = this._resolveDiagValue(diag.dew_point_entity_id, diag.dew_point_c);
    const absHumidity = this._resolveDiagValue(diag.abs_humidity_entity_id, diag.abs_humidity_g_m3);
    const deltas = Array.isArray(diag.moisture_deltas)
      ? diag.moisture_deltas
          .map((item) => ({
            growbox: item.growbox,
            entityId: item.entity_id,
            val: this._resolveDiagValue(item.entity_id, item.delta_g_m3),
          }))
          .filter(
            (
              entry,
            ): entry is { growbox: string; entityId: string | null | undefined; val: number } =>
              entry.val !== null,
          )
      : [];

    if (dewPoint === null && absHumidity === null && deltas.length === 0) {
      return nothing;
    }

    const sp = isGermanLang(lang) ? "\u00a0" : " ";
    const multiTent = deltas.length >= 2;
    return html`
      <div
        class="cc-room-diag"
        role="group"
        aria-label=${this._lbl("room_diag_region_label")}
        data-room-diag="true"
      >
        ${
          dewPoint !== null
            ? this._renderRoomDiagChip(
                "dew_point",
                "mdi:thermometer-water",
                this._lbl("room_dew_point"),
                `${formatNum(dewPoint, lang, 1)}${sp}°C`,
                diag.dew_point_entity_id,
              )
            : nothing
        }
        ${
          absHumidity !== null
            ? this._renderRoomDiagChip(
                "abs_humidity",
                "mdi:water-opacity",
                this._lbl("room_abs_humidity"),
                `${formatNum(absHumidity, lang, 1)}${sp}g/m³`,
                diag.abs_humidity_entity_id,
              )
            : nothing
        }
        ${deltas.map((entry) => {
          const deltaLabel = multiTent
            ? this._lbl("room_moisture_delta_tent", { growbox: entry.growbox })
            : this._lbl("room_moisture_delta");
          const rounded = Number(entry.val.toFixed(1));
          const sign = rounded > 0 ? "+" : "";
          const valStr = `${sign}${formatNum(entry.val, lang, 1)}${sp}g/m³`;
          const tipText = this._lbl("room_moisture_delta_tip", { growbox: entry.growbox });
          return html`
            <div class="cc-diag-item" data-diag-growbox=${entry.growbox}>
              ${this._renderRoomDiagChip(
                "moisture_delta",
                "mdi:delta",
                deltaLabel,
                valStr,
                entry.entityId,
              )}
              <kc-tooltip
                class="cc-diag-tip"
                .text=${tipText}
                .label=${deltaLabel}
              ></kc-tooltip>
            </div>
          `;
        })}
      </div>
    `;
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

  private _renderAlerts(lang: string): TemplateResult {
    const activeReading = this._readingFor(this._metric);
    const rhReading = this._readingFor("rh");
    const targets = this._widget.data?.targets;

    const alerts: Array<{ tone: "danger" | "warn"; icon: string; text: string }> = [];
    if (!this._config.suppress_mold_alert_banner && activeReading.unavailable) {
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

    const hasAlerts = alerts.length > 0;
    return html`
      <div
        class="kc-live-region ${hasAlerts ? "" : "is-empty"}"
        role="status"
        aria-live="polite"
      >
        ${
          hasAlerts
            ? html`
              <div class="kc-alerts cc-alerts">
                ${alerts.map(
                  (a) => html`
                    <div class="kc-alert-banner cc-alert-banner is-${a.tone}">
                      <ha-icon icon=${a.icon} aria-hidden="true"></ha-icon>
                      <span>${a.text}</span>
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

  private _buildChartAriaLabel(
    lang: string,
    isLightsOn: boolean,
    isLungRoom: boolean,
    reading: LiveMetricReading,
    targetSummary: string,
    bounds: SeriesBounds | null,
  ): string {
    const metricName = this._metricTabLabel(this._metric, isLungRoom);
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
            ${
              showHeader
                ? renderCardHeader({
                    icon: "mdi:chart-bell-curve-cumulative",
                    title: this._lbl("heading"),
                  })
                : nothing
            }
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

    const isLungRoom = this._isLungRoom();
    const avail = this._availableMetrics();
    if (avail.length === 0) {
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:thermometer-off",
            message: this._lbl(isLungRoom ? "no_room_sensors" : "no_sensors"),
          })}
        </ha-card>
      `;
    }

    const isLightsOn = meta.photoperiod?.is_lights_on ?? true;
    const targetSummary = this._renderTargetSummary(lang, isLungRoom);
    const summaryText =
      targetSummary || (isLungRoom && this._metric === "vpd" ? this._lbl("tab_air_vpd") : "");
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
            ? renderCardHeader({
                icon: "mdi:chart-bell-curve-cumulative",
                title: this._lbl("heading"),
                badges: meta.phase_label
                  ? phaseEntityId
                    ? html`
                      <button
                        type="button"
                        class="kc-badge cc-phase-btn"
                        title=${this._lbl("open_phase_details")}
                        @click=${() => dispatchMoreInfo(this, phaseEntityId)}
                      >
                        <span>${meta.phase_label}</span>
                        <ha-icon
                          class="kc-drill-icon"
                          icon="mdi:open-in-new"
                          aria-hidden="true"
                        ></ha-icon>
                      </button>
                    `
                    : html`<span class="kc-badge cc-phase-badge">${meta.phase_label}</span>`
                  : isLungRoom && meta.room_name
                    ? html`<span class="kc-badge cc-phase-badge">${meta.room_name}</span>`
                    : nothing,
              })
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
            const tabLabel = this._metricTabLabel(m, isLungRoom);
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
                ${statusTitle ? html`<span class="kc-sr-only">${statusTitle}</span>` : nothing}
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
              summaryText
                ? html`<span>${summaryText}</span><kc-tooltip .text=${this._metricTipText(isLungRoom)} .label=${this._metricTabLabel(this._metric, isLungRoom)}></kc-tooltip>`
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
                    @click=${() => dispatchMoreInfo(this, activeEntityId)}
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
          metricLabel: this._metricTabLabel(this._metric, isLungRoom),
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
            isLungRoom,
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

        ${this._renderRoomDiagnostics(meta.room_diagnostics, lang)}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-climate-chart-card", KrautControlClimateChartCard);
registerCustomCard(cardMeta("kraut-control-climate-chart-card").card);
