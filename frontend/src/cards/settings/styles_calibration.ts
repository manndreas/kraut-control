/**
 * Sensor calibration section and inline salt-test helper styles for
 * `custom:kraut-control-settings-card`.
 */

import { css } from "lit";

export const SETTINGS_CALIBRATION_STYLES = css`
  /* Sensor Calibration Section (Sensors & Placement) */
  .sh-cal-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-cal-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    min-width: 0;
  }

  .sh-cal-head-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: 1 1 220px;
    min-width: 0;
  }

  .sh-cal-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    --mdc-icon-size: 18px;
  }

  .sh-cal-title ha-icon {
    color: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .sh-cal-subtitle {
    margin: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .sh-cal-bounds-summary {
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--kc-subtle-muted);
  }

  .sh-cal-salt-toggle {
    min-height: 36px;
    padding-inline: 12px;
    flex-shrink: 0;
  }

  .sh-cal-salt-toggle.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color);
  }

  .sh-cal-salt-panel {
    padding: 14px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-recessed);
    min-width: 0;
  }

  .sh-cal-list {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .sh-cal-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px 14px;
    padding: 10px 0;
    min-width: 0;
  }

  .sh-cal-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .sh-cal-name-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .sh-cal-metric-icon {
    color: var(--kc-primary-accent);
    flex-shrink: 0;
    --mdc-icon-size: 16px;
  }

  .sh-cal-name-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    background: transparent;
    border: none;
    padding: 0;
    margin: 0;
    font: inherit;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    text-align: start;
    cursor: pointer;
    border-radius: var(--kc-radius-s);
    min-width: 0;
  }

  .sh-cal-name-btn:hover {
    color: var(--kc-primary-ink);
  }

  .sh-cal-name-btn:hover .kc-drill-icon {
    color: var(--kc-primary-accent);
  }

  .sh-cal-name {
    overflow-wrap: anywhere;
  }

  .sh-cal-scope-chip > span {
    text-box: normal;
  }

  .sh-cal-meta-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
    min-width: 0;
  }

  .sh-cal-reading {
    color: var(--primary-text-color);
    font-weight: 500;
    white-space: nowrap;
  }

  .sh-cal-arrow {
    color: var(--kc-subtle-muted);
    margin-inline: 2px;
  }

  .sh-cal-meta-sep {
    opacity: 0.6;
  }

  .sh-cal-date {
    color: var(--kc-subtle-muted);
    white-space: nowrap;
  }

  .sh-cal-date.is-muted {
    opacity: 0.85;
  }

  .sh-cal-due-chip,
  .sh-cal-verified-chip,
  .sh-cal-fault-chip {
    --mdc-icon-size: 13px;
  }

  .sh-cal-implausible-wrap {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .sh-cal-tip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }

  .sh-cal-implausible-note {
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .sh-cal-search-block {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .sh-cal-shared-note {
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .sh-cal-controls {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
  }

  .sh-cal-input-group {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .sh-cal-input {
    width: 82px;
    min-height: 36px;
    height: 36px;
    box-sizing: border-box;
    text-align: end;
    font-variant-numeric: tabular-nums;
  }

  .sh-cal-input[aria-invalid="true"] {
    border-color: var(--kc-error-accent);
  }

  .sh-cal-unit {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
    min-width: 18px;
  }

  .sh-cal-save-btn,
  .sh-cal-clear-btn {
    min-height: 34px;
    padding-inline: 10px;
    font-size: var(--kc-font-xs);
  }

  .sh-cal-err {
    font-size: var(--kc-font-xs);
    color: var(--kc-error-accent);
    line-height: 1.3;
  }

`;
