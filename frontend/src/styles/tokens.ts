/**
 * Shared KrautControl Design-System Tokens & CSS Primitives.
 *
 * Aligns all KrautControl Lit cards with Home Assistant's native typography
 * variables (`--ha-font-size-s/m/l/xl`, `--ha-card-header-font-size`,
 * `--ha-line-height-*`) while enforcing a readable floor (>= 12px), unified
 * `<select>` styling (`.kc-select`), divider-based lists (`.kc-divider-list`),
 * card chrome/alerts/chips/priority badges/KPI tiles/confirm bars/bullet gauges,
 * and consistent hover / focus-visible rings in both Light and Dark themes.
 */

import { css } from "lit";

/**
 * Core CSS custom properties and accessible `:focus-visible` ring.
 * Include as the first entry in `static override styles = [KC_TOKENS, ...]`.
 */
export const KC_TOKENS = css`
  :host {
    display: block;

    /* HA-native typography scale with readable >= 12px floor */
    --kc-font-xs: max(12px, var(--ha-font-size-s, 0.78rem));
    --kc-font-s: max(12.5px, var(--ha-font-size-s, 0.8125rem));
    --kc-font-m: var(--ha-font-size-m, 0.875rem);
    --kc-font-subhead: 0.9375rem;
    --kc-font-l: var(--ha-font-size-l, 1rem);
    --kc-card-title-size: var(--ha-font-size-l, 1rem);

    --kc-lh-tight: var(--ha-line-height-condensed, 1.28);
    --kc-lh-normal: var(--ha-line-height-normal, 1.45);

    /* Radii, spacing & surfaces */
    --kc-radius-s: 6px;
    --kc-radius-m: 10px;
    --kc-radius-l: 12px;
    --kc-radius-pill: 999px;

    --kc-divider: var(--divider-color, rgba(127, 127, 127, 0.24));
    --kc-border-strong: var(--divider-color, rgba(127, 127, 127, 0.36));
    --kc-surface-card: var(--ha-card-background, var(--card-background-color, #fff));
    --kc-surface-subtle: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    --kc-surface-recessed: color-mix(in srgb, var(--kc-surface-subtle) 50%, var(--kc-surface-card));
    --kc-surface-input: color-mix(in srgb, var(--kc-surface-subtle) 22%, var(--kc-surface-card));
    --kc-hover-bg: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, transparent);
    /* WCAG 2.1 AA contrast-safe mixes across HA Light & Dark themes (with light fallbacks if unthemed). */
    --kc-warn-accent: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 64%,
      var(--primary-text-color, #212121)
    );
    --kc-info-accent: color-mix(
      in srgb,
      var(--info-color, #039be5) 72%,
      var(--primary-text-color, #212121)
    );
    --kc-text-muted: color-mix(
      in srgb,
      var(--secondary-text-color, #727272) 70%,
      var(--primary-text-color, #212121)
    );
    --kc-primary-icon: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 68%,
      var(--primary-text-color, #212121)
    );
    --kc-primary-text: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 60%,
      var(--primary-text-color, #212121)
    );
    /* AA-mixed primary so focus rings clear >= 3:1 on Light (#fff/#e5e5e5), Dark, and media stages. */
    --kc-focus-ring: 2px solid var(--kc-primary-icon);
    /* Shared sensor-placement palette (Climate History probes + Regulated Devices chips). */
    --kc-placement-canopy: #10b981;
    --kc-placement-upper: #ef4444;
    --kc-placement-lower: #6366f1;
    --kc-placement-controller-probe: #a855f7;
    --kc-placement-monitor-only: #9ca3af;
  }

  /* Elevate active card above grid siblings so floating tooltips & menus never clip under neighbors. */
  :host(:hover),
  :host(:focus-within),
  :host(:has(kc-tooltip[data-open])) {
    position: relative;
    z-index: 20;
  }

  :focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }

  .kc-sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }
`;

/**
 * Shared touch-friendly `<select>` styling.
 *
 * Uses `appearance: none` + fixed `40px` height + neutral theme-compatible SVG
 * chevron so macOS/Safari and iOS render crisp, uniform dropdowns across Light
 * and Dark modes without squished native double arrows.
 */
