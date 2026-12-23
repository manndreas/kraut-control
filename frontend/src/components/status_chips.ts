/**
 * Shared Status Context Chips template & CSS primitive used by both
 * `custom:kraut-control-status-card` and `custom:kraut-control-overview-card`:
 * - Climate conflict chip (`data-climate-conflict`)
 * - User-limited settings chip (`data-limited-settings`)
 * - Actionable hint chip (`data-action-hint`, with optional snooze/dismiss buttons)
 * - Active countdown timer chips (`data-timer-kind`, clickable when entity-backed)
 * - Paused-devices summary chip (`data-paused-count`)
 */

import { css, html, nothing, type TemplateResult } from "lit";

import type {
  ResolvedActionHintChip,
  ResolvedClimateConflict,
  ResolvedLimitedSettingsChip,
  StatusLocaleStrings,
  StatusTimerKind,
} from "../shared/status.ts";

export interface StatusContextTimerItem {
  kind: StatusTimerKind;
  icon: string;
  label: string;
  remainingLabel: string;
  entityId?: string | null;
}

export interface StatusContextChipsOptions {
  variant: "status" | "overview";
  conflictChip: ResolvedClimateConflict | null;
  limitedChip: ResolvedLimitedSettingsChip | null;
  actionHintChip: ResolvedActionHintChip | null;
  timers: readonly StatusContextTimerItem[];
  excludedCount: number;
  excludedNames: readonly string[];
  labels: StatusLocaleStrings;
  openDetailsTitle: string;
  onOpenEntity: (entityId: string) => void;
  /** Optional hint snooze/dismiss controls (enabled on the dedicated Status card). */
  hintActions?: {
    busy: boolean;
    onAction: (ev: Event, code: string, permanent: boolean) => void;
  };
}

/** Shared CSS for status context chips (layered on top of `KC_CHIP_STYLES`). */
export const KC_STATUS_CHIPS_STYLES = css`
  .kc-ctx-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .kc-ctx-chip {
    border-radius: 16px;
    background: color-mix(in srgb, var(--kc-ctx-accent, var(--warning-color, #f59e0b)) 10%, transparent);
    border-color: color-mix(in srgb, var(--kc-ctx-accent, var(--warning-color, #f59e0b)) 32%, transparent);
    max-width: 100%;
  }

  .kc-ctx-chip > ha-icon:not(.kc-drill-icon) {
    color: color-mix(
      in srgb,
      var(--kc-ctx-accent, var(--warning-color, #f59e0b)) 72%,
      var(--primary-text-color)
    );
  }

  .kc-ctx-chip.kind-maintenance_pause,
  .kc-ctx-chip.kind-paused {
    --kc-ctx-accent: var(--warning-color, #f59e0b);
  }

  .kc-ctx-chip.kind-maintenance_pause > ha-icon:not(.kc-drill-icon),
  .kc-ctx-chip.kind-paused > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-warn-accent);
  }

  .kc-ctx-chip.kind-manual_hold {
    --kc-ctx-accent: #fb8c00;
  }

  .kc-ctx-chip.kind-inspection_light,
  .kc-ctx-chip.kind-climate_conflict,
  .kc-ctx-chip.kind-limited_info,
  .kc-ctx-chip.kind-action_hint_info {
    --kc-ctx-accent: var(--info-color, #039be5);
  }

  .kc-ctx-chip.kind-limited_warning,
  .kc-ctx-chip.kind-action_hint_warning {
    --kc-ctx-accent: var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--kc-ctx-accent) 13%, transparent);
    border-color: color-mix(in srgb, var(--kc-ctx-accent) 44%, transparent);
  }

  .kc-ctx-chip.kind-limited_warning > ha-icon:not(.kc-drill-icon),
  .kc-ctx-chip.kind-action_hint_warning > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-warn-accent);
  }

  button.kc-ctx-chip {
    border-color: color-mix(in srgb, var(--kc-ctx-accent, var(--warning-color, #f59e0b)) 42%, transparent);
  }

  button.kc-ctx-chip:hover {
    background: color-mix(in srgb, var(--kc-ctx-accent, var(--warning-color, #f59e0b)) 18%, transparent);
    border-color: color-mix(in srgb, var(--kc-ctx-accent, var(--warning-color, #f59e0b)) 58%, transparent);
  }

  button.kc-ctx-chip:hover .kc-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .kc-ctx-chip-sep {
    opacity: 0.55;
  }

  .kc-ctx-hint-label {
    min-width: 0;
    overflow-wrap: break-word;
  }

  .kc-ctx-hint-more {
    flex-shrink: 0;
    white-space: nowrap;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    padding: 0 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--kc-ctx-accent, var(--info-color, #039be5)) 18%, transparent);
    color: var(--primary-text-color);
  }

  /* Separate hint action controls from <kc-tooltip> (7px expanded hit area) and each other
     so WCAG 2.5.8 >= 24px touch targets never overlap between Snooze and Dismiss. */
  .kc-ctx-hint-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-inline-start: 5px;
    flex-shrink: 0;
  }

  .kc-ctx-hint-btn {
    position: relative;
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    margin: -2px 0;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 15px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  /* Expand pointer/touch hit target to 28x28px without overlapping adjacent buttons (6px gap). */
  .kc-ctx-hint-btn::after {
    content: "";
    position: absolute;
    inset: -2px;
  }

  .kc-ctx-hint-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--primary-text-color) 10%, transparent);
    color: var(--primary-text-color);
  }

  .kc-ctx-hint-btn:disabled {
    opacity: 0.45;
    cursor: wait;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-ctx-hint-btn {
      transition: none;
    }
  }
`;

