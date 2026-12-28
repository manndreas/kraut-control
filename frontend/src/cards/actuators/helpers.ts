/**
 * Pure formatting, grouping, and presentation helpers for
 * `custom:kraut-control-actuators-card`.
 */

import { formatRemainingFromIso } from "../../shared/format.ts";
import { formatPriorityBadge } from "../../shared/status.ts";
import type { ActuatorOverviewDevice, ClimateProbeMetric } from "../../types.ts";

export interface ActuatorsCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  scope?: "all" | "tent" | "lung_room";
  show_header?: boolean;
  field_guide_path?: string | null;
  language?: string;
}

export type DivergenceKind = "none" | "ramping" | "held" | "advisory" | "fault";

export interface DeviceStatusDisplay {
  primary: string;
  target: string | null;
  hint: string | null;
  diverging: boolean;
  divergenceKind: DivergenceKind;
}

export interface SingleDeviceItem {
  kind: "single";
  device: ActuatorOverviewDevice;
}

export interface RoleGroupItem {
  kind: "group";
  role: string;
  roleLabel: string;
  icon: string;
  devices: ActuatorOverviewDevice[];
  sharedReason: string | null;
  sharedPriority: string | null;
}

export type GroupedDeviceItem = SingleDeviceItem | RoleGroupItem;

export interface ScopeSection {
  scope: string;
  scopeLabel: string;
  showHeading: boolean;
  items: GroupedDeviceItem[];
}

type StyledActuatorRole =
  | "grow_light"
  | "exhaust_fan"
  | "circulation_fan"
  | "room_ventilation"
  | "humidifier"
  | "dehumidifier"
  | "irrigation_valve"
  | "heater"
  | "cooler"
  | "shading_cover";

const _DEFAULT_ROLE_ACCENT = "var(--primary-color, #03a9f4)";

// Match backend `identifiers.strip_actuator_role_prefix`: non-dotted role + two-part HA entity_id.
const _ROLE_PREFIXED_ENTITY_RE = /^[^.\s:/]+:([^.\s:/]+\.[^.\s:/]+)$/;

// Keep a null-prototype frozen lookup table so untrusted WS role keys cannot hit Object.prototype.
const _ROLE_ACCENT_COLORS: Readonly<Record<StyledActuatorRole, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<StyledActuatorRole, string>, {
    grow_light: "#f59e0b",
    exhaust_fan: "#06b6d4",
    circulation_fan: "#06b6d4",
    room_ventilation: "#06b6d4",
    humidifier: "#3b82f6",
    dehumidifier: "#3b82f6",
    irrigation_valve: "#3b82f6",
    heater: "#f97316",
    cooler: "#38bdf8",
    shading_cover: "#6366f1",
  } as const satisfies Readonly<Record<StyledActuatorRole, string>>),
);

const _IDLE_PRIO_REASONS: ReadonlySet<string> = new Set([
  "idle",
  "optimal",
  "standby",
  "standby_monitoring",
  "dark_period",
  "pulse_complete",
  "target_vwc_reached",
  "shading_open",
  "advisor_observing",
]);

