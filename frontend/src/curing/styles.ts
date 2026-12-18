/**
 * Styles for `custom:kraut-control-curing-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, MDI-only icons, WCAG 2.1 AA contrast
 * in Light & Dark themes, and zero-overflow responsiveness down to `360px`).
 */

import { css } from "lit";

export const CURING_CARD_STYLES = css`
  ha-card {
    display: block;
    container-type: inline-size;
    position: relative;
    overflow: visible;
    padding: 14px 16px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }

  .cur-tabular {
    font-variant-numeric: tabular-nums;
  }

  .cur-stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  /* ── Drying 60/60 Equilibrium Block ────────────────────────────────────── */
  .cur-drying {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .cur-drying-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
  }

  .cur-drying-ident {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1 1 0%;
    min-width: 0;
    padding: 2px 4px 2px 0;
    border: none;
    border-radius: var(--kc-radius-m);
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .cur-drying-ident:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .cur-drying-ident:disabled {
    cursor: default;
  }

  .cur-badge-circle {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
  }

  .cur-badge-circle.is-ok {
    background: color-mix(in srgb, #10b981 18%, transparent);
    color: #10b981;
  }

  .cur-badge-circle.is-info {
    background: color-mix(in srgb, #0ea5e9 18%, transparent);
    color: #0ea5e9;
  }

  .cur-badge-circle.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 18%, transparent);
    color: color-mix(in srgb, var(--warning-color, #d97706) 85%, var(--primary-text-color));
  }

  .cur-badge-circle.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
    color: var(--error-color, #e53935);
  }

  .cur-drying-titles {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .cur-drying-title {
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }

  .cur-drying-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
    overflow-wrap: break-word;
  }

  .cur-day-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 1px;
    flex-shrink: 0;
    text-align: right;
  }

  .cur-day-val {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.2;
    color: var(--primary-text-color);
    white-space: nowrap;
  }

  .cur-day-ref {
    font-size: 11px;
    line-height: 1.2;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }

  /* ── 24h Equilibrium Progress Row ──────────────────────────────────────── */
  .cur-eq-progress {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .cur-eq-track {
    flex: 1 1 0%;
    min-width: 60px;
    height: 6px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    overflow: hidden;
  }

  .cur-eq-fill {
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: #0ea5e9;
    transition: width 0.25s ease;
  }

  .cur-eq-fill.has-progress {
    min-width: 3px;
  }

  .cur-eq-fill.is-ok {
    background: #10b981;
  }

  .cur-eq-fill.is-warn {
    background: var(--warning-color, #f59e0b);
  }

  .cur-eq-fill.is-muted {
    background: var(--secondary-text-color);
    opacity: 0.45;
  }

  .cur-eq-hours {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .cur-eq-hours.is-ok {
    color: #10b981;
  }

  /* ── 60/60 Target Check Chips ──────────────────────────────────────────── */
  .cur-checks {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .cur-check-chip {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .cur-check-chip:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .cur-check-chip:disabled {
    cursor: default;
  }

  .cur-check-chip.is-ok {
    border-color: color-mix(in srgb, #10b981 36%, transparent);
    background: color-mix(in srgb, #10b981 9%, transparent);
  }

  .cur-check-chip.is-low {
    border-color: color-mix(in srgb, #3b82f6 40%, transparent);
    background: color-mix(in srgb, #3b82f6 10%, transparent);
  }

  .cur-check-chip.is-high {
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 44%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 11%, transparent);
  }

  .cur-check-main {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .cur-check-top {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    min-width: 0;
    flex-wrap: wrap;
  }

  .cur-check-lbl {
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  .cur-check-val {
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .cur-check-band {
    font-size: 11px;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }

  .cur-check-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
    color: var(--secondary-text-color);
  }

  .cur-check-chip.is-ok .cur-check-icon {
    color: #10b981;
  }

  .cur-check-chip.is-low .cur-check-icon {
    color: #3b82f6;
  }

  .cur-check-chip.is-high .cur-check-icon {
    color: color-mix(in srgb, var(--warning-color, #d97706) 85%, var(--primary-text-color));
  }

  /* ── Section Divider & Containers Subheader ────────────────────────────── */
  .cur-section-sep {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  .cur-section-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--secondary-text-color);
  }

  /* ── Curing Container Rows ─────────────────────────────────────────────── */
  .cur-jars {
    display: flex;
    flex-direction: column;
  }

  .cur-jar {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 10px 0;
    border-top: 1px solid var(--kc-divider);
  }

  .cur-jar:first-child {
    border-top: none;
    padding-top: 0;
  }

  .cur-jar:last-child {
    padding-bottom: 0;
  }

  .cur-jar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .cur-jar-name-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex: 1 1 0%;
    min-width: 0;
    padding: 2px 4px 2px 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.3;
    text-align: left;
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .cur-jar-name-btn:hover:not(:disabled) {
    color: var(--primary-color, #03a9f4);
  }

  .cur-jar-name-btn:disabled {
    cursor: default;
  }

  .cur-jar-icon {
    --mdc-icon-size: 18px;
    flex-shrink: 0;
    color: var(--secondary-text-color);
  }

  .cur-jar-icon.is-error {
    color: var(--error-color, #e53935);
  }

  .cur-jar-icon.is-ok {
    color: #10b981;
  }

  .cur-jar-icon.is-warn {
    color: color-mix(in srgb, var(--warning-color, #d97706) 85%, var(--primary-text-color));
  }

  .cur-jar-icon.is-info {
    color: #3b82f6;
  }

  .cur-jar-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cur-status-pill {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.35;
    white-space: nowrap;
    flex-shrink: 0;
    --mdc-icon-size: 14px;
    cursor: pointer;
    transition: filter 0.15s ease;
  }

  .cur-status-pill:hover:not(:disabled) {
    filter: brightness(1.06);
  }

  .cur-status-pill:disabled {
    cursor: default;
  }

  .cur-status-pill.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 16%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 55%, transparent);
    color: color-mix(in srgb, var(--error-color, #e53935) 76%, var(--primary-text-color));
  }

  .cur-status-pill.is-ok {
    background: color-mix(in srgb, #10b981 14%, transparent);
    border-color: color-mix(in srgb, #10b981 42%, transparent);
    color: color-mix(in srgb, #10b981 76%, var(--primary-text-color));
  }

  .cur-status-pill.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 15%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 48%, transparent);
    color: color-mix(in srgb, var(--warning-color, #d97706) 76%, var(--primary-text-color));
  }

  .cur-status-pill.is-info {
    background: color-mix(in srgb, #3b82f6 14%, transparent);
    border-color: color-mix(in srgb, #3b82f6 42%, transparent);
    color: color-mix(in srgb, #3b82f6 76%, var(--primary-text-color));
  }

  .cur-status-pill.is-muted {
    color: var(--secondary-text-color);
  }

  /* ── Jar Reading + Target Row ──────────────────────────────────────────── */
  .cur-jar-metrics {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 10px;
  }

  .cur-jar-left {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    flex-wrap: wrap;
  }

  .cur-jar-rh-btn {
    appearance: none;
    padding: 0;
    border: none;
    background: transparent;
    font-family: inherit;
    font-size: var(--kc-font-l);
    font-weight: 700;
    line-height: 1.2;
    color: var(--primary-text-color);
    cursor: pointer;
  }

  .cur-jar-rh-btn:disabled {
    cursor: default;
  }

  .cur-jar-rh-btn.is-error {
    color: color-mix(in srgb, var(--error-color, #e53935) 76%, var(--primary-text-color));
  }

  .cur-jar-rh-btn.is-warn {
    color: color-mix(in srgb, var(--warning-color, #d97706) 78%, var(--primary-text-color));
  }

  .cur-jar-rh-btn.is-muted {
    color: var(--secondary-text-color);
  }

  .cur-jar-temp-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 1px 6px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    cursor: pointer;
    --mdc-icon-size: 13px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .cur-jar-temp-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  .cur-jar-temp-btn:disabled {
    cursor: default;
  }

  .cur-jar-target {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.3;
    margin-left: auto;
  }

  .cur-jar-target.is-alert {
    color: color-mix(in srgb, var(--error-color, #e53935) 72%, var(--primary-text-color));
    font-weight: 500;
  }

  /* ── Curing RH Bullet-Gauge (58–62% sweet spot + Burp marker) ──────────── */
  .cur-gauge {
    position: relative;
    width: 100%;
    height: 14px;
    display: flex;
    align-items: center;
    user-select: none;
  }

  .cur-gauge-track {
    position: relative;
    width: 100%;
    height: 6px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    overflow: hidden;
  }

  .cur-gauge-danger {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 0;
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
  }

  .cur-gauge-band {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, #10b981 36%, transparent);
    border-left: 1px solid color-mix(in srgb, #10b981 70%, transparent);
    border-right: 1px solid color-mix(in srgb, #10b981 70%, transparent);
  }

  .cur-gauge-burp-tick {
    position: absolute;
    top: 50%;
    width: 2px;
    height: 12px;
    transform: translate(-50%, -50%);
    border-radius: 1px;
    background: color-mix(in srgb, var(--error-color, #e53935) 75%, transparent);
    pointer-events: none;
  }

  .cur-gauge-needle {
    position: absolute;
    top: 50%;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    transform: translate(-50%, -50%);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--primary-text-color) 20%, transparent);
    pointer-events: none;
    transition: left 0.25s ease;
  }

  .cur-gauge-needle.is-ok {
    background: #10b981;
  }

  .cur-gauge-needle.is-error {
    background: var(--error-color, #e53935);
  }

  .cur-gauge-needle.is-warn {
    background: var(--warning-color, #f59e0b);
  }

  .cur-gauge-needle.is-info {
    background: #3b82f6;
  }

  .cur-jar-hint {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    font-size: 11px;
    line-height: 1.35;
    color: var(--secondary-text-color);
  }

  .cur-jar-hint ha-icon {
    --mdc-icon-size: 14px;
    color: color-mix(in srgb, var(--warning-color, #d97706) 85%, var(--primary-text-color));
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* ── Footer Action Row (1-Tap Burp Logging) ────────────────────────────── */
  .cur-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  .cur-burp-log-btn {
    padding: 6px 12px;
    gap: 6px;
    white-space: nowrap;
  }

  .cur-action-error {
    margin-top: 2px;
  }

  /* ── Loading / Empty / Error States ────────────────────────────────────── */
  .cur-skeleton {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .cur-skel-row {
    height: 14px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
    opacity: 0.7;
  }

  .cur-skel-row.w-60 {
    width: 60%;
  }

  .cur-skel-row.w-100 {
    width: 100%;
    height: 8px;
  }

  .cur-skel-row.w-80 {
    width: 80%;
  }

  .cur-empty {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 4px 2px;
    color: var(--secondary-text-color);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
  }

  .cur-empty ha-icon {
    --mdc-icon-size: 20px;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .cur-error-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
  }

  .cur-error-msg {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex: 1 1 160px;
    min-width: 0;
  }

  .cur-error-msg ha-icon {
    --mdc-icon-size: 18px;
    color: var(--error-color, #e53935);
    flex-shrink: 0;
  }

  /* ── Narrow Container Responsiveness (< 265px only; 3-col desktop is ~340px) */
  @container (max-width: 265px) {
    .cur-checks {
      grid-template-columns: 1fr;
    }

    .cur-footer {
      justify-content: stretch;
    }

    .cur-burp-log-btn {
      width: 100%;
      justify-content: center;
    }
  }
`;
