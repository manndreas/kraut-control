/**
 * Lit template renderer for the standalone Field Guide AI Grow Check tab:
 * orchestrates the workspace header, turn-1 prompt composer (`ai_check_composer.ts`),
 * multi-turn thread, Save-to-Journal panel, and status banners (`ai_check_results.ts`).
 */

import { html, nothing, type TemplateResult } from "lit";

import { cleanString, isPlainRecord } from "../../../shared/guards.ts";
import { AI_MAX_TURNS, resolveAvailableAiSections } from "../constants.ts";
import { renderFollowupComposer, renderInitialComposer } from "./ai_check_composer.ts";
import {
  renderAssistantBubble,
  renderEmptySetupState,
  renderErrorBox,
  renderLastSavedBar,
  renderLoadingBox,
  renderPhotoErrorAlert,
  renderSavePanel,
  renderUserBubble,
} from "./ai_check_results.ts";
import {
  type AiCheckTabActions,
  type AiCheckTabArgs,
  asString,
  buildFollowupChips,
  buildPromptChips,
  formatShortTime,
  formatTemplate,
  openSavePanelWithFocus,
  resolveSelectedSections,
  toPositiveInt,
  uiText,
} from "./ai_check_shared.ts";

export { AI_CHECK_TAB_STYLES as TAB_STYLES } from "./styles_ai_check.ts";
export type { AiCheckTabActions, AiCheckTabArgs };

