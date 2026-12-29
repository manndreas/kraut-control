/**
 * Lit template renderer for the standalone Field Guide AI Grow Check tab:
 * - Turn-1 prompt composer with quick prompts, data-source drawer, multi-camera scope,
 *   and ephemeral photo upload drafts
 * - Stateless multi-turn conversation thread (echoed user prompt bubble + AI Markdown
 *   bubbles, turn budget, cancelable in-flight request, quick follow-ups, refresh toggle)
 * - Explicit Save-to-Journal disclosure with cancelable save, dark-period-guarded camera
 *   snapshot, and explicit opt-in for keeping uploaded photos
 */

import { html, nothing, type TemplateResult } from "lit";
import { live as liveValue } from "lit/directives/live.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { renderSafeMarkdownHtml } from "../../../markdown.ts";
import { formatDashSep, formatDateTime } from "../../../shared/format.ts";
import type { TentContext } from "../../../types.ts";
import { escapeAttrValue } from "../../shared.ts";
import type { CameraSkippedReason, FieldGuideAiController } from "../ai_controller.ts";
import {
  AI_MAX_PHOTOS,
  AI_MAX_TURNS,
  buildSymptomPromptText,
  resolveAvailableAiSections,
} from "../constants.ts";
import { canCaptureAiSnapshotNow } from "../live.ts";
import type {
  AiChatMessage,
  AiPhotoDraft,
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
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly isSymptom?: boolean;
}

interface FormattedTime {
  readonly label: string;
  readonly iso: string;
}