export const KC_SELECT_STYLES = css`
  .kc-select {
    appearance: none;
    -webkit-appearance: none;
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    min-height: 40px;
    height: 40px;
    padding-block: 0;
    padding-inline: 12px 36px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.36));
    background-color: var(
      --kc-surface-input,
      color-mix(
        in srgb,
        var(--kc-surface-subtle, rgba(127, 127, 127, 0.08)) 22%,
        var(--kc-surface-card, #fff)
      )
    );
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2378828e' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 11px center;
    background-size: 16px 16px;
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .kc-select:dir(rtl),
  :host(:dir(rtl)) .kc-select {
    background-position: left 11px center;
  }

  .kc-select:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-select:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--kc-primary-icon, #0d7db0));
    outline-offset: 2px;
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-select:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-select {
      transition: none;
    }
  }
`;

/**
 * Shared divider-list primitives replacing box-in-box "border soup"
 * inside `<ha-card>` containers.
 */
export const KC_DIVIDER_LIST_STYLES = css`
  .kc-divider-list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
  }

  .kc-divider-item {
    box-sizing: border-box;
    min-width: 0;
    padding: 10px 6px;
    border-top: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: transparent;
    transition: background-color 0.15s ease;
  }

  .kc-divider-item:first-child {
    border-top: none;
    padding-top: 4px;
  }

  .kc-divider-item:hover {
    background: var(--kc-hover-bg, color-mix(in srgb, var(--primary-color, #03a9f4) 7%, transparent));
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-warn {
    background: color-mix(in srgb, var(--warning-color, #ff9800) 9%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 9%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-divider-item {
      transition: none;
    }
  }
`;

/**
 * Dismissible inline alert banner (`.kc-alert`) shared across KrautControl cards.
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
    border-radius: var(--kc-radius-s, 6px);
    font-size: var(--kc-font-s, 0.8125rem);
    line-height: var(--kc-lh-normal, 1.45);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
  }

  .kc-alert.is-error {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
    border-inline-start: 3px solid var(--error-color, #e53935);
    background: color-mix(in srgb, var(--error-color, #e53935) 11%, transparent);
    color: var(--primary-text-color);
  }

  .kc-alert.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
    border-inline-start: 3px solid var(--warning-color, #ff9800);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 11%, transparent);
    color: var(--primary-text-color);
  }

  .kc-alert.is-info {
    border-color: color-mix(in srgb, var(--info-color, #00acc1) 42%, transparent);
    border-inline-start: 3px solid var(--info-color, #00acc1);
    background: color-mix(in srgb, var(--info-color, #00acc1) 11%, transparent);
    color: var(--primary-text-color);
  }

  .kc-alert.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 42%, transparent);
    border-inline-start: 3px solid var(--success-color, #43a047);
    background: color-mix(in srgb, var(--success-color, #43a047) 11%, transparent);
    color: var(--primary-text-color);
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
    --mdc-icon-size: 17px;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .kc-alert.is-error .kc-alert-body ha-icon {
    color: var(--error-color, #e53935);
  }

  .kc-alert.is-warn .kc-alert-body ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-alert.is-info .kc-alert-body ha-icon {
    color: var(--kc-info-accent);
  }

  .kc-alert.is-ok .kc-alert-body ha-icon {
    color: color-mix(in srgb, var(--success-color, #43a047) 72%, var(--primary-text-color, #212121));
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
    color: var(--kc-text-muted);
    font-size: 0.9rem;
    line-height: 1;
    padding: 4px;
    margin-block: -4px;
    margin-inline: 0 -4px;
    cursor: pointer;
    border-radius: var(--kc-radius-s, 6px);
    --mdc-icon-size: 16px;
    flex-shrink: 0;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .kc-alert-dismiss:hover {
    color: var(--primary-text-color);
    background: rgba(127, 127, 127, 0.16);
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
    border-radius: var(--kc-radius-s, 6px);
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.35;
    border: 1px solid var(--kc-divider);
    border-inline-start-width: 3px;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .kc-alert-banner ha-icon {
    --mdc-icon-size: 17px;
    flex-shrink: 0;
  }

  .kc-alert-banner.is-danger {
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
    border-inline-start-color: var(--error-color, #e53935);
  }

  .kc-alert-banner.is-danger ha-icon {
    color: var(--error-color, #e53935);
  }

  .kc-alert-banner.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 12%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 42%, transparent);
    border-inline-start-color: var(--warning-color, #f59e0b);
  }

  .kc-alert-banner.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-alert-banner.is-info {
    background: color-mix(in srgb, #00acc1 12%, transparent);
    border-color: color-mix(in srgb, #00acc1 40%, transparent);
    border-inline-start-color: #00acc1;
  }

  .kc-alert-banner.is-info ha-icon {
    color: color-mix(in srgb, #00acc1 70%, var(--primary-text-color, #212121));
  }
`;

/**
 * Interactive problem alert-row stacks (`.kc-alert-stack`, `.kc-alert-row`)
 * used by Status and Overview cards.
 */
