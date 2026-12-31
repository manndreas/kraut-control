/**
 * Topic group layout, inactive blocks, setting rows, paired ranges, inline
 * controls (steppers, switches, selects), lights-on shift disclosure, and
 * confirmation bars for `custom:kraut-control-settings-card`.
 */

import { css } from "lit";

export const SETTINGS_GROUPS_STYLES = css`
  /* Topic Group rhythm */
  .sh-group {
    display: flex;
    flex-direction: column;
    gap: 0;
    min-width: 0;
  }

  .sh-group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    padding: 2px 0 10px;
    border-bottom: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .sh-group-title-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    --mdc-icon-size: 18px;
  }

  .sh-group-title-wrap ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    color: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .sh-group-title-stack {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .sh-group-breadcrumb {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    line-height: 1.2;
    overflow-wrap: anywhere;
  }

  .sh-group-title {
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    color: var(--primary-text-color);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .sh-group-head-right {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .sh-group-head-right .kc-chip {
    font-weight: 500;
  }

  .sh-group-head-right .sh-link-btn,
  .sh-hardware-head .sh-link-btn,
  .sh-unconfigured-item .sh-link-btn,
  .sh-wiring-intro-row .sh-link-btn {
    min-height: 32px;
    padding-block: 5px;
    padding-inline: 10px;
    font-size: var(--kc-font-xs);
    --mdc-icon-size: 14px;
  }

  .sh-expert-only-empty {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-s);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .sh-subblocks-wrap {
    margin-top: 4px;
  }

  .sh-subblock-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 14px 0 6px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 15px;
  }

  /* Collapsed inactive contextual blocks (borderless M3 tonal surface) */
  .sh-inactive-block {
    margin-top: 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    overflow: visible;
  }

  .sh-inactive-summary {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 44px;
    padding: 10px 14px;
    border-radius: var(--kc-radius-m);
    cursor: pointer;
    list-style: none;
    color: var(--primary-text-color);
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-inactive-summary::-webkit-details-marker {
    display: none;
  }

  .sh-inactive-summary:hover {
    background: var(--kc-state-hover);
  }

  .sh-inactive-summary:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }

  .sh-inactive-head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .sh-inactive-chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    --mdc-icon-size: 17px;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
    transition: transform var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-inactive-block[open] .sh-inactive-chevron {
    transform: rotate(90deg);
  }

  /* 2-layer baseline wrapper so title & reason share one crisp baseline beside the centered chevron. */
  .sh-inactive-text {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 10px;
    min-width: 0;
  }

  .sh-inactive-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .sh-inactive-reason {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1.3;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .sh-inactive-body {
    padding: 0 14px 2px;
    border-top: 1px solid var(--kc-divider);
  }

  /* Compact Hardware & Integration sub-block inside mixed groups */
  .sh-hardware-block {
    margin-top: 12px;
    padding-top: 14px;
    border-top: 1px solid var(--kc-divider);
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .sh-hardware-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    padding-bottom: 4px;
  }

  .sh-hardware-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 15px;
  }

  /* Setting row anatomy: bounded right track prevents long linked-entity lists from squeezing labels. */
  .sh-row {
    position: relative;
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(200px, min(48%, 360px));
    align-items: start;
    gap: 10px 20px;
    padding: 14px 0;
    border-bottom: 1px solid var(--kc-divider);
    scroll-margin-top: calc(var(--header-height, 56px) + 16px);
    min-width: 0;
  }

  .sh-row:last-child {
    border-bottom: none;
  }

  .sh-row.is-hardware {
    padding: 12px 0;
  }

  .sh-row.is-highlighted,
  .sh-pair-slot.is-highlighted {
    border-radius: var(--kc-radius-s);
    background: var(--kc-active-fill);
    padding-inline: 10px;
    margin-inline: -10px;
    transition: background-color var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-pair-slot.is-highlighted {
    padding-inline: 14px;
    margin-inline: 0;
  }

  .sh-row-info {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .sh-row-label-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    min-width: 0;
  }

  .sh-row-label-line kc-tooltip,
  .sh-pair-slot-head kc-tooltip,
  .sh-meta-tag kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }

  .sh-row-label {
    font-size: var(--kc-font-m);
    font-weight: 500;
    color: var(--primary-text-color);
    line-height: 1.38;
    overflow-wrap: break-word;
  }

  .sh-row-desc {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    line-height: 1.45;
    max-width: 68ch;
    overflow-wrap: break-word;
  }

  /* Calm metadata row for subtle Reloads / Mid-run / Modified indicators */
  .sh-row-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-top: 3px;
    min-width: 0;
  }

  .sh-meta-tag {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
  }

  .sh-changed-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .sh-badge {
    gap: 4px;
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
    border: none;
    --mdc-icon-size: 13px;
  }

  .sh-badge.is-limit {
    background: var(--kc-tint-warn);
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .sh-badge.is-expert,
  .sh-badge.is-reload,
  .sh-badge.is-mid-run {
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
  }

  /* Calm inline note for passive info hints (no heavy blue callout box) */
  .sh-note-info {
    display: inline-flex;
    align-items: flex-start;
    gap: 5px;
    margin-top: 3px;
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1.4;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 14px;
    overflow-wrap: anywhere;
  }

  .sh-note-info ha-icon {
    color: var(--kc-info-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* Accent callout reserved for active warnings/limits and active schedules/recipes */
  .sh-hint {
    display: inline-flex;
    align-items: flex-start;
    gap: 6px;
    margin-top: 4px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1.4;
    color: var(--primary-text-color);
    --mdc-icon-size: 14px;
    max-width: 100%;
    box-sizing: border-box;
    overflow-wrap: anywhere;
  }

  .sh-hint ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
  }

  .sh-hint.is-warn {
    background: var(--kc-tint-warn);
    border-inline-start: 3px solid var(--kc-warn-accent);
  }

  .sh-hint.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .sh-hint.is-ok {
    background: var(--kc-tint-ok);
    border-inline-start: 3px solid var(--kc-ok-accent);
  }

  .sh-hint.is-ok ha-icon {
    color: var(--kc-ok-accent);
  }

  .sh-hint.is-info {
    background: var(--kc-tint-info);
    border-inline-start: 3px solid var(--kc-info-accent);
  }

  .sh-hint.is-info ha-icon {
    color: var(--kc-info-accent);
  }

  /* Paired Min/Max & Start/End range row */
  .sh-pair-row {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 0;
    border-bottom: 1px solid var(--kc-divider);
    scroll-margin-top: calc(var(--header-height, 56px) + 16px);
    min-width: 0;
  }

  .sh-pair-row:last-child {
    border-bottom: none;
  }

  .sh-pair-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
    min-width: 0;
  }

  .sh-pair-summary {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .sh-pair-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 14px;
    min-width: 0;
  }

  .sh-pair-slot {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    min-width: 0;
  }

  .sh-pair-slot.is-limited {
    background: var(--kc-tint-warn);
  }

  .sh-pair-slot-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    min-width: 0;
  }

  .sh-pair-slot-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .sh-pair-slot-desc {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    line-height: 1.4;
    overflow-wrap: break-word;
  }

  .sh-pair-slot-ctrl {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 2px;
    min-width: 0;
  }

  .sh-pair-slot .sh-ctrl-col {
    align-items: flex-start;
  }

  .sh-pair-slot .sh-unit-label {
    min-width: auto;
  }

  /* Right column: unified 36px vertical axis + aligned unit + calm modified default caption */
  .sh-row-control {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    min-height: 36px;
    padding-top: 1px;
    min-width: 0;
  }

  .sh-ctrl-col {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-ctrl-line {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    min-height: 36px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-ctrl-line.is-select-line {
    flex-wrap: nowrap;
  }

  /* Place Reset on the free side of right-aligned controls so steppers/switches never shift under the cursor. */
  .sh-reset-btn {
    order: -1;
  }

  .sh-pair-slot .sh-ctrl-line {
    justify-content: flex-start;
  }

  .sh-pair-slot .sh-reset-btn {
    order: 0;
  }

  .sh-value-stack {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    text-align: end;
    overflow-wrap: break-word;
  }

  .sh-value-text {
    font-size: var(--kc-font-s);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    line-height: 1.35;
    min-width: 0;
    max-width: 100%;
    overflow-wrap: break-word;
  }

  .sh-entity-chips {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 5px;
    min-width: 0;
    max-width: 100%;
  }

  .sh-entity-chip {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    padding: 3px 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .sh-default-text {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  /* Clickable compact Hardware & Integration row value link */
  .sh-hw-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    margin-inline-end: -8px;
    border-radius: var(--kc-radius-s);
    color: var(--primary-text-color);
    text-decoration: none;
    text-align: end;
    min-width: 0;
    max-width: 100%;
    min-height: 32px;
    box-sizing: border-box;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-hw-link:hover {
    background: var(--kc-state-hover);
    color: var(--kc-primary-ink);
  }

  .sh-hw-val-wrap {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    overflow-wrap: break-word;
  }

  /* Inline number stepper with uniform 36px height and clean unit alignment */
  .sh-num-ctrl {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
  }

  .sh-step-btn {
    box-sizing: border-box;
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 36px;
    margin: 0;
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font: inherit;
    font-size: 17px;
    font-weight: 500;
    line-height: 1;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-step-btn:hover:not(:disabled) {
    background: var(--kc-surface-tonal-hover);
  }

  .sh-step-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .sh-num-input {
    width: 68px;
    min-height: 36px;
    height: 36px;
    margin: 0;
    padding: 0 6px;
    border-radius: var(--kc-radius-m);
    text-align: center;
    font-size: var(--kc-font-s);
    font-variant-numeric: tabular-nums;
    font-weight: 400;
  }

  .sh-unit-label {
    min-width: 28px;
    padding-inline-start: 4px;
    text-align: start;
    font-size: var(--kc-font-xs);
    font-weight: 400;
    line-height: 1;
    color: var(--kc-subtle-muted);
    white-space: nowrap;
  }

  /* Inline toggle switch (M3-native AA non-text contrast >= 3.0:1 in Light & Dark) */
  .sh-mixed-value {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--kc-subtle-muted);
  }

  .sh-switch-btn {
    box-sizing: border-box;
    appearance: none;
    position: relative;
    display: inline-flex;
    align-items: center;
    width: 46px;
    height: 26px;
    margin: 0;
    padding: 3px;
    border-radius: var(--kc-radius-pill);
    border: 1.5px solid var(--kc-subtle-muted);
    background: var(--kc-surface-recessed);
    font: inherit;
    cursor: pointer;
    flex-shrink: 0;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      border-color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-switch-btn.is-on {
    background: var(--sh-switch-on-bg);
    border-color: var(--sh-switch-on-bg);
  }

  .sh-switch-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .sh-switch-thumb {
    width: 17px;
    height: 17px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-subtle-muted);
    transform: translateX(0);
    transition:
      transform var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .sh-switch-btn.is-on .sh-switch-thumb {
    background: var(--kc-surface-card);
    box-shadow: 0 1px 3px var(--kc-scrim-light);
    transform: translateX(20px);
  }

  .sh-switch-btn.is-on:dir(rtl) .sh-switch-thumb,
  :host(:dir(rtl)) .sh-switch-btn.is-on .sh-switch-thumb {
    transform: translateX(-20px);
  }

  .sh-inactive-chevron:dir(rtl),
  :host(:dir(rtl)) .sh-inactive-chevron {
    transform: rotate(180deg);
  }

  .sh-inactive-block[open]:dir(rtl) .sh-inactive-chevron,
  :host(:dir(rtl)) .sh-inactive-block[open] .sh-inactive-chevron {
    transform: rotate(90deg);
  }

  .sh-select {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 216px;
    min-height: 36px;
    height: 36px;
    margin: 0;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-s);
    font-weight: 400;
  }

  .sh-time-input {
    width: 112px;
    min-height: 36px;
    height: 36px;
    margin: 0;
    padding: 0 8px;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-s);
    font-variant-numeric: tabular-nums;
    font-weight: 400;
  }

  .sh-icon-btn {
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
    font: inherit;
    --mdc-icon-size: 16px;
  }

  /* Keeps option controls aligned on the same desktop column axis as sibling rows with [↗]. */
  .sh-ctrl-spacer {
    display: inline-block;
    width: 36px;
    height: 36px;
    flex-shrink: 0;
  }

  .sh-pair-slot .sh-ctrl-spacer {
    display: none;
  }

  /* Gradual lights-on shift inline disclosure inside the lights_on_time row */
  .sh-shift-wrap {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 2px;
    min-width: 0;
  }

  .sh-shift-active {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 8px 12px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-active-fill);
    min-width: 0;
  }

  .sh-shift-active-text {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    line-height: 1.35;
    --mdc-icon-size: 16px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .sh-shift-active-text ha-icon {
    color: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .sh-shift-cancel-btn {
    flex-shrink: 0;
  }

  .sh-shift-trigger-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .sh-shift-toggle-btn {
    font-weight: 500;
  }

  .sh-shift-toggle-btn.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .sh-shift-panel {
    box-sizing: border-box;
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    min-width: 0;
  }

  .sh-shift-feedback {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sh-shift-hint {
    margin: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.45;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .sh-shift-inputs {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 14px;
    align-items: flex-end;
    min-width: 0;
  }

  .sh-shift-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .sh-shift-field-lbl {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .sh-shift-error {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.35;
    color: color-mix(
      in srgb,
      var(--error-color, #e53935) 64%,
      var(--primary-text-color, #212121)
    );
    overflow-wrap: anywhere;
  }

  .sh-shift-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Inline confirmation bar grid span */
  .sh-confirm-bar {
    grid-column: 1 / -1;
    margin-top: 6px;
    min-width: 0;
  }

  .sh-confirm-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 200px;
    min-width: 0;
  }

  .sh-confirm-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .sh-confirm-note {
    font-size: var(--kc-font-xs);
    font-weight: 400;
    color: var(--kc-subtle-muted);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

`;
