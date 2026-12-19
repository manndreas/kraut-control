/**
 * Pure geometry, formatting, status, and timer helpers for
 * `custom:kraut-control-irrigation-card`.
 */

import { isGermanLang } from "../cards/shared.ts";
import type { IrrigationCardI18nKey } from "../generated/card_i18n.ts";
import type {
  IrrigationSeverity,
  IrrigationVwcStatus,
  IrrigationZonePayload,
  NumberBand,
} from "../types.ts";

export interface IrrigationCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export type ZoneTone = "ok" | "active" | "info" | "warn" | "error" | "muted";

export interface VwcGaugeGeometry {
  scaleMin: number;
  scaleMax: number;
  targetLow: number;
  targetHigh: number;
  lowPct: number;
  highPct: number;
  widthPct: number;
  needlePct: number | null;
  status: IrrigationVwcStatus;
}

/**
 * Compute dynamically padded horizontal VWC Bullet-Gauge geometry (`±20%` around
 * the active phase/substrate target band, clamped to `0–100%`).
 */
export function computeVwcGauge(
  vwcPct: number | null,
  targetBand: NumberBand | null | undefined,
  isUnavailable: boolean = false,
): VwcGaugeGeometry | null {
  if (!targetBand || targetBand[1] < targetBand[0]) return null;
  const low = Math.max(0, Math.min(100, targetBand[0]));
  const high = Math.max(low, Math.min(100, targetBand[1]));

  const hasLive = !isUnavailable && vwcPct !== null && Number.isFinite(vwcPct);
  let scaleMin = Math.max(0, low - 20);
  let scaleMax = Math.min(100, high + 20);

  if (hasLive) {
    scaleMin = Math.max(0, Math.min(scaleMin, vwcPct - 3));
    scaleMax = Math.min(100, Math.max(scaleMax, vwcPct + 3));
  }

  const span = Math.max(1, scaleMax - scaleMin);
  const pctOf = (val: number): number =>
    Math.max(0, Math.min(100, ((val - scaleMin) / span) * 100));

  const lowPct = pctOf(low);
  const highPct = pctOf(high);
  const widthPct = Math.max(2, highPct - lowPct);
  const needlePct = hasLive ? pctOf(vwcPct) : null;

  let status: IrrigationVwcStatus;
  if (isUnavailable || !hasLive) {
    status = "unavailable";
  } else if (vwcPct < low) {
    status = "dry";
  } else if (vwcPct > high) {
    status = "wet";
  } else {
    status = "in_band";
  }

  return {
    scaleMin,
    scaleMax,
    targetLow: low,
    targetHigh: high,
    lowPct,
    highPct,
    widthPct,
    needlePct,
    status,
  };
}

/** Map an `IrrigationZoneStatus` enum value + actuator health to its MDI icon. */
export function zoneStatusIcon(
  status: string,
  actuatorUnavailable = false,
  actuatorExcluded = false,
): string {
  if (!status.startsWith("locked_")) {
    if (actuatorUnavailable) return "mdi:pump-off";
    if (actuatorExcluded) return "mdi:pause-circle-outline";
  }
  switch (status) {
    case "pulsing":
    case "manual_pulse":
      return "mdi:water";
    case "soaking":
      return "mdi:timer-sand";
    case "dark_window_blocked":
      return "mdi:weather-night";
    case "leak_sensor_unavailable":
      return "mdi:water-alert-outline";
    case "locked_leak":
      return "mdi:pipe-leak";
    case "locked_empty_reservoir":
      return "mdi:cup-off-outline";
    case "locked_daily_cap":
      return "mdi:timer-alert-outline";
    case "locked_pulse_watchdog":
      return "mdi:alert-octagon-outline";
    case "locked_no_moisture_response":
      return "mdi:water-remove-outline";
    case "standby":
      return "mdi:pause-circle-outline";
    default:
      return "mdi:check-circle-outline";
  }
}

/** Map backend severity + status + actuator health to a semantic UI tone. */
export function zoneStatusTone(
  severity: IrrigationSeverity,
  status: string,
  actuatorUnavailable = false,
  actuatorExcluded = false,
): ZoneTone {
  if (severity === "error" || status.startsWith("locked_")) return "error";
  if (
    severity === "warning" ||
    status === "leak_sensor_unavailable" ||
    actuatorUnavailable ||
    actuatorExcluded
  ) {
    return "warn";
  }
  if (severity === "active" || status === "pulsing" || status === "manual_pulse") return "active";
  if (status === "soaking") return "info";
  if (status === "dark_window_blocked" || status === "standby") return "muted";
  return "ok";
}

