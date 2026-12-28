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
    margin-block-end: 10px;
  }

  .irr-zones {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .irr-zone {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }

  .irr-zone:not(:first-child) {
    padding-block-start: 12px;
    border-block-start: 1px solid var(--kc-divider);
  }

  .irr-zone:not(:last-child) {
    padding-block-end: 12px;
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
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
    min-height: 40px;
    flex: 1 1 0%;
    margin: 0;
    padding-block: 2px;
    padding-inline: 0 4px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .irr-zone-ident:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .irr-zone-ident:disabled {
    cursor: default;
  }

  .irr-zone-ident:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
  .irr-vwc-btn:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
  .irr-budget-btn:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
  .irr-chip:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
  .irr-water-btn.is-running:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .irr-status-badge.is-active {
    background: color-mix(in srgb, #0284c7 20%, transparent);
    color: color-mix(in srgb, #0284c7 80%, var(--primary-text-color, #212121));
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
    color: color-mix(in srgb, #0d9488 78%, var(--primary-text-color, #212121));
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
    /* AA-mixed muted text keeps >= 4.5:1 over --kc-hover-bg in HA Light mode. */
    color: var(--kc-text-muted);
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

  .irr-water-btn.is-running:hover:not(:disabled) {
    border-color: var(--kc-primary-icon);
    background: color-mix(in srgb, #0ea5e9 24%, transparent);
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
    margin-block-start: 0;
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
    margin-inline-start: auto;
    flex-shrink: 0;
  }

  .irr-lockout-active-hint {
    display: block;
    margin-block-start: 3px;
    font-size: var(--kc-font-xs);
    /* Raw --secondary-text-color dips below 4.5:1 on tinted .kc-alert.is-error in Light mode. */
    color: var(--kc-text-muted);
  }

  .irr-advisor-note {
    box-sizing: border-box;
    display: flex;
    align-items: flex-start;
    gap: 7px;
    min-width: 0;
    padding: 7px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 30%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .irr-advisor-note ha-icon {
    --mdc-icon-size: 16px;
    color: var(--kc-primary-icon);
    flex-shrink: 0;
    margin-block-start: 1px;
  }

  .irr-disabled-hint {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
    overflow-wrap: anywhere;
  }

  .irr-disabled-hint ha-icon {
    --mdc-icon-size: 15px;
    flex-shrink: 0;
    margin-block-start: 1px;
  }

  .irr-zone-error {
    margin-block-start: 0;
  }

  .irr-orphan-error {
    margin-block: 0 10px;
  }

  /* ── Substrate VWC Bullet-Gauge Block ──────────────────────────────────── */
  .irr-vwc-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .irr-vwc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 6px 10px;
    min-width: 0;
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
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    margin: 0;
    padding-block: 3px;
    padding-inline: 0 5px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .irr-vwc-btn:hover:not(:disabled) {
    color: var(--kc-primary-text);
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
    min-width: 0;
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
    box-sizing: border-box;
    position: relative;
    width: 100%;
    height: 14px;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    font: inherit;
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
    box-shadow: inset 0 0 0 1px var(--kc-primary-icon);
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

  /* Mix needle fills toward --primary-text-color so they clear >= 3:1 over both the track and colored zone bands. */
  .irr-gauge-needle {
    background: color-mix(in srgb, #10b981 58%, var(--primary-text-color, #212121));
  }

  .irr-gauge-needle.is-dry {
    background: color-mix(
      in srgb,
      var(--warning-color, #f59e0b) 58%,
      var(--primary-text-color, #212121)
    );
  }

  .irr-gauge-needle.is-wet {
    background: color-mix(in srgb, #3b82f6 72%, var(--primary-text-color, #212121));
  }

  /* ── Status, Timer & Daily Runtime Budget Row ──────────────────────────── */
  .irr-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 8px 12px;
    min-width: 0;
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
    max-width: 100%;
    white-space: nowrap;
  }

  .irr-state-dot {
    box-sizing: border-box;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--secondary-text-color);
  }

  .irr-state-dot.is-ok {
    background: color-mix(in srgb, #10b981 74%, var(--primary-text-color, #212121));
  }

  .irr-state-dot.is-active {
    background: color-mix(in srgb, #0ea5e9 74%, var(--primary-text-color, #212121));
  }

  .irr-state-dot.is-info {
    background: color-mix(in srgb, #14b8a6 74%, var(--primary-text-color, #212121));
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
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    max-width: 100%;
    margin: 0;
    padding: 4px;
    flex-shrink: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--secondary-text-color);
    font: inherit;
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
    box-sizing: border-box;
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
    background: var(--kc-warn-accent);
  }

  .irr-budget-fill.is-error {
    background: color-mix(
      in srgb,
      var(--error-color, #e53935) 80%,
      var(--primary-text-color, #212121)
    );
  }

  /* ── Reservoir Telemetry Chips (EC, pH, Water Temp) ────────────────────── */
  .irr-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .irr-chip {
    flex-wrap: nowrap;
    white-space: nowrap;
    min-width: 0;
    min-height: 28px;
    padding-inline: 10px;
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

  .irr-chip.is-drift:hover:not(:disabled) {
    border-color: var(--kc-warn-accent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 20%, transparent);
  }

  .irr-chip.is-drift ha-icon:first-child,
  .irr-chip.is-drift .irr-chip-arrow {
    color: color-mix(
      in srgb,
      var(--warning-color, #d97706) 50%,
      var(--primary-text-color, #212121)
    );
    font-weight: 700;
  }

  .irr-chip.is-unavailable {
    color: var(--kc-text-muted);
  }

  /* Compact 360px container polish */
  @container (max-width: 340px) {
    .irr-water-btn {
      min-width: 0;
      padding-inline: 10px;
      font-size: var(--kc-font-xs);
    }

    .irr-budget-bar {
      width: 38px;
    }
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
      overflow-wrap: anywhere;
    }

    .irr-vwc-head {
      flex-direction: column;
      align-items: flex-start;
      /* Keep >= 9px vertical clearance so <kc-tooltip>'s -7px touch halo never overlaps .irr-vwc-btn. */
      gap: 6px;
    }
  }

  /* Stack zone header deterministically on ultra-narrow widgets (< 305px) regardless of pulse state. */
  @container (max-width: 305px) {
    .irr-zone-head {
      flex-wrap: wrap;
    }

    /* Give the title block a floor basis so narrow headers wrap cleanly instead of crushing the name to 0px. */
    .irr-zone-ident {
      flex-basis: 160px;
    }

    .irr-zone-head .irr-water-btn {
      margin-inline-start: auto;
    }

    .irr-vwc-left {
      flex-wrap: wrap;
    }

    .irr-chip {
      flex-wrap: wrap;
      white-space: normal;
    }
  }

  /* Preserve borders, progress fills, and active pulse cue when Forced Colors strips box-shadow/backgrounds. */
  @media (forced-colors: active) {
    .irr-status-badge.is-active {
      outline: 2px solid Highlight;
      outline-offset: 2px;
    }

    button.irr-gauge:hover .irr-gauge-track {
      outline: 1px solid Highlight;
    }

    .irr-gauge-needle {
      background: Highlight;
      border-color: Canvas;
    }

    .irr-state-dot {
      border: 1px solid CanvasText;
    }

    .irr-budget-bar {
      border: 1px solid CanvasText;
    }

    .irr-budget-fill {
      background: Highlight;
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
