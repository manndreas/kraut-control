/**
 * Lit template renderer for the Searchable Handbook & Glossary tab.
 */

import { html, nothing, type TemplateResult } from "lit";

export { CHAPTERS_TAB_STYLES as TAB_STYLES } from "./styles_chapters.ts";

import { formatDashSep } from "../../../shared/format.ts";
import { filterAndRankBySearch } from "../../../shared/search.ts";
import {
  extractHandbookChapterNum,
  renderExternalLink,
  renderSearchBox,
  sanitizeSafeHref,
} from "../primitives.ts";
import type { FieldGuideLocale, FieldGuideUiStrings, HandbookMode } from "../types.ts";

export interface ChaptersTabCallbacks {
  onSelectHandbookMode: (mode: HandbookMode) => void;
  onSearchInput: (value: string) => void;
  onClearSearch: () => void;
  onResetFilters: () => void;
  onSelectChapterPart?: (partIdx: number | null) => void;
  onSelectGlossaryCategory: (categoryIdx: number | null) => void;
  onScrollCategories: (direction: -1 | 1) => void;
  onCategoryScroll: () => void;
}

export interface ChaptersTabArgs {
  loc: FieldGuideLocale;
  handbookMode: HandbookMode;
  search: string;
  chapterPartIdx?: number | null;
  glossaryCategoryIdx: number | null;
  chapterAnchor?: Readonly<{ chapterNum: string; anchor: string }> | null;
  highlightedChapterNum?: string | null;
  docsUrl: (file: string) => string;
  scrollLabels?: { left: string; right: string };
  callbacks: ChaptersTabCallbacks;
}

interface ChapterPartOption {
  readonly label: string;
  readonly shortLabel: string;
}

interface NormalizedChapter {
  readonly num: string;
  readonly part: string;
  readonly partShort: string;
  readonly title: string;
  readonly file: string;
  readonly keywords: string;
  readonly points: readonly string[];
}

interface NormalizedGlossaryItem {
  readonly term: string;
  readonly cat: string;
  readonly def: string;
  readonly file: string;
}

const DEFAULT_CHAPTER_ICON = "mdi:book-open-page-variant-outline";

const CHAPTER_ICONS: Readonly<Record<string, string>> = {
  "00": "mdi:floor-plan",
  "01": "mdi:dna",
  "02": "mdi:sprout-outline",
  "03": "mdi:white-balance-sunny",
  "04": "mdi:thermometer-water",
  "05": "mdi:pot-outline",
  "06": "mdi:flask-outline",
  "07": "mdi:content-cut",
  "08": "mdi:shield-bug-outline",
  "09": "mdi:bottle-tonic-outline",
  "10": "mdi:scent",
  "11": "mdi:bowl-mix-outline",
  "12": "mdi:brain",
  "13": "mdi:book-clock-outline",
  "14": "mdi:microscope",
  "15": "mdi:function-variant",
};

