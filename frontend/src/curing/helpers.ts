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
  journal_path?: string;
  language?: string;
}

export type CuringTone = "ok" | "active" | "info" | "warn" | "error" | "muted";

export const CURING_TOO_DRY_RH_PCT = 55;
export const EQUILIBRIUM_RESET_RH_MARGIN_PCT = 2;

export interface JarGaugeScale {
  scaleMin: number;
  scaleMax: number;
}

export interface JarGaugeGeometry {
  scaleMin: number;
  scaleMax: number;
  targetLow: number;
  targetHigh: number;
  burpThreshold: number;
  tooDryPct: number;
  lowPct: number;
  highPct: number;
  widthPct: number;
  burpPct: number;
  needlePct: number | null;
  status: CuringJarRhStatus;
}

/**
 * Compute one shared RH scale window across all containers in a card so
 * `58–62%` target bands and burp ticks stay vertically aligned across rows.
 */
export function computeSharedJarScale(
  containers: readonly CuringContainerPayload[],
): JarGaugeScale {
  let scaleMin = 45;
  let scaleMax = 75;
  for (const jar of containers) {
    const rawLow =
      jar.target_rh_band && Number.isFinite(jar.target_rh_band[0]) ? jar.target_rh_band[0] : 58;
    const rawHigh =
      jar.target_rh_band && Number.isFinite(jar.target_rh_band[1]) ? jar.target_rh_band[1] : 62;
    const targetLow = Math.max(0, Math.min(100, rawLow));
    const targetHigh = Math.max(targetLow, Math.min(100, rawHigh));
    const burp = Math.max(
      0,
      Math.min(100, Number.isFinite(jar.burp_alert_rh_pct) ? jar.burp_alert_rh_pct : 64),
    );
    scaleMin = Math.min(scaleMin, Math.max(0, targetLow - 10));
    scaleMax = Math.max(scaleMax, Math.min(100, Math.max(burp, targetHigh) + 6));
    if (
      jar.rh_status !== "unavailable" &&
      jar.humidity_pct !== null &&
      Number.isFinite(jar.humidity_pct)
    ) {
      scaleMin = Math.max(0, Math.min(scaleMin, jar.humidity_pct - 3));
      scaleMax = Math.min(100, Math.max(scaleMax, jar.humidity_pct + 3));
    }
  }
  return { scaleMin, scaleMax };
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
  sharedScale?: JarGaugeScale,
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

  let scaleMin = sharedScale ? sharedScale.scaleMin : Math.min(45, Math.max(0, targetLow - 10));
  let scaleMax = sharedScale
    ? sharedScale.scaleMax
    : Math.max(75, Math.min(100, Math.max(burpThreshold, targetHigh) + 6));
  if (hasLive) {
    scaleMin = Math.max(0, Math.min(scaleMin, humidityPct - 3));
    scaleMax = Math.min(100, Math.max(scaleMax, humidityPct + 3));
  }

  const span = Math.max(1, scaleMax - scaleMin);
  const pctOf = (val: number): number =>
    Math.max(0, Math.min(100, ((val - scaleMin) / span) * 100));

  const tooDryPct = pctOf(CURING_TOO_DRY_RH_PCT);
  const lowPct = pctOf(targetLow);
  const burpPct = pctOf(burpThreshold);
  // Clip the green target band at the burp threshold so custom thresholds <= 62% never overlap red.
  const visualHigh = Math.min(targetHigh, burpThreshold);
  const highPct = pctOf(visualHigh);
  const widthPct =
    visualHigh <= targetLow
      ? 0
      : burpThreshold > targetHigh
        ? Math.max(4, highPct - lowPct)
        : Math.max(2, highPct - lowPct);
  const needlePct = hasLive ? pctOf(humidityPct) : null;

  return {
    scaleMin,
    scaleMax,
    targetLow,
    targetHigh,
    burpThreshold,
    tooDryPct,
    lowPct,
    highPct,
    widthPct,
    burpPct,
    needlePct,
    status,
  };
}

