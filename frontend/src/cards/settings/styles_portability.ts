/**
 * Hardware wiring overview disclosure, per-growbox JSON export/import drawer,
 * and unconfigured module list styles for `custom:kraut-control-settings-card`.
 */

import { css } from "lit";

export const SETTINGS_PORTABILITY_STYLES = css`
  /* Read-only Hardware Wiring Overview disclosure (borderless M3 tonal surface) */
  .sh-wiring-disclosure {
    margin-top: 4px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    overflow: hidden;
  }

  .sh-wiring-summary {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    min-height: 44px;
    padding: 10px 14px;
    cursor: pointer;
    list-style: none;
    color: var(--primary-text-color);
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-wiring-summary::-webkit-details-marker {
    display: none;
  }

  .sh-wiring-summary:hover {
    background: var(--kc-state-hover);
  }

  .sh-wiring-summary:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }

  .sh-wiring-summary-start {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    --mdc-icon-size: 18px;
  }

  .sh-wiring-summary-start > ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    color: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .sh-wiring-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }

  .sh-wiring-ro-chip {
    background: var(--kc-surface-card);
  }

  .sh-wiring-summary-end {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-inline-start: auto;
    min-width: 0;
  }

  .sh-wiring-counts {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    line-height: 1.25;
  }

  .sh-wiring-chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    --mdc-icon-size: 18px;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
    transition: transform var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-wiring-disclosure[open] .sh-wiring-chevron {
    transform: rotate(180deg);
  }

  .sh-wiring-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 14px 14px;
    border-top: 1px solid var(--kc-divider);
  }

  .sh-wiring-intro-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    min-width: 0;
  }

  .sh-wiring-intro {
    flex: 1 1 200px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.45;
    color: var(--kc-subtle-muted);
    overflow-wrap: break-word;
  }

  .sh-wiring-ambiguous {
    margin-top: 0;
    flex-direction: column;
    align-items: stretch;
  }

  .sh-wiring-ambiguous-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 2px 0 0;
    padding: 0;
    list-style: none;
    min-width: 0;
  }

  .sh-wiring-ambiguous-item {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-card);
    min-width: 0;
  }

  .sh-wiring-ambiguous-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    min-width: 0;
  }

  .sh-wiring-ambiguous-role {
    background: var(--kc-tint-warn);
    color: var(--primary-text-color);
  }

  .sh-wiring-ambiguous-reason {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
    line-height: 1.35;
    overflow-wrap: break-word;
  }

  .sh-wiring-ambiguous-guidance {
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }

  .sh-wiring-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .sh-wiring-section-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--kc-subtle-muted);
    line-height: 1.25;
  }

  .sh-wiring-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
    min-width: 0;
  }

  .sh-wiring-item,
  .sh-wiring-sensor-row {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-card);
    min-width: 0;
  }

  .sh-wiring-sensor-row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
  }

  .sh-wiring-sensor-main {
    display: inline-flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
    flex: 1 1 180px;
  }

  .sh-wiring-metric-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    --mdc-icon-size: 17px;
    color: var(--kc-info-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .sh-wiring-sensor-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .sh-wiring-item-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    min-width: 0;
  }

  .sh-wiring-item-name {
    font-size: var(--kc-font-s);
    font-weight: 500;
    color: var(--primary-text-color);
    line-height: 1.3;
    overflow-wrap: break-word;
  }

  .sh-wiring-entities {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-wiring-entity-chip {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 6px;
    padding: 3px 8px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    max-width: 100%;
    min-width: 0;
  }

  .sh-wiring-entity-role {
    color: var(--kc-subtle-muted);
    font-weight: 500;
  }

  .sh-wiring-entity-id {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: var(--kc-font-xs);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .sh-wiring-entity-note {
    color: var(--kc-primary-ink);
    font-weight: 600;
  }

  .sh-placement-badge {
    flex-shrink: 0;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
  }

  .sh-placement-dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--kc-placement-canopy);
  }

  .sh-placement-dot.is-placement-canopy {
    background: var(--kc-placement-canopy);
  }

  .sh-placement-dot.is-placement-upper {
    background: var(--kc-placement-upper);
  }

  .sh-placement-dot.is-placement-lower {
    background: var(--kc-placement-lower);
  }

  .sh-placement-dot.is-placement-controller_probe {
    background: var(--kc-placement-controller-probe);
  }

  .sh-placement-dot.is-placement-monitor_only {
    background: var(--kc-placement-monitor-only);
  }

  /* Export / Import drawer (0 px when collapsed, borderless M3 tonal surface) */
  .sh-drawer {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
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
    font-weight: 600;
    color: var(--primary-text-color);
    --mdc-icon-size: 16px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .sh-drawer-hint {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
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
    height: auto;
    margin: 0;
    padding: 8px 10px;
    box-sizing: border-box;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    resize: vertical;
  }

  .sh-file-label {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
  }

  .sh-file-label:focus-within {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }

  .sh-diff-table-wrap {
    box-sizing: border-box;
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
    text-align: start;
    padding: 6px 8px;
    border-bottom: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
    vertical-align: middle;
    overflow-wrap: anywhere;
  }

  .sh-diff-table th {
    color: var(--kc-subtle-muted);
    font-weight: 600;
  }

  .sh-diff-next {
    font-weight: 600;
    color: var(--kc-primary-ink);
  }

  .sh-diff-badges {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-inline-start: 6px;
  }

  .sh-invalid-list {
    margin: 4px 0 0;
    padding-inline-start: 18px;
    font-size: var(--kc-font-xs);
    overflow-wrap: anywhere;
  }

  .sh-link-btn {
    gap: 6px;
    min-height: 36px;
    padding-block: 6px;
    padding-inline: 14px;
    border-radius: var(--kc-radius-pill);
    text-decoration: none;
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.2;
    white-space: nowrap;
    max-width: 100%;
    overflow: hidden;
    flex-shrink: 0;
  }

  .sh-link-btn > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-box: normal;
  }

  .kc-btn-secondary.sh-link-btn.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .kc-btn-secondary.sh-link-btn.is-active:hover:not(:disabled) {
    background: var(--kc-active-fill);
  }

  /* Collapsed unconfigured optional modules (aligned flush with rail items) */
  .sh-unconfigured {
    margin-top: 4px;
    border-top: 1px solid var(--kc-divider);
    padding-top: 10px;
  }

  .sh-unconfigured-summary {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 36px;
    border-radius: var(--kc-radius-s);
    cursor: pointer;
    list-style: none;
    padding: 6px 10px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.35;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 17px;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-unconfigured-summary::-webkit-details-marker {
    display: none;
  }

  .sh-unconfigured-summary:hover {
    color: var(--primary-text-color);
    background: var(--kc-state-hover);
  }

  .sh-unconfigured-summary:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }

  .sh-unconfigured-head {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .sh-unconfigured-head ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    flex-shrink: 0;
  }

  .sh-unconfigured-chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    --mdc-icon-size: 16px;
    flex-shrink: 0;
    transition: transform var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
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
    gap: 6px 10px;
    padding: 8px 10px;
    border-top: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-unconfigured-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 160px;
    min-width: 0;
  }

  .sh-unconfigured-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 500;
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
    overflow-wrap: anywhere;
  }

  .sh-unconfigured-title ha-icon {
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .sh-unconfigured-hint {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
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

`;