// Relative handbook/glossary doc path only: alphanumeric-leading path segments with optional
// `#anchor` so `..` traversal, leading `/`, `//`, URL schemes, `%`-encoding, backslashes,
// query strings, whitespace, and control chars fail closed before `docsUrl` builds a link.
const SAFE_DOC_FILE_RE =
  /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*(?:#[A-Za-z0-9._-]+)?$/;
const DOTDOT_SEGMENT_RE = /(?:^|\/)\.\.(?:\/|$|[?#])/;

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function uiText(value: unknown, fallback: string): string {
  return cleanText(value) || fallback;
}

function normalizeMatch(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function resolveValidIndex(idx: number | null | undefined, length: number): number | null {
  return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < length ? idx : null;
}

function resolveSafeDocHref(
  docsUrl: ((file: string) => string) | undefined,
  rawFile: string,
): string | null {
  if (typeof docsUrl !== "function" || !SAFE_DOC_FILE_RE.test(rawFile)) {
    return null;
  }
  try {
    const safe = sanitizeSafeHref(docsUrl(rawFile));
    return safe && !DOTDOT_SEGMENT_RE.test(safe) ? safe : null;
  } catch {
    return null;
  }
}

function chapterIcon(num: string): string {
  return Object.hasOwn(CHAPTER_ICONS, num) ? CHAPTER_ICONS[num] : DEFAULT_CHAPTER_ICON;
}

function normalizeChapters(rawChapters: unknown): NormalizedChapter[] {
  if (!Array.isArray(rawChapters)) return [];
  const out: NormalizedChapter[] = [];
  for (const raw of rawChapters) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const num = cleanText(rec.num);
    const title = cleanText(rec.title);
    if (!num && !title) continue;
    const part = cleanText(rec.part);
    const points = Array.isArray(rec.points)
      ? rec.points.map(cleanText).filter((pt) => pt.length > 0)
      : [];
    out.push({
      num,
      part,
      partShort: cleanText(rec.part_short) || part,
      title,
      file: cleanText(rec.file),
      keywords: cleanText(rec.keywords),
      points,
    });
  }
  return out;
}

function normalizeGlossary(rawGlossary: unknown): NormalizedGlossaryItem[] {
  if (!Array.isArray(rawGlossary)) return [];
  const out: NormalizedGlossaryItem[] = [];
  for (const raw of rawGlossary) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const term = cleanText(rec.term);
    if (!term) continue;
    out.push({
      term,
      cat: cleanText(rec.cat),
      def: cleanText(rec.def),
      file: cleanText(rec.file),
    });
  }
  return out;
}

function getChapterParts(chapters: readonly NormalizedChapter[]): ChapterPartOption[] {
  const seen = new Set<string>();
  const parts: ChapterPartOption[] = [];
  for (const ch of chapters) {
    if (ch.part && !seen.has(ch.part)) {
      seen.add(ch.part);
      parts.push({ label: ch.part, shortLabel: ch.partShort });
    }
  }
  return parts;
}

function getGlossaryCategories(glossary: readonly NormalizedGlossaryItem[]): string[] {
  const seen = new Set<string>();
  const cats: string[] = [];
  for (const item of glossary) {
    if (item.cat && !seen.has(item.cat)) {
      seen.add(item.cat);
      cats.push(item.cat);
    }
  }
  return cats;
}

function sortGlossaryAlphabetically(
  items: readonly NormalizedGlossaryItem[],
  sortLocale: string,
): NormalizedGlossaryItem[] {
  const rawLocale = sortLocale.replaceAll("_", "-") || "en";
  let collator: Intl.Collator;
  try {
    collator = new Intl.Collator(rawLocale, { sensitivity: "base" });
  } catch {
    collator = new Intl.Collator("en", { sensitivity: "base" });
  }
  return [...items].sort((a, b) => collator.compare(a.term, b.term));
}

function buildChapterLinkAriaLabel(
  visibleLabel: string,
  readChapter: string,
  chapterRef: string,
  dashSep: string,
): string {
  // Keep visible link text as a prefix (WCAG 2.5.3) without duplicating action words.
  if (normalizeMatch(readChapter).startsWith(normalizeMatch(visibleLabel))) {
    return `${readChapter}${dashSep}${chapterRef}`;
  }
  return `${visibleLabel}${dashSep}${chapterRef}${dashSep}${readChapter}`;
}

function glossarySourceInfo(
  file: string,
  term: string,
  ui: Partial<FieldGuideUiStrings>,
  dashSep: string,
): { shortLabel: string; ariaLabel: string } {
  const chapterNum = extractHandbookChapterNum(file);
  const shortLabel = chapterNum
    ? uiText(ui.hb_chapter_short, "Ch. {num}").replaceAll("{num}", chapterNum)
    : uiText(ui.hb_glossary_short, "Glossary");
  const actionLabel = chapterNum
    ? uiText(ui.read_chapter, "Open chapter on GitHub")
    : uiText(ui.open_glossary, "Open full glossary on GitHub");
  // Prefix with the exact visible chip text (`Ch. 04` / `Glossary`) for WCAG 2.5.3 voice control.
  const parts = [shortLabel, term];
  if (normalizeMatch(actionLabel) !== normalizeMatch(shortLabel)) {
    parts.push(actionLabel);
  }
  return {
    shortLabel,
    ariaLabel: parts.join(dashSep),
  };
}

function isSearchEscape(ev: KeyboardEvent, hasSearch: boolean): boolean {
  return (
    hasSearch &&
    ev.key === "Escape" &&
    !ev.isComposing &&
    !ev.altKey &&
    !ev.ctrlKey &&
    !ev.metaKey &&
    ev.target instanceof Element &&
    ev.target.closest(".hb-search-row") !== null
  );
}

function renderEmptyState(
  message: string,
  hasActiveFilter: boolean,
  resetFiltersLabel: string,
  onResetFilters: () => void,
): TemplateResult {
  return html`
    <div class="kc-empty-state hb-empty-state">
      <div class="hb-empty-msg" role="status">
        <ha-icon icon="mdi:text-box-search-outline" aria-hidden="true"></ha-icon>
        <span>${message}</span>
      </div>
      ${
        hasActiveFilter
          ? html`
            <button
              type="button"
              class="kc-btn-secondary hb-reset-btn"
              data-search-reset
              @click=${() => onResetFilters()}
            >
              <ha-icon icon="mdi:filter-remove-outline" aria-hidden="true"></ha-icon>
              <span>${resetFiltersLabel}</span>
            </button>
          `
          : nothing
      }
    </div>
  `;
}

function renderGlossaryRows(args: {
  terms: readonly NormalizedGlossaryItem[];
  activeCat: string | null;
  ui: Partial<FieldGuideUiStrings>;
  externalSuffix: string;
  dashSep: string;
  docsUrl: ((file: string) => string) | undefined;
}): TemplateResult[] {
  return args.terms.map((item, idx) => {
    const termId = `hb-gloss-term-${idx}`;
    const src = glossarySourceInfo(item.file, item.term, args.ui, args.dashSep);
    const href = resolveSafeDocHref(args.docsUrl, item.file);
    const showCatBadge = args.activeCat === null && item.cat.length > 0;
    return html`
      <article
        class=${showCatBadge ? "glossary-row has-cat" : "glossary-row"}
        data-glossary-term=${item.term}
        aria-labelledby=${termId}
      >
        <strong id=${termId} class="glossary-term" role="term">${item.term}</strong>
        ${
          showCatBadge
            ? html`<span class="kc-chip is-compact is-muted hb-cat-badge">${item.cat}</span>`
            : nothing
        }
        ${
          href
            ? renderExternalLink(href, src.shortLabel, {
                leadingIcon: "mdi:book-open-outline",
                className: "glossary-row-link",
                title: src.ariaLabel,
                ariaLabel: src.ariaLabel,
                externalSuffix: args.externalSuffix,
              })
            : nothing
        }
        ${
          item.def
            ? html`<p class="glossary-def" role="definition" aria-labelledby=${termId}>${item.def}</p>`
            : nothing
        }
      </article>
    `;
  });
}

function renderChapterRows(args: {
  chapters: readonly NormalizedChapter[];
  showPartHeadings: boolean;
  chapterLinkLabel: string;
  readChapterLabel: string;
  externalSuffix: string;
  dashSep: string;
  chapterAnchor?: Readonly<{ chapterNum: string; anchor: string }> | null;
  highlightedChapterNum?: string | null;
  docsUrl: ((file: string) => string) | undefined;
}): TemplateResult[] {
  const rows: TemplateResult[] = [];
  const cleanHighlightedNum = cleanText(args.highlightedChapterNum);
  let currentPart: string | null = null;
  for (let idx = 0; idx < args.chapters.length; idx += 1) {
    const ch = args.chapters[idx];
    if (args.showPartHeadings && ch.part && ch.part !== currentPart) {
      currentPart = ch.part;
      rows.push(html`
        <h3 class="chapter-part-heading" data-chapter-part-heading=${ch.part}>${ch.part}</h3>
      `);
    }
    const headingId = `hb-ch-heading-${idx}`;
    const chapterRef = ch.num && ch.title ? `${ch.num} ${ch.title}` : ch.title || ch.num;
    const isHighlighted = Boolean(ch.num && cleanHighlightedNum && ch.num === cleanHighlightedNum);
    const anchor =
      args.chapterAnchor && ch.num && ch.num === args.chapterAnchor.chapterNum
        ? cleanText(args.chapterAnchor.anchor).replace(/^#/, "")
        : "";
    const docTarget =
      anchor && ch.file && !ch.file.includes("#") ? `${ch.file}#${anchor}` : ch.file;
    const href = resolveSafeDocHref(args.docsUrl, docTarget);
    // `role="heading"` avoids native heading UA margins incompatible with `.chapter-heading` grid
    // alignment; `tabindex="-1"` allows programmatic deep-link focus without adding a Tab stop.
    rows.push(html`
      <article
        class=${isHighlighted ? "chapter-row is-highlighted" : "chapter-row"}
        data-chapter-num=${ch.num || nothing}
        data-section-anchor=${anchor || nothing}
        aria-labelledby=${headingId}
      >
        <span class="chapter-icon-wrap" aria-hidden="true">
          <ha-icon icon=${chapterIcon(ch.num)}></ha-icon>
        </span>
        <span
          id=${headingId}
          class="chapter-heading"
          role="heading"
          aria-level=${currentPart !== null ? "4" : "3"}
          tabindex="-1"
        >
          ${ch.num ? html`<span class="chapter-num">${ch.num}</span>` : nothing}
          ${ch.num && ch.title ? html`<span class="chapter-sep" aria-hidden="true">·</span>` : nothing}
          ${ch.title ? html`<strong class="chapter-title">${ch.title}</strong>` : nothing}
        </span>
        ${
          href
            ? renderExternalLink(href, args.chapterLinkLabel, {
                className: "chapter-link",
                title: args.readChapterLabel,
                ariaLabel: buildChapterLinkAriaLabel(
                  args.chapterLinkLabel,
                  args.readChapterLabel,
                  chapterRef,
                  args.dashSep,
                ),
                externalSuffix: args.externalSuffix,
              })
            : nothing
        }
        ${
          ch.points.length > 0
            ? html`
              <ul class="chapter-points">
                ${ch.points.map((pt) => html`<li>${pt}</li>`)}
              </ul>
            `
            : nothing
        }
      </article>
    `);
  }
  return rows;
}

function renderFilterStrip(args: {
  isGlossary: boolean;
  groupLabel: string;
  allLabel: string;
  scrollLeftLabel: string;
  scrollRightLabel: string;
  categories: readonly string[];
  validCatIdx: number | null;
  chapterParts: readonly ChapterPartOption[];
  validPartIdx: number | null;
  callbacks: ChaptersTabCallbacks;
}): TemplateResult {
  return html`
    <div class="fg-scroll-strip fg-scroll-strip-mobile-only hb-cat-strip-wrap">
      <button
        type="button"
        class="fg-scroll-strip-btn fg-scroll-strip-btn-left hb-cat-scroll hb-cat-scroll-left"
        tabindex="-1"
        aria-label=${args.scrollLeftLabel}
        @click=${() => args.callbacks.onScrollCategories(-1)}
      >
        <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
      </button>
      <div
        class="glossary-cat-pills"
        role="group"
        aria-label=${args.groupLabel}
        @scroll=${() => args.callbacks.onCategoryScroll()}
      >
        ${
          args.isGlossary
            ? html`
              <button
                type="button"
                class=${args.validCatIdx === null ? "kc-chip is-filter hb-cat-chip is-active" : "kc-chip is-filter hb-cat-chip"}
                aria-pressed=${args.validCatIdx === null ? "true" : "false"}
                data-glossary-cat="all"
                @click=${() => args.callbacks.onSelectGlossaryCategory(null)}
              >
                ${args.allLabel}
              </button>
              ${args.categories.map(
                (cat, idx) => html`
                  <button
                    type="button"
                    class=${args.validCatIdx === idx ? "kc-chip is-filter hb-cat-chip is-active" : "kc-chip is-filter hb-cat-chip"}
                    aria-pressed=${args.validCatIdx === idx ? "true" : "false"}
                    data-glossary-cat=${String(idx)}
                    @click=${() => args.callbacks.onSelectGlossaryCategory(idx)}
                  >
                    ${cat}
                  </button>
                `,
              )}
            `
            : html`
              <button
                type="button"
                class=${args.validPartIdx === null ? "kc-chip is-filter hb-cat-chip is-active" : "kc-chip is-filter hb-cat-chip"}
                aria-pressed=${args.validPartIdx === null ? "true" : "false"}
                data-chapter-part="all"
                @click=${() => args.callbacks.onSelectChapterPart?.(null)}
              >
                ${args.allLabel}
              </button>
              ${args.chapterParts.map(
                (part, idx) => html`
                  <button
                    type="button"
                    class=${args.validPartIdx === idx ? "kc-chip is-filter hb-cat-chip is-active" : "kc-chip is-filter hb-cat-chip"}
                    aria-pressed=${args.validPartIdx === idx ? "true" : "false"}
                    data-chapter-part=${String(idx)}
                    @click=${() => args.callbacks.onSelectChapterPart?.(idx)}
                  >
                    ${part.shortLabel}
                  </button>
                `,
              )}
            `
        }
      </div>
      <button
        type="button"
        class="fg-scroll-strip-btn fg-scroll-strip-btn-right hb-cat-scroll hb-cat-scroll-right"
        tabindex="-1"
        aria-label=${args.scrollRightLabel}
        @click=${() => args.callbacks.onScrollCategories(1)}
      >
        <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
      </button>
    </div>
  `;
}

function renderFooter(
  glossaryFooterHref: string | null,
  openGlossaryLabel: string,
  externalSuffix: string,
  legalNote: string,
): TemplateResult | typeof nothing {
  if (!glossaryFooterHref && !legalNote) return nothing;
  return html`
    <footer class="hb-footer">
      ${
        glossaryFooterHref
          ? renderExternalLink(glossaryFooterHref, openGlossaryLabel, {
              leadingIcon: "mdi:book-open-outline",
              className: "hb-footer-link",
              externalSuffix,
            })
          : nothing
      }
      ${
        legalNote
          ? html`
            <p class="hb-legal-note">
              <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
              <span>${legalNote}</span>
            </p>
          `
          : nothing
      }
    </footer>
  `;
}

export function renderChaptersTab({
  loc,
  handbookMode,
  search,
  chapterPartIdx = null,
  glossaryCategoryIdx,
  chapterAnchor = null,
  highlightedChapterNum = null,
  docsUrl,
  scrollLabels,
  callbacks,
}: ChaptersTabArgs): TemplateResult {
  const safeLoc = loc && typeof loc === "object" ? loc : undefined;
  const ui: Partial<FieldGuideUiStrings> =
    safeLoc?.ui && typeof safeLoc.ui === "object" ? safeLoc.ui : {};
  const uiTabs = ui.tabs && typeof ui.tabs === "object" ? ui.tabs : undefined;
  const isGlossary = handbookMode === "glossary";
  const query = typeof search === "string" ? search : "";
  const chapters = normalizeChapters(safeLoc?.chapters);
  const glossary = normalizeGlossary(safeLoc?.glossary);
  const chapterParts = getChapterParts(chapters);
  const categories = getGlossaryCategories(glossary);
  const validPartIdx = resolveValidIndex(chapterPartIdx, chapterParts.length);
  const activePart = validPartIdx !== null ? chapterParts[validPartIdx] : null;
  const validCatIdx = resolveValidIndex(glossaryCategoryIdx, categories.length);
  const activeCat = validCatIdx !== null ? categories[validCatIdx] : null;

  const localeTag = cleanText(safeLoc?.number_locale) || cleanText(safeLoc?.docs_lang);
  const dashSep = formatDashSep(localeTag);
  const chaptersTabLabel = uiText(uiTabs?.chapters, "Handbook");
  const placeholder = isGlossary
    ? uiText(ui.glossary_search_placeholder, "Search {count} glossary terms…").replaceAll(
        "{count}",
        String(glossary.length),
      )
    : uiText(ui.search_placeholder, "Filter chapters…");
  const chaptersBtnLabel = uiText(ui.hb_chapters, "Chapters ({count})").replaceAll(
    "{count}",
    String(chapters.length),
  );
  const glossaryBtnLabel = uiText(ui.hb_glossary, "Glossary ({count})").replaceAll(
    "{count}",
    String(glossary.length),
  );
  const chapterLinkLabel = uiText(ui.hb_chapter_link, "Open chapter");
  const readChapterLabel = uiText(ui.read_chapter, "Open chapter on GitHub");
  const openGlossaryLabel = uiText(ui.open_glossary, "Open full glossary on GitHub");
  const externalSuffix = cleanText(ui.external_link_suffix);
  const clearSearchLabel = uiText(ui.hb_search_clear, "Clear search");
  const resetFiltersLabel = uiText(ui.hb_reset_filters, "Reset filters");
  const allFilterLabel = uiText(ui.glossary_cat_all, "All");
  const legalNote = cleanText(ui.hb_legal_note);
  const scrollLeftLabel = uiText(scrollLabels?.left, "Scroll categories left");
  const scrollRightLabel = uiText(scrollLabels?.right, "Scroll categories right");
  const glossFile = cleanText(safeLoc?.glossary_file) || "glossary.md";
  const hasSearch = query.length > 0;
  const hasActiveFilter = hasSearch || (isGlossary ? validCatIdx !== null : validPartIdx !== null);

  let resultsTpl: TemplateResult | TemplateResult[];
  let matchedCount = 0;
  let totalCount = 0;

  if (isGlossary) {
    const sortedTerms = sortGlossaryAlphabetically(glossary, localeTag);
    const byCategory =
      activeCat !== null ? sortedTerms.filter((item) => item.cat === activeCat) : sortedTerms;
    const matchedTerms = filterAndRankBySearch(byCategory, query, (item) => ({
      titles: item.term,
      body: [item.def, item.cat].join(" "),
    }));
    matchedCount = matchedTerms.length;
    totalCount = glossary.length;
    resultsTpl =
      matchedTerms.length > 0
        ? renderGlossaryRows({
            terms: matchedTerms,
            activeCat,
            ui,
            externalSuffix,
            dashSep,
            docsUrl,
          })
        : renderEmptyState(
            uiText(ui.no_glossary_matches, "No matching glossary terms found."),
            hasActiveFilter,
            resetFiltersLabel,
            callbacks.onResetFilters,
          );
  } else {
    const byPart =
      activePart !== null ? chapters.filter((ch) => ch.part === activePart.label) : chapters;
    const matched = filterAndRankBySearch(byPart, query, (ch) => ({
      titles: [ch.title, ch.num, ch.num && ch.title ? `${ch.num} ${ch.title}` : ""].filter(Boolean),
      body: [ch.part, ch.partShort, ch.keywords, ...ch.points].join(" "),
    }));
    matchedCount = matched.length;
    totalCount = chapters.length;
    resultsTpl =
      matched.length > 0
        ? renderChapterRows({
            chapters: matched,
            showPartHeadings: query.trim().length === 0,
            chapterLinkLabel,
            readChapterLabel,
            externalSuffix,
            dashSep,
            chapterAnchor,
            highlightedChapterNum,
            docsUrl,
          })
        : renderEmptyState(
            uiText(ui.no_matches, "No matching chapters found."),
            hasActiveFilter,
            resetFiltersLabel,
            callbacks.onResetFilters,
          );
  }

  const showFilterStrip = isGlossary ? categories.length > 1 : chapterParts.length > 1;
  const glossaryFooterHref = isGlossary ? resolveSafeDocHref(docsUrl, glossFile) : null;

  return html`
    <section class="section-block hb-workspace">
      <search
        class="hb-toolbar"
        aria-label=${chaptersTabLabel}
        @keydown=${(ev: KeyboardEvent) => {
          if (isSearchEscape(ev, hasSearch)) {
            ev.preventDefault();
            ev.stopPropagation();
            callbacks.onClearSearch();
          }
        }}
      >
        <div class="kc-segmented hb-mode-seg" role="group" aria-label=${chaptersTabLabel}>
          <button
            type="button"
            class=${!isGlossary ? "kc-seg-btn hb-mode-btn is-active" : "kc-seg-btn hb-mode-btn"}
            aria-pressed=${!isGlossary ? "true" : "false"}
            data-hbmode="chapters"
            @click=${() => callbacks.onSelectHandbookMode("chapters")}
          >
            <ha-icon icon="mdi:book-open-page-variant-outline" aria-hidden="true"></ha-icon>
            <span>${chaptersBtnLabel}</span>
          </button>
          <button
            type="button"
            class=${isGlossary ? "kc-seg-btn hb-mode-btn is-active" : "kc-seg-btn hb-mode-btn"}
            aria-pressed=${isGlossary ? "true" : "false"}
            data-hbmode="glossary"
            @click=${() => callbacks.onSelectHandbookMode("glossary")}
          >
            <ha-icon icon="mdi:format-list-bulleted" aria-hidden="true"></ha-icon>
            <span>${glossaryBtnLabel}</span>
          </button>
        </div>
        ${renderSearchBox({
          id: "in-search",
          value: query,
          placeholder,
          clearLabel: clearSearchLabel,
          rowClass: "hb-search-row",
          clearDataAttr: "search",
          countDataAttr: "search",
          countText: `${matchedCount} / ${totalCount}`,
          onInput: (val) => callbacks.onSearchInput(val),
          onClear: () => callbacks.onClearSearch(),
        })}
      </search>
      ${
        showFilterStrip
          ? renderFilterStrip({
              isGlossary,
              groupLabel: isGlossary ? glossaryBtnLabel : chaptersBtnLabel,
              allLabel: allFilterLabel,
              scrollLeftLabel,
              scrollRightLabel,
              categories,
              validCatIdx,
              chapterParts,
              validPartIdx,
              callbacks,
            })
          : nothing
      }
      <div class="chapter-list" data-search-results>${resultsTpl}</div>
      ${renderFooter(glossaryFooterHref, openGlossaryLabel, externalSuffix, legalNote)}
    </section>
  `;
}
