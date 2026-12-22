/**
 * Lit template renderer for the Field Guide Diagnostics (leaf-symptom & pest triage) tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";
import { renderSafeInlineMarkdownHtml } from "../../../markdown.ts";
import type {
  FieldGuideLocale,
  LiveTentReading,
  TentContext,
  TriageSymptom,
} from "../../../types.ts";
import { renderDiagLiveTemplate } from "../live.ts";
import { renderSymptomSvg, renderZoneSilhouetteSvg } from "../svgs.ts";

export { DIAGNOSTICS_TAB_STYLES as TAB_STYLES } from "./styles_diagnostics.ts";

export interface DiagnosticsTabCallbacks {
  onSelectZone: (zoneId: string, firstSymptomId: string) => void;
  onSelectSymptom: (symptomId: string) => void;
  onAskAiAboutSymptom?: (symptom: TriageSymptom) => void;
  onOpenEntity?: (entityId: string) => void;
  onScrollSymptoms?: (direction: -1 | 1) => void;
  onSymptomScroll?: () => void;
}

export interface DiagnosticsTabArgs {
  loc: FieldGuideLocale;
  zoneId: string;
  symptomId: string;
  docsUrl: (file: string) => string;
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  canAskAi: boolean;
  scrollLabels?: {
    left: string;
    right: string;
  };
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
  scrollLabels,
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
  const activeIdx = Math.max(
    0,
    symptoms.findIndex((s) => s.id === symptomId),
  );
  const symptom = symptoms[activeIdx];
  if (!symptom) {
    return { template: nothing, zoneId: zone.id, symptomId: "" };
  }

  const leftScrollLabel = scrollLabels?.left || "Scroll symptoms left";
  const rightScrollLabel = scrollLabels?.right || "Scroll symptoms right";

  const template = html`
    <div class="section-block diag-tab">
      <div class="diag-zone-section">
        <div class="diag-step-label" id="diag-step1-label">${t.diag_step1}</div>
        <div class="diag-zone-bar">
          <div class="diag-zone-svg-wrap" aria-hidden="true">
            ${unsafeSVG(renderZoneSilhouetteSvg(zone.id))}
          </div>
          <div
            class="kc-segmented diag-zone-seg"
            role="group"
            aria-labelledby="diag-step1-label"
          >
            ${zones.map((z) => {
              const active = z.id === zone.id;
              return html`
                <button
                  type="button"
                  class="kc-seg-btn diag-zone-btn ${active ? "is-active active" : ""}"
                  aria-pressed=${active ? "true" : "false"}
                  data-zone=${z.id}
                  @click=${() => callbacks.onSelectZone(z.id, z.symptoms[0]?.id ?? "")}
                >
                  ${z.label}
                </button>
              `;
            })}
          </div>
        </div>
      </div>

      <div class="diag-workspace">
        <div class="diag-sym-col">
          <div class="diag-sym-head">
            <div class="diag-step-label" id="diag-step2-label">${t.diag_step2}</div>
            <span class="diag-sym-counter" aria-live="polite">
              ${activeIdx + 1} / ${symptoms.length}
            </span>
          </div>
          <div class="diag-sym-strip-wrap">
            <button
              type="button"
              class="diag-sym-scroll diag-sym-scroll-left"
              tabindex="-1"
              aria-label=${leftScrollLabel}
              @click=${() => callbacks.onScrollSymptoms?.(-1)}
            >
              <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
            </button>
            <div
              class="diag-sym-list"
              role="group"
              aria-labelledby="diag-step2-label"
              @scroll=${() => callbacks.onSymptomScroll?.()}
            >
              ${symptoms.map((s) => {
                const active = s.id === symptom.id;
                return html`
                  <button
                    type="button"
                    class="diag-sym-item ${active ? "active" : ""}"
                    aria-pressed=${active ? "true" : "false"}
                    data-symptom=${s.id}
                    @click=${() => callbacks.onSelectSymptom(s.id)}
                  >
                    <span class="diag-sym-thumb" aria-hidden="true">
                      ${unsafeSVG(renderSymptomSvg(s.id, "thumb"))}
                    </span>
                    <span class="diag-sym-label">${s.label}</span>
                  </button>
                `;
              })}
            </div>
            <button
              type="button"
              class="diag-sym-scroll diag-sym-scroll-right"
              tabindex="-1"
              aria-label=${rightScrollLabel}
              @click=${() => callbacks.onScrollSymptoms?.(1)}
            >
              <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
            </button>
          </div>
        </div>

        <div class="result-box diag-detail">
          <div class="result-header diag-detail-header">
            <div class="diag-detail-title-wrap">
              <div class="eyebrow">${t.diag_cause}</div>
              <div class="result-title">${unsafeHTML(renderSafeInlineMarkdownHtml(symptom.cause))}</div>
            </div>
            <span class="kc-badge diag-tag-badge">${symptom.tag}</span>
          </div>

          <div class="diag-overview">
            <div class="symptom-svg-card">
              ${unsafeSVG(renderSymptomSvg(symptom.id))}
              <div class="symptom-svg-caption">${t.diag_svg_caption}</div>
            </div>
            <div class="diag-why-col">
              <div class="diag-section-head">
                <span>${t.diag_why}</span>
              </div>
              <p class="diag-body-text">${unsafeHTML(renderSafeInlineMarkdownHtml(symptom.why))}</p>
            </div>
          </div>

          <div class="diag-section">
            <div class="diag-section-head">
              <ha-icon icon="mdi:clipboard-check-outline" aria-hidden="true"></ha-icon>
              <span>${t.diag_check}</span>
            </div>
            <div data-live-slot="diag-live">
              ${renderDiagLiveTemplate(activeCtx, live, symptom.id, t, sep, callbacks.onOpenEntity)}
            </div>
            <ul class="diag-check-list">
              ${symptom.check.map((item) => html`<li>${unsafeHTML(renderSafeInlineMarkdownHtml(item))}</li>`)}
            </ul>
          </div>

          <div class="diag-action-box">
            <div class="diag-section-head diag-action-head">
              <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
              <span>${t.diag_action}</span>
            </div>
            <p class="diag-body-text">${unsafeHTML(renderSafeInlineMarkdownHtml(symptom.action))}</p>
          </div>

          ${
            symptom.confused
              ? html`
                <div class="diag-confused">
                  <div class="diag-section-head diag-muted-head">
                    <ha-icon icon="mdi:compare-horizontal" aria-hidden="true"></ha-icon>
                    <span>${t.diag_confused}</span>
                  </div>
                  <p class="diag-body-text diag-muted-text">${unsafeHTML(renderSafeInlineMarkdownHtml(symptom.confused))}</p>
                </div>
              `
              : nothing
          }

          <div class="diag-result-footer">
            <div class="diag-note-row">
              <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
              <span>${unsafeHTML(renderSafeInlineMarkdownHtml(t.diag_note))}</span>
            </div>
            <div class="diag-footer-actions">
              ${
                canAskAi && callbacks.onAskAiAboutSymptom
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-tonal diag-ask-ai-btn"
                      data-ask-ai-symptom=${symptom.id}
                      @click=${() => callbacks.onAskAiAboutSymptom?.(symptom)}
                    >
                      <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
                      <span>${t.diag_ask_ai_btn || "Check with AI"}</span>
                    </button>
                  `
                  : nothing
              }
              <a
                class="diag-chapter-link"
                href=${docsUrl(symptom.chapter)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ha-icon
                  class="diag-chapter-icon"
                  icon="mdi:book-open-page-variant-outline"
                  aria-hidden="true"
                ></ha-icon>
                <span>${t.read_chapter}</span>
                <ha-icon
                  class="diag-ext-icon"
                  icon="mdi:open-in-new"
                  aria-hidden="true"
                ></ha-icon>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  return { template, zoneId: zone.id, symptomId: symptom.id };
}
