/**
 * Pure formatting, tone, icon, and camera-URL helpers for
 * `custom:kraut-control-overview-card`.
 */

import { isGermanLang } from "../cards/shared.ts";
import { phaseAccentColor, type RunTone, stabilityTone } from "../run/helpers.ts";
import {
  formatPriorityBadge,
  formatRemainingCountdown,
  isRedundantSubtitle,
  resolveStatusPresentation,
  type StatusLocaleStrings,
  type StatusTone,
} from "../status/helpers.ts";
import type {
  HassEntityState,
  NumberBand,
  OverviewAlertItem,
  OverviewAlertKind,
  OverviewMetricStatus,
  OverviewTimerKind,
} from "../types.ts";

export {
  formatPriorityBadge,
  formatRemainingCountdown,
  isRedundantSubtitle,
  phaseAccentColor,
  resolveStatusPresentation,
  stabilityTone,
};

export interface OverviewCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  navigation_path?: string;
  show_camera?: boolean;
  language?: string;
}

export interface ResolvedOverviewTimer {
  kind: OverviewTimerKind;
  icon: string;
  label: string;
  remainingLabel: string;
  entityId?: string | null;
}

export interface OverviewTargetBandParts {
  range: string;
  unit: string;
}

const _CALM_TONES = new Set<StatusTone>(["green", "blue", "cyan", "grey"]);

/** Escalate the outer overview card accent strip when active alerts have higher severity. */
export function resolveOverviewCardTone(
  baseTone: StatusTone,
  alerts: readonly OverviewAlertItem[] | undefined,
): StatusTone {
  if (!alerts || alerts.length === 0) return baseTone;
  if (alerts.some((a) => a.severity === "error")) return "red";
  if (alerts.some((a) => a.severity === "warning") && _CALM_TONES.has(baseTone)) {
    return "amber";
  }
  return baseTone;
}

/** Return the semantic MDI icon for an overview alert kind. */
export function resolveOverviewAlertIcon(kind: OverviewAlertKind): string {
  switch (kind) {
    case "dark_period_light_leak":
      return "mdi:lightbulb-alert-outline";
    case "device_fault":
      return "mdi:alert-circle-outline";
    case "condensation_risk":
      return "mdi:water-alert-outline";
    case "lung_room_mold_risk":
      return "mdi:home-alert-outline";
    case "irrigation_lockout":
      return "mdi:water-off-outline";
    case "leak_sensor_unavailable":
      return "mdi:pipe-disconnected";
    case "reservoir_nutrient_drift":
      return "mdi:flask-outline";
    case "sensor_degraded":
      return "mdi:thermometer-alert";
    case "curing_burp_needed":
      return "mdi:bottle-tonic-outline";
    case "carbon_filter_replace":
      return "mdi:air-filter";
  }
}

/** Return the semantic MDI icon for a read-only operating mode pill. */
export function operatingModeIcon(mode: string | undefined): string {
  switch (mode) {
    case "autopilot":
      return "mdi:robot-outline";
    case "advisor":
      return "mdi:eye-outline";
    default:
      return "mdi:power-standby";
  }
}

/** Return the accessible shape+color MDI status icon for a climate KPI tile. */
export function overviewMetricStatusIcon(status: OverviewMetricStatus): string | null {
  switch (status) {
    case "in_range":
      return "mdi:check-circle";
    case "below":
      return "mdi:arrow-down-bold";
    case "above":
      return "mdi:arrow-up-bold";
    case "above_ceiling":
      return "mdi:alert-circle";
    case "unavailable":
      return "mdi:minus-circle-outline";
    default:
      return null;
  }
}

/** Return the accessible shape+color MDI icon for the climate stability footer indicator. */
export function overviewStabilityIcon(tone: RunTone): string {
  switch (tone) {
    case "ok":
      return "mdi:check-circle";
    case "warn":
      return "mdi:alert-circle-outline";
    case "error":
      return "mdi:alert-octagon-outline";
    default:
      return "mdi:minus-circle-outline";
  }
}

