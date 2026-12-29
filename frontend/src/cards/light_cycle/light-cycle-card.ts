/**
 * Standalone & Dashboard 24-Hour Light Cycle Card
 * (`custom:kraut-control-light-cycle-card`).
 *
 * Displays a 4-tier 24h photoperiod overview:
 * 1. Top prioritized alerts / overrides (P0 thermal shutoff, flowering light-leak /
 *    schedule mismatch, unavailable lamp, thermal dimming, inspection light, active purge)
 * 2. Primary schedule phase + DST-safe next transition countdown
 * 3. Fixed-height 24h photoperiod timeline with high-contrast halo marker, dedicated
 *    purge & quiet-hours sub-tracks, pixel-aligned ticks, and hover/touch/keyboard scrubbing
 * 4. Clickable live lamp status (HA more-info), genetics badge, and lightweight legend
 */

import { html, LitElement, nothing, svg, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { type HorizontalAxisTick, renderHorizontalAxis } from "../../components/x_axis.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { LIGHT_CYCLE_I18N, type LightCycleI18nKey } from "../../generated/i18n/light_cycle.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatDashSep, formatDuration } from "../../shared/format.ts";
import {
  KC_ALERT_BANNER_STYLES,
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_TOKENS,
  KC_X_AXIS_STYLES,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HassEntityState,
  HomeAssistant,
  LightCycleMode,
  LightCyclePayload,
  LightsOnShiftPayload,
  TransitionAction,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  callHaService,
  dispatchMoreInfo,
  quantizePowerState,
  renderCardEmptyState,
  renderCardErrorBox,
  renderCardHeader,
  renderDismissibleAlert,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  buildTimelineAriaLabel,
  computeLightCycleAlerts,
  computeLightCycleGeometry,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
  describeTimelineMinute,
  formatCountdownMinutes,
  formatGeneticsLabel,
  formatHHMM,
  formatLightLiveReadout,
  formatRampDuration,
  formatRampWindows,
  formatRatio,
  type LightCycleAlert,
  type LightCycleCardConfig,
  type LightCycleGeometry,
  type LightLiveReadout,
  MIN_RAMP_VISUAL_W,
  MINUTES_PER_DAY,
  minToPct,
  snapCursorLeftCss,
  type TimelineSegment,
} from "./geometry.ts";
import { LIGHT_CYCLE_STYLES } from "./styles.ts";

const _SVG_W = 600;
const _SVG_H = 28;
const _AXIS_TICKS: readonly HorizontalAxisTick[] = [
  { pct: 0, label: "00:00", align: "start" },
  { pct: 25, label: "06:00", align: "mid" },
  { pct: 50, label: "12:00", align: "mid" },
  { pct: 75, label: "18:00", align: "mid" },
  { pct: 100, label: "24:00", align: "end" },
];

export interface RampOverlayRect {
  x: number;
  width: number;
}

export interface RampOverlayRects {
  sunrise: RampOverlayRect[];
  sunset: RampOverlayRect[];
}

function _getOwnProp(obj: unknown, key: string): unknown {
  return obj !== null && typeof obj === "object" && Object.hasOwn(obj, key)
    ? (obj as Record<string, unknown>)[key]
    : undefined;
}

function _getEntityState(
  states: HomeAssistant["states"] | undefined,
  entityId: string | null | undefined,
): HassEntityState | undefined {
  const cleanId = entityId?.trim();
  if (!states || !cleanId || !Object.hasOwn(states, cleanId)) {
    return undefined;
  }
  return states[cleanId];
}

function _hasFiniteRectWidth(rect: DOMRect | null | undefined): rect is DOMRect {
  return Boolean(
    rect &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.right) &&
      Number.isFinite(rect.width) &&
      rect.width > 0,
  );
}

function _segmentsTotalMinutes(segments: readonly TimelineSegment[]): number {
  return segments.reduce((acc, seg) => acc + Math.max(0, seg.endMin - seg.startMin), 0);
}

function _toSvgX(min: number, svgW: number): number {
  if (!Number.isFinite(min)) return 0;
  return (Math.max(0, Math.min(MINUTES_PER_DAY, min)) / MINUTES_PER_DAY) * svgW;
}

function _normalizeMode(mode: LightCyclePayload["mode"]): LightCycleMode {
  return mode === "continuous_dark" || mode === "continuous_light" ? mode : "normal";
}

/** Resolve next photoperiod transition direction, inferring from `is_lights_on` when omitted. */
export function resolveNextTransitionAction(data: LightCyclePayload): TransitionAction {
  if (data.next_transition_action === "off" || data.next_transition_action === "on") {
    return data.next_transition_action;
  }
  return data.is_lights_on ? "off" : "on";
}

/**
 * Compute sunrise and sunset SVG overlay rectangles without allowing visual-minimum
 * boosts to bleed outside their lit segment or overlap on short asymmetric cycles.
 */
