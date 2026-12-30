/**
 * Lazy-loaded Material 3 CSS for the Field Guide Handbook & Glossary tab.
 */

import { css } from "lit";

export const CHAPTERS_TAB_STYLES = css`
  /* Handbook & Glossary tab */
  .hb-workspace {
    min-width: 0;
    user-select: text;
    -webkit-user-select: text;
  }
  .hb-toolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-block-end: 10px;
    min-width: 0;
  }
  .hb-mode-seg {
    flex: 0 0 auto;
    min-height: 40px;
    flex-wrap: nowrap;
  }
  .kc-seg-btn.hb-mode-btn {
    min-height: 32px;
    padding-inline: 11px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
    user-select: none;
    -webkit-user-select: none;
    --mdc-icon-size: 16px;
  }
  .hb-mode-btn ha-icon {
    color: var(--kc-text-muted);
    transition: color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .hb-mode-btn:hover:where(:not(.is-active, [aria-pressed="true"], :disabled)) ha-icon {
    color: var(--primary-text-color, #212121);
  }
  .hb-mode-btn.is-active ha-icon,
  .hb-mode-btn[aria-pressed="true"] ha-icon {
    color: var(--kc-primary-icon);
  }
  .hb-search-row {
    flex: 1 1 260px;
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
    .kc-seg-btn.hb-mode-btn {
      min-width: 0;
      padding-inline: 8px;
      white-space: normal;
      text-align: center;
      overflow-wrap: break-word;
    }
    .hb-search-row {
      flex: 0 0 auto;
      width: 100%;
    }
  }
  .hb-cat-strip-wrap {
    margin-block-end: 10px;
    min-width: 0;
  }
  .glossary-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  .kc-chip.is-filter.hb-cat-chip {
    padding-inline: 11px;
    user-select: none;
    -webkit-user-select: none;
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
      scroll-snap-type: x proximity;
      scroll-padding-inline: 28px;
      /* 4px clearance prevents overflow-y: hidden from clipping the 2px + 2px :focus-visible ring. */
      padding: 4px;
    }
    .glossary-cat-pills::-webkit-scrollbar {
      display: none;
    }
    .kc-chip.is-filter.hb-cat-chip {
      flex: 0 0 auto;
      white-space: nowrap;
      min-height: 32px;
      padding-inline: 12px;
      scroll-snap-align: center;
    }
    /* Beat .fg-scroll-strip-mobile-only .fg-scroll-strip-btn (0,2,0) so mobile chevrons display. */
    .hb-cat-strip-wrap .fg-scroll-strip-btn.hb-cat-scroll {
      display: inline-flex;
      color: var(--kc-text-muted);
    }
    .hb-cat-strip-wrap .fg-scroll-strip-btn.hb-cat-scroll:hover {
      color: var(--primary-text-color, #212121);
    }
  }
  /* Single-column divider lists for Handbook chapters & Glossary */
  .chapter-list {
    display: flex;
    flex-direction: column;
    border-block-start: 1px solid var(--kc-divider);
    user-select: text;
    -webkit-user-select: text;
  }
  .chapter-part-heading {
    margin-block: 6px 2px;
    margin-inline: 0;
    padding-block: 7px;
    padding-inline: 10px;
    border-radius: var(--kc-radius-s, 8px);
    font-size: var(--kc-font-xs);
    font-weight: 700;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--kc-text-muted);
    background: var(--kc-surface-tonal);
  }
  .chapter-row + .chapter-part-heading {
    margin-block-start: 8px;
  }
  .chapter-row:has(+ .chapter-part-heading) {
    border-block-end: none;
  }
  .chapter-row,
  .glossary-row {
    padding-block: 11px;
    padding-inline: 4px;
    border-block-end: 1px solid var(--kc-divider);
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .chapter-row:last-child,
  .glossary-row:last-child {
    border-block-end: none;
  }
  .chapter-row:hover,
  .glossary-row:hover {
    background: var(--kc-state-hover);
  }
  /* Inset accent bar + balanced negative inline margin gives 0px content shift on deep-link jumps. */
  .chapter-row.is-highlighted {
    border-radius: var(--kc-radius-s, 8px);
    background: var(--kc-active-fill);
    box-shadow: inset 3px 0 0 var(--kc-primary-accent);
    padding-inline: 10px;
    margin-inline: -6px;
    transition: background-color var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .chapter-row.is-highlighted:dir(rtl),
  :host(:dir(rtl)) .chapter-row.is-highlighted {
    box-shadow: inset -3px 0 0 var(--kc-primary-accent);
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
    scroll-margin-block: 16px;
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
    border: none;
    background: var(--kc-active-fill);
    color: var(--kc-primary-icon);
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
    color: var(--kc-text-muted);
    flex-shrink: 0;
  }
  .chapter-sep {
    font-size: var(--kc-font-s);
    color: var(--kc-text-muted);
    opacity: 0.75;
    flex-shrink: 0;
  }
  .chapter-title {
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color, #212121);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .fg-ext-link.chapter-link {
    grid-area: link;
    justify-self: end;
    display: inline-block;
    box-sizing: border-box;
    min-height: 24px;
    padding-block: 3px;
    color: var(--kc-primary-text);
    white-space: nowrap;
  }
  .chapter-points {
    grid-area: points;
    margin-block: 2px 0;
    margin-inline: 0;
    padding-inline-start: 16px;
    font-size: var(--kc-font-s);
    line-height: 1.48;
    color: var(--primary-text-color, #212121);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .chapter-points li {
    margin-block-end: 3px;
  }
  .chapter-points li:last-child {
    margin-block-end: 0;
  }
  .chapter-points li::marker {
    color: var(--kc-text-muted);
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
      margin-block-start: 0;
    }
    .fg-ext-link.chapter-link {
      justify-self: start;
      margin-block-start: 2px;
      white-space: normal;
      max-width: 100%;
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
  /* Reserve min-content for the category chip so long terms wrap instead of crushing .hb-cat-badge. */
  .glossary-row.has-cat {
    grid-template-columns: minmax(0, max-content) minmax(min-content, 1fr) auto;
    grid-template-areas:
      "term cat link"
      "def def def";
  }
  .glossary-term {
    grid-area: term;
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color, #212121);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .hb-cat-badge {
    grid-area: cat;
    justify-self: start;
    min-width: 0;
    max-width: 100%;
    text-align: start;
    overflow-wrap: break-word;
  }
  .fg-ext-link.glossary-row-link {
    grid-area: link;
    justify-self: end;
    display: inline-block;
    box-sizing: border-box;
    min-height: 24px;
    padding-block: 4px;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--kc-primary-text);
    white-space: nowrap;
    --mdc-icon-size: 14px;
  }
  .glossary-def {
    grid-area: def;
    margin: 0;
    font-size: var(--kc-font-s);
    line-height: 1.48;
    color: var(--kc-text-muted);
    min-width: 0;
    overflow-wrap: anywhere;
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
    .hb-cat-badge {
      overflow-wrap: anywhere;
    }
    .glossary-row:not(.has-cat) .fg-ext-link.glossary-row-link {
      justify-self: start;
    }
    .glossary-row.has-cat .fg-ext-link.glossary-row-link {
      justify-self: end;
    }
    .fg-ext-link.glossary-row-link {
      margin-block-start: 1px;
      white-space: normal;
      max-width: 100%;
    }
  }
  .hb-empty-state {
    flex-wrap: wrap;
    justify-content: space-between;
    padding-block: 14px 12px;
    padding-inline: 4px;
    gap: 10px 12px;
  }
  .hb-empty-msg {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }
  .hb-reset-btn {
    flex-shrink: 0;
  }
  .hb-footer {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    margin-block-start: 4px;
    padding-block-start: 12px;
    border-block-start: 1px solid var(--kc-divider);
  }
  .hb-legal-note {
    margin: 0;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.45;
    color: var(--kc-text-muted);
    --mdc-icon-size: 15px;
  }
  .hb-legal-note ha-icon {
    flex: 0 0 auto;
    margin-block-start: 2px;
    color: var(--kc-text-muted);
  }
  .fg-ext-link.hb-footer-link {
    display: inline-block;
    box-sizing: border-box;
    min-height: 24px;
    padding-block: 3px;
    color: var(--kc-primary-text);
    --mdc-icon-size: 15px;
  }

  /* Mirror directional list icon in RTL (external-link icon mirroring is provided by KC_EXTERNAL_LINK_STYLES). */
  .hb-mode-btn ha-icon[icon="mdi:format-list-bulleted"]:dir(rtl),
  :host(:dir(rtl)) .hb-mode-btn ha-icon[icon="mdi:format-list-bulleted"] {
    scale: -1 1;
  }

  @media (forced-colors: active) {
    .kc-seg-btn.hb-mode-btn.is-active,
    .kc-seg-btn.hb-mode-btn[aria-pressed="true"],
    .kc-chip.is-filter.hb-cat-chip.is-active,
    .kc-chip.is-filter.hb-cat-chip[aria-pressed="true"] {
      border-color: Highlight;
      background: Highlight;
      color: HighlightText;
    }
    .kc-seg-btn.hb-mode-btn.is-active ha-icon,
    .kc-seg-btn.hb-mode-btn[aria-pressed="true"] ha-icon {
      color: HighlightText;
    }
    .hb-cat-strip-wrap .fg-scroll-strip-btn.hb-cat-scroll {
      background: Canvas;
      color: ButtonText;
      border: 1px solid ButtonBorder;
    }
    .chapter-part-heading {
      background: Canvas;
      color: CanvasText;
      border: 1px solid CanvasText;
    }
    .chapter-row.is-highlighted {
      box-shadow: none;
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
    .chapter-icon-wrap {
      border: 1px solid CanvasText;
      color: CanvasText;
    }
    .chapter-sep {
      color: CanvasText;
      opacity: 1;
    }
    .fg-ext-link.chapter-link,
    .fg-ext-link.glossary-row-link,
    .fg-ext-link.hb-footer-link {
      color: LinkText;
      text-decoration: underline;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .hb-mode-btn ha-icon,
    .chapter-row,
    .chapter-row.is-highlighted,
    .glossary-row {
      transition: none;
    }
  }
`;
