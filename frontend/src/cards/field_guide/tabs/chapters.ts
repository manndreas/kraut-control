/**
 * Lit template renderer for the Searchable Handbook & Glossary tab.
 */

import { html, nothing, type TemplateResult } from "lit";

export { CHAPTERS_TAB_STYLES as TAB_STYLES } from "./styles_chapters.ts";

import { formatDashSep } from "../../../shared/format.ts";
import { matchesSearchTokens } from "../../../shared/search.ts";
import { renderExternalLink, renderSearchBox } from "../primitives.ts";
import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  GlossaryItem,
  HandbookChapter,
  HandbookMode,
} from "../types.ts";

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
  docsUrl: (file: string) => string;
  scrollLabels?: { left: string; right: string };
  callbacks: ChaptersTabCallbacks;
}

interface ChapterPartOption {
  readonly label: string;
  readonly shortLabel: string;
}

function getChapterParts(chapters: readonly HandbookChapter[]): ChapterPartOption[] {
  const seen = new Set<string>();
  const parts: ChapterPartOption[] = [];
  for (const ch of chapters) {
    if (ch.part && !seen.has(ch.part)) {
      seen.add(ch.part);
      parts.push({ label: ch.part, shortLabel: ch.part_short || ch.part });
    }
  }
  return parts;
}

function getGlossaryCategories(loc: FieldGuideLocale): string[] {
  const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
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
  items: readonly GlossaryItem[],
  numberLocale: string | undefined,
): GlossaryItem[] {
  const locale = numberLocale || "en";
  return [...items].sort((a, b) => a.term.localeCompare(b.term, locale, { sensitivity: "base" }));
}

