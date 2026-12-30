/**
 * Scoped Shadow DOM styles for `custom:kraut-control-camera-card`.
 *
 * Adopts Home Assistant Material 3 borderless tonal surfaces, HA radii,
 * symmetric pill padding, fixed 16:9 stage and 16:10 strip aspect ratios
 * (zero CLS), high-contrast Light/Dark & Forced Colors overlays, and zero
 * horizontal overflow down to 320px/360px mobile viewports.
 */

import { css } from "lit";

export const CAMERA_CARD_STYLES = css`
  .cam-wrap {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }

  .cam-wrap > .kc-card-header {
    margin-block-end: 0;
  }

  .cam-phase-chip {
    font-weight: 500;
  }

  .cam-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px 8px;
    flex-wrap: wrap;
    min-width: 0;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    line-height: var(--kc-lh-tight);
  }

  .cam-meta-info {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 6px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .cam-meta-sep {
    opacity: 0.55;
  }

  /* Header / meta Diagnostics pill (layered on borderless M3 .kc-chip.is-ok) */
  .cam-diag-link {
    min-height: 28px;
    padding-block: 4px;
    padding-inline: 10px;
    gap: 5px;
    font-weight: 600;
    flex-shrink: 0;
    --mdc-icon-size: 14px;
  }

  .cam-diag-link .kc-drill-icon {
    --mdc-icon-size: 13px;
    margin-inline: -2px;
    color: var(--kc-ok-accent);
  }

  button.cam-diag-link:hover:not(:disabled) {
    background: color-mix(in srgb, var(--success-color, #43a047) 22%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
  }

  /* Multi-camera tabs (layered on KC_SEGMENTED_STYLES; only rendered when >= 2 cameras) */
  .cam-tabs {
    align-self: flex-start;
    max-width: 100%;
  }

  .cam-tab {
    min-width: 0;
    max-width: 100%;
  }

  .cam-tab ha-icon {
    --mdc-icon-size: 14px;
  }

  .cam-tab-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 150px;
    text-box: normal;
  }

  .cam-tab-count {
    font-weight: 500;
  }

  .cam-tab.is-unavail {
    font-style: italic;
  }

  /* Fixed 16:9 stage wrapper keeps live, dark-guard, and compare views at identical height. */
  .cam-stage-wrap {
    position: relative;
    width: 100%;
    min-width: 0;
  }

  /* Expand / details button pinned over the dark media stage (high-contrast light-on-dark scrim). */
  .cam-stage-wrap .cam-fullscreen-btn {
    position: absolute;
    bottom: 8px;
    inset-inline-end: 8px;
    z-index: 3;
    width: 32px;
    height: 32px;
    min-width: 32px;
    min-height: 32px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.42);
    background: rgba(10, 14, 20, 0.8);
    color: #fff;
    --mdc-icon-size: 18px;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      border-color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .cam-stage-wrap .cam-fullscreen-btn.is-compare {
    top: 8px;
    bottom: auto;
  }

  .cam-stage-wrap .cam-fullscreen-btn:hover:not(:disabled) {
    background: rgba(20, 28, 40, 0.94);
    border-color: rgba(255, 255, 255, 0.68);
    color: #fff;
  }

  .cam-stage-wrap .cam-fullscreen-btn:disabled {
    background: rgba(10, 14, 20, 0.62);
    border-color: rgba(255, 255, 255, 0.16);
    color: rgba(255, 255, 255, 0.48);
    opacity: 1;
  }

  .cam-stage-wrap .cam-fullscreen-btn:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 2px;
    box-shadow: 0 0 0 2px rgba(10, 14, 20, 0.9), 0 2px 6px rgba(0, 0, 0, 0.35);
  }

  .cam-stage {
    box-sizing: border-box;
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    border-radius: var(--kc-radius-m);
    overflow: hidden;
    background: #11161c;
    color-scheme: dark;
    border: none;
  }

  .cam-stage-img,
  .cam-stage ha-camera-stream {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .cam-stage-img.is-dimmed {
    opacity: 0.42;
    filter: brightness(0.75) saturate(0.75);
  }

  .cam-stage-placeholder {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 16px;
    text-align: center;
    color: rgba(255, 255, 255, 0.86);
    background: linear-gradient(155deg, #171d24 0%, #0e1318 100%);
  }

  .cam-stage-placeholder ha-icon {
    --mdc-icon-size: 30px;
    opacity: 0.82;
  }

  .cam-stage-placeholder-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .cam-dark-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    gap: 5px;
    padding: 10px 14px;
    overflow-y: auto;
    text-align: center;
    background: rgba(10, 14, 20, 0.56);
    color: #fff;
  }

  .cam-dark-badge {
    gap: 6px;
    padding-block: 4px;
    padding-inline: 11px;
    background: rgba(16, 22, 30, 0.84);
    border: 1px solid rgba(255, 255, 255, 0.22);
    font-size: var(--kc-font-s);
    color: #fff;
    --mdc-icon-size: 16px;
  }

  .cam-dark-badge ha-icon {
    color: #90caf9;
  }

  .cam-dark-desc {
    margin: 0;
    max-width: 340px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: rgba(255, 255, 255, 0.9);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
    overflow-wrap: anywhere;
  }

  .cam-dark-sub {
    font-size: var(--kc-font-xs);
    color: rgba(255, 255, 255, 0.78);
    overflow-wrap: anywhere;
  }

  .cam-dark-optin-btn {
    gap: 6px;
    border: 1px solid rgba(255, 255, 255, 0.42);
    background: rgba(20, 28, 38, 0.86);
    color: #fff;
  }

  .cam-dark-optin-btn:hover:not(:disabled) {
    border-color: rgba(255, 255, 255, 0.68);
    background: rgba(34, 46, 62, 0.94);
    color: #fff;
  }

  .cam-dark-optin-btn:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 2px;
    box-shadow: 0 0 0 2px rgba(10, 14, 20, 0.9);
  }

  .cam-overlay-top-right {
    position: absolute;
    top: 8px;
    inset-inline-end: 8px;
    max-width: calc(100% - 16px);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 6px;
    z-index: 2;
  }

  .cam-overlay-pill {
    gap: 5px;
    background: rgba(10, 14, 20, 0.8);
    border: 1px solid rgba(255, 255, 255, 0.28);
    color: #fff;
    font-weight: 500;
    --mdc-icon-size: 14px;
  }

  button.cam-overlay-pill {
    min-height: 28px;
    padding-block: 4px;
    padding-inline: 10px;
    /* Clear >= 3:1 non-text border contrast over dark media stages. */
    border: 1px solid rgba(255, 255, 255, 0.42);
  }

  button.cam-overlay-pill:hover:not(:disabled) {
    border-color: rgba(255, 255, 255, 0.68);
    background: rgba(26, 36, 48, 0.94);
    color: #fff;
  }

  button.cam-overlay-pill:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 2px;
    box-shadow: 0 0 0 2px rgba(10, 14, 20, 0.9);
  }

  /* Side-by-side compare stage locked to the exact same 16:9 height as .cam-stage for 0px CLS. */
  .cam-compare-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    width: 100%;
    aspect-ratio: 16 / 9;
    min-width: 0;
  }

  .cam-compare-pane {
    box-sizing: border-box;
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 0;
    border-radius: var(--kc-radius-s);
    overflow: hidden;
    background: #11161c;
    color-scheme: dark;
    border: none;
    min-width: 0;
  }

  button.cam-compare-pane {
    appearance: none;
    font: inherit;
    color: inherit;
    text-align: start;
    cursor: pointer;
    transition: box-shadow var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  button.cam-compare-pane:hover {
    box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.72);
  }

  button.cam-compare-pane:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
    z-index: 2;
  }

  .cam-compare-pane img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .cam-compare-pane .cam-thumb-placeholder {
    color: rgba(255, 255, 255, 0.78);
  }

  .cam-compare-caption {
    position: absolute;
    inset-inline: 0;
    bottom: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    padding: 14px 8px 6px;
    text-align: start;
    overflow-wrap: anywhere;
    pointer-events: none;
    background: linear-gradient(
      180deg,
      rgba(10, 14, 20, 0) 0%,
      rgba(10, 14, 20, 0.78) 38%,
      rgba(10, 14, 20, 0.92) 100%
    );
    color: #fff;
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
  }

  .cam-compare-caption strong {
    font-weight: 600;
  }

  .cam-compare-climate {
    color: rgba(255, 255, 255, 0.88);
    font-variant-numeric: tabular-nums;
  }

  /* Compact M3 tonal action pill row: single-row on desktop, symmetrical 2x2 grid at <= 440px. */
  .cam-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .cam-action-group {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .cam-action-group kc-tooltip {
    --kc-tip-gap: 0px;
    flex-shrink: 0;
  }

  .cam-actions .kc-btn-tonal,
  .cam-actions .kc-btn-secondary {
    min-height: 34px;
    padding-block: 6px;
    padding-inline: 9px;
    gap: 5px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
  }

  .cam-actions [data-action="capture-snapshot"] {
    min-width: 92px;
  }

  .cam-actions [data-action="toggle-compare"] {
    min-width: 94px;
  }

  .cam-actions .kc-btn-tonal ha-icon,
  .cam-actions .kc-btn-secondary ha-icon {
    --mdc-icon-size: 16px;
  }

  .cam-actions button > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-box: normal;
  }

  .cam-actions .kc-btn-secondary ha-icon.cam-journal-chev {
    --mdc-icon-size: 13px;
    margin-inline: -3px -2px;
    color: currentColor;
    opacity: 0.85;
  }

  .cam-actions .kc-btn-secondary:hover:not(:disabled) ha-icon.cam-journal-chev {
    opacity: 1;
  }

  @container (max-width: 440px) {
    .cam-actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      align-items: center;
    }

    .cam-actions .cam-action-group {
      display: flex;
      width: 100%;
      min-width: 0;
    }

    .cam-actions .kc-btn-tonal,
    .cam-actions .kc-btn-secondary {
      flex: 1 1 0%;
      width: 100%;
      min-width: 0;
    }
  }

  .cam-spin {
    animation: cam-spin 0.9s linear infinite;
  }

  @keyframes cam-spin {
    from {
      rotate: 0deg;
    }
    to {
      rotate: 360deg;
    }
  }

  /* Non-overlapping dismissible confirmation banner positioned cleanly above the stage. */
  .cam-toast {
    margin-top: 0;
    align-items: center;
    flex-wrap: wrap;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-tight);
    animation: kc-panel-in var(--kc-dur-enter, 180ms)
      var(--kc-ease-out, cubic-bezier(0, 0, 0.2, 1)) backwards;
  }

  .cam-toast-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    max-width: 100%;
  }

  .cam-toast-link {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    margin: 0;
    border: 0;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--kc-primary-ink);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    padding: 2px 6px;
    text-decoration: underline;
    text-underline-offset: 2px;
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .cam-toast-link:hover:not(:disabled) {
    background: var(--kc-state-hover);
  }

  /* Recent 6-photo strip (fixed aspect ratio -> zero CLS).
     Keep 4 or 5 thumbnails on one balanced row instead of leaving a ragged 3 + 2 blank corner. */
  .cam-strip {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 6px;
    list-style: none;
    margin: 0;
    padding: 0;
    min-width: 0;
  }

  .cam-strip:has(> :nth-child(5):last-child) {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }

  .cam-strip-item {
    min-width: 0;
  }

  @container (max-width: 440px) {
    .cam-strip {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .cam-strip:has(> :nth-child(5):last-child) {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }

    .cam-strip:has(> :nth-child(4):last-child) {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }

  @container (max-width: 400px) {
    .cam-strip:has(> :nth-child(5):last-child) .cam-thumb-btn {
      aspect-ratio: 4 / 3;
    }

    .cam-strip:has(> :nth-child(5):last-child) .cam-thumb-star {
      top: 2px;
      inset-inline-end: 2px;
    }

    .cam-strip:has(> :nth-child(5):last-child) .cam-thumb-day {
      inset-inline-start: 3px;
      bottom: 2px;
    }
  }

  .cam-thumb-btn {
    appearance: none;
    box-sizing: border-box;
    position: relative;
    display: block;
    width: 100%;
    aspect-ratio: 16 / 10;
    margin: 0;
    padding: 0;
    border-radius: var(--kc-radius-s);
    border: 2px solid transparent;
    background: var(--kc-surface-tonal);
    font: inherit;
    overflow: hidden;
    cursor: pointer;
    transition: border-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .cam-thumb-btn:hover,
  .cam-thumb-btn[aria-current="true"] {
    border-color: var(--kc-primary-accent);
  }

  .cam-thumb-btn img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .cam-thumb-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--kc-subtle-muted);
  }

  .cam-thumb-placeholder ha-icon {
    --mdc-icon-size: 18px;
  }

  .cam-thumb-day {
    position: absolute;
    inset-inline-start: 4px;
    bottom: 3px;
    padding: 1px 5px;
    border-radius: 5px;
    background: rgba(10, 14, 20, 0.8);
    color: #fff;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }

  .cam-thumb-star {
    position: absolute;
    top: 3px;
    inset-inline-end: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: rgba(10, 14, 20, 0.8);
    color: #ffca28;
  }

  .cam-thumb-star ha-icon {
    --mdc-icon-size: 12px;
  }

  /* Lightbox extras (extends KC_MEDIA_LIGHTBOX_STYLES) */
  .cam-lb-star.is-starred ha-icon {
    color: #a96d12;
    color: color-mix(in srgb, #f59e0b 65%, var(--primary-text-color, #212121));
  }

  .cam-lb-alert {
    margin: 8px 16px 0;
    align-items: center;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-tight);
  }

  /* Skeleton state */
  .cam-skel-stage {
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 9;
    border-radius: var(--kc-radius-m);
  }

  .cam-skel-row {
    flex: 1 1 auto;
    max-width: 55%;
    height: 20px;
    border-radius: var(--kc-radius-s);
  }

  @media (pointer: coarse) {
    .cam-diag-link,
    .cam-toast-link,
    .cam-actions .kc-btn-tonal,
    .cam-actions .kc-btn-secondary {
      min-height: 40px;
    }

    .cam-stage-wrap .cam-fullscreen-btn {
      width: 40px;
      height: 40px;
      min-width: 40px;
      min-height: 40px;
    }

    button.cam-overlay-pill {
      min-height: 40px;
    }
  }

  @media (forced-colors: active) {
    .cam-stage,
    .cam-compare-pane {
      border: 1px solid CanvasText;
    }

    button.cam-compare-pane,
    .cam-thumb-btn,
    .cam-stage-wrap .cam-fullscreen-btn,
    .cam-dark-optin-btn,
    button.cam-overlay-pill {
      border: 1px solid ButtonBorder;
    }

    .cam-thumb-btn[aria-current="true"] {
      border: 2px solid Highlight;
    }

    .cam-stage-wrap .cam-fullscreen-btn:disabled {
      border-color: GrayText;
      color: GrayText;
    }

    .cam-dark-badge,
    .cam-overlay-pill,
    .cam-thumb-day,
    .cam-thumb-star {
      border: 1px solid CanvasText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .cam-spin,
    .cam-toast {
      animation: none;
    }

    .cam-thumb-btn,
    .cam-toast-link,
    button.cam-compare-pane,
    .cam-stage-wrap .cam-fullscreen-btn {
      transition: none;
    }
  }
`;
