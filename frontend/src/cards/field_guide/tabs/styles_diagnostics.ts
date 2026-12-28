/**
 * Lazy-loaded CSS for the Field Guide Leaf Diagnostics & Pest Triage tab.
 */

import { css } from "lit";

export const DIAGNOSTICS_TAB_STYLES = css`
  /* Overlay autocomplete hits above the triage workspace so typing causes 0px vertical shift. */
  .diag-search-block {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 12px;
    min-width: 0;
  }
  .diag-search-results {
    box-sizing: border-box;
    position: absolute;
    top: calc(100% + 6px);
    inset-inline: 0;
    z-index: 25;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr));
    gap: 6px;
    max-height: 210px;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 6px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
  }
  .diag-search-hit-item {
    min-width: 0;
  }
  .diag-search-hit {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 44px;
    height: 100%;
    margin: 0;
    padding: 6px 8px;
    border-radius: var(--kc-radius-s);
    border: 1px solid transparent;
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font: inherit;
    text-align: start;
    cursor: pointer;
    min-width: 0;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  .diag-search-hit:hover,
  .diag-search-hit.is-active {
    border-color: var(--kc-primary-icon);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, var(--kc-surface-card));
  }
  /* Inset focus ring inside overflow-y: auto list so scrolled hits never clip the outline. */
  .diag-search-hit:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }
  .diag-search-hit-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 auto;
    min-width: 0;
  }
  .diag-search-hit-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
    line-height: 1.3;
    overflow-wrap: break-word;
  }
  .diag-search-hit-meta {
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
    line-height: 1.25;
    overflow-wrap: break-word;
  }
  .diag-search-empty {
    box-sizing: border-box;
    position: absolute;
    top: calc(100% + 6px);
    inset-inline: 0;
    z-index: 25;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-text-muted);
    overflow-wrap: break-word;
    --mdc-icon-size: 16px;
  }
  .diag-search-empty ha-icon {
    flex-shrink: 0;
  }
  .diag-step-label {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--kc-text-muted);
    margin: 0 0 6px;
    min-width: 0;
    overflow-wrap: break-word;
  }
  .diag-zone-section {
    margin-bottom: 4px;
    min-width: 0;
  }
  .diag-zone-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .diag-zone-svg-wrap {
    width: 44px;
    height: 54px;
    padding: 3px;
    box-sizing: border-box;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .diag-zone-svg-wrap .zone-svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .kc-segmented.diag-zone-seg {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
  }
  .kc-seg-btn.diag-zone-btn {
    flex: 1 1 auto;
    min-height: 36px;
    padding-block: 6px 4px;
    padding-inline: 8px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
    text-align: center;
    overflow-wrap: break-word;
  }
  .kc-seg-btn.diag-zone-btn.is-active,
  .kc-seg-btn.diag-zone-btn[aria-pressed="true"] {
    border-color: var(--kc-primary-icon);
  }
  .kc-seg-btn.diag-zone-btn:focus-visible {
    position: relative;
    z-index: 1;
  }
  @container (max-width: 560px) {
    .diag-zone-section {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      grid-template-areas:
        "svg label"
        "seg seg";
      align-items: center;
      gap: 6px 8px;
    }
    .diag-zone-section .diag-step-label {
      grid-area: label;
      margin: 0;
    }
    .diag-zone-bar {
      display: contents;
    }
    .diag-zone-svg-wrap {
      grid-area: svg;
      width: 32px;
      height: 40px;
      padding: 2px;
      border-radius: var(--kc-radius-s);
    }
    .kc-segmented.diag-zone-seg {
      grid-area: seg;
      width: 100%;
      box-sizing: border-box;
    }
    .kc-seg-btn.diag-zone-btn {
      white-space: normal;
      min-height: 36px;
      padding-block: 6px 4px;
      padding-inline: 7px;
      line-height: 1.25;
    }
  }
  .diag-workspace {
    display: grid;
    grid-template-columns: minmax(248px, 34%) minmax(0, 1fr);
    gap: 14px;
    align-items: start;
    margin-top: 12px;
  }
  .diag-sym-col {
    min-width: 0;
  }
  .diag-sym-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 8px;
    margin-bottom: 6px;
  }
  .diag-sym-head .diag-step-label {
    margin: 0;
  }
  .diag-sym-counter {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .diag-sym-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border-top: 1px solid var(--kc-divider);
    padding-top: 6px;
  }
  .diag-sym-item {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 44px;
    margin: 0;
    padding: 7px 9px;
    border-radius: var(--kc-radius-m);
    border: 1px solid transparent;
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  .diag-sym-item:hover:not(.active, [aria-pressed="true"]) {
    background: var(--kc-hover-bg);
  }
  .diag-sym-item.active,
  .diag-sym-item[aria-pressed="true"] {
    border-color: var(--kc-primary-icon);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
  }
  /* Inset focus ring so horizontal overflow-x scrolling on narrow cards never clips the outline. */
  .diag-sym-item:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }
  .diag-sym-thumb {
    width: 50px;
    height: 40px;
    flex-shrink: 0;
    display: block;
  }
  .diag-sym-thumb .symptom-svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .diag-sym-label {
    font-size: var(--kc-font-s);
    line-height: 1.35;
    font-weight: 500;
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: break-word;
  }
  .diag-sym-item.active .diag-sym-label,
  .diag-sym-item[aria-pressed="true"] .diag-sym-label {
    font-weight: 600;
  }
  @container (max-width: 679px) {
    .diag-workspace {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
      margin-top: 10px;
    }
    .diag-sym-col,
    .diag-sym-strip-wrap {
      width: 100%;
      max-width: 100%;
      min-width: 0;
    }
    .diag-sym-list {
      flex-direction: row;
      align-items: stretch;
      gap: 8px;
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
      scroll-snap-type: x proximity;
      scroll-padding-inline: 28px;
      border-top: none;
      padding: 2px 0 4px;
    }
    .diag-sym-list::-webkit-scrollbar {
      display: none;
    }
    .diag-sym-item {
      flex: 0 0 auto;
      width: min(100%, clamp(210px, 74cqi, 252px));
      scroll-snap-align: center;
      padding: 7px 10px;
      border: 1px solid var(--kc-divider);
      background: var(--kc-surface-recessed);
    }
    .diag-sym-item.active,
    .diag-sym-item[aria-pressed="true"] {
      border-color: var(--kc-primary-icon);
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 13%, var(--kc-surface-card));
    }
    /* Match (0,3,0) specificity to override .fg-scroll-strip-mobile-only .fg-scroll-strip-btn (display: none). */
    .diag-sym-strip-wrap .fg-scroll-strip-btn.diag-sym-scroll {
      top: 2px;
      bottom: 4px;
      display: inline-flex;
      justify-content: center;
      padding: 0;
      color: var(--kc-text-muted);
    }
    /* Physical outer radii match the physical left/right-pinned fade chevrons in both LTR and RTL. */
    .diag-sym-strip-wrap .diag-sym-scroll.fg-scroll-strip-btn-left {
      border-radius: var(--kc-radius-m) 0 0 var(--kc-radius-m);
    }
    .diag-sym-strip-wrap .diag-sym-scroll.fg-scroll-strip-btn-right {
      border-radius: 0 var(--kc-radius-m) var(--kc-radius-m) 0;
    }
  }
  .diag-detail {
    box-sizing: border-box;
    container-type: inline-size;
    container-name: diag-detail;
    margin-top: 0;
    padding: 14px 16px;
    border: 1px solid var(--kc-divider);
    border-radius: var(--kc-radius-l);
    background: var(--kc-surface-recessed);
    min-width: 0;
  }
  @container (max-width: 520px) {
    .diag-detail {
      padding: 12px;
    }
  }
  .diag-detail-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 10px;
  }
  .diag-detail-title-wrap {
    min-width: 0;
    flex: 1 1 200px;
  }
  .diag-detail .eyebrow {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--kc-text-muted);
    margin-bottom: 2px;
  }
  .diag-detail .result-title {
    font-size: var(--kc-font-l, 1rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: break-word;
    text-wrap: balance;
  }
  .kc-badge.diag-tag-badge {
    align-self: flex-start;
    flex-shrink: 0;
    background: var(--kc-surface-card);
    text-align: start;
    overflow-wrap: break-word;
  }
  .diag-detail code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: max(var(--kc-font-xs), 0.875em);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    padding: 1px 4px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--primary-text-color, #212121) 7%, transparent);
    overflow-wrap: anywhere;
  }
  .diag-detail a:not(.diag-chapter-link) {
    color: var(--kc-primary-text);
    text-decoration: underline;
    text-underline-offset: 2px;
    overflow-wrap: anywhere;
  }
  .diag-overview {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    margin: 0 0 12px;
  }
  .diag-why-col {
    flex: 1;
    min-width: 0;
  }
  .diag-section {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }
  .diag-section-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    margin: 0 0 6px;
    overflow-wrap: break-word;
    --mdc-icon-size: 16px;
  }
  .diag-section-head ha-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }
  .diag-body-text {
    margin: 0;
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }
  .diag-check-list {
    margin: 6px 0 0;
    padding-inline-start: 18px;
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }
  .diag-check-list li:not(:last-child) {
    margin-bottom: 4px;
  }
  .diag-check-list li::marker {
    color: var(--kc-text-muted);
  }
  .diag-action-box {
    box-sizing: border-box;
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 28%, var(--kc-divider));
    border-inline-start: 3px solid var(--kc-primary-icon);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, var(--kc-surface-card));
  }
  .diag-confused {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }
  .diag-section-head.diag-muted-head,
  .diag-section-head.diag-muted-head ha-icon {
    color: var(--kc-text-muted);
  }
  .diag-body-text.diag-muted-text {
    color: var(--kc-text-muted);
    font-size: var(--kc-font-s);
  }
  .diag-result-footer {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .diag-note-row {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-text-muted);
    --mdc-icon-size: 16px;
  }
  .diag-note-row > span {
    min-width: 0;
    overflow-wrap: break-word;
  }
  .diag-note-row ha-icon {
    color: color-mix(in srgb, var(--success-color, #43a047) 72%, var(--primary-text-color, #212121));
    flex-shrink: 0;
    margin-top: 1px;
  }
  .diag-footer-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  .kc-btn-tonal.diag-ask-ai-btn {
    max-width: 100%;
    border-color: var(--kc-primary-icon);
    text-align: start;
    overflow-wrap: break-word;
  }
  .kc-btn-tonal.diag-ask-ai-btn:hover:where(:not(:disabled)) {
    border-color: var(--kc-primary-icon);
  }
  .fg-ext-link.diag-chapter-link {
    display: inline-block;
    box-sizing: border-box;
    min-height: 28px;
    margin: 0;
    padding-block: 5px;
    border-radius: var(--kc-radius-s);
    line-height: 1.4;
    color: var(--kc-primary-text);
    max-width: 100%;
    overflow-wrap: break-word;
  }
  .diag-chapter-link:dir(rtl) .fg-ext-icon[icon="mdi:chevron-right"],
  :host(:dir(rtl)) .diag-chapter-link .fg-ext-icon[icon="mdi:chevron-right"] {
    scale: -1 1;
  }
  .fg-live-strip.diag-live-strip {
    margin: 6px 0 8px;
  }
  .fg-live-strip-head.diag-live-head {
    align-items: flex-start;
    color: var(--kc-text-muted);
  }
  .fg-live-strip-head.diag-live-head ha-icon {
    margin-top: 1px;
    color: var(--kc-primary-icon);
  }
  .diag-live-strip .fg-live-chip.diag-live-chip {
    text-align: start;
  }
  .diag-live-strip .fg-live-chip.diag-live-chip.is-clickable:hover {
    border-color: var(--kc-primary-icon);
  }
  .diag-live-strip .fg-live-chip.diag-live-chip .fg-live-label,
  .diag-live-strip .fg-live-chip.diag-live-chip .fg-live-ext {
    color: var(--kc-text-muted);
  }
  .diag-live-strip .fg-live-chip.diag-live-chip.is-clickable:hover .fg-live-ext {
    color: var(--kc-primary-icon);
  }
  .symptom-svg-card {
    width: 132px;
    flex-shrink: 0;
    text-align: center;
  }
  .symptom-svg {
    display: block;
    margin: 0 auto;
    max-width: 100%;
    height: auto;
  }
  .symptom-svg-caption {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--kc-text-muted);
    margin-top: 5px;
    overflow-wrap: break-word;
  }
  /* Query the detail pane itself so narrow 2-column splits stack before crushing prose. */
  @container diag-detail (max-width: 440px) {
    .diag-overview {
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
    }
    .symptom-svg-card {
      width: 100%;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
      text-align: start;
    }
    .symptom-svg-card .symptom-svg {
      width: 96px;
      max-width: 100%;
      height: 77px;
      margin: 0;
      flex-shrink: 0;
    }
    .symptom-svg-caption {
      margin-top: 0;
      flex: 1 1 120px;
      min-width: 0;
    }
  }
  @media (pointer: coarse) {
    .kc-seg-btn.diag-zone-btn {
      min-height: 40px;
    }
    .fg-ext-link.diag-chapter-link {
      min-height: 36px;
      padding-block: 9px;
    }
    .diag-live-strip .fg-live-chip.diag-live-chip.is-clickable {
      min-height: 36px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .diag-search-hit,
    .diag-sym-item {
      transition: none;
    }
  }
  /* Preserve floating dropdowns, active triage selections, scroll buttons, and callout stripes in High Contrast Mode. */
  @media (forced-colors: active) {
    .diag-search-results,
    .diag-search-empty,
    .diag-zone-svg-wrap {
      border-color: CanvasText;
    }
    .diag-search-hit:hover {
      border-color: Highlight;
    }
    .diag-search-hit.is-active,
    .kc-seg-btn.diag-zone-btn.is-active,
    .kc-seg-btn.diag-zone-btn[aria-pressed="true"],
    .diag-sym-item.active,
    .diag-sym-item[aria-pressed="true"] {
      background: Highlight;
      border-color: Highlight;
      color: HighlightText;
    }
    .diag-search-hit.is-active .diag-search-hit-label,
    .diag-search-hit.is-active .diag-search-hit-meta,
    .diag-sym-item.active .diag-sym-label,
    .diag-sym-item[aria-pressed="true"] .diag-sym-label {
      color: HighlightText;
    }
    .diag-search-hit.is-active:focus-visible,
    .diag-sym-item.active:focus-visible,
    .diag-sym-item[aria-pressed="true"]:focus-visible {
      outline: 2px solid HighlightText;
      outline-offset: -4px;
    }
    .diag-sym-strip-wrap .fg-scroll-strip-btn.diag-sym-scroll {
      background: Canvas;
      border: 1px solid ButtonText;
      color: ButtonText;
    }
    .diag-action-box {
      border-color: CanvasText;
      border-inline-start-color: Highlight;
    }
    .diag-live-strip .fg-live-dot {
      background: CanvasText;
      border: 1px solid CanvasText;
    }
  }
`;
