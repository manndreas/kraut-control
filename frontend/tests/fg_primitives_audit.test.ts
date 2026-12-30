import assert from "node:assert/strict";
import { nothing, render, type SVGTemplateResult, svg, type TemplateResult } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type ChartLegendItem,
  clamp,
  extractHandbookChapterNum,
  findMatchingTent,
  matchesTent,
  prefersReducedMotion,
  renderChartLegend,
  renderExternalLink,
  renderInternalChapterLink,
  renderLiveChip,
  renderSearchBox,
  sanitizeSafeHref,
  svgLiveRing,
  svgValueTag,
  type TentIdentity,
} from "../src/cards/field_guide/primitives.ts";

function renderTemplate(tpl: TemplateResult | typeof nothing): HTMLDivElement {
  const container = document.createElement("div");
  render(tpl, container);
  return container;
}

function serializeWithoutComments(root: Element): string {
  const clone = root.cloneNode(true) as Element;
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
  const comments: Comment[] = [];
  let current = walker.nextNode();
  while (current !== null) {
    comments.push(current as Comment);
    current = walker.nextNode();
  }
  for (const comment of comments) {
    comment.remove();
  }
  return clone.innerHTML;
}

function renderMarkup(tpl: TemplateResult | typeof nothing): string {
  if (tpl === nothing) return "";
  return serializeWithoutComments(renderTemplate(tpl));
}

function renderSvgFragment(tpl: SVGTemplateResult | typeof nothing): {
  svgEl: SVGSVGElement;
  markup: string;
} {
  const container = document.createElement("div");
  render(svg`<svg>${tpl}</svg>`, container);
  const svgEl = container.querySelector("svg");
  assert.ok(svgEl);
  return { svgEl, markup: serializeWithoutComments(svgEl) };
}

describe("clamp", () => {
  it("clamps finite values into sorted bounds and normalizes inverted bounds", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(42, 0, 10)).toBe(10);
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);

    // Inverted bounds (lo > hi)
    expect(clamp(5, 10, 0)).toBe(5);
    expect(clamp(-3, 10, 0)).toBe(0);
    expect(clamp(42, 10, 0)).toBe(10);
  });

  it("normalizes -0 to +0 across values and bounds", () => {
    expect(Object.is(clamp(-0, 0, 10), 0)).toBe(true);
    expect(Object.is(clamp(-0, -5, 5), 0)).toBe(true);
    expect(Object.is(clamp(-5, -0, 10), 0)).toBe(true);
    expect(Object.is(clamp(5, -10, -0), 0)).toBe(true);
    expect(Object.is(clamp(-0, Number.NaN, Number.NaN), 0)).toBe(true);
  });

  it("guards non-finite values and non-finite bounds without leaking NaN or Infinity", () => {
    // Non-finite value with finite bounds
    expect(clamp(Number.NaN, 10, 20)).toBe(10);
    expect(clamp(Number.NEGATIVE_INFINITY, 10, 20)).toBe(10);
    expect(clamp(Number.POSITIVE_INFINITY, 10, 20)).toBe(20);
    expect(clamp(Number.POSITIVE_INFINITY, 20, 10)).toBe(20);
    expect(clamp(Number.NEGATIVE_INFINITY, 20, 10)).toBe(10);
    expect(Object.is(clamp(Number.NaN, -0, 5), 0)).toBe(true);

    // Both bounds non-finite
    expect(clamp(7, Number.NaN, Number.NaN)).toBe(7);
    expect(clamp(7, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(7);
    expect(clamp(Number.NaN, Number.NaN, Number.NaN)).toBe(0);
    expect(
      clamp(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY),
    ).toBe(0);

    // Single finite bound with ±Infinity or NaN counterpart
    expect(clamp(5, 0, Number.POSITIVE_INFINITY)).toBe(5);
    expect(clamp(-3, 0, Number.POSITIVE_INFINITY)).toBe(0);
    expect(clamp(Number.NaN, 0, Number.POSITIVE_INFINITY)).toBe(0);
    expect(clamp(Number.POSITIVE_INFINITY, 0, Number.POSITIVE_INFINITY)).toBe(0);

    expect(clamp(5, Number.NEGATIVE_INFINITY, 10)).toBe(5);
    expect(clamp(25, Number.NEGATIVE_INFINITY, 10)).toBe(10);
    expect(clamp(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, 10)).toBe(10);

    expect(clamp(5, Number.POSITIVE_INFINITY, 2)).toBe(5);
    expect(clamp(1, Number.POSITIVE_INFINITY, 2)).toBe(2);
    expect(clamp(5, 10, Number.NEGATIVE_INFINITY)).toBe(5);
    expect(clamp(15, 10, Number.NEGATIVE_INFINITY)).toBe(10);

    expect(clamp(5, 10, Number.NaN)).toBe(10);
    expect(clamp(5, Number.NaN, 10)).toBe(10);
    expect(clamp(Number.NaN, Number.NaN, 10)).toBe(10);
  });
});

