/**
 * Pure formatting, grouping, and presentation helpers for
 * `custom:kraut-control-actuators-card`.
 */

import { formatDuration } from "../../shared/format.ts";
import type { ActuatorOverviewDevice } from "../../types.ts";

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

const _IDLE_PRIO_REASONS = new Set([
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

/** Return the underlying HA `entity_id` from a possibly `role:entity_id` actuator key. */
export function stripActuatorRolePrefix(actuatorId: string): string {
  const colonIdx = actuatorId.indexOf(":");
  if (colonIdx !== -1) {
    const remainder = actuatorId.slice(colonIdx + 1);
    if (remainder.includes(".")) return remainder;
  }
  return actuatorId;
}

/** Resolve the underlying Home Assistant entity ID for a device row. */
export function resolveDeviceEntityId(
  dev: Pick<ActuatorOverviewDevice, "actuator_id" | "entity_id">,
): string {
  const raw = (dev.entity_id ?? "").trim();
  return raw || stripActuatorRolePrefix(dev.actuator_id);
}

/**
 * Quantize climate probe readings to displayed precision (0.1 °C temp, 1% RH)
 * so sub-display sensor noise does not trigger redundant fallback WS refreshes.
 */
export function quantizeSensorState(rawState: string | undefined, metric: "temp" | "rh"): string {
  if (rawState === undefined) return "";
  const num = Number(rawState);
  if (!Number.isFinite(num)) return rawState;
  return metric === "temp" ? String(Math.round(num * 10) / 10) : String(Math.round(num));
}

/**
 * Return true when the device's priority tier should be rendered as a colored badge.
 *
 * Idle devices sitting `Off` with calm/target-band-reached reasons should not inherit an
 * alarming `P1` badge from another actuator's mold/dehumidification escalation.
 */
export function shouldShowPriorityBadge(dev: ActuatorOverviewDevice): boolean {
  if (!dev.priority) return false;
  if (isFaultDevice(dev) || dev.excluded || dev.control_state === "manual_hold") return true;
  if (dev.actual_is_on || dev.target_turn_on === true) return true;
  const rawKey = (dev.reason_key ?? "").trim();
  const key = rawKey.includes(":") ? rawKey.slice(0, rawKey.indexOf(":")) : rawKey;
  return Boolean(key && !_IDLE_PRIO_REASONS.has(key));
}

/** Return true when a device currently has an active hardware or controller fault. */
export function isFaultDevice(dev: ActuatorOverviewDevice): boolean {
  return (
    dev.is_unavailable ||
    dev.control_state === "unavailable" ||
    dev.control_state === "mode_conflict"
  );
}

/**
 * Format remaining duration until an ISO UTC timestamp.
 *
 * Uses concise English units by default (`18 min`, `1 h 42 min`, `1 d 3 h`)
 * and localized German units (`18 Min.`, `1 Std. 42 Min.`, `1 T 3 Std.`) when
 * `lang` starts with `"de"`. When `lessThanMinuteLabel` is provided, positive
 * durations under 60 seconds render `< 1 min` / `< 1 Min.`.
 */
export function formatRemainingUntil(
  isoUntil: string | null,
  nowMs: number,
  lang?: string,
  lessThanMinuteLabel?: string,
): string | null {
  if (!isoUntil) return null;
  const targetMs = Date.parse(isoUntil);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return null;
  if (lessThanMinuteLabel && diffMs < 60_000) {
    return lessThanMinuteLabel;
  }
  const diffMin = Math.max(1, Math.ceil(diffMs / 60_000));
  return formatDuration(diffMin * 60, lang, { style: "spaced", includeDays: true });
}

/** Return semantic CSS accent color for an active actuator role. */
export function roleAccentColor(role: string): string {
  switch (role) {
    case "grow_light":
      return "#f59e0b";
    case "exhaust_fan":
    case "circulation_fan":
    case "room_ventilation":
      return "#06b6d4";
    case "humidifier":
    case "dehumidifier":
    case "irrigation_valve":
      return "#3b82f6";
    case "heater":
      return "#f97316";
    case "cooler":
      return "#38bdf8";
    case "shading_cover":
      return "#6366f1";
    default:
      return "var(--primary-color, #03a9f4)";
  }
}

/** Format capability-honest Actual / Target display without redundant identical arrows. */
export function formatDeviceStatusDisplay(dev: ActuatorOverviewDevice): DeviceStatusDisplay {
  if (dev.is_unavailable || dev.control_state === "unavailable") {
    return {
      primary: dev.actual_label,
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    };
  }
  const hasTarget = Boolean(dev.has_command && dev.target_label && dev.target_label !== "—");
  const converged =
    typeof dev.is_converged === "boolean"
      ? dev.is_converged
      : !hasTarget || dev.actual_label === dev.target_label;

  // Guard against identical labels even when backend `is_converged` is false (rounding noise).
  if (hasTarget && !converged && dev.actual_label !== dev.target_label) {
    let divergenceKind: DivergenceKind = "ramping";
    if (isFaultDevice(dev)) {
      divergenceKind = "fault";
    } else if (dev.excluded || dev.control_state === "manual_hold") {
      divergenceKind = "held";
    } else if (dev.control_state === "advisor" || dev.control_state === "standby") {
      divergenceKind = "advisory";
    }
    return {
      primary: dev.actual_label,
      target: dev.target_label,
      hint: dev.target_hint ?? null,
      diverging: true,
      divergenceKind,
    };
  }
  return {
    primary: dev.actual_label,
    target: null,
    hint: dev.actual_is_on ? (dev.target_hint ?? null) : null,
    diverging: false,
    divergenceKind: "none",
  };
}

/**
 * Group actuators by scope (heading only when multi-scope) and by role when >= 2 share a role.
 */
export function groupActuatorDevices(devices: ActuatorOverviewDevice[]): ScopeSection[] {
  const scopeOrder: string[] = [];
  const byScope = new Map<
    string,
    { scope: string; label: string; devs: ActuatorOverviewDevice[] }
  >();
  for (const dev of devices) {
    const sc = dev.scope || "tent";
    const label = dev.scope_label || sc;
    // Irrigation subentries carry per-zone names in scope_label; keep distinct zones separate.
    const bucketKey = sc === "irrigation" ? `${sc}\0${label}` : sc;
    let bucket = byScope.get(bucketKey);
    if (!bucket) {
      bucket = { scope: sc, label, devs: [] };
      byScope.set(bucketKey, bucket);
      scopeOrder.push(bucketKey);
    }
    bucket.devs.push(dev);
  }

  const showHeading = scopeOrder.length > 1;
  return scopeOrder.map((bucketKey) => {
    const bucket = byScope.get(bucketKey)!;
    const roleOrder: string[] = [];
    const byRole = new Map<string, ActuatorOverviewDevice[]>();
    for (const dev of bucket.devs) {
      const r = dev.role || dev.actuator_id;
      let list = byRole.get(r);
      if (!list) {
        list = [];
        byRole.set(r, list);
        roleOrder.push(r);
      }
      list.push(dev);
    }

    const items: GroupedDeviceItem[] = roleOrder.map((r) => {
      const list = byRole.get(r)!;
      if (list.length === 1) {
        return { kind: "single", device: list[0] };
      }
      const first = list[0];
      const allSameReason =
        Boolean(first.reason_label) && list.every((d) => d.reason_label === first.reason_label);
      const allSamePrio =
        shouldShowPriorityBadge(first) &&
        list.every((d) => shouldShowPriorityBadge(d) && d.priority === first.priority);
      return {
        kind: "group",
        role: r,
        roleLabel: first.role_label || r,
        icon: first.icon,
        devices: list,
        sharedReason: allSameReason ? first.reason_label : null,
        sharedPriority: allSamePrio ? first.priority : null,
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
