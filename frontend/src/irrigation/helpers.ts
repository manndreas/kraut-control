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

/** Map an `IrrigationZoneStatus` enum value to its MDI icon. */
export function zoneStatusIcon(status: string): string {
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

/** Map backend severity + status to a semantic UI tone. */
export function zoneStatusTone(severity: IrrigationSeverity, status: string): ZoneTone {
  if (severity === "error" || status.startsWith("locked_")) return "error";
  if (severity === "warning" || status === "leak_sensor_unavailable") return "warn";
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

/** Format watering seconds cleanly (`6 s`, `35 s`, `180 s`). */
export function formatSecondsShort(seconds: number, lang: string): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  if (safe > 0 && safe < 10 && Math.abs(safe - Math.round(safe)) >= 0.05) {
    return `${formatDecimal(safe, lang, 1)} s`;
  }
  return `${Math.round(safe)} s`;
}

/** Format remaining countdown until an ISO deadline (`14s`, `4m 12s`, `1h 05m`). */
export function formatRemainingCountdown(
  targetIso: string | null | undefined,
  nowMs: number,
): string | null {
  if (!targetIso) return null;
  const endMs = Date.parse(targetIso);
  if (!Number.isFinite(endMs)) return null;
  const remSec = Math.ceil((endMs - nowMs) / 1000);
  if (remSec <= 0) return null;
  if (remSec < 60) return `${remSec}s`;
  const totalMin = Math.floor(remSec / 60);
  const secs = remSec % 60;
  if (totalMin < 60) {
    return secs > 0 ? `${totalMin}m ${secs}s` : `${totalMin}m`;
  }
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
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

/** Classify daily runtime budget progress into semantic tone. */
export function dailyBudgetTone(pct: number): "ok" | "warn" | "error" {
  if (!Number.isFinite(pct) || pct < 80) return "ok";
  if (pct >= 100) return "error";
  return "warn";
}

/** Return true if any zone has an active pulse or soak countdown timer. */
export function hasActiveIrrigationTimer(zones: readonly IrrigationZonePayload[]): boolean {
  return zones.some(
    (z) =>
      (z.is_pulsing && Boolean(z.pulse_ends_at_iso)) || (z.is_soaking && Boolean(z.soak_until_iso)),
  );
}

/** Return an accessible explanation when the `Water now` button is disabled. */
export function waterNowDisabledReason(
  zone: IrrigationZonePayload,
  operatingMode: string | undefined,
  labels: Readonly<Record<IrrigationCardI18nKey, string>>,
): string | null {
  if (zone.can_water_now) return null;
  if (zone.is_pulsing) return labels.water_now_running;
  if (zone.is_locked || zone.leak_detected || zone.reservoir_empty) {
    return labels.water_now_disabled_locked;
  }
  if (operatingMode === "advisor") return labels.water_now_disabled_advisor;
  if (zone.daily_max_s > 0 && zone.daily_runtime_s >= zone.daily_max_s) {
    return labels.water_now_disabled_cap;
  }
  return null;
}
