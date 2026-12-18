/**
 * Lit template renderer for the Searchable 11-Chapter Handbook & 80-Term Glossary tab.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { FieldGuideLocale, GlossaryItem, HandbookMode } from "../../types.ts";

export interface ChaptersTabCallbacks {
  onSelectHandbookMode: (mode: HandbookMode) => void;
  onSearchInput: (value: string) => void;
  onSelectGlossaryCategory: (categoryIdx: number | null) => void;
}

export interface ChaptersTabArgs {
  loc: FieldGuideLocale;
  handbookMode: HandbookMode;
  search: string;
  glossaryCategoryIdx: number | null;
  docsUrl: (file: string) => string;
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

export function renderChaptersTab({
  loc,
  handbookMode,
  search,
  glossaryCategoryIdx,
  docsUrl,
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
  const glossFile = loc.glossary_file || "glossary.md";
  const counts = countHandbookMatches({
    loc,
    handbookMode,
    search,
    glossaryCategoryIdx: validCatIdx,
  });

  let resultsTpl: TemplateResult | TemplateResult[];
  if (isGlossary) {
    const sortedTerms = sortGlossaryAlphabetically(glossary, loc.number_locale);
    const matchedTerms = sortedTerms.filter((item) => {
      if (activeCat && item.cat !== activeCat) return false;
      return matchesSearchQuery([item.term, item.def, item.cat].join(" "), search);
    });
    resultsTpl =
      matchedTerms.length > 0
        ? matchedTerms.map(
            (item) => html`
              <article class="glossary-row" data-glossary-term=${item.term}>
                <div class="glossary-row-head">
                  <div class="glossary-row-title">
                    <strong class="glossary-term">${item.term}</strong>
                    <span class="badge badge-soft">${item.cat}</span>
                  </div>
                  <a
                    class="link-btn glossary-row-link"
                    href=${docsUrl(item.file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    >${t.read_chapter} ↗</a
                  >
                </div>
                <p class="glossary-def">${item.def}</p>
              </article>
            `,
          )
        : html`<p class="hint" style="padding: 10px 0;">${t.no_glossary_matches}</p>`;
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
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${ch.num}</span>
                    <strong>${ch.title}</strong>
                  </span>
                  <a
                    class="link-btn"
                    href=${docsUrl(ch.file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    >${t.read_chapter} ↗</a
                  >
                </div>
                <ul class="clean-list chapter-points">
                  ${(ch.points || []).map((pt) => html`<li>${pt}</li>`)}
                </ul>
              </article>
            `,
          )
        : html`<p class="hint" style="padding: 10px 0;">${t.no_matches}</p>`;
  }

  return html`
    <div class="section-block">
      <div class="pill-row" style="margin-bottom: 10px;">
        <button
          type="button"
          class="pill ${!isGlossary ? "active" : ""}"
          aria-pressed=${!isGlossary ? "true" : "false"}
          data-hbmode="chapters"
          @click=${() => callbacks.onSelectHandbookMode("chapters")}
        >
          ${chaptersBtnLabel}
        </button>
        <button
          type="button"
          class="pill ${isGlossary ? "active" : ""}"
          aria-pressed=${isGlossary ? "true" : "false"}
          data-hbmode="glossary"
          @click=${() => callbacks.onSelectHandbookMode("glossary")}
        >
          ${glossaryBtnLabel}
        </button>
      </div>
      <div class="search-bar-row">
        <input
          id="in-search"
          class="search-input"
          type="search"
          aria-label=${placeholder}
          placeholder=${placeholder}
          .value=${search}
          @input=${(ev: Event) => {
            const input = ev.target as HTMLInputElement | null;
            if (input) callbacks.onSearchInput(input.value);
          }}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${counts.matched} / ${counts.total}
        </span>
      </div>
      ${
        isGlossary && categories.length > 1
          ? html`
            <div
              class="glossary-cat-pills"
              role="group"
              aria-label=${t.hb_glossary.replace("{count}", String(glossary.length))}
            >
              <button
                type="button"
                class="mini-btn ${validCatIdx === null ? "active" : ""}"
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
                    class="mini-btn ${validCatIdx === idx ? "active" : ""}"
                    aria-pressed=${validCatIdx === idx ? "true" : "false"}
                    data-glossary-cat=${String(idx)}
                    @click=${() => callbacks.onSelectGlossaryCategory(idx)}
                  >
                    ${cat}
                  </button>
                `,
              )}
            </div>
          `
          : nothing
      }
      <div class="chapter-list" data-search-results>${resultsTpl}</div>
      ${
        isGlossary
          ? html`
            <p class="hint" style="margin-top: 12px;">
              <a
                class="link-btn"
                href=${docsUrl(glossFile)}
                target="_blank"
                rel="noopener noreferrer"
                >${t.open_glossary} ↗</a
              >
            </p>
          `
          : nothing
      }
    </div>
  `;
}
