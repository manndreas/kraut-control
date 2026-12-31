/**
 * Shared KrautControl interactive form, button, segmented-control, menu, and
 * external-link CSS primitives (ADR-19).
 */

import { css } from "lit";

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
