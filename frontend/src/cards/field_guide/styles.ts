/**
 * Shell and shared styles for the Kraut Field Guide card (per-tab CSS lives in tabs/styles_*.ts).
 */

import { css } from "lit";

export const FIELD_GUIDE_STYLES = css`
  ha-card {
    padding: 14px 16px 13px;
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
    margin-bottom: 14px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .fg-tab-scroll {
    bottom: 1px;
    width: 30px;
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
    justify-content: flex-start;
    line-height: var(--kc-lh-normal);
    gap: 4px 8px;
  }
  .fg-footer-links {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .footer-link {
    color: var(--secondary-text-color);
    font-size: inherit;
    font-weight: 500;
    line-height: inherit;
  }
  .footer-link:hover {
    color: var(--primary-color, #03a9f4);
  }
  .footer-link:hover .fg-ext-icon {
    color: var(--primary-color, #03a9f4);
  }
  .fg-footer-sep {
    opacity: 0.5;
  }
`;
