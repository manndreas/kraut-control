/**
 * Styles for `custom:kraut-control-actuators-card`.
 */

import { css } from "lit";

export const ACTUATORS_CARD_STYLES = css`
  ha-card {
    padding: 14px 16px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }

  .ac-wrap {
    container-type: inline-size;
    container-name: ac-card;
  }

  .ac-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 10px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .ac-title {
    font-size: var(--kc-card-title-size, 1rem);
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .ac-summary-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }

  .ac-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
  }

  .ac-badge.is-amber {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 16%,
      transparent
    );
    color: var(--primary-text-color);
  }

  .ac-resume-all-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid
      color-mix(in srgb, var(--warning-color, #ff9800) 58%, transparent);
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 16%,
      transparent
    );
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .ac-resume-all-btn ha-icon {
    --mdc-icon-size: 14px;
  }

  .ac-resume-all-btn:hover:not(:disabled) {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 26%,
      transparent
    );
  }

  .ac-resume-all-btn:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .ac-safety-note {
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    padding: 7px 10px;
    border-radius: var(--kc-radius-s);
    margin-bottom: 8px;
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 10%,
      transparent
    );
    border-left: 3px solid var(--warning-color, #ff9800);
  }

  .ac-scope-heading {
    font-size: var(--kc-font-xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--secondary-text-color);
    padding: 10px 6px 4px;
  }

  .ac-scope-section:first-of-type .ac-scope-heading {
    padding-top: 2px;
  }

  /* Desktop table header (hidden on mobile < 680px) */
  .ac-table-head {
    display: none;
  }

  .ac-list {
    display: flex;
    flex-direction: column;
  }

  /* Mobile-first 2-line divider row (no box-in-box borders) */
  .ac-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "ident actions"
      "meta meta"
      "menu menu";
    align-items: center;
    column-gap: 8px;
    row-gap: 4px;
    padding: 9px 6px;
    border-top: 1px solid var(--kc-divider);
    background: transparent;
    transition: background-color 0.15s ease;
  }

  .ac-scope-section .ac-list > .ac-row:first-child,
  .ac-scope-section .ac-list > .ac-group:first-child > .ac-group-head {
    border-top: none;
  }

  .ac-row:hover {
    background: var(--kc-hover-bg);
  }

  .ac-row.is-excluded {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 9%,
      transparent
    );
  }

  .ac-row.is-hold {
    background: color-mix(in srgb, #fb8c00 8%, transparent);
  }

  .ac-row.is-fault {
    background: color-mix(
      in srgb,
      var(--error-color, #e53935) 9%,
      transparent
    );
  }

  /* Grouped same-role header & subrows */
  .ac-group-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "ident prio"
      "reason reason";
    align-items: center;
    column-gap: 8px;
    row-gap: 2px;
    padding: 9px 6px 5px;
    border-top: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
  }

  .ac-group-ident {
    grid-area: ident;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .ac-group-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
  }

  .ac-group-count {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    padding: 1px 6px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
  }

  .ac-group-reason {
    grid-area: reason;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    padding-left: 28px;
  }

  .ac-group-prio {
    grid-area: prio;
    justify-self: end;
  }

  .ac-row.is-subrow {
    padding-top: 7px;
    padding-bottom: 7px;
    padding-left: 26px;
    border-top: 1px solid
      color-mix(in srgb, var(--kc-divider) 65%, transparent);
    position: relative;
  }

  .ac-row.is-subrow::before {
    content: "";
    position: absolute;
    left: 14px;
    top: 6px;
    bottom: 6px;
    width: 2px;
    border-radius: 2px;
    background: var(--kc-divider);
  }

  .ac-ident {
    grid-area: ident;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    text-align: left;
    color: inherit;
    cursor: pointer;
    font: inherit;
  }

  .ac-ident:hover .ac-name {
    text-decoration: underline;
  }

  .ac-icon {
    --mdc-icon-size: 20px;
    flex: 0 0 auto;
    color: var(--ac-icon-color, var(--primary-color, #03a9f4));
    transition: color 0.18s ease;
  }

  .ac-icon.is-off {
    color: var(--disabled-text-color, rgba(127, 127, 127, 0.55));
  }

  .ac-icon.is-paused {
    color: var(--warning-color, #ff9800);
  }

  .ac-icon.is-fault {
    color: var(--error-color, #e53935);
  }

  .ac-ident-text {
    display: block;
    min-width: 0;
  }

  .ac-name {
    display: block;
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ac-sub {
    display: block;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.25;
    margin-top: 1px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Mobile meta wrapper (flattens via display:contents on desktop >= 680px) */
  .ac-meta {
    grid-area: meta;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    padding-left: 28px;
    font-size: var(--kc-font-s);
    line-height: 1.35;
  }

  .ac-row.is-subrow .ac-meta {
    padding-left: 0;
  }

  .ac-status-cell {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-variant-numeric: tabular-nums;
    font-size: var(--kc-font-s);
    font-weight: 500;
    min-width: 0;
    flex-wrap: wrap;
  }

  .ac-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex: 0 0 auto;
    background: rgba(127, 127, 127, 0.42);
  }

  .ac-dot.is-on {
    background: #22c55e;
  }

  .ac-dot.is-pulse {
    box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.55);
    animation: kc-dot-pulse 2.4s ease-out infinite;
  }

  .ac-dot.is-paused {
    background: var(--warning-color, #ff9800);
  }

  .ac-dot.is-fault {
    background: var(--error-color, #e53935);
  }

  @keyframes kc-dot-pulse {
    0% {
      box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.55);
    }
    70% {
      box-shadow: 0 0 0 6px rgba(34, 197, 94, 0);
    }
    100% {
      box-shadow: 0 0 0 0 rgba(34, 197, 94, 0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ac-dot.is-pulse {
      animation: none;
    }
    .ac-row,
    .ac-icon,
    .ac-icon-btn,
    .ac-resume-all-btn {
      transition: none;
    }
  }

  .ac-val-actual {
    color: var(--primary-text-color);
  }

  .ac-arrow {
    color: var(--warning-color, #ff9800);
    font-weight: 700;
  }

  .ac-val-target {
    color: var(--warning-color, #ed6c02);
    font-weight: 600;
  }

  .ac-val-hint {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    font-weight: 400;
  }

  .ac-power-cell {
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }

  .ac-power-cell.is-empty {
    display: none;
  }

  .ac-reason-cell {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .ac-prio-cell {
    display: inline-flex;
    align-items: center;
  }

  .ac-prio {
    display: inline-block;
    padding: 1px 6px;
    border-radius: var(--kc-radius-s);
    font-size: var(--kc-font-xs);
    font-weight: 700;
    letter-spacing: 0.02em;
    line-height: 1.4;
  }

  .prio-p0 {
    background: color-mix(
      in srgb,
      var(--error-color, #e53935) 20%,
      transparent
    );
    color: var(--error-color, #e53935);
  }

  .prio-p1 {
    background: color-mix(in srgb, #f4511e 18%, transparent);
    color: #f4511e;
  }

  .prio-p2 {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 18%,
      transparent
    );
    color: var(--warning-color, #e65100);
  }

  .prio-p3 {
    background: color-mix(in srgb, #26a69a 18%, transparent);
    color: color-mix(in srgb, #00897b 65%, var(--primary-text-color));
  }

  .prio-p4 {
    background: color-mix(in srgb, #5c6bc0 18%, transparent);
    color: color-mix(in srgb, #5c6bc0 65%, var(--primary-text-color));
  }

  .prio-none {
    background: var(
      --secondary-background-color,
      rgba(127, 127, 127, 0.14)
    );
    color: var(--secondary-text-color);
  }

  /* Actions cell with 36x36 icon-only buttons */
  .ac-actions {
    grid-area: actions;
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
  }

  .ac-ctrl-pill {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 7px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    white-space: nowrap;
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 18%,
      transparent
    );
    color: var(--primary-text-color);
  }

  .ac-icon-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid transparent;
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    flex: 0 0 auto;
    transition:
      background-color 0.15s ease,
      color 0.15s ease,
      border-color 0.15s ease;
  }

  .ac-icon-btn ha-icon {
    --mdc-icon-size: 18px;
  }

  .ac-icon-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
    border-color: var(--kc-divider);
  }

  .ac-icon-btn[aria-expanded="true"] {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 16%,
      transparent
    );
    color: var(--warning-color, #ed6c02);
    border-color: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 45%,
      transparent
    );
  }

  .ac-icon-btn.is-resume {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 18%,
      transparent
    );
    color: var(--warning-color, #ed6c02);
    border-color: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 50%,
      transparent
    );
  }

  .ac-icon-btn.is-resume:hover:not(:disabled) {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 30%,
      transparent
    );
  }

  .ac-icon-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  button:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }

  .ac-menu {
    grid-area: menu;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding-top: 6px;
    margin-top: 2px;
    border-top: 1px dashed var(--kc-divider);
  }

  .ac-menu-btn {
    appearance: none;
    border: 1px solid
      color-mix(in srgb, var(--warning-color, #ff9800) 50%, transparent);
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 12%,
      transparent
    );
    color: var(--primary-text-color);
    border-radius: var(--kc-radius-s);
    padding: 5px 10px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
  }

  .ac-menu-btn:hover:not(:disabled) {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 24%,
      transparent
    );
  }

  .ac-menu-btn.is-cancel {
    border-color: var(--kc-border-strong);
    background: transparent;
    color: var(--secondary-text-color);
  }

  .ac-hint {
    font-size: var(--kc-font-m);
    color: var(--secondary-text-color);
  }

  .ac-error {
    font-size: var(--kc-font-s);
    color: var(--error-color, #d9534f);
    margin-bottom: 6px;
  }

  /* Desktop 6-column table layout via Container Query */
  @container ac-card (min-width: 680px) {
    .ac-table-head {
      display: grid;
      grid-template-columns:
        minmax(150px, 1.85fr)
        minmax(120px, 1.35fr)
        minmax(56px, 0.55fr)
        minmax(120px, 1.55fr)
        minmax(42px, 0.4fr)
        minmax(76px, auto);
      align-items: center;
      column-gap: 8px;
      padding: 4px 8px 7px;
      border-bottom: 1px solid var(--kc-divider);
      font-size: var(--kc-font-xs);
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--secondary-text-color);
    }

    .ac-th-power {
      text-align: right;
    }

    .ac-th-prio {
      text-align: center;
    }

    .ac-th-action {
      text-align: right;
    }

    .ac-row {
      grid-template-columns:
        minmax(150px, 1.85fr)
        minmax(120px, 1.35fr)
        minmax(56px, 0.55fr)
        minmax(120px, 1.55fr)
        minmax(42px, 0.4fr)
        minmax(76px, auto);
      grid-template-areas:
        "ident status power reason prio actions"
        "menu menu menu menu menu menu";
      column-gap: 8px;
      row-gap: 0;
      padding: 7px 8px;
    }

    .ac-meta {
      display: contents;
    }

    .ac-status-cell {
      grid-area: status;
    }

    .ac-power-cell {
      grid-area: power;
      text-align: right;
      display: block;
    }

    .ac-power-cell.is-empty {
      display: block;
      opacity: 0.45;
    }

    .ac-reason-cell {
      grid-area: reason;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
    }

    .ac-prio-cell {
      grid-area: prio;
      justify-content: center;
    }

    .ac-group-head {
      grid-template-columns:
        minmax(150px, 1.85fr)
        minmax(120px, 1.35fr)
        minmax(56px, 0.55fr)
        minmax(120px, 1.55fr)
        minmax(42px, 0.4fr)
        minmax(76px, auto);
      grid-template-areas: "ident . . reason prio .";
      column-gap: 8px;
      padding: 8px 8px 4px;
    }

    .ac-group-reason {
      padding-left: 0;
    }

    .ac-group-prio {
      justify-self: center;
    }

    .ac-row.is-subrow {
      padding-left: 8px;
    }

    .ac-row.is-subrow .ac-ident {
      padding-left: 20px;
    }

    .ac-row.is-subrow::before {
      left: 17px;
    }

    .ac-menu {
      margin-top: 6px;
    }
  }
`;
