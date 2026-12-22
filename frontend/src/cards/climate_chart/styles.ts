/**
 * Styles for `custom:kraut-control-climate-chart-card`.
 *
 * Implements a 4-tier Home Assistant-native visual hierarchy:
 * 0. Optional shared header (`KC_CARD_CHROME_STYLES`) with clickable phase badge
 * 1. Top active exception banner stack (sensor unavailable, RH mold/AKF ceiling breach)
 * 2. Interactive metric tabs (`Blatt-VPD` | `Temp` | `rF`) with shape+color status icons,
 *    horizontal target Bullet-Gauge with halo needle, observed window span, `KC_SEGMENTED_STYLES`
 *    range switcher (`6h` | `24h` | `7d`), and HA `more-info` drill-down button
 * 3. Fixed-height SVG trend chart with zero-CLS plot skeleton, pixel-aligned X/Y ticks,
 *    dual-halo live/hover markers, and 100% MDI crosshair tooltip
 * 4. Divider-separated complete legend with `<kc-tooltip>` agronomic explanations
 */

import { css } from "lit";

export const CLIMATE_CHART_STYLES = css`
  /* Prevent mobile scroll-anchoring jumps if transient content changes inside the card (UX-01). */
  ha-card {
    overflow-anchor: none;
  }

  /* ── Tier 0: Header Phase Badge (paired with KC_CARD_CHROME_STYLES) ─────── */
  .kc-card-header {
    margin-bottom: 12px;
    padding-bottom: 10px;
  }
  .cc-phase-badge {
    color: var(--primary-text-color);
  }
  button.cc-phase-btn {
    appearance: none;
    color: var(--primary-text-color);
    font-family: inherit;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  button.cc-phase-btn:hover {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }
  .cc-open-hint {
    --mdc-icon-size: 11px;
    opacity: 0.55;
    margin-left: 1px;
  }
  button.cc-phase-btn:hover .cc-open-hint {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }

  /* ── Tier 1: Active Alerts Stack (builds on KC_ALERT_STYLES .kc-alerts / .kc-alert-banner) ── */
  .cc-alerts {
    margin-bottom: 12px;
  }

  /* ── Tier 2a: Interactive Metric Tabs ───────────────────────────────────── */
  .cc-tabs {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .cc-tab {
    appearance: none;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
    font-family: inherit;
    cursor: pointer;
    text-align: left;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .cc-tab:hover {
    background: var(--kc-hover-bg);
  }
  .cc-tab.is-active {
    border-color: color-mix(
      in srgb,
      var(--cc-accent, var(--primary-color, #03a9f4)) 78%,
      transparent
    );
    background: color-mix(
      in srgb,
      var(--cc-accent, var(--primary-color, #03a9f4)) 11%,
      transparent
    );
  }
  .cc-tab-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    gap: 4px;
    min-width: 0;
  }
  .cc-tab-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    color: var(--secondary-text-color);
    line-height: 1.25;
  }
  .cc-tab.is-active .cc-tab-label {
    color: var(--primary-text-color);
  }
  .cc-tab-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
    color: var(--secondary-text-color);
  }
  .cc-tab.is-active .cc-tab-icon {
    color: var(--cc-accent, var(--primary-color, #03a9f4));
  }
  .cc-tab-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cc-status-ind {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    --mdc-icon-size: 14px;
  }
  .cc-status-ind.is-in_range {
    color: #10b981;
  }
  .cc-status-ind.is-above {
    color: color-mix(in srgb, var(--warning-color, #d97706) 82%, var(--primary-text-color));
  }
  .cc-status-ind.is-below {
    color: #3b82f6;
  }
  .cc-status-ind.is-above_ceiling {
    color: var(--error-color, #e53935);
  }
  .cc-status-ind.is-unavailable {
    color: var(--secondary-text-color);
    opacity: 0.75;
  }
  .cc-tab-val {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    line-height: 1.28;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cc-tab-val.is-unavailable {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  /* ── Tier 2b: Target/Span Toolbar + Range Switcher + Drill-Down ─────────── */
  .cc-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 6px 10px;
    margin-bottom: 6px;
  }
  .cc-meta-col {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 3px;
    min-width: 0;
    min-height: 37px;
    flex: 1 1 auto;
  }
  .cc-target-summary {
    display: inline-flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 5px;
    min-height: 17px;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cc-target-summary > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cc-target-summary kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
    flex-shrink: 0;
  }
  .cc-window-span {
    min-height: 16px;
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cc-controls {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    margin-left: auto;
  }
  /* Match 36px outer height across .cc-ranges (28 + 6 pad + 2 border) and .cc-more-info-btn. */
  .cc-ranges .kc-seg-btn {
    min-height: 28px;
    padding: 3px 9px;
  }
  .cc-more-info-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 16px;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }
  .cc-more-info-btn:hover {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
    color: var(--primary-color, #03a9f4);
  }

  /* ── Horizontal Target Bullet-Gauge ─────────────────────────────────────── */
  .cc-bullet {
    position: relative;
    width: 100%;
    height: 14px;
    display: flex;
    align-items: center;
    margin-bottom: 14px;
    user-select: none;
  }
  .cc-bullet-track {
    position: relative;
    width: 100%;
    height: 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    overflow: hidden;
    box-shadow: inset 0 0 0 1px var(--kc-divider);
  }
  .cc-bullet-zone {
    position: absolute;
    top: 0;
    bottom: 0;
  }
  .cc-bullet-zone.is-low {
    background: color-mix(in srgb, #3b82f6 18%, transparent);
  }
  .cc-bullet-zone.is-target {
    background: color-mix(in srgb, #10b981 36%, transparent);
    border-left: 1.5px solid #10b981;
    border-right: 1.5px solid #10b981;
    box-sizing: border-box;
  }
  .cc-bullet-zone.is-high {
    background: color-mix(in srgb, #f59e0b 18%, transparent);
  }
  .cc-bullet-zone.is-danger {
    background: color-mix(in srgb, var(--error-color, #e53935) 22%, transparent);
  }
  .cc-bullet-ceil-tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--error-color, #e53935);
    opacity: 0.9;
  }
  .cc-bullet-needle {
    position: absolute;
    top: 50%;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    transform: translate(-50%, -50%);
    background: var(--cc-accent, #0ea5e9);
    border: 2px solid var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.34);
    box-sizing: border-box;
    pointer-events: none;
    z-index: 2;
  }
  .cc-bullet-needle.is-in_range {
    background: #10b981;
  }
  .cc-bullet-needle.is-below {
    background: #3b82f6;
  }
  .cc-bullet-needle.is-above {
    background: #f59e0b;
  }
  .cc-bullet-needle.is-above_ceiling {
    background: var(--error-color, #e53935);
  }

  .cc-bullet.is-placeholder {
    visibility: hidden;
    pointer-events: none;
  }

  /* ── Tier 3: SVG Trend Chart, Pixel-Aligned Axes & Crosshair Tooltip ────── */
  .cc-chart-stage {
    display: flex;
    flex-direction: column;
  }
  .cc-plot-area {
    position: relative;
    min-height: 195px;
  }
  .cc-chart-stage.is-stale .cc-chart-shell {
    opacity: 0.48;
    pointer-events: none;
  }
  .cc-chart-shell {
    display: grid;
    grid-template-columns: max-content 1fr;
    grid-template-rows: 168px 23px;
    column-gap: 8px;
    row-gap: 4px;
    align-items: stretch;
    transition: opacity 0.12s ease;
  }
  .cc-empty-box {
    min-height: 195px;
    box-sizing: border-box;
    justify-content: center;
  }
  .cc-series-error-overlay {
    position: absolute;
    inset: 0;
    z-index: 7;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
    border-radius: var(--kc-radius-s, 6px);
    background: color-mix(
      in srgb,
      var(--ha-card-background, var(--card-background-color, #fff)) 90%,
      transparent
    );
    box-sizing: border-box;
  }
  .cc-series-error-overlay .cc-series-error {
    width: 100%;
    margin-top: 0;
  }
  .cc-y-axis {
    position: relative;
    height: 168px;
    min-width: 18px;
    user-select: none;
  }
  .cc-y-sizer {
    display: block;
    height: 0;
    overflow: hidden;
    visibility: hidden;
    font-size: var(--kc-font-xs, 0.78rem);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .cc-y-tick {
    position: absolute;
    right: 0;
    transform: translateY(-50%);
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
  }
  .cc-y-tick.is-top {
    transform: translateY(-10%);
  }
  .cc-y-tick.is-bottom {
    transform: translateY(-90%);
  }
  .cc-plot-wrap {
    position: relative;
    height: 168px;
    border-radius: var(--kc-radius-s, 6px);
    overflow: visible;
    touch-action: pan-y;
    cursor: crosshair;
  }
  .cc-plot-wrap:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }
  .cc-plot-svg {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: var(--kc-radius-s, 6px);
    background: color-mix(
      in srgb,
      var(--secondary-background-color, rgba(127, 127, 127, 0.08)) 65%,
      transparent
    );
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
    box-sizing: border-box;
  }
  .cc-plot-skeleton {
    grid-column: 2;
    width: 100%;
    height: 168px;
    border-radius: var(--kc-radius-s, 6px);
  }
  .cc-x-wrap {
    grid-column: 2;
    width: 100%;
    user-select: none;
  }
  .cc-x-ticks {
    position: relative;
    width: 100%;
    height: 4px;
  }
  .cc-x-tick {
    position: absolute;
    top: 0;
    width: 1px;
    height: 4px;
    background: var(--divider-color, rgba(127, 127, 127, 0.5));
  }
  .cc-x-tick.is-end {
    transform: translateX(-1px);
  }
  .cc-x-axis {
    position: relative;
    width: 100%;
    height: 16px;
    margin-top: 3px;
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.25;
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .cc-x-lbl {
    position: absolute;
    top: 0;
    white-space: nowrap;
  }
  .cc-x-lbl.is-start {
    left: 0;
  }
  .cc-x-lbl.is-mid {
    transform: translateX(-50%);
  }
  .cc-x-lbl.is-end {
    right: 0;
  }
  .cc-dot-marker {
    position: absolute;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--cc-accent, #0ea5e9);
    border: 2px solid var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
    transform: translate(-50%, -50%);
    pointer-events: none;
    z-index: 3;
  }
  .cc-dot-marker.is-live {
    width: 8px;
    height: 8px;
    border-width: 1.5px;
  }
  .cc-tooltip {
    position: absolute;
    top: 6px;
    z-index: 6;
    display: flex;
    flex-direction: column;
    gap: 2px;
    pointer-events: none;
    min-width: 138px;
    max-width: 204px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    background: var(--ha-card-background, var(--card-background-color, #1c1c1c));
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.4));
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.35;
    color: var(--primary-text-color);
  }
  .cc-tt-time {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .cc-tt-period {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-weight: 500;
  }
  .cc-tt-period ha-icon {
    --mdc-icon-size: 13px;
    flex-shrink: 0;
  }
  .cc-tt-period.is-day ha-icon {
    color: #f59e0b;
  }
  .cc-tt-period.is-night ha-icon {
    color: #5c6bc0;
  }
  .cc-tt-val {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .cc-tt-meta {
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .cc-tt-probes {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 3px;
    padding-top: 4px;
    border-top: 1px solid var(--kc-divider);
  }
  .cc-tt-probe-row {
    display: flex;
    align-items: center;
    gap: 5px;
    font-variant-numeric: tabular-nums;
  }
  .cc-tt-probe-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .cc-tt-probe-lbl {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--secondary-text-color);
  }
  .cc-tt-probe-val {
    font-weight: 600;
    flex-shrink: 0;
  }

  /* ── Tier 4: Separated Lightweight Legend ───────────────────────────────── */
  /* Fixed min-height across all metrics/ranges prevents height shifts when legend items wrap. */
  .cc-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    align-content: flex-start;
    gap: 7px 14px;
    min-height: 44px;
    box-sizing: border-box;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
    line-height: 1.35;
    font-variant-numeric: tabular-nums;
  }
  .cc-legend.is-placeholder {
    border-top-color: transparent;
  }
  .cc-leg-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-weight: 500;
  }
  .cc-leg-item kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }
  .cc-swatch {
    width: 11px;
    height: 11px;
    border-radius: 3px;
    display: inline-block;
    flex-shrink: 0;
  }
  .cc-swatch.is-line {
    width: 14px;
    height: 2.5px;
    border-radius: 999px;
    background: var(--cc-accent, #0ea5e9);
  }
  .cc-swatch.is-band {
    background: rgba(16, 185, 129, 0.24);
    border: 1px solid rgba(16, 185, 129, 0.65);
  }
  .cc-swatch.is-dark {
    background: rgba(92, 107, 192, 0.2);
    border: 1px solid rgba(92, 107, 192, 0.5);
  }
  .cc-swatch.is-minmax {
    background: color-mix(
      in srgb,
      var(--cc-accent, #0ea5e9) 24%,
      transparent
    );
    border: 1px solid
      color-mix(in srgb, var(--cc-accent, #0ea5e9) 55%, transparent);
  }
  .cc-swatch.is-spread {
    background: color-mix(
      in srgb,
      var(--cc-accent, #0ea5e9) 16%,
      transparent
    );
    border: 1px dashed
      color-mix(in srgb, var(--cc-accent, #0ea5e9) 48%, transparent);
  }
  .cc-swatch.is-ceil {
    width: 14px;
    height: 0;
    border-radius: 0;
    border-top: 2px dashed var(--error-color, #e53935);
  }
  .cc-strat-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-weight: 600;
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.35;
    --mdc-icon-size: 13px;
  }
  .cc-strat-chip.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 55%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 14%, transparent);
  }
  .cc-strat-chip.is-warn ha-icon {
    color: color-mix(in srgb, var(--warning-color, #d97706) 85%, var(--primary-text-color));
  }
  .cc-strat-chip kc-tooltip {
    --kc-tip-size: 14px;
    --kc-tip-font-size: 9px;
    --kc-tip-gap: 0px;
  }
  .cc-sensors-toggle {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    padding: 1px 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    line-height: 1.35;
    cursor: pointer;
    --mdc-icon-size: 13px;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }
  .cc-sensors-toggle:hover {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }
  .cc-sensors-toggle.is-active {
    border-color: color-mix(in srgb, var(--cc-accent, #0ea5e9) 70%, transparent);
    background: color-mix(in srgb, var(--cc-accent, #0ea5e9) 14%, transparent);
    color: var(--primary-text-color);
  }
  .cc-probe-key {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    padding-top: 4px;
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
  }
  .cc-probe-key-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .cc-probe-key-line {
    width: 14px;
    height: 0;
    border-top: 2px solid currentColor;
    flex-shrink: 0;
  }
  .cc-probe-key-line.is-upper,
  .cc-probe-key-line.is-lower {
    border-top-style: dashed;
  }
  .cc-probe-key-line.is-controller_probe,
  .cc-probe-key-line.is-monitor_only {
    border-top-style: dotted;
  }

  /* ── Calm Plot-Area Fallback States & Card Skeleton (uses KC_CARD_CHROME_STYLES .kc-empty-box) ── */
  .cc-skel-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .cc-skel-tab {
    height: 54px;
    border-radius: var(--kc-radius-m, 10px);
  }
  .cc-skel-bullet {
    height: 10px;
    width: 100%;
    border-radius: var(--kc-radius-pill);
  }
  .cc-skel-plot {
    height: 168px;
    width: 100%;
    border-radius: var(--kc-radius-s, 6px);
  }
  .cc-series-error {
    margin-top: 10px;
  }

  /* Stack toolbar consistently on <=500px containers so Day+Night temp bands never jump rows. */
  @container (max-width: 500px) {
    .cc-toolbar {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
    }
    .cc-controls {
      width: 100%;
      justify-content: flex-end;
      margin-left: 0;
    }
    /* Reserve 4 wrapped rows so multi-probe Temp + Dark Period + ΔT + Sensors matches VPD at 360px. */
    .cc-legend {
      min-height: 88px;
    }
  }

  /* 1-column HA section container (~348px content-box): keep "Blatt-VPD" + icons untruncated */
  @container (max-width: 380px) {
    .cc-tabs {
      gap: 6px;
    }
    .cc-tab {
      padding: 8px 8px;
    }
    .cc-tab-label {
      gap: 4px;
    }
  }

  /* Compact 360px mobile container (~296px content-box): hide decorative tab icon and tighten controls */
  @container (max-width: 325px) {
    .cc-tab {
      padding: 7px 8px;
    }
    .cc-tab-icon {
      display: none;
    }
    .cc-toolbar {
      gap: 6px;
    }
    .cc-ranges .kc-seg-btn {
      padding: 3px 7px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    button.cc-phase-btn,
    .cc-tab,
    .cc-more-info-btn,
    .cc-sensors-toggle,
    .cc-chart-shell {
      transition: none;
    }
  }
`;