export const KC_ALERT_ROW_STYLES = css`
  .kc-alert-stack {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .kc-alert-row {
    box-sizing: border-box;
    --kc-alert-color: var(--info-color, #039be5);
    border-radius: var(--kc-radius-s, 6px);
    border: 1px solid color-mix(in srgb, var(--kc-alert-color) 40%, transparent);
    background: color-mix(in srgb, var(--kc-alert-color) 11%, transparent);
    color: var(--primary-text-color);
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .kc-alert-row.sev-error {
    --kc-alert-color: var(--error-color, #e53935);
  }

  .kc-alert-row.sev-warning {
    --kc-alert-color: var(--warning-color, #f59e0b);
    --kc-alert-icon-color: var(--kc-warn-accent);
  }

  .kc-alert-row.sev-info {
    --kc-alert-color: var(--info-color, #039be5);
    --kc-alert-icon-color: var(--kc-info-accent);
  }

  .kc-alert-row-icon {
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
    flex: 1 1 auto;
  }

  .kc-alert-row-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .kc-alert-row-detail {
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }

  .kc-alert-row-affordance {
    --mdc-icon-size: 14px;
    /* Match .kc-drill-icon resting contrast so chevrons clear >= 3:1 over tinted alert rows. */
    color: var(--kc-text-muted);
    opacity: 0.85;
    flex-shrink: 0;
    margin-top: 2px;
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-alert-row,
    .kc-alert-row-affordance {
      transition: none;
    }
  }
`;

/**
 * Shared HA-native card chrome & resilient state primitives:
 * - Standard `<ha-card>` shell (`display: block`, `container-type: inline-size`, `overflow: visible`, card surface)
 * - Optional card header bar (`.kc-card-header`, `.kc-card-title`, `.kc-card-header-badges`, `.kc-badge`)
 * - Shared utilities (`.kc-tabular`, `.kc-stack`, `.kc-drill-icon`, `.kc-card-footer`)
 * - Pulsing loading skeleton (`.kc-skeleton`, `.kc-skel-row`, `.kc-skel-box`, `.kc-skel-circle`, `.kc-skel-lines`)
 * - Calm empty/waiting state (`.kc-empty-state`, `.kc-empty-box`)
 * - Error box with explicit Retry button (`.kc-error-box`, `.kc-error-msg`, `.kc-retry-btn`)
 */
