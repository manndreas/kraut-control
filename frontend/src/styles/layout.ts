/**
 * Shared KrautControl structural layout, list, KPI tile, bullet-gauge, icon-circle,
 * horizontal-axis, and Markdown container CSS primitives (ADR-19).
 */

import { css } from "lit";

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
 * Shared horizontal target-band bullet gauge primitive (`.kc-gauge-track`,
 * `.kc-gauge-band`, `.kc-gauge-needle`) used by Climate History, Curing RH,
 * and Irrigation VWC gauges: borderless recessed track, WCAG AA target-band
 * boundaries in Light & Dark modes, Forced Colors visibility, and smooth motion.
 */
export const KC_BULLET_GAUGE_STYLES = css`
  .kc-gauge-track {
    display: block;
    position: relative;
    width: 100%;
    height: 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    border: none;
    box-shadow: none;
    overflow: hidden;
  }

  .kc-gauge-band {
    position: absolute;
    top: 0;
    bottom: 0;
    box-sizing: border-box;
    background: color-mix(in srgb, var(--success-color, #10b981) 28%, transparent);
    border-inline: 1.5px solid var(--kc-ok-accent);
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
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.32);
    pointer-events: none;
    z-index: 2;
    transition: left var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  @media (forced-colors: active) {
    .kc-gauge-track {
      border: 1px solid CanvasText;
    }

    .kc-gauge-band {
      border-inline: 2px solid Highlight;
    }

    .kc-gauge-needle {
      background: CanvasText;
      border-color: Canvas;
      box-shadow: none;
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
 * `.kc-x-tick`, `.kc-x-axis`, `.kc-x-lbl`) used by Climate History and 24h Light Cycle,
 * with crisp `--kc-border-strong` tick marks, `--kc-subtle-muted` labels, and
 * Forced Colors visibility in High Contrast mode.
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
    background: var(--kc-border-strong);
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

  @media (forced-colors: active) {
    .kc-x-tick {
      background: CanvasText;
    }

    .kc-x-axis {
      color: CanvasText;
    }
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
