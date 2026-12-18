/**
 * Scoped Home Assistant-native styles for `custom:kraut-control-overview-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`:
 * - Single outer `3px` status accent bar (`ha-card::before`) — never doubled inside alerts
 * - Decoupled `--kc-state-accent` for truthful controller status icon color
 * - Strict `>= 12px` (`--kc-font-xs`) text floor and WCAG 2.1 AA contrast in Light & Dark
 * - Zero horizontal overflow down to `360px` container width
 */

import { css } from "lit";

export const OVERVIEW_CARD_STYLES = css`
  ha-card {
    display: block;
    container-type: inline-size;
    position: relative;
    overflow: visible;
    padding: 12px 14px 13px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }

  ha-card::before {
    content: "";
    position: absolute;
    left: 0;
    top: 10px;
    bottom: 10px;
    width: 3px;
    border-radius: 0 3px 3px 0;
    background: var(--kc-status-accent, var(--kc-divider));
    pointer-events: none;
  }

  ha-card.is-chrome-state::before {
    display: none;
  }

  ha-card.tone-green {
    --kc-status-accent: var(--success-color, #4caf50);
  }
  ha-card.tone-blue {
    --kc-status-accent: var(--info-color, #039be5);
  }
  ha-card.tone-amber {
    --kc-status-accent: var(--warning-color, #f59e0b);
  }
  ha-card.tone-orange {
    --kc-status-accent: #fb8c00;
  }
  ha-card.tone-red {
    --kc-status-accent: var(--error-color, #e53935);
  }
  ha-card.tone-cyan {
    --kc-status-accent: #00acc1;
  }
  ha-card.tone-grey {
    --kc-status-accent: var(--disabled-text-color, #9e9e9e);
  }

  ha-card.state-tone-green {
    --kc-state-accent: var(--success-color, #4caf50);
  }
  ha-card.state-tone-blue {
    --kc-state-accent: var(--info-color, #039be5);
  }
  ha-card.state-tone-amber {
    --kc-state-accent: var(--warning-color, #f59e0b);
  }
  ha-card.state-tone-orange {
    --kc-state-accent: #fb8c00;
  }
  ha-card.state-tone-red {
    --kc-state-accent: var(--error-color, #e53935);
  }
  ha-card.state-tone-cyan {
    --kc-state-accent: #00acc1;
  }
  ha-card.state-tone-grey {
    --kc-state-accent: var(--disabled-text-color, #9e9e9e);
  }

  .ov-stack {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ov-tabular {
    font-variant-numeric: tabular-nums;
  }

  /* ── Tier 0: Clickable Growbox Header + Read-Only Context Pills ────────── */
  .ov-head-block {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .ov-head-btn {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 3px 4px 3px 2px;
    margin: -3px -4px -3px -2px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .ov-head-btn:hover {
    background: var(--kc-hover-bg);
  }

  .ov-head-title-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .ov-tent-icon {
    --mdc-icon-size: 20px;
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }

  .ov-title {
    font-size: var(--kc-card-title-size, 1rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ov-chevron {
    --mdc-icon-size: 20px;
    color: var(--secondary-text-color);
    flex-shrink: 0;
    transition: transform 0.15s ease, color 0.15s ease;
  }

  .ov-head-btn:hover .ov-chevron {
    color: var(--primary-color, #03a9f4);
    transform: translateX(2px);
  }

  .ov-context-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .ov-phase-pill,
  .ov-mode-pill {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    max-width: 100%;
    min-width: 0;
  }

  .ov-phase-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ov-phase-color, #10b981);
    flex-shrink: 0;
  }

  .ov-phase-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ov-phase-day {
    color: var(--secondary-text-color);
    font-weight: 600;
    flex-shrink: 0;
  }

  .ov-mode-pill {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .ov-mode-pill.mode-autopilot ha-icon {
    color: #009688;
  }

  .ov-mode-pill.mode-advisor ha-icon {
    color: #00acc1;
  }

  .ov-mode-pill.mode-standby ha-icon {
    color: var(--secondary-text-color);
  }

  /* ── Tier 1: Compact Active Alert Strip (0px when healthy) ─────────────── */
  .ov-alert-wrap {
    display: flex;
    align-items: stretch;
    gap: 6px;
    border-radius: var(--kc-radius-s);
    border: 1px solid color-mix(in srgb, var(--ov-alert-color) 40%, transparent);
    background: color-mix(in srgb, var(--ov-alert-color) 11%, transparent);
    padding: 7px 9px;
  }

  .ov-alert-wrap.sev-error {
    --ov-alert-color: var(--error-color, #e53935);
  }

  .ov-alert-wrap.sev-warning {
    --ov-alert-color: var(--warning-color, #f59e0b);
  }

  .ov-alert-wrap.sev-info {
    --ov-alert-color: var(--info-color, #039be5);
  }

  .ov-alert-main {
    appearance: none;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
  }

  .ov-alert-icon {
    --mdc-icon-size: 17px;
    color: var(--ov-alert-color);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .ov-alert-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .ov-alert-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .ov-alert-detail {
    font-size: var(--kc-font-xs);
    line-height: 1.32;
    color: var(--secondary-text-color);
    overflow-wrap: anywhere;
  }

  .ov-alert-affordance {
    --mdc-icon-size: 14px;
    color: var(--secondary-text-color);
    opacity: 0.65;
    flex-shrink: 0;
    margin-top: 2px;
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  .ov-alert-main:hover .ov-alert-affordance {
    opacity: 1;
    color: var(--primary-color, #03a9f4);
  }

  .ov-alert-more {
    appearance: none;
    align-self: center;
    flex-shrink: 0;
    padding: 3px 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--ov-alert-color) 46%, transparent);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    white-space: nowrap;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .ov-alert-more:hover {
    border-color: var(--ov-alert-color);
    background: color-mix(in srgb, var(--ov-alert-color) 14%, var(--kc-surface-card));
  }

  /* ── Tier 2: Compact Controller Status Row + Override Chips ────────────── */
  .ov-status-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .ov-status-btn {
    appearance: none;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 2px 6px 2px 0;
    margin: -2px 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .ov-status-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .ov-status-btn:disabled {
    cursor: default;
  }

  .ov-status-icon {
    flex: 0 0 32px;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--kc-state-accent, var(--kc-status-accent));
    background: color-mix(
      in srgb,
      var(--kc-state-accent, var(--kc-status-accent)) 16%,
      transparent
    );
    --mdc-icon-size: 19px;
  }

  .ov-status-text {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 32px;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .ov-status-title {
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: 1.28;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .ov-status-reason {
    font-size: var(--kc-font-xs);
    line-height: 1.32;
    color: var(--secondary-text-color);
    overflow-wrap: anywhere;
  }

  .ov-prio {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin-top: 3px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
  }

  .ov-prio-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--ov-prio-accent, var(--secondary-text-color));
  }

  .ov-prio.prio-p0 {
    --ov-prio-accent: var(--error-color, #e53935);
    font-weight: 700;
    background: color-mix(in srgb, var(--ov-prio-accent) 12%, transparent);
    border-color: color-mix(in srgb, var(--ov-prio-accent) 42%, transparent);
  }

  .ov-prio.prio-p1 {
    --ov-prio-accent: #f4511e;
    font-weight: 700;
    background: color-mix(in srgb, var(--ov-prio-accent) 12%, transparent);
    border-color: color-mix(in srgb, var(--ov-prio-accent) 42%, transparent);
  }

  .ov-prio.prio-p2 {
    --ov-prio-accent: var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--ov-prio-accent) 11%, transparent);
    border-color: color-mix(in srgb, var(--ov-prio-accent) 38%, transparent);
  }

  .ov-prio.prio-p3 {
    --ov-prio-accent: #10b981;
  }

  .ov-prio.prio-p4 {
    --ov-prio-accent: #5c6bc0;
  }

  .ov-prio kc-tooltip,
  .ov-chip kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }

  .ov-override-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .ov-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    background: color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 11%, transparent);
    border: 1px solid color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 36%, transparent);
    --mdc-icon-size: 14px;
    max-width: 100%;
  }

  .ov-chip ha-icon {
    color: var(--ov-chip-accent, var(--warning-color, #f59e0b));
    flex-shrink: 0;
  }

  .ov-chip.kind-manual_hold {
    --ov-chip-accent: #fb8c00;
  }

  .ov-chip.kind-inspection_light {
    --ov-chip-accent: var(--info-color, #039be5);
  }

  button.ov-chip {
    appearance: none;
    font-family: inherit;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  button.ov-chip:hover {
    background: color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 18%, transparent);
    border-color: color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 54%, transparent);
  }

  /* ── Tier 3: Target-Band Colored Climate KPI Grid ──────────────────────── */
  .ov-kpi-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 7px;
  }

  .ov-kpi {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    padding: 8px 9px 7px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .ov-kpi:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
  }

  .ov-kpi:disabled {
    cursor: default;
  }

  .ov-kpi.is-below {
    background: color-mix(in srgb, var(--info-color, #039be5) 10%, transparent);
    border-color: color-mix(in srgb, var(--info-color, #039be5) 40%, transparent);
  }

  .ov-kpi.is-above {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 11%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 44%, transparent);
  }

  .ov-kpi.is-above_ceiling {
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 48%, transparent);
  }

  .ov-kpi-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-width: 0;
  }

  .ov-kpi-label {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    color: var(--secondary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ov-kpi-status-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .ov-kpi-status-icon.is-in_range {
    color: #10b981;
  }

  .ov-kpi-status-icon.is-below {
    color: var(--info-color, #039be5);
  }

  .ov-kpi-status-icon.is-above {
    color: var(--warning-color, #f59e0b);
  }

  .ov-kpi-status-icon.is-above_ceiling {
    color: var(--error-color, #e53935);
  }

  .ov-kpi-status-icon.is-unavailable {
    color: var(--secondary-text-color);
  }

  .ov-kpi-val {
    font-size: 0.96rem;
    font-weight: 700;
    line-height: 1.25;
    color: var(--primary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ov-kpi.is-unavailable .ov-kpi-val {
    color: var(--secondary-text-color);
    font-weight: 500;
  }

  .ov-kpi-target {
    font-size: var(--kc-font-xs);
    line-height: 1.2;
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ov-kpi.is-above_ceiling .ov-kpi-target {
    color: color-mix(in srgb, var(--error-color, #e53935) 75%, var(--primary-text-color));
    font-weight: 600;
  }

  /* ── Meta Footer (Light / Drying Equilibrium + Stability) ──────────────── */
  .ov-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding-top: 9px;
    border-top: 1px solid var(--kc-divider);
  }

  .ov-meta-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 4px;
    margin: -2px -4px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    --mdc-icon-size: 15px;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .ov-meta-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  .ov-meta-btn:disabled {
    cursor: default;
  }

  .ov-meta-light.is-on ha-icon {
    color: #f59e0b;
  }

  .ov-meta-light.is-dark ha-icon {
    color: #5c6bc0;
  }

  .ov-meta-light.is-unavail ha-icon {
    color: var(--warning-color, #f59e0b);
  }

  .ov-meta-drying.is-ready ha-icon {
    color: #10b981;
  }

  .ov-meta-drying.is-holding ha-icon {
    color: #8b5cf6;
  }

  .ov-meta-stability {
    margin-left: auto;
  }

  .ov-stab-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .ov-stab-dot.is-ok {
    background: #10b981;
  }

  .ov-stab-dot.is-warn {
    background: var(--warning-color, #f59e0b);
  }

  .ov-stab-dot.is-error {
    background: var(--error-color, #e53935);
  }

  .ov-stab-dot.is-muted {
    background: var(--secondary-text-color);
  }

  /* ── Tier 4: Integrated Compact Camera Snapshot Preview ────────────────── */
  .ov-camera-btn {
    appearance: none;
    position: relative;
    display: block;
    width: 100%;
    height: 124px;
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    overflow: hidden;
    cursor: pointer;
    transition: border-color 0.15s ease;
  }

  .ov-camera-btn:hover {
    border-color: var(--primary-color, #03a9f4);
  }

  .ov-camera-img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center;
    transition: transform 0.25s ease;
  }

  .ov-camera-btn:hover .ov-camera-img {
    transform: scale(1.02);
  }

  .ov-camera-badge {
    position: absolute;
    right: 8px;
    bottom: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: rgba(18, 22, 28, 0.66);
    color: #fff;
    --mdc-icon-size: 15px;
    pointer-events: none;
  }

  .ov-camera-unavail {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    min-height: 40px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px dashed var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    --mdc-icon-size: 16px;
    cursor: pointer;
    transition: border-color 0.15s ease, color 0.15s ease;
  }

  .ov-camera-unavail:hover {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }

  /* ── Narrow Container Polish (360px Mobile) ────────────────────────────── */
  @container (max-width: 360px) {
    ha-card {
      padding: 11px 11px 12px;
    }

    .ov-kpi-grid {
      gap: 6px;
    }

    .ov-kpi {
      padding: 7px 7px 6px;
    }

    .ov-kpi-val {
      font-size: 0.9rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ov-head-btn,
    .ov-chevron,
    .ov-alert-affordance,
    .ov-alert-more,
    .ov-status-btn,
    button.ov-chip,
    .ov-kpi,
    .ov-meta-btn,
    .ov-camera-btn,
    .ov-camera-img,
    .ov-camera-unavail {
      transition: none;
    }

    .ov-head-btn:hover .ov-chevron,
    .ov-camera-btn:hover .ov-camera-img {
      transform: none;
    }
  }
`;