export const KC_CARD_CHROME_STYLES = css`
  ha-card {
    display: block;
    box-sizing: border-box;
    container-type: inline-size;
    position: relative;
    /* Keep visible so <kc-tooltip> popovers are never clipped by card bounds. */
    overflow: visible;
    padding: 14px 16px;
    color: var(--primary-text-color);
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
    color: var(--kc-text-muted);
    opacity: 0.85;
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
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
    color: var(--secondary-text-color);
  }

  .kc-card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 10px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--kc-divider);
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
    color: var(--primary-text-color);
    min-width: 0;
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .kc-card-title ha-icon {
    --mdc-icon-size: 20px;
    color: var(--kc-primary-icon);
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
    /* +1px top / -1px bottom optical offset counters Roboto's ~1px cap-to-baseline bias across 1x & 2x DPR. */
    padding: 3px 9px 1px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    vertical-align: middle;
    background: var(--kc-surface-recessed);
    color: var(--kc-text-muted);
    border: 1px solid var(--kc-divider);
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
    transform: translateY(-1px);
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
    border-radius: var(--kc-radius-s, 6px);
    background: var(--kc-surface-subtle);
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
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }

  .kc-empty-state ha-icon {
    --mdc-icon-size: 18px;
    color: var(--kc-text-muted);
    flex-shrink: 0;
    opacity: 0.85;
  }

  .kc-empty-box {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 120px;
    padding: 16px 14px;
    border-radius: var(--kc-radius-m, 10px);
    background: var(--kc-surface-recessed);
    border: 1px dashed var(--kc-divider, rgba(127, 127, 127, 0.3));
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--kc-text-muted);
    line-height: var(--kc-lh-normal, 1.45);
    overflow-wrap: anywhere;
  }

  .kc-empty-box ha-icon {
    --mdc-icon-size: 18px;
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
    border-radius: var(--kc-radius-s, 6px);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, transparent);
    border: 1px solid color-mix(in srgb, var(--error-color, #e53935) 40%, transparent);
    border-inline-start: 3px solid var(--error-color, #e53935);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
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
    --mdc-icon-size: 18px;
    color: var(--error-color, #e53935);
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
    padding: 6px 10px 4px;
    min-height: 30px;
    border-radius: var(--kc-radius-s, 6px);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 14px;
    transition: border-color 0.15s ease, color 0.15s ease;
  }

  .kc-retry-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    transform: translateY(-1px);
    flex-shrink: 0;
  }

  .kc-retry-btn:hover:where(:not(:disabled)) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--kc-primary-text);
  }

  .kc-retry-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-skel-box {
      animation: none;
    }
    .kc-drill-icon,
    .kc-retry-btn {
      transition: none;
    }
  }
`;

/**
 * Shared 3-tier Home Assistant-native button hierarchy:
 * - `.kc-btn-tonal`: primary card action (`>= 36px` pill, primary accent tint, `--primary-text-color`)
 * - `.kc-btn-secondary`: compact neutral action (`>= 32px` pill, subtle fill, strong border)
 * - `.kc-icon-btn`: `36×36px` icon-only row/toolbar control (with `.is-danger` destructive variant)
 */
export const KC_BUTTON_STYLES = css`
  .kc-btn-tonal {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 36px;
    margin: 0;
    padding: 7px 14px 5px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 48%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.2;
    vertical-align: middle;
    cursor: pointer;
    max-width: 100%;
    --mdc-icon-size: 17px;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .kc-btn-tonal ha-icon,
  .kc-btn-secondary ha-icon,
  .kc-icon-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 16px);
    height: var(--mdc-icon-size, 16px);
    line-height: 1;
    flex-shrink: 0;
  }

  .kc-btn-tonal ha-icon,
  .kc-btn-secondary ha-icon {
    transform: translateY(-1px);
  }

  .kc-btn-tonal ha-icon {
    color: var(--kc-primary-icon);
  }

  .kc-btn-tonal:hover:where(:not(:disabled)) {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 20%, transparent);
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-btn-secondary {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 32px;
    margin: 0;
    padding: 6px 12px 4px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    vertical-align: middle;
    cursor: pointer;
    max-width: 100%;
    --mdc-icon-size: 15px;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }

  .kc-btn-secondary:hover:where(:not(:disabled)) {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
    color: var(--kc-primary-text);
  }

  .kc-icon-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 18px;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }

  .kc-icon-btn:hover:where(:not(:disabled)) {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
    color: var(--kc-primary-icon);
  }

  .kc-btn-secondary.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 55%, transparent);
    background: color-mix(in srgb, var(--error-color, #e53935) 11%, transparent);
    color: var(--primary-text-color);
  }

  .kc-icon-btn.is-danger:hover:where(:not(:disabled)) {
    border-color: var(--error-color, #e53935);
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, transparent);
    color: var(--error-color, #e53935);
  }

  .kc-btn-secondary.is-danger:hover:where(:not(:disabled)) {
    border-color: var(--error-color, #e53935);
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
    color: var(--primary-text-color);
  }

  .kc-btn-tonal:disabled,
  .kc-btn-secondary:disabled,
  .kc-icon-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-btn-tonal,
    .kc-btn-secondary,
    .kc-icon-btn {
      transition: none;
    }
  }
`;

