/**
 * Pure 24-hour light-cycle geometry, alert evaluation, timeline inspection,
 * countdown, and formatting helpers for `custom:kraut-control-light-cycle-card`.
 */

import { LIGHT_CYCLE_I18N } from "../../generated/i18n/light_cycle.ts";
import {
  formatCompactDecimal,
  formatDecimal,
  formatDuration,
  formatPercent,
} from "../../shared/format.ts";
import type { LightCyclePayload } from "../../types.ts";
import { resolveCardLabels } from "../shared.ts";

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

export interface LightCycleAlert {
  id: string;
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

/** Split a cyclic interval `[startMin, startMin + durationMin)` over 24h into 1–2 segments. */
export function splitIntervalSegments(startMin: number, durationMin: number): TimelineSegment[] {
  if (!Number.isFinite(durationMin) || durationMin <= 0) return [];
  const normStart = ((startMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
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

/** Split a `[startMin, endMin)` window (supporting overnight wrap) into 1 or 2 segments. */
export function splitWindowSegments(startMin: number, endMin: number): TimelineSegment[] {
  const s = ((startMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const e = ((endMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const dur = s === e ? MINUTES_PER_DAY : (e - s + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return splitIntervalSegments(s, dur);
}

/** Return true if a local minute `0..1440` falls inside any timeline segment. */
export function isMinuteInSegments(minute: number, segments: readonly TimelineSegment[]): boolean {
  const m = ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return segments.some((seg) => m >= seg.startMin && m < seg.endMin);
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
  // Honor effective_hours_on (e.g. shortened daytime during an active earlier-shift step)
  // so lit, sunset-ramp, and pre-dark-purge bar geometry matches lights_off_time.
  const rawHoursOn =
    typeof data.effective_hours_on === "number" && Number.isFinite(data.effective_hours_on)
      ? data.effective_hours_on
      : (data.hours_on ?? 18);
  const hoursOn = Math.max(0, Math.min(24, rawHoursOn));
  const onDuration = hoursOn * 60;
  const litSegments = splitIntervalSegments(startMin, onDuration);

  // Cap each ramp to half the lit window so sunrise and sunset overlays never overlap.
  const sunriseDur = Math.min(onDuration / 2, Math.max(0, data.sunrise_ramp_minutes ?? 0));
  const sunsetDur = Math.min(onDuration / 2, Math.max(0, data.sunset_ramp_minutes ?? 0));
  const purgeDur = Math.min(onDuration, Math.max(0, data.pre_dark_purge_minutes ?? 0));

  const sunriseSegments =
    data.is_dimmable && sunriseDur > 0 ? splitIntervalSegments(startMin, sunriseDur) : [];
  const sunsetSegments =
    data.is_dimmable && sunsetDur > 0
      ? splitIntervalSegments(startMin + onDuration - sunsetDur, sunsetDur)
      : [];
  const purgeSegments =
    purgeDur > 0 ? splitIntervalSegments(startMin + onDuration - purgeDur, purgeDur) : [];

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
  lessThanMinuteLabel = "< 1 min",
  lang = "en",
): string {
  const clamped = Math.max(0, Math.round(totalMinutes));
  if (clamped < 1) {
    return lessThanMinuteLabel;
  }
  return formatDuration(clamped * 60, lang, { style: "spaced" });
}

/** Format ramp durations with localized units (`20 min` / `20 Min.`, `15 / 30 Min.`). */
export function formatRampDuration(sunriseMin: number, sunsetMin: number, lang = "en"): string {
  if (sunriseMin > 0 && sunsetMin > 0 && sunriseMin !== sunsetMin) {
    if (sunriseMin < 60 && sunsetMin < 60) {
      return `${sunriseMin} / ${formatDuration(sunsetMin * 60, lang, { style: "spaced" })}`;
    }
    return `${formatDuration(sunriseMin * 60, lang, { style: "spaced" })} / ${formatDuration(sunsetMin * 60, lang, { style: "spaced" })}`;
  }
  const single = sunriseMin > 0 ? sunriseMin : sunsetMin;
  return formatDuration(single * 60, lang, { style: "spaced" });
}

/** Advance server local minutes smoothly using wall-clock elapsed time since fetch. */
export function computeLiveLocalMinutes(
  data: LightCyclePayload,
  nowMs: number,
  fetchedAtMs?: number | null,
): number {
  const baseMin = data.server_local_minutes ?? 0;
  // Prefer client `fetchedAtMs` over `server_now_utc` so browser/HA clock skew cancels out.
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
  return (((baseMin + elapsedMin) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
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

/** Convert a local minute `0..1440` into a bar percentage `0..100`. */
export function minToPct(minutes: number): number {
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
  const clampedPct = Math.max(0, Math.min(100, pct));
  if (stageWidthPx === null || !Number.isFinite(stageWidthPx) || stageWidthPx <= edgeInsetPx * 2) {
    return edgeInsetPx > 0
      ? `clamp(${edgeInsetPx}px, ${clampedPct.toFixed(2)}%, calc(100% - ${edgeInsetPx}px))`
      : `${clampedPct.toFixed(2)}%`;
  }
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const rawPx = (clampedPct / 100) * stageWidthPx;
  const clampedPx = Math.max(edgeInsetPx, Math.min(stageWidthPx - edgeInsetPx, rawPx));
  // Align cursor center to an exact device pixel so even-width halo+line stay symmetric.
  const snappedPx = Math.round(clampedPx * safeDpr) / safeDpr;
  return `${snappedPx}px`;
}

export function formatHHMM(minutes: number): string {
  const total = ((Math.floor(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const h = String(Math.floor(total / 60)).padStart(2, "0");
  const m = String(total % 60).padStart(2, "0");
  return `${h}:${m}`;
}

export function formatRatio(hoursOn: number, hoursOff: number, lang = "en"): string {
  const fmt = (n: number): string =>
    Number.isInteger(n) ? String(n) : formatCompactDecimal(n, 1, lang);
  return `${fmt(hoursOn)}/${fmt(hoursOff)}`;
}

/** Format ramp start/end windows (e.g. `06:00–06:20 · 17:40–18:00`) for tooltips. */
export function formatRampWindows(geom: LightCycleGeometry): string {
  const fmtSeg = (segs: TimelineSegment[]): string => {
    if (segs.length === 0) return "";
    // Across midnight, `splitIntervalSegments` orders [pre-midnight, post-midnight].
    const first = segs[0];
    const last = segs[segs.length - 1];
    return `${formatHHMM(first.startMin)}–${formatHHMM(last.endMin)}`;
  };
  return [fmtSeg(geom.sunriseSegments), fmtSeg(geom.sunsetSegments)].filter(Boolean).join(" · ");
}

export function formatGeneticsLabel(
  geneticsType: string | null | undefined,
  lang?: string,
): string | null {
  const norm = String(geneticsType || "")
    .trim()
    .toLowerCase();
  if (!norm) return null;
  const resolved = resolveCardLabels(LIGHT_CYCLE_I18N, lang);
  if (norm === "autoflower") {
    return resolved.genetics_autoflower;
  }
  if (norm === "photoperiod") {
    return resolved.genetics_photoperiod;
  }
  return geneticsType ? String(geneticsType) : null;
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
const _COCKPIT_REDUNDANT_ALERT_IDS: ReadonlySet<string> = new Set([
  "thermal_shutoff",
  "light_leak",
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
  const labels = resolveCardLabels(LIGHT_CYCLE_I18N, lang ?? data.language);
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
    } else if (
      data.actual_light_is_on === true &&
      expectedOn === false &&
      !data.inspection_light_active
    ) {
      alerts.push({
        id: data.dark_period_light_leak_guard ? "light_leak" : "lamp_on_dark",
        severity: data.dark_period_light_leak_guard ? "danger" : "warn",
        icon: "mdi:lightbulb-alert-outline",
        text: data.dark_period_light_leak_guard
          ? labels.alert_light_leak
          : labels.alert_lamp_on_in_dark,
      });
    } else if (
      data.actual_light_is_on === false &&
      expectedOn === true &&
      !data.thermal_shutoff_active
    ) {
      alerts.push({
        id: "lamp_off_day",
        severity: "warn",
        icon: "mdi:lightbulb-off-outline",
        text: labels.alert_lamp_off_in_day,
      });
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
  const resolvedLang = lang ?? data.language ?? "en";
  const labels = resolveCardLabels(LIGHT_CYCLE_I18N, resolvedLang);

  if (data.actual_light_unavailable) {
    const parts: string[] = [labels.state_unavailable];
    if (
      typeof data.current_light_power_w === "number" &&
      Number.isFinite(data.current_light_power_w) &&
      data.current_light_power_w >= 0.5
    ) {
      const decimals = data.current_light_power_w >= 10 ? 0 : 1;
      parts.push(`${formatDecimal(data.current_light_power_w, decimals, resolvedLang)} W`);
    }
    return {
      isOn: false,
      isUnavailable: true,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: parts.join(" · "),
    };
  }

  const hasActual = typeof data.actual_light_is_on === "boolean";
  const isOn = hasActual ? (data.actual_light_is_on as boolean) : Boolean(data.is_lights_on);
  const expectedOn = isScheduleExpectingLight(data);

  let isMismatch = false;
  let mismatchSeverity: "danger" | "warn" | undefined;
  if (hasActual && expectedOn !== null) {
    if (isOn && !expectedOn && !data.inspection_light_active) {
      isMismatch = true;
      mismatchSeverity = data.dark_period_light_leak_guard ? "danger" : "warn";
    } else if (!isOn && expectedOn && !data.thermal_shutoff_active) {
      isMismatch = true;
      mismatchSeverity = "warn";
    }
  }

  const stateLabel = isOn ? labels.state_on : labels.state_off;
  const parts: string[] = [stateLabel];
  if (
    isOn &&
    data.is_dimmable &&
    typeof data.current_light_pct === "number" &&
    Number.isFinite(data.current_light_pct) &&
    data.current_light_pct > 0
  ) {
    parts.push(formatPercent(Math.round(data.current_light_pct), 0, resolvedLang));
  }
  // Suppress sub-0.5 W standby noise when off, but still surface unexpected load while off.
  if (
    typeof data.current_light_power_w === "number" &&
    Number.isFinite(data.current_light_power_w) &&
    (isOn || data.current_light_power_w >= 0.5)
  ) {
    const decimals = data.current_light_power_w >= 10 ? 0 : 1;
    parts.push(`${formatDecimal(data.current_light_power_w, decimals, resolvedLang)} W`);
  }
  const result: LightLiveReadout = { isOn, text: parts.join(" · ") };
  if (isMismatch) {
    result.isMismatch = true;
    result.mismatchSeverity = mismatchSeverity;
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
  const labels = resolveCardLabels(LIGHT_CYCLE_I18N, lang ?? data.language);
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY - 1, Math.round(minute)));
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
  const resolvedLang = lang ?? data.language ?? "en";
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
    if (data.lights_on_time && data.lights_off_time) {
      parts.push(`${data.lights_on_time}–${data.lights_off_time}`);
    }
    const switchTime =
      data.next_transition_local ||
      (data.next_transition_action === "off" ? data.lights_off_time : data.lights_on_time) ||
      "";
    if (switchTime) {
      const actionTmpl =
        data.next_transition_action === "off" ? labels.lights_off_at : labels.lights_on_at;
      const actionText = actionTmpl.replaceAll("{time}", switchTime);
      if (remainMin !== null) {
        const dur = formatCountdownMinutes(remainMin, labels.less_than_minute, resolvedLang);
        parts.push(`${actionText} (${labels.in_duration.replaceAll("{duration}", dur)})`);
      } else {
        parts.push(actionText);
      }
    }
  }
  parts.push(formatHHMM(liveMin));
  return parts.join(", ");
}
