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
import { matchesSearchTokens } from "../search.ts";
import { renderSymptomSvg, renderZoneSilhouetteSvg } from "../svgs.ts";

export { DIAGNOSTICS_TAB_STYLES as TAB_STYLES } from "./styles_diagnostics.ts";

export interface DiagnosticsTabCallbacks {
  onSelectZone: (zoneId: string, firstSymptomId: string) => void;
  onSelectSymptom: (symptomId: string) => void;
  onSearchInput?: (value: string) => void;
  onClearSearch?: () => void;
  onSelectSearchMatch?: (zoneId: string, symptomId: string) => void;
  onAskAiAboutSymptom?: (symptom: TriageSymptom) => void;
  onOpenEntity?: (entityId: string) => void;
  onScrollSymptoms?: (direction: -1 | 1) => void;
  onSymptomScroll?: () => void;
}

export interface DiagnosticsTabArgs {
  loc: FieldGuideLocale;
  zoneId: string;
  symptomId: string;
  search?: string;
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
  search = "",
  docsUrl,
  activeCtx,
  live,
  canAskAi,
  scrollLabels,
  callbacks,
}: DiagnosticsTabArgs): TemplateResult | typeof nothing {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
  const zone = zones.find((z) => z.id === zoneId) || zones[0];
  if (!zone) {
    return nothing;
  }
  const symptoms = Array.isArray(zone.symptoms) ? zone.symptoms : [];
  const activeIdx = Math.max(
    0,
    symptoms.findIndex((s) => s.id === symptomId),
  );
  const symptom = symptoms[activeIdx];
  if (!symptom) {
    return nothing;
  }

  const leftScrollLabel = scrollLabels?.left || "Scroll symptoms left";
  const rightScrollLabel = scrollLabels?.right || "Scroll symptoms right";
  const searchPlaceholder =
    t.diag_search_placeholder || "Search all symptoms (e.g. brown spots, curling, mites, pH)…";
  const clearSearchLabel = t.diag_search_clear || "Clear symptom search";
  const noSearchMatchesLabel = t.diag_search_no_matches || "No matching symptoms found.";
  const queryTrimmed = search.trim();
  const searchMatches: Array<{ zoneId: string; zoneLabel: string; symptom: TriageSymptom }> = [];
  if (queryTrimmed) {
    for (const z of zones) {
      for (const s of z.symptoms || []) {
        const hay = [
          z.label,
          s.label,
          s.cause,
          s.tag,
          s.why,
          s.action,
          s.confused || "",
          ...(s.check || []),
        ].join(" ");
        if (matchesSearchTokens(hay, queryTrimmed)) {
          searchMatches.push({ zoneId: z.id, zoneLabel: z.label, symptom: s });
        }
      }
    }
  }

  return html`
    <div class="section-block diag-tab">
      ${
        callbacks.onSearchInput
          ? html`
            <div class="diag-search-block">
              <div class="diag-search-wrap">
                <ha-icon class="diag-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
                <input
                  id="in-diag-search"
                  class="kc-input diag-search-input ${search.length > 0 ? "has-clear" : ""}"
                  type="search"
                  data-diag-search
                  aria-label=${searchPlaceholder}
                  placeholder=${searchPlaceholder}
                  .value=${search}
                  @input=${(ev: Event) => {
                    const input = ev.target as HTMLInputElement | null;
                    if (input) callbacks.onSearchInput?.(input.value);
                  }}
                />
                ${
                  search.length > 0
                    ? html`
                      <button
                        type="button"
                        class="diag-search-clear"
                        data-diag-search-clear
                        aria-label=${clearSearchLabel}
                        title=${clearSearchLabel}
                        @click=${() => callbacks.onClearSearch?.()}
                      >
                        <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                      </button>
                    `
                    : nothing
                }
              </div>
              ${
                queryTrimmed
                  ? searchMatches.length > 0
                    ? html`
                      <div class="diag-search-results" role="list" data-diag-search-results>
                        ${searchMatches.map(
                          ({ zoneId: mZoneId, zoneLabel, symptom: mSym }) => html`
                            <button
                              type="button"
                              role="listitem"
                              class="diag-search-hit ${mZoneId === zone.id && mSym.id === symptom.id ? "is-active" : ""}"
                              data-diag-search-hit="${mZoneId}:${mSym.id}"
                              @click=${() => {
                                if (callbacks.onSelectSearchMatch) {
                                  callbacks.onSelectSearchMatch(mZoneId, mSym.id);
                                } else {
                                  callbacks.onSelectZone(mZoneId, mSym.id);
                                  callbacks.onSelectSymptom(mSym.id);
                                }
                              }}
                            >
                              <span class="diag-sym-thumb" aria-hidden="true">
                                ${unsafeSVG(renderSymptomSvg(mSym.id, "thumb"))}
                              </span>
                              <span class="diag-search-hit-body">
                                <span class="diag-search-hit-label">${mSym.label}</span>
                                <span class="diag-search-hit-meta">${mSym.cause} · ${zoneLabel}</span>
                              </span>
                            </button>
                          `,
                        )}
                      </div>
                    `
                    : html`
                      <div class="diag-search-empty" role="status" data-diag-search-empty>
                        <ha-icon icon="mdi:text-box-search-outline" aria-hidden="true"></ha-icon>
                        <span>${noSearchMatchesLabel}</span>
                      </div>
                    `
                  : nothing
              }
            </div>
          `
          : nothing
      }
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
}
