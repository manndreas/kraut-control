/**
 * Scoped Shadow DOM styles for `custom:kraut-control-camera-card`.
 *
 * Uses HA-native design tokens, fixed 16:9 stage and 16:10 strip aspect ratios
 * (zero CLS), high-contrast Light/Dark overlays, and zero horizontal overflow
 * down to 360 px mobile viewports.
 */

import { css } from "lit";

export const CAMERA_CARD_STYLES = css`
  .cam-wrap {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }

  .cam-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .cam-head-left {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    flex: 1 1 160px;
  }

  .cam-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex-wrap: wrap;
  }

  .cam-title-icon {
    --mdc-icon-size: 18px;
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }

  .cam-title {
    margin: 0;
    font-size: var(--kc-card-title-size);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
    color: var(--secondary-text-color);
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

  .cam-diag-link {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    max-width: 100%;
    margin: 0;
    /* +1px top / -1px bottom optical offset counters Roboto's cap-to-baseline bias. */
    padding-block: 4px 2px;
    padding-inline: 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }

  .cam-diag-link ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    flex-shrink: 0;
    transform: translateY(-1px);
  }

  .cam-diag-link ha-icon:not(.kc-drill-icon) {
    color: var(--kc-primary-icon);
  }

  .cam-diag-link .kc-drill-icon {
    --mdc-icon-size: 13px;
    margin-inline: -2px;
    color: currentColor;
  }

  .cam-diag-link:hover:not(:disabled) {
    border-color: var(--kc-primary-icon);
    background: var(--kc-hover-bg);
    color: var(--kc-primary-text);
  }

  .cam-diag-link:hover:not(:disabled) .kc-drill-icon {
    opacity: 1;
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
  }

  .cam-tab-count {
    font-weight: 500;
  }

  .cam-tab.is-unavail {
    font-style: italic;
  }

  /* Fixed 16:9 stage wrapper keeps live, dark-guard, compare, and overlay toast at identical height. */
  .cam-stage-wrap {
    position: relative;
    width: 100%;
    min-width: 0;
  }

  /* Fullscreen detail button pinned over the dark media stage (Appendix A light-on-dark scrim). */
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
    transition: background-color 0.15s ease, border-color 0.15s ease;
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
    border: 1px solid var(--kc-divider);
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
    padding-block: 5px 3px;
    padding-inline: 11px;
    background: rgba(16, 22, 30, 0.84);
    border-color: rgba(255, 255, 255, 0.22);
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
    border-color: rgba(255, 255, 255, 0.42);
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
    border-color: rgba(255, 255, 255, 0.28);
    color: #fff;
    font-weight: 500;
    --mdc-icon-size: 14px;
  }

  button.cam-overlay-pill {
    min-height: 28px;
    padding-block: 5px 3px;
    padding-inline: 10px;
    /* Clear >= 3:1 non-text border contrast over dark media stages. */
    border-color: rgba(255, 255, 255, 0.42);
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
    height: 100%;
    border-radius: var(--kc-radius-s);
    overflow: hidden;
    background: #11161c;
    color-scheme: dark;
    border: 1px solid var(--kc-divider);
    min-width: 0;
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

  /* Action bar: 6px gaps keep all 5 controls on one row at 560px; 8px inside .cam-action-group clears <kc-tooltip>'s -7px halo. */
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
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  /* Preserve >= 8px gap after a <kc-tooltip> trigger so its -7px touch halo never overlaps the next button. */
  .cam-action-group:has(kc-tooltip) {
    margin-inline-end: 2px;
  }

  .cam-action-group kc-tooltip {
    --kc-tip-gap: 0px;
    flex-shrink: 0;
  }

  .cam-actions .kc-btn-tonal,
  .cam-actions .kc-btn-secondary {
    min-height: 34px;
    padding-block: 6px 4px;
    padding-inline: 8px;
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
      margin-inline-end: 0;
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

  /* Animate individual rotate so button icons keep their translateY(-1px) optical offset. */
  @keyframes cam-spin {
    from {
      rotate: 0deg;
    }
    to {
      rotate: 360deg;
    }
  }

  /* Overlay feedback toast inside .cam-stage-wrap so snapshot confirmation causes 0px CLS. */
  .cam-toast {
    position: absolute;
    inset-inline: 8px;
    bottom: 8px;
    z-index: 4;
    margin-top: 0;
    max-height: calc(100% - 16px);
    overflow-y: auto;
    align-items: center;
    flex-wrap: wrap;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-tight);
    background: var(--kc-surface-card, #fff);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
  }

  /* Override translucent .kc-alert tints with opaque card mixes so text stays AA over dark/bright camera frames. */
  .cam-toast.is-ok {
    background: color-mix(in srgb, var(--success-color, #43a047) 11%, var(--kc-surface-card, #fff));
    border-color: color-mix(
      in srgb,
      var(--success-color, #43a047) 42%,
      var(--kc-surface-card, #fff)
    );
    border-inline-start-color: var(--success-color, #43a047);
  }

  .cam-toast.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 11%, var(--kc-surface-card, #fff));
    border-color: color-mix(
      in srgb,
      var(--error-color, #e53935) 42%,
      var(--kc-surface-card, #fff)
    );
    border-inline-start-color: var(--error-color, #e53935);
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
    color: var(--kc-primary-text);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    padding: 2px 6px;
    text-decoration: underline;
    text-underline-offset: 2px;
    transition: background-color 0.15s ease;
  }

  .cam-toast-link:hover:not(:disabled) {
    background: var(--kc-hover-bg);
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
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    font: inherit;
    overflow: hidden;
    cursor: pointer;
    transition: border-color 0.15s ease;
  }

  .cam-thumb-btn:hover {
    border-color: var(--kc-primary-icon);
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
    color: var(--kc-text-muted);
  }

  .cam-thumb-placeholder ha-icon {
    --mdc-icon-size: 18px;
  }

  .cam-thumb-day {
    position: absolute;
    inset-inline-start: 4px;
    bottom: 3px;
    padding: 1px 5px;
    border-radius: 4px;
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
    margin: 8px 14px 0;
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
    width: 55%;
    height: 24px;
    border-radius: var(--kc-radius-s);
  }

  @media (prefers-reduced-motion: reduce) {
    .cam-spin {
      animation: none;
    }

    .cam-thumb-btn,
    .cam-diag-link,
    .cam-toast-link,
    .cam-stage-wrap .cam-fullscreen-btn {
      transition: none;
    }
  }
`;
