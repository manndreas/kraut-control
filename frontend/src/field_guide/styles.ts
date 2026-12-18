/**
 * Lit Shadow-DOM stylesheet for custom:kraut-control-field-guide-card.
 */

import { css } from "lit";

export const FIELD_GUIDE_STYLES = css`
  :host {
    display: block;
  }
  ha-card {
    display: block;
    box-sizing: border-box;
    container-type: inline-size;
    position: relative;
    overflow: visible;
    padding: 14px 16px 13px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }
  .fg-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px 12px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  .fg-title {
    font-size: var(--kc-card-title-size, 1rem);
  }
  .tent-select {
    font-weight: 500;
    max-width: 100%;
    min-width: 0;
  }
  @container (max-width: 520px) {
    .tent-select {
      width: 100%;
    }
  }
  .fg-tab-bar-wrap {
    position: relative;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .fg-tab-scroll {
    appearance: none;
    position: absolute;
    top: 0;
    bottom: 1px;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    padding: 0;
    border: none;
    color: var(--secondary-text-color);
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    --mdc-icon-size: 18px;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .fg-tab-scroll-left {
    left: 0;
    justify-content: flex-start;
    padding-left: 2px;
    background: linear-gradient(to right, var(--kc-surface-card) 62%, transparent);
  }
  .fg-tab-scroll-right {
    right: 0;
    justify-content: flex-end;
    padding-right: 2px;
    background: linear-gradient(to left, var(--kc-surface-card) 62%, transparent);
  }
  .fg-tab-bar-wrap.can-scroll-left .fg-tab-scroll-left,
  .fg-tab-bar-wrap.can-scroll-right .fg-tab-scroll-right {
    opacity: 1;
    pointer-events: auto;
  }
  .fg-tab-scroll:hover {
    color: var(--primary-text-color);
  }
  .tab-bar {
    display: flex;
    align-items: stretch;
    gap: 2px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    scroll-snap-type: x proximity;
    margin-bottom: -1px;
    padding: 2px 0 0;
  }
  .tab-bar::-webkit-scrollbar {
    display: none;
  }
  .tab-btn {
    appearance: none;
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: 0 0 auto;
    white-space: nowrap;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: var(--kc-radius-s, 6px) var(--kc-radius-s, 6px) 0 0;
    background: transparent;
    color: var(--secondary-text-color);
    padding: 8px 12px 9px;
    min-height: 40px;
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    scroll-snap-align: start;
    --mdc-icon-size: 17px;
    transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
  }
  @container (max-width: 520px) {
    .tab-btn {
      padding: 8px 10px 9px;
      gap: 5px;
    }
  }
  .tab-btn ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    transition: color 0.15s ease;
  }
  .tab-btn:hover:not(.active) {
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .tab-btn:hover:not(.active) ha-icon {
    color: var(--primary-text-color);
  }
  .tab-btn.active {
    color: var(--primary-text-color);
    font-weight: 600;
    border-bottom-color: var(--primary-color, #03a9f4);
  }
  .tab-btn.active ha-icon {
    color: var(--primary-color, #03a9f4);
  }
  .tab-btn:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }
  .fg-skeleton {
    gap: 12px;
  }
  .fg-skel-tabs {
    display: flex;
    gap: 8px;
    overflow: hidden;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .fg-skel-panel {
    width: 100%;
    height: 180px;
    border-radius: var(--kc-radius-l, 12px);
  }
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
  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.3;
  }
  .badge-soft {
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
  }
  .badge-ok {
    background: rgba(76, 175, 80, 0.18);
    color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, var(--primary-text-color));
    border: 1px solid rgba(76, 175, 80, 0.36);
  }
  .badge-info {
    background: rgba(33, 150, 243, 0.18);
    color: color-mix(in srgb, var(--info-color, #1565c0) 45%, var(--primary-text-color));
    border: 1px solid rgba(33, 150, 243, 0.36);
  }
  .badge-warn {
    background: rgba(255, 152, 0, 0.2);
    color: color-mix(in srgb, var(--warning-color, #e65100) 45%, var(--primary-text-color));
    border: 1px solid rgba(255, 152, 0, 0.42);
  }
  .badge-danger {
    background: rgba(244, 67, 54, 0.18);
    color: color-mix(in srgb, var(--error-color, #c62828) 45%, var(--primary-text-color));
    border: 1px solid rgba(244, 67, 54, 0.38);
  }
  /* Switchable single calculator layout */
  .calc-toolbar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 12px;
  }
  .calc-subnav {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    width: 100%;
    gap: 2px;
  }
  .calc-subnav-btn {
    min-height: 36px;
    padding: 5px 8px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
    --mdc-icon-size: 16px;
  }
  .calc-subnav-btn ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    transition: color 0.15s ease;
  }
  .calc-subnav-btn:hover:not(.is-active) ha-icon {
    color: var(--primary-text-color);
  }
  .calc-subnav-btn.is-active ha-icon {
    color: var(--primary-color, #03a9f4);
  }
  @container (max-width: 560px) {
    .calc-subnav {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .calc-subnav-btn {
      padding: 5px 6px;
      gap: 4px;
      --mdc-icon-size: 15px;
    }
  }
  .calc-live-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-height: 32px;
    padding: 0 2px;
  }
  @container (max-width: 460px) {
    .calc-live-tent {
      display: none;
    }
  }
  .calc-live-state {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    color: var(--secondary-text-color);
    min-width: 0;
  }
  .calc-live-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--secondary-text-color);
  }
  .calc-live-state.is-synced .calc-live-dot {
    background: var(--success-color, #43a047);
  }
  .calc-live-state.is-sim .calc-live-dot {
    background: var(--warning-color, #ffa600);
  }
  .calc-reset-btn {
    min-height: 30px;
    padding: 4px 10px;
    flex-shrink: 0;
  }
  .calc-workspace {
    min-width: 0;
  }
  .calc-split {
    display: grid;
    grid-template-columns: minmax(270px, 1fr) minmax(300px, 1.25fr);
    gap: 20px;
    align-items: start;
  }
  .calc-split-ec {
    grid-template-columns: minmax(260px, 0.92fr) minmax(300px, 1.08fr);
  }
  .calc-controls,
  .calc-visual {
    min-width: 0;
  }
  .calc-ec-mix-col {
    border-left: 1px solid var(--kc-divider);
    padding-left: 20px;
  }
  @container (max-width: 680px) {
    .calc-split,
    .calc-split-ec {
      grid-template-columns: 1fr;
      gap: 14px;
    }
    .calc-ec-mix-col {
      border-left: none;
      padding-left: 0;
      border-top: 1px solid var(--kc-divider);
      padding-top: 14px;
    }
  }
  .calc-mode-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-bottom: 10px;
  }
  .calc-mode-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .calc-mode-seg .kc-seg-btn {
    min-height: 28px;
    padding: 3px 10px;
    font-size: var(--kc-font-xs);
  }
  .calc-basis-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-bottom: 10px;
    padding: 7px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-xs);
    line-height: 1.35;
  }
  .calc-basis-text {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 5px;
    min-width: 0;
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }
  .calc-basis-text ha-icon {
    color: var(--warning-color, #f59e0b);
    flex-shrink: 0;
  }
  .calc-basis-vals {
    color: var(--primary-text-color);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .calc-basis-edit {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px 6px;
    margin: -2px -4px -2px 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-color, #03a9f4);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 15px;
    transition: background-color 0.15s ease;
  }
  .calc-basis-edit:hover {
    background: var(--kc-hover-bg);
  }
  .calc-section-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    margin: 0 0 10px;
    --mdc-icon-size: 17px;
  }
  .calc-section-head ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .calc-slider-group {
    margin-bottom: 10px;
  }
  .calc-preset-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }
  .calc-preset-chip {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 28px;
    padding: 3px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }
  .calc-preset-chip:hover:not(.is-active) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .calc-preset-chip.is-active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .calc-tip-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .calc-tip-label kc-tooltip {
    --kc-tip-size: 14px;
    --kc-tip-font-size: 9.5px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }
  .mix-ratio-wrap {
    margin: 10px 0 4px;
  }
  .mix-ratio-bar {
    display: flex;
    height: 22px;
    border-radius: var(--kc-radius-s);
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .mix-seg-tap {
    background: color-mix(in srgb, #f59e0b 55%, var(--kc-surface-card));
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .mix-seg-ro {
    background: color-mix(in srgb, #0ea5e9 52%, var(--kc-surface-card));
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .mix-ratio-legend {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 12px;
    margin-top: 6px;
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
  }
  .slider-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    font-size: var(--kc-font-s);
    line-height: 1.35;
    margin: 0 0 2px;
  }
  .slider-label {
    color: var(--secondary-text-color);
    font-weight: 500;
    min-width: 0;
  }
  .slider-label label {
    cursor: pointer;
  }
  .slider-val {
    color: var(--primary-text-color);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .calc-range {
    appearance: none;
    -webkit-appearance: none;
    display: block;
    width: 100%;
    height: 28px;
    margin: 2px 0;
    background: transparent;
    cursor: pointer;
    touch-action: pan-y;
  }
  .calc-range::-webkit-slider-runnable-track {
    height: 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-text-color) 16%, transparent);
  }
  .calc-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 17px;
    height: 17px;
    margin-top: -6px;
    border-radius: 999px;
    background: var(--primary-color, #03a9f4);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }
  .calc-range:hover::-webkit-slider-thumb,
  .calc-range:active::-webkit-slider-thumb {
    transform: scale(1.08);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .calc-range::-moz-range-track {
    height: 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-text-color) 16%, transparent);
    border: none;
  }
  .calc-range::-moz-range-thumb {
    width: 17px;
    height: 17px;
    border-radius: 999px;
    background: var(--primary-color, #03a9f4);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }
  .calc-range:hover::-moz-range-thumb,
  .calc-range:active::-moz-range-thumb {
    transform: scale(1.08);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .metric-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin: 10px 0 8px;
  }
  .calc-ppm-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .metric-tile {
    border-radius: var(--kc-radius-m);
    padding: 9px 11px;
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    min-width: 0;
  }
  .metric-tile.is-primary {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 38%, var(--kc-divider));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, var(--kc-surface-card));
  }
  .metric-label {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.3;
  }
  .metric-value {
    font-size: 1.0625rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    margin-top: 2px;
    color: var(--primary-text-color);
  }
  .metric-tile.is-primary .metric-value {
    font-size: 1.1875rem;
  }
  .metric-value small {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .metric-sub {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    margin-top: 2px;
    line-height: 1.25;
  }
  @container (max-width: 390px) {
    .calc-ppm-grid .metric-tile {
      padding: 8px 8px;
    }
  }
  .calc-status-pill {
    display: inline-flex;
    align-items: flex-start;
    gap: 6px;
    max-width: 100%;
    box-sizing: border-box;
    white-space: normal;
    flex-shrink: 1;
    padding: 5px 10px;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    line-height: 1.35;
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }
  .calc-status-pill ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
  }
  .calc-status-pill.badge-ok {
    background: color-mix(in srgb, var(--success-color, #43a047) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--success-color, #43a047) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .calc-status-pill.badge-ok ha-icon {
    color: var(--success-color, #43a047);
  }
  .calc-status-pill.badge-info {
    background: color-mix(in srgb, var(--info-color, #039be5) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--info-color, #039be5) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .calc-status-pill.badge-info ha-icon {
    color: var(--info-color, #039be5);
  }
  .calc-status-pill.badge-warn {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 13%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 44%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .calc-status-pill.badge-warn ha-icon {
    color: var(--warning-color, #ffa600);
  }
  .calc-status-pill.badge-danger {
    background: color-mix(in srgb, var(--error-color, #db4437) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--error-color, #db4437) 42%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .calc-status-pill.badge-danger ha-icon {
    color: var(--error-color, #db4437);
  }
  .targets-workspace {
    min-width: 0;
  }
  .targets-section {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--kc-divider);
  }
  .targets-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 8px;
  }
  .targets-sec-head {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 18px;
  }
  .targets-sec-head ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .targets-metric-seg .kc-seg-btn,
  .targets-genetics-seg .kc-seg-btn {
    min-height: 30px;
    padding: 4px 10px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
  }
  @container (max-width: 520px) {
    .targets-metric-seg {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 2px;
    }
    .targets-genetics-seg {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 2px;
    }
    .targets-metric-seg .kc-seg-btn,
    .targets-genetics-seg .kc-seg-btn {
      padding: 4px 6px;
      text-align: center;
      white-space: normal;
      line-height: 1.2;
    }
  }
  .phase-chart-box {
    margin: 0;
    padding: 10px 12px 9px;
  }
  .phase-chart-head {
    margin-bottom: 2px;
  }
  .targets-chart-scroll {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: thin;
  }
  @container (max-width: 520px) {
    .targets-chart-scroll .guide-svg-chart {
      min-width: 500px;
    }
  }
  .targets-table-wrap {
    margin-top: 2px;
  }
  .targets-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-s);
    font-variant-numeric: tabular-nums;
  }
  .targets-table th,
  .targets-table td {
    padding: 8px 5px;
    border-bottom: 1px solid var(--kc-divider);
    white-space: nowrap;
    vertical-align: top;
  }
  .targets-table th:first-child,
  .targets-table td:first-child {
    padding-left: 6px;
  }
  .targets-table th:last-child,
  .targets-table td:last-child {
    padding-right: 6px;
  }
  .targets-table th {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .targets-table tbody tr:last-child td {
    border-bottom: none;
  }
  .targets-name-stack {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 3px;
    white-space: normal;
  }
  .targets-name {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: 1.25;
    color: var(--primary-text-color);
  }
  .targets-active-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 38%, var(--kc-divider));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 13%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    max-width: 100%;
    white-space: nowrap;
  }
  .targets-light-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
  }
  .targets-dual-val {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .targets-dual-sep {
    display: none;
  }
  .targets-val-primary {
    font-weight: 500;
    line-height: 1.3;
    color: var(--primary-text-color);
  }
  .targets-val-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    color: var(--secondary-text-color);
  }
  .targets-val-tag {
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .target-live-row {
    margin-top: 4px;
  }
  .targets-live-chip {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 2px 6px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    white-space: nowrap;
    --mdc-icon-size: 13px;
  }
  .targets-live-chip.is-clickable {
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .targets-live-chip.is-clickable:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, var(--kc-surface-card));
  }
  .targets-live-chip.badge-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 40%, var(--kc-divider));
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
  }
  .targets-live-chip.badge-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ffa600) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .targets-live-chip.badge-danger {
    border-color: color-mix(in srgb, var(--error-color, #db4437) 48%, transparent);
    background: color-mix(in srgb, var(--error-color, #db4437) 11%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .targets-live-chip.badge-soft {
    border-color: var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
  }
  .targets-live-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--secondary-text-color);
    opacity: 0.55;
  }
  .targets-live-chip.badge-ok .targets-live-dot {
    background: var(--success-color, #43a047);
    opacity: 1;
  }
  .targets-live-status-icon {
    flex-shrink: 0;
  }
  .targets-live-chip.badge-warn .targets-live-status-icon {
    color: var(--warning-color, #ffa600);
  }
  .targets-live-chip.badge-danger .targets-live-status-icon {
    color: var(--error-color, #db4437);
  }
  .targets-live-ext {
    --mdc-icon-size: 11px;
    color: var(--secondary-text-color);
    opacity: 0.55;
    flex-shrink: 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .targets-live-chip.is-clickable:hover .targets-live-ext {
    opacity: 0.95;
    color: var(--primary-color, #03a9f4);
  }
  @container (max-width: 640px) {
    .targets-table-wrap {
      overflow-x: visible;
    }
    .targets-table,
    .targets-table tbody {
      display: block;
      width: 100%;
    }
    .targets-table thead {
      display: none;
    }
    .targets-table tbody tr {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding: 10px 4px;
      border-bottom: 1px solid var(--kc-divider);
    }
    .targets-table tbody tr:last-child {
      border-bottom: none;
    }
    .targets-table tbody tr.row-active {
      margin: 6px 0;
      padding: 10px;
      border-radius: var(--kc-radius-m);
      border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 36%, var(--kc-divider));
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 9%, var(--kc-surface-card));
    }
    .targets-table td {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      padding: 0;
      border-bottom: none;
      white-space: normal;
      min-width: 0;
    }
    .targets-table td.is-empty {
      display: none;
    }
    .targets-active-pill {
      white-space: normal;
    }
    .targets-phase-table td.targets-cell-name {
      padding-right: 58px;
      margin-bottom: 4px;
    }
    .targets-phase-table td.targets-cell-light {
      position: absolute;
      top: 10px;
      right: 4px;
    }
    .targets-phase-table tbody tr.row-active td.targets-cell-light {
      top: 10px;
      right: 10px;
    }
    .targets-sub-table td.targets-cell-name {
      margin-bottom: 4px;
    }
    .targets-table td.targets-cell-metric {
      flex-direction: row;
      align-items: center;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 3px 8px;
      padding: 2px 0;
    }
    .targets-table td.targets-cell-metric::before {
      content: attr(data-label);
      margin-right: auto;
      font-size: var(--kc-font-xs);
      font-weight: 500;
      color: var(--secondary-text-color);
      line-height: 1.3;
    }
    .targets-dual-val {
      flex-direction: row;
      align-items: baseline;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0 4px;
    }
    .targets-dual-sep {
      display: inline;
      color: var(--secondary-text-color);
      font-size: var(--kc-font-xs);
    }
    .targets-mobile-hide-tag {
      display: none;
    }
    .targets-val-sub {
      font-size: var(--kc-font-s);
      font-weight: 500;
      color: var(--primary-text-color);
      line-height: 1.3;
    }
    .target-live-row {
      margin-top: 0;
    }
    .targets-live-chip {
      white-space: nowrap;
      max-width: 100%;
    }
  }
  .targets-akf-note {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    margin-top: 8px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }
  .targets-akf-note ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
    opacity: 0.85;
  }
  .targets-extra-live {
    display: flex;
    flex-direction: column;
    gap: 7px;
    margin-top: 10px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: color-mix(in srgb, var(--primary-text-color) 3%, var(--kc-surface-card));
  }
  .targets-extra-head {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }
  .targets-extra-head ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .targets-extra-tent {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .vwc-chart-box {
    margin: 0 0 12px;
    padding: 10px 12px 9px;
  }
  .vwc-axis-unit {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .vwc-rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }
  .vwc-row {
    display: grid;
    grid-template-columns: 152px minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    padding: 5px 8px;
    border-radius: var(--kc-radius-s);
  }
  .vwc-row.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .vwc-row-label {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    text-align: right;
    min-width: 0;
  }
  .vwc-sub-name {
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.25;
    color: var(--secondary-text-color);
  }
  .vwc-row.is-active .vwc-sub-name {
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .vwc-sub-ranges {
    display: none;
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .vwc-track-wrap {
    position: relative;
    height: 24px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
    overflow: visible;
  }
  .vwc-track-svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .vwc-live-dot {
    position: absolute;
    box-sizing: border-box;
    width: 11px;
    height: 11px;
    border-radius: 999px;
    background: var(--dot-color);
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--dot-color) 70%, transparent);
    transform: translate(-50%, -50%);
  }
  .vwc-axis-row {
    display: grid;
    grid-template-columns: 152px minmax(0, 1fr);
    gap: 12px;
    padding: 3px 8px 0;
  }
  .vwc-axis {
    position: relative;
    height: 16px;
  }
  .vwc-tick {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    line-height: 1.25;
    white-space: nowrap;
  }
  .vwc-tick.is-start {
    transform: none;
  }
  .vwc-tick.is-end {
    transform: translateX(-100%);
  }
  @container (max-width: 520px) {
    .vwc-row {
      grid-template-columns: 1fr;
      gap: 4px;
      padding: 6px;
    }
    .vwc-row-label {
      flex-direction: row;
      align-items: baseline;
      justify-content: space-between;
      text-align: left;
      gap: 8px;
    }
    .vwc-sub-ranges {
      display: inline;
    }
    .vwc-axis-row {
      grid-template-columns: 1fr;
      padding: 4px 6px 0;
    }
    .vwc-axis-spacer {
      display: none;
    }
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-m, 0.875rem);
  }
  th,
  td {
    padding: 8px 10px;
    text-align: left;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: nowrap;
    vertical-align: top;
  }
  th {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    font-weight: 600;
  }
  /* Global table row hover highlighting */
  tbody tr {
    transition: background-color 0.12s ease;
  }
  tbody tr:hover {
    background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
  }
  tr.row-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  tbody tr.row-active:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
  }
  /* Handbook & Glossary tab */
  .hb-workspace {
    min-width: 0;
  }
  .hb-toolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }
  .hb-mode-seg {
    flex: 0 0 auto;
    min-height: 40px;
    flex-wrap: nowrap;
  }
  .hb-mode-btn {
    min-height: 32px;
    padding: 4px 11px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
    --mdc-icon-size: 16px;
  }
  .hb-mode-btn ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    transition: color 0.15s ease;
  }
  .hb-mode-btn:hover:not(.is-active) ha-icon {
    color: var(--primary-text-color);
  }
  .hb-mode-btn.is-active ha-icon {
    color: var(--primary-color, #03a9f4);
  }
  .hb-search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1 1 260px;
    min-width: 0;
  }
  .hb-search-wrap {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
  }
  .hb-search-icon {
    position: absolute;
    left: 11px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--secondary-text-color);
    pointer-events: none;
    --mdc-icon-size: 18px;
  }
  .hb-search-input {
    padding-left: 36px;
    padding-right: 12px;
  }
  .hb-search-input.has-clear {
    padding-right: 36px;
  }
  .hb-search-input::-webkit-search-decoration,
  .hb-search-input::-webkit-search-cancel-button,
  .hb-search-input::-webkit-search-results-button,
  .hb-search-input::-webkit-search-results-decoration {
    -webkit-appearance: none;
    appearance: none;
  }
  .hb-search-clear {
    appearance: none;
    position: absolute;
    right: 5px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .hb-search-clear:hover {
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .hb-search-count {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }
  @container (max-width: 639px) {
    .hb-toolbar {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
    }
    .hb-mode-seg {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      width: 100%;
    }
    .hb-mode-btn {
      padding: 4px 8px;
    }
    .hb-search-row {
      flex: 0 0 auto;
      width: 100%;
    }
  }
  .hb-cat-strip-wrap {
    position: relative;
    margin-bottom: 10px;
  }
  .hb-cat-scroll {
    display: none;
  }
  .glossary-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .hb-cat-chip {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 28px;
    padding: 4px 11px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  }
  .hb-cat-chip:hover:not(.is-active) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .hb-cat-chip.is-active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }
  @container (max-width: 560px) {
    .hb-cat-strip-wrap {
      width: 100%;
      max-width: 100%;
      min-width: 0;
    }
    .glossary-cat-pills {
      flex-wrap: nowrap;
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
      scroll-snap-type: x proximity;
      scroll-padding-inline: 28px;
      padding: 2px;
    }
    .glossary-cat-pills::-webkit-scrollbar {
      display: none;
    }
    .hb-cat-chip {
      flex: 0 0 auto;
      white-space: nowrap;
      min-height: 32px;
      padding: 4px 12px;
      scroll-snap-align: center;
    }
    .hb-cat-scroll {
      appearance: none;
      position: absolute;
      top: 0;
      bottom: 0;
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
    .hb-cat-scroll-left {
      left: 0;
      justify-content: flex-start;
      padding-left: 2px;
      background: linear-gradient(to right, var(--kc-surface-card) 66%, transparent);
    }
    .hb-cat-scroll-right {
      right: 0;
      justify-content: flex-end;
      padding-right: 2px;
      background: linear-gradient(to left, var(--kc-surface-card) 66%, transparent);
    }
    .hb-cat-strip-wrap.can-scroll-left .hb-cat-scroll-left,
    .hb-cat-strip-wrap.can-scroll-right .hb-cat-scroll-right {
      opacity: 1;
      pointer-events: auto;
    }
    .hb-cat-scroll:hover {
      color: var(--primary-text-color);
    }
  }
  /* Single-column divider lists for Handbook chapters & Glossary */
  .chapter-list {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--kc-divider);
  }
  .chapter-row,
  .glossary-row {
    padding: 11px 4px;
    border-bottom: 1px solid var(--kc-divider);
    transition: background-color 0.12s ease;
  }
  .chapter-row:last-child,
  .glossary-row:last-child {
    border-bottom: none;
  }
  .chapter-row:hover,
  .glossary-row:hover {
    background: color-mix(in srgb, var(--primary-text-color) 3.5%, transparent);
  }
  .chapter-row {
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr) auto;
    grid-template-areas:
      "icon title link"
      ". points points";
    align-items: center;
    column-gap: 12px;
    row-gap: 4px;
  }
  .chapter-icon-wrap {
    grid-area: icon;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 24%, var(--kc-divider));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, var(--kc-surface-card));
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
    --mdc-icon-size: 18px;
  }
  .chapter-heading {
    grid-area: title;
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 5px;
    min-width: 0;
  }
  .chapter-num {
    font-size: var(--kc-font-s);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: var(--kc-lh-tight);
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }
  .chapter-sep {
    font-size: var(--kc-font-s);
    color: var(--secondary-text-color);
    opacity: 0.55;
    flex-shrink: 0;
  }
  .chapter-title {
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    min-width: 0;
  }
  .chapter-link {
    grid-area: link;
    justify-self: end;
    white-space: nowrap;
  }
  .chapter-points {
    grid-area: points;
    margin: 2px 0 0;
    padding-left: 16px;
    font-size: var(--kc-font-s);
    line-height: 1.48;
    color: var(--primary-text-color);
    min-width: 0;
  }
  .chapter-points li {
    margin-bottom: 3px;
  }
  .chapter-points li:last-child {
    margin-bottom: 0;
  }
  .chapter-points li::marker {
    color: var(--secondary-text-color);
  }
  @container (max-width: 520px) {
    .chapter-row {
      grid-template-columns: 30px minmax(0, 1fr);
      grid-template-areas:
        "icon title"
        "points points"
        "link link";
      column-gap: 10px;
      row-gap: 6px;
    }
    .chapter-icon-wrap {
      width: 30px;
      height: 30px;
      --mdc-icon-size: 17px;
    }
    .chapter-points {
      margin-top: 0;
    }
    .chapter-link {
      justify-self: start;
      margin-top: 2px;
    }
  }
  .glossary-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "term link"
      "def def";
    align-items: center;
    column-gap: 10px;
    row-gap: 4px;
  }
  .glossary-row.has-cat {
    grid-template-columns: minmax(0, max-content) minmax(0, 1fr) auto;
    grid-template-areas:
      "term cat link"
      "def def def";
  }
  .glossary-term {
    grid-area: term;
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: break-word;
  }
  .hb-cat-badge {
    grid-area: cat;
    justify-self: start;
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.25;
    max-width: 100%;
  }
  .glossary-row-link {
    grid-area: link;
    justify-self: end;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
  }
  .glossary-def {
    grid-area: def;
    margin: 0;
    font-size: var(--kc-font-s);
    line-height: 1.48;
    color: var(--secondary-text-color);
    min-width: 0;
  }
  @container (max-width: 560px) {
    .glossary-row {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
        "term"
        "def"
        "link";
      row-gap: 5px;
    }
    .glossary-row.has-cat {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas:
        "term term"
        "def def"
        "cat link";
      column-gap: 8px;
      row-gap: 5px;
    }
    .glossary-row:not(.has-cat) .glossary-row-link {
      justify-self: start;
    }
    .glossary-row.has-cat .glossary-row-link {
      justify-self: end;
    }
    .glossary-row-link {
      margin-top: 1px;
    }
  }
  .hb-ext-link {
    display: inline;
    color: var(--primary-color, #03a9f4);
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.4;
    text-decoration: none;
    --mdc-icon-size: 14px;
  }
  .hb-ext-link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .hb-link-icon {
    vertical-align: -2px;
    margin-right: 4px;
  }
  .hb-link-tail {
    white-space: nowrap;
  }
  .hb-ext-icon {
    --mdc-icon-size: 12px;
    vertical-align: -1.5px;
    margin-left: 3px;
    opacity: 0.65;
    transition: opacity 0.15s ease;
  }
  .hb-ext-link:hover .hb-ext-icon {
    opacity: 1;
  }
  .hb-empty-state {
    flex-wrap: wrap;
    justify-content: space-between;
    padding: 14px 4px 12px;
    gap: 10px 12px;
  }
  .hb-empty-msg {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .hb-reset-btn {
    flex-shrink: 0;
  }
  .hb-footer {
    margin-top: 4px;
    padding-top: 12px;
    border-top: 1px solid var(--kc-divider);
  }
  .hb-footer-link {
    --mdc-icon-size: 15px;
  }
  .targets-checklist {
    margin-top: 16px;
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    overflow: hidden;
  }
  .targets-checklist.is-active {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 36%, var(--kc-divider));
    border-left: 3px solid var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));
  }
  .targets-check-summary {
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    cursor: pointer;
    user-select: none;
    color: var(--primary-text-color);
    transition: background-color 0.15s ease;
  }
  .targets-check-summary::-webkit-details-marker {
    display: none;
  }
  .targets-check-summary:hover {
    background: var(--kc-hover-bg);
  }
  .targets-check-head {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    min-width: 0;
    --mdc-icon-size: 18px;
  }
  .targets-check-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .targets-check-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }
  .targets-check-chevron {
    color: var(--secondary-text-color);
    flex-shrink: 0;
    --mdc-icon-size: 20px;
    transition: transform 0.15s ease;
  }
  .targets-checklist[open] .targets-check-chevron {
    transform: rotate(180deg);
  }
  .targets-check-body {
    padding: 0 12px 12px;
    border-top: 1px solid var(--kc-divider);
  }
  .targets-check-note {
    margin: 10px 0 8px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
  }
  .targets-check-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .targets-check-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }
  .targets-check-step {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    margin-top: 1px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 34%, var(--kc-divider));
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .targets-check-text {
    min-width: 0;
    flex: 1;
  }
  .deviations-box {
    margin-bottom: 14px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 36%, var(--kc-divider));
    border-left: 3px solid var(--warning-color, #ffa600);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 9%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .targets-dev-head {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    margin-bottom: 8px;
    --mdc-icon-size: 17px;
  }
  .targets-dev-head ha-icon {
    color: var(--warning-color, #ffa600);
    flex-shrink: 0;
  }
  .deviation-group + .deviation-group {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--kc-divider);
  }
  .deviation-tent {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    margin-bottom: 4px;
  }
  .targets-dev-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .targets-dev-item {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 10px;
    padding: 4px 0;
    border-top: 1px solid color-mix(in srgb, var(--kc-divider) 75%, transparent);
    font-size: var(--kc-font-s);
    line-height: 1.4;
  }
  .targets-dev-item:first-child {
    border-top: none;
    padding-top: 0;
  }
  .targets-dev-item:last-child {
    padding-bottom: 0;
  }
  .targets-dev-main {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4px 6px;
    min-width: 0;
  }
  .targets-dev-label {
    color: var(--primary-text-color);
    font-weight: 500;
  }
  .targets-dev-val {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
  }
  .targets-dev-meta {
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
  }
  .card-footer {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: center;
  }
  .fg-footer-links {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .footer-link {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--secondary-text-color);
    font-weight: 500;
    text-decoration: none;
    white-space: nowrap;
    --mdc-icon-size: 12px;
    transition: color 0.15s ease;
  }
  .footer-link ha-icon {
    opacity: 0.65;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .footer-link:hover {
    color: var(--primary-color, #03a9f4);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .footer-link:hover ha-icon {
    opacity: 1;
    color: var(--primary-color, #03a9f4);
  }
  .fg-footer-sep {
    opacity: 0.5;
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
  .ai-workspace {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  .ai-empty-box {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-l);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }
  .ai-empty-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }
  .ai-empty-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 18px;
  }
  .ai-empty-title ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .ai-empty-body {
    align-items: flex-start;
  }
  .ai-empty-body ha-icon {
    margin-top: 2px;
  }
  .ai-context-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
  }
  .ai-context-label {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--secondary-text-color);
  }
  .ai-readonly-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    --mdc-icon-size: 14px;
  }
  .ai-readonly-pill ha-icon {
    flex-shrink: 0;
  }
  .ai-readonly-pill kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 1px;
    --kc-tip-offset-y: -0.5px;
  }
  .ai-chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .ai-chip {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 30px;
    padding: 4px 10px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-subtle);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  .ai-chip.is-symptom ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .ai-chip:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }
  .ai-chip.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 15%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .ai-chip:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .ai-composer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
  }
  .ai-textarea-wrap {
    position: relative;
    width: 100%;
  }
  .ai-focus-input {
    display: block;
    min-height: 62px;
    max-height: 180px;
    padding: 9px 12px;
  }
  .ai-focus-input.has-clear {
    padding-right: 36px;
  }
  .ai-focus-clear {
    appearance: none;
    position: absolute;
    top: 6px;
    right: 6px;
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .ai-focus-clear:hover {
    background: rgba(127, 127, 127, 0.16);
    color: var(--primary-text-color);
  }
  .ai-action-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }
  .ai-tools-group {
    order: 1;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  .ai-tool-btn {
    min-height: 36px;
    padding: 5px 11px;
    font-variant-numeric: tabular-nums;
  }
  .ai-tool-btn.is-open {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 11%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .ai-tool-btn .ai-chevron {
    --mdc-icon-size: 16px;
    margin-left: -2px;
    transition: transform 0.15s ease;
  }
  .ai-tool-btn.is-open .ai-chevron {
    transform: rotate(180deg);
  }
  .ai-run-btn {
    order: 2;
    flex-shrink: 0;
  }
  .ai-sources-drawer {
    order: 3;
    flex: 1 0 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }
  .ai-sources-drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .ai-sources-drawer-title {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
  }
  .ai-sources-drawer-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .ai-sources-reset {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--primary-color, #03a9f4);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    padding: 3px 6px;
    border-radius: var(--kc-radius-s);
    cursor: pointer;
    transition: background-color 0.15s ease;
  }
  .ai-sources-reset:hover {
    background: var(--kc-hover-bg);
  }
  .ai-sources-close {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .ai-sources-close:hover {
    background: rgba(127, 127, 127, 0.16);
    color: var(--primary-text-color);
  }
  .ai-sources-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px 12px;
  }
  .ai-source-option {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 3px 6px;
    border-radius: var(--kc-radius-s);
    font-size: var(--kc-font-m);
    color: var(--primary-text-color);
    cursor: pointer;
    transition: background-color 0.12s ease;
  }
  .ai-source-option:hover {
    background: var(--kc-hover-bg);
  }
  .ai-source-option input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
    cursor: pointer;
  }
  .ai-file-input {
    display: none;
  }
  .ai-photo-area {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .ai-photo-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .ai-photo-thumb {
    position: relative;
    width: 64px;
    height: 64px;
    border-radius: var(--kc-radius-m);
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }
  .ai-photo-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ai-photo-remove {
    appearance: none;
    position: absolute;
    top: 3px;
    right: 3px;
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    --mdc-icon-size: 14px;
    transition: background-color 0.15s ease;
  }
  .ai-photo-remove:hover:not(:disabled) {
    background: var(--error-color, #db4437);
  }
  .ai-photo-remove:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ai-photo-privacy {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
    --mdc-icon-size: 14px;
  }
  .ai-photo-privacy ha-icon {
    color: var(--success-color, #43a047);
    flex-shrink: 0;
  }
  .ai-error-box {
    margin-top: 2px;
  }
  .ai-result-box {
    margin-top: 2px;
    padding: 14px 16px;
    border-radius: var(--kc-radius-l);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    min-width: 0;
  }
  .ai-loading-box {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .ai-loading-head {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
    --mdc-icon-size: 17px;
  }
  .ai-loading-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
    animation: kc-pulse 1.5s ease-in-out infinite;
  }
  .ai-loading-skel {
    gap: 8px;
  }
  .ai-loading-skel .kc-skel-box {
    background: color-mix(in srgb, var(--primary-text-color) 10%, transparent);
  }
  .ai-loading-hint {
    margin: 0;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
  }
  .ai-result-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 10px;
    margin-bottom: 10px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .ai-result-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }
  .ai-meta-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    --mdc-icon-size: 14px;
  }
  .ai-meta-chip ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }
  .ai-meta-chip.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #43a047) 40%, var(--kc-divider));
    background: color-mix(in srgb, var(--success-color, #43a047) 10%, var(--kc-surface-card));
  }
  .ai-meta-chip.is-ok ha-icon {
    color: var(--success-color, #43a047);
  }
  .ai-meta-chip.is-night {
    border-color: color-mix(in srgb, #5c6bc0 42%, var(--kc-divider));
    background: color-mix(in srgb, #5c6bc0 10%, var(--kc-surface-card));
  }
  .ai-meta-chip.is-night ha-icon {
    color: #5c6bc0;
  }
  .ai-result-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .ai-result-action-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
  }
  .ai-result-action-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
    background: var(--kc-hover-bg);
  }
  .ai-result-action-btn.is-copied {
    border-color: var(--success-color, #43a047);
    color: var(--success-color, #43a047);
  }
  .ai-result-action-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  @container (max-width: 520px) {
    .ai-focus-input {
      min-height: 76px;
    }
    .ai-action-bar {
      flex-direction: column;
      align-items: stretch;
    }
    .ai-tools-group {
      order: 1;
      width: 100%;
    }
    .ai-tool-btn {
      flex: 1 1 auto;
    }
    .ai-sources-drawer {
      order: 2;
      flex: 0 0 auto;
    }
    .ai-run-btn {
      order: 3;
      width: 100%;
    }
    .ai-sources-grid {
      grid-template-columns: 1fr;
    }
    .ai-result-box,
    .ai-empty-box {
      padding: 12px;
    }
  }
  .ai-md {
    font-size: var(--kc-font-m);
    line-height: 1.55;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }
  .ai-md > :first-child {
    margin-top: 0;
  }
  .ai-md > :last-child {
    margin-bottom: 0;
  }
  .ai-md h3,
  .ai-md h4 {
    margin: 14px 0 6px;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }
  .ai-md h4 {
    margin-top: 12px;
    font-size: var(--kc-font-m);
  }
  .ai-md p {
    margin: 6px 0;
  }
  .ai-md ul,
  .ai-md ol {
    margin: 6px 0;
    padding-left: 20px;
  }
  .ai-md li {
    margin: 3px 0;
  }
  .ai-md code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.875em;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    padding: 1px 4px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--primary-text-color) 7%, transparent);
    overflow-wrap: anywhere;
  }
  .ai-md-code {
    margin: 10px 0;
    padding: 10px 12px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    overflow-x: auto;
    background: var(--kc-surface-card);
  }
  .ai-md-code code {
    padding: 0;
    background: transparent;
    white-space: pre;
    overflow-wrap: normal;
  }
  .ai-md blockquote {
    margin: 10px 0;
    padding: 8px 12px;
    border-left: 3px solid var(--primary-color, #03a9f4);
    border-radius: 0 var(--kc-radius-s) var(--kc-radius-s) 0;
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));
    color: var(--secondary-text-color);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
  }
  .ai-md-table-wrap {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    margin: 10px 0;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
  }
  .ai-md table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-s);
    font-variant-numeric: tabular-nums;
  }
  .ai-md th {
    padding: 7px 10px;
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    font-weight: 600;
    border-bottom: 1px solid var(--kc-divider);
    white-space: nowrap;
  }
  .ai-md td {
    padding: 6px 10px;
    border-bottom: 1px solid var(--kc-divider);
    white-space: normal;
  }
  .ai-md tbody tr:last-child td {
    border-bottom: none;
  }
  .ai-md td code {
    white-space: nowrap;
  }
  .ai-md hr {
    border: none;
    border-top: 1px solid var(--kc-divider);
    margin: 12px 0;
  }
  .ai-md a {
    color: var(--primary-color, #03a9f4);
    font-weight: 500;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .setup-workspace {
    min-width: 0;
  }
  .setup-report + .setup-report {
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid var(--kc-divider);
  }
  .setup-report-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 10px;
  }
  .setup-report-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 18px;
  }
  .setup-report-title ha-icon {
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .setup-header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .setup-pill,
  .setup-tier-badge,
  .setup-prio-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    white-space: nowrap;
    flex-shrink: 0;
    color: var(--primary-text-color);
    --mdc-icon-size: 14px;
  }
  .setup-tier-badge {
    font-weight: 500;
  }
  .setup-prio-badge {
    min-width: 34px;
    justify-content: center;
    margin-top: 1px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-s);
  }
  .setup-tier-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--tier-accent, var(--secondary-text-color));
  }
  .setup-tier-badge.badge-tier-0,
  .setup-stage-pill.badge-tier-0,
  .setup-tier-dot.badge-tier-0 {
    --tier-accent: var(--secondary-text-color);
  }
  .setup-tier-badge.badge-tier-1,
  .setup-stage-pill.badge-tier-1,
  .setup-tier-dot.badge-tier-1 {
    --tier-accent: #8b5cf6;
  }
  .setup-tier-badge.badge-tier-2,
  .setup-stage-pill.badge-tier-2,
  .setup-tier-dot.badge-tier-2 {
    --tier-accent: #f59e0b;
  }
  .setup-tier-badge.badge-tier-3,
  .setup-stage-pill.badge-tier-3,
  .setup-tier-dot.badge-tier-3 {
    --tier-accent: #0ea5e9;
  }
  .setup-tier-badge.badge-tier-4,
  .setup-stage-pill.badge-tier-4,
  .setup-tier-dot.badge-tier-4 {
    --tier-accent: #22c55e;
  }
  .setup-tier-badge.badge-tier-0,
  .setup-stage-pill.badge-tier-0 {
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    color: var(--secondary-text-color);
  }
  .setup-tier-badge.badge-tier-0 .setup-tier-dot,
  .setup-tier-dot.badge-tier-0 {
    opacity: 0.55;
  }
  .setup-tier-badge.badge-tier-1,
  .setup-tier-badge.badge-tier-2,
  .setup-tier-badge.badge-tier-3,
  .setup-tier-badge.badge-tier-4,
  .setup-stage-pill.badge-tier-1,
  .setup-stage-pill.badge-tier-2,
  .setup-stage-pill.badge-tier-3,
  .setup-stage-pill.badge-tier-4 {
    background: color-mix(in srgb, var(--tier-accent) 12%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--tier-accent) 38%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .setup-tier-badge.is-not-needed {
    opacity: 0.8;
  }
  .setup-pill.badge-ok,
  .setup-prio-badge.badge-ok {
    --pill-accent: var(--success-color, #43a047);
  }
  .setup-pill.badge-info,
  .setup-prio-badge.badge-info {
    --pill-accent: var(--info-color, #039be5);
  }
  .setup-pill.badge-warn,
  .setup-prio-badge.badge-warn {
    --pill-accent: var(--warning-color, #ffa600);
  }
  .setup-pill.badge-danger,
  .setup-prio-badge.badge-danger {
    --pill-accent: var(--error-color, #db4437);
  }
  .setup-pill.badge-ok,
  .setup-pill.badge-info,
  .setup-pill.badge-warn,
  .setup-pill.badge-danger,
  .setup-prio-badge.badge-ok,
  .setup-prio-badge.badge-info,
  .setup-prio-badge.badge-warn,
  .setup-prio-badge.badge-danger {
    background: color-mix(in srgb, var(--pill-accent) 12%, var(--kc-surface-card));
    border: 1px solid color-mix(in srgb, var(--pill-accent) 42%, var(--kc-divider));
    color: var(--primary-text-color);
  }
  .setup-pill.badge-ok ha-icon,
  .setup-pill.badge-info ha-icon,
  .setup-pill.badge-warn ha-icon,
  .setup-pill.badge-danger ha-icon {
    color: var(--pill-accent);
    flex-shrink: 0;
  }
  .setup-pill.badge-soft,
  .setup-prio-badge.badge-soft {
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
  }
  .setup-pill.badge-soft ha-icon {
    color: var(--secondary-text-color);
    flex-shrink: 0;
  }
  .setup-callout {
    --callout-accent: var(--primary-color, #03a9f4);
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--callout-accent) 34%, var(--kc-divider));
    border-left: 3px solid var(--callout-accent);
    background: color-mix(in srgb, var(--callout-accent) 8%, var(--kc-surface-card));
    color: var(--primary-text-color);
  }
  .setup-rec-box.is-danger {
    --callout-accent: var(--error-color, #db4437);
  }
  .setup-rec-box.is-warn {
    --callout-accent: var(--warning-color, #ffa600);
  }
  .setup-rec-box.is-info {
    --callout-accent: var(--info-color, #039be5);
  }
  .setup-warmup-box {
    --callout-accent: var(--primary-color, #03a9f4);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .setup-ok-box {
    --callout-accent: var(--success-color, #43a047);
    display: flex;
    align-items: flex-start;
    gap: 8px;
    --mdc-icon-size: 18px;
  }
  .setup-ok-box ha-icon {
    color: var(--success-color, #43a047);
    flex-shrink: 0;
    margin-top: 1px;
  }
  .setup-ok-text {
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    min-width: 0;
  }
  .setup-callout-head {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    --mdc-icon-size: 17px;
  }
  .setup-callout-head ha-icon {
    color: var(--callout-accent);
    flex-shrink: 0;
  }
  .setup-rec-box .setup-callout-head {
    margin-bottom: 8px;
  }
  .setup-rec-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
  }
  .setup-rec-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 8px 6px;
    margin-inline: -6px;
    border-radius: var(--kc-radius-s);
    border-top: 1px solid color-mix(in srgb, var(--kc-divider) 85%, transparent);
    transition: background-color 0.25s ease;
  }
  .setup-rec-item:first-child {
    border-top: none;
    padding-top: 2px;
  }
  .setup-rec-item:last-child {
    padding-bottom: 2px;
  }
  .setup-rec-item.is-highlighted {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
  }
  .setup-rec-body {
    min-width: 0;
    flex: 1;
  }
  .setup-rec-title {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
  }
  .setup-rec-reason {
    margin-top: 2px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
  }
  .setup-warmup-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 10px;
  }
  .setup-warmup-stat {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    white-space: nowrap;
  }
  .setup-progress-track {
    width: 100%;
    height: 6px;
    border-radius: var(--kc-radius-pill);
    background: color-mix(in srgb, var(--primary-text-color) 11%, transparent);
    overflow: hidden;
  }
  .setup-progress-fill {
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--primary-color, #03a9f4);
    transition: width 0.25s ease;
  }
  .setup-callout-note {
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--secondary-text-color);
  }
  .setup-table-wrap {
    margin-top: 2px;
  }
  .setup-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-s);
  }
  .setup-table th,
  .setup-table td {
    padding: 8px 6px;
    border-bottom: 1px solid var(--kc-divider);
    vertical-align: middle;
  }
  .setup-table th:first-child,
  .setup-table td:first-child {
    padding-left: 6px;
  }
  .setup-table th:last-child,
  .setup-table td:last-child {
    padding-right: 6px;
  }
  .setup-table th {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .setup-table tbody tr:last-child td {
    border-bottom: none;
  }
  .setup-table tbody tr.setup-row-bottleneck {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 6%, transparent);
  }
  .setup-table tbody tr.setup-row-bottleneck.is-danger {
    background: color-mix(in srgb, var(--error-color, #db4437) 6%, transparent);
  }
  .setup-table tbody tr.setup-row-bottleneck:hover {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 11%, transparent);
  }
  .setup-table tbody tr.setup-row-bottleneck.is-danger:hover {
    background: color-mix(in srgb, var(--error-color, #db4437) 11%, transparent);
  }
  .setup-sub-name {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
  }
  .setup-row-not-needed .setup-sub-name {
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .setup-imp-cell {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
  }
  .setup-imp-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    line-height: 1.25;
  }
  .imp-icon {
    flex-shrink: 0;
    --mdc-icon-size: 14px;
  }
  .imp-icon[data-imp-icon="high"] {
    --mdc-icon-size: 11px;
    width: 14px;
  }
  .imp-core .imp-icon {
    color: var(--primary-color, #03a9f4);
  }
  .imp-high .imp-icon {
    color: #f59e0b;
  }
  .imp-situational .imp-icon {
    color: #0d9488;
  }
  .imp-optional {
    color: var(--secondary-text-color);
  }
  .imp-optional .imp-icon {
    color: var(--secondary-text-color);
  }
  .imp-not-needed {
    color: var(--secondary-text-color);
  }
  .imp-not-needed .imp-icon {
    color: var(--secondary-text-color);
    opacity: 0.65;
  }
  .setup-detail-cell {
    white-space: normal;
    min-width: 160px;
  }
  .setup-detail-wrap {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
  }
  .setup-detail-text {
    color: var(--primary-text-color);
    font-size: var(--kc-font-s);
    line-height: 1.35;
  }
  .setup-detail-empty {
    color: var(--secondary-text-color);
    opacity: 0.6;
  }
  .setup-row-note {
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }
  .setup-row-status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    --mdc-icon-size: 15px;
  }
  .setup-row-ok {
    color: var(--secondary-text-color);
    font-weight: 500;
  }
  .setup-row-ok ha-icon {
    color: var(--success-color, #43a047);
    flex-shrink: 0;
  }
  .setup-rec-link {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 26px;
    padding: 2px 9px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 48%, var(--kc-divider));
    background: color-mix(in srgb, var(--warning-color, #ffa600) 13%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.25;
    cursor: pointer;
    --mdc-icon-size: 13px;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  .setup-rec-link ha-icon {
    color: var(--warning-color, #ffa600);
    flex-shrink: 0;
  }
  .setup-rec-link:hover {
    border-color: var(--warning-color, #ffa600);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--kc-surface-card));
  }
  .setup-rec-link.is-danger {
    border-color: color-mix(in srgb, var(--error-color, #db4437) 48%, var(--kc-divider));
    background: color-mix(in srgb, var(--error-color, #db4437) 12%, var(--kc-surface-card));
  }
  .setup-rec-link.is-danger ha-icon {
    color: var(--error-color, #db4437);
  }
  .setup-rec-link.is-danger:hover {
    border-color: var(--error-color, #db4437);
    background: color-mix(in srgb, var(--error-color, #db4437) 19%, var(--kc-surface-card));
  }
  @container (max-width: 640px) {
    .setup-table-wrap {
      overflow-x: visible;
    }
    .setup-table,
    .setup-table tbody {
      display: block;
      width: 100%;
    }
    .setup-table thead {
      display: none;
    }
    .setup-table tbody tr {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        "sub sub tier"
        "imp detail detail";
      align-items: center;
      column-gap: 8px;
      row-gap: 5px;
      padding: 9px 4px;
      border-bottom: 1px solid var(--kc-divider);
    }
    .setup-table tbody tr:last-child {
      border-bottom: none;
    }
    .setup-table tbody tr:has(+ tr.setup-row-bottleneck) {
      border-bottom-color: transparent;
    }
    .setup-table tbody tr.setup-row-bottleneck {
      margin: 5px 0;
      padding: 9px 8px;
      border-radius: var(--kc-radius-m);
      border: 1px solid color-mix(in srgb, var(--warning-color, #ffa600) 34%, var(--kc-divider));
    }
    .setup-table tbody tr.setup-row-bottleneck.is-danger {
      border-color: color-mix(in srgb, var(--error-color, #db4437) 38%, var(--kc-divider));
    }
    .setup-table td {
      padding: 0;
      border-bottom: none;
      white-space: normal;
      min-width: 0;
    }
    .setup-table td:first-child,
    .setup-table td:last-child {
      padding-left: 0;
      padding-right: 0;
    }
    .setup-table td.setup-sub-cell {
      grid-area: sub;
    }
    .setup-table td.setup-tier-cell {
      grid-area: tier;
      justify-self: end;
    }
    .setup-table td.setup-imp-cell {
      grid-area: imp;
      align-self: start;
      padding-top: 2px;
    }
    .setup-table td.setup-detail-cell {
      grid-area: detail;
      min-width: 0;
    }
    .setup-table td.setup-detail-cell.is-empty {
      display: none;
    }
    .setup-detail-wrap {
      justify-content: flex-end;
      text-align: right;
      gap: 5px 8px;
    }
    .setup-rec-link {
      min-height: 30px;
      padding: 3px 10px;
    }
  }
  .tier-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px 12px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
  }
  .tier-legend-title {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .tier-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--secondary-text-color);
  }
  .tier-legend-code {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
  }
  .setup-footer {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
    gap: 8px 16px;
  }
  .setup-ext-link {
    display: inline;
    color: var(--primary-color, #03a9f4);
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.45;
    text-decoration: none;
    --mdc-icon-size: 15px;
  }
  .setup-ext-link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .setup-link-icon {
    vertical-align: -2.5px;
    margin-right: 4px;
  }
  .setup-link-tail {
    white-space: nowrap;
  }
  .setup-ext-icon {
    --mdc-icon-size: 12px;
    vertical-align: -1.5px;
    margin-left: 3px;
    opacity: 0.65;
    transition: opacity 0.15s ease;
  }
  .setup-ext-link:hover .setup-ext-icon {
    opacity: 1;
  }
  .chart-box {
    margin: 8px 0 12px;
    padding: 10px 10px 8px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
  }
  .chart-box-compact {
    margin: 0;
    padding: 10px 12px;
  }
  .calc-chart-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .calc-chart-title {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--secondary-text-color);
  }
  .calc-chart-val {
    font-size: var(--kc-font-s);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    white-space: nowrap;
  }
  .calc-night-chart-heads {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    text-align: center;
    margin-bottom: 4px;
  }
  .guide-svg-chart {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }
  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 5px 12px;
    margin-top: 8px;
    padding-top: 7px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--secondary-text-color);
    justify-content: center;
  }
  .chart-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .chart-swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--swatch);
    flex-shrink: 0;
  }
  .chart-swatch-dot {
    border-radius: 999px;
  }
  .chart-swatch-ring {
    border-radius: 999px;
    background: transparent;
    border: 1.8px dashed var(--swatch);
    box-sizing: border-box;
  }
  .chart-swatch-outline {
    width: 12px;
    height: 9px;
    border-radius: 3px;
    background: transparent;
    border: 1.8px solid var(--swatch);
    box-sizing: border-box;
  }
  .chart-swatch-dashed {
    height: 0;
    width: 14px;
    background: transparent;
    border-top: 2px dashed var(--swatch);
    border-radius: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .fg-tab-scroll,
    .tab-btn,
    .tab-btn ha-icon,
    .footer-link,
    .footer-link ha-icon,
    .diag-sym-item,
    .diag-sym-scroll,
    .diag-live-chip,
    .diag-live-ext,
    .diag-chapter-link .diag-ext-icon,
    .calc-subnav-btn ha-icon,
    .calc-basis-edit,
    .calc-preset-chip,
    .targets-live-chip,
    .targets-live-ext,
    .targets-check-summary,
    .targets-check-chevron,
    .calc-range::-webkit-slider-thumb,
    .calc-range::-moz-range-thumb,
    .mix-seg-tap,
    .mix-seg-ro,
    tbody tr,
    .hb-mode-btn ha-icon,
    .hb-search-clear,
    .hb-cat-chip,
    .hb-cat-scroll,
    .hb-ext-icon,
    .chapter-row,
    .glossary-row,
    .ai-chip,
    .ai-focus-clear,
    .ai-tool-btn .ai-chevron,
    .ai-sources-reset,
    .ai-sources-close,
    .ai-source-option,
    .ai-photo-remove,
    .ai-result-action-btn,
    .setup-rec-item,
    .setup-progress-fill,
    .setup-rec-link,
    .setup-ext-icon {
      transition: none !important;
    }
    .ai-loading-icon {
      animation: none !important;
    }
  }
`;
