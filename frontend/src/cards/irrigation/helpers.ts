/**
 * Pure geometry, formatting, status, and timer helpers for
 * `custom:kraut-control-irrigation-card`.
 */

import type { IrrigationCardI18nKey } from "../../generated/i18n/irrigation_card.ts";
import {
  formatCompactDecimal,
  formatDecimal,
  formatDuration,
  formatRelativeAge,
  formatRemainingFromIso,
  isGermanLang,
} from "../../shared/format.ts";
import type { IrrigationSeverity, IrrigationZonePayload, NumberBand } from "../../types.ts";

export { formatDecimal };

export type IrrigationVwcStatus = "in_band" | "dry" | "wet" | "unavailable" | "none";

export interface IrrigationCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  suppress_redundant_alerts?: boolean;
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

type KnownIrrigationZoneStatus =
  | "idle"
  | "pulsing"
  | "soaking"
  | "manual_pulse"
  | "dark_window_blocked"
  | "leak_sensor_unavailable"
  | "sensor_unavailable"
  | "locked_leak"
  | "locked_empty_reservoir"
  | "locked_daily_cap"
  | "locked_pulse_watchdog"
  | "locked_no_moisture_response"
  | "standby";

const _VWC_PAD_PCT = 20;
const _VWC_LIVE_MARGIN_PCT = 3;
const _MIN_BAND_WIDTH_PCT = 2;
const _DEFAULT_BOUNDARY_GRACE_MS = 2000;
const _MS_PER_DAY = 86_400_000;

// Null-prototype frozen map prevents untrusted WS status keys from resolving Object.prototype.
const _ZONE_STATUS_ICONS: Readonly<Record<KnownIrrigationZoneStatus, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<KnownIrrigationZoneStatus, string>, {
    idle: "mdi:check-circle-outline",
    pulsing: "mdi:water",
    manual_pulse: "mdi:water",
    soaking: "mdi:timer-sand",
    dark_window_blocked: "mdi:weather-night",
    leak_sensor_unavailable: "mdi:water-alert-outline",
    sensor_unavailable: "mdi:water-alert-outline",
    locked_leak: "mdi:pipe-leak",
    locked_empty_reservoir: "mdi:cup-off-outline",
    locked_daily_cap: "mdi:timer-alert-outline",
    locked_pulse_watchdog: "mdi:alert-octagon-outline",
    locked_no_moisture_response: "mdi:water-remove-outline",
    standby: "mdi:pause-circle-outline",
  } as const satisfies Readonly<Record<KnownIrrigationZoneStatus, string>>),
);

const _NON_SCHEDULABLE_STATUSES: ReadonlySet<string> = new Set([
  "standby",
  "pulsing",
  "manual_pulse",
  "soaking",
  "leak_sensor_unavailable",
  "sensor_unavailable",
]);

// Clamp to `[0, 100]` and normalize `-0` to `+0` so gauge geometry never emits negative zeros.
function _clamp0100(val: number): number {
  if (val <= 0) return 0;
  if (val >= 100) return 100;
  return val;
}

function _normalizeStatus(status: unknown): string {
  return typeof status === "string" ? status.trim() : "";
}

function _isLockedStatus(normalizedStatus: string): boolean {
  return normalizedStatus.startsWith("locked_");
}

function _parseIsoEntry(iso: string | null | undefined): { iso: string; ms: number } | null {
  if (typeof iso !== "string") return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? { iso: trimmed, ms } : null;
}

function _activeDeadlineEntry(zone: IrrigationZonePayload): { iso: string; ms: number } | null {
  if (zone.is_pulsing) return _parseIsoEntry(zone.pulse_ends_at_iso);
  if (zone.is_soaking) return _parseIsoEntry(zone.soak_until_iso);
  return null;
}

function _hasRemainingBudget(zone: IrrigationZonePayload): boolean {
  return (
    Number.isFinite(zone.daily_max_s) &&
    Number.isFinite(zone.daily_runtime_s) &&
    zone.daily_max_s > 0 &&
    zone.daily_runtime_s < zone.daily_max_s
  );
}

function _isDailyCapReached(zone: IrrigationZonePayload): boolean {
  if (!Number.isFinite(zone.daily_max_s)) return false;
  if (zone.daily_max_s <= 0) return true;
  return Number.isFinite(zone.daily_runtime_s) && zone.daily_runtime_s >= zone.daily_max_s;
}

/**
 * Compute dynamically padded horizontal VWC Bullet-Gauge geometry (`±20%` around
 * the active phase/substrate target band, clamped to `0–100%`).
 */
