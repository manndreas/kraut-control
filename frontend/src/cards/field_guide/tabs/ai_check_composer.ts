/**
 * Composer templates for the Field Guide AI Grow Check tab:
 * context data-sources drawer, multi-camera scope selector, ephemeral photo strip,
 * initial turn-1 prompt composer, and multi-turn follow-up composer.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live as liveValue } from "lit/directives/live.js";

import { formatDashSep } from "../../../shared/format.ts";
import { cleanString } from "../../../shared/guards.ts";
import type { TentContext } from "../../../types.ts";
import type { FieldGuideAiController } from "../ai_controller.ts";
import { AI_MAX_PHOTOS } from "../constants.ts";
import type { AiPhotoDraft, FieldGuideLocale, FieldGuideUiStrings, TentAiState } from "../types.ts";
import {
  type AiCheckTabActions,
  asString,
  formatTemplate,
  onEnterSubmit,
  type PromptChip,
  readOwn,
  readOwnString,
  renderPrivacyNote,
  resolveSafePreviewUrl,
  toNonNegInt,
  uiText,
} from "./ai_check_shared.ts";

function renderSourcesDrawer(
  ctx: TentContext,
  available: readonly string[],
  selectedSet: ReadonlySet<string>,
  allSelected: boolean,
  disabled: boolean,
  t: FieldGuideUiStrings | undefined,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): TemplateResult {
  const sourceLabels = readOwn(t, "ai_sources");
  const closeDrawer = () => {
    aiCtrl.setSourcesOpen(false);
    actions.onFocusId("btn-ai-sources");
  };
  return html`
    <div
      id="ai-sources-drawer"
      class="ai-sources-drawer"
      role="region"
      aria-labelledby="ai-sources-drawer-title"
      @keydown=${(ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          closeDrawer();
        }
      }}
    >
      <div class="ai-sources-drawer-head">
        <span id="ai-sources-drawer-title" class="ai-sources-drawer-title" role="heading" aria-level="4">
          ${uiText(t, "ai_sources_title", "Context data sources")}
        </span>
        <div class="ai-sources-drawer-actions">
          ${
            !allSelected
              ? html`
                <button
                  type="button"
                  class="ai-sources-reset"
                  data-ai-sources-reset
                  ?disabled=${disabled}
                  @click=${() => aiCtrl.resetSections(ctx)}
                >
                  ${uiText(t, "ai_sources_reset_all", "Select all")}
                </button>
              `
              : nothing
          }
          <button
            type="button"
            class="ai-sources-close"
            aria-label=${uiText(t, "ai_close_btn", "Close")}
            @click=${closeDrawer}
          >
            <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
          </button>
        </div>
      </div>
      <div class="ai-sources-grid">
        ${available.map((sec) => {
          const label = readOwnString(sourceLabels, sec) || sec;
          return html`
            <label class="ai-source-option">
              <input
                type="checkbox"
                data-ai-section=${sec}
                .checked=${liveValue(selectedSet.has(sec))}
                ?disabled=${disabled}
                @change=${() => aiCtrl.toggleSection(ctx, sec)}
              />
              <span>${label}</span>
            </label>
          `;
        })}
      </div>
    </div>
  `;
}

function renderCameraScopeRow(
  ctx: TentContext,
  cameraCount: number,
  ai: TentAiState,
  disabled: boolean,
  t: FieldGuideUiStrings | undefined,
  aiCtrl: FieldGuideAiController,
): TemplateResult {
  const scopeLabel = uiText(t, "ai_camera_scope_label", "Camera view");
  return html`
    <div class="ai-camera-scope-row" data-ai-camera-scope="true">
      <span class="ai-camera-scope-label">
        <ha-icon icon="mdi:camera-burst" aria-hidden="true"></ha-icon>
        <span>${scopeLabel}</span>
      </span>
      <div class="kc-segmented ai-camera-scope-seg" role="group" aria-label=${scopeLabel}>
        <button
          type="button"
          class="kc-seg-btn"
          data-ai-cam-scope="primary"
          aria-pressed=${ai.cameraScope !== "all" ? "true" : "false"}
          ?disabled=${disabled}
          @click=${() => aiCtrl.setCameraScope(ctx, "primary")}
        >
          ${uiText(t, "ai_camera_scope_primary", "Primary camera")}
        </button>
        <button
          type="button"
          class="kc-seg-btn"
          data-ai-cam-scope="all"
          aria-pressed=${ai.cameraScope === "all" ? "true" : "false"}
          ?disabled=${disabled}
          @click=${() => aiCtrl.setCameraScope(ctx, "all")}
        >
          ${formatTemplate(uiText(t, "ai_camera_scope_all", "All cameras ({count})"), {
            count: cameraCount,
          })}
        </button>
      </div>
    </div>
  `;
}

function renderPhotoStrip(
  ctx: TentContext,
  photos: readonly AiPhotoDraft[],
  disabled: boolean,
  t: FieldGuideUiStrings | undefined,
  aiCtrl: FieldGuideAiController,
): TemplateResult {
  const removeLabel = uiText(t, "ai_photo_remove", "Remove photo");
  return html`
    <div class="ai-photo-area">
      <div class="ai-photo-strip">
        ${photos.map((photo) => {
          const photoName = cleanString(photo.name) || "photo";
          const safeSrc = resolveSafePreviewUrl(photo.previewUrl);
          return html`
            <div class="ai-photo-thumb" data-photo-id=${photo.id} title=${photoName}>
              ${
                safeSrc
                  ? html`<img src=${safeSrc} alt=${photoName} />`
                  : html`<ha-icon icon="mdi:image-off-outline" aria-hidden="true"></ha-icon>`
              }
              <button
                type="button"
                class="ai-photo-remove"
                ?disabled=${disabled}
                title=${`${removeLabel}: ${photoName}`}
                aria-label=${`${removeLabel}: ${photoName}`}
                @click=${() => aiCtrl.removePhoto(ctx, photo.id)}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
            </div>
          `;
        })}
      </div>
      <div class="ai-photo-privacy">
        <ha-icon icon="mdi:shield-check-outline" aria-hidden="true"></ha-icon>
        <span>${uiText(t, "ai_photo_ephemeral", "Photos are deleted right after analysis")}</span>
      </div>
    </div>
  `;
}

export function renderInitialComposer(args: {
  ctx: TentContext;
  ai: TentAiState;
  loc: FieldGuideLocale;
  available: readonly string[];
  selectedSet: ReadonlySet<string>;
  allSelected: boolean;
  chips: readonly PromptChip[];
  photos: readonly AiPhotoDraft[];
  sourcesSummary: string;
  disabled: boolean;
  aiCtrl: FieldGuideAiController;
  actions: AiCheckTabActions;
}): TemplateResult {
  const {
    ctx,
    ai,
    loc,
    available,
    selectedSet,
    allSelected,
    chips,
    photos,
    sourcesSummary,
    disabled,
    aiCtrl,
    actions,
  } = args;
  const t = loc.ui;
  const focus = asString(ai.focus);
  const photoLimitReached = photos.length >= AI_MAX_PHOTOS;
  const photoInputDisabled = photoLimitReached || disabled;
  const hasFocusText = focus.length > 0;
  const sourcesOpen = aiCtrl.sourcesOpen;
  const cameraCount = toNonNegInt(ctx.camera_count, 0);
  const focusPlaceholder = uiText(
    t,
    "ai_focus_placeholder",
    "Optional focus or custom question (e.g. check leaf tips or night RH spikes)…",
  );
  const photoBtnTitle = uiText(
    t,
    "ai_photo_btn_title",
    "Attach up to 3 photos (auto-resized, deleted immediately after analysis)",
  );
  const sourcesTitle = uiText(t, "ai_sources_title", "Context data sources");
  const submitCheck = () => {
    if (!ai.busy && !ai.saving) {
      actions.onRunAiCheck();
    }
  };

  return html`
    ${
      chips.length > 0
        ? html`
          <div
            class="ai-chips-row"
            role="group"
            aria-label=${uiText(t, "ai_prompts_label", "Quick prompts")}
          >
            ${chips.map((chip) => {
              const pressed = focus.trim() === chip.text.trim();
              return html`
                <button
                  type="button"
                  class="kc-chip is-filter ai-chip ${pressed ? "active" : ""} ${chip.isSymptom ? "is-symptom" : ""}"
                  aria-pressed=${pressed ? "true" : "false"}
                  data-ai-chip=${chip.id}
                  ?disabled=${disabled}
                  @click=${() => {
                    if (ai.busy || ai.saving) return;
                    const isSame = asString(ai.focus).trim() === chip.text.trim();
                    aiCtrl.setFocus(ctx, isSame ? "" : chip.text);
                    if (!isSame) actions.onFocusId("in-ai-focus");
                  }}
                >
                  ${
                    chip.isSymptom
                      ? html`<ha-icon icon="mdi:stethoscope" aria-hidden="true"></ha-icon>`
                      : nothing
                  }
                  <span>${chip.label}</span>
                </button>
              `;
            })}
          </div>
        `
        : nothing
    }
    <form
      class="ai-composer"
      id="form-ai-check"
      @submit=${(ev: Event) => {
        ev.preventDefault();
        submitCheck();
      }}
    >
      <div class="ai-textarea-wrap">
        <textarea
          id="in-ai-focus"
          class="kc-textarea ai-focus-input ${hasFocusText ? "has-clear" : ""}"
          rows="2"
          aria-label=${focusPlaceholder}
          placeholder=${focusPlaceholder}
          .value=${liveValue(focus)}
          ?disabled=${disabled}
          @input=${(ev: Event) => {
            aiCtrl.setFocus(ctx, (ev.currentTarget as HTMLTextAreaElement).value);
          }}
          @keydown=${onEnterSubmit(submitCheck)}
        ></textarea>
        ${
          hasFocusText && !disabled
            ? html`
              <button
                type="button"
                class="ai-focus-clear"
                data-ai-clear-focus
                title=${uiText(t, "ai_focus_clear", "Clear focus")}
                aria-label=${uiText(t, "ai_focus_clear", "Clear focus")}
                @click=${() => {
                  aiCtrl.setFocus(ctx, "");
                  actions.onFocusId("in-ai-focus");
                }}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
            `
            : nothing
        }
      </div>
      <div class="ai-action-bar">
        <div class="ai-tools-group">
          <button
            type="button"
            id="btn-ai-sources"
            class="kc-btn-secondary ai-tool-btn ${sourcesOpen ? "is-open" : ""}"
            aria-expanded=${sourcesOpen ? "true" : "false"}
            aria-controls=${sourcesOpen ? "ai-sources-drawer" : nothing}
            aria-label=${`${sourcesSummary}${formatDashSep(loc.number_locale)}${sourcesTitle}`}
            ?disabled=${disabled}
            @click=${() => aiCtrl.setSourcesOpen(!sourcesOpen)}
          >
            <ha-icon icon="mdi:database-outline" aria-hidden="true"></ha-icon>
            <span>${sourcesSummary}</span>
            <ha-icon class="ai-chevron" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
          </button>
          <input
            id="in-ai-photos"
            class="ai-file-input"
            type="file"
            accept="image/*"
            multiple
            aria-label=${photoBtnTitle}
            ?disabled=${photoInputDisabled}
            @change=${(ev: Event) => {
              const input = ev.currentTarget as HTMLInputElement;
              if (input.files && input.files.length > 0) {
                void aiCtrl.addPhotos(ctx, input.files);
                // Reset so re-picking the same file after removal still fires change.
                input.value = "";
              }
            }}
          />
          <button
            type="button"
            class="kc-btn-secondary ai-tool-btn"
            id="btn-ai-photo"
            title=${photoBtnTitle}
            ?disabled=${photoInputDisabled}
            @click=${(ev: Event) => {
              // Query inside .ai-tools-group so this works in Shadow DOM, Document, and detached containers.
              const fileInput = (ev.currentTarget as HTMLElement)
                .closest(".ai-tools-group")
                ?.querySelector<HTMLInputElement>("#in-ai-photos");
              if (fileInput && !fileInput.disabled) {
                fileInput.click();
              }
            }}
          >
            <ha-icon icon="mdi:image-plus-outline" aria-hidden="true"></ha-icon>
            <span>
              ${uiText(t, "ai_photo_btn", "Photo")}${photos.length > 0 ? ` (${photos.length}/${AI_MAX_PHOTOS})` : ""}
            </span>
          </button>
        </div>
        ${
          sourcesOpen
            ? renderSourcesDrawer(
                ctx,
                available,
                selectedSet,
                allSelected,
                disabled,
                t,
                aiCtrl,
                actions,
              )
            : nothing
        }
        <button
          type="submit"
          class="kc-btn-tonal ai-run-btn"
          id="btn-run-ai"
          ?disabled=${disabled}
        >
          <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
          <span>
            ${
              ai.busy
                ? uiText(t, "ai_running", "Analyzing telemetry…")
                : uiText(t, "ai_run_btn", "Run AI Check")
            }
          </span>
        </button>
      </div>
      ${
        cameraCount >= 2 && selectedSet.has("camera")
          ? renderCameraScopeRow(ctx, cameraCount, ai, disabled, t, aiCtrl)
          : nothing
      }
      ${photos.length > 0 ? renderPhotoStrip(ctx, photos, disabled, t, aiCtrl) : nothing}
      ${renderPrivacyNote(
        uiText(
          t,
          "ai_cloud_privacy_note",
          "Prompts are sent to your configured AI Task provider; chats stay in browser memory only unless saved.",
        ),
      )}
    </form>
  `;
}

export function renderFollowupComposer(args: {
  ctx: TentContext;
  ai: TentAiState;
  t: FieldGuideUiStrings | undefined;
  followupChips: readonly PromptChip[];
  limitReached: boolean;
  maxTurns: number;
  disabled: boolean;
  aiCtrl: FieldGuideAiController;
  actions: AiCheckTabActions;
}): TemplateResult {
  const { ctx, ai, t, followupChips, limitReached, maxTurns, disabled, aiCtrl, actions } = args;
  if (limitReached) {
    return html`
      <div class="ai-limit-banner" data-ai-limit-reached="true">
        <span role="status">
          ${formatTemplate(
            uiText(
              t,
              "ai_turn_limit_reached",
              "Conversation limit reached ({max} turns). Start a new chat to ask more.",
            ),
            { max: maxTurns },
          )}
        </span>
        <button
          type="button"
          class="kc-btn-tonal"
          data-ai-new-chat-limit
          ?disabled=${disabled}
          @click=${() => {
            aiCtrl.clearResult(ctx);
            actions.onFocusId("in-ai-focus");
          }}
        >
          <ha-icon icon="mdi:chat-plus-outline" aria-hidden="true"></ha-icon>
          <span>${uiText(t, "ai_new_chat_btn", "New chat")}</span>
        </button>
      </div>
    `;
  }
  const followupText = asString(ai.followupText);
  const followupPlaceholder = uiText(
    t,
    "ai_followup_placeholder",
    "Ask a follow-up question about this check…",
  );
  const sendFollowup = () => {
    // Delegate to controller so same-frame input + Enter reads live ai.followupText & busy guards.
    void aiCtrl.sendFollowup(ctx);
  };
  return html`
    <form
      class="ai-followup-composer"
      data-ai-followup-form="true"
      @submit=${(ev: Event) => {
        ev.preventDefault();
        sendFollowup();
      }}
    >
      ${
        followupChips.length > 0
          ? html`
            <div class="ai-chips-row" role="group" aria-label=${followupPlaceholder}>
              ${followupChips.map(
                (chip) => html`
                  <button
                    type="button"
                    class="kc-chip is-filter ai-chip"
                    data-ai-followup-chip=${chip.id}
                    ?disabled=${disabled}
                    @click=${() => void aiCtrl.sendFollowup(ctx, chip.text)}
                  >
                    <span>${chip.label}</span>
                  </button>
                `,
              )}
            </div>
          `
          : nothing
      }
      <div class="ai-followup-row">
        <textarea
          id="in-ai-followup"
          class="kc-textarea ai-followup-input"
          rows="2"
          aria-label=${followupPlaceholder}
          placeholder=${followupPlaceholder}
          .value=${liveValue(followupText)}
          ?disabled=${disabled}
          @input=${(ev: Event) => {
            aiCtrl.setFollowupText(ctx, (ev.currentTarget as HTMLTextAreaElement).value);
          }}
          @keydown=${onEnterSubmit(sendFollowup)}
        ></textarea>
        <button
          type="submit"
          class="kc-btn-tonal ai-followup-send"
          data-ai-followup-send
          ?disabled=${disabled || !followupText.trim()}
        >
          <ha-icon icon="mdi:send" aria-hidden="true"></ha-icon>
          <span>${uiText(t, "ai_followup_send_btn", "Ask follow-up")}</span>
        </button>
      </div>
      <div class="ai-followup-foot">
        <label
          class="ai-refresh-toggle"
          title=${uiText(t, "ai_refresh_context_hint", "Reuses turn-1 telemetry unless refreshed")}
        >
          <input
            type="checkbox"
            data-ai-refresh-context
            .checked=${liveValue(Boolean(ai.refreshContext))}
            ?disabled=${disabled}
            @change=${(ev: Event) => {
              aiCtrl.setRefreshContext(ctx, (ev.currentTarget as HTMLInputElement).checked);
            }}
          />
          <span>${uiText(t, "ai_refresh_context_label", "Refresh live data")}</span>
        </label>
        ${renderPrivacyNote(
          uiText(
            t,
            "ai_cloud_privacy_note",
            "Prompts are sent to your configured AI Task provider; chats stay in browser memory only unless saved.",
          ),
          true,
        )}
      </div>
    </form>
  `;
}
