/**
 * Pure geometry, formatting, status, and journal-note helpers for
 * `custom:kraut-control-curing-card`.
 */

import { isGermanLang } from "../cards/shared.ts";
import type { CuringCardI18nKey } from "../generated/card_i18n.ts";
import type {
  CuringContainerPayload,
  CuringEquilibriumState,
  CuringJarRhStatus,
  NumberBand,
} from "../types.ts";

export interface CuringCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export type CuringTone = "ok" | "active" | "info" | "warn" | "error" | "muted";

export interface JarGaugeGeometry {
  scaleMin: number;
  scaleMax: number;
  targetLow: number;
  targetHigh: number;
  burpThreshold: number;
  lowPct: number;
  highPct: number;
  widthPct: number;
  burpPct: number;
  needlePct: number | null;
  status: CuringJarRhStatus;
}

/**
 * Compute focused curing-jar RH Bullet-Gauge geometry (`45–75%` default window,
 * dynamically expanded for extreme values or custom burp thresholds, clamped `0–100%`).
 */
export function computeJarGauge(
  humidityPct: number | null,
  targetBand: NumberBand | null | undefined,
  burpAlertRhPct: number,
  status: CuringJarRhStatus,
): JarGaugeGeometry {
  const rawLow = targetBand && Number.isFinite(targetBand[0]) ? targetBand[0] : 58;
  const rawHigh = targetBand && Number.isFinite(targetBand[1]) ? targetBand[1] : 62;
  const targetLow = Math.max(0, Math.min(100, rawLow));
  const targetHigh = Math.max(targetLow, Math.min(100, rawHigh));
  const burpThreshold = Math.max(
    0,
    Math.min(100, Number.isFinite(burpAlertRhPct) ? burpAlertRhPct : 64),
  );

  const hasLive = status !== "unavailable" && humidityPct !== null && Number.isFinite(humidityPct);

  let scaleMin = Math.min(45, Math.max(0, targetLow - 10));
  let scaleMax = Math.max(75, Math.min(100, burpThreshold + 6));
  if (hasLive) {
    scaleMin = Math.max(0, Math.min(scaleMin, humidityPct - 3));
    scaleMax = Math.min(100, Math.max(scaleMax, humidityPct + 3));
  }

  const span = Math.max(1, scaleMax - scaleMin);
  const pctOf = (val: number): number =>
    Math.max(0, Math.min(100, ((val - scaleMin) / span) * 100));

  const lowPct = pctOf(targetLow);
  const highPct = pctOf(targetHigh);
  const widthPct = Math.max(4, highPct - lowPct);
  const burpPct = pctOf(burpThreshold);
  const needlePct = hasLive ? pctOf(humidityPct) : null;

  return {
    scaleMin,
    scaleMax,
    targetLow,
    targetHigh,
    burpThreshold,
    lowPct,
    highPct,
    widthPct,
    burpPct,
    needlePct,
    status,
  };
}

/** Map a drying equilibrium state to its MDI icon. */
export function equilibriumIcon(state: CuringEquilibriumState): string {
  switch (state) {
    case "ready":
      return "mdi:check-decagram-outline";
    case "holding":
      return "mdi:timer-sand";
    case "paused_intervention":
      return "mdi:pause-circle-outline";
    case "waiting_rh":
      return "mdi:water-sync";
    default:
      return "mdi:help-circle-outline";
  }
}

/** Map a drying equilibrium state to its visual tone. */
export function equilibriumTone(state: CuringEquilibriumState): CuringTone {
  switch (state) {
    case "ready":
      return "ok";
    case "holding":
      return "info";
    case "paused_intervention":
    case "waiting_rh":
      return "warn";
    default:
      return "muted";
  }
}

/** Map a curing jar RH status to its MDI icon. */
export function jarStatusIcon(status: CuringJarRhStatus): string {
  switch (status) {
    case "burp_needed":
      return "mdi:alert-outline";
    case "elevated":
      return "mdi:water-alert-outline";
    case "in_band":
      return "mdi:check-circle-outline";
    case "dry":
      return "mdi:arrow-down-circle-outline";
    case "too_dry":
      return "mdi:water-off-outline";
    default:
      return "mdi:help-circle-outline";
  }
}

/** Map a curing jar RH status to its semantic visual tone. */
export function jarStatusTone(status: CuringJarRhStatus): CuringTone {
  switch (status) {
    case "burp_needed":
      return "error";
    case "elevated":
    case "too_dry":
      return "warn";
    case "in_band":
      return "ok";
    case "dry":
      return "info";
    default:
      return "muted";
  }
}

/** Map a curing jar RH status to its i18n label key. */
export function jarStatusLabelKey(status: CuringJarRhStatus): CuringCardI18nKey {
  switch (status) {
    case "burp_needed":
      return "status_burp_needed";
    case "elevated":
      return "status_elevated";
    case "in_band":
      return "status_in_band";
    case "dry":
      return "status_dry";
    case "too_dry":
      return "status_too_dry";
    default:
      return "status_unavailable";
  }
}

/** Format a numeric value with locale-appropriate decimal separator. */
export function formatDecimal(value: number, decimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(decimals);
  return isGermanLang(lang) ? fixed.replace(".", ",") : fixed;
}

/** Format a compact number trimming trailing `.0` for clean target labels. */
export function formatCompactNum(value: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  if (Number.isInteger(rounded)) return String(rounded);
  return formatDecimal(rounded, 1, lang);
}

/** Format a percentage readout with locale-appropriate spacing (`65.2%` EN, `65,2 %` DE). */
export function formatPercent(value: number, decimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const num = formatDecimal(value, decimals, lang);
  return isGermanLang(lang) ? `${num} %` : `${num}%`;
}

/** Format a Celsius temperature readout (`19.2 °C` EN, `19,2 °C` DE). */
export function formatTemp(value: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  return `${formatDecimal(value, 1, lang)} °C`;
}

/**
 * Build a concise, localized Grow Journal note capturing the burped curing jars
 * and their current humidity readings. Prioritizes jars needing burping when any
 * burp alert is active; otherwise logs all configured containers.
 */
export function buildBurpJournalNote(
  containers: readonly CuringContainerPayload[],
  lang: string,
  labels: Readonly<
    Pick<
      Record<CuringCardI18nKey, string>,
      "log_burp_note_prefix" | "log_burp_note_single" | "check_rh_label"
    >
  >,
): string {
  const due = containers.filter((c) => c.burp_needed);
  const targets = due.length > 0 ? due : containers;
  const rhSuffix = labels.check_rh_label;

  const fmtReading = (c: CuringContainerPayload): string =>
    c.humidity_pct !== null && Number.isFinite(c.humidity_pct)
      ? `${formatPercent(c.humidity_pct, 1, lang)} ${rhSuffix}`
      : "—";

  if (targets.length === 1) {
    const only = targets[0];
    const head = labels.log_burp_note_single.replace("{name}", only.name);
    return `${head} (${fmtReading(only)})`;
  }

  const parts = targets.map((c) => `${c.name}: ${fmtReading(c)}`);
  return parts.length > 0
    ? `${labels.log_burp_note_prefix} (${parts.join(", ")})`
    : labels.log_burp_note_prefix;
}
