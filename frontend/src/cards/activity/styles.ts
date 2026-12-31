/**
 * Card-local Material 3 styles for `custom:kraut-control-activity-card` (`ah-*` prefix).
 *
 * Designed for WCAG 2.2 AA contrast (`>= 4.5:1` text, `>= 3:1` UI), `>= 24px`
 * touch targets, `320px`/`360px`/`1280px` reflow, RTL symmetry, Forced Colors
 * compatibility, and zero-motion fallbacks.
 */

import { css } from "lit";

export const ACTIVITY_CARD_STYLES = css`
  :host {
    --ah-prio-p0: var(--kc-error-accent);
    --ah-prio-p1: color-mix(in srgb, #f4511e 78%, var(--primary-text-color, #212121));
    --ah-prio-p2: var(--kc-warn-accent);
    --ah-prio-p3: color-mix(in srgb, #10b981 66%, var(--primary-text-color, #212121));
    --ah-prio-p4: color-mix(in srgb, #5c6bc0 80%, var(--primary-text-color, #212121));
  }

  .ah-shell {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }

  .ah-header-trailing {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    max-width: 100%;
  }

  .ah-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .ah-controls-start {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .ah-controls-end {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    max-width: 100%;
  }

  .ah-range-group {
    flex-shrink: 0;
  }

  .ah-zone-select {
    min-height: 36px;
    height: 36px;
    max-width: 100%;
    flex: 0 1 220px;
    font-size: var(--kc-font-s);
  }

  .ah-filters {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .ah-filter-chip {
    gap: 5px;
  }

  .ah-filter-count {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    font-weight: 600;
  }

  .kc-chip.is-active .ah-filter-count {
    color: var(--primary-text-color, #212121);
  }

  .ah-banners {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .ah-banner {
    box-sizing: border-box;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    border-inline-start: 3px solid var(--kc-info-accent);
    background: var(--kc-tint-info);
    color: var(--primary-text-color, #212121);
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    overflow-wrap: anywhere;
  }

  .ah-banner.is-warn {
    border-inline-start-color: var(--kc-warn-accent);
    background: var(--kc-tint-warn);
  }

  .ah-banner ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    --mdc-icon-size: 16px;
    line-height: 1;
    color: var(--kc-info-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .ah-banner.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .ah-new-wrap {
    display: flex;
    justify-content: center;
    min-width: 0;
  }

  .ah-new-btn {
    max-width: 100%;
  }

  .ah-timeline {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
    transition: opacity var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ah-timeline.is-busy {
    opacity: 0.62;
  }

  .ah-day-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .ah-day-heading {
    margin: 0;
    padding: 0 2px;
    font-size: var(--kc-font-xs);
    font-weight: 700;
    line-height: var(--kc-lh-tight);
    letter-spacing: 0.02em;
    color: var(--kc-subtle-muted);
  }

  .ah-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
    min-width: 0;
  }

  .ah-row-item {
    display: block;
    min-width: 0;
  }

  .ah-row {
    box-sizing: border-box;
    display: grid;
    grid-template-columns: auto 28px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px 10px;
    width: 100%;
    min-width: 0;
    min-height: 44px;
    margin: 0;
    padding: 8px 10px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    text-align: start;
  }

  button.ah-row.is-clickable {
    appearance: none;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  button.ah-row.is-clickable:hover {
    background: var(--kc-surface-tonal-hover);
  }

  button.ah-row.is-clickable:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }

  .ah-time {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
    white-space: nowrap;
    min-width: 38px;
  }

  .ah-icon {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--kc-surface-card);
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 16px;
  }

  .ah-icon ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    line-height: 1;
    color: currentColor;
  }

  .ah-icon.is-error {
    background: var(--kc-tint-error);
    color: var(--kc-error-accent);
  }

  .ah-icon.is-warn {
    background: var(--kc-tint-warn);
    color: var(--kc-warn-accent);
  }

  .ah-icon.is-info {
    background: var(--kc-tint-info);
    color: var(--kc-info-accent);
  }

  .ah-icon.is-primary {
    background: var(--kc-active-fill);
    color: var(--kc-primary-accent);
  }

  .ah-main {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .ah-msg {
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color, #212121);
    overflow-wrap: anywhere;
  }

  .ah-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  /* Lightweight static priority chip per row (1 interactive <kc-priority-badge> lives in the header). */
  .ah-prio {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 20px;
    padding: 2px 7px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
    background: var(--kc-surface-card);
    color: var(--primary-text-color, #212121);
    white-space: nowrap;
  }

  .ah-prio-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--ah-prio-accent, var(--kc-subtle-muted));
  }

  .ah-prio.prio-p0 {
    --ah-prio-accent: var(--ah-prio-p0);
    font-weight: 700;
    background: var(--kc-tint-error);
  }

  .ah-prio.prio-p1 {
    --ah-prio-accent: var(--ah-prio-p1);
    font-weight: 700;
    background: color-mix(in srgb, #f4511e 14%, var(--kc-surface-card));
  }

  .ah-prio.prio-p2 {
    --ah-prio-accent: var(--ah-prio-p2);
    font-weight: 700;
    background: var(--kc-tint-warn);
  }

  .ah-prio.prio-p3 {
    --ah-prio-accent: var(--ah-prio-p3);
  }

  .ah-prio.prio-p4 {
    --ah-prio-accent: var(--ah-prio-p4);
  }

  .ah-zone-tag {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .ah-row-drill {
    align-self: center;
  }

  .ah-more-wrap {
    display: flex;
    justify-content: center;
    padding-top: 2px;
  }

  .ah-more-btn {
    max-width: 100%;
  }

  @container (max-width: 400px) {
    .ah-row {
      grid-template-columns: 28px minmax(0, 1fr) auto;
      padding: 8px;
      gap: 6px 8px;
    }

    .ah-time {
      grid-column: 2 / -1;
      grid-row: 1;
      min-width: 0;
    }

    .ah-icon {
      grid-column: 1;
      grid-row: 1 / span 2;
      align-self: start;
      margin-top: 2px;
    }

    .ah-main {
      grid-column: 2;
      grid-row: 2;
    }

    .ah-row-drill {
      grid-column: 3;
      grid-row: 1 / span 2;
    }

    .ah-zone-select {
      flex: 1 1 100%;
    }
  }

  @media (forced-colors: active) {
    .ah-banner,
    .ah-prio,
    .ah-row {
      border: 1px solid CanvasText;
    }

    .ah-banner {
      border-inline-start-width: 3px;
    }

    button.ah-row.is-clickable {
      border-color: ButtonBorder;
    }

    .ah-prio-dot {
      forced-color-adjust: none;
      border: 1px solid CanvasText;
    }

    .kc-chip.is-active .ah-filter-count,
    .kc-chip.is-filter[aria-pressed="true"] .ah-filter-count {
      color: HighlightText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ah-timeline,
    button.ah-row.is-clickable {
      transition: none;
    }
  }
`;
