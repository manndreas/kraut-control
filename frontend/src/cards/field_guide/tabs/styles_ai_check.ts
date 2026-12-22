/**
 * Lazy-loaded CSS for the Field Guide AI Grow Check tab.
 */

import { css } from "lit";

export const AI_CHECK_TAB_STYLES = css`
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
  .ai-context-right {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .ai-hdr-btn {
    min-height: 30px;
    padding: 3px 10px;
    font-size: var(--kc-font-xs);
  }
  .ai-last-saved-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    padding: 7px 11px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }
  .ai-last-saved-text {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    --mdc-icon-size: 15px;
  }
  .ai-last-saved-text ha-icon {
    color: var(--success-color, #43a047);
    flex-shrink: 0;
  }
  .ai-link-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 6px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-color, #03a9f4);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    --mdc-icon-size: 14px;
  }
  .ai-link-btn:hover {
    background: var(--kc-hover-bg);
  }
  .ai-thread {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  .ai-thread.ai-result-box {
    margin-top: 0;
    padding: 0;
    border: none;
    background: transparent;
  }
  .ai-bubble {
    padding: 12px 14px;
    border-radius: var(--kc-radius-l);
    border: 1px solid var(--kc-divider);
    min-width: 0;
  }
  .ai-bubble.is-user {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, var(--kc-surface-subtle));
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 24%, var(--kc-divider));
  }
  .ai-bubble.is-assistant {
    background: var(--kc-surface-subtle);
  }
  .ai-bubble-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .ai-bubble-role {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }
  .ai-bubble.is-assistant .ai-bubble-role ha-icon {
    color: var(--primary-color, #03a9f4);
  }
  .ai-bubble-time {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }
  .ai-user-text {
    font-size: var(--kc-font-m);
    line-height: 1.45;
    color: var(--primary-text-color);
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }
  .ai-general-pill,
  .ai-gen-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid color-mix(in srgb, #7e57c2 38%, var(--kc-divider));
    background: color-mix(in srgb, #7e57c2 11%, var(--kc-surface-card));
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    --mdc-icon-size: 13px;
  }
  .ai-bubble-meta {
    margin-top: 8px;
  }
  .ai-save-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    border-radius: var(--kc-radius-l);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, var(--kc-divider));
    background: var(--kc-surface-subtle);
  }
  .ai-save-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .ai-save-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
    --mdc-icon-size: 17px;
  }
  .ai-save-title ha-icon {
    color: var(--primary-color, #03a9f4);
  }
  .ai-save-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .ai-save-check {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: var(--kc-font-s);
    color: var(--primary-text-color);
    cursor: pointer;
  }
  .ai-save-check.is-disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }
  .ai-save-check input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 2px 0 0;
    accent-color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
  }
  .ai-save-upload-opt {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .ai-save-hint {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    line-height: 1.35;
  }
  .ai-save-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    flex-wrap: wrap;
  }
  .ai-cancel-btn {
    margin-left: auto;
    min-height: 28px;
    padding: 2px 10px;
    font-size: var(--kc-font-xs);
  }
  .ai-limit-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-s);
    color: var(--secondary-text-color);
  }
  .ai-followup-composer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding-top: 4px;
  }
  .ai-followup-row {
    display: flex;
    align-items: flex-end;
    gap: 8px;
  }
  .ai-followup-input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 54px;
    max-height: 150px;
    padding: 8px 11px;
  }
  .ai-followup-send {
    flex-shrink: 0;
    min-height: 40px;
  }
  .ai-followup-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
  }
  .ai-refresh-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    cursor: pointer;
    flex-shrink: 0;
  }
  .ai-refresh-toggle input[type="checkbox"] {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--primary-color, #03a9f4);
  }
  .ai-privacy-note {
    display: inline-flex;
    align-items: flex-start;
    gap: 5px;
    margin: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--secondary-text-color);
    --mdc-icon-size: 14px;
  }
  .ai-privacy-note ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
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
  .ai-camera-scope-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }
  .ai-camera-scope-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    --mdc-icon-size: 15px;
  }
  .ai-camera-scope-seg {
    max-width: 100%;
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
    .ai-empty-box,
    .ai-bubble,
    .ai-save-panel {
      padding: 12px;
    }
    .ai-followup-row {
      flex-direction: column;
      align-items: stretch;
    }
    .ai-followup-send {
      width: 100%;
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
`;
