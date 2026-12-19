/**
 * Pure formatting, color, icon, and status helpers for `custom:kraut-control-run-card`.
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

export interface StabilityPresentation {
  tone: RunTone;
  icon: string;
  hintKey: RunCardI18nKey;
  factorKey: RunCardI18nKey | null;
  hintTone: RunTone;
}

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

const PHASE_ICONS: Readonly<Record<string, string>> = {
  seedling: "mdi:sprout-outline",
  early_veg: "mdi:leaf",
  late_veg: "mdi:leaf",
  stretch: "mdi:flower-outline",
  early_flower: "mdi:flower-outline",
  late_flower: "mdi:flower-outline",
  drying: "mdi:weather-windy",
  curing: "mdi:bottle-tonic-outline",
};

/** Return the semantic accent color matching Grow Journal phase bars. */
export function phaseAccentColor(phase: string | undefined): string {
  return (phase && PHASE_COLORS[phase]) || "#64748b";
}

/** Return a phase-appropriate MDI icon for the run identity badge. */
export function phaseIcon(phase: string | undefined): string {
  return (phase && PHASE_ICONS[phase]) || "mdi:sprout-outline";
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

/** Map a tone to its accessible shape+color MDI status icon. */
export function statusToneIcon(tone: RunTone): string {
  switch (tone) {
    case "ok":
      return "mdi:check-circle";
    case "warn":
      return "mdi:alert-circle";
    case "error":
      return "mdi:alert-octagon";
    default:
      return "mdi:minus-circle-outline";
  }
}

/**
 * Reconcile EMA stability level and instantaneous limiting factor so the tile
 * never pairs contradictory tones (e.g. a red EMA score with a green "On target"
 * hint, or a green EMA score hiding an offline sensor).
 */
export function resolveStabilityPresentation(
  level: RunStabilityLevel | undefined,
  limitingFactor: RunLimitingFactor | undefined,
): StabilityPresentation {
  const baseTone = stabilityTone(level);
  const factorKey = limitingFactorKey(limitingFactor);

  if (limitingFactor === "sensor_unavailable") {
    return {
      tone: "error",
      icon: statusToneIcon("error"),
      hintKey: "limiting_prefix",
      factorKey: "factor_sensor_unavailable",
      hintTone: "error",
    };
  }

  if (factorKey) {
    return {
      tone: baseTone,
      icon: statusToneIcon(baseTone),
      hintKey: "limiting_prefix",
      factorKey,
      hintTone: baseTone === "ok" ? "muted" : baseTone,
    };
  }

  if (baseTone === "warn" || baseTone === "error") {
    return {
      tone: baseTone,
      icon: statusToneIcon(baseTone),
      hintKey: "stability_recovering_hint",
      factorKey: null,
      hintTone: baseTone,
    };
  }

  if (baseTone === "muted") {
    return {
      tone: "muted",
      icon: statusToneIcon("muted"),
      hintKey: "stability_waiting_hint",
      factorKey: null,
      hintTone: "muted",
    };
  }

  return {
    tone: baseTone,
    icon: statusToneIcon(baseTone),
    hintKey: "stability_optimal_hint",
    factorKey: null,
    hintTone: baseTone,
  };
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

/** Return true when `action` is the natural primary progression for `phase`. */
export function isPrimaryLifecycleAction(
  phase: string | undefined,
  action: Exclude<RunConfirmAction, "reset_akf">,
): boolean {
  if (phase === "late_flower" && action === "finish_drying") return true;
  if (phase === "drying" && action === "finish_curing") return true;
  if (phase === "curing" && action === "start_new") return true;
  return false;
}

/** Return true when confirming `action` performs a destructive counter or active-run reset. */
export function isDestructiveConfirmAction(
  phase: string | undefined,
  action: RunConfirmAction,
): boolean {
  if (action === "reset_akf") return true;
  return action === "start_new" && phase !== "curing";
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

/**
 * Floor carbon-filter wear percentage to a non-negative integer so displayed `%`
 * never crosses the 80% / 95% status thresholds prematurely and stays honest above 100%.
 */
export function akfDisplayPercent(wearPct: number): number {
  if (!Number.isFinite(wearPct)) return 0;
  return Math.max(0, Math.floor(wearPct));
}

/** Format kWh compactly with locale thousands separators (`2.45 kWh`, `1,250.4 kWh`). */
export function formatEnergyKwh(kwh: number, lang: string): string {
  if (!Number.isFinite(kwh)) return "—";
  const locale = isGermanLang(lang) ? "de-DE" : "en-US";
  const decimals = Math.abs(kwh) >= 10 ? 1 : 2;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(kwh);
  return `${formatted} kWh`;
}

/** Format hours compactly with thousands separator for large counters (`1,240` EN / `1.240` DE). */
export function formatHours(hours: number, lang: string): string {
  if (!Number.isFinite(hours)) return "—";
  const locale = isGermanLang(lang) ? "de-DE" : "en-US";
  // Use 9.95 threshold so 9.96 rounds to "10" instead of "10.0" right below 10.
  if (Math.abs(hours) >= 9.95) {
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

/** Format electricity tariff preserving up to 4 fractional digits (`€0.32` or `€0.3245`). */
export function formatTariff(tariff: number, currency: string, lang: string): string {
  if (!Number.isFinite(tariff)) return "—";
  const locale = isGermanLang(lang) ? "de-DE" : "en-US";
  const code = (currency || "EUR").trim().toUpperCase();
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    }).format(tariff);
  } catch {
    const trimmed = Number(tariff.toFixed(4)).toString();
    const decimals = trimmed.includes(".") ? Math.max(2, trimmed.split(".")[1].length) : 2;
    return `${formatDecimal(tariff, decimals, lang)} ${code}`;
  }
}
