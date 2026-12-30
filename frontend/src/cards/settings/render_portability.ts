/**
 * Per-growbox JSON export / dry-run validated import drawer renderer for
 * `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type {
  SettingsExportPayload,
  SettingsGrowboxPayload,
  SettingsImportDiffItem,
  SettingsImportResultPayload,
} from "../../types.ts";
import { formatImportValidationCode } from "./helpers.ts";
import type { SettingsTranslate } from "./portability_controller.ts";

/** Narrow controller surface consumed by the portability drawer renderer. */
export interface PortabilityDrawerController {
  readonly openDrawerEntryId: string | null;
  readonly exportData: SettingsExportPayload | null;
  readonly exportBusy: boolean;
  readonly importText: string;
  readonly importParseError: string | null;
  readonly importPreview: SettingsImportResultPayload | null;
  readonly importBusy: boolean;
  readonly importConfirmPending: boolean;
  downloadExportJson(box: SettingsGrowboxPayload): void;
  copyExportJson(): Promise<void>;
  setImportText(text: string): void;
  handleImportFileChange(ev: Event): Promise<void>;
  runImport(entryId: string, dryRun: boolean): Promise<void>;
  requestImportApply(entryId: string, preview: SettingsImportResultPayload): void;
  cancelImportConfirm(restoreFocus?: boolean): void;
  handleKeydown(ev: KeyboardEvent): boolean;
}

interface PortabilityDomIds {
  readonly drawerId: string;
  readonly importHintId: string;
  readonly textareaId: string;
  readonly fileInputId: string;
  readonly errorId: string;
  readonly invalidId: string;
  readonly confirmTitleId: string;
  readonly confirmMidRunId: string;
  readonly confirmReloadId: string;
  readonly diffCaptionId: string;
}

// Encode `%`, whitespace, and control chars so DOM IDs remain collision-free single tokens
// in `for`, `aria-controls`, `aria-labelledby`, and `aria-describedby`.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly encode ASCII control chars in DOM id tokens
const _UNSAFE_DOM_ID_CHAR_RE = /[%\s\u0000-\u001f\u007f]/g;

