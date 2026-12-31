/**
 * Shared KrautControl card chrome, alerts, banners, alert rows, and inline
 * confirmation bar styles (ADR-19).
 */

import { css } from "lit";

/**
 * Dismissible inline alert banner (`.kc-alert`) shared across KrautControl cards.
 * Uses borderless Material 3 semantic tonal fills with a `3px` `border-inline-start`
 * accent stripe.
 */
export const KC_ALERT_STYLES = css`
  .kc-alert {
    box-sizing: border-box;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 8px);
    font-size: var(--kc-font-s, 0.8125rem);
    line-height: var(--kc-lh-normal, 1.45);
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color, #212121);
  }

  .kc-alert.is-error {
    border-inline-start: 3px solid var(--kc-error-accent);
    background: var(--kc-tint-error);
    color: var(--primary-text-color, #212121);
  }

  .kc-alert.is-warn {
    border-inline-start: 3px solid var(--kc-warn-accent);
    background: var(--kc-tint-warn);
    color: var(--primary-text-color, #212121);
  }

  .kc-alert.is-info {
    border-inline-start: 3px solid var(--kc-info-accent);
    background: var(--kc-tint-info);
    color: var(--primary-text-color, #212121);
  }

  .kc-alert.is-ok {
    border-inline-start: 3px solid var(--kc-ok-accent);
    background: var(--kc-tint-ok);
    color: var(--primary-text-color, #212121);
  }

  /* Single 3px accent stripe hierarchy: suppress inner 3px bar when ha-card::before is active. */
  ha-card:is(.tone-green, .tone-blue, .tone-amber, .tone-orange, .tone-red, .tone-cyan, .tone-grey):not(.is-chrome-state)
    .kc-alert:is(.is-error, .is-warn, .is-info, .is-ok) {
    border-inline-start-width: 1px;
  }

  .kc-alert-body {
    display: inline-flex;
    align-items: flex-start;
    gap: 7px;
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .kc-alert-body ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    line-height: 1;
    --mdc-icon-size: 17px;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .kc-alert.is-error .kc-alert-body ha-icon {
    color: var(--kc-error-accent);
  }

  .kc-alert.is-warn .kc-alert-body ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-alert.is-info .kc-alert-body ha-icon {
    color: var(--kc-info-accent);
  }

  .kc-alert.is-ok .kc-alert-body ha-icon {
    color: var(--kc-ok-accent);
  }

  .kc-alert-dismiss {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    min-height: 28px;
    background: transparent;
    border: none;
    color: var(--kc-subtle-muted);
    font-size: 0.9rem;
    line-height: 1;
    padding: 4px;
    margin-block: -4px;
    margin-inline: 0 -4px;
    cursor: pointer;
    border-radius: var(--kc-radius-s, 8px);
    --mdc-icon-size: 16px;
    flex-shrink: 0;
    transition:
      background-color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-alert-dismiss:hover {
    color: var(--primary-text-color, #212121);
    background: var(--kc-state-hover);
  }

  @media (forced-colors: active) {
    .kc-alert {
      border: 1px solid CanvasText;
    }

    .kc-alert:is(.is-error, .is-warn, .is-info, .is-ok) {
      border-inline-start-width: 3px;
    }

    .kc-alert-dismiss {
      border: 1px solid ButtonBorder;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-alert-dismiss {
      transition: none;
    }
  }
`;

/**
 * Top-first status alert banners (`.kc-alerts`, `.kc-alert-banner`) used by
 * Climate History and 24h Light Cycle cards.
 */
export const KC_ALERT_BANNER_STYLES = css`
  .kc-alerts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 10px;
  }

  .kc-alert-banner {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 7px 10px;
    border-radius: var(--kc-radius-s, 8px);
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.35;
    border: none;
    border-inline-start: 3px solid var(--kc-divider);
    color: var(--primary-text-color, #212121);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .kc-alert-banner ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    line-height: 1;
    --mdc-icon-size: 17px;
    flex-shrink: 0;
  }

  .kc-alert-banner.is-danger {
    background: var(--kc-tint-error);
    border-inline-start-color: var(--kc-error-accent);
  }

  .kc-alert-banner.is-danger ha-icon {
    color: var(--kc-error-accent);
  }

  .kc-alert-banner.is-warn {
    background: var(--kc-tint-warn);
    border-inline-start-color: var(--kc-warn-accent);
  }

  .kc-alert-banner.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-alert-banner.is-info {
    background: var(--kc-tint-info);
    border-inline-start-color: var(--kc-info-accent);
  }

  .kc-alert-banner.is-info ha-icon {
    color: var(--kc-info-accent);
  }

  @media (forced-colors: active) {
    .kc-alert-banner {
      border: 1px solid CanvasText;
      border-inline-start-width: 3px;
    }
  }
`;

