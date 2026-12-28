/**
 * Pure 24-hour light-cycle geometry, alert evaluation, timeline inspection,
 * countdown, and formatting helpers for `custom:kraut-control-light-cycle-card`.
 */

import { LIGHT_CYCLE_I18N } from "../../generated/i18n/light_cycle.ts";
import {
  formatCompactDecimal,
  formatDecimal,
  formatDuration,
  formatGeneticsLabel as formatGeneticsLabelWithMap,
  formatPercent,
} from "../../shared/format.ts";
import type { LightCyclePayload } from "../../types.ts";
import { resolveCardLabels, tCard } from "../shared.ts";

export interface LightCycleCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  suppress_redundant_alerts?: boolean;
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

export interface LightLiveReadout {
  isOn: boolean;
  isUnavailable?: boolean;
  isMismatch?: boolean;
  mismatchSeverity?: "danger" | "warn";
  text: string;
}

export type LightCycleAlertId =
  | "thermal_shutoff"
  | "lamp_unavailable"
  | "light_leak"
  | "lamp_on_dark"
  | "lamp_off_day"
  | "thermal_dim"
  | "inspection"
  | "pre_dark_purge";

export interface LightCycleAlert {
  id: LightCycleAlertId;
  severity: "danger" | "warn" | "info";
  icon: string;
  text: string;
}

export interface TimelineInspection {
  minute: number;
  timeText: string;
  isLit: boolean;
  tags: string[];
}

export const MINUTES_PER_DAY = 1440;
// MIN_RAMP_VISUAL_W keeps short sunrise/sunset ramps visible on a 24h scale.
export const MIN_RAMP_VISUAL_W = 18;

/** Wrap a finite minute value into `[0, 1440)` without `-0` or `+1440` precision loss. */
function _normalizeMinuteOfDay(minute: number): number {
  const rem = minute % MINUTES_PER_DAY;
  if (rem === 0) return 0;
  if (rem > 0) return rem;
  const wrapped = rem + MINUTES_PER_DAY;
  return wrapped === MINUTES_PER_DAY ? 0 : wrapped;
}

function _positiveFinite(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function _resolveLang(lang: string | undefined, payloadLang: string | undefined): string {
  const explicit = lang?.trim();
  if (explicit) return explicit;
  return payloadLang?.trim() || "en";
}

function _formatWatts(powerW: number, lang: string): string {
  // Switch to integer watts once 1-decimal rounding reaches 10.0 W so "10.0 W" never appears.
  const decimals = Math.round(powerW * 10) >= 100 ? 0 : 1;
  return `${formatDecimal(powerW, decimals, lang)} W`;
}

function _sanitizeRampMinutes(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  const rounded = Math.round(minutes);
  return Number.isFinite(rounded * 60) ? rounded : 0;
}

function _resolveNormalHoursOn(data: LightCyclePayload): number {
  // Honor effective_hours_on (e.g. shortened daytime during an active earlier-shift step)
  // so lit, sunset-ramp, and pre-dark-purge bar geometry matches lights_off_time.
  if (typeof data.effective_hours_on === "number" && Number.isFinite(data.effective_hours_on)) {
    return Math.max(0, Math.min(24, data.effective_hours_on));
  }
  if (typeof data.hours_on === "number") {
    // Non-finite hours_on fails closed to 0 (continuous dark), matching engine/photoperiod.py.
    return Number.isFinite(data.hours_on) ? Math.max(0, Math.min(24, data.hours_on)) : 0;
  }
  return data.effective_hours_on !== undefined ? 0 : 18;
}

interface _LightMismatch {
  id: "light_leak" | "lamp_on_dark" | "lamp_off_day";
  severity: "danger" | "warn";
}

function _classifyLightMismatch(
  data: LightCyclePayload,
  actualIsOn: boolean,
  expectedOn: boolean | null,
): _LightMismatch | null {
  if (expectedOn === null) return null;
  // Flowering dark-period guard forbids inspection lighting, so a lit lamp during guarded
  // dark periods is always flagged as a danger light leak even on inconsistent payloads.
  if (
    actualIsOn &&
    !expectedOn &&
    (!data.inspection_light_active || data.dark_period_light_leak_guard)
  ) {
    return data.dark_period_light_leak_guard
      ? { id: "light_leak", severity: "danger" }
      : { id: "lamp_on_dark", severity: "warn" };
  }
  if (!actualIsOn && expectedOn && !data.thermal_shutoff_active) {
    return { id: "lamp_off_day", severity: "warn" };
  }
  return null;
}

/** Split a cyclic interval `[startMin, startMin + durationMin)` over 24h into 1–2 segments. */
export function splitIntervalSegments(startMin: number, durationMin: number): TimelineSegment[] {
  if (!Number.isFinite(startMin) || !Number.isFinite(durationMin) || durationMin <= 0) return [];
  if (durationMin >= MINUTES_PER_DAY) {
    return [{ startMin: 0, endMin: MINUTES_PER_DAY }];
  }
  const normStart = _normalizeMinuteOfDay(startMin);
  const end = normStart + durationMin;
  // Guard against sub-ULP durations absorbed by normStart producing a zero-width segment.
  if (end <= normStart) return [];
  if (end <= MINUTES_PER_DAY) {
    return [{ startMin: normStart, endMin: end }];
  }
  return [
    { startMin: normStart, endMin: MINUTES_PER_DAY },
    { startMin: 0, endMin: end - MINUTES_PER_DAY },
  ];
}

/** Split a `[startMin, endMin)` window (supporting overnight wrap) into 1 or 2 segments. */
export function splitWindowSegments(startMin: number, endMin: number): TimelineSegment[] {
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin)) return [];
  const s = _normalizeMinuteOfDay(startMin);
  const e = _normalizeMinuteOfDay(endMin);
  // Equal endpoints denote an always-active 24h window, matching engine/photoperiod.py.
  if (s === e) {
    return [{ startMin: 0, endMin: MINUTES_PER_DAY }];
  }
  if (s < e) {
    return [{ startMin: s, endMin: e }];
  }
  if (e === 0) {
    return [{ startMin: s, endMin: MINUTES_PER_DAY }];
  }
  return [
    { startMin: s, endMin: MINUTES_PER_DAY },
    { startMin: 0, endMin: e },
  ];
}

