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
import type {
  AiCameraScope,
  AiChatMessage,
  AiSaveMode,
  FieldGuideLocale,
  FieldGuideUiStrings,
  LastAiCheckInfo,
  LiveTentReading,
  TentAiState,
  TentContext,
  TriageSymptom,
} from "../../../types.ts";
import { AI_MAX_PHOTOS, AI_MAX_TURNS, buildSymptomPromptText } from "../constants.ts";
import { canCaptureAiSnapshotNow } from "../live.ts";

export { AI_CHECK_TAB_STYLES as TAB_STYLES } from "./styles_ai_check.ts";
export { buildSymptomPromptText };

const DEFAULT_AI_SECTIONS = ["live_climate", "statistics", "hardware"] as const;

export interface AiCheckTabCallbacks {
  onAiFocusInput: (value: string) => void;
  onSelectAiPrompt: (promptText: string) => void;
  onClearAiFocus: () => void;
  onToggleAiSourcesOpen: () => void;
  onCloseAiSources: () => void;
  onToggleAiSection: (sectionKey: string) => void;
  onResetAiSections: () => void;
  onSelectAiCameraScope?: (scope: AiCameraScope) => void;
  onAddAiPhotos: (files: FileList | File[]) => void;
  onRemoveAiPhoto: (photoId: string) => void;
  onDismissPhotoError?: () => void;
  onRunAiCheck: () => void;
  onCancelAiRequest?: () => void;
  onFollowupInput?: (value: string) => void;
  onSendFollowup?: (explicitPrompt?: string) => void;
  onToggleRefreshContext?: (refresh: boolean) => void;
  onCopyAiResult: (messageId?: string) => void;
  onClearAiResult: () => void;
  onOpenSavePanel?: (mode?: AiSaveMode, targetMessageId?: string | null) => void;
  onCloseSavePanel?: () => void;
  onSelectSaveMode?: (mode: AiSaveMode) => void;
  onSaveTitleInput?: (value: string) => void;
  onToggleSaveCameraPhoto?: (checked: boolean) => void;
  onToggleSaveUploadedPhotos?: (checked: boolean) => void;
  onConfirmSaveToJournal?: () => void;
  onOpenJournalView?: (path: string) => void;
}

export interface AiCheckTabArgs {
  loc: FieldGuideLocale;
  activeCtx: TentContext | null;
  live?: LiveTentReading | null;
  aiState: TentAiState | null;
  activeSymptom: TriageSymptom | null;
  sourcesOpen: boolean;
  copied: boolean;
  copiedMessageId?: string | null;
  callbacks: AiCheckTabCallbacks;
}

interface PromptChip {
  id: string;
  label: string;
  text: string;
  isSymptom?: boolean;
}

function resolveAvailableSections(ctx: TentContext): string[] {
  return Array.isArray(ctx.ai_sections) && ctx.ai_sections.length > 0
    ? ctx.ai_sections
    : [...DEFAULT_AI_SECTIONS];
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
    return new Intl.DateTimeFormat(numberLocale || "en-US", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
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
    return (t.ai_last_saved_today || "Last saved analysis: today (Day {day})").replace(
      "{day}",
      String(info.run_day),
    );
  }
  return (t.ai_last_saved_days || "Last saved analysis: {days}d ago (Day {day})")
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
      ? (t.ai_cam_yes_multi || "{count} lights-on photos attached").replace(
          "{count}",
          String(camAttachedCount),
        )
      : t.ai_cam_yes
    : camDark
      ? t.ai_cam_dark
      : camDisabled
        ? t.ai_cam_disabled || t.ai_cam_no
        : camUnavailable
          ? t.ai_cam_unavailable || t.ai_cam_no
          : t.ai_cam_no;
  const icon = camAttached
    ? "mdi:camera-outline"
    : camDark
      ? "mdi:weather-night"
      : "mdi:camera-off-outline";
  const tone = camAttached ? "is-ok" : camDark ? "is-night" : "";
  return { label, icon, tone };
}