/**
 * Interactive problem alert-row stacks (`.kc-alert-stack`, `.kc-alert-row`)
 * used by Status, Overview, and shared card chrome.
 * Borderless Material 3 tonal fill with a `3px` `border-inline-start` accent.
 */
export const KC_ALERT_ROW_STYLES = css`
  .kc-alert-stack {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  /* Keep persistent live-region stacks mounted while occupying 0px when empty. */
  .kc-alert-stack.is-empty {
    height: 0;
    overflow: hidden;
    margin-block-end: calc(-1 * var(--kc-stack-gap, 12px));
    pointer-events: none;
  }

  .kc-alert-row {
    box-sizing: border-box;
    --kc-alert-color: var(--info-color, #039be5);
    --kc-alert-bg: var(--kc-tint-info);
    --kc-alert-icon-color: var(--kc-info-accent);
    display: flex;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 8px);
    border: none;
    border-inline-start: 3px solid var(--kc-alert-icon-color, var(--kc-alert-color));
    background: var(--kc-alert-bg);
    color: var(--primary-text-color, #212121);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  button.kc-alert-row {
    appearance: none;
    width: 100%;
    margin: 0;
    font-family: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  button.kc-alert-row:hover:where(:not(:disabled)) {
    background: color-mix(in srgb, var(--kc-alert-color) 20%, var(--kc-surface-card));
  }

  button.kc-alert-row:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .kc-alert-row.sev-error {
    --kc-alert-color: var(--error-color, #e53935);
    --kc-alert-bg: var(--kc-tint-error);
    --kc-alert-icon-color: var(--kc-error-accent);
  }

  .kc-alert-row.sev-warning {
    --kc-alert-color: var(--warning-color, #ffa600);
    --kc-alert-bg: var(--kc-tint-warn);
    --kc-alert-icon-color: var(--kc-warn-accent);
  }

  .kc-alert-row.sev-info {
    --kc-alert-color: var(--info-color, #039be5);
    --kc-alert-bg: var(--kc-tint-info);
    --kc-alert-icon-color: var(--kc-info-accent);
  }

  .kc-alert-row-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    line-height: 1;
    --mdc-icon-size: 17px;
    color: var(--kc-alert-icon-color, var(--kc-alert-color));
    flex-shrink: 0;
    margin-top: 1px;
  }

  .kc-alert-row-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1 1 140px;
  }

  .kc-alert-row-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color, #212121);
    overflow-wrap: anywhere;
  }

  .kc-alert-row-detail {
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .kc-alert-row-affordance {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    line-height: 1;
    --mdc-icon-size: 14px;
    /* Match .kc-drill-icon resting contrast so chevrons clear >= 3:1 over tinted alert rows. */
    color: var(--kc-subtle-muted);
    opacity: 1;
    flex-shrink: 0;
    margin-top: 2px;
    transition:
      opacity var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  @media (forced-colors: active) {
    .kc-alert-row {
      border: 1px solid CanvasText;
      border-inline-start-width: 3px;
    }

    button.kc-alert-row {
      border-color: ButtonBorder;
    }

    button.kc-alert-row:disabled {
      border-color: GrayText;
      color: GrayText;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-alert-row,
    button.kc-alert-row,
    .kc-alert-row-affordance {
      transition: none;
    }
  }
`;

/**
 * Shared HA-native Material 3 card chrome & resilient state primitives:
 * - Standard `<ha-card>` shell (`container-type: inline-size`, `overflow: visible`, card surface)
 * - Card header bar with circular `36px` tinted icon badge (`.kc-icon-badge`), `<h2>` title, and subtle divider
 * - Shared utilities (`.kc-tabular`, `.kc-stack`, `.kc-drill-icon`, `.kc-card-footer`, `.kc-live-region`)
 * - Pulsing loading skeleton (`.kc-skeleton`, `.kc-skel-row`, `.kc-skel-box`, `.kc-skel-circle`, `.kc-skel-lines`)
 * - Calm empty/waiting state (`.kc-empty-state`, `.kc-empty-box`)
 * - Error box with explicit Retry pill (`.kc-error-box`, `.kc-error-msg`, `.kc-retry-btn`)
 */
