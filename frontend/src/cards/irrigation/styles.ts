/**
 * Styles for `custom:kraut-control-irrigation-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, MDI-only icons, WCAG 2.1 AA contrast
 * in Light & Dark themes, and zero-overflow responsiveness down to `360px`).
 */

import { css } from "lit";

export const IRRIGATION_CARD_STYLES = css`
  ha-card {
    display: block;
    container-type: inline-size;
    position: relative;
    overflow: visible;
    padding: 14px 16px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }

  .irr-tabular {
    font-variant-numeric: tabular-nums;
  }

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

  .irr-drill-icon {
    --mdc-icon-size: 12px;
    color: var(--secondary-text-color);
    opacity: 0.52;
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  .irr-zone-ident:hover:not(:disabled) .irr-drill-icon,
  .irr-vwc-btn:hover:not(:disabled) .irr-drill-icon,
  .irr-budget-btn:hover:not(:disabled) .irr-drill-icon,
  .irr-chip:hover:not(:disabled) .irr-drill-icon,
  .irr-water-btn.is-running:hover:not(:disabled) .irr-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .irr-status-badge {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
  }

  /* Adaptive color-mix guarantees >= 3:1 WCAG 1.4.11 icon contrast in Light & Dark themes. */
  .irr-status-badge.is-ok {
    background: color-mix(in srgb, #10b981 16%, transparent);
    color: color-mix(in srgb, #10b981 74%, var(--primary-text-color));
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

  /* 50% mix guarantees >= 4.5:1 WCAG AA contrast in HA Light (#ffa600) & Dark modes. */
  .irr-status-badge.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 18%, transparent);
    color: color-mix(in srgb, var(--warning-color, #d97706) 50%, var(--primary-text-color));
  }

  .irr-status-badge.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
    color: var(--error-color, #e53935);
  }

  .irr-status-badge.is-muted {
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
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
    overflow-wrap: break-word;
  }

  .irr-water-btn {
    padding: 6px 11px;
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

  /* ── Inline Confirmation Bar (Option A) ────────────────────────────────── */
  .irr-confirm-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 9px 11px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 42%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }

  .irr-confirm-bar.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 12%, transparent);
  }

  .irr-confirm-text {
    display: inline-flex;
    align-items: flex-start;
    gap: 7px;
    flex: 1 1 180px;
    min-width: 0;
  }

  .irr-confirm-text ha-icon {
    --mdc-icon-size: 17px;
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .irr-confirm-bar.is-warn .irr-confirm-text ha-icon {
    color: color-mix(in srgb, var(--warning-color, #d97706) 50%, var(--primary-text-color));
  }

  .irr-confirm-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    margin-left: auto;
  }

  .irr-confirm-actions .kc-btn-tonal {
    min-height: 32px;
    padding: 5px 12px;
    font-size: var(--kc-font-xs);
  }

  /* ── Integrated Safety Banners & Advisor Note ──────────────────────────── */
  .irr-banner {
    margin-top: 0;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 10px;
  }

  .irr-banner-body {
    display: inline-flex;
    align-items: flex-start;
    gap: 7px;
    flex: 1 1 180px;
    min-width: 0;
  }

  .irr-banner-body ha-icon {
    --mdc-icon-size: 18px;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .kc-alert.is-error .irr-banner-body ha-icon {
    color: var(--error-color, #e53935);
  }

  .kc-alert.is-warn .irr-banner-body ha-icon {
    color: color-mix(in srgb, var(--warning-color, #d97706) 50%, var(--primary-text-color));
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
    color: var(--primary-color, #03a9f4);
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
    flex-wrap: wrap;
    gap: 4px 10px;
  }

  .irr-vwc-left {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .irr-vwc-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    /* Keep >= 28px touch target without adding extra vertical air around the row. */
    min-height: 28px;
    padding: 3px 5px 3px 0;
    margin: -3px 0;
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

  .irr-vwc-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    --mdc-icon-size: 13px;
  }

  .irr-vwc-pill.is-in_band {
    border-color: color-mix(in srgb, #10b981 42%, transparent);
    background: color-mix(in srgb, #10b981 13%, transparent);
  }

  .irr-vwc-pill.is-in_band ha-icon {
    color: color-mix(in srgb, #10b981 74%, var(--primary-text-color));
  }

  .irr-vwc-pill.is-dry {
    border-color: color-mix(in srgb, #f59e0b 48%, transparent);
    background: color-mix(in srgb, #f59e0b 14%, transparent);
  }

  .irr-vwc-pill.is-dry ha-icon {
    color: color-mix(in srgb, #d97706 85%, var(--primary-text-color));
  }

  .irr-vwc-pill.is-wet {
    border-color: color-mix(in srgb, #3b82f6 44%, transparent);
    background: color-mix(in srgb, #3b82f6 13%, transparent);
  }

  .irr-vwc-pill.is-wet ha-icon {
    color: color-mix(in srgb, #2563eb 82%, var(--primary-text-color));
  }

  .irr-vwc-pill.is-unavailable {
    color: var(--secondary-text-color);
  }

  .irr-vwc-target-wrap {
    display: inline-flex;
    align-items: center;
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
    /* Meet WCAG 2.5.8 >= 24px touch target without adding extra vertical air around the track. */
    min-height: 24px;
    height: 24px;
    margin: -5px 0;
    cursor: pointer;
  }

  button.irr-gauge:hover .irr-gauge-track {
    box-shadow: inset 0 0 0 1px var(--primary-color, #03a9f4);
  }

  .irr-gauge.is-unavailable .irr-gauge-track {
    opacity: 0.45;
  }

  .irr-gauge-track {
    position: relative;
    width: 100%;
    height: 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    overflow: hidden;
    box-shadow: inset 0 0 0 1px var(--kc-divider);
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

  .irr-gauge-zone.is-target {
    background: color-mix(in srgb, #10b981 36%, transparent);
    border-left: 1.5px solid #10b981;
    border-right: 1.5px solid #10b981;
    box-sizing: border-box;
  }

  .irr-gauge-zone.is-wet {
    background: color-mix(in srgb, #3b82f6 18%, transparent);
  }

  .irr-gauge-needle {
    position: absolute;
    top: 50%;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    transform: translate(-50%, -50%);
    background: #10b981;
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.34);
    box-sizing: border-box;
    pointer-events: none;
    z-index: 2;
    transition: left 0.25s ease;
  }

  .irr-gauge-needle.is-dry {
    background: #d97706;
  }

  .irr-gauge-needle.is-wet {
    background: #3b82f6;
  }

  /* ── Status, Timer & Daily Runtime Budget Row ──────────────────────────── */
  .irr-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }

  .irr-state-line {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    min-width: 0;
  }

  .irr-state-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--secondary-text-color);
  }

  .irr-state-dot.is-ok {
    background: #10b981;
  }

  .irr-state-dot.is-active {
    background: #0ea5e9;
  }

  .irr-state-dot.is-info {
    background: #14b8a6;
  }

  .irr-state-dot.is-warn {
    background: #f59e0b;
  }

  .irr-state-dot.is-error {
    background: var(--error-color, #e53935);
  }

  .irr-state-label {
    color: var(--primary-text-color);
    font-weight: 500;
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
    /* Keep >= 28px touch target without inflating .irr-meta-row vertical height. */
    min-height: 28px;
    padding: 4px;
    margin: -4px 0;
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
    background: var(--kc-surface-subtle);
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    overflow: hidden;
    flex-shrink: 0;
  }

  .irr-budget-fill {
    display: block;
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--primary-color, #03a9f4);
    transition: width 0.25s ease;
  }

  .irr-budget-fill.has-usage {
    min-width: 3px;
  }

  .irr-budget-fill.is-warn {
    background: #f59e0b;
  }

  .irr-budget-fill.is-error {
    background: var(--error-color, #e53935);
  }

  /* ── Reservoir Telemetry Chips (EC, pH, Water Temp) ────────────────────── */
  .irr-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .irr-chip {
    appearance: none;
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    min-height: 28px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .irr-chip:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }

  .irr-chip:disabled {
    cursor: default;
  }

  .irr-chip ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }

  .irr-chip-lbl {
    color: var(--secondary-text-color);
    font-weight: 500;
  }

  .irr-chip-val {
    font-weight: 600;
  }

  .irr-chip-range {
    color: var(--secondary-text-color);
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
    color: var(--secondary-text-color);
  }

  .irr-skel-zone {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  /* Compact 360px container polish */
  @container (max-width: 340px) {
    .irr-zone-head {
      gap: 8px;
    }

    /* Let long localized pulsing countdowns wrap cleanly instead of crushing zone titles. */
    .irr-zone-head.is-pulsing {
      flex-wrap: wrap;
    }

    .irr-zone-head.is-pulsing .irr-water-btn {
      margin-left: auto;
    }

    .irr-water-btn {
      padding: 6px 10px;
      font-size: var(--kc-font-xs);
    }

    .irr-budget-bar {
      width: 38px;
    }
  }

  /* Only stack idle header button onto a second row on ultra-narrow widgets (< 265px) */
  @container (max-width: 265px) {
    .irr-zone-head {
      flex-wrap: wrap;
    }

    .irr-water-btn {
      margin-left: auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .irr-status-badge.is-active {
      animation: none;
    }
    .irr-zone-ident,
    .irr-drill-icon,
    .irr-vwc-btn,
    .irr-gauge-track,
    .irr-gauge-needle,
    .irr-budget-btn,
    .irr-budget-fill,
    .irr-chip {
      transition: none;
    }
  }
`;
