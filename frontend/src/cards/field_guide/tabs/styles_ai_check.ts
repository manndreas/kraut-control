/**
 * Lazy-loaded CSS for the Field Guide AI Grow Check tab.
 */

import { css } from "lit";

export const AI_CHECK_TAB_STYLES = css`
  :host {
    /* WCAG 2.1 AA contrast-safe AI tab accents across HA Light, Core Light, Dark, and unthemed cards. */
    --ai-link: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 52%,
      var(--primary-text-color, #212121)
    );
    --ai-ok-accent: color-mix(
      in srgb,
      var(--success-color, #43a047) 72%,
      var(--primary-text-color, #212121)
    );
    --ai-night-accent: color-mix(in srgb, #5c6bc0 72%, var(--primary-text-color, #212121));
    --ai-gen-accent: color-mix(in srgb, #7e57c2 72%, var(--primary-text-color, #212121));
  }
  .ai-workspace {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    user-select: text;
    -webkit-user-select: text;
  }
  .ai-empty-box {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    padding: 16px;
    border-radius: var(--kc-radius-l);
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--kc-text-muted);
  }
  .ai-empty-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }
  .ai-empty-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    --mdc-icon-size: 18px;
  }
  .ai-empty-title ha-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }
  .ai-empty-body {
    align-items: flex-start;
  }
  .ai-empty-body ha-icon {
    margin-top: 2px;
  }
  .ai-empty-actions {
    display: flex;
    justify-content: flex-start;
    flex-wrap: wrap;
    gap: 8px;
  }
  .ai-context-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
  }
  .ai-context-label {
    min-width: 0;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.3;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }
  .ai-context-right {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }
  .ai-hdr-btn {
    min-height: 30px;
    padding-block: 4px;
    padding-inline: 10px;
    font-size: var(--kc-font-xs);
  }
  .ai-last-saved-bar {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
    padding: 8px 12px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
  }
  .ai-last-saved-text {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow-wrap: anywhere;
    --mdc-icon-size: 15px;
  }
  .ai-last-saved-text ha-icon {
    color: var(--ai-ok-accent);
    flex-shrink: 0;
  }
  .ai-link-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    margin: 0;
    padding-block: 4px;
    padding-inline: 8px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--ai-link);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    text-align: start;
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .ai-link-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }
  .ai-link-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .ai-link-btn .kc-drill-icon {
    --mdc-icon-size: 14px;
    color: currentColor;
  }
  .ai-thread {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    user-select: text;
    -webkit-user-select: text;
  }
  .ai-thread.ai-result-box {
    margin-top: 0;
    padding: 0;
    border: none;
    background: transparent;
  }
  .ai-bubble {
    box-sizing: border-box;
    padding: 13px 15px;
    border-radius: var(--kc-radius-l);
    border: none;
    min-width: 0;
    user-select: text;
    -webkit-user-select: text;
  }
  .ai-bubble.is-user {
    background: var(--kc-active-fill);
  }
  .ai-bubble.is-assistant {
    background: var(--kc-surface-tonal);
  }
  .ai-bubble-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    margin-bottom: 6px;
  }
  .ai-bubble-role {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-text-muted);
    --mdc-icon-size: 15px;
  }
  .ai-bubble.is-assistant .ai-bubble-role ha-icon {
    color: var(--kc-primary-icon);
  }
  .ai-bubble-time {
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
    flex-shrink: 0;
  }
  .ai-user-text {
    font-size: var(--kc-font-m);
    line-height: 1.45;
    color: var(--primary-text-color);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  /* Standalone pill geometry (white-space: normal cancels inherited pre-wrap indentation). */
  .ai-general-pill {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 26px;
    max-width: 100%;
    padding-block: 4px;
    padding-inline: 10px;
    border-radius: var(--kc-radius-pill);
    border: none;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    color: var(--primary-text-color);
    white-space: normal;
    --mdc-icon-size: 14px;
  }
  .ai-general-pill ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    color: var(--ai-gen-accent);
    flex-shrink: 0;
  }
  .ai-general-pill,
  .ai-gen-pill {
    border: none;
    background: color-mix(in srgb, #7e57c2 14%, var(--kc-surface-card));
  }
  .ai-bubble-meta {
    margin-top: 8px;
  }
  .ai-save-panel {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    padding: 13px 15px;
    border-radius: var(--kc-radius-l);
    border: none;
    background: var(--kc-surface-tonal);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-color, #03a9f4) 36%, transparent);
  }
  .ai-save-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }
  .ai-save-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    --mdc-icon-size: 17px;
  }
  .ai-save-title ha-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }
  .ai-save-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .ai-save-check {
    box-sizing: border-box;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
    min-height: 28px;
    padding-block: 3px;
    font-size: var(--kc-font-s);
    line-height: 1.35;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .ai-save-check input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 1px 0 0;
    accent-color: var(--kc-primary-icon);
    flex-shrink: 0;
    cursor: pointer;
  }
  .ai-save-upload-opt {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .ai-save-hint {
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .ai-save-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    flex-wrap: wrap;
  }
  .ai-save-spin {
    animation: fg-spin 1s linear infinite;
  }
  @keyframes fg-spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
  .ai-cancel-btn {
    margin-inline-start: auto;
    min-height: 28px;
    padding-block: 4px;
    padding-inline: 10px;
    font-size: var(--kc-font-xs);
  }
  .ai-limit-banner {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-s);
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }
  .ai-followup-composer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    margin: 0;
    padding-top: 4px;
  }
  .ai-followup-row {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    min-width: 0;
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
  .ai-followup-send ha-icon[icon="mdi:send"]:dir(rtl),
  :host(:dir(rtl)) .ai-followup-send ha-icon[icon="mdi:send"] {
    scale: -1 1;
  }
  .ai-followup-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    min-width: 0;
  }
  .ai-refresh-toggle {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    min-height: 28px;
    padding-block: 2px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .ai-refresh-toggle input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--kc-primary-icon);
    flex-shrink: 0;
    cursor: pointer;
  }
  /* Mute disabled checkbox labels via color (not opacity) so dark-period safety hints stay >= 4.5:1. */
  .ai-save-check.is-disabled,
  .ai-save-check:has(input:disabled),
  .ai-refresh-toggle:has(input:disabled),
  .ai-source-option:has(input:disabled) {
    color: var(--kc-text-muted);
    cursor: not-allowed;
  }
  .ai-save-check input[type="checkbox"]:disabled,
  .ai-refresh-toggle input[type="checkbox"]:disabled,
  .ai-source-option input[type="checkbox"]:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
  .ai-privacy-note {
    display: inline-flex;
    align-items: flex-start;
    gap: 5px;
    min-width: 0;
    margin: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
    --mdc-icon-size: 14px;
  }
  .ai-privacy-note ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
  }
  .kc-chip.is-muted.ai-readonly-pill {
    font-weight: 600;
  }
  .ai-readonly-pill kc-tooltip {
    --kc-tip-gap: 1px;
  }
  .ai-chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  /* Borderless Material 3 tonal interactive quick-prompt chips. */
  .kc-chip.is-filter.ai-chip {
    min-height: 30px;
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    text-align: start;
    overflow-wrap: anywhere;
    user-select: none;
    -webkit-user-select: none;
  }
  .kc-chip.is-filter.ai-chip.is-symptom ha-icon {
    color: var(--kc-primary-icon);
  }
  .kc-chip.is-filter.ai-chip:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
    color: var(--primary-text-color);
  }
  .kc-chip.is-filter.ai-chip:is(.active, [aria-pressed="true"]) {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .kc-chip.is-filter.ai-chip:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  /* Keep shared input/textarea focus borders crisp inside the AI tab. */
  .ai-workspace :is(.kc-input, .kc-textarea):hover:where(:not(:disabled)),
  .ai-workspace :is(.kc-input, .kc-textarea):focus-visible {
    border-color: var(--kc-primary-icon);
  }
  .ai-composer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    margin: 0;
  }
  .ai-textarea-wrap {
    box-sizing: border-box;
    position: relative;
    width: 100%;
    min-width: 0;
  }
  .ai-focus-input {
    display: block;
    min-height: 62px;
    max-height: 180px;
    padding: 9px 12px;
  }
  .ai-focus-input.has-clear {
    padding-inline-end: 36px;
  }
  .ai-focus-clear {
    appearance: none;
    box-sizing: border-box;
    position: absolute;
    top: 6px;
    inset-inline-end: 6px;
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--kc-text-muted);
    font: inherit;
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .ai-focus-clear:hover:not(:disabled) {
    background: rgba(127, 127, 127, 0.16);
    color: var(--primary-text-color);
  }
  .ai-focus-clear:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ai-action-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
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
    padding-block: 6px;
    padding-inline: 11px;
    font-variant-numeric: tabular-nums;
  }
  .kc-btn-secondary.ai-tool-btn.is-open {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color);
  }
  .ai-tool-btn .ai-chevron {
    --mdc-icon-size: 16px;
    margin-inline-start: -2px;
    transition: transform var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .ai-tool-btn.is-open .ai-chevron {
    transform: rotate(180deg);
  }
  .ai-run-btn {
    order: 2;
    min-width: 148px;
    max-width: 100%;
    flex-shrink: 0;
  }
  .ai-camera-scope-row {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    padding: 7px 11px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
  }
  .ai-camera-scope-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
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
    min-width: 0;
    padding: 11px 13px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
  }
  .ai-sources-drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--kc-divider);
  }
  .ai-sources-drawer-title {
    min-width: 0;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }
  .ai-sources-drawer-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .ai-sources-reset {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    margin: 0;
    padding-block: 4px;
    padding-inline: 8px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--ai-link);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .ai-sources-reset:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }
  .ai-sources-reset:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .ai-sources-close {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--kc-text-muted);
    font: inherit;
    cursor: pointer;
    flex-shrink: 0;
    --mdc-icon-size: 16px;
    transition:
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .ai-sources-close:hover:not(:disabled) {
    background: rgba(127, 127, 127, 0.16);
    color: var(--primary-text-color);
  }
  .ai-sources-close:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ai-sources-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px 12px;
  }
  .ai-source-option {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 32px;
    padding: 3px 6px;
    border-radius: var(--kc-radius-s);
    font-size: var(--kc-font-m);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    cursor: pointer;
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .ai-source-option:hover:not(:has(input:disabled)) {
    background: var(--kc-hover-bg);
  }
  .ai-source-option input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--kc-primary-icon);
    flex-shrink: 0;
    cursor: pointer;
  }
  /* Hidden native file input triggered via #btn-ai-photo (display: none keeps it out of tab order). */
  .ai-file-input {
    display: none;
  }
  .ai-photo-area {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .ai-photo-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .ai-photo-thumb {
    box-sizing: border-box;
    position: relative;
    width: 64px;
    height: 64px;
    border-radius: var(--kc-radius-m);
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    flex-shrink: 0;
  }
  .ai-photo-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ai-photo-remove {
    appearance: none;
    box-sizing: border-box;
    position: absolute;
    top: 2px;
    inset-inline-end: 2px;
    width: 24px;
    height: 24px;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: 999px;
    background: var(--kc-scrim-heavy, rgba(0, 0, 0, 0.78));
    color: #fff;
    font: inherit;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    --mdc-icon-size: 14px;
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .ai-photo-remove:hover:not(:disabled) {
    background: var(--error-color, #db4437);
  }
  /* Keep focus ring inside .ai-photo-thumb's 2px inset (unclipped by overflow: hidden) with inner white contrast. */
  .ai-photo-remove:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 0;
    box-shadow: inset 0 0 0 2px #fff;
  }
  .ai-photo-remove:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ai-photo-privacy {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
    --mdc-icon-size: 14px;
  }
  .ai-photo-privacy ha-icon {
    color: var(--ai-ok-accent);
    flex-shrink: 0;
  }
  .ai-error-box {
    margin-top: 2px;
  }
  .ai-result-box {
    box-sizing: border-box;
    margin-top: 2px;
    padding: 15px 16px;
    border-radius: var(--kc-radius-l);
    border: none;
    background: var(--kc-surface-tonal);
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
    flex-wrap: wrap;
    gap: 7px;
    min-width: 0;
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
    --mdc-icon-size: 17px;
  }
  .ai-loading-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
    animation: kc-pulse 1.5s ease-in-out infinite;
  }
  .ai-loading-skel {
    gap: 8px;
  }
  .ai-loading-skel .kc-skel-box {
    background: color-mix(in srgb, var(--primary-text-color, #212121) 10%, transparent);
  }
  .ai-loading-hint {
    margin: 0;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }
  .ai-result-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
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
    background: var(--kc-surface-card);
    font-weight: 500;
  }
  .ai-meta-chip ha-icon {
    color: var(--kc-text-muted);
  }
  .ai-meta-chip.is-ok {
    border: none;
    background: var(--kc-tint-ok);
  }
  .ai-meta-chip.is-ok ha-icon {
    color: var(--ai-ok-accent);
  }
  .ai-meta-chip.is-night {
    border: none;
    background: color-mix(in srgb, #5c6bc0 14%, var(--kc-surface-card));
  }
  .ai-meta-chip.is-night ha-icon {
    color: var(--ai-night-accent);
  }
  .ai-result-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .ai-result-action-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    margin: 0;
    padding: 0;
    border-radius: var(--kc-radius-s);
    border: none;
    background: var(--kc-surface-card);
    color: var(--kc-text-muted);
    font: inherit;
    cursor: pointer;
    --mdc-icon-size: 16px;
    transition:
      box-shadow var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-fast, 120ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .ai-result-action-btn:hover:where(:not(:disabled)) {
    box-shadow: inset 0 0 0 1px var(--kc-primary-icon);
    color: var(--primary-text-color);
    background: var(--kc-surface-tonal-hover);
  }
  .ai-result-action-btn.is-copied {
    box-shadow: inset 0 0 0 1px var(--ai-ok-accent);
    color: var(--ai-ok-accent);
  }
  .ai-result-action-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  /* Layer Field Guide typography/accent tokens over shared KC_MARKDOWN_STYLES (.kc-md). */
  .ai-md {
    user-select: text;
    -webkit-user-select: text;
    --kc-md-font-size: var(--kc-font-m);
    --kc-md-lh: 1.55;
    --kc-md-quote-accent: var(--kc-primary-icon);
    --kc-md-quote-bg: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));
    --kc-md-link: var(--ai-link);
    --kc-md-code-bg: var(--kc-surface-card);
  }
  .ai-md h3 {
    margin: 14px 0 6px;
    font-size: var(--kc-font-subhead);
  }
  .ai-md .ai-md-code,
  .ai-md .ai-md-table-wrap {
    overscroll-behavior-x: contain;
  }
  .ai-md table {
    font-size: var(--kc-font-s);
  }
  .ai-md th {
    padding: 7px 10px;
  }
  .ai-md td {
    padding: 6px 10px;
    white-space: normal;
    overflow-wrap: break-word;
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
      min-width: 0;
    }
    .ai-sources-grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .ai-result-box:not(.ai-thread),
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
  @supports (text-box: trim-both cap alphabetic) {
    :where(.ai-hdr-btn, .ai-link-btn, .ai-general-pill, .ai-cancel-btn, .ai-tool-btn)
      > span:where(:not(.kc-sr-only)) {
      text-box: trim-both cap alphabetic;
    }
  }
  @media (forced-colors: active) {
    .ai-empty-box,
    .ai-last-saved-bar,
    .ai-bubble,
    .ai-limit-banner,
    .ai-camera-scope-row,
    .ai-sources-drawer,
    .ai-result-box:not(.ai-thread) {
      border: 1px solid CanvasText;
    }
    .ai-bubble.is-user,
    .ai-save-panel {
      border: 1px solid Highlight;
    }
    .ai-result-action-btn {
      border: 1px solid ButtonBorder;
    }
    .kc-chip.is-filter.ai-chip:is(.active, [aria-pressed="true"]),
    .kc-btn-secondary.ai-tool-btn.is-open {
      background: Highlight;
      border-color: Highlight;
      color: HighlightText;
    }
    .kc-chip.is-filter.ai-chip:is(.active, [aria-pressed="true"]) ha-icon,
    .kc-btn-secondary.ai-tool-btn.is-open ha-icon {
      color: HighlightText;
    }
    .ai-result-action-btn.is-copied {
      border-color: Highlight;
      color: Highlight;
    }
    .ai-photo-remove {
      background: Canvas;
      color: ButtonText;
      border: 1px solid ButtonText;
    }
    .ai-photo-remove:hover:not(:disabled) {
      border-color: Highlight;
      color: Highlight;
    }
    .ai-photo-remove:focus-visible {
      outline: 2px solid Highlight;
      outline-offset: 0;
      box-shadow: none;
    }
    .ai-loading-skel .kc-skel-box {
      border: 1px solid CanvasText;
    }
    .ai-md :not(pre) > code {
      border: 1px solid CanvasText;
    }
    .kc-chip.is-filter.ai-chip:disabled,
    .ai-photo-remove:disabled,
    .ai-result-action-btn:disabled {
      border-color: GrayText;
      color: GrayText;
    }
    .ai-link-btn:disabled,
    .ai-focus-clear:disabled,
    .ai-sources-reset:disabled,
    .ai-sources-close:disabled,
    .ai-save-check.is-disabled,
    .ai-save-check:has(input:disabled),
    .ai-refresh-toggle:has(input:disabled),
    .ai-source-option:has(input:disabled) {
      color: GrayText;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ai-save-spin,
    .ai-loading-icon {
      animation: none;
    }
    .ai-link-btn,
    .ai-focus-clear,
    .ai-tool-btn .ai-chevron,
    .ai-sources-reset,
    .ai-sources-close,
    .ai-source-option,
    .ai-photo-remove,
    .ai-result-action-btn {
      transition: none;
    }
  }
`;