/**
 * Shared segmented pill/tab control (`.kc-segmented`, `.kc-seg-btn`) for
 * metric/range switchers (`climate-chart-card`), timeline filters (`journal-card`),
 * and view/calculator tabs (`field-guide-card`).
 */
export const KC_SEGMENTED_STYLES = css`
  .kc-segmented {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px;
    padding: 3px;
    border-radius: var(--kc-radius-m, 10px);
    background: var(--kc-surface-recessed);
    border: 1px solid var(--kc-divider);
    max-width: 100%;
  }

  .kc-seg-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 30px;
    margin: 0;
    padding: 5px 10px 3px;
    border-radius: calc(var(--kc-radius-m, 10px) - 3px);
    border: 1px solid transparent;
    background: transparent;
    color: var(--kc-text-muted);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    vertical-align: middle;
    cursor: pointer;
    --mdc-icon-size: 15px;
    transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }

  .kc-seg-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 15px);
    height: var(--mdc-icon-size, 15px);
    line-height: 1;
    transform: translateY(-1px);
    flex-shrink: 0;
  }

  .kc-seg-btn:hover:where(:not(:disabled)) {
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }

  .kc-seg-btn.is-active,
  .kc-seg-btn[aria-selected="true"],
  .kc-seg-btn[aria-pressed="true"] {
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    border-color: var(--kc-divider);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }

  .kc-seg-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-seg-btn {
      transition: none;
    }
  }
`;

/**
 * Shared text/number input, textarea, and field-label primitives paired 1:1
 * with `KC_SELECT_STYLES` (`40px` height, `10px` radius, identical focus ring).
 */
export const KC_INPUT_STYLES = css`
  .kc-field-label {
    display: block;
    margin-bottom: 4px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--kc-text-muted);
  }

  .kc-input,
  .kc-textarea {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    padding: 8px 12px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.36));
    background-color: var(
      --kc-surface-input,
      color-mix(
        in srgb,
        var(--kc-surface-subtle, rgba(127, 127, 127, 0.08)) 22%,
        var(--kc-surface-card, #fff)
      )
    );
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: var(--kc-lh-normal, 1.45);
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .kc-input::placeholder,
  .kc-textarea::placeholder {
    color: var(--kc-text-muted);
    opacity: 1;
  }

  .kc-input {
    min-height: 40px;
    height: 40px;
  }

  .kc-textarea {
    min-height: 80px;
    resize: vertical;
  }

  .kc-input:hover:not(:disabled),
  .kc-textarea:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-input:focus-visible,
  .kc-textarea:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--kc-primary-icon, #0d7db0));
    outline-offset: 2px;
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-input:disabled,
  .kc-textarea:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-input,
    .kc-textarea {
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
    padding: 9px 11px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 42%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }

  .kc-confirm-bar.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 45%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 12%, transparent);
  }

  .kc-confirm-bar.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
    border-inline-start: 3px solid var(--error-color, #e53935);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, var(--kc-surface-card));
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
    --mdc-icon-size: 17px;
    color: var(--kc-primary-icon);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .kc-confirm-bar.is-warn .kc-confirm-text ha-icon {
    color: color-mix(in srgb, var(--warning-color, #d97706) 50%, var(--primary-text-color, #212121));
  }

  .kc-confirm-bar.is-danger .kc-confirm-text ha-icon {
    color: var(--error-color, #e53935);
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
    padding: 6px 11px 4px;
    font-size: var(--kc-font-xs);
  }
`;

/**
 * Shared horizontal target-band bullet gauge primitive (`.kc-gauge-track`,
 * `.kc-gauge-band`, `.kc-gauge-needle`) used by Curing RH and Irrigation VWC gauges.
 */
export const KC_BULLET_GAUGE_STYLES = css`
  .kc-gauge-track {
    display: block;
    position: relative;
    width: 100%;
    height: 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    overflow: hidden;
  }

  .kc-gauge-band {
    position: absolute;
    top: 0;
    bottom: 0;
    box-sizing: border-box;
    background: color-mix(in srgb, var(--success-color, #10b981) 36%, transparent);
    border-inline: 1.5px solid var(--success-color, #10b981);
  }

  .kc-gauge-needle {
    position: absolute;
    top: 50%;
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border-radius: 50%;
    transform: translate(-50%, -50%);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.34);
    pointer-events: none;
    z-index: 2;
    transition: left 0.25s ease;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-gauge-needle {
      transition: none;
    }
  }
`;

