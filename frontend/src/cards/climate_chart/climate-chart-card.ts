/**
 * Native Lit SVG Climate History Card (`custom:kraut-control-climate-chart-card`).
 *
 * Orchestrates WebSocket metadata push/fallback (`WidgetDataController`),
 * Recorder history & long-term statistics fetches (6h / 24h / 7d), multi-probe
 * gap-aware series fetching, and interactive pointer/keyboard hover state,
 * delegating SVG geometry to `plot_model.ts` and templates to `renderers.ts`.
 */

import { html, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import {
  CLIMATE_CHART_I18N,
  type ClimateChartI18nKey,
} from "../../generated/i18n/climate_chart.ts";
import type { ActivityChartMarkerPayload } from "../../generated/ws_types.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { isGermanLang } from "../../shared/format.ts";
import { cleanString, isPlainRecord, lookupOwnState, ownAttrString } from "../../shared/guards.ts";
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
  ClimateTargetsEntities,
  ClimateTargetsPayload,
  ClimateTargetsScope,
  HomeAssistant,
  NumberBand,
} from "../../types.ts";
import { KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, renderCardHeader } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  dispatchMoreInfo,
  handleRovingTabKeydown,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLang,
  sanitizeNavigationPath,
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
  parseActivityChartMarkers,
  parseFiniteState,
  parseHistorySegments,
  parseStatisticsSeries,
  RANGE_HOURS,
  resolveLiveMetricReading,
  type SeriesBounds,
  STATUS_ICONS,
  toEpochMs,
} from "./series.ts";
import { CLIMATE_CHART_STYLES } from "./styles.ts";

interface AvailableMetric {
  readonly metric: ClimateChartMetric;
  readonly entityId: string;
}

interface ResolvedRoomDiagnostics {
  readonly dewPoint: number | null;
  readonly dewPointEntityId: string;
  readonly absHumidity: number | null;
  readonly absHumidityEntityId: string;
  readonly deltas: readonly {
    readonly growbox: string;
    readonly entityId: string;
    readonly val: number;
  }[];
}

interface ActiveAlertState {
  readonly sensorUnavailable: boolean;
  readonly rhCeiling: {
    readonly value: number;
    readonly max: number;
    readonly akfCap: boolean;
  } | null;
}

export interface HoverKeyResult {
  readonly handled: boolean;
  readonly preventDefault: boolean;
  readonly stopPropagation: boolean;
  readonly nextIdx: number | null;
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

function normalizeMetric(value: unknown): ClimateChartMetric | undefined {
  return value === "vpd" || value === "temp" || value === "rh" ? value : undefined;
}

function normalizeRange(value: unknown): ClimateChartRange | undefined {
  return value === "6h" || value === "24h" || value === "7d" ? value : undefined;
}

function readOwnEntityId(
  entities: ClimateTargetsEntities | undefined,
  key: keyof ClimateTargetsEntities,
): string | null {
  if (!entities || !Object.hasOwn(entities, key)) return null;
  const clean = cleanString(entities[key]);
  return clean.length > 0 ? clean : null;
}

/** Read an own property from a lookup table, returning `fallback` for unknown or prototype keys. */
export function readOwnRecordValue<K extends string, V>(
  table: Readonly<Record<K, V>>,
  key: string,
  fallback: V,
): V {
  return Object.hasOwn(table, key) ? table[key as K] : fallback;
}

/** Resolve the active metric entry from `available`, falling back to the first available metric. */
export function resolveActiveMetric<T extends { readonly metric: ClimateChartMetric }>(
  available: readonly T[],
  currentMetric: ClimateChartMetric,
): T | null {
  if (available.length === 0) return null;
  return available.find((entry) => entry.metric === currentMetric) ?? available[0];
}

/**
 * Downsample each contiguous history segment independently so outage gaps are
 * never bridged while keeping total SVG vertex count bounded by `maxBuckets`.
 */
export function downsampleHistorySegments(
  segments: readonly (readonly ClimateChartPoint[])[],
  maxBuckets: number = MAX_DOWNSAMPLE_BUCKETS,
): ClimateChartPoint[][] {
  const nonEmpty = segments.filter((seg) => seg.length > 0);
  if (nonEmpty.length === 0) return [];
  if (nonEmpty.length === 1) {
    return [downsampleSeries(nonEmpty[0], maxBuckets)];
  }
  const safeMax = Number.isFinite(maxBuckets) ? Math.floor(maxBuckets) : 0;
  const totalPoints = nonEmpty.reduce((sum, seg) => sum + seg.length, 0);
  return nonEmpty.map((seg) => {
    const segBuckets =
      safeMax < 2 ? safeMax : Math.max(2, Math.round((seg.length / totalPoints) * safeMax));
    return downsampleSeries(seg, segBuckets);
  });
}

/**
 * Return true when the latest timestamped history entry for `entityId` inside the
 * window is non-numeric (`unavailable`/`unknown`), so a live tail sample starts a
 * new segment instead of bridging across the recorded outage.
 */
export function hasTrailingHistoryOutage(
  rawResult: unknown,
  entityId: string,
  startMs?: number,
): boolean {
  if (!isPlainRecord(rawResult)) return false;
  const rawList = ownProp(rawResult, entityId);
  if (!Array.isArray(rawList) || rawList.length === 0) return false;

  const anchorStartMs =
    typeof startMs === "number" && Number.isFinite(startMs) ? startMs : undefined;
  let latestTs = Number.NEGATIVE_INFINITY;
  let latestValid = true;
  let foundEntry = false;

  for (const item of rawList) {
    if (!isPlainRecord(item)) continue;
    const ts =
      toEpochMs(ownProp(item, "lu")) ??
      toEpochMs(ownProp(item, "lc")) ??
      toEpochMs(ownProp(item, "last_updated")) ??
      toEpochMs(ownProp(item, "last_changed"));
    if (ts === null) continue;
    if (anchorStartMs !== undefined && ts <= anchorStartMs) continue;
    const rawVal = Object.hasOwn(item, "s") ? item.s : ownProp(item, "state");
    // Use `>=` so duplicate-timestamp tie-breaking matches `parseHistorySegments`.
    if (!foundEntry || ts >= latestTs) {
      latestTs = ts;
      latestValid = parseFiniteState(rawVal) !== null;
      foundEntry = true;
    }
  }
  return foundEntry && !latestValid;
}

/** Resolve a physical pointer X position over a left-to-right plot into an epoch timestamp. */
export function resolvePointerTimestampMs(
  clientX: number,
  rect: Pick<DOMRectReadOnly, "left" | "width"> | null | undefined,
  startMs: number,
  endMs: number,
): number | null {
  if (!rect) return null;
  const spanMs = endMs - startMs;
  if (
    !Number.isFinite(clientX) ||
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.width) ||
    rect.width <= 0 ||
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    !Number.isFinite(spanMs) ||
    spanMs <= 0
  ) {
    return null;
  }
  const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const ts = startMs + frac * spanMs;
  return ts === 0 ? 0 : ts;
}

