/**
 * Standalone & Dashboard 24-Hour Light Cycle Card
 * (`custom:kraut-control-light-cycle-card`).
 *
 * Displays a compact 24h SVG timeline (00:00–24:00) with overnight wrap
 * support, live moving time marker, sunrise/sunset ramps, pre-dark purge,
 * quiet hours overlay, flowering dark-period guard badge, 0/24 & 24/0 modes,
 * and a DST-safe countdown to the next light transition.
 */

import { css, html, LitElement, nothing, svg, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_TOKENS } from "../styles/tokens.ts";
import type { HomeAssistant, LightCyclePayload } from "../types.ts";

export interface LightCycleCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export interface TimelineSegment {
  startMin: number;
  endMin: number;
}

export interface LightCycleGeometry {
  litSegments: TimelineSegment[];
  sunriseSegments: TimelineSegment[];
  sunsetSegments: TimelineSegment[];
  purgeSegments: TimelineSegment[];
  quietSegments: TimelineSegment[];
}

const MINUTES_PER_DAY = 1440;
const BAR_X = 4;
const BAR_W = 592;
const BAR_Y = 7;
const BAR_H = 26;
const MIN_RAMP_VISUAL_W = 18;

/** Split a cyclic interval ``[startMin, startMin + durationMin)`` over 24h into 1 or 2 segments. */
export function splitIntervalSegments(
  startMin: number,
  durationMin: number,
): TimelineSegment[] {
  if (!Number.isFinite(durationMin) || durationMin <= 0) return [];
  const normStart =
    ((startMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  if (durationMin >= MINUTES_PER_DAY) {
    return [{ startMin: 0, endMin: MINUTES_PER_DAY }];
  }
  const end = normStart + durationMin;
  if (end <= MINUTES_PER_DAY) {
    return [{ startMin: normStart, endMin: end }];
  }
  return [
    { startMin: normStart, endMin: MINUTES_PER_DAY },
    { startMin: 0, endMin: end - MINUTES_PER_DAY },
  ];
}

/** Split a ``[startMin, endMin)`` window (supporting overnight wrap) into 1 or 2 segments. */
export function splitWindowSegments(
  startMin: number,
  endMin: number,
): TimelineSegment[] {
  const s = ((startMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const e = ((endMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const dur = s === e ? MINUTES_PER_DAY : (e - s + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return splitIntervalSegments(s, dur);
}

/** Compute all 24h bar segments (lit, ramps, pre-dark purge, quiet hours). */
export function computeLightCycleGeometry(
  data: LightCyclePayload,
): LightCycleGeometry {
  const mode = data.mode ?? "normal";
  const quietSegments = data.quiet_hours_enabled
    ? splitWindowSegments(
        data.quiet_hours_start_minutes ?? 22 * 60,
        data.quiet_hours_end_minutes ?? 7 * 60,
      )
    : [];

  if (mode === "continuous_dark") {
    return {
      litSegments: [],
      sunriseSegments: [],
      sunsetSegments: [],
      purgeSegments: [],
      quietSegments,
    };
  }
  if (mode === "continuous_light") {
    return {
      litSegments: [{ startMin: 0, endMin: MINUTES_PER_DAY }],
      sunriseSegments: [],
      sunsetSegments: [],
      purgeSegments: [],
      quietSegments,
    };
  }

  const startMin = data.lights_on_minutes ?? 6 * 60;
  const hoursOn = Math.max(0, Math.min(24, data.hours_on ?? 18));
  const onDuration = hoursOn * 60;
  const litSegments = splitIntervalSegments(startMin, onDuration);

  const sunriseDur = Math.min(
    onDuration / 2,
    Math.max(0, data.sunrise_ramp_minutes ?? 0),
  );
  const sunsetDur = Math.min(
    onDuration / 2,
    Math.max(0, data.sunset_ramp_minutes ?? 0),
  );
  const purgeDur = Math.min(
    onDuration,
    Math.max(0, data.pre_dark_purge_minutes ?? 0),
  );

  const sunriseSegments =
    data.is_dimmable && sunriseDur > 0
      ? splitIntervalSegments(startMin, sunriseDur)
      : [];
  const sunsetSegments =
    data.is_dimmable && sunsetDur > 0
      ? splitIntervalSegments(startMin + onDuration - sunsetDur, sunsetDur)
      : [];
  const purgeSegments =
    purgeDur > 0
      ? splitIntervalSegments(startMin + onDuration - purgeDur, purgeDur)
      : [];

  return {
    litSegments,
    sunriseSegments,
    sunsetSegments,
    purgeSegments,
    quietSegments,
  };
}

/** Format a minute countdown cleanly (e.g. ``10 h 35 min`` or ``18 min``). */
export function formatCountdownMinutes(totalMinutes: number): string {
  const clamped = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  if (hours <= 0) {
    return `${mins} min`;
  }
  if (mins === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${mins} min`;
}

/** Advance server local minutes smoothly using wall-clock elapsed time since fetch. */
export function computeLiveLocalMinutes(
  data: LightCyclePayload,
  nowMs: number,
  fetchedAtMs?: number | null,
): number {
  const baseMin = data.server_local_minutes ?? 0;
  const anchorMs =
    typeof fetchedAtMs === "number" && Number.isFinite(fetchedAtMs)
      ? fetchedAtMs
      : data.server_now_utc
        ? Date.parse(data.server_now_utc)
        : Number.NaN;
  if (!Number.isFinite(anchorMs)) {
    return ((baseMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  }
  const elapsedMin = Math.max(0, (nowMs - anchorMs) / 60000);
  return (
    (((baseMin + elapsedMin) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
    MINUTES_PER_DAY
  );
}

/** Compute live remaining minutes until the DST-safe UTC transition timestamp. */
export function computeMinutesUntilTransition(
  data: LightCyclePayload,
  nowMs: number,
): number | null {
  if (data.mode !== "normal") return null;
  if (data.next_transition_utc) {
    const targetMs = Date.parse(data.next_transition_utc);
    if (Number.isFinite(targetMs)) {
      return Math.max(0, (targetMs - nowMs) / 60000);
    }
  }
  return data.minutes_until_transition ?? null;
}

function minToX(minutes: number): number {
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY, minutes));
  return BAR_X + (clamped / MINUTES_PER_DAY) * BAR_W;
}

function formatHHMM(minutes: number): string {
  const total =
    ((Math.floor(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
    MINUTES_PER_DAY;
  const h = String(Math.floor(total / 60)).padStart(2, "0");
  const m = String(total % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function formatRatio(hoursOn: number, hoursOff: number): string {
  const fmt = (n: number): string =>
    Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)));
  return `${fmt(hoursOn)}/${fmt(hoursOff)}`;
}

/** Format ramp start/end windows (e.g. ``06:00–06:20 · 17:40–18:00``) for tooltips. */
export function formatRampWindows(geom: LightCycleGeometry): string {
  const fmtSeg = (segs: TimelineSegment[]): string => {
    if (segs.length === 0) return "";
    const first = segs[0];
    const last = segs[segs.length - 1];
    return `${formatHHMM(first.startMin)}–${formatHHMM(last.endMin)}`;
  };
  return [fmtSeg(geom.sunriseSegments), fmtSeg(geom.sunsetSegments)]
    .filter(Boolean)
    .join(" · ");
}

export interface LightLiveReadout {
  isOn: boolean;
  text: string;
}

export function formatGeneticsLabel(
  geneticsType: string | null | undefined,
  labels?: Record<string, string>,
): string | null {
  const norm = String(geneticsType || "")
    .trim()
    .toLowerCase();
  if (!norm) return null;
  if (norm === "autoflower") {
    return labels?.genetics_autoflower ?? "Autoflower";
  }
  if (norm === "photoperiod") {
    return labels?.genetics_photoperiod ?? "Photoperiod";
  }
  return geneticsType ? String(geneticsType) : null;
}

/** Format a subtle read-only live grow-light status chip (`On · 75 W` / `Off`, W-60). */
export function formatLightLiveReadout(
  data: LightCyclePayload,
): LightLiveReadout | null {
  if (!data.has_grow_light) return null;
  const labels = data.labels ?? {};
  const isOn =
    typeof data.actual_light_is_on === "boolean"
      ? data.actual_light_is_on
      : Boolean(data.is_lights_on);
  const stateLabel = isOn
    ? (labels.state_on ?? "On")
    : (labels.state_off ?? "Off");
  const parts: string[] = [stateLabel];
  if (
    isOn &&
    data.is_dimmable &&
    typeof data.current_light_pct === "number" &&
    Number.isFinite(data.current_light_pct) &&
    data.current_light_pct > 0
  ) {
    parts.push(`${Math.round(data.current_light_pct)}%`);
  }
  if (
    typeof data.current_light_power_w === "number" &&
    Number.isFinite(data.current_light_power_w) &&
    (isOn || data.current_light_power_w >= 0.5)
  ) {
    const rounded =
      data.current_light_power_w >= 10
        ? Math.round(data.current_light_power_w).toString()
        : data.current_light_power_w.toFixed(1);
    parts.push(`${rounded} W`);
  }
  return { isOn, text: parts.join(" · ") };
}

export class KrautControlLightCycleCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    css`
      ha-card {
        padding: 14px 16px 12px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      .lc-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }
      .lc-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .lc-header-badges {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .lc-tent-badge {
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
      }
      .lc-genetics-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: color-mix(in srgb, #10b981 12%, transparent);
        border: 1px solid color-mix(in srgb, #10b981 36%, transparent);
        color: var(--primary-text-color);
      }
      .lc-genetics-badge.is-auto {
        background: color-mix(in srgb, #8b5cf6 12%, transparent);
        border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
      }
      .lc-genetics-badge ha-icon,
      .lc-chip.is-genetics ha-icon {
        --mdc-icon-size: 14px;
      }
      .lc-chip.is-genetics {
        background: color-mix(in srgb, #10b981 12%, transparent);
        border-color: color-mix(in srgb, #10b981 36%, transparent);
        color: var(--primary-text-color);
      }
      .lc-chip.is-genetics.is-auto {
        background: color-mix(in srgb, #8b5cf6 12%, transparent);
        border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
      }
      .lc-status-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 6px 12px;
        margin-bottom: 8px;
        font-size: 0.95rem;
        line-height: var(--kc-lh-tight);
      }
      .lc-phase-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-weight: 600;
      }
      .lc-phase-pill.is-day {
        color: color-mix(in srgb, var(--warning-color, #d97706) 72%, var(--primary-text-color));
      }
      .lc-phase-pill.is-dark {
        color: color-mix(in srgb, var(--info-color, #5c6bc0) 68%, var(--primary-text-color));
      }
      .lc-countdown {
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        font-size: var(--kc-font-m);
      }
      .lc-countdown strong {
        color: var(--primary-text-color);
      }
      .lc-timeline {
        width: 100%;
      }
      .lc-now-track {
        position: relative;
        height: 18px;
        margin-bottom: 2px;
      }
      .lc-now-lbl {
        position: absolute;
        top: 0;
        font-size: var(--kc-font-xs);
        font-weight: 700;
        line-height: 1.25;
        color: var(--primary-text-color);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        transform: translateX(-50%);
      }
      .lc-now-lbl.is-start {
        transform: translateX(0);
      }
      .lc-now-lbl.is-end {
        transform: translateX(-100%);
      }
      .lc-svg-wrap {
        width: 100%;
        overflow: hidden;
      }
      svg.lc-svg {
        display: block;
        width: 100%;
        height: auto;
      }
      .lc-axis-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 3px;
        font-size: var(--kc-font-xs);
        line-height: 1.2;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .lc-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 10px;
      }
      .lc-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.3;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
      }
      .lc-chip.is-guard {
        background: color-mix(in srgb, #5c6bc0 14%, transparent);
        border-color: color-mix(in srgb, #5c6bc0 45%, transparent);
        color: var(--primary-text-color);
      }
      .lc-chip.is-purge {
        background: color-mix(in srgb, #00acc1 14%, transparent);
        border-color: color-mix(in srgb, #00acc1 45%, transparent);
        color: var(--primary-text-color);
      }
      .lc-chip.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 14%,
          transparent
        );
        border-color: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 48%,
          transparent
        );
        color: var(--primary-text-color);
      }
      .lc-chip.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 14%,
          transparent
        );
        border-color: color-mix(
          in srgb,
          var(--error-color, #e53935) 50%,
          transparent
        );
        color: var(--error-color, #e53935);
      }
      .lc-chip.is-lamp {
        color: var(--primary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .lc-chip.is-lamp.is-on {
        background: color-mix(in srgb, #f59e0b 12%, transparent);
        border-color: color-mix(in srgb, #f59e0b 38%, transparent);
      }
      .lc-chip ha-icon {
        --mdc-icon-size: 15px;
        color: var(--secondary-text-color);
      }
      .lc-chip.is-lamp.is-on ha-icon {
        color: #f59e0b;
      }
      .lc-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        display: inline-block;
        flex-shrink: 0;
      }
      .lc-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
      .lc-error {
        font-size: var(--kc-font-m);
        color: var(--error-color, #d9534f);
      }
    `,
  ];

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
  private _fetchedAtMs: number | null = null;
  private _timerId: ReturnType<typeof setInterval> | null = null;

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
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._timerId === null) {
      this._timerId = setInterval(() => {
        this._nowMs = Date.now();
        // Refresh from backend if we just crossed the scheduled transition
        if (this._data?.next_transition_utc) {
          const targetMs = Date.parse(this._data.next_transition_utc);
          if (Number.isFinite(targetMs) && this._nowMs >= targetMs + 2000) {
            this._lastFetchKey = "";
            void this._maybeRefresh();
          }
        }
      }, 30000);
      (this._timerId as unknown as { unref?: () => void })?.unref?.();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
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
    return (
      this._config.language ||
      this._hass?.locale?.language ||
      this._hass?.language ||
      "en"
    );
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
    const stPhase = phaseEid && states ? states[phaseEid]?.state ?? "" : "";
    const stStatus = statusEid && states ? states[statusEid]?.state ?? "" : "";
    const stLights =
      statusEid && states
        ? String(states[statusEid]?.attributes?.is_lights_on ?? "")
        : "";
    const stTrans = transEid && states ? states[transEid]?.state ?? "" : "";
    const stQuiet = quietEid && states ? states[quietEid]?.state ?? "" : "";
    const stLight = lightEid && states ? states[lightEid]?.state ?? "" : "";
    const rawPower = powerEid && states ? states[powerEid]?.state : undefined;
    const parsedPower = rawPower !== undefined ? Number(rawPower) : NaN;
    const stPower = Number.isFinite(parsedPower)
      ? String(Math.round(parsedPower * 2) / 2)
      : (rawPower ?? "");
    return `${lang}|${growbox}|${cfgEntity}|${stPhase}|${stStatus}|${stLights}|${stTrans}|${stQuiet}|${stLight}|${stPower}`;
  }

  private async _maybeRefresh(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextKey = this._computeWatchKey();
    if (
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
    const clipId = `lc-clip-${d.entry_id || "default"}`;
    const nowX = minToX(liveMin);
    const nowPct = Math.max(0, Math.min(100, (liveMin / MINUTES_PER_DAY) * 100));
    const nowText = formatHHMM(liveMin);
    const nowAlignCls =
      nowPct < 8 ? "is-start" : nowPct > 92 ? "is-end" : "";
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

              <!-- Sunrise ramp overlay (enforces visual minimum width for 15-20 min ramps, W-08) -->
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
        <!-- HTML hour axis labels: never shrink with SVG width (W-09) -->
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
    if (this._error) {
      return html`
        <ha-card>
          <div class="lc-error">${this._error}</div>
        </ha-card>
      `;
    }
    if (!this._data) {
      return html`
        <ha-card>
          <div class="lc-hint">
            ${this._loading ? "Loading light cycle…" : "Waiting for KrautControl…"}
          </div>
        </ha-card>
      `;
    }
    if (!this._data.found) {
      return html`
        <ha-card>
          <div class="lc-hint">
            ${this._data.empty_message || "No active KrautControl growbox found."}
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
        isDay &&
        d.is_dimmable &&
        typeof d.current_light_pct === "number" &&
        d.current_light_pct > 0
          ? ` · ${Math.round(d.current_light_pct)}%`
          : "";
      statusText = `${periodLabel} (${ratio})${dimSuffix}`;

      const switchTime =
        d.next_transition_local ||
        (d.next_transition_action === "off"
          ? d.lights_off_time
          : d.lights_on_time) ||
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
      mode === "normal" &&
      Boolean(d.is_dimmable) &&
      (sunriseMin > 0 || sunsetMin > 0);
    const rampDurationText =
      sunriseMin > 0 && sunsetMin > 0 && sunriseMin !== sunsetMin
        ? `${sunriseMin} / ${sunsetMin} min`
        : `${sunriseMin > 0 ? sunriseMin : sunsetMin} min`;
    const hasPurge = mode === "normal" && (d.pre_dark_purge_minutes ?? 0) > 0;
    const lightReadout = formatLightLiveReadout(d);
    const geneticsLabel = formatGeneticsLabel(d.genetics_type, d.labels);
    const isAutoflower =
      String(d.genetics_type || "").trim().toLowerCase() === "autoflower";

    return html`
      <ha-card>
        ${showHeader
          ? html`
              <div class="lc-header">
                <div class="lc-title">
                  ☀️ ${this._lbl("heading", "24h Light Cycle")}
                </div>
                <div class="lc-header-badges">
                  ${geneticsLabel
                    ? html`
                        <span
                          class="lc-genetics-badge ${isAutoflower ? "is-auto" : ""}"
                          data-genetics-badge="true"
                          data-genetics-type=${String(d.genetics_type || "")}
                        >
                          <ha-icon
                            icon=${isAutoflower
                              ? "mdi:sprout"
                              : "mdi:sun-clock-outline"}
                          ></ha-icon>
                          ${geneticsLabel}
                        </span>
                      `
                    : nothing}
                  ${d.growbox
                    ? html`<span class="lc-tent-badge">${d.growbox}</span>`
                    : nothing}
                </div>
              </div>
            `
          : nothing}

        <div class="lc-status-row">
          <span
            class="lc-phase-pill ${mode === "continuous_light" || d.is_lights_on
              ? "is-day"
              : "is-dark"}"
          >
            ${statusText}
          </span>
          ${countdownHtml}
        </div>

        ${this._renderTimelineSvg(d, geom, liveMin)}

        <div class="lc-badges">
          ${!showHeader && geneticsLabel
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
            : nothing}
          ${lightReadout
            ? html`
                <span
                  class="lc-chip is-lamp ${lightReadout.isOn ? "is-on" : ""}"
                >
                  <ha-icon
                    icon="${lightReadout.isOn
                      ? "mdi:lightbulb-on-outline"
                      : "mdi:lightbulb-outline"}"
                  ></ha-icon>
                  ${this._lbl("lamp_label", "Lamp")}: ${lightReadout.text}
                </span>
              `
            : nothing}
          ${mode === "normal" && d.lights_on_time && d.lights_off_time
            ? html`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#f59e0b"></span>
                  ${d.lights_on_time}–${d.lights_off_time}
                </span>
              `
            : nothing}
          ${d.dark_period_light_leak_guard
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
            : nothing}
          ${hasRamps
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
            : nothing}
          ${hasPurge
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
            : nothing}
          ${d.quiet_hours_enabled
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
            : nothing}
          ${d.inspection_light_active
            ? html`
                <span class="lc-chip is-warn">
                  🔦 ${this._lbl("inspection_active", "Inspection light active")}
                </span>
              `
            : nothing}
          ${d.thermal_shutoff_active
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
              : nothing}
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