const CHAPTER_ICONS: Record<string, string> = {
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

function chapterIcon(num: string): string {
  return CHAPTER_ICONS[num] || "mdi:book-open-page-variant-outline";
}

function glossarySourceInfo(
  file: string,
  term: string,
  t: FieldGuideUiStrings,
  dashSep: string,
): { shortLabel: string; ariaLabel: string } {
  const m = /^(\d{2})-/.exec(file || "");
  if (m) {
    const shortLabel = t.hb_chapter_short.replace("{num}", m[1]);
    return {
      shortLabel,
      ariaLabel: `${term}${dashSep}${t.read_chapter} (${shortLabel})`,
    };
  }
  const shortLabel = t.hb_glossary_short;
  return {
    shortLabel,
    ariaLabel: `${term}${dashSep}${t.open_glossary}`,
  };
}

export function renderChaptersTab({
  loc,
  handbookMode,
  search,
  chapterPartIdx = null,
  glossaryCategoryIdx,
  docsUrl,
  scrollLabels,
  callbacks,
}: ChaptersTabArgs): TemplateResult {
  const t = loc.ui;
  const isGlossary = handbookMode === "glossary";
  const chapters = Array.isArray(loc.chapters) ? loc.chapters : [];
  const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
  const chapterParts = getChapterParts(chapters);
  const categories = getGlossaryCategories(loc);
  const validPartIdx =
    chapterPartIdx !== null && chapterPartIdx >= 0 && chapterPartIdx < chapterParts.length
      ? chapterPartIdx
      : null;
  const activePart = validPartIdx !== null ? chapterParts[validPartIdx] : null;
  const validCatIdx =
    glossaryCategoryIdx !== null &&
    glossaryCategoryIdx >= 0 &&
    glossaryCategoryIdx < categories.length
      ? glossaryCategoryIdx
      : null;
  const activeCat = validCatIdx !== null ? categories[validCatIdx] : null;

  const placeholder = isGlossary
    ? t.glossary_search_placeholder.replace("{count}", String(glossary.length))
    : t.search_placeholder;
  const chaptersBtnLabel = t.hb_chapters.replace("{count}", String(chapters.length));
  const glossaryBtnLabel = t.hb_glossary.replace("{count}", String(glossary.length));
  const chapterLinkLabel = t.hb_chapter_link;
  const clearSearchLabel = t.hb_search_clear;
  const resetFiltersLabel = t.hb_reset_filters;
  const scrollLeftLabel = scrollLabels?.left || "Scroll categories left";
  const scrollRightLabel = scrollLabels?.right || "Scroll categories right";
  const glossFile = loc.glossary_file || "glossary.md";
  const hasSearch = search.length > 0;
  const hasActiveFilter = hasSearch || (isGlossary ? validCatIdx !== null : validPartIdx !== null);

  const renderEmpty = (message: string): TemplateResult => html`
    <div class="kc-empty-state hb-empty-state">
      <div class="hb-empty-msg">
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
              @click=${() => callbacks.onResetFilters()}
            >
              <ha-icon icon="mdi:filter-remove-outline" aria-hidden="true"></ha-icon>
              <span>${resetFiltersLabel}</span>
            </button>
          `
          : nothing
      }
    </div>
  `;

  let resultsTpl: TemplateResult | TemplateResult[];
  let matchedCount = 0;
  let totalCount = 0;
  if (isGlossary) {
    const sortedTerms = sortGlossaryAlphabetically(glossary, loc.number_locale);
    const matchedTerms = sortedTerms.filter((item) => {
      if (activeCat && item.cat !== activeCat) return false;
      return matchesSearchTokens([item.term, item.def, item.cat].join(" "), search);
    });
    matchedCount = matchedTerms.length;
    totalCount = glossary.length;
    resultsTpl =
      matchedTerms.length > 0
        ? matchedTerms.map((item) => {
            const src = glossarySourceInfo(
              item.file,
              item.term,
              t,
              formatDashSep(loc.number_locale),
            );
            const showCatBadge = activeCat === null && Boolean(item.cat);
            return html`
              <article
                class="glossary-row ${showCatBadge ? "has-cat" : ""}"
                data-glossary-term=${item.term}
              >
                <strong class="glossary-term">${item.term}</strong>
                ${showCatBadge ? html`<span class="kc-chip is-compact is-muted hb-cat-badge">${item.cat}</span>` : nothing}
                ${renderExternalLink(docsUrl(item.file), src.shortLabel, {
                  leadingIcon: "mdi:book-open-outline",
                  className: "glossary-row-link",
                  title: src.ariaLabel,
                  ariaLabel: src.ariaLabel,
                  externalSuffix: t.external_link_suffix,
                })}
                <p class="glossary-def">${item.def}</p>
              </article>
            `;
          })
        : renderEmpty(t.no_glossary_matches);
  } else {
    const matched = chapters.filter((ch) => {
      if (activePart && ch.part !== activePart.label) return false;
      return matchesSearchTokens(
        [ch.num, ch.part || "", ch.title, ch.keywords || "", ...(ch.points || [])].join(" "),
        search,
      );
    });
    matchedCount = matched.length;
    totalCount = chapters.length;
    if (matched.length > 0) {
      const rows: TemplateResult[] = [];
      let currentPart: string | undefined;
      for (const ch of matched) {
        if (ch.part && ch.part !== currentPart) {
          currentPart = ch.part;
          rows.push(html`
            <h3 class="chapter-part-heading" data-chapter-part-heading=${ch.part}>${ch.part}</h3>
          `);
        }
        rows.push(html`
          <article class="chapter-row" data-chapter-num=${ch.num}>
            <span class="chapter-icon-wrap" aria-hidden="true">
              <ha-icon icon=${chapterIcon(ch.num)}></ha-icon>
            </span>
            <span class="chapter-heading">
              <span class="chapter-num">${ch.num}</span>
              <span class="chapter-sep" aria-hidden="true">·</span>
              <strong class="chapter-title">${ch.title}</strong>
            </span>
            ${renderExternalLink(docsUrl(ch.file), chapterLinkLabel, {
              className: "chapter-link",
              title: t.read_chapter,
              ariaLabel: `${ch.num} ${ch.title}${formatDashSep(loc.number_locale)}${t.read_chapter}`,
              externalSuffix: t.external_link_suffix,
            })}
            <ul class="chapter-points">
              ${(ch.points || []).map((pt) => html`<li>${pt}</li>`)}
            </ul>
          </article>
        `);
      }
      resultsTpl = rows;
    } else {
      resultsTpl = renderEmpty(t.no_matches);
    }
  }

  const showFilterStrip = isGlossary ? categories.length > 1 : chapterParts.length > 1;

  return html`
    <div class="section-block hb-workspace">
      <div class="hb-toolbar">
        <div class="kc-segmented hb-mode-seg" role="group" aria-label=${t.tabs.chapters}>
          <button
            type="button"
            class="kc-seg-btn hb-mode-btn ${!isGlossary ? "is-active" : ""}"
            aria-pressed=${!isGlossary ? "true" : "false"}
            data-hbmode="chapters"
            @click=${() => callbacks.onSelectHandbookMode("chapters")}
          >
            <ha-icon icon="mdi:book-open-page-variant-outline" aria-hidden="true"></ha-icon>
            <span>${chaptersBtnLabel}</span>
          </button>
          <button
            type="button"
            class="kc-seg-btn hb-mode-btn ${isGlossary ? "is-active" : ""}"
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
          value: search,
          placeholder,
          clearLabel: clearSearchLabel,
          rowClass: "hb-search-row",
          clearDataAttr: "search",
          countDataAttr: "search",
          countText: `${matchedCount} / ${totalCount}`,
          onInput: (val) => callbacks.onSearchInput(val),
          onClear: () => callbacks.onClearSearch(),
        })}
      </div>
      ${
        showFilterStrip
          ? html`
            <div class="fg-scroll-strip fg-scroll-strip-mobile-only hb-cat-strip-wrap">
              <button
                type="button"
                class="fg-scroll-strip-btn fg-scroll-strip-btn-left hb-cat-scroll hb-cat-scroll-left"
                tabindex="-1"
                aria-label=${scrollLeftLabel}
                @click=${() => callbacks.onScrollCategories(-1)}
              >
                <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
              </button>
              <div
                class="glossary-cat-pills"
                role="group"
                aria-label=${isGlossary ? glossaryBtnLabel : chaptersBtnLabel}
                @scroll=${() => callbacks.onCategoryScroll()}
              >
                ${
                  isGlossary
                    ? html`
                      <button
                        type="button"
                        class="kc-chip is-filter hb-cat-chip ${validCatIdx === null ? "is-active" : ""}"
                        aria-pressed=${validCatIdx === null ? "true" : "false"}
                        data-glossary-cat="all"
                        @click=${() => callbacks.onSelectGlossaryCategory(null)}
                      >
                        ${t.glossary_cat_all}
                      </button>
                      ${categories.map(
                        (cat, idx) => html`
                          <button
                            type="button"
                            class="kc-chip is-filter hb-cat-chip ${validCatIdx === idx ? "is-active" : ""}"
                            aria-pressed=${validCatIdx === idx ? "true" : "false"}
                            data-glossary-cat=${String(idx)}
                            @click=${() => callbacks.onSelectGlossaryCategory(idx)}
                          >
                            ${cat}
                          </button>
                        `,
                      )}
                    `
                    : html`
                      <button
                        type="button"
                        class="kc-chip is-filter hb-cat-chip ${validPartIdx === null ? "is-active" : ""}"
                        aria-pressed=${validPartIdx === null ? "true" : "false"}
                        data-chapter-part="all"
                        @click=${() => callbacks.onSelectChapterPart?.(null)}
                      >
                        ${t.glossary_cat_all}
                      </button>
                      ${chapterParts.map(
                        (part, idx) => html`
                          <button
                            type="button"
                            class="kc-chip is-filter hb-cat-chip ${validPartIdx === idx ? "is-active" : ""}"
                            aria-pressed=${validPartIdx === idx ? "true" : "false"}
                            data-chapter-part=${String(idx)}
                            @click=${() => callbacks.onSelectChapterPart?.(idx)}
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
                aria-label=${scrollRightLabel}
                @click=${() => callbacks.onScrollCategories(1)}
              >
                <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
              </button>
            </div>
          `
          : nothing
      }
      <div class="chapter-list" data-search-results>${resultsTpl}</div>
      ${
        isGlossary || t.hb_legal_note
          ? html`
            <div class="hb-footer">
              ${
                isGlossary
                  ? renderExternalLink(docsUrl(glossFile), t.open_glossary, {
                      leadingIcon: "mdi:book-open-outline",
                      className: "hb-footer-link",
                      externalSuffix: t.external_link_suffix,
                    })
                  : nothing
              }
              ${
                t.hb_legal_note
                  ? html`
                    <p class="hb-legal-note">
                      <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                      <span>${t.hb_legal_note}</span>
                    </p>
                  `
                  : nothing
              }
            </div>
          `
          : nothing
      }
    </div>
  `;
}
