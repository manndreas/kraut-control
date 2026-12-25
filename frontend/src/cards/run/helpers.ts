/**
 * Pure formatting, color, icon, and status helpers for `custom:kraut-control-run-card`.
 */

import type { RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import {
  akfDisplayPercent,
  formatDateTime,
  formatDecimal,
  formatInteger,
  formatNumberIntl,
  formatPercent,
  isGermanLang,
} from "../../shared/format.ts";
import { phaseAccentColor, type RunTone, stabilityTone } from "../../shared/phases.ts";
import { type ParsedTrichomeSplit, parseTrichomeSplit } from "../../shared/trichome.ts";
import type {
  DryingReadinessStatus,
  HarvestWindowStatus,
  RunCarbonFilterSeverity,
  RunCarbonFilterStatus,
  RunLimitingFactor,
  RunOverviewPayload,
  RunPhasePlanPayload,
  RunStabilityLevel,
  TrichomeStage,
} from "../../types.ts";

export {
  akfDisplayPercent,
  formatDecimal,
  formatPercent,
  type ParsedTrichomeSplit,
  parseTrichomeSplit,
  phaseAccentColor,
  type RunTone,
  stabilityTone,
};

export type RunCardTab = "overview" | "plan" | "energy";

export interface RunCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  initial_tab?: RunCardTab;
  compact?: boolean;
  navigation_path?: string | null;
  language?: string;
}

/** Normalize YAML `initial_tab` to a valid run-card tab key. */
export function normalizeRunTab(raw: unknown): RunCardTab {
  if (raw === "plan" || raw === "energy") return raw;
  return "overview";
}

/** Return the ordered capability-gated tabs available for a run payload. */
export function availableRunTabs(data: RunOverviewPayload): RunCardTab[] {
  const tabs: RunCardTab[] = ["overview"];
  if (data.phase_plan || data.harvest_readiness) tabs.push("plan");
  if (data.energy) tabs.push("energy");
  return tabs;
}

/** Resolve the planned day target for the currently active phase, if present. */
export function activePlannedDays(plan: RunPhasePlanPayload | null | undefined): number | null {
  if (!plan) return null;
  if (typeof plan.active_planned_days === "number" && plan.active_planned_days > 0) {
    return plan.active_planned_days;
  }
  const active = plan.items.find((item) => item.status === "active");
  return active && active.planned_days > 0 ? active.planned_days : null;
}

/** Return a subtle semantic indicator dot tone for a tab when it has notable status. */
export function resolveTabBadgeTone(tab: RunCardTab, data: RunOverviewPayload): RunTone | null {
  if (tab === "overview") {
    if (data.carbon_filter) {
      const tone = akfTone(data.carbon_filter.status, data.carbon_filter.severity);
      return tone === "ok" ? null : tone;
    }
    return null;
  }
  if (tab === "plan") {
    const hr = data.harvest_readiness;
    const dryingWarn =
      hr != null &&
      (hr.window_status === "in_window" || hr.window_status === "past_window") &&
      (hr.drying_readiness_status === "warm" ||
        hr.drying_readiness_status === "humid" ||
        hr.drying_readiness_status === "dry" ||
        hr.drying_readiness_status === "cold" ||
        hr.drying_readiness_status === "unavailable");
    if (data.phase_plan?.active_phase_due || hr?.window_status === "past_window" || dryingWarn) {
      return "warn";
    }
    if (hr?.slot_open_now || hr?.window_status === "in_window") {
      return "ok";
    }
    return null;
  }
  if (tab === "energy") {
    return data.energy?.live_power_unavailable ? "error" : null;
  }
  return null;
}

export type RunConfirmAction =
  "finish_drying" | "finish_curing" | "start_new" | "reset_akf" | "reset_plan" | "cancel_shift";

export interface StabilityPresentation {
  tone: RunTone;
  icon: string;
  hintKey: RunCardI18nKey;
  factorKey: RunCardI18nKey | null;
  hintTone: RunTone;
}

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

