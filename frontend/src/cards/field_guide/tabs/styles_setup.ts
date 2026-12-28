/**
 * Lazy-loaded CSS for the Field Guide My Setup & Hardware Advisor tab.
 */

import { css } from "lit";

export const SETUP_TAB_STYLES = css`
  /* Fallback-safe AA accents scoped to this lazy tab so unthemed rendering never hits IACVT. */
  .setup-workspace {
    min-width: 0;
    --setup-accent: var(--kc-primary-icon);
    --setup-muted: var(--kc-text-muted);
    --setup-info-accent: var(--kc-info-accent);
    --setup-warn-accent: var(--kc-warn-accent);
    --setup-ok-accent: color-mix(
      in srgb,
      var(--success-color, #43a047) 74%,
      var(--primary-text-color, #212121)
    );
    --setup-err-accent: color-mix(
      in srgb,
      var(--error-color, #db4437) 78%,
      var(--primary-text-color, #212121)
    );
    --setup-subentry-accent: color-mix(in srgb, #8b5cf6 78%, var(--primary-text-color, #212121));
  }
  .setup-report {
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
    min-width: 0;
    max-width: 100%;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    --mdc-icon-size: 18px;
  }
  .setup-report-title ha-icon {
    color: var(--setup-accent);
    flex-shrink: 0;
  }
  .setup-header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }
  .setup-pill,
  .setup-tier-badge,
  .setup-prio-badge {
    white-space: nowrap;
    flex-shrink: 0;
  }
  .kc-chip.setup-tier-badge {
    font-weight: 500;
  }
  .kc-chip.setup-prio-badge {
    min-width: 34px;
    margin-top: 1px;
    border-radius: var(--kc-radius-s);
  }
  .setup-tier-dot {
    box-sizing: border-box;
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: var(--kc-radius-pill);
    transform: translateY(-1px);
    flex-shrink: 0;
    background: var(--tier-dot, var(--tier-accent, var(--setup-muted)));
  }
  .setup-tier-badge.badge-tier-0,
  .setup-stage-pill.badge-tier-0,
  .setup-tier-dot.badge-tier-0 {
    --tier-accent: var(--secondary-text-color, #727272);
    --tier-dot: var(--setup-muted);
  }
  .setup-tier-badge.badge-tier-1,
  .setup-stage-pill.badge-tier-1,
  .setup-tier-dot.badge-tier-1 {
    --tier-accent: #8b5cf6;
    --tier-dot: var(--setup-subentry-accent);
  }
  .setup-tier-badge.badge-tier-2,
  .setup-stage-pill.badge-tier-2,
  .setup-tier-dot.badge-tier-2 {
    --tier-accent: #f59e0b;
    --tier-dot: color-mix(in srgb, #f59e0b 60%, var(--primary-text-color, #212121));
  }
  .setup-tier-badge.badge-tier-3,
  .setup-stage-pill.badge-tier-3,
  .setup-tier-dot.badge-tier-3 {
    --tier-accent: #0ea5e9;
    --tier-dot: color-mix(in srgb, #0ea5e9 64%, var(--primary-text-color, #212121));
  }
  .setup-tier-badge.badge-tier-4,
  .setup-stage-pill.badge-tier-4,
  .setup-tier-dot.badge-tier-4 {
    --tier-accent: #22c55e;
    --tier-dot: color-mix(in srgb, #22c55e 60%, var(--primary-text-color, #212121));
  }
  .setup-tier-badge.badge-tier-0,
  .setup-stage-pill.badge-tier-0 {
    background: var(--kc-surface-recessed);
    border: 1px solid var(--kc-divider);
    color: var(--setup-muted);
  }
  /* Hollow ring distinguishes unconfigured T0 without fading contrast below WCAG 1.4.11 3:1. */
  .setup-tier-badge.badge-tier-0 .setup-tier-dot,
  .setup-stage-pill.badge-tier-0 .setup-tier-dot,
  .setup-tier-dot.badge-tier-0 {
    background: transparent;
    border: 1.5px solid var(--setup-muted);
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
  /* Dashed border marks not-needed subsystems without dimming label text below 4.5:1. */
  .kc-chip.setup-tier-badge.is-not-needed {
    border-style: dashed;
  }
  .setup-callout {
    box-sizing: border-box;
    min-width: 0;
    --callout-accent: var(--primary-color, #03a9f4);
    --callout-icon: var(--setup-accent);
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--callout-accent) 34%, var(--kc-divider));
    border-inline-start: 3px solid var(--callout-icon);
    background: color-mix(in srgb, var(--callout-accent) 8%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .setup-rec-box.is-danger {
    --callout-accent: var(--error-color, #db4437);
    --callout-icon: var(--setup-err-accent);
  }
  .setup-rec-box.is-warn {
    --callout-accent: var(--warning-color, #ffa600);
    --callout-icon: var(--setup-warn-accent);
  }
  .setup-rec-box.is-info {
    --callout-accent: var(--info-color, #039be5);
    --callout-icon: var(--setup-info-accent);
  }
  .setup-warmup-box {
    --callout-accent: var(--primary-color, #03a9f4);
    --callout-icon: var(--setup-accent);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .setup-ok-box {
    --callout-accent: var(--success-color, #43a047);
    --callout-icon: var(--setup-ok-accent);
    display: flex;
    align-items: flex-start;
    gap: 8px;
    --mdc-icon-size: 18px;
  }
  .setup-ok-box ha-icon {
    color: var(--callout-icon);
    flex-shrink: 0;
    margin-top: 1px;
  }
  .setup-ok-text {
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .setup-callout-head {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    max-width: 100%;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    --mdc-icon-size: 17px;
  }
  .setup-callout-head ha-icon {
    color: var(--callout-icon);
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
    min-width: 0;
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
    overflow-wrap: anywhere;
  }
  .setup-rec-reason {
    margin-top: 2px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--setup-muted);
    overflow-wrap: anywhere;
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
    box-sizing: border-box;
    width: 100%;
    height: 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--primary-text-color, #212121) 54%, var(--kc-surface-card));
    background: var(--kc-surface-card);
    overflow: hidden;
  }
  .setup-progress-fill {
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--setup-accent);
    transition: width 0.25s ease;
  }
  .setup-callout-note {
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--setup-muted);
    overflow-wrap: anywhere;
  }
  .setup-table-wrap {
    margin-top: 2px;
    min-width: 0;
  }
  .setup-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-s);
  }
  .setup-table th,
  .setup-table td {
    padding: 8px 6px;
    text-align: start;
    border-bottom: 1px solid var(--kc-divider);
    vertical-align: middle;
  }
  .setup-table th:first-child,
  .setup-table td:first-child {
    padding-inline-start: 6px;
  }
  .setup-table th:last-child,
  .setup-table td:last-child {
    padding-inline-end: 6px;
  }
  .setup-table th {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--setup-muted);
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
    overflow-wrap: anywhere;
  }
  .setup-row-not-needed .setup-sub-name {
    font-weight: 500;
    color: var(--setup-muted);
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
    color: var(--setup-accent);
  }
  .imp-high .imp-icon {
    color: color-mix(in srgb, #f59e0b 60%, var(--primary-text-color, #212121));
  }
  .imp-situational .imp-icon {
    color: color-mix(in srgb, #0d9488 76%, var(--primary-text-color, #212121));
  }
  .imp-optional,
  .imp-not-needed {
    color: var(--setup-muted);
  }
  .imp-optional .imp-icon,
  .imp-not-needed .imp-icon {
    color: var(--setup-muted);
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
    min-width: 0;
    color: var(--primary-text-color);
    font-size: var(--kc-font-s);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .setup-detail-empty {
    color: var(--setup-muted);
  }
  .setup-row-note {
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--setup-muted);
    overflow-wrap: anywhere;
  }
  .setup-row-status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    overflow-wrap: anywhere;
    --mdc-icon-size: 15px;
  }
  .setup-row-ok {
    color: var(--setup-muted);
    font-weight: 500;
  }
  .setup-row-ok ha-icon {
    color: var(--setup-ok-accent);
    flex-shrink: 0;
  }
  .kc-chip.setup-rec-link {
    min-height: 26px;
    padding-block: 4px 2px;
    padding-inline: 9px;
    border-color: var(--setup-warn-accent);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 13%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .kc-chip.setup-rec-link ha-icon {
    color: var(--setup-warn-accent);
  }
  .kc-chip.setup-rec-link:hover:not(:disabled) {
    border-color: color-mix(
      in srgb,
      var(--setup-warn-accent) 85%,
      var(--primary-text-color, #212121)
    );
    background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .kc-chip.setup-rec-link.is-danger {
    border-color: var(--setup-err-accent);
    background: color-mix(in srgb, var(--error-color, #db4437) 12%, var(--kc-surface-card));
  }
  .kc-chip.setup-rec-link.is-danger ha-icon {
    color: var(--setup-err-accent);
  }
  .kc-chip.setup-rec-link.is-danger:hover:not(:disabled) {
    border-color: color-mix(
      in srgb,
      var(--setup-err-accent) 85%,
      var(--primary-text-color, #212121)
    );
    background: color-mix(in srgb, var(--error-color, #db4437) 19%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .tier-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px 12px;
    min-width: 0;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--setup-muted);
    overflow-wrap: break-word;
  }
  .tier-legend-title {
    font-weight: 600;
    color: var(--setup-muted);
  }
  .tier-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--setup-muted);
  }
  .tier-legend-code {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
  }
  .setup-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    gap: 8px 16px;
  }
  /* Match .fg-internal-link block metrics so external & internal footer actions align and clear >= 24px. */
  .setup-ext-link {
    box-sizing: border-box;
    display: inline-block;
    min-height: 24px;
    padding-block: 3px;
    max-width: 100%;
  }
  .setup-where-box {
    margin-top: 12px;
  }
  .kc-chip.setup-where-badge {
    min-width: 22px;
    background: var(--kc-surface-card);
    color: var(--setup-muted);
  }
  .setup-where-body {
    background: var(--kc-surface-card);
  }
  .setup-where-intro-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 9px;
  }
  .setup-where-intro {
    margin: 0 0 9px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--setup-muted);
    overflow-wrap: anywhere;
  }
  .setup-where-intro-row .setup-where-intro {
    flex: 1 1 min(220px, 100%);
    margin: 0;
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
  .kc-chip.is-filter.setup-where-filter-chip {
    --src-accent: var(--primary-color, #03a9f4);
    --src-icon: var(--setup-accent);
    gap: 4px;
    padding-inline: 10px;
    --mdc-icon-size: 13px;
  }
  .kc-chip.is-filter.setup-where-filter-chip ha-icon {
    color: var(--src-icon);
  }
  .kc-chip.is-filter.setup-where-filter-chip:hover:not(.is-active):not([aria-pressed="true"]) {
    border-color: var(--src-icon);
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  /* Out-rank .kc-chip.is-filter.is-active (0,3,0) in tokens.ts so per-source accents take effect. */
  .kc-chip.is-filter.setup-where-filter-chip.is-active,
  .kc-chip.is-filter.setup-where-filter-chip[aria-pressed="true"] {
    border-color: var(--src-icon);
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
  .kc-chip.setup-where-source {
    --src-accent: var(--secondary-text-color, #727272);
    --src-icon: var(--setup-muted);
    border-color: color-mix(in srgb, var(--src-accent) 40%, var(--kc-divider));
    background: color-mix(in srgb, var(--src-accent) 12%, var(--kc-surface-card));
    white-space: nowrap;
    flex-shrink: 0;
  }
  .kc-chip.setup-where-source ha-icon {
    color: var(--src-icon);
  }
  .kc-chip.setup-where-source.src-hub,
  .kc-chip.is-filter.setup-where-filter-chip.src-hub {
    --src-accent: var(--primary-color, #03a9f4);
    --src-icon: var(--setup-accent);
  }
  .kc-chip.setup-where-source.src-live,
  .kc-chip.is-filter.setup-where-filter-chip.src-live {
    --src-accent: var(--success-color, #43a047);
    --src-icon: var(--setup-ok-accent);
  }
  .kc-chip.setup-where-source.src-options,
  .kc-chip.is-filter.setup-where-filter-chip.src-options {
    --src-accent: var(--info-color, #039be5);
    --src-icon: var(--setup-info-accent);
  }
  .kc-chip.setup-where-source.src-reconfigure,
  .kc-chip.is-filter.setup-where-filter-chip.src-reconfigure {
    --src-accent: var(--warning-color, #ffa600);
    --src-icon: var(--setup-warn-accent);
  }
  .kc-chip.setup-where-source.src-subentry,
  .kc-chip.is-filter.setup-where-filter-chip.src-subentry {
    --src-accent: #8b5cf6;
    --src-icon: var(--setup-subentry-accent);
  }
  .kc-chip.setup-where-source.src-dashboard,
  .kc-chip.is-filter.setup-where-filter-chip.src-dashboard {
    --src-accent: var(--secondary-text-color, #727272);
    --src-icon: var(--setup-muted);
  }
  .kc-chip.setup-where-source.src-dashboard {
    border-color: var(--kc-divider);
    background: var(--kc-surface-recessed);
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
    color: var(--setup-accent);
    flex-shrink: 0;
    margin-top: 2px;
  }
  .setup-where-path ha-icon:dir(rtl),
  :host(:dir(rtl)) .setup-where-path ha-icon {
    scale: -1 1;
  }
  .setup-where-meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
    padding-inline-start: 19px;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--setup-muted);
    min-width: 0;
  }
  .setup-where-examples {
    flex: 1 1 min(220px, 100%);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .setup-where-effect {
    font-weight: 500;
    color: var(--setup-muted);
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
    max-width: 100%;
    font-size: var(--kc-font-s);
    color: var(--setup-muted);
    overflow-wrap: anywhere;
    --mdc-icon-size: 18px;
  }
  .setup-where-reset-btn,
  .setup-where-hub-btn {
    flex-shrink: 0;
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
      box-sizing: border-box;
      display: grid;
      grid-template-columns: minmax(0, auto) minmax(0, 1fr) minmax(0, auto);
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
    /* Exclude bottleneck rows so adjacent bottleneck cards keep their bottom border. */
    .setup-table tbody tr:not(.setup-row-bottleneck):has(+ tr.setup-row-bottleneck) {
      border-bottom-color: transparent;
    }
    .setup-table tbody tr.setup-row-bottleneck {
      margin: 5px 0;
      padding: 9px 8px;
      border-radius: var(--kc-radius-m);
      border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 34%, var(--kc-divider));
      border-inline-start: 3px solid var(--setup-warn-accent);
    }
    .setup-table tbody tr.setup-row-bottleneck.is-danger {
      border-color: color-mix(in srgb, var(--error-color, #db4437) 38%, var(--kc-divider));
      border-inline-start-color: var(--setup-err-accent);
    }
    .setup-table td {
      padding: 0;
      border-bottom: none;
      white-space: normal;
      min-width: 0;
    }
    .setup-table td:first-child,
    .setup-table td:last-child {
      padding-inline: 0;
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
      text-align: end;
      gap: 5px 8px;
    }
    .kc-chip.setup-rec-link {
      min-height: 30px;
      padding-block: 5px 3px;
      padding-inline: 10px;
    }
    .setup-where-meta {
      flex-direction: column;
      align-items: flex-start;
      padding-inline-start: 0;
    }
    /* Clear row flex-basis (220px) so column layout never stretches items to 220px tall. */
    .setup-where-examples {
      flex: 0 0 auto;
    }
    .setup-where-effect {
      white-space: normal;
    }
  }
  @container (max-width: 420px) {
    .setup-table tbody tr {
      grid-template-columns: minmax(0, 1fr) minmax(0, auto);
      grid-template-areas:
        "sub tier"
        "imp imp";
    }
    .setup-table td.setup-detail-cell {
      grid-area: auto;
      grid-column: 1 / -1;
    }
    .setup-detail-wrap {
      justify-content: flex-start;
      text-align: start;
    }
    .setup-pill,
    .setup-tier-badge,
    .kc-chip.setup-where-source,
    .kc-chip.setup-rec-link {
      white-space: normal;
      text-align: start;
    }
  }
  @media (pointer: coarse) {
    .kc-chip.setup-rec-link {
      min-height: 36px;
      padding-block: 7px 5px;
      padding-inline: 11px;
    }
    .kc-chip.is-filter.setup-where-filter-chip {
      min-height: 36px;
    }
  }
  @media (forced-colors: active) {
    .setup-callout,
    .setup-table tbody tr.setup-row-bottleneck,
    .setup-table tbody tr.setup-row-bottleneck.is-danger {
      border-inline-start-color: Highlight;
    }
    .setup-tier-dot {
      background: CanvasText;
      border: 1px solid CanvasText;
    }
    .setup-tier-badge.badge-tier-0 .setup-tier-dot,
    .setup-stage-pill.badge-tier-0 .setup-tier-dot,
    .setup-tier-dot.badge-tier-0 {
      background: transparent;
      border: 1.5px solid CanvasText;
    }
    .setup-progress-track {
      border: 1px solid CanvasText;
      background: Canvas;
    }
    .setup-progress-fill {
      background: Highlight;
      forced-color-adjust: none;
    }
    .setup-rec-item.is-highlighted {
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
    .kc-chip.is-filter.setup-where-filter-chip.is-active,
    .kc-chip.is-filter.setup-where-filter-chip[aria-pressed="true"] {
      border-color: Highlight;
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .setup-rec-item,
    .setup-progress-fill {
      transition: none;
    }
  }
`;
