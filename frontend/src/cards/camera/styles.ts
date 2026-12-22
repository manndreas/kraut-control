/**
 * Scoped Shadow DOM styles for `custom:kraut-control-camera-card`.
 *
 * Uses HA-native design tokens, fixed 16:9 stage and 16:10 strip aspect ratios
 * (zero CLS), high-contrast Light/Dark overlays, and zero horizontal overflow
 * down to 360 px mobile viewports.
 */

import { css } from "lit";

export const CAMERA_CARD_STYLES = css`
  ha-card {
    overflow: visible;
  }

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
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }

  .cam-title {
    margin: 0;
    font-size: var(--kc-card-title-size);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cam-phase-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    white-space: nowrap;
  }

  .cam-meta-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: var(--kc-lh-tight);
  }

  .cam-meta-sep {
    opacity: 0.55;
  }

  /* Multi-camera tabs (only rendered when >= 2 cameras are configured) */
  .cam-tabs {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .cam-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 32px;
    max-width: 100%;
    padding: 4px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .cam-tab ha-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .cam-tab-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 150px;
  }

  .cam-tab-count {
    opacity: 0.72;
  }

  .cam-tab.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    border-color: var(--primary-color, #03a9f4);
    font-weight: 600;
  }

  .cam-tab.is-unavail {
    opacity: 0.72;
  }

  /* Fixed 16:9 stage prevents layout shift across live, dark-guard, and compare states. */
  .cam-stage {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    border-radius: var(--kc-radius-m);
    overflow: hidden;
    background: #11161c;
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
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 11px;
    border-radius: var(--kc-radius-pill);
    background: rgba(16, 22, 30, 0.84);
    border: 1px solid rgba(255, 255, 255, 0.22);
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: #fff;
  }

  .cam-dark-badge ha-icon {
    --mdc-icon-size: 16px;
    color: #90caf9;
  }

  .cam-dark-desc {
    margin: 0;
    max-width: 340px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: rgba(255, 255, 255, 0.9);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  }

  .cam-dark-sub {
    font-size: var(--kc-font-xs);
    color: rgba(255, 255, 255, 0.78);
  }

  .cam-dark-optin-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 4px 12px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid rgba(255, 255, 255, 0.36);
    background: rgba(20, 28, 38, 0.86);
    color: #fff;
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .cam-dark-optin-btn:hover {
    background: rgba(34, 46, 62, 0.94);
  }

  .cam-overlay-top-right {
    position: absolute;
    top: 8px;
    right: 8px;
    display: flex;
    align-items: center;
    gap: 6px;
    z-index: 2;
  }

  .cam-overlay-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    background: rgba(12, 16, 22, 0.78);
    border: 1px solid rgba(255, 255, 255, 0.18);
    color: #fff;
    font-size: var(--kc-font-xs);
    font-weight: 500;
  }

  .cam-overlay-pill ha-icon {
    --mdc-icon-size: 14px;
  }

  button.cam-overlay-pill {
    font-family: inherit;
    cursor: pointer;
  }

  button.cam-overlay-pill:hover {
    background: rgba(26, 36, 48, 0.92);
  }

  /* Side-by-side compare stage */
  .cam-compare-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    min-width: 0;
  }

  .cam-compare-pane {
    position: relative;
    aspect-ratio: 4 / 3;
    border-radius: var(--kc-radius-s);
    overflow: hidden;
    background: #11161c;
    border: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .cam-compare-pane img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .cam-compare-caption {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 6px 8px;
    background: linear-gradient(180deg, transparent 0%, rgba(10, 14, 20, 0.86) 45%);
    color: #fff;
    font-size: var(--kc-font-xs);
    line-height: 1.25;
  }

  .cam-compare-caption strong {
    font-weight: 600;
  }

  .cam-compare-climate {
    opacity: 0.86;
    font-variant-numeric: tabular-nums;
  }

  /* Action bar */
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
    gap: 4px;
    min-width: 0;
  }

  .cam-actions .kc-btn-tonal,
  .cam-actions .kc-btn-secondary {
    min-height: 34px;
    padding: 5px 10px;
    font-size: var(--kc-font-xs);
  }

  .cam-actions .kc-btn-tonal ha-icon,
  .cam-actions .kc-btn-secondary ha-icon {
    --mdc-icon-size: 16px;
  }

  .cam-spacer {
    flex: 1 1 auto;
  }

  .cam-spin {
    animation: cam-spin 0.9s linear infinite;
  }

  @keyframes cam-spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  /* Feedback toast */
  .cam-toast {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding: 7px 10px;
    border-radius: var(--kc-radius-s);
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-tight);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
  }

  .cam-toast.is-ok {
    background: color-mix(in srgb, var(--success-color, #43a047) 12%, transparent);
    border-color: color-mix(in srgb, var(--success-color, #43a047) 36%, transparent);
  }

  .cam-toast.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, transparent);
    border-color: color-mix(in srgb, var(--error-color, #e53935) 38%, transparent);
  }

  .cam-toast-main {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .cam-toast-main ha-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
  }

  .cam-toast-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .cam-toast-link {
    border: 0;
    background: transparent;
    color: var(--primary-color, #03a9f4);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    padding: 2px 4px;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  /* Recent 6-photo strip (fixed aspect ratio -> zero CLS) */
  .cam-strip {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 6px;
    min-width: 0;
  }

  @container (max-width: 440px) {
    .cam-strip {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  .cam-thumb-btn {
    position: relative;
    display: block;
    width: 100%;
    aspect-ratio: 16 / 10;
    padding: 0;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    overflow: hidden;
    cursor: pointer;
    transition: border-color 0.15s ease, transform 0.12s ease;
  }

  .cam-thumb-btn:hover {
    border-color: var(--primary-color, #03a9f4);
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
    color: var(--secondary-text-color);
  }

  .cam-thumb-placeholder ha-icon {
    --mdc-icon-size: 18px;
    opacity: 0.6;
  }

  .cam-thumb-day {
    position: absolute;
    left: 4px;
    bottom: 3px;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(12, 16, 22, 0.76);
    color: #fff;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }

  .cam-thumb-star {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: rgba(12, 16, 22, 0.76);
    color: #ffca28;
  }

  .cam-thumb-star ha-icon {
    --mdc-icon-size: 12px;
  }

  /* Lightbox modal */
  .cam-lightbox-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(8, 11, 16, 0.78);
    backdrop-filter: blur(2px);
  }

  .cam-lightbox {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: min(760px, 100%);
    max-height: 92vh;
    padding: 12px 14px;
    border-radius: var(--kc-radius-l);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    border: 1px solid var(--kc-border-strong);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.42);
    overflow: hidden;
  }

  .cam-lb-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .cam-lb-titles {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1 1 180px;
  }

  .cam-lb-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .cam-lb-sub {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .cam-lb-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .cam-lb-star.is-starred ha-icon {
    color: #f59e0b;
  }

  .cam-lb-stage {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 200px;
    max-height: 62vh;
    border-radius: var(--kc-radius-m);
    background: #0d1218;
    overflow: hidden;
  }

  .cam-lb-stage img {
    display: block;
    max-width: 100%;
    max-height: 62vh;
    object-fit: contain;
  }

  .cam-lb-note {
    margin: 0;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-xs);
    color: var(--primary-text-color);
  }

  .cam-lb-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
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

    .cam-tab,
    .cam-thumb-btn {
      transition: none;
    }
  }
`;
