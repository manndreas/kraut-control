/**
 * Shared CSS primitives for the KrautControl Field Guide card:
 * search boxes, horizontal scroll strips, wrap-safe external/internal links,
 * chart containers/legends, live telemetry chips, collapsible disclosures,
 * touch/Forced-Colors adaptations, and Shadow-DOM-scoped `prefers-reduced-motion`.
 */

import { css } from "lit";

export const FIELD_GUIDE_PRIMITIVE_STYLES = css`
  /* Shared search box (Chapters, Setup Settings Finder, Diagnostics) */
  .fg-search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .fg-search-wrap {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
  }
  .fg-search-icon {
    position: absolute;
    inset-inline-start: 11px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--kc-text-muted, #5a5a5a);
    pointer-events: none;
    --mdc-icon-size: 18px;
  }
  .fg-search-input {
    width: 100%;
    min-height: 40px;
    height: auto;
    box-sizing: border-box;
    padding-inline: 36px 12px;
  }
  .fg-search-input.has-clear {
    padding-inline-end: 36px;
  }
  .fg-search-input::-webkit-search-decoration,
  .fg-search-input::-webkit-search-cancel-button,
  .fg-search-input::-webkit-search-results-button,
  .fg-search-input::-webkit-search-results-decoration {
    -webkit-appearance: none;
    appearance: none;
  }
  .fg-search-clear {
    appearance: none;
    position: absolute;
    inset-inline-end: 5px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s, 6px);
    background: transparent;
    color: var(--kc-text-muted, #5a5a5a);
    font: inherit;
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .fg-search-clear:hover:not(:disabled) {
    color: var(--primary-text-color, #212121);
    background: var(--kc-hover-bg, rgba(3, 169, 244, 0.08));
  }
  .fg-search-clear:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--kc-primary-icon, #0d7db0));
    outline-offset: -2px;
  }
  .fg-search-count {
    min-width: 5.5ch;
    text-align: end;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted, #5a5a5a);
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Shared horizontal scroll-strip fade + chevron buttons */
  .fg-scroll-strip {
    position: relative;
    min-width: 0;
    max-width: 100%;
  }
  .fg-scroll-strip-btn {
    appearance: none;
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    margin: 0;
    padding: 0;
    border: none;
    color: var(--kc-text-muted, #5a5a5a);
    font: inherit;
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    --mdc-icon-size: 18px;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  /* Keep physical left/right anchoring, padding, alignment, and fade gradients because
     scrollBy(-1/+1) and mdi:chevron-left/right operate in physical horizontal directions. */
  .fg-scroll-strip-btn-left {
    left: 0;
    justify-content: left;
    padding-left: 2px;
    background: linear-gradient(to right, var(--kc-surface-card, #fff) 64%, transparent);
  }
  .fg-scroll-strip-btn-right {
    right: 0;
    justify-content: right;
    padding-right: 2px;
    background: linear-gradient(to left, var(--kc-surface-card, #fff) 64%, transparent);
  }
  .fg-scroll-strip.can-scroll-left .fg-scroll-strip-btn-left,
  .fg-scroll-strip.can-scroll-right .fg-scroll-strip-btn-right {
    opacity: 1;
    pointer-events: auto;
  }
  .fg-scroll-strip-btn:hover:not(:disabled) {
    color: var(--primary-text-color, #212121);
  }
  .fg-scroll-strip-btn:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--kc-primary-icon, #0d7db0));
    outline-offset: -2px;
  }
  /* Keep (0,1,0) specificity via :where() so mobile tab rules (.diag-sym-scroll, .hb-cat-scroll)
     can restore display: inline-flex inside @container queries without escalating selectors. */
  :where(.fg-scroll-strip-mobile-only) .fg-scroll-strip-btn {
    display: none;
  }

  /* Shared wrap-safe external link (glues last word + open-in-new icon) */
  .fg-ext-link {
    display: inline;
    color: #0d7db0;
    color: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 52%,
      var(--primary-text-color, #212121)
    );
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    line-height: 1.45;
    text-decoration: none;
    overflow-wrap: break-word;
    --mdc-icon-size: 15px;
    transition: color 0.15s ease;
  }
  .fg-ext-link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .fg-link-icon {
    vertical-align: -2.5px;
    margin-inline-end: 4px;
  }
  .fg-link-tail {
    white-space: nowrap;
  }
  .fg-ext-icon {
    --mdc-icon-size: 12px;
    vertical-align: -1.5px;
    margin-inline-start: 3px;
    opacity: 0.85;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .fg-ext-icon[icon="mdi:chevron-right"]:dir(rtl),
  :host(:dir(rtl)) .fg-ext-icon[icon="mdi:chevron-right"] {
    scale: -1 1;
  }
  .fg-ext-link:hover .fg-ext-icon {
    opacity: 1;
  }
  .fg-internal-link {
    appearance: none;
    display: inline-block;
    max-width: 100%;
    min-height: 24px;
    margin: 0;
    padding-block: 3px;
    padding-inline: 0;
    border: none;
    background: transparent;
    font-family: inherit;
    text-align: start;
    cursor: pointer;
  }

  /* Shared chart containers & legend swatches */
  .chart-box {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    margin: 8px 0 12px;
    padding: 10px 10px 8px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-card, #fff);
  }
  .chart-box-compact {
    margin: 0;
    padding: 10px 12px;
  }
  .calc-chart-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 8px;
    margin-bottom: 6px;
  }
  .calc-chart-title {
    min-width: 0;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    line-height: 1.3;
    color: var(--kc-text-muted, #5a5a5a);
  }
  .calc-chart-val {
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color, #212121);
    white-space: nowrap;
  }
  .calc-night-chart-heads {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    text-align: center;
    margin-bottom: 4px;
  }
  .guide-svg-chart {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }
  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 5px 12px;
    min-height: 24px;
    box-sizing: border-box;
    margin-top: 8px;
    padding-top: 7px;
    border-top: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    font-size: var(--kc-font-xs, 0.78rem);
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted, #5a5a5a);
    justify-content: center;
  }
  @container (max-width: 680px) {
    .chart-legend {
      min-height: 46px;
    }
  }
  .chart-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    overflow-wrap: break-word;
  }
  .chart-swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--swatch);
    flex-shrink: 0;
  }
  .chart-swatch:not(.chart-swatch-ring, .chart-swatch-outline, .chart-swatch-dashed) {
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.16);
    box-shadow: inset 0 0 0 1px
      color-mix(in srgb, var(--primary-text-color, #212121) 18%, transparent);
  }
  .chart-swatch-dot {
    border-radius: 999px;
  }
  .chart-swatch-ring {
    border-radius: 999px;
    background: transparent;
    border: 1.8px dashed var(--swatch);
    box-sizing: border-box;
  }
  .chart-swatch-outline {
    width: 12px;
    height: 9px;
    border-radius: 3px;
    background: transparent;
    border: 1.8px solid var(--swatch);
    box-sizing: border-box;
  }
  .chart-swatch-dashed {
    height: 0;
    width: 14px;
    background: transparent;
    border-top: 2px dashed var(--swatch);
    border-radius: 0;
  }

  /* Shared live telemetry chips (Diagnostics, Targets extra bar, and Targets inline rows) */
  .diag-live-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  .fg-live-chip {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 6px;
    max-width: 100%;
    min-width: 0;
    min-height: 30px;
    margin: 0;
    padding: 5px 10px 3px;
    border-radius: var(--kc-radius-pill, 999px);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-card, #fff);
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.2;
    vertical-align: middle;
    text-align: start;
    --mdc-icon-size: 11px;
  }
  .fg-live-chip-compact {
    flex-wrap: nowrap;
    gap: 4px;
    min-height: 24px;
    padding: 3px 9px 1px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    --mdc-icon-size: 13px;
  }
  .fg-live-chip.is-clickable {
    cursor: pointer;
    border-color: #767676;
    border-color: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 52%,
      var(--kc-surface-card, #fff)
    );
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .fg-live-chip.is-ok {
    border-color: #3c8a40;
    border-color: color-mix(
      in srgb,
      var(--success-color, #43a047) 78%,
      var(--primary-text-color, #212121)
    );
    background: rgba(67, 160, 71, 0.14);
    background: color-mix(
      in srgb,
      var(--success-color, #43a047) 12%,
      var(--kc-surface-card, #fff)
    );
  }
  .fg-live-chip.is-warn {
    border-color: #b37400;
    border-color: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 64%,
      var(--primary-text-color, #212121)
    );
    background: rgba(255, 166, 0, 0.14);
    background: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 11%,
      var(--kc-surface-card, #fff)
    );
  }
  .fg-live-chip.is-danger {
    border-color: var(--error-color, #db4437);
    border-color: color-mix(
      in srgb,
      var(--error-color, #db4437) 82%,
      var(--primary-text-color, #212121)
    );
    background: rgba(219, 68, 55, 0.14);
    background: color-mix(
      in srgb,
      var(--error-color, #db4437) 11%,
      var(--kc-surface-card, #fff)
    );
  }
  .fg-live-chip-compact.is-soft {
    background: var(--kc-surface-recessed, #f7f7f7);
  }
  .fg-live-chip.is-clickable:hover:not(:disabled) {
    border-color: #0d7db0;
    border-color: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 68%,
      var(--primary-text-color, #212121)
    );
    background: rgba(3, 169, 244, 0.1);
    background: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 8%,
      var(--kc-surface-card, #fff)
    );
  }
  /* Match 11px width of .fg-live-status-icon via margin-inline so ok↔warn never widens live chips. */
  .fg-live-dot {
    width: 7px;
    height: 7px;
    margin-inline: 2px;
    border-radius: 999px;
    flex-shrink: 0;
    transform: translateY(-1px);
    background: var(--secondary-text-color, #727272);
  }
  .fg-live-chip-compact .fg-live-dot {
    width: 6px;
    height: 6px;
    margin-inline: 2.5px;
  }
  .fg-live-chip.is-ok .fg-live-dot {
    background: #3c8a40;
    background: color-mix(
      in srgb,
      var(--success-color, #43a047) 78%,
      var(--primary-text-color, #212121)
    );
  }
  .fg-live-status-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 11px);
    height: var(--mdc-icon-size, 11px);
    line-height: 1;
    transform: translateY(-1px);
    flex-shrink: 0;
  }
  .fg-live-chip.is-ok .fg-live-status-icon {
    color: #3c8a40;
    color: color-mix(
      in srgb,
      var(--success-color, #43a047) 78%,
      var(--primary-text-color, #212121)
    );
  }
  .fg-live-chip.is-warn .fg-live-status-icon {
    color: var(--kc-warn-accent, #b37400);
  }
  .fg-live-chip.is-danger .fg-live-status-icon {
    color: var(--error-color, #db4437);
    color: color-mix(
      in srgb,
      var(--error-color, #db4437) 82%,
      var(--primary-text-color, #212121)
    );
  }
  .fg-live-label {
    color: var(--kc-text-muted, #5a5a5a);
    font-weight: 500;
    overflow-wrap: break-word;
  }
  .fg-live-val {
    color: var(--primary-text-color, #212121);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .fg-live-ext {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 12px);
    height: var(--mdc-icon-size, 12px);
    line-height: 1;
    --mdc-icon-size: 12px;
    color: var(--kc-text-muted, #5a5a5a);
    opacity: 0.85;
    transform: translateY(-1px);
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .fg-live-chip-compact .fg-live-ext {
    --mdc-icon-size: 11px;
  }
  .fg-live-chip.is-clickable:hover:not(:disabled) .fg-live-ext {
    opacity: 1;
    color: var(--kc-primary-icon, #0d7db0);
  }

  /* Shared live-telemetry strip container (Diagnostics & Targets extra live bar) */
  .fg-live-strip {
    box-sizing: border-box;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-recessed, #f7f7f7);
  }
  .fg-live-strip-head {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    line-height: 1.3;
    color: var(--kc-text-muted, #5a5a5a);
    --mdc-icon-size: 15px;
  }
  .fg-live-strip-head ha-icon {
    color: var(--kc-primary-icon, #0d7db0);
    flex-shrink: 0;
  }

  /* Shared collapsible <details> disclosure box (Targets 60/60 checklist & Setup Settings Finder) */
  .fg-disclosure {
    box-sizing: border-box;
    min-width: 0;
    padding: 0;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-recessed, #f7f7f7);
    overflow: hidden;
  }
  .fg-disclosure-summary {
    box-sizing: border-box;
    min-height: 40px;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    cursor: pointer;
    user-select: none;
    color: var(--primary-text-color, #212121);
    transition: background-color 0.15s ease;
  }
  .fg-disclosure-summary::-webkit-details-marker {
    display: none;
  }
  .fg-disclosure-summary:hover {
    background: var(--kc-hover-bg, rgba(3, 169, 244, 0.08));
  }
  .fg-disclosure-summary:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--kc-primary-icon, #0d7db0));
    outline-offset: -2px;
  }
  .fg-disclosure-head {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    min-width: 0;
    --mdc-icon-size: 18px;
  }
  .fg-disclosure-icon {
    color: var(--kc-primary-icon, #0d7db0);
    flex-shrink: 0;
  }
  .fg-disclosure-title {
    min-width: 0;
    overflow-wrap: break-word;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight, 1.28);
    color: var(--primary-text-color, #212121);
  }
  .fg-disclosure-chevron {
    color: var(--kc-text-muted, #5a5a5a);
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    transition: transform 0.15s ease;
  }
  .fg-disclosure[open] > .fg-disclosure-summary .fg-disclosure-chevron {
    transform: rotate(180deg);
  }
  .fg-disclosure-body {
    box-sizing: border-box;
    min-width: 0;
    padding: 10px 12px 12px;
    border-top: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
  }

  /* Expand interactive hit targets for coarse touch pointers while preserving compact desktop metrics. */
  @media (pointer: coarse) {
    .fg-search-clear {
      width: 34px;
      height: 34px;
      inset-inline-end: 3px;
    }
    .fg-search-input.has-clear {
      padding-inline-end: 40px;
    }
    .fg-scroll-strip-btn {
      width: 32px;
    }
    .fg-internal-link {
      min-height: 32px;
      padding-block: 6px;
    }
    .fg-live-chip.is-clickable {
      min-height: 36px;
    }
    .fg-live-chip-compact.is-clickable {
      min-height: 32px;
    }
    .fg-disclosure-summary {
      min-height: 44px;
    }
  }

  /* Forced Colors Mode: restore opaque scroll controls, visible status dots, and chart color keys. */
  @media (forced-colors: active) {
    .fg-scroll-strip-btn {
      background: Canvas;
      color: ButtonText;
      border: 1px solid ButtonBorder;
    }
    .fg-scroll-strip-btn:hover:not(:disabled) {
      color: Highlight;
      border-color: Highlight;
    }
    .fg-search-clear {
      color: ButtonText;
    }
    .fg-search-clear:hover:not(:disabled) {
      outline: 1px solid Highlight;
      color: Highlight;
    }
    .fg-live-chip.is-clickable {
      border-color: ButtonBorder;
      color: ButtonText;
    }
    .fg-live-chip.is-clickable:hover:not(:disabled) {
      border-color: Highlight;
      color: Highlight;
    }
    .fg-live-dot {
      box-sizing: border-box;
      background: CanvasText;
      border: 1px solid CanvasText;
    }
    .fg-live-chip.is-ok .fg-live-dot {
      background: Highlight;
      border-color: Highlight;
    }
    .chart-swatch {
      forced-color-adjust: none;
    }
    .chart-swatch:not(.chart-swatch-ring, .chart-swatch-outline, .chart-swatch-dashed) {
      box-sizing: border-box;
      border: 1px solid CanvasText;
    }
    .fg-disclosure-summary:hover {
      color: Highlight;
    }
    .fg-disclosure-summary:focus-visible {
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
  }

  /* Shadow-DOM-scoped reduced motion covers the shell and all lazy-loaded tabs without cross-file coupling. */
  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      transition: none !important;
      animation: none !important;
      scroll-behavior: auto !important;
    }
  }
`;