/** Return true if a local minute `0..1440` falls inside any timeline segment. */
export function isMinuteInSegments(minute: number, segments: readonly TimelineSegment[]): boolean {
  if (!Number.isFinite(minute)) return false;
  const m = _normalizeMinuteOfDay(minute);
  return segments.some((seg) => m >= seg.startMin && m < seg.endMin);
}

function _staticGeometry(quietSegments: TimelineSegment[], fullDay: boolean): LightCycleGeometry {
  return {
    litSegments: fullDay ? [{ startMin: 0, endMin: MINUTES_PER_DAY }] : [],
    sunriseSegments: [],
    sunsetSegments: [],
    purgeSegments: [],
    quietSegments,
  };
}

/** Compute all 24h bar segments (lit, ramps, pre-dark purge, quiet hours). */
export function computeLightCycleGeometry(data: LightCyclePayload): LightCycleGeometry {
  const mode = data.mode ?? "normal";
  const quietSegments = data.quiet_hours_enabled
    ? splitWindowSegments(
        data.quiet_hours_start_minutes ?? 22 * 60,
        data.quiet_hours_end_minutes ?? 7 * 60,
      )
    : [];

  if (mode === "continuous_dark") return _staticGeometry(quietSegments, false);
  if (mode === "continuous_light") return _staticGeometry(quietSegments, true);

  const onDuration = _resolveNormalHoursOn(data) * 60;
  if (onDuration <= 0) return _staticGeometry(quietSegments, false);
  // 24h continuous light has no switch boundary, so ramps and pre-dark purge stay empty.
  if (onDuration >= MINUTES_PER_DAY) return _staticGeometry(quietSegments, true);

  const rawStartMin = data.lights_on_minutes ?? 6 * 60;
  if (!Number.isFinite(rawStartMin)) return _staticGeometry(quietSegments, false);
  const startMin = _normalizeMinuteOfDay(rawStartMin);
  const litEnd = startMin + onDuration;
  const litSegments = splitIntervalSegments(startMin, onDuration);

  const rawSunrise = data.is_dimmable ? _positiveFinite(data.sunrise_ramp_minutes) : 0;
  const rawSunset = data.is_dimmable ? _positiveFinite(data.sunset_ramp_minutes) : 0;
  const purgeDur = Math.min(onDuration, _positiveFinite(data.pre_dark_purge_minutes));

  let sunriseDur = rawSunrise;
  let sunsetDur = rawSunset;
  let sunsetStart = litEnd - sunsetDur;
  if (rawSunrise >= onDuration - rawSunset) {
    // Match engine/lighting.py's ramp-fraction crossover so colliding ramps partition the lit
    // window without even a 1-ULP overlap, scaling by maxRaw to avoid float overflow.
    const maxRaw = Math.max(rawSunrise, rawSunset);
    const r1 = rawSunrise / maxRaw;
    const r2 = rawSunset / maxRaw;
    sunriseDur = onDuration * (r1 / (r1 + r2));
    sunsetStart = startMin + sunriseDur;
    sunsetDur = litEnd - sunsetStart;
  }

  const sunriseSegments = sunriseDur > 0 ? splitIntervalSegments(startMin, sunriseDur) : [];
  const sunsetSegments = sunsetDur > 0 ? splitIntervalSegments(sunsetStart, sunsetDur) : [];
  const purgeSegments = purgeDur > 0 ? splitIntervalSegments(litEnd - purgeDur, purgeDur) : [];

  return {
    litSegments,
    sunriseSegments,
    sunsetSegments,
    purgeSegments,
    quietSegments,
  };
}

