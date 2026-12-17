/**
 * Live Regulated Devices & Per-Device Exclusion Card
 * (`custom:kraut-control-actuators-card`).
 *
 * Features (P4 redesign):
 * - Responsive container-query (`@container`) layout: 6-column table on desktop
 *   (`>= 680px`) and clean 2-line divider list on mobile (`< 680px`), no box-in-box.
 * - Role-colored icons when active, muted when off, amber when paused/hold, red on
 *   fault, plus subtle active status dot (respecting `prefers-reduced-motion`).
 * - Capability-honest Actual / Target display: single clean value when converged,
 *   highlighted `Actual → Target` arrow only on real divergence, no fake percentages
 *   for binary smart plugs.
 * - Composite Meltem KWL ventilation display (`In 20% · Out 20%`) with one pause control.
 * - Scope headings (`scope: "all"`) & visual grouping for `>= 2` same-role devices.
 * - Compact `36×36px` icon-only Pause / Resume / Extend (`+`) buttons and scope-isolated
 *   "Resume all" button (never calls global `resume_autopilot`).
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_DIVIDER_LIST_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  ActuatorOverviewDevice,
  ActuatorOverviewPayload,
  HomeAssistant,
} from "../types.ts";

export interface ActuatorsCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  scope?: "all" | "tent" | "lung_room";
  show_header?: boolean;
  language?: string;
}

export interface DeviceStatusDisplay {
  primary: string;
  target: string | null;
  hint: string | null;
  diverging: boolean;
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

/** Format remaining duration until an ISO UTC timestamp cleanly (e.g. ``18 min``, ``1 h 42 min``, ``1 d 2 h``). */
export function formatRemainingUntil(
  isoUntil: string | null,
  nowMs: number,
): string | null {
  if (!isoUntil) return null;
  const targetMs = Date.parse(isoUntil);
  if (!Number.isFinite(targetMs)) return null;
  const diffMin = Math.max(1, Math.ceil((targetMs - nowMs) / 60000));
  if (diffMin < 60) {
    return `${diffMin} min`;
  }
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours < 24) {
    return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
  }
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days} d ${remH} h` : `${days} d`;
}

/** Return semantic CSS accent color for an active actuator role (W-13). */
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
    case "co2_valve":
      return "#10b981";
    default:
      return "var(--primary-color, #03a9f4)";
  }
}

/** Format capability-honest Actual / Target display without redundant identical arrows (W-14). */
export function formatDeviceStatusDisplay(
  dev: ActuatorOverviewDevice,
): DeviceStatusDisplay {
  if (dev.is_unavailable) {
    return {
      primary: dev.actual_label,
      target: null,
      hint: null,
      diverging: false,
    };
  }
  const hasTarget = Boolean(
    dev.has_command && dev.target_label && dev.target_label !== "—",
  );
  const converged =
    typeof dev.is_converged === "boolean"
      ? dev.is_converged
      : !hasTarget || dev.actual_label === dev.target_label;

  if (hasTarget && !converged && dev.actual_label !== dev.target_label) {
    return {
      primary: dev.actual_label,
      target: dev.target_label,
      hint: dev.target_hint ?? null,
      diverging: true,
    };
  }
  return {
    primary: dev.actual_label,
    target: null,
    hint: dev.actual_is_on ? (dev.target_hint ?? null) : null,
    diverging: false,
  };
}

/** Group actuators by scope (heading only when multi-scope) and by role when >= 2 share a role (W-12). */
export function groupActuatorDevices(
  devices: ActuatorOverviewDevice[],
): ScopeSection[] {
  const scopeOrder: string[] = [];
  const byScope = new Map<
    string,
    { label: string; devs: ActuatorOverviewDevice[] }
  >();
  for (const dev of devices) {
    const sc = dev.scope || "tent";
    let bucket = byScope.get(sc);
    if (!bucket) {
      bucket = { label: dev.scope_label || sc, devs: [] };
      byScope.set(sc, bucket);
      scopeOrder.push(sc);
    }
    bucket.devs.push(dev);
  }

  const showHeading = scopeOrder.length > 1;
  return scopeOrder.map((sc) => {
    const bucket = byScope.get(sc)!;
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
        Boolean(first.reason_label) &&
        list.every((d) => d.reason_label === first.reason_label);
      const allSamePrio =
        Boolean(first.priority) &&
        list.every((d) => d.priority === first.priority);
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
      scope: sc,
      scopeLabel: bucket.label,
      showHeading,
      items,
    };
  });
}

function priorityClass(priority: string | null): string {
  switch (priority) {
    case "P0":
      return "prio-p0";
    case "P1":
      return "prio-p1";
    case "P2":
      return "prio-p2";
    case "P3":
      return "prio-p3";
    case "P4":
      return "prio-p4";
    default:
      return "prio-none";
  }
}

const _POWER_REFRESH_THROTTLE_MS = 2500;
const _PERIODIC_REFRESH_MS = 30000;

/** Quantize numeric power sensor readings to 0.5 W buckets so sub-0.5 W jitter does not spam WS calls. */
export function quantizePowerState(rawState: string | undefined): string {
  if (rawState === undefined) return "";
  const num = Number(rawState);
  if (Number.isFinite(num)) {
    return String(Math.round(num * 2) / 2);
  }
  return rawState;
}

function _unrefTimer(timer: unknown): void {
  const handle = timer as { unref?: () => void } | null;
  handle?.unref?.();
}

export class KrautControlActuatorsCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_DIVIDER_LIST_STYLES,
    css`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }

      .ac-wrap {
        container-type: inline-size;
        container-name: ac-card;
      }

      .ac-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }

      .ac-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }

      .ac-summary-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin-bottom: 8px;
      }

      .ac-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
      }

      .ac-badge.is-amber {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--primary-text-color);
      }

      .ac-resume-all-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 10px;
        border-radius: var(--kc-radius-pill);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 58%, transparent);
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }

      .ac-resume-all-btn ha-icon {
        --mdc-icon-size: 14px;
      }

      .ac-resume-all-btn:hover:not(:disabled) {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 26%,
          transparent
        );
      }

      .ac-resume-all-btn:disabled {
        opacity: 0.55;
        cursor: default;
      }

      .ac-safety-note {
        font-size: var(--kc-font-xs);
        line-height: var(--kc-lh-normal);
        color: var(--secondary-text-color);
        padding: 7px 10px;
        border-radius: var(--kc-radius-s);
        margin-bottom: 8px;
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 10%,
          transparent
        );
        border-left: 3px solid var(--warning-color, #ff9800);
      }

      .ac-scope-heading {
        font-size: var(--kc-font-xs);
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--secondary-text-color);
        padding: 10px 6px 4px;
      }

      .ac-scope-section:first-of-type .ac-scope-heading {
        padding-top: 2px;
      }

      /* Desktop table header (hidden on mobile < 680px) */
      .ac-table-head {
        display: none;
      }

      .ac-list {
        display: flex;
        flex-direction: column;
      }

      /* Mobile-first 2-line divider row (no box-in-box borders) */
      .ac-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "ident actions"
          "meta meta"
          "menu menu";
        align-items: center;
        column-gap: 8px;
        row-gap: 4px;
        padding: 9px 6px;
        border-top: 1px solid var(--kc-divider);
        background: transparent;
        transition: background-color 0.15s ease;
      }

      .ac-scope-section .ac-list > .ac-row:first-child,
      .ac-scope-section .ac-list > .ac-group:first-child > .ac-group-head {
        border-top: none;
      }

      .ac-row:hover {
        background: var(--kc-hover-bg);
      }

      .ac-row.is-excluded {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 9%,
          transparent
        );
      }

      .ac-row.is-hold {
        background: color-mix(in srgb, #fb8c00 8%, transparent);
      }

      .ac-row.is-fault {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 9%,
          transparent
        );
      }

      /* Grouped same-role header & subrows (W-12) */
      .ac-group-head {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "ident prio"
          "reason reason";
        align-items: center;
        column-gap: 8px;
        row-gap: 2px;
        padding: 9px 6px 5px;
        border-top: 1px solid var(--kc-divider);
        color: var(--primary-text-color);
      }

      .ac-group-ident {
        grid-area: ident;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }

      .ac-group-title {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
      }

      .ac-group-count {
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
        padding: 1px 6px;
        border-radius: var(--kc-radius-pill);
        background: var(--kc-surface-subtle);
      }

      .ac-group-reason {
        grid-area: reason;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        padding-left: 28px;
      }

      .ac-group-prio {
        grid-area: prio;
        justify-self: end;
      }

      .ac-row.is-subrow {
        padding-top: 7px;
        padding-bottom: 7px;
        padding-left: 26px;
        border-top: 1px solid
          color-mix(in srgb, var(--kc-divider) 65%, transparent);
        position: relative;
      }

      .ac-row.is-subrow::before {
        content: "";
        position: absolute;
        left: 14px;
        top: 6px;
        bottom: 6px;
        width: 2px;
        border-radius: 2px;
        background: var(--kc-divider);
      }

      .ac-ident {
        grid-area: ident;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        background: none;
        border: none;
        padding: 0;
        margin: 0;
        text-align: left;
        color: inherit;
        cursor: pointer;
        font: inherit;
      }

      .ac-ident:hover .ac-name {
        text-decoration: underline;
      }

      .ac-icon {
        --mdc-icon-size: 20px;
        flex: 0 0 auto;
        color: var(--ac-icon-color, var(--primary-color, #03a9f4));
        transition: color 0.18s ease;
      }

      .ac-icon.is-off {
        color: var(--disabled-text-color, rgba(127, 127, 127, 0.55));
      }

      .ac-icon.is-paused {
        color: var(--warning-color, #ff9800);
      }

      .ac-icon.is-fault {
        color: var(--error-color, #e53935);
      }

      .ac-ident-text {
        min-width: 0;
      }

      .ac-name {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .ac-sub {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        line-height: 1.25;
        margin-top: 1px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      /* Mobile meta wrapper (flattens via display:contents on desktop >= 680px) */
      .ac-meta {
        grid-area: meta;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 10px;
        padding-left: 28px;
        font-size: var(--kc-font-s);
        line-height: 1.35;
      }

      .ac-row.is-subrow .ac-meta {
        padding-left: 0;
      }

      .ac-status-cell {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-variant-numeric: tabular-nums;
        font-size: var(--kc-font-s);
        font-weight: 500;
        min-width: 0;
        flex-wrap: wrap;
      }

      .ac-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex: 0 0 auto;
        background: rgba(127, 127, 127, 0.42);
      }

      .ac-dot.is-on {
        background: #22c55e;
      }

      .ac-dot.is-pulse {
        box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.55);
        animation: kc-dot-pulse 2.4s ease-out infinite;
      }

      .ac-dot.is-paused {
        background: var(--warning-color, #ff9800);
      }

      .ac-dot.is-fault {
        background: var(--error-color, #e53935);
      }

      @keyframes kc-dot-pulse {
        0% {
          box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.55);
        }
        70% {
          box-shadow: 0 0 0 6px rgba(34, 197, 94, 0);
        }
        100% {
          box-shadow: 0 0 0 0 rgba(34, 197, 94, 0);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .ac-dot.is-pulse {
          animation: none;
        }
        .ac-row,
        .ac-icon,
        .ac-icon-btn,
        .ac-resume-all-btn {
          transition: none;
        }
      }

      .ac-val-actual {
        color: var(--primary-text-color);
      }

      .ac-arrow {
        color: var(--warning-color, #ff9800);
        font-weight: 700;
      }

      .ac-val-target {
        color: var(--warning-color, #ed6c02);
        font-weight: 600;
      }

      .ac-val-hint {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        font-weight: 400;
      }

      .ac-power-cell {
        font-size: var(--kc-font-xs);
        font-variant-numeric: tabular-nums;
        color: var(--secondary-text-color);
        white-space: nowrap;
      }

      .ac-power-cell.is-empty {
        display: none;
      }

      .ac-reason-cell {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        min-width: 0;
        overflow-wrap: anywhere;
      }

      .ac-prio-cell {
        display: inline-flex;
        align-items: center;
      }

      .ac-prio {
        display: inline-block;
        padding: 1px 6px;
        border-radius: var(--kc-radius-s);
        font-size: var(--kc-font-xs);
        font-weight: 700;
        letter-spacing: 0.02em;
        line-height: 1.4;
      }

      .prio-p0 {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 20%,
          transparent
        );
        color: var(--error-color, #e53935);
      }

      .prio-p1 {
        background: color-mix(in srgb, #f4511e 18%, transparent);
        color: #f4511e;
      }

      .prio-p2 {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #e65100);
      }

      .prio-p3 {
        background: color-mix(in srgb, #26a69a 18%, transparent);
        color: color-mix(in srgb, #00897b 65%, var(--primary-text-color));
      }

      .prio-p4 {
        background: color-mix(in srgb, #5c6bc0 18%, transparent);
        color: color-mix(in srgb, #5c6bc0 65%, var(--primary-text-color));
      }

      .prio-none {
        background: var(
          --secondary-background-color,
          rgba(127, 127, 127, 0.14)
        );
        color: var(--secondary-text-color);
      }

      /* Actions cell with 36x36 icon-only buttons (W-11 & W-20) */
      .ac-actions {
        grid-area: actions;
        display: inline-flex;
        align-items: center;
        justify-content: flex-end;
        gap: 4px;
      }

      .ac-ctrl-pill {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px 7px;
        border-radius: var(--kc-radius-pill);
        font-size: 0.72rem;
        font-weight: 600;
        white-space: nowrap;
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--primary-text-color);
      }

      .ac-icon-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
        padding: 0;
        border-radius: 50%;
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color);
        cursor: pointer;
        flex: 0 0 auto;
        transition:
          background-color 0.15s ease,
          color 0.15s ease,
          border-color 0.15s ease;
      }

      .ac-icon-btn ha-icon {
        --mdc-icon-size: 18px;
      }

      .ac-icon-btn:hover:not(:disabled) {
        background: var(--kc-hover-bg);
        color: var(--primary-text-color);
        border-color: var(--kc-divider);
      }

      .ac-icon-btn[aria-expanded="true"] {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--warning-color, #ed6c02);
        border-color: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 45%,
          transparent
        );
      }

      .ac-icon-btn.is-resume {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #ed6c02);
        border-color: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 50%,
          transparent
        );
      }

      .ac-icon-btn.is-resume:hover:not(:disabled) {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 30%,
          transparent
        );
      }

      .ac-icon-btn:disabled {
        opacity: 0.45;
        cursor: default;
      }

      button:focus-visible {
        outline: 2px solid var(--primary-color, #03a9f4);
        outline-offset: 2px;
      }

      .ac-menu {
        grid-area: menu;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        padding-top: 6px;
        margin-top: 2px;
        border-top: 1px dashed var(--kc-divider);
      }

      .ac-menu-btn {
        appearance: none;
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 50%, transparent);
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 12%,
          transparent
        );
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-s);
        padding: 5px 10px;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        font-family: inherit;
      }

      .ac-menu-btn:hover:not(:disabled) {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 24%,
          transparent
        );
      }

      .ac-menu-btn.is-cancel {
        border-color: var(--kc-border-strong);
        background: transparent;
        color: var(--secondary-text-color);
      }

      .ac-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }

      .ac-error {
        font-size: var(--kc-font-s);
        color: var(--error-color, #d9534f);
        margin-bottom: 6px;
      }

      /* Desktop 6-column table layout via Container Query (W-15) */
      @container ac-card (min-width: 680px) {
        .ac-table-head {
          display: grid;
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          align-items: center;
          column-gap: 10px;
          padding: 4px 8px 7px;
          border-bottom: 1px solid var(--kc-divider);
          font-size: var(--kc-font-xs);
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          color: var(--secondary-text-color);
        }

        .ac-th-power {
          text-align: right;
        }

        .ac-th-prio {
          text-align: center;
        }

        .ac-th-action {
          text-align: right;
        }

        .ac-row {
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          grid-template-areas:
            "ident status power reason prio actions"
            "menu menu menu menu menu menu";
          column-gap: 10px;
          row-gap: 0;
          padding: 7px 8px;
        }

        .ac-meta {
          display: contents;
        }

        .ac-status-cell {
          grid-area: status;
        }

        .ac-power-cell {
          grid-area: power;
          text-align: right;
          display: block;
        }

        .ac-power-cell.is-empty {
          display: block;
          opacity: 0.45;
        }

        .ac-reason-cell {
          grid-area: reason;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 5px;
        }

        .ac-prio-cell {
          grid-area: prio;
          justify-content: center;
        }

        .ac-group-head {
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          grid-template-areas: "ident . . reason prio .";
          column-gap: 10px;
          padding: 8px 8px 4px;
        }

        .ac-group-reason {
          padding-left: 0;
        }

        .ac-group-prio {
          justify-self: center;
        }

        .ac-row.is-subrow {
          padding-left: 8px;
        }

        .ac-row.is-subrow .ac-ident {
          padding-left: 20px;
        }

        .ac-row.is-subrow::before {
          left: 17px;
        }

        .ac-menu {
          margin-top: 6px;
        }
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _actionError: { state: true },
    _openMenuId: { state: true },
    _openMenuMode: { state: true },
    _busyIds: { state: true },
    _resumingAll: { state: true },
    _nowMs: { state: true },
  };

  static getStubConfig(): ActuatorsCardConfig {
    return {
      type: "custom:kraut-control-actuators-card",
      show_header: true,
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastCoreWatchKey = "";
  private _lastPowerWatchKey = "";
  private _lastPowerRefreshMs = 0;
  private _powerDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private _fetchSeq = 0;
  private _retryAfterMs = 0;
  private _timerId: ReturnType<typeof setInterval> | null = null;

  declare private _config: ActuatorsCardConfig;
  declare private _data: ActuatorOverviewPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _actionError: string | null;
  declare private _openMenuId: string | null;
  declare private _openMenuMode: "pause" | "extend";
  declare private _busyIds: Set<string>;
  declare private _resumingAll: boolean;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._actionError = null;
    this._openMenuId = null;
    this._openMenuMode = "pause";
    this._busyIds = new Set();
    this._resumingAll = false;
    this._nowMs = Date.now();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._timerId === null) {
      this._timerId = setInterval(() => {
        this._nowMs = Date.now();
        if (
          this._hass &&
          !this._loading &&
          Date.now() >= this._retryAfterMs &&
          (typeof document === "undefined" || !document.hidden)
        ) {
          void this._maybeRefresh(true);
        }
      }, _PERIODIC_REFRESH_MS);
      _unrefTimer(this._timerId);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
    if (this._powerDebounceTimer !== null) {
      clearTimeout(this._powerDebounceTimer);
      this._powerDebounceTimer = null;
    }
  }

  setConfig(config: ActuatorsCardConfig): void {
    this._config = config || {};
    this._lastCoreWatchKey = "";
    this._lastPowerWatchKey = "";
    this._retryAfterMs = 0;
    if (this._hass) {
      void this._maybeRefresh();
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (hass) {
      void this._maybeRefresh();
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    const count = this._data?.devices?.length ?? 3;
    return Math.max(3, Math.min(8, 1 + Math.ceil(count * 0.7)));
  }

  getGridOptions(): { columns: number | string; rows: string } {
    return { columns: 12, rows: "auto" };
  }

  private _resolvedLang(): string {
    return (
      this._config.language ||
      this._hass?.locale?.language ||
      this._hass?.language ||
      "en"
    );
  }

  private _computeCoreWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const scope = this._config.scope || "all";
    const states = this._hass?.states;
    const statusEid = this._data?.status_entity_id || cfgEntity;
    const roomEid = this._data?.lung_room_status_entity_id || "";
    const parts: string[] = [lang, growbox, cfgEntity, scope];
    if (statusEid && states && states[statusEid]) {
      const s = states[statusEid];
      parts.push(
        s?.state ?? "",
        String(s?.last_updated ?? ""),
        String(s?.attributes?.reason_key ?? ""),
        String(s?.attributes?.excluded_actuators_count ?? ""),
        String(s?.attributes?.manual_override_active ?? ""),
      );
    }
    if (roomEid && states && states[roomEid]) {
      const rs = states[roomEid];
      parts.push(rs?.state ?? "", String(rs?.last_updated ?? ""));
    }
    if (this._data?.devices && states) {
      for (const dev of this._data.devices) {
        const ds = states[dev.actuator_id];
        if (ds) {
          parts.push(
            `${dev.actuator_id}=${ds.state}:${String(ds.attributes?.percentage ?? ds.attributes?.brightness ?? "")}:${String(ds.attributes?.hvac_action ?? "")}:${String(ds.attributes?.temperature ?? "")}`,
          );
        }
        if (dev.extract_entity_id) {
          const es = states[dev.extract_entity_id];
          if (es) {
            parts.push(
              `${dev.extract_entity_id}=${es.state}:${String(es.attributes?.percentage ?? "")}`,
            );
          }
        }
      }
    }
    return parts.join("|");
  }

  private _computePowerWatchKey(): string {
    const states = this._hass?.states;
    if (!this._data?.devices || !states) return "";
    const parts: string[] = [];
    const seen = new Set<string>();
    for (const dev of this._data.devices) {
      const pid = dev.power_sensor_entity_id;
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      const ps = states[pid];
      if (ps) {
        parts.push(`${pid}=${quantizePowerState(ps.state)}`);
      }
    }
    return parts.join("|");
  }

  private async _maybeRefresh(force = false): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextCoreKey = this._computeCoreWatchKey();
    const nextPowerKey = this._computePowerWatchKey();
    const coreChanged = nextCoreKey !== this._lastCoreWatchKey;
    const powerChanged = nextPowerKey !== this._lastPowerWatchKey;

    if (!force && !coreChanged && !powerChanged) {
      if (
        this._data !== null ||
        this._loading ||
        Date.now() < this._retryAfterMs
      ) {
        return;
      }
    }

    if (!force && !coreChanged && powerChanged && this._data !== null) {
      const now = Date.now();
      const elapsed = now - this._lastPowerRefreshMs;
      if (elapsed < _POWER_REFRESH_THROTTLE_MS) {
        if (this._powerDebounceTimer === null) {
          this._powerDebounceTimer = setTimeout(() => {
            this._powerDebounceTimer = null;
            this._lastPowerRefreshMs = Date.now();
            void this._maybeRefresh(true);
          }, _POWER_REFRESH_THROTTLE_MS - elapsed);
          _unrefTimer(this._powerDebounceTimer);
        }
        return;
      }
      this._lastPowerRefreshMs = now;
    }

    if (this._powerDebounceTimer !== null) {
      clearTimeout(this._powerDebounceTimer);
      this._powerDebounceTimer = null;
    }
    this._lastCoreWatchKey = nextCoreKey;
    this._lastPowerWatchKey = nextPowerKey;

    const seq = ++this._fetchSeq;
    this._loading = true;
    this._error = null;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/actuator_overview",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) {
        wsMsg.growbox = this._config.growbox;
      }
      if (this._config.entity) {
        wsMsg.entity_id = this._config.entity;
      }
      if (this._config.scope) {
        wsMsg.scope = this._config.scope;
      }
      const payload = await this._hass.callWS<ActuatorOverviewPayload>(wsMsg);
      if (seq !== this._fetchSeq) return;
      this._data = payload;
      this._nowMs = Date.now();
      this._retryAfterMs = 0;
      this._lastCoreWatchKey = this._computeCoreWatchKey();
      this._lastPowerWatchKey = this._computePowerWatchKey();
    } catch (err) {
      if (seq !== this._fetchSeq) return;
      this._error = extractHaErrorMessage(err);
      this._retryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._fetchSeq) {
        this._loading = false;
      }
    }
  }

  private _lbl(key: string, fallback: string): string {
    return this._data?.labels?.[key] ?? fallback;
  }

  private _openMoreInfo(entityId: string): void {
    this.dispatchEvent(
      new CustomEvent("hass-more-info", {
        bubbles: true,
        composed: true,
        detail: { entityId },
      }),
    );
  }

  private async _callExclusionService(
    statusEid: string,
    serviceData: Record<string, unknown>,
  ): Promise<void> {
    if (!this._hass) return;
    if (typeof this._hass.callService === "function") {
      await this._hass.callService(
        "kraut_control",
        "set_actuator_exclusion",
        serviceData,
        { entity_id: statusEid },
      );
    } else {
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "set_actuator_exclusion",
        service_data: serviceData,
        target: { entity_id: statusEid },
      });
    }
  }

  private async _setExclusion(
    actuatorId: string,
    excluded: boolean,
    durationMinutes?: number,
    extend = false,
  ): Promise<void> {
    const statusEid = this._data?.status_entity_id || this._config.entity;
    if (!this._hass || !statusEid || this._busyIds.has(actuatorId)) return;
    const nextBusy = new Set(this._busyIds);
    nextBusy.add(actuatorId);
    this._busyIds = nextBusy;
    this._actionError = null;
    this._openMenuId = null;
    const serviceData: Record<string, unknown> = {
      actuator_entity_id: actuatorId,
      excluded,
    };
    if (excluded && typeof durationMinutes === "number") {
      serviceData.duration_minutes = durationMinutes;
      if (extend) {
        serviceData.extend = true;
      }
    }
    try {
      await this._callExclusionService(statusEid, serviceData);
      if (excluded && extend) {
        showToast(this._lbl("extended_toast", "Pause extended."), {
          host: this,
          kind: "success",
        });
      }
      await this._maybeRefresh(true);
    } catch (err) {
      this._actionError = extractHaErrorMessage(err);
    } finally {
      const doneBusy = new Set(this._busyIds);
      doneBusy.delete(actuatorId);
      this._busyIds = doneBusy;
    }
  }

  /** Scope-isolated Resume All (W-16): resumes ONLY paused/held actuators in this card's scope. */
  private async _resumeAllInScope(): Promise<void> {
    const statusEid = this._data?.status_entity_id || this._config.entity;
    const devices = this._data?.devices ?? [];
    if (!this._hass || !statusEid || this._resumingAll) return;
    const pausedIds = devices
      .filter((d) => d.excluded || d.control_state === "manual_hold")
      .map((d) => d.actuator_id);
    if (pausedIds.length === 0) return;

    this._resumingAll = true;
    this._actionError = null;
    this._openMenuId = null;
    const nextBusy = new Set(this._busyIds);
    for (const id of pausedIds) nextBusy.add(id);
    this._busyIds = nextBusy;

    let resumed = 0;
    try {
      for (const actId of pausedIds) {
        await this._callExclusionService(statusEid, {
          actuator_entity_id: actId,
          excluded: false,
        });
        resumed += 1;
      }
      if (resumed > 0) {
        showToast(
          this._lbl(
            "resumed_all_toast",
            "Resumed {count} paused device(s).",
          ).replace("{count}", String(resumed)),
          { host: this, kind: "success" },
        );
      }
      await this._maybeRefresh(true);
    } catch (err) {
      this._actionError = extractHaErrorMessage(err);
      if (resumed > 0) {
        await this._maybeRefresh(true);
      }
    } finally {
      const doneBusy = new Set(this._busyIds);
      for (const id of pausedIds) doneBusy.delete(id);
      this._busyIds = doneBusy;
      this._resumingAll = false;
    }
  }

  private _toggleMenu(actuatorId: string, mode: "pause" | "extend"): void {
    if (this._openMenuId === actuatorId && this._openMenuMode === mode) {
      this._openMenuId = null;
      return;
    }
    this._openMenuId = actuatorId;
    this._openMenuMode = mode;
  }

  private _renderDurationMenu(
    dev: ActuatorOverviewDevice,
    busy: boolean,
  ): TemplateResult {
    const isExtend = this._openMenuMode === "extend";
    return html`
      <div class="ac-menu" data-menu-mode="${this._openMenuMode}">
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${busy}
          @click=${() =>
            this._setExclusion(dev.actuator_id, true, 30, isExtend)}
        >
          ${isExtend
            ? this._lbl("opt_plus_30m", "+30 min")
            : this._lbl("opt_30m", "30 min")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${busy}
          @click=${() =>
            this._setExclusion(dev.actuator_id, true, 120, isExtend)}
        >
          ${isExtend
            ? this._lbl("opt_plus_2h", "+2 h")
            : this._lbl("opt_2h", "2 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${busy}
          @click=${() =>
            this._setExclusion(dev.actuator_id, true, 1440, isExtend)}
        >
          ${isExtend
            ? this._lbl("opt_plus_24h", "+24 h")
            : this._lbl("opt_24h", "24 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${busy}
          @click=${() =>
            this._setExclusion(dev.actuator_id, true, undefined, false)}
        >
          ${this._lbl("opt_indefinite", "Until resumed")}
        </button>
        <button
          type="button"
          class="ac-menu-btn is-cancel"
          @click=${() => {
            this._openMenuId = null;
          }}
        >
          ${this._lbl("cancel_btn", "Cancel")}
        </button>
      </div>
    `;
  }

  private _renderDeviceRow(
    dev: ActuatorOverviewDevice,
    opts?: {
      isSubrow?: boolean;
      hideSharedReason?: boolean;
      hideSharedPrio?: boolean;
    },
  ): TemplateResult {
    const isSubrow = Boolean(opts?.isSubrow);
    const isExcluded = dev.excluded;
    const isHold = dev.control_state === "manual_hold";
    const isFault =
      dev.control_state === "unavailable" ||
      dev.control_state === "mode_conflict";
    const isPausedOrHold = isExcluded || isHold;

    const rowClasses = ["ac-row"];
    if (isSubrow) rowClasses.push("is-subrow");
    if (isExcluded) rowClasses.push("is-excluded");
    else if (isHold) rowClasses.push("is-hold");
    else if (isFault) rowClasses.push("is-fault");

    const busy = this._busyIds.has(dev.actuator_id) || this._resumingAll;
    const menuOpen = this._openMenuId === dev.actuator_id;
    const pauseMenuOpen = menuOpen && this._openMenuMode === "pause";
    const extendMenuOpen = menuOpen && this._openMenuMode === "extend";

    // W-13: icon class & role accent color
    const iconClasses = ["ac-icon"];
    if (isFault) iconClasses.push("is-fault");
    else if (isPausedOrHold) iconClasses.push("is-paused");
    else if (!dev.actual_is_on) iconClasses.push("is-off");

    const dotClasses = ["ac-dot"];
    if (isFault) dotClasses.push("is-fault");
    else if (isPausedOrHold) dotClasses.push("is-paused");
    else if (dev.actual_is_on) {
      dotClasses.push("is-on");
      if (dev.control_state === "active") {
        dotClasses.push("is-pulse");
      }
    }

    let ctrlPill: TemplateResult | typeof nothing = nothing;
    if (isExcluded) {
      const rem = formatRemainingUntil(dev.excluded_until, this._nowMs);
      const text = rem
        ? this._lbl("paused_remaining", "Paused · {duration}").replace(
            "{duration}",
            rem,
          )
        : this._lbl("paused_indefinite", "Paused · Manual");
      ctrlPill = html`<span class="ac-ctrl-pill">⏸ ${text}</span>`;
    } else if (isHold) {
      const rem = formatRemainingUntil(dev.manual_hold_until, this._nowMs);
      const text = rem
        ? this._lbl("hold_remaining", "Hold · {duration}").replace(
            "{duration}",
            rem,
          )
        : dev.control_state_label;
      ctrlPill = html`<span class="ac-ctrl-pill">✋ ${text}</span>`;
    }

    const status = formatDeviceStatusDisplay(dev);
    const hasPower = typeof dev.power_w === "number";
    const showReason = !opts?.hideSharedReason || isPausedOrHold || isFault;
    const showPrio = Boolean(dev.priority && (!opts?.hideSharedPrio || isFault));

    const pauseLabel = this._lbl("pause_btn", "Pause");
    const resumeLabel = this._lbl("resume_btn", "Resume");
    const extendLabel = this._lbl("extend_btn", "Extend pause");

    return html`
      <div
        class="${rowClasses.join(" ")}"
        data-actuator-id="${dev.actuator_id}"
        style="--ac-icon-color: ${roleAccentColor(dev.role)};"
      >
        <button
          type="button"
          class="ac-ident"
          @click=${() => this._openMoreInfo(dev.actuator_id)}
          title="${dev.actuator_id}"
        >
          ${!isSubrow
            ? html`<ha-icon
                class="${iconClasses.join(" ")}"
                icon="${dev.icon}"
              ></ha-icon>`
            : nothing}
          <div class="ac-ident-text">
            <div class="ac-name">${dev.name}</div>
            ${!isSubrow
              ? html`<div class="ac-sub">${dev.role_label}</div>`
              : nothing}
          </div>
        </button>

        <div class="ac-meta">
          <div class="ac-status-cell">
            <span class="${dotClasses.join(" ")}" aria-hidden="true"></span>
            <span class="ac-val-actual">${status.primary}</span>
            ${status.diverging && status.target
              ? html`
                  <span class="ac-arrow" aria-hidden="true">→</span>
                  <span class="ac-val-target">${status.target}</span>
                `
              : nothing}
            ${status.hint
              ? html`<span class="ac-val-hint">${status.hint}</span>`
              : nothing}
          </div>

          <div class="ac-power-cell ${hasPower ? "" : "is-empty"}">
            ${hasPower ? `${dev.power_w} W` : "—"}
          </div>

          <div class="ac-reason-cell">
            ${ctrlPill}
            ${showReason ? html`<span>${dev.reason_label}</span>` : nothing}
          </div>

          <div class="ac-prio-cell">
            ${showPrio
              ? html`
                  <span class="ac-prio ${priorityClass(dev.priority)}">
                    ${dev.priority}
                  </span>
                `
              : nothing}
          </div>
        </div>

        <div class="ac-actions">
          ${isPausedOrHold
            ? html`
                <button
                  type="button"
                  class="ac-icon-btn ac-extend-btn"
                  ?disabled=${busy}
                  aria-label="${extendLabel}"
                  title="${extendLabel}"
                  aria-expanded=${extendMenuOpen ? "true" : "false"}
                  @click=${() => this._toggleMenu(dev.actuator_id, "extend")}
                >
                  <ha-icon icon="mdi:plus"></ha-icon>
                </button>
                <button
                  type="button"
                  class="ac-icon-btn is-resume ac-resume-btn"
                  ?disabled=${busy}
                  aria-label="${resumeLabel}"
                  title="${resumeLabel}"
                  @click=${() => this._setExclusion(dev.actuator_id, false)}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                </button>
              `
            : html`
                <button
                  type="button"
                  class="ac-icon-btn ac-pause-btn"
                  ?disabled=${busy}
                  aria-label="${pauseLabel}"
                  title="${pauseLabel}"
                  aria-expanded=${pauseMenuOpen ? "true" : "false"}
                  @click=${() => this._toggleMenu(dev.actuator_id, "pause")}
                >
                  <ha-icon icon="mdi:pause"></ha-icon>
                </button>
              `}
        </div>

        ${menuOpen ? this._renderDurationMenu(dev, busy) : nothing}
      </div>
    `;
  }

  private _renderRoleGroup(group: RoleGroupItem): TemplateResult {
    const anyOn = group.devices.some((d) => d.actual_is_on);
    const anyFault = group.devices.some(
      (d) =>
        d.control_state === "unavailable" ||
        d.control_state === "mode_conflict",
    );
    const allPaused = group.devices.every(
      (d) => d.excluded || d.control_state === "manual_hold",
    );
    const iconClasses = ["ac-icon"];
    if (anyFault) iconClasses.push("is-fault");
    else if (allPaused) iconClasses.push("is-paused");
    else if (!anyOn) iconClasses.push("is-off");

    return html`
      <div class="ac-group" data-role-group="${group.role}">
        <div
          class="ac-group-head"
          style="--ac-icon-color: ${roleAccentColor(group.role)};"
        >
          <div class="ac-group-ident">
            <ha-icon
              class="${iconClasses.join(" ")}"
              icon="${group.icon}"
            ></ha-icon>
            <span class="ac-group-title">${group.roleLabel}</span>
            <span class="ac-group-count">${group.devices.length}</span>
          </div>
          ${group.sharedReason
            ? html`<div class="ac-group-reason">${group.sharedReason}</div>`
            : nothing}
          ${group.sharedPriority
            ? html`
                <div class="ac-group-prio">
                  <span class="ac-prio ${priorityClass(group.sharedPriority)}">
                    ${group.sharedPriority}
                  </span>
                </div>
              `
            : nothing}
        </div>
        ${group.devices.map((dev) =>
          this._renderDeviceRow(dev, {
            isSubrow: true,
            hideSharedReason: Boolean(group.sharedReason),
            hideSharedPrio: Boolean(group.sharedPriority),
          }),
        )}
      </div>
    `;
  }

  protected override render(): TemplateResult {
    if (this._error) {
      return html`
        <ha-card>
          <div class="ac-error">${this._error}</div>
        </ha-card>
      `;
    }
    if (!this._data) {
      return html`
        <ha-card>
          <div class="ac-hint">
            ${this._loading
              ? "Loading regulated devices…"
              : "Waiting for KrautControl…"}
          </div>
        </ha-card>
      `;
    }
    if (!this._data.found) {
      return html`
        <ha-card>
          <div class="ac-hint">
            ${this._data.empty_message ||
            "No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;
    }

    const d = this._data;
    const showHeader = this._config.show_header !== false;
    const devices = Array.isArray(d.devices) ? d.devices : [];
    const excludedCount = d.excluded_count ?? 0;
    const holdCount = d.manual_hold_count ?? 0;
    const pausedOrHeldCount = excludedCount + holdCount;
    const sections = groupActuatorDevices(devices);

    return html`
      <ha-card>
        <div class="ac-wrap">
          ${showHeader
            ? html`
                <div class="ac-header">
                  <div class="ac-title">
                    ⚙️ ${this._lbl("heading", "Regulated Devices")}
                  </div>
                  ${d.growbox
                    ? html`<span class="ac-badge">${d.growbox}</span>`
                    : nothing}
                </div>
              `
            : nothing}

          ${pausedOrHeldCount > 0
            ? html`
                <div class="ac-summary-bar">
                  ${excludedCount > 0
                    ? html`
                        <span class="ac-badge is-amber">
                          ⏸
                          ${this._lbl(
                            "summary_excluded",
                            "{count} paused",
                          ).replace("{count}", String(excludedCount))}
                        </span>
                      `
                    : nothing}
                  ${holdCount > 0
                    ? html`
                        <span class="ac-badge is-amber">
                          ✋
                          ${this._lbl(
                            "summary_holds",
                            "{count} manual hold",
                          ).replace("{count}", String(holdCount))}
                        </span>
                      `
                    : nothing}
                  <button
                    type="button"
                    class="ac-resume-all-btn"
                    ?disabled=${this._resumingAll}
                    @click=${() => this._resumeAllInScope()}
                  >
                    <ha-icon icon="mdi:play"></ha-icon>
                    ${this._lbl("resume_all_btn", "Resume all")}
                  </button>
                </div>
              `
            : nothing}

          ${excludedCount > 0
            ? html`
                <div class="ac-safety-note">
                  🛡️
                  ${this._lbl(
                    "p0_safety_note",
                    "P0 emergency cutoffs (water leak, ≥ 43 °C over-temp) remain active even while paused.",
                  )}
                </div>
              `
            : nothing}

          ${this._actionError
            ? html`<div class="ac-error" role="alert">
                ${this._actionError}
              </div>`
            : nothing}

          ${devices.length === 0
            ? html`
                <div class="ac-hint">
                  ${this._lbl(
                    "empty",
                    "No actuators configured for this growbox yet.",
                  )}
                </div>
              `
            : html`
                <div class="ac-table-head" role="row">
                  <div>${this._lbl("col_device", "Device & Role")}</div>
                  <div>
                    ${this._lbl("col_status", "Actual / Target")}
                    <kc-tooltip
                      .text=${this._lbl(
                        "col_status_tip",
                        "Current measured state → Autopilot target (arrow shown only when adjusting).",
                      )}
                      .label=${this._lbl("col_status", "Actual / Target")}
                      position="bottom"
                    ></kc-tooltip>
                  </div>
                  <div class="ac-th-power">
                    ${this._lbl("col_power", "Power")}
                  </div>
                  <div>${this._lbl("col_reason", "Reason")}</div>
                  <div class="ac-th-prio">
                    ${this._lbl("col_priority", "Prio")}
                  </div>
                  <div class="ac-th-action">
                    ${this._lbl("col_action", "Action")}
                  </div>
                </div>

                ${sections.map(
                  (sec) => html`
                    <div
                      class="ac-scope-section"
                      data-scope="${sec.scope}"
                    >
                      ${sec.showHeading
                        ? html`<div class="ac-scope-heading">
                            ${sec.scopeLabel}
                          </div>`
                        : nothing}
                      <div class="ac-list">
                        ${sec.items.map((item) =>
                          item.kind === "group"
                            ? this._renderRoleGroup(item)
                            : this._renderDeviceRow(item.device),
                        )}
                      </div>
                    </div>
                  `,
                )}
              `}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-actuators-card", KrautControlActuatorsCard);

registerCustomCard({
  type: "kraut-control-actuators-card",
  name: "KrautControl Regulated Devices",
  description:
    "Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0–P4 priority, role grouping, and 1-click pause/extend controls.",
  preview: true,
});
