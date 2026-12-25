/**
 * Alert-collection and timer-collection helpers for
 * `custom:kraut-control-status-card`. Shared presentation, alert metadata,
 * tone escalation, and context-chip resolvers live in `shared/status.ts`.
 */

import { formatDashSep, formatDecimal, formatPercent, isGermanLang } from "../../shared/format.ts";
import { stabilityTone } from "../../shared/phases.ts";
import {
  formatRemainingCountdown,
  resolveAlertMeta,
  resolveStatusTimerMeta,
  type StatusLocaleStrings,
  type StatusTimerKind,
} from "../../shared/status.ts";
import type {
  HassEntityState,
  OverviewAlertItem,
  OverviewAlertKind,
  OverviewAlertSeverity,
  RunLimitingFactor,
  RunStabilityLevel,
  StatusActuatorChip,
  StatusCarbonFilterAlert,
  StatusLungRoomContext,
  StatusTelemetryPayload,
} from "../../types.ts";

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
  error_above?: number;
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
  if (typeof cfg.error_above === "number" && Number.isFinite(cfg.error_above)) {
    const num = Number(state);
    return Number.isFinite(num) && num >= cfg.error_above;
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
    let severity: StatusAlertSeverity = cfg.severity ?? defaults.severity;
    if (typeof cfg.error_above === "number" && Number.isFinite(cfg.error_above)) {
      const num = Number(st.state);
      if (Number.isFinite(num) && num >= cfg.error_above) {
        severity = "error";
      }
    }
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

export interface StatusContextLink {
  label: string;
  path: string;
}

/** Normalize optional display-only Lung Room `context_links` YAML items. */
export function normalizeContextLinks(raw: unknown): StatusContextLink[] {
  if (!Array.isArray(raw)) return [];
  const links: StatusContextLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    const path = typeof rec.path === "string" ? rec.path.trim() : "";
    if (!label || !path) continue;
    links.push({ label, path });
  }
  return links;
}

export interface TelemetryAlertPathOverrides {
  lungRoomPathOverride?: string | null;
  devicesPathOverride?: string | null;
  journalPathOverride?: string | null;
}

function _resolvePathOverride(
  opts: TelemetryAlertPathOverrides | undefined,
  key: keyof TelemetryAlertPathOverrides,
): { has: boolean; path?: string } {
  if (opts === undefined || !(key in opts) || opts[key] === undefined) {
    return { has: false };
  }
  const raw = opts[key];
  return {
    has: true,
    path: typeof raw === "string" ? raw.trim() || undefined : undefined,
  };
}

/** Convert rich backend `telemetry.alerts` items into sorted `ResolvedStatusAlert` entries. */
export function resolveTelemetryAlerts(
  alerts: readonly OverviewAlertItem[],
  opts?: TelemetryAlertPathOverrides,
): ResolvedStatusAlert[] {
  const lungRoom = _resolvePathOverride(opts, "lungRoomPathOverride");
  const devices = _resolvePathOverride(opts, "devicesPathOverride");
  const journal = _resolvePathOverride(opts, "journalPathOverride");

  const resolved: ResolvedStatusAlert[] = alerts.map((item) => {
    const defaults = resolveAlertMeta(item.kind);
    let navPath: string | undefined;
    if (item.kind === "lung_room_mold_risk" && lungRoom.has) {
      navPath = lungRoom.path;
    } else if ((item.kind === "device_fault" || item.kind === "sensor_degraded") && devices.has) {
      navPath = devices.path;
    } else if (item.kind === "carbon_filter_replace" && journal.has) {
      navPath = journal.path;
    } else {
      navPath = item.navigation_path?.trim() || undefined;
    }
    return {
      entity: item.entity_id?.trim() || "",
      kind: item.kind,
      severity: item.severity ?? defaults.severity,
      icon: defaults.icon,
      title: item.title,
      detail: item.detail?.trim() || "",
      ...(navPath ? { navigationPath: navPath } : {}),
    };
  });
  return resolved.sort((a, b) => _SEVERITY_ORDER[a.severity] - _SEVERITY_ORDER[b.severity]);
}

/**
 * Merge backend telemetry `carbon_filter_replace` into Tier-1 alerts,
 * deduplicating by `kind === "carbon_filter_replace"` and preferring telemetry
 * so default installs (with disabled wear entity) always alert while enabled
 * installs never show duplicate rows.
 */
