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

import { html, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { LIGHT_CYCLE_I18N, type LightCycleI18nKey } from "../../generated/i18n/light_cycle.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { cleanString, isPlainRecord, lookupOwnState } from "../../shared/guards.ts";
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
import type { LightCycleMode, LightCyclePayload } from "../../types.ts";
import { KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, renderCardHeader } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  quantizePowerState,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  computeLightCycleAlerts,
  computeLightCycleGeometry,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
  formatGeneticsLabel,
  formatLightLiveReadout,
  formatRatio,
  type LightCycleCardConfig,
  MINUTES_PER_DAY,
} from "./geometry.ts";
import {
  renderLightCycleAlerts,
  renderLightCycleLegend,
  renderLightCycleLiveRow,
  renderLightCycleLoadingSkeleton,
  renderLightCycleShiftBanner,
  renderLightCycleStatusRow,
  resolveNextTransitionAction,
} from "./render_details.ts";
import {
  computeRampOverlayRects,
  type RampOverlayRect,
  type RampOverlayRects,
  renderLightCycleTimeline,
} from "./render_timeline.ts";
import { LIGHT_CYCLE_STYLES } from "./styles.ts";

export {
  computeRampOverlayRects,
  type RampOverlayRect,
  type RampOverlayRects,
  resolveNextTransitionAction,
};