function _trimOrEmpty(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _normalizePriority(raw: string | null | undefined): string | null {
  const trimmed = _trimOrEmpty(raw);
  if (!trimmed) return null;
  return formatPriorityBadge(trimmed) ?? trimmed;
}

function _extractBaseReasonKey(reasonKey: string | null | undefined): string {
  const raw = _trimOrEmpty(reasonKey);
  if (!raw) return "";
  const colonIdx = raw.indexOf(":");
  return (colonIdx === -1 ? raw : raw.slice(0, colonIdx)).trim().toLowerCase();
}

function _labelsVisuallyEqual(a: string, b: string): boolean {
  // Collapse whitespace variants (e.g. NBSP vs ASCII space) so identical values never show arrows.
  return a.replace(/\s+/g, " ") === b.replace(/\s+/g, " ");
}

function _isUnavailableDevice(dev: ActuatorOverviewDevice): boolean {
  return dev.is_unavailable === true || dev.control_state === "unavailable";
}

function _isHeldOrExcludedDevice(dev: ActuatorOverviewDevice): boolean {
  return (
    dev.excluded === true || dev.control_state === "excluded" || dev.control_state === "manual_hold"
  );
}

/** Return the underlying HA `entity_id` from a possibly `role:entity_id` actuator key. */
export function stripActuatorRolePrefix(actuatorId: string): string {
  if (typeof actuatorId !== "string") return "";
  const match = _ROLE_PREFIXED_ENTITY_RE.exec(actuatorId);
  return match ? match[1] : actuatorId;
}

/** Resolve the underlying Home Assistant entity ID for a device row. */
export function resolveDeviceEntityId(
  dev: Pick<ActuatorOverviewDevice, "actuator_id" | "entity_id">,
): string {
  const raw = _trimOrEmpty(dev.entity_id) || _trimOrEmpty(dev.actuator_id);
  return stripActuatorRolePrefix(raw);
}

/**
 * Quantize climate probe readings to displayed precision (0.1 °C temp, 1% RH)
 * so sub-display sensor noise does not trigger redundant fallback WS refreshes.
 */
export function quantizeSensorState(
  rawState: string | undefined,
  metric: ClimateProbeMetric,
): string {
  const trimmed = _trimOrEmpty(rawState);
  if (!trimmed) return "";
  const num = Number(trimmed);
  const quantized = metric === "temp" ? Math.round(num * 10) / 10 : Math.round(num);
  return Number.isFinite(quantized) ? String(quantized) : trimmed;
}

/**
 * Return true when the device's priority tier should be rendered as a colored badge.
 *
 * Idle devices sitting `Off` with calm/target-band-reached reasons should not inherit an
 * alarming `P1` badge from another actuator's mold/dehumidification escalation.
 */
export function shouldShowPriorityBadge(dev: ActuatorOverviewDevice): boolean {
  if (!_normalizePriority(dev.priority)) return false;
  if (isFaultDevice(dev) || _isHeldOrExcludedDevice(dev)) return true;
  if (dev.actual_is_on === true || dev.target_turn_on === true) return true;
  const key = _extractBaseReasonKey(dev.reason_key);
  return Boolean(key && !_IDLE_PRIO_REASONS.has(key));
}

/** Return true when a device currently has an active hardware or controller fault. */
export function isFaultDevice(dev: ActuatorOverviewDevice): boolean {
  return _isUnavailableDevice(dev) || dev.control_state === "mode_conflict";
}

/**
 * Format remaining duration until an ISO UTC timestamp.
 *
 * Uses concise English units by default (`18 min`, `1 h 42 min`, `1 d 3 h`)
 * and localized German units (`18\u00a0Min.`, `1\u00a0Std. 42\u00a0Min.`, `1\u00a0T. 3\u00a0Std.`)
 * for German BCP-47 tags (`de`, `de-DE`, `de_AT`). When `lessThanMinuteLabel`
 * is provided, positive durations under 60 seconds render that label.
 */
export function formatRemainingUntil(
  isoUntil: string | null | undefined,
  nowMs: number,
  lang?: string | null,
  lessThanMinuteLabel?: string,
): string | null {
  return formatRemainingFromIso(_trimOrEmpty(isoUntil), nowMs, lang, {
    style: "spaced",
    includeDays: true,
    lessThanMinuteLabel: _trimOrEmpty(lessThanMinuteLabel) || undefined,
  });
}

/** Return semantic CSS accent color for an active actuator role. */
export function roleAccentColor(role: string): string {
  const key = _trimOrEmpty(role).toLowerCase();
  return Object.hasOwn(_ROLE_ACCENT_COLORS, key)
    ? _ROLE_ACCENT_COLORS[key as StyledActuatorRole]
    : _DEFAULT_ROLE_ACCENT;
}

/** Format capability-honest Actual / Target display without redundant identical arrows. */
export function formatDeviceStatusDisplay(dev: ActuatorOverviewDevice): DeviceStatusDisplay {
  const primary = _trimOrEmpty(dev.actual_label) || "—";
  if (_isUnavailableDevice(dev)) {
    return {
      primary,
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    };
  }
  const target = _trimOrEmpty(dev.target_label);
  const hint = _trimOrEmpty(dev.target_hint) || null;
  const hasTarget = Boolean(dev.has_command && target && target !== "—");
  const sameLabel = hasTarget && _labelsVisuallyEqual(primary, target);
  const converged =
    typeof dev.is_converged === "boolean" ? dev.is_converged : !hasTarget || sameLabel;

  // Guard against identical labels even when backend `is_converged` is false (rounding noise).
  if (hasTarget && !converged && !sameLabel) {
    let divergenceKind: DivergenceKind = "ramping";
    if (isFaultDevice(dev)) {
      divergenceKind = "fault";
    } else if (_isHeldOrExcludedDevice(dev)) {
      divergenceKind = "held";
    } else if (dev.control_state === "advisor" || dev.control_state === "standby") {
      divergenceKind = "advisory";
    }
    return {
      primary,
      target,
      hint,
      diverging: true,
      divergenceKind,
    };
  }
  return {
    primary,
    target: null,
    hint: dev.actual_is_on ? hint : null,
    diverging: false,
    divergenceKind: "none",
  };
}

/**
 * Group actuators by scope (heading only when multi-scope) and by role when >= 2 share a role.
 */
export function groupActuatorDevices(devices: readonly ActuatorOverviewDevice[]): ScopeSection[] {
  if (!Array.isArray(devices) || devices.length === 0) return [];

  const byScope = new Map<
    string,
    { scope: string; label: string; devs: ActuatorOverviewDevice[] }
  >();
  for (const dev of devices) {
    const sc = _trimOrEmpty(dev.scope) || "tent";
    const label = _trimOrEmpty(dev.scope_label) || sc;
    // Irrigation subentries carry per-zone names in scope_label; keep distinct zones separate.
    const bucketKey = sc === "irrigation" ? `zone:${label}` : `scope:${sc}`;
    let bucket = byScope.get(bucketKey);
    if (!bucket) {
      bucket = { scope: sc, label, devs: [] };
      byScope.set(bucketKey, bucket);
    }
    bucket.devs.push(dev);
  }

  const showHeading = byScope.size > 1;
  return Array.from(byScope.values(), (bucket) => {
    const byRole = new Map<string, ActuatorOverviewDevice[]>();
    for (const dev of bucket.devs) {
      const role = _trimOrEmpty(dev.role) || _trimOrEmpty(dev.actuator_id);
      let list = byRole.get(role);
      if (!list) {
        list = [];
        byRole.set(role, list);
      }
      list.push(dev);
    }

    const items: GroupedDeviceItem[] = Array.from(byRole.entries(), ([role, list]) => {
      if (list.length === 1) {
        return { kind: "single", device: list[0] };
      }
      const first = list[0];
      const firstReason = _trimOrEmpty(first.reason_label);
      const allSameReason =
        Boolean(firstReason) && list.every((d) => _trimOrEmpty(d.reason_label) === firstReason);
      const firstPrio = shouldShowPriorityBadge(first) ? _normalizePriority(first.priority) : null;
      const allSamePrio =
        Boolean(firstPrio) &&
        list.every(
          (d) => shouldShowPriorityBadge(d) && _normalizePriority(d.priority) === firstPrio,
        );
      return {
        kind: "group",
        role,
        roleLabel: _trimOrEmpty(first.role_label) || role,
        icon: _trimOrEmpty(first.icon),
        devices: list,
        sharedReason: allSameReason ? firstReason : null,
        sharedPriority: allSamePrio ? firstPrio : null,
      };
    });

    return {
      scope: bucket.scope,
      scopeLabel: bucket.label,
      showHeading,
      items,
    };
  });
}
