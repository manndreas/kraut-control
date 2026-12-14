/**
 * Lit template renderer for the Searchable 11-Chapter Handbook & 54-Term Glossary tab.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { FieldGuideLocale, HandbookMode } from "../../types.ts";

export interface ChaptersTabCallbacks {
  onSelectHandbookMode: (mode: HandbookMode) => void;
  onSearchInput: (value: string) => void;
}

export interface ChaptersTabArgs {
  loc: FieldGuideLocale;
  handbookMode: HandbookMode;
  search: string;
  docsUrl: (file: string) => string;
  callbacks: ChaptersTabCallbacks;
}

export function countHandbookMatches({
  loc,
  handbookMode,
  search,
}: {
  loc: FieldGuideLocale;
  handbookMode: HandbookMode;
  search: string;
}): { matched: number; total: number } {
  const q = search.trim().toLowerCase();
  if (handbookMode === "glossary") {
    const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
    const matched = q
      ? glossary.filter((item) =>
          [item.term, item.def, item.cat].join(" ").toLowerCase().includes(q),
        )
      : glossary;
    return { matched: matched.length, total: glossary.length };
  }
  const chapters = Array.isArray(loc.chapters) ? loc.chapters : [];
  const matched = q
    ? chapters.filter((ch) =>
        [ch.num, ch.title, ch.keywords || "", ...(ch.points || [])]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : chapters;
  return { matched: matched.length, total: chapters.length };
}

export function renderChaptersTab({
  loc,
  handbookMode,
  search,
  docsUrl,
  callbacks,
}: ChaptersTabArgs): TemplateResult {
  const t = loc.ui;
  const isGlossary = handbookMode === "glossary";
  const placeholder = isGlossary
    ? t.glossary_search_placeholder
    : t.search_placeholder;
  const glossFile = loc.glossary_file || "glossary.md";
  const q = search.trim().toLowerCase();
  const counts = countHandbookMatches({ loc, handbookMode, search });

  let resultsTpl: TemplateResult | TemplateResult[];
  if (isGlossary) {
    const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
    const matchedTerms = glossary.filter((item) =>
      !q
        ? true
        : [item.term, item.def, item.cat].join(" ").toLowerCase().includes(q),
    );
    resultsTpl =
      matchedTerms.length > 0
        ? matchedTerms.map(
            (item) => html`
              <div class="chapter-card">
                <div class="chapter-head">
                  <strong>${item.term}</strong>
                  <span class="badge badge-soft">${item.cat}</span>
                </div>
                <p class="hint" style="margin: 4px 0 6px;">${item.def}</p>
                <a
                  class="link-btn"
                  href=${docsUrl(item.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${t.read_chapter} ↗</a
                >
              </div>
            `,
          )
        : html`<p class="hint">${t.no_glossary_matches}</p>`;
  } else {
    const chapters = Array.isArray(loc.chapters) ? loc.chapters : [];
    const matched = chapters.filter((ch) =>
      !q
        ? true
        : [ch.num, ch.title, ch.keywords || "", ...(ch.points || [])]
            .join(" ")
            .toLowerCase()
            .includes(q),
    );
    resultsTpl =
      matched.length > 0
        ? matched.map(
            (ch) => html`
              <div class="chapter-card">
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${ch.num}</span>
                    <strong>${ch.title}</strong>
                  </span>
                </div>
                <ul class="clean-list">
                  ${(ch.points || []).map((pt) => html`<li>${pt}</li>`)}
                </ul>
                <a
                  class="link-btn"
                  href=${docsUrl(ch.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${t.read_chapter} ↗</a
                >
              </div>
            `,
          )
        : html`<p class="hint">${t.no_matches}</p>`;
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
          ${t.hb_chapters}
        </button>
        <button
          type="button"
          class="pill ${isGlossary ? "active" : ""}"
          aria-pressed=${isGlossary ? "true" : "false"}
          data-hbmode="glossary"
          @click=${() => callbacks.onSelectHandbookMode("glossary")}
        >
          ${t.hb_glossary}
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
      <div class="chapter-grid" data-search-results>${resultsTpl}</div>
      ${isGlossary
        ? html`
            <p class="hint" style="margin-top: 10px;">
              <a
                class="link-btn"
                href=${docsUrl(glossFile)}
                target="_blank"
                rel="noopener noreferrer"
                >${t.open_glossary} ↗</a
              >
            </p>
          `
        : nothing}
    </div>
  `;
}
