/**
 * Result, thread, status, and Save-to-Journal panel templates for the
 * Field Guide AI Grow Check tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live as liveValue } from "lit/directives/live.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import { renderSafeMarkdownHtml } from "../../../markdown.ts";
import { cleanString } from "../../../shared/guards.ts";
import type { TentContext } from "../../../types.ts";
import type { FieldGuideAiController } from "../ai_controller.ts";
import { canCaptureAiSnapshotNow } from "../live.ts";
import type { AiChatMessage, FieldGuideUiStrings, LiveTentReading, TentAiState } from "../types.ts";
import {
  type AiCheckTabActions,
  asString,
  closeSavePanelAndRestoreFocus,
  type FormattedTime,
  formatLastSavedLabel,
  formatTemplate,
  openSavePanelWithFocus,
  readOwnString,
  resolveCameraMeta,
  resolveSafeNavPath,
  toNonNegInt,
  uiText,
} from "./ai_check_shared.ts";

export function renderEmptySetupState(
  activeCtx: TentContext | null,
  t: FieldGuideUiStrings | undefined,
  actions: AiCheckTabActions,
): TemplateResult {
  const tentLabel = cleanString(activeCtx?.name) || "Growbox";
  const setupHint = formatTemplate(
    uiText(
      t,
      "ai_setup_hint",
      "Configure an AI Task entity in KrautControl options to enable the read-only AI Grow Check for {tent}.",
    ),
    { tent: tentLabel },
  );
  const isIntegrationCta = actions.aiSetupCtaKind === "integration";
  return html`
    <section class="ai-empty-box">
      <div class="ai-empty-head">
        <span class="ai-empty-title" role="heading" aria-level="3">
          <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
          <span>${uiText(t, "ai_title", "AI Grow Check")}</span>
        </span>
        <span class="kc-chip is-muted ai-readonly-pill">
          <ha-icon icon="mdi:shield-lock-outline" aria-hidden="true"></ha-icon>
          <span>${uiText(t, "ai_readonly_badge", "Read-only")}</span>
        </span>
      </div>
      <div class="kc-empty-state ai-empty-body">
        <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
        <span>${setupHint}</span>
      </div>
      ${
        actions.onOpenAiSettings
          ? html`
              <div class="ai-empty-actions">
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-ai-open-settings="true"
                  data-ai-setup-target=${isIntegrationCta ? "integration" : "settings"}
                  @click=${actions.onOpenAiSettings}
                >
                  <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
                  <span>
                    ${
                      isIntegrationCta
                        ? uiText(t, "ai_setup_open_integration", "Open integration")
                        : uiText(t, "ai_setup_open_settings", "Open settings")
                    }
                  </span>
                  <ha-icon
                    class="kc-drill-icon"
                    icon=${isIntegrationCta ? "mdi:open-in-new" : "mdi:chevron-right"}
                    aria-hidden="true"
                  ></ha-icon>
                </button>
              </div>
            `
          : nothing
      }
    </section>
  `;
}

export function renderSavePanel(
  ctx: TentContext,
  live: LiveTentReading | null,
  ai: TentAiState,
  assistantCount: number,
  t: FieldGuideUiStrings | undefined,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): TemplateResult | typeof nothing {
  if (!ai.saveOpen) return nothing;
  const hasCamera = toNonNegInt(ctx.camera_count, 0) > 0;
  const canCaptureNow = canCaptureAiSnapshotNow(ctx, live);
  const camCheckboxDisabled = ai.saving || !canCaptureNow;
  const uploadCount = Array.isArray(ai.lastRunPhotos) ? ai.lastRunPhotos.length : 0;
  const savePanelTitle = uiText(t, "ai_save_panel_title", "Save AI check to journal");
  const saveTitle = asString(ai.saveTitle);
  const singleScopeLabel = cleanString(ai.saveTargetMessageId)
    ? uiText(t, "ai_save_scope_selected", "Selected answer")
    : uiText(t, "ai_save_scope_latest", "Latest answer");
  const onClose = () => closeSavePanelAndRestoreFocus(ctx, aiCtrl, actions);
  const onCancel = () => {
    if (ai.saving) {
      aiCtrl.cancelSave(ctx);
    } else {
      onClose();
    }
  };

  return html`
    <div
      class="ai-save-panel"
      data-ai-save-panel="true"
      role="region"
      aria-labelledby="ai-save-panel-title"
      aria-busy=${ai.saving ? "true" : nothing}
      @keydown=${(ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          onCancel();
        }
      }}
    >
      <div class="ai-save-head">
        <span id="ai-save-panel-title" class="ai-save-title" role="heading" aria-level="3">
          <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
          <span>${savePanelTitle}</span>
        </span>
        <button
          type="button"
          class="ai-sources-close"
          data-ai-save-close
          aria-label=${uiText(t, "ai_close_btn", "Close")}
          ?disabled=${ai.saving}
          @click=${onClose}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      ${
        assistantCount >= 2
          ? html`
            <div class="kc-segmented" role="group" aria-label=${savePanelTitle}>
              <button
                type="button"
                class="kc-seg-btn"
                data-ai-save-mode="latest"
                aria-pressed=${ai.saveMode === "latest" ? "true" : "false"}
                ?disabled=${ai.saving}
                @click=${() => aiCtrl.setSaveMode(ctx, "latest")}
              >
                ${singleScopeLabel}
              </button>
              <button
                type="button"
                class="kc-seg-btn"
                data-ai-save-mode="thread"
                aria-pressed=${ai.saveMode === "thread" ? "true" : "false"}
                ?disabled=${ai.saving}
                @click=${() => aiCtrl.setSaveMode(ctx, "thread")}
              >
                ${formatTemplate(uiText(t, "ai_save_scope_thread", "Full thread ({count} turns)"), {
                  count: assistantCount,
                })}
              </button>
            </div>
          `
          : nothing
      }

      <div class="ai-save-field">
        <label class="kc-field-label" for="in-ai-save-title">
          ${uiText(t, "ai_save_title_label", "Summary title")}
        </label>
        <input
          id="in-ai-save-title"
          class="kc-input"
          type="text"
          autocomplete="off"
          maxlength="200"
          required
          data-ai-save-title
          placeholder=${uiText(t, "ai_save_title_placeholder", "Short title for the journal timeline…")}
          .value=${liveValue(saveTitle)}
          ?disabled=${ai.saving}
          @input=${(ev: Event) => {
            aiCtrl.setSaveTitle(ctx, (ev.currentTarget as HTMLInputElement).value);
          }}
        />
      </div>

      ${
        hasCamera
          ? html`
            <label class="ai-save-check ${camCheckboxDisabled ? "is-disabled" : ""}">
              <input
                type="checkbox"
                data-ai-save-cam
                .checked=${liveValue(Boolean(ai.saveCameraPhoto && canCaptureNow))}
                ?disabled=${camCheckboxDisabled}
                aria-describedby=${!canCaptureNow ? "ai-save-cam-hint" : nothing}
                @change=${(ev: Event) => {
                  aiCtrl.setSaveCameraPhoto(ctx, (ev.currentTarget as HTMLInputElement).checked);
                }}
              />
              <span>
                ${uiText(t, "ai_save_cam_label", "Attach fresh tent-camera snapshot")}
                ${
                  !canCaptureNow
                    ? html`<span id="ai-save-cam-hint" class="ai-save-hint">(${uiText(t, "ai_save_cam_dark_hint", "Blocked during dark period")})</span>`
                    : nothing
                }
              </span>
            </label>
          `
          : nothing
      }

      ${
        uploadCount > 0
          ? html`
            <div class="ai-save-upload-opt">
              <label class="ai-save-check ${ai.saving ? "is-disabled" : ""}">
                <input
                  type="checkbox"
                  data-ai-save-uploads
                  .checked=${liveValue(Boolean(ai.saveUploadedPhotos))}
                  ?disabled=${ai.saving}
                  aria-describedby="ai-save-uploads-hint"
                  @change=${(ev: Event) => {
                    aiCtrl.setSaveUploadedPhotos(
                      ctx,
                      (ev.currentTarget as HTMLInputElement).checked,
                    );
                  }}
                />
                <span>
                  ${formatTemplate(
                    uiText(t, "ai_save_uploads_label", "Keep {count} uploaded photo(s) in journal"),
                    { count: uploadCount },
                  )}
                </span>
              </label>
              <span id="ai-save-uploads-hint" class="ai-save-hint">
                ${uiText(
                  t,
                  "ai_save_uploads_hint",
                  "Opt-in only — uploaded photos are not saved on disk unless you check this box.",
                )}
              </span>
            </div>
          `
          : nothing
      }

      ${
        ai.saveError
          ? html`
            <div class="kc-error-box" role="alert">
              <span class="kc-error-msg">
                <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                <span>${uiText(t, "ai_save_error", "Could not save to journal:")} ${ai.saveError}</span>
              </span>
            </div>
          `
          : nothing
      }

      <div class="ai-save-actions">
        <button
          type="button"
          class="kc-btn-secondary"
          data-ai-save-cancel
          @click=${onCancel}
        >
          ${uiText(t, "ai_cancel_btn", "Cancel")}
        </button>
        <button
          type="button"
          class="kc-btn-tonal"
          data-ai-save-confirm
          ?disabled=${ai.saving || !saveTitle.trim()}
          @click=${() => void aiCtrl.saveToJournal(ctx)}
        >
          <ha-icon
            class=${ai.saving ? "ai-save-spin" : ""}
            icon=${ai.saving ? "mdi:loading" : "mdi:check"}
            aria-hidden="true"
          ></ha-icon>
          <span>
            ${
              ai.saving
                ? uiText(t, "ai_saving", "Saving…")
                : uiText(t, "ai_save_confirm_btn", "Save entry")
            }
          </span>
        </button>
      </div>
    </div>
  `;
}

export function renderUserBubble(
  msg: AiChatMessage,
  isTurnOne: boolean,
  timeInfo: FormattedTime | null,
  t: FieldGuideUiStrings | undefined,
): TemplateResult {
  const content = asString(msg.content);
  const sectionCount = Array.isArray(msg.includedSections) ? msg.includedSections.length : 0;
  const camMeta = isTurnOne ? resolveCameraMeta(msg, t) : null;
  const userPhotoCount = toNonNegInt(msg.userPhotosAttached, 0);
  return html`
    <article class="ai-bubble is-user" data-ai-msg-role="user" data-ai-msg-id=${msg.id}>
      <div class="ai-bubble-head">
        <span class="ai-bubble-role">
          <ha-icon icon="mdi:account-outline" aria-hidden="true"></ha-icon>
          <span>${uiText(t, "ai_user_label", "Your question")}</span>
        </span>
        ${
          timeInfo
            ? html`<time class="ai-bubble-time kc-tabular" datetime=${timeInfo.iso}>${timeInfo.label}</time>`
            : nothing
        }
      </div>
      <div class="ai-user-text">
        ${
          msg.isGeneralCheck || !content.trim()
            ? html`<span class="kc-chip ai-general-pill">
              <ha-icon icon="mdi:clipboard-check-outline" aria-hidden="true"></ha-icon>
              <span>${uiText(t, "ai_general_check_label", "General check")}</span>
            </span>`
            : content
        }
      </div>
      <div class="ai-result-meta ai-bubble-meta">
        ${
          sectionCount > 0
            ? html`
              <span class="kc-chip ai-meta-chip">
                <ha-icon icon="mdi:database-outline" aria-hidden="true"></ha-icon>
                <span>
                  ${formatTemplate(uiText(t, "ai_sections_count", "{count} sources"), {
                    count: sectionCount,
                  })}
                </span>
              </span>
            `
            : nothing
        }
        ${
          camMeta
            ? html`
              <span class="kc-chip ai-meta-chip ${camMeta.tone}">
                <ha-icon icon=${camMeta.icon} aria-hidden="true"></ha-icon>
                <span>${camMeta.label}</span>
              </span>
            `
            : nothing
        }
        ${
          userPhotoCount > 0
            ? html`
              <span class="kc-chip ai-meta-chip is-ok">
                <ha-icon icon="mdi:image-multiple-outline" aria-hidden="true"></ha-icon>
                <span>
                  ${formatTemplate(uiText(t, "ai_photo_badge", "+{count} photo(s)"), {
                    count: userPhotoCount,
                  })}
                </span>
              </span>
            `
            : nothing
        }
        ${
          !isTurnOne
            ? html`
              <span class="kc-chip ai-meta-chip">
                <ha-icon
                  icon=${msg.contextRefreshed ? "mdi:refresh" : "mdi:pin-outline"}
                  aria-hidden="true"
                ></ha-icon>
                <span>
                  ${
                    msg.contextRefreshed
                      ? uiText(t, "ai_context_refreshed_chip", "Live data refreshed")
                      : uiText(t, "ai_context_frozen_chip", "Turn-1 telemetry")
                  }
                </span>
              </span>
            `
            : nothing
        }
      </div>
    </article>
  `;
}

export function renderAssistantBubble(
  ctx: TentContext,
  msg: AiChatMessage,
  assistantTurn: number,
  assistantCount: number,
  busyOrSaving: boolean,
  t: FieldGuideUiStrings | undefined,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): TemplateResult {
  const content = asString(msg.content);
  const hasContent = content.trim().length > 0;
  const mdHtml = renderSafeMarkdownHtml(content);
  const isThisCopied =
    aiCtrl.copied &&
    (aiCtrl.copiedMessageId === msg.id ||
      (!aiCtrl.copiedMessageId && assistantTurn === assistantCount));
  const hasMultipleTurns = assistantCount >= 2;
  const copyBase = isThisCopied
    ? uiText(t, "ai_copied", "Copied")
    : uiText(t, "ai_copy_btn", "Copy analysis");
  const copyLabel = hasMultipleTurns ? `${copyBase} (#${assistantTurn})` : copyBase;
  const saveSingleBase = uiText(t, "ai_save_single_btn", "Save this answer");
  const saveSingleLabel = `${saveSingleBase} (#${assistantTurn})`;

  return html`
    <article class="ai-bubble is-assistant" data-ai-msg-role="assistant" data-ai-msg-id=${msg.id}>
      <div class="ai-result-head ai-bubble-head">
        <div class="ai-bubble-role">
          <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
          <span>${uiText(t, "ai_assistant_label", "AI Grow Check")}</span>
          <span class="kc-chip is-compact ai-gen-pill">
            ${uiText(t, "ai_generated_badge", "AI-generated")}
          </span>
        </div>
        <div class="ai-result-actions">
          ${
            hasMultipleTurns
              ? html`
                <button
                  type="button"
                  class="ai-result-action-btn"
                  data-ai-save-msg=${msg.id}
                  ?disabled=${busyOrSaving || !hasContent}
                  title=${saveSingleLabel}
                  aria-label=${saveSingleLabel}
                  @click=${() => openSavePanelWithFocus(ctx, aiCtrl, actions, "latest", msg.id)}
                >
                  <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
                </button>
              `
              : nothing
          }
          <button
            type="button"
            class="ai-result-action-btn ${isThisCopied ? "is-copied" : ""}"
            data-ai-copy=${msg.id}
            ?disabled=${!hasContent}
            title=${copyLabel}
            aria-label=${copyLabel}
            @click=${() => void aiCtrl.copyResult(ctx, msg.id)}
          >
            <ha-icon
              icon=${isThisCopied ? "mdi:check" : "mdi:content-copy"}
              aria-hidden="true"
            ></ha-icon>
          </button>
        </div>
      </div>
      <div class="kc-md ai-md">${unsafeHTML(mdHtml)}</div>
    </article>
  `;
}

export function renderLoadingBox(
  ctx: TentContext,
  t: FieldGuideUiStrings | undefined,
  aiCtrl: FieldGuideAiController,
): TemplateResult {
  return html`
    <div
      class="ai-result-box ai-loading-box"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <div class="ai-loading-head">
        <ha-icon class="ai-loading-icon" icon="mdi:creation" aria-hidden="true"></ha-icon>
        <span>${uiText(t, "ai_running", "Analyzing telemetry…")}</span>
        <button
          type="button"
          class="kc-btn-secondary ai-cancel-btn"
          data-ai-cancel
          @click=${() => aiCtrl.cancelRequest(ctx)}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
          <span>${uiText(t, "ai_cancel_btn", "Cancel")}</span>
        </button>
      </div>
      <div class="kc-skeleton ai-loading-skel" aria-hidden="true">
        <div class="kc-skel-box" style="width: 44%; height: 15px;"></div>
        <div class="kc-skel-box" style="width: 100%; height: 13px;"></div>
        <div class="kc-skel-box" style="width: 88%; height: 13px;"></div>
        <div class="kc-skel-box" style="width: 68%; height: 13px;"></div>
      </div>
      <p class="ai-loading-hint">
        ${uiText(
          t,
          "ai_running_hint",
          "Evaluating telemetry and attached media — this may take a few seconds.",
        )}
      </p>
    </div>
  `;
}

export function renderPhotoErrorAlert(
  ctx: TentContext,
  photoError: string,
  t: FieldGuideUiStrings | undefined,
  aiCtrl: FieldGuideAiController,
): TemplateResult {
  return html`
    <div class="kc-alert is-warn" role="alert" data-ai-photo-error="true">
      <span class="kc-alert-body">
        <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
        <span>${photoError}</span>
      </span>
      <button
        type="button"
        class="kc-alert-dismiss"
        data-ai-dismiss-photo-error
        aria-label=${uiText(t, "ai_close_btn", "Close")}
        @click=${() => aiCtrl.clearPhotoError(ctx)}
      >
        <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
      </button>
    </div>
  `;
}

export function renderErrorBox(
  ctx: TentContext,
  error: string,
  hasThread: boolean,
  saving: boolean,
  t: FieldGuideUiStrings | undefined,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): TemplateResult {
  return html`
    <div class="kc-error-box ai-error-box" role="alert">
      <span class="kc-error-msg">
        <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
        <span>${uiText(t, "ai_error", "AI Grow Check failed:")} ${error}</span>
      </span>
      <button
        type="button"
        class="kc-retry-btn"
        data-ai-retry
        ?disabled=${saving}
        @click=${() => (hasThread ? void aiCtrl.sendFollowup(ctx) : actions.onRunAiCheck())}
      >
        <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
        <span>${uiText(t, "ai_retry_btn", "Retry")}</span>
      </button>
    </div>
  `;
}

export function renderLastSavedBar(
  ctx: TentContext,
  aiState: TentAiState,
  lastSavedInfo: Readonly<Record<string, unknown>> | null,
  t: FieldGuideUiStrings | undefined,
  actions: AiCheckTabActions,
): TemplateResult | typeof nothing {
  if (!lastSavedInfo) return nothing;
  const savedJustNow = Boolean(aiState.savedCurrentThread && aiState.savedEntry);
  const journalPath = resolveSafeNavPath(ctx.journal_view_path);
  const entryKey = readOwnString(lastSavedInfo, "entry_id") || undefined;
  return html`
    <div class="ai-last-saved-bar" data-ai-last-saved="true">
      <span
        class="ai-last-saved-text"
        role=${savedJustNow ? "status" : nothing}
        aria-live=${savedJustNow ? "polite" : nothing}
      >
        <ha-icon icon="mdi:notebook-check-outline" aria-hidden="true"></ha-icon>
        <span>
          ${
            savedJustNow
              ? uiText(t, "ai_saved_ok", "Saved to Grow journal.")
              : formatLastSavedLabel(lastSavedInfo, t)
          }
        </span>
      </span>
      ${
        journalPath
          ? html`
            <button
              type="button"
              class="ai-link-btn"
              data-ai-open-journal
              @click=${() => actions.onOpenJournalView(journalPath, entryKey)}
            >
              <span>${uiText(t, "ai_saved_open_journal", "Open journal")}</span>
              <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
    </div>
  `;
}