/** Resolve the nearest sample index for a physical pointer X position over a left-to-right plot. */
export function resolvePointerSampleIndex(
  clientX: number,
  rect: Pick<DOMRectReadOnly, "left" | "width"> | null | undefined,
  startMs: number,
  endMs: number,
  points: readonly ClimateChartPoint[],
): number | null {
  if (points.length === 0) return null;
  const ts = resolvePointerTimestampMs(clientX, rect, startMs, endMs);
  if (ts === null) return null;
  return findNearestPointIndex(points, ts);
}

/**
 * Compute the next keyboard-scrubbed sample index for plot navigation keys
 * (`ArrowLeft`, `ArrowRight`, `Home`, `End`, `Escape`), ignoring browser/OS
 * modifier shortcuts (`Alt`/`Ctrl`/`Meta`).
 */
export function resolveNextHoverIndex(
  key: string,
  currentIdx: number | null,
  pointCount: number,
  modifiers: {
    readonly altKey?: boolean;
    readonly ctrlKey?: boolean;
    readonly metaKey?: boolean;
    readonly shiftKey?: boolean;
  } = {},
): HoverKeyResult {
  const ignored: HoverKeyResult = {
    handled: false,
    preventDefault: false,
    stopPropagation: false,
    nextIdx: currentIdx,
  };
  if (pointCount <= 0 || modifiers.altKey || modifiers.ctrlKey || modifiers.metaKey) {
    return ignored;
  }
  if (key === "Escape") {
    return {
      handled: currentIdx !== null,
      preventDefault: false,
      stopPropagation: currentIdx !== null,
      nextIdx: null,
    };
  }
  if (key === "Home") {
    return { handled: true, preventDefault: true, stopPropagation: false, nextIdx: 0 };
  }
  if (key === "End") {
    return {
      handled: true,
      preventDefault: true,
      stopPropagation: false,
      nextIdx: pointCount - 1,
    };
  }
  const step = modifiers.shiftKey ? 10 : 1;
  const clampedCurrent =
    currentIdx === null ? null : Math.min(pointCount - 1, Math.max(0, Math.trunc(currentIdx)));
  if (key === "ArrowLeft") {
    return {
      handled: true,
      preventDefault: true,
      stopPropagation: false,
      nextIdx: clampedCurrent === null ? pointCount - 1 : Math.max(0, clampedCurrent - step),
    };
  }
  if (key === "ArrowRight") {
    return {
      handled: true,
      preventDefault: true,
      stopPropagation: false,
      nextIdx: clampedCurrent === null ? 0 : Math.min(pointCount - 1, clampedCurrent + step),
    };
  }
  return ignored;
}

export class KrautControlClimateChartCard extends KrautWidgetCard<
  ClimateChartCardConfig,
  ClimateTargetsPayload