// Reject ASCII/C1 control characters (including NUL, CR, LF) in nav paths and preview URLs.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly block control characters in URLs/paths
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;
const UNSAFE_PATH_CHAR_RE = /[\s\\<>"'`]/;
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:jpeg|jpg|png|webp|gif|avif)(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*;base64,[a-z0-9+/=]+$/i;
const SAFE_BLOB_URL_RE = /^blob:[^\s\\<>"'`]+$/i;

const FOLLOWUP_DEFS = [
  ["first_check", "first_check_label", "first_check_text"],
  ["prioritize", "prioritize_label", "prioritize_text"],
  ["simplify", "simplify_label", "simplify_text"],
  ["risks", "risks_label", "risks_text"],
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readOwn(obj: unknown, key: string): unknown {
  return isPlainRecord(obj) && Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readOwnString(obj: unknown, key: string): string {
  return cleanText(readOwn(obj, key));
}

function uiText(
  ui: FieldGuideUiStrings | undefined,
  key: keyof FieldGuideUiStrings,
  fallback: string,
): string {
  return readOwnString(ui, key) || fallback;
}

function formatTemplate(
  template: string,
  params: Readonly<Record<string, string | number>>,
): string {
  // Single-pass callback replacer prevents String.replace `$` pattern expansion and cross-token substitution.
  return template.replace(/\{([^{}]+)\}/g, (match, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : match,
  );
}

function toNonNegInt(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  // Adding +0 normalizes -0 to +0.
  return Math.trunc(value) + 0;
}

function toPositiveInt(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return fallback;
  }
  return Math.trunc(value) + 0;
}

function normalizeCameraSkippedReason(raw: unknown): CameraSkippedReason | null {
  const cleaned = cleanText(raw).toLowerCase();
  if (
    cleaned === "disabled" ||
    cleaned === "no_camera" ||
    cleaned === "dark_period_guard" ||
    cleaned === "camera_unavailable"
  ) {
    return cleaned;
  }
  return null;
}

function resolveSafeNavPath(raw: unknown): string | null {
  if (typeof raw !== "string" || CONTROL_CHAR_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    UNSAFE_PATH_CHAR_RE.test(trimmed) ||
    URI_SCHEME_RE.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function resolveSafePreviewUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || CONTROL_CHAR_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (SAFE_RASTER_DATA_URL_RE.test(trimmed) || SAFE_BLOB_URL_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function onEnterSubmit(submit: () => void): (ev: KeyboardEvent) => void {
  return (ev: KeyboardEvent) => {
    if (
      ev.defaultPrevented ||
      ev.key !== "Enter" ||
      ev.shiftKey ||
      ev.altKey ||
      ev.ctrlKey ||
      ev.metaKey
    ) {
      return;
    }
    // Guard both standard IME composition and Safari's out-of-order confirming Enter keydown (WebKit bug 165004).
    if (ev.isComposing || ev.keyCode === 229) {
      return;
    }
    ev.preventDefault();
    submit();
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
  if (!Array.isArray(ai.selectedSections)) {
    return [...available];
  }
  const picked = new Set(ai.selectedSections);
  return available.filter((sec) => picked.has(sec));
}

function buildPromptChips(
  ctx: TentContext,
  photoCount: number,
  available: readonly string[],
  symptom: TriageSymptom | null,
  t: FieldGuideUiStrings | undefined,
): PromptChip[] {
  const p = readOwn(t, "ai_prompts");
  if (!isPlainRecord(p)) return [];
  const chips: PromptChip[] = [];

  const pushPair = (id: string, labelKey: string, textKey: string): void => {
    const label = readOwnString(p, labelKey);
    const text = readOwnString(p, textKey);
    if (label && text) {
      chips.push({ id, label, text });
    }
  };

  pushPair("overall", "overall_label", "overall_text");
  pushPair("climate", "climate_label", "climate_text");
  if (available.includes("camera") || photoCount > 0) {
    pushPair("leaf_photo", "leaf_photo_label", "leaf_photo_text");
  }
  if (ctx.phase === "drying" || ctx.phase === "curing") {
    pushPair("drying", "drying_label", "drying_text");
  } else {
    pushPair("phase", "phase_label", "phase_text");
  }
  if (available.includes("energy")) {
    pushPair("energy", "energy_label", "energy_text");
  }

  const symptomLabelTpl = readOwnString(p, "symptom_label");
  const symptomTextTpl = readOwnString(p, "symptom_text");
  const cause = symptom ? cleanText(symptom.cause) : "";
  if (symptom && symptomLabelTpl && symptomTextTpl && cause) {
    const symptomId = cleanText(symptom.id) || "active";
    chips.push({
      id: `symptom_${symptomId}`,
      label: formatTemplate(symptomLabelTpl, { cause }),
      text: buildSymptomPromptText(symptom, t),
      isSymptom: true,
    });
  }
  return chips;
}

function buildFollowupChips(t: FieldGuideUiStrings | undefined): PromptChip[] {
  const f = readOwn(t, "ai_followups");
  if (!isPlainRecord(f)) return [];
  const chips: PromptChip[] = [];
  for (const [id, labelKey, textKey] of FOLLOWUP_DEFS) {
    const label = readOwnString(f, labelKey);
    const text = readOwnString(f, textKey);
    if (label && text) {
      chips.push({ id, label, text });
    }
  }
  return chips;
}

function formatShortTime(iso: unknown, numberLocale: string | undefined): FormattedTime | null {
  const raw = cleanText(iso);
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return {
    iso: raw,
    label: formatDateTime(
      ms,
      { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
      numberLocale,
    ),
  };
}

function formatLastSavedLabel(
  info: Readonly<Record<string, unknown>>,
  t: FieldGuideUiStrings | undefined,
): string {
  const ms = Date.parse(readOwnString(info, "timestamp_utc"));
  const diffDays = Number.isFinite(ms)
    ? Math.max(0, Math.floor((Date.now() - ms) / 86_400_000))
    : 0;
  const runDay = toNonNegInt(readOwn(info, "run_day"), -1);
  const dayStr = runDay >= 0 ? String(runDay) : "—";
  if (diffDays === 0) {
    return formatTemplate(
      uiText(t, "ai_last_saved_today", "Last saved analysis: today (Day {day})"),
      { day: dayStr },
    );
  }
  return formatTemplate(
    uiText(t, "ai_last_saved_days", "Last saved analysis: {days}d ago (Day {day})"),
    { days: diffDays, day: dayStr },
  );
}

function resolveCameraMeta(
  msg: {
    cameraAttached?: boolean;
    cameraCountAttached?: number;
    cameraSkippedReason?: CameraSkippedReason | string | null;
  },
  t: FieldGuideUiStrings | undefined,
): { label: string; icon: string; tone: string } {
  if (msg.cameraAttached === true) {
    const camAttachedCount = toNonNegInt(msg.cameraCountAttached, 0);
    const label =
      camAttachedCount >= 2
        ? formatTemplate(uiText(t, "ai_cam_yes_multi", "{count} lights-on photos attached"), {
            count: camAttachedCount,
          })
        : uiText(t, "ai_cam_yes", "Lights-on photo attached");
    return { label, icon: "mdi:camera-outline", tone: "is-ok" };
  }
  const skippedReason = normalizeCameraSkippedReason(msg.cameraSkippedReason);
  switch (skippedReason) {
    case "dark_period_guard":
      return {
        label: uiText(t, "ai_cam_dark", "Dark period — photo skipped"),
        icon: "mdi:weather-night",
        tone: "is-night",
      };
    case "disabled":
      return {
        label: uiText(t, "ai_cam_disabled", "Tent camera excluded"),
        icon: "mdi:camera-off-outline",
        tone: "",
      };
    case "camera_unavailable":
      return {
        label: uiText(t, "ai_cam_unavailable", "Tent camera unavailable — skipped"),
        icon: "mdi:camera-off-outline",
        tone: "",
      };
    case "no_camera":
    case null:
      return {
        label: uiText(t, "ai_cam_no", "Telemetry only (no camera)"),
        icon: "mdi:camera-off-outline",
        tone: "",
      };
  }
}

function closeSavePanelAndRestoreFocus(
  ctx: TentContext,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): void {
  const targetId = cleanText(aiCtrl.stateFor(ctx).saveTargetMessageId);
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

function renderEmptySetupState(
  activeCtx: TentContext | null,
  t: FieldGuideUiStrings | undefined,
  actions: AiCheckTabActions,
): TemplateResult {
  const tentLabel = cleanText(activeCtx?.name) || "Growbox";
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

function renderSavePanel(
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
  const singleScopeLabel = cleanText(ai.saveTargetMessageId)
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

function renderUserBubble(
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

function renderAssistantBubble(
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
          const photoName = cleanText(photo.name) || "photo";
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

function renderInitialComposer(args: {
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

function renderFollowupComposer(args: {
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

function renderLoadingBox(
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

function renderPhotoErrorAlert(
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

function renderErrorBox(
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

function renderLastSavedBar(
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
    !cleanText(activeCtx.ai_task_entity) ||
    !cleanText(activeCtx.entities?.status)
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