export function computeRampOverlayRects(geom: LightCycleGeometry, svgW = _SVG_W): RampOverlayRects {
  if (!Number.isFinite(svgW) || svgW <= 0) {
    return { sunrise: [], sunset: [] };
  }
  const toX = (min: number): number => _toSvgX(min, svgW);
  const segSpan = (seg: TimelineSegment): number =>
    Math.max(0, toX(seg.endMin) - toX(seg.startMin));

  const totalLitW = geom.litSegments.reduce((acc, seg) => acc + segSpan(seg), 0);
  if (totalLitW <= 0) {
    return { sunrise: [], sunset: [] };
  }

  const naturalSunriseW = geom.sunriseSegments.reduce((acc, seg) => acc + segSpan(seg), 0);
  const naturalSunsetW = geom.sunsetSegments.reduce((acc, seg) => acc + segSpan(seg), 0);

  // Allocate visual-minimum boost strictly from un-ramped steady-lit width so asymmetric
  // ramps on short cycles never overlap each other or overtake the opposite ramp.
  const rampTargetW = Math.min(MIN_RAMP_VISUAL_W, totalLitW / 2);
  const freeLitW = Math.max(0, totalLitW - naturalSunriseW - naturalSunsetW);
  const wantSunriseExtra =
    geom.sunriseSegments.length > 0 ? Math.max(0, rampTargetW - naturalSunriseW) : 0;
  const wantSunsetExtra =
    geom.sunsetSegments.length > 0 ? Math.max(0, rampTargetW - naturalSunsetW) : 0;
  const totalWantExtra = wantSunriseExtra + wantSunsetExtra;
  const extraScale = totalWantExtra > freeLitW ? freeLitW / totalWantExtra : 1;
  const sunriseExtra = wantSunriseExtra * extraScale;
  const sunsetExtra = Math.min(wantSunsetExtra, Math.max(0, freeLitW - sunriseExtra));

  const sunrise: RampOverlayRect[] = [];
  const lastSunriseIdx = geom.sunriseSegments.length - 1;
  for (let i = 0; i < geom.sunriseSegments.length; i += 1) {
    const seg = geom.sunriseSegments[i];
    const x = toX(seg.startMin);
    const naturalW = Math.max(0, toX(seg.endMin) - x);
    if (naturalW <= 0) continue;
    const litSeg = geom.litSegments.find(
      (ls) => seg.startMin >= ls.startMin && seg.startMin < ls.endMin,
    );
    const maxLitW = litSeg ? Math.max(0, toX(litSeg.endMin) - x) : svgW - x;
    const boostedW = i === lastSunriseIdx ? naturalW + sunriseExtra : naturalW;
    const width = Math.min(svgW - x, maxLitW, boostedW);
    sunrise.push({ x, width });
  }

  const sunset: RampOverlayRect[] = [];
  for (let i = 0; i < geom.sunsetSegments.length; i += 1) {
    const seg = geom.sunsetSegments[i];
    const xEnd = toX(seg.endMin);
    const naturalW = Math.max(0, xEnd - toX(seg.startMin));
    if (naturalW <= 0) continue;
    const litSeg = geom.litSegments.find(
      (ls) => seg.endMin > ls.startMin && seg.endMin <= ls.endMin,
    );
    const maxLitW = litSeg ? Math.max(0, xEnd - toX(litSeg.startMin)) : xEnd;
    const boostedW = i === 0 ? naturalW + sunsetExtra : naturalW;
    const width = Math.min(xEnd, maxLitW, boostedW);
    const x = Math.max(0, xEnd - width);
    sunset.push({ x, width });
  }

  return { sunrise, sunset };
}