> {
  protected static override _meta = cardMeta("kraut-control-climate-chart-card");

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
    _showEvents: { state: true },
    _markers: { state: true },
    _hasSeenMarkers: { state: true },
    _loadingSeries: { state: true },
    _recorderUnavailable: { state: true },
    _seriesError: { state: true },
    _hoverIdx: { state: true },
    _hoverViaKeyboard: { state: true },
    _hoverPointerMs: { state: true },
    _liveTick: { state: true },
  };

  private _lastLiveKey = "";
  private _settledSeriesKey = "";
  private _inFlightSeriesKey = "";
  private _seriesSeq = 0;
  private _settledMarkersKey = "";
  private _inFlightMarkersKey = "";
  private _markersSeq = 0;
  private _metricChosenByUser = false;
  private _forceNextSeriesRefresh = false;
  private _seriesMetric: ClimateChartMetric = "vpd";
  private _seriesRange: ClimateChartRange = "24h";
  private _seriesWindowStartMs: number;
  private _seriesWindowEndMs: number;
  private _seriesSegments: ClimateChartPoint[][] | undefined;
  private _probeSegments: Record<string, ClimateChartPoint[][]> | undefined;
  private _seriesTrailingOutage = false;
  private readonly _poll = new IntervalController(this);

  declare private _metric: ClimateChartMetric;
  declare private _range: ClimateChartRange;
  declare private _series: ClimateChartPoint[];
  declare private _probeSeries: Record<string, ClimateChartPoint[]>;
  declare private _showSensors: boolean;
  declare private _showEvents: boolean;
  declare private _markers: readonly ActivityChartMarkerPayload[];
  declare private _hasSeenMarkers: boolean;
  declare private _loadingSeries: boolean;
  declare private _recorderUnavailable: boolean;
  declare private _seriesError: string | null;
  declare private _hoverIdx: number | null;
  declare private _hoverViaKeyboard: boolean;
  declare private _hoverPointerMs: number | null;
  declare private _liveTick: number;

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_climate_targets",
      fallbackType: "kraut_control/climate_targets",
      initialConfig: {},
      retryCooldownMs: 15_000,
    });
    this._metric = "vpd";
    this._range = "24h";
    this._series = [];
    this._probeSeries = Object.create(null) as Record<string, ClimateChartPoint[]>;
    this._showSensors = false;
    this._showEvents = true;
    this._markers = [];
    this._hasSeenMarkers = false;
    const now = Date.now();
    this._seriesWindowEndMs = now;
    this._seriesWindowStartMs = now - RANGE_HOURS["24h"] * 3_600_000;
    this._seriesSegments = undefined;
    this._probeSegments = undefined;
    this._loadingSeries = false;
    this._recorderUnavailable = false;
    this._seriesError = null;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._hoverPointerMs = null;
    this._liveTick = 0;
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): ClimateChartCardConfig {
    return isPlainRecord(rawInput) ? { ...(rawInput as ClimateChartCardConfig) } : {};
  }

  protected override _wsParams(): Record<string, unknown> {
    const params = buildStandardWsParams(this._resolvedLang(), this._config);
    const scope = this._normalizedScope();
    if (scope) {
      params.scope = scope;
    }
    return params;
  }

  protected override _watchKey(): string {
    return this._computeMetaWatchKey();
  }

  protected override _onPayload(payload: ClimateTargetsPayload): void {
    const forceSeries = this._forceNextSeriesRefresh;
    this._forceNextSeriesRefresh = false;
    this._onMetaPayload(payload, forceSeries);
  }

  protected override _onSubscribedHass(): void {
    this._syncLiveTick();
  }

  protected override _onFallbackHass(): boolean {
    this._syncLiveTick();
    return false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._poll.ensure(
      () => {
        if (!this._widget.data?.found) return;
        // When live push is active, targets stay fresh over WS; only re-query Recorder history & markers.
        if (this._widget.isSubscribed) {
          void this._fetchSeries(true);
          void this._fetchMarkers(true);
        } else {
          this._forceNextSeriesRefresh = true;
          void this._widget.refresh();
        }
      },
      HISTORY_REFRESH_MS,
      { pauseWhenHidden: true },
    );
    // Resume any history or marker fetch that was cancelled while detached (no-ops when already settled).
    if (this._widget.data?.found) {
      void this._fetchSeries(false);
      void this._fetchMarkers(false);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    // Invalidate in-flight history/marker WS responses and clear transient hover/loading state on detach.
    this._cancelInFlightSeries();
    this._cancelInFlightMarkers();
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._hoverPointerMs = null;
    this._forceNextSeriesRefresh = false;
  }

  override setConfig(config: ClimateChartCardConfig): void {
    const prevGrowbox = cleanString(this._config.growbox);
    const prevEntity = cleanString(this._config.entity);
    const prevScope = this._normalizedScope();
    const prevLang = cleanString(this._config.language);
    const prevMetricCfg = normalizeMetric(this._config.default_metric);
    const prevRangeCfg = normalizeRange(this._config.default_range);

    this._config = isPlainRecord(config) ? { ...config } : {};
    this._hasConfig = true;

    const nextScope = this._normalizedScope();
    const nextMetricCfg = normalizeMetric(this._config.default_metric);
    const nextRangeCfg = normalizeRange(this._config.default_range);
    const targetChanged =
      prevGrowbox !== cleanString(this._config.growbox) ||
      prevEntity !== cleanString(this._config.entity);
    const scopeChanged = prevScope !== nextScope;
    const resetTarget = targetChanged || scopeChanged;
    const langChanged = prevLang !== cleanString(this._config.language);

    if (nextMetricCfg !== undefined) {
      this._metric = nextMetricCfg;
      this._metricChosenByUser = false;
    } else if (prevMetricCfg !== undefined || resetTarget) {
      this._metric = nextScope === "lung_room" ? "temp" : "vpd";
      this._metricChosenByUser = false;
    }

    if (nextRangeCfg !== undefined) {
      this._range = nextRangeCfg;
    } else if (prevRangeCfg !== undefined) {
      this._range = "24h";
    }

    // Identical or pure presentation toggles don't need WS refetches once loaded.
    if (
      !resetTarget &&
      !langChanged &&
      prevMetricCfg === nextMetricCfg &&
      prevRangeCfg === nextRangeCfg &&
      this._widget.data?.found
    ) {
      return;
    }

    // Changing only default_metric / default_range while meta is already loaded must fetch
    // the new Recorder series directly (resetForConfig skips refresh under live WS push).
    if (!resetTarget && !langChanged && this._widget.data?.found) {
      this._clampMetricToAvailable();
      this._hoverIdx = null;
      this._hoverViaKeyboard = false;
      this._hoverPointerMs = null;
      this._settledSeriesKey = "";
      this._seriesError = null;
      this._recorderUnavailable = false;
      void this._fetchSeries(false);
      if (prevRangeCfg !== nextRangeCfg) {
        void this._fetchMarkers(false);
      }
      return;
    }

    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._hoverPointerMs = null;
    this._settledSeriesKey = "";
    this._seriesError = null;
    this._recorderUnavailable = false;
    if (resetTarget) {
      this._resetSeriesState();
      this._resetMarkersState();
      this._showSensors = false;
      this._lastLiveKey = "";
    } else {
      if (langChanged) {
        this._cancelInFlightMarkers();
        this._settledMarkersKey = "";
      }
      if (this._widget.data?.found) {
        this._clampMetricToAvailable();
      }
    }
    this._widget.resetForConfig(resetTarget, true);
  }

  protected override _onHassChanged(
    _prevHass: HomeAssistant | null | undefined,
    nextHass: HomeAssistant | null | undefined,
  ): void {
    if (!nextHass) {
      this._cancelInFlightSeries();
      this._cancelInFlightMarkers();
      this._hoverIdx = null;
      this._hoverViaKeyboard = false;
      this._hoverPointerMs = null;
      this._lastLiveKey = "";
      this._forceNextSeriesRefresh = false;
    }
  }

  override getCardSize(): number {
    let size = this._config.show_header !== false ? 7 : 6;
    const meta = this._widget.data;
    if (meta?.found) {
      const activeEntry = resolveActiveMetric(this._availableMetrics(), this._metric);
      if (activeEntry !== null) {
        const { sensorUnavailable, rhCeiling } = this._computeAlertState(activeEntry.metric);
        if (sensorUnavailable) size += 1;
        if (rhCeiling !== null) size += 1;
        if (this._resolveRoomDiagnostics(meta.room_diagnostics) !== null) {
          size += 1;
        }
      }
    }
    return size;
  }

  private _cancelInFlightSeries(): void {
    this._seriesSeq += 1;
    this._inFlightSeriesKey = "";
    this._loadingSeries = false;
  }

  private _cancelInFlightMarkers(): void {
    this._markersSeq += 1;
    this._inFlightMarkersKey = "";
  }

  private _resetMarkersState(): void {
    this._cancelInFlightMarkers();
    this._settledMarkersKey = "";
    this._markers = [];
    this._hasSeenMarkers = false;
  }

  private _resetSeriesState(): void {
    this._cancelInFlightSeries();
    this._settledSeriesKey = "";
    this._recorderUnavailable = false;
    this._seriesError = null;
    this._series = [];
    this._seriesSegments = undefined;
    this._seriesTrailingOutage = false;
    this._probeSeries = Object.create(null) as Record<string, ClimateChartPoint[]>;
    this._probeSegments = undefined;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._hoverPointerMs = null;
    this._forceNextSeriesRefresh = false;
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
    const ents = this._widget.data?.entities;
    const phaseEid = readOwnEntityId(ents, "phase");
    const statusEid = readOwnEntityId(ents, "status") ?? this._config.entity;
    const stPhase = lookupOwnState(states, phaseEid)?.state ?? "";
    const stObj = lookupOwnState(states, statusEid);
    const stState = stObj?.state ?? "";
    const stAttrs = stObj?.attributes;
    const stLights = ownAttrString(stAttrs, "is_lights_on");
    const stMode = ownAttrString(stAttrs, "operating_mode");
    const stMaxRoomRh = ownAttrString(stAttrs, "effective_max_room_rh_pct");
    const stPreCool = ownAttrString(stAttrs, "pre_cooling_target_temp_c");
    return `${stPhase}|${stState}|${stLights}|${stMode}|${stMaxRoomRh}|${stPreCool}`;
  }

  private _computeLiveKey(): string {
    const states = this._widget.hass?.states;
    const meta = this._widget.data;
    const ents = meta?.entities;
    if (!states || !ents) return "";
    const v = lookupOwnState(states, readOwnEntityId(ents, "vpd"))?.state ?? "";
    const t = lookupOwnState(states, readOwnEntityId(ents, "temp"))?.state ?? "";
    const r = lookupOwnState(states, readOwnEntityId(ents, "rh"))?.state ?? "";
    const diag = meta.room_diagnostics;
    if (!diag) return `${v}|${t}|${r}`;
    const dp = lookupOwnState(states, diag.dew_point_entity_id)?.state ?? "";
    const ah = lookupOwnState(states, diag.abs_humidity_entity_id)?.state ?? "";
    const deltas = Array.isArray(diag.moisture_deltas)
      ? diag.moisture_deltas.map((d) => lookupOwnState(states, d?.entity_id)?.state ?? "").join(",")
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

  private _availableMetrics(): AvailableMetric[] {
    const ents = this._widget.data?.entities;
    const order: readonly ClimateChartMetric[] = this._isLungRoom()
      ? ["temp", "rh", "vpd"]
      : ["vpd", "temp", "rh"];
    const out: AvailableMetric[] = [];
    for (const metric of order) {
      const entityId = readOwnEntityId(ents, metric);
      if (entityId !== null) {
        out.push({ metric, entityId });
      }
    }
    return out;
  }

  private _clampMetricToAvailable(): void {
    const avail = this._availableMetrics();
    if (avail.length > 0 && !avail.some((entry) => entry.metric === this._metric)) {
      this._metric = avail[0].metric;
    }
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
      this._cancelInFlightSeries();
      this._cancelInFlightMarkers();
      this._hoverIdx = null;
      this._hoverViaKeyboard = false;
      this._hoverPointerMs = null;
      return;
    }

    const isLungRoom = this._isLungRoom();
    const avail = this._availableMetrics().map((entry) => entry.metric);
    if (avail.length === 0) {
      this._hoverIdx = null;
      this._hoverViaKeyboard = false;
      this._hoverPointerMs = null;
    }
    const targets = payload.targets;
    const phase = cleanString(payload.phase).toLowerCase();
    const isPostHarvest = !isLungRoom && (phase === "drying" || phase === "curing");
    const hasExplicitMetric = normalizeMetric(this._config.default_metric) !== undefined;
    const hasBand = (m: ClimateChartMetric): boolean => {
      if (!targets) return false;
      if (m === "vpd") return isValidBand(targets.vpd_kpa);
      if (m === "temp") return isValidBand(targets.day_temp_c) || isValidBand(targets.night_temp_c);
      return isValidBand(targets.rh_pct);
    };
    if (!this._metricChosenByUser && !hasExplicitMetric && isPostHarvest && avail.length > 0) {
      // Drying and curing are humidity- and temperature-driven rather than leaf-VPD-driven.
      this._metric = avail.includes("rh") ? "rh" : avail.includes("temp") ? "temp" : avail[0];
    } else if (avail.length > 0 && !avail.includes(this._metric)) {
      this._metric = avail[0];
    } else if (!this._metricChosenByUser && !hasExplicitMetric && !hasBand(this._metric)) {
      // Without a target band on the current metric (Lung Room or manual axis switch),
      // automatically focus an actively regulated axis.
      const preferred: readonly ClimateChartMetric[] = isLungRoom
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
    if (avail.length > 0) {
      void this._fetchMarkers(forceSeries);
    }
  }

  /**
   * Fetch curated chart activity markers independently of the selected metric
   * so switching VPD / Temp / RH never re-queries the activity endpoint.
   */
  private async _fetchMarkers(force: boolean): Promise<void> {
    const hass = this._widget.hass;
    const meta = this._widget.data;
    if (!this.isConnected || !hass || typeof hass.callWS !== "function" || !meta?.found) return;
    if (this._availableMetrics().length === 0) return;

    const lang = this._resolvedLang();
    const scope = this._isLungRoom() ? "lung_room" : "growbox";
    const reqRange = this._range;
    const growbox = cleanString(this._config.growbox) || cleanString(meta.growbox);
    const entity = cleanString(this._config.entity);
    const markersKey = `${growbox}|${entity}|${scope}|${reqRange}|${lang}`;
    if (
      !force &&
      (markersKey === this._settledMarkersKey || markersKey === this._inFlightMarkersKey)
    ) {
      return;
    }

    this._inFlightMarkersKey = markersKey;
    const seq = ++this._markersSeq;
    const params: Record<string, unknown> = {
      ...buildStandardWsParams(lang, this._config),
      ...(growbox ? { growbox } : {}),
      scope,
      range: reqRange,
      markers_only: true,
    };

    try {
      const res = await hass.callWS<unknown>({
        type: "kraut_control/activity_history",
        ...params,
      });
      if (seq !== this._markersSeq) return;
      const parsed = parseActivityChartMarkers(res);
      this._settledMarkersKey = markersKey;
      this._markers = parsed;
      if (parsed.length > 0) {
        this._hasSeenMarkers = true;
      }
    } catch {
      if (seq !== this._markersSeq) return;
      // Marker overlay is optional enhancement; degrade silently without surfacing a chart error banner.
      this._settledMarkersKey = markersKey;
      this._markers = [];
    } finally {
      if (seq === this._markersSeq) {
        this._inFlightMarkersKey = "";
      }
    }
  }

  private async _fetchSeries(force: boolean): Promise<void> {
    const hass = this._widget.hass;
    const meta = this._widget.data;
    if (!this.isConnected || !hass || typeof hass.callWS !== "function" || !meta?.found) return;
    const entityId = readOwnEntityId(meta.entities, this._metric);
    if (entityId === null) {
      this._resetSeriesState();
      return;
    }

    const reqMetric = this._metric;
    const reqRange = this._range;
    const metricProbes = this._probesForMetric(reqMetric);
    const probeIds =
      metricProbes.length >= 2 ? Array.from(new Set(metricProbes.map((p) => p.entity_id))) : [];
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
    this._hoverPointerMs = null;

    const nowMs = meta.server_now_utc ? (toEpochMs(meta.server_now_utc) ?? Date.now()) : Date.now();
    // Anchor end to the fresher of server_now_utc or local clock so live appends stay right-aligned.
    const endMs = Math.max(nowMs, Date.now());
    const rangeHours = readOwnRecordValue(RANGE_HOURS, reqRange, RANGE_HOURS["24h"]);
    const startMs = endMs - rangeHours * 3_600_000;

    const allEntityIds = [entityId, ...fetchProbeIds];

    try {
      let parsed: ClimateChartPoint[];
      let nextSegments: ClimateChartPoint[][] | undefined;
      let nextTrailingOutage = false;
      const nextProbes = Object.create(null) as Record<string, ClimateChartPoint[]>;
      let nextProbeSegments: Record<string, ClimateChartPoint[][]> | undefined;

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
        nextSegments = downsampleHistorySegments(
          parseHistorySegments(res, entityId, startMs),
          MAX_DOWNSAMPLE_BUCKETS,
        );
        parsed = nextSegments.flat();
        nextTrailingOutage = hasTrailingHistoryOutage(res, entityId, startMs);
        nextProbeSegments = Object.create(null) as Record<string, ClimateChartPoint[][]>;
        for (const pid of probeIds) {
          if (pid === entityId) {
            nextProbeSegments[pid] = nextSegments;
            nextProbes[pid] = parsed;
          } else {
            const probeSegs = downsampleHistorySegments(
              parseHistorySegments(res, pid, startMs),
              MAX_DOWNSAMPLE_BUCKETS,
            );
            nextProbeSegments[pid] = probeSegs;
            nextProbes[pid] = probeSegs.flat();
          }
        }
      }
      this._settledSeriesKey = seriesKey;
      this._seriesMetric = reqMetric;
      this._seriesRange = reqRange;
      this._seriesWindowStartMs = startMs;
      this._seriesWindowEndMs = endMs;
      this._seriesSegments = nextSegments;
      this._seriesTrailingOutage = nextTrailingOutage;
      this._probeSegments = nextProbeSegments;
      this._series = parsed;
      this._probeSeries = nextProbes;
    } catch (err) {
      if (seq !== this._seriesSeq) return;
      this._settledSeriesKey = seriesKey;
      this._seriesMetric = reqMetric;
      this._seriesRange = reqRange;
      this._seriesWindowStartMs = startMs;
      this._seriesWindowEndMs = endMs;
      this._seriesSegments = undefined;
      this._seriesTrailingOutage = false;
      this._probeSegments = undefined;
      this._series = [];
      this._probeSeries = Object.create(null) as Record<string, ClimateChartPoint[]>;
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
      void this._fetchMarkers(true);
    }
  };

  private _probesForMetric(metric: ClimateChartMetric): ClimateProbeInfo[] {
    if (metric === "vpd") return [];
    const raw = this._widget.data?.probes;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (p) => Boolean(p) && p.metric === metric && cleanString(p.entity_id).length > 0,
    );
  }

  private _toggleSensors = (): void => {
    this._showSensors = !this._showSensors;
  };

  private _toggleEvents = (): void => {
    this._showEvents = !this._showEvents;
  };

  private _selectMetric(metric: ClimateChartMetric): void {
    if (this._metric === metric) return;
    this._metric = metric;
    this._metricChosenByUser = true;
    this._hoverIdx = null;
    this._hoverViaKeyboard = false;
    this._hoverPointerMs = null;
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
    this._hoverPointerMs = null;
    void this._fetchSeries(false);
    void this._fetchMarkers(false);
  }

  private _effectivePlotData(activeMetric: ClimateChartMetric): {
    readonly points: ClimateChartPoint[];
    readonly segments: ClimateChartPoint[][] | undefined;
  } {
    const baseSegments = this._seriesSegments;
    const pts = [...this._series];
    const segments = baseSegments ? baseSegments.map((seg) => [...seg]) : undefined;
    // Only append the active live reading when the cached series matches the active metric.
    if (this._seriesMetric === activeMetric && pts.length > 0) {
      const reading = this._readingFor(activeMetric);
      if (!reading.unavailable && reading.value !== null) {
        const lastPt = pts[pts.length - 1];
        const nowMs = Math.max(this._seriesWindowEndMs, lastPt.t);
        // Extend the curve cleanly to window end when history lags by >15s.
        if (nowMs - lastPt.t > 15_000) {
          const tailPt: ClimateChartPoint = { t: nowMs, v: reading.value };
          pts.push(tailPt);
          if (segments) {
            if (this._seriesTrailingOutage) {
              segments.push([tailPt]);
            } else {
              segments[segments.length - 1].push(tailPt);
            }
          }
        }
      }
    }
    return { points: pts, segments };
  }

  private _effectiveEndMs(points: readonly ClimateChartPoint[]): number {
    return points.length > 0
      ? Math.max(this._seriesWindowEndMs, points[points.length - 1].t)
      : this._seriesWindowEndMs;
  }

  private _handlePointer = (ev: PointerEvent, points: ClimateChartPoint[]): void => {
    const el = ev.currentTarget as HTMLElement;
    const pointerMs = resolvePointerTimestampMs(
      ev.clientX,
      el.getBoundingClientRect(),
      this._seriesWindowStartMs,
      this._effectiveEndMs(points),
    );
    if (pointerMs === null || points.length === 0) return;
    const idx = findNearestPointIndex(points, pointerMs);
    if (idx < 0) return;
    this._hoverViaKeyboard = false;
    this._hoverPointerMs = pointerMs;
    this._hoverIdx = idx;
  };

  private _handlePlotKeydown = (ev: KeyboardEvent, points: ClimateChartPoint[]): void => {
    const res = resolveNextHoverIndex(ev.key, this._hoverIdx, points.length, ev);
    if (!res.handled) return;
    if (res.preventDefault) ev.preventDefault();
    if (res.stopPropagation) ev.stopPropagation();
    this._hoverIdx = res.nextIdx;
    this._hoverPointerMs = null;
    this._hoverViaKeyboard = res.nextIdx !== null;
  };

  private _clearHover = (): void => {
    this._hoverIdx = null;
    this._hoverPointerMs = null;
    this._hoverViaKeyboard = false;
  };

  private _renderTargetSummary(
    activeMetric: ClimateChartMetric,
    lang: string,
    isLungRoom: boolean,
  ): string {
    const targets = this._widget.data?.targets;
    if (!targets) return "";
    const prefix = this._lbl("target_prefix");
    if (activeMetric === "vpd") {
      if (!isValidBand(targets.vpd_kpa)) return "";
      return `${prefix}: ${formatBandShort(targets.vpd_kpa, "vpd", lang)}`;
    }
    if (activeMetric === "rh") {
      if (isValidBand(targets.rh_pct)) {
        return `${prefix}: ${formatBandShort(targets.rh_pct, "rh", lang)}`;
      }
      if (isLungRoom && Number.isFinite(targets.hard_max_rh_pct)) {
        return this._lbl("room_mold_ceiling", {
          max: formatMetricValue(targets.hard_max_rh_pct, "rh", lang),
        });
      }
      return "";
    }
    const dayBand = isValidBand(targets.day_temp_c) ? targets.day_temp_c : null;
    const nightBand = isValidBand(targets.night_temp_c) ? targets.night_temp_c : null;
    if (dayBand && nightBand) {
      const dayStr = formatBandShort(dayBand, "temp", lang);
      const nightStr = formatBandShort(nightBand, "temp", lang);
      if (dayStr === nightStr) {
        return `${prefix}: ${dayStr}`;
      }
      return `${this._lbl("day_short")} ${dayStr} · ${this._lbl("night_short")} ${nightStr}`;
    }
    if (dayBand) {
      return `${this._lbl("day_short")} ${formatBandShort(dayBand, "temp", lang)}`;
    }
    if (nightBand) {
      return `${this._lbl("night_short")} ${formatBandShort(nightBand, "temp", lang)}`;
    }
    return "";
  }

  private _metricTipText(activeMetric: ClimateChartMetric, isLungRoom: boolean): string {
    if (isLungRoom) {
      if (activeMetric === "vpd") return this._lbl("tip_air_vpd");
      if (activeMetric === "temp") return this._lbl("tip_room_temp");
      return this._lbl("tip_room_rh");
    }
    if (activeMetric === "vpd") return this._lbl("tip_vpd");
    if (activeMetric === "temp") return this._lbl("tip_temp");
    return this._lbl("tip_rh");
  }

  private _resolveDiagValue(
    entityId: string | null | undefined,
    fallback: number | null,
  ): number | null {
    const stateObj = lookupOwnState(this._widget.hass?.states, entityId);
    if (stateObj !== undefined) {
      const rawState = stateObj.state;
      const normalized = typeof rawState === "string" ? rawState.trim().toLowerCase() : "";
      if (normalized === "unavailable" || normalized === "unknown") {
        return null;
      }
      const parsed = parseFiniteState(rawState);
      if (parsed !== null) return parsed;
    }
    return typeof fallback === "number" && Number.isFinite(fallback)
      ? fallback === 0
        ? 0
        : fallback
      : null;
  }

  private _resolveRoomDiagnostics(
    diag: ClimateRoomDiagnostics | undefined,
  ): ResolvedRoomDiagnostics | null {
    if (!diag) return null;
    const dewPoint = this._resolveDiagValue(diag.dew_point_entity_id, diag.dew_point_c);
    const absHumidity = this._resolveDiagValue(diag.abs_humidity_entity_id, diag.abs_humidity_g_m3);
    const deltas: Array<{ growbox: string; entityId: string; val: number }> = [];
    if (Array.isArray(diag.moisture_deltas)) {
      for (const item of diag.moisture_deltas) {
        if (!item) continue;
        const val = this._resolveDiagValue(item.entity_id, item.delta_g_m3);
        if (val !== null) {
          deltas.push({
            growbox: cleanString(item.growbox),
            entityId: cleanString(item.entity_id),
            val,
          });
        }
      }
    }
    if (dewPoint === null && absHumidity === null && deltas.length === 0) {
      return null;
    }
    return {
      dewPoint,
      dewPointEntityId: cleanString(diag.dew_point_entity_id),
      absHumidity,
      absHumidityEntityId: cleanString(diag.abs_humidity_entity_id),
      deltas,
    };
  }

  private _renderRoomDiagChip(
    kind: string,
    icon: string,
    label: string,
    valStr: string,
    entityId: string,
    tooltip?: { readonly text: string; readonly label: string },
  ): TemplateResult {
    const tipText = tooltip?.text.trim() || "";
    const tipNode =
      tipText && tooltip
        ? html`<kc-tooltip
            class="kc-chip-tip cc-diag-tip"
            .text=${tipText}
            .label=${tooltip.label}
          ></kc-tooltip>`
        : nothing;
    if (entityId) {
      if (tipText) {
        return html`
          <span class="kc-chip has-tip is-interactive cc-diag-chip" data-diag=${kind}>
            <button
              type="button"
              class="kc-chip-main"
              title=${this._lbl("open_details")}
              @click=${() => dispatchMoreInfo(this, entityId)}
            >
              <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
              <span class="cc-diag-lbl">${label}</span>
              <span class="cc-diag-val kc-tabular">${valStr}</span>
              <ha-icon class="kc-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
            </button>
            ${tipNode}
          </span>
        `;
      }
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
      <span class="kc-chip cc-diag-chip is-static ${tipText ? "has-tip" : ""}" data-diag=${kind}>
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <span class="cc-diag-lbl">${label}</span>
        <span class="cc-diag-val kc-tabular">${valStr}</span>
        ${tipNode}
      </span>
    `;
  }

  private _renderRoomDiagnostics(
    diag: ClimateRoomDiagnostics | undefined,
    lang: string,
  ): TemplateResult | typeof nothing {
    const resolved = this._resolveRoomDiagnostics(diag);
    if (!resolved) return nothing;

    const sp = isGermanLang(lang) ? "\u00a0" : " ";
    const multiTent = resolved.deltas.length >= 2;
    return html`
      <div
        class="cc-room-diag"
        role="group"
        aria-label=${this._lbl("room_diag_region_label")}
        data-room-diag="true"
      >
        ${
          resolved.dewPoint !== null
            ? this._renderRoomDiagChip(
                "dew_point",
                "mdi:thermometer-water",
                this._lbl("room_dew_point"),
                `${formatNum(resolved.dewPoint, lang, 1)}${sp}°C`,
                resolved.dewPointEntityId,
              )
            : nothing
        }
        ${
          resolved.absHumidity !== null
            ? this._renderRoomDiagChip(
                "abs_humidity",
                "mdi:water-opacity",
                this._lbl("room_abs_humidity"),
                `${formatNum(resolved.absHumidity, lang, 1)}${sp}g/m³`,
                resolved.absHumidityEntityId,
              )
            : nothing
        }
        ${resolved.deltas.map((entry) => {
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
                { text: tipText, label: deltaLabel },
              )}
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

  private _computeAlertState(activeMetric: ClimateChartMetric): ActiveAlertState {
    if (this._config.suppress_mold_alert_banner) {
      return { sensorUnavailable: false, rhCeiling: null };
    }
    const activeReading = this._readingFor(activeMetric);
    const rhReading = this._readingFor("rh");
    const targets = this._widget.data?.targets;
    const rhCeiling =
      !rhReading.unavailable &&
      rhReading.value !== null &&
      targets &&
      Number.isFinite(targets.hard_max_rh_pct) &&
      rhReading.value > targets.hard_max_rh_pct
        ? {
            value: rhReading.value,
            max: targets.hard_max_rh_pct,
            akfCap: targets.akf_cap_active === true,
          }
        : null;
    return {
      sensorUnavailable: activeReading.unavailable,
      rhCeiling,
    };
  }

  private _renderAlerts(lang: string, activeMetric: ClimateChartMetric): TemplateResult {
    const { sensorUnavailable, rhCeiling } = this._computeAlertState(activeMetric);

    const alerts: Array<{ tone: "danger" | "warn"; icon: string; text: string }> = [];
    if (sensorUnavailable) {
      alerts.push({
        tone: "warn",
        icon: "mdi:lan-disconnect",
        text: this._lbl("alert_sensor_unavailable"),
      });
    }
    if (rhCeiling !== null) {
      alerts.push({
        tone: "danger",
        icon: "mdi:water-alert",
        text: this._lbl(rhCeiling.akfCap ? "alert_rh_ceiling" : "alert_rh_mold_ceiling", {
          value: formatMetricValue(rhCeiling.value, "rh", lang),
          max: formatMetricValue(rhCeiling.max, "rh", lang),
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
    activeMetric: ClimateChartMetric,
    lang: string,
    isLightsOn: boolean,
    isLungRoom: boolean,
    reading: LiveMetricReading,
    targetSummary: string,
    bounds: SeriesBounds | null,
  ): string {
    const metricName = this._metricTabLabel(activeMetric, isLungRoom);
    const rangeName = this._lbl(`range_${this._range}`);
    if (!bounds) {
      return `${metricName} (${rangeName})`;
    }
    const status = classifyMetricStatus(
      reading.value,
      activeMetric,
      this._widget.data?.targets,
      isLightsOn,
      reading.unavailable,
    );
    const valStr = reading.unavailable
      ? this._lbl("unavailable_short")
      : formatMetricValue(reading.value, activeMetric, lang);
    const statusStr = this._statusLabelFor(status);
    const valueSummary = statusStr ? `${valStr} (${statusStr})` : valStr;
    const minStr = formatMetricValue(bounds.min, activeMetric, lang);
    const maxStr = formatMetricValue(bounds.max, activeMetric, lang);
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

  private _renderUnloaded(showHeader: boolean, metaError: string | null): TemplateResult {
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
                  badgeTone: this._isLungRoom() ? "warn" : "info",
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

  private _renderHeaderBadges(
    meta: ClimateTargetsPayload,
    isLungRoom: boolean,
  ): TemplateResult | typeof nothing {
    const phaseLabel = cleanString(meta.phase_label);
    const phaseEntityId = readOwnEntityId(meta.entities, "phase");
    if (phaseLabel) {
      if (phaseEntityId) {
        return html`
          <button
            type="button"
            class="kc-badge cc-phase-btn"
            title=${this._lbl("open_phase_details")}
            @click=${() => dispatchMoreInfo(this, phaseEntityId)}
          >
            <span>${phaseLabel}</span>
            <ha-icon
              class="kc-drill-icon"
              icon="mdi:open-in-new"
              aria-hidden="true"
            ></ha-icon>
          </button>
        `;
      }
      return html`<span class="kc-badge cc-phase-badge">${phaseLabel}</span>`;
    }
    const roomName = cleanString(meta.room_name);
    if (isLungRoom && roomName) {
      return html`<span class="kc-badge cc-phase-badge">${roomName}</span>`;
    }
    return nothing;
  }

  private _renderMetricTabs(
    available: readonly AvailableMetric[],
    activeMetric: ClimateChartMetric,
    meta: ClimateTargetsPayload,
    isLungRoom: boolean,
    isLightsOn: boolean,
    lang: string,
  ): TemplateResult {
    const availMetrics = available.map((entry) => entry.metric);
    return html`
      <div
        class="cc-tabs"
        role="tablist"
        aria-label=${this._lbl("aria_metrics")}
        @keydown=${(e: KeyboardEvent) => this._handleTabsKeydown(e, availMetrics)}
      >
        ${available.map(({ metric: m }) => {
          const reading = this._readingFor(m);
          const status = classifyMetricStatus(
            reading.value,
            m,
            meta.targets,
            isLightsOn,
            reading.unavailable,
          );
          const active = activeMetric === m;
          const tabLabel = this._metricTabLabel(m, isLungRoom);
          const statusTitle = this._statusLabelFor(status);
          const accent = readOwnRecordValue(METRIC_COLORS, m, METRIC_COLORS.vpd);
          const metricIcon = readOwnRecordValue(METRIC_ICONS, m, METRIC_ICONS.vpd);
          return html`
            <button
              type="button"
              id="cc-tab-${m}"
              role="tab"
              class="cc-tab ${active ? "is-active" : ""}"
              style="--cc-accent:${accent}"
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
                    icon=${metricIcon}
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
                        <ha-icon
                          icon=${readOwnRecordValue(STATUS_ICONS, status, STATUS_ICONS.unavailable)}
                          aria-hidden="true"
                        ></ha-icon>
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
    `;
  }

  protected override render(): TemplateResult {
    // Reference `_liveTick` so live sensor state changes trigger tab readout updates.
    void this._liveTick;
    const showHeader = this._config.show_header !== false;
    const meta = this._widget.data;
    const explicitLang = cleanString(this._config.language);
    const lang = explicitLang || cleanString(meta?.language) || this._resolvedLang();
    const metaError = this._widget.error;

    if (!meta) {
      return this._renderUnloaded(showHeader, metaError);
    }

    if (!meta.found) {
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:information-outline",
            message: cleanString(meta.empty_message) || this._lbl("empty_growbox"),
          })}
        </ha-card>
      `;
    }

    const isLungRoom = this._isLungRoom();
    const available = this._availableMetrics();
    const activeEntry = resolveActiveMetric(available, this._metric);
    if (activeEntry === null) {
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:thermometer-off",
            message: this._lbl(isLungRoom ? "no_room_sensors" : "no_sensors"),
          })}
        </ha-card>
      `;
    }

    const activeMetric = activeEntry.metric;
    const activeEntityId = activeEntry.entityId;
    const isLightsOn = meta.photoperiod?.is_lights_on ?? true;
    const targetSummary = this._renderTargetSummary(activeMetric, lang, isLungRoom);
    const summaryText =
      targetSummary || (isLungRoom && activeMetric === "vpd" ? this._lbl("tab_air_vpd") : "");
    const activeReading = this._readingFor(activeMetric);
    const { points, segments } = this._effectivePlotData(activeMetric);
    const bounds = computeSeriesBounds(points);
    const plotMetric = points.length > 0 ? this._seriesMetric : activeMetric;
    const plotRange = points.length > 0 ? this._seriesRange : this._range;
    const activityPath = sanitizeNavigationPath(this._config.activity_path);

    const alertState = this._computeAlertState(activeMetric);
    const headerBadgeTone: IconBadgeTone =
      alertState.rhCeiling !== null
        ? "error"
        : alertState.sensorUnavailable
          ? "warn"
          : isLungRoom
            ? "warn"
            : "info";
    const headerBadges = showHeader ? this._renderHeaderBadges(meta, isLungRoom) : nothing;

    return html`
      <ha-card>
        ${
          showHeader
            ? renderCardHeader({
                icon: "mdi:chart-bell-curve-cumulative",
                badgeTone: headerBadgeTone,
                title: this._lbl("heading"),
                trailing:
                  headerBadges !== nothing
                    ? html`<div class="kc-card-header-badges">${headerBadges}</div>`
                    : nothing,
              })
            : nothing
        }

        ${this._renderAlerts(lang, activeMetric)}
        ${this._renderMetricTabs(available, activeMetric, meta, isLungRoom, isLightsOn, lang)}

        <div
          id="cc-panel"
          class="cc-panel"
          role="tabpanel"
          aria-labelledby="cc-tab-${activeMetric}"
        >
          <div class="cc-toolbar">
            <div class="cc-meta-col">
              <span class="cc-target-summary">${
                summaryText
                  ? html`<span>${summaryText}</span><kc-tooltip .text=${this._metricTipText(activeMetric, isLungRoom)} .label=${this._metricTabLabel(activeMetric, isLungRoom)}></kc-tooltip>`
                  : nothing
              }</span>
              <span class="cc-window-span">${
                bounds && this._seriesMetric === activeMetric
                  ? this._lbl("window_span", {
                      range: this._lbl(`range_${this._seriesRange}`),
                      band: formatBandShort([bounds.min, bounds.max], activeMetric, lang),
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
                      <span>${this._lbl(`range_${r}`)}</span>
                    </button>
                  `;
                })}
              </div>
              ${
                activityPath
                  ? html`
                    <button
                      type="button"
                      class="kc-icon-btn cc-activity-btn"
                      data-action="open-activity"
                      title=${this._lbl("open_activity")}
                      aria-label=${this._lbl("open_activity")}
                      @click=${() => navigateToLovelacePath(activityPath)}
                    >
                      <ha-icon icon="mdi:history" aria-hidden="true"></ha-icon>
                    </button>
                  `
                  : nothing
              }
              <button
                type="button"
                class="kc-icon-btn cc-more-info-btn"
                title=${this._lbl("open_details")}
                aria-label=${this._lbl("open_details")}
                @click=${() => dispatchMoreInfo(this, activeEntityId)}
              >
                <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
              </button>
            </div>
          </div>

          ${renderBulletGauge({
            metric: activeMetric,
            metricLabel: this._metricTabLabel(activeMetric, isLungRoom),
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
            activeMetric,
            plotMetric,
            plotRange,
            points,
            segments,
            startMs: this._seriesWindowStartMs,
            endMs: this._effectiveEndMs(points),
            plotProbes: this._probesForMetric(plotMetric),
            probeSeries: this._probeSeries,
            probeSegments: this._probeSegments,
            showSensors: this._showSensors,
            markers: this._markers,
            showEvents: this._showEvents,
            hasSeenMarkers: this._hasSeenMarkers,
            loadingSeries: this._loadingSeries,
            recorderUnavailable: this._recorderUnavailable,
            seriesError: this._seriesError ?? metaError,
            hoverIdx: this._hoverIdx,
            hoverViaKeyboard: this._hoverViaKeyboard,
            hoverPointerMs: this._hoverPointerMs,
            chartAriaLabel: this._buildChartAriaLabel(
              activeMetric,
              lang,
              isLightsOn,
              isLungRoom,
              activeReading,
              targetSummary,
              this._seriesMetric === activeMetric && this._seriesRange === this._range
                ? bounds
                : null,
            ),
            lbl: this._lbl,
            onRetry: this._onRetryClick,
            onPointer: this._handlePointer,
            onKeydown: this._handlePlotKeydown,
            onClearHover: this._clearHover,
            onToggleSensors: this._toggleSensors,
            onToggleEvents: this._toggleEvents,
          })}

          ${this._renderRoomDiagnostics(meta.room_diagnostics, lang)}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-climate-chart-card", KrautControlClimateChartCard);
registerCustomCard(cardMeta("kraut-control-climate-chart-card").card);
