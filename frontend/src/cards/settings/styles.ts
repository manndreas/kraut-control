/**
 * Home Assistant-native styles for `custom:kraut-control-settings-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`: HA CSS tokens, divider lists (no box-in-box soup),
 * WCAG 2.1 AA Light/Dark contrast, `@container` responsive mobile stacking, and 360px zero-overflow.
 */

import { css } from "lit";

export const SETTINGS_CARD_STYLES = css`
  ha-card {
    container-type: inline-size;
    container-name: kc-settings;
    overflow: visible;
  }

  .sh-wrap {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .sh-header-main {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .sh-skel-rows {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .sh-skel-h-lg {
    height: 22px;
    width: 72%;
  }

  .sh-skel-h-md {
    height: 16px;
    width: 100%;
  }

  .sh-skel-h-sm {
    height: 14px;
    width: 52%;
  }

  .sh-header-sub {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.35;
    margin-top: 2px;
  }

  .sh-header-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .sh-admin-notice {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    --mdc-icon-size: 24px;
  }

  .sh-admin-notice ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .sh-admin-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: 1.3;
    margin-bottom: 3px;
  }

  .sh-admin-body {
    font-size: var(--kc-font-s);
    color: var(--secondary-text-color);
    line-height: 1.45;
  }

  /* Toolbar: tier/growbox pills + search + filter chips */
  .sh-toolbar {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-tier-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .sh-tier-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 5px 11px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    max-width: 100%;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    --mdc-icon-size: 15px;
  }

  .sh-tier-btn:hover {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }

  .sh-tier-btn.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, var(--kc-surface-card));
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }

  .sh-tier-btn ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }

  .sh-tier-btn.is-active ha-icon {
    color: var(--primary-color, #03a9f4);
  }

  .sh-tier-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sh-tier-count {
    font-variant-numeric: tabular-nums;
    padding: 1px 6px;
    border-radius: var(--kc-radius-pill);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 18%, transparent);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
  }

  .sh-search-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .sh-search-wrap {
    position: relative;
    flex: 1 1 240px;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .sh-search-icon {
    position: absolute;
    left: 11px;
    color: var(--secondary-text-color);
    pointer-events: none;
    --mdc-icon-size: 18px;
  }

  .sh-search-input {
    width: 100%;
    padding-left: 36px;
    padding-right: 12px;
  }

  .sh-search-input.has-clear {
    padding-right: 38px;
  }

  .sh-search-clear {
    position: absolute;
    right: 6px;
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 16px;
  }

  .sh-search-clear:hover {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  .sh-count-pill {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }

  .sh-filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .sh-filter-chip {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 30px;
    padding: 4px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: transparent;
    color: var(--secondary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    --mdc-icon-size: 14px;
  }

  .sh-filter-chip:hover {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }

  .sh-filter-chip.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 15%, var(--kc-surface-card));
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }

  /* Tier & Group sections */
  .sh-tier-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .sh-tier-section + .sh-tier-section {
    margin-top: 6px;
    padding-top: 14px;
    border-top: 2px solid var(--kc-divider);
  }

  .sh-tier-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    min-width: 0;
  }

  .sh-tier-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--kc-font-l);
    font-weight: 700;
    color: var(--primary-text-color);
    --mdc-icon-size: 20px;
    min-width: 0;
  }

  .sh-tier-title ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }

  .sh-tier-meta {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .sh-group {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .sh-group + .sh-group {
    margin-top: 4px;
  }

  .sh-group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    padding: 6px 0;
    border-bottom: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-group-title-wrap {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    --mdc-icon-size: 17px;
  }

  .sh-group-title-wrap ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }

  .sh-group-breadcrumb {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--secondary-text-color);
  }

  .sh-group-title {
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    color: var(--primary-text-color);
    line-height: 1.3;
  }

  .sh-subblock-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 0 4px;
    font-size: var(--kc-font-xs);
    font-weight: 700;
    letter-spacing: 0.02em;
    color: var(--secondary-text-color);
    --mdc-icon-size: 14px;
  }

  /* Setting row anatomy */
  .sh-row {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
    align-items: center;
    gap: 8px 16px;
    padding: 10px 0;
    border-bottom: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-row:last-child {
    border-bottom: none;
  }

  .sh-row.is-modified {
    padding-left: 8px;
    border-left: 3px solid var(--primary-color, #03a9f4);
  }

  .sh-row-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .sh-row-label-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px 6px;
    min-width: 0;
  }

  .sh-row-label {
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .sh-badge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.4;
    white-space: nowrap;
    flex-shrink: 0;
    --mdc-icon-size: 12px;
  }

  .sh-badge.is-modified {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 42%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.is-expert {
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    color: var(--secondary-text-color);
  }

  .sh-badge.is-reload {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 14%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 40%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.is-mid-run {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 12%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 36%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.src-live_control {
    background: color-mix(in srgb, var(--success-color, #43a047) 14%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--success-color, #43a047) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.src-options {
    background: color-mix(in srgb, var(--info-color, #039be5) 13%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--info-color, #039be5) 36%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.src-reconfigure {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 14%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.src-subentry {
    background: color-mix(in srgb, #8b5cf6 14%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, #8b5cf6 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-row-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.35;
    min-width: 0;
  }

  .sh-menu-path {
    overflow-wrap: anywhere;
  }

  .sh-hint {
    display: inline-flex;
    align-items: flex-start;
    gap: 5px;
    margin-top: 2px;
    padding: 4px 8px;
    border-radius: var(--kc-radius-s);
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--primary-text-color);
    --mdc-icon-size: 14px;
    max-width: 100%;
    box-sizing: border-box;
    overflow-wrap: anywhere;
  }

  .sh-hint ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
  }

  .sh-hint.is-warn {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 14%, var(--kc-surface-card));
    border-left: 3px solid var(--warning-color, #ffa600);
  }

  .sh-hint.is-warn ha-icon {
    color: var(--warning-color, #ffa600);
  }

  .sh-hint.is-ok {
    background: color-mix(in srgb, var(--success-color, #43a047) 12%, var(--kc-surface-card));
    border-left: 3px solid var(--success-color, #43a047);
  }

  .sh-hint.is-ok ha-icon {
    color: var(--success-color, #43a047);
  }

  .sh-hint.is-info {
    background: color-mix(in srgb, var(--info-color, #039be5) 11%, var(--kc-surface-card));
    border-left: 3px solid var(--info-color, #039be5);
  }

  .sh-hint.is-info ha-icon {
    color: var(--info-color, #039be5);
  }

  /* Avoid parallel 3px left accent bars when a modified row also renders an effective hint. */
  .sh-row.is-modified .sh-hint {
    border: 1px solid var(--kc-divider);
  }

  .sh-row.is-modified .sh-hint.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 42%, var(--kc-divider));
  }

  .sh-row.is-modified .sh-hint.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 40%, var(--kc-divider));
  }

  .sh-row.is-modified .sh-hint.is-info {
    border-color: color-mix(in srgb, var(--info-color, #039be5) 38%, var(--kc-divider));
  }

  /* Right column: value + inline control or deep link */
  .sh-row-control {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .sh-value-stack {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
    text-align: right;
  }

  .sh-value-text {
    font-size: var(--kc-font-m);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .sh-default-text {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }

  /* Inline number stepper */
  .sh-num-ctrl {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
  }

  .sh-step-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 36px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font: inherit;
    font-size: 16px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    transition: border-color 0.14s ease, background-color 0.14s ease;
  }

  .sh-step-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }

  .sh-step-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .sh-num-input {
    width: 72px;
    min-height: 36px;
    height: 36px;
    padding: 0 6px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }

  .sh-unit-label {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    white-space: nowrap;
  }

  /* Inline toggle switch */
  .sh-switch-btn {
    appearance: none;
    position: relative;
    display: inline-flex;
    align-items: center;
    width: 46px;
    height: 26px;
    padding: 3px;
    border-radius: 999px;
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-subtle);
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.16s ease, border-color 0.16s ease;
  }

  .sh-switch-btn.is-on {
    background: var(--primary-color, #03a9f4);
    border-color: var(--primary-color, #03a9f4);
  }

  .sh-switch-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .sh-switch-thumb {
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: var(--ha-card-background, #fff);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
    transform: translateX(0);
    transition: transform 0.16s ease;
  }

  .sh-switch-btn.is-on .sh-switch-thumb {
    transform: translateX(20px);
  }

  .sh-select {
    max-width: 210px;
    min-height: 36px;
    height: 36px;
    font-size: var(--kc-font-s);
  }

  .sh-time-input {
    width: 112px;
    min-height: 36px;
    height: 36px;
    padding: 0 8px;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }

  .sh-icon-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 17px;
  }

  .sh-icon-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }

  .sh-icon-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  /* Inline confirmation bar for mid-run-risky or reloading changes */
  .sh-confirm-bar {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-top: 6px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-s);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 48%, var(--kc-divider));
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, var(--kc-surface-card));
    min-width: 0;
  }

  .sh-confirm-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 200px;
    min-width: 0;
  }

  .sh-confirm-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .sh-confirm-note {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .sh-confirm-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
  }

  /* Export / Import drawer (0 px when collapsed) */
  .sh-tier-right {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .sh-drawer {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    min-width: 0;
  }

  .sh-drawer-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .sh-drawer-block + .sh-drawer-block {
    padding-top: 12px;
    border-top: 1px solid var(--kc-divider);
  }

  .sh-drawer-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 700;
    color: var(--primary-text-color);
    --mdc-icon-size: 16px;
  }

  .sh-drawer-hint {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .sh-drawer-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .sh-import-textarea {
    width: 100%;
    min-height: 92px;
    padding: 8px 10px;
    box-sizing: border-box;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    line-height: 1.4;
    resize: vertical;
  }

  .sh-file-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
  }

  .sh-file-input {
    display: none;
  }

  .sh-diff-table-wrap {
    width: 100%;
    overflow-x: auto;
    min-width: 0;
  }

  .sh-diff-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-xs);
  }

  .sh-diff-table th,
  .sh-diff-table td {
    text-align: left;
    padding: 6px 8px;
    border-bottom: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
    vertical-align: middle;
    overflow-wrap: anywhere;
  }

  .sh-diff-table th {
    color: var(--secondary-text-color);
    font-weight: 600;
  }

  .sh-diff-next {
    font-weight: 600;
    color: var(--primary-color, #03a9f4);
  }

  .sh-diff-badges {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-left: 6px;
  }

  .sh-invalid-list {
    margin: 4px 0 0;
    padding-left: 18px;
    font-size: var(--kc-font-xs);
  }

  .sh-link-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 32px;
    padding: 4px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    text-decoration: none;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    --mdc-icon-size: 14px;
    transition: border-color 0.14s ease, background-color 0.14s ease;
  }

  .sh-link-btn:hover {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }

  /* Collapsed unconfigured optional modules */
  .sh-unconfigured {
    margin-top: 6px;
    border-top: 1px solid var(--kc-divider);
    padding-top: 8px;
  }

  .sh-unconfigured-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    list-style: none;
    padding: 6px 4px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--secondary-text-color);
    --mdc-icon-size: 17px;
  }

  .sh-unconfigured-summary::-webkit-details-marker {
    display: none;
  }

  .sh-unconfigured-summary:hover {
    color: var(--primary-text-color);
  }

  .sh-unconfigured-head {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  .sh-unconfigured-chevron {
    transition: transform 0.16s ease;
  }

  .sh-unconfigured[open] .sh-unconfigured-chevron {
    transform: rotate(180deg);
  }

  .sh-unconfigured-list {
    display: flex;
    flex-direction: column;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }

  .sh-unconfigured-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding: 8px 4px;
    border-top: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-unconfigured-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 200px;
    min-width: 0;
  }

  .sh-unconfigured-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    --mdc-icon-size: 16px;
  }

  .sh-unconfigured-title ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }

  .sh-unconfigured-hint {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .sh-empty-wrap {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 20px 12px;
    text-align: center;
  }

  /* Narrow / 360px mobile stacking — zero horizontal overflow */
  @container kc-settings (max-width: 620px) {
    .sh-row {
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
    }

    .sh-row-control {
      justify-content: flex-start;
    }

    .sh-value-stack {
      align-items: flex-start;
      text-align: left;
    }

    .sh-select {
      max-width: 100%;
      width: 100%;
    }

    .sh-time-input {
      width: 100%;
      max-width: 140px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .sh-tier-btn,
    .sh-filter-chip,
    .sh-step-btn,
    .sh-switch-btn,
    .sh-switch-thumb,
    .sh-link-btn,
    .sh-unconfigured-chevron {
      transition: none;
    }
  }
`;
