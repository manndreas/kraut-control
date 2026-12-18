/**
 * Pure 24-hour light-cycle geometry, countdown, and formatting helpers for
 * `custom:kraut-control-light-cycle-card`.
 */

import { resolveCardLabels } from "../cards/shared.ts";
import { LIGHT_CYCLE_I18N } from "../generated/card_i18n.ts";
import type { LightCyclePayload } from "../types.ts";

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

export interface LightLiveReadout {
  isOn: boolean;
  text: string;
}

export const MINUTES_PER_DAY = 1440;
// SVG 600px viewBox geometry (4px side inset prevents clipping the `now` cursor at 00:00/24:00);
// MIN_RAMP_VISUAL_W keeps short sunrise/sunset ramps visible on a 24h scale.
export const BAR_X = 4;
export const BAR_W = 592;
export const BAR_Y = 7;
export const BAR_H = 26;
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
  const hoursOn = Math.max(0, Math.min(24, data.hours_on ?? 18));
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

/** Format a minute countdown cleanly (e.g. `10 h 35 min` or `18 min`). */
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

export function minToX(minutes: number): number {
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY, minutes));
  return BAR_X + (clamped / MINUTES_PER_DAY) * BAR_W;
}

export function formatHHMM(minutes: number): string {
  const total = ((Math.floor(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const h = String(Math.floor(total / 60)).padStart(2, "0");
  const m = String(total % 60).padStart(2, "0");
  return `${h}:${m}`;
}

export function formatRatio(hoursOn: number, hoursOff: number): string {
  const fmt = (n: number): string =>
    Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)));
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
  labels?: Record<string, string>,
  lang?: string,
): string | null {
  const norm = String(geneticsType || "")
    .trim()
    .toLowerCase();
  if (!norm) return null;
  const resolved = resolveCardLabels(LIGHT_CYCLE_I18N, lang, labels);
  if (norm === "autoflower") {
    return resolved.genetics_autoflower;
  }
  if (norm === "photoperiod") {
    return resolved.genetics_photoperiod;
  }
  return geneticsType ? String(geneticsType) : null;
}

/** Format a subtle read-only live grow-light status chip (`On · 75 W` / `Off`). */
export function formatLightLiveReadout(
  data: LightCyclePayload,
  lang?: string,
): LightLiveReadout | null {
  if (!data.has_grow_light) return null;
  const labels = resolveCardLabels(LIGHT_CYCLE_I18N, lang ?? data.language, data.labels);
  const isOn =
    typeof data.actual_light_is_on === "boolean"
      ? data.actual_light_is_on
      : Boolean(data.is_lights_on);
  const stateLabel = isOn ? labels.state_on : labels.state_off;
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
  // Suppress sub-0.5 W standby noise when off, but still surface unexpected load while off.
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
