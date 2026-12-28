/**
 * Focused tests for Field Guide botanical SVGs: prototype safety, unique <defs> IDs,
 * accessibility attributes, injection safety, theme tokens, and 27-symptom geometry integrity.
 */

import assert from "node:assert/strict";
import { html, render } from "lit";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";
import { describe, test } from "vitest";

import { SYMPTOM_LIVE_GROUPS } from "../src/cards/field_guide/fallbacks.ts";
import {
  renderBotanicalLeafEmblem,
  renderSymptomSvg,
  renderZoneSilhouetteSvg,
  type TriageZoneId,
} from "../src/cards/field_guide/svgs.ts";
import { renderDiagnosticsTab } from "../src/cards/field_guide/tabs/diagnostics.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");

const XML_NCNAME_RE = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
const PROTOTYPE_KEYS = [
  "__proto__",
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "prototype",
] as const;

function extractSvgIds(markup: string): string[] {
  return [...markup.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
}

function extractSvgUrlRefs(markup: string): string[] {
  return [...markup.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
}

function parseSvgElement(markup: string): SVGSVGElement {
  const host = document.createElement("div");
  host.innerHTML = markup;
  const svg = host.querySelector("svg");
  assert.ok(svg, "Expected valid root <svg> element");
  return svg;
}

describe("Field Guide SVGs: prototype safety and lookup guards", () => {
  test("renderSymptomSvg falls back cleanly on Object.prototype keys, nullish, and unknown inputs", () => {
    const invalidInputs: unknown[] = [
      ...PROTOTYPE_KEYS,
      "",
      "   ",
      "nonexistent_symptom",
      null,
      undefined,
    ];

    for (const raw of invalidInputs) {
      const markup = renderSymptomSvg(raw as string);
      assert.ok(markup.startsWith("<svg ") && markup.endsWith("</svg>"));
      assert.ok(!markup.includes("[object"), `Unexpected object coercion for ${String(raw)}`);
      assert.ok(!/\b(?:NaN|Infinity|undefined)\b/.test(markup));
      // Fallback renders the 3-stop healthy botanical leaf gradient.
      assert.ok(markup.includes("#56a85f"));
      assert.ok(markup.includes("#489451"));
      assert.ok(markup.includes("#32753b"));
      assert.equal(extractSvgIds(markup).length, 8);
    }
  });

  test("renderZoneSilhouetteSvg falls back to dimmed neutral silhouette on prototype keys and unknown inputs", () => {
    const invalidInputs: unknown[] = [
      ...PROTOTYPE_KEYS,
      "",
      "   ",
      "unknown_zone",
      'lower"><script>alert(1)</script>',
      null,
      undefined,
    ];

    for (const raw of invalidInputs) {
      const markup = renderZoneSilhouetteSvg(raw as string);
      assert.ok(markup.startsWith("<svg ") && markup.endsWith("</svg>"));
      assert.ok(!markup.includes("<ellipse"), `Unexpected aura ellipse for ${String(raw)}`);
      assert.ok(!markup.includes("<circle"), `Unexpected pest overlay circle for ${String(raw)}`);
      assert.ok(!markup.includes("<script>"));
      assert.ok(!markup.includes("var(--fg-ok-accent"));
      assert.ok(!markup.includes("var(--kc-warn-accent"));
      assert.ok(!markup.includes("var(--fg-err-text"));
      assert.ok(markup.includes("var(--secondary-text-color, #788b7f)"));
    }
  });

  test("null-prototype maps remain isolated even if Object.prototype is mutated", () => {
    const proto = Object.prototype as Record<string, unknown>;
    const key = "__kc_proto_probe__";
    proto[key] = () => "<script>PROTO_POLLUTED_PAYLOAD</script>";
    try {
      const symMarkup = renderSymptomSvg(key);
      assert.ok(!symMarkup.includes("PROTO_POLLUTED_PAYLOAD"));
      assert.ok(!symMarkup.includes("<script>"));
      assert.ok(symMarkup.includes("#489451"));

      const zoneMarkup = renderZoneSilhouetteSvg(key);
      assert.ok(!zoneMarkup.includes("PROTO_POLLUTED_PAYLOAD"));
      assert.ok(!zoneMarkup.includes("<ellipse"));
      assert.ok(!zoneMarkup.includes("<circle"));
    } finally {
      delete proto[key];
    }
  });
});

describe("Field Guide SVGs: unique <defs> IDs in a shared ShadowRoot", () => {
  test("repeat calls to renderSymptomSvg never emit duplicate gradient or clipPath IDs", () => {
    const seen = new Set<string>();
    const samples = [
      renderSymptomSvg("n_def"),
      renderSymptomSvg("n_def"),
      renderSymptomSvg("n_def", "thumb"),
      renderSymptomSvg("n_def", "thumb"),
      renderSymptomSvg("n_def", "thumb--1"),
      renderSymptomSvg("n_def", "thumb-1"),
      renderSymptomSvg("bad!"),
      renderSymptomSvg("bad?"),
      renderSymptomSvg(""),
      renderSymptomSvg("!!!", "---"),
    ];

    for (const svg of samples) {
      const ids = extractSvgIds(svg);
      const refs = extractSvgUrlRefs(svg);
      assert.ok(ids.length >= 2);
      for (const id of ids) {
        assert.match(id, XML_NCNAME_RE, `Invalid SVG id: ${id}`);
        assert.ok(!seen.has(id), `Colliding SVG id across instances: ${id}`);
        seen.add(id);
      }
      for (const ref of refs) {
        assert.ok(ids.includes(ref), `Dangling url(#${ref}) reference`);
      }
    }
  });

  test("diagnostics tab renders search results, zone list, and detail SVG in one ShadowRoot with zero ID collisions", () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });

    // Query matches "n_def" inside the active "lower" zone so the same symptom renders simultaneously
    // in search results ("thumb"), zone list ("thumb"), and detail card (bare).
    const tpl = renderDiagnosticsTab({
      loc: enLocale,
      zoneId: "lower",
      symptomId: "n_def",
      search: "yellow",
      docsUrl: (file) => `https://example.test/${file}`,
      activeCtx: null,
      live: null,
      canAskAi: false,
      callbacks: {
        onSelectZone: () => {},
        onSelectSymptom: () => {},
        onSearchInput: () => {},
        onClearSearch: () => {},
        onSelectSearchMatch: () => {},
        onAskAiAboutSymptom: () => {},
        onOpenEntity: () => {},
        onScrollSymptoms: () => {},
        onSymptomScroll: () => {},
      },
    });
    render(tpl, shadow);

    const searchHits = shadow.querySelectorAll("[data-diag-search-hit]");
    assert.ok(searchHits.length >= 2, "Expected overlapping search hits");
    assert.ok(shadow.querySelector('[data-diag-search-hit="lower:n_def"]'));

    const allIds = Array.from(shadow.querySelectorAll<SVGElement>("svg [id]")).map((el) => el.id);
    assert.ok(allIds.length > 40);
    const uniqueIds = new Set(allIds);
    assert.equal(
      uniqueIds.size,
      allIds.length,
      `Found duplicate SVG <defs> IDs in ShadowRoot (${allIds.length} total, ${uniqueIds.size} unique)`,
    );
    assert.ok(allIds.some((id) => id.includes("-thumb-")));
  });
});