export function mergeTelemetryCarbonFilterAlert(
  entityAlerts: readonly ResolvedStatusAlert[],
  telemetryAlert: StatusCarbonFilterAlert | null | undefined,
  labels: StatusLocaleStrings,
  fallbackJournalPath?: string | null,
  opts?: Pick<TelemetryAlertPathOverrides, "journalPathOverride">,
): ResolvedStatusAlert[] {
  if (!telemetryAlert) return [...entityAlerts];
  const filtered = entityAlerts.filter((a) => a.kind !== "carbon_filter_replace");
  const defaults = resolveAlertMeta("carbon_filter_replace");
  const journal = _resolvePathOverride(opts, "journalPathOverride");
  const navPath = journal.has
    ? journal.path
    : telemetryAlert.navigation_path?.trim() || fallbackJournalPath?.trim() || undefined;
  filtered.push({
    entity: telemetryAlert.entity_id?.trim() || "",
    kind: "carbon_filter_replace",
    severity: telemetryAlert.severity ?? defaults.severity,
    icon: defaults.icon,
    title: labels.alert_carbon_filter_replace,
    detail: telemetryAlert.detail?.trim() || "",
    ...(navPath ? { navigationPath: navPath } : {}),
  });
  return filtered.sort((a, b) => _SEVERITY_ORDER[a.severity] - _SEVERITY_ORDER[b.severity]);
}

export interface ActionHintNavTarget {
  kind: "akf" | "lung_room" | "devices";
  path: string;
  title: string;
}

