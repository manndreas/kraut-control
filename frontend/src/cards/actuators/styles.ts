/**
 * Scoped Home Assistant-native Material 3 styles for `custom:kraut-control-actuators-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`:
 * - Block `ha-card` with `overflow: visible` & `@container` responsiveness
 * - Borderless Material 3 tonal actuator tiles (`--kc-surface-tonal` / `--kc-surface-tonal-hover`)
 *   aligned symmetrically with `status-card` outer padding (`10px` / `10px 12px`) and `36px` icon rhythm
 * - Single-column stacked tiles on narrow/Lung Room containers (`< 680px`) expanding to a balanced
 *   2-column tile grid on wide desktop containers (`>= 680px`)
 * - WCAG 2.2 AA contrast in Light, HA Core Light, Dark, and Forced Colors modes
 */

import { css } from "lit";

export const ACTUATORS_CARD_STYLES = css`
  ha-card {
    container-name: ac-card;
  }

  /* Align compact no-header cards symmetrically with status-card above on the Lung Rooms view. */
  ha-card.no-header {
    padding-block: 10px;
    padding-inline: 10px 12px;
  }

  .ac-wrap {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  /* Tier 1 — Unified Status & Intervention Strip (0 px when healthy) */
  .ac-tier1 {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-bottom: 10px;
    margin-bottom: 10px;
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

  .ac-resume-all-btn {
    margin-inline-start: auto;
    background: var(--kc-tint-warn);
    color: var(--primary-text-color);
  }

  .ac-resume-all-btn ha-icon {
    color: var(--kc-warn-accent);
  }

  .ac-resume-all-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
  }

  /* Compact, calm P0 safety reminder integrated into Tier 1 */
  .ac-safety-note {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .ac-safety-note ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    --mdc-icon-size: 15px;
    line-height: 1;
    color: var(--kc-warn-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* Inline dismissible action error & non-destructive refresh error */
  .ac-action-alert,
  .ac-refresh-error {
    margin-top: 0;
    margin-bottom: 10px;
  }

  /* Multi-scope headings */
  .ac-scope-section + .ac-scope-section {
    margin-top: 12px;
  }

  .ac-scope-heading {
    font-size: var(--kc-font-xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--kc-subtle-muted);
    padding: 2px 2px 8px;
  }

  /* Responsive Material 3 tonal tile container (1-col narrow, 2-col >= 680px) */
  .ac-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    min-width: 0;
  }

  /* Borderless Material 3 tonal actuator tile */
  .ac-row {
    box-sizing: border-box;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "ident actions"
      "meta meta"
      "menu menu";
    align-items: start;
    align-content: start;
    column-gap: 8px;
    row-gap: 6px;
    min-width: 0;
    padding: 10px 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ac-row:hover {
    background: var(--kc-surface-tonal-hover);
  }

  /* Semantic state tiles: borderless tonal tint + 3px start accent (>= 3:1 in Light & Dark) */
  .ac-row.is-excluded {
    padding-inline-start: 9px;
    border-inline-start: 3px solid var(--kc-warn-accent);
    background: var(--kc-tint-warn);
  }

  .ac-row.is-excluded:hover {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--kc-surface-card, #fff));
  }

  .ac-row.is-hold {
    padding-inline-start: 9px;
    border-inline-start: 3px solid var(--kc-warn-accent);
    background: var(--kc-tint-warn);
  }

  .ac-row.is-hold:hover {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--kc-surface-card, #fff));
  }

  .ac-row.is-fault {
    padding-inline-start: 9px;
    border-inline-start: 3px solid var(--kc-error-accent);
    background: var(--kc-tint-error);
  }

  .ac-row.is-fault:hover {
    background: color-mix(in srgb, var(--error-color, #e53935) 20%, var(--kc-surface-card, #fff));
  }

  /* Role group container tile with shared header & indented subrows */
  .ac-group {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding: 10px 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
  }

  .ac-group-head {
    box-sizing: border-box;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "ident prio"
      "reason reason";
    align-items: center;
    column-gap: 8px;
    row-gap: 4px;
    min-width: 0;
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
    min-width: 0;
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .ac-group-reason {
    grid-area: reason;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-subtle-muted);
    padding-inline-start: 46px;
    overflow-wrap: anywhere;
  }

  .ac-group-prio {
    grid-area: prio;
    justify-self: end;
  }

  .ac-row.is-subrow {
    padding-block: 8px;
    padding-inline: 14px 8px;
    margin-inline-start: 32px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-card);
    position: relative;
  }

  .ac-row.is-subrow:hover {
    background: var(--kc-surface-tonal-hover);
  }

  .ac-row.is-subrow.is-excluded,
  .ac-row.is-subrow.is-hold {
    padding-inline-start: 11px;
    background: var(--kc-tint-warn);
  }

  .ac-row.is-subrow.is-fault {
    padding-inline-start: 11px;
    background: var(--kc-tint-error);
  }

  /* Vertical connector centered directly beneath the 36px group icon (18px - 32px = -14px) */
  .ac-row.is-subrow::before {
    content: "";
    position: absolute;
    inset-inline-start: -15px;
    top: 4px;
    bottom: 4px;
    width: 2px;
    border-radius: 2px;
    background: var(--kc-border-strong);
  }

  /* Device identity button (triggers native HA more-info); min-height preserves >= 24px touch target on subrows */
  .ac-ident {
    appearance: none;
    box-sizing: border-box;
    grid-area: ident;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    max-width: 100%;
    min-height: 36px;
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    text-align: start;
    color: inherit;
    cursor: pointer;
    font: inherit;
    border-radius: var(--kc-radius-s);
  }

  .ac-row.is-subrow .ac-ident {
    min-height: 28px;
  }

  /* Circular 36px HA-native role icon container (extends KC_ICON_CIRCLE_STYLES) */
  .ac-icon-wrap {
    --kc-icon-circle-size: 36px;
    --kc-icon-circle-icon: 20px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  /* Mix bright role accents toward primary text so active icons clear >= 3:1 in Light & Dark modes. */
  .ac-icon-wrap:not(.is-off):not(.is-paused):not(.is-fault) {
    color: color-mix(
      in srgb,
      var(--ac-icon-color, var(--primary-color, #03a9f4)) 64%,
      var(--primary-text-color, #212121)
    );
    background: color-mix(
      in srgb,
      var(--ac-icon-color, var(--primary-color, #03a9f4)) 14%,
      var(--kc-surface-card, #fff)
    );
  }

  /* Lift muted off-state circles off the tonal tile surface so their round silhouette stays legible. */
  .ac-icon-wrap.is-off {
    background: var(--kc-surface-card);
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
    --mdc-icon-size: 12px;
  }

  .ac-ident:hover .ac-name {
    color: var(--kc-primary-ink);
  }

  .ac-ident:hover .ac-drill-icon {
    color: var(--kc-primary-accent);
  }

  .ac-sub {
    display: block;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    line-height: 16px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Tile telemetry + reason body aligned beneath device title (36px icon + 10px gap = 46px) */
  .ac-meta {
    grid-area: meta;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-inline-start: 46px;
    min-width: 0;
  }

  .ac-row.is-subrow .ac-meta {
    padding-inline-start: 0;
  }

  .ac-telemetry {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px 8px;
    flex-wrap: wrap;
    min-width: 0;
    min-height: 22px;
  }

  .ac-telemetry-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-inline-start: auto;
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
    background: var(--kc-subtle-muted);
  }

  .ac-dot.is-on {
    background: var(--kc-ok-accent);
  }

  .ac-dot.is-pulse {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--success-color, #43a047) 50%, transparent);
    animation: kc-dot-pulse 2.4s ease-out infinite;
  }

  .ac-dot.is-paused {
    background: var(--kc-warn-accent);
  }

  .ac-dot.is-fault {
    background: var(--kc-error-accent);
  }

  @keyframes kc-dot-pulse {
    0% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--success-color, #43a047) 50%, transparent);
    }
    70% {
      box-shadow: 0 0 0 6px transparent;
    }
    100% {
      box-shadow: 0 0 0 0 transparent;
    }
  }

  .ac-status-pair {
    display: inline-flex;
    align-items: center;
    gap: 3px 5px;
    flex-wrap: wrap;
    min-width: 0;
    max-width: 100%;
  }

  .ac-val-actual {
    color: var(--primary-text-color);
  }

  .ac-arrow {
    color: var(--kc-subtle-muted);
    font-weight: 600;
  }

  .ac-arrow:dir(rtl),
  :host(:dir(rtl)) .ac-arrow {
    display: inline-block;
    scale: -1 1;
  }

  /* State-aware WCAG AA divergence target pill */
  .ac-val-target {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    border: none;
    color: var(--primary-text-color);
    font-weight: 600;
    white-space: nowrap;
    background: var(--kc-active-fill);
  }

  .ac-val-target.is-held {
    background: var(--kc-surface-card);
    border: 1px dashed var(--kc-border-strong);
    color: var(--kc-subtle-muted);
    font-weight: 500;
  }

  .ac-val-target.is-advisory {
    background: var(--kc-tint-info);
    border: 1px dashed color-mix(in srgb, var(--info-color, #039be5) 48%, transparent);
    color: var(--primary-text-color);
    font-weight: 500;
  }

  .ac-val-target.is-advisory .ac-target-icon {
    color: var(--kc-info-accent);
  }

  .ac-val-target.is-fault {
    background: var(--kc-tint-warn);
    color: var(--primary-text-color);
  }

  .ac-target-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 13px;
    height: 13px;
    --mdc-icon-size: 13px;
    line-height: 1;
    flex-shrink: 0;
  }

  .ac-val-target.is-fault .ac-target-icon {
    color: var(--kc-warn-accent);
  }

  .ac-target-prefix {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .ac-val-tip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }

  .ac-val-hint {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    font-weight: 400;
  }

  .ac-power-cell {
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--kc-subtle-muted);
    white-space: nowrap;
  }

  button.ac-power-cell {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 24px;
    min-width: 24px;
    margin: -4px -4px;
    padding: 4px 4px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    font: inherit;
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--kc-subtle-muted);
    cursor: pointer;
    transition:
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  button.ac-power-cell:hover {
    color: var(--kc-primary-ink);
    background: var(--kc-state-hover);
  }

  .ac-power-cell.is-empty {
    display: none;
  }

  .ac-reason-cell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-subtle-muted);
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

  /* Row pause / manual-hold pill lifted onto card surface when sitting on tinted excluded tile */
  .ac-ctrl-pill {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    background: var(--kc-surface-card);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--warning-color, #ffa600) 45%, transparent);
  }

  .ac-ctrl-pill > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-box: normal;
  }

  /* Row user-limit & capacity transparency chips (tints come from KC_CHIP_STYLES .is-info / .is-warn) */
  .ac-limit-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .ac-limit-wrap .ac-val-tip {
    --kc-tip-gap: 0px;
  }

  .ac-limit-chip {
    --ac-limit-accent: var(--info-color, #039be5);
    min-width: 0;
    padding-inline: 8px;
    line-height: var(--kc-lh-tight);
    --mdc-icon-size: 13px;
  }

  .ac-limit-chip.is-warning {
    --ac-limit-accent: var(--warning-color, #ffa600);
  }

  .ac-limit-chip.is-interactive {
    cursor: pointer;
  }

  .ac-limit-chip.is-interactive:hover:not(:disabled) {
    background: color-mix(in srgb, var(--ac-limit-accent, #039be5) 22%, var(--kc-surface-card, #fff));
  }

  .ac-limit-chip ha-icon.ac-limit-drill {
    --mdc-icon-size: 12px;
    color: var(--kc-subtle-muted);
  }

  .ac-limit-chip.is-interactive:hover:not(:disabled) ha-icon.ac-limit-drill {
    color: var(--kc-primary-accent);
  }

  /* Bundled physical-device helper chips (mode select, upstream plug, linked power sensor) */
  .ac-aux-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin-top: 2px;
  }

  .ac-aux-chip {
    min-height: 24px;
    min-width: 24px;
    padding-inline: 8px;
    gap: 4px;
    --mdc-icon-size: 13px;
  }

  .ac-aux-chip.is-muted {
    background: var(--kc-surface-card);
  }

  .ac-row.is-subrow .ac-aux-chip.is-muted {
    background: var(--kc-surface-tonal);
  }

  .ac-row.is-fault .ac-aux-chip.is-error {
    background: var(--kc-surface-card);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--error-color, #db4437) 45%, transparent);
  }

  .ac-aux-chip.is-ok:hover:not(:disabled) {
    background: color-mix(in srgb, var(--success-color, #43a047) 22%, var(--kc-surface-card, #fff));
  }

  .ac-aux-chip.is-warn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, var(--kc-surface-card, #fff));
  }

  .ac-aux-chip.is-error:hover:not(:disabled) {
    background: color-mix(in srgb, var(--error-color, #db4437) 22%, var(--kc-surface-card, #fff));
  }

  .ac-aux-chip ha-icon.ac-aux-drill {
    --mdc-icon-size: 12px;
    color: var(--kc-subtle-muted);
  }

  .ac-aux-chip:hover:not(:disabled) ha-icon.ac-aux-drill {
    color: var(--kc-primary-accent);
  }

  /* Circular tonal action buttons lifted crisply off the tonal actuator tile */
  .ac-actions {
    grid-area: actions;
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    flex-shrink: 0;
  }

  .ac-icon-btn {
    background: var(--kc-surface-card);
  }

  .ac-icon-btn:hover:where(:not(:disabled)) {
    background: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 12%,
      var(--kc-surface-card, #fff)
    );
  }

  .ac-icon-btn[aria-expanded="true"] {
    background: var(--kc-active-fill);
    color: var(--kc-primary-accent);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .ac-icon-btn.is-resume {
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    box-shadow: inset 0 0 0 1.5px var(--kc-warn-accent);
  }

  .ac-icon-btn.is-resume ha-icon {
    color: var(--kc-warn-accent);
  }

  .ac-icon-btn.is-resume:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
  }

  /* Inline duration drawer tucked cleanly inside the tonal tile */
  .ac-menu {
    box-sizing: border-box;
    grid-area: menu;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    padding: 8px 10px;
    margin-top: 4px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-card);
    animation: kc-panel-in var(--kc-dur-enter, 180ms)
      var(--kc-ease-out, cubic-bezier(0, 0, 0.2, 1)) backwards;
  }

  .ac-menu-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
    margin-inline-end: 2px;
    white-space: nowrap;
  }

  .ac-menu-btn {
    background: var(--kc-tint-warn);
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
  }

  .ac-menu-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 24%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
  }

  .ac-menu-btn.is-cancel {
    margin-inline-start: auto;
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
  }

  .ac-menu-btn.is-cancel:hover:not(:disabled) {
    color: var(--primary-text-color);
    background: var(--kc-surface-tonal-hover);
  }

  /* Skeleton placeholder tiles (zero CLS during initial fetch) */
  .ac-skel-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
  }

  .ac-skel-circle {
    width: 36px;
    height: 36px;
  }

  .ac-skel-action {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  /* Tent climate probes & placement list (matching tonal tiles) */
  .ac-sensors-section {
    margin-top: 12px;
  }

  .ac-sensors-section.is-sensors-only {
    margin-top: 0;
  }

  .ac-sensor-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    min-width: 0;
  }

  .ac-sensor-row {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
    padding: 10px 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ac-sensor-row:hover {
    background: var(--kc-surface-tonal-hover);
  }

  .ac-sensor-row.is-monitor .ac-name {
    color: var(--kc-subtle-muted);
  }

  .ac-sensor-ident {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    flex: 1 1 150px;
  }

  .ac-name-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    max-width: 100%;
    min-height: 36px;
    border: none;
    background: transparent;
    padding: 0;
    margin: 0;
    font: inherit;
    color: var(--primary-text-color);
    cursor: pointer;
    text-align: start;
    border-radius: var(--kc-radius-s);
  }

  .ac-name-btn:hover,
  .ac-name-btn:hover .ac-name {
    color: var(--kc-primary-ink);
  }

  .ac-name-btn:hover .ac-drill-icon {
    color: var(--kc-primary-accent);
  }

  .ac-sensor-meta {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    min-width: 0;
    max-width: 100%;
    margin-inline-start: auto;
  }

  .ac-sensor-placement {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px 6px;
    min-width: 0;
  }

  .ac-placement-chip {
    max-width: 140px;
  }

  .ac-placement-chip.is-canopy {
    background: color-mix(
      in srgb,
      var(--kc-placement-canopy, #10b981) 14%,
      var(--kc-surface-card, #fff)
    );
  }

  .ac-placement-chip.is-upper {
    background: color-mix(
      in srgb,
      var(--kc-placement-upper, #ef4444) 14%,
      var(--kc-surface-card, #fff)
    );
  }

  .ac-placement-chip.is-lower {
    background: color-mix(
      in srgb,
      var(--kc-placement-lower, #6366f1) 14%,
      var(--kc-surface-card, #fff)
    );
  }

  .ac-placement-chip.is-controller_probe {
    background: color-mix(
      in srgb,
      var(--kc-placement-controller-probe, #a855f7) 14%,
      var(--kc-surface-card, #fff)
    );
  }

  .ac-placement-chip.is-monitor_only {
    background: var(--kc-surface-card);
    color: var(--kc-subtle-muted);
  }

  .ac-sensor-ui-note {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
  }

  .ac-cal-wrap,
  .ac-implausible-wrap {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .ac-cal-chip,
  .ac-cal-due-chip,
  .ac-implausible-chip {
    font-variant-numeric: tabular-nums;
    --mdc-icon-size: 13px;
  }

  button.ac-cal-due-chip.is-interactive {
    min-height: 24px;
    cursor: pointer;
  }

  button.ac-cal-due-chip.is-interactive:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, var(--kc-surface-card, #fff));
  }

  button.ac-cal-due-chip.is-interactive:hover:not(:disabled) .kc-drill-icon {
    color: var(--kc-primary-accent);
  }

  .ac-cal-chip > span,
  .ac-cal-due-chip > span,
  .ac-implausible-chip > span {
    text-box: normal;
  }

  .ac-sensor-val {
    font-size: var(--kc-font-s);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    min-width: 52px;
    white-space: nowrap;
    text-align: end;
  }

  /* WCAG 2.2 AA fault readout: primary text on tinted pill + error icon. */
  .ac-sensor-val.is-fault {
    min-width: 0;
  }

  /* Calm admin-only Settings Hub return footer */
  .ac-footer {
    justify-content: flex-end;
    margin-top: 12px;
    padding-top: 10px;
  }

  .ac-settings-btn {
    padding-inline: 12px;
    --mdc-icon-size: 15px;
  }

  .ac-settings-btn ha-icon:first-child {
    color: var(--kc-primary-accent);
  }

  .ac-settings-btn:hover:not(:disabled) .kc-drill-icon {
    color: var(--kc-primary-accent);
  }

  /* Compact reflow on ultra-narrow (< 340px) containers so tiles stay legible down to 320px */
  @container ac-card (max-width: 340px) {
    .ac-meta,
    .ac-group-reason {
      padding-inline-start: 0;
    }

    .ac-row.is-subrow {
      margin-inline-start: 16px;
    }

    .ac-row.is-subrow::before {
      inset-inline-start: -10px;
    }
  }

  /* Balanced 2-column responsive Material 3 tonal tile grid on wide desktop views (>= 680px) */
  @container ac-card (min-width: 680px) {
    .ac-list,
    .ac-sensor-list {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }

    /* Keep lone items full-width so a single actuator or sensor never sits half-empty. */
    .ac-list:has(> :only-child),
    .ac-sensor-list:has(> :only-child) {
      grid-template-columns: minmax(0, 1fr);
    }

    .ac-group {
      grid-column: 1 / -1;
    }
  }

  @media (pointer: coarse) {
    .ac-icon-btn {
      width: 44px;
      height: 44px;
    }

    .ac-aux-chip {
      min-height: 32px;
    }
  }

  @media (forced-colors: active) {
    .ac-row,
    .ac-group,
    .ac-sensor-row,
    .ac-menu,
    .ac-val-target,
    .ac-placement-chip,
    .ac-cal-chip,
    .ac-cal-due-chip,
    .ac-implausible-chip,
    .ac-ctrl-pill,
    .ac-skel-row {
      border: 1px solid CanvasText;
    }

    .ac-row:is(.is-excluded, .is-hold, .is-fault) {
      border-inline-start-width: 3px;
    }

    .ac-dot {
      border: 1px solid CanvasText;
    }

    .ac-icon-btn,
    .ac-aux-chip {
      border: 1px solid ButtonBorder;
    }

    .ac-icon-btn[aria-expanded="true"],
    .ac-icon-btn.is-resume {
      border-color: Highlight;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ac-dot.is-pulse,
    .ac-menu {
      animation: none;
    }
    .ac-row,
    .ac-sensor-row,
    .ac-icon-wrap,
    button.ac-power-cell {
      transition: none;
    }
  }
`;
