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
    white-space: nowrap;
  }

  .jr-tab-count {
    font-weight: 500;
    color: var(--kc-text-muted);
  }

  .jr-view-controls {
    display: inline-flex;
    align-items: center;
    gap: 6px;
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
    background: var(--kc-primary-icon);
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
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 52%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, transparent);
    color: var(--primary-text-color);
  }

  .jr-filter-btn.is-active ha-icon {
    color: var(--kc-primary-icon);
  }

  /* Overlay badge avoids widening .jr-filter-btn and wrapping .jr-view-controls while typing in Search. */
  .jr-filter-badge {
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
    background: var(--kc-primary-icon);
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
    margin-bottom: 10px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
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
    color: var(--kc-text-muted);
    padding: 2px 0 4px;
  }

  .jr-cal-cell {
    min-height: 36px;
    border-radius: var(--kc-radius-s);
    border: 1px solid transparent;
    background: transparent;
    color: var(--kc-text-muted);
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
    background: color-mix(in srgb, #14b8a6 64%, var(--primary-text-color));
  }

  .jr-mini-dot.is-note {
    background: color-mix(in srgb, #03a9f4 64%, var(--primary-text-color));
  }

  .jr-mini-dot.is-milestone {
    background: color-mix(in srgb, #f59e0b 64%, var(--primary-text-color));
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
    color: var(--kc-text-muted);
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
    background: var(--kc-surface-recessed);
  }

  .jr-search-bar .kc-input {
    background-color: var(--kc-surface-card);
    padding-inline: 36px;
  }

  .jr-search-input-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .jr-search-icon {
    position: absolute;
    inset-inline-start: 11px;
    color: var(--secondary-text-color);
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
    max-width: 100%;
    min-width: 0;
    padding: 5px 10px 3px;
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
    border-inline-start: 3px solid var(--primary-color, #03a9f4);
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
    color: var(--kc-primary-icon);
  }

  .jr-clear-chip {
    min-height: 28px;
    padding: 5px 10px 3px;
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
    background: var(--kc-surface-recessed);
    cursor: pointer;
    padding: 0;
    text-align: start;
    color: var(--primary-text-color);
    font-family: inherit;
    transition: border-color 0.15s ease, transform 0.15s ease;
  }

  .jr-photo-card:hover {
    border-color: var(--primary-color, #03a9f4);
  }

  .jr-photo-media {
    position: relative;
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
    color: var(--kc-text-muted);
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
    padding: 5px 8px;
    margin: 0 -8px 2px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-recessed);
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
    font-size: var(--kc-font-xs);
    line-height: 1.35;
  }

  .jr-phase-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--phase-color, var(--primary-color, #03a9f4));
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color) 18%, transparent);
    flex-shrink: 0;
  }

  .jr-phase-title {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-phase-meta,
  .jr-phase-note {
    color: var(--kc-text-muted);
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

  .jr-item.is-highlighted {
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    box-shadow: inset 3px 0 0 var(--primary-color, #03a9f4);
    transition: background-color 0.25s ease;
  }

  :host(:dir(rtl)) .jr-item.is-highlighted {
    box-shadow: inset -3px 0 0 var(--primary-color, #03a9f4);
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

  .jr-picked-remove.is-excluded {
    color: var(--kc-warn-accent);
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
      var(--primary-text-color)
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
    color: var(--secondary-text-color);
    white-space: nowrap;
    margin-inline-start: auto;
  }

  .jr-item-text {
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .jr-item-climate {
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    color: var(--secondary-text-color);
  }

  .jr-item-menu-wrap {
    position: relative;
    flex-shrink: 0;
    align-self: flex-start;
  }

  .jr-row-menu-btn {
    width: 30px;
    height: 30px;
    border-color: transparent;
    background: transparent;
    color: var(--secondary-text-color);
    opacity: 0.8;
    --mdc-icon-size: 18px;
    transition: opacity 0.14s ease, border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
  }

  .jr-item:hover .jr-row-menu-btn,
  .jr-item:focus-within .jr-row-menu-btn,
  .jr-row-menu-btn:hover,
  .jr-row-menu-btn:focus-visible,
  .jr-row-menu-btn.is-active {
    opacity: 1;
  }

  .jr-row-menu {
    position: absolute;
    top: calc(100% + 4px);
    inset-inline-end: 0;
    z-index: 30;
    min-width: 176px;
    max-width: calc(100cqi - 16px);
    padding: 4px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16), 0 1px 4px rgba(0, 0, 0, 0.08);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .jr-row-menu-item {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 34px;
    padding: 6px 10px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.25;
    text-align: start;
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition: background-color 0.12s ease, color 0.12s ease;
  }

  .jr-row-menu-item ha-icon {
    color: var(--secondary-text-color);
  }

  .jr-row-menu-item.is-starred ha-icon {
    color: var(--kc-warn-accent);
  }

  .jr-row-menu-item:hover:not(:disabled),
  .jr-row-menu-item:focus-visible:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .jr-row-menu-item.is-danger:hover:not(:disabled),
  .jr-row-menu-item.is-danger:focus-visible:not(:disabled) {
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, transparent);
    color: var(--error-color, #e53935);
  }

  .jr-row-menu-item.is-danger:hover:not(:disabled) ha-icon,
  .jr-row-menu-item.is-danger:focus-visible:not(:disabled) ha-icon {
    color: var(--error-color, #e53935);
  }

  .jr-row-menu-item:disabled {
    opacity: 0.55;
    cursor: not-allowed;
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
    flex: 0 0 78px;
    width: 78px;
    height: 58px;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    padding: 0;
    margin-top: 2px;
    cursor: pointer;
    background: rgba(127, 127, 127, 0.14);
    color: var(--secondary-text-color);
    align-self: flex-start;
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


  /* Multi-camera tabs, star filter, photo metadata badges & multi-photo composer */
  .jr-camera-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }

  .jr-cam-tab {
    min-height: 30px;
    padding: 5px 10px 3px;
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
    color: var(--kc-text-muted);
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
    color: var(--secondary-text-color);
    --mdc-icon-size: 14px;
    margin-inline-start: 4px;
    vertical-align: -2px;
    opacity: 0.8;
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
    width: 24px;
    height: 24px;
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
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    cursor: pointer;
    text-align: start;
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
    inset-inline-end: 3px;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 72%, #000);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 12px;
  }

  .jr-picker-caption {
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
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

  .jr-inline-error {
    margin-bottom: 10px;
  }
`;
