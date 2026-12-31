/**
 * Material 3 styles for `custom:kraut-control-irrigation-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, borderless Material 3 tonal zone cards,
 * hybrid tonal alert rows with 3px inline-start accent, MDI-only icons, WCAG 2.2 AA
 * contrast in Light, HA Core Light, Dark, and Forced Colors themes, and zero-overflow
 * responsiveness down to `320px`/`360px`).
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
    gap: 10px;
    min-width: 0;
  }

  /* Borderless Material 3 tonal zone card */
  .irr-zone {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    padding: 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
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
    gap: 10px;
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
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .irr-zone-ident:hover:not(:disabled) {
    background: var(--kc-state-hover);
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
    color: var(--kc-primary-accent);
  }

  .irr-status-badge.is-active {
    background: color-mix(in srgb, #0284c7 18%, var(--kc-surface-card, #fff));
    color: color-mix(in srgb, #0284c7 80%, var(--primary-text-color, #212121));
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--kc-accent-sky, #0ea5e9) 22%, transparent);
    animation: irr-pulse-ring 1.8s ease-in-out infinite;
  }

  @keyframes irr-pulse-ring {
    0%,
    100% {
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--kc-accent-sky, #0ea5e9) 18%, transparent);
    }
    50% {
      box-shadow: 0 0 0 5px color-mix(in srgb, var(--kc-accent-sky, #0ea5e9) 28%, transparent);
    }
  }

  .irr-status-badge.is-info {
    background: color-mix(in srgb, #14b8a6 18%, var(--kc-surface-card, #fff));
    color: color-mix(in srgb, #0d9488 78%, var(--primary-text-color, #212121));
  }

  /* Lift muted status circles off the tonal zone surface so their circular outline stays distinct. */
  .irr-status-badge.is-muted {
    background: var(--kc-surface-card);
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
    /* AA-mixed muted ink clears >= 4.5:1 over tonal zone cards and hover state layers in Light mode. */
    color: var(--kc-subtle-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .irr-water-btn {
    min-width: 112px;
    padding-inline: 12px;
    gap: 5px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .irr-water-btn.is-running {
    background: var(--kc-active-fill-hover);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color);
  }

  .irr-water-btn.is-running:hover:not(:disabled) {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 28%, var(--kc-surface-card, #fff));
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

  /* Lift admin lockout reset pill off the tinted error alert surface for clear contrast. */
  .irr-banner-reset {
    margin-inline-start: auto;
    flex-shrink: 0;
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
  }

  .irr-banner-reset:hover:not(:disabled) {
    background: var(--kc-surface-tonal-hover);
  }

  .irr-lockout-active-hint {
    display: block;
    margin-block-start: 3px;
    font-size: var(--kc-font-xs);
    /* AA-mixed muted text clears >= 4.5:1 on tinted .kc-alert.is-error in Light & Dark modes. */
    color: var(--kc-subtle-muted);
  }

  /* Hybrid Material 3 tonal info alert row (borderless fill + 3px start accent) */
  .irr-advisor-note {
    box-sizing: border-box;
    display: flex;
    align-items: flex-start;
    gap: 7px;
    min-width: 0;
    padding: 8px 10px;
    border: none;
    border-inline-start: 3px solid var(--kc-info-accent);
    border-radius: var(--kc-radius-s);
    background: var(--kc-tint-info);
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .irr-advisor-note ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    --mdc-icon-size: 16px;
    line-height: 1;
    color: var(--kc-info-accent);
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
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .irr-disabled-hint ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    --mdc-icon-size: 15px;
    line-height: 1;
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

  .irr-vwc-left .kc-chip.is-muted {
    background: var(--kc-surface-card);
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
    transition: color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .irr-vwc-btn:hover:not(:disabled) {
    color: var(--kc-primary-ink);
  }

  .irr-vwc-btn:disabled {
    cursor: default;
  }

  .irr-vwc-lbl {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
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
    min-height: 24px;
    gap: 4px;
  }

  .irr-vwc-target-wrap kc-tooltip,
  .irr-state-line kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }

  .irr-vwc-target {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    line-height: 1.3;
  }

  /* Horizontal Bullet-Gauge */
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
    box-shadow: inset 0 0 0 1px var(--kc-primary-accent);
  }

  .irr-gauge.is-unavailable .irr-gauge-track {
    opacity: 0.45;
  }

  .irr-gauge-track {
    transition: box-shadow var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .irr-gauge-zone {
    position: absolute;
    top: 0;
    bottom: 0;
  }

  .irr-gauge-zone.is-dry {
    background: color-mix(in srgb, var(--kc-accent-amber, #f59e0b) 18%, transparent);
  }

  .irr-gauge-zone.is-wet {
    background: color-mix(in srgb, #3b82f6 18%, transparent);
  }

  /* Mix needle fills toward --primary-text-color so they clear >= 3:1 over both track and colored zone bands. */
  .irr-gauge-needle {
    background: color-mix(
      in srgb,
      var(--kc-accent-emerald, #10b981) 56%,
      var(--primary-text-color, #212121)
    );
  }

  .irr-gauge-needle.is-dry {
    background: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 54%,
      var(--primary-text-color, #212121)
    );
  }

  .irr-gauge-needle.is-wet {
    background: color-mix(in srgb, #3b82f6 70%, var(--primary-text-color, #212121));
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
    color: var(--kc-subtle-muted);
  }

  .irr-state-line {
    display: inline-flex;
    align-items: center;
    flex-wrap: nowrap;
    min-height: 24px;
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
    background: var(--kc-subtle-muted);
  }

  .irr-state-dot.is-ok {
    background: var(--kc-ok-accent);
  }

  .irr-state-dot.is-active {
    background: var(--kc-info-accent);
  }

  .irr-state-dot.is-info {
    background: color-mix(in srgb, #14b8a6 74%, var(--primary-text-color, #212121));
  }

  .irr-state-dot.is-warn {
    background: var(--kc-warn-accent);
  }

  .irr-state-dot.is-error {
    background: var(--kc-error-accent);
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
    color: var(--kc-subtle-muted);
    font: inherit;
    font-size: var(--kc-font-xs);
    cursor: pointer;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .irr-budget-btn:hover:not(:disabled) {
    background: var(--kc-state-hover);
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
    overflow: hidden;
    flex-shrink: 0;
  }

  .irr-budget-fill {
    display: block;
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-primary-accent);
    transition: width var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .irr-budget-fill.has-usage {
    min-width: 3px;
  }

  .irr-budget-fill.is-warn {
    background: var(--kc-warn-accent);
  }

  .irr-budget-fill.is-error {
    background: var(--kc-error-accent);
  }

  /* ── Reservoir Telemetry Chips (EC, pH, Water Temp) ────────────────────── */
  .irr-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  /* Lift borderless reservoir pills off the tonal zone surface onto the card surface. */
  .irr-chip {
    flex-wrap: nowrap;
    white-space: nowrap;
    min-width: 0;
    min-height: 28px;
    padding-inline: 10px;
    background: var(--kc-surface-card);
    font-weight: 400;
    line-height: 1.25;
  }

  .irr-chip:hover:not(:disabled) {
    background: var(--kc-surface-tonal-hover);
  }

  .irr-chip ha-icon {
    color: var(--kc-subtle-muted);
  }

  .irr-chip-lbl {
    color: var(--kc-subtle-muted);
    font-weight: 500;
  }

  .irr-chip-val {
    font-weight: 600;
  }

  .irr-chip-range {
    color: var(--kc-subtle-muted);
    font-weight: 500;
  }

  .irr-chip.is-drift {
    background: var(--kc-tint-warn);
  }

  .irr-chip.is-drift:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, var(--kc-surface-card, #fff));
  }

  .irr-chip.is-drift ha-icon:first-child,
  .irr-chip.is-drift .irr-chip-arrow {
    color: color-mix(
      in srgb,
      var(--warning-color, #d97706) 46%,
      var(--primary-text-color, #212121)
    );
    font-weight: 700;
  }

  .irr-chip.is-unavailable {
    color: var(--kc-subtle-muted);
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

  /* Deterministic container stacks below 320px inner width prevent 1↔2 row bounces on narrow phones. */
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

  @media (pointer: coarse) {
    .irr-water-btn,
    .irr-banner-reset {
      min-height: 44px;
    }
  }

  /* Preserve borders, progress fills, and active pulse cue when Forced Colors strips tonal fills/shadows. */
  @media (forced-colors: active) {
    .irr-zone {
      border: 1px solid CanvasText;
    }

    .irr-advisor-note {
      border: 1px solid CanvasText;
      border-inline-start-width: 3px;
    }

    .irr-banner-reset {
      border: 1px solid ButtonBorder;
    }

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
