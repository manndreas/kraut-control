/**
 * Material 3 styles for `custom:kraut-control-run-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, `KC_SEGMENTED_STYLES`,
 * `KC_DIVIDER_LIST_STYLES`, borderless tonal surfaces, HA radii, MDI-only
 * icons, strict >= 12px floor, WCAG 2.2 AA contrast in Light & Dark themes,
 * Forced Colors fallbacks, logical RTL properties, symmetric pill padding,
 * and zero-overflow responsiveness across 320px..1280px).
 */

import { css } from "lit";

export const RUN_CARD_STYLES = css`
  ha-card {
    /* Unified borderless Material 3 tonal surface so Light Mode stays airy and >= 4.5:1 AA. */
    --run-tile-bg: var(--kc-surface-tonal, rgba(127, 127, 127, 0.06));
    --run-tile-muted: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 72%,
      var(--kc-surface-card, #fff)
    );
    /* Mixed with --primary-text-color so semantic icons & progress fills clear AA in Light & Dark modes. */
    --run-icon-ok: color-mix(
      in srgb,
      var(--kc-accent-emerald, #10b981) 76%,
      var(--primary-text-color, #212121)
    );
    --run-icon-warn: color-mix(
      in srgb,
      var(--warning-color, #f59e0b) 62%,
      var(--primary-text-color, #212121)
    );
    --run-icon-error: var(--error-color, #e53935);
    --run-error-text: color-mix(
      in srgb,
      var(--error-color, #e53935) 62%,
      var(--primary-text-color, #212121)
    );
  }

  /* ── Shared Compact Section-Header Button Scale ────────────────────────── */
  .run-compact-btn {
    min-height: 28px;
    padding-block: 3px;
    padding-inline: 10px;
    font-size: var(--kc-font-xs);
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  /* ── Tier 1: Top-First Actionable Alerts & Shift ───────────────────────── */
  .run-top-alerts {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .run-top-alert {
    margin-block-start: 0;
    align-items: center;
  }

  .run-top-alert-body {
    gap: 8px;
  }

  .run-top-alert-body ha-icon {
    --mdc-icon-size: 18px;
  }

  /* Match KC_ALERT_STYLES (0,3,1) specificity so run-card alert tones override base severity icon colors. */
  .kc-alert.run-top-alert.is-error .run-top-alert-body ha-icon {
    color: var(--run-icon-error);
  }

  .kc-alert.run-top-alert.is-warn .run-top-alert-body ha-icon {
    color: var(--run-icon-warn);
  }

  .kc-alert.is-info.run-slot-alert .kc-alert-body ha-icon {
    color: var(--run-icon-ok);
  }

  .run-alert-jump-btn {
    min-height: 28px;
    padding-block: 3px;
    padding-inline: 10px;
    flex-shrink: 0;
  }

  .run-alert-jump-btn.is-placeholder {
    visibility: hidden;
    pointer-events: none;
  }

  /* ── Block 1: Run Identity Header ──────────────────────────────────────── */
  .run-head {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  button.run-head.is-clickable {
    appearance: none;
    box-sizing: border-box;
    width: calc(100% + 12px);
    margin-block: -4px;
    margin-inline: -6px;
    padding: 4px 6px;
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

  button.run-head.is-clickable:hover {
    background: var(--kc-state-hover);
  }

  .run-head-chevron {
    --mdc-icon-size: 18px;
    flex-shrink: 0;
    color: var(--kc-subtle-muted);
    opacity: 0.86;
    transition:
      opacity var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      transform var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  /* Neutralize KC_CARD_CHROME_STYLES scale: -1 1 so RTL mirroring happens once via
     transform: scaleX(-1) instead of double-flipping back to LTR. */
  .run-head-chevron.kc-drill-icon[icon="mdi:chevron-right"]:dir(rtl),
  :host(:dir(rtl)) .run-head-chevron.kc-drill-icon[icon="mdi:chevron-right"] {
    scale: none;
  }

  :host(:dir(rtl)) .run-head-chevron {
    transform: scaleX(-1);
  }

  button.run-head.is-clickable:hover .run-head-chevron {
    opacity: 1;
    color: var(--kc-primary-accent);
    transform: translateX(2px);
  }

  :host(:dir(rtl)) button.run-head.is-clickable:hover .run-head-chevron {
    transform: scaleX(-1) translateX(2px);
  }

  .run-icon-badge {
    width: var(--kc-badge-size, 36px);
    height: var(--kc-badge-size, 36px);
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    background: color-mix(
      in srgb,
      var(--run-phase-color, var(--kc-accent-emerald, #10b981)) 16%,
      transparent
    );
    /* Mix with --primary-text-color so all 9 phase badges clear >= 3:1 AA in Light & Dark modes. */
    color: color-mix(
      in srgb,
      var(--run-phase-color, var(--kc-accent-emerald, #10b981)) 60%,
      var(--primary-text-color, #212121)
    );
  }

  .run-titles {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: 1 1 0%;
    min-width: 0;
  }

  .run-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 8px;
    min-width: 0;
  }

  .run-name {
    font-size: var(--kc-font-l, 1rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    flex: 1 1 112px;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-compact-meta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 8px;
    min-width: 0;
  }

  .run-days-row {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 3px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    /* Use --kc-subtle-muted so compact clickable header rows clear >= 4.5:1 AA over --kc-state-hover. */
    color: var(--kc-subtle-muted);
  }

  /* Flush-align clickable Day trigger directly underneath the run title edge. */
  .run-days-row.has-start-btn {
    margin-inline-start: -6px;
  }

  .run-day-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    padding: 4px 6px;
    margin-block: -5px;
    margin-inline: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: 500;
    cursor: pointer;
    transition:
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .run-day-btn:hover {
    color: var(--kc-primary-ink);
    background: var(--kc-state-hover);
  }

  .run-day-static {
    display: inline-flex;
    align-items: center;
    font-weight: 500;
  }

  .run-compact-journal-row {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .run-compact-count-badge {
    font-weight: 500;
    color: var(--kc-subtle-muted);
    background: var(--kc-surface-tonal);
  }

  .run-phase-pill {
    background: var(--run-tile-bg);
    flex-shrink: 0;
  }

  .run-phase-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: color-mix(
      in srgb,
      var(--run-phase-color, var(--kc-accent-emerald, #10b981)) 68%,
      var(--primary-text-color, #212121)
    );
    flex-shrink: 0;
  }

  .run-phase-pill-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-box: normal;
  }

  .run-meta-chips {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    margin-block-start: 2px;
    min-width: 0;
    max-width: 100%;
  }

  .run-mother-badge {
    background: var(--kc-tint-ok);
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .run-mother-badge ha-icon {
    color: var(--run-icon-ok);
  }

  .run-lineage-badge,
  .run-cuttings-badge {
    background: var(--run-tile-bg);
    color: var(--kc-subtle-muted);
    max-width: 100%;
  }

  .run-lineage-badge span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-mother-note {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    background: var(--run-tile-bg);
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 16px;
  }

  .run-mother-note ha-icon {
    flex-shrink: 0;
    margin-block-start: 1px;
    color: var(--run-icon-ok);
  }

  /* ── Segmented Tab Bar & Panels ────────────────────────────────────────── */
  .run-tabs {
    display: flex;
    flex-wrap: nowrap;
    width: 100%;
  }

  .run-tab-btn {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 30px;
    padding-inline: 8px;
    gap: 5px;
  }

  .run-tab-lbl {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-box: normal;
  }

  .run-tab-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .run-tab-dot.is-ok {
    background: var(--run-icon-ok);
  }

  .run-tab-dot.is-warn {
    background: var(--run-icon-warn);
  }

  .run-tab-dot.is-error {
    background: var(--run-icon-error);
  }

  .run-tab-panel {
    min-width: 0;
  }

  .run-tab-section {
    display: flex;
    flex-direction: column;
    gap: 9px;
    min-width: 0;
  }

  /* ── Overview Clickable Teaser Rows ────────────────────────────────────── */
  .run-teaser-section {
    min-width: 0;
    padding-block-start: 0;
    border-block-start: 1px solid var(--kc-divider);
  }

  /* Cancel the trailing .kc-stack gap so the next .run-section divider sits 12px below the last teaser row. */
  .run-teaser-section:not(:last-child) {
    margin-block-end: calc(var(--kc-stack-gap, 12px) * -1);
  }

  .run-teaser-list {
    gap: 0;
  }

  .run-teaser-btn {
    position: relative;
    appearance: none;
    box-sizing: border-box;
    width: calc(100% + 12px);
    margin: 0;
    margin-inline: -6px;
    padding-block: 12px;
    padding-inline: 6px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    text-align: start;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  /* Override KC_DIVIDER_LIST_STYLES first-child top padding so every teaser row sits symmetrically centered between dividers. */
  .kc-divider-item.run-teaser-btn:first-child {
    padding-block-start: 12px;
  }

  /* Keep hairline dividers flush with card content edges (never overhanging with the hover bleed). */
  .run-teaser-btn + .run-teaser-btn::before {
    content: "";
    position: absolute;
    inset-block-start: 0;
    inset-inline: 6px;
    height: 1px;
    background: var(--kc-divider);
    pointer-events: none;
    transition: opacity var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .run-teaser-btn:not(.is-static):hover {
    background: var(--kc-state-hover);
  }

  .run-teaser-btn:not(.is-static):hover::before,
  .run-teaser-btn:not(.is-static):hover + .run-teaser-btn::before {
    opacity: 0;
  }

  .run-teaser-btn:not(.is-static):hover .kc-drill-icon {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .run-teaser-btn.is-static {
    cursor: default;
  }

  .run-teaser-btn.is-static:hover {
    background: transparent;
  }

  ha-card.is-compact-run {
    padding-block: 12px;
    padding-inline: 14px;
  }

  ha-card.is-compact-run .run-head-chevron,
  ha-card.is-compact-run .run-teaser-end .kc-drill-icon {
    --mdc-icon-size: 14px;
  }

  .run-compact-akf-stat {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 14px;
  }

  ha-card.is-compact-run .run-teaser-btn,
  ha-card.is-compact-run .kc-divider-item.run-teaser-btn:first-child {
    padding-block: 10px;
  }

  .run-teaser-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 8px;
    width: 100%;
    min-width: 0;
    min-height: 22px;
  }

  /* Align teaser body rows beneath the section title text (16px icon + 6px gap = 22px). */
  .run-teaser-btn > :not(.run-teaser-top) {
    box-sizing: border-box;
    width: calc(100% - 22px);
    margin-inline-start: 22px;
  }

  .run-teaser-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 16px;
    min-width: 0;
  }

  .run-teaser-title ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    line-height: 1;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .run-teaser-end {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    margin-inline-start: auto;
  }

  .run-teaser-stat {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .run-teaser-watts {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
    --mdc-icon-size: 14px;
  }

  .run-teaser-watts.is-error {
    color: var(--run-error-text);
  }

  .run-teaser-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
  }

  .run-teaser-actual {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--primary-text-color);
    font-weight: 500;
  }

  .run-teaser-meta-split {
    justify-content: space-between;
    gap: 2px 10px;
  }

  .run-mini-plan-bar {
    display: flex;
    width: 100%;
    height: 6px;
    margin-block: 1px;
    gap: 2px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    overflow: hidden;
  }

  /* ── KPI Tiles (Stability & Energy; builds on KC_KPI_TILE_STYLES) ──────── */
  .run-kpi-grid {
    min-width: 0;
  }

  .run-kpi-tile {
    --kc-kpi-bg: var(--run-tile-bg);
    padding: 10px 12px;
    gap: 3px;
  }

  .run-kpi-tile.is-static {
    cursor: default;
  }

  .run-kpi-tile.is-warn {
    background: var(--kc-tint-warn);
  }

  .run-kpi-tile.is-error {
    background: var(--kc-tint-error);
  }

  button.run-kpi-tile.is-warn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 20%, var(--kc-surface-card, #fff));
  }

  button.run-kpi-tile.is-error:hover:not(:disabled) {
    background: color-mix(in srgb, var(--error-color, #e53935) 20%, var(--kc-surface-card, #fff));
  }

  .run-kpi-lbl {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    color: var(--run-tile-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-kpi-icons {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .run-status-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    line-height: 1;
    --mdc-icon-size: 15px;
    flex-shrink: 0;
    color: var(--run-tile-muted);
  }

  .run-status-icon.is-ok {
    color: var(--run-icon-ok);
  }

  .run-status-icon.is-warn {
    color: var(--run-icon-warn);
  }

  .run-status-icon.is-error {
    color: var(--run-icon-error);
  }

  .run-open-icon {
    color: var(--run-tile-muted);
  }

  button.run-kpi-tile:hover:not(:disabled) .run-open-icon,
  button.run-watt-pill:hover:not(:disabled) .run-open-icon,
  button.run-akf-hours-btn:hover:not(:disabled) .run-open-icon {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .run-kpi-val {
    font-size: var(--kc-font-subhead, 0.9375rem);
    font-weight: 700;
    line-height: 1.25;
  }

  .run-kpi-val.is-muted {
    font-size: var(--kc-font-s);
    font-weight: 500;
    color: var(--run-tile-muted);
  }

  .run-kpi-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--run-tile-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .run-kpi-range {
    font-size: var(--kc-font-xs);
    line-height: 1.28;
    font-weight: 500;
    color: var(--run-tile-muted);
    overflow-wrap: break-word;
  }

  .run-kpi-sub.is-warn,
  .run-kpi-sub.is-error {
    color: var(--primary-text-color);
    font-weight: 500;
  }

  /* ── Energy Tab: kWh Strip & Role Breakdown ────────────────────────────── */
  .run-energy-grid {
    min-width: 0;
  }

  .run-energy-kwh-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 14px;
    padding-block-start: 2px;
  }

  .run-energy-kwh-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--kc-subtle-muted);
  }

  .run-energy-lifetime-lbl {
    font-weight: 500;
  }

  /* Qualify with .run-akf-hours-btn so specificity (0,2,0) beats the base hours button below
     while still yielding to .run-akf-hours-btn:hover:not(:disabled) at (0,3,0). */
  .run-akf-hours-btn.run-kwh-btn {
    margin-inline: -4px;
  }

  .run-akf-hours-btn.run-tariff-btn {
    color: var(--kc-subtle-muted);
    font-weight: 500;
  }

  .run-role-block {
    gap: 7px;
  }

  .run-role-heading {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
  }

  .run-role-bar {
    display: flex;
    width: 100%;
    height: 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    overflow: hidden;
    gap: 2px;
  }

  .run-role-seg {
    height: 100%;
    min-width: 3px;
    background: color-mix(in srgb, var(--role-color, #64748b) 68%, var(--primary-text-color, #212121));
  }

  .run-role-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
  }

  .run-role-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }

  .run-role-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--role-color, #64748b) 68%, var(--primary-text-color, #212121));
    flex-shrink: 0;
  }

  .run-role-name {
    color: var(--primary-text-color);
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-role-pct {
    color: var(--run-tile-muted);
    white-space: nowrap;
  }

  /* ── Section Dividers & Unified Subheaders ─────────────────────────────── */
  .run-section {
    display: flex;
    flex-direction: column;
    gap: 9px;
    min-width: 0;
    padding-block-start: 12px;
    border-block-start: 1px solid var(--kc-divider);
  }

  .run-subblock {
    display: flex;
    flex-direction: column;
    gap: 7px;
    min-width: 0;
    padding-block-start: 10px;
    border-block-start: 1px solid var(--kc-divider);
  }

  .run-harvest-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding-block-start: 4px;
  }

  .run-sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 8px 10px;
    min-height: 28px;
    min-width: 0;
  }

  .run-sec-title {
    display: inline-flex;
    align-items: center;
    flex: 1 1 auto;
    flex-wrap: nowrap;
    max-width: 100%;
    min-height: 24px;
    gap: 4px 6px;
    min-width: 0;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 16px;
  }

  .run-sec-title > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-sec-title ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    line-height: 1;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .run-sec-title kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    flex-shrink: 0;
  }

  .run-watt-pill {
    gap: 4px;
    min-height: 28px;
    background: var(--run-tile-bg);
    flex-shrink: 0;
  }

  .run-watt-pill.is-static {
    cursor: default;
  }

  .run-watt-pill.is-unavailable {
    background: var(--kc-tint-error);
  }

  button.run-watt-pill.is-unavailable:hover:not(:disabled) {
    background: color-mix(in srgb, var(--error-color, #e53935) 20%, var(--kc-surface-card, #fff));
  }

  .run-watt-icon {
    color: var(--run-icon-warn);
  }

  .run-watt-icon.is-error {
    color: var(--run-icon-error);
  }

  /* ── Carbon Filter (AKF) Wear Bar ──────────────────────────────────────── */
  .run-akf-reset-btn {
    flex-shrink: 0;
  }

  .run-akf-reset-btn.is-confirming,
  .run-action-btn.is-confirming {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .run-akf-bar-row {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding-inline-start: 22px;
  }

  .run-akf-track {
    display: block;
    flex: 1 1 0%;
    min-width: 60px;
    height: 7px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    overflow: hidden;
  }

  .run-akf-track.is-compact {
    flex: none;
    width: 100%;
    height: 6px;
    margin-block: 1px;
  }

  .run-teaser-btn > .run-akf-track.is-compact {
    width: calc(100% - 22px);
  }

  .run-akf-fill {
    display: block;
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--run-icon-ok);
    transition: width var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .run-akf-fill.has-wear {
    min-width: 3px;
  }

  .run-akf-fill.is-warn {
    background: var(--run-icon-warn);
  }

  .run-akf-fill.is-error {
    background: var(--run-icon-error);
  }

  .run-akf-fill.is-muted {
    background: var(--kc-primary-accent);
  }

  .run-akf-hours-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 2px 6px;
    margin-block: -2px;
    margin-inline: 0 -6px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
    transition:
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .run-akf-hours-btn:hover:not(:disabled) {
    color: var(--kc-primary-ink);
    background: var(--kc-state-hover);
  }

  .run-akf-hours-static {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .run-akf-meta {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 10px;
    min-height: 18px;
    min-width: 0;
    padding-inline-start: 22px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--kc-subtle-muted);
  }

  .run-akf-status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    color: var(--primary-text-color);
    font-weight: 500;
  }

  .run-akf-status > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-akf-mult {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    flex-shrink: 0;
    color: var(--primary-text-color);
    font-weight: 500;
    --mdc-icon-size: 14px;
  }

  .run-akf-mult ha-icon {
    color: var(--run-icon-warn);
    flex-shrink: 0;
  }

  /* ── Gradual Light Shift & Decluttered Phase Plan ──────────────────────── */
  .run-shift-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 8px;
    min-width: 0;
  }

  .run-shift-chip {
    background: var(--kc-active-fill);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    min-width: 0;
    overflow-wrap: break-word;
  }

  .run-shift-cancel-btn {
    flex-shrink: 0;
  }

  .run-plan-total {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .run-plan-edit-btn {
    flex-shrink: 0;
  }

  .run-plan-due {
    margin: 0;
  }

  .run-plan-due-body {
    align-items: flex-start;
  }

  .run-plan-due-body > span {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .run-plan-due-note {
    font-size: var(--kc-font-xs);
    color: var(--run-tile-muted);
    font-weight: 400;
  }

  .run-plan-bar {
    display: flex;
    width: 100%;
    height: 8px;
    gap: 2px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    overflow: hidden;
  }

  .run-plan-bar-seg {
    height: 100%;
    min-width: 4px;
    /* Mix at 68% so all 8 phases (including seedling lime) clear >= 3:1 AA on Light & Dark tracks. */
    background: color-mix(
      in srgb,
      var(--run-seg-color, #64748b) 68%,
      var(--primary-text-color, #212121)
    );
  }

  /* Desaturate completed segments toward --kc-subtle-muted rather than opacity < 1 so they clear >= 3:1 AA. */
  .run-plan-bar-seg.is-completed {
    background: color-mix(
      in srgb,
      var(--run-seg-color, #64748b) 45%,
      var(--kc-subtle-muted, #5a5a5a)
    );
  }

  .run-plan-bar-seg.is-upcoming {
    background: color-mix(in srgb, var(--run-seg-color, #64748b) 22%, var(--run-tile-bg, #f5f5f5));
  }

  .run-plan-bar-seg.is-active.is-due {
    background: var(--run-icon-warn);
  }

  .run-plan-list {
    margin-block-start: 2px;
  }

  .run-plan-row {
    position: relative;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 30px;
    margin-inline: -6px;
    padding: 4px 6px;
    border-block-start: none;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--kc-subtle-muted);
  }

  /* Flush divider aligned to card content edges (no overhang past progress bar). */
  .run-plan-row + .run-plan-row::before {
    content: "";
    position: absolute;
    inset-block-start: 0;
    inset-inline: 6px;
    height: 1px;
    background: var(--kc-divider);
    pointer-events: none;
  }

  .run-plan-row.is-active::before,
  .run-plan-row.is-active + .run-plan-row::before,
  .run-plan-row.is-warn::before,
  .run-plan-row.is-warn + .run-plan-row::before {
    opacity: 0;
  }

  /* Non-interactive phase rows stay calm on hover unless active/warn. */
  .run-plan-row:not(.is-active):not(.is-warn):hover {
    background: transparent;
  }

  /* Preserve amber due-phase highlight when an active row carries both .is-active and .is-warn. */
  .run-plan-row.is-active.is-warn {
    background: var(--kc-tint-warn);
  }

  /* Override KC_DIVIDER_LIST_STYLES asymmetric padding-top: 10px so active/warn phase text stays vertically centered. */
  .kc-divider-item.run-plan-row.is-active,
  .kc-divider-item.run-plan-row.is-warn {
    padding-block: 6px;
    padding-inline: 8px;
    margin-inline: -8px;
  }

  .run-plan-row.is-completed {
    color: var(--run-tile-muted);
  }

  .run-plan-row.is-active {
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .run-plan-row.is-custom:not(.is-active) .run-plan-step-name {
    color: var(--primary-text-color);
  }

  .run-plan-row-main {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .run-plan-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: color-mix(
      in srgb,
      var(--run-seg-color, #64748b) 70%,
      var(--primary-text-color, #212121)
    );
    flex-shrink: 0;
  }

  .run-plan-step-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-plan-custom-tag {
    min-height: 18px;
    padding-block: 2px;
    padding-inline: 6px;
    font-weight: 500;
    flex-shrink: 0;
  }

  .run-plan-step-days {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-weight: 600;
    color: var(--primary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .run-plan-step-days.is-unconfirmed {
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .run-plan-done-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 13px;
    height: 13px;
    line-height: 1;
    --mdc-icon-size: 13px;
    color: var(--run-icon-ok);
    flex-shrink: 0;
  }

  .run-plan-editor {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    padding: 12px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--run-tile-bg);
  }

  .run-plan-editor-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(128px, 100%), 1fr));
    gap: 8px;
  }

  .run-plan-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .run-plan-field-lbl {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-plan-input {
    min-height: 32px;
    height: 32px;
    padding: 4px 8px;
    border-radius: var(--kc-radius-s);
    background-color: var(--kc-surface-card);
    font-size: var(--kc-font-xs);
  }

  .run-plan-input[aria-invalid="true"] {
    border-color: var(--run-icon-error);
  }

  .run-plan-editor-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* ── Decluttered Advisory Harvest Readiness ────────────────────────────── */
  .run-harvest-chip {
    font-size: var(--kc-font-xs);
  }

  .run-harvest-chip.is-ok {
    background: var(--kc-tint-ok);
  }

  .run-harvest-chip.is-warn {
    background: var(--kc-tint-warn);
  }

  .run-harvest-window-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 8px;
  }

  .run-harvest-day-lbl {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
  }

  .run-target-btn {
    flex-shrink: 0;
  }

  .run-harvest-target-chip {
    font-size: var(--kc-font-xs);
    background: var(--run-tile-bg);
  }

  .run-harvest-inline-box {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding: 10px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--run-tile-bg);
  }

  .run-harvest-inline-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .run-harvest-inline-box .run-plan-input {
    width: 110px;
  }

  .run-trichome-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 8px;
  }

  .run-trichome-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    --mdc-icon-size: 16px;
  }

  .run-trichome-title ha-icon {
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .run-trichome-bar {
    height: 8px;
  }

  .run-trichome-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 10px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
  }

  .run-trichome-trend {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .run-trichome-form {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    padding: 10px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: var(--run-tile-bg);
  }

  .run-trichome-inputs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .run-trichome-err {
    display: block;
    min-height: 1.4em;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--run-error-text);
    font-weight: 500;
  }

  .run-trichome-err.is-empty {
    visibility: hidden;
  }

  .run-harvest-muted {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
  }

  .run-harvest-checklist {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .run-harvest-check-item {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 15px;
  }

  .run-harvest-check-item > span {
    min-width: 0;
    overflow-wrap: break-word;
  }

  .run-harvest-check-item ha-icon {
    flex-shrink: 0;
    margin-block-start: 1px;
  }

  .run-harvest-check-item.is-done {
    color: var(--primary-text-color);
  }

  .run-harvest-check-item.is-done ha-icon {
    color: var(--run-icon-ok);
  }

  .run-harvest-check-item.is-warn {
    color: var(--primary-text-color);
  }

  .run-harvest-check-item.is-warn ha-icon {
    color: var(--run-icon-warn);
  }

  .run-harvest-slot-box {
    gap: 8px;
  }

  .run-harvest-slot-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
  }

  .run-harvest-slot-seg .kc-seg-btn {
    padding-inline: 9px;
  }

  .run-harvest-ready-lbl {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    cursor: pointer;
    min-height: 28px;
  }

  /* Theme-aware checkbox meeting WCAG 1.4.11 (>= 3:1) in Light & Dark modes without glaring white UA fill. */
  .run-harvest-ready-lbl input[type="checkbox"] {
    appearance: none;
    -webkit-appearance: none;
    box-sizing: border-box;
    display: inline-grid;
    place-items: center;
    width: 16px;
    height: 16px;
    margin: 0;
    border-radius: 4px;
    border: 1.5px solid
      color-mix(
        in srgb,
        var(--secondary-text-color, #727272) 75%,
        var(--primary-text-color, #212121)
      );
    background-color: var(--kc-surface-card);
    flex-shrink: 0;
    cursor: pointer;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      border-color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .run-harvest-ready-lbl input[type="checkbox"]:hover:not(:disabled) {
    border-color: var(--kc-primary-accent);
  }

  .run-harvest-ready-lbl input[type="checkbox"]:checked {
    background-color: var(--kc-primary-accent);
    border-color: var(--kc-primary-accent);
  }

  /* Draw tick with --kc-surface-card so it clears >= 4.5:1 in Light (#fff) & Dark (#1c1c1c)
     and remains visible in Forced Colors Mode (where background-image SVGs can be stripped). */
  .run-harvest-ready-lbl input[type="checkbox"]:checked::after {
    content: "";
    width: 4px;
    height: 8px;
    box-sizing: border-box;
    border-right: 2px solid var(--kc-surface-card, #fff);
    border-bottom: 2px solid var(--kc-surface-card, #fff);
    transform: translateY(-1px) rotate(45deg);
  }

  .run-harvest-ready-lbl input[type="checkbox"]:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .run-harvest-slot-hint {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    min-width: 0;
    padding: 7px 10px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: var(--run-tile-bg);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
    --mdc-icon-size: 15px;
  }

  .run-harvest-slot-hint.is-open {
    background: var(--kc-tint-ok);
    font-weight: 600;
  }

  .run-harvest-slot-hint.is-open ha-icon {
    color: var(--run-icon-ok);
  }

  .run-harvest-finish {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    padding-block-start: 10px;
    border-block-start: 1px solid var(--kc-divider);
  }

  /* ── Guarded Lifecycle Actions & Contextual Confirmation Bar ───────────── */
  .run-actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .run-action-btn {
    flex: 1 1 auto;
    max-width: 100%;
    min-height: 36px;
    padding-inline: 12px;
    justify-content: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
  }

  .kc-confirm-bar.run-confirm-bar {
    font-size: var(--kc-font-xs);
    line-height: 1.4;
  }

  .run-confirm-yield-field {
    flex: 1 0 100%;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .run-confirm-yield-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
  }

  .run-confirm-yield-input {
    width: 124px;
    max-width: 100%;
  }

  .run-confirm-yield-err {
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    font-weight: 500;
    color: var(--run-error-text);
  }

  .run-start-new-fields {
    flex: 1 0 100%;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .run-start-new-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .run-start-new-select,
  .run-start-new-input {
    width: 100%;
    max-width: 100%;
    min-height: 36px;
    box-sizing: border-box;
    background-color: var(--kc-surface-card);
  }

  .kc-confirm-bar.run-confirm-bar:not(.is-danger) {
    border-inline-start: 3px solid var(--run-icon-warn);
    background: var(--kc-tint-warn);
  }

  .kc-confirm-bar.run-confirm-bar:not(.is-danger) .kc-confirm-text ha-icon {
    color: var(--run-icon-warn);
  }

  .kc-confirm-bar.run-confirm-bar.is-danger .kc-confirm-text ha-icon {
    color: var(--run-icon-error);
  }

  /* Match KC_BUTTON_STYLES .kc-btn-secondary.is-danger (0,2,0) at rest while yielding to (0,3,0) hover. */
  .kc-btn-secondary.run-confirm-danger {
    background: var(--kc-tint-error);
    color: var(--primary-text-color);
  }

  .run-action-error {
    margin-block-start: 0;
  }

  /* ── Height-Matched Loading Skeleton (Zero CLS) ────────────────────────── */
  .run-skel-grid {
    min-width: 0;
  }

  .run-skel-tile {
    height: 62px;
    border-radius: var(--kc-radius-m);
  }

  /* ── Responsive Container Queries ──────────────────────────────────────── */
  @container (max-width: 265px) {
    .run-kpi-grid,
    .run-skel-grid {
      grid-template-columns: 1fr;
    }

    .run-action-btn {
      white-space: normal;
      text-align: center;
    }
  }

  @media (forced-colors: active) {
    .run-plan-editor,
    .run-harvest-inline-box,
    .run-trichome-form,
    .run-harvest-slot-hint,
    .run-mother-note,
    .run-akf-track,
    .run-plan-bar,
    .run-mini-plan-bar,
    .run-role-bar,
    .run-icon-badge {
      border: 1px solid CanvasText;
    }

    .run-akf-reset-btn.is-confirming,
    .run-action-btn.is-confirming {
      border-color: Highlight;
    }

    .run-harvest-ready-lbl input[type="checkbox"]:checked {
      background-color: Highlight;
      border-color: Highlight;
    }

    .run-harvest-ready-lbl input[type="checkbox"]:checked::after {
      border-color: HighlightText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    button.run-head.is-clickable,
    .run-head-chevron,
    .run-day-btn,
    .run-akf-fill,
    .run-akf-hours-btn,
    .run-teaser-btn,
    .run-teaser-btn + .run-teaser-btn::before,
    .run-harvest-ready-lbl input[type="checkbox"] {
      transition: none;
    }

    button.run-head.is-clickable:hover .run-head-chevron {
      transform: none;
    }

    :host(:dir(rtl)) button.run-head.is-clickable:hover .run-head-chevron {
      transform: scaleX(-1);
    }
  }
`;