export class KrautControlLightCycleCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_BANNER_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_X_AXIS_STYLES,
    LIGHT_CYCLE_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _nowMs: { state: true },
    _scrubMin: { state: true },
    _stageWidthPx: { state: true },
    _cancellingShift: { state: true },
    _shiftError: { state: true },
  };

  static getStubConfig(): LightCycleCardConfig {
    return cardMeta("kraut-control-light-cycle-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-light-cycle-card");
  }

  private _configGen = 0;
  private _fetchedAtMs: number | null = null;
  private _stageResizeObs: ResizeObserver | null = null;
  private _stageRafId: number | null = null;
  private _observedStageEl: HTMLElement | null = null;
  private _outsideScrubDoc: Document | null = null;
  private _pointerCapture: { pointerId: number; element: HTMLElement } | null = null;
  private readonly _poll = new IntervalController(this);
  private readonly _widget: WidgetDataController<LightCyclePayload>;

  declare private _config: LightCycleCardConfig;
  declare private _nowMs: number;
  declare private _scrubMin: number | null;
  declare private _stageWidthPx: number | null;
  declare private _cancellingShift: boolean;
  declare private _shiftError: string | null;

  constructor() {
    super();
    this._config = {};
    this._nowMs = Date.now();
    this._scrubMin = null;
    this._stageWidthPx = null;
    this._cancellingShift = false;
    this._shiftError = null;
    this._widget = new WidgetDataController<LightCyclePayload>(this, {
      subscribeType: "kraut_control/subscribe_light_cycle",
      fallbackType: "kraut_control/light_cycle",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (payload, receivedAtMs) => {
        this._fetchedAtMs = receivedAtMs;
        this._nowMs = receivedAtMs;
        if (!payload.found) {
          this._setScrubMin(null);
        }
        if (!payload.lights_on_shift) {
          this._shiftError = null;
        }
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    if (this.hasUpdated) {
      this._syncStageObserver();
    }
    const tick = (): void => {
      this._nowMs = Date.now();
      // Force a refresh once past the scheduled switch (+2s grace for backend tick);
      // 60s same-target cooldown prevents hammering if next_transition_utc lags behind.
      const nextUtc = this._widget.data?.next_transition_utc;
      if (nextUtc) {
        const targetMs = Date.parse(nextUtc);
        const serverNow = this._widget.serverNowMs(this._nowMs);
        if (Number.isFinite(targetMs) && serverNow >= targetMs + 2000) {
          this._widget.refreshIfBoundaryExpired(nextUtc, 60_000, this._nowMs);
        }
      }
    };
    this._poll.ensure(tick, 30_000, {
      pauseWhenHidden: true,
      onVisible: tick,
    });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._configGen += 1;
    this._cancellingShift = false;
    this._stageWidthPx = null;
    this._disconnectStageObserver();
    this._setScrubMin(null);
  }

  protected override updated(): void {
    this._syncStageObserver();
    this._syncScrubTipPosition();
  }

  private _getStageEl(): HTMLElement | null {
    return this.shadowRoot?.querySelector<HTMLElement>(".lc-bar-stage") ?? null;
  }

  private _releaseBarPointerCapture(pointerId?: number): void {
    const cap = this._pointerCapture;
    if (!cap || (pointerId !== undefined && pointerId !== cap.pointerId)) return;
    this._pointerCapture = null;
    if (
      typeof cap.element.releasePointerCapture === "function" &&
      (typeof cap.element.hasPointerCapture !== "function" ||
        cap.element.hasPointerCapture(cap.pointerId))
    ) {
      try {
        cap.element.releasePointerCapture(cap.pointerId);
      } catch {
        // Ignore NotFoundError when capture was already implicitly released by the browser.
      }
    }
  }

  private readonly _onDocPointerDown = (ev: Event): void => {
    const stageEl = this._getStageEl();
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    if (!stageEl || !path.includes(stageEl)) {
      this._setScrubMin(null);
    }
  };

  private _setScrubMin(min: number | null): void {
    const nextMin =
      min !== null && Number.isFinite(min)
        ? Math.max(0, Math.min(MINUTES_PER_DAY - 1, Math.round(min)))
        : null;
    if (nextMin === null) {
      this._releaseBarPointerCapture();
    }
    this._scrubMin = nextMin;
    if (nextMin !== null && !this._outsideScrubDoc) {
      const doc = this.ownerDocument;
      this._outsideScrubDoc = doc;
      doc.addEventListener("pointerdown", this._onDocPointerDown, true);
    } else if (nextMin === null && this._outsideScrubDoc) {
      this._outsideScrubDoc.removeEventListener("pointerdown", this._onDocPointerDown, true);
      this._outsideScrubDoc = null;
    }
  }

  private _syncScrubTipPosition(): void {
    if (this._scrubMin === null) return;
    const track = this.renderRoot.querySelector<HTMLElement>(".lc-now-track");
    const tip = this.renderRoot.querySelector<HTMLElement>(".lc-scrub-tip");
    if (!track || !tip) return;
    tip.style.setProperty("--lc-scrub-shift", "0px");
    const trackRect = track.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    if (!_hasFiniteRectWidth(trackRect) || !_hasFiniteRectWidth(tipRect)) return;
    let shift = 0;
    if (tipRect.right > trackRect.right) {
      shift = trackRect.right - tipRect.right;
    }
    if (tipRect.left + shift < trackRect.left) {
      shift = trackRect.left - tipRect.left;
    }
    if (shift !== 0) {
      tip.style.setProperty("--lc-scrub-shift", `${Math.round(shift)}px`);
    }
  }

  private _disconnectStageObserver(): void {
    this._stageResizeObs?.disconnect();
    this._stageResizeObs = null;
    if (this._stageRafId !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this._stageRafId);
      }
      this._stageRafId = null;
    }
    this._observedStageEl = null;
  }

  private _syncStageObserver(): void {
    const stageEl = this._getStageEl();
    if (!stageEl) {
      if (this._observedStageEl) {
        this._disconnectStageObserver();
      }
      return;
    }
    if (stageEl === this._observedStageEl) return;
    this._disconnectStageObserver();
    this._observedStageEl = stageEl;
    const applyWidth = (rawWidth: number): void => {
      if (
        !this.isConnected ||
        this._observedStageEl !== stageEl ||
        !Number.isFinite(rawWidth) ||
        rawWidth <= 0 ||
        rawWidth === this._stageWidthPx
      ) {
        return;
      }
      this._stageWidthPx = rawWidth;
    };
    if (typeof ResizeObserver === "function") {
      this._stageResizeObs = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect?.width ?? stageEl.getBoundingClientRect().width;
        applyWidth(w);
      });
      this._stageResizeObs.observe(stageEl);
    } else if (typeof requestAnimationFrame === "function") {
      this._stageRafId = requestAnimationFrame(() => {
        this._stageRafId = null;
        applyWidth(stageEl.getBoundingClientRect().width);
      });
    }
  }

  setConfig(config: LightCycleCardConfig): void {
    const prevGrowbox = this._config.growbox?.trim() || "";
    const prevEntity = this._config.entity?.trim() || "";
    const prevLang = this._config.language?.trim() || "";
    this._config = config ? { ...config } : {};
    const targetChanged =
      (this._config.growbox?.trim() || "") !== prevGrowbox ||
      (this._config.entity?.trim() || "") !== prevEntity;
    const langChanged = (this._config.language?.trim() || "") !== prevLang;
    if (targetChanged) {
      this._configGen += 1;
      this._setScrubMin(null);
      this._shiftError = null;
      this._cancellingShift = false;
      this._fetchedAtMs = null;
    }
    // Display-only toggles (show_header, suppress_redundant_alerts) do not need a WS refetch
    // once data is already loaded, while error/empty states still recover immediately.
    const needsResync =
      targetChanged || langChanged || !this._widget.data || Boolean(this._widget.error);
    this._widget.resetForConfig(targetChanged, needsResync, { resync: needsResync });
  }

  set hass(hass: HomeAssistant | null) {
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    const data = this._widget.data;
    if (!data) {
      return this._widget.error ? 2 : cardMeta("kraut-control-light-cycle-card").cardSize;
    }
    if (!data.found) return 2;
    const showHeader = this._config.show_header !== false;
    const alerts = computeLightCycleAlerts(
      data,
      this._resolvedLang(),
      Boolean(this._config.suppress_redundant_alerts),
    );
    const extraBanners = alerts.length + (data.lights_on_shift ? 1 : 0);
    return (showHeader ? 6 : 5) + extraBanners;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-light-cycle-card").gridOptions };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _wsParams(): Record<string, unknown> {
    return buildStandardWsParams(this._resolvedLang(), this._config);
  }

  private _computeWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox?.trim() || "";
    const cfgEntity = this._config.entity?.trim() || "";
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const statusEid = data?.status_entity_id?.trim() || cfgEntity;
    const statusState = _getEntityState(states, statusEid);
    const statusAttrs = statusState?.attributes;
    const rawShift = _getOwnProp(statusAttrs, "lights_on_shift");
    const stShift =
      rawShift !== null && typeof rawShift === "object" && !Array.isArray(rawShift)
        ? [
            _getOwnProp(rawShift, "current_time"),
            _getOwnProp(rawShift, "target_time"),
            _getOwnProp(rawShift, "completed_steps"),
            _getOwnProp(rawShift, "max_minutes_per_day"),
            _getOwnProp(rawShift, "total_steps"),
          ]
            .map((part) => String(part ?? ""))
            .join(":")
        : "";
    const lightState = _getEntityState(states, data?.grow_light_entity_id);
    const stLight = lightState
      ? `${lightState.state}:${String(_getOwnProp(lightState.attributes, "brightness") ?? "")}`
      : "";
    // Quantize watts so sub-watt sensor jitter does not trigger fallback WS refetches.
    const stPower = quantizePowerState(
      _getEntityState(states, data?.light_power_sensor_entity_id)?.state,
    );
    return [
      lang,
      growbox,
      cfgEntity,
      _getEntityState(states, data?.phase_entity_id)?.state ?? "",
      statusState?.state ?? "",
      String(_getOwnProp(statusAttrs, "is_lights_on") ?? ""),
      String(_getOwnProp(statusAttrs, "inspection_light_active") ?? ""),
      stShift,
      _getEntityState(states, data?.next_transition_entity_id)?.state ?? "",
      _getEntityState(states, data?.quiet_hours_entity_id)?.state ?? "",
      stLight,
      stPower,
    ].join("|");
  }

  private _lbl(key: LightCycleI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(LIGHT_CYCLE_I18N, this._resolvedLang(), key, params);
  }

  private _minuteFromPointerEvent(ev: PointerEvent, stageEl: HTMLElement): number | null {
    if (!Number.isFinite(ev.clientX)) return null;
    const rect = stageEl.getBoundingClientRect();
    if (!_hasFiniteRectWidth(rect)) return null;
    const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    return Math.min(MINUTES_PER_DAY - 1, Math.round(ratio * MINUTES_PER_DAY));
  }

  private _onBarPointerDown(ev: PointerEvent): void {
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    if (
      this._pointerCapture !== null &&
      ev.pointerId !== this._pointerCapture.pointerId &&
      ev.pointerType !== "mouse"
    ) {
      return;
    }
    const stageEl = this._getStageEl();
    if (!stageEl) return;
    const min = this._minuteFromPointerEvent(ev, stageEl);
    if (min === null) return;
    if (typeof stageEl.setPointerCapture === "function") {
      this._releaseBarPointerCapture();
      try {
        stageEl.setPointerCapture(ev.pointerId);
        this._pointerCapture = { pointerId: ev.pointerId, element: stageEl };
      } catch {
        // Synthetic PointerEvents without an active browser pointer throw NotFoundError.
      }
    }
    this._setScrubMin(min);
  }

  private _onBarPointerMove(ev: PointerEvent): void {
    const isCaptured = this._pointerCapture?.pointerId === ev.pointerId;
    if (this._pointerCapture !== null && !isCaptured && ev.pointerType !== "mouse") {
      return;
    }
    if (ev.pointerType !== "mouse" && ev.buttons === 0 && !isCaptured) return;
    const stageEl = this._getStageEl();
    if (!stageEl) return;
    const min = this._minuteFromPointerEvent(ev, stageEl);
    if (min !== null) {
      this._setScrubMin(min);
    }
  }

  private _onBarPointerUp(ev: PointerEvent): void {
    const wasCaptured = this._pointerCapture?.pointerId === ev.pointerId;
    this._releaseBarPointerCapture(ev.pointerId);
    if (ev.pointerType === "mouse" && wasCaptured) {
      const rect = this._getStageEl()?.getBoundingClientRect();
      if (
        _hasFiniteRectWidth(rect) &&
        Number.isFinite(ev.clientX) &&
        Number.isFinite(ev.clientY) &&
        (ev.clientX < rect.left ||
          ev.clientX > rect.right ||
          ev.clientY < rect.top ||
          ev.clientY > rect.bottom)
      ) {
        this._setScrubMin(null);
      }
    }
  }

  private _onBarPointerCancel(ev: PointerEvent): void {
    if (this._pointerCapture !== null && ev.pointerId !== this._pointerCapture.pointerId) {
      return;
    }
    this._releaseBarPointerCapture(ev.pointerId);
    this._setScrubMin(null);
  }

  private _onBarLostPointerCapture(ev: PointerEvent): void {
    if (this._pointerCapture?.pointerId === ev.pointerId) {
      this._pointerCapture = null;
    }
  }

  private _onBarPointerLeave(ev: PointerEvent): void {
    if (ev.pointerType !== "mouse") return;
    // Keep scrubbing while primary mouse drag is captured outside the 28px bar height.
    if (this._pointerCapture?.pointerId === ev.pointerId && (ev.buttons & 1) !== 0) {
      return;
    }
    this._setScrubMin(null);
  }

  private _onBarBlur(): void {
    this._setScrubMin(null);
  }

  private _onBarKeyDown(ev: KeyboardEvent, liveMin: number): void {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "Escape") {
      if (this._scrubMin !== null) {
        ev.stopPropagation();
        this._setScrubMin(null);
      }
      return;
    }
    let delta: number | null = null;
    if (ev.key === "ArrowLeft" || ev.key === "ArrowDown") {
      delta = -(ev.shiftKey ? 60 : 15);
    } else if (ev.key === "ArrowRight" || ev.key === "ArrowUp") {
      delta = ev.shiftKey ? 60 : 15;
    } else if (ev.key === "PageDown") {
      delta = -60;
    } else if (ev.key === "PageUp") {
      delta = 60;
    }
    if (delta !== null) {
      ev.preventDefault();
      const base = this._scrubMin ?? (Number.isFinite(liveMin) ? Math.round(liveMin) : 0);
      this._setScrubMin((((base + delta) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY);
      return;
    }
    if (ev.key === "Home") {
      ev.preventDefault();
      this._setScrubMin(0);
    } else if (ev.key === "End") {
      ev.preventDefault();
      this._setScrubMin(MINUTES_PER_DAY - 1);
    }
  }

  private _renderAlerts(alerts: readonly LightCycleAlert[]): TemplateResult {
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
              <div class="kc-alerts">
                ${alerts.map(
                  (alert) => html`
                    <div
                      class="kc-alert-banner is-${alert.severity}"
                      data-alert-id=${alert.id}
                    >
                      <ha-icon icon=${alert.icon} aria-hidden="true"></ha-icon>
                      <span>${alert.text}</span>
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

  private _renderTimelineSvg(
    d: LightCyclePayload,
    geom: LightCycleGeometry,
    liveMin: number,
    remainMin: number | null,
  ): TemplateResult {
    const lang = this._resolvedLang();
    const nowPct = minToPct(liveMin);
    const nowText = formatHHMM(liveMin);
    const ariaLabel = buildTimelineAriaLabel(d, liveMin, remainMin, lang);
    const inspection =
      this._scrubMin !== null ? describeTimelineMinute(this._scrubMin, d, geom, lang) : null;
    const activeInspection = inspection ?? describeTimelineMinute(liveMin, d, geom, lang);
    const sliderValueText = `${activeInspection.timeText} · ${activeInspection.tags.join(" · ")}`;
    const scrubPct = inspection !== null ? minToPct(inspection.minute) : null;

    const rampRects = computeRampOverlayRects(geom, _SVG_W);
    const hasPurgeTrack = geom.purgeSegments.length > 0;
    const hasQuietTrack = geom.quietSegments.length > 0;
    const dpr = globalThis.devicePixelRatio ?? 1;
    const nowCursorLeft = snapCursorLeftCss(nowPct, this._stageWidthPx, dpr, 4);
    const scrubCursorLeft =
      scrubPct !== null ? snapCursorLeftCss(scrubPct, this._stageWidthPx, dpr, 2) : null;

    return html`
      <div class="lc-timeline">
        <div class="lc-now-track" aria-hidden="true">
          <span
            class="lc-now-lbl ${inspection ? "is-dimmed" : ""}"
            style="left:clamp(16px, ${nowPct.toFixed(2)}%, calc(100% - 16px))"
          >
            ${nowText}
          </span>
          ${
            inspection && scrubPct !== null
              ? html`
                <span
                  class="kc-chip is-compact lc-scrub-tip"
                  style="--lc-scrub-x:${scrubPct.toFixed(2)}%"
                >
                  <strong>${inspection.timeText}</strong>
                  <span class="lc-scrub-tip-tags">· ${inspection.tags.join(" · ")}</span>
                </span>
              `
              : nothing
          }
        </div>
        <span
          class="kc-sr-only"
          data-sr-live="true"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          ${inspection ? sliderValueText : ""}
        </span>

        <!-- Keep the 24h clock slider physically 00:00 -> 24:00 left-to-right even in RTL locales. -->
        <div
          class="lc-bar-stage"
          dir="ltr"
          role="slider"
          tabindex="0"
          aria-orientation="horizontal"
          aria-valuemin="0"
          aria-valuemax=${MINUTES_PER_DAY - 1}
          aria-valuenow=${activeInspection.minute}
          aria-valuetext=${sliderValueText}
          aria-label=${ariaLabel}
          @pointerdown=${this._onBarPointerDown}
          @pointermove=${this._onBarPointerMove}
          @pointerup=${this._onBarPointerUp}
          @pointercancel=${this._onBarPointerCancel}
          @lostpointercapture=${this._onBarLostPointerCapture}
          @pointerleave=${this._onBarPointerLeave}
          @blur=${this._onBarBlur}
          @keydown=${(ev: KeyboardEvent) => this._onBarKeyDown(ev, liveMin)}
        >
          <div class="lc-svg-wrap">
            <svg
              class="lc-svg"
              viewBox="0 0 ${_SVG_W} ${_SVG_H}"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="lc-lit-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#fbbf24"></stop>
                  <stop offset="100%" stop-color="#f59e0b"></stop>
                </linearGradient>
                <linearGradient id="lc-sunrise-grad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stop-color="#312e81" stop-opacity="0.92"></stop>
                  <stop offset="48%" stop-color="#ea580c" stop-opacity="0.72"></stop>
                  <stop offset="100%" stop-color="#fbbf24" stop-opacity="0"></stop>
                </linearGradient>
                <linearGradient id="lc-sunset-grad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stop-color="#f59e0b" stop-opacity="0"></stop>
                  <stop offset="52%" stop-color="#ea580c" stop-opacity="0.72"></stop>
                  <stop offset="100%" stop-color="#312e81" stop-opacity="0.92"></stop>
                </linearGradient>
              </defs>

              <!-- Dark-period base track -->
              <rect x="0" y="0" width="${_SVG_W}" height="${_SVG_H}" fill="#263159"></rect>

              <!-- Lit segments (supports overnight wrap) -->
              ${geom.litSegments.map((seg) => {
                const x = _toSvgX(seg.startMin, _SVG_W);
                const w = Math.max(1, _toSvgX(seg.endMin, _SVG_W) - x);
                return svg`<rect x="${x}" y="0" width="${w}" height="${_SVG_H}" fill="url(#lc-lit-grad)"></rect>`;
              })}

              <!-- Sunrise & sunset ramp overlays (clamped without overlapping opposite ramp) -->
              ${rampRects.sunrise.map(
                (rect) =>
                  svg`<rect x="${rect.x}" y="0" width="${rect.width}" height="${_SVG_H}" fill="url(#lc-sunrise-grad)"></rect>`,
              )}
              ${rampRects.sunset.map(
                (rect) =>
                  svg`<rect x="${rect.x}" y="0" width="${rect.width}" height="${_SVG_H}" fill="url(#lc-sunset-grad)"></rect>`,
              )}
            </svg>
          </div>

          <!-- Dedicated sub-tracks for Pre-Dark Purge & Quiet Hours (no mobile collapse / ramp clash) -->
          ${
            hasPurgeTrack || hasQuietTrack
              ? html`
                <div class="lc-subtracks" aria-hidden="true">
                  ${
                    hasPurgeTrack
                      ? html`
                        <div class="lc-subtrack">
                          ${geom.purgeSegments.map((seg) => {
                            const leftPct = minToPct(seg.startMin);
                            const widthPct = minToPct(seg.endMin - seg.startMin);
                            return html`
                              <span
                                class="lc-subseg is-purge ${d.in_pre_dark_purge ? "is-active" : ""}"
                                style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%"
                              ></span>
                            `;
                          })}
                        </div>
                      `
                      : nothing
                  }
                  ${
                    hasQuietTrack
                      ? html`
                        <div class="lc-subtrack">
                          ${geom.quietSegments.map((seg) => {
                            const leftPct = minToPct(seg.startMin);
                            const widthPct = minToPct(seg.endMin - seg.startMin);
                            return html`
                              <span
                                class="lc-subseg is-quiet"
                                style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%"
                              ></span>
                            `;
                          })}
                        </div>
                      `
                      : nothing
                  }
                </div>
              `
              : nothing
          }

          <!-- Device-pixel-snapped live wall-clock cursor with symmetric halo -->
          <div
            class="lc-now-cursor"
            style="left:${nowCursorLeft}"
            aria-hidden="true"
          ></div>

          ${
            scrubCursorLeft !== null
              ? html`
                <div
                  class="lc-scrub-cursor"
                  style="left:${scrubCursorLeft}"
                  aria-hidden="true"
                ></div>
              `
              : nothing
          }
        </div>

        <!-- Pixel-aligned ticks & HTML hour axis labels -->
        ${renderHorizontalAxis(_AXIS_TICKS)}
      </div>
    `;
  }

  private _renderGeneticsBadge(
    geneticsLabel: string,
    isAutoflower: boolean,
    geneticsType: string,
    compact: boolean,
  ): TemplateResult {
    return html`
      <span
        class="kc-chip ${compact ? "is-compact" : ""} lc-chip is-genetics ${isAutoflower ? "is-auto" : ""}"
        data-genetics-badge="true"
        data-genetics-type=${geneticsType}
      >
        <ha-icon
          icon=${isAutoflower ? "mdi:sprout" : "mdi:sun-clock-outline"}
          aria-hidden="true"
        ></ha-icon>
        ${geneticsLabel}
      </span>
    `;
  }

  private _renderLampChip(
    lightReadout: LightLiveReadout,
    growLightEntityId: string,
  ): TemplateResult {
    const lampToneCls = lightReadout.isMismatch
      ? lightReadout.mismatchSeverity === "danger"
        ? "is-error is-danger"
        : "is-warn"
      : lightReadout.isOn
        ? "is-on"
        : "";
    const lampIcon = lightReadout.isUnavailable
      ? "mdi:lightbulb-off-outline"
      : lightReadout.isMismatch
        ? "mdi:lightbulb-alert-outline"
        : lightReadout.isOn
          ? "mdi:lightbulb-on-outline"
          : "mdi:lightbulb-outline";
    const lampText = `${this._lbl("lamp_label")}: ${lightReadout.text}`;
    if (growLightEntityId) {
      return html`
        <button
          type="button"
          class="kc-chip lc-chip is-lamp ${lampToneCls}"
          title=${this._lbl("open_details")}
          @click=${() => dispatchMoreInfo(this, growLightEntityId)}
        >
          <ha-icon icon=${lampIcon} aria-hidden="true"></ha-icon>
          <span>${lampText}</span>
          <ha-icon
            class="kc-drill-icon"
            icon="mdi:open-in-new"
            aria-hidden="true"
          ></ha-icon>
        </button>
      `;
    }
    return html`
      <span class="kc-chip lc-chip is-lamp ${lampToneCls}">
        <ha-icon icon=${lampIcon} aria-hidden="true"></ha-icon>
        <span>${lampText}</span>
      </span>
    `;
  }

  private _renderLiveRow(
    d: LightCyclePayload,
    lightReadout: LightLiveReadout | null,
    geneticsLabel: string | null,
    geneticsType: string,
    isAutoflower: boolean,
    showHeader: boolean,
    showArmedGuardChip: boolean,
  ): TemplateResult | typeof nothing {
    if (!lightReadout && (showHeader || !geneticsLabel) && !showArmedGuardChip) {
      return nothing;
    }
    const growLightEntityId = d.grow_light_entity_id?.trim() || "";
    return html`
      <div class="lc-live-row">
        ${lightReadout ? this._renderLampChip(lightReadout, growLightEntityId) : nothing}
        ${
          !showHeader && geneticsLabel
            ? this._renderGeneticsBadge(geneticsLabel, isAutoflower, geneticsType, false)
            : nothing
        }
        ${
          showArmedGuardChip
            ? html`
              <span class="kc-chip lc-chip is-guard">
                <ha-icon icon="mdi:shield-lock-outline" aria-hidden="true"></ha-icon>
                <span>${this._lbl("flowering_guard")}</span>
                <kc-tooltip
                  label=${this._lbl("flowering_guard")}
                  text=${this._lbl("flowering_guard_tooltip")}
                ></kc-tooltip>
              </span>
            `
            : nothing
        }
      </div>
    `;
  }

  private _renderQuietHoursItem(d: LightCyclePayload): TemplateResult {
    const quietStart =
      d.quiet_hours_start?.trim() || formatHHMM(d.quiet_hours_start_minutes ?? 22 * 60);
    const quietEnd = d.quiet_hours_end?.trim() || formatHHMM(d.quiet_hours_end_minutes ?? 7 * 60);
    const windowStatus = d.quiet_hours_active_now
      ? this._lbl("quiet_hours_active_until", { time: quietEnd })
      : this._lbl("quiet_hours_next_at", { time: quietStart });
    const quietText = `${this._lbl("quiet_hours_label")}: ${quietStart}–${quietEnd} (${windowStatus})`;
    const quietEntityId = d.quiet_hours_entity_id?.trim() || "";
    return html`
      <span class="lc-legend-item">
        ${
          quietEntityId
            ? html`
              <button
                type="button"
                class="lc-legend-btn"
                title=${this._lbl("open_details")}
                @click=${() => dispatchMoreInfo(this, quietEntityId)}
              >
                <span class="lc-dot is-quiet" aria-hidden="true"></span>
                <span>${quietText}</span>
                <ha-icon
                  class="kc-drill-icon"
                  icon="mdi:open-in-new"
                  aria-hidden="true"
                ></ha-icon>
              </button>
            `
            : html`
              <span class="lc-dot is-quiet" aria-hidden="true"></span>
              <span>${quietText}</span>
            `
        }
        <kc-tooltip
          label=${this._lbl("quiet_hours_label")}
          text=${this._lbl("quiet_hours_tooltip")}
        ></kc-tooltip>
      </span>
    `;
  }

  private _renderLegend(
    d: LightCyclePayload,
    geom: LightCycleGeometry,
    mode: LightCycleMode,
    lang: string,
  ): TemplateResult | typeof nothing {
    // Derive ramp, purge, and quiet visibility from computed geometry so the legend
    // never advertises overlays omitted on 0/24, 24/0, non-dimmable, or invalid payloads.
    const sunriseMin = Math.round(_segmentsTotalMinutes(geom.sunriseSegments));
    const sunsetMin = Math.round(_segmentsTotalMinutes(geom.sunsetSegments));
    const hasRamps = sunriseMin > 0 || sunsetMin > 0;
    const purgeMin = Math.round(_segmentsTotalMinutes(geom.purgeSegments));
    const hasPurge = purgeMin > 0;
    const onTime = d.lights_on_time?.trim() || "";
    const offTime = d.lights_off_time?.trim() || "";
    const hasTimes = mode === "normal" && geom.litSegments.length > 0 && Boolean(onTime && offTime);
    const hasQuiet = geom.quietSegments.length > 0;
    if (!hasTimes && !hasRamps && !hasPurge && !hasQuiet) {
      return nothing;
    }
    return html`
      <div class="lc-legend">
        ${
          hasTimes
            ? html`
              <span class="lc-legend-item">
                <span class="lc-dot is-lit" aria-hidden="true"></span>
                <span>${onTime}–${offTime}</span>
              </span>
            `
            : nothing
        }
        ${
          hasRamps
            ? html`
              <span class="lc-legend-item">
                <span class="lc-dot is-ramp" aria-hidden="true"></span>
                <span>${this._lbl("ramp_label")}: ${formatRampDuration(sunriseMin, sunsetMin, lang)}</span>
                <kc-tooltip
                  label=${this._lbl("ramp_label")}
                  text=${[formatRampWindows(geom), this._lbl("ramp_tooltip")]
                    .filter(Boolean)
                    .join(formatDashSep(lang))}
                ></kc-tooltip>
              </span>
            `
            : nothing
        }
        ${
          hasPurge
            ? html`
              <span class="lc-legend-item ${d.in_pre_dark_purge ? "is-active-purge" : ""}">
                <span class="lc-dot is-purge" aria-hidden="true"></span>
                <span>${this._lbl("purge_label")}: ${formatDuration(purgeMin * 60, lang, { style: "spaced" })}</span>
                <kc-tooltip
                  label=${this._lbl("purge_label")}
                  text=${this._lbl("purge_tooltip")}
                ></kc-tooltip>
              </span>
            `
            : nothing
        }
        ${hasQuiet ? this._renderQuietHoursItem(d) : nothing}
      </div>
    `;
  }

  private _renderLoadingSkeleton(showHeader: boolean): TemplateResult {
    return html`
      <ha-card>
        ${
          showHeader
            ? renderCardHeader({
                icon: "mdi:sun-clock-outline",
                title: this._lbl("heading"),
              })
            : nothing
        }
        <div class="kc-skeleton" aria-busy="true" aria-label=${this._lbl("loading")}>
          <div class="kc-skel-row">
            <span class="kc-skel-box" style="width:42%"></span>
            <span class="kc-skel-box" style="width:30%"></span>
          </div>
          <div class="kc-skel-box lc-skel-track"></div>
          <div class="kc-skel-box lc-skel-bar"></div>
          <div class="kc-skel-box" style="width:100%;height:14px"></div>
          <div class="lc-skel-chips">
            <span class="kc-skel-box lc-skel-chip" style="width:34%"></span>
            <span class="kc-skel-box lc-skel-chip" style="width:30%"></span>
          </div>
          <div class="kc-skel-row">
            <span class="kc-skel-box" style="width:34%"></span>
            <span class="kc-skel-box" style="width:38%"></span>
          </div>
        </div>
      </ha-card>
    `;
  }

  private _renderStatusRow(
    d: LightCyclePayload,
    mode: LightCycleMode,
    ratio: string,
    remainMin: number | null,
    lang: string,
    isDayPhase: boolean,
    isProtectedDark: boolean,
  ): TemplateResult {
    let statusIcon: string;
    let statusText: string;
    let countdownHtml: TemplateResult | typeof nothing = nothing;

    if (mode === "continuous_dark") {
      statusIcon = "mdi:weather-night";
      statusText = this._lbl("continuous_dark");
      countdownHtml = html`<span class="lc-countdown">${this._lbl("no_scheduled_switch")}</span>`;
    } else if (mode === "continuous_light") {
      statusIcon = "mdi:white-balance-sunny";
      statusText = this._lbl("continuous_light");
      countdownHtml = html`<span class="lc-countdown">${this._lbl("no_scheduled_switch")}</span>`;
    } else {
      statusIcon = isDayPhase
        ? "mdi:white-balance-sunny"
        : isProtectedDark
          ? "mdi:shield-lock-outline"
          : "mdi:weather-night";
      const periodLabel = isDayPhase
        ? this._lbl("day_period")
        : isProtectedDark
          ? this._lbl("dark_period_protected")
          : this._lbl("dark_period");
      statusText = `${periodLabel} (${ratio})`;

      const nextAction = resolveNextTransitionAction(d);
      const switchTime =
        d.next_transition_local?.trim() ||
        (nextAction === "off" ? d.lights_off_time?.trim() : d.lights_on_time?.trim()) ||
        "";
      if (switchTime) {
        const actionText =
          nextAction === "off"
            ? this._lbl("lights_off_at", { time: switchTime })
            : this._lbl("lights_on_at", { time: switchTime });
        const dur =
          remainMin !== null
            ? formatCountdownMinutes(remainMin, this._lbl("less_than_minute"), lang)
            : null;
        const durText = dur && dur !== "—" ? this._lbl("in_duration", { duration: dur }) : "";
        countdownHtml = html`
          <span class="lc-countdown">
            <strong>${actionText}</strong>${durText ? ` (${durText})` : ""}
          </span>
        `;
      }
    }

    return html`
      <div class="lc-status-row">
        <span class="lc-phase-pill ${isDayPhase ? "is-day" : "is-dark"}">
          <ha-icon icon=${statusIcon} aria-hidden="true"></ha-icon>
          <span>${statusText}</span>
          ${
            isProtectedDark
              ? html`
                <kc-tooltip
                  label=${this._lbl("flowering_guard")}
                  text=${this._lbl("flowering_guard_tooltip")}
                ></kc-tooltip>
              `
              : nothing
          }
        </span>
        ${countdownHtml}
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const data = this._widget.data;
    const error = this._widget.error;
    if (error && !data?.found) {
      return html`
        <ha-card>
          ${renderCardErrorBox({
            message: error,
            retryLabel: this._lbl("retry_btn"),
            onRetry: this._widget.retry,
            extraClass: "lc-error",
          })}
        </ha-card>
      `;
    }
    if (!data) {
      if (this._widget.loading) {
        return this._renderLoadingSkeleton(this._config.show_header !== false);
      }
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:sun-clock-outline",
            message: this._lbl("waiting"),
          })}
        </ha-card>
      `;
    }
    if (!data.found) {
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:sun-clock-outline",
            message: data.empty_message?.trim() || this._lbl("empty_growbox"),
          })}
        </ha-card>
      `;
    }

    const d = data;
    const lang = this._resolvedLang();
    const showHeader = this._config.show_header !== false;
    const mode = _normalizeMode(d.mode);
    const geom = computeLightCycleGeometry(d);
    const liveMin = computeLiveLocalMinutes(d, this._nowMs, this._fetchedAtMs);
    const ratio = formatRatio(d.hours_on ?? 0, d.hours_off ?? 24, lang);
    const remainMin = computeMinutesUntilTransition(d, this._widget.serverNowMs(this._nowMs));
    const alerts = computeLightCycleAlerts(
      d,
      lang,
      Boolean(this._config.suppress_redundant_alerts),
    );

    const isDayPhase =
      mode === "continuous_light" || (mode === "normal" && Boolean(d.is_lights_on));
    const isProtectedDark =
      mode === "normal" && !d.is_lights_on && Boolean(d.dark_period_light_leak_guard);

    const lightReadout = formatLightLiveReadout(d, lang);
    const geneticsLabel = formatGeneticsLabel(d.genetics_type, lang);
    const geneticsType = String(d.genetics_type || "").trim();
    const isAutoflower = geneticsType.toLowerCase() === "autoflower";

    // Show armed flowering-guard chip during day/continuous modes; in dark period it is already
    // represented with its tooltip on the primary status pill to avoid duplicate badges.
    const showArmedGuardChip = Boolean(d.dark_period_light_leak_guard) && !isProtectedDark;
    const phaseLabel = d.phase_label?.trim() || "";
    const growboxLabel = d.growbox?.trim() || "";
    const hasHeaderBadges = Boolean(phaseLabel || geneticsLabel || growboxLabel);

    return html`
      <ha-card>
        ${
          showHeader
            ? renderCardHeader({
                icon: "mdi:sun-clock-outline",
                title: this._lbl("heading"),
                badges: hasHeaderBadges
                  ? html`
                      ${
                        phaseLabel
                          ? html`<span class="kc-badge lc-phase-badge">${phaseLabel}</span>`
                          : nothing
                      }
                      ${
                        geneticsLabel
                          ? this._renderGeneticsBadge(
                              geneticsLabel,
                              isAutoflower,
                              geneticsType,
                              true,
                            )
                          : nothing
                      }
                      ${
                        growboxLabel
                          ? html`<span class="kc-badge lc-tent-badge">${growboxLabel}</span>`
                          : nothing
                      }
                    `
                  : nothing,
              })
            : nothing
        }

        ${
          error
            ? renderCardErrorBox({
                message: error,
                retryLabel: this._lbl("retry_btn"),
                onRetry: this._widget.retry,
                extraClass: "lc-error lc-refresh-error",
              })
            : nothing
        }

        ${this._renderAlerts(alerts)}
        ${d.lights_on_shift ? this._renderShiftBanner(d, d.lights_on_shift) : nothing}
        ${this._renderStatusRow(d, mode, ratio, remainMin, lang, isDayPhase, isProtectedDark)}
        ${this._renderTimelineSvg(d, geom, liveMin, remainMin)}
        ${this._renderLiveRow(d, lightReadout, geneticsLabel, geneticsType, isAutoflower, showHeader, showArmedGuardChip)}
        ${this._renderLegend(d, geom, mode, lang)}
      </ha-card>
    `;
  }

  private _resolveShiftTargetEntity(d: LightCyclePayload): string | null {
    // Only KrautControl-owned entities resolve to a growbox config entry in services/targeting.py;
    // external grow_light_entity_id always fails with no_target_growbox_found.
    return (
      d.status_entity_id?.trim() ||
      d.phase_entity_id?.trim() ||
      d.next_transition_entity_id?.trim() ||
      d.quiet_hours_entity_id?.trim() ||
      null
    );
  }

  private _isAdmin(): boolean {
    return this._widget.hass?.user?.is_admin !== false;
  }

  private async _cancelShift(d: LightCyclePayload): Promise<void> {
    const hass = this._widget.hass;
    const targetEid = this._resolveShiftTargetEntity(d);
    if (!hass || !this._isAdmin() || !targetEid || this._cancellingShift) return;
    const gen = this._configGen;
    this._cancellingShift = true;
    this._shiftError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "shift_lights_on_time",
        { cancel: true },
        { entity_id: targetEid },
      );
      if (!this.isConnected || gen !== this._configGen) return;
      showToast(this._lbl("shift_cancelled_toast"), { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._configGen) return;
      this._shiftError = `${this._lbl("shift_cancel_error")} ${extractHaErrorMessage(err, undefined, this._resolvedLang())}`;
    } finally {
      if (this.isConnected && gen === this._configGen) {
        this._cancellingShift = false;
      }
    }
  }

  private _renderShiftBanner(d: LightCyclePayload, shift: LightsOnShiftPayload): TemplateResult {
    const hasTarget = this._isAdmin() && Boolean(this._resolveShiftTargetEntity(d));
    return html`
      <div class="kc-alert is-info lc-shift-banner" role="status" data-lights-on-shift="true">
        <span class="kc-alert-body lc-shift-body">
          <ha-icon icon="mdi:sun-clock-outline" aria-hidden="true"></ha-icon>
          <span>
            ${this._lbl("shift_banner", {
              current: shift.current_time,
              target: shift.target_time,
              done: shift.completed_steps,
              total: shift.total_steps,
              step: shift.max_minutes_per_day,
            })}
          </span>
        </span>
        ${
          hasTarget
            ? html`
              <button
                type="button"
                class="kc-btn-secondary lc-shift-cancel-btn"
                data-cancel-shift="true"
                ?disabled=${this._cancellingShift}
                @click=${() => void this._cancelShift(d)}
              >
                ${this._cancellingShift ? this._lbl("shift_cancelling") : this._lbl("shift_cancel_btn")}
              </button>
            `
            : nothing
        }
      </div>
      ${
        this._shiftError
          ? renderDismissibleAlert({
              message: this._shiftError,
              dismissLabel: this._lbl("dismiss_btn"),
              onDismiss: () => {
                this._shiftError = null;
              },
              extraClass: "lc-shift-error",
            })
          : nothing
      }
    `;
  }
}

defineElementOnce("kraut-control-light-cycle-card", KrautControlLightCycleCard);

registerCustomCard(cardMeta("kraut-control-light-cycle-card").card);