export function computeVwcGauge(
  vwcPct: number | null,
  targetBand: NumberBand | null | undefined,
  isUnavailable = false,
): VwcGaugeGeometry | null {
  if (!targetBand) return null;
  const rawLow = targetBand[0];
  const rawHigh = targetBand[1];
  if (!Number.isFinite(rawLow) || !Number.isFinite(rawHigh) || rawHigh < rawLow) {
    return null;
  }

  const low = _clamp0100(rawLow);
  const high = Math.max(low, _clamp0100(rawHigh));

  const liveVwc =
    !isUnavailable && typeof vwcPct === "number" && Number.isFinite(vwcPct) ? vwcPct : null;
  let scaleMin = _clamp0100(low - _VWC_PAD_PCT);
  let scaleMax = _clamp0100(high + _VWC_PAD_PCT);

  if (liveVwc !== null) {
    scaleMin = _clamp0100(Math.min(scaleMin, liveVwc - _VWC_LIVE_MARGIN_PCT));
    scaleMax = _clamp0100(Math.max(scaleMax, liveVwc + _VWC_LIVE_MARGIN_PCT));
  }

  const span = Math.max(1, scaleMax - scaleMin);
  const pctOf = (val: number): number => _clamp0100(((val - scaleMin) / span) * 100);

  const lowPct = pctOf(low);
  const highPct = pctOf(high);
  // Keep a visible minimum band width without allowing `lowPct + widthPct` to overflow 100%.
  const widthPct = Math.min(100 - lowPct, Math.max(_MIN_BAND_WIDTH_PCT, highPct - lowPct));
  const needlePct = liveVwc !== null ? pctOf(liveVwc) : null;

  let status: IrrigationVwcStatus;
  if (liveVwc === null) {
    status = "unavailable";
  } else if (liveVwc < low) {
    status = "dry";
  } else if (liveVwc > high) {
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
  const norm = _normalizeStatus(status);
  const locked = _isLockedStatus(norm);
  if (!locked) {
    if (actuatorUnavailable) return "mdi:pump-off";
    if (actuatorExcluded) return "mdi:pause-circle-outline";
  }
  if (Object.hasOwn(_ZONE_STATUS_ICONS, norm)) {
    return _ZONE_STATUS_ICONS[norm as KnownIrrigationZoneStatus];
  }
  // Fail closed on unknown future `locked_*` statuses instead of showing an ok checkmark.
  return locked ? "mdi:lock-alert-outline" : "mdi:check-circle-outline";
}

/** Map backend severity + status + actuator health to a semantic UI tone. */
export function zoneStatusTone(
  severity: IrrigationSeverity,
  status: string,
  actuatorUnavailable = false,
  actuatorExcluded = false,
): ZoneTone {
  const norm = _normalizeStatus(status);
  if (severity === "error" || _isLockedStatus(norm)) return "error";
  if (
    severity === "warning" ||
    norm === "leak_sensor_unavailable" ||
    norm === "sensor_unavailable" ||
    actuatorUnavailable ||
    actuatorExcluded
  ) {
    return "warn";
  }
  if (severity === "active" || norm === "pulsing" || norm === "manual_pulse") return "active";
  if (norm === "dark_window_blocked" || norm === "standby") return "muted";
  if (norm === "soaking" || severity === "info") return "info";
  return "ok";
}

/** Format watering durations cleanly (`6 s`, `35 s`, `180 s`, `30m 40s` / `30 Min. 40 s` for >= 5m). */
export function formatSecondsShort(seconds: number, lang?: string | null): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  // Round before the 5-minute threshold so 299.5–299.9 s rolls over to `5m` instead of `300 s`.
  const rounded = Math.round(safe);
  if (rounded >= 300) {
    return formatDuration(rounded, lang, { style: "compact", includeSeconds: true });
  }
  if (safe < 10) {
    return `${formatCompactDecimal(safe, 1, lang)} s`;
  }
  return `${rounded} s`;
}

/** Format remaining countdown until an ISO deadline (localized for EN/DE). */
export function formatRemainingCountdown(
  targetIso: string | null | undefined,
  nowMs: number,
  lang?: string | null,
): string | null {
  return formatRemainingFromIso(targetIso, nowMs, lang, {
    style: "compact",
    includeSeconds: true,
  });
}

/**
 * Format an interval-schedule forecast without frozen per-second ticks:
 * returns `"soon"` (< 60s), localized `Xh Ym` / `Xm`, or `null` when due/past.
 */
export function formatIntervalRemaining(
  targetIso: string | null | undefined,
  nowMs: number,
  lang?: string | null,
): "soon" | string | null {
  return formatRemainingFromIso(targetIso, nowMs, lang, {
    style: "compact",
    lessThanMinuteLabel: "soon",
  });
}

/** Format an ISO past timestamp as a concise localized relative age string. */
export function formatRelativePast(
  iso: string | null | undefined,
  nowMs: number,
  labels: Readonly<Record<IrrigationCardI18nKey, string>>,
): string | null {
  return formatRelativeAge(iso, nowMs, {
    justNow: labels.ago_just_now,
    minutes: labels.ago_minutes,
    hours: labels.ago_hours,
    hoursMinutes: labels.ago_hours_minutes,
    days: labels.ago_days,
  });
}

/** Capitalize German lockout reasons cleanly after `Sicherheitssperre:`. */
export function formatLockoutReason(
  reason: string | null | undefined,
  lang?: string | null,
): string {
  const clean = typeof reason === "string" ? reason.trim() : "";
  if (!clean) return "";
  if (isGermanLang(lang)) {
    const first = Array.from(clean)[0];
    return first.toLocaleUpperCase("de-DE") + clean.slice(first.length);
  }
  return clean;
}

