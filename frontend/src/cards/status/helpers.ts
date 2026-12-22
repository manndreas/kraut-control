/**
 * Pure presentation, alert-resolution, and timer-countdown helpers for
 * `custom:kraut-control-status-card`.
 */

import type { StatusCardI18nKey } from "../../generated/card_i18n.ts";
import type { HassEntityState } from "../../types.ts";

export type StatusTone = "green" | "blue" | "amber" | "orange" | "red" | "cyan" | "grey";

export interface StatusPresentation {
  tone: StatusTone;
  icon: string;
}

export type StatusAlertSeverity = "error" | "warning" | "info";

export type StatusAlertKind =
  | "dark_period_light_leak"
  | "device_fault"
  | "sensor_degraded"
  | "condensation_risk"
  | "lung_room_mold_risk"
  | "irrigation_lockout"
  | "leak_sensor_unavailable"
  | "reservoir_nutrient_drift"
  | "curing_burp_needed"
  | "carbon_filter_replace";

export interface StatusAlertConfig {
  entity: string;
  kind?: StatusAlertKind;
  severity?: StatusAlertSeverity;
  name?: string;
  context?: string;
  icon?: string;
  detail_attribute?: string;
  navigation_path?: string;
  active_state?: string;
  above?: number;
}

export interface ResolvedStatusAlert {
  entity: string;
  kind?: StatusAlertKind;
  severity: StatusAlertSeverity;
  icon: string;
  title: string;
  detail: string;
  navigationPath?: string;
}

export type StatusTimerKind = "maintenance_pause" | "manual_hold" | "inspection_light";

export interface ResolvedStatusTimer {
  kind: StatusTimerKind;
  icon: string;
  label: string;
  endsAtMs: number;
  remainingLabel: string;
  entity?: string;
}

export interface StatusTimerConfig {
  maintenance_pause_ends_entity?: string;
  manual_hold_ends_entity?: string;
}

export type StatusLocaleStrings = Readonly<Record<StatusCardI18nKey, string>>;

const _RESUMABLE_STATES = new Set([
  "paused_maintenance",
  "paused_door_open",
  "paused_window_open",
  "manual_override",
  "inspection_light",
]);

const _SEVERITY_ORDER: Readonly<Record<StatusAlertSeverity, number>> = {
  error: 0,
  warning: 1,
  info: 2,
};

const _CALM_TONES = new Set<StatusTone>(["green", "blue", "cyan", "grey"]);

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

const _ACTION_HINT_ICONS: Readonly<Record<string, string>> = {
  open_window_cool: "mdi:window-open-variant",
  open_window_dry: "mdi:window-open-variant",
  close_window_heat: "mdi:window-closed-variant",
  refill_or_empty_appliance: "mdi:cup-off-outline",
  check_filter: "mdi:air-filter",
  raise_light: "mdi:arrow-up-bold-box-outline",
  water_manually: "mdi:watering-can-outline",
  open_tent_door_brief: "mdi:door-open",
};

const _CONFLICT_ICONS: Readonly<Record<string, string>> = {
  cooling_vs_humidifying: "mdi:scale-balance",
  heating_vs_dehumidifying: "mdi:scale-balance",
  dehumidifying_heat_trap: "mdi:thermometer-alert",
  drying_vs_hot_intake: "mdi:scale-balance",
  shared_lung_room_priority: "mdi:home-switch-outline",
};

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
  const dict = labels as Readonly<Record<string, string>>;
  const label =
    dict[`conflict_${kind}`] ||
    (typeof fallbackLabel === "string" && fallbackLabel.trim() ? fallbackLabel.trim() : kind);
  const detail =
    dict[`conflict_${kind}_detail`] ||
    (typeof fallbackDetail === "string" && fallbackDetail.trim() ? fallbackDetail.trim() : "");
  return {
    kind,
    icon: _CONFLICT_ICONS[kind] ?? "mdi:scale-balance",
    label,
    detail,
  };
}

