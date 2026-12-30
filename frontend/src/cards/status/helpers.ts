/**
 * Alert-collection and timer-collection helpers for
 * `custom:kraut-control-status-card`. Shared presentation, alert metadata,
 * tone escalation, and context-chip resolvers live in `shared/status.ts`.
 */

import { formatDashSep, formatDecimal, formatPercent, isGermanLang } from "../../shared/format.ts";
import { type RunTone, stabilityTone } from "../../shared/phases.ts";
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
  StatusDevicesNavSummary,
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

const _RESUMABLE_STATES: ReadonlySet<string> = new Set([
  "paused_maintenance",
  "paused_door_open",
  "paused_window_open",
  "manual_override",
  "inspection_light",
]);

const _UNKNOWN_SEVERITY_RANK = 99;
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
// Require ISO-8601 date+time because V8 Date.parse accepts bare numbers ("42", "3000") as future years.
const _ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;

// Null-prototype frozen map blocks Object.prototype hits on untrusted severity values.
const _SEVERITY_ORDER: Readonly<Record<StatusAlertSeverity, number>> = Object.freeze(
  Object.assign(Object.create(null) as Record<StatusAlertSeverity, number>, {
    error: 0,
    warning: 1,
    info: 2,
  } as const satisfies Readonly<Record<StatusAlertSeverity, number>>),
);

function _isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

// Reject null, booleans, and blank strings that JS Number() silently coerces to 0 or 1.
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

function _lookupOwnLabel(labels: StatusLocaleStrings, key: string): string {
  const dict = labels as Readonly<Record<string, unknown>>;
  if (!Object.hasOwn(dict, key)) return "";
  const val = dict[key];
  return typeof val === "string" ? val : "";
}

function _lookupOwnState(
  states: Readonly<Record<string, HassEntityState | undefined>>,
  entityId: string,
): HassEntityState | undefined {
  return Object.hasOwn(states, entityId) ? states[entityId] : undefined;
}

function _formatOwnAttributeDetail(attrs: Readonly<Record<string, unknown>>, key: string): string {
  if (!Object.hasOwn(attrs, key)) return "";
  const val = attrs[key];
  if (typeof val === "string") return val.trim();
  if (typeof val === "number") return Number.isFinite(val) ? String(val) : "";
  if (typeof val === "boolean") return String(val);
  return "";
}

function _hasUnsafeNavigationChars(value: string): boolean {
  if (/\s/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // Reject C0/DEL/C1 control chars and backslashes (`/\` protocol-relative open redirect).
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return true;
    }
  }
  return false;
}

function _sanitizeNavPath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _URI_SCHEME_RE.test(trimmed) ||
    _hasUnsafeNavigationChars(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

function _normalizeAlertKind(raw: unknown): StatusAlertKind | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed ? (trimmed as StatusAlertKind) : undefined;
}

function _severityRank(severity: unknown): number {
  return typeof severity === "string" && Object.hasOwn(_SEVERITY_ORDER, severity)
    ? _SEVERITY_ORDER[severity as StatusAlertSeverity]
    : _UNKNOWN_SEVERITY_RANK;
}

function _normalizeSeverity(raw: unknown, fallback: StatusAlertSeverity): StatusAlertSeverity {
  return typeof raw === "string" && Object.hasOwn(_SEVERITY_ORDER, raw)
    ? (raw as StatusAlertSeverity)
    : fallback;
}

function _compareAlertsBySeverity(a: ResolvedStatusAlert, b: ResolvedStatusAlert): number {
  return _severityRank(a.severity) - _severityRank(b.severity);
}