/**
 * Format a minute countdown cleanly (e.g. `10 h 35 min` / `10 Std. 35 Min.`,
 * `18 min` / `18 Min.`, or `< 1 min` / `< 1 Min.` when fewer than 30 seconds remain).
 */
export function formatCountdownMinutes(
  totalMinutes: number,
  lessThanMinuteLabel?: string,
  lang = "en",
): string {
  if (!Number.isFinite(totalMinutes)) return "—";
  const clamped = Math.max(0, Math.round(totalMinutes));
  if (clamped < 1) {
    return lessThanMinuteLabel ?? resolveCardLabels(LIGHT_CYCLE_I18N, lang).less_than_minute;
  }
  const seconds = clamped * 60;
  if (!Number.isFinite(seconds)) return "—";
  return formatDuration(seconds, lang, { style: "spaced" });
}

/** Format ramp durations with localized units (`20 min` / `20 Min.`, `15 / 30 Min.`). */
export function formatRampDuration(sunriseMin: number, sunsetMin: number, lang = "en"): string {
  const sr = _sanitizeRampMinutes(sunriseMin);
  const ss = _sanitizeRampMinutes(sunsetMin);
  if (sr > 0 && ss > 0 && sr !== ss) {
    if (sr < 60 && ss < 60) {
      return `${sr} / ${formatDuration(ss * 60, lang, { style: "spaced" })}`;
    }
    return `${formatDuration(sr * 60, lang, { style: "spaced" })} / ${formatDuration(ss * 60, lang, { style: "spaced" })}`;
  }
  const single = sr > 0 ? sr : ss;
  return formatDuration(single * 60, lang, { style: "spaced" });
}

/** Advance server local minutes smoothly using wall-clock elapsed time since fetch. */
export function computeLiveLocalMinutes(
  data: LightCyclePayload,
  nowMs: number,
  fetchedAtMs?: number | null,
): number {
  const normBase = _normalizeMinuteOfDay(
    typeof data.server_local_minutes === "number" && Number.isFinite(data.server_local_minutes)
      ? data.server_local_minutes
      : 0,
  );
  // Prefer client `fetchedAtMs` over `server_now_utc` so browser/HA clock skew cancels out.
  const anchorMs =
    typeof fetchedAtMs === "number" && Number.isFinite(fetchedAtMs)
      ? fetchedAtMs
      : data.server_now_utc
        ? Date.parse(data.server_now_utc)
        : Number.NaN;
  const rawElapsedMin =
    Number.isFinite(anchorMs) && Number.isFinite(nowMs) ? (nowMs - anchorMs) / 60000 : Number.NaN;
  if (!Number.isFinite(rawElapsedMin)) {
    return normBase;
  }
  const elapsedMin = Math.max(0, rawElapsedMin);
  return _normalizeMinuteOfDay(normBase + elapsedMin);
}

