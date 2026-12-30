/**
 * Scoped Home Assistant-native Material 3 styles for `custom:kraut-control-status-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`:
 * - Borderless Material 3 tonal surfaces with retired outer `3px` card-edge status stripes
 * - Circular `36px` tinted status icon badge (`X = 28px`, text at `X = 56px` on compact cards)
 * - Hybrid Tier-1 alert rows (`--kc-tint-*` + `3px` `border-inline-start` from `KC_ALERT_ROW_STYLES`)
 * - Mobile `<= 520px` compact live climate strip, merged actuator pills, Lung Room bridge, and
 *   folded Devices & Control tonal footer row
 * - WCAG 2.2 AA contrast in Light, HA Core Light, Dark, and Forced Colors modes
 */

import { css } from "lit";

export const STATUS_CARD_STYLES = css`
  :host {
    /* Define container on :host so @container queries can adjust ha-card padding itself. */
    container-type: inline-size;
  }

  ha-card {
    container-type: normal;
    /* Exact HA hui-tile-card baseline: 10px start + 36px icon + 10px gap = 56px text X-edge. */
    min-height: 56px;
    padding-block: 10px;
    padding-inline: 10px 12px;
    --st-badge-bg: var(--kc-surface-tonal);
    --st-badge-fg: var(--kc-subtle-muted);
  }

  /* Decoupled state-tone palette for the circular 36px controller status icon badge. */
  ha-card.state-tone-green {
    --st-badge-bg: var(--kc-tint-ok);
    --st-badge-fg: var(--kc-ok-accent);
  }

  ha-card.state-tone-blue {
    --st-badge-bg: var(--kc-tint-info);
    --st-badge-fg: var(--kc-info-accent);
  }

  ha-card.state-tone-amber {
    --st-badge-bg: var(--kc-tint-warn);
    --st-badge-fg: var(--kc-warn-accent);
  }

  ha-card.state-tone-orange {
    --st-badge-bg: color-mix(in srgb, #fb8c00 14%, var(--kc-surface-card, #fff));
    --st-badge-fg: color-mix(in srgb, #fb8c00 72%, var(--primary-text-color, #212121));
  }

  ha-card.state-tone-red {
    --st-badge-bg: var(--kc-tint-error);
    --st-badge-fg: var(--kc-error-accent);
  }

  ha-card.state-tone-cyan {
    --st-badge-bg: color-mix(in srgb, #00acc1 14%, var(--kc-surface-card, #fff));
    --st-badge-fg: color-mix(in srgb, #00acc1 68%, var(--primary-text-color, #212121));
  }

  ha-card.state-tone-grey {
    --st-badge-bg: var(--kc-surface-tonal);
    --st-badge-fg: var(--kc-subtle-muted);
  }

  ha-card.has-telemetry.state-tone-grey {
    --st-badge-bg: var(--kc-surface-card);
  }

  ha-card.has-telemetry {
    padding-block: 12px;
    padding-inline: 12px;
  }

  /* Tier 1 — Active Problem Stack (hybrid M3 tonal fill + 3px border-inline-start via KC_ALERT_ROW_STYLES) */
  .kc-fire-banner,
  .st-alerts-stack {
    margin-block-end: 10px;
  }

  .st-alert-item {
    appearance: none;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: 32px;
    margin: 0;
    text-align: start;
    font: inherit;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding-block: 8px;
    padding-inline: 10px;
    cursor: pointer;
  }

  .st-alert-item.is-static {
    cursor: default;
  }

  button.st-alert-item:hover:where(:not(:disabled)) {
    background: color-mix(
      in srgb,
      var(--kc-alert-color, var(--info-color, #039be5)) 20%,
      var(--kc-surface-card, #fff)
    );
  }

  .st-alert-icon {
    --mdc-icon-size: 18px;
  }

  .st-alert-affordance[icon="mdi:chevron-right"]:dir(rtl),
  :host(:dir(rtl)) .st-alert-affordance[icon="mdi:chevron-right"] {
    scale: -1 1;
  }

  button.st-alert-item:hover:where(:not(:disabled)) .st-alert-affordance {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  /* Tier 2 — Primary Controller Status (compact matches HA tile; telemetry uses M3 tonal panel) */
  .st-main {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  ha-card.has-telemetry .st-main {
    padding-block: 9px;
    padding-inline: 10px 12px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
  }

  .st-primary-btn {
    appearance: none;
    box-sizing: border-box;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 10px;
    /* Symmetrical 4px horizontal hover/focus breathing room while keeping exact 56px text edge. */
    padding-block: 2px;
    padding-inline: 4px 6px;
    margin-block: -2px;
    margin-inline: -4px 0;
    border: none;
    border-radius: var(--kc-radius-m);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .st-primary-btn:hover:where(:not(:disabled)) {
    background: var(--kc-state-hover);
  }

  ha-card.has-telemetry .st-primary-btn:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }

  .st-icon-wrap {
    flex: 0 0 var(--kc-badge-size, 36px);
    width: var(--kc-badge-size, 36px);
    height: var(--kc-badge-size, 36px);
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--st-badge-fg);
    background: var(--st-badge-bg);
    --mdc-icon-size: 20px;
  }

  .st-icon-wrap ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 20px);
    height: var(--mdc-icon-size, 20px);
    line-height: 1;
    flex-shrink: 0;
  }

  .st-text-col {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 36px;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .st-title-line {
    display: block;
    max-width: 100%;
    line-height: 20px;
  }

  .st-state-title {
    display: inline;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: var(--ha-font-weight-medium, 500);
    line-height: 20px;
    letter-spacing: 0.1px;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .st-title-tail {
    white-space: nowrap;
  }

  .st-drill-icon {
    --mdc-icon-size: 11px;
  }

  /* Inline title-tail spacing only; flex chips in status_chips.ts space icons via gap. */
  .st-primary-btn .st-drill-icon {
    margin-inline-start: 5px;
    vertical-align: middle;
  }

  .st-primary-btn:hover:where(:not(:disabled)) .st-drill-icon {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .st-reason {
    display: block;
    margin-block-start: 0;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 400;
    line-height: 16px;
    /* Clears >= 4.5:1 over both card surface and hovered tonal surfaces in Light & Dark modes. */
    color: var(--kc-subtle-muted);
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .st-meta-badges {
    flex: 0 0 auto;
    min-height: 36px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  /* Mobile-only above-the-fold compact live climate strip (<= 640px viewport width; hidden on desktop multi-column views where the climate chart sits beside Cockpit) */
  .st-mobile-climate {
    display: none;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    margin-block-start: 8px;
    min-width: 0;
  }

  @media (max-width: 640px) {
    .st-mobile-climate {
      display: grid;
    }
  }

  .st-climate-tile {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    min-height: 44px;
    margin: 0;
    padding-block: 7px;
    padding-inline: 9px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .st-climate-tile:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }

  .st-climate-lbl {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 13px;
  }

  .st-climate-lbl > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .st-climate-lbl ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 13px;
    height: 13px;
    line-height: 1;
    flex-shrink: 0;
  }

  .st-climate-tile.kind-vpd .st-climate-lbl ha-icon {
    color: var(--kc-ok-accent);
  }

  .st-climate-tile.kind-temp .st-climate-lbl ha-icon {
    color: var(--kc-warn-accent);
  }

  .st-climate-tile.kind-rh .st-climate-lbl ha-icon {
    color: var(--kc-info-accent);
  }

  .st-climate-val {
    max-width: 100%;
    font-size: var(--kc-font-s);
    font-weight: 700;
    line-height: 1.25;
    color: var(--primary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .st-climate-tile.is-unavail .st-climate-val {
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  /* Display-only linked growbox pill bar (Zero-WS Lung Room status card) */
  .st-context-links {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-block-start: 10px;
    padding-block-start: 9px;
    border-block-start: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .kc-chip.st-context-link-btn {
    min-width: 0;
    min-height: 28px;
    font-weight: 500;
    border: none;
    background: var(--kc-tint-ok);
    color: var(--primary-text-color);
  }

  .kc-chip.st-context-link-btn > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-ok-accent);
  }

  button.kc-chip.st-context-link-btn:hover:where(:not(:disabled)) {
    background: color-mix(in srgb, var(--success-color, #43a047) 22%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
  }

  button.kc-chip.st-context-link-btn:hover:where(:not(:disabled)) .st-context-link-chev {
    opacity: 1;
    color: var(--kc-ok-accent);
  }

  .st-context-link-chev {
    --mdc-icon-size: 13px;
    margin-inline-start: -1px;
  }

  /* Tier 3 — Active Context Chips (Timers & Paused Devices) + Resume Action */
  .st-footer {
    margin-block-start: 10px;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    gap: 8px;
  }

  .st-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .st-resume-btn:disabled {
    cursor: wait;
  }

  /* Skeleton & empty-state geometry matching Tier 2 56px tile height to avoid hydration CLS. */
  .st-skel-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .kc-empty-state {
    min-height: 36px;
  }

  /* Tier 4 — Optional Cockpit Telemetry, Merged Climate Actuators, Lung-Room & Devices Footer */
  .st-telemetry-block {
    margin-block-start: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .st-telemetry-row,
  .st-actuators-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  /* Borderless Material 3 tonal metric chips (passive telemetry stays calm and neutral). */
  .kc-chip.st-metric-chip,
  .kc-chip.st-metric-chip.is-ok,
  .kc-chip.st-metric-chip.is-info,
  .kc-chip.st-metric-chip.is-quiet {
    min-width: 0;
    border: none;
    background: var(--kc-surface-tonal);
    font-weight: 500;
  }

  /* Restore clickable hover feedback above (0,3,0) calm-telemetry overrides without overriding warn/error tones. */
  button.kc-chip.st-metric-chip:not(.is-warn, .is-error):hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
    color: var(--primary-text-color);
  }

  .kc-chip.st-metric-chip.is-ok > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-ok-accent);
  }

  .kc-chip.st-metric-chip.is-info > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-primary-accent);
  }

  .kc-chip.st-metric-chip.is-quiet > ha-icon:not(.kc-drill-icon) {
    color: color-mix(in srgb, #8b5cf6 74%, var(--primary-text-color, #212121));
  }

  .kc-chip.st-metric-chip[data-telemetry="co2"] > ha-icon {
    --mdc-icon-size: 16px;
  }

  .kc-chip.st-metric-chip.is-warn {
    border: none;
    background: var(--kc-tint-warn);
  }

  .kc-chip.st-metric-chip.is-warn > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-warn-accent);
  }

  button.kc-chip.st-metric-chip.is-warn:hover:where(:not(:disabled)) {
    background: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 22%,
      var(--kc-surface-card, #fff)
    );
  }

  .kc-chip.st-metric-chip.is-error {
    border: none;
    background: var(--kc-tint-error);
  }

  .kc-chip.st-metric-chip.is-error > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-error-accent);
  }

  button.kc-chip.st-metric-chip.is-error:hover:where(:not(:disabled)) {
    background: color-mix(in srgb, var(--error-color, #e53935) 22%, var(--kc-surface-card, #fff));
  }

  .st-metric-lbl {
    color: var(--kc-subtle-muted);
    font-weight: 500;
  }

  .st-metric-val {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .st-metric-sub {
    color: var(--kc-subtle-muted);
    font-weight: 400;
  }

  /* Lung-Room intake bridge row (borderless M3 tonal surface + sibling <kc-tooltip> clearance) */
  .st-lung-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .st-lung-wrap.has-divider {
    padding-block-start: 2px;
  }

  .st-lung-row {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 36px;
    margin: 0;
    padding-block: 8px;
    padding-inline: 10px 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.3;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .st-lung-wrap.has-tip .st-lung-row {
    padding-inline-end: 10px;
  }

  .st-lung-tip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: 0px;
    flex-shrink: 0;
  }

  .st-lung-row.is-static {
    cursor: default;
  }

  button.st-lung-row:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }

  button.st-lung-row:hover:where(:not(:disabled)) .st-lung-chevron {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .st-lung-main {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 6px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .st-lung-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    line-height: 1;
    --mdc-icon-size: 15px;
    color: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .st-lung-name {
    font-weight: 600;
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .st-lung-vals {
    color: var(--kc-subtle-muted);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .st-lung-end {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .st-lung-chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    line-height: 1;
    --mdc-icon-size: 16px;
    color: var(--kc-subtle-muted);
    opacity: 0.9;
    transition:
      opacity var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .st-lung-chevron[icon="mdi:chevron-right"] {
    margin-inline-end: -2px;
  }

  .st-lung-chevron[icon="mdi:chevron-right"]:dir(rtl),
  :host(:dir(rtl)) .st-lung-chevron[icon="mdi:chevron-right"] {
    scale: -1 1;
  }

  /* Folded Devices & Control borderless tonal footer row */
  .st-devices-nav-row {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 8px;
    width: 100%;
    min-width: 0;
    min-height: 40px;
    margin: 0;
    padding-block: 8px;
    padding-inline: 10px 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-s);
    line-height: 1.3;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .st-devices-nav-row:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }

  .st-devices-nav-main {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 6px;
    min-width: 0;
    flex: 1 1 140px;
  }

  .st-devices-nav-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    line-height: 1;
    --mdc-icon-size: 16px;
    color: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .st-devices-nav-icon.is-warn {
    color: var(--kc-warn-accent);
  }

  .st-devices-nav-icon.is-error {
    color: var(--kc-error-accent);
  }

  .st-devices-nav-title {
    font-weight: 600;
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .st-devices-nav-sep {
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .st-devices-nav-meta {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .st-devices-nav-end {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-inline-start: auto;
    flex-shrink: 0;
  }

  .st-devices-nav-badge {
    white-space: nowrap;
  }

  .st-devices-nav-chevron {
    --mdc-icon-size: 16px;
    width: 16px;
    height: 16px;
  }

  .st-devices-nav-row:hover:where(:not(:disabled)) .st-devices-nav-chevron {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  /* Live climate actuator chips (borderless Material 3 tonal pills) */
  .kc-chip.st-act-chip {
    min-width: 0;
    min-height: 26px;
    border: none;
    font-weight: 500;
  }

  .kc-chip.st-act-chip.tone-active {
    background: color-mix(in srgb, var(--st-act-accent, #06b6d4) 14%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
  }

  /* 64% accent mix keeps bright role accents (#f59e0b / #38bdf8) >= 3.6:1 even on hover in Light mode. */
  .kc-chip.st-act-chip.tone-active > ha-icon {
    color: color-mix(in srgb, var(--st-act-accent, #06b6d4) 64%, var(--primary-text-color, #212121));
  }

  button.kc-chip.st-act-chip.tone-active:hover:where(:not(:disabled)) {
    background: color-mix(in srgb, var(--st-act-accent, #06b6d4) 22%, var(--kc-surface-card, #fff));
  }

  .kc-chip.st-act-chip.tone-idle {
    background: var(--kc-surface-tonal);
    color: var(--kc-subtle-muted);
  }

  .kc-chip.st-act-chip.tone-idle > ha-icon {
    color: var(--kc-subtle-muted);
  }

  button.kc-chip.st-act-chip.tone-idle:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
    color: var(--primary-text-color);
  }

  button.kc-chip.st-act-chip.tone-idle:hover:where(:not(:disabled)) .st-act-val {
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-warn {
    background: var(--kc-tint-warn);
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-warn > ha-icon {
    color: var(--kc-warn-accent);
  }

  button.kc-chip.st-act-chip.tone-warn:hover:where(:not(:disabled)) {
    background: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 22%,
      var(--kc-surface-card, #fff)
    );
  }

  .kc-chip.st-act-chip.tone-info {
    background: var(--kc-tint-info);
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-info > ha-icon {
    color: var(--kc-info-accent);
  }

  button.kc-chip.st-act-chip.tone-info:hover:where(:not(:disabled)) {
    background: color-mix(in srgb, var(--info-color, #039be5) 22%, var(--kc-surface-card, #fff));
  }

  .kc-chip.st-act-chip.tone-error {
    background: var(--kc-tint-error);
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-error > ha-icon {
    color: var(--kc-error-accent);
  }

  button.kc-chip.st-act-chip.tone-error:hover:where(:not(:disabled)) {
    background: color-mix(in srgb, var(--error-color, #e53935) 22%, var(--kc-surface-card, #fff));
  }

  .st-act-val {
    flex-shrink: 0;
    white-space: nowrap;
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-idle .st-act-val {
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .st-act-status-icon {
    --mdc-icon-size: 13px;
    flex-shrink: 0;
  }

  .st-telemetry-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.3;
    color: var(--kc-subtle-muted);
  }

  .st-telemetry-error-msg {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .st-telemetry-error-msg ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    line-height: 1;
    --mdc-icon-size: 15px;
    flex-shrink: 0;
  }

  .st-telemetry-error .kc-retry-btn {
    min-height: 28px;
    padding-block: 4px;
    padding-inline: 10px;
  }

  .st-telemetry-skel {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .st-telemetry-skel-pill {
    display: inline-block;
    height: 26px;
    max-width: 100%;
    border-radius: var(--kc-radius-pill);
  }

  @container (max-width: 400px) {
    ha-card {
      padding-inline: 10px;
    }
    .st-main {
      gap: 6px;
    }
  }

  @media (forced-colors: active) {
    ha-card.has-telemetry .st-main,
    .st-icon-wrap,
    .st-lung-row.is-static {
      border: 1px solid CanvasText;
    }

    .st-climate-tile,
    button.st-lung-row,
    .st-devices-nav-row {
      border: 1px solid ButtonBorder;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .st-primary-btn,
    .st-climate-tile,
    .st-lung-row,
    .st-lung-chevron,
    .st-devices-nav-row {
      transition: none;
    }
  }
`;
