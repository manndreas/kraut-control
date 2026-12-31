/**
 * Base host tokens, header chrome, search bar, active-limits banner,
 * master-detail layout, and responsive / forced-colors / reduced-motion rules
 * for `custom:kraut-control-settings-card`.
 */

import { css } from "lit";

export const SETTINGS_BASE_STYLES = css`
  :host {
    /* Define container on :host so @container kc-settings can adjust ha-card padding itself. */
    container-type: inline-size;
    container-name: kc-settings;
    /* Settings-local switch ON fill clearing >= 3.0:1 across Light, Core Light, and Dark surfaces. */
    --sh-switch-on-bg: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 74%,
      var(--primary-text-color, #212121)
    );
  }

  ha-card {
    container-type: normal;
    isolation: isolate;
    overflow: visible;
    padding: 18px 20px;
  }

  .sh-wrap {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }

  /* Header & top actions */
  .sh-wrap > .kc-card-header {
    margin-block-end: 0;
    padding-block-end: 12px;
    gap: 8px 12px;
  }

  .sh-header-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-header-secondary-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-overflow-anchor {
    display: none;
    flex-shrink: 0;
  }

  .sh-overflow-btn {
    flex-shrink: 0;
  }

  .sh-overflow-menu {
    min-width: 204px;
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

  /* Admin-only notice (borderless Material 3 tonal surface) */
  .sh-admin-notice {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    --mdc-icon-size: 24px;
  }

  .sh-admin-notice ha-icon {
    color: var(--kc-primary-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .sh-admin-notice > div {
    min-width: 0;
  }

  .sh-admin-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: 1.3;
    margin-bottom: 3px;
    overflow-wrap: anywhere;
  }

  .sh-admin-body {
    font-size: var(--kc-font-s);
    font-weight: 400;
    color: var(--kc-subtle-muted);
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
    color: var(--kc-subtle-muted);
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
    border-radius: var(--kc-radius-pill);
    background: transparent;
    color: var(--kc-subtle-muted);
    font: inherit;
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-search-clear:hover:not(:disabled) {
    background: var(--kc-state-hover);
    color: var(--primary-text-color);
  }

  .kc-chip.sh-expert-toggle {
    min-height: 36px;
    padding-block: 6px;
    padding-inline: 14px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-s);
    font-weight: 500;
    gap: 6px;
    --mdc-icon-size: 15px;
  }

  .kc-chip.sh-expert-toggle.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .kc-chip.sh-expert-toggle.is-active:hover:not(:disabled) {
    background: var(--kc-active-fill);
  }

  .sh-count-pill {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--kc-subtle-muted);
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

  .kc-chip.is-warn.sh-limit-jump:hover:not(:disabled) {
    background: var(--kc-tint-warn);
  }

  /* Master-Detail Workspace (Desktop >= 740px) */
  .sh-workspace {
    display: grid;
    grid-template-columns: 268px minmax(0, 1fr);
    gap: 16px 20px;
    align-items: start;
    min-width: 0;
  }

  /* Sticky left navigation rail offset below Home Assistant's fixed header */
  .sh-rail {
    box-sizing: border-box;
    position: sticky;
    top: calc(var(--header-height, 56px) + 12px);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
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
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--kc-subtle-muted);
    padding: 12px 10px 4px;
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
    border: none;
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.3;
    text-align: start;
    cursor: pointer;
    --mdc-icon-size: 17px;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-rail-item ha-icon,
  .sh-rail-jump ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .sh-rail-item:hover:not(:disabled),
  .sh-rail-jump:hover:not(:disabled) {
    background: var(--kc-state-hover);
  }

  .sh-rail-item.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    font-weight: 600;
  }

  .sh-rail-item.is-active:hover:not(:disabled) {
    background: var(--kc-active-fill-hover);
  }

  .sh-rail-item.is-active ha-icon {
    color: var(--kc-primary-accent);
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
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    padding-inline: 7px;
    background: var(--kc-surface-recessed);
    color: var(--kc-subtle-muted);
  }

  .sh-rail-count.is-warn {
    background: var(--kc-tint-warn);
    color: var(--primary-text-color);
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
    gap: 10px;
    min-width: 0;
  }

  .sh-single-pane,
  .sh-search-results,
  .sh-detail-groups {
    container-type: inline-size;
    container-name: kc-settings-detail;
    display: flex;
    flex-direction: column;
    gap: 20px;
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
    color: var(--kc-subtle-muted);
    line-height: 1.25;
    --mdc-icon-size: 15px;
    min-width: 0;
  }

  .sh-context-scope ha-icon {
    color: var(--kc-primary-accent);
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
    font-weight: 500;
  }

  .sh-context-nav-btn {
    min-height: 28px;
    margin-inline-start: auto;
    padding-block: 4px;
    padding-inline: 10px;
    font-size: var(--kc-font-xs);
    gap: 4px;
    text-align: start;
    overflow-wrap: anywhere;
    --mdc-icon-size: 14px;
  }

  .sh-context-nav-btn .kc-drill-icon {
    --mdc-icon-size: 14px;
    color: var(--kc-primary-accent);
  }

`;

