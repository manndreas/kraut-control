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
  :host {
    /* Define container on :host so @container queries can adjust ha-card padding itself. */
    container-type: inline-size;
  }

  ha-card {
    container-type: normal;
    padding: 12px 14px 13px;
    --kc-accent-inset: 10px;
    /* Theme-adaptive WCAG 2.1 AA tokens: darken accents on light cards, brighten on dark cards. */
    --ov-text-secondary: color-mix(in srgb, var(--secondary-text-color) 72%, var(--primary-text-color));
    --ov-surface-kpi: color-mix(in srgb, var(--kc-surface-subtle) 48%, var(--kc-surface-card));
    --ov-accent-ok: color-mix(in srgb, #10b981 72%, var(--primary-text-color));
    --ov-accent-info: color-mix(in srgb, var(--info-color, #039be5) 78%, var(--primary-text-color));
    --ov-accent-warn: color-mix(in srgb, var(--warning-color, #ffa600) 62%, var(--primary-text-color));
    --ov-accent-error: color-mix(in srgb, var(--error-color, #db4437) 85%, var(--primary-text-color));
  }

  .ov-stack {
    --kc-stack-gap: 10px;
  }

  /* ── Tier 0: Unified Clickable Growbox Header + Read-Only Context Pills ── */
  .ov-head-block {
    padding-bottom: 10px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .ov-head-btn {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: calc(100% + 8px);
    min-height: 44px;
    padding: 4px;
    margin: -4px -4px -3px -4px;
    border: none;
    border-radius: var(--kc-radius-m);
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

  .ov-head-main {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .ov-head-title-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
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
    color: var(--ov-text-secondary);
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
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--kc-divider) 65%, transparent);
    background: var(--ov-surface-kpi);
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
    color: var(--ov-text-secondary);
    font-weight: 600;
    flex-shrink: 0;
  }

  .ov-mode-pill {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .ov-mode-pill.mode-autopilot ha-icon {
    color: color-mix(in srgb, #009688 78%, var(--primary-text-color));
  }

  .ov-mode-pill.mode-advisor ha-icon {
    color: color-mix(in srgb, #00acc1 78%, var(--primary-text-color));
  }

  .ov-mode-pill.mode-standby ha-icon {
    color: var(--ov-text-secondary);
  }

  /* ── Tier 1: Compact Expandable Alert Strip (builds on KC_ALERT_STYLES .kc-alert-stack / .kc-alert-row) ── */
  .ov-alert-wrap {
    display: flex;
    align-items: stretch;
    gap: 6px;
    padding: 7px 9px;
  }

  .ov-alert-wrap:has(.ov-alert-main:hover) {
    background: color-mix(in srgb, var(--kc-alert-color) 17%, transparent);
    border-color: color-mix(in srgb, var(--kc-alert-color) 54%, transparent);
  }

  .ov-alert-wrap.sev-error {
    --kc-alert-icon-color: var(--ov-accent-error);
  }

  .ov-alert-wrap.sev-warning {
    --kc-alert-icon-color: var(--ov-accent-warn);
  }

  .ov-alert-wrap.sev-info {
    --kc-alert-icon-color: var(--ov-accent-info);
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

  .ov-alert-detail {
    line-height: 1.32;
    color: var(--ov-text-secondary);
  }

  .ov-alert-affordance {
    color: var(--ov-text-secondary);
    opacity: 0.72;
  }

  .ov-alert-main:hover .ov-alert-affordance {
    opacity: 1;
    color: var(--primary-color, #03a9f4);
  }

  .ov-alert-more {
    appearance: none;
    align-self: center;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 28px;
    padding: 4px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--kc-alert-color) 46%, transparent);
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

  .ov-alert-more.has-error {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 56%, transparent);
  }

  .ov-alert-more:hover {
    border-color: var(--kc-alert-color);
    background: color-mix(in srgb, var(--kc-alert-color) 14%, var(--kc-surface-card));
  }

  /* ── Tier 2: Compact Controller Status Row + Override Chips ────────────── */
  .ov-status-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .ov-status-row.is-single-line {
    align-items: center;
  }

  .ov-status-row.is-single-line .ov-prio {
    margin-top: 0;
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
    color: color-mix(
      in srgb,
      var(--kc-state-accent, var(--kc-status-accent)) 78%,
      var(--primary-text-color)
    );
    background: color-mix(
      in srgb,
      var(--kc-state-accent, var(--kc-status-accent)) 16%,
      transparent
    );
    --mdc-icon-size: 19px;
  }

  /* Amber warning icon needs a stronger primary-text mix (62%) to stay >= 3.0:1 in Light Mode. */
  ha-card.state-tone-amber .ov-status-icon {
    color: var(--ov-accent-warn);
  }

  .ov-status-text {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 32px;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .ov-status-title-line {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    max-width: 100%;
  }

  .ov-status-title {
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: 1.28;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .ov-drill-icon {
    --mdc-icon-size: 11px;
    color: var(--ov-text-secondary);
    opacity: 0.55;
  }

  .ov-status-btn:hover:not(:disabled) .ov-drill-icon,
  .ov-meta-btn:hover:not(:disabled) .ov-drill-icon,
  button.ov-chip:hover .ov-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  .ov-status-reason {
    font-size: var(--kc-font-xs);
    line-height: 1.32;
    color: var(--ov-text-secondary);
    overflow-wrap: anywhere;
  }

  /* Priority badge builds on KC_PRIO_BADGE_STYLES (.kc-prio, .kc-prio-dot) */
  .ov-prio {
    flex: 0 0 auto;
    margin-top: 3px;
    letter-spacing: normal;
  }

  .ov-override-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .ov-chip {
    min-height: 26px;
    padding: 3px 9px;
    background: color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 10%, transparent);
    border-color: color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 28%, transparent);
  }

  .ov-chip ha-icon:not(.ov-drill-icon) {
    color: color-mix(
      in srgb,
      var(--ov-chip-accent, var(--warning-color, #f59e0b)) 66%,
      var(--primary-text-color)
    );
  }

  .ov-chip.kind-manual_hold {
    --ov-chip-accent: #fb8c00;
  }

  .ov-chip.kind-inspection_light,
  .ov-chip.kind-climate_conflict,
  .ov-chip.kind-limited_info,
  .ov-chip.kind-action_hint_info {
    --ov-chip-accent: var(--info-color, #039be5);
  }

  .ov-chip.kind-limited_warning,
  .ov-chip.kind-action_hint_warning {
    --ov-chip-accent: var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--ov-chip-accent) 14%, transparent);
    border-color: color-mix(in srgb, var(--ov-chip-accent) 44%, transparent);
  }

  .ov-hint-more {
    font-size: 0.7rem;
    font-weight: 600;
    padding: 0 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ov-chip-accent, var(--info-color, #039be5)) 18%, transparent);
    color: var(--primary-text-color);
  }

  button.ov-chip {
    min-height: 28px;
    padding: 4px 10px;
    border-color: color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 42%, transparent);
  }

  button.ov-chip:hover {
    background: color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 18%, transparent);
    border-color: color-mix(in srgb, var(--ov-chip-accent, var(--warning-color, #f59e0b)) 58%, transparent);
  }

  /* ── Tier 3: Target-Band Colored Climate KPI Grid (builds on KC_KPI_TILE_STYLES) ── */
  .ov-kpi-grid {
    --kc-kpi-cols: 3;
    --kc-kpi-gap: 7px;
  }

  .ov-kpi {
    --kc-kpi-bg: var(--ov-surface-kpi);
    padding: 8px 9px 7px;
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
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 48%, transparent);
  }

  .ov-kpi-top {
    gap: 4px;
  }

  .ov-kpi-label {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    color: var(--ov-text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ov-kpi-status-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
  }

  .ov-kpi-status-icon.is-in_range {
    color: var(--ov-accent-ok);
  }

  .ov-kpi-status-icon.is-below {
    color: var(--ov-accent-info);
  }

  .ov-kpi-status-icon.is-above {
    color: var(--ov-accent-warn);
  }

  .ov-kpi-status-icon.is-above_ceiling {
    color: var(--ov-accent-error);
  }

  .ov-kpi-status-icon.is-unavailable {
    color: var(--ov-text-secondary);
  }

  .ov-kpi-val {
    font-size: 0.96rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ov-kpi.is-unavailable .ov-kpi-val {
    color: var(--ov-text-secondary);
    font-weight: 500;
  }

  .ov-kpi-target {
    font-size: var(--kc-font-xs);
    line-height: 1.2;
    color: var(--ov-text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ov-kpi.is-above_ceiling .ov-kpi-target {
    color: color-mix(in srgb, var(--error-color, #db4437) 68%, var(--primary-text-color));
    font-weight: 600;
  }

  /* ── Meta Footer (Light / Drying / Curing + Stability) ─────────────────── */
  .ov-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    row-gap: 10px;
    column-gap: 8px;
    flex-wrap: wrap;
    padding-top: 9px;
    border-top: 1px solid var(--kc-divider);
  }

  .ov-meta-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    padding: 4px 6px;
    margin: -2px -6px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--ov-text-secondary);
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

  .ov-meta-light.is-on ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-warn);
  }

  .ov-meta-light.is-off ha-icon:not(.ov-drill-icon) {
    color: var(--ov-text-secondary);
  }

  .ov-meta-light.is-dark ha-icon:not(.ov-drill-icon) {
    color: color-mix(in srgb, #5c6bc0 82%, var(--primary-text-color));
  }

  .ov-meta-light.is-unavail ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-warn);
  }

  .ov-meta-drying.is-ready ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-ok);
  }

  .ov-meta-drying.is-holding ha-icon:not(.ov-drill-icon) {
    color: color-mix(in srgb, #8b5cf6 82%, var(--primary-text-color));
  }

  .ov-meta-curing.is-burp ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-warn);
  }

  .ov-meta-curing.is-ok ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-ok);
  }

  .ov-meta-curing.is-unavail ha-icon:not(.ov-drill-icon) {
    color: var(--ov-text-secondary);
  }

  .ov-meta-stability {
    margin-left: auto;
  }

  .ov-stab-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .ov-stab-icon.is-ok {
    color: var(--ov-accent-ok);
  }

  .ov-stab-icon.is-warn {
    color: var(--ov-accent-warn);
  }

  .ov-stab-icon.is-error {
    color: var(--ov-accent-error);
  }

  .ov-stab-icon.is-muted {
    color: var(--ov-text-secondary);
  }

  /* ── Tier 4: Integrated Responsive Camera Snapshot Preview ─────────────── */
  .ov-camera-btn {
    appearance: none;
    position: relative;
    display: block;
    width: 100%;
    height: clamp(128px, 38cqi, 180px);
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--ov-surface-kpi);
    overflow: hidden;
    cursor: pointer;
    transition: border-color 0.15s ease;
  }

  .ov-camera-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
  }

  .ov-camera-btn:disabled {
    cursor: default;
  }

  .ov-camera-img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center;
    transition: transform 0.25s ease;
  }

  .ov-camera-img.is-dark-snapshot {
    filter: brightness(0.72);
  }

  .ov-camera-btn:hover:not(:disabled) .ov-camera-img {
    transform: scale(1.02);
  }

  .ov-camera-pill {
    position: absolute;
    left: 8px;
    bottom: 8px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border-radius: var(--kc-radius-pill);
    background: rgba(18, 22, 28, 0.72);
    color: #fff;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    --mdc-icon-size: 13px;
    pointer-events: none;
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
    background: rgba(18, 22, 28, 0.72);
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
    min-height: 52px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px dashed var(--kc-divider);
    background: var(--ov-surface-kpi);
    color: var(--ov-text-secondary);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    --mdc-icon-size: 16px;
    cursor: pointer;
    transition: border-color 0.15s ease, color 0.15s ease;
  }

  .ov-camera-unavail:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }

  .ov-camera-unavail:disabled {
    cursor: default;
  }

  .ov-camera-dark-placeholder ha-icon {
    color: var(--ov-accent-info);
    flex-shrink: 0;
  }

  /* ── Narrow Container Polish (1-col HA Sections & 360px Mobile) ────────── */
  /* Prioritize the hard ceiling (max 52%) over the normal target band when narrow tiles would clip it. */
  @container (max-width: 420px) {
    .ov-kpi-ceil-band,
    .ov-kpi-ceil-sep {
      display: none;
    }
  }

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

    /* Value line above already carries °C / % / kPa; omit duplicate unit to avoid ellipsis. */
    .ov-kpi-target-unit {
      display: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ov-head-btn,
    .ov-chevron,
    .ov-alert-more,
    .ov-status-btn,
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