/** Format a localized decimal number with `.` (EN) or `,` (DE). */
export function formatDecimal(value: number, lang: string, decimals: number): string {
  const fixed = value.toFixed(decimals);
  return isGermanLang(lang) ? fixed.replace(".", ",") : fixed;
}

/** Format watering durations cleanly (`6 s`, `35 s`, `180 s`, `30m 40s` / `30 Min. 40 s` for >= 5m). */
export function formatSecondsShort(seconds: number, lang: string): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  if (safe >= 300) {
    const rounded = Math.round(safe);
    const mins = Math.floor(rounded / 60);
    const remSec = rounded % 60;
    if (isGermanLang(lang)) {
      return remSec > 0 ? `${mins} Min. ${remSec} s` : `${mins} Min.`;
    }
    return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  }
  if (safe > 0 && safe < 10 && Math.abs(safe - Math.round(safe)) >= 0.05) {
    return `${formatDecimal(safe, lang, 1)} s`;
  }
  return `${Math.round(safe)} s`;
}

/** Format remaining countdown until an ISO deadline (localized for EN/DE). */
export function formatRemainingCountdown(
  targetIso: string | null | undefined,
  nowMs: number,
  lang = "en",
): string | null {
  if (!targetIso) return null;
  const endMs = Date.parse(targetIso);
  if (!Number.isFinite(endMs)) return null;
  const remSec = Math.ceil((endMs - nowMs) / 1000);
  if (remSec <= 0) return null;
  const de = isGermanLang(lang);
  if (remSec < 60) return `${remSec} s`;
  const totalMin = Math.floor(remSec / 60);
  const secs = remSec % 60;
  if (totalMin < 60) {
    if (de) {
      return secs > 0 ? `${totalMin} Min. ${secs} s` : `${totalMin} Min.`;
    }
    return secs > 0 ? `${totalMin}m ${secs}s` : `${totalMin}m`;
  }
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (de) {
    return mins > 0 ? `${hrs} Std. ${mins} Min.` : `${hrs} Std.`;
  }
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

/**
 * Format an interval-schedule forecast without frozen per-second ticks:
 * returns `"soon"` (< 60s), localized `Xh Ym` / `Xm`, or `null` when due/past.
 */
export function formatIntervalRemaining(
  targetIso: string | null | undefined,
  nowMs: number,
  lang = "en",
): "soon" | string | null {
  if (!targetIso) return null;
  const endMs = Date.parse(targetIso);
  if (!Number.isFinite(endMs)) return null;
  const remSec = Math.ceil((endMs - nowMs) / 1000);
  if (remSec <= 0) return null;
  if (remSec < 60) return "soon";
  const totalMin = Math.ceil(remSec / 60);
  const de = isGermanLang(lang);
  if (totalMin < 60) {
    return de ? `${totalMin} Min.` : `${totalMin}m`;
  }
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (de) {
    return mins > 0 ? `${hrs} Std. ${mins} Min.` : `${hrs} Std.`;
  }
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

/** Format an ISO past timestamp as a concise localized relative age string. */
export function formatRelativePast(
  iso: string | null | undefined,
  nowMs: number,
  labels: Readonly<Record<IrrigationCardI18nKey, string>>,
): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const elapsedSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (elapsedSec < 60) return labels.ago_just_now;
  const mins = Math.floor(elapsedSec / 60);
  if (mins < 60) return labels.ago_minutes.replaceAll("{m}", String(mins));
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) {
    return remMins > 0
      ? labels.ago_hours_minutes.replaceAll("{h}", String(hrs)).replaceAll("{m}", String(remMins))
      : labels.ago_hours.replaceAll("{h}", String(hrs));
  }
  const days = Math.floor(hrs / 24);
  return labels.ago_days.replaceAll("{d}", String(days));
}

/** Capitalize German lockout reasons cleanly after `Sicherheitssperre:`. */
export function formatLockoutReason(reason: string | null | undefined, lang: string): string {
  const clean = (reason || "").trim();
  if (!clean) return "";
  if (isGermanLang(lang)) {
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }
  return clean;
}

/** Compute effective bounded manual pulse seconds respecting daily budget cap. */
export function effectivePulseSeconds(zone: IrrigationZonePayload): number {
  if (
    typeof zone.effective_pulse_seconds === "number" &&
    Number.isFinite(zone.effective_pulse_seconds)
  ) {
    return Math.max(0, zone.effective_pulse_seconds);
  }
  // Match engine/irrigation.py: a 0 s daily max leaves 0 s remaining budget, never unlimited.
  const remaining = zone.daily_max_s > 0 ? Math.max(0, zone.daily_max_s - zone.daily_runtime_s) : 0;
  return Math.max(0, Math.min(zone.pulse_seconds, remaining));
}

