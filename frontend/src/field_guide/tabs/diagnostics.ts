/**
 * Lit template renderer for the Field Guide Diagnostics (leaf-symptom & pest triage) tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";

import type { FieldGuideLocale, LiveTentReading, TentContext, TriageSymptom } from "../../types.ts";
import { renderDiagLiveTemplate } from "../live.ts";
import { renderSymptomSvg, renderZoneSilhouetteSvg } from "../svgs.ts";

export interface DiagnosticsTabCallbacks {
  onSelectZone: (zoneId: string, firstSymptomId: string) => void;
  onSelectSymptom: (symptomId: string) => void;
  onAskAiAboutSymptom?: (symptom: TriageSymptom) => void;
}

export interface DiagnosticsTabArgs {
  loc: FieldGuideLocale;
  zoneId: string;
  symptomId: string;
  docsUrl: (file: string) => string;
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  canAskAi: boolean;
  callbacks: DiagnosticsTabCallbacks;
}

export function renderDiagnosticsTab({
  loc,
  zoneId,
  symptomId,
  docsUrl,
  activeCtx,
  live,
  canAskAi,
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
        ${
          symptom.confused
            ? html`
              <p class="result-text">
                <strong>${t.diag_confused}:</strong> ${symptom.confused}
              </p>
            `
            : nothing
        }
        <div class="result-footer">
          <span class="hint">${t.diag_note}</span>
          <div class="diag-footer-actions">
            ${
              canAskAi && callbacks.onAskAiAboutSymptom
                ? html`
                  <button
                    type="button"
                    class="mini-btn diag-ask-ai-btn"
                    data-ask-ai-symptom=${symptom.id}
                    @click=${() => callbacks.onAskAiAboutSymptom?.(symptom)}
                  >
                    ✨ ${t.diag_ask_ai_btn || "Ask AI about this symptom →"}
                  </button>
                `
                : nothing
            }
            <a
              class="link-btn"
              href=${docsUrl(symptom.chapter)}
              target="_blank"
              rel="noopener noreferrer"
              >${t.read_chapter} ↗</a
            >
          </div>
        </div>
      </div>
    </div>
  `;

  return { template, zoneId: zone.id, symptomId: symptom.id };
}
