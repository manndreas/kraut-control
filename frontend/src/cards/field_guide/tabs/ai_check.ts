/**
 * Lit template renderer for the standalone Field Guide AI Grow Check tab:
 * - Turn-1 prompt composer with quick prompts, data-source drawer, multi-camera scope,
 *   and ephemeral photo upload drafts
 * - Stateless multi-turn conversation thread (echoed user prompt bubble + AI Markdown
 *   bubbles, turn budget, cancelable in-flight request, quick follow-ups, refresh toggle)
 * - Explicit Save-to-Journal disclosure with optional dark-period-guarded camera snapshot
 *   and explicit opt-in for keeping uploaded photos
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { renderSafeMarkdownHtml } from "../../../markdown.ts";
import { formatDashSep, formatDateTime } from "../../../shared/format.ts";
import type { LastAiCheckInfo, TentContext } from "../../../types.ts";
import { escapeAttrValue } from "../../shared.ts";
import type { FieldGuideAiController } from "../ai_controller.ts";
import {
  AI_MAX_PHOTOS,
  AI_MAX_TURNS,
  buildSymptomPromptText,
  resolveAvailableAiSections,
} from "../constants.ts";
import { canCaptureAiSnapshotNow } from "../live.ts";
import type {
  AiChatMessage,
  AiSaveMode,
  FieldGuideLocale,
  FieldGuideUiStrings,
  LiveTentReading,
  TentAiState,
  TriageSymptom,
} from "../types.ts";

export { AI_CHECK_TAB_STYLES as TAB_STYLES } from "./styles_ai_check.ts";

export interface AiCheckTabActions {
  onRunAiCheck: () => void;
  onFocusId: (id: string) => void;
  onFocusSelectors: (selectors: readonly string[]) => void;
  onOpenJournalView: (path: string, entryKey?: string) => void;
  onOpenAiSettings?: () => void;
  aiSetupCtaKind?: "settings" | "integration";
}

export interface AiCheckTabArgs {
  loc: FieldGuideLocale;
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  aiCtrl: FieldGuideAiController;
  activeSymptom: TriageSymptom | null;
  actions: AiCheckTabActions;
}

interface PromptChip {
  id: string;
  label: string;
  text: string;
  isSymptom?: boolean;
}

function onEnterSubmit(submit: () => void): (ev: KeyboardEvent) => void {
  return (ev: KeyboardEvent) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      submit();
    }
  };
}

function renderPrivacyNote(text: string, inline = false): TemplateResult {
  const inner = html`
    <ha-icon icon="mdi:cloud-lock-outline" aria-hidden="true"></ha-icon>
    <span>${text}</span>
  `;
  return inline
    ? html`<span class="ai-privacy-note">${inner}</span>`
    : html`<p class="ai-privacy-note">${inner}</p>`;
}

function resolveSelectedSections(available: readonly string[], ai: TentAiState): string[] {
  // null means "not customized yet" (select all), distinct from [] (explicitly none);
  // filtering against available also drops sections unsupported by the active tent.
  if (ai.selectedSections === null) {
    return [...available];
  }
  const picked = new Set(ai.selectedSections);
  return available.filter((sec) => picked.has(sec));
}

function buildPromptChips(
  ctx: TentContext,
  ai: TentAiState,
  available: readonly string[],
  symptom: TriageSymptom | null,
  t: FieldGuideUiStrings,
): PromptChip[] {
  const p = t.ai_prompts;
  if (!p) return [];
  const chips: PromptChip[] = [];

  if (p.overall_label && p.overall_text) {
    chips.push({ id: "overall", label: p.overall_label, text: p.overall_text });
  }
  if (p.climate_label && p.climate_text) {
    chips.push({ id: "climate", label: p.climate_label, text: p.climate_text });
  }
  if (
    (available.includes("camera") || ai.photos.length > 0) &&
    p.leaf_photo_label &&
    p.leaf_photo_text
  ) {
    chips.push({
      id: "leaf_photo",
      label: p.leaf_photo_label,
      text: p.leaf_photo_text,
    });
  }
  if (ctx.phase === "drying" || ctx.phase === "curing") {
    if (p.drying_label && p.drying_text) {
      chips.push({ id: "drying", label: p.drying_label, text: p.drying_text });
    }
  } else if (p.phase_label && p.phase_text) {
    chips.push({ id: "phase", label: p.phase_label, text: p.phase_text });
  }
  if (available.includes("energy") && p.energy_label && p.energy_text) {
    chips.push({ id: "energy", label: p.energy_label, text: p.energy_text });
  }
  if (symptom && p.symptom_label && p.symptom_text && symptom.cause) {
    chips.push({
      id: `symptom_${symptom.id}`,
      label: p.symptom_label.replace("{cause}", symptom.cause),
      text: buildSymptomPromptText(symptom, t),
      isSymptom: true,
    });
  }
  return chips;
}

function buildFollowupChips(t: FieldGuideUiStrings): PromptChip[] {
  const f = t.ai_followups;
  if (!f) return [];
  const defs: Array<[string, string | undefined, string | undefined]> = [
    ["first_check", f.first_check_label, f.first_check_text],
    ["prioritize", f.prioritize_label, f.prioritize_text],
    ["simplify", f.simplify_label, f.simplify_text],
    ["risks", f.risks_label, f.risks_text],
  ];
  return defs
    .filter(([, label, text]) => Boolean(label && text))
    .map(([id, label, text]) => ({ id, label: label!, text: text! }));
}

function formatShortTime(iso: string | undefined, numberLocale: string | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  try {
    return formatDateTime(
      ms,
      { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
      numberLocale,
    );
  } catch {
    return "";
  }
}

function formatLastSavedLabel(info: LastAiCheckInfo, t: FieldGuideUiStrings): string {
  const ms = Date.parse(info.timestamp_utc);
  const diffDays = Number.isFinite(ms)
    ? Math.max(0, Math.floor((Date.now() - ms) / 86_400_000))
    : 0;
  if (diffDays === 0) {
    return t.ai_last_saved_today.replace("{day}", String(info.run_day));
  }
  return t.ai_last_saved_days
    .replace("{days}", String(diffDays))
    .replace("{day}", String(info.run_day));
}

function resolveCameraMeta(
  msg: {
    cameraAttached?: boolean;
    cameraCountAttached?: number;
    cameraSkippedReason?: string;
  },
  t: FieldGuideUiStrings,
): { label: string; icon: string; tone: string } {
  const camAttached = Boolean(msg.cameraAttached);
  const camAttachedCount = Number(msg.cameraCountAttached || 0);
  const camDark = !camAttached && msg.cameraSkippedReason === "dark_period_guard";
  const camDisabled = !camAttached && msg.cameraSkippedReason === "disabled";
  const camUnavailable = !camAttached && msg.cameraSkippedReason === "camera_unavailable";
  const label = camAttached
    ? camAttachedCount >= 2
      ? t.ai_cam_yes_multi.replace("{count}", String(camAttachedCount))
      : t.ai_cam_yes
    : camDark
      ? t.ai_cam_dark
      : camDisabled
        ? t.ai_cam_disabled
        : camUnavailable
          ? t.ai_cam_unavailable
          : t.ai_cam_no;
  const icon = camAttached
    ? "mdi:camera-outline"
    : camDark
      ? "mdi:weather-night"
      : "mdi:camera-off-outline";
  const tone = camAttached ? "is-ok" : camDark ? "is-night" : "";
  return { label, icon, tone };
}

function closeSavePanelAndRestoreFocus(
  ctx: TentContext,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): void {
  const targetId = aiCtrl.stateFor(ctx).saveTargetMessageId;
  aiCtrl.closeSavePanel(ctx);
  if (targetId) {
    actions.onFocusSelectors([
      `[data-ai-save-msg="${escapeAttrValue(targetId)}"]`,
      "[data-ai-save-open]",
    ]);
  } else {
    actions.onFocusSelectors(["[data-ai-save-open]"]);
  }
}

function openSavePanelWithFocus(
  ctx: TentContext,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
  mode?: AiSaveMode,
  msgId?: string | null,
): void {
  aiCtrl.openSavePanel(ctx, mode, msgId);
  actions.onFocusId("in-ai-save-title");
}

function renderSavePanel(
  ctx: TentContext,
  live: LiveTentReading | null,
  ai: TentAiState,
  t: FieldGuideUiStrings,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): TemplateResult | typeof nothing {
  if (!ai.saveOpen) return nothing;
  const assistantCount = ai.messages.filter((m) => m.role === "assistant").length;
  const hasCamera = (ctx.camera_count ?? 0) > 0;
  const canCaptureNow = canCaptureAiSnapshotNow(ctx, live);
  const uploadCount = ai.lastRunPhotos.length;
  const singleScopeLabel = ai.saveTargetMessageId
    ? t.ai_save_scope_selected
    : t.ai_save_scope_latest;
  const onClose = () => closeSavePanelAndRestoreFocus(ctx, aiCtrl, actions);

  return html`
    <div
      class="ai-save-panel"
      data-ai-save-panel="true"
      role="region"
      aria-label=${t.ai_save_panel_title}
      @keydown=${(ev: KeyboardEvent) => {
        if (ev.key === "Escape" && !ai.saving) {
          ev.preventDefault();
          onClose();
        }
      }}
    >
      <div class="ai-save-head">
        <span class="ai-save-title">
          <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
          <span>${t.ai_save_panel_title}</span>
        </span>
        <button
          type="button"
          class="ai-sources-close"
          data-ai-save-close
          aria-label=${t.ai_close_btn}
          ?disabled=${ai.saving}
          @click=${onClose}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      ${
        assistantCount >= 2
          ? html`
            <div class="kc-segmented" role="group" aria-label=${t.ai_save_panel_title}>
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
                ${t.ai_save_scope_thread.replace("{count}", String(assistantCount))}
              </button>
            </div>
          `
          : nothing
      }

      <div class="ai-save-field">
        <label class="kc-field-label" for="in-ai-save-title">${t.ai_save_title_label}</label>
        <input
          id="in-ai-save-title"
          class="kc-input"
          type="text"
          maxlength="200"
          data-ai-save-title
          placeholder=${t.ai_save_title_placeholder}
          .value=${ai.saveTitle}
          ?disabled=${ai.saving}
          @input=${(ev: Event) => {
            const input = ev.target as HTMLInputElement | null;
            if (input) aiCtrl.setSaveTitle(ctx, input.value);
          }}
        />
      </div>

      ${
        hasCamera
          ? html`
            <label class="ai-save-check ${!canCaptureNow ? "is-disabled" : ""}">
              <input
                type="checkbox"
                data-ai-save-cam
                .checked=${ai.saveCameraPhoto && canCaptureNow}
                ?disabled=${ai.saving || !canCaptureNow}
                @change=${(ev: Event) => {
                  const input = ev.target as HTMLInputElement | null;
                  if (input) aiCtrl.setSaveCameraPhoto(ctx, input.checked);
                }}
              />
              <span>
                ${t.ai_save_cam_label}
                ${
                  !canCaptureNow
                    ? html`<span class="ai-save-hint">(${t.ai_save_cam_dark_hint})</span>`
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
              <label class="ai-save-check">
                <input
                  type="checkbox"
                  data-ai-save-uploads
                  .checked=${ai.saveUploadedPhotos}
                  ?disabled=${ai.saving}
                  @change=${(ev: Event) => {
                    const input = ev.target as HTMLInputElement | null;
                    if (input) aiCtrl.setSaveUploadedPhotos(ctx, input.checked);
                  }}
                />
                <span>${t.ai_save_uploads_label.replace("{count}", String(uploadCount))}</span>
              </label>
              <span class="ai-save-hint">${t.ai_save_uploads_hint}</span>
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
                <span>${t.ai_save_error} ${ai.saveError}</span>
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
          ?disabled=${ai.saving}
          @click=${onClose}
        >
          ${t.ai_cancel_btn}
        </button>
        <button
          type="button"
          class="kc-btn-tonal"
          data-ai-save-confirm
          ?disabled=${ai.saving || !ai.saveTitle.trim()}
          @click=${() => void aiCtrl.saveToJournal(ctx)}
        >
          <ha-icon
            class=${ai.saving ? "ai-save-spin" : ""}
            icon=${ai.saving ? "mdi:loading" : "mdi:check"}
            aria-hidden="true"
          ></ha-icon>
          <span>${ai.saving ? t.ai_saving : t.ai_save_confirm_btn}</span>
        </button>
      </div>
    </div>
  `;
}

function renderMessageBubble(
  ctx: TentContext,
  msg: AiChatMessage,
  idx: number,
  totalMessages: number,
  loc: FieldGuideLocale,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): TemplateResult {
  const t = loc.ui;
  const timeLabel = formatShortTime(msg.timestamp, loc.number_locale);
  if (msg.role === "user") {
    const isTurnOne = idx === 0;
    const sectionCount = Array.isArray(msg.includedSections) ? msg.includedSections.length : 0;
    const camMeta = isTurnOne ? resolveCameraMeta(msg, t) : null;
    const userPhotoCount = Number(msg.userPhotosAttached || 0);
    return html`
      <div class="ai-bubble is-user" data-ai-msg-role="user" data-ai-msg-id=${msg.id}>
        <div class="ai-bubble-head">
          <span class="ai-bubble-role">
            <ha-icon icon="mdi:account-outline" aria-hidden="true"></ha-icon>
            <span>${t.ai_user_label}</span>
          </span>
          ${timeLabel ? html`<span class="ai-bubble-time kc-tabular">${timeLabel}</span>` : nothing}
        </div>
        <div class="ai-user-text">
          ${
            msg.isGeneralCheck || !msg.content.trim()
              ? html`<span class="ai-general-pill">
                <ha-icon icon="mdi:clipboard-check-outline" aria-hidden="true"></ha-icon>
                <span>${t.ai_general_check_label}</span>
              </span>`
              : msg.content
          }
        </div>
        <div class="ai-result-meta ai-bubble-meta">
          ${
            sectionCount > 0
              ? html`
                <span class="kc-chip ai-meta-chip">
                  <ha-icon icon="mdi:database-outline" aria-hidden="true"></ha-icon>
                  <span>${t.ai_sections_count.replace("{count}", String(sectionCount))}</span>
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
                  <span>${t.ai_photo_badge.replace("{count}", String(userPhotoCount))}</span>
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
                    ${msg.contextRefreshed ? t.ai_context_refreshed_chip : t.ai_context_frozen_chip}
                  </span>
                </span>
              `
              : nothing
          }
        </div>
      </div>
    `;
  }

  const mdHtml = renderSafeMarkdownHtml(msg.content);
  const isThisCopied =
    aiCtrl.copied &&
    (aiCtrl.copiedMessageId === msg.id || (!aiCtrl.copiedMessageId && idx === totalMessages - 1));
  const hasMultipleTurns = totalMessages > 2;
  const turnNum = Math.floor(idx / 2) + 1;
  const copyBase = isThisCopied ? t.ai_copied : t.ai_copy_btn;
  const copyLabel = hasMultipleTurns ? `${copyBase} (#${turnNum})` : copyBase;
  const saveSingleLabel = hasMultipleTurns
    ? `${t.ai_save_single_btn} (#${turnNum})`
    : t.ai_save_single_btn;

  return html`
    <div class="ai-bubble is-assistant" data-ai-msg-role="assistant" data-ai-msg-id=${msg.id}>
      <div class="ai-result-head ai-bubble-head">
        <div class="ai-bubble-role">
          <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
          <span>${t.ai_assistant_label}</span>
          <span class="kc-chip is-compact ai-gen-pill">${t.ai_generated_badge}</span>
        </div>
        <div class="ai-result-actions">
          ${
            hasMultipleTurns
              ? html`
                <button
                  type="button"
                  class="ai-result-action-btn"
                  data-ai-save-msg=${msg.id}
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
            ?disabled=${!msg.content.trim()}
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
    </div>
  `;
}

function renderSourcesDrawer(
  ctx: TentContext,
  available: readonly string[],
  selectedSet: ReadonlySet<string>,
  allSelected: boolean,
  t: FieldGuideUiStrings,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): TemplateResult {
  const sourceLabels: Record<string, string> = t.ai_sources;
  const closeDrawer = () => {
    aiCtrl.setSourcesOpen(false);
    actions.onFocusId("btn-ai-sources");
  };
  return html`
    <div
      id="ai-sources-drawer"
      class="ai-sources-drawer"
      role="region"
      aria-label=${t.ai_sources_title}
      @keydown=${(ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          closeDrawer();
        }
      }}
    >
      <div class="ai-sources-drawer-head">
        <span class="ai-sources-drawer-title">${t.ai_sources_title}</span>
        <div class="ai-sources-drawer-actions">
          ${
            !allSelected
              ? html`
                <button
                  type="button"
                  class="ai-sources-reset"
                  data-ai-sources-reset
                  @click=${() => aiCtrl.resetSections(ctx)}
                >
                  ${t.ai_sources_reset_all}
                </button>
              `
              : nothing
          }
          <button
            type="button"
            class="ai-sources-close"
            aria-label=${t.ai_close_btn}
            @click=${closeDrawer}
          >
            <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
          </button>
        </div>
      </div>
      <div class="ai-sources-grid">
        ${available.map((sec) => {
          const label = sourceLabels[sec] || sec;
          return html`
            <label class="ai-source-option">
              <input
                type="checkbox"
                data-ai-section=${sec}
                .checked=${selectedSet.has(sec)}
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

function renderInitialComposer(args: {
  ctx: TentContext;
  ai: TentAiState;
  loc: FieldGuideLocale;
  available: readonly string[];
  selectedSet: ReadonlySet<string>;
  allSelected: boolean;
  chips: readonly PromptChip[];
  sourcesSummary: string;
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
    sourcesSummary,
    aiCtrl,
    actions,
  } = args;
  const t = loc.ui;
  const photoLimitReached = ai.photos.length >= AI_MAX_PHOTOS;
  const hasFocusText = ai.focus.length > 0;
  const sourcesOpen = aiCtrl.sourcesOpen;

  return html`
    ${
      chips.length > 0
        ? html`
          <div class="ai-chips-row">
            ${chips.map((chip) => {
              const pressed = ai.focus.trim() === chip.text.trim();
              return html`
                <button
                  type="button"
                  class="kc-chip is-filter ai-chip ${pressed ? "active" : ""} ${chip.isSymptom ? "is-symptom" : ""}"
                  aria-pressed=${pressed ? "true" : "false"}
                  data-ai-chip=${chip.id}
                  ?disabled=${ai.busy}
                  @click=${() => {
                    if (ai.busy) return;
                    const isSame = ai.focus.trim() === chip.text.trim();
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
        actions.onRunAiCheck();
      }}
    >
      <div class="ai-textarea-wrap">
        <textarea
          id="in-ai-focus"
          class="kc-textarea ai-focus-input ${hasFocusText ? "has-clear" : ""}"
          rows="2"
          aria-label=${t.ai_focus_placeholder}
          placeholder=${t.ai_focus_placeholder}
          .value=${ai.focus}
          ?disabled=${ai.busy}
          @input=${(ev: Event) => {
            const input = ev.target as HTMLTextAreaElement | null;
            if (input) aiCtrl.setFocus(ctx, input.value);
          }}
          @keydown=${onEnterSubmit(actions.onRunAiCheck)}
        ></textarea>
        ${
          hasFocusText && !ai.busy
            ? html`
              <button
                type="button"
                class="ai-focus-clear"
                data-ai-clear-focus
                title=${t.ai_focus_clear}
                aria-label=${t.ai_focus_clear}
                @click=${() => {
                  if (ai.busy) return;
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
            aria-label=${`${sourcesSummary}${formatDashSep(loc.number_locale)}${t.ai_sources_title}`}
            ?disabled=${ai.busy}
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
            @change=${(ev: Event) => {
              const input = ev.target as HTMLInputElement | null;
              if (input?.files && input.files.length > 0) {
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
            title=${t.ai_photo_btn_title}
            ?disabled=${photoLimitReached || ai.busy}
            @click=${(ev: Event) => {
              const btn = ev.currentTarget as HTMLElement | null;
              // Resolve via getRootNode() because #in-ai-photos lives inside Lit's Shadow DOM.
              const root = btn?.getRootNode() as ShadowRoot | Document | null;
              const fileInput = root?.getElementById("in-ai-photos") as HTMLInputElement | null;
              fileInput?.click();
            }}
          >
            <ha-icon icon="mdi:image-plus-outline" aria-hidden="true"></ha-icon>
            <span>
              ${t.ai_photo_btn}${ai.photos.length > 0 ? ` (${ai.photos.length}/${AI_MAX_PHOTOS})` : ""}
            </span>
          </button>
        </div>
        ${
          sourcesOpen
            ? renderSourcesDrawer(ctx, available, selectedSet, allSelected, t, aiCtrl, actions)
            : nothing
        }
        <button
          type="submit"
          class="kc-btn-tonal ai-run-btn"
          id="btn-run-ai"
          ?disabled=${ai.busy}
        >
          <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
          <span>${ai.busy ? t.ai_running : t.ai_run_btn}</span>
        </button>
      </div>
      ${
        (ctx.camera_count ?? 0) >= 2 && selectedSet.has("camera")
          ? html`
            <div class="ai-camera-scope-row" data-ai-camera-scope="true">
              <span class="ai-camera-scope-label">
                <ha-icon icon="mdi:camera-burst" aria-hidden="true"></ha-icon>
                <span>${t.ai_camera_scope_label}</span>
              </span>
              <div
                class="kc-segmented ai-camera-scope-seg"
                role="group"
                aria-label=${t.ai_camera_scope_label}
              >
                <button
                  type="button"
                  class="kc-seg-btn"
                  data-ai-cam-scope="primary"
                  aria-pressed=${ai.cameraScope !== "all" ? "true" : "false"}
                  ?disabled=${ai.busy}
                  @click=${() => aiCtrl.setCameraScope(ctx, "primary")}
                >
                  ${t.ai_camera_scope_primary}
                </button>
                <button
                  type="button"
                  class="kc-seg-btn"
                  data-ai-cam-scope="all"
                  aria-pressed=${ai.cameraScope === "all" ? "true" : "false"}
                  ?disabled=${ai.busy}
                  @click=${() => aiCtrl.setCameraScope(ctx, "all")}
                >
                  ${t.ai_camera_scope_all.replace("{count}", String(ctx.camera_count))}
                </button>
              </div>
            </div>
          `
          : nothing
      }
      ${
        ai.photos.length > 0
          ? html`
            <div class="ai-photo-area">
              <div class="ai-photo-strip">
                ${ai.photos.map(
                  (photo) => html`
                    <div class="ai-photo-thumb" data-photo-id=${photo.id} title=${photo.name}>
                      <img src=${photo.previewUrl} alt=${photo.name} />
                      <button
                        type="button"
                        class="ai-photo-remove"
                        ?disabled=${ai.busy}
                        title=${`${t.ai_photo_remove}: ${photo.name}`}
                        aria-label=${`${t.ai_photo_remove}: ${photo.name}`}
                        @click=${() => aiCtrl.removePhoto(ctx, photo.id)}
                      >
                        <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                      </button>
                    </div>
                  `,
                )}
              </div>
              <div class="ai-photo-privacy">
                <ha-icon icon="mdi:shield-check-outline" aria-hidden="true"></ha-icon>
                <span>${t.ai_photo_ephemeral}</span>
              </div>
            </div>
          `
          : nothing
      }
      ${renderPrivacyNote(t.ai_cloud_privacy_note)}
    </form>
  `;
}

function renderFollowupComposer(args: {
  ctx: TentContext;
  ai: TentAiState;
  t: FieldGuideUiStrings;
  followupChips: readonly PromptChip[];
  limitReached: boolean;
  maxTurns: number;
  aiCtrl: FieldGuideAiController;
}): TemplateResult {
  const { ctx, ai, t, followupChips, limitReached, maxTurns, aiCtrl } = args;
  if (limitReached) {
    return html`
      <div class="ai-limit-banner" data-ai-limit-reached="true">
        <span>${t.ai_turn_limit_reached.replace("{max}", String(maxTurns))}</span>
        <button
          type="button"
          class="kc-btn-tonal"
          data-ai-new-chat-limit
          ?disabled=${ai.busy || ai.saving}
          @click=${() => aiCtrl.clearResult(ctx)}
        >
          <ha-icon icon="mdi:chat-plus-outline" aria-hidden="true"></ha-icon>
          <span>${t.ai_new_chat_btn}</span>
        </button>
      </div>
    `;
  }
  const sendFollowup = () => void aiCtrl.sendFollowup(ctx);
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
            <div class="ai-chips-row">
              ${followupChips.map(
                (chip) => html`
                  <button
                    type="button"
                    class="kc-chip is-filter ai-chip"
                    data-ai-followup-chip=${chip.id}
                    ?disabled=${ai.busy || ai.saving}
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
          aria-label=${t.ai_followup_placeholder}
          placeholder=${t.ai_followup_placeholder}
          .value=${ai.followupText}
          ?disabled=${ai.busy || ai.saving}
          @input=${(ev: Event) => {
            const input = ev.target as HTMLTextAreaElement | null;
            if (input) aiCtrl.setFollowupText(ctx, input.value);
          }}
          @keydown=${onEnterSubmit(sendFollowup)}
        ></textarea>
        <button
          type="submit"
          class="kc-btn-tonal ai-followup-send"
          data-ai-followup-send
          ?disabled=${ai.busy || ai.saving || !ai.followupText.trim()}
        >
          <ha-icon icon="mdi:send" aria-hidden="true"></ha-icon>
          <span>${t.ai_followup_send_btn}</span>
        </button>
      </div>
      <div class="ai-followup-foot">
        <label class="ai-refresh-toggle" title=${t.ai_refresh_context_hint}>
          <input
            type="checkbox"
            data-ai-refresh-context
            .checked=${ai.refreshContext}
            ?disabled=${ai.busy || ai.saving}
            @change=${(ev: Event) => {
              const input = ev.target as HTMLInputElement | null;
              if (input) aiCtrl.setRefreshContext(ctx, input.checked);
            }}
          />
          <span>${t.ai_refresh_context_label}</span>
        </label>
        ${renderPrivacyNote(t.ai_cloud_privacy_note, true)}
      </div>
    </form>
  `;
}

export function renderAiCheckTab({
  loc,
  activeCtx,
  live,
  aiCtrl,
  activeSymptom,
  actions,
}: AiCheckTabArgs): TemplateResult {
  const t = loc.ui;
  const readonlyBadge = t.ai_readonly_badge;
  const readonlyTip = t.ai_readonly_tip;

  if (!activeCtx?.ai_task_entity || !activeCtx.entities?.status) {
    const tentLabel = activeCtx?.name || "Growbox";
    const setupHint = t.ai_setup_hint.replace("{tent}", tentLabel);
    const isIntegrationCta = actions.aiSetupCtaKind === "integration";
    return html`
      <div class="ai-empty-box">
        <div class="ai-empty-head">
          <span class="ai-empty-title">
            <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
            <span>${t.ai_title}</span>
          </span>
          <span class="kc-chip is-muted ai-readonly-pill">
            <ha-icon icon="mdi:shield-lock-outline" aria-hidden="true"></ha-icon>
            <span>${readonlyBadge}</span>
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
                      ${isIntegrationCta ? t.ai_setup_open_integration : t.ai_setup_open_settings}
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
      </div>
    `;
  }

  const aiState = aiCtrl.stateFor(activeCtx);
  const available = resolveAvailableAiSections(activeCtx);
  const selected = resolveSelectedSections(available, aiState);
  const selectedSet = new Set(selected);
  const allSelected = selected.length === available.length;
  const chips = buildPromptChips(activeCtx, aiState, available, activeSymptom, t);
  const followupChips = buildFollowupChips(t);

  const sourcesSummary = allSelected
    ? t.ai_sources_all.replace(/\{total\}/g, String(available.length))
    : t.ai_sources_btn
        .replace("{selected}", String(selected.length))
        .replace("{total}", String(available.length));

  const hasThread = aiState.messages.length > 0;
  const maxTurns = aiState.maxTurns || AI_MAX_TURNS;
  const turnCount = aiState.turnCount || (hasThread ? 1 : 0);
  const limitReached = turnCount >= maxTurns;
  const lastSavedInfo = aiState.savedEntry || activeCtx.last_ai_check || null;
  const journalPath = activeCtx.journal_view_path || null;

  const loadingTpl = aiState.busy
    ? html`
      <div
        class="ai-result-box ai-loading-box"
        role="status"
        aria-busy="true"
        aria-live="polite"
      >
        <div class="ai-loading-head">
          <ha-icon class="ai-loading-icon" icon="mdi:creation" aria-hidden="true"></ha-icon>
          <span>${t.ai_running}</span>
          <button
            type="button"
            class="kc-btn-secondary ai-cancel-btn"
            data-ai-cancel
            @click=${() => aiCtrl.cancelRequest(activeCtx)}
          >
            <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            <span>${t.ai_cancel_btn}</span>
          </button>
        </div>
        <div class="kc-skeleton ai-loading-skel" aria-hidden="true">
          <div class="kc-skel-box" style="width: 44%; height: 15px;"></div>
          <div class="kc-skel-box" style="width: 100%; height: 13px;"></div>
          <div class="kc-skel-box" style="width: 88%; height: 13px;"></div>
          <div class="kc-skel-box" style="width: 68%; height: 13px;"></div>
        </div>
        <p class="ai-loading-hint">${t.ai_running_hint}</p>
      </div>
    `
    : nothing;

  const photoErrorTpl = aiState.photoError
    ? html`
      <div class="kc-alert is-warn" role="alert" data-ai-photo-error="true">
        <span class="kc-alert-body">
          <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
          <span>${aiState.photoError}</span>
        </span>
        <button
          type="button"
          class="kc-alert-dismiss"
          data-ai-dismiss-photo-error
          aria-label=${t.ai_close_btn}
          @click=${() => aiCtrl.clearPhotoError(activeCtx)}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>
    `
    : nothing;

  const errorTpl =
    !aiState.busy && aiState.error
      ? html`
        <div class="kc-error-box ai-error-box" role="alert">
          <span class="kc-error-msg">
            <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
            <span>${t.ai_error} ${aiState.error}</span>
          </span>
          <button
            type="button"
            class="kc-retry-btn"
            data-ai-retry
            @click=${() =>
              hasThread ? void aiCtrl.sendFollowup(activeCtx) : actions.onRunAiCheck()}
          >
            <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
            <span>${t.ai_retry_btn}</span>
          </button>
        </div>
      `
      : nothing;

  return html`
    <div class="ai-workspace">
      <div class="ai-context-bar">
        <span class="ai-context-label">
          ${
            hasThread
              ? t.ai_turn_budget
                  .replace("{current}", String(turnCount))
                  .replace("{max}", String(maxTurns))
              : chips.length > 0
                ? t.ai_prompts_label
                : t.ai_title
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
                  ?disabled=${aiState.busy || aiState.saving}
                  @click=${() => openSavePanelWithFocus(activeCtx, aiCtrl, actions)}
                >
                  <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
                  <span>${t.ai_save_btn}</span>
                </button>
                <button
                  type="button"
                  class="kc-btn-secondary ai-hdr-btn"
                  data-ai-clear
                  ?disabled=${aiState.busy || aiState.saving}
                  @click=${() => aiCtrl.clearResult(activeCtx)}
                >
                  <ha-icon icon="mdi:chat-plus-outline" aria-hidden="true"></ha-icon>
                  <span>${t.ai_new_chat_btn}</span>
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

      ${
        lastSavedInfo
          ? html`
            <div class="ai-last-saved-bar" data-ai-last-saved="true">
              <span class="ai-last-saved-text">
                <ha-icon icon="mdi:notebook-check-outline" aria-hidden="true"></ha-icon>
                <span>
                  ${
                    aiState.savedCurrentThread && aiState.savedEntry
                      ? t.ai_saved_ok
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
                      @click=${() => actions.onOpenJournalView(journalPath, lastSavedInfo.entry_id)}
                    >
                      <span>${t.ai_saved_open_journal}</span>
                      <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                    </button>
                  `
                  : nothing
              }
            </div>
          `
          : nothing
      }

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
              sourcesSummary,
              aiCtrl,
              actions,
            })}
            ${photoErrorTpl}
            ${loadingTpl}
            ${errorTpl}
          `
          : html`
            <div class="ai-thread ai-result-box" data-ai-thread="true">
              ${aiState.messages.map((msg, idx) =>
                renderMessageBubble(
                  activeCtx,
                  msg,
                  idx,
                  aiState.messages.length,
                  loc,
                  aiCtrl,
                  actions,
                ),
              )}
            </div>

            ${renderSavePanel(activeCtx, live, aiState, t, aiCtrl, actions)}
            ${loadingTpl}
            ${errorTpl}
            ${renderFollowupComposer({
              ctx: activeCtx,
              ai: aiState,
              t,
              followupChips,
              limitReached,
              maxTurns,
              aiCtrl,
            })}
          `
      }
    </div>
  `;
}
