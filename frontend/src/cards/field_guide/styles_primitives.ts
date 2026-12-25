/**
 * Shared CSS primitives for the KrautControl Field Guide card:
 * search boxes, horizontal scroll strips, wrap-safe external links,
 * live telemetry chips, chart containers/legends, and Shadow-DOM-scoped
 * `prefers-reduced-motion` handling.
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
    left: 11px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--secondary-text-color);
    pointer-events: none;
    --mdc-icon-size: 18px;
  }
  .fg-search-input {
    width: 100%;
    box-sizing: border-box;
    padding-left: 36px;
    padding-right: 12px;
  }
  .fg-search-input.has-clear {
    padding-right: 36px;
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
    right: 5px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .fg-search-clear:hover {
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .fg-search-count {
    min-width: 5.5ch;
    text-align: end;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Shared horizontal scroll-strip fade + chevron buttons */
  .fg-scroll-strip {
    position: relative;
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
    padding: 0;
    border: none;
    color: var(--secondary-text-color);
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    --mdc-icon-size: 18px;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .fg-scroll-strip-btn-left {
    left: 0;
    justify-content: flex-start;
    padding-left: 2px;
    background: linear-gradient(to right, var(--kc-surface-card) 64%, transparent);
  }
  .fg-scroll-strip-btn-right {
    right: 0;
    justify-content: flex-end;
    padding-right: 2px;
    background: linear-gradient(to left, var(--kc-surface-card) 64%, transparent);
  }
  .fg-scroll-strip.can-scroll-left .fg-scroll-strip-btn-left,
  .fg-scroll-strip.can-scroll-right .fg-scroll-strip-btn-right {
    opacity: 1;
    pointer-events: auto;
  }
  .fg-scroll-strip-btn:hover {
    color: var(--primary-text-color);
  }
  .fg-scroll-strip-mobile-only .fg-scroll-strip-btn {
    display: none;
  }

  /* Shared wrap-safe external link (glues last word + open-in-new icon) */
  .fg-ext-link {
    display: inline;
    color: var(--fg-link);
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.45;
    text-decoration: none;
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
    opacity: 0.78;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  :host(:dir(rtl)) .fg-ext-icon[icon="mdi:chevron-right"] {
    scale: -1 1;
  }
  .fg-ext-link:hover .fg-ext-icon {
    opacity: 1;
  }
  .fg-internal-link {
    appearance: none;
    display: inline-block;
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
    margin: 8px 0 12px;
    padding: 10px 10px 8px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
  }
  .chart-box-compact {
    margin: 0;
    padding: 10px 12px;
  }
  .calc-chart-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .calc-chart-title {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--secondary-text-color);
  }
  .calc-chart-val {
    font-size: var(--kc-font-s);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    white-space: nowrap;
  }
  .calc-night-chart-heads {
    display: grid;
    grid-template-columns: 1fr 1fr;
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
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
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
  }
  .chart-swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--swatch);
    flex-shrink: 0;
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
  }
  .fg-live-chip {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 6px;
    max-width: 100%;
    min-height: 30px;
    padding: 5px 10px 3px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.2;
    text-align: left;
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
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .fg-live-chip.is-clickable:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, var(--kc-surface-card));
  }
  .fg-live-chip.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 42%, var(--kc-divider));
    background: color-mix(in srgb, var(--success-color, #43a047) 12%, var(--kc-surface-card));
  }
  .fg-live-chip.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, var(--kc-surface-card));
  }
  .fg-live-chip.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #db4437) 48%, transparent);
    background: color-mix(in srgb, var(--error-color, #db4437) 11%, var(--kc-surface-card));
  }
  .fg-live-chip-compact.is-soft {
    background: var(--kc-surface-recessed);
  }
  /* Match 11px width of .fg-live-status-icon via margin-inline so ok↔warn never widens live chips. */
  .fg-live-dot {
    width: 7px;
    height: 7px;
    margin-inline: 2px;
    border-radius: 999px;
    flex-shrink: 0;
    transform: translateY(-1px);
    background: var(--secondary-text-color);
    opacity: 0.5;
  }
  .fg-live-chip-compact .fg-live-dot {
    width: 6px;
    height: 6px;
    margin-inline: 2.5px;
    opacity: 0.55;
  }
  .fg-live-chip.is-ok .fg-live-dot {
    background: var(--success-color, #43a047);
    opacity: 1;
  }
  .fg-live-status-icon {
    flex-shrink: 0;
  }
  .fg-live-chip.is-ok .fg-live-status-icon {
    color: var(--fg-ok-accent);
  }
  .fg-live-chip.is-warn .fg-live-status-icon {
    color: var(--kc-warn-accent);
  }
  .fg-live-chip.is-danger .fg-live-status-icon {
    color: var(--error-color, #db4437);
  }
  .fg-live-label {
    color: var(--fg-muted);
    font-weight: 500;
  }
  .fg-live-val {
    color: var(--primary-text-color);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .fg-live-ext {
    --mdc-icon-size: 12px;
    color: var(--fg-muted);
    opacity: 0.78;
    transform: translateY(-1px);
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .fg-live-chip-compact .fg-live-ext {
    --mdc-icon-size: 11px;
  }
  .fg-live-chip.is-clickable:hover .fg-live-ext {
    opacity: 1;
    color: var(--fg-accent);
  }

  /* Shared live-telemetry strip container (Diagnostics & Targets extra live bar) */
  .fg-live-strip {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
  }
  .fg-live-strip-head {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--fg-muted);
    --mdc-icon-size: 15px;
  }
  .fg-live-strip-head ha-icon {
    color: var(--fg-accent);
    flex-shrink: 0;
  }

  /* Shared collapsible <details> disclosure box (Targets 60/60 checklist & Setup Settings Finder) */
  .fg-disclosure {
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    overflow: hidden;
  }
  .fg-disclosure-summary {
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    cursor: pointer;
    user-select: none;
    color: var(--primary-text-color);
    transition: background-color 0.15s ease;
  }
  .fg-disclosure-summary::-webkit-details-marker {
    display: none;
  }
  .fg-disclosure-summary:hover {
    background: var(--kc-hover-bg);
  }
  .fg-disclosure-summary:focus-visible {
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
    color: var(--fg-accent);
    flex-shrink: 0;
  }
  .fg-disclosure-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }
  .fg-disclosure-chevron {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    transition: transform 0.15s ease;
  }
  .fg-disclosure[open] .fg-disclosure-chevron {
    transform: rotate(180deg);
  }
  .fg-disclosure-body {
    padding: 10px 12px 12px;
    border-top: 1px solid var(--kc-divider);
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
