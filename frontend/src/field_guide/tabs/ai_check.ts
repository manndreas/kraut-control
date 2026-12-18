/**
 * Lit template renderer for the standalone Field Guide AI Grow Check tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  TentAiState,
  TentContext,
  TriageSymptom,
} from "../../types.ts";
import { AI_MAX_PHOTOS } from "../image_resize.ts";
import { renderSafeMarkdownHtml } from "../markdown.ts";

const DEFAULT_AI_SECTIONS = ["live_climate", "statistics", "hardware"] as const;

export interface AiCheckTabCallbacks {
  onAiFocusInput: (value: string) => void;
  onSelectAiPrompt: (promptText: string) => void;
  onToggleAiSection: (sectionKey: string) => void;
  onAddAiPhotos: (files: FileList | File[]) => void;
  onRemoveAiPhoto: (photoId: string) => void;
  onRunAiCheck: () => void;
}

export interface AiCheckTabArgs {
  loc: FieldGuideLocale;
  activeCtx: TentContext | null;
  aiState: TentAiState | null;
  activeSymptom: TriageSymptom | null;
  callbacks: AiCheckTabCallbacks;
}

interface PromptChip {
  id: string;
  label: string;
  text: string;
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

export function buildSymptomPromptText(symptom: TriageSymptom, t: FieldGuideUiStrings): string {
  const tpl = t.ai_prompts?.symptom_text;
  if (tpl) {
    return tpl.replace("{cause}", symptom.cause).replace("{symptom}", symptom.label);
  }
  return `${symptom.cause} (${symptom.label})`;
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
    });
  }
  return chips;
}

export function renderAiCheckTab({
  loc,
  activeCtx,
  aiState,
  activeSymptom,
  callbacks,
}: AiCheckTabArgs): TemplateResult {
  const t = loc.ui;
  if (!activeCtx?.ai_task_entity || !activeCtx.entities?.status || !aiState) {
    const tentLabel = activeCtx?.name || "Growbox";
    const setupHint = (
      t.ai_setup_hint ||
      "Configure an AI Task entity in KrautControl options to enable the read-only AI Grow Check for {tent}."
    ).replace("{tent}", tentLabel);
    return html`
      <div class="section-block">
        <div class="panel-card ai-panel">
          <div class="ai-panel-head">
            <div class="panel-title" style="margin-bottom: 0;">✨ ${t.ai_title}</div>
            <span class="badge badge-soft">${t.ai_readonly_badge || "Read-Only"}</span>
          </div>
          <p class="result-text">${setupHint}</p>
        </div>
      </div>
    `;
  }

  const available = resolveAvailableSections(activeCtx);
  const selected = resolveSelectedSections(available, aiState);
  const selectedSet = new Set(selected);
  const chips = buildPromptChips(activeCtx, aiState, available, activeSymptom, t);

  const sourcesSummary =
    selected.length === available.length
      ? (t.ai_sources_all || "Data: All ({total}/{total})").replace(
          /\{total\}/g,
          String(available.length),
        )
      : (t.ai_sources_btn || "Data: {selected}/{total}")
          .replace("{selected}", String(selected.length))
          .replace("{total}", String(available.length));

  const photoLimitReached = aiState.photos.length >= AI_MAX_PHOTOS;

  let resultTpl: TemplateResult | typeof nothing = nothing;
  if (aiState.error) {
    resultTpl = html`
      <p class="hint" role="alert" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${t.ai_error} ${aiState.error}
      </p>
    `;
  } else if (aiState.result) {
    const camLabel = aiState.result.camera_attached
      ? t.ai_cam_yes
      : aiState.result.camera_skipped_reason === "dark_period_guard"
        ? t.ai_cam_dark
        : aiState.result.camera_skipped_reason === "disabled"
          ? t.ai_cam_disabled || t.ai_cam_no
          : t.ai_cam_no;
    const userPhotoCount = Number(aiState.result.user_photos_attached || 0);
    const mdHtml = renderSafeMarkdownHtml(aiState.result.analysis || "");
    resultTpl = html`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${activeCtx.name}</span>
          <span class="badge ${aiState.result.camera_attached ? "badge-ok" : "badge-soft"}">
            ${camLabel}
          </span>
          ${
            userPhotoCount > 0
              ? html`
                <span class="badge badge-ok">
                  📷
                  ${(t.ai_photo_badge || "+{count} photo(s)").replace(
                    "{count}",
                    String(userPhotoCount),
                  )}
                </span>
              `
              : nothing
          }
        </div>
        <div class="ai-md">${unsafeHTML(mdHtml)}</div>
      </div>
    `;
  }

  return html`
    <div class="section-block">
      <div class="panel-card ai-panel">
        <div class="ai-panel-head">
          <div class="panel-title" style="margin-bottom: 0;">
            ✨ ${t.ai_title} · ${activeCtx.name}
          </div>
          <span class="badge badge-soft">${t.ai_readonly_badge || "Read-Only"}</span>
        </div>
        ${
          chips.length > 0
            ? html`
              <div class="ai-chips-row">
                ${chips.map(
                  (chip) => html`
                    <button
                      type="button"
                      class="ai-chip ${aiState.focus.trim() === chip.text.trim() ? "active" : ""}"
                      aria-pressed=${aiState.focus.trim() === chip.text.trim() ? "true" : "false"}
                      data-ai-chip=${chip.id}
                      @click=${() => callbacks.onSelectAiPrompt(chip.text)}
                    >
                      ${chip.label}
                    </button>
                  `,
                )}
              </div>
            `
            : nothing
        }
        <form
          class="ai-input-row"
          id="form-ai-check"
          @submit=${(ev: Event) => {
            ev.preventDefault();
            callbacks.onRunAiCheck();
          }}
        >
          <input
            id="in-ai-focus"
            class="search-input"
            style="margin-bottom: 0; flex: 1;"
            type="text"
            aria-label=${t.ai_focus_placeholder}
            placeholder=${t.ai_focus_placeholder}
            .value=${aiState.focus}
            @input=${(ev: Event) => {
              const input = ev.target as HTMLInputElement | null;
              if (input) callbacks.onAiFocusInput(input.value);
            }}
          />
          <button
            type="submit"
            class="pill active"
            id="btn-run-ai"
            ?disabled=${aiState.busy}
          >
            ${aiState.busy ? t.ai_running : t.ai_run_btn}
          </button>
        </form>
        <div class="ai-toolbar-row">
          <details
            class="ai-sources-dropdown"
            id="ai-sources-dropdown"
            @keydown=${(ev: KeyboardEvent) => {
              if (ev.key === "Escape") {
                const det = ev.currentTarget as HTMLDetailsElement | null;
                if (det?.open) {
                  ev.preventDefault();
                  det.open = false;
                  const summary = det.querySelector("summary");
                  if (summary instanceof HTMLElement) summary.focus();
                }
              }
            }}
          >
            <summary
              class="ai-tool-btn"
              aria-label=${t.ai_sources_title || "Context data sources"}
            >
              <span>${sourcesSummary}</span>
              <span aria-hidden="true">▾</span>
            </summary>
            <div class="ai-sources-menu">
              <div class="ai-sources-menu-title">
                ${t.ai_sources_title || "Context data sources"}
              </div>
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
          </details>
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
            class="ai-tool-btn"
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
            📷 ${t.ai_photo_btn || "Photo"}${
              aiState.photos.length > 0 ? ` (${aiState.photos.length}/${AI_MAX_PHOTOS})` : ""
            }
          </button>
        </div>
        ${
          aiState.photos.length > 0
            ? html`
              <div class="ai-photo-strip">
                ${aiState.photos.map(
                  (photo) => html`
                    <div class="ai-photo-thumb" data-photo-id=${photo.id}>
                      <img src=${photo.previewUrl} alt=${photo.name} />
                      <button
                        type="button"
                        class="ai-photo-remove"
                        ?disabled=${aiState.busy}
                        aria-label=${t.ai_photo_remove || "Remove photo"}
                        @click=${() => callbacks.onRemoveAiPhoto(photo.id)}
                      >
                        ×
                      </button>
                    </div>
                  `,
                )}
              </div>
            `
            : nothing
        }
        ${resultTpl}
      </div>
    </div>
  `;
}
