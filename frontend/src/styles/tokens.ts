/**
 * Shared KrautControl Material 3 Design-System Tokens & CSS Primitives (ADR-19).
 *
 * Aligns all KrautControl Lit cards with Home Assistant's native Material 3
 * theme variables using tonal surface ramps derived via `color-mix()`, HA
 * public radii (`8/12/16/12/9999px`), a readable `>= 12px` typography floor,
 * symmetric pill centering with progressive `text-box: trim-both cap alphabetic`,
 * WCAG 2.1/2.2 AA contrast mixes, centralized `@media (forced-colors: active)`
 * fallbacks, and reduced-motion guards across Light & Dark themes.
 */

import { css } from "lit";

/**
 * Core CSS custom properties, motion keyframes, RTL helpers, and accessible
 * `:focus-visible` ring. Include as the first entry in
 * `static override styles = [KC_TOKENS, ...]`.
 */
export const KC_TOKENS = css`
  :host {
    display: block;

    /* === Shared Core Material 3 Design Tokens (ADR-19 prefix-normalized parity) === */

    /* HA-native typography scale with readable >= 12px floor */
    --kc-font-xs: max(12px, var(--ha-font-size-s, 0.78rem));
    --kc-font-s: max(12.5px, var(--ha-font-size-s, 0.8125rem));
    --kc-font-m: var(--ha-font-size-m, 0.875rem);
    --kc-font-subhead: max(0.9375rem, var(--ha-font-size-m, 0.9375rem));
    --kc-font-l: var(--ha-font-size-l, 1rem);
    --kc-font-kpi: 1.25rem;
    --kc-font-hero: 1.5rem;
    --kc-card-title-size: var(--ha-font-size-l, 1rem);

    --kc-lh-tight: var(--ha-line-height-condensed, 1.28);
    --kc-lh-normal: var(--ha-line-height-normal, 1.45);

    /* Spacing, badge & elevation tokens */
    --kc-space-1: 4px;
    --kc-space-2: 8px;
    --kc-space-3: 12px;
    --kc-space-4: 16px;
    --kc-space-5: 20px;
    --kc-card-pad: 16px;
    --kc-badge-size: 36px;
    --kc-shadow-popover: 0 4px 16px rgba(0, 0, 0, 0.22);

    /* Material 3 radii aligned with HA public border-radius tokens */
    --kc-radius-s: var(--ha-border-radius-md, 8px);
    --kc-radius-m: var(--ha-border-radius-lg, 12px);
    --kc-radius-l: var(--ha-border-radius-xl, 16px);
    --kc-radius-card: var(--ha-card-border-radius, var(--ha-border-radius-lg, 12px));
    --kc-radius-pill: var(--ha-border-radius-pill, 9999px);

    /* Dividers & form control borders */
    --kc-divider: var(--divider-color, rgba(127, 127, 127, 0.24));
    --kc-border-strong: color-mix(
      in srgb,
      var(--kc-divider) 84%,
      var(--primary-text-color, #212121)
    );
    /* WCAG 2.1 SC 1.4.11 >= 3.0:1 form control boundary (Light ~3.59:1, Dark ~4.68:1). */
    --kc-control-border: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 54%,
      var(--kc-surface-card)
    );

    /* Theme-safe Material 3 tonal surface ramp derived from public HA variables */
    --kc-surface-card: var(--ha-card-background, var(--card-background-color, #fff));
    --kc-surface-tonal: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 6%,
      var(--kc-surface-card)
    );
    --kc-surface-tonal-hover: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 11%,
      var(--kc-surface-card)
    );
    --kc-surface-recessed: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 9%,
      var(--kc-surface-card)
    );
    --kc-state-hover: color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent);
    --kc-state-pressed: color-mix(in srgb, var(--primary-text-color, #212121) 10%, transparent);
    --kc-active-fill: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 15%,
      var(--kc-surface-card)
    );
    --kc-active-fill-hover: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 22%,
      var(--kc-surface-card)
    );

    /* WCAG 2.1 AA accent & muted tokens: darken bright HA accents on light cards, brighten on dark cards. */
    --kc-warn-accent: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 64%,
      var(--primary-text-color, #212121)
    );
    --kc-error-accent: color-mix(
      in srgb,
      var(--error-color, #e53935) 80%,
      var(--primary-text-color, #212121)
    );
    --kc-info-accent: color-mix(
      in srgb,
      var(--info-color, #039be5) 72%,
      var(--primary-text-color, #212121)
    );
    --kc-ok-accent: color-mix(
      in srgb,
      var(--success-color, #43a047) 72%,
      var(--primary-text-color, #212121)
    );
    --kc-primary-accent: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 68%,
      var(--primary-text-color, #212121)
    );
    --kc-primary-ink: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 52%,
      var(--primary-text-color, #212121)
    );
    /* WCAG 2.1 SC 1.4.11 >= 3.0:1 focus ring across Light, Dark, and dark media stages. */
    --kc-focus-ring: 2px solid var(--kc-primary-accent);
    /* Primary filled CTA surface: >= 4.5:1 with white text AND >= 3.0:1 vs Light and Dark card surfaces. */
    --kc-primary-fill: color-mix(in srgb, var(--primary-color, #03a9f4) 74%, #000);
    --kc-subtle-muted: color-mix(
      in srgb,
      var(--secondary-text-color, #727272) 70%,
      var(--primary-text-color, #212121)
    );

    /* Semantic tinted surface fills (14% semantic color into card surface) */
    --kc-tint-ok: color-mix(in srgb, var(--success-color, #43a047) 14%, var(--kc-surface-card));
    --kc-tint-info: color-mix(in srgb, var(--info-color, #039be5) 14%, var(--kc-surface-card));
    --kc-tint-warn: color-mix(in srgb, var(--warning-color, #ffa600) 14%, var(--kc-surface-card));
    --kc-tint-error: color-mix(in srgb, var(--error-color, #e53935) 14%, var(--kc-surface-card));

    /* Shared motion durations & easing curves */
    --kc-dur-fast: 120ms;
    --kc-dur-normal: 160ms;
    --kc-dur-slow: 220ms;
    --kc-dur-enter: 180ms;
    --kc-ease-standard: cubic-bezier(0.2, 0, 0, 1);
    --kc-ease-out: cubic-bezier(0, 0, 0.2, 1);

    /* Backward-compatible token aliases for cards migrating incrementally */
    --kc-surface-subtle: var(--kc-surface-tonal);
    --kc-surface-input: var(--kc-surface-tonal);
    --kc-hover-bg: var(--kc-state-hover);
    --kc-primary-icon: var(--kc-primary-accent);
    --kc-primary-text: var(--kc-primary-ink);
    --kc-text-muted: var(--kc-subtle-muted);

    /* === KrautControl Domain-Specific Palettes === */
    /* Shared sensor-placement palette (Climate History probes + Regulated Devices chips). */
    --kc-placement-canopy: #10b981;
    --kc-placement-upper: #ef4444;
    --kc-placement-lower: #6366f1;
    --kc-placement-controller-probe: #a855f7;
    --kc-placement-monitor-only: #9ca3af;
  }

  @keyframes kc-panel-in {
    from {
      opacity: 0.25;
      transform: translateY(-4px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  /* Elevate active card above grid siblings (z-index: auto/0) while staying below HA's sticky top bar (z-index: 4). */
  :host(:hover),
  :host(:focus-within),
  :host(:has(kc-tooltip[data-open])) {
    position: relative;
    z-index: 2;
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

  @media (forced-colors: active) {
    :focus-visible {
      outline: 2px solid Highlight;
    }
  }
`;

