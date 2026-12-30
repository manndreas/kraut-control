/**
 * Pure geometry, formatting, status, and journal-note helpers for
 * `custom:kraut-control-curing-card`.
 */

import type { CuringCardI18nKey, CuringCardLabels } from "../../generated/i18n/curing_card.ts";
import {
  formatCompactDecimal,
  formatDecimal,
  formatPercent,
  formatRelativeAge,
} from "../../shared/format.ts";
import type {
  CuringContainerPayload,
  CuringEquilibriumState,
  CuringJarRhStatus,
  NumberBand,
} from "../../types.ts";

export { formatDecimal, formatPercent };

export interface CuringCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  journal_path?: string | null;
  settings_path?: string | null;
  suppress_redundant_alerts?: boolean;
  language?: string;
}

export type CuringTone = "ok" | "active" | "info" | "warn" | "error" | "muted";

export type CuringRelativeAgeLabels = Readonly<
  Pick<CuringCardLabels, "age_just_now" | "age_minutes" | "age_hours" | "age_days">
>;

export type CuringBurpNoteLabels = Readonly<
  Pick<CuringCardLabels, "log_burp_note_prefix" | "log_burp_note_single" | "check_rh_label">
>;

// Mirrors backend DEFAULT_CURING_JAR_MIN_RH_PCT / DEFAULT_CURING_JAR_BURP_RH_PCT / CURING target_rh_pct.
const _CURING_TOO_DRY_RH_PCT = 55;
const _DEFAULT_TARGET_LOW_RH_PCT = 58;
const _DEFAULT_TARGET_HIGH_RH_PCT = 62;
const _DEFAULT_BURP_RH_PCT = 64;
const _DEFAULT_SCALE_MIN_RH_PCT = 45;
const _DEFAULT_SCALE_MAX_RH_PCT = 75;
const _SCALE_TARGET_LOW_PAD_RH = 10;
const _SCALE_UPPER_PAD_RH = 6;
const _SCALE_LIVE_PAD_RH = 3;
const _MIN_BAND_WIDTH_PCT = 4;
const _MIN_CLIPPED_BAND_WIDTH_PCT = 2;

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

interface EquilibriumPresentation {
  readonly icon: string;
  readonly tone: CuringTone;
}

interface JarStatusPresentation {
  readonly icon: string;
  readonly tone: CuringTone;
  readonly labelKey: CuringCardI18nKey;
}

// Keep null-prototype frozen lookup maps so untrusted WS keys never hit Object.prototype
// and TypeScript enforces exhaustiveness when backend enum schemas evolve.
const _EQUILIBRIUM_META: Readonly<Record<CuringEquilibriumState, EquilibriumPresentation>> =
  Object.freeze(
    Object.assign(Object.create(null) as Record<CuringEquilibriumState, EquilibriumPresentation>, {
      ready: Object.freeze({ icon: "mdi:check-decagram-outline", tone: "ok" }),
      holding: Object.freeze({ icon: "mdi:timer-sand", tone: "info" }),
      paused_intervention: Object.freeze({ icon: "mdi:pause-circle-outline", tone: "warn" }),
      reset_high_rh: Object.freeze({ icon: "mdi:restart-alert", tone: "warn" }),
      waiting_rh: Object.freeze({ icon: "mdi:water-sync", tone: "warn" }),
      unavailable: Object.freeze({ icon: "mdi:help-circle-outline", tone: "muted" }),
    } as const satisfies Readonly<Record<CuringEquilibriumState, EquilibriumPresentation>>),
  );

const _JAR_STATUS_META: Readonly<Record<CuringJarRhStatus, JarStatusPresentation>> = Object.freeze(
  Object.assign(Object.create(null) as Record<CuringJarRhStatus, JarStatusPresentation>, {
    burp_needed: Object.freeze({
      icon: "mdi:alert-outline",
      tone: "warn",
      labelKey: "status_burp_needed",
    }),
    elevated: Object.freeze({
      icon: "mdi:water-alert-outline",
      tone: "warn",
      labelKey: "status_elevated",
    }),
    in_band: Object.freeze({
      icon: "mdi:check-circle-outline",
      tone: "ok",
      labelKey: "status_in_band",
    }),
    dry: Object.freeze({
      icon: "mdi:arrow-down-circle-outline",
      tone: "info",
      labelKey: "status_dry",
    }),
    too_dry: Object.freeze({
      icon: "mdi:water-off-outline",
      tone: "warn",
      labelKey: "status_too_dry",
    }),
    unavailable: Object.freeze({
      icon: "mdi:help-circle-outline",
      tone: "muted",
      labelKey: "status_unavailable",
    }),
  } as const satisfies Readonly<Record<CuringJarRhStatus, JarStatusPresentation>>),
);