function _dedupeAndSortAlerts(alerts: readonly ResolvedStatusAlert[]): ResolvedStatusAlert[] {
  const deduped: ResolvedStatusAlert[] = [];
  const indexByKey = new Map<string, number>();
  for (const alert of alerts) {
    const key = `${alert.kind ?? ""}\u0000${alert.entity}\u0000${alert.title}\u0000${alert.detail}`;
    const existingIdx = indexByKey.get(key);
    if (existingIdx === undefined) {
      indexByKey.set(key, deduped.length);
      deduped.push(alert);
      continue;
    }
    const existing = deduped[existingIdx];
    // Keep the higher-severity duplicate so P0/P1 alerts are never shadowed by a lower tier.
    if (_severityRank(alert.severity) < _severityRank(existing.severity)) {
      deduped[existingIdx] =
        alert.navigationPath || !existing.navigationPath
          ? alert
          : { ...alert, navigationPath: existing.navigationPath };
    } else if (!existing.navigationPath && alert.navigationPath) {
      deduped[existingIdx] = { ...existing, navigationPath: alert.navigationPath };
    }
  }
  return deduped.sort(_compareAlertsBySeverity);
}

/** Return true when the status card should offer a direct "Resume Autopilot" action. */
export function shouldShowResumeAction(
  stateObj: HassEntityState | undefined,
  resumeEntity: string | null | undefined,
): boolean {
  if (typeof resumeEntity !== "string" || !resumeEntity.trim() || !stateObj) return false;
  // Never offer "Resume Autopilot" during any P0 emergency safety lockout.
  if (stateObj.state === "emergency_fire_shutdown" || stateObj.state.startsWith("emergency_")) {
    return false;
  }
  if (_RESUMABLE_STATES.has(stateObj.state)) return true;
  // Also check attributes because higher-priority states (e.g. active cooling) can mask
  // concurrent pauses, manual holds, or per-device exclusions.
  const attrs = stateObj.attributes;
  if (!attrs) return false;
  if (
    attrs.maintenance_pause_active === true ||
    attrs.inspection_light_active === true ||
    attrs.manual_override_active === true
  ) {
    return true;
  }
  const excludedCount = _parseFiniteNumber(attrs.excluded_actuators_count);
  return excludedCount !== null && Math.floor(excludedCount) > 0;
}

function _isAlertStateActive(state: string, cfg: StatusAlertConfig): boolean {
  const activeState = typeof cfg.active_state === "string" ? cfg.active_state.trim() : "";
  if (activeState) {
    return state === activeState;
  }
  const above = _isFiniteNumber(cfg.above) ? cfg.above : null;
  const errorAbove = _isFiniteNumber(cfg.error_above) ? cfg.error_above : null;
  if (above !== null || errorAbove !== null) {
    const num = _parseFiniteNumber(state);
    if (num === null) return false;
    return (above !== null && num >= above) || (errorAbove !== null && num >= errorAbove);
  }
  return state === "on";
}

/** Collect all currently active problem alerts sorted by severity. */
export function collectActiveAlerts(
  alertsConfig: readonly StatusAlertConfig[] | undefined,
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  labels: StatusLocaleStrings,
): ResolvedStatusAlert[] {
  if (!Array.isArray(alertsConfig) || alertsConfig.length === 0 || !states) return [];

  const active: ResolvedStatusAlert[] = [];
  for (const cfg of alertsConfig) {
    const entity = typeof cfg?.entity === "string" ? cfg.entity.trim() : "";
    if (!entity) continue;
    const st = _lookupOwnState(states, entity);
    if (!st || typeof st.state !== "string" || !_isAlertStateActive(st.state, cfg)) continue;

    const kind = _normalizeAlertKind(cfg.kind);
    const defaults = resolveAlertMeta(kind);
    let severity: StatusAlertSeverity = _normalizeSeverity(cfg.severity, defaults.severity);
    if (_isFiniteNumber(cfg.error_above)) {
      const num = _parseFiniteNumber(st.state);
      if (num !== null && num >= cfg.error_above) {
        severity = "error";
      }
    }
    const icon = (typeof cfg.icon === "string" ? cfg.icon.trim() : "") || defaults.icon;
    const attrs = st.attributes ?? {};

    const kindLabel = kind ? _lookupOwnLabel(labels, `alert_${kind}`) : "";
    const friendly =
      typeof attrs.friendly_name === "string" && attrs.friendly_name.trim()
        ? attrs.friendly_name.trim()
        : "";
    const customName = typeof cfg.name === "string" ? cfg.name.trim() : "";
    const baseTitle = customName || kindLabel || friendly || entity;
    const ctx = typeof cfg.context === "string" ? cfg.context.trim() : "";
    const title = ctx ? `${baseTitle} · ${ctx}` : baseTitle;

    const detailAttr = typeof cfg.detail_attribute === "string" ? cfg.detail_attribute.trim() : "";
    const detail = detailAttr ? _formatOwnAttributeDetail(attrs, detailAttr) : "";
    const navPath = _sanitizeNavPath(cfg.navigation_path);

    active.push({
      entity,
      ...(kind ? { kind } : {}),
      severity,
      icon,
      title,
      detail,
      ...(navPath ? { navigationPath: navPath } : {}),
    });
  }

  return _dedupeAndSortAlerts(active);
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
    const label =
      Object.hasOwn(rec, "label") && typeof rec.label === "string" ? rec.label.trim() : "";
    const path = Object.hasOwn(rec, "path") ? _sanitizeNavPath(rec.path) : undefined;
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
  if (opts === undefined || !Object.hasOwn(opts, key) || opts[key] === undefined) {
    return { has: false };
  }
  return {
    has: true,
    path: _sanitizeNavPath(opts[key]),
  };
}

