/**
 * Base shell, toolbar, run-overview, skeleton, and responsive layout styles
 * for `custom:kraut-control-journal-card`.
 */

import { css } from "lit";

export const JOURNAL_BASE_STYLES = css`
  ha-card {
    container-name: jr-card;
    padding: 14px 16px;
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
    min-width: 0;
    max-width: 100%;
    margin-inline-start: auto;
  }

  .jr-toolbar-actions .kc-btn-tonal {
    min-width: 0;
    min-height: 40px;
    white-space: nowrap;
  }

  .jr-toolbar-actions .kc-btn-tonal > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-box: normal;
  }

  .jr-toolbar-actions .kc-icon-btn {
    width: 40px;
    height: 40px;
  }

  .jr-toolbar-actions .kc-icon-btn.is-active,
  .jr-view-controls .kc-icon-btn.is-active,
  .jr-meta-edit-btn.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--kc-primary-accent);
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
  }

  /* Mobile-only quick jump to the sibling Run & Maintenance card stacked below on narrow viewports. */
  .jr-jump-run-btn {
    display: none;
    min-width: 0;
    padding-inline: 10px;
    white-space: nowrap;
  }

  .jr-jump-run-btn ha-icon {
    --mdc-icon-size: 14px;
    color: var(--kc-primary-accent);
  }

  @media (max-width: 870px) {
    .jr-jump-run-btn {
      display: inline-flex;
    }
  }

  /* Layer 2: Calm Run Overview (1-Line Metadata + Conditional Facts + Sleek Phase Progress Bar) */
  .jr-run-summary {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-bottom: 11px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .jr-run-identity-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .jr-run-identity {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
    min-width: 0;
    flex: 1 1 auto;
    font-size: var(--kc-font-s);
    line-height: 1.4;
    color: var(--kc-subtle-muted);
  }

  .jr-meta-sep {
    color: var(--kc-subtle-muted);
    opacity: 0.65;
    user-select: none;
  }

  .jr-meta-edit-btn {
    width: 30px;
    height: 30px;
    border: none;
    background: transparent;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 16px;
  }

  .jr-status-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    font-weight: 600;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .jr-status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .jr-status-dot.is-active {
    background: var(--success-color, #43a047);
  }

  .jr-meta-inline {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .jr-meta-inline strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .jr-genetics-inline {
    color: var(--primary-text-color, #212121);
    color: color-mix(in srgb, var(--kc-accent-emerald, #10b981) 50%, var(--primary-text-color, #212121));
    font-weight: 500;
  }

  .jr-genetics-inline.is-auto {
    color: var(--primary-text-color, #212121);
    color: color-mix(in srgb, var(--kc-accent-violet, #8b5cf6) 62%, var(--primary-text-color, #212121));
  }

  .jr-mother-badge {
    gap: 3px;
    background: var(--kc-tint-ok);
    color: var(--primary-text-color);
    font-weight: 600;
    --mdc-icon-size: 13px;
  }

  .jr-mother-badge ha-icon {
    color: var(--primary-text-color, #212121);
    color: color-mix(in srgb, var(--kc-accent-emerald, #10b981) 70%, var(--primary-text-color, #212121));
  }

  .jr-lineage-inline {
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .jr-cuttings-fact {
    font-weight: 500;
  }

  .jr-run-facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--kc-subtle-muted);
  }

  .jr-fact {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .jr-fact.is-efficiency {
    font-weight: 600;
    color: var(--primary-text-color, #212121);
    color: color-mix(in srgb, var(--success-color, #43a047) 52%, var(--primary-text-color, #212121));
  }

  /* Sleek Pill-Segmented Phase Progress Bar inside Run Overview */
  .jr-phase-progress {
    margin-top: 2px;
  }

  .jr-macro-bar {
    display: flex;
    align-items: center;
    width: 100%;
    height: 8px;
    gap: 3px;
  }

  .jr-macro-seg {
    appearance: none;
    box-sizing: border-box;
    position: relative;
    margin: 0;
    min-width: 0;
    border: none;
    padding: 0;
    height: 8px;
    border-radius: var(--kc-radius-pill);
    font: inherit;
    cursor: pointer;
    /* Frame bright Light-mode phase fills (#84cc16/#22c55e/#f59e0b) with a subtle contrast hairline. */
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color, #212121) 18%, transparent);
    transition:
      filter var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      opacity var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      transform var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  /* Expand vertical touch/click hit area to >= 26px without thickening the sleek bar */
  .jr-macro-seg::after {
    content: "";
    position: absolute;
    inset: -9px 0;
  }

  .jr-macro-seg:hover {
    filter: brightness(1.08);
    transform: scaleY(1.22);
  }

  /* Elevate focused segment above adjacent .is-selected (z-index: 1) halos so focus ring never clips. */
  .jr-macro-seg:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 3px;
    z-index: 2;
  }

  .jr-macro-seg.is-dimmed {
    opacity: 0.28;
  }

  .jr-macro-seg.is-dimmed:hover,
  .jr-macro-seg.is-dimmed:focus-visible {
    opacity: 0.72;
  }

  .jr-macro-seg.is-selected {
    transform: scaleY(1.3);
    box-shadow:
      inset 0 0 0 1px rgba(0, 0, 0, 0.18),
      0 0 0 2px var(--kc-surface-card),
      0 0 0 3.5px var(--kc-primary-accent);
    box-shadow:
      inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color, #212121) 18%, transparent),
      0 0 0 2px var(--kc-surface-card),
      0 0 0 3.5px var(--kc-primary-accent);
    z-index: 1;
  }

  /* Feedback Alert & Closing Notes (alert body uses KC_ALERT_STYLES .kc-alert-body) */
  .jr-feedback {
    margin-top: 0;
    margin-bottom: 12px;
  }

  .jr-run-notes {
    box-sizing: border-box;
    min-width: 0;
    padding: 9px 12px;
    border-radius: var(--kc-radius-s);
    border: none;
    border-inline-start: 3px solid var(--kc-primary-accent);
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    margin-bottom: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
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
  }

  .jr-empty-block > span {
    max-width: 360px;
  }

  .jr-skel-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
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

  /* Forced Colors Mode strips background fills and box-shadow halos; preserve segment & note geometry. */
  @media (forced-colors: active) {
    .jr-macro-seg {
      border: 1px solid CanvasText;
    }
    .jr-macro-seg.is-selected {
      outline: 2px solid Highlight;
      outline-offset: 2px;
    }
    .jr-run-notes {
      border: 1px solid CanvasText;
      border-inline-start-width: 3px;
    }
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
      margin-inline-start: 0;
    }
    .jr-new-entry-btn {
      flex: 1 1 auto;
      min-width: 0;
    }
    .jr-tabs {
      flex: 1 0 100%;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .jr-tabs .kc-seg-btn {
      min-width: 0;
      overflow: hidden;
      padding-inline: 5px;
      gap: 5px;
    }
    .jr-view-controls {
      width: 100%;
      flex-wrap: wrap;
      margin-inline-start: 0;
      justify-content: flex-end;
    }
    .jr-export-actions {
      width: 100%;
    }
    .jr-export-actions > button {
      flex: 1 1 0;
    }
    .jr-export-actions > .jr-zip-wrap {
      flex: 1 1 auto;
      min-width: 0;
      max-width: 100%;
    }
    .jr-export-actions > .jr-zip-wrap > button {
      flex: 1 1 auto;
    }
  }

  @container jr-card (max-width: 480px) {
    .jr-item:not(.is-editing):not(.is-phase-header) {
      display: grid;
      grid-template-columns: 32px minmax(0, 1fr) auto;
      column-gap: 10px;
      row-gap: 4px;
      align-items: start;
    }
    .jr-item:not(.is-editing):not(.is-phase-header) .jr-item-icon {
      grid-column: 1;
      grid-row: 1;
    }
    .jr-item:not(.is-editing):not(.is-phase-header) .jr-item-body {
      grid-column: 2;
      grid-row: 1;
    }
    .jr-item:not(.is-editing):not(.is-phase-header) > .jr-item-menu-wrap {
      grid-column: 3;
      grid-row: 1;
    }
    .jr-item:not(.is-editing):not(.is-phase-header) > .jr-inline-photo {
      grid-column: 2 / -1;
      grid-row: 2;
      width: 96px;
      height: 68px;
      align-self: start;
      margin-top: 2px;
    }
    .jr-item:not(.is-editing):not(.is-phase-header) > .jr-inline-photos {
      grid-column: 2 / -1;
      grid-row: 2;
      max-width: none;
      justify-content: flex-start;
      margin-top: 2px;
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
      flex: 0 0 84px;
      width: 84px;
      height: 62px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .jr-spin,
    .jr-row-menu {
      animation: none;
    }
    .jr-cat-pill,
    .jr-more-tags-btn,
    .jr-macro-seg,
    .jr-cal-cell,
    .jr-photo-card,
    .jr-photo-img,
    .jr-inline-photo,
    .jr-item,
    .jr-item.is-highlighted,
    .jr-row-menu-btn,
    .jr-row-menu-item {
      transition: none;
    }
    .jr-macro-seg:hover:not(.is-selected),
    .jr-photo-card:hover .jr-photo-img {
      transform: none;
    }
  }
`;
