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
    opacity: 0.65;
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
    /* Symmetrical 4px horizontal hover/focus breathing room while keeping exact 56px text edge. */
    padding: 2px 6px 2px 4px;
    margin: -2px 0 -2px -4px;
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
    /* WCAG 2.1 Non-Text Contrast >= 3:1 across Light & Dark tinted circles. */
    color: color-mix(
      in srgb,
      var(--kc-state-accent, var(--kc-status-accent)) 72%,
      var(--primary-text-color)
    );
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
    display: block;
    max-width: 100%;
    line-height: 20px;
  }

  .st-state-title {
    display: inline;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: var(--ha-font-weight-medium, 500);
    line-height: 20px;
    letter-spacing: 0.1px;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }

  .st-title-tail {
    white-space: nowrap;
  }

  .st-drill-icon {
    --mdc-icon-size: 11px;
    opacity: 0.62;
    margin-left: 5px;
    vertical-align: -1px;
  }

  .st-primary-btn:hover .st-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .st-reason {
    display: block;
    margin-top: 0;
    font-size: var(--kc-font-xs, 0.75rem);
    font-weight: 400;
    line-height: 16px;
    color: var(--secondary-text-color);
    white-space: normal;
    overflow-wrap: break-word;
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
