/**
 * Lit template renderer for the Field Guide Diagnostics (leaf-symptom & pest triage) tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";
import { renderSafeInlineMarkdownHtml } from "../../../markdown.ts";
import { isGermanLang } from "../../../shared/format.ts";
import { matchesSearchTokens } from "../../../shared/search.ts";
import type { SubstrateReference, TentContext } from "../../../types.ts";
import { renderDiagLiveTemplate } from "../live.ts";
import {
  extractHandbookChapterNum,
  renderExternalLink,
  renderInternalChapterLink,
  sanitizeSafeHref,
} from "../primitives.ts";
import { renderSymptomSvg, renderZoneSilhouetteSvg } from "../svgs.ts";
import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  LiveTentReading,
  TriageSymptom,
} from "../types.ts";

export { DIAGNOSTICS_TAB_STYLES as TAB_STYLES } from "./styles_diagnostics.ts";

export interface DiagnosticsTabCallbacks {
  onSelectZone: (zoneId: string, firstSymptomId: string) => void;
  onSelectSymptom: (symptomId: string) => void;
  onSearchInput: (value: string) => void;
  onClearSearch: () => void;
  onSelectSearchMatch: (zoneId: string, symptomId: string) => void;
  onAskAiAboutSymptom: (symptom: TriageSymptom) => void;
  onOpenEntity: (entityId: string) => void;
  onOpenChapter?: (chapterNum: string) => void;
  onScrollSymptoms: (direction: -1 | 1) => void;
  onSymptomScroll: () => void;
  onFocusSymptomItem?: (target: HTMLElement) => void;
}

export interface DiagnosticsTabArgs {
  loc: FieldGuideLocale;
  zoneId: string;
  symptomId: string;
  search?: string;
  docsUrl: (file: string) => string;
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  substrates?: readonly SubstrateReference[] | null;
  canAskAi: boolean;
  scrollLabels?: {
    left: string;
    right: string;
  };
  callbacks: DiagnosticsTabCallbacks;
}

interface NormalizedZone {
  readonly id: string;
  readonly label: string;
  readonly symptoms: readonly TriageSymptom[];
}

interface SearchMatch {
  readonly zoneId: string;
  readonly zoneLabel: string;
  readonly symptom: TriageSymptom;
}

// Relative handbook doc path only: alphanumeric-leading segments with optional `#anchor` so
// `..` traversal, leading `/`, `//`, URL schemes, `%`-encoding, backslashes, query strings,
// whitespace, and control chars fail closed before `docsUrl` builds a link.
const SAFE_DOC_FILE_RE =
  /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*(?:#[A-Za-z0-9._-]+)?$/;
const DOTDOT_SEGMENT_RE = /(?:^|\/)\.\.(?:\/|$|[?#])/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readOwn(obj: unknown, key: string): unknown {
  return isPlainRecord(obj) && Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function uiText(
  ui: FieldGuideUiStrings | undefined,
  key: keyof FieldGuideUiStrings,
  fallback: string,
): string {
  return cleanText(readOwn(ui, key)) || fallback;
}

function resolveSafeDocHref(
  docsUrl: ((file: string) => string) | undefined,
  safeFile: string,
): string | null {
  if (typeof docsUrl !== "function") {
    return null;
  }
  try {
    const safe = sanitizeSafeHref(docsUrl(safeFile));
    return safe && !DOTDOT_SEGMENT_RE.test(safe) ? safe : null;
  } catch {
    return null;
  }
}

function normalizeSymptoms(rawSymptoms: unknown): TriageSymptom[] {
  if (!Array.isArray(rawSymptoms)) return [];
  const out: TriageSymptom[] = [];
  for (const raw of rawSymptoms) {
    if (!isPlainRecord(raw)) continue;
    const id = cleanText(readOwn(raw, "id"));
    const label = cleanText(readOwn(raw, "label"));
    const cause = cleanText(readOwn(raw, "cause"));
    if (!id && !label && !cause) continue;
    const rawCheck = readOwn(raw, "check");
    const check = Array.isArray(rawCheck)
      ? rawCheck.map(cleanText).filter((item) => item.length > 0)
      : [];
    const confused = cleanText(readOwn(raw, "confused"));
    out.push({
      id,
      label: label || cause || id,
      cause: cause || label || id,
      tag: cleanText(readOwn(raw, "tag")),
      why: cleanText(readOwn(raw, "why")),
      check,
      action: cleanText(readOwn(raw, "action")),
      ...(confused ? { confused } : {}),
      chapter: cleanText(readOwn(raw, "chapter")),
    });
  }
  return out;
}

function normalizeZones(rawZones: unknown): NormalizedZone[] {
  if (!Array.isArray(rawZones)) return [];
  const out: NormalizedZone[] = [];
  for (const raw of rawZones) {
    if (!isPlainRecord(raw)) continue;
    const id = cleanText(readOwn(raw, "id"));
    const label = cleanText(readOwn(raw, "label"));
    if (!id && !label) continue;
    out.push({
      id,
      label: label || id,
      symptoms: normalizeSymptoms(readOwn(raw, "symptoms")),
    });
  }
  return out;
}

function findSearchMatches(zones: readonly NormalizedZone[], queryTrimmed: string): SearchMatch[] {
  if (!queryTrimmed) return [];
  const matches: SearchMatch[] = [];
  for (const z of zones) {
    for (const s of z.symptoms) {
      const hay = [
        z.label,
        s.label,
        s.cause,
        s.tag,
        s.why,
        s.action,
        s.confused ?? "",
        ...s.check,
      ].join(" ");
      if (matchesSearchTokens(hay, queryTrimmed)) {
        matches.push({ zoneId: z.id, zoneLabel: z.label, symptom: s });
      }
    }
  }
  return matches;
}

function handleSearchInputKeydown(
  ev: KeyboardEvent,
  hits: readonly HTMLButtonElement[],
  matches: readonly SearchMatch[],
  onSelectSearchMatch: (zoneId: string, symptomId: string) => void,
): void {
  if (ev.key === "Enter") {
    // Guard Safari's out-of-order IME confirmation keydown (WebKit bug 165004).
    if (ev.keyCode === 229) return;
    ev.preventDefault();
    if (matches.length === 1) {
      onSelectSearchMatch(matches[0].zoneId, matches[0].symptom.id);
    } else {
      hits[0].focus();
    }
    return;
  }
  const targetHit =
    ev.key === "ArrowDown" ? hits[0] : ev.key === "ArrowUp" ? hits[hits.length - 1] : null;
  if (targetHit) {
    ev.preventDefault();
    targetHit.focus();
  }
}

function handleSearchHitKeydown(
  ev: KeyboardEvent,
  block: HTMLElement,
  hits: readonly HTMLButtonElement[],
  hitBtn: HTMLButtonElement,
): void {
  const idx = hits.indexOf(hitBtn);
  let nextFocus: HTMLElement | null = null;
  if (ev.key === "ArrowDown") {
    nextFocus = hits[(idx + 1) % hits.length];
  } else if (ev.key === "ArrowUp") {
    nextFocus =
      idx === 0 ? block.querySelector<HTMLInputElement>("#in-diag-search") : hits[idx - 1];
  } else if (ev.key === "Home") {
    nextFocus = hits[0];
  } else if (ev.key === "End") {
    nextFocus = hits[hits.length - 1];
  }
  if (nextFocus) {
    ev.preventDefault();
    nextFocus.focus();
  }
}

function handleSearchBlockKeydown(
  ev: KeyboardEvent,
  hasSearch: boolean,
  matches: readonly SearchMatch[],
  callbacks: DiagnosticsTabCallbacks,
): void {
  if (ev.defaultPrevented || ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) {
    return;
  }
  if (ev.key === "Escape") {
    if (!hasSearch) return;
    ev.preventDefault();
    ev.stopPropagation();
    callbacks.onClearSearch();
    return;
  }
  if (ev.shiftKey) return;

  const block = ev.currentTarget as HTMLElement;
  const hits = Array.from(block.querySelectorAll<HTMLButtonElement>("button.diag-search-hit"));
  if (hits.length === 0) return;

  const target = ev.target;
  if (target instanceof HTMLInputElement) {
    handleSearchInputKeydown(ev, hits, matches, callbacks.onSelectSearchMatch);
    return;
  }

  const hitBtn =
    target instanceof Element ? target.closest<HTMLButtonElement>("button.diag-search-hit") : null;
  if (hitBtn) {
    handleSearchHitKeydown(ev, block, hits, hitBtn);
  }
}

function renderDiagSearchSection(args: {
  query: string;
  queryTrimmed: string;
  matches: readonly SearchMatch[];
  activeZoneId: string;
  activeSymptomId: string;
  landmarkLabel: string;
  placeholder: string;
  clearLabel: string;
  noMatchesLabel: string;
  callbacks: DiagnosticsTabCallbacks;
}): TemplateResult {
  const { query, queryTrimmed, matches, activeZoneId, activeSymptomId, callbacks } = args;
  const hasSearch = query.length > 0;
  const isPopupOpen = queryTrimmed.length > 0;
  const popupId = isPopupOpen
    ? matches.length > 0
      ? "diag-search-results"
      : "diag-search-empty"
    : nothing;

  return html`
    <search
      class="diag-search-block"
      aria-label=${args.landmarkLabel}
      @keydown=${(ev: KeyboardEvent) => handleSearchBlockKeydown(ev, hasSearch, matches, callbacks)}
    >
      <div class="fg-search-row">
        <div class="fg-search-wrap">
          <ha-icon class="fg-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
          <input
            id="in-diag-search"
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded=${isPopupOpen ? "true" : "false"}
            aria-controls=${popupId}
            class=${hasSearch ? "kc-input fg-search-input has-clear" : "kc-input fg-search-input"}
            data-diag-search
            placeholder=${args.placeholder}
            aria-label=${args.placeholder}
            .value=${query}
            @input=${(ev: Event) => {
              callbacks.onSearchInput((ev.currentTarget as HTMLInputElement).value);
            }}
          />
          ${
            hasSearch
              ? html`
                <button
                  type="button"
                  class="fg-search-clear"
                  data-diag-search-clear
                  aria-label=${args.clearLabel}
                  title=${args.clearLabel}
                  @click=${() => callbacks.onClearSearch()}
                >
                  <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                </button>
              `
              : nothing
          }
        </div>
      </div>
      ${
        isPopupOpen
          ? matches.length > 0
            ? html`
              <div
                id="diag-search-results"
                class="diag-search-results"
                role="list"
                aria-label=${args.landmarkLabel}
                data-diag-search-results
              >
                ${matches.map(({ zoneId: mZoneId, zoneLabel, symptom: mSym }) => {
                  const isCurrent = mZoneId === activeZoneId && mSym.id === activeSymptomId;
                  return html`
                    <div class="diag-search-hit-item" role="listitem">
                      <button
                        type="button"
                        class="diag-search-hit ${isCurrent ? "is-active" : ""}"
                        aria-current=${isCurrent ? "true" : nothing}
                        data-diag-search-hit="${mZoneId}:${mSym.id}"
                        @click=${() => callbacks.onSelectSearchMatch(mZoneId, mSym.id)}
                      >
                        <span class="diag-sym-thumb" aria-hidden="true">
                          ${unsafeSVG(renderSymptomSvg(mSym.id, "search"))}
                        </span>
                        <span class="diag-search-hit-body">
                          <span class="diag-search-hit-label">${mSym.label}</span>
                          <span class="diag-search-hit-meta">${mSym.cause} · ${zoneLabel}</span>
                        </span>
                      </button>
                    </div>
                  `;
                })}
              </div>
            `
            : html`
              <div
                id="diag-search-empty"
                class="diag-search-empty"
                role="status"
                data-diag-search-empty
              >
                <ha-icon icon="mdi:text-box-search-outline" aria-hidden="true"></ha-icon>
                <span>${args.noMatchesLabel}</span>
              </div>
            `
          : nothing
      }
    </search>
  `;
}

function renderChapterLink(args: {
  chapter: string;
  docsUrl: ((file: string) => string) | undefined;
  readHandbookLabel: string;
  readExternalLabel: string;
  externalSuffix: string;
  onOpenChapter?: (chapterNum: string) => void;
}): TemplateResult | typeof nothing {
  if (!SAFE_DOC_FILE_RE.test(args.chapter)) {
    return nothing;
  }
  const chapterNum = extractHandbookChapterNum(args.chapter);
  if (args.onOpenChapter && chapterNum) {
    return renderInternalChapterLink(chapterNum, args.readHandbookLabel, args.onOpenChapter, {
      leadingIcon: "mdi:book-open-page-variant-outline",
      className: "diag-chapter-link",
    });
  }
  const safeHref = resolveSafeDocHref(args.docsUrl, args.chapter);
  if (!safeHref) {
    return nothing;
  }
  return renderExternalLink(safeHref, args.readExternalLabel, {
    leadingIcon: "mdi:book-open-page-variant-outline",
    className: "diag-chapter-link",
    externalSuffix: args.externalSuffix,
  });
}

function renderDetailFooter(args: {
  symptom: TriageSymptom;
  diagNote: string;
  canAskAi: boolean;
  askAiLabel: string;
  chapterLink: TemplateResult | typeof nothing;
  onAskAiAboutSymptom: (symptom: TriageSymptom) => void;
}): TemplateResult | typeof nothing {
  const hasActions = args.canAskAi || args.chapterLink !== nothing;
  if (!args.diagNote && !hasActions) {
    return nothing;
  }
  return html`
    <footer class="diag-result-footer">
      ${
        args.diagNote
          ? html`
            <div class="diag-note-row">
              <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
              <span>${unsafeHTML(renderSafeInlineMarkdownHtml(args.diagNote))}</span>
            </div>
          `
          : nothing
      }
      ${
        hasActions
          ? html`
            <div class="diag-footer-actions">
              ${
                args.canAskAi
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-primary diag-ask-ai-btn"
                      data-ask-ai-symptom=${args.symptom.id}
                      @click=${() => args.onAskAiAboutSymptom(args.symptom)}
                    >
                      <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
                      <span>${args.askAiLabel}</span>
                    </button>
                  `
                  : nothing
              }
              ${args.chapterLink}
            </div>
          `
          : nothing
      }
    </footer>
  `;
}

export function renderDiagnosticsTab({
  loc,
  zoneId,
  symptomId,
  search = "",
  docsUrl,
  activeCtx,
  live,
  substrates,
  canAskAi,
  scrollLabels,
  callbacks,
}: DiagnosticsTabArgs): TemplateResult | typeof nothing {
  const safeLoc: FieldGuideLocale | undefined =
    loc && typeof loc === "object" && !Array.isArray(loc) ? loc : undefined;
  const liveUi: FieldGuideUiStrings | undefined =
    safeLoc && isPlainRecord(readOwn(safeLoc, "ui")) ? safeLoc.ui : undefined;

  const zones = normalizeZones(readOwn(safeLoc, "triage_zones"));
  const cleanZoneId = cleanText(zoneId);
  const zone = zones.find((z) => z.id === cleanZoneId) ?? zones[0];
  if (!zone) {
    return nothing;
  }
  const symptoms = zone.symptoms;
  const cleanSymptomId = cleanText(symptomId);
  const activeIdx = Math.max(
    0,
    symptoms.findIndex((s) => s.id === cleanSymptomId),
  );
  const symptom = symptoms[activeIdx];
  if (!symptom) {
    return nothing;
  }

  const effectiveLang =
    cleanText(readOwn(safeLoc, "number_locale")) || cleanText(readOwn(safeLoc, "docs_lang"));
  const sep =
    cleanText(readOwn(safeLoc, "decimal_sep")) || (isGermanLang(effectiveLang) ? "," : ".");

  const diagTabLabel = cleanText(readOwn(readOwn(liveUi, "tabs"), "diagnostics")) || "Diagnostics";
  const step1Label = uiText(liveUi, "diag_step1", "1. Where did the symptom appear first?");
  const step2Label = uiText(liveUi, "diag_step2", "2. What matches best?");
  const causeLabel = uiText(liveUi, "diag_cause", "Likely cause");
  const whyLabel = uiText(liveUi, "diag_why", "Background");
  const checkLabel = uiText(liveUi, "diag_check", "Check first");
  const actionLabel = uiText(liveUi, "diag_action", "Recommended action");
  const confusedLabel = uiText(liveUi, "diag_confused", "Often confused with");
  const svgCaption = cleanText(readOwn(liveUi, "diag_svg_caption"));
  const diagNote = cleanText(readOwn(liveUi, "diag_note"));
  const askAiLabel = uiText(liveUi, "diag_ask_ai_btn", "Check with AI");
  const searchPlaceholder = uiText(liveUi, "diag_search_placeholder", "Search all symptoms…");
  const clearSearchLabel = uiText(liveUi, "diag_search_clear", "Clear symptom search");
  const noSearchMatchesLabel = uiText(
    liveUi,
    "diag_search_no_matches",
    "No matching symptoms found.",
  );
  const readExternalLabel = uiText(liveUi, "read_chapter", "Open chapter on GitHub");
  const readHandbookLabel =
    cleanText(readOwn(liveUi, "read_chapter_handbook")) || readExternalLabel;
  const externalSuffix = cleanText(readOwn(liveUi, "external_link_suffix"));
  const leftScrollLabel = cleanText(scrollLabels?.left) || "Scroll symptoms left";
  const rightScrollLabel = cleanText(scrollLabels?.right) || "Scroll symptoms right";

  const query = typeof search === "string" ? search : "";
  const queryTrimmed = query.trim();
  const searchMatches = findSearchMatches(zones, queryTrimmed);

  const liveTpl = liveUi
    ? renderDiagLiveTemplate(
        activeCtx,
        live,
        symptom.id,
        liveUi,
        sep,
        callbacks.onOpenEntity,
        substrates,
      )
    : nothing;
  const hasCheckSection = symptom.check.length > 0 || liveTpl !== nothing;
  const chapterLink = renderChapterLink({
    chapter: symptom.chapter,
    docsUrl,
    readHandbookLabel,
    readExternalLabel,
    externalSuffix,
    onOpenChapter: callbacks.onOpenChapter,
  });

  // `role="heading"` avoids native heading UA margins incompatible with `styles_diagnostics.ts`
  // `.diag-step-label`, `.result-title`, and `.diag-section-head` spacing; inline `margin: 0`
  // on `<figure>` neutralizes the browser UA 40px figure margins across 360px..820px cards.
  return html`
    <section class="section-block diag-tab">
      ${renderDiagSearchSection({
        query,
        queryTrimmed,
        matches: searchMatches,
        activeZoneId: zone.id,
        activeSymptomId: symptom.id,
        landmarkLabel: diagTabLabel,
        placeholder: searchPlaceholder,
        clearLabel: clearSearchLabel,
        noMatchesLabel: noSearchMatchesLabel,
        callbacks,
      })}

      <div class="diag-zone-section">
        <div class="diag-step-label" id="diag-step1-label" role="heading" aria-level="3">
          ${step1Label}
        </div>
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
            <div class="diag-step-label" id="diag-step2-label" role="heading" aria-level="3">
              ${step2Label}
            </div>
            <span class="diag-sym-counter" aria-live="polite" aria-atomic="true">
              ${activeIdx + 1} / ${symptoms.length}
            </span>
          </div>
          <div class="fg-scroll-strip fg-scroll-strip-mobile-only diag-sym-strip-wrap">
            <button
              type="button"
              class="fg-scroll-strip-btn fg-scroll-strip-btn-left diag-sym-scroll diag-sym-scroll-left"
              tabindex="-1"
              aria-label=${leftScrollLabel}
              @click=${() => callbacks.onScrollSymptoms(-1)}
            >
              <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
            </button>
            <div
              class="diag-sym-list"
              role="group"
              aria-labelledby="diag-step2-label"
              @scroll=${() => callbacks.onSymptomScroll()}
              @focusin=${(ev: FocusEvent) => {
                const target = ev.target instanceof HTMLElement ? ev.target : null;
                const item = target?.closest<HTMLElement>(".diag-sym-item");
                if (item) callbacks.onFocusSymptomItem?.(item);
              }}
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
              class="fg-scroll-strip-btn fg-scroll-strip-btn-right diag-sym-scroll diag-sym-scroll-right"
              tabindex="-1"
              aria-label=${rightScrollLabel}
              @click=${() => callbacks.onScrollSymptoms(1)}
            >
              <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
            </button>
          </div>
        </div>

        <article class="result-box diag-detail" aria-labelledby="diag-detail-title">
          <div class="result-header diag-detail-header">
            <div class="diag-detail-title-wrap">
              <div class="eyebrow">${causeLabel}</div>
              <div id="diag-detail-title" class="result-title" role="heading" aria-level="3">
                ${unsafeHTML(renderSafeInlineMarkdownHtml(symptom.cause))}
              </div>
            </div>
            ${
              symptom.tag
                ? html`<span class="kc-badge diag-tag-badge">${symptom.tag}</span>`
                : nothing
            }
          </div>

          <div class="diag-overview">
            <figure class="symptom-svg-card" style="margin: 0">
              ${unsafeSVG(renderSymptomSvg(symptom.id))}
              ${
                svgCaption
                  ? html`<figcaption class="symptom-svg-caption">${svgCaption}</figcaption>`
                  : nothing
              }
            </figure>
            ${
              symptom.why
                ? html`
                  <div class="diag-why-col">
                    <div class="diag-section-head" role="heading" aria-level="4">
                      <span>${whyLabel}</span>
                    </div>
                    <p class="diag-body-text">
                      ${unsafeHTML(renderSafeInlineMarkdownHtml(symptom.why))}
                    </p>
                  </div>
                `
                : nothing
            }
          </div>

          ${
            hasCheckSection
              ? html`
                <div class="diag-section">
                  <div class="diag-section-head" role="heading" aria-level="4">
                    <ha-icon icon="mdi:clipboard-check-outline" aria-hidden="true"></ha-icon>
                    <span>${checkLabel}</span>
                  </div>
                  <div data-live-slot="diag-live">${liveTpl}</div>
                  ${
                    symptom.check.length > 0
                      ? html`
                        <ul class="diag-check-list">
                          ${symptom.check.map(
                            (item) =>
                              html`<li>${unsafeHTML(renderSafeInlineMarkdownHtml(item))}</li>`,
                          )}
                        </ul>
                      `
                      : nothing
                  }
                </div>
              `
              : nothing
          }

          ${
            symptom.action
              ? html`
                <div class="diag-action-box">
                  <div class="diag-section-head" role="heading" aria-level="4">
                    <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                    <span>${actionLabel}</span>
                  </div>
                  <p class="diag-body-text">
                    ${unsafeHTML(renderSafeInlineMarkdownHtml(symptom.action))}
                  </p>
                </div>
              `
              : nothing
          }

          ${
            symptom.confused
              ? html`
                <div class="diag-confused">
                  <div class="diag-section-head diag-muted-head" role="heading" aria-level="4">
                    <ha-icon icon="mdi:compare-horizontal" aria-hidden="true"></ha-icon>
                    <span>${confusedLabel}</span>
                  </div>
                  <p class="diag-body-text diag-muted-text">
                    ${unsafeHTML(renderSafeInlineMarkdownHtml(symptom.confused))}
                  </p>
                </div>
              `
              : nothing
          }

          ${renderDetailFooter({
            symptom,
            diagNote,
            canAskAi,
            askAiLabel,
            chapterLink,
            onAskAiAboutSymptom: callbacks.onAskAiAboutSymptom,
          })}
        </article>
      </div>
    </section>
  `;
}