export const SETTINGS_RESPONSIVE_STYLES = css`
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

  /* Breakpoint 2: Compact mobile header + overflow menu below 640px */
  @container kc-settings (max-width: 640px) {
    ha-card {
      padding: 12px 14px;
    }

    .sh-wrap {
      gap: 10px;
    }

    .sh-wrap > .kc-card-header {
      padding-block-end: 8px;
      gap: 6px 8px;
    }

    .sh-header-actions {
      flex-wrap: nowrap;
      width: auto;
      margin-inline-start: auto;
    }

    .sh-compact-actions .sh-header-actions {
      width: 100%;
      justify-content: flex-end;
    }

    .sh-scope-select {
      flex: 1 1 0;
      min-width: 0;
      max-width: 196px;
    }

    .sh-compact-actions .sh-scope-select {
      max-width: 100%;
    }

    .sh-header-secondary-actions {
      display: none;
    }

    .sh-overflow-anchor {
      display: inline-flex;
    }

    .sh-toolbar {
      padding-bottom: 10px;
    }

    .sh-search-row {
      gap: 6px 8px;
    }

    .sh-search-wrap {
      flex: 1 1 150px;
    }

    .sh-count-pill:not(.is-searching) {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip-path: inset(50%);
      border: 0;
    }
  }

  /* Breakpoint 3: Stack pair slots and setting rows cleanly inside narrow detail panes */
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

    .sh-ctrl-col {
      width: 100%;
      align-items: flex-start;
    }

    .sh-ctrl-line {
      justify-content: flex-start;
    }

    .sh-ctrl-line.is-select-line {
      display: flex;
      flex-wrap: nowrap;
      width: 100%;
    }

    .sh-reset-btn {
      order: 0;
    }

    .sh-value-stack,
    .sh-hw-val-wrap {
      align-items: flex-start;
      text-align: start;
    }

    .sh-entity-chips {
      justify-content: flex-start;
    }

    .sh-hw-link {
      margin-inline-end: 0;
      margin-inline-start: -8px;
      text-align: start;
    }

    .sh-unit-label {
      min-width: auto;
    }

    /* Keep select dropdown and trailing [↗] button side-by-side on the same row at 360px. */
    .sh-select {
      flex: 1 1 0;
      min-width: 0;
      width: auto;
      max-width: 100%;
    }

    .sh-time-input {
      width: 100%;
      max-width: 140px;
    }

    .sh-ctrl-spacer {
      display: none;
    }

    .sh-cal-row {
      grid-template-columns: minmax(0, 1fr);
    }

    .sh-cal-controls {
      align-items: flex-start;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .sh-search-clear,
    .sh-rail-item,
    .sh-rail-jump,
    .sh-inactive-summary,
    .sh-inactive-chevron,
    .sh-row.is-highlighted,
    .sh-pair-slot.is-highlighted,
    .sh-hw-link,
    .sh-step-btn,
    .sh-switch-btn,
    .sh-switch-thumb,
    .sh-wiring-summary,
    .sh-wiring-chevron,
    .sh-unconfigured-summary,
    .sh-unconfigured-chevron {
      transition: none;
    }
  }

  /* Restore borders and system colors for borderless M3 tonal surfaces & switches in Forced Colors Mode. */
  @media (forced-colors: active) {
    .sh-rail,
    .sh-admin-notice,
    .sh-pair-slot,
    .sh-inactive-block,
    .sh-drawer,
    .sh-shift-panel,
    .sh-shift-active,
    .sh-wiring-disclosure,
    .sh-wiring-item,
    .sh-wiring-ambiguous-item,
    .sh-wiring-sensor-row,
    .sh-wiring-entity-chip,
    .sh-entity-chip,
    .sh-expert-only-empty,
    .sh-cal-salt-panel {
      border: 1px solid CanvasText;
    }

    .sh-step-btn,
    .sh-search-clear {
      border: 1px solid ButtonBorder;
    }

    .sh-rail-item.is-active {
      background: Highlight;
      color: HighlightText;
      border: 1px solid Highlight;
    }

    .sh-rail-item.is-active ha-icon {
      color: HighlightText;
    }

    .sh-changed-dot {
      background: Highlight;
    }

    .sh-placement-dot {
      forced-color-adjust: none;
      border: 1px solid CanvasText;
    }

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
  }
`;