describe("Field Guide SVGs: accessibility, sanitization, and emblem rendering", () => {
  test("decorative zone and symptom SVGs set aria-hidden, focusable=false, and valid viewBox", () => {
    const zones: readonly TriageZoneId[] = ["lower", "upper", "flowers", "whole", "pests"];
    for (const zoneId of zones) {
      const svg = parseSvgElement(renderZoneSilhouetteSvg(zoneId));
      assert.equal(svg.getAttribute("aria-hidden"), "true");
      assert.equal(svg.getAttribute("focusable"), "false");
      assert.equal(svg.getAttribute("viewBox"), "0 0 48 64");
      assert.equal(svg.getAttribute("width"), "44");
      assert.equal(svg.getAttribute("height"), "58");
      assert.equal(svg.getAttribute("class"), "zone-svg");
    }

    for (const symId of Object.keys(SYMPTOM_LIVE_GROUPS)) {
      const svg = parseSvgElement(renderSymptomSvg(symId));
      assert.equal(svg.getAttribute("aria-hidden"), "true");
      assert.equal(svg.getAttribute("focusable"), "false");
      assert.equal(svg.getAttribute("viewBox"), "0 0 120 96");
      assert.equal(svg.getAttribute("width"), "120");
      assert.equal(svg.getAttribute("height"), "96");
      assert.equal(svg.getAttribute("class"), "symptom-svg");
    }
  });

  test("renderZoneSilhouetteSvg applies Light/Dark-safe CSS tokens per zone", () => {
    const lower = renderZoneSilhouetteSvg("lower");
    assert.ok(lower.includes('cy="39.5"'));
    assert.ok(lower.includes('fill="var(--fg-ok-accent, #2d9c58)"'));
    assert.ok(!lower.includes("var(--kc-warn-accent"));

    const upper = renderZoneSilhouetteSvg("upper");
    assert.ok(upper.includes('cy="24.5"'));
    assert.ok(upper.includes('fill="var(--fg-ok-accent, #2d9c58)"'));

    const flowers = renderZoneSilhouetteSvg("flowers");
    assert.ok(flowers.includes('cy="11.5"'));
    assert.ok(flowers.includes('fill="var(--kc-warn-accent, #b87c14)"'));

    const whole = renderZoneSilhouetteSvg("whole");
    assert.ok(whole.includes('cy="28.5"'));
    assert.ok(whole.includes('fill="var(--fg-ok-accent, #2d9c58)"'));
    assert.ok(whole.includes('fill="var(--kc-warn-accent, #b87c14)"'));

    const pests = renderZoneSilhouetteSvg("pests");
    assert.ok(!pests.includes("<ellipse"));
    assert.ok(pests.includes('stroke="var(--fg-err-text, #d94f4b)"'));
    assert.ok(pests.includes('fill="var(--fg-err-text, #d94f4b)"'));
  });

  test("renderSymptomSvg neutralizes injection payloads in both symptomId and idSuffix", () => {
    const markup = renderSymptomSvg('n_def"><script>alert(1)</script>', 'x" onload="evil()');
    assert.ok(!markup.includes("<script>"));
    assert.ok(!markup.includes("onload="));
    const svg = parseSvgElement(markup);
    assert.equal(svg.querySelector("script"), null);
    for (const id of extractSvgIds(markup)) {
      assert.match(id, XML_NCNAME_RE);
    }
  });

  test("renderBotanicalLeafEmblem supports optional petioleColor, safe IDs, repeat uniqueness, and attribute escaping", () => {
    const baseOpts = {
      idPrefix: "hero",
      topColor: "#64bf70",
      midColor: "#459950",
      botColor: "#2e7338",
      stroke: "#1d4b25",
      veinColor: "#255d2e",
    };

    const withDefaultPetiole = renderBotanicalLeafEmblem(baseOpts);
    assert.ok(withDefaultPetiole.includes('id="hero-bg"'));
    assert.ok(withDefaultPetiole.includes('fill="url(#hero-bg)"'));
    assert.ok(withDefaultPetiole.includes('fill="#1d4b25"'));

    // Repeat call with identical idPrefix receives a unique disambiguated prefix.
    const repeatEmblem = renderBotanicalLeafEmblem({ ...baseOpts, petioleColor: "#335c38" });
    assert.ok(repeatEmblem.includes('fill="#335c38"'));
    const firstIds = new Set(extractSvgIds(withDefaultPetiole));
    const repeatIds = extractSvgIds(repeatEmblem);
    assert.equal(repeatIds.length, 8);
    for (const id of repeatIds) {
      assert.match(id, XML_NCNAME_RE);
      assert.ok(!firstIds.has(id), `Emblem repeat call collided on id ${id}`);
    }

    // Numeric, empty, and punctuation-only idPrefix values normalize to valid XML NCNames.
    const numericPrefix = renderBotanicalLeafEmblem({
      ...baseOpts,
      idPrefix: "42_badge",
      petioleColor: "",
    });
    assert.ok(numericPrefix.includes('id="emblem-42_badge-bg"'));
    assert.ok(numericPrefix.includes('fill="#1d4b25"'));

    const emptyPrefix = renderBotanicalLeafEmblem({ ...baseOpts, idPrefix: "!!!" });
    assert.ok(emptyPrefix.includes('id="emblem-bg"'));

    // Malicious color & idPrefix inputs cannot break out of SVG attributes or inject tags.
    const hostile = renderBotanicalLeafEmblem({
      idPrefix: 'evil"><script>alert(1)</script>',
      topColor: '#fff"/><script>alert(1)</script>',
      midColor: "red' onload='alert(2)",
      botColor: "blue&green",
      stroke: '#111" onclick="x',
      veinColor: "<svg/onload=1>",
      petioleColor: '#222"><img src=x>',
    });
    assert.ok(!hostile.includes("<script>"));
    assert.ok(!hostile.includes("<img "));
    assert.ok(!hostile.includes('" onclick='));
    assert.ok(!hostile.includes("' onload="));
    assert.ok(hostile.includes("&quot;"));
    assert.ok(hostile.includes("&#39;"));
    assert.ok(hostile.includes("&amp;"));
    assert.ok(hostile.includes("&lt;"));

    const host = document.createElement("div");
    render(html`<svg viewBox="0 0 120 96">${unsafeSVG(hostile)}</svg>`, host);
    assert.equal(host.querySelector("script"), null);
    assert.equal(host.querySelector("img"), null);
    assert.equal(host.querySelector("[onclick]"), null);
    assert.equal(host.querySelector("[onload]"), null);
  });
});