function renderSavePanel(
  ctx: TentContext,
  live: LiveTentReading | null | undefined,
  ai: TentAiState,
  t: FieldGuideUiStrings,
  callbacks: AiCheckTabCallbacks,
): TemplateResult | typeof nothing {
  if (!ai.saveOpen) return nothing;
  const assistantCount = ai.messages.filter((m) => m.role === "assistant").length;
  const hasCamera = (ctx.camera_count ?? 0) > 0;
  const canCaptureNow = canCaptureAiSnapshotNow(ctx, live ?? null);
  const uploadCount = ai.lastRunPhotos.length;
  const singleScopeLabel = ai.saveTargetMessageId
    ? t.ai_save_scope_selected || "Selected answer"
    : t.ai_save_scope_latest || "Latest answer";

  return html`
    <div
      class="ai-save-panel"
      data-ai-save-panel="true"
      role="region"
      aria-label=${t.ai_save_panel_title || "Save AI check to journal"}
      @keydown=${(ev: KeyboardEvent) => {
        if (ev.key === "Escape" && !ai.saving) {
          ev.preventDefault();
          callbacks.onCloseSavePanel?.();
        }
      }}
    >
      <div class="ai-save-head">
        <span class="ai-save-title">
          <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
          <span>${t.ai_save_panel_title || "Save AI check to journal"}</span>
        </span>
        <button
          type="button"
          class="ai-sources-close"
          data-ai-save-close
          aria-label=${t.ai_close_btn || "Close"}
          ?disabled=${ai.saving}
          @click=${() => callbacks.onCloseSavePanel?.()}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      ${
        assistantCount >= 2
          ? html`
            <div class="kc-segmented ai-save-scope" role="group">
              <button
                type="button"
                class="kc-seg-btn"
                data-ai-save-mode="latest"
                aria-pressed=${ai.saveMode === "latest" ? "true" : "false"}
                ?disabled=${ai.saving}
                @click=${() => callbacks.onSelectSaveMode?.("latest")}
              >
                ${singleScopeLabel}
              </button>
              <button
                type="button"
                class="kc-seg-btn"
                data-ai-save-mode="thread"
                aria-pressed=${ai.saveMode === "thread" ? "true" : "false"}
                ?disabled=${ai.saving}
                @click=${() => callbacks.onSelectSaveMode?.("thread")}
              >
                ${(t.ai_save_scope_thread || "Full thread ({count} turns)").replace(
                  "{count}",
                  String(assistantCount),
                )}
              </button>
            </div>
          `
          : nothing
      }

      <div class="ai-save-field">
        <label class="kc-field-label" for="in-ai-save-title">
          ${t.ai_save_title_label || "Summary title"}
        </label>
        <input
          id="in-ai-save-title"
          class="kc-input"
          type="text"
          maxlength="200"
          data-ai-save-title
          placeholder=${t.ai_save_title_placeholder || "Short title for the journal timeline…"}
          .value=${ai.saveTitle}
          ?disabled=${ai.saving}
          @input=${(ev: Event) => {
            const input = ev.target as HTMLInputElement | null;
            if (input) callbacks.onSaveTitleInput?.(input.value);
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
                  if (input) callbacks.onToggleSaveCameraPhoto?.(input.checked);
                }}
              />
              <span>
                ${t.ai_save_cam_label || "Attach fresh tent-camera snapshot"}
                ${
                  !canCaptureNow
                    ? html`<span class="ai-save-hint">
                      (${t.ai_save_cam_dark_hint || "Blocked during dark period"})
                    </span>`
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
                    if (input) callbacks.onToggleSaveUploadedPhotos?.(input.checked);
                  }}
                />
                <span>
                  ${(
                    t.ai_save_uploads_label || "Keep {count} uploaded photo(s) in journal"
                  ).replace("{count}", String(uploadCount))}
                </span>
              </label>
              <span class="ai-save-hint">
                ${
                  t.ai_save_uploads_hint ||
                  "Opt-in only — uploaded photos are not saved on disk unless you check this box."
                }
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
                <span>${t.ai_save_error || "Could not save to journal:"} ${ai.saveError}</span>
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
          @click=${() => callbacks.onCloseSavePanel?.()}
        >
          ${t.ai_cancel_btn || "Cancel"}
        </button>
        <button
          type="button"
          class="kc-btn-tonal"
          data-ai-save-confirm
          ?disabled=${ai.saving || !ai.saveTitle.trim()}
          @click=${() => callbacks.onConfirmSaveToJournal?.()}
        >
          <ha-icon icon=${ai.saving ? "mdi:loading" : "mdi:check"} aria-hidden="true"></ha-icon>
          <span>${ai.saving ? t.ai_saving || "Saving…" : t.ai_save_confirm_btn || "Save entry"}</span>
        </button>
      </div>
    </div>
  `;
}