/**
 * Shared 36×36 circular semantic icon badge primitive (`.kc-icon-circle`) with
 * WCAG 2.1 AA tinted backgrounds and adaptive icon contrast in Light & Dark modes.
 */
export const KC_ICON_CIRCLE_STYLES = css`
  .kc-icon-circle {
    width: var(--kc-icon-circle-size, 36px);
    height: var(--kc-icon-circle-size, 36px);
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    --mdc-icon-size: var(--kc-icon-circle-icon, 20px);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
  }

  .kc-icon-circle.is-ok {
    background: color-mix(in srgb, var(--success-color, #10b981) 18%, transparent);
    color: color-mix(in srgb, var(--success-color, #10b981) 66%, var(--primary-text-color, #212121));
  }

  .kc-icon-circle.is-info {
    background: color-mix(in srgb, var(--info-color, #0ea5e9) 18%, transparent);
    color: color-mix(in srgb, var(--info-color, #0ea5e9) 66%, var(--primary-text-color, #212121));
  }

  .kc-icon-circle.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 18%, transparent);
    color: var(--kc-warn-accent);
  }

  .kc-icon-circle.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
    color: var(--error-color, #e53935);
  }

  .kc-icon-circle.is-muted {
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
  }
`;

/**
 * Shared pixel-aligned horizontal tick & axis-label row (`.kc-x-ticks`,
 * `.kc-x-tick`, `.kc-x-axis`, `.kc-x-lbl`) used by Climate History and 24h Light Cycle.
 */
export const KC_X_AXIS_STYLES = css`
  .kc-x-ticks {
    position: relative;
    width: 100%;
    height: var(--kc-x-tick-h, 4px);
  }

  .kc-x-tick {
    position: absolute;
    top: 0;
    width: 1px;
    height: var(--kc-x-tick-h, 4px);
    background: var(--divider-color, rgba(127, 127, 127, 0.5));
  }

  .kc-x-tick.is-end {
    transform: translateX(-1px);
  }

  .kc-x-axis {
    position: relative;
    width: 100%;
    height: 16px;
    margin-top: var(--kc-x-axis-gap, 3px);
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.25;
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }

  .kc-x-lbl {
    position: absolute;
    top: 0;
    white-space: nowrap;
  }

  .kc-x-lbl.is-start {
    left: 0;
  }

  .kc-x-lbl.is-mid {
    transform: translateX(-50%);
  }

  .kc-x-lbl.is-end {
    right: 0;
  }
`;

/**
 * Shared safe rendered-Markdown container styles (`.kc-md`, `.ai-md-code`,
 * `.ai-md-table-wrap`) paired with `markdown.ts:renderSafeMarkdownHtml`.
 */
