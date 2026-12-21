/**
 * Lit template renderer for the Searchable 11-Chapter Handbook & 80-Term Glossary tab.
 */

import { html, nothing, type TemplateResult } from "lit";

export { CHAPTERS_TAB_STYLES as TAB_STYLES } from "./styles_chapters.ts";

import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  GlossaryItem,
  HandbookMode,
} from "../../../types.ts";

export interface ChaptersTabCallbacks {
  onSelectHandbookMode: (mode: HandbookMode) => void;
  onSearchInput: (value: string) => void;
  onClearSearch: () => void;
  onResetFilters: () => void;
  onSelectGlossaryCategory: (categoryIdx: number | null) => void;
  onScrollCategories: (direction: -1 | 1) => void;
  onCategoryScroll: () => void;
}

export interface ChaptersTabArgs {
  loc: FieldGuideLocale;
  handbookMode: HandbookMode;
  search: string;
  glossaryCategoryIdx: number | null;
  docsUrl: (file: string) => string;
  scrollLabels?: { left: string; right: string };
  callbacks: ChaptersTabCallbacks;
}

/**
 * Normalize text so hyphen/dash/slash/space variants match identically
 * (e.g., "Pre-Dark-Purge" == "Pre-Dark Purge", "60-60" == "60/60").
 */