/** Return true when any displayed burp timestamp needs periodic relative-age refreshes. */
export function hasRelativeBurpTimestamp(
  containers: readonly CuringContainerPayload[],
  recentBurpedAt: Readonly<Record<string, string>>,
  lastLoggedAt: string | null,
): boolean {
  if (lastLoggedAt && Number.isFinite(Date.parse(lastLoggedAt))) return true;
  for (const jar of containers) {
    const serverIso = jar.last_burped_at;
    if (serverIso && Number.isFinite(Date.parse(serverIso))) return true;
    const localIso = recentBurpedAt[jar.container_id];
    if (localIso && Number.isFinite(Date.parse(localIso))) return true;
  }
  return false;
}

/** Map a drying equilibrium state to its MDI icon. */
export function equilibriumIcon(state: CuringEquilibriumState): string {
  switch (state) {
    case "ready":
      return "mdi:check-decagram-outline";
    case "holding":
      return "mdi:timer-sand";
    case "paused_intervention":
    case "reset_high_rh":
      return "mdi:restart-alert";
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
    case "reset_high_rh":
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

/** Compute 1-indexed curing week from `phase_day`. */
export function computeCuringWeek(phaseDay: number | null | undefined): number {
  const safeDay =
    typeof phaseDay === "number" && Number.isFinite(phaseDay) && phaseDay >= 1
      ? Math.floor(phaseDay)
      : 1;
  return Math.ceil(safeDay / 7);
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

/** Format a past burp ISO timestamp as a concise localized relative age string. */
export function formatRelativeBurpAge(
  iso: string | null | undefined,
  nowMs: number,
  labels: Readonly<
    Pick<
      Record<CuringCardI18nKey, string>,
      "age_just_now" | "age_minutes" | "age_hours" | "age_days"
    >
  >,
): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const elapsedSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (elapsedSec < 60) return labels.age_just_now;
  const mins = Math.floor(elapsedSec / 60);
  if (mins < 60) return labels.age_minutes.replaceAll("{m}", String(mins));
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return labels.age_hours.replaceAll("{h}", String(hrs));
  const days = Math.floor(hrs / 24);
  return labels.age_days.replaceAll("{d}", String(days));
}

/**
 * Pick sensible default container IDs for the inline burp picker:
 * - Due containers when any burp alert is active,
 * - Otherwise containers that are not `too_dry` or `unavailable` (avoiding
 *   unintended logging of stalled jars), falling back to all containers.
 */
export function defaultBurpSelectionIds(containers: readonly CuringContainerPayload[]): string[] {
  const due = containers.filter((c) => c.burp_needed).map((c) => c.container_id);
  if (due.length > 0) return due;
  if (containers.length <= 1) return containers.map((c) => c.container_id);
  const candidates = containers
    .filter((c) => c.rh_status !== "too_dry" && c.rh_status !== "unavailable")
    .map((c) => c.container_id);
  return candidates.length > 0 ? candidates : containers.map((c) => c.container_id);
}

/**
 * Build a concise, localized Grow Journal note capturing the burped curing jars
 * and their current humidity readings. Honors an explicit `selectedIds` filter
 * when supplied; otherwise prioritizes jars needing burping when any burp alert
 * is active, or logs all configured containers.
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
  selectedIds?: ReadonlySet<string> | readonly string[],
): string {
  let targets: readonly CuringContainerPayload[];
  if (selectedIds !== undefined) {
    const idSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
    targets = containers.filter((c) => idSet.has(c.container_id));
  } else {
    const due = containers.filter((c) => c.burp_needed);
    targets = due.length > 0 ? due : containers;
  }
  const rhSuffix = labels.check_rh_label;

  const fmtReading = (c: CuringContainerPayload): string =>
    c.humidity_pct !== null && Number.isFinite(c.humidity_pct)
      ? `${formatPercent(c.humidity_pct, 1, lang)} ${rhSuffix}`
      : "—";

  if (targets.length === 1) {
    const only = targets[0];
    // Use a replacer callback so `$` characters in container names are treated literally.
    const head = labels.log_burp_note_single.replace("{name}", () => only.name);
    return `${head} (${fmtReading(only)})`;
  }

  const parts = targets.map((c) => `${c.name}: ${fmtReading(c)}`);
  return parts.length > 0
    ? `${labels.log_burp_note_prefix} (${parts.join(", ")})`
    : labels.log_burp_note_prefix;
}