function renderMessageBubble(
  msg: AiChatMessage,
  idx: number,
  totalMessages: number,
  loc: FieldGuideLocale,
  copied: boolean,
  copiedMessageId: string | null | undefined,
  callbacks: AiCheckTabCallbacks,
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
            <span>${t.ai_user_label || "Your question"}</span>
          </span>
          ${timeLabel ? html`<span class="ai-bubble-time kc-tabular">${timeLabel}</span>` : nothing}
        </div>
        <div class="ai-user-text">
          ${
            msg.isGeneralCheck || !msg.content.trim()
              ? html`<span class="ai-general-pill">
                <ha-icon icon="mdi:clipboard-check-outline" aria-hidden="true"></ha-icon>
                <span>${t.ai_general_check_label || "General check"}</span>
              </span>`
              : msg.content
          }
        </div>
        <div class="ai-result-meta ai-bubble-meta">
          ${
            sectionCount > 0
              ? html`
                <span class="ai-meta-chip">
                  <ha-icon icon="mdi:database-outline" aria-hidden="true"></ha-icon>
                  <span>
                    ${(t.ai_sections_count || "{count} sources").replace(
                      "{count}",
                      String(sectionCount),
                    )}
                  </span>
                </span>
              `
              : nothing
          }
          ${
            camMeta
              ? html`
                <span class="ai-meta-chip ${camMeta.tone}">
                  <ha-icon icon=${camMeta.icon} aria-hidden="true"></ha-icon>
                  <span>${camMeta.label}</span>
                </span>
              `
              : nothing
          }
          ${
            userPhotoCount > 0
              ? html`
                <span class="ai-meta-chip is-ok">
                  <ha-icon icon="mdi:image-multiple-outline" aria-hidden="true"></ha-icon>
                  <span>
                    ${(t.ai_photo_badge || "+{count} photo(s)").replace(
                      "{count}",
                      String(userPhotoCount),
                    )}
                  </span>
                </span>
              `
              : nothing
          }
          ${
            !isTurnOne
              ? html`
                <span class="ai-meta-chip">
                  <ha-icon
                    icon=${msg.contextRefreshed ? "mdi:refresh" : "mdi:pin-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                  <span>
                    ${
                      msg.contextRefreshed
                        ? t.ai_context_refreshed_chip || "Live data refreshed"
                        : t.ai_context_frozen_chip || "Turn-1 telemetry"
                    }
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
    copied && (copiedMessageId === msg.id || (!copiedMessageId && idx === totalMessages - 1));
  const copyLabel = isThisCopied ? t.ai_copied || "Copied" : t.ai_copy_btn || "Copy analysis";
  const saveSingleLabel = t.ai_save_single_btn || "Save this answer";
  const hasMultipleTurns = totalMessages > 2;

  return html`
    <div class="ai-bubble is-assistant" data-ai-msg-role="assistant" data-ai-msg-id=${msg.id}>
      <div class="ai-result-head ai-bubble-head">
        <div class="ai-bubble-role">
          <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
          <span>${t.ai_assistant_label || "AI Grow Check"}</span>
          <span class="ai-gen-pill">${t.ai_generated_badge || "AI-generated"}</span>
        </div>
        <div class="ai-result-actions">
          ${
            hasMultipleTurns && callbacks.onOpenSavePanel
              ? html`
                <button
                  type="button"
                  class="ai-result-action-btn"
                  data-ai-save-msg=${msg.id}
                  title=${saveSingleLabel}
                  aria-label=${saveSingleLabel}
                  @click=${() => callbacks.onOpenSavePanel?.("latest", msg.id)}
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
            @click=${() => callbacks.onCopyAiResult(msg.id)}
          >
            <ha-icon
              icon=${isThisCopied ? "mdi:check" : "mdi:content-copy"}
              aria-hidden="true"
            ></ha-icon>
          </button>
        </div>
      </div>
      <div class="ai-md">${unsafeHTML(mdHtml)}</div>
    </div>
  `;
}

export function renderAiCheckTab({
  loc,
  activeCtx,
  live,
  aiState,
  activeSymptom,
  sourcesOpen,
  copied,
  copiedMessageId,
  callbacks,
}: AiCheckTabArgs): TemplateResult {
  const t = loc.ui;
  const readonlyBadge = t.ai_readonly_badge || "Read-Only";
  const readonlyTip =
    t.ai_readonly_tip ||
    "Read-only analysis — the AI never controls devices. Uploaded photos are auto-resized and deleted immediately after analysis.";

  if (!activeCtx?.ai_task_entity || !activeCtx.entities?.status || !aiState) {
    const tentLabel = activeCtx?.name || "Growbox";
    const setupHint = (
      t.ai_setup_hint ||
      "Configure an AI Task entity in KrautControl options to enable the read-only AI Grow Check for {tent}."
    ).replace("{tent}", tentLabel);
    return html`
      <div class="ai-empty-box">
        <div class="ai-empty-head">
          <span class="ai-empty-title">
            <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
            <span>${t.ai_title}</span>
          </span>
          <span class="ai-readonly-pill">
            <ha-icon icon="mdi:shield-lock-outline" aria-hidden="true"></ha-icon>
            <span>${readonlyBadge}</span>
          </span>
        </div>
        <div class="kc-empty-state ai-empty-body">
          <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
          <span>${setupHint}</span>
        </div>
      </div>
    `;
  }

  const available = resolveAvailableSections(activeCtx);
  const selected = resolveSelectedSections(available, aiState);
  const selectedSet = new Set(selected);
  const allSelected = selected.length === available.length;
  const chips = buildPromptChips(activeCtx, aiState, available, activeSymptom, t);
  const followupChips = buildFollowupChips(t);

  const sourcesSummary = allSelected
    ? (t.ai_sources_all || "Data: All ({total}/{total})").replace(
        /\{total\}/g,
        String(available.length),
      )
    : (t.ai_sources_btn || "Data: {selected}/{total}")
        .replace("{selected}", String(selected.length))
        .replace("{total}", String(available.length));

  const photoLimitReached = aiState.photos.length >= AI_MAX_PHOTOS;
  const hasFocusText = aiState.focus.length > 0;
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
          ${
            callbacks.onCancelAiRequest
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary ai-cancel-btn"
                  data-ai-cancel
                  @click=${() => callbacks.onCancelAiRequest?.()}
                >
                  <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                  <span>${t.ai_cancel_btn || "Cancel"}</span>
                </button>
              `
              : nothing
          }
        </div>
        <div class="kc-skeleton ai-loading-skel" aria-hidden="true">
          <div class="kc-skel-box" style="width: 44%; height: 15px;"></div>
          <div class="kc-skel-box" style="width: 100%; height: 13px;"></div>
          <div class="kc-skel-box" style="width: 88%; height: 13px;"></div>
          <div class="kc-skel-box" style="width: 68%; height: 13px;"></div>
        </div>
        <p class="ai-loading-hint">
          ${
            t.ai_running_hint ||
            "Evaluating telemetry and attached media — this may take a few seconds."
          }
        </p>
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
        ${
          callbacks.onDismissPhotoError
            ? html`
              <button
                type="button"
                class="kc-alert-dismiss"
                data-ai-dismiss-photo-error
                aria-label=${t.ai_close_btn || "Close"}
                @click=${() => callbacks.onDismissPhotoError?.()}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
            `
            : nothing
        }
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
            @click=${() => (hasThread ? callbacks.onSendFollowup?.() : callbacks.onRunAiCheck())}
          >
            <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
            <span>${t.ai_retry_btn || "Retry"}</span>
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
              ? (t.ai_turn_budget || "Turn {current} of {max}")
                  .replace("{current}", String(turnCount))
                  .replace("{max}", String(maxTurns))
              : chips.length > 0
                ? t.ai_prompts_label || "Quick prompts"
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
                  @click=${() => callbacks.onOpenSavePanel?.()}
                >
                  <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
                  <span>${t.ai_save_btn || "Save to journal"}</span>
                </button>
                <button
                  type="button"
                  class="kc-btn-secondary ai-hdr-btn"
                  data-ai-clear
                  ?disabled=${aiState.busy || aiState.saving}
                  @click=${() => callbacks.onClearAiResult()}
                >
                  <ha-icon icon="mdi:chat-plus-outline" aria-hidden="true"></ha-icon>
                  <span>${t.ai_new_chat_btn || "New chat"}</span>
                </button>
              `
              : nothing
          }
          <span class="ai-readonly-pill">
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
                      ? t.ai_saved_ok || "Saved to grow journal."
                      : formatLastSavedLabel(lastSavedInfo, t)
                  }
                </span>
              </span>
              ${
                journalPath && callbacks.onOpenJournalView
                  ? html`
                    <button
                      type="button"
                      class="ai-link-btn"
                      data-ai-open-journal
                      @click=${() => callbacks.onOpenJournalView?.(journalPath)}
                    >
                      <span>${t.ai_saved_open_journal || "Open journal"}</span>
                      <ha-icon icon="mdi:arrow-right" aria-hidden="true"></ha-icon>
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
            ${
              chips.length > 0
                ? html`
                  <div class="ai-chips-row">
                    ${chips.map((chip) => {
                      const pressed = aiState.focus.trim() === chip.text.trim();
                      return html`
                        <button
                          type="button"
                          class="ai-chip ${pressed ? "active" : ""} ${chip.isSymptom ? "is-symptom" : ""}"
                          aria-pressed=${pressed ? "true" : "false"}
                          data-ai-chip=${chip.id}
                          ?disabled=${aiState.busy}
                          @click=${() => callbacks.onSelectAiPrompt(chip.text)}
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
                callbacks.onRunAiCheck();
              }}
            >
              <div class="ai-textarea-wrap">
                <textarea
                  id="in-ai-focus"
                  class="kc-textarea ai-focus-input ${hasFocusText ? "has-clear" : ""}"
                  rows="2"
                  aria-label=${t.ai_focus_placeholder}
                  placeholder=${t.ai_focus_placeholder}
                  .value=${aiState.focus}
                  ?disabled=${aiState.busy}
                  @input=${(ev: Event) => {
                    const input = ev.target as HTMLTextAreaElement | null;
                    if (input) callbacks.onAiFocusInput(input.value);
                  }}
                  @keydown=${(ev: KeyboardEvent) => {
                    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
                      ev.preventDefault();
                      callbacks.onRunAiCheck();
                    }
                  }}
                ></textarea>
                ${
                  hasFocusText && !aiState.busy
                    ? html`
                      <button
                        type="button"
                        class="ai-focus-clear"
                        data-ai-clear-focus
                        title=${t.ai_focus_clear || "Clear focus"}
                        aria-label=${t.ai_focus_clear || "Clear focus"}
                        @click=${() => callbacks.onClearAiFocus()}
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
                    aria-controls="ai-sources-drawer"
                    aria-label=${t.ai_sources_title || "Context data sources"}
                    ?disabled=${aiState.busy}
                    @click=${() => callbacks.onToggleAiSourcesOpen()}
                  >
                    <ha-icon icon="mdi:database-outline" aria-hidden="true"></ha-icon>
                    <span class="ai-tool-label">${sourcesSummary}</span>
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
                        callbacks.onAddAiPhotos(input.files);
                        // Reset so re-picking the same file after removal still fires change.
                        input.value = "";
                      }
                    }}
                  />
                  <button
                    type="button"
                    class="kc-btn-secondary ai-tool-btn"
                    id="btn-ai-photo"
                    title=${t.ai_photo_btn_title || ""}
                    ?disabled=${photoLimitReached || aiState.busy}
                    @click=${(ev: Event) => {
                      const btn = ev.currentTarget as HTMLElement | null;
                      // Resolve via getRootNode() because #in-ai-photos lives inside Lit's Shadow DOM.
                      const root = btn?.getRootNode() as ShadowRoot | Document | null;
                      const fileInput = root?.getElementById(
                        "in-ai-photos",
                      ) as HTMLInputElement | null;
                      fileInput?.click();
                    }}
                  >
                    <ha-icon icon="mdi:image-plus-outline" aria-hidden="true"></ha-icon>
                    <span class="ai-tool-label">
                      ${t.ai_photo_btn || "Photo"}${
                        aiState.photos.length > 0
                          ? ` (${aiState.photos.length}/${AI_MAX_PHOTOS})`
                          : ""
                      }
                    </span>
                  </button>
                </div>
                ${
                  sourcesOpen
                    ? html`
                      <div
                        id="ai-sources-drawer"
                        class="ai-sources-drawer"
                        role="region"
                        aria-label=${t.ai_sources_title || "Context data sources"}
                        @keydown=${(ev: KeyboardEvent) => {
                          if (ev.key === "Escape") {
                            ev.preventDefault();
                            callbacks.onCloseAiSources();
                          }
                        }}
                      >
                        <div class="ai-sources-drawer-head">
                          <span class="ai-sources-drawer-title">
                            ${t.ai_sources_title || "Context data sources"}
                          </span>
                          <div class="ai-sources-drawer-actions">
                            ${
                              !allSelected
                                ? html`
                                  <button
                                    type="button"
                                    class="ai-sources-reset"
                                    data-ai-sources-reset
                                    @click=${() => callbacks.onResetAiSections()}
                                  >
                                    ${t.ai_sources_reset_all || "Select all"}
                                  </button>
                                `
                                : nothing
                            }
                            <button
                              type="button"
                              class="ai-sources-close"
                              aria-label=${t.ai_close_btn || "Close"}
                              @click=${() => callbacks.onCloseAiSources()}
                            >
                              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                            </button>
                          </div>
                        </div>
                        <div class="ai-sources-grid">
                          ${available.map((sec) => {
                            const label = t.ai_sources?.[sec] || sec;
                            return html`
                              <label class="ai-source-option">
                                <input
                                  type="checkbox"
                                  data-ai-section=${sec}
                                  .checked=${selectedSet.has(sec)}
                                  @change=${() => callbacks.onToggleAiSection(sec)}
                                />
                                <span>${label}</span>
                              </label>
                            `;
                          })}
                        </div>
                      </div>
                    `
                    : nothing
                }
                <button
                  type="submit"
                  class="kc-btn-tonal ai-run-btn"
                  id="btn-run-ai"
                  ?disabled=${aiState.busy}
                >
                  <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
                  <span>${aiState.busy ? t.ai_running : t.ai_run_btn}</span>
                </button>
              </div>
              ${
                (activeCtx.camera_count ?? 0) >= 2 && selectedSet.has("camera")
                  ? html`
                    <div class="ai-camera-scope-row" data-ai-camera-scope="true">
                      <span class="ai-camera-scope-label">
                        <ha-icon icon="mdi:camera-burst" aria-hidden="true"></ha-icon>
                        <span>${t.ai_camera_scope_label || "Camera view"}</span>
                      </span>
                      <div
                        class="kc-segmented ai-camera-scope-seg"
                        role="group"
                        aria-label=${t.ai_camera_scope_label || "Camera view"}
                      >
                        <button
                          type="button"
                          class="kc-seg-btn"
                          data-ai-cam-scope="primary"
                          aria-pressed=${aiState.cameraScope !== "all" ? "true" : "false"}
                          ?disabled=${aiState.busy}
                          @click=${() => callbacks.onSelectAiCameraScope?.("primary")}
                        >
                          ${t.ai_camera_scope_primary || "Primary camera"}
                        </button>
                        <button
                          type="button"
                          class="kc-seg-btn"
                          data-ai-cam-scope="all"
                          aria-pressed=${aiState.cameraScope === "all" ? "true" : "false"}
                          ?disabled=${aiState.busy}
                          @click=${() => callbacks.onSelectAiCameraScope?.("all")}
                        >
                          ${(t.ai_camera_scope_all || "All cameras ({count})").replace(
                            "{count}",
                            String(activeCtx.camera_count),
                          )}
                        </button>
                      </div>
                    </div>
                  `
                  : nothing
              }
              ${
                aiState.photos.length > 0
                  ? html`
                    <div class="ai-photo-area">
                      <div class="ai-photo-strip">
                        ${aiState.photos.map(
                          (photo) => html`
                            <div class="ai-photo-thumb" data-photo-id=${photo.id} title=${photo.name}>
                              <img src=${photo.previewUrl} alt=${photo.name} />
                              <button
                                type="button"
                                class="ai-photo-remove"
                                ?disabled=${aiState.busy}
                                aria-label=${t.ai_photo_remove || "Remove photo"}
                                @click=${() => callbacks.onRemoveAiPhoto(photo.id)}
                              >
                                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                              </button>
                            </div>
                          `,
                        )}
                      </div>
                      <div class="ai-photo-privacy">
                        <ha-icon icon="mdi:shield-check-outline" aria-hidden="true"></ha-icon>
                        <span>
                          ${t.ai_photo_ephemeral || "Photos are deleted right after analysis"}
                        </span>
                      </div>
                    </div>
                  `
                  : nothing
              }
              <p class="ai-privacy-note">
                <ha-icon icon="mdi:cloud-lock-outline" aria-hidden="true"></ha-icon>
                <span>
                  ${
                    t.ai_cloud_privacy_note ||
                    "Prompts are sent to your configured AI Task provider; chats stay in browser memory only unless saved."
                  }
                </span>
              </p>
            </form>
            ${photoErrorTpl}
            ${loadingTpl}
            ${errorTpl}
          `
          : html`
            <div class="ai-thread ai-result-box" data-ai-thread="true">
              ${aiState.messages.map((msg, idx) =>
                renderMessageBubble(
                  msg,
                  idx,
                  aiState.messages.length,
                  loc,
                  copied,
                  copiedMessageId,
                  callbacks,
                ),
              )}
            </div>

            ${renderSavePanel(activeCtx, live, aiState, t, callbacks)}
            ${loadingTpl}
            ${errorTpl}

            ${
              limitReached
                ? html`
                  <div class="ai-limit-banner" data-ai-limit-reached="true">
                    <span>
                      ${(
                        t.ai_turn_limit_reached ||
                          "Conversation limit reached ({max} turns). Start a new chat to ask more."
                      ).replace("{max}", String(maxTurns))}
                    </span>
                    <button
                      type="button"
                      class="kc-btn-tonal"
                      data-ai-new-chat-limit
                      ?disabled=${aiState.busy || aiState.saving}
                      @click=${() => callbacks.onClearAiResult()}
                    >
                      <ha-icon icon="mdi:chat-plus-outline" aria-hidden="true"></ha-icon>
                      <span>${t.ai_new_chat_btn || "New chat"}</span>
                    </button>
                  </div>
                `
                : html`
                  <form
                    class="ai-followup-composer"
                    data-ai-followup-form="true"
                    @submit=${(ev: Event) => {
                      ev.preventDefault();
                      callbacks.onSendFollowup?.();
                    }}
                  >
                    ${
                      followupChips.length > 0
                        ? html`
                          <div class="ai-chips-row ai-followup-chips">
                            ${followupChips.map(
                              (chip) => html`
                                <button
                                  type="button"
                                  class="ai-chip"
                                  data-ai-followup-chip=${chip.id}
                                  ?disabled=${aiState.busy || aiState.saving}
                                  @click=${() => callbacks.onSendFollowup?.(chip.text)}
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
                        aria-label=${t.ai_followup_placeholder || "Ask a follow-up question…"}
                        placeholder=${t.ai_followup_placeholder || "Ask a follow-up question…"}
                        .value=${aiState.followupText}
                        ?disabled=${aiState.busy || aiState.saving}
                        @input=${(ev: Event) => {
                          const input = ev.target as HTMLTextAreaElement | null;
                          if (input) callbacks.onFollowupInput?.(input.value);
                        }}
                        @keydown=${(ev: KeyboardEvent) => {
                          if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
                            ev.preventDefault();
                            callbacks.onSendFollowup?.();
                          }
                        }}
                      ></textarea>
                      <button
                        type="submit"
                        class="kc-btn-tonal ai-followup-send"
                        data-ai-followup-send
                        ?disabled=${aiState.busy || aiState.saving || !aiState.followupText.trim()}
                      >
                        <ha-icon icon="mdi:send" aria-hidden="true"></ha-icon>
                        <span>${t.ai_followup_send_btn || "Ask follow-up"}</span>
                      </button>
                    </div>
                    <div class="ai-followup-foot">
                      <label class="ai-refresh-toggle" title=${t.ai_refresh_context_hint || ""}>
                        <input
                          type="checkbox"
                          data-ai-refresh-context
                          .checked=${aiState.refreshContext}
                          ?disabled=${aiState.busy || aiState.saving}
                          @change=${(ev: Event) => {
                            const input = ev.target as HTMLInputElement | null;
                            if (input) callbacks.onToggleRefreshContext?.(input.checked);
                          }}
                        />
                        <span>${t.ai_refresh_context_label || "Refresh live data"}</span>
                      </label>
                      <span class="ai-privacy-note">
                        <ha-icon icon="mdi:cloud-lock-outline" aria-hidden="true"></ha-icon>
                        <span>
                          ${
                            t.ai_cloud_privacy_note ||
                            "Prompts are sent to your configured AI Task provider; chats stay in browser memory only unless saved."
                          }
                        </span>
                      </span>
                    </div>
                  </form>
                `
            }
          `
      }
    </div>
  `;
}