/** Compute live remaining minutes until the DST-safe UTC transition timestamp. */
export function computeMinutesUntilTransition(
  data: LightCyclePayload,
  nowMs: number,
): number | null {
  if ((data.mode ?? "normal") !== "normal") return null;
  if (data.next_transition_utc && Number.isFinite(nowMs)) {
    const targetMs = Date.parse(data.next_transition_utc);
    if (Number.isFinite(targetMs)) {
      return Math.max(0, (targetMs - nowMs) / 60000);
    }
  }
  const fallback = data.minutes_until_transition;
  return typeof fallback === "number" && Number.isFinite(fallback) ? Math.max(0, fallback) : null;
}

/** Convert a local minute `0..1440` into a bar percentage `0..100`. */
export function minToPct(minutes: number): number {
  if (!Number.isFinite(minutes)) return 0;
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY, minutes));
  return (clamped / MINUTES_PER_DAY) * 100;
}

/**
 * Snap a horizontal cursor position to whole device pixels for symmetric DPR 1/2/3 rendering.
 * Falls back to a CSS percentage `clamp(...)` before `ResizeObserver` reports the stage width.
 */
export function snapCursorLeftCss(
  pct: number,
  stageWidthPx: number | null,
  dpr = 1,
  edgeInsetPx = 4,
): string {
  const clampedPct = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  const safeInset = Number.isFinite(edgeInsetPx) && edgeInsetPx > 0 ? edgeInsetPx : 0;
  if (stageWidthPx === null || !Number.isFinite(stageWidthPx) || stageWidthPx <= safeInset * 2) {
    return safeInset > 0
      ? `clamp(${safeInset}px, ${clampedPct.toFixed(2)}%, calc(100% - ${safeInset}px))`
      : `${clampedPct.toFixed(2)}%`;
  }
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const rawPx = (clampedPct / 100) * stageWidthPx;
  const clampedPx = Math.max(safeInset, Math.min(stageWidthPx - safeInset, rawPx));
  // Align cursor center to an exact device pixel so even-width halo+line stay symmetric.
  const scaledPx = clampedPx * safeDpr;
  const snappedPx = Number.isFinite(scaledPx) ? Math.round(scaledPx) / safeDpr : clampedPx;
  return `${snappedPx}px`;
}

export function formatHHMM(minutes: number): string {
  if (!Number.isFinite(minutes)) return "00:00";
  const total = _normalizeMinuteOfDay(Math.floor(minutes));
  const h = String(Math.floor(total / 60)).padStart(2, "0");
  const m = String(total % 60).padStart(2, "0");
  return `${h}:${m}`;
}

export function formatRatio(hoursOn: number, hoursOff: number, lang = "en"): string {
  return `${formatCompactDecimal(hoursOn, 1, lang)}/${formatCompactDecimal(hoursOff, 1, lang)}`;
}

/** Format ramp start/end windows (e.g. `06:00–06:20 · 17:40–18:00`) for tooltips. */
export function formatRampWindows(geom: LightCycleGeometry): string {
  const fmtSeg = (segs: readonly TimelineSegment[]): string => {
    if (segs.length === 0) return "";
    // Across midnight, `splitIntervalSegments` orders [pre-midnight, post-midnight].
    const first = segs[0];
    const last = segs[segs.length - 1];
    if (!Number.isFinite(first.startMin) || !Number.isFinite(last.endMin)) return "";
    // Round schedule boundary minutes (matching backend `_format_hhmm`) so 2-decimal
    // `effective_hours_on` values like 11.83 h (709.8 min) do not display 1 min early.
    return `${formatHHMM(Math.round(first.startMin))}–${formatHHMM(Math.round(last.endMin))}`;
  };
  return [fmtSeg(geom.sunriseSegments), fmtSeg(geom.sunsetSegments)].filter(Boolean).join(" · ");
}

export function formatGeneticsLabel(
  geneticsType: string | null | undefined,
  lang?: string,
): string | null {
  return formatGeneticsLabelWithMap(geneticsType, resolveCardLabels(LIGHT_CYCLE_I18N, lang));
}

/**
 * Return whether the photoperiod schedule currently expects the grow light to be on,
 * or `null` if the payload omits schedule state (`is_lights_on`) in normal mode.
 */
export function isScheduleExpectingLight(data: LightCyclePayload): boolean | null {
  const mode = data.mode ?? "normal";
  if (mode === "continuous_light") return true;
  if (mode === "continuous_dark") return false;
  return typeof data.is_lights_on === "boolean" ? data.is_lights_on : null;
}

