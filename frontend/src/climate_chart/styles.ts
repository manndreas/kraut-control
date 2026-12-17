/**
 * Styles for `custom:kraut-control-climate-chart-card`.
 */

import { css } from "lit";

export const CLIMATE_CHART_STYLES = css`
  ha-card {
    padding: 12px 14px 14px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }
  .cc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }
  .cc-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--kc-card-title-size, 1rem);
    font-weight: 600;
    color: var(--primary-text-color);
  }
  .cc-title ha-icon {
    --mdc-icon-size: 20px;
    color: var(--primary-color, #03a9f4);
  }
  .cc-tabs {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
    gap: 6px;
    margin-bottom: 10px;
  }
  .cc-tab {
    appearance: none;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 7px 10px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
    font-family: inherit;
    cursor: pointer;
    text-align: left;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .cc-tab:hover {
    background: var(--kc-hover-bg);
  }
  .cc-tab.is-active {
    border-color: var(--cc-accent, var(--primary-color, #03a9f4));
    background: color-mix(
      in srgb,
      var(--cc-accent, var(--primary-color, #03a9f4)) 12%,
      transparent
    );
  }
  .cc-tab-top {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    color: var(--secondary-text-color);
    line-height: 1.2;
  }
  .cc-tab.is-active .cc-tab-top {
    color: var(--primary-text-color);
  }
  .cc-tab-val {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    line-height: 1.25;
  }
  .cc-status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    display: inline-block;
    flex-shrink: 0;
    background: var(--secondary-text-color);
  }
  .cc-status-dot.is-in_range {
    background: #22c55e;
  }
  .cc-status-dot.is-above {
    background: #f59e0b;
  }
  .cc-status-dot.is-below {
    background: #3b82f6;
  }
  .cc-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-bottom: 8px;
  }
  .cc-target-summary {
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
  }
  .cc-ranges {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px;
    border-radius: var(--kc-radius-pill, 999px);
    background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
  }
  .cc-range-btn {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    padding: 3px 9px;
    min-height: 26px;
    border-radius: var(--kc-radius-pill, 999px);
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .cc-range-btn:hover {
    color: var(--primary-text-color);
  }
  .cc-range-btn.is-active {
    background: var(--primary-color, #03a9f4);
    color: #fff;
  }
  .cc-chart-shell {
    display: grid;
    grid-template-columns: 42px 1fr;
    grid-template-rows: 168px auto;
    column-gap: 6px;
    row-gap: 4px;
    align-items: stretch;
  }
  .cc-y-axis {
    position: relative;
    height: 168px;
    user-select: none;
  }
  .cc-y-tick {
    position: absolute;
    right: 0;
    transform: translateY(-50%);
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
  }
  .cc-plot-wrap {
    position: relative;
    height: 168px;
    border-radius: var(--kc-radius-s, 6px);
    overflow: visible;
    touch-action: pan-y;
    cursor: crosshair;
  }
  .cc-plot-svg {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: var(--kc-radius-s, 6px);
    background: color-mix(
      in srgb,
      var(--secondary-background-color, rgba(127, 127, 127, 0.08)) 65%,
      transparent
    );
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
    box-sizing: border-box;
  }
  .cc-x-axis {
    grid-column: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    user-select: none;
    padding: 0 2px;
  }
  .cc-dot-marker {
    position: absolute;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--cc-accent, #0ea5e9);
    border: 2px solid var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
    transform: translate(-50%, -50%);
    pointer-events: none;
    z-index: 3;
  }
  .cc-dot-marker.is-live {
    width: 7px;
    height: 7px;
    border-width: 1.5px;
  }
  .cc-tooltip {
    position: absolute;
    top: 6px;
    z-index: 5;
    pointer-events: none;
    min-width: 132px;
    max-width: 196px;
    padding: 7px 9px;
    border-radius: var(--kc-radius-s, 6px);
    background: var(--ha-card-background, var(--card-background-color, #1c1c1c));
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.4));
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.35;
    color: var(--primary-text-color);
  }
  .cc-tt-time {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    margin-bottom: 2px;
  }
  .cc-tt-val {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .cc-tt-meta {
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .cc-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    margin-top: 8px;
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
  }
  .cc-leg-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .cc-swatch {
    width: 11px;
    height: 11px;
    border-radius: 3px;
    display: inline-block;
    flex-shrink: 0;
  }
  .cc-swatch.is-band {
    background: rgba(34, 197, 94, 0.24);
    border: 1px solid rgba(34, 197, 94, 0.65);
  }
  .cc-swatch.is-dark {
    background: rgba(99, 102, 241, 0.18);
    border: 1px solid rgba(99, 102, 241, 0.45);
  }
  .cc-swatch.is-minmax {
    background: color-mix(
      in srgb,
      var(--cc-accent, #0ea5e9) 24%,
      transparent
    );
    border: 1px solid
      color-mix(in srgb, var(--cc-accent, #0ea5e9) 55%, transparent);
  }
  .cc-swatch.is-ceil {
    width: 14px;
    height: 0;
    border-radius: 0;
    border-top: 2px dashed rgba(239, 68, 68, 0.85);
  }
  .cc-empty-box {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 12px;
    border-radius: var(--kc-radius-m, 10px);
    background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    border: 1px dashed var(--kc-divider, rgba(127, 127, 127, 0.3));
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    line-height: 1.4;
  }
  .cc-empty-box ha-icon {
    --mdc-icon-size: 18px;
    flex-shrink: 0;
  }
  .cc-error {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--error-color, #d9534f);
    margin-top: 6px;
  }
  @media (prefers-reduced-motion: reduce) {
    .cc-tab,
    .cc-range-btn {
      transition: none;
    }
  }
`;
