/**
 * Scoped Home Assistant-native styles for `custom:kraut-control-status-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`:
 * - Tier 1 active problem stack at top (0 px when healthy)
 * - WCAG 2.1 AA contrast in Light & Dark modes (`--primary-text-color` on tinted surfaces)
 * - Single keyboard-accessible primary status surface + optically aligned `<kc-tooltip>`
 * - Responsive `@container` layout with zero horizontal overflow at `360px`
 */

import { css } from "lit";

export const STATUS_CARD_STYLES = css`
  ha-card {
    display: block;
    container-type: inline-size;
    position: relative;
    /* Keep visible so <kc-tooltip> popovers are never clipped by the card bounds. */
    overflow: visible;
    padding: 14px 16px 13px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }

  /* Inset rounded accent strip so theme card borders never override the status accent. */
  ha-card::before {
    content: "";
    position: absolute;
    left: 0;
    top: 8px;
    bottom: 8px;
    width: 3.5px;
    border-radius: 0 3px 3px 0;
    background: var(--kc-status-accent, var(--kc-divider));
    pointer-events: none;
  }

  ha-card.tone-green {
    --kc-status-accent: var(--success-color, #4caf50);
  }
  ha-card.tone-blue {
    --kc-status-accent: var(--info-color, #039be5);
  }
  ha-card.tone-amber {
    --kc-status-accent: var(--warning-color, #f59e0b);
  }
  ha-card.tone-orange {
    --kc-status-accent: #fb8c00;
  }
  ha-card.tone-red {
    --kc-status-accent: var(--error-color, #e53935);
  }
  ha-card.tone-cyan {
    --kc-status-accent: #00acc1;
  }
  ha-card.tone-grey {
    --kc-status-accent: var(--disabled-text-color, #9e9e9e);
  }

  /* Tier 1 — Active Problem Stack */
  .st-alerts-stack {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 12px;
  }

  .st-alert-item {
    appearance: none;
    width: 100%;
    text-align: left;
    font-family: inherit;
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    border: 1px solid color-mix(in srgb, var(--st-alert-color) 34%, transparent);
    border-left: 3px solid var(--st-alert-color);
    background: color-mix(in srgb, var(--st-alert-color) 11%, transparent);
    color: var(--primary-text-color);
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .st-alert-item.sev-error {
    --st-alert-color: var(--error-color, #e53935);
  }

  .st-alert-item.sev-warning {
    --st-alert-color: var(--warning-color, #f59e0b);
  }

  .st-alert-item.sev-info {
    --st-alert-color: var(--info-color, #039be5);
  }

  .st-alert-item:hover {
    background: color-mix(in srgb, var(--st-alert-color) 17%, transparent);
    border-color: color-mix(in srgb, var(--st-alert-color) 52%, transparent);
  }

  .st-alert-icon {
    --mdc-icon-size: 18px;
    color: var(--st-alert-color);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .st-alert-text {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .st-alert-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .st-alert-detail {
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    overflow-wrap: anywhere;
  }

  .st-alert-affordance {
    --mdc-icon-size: 14px;
    color: var(--secondary-text-color);
    opacity: 0.6;
    flex-shrink: 0;
    margin-top: 2px;
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  .st-alert-item:hover .st-alert-affordance {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  /* Tier 2 — Primary Controller Status */
  .st-main {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .st-primary-btn {
    appearance: none;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 4px 6px 4px 2px;
    margin: -4px 0 -4px -2px;
    border: none;
    border-radius: var(--kc-radius-m, 10px);
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .st-primary-btn:hover {
    background: var(--kc-hover-bg);
  }

  .st-icon-wrap {
    flex: 0 0 38px;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--kc-status-accent);
    background: color-mix(in srgb, var(--kc-status-accent) 14%, transparent);
    --mdc-icon-size: 21px;
  }

  .st-text-col {
    flex: 1 1 auto;
    min-width: 0;
    padding-top: 1px;
  }

  .st-title-line {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    max-width: 100%;
  }

  .st-state-title {
    font-size: var(--kc-font-l, 1rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .st-drill-icon {
    --mdc-icon-size: 12px;
    color: var(--secondary-text-color);
    opacity: 0.5;
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  .st-primary-btn:hover .st-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .st-reason {
    margin-top: 3px;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .st-meta-badges {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding-top: 2px;
  }

  /* WCAG AA Priority Pill: primary-text-color + colored dot & subtle border */
  .st-prio {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    letter-spacing: 0.02em;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
  }

  .st-prio-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--st-prio-accent, var(--secondary-text-color));
  }

  .st-prio.prio-p0 {
    --st-prio-accent: var(--error-color, #e53935);
    font-weight: 700;
    background: color-mix(in srgb, var(--st-prio-accent) 12%, transparent);
    border-color: color-mix(in srgb, var(--st-prio-accent) 42%, transparent);
  }

  .st-prio.prio-p1 {
    --st-prio-accent: #f4511e;
    font-weight: 700;
    background: color-mix(in srgb, var(--st-prio-accent) 12%, transparent);
    border-color: color-mix(in srgb, var(--st-prio-accent) 42%, transparent);
  }

  .st-prio.prio-p2 {
    --st-prio-accent: var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--st-prio-accent) 11%, transparent);
    border-color: color-mix(in srgb, var(--st-prio-accent) 38%, transparent);
  }

  .st-prio.prio-p3 {
    --st-prio-accent: #10b981;
  }

  .st-prio.prio-p4 {
    --st-prio-accent: #5c6bc0;
  }

  .st-prio kc-tooltip,
  .st-paused-chip kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }

  /* Tier 3 — Active Context Chips (Timers & Paused Devices) + Resume Action */
  .st-footer {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .st-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .st-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    --mdc-icon-size: 14px;
    max-width: 100%;
  }

  .st-chip ha-icon {
    flex-shrink: 0;
  }

  .st-timer-chip {
    appearance: none;
    font-family: inherit;
    background: color-mix(in srgb, var(--st-chip-accent, var(--warning-color, #f59e0b)) 10%, transparent);
    border-color: color-mix(in srgb, var(--st-chip-accent, var(--warning-color, #f59e0b)) 34%, transparent);
  }

  .st-timer-chip.kind-maintenance_pause {
    --st-chip-accent: var(--warning-color, #f59e0b);
  }

  .st-timer-chip.kind-manual_hold {
    --st-chip-accent: #fb8c00;
  }

  .st-timer-chip.kind-inspection_light {
    --st-chip-accent: var(--info-color, #039be5);
  }

  .st-timer-chip ha-icon {
    color: var(--st-chip-accent);
  }

  button.st-timer-chip {
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  button.st-timer-chip:hover {
    background: color-mix(in srgb, var(--st-chip-accent, var(--warning-color, #f59e0b)) 17%, transparent);
    border-color: color-mix(in srgb, var(--st-chip-accent, var(--warning-color, #f59e0b)) 54%, transparent);
  }

  .st-chip-sep {
    opacity: 0.55;
  }

  .st-paused-chip {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 11%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 36%, transparent);
  }

  .st-paused-chip ha-icon {
    color: var(--warning-color, #f59e0b);
  }

  .st-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .st-resume-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 6px 14px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 48%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-s);
    font-weight: 600;
    cursor: pointer;
    --mdc-icon-size: 17px;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .st-resume-btn ha-icon {
    color: var(--primary-color, #03a9f4);
  }

  .st-resume-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 20%, transparent);
    border-color: var(--primary-color, #03a9f4);
  }

  .st-resume-btn:disabled {
    opacity: 0.55;
    cursor: wait;
  }

  /* Inline resume error banner icon alignment */
  .st-error-body {
    display: inline-flex;
    align-items: flex-start;
    gap: 7px;
    min-width: 0;
  }

  .st-error-body ha-icon {
    --mdc-icon-size: 17px;
    color: var(--error-color, #e53935);
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* Skeleton geometry matching Tier 2 status height to avoid CLS */
  .st-skel-wrap {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .st-skel-circle {
    width: 38px;
    height: 38px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .st-skel-lines {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  @container (max-width: 400px) {
    ha-card {
      padding: 12px 14px 12px;
    }
    .st-main {
      gap: 8px;
    }
    .st-icon-wrap {
      flex: 0 0 34px;
      width: 34px;
      height: 34px;
      --mdc-icon-size: 19px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .st-alert-item,
    .st-alert-affordance,
    .st-primary-btn,
    .st-drill-icon,
    button.st-timer-chip,
    .st-resume-btn {
      transition: none;
    }
  }
`;