/** Format a number with locale-appropriate decimal separator (`1.25` EN / `1,25` DE). */
export function formatOverviewNumber(value: number, decimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(decimals);
  return isGermanLang(lang) ? fixed.replace(".", ",") : fixed;
}

/** Trim trailing `.0` / `,0` when a target-band bound is an integer so mobile tiles stay crisp. */
export function formatCompactBound(value: number, maxDecimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(maxDecimals);
  const trimmed =
    maxDecimals > 0 && Math.abs(value - Math.round(value)) < 1e-6
      ? String(Math.round(value))
      : maxDecimals === 2 && fixed.endsWith("0")
        ? fixed.slice(0, -1)
        : fixed;
  return isGermanLang(lang) ? trimmed.replace(".", ",") : trimmed;
}

/** Format a live climate KPI reading (`25.4 °C`, `54.0%`, `1.25 kPa`). */
export function formatOverviewMetricValue(
  metric: "temp" | "rh" | "vpd",
  value: number | null | undefined,
  lang: string,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (metric === "temp") {
    return `${formatOverviewNumber(value, 1, lang)} °C`;
  }
  if (metric === "rh") {
    const num = formatOverviewNumber(value, 1, lang);
    return isGermanLang(lang) ? `${num} %` : `${num}%`;
  }
  return `${formatOverviewNumber(value, 2, lang)} kPa`;
}

/** Split a target band into numeric range + unit so narrow 360px tiles can omit duplicate units. */
export function formatOverviewTargetBandParts(
  metric: "temp" | "rh" | "vpd",
  band: NumberBand | null | undefined,
  lang: string,
): OverviewTargetBandParts | null {
  if (!band || !Number.isFinite(band[0]) || !Number.isFinite(band[1])) return null;
  if (metric === "temp") {
    return {
      range: `${formatCompactBound(band[0], 1, lang)}–${formatCompactBound(band[1], 1, lang)}`,
      unit: " °C",
    };
  }
  if (metric === "rh") {
    return {
      range: `${formatCompactBound(band[0], 1, lang)}–${formatCompactBound(band[1], 1, lang)}`,
      unit: isGermanLang(lang) ? " %" : "%",
    };
  }
  return {
    range: `${formatCompactBound(band[0], 2, lang)}–${formatCompactBound(band[1], 2, lang)}`,
    unit: " kPa",
  };
}

/** Format a compact target-band subtitle (`22–26 °C`, `40–50%`, `1.1–1.5 kPa`). */
export function formatOverviewTargetBand(
  metric: "temp" | "rh" | "vpd",
  band: NumberBand | null | undefined,
  lang: string,
): string | null {
  const parts = formatOverviewTargetBandParts(metric, band, lang);
  return parts ? `${parts.range}${parts.unit}` : null;
}

/** Format a compact curing jar RH range (`60–65%` EN / `60–65 %` DE, or single `61%`). */
export function formatOverviewCuringRange(
  minRh: number | null | undefined,
  maxRh: number | null | undefined,
  lang: string,
): string | null {
  if (minRh === null || minRh === undefined || !Number.isFinite(minRh)) return null;
  const hi = maxRh !== null && maxRh !== undefined && Number.isFinite(maxRh) ? maxRh : minRh;
  const loRound = Math.round(minRh);
  const hiRound = Math.round(hi);
  const unit = isGermanLang(lang) ? " %" : "%";
  return loRound === hiRound ? `${loRound}${unit}` : `${loRound}–${hiRound}${unit}`;
}

/** Format a percentage without unnecessary decimals (`89%` EN / `89 %` DE). */
export function formatOverviewWholePct(value: number | null | undefined, lang: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const rounded = String(Math.round(value));
  return isGermanLang(lang) ? `${rounded} %` : `${rounded}%`;
}

/** Format drying equilibrium hours compactly (`14` or `14.5`). */
export function formatOverviewHours(hours: number, lang: string): string {
  if (!Number.isFinite(hours)) return "0";
  return formatCompactBound(hours, 1, lang);
}