export const KC_MARKDOWN_STYLES = css`
  .kc-md {
    min-width: 0;
    font-size: var(--kc-md-font-size, var(--kc-font-s));
    line-height: var(--kc-md-lh, 1.5);
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }

  .kc-md > :first-child {
    margin-top: 0;
  }

  .kc-md > :last-child {
    margin-bottom: 0;
  }

  .kc-md h3,
  .kc-md h4 {
    margin: 12px 0 5px;
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }

  .kc-md p {
    margin: 6px 0;
  }

  .kc-md ul,
  .kc-md ol {
    margin: 5px 0;
    padding-inline-start: 18px;
  }

  .kc-md li {
    margin: 3px 0;
  }

  .kc-md blockquote {
    margin: 8px 0;
    padding: 6px 10px;
    border-inline-start: 3px solid var(--kc-md-quote-accent, var(--kc-primary-icon));
    border-start-end-radius: var(--kc-radius-s);
    border-end-end-radius: var(--kc-radius-s);
    background: var(--kc-md-quote-bg, var(--kc-surface-card));
    color: var(--kc-text-muted);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
  }

  .kc-md a {
    color: var(--kc-md-link, var(--kc-primary-text));
    font-weight: 500;
    text-decoration: underline;
    text-underline-offset: 2px;
    overflow-wrap: anywhere;
  }

  .kc-md code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    /* Keep inline code at or above the 12px readability floor even inside compact prose/tables. */
    font-size: max(var(--kc-font-xs), 0.875em);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    padding: 1px 4px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--primary-text-color, #212121) 7%, transparent);
    overflow-wrap: anywhere;
  }

  .kc-md .ai-md-code {
    box-sizing: border-box;
    margin: 8px 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(
      --kc-md-code-bg,
      color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent)
    );
    overflow-x: auto;
    max-width: 100%;
    font-size: var(--kc-font-xs);
    line-height: 1.45;
  }

  .kc-md .ai-md-code code {
    padding: 0;
    background: transparent;
    font-size: inherit;
    white-space: pre;
    overflow-wrap: normal;
  }

  .kc-md .ai-md-table-wrap {
    box-sizing: border-box;
    max-width: 100%;
    overflow-x: auto;
    margin: 8px 0;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
  }

  .kc-md table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
  }

  .kc-md th {
    padding: 6px 8px;
    background: var(--kc-surface-recessed);
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
    font-weight: 600;
    border-bottom: 1px solid var(--kc-divider);
    text-align: start;
    white-space: nowrap;
  }

  .kc-md td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--kc-divider);
    text-align: start;
  }

  .kc-md tbody tr:last-child td {
    border-bottom: none;
  }

  .kc-md td code {
    white-space: nowrap;
  }

  .kc-md hr {
    border: none;
    border-top: 1px solid var(--kc-divider);
    margin: 10px 0;
  }
`;

/**
 * Shared status/metadata pill chip primitive (`.kc-chip`) with interactive
 * `button.kc-chip` hover states and semantic `.is-ok`/`.is-warn`/`.is-error`/`.is-info`
 * tints. Cards layer card-specific modifiers on top without re-declaring base pill CSS.
 */
export const KC_CHIP_STYLES = css`
  .kc-chip {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 26px;
    margin: 0;
    /* +1px top / -1px bottom optical offset counters Roboto's ~1px cap-to-baseline bias across 1x & 2x DPR. */
    padding: 4px 9px 2px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    vertical-align: middle;
    color: var(--primary-text-color);
    background: var(--kc-surface-recessed);
    border: 1px solid var(--kc-divider);
    --mdc-icon-size: 14px;
    max-width: 100%;
  }

  .kc-chip:where(.is-compact) {
    min-height: 22px;
    gap: 4px;
    padding: 3px 8px 1px;
    --mdc-icon-size: 13px;
  }

  .kc-chip.is-filter {
    min-height: 28px;
    padding: 5px 10px 3px;
    font-weight: 500;
    color: var(--kc-text-muted);
  }

  .kc-chip.is-filter.is-active,
  .kc-chip.is-filter[aria-pressed="true"],
  .kc-chip.is-filter[aria-selected="true"] {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .kc-chip.is-muted {
    font-weight: 500;
    color: var(--kc-text-muted);
  }

  .kc-chip-truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .kc-chip ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    transform: translateY(-1px);
    flex-shrink: 0;
  }

  .kc-chip kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -1px;
  }

  button.kc-chip {
    appearance: none;
    font-family: inherit;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }

  /* WCAG 2.5.8 >= 24px interactive target floor for clickable compact chips. */
  .kc-chip:where(button.is-compact) {
    min-height: 24px;
  }

  .kc-chip:hover:where(button:not(:disabled)) {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  button.kc-chip:disabled {
    cursor: default;
  }

  .kc-chip.is-ok {
    background: color-mix(in srgb, var(--success-color, #10b981) 13%, transparent);
    border-color: color-mix(in srgb, var(--success-color, #10b981) 44%, transparent);
  }

  .kc-chip.is-ok ha-icon {
    color: color-mix(in srgb, var(--success-color, #10b981) 74%, var(--primary-text-color, #212121));
  }

  .kc-chip.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 13%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 42%, transparent);
  }

  .kc-chip.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-chip.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 13%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 44%, transparent);
  }

  .kc-chip.is-error ha-icon {
    color: var(--error-color, #e53935);
  }

  .kc-chip.is-info {
    background: color-mix(in srgb, var(--info-color, #3b82f6) 13%, transparent);
    border-color: color-mix(in srgb, var(--info-color, #3b82f6) 44%, transparent);
  }

  .kc-chip.is-info ha-icon {
    color: color-mix(in srgb, var(--info-color, #3b82f6) 72%, var(--primary-text-color, #212121));
  }

  @media (prefers-reduced-motion: reduce) {
    button.kc-chip {
      transition: none;
    }
  }
`;

