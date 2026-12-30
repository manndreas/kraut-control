/**
 * Shared controller-status presentation, priority-badge formatting, countdown
 * formatting, and climate-context chip resolvers used by both Status and
 * Overview cards.
 */

import type { StatusCardI18nKey } from "../generated/i18n/status_card.ts";
import type {
  ClimateConflictKind,
  OverviewAlertKind,
  OverviewAlertSeverity,
  OverviewTimerKind,
} from "../types.ts";

export type StatusTone = "green" | "blue" | "amber" | "orange" | "red" | "cyan" | "grey";

export interface StatusPresentation {
  tone: StatusTone;
  icon: string;
}

// Alias the generated WS schema union so timer kinds stay single-sourced across Status and Overview.
export type StatusTimerKind = OverviewTimerKind;

export type StatusLocaleStrings = Readonly<Record<StatusCardI18nKey, string>> & {
  readonly fallback_actuator?: string;
};

export interface ResolvedClimateConflict {
  kind: string;
  icon: string;
  label: string;
  detail: string;
}

export interface ResolvedLimitedSettingsChip {
  isWarning: boolean;
  icon: string;
  label: string;
  detail: string;
  count: number;
}

export interface ResolvedActionHintChip {
  code: string;
  isWarning: boolean;
  icon: string;
  label: string;
  moreLabel: string | null;
  detail: string;
  count: number;
}

type KnownActionHintCode =
  | "open_window_cool"
  | "open_window_dry"
  | "close_window_heat"
  | "refill_or_empty_appliance"
  | "check_filter"
  | "raise_light"
  | "water_manually"
  | "open_tent_door_brief"
  | "prepare_heat_wave";

// Keep null-prototype frozen lookup tables so untrusted WS/attribute keys cannot hit Object.prototype.
const _ACTION_HINT_ICONS: Readonly<Record<KnownActionHintCode, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<KnownActionHintCode, string>, {
    open_window_cool: "mdi:window-open-variant",
    open_window_dry: "mdi:window-open-variant",
    close_window_heat: "mdi:window-closed-variant",
    refill_or_empty_appliance: "mdi:cup-off-outline",
    check_filter: "mdi:air-filter",
    raise_light: "mdi:arrow-up-bold-box-outline",
    water_manually: "mdi:watering-can-outline",
    open_tent_door_brief: "mdi:door-open",
    prepare_heat_wave: "mdi:weather-sunny-alert",
  } as const satisfies Readonly<Record<KnownActionHintCode, string>>),
);

const _CONFLICT_ICONS: Readonly<Record<ClimateConflictKind, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<ClimateConflictKind, string>, {
    cooling_vs_humidifying: "mdi:scale-balance",
    heating_vs_dehumidifying: "mdi:scale-balance",
    dehumidifying_heat_trap: "mdi:thermometer-alert",
    drying_vs_hot_intake: "mdi:scale-balance",
    shared_lung_room_priority: "mdi:home-switch-outline",
  } as const satisfies Readonly<Record<ClimateConflictKind, string>>),
);

function _lookupOwnLabel(labels: StatusLocaleStrings, key: string): string {
  const dict = labels as Readonly<Record<string, unknown>>;
  if (!Object.hasOwn(dict, key)) return "";
  const val = dict[key];
  return typeof val === "string" ? val : "";
}

// Reject null, booleans, and blank strings that JS Number() would silently coerce to 0 or 1.
function _parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Resolve localized label, detail tooltip, and icon for a discrete `climate_conflict` key. */
export function resolveClimateConflictChip(
  rawConflict: unknown,
  labels: StatusLocaleStrings,
  fallbackLabel?: unknown,
  fallbackDetail?: unknown,
): ResolvedClimateConflict | null {
  if (typeof rawConflict !== "string") return null;
  const kind = rawConflict.trim();
  if (!kind) return null;
  const label =
    _lookupOwnLabel(labels, `conflict_${kind}`) ||
    (typeof fallbackLabel === "string" && fallbackLabel.trim() ? fallbackLabel.trim() : kind);
  const detail =
    _lookupOwnLabel(labels, `conflict_${kind}_detail`) ||
    (typeof fallbackDetail === "string" && fallbackDetail.trim() ? fallbackDetail.trim() : "");
  const icon = Object.hasOwn(_CONFLICT_ICONS, kind)
    ? _CONFLICT_ICONS[kind as ClimateConflictKind]
    : "mdi:scale-balance";
  return {
    kind,
    icon,
    label,
    detail,
  };
}