/** Resolve next scheduled interval timestamp ISO for active interval-mode zones. */
export function nextIntervalTargetIso(
  zone: IrrigationZonePayload,
  operatingMode?: string,
): string | null {
  if (
    zone.mode !== "interval" ||
    operatingMode === "advisor" ||
    operatingMode === "standby" ||
    zone.is_locked ||
    zone.is_pulsing ||
    zone.is_soaking ||
    zone.actuator_unavailable ||
    zone.actuator_excluded ||
    zone.status === "standby" ||
    zone.status === "leak_sensor_unavailable" ||
    zone.daily_max_s <= 0 ||
    zone.daily_runtime_s >= zone.daily_max_s
  ) {
    return null;
  }
  if (zone.next_interval_at_iso) {
    return zone.next_interval_at_iso;
  }
  if (zone.last_watered_iso && Number.isFinite(zone.interval_hours) && zone.interval_hours > 0) {
    const lastMs = Date.parse(zone.last_watered_iso);
    if (Number.isFinite(lastMs)) {
      return new Date(lastMs + zone.interval_hours * 3_600_000).toISOString();
    }
  }
  return null;
}

/** Classify daily runtime budget progress into semantic tone. */
export function dailyBudgetTone(pct: number): "ok" | "warn" | "error" {
  if (!Number.isFinite(pct) || pct < 80) return "ok";
  if (pct >= 100) return "error";
  return "warn";
}

/** Return the active deadline ISO for a pulsing or soaking zone, if present. */
export function activeZoneDeadlineIso(zone: IrrigationZonePayload): string | null {
  if (zone.is_pulsing && zone.pulse_ends_at_iso) return zone.pulse_ends_at_iso;
  if (zone.is_soaking && zone.soak_until_iso) return zone.soak_until_iso;
  return null;
}

/** Return true if any zone has an unexpired active pulse or soak countdown timer. */
export function hasActiveIrrigationTimer(
  zones: readonly IrrigationZonePayload[],
  nowMs?: number,
): boolean {
  return zones.some((z) => {
    const iso = activeZoneDeadlineIso(z);
    if (!iso) return false;
    if (nowMs === undefined) return true;
    const endMs = Date.parse(iso);
    return Number.isFinite(endMs) && endMs > nowMs;
  });
}

/** Return the earliest expired pulse/soak deadline key needing a boundary refresh, if any. */
export function expiredActiveTimerKey(
  zones: readonly IrrigationZonePayload[],
  nowMs: number,
  graceMs = 2000,
): string | null {
  for (const z of zones) {
    const iso = activeZoneDeadlineIso(z);
    if (!iso) continue;
    const endMs = Date.parse(iso);
    if (Number.isFinite(endMs) && nowMs >= endMs + graceMs) {
      return `${z.zone_id}:${iso}`;
    }
  }
  return null;
}

/** Return true if any idle zone renders a relative past/future timestamp that ages over time. */
export function hasRelativeWateringTimestamp(
  zones: readonly IrrigationZonePayload[],
  nowMs: number,
  operatingMode?: string,
): boolean {
  return zones.some((z) => {
    if (nextIntervalTargetIso(z, operatingMode)) return true;
    if (!z.last_watered_iso) return false;
    const ts = Date.parse(z.last_watered_iso);
    return Number.isFinite(ts) && nowMs - ts < 86_400_000;
  });
}

/** Return an accessible explanation when the `Water now` button is disabled. */
export function waterNowDisabledReason(
  zone: IrrigationZonePayload,
  operatingMode: string | undefined,
  labels: Readonly<Record<IrrigationCardI18nKey, string>>,
): string | null {
  if (zone.can_water_now) return null;
  if (zone.is_pulsing) return labels.water_now_running;
  if (zone.is_locked) return labels.water_now_disabled_locked;
  if (zone.leak_detected) return labels.water_now_disabled_leak;
  if (zone.reservoir_empty) return labels.water_now_disabled_reservoir;
  if (operatingMode === "advisor") return labels.water_now_disabled_advisor;
  if (zone.actuator_unavailable) return labels.water_now_disabled_actuator_unavailable;
  if (zone.actuator_excluded) return labels.water_now_disabled_actuator_excluded;
  if (zone.daily_max_s <= 0 || zone.daily_runtime_s >= zone.daily_max_s) {
    return labels.water_now_disabled_cap;
  }
  return labels.water_now_disabled_unavailable;
}