/**
 * Shared KPI tile grid & interactive tile primitive (`.kc-kpi-grid`,
 * `.kc-kpi-tile`, `.kc-kpi-top`, `.kc-kpi-val`) used by Overview, Run, and Phase Tip cards.
 */
export const KC_KPI_TILE_STYLES = css`
  .kc-kpi-grid {
    display: grid;
    grid-template-columns: repeat(var(--kc-kpi-cols, 2), minmax(0, 1fr));
    gap: var(--kc-kpi-gap, 8px);
  }

  .kc-kpi-tile {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    align-items: stretch;
    gap: 3px;
    min-width: 0;
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-kpi-bg, var(--kc-surface-recessed));
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    text-align: start;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  button.kc-kpi-tile {
    cursor: pointer;
  }

  .kc-kpi-tile:hover:where(button:not(:disabled)) {
    background: var(--kc-hover-bg);
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
  }

  button.kc-kpi-tile:disabled {
    cursor: default;
  }

  .kc-kpi-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
  }

  .kc-kpi-val {
    font-size: var(--kc-font-m);
    font-weight: 700;
    line-height: 1.25;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-kpi-tile {
      transition: none;
    }
  }
`;

/**
 * Shared 3px left status accent strip (`ha-card::before`) and decoupled
 * `.tone-*` / `.state-tone-*` CSS custom properties (`--kc-status-accent`,
 * `--kc-state-accent`) used by Status and Overview cards.
 */
export const KC_STATUS_TONE_STYLES = css`
  /* Inset rounded accent strip so theme card borders never override the status accent. */
  ha-card::before {
    content: "";
    position: absolute;
    inset-inline-start: 0;
    top: var(--kc-accent-inset, 9px);
    bottom: var(--kc-accent-inset, 9px);
    width: 3px;
    border-start-end-radius: 3px;
    border-end-end-radius: 3px;
    background: var(--kc-status-accent, var(--kc-divider));
    pointer-events: none;
  }

  /* Suppress outer accent bar on skeleton/empty/error chrome so .kc-error-box never renders double bars. */
  ha-card.is-chrome-state::before {
    display: none;
  }

  ha-card.tone-green {
    --kc-status-accent: var(--success-color, #4caf50);
  }
  ha-card.tone-blue {
    --kc-status-accent: var(--info-color, #039be5);
  }
  /* Mix bright amber/orange/cyan and replace disabled-grey so the 3px strip clears >= 3:1 on Light cards. */
  ha-card.tone-amber {
    --kc-status-accent: var(--kc-warn-accent);
  }
  ha-card.tone-orange {
    --kc-status-accent: color-mix(in srgb, #fb8c00 72%, var(--primary-text-color, #212121));
  }
  ha-card.tone-red {
    --kc-status-accent: var(--error-color, #e53935);
  }
  ha-card.tone-cyan {
    --kc-status-accent: color-mix(in srgb, #00acc1 76%, var(--primary-text-color, #212121));
  }
  ha-card.tone-grey {
    --kc-status-accent: var(--secondary-text-color, #727272);
  }

  /* Keep the controller status icon circle truthful to the controller's own state tone
     even when an active Tier-1 problem escalates the outer card strip (--kc-status-accent). */
  ha-card.state-tone-green {
    --kc-state-accent: var(--success-color, #4caf50);
  }
  ha-card.state-tone-blue {
    --kc-state-accent: var(--info-color, #039be5);
  }
  ha-card.state-tone-amber {
    --kc-state-accent: var(--warning-color, #f59e0b);
  }
  ha-card.state-tone-orange {
    --kc-state-accent: #fb8c00;
  }
  ha-card.state-tone-red {
    --kc-state-accent: var(--error-color, #e53935);
  }
  ha-card.state-tone-cyan {
    --kc-state-accent: #00acc1;
  }
  ha-card.state-tone-grey {
    --kc-state-accent: var(--secondary-text-color, #727272);
  }
`;
