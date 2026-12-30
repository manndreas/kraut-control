/**
 * Material 3 shell and shared styles for the Kraut Field Guide card
 * (per-tab CSS lives in `tabs/styles_*.ts`).
 */

import { css } from "lit";

export const FIELD_GUIDE_STYLES = css`
  :host {
    /* WCAG 2.2 AA contrast-safe tokens across HA Light (#fff/#f0f0f0), Dark (#1c1c1c/#282828), and unthemed cards. */
    --fg-link: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 52%,
      var(--primary-text-color, #212121)
    );
    --fg-accent: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 68%,
      var(--primary-text-color, #212121)
    );
    --fg-muted: color-mix(
      in srgb,
      var(--secondary-text-color, #727272) 70%,
      var(--primary-text-color, #212121)
    );
    --fg-info-accent: color-mix(
      in srgb,
      var(--info-color, #039be5) 68%,
      var(--primary-text-color, #212121)
    );
    --fg-ok-accent: color-mix(
      in srgb,
      var(--success-color, #43a047) 72%,
      var(--primary-text-color, #212121)
    );
    --fg-err-text: color-mix(
      in srgb,
      var(--error-color, #db4437) 64%,
      var(--primary-text-color, #212121)
    );
  }

  ha-card {
    padding-block: 14px;
    padding-inline: 16px;
  }

  .tent-select {
    font-weight: 500;
    max-width: 100%;
    min-width: 0;
  }

  .tent-select:hover:not(:disabled),
  .tent-select:focus-visible {
    border-color: var(--fg-accent);
  }

  @container (max-width: 520px) {
    .tent-select {
      width: 100%;
    }
  }

  /* Borderless Material 3 pill tab navigation with smooth horizontal scroll-snap on narrow viewports. */
  .fg-tab-bar-wrap {
    margin-block-end: 14px;
  }

  .fg-tab-scroll {
    inset-block: 0;
    width: 30px;
    color: var(--fg-muted);
  }

  .fg-tab-scroll:hover {
    color: var(--primary-text-color, #212121);
  }

  /* Keep physical left/right scroll chevrons anchored over the opaque card-side edge in RTL. */
  .fg-tab-scroll.fg-scroll-strip-btn-left:dir(rtl),
  :host(:dir(rtl)) .fg-tab-scroll.fg-scroll-strip-btn-left {
    justify-content: flex-end;
  }

  .fg-tab-scroll.fg-scroll-strip-btn-right:dir(rtl),
  :host(:dir(rtl)) .fg-tab-scroll.fg-scroll-strip-btn-right {
    justify-content: flex-start;
  }

  .tab-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    scroll-snap-type: inline proximity;
    /* Reserve the 30px scroll-fade plate width so snapped/focused pill tabs never stop under chevrons. */
    scroll-padding-inline: 30px;
    padding-block: 2px;
    padding-inline: 0;
  }

  .tab-bar::-webkit-scrollbar {
    display: none;
  }

  .tab-btn {
    appearance: none;
    box-sizing: border-box;
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: 0 0 auto;
    white-space: nowrap;
    margin: 0;
    border: none;
    border-radius: var(--kc-radius-pill, 9999px);
    background: var(--kc-surface-tonal);
    color: var(--fg-muted);
    padding-block: 7px;
    padding-inline: 13px;
    min-height: 36px;
    font: inherit;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    scroll-snap-align: start;
    --mdc-icon-size: 16px;
    transition:
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  @container (max-width: 520px) {
    .tab-btn {
      padding-inline: 11px;
      gap: 5px;
    }
  }

  .tab-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 16px);
    height: var(--mdc-icon-size, 16px);
    line-height: 1;
    color: currentColor;
    flex-shrink: 0;
    transition: color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .tab-btn:hover:not(.active, [aria-selected="true"]) {
    color: var(--primary-text-color, #212121);
    background: var(--kc-surface-tonal-hover);
  }

  .tab-btn.active,
  .tab-btn[aria-selected="true"] {
    background: var(--kc-tint-ok);
    color: var(--primary-text-color, #212121);
    font-weight: 600;
    box-shadow: inset 0 0 0 1.5px var(--fg-ok-accent);
  }

  .tab-btn.active ha-icon,
  .tab-btn[aria-selected="true"] ha-icon {
    color: var(--fg-ok-accent);
  }

  .tab-btn:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }

  /* Ensure reference content inside every tab panel stays selectable and copyable even inside HA containers. */
  .fg-tabpanel {
    min-width: 0;
    user-select: text;
    -webkit-user-select: text;
  }

  .fg-skeleton {
    gap: 12px;
  }

  .fg-skeleton .kc-skel-row {
    flex-wrap: wrap;
  }

  .fg-skel-tabs {
    display: flex;
    gap: 8px;
    overflow: hidden;
    padding-block-end: 4px;
  }

  .fg-skel-tabs .kc-skel-box {
    border-radius: var(--kc-radius-pill, 9999px);
  }

  .fg-skel-panel {
    width: 100%;
    height: 440px;
    border-radius: var(--kc-radius-l, 16px);
  }

  /* Unified borderless semantic status pill tones (Calculators status pills, Setup badges & priority tags) */
  .badge {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    max-width: 100%;
    padding-block: 4px;
    padding-inline: 10px;
    border-radius: var(--kc-radius-pill, 9999px);
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.2;
  }

  .fg-tone-pill.badge-ok {
    --fg-badge-accent: var(--success-color, #43a047);
    --fg-badge-icon: var(--fg-ok-accent);
  }

  .fg-tone-pill.badge-info {
    --fg-badge-accent: var(--info-color, #039be5);
    --fg-badge-icon: var(--fg-info-accent);
  }

  .fg-tone-pill.badge-warn {
    --fg-badge-accent: var(--warning-color, #ffa600);
    --fg-badge-icon: var(--kc-warn-accent);
  }

  .fg-tone-pill.badge-danger {
    --fg-badge-accent: var(--error-color, #db4437);
    --fg-badge-icon: var(--fg-err-text);
  }

  .fg-tone-pill.badge-ok,
  .fg-tone-pill.badge-info,
  .fg-tone-pill.badge-warn,
  .fg-tone-pill.badge-danger {
    background: color-mix(
      in srgb,
      var(--fg-badge-accent, #727272) 14%,
      var(--kc-surface-card, #fff)
    );
    border: none;
    color: var(--primary-text-color, #212121);
  }

  .fg-tone-pill.badge-ok ha-icon,
  .fg-tone-pill.badge-info ha-icon,
  .fg-tone-pill.badge-warn ha-icon,
  .fg-tone-pill.badge-danger ha-icon {
    color: var(--fg-badge-icon, var(--fg-badge-accent, #727272));
    flex-shrink: 0;
  }

  .fg-tone-pill.badge-soft {
    background: var(--kc-surface-tonal);
    border: none;
    color: var(--primary-text-color, #212121);
  }

  .fg-tone-pill.badge-soft ha-icon {
    color: var(--fg-muted);
    flex-shrink: 0;
  }

  .table-wrap {
    overflow-x: auto;
    max-width: 100%;
    user-select: text;
    -webkit-user-select: text;
  }

  /* Scope data-table defaults via :where(.table-wrap) so AI Markdown (.kc-md) tables keep wrapping
     while tab cell modifiers like .setup-detail-cell (0,1,0) still override cleanly. */
  :where(.table-wrap) table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-m, 0.875rem);
  }

  :where(.table-wrap) th,
  :where(.table-wrap) td {
    padding-block: 8px;
    padding-inline: 10px;
    text-align: start;
    border-block-end: 1px solid var(--kc-divider);
    white-space: nowrap;
    vertical-align: top;
  }

  :where(.table-wrap) th {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--fg-muted);
    font-weight: 600;
  }

  :where(.table-wrap) tbody tr {
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  :where(.table-wrap) tbody tr:hover {
    background: color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent);
  }

  :where(.table-wrap) tr.row-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }

  :where(.table-wrap) tbody tr.row-active:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
  }

  .card-footer {
    margin-block-start: 14px;
    justify-content: flex-start;
    color: var(--fg-muted);
    line-height: var(--kc-lh-normal);
    gap: 4px 8px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .fg-footer-links {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .kc-ext-link.footer-link {
    color: var(--fg-muted);
    font-size: inherit;
    font-weight: 500;
    line-height: inherit;
    text-decoration: none;
  }

  .kc-ext-link.footer-link:hover,
  .kc-ext-link.footer-link:focus-visible {
    color: var(--fg-link);
    text-decoration: underline solid;
  }

  .fg-footer-sep {
    opacity: 0.5;
  }

  @supports (text-box: trim-both cap alphabetic) {
    :where(.tab-btn, .badge) > span:where(:not(.kc-sr-only):not(.kc-chip-truncate)) {
      text-box: trim-both cap alphabetic;
    }
  }

  @media (pointer: coarse) {
    .tab-btn {
      min-height: 40px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tab-btn,
    .tab-btn ha-icon,
    :where(.table-wrap) tbody tr {
      transition: none;
    }
  }

  /* Keep borderless pill tabs, scroll fade buttons, skeletons, badges, and active rows clear in Forced Colors Mode. */
  @media (forced-colors: active) {
    .fg-tab-scroll {
      background: Canvas;
      border: 1px solid ButtonBorder;
      color: ButtonText;
    }

    .tab-btn {
      border: 1px solid ButtonBorder;
    }

    .tab-btn.active,
    .tab-btn[aria-selected="true"] {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }

    .tab-btn.active ha-icon,
    .tab-btn[aria-selected="true"] ha-icon {
      color: HighlightText;
    }

    .tab-btn:focus-visible {
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }

    .kc-skeleton .kc-skel-box {
      border: 1px solid CanvasText;
    }

    .fg-tone-pill:is(.badge-ok, .badge-info, .badge-warn, .badge-danger, .badge-soft) {
      border: 1px solid CanvasText;
    }

    :where(.table-wrap) tr.row-active {
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
  }
`;
