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
    padding: 14px 16px 13px;
  }

  /* ── Header Badges (paired with shared KC_CARD_CHROME_STYLES) ─────────── */
  .lc-phase-badge {
    color: var(--primary-text-color);
  }

  /* ── Tier 1: Top Active Alerts / Overrides Stack (builds on KC_ALERT_BANNER_STYLES) ── */

  /* ── Tier 2: Primary Status & Countdown Row ─────────────────────────────── */
  .lc-status-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: nowrap;
    gap: 4px 12px;
    margin-bottom: 8px;
    font-size: var(--kc-font-subhead, 0.9375rem);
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
  .lc-phase-pill.is-day ha-icon {
    color: var(--kc-warn-accent);
  }
  .lc-phase-pill.is-dark ha-icon {
    color: color-mix(in srgb, #5c6bc0 76%, var(--primary-text-color));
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
    --kc-x-tick-h: 5px;
    --kc-x-axis-gap: 2px;
  }
  .lc-timeline .kc-x-ticks {
    margin-top: 3px;
  }
  .lc-now-track {
    position: relative;
    height: 22px;
    margin-bottom: 9px;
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
    left: calc(var(--lc-scrub-x, 50%) + var(--lc-scrub-shift, 0px));
    bottom: 0;
    z-index: 15;
    gap: 5px;
    background: var(--ha-card-background, var(--card-background-color, #1f242c));
    border-color: var(--kc-border-strong);
    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.16);
    font-weight: 500;
    white-space: nowrap;
    transform: translateX(-50%);
    pointer-events: none;
  }
  .lc-scrub-tip strong {
    font-weight: 700;
    flex-shrink: 0;
  }
  .lc-scrub-tip-tags {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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

  /* Device-pixel-snapped 4px halo housing a centered 2px line: symmetric at DPR 1/2/3. */
  .lc-now-cursor {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 4px;
    box-sizing: border-box;
    transform: translateX(-50%);
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border-radius: 2px;
    pointer-events: none;
    z-index: 4;
  }
  .lc-now-cursor::after {
    content: "";
    position: absolute;
    top: 1px;
    bottom: 1px;
    left: 1px;
    width: 2px;
    background: var(--primary-text-color, #111);
    border-radius: 1px;
  }
  .lc-now-cursor::before {
    content: "";
    position: absolute;
    top: -3px;
    left: -2px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 76%, var(--primary-text-color));
    border: 1px solid var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
    box-sizing: border-box;
    z-index: 1;
  }
  .lc-scrub-cursor {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 4px;
    box-sizing: border-box;
    transform: translateX(-50%);
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border-radius: 2px;
    pointer-events: none;
    z-index: 5;
  }
  .lc-scrub-cursor::after {
    content: "";
    position: absolute;
    top: 1px;
    bottom: 1px;
    left: 1px;
    width: 2px;
    background: var(--primary-color, #03a9f4);
    border-radius: 1px;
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
    background: color-mix(in srgb, #00acc1 68%, var(--primary-text-color));
  }
  .lc-subseg.is-purge.is-active {
    background: color-mix(in srgb, #00bcd4 65%, var(--primary-text-color));
    box-shadow: 0 0 6px color-mix(in srgb, #00bcd4 65%, transparent);
  }
  .lc-subseg.is-quiet {
    background: #9575cd;
  }

  /* ── Tier 4a: Live Telemetry & Identity Row ─────────────────────────────── */
  .lc-live-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 6px;
    margin-top: 10px;
  }
  .lc-chip {
    padding-inline: 10px;
    color: var(--secondary-text-color);
    font-family: inherit;
  }
  .lc-chip.is-compact {
    padding-inline: 8px;
  }
  .lc-chip ha-icon {
    --mdc-icon-size: 15px;
    color: var(--secondary-text-color);
  }
  .lc-chip.is-compact ha-icon {
    --mdc-icon-size: 14px;
  }
  .lc-chip ha-icon.kc-drill-icon {
    --mdc-icon-size: 12px;
    color: var(--secondary-text-color);
    opacity: 0.55;
    margin-left: 1px;
  }
  button.lc-chip:hover ha-icon.kc-drill-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }
  .lc-chip.is-genetics {
    background: color-mix(in srgb, #10b981 12%, transparent);
    border-color: color-mix(in srgb, #10b981 36%, transparent);
    color: var(--primary-text-color);
  }
  .lc-chip.is-genetics ha-icon {
    --mdc-icon-size: 14px;
    color: color-mix(in srgb, #10b981 70%, var(--primary-text-color));
  }
  .lc-chip.is-genetics.is-auto {
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
    border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
  }
  .lc-chip.is-genetics.is-auto ha-icon {
    color: color-mix(in srgb, #8b5cf6 74%, var(--primary-text-color));
  }
  .lc-chip.is-guard {
    background: color-mix(in srgb, #5c6bc0 12%, transparent);
    border-color: color-mix(in srgb, #5c6bc0 40%, transparent);
    color: var(--primary-text-color);
  }
  .lc-chip.is-guard ha-icon {
    color: color-mix(in srgb, #5c6bc0 72%, var(--primary-text-color));
  }
  .lc-chip.is-lamp {
    min-width: 104px;
    color: var(--primary-text-color);
  }
  .lc-chip.is-lamp.is-on {
    background: color-mix(in srgb, #f59e0b 12%, transparent);
    border-color: color-mix(in srgb, #f59e0b 38%, transparent);
  }
  .lc-chip.is-lamp.is-on ha-icon:first-child {
    color: var(--kc-warn-accent);
  }

  /* ── Tier 4b: Lightweight Timeline Legend ───────────────────────────────── */
  .lc-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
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
    min-height: 24px;
    gap: 5px;
    font-weight: 500;
  }
  .lc-legend-item kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }
  .lc-legend-btn + kc-tooltip {
    /* Leave >= 9px gap so <kc-tooltip>'s -7px touch halo never overlaps the open-in-new button. */
    --kc-tip-gap: 4px;
  }
  .lc-legend-item.is-active-purge {
    color: var(--primary-text-color);
  }
  .lc-legend-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 24px;
    padding: 3px 6px;
    margin: -3px 0 -3px -6px;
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
  .lc-legend-btn .kc-drill-icon {
    --mdc-icon-size: 11px;
    opacity: 0.5;
  }
  .lc-legend-btn:hover .kc-drill-icon {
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
  .lc-dot.is-lit {
    background: color-mix(in srgb, #f59e0b 68%, var(--primary-text-color));
  }
  .lc-dot.is-purge {
    background: color-mix(in srgb, #00acc1 72%, var(--primary-text-color));
  }
  .lc-dot.is-quiet {
    background: #9575cd;
  }
  .lc-dot.is-ramp {
    width: 12px;
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(90deg, #312e81 0%, #ea580c 50%, #fbbf24 100%);
  }

  /* ── Gradual Lights-On Shift Banner ───────────────────────────────────── */
  .lc-shift-banner {
    margin-bottom: 8px;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
  }
  .lc-shift-body {
    flex: 1 1 180px;
    min-width: 0;
  }
  .lc-shift-cancel-btn {
    flex-shrink: 0;
    min-width: 112px;
    min-height: 28px;
  }
  .lc-shift-error,
  .lc-refresh-error {
    margin-bottom: 8px;
  }

  /* ── Loading Skeleton Geometry (matches loaded card height to avoid hydration CLS) ─ */
  .lc-skel-bar {
    height: 28px;
    width: 100%;
    border-radius: 7px;
  }
  .lc-skel-track {
    height: 18px;
    width: 24%;
    margin-inline: auto;
  }
  .lc-skel-chips {
    display: flex;
    gap: 6px;
    margin-top: 2px;
  }
  .lc-skel-chip {
    height: 26px;
    border-radius: var(--kc-radius-pill);
  }

  /* Stack status/countdown deterministically below 460px so <1h countdown ticks never wrap/unwrap rows. */
  @container (max-width: 460px) {
    .lc-status-row {
      flex-direction: column;
      align-items: flex-start;
      gap: 4px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .lc-now-lbl,
    .lc-legend-btn {
      transition: none;
    }
  }
`;
