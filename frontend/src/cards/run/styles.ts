/**
 * Styles for `custom:kraut-control-run-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, MDI-only icons, strict >= 12px floor,
 * WCAG 2.1 AA contrast in Light & Dark themes, touch targets >= 28px, and
 * zero-overflow responsiveness across 360px mobile and >= 560px wide layouts).
 */

import { css } from "lit";

export const RUN_CARD_STYLES = css`
  ha-card {
    /* Lighter tile surface than raw --secondary-background-color (#e5e5e5) so Light Mode stays calm and >= 4.5:1 AA. */
    --run-tile-bg: color-mix(in srgb, var(--kc-surface-subtle) 45%, var(--kc-surface-card));
    --run-tile-muted: color-mix(in srgb, var(--primary-text-color) 72%, var(--kc-surface-card));
    /* Mixed with --primary-text-color so icons, text & progress fills clear AA in Light & Dark modes. */
    --run-primary-text: color-mix(in srgb, var(--primary-color, #03a9f4) 56%, var(--primary-text-color));
    --run-primary-icon: color-mix(in srgb, var(--primary-color, #03a9f4) 68%, var(--primary-text-color));
    --run-icon-ok: color-mix(in srgb, #10b981 76%, var(--primary-text-color));
    --run-icon-warn: color-mix(in srgb, var(--warning-color, #f59e0b) 62%, var(--primary-text-color));
    --run-icon-error: var(--error-color, #e53935);
    --run-error-text: color-mix(in srgb, var(--error-color, #e53935) 74%, var(--primary-text-color));
  }

  /* ── Tier 1: Top-First Overdue Maintenance Banner ──────────────────────── */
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

  /* ── Block 1: Run Identity Header ──────────────────────────────────────── */
  .run-head {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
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
    font-size: var(--kc-font-m);
    font-weight: 500;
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
    gap: 4px 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  .run-day-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    padding: 2px 6px;
    margin: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: inherit;
    font-weight: 500;
    text-decoration: underline dotted color-mix(in srgb, currentColor 48%, transparent);
    text-underline-offset: 2px;
    cursor: pointer;
    transition: color 0.15s ease, background-color 0.15s ease, text-decoration-color 0.15s ease;
  }

  .run-day-btn:hover {
    color: var(--run-primary-text);
    background: var(--kc-hover-bg);
    text-decoration-color: currentColor;
  }

  .run-day-static {
    display: inline-flex;
    align-items: center;
    font-weight: 500;
  }

  .run-phase-pill {
    padding: 3px 9px;
    background: var(--run-tile-bg);
    line-height: 1.3;
    flex-shrink: 0;
  }

  .run-phase-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--run-phase-color, #10b981) 68%, var(--primary-text-color));
    flex-shrink: 0;
  }

  .run-phase-pill-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* ── KPI Tiles (Stability & Energy; builds on KC_KPI_TILE_STYLES) ──────── */
  .run-kpi-tile {
    --kc-kpi-bg: var(--run-tile-bg);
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
    color: var(--run-primary-icon);
  }

  .run-kpi-val.is-muted {
    font-size: var(--kc-font-s);
    font-weight: 500;
    color: var(--run-tile-muted);
  }

  .run-kpi-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.28;
    color: var(--run-tile-muted);
    overflow-wrap: break-word;
  }

  .run-kpi-range {
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    font-weight: 500;
    color: var(--run-tile-muted);
    overflow-wrap: break-word;
  }

  .run-role-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 4px;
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
    gap: 4px 10px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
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

  .run-kpi-sub.is-warn,
  .run-kpi-sub.is-error {
    color: var(--primary-text-color);
    font-weight: 500;
  }

  /* ── Section Dividers & Subheaders ─────────────────────────────────────── */
  .run-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  .run-sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    min-width: 0;
  }

  .run-sec-title {
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
    flex-wrap: wrap;
    max-width: 100%;
    gap: 4px 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }

  .run-sec-title kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }

  .run-watt-pill {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--run-tile-bg);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    --mdc-icon-size: 14px;
    flex-shrink: 0;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  button.run-watt-pill {
    cursor: pointer;
  }

  button.run-watt-pill:hover {
    background: var(--kc-hover-bg);
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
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

  /* ── Block 3: Carbon Filter (AKF) Wear Bar ─────────────────────────────── */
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
    flex: 1 1 0%;
    min-width: 60px;
    height: 7px;
    border-radius: var(--kc-radius-pill);
    background: var(--run-tile-bg);
    /* Hairline inset border keeps the unfilled track clearly visible in Dark Mode. */
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    overflow: hidden;
  }

  .run-akf-fill {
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
    background: var(--run-primary-icon);
  }

  .run-akf-hours-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 2px 6px;
    margin: -2px -6px -2px 0;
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
    color: var(--run-primary-text);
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
    flex-wrap: wrap;
    gap: 4px 10px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  .run-akf-status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .run-akf-mult {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--primary-text-color);
    font-weight: 500;
    --mdc-icon-size: 14px;
  }

  .run-akf-mult ha-icon {
    color: var(--run-icon-warn);
    flex-shrink: 0;
  }

  /* ── Block 2b: Gradual Light Shift & Editable Phase Plan ───────────────── */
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
    min-height: 28px;
    flex-shrink: 0;
  }

  .run-plan-total {
    font-weight: 500;
    color: var(--secondary-text-color);
  }

  .run-plan-edit-btn {
    flex-shrink: 0;
    min-height: 28px;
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

  .run-plan-track {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .run-plan-step {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    padding: 4px 8px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--run-tile-bg);
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    color: var(--secondary-text-color);
  }

  .run-plan-step.is-completed {
    color: var(--run-tile-muted);
    border-style: dashed;
  }

  .run-plan-step.is-custom:not(.is-active) {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 42%, var(--kc-divider));
  }

  .run-plan-step.is-active {
    border-color: color-mix(in srgb, var(--run-phase-color) 65%, transparent);
    background: color-mix(in srgb, var(--run-phase-color) 13%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .run-plan-step.is-active.is-due {
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 65%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 13%, var(--kc-surface-card));
  }

  .run-plan-step-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-plan-step-days {
    font-weight: 600;
    color: var(--primary-text-color);
    white-space: nowrap;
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
    color: var(--secondary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-plan-input {
    box-sizing: border-box;
    width: 100%;
    min-height: 32px;
    padding: 4px 8px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
  }

  .run-plan-editor-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* ── Block 2c: Advisory Harvest Readiness Assistant ────────────────────── */
  .run-harvest-head-right {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }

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
    gap: 4px 8px;
  }

  .run-harvest-day-lbl {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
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

  .run-trichome-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--run-tile-bg);
  }

  .run-trichome-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }

  .run-trichome-title {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }

  .run-trichome-stage {
    font-weight: 500;
    color: var(--secondary-text-color);
  }

  .run-trichome-bar {
    height: 8px;
    background: var(--kc-surface-card);
  }

  .run-trichome-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 8px;
    font-size: var(--kc-font-xs);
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
    padding-top: 6px;
    border-top: 1px solid var(--kc-divider);
  }

  .run-trichome-inputs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .run-trichome-err {
    font-size: var(--kc-font-xs);
    color: var(--run-error-text);
    font-weight: 500;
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
    gap: 4px;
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
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .run-harvest-slot-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
  }

  .run-harvest-slot-seg {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .run-harvest-slot-seg .is-active {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 55%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }

  .run-harvest-ready-lbl {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    cursor: pointer;
    min-height: 28px;
  }

  .run-harvest-ready-lbl input[type="checkbox"] {
    accent-color: var(--primary-color, #03a9f4);
  }

  .run-harvest-slot-hint {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 9px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--run-tile-bg);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }

  .run-harvest-slot-hint.is-open {
    border-color: color-mix(in srgb, #10b981 48%, transparent);
    background: color-mix(in srgb, #10b981 13%, var(--kc-surface-card));
  }

  .run-harvest-slot-hint.is-open ha-icon {
    color: var(--run-icon-ok);
  }

  /* ── Block 4: Guarded Lifecycle Actions & Contextual Confirmation Bar ──── */
  .run-actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .run-action-btn {
    flex: 1 1 auto;
    max-width: 100%;
    min-height: 36px;
    padding: 6px 12px;
    justify-content: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
  }

  .kc-confirm-bar.run-confirm-bar {
    font-size: var(--kc-font-xs);
    line-height: 1.4;
  }

  .kc-confirm-bar.run-confirm-bar:not(.is-danger) {
    border-left: 3px solid var(--warning-color, #f59e0b);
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
  .run-skel-tile {
    height: 62px;
    border-radius: var(--kc-radius-m);
  }

  /* ── Responsive Container Queries ──────────────────────────────────────── */
  @container (min-width: 560px) {
    .run-energy-grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }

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
    .run-day-btn,
    .run-watt-pill,
    .run-akf-fill,
    .run-akf-hours-btn {
      transition: none;
    }
  }
`;