export function normalizeSearchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[-–—_/\u00a0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function foldUmlautsAndDiacritics(raw: string): string {
  return raw
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function stripDiacriticsOnly(raw: string): string {
  return raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function matchesSearchQuery(haystack: string, rawQuery: string): boolean {
  const q = normalizeSearchText(rawQuery);
  if (!q) return true;
  const normHay = normalizeSearchText(haystack);
  if (normHay.includes(q)) return true;
  // Match both German digraph folding ("ü" -> "ue") and plain ASCII stripping ("ü" -> "u")
  // so users typing either "blueten" or "bluten" find "Blüten".
  const qFolded = foldUmlautsAndDiacritics(q);
  if (foldUmlautsAndDiacritics(normHay).includes(qFolded)) return true;
  const qStripped = stripDiacriticsOnly(q);
  return stripDiacriticsOnly(normHay).includes(qStripped);
}

export function getGlossaryCategories(loc: FieldGuideLocale): string[] {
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

export function sortGlossaryAlphabetically(
  items: readonly GlossaryItem[],
  numberLocale: string | undefined,
): GlossaryItem[] {
  const locale = numberLocale || "en";
  return [...items].sort((a, b) => a.term.localeCompare(b.term, locale, { sensitivity: "base" }));
}

export function countHandbookMatches({
  loc,
  handbookMode,
  search,
  glossaryCategoryIdx = null,
}: {
  loc: FieldGuideLocale;
  handbookMode: HandbookMode;
  search: string;
  glossaryCategoryIdx?: number | null;
}): { matched: number; total: number } {
  if (handbookMode === "glossary") {
    const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
    const cats = getGlossaryCategories(loc);
    const activeCat =
      glossaryCategoryIdx !== null && glossaryCategoryIdx >= 0 && glossaryCategoryIdx < cats.length
        ? cats[glossaryCategoryIdx]
        : null;
    const matched = glossary.filter((item) => {
      if (activeCat && item.cat !== activeCat) return false;
      return matchesSearchQuery([item.term, item.def, item.cat].join(" "), search);
    });
    return { matched: matched.length, total: glossary.length };
  }
  const chapters = Array.isArray(loc.chapters) ? loc.chapters : [];
  const matched = chapters.filter((ch) =>
    matchesSearchQuery(
      [ch.num, ch.title, ch.keywords || "", ...(ch.points || [])].join(" "),
      search,
    ),
  );
  return { matched: matched.length, total: chapters.length };
}

const CHAPTER_ICONS: Record<string, string> = {
  "00": "mdi:floor-plan",
  "01": "mdi:dna",
  "02": "mdi:white-balance-sunny",
  "03": "mdi:thermometer-water",
  "04": "mdi:pot-outline",
  "05": "mdi:flask-outline",
  "06": "mdi:content-cut",
  "07": "mdi:shield-bug-outline",
  "08": "mdi:bottle-tonic-outline",
  "09": "mdi:microscope",
  "10": "mdi:function-variant",
};

function chapterIcon(num: string): string {
  return CHAPTER_ICONS[num] || "mdi:book-open-page-variant-outline";
}

function glossarySourceInfo(
  file: string,
  term: string,
  t: FieldGuideUiStrings,
): { shortLabel: string; ariaLabel: string } {
  const m = /^(\d{2})-/.exec(file || "");
  if (m) {
    const shortLabel = (t.hb_chapter_short || "Ch. {num}").replace("{num}", m[1]);
    return {
      shortLabel,
      ariaLabel: `${term} — ${t.read_chapter} (${shortLabel})`,
    };
  }
  const shortLabel = t.hb_glossary_short || "Glossary";
  return {
    shortLabel,
    ariaLabel: `${term} — ${t.open_glossary}`,
  };
}

function renderExternalLinkContent(label: string, leadingIcon: string | null): TemplateResult {
  const trimmed = label.trim();
  const splitAt = trimmed.lastIndexOf(" ");
  const head = splitAt > 0 ? trimmed.slice(0, splitAt + 1) : "";
  const tail = splitAt > 0 ? trimmed.slice(splitAt + 1) : trimmed;
  return html`
    ${
      leadingIcon
        ? html`<ha-icon class="hb-link-icon" icon=${leadingIcon} aria-hidden="true"></ha-icon>`
        : nothing
    }${head}<span class="hb-link-tail">${tail}<ha-icon
      class="hb-ext-icon"
      icon="mdi:open-in-new"
      aria-hidden="true"
    ></ha-icon></span>
  `;
}

export function renderChaptersTab({
  loc,
  handbookMode,
  search,
  glossaryCategoryIdx,
  docsUrl,
  scrollLabels,
  callbacks,
}: ChaptersTabArgs): TemplateResult {
  const t = loc.ui;
  const isGlossary = handbookMode === "glossary";
  const chapters = Array.isArray(loc.chapters) ? loc.chapters : [];
  const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
  const categories = getGlossaryCategories(loc);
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
  const chapterLinkLabel = t.hb_chapter_link || t.read_chapter;
  const clearSearchLabel = t.hb_search_clear || "Clear search";
  const resetFiltersLabel = t.hb_reset_filters || "Reset filters";
  const scrollLeftLabel = scrollLabels?.left || "Scroll categories left";
  const scrollRightLabel = scrollLabels?.right || "Scroll categories right";
  const glossFile = loc.glossary_file || "glossary.md";
  const hasSearch = search.length > 0;
  const hasActiveFilter = hasSearch || (isGlossary && validCatIdx !== null);
  const counts = countHandbookMatches({
    loc,
    handbookMode,
    search,
    glossaryCategoryIdx: validCatIdx,
  });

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
  if (isGlossary) {
    const sortedTerms = sortGlossaryAlphabetically(glossary, loc.number_locale);
    const matchedTerms = sortedTerms.filter((item) => {
      if (activeCat && item.cat !== activeCat) return false;
      return matchesSearchQuery([item.term, item.def, item.cat].join(" "), search);
    });
    resultsTpl =
      matchedTerms.length > 0
        ? matchedTerms.map((item) => {
            const src = glossarySourceInfo(item.file, item.term, t);
            const showCatBadge = activeCat === null && Boolean(item.cat);
            return html`
              <article
                class="glossary-row ${showCatBadge ? "has-cat" : ""}"
                data-glossary-term=${item.term}
              >
                <strong class="glossary-term">${item.term}</strong>
                ${showCatBadge ? html`<span class="hb-cat-badge">${item.cat}</span>` : nothing}
                <a
                  class="hb-ext-link glossary-row-link"
                  href=${docsUrl(item.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title=${src.ariaLabel}
                  aria-label=${src.ariaLabel}
                >
                  ${renderExternalLinkContent(src.shortLabel, "mdi:book-open-outline")}
                </a>
                <p class="glossary-def">${item.def}</p>
              </article>
            `;
          })
        : renderEmpty(t.no_glossary_matches);
  } else {
    const matched = chapters.filter((ch) =>
      matchesSearchQuery(
        [ch.num, ch.title, ch.keywords || "", ...(ch.points || [])].join(" "),
        search,
      ),
    );
    resultsTpl =
      matched.length > 0
        ? matched.map(
            (ch) => html`
              <article class="chapter-row" data-chapter-num=${ch.num}>
                <span class="chapter-icon-wrap" aria-hidden="true">
                  <ha-icon icon=${chapterIcon(ch.num)}></ha-icon>
                </span>
                <span class="chapter-heading">
                  <span class="chapter-num">${ch.num}</span>
                  <span class="chapter-sep" aria-hidden="true">·</span>
                  <strong class="chapter-title">${ch.title}</strong>
                </span>
                <a
                  class="hb-ext-link chapter-link"
                  href=${docsUrl(ch.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title=${t.read_chapter}
                  aria-label=${`${ch.num} ${ch.title} — ${t.read_chapter}`}
                >
                  ${renderExternalLinkContent(chapterLinkLabel, null)}
                </a>
                <ul class="chapter-points">
                  ${(ch.points || []).map((pt) => html`<li>${pt}</li>`)}
                </ul>
              </article>
            `,
          )
        : renderEmpty(t.no_matches);
  }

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
        <div class="hb-search-row">
          <div class="hb-search-wrap">
            <ha-icon class="hb-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
            <input
              id="in-search"
              class="kc-input hb-search-input ${hasSearch ? "has-clear" : ""}"
              type="search"
              aria-label=${placeholder}
              placeholder=${placeholder}
              .value=${search}
              @input=${(ev: Event) => {
                const input = ev.target as HTMLInputElement | null;
                if (input) callbacks.onSearchInput(input.value);
              }}
            />
            ${
              hasSearch
                ? html`
                  <button
                    type="button"
                    class="hb-search-clear"
                    data-search-clear
                    aria-label=${clearSearchLabel}
                    title=${clearSearchLabel}
                    @click=${() => callbacks.onClearSearch()}
                  >
                    <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                  </button>
                `
                : nothing
            }
          </div>
          <span class="hb-search-count" data-search-count aria-live="polite">
            ${counts.matched} / ${counts.total}
          </span>
        </div>
      </div>
      ${
        isGlossary && categories.length > 1
          ? html`
            <div class="hb-cat-strip-wrap">
              <button
                type="button"
                class="hb-cat-scroll hb-cat-scroll-left"
                tabindex="-1"
                aria-label=${scrollLeftLabel}
                @click=${() => callbacks.onScrollCategories(-1)}
              >
                <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
              </button>
              <div
                class="glossary-cat-pills"
                role="group"
                aria-label=${glossaryBtnLabel}
                @scroll=${() => callbacks.onCategoryScroll()}
              >
                <button
                  type="button"
                  class="hb-cat-chip ${validCatIdx === null ? "is-active" : ""}"
                  aria-pressed=${validCatIdx === null ? "true" : "false"}
                  data-glossary-cat="all"
                  @click=${() => callbacks.onSelectGlossaryCategory(null)}
                >
                  ${t.glossary_cat_all || "All"}
                </button>
                ${categories.map(
                  (cat, idx) => html`
                    <button
                      type="button"
                      class="hb-cat-chip ${validCatIdx === idx ? "is-active" : ""}"
                      aria-pressed=${validCatIdx === idx ? "true" : "false"}
                      data-glossary-cat=${String(idx)}
                      @click=${() => callbacks.onSelectGlossaryCategory(idx)}
                    >
                      ${cat}
                    </button>
                  `,
                )}
              </div>
              <button
                type="button"
                class="hb-cat-scroll hb-cat-scroll-right"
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
        isGlossary
          ? html`
            <div class="hb-footer">
              <a
                class="hb-ext-link hb-footer-link"
                href=${docsUrl(glossFile)}
                target="_blank"
                rel="noopener noreferrer"
              >
                ${renderExternalLinkContent(t.open_glossary, "mdi:book-open-outline")}
              </a>
            </div>
          `
          : nothing
      }
    </div>
  `;
}