// Alerts already surfaced prominently in the cockpit Status Card.
const _COCKPIT_REDUNDANT_ALERT_IDS: ReadonlySet<LightCycleAlertId> = new Set([
  "thermal_shutoff",
  "light_leak",
  "lamp_unavailable",
  "inspection",
  "pre_dark_purge",
]);

/**
 * Evaluate prioritized active alerts & overrides for the top banner stack:
 * P0 thermal shutoff, flowering light-leak / schedule mismatch, unavailable lamp,
 * thermal dimming, inspection light, and active pre-dark purge.
 */
export function computeLightCycleAlerts(
  data: LightCyclePayload,
  lang?: string,
  suppressRedundantAlerts = false,
): LightCycleAlert[] {
  const labels = resolveCardLabels(LIGHT_CYCLE_I18N, _resolveLang(lang, data.language));
  const alerts: LightCycleAlert[] = [];
  const expectedOn = isScheduleExpectingLight(data);

  if (data.thermal_shutoff_active) {
    alerts.push({
      id: "thermal_shutoff",
      severity: "danger",
      icon: "mdi:thermometer-alert",
      text: labels.thermal_shutoff,
    });
  }

  if (data.has_grow_light) {
    if (data.actual_light_unavailable) {
      alerts.push({
        id: "lamp_unavailable",
        severity: "warn",
        icon: "mdi:lightbulb-off-outline",
        text: labels.alert_lamp_unavailable,
      });
    } else if (typeof data.actual_light_is_on === "boolean") {
      const mismatch = _classifyLightMismatch(data, data.actual_light_is_on, expectedOn);
      if (mismatch) {
        alerts.push({
          id: mismatch.id,
          severity: mismatch.severity,
          icon:
            mismatch.id === "lamp_off_day"
              ? "mdi:lightbulb-off-outline"
              : "mdi:lightbulb-alert-outline",
          text:
            mismatch.id === "light_leak"
              ? labels.alert_light_leak
              : mismatch.id === "lamp_on_dark"
                ? labels.alert_lamp_on_in_dark
                : labels.alert_lamp_off_in_day,
        });
      }
    }
  }

  if (!data.thermal_shutoff_active && data.thermal_dimming_active) {
    alerts.push({
      id: "thermal_dim",
      severity: "warn",
      icon: "mdi:thermometer-alert",
      text: labels.thermal_dim,
    });
  }

  if (data.inspection_light_active) {
    alerts.push({
      id: "inspection",
      severity: "warn",
      icon: "mdi:flashlight",
      text: labels.inspection_active,
    });
  }

  if ((data.mode ?? "normal") === "normal" && data.in_pre_dark_purge) {
    alerts.push({
      id: "pre_dark_purge",
      severity: "info",
      icon: "mdi:weather-sunset-down",
      text: labels.purge_active,
    });
  }

  return suppressRedundantAlerts
    ? alerts.filter((alert) => !_COCKPIT_REDUNDANT_ALERT_IDS.has(alert.id))
    : alerts;
}

/** Format the live grow-light status chip (`On · 75% · 145 W` / `Off` / `Unavailable`). */
export function formatLightLiveReadout(
  data: LightCyclePayload,
  lang?: string,
): LightLiveReadout | null {
  if (!data.has_grow_light) return null;
  const resolvedLang = _resolveLang(lang, data.language);
  const labels = resolveCardLabels(LIGHT_CYCLE_I18N, resolvedLang);
  const powerW =
    typeof data.current_light_power_w === "number" &&
    Number.isFinite(data.current_light_power_w) &&
    data.current_light_power_w >= 0
      ? data.current_light_power_w
      : null;

  if (data.actual_light_unavailable) {
    const parts: string[] = [labels.state_unavailable];
    if (powerW !== null && powerW >= 0.5) {
      parts.push(_formatWatts(powerW, resolvedLang));
    }
    return {
      isOn: false,
      isUnavailable: true,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: parts.join(" · "),
    };
  }

  const actualOn = typeof data.actual_light_is_on === "boolean" ? data.actual_light_is_on : null;
  const expectedOn = isScheduleExpectingLight(data);
  const isOn = actualOn ?? expectedOn ?? false;
  const mismatch = actualOn !== null ? _classifyLightMismatch(data, actualOn, expectedOn) : null;

  const stateLabel = isOn ? labels.state_on : labels.state_off;
  const parts: string[] = [stateLabel];
  if (
    isOn &&
    data.is_dimmable &&
    typeof data.current_light_pct === "number" &&
    Number.isFinite(data.current_light_pct)
  ) {
    const roundedPct = Math.round(Math.max(0, Math.min(100, data.current_light_pct)));
    if (roundedPct > 0) {
      parts.push(formatPercent(roundedPct, 0, resolvedLang));
    }
  }
  // Suppress sub-0.5 W standby noise when off, but still surface unexpected load while off.
  if (powerW !== null && (isOn || powerW >= 0.5)) {
    parts.push(_formatWatts(powerW, resolvedLang));
  }
  const result: LightLiveReadout = { isOn, text: parts.join(" · ") };
  if (mismatch) {
    result.isMismatch = true;
    result.mismatchSeverity = mismatch.severity;
  }
  return result;
}

