/**
 * Styles for `custom:kraut-control-light-cycle-card`.
 */

import { css } from "lit";

export const LIGHT_CYCLE_STYLES = css`
  ha-card {
    padding: 14px 16px 12px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }
  .lc-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 10px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .lc-title {
    font-size: var(--kc-card-title-size, 1rem);
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .lc-header-badges {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .lc-tent-badge {
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    border: 1px solid var(--kc-divider);
  }
  .lc-genetics-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    background: color-mix(in srgb, #10b981 12%, transparent);
    border: 1px solid color-mix(in srgb, #10b981 36%, transparent);
    color: var(--primary-text-color);
  }
  .lc-genetics-badge.is-auto {
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
    border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
  }
  .lc-genetics-badge ha-icon,
  .lc-chip.is-genetics ha-icon {
    --mdc-icon-size: 14px;
  }
  .lc-chip.is-genetics {
    background: color-mix(in srgb, #10b981 12%, transparent);
    border-color: color-mix(in srgb, #10b981 36%, transparent);
    color: var(--primary-text-color);
  }
  .lc-chip.is-genetics.is-auto {
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
    border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
  }
  .lc-status-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-bottom: 8px;
    font-size: 0.95rem;
    line-height: var(--kc-lh-tight);
  }
  .lc-phase-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-weight: 600;
  }
  .lc-phase-pill.is-day {
    color: color-mix(
      in srgb,
      var(--warning-color, #d97706) 72%,
      var(--primary-text-color)
    );
  }
  .lc-phase-pill.is-dark {
    color: color-mix(
      in srgb,
      var(--info-color, #5c6bc0) 68%,
      var(--primary-text-color)
    );
  }
  .lc-countdown {
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    font-size: var(--kc-font-m);
  }
  .lc-countdown strong {
    color: var(--primary-text-color);
  }
  .lc-timeline {
    width: 100%;
  }
  .lc-now-track {
    position: relative;
    height: 18px;
    margin-bottom: 2px;
  }
  .lc-now-lbl {
    position: absolute;
    top: 0;
    font-size: var(--kc-font-xs);
    font-weight: 700;
    line-height: 1.25;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    transform: translateX(-50%);
  }
  .lc-now-lbl.is-start {
    transform: translateX(0);
  }
  .lc-now-lbl.is-end {
    transform: translateX(-100%);
  }
  .lc-svg-wrap {
    width: 100%;
    overflow: hidden;
  }
  svg.lc-svg {
    display: block;
    width: 100%;
    height: auto;
  }
  .lc-axis-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 3px;
    font-size: var(--kc-font-xs);
    line-height: 1.2;
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .lc-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  .lc-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    border: 1px solid var(--kc-divider);
  }
  .lc-chip.is-guard {
    background: color-mix(in srgb, #5c6bc0 14%, transparent);
    border-color: color-mix(in srgb, #5c6bc0 45%, transparent);
    color: var(--primary-text-color);
  }
  .lc-chip.is-purge {
    background: color-mix(in srgb, #00acc1 14%, transparent);
    border-color: color-mix(in srgb, #00acc1 45%, transparent);
    color: var(--primary-text-color);
  }
  .lc-chip.is-warn {
    background: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 14%,
      transparent
    );
    border-color: color-mix(
      in srgb,
      var(--warning-color, #ff9800) 48%,
      transparent
    );
    color: var(--primary-text-color);
  }
  .lc-chip.is-danger {
    background: color-mix(
      in srgb,
      var(--error-color, #e53935) 14%,
      transparent
    );
    border-color: color-mix(
      in srgb,
      var(--error-color, #e53935) 50%,
      transparent
    );
    color: var(--error-color, #e53935);
  }
  .lc-chip.is-lamp {
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .lc-chip.is-lamp.is-on {
    background: color-mix(in srgb, #f59e0b 12%, transparent);
    border-color: color-mix(in srgb, #f59e0b 38%, transparent);
  }
  .lc-chip ha-icon {
    --mdc-icon-size: 15px;
    color: var(--secondary-text-color);
  }
  .lc-chip.is-lamp.is-on ha-icon {
    color: #f59e0b;
  }
  .lc-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
    flex-shrink: 0;
  }
  .lc-hint {
    font-size: var(--kc-font-m);
    color: var(--secondary-text-color);
  }
  .lc-error {
    font-size: var(--kc-font-m);
    color: var(--error-color, #d9534f);
  }
`;
