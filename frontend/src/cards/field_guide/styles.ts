/**
 * Shell and shared styles for the Kraut Field Guide card (per-tab CSS lives in tabs/styles_*.ts).
 */

import { css } from "lit";

export const FIELD_GUIDE_STYLES = css`
  :host {
    display: block;
  }
  ha-card {
    display: block;
    box-sizing: border-box;
    container-type: inline-size;
    position: relative;
    overflow: visible;
    padding: 14px 16px 13px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }
  .fg-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px 12px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  .fg-title {
    font-size: var(--kc-card-title-size, 1rem);
  }
  .tent-select {
    font-weight: 500;
    max-width: 100%;
    min-width: 0;
  }
  @container (max-width: 520px) {
    .tent-select {
      width: 100%;
    }
  }
  .fg-tab-bar-wrap {
    position: relative;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .fg-tab-scroll {
    appearance: none;
    position: absolute;
    top: 0;
    bottom: 1px;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    padding: 0;
    border: none;
    color: var(--secondary-text-color);
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    --mdc-icon-size: 18px;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .fg-tab-scroll-left {
    left: 0;
    justify-content: flex-start;
    padding-left: 2px;
    background: linear-gradient(to right, var(--kc-surface-card) 62%, transparent);
  }
  .fg-tab-scroll-right {
    right: 0;
    justify-content: flex-end;
    padding-right: 2px;
    background: linear-gradient(to left, var(--kc-surface-card) 62%, transparent);
  }
  .fg-tab-bar-wrap.can-scroll-left .fg-tab-scroll-left,
  .fg-tab-bar-wrap.can-scroll-right .fg-tab-scroll-right {
    opacity: 1;
    pointer-events: auto;
  }
  .fg-tab-scroll:hover {
    color: var(--primary-text-color);
  }
  .tab-bar {
    display: flex;
    align-items: stretch;
    gap: 2px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    scroll-snap-type: x proximity;
    margin-bottom: -1px;
    padding: 2px 0 0;
  }
  .tab-bar::-webkit-scrollbar {
    display: none;
  }
  .tab-btn {
    appearance: none;
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: 0 0 auto;
    white-space: nowrap;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: var(--kc-radius-s, 6px) var(--kc-radius-s, 6px) 0 0;
    background: transparent;
    color: var(--secondary-text-color);
    padding: 8px 12px 9px;
    min-height: 40px;
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    scroll-snap-align: start;
    --mdc-icon-size: 17px;
    transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
  }
  @container (max-width: 520px) {
    .tab-btn {
      padding: 8px 10px 9px;
      gap: 5px;
    }
  }
  .tab-btn ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    transition: color 0.15s ease;
  }
  .tab-btn:hover:not(.active) {
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .tab-btn:hover:not(.active) ha-icon {
    color: var(--primary-text-color);
  }
  .tab-btn.active {
    color: var(--primary-text-color);
    font-weight: 600;
    border-bottom-color: var(--primary-color, #03a9f4);
  }
  .tab-btn.active ha-icon {
    color: var(--primary-color, #03a9f4);
  }
  .tab-btn:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }
  .fg-skeleton {
    gap: 12px;
  }
  .fg-skel-tabs {
    display: flex;
    gap: 8px;
    overflow: hidden;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .fg-skel-panel {
    width: 100%;
    height: 180px;
    border-radius: var(--kc-radius-l, 12px);
  }
  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.3;
  }
  .badge-soft {
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
  }
  .badge-ok {
    background: rgba(76, 175, 80, 0.18);
    color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, var(--primary-text-color));
    border: 1px solid rgba(76, 175, 80, 0.36);
  }
  .badge-info {
    background: rgba(33, 150, 243, 0.18);
    color: color-mix(in srgb, var(--info-color, #1565c0) 45%, var(--primary-text-color));
    border: 1px solid rgba(33, 150, 243, 0.36);
  }
  .badge-warn {
    background: rgba(255, 152, 0, 0.2);
    color: color-mix(in srgb, var(--warning-color, #e65100) 45%, var(--primary-text-color));
    border: 1px solid rgba(255, 152, 0, 0.42);
  }
  .badge-danger {
    background: rgba(244, 67, 54, 0.18);
    color: color-mix(in srgb, var(--error-color, #c62828) 45%, var(--primary-text-color));
    border: 1px solid rgba(244, 67, 54, 0.38);
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-m, 0.875rem);
  }
  th,
  td {
    padding: 8px 10px;
    text-align: left;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: nowrap;
    vertical-align: top;
  }
  th {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    font-weight: 600;
  }
  /* Global table row hover highlighting */
  tbody tr {
    transition: background-color 0.12s ease;
  }
  tbody tr:hover {
    background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
  }
  tr.row-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  tbody tr.row-active:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
  }
  .card-footer {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: center;
  }
  .fg-footer-links {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .footer-link {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--secondary-text-color);
    font-weight: 500;
    text-decoration: none;
    white-space: nowrap;
    --mdc-icon-size: 12px;
    transition: color 0.15s ease;
  }
  .footer-link ha-icon {
    opacity: 0.65;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .footer-link:hover {
    color: var(--primary-color, #03a9f4);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .footer-link:hover ha-icon {
    opacity: 1;
    color: var(--primary-color, #03a9f4);
  }
  .fg-footer-sep {
    opacity: 0.5;
  }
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
    gap: 5px 12px;
    margin-top: 8px;
    padding-top: 7px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    justify-content: center;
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
  /* Shared live telemetry chips rendered by live.ts in both Diagnostics and Targets tabs. */
  .diag-live-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .diag-live-chip {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 6px;
    max-width: 100%;
    min-height: 30px;
    padding: 4px 9px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    text-align: left;
    --mdc-icon-size: 14px;
  }
  .diag-live-chip.is-clickable {
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .diag-live-chip.is-clickable:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, var(--kc-surface-card));
  }
  .diag-live-chip.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 38%, var(--kc-divider));
  }
  .diag-live-chip.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, var(--kc-surface-card));
  }
  .diag-live-chip.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #db4437) 48%, transparent);
    background: color-mix(in srgb, var(--error-color, #db4437) 11%, var(--kc-surface-card));
  }
  .diag-live-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--secondary-text-color);
    opacity: 0.5;
  }
  .diag-live-chip.is-ok .diag-live-dot {
    background: var(--success-color, #43a047);
    opacity: 1;
  }
  .diag-live-status-icon {
    flex-shrink: 0;
  }
  .diag-live-chip.is-ok .diag-live-status-icon {
    color: var(--success-color, #43a047);
  }
  .diag-live-chip.is-warn .diag-live-status-icon {
    color: var(--warning-color, #ffa600);
  }
  .diag-live-chip.is-danger .diag-live-status-icon {
    color: var(--error-color, #db4437);
  }
  .diag-live-label {
    color: var(--secondary-text-color);
    font-weight: 500;
  }
  .diag-live-val {
    color: var(--primary-text-color);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .diag-live-ext {
    --mdc-icon-size: 12px;
    color: var(--secondary-text-color);
    opacity: 0.55;
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .diag-live-chip.is-clickable:hover .diag-live-ext {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }
  @media (prefers-reduced-motion: reduce) {
    .fg-tab-scroll,
    .tab-btn,
    .tab-btn ha-icon,
    .footer-link,
    .footer-link ha-icon,
    .diag-sym-item,
    .diag-sym-scroll,
    .diag-live-chip,
    .diag-live-ext,
    .diag-chapter-link .diag-ext-icon,
    .calc-subnav-btn ha-icon,
    .calc-basis-edit,
    .calc-preset-chip,
    .targets-live-chip,
    .targets-live-ext,
    .targets-check-summary,
    .targets-check-chevron,
    .calc-range::-webkit-slider-thumb,
    .calc-range::-moz-range-thumb,
    .mix-seg-tap,
    .mix-seg-ro,
    tbody tr,
    .hb-mode-btn ha-icon,
    .hb-search-clear,
    .hb-cat-chip,
    .hb-cat-scroll,
    .hb-ext-icon,
    .chapter-row,
    .glossary-row,
    .ai-chip,
    .ai-focus-clear,
    .ai-tool-btn .ai-chevron,
    .ai-sources-reset,
    .ai-sources-close,
    .ai-source-option,
    .ai-photo-remove,
    .ai-result-action-btn,
    .setup-rec-item,
    .setup-progress-fill,
    .setup-rec-link,
    .setup-ext-icon {
      transition: none !important;
    }
    .ai-loading-icon {
      animation: none !important;
    }
  }
`;