function _toDomIdSuffix(entryId: string): string {
  const encoded = entryId.replace(
    _UNSAFE_DOM_ID_CHAR_RE,
    (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
  return encoded || "default";
}

/** Build the stable, token-safe DOM id for a growbox's portability drawer (`aria-controls` target). */
export function portabilityDrawerId(entryId: string): string {
  return `sh-drawer-${_toDomIdSuffix(entryId)}`;
}

function _buildDomIds(entryId: string): PortabilityDomIds {
  const suffix = _toDomIdSuffix(entryId);
  return {
    drawerId: portabilityDrawerId(entryId),
    importHintId: `sh-import-hint-${suffix}`,
    textareaId: `sh-import-json-${suffix}`,
    fileInputId: `sh-import-file-${suffix}`,
    errorId: `sh-import-error-${suffix}`,
    invalidId: `sh-import-invalid-${suffix}`,
    confirmTitleId: `sh-import-confirm-title-${suffix}`,
    confirmMidRunId: `sh-import-confirm-mid-run-${suffix}`,
    confirmReloadId: `sh-import-confirm-reload-${suffix}`,
    diffCaptionId: `sh-import-diff-caption-${suffix}`,
  };
}

function _safeNonNegativeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function _isDiffItem(item: unknown): item is SettingsImportDiffItem {
  if (item === null || typeof item !== "object" || Array.isArray(item)) {
    return false;
  }
  const key = (item as { key?: unknown }).key;
  return typeof key === "string" && key.trim().length > 0;
}

function _extractDiffChanges(changes: unknown): SettingsImportDiffItem[] {
  if (!Array.isArray(changes)) return [];
  return changes.filter(_isDiffItem);
}

function _extractInvalidEntries(invalidKeys: unknown): [string, string][] {
  if (invalidKeys === null || typeof invalidKeys !== "object" || Array.isArray(invalidKeys)) {
    return [];
  }
  const entries: [string, string][] = [];
  for (const [key, code] of Object.entries(invalidKeys as Record<string, unknown>)) {
    entries.push([key, typeof code === "string" ? code : String(code ?? "")]);
  }
  return entries;
}

function _extractSkippedKeys(skippedKeys: unknown): string[] {
  if (!Array.isArray(skippedKeys)) return [];
  return skippedKeys
    .filter((key): key is string => typeof key === "string")
    .map((key) => key.trim())
    .filter((key) => key.length > 0);
}

function _renderExportBlock(
  box: SettingsGrowboxPayload,
  activeExp: SettingsExportPayload | null,
  exportBusy: boolean,
  portability: PortabilityDrawerController,
  t: SettingsTranslate,
): TemplateResult {
  const exportDiffCount = activeExp ? _safeNonNegativeCount(activeExp.diff_count) : 0;

  return html`
    <div class="sh-drawer-block">
      <div class="sh-drawer-title">
        <ha-icon icon="mdi:export" aria-hidden="true"></ha-icon>
        <span>${t("export_heading")}</span>
      </div>
      <div class="sh-drawer-hint">${t("export_hint")}</div>
      <div class="sh-drawer-actions">
        <button
          type="button"
          class="kc-btn-secondary"
          aria-busy=${exportBusy ? "true" : nothing}
          data-export-download
          ?disabled=${exportBusy || !activeExp}
          @click=${() => portability.downloadExportJson(box)}
        >
          <ha-icon icon="mdi:download" aria-hidden="true"></ha-icon>
          <span>${t("export_download")}</span>
        </button>
        <button
          type="button"
          class="kc-btn-secondary"
          aria-busy=${exportBusy ? "true" : nothing}
          data-export-copy
          ?disabled=${exportBusy || !activeExp}
          @click=${() => void portability.copyExportJson()}
        >
          <ha-icon icon="mdi:content-copy" aria-hidden="true"></ha-icon>
          <span>${t("export_copy")}</span>
        </button>
        <span
          class="kc-live-region ${activeExp ? "" : "is-empty"}"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          ${
            activeExp
              ? html`
                  <span class="kc-chip" data-export-summary>
                    ${
                      exportDiffCount > 0
                        ? t("export_diff_summary", { count: exportDiffCount })
                        : t("export_no_diffs")
                    }
                  </span>
                `
              : nothing
          }
        </span>
        ${
          !activeExp && exportBusy
            ? html`<span class="kc-chip" aria-hidden="true">…</span>`
            : nothing
        }
      </div>
    </div>
  `;
}

function _renderImportConfirmBar(
  entryId: string,
  preview: SettingsImportResultPayload,
  changeCount: number,
  importBusy: boolean,
  ids: PortabilityDomIds,
  portability: PortabilityDrawerController,
  t: SettingsTranslate,
): TemplateResult {
  const descIds = [
    preview.has_mid_run_risky ? ids.confirmMidRunId : "",
    preview.requires_reload ? ids.confirmReloadId : "",
  ]
    .filter(Boolean)
    .join(" ");

  return html`
    <div
      class="kc-confirm-bar is-warn"
      role="alertdialog"
      aria-modal="false"
      aria-labelledby=${ids.confirmTitleId}
      aria-describedby=${descIds || nothing}
      data-import-confirm-bar
    >
      <div class="sh-confirm-text">
        <span id=${ids.confirmTitleId} class="sh-confirm-title">
          ${
            changeCount === 1
              ? t("import_confirm_risky_one_title")
              : t("import_confirm_risky_title", { count: changeCount })
          }
        </span>
        ${
          preview.has_mid_run_risky
            ? html`
                <span id=${ids.confirmMidRunId} class="sh-confirm-note">
                  ${t("confirm_mid_run_note")}
                </span>
              `
            : nothing
        }
        ${
          preview.requires_reload
            ? html`
                <span id=${ids.confirmReloadId} class="sh-confirm-note">
                  ${t("confirm_reload_note")}
                </span>
              `
            : nothing
        }
      </div>
      <div class="kc-confirm-actions">
        <button
          type="button"
          class="kc-btn-tonal"
          aria-busy=${importBusy ? "true" : nothing}
          data-import-confirm-apply
          ?disabled=${importBusy}
          @click=${() => void portability.runImport(entryId, false)}
        >
          ${t("confirm_apply")}
        </button>
        <button
          type="button"
          class="kc-btn-secondary"
          data-import-confirm-cancel
          ?disabled=${importBusy}
          @click=${() => portability.cancelImportConfirm(true)}
        >
          ${t("confirm_cancel")}
        </button>
      </div>
    </div>
  `;
}

function _renderDiffTable(
  changes: readonly SettingsImportDiffItem[],
  captionId: string,
  t: SettingsTranslate,
): TemplateResult {
  return html`
    <div
      class="sh-diff-table-wrap"
      role="region"
      aria-labelledby=${captionId}
      tabindex="0"
      data-import-diff-table
    >
      <table class="sh-diff-table kc-tabular">
        <caption id=${captionId} class="kc-sr-only">${t("import_preview_btn")}</caption>
        <thead>
          <tr>
            <th scope="col">${t("import_col_setting")}</th>
            <th scope="col">${t("import_col_current")}</th>
            <th scope="col">${t("import_col_next")}</th>
          </tr>
        </thead>
        <tbody>
          ${changes.map(
            (ch) => html`
              <tr data-diff-key=${ch.key}>
                <td>
                  <span>${ch.label || ch.key}</span>
                  ${
                    ch.mid_run_risky || ch.requires_reload
                      ? html`
                          <span class="sh-diff-badges">
                            ${
                              ch.mid_run_risky
                                ? html`<span class="kc-chip is-compact is-muted sh-badge is-mid-run">${t("badge_mid_run")}</span>`
                                : nothing
                            }
                            ${
                              ch.requires_reload
                                ? html`<span class="kc-chip is-compact is-muted sh-badge is-reload">${t("badge_reload")}</span>`
                                : nothing
                            }
                          </span>
                        `
                      : nothing
                  }
                </td>
                <td>${ch.current_display ?? ""}</td>
                <td class="sh-diff-next">${ch.next_display ?? ""}</td>
              </tr>
            `,
          )}
        </tbody>
      </table>
    </div>
  `;
}

export function renderPortabilityDrawer(
  box: SettingsGrowboxPayload,
  portability: PortabilityDrawerController,
  t: SettingsTranslate,
): TemplateResult | typeof nothing {
  if (portability.openDrawerEntryId !== box.entry_id) return nothing;

  const ids = _buildDomIds(box.entry_id);
  const exp = portability.exportData;
  const activeExp = exp && (!exp.entry_id || exp.entry_id === box.entry_id) ? exp : null;
  const preview = portability.importPreview;
  const activePreview =
    preview && (!preview.entry_id || preview.entry_id === box.entry_id) ? preview : null;

  const parseError = portability.importParseError?.trim() || null;
  const invalidEntries = activePreview ? _extractInvalidEntries(activePreview.invalid_keys) : [];
  const skippedKeys = activePreview ? _extractSkippedKeys(activePreview.skipped_keys) : [];
  const changes = activePreview ? _extractDiffChanges(activePreview.changes) : [];
  const changeCount = changes.length;
  const applicablePreview =
    activePreview?.ok && changeCount > 0 && invalidEntries.length === 0 ? activePreview : null;

  const importBusy = portability.importBusy;
  const textareaInvalid = Boolean(parseError || invalidEntries.length > 0);
  const textareaDescribedBy = [
    ids.importHintId,
    parseError ? ids.errorId : "",
    invalidEntries.length > 0 ? ids.invalidId : "",
  ]
    .filter(Boolean)
    .join(" ");

  const hasImportFailed = Boolean(
    activePreview && !activePreview.ok && invalidEntries.length === 0,
  );
  const hasErrorAlert = Boolean(parseError || invalidEntries.length > 0 || hasImportFailed);
  const hasNoChanges = Boolean(
    activePreview?.ok && changeCount === 0 && invalidEntries.length === 0,
  );
  const hasPreviewStatus = skippedKeys.length > 0 || hasNoChanges;

  return html`
    <div
      id=${ids.drawerId}
      class="sh-drawer"
      data-portability-drawer=${box.entry_id}
      @keydown=${(ev: KeyboardEvent) => {
        portability.handleKeydown(ev);
      }}
    >
      ${_renderExportBlock(box, activeExp, portability.exportBusy, portability, t)}

      <div class="sh-drawer-block">
        <div class="sh-drawer-title">
          <ha-icon icon="mdi:import" aria-hidden="true"></ha-icon>
          <span>${t("import_heading")}</span>
        </div>
        <div id=${ids.importHintId} class="sh-drawer-hint">${t("import_hint")}</div>
        <label class="kc-field-label kc-sr-only" for=${ids.textareaId}>
          ${t("import_textarea_label")}
        </label>
        <textarea
          id=${ids.textareaId}
          class="kc-textarea sh-import-textarea"
          placeholder=${t("import_placeholder")}
          spellcheck="false"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="none"
          aria-invalid=${textareaInvalid ? "true" : "false"}
          aria-describedby=${textareaDescribedBy}
          data-import-textarea
          .value=${live(portability.importText)}
          @input=${(ev: Event) => {
            portability.setImportText((ev.target as HTMLTextAreaElement).value);
          }}
        ></textarea>
        <div class="sh-drawer-actions">
          <label class="kc-btn-secondary sh-file-label" for=${ids.fileInputId}>
            <ha-icon icon="mdi:file-upload-outline" aria-hidden="true"></ha-icon>
            <span>${t("import_load_file")}</span>
            <input
              id=${ids.fileInputId}
              type="file"
              accept=".json,application/json"
              class="kc-sr-only"
              aria-busy=${importBusy ? "true" : nothing}
              ?disabled=${importBusy}
              data-import-file
              @change=${(ev: Event) => void portability.handleImportFileChange(ev)}
            />
          </label>
          <button
            type="button"
            class="kc-btn-secondary"
            aria-busy=${importBusy ? "true" : nothing}
            data-import-preview-btn
            ?disabled=${importBusy || !portability.importText.trim()}
            @click=${() => void portability.runImport(box.entry_id, true)}
          >
            ${t("import_preview_btn")}
          </button>
          ${
            applicablePreview && !portability.importConfirmPending
              ? html`
                  <button
                    type="button"
                    class="kc-btn-tonal"
                    aria-busy=${importBusy ? "true" : nothing}
                    data-import-apply-btn
                    ?disabled=${importBusy}
                    @click=${() => portability.requestImportApply(box.entry_id, applicablePreview)}
                  >
                    ${
                      changeCount === 1
                        ? t("import_apply_one_btn")
                        : t("import_apply_btn", { count: changeCount })
                    }
                  </button>
                `
              : nothing
          }
        </div>

        ${
          portability.importConfirmPending && applicablePreview
            ? _renderImportConfirmBar(
                box.entry_id,
                applicablePreview,
                changeCount,
                importBusy,
                ids,
                portability,
                t,
              )
            : nothing
        }

        <div
          class="kc-live-region ${hasErrorAlert ? "" : "is-empty"}"
          role="alert"
          aria-live="assertive"
          aria-atomic="true"
        >
          ${
            parseError
              ? html`
                  <div id=${ids.errorId} class="kc-alert is-error" data-import-error>
                    <span>${parseError}</span>
                  </div>
                `
              : nothing
          }
          ${
            invalidEntries.length > 0
              ? html`
                  <div id=${ids.invalidId} class="kc-alert is-error" data-import-invalid>
                    <div>
                      <div>${t("import_invalid_note")}</div>
                      <ul class="sh-invalid-list">
                        ${invalidEntries.map(
                          ([k, code]) => html`
                            <li><code>${k}</code>: ${formatImportValidationCode(code, t)}</li>
                          `,
                        )}
                      </ul>
                    </div>
                  </div>
                `
              : hasImportFailed
                ? html`
                    <div class="kc-alert is-error" data-import-failed>
                      <span>${t("import_failed_note")}</span>
                    </div>
                  `
                : nothing
          }
        </div>

        <div
          class="kc-live-region ${hasPreviewStatus ? "" : "is-empty"}"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          ${
            skippedKeys.length > 0
              ? html`
                  <div>
                    <div class="sh-hint is-info" data-import-skipped>
                      <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                      <span>
                        ${t("import_skipped_note", {
                          keys: skippedKeys.join(", "),
                        })}
                      </span>
                    </div>
                  </div>
                `
              : nothing
          }
          ${
            hasNoChanges
              ? html`
                  <div>
                    <div class="sh-hint is-ok" data-import-no-changes>
                      <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                      <span>${t("import_no_changes")}</span>
                    </div>
                  </div>
                `
              : nothing
          }
        </div>

        ${changeCount > 0 ? _renderDiffTable(changes, ids.diffCaptionId, t) : nothing}
      </div>
    </div>
  `;
}