// Clamp to `[0, 100]` and normalize `-0` to `+0`.
function _clampPercent(value: number): number {
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return value;
}

function _hasLiveHumidity(
  humidityPct: number | null | undefined,
  status: CuringJarRhStatus,
): humidityPct is number {
  return status !== "unavailable" && Number.isFinite(humidityPct);
}

// Mirror backend `_normalize_band`: fall back as a pair on non-finite bounds and swap inverted bands.
function _normalizeJarThresholds(
  targetBand: NumberBand | null | undefined,
  burpAlertRhPct: number,
): { targetLow: number; targetHigh: number; burpThreshold: number } {
  let targetLow = _DEFAULT_TARGET_LOW_RH_PCT;
  let targetHigh = _DEFAULT_TARGET_HIGH_RH_PCT;
  if (
    Array.isArray(targetBand) &&
    Number.isFinite(targetBand[0]) &&
    Number.isFinite(targetBand[1])
  ) {
    const low = _clampPercent(targetBand[0]);
    const high = _clampPercent(targetBand[1]);
    if (low <= high) {
      targetLow = low;
      targetHigh = high;
    } else {
      targetLow = high;
      targetHigh = low;
    }
  }
  const burpThreshold = Number.isFinite(burpAlertRhPct)
    ? _clampPercent(burpAlertRhPct)
    : _DEFAULT_BURP_RH_PCT;
  return { targetLow, targetHigh, burpThreshold };
}

function _resolveGaugeScale(
  sharedScale: JarGaugeScale | undefined,
  targetLow: number,
  targetHigh: number,
  burpThreshold: number,
): JarGaugeScale {
  if (
    sharedScale &&
    Number.isFinite(sharedScale.scaleMin) &&
    Number.isFinite(sharedScale.scaleMax)
  ) {
    const min = _clampPercent(sharedScale.scaleMin);
    const max = _clampPercent(sharedScale.scaleMax);
    return min <= max ? { scaleMin: min, scaleMax: max } : { scaleMin: max, scaleMax: min };
  }
  return {
    scaleMin: Math.min(
      _DEFAULT_SCALE_MIN_RH_PCT,
      _clampPercent(targetLow - _SCALE_TARGET_LOW_PAD_RH),
    ),
    scaleMax: Math.max(
      _DEFAULT_SCALE_MAX_RH_PCT,
      _clampPercent(Math.max(burpThreshold, targetHigh) + _SCALE_UPPER_PAD_RH),
    ),
  };
}

function _isValidTimestamp(iso: unknown): iso is string {
  return typeof iso === "string" && iso.trim().length > 0 && Number.isFinite(Date.parse(iso));
}

function _equilibriumMeta(state: CuringEquilibriumState): EquilibriumPresentation {
  return typeof state === "string" && Object.hasOwn(_EQUILIBRIUM_META, state)
    ? _EQUILIBRIUM_META[state]
    : _EQUILIBRIUM_META.unavailable;
}

function _jarStatusMeta(status: CuringJarRhStatus): JarStatusPresentation {
  return typeof status === "string" && Object.hasOwn(_JAR_STATUS_META, status)
    ? _JAR_STATUS_META[status]
    : _JAR_STATUS_META.unavailable;
}

function _uniqueIds(containers: readonly CuringContainerPayload[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const jar of containers) {
    if (!seen.has(jar.container_id)) {
      seen.add(jar.container_id);
      ids.push(jar.container_id);
    }
  }
  return ids;
}

function _displayContainerName(jar: CuringContainerPayload): string {
  const name = typeof jar.name === "string" ? jar.name.trim() : "";
  if (name) return name;
  return typeof jar.container_id === "string" ? jar.container_id.trim() : "";
}