const ROLE_ENERGY_COLORS: Readonly<Record<string, string>> = {
  grow_light: "#f59e0b",
  exhaust_fan: "#0ea5e9",
  circulation_fan: "#14b8a6",
  dehumidifier: "#6366f1",
  humidifier: "#06b6d4",
  cooler: "#3b82f6",
  heater: "#f97316",
  other: "#64748b",
};

/** Return a consistent semantic accent color for one device role in the energy breakdown bar. */
export function roleEnergyColor(role: string | undefined): string {
  return (role && ROLE_ENERGY_COLORS[role]) || "#64748b";
}

/** Return a phase-appropriate MDI icon for the run identity badge. */
export function phaseIcon(phase: string | undefined): string {
  return (phase && PHASE_ICONS[phase]) || "mdi:sprout-outline";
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

/** Map carbon filter wear status and backend severity to visual tone. */
export function akfTone(
  status: RunCarbonFilterStatus,
  severity?: RunCarbonFilterSeverity,
): RunTone {
  if (severity === "error") return "error";
  if (severity === "warning") return "warn";
  if (severity === "ok") return "ok";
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
  action: "finish_drying" | "finish_curing" | "start_new",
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

/** Format a positive role energy share without misreporting sub-0.5% slices as `0%`. */
export function formatRolePercent(pct: number, lang: string): string {
  if (!Number.isFinite(pct)) return "—";
  if (pct > 0 && pct < 0.5) {
    return isGermanLang(lang) ? "< 1\u00a0%" : "< 1%";
  }
  return formatPercent(pct, 0, lang);
}

/** Parse and validate an expected harvest target day string (whole number in 21..240). */
export function parseHarvestTargetDay(raw: string): {
  valid: boolean;
  value: number;
  empty: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, value: Number.NaN, empty: true };
  const parsed = Number(trimmed);
  const valid = Number.isInteger(parsed) && parsed >= 21 && parsed <= 240;
  return { valid, value: valid ? parsed : Number.NaN, empty: false };
}

/**
 * Parse and validate an optional dry-yield input string (grams in 0..10000).
 * Blank input returns `{ empty: true, valid: true, value: null }` so omitted
 * values are never coerced into `0`.
 */
export function parseOptionalDryYield(raw: string): {
  empty: boolean;
  valid: boolean;
  value: number | null;
} {
  const trimmed = raw.trim();
  if (trimmed === "") return { empty: true, valid: true, value: null };
  const normalized =
    trimmed.includes(",") && !trimmed.includes(".") ? trimmed.replace(",", ".") : trimmed;
  const parsed = Number(normalized);
  const valid = Number.isFinite(parsed) && parsed >= 0 && parsed <= 10000;
  return {
    empty: false,
    valid,
    value: valid ? Number(parsed.toFixed(1)) : null,
  };
}

/** Format kWh compactly with locale thousands separators (`2.45 kWh`, `1,250.4 kWh`). */
export function formatEnergyKwh(kwh: number, lang: string): string {
  if (!Number.isFinite(kwh)) return "—";
  const decimals = Math.abs(kwh) >= 10 ? 1 : 2;
  const formatted = formatNumberIntl(
    kwh,
    { minimumFractionDigits: decimals, maximumFractionDigits: decimals },
    lang,
  );
  return `${formatted}\u00a0kWh`;
}

/** Format hours compactly with thousands separator for large counters (`1,240` EN / `1.240` DE). */
export function formatHours(hours: number, lang: string): string {
  if (!Number.isFinite(hours)) return "—";
  // Use 9.95 threshold so 9.96 rounds to "10" instead of "10.0" right below 10.
  if (Math.abs(hours) >= 9.95) {
    return formatInteger(hours, lang);
  }
  return formatDecimal(hours, 1, lang);
}

/** Format live wattage (`342 W`). */
export function formatWatts(watts: number, lang: string): string {
  if (!Number.isFinite(watts)) return "—";
  return `${formatInteger(watts, lang)}\u00a0W`;
}

/** Format monetary amount using cached `Intl.NumberFormat` with safe fallback. */
export function formatCurrency(amount: number, currency: string, lang: string): string {
  if (!Number.isFinite(amount)) return "—";
  const code = (currency || "EUR").trim().toUpperCase();
  try {
    return formatNumberIntl(
      amount,
      {
        style: "currency",
        currency: code,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      },
      lang,
    );
  } catch {
    return `${formatDecimal(amount, 2, lang)}\u00a0${code}`;
  }
}

/** Format electricity tariff preserving up to 4 fractional digits (`€0.32` or `€0.3245`). */
export function formatTariff(tariff: number, currency: string, lang: string): string {
  if (!Number.isFinite(tariff)) return "—";
  const code = (currency || "EUR").trim().toUpperCase();
  try {
    return formatNumberIntl(
      tariff,
      {
        style: "currency",
        currency: code,
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
      },
      lang,
    );
  } catch {
    const trimmed = Number(tariff.toFixed(4)).toString();
    const decimals = trimmed.includes(".") ? Math.max(2, trimmed.split(".")[1].length) : 2;
    return `${formatDecimal(tariff, decimals, lang)}\u00a0${code}`;
  }
}

/** Map harvest maturity window status to visual tone. */
export function harvestWindowTone(status: HarvestWindowStatus): RunTone {
  if (status === "in_window") return "ok";
  if (status === "past_window") return "warn";
  return "muted";
}

/** Map harvest maturity window status to i18n label key. */
export function harvestWindowLabelKey(status: HarvestWindowStatus): RunCardI18nKey {
  if (status === "in_window") return "harvest_status_in_window";
  if (status === "past_window") return "harvest_status_past_window";
  return "harvest_status_early";
}

/** Map trichome maturity stage to i18n label key. */
export function trichomeStageLabelKey(stage: TrichomeStage): RunCardI18nKey {
  switch (stage) {
    case "immature":
      return "trichome_stage_immature";
    case "approaching":
      return "trichome_stage_approaching";
    case "peak_window":
      return "trichome_stage_peak_window";
    case "late_amber":
      return "trichome_stage_late_amber";
    default:
      return "trichome_stage_none";
  }
}

/** Map coupled Lung Room drying readiness status to i18n label key. */
export function dryingReadinessLabelKey(status: DryingReadinessStatus): RunCardI18nKey {
  switch (status) {
    case "ready":
      return "harvest_check_drying_ready";
    case "warm":
      return "harvest_check_drying_warm";
    case "humid":
      return "harvest_check_drying_humid";
    case "dry":
      return "harvest_check_drying_dry";
    case "cold":
      return "harvest_check_drying_cold";
    case "unavailable":
      return "harvest_check_drying_unavailable";
    default:
      return "harvest_check_drying_no_room";
  }
}

/** Format Lung Room temperature & RH readout for the pre-harvest checklist. */
export function formatDryingDetail(
  tempC: number | null | undefined,
  rhPct: number | null | undefined,
  lang: string,
): string {
  const sp = isGermanLang(lang) ? "\u00a0" : " ";
  const parts: string[] = [];
  if (typeof tempC === "number" && Number.isFinite(tempC)) {
    parts.push(`${formatDecimal(tempC, 1, lang)}${sp}°C`);
  }
  if (typeof rhPct === "number" && Number.isFinite(rhPct)) {
    parts.push(formatPercent(rhPct, 0, lang));
  }
  return parts.join(" · ");
}

/** Format an advisory UTC harvest slot window in local wall-clock time (`04:00–06:00`). */
export function formatSlotWindowLocal(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  lang: string,
): string {
  if (!startIso || !endIso) return "";
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return "";
  const opts: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  return `${formatDateTime(startMs, opts, lang)}–${formatDateTime(endMs, opts, lang)}`;
}
