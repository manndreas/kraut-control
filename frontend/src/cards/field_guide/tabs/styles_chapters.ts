/**
 * Lazy-loaded CSS for the Field Guide Handbook & Glossary tab.
 */

import { css } from "lit";

export const CHAPTERS_TAB_STYLES = css`
  /* Handbook & Glossary tab */
  .hb-workspace {
    min-width: 0;
  }
  .hb-toolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }
  .hb-mode-seg {
    flex: 0 0 auto;
    min-height: 40px;
    flex-wrap: nowrap;
  }
  .hb-mode-btn {
    min-height: 32px;
    padding: 4px 11px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
    --mdc-icon-size: 16px;
  }
  .hb-mode-btn ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    transition: color 0.15s ease;
  }
  .hb-mode-btn:hover:not(.is-active) ha-icon {
    color: var(--primary-text-color);
  }
  .hb-mode-btn.is-active ha-icon {
    color: var(--primary-color, #03a9f4);
  }
  .hb-search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1 1 260px;
    min-width: 0;
  }
  .hb-search-wrap {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
  }
  .hb-search-icon {
    position: absolute;
    left: 11px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--secondary-text-color);
    pointer-events: none;
    --mdc-icon-size: 18px;
  }
  .hb-search-input {
    padding-left: 36px;
    padding-right: 12px;
  }
  .hb-search-input.has-clear {
    padding-right: 36px;
  }
  .hb-search-input::-webkit-search-decoration,
  .hb-search-input::-webkit-search-cancel-button,
  .hb-search-input::-webkit-search-results-button,
  .hb-search-input::-webkit-search-results-decoration {
    -webkit-appearance: none;
    appearance: none;
  }
  .hb-search-clear {
    appearance: none;
    position: absolute;
    right: 5px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .hb-search-clear:hover {
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .hb-search-count {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }
  @container (max-width: 639px) {
    .hb-toolbar {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
    }
    .hb-mode-seg {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      width: 100%;
    }
    .hb-mode-btn {
      padding: 4px 8px;
    }
    .hb-search-row {
      flex: 0 0 auto;
      width: 100%;
    }
  }
  .hb-cat-strip-wrap {
    position: relative;
    margin-bottom: 10px;
  }
  .hb-cat-scroll {
    display: none;
  }
  .glossary-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .hb-cat-chip {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 28px;
    padding: 4px 11px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }
  .hb-cat-chip:hover:not(.is-active) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .hb-cat-chip.is-active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }
  @container (max-width: 560px) {
    .hb-cat-strip-wrap {
      width: 100%;
      max-width: 100%;
      min-width: 0;
    }
    .glossary-cat-pills {
      flex-wrap: nowrap;
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
      scroll-snap-type: x proximity;
      scroll-padding-inline: 28px;
      padding: 2px;
    }
    .glossary-cat-pills::-webkit-scrollbar {
      display: none;
    }
    .hb-cat-chip {
      flex: 0 0 auto;
      white-space: nowrap;
      min-height: 32px;
      padding: 4px 12px;
      scroll-snap-align: center;
    }
    .hb-cat-scroll {
      appearance: none;
      position: absolute;
      top: 0;
      bottom: 0;
      z-index: 2;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      padding: 0;
      border: none;
      color: var(--secondary-text-color);
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      --mdc-icon-size: 18px;
      transition: opacity 0.15s ease, color 0.15s ease;
    }
    .hb-cat-scroll-left {
      left: 0;
      justify-content: flex-start;
      padding-left: 2px;
      background: linear-gradient(to right, var(--kc-surface-card) 66%, transparent);
    }
    .hb-cat-scroll-right {
      right: 0;
      justify-content: flex-end;
      padding-right: 2px;
      background: linear-gradient(to left, var(--kc-surface-card) 66%, transparent);
    }
    .hb-cat-strip-wrap.can-scroll-left .hb-cat-scroll-left,
    .hb-cat-strip-wrap.can-scroll-right .hb-cat-scroll-right {
      opacity: 1;
      pointer-events: auto;
    }
    .hb-cat-scroll:hover {
      color: var(--primary-text-color);
    }
  }
  /* Single-column divider lists for Handbook chapters & Glossary */
  .chapter-list {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--kc-divider);
  }
  .chapter-row,
  .glossary-row {
    padding: 11px 4px;
    border-bottom: 1px solid var(--kc-divider);
    transition: background-color 0.12s ease;
  }
  .chapter-row:last-child,
  .glossary-row:last-child {
    border-bottom: none;
  }
  .chapter-row:hover,
  .glossary-row:hover {
    background: color-mix(in srgb, var(--primary-text-color) 3.5%, transparent);
  }
  .chapter-row {
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr) auto;
    grid-template-areas:
      "icon title link"
      ". points points";
    align-items: center;
    column-gap: 12px;
    row-gap: 4px;
  }
  .chapter-icon-wrap {
    grid-area: icon;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 24%, var(--kc-divider));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, var(--kc-surface-card));
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
    --mdc-icon-size: 18px;
  }
  .chapter-heading {
    grid-area: title;
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 5px;
    min-width: 0;
  }
  .chapter-num {
    font-size: var(--kc-font-s);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: var(--kc-lh-tight);
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }
  .chapter-sep {
    font-size: var(--kc-font-s);
    color: var(--secondary-text-color);
    opacity: 0.55;
    flex-shrink: 0;
  }
  .chapter-title {
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    min-width: 0;
  }
  .chapter-link {
    grid-area: link;
    justify-self: end;
    white-space: nowrap;
  }
  .chapter-points {
    grid-area: points;
    margin: 2px 0 0;
    padding-left: 16px;
    font-size: var(--kc-font-s);
    line-height: 1.48;
    color: var(--primary-text-color);
    min-width: 0;
  }
  .chapter-points li {
    margin-bottom: 3px;
  }
  .chapter-points li:last-child {
    margin-bottom: 0;
  }
  .chapter-points li::marker {
    color: var(--secondary-text-color);
  }
  @container (max-width: 520px) {
    .chapter-row {
      grid-template-columns: 30px minmax(0, 1fr);
      grid-template-areas:
        "icon title"
        "points points"
        "link link";
      column-gap: 10px;
      row-gap: 6px;
    }
    .chapter-icon-wrap {
      width: 30px;
      height: 30px;
      --mdc-icon-size: 17px;
    }
    .chapter-points {
      margin-top: 0;
    }
    .chapter-link {
      justify-self: start;
      margin-top: 2px;
    }
  }
  .glossary-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "term link"
      "def def";
    align-items: center;
    column-gap: 10px;
    row-gap: 4px;
  }
  .glossary-row.has-cat {
    grid-template-columns: minmax(0, max-content) minmax(0, 1fr) auto;
    grid-template-areas:
      "term cat link"
      "def def def";
  }
  .glossary-term {
    grid-area: term;
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: break-word;
  }
  .hb-cat-badge {
    grid-area: cat;
    justify-self: start;
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.25;
    max-width: 100%;
  }
  .glossary-row-link {
    grid-area: link;
    justify-self: end;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
  }
  .glossary-def {
    grid-area: def;
    margin: 0;
    font-size: var(--kc-font-s);
    line-height: 1.48;
    color: var(--secondary-text-color);
    min-width: 0;
  }
  @container (max-width: 560px) {
    .glossary-row {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
        "term"
        "def"
        "link";
      row-gap: 5px;
    }
    .glossary-row.has-cat {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas:
        "term term"
        "def def"
        "cat link";
      column-gap: 8px;
      row-gap: 5px;
    }
    .glossary-row:not(.has-cat) .glossary-row-link {
      justify-self: start;
    }
    .glossary-row.has-cat .glossary-row-link {
      justify-self: end;
    }
    .glossary-row-link {
      margin-top: 1px;
    }
  }
  .hb-ext-link {
    display: inline;
    color: var(--primary-color, #03a9f4);
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.4;
    text-decoration: none;
    --mdc-icon-size: 14px;
  }
  .hb-ext-link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .hb-link-icon {
    vertical-align: -2px;
    margin-right: 4px;
  }
  .hb-link-tail {
    white-space: nowrap;
  }
  .hb-ext-icon {
    --mdc-icon-size: 12px;
    vertical-align: -1.5px;
    margin-left: 3px;
    opacity: 0.65;
    transition: opacity 0.15s ease;
  }
  .hb-ext-link:hover .hb-ext-icon {
    opacity: 1;
  }
  .hb-empty-state {
    flex-wrap: wrap;
    justify-content: space-between;
    padding: 14px 4px 12px;
    gap: 10px 12px;
  }
  .hb-empty-msg {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .hb-reset-btn {
    flex-shrink: 0;
  }
  .hb-footer {
    margin-top: 4px;
    padding-top: 12px;
    border-top: 1px solid var(--kc-divider);
  }
  .hb-footer-link {
    --mdc-icon-size: 15px;
  }
`;
