/**
 * Lit template renderer for the standalone Field Guide AI Grow Check tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import type {
  AiCameraScope,
  FieldGuideLocale,
  FieldGuideUiStrings,
  TentAiState,
  TentContext,
  TriageSymptom,
} from "../../../types.ts";
import { AI_MAX_PHOTOS, buildSymptomPromptText } from "../constants.ts";

export { AI_CHECK_TAB_STYLES as TAB_STYLES } from "./styles_ai_check.ts";

import { renderSafeMarkdownHtml } from "../markdown.ts";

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
  onRunAiCheck: () => void;
  onCopyAiResult: () => void;
  onClearAiResult: () => void;
}

export interface AiCheckTabArgs {
  loc: FieldGuideLocale;
  activeCtx: TentContext | null;
  aiState: TentAiState | null;
  activeSymptom: TriageSymptom | null;
  sourcesOpen: boolean;
  copied: boolean;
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

export function renderAiCheckTab({
  loc,
  activeCtx,
  aiState,
  activeSymptom,
  sourcesOpen,
  copied,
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

  let resultTpl: TemplateResult | typeof nothing = nothing;
  if (aiState.busy) {
    resultTpl = html`
      <div
        class="ai-result-box ai-loading-box"
        role="status"
        aria-busy="true"
        aria-live="polite"
      >
        <div class="ai-loading-head">
          <ha-icon class="ai-loading-icon" icon="mdi:creation" aria-hidden="true"></ha-icon>
          <span>${t.ai_running}</span>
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
    `;
  } else if (aiState.error) {
    resultTpl = html`
      <div class="kc-error-box ai-error-box" role="alert">
        <span class="kc-error-msg">
          <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
          <span>${t.ai_error} ${aiState.error}</span>
        </span>
        <button
          type="button"
          class="kc-retry-btn"
          data-ai-retry
          @click=${() => callbacks.onRunAiCheck()}
        >
          <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
          <span>${t.ai_retry_btn || "Retry"}</span>
        </button>
      </div>
    `;
  } else if (aiState.result) {
    const camAttached = Boolean(aiState.result.camera_attached);
    const camAttachedCount = Number(aiState.result.camera_count_attached || 0);
    const camDark = !camAttached && aiState.result.camera_skipped_reason === "dark_period_guard";
    const camDisabled = !camAttached && aiState.result.camera_skipped_reason === "disabled";
    const camUnavailable =
      !camAttached && aiState.result.camera_skipped_reason === "camera_unavailable";
    const camLabel = camAttached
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
    const camIcon = camAttached
      ? "mdi:camera-outline"
      : camDark
        ? "mdi:weather-night"
        : "mdi:camera-off-outline";
    const camTone = camAttached ? "is-ok" : camDark ? "is-night" : "";
    const userPhotoCount = Number(aiState.result.user_photos_attached || 0);
    const analysisText = aiState.result.analysis || "";
    const mdHtml = renderSafeMarkdownHtml(analysisText);
    const copyLabel = copied ? t.ai_copied || "Copied" : t.ai_copy_btn || "Copy analysis";
    const clearLabel = t.ai_clear_result || "Clear result";
    resultTpl = html`
      <div class="ai-result-box">
        <div class="ai-result-head">
          <div class="ai-result-meta">
            <span class="ai-meta-chip ${camTone}">
              <ha-icon icon=${camIcon} aria-hidden="true"></ha-icon>
              <span>${camLabel}</span>
            </span>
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
          </div>
          <div class="ai-result-actions">
            <button
              type="button"
              class="ai-result-action-btn ${copied ? "is-copied" : ""}"
              data-ai-copy
              ?disabled=${!analysisText.trim()}
              title=${copyLabel}
              aria-label=${copyLabel}
              @click=${() => callbacks.onCopyAiResult()}
            >
              <ha-icon
                icon=${copied ? "mdi:check" : "mdi:content-copy"}
                aria-hidden="true"
              ></ha-icon>
            </button>
            <button
              type="button"
              class="ai-result-action-btn"
              data-ai-clear
              title=${clearLabel}
              aria-label=${clearLabel}
              @click=${() => callbacks.onClearAiResult()}
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          </div>
        </div>
        <div class="ai-md">${unsafeHTML(mdHtml)}</div>
      </div>
    `;
  }

  return html`
    <div class="ai-workspace">
      <div class="ai-context-bar">
        <span class="ai-context-label">
          ${chips.length > 0 ? t.ai_prompts_label || "Quick prompts" : t.ai_title}
        </span>
        <span class="ai-readonly-pill">
          <ha-icon icon="mdi:shield-lock-outline" aria-hidden="true"></ha-icon>
          <span>${readonlyBadge}</span>
          <kc-tooltip .label=${readonlyBadge} .text=${readonlyTip}></kc-tooltip>
        </span>
      </div>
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
                const fileInput = root?.getElementById("in-ai-photos") as HTMLInputElement | null;
                fileInput?.click();
              }}
            >
              <ha-icon icon="mdi:image-plus-outline" aria-hidden="true"></ha-icon>
              <span class="ai-tool-label">
                ${t.ai_photo_btn || "Photo"}${
                  aiState.photos.length > 0 ? ` (${aiState.photos.length}/${AI_MAX_PHOTOS})` : ""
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
                        aria-label=${t.ai_clear_result || "Close"}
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
      </form>
      ${resultTpl}
    </div>
  `;
}