describe("matchesTent and findMatchingTent", () => {
  it("prevents false matches on nullish, empty, whitespace-only, and non-string fields", () => {
    expect(matchesTent(null, { name: "Tent" })).toBe(false);
    expect(matchesTent({ name: "Tent" }, null)).toBe(false);
    expect(matchesTent(undefined, undefined)).toBe(false);

    // Prevent "" === "" false positives
    expect(matchesTent({ name: "" }, { name: "" })).toBe(false);
    expect(matchesTent({ name: "   ", growbox: "" }, { name: "", growbox: "  " })).toBe(false);
    expect(matchesTent({ entry_id: "  ", status_entity_id: "  " }, { entry_id: "" })).toBe(false);
    expect(matchesTent({ name: "Tent A" }, { name: "   " })).toBe(false);
    expect(matchesTent({ name: "   " }, { name: "Tent A" })).toBe(false);

    // Non-string runtime fields never crash or stringify to "[object Object]"
    expect(
      matchesTent(
        { name: 123 as unknown as string, growbox: {} as unknown as string },
        { name: 123 as unknown as string, growbox: {} as unknown as string },
      ),
    ).toBe(false);

    // Blank name falls through to non-empty growbox
    expect(matchesTent({ name: "   ", growbox: "Main Tent" }, { name: "main tent" })).toBe(true);
    expect(matchesTent({ name: "Main Tent" }, { name: "", growbox: "  MAIN TENT  " })).toBe(true);
  });

  it("enforces entry_id > status_entity_id > name priority and rejects conflicting IDs", () => {
    // entry_id wins over status_entity_id and name
    expect(
      matchesTent(
        { entry_id: " e1 ", status_entity_id: "sensor.b", name: "Different" },
        { entry_id: "e1", status_entity_id: "sensor.a", name: "Main" },
      ),
    ).toBe(true);
    expect(
      matchesTent(
        { entry_id: "e1", status_entity_id: "sensor.a", name: "Main" },
        { entry_id: "e2", status_entity_id: "sensor.a", name: "Main" },
      ),
    ).toBe(false);

    // status_entity_id (and entities.status) beats name when entry_id is absent on either side
    expect(
      matchesTent(
        { entry_id: "e1", status_entity_id: " SENSOR.FLOWER_STATUS ", name: "Old" },
        { entities: { status: "sensor.flower_status" }, name: "Renamed" },
      ),
    ).toBe(true);
    expect(
      matchesTent(
        { status_entity_id: "sensor.a", name: "Main" },
        { status_entity_id: "sensor.b", name: "Main" },
      ),
    ).toBe(false);
    expect(
      matchesTent(
        { status_entity_id: "   ", entities: { status: "sensor.a" }, name: "Other" },
        { status_entity_id: "sensor.a", name: "Main" },
      ),
    ).toBe(true);

    // Case-insensitive name fallback when IDs do not conflict
    expect(matchesTent({ entry_id: "e1", name: "Flower Box" }, { growbox: " flower box " })).toBe(
      true,
    );
    expect(matchesTent({ name: "Tent A" }, { name: "Tent B" })).toBe(false);
  });

  it("finds best candidate by entry_id, then status_entity_id, then non-conflicting name", () => {
    const empty: TentIdentity[] = [];
    expect(findMatchingTent(empty, { name: "Main" })).toBeUndefined();
    expect(findMatchingTent([{ name: "Main" }], null)).toBeUndefined();
    expect(
      findMatchingTent(null as unknown as readonly TentIdentity[], { name: "Main" }),
    ).toBeUndefined();

    const byIdCandidates: TentIdentity[] = [
      null as unknown as TentIdentity,
      { entry_id: "e1", status_entity_id: "sensor.a", name: "Target" },
      { entry_id: "e2", status_entity_id: "sensor.b", name: "Other" },
    ];
    expect(
      findMatchingTent(byIdCandidates, {
        entry_id: " e2 ",
        status_entity_id: "sensor.a",
        name: "Target",
      }),
    ).toBe(byIdCandidates[2]);

    // status_entity_id matches only candidates without a conflicting entry_id
    const byStatusCandidates: TentIdentity[] = [
      null as unknown as TentIdentity,
      { entry_id: "e_conflict", status_entity_id: "sensor.flower", name: "Main" },
      { status_entity_id: "SENSOR.FLOWER", name: "Renamed" },
    ];
    expect(
      findMatchingTent(byStatusCandidates, {
        entry_id: "e_new",
        entities: { status: "sensor.flower" },
        name: "Main",
      }),
    ).toBe(byStatusCandidates[2]);

    // Target with only IDs and no name returns undefined when IDs miss
    expect(
      findMatchingTent([{ entry_id: "e1", status_entity_id: "sensor.a" }], {
        entry_id: "e2",
        status_entity_id: "sensor.b",
      }),
    ).toBeUndefined();

    // Conflicting entry_id or status_entity_id blocks name fallback (consistent with matchesTent)
    expect(
      findMatchingTent([{ entry_id: "e1", name: "Main" }], { entry_id: "e2", name: "Main" }),
    ).toBeUndefined();
    expect(
      findMatchingTent([{ status_entity_id: "sensor.a", name: "Main" }], {
        status_entity_id: "sensor.b",
        name: "Main",
      }),
    ).toBeUndefined();

    // Name fallback prefers an untagged candidate over an ID-bearing one when target has no IDs
    const namePriorityCandidates: TentIdentity[] = [
      null as unknown as TentIdentity,
      { entry_id: "e1", name: "Main Tent" },
      { status_entity_id: "sensor.main", name: "Main Tent" },
      { growbox: "main tent" },
    ];
    expect(findMatchingTent(namePriorityCandidates, { name: "Main Tent" })).toBe(
      namePriorityCandidates[3],
    );

    // Falls back to an ID-bearing candidate when target has no IDs and no untagged candidate exists
    const taggedOnly: TentIdentity[] = [{ entry_id: "e1", name: "Main Tent" }];
    expect(findMatchingTent(taggedOnly, { name: "Main Tent" })).toBe(taggedOnly[0]);

    // Empty/blank target name never matches empty candidate names
    expect(findMatchingTent([{ name: "" }, { growbox: "  " }], { name: "  " })).toBeUndefined();
  });
});