/** Describe the schedule layers active at an inspected minute along the 24h bar. */
export function describeTimelineMinute(
  minute: number,
  data: LightCyclePayload,
  geom: LightCycleGeometry,
  lang?: string,
): TimelineInspection {
  const labels = resolveCardLabels(LIGHT_CYCLE_I18N, _resolveLang(lang, data.language));
  const clamped = Number.isFinite(minute)
    ? Math.max(0, Math.min(MINUTES_PER_DAY - 1, Math.round(minute)))
    : 0;
  const isLit = isMinuteInSegments(clamped, geom.litSegments);
  const tags: string[] = [
    isLit
      ? labels.day_period
      : data.dark_period_light_leak_guard
        ? labels.dark_period_protected
        : labels.dark_period,
  ];
  if (isMinuteInSegments(clamped, geom.sunriseSegments)) {
    tags.push(labels.sunrise_short);
  }
  if (isMinuteInSegments(clamped, geom.sunsetSegments)) {
    tags.push(labels.sunset_short);
  }
  if (isMinuteInSegments(clamped, geom.purgeSegments)) {
    tags.push(labels.purge_label);
  }
  if (isMinuteInSegments(clamped, geom.quietSegments)) {
    tags.push(labels.quiet_hours_label);
  }
  return {
    minute: clamped,
    timeText: formatHHMM(clamped),
    isLit,
    tags,
  };
}

/** Build a descriptive screen-reader summary for the 24h photoperiod timeline. */
export function buildTimelineAriaLabel(
  data: LightCyclePayload,
  liveMin: number,
  remainMin: number | null,
  lang?: string,
): string {
  const resolvedLang = _resolveLang(lang, data.language);
  const labels = resolveCardLabels(LIGHT_CYCLE_I18N, resolvedLang);
  const mode = data.mode ?? "normal";
  const parts: string[] = [labels.heading];

  if (mode === "continuous_dark") {
    parts.push(labels.continuous_dark);
  } else if (mode === "continuous_light") {
    parts.push(labels.continuous_light);
  } else {
    const period = data.is_lights_on
      ? labels.day_period
      : data.dark_period_light_leak_guard
        ? labels.dark_period_protected
        : labels.dark_period;
    parts.push(
      `${period} (${formatRatio(data.hours_on ?? 0, data.hours_off ?? 24, resolvedLang)})`,
    );
    const onTime = data.lights_on_time?.trim() || "";
    const offTime = data.lights_off_time?.trim() || "";
    if (onTime && offTime) {
      parts.push(`${onTime}–${offTime}`);
    }
    const nextAction = data.next_transition_action ?? (data.is_lights_on ? "off" : "on");
    const switchTime =
      data.next_transition_local?.trim() || (nextAction === "off" ? offTime : onTime);
    if (switchTime) {
      const actionText = tCard(
        LIGHT_CYCLE_I18N,
        resolvedLang,
        nextAction === "off" ? "lights_off_at" : "lights_on_at",
        { time: switchTime },
      );
      const dur =
        remainMin !== null
          ? formatCountdownMinutes(remainMin, labels.less_than_minute, resolvedLang)
          : null;
      if (dur && dur !== "—") {
        parts.push(
          `${actionText} (${tCard(LIGHT_CYCLE_I18N, resolvedLang, "in_duration", { duration: dur })})`,
        );
      } else {
        parts.push(actionText);
      }
    }
  }
  if (Number.isFinite(liveMin)) {
    parts.push(formatHHMM(liveMin));
  }
  return parts.join(", ");
}