describe("Field Guide SVGs: complete 27-symptom coverage and geometry integrity", () => {
  test("every symptom in SYMPTOM_LIVE_GROUPS and EN/DE locales has a dedicated well-formed illustration", () => {
    const enIds = enLocale.triage_zones.flatMap((z) => z.symptoms.map((s) => s.id));
    const deIds = deLocale.triage_zones.flatMap((z) => z.symptoms.map((s) => s.id));
    const liveIds = Object.keys(SYMPTOM_LIVE_GROUPS);

    assert.equal(enIds.length, 27);
    assert.deepEqual(enIds, deIds);
    assert.deepEqual([...enIds].sort(), [...liveIds].sort());

    for (const symId of enIds) {
      const markup = renderSymptomSvg(symId);
      // Every registered symptom renders its own renderer rather than the generic 3-stop fallback.
      assert.ok(
        !markup.includes('stop-color="#56a85f"'),
        `Symptom ${symId} unexpectedly fell back to generic leaf`,
      );
      assert.ok(markup.includes('fill="var(--kc-surface-recessed, rgba(127,127,127,0.06))"'));
      assert.ok(markup.includes('stroke="var(--divider-color, rgba(127,127,127,0.28))"'));
      assert.ok(!/\b(?:NaN|Infinity|undefined|null)\b/.test(markup), `Invalid number in ${symId}`);

      const ids = extractSvgIds(markup);
      const refs = extractSvgUrlRefs(markup);
      assert.equal(new Set(ids).size, ids.length, `Duplicate internal id in ${symId}`);
      for (const ref of refs) {
        assert.ok(ids.includes(ref), `Missing defs id "${ref}" in ${symId}`);
      }

      const svg = parseSvgElement(markup);
      const paths = Array.from(svg.querySelectorAll("path"));
      assert.ok(paths.length >= 4, `Expected botanical paths in ${symId}`);
      for (const p of paths) {
        const d = p.getAttribute("d") || "";
        assert.match(d.trim(), /^[Mm]/, `Path in ${symId} must start with moveto: ${d}`);
        const stripped = d.replace(
          /[MLHVCSQTAZmlhvcsqtaz]|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[\s,]+/g,
          "",
        );
        assert.equal(stripped, "", `Unexpected tokens "${stripped}" in path for ${symId}`);
      }
    }
  });

  test("ID tracker stays bounded past 128 distinct keys while preserving uniqueness", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 140; i += 1) {
      const svg = renderSymptomSvg(`bounded_probe_${i}`);
      const ids = extractSvgIds(svg);
      assert.equal(ids.length, 8);
      for (const id of ids) {
        assert.match(id, XML_NCNAME_RE);
        assert.ok(!seen.has(id), `Duplicate id after tracker cap: ${id}`);
        seen.add(id);
      }
    }
    assert.equal(seen.size, 140 * 8);
  });
});
