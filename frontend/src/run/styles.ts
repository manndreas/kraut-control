/**
 * Styles for `custom:kraut-control-run-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, MDI-only icons, WCAG 2.1 AA contrast
 * in Light & Dark themes, and zero-overflow responsiveness down to `360px`).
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
  }

  .run-tabular {
    font-variant-numeric: tabular-nums;
  }

  .run-stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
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
    background: color-mix(in srgb, var(--run-phase-color, #10b981) 18%, transparent);
    color: var(--run-phase-color, #10b981);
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
    gap: 8px;
    min-width: 0;
  }

  .run-name {
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-days-row {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  .run-day-btn {
    appearance: none;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: inherit;
    font-weight: 500;
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .run-day-btn:hover:not(:disabled) {
    color: var(--primary-color, #03a9f4);
  }

  .run-day-btn:disabled {
    cursor: default;
  }

  .run-phase-pill {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
    max-width: 170px;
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

  /* ── 2-Column KPI Tiles (Stability & Energy) ───────────────────────────── */
  .run-kpi-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .run-kpi-tile {
    appearance: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .run-kpi-tile:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .run-kpi-tile:disabled {
    cursor: default;
  }

  .run-kpi-lbl {
    font-size: 11px;
    font-weight: 600;
    line-height: 1.25;
    color: var(--secondary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .run-kpi-val {
    font-size: var(--kc-font-m);
    font-weight: 700;
    line-height: 1.25;
    color: var(--primary-text-color);
  }

  .run-kpi-val.is-ok {
    color: color-mix(in srgb, #10b981 76%, var(--primary-text-color));
  }

  .run-kpi-val.is-warn {
    color: color-mix(in srgb, var(--warning-color, #d97706) 78%, var(--primary-text-color));
  }

  .run-kpi-val.is-error {
    color: color-mix(in srgb, var(--error-color, #e53935) 76%, var(--primary-text-color));
  }

  .run-kpi-val.is-muted {
    font-size: var(--kc-font-s);
    font-weight: 500;
    color: var(--secondary-text-color);
  }

  .run-kpi-sub {
    font-size: 11px;
    line-height: 1.25;
    color: var(--secondary-text-color);
    overflow-wrap: break-word;
  }

  .run-kpi-sub.is-ok {
    color: color-mix(in srgb, #10b981 72%, var(--secondary-text-color));
  }

  .run-kpi-sub.is-warn {
    color: color-mix(in srgb, var(--warning-color, #d97706) 78%, var(--primary-text-color));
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
    font-size: var(--kc-font-xs);
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }

  .run-watt-pill {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
    --mdc-icon-size: 13px;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.15s ease;
  }

  .run-watt-pill:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .run-watt-pill:disabled {
    cursor: default;
  }

  .run-watt-pill ha-icon {
    color: var(--warning-color, #f59e0b);
  }

  /* ── Block 3: Carbon Filter (AKF) Wear Bar ─────────────────────────────── */
  .run-akf-reset-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    min-height: 24px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: transparent;
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
    --mdc-icon-size: 13px;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }

  .run-akf-reset-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
  }

  .run-akf-reset-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .run-akf-bar-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .run-akf-track {
    flex: 1 1 0%;
    min-width: 60px;
    height: 6px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    overflow: hidden;
  }

  .run-akf-fill {
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: #10b981;
    transition: width 0.25s ease;
  }

  .run-akf-fill.has-wear {
    min-width: 3px;
  }

  .run-akf-fill.is-warn {
    background: var(--warning-color, #f59e0b);
  }

  .run-akf-fill.is-error {
    background: var(--error-color, #e53935);
  }

  .run-akf-hours-btn {
    appearance: none;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
  }

  .run-akf-hours-btn:hover:not(:disabled) {
    color: var(--primary-color, #03a9f4);
  }

  .run-akf-hours-btn:disabled {
    cursor: default;
  }

  .run-akf-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 8px;
    font-size: 11px;
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  .run-akf-status.is-ok {
    color: color-mix(in srgb, #10b981 74%, var(--primary-text-color));
    font-weight: 600;
  }

  .run-akf-status.is-warn {
    color: color-mix(in srgb, var(--warning-color, #d97706) 78%, var(--primary-text-color));
    font-weight: 600;
  }

  .run-akf-status.is-error {
    color: color-mix(in srgb, var(--error-color, #e53935) 76%, var(--primary-text-color));
    font-weight: 600;
  }

  .run-akf-mult {
    color: color-mix(in srgb, var(--warning-color, #d97706) 78%, var(--primary-text-color));
    font-weight: 500;
  }

  /* ── Block 4: Guarded Lifecycle Actions & Inline Confirmation Bar ──────── */
  .run-actions-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .run-actions-grid.is-single {
    grid-template-columns: 1fr;
  }

  .run-action-btn {
    width: 100%;
    justify-content: center;
    padding: 7px 10px;
    gap: 6px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .run-confirm-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 9px 11px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 12%, transparent);
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--primary-text-color);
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
    color: color-mix(in srgb, var(--warning-color, #d97706) 85%, var(--primary-text-color));
    flex-shrink: 0;
    margin-top: 1px;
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

  /* ── Loading / Empty / Error States ────────────────────────────────────── */
  .run-skeleton {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .run-skel-row {
    height: 14px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
    opacity: 0.7;
  }

  .run-skel-row.w-60 {
    width: 60%;
  }

  .run-skel-row.w-100 {
    width: 100%;
    height: 44px;
  }

  .run-skel-row.w-80 {
    width: 80%;
  }

  .run-empty {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 4px 2px;
    color: var(--secondary-text-color);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
  }

  .run-empty ha-icon {
    --mdc-icon-size: 20px;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .run-error-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
  }

  .run-error-msg {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex: 1 1 160px;
    min-width: 0;
  }

  .run-error-msg ha-icon {
    --mdc-icon-size: 18px;
    color: var(--error-color, #e53935);
    flex-shrink: 0;
  }

  /* ── Narrow Container Responsiveness (< 265px only; sidebar is ~340px) ─── */
  @container (max-width: 265px) {
    .run-kpi-grid,
    .run-actions-grid {
      grid-template-columns: 1fr;
    }

    .run-title-row {
      flex-wrap: wrap;
    }
  }
`;