function _getOwnProp(obj: unknown, key: string): unknown {
  return obj !== null && typeof obj === "object" && Object.hasOwn(obj, key)
    ? (obj as Record<string, unknown>)[key]
    : undefined;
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

function _normalizeMode(mode: LightCyclePayload["mode"]): LightCycleMode {
  return mode === "continuous_dark" || mode === "continuous_light" ? mode : "normal";
}

export class KrautControlLightCycleCard extends KrautWidgetCard<
  LightCycleCardConfig,
  LightCyclePayload
> {
  protected static override _meta = cardMeta("kraut-control-light-cycle-card");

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

  private _configGen = 0;
  private _fetchedAtMs: number | null = null;
  private _stageResizeObs: ResizeObserver | null = null;
  private _stageRafId: number | null = null;
  private _observedStageEl: HTMLElement | null = null;
  private _outsideScrubDoc: Document | null = null;
  private _pointerCapture: { pointerId: number; element: HTMLElement } | null = null;
  private readonly _poll = new IntervalController(this);

  declare private _nowMs: number;
  declare private _scrubMin: number | null;
  declare private _stageWidthPx: number | null;
  declare private _cancellingShift: boolean;
  declare private _shiftError: string | null;

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_light_cycle",
      fallbackType: "kraut_control/light_cycle",
      initialConfig: {},
      retryCooldownMs: 15_000,
    });
    this._nowMs = Date.now();
    this._scrubMin = null;
    this._stageWidthPx = null;
    this._cancellingShift = false;
    this._shiftError = null;
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): LightCycleCardConfig {
    return rawInput ? { ...(rawInput as LightCycleCardConfig) } : {};
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: LightCyclePayload, receivedAtMs: number): void {
    this._fetchedAtMs = receivedAtMs;
    this._nowMs = receivedAtMs;
    if (!payload.found) {
      this._setScrubMin(null);
    }
    if (!payload.lights_on_shift) {
      this._shiftError = null;
    }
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

  override setConfig(config: LightCycleCardConfig): void {
    const prevGrowbox = this._config.growbox?.trim() || "";
    const prevEntity = this._config.entity?.trim() || "";
    const prevLang = this._config.language?.trim() || "";
    this._config = config ? { ...config } : {};
    this._hasConfig = true;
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

  override getCardSize(): number {
    const data = this._widget.data;
    if (!data) {
      return this._widget.error ? 2 : super.getCardSize();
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

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _computeWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox?.trim() || "";
    const cfgEntity = this._config.entity?.trim() || "";
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const statusEid = cleanString(data?.status_entity_id) || cfgEntity;
    const statusState = lookupOwnState(states, statusEid);
    const statusAttrs = statusState?.attributes;
    const rawShift = _getOwnProp(statusAttrs, "lights_on_shift");
    const stShift = isPlainRecord(rawShift)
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
    const lightState = lookupOwnState(states, data?.grow_light_entity_id);
    const stLight = lightState
      ? `${lightState.state}:${String(_getOwnProp(lightState.attributes, "brightness") ?? "")}`
      : "";
    // Quantize watts so sub-watt sensor jitter does not trigger fallback WS refetches.
    const stPower = quantizePowerState(
      lookupOwnState(states, data?.light_power_sensor_entity_id)?.state,
    );
    return [
      lang,
      growbox,
      cfgEntity,
      lookupOwnState(states, data?.phase_entity_id)?.state ?? "",
      statusState?.state ?? "",
      String(_getOwnProp(statusAttrs, "is_lights_on") ?? ""),
      String(_getOwnProp(statusAttrs, "inspection_light_active") ?? ""),
      stShift,
      lookupOwnState(states, data?.next_transition_entity_id)?.state ?? "",
      lookupOwnState(states, data?.quiet_hours_entity_id)?.state ?? "",
      stLight,
      stPower,
    ].join("|");
  }

  private readonly _lbl = (
    key: LightCycleI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(LIGHT_CYCLE_I18N, this._resolvedLang(), key, params);

  private readonly _onOpenMoreInfo = (entityId: string): void => {
    dispatchMoreInfo(this, entityId);
  };

  private _minuteFromPointerEvent(ev: PointerEvent, stageEl: HTMLElement): number | null {
    if (!Number.isFinite(ev.clientX)) return null;
    const rect = stageEl.getBoundingClientRect();
    if (!_hasFiniteRectWidth(rect)) return null;
    const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    return Math.min(MINUTES_PER_DAY - 1, Math.round(ratio * MINUTES_PER_DAY));
  }

  private readonly _onBarPointerDown = (ev: PointerEvent): void => {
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
  };

  private readonly _onBarPointerMove = (ev: PointerEvent): void => {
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
  };

  private readonly _onBarPointerUp = (ev: PointerEvent): void => {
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
  };

  private readonly _onBarPointerCancel = (ev: PointerEvent): void => {
    if (this._pointerCapture !== null && ev.pointerId !== this._pointerCapture.pointerId) {
      return;
    }
    this._releaseBarPointerCapture(ev.pointerId);
    this._setScrubMin(null);
  };

  private readonly _onBarLostPointerCapture = (ev: PointerEvent): void => {
    if (this._pointerCapture?.pointerId === ev.pointerId) {
      this._pointerCapture = null;
    }
  };

  private readonly _onBarPointerLeave = (ev: PointerEvent): void => {
    if (ev.pointerType !== "mouse") return;
    // Keep scrubbing while primary mouse drag is captured outside the 28px bar height.
    if (this._pointerCapture?.pointerId === ev.pointerId && (ev.buttons & 1) !== 0) {
      return;
    }
    this._setScrubMin(null);
  };

  private readonly _onBarBlur = (): void => {
    this._setScrubMin(null);
  };

  private readonly _onBarKeyDown = (ev: KeyboardEvent, liveMin: number): void => {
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
  };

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
        return renderLightCycleLoadingSkeleton(this._config.show_header !== false, this._lbl);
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
            message: cleanString(data.empty_message) || this._lbl("empty_growbox"),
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
    const phaseLabel = cleanString(d.phase_label);
    const growboxLabel = cleanString(d.growbox);
    const hasHeaderBadges = Boolean(phaseLabel || growboxLabel);
    const headerBadgeTone: IconBadgeTone = alerts.some((a) => a.severity === "danger")
      ? "error"
      : alerts.some((a) => a.severity === "warn") || isDayPhase
        ? "warn"
        : "info";

    return html`
      <ha-card>
        ${
          showHeader
            ? renderCardHeader({
                icon: "mdi:sun-clock-outline",
                badgeTone: headerBadgeTone,
                title: this._lbl("heading"),
                trailing: hasHeaderBadges
                  ? html`
                      <div class="kc-card-header-badges">
                        ${
                          phaseLabel
                            ? html`<span class="kc-badge lc-phase-badge">${phaseLabel}</span>`
                            : nothing
                        }
                        ${
                          growboxLabel
                            ? html`<span class="kc-badge lc-tent-badge">${growboxLabel}</span>`
                            : nothing
                        }
                      </div>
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

        ${renderLightCycleAlerts(alerts)}
        ${
          d.lights_on_shift
            ? renderLightCycleShiftBanner({
                shift: d.lights_on_shift,
                hasTarget: this._isAdmin() && Boolean(this._resolveShiftTargetEntity(d)),
                cancellingShift: this._cancellingShift,
                shiftError: this._shiftError,
                lbl: this._lbl,
                onCancelShift: () => void this._cancelShift(d),
                onDismissError: () => {
                  this._shiftError = null;
                },
              })
            : nothing
        }
        ${renderLightCycleStatusRow({
          data: d,
          mode,
          ratio,
          remainMin,
          lang,
          isDayPhase,
          isProtectedDark,
          lbl: this._lbl,
        })}
        ${renderLightCycleLiveRow({
          data: d,
          lightReadout,
          geneticsLabel,
          geneticsType,
          isAutoflower,
          showArmedGuardChip,
          lbl: this._lbl,
          onOpenMoreInfo: this._onOpenMoreInfo,
        })}
        ${renderLightCycleTimeline({
          data: d,
          geom,
          liveMin,
          remainMin,
          lang,
          scrubMin: this._scrubMin,
          stageWidthPx: this._stageWidthPx,
          onBarPointerDown: this._onBarPointerDown,
          onBarPointerMove: this._onBarPointerMove,
          onBarPointerUp: this._onBarPointerUp,
          onBarPointerCancel: this._onBarPointerCancel,
          onBarLostPointerCapture: this._onBarLostPointerCapture,
          onBarPointerLeave: this._onBarPointerLeave,
          onBarBlur: this._onBarBlur,
          onBarKeyDown: this._onBarKeyDown,
        })}
        ${renderLightCycleLegend({
          data: d,
          geom,
          mode,
          lang,
          lbl: this._lbl,
          onOpenMoreInfo: this._onOpenMoreInfo,
        })}
      </ha-card>
    `;
  }

  private _resolveShiftTargetEntity(d: LightCyclePayload): string | null {
    // Only KrautControl-owned entities resolve to a growbox config entry in services/targeting.py;
    // external grow_light_entity_id always fails with no_target_growbox_found.
    return (
      cleanString(d.status_entity_id) ||
      cleanString(d.phase_entity_id) ||
      cleanString(d.next_transition_entity_id) ||
      cleanString(d.quiet_hours_entity_id) ||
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
}

defineElementOnce("kraut-control-light-cycle-card", KrautControlLightCycleCard);

registerCustomCard(cardMeta("kraut-control-light-cycle-card").card);