/** Resolve localized summary chip for relevant user-limited actuators. */
export function resolveLimitedSettingsChip(
  rawLimited: unknown,
  labels: StatusLocaleStrings,
): ResolvedLimitedSettingsChip | null {
  if (!Array.isArray(rawLimited) || rawLimited.length === 0) return null;
  const relevantItems: Array<{
    roleLabel: string;
    kind: string;
    unconstrained: number;
    applied: number;
    safetyPurgeCapped: boolean;
  }> = [];

  for (const entry of rawLimited) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    // Status sensor exposes all active limits with explicit `relevant`; overview WS pre-filters.
    if (rec.relevant === false) continue;
    const kind = typeof rec.kind === "string" ? rec.kind.trim() : "";
    const unconstrained = _parseFiniteNumber(rec.unconstrained_pct);
    const applied = _parseFiniteNumber(rec.applied_pct);
    if (!kind || unconstrained === null || applied === null) continue;
    const roleLabel =
      (typeof rec.role_label === "string" && rec.role_label.trim()) ||
      (typeof rec.role === "string" && rec.role.trim()) ||
      labels.fallback_actuator?.trim() ||
      "Actuator";
    relevantItems.push({
      roleLabel,
      kind,
      unconstrained,
      applied,
      safetyPurgeCapped: rec.safety_purge_capped === true,
    });
  }

  if (relevantItems.length === 0) return null;
  const isWarning = relevantItems.some((item) => item.safetyPurgeCapped);
  const label = isWarning ? labels.limited_safety_purge : labels.limited_by_settings;
  const detailParts = relevantItems.map((item) => {
    const kindLabel = _lookupOwnLabel(labels, `limited_kind_${item.kind}`) || item.kind;
    // Use a replacer callback so device names containing `$&` or `$1` are inserted literally.
    const base = labels.limited_item_detail
      .replace("{role}", () => item.roleLabel)
      .replace("{applied}", String(Math.round(item.applied)))
      .replace("{target}", String(Math.round(item.unconstrained)));
    return `${base} · ${kindLabel}`;
  });
  return {
    isWarning,
    icon: isWarning ? "mdi:alert-circle-outline" : "mdi:tune-variant",
    label,
    detail: detailParts.join(" · "),
    count: relevantItems.length,
  };
}

/** Resolve compact top-1 (+N) live action hint chip from status attributes or overview WS. */
export function resolveActionHintChip(
  rawHints: unknown,
  labels: StatusLocaleStrings,
): ResolvedActionHintChip | null {
  if (!Array.isArray(rawHints) || rawHints.length === 0) return null;
  const parsed: Array<{
    code: string;
    isWarning: boolean;
    title: string;
    detail: string;
  }> = [];

  for (const entry of rawHints) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const code = typeof rec.code === "string" ? rec.code.trim() : "";
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    if (!code || !title) continue;
    const isWarning = rec.severity === "warning";
    const detail = typeof rec.detail === "string" ? rec.detail.trim() : "";
    parsed.push({ code, isWarning, title, detail });
  }

  if (parsed.length === 0) return null;
  const top = parsed[0];
  const extraCount = parsed.length - 1;
  const moreLabel =
    extraCount > 0 ? labels.action_hint_more.replace("{count}", String(extraCount)) : null;
  const extraTitles = parsed.slice(1).map((item) => item.title);
  const detailParts: string[] = [];
  if (top.detail) detailParts.push(top.detail);
  if (extraTitles.length > 0) {
    detailParts.push(extraTitles.join(" · "));
  }
  const icon = Object.hasOwn(_ACTION_HINT_ICONS, top.code)
    ? _ACTION_HINT_ICONS[top.code as KnownActionHintCode]
    : "mdi:lightbulb-on-outline";
  return {
    code: top.code,
    isWarning: top.isWarning,
    icon,
    label: top.title,
    moreLabel,
    detail: detailParts.join(" · "),
    count: parsed.length,
  };
}

