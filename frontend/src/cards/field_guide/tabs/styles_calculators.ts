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
    margin-bottom: 12px;
  }
  .calc-subnav {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    width: 100%;
    gap: 2px;
  }
  .calc-subnav-btn {
    min-height: 36px;
    padding: 5px 8px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
    --mdc-icon-size: 16px;
  }
  .calc-subnav-btn ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    transition: color 0.15s ease;
  }
  .calc-subnav-btn:hover:not(.is-active) ha-icon {
    color: var(--primary-text-color);
  }
  .calc-subnav-btn.is-active ha-icon {
    color: var(--fg-accent);
  }
  @container (max-width: 560px) {
    .calc-subnav {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .calc-subnav-btn {
      padding: 5px 6px;
      gap: 4px;
      --mdc-icon-size: 15px;
    }
  }
  .calc-live-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-height: 32px;
    padding: 0 2px;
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
    color: var(--secondary-text-color);
    min-width: 0;
  }
  .calc-live-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--secondary-text-color);
  }
  .calc-live-state.is-synced .calc-live-dot {
    background: var(--fg-ok-accent);
  }
  .calc-live-state.is-sim .calc-live-dot {
    background: var(--kc-warn-accent);
  }
  .calc-reset-btn {
    min-height: 30px;
    padding: 4px 10px;
    flex-shrink: 0;
  }
  .calc-workspace {
    min-width: 0;
  }
  .calc-split {
    display: grid;
    grid-template-columns: minmax(270px, 1fr) minmax(300px, 1.25fr);
    gap: 20px;
    align-items: start;
  }
  .calc-split-ec {
    grid-template-columns: minmax(260px, 0.92fr) minmax(300px, 1.08fr);
  }
  .calc-controls,
  .calc-visual {
    min-width: 0;
  }
  .calc-ec-mix-col {
    border-left: 1px solid var(--kc-divider);
    padding-left: 20px;
  }
  @container (max-width: 680px) {
    .calc-split,
    .calc-split-ec {
      grid-template-columns: 1fr;
      gap: 14px;
    }
    .calc-ec-mix-col {
      border-left: none;
      padding-left: 0;
      border-top: 1px solid var(--kc-divider);
      padding-top: 14px;
    }
  }
  .calc-mode-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-bottom: 10px;
  }
  .calc-mode-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .calc-mode-seg .kc-seg-btn {
    min-height: 28px;
    padding: 3px 10px;
    font-size: var(--kc-font-xs);
  }
  .calc-basis-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-bottom: 10px;
    padding: 7px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-xs);
    line-height: 1.35;
  }
  .calc-basis-text {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 5px;
    min-width: 0;
    color: var(--fg-muted);
    --mdc-icon-size: 15px;
  }
  .calc-basis-text ha-icon {
    color: var(--kc-warn-accent);
    flex-shrink: 0;
  }
  .calc-basis-vals {
    color: var(--primary-text-color);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .calc-basis-edit {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-height: 28px;
    padding: 3px 8px;
    margin: -3px -4px -3px 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--fg-link);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 15px;
    transition: background-color 0.15s ease;
  }
  .calc-basis-edit:hover {
    background: var(--kc-hover-bg);
  }
  .calc-section-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    margin: 0 0 10px;
    --mdc-icon-size: 17px;
  }
  .calc-section-head ha-icon {
    color: var(--fg-accent);
    flex-shrink: 0;
  }
  .calc-slider-group {
    margin-bottom: 10px;
  }
  .calc-preset-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }
  .calc-preset-chip {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 28px;
    padding: 3px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--fg-muted);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }
  .calc-preset-chip:hover:not(.is-active) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .calc-preset-chip.is-active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .calc-tip-label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .calc-tip-label kc-tooltip {
    --kc-tip-size: 14px;
    --kc-tip-font-size: 9.5px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }
  .mix-ratio-wrap {
    margin: 10px 0 4px;
  }
  .mix-ratio-bar {
    display: flex;
    height: 22px;
    border-radius: var(--kc-radius-s);
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .mix-seg-tap {
    background: color-mix(in srgb, #f59e0b 38%, var(--kc-surface-card));
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .mix-seg-ro {
    background: color-mix(in srgb, #0ea5e9 38%, var(--kc-surface-card));
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .mix-ratio-legend {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 12px;
    margin-top: 6px;
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
  }
  .slider-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    font-size: var(--kc-font-s);
    line-height: 1.35;
    margin: 0 0 2px;
  }
  /* Reserve >= 8px clearance below inline <kc-tooltip> triggers before the range hitbox. */
  .slider-row.has-tooltip {
    margin-bottom: 6px;
  }
  .slider-label {
    color: var(--secondary-text-color);
    font-weight: 500;
    min-width: 0;
  }
  .slider-label label {
    cursor: pointer;
  }
  .slider-val {
    color: var(--primary-text-color);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .calc-range {
    appearance: none;
    -webkit-appearance: none;
    display: block;
    width: 100%;
    height: 28px;
    margin: 2px 0;
    background: transparent;
    cursor: pointer;
    touch-action: pan-y;
  }
  .calc-range::-webkit-slider-runnable-track {
    height: 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-text-color) 48%, var(--kc-surface-card));
  }
  .calc-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 17px;
    height: 17px;
    margin-top: -6px;
    border-radius: 999px;
    background: var(--fg-accent);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }
  .calc-range:hover::-webkit-slider-thumb,
  .calc-range:active::-webkit-slider-thumb {
    transform: scale(1.08);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .calc-range::-moz-range-track {
    height: 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-text-color) 48%, var(--kc-surface-card));
    border: none;
  }
  .calc-range::-moz-range-thumb {
    width: 17px;
    height: 17px;
    border-radius: 999px;
    background: var(--fg-accent);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }
  .calc-range:hover::-moz-range-thumb,
  .calc-range:active::-moz-range-thumb {
    transform: scale(1.08);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .metric-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin: 10px 0 8px;
  }
  .calc-ppm-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .metric-tile {
    border-radius: var(--kc-radius-m);
    padding: 9px 11px;
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    min-width: 0;
  }
  .metric-tile.is-primary {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 38%, var(--kc-divider));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, var(--kc-surface-card));
  }
  .metric-label {
    font-size: var(--kc-font-xs);
    color: var(--fg-muted);
    line-height: 1.3;
  }
  .metric-value {
    font-size: 1.0625rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    margin-top: 2px;
    color: var(--primary-text-color);
  }
  .metric-tile.is-primary .metric-value {
    font-size: 1.1875rem;
  }
  .metric-value small {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--fg-muted);
  }
  .metric-sub {
    font-size: var(--kc-font-xs);
    color: var(--fg-muted);
    margin-top: 2px;
    line-height: 1.25;
  }
  @container (max-width: 390px) {
    .calc-ppm-grid .metric-tile {
      padding: 8px 8px;
    }
  }
  .calc-status-pill {
    display: inline-flex;
    align-items: flex-start;
    gap: 6px;
    max-width: 100%;
    box-sizing: border-box;
    white-space: normal;
    flex-shrink: 1;
    padding: 5px 10px;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    line-height: 1.35;
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }
  .calc-status-pill ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
  }
  .calc-status-pill.badge-ok {
    background: color-mix(in srgb, var(--success-color, #43a047) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--success-color, #43a047) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .calc-status-pill.badge-ok ha-icon {
    color: var(--fg-ok-accent);
  }
  .calc-status-pill.badge-info {
    background: color-mix(in srgb, var(--info-color, #039be5) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--info-color, #039be5) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .calc-status-pill.badge-info ha-icon {
    color: var(--fg-info-accent);
  }
  .calc-status-pill.badge-warn {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 13%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 44%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .calc-status-pill.badge-warn ha-icon {
    color: var(--kc-warn-accent);
  }
  .calc-status-pill.badge-danger {
    background: color-mix(in srgb, var(--error-color, #db4437) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--error-color, #db4437) 42%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .calc-status-pill.badge-danger ha-icon {
    color: var(--error-color, #db4437);
  }
  .status-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  @media (prefers-reduced-motion: reduce) {
    .calc-range::-webkit-slider-thumb,
    .calc-range::-moz-range-thumb {
      transition: none !important;
    }
  }
`;
