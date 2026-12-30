/**
 * Composer, Edit-Run, Export-Drawer, Trichome, AI-Entry, and Lightbox extra
 * styles for `custom:kraut-control-journal-card`.
 */

import { css } from "lit";

export const JOURNAL_PANELS_STYLES = css`
  /* Collapsible Utility Panels (Composer, Edit Run, Export Drawer) */
  .jr-panel {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    padding: 12px 14px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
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
    min-width: 0;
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
    color: var(--kc-primary-accent);
  }

  .jr-panel-sub {
    min-width: 0;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    color: var(--kc-subtle-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jr-panel-close {
    width: 32px;
    height: 32px;
    border: none;
    background: transparent;
    color: var(--kc-subtle-muted);
  }

  .jr-form-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px 12px;
  }

  .jr-field {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .jr-full-select {
    width: 100%;
  }

  .jr-field-hint {
    margin-top: 4px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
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
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    margin: 0;
    padding: 4px 8px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--kc-primary-ink);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.2;
    text-align: start;
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .jr-link-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    flex-shrink: 0;
  }

  .jr-link-btn:hover:not(:disabled) {
    background: var(--kc-state-hover);
    color: var(--kc-primary-ink);
  }

  .jr-link-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @supports (text-box: trim-both cap alphabetic) {
    .jr-link-btn > span:where(:not(.kc-sr-only)) {
      text-box: trim-both cap alphabetic;
    }
  }

  /* Trichome maturity check inputs & readout */
  .jr-trichome-box {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 9px 10px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-card);
  }

  .jr-trichome-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  /* Align inputs along the bottom edge if a longer localized label (e.g. German) wraps on 360px inline edit. */
  .jr-trichome-grid .jr-field {
    justify-content: flex-end;
  }

  .jr-trichome-grid .kc-field-label {
    overflow-wrap: break-word;
  }

  .jr-trichome-grid .kc-input {
    padding-inline: 8px;
  }

  .jr-trichome-err {
    min-height: 1.35em;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-error-accent);
    font-weight: 500;
  }

  .jr-trichome-box .jr-field-hint {
    margin-top: 0;
    min-height: 1.35em;
  }

  .jr-trichome-readout {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 4px 0 6px;
    min-width: 0;
    max-width: 100%;
  }

  .jr-trichome-bar {
    max-width: 240px;
  }

  .jr-trichome-summary {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
  }

  /* AI Grow Check journal entries */
  .jr-ai-badge {
    gap: 3px;
    background: color-mix(in srgb, #7e57c2 14%, var(--kc-surface-card));
    --mdc-icon-size: 12px;
  }

  .jr-ai-badge ha-icon {
    color: color-mix(in srgb, #7e57c2 66%, var(--primary-text-color, #212121));
  }

  /* Contextual cuttings count input & timeline badge */
  .jr-cuttings-box {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 9px 10px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-card);
  }

  .jr-cuttings-input {
    max-width: 160px;
  }

  .jr-cuttings-badge {
    gap: 3px;
    background: color-mix(in srgb, #43a047 14%, var(--kc-surface-card));
    --mdc-icon-size: 12px;
  }

  .jr-cuttings-badge ha-icon {
    color: color-mix(in srgb, #43a047 66%, var(--primary-text-color, #212121));
  }

  .jr-ai-provenance {
    margin-top: 6px;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    min-width: 0;
    max-width: 100%;
  }

  .jr-ai-provenance summary {
    box-sizing: border-box;
    min-height: 28px;
    padding: 4px 0;
    border-radius: var(--kc-radius-s);
    line-height: 1.4;
    cursor: pointer;
    font-weight: 500;
    user-select: none;
  }

  .jr-ai-provenance summary:hover {
    color: var(--primary-text-color);
  }

  .jr-ai-prov-list {
    box-sizing: border-box;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 2px 10px;
    max-width: 100%;
    margin: 4px 0 0;
    padding: 7px 10px;
    border-radius: var(--kc-radius-s);
    border: none;
    background: var(--kc-surface-tonal);
  }

  .jr-ai-prov-list dt {
    font-weight: 600;
    color: var(--kc-subtle-muted);
  }

  .jr-ai-prov-list dd {
    min-width: 0;
    margin: 0;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .jr-ai-prov-list code {
    font-size: inherit;
    overflow-wrap: anywhere;
  }

  .jr-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  /* Match .kc-chip.is-filter (0,2,0) specificity so height and weight overrides apply reliably. */
  .kc-chip.jr-cat-pill {
    min-height: 31px;
    max-width: 100%;
    min-width: 0;
    background: var(--kc-surface-card);
    color: var(--kc-subtle-muted);
    font-weight: 600;
    --mdc-icon-size: 15px;
  }

  .kc-chip.jr-cat-pill ha-icon {
    color: color-mix(
      in srgb,
      var(--cat-color, var(--primary-color, #03a9f4)) 60%,
      var(--primary-text-color, #212121)
    );
  }

  .kc-chip.jr-cat-pill:hover:where(:not(:disabled):not(.is-selected)) {
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
    box-shadow: inset 0 0 0 1px
      color-mix(
        in srgb,
        var(--cat-color, var(--primary-color, #03a9f4)) 68%,
        var(--primary-text-color, #212121)
      );
  }

  /* Beat KC_CHIP_STYLES .kc-chip.is-filter[aria-pressed="true"] (0,3,0) so each tag keeps its semantic --cat-color. */
  .kc-chip.is-filter.jr-cat-pill.is-selected {
    color: var(--primary-text-color);
    box-shadow: inset 0 0 0 1.5px
      color-mix(
        in srgb,
        var(--cat-color, var(--primary-color, #03a9f4)) 68%,
        var(--primary-text-color, #212121)
      );
    background: color-mix(
      in srgb,
      var(--cat-color, var(--primary-color, #03a9f4)) 15%,
      var(--kc-surface-card)
    );
  }

  .kc-chip.jr-cat-pill:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .kc-chip.jr-more-tags-btn {
    min-height: 31px;
    border: 1px dashed var(--kc-control-border);
    background: transparent;
    color: var(--kc-subtle-muted);
    font-weight: 600;
    --mdc-icon-size: 14px;
    transition:
      border-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-chip.jr-more-tags-btn:hover:where(:not(:disabled)) {
    color: var(--primary-text-color);
    border-color: var(--kc-primary-accent);
    background: var(--kc-state-hover);
  }

  .jr-custom-tag-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
    max-width: 100%;
  }

  .jr-custom-tag-input {
    flex: 1 1 150px;
    min-width: 0;
  }

  .jr-content-textarea {
    min-height: 84px;
  }

  .jr-composer-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .jr-photo-opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .jr-photo-opts .kc-btn-secondary.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--primary-text-color);
  }

  .jr-photo-opts .kc-btn-secondary.is-active ha-icon {
    color: var(--kc-primary-accent);
  }

  .jr-form-btns {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    max-width: 100%;
    margin-inline-start: auto;
  }

  .jr-guard-note {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    border: none;
    background: var(--kc-tint-warn);
    border-inline-start: 3px solid var(--kc-warn-accent);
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
    min-width: 0;
    max-width: 100%;
    min-height: 32px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.35;
    color: var(--primary-text-color);
    cursor: pointer;
    user-select: none;
  }

  .jr-export-toggle:has(input:disabled) {
    cursor: not-allowed;
  }

  .jr-export-toggle input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--kc-primary-accent);
    cursor: pointer;
    flex-shrink: 0;
  }

  .jr-export-toggle input[type="checkbox"]:disabled {
    cursor: not-allowed;
  }

  .jr-export-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
  }

  .jr-export-scope {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
    max-width: 100%;
  }

  .jr-export-scope-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
  }

  .jr-export-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  .jr-export-actions .kc-btn-tonal,
  .jr-export-actions .kc-btn-secondary {
    min-height: 36px;
    padding-inline: 13px;
  }

  .jr-zip-wrap,
  .jr-timelapse-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  .jr-zip-wrap kc-tooltip,
  .jr-timelapse-wrap kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }

  /* Journal-specific Lightbox extras (extends KC_MEDIA_LIGHTBOX_STYLES) */
  .jr-lightbox-top-slot {
    box-sizing: border-box;
    min-width: 0;
    padding: 8px 14px 0;
  }

  .jr-lightbox-action-error {
    margin-top: 0;
  }

  .jr-lightbox-confirm {
    box-sizing: border-box;
    min-width: 0;
    padding: 8px 14px;
    border-bottom: 1px solid var(--kc-divider);
  }

  /* Override timeline .kc-confirm-bar.jr-confirm-bar (0,2,0) margin and error-tinted default for shared-photo unlink warnings. */
  .jr-lightbox-confirm .kc-confirm-bar.jr-confirm-bar {
    margin-top: 0;
  }

  .jr-lightbox-confirm .kc-confirm-bar.is-warn.jr-confirm-bar {
    background: var(--kc-tint-warn);
  }

  .jr-lb-icon-btn {
    width: 34px;
    height: 34px;
  }

  .kc-icon-btn.jr-lb-icon-btn.is-active {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
    color: var(--kc-primary-accent);
  }

  .jr-lb-note-btn {
    min-height: 34px;
    padding-inline: 10px;
  }

  .jr-lightbox-caption-wrap {
    display: flex;
    flex-direction: column;
    min-width: 0;
    border-top: 1px solid var(--kc-divider);
    background: var(--kc-surface-tonal);
  }

  .jr-lb-caption-title-ctx {
    padding: 8px 14px 0;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.35;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .jr-lightbox-caption-wrap > .jr-lightbox-caption-bar {
    border-top: none;
  }

  .jr-lightbox-caption-bar {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 8px 14px;
    border-top: 1px solid var(--kc-divider);
    background: var(--kc-surface-tonal);
  }

  .jr-lightbox-caption-bar.is-readonly {
    justify-content: space-between;
    gap: 10px 12px;
  }

  .jr-lb-caption-preview {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 200px;
    min-width: 0;
  }

  .jr-lb-caption-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.35;
    color: var(--primary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jr-lb-caption-excerpt {
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .jr-lb-caption-input {
    flex: 1 1 200px;
    min-width: 0;
    background-color: var(--kc-surface-card);
  }

  .jr-lightbox-caption-bar button {
    flex-shrink: 0;
  }

  /* Viewport query matches KC_MEDIA_LIGHTBOX_STYLES because showModal() sizes the lightbox to the viewport, not ha-card. */
  @media (max-width: 520px) {
    .jr-lightbox-top-slot {
      padding: 8px 10px 0;
    }
    .jr-lightbox-confirm {
      padding: 8px 10px;
    }
    .jr-lb-caption-title-ctx {
      padding: 8px 10px 0;
    }
    .jr-lightbox-caption-bar {
      flex-wrap: wrap;
      padding: 8px 10px;
    }
    .jr-lightbox-caption-bar button {
      width: 100%;
    }
  }

  @media (pointer: coarse) {
    .jr-link-btn {
      min-height: 44px;
    }
  }

  @media (forced-colors: active) {
    .jr-panel,
    .jr-trichome-box,
    .jr-cuttings-box,
    .jr-ai-prov-list {
      border: 1px solid CanvasText;
    }

    .jr-guard-note {
      border: 1px solid CanvasText;
      border-inline-start-width: 3px;
    }

    .kc-chip.is-filter.jr-cat-pill.is-selected {
      background: Highlight;
      color: HighlightText;
      border: 1px solid Highlight;
    }

    .kc-chip.is-filter.jr-cat-pill.is-selected ha-icon {
      color: HighlightText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .jr-link-btn,
    .kc-chip.jr-more-tags-btn {
      transition: none;
    }
  }
`;
