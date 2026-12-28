/**
 * Pure formatting, icon, timer, and alert-routing helpers for
 * `custom:kraut-control-overview-card`.
 */

import {
  formatCompactDecimal,
  formatDecimal,
  formatPercent,
  isGermanLang,
} from "../../shared/format.ts";
import type { RunTone } from "../../shared/phases.ts";
import {
  formatRemainingCountdown,
  resolveStatusTimerMeta,
  type StatusLocaleStrings,
} from "../../shared/status.ts";
import type {
  NumberBand,
  OverviewAlertItem,
  OverviewMetricStatus,
  OverviewMetricsPayload,
  OverviewTimerItem,
  OverviewTimerKind,
} from "../../types.ts";

export type OverviewMetricKey = keyof OverviewMetricsPayload;

export interface OverviewCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  navigation_path?: string;
  field_guide_path?: string | null;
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

const _DEFAULT_DASHBOARD_PREFIX = "/kraut-control/";
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject whitespace, backslashes, and C0/DEL/C1 control chars in navigation paths
const _UNSAFE_NAV_CHAR_RE = /[\s\\\u0000-\u001f\u007f-\u009f]/;
const _POLLABLE_CAMERA_ENTITY_RE = /^camera\.[a-z0-9_]+$/i;

function _percentUnit(lang: string | null | undefined): string {
  return isGermanLang(lang) ? "\u00a0%" : "%";
}

function _isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

