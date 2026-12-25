/**
 * Shell and shared styles for the Kraut Field Guide card (per-tab CSS lives in tabs/styles_*.ts).
 */

import { css } from "lit";

export const FIELD_GUIDE_STYLES = css`
  :host {
    /* WCAG 2.1 AA contrast-safe tokens across HA Light (#fff/#f0f0f0) and Dark (#1c1c1c/#282828). */
    --fg-link: color-mix(in srgb, var(--primary-color, #03a9f4) 52%, var(--primary-text-color));
    --fg-accent: color-mix(in srgb, var(--primary-color, #03a9f4) 68%, var(--primary-text-color));
    --fg-muted: color-mix(in srgb, var(--secondary-text-color) 70%, var(--primary-text-color));
    --fg-info-accent: color-mix(in srgb, var(--info-color, #039be5) 68%, var(--primary-text-color));
    --fg-ok-accent: color-mix(in srgb, var(--success-color, #43a047) 78%, var(--primary-text-color));
    --fg-err-text: color-mix(in srgb, var(--error-color, #db4437) 72%, var(--primary-text-color));
  }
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
    border-bottom-color: var(--fg-accent);
  }
  .tab-btn.active ha-icon {
    color: var(--fg-accent);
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
    height: 440px;
    border-radius: var(--kc-radius-l, 12px);
  }
  /* Unified semantic status pill tones (Calculators status pills, Setup badges & priority tags) */
  .badge {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 4px 9px 2px;
    border-radius: 999px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.2;
  }
  .fg-tone-pill.badge-ok {
    --fg-badge-accent: var(--success-color, #43a047);
    --fg-badge-icon: var(--fg-ok-accent);
  }
  .fg-tone-pill.badge-info {
    --fg-badge-accent: var(--info-color, #039be5);
    --fg-badge-icon: var(--fg-info-accent);
  }
  .fg-tone-pill.badge-warn {
    --fg-badge-accent: var(--warning-color, #ffa600);
    --fg-badge-icon: var(--kc-warn-accent);
  }
  .fg-tone-pill.badge-danger {
    --fg-badge-accent: var(--error-color, #db4437);
    --fg-badge-icon: var(--error-color, #db4437);
  }
  .fg-tone-pill.badge-ok,
  .fg-tone-pill.badge-info,
  .fg-tone-pill.badge-warn,
  .fg-tone-pill.badge-danger {
    background: color-mix(in srgb, var(--fg-badge-accent) 12%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--fg-badge-accent) 42%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .fg-tone-pill.badge-ok ha-icon,
  .fg-tone-pill.badge-info ha-icon,
  .fg-tone-pill.badge-warn ha-icon,
  .fg-tone-pill.badge-danger ha-icon {
    color: var(--fg-badge-icon, var(--fg-badge-accent));
    flex-shrink: 0;
  }
  .fg-tone-pill.badge-soft {
    background: var(--kc-surface-recessed);
    border: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
  }
  .fg-tone-pill.badge-soft ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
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
    color: var(--fg-link);
  }
  .footer-link:hover .fg-ext-icon {
    color: var(--fg-link);
  }
  .fg-footer-sep {
    opacity: 0.5;
  }
`;
