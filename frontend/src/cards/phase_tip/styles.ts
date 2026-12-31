/**
 * Material 3 styles for `custom:kraut-control-phase-tip-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` with shared `KC_TOKENS` and
 * `KC_CARD_CHROME_STYLES`:
 * - Tier 0: Optional HA-native header bar (`36px` `.kc-icon-badge` + `<h2>`)
 * - Tier 1: Active phase title + optional recipe badge + clickable Phase trigger
 * - Tier 2: Active deviations hybrid callout banner (`--kc-tint-warn` + 3px accent)
 * - Tier 3a: Compact borderless tonal targets summary strip (`tabular-nums`, MDI icons)
 * - Tier 3b: Clean inline-Markdown phase tips + highlighted "When to advance" strip
 * - Tier 3c: Dedicated substrate watering / VWC section
 * - Tier 4: Action footer (in-app Field Guide jump + external handbook chapter link)
 */

import { css } from "lit";

export const PHASE_TIP_STYLES = css`
  ha-card {
    padding: 14px 16px;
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
    border-radius: var(--kc-radius-m);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .pt-phase-btn:hover {
    background: var(--kc-state-hover);
  }

  .pt-phase-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 19px;
    height: 19px;
    line-height: 1;
    --mdc-icon-size: 19px;
    flex-shrink: 0;
  }

  .pt-phase-icon.is-veg {
    color: color-mix(in srgb, var(--success-color, #43a047) 82%, var(--primary-text-color, #212121));
  }

  .pt-phase-icon.is-flower {
    color: color-mix(
      in srgb,
      var(--kc-accent-amber, #f59e0b) 64%,
      var(--primary-text-color, #212121)
    );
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

  /* Resting opacity & reduced-motion-safe transition come from .kc-drill-icon. */
  .pt-phase-btn:hover .pt-phase-drill {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .pt-recipe-badge {
    gap: 4px;
    background: color-mix(
      in srgb,
      var(--kc-accent-violet, #8b5cf6) 14%,
      var(--kc-surface-card, #fff)
    );
  }

  .pt-recipe-badge span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .pt-recipe-badge ha-icon {
    --mdc-icon-size: 13px;
    color: color-mix(
      in srgb,
      var(--kc-accent-violet, #8b5cf6) 72%,
      var(--primary-text-color, #212121)
    );
  }

  /* ── Tier 2: Active Deviations Hybrid Callout ──────────────────────────── */
  .pt-deviations {
    box-sizing: border-box;
    margin: 0 0 11px;
    padding: 8px 10px;
    border: none;
    border-radius: var(--kc-radius-s);
    /* AA-mixed amber clears >= 3:1 on Light cards (raw --warning-color sits at 1.96:1). */
    border-inline-start: 3px solid var(--kc-warn-accent);
    background: var(--kc-tint-warn);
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
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    line-height: 1;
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
    padding: 1px 6px;
    border-radius: 6px;
    /* Use --kc-surface-card so Dark themes defining only --card-background-color never fall back to #fff. */
    background: color-mix(in srgb, var(--kc-surface-card, #fff) 72%, transparent);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .pt-dev-meta {
    min-width: 0;
    max-width: 100%;
    color: var(--kc-subtle-muted);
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

  /* ── Tier 3a: Compact Borderless Tonal Targets Summary ─────────────────── */
  .pt-targets-summary {
    box-sizing: border-box;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    margin-bottom: 12px;
    padding: 9px 12px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    min-width: 0;
  }

  .pt-target-item {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
  }

  .pt-target-item ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    align-self: center;
    width: 14px;
    height: 14px;
    line-height: 1;
    --mdc-icon-size: 14px;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .pt-target-item.is-temp ha-icon {
    color: color-mix(in srgb, #ef6c00 76%, var(--primary-text-color, #212121));
  }

  .pt-target-item.is-rh ha-icon {
    color: var(--kc-info-accent);
  }

  .pt-target-item.is-vpd ha-icon {
    color: color-mix(in srgb, var(--success-color, #43a047) 76%, var(--primary-text-color, #212121));
  }

  .pt-target-item.is-dli ha-icon {
    color: color-mix(
      in srgb,
      var(--kc-accent-amber, #f59e0b) 64%,
      var(--primary-text-color, #212121)
    );
  }

  .pt-target-lbl {
    min-width: 0;
    color: var(--kc-subtle-muted);
    font-weight: 500;
    overflow-wrap: anywhere;
  }

  .pt-target-val {
    min-width: 0;
    font-weight: 600;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .pt-target-detail {
    min-width: 0;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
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
    background: var(--kc-primary-accent);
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
    padding: 9px 11px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: var(--kc-active-fill);
    /* AA-mixed primary clears >= 3:1 on Light cards (raw --primary-color sits at 2.63:1). */
    border-inline-start: 3px solid var(--kc-primary-accent);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }

  .pt-advance ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    line-height: 1;
    --mdc-icon-size: 17px;
    color: var(--kc-primary-accent);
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
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    line-height: 1;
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
    color: var(--kc-subtle-muted);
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
    color: var(--kc-primary-accent);
  }

  .pt-guide-btn .pt-guide-chev {
    --mdc-icon-size: 14px;
  }

  .pt-guide-btn:hover .pt-guide-chev {
    opacity: 1;
    color: var(--kc-primary-accent);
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
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--kc-primary-ink);
    font: inherit;
    font-weight: 600;
    line-height: 1.4;
    text-align: start;
    text-decoration: none;
    overflow-wrap: anywhere;
    cursor: pointer;
    transition: color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .pt-chapter-link:hover {
    /* Deepen link accent on hover so contrast strengthens in both Light (>= 6.7:1) and Dark (>= 8.9:1). */
    color: color-mix(in srgb, var(--primary-color, #03a9f4) 44%, var(--primary-text-color, #212121));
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
    transition: opacity var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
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
  .pt-skel-summary {
    height: 44px;
    border-radius: var(--kc-radius-m);
  }

  @media (forced-colors: active) {
    .pt-deviations,
    .pt-advance {
      border: 1px solid CanvasText;
      border-inline-start-width: 3px;
    }

    .pt-targets-summary,
    .pt-dev-val {
      border: 1px solid CanvasText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .pt-phase-btn,
    .pt-chapter-link,
    .pt-chapter-tail ha-icon {
      transition: none;
    }
  }
`;
