/**
 * Lit Shadow-DOM stylesheet for custom:kraut-control-field-guide-card.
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
  .step-label {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 600;
    color: var(--secondary-text-color);
    margin: 10px 0 6px;
  }
  .pill-row,
  .preset-row,
  .status-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  .pill,
  .mini-btn {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
    border-radius: 10px;
    padding: 8px 12px;
    min-height: 36px;
    font-size: var(--kc-font-m, 0.875rem);
    cursor: pointer;
    text-align: left;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .mini-btn {
    padding: 6px 12px;
    min-height: 34px;
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .pill:hover:not(.active),
  .mini-btn:hover:not(.active) {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
  }
  .pill.active,
  .mini-btn.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    font-weight: 600;
  }
  .result-box,
  .panel-card {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    border-radius: 12px;
    padding: 16px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
  }
  .result-box {
    margin-top: 10px;
  }
  .result-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  .eyebrow {
    font-size: var(--kc-font-s, 0.8125rem);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
  }
  .result-title,
  .panel-title {
    font-size: var(--kc-font-l, 1rem);
    font-weight: 600;
  }
  .panel-title {
    margin-bottom: 10px;
  }
  .result-subhead {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 600;
    margin: 10px 0 4px;
  }
  .result-text {
    margin: 4px 0;
    font-size: var(--kc-font-body, 0.9375rem);
    line-height: 1.5;
  }
  .clean-list {
    margin: 4px 0 8px;
    padding-left: 18px;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
  }
  .clean-list li {
    margin-bottom: 4px;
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
  .diag-footer-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .diag-ask-ai-btn {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .diag-ask-ai-btn:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .hint {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    line-height: 1.45;
  }
  .link-btn {
    display: inline-block;
    color: var(--primary-color, #03a9f4);
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  .link-btn:hover {
    text-decoration: underline;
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
  .badge-accent {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
    color: var(--primary-text-color);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 36%, transparent);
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
  /* Distinct 5-color control-tier progression T0..T4 */
  .badge-tier-0 {
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
  }
  .badge-tier-1 {
    background: rgba(139, 92, 246, 0.18);
    color: color-mix(in srgb, #8b5cf6 52%, var(--primary-text-color));
    border: 1px solid rgba(139, 92, 246, 0.42);
  }
  .badge-tier-2 {
    background: rgba(245, 158, 11, 0.18);
    color: color-mix(in srgb, #d97706 50%, var(--primary-text-color));
    border: 1px solid rgba(245, 158, 11, 0.45);
  }
  .badge-tier-3 {
    background: rgba(14, 165, 233, 0.18);
    color: color-mix(in srgb, #0284c7 50%, var(--primary-text-color));
    border: 1px solid rgba(14, 165, 233, 0.44);
  }
  .badge-tier-4 {
    background: rgba(34, 197, 94, 0.18);
    color: color-mix(in srgb, #16a34a 48%, var(--primary-text-color));
    border: 1px solid rgba(34, 197, 94, 0.42);
  }
  /* Switchable single calculator layout */
  .calc-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .calc-subnav {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .calc-split {
    display: grid;
    grid-template-columns: minmax(260px, 1fr) minmax(300px, 1.35fr);
    gap: 20px;
    align-items: start;
  }
  .calc-controls,
  .calc-visual {
    min-width: 0;
  }
  @container (max-width: 680px) {
    .calc-split {
      grid-template-columns: 1fr;
      gap: 14px;
    }
  }
  .mix-ratio-bar {
    display: flex;
    height: 22px;
    border-radius: 8px;
    overflow: hidden;
    margin: 10px 0 4px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
  }
  .mix-seg-tap {
    background: color-mix(in srgb, #f59e0b 65%, transparent);
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .mix-seg-ro {
    background: color-mix(in srgb, #0ea5e9 65%, transparent);
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .slider-row {
    display: flex;
    justify-content: space-between;
    font-size: var(--kc-font-m, 0.875rem);
    margin-top: 8px;
  }
  input[type="range"] {
    width: 100%;
    min-height: 28px;
    accent-color: var(--primary-color, #03a9f4);
    margin: 4px 0 2px;
    cursor: pointer;
  }
  .metric-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin: 12px 0 8px;
  }
  .metric-tile {
    border-radius: 10px;
    padding: 8px 10px;
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .metric-label {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
  }
  .metric-value {
    font-size: 1.05rem;
    font-weight: 700;
    margin-top: 2px;
  }
  .metric-value small {
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .targets-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 6px;
  }
  .target-live-row {
    margin-top: 4px;
  }
  .live-inline {
    font-size: var(--kc-font-s, 0.8125rem);
    padding: 2px 7px;
  }
  .targets-extra-live {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-top: 10px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .targets-extra-tent {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .targets-extra-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .targets-extra-label {
    color: var(--secondary-text-color);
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
  .search-input {
    width: 100%;
    box-sizing: border-box;
    padding: 9px 12px;
    margin-bottom: 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    color: var(--primary-text-color);
    font-size: var(--kc-font-body, 0.9375rem);
  }
  /* Single-column divider lists for Handbook chapters & Glossary */
  .chapter-list {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .chapter-row,
  .glossary-row {
    padding: 12px 6px;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    transition: background-color 0.12s ease;
  }
  .chapter-row:hover,
  .glossary-row:hover {
    background: color-mix(in srgb, var(--primary-text-color) 4%, transparent);
  }
  .chapter-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-bottom: 6px;
    font-size: var(--kc-font-l, 1rem);
  }
  .chapter-head-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .chapter-points {
    margin: 4px 0 0;
  }
  .glossary-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
  }
  .glossary-row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-bottom: 4px;
  }
  .glossary-row-title {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .glossary-term {
    font-size: var(--kc-font-body, 0.9375rem);
    font-weight: 600;
  }
  .glossary-def {
    margin: 2px 0 0;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
    color: var(--secondary-text-color);
  }
  .glossary-row-link {
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .search-bar-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }
  .search-bar-row .search-input {
    margin-bottom: 0;
    flex: 1;
  }
  .search-count {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .chapter-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 700;
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
    flex-shrink: 0;
  }
  .checklist-box {
    margin-top: 16px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 4%, transparent);
  }
  .deviations-box {
    margin-bottom: 14px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 8%, transparent);
  }
  .deviation-group + .deviation-group {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .deviation-tent {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 700;
    margin-bottom: 4px;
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
  .live-diag-box {
    margin: 6px 0 8px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, transparent);
  }
  .live-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 240px));
    gap: 8px;
  }
  @container (max-width: 480px) {
    .live-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .live-chip {
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.08)));
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .live-chip-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
  }
  .zone-picker-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .zone-svg {
    flex-shrink: 0;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.06));
    padding: 3px;
  }
  .diag-visual-row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    align-items: flex-start;
    margin: 8px 0;
  }
  .symptom-svg-card {
    width: 142px;
    flex-shrink: 0;
    text-align: center;
  }
  .symptom-svg {
    display: block;
    margin: 0 auto;
  }
  .symptom-svg-caption {
    font-size: var(--kc-font-s, 0.8125rem);
    line-height: 1.3;
    color: var(--secondary-text-color);
    margin-top: 4px;
  }
  .ai-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 10px;
  }
  .ai-chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
  }
  .ai-chip {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--ha-card-background, var(--card-background-color, transparent));
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 6px 12px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .ai-chip:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .ai-chip.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    color: var(--primary-color, #03a9f4);
    font-weight: 600;
  }
  .ai-input-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .ai-toolbar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
  }
  .ai-sources-dropdown {
    position: relative;
  }
  .ai-sources-dropdown > summary {
    list-style: none;
  }
  .ai-sources-dropdown > summary::-webkit-details-marker {
    display: none;
  }
  .ai-tool-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--ha-card-background, var(--card-background-color, transparent));
    color: var(--secondary-text-color);
    border-radius: 8px;
    padding: 6px 11px;
    min-height: 34px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    cursor: pointer;
    box-sizing: border-box;
  }
  .ai-tool-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }
  .ai-tool-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ai-sources-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 20;
    min-width: 230px;
    max-width: min(260px, 85cqi);
    box-sizing: border-box;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .ai-sources-menu-title {
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
    margin-bottom: 2px;
  }
  .ai-source-option {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--kc-font-m, 0.875rem);
    color: var(--primary-text-color);
    cursor: pointer;
    padding: 2px 0;
  }
  .ai-file-input {
    display: none;
  }
  .ai-photo-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .ai-photo-thumb {
    position: relative;
    width: 64px;
    height: 64px;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
  }
  .ai-photo-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ai-photo-remove {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    font-size: 0.9rem;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .ai-result-box {
    margin-top: 12px;
    padding: 14px 16px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.06)));
  }
  .ai-md {
    font-size: var(--kc-font-body, 0.9375rem);
    line-height: 1.55;
    color: var(--primary-text-color);
  }
  .ai-md > :first-child {
    margin-top: 0;
  }
  .ai-md > :last-child {
    margin-bottom: 0;
  }
  .ai-md h3,
  .ai-md h4 {
    margin: 12px 0 6px;
    font-size: var(--kc-font-l, 1rem);
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .ai-md h4 {
    font-size: var(--kc-font-body, 0.9375rem);
  }
  .ai-md p {
    margin: 6px 0;
  }
  .ai-md ul,
  .ai-md ol {
    margin: 6px 0;
    padding-left: 20px;
  }
  .ai-md li {
    margin: 3px 0;
  }
  .ai-md code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.85em;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
  }
  .ai-md-code {
    margin: 8px 0;
    padding: 8px 10px;
    border-radius: 6px;
    overflow-x: auto;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
  }
  .ai-md-code code {
    padding: 0;
    background: transparent;
  }
  .ai-md blockquote {
    margin: 8px 0;
    padding: 4px 10px;
    border-left: 3px solid var(--primary-color, #03a9f4);
    color: var(--secondary-text-color);
  }
  .ai-md-table-wrap {
    overflow-x: auto;
    margin: 8px 0;
  }
  .ai-md table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-m, 0.875rem);
  }
  .ai-md th,
  .ai-md td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: normal;
  }
  .ai-md hr {
    border: none;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    margin: 10px 0;
  }
  .ai-md a {
    color: var(--primary-color, #03a9f4);
  }
  .setup-report + .setup-report {
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .setup-detail-cell {
    white-space: normal;
    min-width: 160px;
  }
  .setup-row-muted td:first-child {
    color: var(--secondary-text-color);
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
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
    padding: 8px 0;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .setup-rec-item:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }
  .tier-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-bottom: 12px;
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .tier-legend-title {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .tier-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--primary-text-color);
  }
  .setup-header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  /* Distinct importance colors + uniform 14x14 inline SVG alignment */
  .setup-imp-cell {
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
  }
  .setup-imp-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    line-height: 1.25;
  }
  .imp-icon {
    display: inline-block;
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    vertical-align: middle;
  }
  .imp-core {
    color: var(--primary-color, #03a9f4);
  }
  .imp-high {
    color: var(--warning-color, #d97706);
  }
  .imp-situational {
    color: #0d9488;
  }
  .imp-optional {
    color: var(--secondary-text-color);
  }
  .imp-not-needed {
    color: var(--secondary-text-color);
    opacity: 0.65;
  }
  .setup-row-status {
    display: inline-block;
    margin-left: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .setup-row-ok {
    color: var(--success-color, #2e7d32);
    font-weight: 500;
  }
  .setup-rec-link {
    border: none;
    background: transparent;
    padding: 0;
    margin-left: 6px;
    color: var(--warning-color, #e68a00);
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .chart-box {
    margin: 8px 0 12px;
    padding: 10px 10px 8px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .chart-box-compact {
    margin: 0;
    padding: 8px 10px;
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
    gap: 6px 12px;
    margin-top: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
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
  }
  .chart-swatch-dot {
    border-radius: 999px;
  }
  .chart-swatch-dashed {
    height: 0;
    width: 14px;
    background: transparent;
    border-top: 2px dashed var(--swatch);
    border-radius: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .fg-tab-scroll,
    .tab-btn,
    .tab-btn ha-icon,
    .footer-link,
    .footer-link ha-icon,
    .pill,
    .mini-btn,
    .mix-seg-tap,
    .mix-seg-ro,
    tbody tr,
    .chapter-row,
    .glossary-row,
    .ai-chip {
      transition: none !important;
    }
  }
`;
