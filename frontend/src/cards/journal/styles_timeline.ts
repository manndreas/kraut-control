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
    color: var(--jr-muted-on-subtle);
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
    background: var(--jr-primary-icon);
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
    color: var(--jr-muted-on-subtle);
    padding: 2px 0 4px;
  }

  .jr-cal-cell {
    min-height: 36px;
    border-radius: var(--kc-radius-s);
    border: 1px solid transparent;
    background: transparent;
    color: var(--jr-muted-on-subtle);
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
    color: var(--jr-muted-on-subtle);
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
    color: var(--jr-primary-icon);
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
    color: var(--jr-muted-on-subtle);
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
    color: color-mix(
      in srgb,
      var(--item-accent, var(--primary-color, #03a9f4)) 60%,
      var(--primary-text-color)
    );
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
    color: color-mix(in srgb, var(--item-accent, #10b981) 60%, var(--primary-text-color));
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
    opacity: 0.85;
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


  /* Multi-camera tabs, star filter, photo metadata badges & multi-photo composer */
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
    color: var(--kc-warn-accent);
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
    color: var(--jr-muted-on-subtle);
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
    color: var(--jr-muted-on-subtle);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.4;
    margin-left: 6px;
    vertical-align: middle;
  }

  .jr-inline-star {
    color: var(--kc-warn-accent);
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
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 72%, #000);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 12px;
  }

  .jr-picker-caption {
    font-size: var(--kc-font-xs);
    color: var(--jr-muted-on-subtle);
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
