/**
 * Lazy-loaded CSS for the Field Guide Interactive Calculators tab.
 */

import { css } from "lit";

export const CALCULATORS_TAB_STYLES = css`
  /* Switchable single calculator layout */
  .calc-toolbar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-block-end: 12px;
    min-width: 0;
  }
  .kc-segmented.calc-subnav {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    width: 100%;
    gap: 2px;
  }
  .calc-subnav-btn {
    min-width: 0;
    max-width: 100%;
    min-height: 36px;
    padding-block: 6px;
    padding-inline: 8px;
    font-size: var(--kc-font-xs);
    white-space: normal;
    text-align: center;
    overflow-wrap: break-word;
    user-select: none;
    -webkit-user-select: none;
    --mdc-icon-size: 16px;
  }
  .calc-subnav-btn > span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .calc-subnav-btn ha-icon {
    color: var(--kc-text-muted);
    flex-shrink: 0;
    transition: color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .calc-subnav-btn:hover:not(.is-active):not([aria-pressed="true"]) ha-icon {
    color: var(--primary-text-color, #212121);
  }
  .calc-subnav-btn.is-active ha-icon,
  .calc-subnav-btn[aria-pressed="true"] ha-icon {
    color: var(--kc-primary-icon);
  }
  @container (max-width: 560px) {
    .kc-segmented.calc-subnav {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .calc-subnav-btn {
      padding-inline: 6px;
      gap: 4px;
      --mdc-icon-size: 15px;
    }
    .calc-subnav-btn:last-child:nth-child(odd) {
      grid-column: 1 / -1;
    }
  }
  .calc-live-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 6px 10px;
    min-width: 0;
    min-height: 32px;
    padding-block: 0;
    padding-inline: 2px;
  }
  @container (max-width: 460px) {
    .calc-live-tent {
      display: none;
    }
  }
  .calc-live-state {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    color: var(--kc-text-muted);
    min-width: 0;
    overflow: hidden;
  }
  .calc-live-state > span:not(.calc-live-dot) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-box: normal;
  }
  .calc-live-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--kc-text-muted);
  }
  .calc-live-state.is-synced .calc-live-dot {
    background: var(--success-color, #43a047);
    background: color-mix(
      in srgb,
      var(--success-color, #43a047) 78%,
      var(--primary-text-color, #212121)
    );
  }
  .calc-live-state.is-sim .calc-live-dot {
    background: var(--kc-warn-accent);
  }
  .calc-reset-btn {
    min-height: 30px;
    padding-block: 5px;
    padding-inline: 10px;
    flex-shrink: 0;
  }
  .calc-workspace {
    min-width: 0;
    user-select: text;
    -webkit-user-select: text;
  }
  .calc-split {
    display: grid;
    grid-template-columns: minmax(min(270px, 100%), 1fr) minmax(min(300px, 100%), 1.25fr);
    gap: 20px;
    align-items: start;
  }
  .calc-split-ec {
    grid-template-columns: minmax(min(260px, 100%), 0.92fr) minmax(min(300px, 100%), 1.08fr);
  }
  .calc-controls,
  .calc-visual {
    min-width: 0;
  }
  .calc-visual .calc-chart-head {
    flex-wrap: wrap;
    gap: 4px 8px;
  }
  .calc-visual .calc-chart-title {
    color: var(--kc-text-muted);
    min-width: 0;
    overflow-wrap: break-word;
  }
  .calc-visual .calc-night-chart-heads {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .calc-visual .chart-legend {
    color: var(--kc-text-muted);
  }
  .calc-ec-mix-col {
    border-inline-start: 1px solid var(--kc-divider);
    padding-inline-start: 20px;
  }
  @container (max-width: 680px) {
    .calc-split,
    .calc-split-ec {
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
    }
    .calc-ec-mix-col {
      border-inline-start: none;
      padding-inline-start: 0;
      border-block-start: 1px solid var(--kc-divider);
      padding-block-start: 14px;
    }
  }
  .calc-mode-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
    margin-block-end: 10px;
  }
  .calc-mode-label {
    min-width: 0;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-text-muted);
  }
  .calc-mode-seg .kc-seg-btn {
    min-width: 24px;
    min-height: 28px;
    padding-block: 4px;
    padding-inline: 10px;
    font-size: var(--kc-font-xs);
  }
  .calc-basis-banner {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
    margin-block-end: 10px;
    padding-block: 8px;
    padding-inline: 11px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-xs);
    line-height: 1.35;
  }
  .calc-basis-text {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 5px;
    min-width: 0;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
    --mdc-icon-size: 15px;
  }
  .calc-basis-text ha-icon {
    color: var(--kc-warn-accent);
    flex-shrink: 0;
  }
  .calc-basis-vals {
    color: var(--primary-text-color, #212121);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .calc-basis-edit {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-width: 24px;
    min-height: 28px;
    padding-block: 3px;
    padding-inline: 8px;
    margin-block: -3px;
    margin-inline: 0 -4px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    /* 52% primary mix clears >= 4.5:1 even over hover-tinted recessed Core Light surfaces. */
    color: var(--primary-text-color, #212121);
    color: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 52%,
      var(--primary-text-color, #212121)
    );
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 15px;
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .calc-basis-edit:hover {
    background: var(--kc-hover-bg);
  }
  .calc-basis-edit ha-icon[icon="mdi:chevron-right"]:dir(rtl),
  :host(:dir(rtl)) .calc-basis-edit ha-icon[icon="mdi:chevron-right"] {
    scale: -1 1;
  }
  .calc-section-head {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color, #212121);
    overflow-wrap: anywhere;
    margin-block: 0 10px;
    margin-inline: 0;
    --mdc-icon-size: 17px;
  }
  .calc-section-head ha-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }
  .calc-slider-group {
    min-width: 0;
    margin-block-end: 10px;
  }
  .calc-preset-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-block-start: 4px;
  }
  .calc-preset-chip {
    min-width: 24px;
    padding-inline: 10px;
    user-select: none;
    -webkit-user-select: none;
  }
  .calc-tip-label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .calc-tip-label kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
    flex-shrink: 0;
  }
  .mix-ratio-wrap {
    margin-block: 10px 4px;
    margin-inline: 0;
  }
  .mix-ratio-bar {
    box-sizing: border-box;
    display: flex;
    min-height: 22px;
    border-radius: var(--kc-radius-s);
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .mix-seg-tap {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    background: rgba(245, 158, 11, 0.34);
    background: color-mix(in srgb, var(--kc-accent-amber, #f59e0b) 38%, var(--kc-surface-card));
    color: var(--primary-text-color, #212121);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .mix-seg-ro {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    background: rgba(14, 165, 233, 0.34);
    background: color-mix(in srgb, var(--kc-accent-sky, #0ea5e9) 38%, var(--kc-surface-card));
    color: var(--primary-text-color, #212121);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .mix-ratio-legend {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 12px;
    margin-block-start: 6px;
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted);
  }
  .slider-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 8px;
    min-width: 0;
    font-size: var(--kc-font-s);
    line-height: 1.35;
    margin-block: 0 2px;
    margin-inline: 0;
  }
  /* Reserve >= 9px clearance below inline <kc-tooltip> triggers before the range hitbox. */
  .slider-row.has-tooltip {
    margin-block-end: 7px;
  }
  .slider-label {
    color: var(--kc-text-muted);
    font-weight: 500;
    min-width: 0;
    overflow-wrap: break-word;
  }
  .slider-label label {
    cursor: pointer;
  }
  .slider-val {
    color: var(--primary-text-color, #212121);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
    margin-inline-start: auto;
  }
  .calc-range {
    --calc-track-size: 6px;
    --calc-thumb-size: 18px;
    appearance: none;
    -webkit-appearance: none;
    box-sizing: border-box;
    display: block;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    height: 28px;
    margin-block: 2px;
    margin-inline: 0;
    padding: 0;
    border: 0;
    border-radius: var(--kc-radius-s);
    background: transparent;
    cursor: pointer;
    touch-action: pan-y;
  }
  .calc-range:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }
  /* Keep WebKit/Blink and Firefox range pseudo-elements in separate rules so browsers never drop them. */
  .calc-range::-webkit-slider-runnable-track {
    height: var(--calc-track-size);
    border-radius: 999px;
    background: #767676;
    background: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 54%,
      var(--kc-surface-card)
    );
  }
  .calc-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    box-sizing: border-box;
    width: var(--calc-thumb-size);
    height: var(--calc-thumb-size);
    margin-block-start: calc((var(--calc-track-size) - var(--calc-thumb-size)) / 2);
    border-radius: 999px;
    background: var(--kc-primary-icon);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px var(--kc-scrim-light, rgba(0, 0, 0, 0.28));
    transition:
      transform var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .calc-range:hover::-webkit-slider-thumb,
  .calc-range:active::-webkit-slider-thumb {
    transform: scale(1.08);
    box-shadow: 0 0 0 4px rgba(3, 169, 244, 0.22);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .calc-range:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 4px rgba(3, 169, 244, 0.22);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .calc-range::-moz-range-track {
    height: var(--calc-track-size);
    border-radius: 999px;
    background: #767676;
    background: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 54%,
      var(--kc-surface-card)
    );
    border: none;
  }
  .calc-range::-moz-range-thumb {
    box-sizing: border-box;
    width: var(--calc-thumb-size);
    height: var(--calc-thumb-size);
    border-radius: 999px;
    background: var(--kc-primary-icon);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px var(--kc-scrim-light, rgba(0, 0, 0, 0.28));
    transition:
      transform var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .calc-range:hover::-moz-range-thumb,
  .calc-range:active::-moz-range-thumb {
    transform: scale(1.08);
    box-shadow: 0 0 0 4px rgba(3, 169, 244, 0.22);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .calc-range:focus-visible::-moz-range-thumb {
    box-shadow: 0 0 0 4px rgba(3, 169, 244, 0.22);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  @media (pointer: coarse) {
    .calc-range {
      --calc-thumb-size: 22px;
      height: 36px;
    }
  }
  .metric-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin-block: 10px 8px;
    margin-inline: 0;
  }
  /* 5rem min track keeps 3 equal columns at 100% zoom and auto-reflows cleanly at 200% text zoom. */
  .calc-ppm-grid {
    grid-template-columns: repeat(auto-fit, minmax(min(5rem, 100%), 1fr));
  }
  .metric-tile {
    box-sizing: border-box;
    border-radius: var(--kc-radius-m);
    padding-block: 10px;
    padding-inline: 12px;
    background: var(--kc-surface-tonal);
    border: none;
    min-width: 0;
    overflow-wrap: break-word;
    user-select: text;
    -webkit-user-select: text;
  }
  .metric-tile.is-primary {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }
  .metric-label {
    display: flex;
    align-items: center;
    min-height: 24px;
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .metric-label.calc-tip-label {
    display: flex;
  }
  .metric-value {
    font-size: 1.0625rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    margin-block-start: 2px;
    color: var(--primary-text-color, #212121);
    overflow-wrap: anywhere;
  }
  .metric-tile.is-primary .metric-value {
    font-size: 1.1875rem;
  }
  .metric-value small {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-text-muted);
  }
  .metric-sub {
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
    margin-block-start: 2px;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  @container (max-width: 390px) {
    .calc-ppm-grid .metric-tile {
      padding: 8px;
    }
  }
  .calc-status-pill {
    display: inline-flex;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    white-space: normal;
    text-align: start;
    overflow-wrap: anywhere;
    flex-shrink: 1;
    padding-block: 5px;
    padding-inline: 10px;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    line-height: 1.35;
    color: var(--primary-text-color, #212121);
    user-select: text;
    -webkit-user-select: text;
    --mdc-icon-size: 15px;
  }
  .calc-status-pill > span {
    min-width: 0;
    overflow-wrap: anywhere;
    /* Keep natural line-box leading so flex-start aligns the first text line with the 15px icon. */
    text-box: normal;
  }
  .calc-status-pill ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 15px);
    height: var(--mdc-icon-size, 15px);
    line-height: 1;
    flex-shrink: 0;
    margin-block-start: 0.5px;
  }
  .status-row {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 6px;
    min-height: 64px;
    margin-block-end: 8px;
  }
  @supports (text-box: trim-both cap alphabetic) {
    :where(.calc-subnav-btn, .calc-reset-btn) > span:where(:not(.kc-sr-only)) {
      text-box: trim-both cap alphabetic;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .calc-subnav-btn ha-icon,
    .calc-basis-edit,
    .mix-seg-tap,
    .mix-seg-ro {
      transition: none;
    }
    .calc-range::-webkit-slider-thumb {
      transition: none;
    }
    .calc-range:hover::-webkit-slider-thumb,
    .calc-range:active::-webkit-slider-thumb {
      transform: none;
    }
    .calc-range::-moz-range-thumb {
      transition: none;
    }
    .calc-range:hover::-moz-range-thumb,
    .calc-range:active::-moz-range-thumb {
      transform: none;
    }
  }
  @media (forced-colors: active) {
    .calc-live-dot {
      background: CanvasText;
    }
    .calc-live-state.is-sim .calc-live-dot {
      background: Highlight;
      border: 1px solid CanvasText;
      box-sizing: border-box;
    }
    .calc-subnav-btn.is-active,
    .calc-subnav-btn[aria-pressed="true"],
    .calc-mode-seg .kc-seg-btn.is-active,
    .calc-mode-seg .kc-seg-btn[aria-pressed="true"],
    .kc-chip.is-filter.calc-preset-chip.is-active,
    .kc-chip.is-filter.calc-preset-chip[aria-pressed="true"] {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
    .calc-subnav-btn.is-active ha-icon,
    .calc-subnav-btn[aria-pressed="true"] ha-icon {
      color: HighlightText;
    }
    .calc-basis-edit {
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .calc-range::-webkit-slider-runnable-track {
      background: Canvas;
      border: 1px solid CanvasText;
    }
    .calc-range::-webkit-slider-thumb {
      background: Highlight;
      border: 2px solid CanvasText;
      box-shadow: none;
    }
    .calc-range::-moz-range-track {
      background: Canvas;
      border: 1px solid CanvasText;
    }
    .calc-range::-moz-range-thumb {
      background: Highlight;
      border: 2px solid CanvasText;
      box-shadow: none;
    }
    .mix-ratio-bar {
      border-color: CanvasText;
    }
    .mix-seg-tap {
      background: Highlight;
      color: HighlightText;
    }
    .mix-seg-ro {
      background: Canvas;
      color: CanvasText;
    }
    .mix-ratio-legend .chart-legend-item:first-child .chart-swatch {
      background: Highlight;
      border: 1px solid CanvasText;
      box-sizing: border-box;
    }
    .mix-ratio-legend .chart-legend-item:last-child .chart-swatch {
      background: Canvas;
      border: 1px solid CanvasText;
      box-sizing: border-box;
    }
    .calc-visual
      .chart-swatch:not(.chart-swatch-ring):not(.chart-swatch-outline):not(.chart-swatch-dashed) {
      forced-color-adjust: none;
      border: 1px solid CanvasText;
      box-sizing: border-box;
    }
    .calc-basis-banner,
    .metric-tile {
      border: 1px solid CanvasText;
    }
    .metric-tile.is-primary {
      border: 2px solid Highlight;
    }
    .calc-status-pill {
      border: 1px solid CanvasText;
    }
  }
`;