/** Resolve active countdown timer chips from WS payload timestamps. */
export function resolveOverviewTimers(
  timers: readonly { kind: OverviewTimerKind; ends_at_utc: string; entity_id?: string | null }[],
  nowMs: number,
  statusLabels: StatusLocaleStrings,
): ResolvedOverviewTimer[] {
  const out: ResolvedOverviewTimer[] = [];
  for (const timer of timers) {
    const endsAtMs = Date.parse(timer.ends_at_utc);
    if (!Number.isFinite(endsAtMs) || endsAtMs <= nowMs) continue;
    const remainingLabel = formatRemainingCountdown(endsAtMs, nowMs, statusLabels);
    if (!remainingLabel) continue;
    if (timer.kind === "maintenance_pause") {
      out.push({
        kind: timer.kind,
        icon: "mdi:pause-circle-outline",
        label: statusLabels.timer_maintenance_pause,
        remainingLabel,
        entityId: timer.entity_id,
      });
    } else if (timer.kind === "manual_hold") {
      out.push({
        kind: timer.kind,
        icon: "mdi:hand-back-left-outline",
        label: statusLabels.timer_manual_hold,
        remainingLabel,
        entityId: timer.entity_id,
      });
    } else {
      out.push({
        kind: timer.kind,
        icon: "mdi:flashlight",
        label: statusLabels.timer_inspection_light,
        remainingLabel,
        entityId: timer.entity_id,
      });
    }
  }
  return out;
}

/** Resolve document UI language for static `getConfigForm()` label localization. */
export function resolveConfigFormLang(): string {
  if (typeof document !== "undefined" && document.documentElement?.lang) {
    return document.documentElement.lang;
  }
  return "en";
}

/**
 * Resolve an alert's navigation path so custom strategy dashboards (relative `configNavPath`)
 * stay inside the active dashboard instead of jumping to `/kraut-control/...`.
 */
export function resolveOverviewAlertNavPath(
  alert: OverviewAlertItem,
  configNavPath: string | undefined,
): string | undefined {
  const relCfg = configNavPath?.trim();
  const isRelativeDashboard = Boolean(relCfg && !relCfg.startsWith("/"));
  const rawNav = alert.navigation_path?.trim();
  if (rawNav) {
    if (isRelativeDashboard && rawNav.startsWith("/kraut-control/")) {
      const suffix = rawNav.slice("/kraut-control/".length);
      if (suffix) return suffix;
    }
    return rawNav;
  }
  if (!isRelativeDashboard || !relCfg) return undefined;
  switch (alert.kind) {
    case "lung_room_mold_risk":
      return "lung-rooms";
    case "carbon_filter_replace":
      return `${relCfg}-journal`;
    case "irrigation_lockout":
    case "leak_sensor_unavailable":
    case "reservoir_nutrient_drift":
    case "curing_burp_needed":
      return relCfg;
    default:
      return undefined;
  }
}

/**
 * Return true when periodic 30s camera proxy cache-busting should run.
 * Skips static `image.*` entities and guarded flowering dark periods so proxy
 * polls never wake IP cameras / auto-IR LEDs during protected flowering nights.
 */
export function shouldPollCameraPreview(
  cameraEntityId: string | null | undefined,
  isDarkGuarded: boolean,
): boolean {
  if (!cameraEntityId || isDarkGuarded) return false;
  return !cameraEntityId.startsWith("image.");
}

/** Build a safe, cache-busted Home Assistant camera snapshot URL from `entity_picture`. */
export function resolveCameraPreviewUrl(
  stateObj: HassEntityState | undefined,
  refreshTick: number,
): string | null {
  if (!stateObj || stateObj.state === "unavailable" || stateObj.state === "unknown") {
    return null;
  }
  const raw = stateObj.attributes?.entity_picture;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    (!trimmed.startsWith("/") && !trimmed.startsWith("https://") && !trimmed.startsWith("http://"))
  ) {
    return null;
  }
  if (refreshTick <= 0) return trimmed;
  const sep = trimmed.includes("?") ? "&" : "?";
  return `${trimmed}${sep}_kc_ts=${refreshTick}`;
}
