/**
 * Material 3 Home Assistant-native styles for `custom:kraut-control-settings-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`: HA Material 3 tonal surface ramp,
 * isolated sticky stacking context respecting `--header-height`, compact
 * mobile `360px` header + accessible overflow menu (`KC_MENU_STYLES`),
 * bounded desktop row tracks with wrapped entity chips, side-by-side narrow
 * `<select>` + more-info controls, calm metadata indicators, read-only
 * Hardware Wiring Overview disclosure, WCAG 2.2 AA Light/Dark contrast,
 * RTL completeness, Forced Colors fallbacks, and reduced-motion parity.
 */

import { css } from "lit";

export const SETTINGS_CARD_STYLES = css`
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

  /* Topic Group rhythm */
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
    color: var(--kc-primary-accent);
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
    color: var(--kc-subtle-muted);
    line-height: 1.2;
    overflow-wrap: anywhere;
  }

  .sh-group-title {
    font-size: var(--kc-font-subhead);
    font-weight: 600;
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
    font-weight: 500;
  }

  .sh-group-head-right .sh-link-btn,
  .sh-hardware-head .sh-link-btn,
  .sh-unconfigured-item .sh-link-btn,
  .sh-wiring-intro-row .sh-link-btn {
    min-height: 32px;
    padding-block: 5px;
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
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-s);
    font-weight: 400;
    color: var(--kc-subtle-muted);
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
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 15px;
  }

  /* Collapsed inactive contextual blocks (borderless M3 tonal surface) */
  .sh-inactive-block {
    margin-top: 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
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
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-inactive-summary::-webkit-details-marker {
    display: none;
  }

  .sh-inactive-summary:hover {
    background: var(--kc-state-hover);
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
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
    transition: transform var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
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
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .sh-inactive-reason {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1.3;
    color: var(--kc-subtle-muted);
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
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 15px;
  }

  /* Setting row anatomy: bounded right track prevents long linked-entity lists from squeezing labels. */
  .sh-row {
    position: relative;
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(200px, min(48%, 360px));
    align-items: start;
    gap: 10px 20px;
    padding: 14px 0;
    border-bottom: 1px solid var(--kc-divider);
    scroll-margin-top: calc(var(--header-height, 56px) + 16px);
    min-width: 0;
  }

  .sh-row:last-child {
    border-bottom: none;
  }

  .sh-row.is-hardware {
    padding: 12px 0;
  }

  .sh-row.is-highlighted,
  .sh-pair-slot.is-highlighted {
    border-radius: var(--kc-radius-s);
    background: var(--kc-active-fill);
    padding-inline: 10px;
    margin-inline: -10px;
    transition: background-color var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-pair-slot.is-highlighted {
    padding-inline: 14px;
    margin-inline: 0;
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
  .sh-pair-slot-head kc-tooltip,
  .sh-meta-tag kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }

  .sh-row-label {
    font-size: var(--kc-font-m);
    font-weight: 500;
    color: var(--primary-text-color);
    line-height: 1.38;
    overflow-wrap: break-word;
  }

  .sh-row-desc {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    line-height: 1.45;
    max-width: 68ch;
    overflow-wrap: break-word;
  }

  /* Calm metadata row for subtle Reloads / Mid-run / Modified indicators */
  .sh-row-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-top: 3px;
    min-width: 0;
  }

  .sh-meta-tag {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
  }

  .sh-changed-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .sh-badge {
    gap: 4px;
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
    border: none;
    --mdc-icon-size: 13px;
  }

  .sh-badge.is-limit {
    background: var(--kc-tint-warn);
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .sh-badge.is-expert,
  .sh-badge.is-reload,
  .sh-badge.is-mid-run {
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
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
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 14px;
    overflow-wrap: anywhere;
  }

  .sh-note-info ha-icon {
    color: var(--kc-info-accent);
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
    background: var(--kc-tint-warn);
    border-inline-start: 3px solid var(--kc-warn-accent);
  }

  .sh-hint.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .sh-hint.is-ok {
    background: var(--kc-tint-ok);
    border-inline-start: 3px solid var(--kc-ok-accent);
  }

  .sh-hint.is-ok ha-icon {
    color: var(--kc-ok-accent);
  }

  .sh-hint.is-info {
    background: var(--kc-tint-info);
    border-inline-start: 3px solid var(--kc-info-accent);
  }

  .sh-hint.is-info ha-icon {
    color: var(--kc-info-accent);
  }

  /* Paired Min/Max & Start/End range row */
  .sh-pair-row {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 0;
    border-bottom: 1px solid var(--kc-divider);
    scroll-margin-top: calc(var(--header-height, 56px) + 16px);
    min-width: 0;
  }

  .sh-pair-row:last-child {
    border-bottom: none;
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
    color: var(--kc-subtle-muted);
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
    border: none;
    background: var(--kc-surface-tonal);
    min-width: 0;
  }

  .sh-pair-slot.is-limited {
    background: var(--kc-tint-warn);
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
    font-weight: 600;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .sh-pair-slot-desc {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    line-height: 1.4;
    overflow-wrap: break-word;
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

  /* Right column: unified 36px vertical axis + aligned unit + calm modified default caption */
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
    min-width: 0;
    max-width: 100%;
  }

  .sh-ctrl-line.is-select-line {
    flex-wrap: nowrap;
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
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    text-align: end;
    overflow-wrap: break-word;
  }

  .sh-value-text {
    font-size: var(--kc-font-s);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    line-height: 1.35;
    min-width: 0;
    max-width: 100%;
    overflow-wrap: break-word;
  }

  .sh-entity-chips {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 5px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-entity-chip {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    padding: 3px 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .sh-default-text {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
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
    min-width: 0;
    max-width: 100%;
    min-height: 32px;
    box-sizing: border-box;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-hw-link:hover {
    background: var(--kc-state-hover);
    color: var(--kc-primary-ink);
  }

  .sh-hw-val-wrap {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    overflow-wrap: break-word;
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
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font: inherit;
    font-size: 17px;
    font-weight: 500;
    line-height: 1;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-step-btn:hover:not(:disabled) {
    background: var(--kc-surface-tonal-hover);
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
    color: var(--kc-subtle-muted);
    white-space: nowrap;
  }

  /* Inline toggle switch (M3-native AA non-text contrast >= 3.0:1 in Light & Dark) */
  .sh-mixed-value {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--kc-subtle-muted);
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
    border-radius: var(--kc-radius-pill);
    border: 1.5px solid var(--kc-subtle-muted);
    background: var(--kc-surface-recessed);
    font: inherit;
    cursor: pointer;
    flex-shrink: 0;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      border-color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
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
    border-radius: var(--kc-radius-pill);
    background: var(--kc-subtle-muted);
    transform: translateX(0);
    transition:
      transform var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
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
    flex: 0 1 auto;
    min-width: 0;
    max-width: 216px;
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
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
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
    border: none;
    background: var(--kc-active-fill);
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
    color: var(--kc-primary-accent);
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
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .sh-shift-panel {
    box-sizing: border-box;
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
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
    color: var(--kc-subtle-muted);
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
    color: var(--kc-subtle-muted);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .sh-shift-error {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.35;
    color: color-mix(
      in srgb,
      var(--error-color, #e53935) 64%,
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
    color: var(--kc-subtle-muted);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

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