/** Map a live action-hint code to its contextual operational view path, if available. */
export function resolveActionHintTarget(
  code: string,
  paths: {
    journalPath?: string | null;
    lungRoomPath?: string | null;
    devicesPath?: string | null;
  },
  labels: StatusLocaleStrings,
): ActionHintNavTarget | null {
  if (code === "check_filter") {
    const p = paths.journalPath?.trim();
    return p ? { kind: "akf", path: p, title: labels.open_journal } : null;
  }
  if (code.startsWith("open_window_") || code === "close_window_heat") {
    const p = paths.lungRoomPath?.trim();
    return p ? { kind: "lung_room", path: p, title: labels.open_lung_rooms } : null;
  }
  if (code === "raise_light" || code === "refill_or_empty_appliance") {
    const p = paths.devicesPath?.trim();
    return p ? { kind: "devices", path: p, title: labels.open_devices } : null;
  }
  return null;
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

export type ActuatorChipTone = "active" | "idle" | "warn" | "info" | "error";

export interface StatusStabilityPresentation {
  tone: "ok" | "warn" | "error" | "muted";
  icon: string;
  tooltip: string;
}

/** Return the semantic icon for a stability level. */
export function resolveStabilityIcon(level: RunStabilityLevel | undefined): string {
  const tone = stabilityTone(level);
  if (tone === "ok") return "mdi:check-circle";
  if (tone === "warn") return "mdi:alert-circle";
  if (tone === "error") return "mdi:alert-octagon";
  return "mdi:minus-circle-outline";
}

/** Resolve localized tooltip copy explaining the active stability limiting factor. */
export function resolveStabilityTooltip(
  factor: RunLimitingFactor | undefined,
  labels: StatusLocaleStrings,
  level?: RunStabilityLevel,
): string {
  if (!factor || factor === "optimal") {
    const baseTone = stabilityTone(level);
    if (baseTone === "warn" || baseTone === "error") {
      return labels.stability_tooltip_recovering;
    }
    return labels.stability_tooltip_optimal;
  }
  const dict = labels as Readonly<Record<string, string>>;
  const factorLabel = dict[`factor_${factor}`] || factor;
  return labels.stability_tooltip_limiting.replace("{factor}", factorLabel);
}

/**
 * Reconcile EMA stability level and instantaneous limiting factor so the cockpit
 * chip never pairs contradictory tones and tooltips (e.g. a red EMA score with
 * "inside the active target band", or a missing sensor hiding offline status).
 */
export function resolveStatusStabilityPresentation(
  level: RunStabilityLevel | undefined,
  factor: RunLimitingFactor | undefined,
  labels: StatusLocaleStrings,
): StatusStabilityPresentation {
  if (factor === "sensor_unavailable") {
    return {
      tone: "error",
      icon: "mdi:alert-octagon",
      tooltip: resolveStabilityTooltip(factor, labels, level),
    };
  }
  const baseTone = stabilityTone(level);
  return {
    tone: baseTone,
    icon: resolveStabilityIcon(level),
    tooltip: resolveStabilityTooltip(factor, labels, level),
  };
}

/** Resolve localized intake-air feasibility explanation for the linked Lung Room. */
export function resolveLungRoomFeasibilityHint(
  room: StatusLungRoomContext,
  labels: StatusLocaleStrings,
): string {
  const cool = room.cooling_feasible;
  const dry = room.drying_feasible;
  if (cool === true && dry === true) return labels.lung_room_can_cool_dry;
  if (cool === true) return labels.lung_room_can_cool;
  if (dry === true) return labels.lung_room_can_dry;
  if (cool === false && dry === false) return labels.lung_room_limited;
  if (cool === false) return labels.lung_room_cannot_cool;
  if (dry === false) return labels.lung_room_cannot_dry;
  return "";
}

/** Format compact Lung-Room climate values (`20.8 °C · 47.0% · Δ +1.0 g/m³`). */
export function formatLungRoomSummary(room: StatusLungRoomContext, lang: string): string {
  const sp = isGermanLang(lang) ? "\u00a0" : " ";
  const parts: string[] = [];
  if (typeof room.temp_c === "number" && Number.isFinite(room.temp_c)) {
    parts.push(`${formatDecimal(room.temp_c, 1, lang)}${sp}°C`);
  }
  if (typeof room.rh_pct === "number" && Number.isFinite(room.rh_pct)) {
    parts.push(formatPercent(room.rh_pct, 1, lang));
  }
  if (typeof room.moisture_delta_g_m3 === "number" && Number.isFinite(room.moisture_delta_g_m3)) {
    const rounded = Math.round(room.moisture_delta_g_m3 * 10) / 10;
    const sign = rounded > 0 ? "+" : "";
    parts.push(`Δ ${sign}${formatDecimal(rounded, 1, lang)}${sp}g/m³`);
  }
  return parts.join(" · ");
}

/** Classify a live climate-actuator chip into its semantic visual tone. */
export function resolveActuatorChipTone(chip: StatusActuatorChip): ActuatorChipTone {
  if (
    chip.is_unavailable ||
    chip.control_state === "unavailable" ||
    chip.control_state === "mode_conflict"
  ) {
    return "error";
  }
  if (
    chip.control_state === "excluded" ||
    chip.control_state === "manual_hold" ||
    chip.at_capacity ||
    chip.safety_purge_capped
  ) {
    return "warn";
  }
  if (chip.is_limited) {
    return "info";
  }
  return chip.actual_is_on ? "active" : "idle";
}

/** Resolve concise chip label (role label when unique, device name when duplicated). */
export function resolveActuatorChipLabel(
  chip: StatusActuatorChip,
  roleCounts: ReadonlyMap<string, number>,
): string {
  const count = roleCounts.get(chip.role) ?? 1;
  return count > 1 && chip.name.trim() ? chip.name.trim() : chip.role_label;
}

/** Return localized non-nominal status tag for screen readers and tooltips (empty when nominal). */
export function resolveActuatorChipStatusTag(
  chip: StatusActuatorChip,
  labels: StatusLocaleStrings,
): string {
  if (chip.is_unavailable || chip.control_state === "unavailable") {
    return labels.actuator_unavailable;
  }
  if (chip.control_state === "mode_conflict") {
    return labels.actuator_mode_conflict;
  }
  if (chip.control_state === "excluded") {
    return labels.actuator_paused;
  }
  if (chip.control_state === "manual_hold") {
    return labels.actuator_manual_hold;
  }
  if (chip.at_capacity) {
    return labels.actuator_at_capacity;
  }
  if (chip.safety_purge_capped || chip.is_limited) {
    return labels.actuator_limited;
  }
  return "";
}

/** Return a non-color status glyph for non-nominal actuator states (WCAG 1.4.1). */
export function resolveActuatorChipStatusIcon(chip: StatusActuatorChip): string | null {
  if (
    chip.is_unavailable ||
    chip.control_state === "unavailable" ||
    chip.control_state === "mode_conflict"
  ) {
    return "mdi:alert-circle-outline";
  }
  if (chip.control_state === "excluded") {
    return "mdi:pause-circle-outline";
  }
  if (chip.control_state === "manual_hold") {
    return "mdi:hand-back-left-outline";
  }
  if (chip.at_capacity || chip.safety_purge_capped) {
    return "mdi:alert-outline";
  }
  if (chip.is_limited) {
    return "mdi:tune-variant";
  }
  return null;
}

/** Build an informative hover tooltip for one climate-actuator chip. */
export function resolveActuatorChipTooltip(
  chip: StatusActuatorChip,
  labels: StatusLocaleStrings,
  lang: string,
): string {
  const sep = formatDashSep(lang);
  const statusTag = resolveActuatorChipStatusTag(chip, labels);
  const base = chip.reason_label ? `${chip.name}${sep}${chip.reason_label}` : chip.name;
  if (!statusTag) return base;
  // Avoid redundant "(Unavailable)" suffix when reason_label already states unavailability.
  if (chip.reason_label?.toLowerCase().includes(statusTag.toLowerCase())) {
    return base;
  }
  return `${base} (${statusTag})`;
}

/** Return true when a telemetry payload has at least one visible cockpit detail block. */
export function hasTelemetryContent(data: StatusTelemetryPayload | null | undefined): boolean {
  if (!data?.found) return false;
  return Boolean(
    data.stability_current_pct != null ||
      data.limiting_factor === "sensor_unavailable" ||
      data.co2_ppm != null ||
      data.co2_unavailable ||
      data.live_power_w != null ||
      data.live_power_unavailable ||
      data.quiet_hours_active ||
      data.door_open ||
      data.lung_room ||
      (Array.isArray(data.actuators) && data.actuators.length > 0),
  );
}