/** Resolve localized summary chip for relevant user-limited actuators (`#25`). */
export function resolveLimitedSettingsChip(
  rawLimited: unknown,
  labels: StatusLocaleStrings,
): ResolvedLimitedSettingsChip | null {
  if (!Array.isArray(rawLimited) || rawLimited.length === 0) return null;
  const dict = labels as Readonly<Record<string, string>>;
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
    const unconstrained = Number(rec.unconstrained_pct);
    const applied = Number(rec.applied_pct);
    if (!kind || !Number.isFinite(unconstrained) || !Number.isFinite(applied)) continue;
    const roleLabel =
      (typeof rec.role_label === "string" && rec.role_label.trim()) ||
      (typeof rec.role === "string" && rec.role.trim()) ||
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
    const kindLabel = dict[`limited_kind_${item.kind}`] || item.kind;
    const base = labels.limited_item_detail
      .replace("{role}", item.roleLabel)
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

/** Resolve compact top-1 (+N) live action hint chip from status attributes or overview WS (#30). */
export function resolveActionHintChip(
  rawHints: unknown,
  labels: StatusLocaleStrings,
): ResolvedActionHintChip | null {
  if (!Array.isArray(rawHints) || rawHints.length === 0) return null;
  const parsed: Array<{
    code: string;
    severity: string;
    title: string;
    detail: string;
  }> = [];

  for (const entry of rawHints) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const code = typeof rec.code === "string" ? rec.code.trim() : "";
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    if (!code || !title) continue;
    const severity = rec.severity === "warning" ? "warning" : "info";
    const detail = typeof rec.detail === "string" ? rec.detail.trim() : "";
    parsed.push({ code, severity, title, detail });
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
  return {
    code: top.code,
    isWarning: top.severity === "warning",
    icon: _ACTION_HINT_ICONS[top.code] ?? "mdi:lightbulb-on-outline",
    label: top.title,
    moreLabel,
    detail: detailParts.join(" · "),
    count: parsed.length,
  };
}

/** Map every `ControllerStatus` state value to its semantic accent tone and MDI icon. */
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
    case "emergency_leak_lockout":
      return { tone: "red", icon: "mdi:water-alert" };
    case "emergency_thermal_cutoff":
      return { tone: "red", icon: "mdi:thermometer-alert" };
    case "fault_empty_tank":
      return { tone: "red", icon: "mdi:cup-off-outline" };
    case "advisor_observing":
      return { tone: "cyan", icon: "mdi:eye-outline" };
    // standby, unknown, unavailable, and any future fallback status
    default:
      return { tone: "grey", icon: "mdi:power-standby" };
  }
}

/** Return true when `subtitle` merely repeats `title` (ignoring case/punctuation). */
export function isRedundantSubtitle(title: string, subtitle: string): boolean {
  const norm = (s: string): string =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9äöüß]+/gi, " ")
      .trim();
  const a = norm(title);
  const b = norm(subtitle);
  return Boolean(a && b && a === b);
}

/** Normalize raw `active_priority` attribute (e.g. `P2_CLIMATE` or `P2`) to `P0`..`P4`. */
export function formatPriorityBadge(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const match = /^P([0-4])/i.exec(raw.trim());
  return match ? `P${match[1]}` : null;
}

/** Return true when the status card should offer a direct "Resume Autopilot" action. */
export function shouldShowResumeAction(
  stateObj: HassEntityState | undefined,
  resumeEntity: string | null | undefined,
): boolean {
  if (!resumeEntity || !stateObj) return false;
  if (_RESUMABLE_STATES.has(stateObj.state)) return true;
  // Also check attributes because higher-priority states (e.g. active cooling) can mask
  // concurrent pauses, manual holds, or per-device exclusions.
  const attrs = stateObj.attributes ?? {};
  if (
    attrs.maintenance_pause_active === true ||
    attrs.inspection_light_active === true ||
    attrs.manual_override_active === true
  ) {
    return true;
  }
  const excludedCount = Number(attrs.excluded_actuators_count ?? 0);
  return Number.isFinite(excludedCount) && excludedCount > 0;
}

/** Return default severity and MDI icon for a known KrautControl problem alert kind. */
export function resolveAlertMeta(kind: StatusAlertKind | undefined): {
  severity: StatusAlertSeverity;
  icon: string;
} {
  switch (kind) {
    case "dark_period_light_leak":
      return { severity: "error", icon: "mdi:lightbulb-alert-outline" };
    case "device_fault":
      return { severity: "error", icon: "mdi:alert-circle-outline" };
    case "condensation_risk":
      return { severity: "error", icon: "mdi:water-alert-outline" };
    case "lung_room_mold_risk":
      return { severity: "error", icon: "mdi:home-alert-outline" };
    case "irrigation_lockout":
      return { severity: "error", icon: "mdi:water-off-outline" };
    case "leak_sensor_unavailable":
      return { severity: "warning", icon: "mdi:pipe-disconnected" };
    case "reservoir_nutrient_drift":
      return { severity: "warning", icon: "mdi:flask-outline" };
    case "curing_burp_needed":
      return { severity: "warning", icon: "mdi:bottle-tonic-outline" };
    case "carbon_filter_replace":
      return { severity: "warning", icon: "mdi:air-filter" };
    case "sensor_degraded":
      return { severity: "warning", icon: "mdi:thermometer-alert" };
    default:
      return { severity: "warning", icon: "mdi:alert-outline" };
  }
}

function _isAlertStateActive(state: string, cfg: StatusAlertConfig): boolean {
  if (typeof cfg.active_state === "string" && cfg.active_state) {
    return state === cfg.active_state;
  }
  if (typeof cfg.above === "number" && Number.isFinite(cfg.above)) {
    const num = Number(state);
    return Number.isFinite(num) && num >= cfg.above;
  }
  return state === "on";
}

