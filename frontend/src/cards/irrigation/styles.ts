/**
 * Styles for `custom:kraut-control-irrigation-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, MDI-only icons, WCAG 2.1 AA contrast
 * in Light & Dark themes, and zero-overflow responsiveness down to `360px`).
 */

import { css } from "lit";

export const IRRIGATION_CARD_STYLES = css`
  .irr-card-alerts {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 10px;
  }

  .irr-zones {
    display: flex;
    flex-direction: column;
  }

  .irr-zone {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 0;
    border-top: 1px solid var(--kc-divider);
  }

  .irr-zone:first-child {
    border-top: none;
    padding-top: 0;
  }

  .irr-zone:last-child {
    padding-bottom: 0;
  }

  /* ── Zone Header Row ───────────────────────────────────────────────────── */
  .irr-zone-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .irr-zone-ident {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
    min-height: 40px;
    flex: 1 1 0%;
    padding: 2px 4px 2px 0;
    border: none;
    border-radius: var(--kc-radius-m);
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .irr-zone-ident:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .irr-zone-ident:disabled {
    cursor: default;
  }

  .irr-zone-ident:hover:not(:disabled) .irr-drill-icon,
  .irr-vwc-btn:hover:not(:disabled) .irr-drill-icon,
  .irr-budget-btn:hover:not(:disabled) .irr-drill-icon,
  .irr-chip:hover:not(:disabled) .irr-drill-icon,
  .irr-water-btn.is-running:hover:not(:disabled) .irr-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .irr-status-badge.is-active {
    background: color-mix(in srgb, #0284c7 20%, transparent);
    color: color-mix(in srgb, #0284c7 80%, var(--primary-text-color));
    box-shadow: 0 0 0 3px color-mix(in srgb, #0ea5e9 20%, transparent);
    animation: irr-pulse-ring 1.8s ease-in-out infinite;
  }

  @keyframes irr-pulse-ring {
    0%,
    100% {
      box-shadow: 0 0 0 2px color-mix(in srgb, #0ea5e9 18%, transparent);
    }
    50% {
      box-shadow: 0 0 0 5px color-mix(in srgb, #0ea5e9 28%, transparent);
    }
  }

  .irr-status-badge.is-info {
    background: color-mix(in srgb, #14b8a6 18%, transparent);
    color: color-mix(in srgb, #0d9488 78%, var(--primary-text-color));
  }

  .irr-zone-titles {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .irr-zone-name-row {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
  }

  .irr-zone-name {
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .irr-zone-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .irr-water-btn {
    min-width: 112px;
    padding-inline: 11px;
    gap: 5px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .irr-water-btn.is-running {
    border-color: color-mix(in srgb, #0ea5e9 58%, transparent);
    background: color-mix(in srgb, #0ea5e9 18%, transparent);
    color: var(--primary-text-color);
  }

  /* Keep active watering status crisp rather than dimmed when no actuator drill-down exists. */
  .irr-water-btn.is-running:disabled {
    opacity: 1;
    cursor: default;
  }

  /* ── Inline Confirmation Bar overrides (base primitive in KC_CONFIRM_BAR_STYLES) ── */
  .irr-confirm-actions .kc-btn-tonal {
    min-width: 108px;
    padding-inline: 12px;
  }

  /* ── Integrated Safety Banners & Advisor Note ──────────────────────────── */
  .irr-banner {
    margin-top: 0;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 10px;
  }

  .irr-banner-body {
    flex: 1 1 180px;
  }

  .irr-banner-body ha-icon {
    --mdc-icon-size: 18px;
  }

  .irr-banner-reset {
    margin-left: auto;
    flex-shrink: 0;
  }

  .irr-lockout-active-hint {
    display: block;
    margin-top: 3px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .irr-advisor-note {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    padding: 7px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 30%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--primary-text-color);
  }

  .irr-advisor-note ha-icon {
    --mdc-icon-size: 16px;
    color: var(--kc-primary-icon);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .irr-disabled-hint {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }

  .irr-disabled-hint ha-icon {
    --mdc-icon-size: 15px;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .irr-zone-error {
    margin-top: 0;
  }

  .irr-orphan-error {
    margin-top: 0;
    margin-bottom: 10px;
  }

  /* ── Substrate VWC Bullet-Gauge Block ──────────────────────────────────── */
  .irr-vwc-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .irr-vwc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 6px 10px;
  }

  .irr-vwc-left {
    display: inline-flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
  }

  .irr-vwc-left .kc-chip {
    min-width: 78px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .irr-vwc-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    padding: 3px 5px 3px 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .irr-vwc-btn:hover:not(:disabled) {
    color: var(--primary-color, #03a9f4);
  }

  .irr-vwc-btn:disabled {
    cursor: default;
  }

  .irr-vwc-lbl {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  .irr-vwc-val {
    font-size: var(--kc-font-m);
    font-weight: 700;
    line-height: 1.2;
  }

  .irr-vwc-target-wrap {
    display: inline-flex;
    align-items: center;
    min-height: 22px;
    gap: 5px;
  }

  .irr-vwc-target-wrap kc-tooltip,
  .irr-state-line kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }

  .irr-vwc-target {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.3;
  }

  /* Horizontal Bullet-Gauge (matching climate-chart-card .cc-bullet) */
  .irr-gauge {
    appearance: none;
    position: relative;
    width: 100%;
    height: 14px;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    display: flex;
    align-items: center;
    user-select: none;
  }

  button.irr-gauge {
    /* Meet WCAG 2.5.8 >= 24px touch target without negative margins overlapping adjacent controls. */
    min-height: 24px;
    height: 24px;
    cursor: pointer;
  }

  button.irr-gauge:hover .irr-gauge-track {
    box-shadow: inset 0 0 0 1px var(--primary-color, #03a9f4);
  }

  .irr-gauge.is-unavailable .irr-gauge-track {
    opacity: 0.45;
  }

  .irr-gauge-track {
    transition: box-shadow 0.15s ease;
  }

  .irr-gauge-zone {
    position: absolute;
    top: 0;
    bottom: 0;
  }

  .irr-gauge-zone.is-dry {
    background: color-mix(in srgb, #f59e0b 18%, transparent);
  }

  .irr-gauge-zone.is-wet {
    background: color-mix(in srgb, #3b82f6 18%, transparent);
  }

  .irr-gauge-needle {
    background: color-mix(in srgb, #10b981 74%, var(--primary-text-color));
  }

  .irr-gauge-needle.is-dry {
    background: var(--kc-warn-accent);
  }

  .irr-gauge-needle.is-wet {
    background: #3b82f6;
  }

  /* ── Status, Timer & Daily Runtime Budget Row ──────────────────────────── */
  .irr-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 8px 12px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }

  .irr-state-line {
    display: inline-flex;
    align-items: center;
    flex-wrap: nowrap;
    min-height: 22px;
    gap: 5px;
    min-width: 0;
    white-space: nowrap;
  }

  .irr-state-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--secondary-text-color);
  }

  .irr-state-dot.is-ok {
    background: color-mix(in srgb, #10b981 74%, var(--primary-text-color));
  }

  .irr-state-dot.is-active {
    background: color-mix(in srgb, #0ea5e9 74%, var(--primary-text-color));
  }

  .irr-state-dot.is-info {
    background: color-mix(in srgb, #14b8a6 74%, var(--primary-text-color));
  }

  .irr-state-dot.is-warn {
    background: var(--kc-warn-accent);
  }

  .irr-state-dot.is-error {
    background: var(--error-color, #e53935);
  }

  .irr-state-label {
    color: var(--primary-text-color);
    font-weight: 500;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .irr-countdown {
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .irr-budget-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    padding: 4px;
    flex-shrink: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .irr-budget-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  .irr-budget-btn:disabled {
    cursor: default;
  }

  .irr-budget-text {
    white-space: nowrap;
  }

  .irr-budget-text strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .irr-budget-bar {
    width: 44px;
    height: 6px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    overflow: hidden;
    flex-shrink: 0;
  }

  .irr-budget-fill {
    display: block;
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-primary-icon);
    transition: width 0.25s ease;
  }

  .irr-budget-fill.has-usage {
    min-width: 3px;
  }

  .irr-budget-fill.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 64%, var(--primary-text-color));
  }

  .irr-budget-fill.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 80%, var(--primary-text-color));
  }

  /* ── Reservoir Telemetry Chips (EC, pH, Water Temp) ────────────────────── */
  .irr-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .irr-chip {
    flex-wrap: nowrap;
    white-space: nowrap;
    min-height: 28px;
    padding: 4px 10px 2px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    font-weight: 400;
    line-height: 1.25;
  }

  .irr-chip ha-icon {
    color: var(--kc-text-muted);
  }

  .irr-chip-lbl {
    color: var(--kc-text-muted);
    font-weight: 500;
  }

  .irr-chip-val {
    font-weight: 600;
  }

  .irr-chip-range {
    color: var(--kc-text-muted);
    font-weight: 500;
  }

  .irr-chip.is-drift {
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 56%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 14%, transparent);
  }

  .irr-chip.is-drift ha-icon:first-child,
  .irr-chip.is-drift .irr-chip-arrow {
    color: color-mix(in srgb, var(--warning-color, #d97706) 50%, var(--primary-text-color));
    font-weight: 700;
  }

  .irr-chip.is-unavailable {
    color: var(--kc-text-muted);
  }

  /* Deterministic container stacks below 320px inner width prevent 1↔2 row bounces on narrow phones while keeping 3-col desktop single-row. */
  @container (max-width: 320px) {
    .irr-meta-row {
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
    }

    .irr-state-line {
      flex-wrap: wrap;
      white-space: normal;
    }

    .irr-state-label {
      overflow: visible;
    }

    .irr-vwc-head {
      flex-direction: column;
      align-items: flex-start;
      gap: 4px;
    }
  }

  /* Compact 360px container polish */
  @container (max-width: 340px) {
    .irr-zone-head {
      gap: 8px;
    }

    .irr-water-btn {
      min-width: 0;
      padding-inline: 10px;
      font-size: var(--kc-font-xs);
    }

    .irr-budget-bar {
      width: 38px;
    }
  }

  /* Stack zone header deterministically on ultra-narrow widgets (< 305px) regardless of pulse state. */
  @container (max-width: 305px) {
    .irr-zone-head,
    .irr-zone-head.is-pulsing {
      flex-wrap: wrap;
    }

    .irr-zone-head .irr-water-btn {
      margin-left: auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .irr-status-badge.is-active {
      animation: none;
    }
    .irr-zone-ident,
    .irr-vwc-btn,
    .irr-gauge-track,
    .irr-budget-btn,
    .irr-budget-fill {
      transition: none;
    }
  }
`;
