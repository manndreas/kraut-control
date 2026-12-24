/**
 * Composer, Edit-Run, Export-Drawer, Trichome, AI-Entry, and Lightbox extra
 * styles for `custom:kraut-control-journal-card`.
 */

import { css } from "lit";

export const JOURNAL_PANELS_STYLES = css`
  /* Collapsible Utility Panels (Composer, Edit Run, Export Drawer) */
  .jr-panel {
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    margin-bottom: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .jr-panel .kc-input,
  .jr-panel .kc-textarea,
  .jr-panel .kc-select {
    background-color: var(--kc-surface-card);
  }

  .jr-inline-edit {
    margin-top: 6px;
    margin-bottom: 4px;
  }

  .jr-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .jr-panel-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--kc-font-m);
    font-weight: 600;
    color: var(--primary-text-color);
    min-width: 0;
  }

  .jr-panel-title ha-icon {
    --mdc-icon-size: 18px;
    color: var(--jr-primary-icon);
  }

  .jr-panel-sub {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--jr-muted-on-subtle);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jr-panel-close {
    width: 32px;
    height: 32px;
    border: none;
    background: transparent;
    color: var(--secondary-text-color);
  }

  .jr-form-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 10px 12px;
  }

  .jr-field {
    display: flex;
    flex-direction: column;
  }

  .jr-full-select {
    width: 100%;
  }

  .jr-field-hint {
    margin-top: 4px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--jr-muted-on-subtle);
  }

  .jr-backdate-box {
    padding-top: 2px;
  }

  .jr-backdate-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 4px;
  }

  .jr-backdate-head .kc-field-label {
    margin-bottom: 0;
  }

  .jr-link-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 4px 8px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--jr-primary-text);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    --mdc-icon-size: 14px;
  }

  .jr-link-btn:hover {
    background: var(--kc-hover-bg);
  }

  /* Trichome maturity check inputs & readout */
  .jr-trichome-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
  }

  .jr-trichome-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .jr-trichome-err {
    font-size: var(--kc-font-xs);
    color: color-mix(in srgb, var(--error-color, #e53935) 74%, var(--primary-text-color));
    font-weight: 500;
  }

  .jr-trichome-readout {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 4px 0 6px;
  }

  .jr-trichome-bar {
    max-width: 240px;
  }

  .jr-trichome-summary {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }

  /* AI Grow Check journal entries */
  .jr-ai-badge {
    gap: 3px;
    border-color: color-mix(in srgb, #7e57c2 40%, var(--kc-divider));
    background: color-mix(in srgb, #7e57c2 12%, var(--kc-surface-card));
    --mdc-icon-size: 12px;
  }

  .jr-ai-badge ha-icon {
    color: color-mix(in srgb, #7e57c2 66%, var(--primary-text-color));
  }

  .jr-ai-body-wrap {
    margin-top: 6px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }

  .jr-ai-body-toggle {
    padding: 4px 8px;
    margin-inline-start: -8px;
  }

  .jr-ai-body-md {
    width: 100%;
    box-sizing: border-box;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-s);
    line-height: 1.5;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }

  .jr-ai-body-md > :first-child {
    margin-top: 0;
  }

  .jr-ai-body-md > :last-child {
    margin-bottom: 0;
  }

  .jr-ai-body-md h3,
  .jr-ai-body-md h4 {
    margin: 10px 0 4px;
    font-size: var(--kc-font-m);
    font-weight: 600;
  }

  .jr-ai-body-md ul,
  .jr-ai-body-md ol {
    margin: 4px 0;
    padding-inline-start: 18px;
  }

  .jr-ai-body-md blockquote {
    margin: 6px 0;
    padding: 6px 10px;
    border-inline-start: 3px solid #7e57c2;
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
  }

  .jr-ai-body-md a {
    color: var(--jr-primary-text);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  .jr-ai-body-md code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.875em;
    padding: 1px 4px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--primary-text-color) 7%, transparent);
  }

  .jr-ai-body-md .ai-md-code {
    margin: 6px 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
    overflow-x: auto;
    max-width: 100%;
    font-size: var(--kc-font-xs);
    line-height: 1.45;
  }

  .jr-ai-body-md .ai-md-code code {
    padding: 0;
    background: none;
  }

  .jr-ai-body-md .ai-md-table-wrap {
    overflow-x: auto;
    margin: 6px 0;
  }

  .jr-ai-body-md table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-xs);
  }

  .jr-ai-body-md th,
  .jr-ai-body-md td {
    padding: 4px 8px;
    border-bottom: 1px solid var(--kc-divider);
    text-align: start;
  }

  .jr-ai-provenance {
    margin-top: 6px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
  }

  .jr-ai-provenance summary {
    box-sizing: border-box;
    min-height: 28px;
    padding: 4px 0;
    line-height: 1.4;
    cursor: pointer;
    font-weight: 500;
    user-select: none;
  }

  .jr-ai-prov-list {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 10px;
    margin: 4px 0 0;
    padding: 6px 8px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }

  .jr-ai-prov-list dt {
    font-weight: 600;
    color: var(--jr-muted-on-subtle);
  }

  .jr-ai-prov-list dd {
    margin: 0;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .jr-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .jr-cat-pill {
    min-height: 31px;
    max-width: 100%;
    min-width: 0;
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
    font-weight: 600;
    --mdc-icon-size: 15px;
  }

  .jr-cat-pill ha-icon {
    color: color-mix(
      in srgb,
      var(--cat-color, var(--primary-color, #03a9f4)) 60%,
      var(--primary-text-color)
    );
  }

  .jr-cat-pill:hover:not(:disabled) {
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
    border-color: color-mix(in srgb, var(--cat-color, var(--primary-color, #03a9f4)) 55%, transparent);
  }

  .jr-cat-pill.is-selected {
    color: var(--primary-text-color);
    border-color: var(--cat-color, var(--primary-color, #03a9f4));
    background: color-mix(
      in srgb,
      var(--cat-color, var(--primary-color, #03a9f4)) 15%,
      var(--kc-surface-card)
    );
  }

  .jr-more-tags-btn {
    min-height: 31px;
    border-style: dashed;
    background: transparent;
    color: var(--jr-muted-on-subtle);
    font-weight: 600;
    --mdc-icon-size: 14px;
    transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
  }

  .jr-more-tags-btn:hover {
    color: var(--primary-text-color);
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
  }

  .jr-custom-tag-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .jr-custom-tag-input {
    flex: 1 1 150px;
    min-width: 0;
  }

  .jr-body-textarea {
    min-height: 88px;
  }

  .jr-composer-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .jr-photo-opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .jr-photo-opts .kc-btn-secondary.is-active {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 55%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, transparent);
    color: var(--primary-text-color);
  }

  .jr-photo-opts .kc-btn-secondary.is-active ha-icon {
    color: var(--jr-primary-icon);
  }

  .jr-form-btns {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-inline-start: auto;
  }

  .jr-guard-note {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--primary-text-color);
    padding: 5px 10px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 11%, transparent);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 38%, transparent);
    border-inline-start: 3px solid var(--warning-color, #ff9800);
  }

  .jr-guard-note ha-icon {
    color: var(--kc-warn-accent);
    --mdc-icon-size: 16px;
  }

  /* Export Drawer */
  .jr-export-toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--primary-text-color);
    cursor: pointer;
    user-select: none;
  }

  .jr-export-toggle input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--primary-color, #03a9f4);
    cursor: pointer;
    flex-shrink: 0;
  }

  .jr-export-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .jr-export-scope {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .jr-export-scope-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--jr-muted-on-subtle);
  }

  .jr-export-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .jr-export-actions .kc-btn-tonal,
  .jr-export-actions .kc-btn-secondary {
    min-height: 36px;
    height: 36px;
    padding-inline: 13px;
  }

  .jr-zip-wrap,
  .jr-timelapse-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .jr-zip-wrap kc-tooltip,
  .jr-timelapse-wrap kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: 0px;
  }


  /* Journal-specific Lightbox extras (extends KC_MEDIA_LIGHTBOX_STYLES) */
  .jr-lightbox-top-slot {
    padding: 8px 14px 0;
  }

  .jr-lightbox-action-error {
    margin-top: 0;
  }

  .jr-lightbox-confirm {
    padding: 8px 14px;
    border-bottom: 1px solid var(--kc-divider);
  }

  .jr-lb-icon-btn {
    width: 34px;
    height: 34px;
  }

  .jr-lb-icon-btn.is-starred ha-icon {
    color: var(--kc-warn-accent);
  }

  .jr-lb-note-btn {
    min-height: 34px;
    padding: 5px 10px 3px;
    font-size: var(--kc-font-xs);
  }

  .jr-lightbox-caption-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-top: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }

  .jr-lb-caption-input {
    flex: 1 1 auto;
    min-width: 0;
  }

  @media (max-width: 520px) {
    .jr-lightbox-caption-bar {
      flex-wrap: wrap;
      padding: 8px 10px;
    }
    .jr-lightbox-caption-bar button {
      width: 100%;
    }
  }
`;