/**
 * Shared touch-friendly `<select>` styling.
 *
 * Uses `appearance: none` + fixed `40px` height + neutral theme-compatible SVG
 * chevron + `--kc-control-border` (`>= 3.0:1` WCAG 2.1 SC 1.4.11) + themed
 * `<option>` surfaces + Forced Colors native fallback.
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
    border-radius: var(--kc-radius-m, 12px);
    /* WCAG 2.1 SC 1.4.11 >= 3.0:1 control boundary against Light & Dark card/tonal surfaces. */
    border: 1px solid
      var(
        --kc-control-border,
        color-mix(in srgb, var(--primary-text-color, #212121) 54%, var(--kc-surface-card, #fff))
      );
    background-color: var(--kc-surface-tonal, rgba(127, 127, 127, 0.08));
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2378828e' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 11px center;
    background-size: 16px 16px;
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    transition:
      border-color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-select option {
    background-color: var(--kc-surface-card, #fff);
    color: var(--primary-text-color, #212121);
  }

  .kc-select:dir(rtl),
  :host(:dir(rtl)) .kc-select {
    background-position: left 11px center;
  }

  .kc-select:hover:not(:disabled) {
    border-color: var(--kc-primary-accent, #0277bd);
    background-color: var(--kc-surface-tonal-hover, rgba(127, 127, 127, 0.12));
  }

  .kc-select:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--kc-primary-accent, #0d7db0));
    outline-offset: 2px;
    border-color: var(--kc-primary-accent, #0277bd);
  }

  .kc-select:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (forced-colors: active) {
    select.kc-select {
      appearance: auto;
      -webkit-appearance: auto;
      background-image: none;
      padding-inline-end: 10px;
      border: 1px solid ButtonBorder;
      background-color: Field;
      color: FieldText;
    }

    select.kc-select:disabled {
      border-color: GrayText;
      color: GrayText;
      opacity: 1;
    }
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
    padding: 10px 0;
    border-top: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: transparent;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-divider-item:first-child {
    border-top: none;
    padding-top: 4px;
  }

  .kc-divider-item:hover {
    background: var(--kc-state-hover, color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent));
    border-radius: var(--kc-radius-s, 8px);
  }

  .kc-divider-item.is-warn,
  .kc-divider-item.is-error,
  .kc-divider-item.is-active {
    padding-top: 10px;
    padding-inline: 8px;
    margin-inline: -8px;
    border-radius: var(--kc-radius-s, 8px);
  }

  .kc-divider-item.is-warn {
    background: var(--kc-tint-warn);
  }

  .kc-divider-item.is-error {
    background: var(--kc-tint-error);
  }

  .kc-divider-item.is-active {
    background: var(--kc-active-fill);
  }

  @media (forced-colors: active) {
    .kc-divider-item {
      border-top-color: CanvasText;
    }

    .kc-divider-item.is-warn,
    .kc-divider-item.is-error,
    .kc-divider-item.is-active {
      border: 1px solid CanvasText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-divider-item {
      transition: none;
    }
  }
`;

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

  .kc-pending-pulse {
    animation: kc-pulse 1.4s ease-in-out infinite;
  }

  .kc-pending-pulse.is-paused {
    animation-play-state: paused;
  }

  @keyframes kc-confirm-in {
    from {
      opacity: 0;
      transform: scale(0.94);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  .kc-confirm-enter {
    animation: kc-confirm-in var(--kc-dur-enter, 180ms)
      var(--kc-ease-out, cubic-bezier(0, 0, 0.2, 1)) backwards;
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
    .kc-skel-box,
    .kc-pending-pulse,
    .kc-confirm-enter {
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
 * Shared 4-tier Material 3 Home Assistant-native button hierarchy:
 * - `.kc-btn-primary`: high-emphasis filled CTA (`--kc-primary-fill`, white ink)
 * - `.kc-btn-tonal`: primary card action (`>= 36px` borderless pill, `--kc-active-fill`)
 * - `.kc-btn-secondary`: compact neutral action (`>= 32px` borderless pill, `--kc-surface-tonal`)
 * - `.kc-icon-btn`: `36×36px` circular tonal icon button (with `.is-danger` destructive variant)
 */
export const KC_BUTTON_STYLES = css`
  .kc-btn-primary {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 36px;
    margin: 0;
    padding: 7px 16px;
    border-radius: var(--kc-radius-pill);
    border: none;
    background: var(--kc-primary-fill);
    color: var(--text-primary-color, #fff);
    font-family: inherit;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.2;
    vertical-align: middle;
    cursor: pointer;
    max-width: 100%;
    --mdc-icon-size: 17px;
    transition:
      filter var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      opacity var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-btn-primary ha-icon,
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

  .kc-btn-primary ha-icon {
    color: currentColor;
  }

  .kc-btn-primary:hover:where(:not(:disabled)) {
    filter: brightness(0.92);
  }

  .kc-btn-tonal {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 36px;
    margin: 0;
    padding: 7px 14px;
    border-radius: var(--kc-radius-pill);
    border: none;
    background: var(--kc-active-fill);
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.2;
    vertical-align: middle;
    cursor: pointer;
    max-width: 100%;
    --mdc-icon-size: 17px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-btn-tonal ha-icon {
    color: var(--kc-primary-accent);
  }

  .kc-btn-tonal:hover:where(:not(:disabled)) {
    background: var(--kc-active-fill-hover);
  }

  .kc-btn-tonal.is-active,
  .kc-btn-tonal[aria-pressed="true"] {
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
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
    padding: 6px 12px;
    border-radius: var(--kc-radius-pill);
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    vertical-align: middle;
    cursor: pointer;
    max-width: 100%;
    --mdc-icon-size: 15px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  a.kc-btn-secondary {
    text-decoration: none;
  }

  /* Keep zero-specificity :where() so card-local active/danger modifiers preserve their colors on hover. */
  .kc-btn-secondary:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
    color: var(--primary-text-color, #212121);
  }

  .kc-btn-secondary.is-active,
  .kc-btn-secondary[aria-pressed="true"] {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .kc-icon-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 36px;
    height: 36px;
    margin: 0;
    padding: 0;
    border-radius: 50%;
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color, #212121);
    vertical-align: middle;
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 18px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-icon-btn:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
    color: var(--primary-text-color, #212121);
  }

  .kc-icon-btn.is-active,
  .kc-icon-btn[aria-pressed="true"] {
    background: var(--kc-active-fill);
    color: var(--kc-primary-accent);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .kc-btn-secondary.is-danger {
    background: var(--kc-tint-error);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--error-color, #e53935) 55%, transparent);
    color: var(--primary-text-color, #212121);
  }

  .kc-icon-btn.is-danger:hover:where(:not(:disabled)) {
    background: var(--kc-tint-error);
    color: var(--kc-error-accent);
  }

  .kc-btn-secondary.is-danger:hover:where(:not(:disabled)) {
    background: color-mix(in srgb, var(--error-color, #e53935) 20%, var(--kc-surface-card));
    color: var(--primary-text-color, #212121);
  }

  .kc-btn-primary:disabled,
  .kc-btn-tonal:disabled,
  .kc-btn-secondary:disabled,
  .kc-icon-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @supports (text-box: trim-both cap alphabetic) {
    :where(.kc-btn-primary, .kc-btn-tonal, .kc-btn-secondary)
      > span:where(:not(.kc-sr-only):not(.kc-chip-truncate)) {
      text-box: trim-both cap alphabetic;
    }
  }

  @media (pointer: coarse) {
    .kc-btn-primary,
    .kc-btn-tonal,
    .kc-btn-secondary {
      min-height: 40px;
    }
    .kc-icon-btn {
      width: 40px;
      height: 40px;
    }
  }

  @media (forced-colors: active) {
    .kc-btn-primary,
    .kc-btn-tonal,
    .kc-btn-secondary,
    .kc-icon-btn {
      border: 1px solid ButtonBorder;
    }

    .kc-btn-primary {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }

    .kc-btn-primary ha-icon {
      color: HighlightText;
    }

    button.kc-btn-tonal.is-active,
    button.kc-btn-tonal[aria-pressed="true"],
    button.kc-btn-secondary.is-active,
    button.kc-btn-secondary[aria-pressed="true"],
    button.kc-icon-btn.is-active,
    button.kc-icon-btn[aria-pressed="true"] {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }

    button.kc-btn-tonal.is-active ha-icon,
    button.kc-btn-tonal[aria-pressed="true"] ha-icon,
    button.kc-btn-secondary.is-active ha-icon,
    button.kc-btn-secondary[aria-pressed="true"] ha-icon,
    button.kc-icon-btn.is-active ha-icon,
    button.kc-icon-btn[aria-pressed="true"] ha-icon {
      color: HighlightText;
    }

    .kc-btn-primary:disabled,
    .kc-btn-tonal:disabled,
    .kc-btn-secondary:disabled,
    .kc-icon-btn:disabled {
      border-color: GrayText;
      color: GrayText;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-btn-primary,
    .kc-btn-tonal,
    .kc-btn-secondary,
    .kc-icon-btn {
      transition: none;
    }
  }
`;

/**
 * Shared Material 3 segmented pill/tab control (`.kc-segmented`, `.kc-seg-btn`)
 * for compact 2–4 item switchers (`climate-chart-card`, `journal-card`,
 * `field-guide-card` sub-views).
 */
export const KC_SEGMENTED_STYLES = css`
  .kc-segmented {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px;
    padding: 3px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    border: none;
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
    padding: 5px 11px;
    border-radius: var(--kc-radius-pill);
    border: none;
    background: transparent;
    color: var(--kc-subtle-muted);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    vertical-align: middle;
    max-width: 100%;
    cursor: pointer;
    --mdc-icon-size: 15px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-seg-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 15px);
    height: var(--mdc-icon-size, 15px);
    line-height: 1;
    flex-shrink: 0;
  }

  /* Declared before active states at equal specificity so hovering active segments stays steady. */
  .kc-seg-btn:hover:where(:not(:disabled)) {
    color: var(--primary-text-color, #212121);
    background: var(--kc-state-hover);
  }

  /* Material 3 active segment: tonal fill + >= 3.0:1 inset accent ring for WCAG 1.4.11 in Light & Dark. */
  .kc-seg-btn.is-active,
  .kc-seg-btn[aria-selected="true"],
  .kc-seg-btn[aria-pressed="true"] {
    background: var(--kc-active-fill);
    color: var(--primary-text-color, #212121);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .kc-seg-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @supports (text-box: trim-both cap alphabetic) {
    :where(.kc-seg-btn) > span:where(:not(.kc-sr-only):not(.kc-chip-truncate)) {
      text-box: trim-both cap alphabetic;
    }
  }

  @media (pointer: coarse) {
    .kc-seg-btn {
      min-height: 40px;
    }
  }

  @media (forced-colors: active) {
    .kc-segmented {
      border: 1px solid CanvasText;
    }

    .kc-seg-btn {
      border: 1px solid transparent;
    }

    button.kc-seg-btn.is-active,
    button.kc-seg-btn[aria-selected="true"],
    button.kc-seg-btn[aria-pressed="true"] {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }

    button.kc-seg-btn.is-active ha-icon,
    button.kc-seg-btn[aria-selected="true"] ha-icon,
    button.kc-seg-btn[aria-pressed="true"] ha-icon {
      color: HighlightText;
    }

    .kc-seg-btn:disabled {
      color: GrayText;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-seg-btn {
      transition: none;
    }
  }
`;

/**
 * Shared text/number input, textarea, and field-label primitives paired 1:1
 * with `KC_SELECT_STYLES` (`40px` height, `12px` radius, `--kc-control-border`).
 */
export const KC_INPUT_STYLES = css`
  .kc-field-label {
    display: block;
    margin-bottom: 4px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--kc-subtle-muted);
  }

  .kc-input,
  .kc-textarea {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    padding: 8px 12px;
    border-radius: var(--kc-radius-m, 12px);
    /* WCAG 2.1 SC 1.4.11 >= 3.0:1 control boundary against Light & Dark card/tonal surfaces. */
    border: 1px solid
      var(
        --kc-control-border,
        color-mix(in srgb, var(--primary-text-color, #212121) 54%, var(--kc-surface-card, #fff))
      );
    background-color: var(--kc-surface-tonal, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: var(--kc-lh-normal, 1.45);
    transition:
      border-color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-input::placeholder,
  .kc-textarea::placeholder {
    color: var(--kc-subtle-muted);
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
    border-color: var(--kc-primary-accent, #0277bd);
  }

  .kc-input:focus-visible,
  .kc-textarea:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--kc-primary-accent, #0d7db0));
    outline-offset: 2px;
    border-color: var(--kc-primary-accent, #0277bd);
  }

  .kc-input:disabled,
  .kc-textarea:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (forced-colors: active) {
    .kc-input,
    .kc-textarea {
      border: 1px solid ButtonBorder;
      background-color: Field;
      color: FieldText;
    }

    .kc-input:disabled,
    .kc-textarea:disabled {
      border-color: GrayText;
      color: GrayText;
      opacity: 1;
    }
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
    background: var(--kc-surface-recessed);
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
    transition: left var(--kc-dur-slow, 220ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  @media (forced-colors: active) {
    .kc-gauge-track {
      border: 1px solid CanvasText;
    }

    .kc-gauge-band {
      border-inline-color: Highlight;
    }

    .kc-gauge-needle {
      border-color: CanvasText;
    }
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
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
  }

  .kc-icon-circle.is-ok {
    background: var(--kc-tint-ok);
    color: var(--kc-ok-accent);
  }

  .kc-icon-circle.is-info {
    background: var(--kc-tint-info);
    color: var(--kc-info-accent);
  }

  .kc-icon-circle.is-warn {
    background: var(--kc-tint-warn);
    color: var(--kc-warn-accent);
  }

  .kc-icon-circle.is-error {
    background: var(--kc-tint-error);
    color: var(--kc-error-accent);
  }

  .kc-icon-circle.is-muted {
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
  }

  @media (forced-colors: active) {
    .kc-icon-circle {
      border: 1px solid CanvasText;
    }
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
    color: var(--kc-subtle-muted);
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
    color: var(--primary-text-color, #212121);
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
    color: var(--primary-text-color, #212121);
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
    border-inline-start: 3px solid var(--kc-md-quote-accent, var(--kc-primary-accent));
    border-start-end-radius: var(--kc-radius-s);
    border-end-end-radius: var(--kc-radius-s);
    background: var(--kc-md-quote-bg, var(--kc-surface-tonal));
    color: var(--kc-subtle-muted);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
  }

  .kc-md a {
    color: var(--kc-md-link, var(--kc-primary-ink));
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
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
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
 * Shared borderless Material 3 status/metadata pill chip primitive (`.kc-chip`)
 * with interactive `button.kc-chip` states, optional embedded `<kc-tooltip>`,
 * semantic `.is-ok`/`.is-warn`/`.is-error`/`.is-info` tonal fills, symmetric
 * padding, and progressive `text-box: trim-both cap alphabetic`.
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
    padding: 4px 10px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    vertical-align: middle;
    color: var(--primary-text-color, #212121);
    background: var(--kc-surface-tonal);
    border: none;
    --mdc-icon-size: 14px;
    max-width: 100%;
  }

  .kc-chip:where(.is-compact) {
    min-height: 22px;
    gap: 4px;
    padding: 2px 8px;
    --mdc-icon-size: 13px;
  }

  .kc-chip.is-filter {
    min-height: 28px;
    padding: 4px 10px;
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .kc-chip.is-muted {
    font-weight: 500;
    color: var(--kc-subtle-muted);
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
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .kc-chip kc-tooltip {
    --kc-tip-size: 17px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }

  button.kc-chip {
    appearance: none;
    min-width: 24px;
    font-family: inherit;
    cursor: pointer;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  /* WCAG 2.5.8 >= 24px interactive target floor for clickable compact chips. */
  .kc-chip:where(button.is-compact) {
    min-height: 24px;
  }

  /* Declared before active and semantic modifiers at equal specificity so active/toned chips keep their colors on hover. */
  .kc-chip:hover:where(button:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
    color: var(--primary-text-color, #212121);
  }

  .kc-chip.is-active,
  .kc-chip.is-filter.is-active,
  .kc-chip.is-filter[aria-pressed="true"],
  .kc-chip.is-filter[aria-selected="true"] {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color, #212121);
    font-weight: 600;
  }

  .kc-chip.is-active ha-icon {
    color: var(--kc-primary-accent);
  }

  button.kc-chip:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .kc-chip.is-ok {
    background: var(--kc-tint-ok);
  }

  .kc-chip.is-ok ha-icon {
    color: var(--kc-ok-accent);
  }

  .kc-chip.is-warn {
    background: var(--kc-tint-warn);
  }

  .kc-chip.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-chip.is-error {
    background: var(--kc-tint-error);
  }

  .kc-chip.is-error ha-icon {
    color: var(--kc-error-accent);
  }

  .kc-chip.is-info {
    background: var(--kc-tint-info);
  }

  .kc-chip.is-info ha-icon {
    color: var(--kc-info-accent);
  }

  .kc-chip.has-tip {
    gap: 4px;
    padding-block: 1px;
    padding-inline: 10px 5px;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-chip.has-tip.is-compact {
    gap: 3px;
    padding-block: 0;
    padding-inline: 8px 4px;
  }

  .kc-chip.has-tip.is-interactive {
    gap: 0;
    padding-block: 0;
    padding-inline: 0 5px;
  }

  .kc-chip.has-tip.is-compact.is-interactive {
    padding-inline: 0 4px;
  }

  .kc-chip-main {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 24px;
    min-height: 26px;
    margin: 0;
    padding-block: 4px;
    padding-inline: 10px 4px;
    border: none;
    border-radius: var(--kc-radius-pill);
    background: transparent;
    color: inherit;
    font: inherit;
    line-height: inherit;
    cursor: pointer;
  }

  .kc-chip.is-compact .kc-chip-main {
    min-height: 24px;
    padding-block: 2px;
    padding-inline: 8px 3px;
  }

  .kc-chip-main:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .kc-chip-tip {
    flex-shrink: 0;
    --kc-tip-size: 17px;
    --kc-tip-border: color-mix(in srgb, var(--primary-text-color, #212121) 52%, transparent);
    --kc-tip-bg: color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent);
    --kc-tip-color: var(--primary-text-color, #212121);
  }

  .kc-chip.has-tip.is-interactive:hover:not(:has(.kc-chip-main:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }

  .kc-chip.has-tip.is-interactive.is-active:hover:not(:has(.kc-chip-main:disabled)) {
    background: var(--kc-active-fill-hover);
  }

  .kc-chip.has-tip.is-interactive.is-ok:hover:not(:has(.kc-chip-main:disabled)) {
    background: color-mix(in srgb, var(--success-color, #43a047) 22%, var(--kc-surface-card));
  }

  .kc-chip.has-tip.is-interactive.is-warn:hover:not(:has(.kc-chip-main:disabled)) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, var(--kc-surface-card));
  }

  .kc-chip.has-tip.is-interactive.is-error:hover:not(:has(.kc-chip-main:disabled)) {
    background: color-mix(in srgb, var(--error-color, #e53935) 22%, var(--kc-surface-card));
  }

  .kc-chip.has-tip.is-interactive.is-info:hover:not(:has(.kc-chip-main:disabled)) {
    background: color-mix(in srgb, var(--info-color, #039be5) 22%, var(--kc-surface-card));
  }

  @supports (text-box: trim-both cap alphabetic) {
    :where(.kc-chip, .kc-chip-main) > span:where(:not(.kc-sr-only):not(.kc-chip-truncate)) {
      text-box: trim-both cap alphabetic;
    }
  }

  @media (forced-colors: active) {
    .kc-chip {
      border: 1px solid CanvasText;
    }

    button.kc-chip,
    .kc-chip.has-tip.is-interactive {
      border-color: ButtonBorder;
    }

    .kc-chip.is-active,
    .kc-chip.is-filter.is-active,
    .kc-chip.is-filter[aria-pressed="true"],
    .kc-chip.is-filter[aria-selected="true"] {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }

    .kc-chip.is-active ha-icon {
      color: HighlightText;
    }

    button.kc-chip:disabled,
    .kc-chip-main:disabled {
      border-color: GrayText;
      color: GrayText;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    button.kc-chip,
    .kc-chip.has-tip {
      transition: none;
    }
  }
`;

/**
 * Shared borderless Material 3 dropdown menu primitive (`.kc-menu-anchor`,
 * `.kc-menu-panel`, `.kc-menu-item`, `.kc-menu-divider`, `.kc-menu-footer`).
 * Uses exclusively public HA & `--kc-*` tokens (zero private HA tokens).
 */
export const KC_MENU_STYLES = css`
  .kc-menu-anchor {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .kc-menu-panel {
    box-sizing: border-box;
    position: absolute;
    top: calc(100% + 6px);
    inset-inline-end: 0;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 196px;
    max-width: min(320px, calc(100vw - 24px));
    padding: 6px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color, #212121);
    box-shadow: var(--kc-shadow-popover);
    animation: kc-panel-in var(--kc-dur-fast, 120ms)
      var(--kc-ease-out, cubic-bezier(0, 0, 0.2, 1)) backwards;
  }

  .kc-menu-panel.is-align-start {
    inset-inline-start: 0;
    inset-inline-end: auto;
  }

  .kc-menu-item {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 36px;
    margin: 0;
    padding: 7px 10px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: var(--kc-lh-tight);
    text-align: start;
    text-decoration: none;
    cursor: pointer;
    --mdc-icon-size: 18px;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-menu-item ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 18px);
    height: var(--mdc-icon-size, 18px);
    line-height: 1;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .kc-menu-item:hover:not(:disabled):not([aria-disabled="true"]) {
    background: var(--kc-surface-tonal);
  }

  .kc-menu-item:active:not(:disabled):not([aria-disabled="true"]) {
    background: var(--kc-surface-tonal-hover);
  }

  .kc-menu-item:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }

  .kc-menu-item.is-active,
  .kc-menu-item[aria-checked="true"] {
    background: var(--kc-active-fill);
    color: var(--primary-text-color, #212121);
    font-weight: 600;
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .kc-menu-item.is-active ha-icon,
  .kc-menu-item[aria-checked="true"] ha-icon {
    color: var(--kc-primary-accent);
  }

  .kc-menu-item.is-active:hover:not(:disabled):not([aria-disabled="true"]),
  .kc-menu-item[aria-checked="true"]:hover:not(:disabled):not([aria-disabled="true"]) {
    background: var(--kc-active-fill-hover);
  }

  .kc-menu-item:disabled,
  .kc-menu-item[aria-disabled="true"] {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .kc-menu-item-meta {
    margin-inline-start: auto;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .kc-menu-divider {
    height: 1px;
    border: 0;
    margin: 4px 6px;
    background: var(--kc-divider);
  }

  .kc-menu-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-top: 1px solid var(--kc-divider);
    margin-top: 2px;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
  }

  @supports (text-box: trim-both cap alphabetic) {
    :where(.kc-menu-item) > span:where(:not(.kc-sr-only):not(.kc-chip-truncate)) {
      text-box: trim-both cap alphabetic;
    }
  }

  @media (pointer: coarse) {
    .kc-menu-item {
      min-height: 44px;
    }
  }

  @media (forced-colors: active) {
    .kc-menu-panel {
      border-color: CanvasText;
    }

    .kc-menu-item.is-active,
    .kc-menu-item[aria-checked="true"] {
      background: Highlight;
      color: HighlightText;
      border: 1px solid Highlight;
    }

    .kc-menu-item.is-active ha-icon,
    .kc-menu-item[aria-checked="true"] ha-icon,
    .kc-menu-item.is-active .kc-menu-item-meta,
    .kc-menu-item[aria-checked="true"] .kc-menu-item-meta {
      color: HighlightText;
    }

    .kc-menu-item:disabled,
    .kc-menu-item[aria-disabled="true"] {
      color: GrayText;
      opacity: 1;
    }

    .kc-menu-divider {
      background: CanvasText;
    }

    .kc-menu-footer {
      border-top-color: CanvasText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-menu-panel {
      animation: none;
    }
    .kc-menu-item {
      transition: none;
    }
  }
`;

/**
 * Shared progressive-disclosure accordion primitive (`.kc-disclosure`,
 * `.kc-disclosure-btn`, `.kc-disclosure-body`) with tonal expanded surface.
 */
export const KC_DISCLOSURE_STYLES = css`
  .kc-disclosure {
    border: 1px solid var(--kc-divider);
    border-radius: var(--kc-radius-m);
    overflow: hidden;
  }

  .kc-disclosure-btn {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    margin: 0;
    padding: 10px 12px;
    border: none;
    background: transparent;
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    cursor: pointer;
    text-align: start;
    transition:
      border-color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-disclosure-btn:hover:not(:disabled) {
    background: var(--kc-state-hover);
  }

  .kc-disclosure-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .kc-disclosure-btn:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }

  .kc-disclosure-left {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    overflow-wrap: break-word;
  }

  .kc-disclosure-left > ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    --mdc-icon-size: 18px;
    line-height: 1;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .kc-disclosure-right {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    margin-inline-start: auto;
  }

  .kc-disclosure-chevron {
    transition: transform var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-disclosure-chevron.is-open {
    transform: rotate(180deg);
  }

  .kc-disclosure-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px 12px;
    border-top: 1px solid var(--kc-divider);
    background: var(--kc-surface-tonal);
    animation: kc-panel-in var(--kc-dur-enter, 180ms)
      var(--kc-ease-out, cubic-bezier(0, 0, 0.2, 1)) backwards;
  }

  @media (forced-colors: active) {
    .kc-disclosure {
      border: 1px solid CanvasText;
    }

    .kc-disclosure-body {
      border-top-color: CanvasText;
    }

    .kc-disclosure-btn:disabled {
      color: GrayText;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-disclosure-btn,
    .kc-disclosure-chevron {
      transition: none;
    }

    .kc-disclosure-body {
      animation: none;
    }
  }
`;

/**
 * Shared accessible external-link primitive (`.kc-ext-link`, `.kc-ext-link-icon`,
 * `.kc-ext-link-tail`) with `>= 24×24px` target, WCAG AA rest/hover contrast,
 * RTL icon mirror, and wrap-safe trailing word glue.
 */
export const KC_EXTERNAL_LINK_STYLES = css`
  .kc-ext-link {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-width: 24px;
    min-height: 24px;
    max-width: 100%;
    padding: 2px 3px;
    border-radius: var(--kc-radius-s);
    color: var(--kc-primary-ink);
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    text-decoration: underline dotted;
    text-underline-offset: 2px;
    transition: color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-ext-link > span {
    min-width: 0;
  }

  .kc-ext-link-tail {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    white-space: nowrap;
  }

  .kc-ext-link:hover,
  .kc-ext-link:focus-visible {
    color: var(--kc-primary-accent);
    text-decoration: underline solid;
  }

  .kc-ext-link:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 1px;
  }

  .kc-ext-link-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 12px;
    height: 12px;
    --mdc-icon-size: 12px;
    line-height: 1;
    color: currentColor;
    opacity: 0.86;
    flex-shrink: 0;
    transition:
      opacity var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-ext-link-icon:dir(rtl),
  :host(:dir(rtl)) .kc-ext-link-icon {
    scale: -1 1;
  }

  .kc-ext-link:hover .kc-ext-link-icon,
  .kc-ext-link:focus-visible .kc-ext-link-icon {
    color: var(--kc-primary-accent);
    opacity: 1;
  }

  @media (forced-colors: active) {
    .kc-ext-link {
      color: LinkText;
    }

    .kc-ext-link-icon {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-ext-link,
    .kc-ext-link-icon {
      transition: none;
    }
  }
`;

/**
 * Shared borderless Material 3 KPI tile grid & interactive tile primitive
 * (`.kc-kpi-grid`, `.kc-kpi-tile`, `.kc-kpi-top`, `.kc-kpi-val`) used by
 * Overview, Run, and Phase Tip cards.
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
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-kpi-bg, var(--kc-surface-tonal));
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    text-align: start;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  button.kc-kpi-tile {
    cursor: pointer;
  }

  /* Declared before .is-warn/.is-error at equal specificity so warning/error tiles keep their status colors on hover. */
  .kc-kpi-tile:hover:where(button:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }

  .kc-kpi-tile.is-warn {
    background: var(--kc-tint-warn);
  }

  .kc-kpi-tile.is-error {
    background: var(--kc-tint-error);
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
    color: var(--primary-text-color, #212121);
    font-variant-numeric: tabular-nums;
  }

  @media (forced-colors: active) {
    .kc-kpi-tile {
      border: 1px solid CanvasText;
    }

    button.kc-kpi-tile {
      border-color: ButtonBorder;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-kpi-tile {
      transition: none;
    }
  }
`;

/**
 * Legacy 3px left status accent strip (`ha-card::before`) and decoupled
 * `.tone-*` / `.state-tone-*` CSS custom properties (`--kc-status-accent`,
 * `--kc-state-accent`) retained for Status and Overview cards until card slices
 * migrate them to circular `36px` tinted header icon badges (`.kc-icon-badge`).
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
