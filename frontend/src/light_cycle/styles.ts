/**
 * Styles for `custom:kraut-control-light-cycle-card`.
 *
 * Implements a 4-tier visual hierarchy:
 * 1. Top active alerts / overrides banner stack (P0/P1, schedule mismatch, purge)
 * 2. Primary schedule phase + DST-safe countdown row
 * 3. Fixed-height 24h photoperiod timeline with high-contrast halo marker,
 *    dedicated sub-tracks for purge & quiet hours, pixel-aligned axis ticks,
 *    and interactive hover/touch/keyboard scrubbing tooltip
 * 4. Compact live telemetry row (clickable HA more-info) + lightweight legend
 */

import { css } from "lit";

export const LIGHT_CYCLE_STYLES = css`
  ha-card {
    position: relative;
    /* Keep visible so <kc-tooltip> popovers are never clipped by card bounds. */
    overflow: visible;
    padding: 14px 16px 13px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }

  /* ── Header ─────────────────────────────────────────────────────────────── */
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
    gap: 7px;
    color: var(--primary-text-color);
  }
  .lc-title ha-icon {
    --mdc-icon-size: 20px;
    color: var(--primary-color, #03a9f4);
  }
  .lc-header-badges {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .lc-tent-badge,
  .lc-phase-badge {
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    border: 1px solid var(--kc-divider);
    line-height: 1.3;
  }
  .lc-phase-badge {
    color: var(--primary-text-color);
  }
  .lc-genetics-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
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
    color: #059669;
  }
  .lc-genetics-badge.is-auto ha-icon,
  .lc-chip.is-genetics.is-auto ha-icon {
    color: #7c3aed;
  }

  /* ── Tier 1: Top Active Alerts / Overrides Stack ────────────────────────── */
  .lc-alerts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 10px;
  }
  .lc-alert-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border-radius: var(--kc-radius-s, 6px);
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.35;
    border: 1px solid var(--kc-divider);
    border-left-width: 3px;
    color: var(--primary-text-color);
  }
  .lc-alert-banner ha-icon {
    --mdc-icon-size: 17px;
    flex-shrink: 0;
  }
  .lc-alert-banner.is-danger {
    background: color-mix(in srgb, var(--error-color, #e53935) 13%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
    border-left-color: var(--error-color, #e53935);
    color: var(--primary-text-color);
  }
  .lc-alert-banner.is-danger ha-icon {
    color: var(--error-color, #e53935);
  }
  .lc-alert-banner.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 13%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 42%, transparent);
    border-left-color: var(--warning-color, #f59e0b);
  }
  .lc-alert-banner.is-warn ha-icon {
    color: color-mix(in srgb, var(--warning-color, #d97706) 80%, var(--primary-text-color));
  }
  .lc-alert-banner.is-info {
    background: color-mix(in srgb, #00acc1 12%, transparent);
    border-color: color-mix(in srgb, #00acc1 40%, transparent);
    border-left-color: #00acc1;
  }
  .lc-alert-banner.is-info ha-icon {
    color: #00acc1;
  }

  /* ── Tier 2: Primary Status & Countdown Row ─────────────────────────────── */
  .lc-status-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin-bottom: 8px;
    font-size: 0.95rem;
    line-height: var(--kc-lh-tight);
  }
  .lc-phase-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--primary-text-color);
  }
  .lc-phase-pill kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }
  .lc-phase-pill ha-icon {
    --mdc-icon-size: 18px;
    flex-shrink: 0;
  }
  .lc-phase-pill.is-day {
    color: color-mix(in srgb, #b45309 48%, var(--primary-text-color));
  }
  .lc-phase-pill.is-day ha-icon {
    color: #f59e0b;
  }
  .lc-phase-pill.is-dark {
    color: color-mix(in srgb, #5c6bc0 45%, var(--primary-text-color));
  }
  .lc-phase-pill.is-dark ha-icon {
    color: #5c6bc0;
  }
  .lc-countdown {
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    font-size: var(--kc-font-m);
  }
  .lc-countdown strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }

  /* ── Tier 3: Interactive 24h Timeline ───────────────────────────────────── */
  .lc-timeline {
    width: 100%;
    user-select: none;
  }
  .lc-now-track {
    position: relative;
    height: 22px;
    margin-bottom: 7px;
  }
  .lc-now-lbl {
    position: absolute;
    bottom: 1px;
    font-size: var(--kc-font-xs);
    font-weight: 700;
    line-height: 1.25;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    transform: translateX(-50%);
    transition: opacity 0.12s ease;
  }
  .lc-now-lbl.is-dimmed {
    opacity: 0.35;
  }
  .lc-scrub-tip {
    position: absolute;
    bottom: 0;
    z-index: 15;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    box-sizing: border-box;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--ha-card-background, var(--card-background-color, #1f242c));
    border: 1px solid var(--kc-border-strong);
    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.16);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transform: translateX(-50%);
    pointer-events: none;
  }
  .lc-scrub-tip.is-start {
    left: 0;
    transform: none;
  }
  .lc-scrub-tip.is-end {
    right: 0;
    transform: none;
  }
  .lc-scrub-tip strong {
    font-weight: 700;
  }

  .lc-bar-stage {
    position: relative;
    width: 100%;
    padding: 0;
    cursor: crosshair;
    touch-action: pan-y;
    border-radius: 7px;
  }
  .lc-bar-stage:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 3px;
  }
  .lc-svg-wrap {
    position: relative;
    width: 100%;
    height: 28px;
    border-radius: 7px;
    overflow: hidden;
    box-shadow: inset 0 0 0 1px var(--divider-color, rgba(127, 127, 127, 0.3));
  }
  svg.lc-svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  /* Crisp HTML/CSS Live Wall-Clock Cursor with High-Contrast Halo */
  .lc-now-cursor {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 2px;
    margin-left: -1px;
    background: var(--primary-text-color, #111);
    box-shadow: 0 0 0 1.5px var(--ha-card-background, var(--card-background-color, #fff));
    border-radius: 1px;
    pointer-events: none;
    z-index: 4;
  }
  .lc-now-cursor::before {
    content: "";
    position: absolute;
    top: -3px;
    left: 50%;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    transform: translateX(-50%);
    background: var(--primary-color, #03a9f4);
    border: 1.5px solid var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
    box-sizing: border-box;
  }
  .lc-scrub-cursor {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 2px;
    margin-left: -1px;
    background: var(--primary-color, #03a9f4);
    box-shadow: 0 0 0 1px var(--ha-card-background, var(--card-background-color, #fff));
    border-radius: 1px;
    pointer-events: none;
    z-index: 5;
  }

  /* Dedicated Sub-Tracks for Purge & Quiet Hours (no mobile collapse, no ramp overlap) */
  .lc-subtracks {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-top: 5px;
  }
  .lc-subtrack {
    position: relative;
    width: 100%;
    height: 5px;
    border-radius: 999px;
    background: var(--kc-surface-subtle);
    overflow: hidden;
  }
  .lc-subseg {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 999px;
    min-width: 4px;
  }
  .lc-subseg.is-purge {
    background: #00acc1;
  }
  .lc-subseg.is-purge.is-active {
    background: #00bcd4;
    box-shadow: 0 0 6px color-mix(in srgb, #00bcd4 65%, transparent);
  }
  .lc-subseg.is-quiet {
    background: #9575cd;
  }

  /* Pixel-Aligned Hour Ticks & Axis Labels */
  .lc-ticks-row {
    position: relative;
    width: 100%;
    height: 5px;
    margin-top: 3px;
  }
  .lc-tick {
    position: absolute;
    top: 0;
    width: 1px;
    height: 5px;
    background: var(--divider-color, rgba(127, 127, 127, 0.55));
  }
  .lc-tick.is-end {
    transform: translateX(-1px);
  }
  .lc-axis-row {
    position: relative;
    width: 100%;
    height: 16px;
    margin-top: 2px;
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .lc-axis-lbl {
    position: absolute;
    top: 0;
    white-space: nowrap;
  }
  .lc-axis-lbl.is-start {
    left: 0;
  }
  .lc-axis-lbl.is-mid {
    transform: translateX(-50%);
  }
  .lc-axis-lbl.is-end {
    right: 0;
  }

  /* ── Tier 4a: Live Telemetry & Identity Row ─────────────────────────────── */
  .lc-live-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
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
    font-family: inherit;
  }
  button.lc-chip {
    appearance: none;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  button.lc-chip:hover {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }
  .lc-chip ha-icon {
    --mdc-icon-size: 15px;
    color: var(--secondary-text-color);
  }
  .lc-chip .lc-open-hint {
    --mdc-icon-size: 12px;
    opacity: 0.55;
    margin-left: 1px;
  }
  button.lc-chip:hover .lc-open-hint {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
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
  .lc-chip.is-guard {
    background: color-mix(in srgb, #5c6bc0 12%, transparent);
    border-color: color-mix(in srgb, #5c6bc0 40%, transparent);
    color: var(--primary-text-color);
  }
  .lc-chip.is-guard ha-icon {
    color: #5c6bc0;
  }
  .lc-chip kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }
  .lc-chip.is-lamp {
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .lc-chip.is-lamp.is-on {
    background: color-mix(in srgb, #f59e0b 12%, transparent);
    border-color: color-mix(in srgb, #f59e0b 38%, transparent);
  }
  .lc-chip.is-lamp.is-on ha-icon:first-child {
    color: #f59e0b;
  }
  .lc-chip.is-lamp.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 14%, transparent);
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 48%, transparent);
  }
  .lc-chip.is-lamp.is-warn ha-icon:first-child {
    color: var(--warning-color, #f59e0b);
  }
  .lc-chip.is-lamp.is-danger {
    background: color-mix(in srgb, var(--error-color, #e53935) 14%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 50%, transparent);
  }
  .lc-chip.is-lamp.is-danger ha-icon:first-child {
    color: var(--error-color, #e53935);
  }

  /* ── Tier 4b: Lightweight Timeline Legend ───────────────────────────────── */
  .lc-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.35;
    font-variant-numeric: tabular-nums;
  }
  .lc-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-weight: 500;
  }
  .lc-legend-item kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }
  .lc-legend-item.is-active-purge {
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .lc-legend-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 1px 4px;
    margin: -1px -4px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: 500;
    cursor: pointer;
    transition: color 0.14s ease, background-color 0.14s ease;
  }
  .lc-legend-btn:hover {
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .lc-legend-btn .lc-open-hint {
    --mdc-icon-size: 11px;
    opacity: 0.5;
  }
  .lc-legend-btn:hover .lc-open-hint {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }
  .lc-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
    flex-shrink: 0;
  }
  .lc-dot.is-ramp {
    width: 12px;
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(90deg, #312e81 0%, #ea580c 50%, #fbbf24 100%);
  }

  /* ── Loading Skeleton, Empty & Error States ─────────────────────────────── */
  .lc-skeleton {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .lc-skel-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  .lc-skel-box {
    height: 16px;
    border-radius: 6px;
    background: var(--kc-surface-subtle);
    animation: lc-pulse 1.5s ease-in-out infinite;
  }
  .lc-skel-bar {
    height: 28px;
    width: 100%;
    border-radius: 7px;
    background: var(--kc-surface-subtle);
    animation: lc-pulse 1.5s ease-in-out infinite;
  }
  @keyframes lc-pulse {
    0%,
    100% {
      opacity: 0.55;
    }
    50% {
      opacity: 1;
    }
  }
  .lc-hint {
    font-size: var(--kc-font-m);
    color: var(--secondary-text-color);
  }
  .lc-error-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, transparent);
    border: 1px solid color-mix(in srgb, var(--error-color, #e53935) 40%, transparent);
    font-size: var(--kc-font-s);
    color: var(--primary-text-color);
  }
  .lc-error-msg {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .lc-error-msg ha-icon {
    --mdc-icon-size: 18px;
    color: var(--error-color, #e53935);
    flex-shrink: 0;
  }
  .lc-retry-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    min-height: 30px;
    border-radius: var(--kc-radius-s, 6px);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }
  .lc-retry-btn ha-icon {
    --mdc-icon-size: 14px;
  }
  .lc-retry-btn:hover {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-color, #03a9f4);
  }

  @media (prefers-reduced-motion: reduce) {
    .lc-skel-box,
    .lc-skel-bar {
      animation: none;
    }
    .lc-now-lbl,
    button.lc-chip,
    .lc-legend-btn {
      transition: none;
    }
  }
`;
