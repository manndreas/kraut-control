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
  /* Prevent mobile scroll-anchoring jumps if transient content changes inside the card. */
  ha-card {
    overflow-anchor: none;
    --cc-in-range-ink: color-mix(in srgb, #10b981 72%, var(--primary-text-color, #212121));
    --cc-below-ink: color-mix(in srgb, #3b82f6 82%, var(--primary-text-color, #212121));
    --cc-day-ink: color-mix(in srgb, #f59e0b 65%, var(--primary-text-color, #212121));
    --cc-night-ink: color-mix(in srgb, #5c6bc0 78%, var(--primary-text-color, #212121));
  }

  .cc-panel {
    display: block;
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
    min-width: 24px;
    min-height: 24px;
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  button.cc-phase-btn:hover:where(:not(:disabled)) {
    border-color: var(--kc-primary-icon);
    background: var(--kc-hover-bg);
  }
  button.cc-phase-btn .kc-drill-icon {
    --mdc-icon-size: 11px;
    opacity: 0.85;
    margin-inline-start: 1px;
  }
  button.cc-phase-btn:hover:where(:not(:disabled)) .kc-drill-icon,
  button.cc-phase-btn:focus-visible .kc-drill-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  /* ── Tier 1: Active Alerts Stack (builds on KC_ALERT_BANNER_STYLES .kc-alerts / .kc-alert-banner) ── */
  .cc-alerts {
    margin-bottom: 12px;
  }

  /* ── Tier 2a: Interactive Metric Tabs ───────────────────────────────────── */
  .cc-tabs {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(76px, 100%), 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .cc-tab {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
    min-height: 24px;
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    font: inherit;
    cursor: pointer;
    text-align: start;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .cc-tab:hover:where(:not(:disabled)) {
    background: var(--kc-hover-bg);
  }
  .cc-tab.is-active {
    border-color: color-mix(
      in srgb,
      var(--cc-accent, var(--primary-color, #03a9f4)) 70%,
      var(--primary-text-color, #212121)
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
    color: var(--kc-text-muted);
    line-height: 1.25;
  }
  .cc-tab.is-active .cc-tab-label {
    color: var(--primary-text-color);
  }
  .cc-tab-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
    color: var(--kc-text-muted);
  }
  .cc-tab.is-active .cc-tab-icon {
    color: color-mix(
      in srgb,
      var(--cc-accent, var(--primary-color, #03a9f4)) 70%,
      var(--primary-text-color, #212121)
    );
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
    color: var(--cc-in-range-ink);
  }
  .cc-status-ind.is-above {
    color: var(--kc-warn-accent);
  }
  .cc-status-ind.is-below {
    color: var(--cc-below-ink);
  }
  .cc-status-ind.is-above_ceiling {
    color: var(--error-color, #e53935);
  }
  .cc-status-ind.is-unavailable {
    color: var(--kc-text-muted);
    opacity: 0.85;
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
    color: var(--kc-text-muted);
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
    min-width: 0;
    max-width: 100%;
    min-height: 17px;
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 600;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    white-space: nowrap;
    /* Keep overflow visible so <kc-tooltip> popovers and hitboxes are never clipped. */
    overflow: visible;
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
    margin-inline-start: auto;
  }
  /* Match 36px outer height across .cc-ranges (28 + 6 pad + 2 border) and .cc-more-info-btn. */
  .cc-ranges .kc-seg-btn {
    min-width: 24px;
    min-height: 28px;
    padding-block: 4px 2px;
    padding-inline: 9px;
  }
  .cc-more-info-btn {
    color: var(--kc-text-muted);
    --mdc-icon-size: 16px;
  }

  /* ── Horizontal Target Bullet-Gauge (extends KC_BULLET_GAUGE_STYLES) ────── */
  .cc-bullet {
    position: relative;
    width: 100%;
    height: 14px;
    display: flex;
    align-items: center;
    margin-bottom: 14px;
    user-select: none;
  }
  .cc-bullet-zone {
    position: absolute;
    top: 0;
    bottom: 0;
  }
  .cc-bullet-zone.is-low {
    background: color-mix(in srgb, #3b82f6 18%, transparent);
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
    transform: translateX(-50%);
    background: var(--error-color, #e53935);
  }
  .cc-bullet-needle {
    background: color-mix(
      in srgb,
      var(--cc-accent, #0ea5e9) 65%,
      var(--primary-text-color, #212121)
    );
  }
  .cc-bullet-needle.is-in_range {
    background: var(--cc-in-range-ink);
  }
  .cc-bullet-needle.is-below {
    background: var(--cc-below-ink);
  }
  .cc-bullet-needle.is-above {
    background: var(--kc-warn-accent);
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
    grid-template-columns: max-content minmax(0, 1fr);
    grid-template-rows: 168px 23px;
    column-gap: 8px;
    row-gap: 4px;
    align-items: stretch;
    transition: opacity 0.12s ease;
  }
  .cc-empty-box {
    min-height: 195px;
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
    background: color-mix(in srgb, var(--kc-surface-card, #fff) 90%, transparent);
    box-sizing: border-box;
  }
  .cc-series-error-overlay .cc-series-error {
    width: 100%;
    margin-top: 0;
  }
  .cc-y-axis {
    position: relative;
    height: 168px;
    min-width: 34px;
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
    inset-inline-end: 0;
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
    min-width: 0;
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
    background: var(--kc-surface-recessed);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
    box-sizing: border-box;
  }
  .cc-line {
    stroke: color-mix(in srgb, var(--cc-accent, #0ea5e9) 70%, var(--primary-text-color, #212121));
  }
  .cc-plot-skeleton {
    grid-column: 2;
    width: 100%;
    height: 168px;
    border-radius: var(--kc-radius-s, 6px);
  }
  .cc-x-wrap {
    grid-column: 2;
    min-width: 0;
    width: 100%;
    user-select: none;
  }
  .cc-dot-marker {
    position: absolute;
    box-sizing: border-box;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: color-mix(
      in srgb,
      var(--cc-accent, #0ea5e9) 70%,
      var(--primary-text-color, #212121)
    );
    border: 2px solid var(--kc-surface-card, #fff);
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
    transform: translate(-50%, -50%);
    pointer-events: none;
    z-index: 3;
  }
  .cc-dot-marker.is-live {
    width: 10px;
    height: 10px;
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
    box-sizing: border-box;
    min-width: min(138px, calc(100% - 16px));
    max-width: min(204px, calc(100% - 16px));
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    background: var(--kc-surface-card);
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.4));
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
    font-size: var(--kc-font-xs, 0.78rem);
    line-height: 1.35;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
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
    color: var(--cc-day-ink);
  }
  .cc-tt-period.is-night ha-icon {
    color: var(--cc-night-ink);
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
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color, #212121) 18%, transparent);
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
    gap: 9px 14px;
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
  .cc-legend.is-lung-room {
    min-height: 0;
  }
  .cc-legend.is-placeholder {
    border-top-color: transparent;
  }
  .cc-leg-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    max-width: 100%;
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
    background: color-mix(
      in srgb,
      var(--cc-accent, #0ea5e9) 70%,
      var(--primary-text-color, #212121)
    );
  }
  .cc-swatch.is-band {
    background: rgba(16, 185, 129, 0.24);
    border: 1px solid var(--cc-in-range-ink);
  }
  .cc-swatch.is-dark {
    background: rgba(92, 107, 192, 0.2);
    border: 1px solid var(--cc-night-ink);
  }
  .cc-swatch.is-minmax {
    background: color-mix(in srgb, var(--cc-accent, #0ea5e9) 24%, transparent);
    border: 1px solid
      color-mix(in srgb, var(--cc-accent, #0ea5e9) 70%, var(--primary-text-color, #212121));
  }
  .cc-swatch.is-spread {
    background: color-mix(in srgb, var(--cc-accent, #0ea5e9) 16%, transparent);
    border: 1px dashed
      color-mix(in srgb, var(--cc-accent, #0ea5e9) 70%, var(--primary-text-color, #212121));
  }
  .cc-swatch.is-ceil {
    width: 14px;
    height: 0;
    border-radius: 0;
    border-top: 2px dashed var(--error-color, #e53935);
  }
  .cc-strat-chip {
    gap: 4px;
    padding-inline: 7px;
    --mdc-icon-size: 13px;
  }
  .cc-sensors-toggle {
    gap: 4px;
    margin-inline-start: auto;
    min-width: 24px;
    min-height: 24px;
    padding-inline: 8px;
    color: var(--kc-text-muted);
    --mdc-icon-size: 13px;
  }
  .cc-sensors-toggle.is-active {
    border-color: color-mix(
      in srgb,
      var(--cc-accent, #0ea5e9) 70%,
      var(--primary-text-color, #212121)
    );
    background: color-mix(in srgb, var(--cc-accent, #0ea5e9) 14%, transparent);
    color: var(--primary-text-color);
  }
  .cc-probe-key {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    min-width: 0;
    padding-top: 4px;
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--secondary-text-color);
  }
  .cc-probe-key-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    max-width: 100%;
    overflow-wrap: anywhere;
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

  /* ── Tier 5: Lung Room Psychrometric Diagnostics Strip ─────────────────── */
  .cc-room-diag {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }
  .cc-diag-item {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }
  .cc-diag-chip {
    min-width: 0;
    font-weight: 500;
    max-width: 100%;
  }
  .cc-diag-chip.is-static {
    cursor: default;
  }
  .cc-diag-chip ha-icon:first-child {
    color: var(--kc-primary-icon);
  }
  .cc-diag-chip .kc-drill-icon {
    --mdc-icon-size: 11px;
    color: var(--kc-text-muted);
    opacity: 0.85;
  }
  button.cc-diag-chip:hover:where(:not(:disabled)) .kc-drill-icon,
  button.cc-diag-chip:focus-visible .kc-drill-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
  }
  .cc-diag-lbl {
    color: var(--kc-text-muted);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cc-diag-val {
    font-weight: 600;
    color: var(--primary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .cc-diag-tip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: 0px;
    flex-shrink: 0;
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

  /* Reserve 2 wrapped legend rows on mid-width desktop cards so VPD ↔ 7d RH / multi-probe never jumps. */
  @container (min-width: 501px) and (max-width: 780px) {
    .cc-legend.has-probe-meta:not(.is-lung-room) {
      min-height: 70px;
    }
  }

  @container (min-width: 501px) and (max-width: 660px) {
    .cc-legend:not(.is-lung-room) {
      min-height: 68px;
    }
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
      margin-inline-start: 0;
    }
    /* Keep single-probe cards compact (3 wrapped rows max at 7d RH); reserve 4 rows only with probe/stratification chips. */
    .cc-legend:not(.is-lung-room) {
      min-height: 80px;
    }
    .cc-legend.has-probe-meta:not(.is-lung-room) {
      min-height: 98px;
    }
  }

  /* At 1-col desktop widths (381-500px), single-probe 7d RH fits cleanly in 2 rows (avoid excess whitespace). */
  @container (min-width: 381px) and (max-width: 500px) {
    .cc-legend:not(.has-probe-meta):not(.is-lung-room) {
      min-height: 54px;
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
    .cc-ranges .kc-seg-btn {
      padding-inline: 7px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    button.cc-phase-btn,
    .cc-tab,
    .cc-chart-shell {
      transition: none;
    }
  }
`;
