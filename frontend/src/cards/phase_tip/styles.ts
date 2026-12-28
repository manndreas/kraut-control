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
    gap: 7px;
    min-width: 0;
    max-width: 100%;
  }

  .pt-phase-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    min-height: 32px;
    margin: 0;
    /* Compensate start padding so the clickable phase icon aligns flush with card content. */
    margin-inline-start: -6px;
    padding-block: 4px;
    padding-inline: 6px 8px;
    border: none;
    border-radius: var(--kc-radius-m, 10px);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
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
    color: color-mix(in srgb, var(--success-color, #43a047) 82%, var(--primary-text-color, #212121));
  }

  .pt-phase-icon.is-flower {
    color: color-mix(in srgb, #f59e0b 64%, var(--primary-text-color, #212121));
  }

  .pt-phase-icon.is-post {
    color: var(--kc-info-accent);
  }

  .pt-phase-title {
    min-width: 0;
    font-size: var(--kc-font-subhead, 0.9375rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  /* Resting opacity (0.85) & reduced-motion-safe transition come from .kc-drill-icon. */
  .pt-phase-btn:hover .pt-phase-drill {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .pt-recipe-badge {
    gap: 4px;
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
    border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
  }

  .pt-recipe-badge span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .pt-recipe-badge ha-icon {
    --mdc-icon-size: 13px;
    color: color-mix(in srgb, #8b5cf6 72%, var(--primary-text-color, #212121));
  }

  /* ── Tier 2: Active Deviations Callout ─────────────────────────────────── */
  .pt-deviations {
    box-sizing: border-box;
    margin: 0 0 11px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 42%, transparent);
    /* AA-mixed amber clears >= 3:1 on Light cards (raw --warning-color sits at 1.96:1). */
    border-inline-start: 3px solid var(--kc-warn-accent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 10%, transparent);
    color: var(--primary-text-color);
  }

  .pt-dev-header {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    margin-bottom: 6px;
    color: var(--primary-text-color);
  }

  .pt-dev-header span {
    min-width: 0;
    overflow-wrap: anywhere;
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
    min-width: 0;
  }

  .pt-dev-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 10px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    font-variant-numeric: tabular-nums;
  }

  .pt-dev-main {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 5px;
    min-width: 0;
    max-width: 100%;
    color: var(--primary-text-color);
  }

  .pt-dev-label {
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .pt-dev-val {
    max-width: 100%;
    padding: 0 5px;
    border-radius: 4px;
    /* Use --kc-surface-card so Dark themes defining only --card-background-color never fall back to #fff. */
    background: color-mix(in srgb, var(--kc-surface-card, #fff) 65%, transparent);
    border: 1px solid var(--kc-divider);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .pt-dev-meta {
    min-width: 0;
    max-width: 100%;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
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
    min-width: 0;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    color: var(--kc-text-muted);
  }

  .pt-target-head span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .pt-target-head ha-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .pt-target-tile.is-temp .pt-target-head ha-icon {
    color: color-mix(in srgb, #ef6c00 76%, var(--primary-text-color, #212121));
  }

  .pt-target-tile.is-rh .pt-target-head ha-icon {
    color: var(--kc-info-accent);
  }

  .pt-target-tile.is-vpd .pt-target-head ha-icon {
    color: color-mix(in srgb, var(--success-color, #43a047) 76%, var(--primary-text-color, #212121));
  }

  .pt-target-tile.is-dli .pt-target-head ha-icon {
    color: color-mix(in srgb, #f59e0b 64%, var(--primary-text-color, #212121));
  }

  .pt-target-val {
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .pt-target-detail {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--kc-text-muted);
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
    background: var(--kc-primary-icon);
    flex-shrink: 0;
  }

  .pt-tip-body {
    min-width: 0;
    flex: 1;
    overflow-wrap: anywhere;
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
    box-sizing: border-box;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 0 0 10px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 28%, transparent);
    /* AA-mixed primary clears >= 3:1 on Light cards (raw --primary-color sits at 2.63:1). */
    border-inline-start: 3px solid var(--kc-primary-icon);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }

  .pt-advance ha-icon {
    --mdc-icon-size: 17px;
    color: var(--kc-primary-icon);
    margin-top: 1px;
    flex-shrink: 0;
  }

  .pt-advance-body {
    min-width: 0;
    flex: 1;
    overflow-wrap: anywhere;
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
    min-width: 0;
  }

  .pt-sub-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-s);
    line-height: 1.3;
  }

  .pt-sub-head ha-icon {
    --mdc-icon-size: 16px;
    color: var(--kc-info-accent);
    flex-shrink: 0;
  }

  .pt-sub-name {
    min-width: 0;
    font-weight: 600;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .pt-sub-vwc {
    white-space: nowrap;
  }

  .pt-sub-tip {
    min-width: 0;
    margin: 0;
    padding-inline-start: 22px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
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

  .pt-guide-btn span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .pt-guide-btn ha-icon:first-child {
    color: var(--kc-primary-icon);
  }

  .pt-guide-btn .pt-guide-chev {
    --mdc-icon-size: 14px;
  }

  .pt-guide-btn:hover .pt-guide-chev {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .pt-chapter-link {
    appearance: none;
    box-sizing: border-box;
    display: inline-block;
    min-width: 0;
    max-width: 100%;
    min-height: 24px;
    margin: 0;
    padding-block: 4px;
    padding-inline: 0;
    border: none;
    border-radius: var(--kc-radius-s, 6px);
    background: transparent;
    color: var(--kc-primary-text);
    font: inherit;
    font-weight: 600;
    line-height: 1.4;
    text-align: start;
    text-decoration: none;
    overflow-wrap: anywhere;
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .pt-chapter-link:hover {
    /* Deepen link accent on hover so contrast strengthens in both Light (>= 6.7:1) and Dark (>= 8.9:1). */
    color: color-mix(in srgb, var(--primary-color, #03a9f4) 48%, var(--primary-text-color, #212121));
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .pt-chapter-tail {
    white-space: nowrap;
  }

  .pt-chapter-tail ha-icon {
    --mdc-icon-size: 12px;
    margin-inline-start: 4px;
    vertical-align: -2px;
    color: currentColor;
    opacity: 0.85;
    transition: opacity 0.15s ease;
  }

  .pt-chapter-link:hover .pt-chapter-tail ha-icon {
    opacity: 1;
  }

  :host(:dir(rtl)) .pt-guide-chev,
  :host(:dir(rtl)) .pt-chapter-tail ha-icon[icon="mdi:chevron-right"],
  :host(:dir(rtl)) .pt-advance ha-icon {
    scale: -1 1;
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
    height: 68px;
  }

  @media (prefers-reduced-motion: reduce) {
    .pt-phase-btn,
    .pt-chapter-link,
    .pt-chapter-tail ha-icon {
      transition: none;
    }
  }
`;
