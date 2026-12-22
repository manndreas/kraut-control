/**
 * Styles for `custom:kraut-control-journal-card`.
 *
 * Built on shared HA-native primitives from `frontend/src/styles/tokens.ts`
 * (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`, `KC_BUTTON_STYLES`, `KC_SEGMENTED_STYLES`,
 * `KC_SELECT_STYLES`, `KC_INPUT_STYLES`, `KC_DIVIDER_LIST_STYLES`, `KC_ALERT_STYLES`).
 */

import { css } from "lit";

export const JOURNAL_CARD_STYLES = css`
  ha-card {
    container-name: jr-card;
    padding: 14px 16px 13px;
  }

  ha-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
  }

  .jr-spin {
    animation: jr-spin 0.9s linear infinite;
  }

  @keyframes jr-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Layer 1: Clean Run Selector & Compact Primary Action Bar */
  .jr-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }

  .jr-select {
    flex: 1 1 240px;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 600;
  }

  .jr-toolbar-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: nowrap;
    margin-left: auto;
  }

  .jr-toolbar-actions .kc-btn-tonal {
    min-height: 40px;
    height: 40px;
    padding: 0 14px;
    white-space: nowrap;
  }

  .jr-toolbar-actions .kc-icon-btn {
    width: 40px;
    height: 40px;
  }

  .jr-toolbar-actions .kc-icon-btn.is-active,
  .jr-view-controls .kc-icon-btn.is-active {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 52%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, transparent);
    color: var(--primary-color, #03a9f4);
  }

  .jr-snap-wrap {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .jr-snap-wrap kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: 0px;
  }

  /* Layer 2: Unified Run Overview (Flat Info Strip + Sleek Phase Progress Bar) */
  .jr-run-summary {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-bottom: 11px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .jr-run-identity {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    font-size: var(--kc-font-s);
    line-height: 1.4;
    color: var(--secondary-text-color);
  }

  .jr-status-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--secondary-text-color);
    flex-shrink: 0;
  }

  .jr-status-dot.is-active {
    background: var(--success-color, #43a047);
  }

  .jr-meta-inline {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .jr-meta-inline strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .jr-meta-inline ha-icon {
    --mdc-icon-size: 14px;
    opacity: 0.78;
  }

  .jr-genetics-inline ha-icon {
    color: #10b981;
    opacity: 1;
  }

  .jr-genetics-inline.is-auto ha-icon {
    color: #8b5cf6;
    opacity: 1;
  }

  .jr-run-facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 14px;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--secondary-text-color);
  }

  .jr-fact {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .jr-fact ha-icon {
    --mdc-icon-size: 14px;
    opacity: 0.78;
  }

  .jr-fact.is-efficiency {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-fact.is-efficiency ha-icon {
    color: var(--success-color, #43a047);
    opacity: 1;
  }

  /* Sleek Pill-Segmented Phase Progress Bar inside Run Overview */
  .jr-phase-progress {
    margin-top: 6px;
  }

  .jr-macro-bar {
    display: flex;
    align-items: center;
    width: 100%;
    height: 10px;
    gap: 3px;
  }

  .jr-macro-seg {
    position: relative;
    border: none;
    padding: 0;
    height: 10px;
    border-radius: var(--kc-radius-pill);
    cursor: pointer;
    transition: filter 0.14s ease, opacity 0.14s ease, transform 0.14s ease;
  }

  /* Expand vertical touch/click hit area to >= 26px without thickening the sleek bar */
  .jr-macro-seg::after {
    content: "";
    position: absolute;
    inset: -8px 0;
  }

  .jr-macro-seg:hover {
    filter: brightness(1.08);
    transform: scaleY(1.18);
  }

  .jr-macro-seg.is-dimmed {
    opacity: 0.28;
  }

  .jr-macro-seg.is-selected {
    transform: scaleY(1.25);
    box-shadow: 0 0 0 2px var(--kc-surface-card), 0 0 0 3.5px var(--primary-color, #03a9f4);
    z-index: 1;
  }

  .jr-macro-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
    margin-top: 7px;
    margin-left: -6px;
  }

  .jr-phase-legend-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--primary-text-color);
    border-radius: var(--kc-radius-s);
    padding: 3px 6px;
    min-height: 28px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
  }

  .jr-phase-legend-btn:hover {
    background: var(--kc-hover-bg);
  }

  .jr-phase-legend-btn.is-dimmed {
    opacity: 0.5;
  }

  .jr-phase-legend-btn.is-selected {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
    font-weight: 600;
  }

  .jr-phase-legend-dur {
    color: var(--secondary-text-color);
  }

  .jr-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--cat-color, var(--primary-color, #03a9f4));
    display: inline-block;
    flex-shrink: 0;
  }

  /* Collapsible Utility Panels (Composer, Edit Run, Export Drawer) */
  .jr-panel {
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    margin-bottom: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .jr-panel .kc-input,
  .jr-panel .kc-textarea,
  .jr-panel .kc-select {
    background-color: var(--kc-surface-card);
  }

  .jr-inline-edit {
    margin-top: 6px;
    margin-bottom: 4px;
  }

  .jr-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .jr-panel-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
    min-width: 0;
  }

  .jr-panel-title ha-icon {
    --mdc-icon-size: 18px;
    color: var(--primary-color, #03a9f4);
  }

  .jr-panel-sub {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--secondary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jr-panel-close {
    width: 32px;
    height: 32px;
    border: none;
    background: transparent;
    color: var(--secondary-text-color);
  }

  .jr-form-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 10px 12px;
  }

  .jr-field {
    display: flex;
    flex-direction: column;
  }

  .jr-full-select {
    width: 100%;
  }

  .jr-field-hint {
    margin-top: 4px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }

  .jr-backdate-box {
    padding-top: 2px;
  }

  .jr-backdate-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 4px;
  }

  .jr-backdate-head .kc-field-label {
    margin-bottom: 0;
  }

  .jr-link-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-color, #03a9f4);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    --mdc-icon-size: 14px;
  }

  .jr-link-btn:hover {
    background: var(--kc-hover-bg);
  }

  /* AI Grow Check journal entries (#32) */
  .jr-trichome-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
  }

  .jr-trichome-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .jr-trichome-err {
    font-size: var(--kc-font-xs);
    color: var(--error-color, #e53935);
    font-weight: 500;
  }

  .jr-trichome-readout {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 4px 0 6px;
  }

  .jr-trichome-bar {
    display: flex;
    width: 100%;
    max-width: 240px;
    height: 7px;
    border-radius: var(--kc-radius-pill);
    overflow: hidden;
    background: var(--kc-surface-subtle);
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    gap: 1px;
  }

  .jr-tri-seg.is-clear {
    background: #94a3b8;
  }

  .jr-tri-seg.is-cloudy {
    background: color-mix(in srgb, #e2e8f0 75%, var(--primary-text-color));
  }

  .jr-tri-seg.is-amber {
    background: #d97706;
  }

  .jr-trichome-summary {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  /* AI Grow Check journal entries */
  .jr-ai-badge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, #7e57c2 40%, var(--kc-divider));
    background: color-mix(in srgb, #7e57c2 12%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    --mdc-icon-size: 12px;
  }

  .jr-ai-badge ha-icon {
    color: #7e57c2;
  }

  .jr-ai-body-wrap {
    margin-top: 6px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }

  .jr-ai-body-toggle {
    padding: 2px 6px;
    margin-left: -6px;
  }

  .jr-ai-body-md {
    width: 100%;
    box-sizing: border-box;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-s);
    line-height: 1.5;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }

  .jr-ai-body-md > :first-child {
    margin-top: 0;
  }

  .jr-ai-body-md > :last-child {
    margin-bottom: 0;
  }

  .jr-ai-body-md h3,
  .jr-ai-body-md h4 {
    margin: 10px 0 4px;
    font-size: var(--kc-font-m);
    font-weight: 600;
  }

  .jr-ai-body-md ul,
  .jr-ai-body-md ol {
    margin: 4px 0;
    padding-left: 18px;
  }

  .jr-ai-body-md blockquote {
    margin: 6px 0;
    padding: 6px 10px;
    border-left: 3px solid #7e57c2;
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
  }

  .jr-ai-body-md a {
    color: var(--primary-color, #03a9f4);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  .jr-ai-body-md code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.875em;
    padding: 1px 4px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--primary-text-color) 7%, transparent);
  }

  .jr-ai-body-md .ai-md-code {
    margin: 6px 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
    overflow-x: auto;
    max-width: 100%;
    font-size: var(--kc-font-xs);
    line-height: 1.45;
  }

  .jr-ai-body-md .ai-md-code code {
    padding: 0;
    background: none;
  }

  .jr-ai-body-md .ai-md-table-wrap {
    overflow-x: auto;
    margin: 6px 0;
  }

  .jr-ai-body-md table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-xs);
  }

  .jr-ai-body-md th,
  .jr-ai-body-md td {
    padding: 4px 8px;
    border-bottom: 1px solid var(--kc-divider);
    text-align: left;
  }

  .jr-ai-provenance {
    margin-top: 6px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .jr-ai-provenance summary {
    cursor: pointer;
    font-weight: 500;
    user-select: none;
  }

  .jr-ai-prov-list {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 10px;
    margin: 4px 0 0;
    padding: 6px 8px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }

  .jr-ai-prov-list dt {
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  .jr-ai-prov-list dd {
    margin: 0;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .jr-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .jr-cat-pill {
    appearance: none;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
    border-radius: var(--kc-radius-pill);
    padding: 4px 10px;
    min-height: 31px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    --mdc-icon-size: 15px;
    transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
  }

  .jr-cat-pill ha-icon {
    color: var(--cat-color, var(--primary-color, #03a9f4));
  }

  .jr-cat-pill:hover {
    color: var(--primary-text-color);
    border-color: color-mix(in srgb, var(--cat-color, var(--primary-color, #03a9f4)) 55%, transparent);
  }

  .jr-cat-pill.is-selected {
    color: var(--primary-text-color);
    border-color: var(--cat-color, var(--primary-color, #03a9f4));
    background: color-mix(
      in srgb,
      var(--cat-color, var(--primary-color, #03a9f4)) 15%,
      var(--kc-surface-card)
    );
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

  .jr-photo-opts .kc-btn-secondary.is-active {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 55%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, transparent);
    color: var(--primary-text-color);
  }

  .jr-photo-opts .kc-btn-secondary.is-active ha-icon {
    color: var(--primary-color, #03a9f4);
  }

  .jr-form-btns {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }

  .jr-guard-note {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--primary-text-color);
    padding: 5px 10px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 11%, transparent);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 38%, transparent);
    border-left: 3px solid var(--warning-color, #ff9800);
  }

  .jr-guard-note ha-icon {
    color: var(--warning-color, #ff9800);
    --mdc-icon-size: 16px;
  }

  /* Export Drawer */
  .jr-export-toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    cursor: pointer;
    user-select: none;
  }

  .jr-export-toggle input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--primary-color, #03a9f4);
    cursor: pointer;
    flex-shrink: 0;
  }

  .jr-export-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .jr-export-scope {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .jr-export-scope-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  .jr-export-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .jr-export-actions .kc-btn-tonal,
  .jr-export-actions .kc-btn-secondary {
    min-height: 36px;
    height: 36px;
    padding: 0 13px;
  }

  .jr-zip-wrap,
  .jr-timelapse-wrap {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .jr-zip-wrap kc-tooltip,
  .jr-timelapse-wrap kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: 0px;
  }

  /* Feedback Alert & Closing Notes (alert body uses KC_ALERT_STYLES .kc-alert-body) */
  .jr-feedback {
    margin-top: 0;
    margin-bottom: 12px;
  }

  .jr-run-notes {
    padding: 8px 12px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    border-left: 3px solid var(--primary-color, #03a9f4);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    margin-bottom: 12px;
    white-space: pre-wrap;
  }

  /* Layer 3: Unified View Tabs, Calendar/Search/Sort Controls & Drawers */
  .jr-view-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }

  .jr-tabs {
    flex-wrap: nowrap;
  }

  .jr-tabs .kc-seg-btn {
    gap: 7px;
    white-space: nowrap;
  }

  .jr-tab-count {
    font-weight: 500;
    opacity: 0.65;
  }

  .jr-view-controls {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
  }

  .jr-toggle-icon {
    position: relative;
  }

  .jr-active-dot {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--primary-color, #03a9f4);
    box-shadow: 0 0 0 1.5px var(--kc-surface-card);
  }

  .jr-sort-btn {
    min-height: 36px;
    height: 36px;
    white-space: nowrap;
  }

  /* Collapsible Monthly Calendar Drawer */
  .jr-cal-wrap {
    margin-bottom: 10px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }

  .jr-cal-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }

  .jr-cal-month-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-cal-nav-btn {
    width: 34px;
    height: 34px;
    background: var(--kc-surface-card);
  }

  .jr-cal-grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 4px;
  }

  .jr-cal-wd {
    text-align: center;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    padding: 2px 0 4px;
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
    transition: border-color 0.14s ease, background-color 0.14s ease;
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
    background: var(--kc-hover-bg);
  }

  .jr-cal-cell.is-selected {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, var(--kc-surface-card));
    color: var(--primary-text-color);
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
    flex-shrink: 0;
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

  .jr-cal-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .jr-cal-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  /* Collapsible Search & Category Filter Bar */
  .jr-search-bar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 10px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }

  .jr-search-bar .kc-input {
    background-color: var(--kc-surface-card);
    padding-left: 36px;
    padding-right: 36px;
  }

  .jr-search-input-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .jr-search-icon {
    position: absolute;
    left: 11px;
    color: var(--secondary-text-color);
    pointer-events: none;
    --mdc-icon-size: 18px;
  }

  .jr-search-clear {
    position: absolute;
    right: 4px;
    width: 32px;
    height: 32px;
    border: none;
    background: transparent;
    color: var(--secondary-text-color);
  }

  /* Unified Active Filters Strip */
  .jr-active-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 10px;
  }

  .jr-filter-chip {
    min-height: 30px;
    padding: 4px 10px;
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 11%, transparent);
    color: var(--primary-text-color);
  }

  .jr-filter-chip ha-icon {
    --mdc-icon-size: 14px;
    color: var(--secondary-text-color);
  }

  /* Selected Day Summary Callout */
  .jr-day-summary {
    margin-bottom: 10px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-s);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 36%, transparent);
    border-left: 3px solid var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, var(--kc-surface-card));
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .jr-day-summary-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }

  .jr-day-summary-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .jr-day-summary-title ha-icon {
    color: var(--primary-color, #03a9f4);
  }

  .jr-clear-chip {
    min-height: 28px;
    padding: 3px 10px;
  }

  .jr-day-climate-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .jr-day-climate-grid strong {
    color: var(--primary-text-color);
  }

  /* Dedicated Responsive Photo Grid Gallery (Photos Tab) */
  .jr-gallery-wrap {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .jr-gallery-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }

  .jr-gallery-count {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  .jr-photo-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .jr-photo-card {
    appearance: none;
    display: flex;
    flex-direction: column;
    border-radius: var(--kc-radius-m);
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    cursor: pointer;
    padding: 0;
    text-align: left;
    color: var(--primary-text-color);
    font-family: inherit;
    transition: border-color 0.15s ease, transform 0.15s ease;
  }

  .jr-photo-card:hover {
    border-color: var(--primary-color, #03a9f4);
  }

  .jr-photo-media {
    display: block;
    width: 100%;
    aspect-ratio: 4 / 3;
    overflow: hidden;
    background: rgba(127, 127, 127, 0.14);
  }

  .jr-photo-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: transform 0.2s ease;
  }

  .jr-photo-card:hover .jr-photo-img {
    transform: scale(1.03);
  }

  .jr-thumb-placeholder {
    width: 100%;
    height: 100%;
    min-height: 92px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    background: rgba(127, 127, 127, 0.12);
    --mdc-icon-size: 24px;
  }

  .jr-photo-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 7px 9px 8px;
  }

  .jr-photo-title {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--primary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .jr-photo-climate {
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }

  /* Timeline Feed Rows (Flat HA-native Divider List, Consistent Left Date & Full-Height Photo) */
  .jr-timeline {
    display: flex;
    flex-direction: column;
  }

  .jr-item {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 10px 6px;
    margin: 0 -6px;
  }

  .jr-item.is-phase {
    align-items: center;
    padding: 8px 6px;
  }

  .jr-item.is-snapshot {
    align-items: center;
  }

  .jr-item-icon {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: color-mix(in srgb, var(--item-accent, var(--primary-color, #03a9f4)) 14%, transparent);
    color: var(--item-accent, var(--primary-color, #03a9f4));
    --mdc-icon-size: 18px;
  }

  .jr-phase-icon {
    width: 28px;
    height: 28px;
    margin: 0 4px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: color-mix(in srgb, var(--item-accent, #10b981) 14%, transparent);
    color: var(--item-accent, #10b981);
    --mdc-icon-size: 15px;
  }

  .jr-item-body {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .jr-item-meta {
    display: block;
    font-size: var(--kc-font-s);
    line-height: 1.38;
  }

  .jr-item.is-phase .jr-item-meta {
    font-size: var(--kc-font-xs);
  }

  .jr-item-title {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-item-sub {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .jr-item-text {
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .jr-item-footer {
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    color: var(--secondary-text-color);
  }

  .jr-item-actions {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    width: 30px;
    flex-shrink: 0;
    align-self: center;
  }

  .jr-row-icon-btn {
    width: 30px;
    height: 30px;
    border-color: transparent;
    background: transparent;
    color: var(--secondary-text-color);
    opacity: 0.55;
    --mdc-icon-size: 16px;
    transition: opacity 0.14s ease, border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
  }

  .jr-item:hover .jr-row-icon-btn,
  .jr-item:focus-within .jr-row-icon-btn,
  .jr-row-icon-btn:hover,
  .jr-row-icon-btn:focus-visible {
    opacity: 1;
  }

  @media (hover: none) {
    .jr-row-icon-btn {
      opacity: 0.85;
    }
  }

  .kc-confirm-bar.jr-confirm-bar {
    gap: 8px;
    margin-top: 6px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 38%, transparent);
    font-size: var(--kc-font-xs);
  }

  .jr-inline-photo {
    appearance: none;
    flex: 0 0 84px;
    width: 84px;
    height: 62px;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    padding: 0;
    cursor: pointer;
    background: rgba(127, 127, 127, 0.14);
    color: var(--secondary-text-color);
    align-self: center;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: border-color 0.14s ease;
  }

  .jr-inline-photo:hover {
    border-color: var(--primary-color, #03a9f4);
  }

  .jr-inline-photo img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  /* Progressive "Load more" Pagination Footer */
  .jr-pagination {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  .jr-pagination-info {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .jr-pagination-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  /* Resilient Empty / Skeleton States */
  .jr-empty-block {
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px 12px;
    text-align: center;
  }

  .jr-empty-block > ha-icon {
    --mdc-icon-size: 28px;
    opacity: 0.65;
  }

  .jr-empty-block > span {
    max-width: 360px;
  }

  .jr-skel-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .jr-skel-rows {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 6px;
  }

  .jr-skel-entry {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  /* Full-Screen Lightbox Dialog */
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
    padding: 10px 14px;
    gap: 8px;
  }

  .jr-lightbox-confirm {
    padding: 8px 14px;
    border-top: 1px solid var(--kc-divider);
  }

  /* Multi-camera tabs, star filter, photo metadata badges & multi-photo composer (#24, #27) */
  .jr-camera-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }

  .jr-cam-tab {
    min-height: 30px;
    padding: 4px 10px;
    font-size: var(--kc-font-xs);
    gap: 5px;
    max-width: 100%;
  }

  .jr-gallery-head-left {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .jr-star-filter-btn.is-active ha-icon,
  .jr-toggle-icon.is-starred ha-icon,
  .jr-lb-icon-btn.is-starred ha-icon {
    color: var(--warning-color, #f59e0b);
  }

  .jr-photo-media {
    position: relative;
  }

  .jr-photo-badges {
    position: absolute;
    top: 6px;
    right: 6px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    pointer-events: none;
  }

  .jr-photo-badge {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.7);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 14px;
  }

  .jr-photo-badge.is-star {
    color: #fbbf24;
  }

  .jr-photo-badge.is-excluded {
    color: rgba(255, 255, 255, 0.85);
  }

  .jr-photo-cam-label {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jr-photo-caption {
    font-size: var(--kc-font-xs);
    color: var(--primary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jr-cam-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.4;
    margin-left: 6px;
    vertical-align: middle;
  }

  .jr-inline-star {
    color: var(--warning-color, #f59e0b);
    --mdc-icon-size: 15px;
    margin-left: 4px;
    vertical-align: -2px;
  }

  .jr-inline-excluded {
    color: var(--secondary-text-color);
    --mdc-icon-size: 14px;
    margin-left: 4px;
    vertical-align: -2px;
    opacity: 0.8;
  }

  .jr-inline-photos {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    max-width: 196px;
    align-self: center;
    justify-content: flex-end;
    flex-shrink: 0;
  }

  .jr-inline-photo.is-multi {
    flex: 0 0 58px;
    width: 58px;
    height: 44px;
  }

  .jr-picked-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .jr-picked-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    padding: 3px 6px 3px 4px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    font-size: var(--kc-font-xs);
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }

  .jr-picked-thumb {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    object-fit: cover;
    flex-shrink: 0;
  }

  .jr-picked-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 160px;
  }

  .jr-picked-remove {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--secondary-text-color);
    width: 20px;
    height: 20px;
    padding: 0;
    border-radius: 999px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 14px;
  }

  .jr-picked-remove:hover {
    background: rgba(127, 127, 127, 0.18);
    color: var(--primary-text-color);
  }

  .jr-photo-picker {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
  }

  .jr-photo-picker-hint {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .jr-photo-picker-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
    gap: 6px;
    max-height: 184px;
    overflow-y: auto;
  }

  .jr-picker-tile {
    appearance: none;
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 3px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    cursor: pointer;
    text-align: left;
    min-width: 0;
  }

  .jr-picker-tile.is-selected {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, var(--kc-surface-card));
  }

  .jr-picker-tile:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .jr-picker-media {
    position: relative;
    width: 100%;
    aspect-ratio: 4 / 3;
    border-radius: 4px;
    overflow: hidden;
    background: rgba(127, 127, 127, 0.14);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .jr-picker-media img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .jr-picker-check {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: var(--primary-color, #03a9f4);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 12px;
  }

  .jr-picker-caption {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jr-picker-more {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 4px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .jr-lightbox-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px 16px;
    text-align: center;
    color: var(--primary-text-color);
    --mdc-icon-size: 28px;
  }

  .jr-inline-error {
    margin-bottom: 10px;
  }

  .jr-lightbox-title-wrap {
    min-width: 0;
  }

  .jr-lightbox-head-actions {
    flex-wrap: wrap;
  }

  .jr-lb-icon-btn {
    width: 34px;
    height: 34px;
  }

  .jr-lb-note-btn {
    min-height: 34px;
    padding: 4px 10px;
    font-size: var(--kc-font-xs);
  }

  .jr-lightbox-caption-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-top: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }

  .jr-lb-caption-input {
    flex: 1 1 auto;
    min-width: 0;
  }

  /* Container-Query Responsive Breakpoints */
  @container jr-card (max-width: 520px) {
    .jr-inline-photos {
      max-width: 126px;
    }
    .jr-inline-photo.is-multi {
      flex: 0 0 54px;
      width: 54px;
      height: 40px;
    }
    .jr-lightbox-caption-bar {
      flex-wrap: wrap;
    }
    .jr-lightbox-caption-bar button {
      width: 100%;
    }
    .jr-select {
      flex: 1 0 100%;
    }
    .jr-toolbar-actions {
      width: 100%;
      margin-left: 0;
    }
    .jr-new-entry-btn {
      flex: 1 1 auto;
    }
    .jr-tabs {
      flex: 1 0 100%;
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .jr-tabs .kc-seg-btn {
      padding: 4px 5px;
      gap: 5px;
    }
    .jr-view-controls {
      width: 100%;
      margin-left: 0;
      justify-content: flex-end;
    }
    .jr-export-actions {
      width: 100%;
      display: grid;
      grid-template-columns: 1.25fr 1fr 1fr;
    }
    .jr-export-actions > button {
      width: 100%;
    }
  }

  @container jr-card (max-width: 480px) {
    .jr-item:not(.is-phase):not(.is-editing) {
      display: grid;
      grid-template-columns: 36px minmax(0, 1fr) auto;
      column-gap: 10px;
      row-gap: 2px;
      align-items: start;
    }
    .jr-item:not(.is-phase):not(.is-editing) .jr-item-icon {
      grid-column: 1;
      grid-row: 1;
    }
    .jr-item:not(.is-phase):not(.is-editing) .jr-item-body {
      grid-column: 2;
      grid-row: 1;
    }
    .jr-item:not(.is-phase):not(.is-editing):not(:has(> .jr-inline-photo)) .jr-item-body {
      grid-column: 2 / -1;
    }
    .jr-item:not(.is-phase):not(.is-editing) > .jr-inline-photo {
      grid-column: 3;
      grid-row: 1;
      width: 72px;
      height: 54px;
      align-self: center;
    }
    .jr-item:not(.is-phase):not(.is-editing) > .jr-inline-photos {
      grid-column: 2 / -1;
      grid-row: 2;
      max-width: none;
      justify-content: flex-start;
      margin-top: 4px;
    }
    .jr-item:not(.is-phase):not(.is-editing) .jr-item-actions {
      grid-column: 2 / -1;
      grid-row: 2;
      flex-direction: row;
      justify-content: flex-end;
      width: auto;
      gap: 4px;
    }
    .jr-item:not(.is-phase):not(.is-editing):has(> .jr-inline-photos) .jr-item-actions {
      grid-row: 3;
    }
  }

  @container jr-card (min-width: 560px) {
    .jr-form-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .jr-photo-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @container jr-card (min-width: 760px) {
    .jr-photo-grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .jr-inline-photo {
      flex: 0 0 92px;
      width: 92px;
      height: 66px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .jr-spin {
      animation: none;
    }
    .jr-cat-pill,
    .jr-macro-seg,
    .jr-phase-legend-btn,
    .jr-cal-cell,
    .jr-photo-card,
    .jr-photo-img,
    .jr-inline-photo,
    .jr-row-icon-btn {
      transition: none;
    }
  }
`;
