/**
 * Scoped Home Assistant-native styles for `custom:kraut-control-actuators-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`:
 * - Block `ha-card` with `overflow: visible` & `@container` responsiveness
 * - WCAG 2.1 AA contrast in Light & Dark modes (`--primary-text-color` on tinted badges/pills)
 * - 34px circular HA-native role icon badges + shared `.kc-icon-btn` / `.kc-btn-secondary`
 * - Clean 2-level narrow/mobile layout (`< 680px`) & 6-column desktop table (`>= 680px`)
 */

import { css } from "lit";

export const ACTUATORS_CARD_STYLES = css`
  ha-card {
    container-name: ac-card;
  }

  /* Compact chrome when mounted below a section heading card (show_header: false). */
  ha-card.no-header {
    padding: 6px 16px 8px;
  }

  /* On < 680px .ac-table-head is display:none but still first DOM child before .ac-scope-section. */
  ha-card.no-header .ac-wrap > .ac-table-head:first-child + .ac-scope-section .ac-list > .ac-row:first-child,
  ha-card.no-header .ac-wrap > .ac-table-head:first-child + .ac-scope-section .ac-list > .ac-group:first-child > .ac-group-head {
    padding-top: 4px;
  }

  ha-card.no-header .ac-wrap > .ac-scope-section:last-child .ac-list > .ac-row:last-child,
  ha-card.no-header .ac-wrap > .ac-scope-section:last-child .ac-list > .ac-group:last-child > .ac-row:last-child,
  ha-card.no-header .ac-wrap > .ac-sensors-section:last-child .ac-sensor-list > .ac-sensor-row:last-child {
    padding-bottom: 4px;
  }

  .ac-wrap {
    display: flex;
    flex-direction: column;
  }

  /* Tier 1 — Unified Status & Intervention Strip (0 px when healthy) */
  .ac-tier1 {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-bottom: 10px;
    margin-bottom: 6px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .ac-summary-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .ac-summary-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .ac-status-chip.is-amber {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 13%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 40%, transparent);
  }

  .ac-status-chip.is-amber ha-icon {
    color: var(--kc-warn-accent);
  }

  .ac-status-chip.is-fault {
    background: color-mix(in srgb, var(--error-color, #e53935) 13%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
  }

  .ac-status-chip.is-fault ha-icon {
    color: var(--error-color, #e53935);
  }

  .ac-status-chip.is-mode {
    background: color-mix(in srgb, var(--info-color, #039be5) 12%, transparent);
    border-color: color-mix(in srgb, var(--info-color, #039be5) 38%, transparent);
  }

  .ac-status-chip.is-mode ha-icon {
    color: var(--info-color, #039be5);
  }

  .ac-resume-all-btn {
    margin-left: auto;
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 13%, transparent);
    color: var(--primary-text-color);
  }

  .ac-resume-all-btn ha-icon {
    color: var(--kc-warn-accent);
  }

  .ac-resume-all-btn:hover:not(:disabled) {
    border-color: var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 22%, transparent);
    color: var(--primary-text-color);
  }

  /* Compact, calm P0 safety reminder integrated into Tier 1 (Option A) */
  .ac-safety-note {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
  }

  .ac-safety-note ha-icon {
    --mdc-icon-size: 15px;
    color: var(--kc-warn-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* Inline dismissible action error & non-destructive refresh error */
  .ac-action-alert,
  .ac-refresh-error {
    margin-top: 0;
    margin-bottom: 8px;
  }

  /* Multi-scope headings */
  .ac-scope-heading {
    font-size: var(--kc-font-xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--secondary-text-color);
    padding: 10px 4px 4px;
  }

  .ac-table-head + .ac-scope-section .ac-scope-heading,
  .ac-wrap > .ac-sensors-section:first-child .ac-scope-heading {
    padding-top: 2px;
  }

  /* Desktop table header (hidden on narrow/mobile < 680px) */
  .ac-table-head {
    display: none;
  }

  .ac-list {
    display: flex;
    flex-direction: column;
  }

  /* Narrow/mobile (< 680px): clean 2-level divider row */
  .ac-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "ident actions"
      "meta meta"
      "menu menu";
    align-items: center;
    column-gap: 8px;
    row-gap: 6px;
    padding: 10px 4px;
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
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 9%, transparent);
  }

  .ac-row.is-hold {
    background: color-mix(in srgb, #fb8c00 8%, transparent);
  }

  .ac-row.is-fault {
    background: color-mix(in srgb, var(--error-color, #e53935) 9%, transparent);
  }

  /* Role group header & subrows (aligned to exact 48px text edge on mobile) */
  .ac-group-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "ident prio"
      "reason reason";
    align-items: center;
    column-gap: 8px;
    row-gap: 3px;
    padding: 10px 4px 6px;
    border-top: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
  }

  .ac-group-ident {
    grid-area: ident;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .ac-group-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }

  .ac-group-count {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
  }

  .ac-group-reason {
    grid-area: reason;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    padding-left: 44px;
  }

  .ac-group-prio {
    grid-area: prio;
    justify-self: end;
  }

  .ac-row.is-subrow {
    padding-top: 8px;
    padding-bottom: 8px;
    padding-left: 48px;
    border-top: 1px solid color-mix(in srgb, var(--kc-divider) 65%, transparent);
    position: relative;
  }

  /* Vertical connector centered directly beneath the 34px group icon (4px + 17px = 21px) */
  .ac-row.is-subrow::before {
    content: "";
    position: absolute;
    left: 20px;
    top: 6px;
    bottom: 6px;
    width: 2px;
    border-radius: 2px;
    background: var(--kc-border-strong);
  }

  /* Device identity button (triggers native HA more-info) */
  .ac-ident {
    grid-area: ident;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    text-align: left;
    color: inherit;
    cursor: pointer;
    font: inherit;
    border-radius: var(--kc-radius-s);
  }

  /* Circular 34px HA-native role icon container */
  .ac-icon-wrap {
    flex: 0 0 34px;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--ac-icon-color, var(--primary-color, #03a9f4));
    background: color-mix(
      in srgb,
      var(--ac-icon-color, var(--primary-color, #03a9f4)) 14%,
      transparent
    );
    transition: background-color 0.18s ease, color 0.18s ease;
  }

  .ac-icon-wrap.is-off {
    color: var(--disabled-text-color, rgba(127, 127, 127, 0.55));
    background: var(--kc-surface-subtle);
  }

  .ac-icon-wrap.is-paused {
    color: var(--kc-warn-accent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 16%, transparent);
  }

  .ac-icon-wrap.is-fault {
    color: var(--error-color, #e53935);
    background: color-mix(in srgb, var(--error-color, #e53935) 16%, transparent);
  }

  .ac-icon {
    --mdc-icon-size: 19px;
    flex: 0 0 auto;
    color: inherit;
  }

  .ac-ident-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .ac-name-line {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
  }

  .ac-name {
    display: block;
    font-size: var(--kc-font-m);
    font-weight: var(--ha-font-weight-medium, 500);
    line-height: 20px;
    color: var(--primary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ac-drill-icon {
    --mdc-icon-size: 11px;
    opacity: 0.35;
  }

  .ac-ident:hover .ac-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .ac-ident:hover .ac-name {
    color: var(--primary-color, #03a9f4);
  }

  .ac-sub {
    display: block;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 16px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Narrow/mobile 2-level meta block (flattens via display:contents at >= 680px) */
  .ac-meta {
    grid-area: meta;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-left: 44px;
    min-width: 0;
  }

  .ac-row.is-subrow .ac-meta {
    padding-left: 0;
  }

  .ac-telemetry {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .ac-telemetry-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
    flex-shrink: 0;
  }

  .ac-status-cell {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-variant-numeric: tabular-nums;
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: var(--kc-lh-tight);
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
    box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.5);
    animation: kc-dot-pulse 2.4s ease-out infinite;
  }

  .ac-dot.is-paused {
    background: var(--warning-color, #f59e0b);
  }

  .ac-dot.is-fault {
    background: var(--error-color, #e53935);
  }

  @keyframes kc-dot-pulse {
    0% {
      box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.5);
    }
    70% {
      box-shadow: 0 0 0 6px rgba(34, 197, 94, 0);
    }
    100% {
      box-shadow: 0 0 0 0 rgba(34, 197, 94, 0);
    }
  }

  .ac-status-pair {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .ac-val-actual {
    color: var(--primary-text-color);
  }

  .ac-arrow {
    color: var(--secondary-text-color);
    font-weight: 600;
  }

  /* State-aware WCAG AA divergence target pill */
  .ac-val-target {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 6px;
    border-radius: var(--kc-radius-s);
    color: var(--primary-text-color);
    font-weight: 600;
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 13%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 38%, transparent);
  }

  .ac-val-target.is-held {
    background: var(--kc-surface-subtle);
    border: 1px dashed var(--kc-border-strong);
    color: var(--secondary-text-color);
    font-weight: 500;
  }

  .ac-val-target.is-advisory {
    background: color-mix(in srgb, var(--info-color, #039be5) 10%, transparent);
    border: 1px dashed color-mix(in srgb, var(--info-color, #039be5) 45%, transparent);
    color: var(--primary-text-color);
    font-weight: 500;
  }

  .ac-val-target.is-advisory .ac-target-icon {
    color: var(--info-color, #039be5);
  }

  .ac-val-target.is-fault {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 16%, transparent);
    border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 48%, transparent);
    color: var(--primary-text-color);
  }

  .ac-target-icon {
    --mdc-icon-size: 13px;
    flex-shrink: 0;
  }

  .ac-val-target.is-fault .ac-target-icon {
    color: var(--kc-warn-accent);
  }

  .ac-target-prefix {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--secondary-text-color);
  }

  .ac-val-tip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 1px;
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
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px 6px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .ac-reason-cell:empty {
    display: none;
  }

  .ac-prio-cell {
    display: inline-flex;
    align-items: center;
  }

  .ac-prio-cell:empty,
  .ac-prio-cell.is-empty {
    display: none;
  }

  /* WCAG AA Priority Pill: 1:1 aligned with status-card (.st-prio) */
  /* Priority pill uses shared KC_PRIO_BADGE_STYLES (.kc-prio, .kc-prio-dot) */

  /* Row pause / manual-hold pill (MDI icon + WCAG AA primary text) */
  .ac-ctrl-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 13%, transparent);
    border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 38%, transparent);
    color: var(--primary-text-color);
    --mdc-icon-size: 13px;
  }

  .ac-ctrl-pill ha-icon {
    color: var(--kc-warn-accent);
    flex-shrink: 0;
  }

  /* Row user-limit transparency chip */
  .ac-limit-wrap {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    max-width: 100%;
  }

  .ac-limit-chip {
    --ac-limit-accent: var(--info-color, #039be5);
    padding: 2px 7px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    font-variant-numeric: tabular-nums;
    background: color-mix(in srgb, var(--ac-limit-accent) 11%, transparent);
    border-color: color-mix(in srgb, var(--ac-limit-accent) 34%, transparent);
    color: var(--primary-text-color);
    --mdc-icon-size: 13px;
  }

  .ac-limit-chip ha-icon:not(.ac-limit-drill) {
    color: color-mix(in srgb, var(--ac-limit-accent) 76%, var(--primary-text-color));
    flex-shrink: 0;
  }

  .ac-limit-chip.is-warning {
    --ac-limit-accent: var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--ac-limit-accent) 14%, transparent);
    border-color: color-mix(in srgb, var(--ac-limit-accent) 44%, transparent);
  }

  .ac-limit-chip.is-warning ha-icon:not(.ac-limit-drill) {
    color: var(--kc-warn-accent);
  }

  .ac-limit-chip.is-interactive {
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .ac-limit-chip.is-interactive:hover {
    background: color-mix(in srgb, var(--ac-limit-accent) 20%, transparent);
    border-color: color-mix(in srgb, var(--ac-limit-accent) 56%, transparent);
  }

  .ac-limit-drill {
    --mdc-icon-size: 11px;
    opacity: 0.55;
  }

  .ac-limit-chip.is-interactive:hover .ac-limit-drill {
    opacity: 0.95;
  }

  /* Actions cell with shared 36x36 .kc-icon-btn controls */
  .ac-actions {
    grid-area: actions;
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }

  .ac-icon-btn[aria-expanded="true"] {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, transparent);
    color: var(--primary-color, #03a9f4);
    border-color: var(--primary-color, #03a9f4);
  }

  .ac-icon-btn.is-resume {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 16%, transparent);
    color: var(--primary-text-color);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 48%, transparent);
  }

  .ac-icon-btn.is-resume ha-icon {
    color: var(--kc-warn-accent);
  }

  .ac-icon-btn.is-resume:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 26%, transparent);
    border-color: var(--warning-color, #f59e0b);
    color: var(--primary-text-color);
  }

  /* Inline duration drawer */
  .ac-menu {
    grid-area: menu;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    margin-top: 2px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
  }

  .ac-menu-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    margin-right: 2px;
    white-space: nowrap;
  }

  .ac-menu-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    padding: 4px 11px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 46%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 13%, transparent);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .ac-menu-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 24%, transparent);
    border-color: var(--warning-color, #f59e0b);
  }

  .ac-menu-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .ac-menu-btn.is-cancel {
    border-color: var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
  }

  .ac-menu-btn.is-cancel:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }

  /* Skeleton placeholder rows (zero CLS during initial fetch) */
  .ac-skel-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 4px;
    border-top: 1px solid var(--kc-divider);
  }

  .ac-skel-row:first-child {
    border-top: none;
    padding-top: 2px;
  }

  .ac-skel-circle {
    width: 34px;
    height: 34px;
  }

  .ac-skel-action {
    width: 36px;
    height: 36px;
    border-radius: var(--kc-radius-m);
    flex-shrink: 0;
  }

  /* Tent climate probes & placement list */
  .ac-sensors-section {
    margin-top: 6px;
  }
  .ac-sensor-list {
    display: flex;
    flex-direction: column;
  }
  .ac-sensor-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding: 8px 4px;
    border-top: 1px solid var(--kc-divider);
    transition: background-color 0.15s ease;
  }
  .ac-sensor-row:first-child {
    border-top: none;
  }
  .ac-sensor-row:hover {
    background: var(--kc-hover-bg);
  }
  .ac-sensor-row.is-monitor .ac-name {
    color: var(--secondary-text-color);
  }
  .ac-sensor-ident {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    flex: 1 1 160px;
  }
  .ac-name-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    max-width: 100%;
    border: none;
    background: transparent;
    padding: 0;
    margin: 0;
    font: inherit;
    color: var(--primary-text-color);
    cursor: pointer;
    text-align: left;
    border-radius: var(--kc-radius-s);
  }
  .ac-name-btn:hover,
  .ac-name-btn:hover .ac-name {
    color: var(--primary-color, #03a9f4);
  }
  .ac-name-btn:hover .ac-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }
  .ac-sensor-meta {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    margin-left: auto;
  }
  .ac-placement-chip {
    font-size: var(--kc-font-xs);
    font-weight: 600;
  }
  .ac-placement-chip.is-canopy {
    border-color: color-mix(in srgb, #10b981 48%, transparent);
    background: color-mix(in srgb, #10b981 12%, transparent);
  }
  .ac-placement-chip.is-upper {
    border-color: color-mix(in srgb, #ef4444 45%, transparent);
    background: color-mix(in srgb, #ef4444 10%, transparent);
  }
  .ac-placement-chip.is-lower {
    border-color: color-mix(in srgb, #6366f1 45%, transparent);
    background: color-mix(in srgb, #6366f1 10%, transparent);
  }
  .ac-placement-chip.is-controller_probe {
    border-color: color-mix(in srgb, #a855f7 45%, transparent);
    background: color-mix(in srgb, #a855f7 10%, transparent);
  }
  .ac-placement-chip.is-monitor_only {
    border-color: var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
  }
  .ac-sensor-ui-note {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }
  .ac-sensor-val {
    font-size: var(--kc-font-s);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    min-width: 48px;
    text-align: right;
  }
  /* WCAG 2.1 AA fault readout: primary text on tinted pill + red icon (avoids low-contrast red text). */
  .ac-sensor-val.is-fault {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    padding: 2px 7px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    color: var(--primary-text-color);
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, transparent);
    border: 1px solid color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
    --mdc-icon-size: 13px;
  }
  .ac-sensor-val.is-fault ha-icon {
    color: var(--error-color, #e53935);
    flex-shrink: 0;
  }

  /* Desktop 6-column table layout via Container Query (min tracks + gaps + padding = 672px <= 680px). */
  @container ac-card (min-width: 680px) {
    ha-card.no-header .ac-wrap > .ac-table-head:first-child {
      padding-top: 2px;
    }

    ha-card.no-header .ac-wrap > .ac-table-head:first-child + .ac-scope-section .ac-list > .ac-row:first-child {
      padding-top: 8px;
    }

    ha-card.no-header .ac-wrap > .ac-table-head:first-child + .ac-scope-section .ac-list > .ac-group:first-child > .ac-group-head {
      padding-top: 9px;
    }

    .ac-scope-heading {
      padding: 10px 8px 4px;
    }

    /* Fixed PRIO (76px) and ACTION (80px) tracks keep all rows aligned with the header. */
    .ac-table-head {
      display: grid;
      grid-template-columns:
        minmax(150px, 2.1fr)
        minmax(120px, 1.55fr)
        minmax(72px, 0.55fr)
        minmax(108px, 1.35fr)
        76px
        80px;
      align-items: center;
      column-gap: 10px;
      padding: 4px 8px 8px;
      border-bottom: 1px solid var(--kc-divider);
      font-size: var(--kc-font-xs);
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--secondary-text-color);
    }

    .ac-th-status {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .ac-th-status kc-tooltip {
      --kc-tip-size: 14px;
      --kc-tip-font-size: 9.5px;
      --kc-tip-gap: 0px;
      --kc-tip-offset-y: -0.5px;
    }

    .ac-th-power {
      text-align: right;
      padding-right: 4px;
    }

    .ac-th-prio {
      text-align: center;
    }

    .ac-th-action {
      text-align: right;
    }

    .ac-row {
      grid-template-columns:
        minmax(150px, 2.1fr)
        minmax(120px, 1.55fr)
        minmax(72px, 0.55fr)
        minmax(108px, 1.35fr)
        76px
        80px;
      grid-template-areas:
        "ident status power reason prio actions"
        "menu menu menu menu menu menu";
      column-gap: 10px;
      row-gap: 0;
      padding: 8px 8px;
    }

    .ac-sensor-row {
      padding: 8px 8px;
    }

    .ac-meta,
    .ac-telemetry,
    .ac-telemetry-right {
      display: contents;
    }

    .ac-status-cell {
      grid-area: status;
    }

    /* Desktop shows the "Actual / Target" column header, so hide narrow-only micro-prefix. */
    .ac-target-prefix {
      display: none;
    }

    .ac-power-cell {
      grid-area: power;
      text-align: right;
      padding-right: 4px;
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
      gap: 5px 6px;
    }

    .ac-reason-cell:empty {
      display: block;
    }

    .ac-prio-cell {
      grid-area: prio;
      display: inline-flex;
      justify-content: center;
    }

    .ac-prio-cell:empty,
    .ac-prio-cell.is-empty {
      display: inline-flex;
      color: var(--secondary-text-color);
      font-size: var(--kc-font-xs);
    }

    .ac-group-head {
      grid-template-columns:
        minmax(150px, 2.1fr)
        minmax(120px, 1.55fr)
        minmax(72px, 0.55fr)
        minmax(108px, 1.35fr)
        76px
        80px;
      grid-template-areas: "ident . . reason prio .";
      column-gap: 10px;
      padding: 9px 8px 6px;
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

    /* Align subrow name (8 + 44 = 52px) with group title (8 + 34 + 10 = 52px) */
    .ac-row.is-subrow .ac-ident {
      padding-left: 44px;
    }

    /* Center connector under desktop 34px group icon (8 + 17 = 25px) */
    .ac-row.is-subrow::before {
      left: 24px;
    }

    .ac-menu {
      margin-top: 8px;
    }

    .ac-menu-btn.is-cancel {
      margin-left: auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ac-dot.is-pulse {
      animation: none;
    }
    .ac-row,
    .ac-sensor-row,
    .ac-icon-wrap,
    .ac-drill-icon,
    .ac-limit-chip.is-interactive,
    .ac-menu-btn {
      transition: none;
    }
  }
`;
