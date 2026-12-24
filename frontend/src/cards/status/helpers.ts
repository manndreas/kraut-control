/**
 * Alert-collection and timer-collection helpers for
 * `custom:kraut-control-status-card`. Shared presentation, alert metadata,
 * tone escalation, and context-chip resolvers live in `shared/status.ts`.
 */

import {
  escalateStatusTone,
  formatRemainingCountdown,
  resolveAlertMeta,
  resolveStatusTimerMeta,
  type StatusLocaleStrings,
  type StatusTimerKind,
  type StatusTone,
} from "../../shared/status.ts";
import type { HassEntityState, OverviewAlertKind, OverviewAlertSeverity } from "../../types.ts";

export { escalateStatusTone as resolveEffectiveCardTone, resolveAlertMeta };

export type StatusAlertSeverity = OverviewAlertSeverity;
export type StatusAlertKind = OverviewAlertKind;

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

function _parseFutureTimestampMs(raw: unknown, nowMs: number): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "unknown" || trimmed === "unavailable") return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed) || parsed <= nowMs) return null;
  return parsed;
}

function _appendTimerIfFuture(
  out: ResolvedStatusTimer[],
  kind: StatusTimerKind,
  rawTimestamp: unknown,
  nowMs: number,
  labels: StatusLocaleStrings,
  entity?: string,
): void {
  const ms = _parseFutureTimestampMs(rawTimestamp, nowMs);
  if (ms === null) return;
  const remainingLabel = formatRemainingCountdown(ms, nowMs, labels);
  if (!remainingLabel) return;
  const meta = resolveStatusTimerMeta(kind, labels);
  out.push({
    kind,
    icon: meta.icon,
    label: meta.label,
    endsAtMs: ms,
    remainingLabel,
    ...(entity ? { entity } : {}),
  });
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
    _appendTimerIfFuture(timers, "maintenance_pause", states[eid]?.state, nowMs, labels, eid);
  }
  if (config.manual_hold_ends_entity && states) {
    const eid = config.manual_hold_ends_entity;
    _appendTimerIfFuture(timers, "manual_hold", states[eid]?.state, nowMs, labels, eid);
  }

  const attrs = statusStateObj?.attributes ?? {};
  const inspActive =
    attrs.inspection_light_active === true || statusStateObj?.state === "inspection_light";
  if (inspActive) {
    _appendTimerIfFuture(timers, "inspection_light", attrs.inspection_light_ends_at, nowMs, labels);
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

export type { StatusTone };
