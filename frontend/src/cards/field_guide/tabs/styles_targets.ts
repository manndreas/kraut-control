/**
 * Lazy-loaded CSS for the Field Guide Phase & Substrate Targets tab.
 */

import { css } from "lit";

export const TARGETS_TAB_STYLES = css`
  .targets-workspace {
    min-width: 0;
  }
  .targets-section {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--kc-divider);
  }
  .targets-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 8px;
  }
  .targets-sec-head {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 18px;
  }
  .targets-sec-head ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .targets-metric-seg .kc-seg-btn,
  .targets-genetics-seg .kc-seg-btn {
    min-height: 30px;
    padding: 4px 10px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
  }
  @container (max-width: 520px) {
    .targets-metric-seg {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 2px;
    }
    .targets-genetics-seg {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 2px;
    }
    .targets-metric-seg .kc-seg-btn,
    .targets-genetics-seg .kc-seg-btn {
      padding: 4px 6px;
      text-align: center;
      white-space: normal;
      line-height: 1.2;
    }
  }
  .phase-chart-box {
    margin: 0;
    padding: 10px 12px 9px;
  }
  .phase-chart-head {
    margin-bottom: 2px;
  }
  .targets-chart-scroll {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: thin;
  }
  @container (max-width: 520px) {
    .targets-chart-scroll .guide-svg-chart {
      min-width: 500px;
    }
  }
  .targets-table-wrap {
    margin-top: 2px;
  }
  .targets-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-s);
    font-variant-numeric: tabular-nums;
  }
  .targets-table th,
  .targets-table td {
    padding: 8px 5px;
    border-bottom: 1px solid var(--kc-divider);
    white-space: nowrap;
    vertical-align: top;
  }
  .targets-table th:first-child,
  .targets-table td:first-child {
    padding-left: 6px;
  }
  .targets-table th:last-child,
  .targets-table td:last-child {
    padding-right: 6px;
  }
  .targets-table th {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .targets-table tbody tr:last-child td {
    border-bottom: none;
  }
  .targets-name-stack {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 3px;
    white-space: normal;
  }
  .targets-name {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: 1.25;
    color: var(--primary-text-color);
  }
  .targets-active-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 38%, var(--kc-divider));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 13%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    max-width: 100%;
    white-space: nowrap;
  }
  .targets-light-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
  }
  .targets-dual-val {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .targets-dual-sep {
    display: none;
  }
  .targets-val-primary {
    font-weight: 500;
    line-height: 1.3;
    color: var(--primary-text-color);
  }
  .targets-val-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    color: var(--secondary-text-color);
  }
  .targets-val-tag {
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .target-live-row {
    margin-top: 4px;
  }
  .targets-live-chip {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 2px 6px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    white-space: nowrap;
    --mdc-icon-size: 13px;
  }
  .targets-live-chip.is-clickable {
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .targets-live-chip.is-clickable:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, var(--kc-surface-card));
  }
  .targets-live-chip.badge-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 40%, var(--kc-divider));
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
  }
  .targets-live-chip.badge-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .targets-live-chip.badge-danger {
    border-color: color-mix(in srgb, var(--error-color, #db4437) 48%, transparent);
    background: color-mix(in srgb, var(--error-color, #db4437) 11%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .targets-live-chip.badge-soft {
    border-color: var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
  }
  .targets-live-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--secondary-text-color);
    opacity: 0.55;
  }
  .targets-live-chip.badge-ok .targets-live-dot {
    background: var(--success-color, #43a047);
    opacity: 1;
  }
  .targets-live-status-icon {
    flex-shrink: 0;
  }
  .targets-live-chip.badge-warn .targets-live-status-icon {
    color: var(--warning-color, #ffa600);
  }
  .targets-live-chip.badge-danger .targets-live-status-icon {
    color: var(--error-color, #db4437);
  }
  .targets-live-ext {
    --mdc-icon-size: 11px;
    color: var(--secondary-text-color);
    opacity: 0.55;
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .targets-live-chip.is-clickable:hover .targets-live-ext {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }
  @container (max-width: 640px) {
    .targets-table-wrap {
      overflow-x: visible;
    }
    .targets-table,
    .targets-table tbody {
      display: block;
      width: 100%;
    }
    .targets-table thead {
      display: none;
    }
    .targets-table tbody tr {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding: 10px 4px;
      border-bottom: 1px solid var(--kc-divider);
    }
    .targets-table tbody tr:last-child {
      border-bottom: none;
    }
    .targets-table tbody tr.row-active {
      margin: 6px 0;
      padding: 10px;
      border-radius: var(--kc-radius-m);
      border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 36%, var(--kc-divider));
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 9%, var(--kc-surface-card));
    }
    .targets-table td {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      padding: 0;
      border-bottom: none;
      white-space: normal;
      min-width: 0;
    }
    .targets-table td.is-empty {
      display: none;
    }
    .targets-active-pill {
      white-space: normal;
    }
    .targets-phase-table td.targets-cell-name {
      padding-right: 58px;
      margin-bottom: 4px;
    }
    .targets-phase-table td.targets-cell-light {
      position: absolute;
      top: 10px;
      right: 4px;
    }
    .targets-phase-table tbody tr.row-active td.targets-cell-light {
      top: 10px;
      right: 10px;
    }
    .targets-sub-table td.targets-cell-name {
      margin-bottom: 4px;
    }
    .targets-table td.targets-cell-metric {
      flex-direction: row;
      align-items: center;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 3px 8px;
      padding: 2px 0;
    }
    .targets-table td.targets-cell-metric::before {
      content: attr(data-label);
      margin-right: auto;
      font-size: var(--kc-font-xs);
      font-weight: 500;
      color: var(--secondary-text-color);
      line-height: 1.3;
    }
    .targets-dual-val {
      flex-direction: row;
      align-items: baseline;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0 4px;
    }
    .targets-dual-sep {
      display: inline;
      color: var(--secondary-text-color);
      font-size: var(--kc-font-xs);
    }
    .targets-mobile-hide-tag {
      display: none;
    }
    .targets-val-sub {
      font-size: var(--kc-font-s);
      font-weight: 500;
      color: var(--primary-text-color);
      line-height: 1.3;
    }
    .target-live-row {
      margin-top: 0;
    }
    .targets-live-chip {
      white-space: nowrap;
      max-width: 100%;
    }
  }
  .targets-akf-note {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    margin-top: 8px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }
  .targets-akf-note ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
    opacity: 0.85;
  }
  .targets-extra-live {
    display: flex;
    flex-direction: column;
    gap: 7px;
    margin-top: 10px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: color-mix(in srgb, var(--primary-text-color) 3%, var(--kc-surface-card));
  }
  .targets-extra-head {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }
  .targets-extra-head ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .targets-extra-tent {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .vwc-chart-box {
    margin: 0 0 12px;
    padding: 10px 12px 9px;
  }
  .vwc-axis-unit {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .vwc-rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }
  .vwc-row {
    display: grid;
    grid-template-columns: 152px minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    padding: 5px 8px;
    border-radius: var(--kc-radius-s);
  }
  .vwc-row.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .vwc-row-label {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    text-align: right;
    min-width: 0;
  }
  .vwc-sub-name {
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.25;
    color: var(--secondary-text-color);
  }
  .vwc-row.is-active .vwc-sub-name {
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .vwc-sub-ranges {
    display: none;
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .vwc-track-wrap {
    position: relative;
    height: 24px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
    overflow: visible;
  }
  .vwc-track-svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .vwc-live-dot {
    position: absolute;
    box-sizing: border-box;
    width: 11px;
    height: 11px;
    border-radius: 999px;
    background: var(--dot-color);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--dot-color) 70%, transparent);
    transform: translate(-50%, -50%);
  }
  .vwc-axis-row {
    display: grid;
    grid-template-columns: 152px minmax(0, 1fr);
    gap: 12px;
    padding: 3px 8px 0;
  }
  .vwc-axis {
    position: relative;
    height: 16px;
  }
  .vwc-tick {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    line-height: 1.25;
    white-space: nowrap;
  }
  .vwc-tick.is-start {
    transform: none;
  }
  .vwc-tick.is-end {
    transform: translateX(-100%);
  }
  @container (max-width: 520px) {
    .vwc-row {
      grid-template-columns: 1fr;
      gap: 4px;
      padding: 6px;
    }
    .vwc-row-label {
      flex-direction: row;
      align-items: baseline;
      justify-content: space-between;
      text-align: left;
      gap: 8px;
    }
    .vwc-sub-ranges {
      display: inline;
    }
    .vwc-axis-row {
      grid-template-columns: 1fr;
      padding: 4px 6px 0;
    }
    .vwc-axis-spacer {
      display: none;
    }
  }
  .targets-checklist {
    margin-top: 16px;
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    overflow: hidden;
  }
  .targets-checklist.is-active {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 36%, var(--kc-divider));
    border-left: 3px solid var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));
  }
  .targets-check-summary {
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
  .targets-check-summary::-webkit-details-marker {
    display: none;
  }
  .targets-check-summary:hover {
    background: var(--kc-hover-bg);
  }
  .targets-check-head {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    min-width: 0;
    --mdc-icon-size: 18px;
  }
  .targets-check-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .targets-check-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }
  .targets-check-chevron {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    transition: transform 0.15s ease;
  }
  .targets-checklist[open] .targets-check-chevron {
    transform: rotate(180deg);
  }
  .targets-check-body {
    padding: 0 12px 12px;
    border-top: 1px solid var(--kc-divider);
  }
  .targets-check-note {
    margin: 10px 0 8px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
  }
  .targets-check-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .targets-check-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }
  .targets-check-step {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    margin-top: 1px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 34%, var(--kc-divider));
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .targets-check-text {
    min-width: 0;
    flex: 1;
  }
  .deviations-box {
    margin-bottom: 14px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 36%, var(--kc-divider));
    border-left: 3px solid var(--warning-color, #ffa600);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 9%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .targets-dev-head {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    margin-bottom: 8px;
    --mdc-icon-size: 17px;
  }
  .targets-dev-head ha-icon {
    color: var(--warning-color, #ffa600);
    flex-shrink: 0;
  }
  .deviation-group + .deviation-group {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--kc-divider);
  }
  .deviation-tent {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    margin-bottom: 4px;
  }
  .targets-dev-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .targets-dev-item {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 10px;
    padding: 4px 0;
    border-top: 1px solid color-mix(in srgb, var(--kc-divider) 75%, transparent);
    font-size: var(--kc-font-s);
    line-height: 1.4;
  }
  .targets-dev-item:first-child {
    border-top: none;
    padding-top: 0;
  }
  .targets-dev-item:last-child {
    padding-bottom: 0;
  }
  .targets-dev-main {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4px 6px;
    min-width: 0;
  }
  .targets-dev-label {
    color: var(--primary-text-color);
    font-weight: 500;
  }
  .targets-dev-val {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
  }
  .targets-dev-meta {
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
  }
`;