/** Collect all currently active problem alerts sorted by severity. */
export function collectActiveAlerts(
  alertsConfig: readonly StatusAlertConfig[] | undefined,
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  labels: StatusLocaleStrings,
): ResolvedStatusAlert[] {
  if (!alertsConfig || alertsConfig.length === 0 || !states) return [];

  const active: ResolvedStatusAlert[] = [];
  for (const cfg of alertsConfig) {
    if (!cfg?.entity) continue;
    const st = states[cfg.entity];
    if (!st || !_isAlertStateActive(st.state, cfg)) continue;

    const defaults = resolveAlertMeta(cfg.kind);
    const severity: StatusAlertSeverity = cfg.severity ?? defaults.severity;
    const icon = cfg.icon || defaults.icon;
    const attrs = st.attributes ?? {};

    const kindLabel = cfg.kind
      ? (labels as Readonly<Record<string, string>>)[`alert_${cfg.kind}`]
      : "";
    const friendly =
      typeof attrs.friendly_name === "string" && attrs.friendly_name.trim()
        ? attrs.friendly_name.trim()
        : "";
    const baseTitle = cfg.name?.trim() || kindLabel || friendly || cfg.entity;
    const ctx = cfg.context?.trim();
    const title = ctx ? `${baseTitle} · ${ctx}` : baseTitle;

    const detail =
      cfg.detail_attribute && attrs[cfg.detail_attribute] != null
        ? String(attrs[cfg.detail_attribute]).trim()
        : "";

    active.push({
      entity: cfg.entity,
      kind: cfg.kind,
      severity,
      icon,
      title,
      detail,
      navigationPath: cfg.navigation_path?.trim() || undefined,
    });
  }

  return active.sort((a, b) => _SEVERITY_ORDER[a.severity] - _SEVERITY_ORDER[b.severity]);
}

/** Escalate the outer status-card accent bar when higher-severity problems are active. */
export function resolveEffectiveCardTone(
  baseTone: StatusTone,
  activeAlerts: readonly ResolvedStatusAlert[],
): StatusTone {
  if (activeAlerts.some((a) => a.severity === "error")) {
    return "red";
  }
  if (activeAlerts.some((a) => a.severity === "warning") && _CALM_TONES.has(baseTone)) {
    return "amber";
  }
  return baseTone;
}

/** Format a future timestamp delta into concise localized remaining time (`< 1 min`, `14 min left`, `1 h 15 min left`). */
export function formatRemainingCountdown(
  endsAtMs: number,
  nowMs: number,
  labels: StatusLocaleStrings,
): string | null {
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

function _parseFutureTimestampMs(raw: unknown, nowMs: number): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "unknown" || trimmed === "unavailable") return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed) || parsed <= nowMs) return null;
  return parsed;
}

/** Collect active countdown timers from configured timer entities and status attributes. */
export function collectActiveTimers(
  config: StatusTimerConfig,
  statusStateObj: HassEntityState | undefined,
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  nowMs: number,
  labels: StatusLocaleStrings,
): ResolvedStatusTimer[] {
  const timers: ResolvedStatusTimer[] = [];

  if (config.maintenance_pause_ends_entity && states) {
    const eid = config.maintenance_pause_ends_entity;
    const ms = _parseFutureTimestampMs(states[eid]?.state, nowMs);
    if (ms !== null) {
      const rem = formatRemainingCountdown(ms, nowMs, labels);
      if (rem) {
        timers.push({
          kind: "maintenance_pause",
          icon: "mdi:pause-circle-outline",
          label: labels.timer_maintenance_pause,
          endsAtMs: ms,
          remainingLabel: rem,
          entity: eid,
        });
      }
    }
  }

  if (config.manual_hold_ends_entity && states) {
    const eid = config.manual_hold_ends_entity;
    const ms = _parseFutureTimestampMs(states[eid]?.state, nowMs);
    if (ms !== null) {
      const rem = formatRemainingCountdown(ms, nowMs, labels);
      if (rem) {
        timers.push({
          kind: "manual_hold",
          icon: "mdi:hand-back-left-outline",
          label: labels.timer_manual_hold,
          endsAtMs: ms,
          remainingLabel: rem,
          entity: eid,
        });
      }
    }
  }

  const attrs = statusStateObj?.attributes ?? {};
  const inspActive =
    attrs.inspection_light_active === true || statusStateObj?.state === "inspection_light";
  if (inspActive) {
    const ms = _parseFutureTimestampMs(attrs.inspection_light_ends_at, nowMs);
    if (ms !== null) {
      const rem = formatRemainingCountdown(ms, nowMs, labels);
      if (rem) {
        timers.push({
          kind: "inspection_light",
          icon: "mdi:flashlight",
          label: labels.timer_inspection_light,
          endsAtMs: ms,
          remainingLabel: rem,
        });
      }
    }
  }

  return timers;
}
