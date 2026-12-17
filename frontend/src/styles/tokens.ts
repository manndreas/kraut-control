/**
 * Shared KrautControl Design-System Tokens & CSS Primitives (W-46 / W-34 / W-47 / W-19).
 *
 * Aligns all KrautControl Lit cards with Home Assistant's native typography
 * variables (`--ha-font-size-s/m/l/xl`, `--ha-card-header-font-size`,
 * `--ha-line-height-*`) while enforcing a readable floor (>= 12px), unified
 * `<select>` styling (`.kc-select`), divider-based lists (`.kc-divider-list`),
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

    /* HA-native typography scale with readable >= 12px floor (W-46 / W-34) */
    --kc-font-xs: max(12px, var(--ha-font-size-s, 0.78rem));
    --kc-font-s: max(12.5px, var(--ha-font-size-s, 0.8125rem));
    --kc-font-m: var(--ha-font-size-m, 0.875rem);
    --kc-font-l: var(--ha-font-size-l, 1rem);
    --kc-font-xl: var(--ha-font-size-xl, 1.25rem);
    --kc-card-title-size: var(--ha-font-size-l, 1rem);
    --kc-hero-title-size: min(
      1.35rem,
      var(--ha-card-header-font-size, var(--ha-font-size-xl, 1.25rem))
    );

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
    --kc-hover-bg: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, transparent);
    --kc-focus-ring: 2px solid var(--primary-color, #03a9f4);
  }

  :focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }
`;

/**
 * Shared touch-friendly `<select>` styling (W-47).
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
    min-height: 40px;
    height: 40px;
    padding: 0 36px 0 12px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.36));
    background-color: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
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

  .kc-select:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-select:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--primary-color, #03a9f4));
    outline-offset: 2px;
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-select:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
`;

/**
 * Shared divider-list primitives (W-19) replacing box-in-box "border soup"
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
`;

/**
 * Dismissible inline alert banner styles for errors & persistent warnings (W-50).
 */
export const KC_ALERT_STYLES = css`
  .kc-alert {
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
    background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
  }

  .kc-alert.is-error {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 45%, transparent);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, transparent);
    color: var(--error-color, #d9534f);
  }

  .kc-alert.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ff9800) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 11%, transparent);
    color: var(--primary-text-color);
  }

  .kc-alert-dismiss {
    appearance: none;
    background: transparent;
    border: none;
    color: inherit;
    font-size: 0.9rem;
    line-height: 1;
    padding: 2px 4px;
    cursor: pointer;
    border-radius: 4px;
    opacity: 0.78;
    flex-shrink: 0;
  }

  .kc-alert-dismiss:hover {
    opacity: 1;
    background: rgba(127, 127, 127, 0.16);
  }
`;
