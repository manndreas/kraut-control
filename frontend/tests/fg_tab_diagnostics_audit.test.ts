/**
 * Comprehensive unit, accessibility, keyboard UX, security, and resilience tests
 * for `frontend/src/cards/field_guide/tabs/diagnostics.ts`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { nothing, render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  type DiagnosticsTabArgs,
  type DiagnosticsTabCallbacks,
  renderDiagnosticsTab,
  TAB_STYLES,
} from "../src/cards/field_guide/tabs/diagnostics.ts";
import { DIAGNOSTICS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_diagnostics.ts";
import type { FieldGuideLocale, LiveTentReading } from "../src/cards/field_guide/types.ts";
import type { SubstrateReference, TentContext } from "../src/types.ts";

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

function makeCallbacks(overrides: Partial<DiagnosticsTabCallbacks> = {}): DiagnosticsTabCallbacks {
  return {
    onSelectZone: vi.fn(),
    onSelectSymptom: vi.fn(),
    onSearchInput: vi.fn(),
    onClearSearch: vi.fn(),
    onSelectSearchMatch: vi.fn(),
    onAskAiAboutSymptom: vi.fn(),
    onOpenEntity: vi.fn(),
    onOpenChapter: vi.fn(),
    onScrollSymptoms: vi.fn(),
    onSymptomScroll: vi.fn(),
    onFocusSymptomItem: vi.fn(),
    ...overrides,
  };
}

function renderTab(overrides: Partial<DiagnosticsTabArgs> = {}): {
  host: HTMLDivElement;
  result: TemplateResult | typeof nothing;
  callbacks: DiagnosticsTabCallbacks;
} {
  const callbacks = overrides.callbacks ?? makeCallbacks();
  const loc = "loc" in overrides ? (overrides.loc as FieldGuideLocale) : EN_LOCALE;
  const docsLang =
    loc && typeof loc === "object" && typeof loc.docs_lang === "string" && loc.docs_lang
      ? loc.docs_lang
      : "en";
  const result = renderDiagnosticsTab({
    loc,
    zoneId: "lower",
    symptomId: "n_def",
    docsUrl: (file) => `${GITHUB_DOCS_BASE}/${docsLang}/${file}`,
    activeCtx: null,
    live: null,
    canAskAi: true,
    ...overrides,
    callbacks,
  });
  const host = document.createElement("div");
  render(result, host);
  return { host, result, callbacks };
}

function normalizeWs(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function makeLiveReading(overrides: Partial<LiveTentReading> = {}): LiveTentReading {
  return {
    temp: 24.5,
    rh: 52,
    vpd: 1.15,
    dpSpread: 4.0,
    condRisk: false,
    dli: 38,
    ppfd: 780,
    dryingEq: null,
    roomTemp: 21,
    roomRh: 45,
    isLightsOn: true,
    leafOffset: -1.5,
    hoursOn: 12,
    zones: [
      {
        name: "Hydro Bed",
        substrate: "custom_hydro",
        vwc: 62,
        ec: 1.45,
        ph: 5.0,
        waterTemp: 20.0,
      },
    ],
    jars: [],
    tentName: "Tent $$1",
    ...overrides,
  };
}

describe("field_guide/tabs/diagnostics.ts exports, semantic landmarks, headings, figure, and SVG scoping", () => {
  it("re-exports DIAGNOSTICS_TAB_STYLES as TAB_STYLES", () => {
    expect(TAB_STYLES).toBe(DIAGNOSTICS_TAB_STYLES);
  });

  it("renders unlabeled <section>, named <search>, level-3/4 headings, <article>, <figure>/<figcaption>, and <footer>", () => {
    const { host } = renderTab({ loc: EN_LOCALE, zoneId: "lower", symptomId: "n_def" });

    const section = host.querySelector("section.section-block.diag-tab");
    assert.ok(section);
    expect(section.getAttribute("aria-label")).toBeNull();
    expect(section.getAttribute("aria-labelledby")).toBeNull();

    const searchLandmark = host.querySelector("search.diag-search-block");
    assert.ok(searchLandmark);
    expect(searchLandmark.getAttribute("aria-label")).toBe("Diagnostics");

    // Step 1 and Step 2 labels expose level-3 headings that label their button groups.
    const step1 = host.querySelector("#diag-step1-label");
    const step2 = host.querySelector("#diag-step2-label");
    assert.ok(step1);
    assert.ok(step2);
    expect(step1.getAttribute("role")).toBe("heading");
    expect(step1.getAttribute("aria-level")).toBe("3");
    expect(step2.getAttribute("role")).toBe("heading");
    expect(step2.getAttribute("aria-level")).toBe("3");

    const counter = host.querySelector(".diag-sym-counter");
    assert.ok(counter);
    expect(counter.getAttribute("aria-live")).toBe("polite");
    expect(counter.getAttribute("aria-atomic")).toBe("true");
    expect(counter.textContent?.trim()).toBe("1 / 4");

    // Detail card is an <article> named by its level-3 heading with level-4 subsection headings.
    const article = host.querySelector("article.result-box.diag-detail");
    assert.ok(article);
    const title = article.querySelector("#diag-detail-title.result-title");
    assert.ok(title);
    expect(article.getAttribute("aria-labelledby")).toBe("diag-detail-title");
    expect(title.getAttribute("role")).toBe("heading");
    expect(title.getAttribute("aria-level")).toBe("3");

    const subHeads = Array.from(article.querySelectorAll(".diag-section-head"));
    expect(subHeads.length).toBe(4);
    for (const head of subHeads) {
      expect(head.getAttribute("role")).toBe("heading");
      expect(head.getAttribute("aria-level")).toBe("4");
    }

    // Symptom schematic uses semantic <figure> + <figcaption> with zero-margin reset.
    const figure = article.querySelector<HTMLElement>("figure.symptom-svg-card");
    assert.ok(figure);
    expect(figure.style.margin).toBe("0px");
    const caption = figure.querySelector("figcaption.symptom-svg-caption");
    assert.ok(caption);
    expect(caption.textContent?.trim()).toBe(EN_LOCALE.ui.diag_svg_caption);

    // Detail footer is a scoped <footer> inside <article>.
    const footer = article.querySelector("footer.diag-result-footer");
    assert.ok(footer);
    expect(footer.querySelector(".diag-note-row")).not.toBeNull();
    expect(footer.querySelector("button.diag-ask-ai-btn")).not.toBeNull();
    expect(footer.querySelector("button.diag-chapter-link")).not.toBeNull();
  });

  it("uses distinct 'search' SVG ID suffixes in search results with zero <defs> ID collisions across a ShadowRoot", () => {
    const wrapper = document.createElement("div");
    const shadow = wrapper.attachShadow({ mode: "open" });
    const tpl = renderDiagnosticsTab({
      loc: EN_LOCALE,
      zoneId: "lower",
      symptomId: "n_def",
      search: "yellow",
      docsUrl: (file) => `${GITHUB_DOCS_BASE}/en/${file}`,
      activeCtx: null,
      live: null,
      canAskAi: false,
      callbacks: makeCallbacks(),
    });
    render(tpl, shadow);

    const searchSvgs = Array.from(
      shadow.querySelectorAll<SVGElement>(".diag-search-results .diag-sym-thumb svg [id]"),
    ).map((el) => el.id);
    const thumbSvgs = Array.from(
      shadow.querySelectorAll<SVGElement>(".diag-sym-list .diag-sym-thumb svg [id]"),
    ).map((el) => el.id);
    const detailSvgs = Array.from(
      shadow.querySelectorAll<SVGElement>(".symptom-svg-card svg [id]"),
    ).map((el) => el.id);

    expect(searchSvgs.length).toBeGreaterThan(0);
    expect(thumbSvgs.length).toBeGreaterThan(0);
    expect(detailSvgs.length).toBeGreaterThan(0);
    expect(searchSvgs.every((id) => id.includes("-search-"))).toBe(true);
    expect(thumbSvgs.every((id) => id.includes("-thumb-"))).toBe(true);
    expect(detailSvgs.every((id) => !id.includes("-search-") && !id.includes("-thumb-"))).toBe(
      true,
    );

    const allIds = [...searchSvgs, ...thumbSvgs, ...detailSvgs];
    expect(new Set(allIds).size).toBe(allIds.length);
  });
});

describe("field_guide/tabs/diagnostics.ts substrates forwarding to live telemetry", () => {
  const customSubstrates: readonly SubstrateReference[] = [
    {
      substrate: "custom_hydro",
      names: { en: "Custom Hydro", de: "Custom Hydro" },
      veg_vwc_pct: [50, 70],
      flower_vwc_pct: [45, 65],
      pulse_seconds: 10,
      soak_minutes: 5,
      lights_on_delay_min: 30,
      lights_off_cutoff_min: 120,
      i18n: {
        en: { ph_range: "4.8–5.2", ec_veg: "1.2–1.6", ec_flower: "1.6–2.2" },
        de: { ph_range: "4,8–5,2", ec_veg: "1,2–1,6", ec_flower: "1,6–2,2" },
      },
    },
  ];

  const activeCtx: TentContext = {
    entry_id: "t1",
    name: "Tent $$1",
    phase: "early_flower",
    is_lights_on: true,
    targets: { vpd_kpa: [1.0, 1.3] },
    entities: {
      vpd: "sensor.tent_vpd",
      zones: [
        {
          name: "Hydro Bed",
          substrate: "custom_hydro",
          ph: "sensor.hydro_ph",
          ec: "sensor.hydro_ec",
        },
      ],
    },
  };

  it("forwards optional substrates to renderDiagLiveTemplate and remains backward-compatible when omitted", () => {
    // With custom_hydro pH corridor 4.8–5.2, live pH 5.0 is in-band (is-ok).
    const { host: withSubHost, callbacks } = renderTab({
      loc: EN_LOCALE,
      zoneId: "lower",
      symptomId: "n_def",
      activeCtx,
      live: makeLiveReading(),
      substrates: customSubstrates,
    });

    const phChip = withSubHost.querySelector<HTMLButtonElement>(
      '[data-live-slot="diag-live"] button[data-entity-id="sensor.hydro_ph"]',
    );
    assert.ok(phChip);
    expect(phChip.getAttribute("data-tone")).toBe("is-ok");
    expect(phChip.getAttribute("title")).toContain("4.8–5.2");
    // `$`-patterns in tent name render literally in the live strip heading.
    expect(withSubHost.querySelector(".diag-live-head")?.textContent).toContain("Tent $$1");

    phChip.click();
    expect(callbacks.onOpenEntity).toHaveBeenCalledWith("sensor.hydro_ph");

    // Without substrates, unknown substrate falls back to standard_soil (6.0–6.8) -> pH 5.0 is danger.
    const { host: withoutSubHost } = renderTab({
      loc: EN_LOCALE,
      zoneId: "lower",
      symptomId: "n_def",
      activeCtx,
      live: makeLiveReading(),
    });
    const fallbackPhChip = withoutSubHost.querySelector<HTMLButtonElement>(
      '[data-live-slot="diag-live"] button[data-entity-id="sensor.hydro_ph"]',
    );
    assert.ok(fallbackPhChip);
    expect(fallbackPhChip.getAttribute("data-tone")).toBe("is-danger");
    expect(fallbackPhChip.getAttribute("title")).toContain("6.0–6.8");
  });

  it("infers German comma decimal separator from docs_lang when decimal_sep is omitted", () => {
    const deNoSep: FieldGuideLocale = {
      ...DE_LOCALE,
      decimal_sep: "   ",
      number_locale: "",
      docs_lang: "de",
    };
    const { host } = renderTab({
      loc: deNoSep,
      zoneId: "lower",
      symptomId: "n_def",
      activeCtx,
      live: makeLiveReading(),
      substrates: customSubstrates,
    });
    expect(host.querySelector('[data-live-slot="diag-live"]')?.textContent).toContain("5,00");
  });
});

describe("field_guide/tabs/diagnostics.ts search combobox ARIA, filtering, and keyboard UX", () => {
  it("manages aria-expanded, aria-controls, active aria-current, empty status, and input/clear/hit clicks", () => {
    // 1) Empty query -> collapsed combobox, no aria-controls, no clear button.
    const { host: emptyHost, callbacks: emptyCbs } = renderTab({ search: "" });
    const emptyInput = emptyHost.querySelector<HTMLInputElement>("#in-diag-search");
    assert.ok(emptyInput);
    expect(emptyInput.getAttribute("role")).toBe("combobox");
    expect(emptyInput.getAttribute("aria-autocomplete")).toBe("list");
    expect(emptyInput.getAttribute("aria-expanded")).toBe("false");
    expect(emptyInput.getAttribute("aria-controls")).toBeNull();
    expect(emptyInput.hasAttribute("data-diag-search")).toBe(true);
    expect(emptyInput.classList.contains("has-clear")).toBe(false);
    expect(emptyHost.querySelector("[data-diag-search-clear]")).toBeNull();
    expect(emptyHost.querySelector("[data-diag-search-results]")).toBeNull();
    expect(emptyHost.querySelector("[data-diag-search-empty]")).toBeNull();

    emptyInput.value = "mites";
    emptyInput.dispatchEvent(new Event("input"));
    expect(emptyCbs.onSearchInput).toHaveBeenCalledWith("mites");

    // 2) Whitespace-only query -> clear button shown, popup stays closed (no dangling aria-controls).
    const { host: wsHost } = renderTab({ search: "   " });
    const wsInput = wsHost.querySelector<HTMLInputElement>("#in-diag-search");
    assert.ok(wsInput);
    expect(wsInput.classList.contains("has-clear")).toBe(true);
    expect(wsInput.getAttribute("aria-expanded")).toBe("false");
    expect(wsInput.getAttribute("aria-controls")).toBeNull();
    expect(wsHost.querySelector("[data-diag-search-clear]")).not.toBeNull();

    // 3) Matching query -> expanded combobox controlling #diag-search-results with aria-current on active hit.
    const { host: matchHost, callbacks: matchCbs } = renderTab({
      zoneId: "lower",
      symptomId: "n_def",
      search: "yellow",
    });
    const matchInput = matchHost.querySelector<HTMLInputElement>("#in-diag-search");
    assert.ok(matchInput);
    expect(matchInput.getAttribute("aria-expanded")).toBe("true");
    expect(matchInput.getAttribute("aria-controls")).toBe("diag-search-results");

    const results = matchHost.querySelector("#diag-search-results[data-diag-search-results]");
    assert.ok(results);
    expect(results.getAttribute("role")).toBe("list");
    expect(results.getAttribute("aria-label")).toBe("Diagnostics");
    expect(results.querySelector('button[role="listitem"]')).toBeNull();

    const activeHit = results.querySelector<HTMLButtonElement>(
      '[role="listitem"] > button.diag-search-hit[data-diag-search-hit="lower:n_def"]',
    );
    assert.ok(activeHit);
    expect(activeHit.classList.contains("is-active")).toBe(true);
    expect(activeHit.getAttribute("aria-current")).toBe("true");

    const otherHit = Array.from(
      results.querySelectorAll<HTMLButtonElement>("button.diag-search-hit"),
    ).find((btn) => btn !== activeHit);
    assert.ok(otherHit);
    expect(otherHit.classList.contains("is-active")).toBe(false);
    expect(otherHit.getAttribute("aria-current")).toBeNull();

    otherHit.click();
    expect(matchCbs.onSelectSearchMatch).toHaveBeenCalledTimes(1);

    matchHost.querySelector<HTMLButtonElement>("[data-diag-search-clear]")?.click();
    expect(matchCbs.onClearSearch).toHaveBeenCalledTimes(1);

    // 4) Non-matching query -> expanded combobox controlling #diag-search-empty role=status.
    const { host: noMatchHost } = renderTab({ search: "zzz-no-symptom-match" });
    const noMatchInput = noMatchHost.querySelector<HTMLInputElement>("#in-diag-search");
    assert.ok(noMatchInput);
    expect(noMatchInput.getAttribute("aria-expanded")).toBe("true");
    expect(noMatchInput.getAttribute("aria-controls")).toBe("diag-search-empty");
    const emptyBox = noMatchHost.querySelector("#diag-search-empty[data-diag-search-empty]");
    assert.ok(emptyBox);
    expect(emptyBox.getAttribute("role")).toBe("status");
    expect(emptyBox.textContent).toContain(EN_LOCALE.ui.diag_search_no_matches);
  });

  it("handles Escape, IME-safe Enter, ArrowDown/Up, Home, and End across input and search hits", () => {
    // Multi-match query ("yellow") inside document body so focus() updates document.activeElement.
    const { host, callbacks } = renderTab({ search: "yellow" });
    document.body.appendChild(host);
    try {
      const block = host.querySelector<HTMLElement>("search.diag-search-block");
      const input = host.querySelector<HTMLInputElement>("#in-diag-search");
      const clearBtn = host.querySelector<HTMLButtonElement>("[data-diag-search-clear]");
      const hits = Array.from(host.querySelectorAll<HTMLButtonElement>("button.diag-search-hit"));
      assert.ok(block);
      assert.ok(input);
      assert.ok(clearBtn);
      expect(hits.length).toBeGreaterThanOrEqual(3);

      // Ignored: already defaultPrevented, IME composing, modifier keys, Shift+ArrowDown.
      const prePrevented = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      prePrevented.preventDefault();
      input.dispatchEvent(prePrevented);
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
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }),
      );
      expect(callbacks.onClearSearch).not.toHaveBeenCalled();

      // Safari IME confirmation Enter (keyCode === 229) must not act or preventDefault.
      const imeEnter = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(imeEnter, "keyCode", { value: 229 });
      input.dispatchEvent(imeEnter);
      expect(imeEnter.defaultPrevented).toBe(false);
      expect(callbacks.onSelectSearchMatch).not.toHaveBeenCalled();

      // Unhandled key on input ("a") leaves browser default intact.
      const letterEv = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
      input.dispatchEvent(letterEv);
      expect(letterEv.defaultPrevented).toBe(false);

      // Enter with multiple matches moves focus to first hit without blind selection.
      const multiEnter = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(multiEnter);
      expect(multiEnter.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(hits[0]);
      expect(callbacks.onSelectSearchMatch).not.toHaveBeenCalled();

      // ArrowDown / ArrowUp on input focus first / last hit respectively.
      input.focus();
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(hits[0]);

      input.focus();
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(hits[hits.length - 1]);

      // List navigation: ArrowDown wraps last -> first, ArrowDown advances, ArrowUp goes back,
      // ArrowUp at index 0 returns focus to #in-diag-search, End/Home jump to bounds.
      hits[hits.length - 1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(hits[0]);

      hits[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(hits[1]);

      hits[1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(hits[0]);

      hits[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(input);

      hits[0].focus();
      hits[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(hits[hits.length - 1]);

      hits[hits.length - 1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(hits[0]);

      // Unhandled key on a hit button (e.g. ArrowRight) does not preventDefault.
      const hitOther = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      hits[0].dispatchEvent(hitOther);
      expect(hitOther.defaultPrevented).toBe(false);

      // Keydown on non-hit control inside <search> (clear button) and non-Element text node are ignored.
      const clearArrow = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      });
      clearBtn.dispatchEvent(clearArrow);
      expect(clearArrow.defaultPrevented).toBe(false);

      const textNode = document.createTextNode("probe");
      block.appendChild(textNode);
      const textArrow = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      });
      textNode.dispatchEvent(textArrow);
      expect(textArrow.defaultPrevented).toBe(false);

      // Unmodified Escape stops propagation and clears search.
      let hostSawEscape = false;
      host.addEventListener("keydown", () => {
        hostSawEscape = true;
      });
      const escEv = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      hits[0].dispatchEvent(escEv);
      expect(escEv.defaultPrevented).toBe(true);
      expect(hostSawEscape).toBe(false);
      expect(callbacks.onClearSearch).toHaveBeenCalledTimes(1);
    } finally {
      host.remove();
    }

    // Single-match query ("hop latent"): Enter immediately selects the sole match.
    const { host: singleHost, callbacks: singleCbs } = renderTab({ search: "hop latent" });
    const singleInput = singleHost.querySelector<HTMLInputElement>("#in-diag-search");
    assert.ok(singleInput);
    expect(singleHost.querySelectorAll("[data-diag-search-hit]").length).toBe(1);
    const singleEnter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    singleInput.dispatchEvent(singleEnter);
    expect(singleEnter.defaultPrevented).toBe(true);
    expect(singleCbs.onSelectSearchMatch).toHaveBeenCalledWith("flowers", "hlvd");

    // Empty query: Escape bubbles without calling onClearSearch; ArrowDown with 0 hits is a no-op.
    const { host: emptyHost, callbacks: emptyCbs } = renderTab({ search: "" });
    let emptyEscBubbled = false;
    emptyHost.addEventListener("keydown", () => {
      emptyEscBubbled = true;
    });
    const emptyInput = emptyHost.querySelector<HTMLInputElement>("#in-diag-search");
    assert.ok(emptyInput);
    emptyInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    emptyInput.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(emptyCbs.onClearSearch).not.toHaveBeenCalled();
    expect(emptyEscBubbled).toBe(true);
  });
});

describe("field_guide/tabs/diagnostics.ts chapter link sanitization, Markdown XSS, WCAG 2.5.3, and prototype safety", () => {
  it("routes numbered chapters internally when onOpenChapter is provided and falls back safely to external links", () => {
    const { host: internalHost, callbacks } = renderTab({
      loc: EN_LOCALE,
      zoneId: "lower",
      symptomId: "n_def",
    });
    const internalBtn = internalHost.querySelector<HTMLButtonElement>(
      "button.diag-chapter-link[data-open-chapter='06']",
    );
    assert.ok(internalBtn);
    expect(internalBtn.getAttribute("aria-label")).toBeNull();
    expect(normalizeWs(internalBtn.textContent)).toBe("open in handbook");
    internalBtn.click();
    expect(callbacks.onOpenChapter).toHaveBeenCalledWith("06");

    // Without onOpenChapter, numbered chapter renders safe external link with WCAG 2.5.3 prefix.
    for (const loc of [EN_LOCALE, DE_LOCALE]) {
      const { host } = renderTab({
        loc,
        zoneId: "lower",
        symptomId: "n_def",
        callbacks: makeCallbacks({ onOpenChapter: undefined }),
      });
      const extLink = host.querySelector<HTMLAnchorElement>("a.diag-chapter-link");
      assert.ok(extLink);
      const visible = normalizeWs(extLink.textContent);
      const aria = normalizeWs(extLink.getAttribute("aria-label"));
      expect(aria.startsWith(visible)).toBe(true);
      expect(extLink.getAttribute("target")).toBe("_blank");
      expect(extLink.getAttribute("rel")).toBe("noopener noreferrer");
      expect(extLink.getAttribute("href")).toBe(
        `${GITHUB_DOCS_BASE}/${loc.docs_lang}/${loc.triage_zones[0].symptoms[0].chapter}`,
      );

      // Visible-text controls must not override visible text with conflicting aria-label.
      for (const btn of host.querySelectorAll<HTMLButtonElement>(
        ".diag-zone-btn, .diag-sym-item, .diag-ask-ai-btn",
      )) {
        expect(btn.getAttribute("aria-label")).toBeNull();
        expect(normalizeWs(btn.textContent).length).toBeGreaterThan(0);
      }
    }

    // Non-numbered doc file (e.g. "01.md") renders external link even when onOpenChapter is provided.
    const nonNumberedLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      triage_zones: [
        {
          id: "z1",
          label: "Zone 1",
          symptoms: [
            {
              id: "s1",
              label: "Sym 1",
              cause: "Cause 1",
              tag: "Tag",
              why: "Why",
              check: ["Check"],
              action: "Act",
              chapter: "01.md",
            },
          ],
        },
      ],
    };
    const { host: plainDocHost } = renderTab({
      loc: nonNumberedLoc,
      zoneId: "z1",
      symptomId: "s1",
    });
    const plainLink = plainDocHost.querySelector<HTMLAnchorElement>("a.diag-chapter-link");
    assert.ok(plainLink);
    expect(plainLink.getAttribute("href")).toBe(`${GITHUB_DOCS_BASE}/en/01.md`);
  });

  it("fails closed on traversal, scheme injection, bad docsUrl outputs, throwing docsUrl, and Markdown XSS", () => {
    const badChapters = [
      "",
      "   ",
      "../06-secret.md",
      "sub/../06-secret.md",
      "/etc/passwd",
      "//evil.example/06-doc.md",
      "javascript:alert(1)",
      "https://evil.example/06-phish.md",
      "%2e%2e/06-secret.md",
      "06-ok\\..\\evil.md",
      "06-ok.md?next=evil",
      "06-ok.md with space",
      "06-ok.md\u0000",
    ];

    for (const badChapter of badChapters) {
      const loc: FieldGuideLocale = {
        ...EN_LOCALE,
        triage_zones: [
          {
            id: "z",
            label: "Z",
            symptoms: [
              {
                id: "s",
                label: "S",
                cause: "C",
                tag: "T",
                why: "W",
                check: ["X"],
                action: "A",
                chapter: badChapter,
              },
            ],
          },
        ],
      };
      const { host } = renderTab({ loc, zoneId: "z", symptomId: "s" });
      expect(host.querySelector(".diag-chapter-link"), `chapter="${badChapter}"`).toBeNull();
    }

    // Unsafe docsUrl return values, throwing docsUrl, and non-function docsUrl fail closed.
    const unsafeResolvers: Array<((file: string) => string) | undefined> = [
      () => "javascript:alert(1)",
      () => "//evil.example/doc.md",
      (file) => `${GITHUB_DOCS_BASE}/en/../../../evil/${file}`,
      () => "/docs/../secret.md",
      () => {
        throw new Error("docsUrl boom");
      },
      undefined,
    ];
    for (const resolver of unsafeResolvers) {
      const { host } = renderTab({
        loc: EN_LOCALE,
        zoneId: "lower",
        symptomId: "n_def",
        docsUrl: resolver as unknown as (file: string) => string,
        callbacks: makeCallbacks({ onOpenChapter: undefined }),
      });
      expect(host.querySelector(".diag-chapter-link")).toBeNull();
    }

    // Untrusted HTML & javascript: links in Markdown fields render as harmless text.
    const xssLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: {
        ...EN_LOCALE.ui,
        diag_note: 'Tip <script>alert("note")</script> [bad](javascript:alert(1))',
      },
      triage_zones: [
        {
          id: "xss",
          label: "XSS Zone",
          symptoms: [
            {
              id: "xss_sym",
              label: "XSS Symptom",
              cause: 'Cause <img src=x onerror="alert(1)">',
              tag: "Tag",
              why: 'Why <script>alert("why")</script> **bold**',
              check: ["Check [x](javascript:alert(2)) & `code`"],
              action: 'Action <a href="javascript:alert(3)">evil</a>',
              confused: "Confused <svg onload=alert(4)>",
              chapter: "06-nutrients-ph-and-ec.md",
            },
          ],
        },
      ],
    };
    const { host: xssHost } = renderTab({ loc: xssLoc, zoneId: "xss", symptomId: "xss_sym" });
    expect(xssHost.querySelector("script")).toBeNull();
    expect(xssHost.querySelector("img")).toBeNull();
    expect(xssHost.querySelector('[href^="javascript:"]')).toBeNull();
    expect(xssHost.querySelector(".diag-detail strong")?.textContent).toBe("bold");
    expect(xssHost.querySelector(".diag-detail code")?.textContent).toBe("code");
  });

  it("blocks inherited Object.prototype / prototype-chain lookups on loc, ui, tabs, zones, and symptoms", () => {
    const protoTabs = Object.create({ diagnostics: "LEAKED_TAB" });
    const protoUi = Object.create({
      diag_step1: "LEAKED_STEP1",
      diag_note: "LEAKED_NOTE",
      diag_svg_caption: "LEAKED_CAPTION",
      read_chapter_handbook: "LEAKED_HB",
      tabs: protoTabs,
    });
    const protoSymptom = Object.create({
      confused: "LEAKED_CONFUSED",
      why: "LEAKED_WHY",
      tag: "LEAKED_TAG",
      action: "LEAKED_ACTION",
      chapter: "06-leaked.md",
    });
    protoSymptom.id = "own_sym";
    protoSymptom.label = "Own Symptom";

    const protoZone = Object.create({ label: "LEAKED_ZONE" });
    protoZone.id = "own_zone";
    protoZone.symptoms = [protoSymptom];

    const protoLoc = Object.create({
      decimal_sep: ",",
      docs_lang: "de",
    });
    protoLoc.ui = protoUi;
    protoLoc.triage_zones = [protoZone];

    const { host } = renderTab({
      loc: protoLoc as FieldGuideLocale,
      zoneId: "own_zone",
      symptomId: "own_sym",
      canAskAi: false,
    });

    expect(host.textContent).not.toContain("LEAKED_");
    expect(host.querySelector("search.diag-search-block")?.getAttribute("aria-label")).toBe(
      "Diagnostics",
    );
    expect(host.querySelector("#diag-step1-label")?.textContent?.trim()).toBe(
      "1. Where did the symptom appear first?",
    );
    expect(host.querySelector(".diag-zone-btn")?.textContent?.trim()).toBe("own_zone");
    expect(host.querySelector(".diag-detail .result-title")?.textContent?.trim()).toBe(
      "Own Symptom",
    );
    expect(host.querySelector(".diag-tag-badge")).toBeNull();
    expect(host.querySelector("figcaption")).toBeNull();
    expect(host.querySelector(".diag-why-col")).toBeNull();
    expect(host.querySelector(".diag-section")).toBeNull();
    expect(host.querySelector(".diag-action-box")).toBeNull();
    expect(host.querySelector(".diag-confused")).toBeNull();
    expect(host.querySelector("footer.diag-result-footer")).toBeNull();
  });
});

describe("field_guide/tabs/diagnostics.ts interactions, optional sections, and malformed payload resilience", () => {
  it("invokes zone, symptom, scroll, and Ask-AI callbacks and handles custom/blank scrollLabels", () => {
    const { host, callbacks } = renderTab({
      loc: {
        ...EN_LOCALE,
        triage_zones: [
          ...EN_LOCALE.triage_zones,
          { id: "empty_zone", label: "Empty Zone", symptoms: [] },
        ],
      },
      zoneId: "unknown_zone",
      symptomId: "unknown_symptom",
      scrollLabels: { left: "   ", right: "Next symptoms" },
      canAskAi: true,
    });

    // Unknown zoneId/symptomId fall back to first zone and first symptom.
    expect(host.querySelector('[data-zone="lower"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector('[data-symptom="n_def"]')?.getAttribute("aria-pressed")).toBe("true");

    const scrollLeft = host.querySelector<HTMLButtonElement>(".diag-sym-scroll-left");
    const scrollRight = host.querySelector<HTMLButtonElement>(".diag-sym-scroll-right");
    assert.ok(scrollLeft);
    assert.ok(scrollRight);
    expect(scrollLeft.getAttribute("aria-label")).toBe("Scroll symptoms left");
    expect(scrollRight.getAttribute("aria-label")).toBe("Next symptoms");

    scrollLeft.click();
    scrollRight.click();
    const symList = host.querySelector(".diag-sym-list");
    symList?.dispatchEvent(new Event("scroll"));
    const mgBtn = host.querySelector<HTMLButtonElement>('[data-symptom="mg_def"]');
    mgBtn?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    symList?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    host.querySelector<HTMLButtonElement>('[data-zone="upper"]')?.click();
    host.querySelector<HTMLButtonElement>('[data-zone="empty_zone"]')?.click();
    mgBtn?.click();
    host.querySelector<HTMLButtonElement>("[data-ask-ai-symptom]")?.click();

    expect(callbacks.onScrollSymptoms).toHaveBeenNthCalledWith(1, -1);
    expect(callbacks.onScrollSymptoms).toHaveBeenNthCalledWith(2, 1);
    expect(callbacks.onSymptomScroll).toHaveBeenCalledTimes(1);
    expect(callbacks.onFocusSymptomItem).toHaveBeenCalledTimes(1);
    expect(callbacks.onFocusSymptomItem).toHaveBeenCalledWith(mgBtn);
    expect(callbacks.onSelectZone).toHaveBeenNthCalledWith(1, "upper", "ca_def");
    expect(callbacks.onSelectZone).toHaveBeenNthCalledWith(2, "empty_zone", "");
    expect(callbacks.onSelectSymptom).toHaveBeenCalledWith("mg_def");
    expect(callbacks.onAskAiAboutSymptom).toHaveBeenCalledWith(
      expect.objectContaining({ id: "n_def", cause: "Nitrogen (N) deficiency" }),
    );
  });

  it("handles nullish/corrupt locales, stripped UI, live-only check sections, note-only footers, and fallback fields", () => {
    // Null, array, and empty-zone locales return nothing cleanly.
    for (const badLoc of [
      null,
      [],
      { ui: null, triage_zones: "not-an-array" },
      { ui: EN_LOCALE.ui, triage_zones: [{ id: "empty", label: "Empty", symptoms: [] }] },
    ]) {
      const { result } = renderTab({ loc: badLoc as unknown as FieldGuideLocale });
      expect(result).toBe(nothing);
    }

    // Corrupt zone/symptom array elements are filtered; stripped ui: null skips live template gracefully.
    const corruptLoc = {
      ui: null,
      decimal_sep: "",
      docs_lang: "",
      triage_zones: [
        null,
        "bad-zone",
        { id: "  ", label: "" },
        {
          id: "z_corrupt",
          label: "Corrupt Zone",
          symptoms: [
            null,
            42,
            { id: "", label: "  ", cause: "" },
            { id: "id_only" },
            { id: "cause_only", cause: "Only Cause", check: ["  ", 99] },
          ],
        },
        {
          id: "z_non_arr_syms",
          label: "Bad Syms",
          symptoms: "not-an-array",
        },
      ],
    } as unknown as FieldGuideLocale;

    const { host: idOnlyHost } = renderTab({
      loc: corruptLoc,
      zoneId: "z_corrupt",
      symptomId: "id_only",
      search: 123 as unknown as string,
      activeCtx: { name: "Tent", entities: { temp: "sensor.t" } },
      live: makeLiveReading(),
      canAskAi: false,
    });
    expect(idOnlyHost.querySelector(".diag-sym-label")?.textContent?.trim()).toBe("id_only");
    expect(idOnlyHost.querySelector(".diag-detail .result-title")?.textContent?.trim()).toBe(
      "id_only",
    );
    expect(idOnlyHost.querySelector(".diag-section")).toBeNull();
    expect(idOnlyHost.querySelector("footer.diag-result-footer")).toBeNull();

    const { host: causeOnlyHost } = renderTab({
      loc: corruptLoc,
      zoneId: "z_corrupt",
      symptomId: "cause_only",
      search: "Only Cause",
    });
    expect(
      causeOnlyHost
        .querySelector('[data-symptom="cause_only"] .diag-sym-label')
        ?.textContent?.trim(),
    ).toBe("Only Cause");
    expect(causeOnlyHost.querySelectorAll("[data-diag-search-hit]").length).toBe(1);

    // Check section renders when check[] is empty but live telemetry is present (without empty <ul>),
    // and footer renders with note only (omitting empty .diag-footer-actions).
    const liveOnlyLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      triage_zones: [
        {
          id: "z_live",
          label: "Live Zone",
          symptoms: [
            {
              id: "n_def",
              label: "Live Only Sym",
              cause: "Live Cause",
              tag: "",
              why: "",
              check: [],
              action: "",
              chapter: "",
            },
          ],
        },
      ],
    };
    const { host: liveOnlyHost } = renderTab({
      loc: liveOnlyLoc,
      zoneId: "z_live",
      symptomId: "n_def",
      activeCtx: { name: "Live Tent", entities: { vpd: "sensor.vpd" } },
      live: makeLiveReading(),
      canAskAi: false,
    });
    expect(liveOnlyHost.querySelector(".diag-section")).not.toBeNull();
    expect(
      liveOnlyHost.querySelector('[data-live-slot="diag-live"] .diag-live-chip'),
    ).not.toBeNull();
    expect(liveOnlyHost.querySelector("ul.diag-check-list")).toBeNull();
    expect(liveOnlyHost.querySelector("footer.diag-result-footer")).not.toBeNull();
    expect(liveOnlyHost.querySelector(".diag-note-row")).not.toBeNull();
    expect(liveOnlyHost.querySelector(".diag-footer-actions")).toBeNull();

    // Footer with actions only (blank diag_note, valid chapter link, canAskAi: false).
    const actionsOnlyLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: { ...EN_LOCALE.ui, diag_note: "" },
    };
    const { host: actionsOnlyHost } = renderTab({
      loc: actionsOnlyLoc,
      zoneId: "lower",
      symptomId: "n_def",
      canAskAi: false,
    });
    expect(actionsOnlyHost.querySelector("footer.diag-result-footer")).not.toBeNull();
    expect(actionsOnlyHost.querySelector(".diag-note-row")).toBeNull();
    expect(actionsOnlyHost.querySelector(".diag-footer-actions")).not.toBeNull();
    expect(actionsOnlyHost.querySelector("[data-ask-ai-symptom]")).toBeNull();
    expect(actionsOnlyHost.querySelector(".diag-chapter-link")).not.toBeNull();
  });
});
