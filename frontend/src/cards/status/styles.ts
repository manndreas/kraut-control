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
    /* Exact HA hui-tile-card baseline: 10px left + 36px icon + 10px gap = 56px text X-edge. */
    padding: 10px 12px 10px 10px;
  }

  /* Tier 1 — Active Problem Stack (builds on KC_ALERT_STYLES .kc-alert-stack / .kc-alert-row) */
  .st-alerts-stack {
    margin-bottom: 10px;
  }

  /* Outer ha-card::before already renders the 3px status accent bar; keep inner alerts
     on a clean 1px perimeter border so parallel 3px vertical stripes never stack. */
  .st-alert-item {
    appearance: none;
    width: 100%;
    text-align: left;
    font-family: inherit;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 7px 10px;
    border-color: color-mix(in srgb, var(--kc-alert-color) 38%, transparent);
    cursor: pointer;
  }

  .st-alert-item:hover {
    background: color-mix(in srgb, var(--kc-alert-color) 17%, transparent);
    border-color: color-mix(in srgb, var(--kc-alert-color) 52%, transparent);
  }

  .st-alert-icon {
    --mdc-icon-size: 18px;
  }

  .st-alert-affordance {
    opacity: 0.6;
  }

  .st-alert-item:hover .st-alert-affordance {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  /* Tier 2 — Primary Controller Status (matched to native HA tile metrics) */
  .st-main {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .st-primary-btn {
    appearance: none;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 2px 6px 2px 0;
    margin: -2px 0 -2px 0;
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
    flex: 0 0 36px;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--kc-state-accent, var(--kc-status-accent));
    background: color-mix(
      in srgb,
      var(--kc-state-accent, var(--kc-status-accent)) 16%,
      transparent
    );
    --mdc-icon-size: 22px;
  }

  ha-card.state-tone-amber .st-icon-wrap {
    color: var(--kc-warn-accent);
  }

  .st-text-col {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 36px;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .st-title-line {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    max-width: 100%;
  }

  .st-state-title {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: var(--ha-font-weight-medium, 500);
    line-height: 20px;
    letter-spacing: 0.1px;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .st-drill-icon {
    --mdc-icon-size: 11px;
    opacity: 0.42;
  }

  .st-primary-btn:hover .st-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .st-reason {
    margin-top: 0;
    font-size: var(--kc-font-xs, 0.75rem);
    font-weight: 400;
    line-height: 16px;
    color: var(--secondary-text-color);
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .st-meta-badges {
    flex: 0 0 auto;
    min-height: 36px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  /* Tier 3 — Active Context Chips (Timers & Paused Devices) + Resume Action */
  .st-footer {
    margin-top: 10px;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    gap: 8px;
  }

  .st-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .st-timer-chip {
    background: color-mix(in srgb, var(--st-chip-accent, var(--warning-color, #f59e0b)) 10%, transparent);
    border-color: color-mix(in srgb, var(--st-chip-accent, var(--warning-color, #f59e0b)) 34%, transparent);
  }

  .st-timer-chip.kind-maintenance_pause {
    --st-chip-accent: var(--warning-color, #f59e0b);
  }

  .st-conflict-chip {
    --st-chip-accent: var(--info-color, #039be5);
    background: color-mix(in srgb, var(--st-chip-accent) 10%, transparent);
    border-color: color-mix(in srgb, var(--st-chip-accent) 32%, transparent);
  }

  .st-conflict-chip ha-icon {
    color: color-mix(in srgb, var(--st-chip-accent) 76%, var(--primary-text-color));
  }

  .st-limit-chip {
    --st-chip-accent: var(--info-color, #039be5);
    background: color-mix(in srgb, var(--st-chip-accent) 10%, transparent);
    border-color: color-mix(in srgb, var(--st-chip-accent) 32%, transparent);
  }

  .st-limit-chip ha-icon {
    color: color-mix(in srgb, var(--st-chip-accent) 76%, var(--primary-text-color));
  }

  .st-limit-chip.is-warning {
    --st-chip-accent: var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--st-chip-accent) 13%, transparent);
    border-color: color-mix(in srgb, var(--st-chip-accent) 44%, transparent);
  }

  .st-limit-chip.is-warning ha-icon {
    color: var(--kc-warn-accent);
  }

  .st-hint-chip {
    --st-chip-accent: var(--info-color, #039be5);
    background: color-mix(in srgb, var(--st-chip-accent) 10%, transparent);
    border-color: color-mix(in srgb, var(--st-chip-accent) 34%, transparent);
    max-width: 100%;
  }

  .st-hint-chip > ha-icon {
    color: color-mix(in srgb, var(--st-chip-accent) 76%, var(--primary-text-color));
  }

  .st-hint-chip.is-warning {
    --st-chip-accent: var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--st-chip-accent) 13%, transparent);
    border-color: color-mix(in srgb, var(--st-chip-accent) 44%, transparent);
  }

  .st-hint-chip.is-warning > ha-icon {
    color: var(--kc-warn-accent);
  }

  .st-hint-label {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .st-hint-more {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    padding: 0 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--st-chip-accent) 18%, transparent);
    color: var(--primary-text-color);
  }

  .st-hint-action-btn {
    position: relative;
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  /* Expand pointer/touch hit target to 30x30px (WCAG 2.5.8 >= 24px) without bloating inline chips. */
  .st-hint-action-btn::after {
    content: "";
    position: absolute;
    inset: -4px;
  }

  .st-hint-action-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--primary-text-color) 10%, transparent);
    color: var(--primary-text-color);
  }

  .st-hint-action-btn:disabled {
    opacity: 0.45;
    cursor: wait;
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

  .st-timer-chip.kind-maintenance_pause ha-icon {
    color: var(--kc-warn-accent);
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
    color: var(--kc-warn-accent);
  }

  .st-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .st-resume-btn:disabled {
    cursor: wait;
  }

  /* Avoid double left bar on inline resume errors inside status-card. */
  .kc-alert.is-error {
    border-left-width: 1px;
  }

  /* Skeleton geometry matching Tier 2 status height to avoid CLS */
  .st-skel-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  @container (max-width: 400px) {
    ha-card {
      padding: 10px;
    }
    .st-main {
      gap: 6px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .st-primary-btn,
    .st-resume-btn {
      transition: none;
    }
  }
`;