export const KC_CARD_CHROME_STYLES = css`
  ha-card {
    display: block;
    box-sizing: border-box;
    container-type: inline-size;
    position: relative;
    /* Keep visible so <kc-tooltip> popovers & dropdown menus are never clipped by card bounds. */
    overflow: visible;
    padding: var(--kc-card-pad, 16px);
    color: var(--primary-text-color, #212121);
    background: var(--kc-surface-card);
  }

  /* Keep persistent live-region wrappers mounted with zero layout or flex-gap footprint when empty. */
  .kc-live-region.is-empty {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: 0;
    overflow: hidden;
    clip-path: inset(50%);
    border: 0;
    pointer-events: none;
  }

  .kc-tabular {
    font-variant-numeric: tabular-nums;
  }

  .kc-stack {
    display: flex;
    flex-direction: column;
    gap: var(--kc-stack-gap, 12px);
    min-width: 0;
  }

  .kc-drill-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 12px);
    height: var(--mdc-icon-size, 12px);
    --mdc-icon-size: 12px;
    line-height: 1;
    color: var(--kc-subtle-muted);
    opacity: 1;
    flex-shrink: 0;
    transition:
      opacity var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-drill-icon[icon="mdi:chevron-right"]:dir(rtl),
  :host(:dir(rtl)) .kc-drill-icon[icon="mdi:chevron-right"] {
    scale: -1 1;
  }

  .kc-card-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
  }

  .kc-card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    min-height: var(--kc-badge-size, 36px);
    margin-block-end: var(--kc-space-3, 12px);
    padding-block-end: 10px;
    border-block-end: 1px solid var(--kc-divider);
  }

  .kc-card-header-start {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    min-width: 0;
    flex: 1 1 auto;
  }

  /* Circular 36x36px tinted Material 3 header icon badge */
  .kc-icon-badge {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--kc-badge-size, 36px);
    height: var(--kc-badge-size, 36px);
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--kc-active-fill);
    color: var(--kc-primary-accent);
    --mdc-icon-size: 20px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-icon-badge ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 20px);
    height: var(--mdc-icon-size, 20px);
    line-height: 1;
    color: currentColor;
    flex-shrink: 0;
  }

  .kc-icon-badge.is-ok {
    background: var(--kc-tint-ok);
    color: var(--kc-ok-accent);
  }

  .kc-icon-badge.is-info {
    background: var(--kc-tint-info);
    color: var(--kc-info-accent);
  }

  .kc-icon-badge.is-warn {
    background: var(--kc-tint-warn);
    color: var(--kc-warn-accent);
  }

  .kc-icon-badge.is-error {
    background: var(--kc-tint-error);
    color: var(--kc-error-accent);
  }

  .kc-icon-badge.is-off,
  .kc-icon-badge.is-muted {
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
  }

  .kc-card-title {
    margin: 0;
    font-size: var(--kc-card-title-size, 1rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight, 1.28);
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    color: var(--primary-text-color, #212121);
    min-width: 0;
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .kc-card-title ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    --mdc-icon-size: 20px;
    color: var(--kc-primary-accent);
    line-height: 1;
    flex-shrink: 0;
  }

  .kc-card-header-badges {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .kc-badge {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 22px;
    margin: 0;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    vertical-align: middle;
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
    border: none;
    --mdc-icon-size: 14px;
    max-width: 100%;
  }

  .kc-badge ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    flex-shrink: 0;
  }

  .kc-skeleton {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .kc-skel-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }

  .kc-skel-box {
    height: 16px;
    border-radius: var(--kc-radius-s, 8px);
    background: var(--kc-surface-tonal);
    animation: kc-pulse 1.5s ease-in-out infinite;
  }

  .kc-skel-circle {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .kc-skel-lines {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  @keyframes kc-pulse {
    0%,
    100% {
      opacity: 0.55;
    }
    50% {
      opacity: 1;
    }
  }

  .kc-empty-state {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .kc-empty-state ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    --mdc-icon-size: 18px;
    color: var(--kc-subtle-muted);
    line-height: 1;
    flex-shrink: 0;
  }

  .kc-empty-box {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 120px;
    padding: 16px 14px;
    border-radius: var(--kc-radius-m, 12px);
    background: var(--kc-surface-tonal);
    border: 1px dashed var(--kc-divider, rgba(127, 127, 127, 0.3));
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--kc-subtle-muted);
    line-height: var(--kc-lh-normal, 1.45);
    overflow-wrap: anywhere;
  }

  .kc-empty-box ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    --mdc-icon-size: 18px;
    line-height: 1;
    flex-shrink: 0;
  }

  .kc-error-box {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 8px);
    background: var(--kc-tint-error);
    border: none;
    border-inline-start: 3px solid var(--kc-error-accent);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color, #212121);
  }

  /* Single 3px accent stripe hierarchy: suppress inner 3px bar when ha-card::before is active. */
  ha-card:is(.tone-green, .tone-blue, .tone-amber, .tone-orange, .tone-red, .tone-cyan, .tone-grey):not(.is-chrome-state)
    .kc-error-box {
    border-inline-start-width: 1px;
  }

  .kc-error-msg {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1 1 160px;
    overflow-wrap: anywhere;
  }

  .kc-error-msg ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    --mdc-icon-size: 18px;
    line-height: 1;
    color: var(--kc-error-accent);
    flex-shrink: 0;
  }

  .kc-retry-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    margin: 0;
    padding: 5px 12px;
    min-height: 32px;
    border-radius: var(--kc-radius-pill);
    border: none;
    background: var(--kc-surface-card);
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 14px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-retry-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    flex-shrink: 0;
  }

  .kc-retry-btn:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
    color: var(--primary-text-color, #212121);
  }

  .kc-retry-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @supports (text-box: trim-both cap alphabetic) {
    :where(.kc-badge, .kc-retry-btn) > span:where(:not(.kc-sr-only):not(.kc-chip-truncate)) {
      text-box: trim-both cap alphabetic;
    }
  }

  @media (pointer: coarse) {
    .kc-retry-btn {
      min-height: 40px;
    }
  }

  @media (forced-colors: active) {
    ha-card {
      border: 1px solid CanvasText;
    }

    .kc-icon-badge,
    .kc-badge,
    .kc-skel-box {
      border: 1px solid CanvasText;
    }

    .kc-error-box {
      border: 1px solid CanvasText;
      border-inline-start-width: 3px;
    }

    .kc-retry-btn {
      border: 1px solid ButtonBorder;
    }

    .kc-retry-btn:disabled {
      border-color: GrayText;
      color: GrayText;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-skel-box {
      animation: none;
    }
    .kc-drill-icon,
    .kc-icon-badge,
    .kc-retry-btn {
      transition: none;
    }
  }
`;

