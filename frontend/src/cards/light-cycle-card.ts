/**
 * Standalone & Dashboard 24-Hour Light Cycle Card
 * (`custom:kraut-control-light-cycle-card`).
 *
 * Displays a compact 24h SVG timeline (00:00–24:00) with overnight wrap
 * support, live moving time marker, sunrise/sunset ramps, pre-dark purge,
 * quiet hours overlay, flowering dark-period guard badge, 0/24 & 24/0 modes,
 * and a DST-safe countdown to the next light transition.
 */

import { html, LitElement, nothing, svg, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import {
  BAR_H,
  BAR_W,
  BAR_X,
  BAR_Y,
  computeLightCycleGeometry,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
  formatCountdownMinutes,
  formatGeneticsLabel,
  formatHHMM,
  formatLightLiveReadout,
  formatRampWindows,
  formatRatio,
  type LightCycleCardConfig,
  type LightCycleGeometry,
  type LightLiveReadout,
  MIN_RAMP_VISUAL_W,
  minToX,
  splitIntervalSegments,
  splitWindowSegments,
  type TimelineSegment,
} from "../light_cycle/geometry.ts";
import { LIGHT_CYCLE_STYLES } from "../light_cycle/styles.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_TOKENS } from "../styles/tokens.ts";
import type { HomeAssistant, LightCyclePayload } from "../types.ts";
import { quantizePowerState, resolveCardLang, resolveCardLangKey, unrefTimer } from "./shared.ts";

export type { LightCycleCardConfig, LightCycleGeometry, LightLiveReadout, TimelineSegment };
export {
  computeLightCycleGeometry,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
  formatCountdownMinutes,
  formatGeneticsLabel,
  formatLightLiveReadout,
  formatRampWindows,
  splitIntervalSegments,
  splitWindowSegments,
};

export class KrautControlLightCycleCard extends LitElement {
  static override styles = [KC_TOKENS, LIGHT_CYCLE_STYLES];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _nowMs: { state: true },
  };

  static getStubConfig(): LightCycleCardConfig {
    return {
      type: "custom:kraut-control-light-cycle-card",
      show_header: true,
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastFetchKey = "";
  private _fetchSeq = 0;
  private _retryAfterMs = 0;
  private _lastBoundaryRefreshKey = "";
  private _lastBoundaryRefreshAtMs = 0;
  private _fetchedAtMs: number | null = null;
  private _timerId: ReturnType<typeof setInterval> | null = null;
  private _wsSub: WsSubscriptionController<LightCyclePayload>;

  declare private _config: LightCycleCardConfig;
  declare private _data: LightCyclePayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._nowMs = Date.now();
    this._wsSub = new WsSubscriptionController<LightCyclePayload>(this, {
      subscribeType: "kraut_control/subscribe_light_cycle",
      fallbackType: "kraut_control/light_cycle",
      onData: (payload) => {
        this._data = payload;
        this._loading = false;
        this._error = null;
        this._retryAfterMs = 0;
        this._fetchedAtMs = Date.now();
        this._nowMs = this._fetchedAtMs;
        this._lastFetchKey = this._computeWatchKey();
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 30000;
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._timerId === null) {
      this._timerId = setInterval(() => {
        this._nowMs = Date.now();
        // Refresh from backend if we just crossed the scheduled transition
        const nextUtc = this._data?.next_transition_utc;
        if (
          nextUtc &&
          this._nowMs >= this._retryAfterMs &&
          (typeof document === "undefined" || !document.hidden)
        ) {
          const targetMs = Date.parse(nextUtc);
          const sameTargetCooldown =
            nextUtc === this._lastBoundaryRefreshKey &&
            this._nowMs - this._lastBoundaryRefreshAtMs < 60_000;
          if (Number.isFinite(targetMs) && this._nowMs >= targetMs + 2000 && !sameTargetCooldown) {
            this._lastBoundaryRefreshKey = nextUtc;
            this._lastBoundaryRefreshAtMs = this._nowMs;
            void this._maybeRefresh(true);
          }
        }
      }, 30000);
      unrefTimer(this._timerId);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._fetchSeq += 1;
    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
  }

  setConfig(config: LightCycleCardConfig): void {
    this._config = config || {};
    this._lastFetchKey = "";
    this._retryAfterMs = 0;
    if (this._hass) {
      void this._maybeRefresh();
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (hass) {
      void this._maybeRefresh();
    } else {
      this._wsSub.sync(null, "", {});
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 2;
  }

  getGridOptions(): { columns: number | string; rows: string } {
    return { columns: 12, rows: "auto" };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
  }

  private _computeWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const states = this._hass?.states;
    const phaseEid = this._data?.phase_entity_id || "";
    const statusEid = this._data?.status_entity_id || cfgEntity;
    const transEid = this._data?.next_transition_entity_id || "";
    const quietEid = this._data?.quiet_hours_entity_id || "";
    const lightEid = this._data?.grow_light_entity_id || "";
    const powerEid = this._data?.light_power_sensor_entity_id || "";
    const stPhase = phaseEid && states ? (states[phaseEid]?.state ?? "") : "";
    const stStatus = statusEid && states ? (states[statusEid]?.state ?? "") : "";
    const stLights =
      statusEid && states ? String(states[statusEid]?.attributes?.is_lights_on ?? "") : "";
    const stTrans = transEid && states ? (states[transEid]?.state ?? "") : "";
    const stQuiet = quietEid && states ? (states[quietEid]?.state ?? "") : "";
    const lightState = lightEid && states ? states[lightEid] : undefined;
    const stLight = lightState
      ? `${lightState.state}:${String(lightState.attributes?.brightness ?? "")}`
      : "";
    const rawPower = powerEid && states ? states[powerEid]?.state : undefined;
    const stPower = quantizePowerState(rawPower);
    return `${lang}|${growbox}|${cfgEntity}|${stPhase}|${stStatus}|${stLights}|${stTrans}|${stQuiet}|${stLight}|${stPower}`;
  }

  private _syncPushSubscription(force = false): boolean {
    if (!this._hass?.connection?.subscribeMessage) return false;
    const lang = this._resolvedLang();
    const params: Record<string, unknown> = { language: lang };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    const key = `${lang}|${this._config.growbox || ""}|${this._config.entity || ""}`;
    this._wsSub.sync(this._hass, key, params);
    if (force && this._wsSub.isSubscribed) {
      void this._wsSub.refresh();
    }
    return true;
  }

  private async _maybeRefresh(force = false): Promise<void> {
    if (this._syncPushSubscription(force)) return;
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextKey = this._computeWatchKey();
    if (
      !force &&
      nextKey === this._lastFetchKey &&
      (this._data !== null || this._loading || Date.now() < this._retryAfterMs)
    ) {
      return;
    }
    this._lastFetchKey = nextKey;

    const seq = ++this._fetchSeq;
    this._loading = true;
    this._error = null;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/light_cycle",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) {
        wsMsg.growbox = this._config.growbox;
      }
      if (this._config.entity) {
        wsMsg.entity_id = this._config.entity;
      }
      const payload = await this._hass.callWS<LightCyclePayload>(wsMsg);
      if (seq !== this._fetchSeq) return;
      this._data = payload;
      const arrivedMs = Date.now();
      this._fetchedAtMs = arrivedMs;
      this._nowMs = arrivedMs;
      this._retryAfterMs = 0;
      this._lastFetchKey = this._computeWatchKey();
    } catch (err) {
      if (seq !== this._fetchSeq) return;
      this._error = extractHaErrorMessage(err);
      this._retryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._fetchSeq) {
        this._loading = false;
      }
    }
  }

  private _lbl(key: string, fallback: string): string {
    return this._data?.labels?.[key] ?? fallback;
  }

  private _renderTimelineSvg(
    d: LightCyclePayload,
    geom: LightCycleGeometry,
    liveMin: number,
  ): TemplateResult {
    const safeClipSuffix = (d.entry_id || "default").replace(/[^a-zA-Z0-9_-]/g, "");
    const clipId = `lc-clip-${safeClipSuffix || "default"}`;
    const nowX = minToX(liveMin);
    const nowPct = Math.max(0, Math.min(100, (nowX / 600) * 100));
    const nowText = formatHHMM(liveMin);
    const nowAlignCls = nowPct < 8 ? "is-start" : nowPct > 92 ? "is-end" : "";
    const rampLabel = this._lbl("ramp_label", "Sunrise/Sunset ramp");

    return html`
      <div class="lc-timeline">
        <div class="lc-now-track" aria-hidden="true">
          <span
            class="lc-now-lbl ${nowAlignCls}"
            style="left:${nowPct.toFixed(2)}%"
          >
            ${nowText}
          </span>
        </div>
        <div class="lc-svg-wrap">
          <svg
            class="lc-svg"
            viewBox="0 0 600 40"
            role="img"
            aria-label="${this._lbl("heading", "24h Light Cycle")}"
          >
            <defs>
              <clipPath id="${clipId}">
                <rect
                  x="${BAR_X}"
                  y="${BAR_Y}"
                  width="${BAR_W}"
                  height="${BAR_H}"
                  rx="7"
                  ry="7"
                ></rect>
              </clipPath>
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
            <g clip-path="url(#${clipId})">
              <rect
                x="${BAR_X}"
                y="${BAR_Y}"
                width="${BAR_W}"
                height="${BAR_H}"
                fill="#263159"
              ></rect>

              <!-- Lit segments (supports overnight wrap) -->
              ${geom.litSegments.map((seg) => {
                const x = minToX(seg.startMin);
                const w = Math.max(1, minToX(seg.endMin) - x);
                return svg`<rect x="${x}" y="${BAR_Y}" width="${w}" height="${BAR_H}" fill="url(#lc-lit-grad)"></rect>`;
              })}

              <!-- Sunrise ramp overlay (enforces visual minimum width for 15-20 min ramps) -->
              ${geom.sunriseSegments.map((seg) => {
                const x = minToX(seg.startMin);
                const naturalW = minToX(seg.endMin) - x;
                const maxAvailW = BAR_X + BAR_W - x;
                const w = Math.min(maxAvailW, Math.max(MIN_RAMP_VISUAL_W, naturalW));
                const winText = `${formatHHMM(seg.startMin)}–${formatHHMM(seg.endMin)}`;
                return svg`<rect x="${x}" y="${BAR_Y}" width="${w}" height="${BAR_H}" fill="url(#lc-sunrise-grad)"><title>${rampLabel}: ${winText}</title></rect>`;
              })}

              <!-- Sunset ramp overlay -->
              ${geom.sunsetSegments.map((seg) => {
                const xEnd = minToX(seg.endMin);
                const naturalW = xEnd - minToX(seg.startMin);
                const maxAvailW = xEnd - BAR_X;
                const w = Math.min(maxAvailW, Math.max(MIN_RAMP_VISUAL_W, naturalW));
                const x = Math.max(BAR_X, xEnd - w);
                const winText = `${formatHHMM(seg.startMin)}–${formatHHMM(seg.endMin)}`;
                return svg`<rect x="${x}" y="${BAR_Y}" width="${w}" height="${BAR_H}" fill="url(#lc-sunset-grad)"><title>${rampLabel}: ${winText}</title></rect>`;
              })}

              <!-- Pre-Dark Purge band (top ribbon before lights-off) -->
              ${geom.purgeSegments.map((seg) => {
                const x = minToX(seg.startMin);
                const w = Math.max(4, minToX(seg.endMin) - x);
                return svg`<rect x="${x}" y="${BAR_Y}" width="${w}" height="6" fill="#00acc1" fill-opacity="0.95"></rect>`;
              })}

              <!-- Quiet hours overlay (bottom ribbon) -->
              ${geom.quietSegments.map((seg) => {
                const x = minToX(seg.startMin);
                const w = Math.max(3, minToX(seg.endMin) - x);
                return svg`<rect x="${x}" y="${BAR_Y + BAR_H - 5}" width="${w}" height="5" fill="#9575cd" fill-opacity="0.92"></rect>`;
              })}
            </g>

            <!-- Subtle outer border -->
            <rect
              x="${BAR_X}"
              y="${BAR_Y}"
              width="${BAR_W}"
              height="${BAR_H}"
              rx="7"
              ry="7"
              fill="none"
              stroke="var(--divider-color, rgba(127, 127, 127, 0.35))"
              stroke-width="1"
            ></rect>

            <!-- Hour grid ticks -->
            ${[0, 360, 720, 1080, 1440].map((m) => {
              const x = minToX(m);
              return svg`
                <line x1="${x}" y1="${BAR_Y + BAR_H}" x2="${x}" y2="${BAR_Y + BAR_H + 5}" stroke="var(--divider-color, rgba(127, 127, 127, 0.55))" stroke-width="1"></line>
              `;
            })}

            <!-- Live wall-clock marker -->
            <line
              x1="${nowX}"
              y1="${BAR_Y - 3}"
              x2="${nowX}"
              y2="${BAR_Y + BAR_H + 4}"
              stroke="var(--primary-text-color, #111)"
              stroke-width="2"
            ></line>
            <circle
              cx="${nowX}"
              cy="${BAR_Y - 3}"
              r="3.5"
              fill="var(--primary-color, #03a9f4)"
              stroke="var(--ha-card-background, #fff)"
              stroke-width="1.5"
            ></circle>
          </svg>
        </div>
        <!-- HTML hour axis labels: never shrink with SVG width -->
        <div class="lc-axis-row" aria-hidden="true">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>24:00</span>
        </div>
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const isDe = resolveCardLangKey(this._hass, this._config.language) === "de";
    if (this._error) {
      return html`
        <ha-card>
          <div class="lc-error" role="alert">${this._error}</div>
        </ha-card>
      `;
    }
    if (!this._data) {
      return html`
        <ha-card>
          <div class="lc-hint">
            ${
              this._loading
                ? isDe
                  ? "Lade Lichtzyklus…"
                  : "Loading light cycle…"
                : isDe
                  ? "Warte auf KrautControl…"
                  : "Waiting for KrautControl…"
            }
          </div>
        </ha-card>
      `;
    }
    if (!this._data.found) {
      return html`
        <ha-card>
          <div class="lc-hint">
            ${
              this._data.empty_message ||
              (isDe
                ? "Keine aktive KrautControl-Growbox gefunden."
                : "No active KrautControl growbox found.")
            }
          </div>
        </ha-card>
      `;
    }

    const d = this._data;
    const showHeader = this._config.show_header !== false;
    const mode = d.mode ?? "normal";
    const geom = computeLightCycleGeometry(d);
    const liveMin = computeLiveLocalMinutes(d, this._nowMs, this._fetchedAtMs);
    const ratio = formatRatio(d.hours_on ?? 0, d.hours_off ?? 24);
    const remainMin = computeMinutesUntilTransition(d, this._nowMs);

    let statusText: string;
    let countdownHtml: TemplateResult | typeof nothing = nothing;
    if (mode === "continuous_dark") {
      statusText = `🌙 ${this._lbl("continuous_dark", "Continuous dark (0/24) — no scheduled switch")}`;
    } else if (mode === "continuous_light") {
      statusText = `☀️ ${this._lbl("continuous_light", "Continuous light (24/0) — no scheduled switch")}`;
    } else {
      const isDay = Boolean(d.is_lights_on);
      const periodLabel = isDay
        ? `☀️ ${this._lbl("day_period", "Day period")}`
        : d.dark_period_light_leak_guard
          ? `🛡️ ${this._lbl("dark_period_protected", "Dark period protected")}`
          : `🌙 ${this._lbl("dark_period", "Dark period")}`;
      const dimSuffix =
        isDay && d.is_dimmable && typeof d.current_light_pct === "number" && d.current_light_pct > 0
          ? ` · ${Math.round(d.current_light_pct)}%`
          : "";
      statusText = `${periodLabel} (${ratio})${dimSuffix}`;

      const switchTime =
        d.next_transition_local ||
        (d.next_transition_action === "off" ? d.lights_off_time : d.lights_on_time) ||
        "";
      if (switchTime) {
        const actionTemplate =
          d.next_transition_action === "off"
            ? this._lbl("lights_off_at", "Lights off at {time}")
            : this._lbl("lights_on_at", "Lights on at {time}");
        const actionText = actionTemplate.replace("{time}", switchTime);
        const durText =
          remainMin !== null
            ? this._lbl("in_duration", "in {duration}").replace(
                "{duration}",
                formatCountdownMinutes(remainMin),
              )
            : "";
        countdownHtml = html`
          <span class="lc-countdown">
            <strong>${actionText}</strong>${durText ? ` (${durText})` : ""}
          </span>
        `;
      }
    }

    const sunriseMin = Math.round(d.sunrise_ramp_minutes ?? 0);
    const sunsetMin = Math.round(d.sunset_ramp_minutes ?? 0);
    const hasRamps =
      mode === "normal" && Boolean(d.is_dimmable) && (sunriseMin > 0 || sunsetMin > 0);
    const rampDurationText =
      sunriseMin > 0 && sunsetMin > 0 && sunriseMin !== sunsetMin
        ? `${sunriseMin} / ${sunsetMin} min`
        : `${sunriseMin > 0 ? sunriseMin : sunsetMin} min`;
    const hasPurge = mode === "normal" && (d.pre_dark_purge_minutes ?? 0) > 0;
    const lightReadout = formatLightLiveReadout(d);
    const geneticsLabel = formatGeneticsLabel(d.genetics_type, d.labels);
    const isAutoflower =
      String(d.genetics_type || "")
        .trim()
        .toLowerCase() === "autoflower";

    return html`
      <ha-card>
        ${
          showHeader
            ? html`
              <div class="lc-header">
                <div class="lc-title">
                  ☀️ ${this._lbl("heading", "24h Light Cycle")}
                </div>
                <div class="lc-header-badges">
                  ${
                    geneticsLabel
                      ? html`
                        <span
                          class="lc-genetics-badge ${isAutoflower ? "is-auto" : ""}"
                          data-genetics-badge="true"
                          data-genetics-type=${String(d.genetics_type || "")}
                        >
                          <ha-icon
                            icon=${isAutoflower ? "mdi:sprout" : "mdi:sun-clock-outline"}
                          ></ha-icon>
                          ${geneticsLabel}
                        </span>
                      `
                      : nothing
                  }
                  ${d.growbox ? html`<span class="lc-tent-badge">${d.growbox}</span>` : nothing}
                </div>
              </div>
            `
            : nothing
        }

        <div class="lc-status-row">
          <span
            class="lc-phase-pill ${
              mode === "continuous_light" || d.is_lights_on ? "is-day" : "is-dark"
            }"
          >
            ${statusText}
          </span>
          ${countdownHtml}
        </div>

        ${this._renderTimelineSvg(d, geom, liveMin)}

        <div class="lc-badges">
          ${
            !showHeader && geneticsLabel
              ? html`
                <span
                  class="lc-chip is-genetics ${isAutoflower ? "is-auto" : ""}"
                  data-genetics-badge="true"
                  data-genetics-type=${String(d.genetics_type || "")}
                >
                  <ha-icon
                    icon=${isAutoflower ? "mdi:sprout" : "mdi:sun-clock-outline"}
                  ></ha-icon>
                  ${geneticsLabel}
                </span>
              `
              : nothing
          }
          ${
            lightReadout
              ? html`
                <span
                  class="lc-chip is-lamp ${lightReadout.isOn ? "is-on" : ""}"
                >
                  <ha-icon
                    icon="${
                      lightReadout.isOn ? "mdi:lightbulb-on-outline" : "mdi:lightbulb-outline"
                    }"
                  ></ha-icon>
                  ${this._lbl("lamp_label", "Lamp")}: ${lightReadout.text}
                </span>
              `
              : nothing
          }
          ${
            mode === "normal" && d.lights_on_time && d.lights_off_time
              ? html`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#f59e0b"></span>
                  ${d.lights_on_time}–${d.lights_off_time}
                </span>
              `
              : nothing
          }
          ${
            d.dark_period_light_leak_guard
              ? html`
                <span class="lc-chip is-guard">
                  🛡️ ${this._lbl("flowering_guard", "Flowering dark guard")}
                  <kc-tooltip
                    label=${this._lbl("flowering_guard", "Flowering dark guard")}
                    text=${this._lbl(
                      "flowering_guard_tooltip",
                      "Blocks light leaks, inspection lights, and camera snapshots during the flowering dark period.",
                    )}
                  ></kc-tooltip>
                </span>
              `
              : nothing
          }
          ${
            hasRamps
              ? html`
                <span class="lc-chip">
                  ${this._lbl("ramp_label", "Sunrise/Sunset ramp")}:
                  ${rampDurationText}
                  <kc-tooltip
                    label=${this._lbl("ramp_label", "Sunrise/Sunset ramp")}
                    text=${[
                      formatRampWindows(geom),
                      this._lbl(
                        "ramp_tooltip",
                        "Gently ramps grow-light intensity up at lights-on and down before lights-off to reduce light stress.",
                      ),
                    ]
                      .filter(Boolean)
                      .join(" — ")}
                  ></kc-tooltip>
                </span>
              `
              : nothing
          }
          ${
            hasPurge
              ? html`
                <span class="lc-chip ${d.in_pre_dark_purge ? "is-purge" : ""}">
                  <span class="lc-dot" style="background:#00acc1"></span>
                  ${this._lbl("purge_label", "Pre-Dark Purge")}:
                  ${Math.round(d.pre_dark_purge_minutes ?? 0)} min
                  <kc-tooltip
                    label=${this._lbl("purge_label", "Pre-Dark Purge")}
                    text=${this._lbl(
                      "purge_tooltip",
                      "Boosts exhaust shortly before lights-off to lower absolute humidity ahead of the dark-period temperature drop.",
                    )}
                  ></kc-tooltip>
                </span>
              `
              : nothing
          }
          ${
            d.quiet_hours_enabled
              ? html`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#9575cd"></span>
                  ${this._lbl("quiet_hours_label", "Quiet hours")}:
                  ${d.quiet_hours_start}–${d.quiet_hours_end}
                  <kc-tooltip
                    label=${this._lbl("quiet_hours_label", "Quiet hours")}
                    text=${this._lbl(
                      "quiet_hours_tooltip",
                      "Caps maximum fan speed during the configured quiet window (P0–P1 safety guards still take priority).",
                    )}
                  ></kc-tooltip>
                </span>
              `
              : nothing
          }
          ${
            d.inspection_light_active
              ? html`
                <span class="lc-chip is-warn">
                  🔦 ${this._lbl("inspection_active", "Inspection light active")}
                </span>
              `
              : nothing
          }
          ${
            d.thermal_shutoff_active
              ? html`
                <span class="lc-chip is-danger">
                  🌡️ ${this._lbl("thermal_shutoff", "Thermal shutoff (P0)")}
                </span>
              `
              : d.thermal_dimming_active
                ? html`
                  <span class="lc-chip is-warn">
                    🌡️ ${this._lbl("thermal_dim", "Thermal dimming")}
                  </span>
                `
                : nothing
          }
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-light-cycle-card", KrautControlLightCycleCard);

registerCustomCard({
  type: "kraut-control-light-cycle-card",
  name: "KrautControl 24h Light Cycle",
  description:
    "Graphical 24-hour photoperiod bar with live time marker, ramps, pre-dark purge, quiet hours, flowering guard, and DST-safe next switch countdown.",
  preview: true,
});
