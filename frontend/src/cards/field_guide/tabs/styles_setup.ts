/**
 * Lazy-loaded CSS for the Field Guide My Setup & Hardware Advisor tab.
 */

import { css } from "lit";

export const SETUP_TAB_STYLES = css`
  .setup-workspace {
    min-width: 0;
  }
  .setup-report + .setup-report {
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid var(--kc-divider);
  }
  .setup-report-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 10px;
  }
  .setup-report-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 18px;
  }
  .setup-report-title ha-icon {
    color: var(--fg-accent);
    flex-shrink: 0;
  }
  .setup-header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .setup-pill,
  .setup-tier-badge,
  .setup-prio-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    white-space: nowrap;
    flex-shrink: 0;
    color: var(--primary-text-color);
    --mdc-icon-size: 14px;
  }
  .setup-tier-badge {
    font-weight: 500;
  }
  .setup-prio-badge {
    min-width: 34px;
    justify-content: center;
    margin-top: 1px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-s);
  }
  .setup-tier-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--tier-dot, var(--tier-accent, var(--secondary-text-color)));
  }
  .setup-tier-badge.badge-tier-0,
  .setup-stage-pill.badge-tier-0,
  .setup-tier-dot.badge-tier-0 {
    --tier-accent: var(--secondary-text-color);
    --tier-dot: var(--fg-muted);
  }
  .setup-tier-badge.badge-tier-1,
  .setup-stage-pill.badge-tier-1,
  .setup-tier-dot.badge-tier-1 {
    --tier-accent: #8b5cf6;
    --tier-dot: color-mix(in srgb, #8b5cf6 78%, var(--primary-text-color));
  }
  .setup-tier-badge.badge-tier-2,
  .setup-stage-pill.badge-tier-2,
  .setup-tier-dot.badge-tier-2 {
    --tier-accent: #f59e0b;
    --tier-dot: color-mix(in srgb, #f59e0b 60%, var(--primary-text-color));
  }
  .setup-tier-badge.badge-tier-3,
  .setup-stage-pill.badge-tier-3,
  .setup-tier-dot.badge-tier-3 {
    --tier-accent: #0ea5e9;
    --tier-dot: color-mix(in srgb, #0ea5e9 64%, var(--primary-text-color));
  }
  .setup-tier-badge.badge-tier-4,
  .setup-stage-pill.badge-tier-4,
  .setup-tier-dot.badge-tier-4 {
    --tier-accent: #22c55e;
    --tier-dot: color-mix(in srgb, #22c55e 60%, var(--primary-text-color));
  }
  .setup-tier-badge.badge-tier-0,
  .setup-stage-pill.badge-tier-0 {
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    color: var(--fg-muted);
  }
  .setup-tier-badge.badge-tier-0 .setup-tier-dot,
  .setup-tier-dot.badge-tier-0 {
    opacity: 0.55;
  }
  .setup-tier-badge.badge-tier-1,
  .setup-tier-badge.badge-tier-2,
  .setup-tier-badge.badge-tier-3,
  .setup-tier-badge.badge-tier-4,
  .setup-stage-pill.badge-tier-1,
  .setup-stage-pill.badge-tier-2,
  .setup-stage-pill.badge-tier-3,
  .setup-stage-pill.badge-tier-4 {
    background: color-mix(in srgb, var(--tier-accent) 12%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--tier-accent) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .setup-tier-badge.is-not-needed {
    opacity: 0.8;
  }
  .setup-pill.badge-ok,
  .setup-prio-badge.badge-ok {
    --pill-accent: var(--success-color, #43a047);
    --pill-icon: var(--fg-ok-accent);
  }
  .setup-pill.badge-info,
  .setup-prio-badge.badge-info {
    --pill-accent: var(--info-color, #039be5);
    --pill-icon: var(--fg-info-accent);
  }
  .setup-pill.badge-warn,
  .setup-prio-badge.badge-warn {
    --pill-accent: var(--warning-color, #ffa600);
    --pill-icon: var(--kc-warn-accent);
  }
  .setup-pill.badge-danger,
  .setup-prio-badge.badge-danger {
    --pill-accent: var(--error-color, #db4437);
    --pill-icon: var(--error-color, #db4437);
  }
  .setup-pill.badge-ok,
  .setup-pill.badge-info,
  .setup-pill.badge-warn,
  .setup-pill.badge-danger,
  .setup-prio-badge.badge-ok,
  .setup-prio-badge.badge-info,
  .setup-prio-badge.badge-warn,
  .setup-prio-badge.badge-danger {
    background: color-mix(in srgb, var(--pill-accent) 12%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--pill-accent) 42%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .setup-pill.badge-ok ha-icon,
  .setup-pill.badge-info ha-icon,
  .setup-pill.badge-warn ha-icon,
  .setup-pill.badge-danger ha-icon {
    color: var(--pill-icon, var(--pill-accent));
    flex-shrink: 0;
  }
  .setup-pill.badge-soft,
  .setup-prio-badge.badge-soft {
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
  }
  .setup-pill.badge-soft ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }
  .setup-callout {
    --callout-accent: var(--primary-color, #03a9f4);
    --callout-icon: var(--fg-accent);
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--callout-accent) 34%, var(--kc-divider));
    border-left: 3px solid var(--callout-accent);
    background: color-mix(in srgb, var(--callout-accent) 8%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .setup-rec-box.is-danger {
    --callout-accent: var(--error-color, #db4437);
    --callout-icon: var(--error-color, #db4437);
  }
  .setup-rec-box.is-warn {
    --callout-accent: var(--warning-color, #ffa600);
    --callout-icon: var(--kc-warn-accent);
  }
  .setup-rec-box.is-info {
    --callout-accent: var(--info-color, #039be5);
    --callout-icon: var(--fg-info-accent);
  }
  .setup-warmup-box {
    --callout-accent: var(--primary-color, #03a9f4);
    --callout-icon: var(--fg-accent);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .setup-ok-box {
    --callout-accent: var(--success-color, #43a047);
    display: flex;
    align-items: flex-start;
    gap: 8px;
    --mdc-icon-size: 18px;
  }
  .setup-ok-box ha-icon {
    color: var(--fg-ok-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }
  .setup-ok-text {
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    min-width: 0;
  }
  .setup-callout-head {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 17px;
  }
  .setup-callout-head ha-icon {
    color: var(--callout-icon, var(--callout-accent));
    flex-shrink: 0;
  }
  .setup-rec-box .setup-callout-head {
    margin-bottom: 8px;
  }
  .setup-rec-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
  }
  .setup-rec-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 8px 6px;
    margin-inline: -6px;
    border-radius: var(--kc-radius-s);
    border-top: 1px solid color-mix(in srgb, var(--kc-divider) 85%, transparent);
    transition: background-color 0.25s ease;
  }
  .setup-rec-item:first-child {
    border-top: none;
    padding-top: 2px;
  }
  .setup-rec-item:last-child {
    padding-bottom: 2px;
  }
  .setup-rec-item.is-highlighted {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
  }
  .setup-rec-body {
    min-width: 0;
    flex: 1;
  }
  .setup-rec-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }
  .setup-rec-reason {
    margin-top: 2px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--fg-muted);
  }
  .setup-warmup-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 10px;
  }
  .setup-warmup-stat {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    white-space: nowrap;
  }
  .setup-progress-track {
    width: 100%;
    height: 6px;
    border-radius: var(--kc-radius-pill);
    background: color-mix(in srgb, var(--primary-text-color) 16%, transparent);
    overflow: hidden;
  }
  .setup-progress-fill {
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--fg-accent);
    transition: width 0.25s ease;
  }
  .setup-callout-note {
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--fg-muted);
  }
  .setup-table-wrap {
    margin-top: 2px;
  }
  .setup-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-s);
  }
  .setup-table th,
  .setup-table td {
    padding: 8px 6px;
    border-bottom: 1px solid var(--kc-divider);
    vertical-align: middle;
  }
  .setup-table th:first-child,
  .setup-table td:first-child {
    padding-left: 6px;
  }
  .setup-table th:last-child,
  .setup-table td:last-child {
    padding-right: 6px;
  }
  .setup-table th {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .setup-table tbody tr:last-child td {
    border-bottom: none;
  }
  .setup-table tbody tr.setup-row-bottleneck {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 6%, transparent);
  }
  .setup-table tbody tr.setup-row-bottleneck.is-danger {
    background: color-mix(in srgb, var(--error-color, #db4437) 6%, transparent);
  }
  .setup-table tbody tr.setup-row-bottleneck:hover {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, transparent);
  }
  .setup-table tbody tr.setup-row-bottleneck.is-danger:hover {
    background: color-mix(in srgb, var(--error-color, #db4437) 11%, transparent);
  }
  .setup-sub-name {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
  }
  .setup-row-not-needed .setup-sub-name {
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .setup-imp-cell {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
  }
  .setup-imp-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    line-height: 1.25;
  }
  .imp-icon {
    flex-shrink: 0;
    --mdc-icon-size: 14px;
  }
  .imp-icon[data-imp-icon="high"] {
    --mdc-icon-size: 11px;
    width: 14px;
  }
  .imp-core .imp-icon {
    color: var(--fg-accent);
  }
  .imp-high .imp-icon {
    color: color-mix(in srgb, #f59e0b 60%, var(--primary-text-color));
  }
  .imp-situational .imp-icon {
    color: color-mix(in srgb, #0d9488 76%, var(--primary-text-color));
  }
  .imp-optional {
    color: var(--secondary-text-color);
  }
  .imp-optional .imp-icon {
    color: var(--secondary-text-color);
  }
  .imp-not-needed {
    color: var(--secondary-text-color);
  }
  .imp-not-needed .imp-icon {
    color: var(--secondary-text-color);
    opacity: 0.65;
  }
  .setup-detail-cell {
    white-space: normal;
    min-width: 160px;
  }
  .setup-detail-wrap {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
  }
  .setup-detail-text {
    color: var(--primary-text-color);
    font-size: var(--kc-font-s);
    line-height: 1.35;
  }
  .setup-detail-empty {
    color: var(--secondary-text-color);
    opacity: 0.6;
  }
  .setup-row-note {
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }
  .setup-row-status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    --mdc-icon-size: 15px;
  }
  .setup-row-ok {
    color: var(--secondary-text-color);
    font-weight: 500;
  }
  .setup-row-ok ha-icon {
    color: var(--fg-ok-accent);
    flex-shrink: 0;
  }
  .setup-rec-link {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 26px;
    padding: 2px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 48%, var(--kc-divider));
    background: color-mix(in srgb, var(--warning-color, #ffa600) 13%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    cursor: pointer;
    --mdc-icon-size: 13px;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  .setup-rec-link ha-icon {
    color: var(--kc-warn-accent);
    flex-shrink: 0;
  }
  .setup-rec-link:hover {
    border-color: var(--warning-color, #ffa600);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--kc-surface-card));
  }
  .setup-rec-link.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #db4437) 48%, var(--kc-divider));
    background: color-mix(in srgb, var(--error-color, #db4437) 12%, var(--kc-surface-card));
  }
  .setup-rec-link.is-danger ha-icon {
    color: var(--error-color, #db4437);
  }
  .setup-rec-link.is-danger:hover {
    border-color: var(--error-color, #db4437);
    background: color-mix(in srgb, var(--error-color, #db4437) 19%, var(--kc-surface-card));
  }
  @container (max-width: 640px) {
    .setup-table-wrap {
      overflow-x: visible;
    }
    .setup-table,
    .setup-table tbody {
      display: block;
      width: 100%;
    }
    .setup-table thead {
      display: none;
    }
    .setup-table tbody tr {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        "sub sub tier"
        "imp detail detail";
      align-items: center;
      column-gap: 8px;
      row-gap: 5px;
      padding: 9px 4px;
      border-bottom: 1px solid var(--kc-divider);
    }
    .setup-table tbody tr:last-child {
      border-bottom: none;
    }
    .setup-table tbody tr:has(+ tr.setup-row-bottleneck) {
      border-bottom-color: transparent;
    }
    .setup-table tbody tr.setup-row-bottleneck {
      margin: 5px 0;
      padding: 9px 8px;
      border-radius: var(--kc-radius-m);
      border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 34%, var(--kc-divider));
    }
    .setup-table tbody tr.setup-row-bottleneck.is-danger {
      border-color: color-mix(in srgb, var(--error-color, #db4437) 38%, var(--kc-divider));
    }
    .setup-table td {
      padding: 0;
      border-bottom: none;
      white-space: normal;
      min-width: 0;
    }
    .setup-table td:first-child,
    .setup-table td:last-child {
      padding-left: 0;
      padding-right: 0;
    }
    .setup-table td.setup-sub-cell {
      grid-area: sub;
    }
    .setup-table td.setup-tier-cell {
      grid-area: tier;
      justify-self: end;
    }
    .setup-table td.setup-imp-cell {
      grid-area: imp;
      align-self: start;
      padding-top: 2px;
    }
    .setup-table td.setup-detail-cell {
      grid-area: detail;
      min-width: 0;
    }
    .setup-table td.setup-detail-cell.is-empty {
      display: none;
    }
    .setup-detail-wrap {
      justify-content: flex-end;
      text-align: right;
      gap: 5px 8px;
    }
    .setup-rec-link {
      min-height: 30px;
      padding: 3px 10px;
    }
  }
  .tier-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px 12px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }
  .tier-legend-title {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .tier-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--secondary-text-color);
  }
  .tier-legend-code {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
  }
  .result-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .setup-footer {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    gap: 8px 16px;
  }
  .setup-where-box {
    margin-top: 12px;
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    overflow: hidden;
  }
  .setup-where-summary {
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
  .setup-where-summary::-webkit-details-marker {
    display: none;
  }
  .setup-where-summary:hover {
    background: var(--kc-hover-bg);
  }
  .setup-where-summary:focus-visible {
    outline-offset: -2px;
  }
  .setup-where-head {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    min-width: 0;
    --mdc-icon-size: 18px;
  }
  .setup-where-icon {
    color: var(--fg-accent);
    flex-shrink: 0;
  }
  .setup-where-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }
  .setup-where-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .setup-where-chevron {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    transition: transform 0.15s ease;
  }
  .setup-where-box[open] .setup-where-chevron {
    transform: rotate(180deg);
  }
  .setup-where-body {
    padding: 10px 12px 12px;
    border-top: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
  }
  .setup-where-intro {
    margin: 0 0 9px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
  }
  .setup-where-search-row {
    margin-bottom: 8px;
  }
  .setup-where-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
  }
  .setup-where-filter-chip {
    --src-accent: var(--primary-color, #03a9f4);
    --src-icon: var(--fg-accent);
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 3px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--fg-muted);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    --mdc-icon-size: 13px;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }
  .setup-where-filter-chip ha-icon {
    color: var(--src-icon, var(--src-accent));
    flex-shrink: 0;
  }
  .setup-where-filter-chip:hover:not(.is-active) {
    border-color: var(--src-accent);
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .setup-where-filter-chip.is-active {
    border-color: var(--src-accent);
    background: color-mix(in srgb, var(--src-accent) 14%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .setup-where-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .setup-where-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 9px 0;
    border-top: 1px solid var(--kc-divider);
    min-width: 0;
  }
  .setup-where-item:first-child {
    border-top: none;
    padding-top: 2px;
  }
  .setup-where-item:last-child {
    padding-bottom: 2px;
  }
  .setup-where-item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
  }
  .setup-where-topic {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .setup-where-source {
    --src-accent: var(--secondary-text-color);
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--src-accent) 40%, var(--kc-divider));
    background: color-mix(in srgb, var(--src-accent) 12%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    white-space: nowrap;
    flex-shrink: 0;
    --mdc-icon-size: 13px;
  }
  .setup-where-source ha-icon {
    color: var(--src-icon, var(--src-accent));
    flex-shrink: 0;
  }
  .setup-where-source.src-hub,
  .setup-where-filter-chip.src-hub {
    --src-accent: var(--primary-color, #03a9f4);
    --src-icon: var(--fg-accent);
  }
  .setup-where-source.src-live,
  .setup-where-filter-chip.src-live {
    --src-accent: var(--success-color, #43a047);
    --src-icon: var(--fg-ok-accent);
  }
  .setup-where-source.src-options,
  .setup-where-filter-chip.src-options {
    --src-accent: var(--info-color, #039be5);
    --src-icon: var(--fg-info-accent);
  }
  .setup-where-source.src-reconfigure,
  .setup-where-filter-chip.src-reconfigure {
    --src-accent: var(--warning-color, #ffa600);
    --src-icon: var(--kc-warn-accent);
  }
  .setup-where-source.src-subentry,
  .setup-where-filter-chip.src-subentry {
    --src-accent: #8b5cf6;
    --src-icon: color-mix(in srgb, #8b5cf6 78%, var(--primary-text-color));
  }
  .setup-where-source.src-dashboard,
  .setup-where-filter-chip.src-dashboard {
    --src-accent: var(--secondary-text-color);
    --src-icon: var(--fg-muted);
  }
  .setup-where-source.src-dashboard {
    border-color: var(--kc-divider);
    background: var(--kc-surface-subtle);
  }
  .setup-where-path {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.4;
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: anywhere;
    --mdc-icon-size: 14px;
  }
  .setup-where-path ha-icon {
    color: var(--fg-accent);
    flex-shrink: 0;
    margin-top: 2px;
  }
  .setup-where-meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
    padding-left: 19px;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--secondary-text-color);
    min-width: 0;
  }
  .setup-where-examples {
    flex: 1 1 220px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .setup-where-effect {
    font-weight: 500;
    color: var(--secondary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .setup-where-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 14px 10px;
    text-align: center;
  }
  .setup-where-empty-msg {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    color: var(--secondary-text-color);
    --mdc-icon-size: 18px;
  }
  .setup-where-reset-btn,
  .setup-where-hub-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
    --mdc-icon-size: 15px;
  }
  .setup-where-intro-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  .setup-where-intro-row .setup-where-intro {
    flex: 1 1 220px;
    margin: 0;
  }
  @container (max-width: 640px) {
    .setup-where-meta {
      flex-direction: column;
      align-items: flex-start;
      padding-left: 0;
    }
    .setup-where-effect {
      white-space: normal;
    }
  }
`;
