/**
 * Base shell, toolbar, run-overview, skeleton, and responsive layout styles
 * for `custom:kraut-control-journal-card`.
 */

import { css } from "lit";

export const JOURNAL_BASE_STYLES = css`
  ha-card {
    container-name: jr-card;
    padding: 14px 16px 13px;
    --jr-primary-text: color-mix(in srgb, var(--primary-color, #03a9f4) 56%, var(--primary-text-color));
    --jr-primary-icon: color-mix(in srgb, var(--primary-color, #03a9f4) 68%, var(--primary-text-color));
    --jr-muted-on-subtle: color-mix(in srgb, var(--secondary-text-color) 70%, var(--primary-text-color));
  }

  .jr-sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  ha-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
  }

  .jr-spin {
    animation: jr-spin 0.9s linear infinite;
  }

  @keyframes jr-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Layer 1: Clean Run Selector & Compact Primary Action Bar */
  .jr-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }

  .jr-select {
    flex: 1 1 240px;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 600;
  }

  .jr-toolbar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: nowrap;
    margin-left: auto;
  }

  .jr-toolbar-actions .kc-btn-tonal {
    min-height: 40px;
    height: 40px;
    padding: 7px 14px 5px;
    white-space: nowrap;
  }

  .jr-toolbar-actions .kc-icon-btn {
    width: 40px;
    height: 40px;
  }

  .jr-toolbar-actions .kc-icon-btn.is-active,
  .jr-view-controls .kc-icon-btn.is-active {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 52%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, transparent);
    color: var(--jr-primary-icon);
  }

  .jr-snap-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .jr-snap-wrap kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: 0px;
  }

  /* Layer 2: Unified Run Overview (Flat Info Strip + Sleek Phase Progress Bar) */
  .jr-run-summary {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-bottom: 11px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .jr-run-identity {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    font-size: var(--kc-font-s);
    line-height: 1.4;
    color: var(--secondary-text-color);
  }

  .jr-status-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--secondary-text-color);
    flex-shrink: 0;
  }

  .jr-status-dot.is-active {
    background: var(--success-color, #43a047);
  }

  .jr-meta-inline {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .jr-meta-inline strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .jr-meta-inline ha-icon {
    --mdc-icon-size: 14px;
    opacity: 0.78;
  }

  .jr-genetics-inline ha-icon {
    color: color-mix(in srgb, #10b981 62%, var(--primary-text-color));
    opacity: 1;
  }

  .jr-genetics-inline.is-auto ha-icon {
    color: #8b5cf6;
    opacity: 1;
  }

  .jr-run-facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 14px;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--secondary-text-color);
  }

  .jr-fact {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .jr-fact ha-icon {
    --mdc-icon-size: 14px;
    opacity: 0.78;
  }

  .jr-fact.is-efficiency {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .jr-fact.is-efficiency ha-icon {
    color: var(--success-color, #43a047);
    opacity: 1;
  }

  /* Sleek Pill-Segmented Phase Progress Bar inside Run Overview */
  .jr-phase-progress {
    margin-top: 6px;
  }

  .jr-macro-bar {
    display: flex;
    align-items: center;
    width: 100%;
    height: 10px;
    gap: 3px;
  }

  .jr-macro-seg {
    position: relative;
    border: none;
    padding: 0;
    height: 10px;
    border-radius: var(--kc-radius-pill);
    cursor: pointer;
    transition: filter 0.14s ease, opacity 0.14s ease, transform 0.14s ease;
  }

  /* Expand vertical touch/click hit area to >= 26px without thickening the sleek bar */
  .jr-macro-seg::after {
    content: "";
    position: absolute;
    inset: -8px 0;
  }

  .jr-macro-seg:hover {
    filter: brightness(1.08);
    transform: scaleY(1.18);
  }

  .jr-macro-seg.is-dimmed {
    opacity: 0.28;
  }

  .jr-macro-seg.is-selected {
    transform: scaleY(1.25);
    box-shadow: 0 0 0 2px var(--kc-surface-card), 0 0 0 3.5px var(--primary-color, #03a9f4);
    z-index: 1;
  }

  .jr-macro-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
    margin-top: 7px;
    margin-left: -6px;
  }

  .jr-phase-legend-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--primary-text-color);
    border-radius: var(--kc-radius-s);
    padding: 3px 6px;
    min-height: 28px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
  }

  .jr-phase-legend-btn:hover {
    background: var(--kc-hover-bg);
  }

  .jr-phase-legend-btn.is-dimmed {
    color: var(--secondary-text-color);
  }

  .jr-phase-legend-btn.is-dimmed .jr-dot {
    opacity: 0.55;
  }

  .jr-phase-legend-btn.is-selected {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
    font-weight: 600;
  }

  .jr-phase-legend-dur {
    color: var(--secondary-text-color);
  }

  .jr-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--cat-color, var(--primary-color, #03a9f4));
    display: inline-block;
    flex-shrink: 0;
  }


  /* Feedback Alert & Closing Notes (alert body uses KC_ALERT_STYLES .kc-alert-body) */
  .jr-feedback {
    margin-top: 0;
    margin-bottom: 12px;
  }

  .jr-run-notes {
    padding: 8px 12px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    border-left: 3px solid var(--primary-color, #03a9f4);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    margin-bottom: 12px;
    white-space: pre-wrap;
  }


  /* Resilient Empty / Skeleton States */
  .jr-empty-block {
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px 12px;
    text-align: center;
  }

  .jr-empty-block > ha-icon {
    --mdc-icon-size: 28px;
    opacity: 0.65;
  }

  .jr-empty-block > span {
    max-width: 360px;
  }

  .jr-skel-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .jr-skel-rows {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 6px;
  }

  .jr-skel-entry {
    display: flex;
    align-items: center;
    gap: 12px;
  }
`;