export function renderAiCheckTab({
  loc,
  activeCtx,
  live,
  aiCtrl,
  activeSymptom,
  actions,
}: AiCheckTabArgs): TemplateResult {
  const t = loc.ui;

  if (
    !activeCtx ||
    !cleanString(activeCtx.ai_task_entity) ||
    !cleanString(activeCtx.entities?.status)
  ) {
    return renderEmptySetupState(activeCtx, t, actions);
  }

  const readonlyBadge = uiText(t, "ai_readonly_badge", "Read-only");
  const readonlyTip = uiText(
    t,
    "ai_readonly_tip",
    "Read-only analysis — the AI never controls devices. Uploaded photos are auto-resized and deleted immediately after analysis.",
  );
  const aiTitle = uiText(t, "ai_title", "AI Grow Check");
  const aiState = aiCtrl.stateFor(activeCtx);
  const messages = Array.isArray(aiState.messages) ? aiState.messages : [];
  const photos = Array.isArray(aiState.photos) ? aiState.photos : [];
  const available = resolveAvailableAiSections(activeCtx);
  const selected = resolveSelectedSections(available, aiState);
  const selectedSet = new Set(selected);
  const allSelected = selected.length === available.length;
  const chips = buildPromptChips(activeCtx, photos.length, available, activeSymptom, t);
  const followupChips = buildFollowupChips(t);

  const sourcesSummary = allSelected
    ? formatTemplate(uiText(t, "ai_sources_all", "Data: All ({total}/{total})"), {
        total: available.length,
      })
    : formatTemplate(uiText(t, "ai_sources_btn", "Data: {selected}/{total}"), {
        selected: selected.length,
        total: available.length,
      });

  const hasThread = messages.length > 0;
  const busyOrSaving = Boolean(aiState.busy || aiState.saving);
  const maxTurns = toPositiveInt(aiState.maxTurns, AI_MAX_TURNS);
  const turnCount = hasThread ? Math.min(toPositiveInt(aiState.turnCount, 1), maxTurns) : 0;
  const limitReached = hasThread && turnCount >= maxTurns;
  const assistantCount = messages.filter((m) => m.role === "assistant").length;
  const hasSavableContent = messages.some(
    (m) => m.role === "assistant" && asString(m.content).trim().length > 0,
  );
  const rawLastSaved = aiState.savedEntry || activeCtx.last_ai_check || null;
  const lastSavedInfo = isPlainRecord(rawLastSaved) ? rawLastSaved : null;

  const loadingTpl = aiState.busy ? renderLoadingBox(activeCtx, t, aiCtrl) : nothing;
  const photoErrorTpl = aiState.photoError
    ? renderPhotoErrorAlert(activeCtx, aiState.photoError, t, aiCtrl)
    : nothing;
  const errorTpl =
    !aiState.busy && aiState.error
      ? renderErrorBox(activeCtx, aiState.error, hasThread, aiState.saving, t, aiCtrl, actions)
      : nothing;

  let assistantSeen = 0;

  return html`
    <section class="ai-workspace">
      <div class="ai-context-bar">
        <span
          class="ai-context-label"
          role="heading"
          aria-level="3"
          aria-live=${hasThread ? "polite" : nothing}
          aria-atomic=${hasThread ? "true" : nothing}
        >
          ${
            hasThread
              ? formatTemplate(uiText(t, "ai_turn_budget", "Turn {current} of {max}"), {
                  current: turnCount,
                  max: maxTurns,
                })
              : chips.length > 0
                ? uiText(t, "ai_prompts_label", "Quick prompts")
                : aiTitle
          }
        </span>
        <div class="ai-context-right">
          ${
            hasThread
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary ai-hdr-btn"
                  data-ai-save-open
                  ?disabled=${busyOrSaving || !hasSavableContent}
                  @click=${() => openSavePanelWithFocus(activeCtx, aiCtrl, actions)}
                >
                  <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
                  <span>${uiText(t, "ai_save_btn", "Save to journal")}</span>
                </button>
                <button
                  type="button"
                  class="kc-btn-secondary ai-hdr-btn"
                  data-ai-clear
                  ?disabled=${busyOrSaving}
                  @click=${() => {
                    aiCtrl.clearResult(activeCtx);
                    actions.onFocusId("in-ai-focus");
                  }}
                >
                  <ha-icon icon="mdi:chat-plus-outline" aria-hidden="true"></ha-icon>
                  <span>${uiText(t, "ai_new_chat_btn", "New chat")}</span>
                </button>
              `
              : nothing
          }
          <span class="kc-chip is-muted ai-readonly-pill">
            <ha-icon icon="mdi:shield-lock-outline" aria-hidden="true"></ha-icon>
            <span>${readonlyBadge}</span>
            <kc-tooltip .label=${readonlyBadge} .text=${readonlyTip}></kc-tooltip>
          </span>
        </div>
      </div>

      ${renderLastSavedBar(activeCtx, aiState, lastSavedInfo, t, actions)}

      ${
        !hasThread
          ? html`
            ${renderInitialComposer({
              ctx: activeCtx,
              ai: aiState,
              loc,
              available,
              selectedSet,
              allSelected,
              chips,
              photos,
              sourcesSummary,
              disabled: busyOrSaving,
              aiCtrl,
              actions,
            })}
            ${photoErrorTpl}
            ${loadingTpl}
            ${errorTpl}
          `
          : html`
            <div
              class="ai-thread ai-result-box"
              data-ai-thread="true"
              role="log"
              aria-live="polite"
              aria-label=${aiTitle}
            >
              ${messages.map((msg, idx) => {
                if (msg.role === "user") {
                  return renderUserBubble(
                    msg,
                    idx === 0,
                    formatShortTime(msg.timestamp, loc.number_locale),
                    t,
                  );
                }
                assistantSeen += 1;
                return renderAssistantBubble(
                  activeCtx,
                  msg,
                  assistantSeen,
                  assistantCount,
                  busyOrSaving,
                  t,
                  aiCtrl,
                  actions,
                );
              })}
            </div>

            ${renderSavePanel(activeCtx, live, aiState, assistantCount, t, aiCtrl, actions)}
            ${loadingTpl}
            ${errorTpl}
            ${renderFollowupComposer({
              ctx: activeCtx,
              ai: aiState,
              t,
              followupChips,
              limitReached,
              maxTurns,
              disabled: busyOrSaving,
              aiCtrl,
              actions,
            })}
          `
      }
    </section>
  `;
}
