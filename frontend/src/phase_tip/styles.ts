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
    display: block;
    position: relative;
    overflow: visible;
    padding: 14px 16px 13px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
    container-type: inline-size;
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

  .pt-phase-icon {
    --mdc-icon-size: 19px;
    flex-shrink: 0;
  }

  .pt-phase-icon.is-veg {
    color: var(--success-color, #43a047);
  }

  .pt-phase-icon.is-flower {
    color: #f59e0b;
  }

  .pt-phase-icon.is-post {
    color: var(--info-color, #039be5);
  }

  .pt-phase-title {
    font-size: 0.98rem;
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }

  .pt-recipe-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
    border: 1px solid color-mix(in srgb, #8b5cf6 38%, transparent);
    color: var(--primary-text-color);
  }

  .pt-recipe-badge ha-icon {
    --mdc-icon-size: 13px;
    color: #7c3aed;
  }

  .pt-phase-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }

  .pt-phase-btn:hover {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  .pt-phase-btn ha-icon {
    --mdc-icon-size: 12px;
    opacity: 0.65;
  }

  .pt-phase-btn:hover ha-icon {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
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
    color: color-mix(in srgb, var(--warning-color, #d97706) 82%, var(--primary-text-color));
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
    color: var(--secondary-text-color);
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
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m, 10px);
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
  }

  .pt-target-head {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    color: var(--secondary-text-color);
  }

  .pt-target-head ha-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .pt-target-tile.is-temp .pt-target-head ha-icon {
    color: #ef6c00;
  }

  .pt-target-tile.is-rh .pt-target-head ha-icon {
    color: var(--info-color, #039be5);
  }

  .pt-target-tile.is-vpd .pt-target-head ha-icon {
    color: var(--success-color, #43a047);
  }

  .pt-target-tile.is-dli .pt-target-head ha-icon {
    color: #f59e0b;
  }

  .pt-target-val {
    font-size: var(--kc-font-m);
    font-weight: 700;
    line-height: 1.3;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .pt-target-detail {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  @container (max-width: 560px) {
    .pt-targets-grid,
    .pt-targets-grid.is-cols-3 {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .pt-targets-fallback {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 8px;
    margin-bottom: 11px;
    padding: 7px 10px;
    border-radius: var(--kc-radius-s, 6px);
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    font-variant-numeric: tabular-nums;
  }

  .pt-targets-fallback-lbl {
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  .pt-targets-fallback-val {
    font-weight: 600;
    color: var(--primary-text-color);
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
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }

  .pt-tip-bullet {
    width: 5px;
    height: 5px;
    margin-top: 8px;
    border-radius: 50%;
    background: var(--primary-color, #03a9f4);
    opacity: 0.72;
    flex-shrink: 0;
  }

  .pt-tip-body {
    min-width: 0;
    flex: 1;
  }

  .pt-code {
    display: inline;
    padding: 0.5px 4.5px;
    border-radius: 4px;
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: 0.94em;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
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
    color: var(--primary-color, #03a9f4);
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
    color: var(--info-color, #039be5);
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

  /* ── Tier 4: Action Footer ─────────────────────────────────────────────── */
  .pt-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 14px;
    margin-top: 10px;
    padding-top: 9px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
  }

  .pt-guide-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    min-height: 30px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }

  .pt-guide-btn:hover {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
    color: var(--primary-color, #03a9f4);
  }

  .pt-guide-btn ha-icon:first-child {
    --mdc-icon-size: 15px;
    color: var(--primary-color, #03a9f4);
  }

  .pt-guide-btn .pt-guide-chev {
    --mdc-icon-size: 14px;
    opacity: 0.7;
  }

  .pt-chapter-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--secondary-text-color);
    font-weight: 600;
    line-height: 1.35;
    text-decoration: none;
    transition: color 0.15s ease;
  }

  .pt-chapter-link:hover {
    color: var(--primary-color, #03a9f4);
    text-decoration: underline;
  }

  .pt-chapter-link ha-icon {
    --mdc-icon-size: 13px;
    flex-shrink: 0;
    opacity: 0.75;
    align-self: flex-start;
    margin-top: 2px;
  }

  .pt-chapter-link:hover ha-icon {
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
    .pt-guide-btn,
    .pt-chapter-link {
      transition: none;
    }
  }
`;