/**
 * Shared inline confirmation bar primitive (`.kc-confirm-bar`) with `.is-warn`
 * and `.is-danger` variants, icon+text block (`.kc-confirm-text`), and compact
 * right-aligned action row (`.kc-confirm-actions`).
 */
export const KC_CONFIRM_BAR_STYLES = css`
  .kc-confirm-bar {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    min-width: 0;
    padding: 9px 11px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 42%, transparent);
    background: var(--kc-active-fill);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color, #212121);
    overflow-wrap: break-word;
    animation: kc-panel-in var(--kc-dur-enter, 180ms)
      var(--kc-ease-out, cubic-bezier(0, 0, 0.2, 1)) backwards;
  }

  .kc-confirm-bar.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 45%, transparent);
    background: var(--kc-tint-warn);
  }

  .kc-confirm-bar.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
    border-inline-start: 3px solid var(--kc-error-accent);
    background: var(--kc-tint-error);
  }

  /* Single 3px accent stripe hierarchy: suppress inner 3px bar when ha-card::before is active. */
  ha-card:is(.tone-green, .tone-blue, .tone-amber, .tone-orange, .tone-red, .tone-cyan, .tone-grey):not(.is-chrome-state)
    .kc-confirm-bar.is-danger {
    border-inline-start-width: 1px;
  }

  .kc-confirm-text {
    display: inline-flex;
    align-items: flex-start;
    gap: 7px;
    flex: 1 1 180px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .kc-confirm-text ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    line-height: 1;
    --mdc-icon-size: 17px;
    color: var(--kc-primary-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .kc-confirm-bar.is-warn .kc-confirm-text ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-confirm-bar.is-danger .kc-confirm-text ha-icon {
    color: var(--kc-error-accent);
  }

  .kc-confirm-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
    max-width: 100%;
    margin-inline-start: auto;
  }

  .kc-confirm-actions .kc-btn-tonal,
  .kc-confirm-actions .kc-btn-secondary {
    min-height: 32px;
    padding: 5px 11px;
    font-size: var(--kc-font-xs);
  }

  /* Lift tonal buttons off the blue confirm bar so their pill outline stays distinct in Light & Dark. */
  .kc-confirm-bar .kc-btn-tonal {
    background: var(--kc-surface-card);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .kc-confirm-bar .kc-btn-tonal:hover:where(:not(:disabled)) {
    background: var(--kc-active-fill-hover);
  }

  @media (forced-colors: active) {
    .kc-confirm-bar {
      border-color: CanvasText;
    }

    .kc-confirm-bar .kc-btn-tonal {
      border: 1px solid ButtonBorder;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-confirm-bar {
      animation: none;
    }
  }
`;
