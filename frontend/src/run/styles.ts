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
    display: block;
    container-type: inline-size;
    position: relative;
    overflow: visible;
    padding: 14px 16px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
    /* Lighter tile surface than raw --secondary-background-color (#e5e5e5) so Light Mode stays calm and >= 4.5:1 AA. */
    --run-tile-bg: color-mix(in srgb, var(--kc-surface-subtle) 45%, var(--kc-surface-card));
    --run-tile-muted: color-mix(in srgb, var(--primary-text-color) 72%, var(--kc-surface-card));
    /* Mixed with --primary-text-color so icons & progress fills clear >= 3:1 AA in Light & Dark modes. */
    --run-icon-ok: color-mix(in srgb, #10b981 76%, var(--primary-text-color));
    --run-icon-warn: color-mix(in srgb, var(--warning-color, #f59e0b) 62%, var(--primary-text-color));
    --run-icon-error: var(--error-color, #e53935);
  }

  .run-tabular {
    font-variant-numeric: tabular-nums;
  }

  .run-stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  /* ── Tier 1: Top-First Overdue Maintenance Banner ──────────────────────── */
  .run-top-alert {
    margin-top: 0;
    align-items: center;
  }

  .run-top-alert-body {
    display: inline-flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
  }

  .run-top-alert-body ha-icon {
    --mdc-icon-size: 18px;
    color: var(--run-icon-error);
    flex-shrink: 0;
    margin-top: 1px;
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
    gap: 2px 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  .run-day-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    padding: 2px 4px;
    margin: -2px -4px;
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
    color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
    text-decoration-color: currentColor;
  }

  .run-day-static {
    display: inline-flex;
    align-items: center;
    font-weight: 500;
  }

  .run-phase-pill {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--run-tile-bg);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    max-width: 100%;
    flex-shrink: 0;
  }

  .run-phase-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--run-phase-color, #10b981);
    flex-shrink: 0;
  }

  .run-phase-pill-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* ── KPI Tiles (Stability & Energy) ────────────────────────────────────── */
  .run-kpi-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .run-kpi-tile {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--run-tile-bg);
    color: var(--primary-text-color);
    font-family: inherit;
    text-align: left;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  button.run-kpi-tile {
    cursor: pointer;
  }

  button.run-kpi-tile:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
  }

  button.run-kpi-tile:disabled,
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

  .run-kpi-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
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
    --mdc-icon-size: 12px;
    color: var(--run-tile-muted);
    opacity: 0.52;
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  button.run-kpi-tile:hover:not(:disabled) .run-open-icon,
  button.run-watt-pill:hover .run-open-icon,
  button.run-akf-hours-btn:hover .run-open-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .run-kpi-val {
    font-size: var(--kc-font-m);
    font-weight: 700;
    line-height: 1.25;
    color: var(--primary-text-color);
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
    gap: 8px;
    min-width: 0;
  }

  .run-sec-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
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
    color: var(--primary-color, #03a9f4);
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

  .run-confirm-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 9px 11px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 45%, transparent);
    border-left: 3px solid var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 11%, var(--kc-surface-card));
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--primary-text-color);
  }

  .run-confirm-bar.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
    border-left-color: var(--error-color, #e53935);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, var(--kc-surface-card));
  }

  .run-confirm-text {
    display: inline-flex;
    align-items: flex-start;
    gap: 7px;
    flex: 1 1 180px;
    min-width: 0;
  }

  .run-confirm-text ha-icon {
    --mdc-icon-size: 17px;
    color: var(--run-icon-warn);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .run-confirm-bar.is-danger .run-confirm-text ha-icon {
    color: var(--run-icon-error);
  }

  .run-confirm-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    margin-left: auto;
  }

  .run-confirm-actions .kc-btn-tonal,
  .run-confirm-actions .kc-btn-secondary {
    min-height: 32px;
    padding: 5px 11px;
    font-size: var(--kc-font-xs);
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
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .run-skel-tile {
    height: 62px;
    border-radius: var(--kc-radius-m);
  }

  .run-skel-circle {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .run-skel-head-lines {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1 1 0%;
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
    .run-kpi-tile,
    .run-open-icon,
    .run-watt-pill,
    .run-akf-fill,
    .run-akf-hours-btn {
      transition: none;
    }
  }
`;