/** Return backend-computed bounded manual pulse seconds respecting daily budget & watchdog caps. */
export function effectivePulseSeconds(zone: IrrigationZonePayload): number {
  return Number.isFinite(zone.effective_pulse_seconds) && zone.effective_pulse_seconds > 0
    ? zone.effective_pulse_seconds
    : 0;
}

/** Return backend-computed next scheduled interval timestamp ISO for active interval-mode zones. */
export function nextIntervalTargetIso(
  zone: IrrigationZonePayload,
  operatingMode?: string,
): string | null {
  const status = _normalizeStatus(zone.status);
  if (
    zone.mode !== "interval" ||
    operatingMode === "advisor" ||
    operatingMode === "standby" ||
    zone.is_locked ||
    _isLockedStatus(status) ||
    zone.is_pulsing ||
    zone.is_soaking ||
    zone.leak_detected ||
    zone.leak_sensor_unavailable ||
    zone.reservoir_empty ||
    zone.actuator_unavailable ||
    zone.actuator_excluded ||
    _NON_SCHEDULABLE_STATUSES.has(status) ||
    !_hasRemainingBudget(zone) ||
    effectivePulseSeconds(zone) <= 0
  ) {
    return null;
  }
  return _parseIsoEntry(zone.next_interval_at_iso)?.iso ?? null;
}

/** Classify daily runtime budget progress into semantic tone. */
export function dailyBudgetTone(pct: number, dailyMaxS?: number): "ok" | "warn" | "error" {
  if (dailyMaxS !== undefined && (!Number.isFinite(dailyMaxS) || dailyMaxS <= 0)) {
    return "error";
  }
  if (pct >= 100) return "error";
  if (pct >= 80) return "warn";
  return "ok";
}

/** Return the active deadline ISO for a pulsing or soaking zone, if present. */
export function activeZoneDeadlineIso(zone: IrrigationZonePayload): string | null {
  return _activeDeadlineEntry(zone)?.iso ?? null;
}

/** Return true if any zone has an unexpired active pulse or soak countdown timer. */
export function hasActiveIrrigationTimer(
  zones: readonly IrrigationZonePayload[],
  nowMs?: number,
): boolean {
  if (nowMs !== undefined && !Number.isFinite(nowMs)) return false;
  return zones.some((z) => {
    const deadline = _activeDeadlineEntry(z);
    if (!deadline) return false;
    return nowMs === undefined || deadline.ms > nowMs;
  });
}

/** Return the earliest expired pulse/soak deadline key needing a boundary refresh, if any. */
export function expiredActiveTimerKey(
  zones: readonly IrrigationZonePayload[],
  nowMs: number,
  graceMs = _DEFAULT_BOUNDARY_GRACE_MS,
): string | null {
  if (!Number.isFinite(nowMs)) return null;
  const safeGraceMs = Number.isFinite(graceMs) ? Math.max(0, graceMs) : _DEFAULT_BOUNDARY_GRACE_MS;
  let earliestEndMs = Number.POSITIVE_INFINITY;
  let earliestKey: string | null = null;
  for (const z of zones) {
    const deadline = _activeDeadlineEntry(z);
    if (!deadline) continue;
    if (nowMs >= deadline.ms + safeGraceMs && deadline.ms < earliestEndMs) {
      earliestEndMs = deadline.ms;
      earliestKey = `${z.zone_id}:${deadline.iso}`;
    }
  }
  return earliestKey;
}

/** Return true if any idle zone renders a relative past/future timestamp that ages over time. */
export function hasRelativeWateringTimestamp(
  zones: readonly IrrigationZonePayload[],
  nowMs: number,
  operatingMode?: string,
): boolean {
  if (!Number.isFinite(nowMs)) return false;
  return zones.some((z) => {
    if (z.is_pulsing || z.is_soaking) return false;
    const nextIso = nextIntervalTargetIso(z, operatingMode);
    if (nextIso && Date.parse(nextIso) > nowMs) return true;
    const lastEntry = _parseIsoEntry(z.last_watered_iso);
    return lastEntry !== null && nowMs - lastEntry.ms < _MS_PER_DAY;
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
  // P0 live floor leak always precedes lower-tier latched lockouts (matches coordinator/irrigation.py).
  if (zone.leak_detected) return labels.water_now_disabled_leak;
  const status = _normalizeStatus(zone.status);
  if (zone.is_locked || _isLockedStatus(status)) return labels.water_now_disabled_locked;
  if (zone.leak_sensor_unavailable || status === "leak_sensor_unavailable") {
    return labels.water_now_disabled_leak_unavailable;
  }
  if (zone.reservoir_empty) return labels.water_now_disabled_reservoir;
  if (operatingMode === "advisor") return labels.water_now_disabled_advisor;
  if (zone.actuator_unavailable) return labels.water_now_disabled_actuator_unavailable;
  if (zone.actuator_excluded) return labels.water_now_disabled_actuator_excluded;
  if (_isDailyCapReached(zone)) return labels.water_now_disabled_cap;
  return labels.water_now_disabled_unavailable;
}