/** Convert rich backend `telemetry.alerts` items into sorted `ResolvedStatusAlert` entries. */
export function resolveTelemetryAlerts(
  alerts: readonly OverviewAlertItem[],
  opts?: TelemetryAlertPathOverrides,
): ResolvedStatusAlert[] {
  if (!Array.isArray(alerts) || alerts.length === 0) return [];
  const lungRoom = _resolvePathOverride(opts, "lungRoomPathOverride");
  const devices = _resolvePathOverride(opts, "devicesPathOverride");
  const journal = _resolvePathOverride(opts, "journalPathOverride");

  const resolved: ResolvedStatusAlert[] = [];
  for (const item of alerts) {
    if (!item || typeof item !== "object") continue;
    const kind = _normalizeAlertKind(item.kind);
    const defaults = resolveAlertMeta(kind);
    const entity = typeof item.entity_id === "string" ? item.entity_id.trim() : "";
    const title = (typeof item.title === "string" ? item.title.trim() : "") || entity || kind || "";
    if (!title) continue;

    let navPath: string | undefined;
    if (kind === "lung_room_mold_risk" && lungRoom.has) {
      navPath = lungRoom.path;
    } else if ((kind === "device_fault" || kind === "sensor_degraded") && devices.has) {
      navPath = devices.path;
    } else if (kind === "carbon_filter_replace" && journal.has) {
      navPath = journal.path;
    } else {
      navPath = _sanitizeNavPath(item.navigation_path);
    }
    resolved.push({
      entity,
      ...(kind ? { kind } : {}),
      severity: _normalizeSeverity(item.severity, defaults.severity),
      icon: defaults.icon,
      title,
      detail: typeof item.detail === "string" ? item.detail.trim() : "",
      ...(navPath ? { navigationPath: navPath } : {}),
    });
  }
  return _dedupeAndSortAlerts(resolved);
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
  const base = Array.isArray(entityAlerts) ? entityAlerts.map((a) => ({ ...a })) : [];
  if (!telemetryAlert) return _dedupeAndSortAlerts(base);
  const filtered = base.filter((a) => a.kind !== "carbon_filter_replace");
  const defaults = resolveAlertMeta("carbon_filter_replace");
  const journal = _resolvePathOverride(opts, "journalPathOverride");
  const navPath = journal.has
    ? journal.path
    : (_sanitizeNavPath(telemetryAlert.navigation_path) ?? _sanitizeNavPath(fallbackJournalPath));
  filtered.push({
    entity: typeof telemetryAlert.entity_id === "string" ? telemetryAlert.entity_id.trim() : "",
    kind: "carbon_filter_replace",
    severity: _normalizeSeverity(telemetryAlert.severity, defaults.severity),
    icon: defaults.icon,
    title: labels.alert_carbon_filter_replace,
    detail: typeof telemetryAlert.detail === "string" ? telemetryAlert.detail.trim() : "",
    ...(navPath ? { navigationPath: navPath } : {}),
  });
  return _dedupeAndSortAlerts(filtered);
}

