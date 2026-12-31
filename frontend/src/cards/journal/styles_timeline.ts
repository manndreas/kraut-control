/**
 * View tabs, calendar drawer, search/filter bar, photo gallery, multi-camera
 * controls, and timeline feed styles for `custom:kraut-control-journal-card`.
 */

import { css } from "lit";

export const JOURNAL_TIMELINE_STYLES = css`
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
    min-width: 0;
    white-space: nowrap;
  }

  .jr-tab-count {
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .jr-view-controls {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    margin-inline-start: auto;
  }

  .jr-toggle-icon {
    position: relative;
  }

  .jr-active-dot {
    position: absolute;
    top: 6px;
    inset-inline-end: 6px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--kc-primary-accent);
    box-shadow: 0 0 0 1.5px var(--kc-surface-card);
  }

  .jr-filter-btn {
    position: relative;
    min-height: 36px;
    height: 36px;
    padding-inline: 11px;
    gap: 6px;
    white-space: nowrap;
  }

  .jr-filter-btn.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color);
  }

  .jr-filter-btn.is-active ha-icon {
    color: var(--kc-primary-accent);
  }

  /* Overlay badge avoids widening .jr-filter-btn and wrapping .jr-view-controls while typing in Search. */
  .jr-filter-badge {
    box-sizing: border-box;
    position: absolute;
    top: -5px;
    inset-inline-end: -5px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-primary-accent);
    color: var(--kc-surface-card);
    box-shadow: 0 0 0 1.5px var(--kc-surface-card);
    font-size: var(--kc-font-xs);
    font-weight: 700;
    line-height: 1;
    pointer-events: none;
  }

  .jr-sort-icon-btn {
    width: 36px;
    height: 36px;
  }

  /* Collapsible Monthly Calendar Drawer */
  .jr-cal-wrap {
    box-sizing: border-box;
    margin-bottom: 10px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
  }

  .jr-cal-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }

  .jr-cal-month-title {
    min-width: 0;
    text-align: center;
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-cal-nav-btn {
    width: 34px;
    height: 34px;
    background: var(--kc-surface-card);
  }

  .jr-cal-nav-btn ha-icon:dir(rtl),
  :host(:dir(rtl)) .jr-cal-nav-btn ha-icon {
    scale: -1 1;
  }

  /* Reserve 6 week rows (266px) so paging between 4-, 5-, and 6-week months causes 0px CLS. */
  .jr-cal-grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 4px;
    min-height: 266px;
    align-content: start;
  }

  .jr-cal-wd {
    text-align: center;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
    padding: 2px 0 4px;
  }

  .jr-cal-cell {
    appearance: none;
    box-sizing: border-box;
    min-height: 36px;
    margin: 0;
    border-radius: var(--kc-radius-s);
    border: none;
    background: transparent;
    color: var(--kc-subtle-muted);
    font: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.2;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 3px 2px;
    cursor: default;
    font-variant-numeric: tabular-nums;
    transition:
      box-shadow var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .jr-cal-cell.is-in-run {
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
  }

  .jr-cal-cell.has-activity {
    cursor: pointer;
    font-weight: 700;
  }

  .jr-cal-cell.has-activity:hover:not(.is-selected) {
    background: var(--kc-surface-tonal-hover);
    box-shadow: inset 0 0 0 1px var(--kc-primary-accent);
  }

  .jr-cal-cell.is-selected {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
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
    background: color-mix(in srgb, #14b8a6 64%, var(--primary-text-color, #212121));
  }

  .jr-mini-dot.is-note {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 64%, var(--primary-text-color, #212121));
  }

  .jr-mini-dot.is-milestone {
    background: color-mix(in srgb, var(--kc-accent-amber, #f59e0b) 64%, var(--primary-text-color, #212121));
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
    color: var(--kc-subtle-muted);
  }

  .jr-cal-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  /* Collapsible Search & Category Filter Bar */
  .jr-search-bar {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 10px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
  }

  .jr-search-bar .kc-input {
    background-color: var(--kc-surface-card);
    padding-inline: 36px;
  }

  /* Hide UA search cancel glyph so it never duplicates the accessible .jr-search-clear button. */
  .jr-search-bar .kc-input::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }

  .jr-search-input-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .jr-search-icon {
    position: absolute;
    inset-inline-start: 11px;
    color: var(--kc-subtle-muted);
    pointer-events: none;
    --mdc-icon-size: 18px;
  }

  .jr-search-clear {
    position: absolute;
    inset-inline-end: 4px;
    width: 32px;
    height: 32px;
    border: none;
    background: transparent;
    color: var(--kc-subtle-muted);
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
    max-width: 100%;
    min-width: 0;
    padding-inline: 10px;
    background: var(--kc-active-fill);
    color: var(--primary-text-color);
  }

  .jr-filter-chip ha-icon {
    --mdc-icon-size: 14px;
    color: var(--kc-subtle-muted);
  }

  /* Selected Day Summary Callout */
  .jr-day-summary {
    box-sizing: border-box;
    margin-bottom: 10px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-s);
    border: none;
    border-inline-start: 3px solid var(--kc-primary-accent);
    background: var(--kc-active-fill);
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
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .jr-day-summary-title ha-icon {
    color: var(--kc-primary-accent);
  }

  .jr-clear-chip {
    min-height: 28px;
    padding-inline: 10px;
  }

  .jr-day-climate-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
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
    color: var(--kc-subtle-muted);
  }

  .jr-photo-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .jr-photo-card {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    min-width: 0;
    margin: 0;
    border-radius: var(--kc-radius-m);
    overflow: hidden;
    border: none;
    background: var(--kc-surface-tonal);
    cursor: pointer;
    padding: 0;
    text-align: start;
    color: var(--primary-text-color);
    font: inherit;
    transition: box-shadow var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .jr-photo-card:hover {
    box-shadow: 0 0 0 1.5px var(--kc-primary-accent);
  }

  .jr-photo-media {
    position: relative;
    display: block;
    width: 100%;
    aspect-ratio: 4 / 3;
    overflow: hidden;
    background: var(--kc-surface-recessed);
  }

  .jr-photo-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: transform var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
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
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 24px;
  }

  .jr-photo-meta {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 9px;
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
    color: var(--kc-subtle-muted);
  }

  /* Phase-Grouped Timeline Feed (Calm Section Headers, 2-Line Rows, Overflow Action Menu) */
  .jr-timeline {
    display: flex;
    flex-direction: column;
  }

  .jr-phase-group {
    display: flex;
    flex-direction: column;
  }

  .jr-phase-group + .jr-phase-group {
    margin-top: 10px;
  }

  .jr-phase-head {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px 8px;
    margin: 0 -8px 2px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-tonal);
  }

  .jr-phase-head.is-phase-header {
    position: relative;
  }

  .jr-phase-head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
  }

  .jr-phase-head-info {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 3px 6px;
    min-width: 0;
    flex: 1 1 auto;
    overflow-wrap: anywhere;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
  }

  .jr-phase-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--phase-color, var(--primary-color, #03a9f4));
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color, #212121) 18%, transparent);
    flex-shrink: 0;
  }

  .jr-phase-title {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-phase-meta,
  .jr-phase-note {
    color: var(--kc-subtle-muted);
  }

  .jr-phase-items {
    display: flex;
    flex-direction: column;
  }

  .jr-item:not(.is-phase-header) {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 9px 6px;
    margin: 0 -6px;
  }

  .jr-item.is-menu-open,
  .jr-phase-head.is-menu-open {
    position: relative;
    z-index: 15;
  }

  /* Use inset shadow instead of border-inline-start so transient highlight flashes cause 0px horizontal shift. */
  .jr-item.is-highlighted {
    border-radius: var(--kc-radius-s);
    background: var(--kc-active-fill);
    box-shadow: inset 3px 0 0 var(--kc-primary-accent);
    transition: background-color var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .jr-item.is-highlighted:dir(rtl),
  :host(:dir(rtl)) .jr-item.is-highlighted {
    box-shadow: inset -3px 0 0 var(--kc-primary-accent);
  }

  .jr-extra-tag-pill {
    margin-inline-start: 4px;
    max-width: calc(100% - 4px);
    min-width: 0;
  }

  .jr-starred-mark {
    color: var(--kc-warn-accent);
    --mdc-icon-size: 14px;
    margin-inline-start: 4px;
    vertical-align: -2px;
  }

  .jr-item-icon {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 1px;
    background: color-mix(in srgb, var(--item-accent, var(--primary-color, #03a9f4)) 10%, transparent);
    color: color-mix(
      in srgb,
      var(--item-accent, var(--primary-color, #03a9f4)) 60%,
      var(--primary-text-color, #212121)
    );
    --mdc-icon-size: 16px;
  }

  .jr-item-body {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .jr-item-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 2px 10px;
    min-width: 0;
  }

  .jr-item-meta {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    min-width: 0;
    font-size: var(--kc-font-s);
    line-height: 1.38;
    overflow-wrap: anywhere;
  }

  .jr-item-title {
    font-weight: 600;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .jr-item-when {
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    color: var(--kc-subtle-muted);
    white-space: nowrap;
    margin-inline-start: auto;
  }

  .jr-item-content-wrap {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
  }

  .jr-item-content {
    --kc-md-font-size: var(--kc-font-m);
    --kc-md-lh: var(--kc-lh-normal);
    width: 100%;
    min-width: 0;
    max-width: 100%;
    color: var(--primary-text-color);
    word-break: break-word;
  }

  .jr-item-content > p:first-child {
    margin-top: 0;
  }

  .jr-item-content > p:last-child {
    margin-bottom: 0;
  }

  .jr-item-content.is-clamped {
    max-block-size: 7.5lh;
    overflow: clip;
    mask-image: linear-gradient(to top, transparent, black 2.5lh);
  }

  .jr-content-toggle {
    margin-inline-start: -8px;
  }

  .jr-item.is-ai-check .jr-item-content {
    --kc-md-quote-accent: color-mix(in srgb, #7e57c2 78%, var(--primary-text-color, #212121));
  }

  .jr-item-context {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    color: var(--kc-subtle-muted);
    font-variant-numeric: tabular-nums;
  }

  .jr-item-ts {
    white-space: nowrap;
    flex-shrink: 0;
  }

  .jr-item-climate {
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    color: var(--kc-subtle-muted);
    min-width: 0;
    overflow-wrap: break-word;
  }

  .jr-item-menu-wrap {
    position: relative;
    flex-shrink: 0;
    align-self: flex-start;
  }

  .jr-row-menu-btn {
    width: 30px;
    height: 30px;
    border: none;
    background: transparent;
    color: var(--kc-subtle-muted);
    opacity: 0.85;
    --mdc-icon-size: 18px;
    transition:
      opacity var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .jr-item:hover .jr-row-menu-btn,
  .jr-item:focus-within .jr-row-menu-btn,
  .jr-row-menu-btn:hover,
  .jr-row-menu-btn:focus-visible,
  .jr-row-menu-btn.is-active {
    opacity: 1;
  }

  .jr-row-menu {
    box-sizing: border-box;
    position: absolute;
    top: calc(100% + 4px);
    inset-inline-end: 0;
    z-index: 30;
    min-width: 176px;
    max-width: calc(100cqi - 16px);
    padding: 4px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    box-shadow: var(--kc-shadow-popover);
    display: flex;
    flex-direction: column;
    gap: 2px;
    animation: kc-panel-in var(--kc-dur-enter, 180ms)
      var(--kc-ease-out, cubic-bezier(0, 0, 0.2, 1));
  }

  .jr-row-menu-item {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 36px;
    margin: 0;
    padding: 7px 10px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.25;
    text-align: start;
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .jr-row-menu-item ha-icon {
    color: var(--kc-subtle-muted);
  }

  .jr-row-menu-item.is-starred ha-icon {
    color: var(--kc-warn-accent);
  }

  .jr-row-menu-item:hover:not(:disabled),
  .jr-row-menu-item:focus-visible:not(:disabled) {
    background: var(--kc-state-hover);
  }

  .jr-row-menu-item.is-danger:hover:not(:disabled),
  .jr-row-menu-item.is-danger:focus-visible:not(:disabled) {
    background: var(--kc-tint-error);
    color: color-mix(in srgb, var(--error-color, #e53935) 60%, var(--primary-text-color, #212121));
  }

  .jr-row-menu-item.is-danger:hover:not(:disabled) ha-icon,
  .jr-row-menu-item.is-danger:focus-visible:not(:disabled) ha-icon {
    color: var(--kc-error-accent);
  }

  .jr-row-menu-item:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  /* Leave semantic background/border to KC_CONFIRM_BAR_STYLES so both .is-warn and .is-danger render truthfully. */
  .kc-confirm-bar.jr-confirm-bar {
    gap: 8px;
    margin-top: 6px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    font-size: var(--kc-font-xs);
  }

  .jr-inline-photo {
    appearance: none;
    box-sizing: border-box;
    flex: 0 0 78px;
    width: 78px;
    height: 58px;
    border-radius: var(--kc-radius-s);
    overflow: hidden;
    border: none;
    padding: 0;
    margin: 2px 0 0;
    font: inherit;
    cursor: pointer;
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: box-shadow var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .jr-inline-photo:hover {
    box-shadow: 0 0 0 1.5px var(--kc-primary-accent);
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
    color: var(--kc-subtle-muted);
  }

  .jr-pagination-actions {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    max-width: 100%;
  }

  /* Multi-camera tabs, star filter, photo metadata badges & multi-photo composer */
  .jr-camera-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }

  .jr-cam-tab {
    min-height: 30px;
    min-width: 0;
    padding-inline: 10px;
    gap: 5px;
    max-width: 100%;
  }

  .jr-cam-tab.is-active,
  .jr-cam-tab[aria-pressed="true"] {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color);
  }

  .jr-cam-tab.is-active ha-icon,
  .jr-cam-tab[aria-pressed="true"] ha-icon {
    color: var(--kc-primary-accent);
  }

  .jr-gallery-head-left {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .jr-toggle-icon.is-starred ha-icon,
  .jr-lb-icon-btn.is-starred ha-icon {
    color: var(--kc-warn-accent);
  }

  .jr-photo-badges {
    position: absolute;
    top: 6px;
    inset-inline-end: 6px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    pointer-events: none;
  }

  /* Dark scrim + subtle light halo keeps photo badges legible over both blown-out highlights and dark shadows. */
  .jr-photo-badge {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: var(--kc-scrim-heavy, rgba(0, 0, 0, 0.78));
    color: #fff;
    box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.55);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 14px;
  }

  .jr-photo-badge.is-star {
    color: #fbbf24;
  }

  .jr-photo-badge.is-excluded {
    color: rgba(255, 255, 255, 0.92);
  }

  .jr-photo-cam-label {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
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
    margin-inline-start: 6px;
    max-width: calc(100% - 6px);
    min-width: 0;
  }

  .jr-inline-excluded {
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 14px;
    margin-inline-start: 4px;
    vertical-align: -2px;
  }

  .jr-inline-photos {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    max-width: 196px;
    align-self: flex-start;
    margin-top: 2px;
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
    gap: 6px;
    padding-inline: 4px 6px;
    background: var(--kc-surface-card);
    font-weight: 500;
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
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 160px;
  }

  .jr-picked-remove {
    appearance: none;
    box-sizing: border-box;
    border: none;
    background: transparent;
    color: var(--kc-subtle-muted);
    min-width: 24px;
    min-height: 24px;
    width: 24px;
    height: 24px;
    margin: 0;
    padding: 0;
    border-radius: 999px;
    font: inherit;
    cursor: pointer;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 14px;
  }

  /* Keep icons centered inside the 24px circular remove button. */
  .jr-picked-remove ha-icon {
    transform: none;
  }

  .jr-picked-remove:hover {
    background: var(--kc-state-hover);
    color: var(--primary-text-color);
  }

  .jr-picked-remove.is-excluded,
  .jr-picked-remove.is-excluded:hover {
    color: var(--kc-warn-accent);
  }

  .jr-photo-picker {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-card);
  }

  .jr-photo-picker-hint {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
  }

  /* 4px scrollport padding prevents edge .jr-picker-tile :focus-visible outlines (2px + 2px offset) from clipping. */
  .jr-photo-picker-grid {
    box-sizing: border-box;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
    gap: 6px;
    padding: 4px;
    max-height: 184px;
    overflow-y: auto;
  }

  .jr-picker-tile {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin: 0;
    padding: 4px;
    border-radius: var(--kc-radius-s);
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font: inherit;
    cursor: pointer;
    text-align: start;
    min-width: 0;
    transition:
      box-shadow var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .jr-picker-tile:hover:not(:disabled):not(.is-selected) {
    background: var(--kc-surface-tonal-hover);
    box-shadow: inset 0 0 0 1px var(--kc-primary-accent);
  }

  .jr-picker-tile.is-selected {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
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
    background: var(--kc-surface-recessed);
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
    inset-inline-end: 3px;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: var(--kc-primary-fill);
    color: #fff;
    box-shadow: 0 0 0 1.5px var(--kc-surface-card);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 12px;
  }

  .jr-picker-caption {
    width: 100%;
    min-width: 0;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jr-picker-more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 4px;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
  }

  .jr-inline-error {
    margin-bottom: 10px;
  }

  @media (pointer: coarse) {
    .jr-row-menu-item {
      min-height: 44px;
    }
  }

  @media (forced-colors: active) {
    .jr-cal-wrap,
    .jr-cal-cell.is-in-run,
    .jr-search-bar,
    .jr-filter-chip,
    .jr-photo-card,
    .jr-phase-head,
    .jr-inline-photo,
    .jr-photo-picker,
    .jr-picker-tile,
    .jr-row-menu {
      border: 1px solid CanvasText;
    }

    .jr-day-summary {
      border: 1px solid CanvasText;
      border-inline-start-width: 3px;
    }

    .jr-cal-cell.is-selected,
    .jr-picker-tile.is-selected {
      background: Highlight;
      color: HighlightText;
      border: 1px solid Highlight;
    }

    .jr-filter-btn.is-active,
    .jr-cam-tab.is-active,
    .jr-cam-tab[aria-pressed="true"] {
      background: Highlight;
      color: HighlightText;
      border: 1px solid Highlight;
    }

    .jr-filter-btn.is-active ha-icon,
    .jr-cam-tab.is-active ha-icon,
    .jr-cam-tab[aria-pressed="true"] ha-icon {
      color: HighlightText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .jr-row-menu {
      animation: none;
    }
    .jr-cal-cell,
    .jr-photo-card,
    .jr-photo-img,
    .jr-item.is-highlighted,
    .jr-row-menu-btn,
    .jr-row-menu-item,
    .jr-inline-photo,
    .jr-picker-tile {
      transition: none;
    }

    .jr-photo-card:hover .jr-photo-img {
      transform: none;
    }
  }
`;
