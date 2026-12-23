/**
 * Styles for `custom:kraut-control-phase-tip-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` with shared `KC_TOKENS` and
 * `KC_CARD_CHROME_STYLES`:
 * - Tier 0: Optional HA-native header bar (`.kc-card-header`)
 * - Tier 1: Active phase title + optional recipe badge + clickable Phase entity pill
 * - Tier 2: Active deviations callout banner (WCAG AA `--primary-text-color`, 3px amber bar)
 * - Tier 3a: Responsive `@container` target metrics grid (`tabular-nums`, MDI icons)
 * - Tier 3b: Clean inline-Markdown phase tips + highlighted "When to advance" milestone strip
 * - Tier 3c: Dedicated substrate watering / VWC section
 * - Tier 4: Action footer (in-app Field Guide jump + external handbook chapter link)
 */

import { css } from "lit";

export const PHASE_TIP_STYLES = css`
  :host {
    /* WCAG 2.1 AA contrast-safe mixes across HA Light (#fff/#f0f0f0) and Dark (#1c1c1c/#282828). */
    --pt-muted-on-subtle: color-mix(
      in srgb,
      var(--secondary-text-color) 70%,
      var(--primary-text-color)
    );
    --pt-primary-icon: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 68%,
      var(--primary-text-color)
    );
    --pt-primary-link: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 56%,
      var(--primary-text-color)
    );
  }

  ha-card {
    padding: 14px 16px 13px;
  }

  .pt-refresh-error {
    margin-bottom: 10px;
  }

  /* ── Tier 1: Active Phase Row ──────────────────────────────────────────── */
  .pt-phase-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-bottom: 10px;
  }

  .pt-phase-identity {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    min-width: 0;
  }

  .pt-phase-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 4px 8px 4px 6px;
    border: none;
    border-radius: var(--kc-radius-m, 10px);
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    min-width: 0;
    transition: background-color 0.15s ease;
  }

  .pt-phase-btn:hover {
    background: var(--kc-hover-bg);
  }

  .pt-phase-icon {
    --mdc-icon-size: 19px;
    flex-shrink: 0;
  }

  .pt-phase-icon.is-veg {
    color: color-mix(in srgb, var(--success-color, #43a047) 82%, var(--primary-text-color));
  }

  .pt-phase-icon.is-flower {
    color: color-mix(in srgb, #f59e0b 64%, var(--primary-text-color));
  }

  .pt-phase-icon.is-post {
    color: color-mix(in srgb, var(--info-color, #039be5) 76%, var(--primary-text-color));
  }

  .pt-phase-title {
    font-size: var(--kc-font-subhead, 0.9375rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }

  .pt-phase-drill {
    /* Inherit .kc-drill-icon resting opacity (0.85) so Light & Dark contrast stay >= 3.0:1. */
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  .pt-phase-btn:hover .pt-phase-drill {
    opacity: 1;
    color: var(--pt-primary-icon);
  }

  .pt-recipe-badge {
    gap: 4px;
    padding: 3px 9px;
    line-height: 1.3;
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
    border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
  }

  .pt-recipe-badge ha-icon {
    --mdc-icon-size: 13px;
    color: color-mix(in srgb, #8b5cf6 72%, var(--primary-text-color));
  }

  /* ── Tier 2: Active Deviations Callout ─────────────────────────────────── */
  .pt-deviations {
    margin: 0 0 11px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 42%, transparent);
    border-left: 3px solid var(--warning-color, #f59e0b);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 10%, transparent);
    color: var(--primary-text-color);
  }

  .pt-dev-header {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    margin-bottom: 6px;
    color: var(--primary-text-color);
  }

  .pt-dev-header ha-icon {
    --mdc-icon-size: 16px;
    color: var(--kc-warn-accent);
    flex-shrink: 0;
  }

  .pt-dev-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .pt-dev-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 10px;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    font-variant-numeric: tabular-nums;
  }

  .pt-dev-main {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 5px;
    color: var(--primary-text-color);
  }

  .pt-dev-label {
    font-weight: 600;
  }

  .pt-dev-val {
    padding: 0 5px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--ha-card-background, #fff) 65%, transparent);
    border: 1px solid var(--kc-divider);
    font-weight: 600;
  }

  .pt-dev-meta {
    color: var(--pt-muted-on-subtle);
  }

  @container (max-width: 440px) {
    .pt-dev-list {
      gap: 6px;
    }
    .pt-dev-row {
      flex-direction: column;
      align-items: flex-start;
      gap: 1px;
    }
  }

  /* ── Tier 3a: Target Metrics Grid ──────────────────────────────────────── */
  .pt-targets-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 7px;
    margin-bottom: 12px;
  }

  .pt-targets-grid.is-cols-2 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .pt-targets-grid.is-cols-3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .pt-target-tile {
    gap: 2px;
  }

  .pt-target-head {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    color: var(--pt-muted-on-subtle);
  }

  .pt-target-head ha-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .pt-target-tile.is-temp .pt-target-head ha-icon {
    color: color-mix(in srgb, #ef6c00 76%, var(--primary-text-color));
  }

  .pt-target-tile.is-rh .pt-target-head ha-icon {
    color: color-mix(in srgb, var(--info-color, #039be5) 70%, var(--primary-text-color));
  }

  .pt-target-tile.is-vpd .pt-target-head ha-icon {
    color: color-mix(in srgb, var(--success-color, #43a047) 76%, var(--primary-text-color));
  }

  .pt-target-tile.is-dli .pt-target-head ha-icon {
    color: color-mix(in srgb, #f59e0b 64%, var(--primary-text-color));
  }

  .pt-target-val {
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .pt-target-detail {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--pt-muted-on-subtle);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  @container (max-width: 560px) {
    .pt-targets-grid,
    .pt-targets-grid.is-cols-3 {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  /* ── Tier 3b: Phase Guidance Tips & Advance Milestone ──────────────────── */
  .pt-tips-list {
    list-style: none;
    margin: 0 0 10px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .pt-tip-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }

  .pt-tip-bullet {
    width: 5px;
    height: 5px;
    margin-top: 7px;
    border-radius: 50%;
    background: var(--pt-primary-icon);
    flex-shrink: 0;
  }

  .pt-tip-body {
    min-width: 0;
    flex: 1;
  }

  /* Clean inline tabular emphasis without padded pill boxes so parentheses and hyphens flow seamlessly. */
  .pt-code {
    padding: 0;
    background: none;
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: inherit;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .pt-advance {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 0 0 10px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 28%, transparent);
    border-left: 3px solid var(--primary-color, #03a9f4);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }

  .pt-advance ha-icon {
    --mdc-icon-size: 17px;
    color: var(--pt-primary-icon);
    margin-top: 1px;
    flex-shrink: 0;
  }

  .pt-advance-body {
    min-width: 0;
    flex: 1;
  }

  .pt-advance-label {
    font-weight: 700;
  }

  /* ── Tier 3c: Dedicated Substrate Guidance ─────────────────────────────── */
  .pt-substrates {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 10px;
    padding-top: 9px;
    border-top: 1px solid var(--kc-divider);
  }

  .pt-sub-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .pt-sub-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: var(--kc-font-s);
    line-height: 1.3;
  }

  .pt-sub-head ha-icon {
    --mdc-icon-size: 16px;
    color: color-mix(in srgb, var(--info-color, #039be5) 76%, var(--primary-text-color));
    flex-shrink: 0;
  }

  .pt-sub-name {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .pt-sub-vwc {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    background: color-mix(in srgb, var(--info-color, #039be5) 11%, transparent);
    border: 1px solid color-mix(in srgb, var(--info-color, #039be5) 32%, transparent);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
  }

  .pt-sub-tip {
    margin: 0;
    padding-left: 22px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
  }

  .pt-sub-tip .pt-code {
    color: var(--primary-text-color);
  }

  /* ── Tier 4: Action Footer (builds on KC_CARD_CHROME_STYLES .kc-card-footer) ── */
  .pt-footer {
    gap: 8px 14px;
    margin-top: 10px;
    padding-top: 9px;
  }

  .pt-guide-btn ha-icon:first-child {
    --mdc-icon-size: 15px;
    color: var(--pt-primary-icon);
  }

  .pt-guide-btn .pt-guide-chev {
    --mdc-icon-size: 14px;
    opacity: 0.85;
  }

  .pt-chapter-link {
    display: inline-block;
    padding: 4px 0;
    color: var(--secondary-text-color);
    font-weight: 600;
    line-height: 1.4;
    text-decoration: none;
    transition: color 0.15s ease;
  }

  .pt-chapter-link:hover {
    color: var(--pt-primary-link);
    text-decoration: underline;
  }

  .pt-chapter-tail {
    white-space: nowrap;
  }

  .pt-chapter-tail ha-icon {
    --mdc-icon-size: 12px;
    margin-left: 4px;
    vertical-align: -2px;
    opacity: 0.85;
  }

  .pt-chapter-link:hover .pt-chapter-tail ha-icon {
    opacity: 1;
  }

  /* ── Loading Skeleton Geometry ─────────────────────────────────────────── */
  .pt-skel-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 7px;
  }

  @container (max-width: 560px) {
    .pt-skel-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .pt-skel-tile {
    height: 54px;
  }

  @media (prefers-reduced-motion: reduce) {
    .pt-phase-btn,
    .pt-phase-drill,
    .pt-chapter-link {
      transition: none;
    }
  }
`;
