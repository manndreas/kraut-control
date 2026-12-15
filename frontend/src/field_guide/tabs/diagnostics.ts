/**
 * Lit template renderer for the Field Guide Diagnostics tab + AI Grow Check 2.0.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";

import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  LiveTentReading,
  TentAiState,
  TentContext,
  TriageSymptom,
} from "../../types.ts";
import { AI_MAX_PHOTOS } from "../image_resize.ts";
import { renderDiagLiveTemplate } from "../live.ts";
import { renderSafeMarkdownHtml } from "../markdown.ts";
import { renderSymptomSvg, renderZoneSilhouetteSvg } from "../svgs.ts";

const DEFAULT_AI_SECTIONS = ["live_climate", "statistics", "hardware"] as const;

export interface DiagnosticsTabCallbacks {
  onSelectZone: (zoneId: string, firstSymptomId: string) => void;
  onSelectSymptom: (symptomId: string) => void;
  onAiFocusInput: (value: string) => void;
  onSelectAiPrompt: (promptText: string) => void;
  onToggleAiSection: (sectionKey: string) => void;
  onAddAiPhotos: (files: FileList | File[]) => void;
  onRemoveAiPhoto: (photoId: string) => void;
  onRunAiCheck: () => void;
}

export interface DiagnosticsTabArgs {
  loc: FieldGuideLocale;
  zoneId: string;
  symptomId: string;
  docsUrl: (file: string) => string;
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  aiState: TentAiState | null;
  callbacks: DiagnosticsTabCallbacks;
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

function resolveSelectedSections(
  available: readonly string[],
  ai: TentAiState,
): string[] {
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
  symptom: TriageSymptom,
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
  if (p.symptom_label && p.symptom_text && symptom.cause) {
    chips.push({
      id: `symptom_${symptom.id}`,
      label: p.symptom_label.replace("{cause}", symptom.cause),
      text: p.symptom_text
        .replace("{cause}", symptom.cause)
        .replace("{symptom}", symptom.label),
    });
  }
  return chips;
}

function renderAiCheckSection(
  ctx: TentContext | null,
  ai: TentAiState | null,
  symptom: TriageSymptom,
  t: FieldGuideUiStrings,
  callbacks: DiagnosticsTabCallbacks,
): TemplateResult | typeof nothing {
  if (!ctx || !ctx.ai_task_entity || !ctx.entities?.status || !ai) {
    return nothing;
  }

  const available = resolveAvailableSections(ctx);
  const selected = resolveSelectedSections(available, ai);
  const selectedSet = new Set(selected);
  const chips = buildPromptChips(ctx, ai, available, symptom, t);

  const sourcesSummary =
    selected.length === available.length
      ? (t.ai_sources_all || "Data: All ({total}/{total})").replace(
          /\{total\}/g,
          String(available.length),
        )
      : (t.ai_sources_btn || "Data: {selected}/{total}")
          .replace("{selected}", String(selected.length))
          .replace("{total}", String(available.length));

  const photoLimitReached = ai.photos.length >= AI_MAX_PHOTOS;

  let resultTpl: TemplateResult | typeof nothing = nothing;
  if (ai.error) {
    resultTpl = html`
      <p class="hint" role="alert" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${t.ai_error} ${ai.error}
      </p>
    `;
  } else if (ai.result) {
    const camLabel = ai.result.camera_attached
      ? t.ai_cam_yes
      : ai.result.camera_skipped_reason === "dark_period_guard"
        ? t.ai_cam_dark
        : ai.result.camera_skipped_reason === "disabled"
          ? t.ai_cam_disabled || t.ai_cam_no
          : t.ai_cam_no;
    const userPhotoCount = Number(ai.result.user_photos_attached || 0);
    const mdHtml = renderSafeMarkdownHtml(ai.result.analysis || "");
    resultTpl = html`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${ctx.name}</span>
          <span class="badge ${ai.result.camera_attached ? "badge-ok" : "badge-soft"}">
            ${camLabel}
          </span>
          ${userPhotoCount > 0
            ? html`
                <span class="badge badge-ok">
                  📷
                  ${(t.ai_photo_badge || "+{count} photo(s)").replace(
                    "{count}",
                    String(userPhotoCount),
                  )}
                </span>
              `
            : nothing}
        </div>
        <div class="ai-md">${unsafeHTML(mdHtml)}</div>
      </div>
    `;
  }

  return html`
    <div class="panel-card ai-panel" style="margin-top: 12px;">
      <div class="ai-panel-head">
        <div class="panel-title" style="margin-bottom: 0;">
          ✨ ${t.ai_title} · ${ctx.name}
        </div>
        <span class="badge badge-soft">${t.ai_readonly_badge || "Read-Only"}</span>
      </div>
      ${chips.length > 0
        ? html`
            <div class="ai-chips-row">
              ${chips.map(
                (chip) => html`
                  <button
                    type="button"
                    class="ai-chip ${ai.focus.trim() === chip.text.trim() ? "active" : ""}"
                    data-ai-chip=${chip.id}
                    @click=${() => callbacks.onSelectAiPrompt(chip.text)}
                  >
                    ${chip.label}
                  </button>
                `,
              )}
            </div>
          `
        : nothing}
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
          .value=${ai.focus}
          @input=${(ev: Event) => {
            const input = ev.target as HTMLInputElement | null;
            if (input) callbacks.onAiFocusInput(input.value);
          }}
        />
        <button
          type="submit"
          class="pill active"
          id="btn-run-ai"
          ?disabled=${ai.busy}
        >
          ${ai.busy ? t.ai_running : t.ai_run_btn}
        </button>
      </form>
      <div class="ai-toolbar-row">
        <details class="ai-sources-dropdown" id="ai-sources-dropdown">
          <summary class="ai-tool-btn" aria-label=${t.ai_sources_title || "Context data sources"}>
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
              input.value = "";
            }
          }}
        />
        <button
          type="button"
          class="ai-tool-btn"
          id="btn-ai-photo"
          title=${t.ai_photo_btn_title || ""}
          ?disabled=${photoLimitReached || ai.busy}
          @click=${(ev: Event) => {
            const btn = ev.currentTarget as HTMLElement | null;
            const root = btn?.getRootNode() as ShadowRoot | Document | null;
            const fileInput = root?.getElementById("in-ai-photos") as HTMLInputElement | null;
            fileInput?.click();
          }}
        >
          📷 ${t.ai_photo_btn || "Photo"}${ai.photos.length > 0
            ? ` (${ai.photos.length}/${AI_MAX_PHOTOS})`
            : ""}
        </button>
      </div>
      ${ai.photos.length > 0
        ? html`
            <div class="ai-photo-strip">
              ${ai.photos.map(
                (photo) => html`
                  <div class="ai-photo-thumb" data-photo-id=${photo.id}>
                    <img src=${photo.previewUrl} alt=${photo.name} />
                    <button
                      type="button"
                      class="ai-photo-remove"
                      ?disabled=${ai.busy}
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
        : nothing}
      ${resultTpl}
    </div>
  `;
}

export function renderDiagnosticsTab({
  loc,
  zoneId,
  symptomId,
  docsUrl,
  activeCtx,
  live,
  aiState,
  callbacks,
}: DiagnosticsTabArgs): {
  template: TemplateResult | typeof nothing;
  zoneId: string;
  symptomId: string;
} {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
  const zone = zones.find((z) => z.id === zoneId) || zones[0];
  if (!zone) {
    return { template: nothing, zoneId, symptomId };
  }
  const symptoms = Array.isArray(zone.symptoms) ? zone.symptoms : [];
  const symptom = symptoms.find((s) => s.id === symptomId) || symptoms[0];
  if (!symptom) {
    return { template: nothing, zoneId: zone.id, symptomId: "" };
  }

  const template = html`
    <div class="section-block">
      <div class="step-label">${t.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${unsafeSVG(renderZoneSilhouetteSvg(zone.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${zones.map(
            (z) => html`
              <button
                type="button"
                class="pill ${z.id === zone.id ? "active" : ""}"
                aria-pressed=${z.id === zone.id ? "true" : "false"}
                data-zone=${z.id}
                @click=${() => callbacks.onSelectZone(z.id, z.symptoms[0]?.id ?? "")}
              >
                ${z.label}
              </button>
            `,
          )}
        </div>
      </div>
      <div class="step-label">${t.diag_step2}</div>
      <div class="pill-row">
        ${symptoms.map(
          (s) => html`
            <button
              type="button"
              class="pill pill-sub ${s.id === symptom.id ? "active" : ""}"
              aria-pressed=${s.id === symptom.id ? "true" : "false"}
              data-symptom=${s.id}
              @click=${() => callbacks.onSelectSymptom(s.id)}
            >
              ${s.label}
            </button>
          `,
        )}
      </div>
      <div class="result-box">
        <div class="result-header">
          <div>
            <div class="eyebrow">${t.diag_cause}</div>
            <div class="result-title">${symptom.cause}</div>
          </div>
          <span class="badge badge-accent">${symptom.tag}</span>
        </div>
        <div class="diag-visual-row">
          <div class="symptom-svg-card">
            ${unsafeSVG(renderSymptomSvg(symptom.id))}
            <div class="symptom-svg-caption">${t.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${t.diag_why}:</strong> ${symptom.why}
            </p>
            <div class="result-subhead">${t.diag_check}</div>
            <div data-live-slot="diag-live">
              ${renderDiagLiveTemplate(activeCtx, live, symptom.id, t, sep)}
            </div>
            <ul class="clean-list">
              ${symptom.check.map((item) => html`<li>${item}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${t.diag_action}</div>
        <p class="result-text">${symptom.action}</p>
        ${symptom.confused
          ? html`
              <p class="result-text">
                <strong>${t.diag_confused}:</strong> ${symptom.confused}
              </p>
            `
          : nothing}
        <div class="result-footer">
          <span class="hint">${t.diag_note}</span>
          <a
            class="link-btn"
            href=${docsUrl(symptom.chapter)}
            target="_blank"
            rel="noopener noreferrer"
            >${t.read_chapter} ↗</a
          >
        </div>
      </div>
      ${renderAiCheckSection(activeCtx, aiState, symptom, t, callbacks)}
    </div>
  `;

  return { template, zoneId: zone.id, symptomId: symptom.id };
}