// Mirror `navigateToLovelacePath` guards so unsafe alert/config paths fail closed
// and fall back to entity `more-info` instead of rendering a dead navigation button.
function _sanitizeNavPath(raw: string | null | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _UNSAFE_NAV_CHAR_RE.test(trimmed) ||
    _URI_SCHEME_RE.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

/** Return the semantic MDI icon for a read-only operating mode pill. */
export function operatingModeIcon(mode: string | null | undefined): string {
  const normalized = typeof mode === "string" ? mode.trim().toLowerCase() : "";
  switch (normalized) {
    case "autopilot":
      return "mdi:robot-outline";
    case "manual":
      return "mdi:tune-variant";
    case "advisor":
      return "mdi:eye-outline";
    default:
      return "mdi:power-standby";
  }
}

/** Return the accessible shape+color MDI status icon for a climate KPI tile. */
export function overviewMetricStatusIcon(
  status: OverviewMetricStatus | null | undefined,
): string | null {
  const normalized = typeof status === "string" ? status.trim().toLowerCase() : "";
  switch (normalized) {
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
export function overviewStabilityIcon(tone: RunTone | null | undefined): string {
  const normalized = typeof tone === "string" ? tone.trim().toLowerCase() : "";
  switch (normalized) {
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

/** Format a live climate KPI reading (`25.4 °C`, `54.0%`, `1.25 kPa`). */
export function formatOverviewMetricValue(
  metric: OverviewMetricKey,
  value: number | null | undefined,
  lang: string | null | undefined,
): string {
  if (!_isFiniteNumber(value)) return "—";
  switch (metric) {
    case "temp":
      return `${formatDecimal(value, 1, lang)} °C`;
    case "rh":
      return formatPercent(value, 1, lang);
    case "vpd":
      return `${formatDecimal(value, 2, lang)} kPa`;
    default:
      return "—";
  }
}

/** Split a target band into numeric range + unit so narrow 360px tiles can omit duplicate units. */
export function formatOverviewTargetBandParts(
  metric: OverviewMetricKey,
  band: NumberBand | null | undefined,
  lang: string | null | undefined,
): OverviewTargetBandParts | null {
  if (!Array.isArray(band) || !_isFiniteNumber(band[0]) || !_isFiniteNumber(band[1])) {
    return null;
  }
  // Match backend `_finite_band` ordering so inverted tuples never render as `26–22`.
  const lo = Math.min(band[0], band[1]);
  const hi = Math.max(band[0], band[1]);
  switch (metric) {
    case "temp":
      return {
        range: `${formatCompactDecimal(lo, 1, lang)}–${formatCompactDecimal(hi, 1, lang)}`,
        unit: " °C",
      };
    case "rh":
      return {
        range: `${formatCompactDecimal(lo, 1, lang)}–${formatCompactDecimal(hi, 1, lang)}`,
        unit: _percentUnit(lang),
      };
    case "vpd":
      return {
        range: `${formatDecimal(lo, 2, lang)}–${formatDecimal(hi, 2, lang)}`,
        unit: " kPa",
      };
    default:
      return null;
  }
}

/** Format a compact curing jar RH range (`60–65%` EN / `60–65 %` DE, or single `61%`). */
export function formatOverviewCuringRange(
  minRh: number | null | undefined,
  maxRh: number | null | undefined,
  lang: string | null | undefined,
): string | null {
  if (!_isFiniteNumber(minRh)) return null;
  const hasMax = _isFiniteNumber(maxRh);
  const lo = hasMax ? Math.min(minRh, maxRh) : minRh;
  const hi = hasMax ? Math.max(minRh, maxRh) : minRh;
  const loRound = Math.round(lo);
  const hiRound = Math.round(hi);
  if (loRound === hiRound) {
    return formatPercent(loRound, 0, lang);
  }
  return `${formatDecimal(loRound, 0, lang)}–${formatDecimal(hiRound, 0, lang)}${_percentUnit(lang)}`;
}

/** Format climate stability percentage with 1 decimal (`95.2%` EN / `95,2 %` DE). */
export function formatOverviewStabilityPct(
  value: number | null | undefined,
  lang: string | null | undefined,
): string {
  if (!_isFiniteNumber(value)) return "—";
  return formatPercent(value, 1, lang);
}

/** Format drying equilibrium hours compactly (`14` or `14.5`). */
export function formatOverviewHours(
  hours: number | null | undefined,
  lang: string | null | undefined,
): string {
  // Clamp negative/non-finite elapsed hours to "0" to match backend equilibrium display rules.
  if (!_isFiniteNumber(hours) || hours <= 0) return "0";
  return formatCompactDecimal(hours, 1, lang);
}

/** Resolve active countdown timer chips from WS payload timestamps. */
export function resolveOverviewTimers(
  timers: readonly OverviewTimerItem[] | null | undefined,
  nowMs: number,
  statusLabels: StatusLocaleStrings,
): ResolvedOverviewTimer[] {
  if (!Array.isArray(timers) || timers.length === 0 || !_isFiniteNumber(nowMs)) {
    return [];
  }
  const out: ResolvedOverviewTimer[] = [];
  for (const timer of timers) {
    if (!timer || typeof timer.kind !== "string" || typeof timer.ends_at_utc !== "string") {
      continue;
    }
    const kind = timer.kind.trim();
    const endsAtIso = timer.ends_at_utc.trim();
    if (!kind || !endsAtIso) continue;
    const endsAtMs = Date.parse(endsAtIso);
    const remainingLabel = formatRemainingCountdown(endsAtMs, nowMs, statusLabels)?.trim();
    if (!remainingLabel) continue;
    const typedKind = kind as OverviewTimerKind;
    const meta = resolveStatusTimerMeta(typedKind, statusLabels);
    const label = meta.label.trim();
    if (!label) continue;
    const rawEntityId = typeof timer.entity_id === "string" ? timer.entity_id.trim() : "";
    const entityId = rawEntityId || (timer.entity_id === undefined ? undefined : null);
    out.push({
      kind: typedKind,
      icon: meta.icon,
      label,
      remainingLabel,
      entityId,
    });
  }
  return out;
}

/**
 * Resolve an alert's navigation path so custom strategy dashboards (relative `configNavPath`)
 * stay inside the active dashboard instead of jumping to `/kraut-control/...`.
 */
export function resolveOverviewAlertNavPath(
  alert: OverviewAlertItem,
  configNavPath: string | null | undefined,
): string | undefined {
  if (!alert) return undefined;
  const cleanCfg = _sanitizeNavPath(configNavPath);
  const relCfg =
    cleanCfg && !cleanCfg.startsWith("/") ? cleanCfg.split(/[?#]/, 1)[0].replace(/\/+$/, "") : "";
  const isRelativeDashboard = Boolean(relCfg);
  if (isRelativeDashboard) {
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
        break;
    }
  }
  const rawNav = _sanitizeNavPath(alert.navigation_path);
  if (rawNav) {
    if (isRelativeDashboard && rawNav.startsWith(_DEFAULT_DASHBOARD_PREFIX)) {
      return _sanitizeNavPath(rawNav.slice(_DEFAULT_DASHBOARD_PREFIX.length).replace(/^\/+/, ""));
    }
    return rawNav;
  }
  return undefined;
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
  // Fail closed unless dark guard is explicitly false and entity belongs to the `camera.` domain.
  if (isDarkGuarded !== false || typeof cameraEntityId !== "string") return false;
  return _POLLABLE_CAMERA_ENTITY_RE.test(cameraEntityId.trim());
}
