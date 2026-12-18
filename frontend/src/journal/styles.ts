/**
 * Styles for `custom:kraut-control-journal-card`.
 */

import { css } from "lit";

export const JOURNAL_CARD_STYLES = css`
  ha-card {
    display: block;
    box-sizing: border-box;
    container-type: inline-size;
    padding: 14px 16px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }
  ha-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
  }
  .jr-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 10px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .jr-title {
    font-size: var(--kc-card-title-size, 1rem);
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }
  .jr-run-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    flex: 1 1 280px;
    min-width: 0;
    max-width: 100%;
  }
  .jr-select {
    flex: 1 1 200px;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 600;
  }
  .jr-actions-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .jr-dl-group {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .jr-chip-btn {
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    border-radius: var(--kc-radius-pill);
    padding: 5px 11px;
    min-height: 34px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
  }
  .jr-chip-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-color, #03a9f4);
  }
  .jr-chip-btn.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-color, #03a9f4);
  }
  .jr-chip-btn.is-primary {
    background: var(--primary-color, #03a9f4);
    border-color: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .jr-chip-btn.is-primary:hover:not(:disabled) {
    color: var(--text-primary-color, #fff);
    filter: brightness(1.06);
  }
  .jr-chip-btn.is-danger {
    color: var(--error-color, #d9534f);
    border-color: color-mix(in srgb, var(--error-color, #d9534f) 45%, transparent);
    background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);
  }
  .jr-chip-btn.is-danger:hover:not(:disabled) {
    background: var(--error-color, #d9534f);
    color: #fff;
  }
  .jr-chip-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .jr-icon-btn {
    border: 1px solid transparent;
    background: transparent;
    color: var(--secondary-text-color);
    border-radius: 50%;
    width: 32px;
    height: 32px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .jr-icon-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }
  .jr-icon-btn.is-danger:hover:not(:disabled) {
    color: var(--error-color, #d9534f);
    background: color-mix(in srgb, var(--error-color, #d9534f) 12%, transparent);
  }
  .jr-icon-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .jr-kpis {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  .jr-kpi {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    border: 1px solid var(--kc-divider);
    font-variant-numeric: tabular-nums;
  }
  .jr-kpi ha-icon {
    --mdc-icon-size: 14px;
  }
  .jr-kpi.is-active-run {
    color: var(--success-color, #2e7d32);
    border-color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, transparent);
    background: color-mix(in srgb, var(--success-color, #2e7d32) 10%, transparent);
  }
  .jr-kpi.is-genetics {
    color: var(--primary-text-color);
    border-color: color-mix(in srgb, #10b981 38%, transparent);
    background: color-mix(in srgb, #10b981 11%, transparent);
  }
  .jr-kpi.is-genetics.is-auto {
    border-color: color-mix(in srgb, #8b5cf6 42%, transparent);
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
  }
  .jr-kpi.is-efficiency {
    color: var(--success-color, #2e7d32);
    border-color: color-mix(in srgb, #22c55e 45%, transparent);
    background: color-mix(in srgb, #22c55e 12%, transparent);
  }
  .jr-meta-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    margin-bottom: 10px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
  }
  .jr-meta-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .jr-meta-item strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .jr-panel {
    padding: 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    margin-bottom: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .jr-panel-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
  }
  .jr-form-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px 12px;
  }
  .jr-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .jr-field label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .jr-input {
    width: 100%;
    box-sizing: border-box;
    min-height: 38px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-s);
  }
  .jr-field-hint {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }
  .jr-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .jr-cat-pill {
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
    border-radius: var(--kc-radius-pill);
    padding: 4px 10px;
    min-height: 30px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .jr-cat-pill.is-selected {
    color: var(--primary-text-color);
    border-color: var(--cat-color, var(--primary-color, #03a9f4));
    background: color-mix(
      in srgb,
      var(--cat-color, var(--primary-color, #03a9f4)) 16%,
      transparent
    );
  }
  .jr-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--cat-color, var(--primary-color, #03a9f4));
    display: inline-block;
    flex-shrink: 0;
  }
  .jr-textarea {
    width: 100%;
    box-sizing: border-box;
    min-height: 62px;
    max-height: 180px;
    resize: vertical;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-s);
    line-height: 1.45;
  }
  .jr-composer-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .jr-photo-opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .jr-form-btns {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
  }
  .jr-guard-note {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    padding: 4px 9px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 12%, transparent);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 40%, transparent);
  }
  .jr-submit-btn {
    border: none;
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
    border-radius: var(--kc-radius-pill);
    padding: 7px 15px;
    min-height: 36px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .jr-submit-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .jr-feedback {
    font-size: var(--kc-font-xs);
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    margin-bottom: 10px;
  }
  .jr-feedback.is-ok {
    color: var(--success-color, #2e7d32);
  }
  .jr-feedback.is-warn {
    color: var(--warning-color, #e65100);
  }
  .jr-feedback.is-error {
    color: var(--error-color, #d9534f);
  }

  /* Two-level interactive Grow Timeline */
  .jr-macro-wrap {
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }
  .jr-macro-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .jr-macro-head-left {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-macro-bar-wrap {
    position: relative;
    padding-bottom: 16px;
  }
  .jr-macro-bar {
    display: flex;
    width: 100%;
    height: 28px;
    border-radius: 8px;
    overflow: hidden;
    background: var(--kc-divider);
    gap: 2px;
  }
  .jr-macro-seg {
    border: none;
    padding: 0 6px;
    height: 100%;
    color: #fff;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 700;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
    transition: filter 0.14s ease, opacity 0.14s ease;
  }
  .jr-macro-seg:hover {
    filter: brightness(1.08);
  }
  .jr-macro-seg.is-dimmed {
    opacity: 0.38;
  }
  .jr-macro-seg.is-selected {
    box-shadow: inset 0 0 0 2px #fff;
  }
  .jr-macro-markers {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 14px;
  }
  .jr-marker-btn {
    position: absolute;
    top: 1px;
    transform: translateX(-50%);
    width: 12px;
    height: 12px;
    padding: 0;
    border-radius: 50%;
    border: 2px solid var(--kc-surface-card);
    background: var(--primary-color, #03a9f4);
    cursor: pointer;
    transition: transform 0.12s ease;
  }
  /* Expand invisible touch/click hit target beyond the 12px dot without enlarging it visually */
  .jr-marker-btn::after {
    content: "";
    position: absolute;
    inset: -8px;
  }
  .jr-marker-btn:hover,
  .jr-marker-btn.is-selected {
    transform: translateX(-50%) scale(1.3);
    z-index: 2;
  }
  .jr-marker-btn.is-photo {
    background: #14b8a6;
  }
  .jr-marker-btn.is-milestone {
    background: #f59e0b;
    width: 14px;
    height: 14px;
    top: 0;
  }
  .jr-macro-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .jr-phase-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
    border-radius: var(--kc-radius-pill);
    padding: 2px 8px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
  }
  .jr-phase-pill.is-selected {
    color: var(--primary-text-color);
    border-color: var(--primary-color, #03a9f4);
  }
  .jr-day-strip {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    padding: 8px 0 2px;
    scrollbar-width: thin;
  }
  .jr-day-chip {
    flex: 0 0 auto;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    border-radius: var(--kc-radius-s);
    padding: 4px 9px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }
  .jr-day-chip:hover {
    border-color: var(--primary-color, #03a9f4);
  }
  .jr-day-chip.is-selected {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-color, #03a9f4);
  }
  .jr-day-dots {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .jr-mini-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    display: inline-block;
  }
  .jr-mini-dot.is-photo {
    background: #14b8a6;
  }
  .jr-mini-dot.is-note {
    background: #03a9f4;
  }
  .jr-mini-dot.is-milestone {
    background: #f59e0b;
  }

  /* Collapsible Monthly Calendar */
  .jr-cal-wrap {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }
  .jr-cal-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
  }
  .jr-cal-grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 4px;
  }
  .jr-cal-wd {
    text-align: center;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    padding: 2px 0;
  }
  .jr-cal-cell {
    min-height: 36px;
    border-radius: var(--kc-radius-s);
    border: 1px solid transparent;
    background: transparent;
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 3px 2px;
    cursor: default;
    font-variant-numeric: tabular-nums;
  }
  .jr-cal-cell.is-in-run {
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    border-color: var(--kc-divider);
  }
  .jr-cal-cell.has-activity {
    cursor: pointer;
    font-weight: 700;
  }
  .jr-cal-cell.has-activity:hover {
    border-color: var(--primary-color, #03a9f4);
  }
  .jr-cal-cell.is-selected {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
    color: var(--primary-color, #03a9f4);
  }

  /* Daily Summary Card */
  .jr-day-summary {
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 40%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .jr-day-summary-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }
  .jr-day-summary-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-day-climate-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .jr-day-climate-grid strong {
    color: var(--primary-text-color);
  }

  /* Gallery & Snapshot strip */
  .jr-gallery-wrap {
    margin-bottom: 12px;
  }
  .jr-subhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .jr-subhead-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-subhead-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .jr-strip {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding-bottom: 4px;
    scrollbar-width: thin;
  }
  .jr-thumb-card {
    flex: 0 0 118px;
    border-radius: 9px;
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    cursor: pointer;
    padding: 0;
    text-align: left;
    color: var(--primary-text-color);
  }
  .jr-thumb-card:hover {
    border-color: var(--primary-color, #03a9f4);
  }
  .jr-thumb-img {
    width: 100%;
    height: 80px;
    object-fit: cover;
    display: block;
    background: rgba(127, 127, 127, 0.15);
  }
  .jr-thumb-placeholder {
    width: 100%;
    height: 80px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    background: rgba(127, 127, 127, 0.12);
  }
  .jr-thumb-meta {
    display: block;
    padding: 4px 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .jr-run-notes {
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    border-left: 3px solid var(--primary-color, #03a9f4);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-s);
    margin-bottom: 10px;
    white-space: pre-wrap;
  }
  .jr-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 8px;
  }
  .jr-filter-pills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }
  .jr-timeline {
    display: flex;
    flex-direction: column;
    gap: 0;
    position: relative;
  }
  .jr-item {
    display: flex;
    gap: 10px;
    padding: 10px 8px 10px 11px;
    border-top: 1px solid var(--kc-divider);
    background: transparent;
    transition: background-color 0.15s ease;
  }
  .jr-item:first-child {
    border-top: none;
  }
  .jr-item:hover {
    background: var(--kc-hover-bg);
  }
  .jr-item.is-phase {
    border-left: 3px solid var(--success-color, #43a047);
  }
  .jr-item.is-journal {
    border-left: 3px solid var(--cat-color, var(--primary-color, #03a9f4));
  }
  .jr-item.is-snapshot {
    border-left: 3px solid #26a69a;
  }
  .jr-item-body {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .jr-item-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }
  .jr-item-right {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .jr-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
  }
  .jr-badge ha-icon {
    --mdc-icon-size: 14px;
  }
  .jr-item-text {
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .jr-climate-line {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .jr-confirm-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);
    border: 1px solid color-mix(in srgb, var(--error-color, #d9534f) 38%, transparent);
    font-size: var(--kc-font-xs);
    color: var(--primary-text-color);
  }
  .jr-confirm-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-inline-photo {
    flex: 0 0 76px;
    width: 76px;
    height: 56px;
    border-radius: 7px;
    overflow: hidden;
    border: 1px solid var(--kc-border-strong);
    padding: 0;
    cursor: pointer;
    background: rgba(127, 127, 127, 0.14);
    align-self: center;
  }
  .jr-inline-photo img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .jr-empty {
    padding: 16px 10px;
    text-align: center;
    font-size: var(--kc-font-s);
    color: var(--secondary-text-color);
  }
  .jr-lightbox-backdrop {
    position: fixed;
    inset: 0;
    z-index: 9999;
    background: rgba(0, 0, 0, 0.82);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  .jr-lightbox-dialog {
    max-width: min(920px, 96vw);
    max-height: 92vh;
    background: var(--kc-surface-card);
    color: var(--primary-text-color, #fff);
    border-radius: var(--kc-radius-l);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
  }
  .jr-lightbox-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .jr-lightbox-head-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-lightbox-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
  }
  .jr-lightbox-sub {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }
  .jr-lightbox-stage {
    background: #000;
    display: flex;
    align-items: center;
    justify-content: center;
    max-height: 70vh;
    overflow: hidden;
  }
  .jr-lightbox-stage img {
    max-width: 100%;
    max-height: 70vh;
    object-fit: contain;
    display: block;
  }
  .jr-lightbox-nav {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 14px;
    gap: 8px;
  }
  .jr-lightbox-confirm {
    padding: 8px 14px;
    border-top: 1px solid var(--kc-divider);
  }
  @media (prefers-reduced-motion: reduce) {
    .jr-chip-btn,
    .jr-icon-btn,
    .jr-macro-seg,
    .jr-marker-btn,
    .jr-item {
      transition: none;
    }
  }
  @container (min-width: 680px) {
    .jr-form-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .jr-thumb-card {
      flex: 0 0 140px;
    }
    .jr-thumb-img,
    .jr-thumb-placeholder {
      height: 92px;
    }
    .jr-inline-photo {
      flex: 0 0 92px;
      width: 92px;
      height: 66px;
    }
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible,
  textarea:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }
`;