describe("svgLiveRing and svgValueTag", () => {
  it("guards non-finite or non-positive svgLiveRing inputs, normalizes -0.0, and escapes title", () => {
    expect(svgLiveRing(Number.NaN, 10, 5, "Live")).toBe(nothing);
    expect(svgLiveRing(10, Number.POSITIVE_INFINITY, 5, "Live")).toBe(nothing);
    expect(svgLiveRing(10, 10, Number.NaN, "Live")).toBe(nothing);
    expect(svgLiveRing(10, 10, 0, "Live")).toBe(nothing);
    expect(svgLiveRing(10, 10, -4, "Live")).toBe(nothing);

    const ringRes = renderSvgFragment(svgLiveRing(-0.04, -0, 5.5, 'Tent <1> & "Live"'));
    expect(ringRes.markup).toContain('cx="0.0" cy="0.0" r="5.5"');
    expect(ringRes.markup).not.toContain("-0.0");
    expect(ringRes.svgEl.querySelector("title")?.textContent).toBe('Tent <1> & "Live"');

    // Blank title omits empty <title> element
    const untitled = renderSvgFragment(svgLiveRing(12.34, 45.67, 5, "   "));
    expect(untitled.markup).toContain('cx="12.3" cy="45.7" r="5"');
    expect(untitled.svgEl.querySelector("title")).toBeNull();
  });

  it("guards invalid svgValueTag geometry, clamps rx/opacity, falls back invalid fontSize, and escapes label", () => {
    const base = { x: 10, y: 20, width: 40, height: 14, textY: 30, label: "1.20 kPa" };
    expect(svgValueTag({ ...base, x: Number.NaN })).toBe(nothing);
    expect(svgValueTag({ ...base, y: Number.NEGATIVE_INFINITY })).toBe(nothing);
    expect(svgValueTag({ ...base, width: Number.NaN })).toBe(nothing);
    expect(svgValueTag({ ...base, height: Number.POSITIVE_INFINITY })).toBe(nothing);
    expect(svgValueTag({ ...base, textY: Number.NaN })).toBe(nothing);
    expect(svgValueTag({ ...base, width: 0 })).toBe(nothing);
    expect(svgValueTag({ ...base, height: -5 })).toBe(nothing);
    expect(svgValueTag({ ...base, x: Number.MAX_VALUE, width: Number.MAX_VALUE })).toBe(nothing);

    // Default options + Lit escaping + -0.0 coordinate normalization
    const defaultTag = renderSvgFragment(
      svgValueTag({
        x: -0.04,
        y: -0.01,
        width: 40,
        height: 14,
        textY: -0.02,
        label: "<1.2 & 'ok'>",
      }),
    );
    expect(defaultTag.markup).toContain('x="0.0" y="0.0" width="40.0" height="14" rx="3.5"');
    expect(defaultTag.markup).toContain('fill-opacity="0.93"');
    expect(defaultTag.svgEl.querySelector("rect")?.hasAttribute("stroke")).toBe(false);
    expect(defaultTag.markup).toContain('x="20.0" y="0.0"');
    expect(defaultTag.markup).toContain('font-size="10"');
    expect(defaultTag.svgEl.querySelector("text")?.textContent).toBe("<1.2 & 'ok'>");

    // Clamped rx (> min(w,h)/2 and < 0), clamped fillOpacity (> 1 and < 0), invalid fontSize fallback, stroke enabled
    const clampedHi = renderSvgFragment(
      svgValueTag({
        ...base,
        rx: 99,
        fontSize: -4,
        fillOpacity: 2.5,
        stroke: true,
      }),
    );
    expect(clampedHi.markup).toContain('rx="7"');
    expect(clampedHi.markup).toContain('font-size="10"');
    expect(clampedHi.markup).toContain('fill-opacity="1"');
    expect(clampedHi.markup).toContain('stroke="var(--divider-color, rgba(127,127,127,0.4))"');

    const clampedLo = renderSvgFragment(
      svgValueTag({
        ...base,
        rx: -10,
        fontSize: 12,
        fillOpacity: -0.5,
      }),
    );
    expect(clampedLo.markup).toContain('rx="0"');
    expect(clampedLo.markup).toContain('font-size="12"');
    expect(clampedLo.markup).toContain('fill-opacity="0"');

    const nonFiniteOpts = renderSvgFragment(
      svgValueTag({
        ...base,
        rx: Number.NaN,
        fontSize: Number.POSITIVE_INFINITY,
        fillOpacity: Number.NaN,
      }),
    );
    expect(nonFiniteOpts.markup).toContain('rx="3.5"');
    expect(nonFiniteOpts.markup).toContain('font-size="10"');
    expect(nonFiniteOpts.markup).toContain('fill-opacity="0.93"');
  });
});