/**
 * Compute one shared RH scale window across all containers in a card so
 * `58–62%` target bands and burp ticks stay vertically aligned across rows.
 */
export function computeSharedJarScale(
  containers: readonly CuringContainerPayload[],
): JarGaugeScale {
  let scaleMin = _DEFAULT_SCALE_MIN_RH_PCT;
  let scaleMax = _DEFAULT_SCALE_MAX_RH_PCT;
  for (const jar of containers) {
    const { targetLow, targetHigh, burpThreshold } = _normalizeJarThresholds(
      jar.target_rh_band,
      jar.burp_alert_rh_pct,
    );
    scaleMin = Math.min(scaleMin, _clampPercent(targetLow - _SCALE_TARGET_LOW_PAD_RH));
    scaleMax = Math.max(
      scaleMax,
      _clampPercent(Math.max(burpThreshold, targetHigh) + _SCALE_UPPER_PAD_RH),
    );
    if (_hasLiveHumidity(jar.humidity_pct, jar.rh_status)) {
      scaleMin = _clampPercent(Math.min(scaleMin, jar.humidity_pct - _SCALE_LIVE_PAD_RH));
      scaleMax = _clampPercent(Math.max(scaleMax, jar.humidity_pct + _SCALE_LIVE_PAD_RH));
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
  const { targetLow, targetHigh, burpThreshold } = _normalizeJarThresholds(
    targetBand,
    burpAlertRhPct,
  );
  const hasLive = _hasLiveHumidity(humidityPct, status);

  let { scaleMin, scaleMax } = _resolveGaugeScale(
    sharedScale,
    targetLow,
    targetHigh,
    burpThreshold,
  );
  if (hasLive) {
    scaleMin = _clampPercent(Math.min(scaleMin, humidityPct - _SCALE_LIVE_PAD_RH));
    scaleMax = _clampPercent(Math.max(scaleMax, humidityPct + _SCALE_LIVE_PAD_RH));
  }

  const span = Math.max(1, scaleMax - scaleMin);
  const pctOf = (val: number): number => {
    if (val <= scaleMin) return 0;
    if (val >= scaleMin + span) return 100;
    // Multiply before dividing so integer percentage scales (e.g. 0–100) avoid 0.55 * 100 drift.
    return _clampPercent(((val - scaleMin) * 100) / span);
  };

  const tooDryPct = pctOf(_CURING_TOO_DRY_RH_PCT);
  const lowPct = pctOf(targetLow);
  const burpPct = pctOf(burpThreshold);
  // Clip the green target band at the burp threshold so custom thresholds never overlap red.
  const visualHigh = Math.min(targetHigh, burpThreshold);
  const highPct = pctOf(visualHigh);
  const maxNonOverlappingWidth = Math.max(0, burpPct - lowPct);
  const rawWidthPct =
    visualHigh <= targetLow
      ? 0
      : burpThreshold > targetHigh
        ? Math.max(_MIN_BAND_WIDTH_PCT, highPct - lowPct)
        : Math.max(_MIN_CLIPPED_BAND_WIDTH_PCT, highPct - lowPct);
  const widthPct = Math.min(maxNonOverlappingWidth, rawWidthPct);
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
  lastLoggedAt: string | null | undefined,
): boolean {
  if (_isValidTimestamp(lastLoggedAt)) return true;
  for (const jar of containers) {
    if (_isValidTimestamp(jar.last_burped_at)) return true;
    // Guard with Object.hasOwn so container IDs matching Object.prototype keys never leak.
    if (
      Object.hasOwn(recentBurpedAt, jar.container_id) &&
      _isValidTimestamp(recentBurpedAt[jar.container_id])
    ) {
      return true;
    }
  }
  return false;
}

/** Map a drying equilibrium state to its MDI icon. */
export function equilibriumIcon(state: CuringEquilibriumState): string {
  return _equilibriumMeta(state).icon;
}

/** Map a drying equilibrium state to its visual tone. */
export function equilibriumTone(state: CuringEquilibriumState): CuringTone {
  return _equilibriumMeta(state).tone;
}

/** Map a curing jar RH status to its MDI icon. */
export function jarStatusIcon(status: CuringJarRhStatus): string {
  return _jarStatusMeta(status).icon;
}

/** Map a curing jar RH status to its semantic visual tone. */
export function jarStatusTone(status: CuringJarRhStatus): CuringTone {
  return _jarStatusMeta(status).tone;
}

/** Map a curing jar RH status to its i18n label key. */
export function jarStatusLabelKey(status: CuringJarRhStatus): CuringCardI18nKey {
  return _jarStatusMeta(status).labelKey;
}

/** Compute 1-indexed curing week from `phase_day`. */
export function computeCuringWeek(phaseDay: number | null | undefined): number {
  const safeDay =
    typeof phaseDay === "number" && Number.isFinite(phaseDay) && phaseDay >= 1
      ? Math.floor(phaseDay)
      : 1;
  return Math.ceil(safeDay / 7);
}

/** Format a compact number trimming trailing `.0` for clean target labels. */
export function formatCompactNum(value: number, lang?: string | null): string {
  return formatCompactDecimal(value, 1, lang);
}

/** Format a Celsius temperature readout (`19.2 °C` EN, `19,2 °C` DE). */
export function formatTemp(value: number, lang?: string | null): string {
  if (!Number.isFinite(value)) return "—";
  return `${formatDecimal(value, 1, lang)} °C`;
}

/** Format a past burp ISO timestamp as a concise localized relative age string. */
export function formatRelativeBurpAge(
  iso: string | null | undefined,
  nowMs: number,
  labels: CuringRelativeAgeLabels,
): string | null {
  if (!_isValidTimestamp(iso)) return null;
  return formatRelativeAge(iso, nowMs, {
    justNow: labels.age_just_now,
    minutes: labels.age_minutes,
    hours: labels.age_hours,
    days: labels.age_days,
  });
}

/**
 * Pick sensible default container IDs for the inline burp picker:
 * - Due containers when any burp alert is active,
 * - Otherwise containers that are not `too_dry` or `unavailable` (avoiding
 *   unintended logging of stalled jars), falling back to all containers.
 */
export function defaultBurpSelectionIds(containers: readonly CuringContainerPayload[]): string[] {
  const due = containers.filter((c) => c.burp_needed);
  if (due.length > 0) return _uniqueIds(due);
  const allIds = _uniqueIds(containers);
  if (allIds.length <= 1) return allIds;
  const candidates = containers.filter(
    (c) => c.rh_status !== "too_dry" && c.rh_status !== "unavailable",
  );
  return candidates.length > 0 ? _uniqueIds(candidates) : allIds;
}

/**
 * Build a concise, localized Grow Journal note capturing the burped curing jars
 * and their current humidity readings. Honors an explicit `selectedIds` filter
 * when supplied; otherwise prioritizes jars needing burping when any burp alert
 * is active, or logs all configured containers.
 */
export function buildBurpJournalNote(
  containers: readonly CuringContainerPayload[],
  lang: string | null | undefined,
  labels: CuringBurpNoteLabels,
  selectedIds?: ReadonlySet<string> | readonly string[],
): string {
  let targets: readonly CuringContainerPayload[];
  if (selectedIds !== undefined) {
    const idSet = "has" in selectedIds ? selectedIds : new Set(selectedIds);
    targets = containers.filter((c) => idSet.has(c.container_id));
  } else {
    const due = containers.filter((c) => c.burp_needed);
    targets = due.length > 0 ? due : containers;
  }
  const rhSuffix = labels.check_rh_label.trim();

  const fmtReading = (c: CuringContainerPayload): string => {
    if (!_hasLiveHumidity(c.humidity_pct, c.rh_status)) return "—";
    const pct = formatPercent(c.humidity_pct, 1, lang);
    return rhSuffix ? `${pct} ${rhSuffix}` : pct;
  };

  if (targets.length === 1) {
    const only = targets[0];
    const name = _displayContainerName(only);
    // Use a replacer callback so `$` sequences in container names are treated literally.
    const head = labels.log_burp_note_single.replaceAll("{name}", () => name);
    return `${head} (${fmtReading(only)})`;
  }

  const parts = targets.map((c) => `${_displayContainerName(c)}: ${fmtReading(c)}`);
  return parts.length > 0
    ? `${labels.log_burp_note_prefix} (${parts.join(", ")})`
    : labels.log_burp_note_prefix;
}