export interface ActionHintNavTarget {
  kind: "akf" | "lung_room" | "devices" | "lights_on_shift";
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
    settingsPath?: string | null;
  },
  labels: StatusLocaleStrings,
): ActionHintNavTarget | null {
  const cleanCode = typeof code === "string" ? code.trim() : "";
  if (cleanCode === "check_filter") {
    const path = _sanitizeNavPath(paths.journalPath);
    return path ? { kind: "akf", path, title: labels.open_journal } : null;
  }
  if (
    (cleanCode.startsWith("open_window_") && cleanCode.length > "open_window_".length) ||
    cleanCode === "close_window_heat"
  ) {
    const path = _sanitizeNavPath(paths.lungRoomPath);
    return path ? { kind: "lung_room", path, title: labels.open_lung_rooms } : null;
  }
  if (cleanCode === "raise_light" || cleanCode === "refill_or_empty_appliance") {
    const path = _sanitizeNavPath(paths.devicesPath);
    return path ? { kind: "devices", path, title: labels.open_devices } : null;
  }
  if (cleanCode === "prepare_heat_wave") {
    const path = _sanitizeNavPath(paths.settingsPath);
    return path ? { kind: "lights_on_shift", path, title: labels.open_settings } : null;
  }
  return null;
}

function _parseFutureTimestampMs(raw: unknown, nowMs: number): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!_ISO_TIMESTAMP_RE.test(trimmed)) return null;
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
  if (!Number.isFinite(nowMs)) return [];
  const timers: ResolvedStatusTimer[] = [];

  const maintEid =
    typeof config?.maintenance_pause_ends_entity === "string"
      ? config.maintenance_pause_ends_entity.trim()
      : "";
  if (maintEid && states) {
    _appendTimerIfFuture(
      timers,
      "maintenance_pause",
      _lookupOwnState(states, maintEid)?.state,
      nowMs,
      labels,
      maintEid,
    );
  }
  const holdEid =
    typeof config?.manual_hold_ends_entity === "string"
      ? config.manual_hold_ends_entity.trim()
      : "";
  if (holdEid && states) {
    _appendTimerIfFuture(
      timers,
      "manual_hold",
      _lookupOwnState(states, holdEid)?.state,
      nowMs,
      labels,
      holdEid,
    );
  }

  const attrs = statusStateObj?.attributes;
  const inspActive =
    attrs?.inspection_light_active === true || statusStateObj?.state === "inspection_light";
  if (inspActive) {
    _appendTimerIfFuture(
      timers,
      "inspection_light",
      attrs?.inspection_light_ends_at,
      nowMs,
      labels,
    );
  }

  return timers;
}

