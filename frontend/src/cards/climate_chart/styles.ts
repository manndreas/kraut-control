/**
 * Material 3 styles for `custom:kraut-control-climate-chart-card`.
 *
 * Implements a borderless tonal 4-tier visual hierarchy:
 * 0. Optional shared header (`KC_CARD_CHROME_STYLES`) with 36px tinted icon badge & `<h2>`
 * 1. Top active exception banner stack (sensor unavailable, RH mold/AKF ceiling breach)
 * 2. Borderless tonal KPI metric selector tiles (`Leaf VPD` | `Temp` | `RH`) with active
 *    tinted fill + WCAG AA indicator ring, horizontal target Bullet-Gauge, observed window
 *    span, recessed segmented range switcher (`6h` | `24h` | `7d`), and HA `more-info` button
 * 3. Borderless floating SVG trend chart with tinted target band + AA boundaries, subtle
 *    dark-phase shading, exact endpoint live marker, pixel-aligned axes, and crosshair tooltip
 * 4. Compact borderless tonal legend chips with `<kc-tooltip>` agronomic explanations
 */

import { css } from "lit";

export const CLIMATE_CHART_STYLES = css`
  /* Prevent mobile scroll-anchoring jumps if transient content changes inside the card. */
  ha-card {
    overflow-anchor: none;
    --cc-in-range-ink: color-mix(
      in srgb,
      var(--kc-accent-emerald, #10b981) 72%,
      var(--primary-text-color, #212121)
    );
    --cc-below-ink: color-mix(in srgb, #3b82f6 82%, var(--primary-text-color, #212121));
    --cc-day-ink: color-mix(
      in srgb,
      var(--kc-accent-amber, #f59e0b) 65%,
      var(--primary-text-color, #212121)
    );
    --cc-night-ink: color-mix(in srgb, #5c6bc0 78%, var(--primary-text-color, #212121));
    --cc-grid-stroke: var(--kc-divider, rgba(127, 127, 127, 0.24));
    --cc-target-band-fill: color-mix(in srgb, var(--success-color, #10b981) 15%, transparent);
    --cc-target-band-stroke: color-mix(
      in srgb,
      var(--success-color, #10b981) 66%,
      var(--primary-text-color, #212121)
    );
    --cc-dark-band-fill: color-mix(in srgb, #5c6bc0 13%, transparent);
    --cc-marker-critical: color-mix(
      in srgb,
      var(--error-color, #e53935) 80%,
      var(--primary-text-color, #212121)
    );
    --cc-marker-warning: color-mix(
      in srgb,
      var(--kc-accent-amber, #f59e0b) 64%,
      var(--primary-text-color, #212121)
    );
    --cc-marker-info: color-mix(
      in srgb,
      var(--kc-accent-cyan, #06b6d4) 64%,
      var(--primary-text-color, #212121)
    );
    --cc-marker-neutral: color-mix(
      in srgb,
      var(--kc-accent-violet, #8b5cf6) 72%,
      var(--primary-text-color, #212121)
    );
  }

  .cc-panel {
    display: block;
  }

  /* ── Tier 0: Header Phase Badge (paired with KC_CARD_CHROME_STYLES) ─────── */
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
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  button.cc-phase-btn:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }
  button.cc-phase-btn .kc-drill-icon {
    --mdc-icon-size: 11px;
    color: var(--kc-subtle-muted);
    margin-inline-start: 1px;
  }
  button.cc-phase-btn:hover:where(:not(:disabled)) .kc-drill-icon,
  button.cc-phase-btn:focus-visible .kc-drill-icon {
    color: var(--kc-primary-accent);
  }

  /* ── Tier 1: Active Alerts Stack (builds on KC_ALERT_BANNER_STYLES) ─────── */
  .cc-alerts {
    margin-bottom: 12px;
  }

  /* ── Tier 2a: Borderless Material 3 Tonal Metric Selector Tiles ─────────── */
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
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font: inherit;
    cursor: pointer;
    text-align: start;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  /* Declared before .is-active at equal specificity so active tiles keep their semantic tint on hover. */
  .cc-tab:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }
  .cc-tab.is-active {
    background: color-mix(
      in srgb,
      var(--cc-accent, var(--primary-color, #03a9f4)) 15%,
      var(--kc-surface-card, #fff)
    );
    box-shadow: inset 0 0 0 1.5px
      color-mix(
        in srgb,
        var(--cc-accent, var(--primary-color, #03a9f4)) 70%,
        var(--primary-text-color, #212121)
      );
  }
  .cc-tab.is-active:hover:where(:not(:disabled)) {
    background: color-mix(
      in srgb,
      var(--cc-accent, var(--primary-color, #03a9f4)) 20%,
      var(--kc-surface-card, #fff)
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
    color: var(--kc-subtle-muted);
    line-height: 1.25;
  }
  .cc-tab.is-active .cc-tab-label {
    color: var(--primary-text-color);
  }
  .cc-tab-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    line-height: 1;
    --mdc-icon-size: 14px;
    flex-shrink: 0;
    color: var(--kc-subtle-muted);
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
    width: 14px;
    height: 14px;
    line-height: 1;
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
    color: var(--kc-error-accent);
  }
  .cc-status-ind.is-unavailable {
    color: var(--kc-subtle-muted);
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
    color: var(--kc-subtle-muted);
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
    min-height: 43px;
    flex: 1 1 auto;
  }
  .cc-target-summary {
    display: inline-flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 5px;
    min-width: 0;
    max-width: 100%;
    min-height: 24px;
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
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    flex-shrink: 0;
  }
  .cc-window-span {
    min-height: 16px;
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--kc-subtle-muted);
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
  /* Match 36px outer height across borderless .cc-ranges (30 + 6 pad) and .cc-more-info-btn. */
  .cc-ranges .kc-seg-btn {
    min-width: 24px;
    min-height: 30px;
    padding-block: 4px;
    padding-inline: 9px;
  }
  .cc-activity-btn {
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 16px;
  }
  .cc-more-info-btn {
    color: var(--kc-subtle-muted);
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
    background: color-mix(in srgb, var(--kc-accent-amber, #f59e0b) 18%, transparent);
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
    background: var(--kc-error-accent);
  }
  .cc-bullet-needle {
    background: color-mix(
      in srgb,
      var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 65%,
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
    background: var(--kc-error-accent);
  }

  .cc-bullet.is-placeholder {
    visibility: hidden;
    pointer-events: none;
  }

  /* ── Tier 3: Borderless SVG Trend Chart, Axes & Crosshair Tooltip ───────── */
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
    transition: opacity var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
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
    border-radius: var(--kc-radius-s);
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
    color: var(--kc-subtle-muted);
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
    border-radius: var(--kc-radius-s);
    overflow: visible;
    touch-action: pan-y;
    cursor: crosshair;
  }
  .cc-plot-wrap:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }
  /* Borderless Material 3 floating plot stage: gridlines & target band sit directly on card surface. */
  .cc-plot-svg {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: var(--kc-radius-s);
    background: transparent;
    border: none;
    box-sizing: border-box;
  }
  .cc-line {
    stroke: color-mix(in srgb, var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 70%, var(--primary-text-color, #212121));
  }
  .cc-event-hairline {
    stroke: var(--cc-marker-neutral);
    stroke-opacity: 0.28;
  }
  .cc-event-hairline.is-critical {
    stroke: var(--cc-marker-critical);
    stroke-opacity: 0.42;
  }
  .cc-event-hairline.is-warning {
    stroke: var(--cc-marker-warning);
    stroke-opacity: 0.36;
  }
  .cc-event-hairline.is-info {
    stroke: var(--cc-marker-info);
    stroke-opacity: 0.32;
  }
  .cc-event-hairline.is-neutral {
    stroke: var(--cc-marker-neutral);
    stroke-opacity: 0.28;
  }
  .cc-event-hairline.is-active {
    stroke-opacity: 0.85;
    stroke-width: 1.5;
  }
  /* HTML-overlay event pins stay circular and crisp despite SVG preserveAspectRatio="none". */
  .cc-event-pin {
    position: absolute;
    top: 3px;
    z-index: 4;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transform: translateX(-50%);
    pointer-events: none;
    user-select: none;
    --cc-marker-color: var(--cc-marker-neutral);
  }
  .cc-event-pin.is-critical {
    --cc-marker-color: var(--cc-marker-critical);
  }
  .cc-event-pin.is-warning {
    --cc-marker-color: var(--cc-marker-warning);
  }
  .cc-event-pin.is-info {
    --cc-marker-color: var(--cc-marker-info);
  }
  .cc-event-pin.is-neutral {
    --cc-marker-color: var(--cc-marker-neutral);
  }
  .cc-event-pin.is-single {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--cc-marker-color);
    border: 1.5px solid var(--kc-surface-card, #fff);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
  }
  .cc-event-pin.is-single.is-active {
    box-shadow: 0 0 0 2px var(--cc-marker-color);
  }
  .cc-event-pin.is-cluster {
    min-width: 22px;
    height: 18px;
    padding-block: 0;
    padding-inline: 5px;
    border-radius: var(--kc-radius-pill);
    background: color-mix(
      in srgb,
      var(--cc-marker-color, #06b6d4) 16%,
      var(--kc-surface-card, #fff)
    );
    border: 1.5px solid var(--cc-marker-color);
    box-shadow: 0 0 0 1.5px var(--kc-surface-card, #fff);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs, 0.78rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
  }
  .cc-event-pin.is-cluster.is-active {
    background: color-mix(
      in srgb,
      var(--cc-marker-color, #06b6d4) 26%,
      var(--kc-surface-card, #fff)
    );
    box-shadow:
      0 0 0 1.5px var(--kc-surface-card, #fff),
      0 0 0 3px var(--cc-marker-color);
  }
  .cc-event-pin-count {
    line-height: 1;
  }
  .cc-plot-skeleton {
    grid-column: 2;
    width: 100%;
    height: 168px;
    border-radius: var(--kc-radius-s);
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
      var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 70%,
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
    border-width: 2px;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 24%, transparent);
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
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-card);
    border: 1px solid var(--kc-control-border);
    box-shadow: var(--kc-shadow-popover);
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
    color: var(--kc-subtle-muted);
    font-variant-numeric: tabular-nums;
  }
  .cc-tt-period {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-weight: 500;
  }
  .cc-tt-period ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 13px;
    height: 13px;
    line-height: 1;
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
    color: var(--kc-subtle-muted);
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
    box-shadow: inset 0 0 0 1px
      color-mix(in srgb, var(--primary-text-color, #212121) 18%, transparent);
    flex-shrink: 0;
  }
  .cc-tt-probe-lbl {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--kc-subtle-muted);
  }
  .cc-tt-probe-val {
    font-weight: 600;
    flex-shrink: 0;
  }
  .cc-tt-events {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-top: 3px;
    padding-top: 4px;
    border-top: 1px solid var(--kc-divider);
  }
  .cc-tt-event-row {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    line-height: 1.3;
  }
  .cc-tt-event-dot {
    width: 7px;
    height: 7px;
    margin-top: 4px;
    border-radius: 50%;
    background: var(--cc-marker-neutral);
    flex-shrink: 0;
  }
  .cc-tt-event-dot.is-critical {
    background: var(--cc-marker-critical);
  }
  .cc-tt-event-dot.is-warning {
    background: var(--cc-marker-warning);
  }
  .cc-tt-event-dot.is-info {
    background: var(--cc-marker-info);
  }
  .cc-tt-event-dot.is-neutral {
    background: var(--cc-marker-neutral);
  }
  .cc-tt-event-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .cc-tt-event-meta {
    color: var(--kc-subtle-muted);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .cc-tt-events-more {
    color: var(--kc-subtle-muted);
    font-weight: 600;
    padding-inline-start: 12px;
  }

  /* ── Tier 4: Compact Borderless Material 3 Tonal Legend ─────────────────── */
  /* Right-sized min-height ladder prevents metric/range height shifts without excess empty space. */
  .cc-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    align-content: flex-start;
    gap: 5px 6px;
    min-height: 24px;
    box-sizing: border-box;
    margin-top: 10px;
    font-size: var(--kc-font-xs, 0.78rem);
    color: var(--primary-text-color);
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }
  .cc-legend.is-lung-room {
    min-height: 0;
  }
  .cc-legend.is-placeholder {
    visibility: hidden;
    pointer-events: none;
  }
  .cc-leg-item {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 24px;
    padding: 3px 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    min-width: 0;
    max-width: 100%;
    font-weight: 500;
    line-height: 1.2;
  }
  .cc-leg-item:has(kc-tooltip) {
    padding-block: 0;
    padding-inline: 8px 3px;
  }
  .cc-leg-item kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    flex-shrink: 0;
  }
  .cc-swatch {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    display: inline-block;
    flex-shrink: 0;
  }
  .cc-swatch.is-line {
    width: 12px;
    height: 2.5px;
    border-radius: 999px;
    background: color-mix(
      in srgb,
      var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 70%,
      var(--primary-text-color, #212121)
    );
  }
  .cc-swatch.is-band {
    background: var(--cc-target-band-fill);
    border: 1px solid var(--cc-target-band-stroke);
  }
  .cc-swatch.is-dark {
    background: var(--cc-dark-band-fill);
    border: 1px solid var(--cc-night-ink);
  }
  .cc-swatch.is-minmax {
    background: color-mix(in srgb, var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 24%, transparent);
    border: 1px solid
      color-mix(in srgb, var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 70%, var(--primary-text-color, #212121));
  }
  .cc-swatch.is-spread {
    background: color-mix(in srgb, var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 16%, transparent);
    border: 1px dashed
      color-mix(in srgb, var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 70%, var(--primary-text-color, #212121));
  }
  .cc-swatch.is-ceil {
    width: 12px;
    height: 0;
    border-radius: 0;
    border-top: 2px dashed var(--kc-error-accent);
  }
  .cc-strat-chip {
    min-height: 24px;
    gap: 4px;
    padding-block: 0;
    padding-inline: 8px 3px;
    --mdc-icon-size: 13px;
  }
  .cc-legend-toggles {
    margin-inline-start: auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .cc-events-toggle {
    gap: 4px;
    min-width: 24px;
    min-height: 24px;
    padding-block: 2px;
    padding-inline: 8px;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 13px;
  }
  .cc-events-toggle.is-active {
    background: color-mix(
      in srgb,
      var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 15%,
      var(--kc-surface-card, #fff)
    );
    box-shadow: inset 0 0 0 1.5px
      color-mix(in srgb, var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 70%, var(--primary-text-color, #212121));
    color: var(--primary-text-color);
  }
  .cc-sensors-toggle {
    gap: 4px;
    min-width: 24px;
    min-height: 24px;
    padding-block: 2px;
    padding-inline: 8px;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 13px;
  }
  .cc-sensors-toggle.is-active {
    background: color-mix(
      in srgb,
      var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 15%,
      var(--kc-surface-card, #fff)
    );
    box-shadow: inset 0 0 0 1.5px
      color-mix(in srgb, var(--cc-accent, var(--kc-accent-sky, #0ea5e9)) 70%, var(--primary-text-color, #212121));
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
    color: var(--kc-subtle-muted);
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
    gap: 6px;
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
  .cc-diag-chip > ha-icon:first-child,
  .cc-diag-chip .kc-chip-main > ha-icon:first-child {
    color: var(--kc-primary-accent);
  }
  .cc-diag-chip .kc-drill-icon {
    --mdc-icon-size: 11px;
    color: var(--kc-subtle-muted);
  }
  button.cc-diag-chip:hover:where(:not(:disabled)) .kc-drill-icon,
  button.cc-diag-chip:focus-visible .kc-drill-icon,
  .cc-diag-chip.is-interactive:hover .kc-drill-icon,
  .cc-diag-chip .kc-chip-main:focus-visible .kc-drill-icon {
    color: var(--kc-primary-accent);
  }
  .cc-diag-lbl {
    color: var(--kc-subtle-muted);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-box: normal;
  }
  .cc-diag-val {
    font-weight: 600;
    color: var(--primary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .cc-diag-tip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    flex-shrink: 0;
  }

  /* ── Calm Plot-Area Fallback States & Card Skeleton ────────────────────── */
  .cc-skel-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .cc-skel-tab {
    height: 54px;
    border-radius: var(--kc-radius-m);
  }
  .cc-skel-bullet {
    height: 10px;
    width: 100%;
    border-radius: var(--kc-radius-pill);
  }
  .cc-skel-plot {
    height: 168px;
    width: 100%;
    border-radius: var(--kc-radius-s);
  }

  /* Progressive cap-height/alphabetic trim on non-truncated legend chip label spans. */
  @supports (text-box: trim-both cap alphabetic) {
    .cc-leg-item > span:where(:not(.cc-swatch):not(.kc-sr-only)) {
      text-box: trim-both cap alphabetic;
    }
  }

  /* Mid-width desktop cards: reserve 2 compact chip rows (53px) so VPD <-> 7d RH stays height-stable. */
  @container (min-width: 501px) and (max-width: 780px) {
    .cc-legend:not(.is-lung-room) {
      min-height: 53px;
    }
  }

  /* When event markers add the Events toggle chip, extend the 2-row floor up to 880px to prevent +29px CLS. */
  @container (min-width: 501px) and (max-width: 880px) {
    .cc-legend.has-markers:not(.is-lung-room) {
      min-height: 53px;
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
    /* Reserve 3 compact 24px chip rows (82px) on narrow mobile widths for zero-CLS across 3x3 metrics/ranges. */
    .cc-legend:not(.is-lung-room) {
      min-height: 82px;
    }
    .cc-legend.is-lung-room.has-markers {
      min-height: 53px;
    }
  }

  /* 1-col desktop widths (381-500px): single-probe 7d RH fits cleanly in 2 compact chip rows (53px)
     unless event markers are present, which keeps the 3-row floor for zero-CLS across 6h/24h/7d. */
  @container (min-width: 381px) and (max-width: 500px) {
    .cc-legend:not(.has-probe-meta):not(.has-markers):not(.is-lung-room) {
      min-height: 53px;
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

  /* Compact 320px-360px mobile container (~288-328px content-box): tighten tab & range padding */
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

  @media (forced-colors: active) {
    ha-card {
      --cc-grid-stroke: CanvasText;
      --cc-target-band-fill: transparent;
      --cc-target-band-stroke: Highlight;
      --cc-dark-band-fill: transparent;
    }

    button.cc-phase-btn {
      border: 1px solid ButtonBorder;
    }

    .cc-tab {
      border: 1px solid ButtonBorder;
    }

    .cc-tab.is-active {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
      box-shadow: none;
    }

    .cc-tab.is-active .cc-tab-label,
    .cc-tab.is-active .cc-tab-icon,
    .cc-tab.is-active .cc-tab-val,
    .cc-tab.is-active .cc-status-ind {
      color: HighlightText;
    }

    .cc-plot-svg,
    .cc-tooltip,
    .cc-leg-item {
      border: 1px solid CanvasText;
    }

    .cc-dot-marker {
      background: Highlight;
      border-color: Canvas;
      box-shadow: none;
    }

    .cc-event-hairline {
      stroke: Highlight;
      stroke-opacity: 0.7;
    }

    .cc-event-pin.is-single {
      background: Highlight;
      border-color: Canvas;
      box-shadow: none;
    }

    .cc-event-pin.is-cluster {
      background: Canvas;
      color: CanvasText;
      border-color: Highlight;
      box-shadow: none;
    }

    .cc-tt-event-dot {
      forced-color-adjust: none;
      border: 1px solid CanvasText;
    }

    .cc-events-toggle.is-active,
    .cc-sensors-toggle.is-active {
      background: Highlight;
      color: HighlightText;
      border: 1px solid Highlight;
      box-shadow: none;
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
