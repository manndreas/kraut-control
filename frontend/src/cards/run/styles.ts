/**
 * Styles for `custom:kraut-control-run-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, `KC_SEGMENTED_STYLES`,
 * `KC_DIVIDER_LIST_STYLES`, MDI-only icons, strict >= 12px floor, WCAG 2.1 AA
 * contrast in Light & Dark themes, logical RTL properties, touch targets
 * >= 28px, and zero-overflow responsiveness across 360px..1280px).
 */

import { css } from "lit";

export const RUN_CARD_STYLES = css`
  ha-card {
    /* Unified calm recessed surface so Light Mode stays airy and >= 4.5:1 AA. */
    --run-tile-bg: var(--kc-surface-recessed);
    --run-tile-muted: color-mix(in srgb, var(--primary-text-color) 72%, var(--kc-surface-card));
    /* Mixed with --primary-text-color so semantic icons & progress fills clear AA in Light & Dark modes. */
    --run-icon-ok: color-mix(in srgb, #10b981 76%, var(--primary-text-color));
    --run-icon-warn: color-mix(in srgb, var(--warning-color, #f59e0b) 62%, var(--primary-text-color));
    --run-icon-error: var(--error-color, #e53935);
    --run-error-text: color-mix(in srgb, var(--error-color, #e53935) 62%, var(--primary-text-color));
  }

  /* ── Shared Compact Section-Header Button Scale ────────────────────────── */
  .run-compact-btn {
    min-height: 28px;
    padding: 4px 10px 2px;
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
    margin-top: 0;
    align-items: center;
  }

  .run-top-alert-body {
    gap: 8px;
  }

  .run-top-alert-body ha-icon {
    --mdc-icon-size: 18px;
    color: var(--run-icon-error);
  }

  .run-top-alert.is-warn .run-top-alert-body ha-icon {
    color: var(--run-icon-warn);
  }

  .run-slot-alert .kc-alert-body ha-icon {
    color: var(--run-icon-ok);
  }

  .run-alert-jump-btn {
    min-height: 28px;
    padding: 4px 10px 2px;
    flex-shrink: 0;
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
    font-family: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  button.run-head.is-clickable:hover {
    background: var(--kc-hover-bg);
  }

  .run-head-chevron {
    --mdc-icon-size: 18px;
    flex-shrink: 0;
    color: var(--secondary-text-color);
    opacity: 0.82;
    transition: opacity 0.15s ease, color 0.15s ease, transform 0.15s ease;
  }

  :host(:dir(rtl)) .run-head-chevron {
    transform: scaleX(-1);
  }

  button.run-head.is-clickable:hover .run-head-chevron {
    opacity: 1;
    color: var(--kc-primary-icon);
    transform: translateX(2px);
  }

  :host(:dir(rtl)) button.run-head.is-clickable:hover .run-head-chevron {
    transform: scaleX(-1) translateX(2px);
  }

  .run-icon-badge {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    background: color-mix(in srgb, var(--run-phase-color, #10b981) 16%, transparent);
    /* Mix with --primary-text-color so all 8 phase badges clear >= 3:1 AA in Light & Dark modes. */
    color: color-mix(in srgb, var(--run-phase-color, #10b981) 60%, var(--primary-text-color));
  }

  .run-titles {
    display: flex;
    flex-direction: column;
    gap: 2px;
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
    font-size: var(--kc-font-subhead, 0.9375rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    flex: 1 1 112px;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-days-row {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 3px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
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
    font-family: inherit;
    font-size: inherit;
    font-weight: 500;
    cursor: pointer;
    transition: color 0.15s ease, background-color 0.15s ease;
  }

  .run-day-btn:hover {
    color: var(--kc-primary-text);
    background: var(--kc-hover-bg);
  }

  .run-day-static {
    display: inline-flex;
    align-items: center;
    font-weight: 500;
  }

  .run-compact-journal-row {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    font-weight: 500;
    color: var(--secondary-text-color);
  }

  .run-phase-pill {
    background: var(--run-tile-bg);
    flex-shrink: 0;
  }

  .run-phase-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--run-phase-color, #10b981) 68%, var(--primary-text-color));
    transform: translateY(-1px);
    flex-shrink: 0;
  }

  .run-phase-pill-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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

  .run-alert-jump-btn.is-placeholder {
    visibility: hidden;
    pointer-events: none;
  }

  .run-tab-lbl {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-tab-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
    transform: translateY(-1px);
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
    padding: 8px 6px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    text-align: start;
    display: flex;
    flex-direction: column;
    gap: 5px;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  /* Keep hairline dividers flush with card content edges (never overhanging with the hover bleed). */
  .run-teaser-btn + .run-teaser-btn::before {
    content: "";
    position: absolute;
    top: 0;
    inset-inline: 6px;
    height: 1px;
    background: var(--kc-divider);
    pointer-events: none;
    transition: opacity 0.15s ease;
  }

  .run-teaser-btn:first-child {
    padding-top: 4px;
  }

  .run-teaser-btn:last-child {
    padding-bottom: 4px;
  }

  .run-teaser-btn:hover {
    background: var(--kc-hover-bg);
  }

  .run-teaser-btn:hover::before,
  .run-teaser-btn:hover + .run-teaser-btn::before {
    opacity: 0;
  }

  .run-teaser-btn:hover .kc-drill-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .run-teaser-btn.is-static {
    cursor: default;
  }

  .run-teaser-btn.is-static:hover {
    background: transparent;
  }

  ha-card.is-compact-run {
    padding-block: 12px;
    padding-inline: 12px 14px;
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
    color: var(--kc-text-muted);
    --mdc-icon-size: 14px;
  }

  ha-card.is-compact-run .run-teaser-section {
    padding-top: 6px;
    border-top: 1px solid var(--kc-divider);
  }

  .run-teaser-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 8px;
    width: 100%;
    min-width: 0;
  }

  .run-teaser-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    --mdc-icon-size: 16px;
    min-width: 0;
  }

  .run-teaser-title ha-icon {
    color: var(--secondary-text-color);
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
    color: var(--secondary-text-color);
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
    color: var(--secondary-text-color);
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
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color) 16%, var(--kc-divider));
    overflow: hidden;
  }

  /* ── KPI Tiles (Stability & Energy; builds on KC_KPI_TILE_STYLES) ──────── */
  .run-kpi-grid {
    min-width: 0;
  }

  .run-kpi-tile {
    --kc-kpi-bg: var(--run-tile-bg);
    padding: 9px 11px;
    gap: 3px;
  }

  .run-kpi-tile.is-static {
    cursor: default;
  }

  .run-kpi-tile.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 11%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 44%, transparent);
  }

  .run-kpi-tile.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--error-color, #e53935) 48%, transparent);
  }

  button.run-kpi-tile.is-warn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 17%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 65%, transparent);
  }

  button.run-kpi-tile.is-error:hover:not(:disabled) {
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--error-color, #e53935) 68%, transparent);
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
  button.run-watt-pill:hover .run-open-icon,
  button.run-akf-hours-btn:hover .run-open-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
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
    padding-top: 2px;
  }

  .run-energy-kwh-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  .run-energy-lifetime-lbl {
    font-weight: 500;
  }

  .run-kwh-btn {
    margin-inline: -4px;
  }

  .run-tariff-btn {
    color: var(--secondary-text-color);
    font-weight: 500;
  }

  .run-role-block {
    gap: 7px;
  }

  .run-role-heading {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  .run-role-bar {
    display: flex;
    width: 100%;
    height: 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--run-tile-bg);
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    overflow: hidden;
    gap: 1px;
  }

  .run-role-seg {
    height: 100%;
    min-width: 3px;
    background: color-mix(in srgb, var(--role-color, #64748b) 68%, var(--primary-text-color));
  }

  .run-role-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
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
    background: color-mix(in srgb, var(--role-color, #64748b) 68%, var(--primary-text-color));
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
    padding-top: 12px;
    border-top: 1px solid var(--kc-divider);
  }

  .run-subblock {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  .run-harvest-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 4px;
  }

  .run-sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 8px 10px;
    min-width: 0;
  }

  .run-sec-title {
    display: inline-flex;
    align-items: center;
    flex: 1 1 auto;
    flex-wrap: nowrap;
    max-width: 100%;
    gap: 4px 6px;
    min-width: 0;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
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
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }

  .run-sec-title kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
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
    border-color: color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, var(--kc-surface-card));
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
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }

  .run-akf-bar-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .run-akf-track {
    display: block;
    flex: 1 1 0%;
    min-width: 60px;
    height: 7px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    /* Hairline inset border keeps 0% and partial tracks visible in both Light & Dark modes. */
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color) 16%, var(--kc-divider));
    overflow: hidden;
  }

  .run-akf-track.is-compact {
    flex: none;
    width: 100%;
    height: 6px;
    margin-block: 1px;
  }

  .run-akf-fill {
    display: block;
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--run-icon-ok);
    transition: width 0.25s ease;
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
    background: var(--kc-primary-icon);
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
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
    transition: color 0.15s ease, background-color 0.15s ease;
  }

  .run-akf-hours-btn:hover {
    color: var(--kc-primary-text);
    background: var(--kc-hover-bg);
  }

  .run-akf-hours-static {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .run-akf-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 4px 10px;
    min-height: 18px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  .run-akf-status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--primary-text-color);
    font-weight: 500;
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
  }

  .run-shift-chip {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 11%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 36%, transparent);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
  }

  .run-shift-cancel-btn {
    flex-shrink: 0;
  }

  .run-plan-total {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--secondary-text-color);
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
    background: var(--run-tile-bg);
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    overflow: hidden;
  }

  .run-plan-bar-seg {
    height: 100%;
    min-width: 4px;
    background: color-mix(in srgb, var(--run-seg-color, #64748b) 72%, var(--primary-text-color));
  }

  .run-plan-bar-seg.is-completed {
    opacity: 0.48;
  }

  .run-plan-bar-seg.is-upcoming {
    background: color-mix(in srgb, var(--run-seg-color, #64748b) 22%, var(--run-tile-bg));
  }

  .run-plan-bar-seg.is-active {
    opacity: 1;
  }

  .run-plan-bar-seg.is-active.is-due {
    background: var(--run-icon-warn);
  }

  .run-plan-list {
    margin-top: 2px;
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
    border-top: none;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  /* Flush divider aligned to card content edges (no overhang past progress bar). */
  .run-plan-row + .run-plan-row::before {
    content: "";
    position: absolute;
    top: 0;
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
    background: color-mix(in srgb, var(--run-seg-color, #64748b) 70%, var(--primary-text-color));
    flex-shrink: 0;
  }

  .run-plan-step-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-plan-custom-tag {
    min-height: 18px;
    padding: 2px 6px 0;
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

  .run-plan-done-icon {
    --mdc-icon-size: 13px;
    color: var(--run-icon-ok);
    flex-shrink: 0;
  }

  .run-plan-editor {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--run-tile-bg);
  }

  .run-plan-editor-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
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
    color: var(--kc-text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-plan-input {
    min-height: 32px;
    height: 32px;
    padding: 4px 8px;
    border-radius: var(--kc-radius-s);
    border-color: var(--kc-divider);
    background-color: var(--kc-surface-card);
    font-size: var(--kc-font-xs);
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
    background: color-mix(in srgb, #10b981 14%, var(--kc-surface-card));
    border-color: color-mix(in srgb, #10b981 42%, transparent);
  }

  .run-harvest-chip.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 14%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 45%, transparent);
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
    color: var(--secondary-text-color);
  }

  .run-target-btn {
    flex-shrink: 0;
  }

  .run-harvest-target-chip {
    font-size: var(--kc-font-xs);
    background: var(--run-tile-bg);
  }

  .run-harvest-inline-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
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
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }

  .run-trichome-bar {
    height: 8px;
    background: var(--run-tile-bg);
  }

  .run-trichome-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 10px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }

  .run-trichome-trend {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .run-trichome-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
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
    color: var(--secondary-text-color);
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
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }

  .run-harvest-check-item ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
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
    width: 16px;
    height: 16px;
    margin: 0;
    border-radius: 4px;
    border: 1.5px solid color-mix(in srgb, var(--secondary-text-color) 75%, var(--primary-text-color));
    background-color: var(--kc-surface-card);
    flex-shrink: 0;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .run-harvest-ready-lbl input[type="checkbox"]:checked {
    background-color: var(--kc-primary-icon);
    border-color: var(--kc-primary-icon);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23ffffff' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='3.2 8.2 6.6 11.6 12.8 4.6'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: center;
    background-size: 12px 12px;
  }

  .run-harvest-ready-lbl input[type="checkbox"]:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .run-harvest-slot-hint {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 9px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--run-tile-bg);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }

  .run-harvest-slot-hint.is-open {
    border-color: color-mix(in srgb, #10b981 48%, transparent);
    background: color-mix(in srgb, #10b981 13%, var(--kc-surface-card));
    font-weight: 600;
  }

  .run-harvest-slot-hint.is-open ha-icon {
    color: var(--run-icon-ok);
  }

  .run-harvest-finish {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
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

  .kc-confirm-bar.run-confirm-bar:not(.is-danger) {
    border-inline-start: 3px solid var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 11%, var(--kc-surface-card));
  }

  .kc-confirm-bar.run-confirm-bar:not(.is-danger) .kc-confirm-text ha-icon {
    color: var(--run-icon-warn);
  }

  .kc-confirm-bar.run-confirm-bar.is-danger .kc-confirm-text ha-icon {
    color: var(--run-icon-error);
  }

  .run-confirm-danger {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 55%, transparent);
    background: color-mix(in srgb, var(--error-color, #e53935) 14%, transparent);
    color: var(--primary-text-color);
  }

  .run-action-error {
    margin-top: 0;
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

  @media (prefers-reduced-motion: reduce) {
    button.run-head.is-clickable,
    .run-head-chevron,
    .run-day-btn,
    .run-watt-pill,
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