describe("prefersReducedMotion", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("handles true, false, non-boolean, missing, non-function, throwing, and SSR window states", () => {
    vi.stubGlobal("window", {
      matchMedia: vi.fn().mockReturnValue({ matches: true }),
    });
    expect(prefersReducedMotion()).toBe(true);

    vi.stubGlobal("window", {
      matchMedia: vi.fn().mockReturnValue({ matches: false }),
    });
    expect(prefersReducedMotion()).toBe(false);

    vi.stubGlobal("window", {
      matchMedia: vi.fn().mockReturnValue({ matches: "yes" }),
    });
    expect(prefersReducedMotion()).toBe(false);

    vi.stubGlobal("window", {
      matchMedia: vi.fn().mockReturnValue(null),
    });
    expect(prefersReducedMotion()).toBe(false);

    vi.stubGlobal("window", { matchMedia: undefined });
    expect(prefersReducedMotion()).toBe(false);

    vi.stubGlobal("window", { matchMedia: {} });
    expect(prefersReducedMotion()).toBe(false);

    vi.stubGlobal("window", {
      matchMedia: () => {
        throw new Error("matchMedia blocked");
      },
    });
    expect(prefersReducedMotion()).toBe(false);

    vi.stubGlobal("window", undefined);
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe("sanitizeSafeHref and renderExternalLink", () => {
  it("accepts only safe http(s) URLs and safe root-relative / paths", () => {
    expect(sanitizeSafeHref("https://github.com/manndreas/kraut-control")).toBe(
      "https://github.com/manndreas/kraut-control",
    );
    expect(sanitizeSafeHref("  http://localhost:8123/local/guide.md  ")).toBe(
      "http://localhost:8123/local/guide.md",
    );
    expect(sanitizeSafeHref("/")).toBe("/");
    expect(sanitizeSafeHref("  /kraut_control_static/docs/00-intro.md?v=1#top  ")).toBe(
      "/kraut_control_static/docs/00-intro.md?v=1#top",
    );

    const unsafeUrls: Array<string | null | undefined> = [
      null,
      undefined,
      123 as unknown as string,
      "",
      "   ",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "  javascript:alert(1)",
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "\u0000https://example.com",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.com/file",
      "mailto:test@example.com",
      "//evil.example/phish",
      "///evil.example/phish",
      "/\\evil.example/phish",
      "/docs\\evil",
      "/docs/with space",
      "/docs/\u00a0nbsp",
      "/docs/\u007fdel",
      "/docs/<script>",
      '/docs/"quoted',
      "docs/relative-no-slash.md",
      "#fragment-only",
      "https://user:pass@example.com/secret",
      "https://example.com/path\r\ninjected",
      "https://example.com/with space",
    ];
    for (const bad of unsafeUrls) {
      expect(sanitizeSafeHref(bad), `expected reject for ${String(bad)}`).toBeNull();
    }
  });

  it("fails closed for unsafe hrefs and renders accessible, wrap-safe external links for valid hrefs", () => {
    expect(renderExternalLink("javascript:alert(1)", "Evil")).toBe(nothing);
    expect(renderExternalLink("//evil.example/x", "Protocol relative")).toBe(nothing);

    // Valid relative path, single-word label, no aria-label redundancy when suffix omitted
    const relDiv = renderTemplate(renderExternalLink("/local/guide.md", "Kap.\u00a003"));
    const relA = relDiv.querySelector("a");
    assert.ok(relA);
    expect(relA.getAttribute("href")).toBe("/local/guide.md");
    expect(relA.getAttribute("target")).toBe("_blank");
    expect(relA.getAttribute("rel")).toBe("noopener noreferrer");
    expect(relA.getAttribute("aria-label")).toBeNull();
    expect(relA.getAttribute("title")).toBeNull();
    expect(relA.getAttribute("lang")).toBeNull();
    expect(relA.querySelector(".fg-link-tail")?.textContent).toBe("Kap.\u00a003");
    expect(relA.querySelector(".fg-link-icon")).toBeNull();
    expect(relA.querySelector(".kc-ext-link-icon")?.getAttribute("aria-hidden")).toBe("true");

    // Multi-word label, leading icon, custom classes, lang, title, and WCAG 2.5.3 Label in Name
    const richDiv = renderTemplate(
      renderExternalLink("  https://example.com/docs  ", "Hardware Recipes", {
        leadingIcon: " mdi:tools ",
        className: " custom-link ",
        tailClass: " custom-tail ",
        title: " Open hardware recipes ",
        ariaLabel: "External wiring guide",
        lang: " en ",
        externalSuffix: "opens in new tab",
      }),
    );
    const richA = richDiv.querySelector("a");
    assert.ok(richA);
    expect(richA.getAttribute("href")).toBe("https://example.com/docs");
    expect(richA.getAttribute("class")).toBe("fg-ext-link custom-link");
    expect(richA.getAttribute("lang")).toBe("en");
    expect(richA.getAttribute("title")).toBe("Open hardware recipes");
    expect(richA.getAttribute("aria-label")).toBe(
      "Hardware Recipes — External wiring guide (opens in new tab)",
    );
    expect(richA.querySelector(".fg-link-tail")?.getAttribute("class")).toBe(
      "fg-link-tail custom-tail",
    );
    expect(richA.querySelector(".fg-link-tail")?.textContent).toBe("Recipes");
    const leadIcon = richA.querySelector(".fg-link-icon");
    expect(leadIcon?.getAttribute("icon")).toBe("mdi:tools");
    expect(leadIcon?.getAttribute("aria-hidden")).toBe("true");

    // Existing visible text in ariaLabel and duplicate suffix are not duplicated
    const dedupDiv = renderTemplate(
      renderExternalLink("https://example.com/ch03", "Ch. 03", {
        ariaLabel: "VPD — Open chapter (Ch. 03) (opens in new tab)",
        externalSuffix: "opens in new tab",
        leadingIcon: "   ",
      }),
    );
    const dedupA = dedupDiv.querySelector("a");
    assert.ok(dedupA);
    expect(dedupA.getAttribute("aria-label")).toBe(
      "VPD — Open chapter (Ch. 03) (opens in new tab)",
    );
    expect(dedupA.querySelector(".fg-link-icon")).toBeNull();

    // Empty visible label cases for accessible name resolution
    const emptyVisibleSuffix = renderTemplate(
      renderExternalLink("https://example.com", "   ", { externalSuffix: "opens in new tab" }),
    );
    expect(emptyVisibleSuffix.querySelector("a")?.getAttribute("aria-label")).toBe(
      "opens in new tab",
    );

    const emptyVisibleAria = renderTemplate(
      renderExternalLink("https://example.com", "", { ariaLabel: "Read docs" }),
    );
    expect(emptyVisibleAria.querySelector("a")?.getAttribute("aria-label")).toBe("Read docs");

    const allEmptyLabels = renderTemplate(renderExternalLink("https://example.com", ""));
    expect(allEmptyLabels.querySelector("a")?.getAttribute("aria-label")).toBeNull();
  });
});

describe("extractHandbookChapterNum and renderInternalChapterLink", () => {
  it("extracts valid 2-digit chapter prefixes and rejects spoofed queries/hashes or invalid slugs", () => {
    expect(extractHandbookChapterNum("00-planning-and-setup-basics.md")).toBe("00");
    expect(extractHandbookChapterNum("10-priority-stack.MD")).toBe("10");
    expect(extractHandbookChapterNum("03-vpd")).toBe("03");
    expect(
      extractHandbookChapterNum(
        "https://github.com/manndreas/kraut-control/blob/main/docs/guide/en/05-nutrients.md?ref=feat/x#L12",
      ),
    ).toBe("05");
    expect(extractHandbookChapterNum("/docs/07-pests/")).toBe("07");

    expect(extractHandbookChapterNum(null)).toBeNull();
    expect(extractHandbookChapterNum(undefined)).toBeNull();
    expect(extractHandbookChapterNum(42 as unknown as string)).toBeNull();
    expect(extractHandbookChapterNum("")).toBeNull();
    expect(extractHandbookChapterNum("   ")).toBeNull();
    expect(extractHandbookChapterNum("glossary.md")).toBeNull();
    expect(extractHandbookChapterNum("03-.md")).toBeNull();
    expect(extractHandbookChapterNum("03-")).toBeNull();
    expect(extractHandbookChapterNum("3-short.md")).toBeNull();
    expect(extractHandbookChapterNum("003-long.md")).toBeNull();
    expect(extractHandbookChapterNum("03-bad\\slug.md")).toBeNull();
    expect(
      extractHandbookChapterNum("https://example.com/docs/guide.md?redirect=/04-fake"),
    ).toBeNull();
    expect(extractHandbookChapterNum("https://example.com/glossary.md#see/05-fake")).toBeNull();
  });

  it("fails closed on blank chapterNum and renders an accessible internal chapter button", () => {
    const opened: string[] = [];
    expect(renderInternalChapterLink("", "Open", (c) => opened.push(c))).toBe(nothing);
    expect(renderInternalChapterLink("   ", "Open", (c) => opened.push(c))).toBe(nothing);

    const basicDiv = renderTemplate(
      renderInternalChapterLink(" 03 ", "Open in handbook", (c) => opened.push(c)),
    );
    const basicBtn = basicDiv.querySelector("button");
    assert.ok(basicBtn);
    expect(basicBtn.getAttribute("type")).toBe("button");
    expect(basicBtn.getAttribute("data-open-chapter")).toBe("03");
    expect(basicBtn.getAttribute("class")).toBe("fg-ext-link fg-internal-link");
    expect(basicBtn.getAttribute("aria-label")).toBeNull();
    expect(basicBtn.querySelector(".kc-ext-link-icon")?.getAttribute("aria-hidden")).toBe("true");
    basicBtn.click();
    expect(opened).toEqual(["03"]);

    const customDiv = renderTemplate(
      renderInternalChapterLink("00", "Ch. 00", (c) => opened.push(c), {
        leadingIcon: "mdi:book-open-outline",
        className: "setup-ext-link",
        tailClass: "setup-link-tail",
        title: "Open chapter 00",
        ariaLabel: "Planning basics",
        lang: "de",
      }),
    );
    const customBtn = customDiv.querySelector("button");
    assert.ok(customBtn);
    expect(customBtn.getAttribute("class")).toBe("fg-ext-link fg-internal-link setup-ext-link");
    expect(customBtn.getAttribute("lang")).toBe("de");
    expect(customBtn.getAttribute("title")).toBe("Open chapter 00");
    expect(customBtn.getAttribute("aria-label")).toBe("Ch. 00 — Planning basics");
    expect(customBtn.querySelector(".fg-link-icon")?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("renderSearchBox", () => {
  it("renders search input, clear button, count pill, ARIA attributes, and event callbacks", () => {
    const inputs: string[] = [];
    let clears = 0;

    // Empty value: no clear button, no count pill, placeholder used as aria-label
    const emptyDiv = renderTemplate(
      renderSearchBox({
        id: "in-empty",
        value: "",
        placeholder: "Search terms",
        clearLabel: "Clear",
        onInput: (v) => inputs.push(v),
        onClear: () => {
          clears += 1;
        },
      }),
    );
    const emptyInput = emptyDiv.querySelector<HTMLInputElement>("#in-empty");
    assert.ok(emptyInput);
    expect(emptyInput.getAttribute("aria-label")).toBe("Search terms");
    expect(emptyInput.classList.contains("has-clear")).toBe(false);
    expect(emptyInput.hasAttribute("data-diag-search")).toBe(false);
    expect(emptyDiv.querySelector(".fg-search-clear")).toBeNull();
    expect(emptyDiv.querySelector(".fg-search-count")).toBeNull();
    expect(emptyDiv.querySelector(".fg-search-icon")?.getAttribute("aria-hidden")).toBe("true");

    emptyInput.value = "vpd";
    emptyInput.dispatchEvent(new Event("input"));
    expect(inputs).toEqual(["vpd"]);

    // Populated value with custom ariaLabel, data attrs, classes, and live count pill
    const activeDiv = renderTemplate(
      renderSearchBox({
        id: "in-diag",
        value: "mold",
        placeholder: "Search symptoms",
        ariaLabel: "Filter diagnostic symptoms",
        clearLabel: "Clear search",
        countText: "2 / 27",
        rowClass: "extra-row",
        inputClass: "extra-input",
        inputDataAttr: "diag",
        clearDataAttr: "diag",
        countDataAttr: "where",
        onInput: (v) => inputs.push(v),
        onClear: () => {
          clears += 1;
        },
      }),
    );
    const activeInput = activeDiv.querySelector<HTMLInputElement>("#in-diag");
    assert.ok(activeInput);
    expect(activeInput.getAttribute("aria-label")).toBe("Filter diagnostic symptoms");
    expect(activeInput.hasAttribute("data-diag-search")).toBe(true);
    expect(activeInput.classList.contains("has-clear")).toBe(true);
    expect(activeInput.classList.contains("extra-input")).toBe(true);
    expect(activeDiv.querySelector(".fg-search-row")?.classList.contains("extra-row")).toBe(true);

    const clearBtn = activeDiv.querySelector<HTMLButtonElement>(".fg-search-clear");
    assert.ok(clearBtn);
    expect(clearBtn.hasAttribute("data-diag-search-clear")).toBe(true);
    expect(clearBtn.getAttribute("aria-label")).toBe("Clear search");
    expect(clearBtn.getAttribute("title")).toBe("Clear search");
    expect(clearBtn.querySelector("ha-icon")?.getAttribute("aria-hidden")).toBe("true");
    clearBtn.click();
    expect(clears).toBe(1);

    const countEl = activeDiv.querySelector<HTMLSpanElement>(".fg-search-count");
    assert.ok(countEl);
    expect(countEl.hasAttribute("data-where-count")).toBe(true);
    expect(countEl.getAttribute("aria-live")).toBe("polite");
    expect(countEl.getAttribute("aria-atomic")).toBe("true");
    expect(countEl.textContent?.trim()).toBe("2 / 27");

    // Blank placeholder/clearLabel/countText omit empty ARIA/count nodes cleanly
    const blankMetaDiv = renderTemplate(
      renderSearchBox({
        id: "in-blank",
        value: " ",
        placeholder: "   ",
        clearLabel: "   ",
        countText: "   ",
        rowClass: "   ",
        onInput: () => {},
        onClear: () => {},
      }),
    );
    const blankInput = blankMetaDiv.querySelector<HTMLInputElement>("#in-blank");
    expect(blankInput?.getAttribute("aria-label")).toBeNull();
    const blankClear = blankMetaDiv.querySelector<HTMLButtonElement>(".fg-search-clear");
    expect(blankClear?.getAttribute("aria-label")).toBeNull();
    expect(blankClear?.getAttribute("title")).toBeNull();
    expect(blankMetaDiv.querySelector(".fg-search-count")).toBeNull();
  });
});

describe("renderLiveChip", () => {
  it("normalizes tones with prototype safety and forwards only safe badge-* classes", () => {
    const cases: Array<[string, string, boolean]> = [
      ["badge-ok", "is-ok", true],
      ["  is-ok  ", "is-ok", false],
      ["badge-warn", "is-warn", true],
      ["is-warn", "is-warn", false],
      ["badge-danger", "is-danger", true],
      ["is-danger", "is-danger", false],
      ["badge-info", "is-soft", true],
      ["badge-ok injected", "is-soft", false],
      ["constructor", "is-soft", false],
      ["toString", "is-soft", false],
      ["__proto__", "is-soft", false],
      ["hasOwnProperty", "is-soft", false],
    ];
    for (const [badgeCls, expectedTone, forwardsClass] of cases) {
      const div = renderTemplate(
        renderLiveChip({
          value: "24.0 °C",
          badgeCls,
          openDetailsLabel: "Open details",
        }),
      );
      const chip = div.querySelector(".fg-live-chip");
      assert.ok(chip);
      expect(chip.getAttribute("data-tone")).toBe(expectedTone);
      if (forwardsClass) {
        expect(chip.classList.contains(badgeCls.trim())).toBe(true);
      } else {
        expect(chip.classList.contains(badgeCls.trim().split(" ")[0])).toBe(
          badgeCls.trim() === expectedTone,
        );
      }
    }
  });

  it("renders status indicators, compact/labeled modes, clickable button vs read-only span, and clean tooltips", () => {
    // Danger, warn, ok with custom icon, ok with blank icon (dot fallback)
    const dangerDiv = renderTemplate(
      renderLiveChip({ value: "72%", badgeCls: "badge-danger", openDetailsLabel: "Details" }),
    );
    expect(dangerDiv.querySelector(".fg-live-status-icon")?.getAttribute("icon")).toBe(
      "mdi:alert-circle-outline",
    );
    expect(dangerDiv.querySelector(".fg-live-status-icon")?.getAttribute("aria-hidden")).toBe(
      "true",
    );

    const warnDiv = renderTemplate(
      renderLiveChip({ value: "66%", badgeCls: "is-warn", openDetailsLabel: "Details" }),
    );
    expect(warnDiv.querySelector(".fg-live-status-icon")?.getAttribute("icon")).toBe(
      "mdi:alert-outline",
    );

    const okIconDiv = renderTemplate(
      renderLiveChip({
        label: "60/60",
        value: "Ready",
        badgeCls: "badge-ok",
        okIcon: " mdi:check-circle-outline ",
        openDetailsLabel: "Details",
      }),
    );
    expect(okIconDiv.querySelector(".fg-live-status-icon")?.getAttribute("icon")).toBe(
      "mdi:check-circle-outline",
    );
    expect(okIconDiv.querySelector(".fg-live-label")?.textContent).toBe("60/60");
    expect(okIconDiv.querySelector(".fg-live-val")?.textContent).toBe("Ready");

    const okDotDiv = renderTemplate(
      renderLiveChip({
        label: "   ",
        value: "52%",
        badgeCls: "is-ok",
        okIcon: "   ",
        compact: true,
        className: "extra-chip",
        openDetailsLabel: "Details",
      }),
    );
    expect(okDotDiv.querySelector(".fg-live-dot")?.getAttribute("aria-hidden")).toBe("true");
    expect(okDotDiv.querySelector(".fg-live-label")).toBeNull();
    expect(
      okDotDiv.querySelector(".fg-live-chip")?.classList.contains("fg-live-chip-compact"),
    ).toBe(true);
    expect(okDotDiv.querySelector(".fg-live-chip")?.classList.contains("extra-chip")).toBe(true);

    // Whitespace-only entityId stays a read-only span
    const blankEntityDiv = renderTemplate(
      renderLiveChip({
        value: "50%",
        badgeCls: "badge-ok",
        entityId: "   ",
        title: "   ",
        openDetailsLabel: "Open details",
        onOpenEntity: () => {
          throw new Error("should not be clickable");
        },
      }),
    );
    expect(blankEntityDiv.querySelector("button")).toBeNull();
    expect(blankEntityDiv.querySelector("span.fg-live-chip")?.getAttribute("title")).toBeNull();

    // Clickable button trims entityId and handles all 4 title x openDetailsLabel combinations
    const opened: string[] = [];
    const bothTooltipDiv = renderTemplate(
      renderLiveChip({
        value: "25 °C",
        badgeCls: "badge-ok",
        entityId: " sensor.temp ",
        title: "Target: 24–26 °C",
        openDetailsLabel: "Open details",
        onOpenEntity: (id) => opened.push(id),
      }),
    );
    const btn1 = bothTooltipDiv.querySelector<HTMLButtonElement>("button.fg-live-chip");
    assert.ok(btn1);
    expect(btn1.getAttribute("data-entity-id")).toBe("sensor.temp");
    expect(btn1.getAttribute("title")).toBe("Target: 24–26 °C · Open details");
    expect(btn1.querySelector(".fg-live-ext")?.getAttribute("aria-hidden")).toBe("true");
    btn1.click();
    expect(opened).toEqual(["sensor.temp"]);

    const titleOnlyBtn = renderTemplate(
      renderLiveChip({
        value: "25 °C",
        badgeCls: "badge-ok",
        entityId: "sensor.temp",
        title: "Target: 24–26 °C",
        openDetailsLabel: "   ",
        onOpenEntity: () => {},
      }),
    ).querySelector("button");
    expect(titleOnlyBtn?.getAttribute("title")).toBe("Target: 24–26 °C");

    const openOnlyBtn = renderTemplate(
      renderLiveChip({
        value: "25 °C",
        badgeCls: "badge-ok",
        entityId: "sensor.temp",
        title: "",
        openDetailsLabel: "Open details",
        onOpenEntity: () => {},
      }),
    ).querySelector("button");
    expect(openOnlyBtn?.getAttribute("title")).toBe("Open details");

    const noTooltipBtn = renderTemplate(
      renderLiveChip({
        value: "25 °C",
        badgeCls: "badge-ok",
        entityId: "sensor.temp",
        title: "  ",
        openDetailsLabel: "  ",
        onOpenEntity: () => {},
      }),
    ).querySelector("button");
    expect(noTooltipBtn?.getAttribute("title")).toBeNull();
  });
});

describe("renderChartLegend", () => {
  it("handles empty/non-array inputs, renders all swatch styles with aria-hidden, and escapes labels", () => {
    expect(renderChartLegend([])).toBe(nothing);
    expect(renderChartLegend(null as unknown as readonly ChartLegendItem[])).toBe(nothing);

    const legendDiv = renderTemplate(
      renderChartLegend([
        { color: "#03a9f4", label: "Band <1>" },
        { color: "rgba(76, 175, 80, 0.72)", label: "Dot & Co", dot: true },
        { color: "hsl(120 50% 40% / 0.8)", label: "Dashed", dashed: true },
        { color: "teal", label: "Outline", outline: true },
        { color: "var(--primary-text-color, #222)", label: "Ring", ring: true },
        { color: "var(--accent-color)", label: "Bare var" },
        {
          color: "var(--ha-card-background, var(--card-background-color, #fff))",
          label: "Nested var",
        },
      ]),
    );
    const items = Array.from(legendDiv.querySelectorAll(".chart-legend-item"));
    expect(items.length).toBe(7);
    const firstSwatch = items[0].querySelector(".chart-swatch");
    expect(firstSwatch?.getAttribute("class")).toBe("chart-swatch");
    expect(firstSwatch?.getAttribute("style")).toBe("--swatch: #03a9f4;");
    expect(firstSwatch?.getAttribute("aria-hidden")).toBe("true");
    expect(items[0].textContent).toBe("Band <1>");
    expect(items[1].querySelector(".chart-swatch")?.getAttribute("class")).toBe(
      "chart-swatch chart-swatch-dot",
    );
    expect(items[1].textContent).toBe("Dot & Co");
    expect(items[2].querySelector(".chart-swatch")?.getAttribute("class")).toBe(
      "chart-swatch chart-swatch-dashed",
    );
    expect(items[3].querySelector(".chart-swatch")?.getAttribute("class")).toBe(
      "chart-swatch chart-swatch-outline",
    );
    expect(items[4].querySelector(".chart-swatch")?.getAttribute("class")).toBe(
      "chart-swatch chart-swatch-ring",
    );
    expect(items[5].querySelector(".chart-swatch")?.getAttribute("style")).toBe(
      "--swatch: var(--accent-color);",
    );
    expect(items[6].querySelector(".chart-swatch")?.getAttribute("style")).toBe(
      "--swatch: var(--ha-card-background, var(--card-background-color, #fff));",
    );
  });

  it("sanitizes unsafe CSS color strings and XSS/injection attempts to a safe default swatch", () => {
    const unsafeColors: string[] = [
      'red"><img src=x onerror=alert(1)>',
      "red; background-image: url(https://evil.example/x)",
      "url(javascript:alert(1))",
      "expression(alert(1))",
      "var(--x, url(https://evil.example/a))",
      "var(--a, var(--b, var(--c, #fff)))",
      "var(not-a-custom-prop, #fff)",
      "var(--a, )",
      "var(--a",
      "#fff\n;color:red",
      "",
      "   ",
      123 as unknown as string,
    ];
    for (const badColor of unsafeColors) {
      const htmlStr = renderMarkup(renderChartLegend([{ color: badColor, label: "Item" }]));
      expect(htmlStr, `expected sanitized swatch for ${String(badColor)}`).toContain(
        'style="--swatch: var(--secondary-text-color, #888);"',
      );
      expect(htmlStr).not.toContain("onerror=");
      expect(htmlStr).not.toContain("background-image");
    }
  });
});
