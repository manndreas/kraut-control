/**
 * Comprehensive unit, accessibility, security, and robustness tests for
 * `frontend/src/cards/field_guide/tabs/chapters.ts`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  type ChaptersTabArgs,
  type ChaptersTabCallbacks,
  renderChaptersTab,
  TAB_STYLES,
} from "../src/cards/field_guide/tabs/chapters.ts";
import { CHAPTERS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_chapters.ts";
import type { FieldGuideLocale, HandbookMode } from "../src/cards/field_guide/types.ts";

const LOCALE_DIR = path.resolve(
  import.meta.dirname,
  "../../custom_components/kraut_control/locale/field_guide",
);
const EN_LOCALE = JSON.parse(
  fs.readFileSync(path.join(LOCALE_DIR, "en.json"), "utf8"),
) as FieldGuideLocale;
const DE_LOCALE = JSON.parse(
  fs.readFileSync(path.join(LOCALE_DIR, "de.json"), "utf8"),
) as FieldGuideLocale;

const GITHUB_DOCS_BASE = "https://github.com/manndreas/kraut-control/blob/main/docs/guide";

function makeCallbacks(overrides: Partial<ChaptersTabCallbacks> = {}): ChaptersTabCallbacks {
  return {
    onSelectHandbookMode: vi.fn(),
    onSearchInput: vi.fn(),
    onClearSearch: vi.fn(),
    onResetFilters: vi.fn(),
    onSelectChapterPart: vi.fn(),
    onSelectGlossaryCategory: vi.fn(),
    onScrollCategories: vi.fn(),
    onCategoryScroll: vi.fn(),
    ...overrides,
  };
}

function renderTab(overrides: Partial<ChaptersTabArgs> = {}): {
  host: HTMLDivElement;
  callbacks: ChaptersTabCallbacks;
} {
  const callbacks = overrides.callbacks ?? makeCallbacks();
  const loc = "loc" in overrides ? (overrides.loc as FieldGuideLocale) : EN_LOCALE;
  const docsLang = loc?.docs_lang || "en";
  const tpl: TemplateResult = renderChaptersTab({
    loc,
    handbookMode: "chapters",
    search: "",
    chapterPartIdx: null,
    glossaryCategoryIdx: null,
    docsUrl: (file) => `${GITHUB_DOCS_BASE}/${docsLang}/${file}`,
    ...overrides,
    callbacks,
  });
  const host = document.createElement("div");
  render(tpl, host);
  return { host, callbacks };
}

function normalizeWs(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

describe("field_guide/tabs/chapters.ts exports, semantic landmarks, headings, and roles", () => {
  it("re-exports CHAPTERS_TAB_STYLES as TAB_STYLES", () => {
    expect(TAB_STYLES).toBe(CHAPTERS_TAB_STYLES);
  });

  it("renders semantic <section>, <search> toolbar, part <h3> + chapter aria-level=4 headings, and programmatic deep-link focus hooks", () => {
    const { host } = renderTab({ loc: EN_LOCALE, handbookMode: "chapters" });

    const section = host.querySelector("section.section-block.hb-workspace");
    assert.ok(section);
    // Unlabeled <section> avoids creating an unnecessary region landmark while scoping <footer>.
    expect(section.getAttribute("aria-label")).toBeNull();
    expect(section.getAttribute("aria-labelledby")).toBeNull();

    const searchLandmark = host.querySelector("search.hb-toolbar");
    assert.ok(searchLandmark);
    expect(searchLandmark.getAttribute("aria-label")).toBe("Handbook");

    const partHeadings = host.querySelectorAll("h3.chapter-part-heading");
    expect(partHeadings.length).toBe(3);

    const rows = Array.from(host.querySelectorAll<HTMLElement>("article.chapter-row"));
    expect(rows.length).toBe(16);
    for (const [idx, row] of rows.entries()) {
      const heading = row.querySelector<HTMLElement>(".chapter-heading");
      assert.ok(heading);
      expect(heading.id).toBe(`hb-ch-heading-${idx}`);
      expect(row.getAttribute("aria-labelledby")).toBe(heading.id);
      expect(heading.getAttribute("role")).toBe("heading");
      expect(heading.getAttribute("aria-level")).toBe("4");
      expect(heading.getAttribute("tabindex")).toBe("-1");
      expect(row.querySelector(".chapter-icon-wrap")?.getAttribute("aria-hidden")).toBe("true");
      expect(row.querySelector(".chapter-sep")?.getAttribute("aria-hidden")).toBe("true");
    }

    const footer = host.querySelector("footer.hb-footer");
    assert.ok(footer);
    expect(footer.querySelector(".hb-legal-note")).not.toBeNull();
    expect(footer.querySelector(".hb-footer-link")).toBeNull();
  });

  it("uses aria-level=3 for chapter headings without parts and handles partial chapter fields cleanly", () => {
    const customLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: { ...EN_LOCALE.ui, hb_legal_note: "" },
      chapters: [
        { num: "01", title: "Basics Only", file: "01-basics.md" },
        { num: "", title: "Unnumbered Chapter", file: "guide.md", points: ["Point A"] },
        { num: "99", title: "", file: "99-extra.md", points: ["   ", ""] },
      ],
    };
    const { host } = renderTab({ loc: customLoc, handbookMode: "chapters" });

    expect(host.querySelectorAll("h3.chapter-part-heading").length).toBe(0);
    // Without legal note in Chapters mode, footer is completely omitted.
    expect(host.querySelector("footer.hb-footer")).toBeNull();

    const rows = Array.from(host.querySelectorAll<HTMLElement>("article.chapter-row"));
    expect(rows.length).toBe(3);

    // Row 0: num + title, no points -> omits empty <ul>.
    expect(rows[0].getAttribute("data-chapter-num")).toBe("01");
    expect(rows[0].querySelector(".chapter-heading")?.getAttribute("aria-level")).toBe("3");
    expect(rows[0].querySelector(".chapter-sep")).not.toBeNull();
    expect(rows[0].querySelector("ul.chapter-points")).toBeNull();

    // Row 1: title only -> omits data-chapter-num, .chapter-num, and .chapter-sep; keeps <ul>.
    expect(rows[1].hasAttribute("data-chapter-num")).toBe(false);
    expect(rows[1].querySelector(".chapter-num")).toBeNull();
    expect(rows[1].querySelector(".chapter-sep")).toBeNull();
    expect(rows[1].querySelector(".chapter-title")?.textContent).toBe("Unnumbered Chapter");
    expect(rows[1].querySelectorAll("ul.chapter-points li").length).toBe(1);

    // Row 2: num only, blank-only points -> omits .chapter-sep, .chapter-title, and empty <ul>.
    expect(rows[2].getAttribute("data-chapter-num")).toBe("99");
    expect(rows[2].querySelector(".chapter-num")?.textContent).toBe("99");
    expect(rows[2].querySelector(".chapter-sep")).toBeNull();
    expect(rows[2].querySelector(".chapter-title")).toBeNull();
    expect(rows[2].querySelector("ul.chapter-points")).toBeNull();
  });

  it("renders glossary rows with ARIA term/definition roles, labelled articles, and omits empty definitions", () => {
    const customLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      glossary: [
        { term: "VPD", cat: "Climate", def: "Vapor pressure deficit.", file: "04-climate.md" },
        { term: "NoDef", cat: "", def: "   ", file: "glossary.md" },
      ],
    };
    const { host } = renderTab({ loc: customLoc, handbookMode: "glossary" });

    const rows = Array.from(host.querySelectorAll<HTMLElement>("article.glossary-row"));
    expect(rows.length).toBe(2);

    // Alphabetical order: NoDef before VPD.
    const noDefRow = rows[0];
    expect(noDefRow.getAttribute("data-glossary-term")).toBe("NoDef");
    expect(noDefRow.classList.contains("has-cat")).toBe(false);
    const noDefTerm = noDefRow.querySelector<HTMLElement>(".glossary-term");
    assert.ok(noDefTerm);
    expect(noDefTerm.getAttribute("role")).toBe("term");
    expect(noDefRow.getAttribute("aria-labelledby")).toBe(noDefTerm.id);
    expect(noDefRow.querySelector(".hb-cat-badge")).toBeNull();
    expect(noDefRow.querySelector(".glossary-def")).toBeNull();

    const vpdRow = rows[1];
    expect(vpdRow.getAttribute("data-glossary-term")).toBe("VPD");
    expect(vpdRow.classList.contains("has-cat")).toBe(true);
    const vpdTerm = vpdRow.querySelector<HTMLElement>(".glossary-term");
    const vpdDef = vpdRow.querySelector<HTMLElement>(".glossary-def");
    assert.ok(vpdTerm);
    assert.ok(vpdDef);
    expect(vpdTerm.getAttribute("role")).toBe("term");
    expect(vpdDef.getAttribute("role")).toBe("definition");
    expect(vpdDef.getAttribute("aria-labelledby")).toBe(vpdTerm.id);
    expect(vpdRow.querySelector(".hb-cat-badge")?.textContent).toBe("Climate");

    // Footer includes glossary link + legal note.
    const footer = host.querySelector("footer.hb-footer");
    assert.ok(footer);
    expect(footer.querySelector("a.hb-footer-link")).not.toBeNull();
  });

  it("announces empty states via role=status and shows the reset button only when filters are active", () => {
    const emptyLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      chapters: [],
      glossary: [],
    };
    const { host: noFilterHost } = renderTab({ loc: emptyLoc, handbookMode: "chapters" });
    const statusMsg = noFilterHost.querySelector(".hb-empty-msg");
    assert.ok(statusMsg);
    expect(statusMsg.getAttribute("role")).toBe("status");
    expect(noFilterHost.querySelector("[data-search-reset]")).toBeNull();

    const { host: filteredHost, callbacks } = renderTab({
      loc: EN_LOCALE,
      handbookMode: "chapters",
      search: "no-such-chapter-xyz",
    });
    expect(filteredHost.querySelector(".hb-empty-msg")?.getAttribute("role")).toBe("status");
    const resetBtn = filteredHost.querySelector<HTMLButtonElement>("[data-search-reset]");
    assert.ok(resetBtn);
    resetBtn.click();
    expect(callbacks.onResetFilters).toHaveBeenCalledTimes(1);
  });
});

describe("field_guide/tabs/chapters.ts WCAG 2.5.3 Label in Name visible-text prefixes", () => {
  it("enforces visible-text prefix on every EN and DE chapter, glossary, and footer link alongside clean mode/chip names", () => {
    for (const loc of [EN_LOCALE, DE_LOCALE]) {
      for (const mode of ["chapters", "glossary"] as const) {
        const { host } = renderTab({ loc, handbookMode: mode });

        // Mode toggles & filter chips must not override visible text with conflicting aria-label.
        for (const btn of host.querySelectorAll<HTMLButtonElement>(
          ".hb-mode-btn, .hb-cat-chip, .hb-reset-btn",
        )) {
          expect(btn.getAttribute("aria-label")).toBeNull();
          expect(normalizeWs(btn.textContent).length).toBeGreaterThan(0);
        }

        const links = Array.from(host.querySelectorAll<HTMLAnchorElement>("a.fg-ext-link"));
        expect(links.length).toBeGreaterThan(0);
        for (const link of links) {
          const visible = normalizeWs(link.textContent);
          const ariaLabel = normalizeWs(link.getAttribute("aria-label"));
          expect(visible.length).toBeGreaterThan(0);
          expect(ariaLabel.length).toBeGreaterThan(0);
          expect(
            ariaLabel.startsWith(visible),
            `WCAG 2.5.3 prefix violation in ${loc.docs_lang}/${mode}: aria-label="${ariaLabel}" must start with visible="${visible}"`,
          ).toBe(true);
          expect(link.getAttribute("target")).toBe("_blank");
          expect(link.getAttribute("rel")).toBe("noopener noreferrer");
          expect(link.getAttribute("href")?.startsWith(`${GITHUB_DOCS_BASE}/`)).toBe(true);
        }
      }
    }
  });

  it("handles custom locales where read_chapter does not start with hb_chapter_link and deduplicates identical glossary labels", () => {
    const customLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      number_locale: "en-GB",
      ui: {
        ...EN_LOCALE.ui,
        hb_chapter_link: "Read",
        read_chapter: "View on GitHub",
        hb_glossary_short: "Glossary",
        open_glossary: "Glossary",
        external_link_suffix: "opens in new tab",
      },
      chapters: [{ num: "04", title: "Climate", file: "04-climate.md" }],
      glossary: [
        { term: "VPD", cat: "Climate", def: "Def", file: "04-climate.md" },
        { term: "Advisor", cat: "Control", def: "Def", file: "glossary.md" },
      ],
    };

    const { host: chHost } = renderTab({ loc: customLoc, handbookMode: "chapters" });
    const chLink = chHost.querySelector<HTMLAnchorElement>("a.chapter-link");
    assert.ok(chLink);
    expect(chLink.getAttribute("aria-label")).toBe(
      "Read — 04 Climate — View on GitHub (opens in new tab)",
    );

    const { host: glHost } = renderTab({ loc: customLoc, handbookMode: "glossary" });
    const glLinks = Array.from(glHost.querySelectorAll<HTMLAnchorElement>("a.glossary-row-link"));
    expect(glLinks.length).toBe(2);
    // Advisor points to glossary.md where open_glossary === hb_glossary_short -> no duplicate "Glossary".
    expect(glLinks[0].getAttribute("aria-label")).toBe("Glossary — Advisor (opens in new tab)");
    // VPD points to 04-climate.md -> visible "Ch. 04" prefix.
    expect(glLinks[1].getAttribute("aria-label")).toBe(
      "Ch. 04 — VPD — View on GitHub (opens in new tab)",
    );
  });
});

describe("field_guide/tabs/chapters.ts fail-closed URL sanitization and prototype safety", () => {
  it("maps all 16 chapter icons safely and blocks Object.prototype property lookups", () => {
    const protoLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      chapters: [
        ...EN_LOCALE.chapters,
        { num: "toString", title: "Proto toString", file: "01-a.md" },
        { num: "constructor", title: "Proto constructor", file: "02-b.md" },
        { num: "__proto__", title: "Proto dunder", file: "03-c.md" },
        { num: "hasOwnProperty", title: "Proto hasOwn", file: "04-d.md" },
        { num: "99", title: "Future chapter", file: "99-future.md" },
      ],
    };
    const { host } = renderTab({ loc: protoLoc, handbookMode: "chapters" });

    for (const num of [
      "00",
      "01",
      "02",
      "03",
      "04",
      "05",
      "06",
      "07",
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14",
      "15",
    ]) {
      const icon = host
        .querySelector(`[data-chapter-num="${num}"] .chapter-icon-wrap ha-icon`)
        ?.getAttribute("icon");
      expect(icon?.startsWith("mdi:")).toBe(true);
      expect(icon).not.toBe("mdi:book-open-page-variant-outline");
    }

    for (const unsafeNum of ["toString", "constructor", "__proto__", "hasOwnProperty", "99"]) {
      const icon = host
        .querySelector(`[data-chapter-num="${unsafeNum}"] .chapter-icon-wrap ha-icon`)
        ?.getAttribute("icon");
      expect(icon).toBe("mdi:book-open-page-variant-outline");
    }
  });

  it("fails closed on traversal, scheme injection, bad docsUrl outputs, and throwing/missing docsUrl", () => {
    const badFiles = [
      "",
      "   ",
      "../secret.md",
      "sub/../secret.md",
      "/etc/passwd",
      "//evil.example/x.md",
      "javascript:alert(1)",
      "https://evil.example/phish.md",
      "%2e%2e/secret.md",
      "01-ok\\..\\evil.md",
      "01-ok.md?next=evil",
      "01-ok.md with space",
      "01-ok.md\u0000",
    ];
    const locWithBadFiles: FieldGuideLocale = {
      ...EN_LOCALE,
      glossary_file: "../evil-glossary.md",
      ui: { ...EN_LOCALE.ui, hb_legal_note: "" },
      chapters: [
        { num: "01", title: "Valid Sub Anchor", file: "sub/01-intro.md#section-1" },
        ...badFiles.map((file, i) => ({ num: `b${i}`, title: `Bad ${i}`, file })),
      ],
      glossary: [
        { term: "Valid Term", cat: "Cat", def: "Def", file: "sub/04-climate.md#vpd" },
        ...badFiles.map((file, i) => ({ term: `BadTerm${i}`, cat: "Cat", def: "Def", file })),
      ],
    };

    const { host: chHost } = renderTab({ loc: locWithBadFiles, handbookMode: "chapters" });
    const chLinks = chHost.querySelectorAll<HTMLAnchorElement>("a.chapter-link");
    expect(chLinks.length).toBe(1);
    expect(chLinks[0].getAttribute("href")).toBe(
      `${GITHUB_DOCS_BASE}/en/sub/01-intro.md#section-1`,
    );

    const { host: glHost } = renderTab({ loc: locWithBadFiles, handbookMode: "glossary" });
    const glLinks = glHost.querySelectorAll<HTMLAnchorElement>("a.glossary-row-link");
    expect(glLinks.length).toBe(1);
    expect(glLinks[0].getAttribute("href")).toBe(`${GITHUB_DOCS_BASE}/en/sub/04-climate.md#vpd`);
    // Poisoned glossary_file + blank legal note -> footer omitted (no dangling empty footer bar).
    expect(glHost.querySelector("footer.hb-footer")).toBeNull();

    // Unsafe docsUrl return values (javascript:, //, /../ traversal), throwing docsUrl, and non-function docsUrl.
    const unsafeResolvers: Array<((file: string) => string) | undefined> = [
      () => "javascript:alert(1)",
      () => "//evil.example/docs.md",
      (file) => `${GITHUB_DOCS_BASE}/en/../../../evil/${file}`,
      () => "/docs/../secret.md",
      () => {
        throw new Error("docsUrl boom");
      },
      undefined,
    ];
    for (const resolver of unsafeResolvers) {
      const { host } = renderTab({
        loc: { ...EN_LOCALE, ui: { ...EN_LOCALE.ui, hb_legal_note: "" } },
        handbookMode: "glossary",
        docsUrl: resolver as unknown as (file: string) => string,
      });
      expect(host.querySelectorAll("a").length).toBe(0);
      expect(host.querySelector("footer.hb-footer")).toBeNull();
    }
  });
});

describe("field_guide/tabs/chapters.ts search, Escape UX, sorting, filtering, and callback guards", () => {
  it("clears search on unmodified Escape inside .hb-search-row and ignores empty/composing/modified/outside Escape", () => {
    const { host, callbacks } = renderTab({
      loc: EN_LOCALE,
      handbookMode: "chapters",
      search: "vpd",
    });

    const input = host.querySelector<HTMLInputElement>("#in-search");
    const clearBtn = host.querySelector<HTMLButtonElement>("[data-search-clear]");
    const modeBtn = host.querySelector<HTMLButtonElement>('[data-hbmode="glossary"]');
    assert.ok(input);
    assert.ok(clearBtn);
    assert.ok(modeBtn);

    // Ignored: non-Escape key, IME composing, modifier keys, and Escape outside .hb-search-row.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", altKey: true, bubbles: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true, bubbles: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", metaKey: true, bubbles: true }),
    );
    modeBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(callbacks.onClearSearch).not.toHaveBeenCalled();

    // Valid Escape inside input prevents default and stops propagation.
    let hostSawEscape = false;
    host.addEventListener("keydown", () => {
      hostSawEscape = true;
    });
    const escEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(true);
    expect(hostSawEscape).toBe(false);
    expect(callbacks.onClearSearch).toHaveBeenCalledTimes(1);

    // Valid Escape from the clear button inside .hb-search-row also clears cleanly.
    clearBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expect(callbacks.onClearSearch).toHaveBeenCalledTimes(2);

    // When search is already empty, Escape does NOT invoke onClearSearch and bubbles normally.
    const { host: emptyHost, callbacks: emptyCallbacks } = renderTab({
      loc: EN_LOCALE,
      handbookMode: "chapters",
      search: "",
    });
    let emptyBubbled = false;
    emptyHost.addEventListener("keydown", () => {
      emptyBubbled = true;
    });
    emptyHost
      .querySelector<HTMLInputElement>("#in-search")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(emptyCallbacks.onClearSearch).not.toHaveBeenCalled();
    expect(emptyBubbled).toBe(true);
  });

  it("ignores non-integer/out-of-bounds filter indices and handles optional onSelectChapterPart + all toolbar callbacks", () => {
    // Non-integer and out-of-range indices fall back to All ("all" chip active, all rows shown).
    for (const badIdx of [-1, 1.5, Number.NaN, 99]) {
      const { host: chHost } = renderTab({
        loc: EN_LOCALE,
        handbookMode: "chapters",
        chapterPartIdx: badIdx,
      });
      expect(chHost.querySelectorAll("article.chapter-row").length).toBe(16);
      expect(chHost.querySelector('[data-chapter-part="all"]')?.getAttribute("aria-pressed")).toBe(
        "true",
      );

      const { host: glHost } = renderTab({
        loc: EN_LOCALE,
        handbookMode: "glossary",
        glossaryCategoryIdx: badIdx,
      });
      expect(glHost.querySelectorAll("article.glossary-row").length).toBe(103);
      expect(glHost.querySelector('[data-glossary-cat="all"]')?.getAttribute("aria-pressed")).toBe(
        "true",
      );
    }

    // Active chapter part chip with onSelectChapterPart omitted must not throw.
    const callbacksWithoutPart = makeCallbacks({ onSelectChapterPart: undefined });
    const { host: noPartCbHost } = renderTab({
      loc: EN_LOCALE,
      handbookMode: "chapters",
      chapterPartIdx: 1,
      scrollLabels: { left: "Scroll left", right: "Scroll right" },
      callbacks: callbacksWithoutPart,
    });
    expect(noPartCbHost.querySelectorAll("article.chapter-row").length).toBe(3);
    expect(
      noPartCbHost.querySelector('[data-chapter-part="1"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    noPartCbHost.querySelector<HTMLButtonElement>('[data-chapter-part="all"]')?.click();
    noPartCbHost.querySelector<HTMLButtonElement>('[data-chapter-part="0"]')?.click();

    // Exercise callbacks with onSelectChapterPart provided, plus mode/search/scroll callbacks.
    const { host, callbacks } = renderTab({
      loc: EN_LOCALE,
      handbookMode: "chapters",
      search: "vpd",
      chapterPartIdx: 0,
      scrollLabels: { left: "   ", right: "Custom right" },
    });
    expect(host.querySelector(".hb-cat-scroll-left")?.getAttribute("aria-label")).toBe(
      "Scroll categories left",
    );
    expect(host.querySelector(".hb-cat-scroll-right")?.getAttribute("aria-label")).toBe(
      "Custom right",
    );

    host.querySelector<HTMLButtonElement>('[data-hbmode="chapters"]')?.click();
    host.querySelector<HTMLButtonElement>('[data-hbmode="glossary"]')?.click();
    host.querySelector<HTMLButtonElement>('[data-chapter-part="all"]')?.click();
    host.querySelector<HTMLButtonElement>('[data-chapter-part="2"]')?.click();
    host.querySelector<HTMLButtonElement>(".hb-cat-scroll-left")?.click();
    host.querySelector<HTMLButtonElement>(".hb-cat-scroll-right")?.click();
    host.querySelector(".glossary-cat-pills")?.dispatchEvent(new Event("scroll"));
    const searchInput = host.querySelector<HTMLInputElement>("#in-search");
    assert.ok(searchInput);
    searchInput.value = "botrytis";
    searchInput.dispatchEvent(new Event("input"));
    host.querySelector<HTMLButtonElement>("[data-search-clear]")?.click();

    expect(callbacks.onSelectHandbookMode).toHaveBeenNthCalledWith(1, "chapters");
    expect(callbacks.onSelectHandbookMode).toHaveBeenNthCalledWith(2, "glossary");
    expect(callbacks.onSelectChapterPart).toHaveBeenNthCalledWith(1, null);
    expect(callbacks.onSelectChapterPart).toHaveBeenNthCalledWith(2, 2);
    expect(callbacks.onScrollCategories).toHaveBeenNthCalledWith(1, -1);
    expect(callbacks.onScrollCategories).toHaveBeenNthCalledWith(2, 1);
    expect(callbacks.onCategoryScroll).toHaveBeenCalledTimes(1);
    expect(callbacks.onSearchInput).toHaveBeenCalledWith("botrytis");
    expect(callbacks.onClearSearch).toHaveBeenCalledTimes(1);

    // Glossary category chip callbacks and active state.
    const { host: glHost, callbacks: glCallbacks } = renderTab({
      loc: EN_LOCALE,
      handbookMode: "glossary",
      glossaryCategoryIdx: 2,
    });
    expect(glHost.querySelector('[data-glossary-cat="2"]')?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    glHost.querySelector<HTMLButtonElement>('[data-glossary-cat="all"]')?.click();
    glHost.querySelector<HTMLButtonElement>('[data-glossary-cat="0"]')?.click();
    expect(glCallbacks.onSelectGlossaryCategory).toHaveBeenNthCalledWith(1, null);
    expect(glCallbacks.onSelectGlossaryCategory).toHaveBeenNthCalledWith(2, 0);
  });

  it("sorts glossary cleanly across underscore locales, docs_lang fallback, and invalid BCP-47 locales without mutating input", () => {
    const items = [
      { term: "Zebra", cat: "A", def: "d1", file: "glossary.md" },
      { term: "Ärmel", cat: "A", def: "d2", file: "glossary.md" },
      { term: "Apfel", cat: "A", def: "d3", file: "glossary.md" },
    ];
    const snapshot = items.map((i) => i.term);

    // Underscore locale `de_DE` normalizes to `de-DE` and sorts umlauts with their base letters.
    const { host: deHost } = renderTab({
      loc: { ...DE_LOCALE, number_locale: "de_DE", glossary: items },
      handbookMode: "glossary",
    });
    expect(
      Array.from(deHost.querySelectorAll("[data-glossary-term]")).map((el) =>
        el.getAttribute("data-glossary-term"),
      ),
    ).toEqual(["Apfel", "Ärmel", "Zebra"]);
    expect(items.map((i) => i.term)).toEqual(snapshot);

    // Invalid BCP-47 locale falls back to English collator without throwing RangeError.
    const { host: badLocaleHost } = renderTab({
      loc: { ...EN_LOCALE, number_locale: "not_a_valid_bcp47!!!", glossary: items },
      handbookMode: "glossary",
    });
    expect(badLocaleHost.querySelectorAll("[data-glossary-term]").length).toBe(3);

    // Empty number_locale + empty docs_lang falls back cleanly to "en".
    const { host: emptyLocaleHost } = renderTab({
      loc: { ...EN_LOCALE, number_locale: "", docs_lang: "", glossary: items },
      handbookMode: "glossary",
    });
    expect(emptyLocaleHost.querySelectorAll("[data-glossary-term]").length).toBe(3);
  });
});

describe("field_guide/tabs/chapters.ts resilience against null, stripped, and malformed locale payloads", () => {
  it("renders safe fallback labels and empty states when loc, ui, tabs, arrays, or search are nullish/corrupt", () => {
    const { host: nullLocChapters } = renderTab({
      loc: null as unknown as FieldGuideLocale,
      handbookMode: "invalid" as unknown as HandbookMode,
      search: null as unknown as string,
    });
    expect(nullLocChapters.querySelector("search.hb-toolbar")?.getAttribute("aria-label")).toBe(
      "Handbook",
    );
    expect(nullLocChapters.querySelector("[data-search-count]")?.textContent?.trim()).toBe("0 / 0");
    expect(nullLocChapters.querySelector(".hb-empty-msg")?.textContent?.trim()).toBe(
      "No matching chapters found.",
    );

    const { host: nullLocGlossary } = renderTab({
      loc: {
        ui: null,
        chapters: "not-an-array",
        glossary: 42,
      } as unknown as FieldGuideLocale,
      handbookMode: "glossary",
      search: undefined as unknown as string,
    });
    expect(nullLocGlossary.querySelector("[data-search-count]")?.textContent?.trim()).toBe("0 / 0");
    expect(nullLocGlossary.querySelector(".hb-empty-msg")?.textContent?.trim()).toBe(
      "No matching glossary terms found.",
    );
    expect(nullLocGlossary.querySelector("a.hb-footer-link")?.getAttribute("href")).toBe(
      `${GITHUB_DOCS_BASE}/en/glossary.md`,
    );

    // Corrupt entries inside chapters/glossary arrays are skipped or sanitized safely.
    const corruptLoc = {
      docs_lang: "de",
      number_locale: "",
      ui: { tabs: null },
      chapters: [
        null,
        "bad-entry",
        { num: "   ", title: "  " },
        {
          num: " 01 ",
          part: "  Part A  ",
          part_short: "   ",
          title: " Clean Chapter ",
          file: " 01-clean.md ",
          keywords: 123,
          points: "not-an-array",
        },
        {
          num: "02",
          part: "Part A",
          title: "Second In Part A",
          file: "02-second.md",
          points: ["Valid point", null, "   "],
        },
      ],
      glossary: [
        null,
        99,
        { term: "   ", cat: "Ghost", def: "Ignored", file: "glossary.md" },
        { term: " VPD ", cat: " Climate ", def: " Desc ", file: " 04-vpd.md " },
        { term: " Dew Point ", cat: "Climate", def: " Desc 2 ", file: " glossary.md " },
      ],
    } as unknown as FieldGuideLocale;

    const { host: chHost } = renderTab({ loc: corruptLoc, handbookMode: "chapters" });
    expect(chHost.querySelectorAll("article.chapter-row").length).toBe(2);
    // Single distinct part -> filter strip hidden, single <h3> heading rendered.
    expect(chHost.querySelector(".hb-cat-strip-wrap")).toBeNull();
    expect(chHost.querySelectorAll("h3.chapter-part-heading").length).toBe(1);
    // German dash separator inferred from docs_lang="de" when number_locale is blank.
    expect(chHost.querySelector("a.chapter-link")?.getAttribute("aria-label")).toContain(" – ");

    const { host: glHost } = renderTab({ loc: corruptLoc, handbookMode: "glossary" });
    expect(glHost.querySelectorAll("article.glossary-row").length).toBe(2);
    expect(glHost.querySelector(".hb-cat-strip-wrap")).toBeNull();
    expect(glHost.querySelector("a.glossary-row-link")?.getAttribute("aria-label")).toContain(
      " – ",
    );
  });

  it("ranks headline matches strictly ahead of body matches in both glossary and chapters while suppressing fragmented part headings", () => {
    const rankedLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      glossary: [
        {
          term: "Airflow",
          cat: "Climate",
          def: "Helps regulate VPD in the tent",
          file: "glossary.md",
        },
        { term: "Canopy VPD", cat: "Climate", def: "Measured at leaf level", file: "glossary.md" },
        { term: "VPD", cat: "Climate", def: "Vapor pressure deficit", file: "04-climate.md" },
        {
          term: "VPD Target Band",
          cat: "Climate",
          def: "Optimal operating zone",
          file: "04-climate.md",
        },
      ],
      chapters: [
        {
          num: "01",
          part: "Part 1 — Basics",
          part_short: "Basics",
          title: "Tent Airflow",
          file: "01-airflow.md",
          keywords: "vpd climate",
          points: ["Good airflow keeps VPD uniform"],
        },
        {
          num: "04",
          part: "Part 2 — Climate",
          part_short: "Climate",
          title: "VPD",
          file: "04-vpd.md",
          keywords: "humidity",
          points: ["Leaf temperature offset"],
        },
        {
          num: "05",
          part: "Part 2 — Climate",
          part_short: "Climate",
          title: "VPD Control & Night Spikes",
          file: "05-vpd-control.md",
          keywords: "dewpoint",
          points: ["Pre-dark purge"],
        },
        {
          num: "06",
          part: "Part 3 — Advanced",
          part_short: "Advanced",
          title: "Leaf VPD Tuning",
          file: "06-leaf-vpd.md",
          keywords: "ir sensor",
          points: ["Canopy offset"],
        },
      ],
    };

    const { host: glHost } = renderTab({
      loc: rankedLoc,
      handbookMode: "glossary",
      search: "vpd",
    });
    expect(
      Array.from(glHost.querySelectorAll("[data-glossary-term]")).map((el) =>
        el.getAttribute("data-glossary-term"),
      ),
    ).toEqual(["VPD", "VPD Target Band", "Canopy VPD", "Airflow"]);

    const { host: chHost } = renderTab({
      loc: rankedLoc,
      handbookMode: "chapters",
      search: "vpd",
    });
    expect(
      Array.from(chHost.querySelectorAll("article.chapter-row")).map((el) =>
        el.getAttribute("data-chapter-num"),
      ),
    ).toEqual(["04", "05", "06", "01"]);
    // Part headings are suppressed during active search so ranked results never fragment parts.
    expect(chHost.querySelectorAll("h3.chapter-part-heading").length).toBe(0);
    expect(chHost.querySelector(".chapter-heading")?.getAttribute("aria-level")).toBe("3");

    // Chapters missing `num` still rank cleanly without throwing and skip chapter-num anchors.
    const numlessLoc: FieldGuideLocale = {
      ...rankedLoc,
      chapters: [
        {
          num: "",
          part: "Part 1 — Basics",
          part_short: "Basics",
          title: "VPD Quick Reference",
          file: "quick.md#top",
          keywords: "climate",
          points: ["Summary"],
        },
      ],
    };
    const { host: numlessHost } = renderTab({
      loc: numlessLoc,
      handbookMode: "chapters",
      search: "vpd",
      chapterAnchor: { chapterNum: "01", anchor: "section-a" },
    });
    expect(numlessHost.querySelectorAll("article.chapter-row").length).toBe(1);
  });

  it("applies .is-highlighted exclusively to the matching chapter row and ignores blank or non-matching values", () => {
    const { host: highlightedHost } = renderTab({
      loc: EN_LOCALE,
      handbookMode: "chapters",
      highlightedChapterNum: " 04 ",
    });
    const highlightedRows = highlightedHost.querySelectorAll("article.chapter-row.is-highlighted");
    expect(highlightedRows).toHaveLength(1);
    expect(highlightedRows[0].getAttribute("data-chapter-num")).toBe("04");

    for (const val of [null, "", "   ", "99"]) {
      const { host } = renderTab({
        loc: EN_LOCALE,
        handbookMode: "chapters",
        highlightedChapterNum: val,
      });
      expect(host.querySelectorAll("article.chapter-row.is-highlighted")).toHaveLength(0);
    }
  });
});