/**
 * Container-query breakpoints and reduced-motion overrides for the Journal card.
 * Kept separate so `styles.ts` always loads them AFTER panels and timeline base rules.
 */
export const JOURNAL_RESPONSIVE_STYLES = css`
  /* Container-Query Responsive Breakpoints */
  @container jr-card (max-width: 520px) {
    .jr-inline-photos {
      max-width: 126px;
    }
    .jr-inline-photo.is-multi {
      flex: 0 0 54px;
      width: 54px;
      height: 40px;
    }
    .jr-select {
      flex: 1 0 100%;
    }
    .jr-toolbar-actions {
      width: 100%;
      margin-left: 0;
    }
    .jr-new-entry-btn {
      flex: 1 1 auto;
    }
    .jr-tabs {
      flex: 1 0 100%;
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .jr-tabs .kc-seg-btn {
      padding-inline: 5px;
      gap: 5px;
    }
    .jr-view-controls {
      width: 100%;
      margin-left: 0;
      justify-content: flex-end;
    }
    .jr-export-actions {
      width: 100%;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .jr-export-actions > button {
      flex: 1 1 0;
    }
    .jr-export-actions > .jr-zip-wrap {
      flex: 1 1 auto;
    }
    .jr-export-actions > .jr-zip-wrap > button {
      flex: 1 1 auto;
    }
  }

  @container jr-card (max-width: 480px) {
    .jr-item:not(.is-phase):not(.is-editing) {
      display: grid;
      grid-template-columns: 36px minmax(0, 1fr) auto;
      column-gap: 10px;
      row-gap: 2px;
      align-items: start;
    }
    .jr-item:not(.is-phase):not(.is-editing) .jr-item-icon {
      grid-column: 1;
      grid-row: 1;
    }
    .jr-item:not(.is-phase):not(.is-editing) .jr-item-body {
      grid-column: 2;
      grid-row: 1;
    }
    .jr-item:not(.is-phase):not(.is-editing):not(:has(> .jr-inline-photo)) .jr-item-body {
      grid-column: 2 / -1;
    }
    .jr-item:not(.is-phase):not(.is-editing) > .jr-inline-photo {
      grid-column: 3;
      grid-row: 1;
      width: 72px;
      height: 54px;
      align-self: center;
    }
    .jr-item:not(.is-phase):not(.is-editing) > .jr-inline-photos {
      grid-column: 2 / -1;
      grid-row: 2;
      max-width: none;
      justify-content: flex-start;
      margin-top: 4px;
    }
    .jr-item:not(.is-phase):not(.is-editing) .jr-item-actions {
      grid-column: 2 / -1;
      grid-row: 2;
      flex-direction: row;
      justify-content: flex-end;
      width: auto;
      gap: 4px;
    }
    .jr-item:not(.is-phase):not(.is-editing):has(> .jr-inline-photos) .jr-item-actions {
      grid-row: 3;
    }
  }

  @container jr-card (min-width: 560px) {
    .jr-form-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .jr-photo-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @container jr-card (min-width: 760px) {
    .jr-photo-grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .jr-inline-photo {
      flex: 0 0 92px;
      width: 92px;
      height: 66px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .jr-spin {
      animation: none;
    }
    .jr-cat-pill,
    .jr-macro-seg,
    .jr-phase-legend-btn,
    .jr-cal-cell,
    .jr-photo-card,
    .jr-photo-img,
    .jr-inline-photo,
    .jr-row-icon-btn {
      transition: none;
    }
  }
`;