/** Render the shared status context chips bar (or `nothing` when no context items are active). */
export function renderStatusContextChips(
  opts: StatusContextChipsOptions,
): TemplateResult | typeof nothing {
  const {
    variant,
    conflictChip,
    limitedChip,
    actionHintChip,
    timers,
    excludedCount,
    excludedNames,
    labels,
    openDetailsTitle,
    onOpenEntity,
    hintActions,
  } = opts;

  const hasExcluded = excludedCount > 0;
  if (!conflictChip && !limitedChip && !actionHintChip && timers.length === 0 && !hasExcluded) {
    return nothing;
  }

  const isStatus = variant === "status";
  const wrapClass = isStatus ? "kc-ctx-chips st-chips" : "kc-ctx-chips ov-override-chips";
  const baseChip = isStatus ? "kc-chip kc-ctx-chip st-chip" : "kc-chip kc-ctx-chip ov-chip";

  return html`
    <div class=${wrapClass}>
      ${
        conflictChip
          ? html`
            <span
              class="${baseChip} ${isStatus ? "st-conflict-chip" : ""} kind-climate_conflict"
              data-climate-conflict=${conflictChip.kind}
            >
              <ha-icon icon=${conflictChip.icon} aria-hidden="true"></ha-icon>
              <span>${conflictChip.label}</span>
              ${
                conflictChip.detail
                  ? html`<kc-tooltip
                      label=${conflictChip.label}
                      text=${conflictChip.detail}
                    ></kc-tooltip>`
                  : nothing
              }
            </span>
          `
          : nothing
      }
      ${
        limitedChip
          ? html`
            <span
              class="${baseChip} ${isStatus ? "st-limit-chip" : ""} ${limitedChip.isWarning ? "is-warning kind-limited_warning" : "kind-limited_info"}"
              data-limited-settings=${limitedChip.isWarning ? "warning" : "info"}
            >
              <ha-icon icon=${limitedChip.icon} aria-hidden="true"></ha-icon>
              <span>${limitedChip.label}</span>
              ${
                limitedChip.detail
                  ? html`<kc-tooltip
                      label=${limitedChip.label}
                      text=${limitedChip.detail}
                    ></kc-tooltip>`
                  : nothing
              }
            </span>
          `
          : nothing
      }
      ${
        actionHintChip
          ? html`
            <span
              class="${baseChip} ${isStatus ? "st-hint-chip" : ""} ${actionHintChip.isWarning ? "is-warning kind-action_hint_warning" : "kind-action_hint_info"}"
              data-action-hint=${actionHintChip.code}
            >
              <ha-icon icon=${actionHintChip.icon} aria-hidden="true"></ha-icon>
              <span class="kc-ctx-hint-label">${actionHintChip.label}</span>
              ${
                actionHintChip.moreLabel
                  ? html`<span class="kc-ctx-hint-more kc-tabular">${actionHintChip.moreLabel}</span>`
                  : nothing
              }
              ${
                actionHintChip.detail
                  ? html`<kc-tooltip
                      label=${actionHintChip.label}
                      text=${actionHintChip.detail}
                    ></kc-tooltip>`
                  : nothing
              }
              ${
                hintActions
                  ? html`
                    <span class="kc-ctx-hint-actions">
                      <button
                        type="button"
                        class="kc-ctx-hint-btn"
                        data-action="snooze-hint"
                        title=${labels.action_hint_snooze}
                        aria-label=${`${labels.action_hint_snooze}: ${actionHintChip.label}`}
                        ?disabled=${hintActions.busy}
                        @click=${(ev: Event) => hintActions.onAction(ev, actionHintChip.code, false)}
                      >
                        <ha-icon icon="mdi:clock-outline" aria-hidden="true"></ha-icon>
                      </button>
                      <button
                        type="button"
                        class="kc-ctx-hint-btn"
                        data-action="dismiss-hint"
                        title=${labels.action_hint_dismiss}
                        aria-label=${`${labels.action_hint_dismiss}: ${actionHintChip.label}`}
                        ?disabled=${hintActions.busy}
                        @click=${(ev: Event) => hintActions.onAction(ev, actionHintChip.code, true)}
                      >
                        <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                      </button>
                    </span>
                  `
                  : nothing
              }
            </span>
          `
          : nothing
      }
      ${timers.map((timer) => {
        const timerCls = `${baseChip} ${isStatus ? "st-timer-chip" : ""} kind-${timer.kind}`;
        const labelHtml = isStatus
          ? html`
              <span>${timer.label}</span>
              <span class="kc-ctx-chip-sep" aria-hidden="true">·</span>
              <span>${timer.remainingLabel}</span>
            `
          : html`<span>${timer.label} · ${timer.remainingLabel}</span>`;
        if (timer.entityId) {
          const eid = timer.entityId;
          return html`
            <button
              type="button"
              class=${timerCls}
              data-timer-kind=${timer.kind}
              title=${openDetailsTitle}
              @click=${() => onOpenEntity(eid)}
            >
              <ha-icon icon=${timer.icon} aria-hidden="true"></ha-icon>
              ${labelHtml}
              <ha-icon
                class="kc-drill-icon ${isStatus ? "st-drill-icon" : "ov-drill-icon"}"
                icon="mdi:open-in-new"
                aria-hidden="true"
              ></ha-icon>
            </button>
          `;
        }
        return html`
          <span class=${timerCls} data-timer-kind=${timer.kind}>
            <ha-icon icon=${timer.icon} aria-hidden="true"></ha-icon>
            ${labelHtml}
          </span>
        `;
      })}
      ${
        hasExcluded
          ? html`
            <span
              class="${baseChip} ${isStatus ? "st-paused-chip" : ""} kind-paused"
              data-paused-count=${String(excludedCount)}
            >
              <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
              <span>${labels.paused_devices.replace("{count}", String(excludedCount))}</span>
              ${
                excludedNames.length > 0
                  ? html`<kc-tooltip
                      label=${labels.paused_devices_label}
                      text=${excludedNames.join(", ")}
                    ></kc-tooltip>`
                  : nothing
              }
            </span>
          `
          : nothing
      }
    </div>
  `;
}
