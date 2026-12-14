/**
 * Lit template renderer for the Field Guide Diagnostics tab + optional AI Grow Check.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";

import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  LiveTentReading,
  TentAiState,
  TentContext,
} from "../../types.ts";
import { renderDiagLiveTemplate } from "../live.ts";
import { renderSymptomSvg, renderZoneSilhouetteSvg } from "../svgs.ts";

export interface DiagnosticsTabCallbacks {
  onSelectZone: (zoneId: string, firstSymptomId: string) => void;
  onSelectSymptom: (symptomId: string) => void;
  onAiFocusInput: (value: string) => void;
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

function renderAiCheckSection(
  ctx: TentContext | null,
  ai: TentAiState | null,
  t: FieldGuideUiStrings,
  callbacks: DiagnosticsTabCallbacks,
): TemplateResult | typeof nothing {
  if (!ctx || !ctx.ai_task_entity || !ctx.entities?.status || !ai) {
    return nothing;
  }

  let resultTpl: TemplateResult | typeof nothing = nothing;
  if (ai.error) {
    resultTpl = html`
      <p class="hint" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${t.ai_error} ${ai.error}
      </p>
    `;
  } else if (ai.result) {
    const camLabel = ai.result.camera_attached
      ? t.ai_cam_yes
      : ai.result.camera_skipped_reason === "dark_period_guard"
        ? t.ai_cam_dark
        : t.ai_cam_no;
    resultTpl = html`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 6px;">
          <span class="badge badge-soft">${ctx.name}</span>
          <span class="badge ${ai.result.camera_attached ? "badge-ok" : "badge-soft"}">
            ${camLabel}
          </span>
        </div>
        <pre class="ai-pre">${ai.result.analysis || ""}</pre>
      </div>
    `;
  }

  return html`
    <div class="panel-card" style="margin-top: 12px;">
      <div class="panel-title">✨ ${t.ai_title} · ${ctx.name}</div>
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
  const symptom =
    zone.symptoms.find((s) => s.id === symptomId) || zone.symptoms[0];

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
                @click=${() => callbacks.onSelectZone(z.id, z.symptoms[0].id)}
              >
                ${z.label}
              </button>
            `,
          )}
        </div>
      </div>
      <div class="step-label">${t.diag_step2}</div>
      <div class="pill-row">
        ${zone.symptoms.map(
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
      ${renderAiCheckSection(activeCtx, aiState, t, callbacks)}
    </div>
  `;

  return { template, zoneId: zone.id, symptomId: symptom.id };
}
