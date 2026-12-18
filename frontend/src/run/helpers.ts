/**
 * Pure formatting, color, and status helpers for `custom:kraut-control-run-card`.
 */

import { isGermanLang } from "../cards/shared.ts";
import type { RunCardI18nKey } from "../generated/card_i18n.ts";
import type { RunCarbonFilterStatus, RunLimitingFactor, RunStabilityLevel } from "../types.ts";

export interface RunCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export type RunConfirmAction = "finish_drying" | "finish_curing" | "start_new" | "reset_akf";

export type RunTone = "ok" | "warn" | "error" | "muted";

const PHASE_COLORS: Readonly<Record<string, string>> = {
  seedling: "#84cc16",
  early_veg: "#22c55e",
  late_veg: "#10b981",
  stretch: "#0ea5e9",
  early_flower: "#f59e0b",
  late_flower: "#ec4899",
  drying: "#8b5cf6",
  curing: "#6366f1",
};

/** Return the semantic accent color matching Grow Journal phase bars. */
export function phaseAccentColor(phase: string | undefined): string {
  return (phase && PHASE_COLORS[phase]) || "#64748b";
}

/** Map stability level to visual tone. */
export function stabilityTone(level: RunStabilityLevel | undefined): RunTone {
  switch (level) {
    case "good":
      return "ok";
    case "warn":
      return "warn";
    case "poor":
      return "error";
    default:
      return "muted";
  }
}

/** Map carbon filter wear status to visual tone. */
export function akfTone(status: RunCarbonFilterStatus): RunTone {
  switch (status) {
    case "replace":
      return "error";
    case "warning":
      return "warn";
    default:
      return "ok";
  }
}

/** Map carbon filter wear status to its i18n label key. */
export function akfStatusLabelKey(status: RunCarbonFilterStatus): RunCardI18nKey {
  switch (status) {
    case "replace":
      return "akf_status_replace";
    case "warning":
      return "akf_status_warning";
    default:
      return "akf_status_ok";
  }
}

/** Map non-optimal stability limiting factor to its localized label key. */
export function limitingFactorKey(factor: RunLimitingFactor | undefined): RunCardI18nKey | null {
  switch (factor) {
    case "temperature":
      return "factor_temperature";
    case "vpd":
      return "factor_vpd";
    case "humidity":
      return "factor_humidity";
    case "mold_risk":
      return "factor_mold_risk";
    case "humidity_ceiling":
      return "factor_humidity_ceiling";
    case "sensor_unavailable":
      return "factor_sensor_unavailable";
    default:
      return null;
  }
}

/** Format a decimal number with locale-appropriate decimal separator. */
export function formatDecimal(value: number, decimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(decimals);
  return isGermanLang(lang) ? fixed.replace(".", ",") : fixed;
}

/** Format a percentage with locale-appropriate spacing (`88.9%` EN, `88,9 %` DE). */
export function formatPercent(value: number, decimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const num = formatDecimal(value, decimals, lang);
  return isGermanLang(lang) ? `${num} %` : `${num}%`;
}

/** Format kWh compactly (`2.45 kWh` for < 10, `184.6 kWh` for >= 10). */
export function formatEnergyKwh(kwh: number, lang: string): string {
  if (!Number.isFinite(kwh)) return "—";
  const decimals = Math.abs(kwh) >= 10 ? 1 : 2;
  return `${formatDecimal(kwh, decimals, lang)} kWh`;
}

/** Format hours compactly with thousands separator for large counters (`1,240` EN / `1.240` DE). */
export function formatHours(hours: number, lang: string): string {
  if (!Number.isFinite(hours)) return "—";
  const locale = isGermanLang(lang) ? "de-DE" : "en-US";
  if (Math.abs(hours) >= 10) {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(hours));
  }
  return formatDecimal(hours, 1, lang);
}

/** Format live wattage (`342 W`). */
export function formatWatts(watts: number, lang: string): string {
  if (!Number.isFinite(watts)) return "—";
  const locale = isGermanLang(lang) ? "de-DE" : "en-US";
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(watts))} W`;
}

/** Format monetary amount using `Intl.NumberFormat` with safe fallback. */
export function formatCurrency(amount: number, currency: string, lang: string): string {
  if (!Number.isFinite(amount)) return "—";
  const locale = isGermanLang(lang) ? "de-DE" : "en-US";
  const code = (currency || "EUR").trim().toUpperCase();
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${formatDecimal(amount, 2, lang)} ${code}`;
  }
}