/** Map every `ControllerStatus` and `LungRoomStatus` value to its semantic accent tone and MDI icon. */
export function resolveStatusPresentation(state: string | null | undefined): StatusPresentation {
  switch (state) {
    case "optimal":
    case "idle":
      return { tone: "green", icon: "mdi:check-circle-outline" };
    case "cooling_passive":
    case "ventilation_boost":
      return { tone: "blue", icon: "mdi:fan" };
    case "cooling_active":
    case "cooling":
      return { tone: "blue", icon: "mdi:snowflake" };
    case "heating":
      return { tone: "blue", icon: "mdi:fire" };
    case "humidifying":
      return { tone: "blue", icon: "mdi:water-plus" };
    case "dehumidifying":
      return { tone: "blue", icon: "mdi:water-minus" };
    case "pre_dark_purge":
      return { tone: "blue", icon: "mdi:weather-sunset-down" };
    case "ventilation_throttled":
      return { tone: "amber", icon: "mdi:fan-minus" };
    case "mold_guard":
      return { tone: "orange", icon: "mdi:water-alert-outline" };
    case "out_of_range":
      return { tone: "amber", icon: "mdi:alert-outline" };
    case "paused_door_open":
      return { tone: "amber", icon: "mdi:door-open" };
    case "paused_window_open":
      return { tone: "amber", icon: "mdi:window-open-variant" };
    case "paused_maintenance":
      return { tone: "amber", icon: "mdi:pause-circle-outline" };
    case "inspection_light":
      return { tone: "amber", icon: "mdi:flashlight" };
    case "manual_override":
      return { tone: "orange", icon: "mdi:hand-back-left-outline" };
    case "emergency_fire_shutdown":
      return { tone: "red", icon: "mdi:fire-alert" };
    case "emergency_leak_lockout":
      return { tone: "red", icon: "mdi:water-alert" };
    case "emergency_thermal_cutoff":
      return { tone: "red", icon: "mdi:thermometer-alert" };
    case "fault_empty_tank":
      return { tone: "red", icon: "mdi:cup-off-outline" };
    case "advisor_observing":
      return { tone: "cyan", icon: "mdi:eye-outline" };
    default:
      return { tone: "grey", icon: "mdi:power-standby" };
  }
}

/** Return true when `subtitle` merely repeats `title` (ignoring case/punctuation). */
export function isRedundantSubtitle(title: string, subtitle: string): boolean {
  const norm = (s: string): string =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const a = norm(title);
  const b = norm(subtitle);
  return Boolean(a && b && a === b);
}

/** Normalize raw `active_priority` attribute (e.g. `P2_CLIMATE` or `P2`) to `P0`..`P4`. */
export function formatPriorityBadge(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = /^P([0-4])(?:$|_)/i.exec(raw.trim());
  return match ? `P${match[1]}` : null;
}

const _CALM_TONES = new Set<StatusTone>(["green", "blue", "cyan", "grey"]);

interface AlertMeta {
  readonly severity: OverviewAlertSeverity;
  readonly icon: string;
}

const _ALERT_META: Readonly<Record<OverviewAlertKind, AlertMeta>> = Object.freeze(
  Object.assign(Object.create(null) as Record<OverviewAlertKind, AlertMeta>, {
    fire_shutdown: Object.freeze({
      severity: "error",
      icon: "mdi:fire-alert",
    }),
    dark_period_light_leak: Object.freeze({
      severity: "error",
      icon: "mdi:lightbulb-alert-outline",
    }),
    device_fault: Object.freeze({ severity: "error", icon: "mdi:alert-circle-outline" }),
    condensation_risk: Object.freeze({ severity: "error", icon: "mdi:water-alert-outline" }),
    lung_room_mold_risk: Object.freeze({ severity: "error", icon: "mdi:home-alert-outline" }),
    irrigation_lockout: Object.freeze({ severity: "error", icon: "mdi:water-off-outline" }),
    leak_sensor_unavailable: Object.freeze({ severity: "warning", icon: "mdi:pipe-disconnected" }),
    reservoir_nutrient_drift: Object.freeze({ severity: "warning", icon: "mdi:flask-outline" }),
    curing_burp_needed: Object.freeze({ severity: "warning", icon: "mdi:bottle-tonic-outline" }),
    carbon_filter_replace: Object.freeze({ severity: "warning", icon: "mdi:air-filter" }),
    sensor_degraded: Object.freeze({ severity: "warning", icon: "mdi:thermometer-alert" }),
  } as const satisfies Readonly<Record<OverviewAlertKind, AlertMeta>>),
);

interface TimerMetaSpec {
  readonly icon: string;
  readonly labelKey: StatusCardI18nKey;
}

