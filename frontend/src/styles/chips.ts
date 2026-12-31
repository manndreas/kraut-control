/**
 * Shared KrautControl Material 3 tonal chip & entity-chip CSS primitives (ADR-19).
 */

import { css } from "lit";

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
