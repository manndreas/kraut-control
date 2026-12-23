/**
 * Styles for `custom:kraut-control-curing-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, MDI-only icons, WCAG 2.1 AA contrast
 * in Light & Dark themes, `>= 12px` typography floor, `>= 28px` touch targets,
 * `prefers-reduced-motion`, and zero-overflow responsiveness down to `360px`).
 */

import { css } from "lit";

export const CURING_CARD_STYLES = css`
  /* Keep secondary inline drill-down cues calm at rest; reveal clearly on hover/focus. */
  .cur-status-pill .cur-drill-icon,
  .cur-jar-temp-btn .cur-drill-icon {
    opacity: 0;
    margin-left: -2px;
  }

  .cur-status-pill:hover:not(:disabled) .cur-drill-icon,
  .cur-status-pill:focus-visible .cur-drill-icon,
  .cur-jar-temp-btn:hover:not(:disabled) .cur-drill-icon,
  .cur-jar-temp-btn:focus-visible .cur-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .cur-title-row {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .cur-title-row kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }

  /* ── Top-First Burp Alert Banner ───────────────────────────────────────── */
  .cur-burp-banner {
    margin-top: 0;
    align-items: center;
    justify-content: flex-start;
    gap: 8px;
  }

  .cur-burp-banner ha-icon {
    --mdc-icon-size: 18px;
    color: var(--error-color, #e53935);
    flex-shrink: 0;
  }

  .cur-burp-banner-text {
    font-weight: 500;
    min-width: 0;
    overflow-wrap: break-word;
  }

  /* ── Drying 60/60 Equilibrium & Curing Context Blocks ──────────────────── */
  .cur-drying {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .cur-drying-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
  }

  .cur-drying-left {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    flex: 1 1 0%;
    min-width: 0;
  }

  .cur-drying-ident {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    padding: 2px 6px 2px 0;
    margin: -2px 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .cur-drying-ident:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .cur-drying-ident:hover:not(:disabled) .cur-drill-icon,
  .cur-drying-ident:focus-visible .cur-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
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

  /* Mix semantic icon accents with --primary-text-color for >= 3:1 AA contrast on Light & Dark tints. */
  .cur-badge-circle.is-ok {
    background: color-mix(in srgb, var(--success-color, #10b981) 18%, transparent);
    color: color-mix(in srgb, var(--success-color, #10b981) 62%, var(--primary-text-color));
  }

  .cur-badge-circle.is-info {
    background: color-mix(in srgb, var(--info-color, #0ea5e9) 18%, transparent);
    color: color-mix(in srgb, var(--info-color, #0ea5e9) 62%, var(--primary-text-color));
  }

  .cur-badge-circle.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 18%, transparent);
    color: color-mix(in srgb, #d97706 60%, var(--primary-text-color));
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
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }

  .cur-drying-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    color: var(--secondary-text-color);
    overflow-wrap: break-word;
  }

  .cur-day-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    flex-shrink: 0;
    text-align: right;
    padding-top: 2px;
  }

  .cur-day-val {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.25;
    color: var(--primary-text-color);
    white-space: nowrap;
  }

  .cur-day-ref {
    font-size: var(--kc-font-xs);
    line-height: 1.25;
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
    height: 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    overflow: hidden;
  }

  .cur-eq-fill {
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: color-mix(in srgb, var(--info-color, #0ea5e9) 76%, var(--primary-text-color));
    transition: width 0.25s ease;
  }

  .cur-eq-fill.has-progress {
    min-width: 3px;
  }

  .cur-eq-fill.is-ok {
    background: color-mix(in srgb, var(--success-color, #10b981) 74%, var(--primary-text-color));
  }

  .cur-eq-fill.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 64%, var(--primary-text-color));
  }

  .cur-eq-fill.is-muted {
    background: var(--secondary-text-color);
  }

  .cur-eq-hours {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Keep >= 4.5:1 AA contrast in Light & Dark themes by pairing primary text with a darkened green icon. */
  .cur-eq-hours.is-ok {
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }

  .cur-eq-hours.is-ok ha-icon {
    color: color-mix(in srgb, var(--success-color, #10b981) 62%, var(--primary-text-color));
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
    min-height: 44px;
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
    border-color: var(--primary-color, #03a9f4);
  }

  .cur-check-chip:disabled {
    cursor: default;
  }

  .cur-check-chip.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #10b981) 36%, transparent);
    background: color-mix(in srgb, var(--success-color, #10b981) 9%, transparent);
  }

  .cur-check-chip.is-low {
    border-color: color-mix(in srgb, var(--info-color, #3b82f6) 40%, transparent);
    background: color-mix(in srgb, var(--info-color, #3b82f6) 10%, transparent);
  }

  .cur-check-chip.is-high {
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 44%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 11%, transparent);
  }

  .cur-check-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1 1 0%;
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
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cur-check-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
    color: var(--secondary-text-color);
  }

  .cur-check-chip.is-ok .cur-check-icon {
    color: color-mix(in srgb, var(--success-color, #10b981) 62%, var(--primary-text-color));
  }

  .cur-check-chip.is-low .cur-check-icon {
    color: color-mix(in srgb, var(--info-color, #3b82f6) 66%, var(--primary-text-color));
  }

  .cur-check-chip.is-high .cur-check-icon {
    color: color-mix(in srgb, #d97706 60%, var(--primary-text-color));
  }

  .cur-next-step {
    display: flex;
    justify-content: flex-end;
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

  .cur-empty-inline {
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  /* ── Curing Container Rows ─────────────────────────────────────────────── */
  .cur-jars {
    display: flex;
    flex-direction: column;
  }

  .cur-jar {
    display: flex;
    flex-direction: column;
    gap: 6px;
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

  .cur-jar.is-burp-needed {
    background: color-mix(in srgb, var(--error-color, #e53935) 7%, transparent);
    border-radius: var(--kc-radius-s);
    padding: 10px 8px;
    margin: 2px -8px;
    border-top-color: transparent;
  }

  .cur-jar.is-burp-needed:first-child {
    margin-top: 0;
  }

  .cur-jar.is-burp-needed + .cur-jar {
    border-top-color: transparent;
  }

  .cur-jar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .cur-jar-ident {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex: 1 1 0%;
    min-width: 0;
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: 1.3;
    color: var(--primary-text-color);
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
    color: color-mix(in srgb, var(--success-color, #10b981) 62%, var(--primary-text-color));
  }

  .cur-jar-icon.is-warn {
    color: color-mix(in srgb, #d97706 60%, var(--primary-text-color));
  }

  .cur-jar-icon.is-info {
    color: color-mix(in srgb, var(--info-color, #3b82f6) 66%, var(--primary-text-color));
  }

  .cur-jar-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Pill text stays in --primary-text-color for > 10:1 WCAG AA contrast in Light & Dark modes. */
  .cur-status-pill {
    gap: 4px;
    min-height: 28px;
    padding: 5px 10px 3px;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .cur-status-pill.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 14%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 52%, transparent);
  }

  .cur-status-pill.is-error ha-icon:not(.cur-drill-icon) {
    color: var(--error-color, #e53935);
  }

  .cur-status-pill.is-ok ha-icon:not(.cur-drill-icon) {
    color: color-mix(in srgb, var(--success-color, #10b981) 62%, var(--primary-text-color));
  }

  .cur-status-pill.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 14%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 48%, transparent);
  }

  .cur-status-pill.is-warn ha-icon:not(.cur-drill-icon) {
    color: color-mix(in srgb, #d97706 60%, var(--primary-text-color));
  }

  .cur-status-pill.is-info ha-icon:not(.cur-drill-icon) {
    color: color-mix(in srgb, var(--info-color, #3b82f6) 66%, var(--primary-text-color));
  }

  .cur-status-pill.is-muted {
    color: var(--secondary-text-color);
  }

  /* ── Jar Reading + Target Row ──────────────────────────────────────────── */
  .cur-jar-metrics {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
  }

  .cur-jar-left {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .cur-jar-rh-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 30px;
    padding: 2px 6px;
    margin-left: -6px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    font-family: inherit;
    font-size: var(--kc-font-l);
    font-weight: 700;
    line-height: 1.2;
    color: var(--primary-text-color);
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .cur-jar-rh-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .cur-jar-rh-btn:hover:not(:disabled) .cur-drill-icon,
  .cur-jar-rh-btn:focus-visible .cur-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .cur-jar-rh-btn:disabled {
    cursor: default;
  }

  /* 55% error mix ensures >= 6.2:1 Dark and >= 7.4:1 Light WCAG AA contrast. */
  .cur-jar-rh-btn.is-error {
    color: color-mix(in srgb, var(--error-color, #e53935) 55%, var(--primary-text-color));
  }

  .cur-jar-rh-btn.is-muted {
    color: var(--secondary-text-color);
  }

  .cur-jar-temp-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-height: 28px;
    padding: 4px 8px 2px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  }

  .cur-jar-temp-btn ha-icon:not(.cur-drill-icon) {
    color: var(--secondary-text-color);
    transform: translateY(-1px);
  }

  .cur-jar-temp-btn.is-unavailable {
    color: var(--secondary-text-color);
    border-style: dashed;
  }

  .cur-jar-temp-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    border-color: var(--primary-color, #03a9f4);
  }

  .cur-jar-temp-btn:disabled {
    cursor: default;
  }

  .cur-jar-target {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.3;
    margin-left: auto;
  }

  .cur-jar-target-sep {
    opacity: 0.55;
  }

  .cur-jar-target-burp.is-alert {
    color: color-mix(in srgb, var(--error-color, #e53935) 55%, var(--primary-text-color));
    font-weight: 600;
  }

  /* ── Curing RH Bullet-Gauge (55% stall + 58–62% sweet spot + Burp marker) */
  .cur-gauge {
    position: relative;
    width: 100%;
    height: 16px;
    display: flex;
    align-items: center;
    user-select: none;
  }

  button.cur-gauge {
    appearance: none;
    height: auto;
    min-height: 24px;
    padding: 0;
    border: none;
    background: transparent;
    border-radius: var(--kc-radius-pill);
  }

  .cur-gauge-track {
    display: block;
  }

  .cur-gauge.is-clickable {
    cursor: pointer;
  }

  .cur-gauge-too-dry {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 20%, transparent);
  }

  .cur-gauge-danger {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 0;
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
  }

  .cur-gauge-burp-tick {
    position: absolute;
    top: 50%;
    width: 2px;
    height: 14px;
    transform: translate(-50%, -50%);
    border-radius: 1px;
    background: color-mix(in srgb, var(--error-color, #e53935) 86%, var(--primary-text-color));
    pointer-events: none;
    z-index: 1;
  }

  .cur-gauge-needle.is-ok {
    background: color-mix(in srgb, var(--success-color, #10b981) 74%, var(--primary-text-color));
  }

  .cur-gauge-needle.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 86%, var(--primary-text-color));
  }

  .cur-gauge-needle.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 64%, var(--primary-text-color));
  }

  .cur-gauge-needle.is-info {
    background: color-mix(in srgb, var(--info-color, #3b82f6) 76%, var(--primary-text-color));
  }

  /* Flat unbordered legend row documenting every color drawn in the RH bullet gauge. */
  .cur-gauge-legend {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding-top: 8px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
  }

  .cur-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }

  .cur-legend-swatch {
    width: 10px;
    height: 6px;
    border-radius: 2px;
    flex-shrink: 0;
  }

  .cur-legend-swatch.is-too-dry {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 38%, transparent);
    border: 1px solid var(--kc-warn-accent);
  }

  .cur-legend-swatch.is-optimal {
    background: color-mix(in srgb, var(--success-color, #10b981) 42%, transparent);
    border: 1px solid var(--success-color, #10b981);
  }

  .cur-legend-swatch.is-burp {
    background: color-mix(in srgb, var(--error-color, #e53935) 30%, transparent);
    border-left: 2px solid var(--error-color, #e53935);
  }

  .cur-jar-meta {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }

  .cur-jar-meta ha-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .cur-jar-hint {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    color: var(--primary-text-color);
  }

  .cur-jar-hint ha-icon {
    --mdc-icon-size: 15px;
    color: color-mix(in srgb, #d97706 60%, var(--primary-text-color));
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* ── Inline Burp Selection & Confirmation Panel ────────────────────────── */
  .cur-burp-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 38%, var(--kc-divider));
    background: var(--kc-surface-subtle);
  }

  .cur-burp-panel-title {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .cur-burp-picks {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .cur-burp-pick-chip {
    min-height: 32px;
    padding: 5px 10px 3px;
    border-color: var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
    line-height: 1.2;
    --mdc-icon-size: 15px;
  }

  .cur-burp-pick-chip:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
  }

  .cur-burp-pick-chip.is-selected {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 55%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }

  .cur-burp-pick-chip.is-selected ha-icon {
    color: color-mix(in srgb, var(--primary-color, #03a9f4) 68%, var(--primary-text-color));
  }

  .cur-burp-warn {
    margin-top: 0;
  }

  .cur-burp-preview {
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--secondary-text-color);
    overflow-wrap: break-word;
  }

  .cur-burp-panel-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* ── Footer Action Row (builds on KC_CARD_CHROME_STYLES .kc-card-footer) ── */
  .cur-footer-hint {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    --mdc-icon-size: 14px;
  }

  .cur-footer-hint ha-icon {
    color: color-mix(in srgb, var(--success-color, #10b981) 62%, var(--primary-text-color));
  }

  .cur-burp-log-btn {
    margin-left: auto;
    gap: 6px;
    white-space: nowrap;
  }

  .cur-action-error {
    margin-top: 0;
  }

  /* ── Narrow Container Responsiveness (< 320px; 360px mobile card inner is ~328px) */
  @container (max-width: 320px) {
    .cur-checks {
      grid-template-columns: 1fr;
    }

    .cur-footer {
      justify-content: stretch;
    }

    .cur-burp-log-btn {
      width: 100%;
      margin-left: 0;
      justify-content: center;
    }

    .cur-burp-panel-actions {
      justify-content: stretch;
    }

    .cur-burp-panel-actions > button {
      flex: 1 1 auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .cur-drying-ident,
    .cur-eq-fill,
    .cur-check-chip,
    .cur-jar-rh-btn,
    .cur-jar-temp-btn,
    .cur-gauge-needle {
      transition: none;
    }
  }
`;
