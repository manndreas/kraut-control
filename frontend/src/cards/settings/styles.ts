/**
 * Home Assistant-native styles for `custom:kraut-control-settings-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`: HA CSS tokens, calm Master-Detail
 * workspace (`@container kc-settings`), nested detail container queries
 * (`@container kc-settings-detail`), calm 400/500 typography hierarchy,
 * strict horizontal/vertical alignment grid, WCAG 2.1 AA Light/Dark contrast,
 * RTL completeness, and 360px zero-overflow.
 */

import { css } from "lit";

export const SETTINGS_CARD_STYLES = css`
  :host {
    /* Define container on :host so @container kc-settings can adjust ha-card padding itself. */
    container-type: inline-size;
    container-name: kc-settings;
    /* Settings-local semantic mixes (primary & muted mixes live in KC_TOKENS). */
    --sh-info-icon: color-mix(
      in srgb,
      var(--info-color, #039be5) 68%,
      var(--primary-text-color, #212121)
    );
    --sh-ok-icon: color-mix(
      in srgb,
      var(--success-color, #43a047) 72%,
      var(--primary-text-color, #212121)
    );
    --sh-switch-on-bg: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 74%,
      var(--primary-text-color, #212121)
    );
  }

  ha-card {
    container-type: normal;
    overflow: visible;
    padding: 18px 20px;
  }

  .sh-wrap {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }

  /* Header & compact top actions */
  .sh-card-header {
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 0;
    padding-bottom: 12px;
  }

  .sh-header-main {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .sh-header-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-compact-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    min-width: 0;
  }

  .sh-scope-select {
    min-height: 36px;
    height: 36px;
    margin: 0;
    padding-inline: 14px 34px;
    background-position: right 11px center;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.2;
    max-width: 240px;
    min-width: 0;
  }

  .sh-scope-select:dir(rtl),
  :host(:dir(rtl)) .sh-scope-select {
    background-position: left 11px center;
  }

  /* Skeleton loading chrome */
  .sh-skel-rows {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .sh-skel-toolbar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .sh-skel-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--kc-divider);
  }

  .sh-skel-row:last-child {
    border-bottom: none;
  }

  .sh-skel-row-left {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1 1 auto;
    min-width: 0;
  }

  .sh-skel-ctrl {
    width: 112px;
    height: 36px;
    flex-shrink: 0;
  }

  .sh-skel-h-lg {
    height: 36px;
    width: 100%;
  }

  .sh-skel-h-md {
    height: 16px;
    width: 62%;
  }

  .sh-skel-h-sm {
    height: 12px;
    width: 44%;
  }

  /* Admin-only notice */
  .sh-admin-notice {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    --mdc-icon-size: 24px;
  }

  .sh-admin-notice ha-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .sh-admin-notice > div {
    min-width: 0;
  }

  .sh-admin-title {
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: 1.3;
    margin-bottom: 3px;
    overflow-wrap: anywhere;
  }

  .sh-admin-body {
    font-size: var(--kc-font-s);
    font-weight: 400;
    color: var(--kc-text-muted);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  /* Global search & opt-in Expert toggle bar */
  .sh-toolbar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-search-row {
    display: flex;
    align-items: center;
    gap: 8px 10px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .sh-search-wrap {
    position: relative;
    flex: 1 1 220px;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .sh-search-icon {
    position: absolute;
    inset-inline-start: 11px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--kc-text-muted);
    pointer-events: none;
    --mdc-icon-size: 17px;
  }

  .sh-search-input {
    width: 100%;
    min-height: 36px;
    height: 36px;
    margin: 0;
    border-radius: var(--kc-radius-m);
    padding-block: 0;
    padding-inline-start: 35px;
    padding-inline-end: 12px;
    font-size: var(--kc-font-s);
    font-weight: 400;
  }

  /* Suppress WebKit/Chromium native clear glyph so only .sh-search-clear renders. */
  .sh-search-input::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }

  .sh-search-input.has-clear {
    padding-inline-end: 36px;
  }

  .sh-search-clear {
    position: absolute;
    inset-inline-end: 4px;
    box-sizing: border-box;
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--kc-text-muted);
    font: inherit;
    cursor: pointer;
    --mdc-icon-size: 16px;
  }

  .sh-search-clear:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  /* Match .kc-chip.is-filter / .is-active specificity so padding-inline, min-height, and AA border take effect. */
  .kc-chip.sh-expert-toggle {
    min-height: 36px;
    padding-inline: 14px;
    border-radius: var(--kc-radius-pill);
    background: transparent;
    font-size: var(--kc-font-s);
    font-weight: 500;
    gap: 6px;
    --mdc-icon-size: 15px;
  }

  .kc-chip.sh-expert-toggle.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    border-color: var(--kc-primary-icon);
    color: var(--primary-text-color);
    font-weight: 500;
  }

  .sh-count-pill {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted);
    line-height: 1.2;
    padding-inline-start: 2px;
    white-space: nowrap;
  }

  /* Tier-1 Active Limits Banner (0 px when absent) */
  .kc-alert.sh-limits-banner {
    margin-top: 0;
    padding: 10px 14px;
    border-inline-start-color: var(--kc-warn-accent);
  }

  .sh-limits-body {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
  }

  .sh-limits-content {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .sh-limits-heading {
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .sh-limits-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .sh-limit-jump {
    min-height: 28px;
    cursor: pointer;
    font-weight: 500;
    gap: 4px;
    max-width: 100%;
    text-align: start;
    overflow-wrap: anywhere;
  }

  /* Master-Detail Workspace (Desktop >= 740px) */
  .sh-workspace {
    display: grid;
    grid-template-columns: 276px minmax(0, 1fr);
    gap: 16px 20px;
    align-items: start;
    min-width: 0;
  }

  .sh-rail {
    box-sizing: border-box;
    position: sticky;
    top: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-inline-end: 20px;
    border-inline-end: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-rail-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .sh-rail-section-label {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--kc-text-muted);
    padding: 14px 10px 4px;
    line-height: 1.2;
  }

  .sh-rail-section-label:first-child {
    padding-top: 2px;
  }

  .sh-rail-item,
  .sh-rail-jump {
    box-sizing: border-box;
    appearance: none;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 36px;
    margin: 0;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid transparent;
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-s);
    font-weight: 400;
    line-height: 1.3;
    text-align: start;
    cursor: pointer;
    --mdc-icon-size: 17px;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }

  .sh-rail-item ha-icon,
  .sh-rail-jump ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    color: var(--kc-text-muted);
    flex-shrink: 0;
  }

  .sh-rail-item:hover:not(:disabled),
  .sh-rail-jump:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .sh-rail-item.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 13%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 36%, var(--kc-divider));
    font-weight: 500;
  }

  .sh-rail-item.is-active ha-icon {
    color: var(--kc-primary-icon);
  }

  .sh-rail-item.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .sh-rail-label {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sh-rail-count {
    flex-shrink: 0;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    padding-inline: 6px;
  }

  .sh-rail-related {
    padding-top: 8px;
    border-top: 1px solid var(--kc-divider);
  }

  /* Mobile category selector (hidden on desktop >= 740px) */
  .sh-mobile-nav {
    display: none;
    min-width: 0;
  }

  .sh-mobile-nav-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .sh-mobile-cat-select {
    flex: 1 1 200px;
    min-width: 0;
    width: 100%;
    min-height: 36px;
    height: 36px;
    margin: 0;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-s);
    font-weight: 500;
  }

  .sh-mobile-unconfigured {
    display: none;
  }

  /* Detail Pane (nested container context for responsive pairs & rows) */
  .sh-detail {
    container-type: inline-size;
    container-name: kc-settings-detail;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .sh-single-pane,
  .sh-search-results,
  .sh-detail-groups {
    container-type: inline-size;
    container-name: kc-settings-detail;
    display: flex;
    flex-direction: column;
    gap: 24px;
    min-width: 0;
  }

  .sh-context-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    padding: 0 0 2px;
    min-height: 28px;
    min-width: 0;
  }

  .sh-context-scope {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-text-muted);
    line-height: 1.25;
    --mdc-icon-size: 15px;
    min-width: 0;
  }

  .sh-context-scope ha-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }

  .sh-context-chips {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .sh-context-chips .kc-chip {
    font-weight: 400;
  }

  .sh-context-nav-btn {
    min-height: 28px;
    margin-inline-start: auto;
    padding-inline: 10px;
    padding-block: 5px 3px;
    font-size: var(--kc-font-xs);
    gap: 4px;
    text-align: start;
    overflow-wrap: anywhere;
    --mdc-icon-size: 14px;
  }

  .sh-context-nav-btn .kc-drill-icon {
    --mdc-icon-size: 14px;
    color: var(--kc-primary-icon);
  }

  /* Topic Group rhythm: flush with row left/right edges, no heavy shaded bar */
  .sh-group {
    display: flex;
    flex-direction: column;
    gap: 0;
    min-width: 0;
  }

  .sh-group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    padding: 2px 0 10px;
    border-bottom: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-group-title-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    --mdc-icon-size: 18px;
  }

  .sh-group-title-wrap ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }

  .sh-group-title-stack {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .sh-group-breadcrumb {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-text-muted);
    line-height: 1.2;
    overflow-wrap: anywhere;
  }

  .sh-group-title {
    font-size: var(--kc-font-subhead);
    font-weight: 500;
    color: var(--primary-text-color);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .sh-group-head-right {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .sh-group-head-right .kc-chip {
    font-weight: 400;
  }

  .sh-group-head-right .sh-link-btn,
  .sh-hardware-head .sh-link-btn,
  .sh-unconfigured-item .sh-link-btn {
    min-height: 32px;
    padding-block: 6px 4px;
    padding-inline: 10px;
    font-size: var(--kc-font-xs);
    --mdc-icon-size: 14px;
  }

  .sh-expert-only-empty {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-m);
    border: 1px dashed var(--kc-divider);
    font-size: var(--kc-font-s);
    font-weight: 400;
    color: var(--kc-text-muted);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .sh-subblocks-wrap {
    margin-top: 4px;
  }

  .sh-subblock-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 14px 0 6px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--kc-text-muted);
    --mdc-icon-size: 15px;
  }

  /* Collapsed inactive contextual blocks (Manual targets, Leaf-temp offsets, Phase offsets) */
  .sh-inactive-block {
    margin-top: 12px;
    border: 1px solid var(--kc-divider);
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-recessed);
    overflow: visible;
  }

  .sh-inactive-summary {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 44px;
    padding: 10px 14px;
    border-radius: var(--kc-radius-m);
    cursor: pointer;
    list-style: none;
    color: var(--primary-text-color);
  }

  .sh-inactive-summary::-webkit-details-marker {
    display: none;
  }

  .sh-inactive-summary:hover {
    background: var(--kc-hover-bg);
  }

  .sh-inactive-summary:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }

  .sh-inactive-head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .sh-inactive-chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    --mdc-icon-size: 17px;
    color: var(--kc-text-muted);
    flex-shrink: 0;
    transition: transform 0.16s ease;
  }

  .sh-inactive-block[open] .sh-inactive-chevron {
    transform: rotate(90deg);
  }

  /* 2-layer baseline wrapper so title & reason share one crisp baseline beside the centered chevron. */
  .sh-inactive-text {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 10px;
    min-width: 0;
  }

  .sh-inactive-title {
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.3;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .sh-inactive-reason {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1.3;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }

  .sh-inactive-body {
    padding: 0 14px 2px;
    border-top: 1px solid var(--kc-divider);
  }

  /* Compact Hardware & Integration sub-block inside mixed groups */
  .sh-hardware-block {
    margin-top: 12px;
    padding-top: 14px;
    border-top: 1px solid var(--kc-divider);
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .sh-hardware-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    padding-bottom: 4px;
  }

  .sh-hardware-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--kc-text-muted);
    --mdc-icon-size: 15px;
  }

  /* Setting row anatomy: gutter ::before indicator prevents horizontal jump when modified/limited without indenting rows. */
  .sh-row {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(276px, auto);
    align-items: start;
    gap: 10px 20px;
    padding: 14px 0;
    border-bottom: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-row::before {
    content: "";
    position: absolute;
    inset-block: 10px;
    inset-inline-start: -10px;
    width: 3px;
    border-radius: 2px;
    background: transparent;
    pointer-events: none;
  }

  .sh-row:last-child {
    border-bottom: none;
  }

  .sh-row.is-hardware {
    padding: 12px 0;
  }

  .sh-row.is-modified::before {
    background: var(--kc-primary-icon);
  }

  .sh-row.is-limited::before {
    background: var(--kc-warn-accent);
  }

  .sh-row.is-highlighted,
  .sh-pair-slot.is-highlighted {
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 11%, transparent);
    transition: background-color 0.25s ease;
  }

  .sh-row.is-highlighted::before {
    background: var(--kc-primary-icon);
  }

  .sh-row-info {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .sh-row-label-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    min-width: 0;
  }

  .sh-row-label-line kc-tooltip,
  .sh-pair-slot-head kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }

  .sh-row-label {
    font-size: var(--kc-font-m);
    font-weight: 500;
    color: var(--primary-text-color);
    line-height: 1.38;
    overflow-wrap: anywhere;
  }

  .sh-row-desc {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-text-muted);
    line-height: 1.45;
    max-width: 68ch;
    overflow-wrap: anywhere;
  }

  .sh-badge {
    gap: 3px;
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
    --mdc-icon-size: 12px;
  }

  .sh-badge.is-modified {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 40%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.is-limit {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 16%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 46%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.is-expert {
    background: var(--kc-surface-recessed);
    border: 1px solid var(--kc-divider);
    color: var(--kc-text-muted);
  }

  .sh-badge.is-reload {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 13%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .sh-badge.is-mid-run {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 34%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  /* Calm inline note for passive info hints (no heavy blue callout box) */
  .sh-note-info {
    display: inline-flex;
    align-items: flex-start;
    gap: 5px;
    margin-top: 3px;
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1.4;
    color: var(--kc-text-muted);
    --mdc-icon-size: 14px;
    overflow-wrap: anywhere;
  }

  .sh-note-info ha-icon {
    color: var(--sh-info-icon);
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* Accent callout reserved for active warnings/limits and active schedules/recipes */
  .sh-hint {
    display: inline-flex;
    align-items: flex-start;
    gap: 6px;
    margin-top: 4px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1.4;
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
    background: color-mix(in srgb, var(--warning-color, #ffa600) 13%, var(--kc-surface-card));
    border-inline-start: 3px solid var(--kc-warn-accent);
  }

  .sh-hint.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .sh-hint.is-ok {
    background: color-mix(in srgb, var(--success-color, #43a047) 11%, var(--kc-surface-card));
    border-inline-start: 3px solid var(--sh-ok-icon);
  }

  .sh-hint.is-ok ha-icon {
    color: var(--sh-ok-icon);
  }

  .sh-hint.is-info {
    background: color-mix(in srgb, var(--info-color, #039be5) 10%, var(--kc-surface-card));
    border-inline-start: 3px solid var(--sh-info-icon);
  }

  .sh-hint.is-info ha-icon {
    color: var(--sh-info-icon);
  }

  /* Avoid parallel 3px vertical accent bars when a modified/limited/highlighted row also shows a hint. */
  .sh-row.is-modified .sh-hint,
  .sh-row.is-limited .sh-hint,
  .sh-row.is-highlighted .sh-hint,
  .sh-pair-row.is-modified .sh-hint,
  .sh-pair-row.is-limited .sh-hint {
    border: 1px solid var(--kc-divider);
  }

  .sh-row.is-modified .sh-hint.is-warn,
  .sh-row.is-limited .sh-hint.is-warn,
  .sh-row.is-highlighted .sh-hint.is-warn,
  .sh-pair-row.is-modified .sh-hint.is-warn,
  .sh-pair-row.is-limited .sh-hint.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 42%, var(--kc-divider));
  }

  .sh-row.is-modified .sh-hint.is-ok,
  .sh-row.is-limited .sh-hint.is-ok,
  .sh-row.is-highlighted .sh-hint.is-ok,
  .sh-pair-row.is-modified .sh-hint.is-ok,
  .sh-pair-row.is-limited .sh-hint.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 40%, var(--kc-divider));
  }

  .sh-row.is-modified .sh-hint.is-info,
  .sh-row.is-limited .sh-hint.is-info,
  .sh-row.is-highlighted .sh-hint.is-info,
  .sh-pair-row.is-modified .sh-hint.is-info,
  .sh-pair-row.is-limited .sh-hint.is-info {
    border-color: color-mix(in srgb, var(--info-color, #039be5) 40%, var(--kc-divider));
  }

  /* Paired Min/Max & Start/End range row */
  .sh-pair-row {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 0;
    border-bottom: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-pair-row::before {
    content: "";
    position: absolute;
    inset-block: 10px;
    inset-inline-start: -10px;
    width: 3px;
    border-radius: 2px;
    background: transparent;
    pointer-events: none;
  }

  .sh-pair-row:last-child {
    border-bottom: none;
  }

  .sh-pair-row.is-modified::before {
    background: var(--kc-primary-icon);
  }

  .sh-pair-row.is-limited::before {
    background: var(--kc-warn-accent);
  }

  .sh-pair-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
    min-width: 0;
  }

  .sh-pair-summary {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }

  .sh-pair-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 14px;
    min-width: 0;
  }

  .sh-pair-slot {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    min-width: 0;
  }

  .sh-pair-slot.is-modified {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 40%, var(--kc-divider));
  }

  .sh-pair-slot.is-limited {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 48%, var(--kc-divider));
  }

  .sh-pair-slot-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    min-width: 0;
  }

  .sh-pair-slot-label {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }

  .sh-pair-slot-desc {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-text-muted);
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .sh-pair-slot-ctrl {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 2px;
    min-width: 0;
  }

  .sh-pair-slot .sh-ctrl-col {
    align-items: flex-start;
  }

  .sh-pair-slot .sh-unit-label {
    min-width: auto;
  }

  /* Right column: unified 36px vertical axis + aligned unit + modified default caption */
  .sh-row-control {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    min-height: 36px;
    padding-top: 1px;
    min-width: 0;
  }

  .sh-ctrl-col {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-ctrl-line {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    min-height: 36px;
    max-width: 100%;
  }

  /* Place Reset on the free side of right-aligned controls so steppers/switches never shift under the cursor. */
  .sh-reset-btn {
    order: -1;
  }

  .sh-pair-slot .sh-ctrl-line {
    justify-content: flex-start;
  }

  .sh-pair-slot .sh-reset-btn {
    order: 0;
  }

  .sh-value-stack {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
    text-align: end;
  }

  .sh-value-text {
    font-size: var(--kc-font-s);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .sh-default-text {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-text-muted);
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  /* Clickable compact Hardware & Integration row value link */
  .sh-hw-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    margin-inline-end: -8px;
    border-radius: var(--kc-radius-s);
    color: var(--primary-text-color);
    text-decoration: none;
    text-align: end;
    max-width: 100%;
    min-height: 32px;
    box-sizing: border-box;
    transition: background-color 0.14s ease, color 0.14s ease;
  }

  .sh-hw-link:hover {
    background: var(--kc-hover-bg);
    color: var(--kc-primary-text);
  }

  .sh-hw-val-wrap {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
  }

  /* Inline number stepper with uniform 36px height and clean unit alignment */
  .sh-num-ctrl {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
  }

  .sh-step-btn {
    box-sizing: border-box;
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 36px;
    margin: 0;
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-input);
    color: var(--primary-text-color);
    font: inherit;
    font-size: 17px;
    font-weight: 400;
    line-height: 1;
    cursor: pointer;
    flex-shrink: 0;
    transition: border-color 0.14s ease, background-color 0.14s ease;
  }

  .sh-step-btn:hover:not(:disabled) {
    border-color: var(--kc-primary-icon);
    background: var(--kc-hover-bg);
  }

  .sh-step-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .sh-num-input {
    width: 68px;
    min-height: 36px;
    height: 36px;
    margin: 0;
    padding: 0 6px;
    border-radius: var(--kc-radius-m);
    text-align: center;
    font-size: var(--kc-font-s);
    font-variant-numeric: tabular-nums;
    font-weight: 400;
  }

  .sh-unit-label {
    min-width: 28px;
    padding-inline-start: 4px;
    text-align: start;
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1;
    color: var(--kc-text-muted);
    white-space: nowrap;
  }

  /* Inline toggle switch (M3-native AA non-text contrast >= 3.0:1 in Light & Dark) */
  .sh-mixed-value {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted);
  }

  .sh-switch-btn {
    box-sizing: border-box;
    appearance: none;
    position: relative;
    display: inline-flex;
    align-items: center;
    width: 46px;
    height: 26px;
    margin: 0;
    padding: 3px;
    border-radius: 999px;
    border: 1.5px solid var(--kc-text-muted);
    background: var(--kc-surface-recessed);
    font: inherit;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.16s ease, border-color 0.16s ease;
  }

  .sh-switch-btn.is-on {
    background: var(--sh-switch-on-bg);
    border-color: var(--sh-switch-on-bg);
  }

  .sh-switch-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .sh-switch-thumb {
    width: 17px;
    height: 17px;
    border-radius: 999px;
    background: var(--kc-text-muted);
    transform: translateX(0);
    transition: transform 0.16s ease, background-color 0.16s ease;
  }

  .sh-switch-btn.is-on .sh-switch-thumb {
    background: var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
    transform: translateX(20px);
  }

  .sh-switch-btn.is-on:dir(rtl) .sh-switch-thumb,
  :host(:dir(rtl)) .sh-switch-btn.is-on .sh-switch-thumb {
    transform: translateX(-20px);
  }

  .sh-inactive-chevron:dir(rtl),
  :host(:dir(rtl)) .sh-inactive-chevron {
    transform: rotate(180deg);
  }

  .sh-inactive-block[open]:dir(rtl) .sh-inactive-chevron,
  :host(:dir(rtl)) .sh-inactive-block[open] .sh-inactive-chevron {
    transform: rotate(90deg);
  }

  .sh-select {
    max-width: 210px;
    min-height: 36px;
    height: 36px;
    margin: 0;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-s);
    font-weight: 400;
  }

  .sh-time-input {
    width: 112px;
    min-height: 36px;
    height: 36px;
    margin: 0;
    padding: 0 8px;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-s);
    font-variant-numeric: tabular-nums;
    font-weight: 400;
  }

  .sh-icon-btn {
    border-radius: var(--kc-radius-m);
    background: transparent;
    color: var(--kc-text-muted);
    font: inherit;
    --mdc-icon-size: 16px;
  }

  /* Keeps option controls aligned on the same desktop column axis as sibling rows with [↗]. */
  .sh-ctrl-spacer {
    display: inline-block;
    width: 36px;
    height: 36px;
    flex-shrink: 0;
  }

  .sh-pair-slot .sh-ctrl-spacer {
    display: none;
  }

  /* Gradual lights-on shift inline disclosure inside the lights_on_time row */
  .sh-shift-wrap {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 2px;
    min-width: 0;
  }

  .sh-shift-active {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 8px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 36%, var(--kc-divider));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, var(--kc-surface-card));
    min-width: 0;
  }

  .sh-shift-active-text {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    line-height: 1.35;
    --mdc-icon-size: 16px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .sh-shift-active-text ha-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }

  .sh-shift-cancel-btn {
    flex-shrink: 0;
  }

  .sh-shift-trigger-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .sh-shift-toggle-btn {
    font-weight: 500;
  }

  .sh-shift-toggle-btn.is-active {
    border-color: var(--kc-primary-icon);
    background: var(--kc-hover-bg);
  }

  .sh-shift-panel {
    box-sizing: border-box;
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    min-width: 0;
  }

  .sh-shift-feedback {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sh-shift-hint {
    margin: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.45;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }

  .sh-shift-inputs {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 14px;
    align-items: flex-end;
    min-width: 0;
  }

  .sh-shift-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .sh-shift-field-lbl {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-text-muted);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .sh-shift-error {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.35;
    color: color-mix(
      in srgb,
      var(--error-color, #e53935) 74%,
      var(--primary-text-color, #212121)
    );
    overflow-wrap: anywhere;
  }

  .sh-shift-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Inline confirmation bar grid span */
  .sh-confirm-bar {
    grid-column: 1 / -1;
    margin-top: 6px;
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
    font-weight: 400;
    color: var(--kc-text-muted);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  /* Export / Import drawer (0 px when collapsed) */
  .sh-drawer {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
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
    font-weight: 500;
    color: var(--primary-text-color);
    --mdc-icon-size: 16px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .sh-drawer-hint {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-text-muted);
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
    border-color: var(--kc-primary-icon);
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
    color: var(--kc-text-muted);
    font-weight: 500;
  }

  .sh-diff-next {
    font-weight: 500;
    color: var(--kc-primary-text);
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
    padding-block: 7px 5px;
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
  }

  .sh-link-btn.is-active {
    border-color: var(--kc-primary-icon);
    background: var(--kc-hover-bg);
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
    font-weight: 400;
    line-height: 1.35;
    color: var(--kc-text-muted);
    --mdc-icon-size: 17px;
  }

  .sh-unconfigured-summary::-webkit-details-marker {
    display: none;
  }

  .sh-unconfigured-summary:hover {
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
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
    color: var(--kc-text-muted);
    flex-shrink: 0;
  }

  .sh-unconfigured-hint {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-text-muted);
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

  /* Breakpoint 1: Collapse desktop left rail into mobile category selector below 740px */
  @container kc-settings (max-width: 739px) {
    ha-card {
      padding: 14px 16px;
    }

    .sh-workspace {
      grid-template-columns: minmax(0, 1fr);
    }

    .sh-rail {
      display: none;
    }

    .sh-mobile-nav,
    .sh-mobile-unconfigured {
      display: block;
    }

    .sh-mobile-unconfigured .sh-unconfigured-summary,
    .sh-mobile-unconfigured .sh-unconfigured-item {
      padding-inline: 0;
    }

    .sh-scope-select {
      max-width: 100%;
    }
  }

  /* Breakpoint 2: Stack pair slots and setting rows cleanly inside narrow detail panes */
  @container kc-settings-detail (max-width: 560px) {
    .sh-pair-grid {
      grid-template-columns: minmax(0, 1fr);
    }

    .sh-row {
      grid-template-columns: minmax(0, 1fr);
      gap: 10px;
    }

    .sh-row-control {
      justify-content: flex-start;
      padding-top: 0;
    }

    .sh-ctrl-line {
      justify-content: flex-start;
    }

    .sh-reset-btn {
      order: 0;
    }

    .sh-ctrl-col,
    .sh-value-stack,
    .sh-hw-val-wrap {
      align-items: flex-start;
      text-align: start;
    }

    .sh-hw-link {
      margin-inline-end: 0;
      margin-inline-start: -8px;
      text-align: start;
    }

    .sh-unit-label {
      min-width: auto;
    }

    .sh-select {
      max-width: 100%;
      width: 100%;
    }

    .sh-time-input {
      width: 100%;
      max-width: 140px;
    }

    .sh-ctrl-spacer {
      display: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .sh-rail-item,
    .sh-rail-jump,
    .sh-step-btn,
    .sh-switch-btn,
    .sh-switch-thumb,
    .sh-hw-link,
    .sh-row.is-highlighted,
    .sh-pair-slot.is-highlighted,
    .sh-inactive-chevron,
    .sh-unconfigured-chevron {
      transition: none;
    }
  }

  /* Keep custom switch thumbs and gutter indicators visible in Forced Colors (High Contrast) mode. */
  @media (forced-colors: active) {
    .sh-switch-btn {
      border-color: ButtonText;
    }

    .sh-switch-thumb {
      box-sizing: border-box;
      background: ButtonText;
      border: 2px solid ButtonText;
    }

    .sh-switch-btn.is-on {
      background: Highlight;
      border-color: Highlight;
    }

    .sh-switch-btn.is-on .sh-switch-thumb {
      background: HighlightText;
      border-color: HighlightText;
    }

    .sh-switch-btn:disabled {
      border-color: GrayText;
    }

    .sh-switch-btn:disabled .sh-switch-thumb {
      background: GrayText;
      border-color: GrayText;
    }

    .sh-switch-btn.is-on:disabled {
      background: GrayText;
      border-color: GrayText;
    }

    .sh-switch-btn.is-on:disabled .sh-switch-thumb {
      background: Canvas;
      border-color: Canvas;
    }

    .sh-row.is-modified::before,
    .sh-row.is-limited::before,
    .sh-row.is-highlighted::before,
    .sh-pair-row.is-modified::before,
    .sh-pair-row.is-limited::before {
      border-inline-start: 3px solid Highlight;
    }
  }
`;
