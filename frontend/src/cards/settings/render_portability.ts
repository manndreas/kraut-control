/**
 * Per-growbox JSON export / dry-run validated import drawer renderer for
 * `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { SettingsGrowboxPayload } from "../../types.ts";
import { formatImportValidationCode } from "./helpers.ts";
import type { SettingsPortabilityController, SettingsTranslate } from "./portability_controller.ts";

export function renderPortabilityDrawer(
  box: SettingsGrowboxPayload,
  portability: SettingsPortabilityController,
  t: SettingsTranslate,
): TemplateResult | typeof nothing {
  if (portability.openDrawerEntryId !== box.entry_id) return nothing;
  const exp = portability.exportData;
  const preview = portability.importPreview;
  const invalidEntries = preview ? Object.entries(preview.invalid_keys) : [];
  const changeCount = preview ? preview.changes.length : 0;
  const drawerId = `sh-drawer-${box.entry_id}`;
  const textareaId = `sh-import-json-${box.entry_id}`;
  const errorId = `sh-import-error-${box.entry_id}`;
  const confirmTitleId = `sh-import-confirm-title-${box.entry_id}`;

  return html`
    <div id=${drawerId} class="sh-drawer" data-portability-drawer=${box.entry_id}>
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
            data-export-download
            ?disabled=${portability.exportBusy || !exp}
            @click=${() => portability.downloadExportJson(box)}
          >
            <ha-icon icon="mdi:download" aria-hidden="true"></ha-icon>
            <span>${t("export_download")}</span>
          </button>
          <button
            type="button"
            class="kc-btn-secondary"
            data-export-copy
            ?disabled=${portability.exportBusy || !exp}
            @click=${() => void portability.copyExportJson()}
          >
            <ha-icon icon="mdi:content-copy" aria-hidden="true"></ha-icon>
            <span>${t("export_copy")}</span>
          </button>
          ${
            exp
              ? html`
                  <span class="kc-chip" data-export-summary>
                    ${
                      exp.diff_count > 0
                        ? t("export_diff_summary", { count: exp.diff_count })
                        : t("export_no_diffs")
                    }
                  </span>
                `
              : portability.exportBusy
                ? html`<span class="kc-chip" aria-hidden="true">…</span>`
                : nothing
          }
        </div>
      </div>

      <div class="sh-drawer-block">
        <div class="sh-drawer-title">
          <ha-icon icon="mdi:import" aria-hidden="true"></ha-icon>
          <span>${t("import_heading")}</span>
        </div>
        <div class="sh-drawer-hint">${t("import_hint")}</div>
        <label class="kc-field-label kc-sr-only" for=${textareaId}>
          ${t("import_textarea_label")}
        </label>
        <textarea
          id=${textareaId}
          class="kc-input sh-import-textarea"
          placeholder=${t("import_placeholder")}
          aria-invalid=${portability.importParseError ? "true" : nothing}
          aria-describedby=${portability.importParseError ? errorId : nothing}
          data-import-textarea
          .value=${portability.importText}
          @input=${(ev: Event) => {
            portability.setImportText((ev.target as HTMLTextAreaElement).value);
          }}
        ></textarea>
        <div class="sh-drawer-actions">
          <label class="kc-btn-secondary sh-file-label">
            <ha-icon icon="mdi:file-upload-outline" aria-hidden="true"></ha-icon>
            <span>${t("import_load_file")}</span>
            <input
              type="file"
              accept=".json,application/json"
              class="kc-sr-only"
              data-import-file
              @change=${(ev: Event) => void portability.handleImportFileChange(ev)}
            />
          </label>
          <button
            type="button"
            class="kc-btn-secondary"
            data-import-preview-btn
            ?disabled=${portability.importBusy || !portability.importText.trim()}
            @click=${() => void portability.runImport(box.entry_id, true)}
          >
            ${t("import_preview_btn")}
          </button>
          ${
            preview?.ok && changeCount > 0 && !portability.importConfirmPending
              ? html`
                  <button
                    type="button"
                    class="kc-btn-tonal"
                    data-import-apply-btn
                    ?disabled=${portability.importBusy}
                    @click=${() => portability.requestImportApply(box.entry_id, preview)}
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
          portability.importConfirmPending && preview?.ok && changeCount > 0
            ? html`
                <div
                  class="kc-confirm-bar is-warn"
                  role="alertdialog"
                  aria-modal="false"
                  aria-labelledby=${confirmTitleId}
                  data-import-confirm-bar
                >
                  <div class="sh-confirm-text">
                    <span id=${confirmTitleId} class="sh-confirm-title">
                      ${
                        changeCount === 1
                          ? t("import_confirm_risky_one_title")
                          : t("import_confirm_risky_title", { count: changeCount })
                      }
                    </span>
                    ${
                      preview.has_mid_run_risky
                        ? html`<span class="sh-confirm-note">${t("confirm_mid_run_note")}</span>`
                        : nothing
                    }
                    ${
                      preview.requires_reload
                        ? html`<span class="sh-confirm-note">${t("confirm_reload_note")}</span>`
                        : nothing
                    }
                  </div>
                  <div class="kc-confirm-actions">
                    <button
                      type="button"
                      class="kc-btn-tonal"
                      aria-busy=${portability.importBusy ? "true" : nothing}
                      data-import-confirm-apply
                      ?disabled=${portability.importBusy}
                      @click=${() => void portability.runImport(box.entry_id, false)}
                    >
                      ${t("confirm_apply")}
                    </button>
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      data-import-confirm-cancel
                      ?disabled=${portability.importBusy}
                      @click=${() => portability.cancelImportConfirm(true)}
                    >
                      ${t("confirm_cancel")}
                    </button>
                  </div>
                </div>
              `
            : nothing
        }

        ${
          portability.importParseError
            ? html`
                <div id=${errorId} class="kc-alert is-error" role="alert" data-import-error>
                  <span>${portability.importParseError}</span>
                </div>
              `
            : nothing
        }

        ${
          preview
            ? html`
                ${
                  invalidEntries.length > 0
                    ? html`
                        <div class="kc-alert is-error" role="alert" data-import-invalid>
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
                    : !preview.ok
                      ? html`
                          <div class="kc-alert is-error" role="alert" data-import-failed>
                            <span>${t("import_failed_note")}</span>
                          </div>
                        `
                      : nothing
                }
                ${
                  preview.skipped_keys.length > 0
                    ? html`
                        <div class="sh-hint is-info" data-import-skipped>
                          <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                          <span>
                            ${t("import_skipped_note", {
                              keys: preview.skipped_keys.join(", "),
                            })}
                          </span>
                        </div>
                      `
                    : nothing
                }
                ${
                  preview.ok && changeCount === 0 && invalidEntries.length === 0
                    ? html`
                        <div class="sh-hint is-ok" data-import-no-changes>
                          <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                          <span>${t("import_no_changes")}</span>
                        </div>
                      `
                    : nothing
                }
                ${
                  changeCount > 0
                    ? html`
                        <div class="sh-diff-table-wrap" data-import-diff-table>
                          <table class="sh-diff-table">
                            <thead>
                              <tr>
                                <th>${t("import_col_setting")}</th>
                                <th>${t("import_col_current")}</th>
                                <th>${t("import_col_next")}</th>
                              </tr>
                            </thead>
                            <tbody>
                              ${preview.changes.map(
                                (ch) => html`
                                  <tr data-diff-key=${ch.key}>
                                    <td>
                                      <span>${ch.label}</span>
                                      <span class="sh-diff-badges">
                                        ${
                                          ch.mid_run_risky
                                            ? html`<span class="kc-chip is-compact sh-badge is-mid-run">${t("badge_mid_run")}</span>`
                                            : nothing
                                        }
                                        ${
                                          ch.requires_reload
                                            ? html`<span class="kc-chip is-compact sh-badge is-reload">${t("badge_reload")}</span>`
                                            : nothing
                                        }
                                      </span>
                                    </td>
                                    <td>${ch.current_display}</td>
                                    <td class="sh-diff-next">${ch.next_display}</td>
                                  </tr>
                                `,
                              )}
                            </tbody>
                          </table>
                        </div>
                      `
                    : nothing
                }
              `
            : nothing
        }
      </div>
    </div>
  `;
}