const _TIMER_META: Readonly<Record<StatusTimerKind, TimerMetaSpec>> = Object.freeze(
  Object.assign(Object.create(null) as Record<StatusTimerKind, TimerMetaSpec>, {
    maintenance_pause: Object.freeze({
      icon: "mdi:pause-circle-outline",
      labelKey: "timer_maintenance_pause",
    }),
    manual_hold: Object.freeze({
      icon: "mdi:hand-back-left-outline",
      labelKey: "timer_manual_hold",
    }),
    inspection_light: Object.freeze({
      icon: "mdi:flashlight",
      labelKey: "timer_inspection_light",
    }),
  } as const satisfies Readonly<Record<StatusTimerKind, TimerMetaSpec>>),
);

/** Return default severity and MDI icon for a known KrautControl problem alert kind. */
export function resolveAlertMeta(kind: OverviewAlertKind | undefined): {
  severity: OverviewAlertSeverity;
  icon: string;
} {
  if (typeof kind === "string" && Object.hasOwn(_ALERT_META, kind)) {
    const meta = _ALERT_META[kind];
    return { severity: meta.severity, icon: meta.icon };
  }
  return { severity: "warning", icon: "mdi:alert-outline" };
}

/** Escalate the outer status/overview card accent bar when higher-severity alerts are active. */
export function escalateStatusTone<T extends { severity: OverviewAlertSeverity }>(
  baseTone: StatusTone,
  alerts: readonly T[] | undefined,
): StatusTone {
  if (!alerts || alerts.length === 0) return baseTone;
  if (alerts.some((a) => a.severity === "error")) {
    return "red";
  }
  if (alerts.some((a) => a.severity === "warning") && _CALM_TONES.has(baseTone)) {
    return "amber";
  }
  return baseTone;
}

/** Resolve icon and localized label for an active pause/hold/inspection timer kind. */
export function resolveStatusTimerMeta(
  kind: StatusTimerKind,
  labels: StatusLocaleStrings,
): { icon: string; label: string } {
  if (typeof kind === "string" && Object.hasOwn(_TIMER_META, kind)) {
    const spec = _TIMER_META[kind];
    return { icon: spec.icon, label: labels[spec.labelKey] };
  }
  const fallbackLabel = typeof kind === "string" ? kind.trim() : "";
  return { icon: "mdi:timer-outline", label: fallbackLabel };
}

export interface ResolveStatusSubtitleOptions {
  state: string;
  title: string;
  reason?: string | null;
  advisorRecommendation?: string | null;
  manualOverrideNames?: readonly string[] | null;
  labels: StatusLocaleStrings;
  fallbackUnavailable?: boolean;
}

/**
 * Resolve the primary status subtitle line with priority:
 * `advisor_observing` recommendation -> `manual_override` held device names ->
 * non-redundant `status_reason` -> optional unavailable detail.
 */
export function resolveStatusSubtitle(opts: ResolveStatusSubtitleOptions): string {
  const { state, title, labels } = opts;
  let primary = "";
  if (state === "advisor_observing") {
    primary = String(opts.advisorRecommendation ?? "").trim();
  }
  if (!primary && state === "manual_override") {
    const names = (opts.manualOverrideNames ?? [])
      .map((v) => String(v ?? "").trim())
      .filter(Boolean);
    if (names.length > 0) {
      primary = `${labels.held_prefix} ${names.join(", ")}`;
    }
  }
  if (!primary) {
    primary = String(opts.reason ?? "").trim();
  }
  if (primary && isRedundantSubtitle(title, primary)) {
    primary = "";
  }
  if (!primary && opts.fallbackUnavailable && (state === "unavailable" || state === "unknown")) {
    primary = labels.unavailable_detail;
  }
  return primary;
}

/** Format a future timestamp delta into concise localized remaining time (`< 1 min`, `14 min left`, `1 h 15 min left`). */
export function formatRemainingCountdown(
  endsAtMs: number,
  nowMs: number,
  labels: StatusLocaleStrings,
): string | null {
  if (typeof endsAtMs !== "number" || typeof nowMs !== "number") return null;
  const diffMs = endsAtMs - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
  if (diffMs < 60_000) return labels.less_than_minute;

  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) {
    return labels.remaining_min.replace("{min}", String(totalMinutes));
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (mins === 0) {
    return labels.remaining_hr.replace("{hr}", String(hours));
  }
  return labels.remaining_hr_min.replace("{hr}", String(hours)).replace("{min}", String(mins));
}
