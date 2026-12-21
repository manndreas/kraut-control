/**
 * Lazy-loaded CSS for the Field Guide Leaf Diagnostics & Pest Triage tab.
 */

import { css } from "lit";

export const DIAGNOSTICS_TAB_STYLES = css`
  .diag-step-label {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--secondary-text-color);
    margin: 0 0 6px;
  }
  .diag-zone-section {
    margin-bottom: 4px;
  }
  .diag-zone-bar {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .diag-zone-svg-wrap {
    width: 44px;
    height: 54px;
    padding: 3px;
    box-sizing: border-box;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .diag-zone-svg-wrap .zone-svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .diag-zone-seg {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
  }
  .diag-zone-btn {
    flex: 1 1 auto;
    min-height: 36px;
    padding: 5px 8px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
    text-align: center;
  }
  @container (max-width: 560px) {
    .diag-zone-section {
      display: grid;
      grid-template-columns: auto 1fr;
      grid-template-areas:
        "svg label"
        "seg seg";
      align-items: center;
      gap: 6px 8px;
    }
    .diag-zone-section .diag-step-label {
      grid-area: label;
      margin: 0;
    }
    .diag-zone-bar {
      display: contents;
    }
    .diag-zone-svg-wrap {
      grid-area: svg;
      width: 32px;
      height: 40px;
      padding: 2px;
      border-radius: var(--kc-radius-s);
    }
    .diag-zone-seg {
      grid-area: seg;
      width: 100%;
      box-sizing: border-box;
    }
    .diag-zone-btn {
      white-space: normal;
      min-height: 32px;
      padding: 4px 7px;
      line-height: 1.2;
    }
  }
  .diag-workspace {
    display: grid;
    grid-template-columns: minmax(248px, 34%) minmax(0, 1fr);
    gap: 14px;
    align-items: start;
    margin-top: 12px;
  }
  .diag-sym-col {
    min-width: 0;
  }
  .diag-sym-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .diag-sym-head .diag-step-label {
    margin: 0;
  }
  .diag-sym-counter {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .diag-sym-strip-wrap {
    position: relative;
  }
  .diag-sym-scroll {
    display: none;
  }
  .diag-sym-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border-top: 1px solid var(--kc-divider);
    padding-top: 6px;
  }
  .diag-sym-item {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 9px;
    border-radius: var(--kc-radius-m);
    border: 1px solid transparent;
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  .diag-sym-item:hover:not(.active) {
    background: var(--kc-hover-bg);
  }
  .diag-sym-item.active {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 44%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
  }
  .diag-sym-thumb {
    width: 50px;
    height: 40px;
    flex-shrink: 0;
    display: block;
  }
  .diag-sym-thumb .symptom-svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .diag-sym-label {
    font-size: var(--kc-font-s);
    line-height: 1.35;
    font-weight: 500;
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: break-word;
  }
  .diag-sym-item.active .diag-sym-label {
    font-weight: 600;
  }
  @container (max-width: 679px) {
    .diag-workspace {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
      margin-top: 10px;
    }
    .diag-sym-col,
    .diag-sym-strip-wrap {
      width: 100%;
      max-width: 100%;
      min-width: 0;
    }
    .diag-sym-list {
      flex-direction: row;
      align-items: stretch;
      gap: 8px;
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
      scroll-snap-type: x proximity;
      scroll-padding-inline: 28px;
      border-top: none;
      padding: 2px 0 4px;
    }
    .diag-sym-list::-webkit-scrollbar {
      display: none;
    }
    .diag-sym-item {
      flex: 0 0 auto;
      width: clamp(210px, 74cqi, 252px);
      scroll-snap-align: center;
      padding: 7px 10px;
      border: 1px solid var(--kc-divider);
      background: var(--kc-surface-subtle);
    }
    .diag-sym-item.active {
      border-color: var(--primary-color, #03a9f4);
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 13%, var(--kc-surface-card));
    }
    .diag-sym-scroll {
      appearance: none;
      position: absolute;
      top: 2px;
      bottom: 4px;
      z-index: 2;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      padding: 0;
      border: none;
      color: var(--secondary-text-color);
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      --mdc-icon-size: 18px;
      transition: opacity 0.15s ease, color 0.15s ease;
    }
    .diag-sym-scroll-left {
      left: 0;
      justify-content: flex-start;
      padding-left: 2px;
      border-radius: var(--kc-radius-m) 0 0 var(--kc-radius-m);
      background: linear-gradient(to right, var(--kc-surface-card) 64%, transparent);
    }
    .diag-sym-scroll-right {
      right: 0;
      justify-content: flex-end;
      padding-right: 2px;
      border-radius: 0 var(--kc-radius-m) var(--kc-radius-m) 0;
      background: linear-gradient(to left, var(--kc-surface-card) 64%, transparent);
    }
    .diag-sym-strip-wrap.can-scroll-left .diag-sym-scroll-left,
    .diag-sym-strip-wrap.can-scroll-right .diag-sym-scroll-right {
      opacity: 1;
      pointer-events: auto;
    }
    .diag-sym-scroll:hover {
      color: var(--primary-text-color);
    }
  }
  .status-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  .result-box {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    border-radius: 12px;
    padding: 16px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    margin-top: 10px;
  }
  .result-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  .eyebrow {
    font-size: var(--kc-font-s, 0.8125rem);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
  }
  .result-title {
    font-size: var(--kc-font-l, 1rem);
    font-weight: 600;
  }
  .result-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .diag-detail {
    margin-top: 0;
    padding: 14px 16px;
    border: 1px solid var(--kc-divider);
    border-radius: var(--kc-radius-l);
    background: var(--kc-surface-subtle);
    min-width: 0;
  }
  @container (max-width: 520px) {
    .diag-detail {
      padding: 12px;
    }
  }
  .diag-detail-header {
    margin-bottom: 10px;
    align-items: flex-start;
  }
  .diag-detail-title-wrap {
    min-width: 0;
    flex: 1 1 200px;
  }
  .diag-detail .eyebrow {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    margin-bottom: 2px;
  }
  .diag-detail .result-title {
    line-height: var(--kc-lh-tight);
  }
  .diag-tag-badge {
    align-self: flex-start;
    flex-shrink: 0;
  }
  .diag-overview {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    margin: 0 0 12px;
  }
  .diag-why-col {
    flex: 1;
    min-width: 0;
  }
  .diag-section {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }
  .diag-section-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    margin: 0 0 6px;
    --mdc-icon-size: 16px;
  }
  .diag-section-head ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .diag-body-text {
    margin: 0;
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }
  .diag-check-list {
    margin: 6px 0 0;
    padding-left: 18px;
    font-size: var(--kc-font-m);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }
  .diag-check-list li {
    margin-bottom: 4px;
  }
  .diag-check-list li:last-child {
    margin-bottom: 0;
  }
  .diag-action-box {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 28%, var(--kc-divider));
    border-left: 3px solid var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, var(--kc-surface-card));
  }
  .diag-confused {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }
  .diag-muted-head,
  .diag-muted-head ha-icon {
    color: var(--secondary-text-color);
  }
  .diag-muted-text {
    color: var(--secondary-text-color);
    font-size: var(--kc-font-s);
  }
  .diag-result-footer {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .diag-note-row {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    --mdc-icon-size: 16px;
  }
  .diag-note-row ha-icon {
    color: var(--success-color, #43a047);
    flex-shrink: 0;
    margin-top: 1px;
  }
  .diag-footer-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  .diag-ask-ai-btn {
    max-width: 100%;
  }
  .diag-chapter-link {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 32px;
    color: var(--primary-color, #03a9f4);
    font-size: var(--kc-font-s);
    font-weight: 600;
    text-decoration: none;
    --mdc-icon-size: 15px;
  }
  .diag-chapter-link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .diag-chapter-link .diag-chapter-icon {
    flex-shrink: 0;
  }
  .diag-chapter-link .diag-ext-icon {
    --mdc-icon-size: 12px;
    opacity: 0.65;
    flex-shrink: 0;
    transition: opacity 0.15s ease;
  }
  .diag-chapter-link:hover .diag-ext-icon {
    opacity: 1;
  }
  .diag-live-strip {
    margin: 6px 0 8px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: color-mix(in srgb, var(--primary-text-color) 3%, var(--kc-surface-card));
  }
  .diag-live-head {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--secondary-text-color);
    margin-bottom: 7px;
    --mdc-icon-size: 15px;
  }
  .diag-live-head ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
    margin-top: 0.5px;
  }
  .diag-live-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .diag-live-chip {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 6px;
    max-width: 100%;
    min-height: 30px;
    padding: 4px 9px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    text-align: left;
    --mdc-icon-size: 14px;
  }
  .diag-live-chip.is-clickable {
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .diag-live-chip.is-clickable:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, var(--kc-surface-card));
  }
  .diag-live-chip.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 38%, var(--kc-divider));
  }
  .diag-live-chip.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, var(--kc-surface-card));
  }
  .diag-live-chip.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #db4437) 48%, transparent);
    background: color-mix(in srgb, var(--error-color, #db4437) 11%, var(--kc-surface-card));
  }
  .diag-live-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--secondary-text-color);
    opacity: 0.5;
  }
  .diag-live-chip.is-ok .diag-live-dot {
    background: var(--success-color, #43a047);
    opacity: 1;
  }
  .diag-live-status-icon {
    flex-shrink: 0;
  }
  .diag-live-chip.is-ok .diag-live-status-icon {
    color: var(--success-color, #43a047);
  }
  .diag-live-chip.is-warn .diag-live-status-icon {
    color: var(--warning-color, #ffa600);
  }
  .diag-live-chip.is-danger .diag-live-status-icon {
    color: var(--error-color, #db4437);
  }
  .diag-live-label {
    color: var(--secondary-text-color);
    font-weight: 500;
  }
  .diag-live-val {
    color: var(--primary-text-color);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .diag-live-ext {
    --mdc-icon-size: 12px;
    color: var(--secondary-text-color);
    opacity: 0.55;
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .diag-live-chip.is-clickable:hover .diag-live-ext {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }
  .symptom-svg-card {
    width: 132px;
    flex-shrink: 0;
    text-align: center;
  }
  .symptom-svg {
    display: block;
    margin: 0 auto;
    max-width: 100%;
    height: auto;
  }
  .symptom-svg-caption {
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
    margin-top: 5px;
  }
  @container (max-width: 460px) {
    .diag-overview {
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
    }
    .symptom-svg-card {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 12px;
      text-align: left;
    }
    .symptom-svg-card .symptom-svg {
      width: 96px;
      height: 77px;
      margin: 0;
      flex-shrink: 0;
    }
    .symptom-svg-caption {
      margin-top: 0;
      flex: 1;
      min-width: 0;
    }
  }
`;
