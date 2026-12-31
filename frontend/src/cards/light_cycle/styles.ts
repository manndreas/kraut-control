/**
 * Material 3 styles for `custom:kraut-control-light-cycle-card`.
 *
 * Implements a borderless tonal 4-tier visual hierarchy:
 * 0. Optional shared header (`KC_CARD_CHROME_STYLES`) with 36px tinted icon badge & `<h2>`
 * 1. Top active alerts / overrides banner stack (P0/P1, schedule mismatch, purge)
 * 2. Primary schedule phase + DST-safe countdown row paired with inline borderless tonal
 *    Lamp, Photoperiod/Autoflower, and Flowering-Guard pills above the 24h bar
 * 3. Fixed-height 24h photoperiod timeline with device-pixel-snapped halo marker,
 *    dedicated recessed sub-tracks for purge & quiet hours, pixel-aligned axis ticks,
 *    and interactive hover/touch/keyboard scrubbing tooltip
 * 4. Compact borderless legend with drill-down & agronomic tooltips
 */

import { css } from "lit";

export const LIGHT_CYCLE_STYLES = css`
  /* ── Header Badges (paired with shared KC_CARD_CHROME_STYLES) ─────────── */
  .lc-phase-badge {
    color: var(--primary-text-color);
  }

  /* ── Tier 2: Primary Status, Countdown & Inline Pills Row ───────────────── */
  .lc-status-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-wrap: nowrap;
    gap: 3px 12px;
    margin-bottom: 10px;
    font-size: var(--kc-font-l, 1rem);
    line-height: var(--kc-lh-tight);
  }
  .lc-phase-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    font-size: var(--kc-font-l, 1rem);
    font-weight: 600;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }
  .lc-phase-pill kc-tooltip {
    flex-shrink: 0;
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }
  .lc-phase-pill ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    line-height: 1;
    --mdc-icon-size: 20px;
    flex-shrink: 0;
  }
  .lc-phase-pill.is-day ha-icon {
    color: var(--kc-warn-accent);
  }
  .lc-phase-pill.is-dark ha-icon {
    color: color-mix(in srgb, #5c6bc0 76%, var(--primary-text-color, #212121));
  }
  .lc-countdown {
    min-width: 0;
    max-width: 100%;
    color: var(--kc-subtle-muted);
    font-variant-numeric: tabular-nums;
    font-size: var(--kc-font-s, 0.8125rem);
    line-height: 1.35;
    overflow-wrap: break-word;
  }
  .lc-countdown strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }

  /* ── Inline Live Lamp & Photoperiod Pills (above the 24h bar) ───────────── */
  .lc-live-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
  }
  .lc-chip {
    padding-inline: 10px;
    color: var(--primary-text-color);
    font-family: inherit;
  }
  .lc-chip ha-icon {
    --mdc-icon-size: 15px;
    color: var(--kc-subtle-muted);
  }
  .lc-chip ha-icon.kc-drill-icon {
    --mdc-icon-size: 12px;
    color: var(--kc-subtle-muted);
    margin-inline-start: 1px;
  }
  button.lc-chip:hover:not(:disabled) ha-icon.kc-drill-icon,
  button.lc-chip:focus-visible ha-icon.kc-drill-icon {
    color: var(--kc-primary-accent);
  }
  .lc-chip.is-genetics {
    background: var(--kc-tint-ok);
    color: var(--primary-text-color);
  }
  .lc-chip.is-genetics ha-icon {
    --mdc-icon-size: 14px;
    color: var(--kc-ok-accent);
  }
  .lc-chip.is-genetics.is-auto {
    background: color-mix(in srgb, var(--kc-accent-violet, #8b5cf6) 14%, var(--kc-surface-card, #fff));
  }
  .lc-chip.is-genetics.is-auto ha-icon {
    color: color-mix(in srgb, var(--kc-accent-violet, #8b5cf6) 74%, var(--primary-text-color, #212121));
  }
  .lc-chip.is-guard {
    background: color-mix(in srgb, #5c6bc0 14%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
    padding-inline: 10px 5px;
  }
  .lc-chip.is-guard ha-icon {
    color: color-mix(in srgb, #5c6bc0 72%, var(--primary-text-color, #212121));
  }
  .lc-chip.is-lamp {
    min-width: 96px;
    color: var(--primary-text-color);
  }
  .lc-chip.is-lamp.is-on {
    background: var(--kc-tint-warn);
  }
  button.lc-chip.is-lamp.is-on:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, var(--kc-surface-card, #fff));
  }
  .lc-chip.is-lamp.is-on ha-icon:first-child {
    color: var(--kc-warn-accent);
  }

  /* ── Tier 3: Interactive 24h Timeline ───────────────────────────────────── */
  /* Timeline markers use physical left/translateX so they stay aligned with the 00:00-24:00 SVG and x-axis in RTL. */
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
    height: 20px;
    margin-bottom: 6px;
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
    transition: color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  /* Recede via subtle-muted ink instead of opacity < 1 so dimmed text still clears >= 4.5:1 AA while scrubbing. */
  .lc-now-lbl.is-dimmed {
    color: var(--kc-subtle-muted);
  }
  .lc-scrub-tip {
    position: absolute;
    left: calc(var(--lc-scrub-x, 50%) + var(--lc-scrub-shift, 0px));
    bottom: 0;
    z-index: 15;
    gap: 5px;
    background: var(--kc-surface-card);
    border: 1px solid var(--kc-control-border);
    box-shadow: var(--kc-shadow-popover);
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
    /* Keep natural line-box descender room so overflow: hidden never clips g/p/y. */
    text-box: normal;
  }

  .lc-bar-stage {
    position: relative;
    width: 100%;
    padding: 0;
    cursor: crosshair;
    touch-action: pan-y;
    border-radius: var(--kc-radius-s);
  }
  .lc-bar-stage:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 3px;
  }
  .lc-svg-wrap {
    position: relative;
    width: 100%;
    height: 28px;
    border-radius: var(--kc-radius-s);
    overflow: hidden;
  }
  svg.lc-svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  /* Device-pixel-snapped 4px halo housing a centered 2px line: symmetric at DPR 1/2/3. */
  .lc-now-cursor,
  .lc-scrub-cursor {
    position: absolute;
    width: 4px;
    box-sizing: border-box;
    transform: translateX(-50%);
    background: var(--kc-surface-card);
    border-radius: 2px;
    pointer-events: none;
  }
  .lc-now-cursor {
    top: -4px;
    bottom: -4px;
    z-index: 4;
  }
  .lc-scrub-cursor {
    top: -2px;
    bottom: -2px;
    z-index: 5;
  }
  .lc-now-cursor::after,
  .lc-scrub-cursor::after {
    content: "";
    position: absolute;
    top: 1px;
    bottom: 1px;
    left: 1px;
    width: 2px;
    border-radius: 1px;
  }
  .lc-now-cursor::after {
    background: var(--primary-text-color, #212121);
  }
  .lc-now-cursor::before {
    content: "";
    position: absolute;
    top: -3px;
    left: -2px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--kc-primary-accent);
    border: 1px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
    box-sizing: border-box;
    z-index: 1;
  }
  .lc-scrub-cursor::after {
    /* Deepen primary ink toward text so the 2px line clears >= 3:1 over both its halo and lit amber segments. */
    background: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 48%,
      var(--primary-text-color, #212121)
    );
  }

  /* Dedicated Recessed Sub-Tracks for Purge & Quiet Hours (no mobile collapse, no ramp overlap) */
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
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    overflow: hidden;
  }
  .lc-subseg {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: var(--kc-radius-pill);
    min-width: 4px;
  }
  .lc-subseg.is-purge {
    background: color-mix(in srgb, #00acc1 68%, var(--primary-text-color, #212121));
  }
  .lc-subseg.is-purge.is-active {
    background: color-mix(in srgb, #00bcd4 65%, var(--primary-text-color, #212121));
    box-shadow: 0 0 6px color-mix(in srgb, #00bcd4 65%, transparent);
  }
  .lc-subseg.is-quiet {
    background: color-mix(in srgb, #9575cd 76%, var(--primary-text-color, #212121));
  }

  /* ── Tier 4: Compact Borderless Timeline Legend ─────────────────────────── */
  .lc-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-top: 8px;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    line-height: 1.35;
    font-variant-numeric: tabular-nums;
  }
  .lc-legend-item {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    min-height: 24px;
    gap: 5px;
    font-weight: 500;
  }
  .lc-legend-item kc-tooltip {
    flex-shrink: 0;
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }
  .lc-legend-btn + kc-tooltip {
    --kc-tip-gap: 2px;
  }
  .lc-legend-item.is-active-purge {
    color: var(--primary-text-color);
  }
  .lc-legend-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    max-width: 100%;
    min-height: 24px;
    padding-block: 3px;
    padding-inline: 6px;
    margin-block: -3px;
    margin-inline: -6px 0;
    border: none;
    border-radius: var(--kc-radius-pill);
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: 500;
    text-align: start;
    cursor: pointer;
    transition:
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .lc-legend-btn:hover:not(:disabled) {
    color: var(--primary-text-color);
    background: var(--kc-state-hover);
  }
  .lc-legend-btn .kc-drill-icon {
    --mdc-icon-size: 11px;
    color: var(--kc-subtle-muted);
  }
  .lc-legend-btn:hover:not(:disabled) .kc-drill-icon,
  .lc-legend-btn:focus-visible .kc-drill-icon {
    color: var(--kc-primary-accent);
  }
  .lc-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
    flex-shrink: 0;
  }
  .lc-dot.is-lit {
    background: color-mix(in srgb, var(--kc-accent-amber, #f59e0b) 68%, var(--primary-text-color, #212121));
  }
  .lc-dot.is-purge {
    background: color-mix(in srgb, #00acc1 72%, var(--primary-text-color, #212121));
  }
  .lc-dot.is-quiet {
    background: color-mix(in srgb, #9575cd 76%, var(--primary-text-color, #212121));
  }
  .lc-dot.is-ramp {
    width: 12px;
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(90deg, #312e81 0%, #ea580c 50%, #fbbf24 100%);
    box-shadow: inset 0 0 0 1px
      color-mix(in srgb, var(--primary-text-color, #212121) 18%, transparent);
  }

  /* ── Gradual Lights-On Shift Banner ───────────────────────────────────── */
  .lc-shift-banner {
    margin-bottom: 8px;
    flex-wrap: wrap;
    gap: 6px 10px;
  }
  .lc-shift-body {
    flex: 1 1 180px;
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
    border-radius: var(--kc-radius-s);
  }
  .lc-skel-track {
    height: 18px;
    width: 24%;
    margin-inline: auto;
  }
  .lc-skel-chips {
    display: flex;
    gap: 6px;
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
      gap: 3px;
    }
    .lc-countdown {
      /* Align stacked subtitle flush beneath the phase title text (20px icon + 6px gap). */
      padding-inline-start: 26px;
      box-sizing: border-box;
    }
  }

  @media (forced-colors: active) {
    .lc-svg-wrap,
    .lc-subtrack,
    .lc-scrub-tip {
      border: 1px solid CanvasText;
    }

    .lc-now-cursor,
    .lc-scrub-cursor {
      background: Canvas;
      border: 1px solid CanvasText;
    }

    .lc-now-cursor::after,
    .lc-scrub-cursor::after {
      background: Highlight;
    }

    .lc-now-cursor::before {
      background: Highlight;
      border-color: Canvas;
      box-shadow: none;
    }

    .lc-subseg {
      background: Highlight;
    }

    .lc-dot {
      border: 1px solid CanvasText;
    }

    .lc-legend-btn {
      border: 1px solid ButtonBorder;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .lc-now-lbl,
    .lc-legend-btn {
      transition: none;
    }
  }
`;
