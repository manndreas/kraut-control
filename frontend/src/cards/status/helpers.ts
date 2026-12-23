/**
 * Alert-collection and timer-collection helpers for
 * `custom:kraut-control-status-card`. Shared presentation and context-chip
 * resolvers live in `shared/status.ts` and are re-exported here for callers.
 */

import {
  formatPriorityBadge,
  formatRemainingCountdown,
  isRedundantSubtitle,
  type ResolvedActionHintChip,
  type ResolvedClimateConflict,
  type ResolvedLimitedSettingsChip,
  resolveActionHintChip,
  resolveClimateConflictChip,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
  type StatusLocaleStrings,
  type StatusPresentation,
  type StatusTimerKind,
  type StatusTone,
} from "../../shared/status.ts";
import type { HassEntityState } from "../../types.ts";

export {
  formatPriorityBadge,
  formatRemainingCountdown,
  isRedundantSubtitle,
  type ResolvedActionHintChip,
  type ResolvedClimateConflict,
  type ResolvedLimitedSettingsChip,
  resolveActionHintChip,
  resolveClimateConflictChip,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
  type StatusLocaleStrings,
  type StatusPresentation,
  type StatusTimerKind,
  type StatusTone,
};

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

/** Return truthful hover tooltip describing what clicking `alert` will do. */
export function resolveAlertTooltip(
  alert: ResolvedStatusAlert,
  labels: StatusLocaleStrings,
): string {
  if (!alert.navigationPath) {
    return labels.open_details;
  }
  if (alert.kind === "lung_room_mold_risk") {
    return labels.open_lung_rooms;
  }
  if (alert.kind === "carbon_filter_replace") {
    return labels.open_journal;
  }
  return labels.open_view;
}

/** Split a multi-word title so its trailing word stays bound to an inline drill-down icon. */
export function splitTrailingWordForWrap(text: string): { prefix: string; tail: string } {
  const trimmed = text.trim();
  if (!trimmed) return { prefix: "", tail: "" };
  const match = /^(.*\s)(\S+)$/s.exec(trimmed);
  return match ? { prefix: match[1], tail: match[2] } : { prefix: "", tail: trimmed };
}