/** Return truthful hover tooltip describing what clicking `alert` will do. */
export function resolveAlertTooltip(
  alert: ResolvedStatusAlert,
  labels: StatusLocaleStrings,
): string {
  if (!_sanitizeNavPath(alert.navigationPath)) {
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
  tone: RunTone;
  icon: string;
  tooltip: string;
}

/** Return the semantic icon for a stability level. */
export function resolveStabilityIcon(level: RunStabilityLevel | null | undefined): string {
  const tone = stabilityTone(level);
  if (tone === "ok") return "mdi:check-circle";
  if (tone === "warn") return "mdi:alert-circle";
  if (tone === "error") return "mdi:alert-octagon";
  return "mdi:minus-circle-outline";
}

/** Resolve localized tooltip copy explaining the active stability limiting factor. */
export function resolveStabilityTooltip(
  factor: RunLimitingFactor | null | undefined,
  labels: StatusLocaleStrings,
  level?: RunStabilityLevel | null,
): string {
  const cleanFactor = typeof factor === "string" ? factor.trim() : "";
  if (!cleanFactor || cleanFactor === "optimal") {
    const baseTone = stabilityTone(level);
    if (baseTone === "warn" || baseTone === "error") {
      return labels.stability_tooltip_recovering;
    }
    return labels.stability_tooltip_optimal;
  }
  const factorLabel = _lookupOwnLabel(labels, `factor_${cleanFactor}`) || cleanFactor;
  // Use a replacer callback so factor strings containing `$&` or `$1` are inserted literally.
  return labels.stability_tooltip_limiting.replace("{factor}", () => factorLabel);
}

/**
 * Reconcile EMA stability level and instantaneous limiting factor so the cockpit
 * chip never pairs contradictory tones and tooltips (e.g. a red EMA score with
 * "inside the active target band", or a missing sensor hiding offline status).
 */
export function resolveStatusStabilityPresentation(
  level: RunStabilityLevel | null | undefined,
  factor: RunLimitingFactor | null | undefined,
  labels: StatusLocaleStrings,
): StatusStabilityPresentation {
  const cleanFactor = typeof factor === "string" ? factor.trim() : "";
  if (cleanFactor === "sensor_unavailable") {
    return {
      tone: "error",
      icon: "mdi:alert-octagon",
      tooltip: resolveStabilityTooltip("sensor_unavailable", labels, level),
    };
  }
  return {
    tone: stabilityTone(level),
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
export function formatLungRoomSummary(
  room: StatusLungRoomContext,
  lang: string | null | undefined,
): string {
  const sp = isGermanLang(lang) ? "\u00a0" : " ";
  const parts: string[] = [];
  if (_isFiniteNumber(room.temp_c)) {
    parts.push(`${formatDecimal(room.temp_c, 1, lang)}${sp}°C`);
  }
  if (_isFiniteNumber(room.rh_pct)) {
    parts.push(formatPercent(room.rh_pct, 1, lang));
  }
  if (_isFiniteNumber(room.moisture_delta_g_m3)) {
    const delta = room.moisture_delta_g_m3;
    // Derive sign from toFixed(1) to match formatDecimal's zero-rounding and avoid x*10 overflow.
    const sign = Number(delta.toFixed(1)) > 0 ? "+" : "";
    parts.push(`Δ ${sign}${formatDecimal(delta, 1, lang)}${sp}g/m³`);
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
  const name = chip.name.trim();
  const roleLabel = chip.role_label.trim();
  if (Number.isFinite(count) && count > 1 && name) {
    return name;
  }
  return roleLabel || name || chip.role.trim();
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
  lang: string | null | undefined,
): string {
  const sep = formatDashSep(lang);
  const statusTag = resolveActuatorChipStatusTag(chip, labels);
  const name = chip.name.trim() || chip.role_label.trim();
  const reason = typeof chip.reason_label === "string" ? chip.reason_label.trim() : "";
  const base = name && reason ? `${name}${sep}${reason}` : name || reason;
  if (!statusTag) return base;
  // Avoid redundant "(Unavailable)" suffix when reason_label already states unavailability.
  if (reason.toLowerCase().includes(statusTag.toLowerCase())) {
    return base;
  }
  return base ? `${base} (${statusTag})` : statusTag;
}

export interface StatusActuatorGroup {
  readonly chips: readonly StatusActuatorChip[];
  readonly representative: StatusActuatorChip;
  readonly count: number;
  readonly tone: ActuatorChipTone;
}

/**
 * Return true when an actuator chip is in a healthy, nominal state that can be
 * merged with identical same-role siblings (never hiding faults, holds, pauses,
 * conflicts, capacity saturation, or user limits).
 */
export function isActuatorChipMergeable(chip: StatusActuatorChip): boolean {
  const role = typeof chip.role === "string" ? chip.role.trim() : "";
  if (!role) return false;
  const tone = resolveActuatorChipTone(chip);
  return tone === "active" || tone === "idle";
}

/**
 * Group identical healthy same-role actuator chips (e.g., two healthy
 * circulation fans both at `10%` → `2× Circulation 10%`) while preserving
 * first-seen display order and automatically splitting out any device that
 * differs in level/state or has an active fault, pause, hold, conflict, or limit.
 */
export function groupActuatorChips(chips: readonly StatusActuatorChip[]): StatusActuatorGroup[] {
  const groups: Array<{
    chips: StatusActuatorChip[];
    representative: StatusActuatorChip;
    tone: ActuatorChipTone;
  }> = [];
  const mergeKeyToIndex = new Map<string, number>();

  for (const chip of chips) {
    const tone = resolveActuatorChipTone(chip);
    if (!isActuatorChipMergeable(chip)) {
      groups.push({ chips: [chip], representative: chip, tone });
      continue;
    }
    const role = chip.role.trim();
    const controlState = typeof chip.control_state === "string" ? chip.control_state.trim() : "";
    const actualLabel = typeof chip.actual_label === "string" ? chip.actual_label.trim() : "";
    const key = `${role}\u0000${controlState}\u0000${tone}\u0000${chip.actual_is_on ? "1" : "0"}\u0000${actualLabel}`;
    const existingIdx = mergeKeyToIndex.get(key);
    if (existingIdx !== undefined) {
      groups[existingIdx].chips.push(chip);
    } else {
      mergeKeyToIndex.set(key, groups.length);
      groups.push({ chips: [chip], representative: chip, tone });
    }
  }

  return groups.map((entry) => ({
    chips: entry.chips,
    representative: entry.representative,
    count: entry.chips.length,
    tone: entry.tone,
  }));
}

/** Resolve label for a single or merged actuator pill (`2× Circulation` vs. single device/role label). */
export function resolveActuatorGroupLabel(
  group: StatusActuatorGroup,
  roleCounts: ReadonlyMap<string, number>,
): string {
  if (group.count > 1) {
    const roleLabel =
      group.representative.role_label.trim() ||
      group.representative.name.trim() ||
      group.representative.role.trim();
    return `${group.count}× ${roleLabel}`;
  }
  return resolveActuatorChipLabel(group.representative, roleCounts);
}

/** Build tooltip copy for a single or merged actuator pill, listing every merged device name. */
export function resolveActuatorGroupTooltip(
  group: StatusActuatorGroup,
  labels: StatusLocaleStrings,
  lang: string | null | undefined,
): string {
  if (group.count <= 1) {
    return resolveActuatorChipTooltip(group.representative, labels, lang);
  }
  const actualLabel =
    typeof group.representative.actual_label === "string"
      ? group.representative.actual_label.trim()
      : "";
  const memberParts = group.chips
    .map((chip) => {
      const name = chip.name.trim() || chip.role_label.trim();
      return name && actualLabel ? `${name} ${actualLabel}` : name;
    })
    .filter(Boolean);
  const reason =
    typeof group.representative.reason_label === "string"
      ? group.representative.reason_label.trim()
      : "";
  const base = memberParts.join(" · ");
  if (!reason) return base;
  return base ? `${base}${formatDashSep(lang)}${reason}` : reason;
}

export type MobileClimateKind = "vpd" | "temp" | "rh";

export interface StatusMobileClimateReading {
  readonly kind: MobileClimateKind;
  readonly entityId: string;
  readonly icon: string;
  readonly valueText: string;
  readonly unavailable: boolean;
}

const _STATUS_ENTITY_SUFFIX_RE = /^sensor\.(.+?)(?:_controller_status|_status)$/i;
const _STABILITY_ENTITY_SUFFIX_RE = /^sensor\.(.+?)_climate_stability_score$/i;

function _deriveGrowboxSensorPrefixes(
  statusEntityId: string | null | undefined,
  stabilityEntityId: string | null | undefined,
): string[] {
  const prefixes: string[] = [];
  for (const [raw, re] of [
    [statusEntityId, _STATUS_ENTITY_SUFFIX_RE],
    [stabilityEntityId, _STABILITY_ENTITY_SUFFIX_RE],
  ] as const) {
    if (typeof raw !== "string") continue;
    const match = re.exec(raw.trim());
    if (match?.[1] && !prefixes.includes(match[1])) {
      prefixes.push(match[1]);
    }
  }
  return prefixes;
}

function _findFirstPresentEntity(
  states: Readonly<Record<string, HassEntityState | undefined>>,
  candidates: readonly (string | null | undefined)[],
): { entityId: string; state: HassEntityState } | null {
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const clean = raw.trim();
    if (!clean) continue;
    const st = _lookupOwnState(states, clean);
    if (st && typeof st.state === "string") {
      return { entityId: clean, state: st };
    }
  }
  return null;
}

export interface MobileClimateEntityOverrides {
  readonly vpdEntity?: string;
  readonly tempEntity?: string;
  readonly rhEntity?: string;
  readonly statusEntityId?: string | null;
  readonly stabilityEntityId?: string | null;
}

/** Resolve live mobile climate entity IDs (explicit overrides first, then growbox sibling sensors). */
export function resolveMobileClimateEntityIds(
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  opts: MobileClimateEntityOverrides,
): { vpd: string | null; temp: string | null; rh: string | null } {
  if (!states) return { vpd: null, temp: null, rh: null };
  const prefixes = _deriveGrowboxSensorPrefixes(opts.statusEntityId, opts.stabilityEntityId);
  const vpd = _findFirstPresentEntity(states, [
    opts.vpdEntity,
    ...prefixes.flatMap((prefix) => [`sensor.${prefix}_leaf_vpd`, `sensor.${prefix}_vpd`]),
  ]);
  const temp = _findFirstPresentEntity(states, [
    opts.tempEntity,
    ...prefixes.flatMap((prefix) => [
      `sensor.${prefix}_canopy_temperature`,
      `sensor.${prefix}_temp`,
    ]),
  ]);
  const rh = _findFirstPresentEntity(states, [
    opts.rhEntity,
    ...prefixes.flatMap((prefix) => [`sensor.${prefix}_canopy_humidity`, `sensor.${prefix}_rh`]),
  ]);
  return {
    vpd: vpd?.entityId ?? null,
    temp: temp?.entityId ?? null,
    rh: rh?.entityId ?? null,
  };
}

/** Read and format live Leaf VPD, Canopy Temp, and Canopy RH for the mobile `<= 520px` climate strip. */
export function resolveMobileClimateReadings(
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  opts: MobileClimateEntityOverrides,
  lang: string | null | undefined,
): StatusMobileClimateReading[] {
  if (!states) return [];
  const ids = resolveMobileClimateEntityIds(states, opts);
  const sp = isGermanLang(lang) ? "\u00a0" : " ";
  const specs: ReadonlyArray<{
    kind: MobileClimateKind;
    entityId: string | null;
    icon: string;
    format: (val: number) => string;
  }> = [
    {
      kind: "vpd",
      entityId: ids.vpd,
      icon: "mdi:leaf-circle-outline",
      format: (val) => `${formatDecimal(val, 2, lang)}${sp}kPa`,
    },
    {
      kind: "temp",
      entityId: ids.temp,
      icon: "mdi:thermometer",
      format: (val) => `${formatDecimal(val, 1, lang)}${sp}°C`,
    },
    {
      kind: "rh",
      entityId: ids.rh,
      icon: "mdi:water-percent",
      format: (val) => formatPercent(val, 1, lang),
    },
  ];

  const readings: StatusMobileClimateReading[] = [];
  for (const spec of specs) {
    if (!spec.entityId) continue;
    const st = _lookupOwnState(states, spec.entityId);
    if (!st || typeof st.state !== "string") continue;
    const num = _parseFiniteNumber(st.state);
    readings.push({
      kind: spec.kind,
      entityId: spec.entityId,
      icon: spec.icon,
      valueText: num !== null ? spec.format(num) : "—",
      unavailable: num === null,
    });
  }
  return readings;
}

/** Return true when `devices_nav` carries a valid safe Lovelace path. */
export function hasValidDevicesNav(nav: StatusDevicesNavSummary | null | undefined): boolean {
  return Boolean(nav && _sanitizeNavPath(nav.path));
}

/** Return true when a telemetry payload has at least one visible cockpit detail block. */
export function hasTelemetryContent(
  data: StatusTelemetryPayload | null | undefined,
  statusState?: string,
): boolean {
  if (!data?.found) return false;
  return Boolean(
    _isFiniteNumber(data.stability_current_pct) ||
      data.limiting_factor === "sensor_unavailable" ||
      _isFiniteNumber(data.co2_ppm) ||
      data.co2_unavailable ||
      _isFiniteNumber(data.live_power_w) ||
      data.live_power_unavailable ||
      data.quiet_hours_active ||
      (data.door_open && statusState !== "paused_door_open") ||
      data.lung_room ||
      hasValidDevicesNav(data.devices_nav) ||
      (Array.isArray(data.actuators) && data.actuators.length > 0),
  );
}
