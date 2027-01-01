/**
 * Structural, accessibility, i18n, theme-token, numerical-safety, and XSS tests
 * for Field Guide botanical SVGs, handbook diagrams, chart renderers, and chart primitives.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { nothing, render, type SVGTemplateResult, svg, type TemplateResult } from "lit";
import { describe, test } from "vitest";

import {
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderVpdHeatmapSvg,
} from "../src/cards/field_guide/charts_calculators.ts";
import {
  renderPhaseProfileChartSvg,
  renderSubstrateVwcChartSvg,
} from "../src/cards/field_guide/charts_targets.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import {
  clamp,
  renderChartLegend,
  svgLiveRing,
  svgValueTag,
} from "../src/cards/field_guide/primitives.ts";
import {
  renderBotanicalLeafEmblem,
  renderSymptomSvg,
  renderZoneSilhouetteSvg,
} from "../src/cards/field_guide/svgs.ts";
import type {
  LiveTentReading,
  LiveZoneReading,
  PhaseChartMetric,
} from "../src/cards/field_guide/types.ts";
import type { NumberBand, PhaseReference, SubstrateReference } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");

const XML_NCNAME_RE = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
const GEOM_ATTRS = [
  "x",
  "y",
  "width",
  "height",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x1",
  "y1",
  "x2",
  "y2",
] as const;
const NON_NEGATIVE_GEOM_ATTRS = new Set<string>(["width", "height", "r", "rx", "ry"]);
const URL_REF_ATTRS = ["fill", "stroke", "clip-path", "mask", "filter"] as const;
const FORBIDDEN_XSS_SELECTOR = "script, iframe, img, object, embed, svg[onload]";

const XSS_PAYLOAD = '"><img src=x onerror=alert(1)><script>alert(1)</script>';
const PROTOTYPE_KEYS = [
  "__proto__",
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
] as const;

function asInvalid<T>(value: unknown): T {
  return value as T;
}

function makeLive(overrides: Partial<LiveTentReading> = {}): LiveTentReading {
  return {
    temp: null,
    rh: null,
    vpd: null,
    dpSpread: null,
    condRisk: null,
    dli: null,
    ppfd: null,
    dryingEq: null,
    roomTemp: null,
    roomRh: null,
    isLightsOn: true,
    leafOffset: -1.5,
    hoursOn: 12,
    zones: [],
    jars: [],
    ...overrides,
  };
}

function makeZone(overrides: Partial<LiveZoneReading> = {}): LiveZoneReading {
  return {
    name: "Zone 1",
    substrate: "coco_rockwool",
    vwc: 54.5,
    ec: null,
    ph: null,
    waterTemp: null,
    ...overrides,
  };
}

function parseFragment(input: string | TemplateResult | typeof nothing): HTMLDivElement {
  const host = document.createElement("div");
  if (typeof input === "string") {
    host.innerHTML = input;
  } else if (input !== nothing) {
    render(input, host);
  }
  return host;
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

function renderToMarkup(input: TemplateResult | typeof nothing): string {
  if (input === nothing) return "";
  return serializeWithoutComments(parseFragment(input));
}

function renderSvgChildToMarkup(input: SVGTemplateResult | typeof nothing): string {
  if (input === nothing) return "";
  const host = document.createElement("div");
  render(svg`<svg>${input}</svg>`, host);
  const svgEl = host.querySelector("svg");
  assert.ok(svgEl);
  return serializeWithoutComments(svgEl);
}

function parseSingleSvg(
  input: string | TemplateResult | typeof nothing,
  label: string,
): SVGSVGElement {
  const host = parseFragment(input);
  const svgs = host.querySelectorAll("svg");
  assert.equal(svgs.length, 1, `${label}: expected exactly 1 <svg> element`);
  const svg = svgs[0];
  assert.ok(svg, `${label}: missing <svg> element`);
  const viewBox = svg.getAttribute("viewBox");
  assert.ok(viewBox, `${label}: missing viewBox`);
  const parts = viewBox.trim().split(/\s+/).map(Number);
  assert.equal(parts.length, 4, `${label}: viewBox must have 4 numeric components`);
  for (const n of parts) {
    assert.ok(Number.isFinite(n), `${label}: non-finite viewBox coordinate in "${viewBox}"`);
  }
  assert.ok(parts[2] > 0 && parts[3] > 0, `${label}: viewBox width/height must be positive`);
  return svg;
}

function extractLocalUrlRef(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("url(#") || !trimmed.endsWith(")")) return null;
  return trimmed.slice(5, -1);
}

function assertSvgIdsAndRefs(svg: Element, label: string): string[] {
  const ids: string[] = [];
  const idSet = new Set<string>();
  for (const el of svg.querySelectorAll("[id]")) {
    const id = el.getAttribute("id") ?? "";
    assert.ok(XML_NCNAME_RE.test(id), `${label}: invalid XML NCName id "${id}"`);
    assert.ok(!idSet.has(id), `${label}: duplicate id "${id}" within SVG`);
    idSet.add(id);
    ids.push(id);
  }
  for (const el of svg.querySelectorAll("*")) {
    for (const attr of URL_REF_ATTRS) {
      const refId = extractLocalUrlRef(el.getAttribute(attr));
      if (refId !== null) {
        assert.ok(idSet.has(refId), `${label}: dangling ${attr}="url(#${refId})" reference`);
      }
    }
  }
  return ids;
}

function assertFiniteSvgGeometry(svg: Element, label: string): void {
  const elements = [svg, ...svg.querySelectorAll("*")];
  for (const el of elements) {
    const isGradient =
      el.tagName.toLowerCase() === "lineargradient" ||
      el.tagName.toLowerCase() === "radialgradient";
    for (const attr of GEOM_ATTRS) {
      const raw = el.getAttribute(attr);
      if (raw === null) continue;
      const numericText = isGradient && raw.endsWith("%") ? raw.slice(0, -1) : raw;
      assert.notEqual(numericText, "-0.0", `${label}: negative zero in ${el.tagName} ${attr}`);
      const num = Number(numericText);
      assert.ok(Number.isFinite(num), `${label}: non-finite ${el.tagName} ${attr}="${raw}"`);
      if (NON_NEGATIVE_GEOM_ATTRS.has(attr)) {
        assert.ok(num >= 0, `${label}: negative ${el.tagName} ${attr}="${raw}"`);
      }
    }
    const points = el.getAttribute("points");
    if (points !== null) {
      const coords = points.trim().split(/[\s,]+/);
      assert.ok(coords.length >= 2 && coords.length % 2 === 0, `${label}: malformed points`);
      for (const token of coords) {
        assert.notEqual(token, "-0.0", `${label}: negative zero in points`);
        assert.ok(Number.isFinite(Number(token)), `${label}: non-finite point "${token}"`);
      }
    }
  }
}

function assertNoXssInjection(
  input: string | TemplateResult | typeof nothing,
  label: string,
): HTMLDivElement {
  const host = parseFragment(input);
  if (typeof input === "string") {
    assert.ok(!input.toLowerCase().includes("<script"), `${label}: raw <script> tag in markup`);
    assert.ok(!input.toLowerCase().includes("<img"), `${label}: raw <img> tag in markup`);
  }
  assert.equal(
    host.querySelectorAll(FORBIDDEN_XSS_SELECTOR).length,
    0,
    `${label}: injected forbidden element in DOM`,
  );
  for (const el of host.querySelectorAll("*")) {
    for (const attr of Array.from(el.attributes)) {
      assert.ok(
        !attr.name.toLowerCase().startsWith("on"),
        `${label}: injected event handler attribute "${attr.name}"`,
      );
      assert.ok(
        !attr.value.toLowerCase().includes("javascript:"),
        `${label}: injected javascript: URI in "${attr.name}"`,
      );
    }
  }
  return host;
}

describe("Field Guide botanical SVGs & zone silhouettes", () => {
  test("renders structurally valid SVGs with unique <defs> IDs for all 5 zones and 27 symptoms", () => {
    assert.equal(enLocale.triage_zones.length, 5);
    assert.equal(deLocale.triage_zones.length, 5);

    const seenSymptomIds = new Set<string>();
    let totalSymptoms = 0;

    for (const zone of enLocale.triage_zones) {
      const zoneMarkup = renderZoneSilhouetteSvg(zone.id);
      const zoneSvg = parseSingleSvg(zoneMarkup, `zone:${zone.id}`);
      assert.equal(zoneSvg.getAttribute("class"), "zone-svg");
      assert.equal(zoneSvg.getAttribute("viewBox"), "0 0 48 64");
      assert.equal(zoneSvg.getAttribute("aria-hidden"), "true");
      assert.equal(zoneSvg.getAttribute("focusable"), "false");
      assertFiniteSvgGeometry(zoneSvg, `zone:${zone.id}`);

      if (zone.id === "pests") {
        assert.equal(zoneSvg.querySelectorAll("ellipse").length, 0);
        assert.ok(zoneSvg.querySelectorAll("circle").length >= 5, "pests loupe circles");
        assert.ok(zoneSvg.querySelectorAll("line").length >= 1, "pests loupe handle");
        assert.ok(zoneMarkup.includes("var(--fg-err-text, #d94f4b)"));
      } else {
        const aura = zoneSvg.querySelector("ellipse");
        assert.ok(aura, `zone:${zone.id} should render highlight aura ellipse`);
        const expectedToken =
          zone.id === "flowers" ? "var(--kc-warn-accent, #b87c14)" : "var(--fg-ok-accent, #2d9c58)";
        assert.equal(aura.getAttribute("fill"), expectedToken);
      }

      for (const sym of zone.symptoms) {
        totalSymptoms += 1;
        const symMarkup = renderSymptomSvg(sym.id);
        const symSvg = parseSingleSvg(symMarkup, `symptom:${sym.id}`);
        assert.equal(symSvg.getAttribute("class"), "symptom-svg");
        assert.equal(symSvg.getAttribute("viewBox"), "0 0 120 96");
        assert.equal(symSvg.getAttribute("aria-hidden"), "true");
        assert.equal(symSvg.getAttribute("focusable"), "false");
        assert.ok(symSvg.querySelector("defs"), `symptom:${sym.id} missing <defs>`);
        assertFiniteSvgGeometry(symSvg, `symptom:${sym.id}`);

        const cardBackdrop = symSvg.querySelector("rect");
        assert.ok(cardBackdrop, `symptom:${sym.id} missing backdrop rect`);
        assert.equal(
          cardBackdrop.getAttribute("fill"),
          "var(--kc-surface-recessed, rgba(127,127,127,0.06))",
        );
        assert.equal(
          cardBackdrop.getAttribute("stroke"),
          "var(--divider-color, rgba(127,127,127,0.28))",
        );

        const ids = assertSvgIdsAndRefs(symSvg, `symptom:${sym.id}`);
        assert.ok(ids.length > 0, `symptom:${sym.id} should define at least one <defs> ID`);
        for (const id of ids) {
          assert.ok(!seenSymptomIds.has(id), `Duplicate SVG <defs> ID across symptoms: ${id}`);
          seenSymptomIds.add(id);
        }
      }
    }

    assert.equal(totalSymptoms, 27);
  });

  test("disambiguates repeated symptom and emblem renders so <defs> IDs never collide", () => {
    const firstSvg = parseSingleSvg(renderSymptomSvg("n_def"), "n_def#1");
    const secondSvg = parseSingleSvg(renderSymptomSvg("n_def"), "n_def#2");
    const suffixedSvg = parseSingleSvg(renderSymptomSvg("n_def", "detail"), "n_def:detail");

    const firstIds = new Set(assertSvgIdsAndRefs(firstSvg, "n_def#1"));
    const secondIds = assertSvgIdsAndRefs(secondSvg, "n_def#2");
    const suffixedIds = assertSvgIdsAndRefs(suffixedSvg, "n_def:detail");

    assert.ok(secondIds.length > 0);
    for (const id of secondIds) {
      assert.ok(!firstIds.has(id), `Repeat render collided on ID "${id}"`);
    }
    assert.ok(suffixedIds.some((id) => id.includes("detail")));

    const emblemOpts = {
      idPrefix: "badge-emblem",
      topColor: "#6bc46d",
      midColor: "#489e4e",
      botColor: "#2d6f34",
      stroke: "#1d4b23",
      veinColor: "#255d2b",
    };
    const e1 = parseSingleSvg(
      `<svg viewBox="0 0 120 96">${renderBotanicalLeafEmblem(emblemOpts)}</svg>`,
      "emblem#1",
    );
    const e2 = parseSingleSvg(
      `<svg viewBox="0 0 120 96">${renderBotanicalLeafEmblem(emblemOpts)}</svg>`,
      "emblem#2",
    );
    const e1Ids = new Set(assertSvgIdsAndRefs(e1, "emblem#1"));
    const e2Ids = assertSvgIdsAndRefs(e2, "emblem#2");
    assert.equal(e1Ids.size, 8, "7 leaflet clipPaths + 1 linearGradient");
    assert.equal(e2Ids.length, 8);
    for (const id of e2Ids) {
      assert.ok(!e1Ids.has(id), `Repeat emblem render collided on ID "${id}"`);
    }
    assertFiniteSvgGeometry(e1, "emblem#1");

    // Empty and digit-leading prefixes normalize into valid XML NCName IDs.
    const emptyPrefixSvg = parseSingleSvg(
      `<svg viewBox="0 0 120 96">${renderBotanicalLeafEmblem({ ...emblemOpts, idPrefix: "!!!" })}</svg>`,
      "emblem:empty-prefix",
    );
    const digitPrefixSvg = parseSingleSvg(
      `<svg viewBox="0 0 120 96">${renderBotanicalLeafEmblem({ ...emblemOpts, idPrefix: "42leaf" })}</svg>`,
      "emblem:digit-prefix",
    );
    assert.ok(assertSvgIdsAndRefs(emptyPrefixSvg, "emblem:empty-prefix")[0].startsWith("emblem-"));
    assert.ok(
      assertSvgIdsAndRefs(digitPrefixSvg, "emblem:digit-prefix")[0].startsWith("emblem-42leaf-"),
    );
  });

  test("falls back cleanly for unknown IDs and Object.prototype keys", () => {
    for (const invalidId of ["nonexistent_symptom", "", ...PROTOTYPE_KEYS]) {
      const markup = renderSymptomSvg(invalidId);
      const svg = parseSingleSvg(markup, `fallback-symptom:${invalidId}`);
      assert.equal(svg.getAttribute("aria-hidden"), "true");
      assert.equal(svg.getAttribute("focusable"), "false");
      assertSvgIdsAndRefs(svg, `fallback-symptom:${invalidId}`);
      assertFiniteSvgGeometry(svg, `fallback-symptom:${invalidId}`);
      const stopColors = Array.from(svg.querySelectorAll("defs linearGradient stop")).map((s) =>
        s.getAttribute("stop-color"),
      );
      assert.deepEqual(stopColors, ["#56a85f", "#489451", "#32753b"]);
    }

    for (const invalidZone of ["unknown_zone", "", ...PROTOTYPE_KEYS]) {
      const markup = renderZoneSilhouetteSvg(invalidZone);
      const svg = parseSingleSvg(markup, `fallback-zone:${invalidZone}`);
      assert.equal(svg.querySelectorAll("ellipse").length, 0);
      assert.equal(svg.querySelectorAll("circle").length, 0);
      assert.ok(!markup.includes("var(--fg-ok-accent"));
      assert.ok(!markup.includes("var(--kc-warn-accent"));
      assert.ok(!markup.includes("var(--fg-err-text"));
      assert.ok(markup.includes("var(--secondary-text-color, #788b7f)"));
    }
  });
});

describe("Handbook, README & brand SVG assets", () => {
  const docsImagesDir = path.resolve(import.meta.dirname, "../../docs/images");
  const guideDir = path.join(docsImagesDir, "guide");

  function parseSvgFile(content: string, label: string): SVGSVGElement {
    // happy-dom's HTML parser truncates SVG markup when <style> contains CSS/CDATA blocks.
    const htmlSafe = content
      .trim()
      .replace(/^<\?xml[^?]*\?>\s*/, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
    return parseSingleSvg(htmlSafe, label);
  }

  test("all 32 bilingual handbook SVG diagrams and README/brand SVGs parse with valid viewBox, primitives, and resolved IDs", () => {
    const chapterStems = [
      "ch00-tent-airflow-setup",
      "ch01-lifecycle-photoperiod",
      "ch02-propagation-clones-breeding",
      "ch03-ppfd-dli-distance",
      "ch04-vpd-coupled-climate",
      "ch05-substrate-dryback-curves",
      "ch06-ph-nutrient-availability",
      "ch07-canopy-training-methods",
      "ch08-diagnostics-pests-and-ipm",
      "ch09-trichomes-and-6060-drying",
      "ch10-terpenes-aroma-volatility",
      "ch11-solventless-processing-edibles",
      "ch12-ecs-actives-and-onset",
      "ch13-history-domestication-timeline",
      "ch14-evidence-hierarchy",
      "ch15-priority-stack-and-dewpoint",
    ] as const;
    const expectedGuideFiles = chapterStems.flatMap((stem) => [`${stem}-en.svg`, `${stem}-de.svg`]);
    const actualGuideFiles = fs
      .readdirSync(guideDir)
      .filter((f) => f.endsWith(".svg"))
      .sort();
    assert.deepEqual(actualGuideFiles, [...expectedGuideFiles].sort());

    const svgPaths: Array<[string, string]> = [
      ...expectedGuideFiles.map((name): [string, string] => [name, path.join(guideDir, name)]),
      ["how-it-works.svg", path.join(docsImagesDir, "how-it-works.svg")],
      ["logo-banner.svg", path.join(docsImagesDir, "logo-banner.svg")],
      ["brand/logo-banner.svg", path.join(docsImagesDir, "brand", "logo-banner.svg")],
      ["brand/logo-icon.svg", path.join(docsImagesDir, "brand", "logo-icon.svg")],
    ];

    for (const [name, filePath] of svgPaths) {
      const content = fs.readFileSync(filePath, "utf8");
      const trimmed = content.trim();
      const withoutProlog = trimmed.replace(/^<\?xml[^?]*\?>\s*/, "");
      assert.ok(withoutProlog.startsWith("<svg "), `${name} must start with <svg`);
      assert.ok(withoutProlog.endsWith("</svg>"), `${name} must end with </svg>`);
      assert.ok(
        !/\b(?:NaN|Infinity|undefined)\b/.test(withoutProlog),
        `${name} contains non-finite text`,
      );

      const svg = parseSvgFile(trimmed, name);
      assert.ok(
        svg.querySelectorAll("path, rect, circle, ellipse, line, polygon, polyline").length > 0,
        `${name} must contain vector primitives`,
      );
      assertSvgIdsAndRefs(svg, name);
    }

    // Vectorized README banner must not rely on system <text> glyphs.
    const bannerSvg = parseSvgFile(
      fs.readFileSync(path.join(docsImagesDir, "logo-banner.svg"), "utf8"),
      "logo-banner.svg",
    );
    assert.equal(bannerSvg.querySelectorAll("text").length, 0);
  });

  test("handbook diagrams stay synchronized with FALLBACK_PHASES and FALLBACK_SUBSTRATES", () => {
    const phaseByKey = new Map(FALLBACK_PHASES.map((p) => [p.phase, p]));
    const subByKey = new Map(FALLBACK_SUBSTRATES.map((s) => [s.substrate, s]));

    const drying = phaseByKey.get("drying");
    const curing = phaseByKey.get("curing");
    const coco = subByKey.get("coco_rockwool");
    const livingSoil = subByKey.get("living_soil");
    const soil = subByKey.get("standard_soil");
    assert.ok(drying && curing && coco && livingSoil && soil);
    assert.ok(drying.target_rh_pct && curing.target_rh_pct);
    assert.ok(
      coco.veg_vwc_pct &&
        coco.flower_vwc_pct &&
        livingSoil.veg_vwc_pct &&
        livingSoil.flower_vwc_pct &&
        soil.veg_vwc_pct &&
        soil.flower_vwc_pct,
    );

    const ch01 = fs.readFileSync(path.join(guideDir, "ch01-lifecycle-photoperiod-en.svg"), "utf8");
    const ch01Text = parseSvgFile(ch01, "ch01").textContent ?? "";
    assert.ok(
      ch01Text.includes(`${drying.target_rh_pct[0]}–${drying.target_rh_pct[1]} % RH`),
      "ch01 Drying RH must match FALLBACK_PHASES",
    );
    assert.ok(
      ch01Text.includes(`${curing.target_rh_pct[0]}–${curing.target_rh_pct[1]} % RH`),
      "ch01 Curing RH must match FALLBACK_PHASES",
    );

    const ch05 = fs.readFileSync(
      path.join(guideDir, "ch05-substrate-dryback-curves-en.svg"),
      "utf8",
    );
    const ch05Text = parseSvgFile(ch05, "ch05").textContent ?? "";
    assert.ok(
      ch05Text.includes(
        `${coco.veg_vwc_pct[0]}–${coco.veg_vwc_pct[1]} / ${coco.flower_vwc_pct[0]}–${coco.flower_vwc_pct[1]} %`,
      ),
      "ch05 Coco VWC must match FALLBACK_SUBSTRATES",
    );
    assert.ok(
      ch05Text.includes(
        `${livingSoil.veg_vwc_pct[0]}–${livingSoil.veg_vwc_pct[1]} / ${livingSoil.flower_vwc_pct[0]}–${livingSoil.flower_vwc_pct[1]} %`,
      ),
      "ch05 Living Soil VWC must match FALLBACK_SUBSTRATES",
    );
    assert.ok(
      ch05Text.includes(
        `${soil.veg_vwc_pct[0]}–${soil.veg_vwc_pct[1]} / ${soil.flower_vwc_pct[0]}–${soil.flower_vwc_pct[1]} %`,
      ),
      "ch05 Soil VWC must match FALLBACK_SUBSTRATES",
    );
    assert.ok(
      ch05Text.includes(coco.i18n.en.ph_range),
      "ch05 Coco pH must match FALLBACK_SUBSTRATES",
    );
    assert.ok(
      ch05Text.includes(livingSoil.i18n.en.ph_range),
      "ch05 Living Soil pH must match FALLBACK_SUBSTRATES",
    );
    assert.ok(
      ch05Text.includes(soil.i18n.en.ph_range),
      "ch05 Soil pH must match FALLBACK_SUBSTRATES",
    );

    const ch06 = fs.readFileSync(
      path.join(guideDir, "ch06-ph-nutrient-availability-en.svg"),
      "utf8",
    );
    const ch06Text = parseSvgFile(ch06, "ch06").textContent ?? "";
    assert.ok(
      ch06Text.includes(`Soil ${soil.i18n.en.ph_range}`),
      "ch06 Soil pH must match FALLBACK_SUBSTRATES",
    );
  });
});

describe("Phase profile chart renderer", () => {
  test("renders accessible EN and DE progression charts across all 4 metrics with AA tokens", () => {
    const cases: readonly {
      metric: PhaseChartMetric;
      unit: string;
      enTicks: readonly string[];
      deTicks: readonly string[];
      aaStroke: string;
      enLegend: readonly string[];
      deLegend: readonly string[];
    }[] = [
      {
        metric: "vpd",
        unit: "kPa",
        enTicks: ["0.4", "0.8", "1.2", "1.6"],
        deTicks: ["0,4", "0,8", "1,2", "1,6"],
        aaStroke: "var(--fg-ok-accent, #2e7d32)",
        enLegend: ["Target band"],
        deLegend: ["Zielband"],
      },
      {
        metric: "temp",
        unit: "°C",
        enTicks: ["16", "20", "24", "28"],
        deTicks: ["16", "20", "24", "28"],
        aaStroke: "var(--kc-warn-accent, #af760c)",
        enLegend: ["Day °C", "Night °C"],
        deLegend: ["Tag\u00a0°C", "Nacht\u00a0°C"],
      },
      {
        metric: "rh",
        unit: "%",
        enTicks: ["40", "50", "60", "70", "80", "90"],
        deTicks: ["40", "50", "60", "70", "80", "90"],
        aaStroke: "var(--kc-info-accent, #0d7db0)",
        enLegend: ["Target band", "Max RH cap"],
        deLegend: ["Zielband", "Max.\u00a0rF-Grenze"],
      },
      {
        metric: "dli",
        unit: "mol/m²/d",
        enTicks: ["0", "15", "30", "45"],
        deTicks: ["0", "15", "30", "45"],
        aaStroke: "var(--kc-warn-accent, #af760c)",
        enLegend: ["Target band"],
        deLegend: ["Zielband"],
      },
    ];

    const live = makeLive({ vpd: 1.32, temp: 24.5, rh: 50, dli: 44, tentName: "Tent Alpha" });

    for (const c of cases) {
      for (const localeCase of [
        {
          lang: "en",
          sep: ".",
          ui: enLocale.ui,
          expectedTicks: c.enTicks,
          expectedLegend: c.enLegend,
          expectedPhaseLabel: "Early flower",
        },
        {
          lang: "de",
          sep: ",",
          ui: deLocale.ui,
          expectedTicks: c.deTicks,
          expectedLegend: c.deLegend,
          expectedPhaseLabel: "Frühe Blüte",
        },
      ] as const) {
        const markup = renderToMarkup(
          renderPhaseProfileChartSvg({
            phases: FALLBACK_PHASES,
            metric: c.metric,
            lang: localeCase.lang,
            sep: localeCase.sep,
            activePhase: "early_flower",
            live,
            t: localeCase.ui,
          }),
        );
        const host = parseFragment(markup);
        const scrollWrap = host.querySelector(".targets-chart-scroll");
        assert.ok(scrollWrap, `${c.metric}/${localeCase.lang}: missing scroll wrapper`);
        assert.equal(scrollWrap.getAttribute("tabindex"), "0");
        assert.equal(scrollWrap.getAttribute("role"), "region");
        assert.ok(scrollWrap.getAttribute("aria-label")?.includes(c.unit));

        const svg = parseSingleSvg(markup, `phase:${c.metric}:${localeCase.lang}`);
        assert.equal(svg.getAttribute("role"), "img");
        assert.equal(svg.getAttribute("focusable"), "false");
        assert.equal(svg.getAttribute("viewBox"), "0 0 640 190");
        assert.ok(svg.getAttribute("aria-label")?.includes("Tent Alpha"));
        assertFiniteSvgGeometry(svg, `phase:${c.metric}:${localeCase.lang}`);

        assert.equal(host.querySelector(".calc-chart-title")?.textContent, c.unit);

        const activeCol = svg.querySelector(
          'rect[data-active-phase-col="true"][data-selected-phase-col="true"]',
        );
        assert.ok(activeCol, `${c.metric}/${localeCase.lang}: missing selected active column`);

        const yTickTexts = Array.from(svg.querySelectorAll('text[text-anchor="end"]')).map(
          (el) => el.textContent,
        );
        assert.deepEqual(yTickTexts, [...localeCase.expectedTicks]);

        const xLabels = Array.from(svg.querySelectorAll('text[text-anchor="middle"]')).map((el) =>
          (el.textContent ?? "").replace(el.querySelector("title")?.textContent ?? "", ""),
        );
        assert.ok(
          xLabels.includes(localeCase.expectedPhaseLabel),
          `${c.metric}/${localeCase.lang}: expected "${localeCase.expectedPhaseLabel}" in ${JSON.stringify(xLabels)}`,
        );

        assert.ok(svg.querySelector("polygon"), `${c.metric}: missing progression band polygon`);
        if (c.metric === "rh") {
          assert.ok(svg.querySelector("polyline"), "rh: missing max-RH cap polyline");
        }

        // AA theme token presence on band strokes, ticks, and live marker ink.
        assert.ok(markup.includes(c.aaStroke), `${c.metric}: missing AA band stroke ${c.aaStroke}`);
        assert.ok(markup.includes("var(--kc-text-muted, #5a5a5a)"));
        assert.ok(markup.includes("color-mix(in srgb, var(--kc-primary-icon, #0d7db0) 74%"));

        const legendText = Array.from(host.querySelectorAll(".chart-legend-item")).map(
          (el) => el.textContent ?? "",
        );
        for (const expectedItem of localeCase.expectedLegend) {
          assert.ok(
            legendText.some((txt) => txt.includes(expectedItem)),
            `${c.metric}/${localeCase.lang}: missing legend item "${expectedItem}"`,
          );
        }
      }
    }
  });

  test("spreads multi-tent live markers and handles empty, single-phase, and fallback inputs", () => {
    assert.equal(renderPhaseProfileChartSvg({ phases: [] }), nothing);
    assert.equal(
      renderPhaseProfileChartSvg({ phases: asInvalid<readonly PhaseReference[]>(null) }),
      nothing,
    );

    const multiMarkup = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "vpd",
        lang: "de",
        sep: ",",
        liveEntries: [
          { name: "Flower Tent A", phase: "early_flower", live: makeLive({ vpd: 1.25 }) },
          { name: "Flower Tent B", phase: "early_flower", live: makeLive({ vpd: 1.4 }) },
          { name: "Drying Tent", phase: "drying", live: makeLive({ vpd: 0.9 }) },
        ],
        t: deLocale.ui,
      }),
    );
    const multiHost = parseFragment(multiMarkup);
    const multiSvg = parseSingleSvg(multiMarkup, "phase:multi");
    assertFiniteSvgGeometry(multiSvg, "phase:multi");

    const markerGroups = Array.from(multiSvg.querySelectorAll("g"));
    assert.equal(markerGroups.length, 3);
    const sharedPhaseCx = markerGroups
      .slice(0, 2)
      .map((g) => Number(g.querySelector("circle")?.getAttribute("cx")));
    assert.notEqual(
      sharedPhaseCx[0],
      sharedPhaseCx[1],
      "markers in same phase must be horizontally spread",
    );
    assert.ok(multiMarkup.includes("#9c27b0"), "second series color should be used");
    const legendLabels = Array.from(multiHost.querySelectorAll(".chart-legend-item")).map(
      (el) => el.textContent ?? "",
    );
    assert.ok(legendLabels.some((l) => l.includes("Flower Tent A (1,25 kPa)")));
    assert.ok(legendLabels.some((l) => l.includes("Flower Tent B (1,40 kPa)")));
    assert.ok(legendLabels.some((l) => l.includes("Drying Tent (0,90 kPa)")));

    const customPhases: PhaseReference[] = [
      {
        ...FALLBACK_PHASES[0],
        phase: "custom_long_phase",
        names: { en: "Very Long Custom Phase Title (Extra)" },
        hard_max_rh_pct: Number.NaN,
      },
      {
        ...FALLBACK_PHASES[1],
        phase: "unnamed_phase",
        names: undefined,
        hard_max_rh_pct: 65,
      },
    ];
    const fallbackMarkup = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: customPhases,
        metric: asInvalid<PhaseChartMetric>("unknown"),
        lang: "fr",
        activeEntries: [
          { name: "Tent 1", phase: "custom_long_phase" },
          { name: "Tent 2", phase: "" },
        ],
        liveEntries: [
          { name: "", phase: "custom_long_phase", live: makeLive({ vpd: 1.78 }) },
          { name: "NoPhase", live: makeLive({ vpd: 1.2 }) },
          { name: "Ignored", phase: "missing_phase", live: makeLive({ vpd: 1.2 }) },
          { name: "NullLive", phase: "unnamed_phase", live: null },
        ],
      }),
    );
    const fallbackHost = parseFragment(fallbackMarkup);
    const fallbackSvg = parseSingleSvg(fallbackMarkup, "phase:fallback");
    assertFiniteSvgGeometry(fallbackSvg, "phase:fallback");
    assert.equal(fallbackHost.querySelector(".calc-chart-title")?.textContent, "kPa");
    assert.equal(fallbackSvg.querySelectorAll('rect[data-active-phase-col="true"]').length, 1);
    assert.equal(fallbackSvg.querySelectorAll("g").length, 1);
    assert.ok(fallbackMarkup.includes("…"));
    assert.ok(fallbackMarkup.includes("unnamed_phase"));
    assert.ok(fallbackMarkup.includes("Live (1.78 kPa)"));
    assert.ok(fallbackMarkup.includes("Target band"));

    // Single-phase list omits progression polygon and omits RH cap polyline when <2 finite caps.
    for (const metric of ["temp", "rh", "dli"] as const) {
      const singleMarkup = renderPhaseProfileChartSvg({
        phases: [customPhases[0]],
        metric,
        activePhase: "custom_long_phase",
        live: makeLive({ temp: 25, rh: 55, dli: 30, tentName: undefined }),
      });
      const singleSvg = parseSingleSvg(singleMarkup, `phase:single:${metric}`);
      assertFiniteSvgGeometry(singleSvg, `phase:single:${metric}`);
      assert.equal(singleSvg.querySelectorAll("polygon").length, 0);
      if (metric === "rh") {
        assert.equal(singleSvg.querySelectorAll("polyline").length, 0);
      }
    }
  });
});

describe("Substrate VWC corridor chart renderer", () => {
  test("renders EN and DE substrate corridors, active rows, and staggered live zone dots", () => {
    const liveZones: readonly LiveZoneReading[] = [
      makeZone({ name: "Zone 1", substrate: "coco_rockwool", vwc: 54.5 }),
      makeZone({ name: "Zone 2", substrate: "coco_rockwool", vwc: 49.0 }),
    ];

    for (const localeCase of [
      {
        lang: "en",
        sep: ".",
        ui: enLocale.ui,
        title: "Substrate VWC corridors",
        unit: "0–100% VWC",
        firstSub: "Standard soil",
        ticks: ["0%", "25%", "50%", "75%", "100%"],
        legend: ["Veg VWC", "Flower VWC", "Zone 1 (54.5%)", "Zone 2 (49.0%)"],
        ariaExpected: "Zone 1: 54.5% VWC",
      },
      {
        lang: "de",
        sep: ",",
        ui: deLocale.ui,
        title: "Substrat-VWC-Korridore",
        unit: "0–100\u00a0% VWC",
        firstSub: "Standard-Erde",
        ticks: ["0\u00a0%", "25\u00a0%", "50\u00a0%", "75\u00a0%", "100\u00a0%"],
        legend: ["Vegi-VWC", "Blüte-VWC", "Zone 1 (54,5\u00a0%)", "Zone 2 (49,0\u00a0%)"],
        ariaExpected: "Zone 1: 54,5\u00a0% VWC",
      },
    ] as const) {
      const markup = renderToMarkup(
        renderSubstrateVwcChartSvg({
          substrates: FALLBACK_SUBSTRATES,
          lang: localeCase.lang,
          sep: localeCase.sep,
          activeSub: "coco_rockwool",
          liveZones,
          t: localeCase.ui,
        }),
      );
      const host = parseFragment(markup);
      const box = host.querySelector(".vwc-chart-box");
      assert.ok(box, `vwc/${localeCase.lang}: missing chart box`);
      assert.equal(box.getAttribute("role"), "img");
      assert.ok(box.getAttribute("aria-label")?.includes(localeCase.ariaExpected));

      assert.equal(host.querySelector(".calc-chart-title")?.textContent, localeCase.title);
      assert.equal(host.querySelector(".vwc-axis-unit")?.textContent, localeCase.unit);

      const rows = Array.from(host.querySelectorAll(".vwc-row"));
      assert.equal(rows.length, FALLBACK_SUBSTRATES.length);
      assert.equal(rows[0].querySelector(".vwc-sub-name")?.textContent, localeCase.firstSub);
      assert.equal(host.querySelectorAll(".vwc-row.is-active").length, 1);

      for (const trackSvg of host.querySelectorAll("svg.vwc-track-svg")) {
        assert.equal(trackSvg.getAttribute("aria-hidden"), "true");
        assert.equal(trackSvg.getAttribute("focusable"), "false");
        assert.equal(trackSvg.querySelectorAll("line").length, 3);
        assert.equal(trackSvg.querySelectorAll("rect").length, 2);
        assertFiniteSvgGeometry(trackSvg, `vwc:${localeCase.lang}`);
      }

      const dots = Array.from(host.querySelectorAll(".vwc-live-dot"));
      assert.equal(dots.length, 2);
      assert.ok(dots[0].getAttribute("style")?.includes("left: 54.5%"));
      assert.ok(dots[1].getAttribute("style")?.includes("left: 49.0%"));
      assert.ok(dots[1].getAttribute("style")?.includes("#9c27b0"));
      assert.notEqual(
        dots[0].getAttribute("style"),
        dots[1].getAttribute("style"),
        "co-located substrate dots should be vertically staggered",
      );

      const tickLabels = Array.from(host.querySelectorAll(".vwc-tick")).map(
        (el) => el.textContent ?? "",
      );
      assert.deepEqual(tickLabels, [...localeCase.ticks]);

      const legendItems = Array.from(host.querySelectorAll(".chart-legend-item")).map(
        (el) => el.textContent ?? "",
      );
      assert.deepEqual(legendItems, [...localeCase.legend]);

      assert.ok(markup.includes("var(--fg-ok-accent, #2e7d32)"));
      assert.ok(markup.includes("var(--kc-warn-accent, #af760c)"));
    }
  });

  test("handles empty substrates, missing bands, activeEntries, and zone label fallbacks", () => {
    assert.equal(renderSubstrateVwcChartSvg({ substrates: [] }), nothing);
    assert.equal(
      renderSubstrateVwcChartSvg({ substrates: asInvalid<readonly SubstrateReference[]>(null) }),
      nothing,
    );

    const customSubstrates: SubstrateReference[] = [
      {
        ...FALLBACK_SUBSTRATES[0],
        substrate: "custom_sub",
        names: undefined,
        veg_vwc_pct: asInvalid<NumberBand>(null),
        flower_vwc_pct: asInvalid<NumberBand>(null),
      },
      FALLBACK_SUBSTRATES[1],
    ];
    const markup = renderSubstrateVwcChartSvg({
      substrates: customSubstrates,
      lang: "fr",
      activeEntries: [
        { name: "Tent A", phase: "early_veg", substrates: ["custom_sub"] },
        { name: "Tent B", phase: "early_veg" },
      ],
      liveZones: [
        makeZone({ name: "", label: "Custom Label", substrate: "custom_sub", vwc: 42 }),
        makeZone({ name: "", substrate: "living_soil", vwc: 50 }),
        makeZone({ name: "Null VWC", substrate: "living_soil", vwc: null }),
      ],
    });
    const host = parseFragment(markup);
    const rows = Array.from(host.querySelectorAll(".vwc-row"));
    assert.equal(rows.length, 2);
    assert.ok(rows[0].classList.contains("is-active"));
    assert.equal(rows[0].querySelector(".vwc-sub-name")?.textContent, "custom_sub");
    assert.equal(rows[0].querySelector(".vwc-sub-ranges")?.textContent, "— / —");
    assert.equal(rows[0].querySelectorAll("svg rect").length, 0);
    assert.equal(host.querySelectorAll(".vwc-live-dot").length, 2);

    const legendItems = Array.from(host.querySelectorAll(".chart-legend-item")).map(
      (el) => el.textContent ?? "",
    );
    assert.ok(legendItems.includes("Custom Label (42.0%)"));
    assert.ok(legendItems.includes("Live (50.0%)"));
    assert.ok(!legendItems.some((item) => item.includes("Null VWC")));
  });
});

describe("Calculator chart renderers (VPD heatmap, DLI bar, Night-spike)", () => {
  test("renderVpdHeatmapSvg renders 10x11 grid, EN/DE axes, crosshair, edge pill flip, and live ring", () => {
    const enMarkup = renderVpdHeatmapSvg({
      airTemp: 25,
      rh: 52,
      leafOffset: -1.5,
      sep: ".",
      live: { temp: 24.5, rh: 50 },
      tentName: "Flower Tent 1",
      t: enLocale.ui,
    });
    const enHost = parseFragment(enMarkup);
    const enSvg = parseSingleSvg(enMarkup, "vpd:en");
    assert.equal(enSvg.getAttribute("viewBox"), "0 0 360 180");
    assert.equal(enSvg.getAttribute("role"), "img");
    assert.equal(enSvg.getAttribute("focusable"), "false");
    assertFiniteSvgGeometry(enSvg, "vpd:en");
    assert.equal(
      enHost.querySelector(".calc-chart-title")?.textContent,
      "Leaf VPD map (temp × RH)",
    );
    assert.ok(enHost.querySelector(".calc-chart-val")?.textContent?.endsWith(" kPa"));
    // 1 border rect + 110 heatmap cells (10 cols x 11 rows) + 1 value tag pill rect = 112.
    assert.equal(enSvg.querySelectorAll("rect").length, 112);
    assert.equal(enSvg.querySelectorAll("line").length, 2, "simulation crosshair lines");
    assert.ok(enSvg.querySelector('circle[stroke-dasharray="2 1.5"]'), "live dashed ring");
    assert.ok(enHost.querySelector(".chart-swatch-ring"));

    const enYTicks = Array.from(enSvg.querySelectorAll('text[text-anchor="end"]')).map(
      (el) => el.textContent,
    );
    assert.deepEqual(enYTicks, ["30%", "50%", "70%", "85%"]);

    const deMarkup = renderToMarkup(
      renderVpdHeatmapSvg({
        airTemp: 25,
        rh: 52,
        leafOffset: -1.5,
        sep: ",",
        live: { temp: 24.5, rh: 50 },
        tentName: "Blütezelt 1",
        t: deLocale.ui,
      }),
    );
    const deHost = parseFragment(deMarkup);
    const deSvg = parseSingleSvg(deMarkup, "vpd:de");
    assert.equal(
      deHost.querySelector(".calc-chart-title")?.textContent,
      "Blatt-VPD-Karte (Temperatur\u00a0×\u00a0rF)",
    );
    const deYTicks = Array.from(deSvg.querySelectorAll('text[text-anchor="end"]')).map(
      (el) => el.textContent,
    );
    assert.deepEqual(deYTicks, ["30\u00a0%", "50\u00a0%", "70\u00a0%", "85\u00a0%"]);
    assert.ok(deMarkup.includes("Blütezelt 1"));
    assert.ok(deMarkup.includes("Simulation"));
    assert.ok(deMarkup.includes("var(--kc-primary-icon, #0d7db0)"));
    assert.ok(deMarkup.includes("var(--kc-text-muted, var(--secondary-text-color, #5a5a5a))"));

    // Right-edge temperature flips the value pill to the left of the simulation crosshair.
    const edgeMarkup = renderVpdHeatmapSvg({ airTemp: 33.5, rh: 40, leafOffset: -1.5 });
    const edgeSvg = parseSingleSvg(edgeMarkup, "vpd:edge");
    const simDot = edgeSvg.querySelector('circle[r="2.2"]');
    const allRects = Array.from(edgeSvg.querySelectorAll("rect"));
    const valuePill = allRects[allRects.length - 1];
    assert.ok(simDot && valuePill);
    assert.ok(
      Number(valuePill.getAttribute("x")) < Number(simDot.getAttribute("cx")),
      "pill must flip to left side near right plot edge",
    );
    assert.equal(edgeSvg.querySelectorAll('circle[stroke-dasharray="2 1.5"]').length, 0);

    // Partial live reading (missing RH) must not render a live ring.
    const partialMarkup = renderVpdHeatmapSvg({
      airTemp: 24,
      rh: 55,
      leafOffset: -1.5,
      live: { temp: 24, rh: null },
    });
    const partialSvg = parseSingleSvg(partialMarkup, "vpd:partial-live");
    assert.equal(partialSvg.querySelectorAll('circle[stroke-dasharray="2 1.5"]').length, 0);
  });

  test("renderDliChartSvg renders 6 DLI zones, unique clipPath IDs, target band, and EN/DE formatting", () => {
    const deMarkup = renderDliChartSvg({
      dli: 42.5,
      targetBand: [40, 50],
      liveDli: 44,
      tentName: "Blütezelt 1",
      sep: ",",
      t: deLocale.ui,
    });
    const deHost = parseFragment(deMarkup);
    const deSvg = parseSingleSvg(deMarkup, "dli:de");
    assert.equal(deSvg.getAttribute("viewBox"), "0 0 360 56");
    assert.equal(deSvg.getAttribute("role"), "img");
    assert.equal(deSvg.getAttribute("focusable"), "false");
    assertFiniteSvgGeometry(deSvg, "dli:de");
    assert.equal(deHost.querySelector(".calc-chart-title")?.textContent, "DLI-Zielbereich");
    assert.equal(deHost.querySelector(".calc-chart-val")?.textContent, "42,5 mol/m²/d");

    const deClipIds = assertSvgIdsAndRefs(deSvg, "dli:de");
    assert.equal(deClipIds.length, 1);
    assert.ok(deClipIds[0].startsWith("dli-bar-clip-"));
    const clippedGroup = deSvg.querySelector(`g[clip-path="url(#${deClipIds[0]})"]`);
    assert.ok(clippedGroup, "clipped zone bar group must reference defs clipPath");
    assert.equal(clippedGroup.querySelectorAll("rect").length, 6);

    const axisLabels = Array.from(deSvg.querySelectorAll("text")).map((el) => el.textContent);
    assert.deepEqual(axisLabels, ["<6", "6–12", "12–18", "18–40", "40–50", "50+"]);

    assert.ok(deHost.querySelector(".chart-swatch-dot"));
    assert.ok(deHost.querySelector(".chart-swatch-outline"));
    assert.ok(deHost.querySelector(".chart-swatch-ring"));

    // Second render must allocate a distinct clipPath ID to avoid ShadowRoot collisions.
    const enMarkup = renderToMarkup(
      renderDliChartSvg({
        dli: 42.5,
        targetBand: [40, 50],
        sep: ".",
        t: enLocale.ui,
      }),
    );
    const enHost = parseFragment(enMarkup);
    const enSvg = parseSingleSvg(enMarkup, "dli:en");
    const enClipIds = assertSvgIdsAndRefs(enSvg, "dli:en");
    assert.equal(enClipIds.length, 1);
    assert.notEqual(enClipIds[0], deClipIds[0], "clipPath IDs must be unique across renders");
    assert.equal(enHost.querySelector(".calc-chart-title")?.textContent, "DLI target band");
    assert.equal(enHost.querySelector(".calc-chart-val")?.textContent, "42.5 mol/m²/d");
    assert.ok(enMarkup.includes("Target band (40–50)"));

    // Minimal call without targetBand or liveDli omits legend.
    const minimalHost = parseFragment(renderDliChartSvg({ dli: 25 }));
    assert.equal(minimalHost.querySelectorAll(".chart-legend").length, 0);

    // Live-only call without tentName falls back to "Live" legend label.
    const liveOnlyHost = parseFragment(renderDliChartSvg({ dli: 25, liveDli: 20 }));
    const liveLegend = Array.from(liveOnlyHost.querySelectorAll(".chart-legend-item")).map(
      (el) => el.textContent ?? "",
    );
    assert.deepEqual(liveLegend, ["Simulation", "Live (20.0)"]);
  });

  test("renderNightSpikeChartSvg renders EN/DE panels, 70% mold line, and all RH/ΔAH color tiers", () => {
    const enMarkup = renderNightSpikeChartSvg({
      dayRh: 52,
      nightRh: 74,
      tentAh: 11.8,
      roomAh: 9.2,
      sep: ".",
      t: enLocale.ui,
    });
    const enHost = parseFragment(enMarkup);
    const enSvg = parseSingleSvg(enMarkup, "night:en");
    assert.equal(enSvg.getAttribute("viewBox"), "0 0 360 116");
    assert.equal(enSvg.getAttribute("role"), "img");
    assert.equal(enSvg.getAttribute("focusable"), "false");
    assertFiniteSvgGeometry(enSvg, "night:en");

    const enHeads = Array.from(enHost.querySelectorAll(".calc-chart-title")).map(
      (el) => el.textContent,
    );
    assert.deepEqual(enHeads, ["RH spike (%)", "Abs. humidity (g/m³)"]);
    const enBarLabels = Array.from(enSvg.querySelectorAll('text[y="108"]')).map(
      (el) => el.textContent,
    );
    assert.deepEqual(enBarLabels, ["Day", "Night", "Tent", "Room"]);
    const thresholdText = enSvg.querySelector('text[text-anchor="end"]');
    assert.equal(thresholdText?.textContent, "70%");
    assert.equal(thresholdText?.getAttribute("fill"), "var(--fg-err-text, #a62820)");

    const deMarkup = renderNightSpikeChartSvg({
      dayRh: 52,
      nightRh: 74,
      tentAh: 11.8,
      roomAh: 9.2,
      sep: ",",
      t: deLocale.ui,
    });
    const deHost = parseFragment(deMarkup);
    const deSvg = parseSingleSvg(deMarkup, "night:de");
    const deHeads = Array.from(deHost.querySelectorAll(".calc-chart-title")).map(
      (el) => el.textContent,
    );
    assert.deepEqual(deHeads, ["rF-Anstieg (%)", "Abs. Feuchte (g/m³)"]);
    const deBarLabels = Array.from(deSvg.querySelectorAll('text[y="108"]')).map(
      (el) => el.textContent,
    );
    assert.deepEqual(deBarLabels, ["Tag", "Nacht", "Zelt", "Raum"]);
    assert.equal(deSvg.querySelector('text[text-anchor="end"]')?.textContent, "70\u00a0%");

    // Verify all 3 color tiers for both Night RH bar (x=94) and Room AH bar (x=284).
    const tierCases = [
      {
        label: "danger",
        args: { dayRh: 55, nightRh: 78, tentAh: 10.0, roomAh: 10.2 },
        expectedFill: "rgba(244, 67, 54, 0.72)",
      },
      {
        label: "warn",
        args: { dayRh: 50, nightRh: 66, tentAh: 10.5, roomAh: 10.0 },
        expectedFill: "rgba(255, 152, 0, 0.72)",
      },
      {
        label: "ok",
        args: { dayRh: 45, nightRh: 55, tentAh: 12.0, roomAh: 9.0 },
        expectedFill: "rgba(76, 175, 80, 0.72)",
      },
    ] as const;

    for (const tc of tierCases) {
      const svg = parseSingleSvg(renderNightSpikeChartSvg(tc.args), `night:${tc.label}`);
      const nightBar = svg.querySelector('rect[x="94"]');
      const roomBar = svg.querySelector('rect[x="284"]');
      assert.equal(nightBar?.getAttribute("fill"), tc.expectedFill, `night bar (${tc.label})`);
      assert.equal(roomBar?.getAttribute("fill"), tc.expectedFill, `room bar (${tc.label})`);
    }
  });
});

describe("Chart primitives, non-finite safety, and XSS escaping", () => {
  test("primitives clamp, svgLiveRing, svgValueTag, and renderChartLegend enforce safety invariants", () => {
    assert.equal(clamp(Number.NaN, 10, 20), 10);
    assert.equal(clamp(Number.POSITIVE_INFINITY, 20, 10), 20);
    assert.equal(clamp(Number.NEGATIVE_INFINITY, 20, 10), 10);
    assert.ok(Object.is(clamp(-0, -5, 5), 0), "clamp must normalize -0 to +0");

    assert.equal(svgLiveRing(Number.NaN, 10, 5, "Live"), nothing);
    assert.equal(svgLiveRing(10, 10, 0, "Live"), nothing);
    assert.equal(svgLiveRing(10, 10, -2, "Live"), nothing);
    const ringMarkup = renderSvgChildToMarkup(svgLiveRing(-0, -0, 5, "A < B"));
    assert.ok(!ringMarkup.includes("-0.0"));
    assert.ok(ringMarkup.includes("A &lt; B"));

    assert.equal(
      svgValueTag({ x: Number.NaN, y: 0, width: 40, height: 14, textY: 10, label: "1.2" }),
      nothing,
    );
    assert.equal(
      svgValueTag({ x: 0, y: 0, width: 0, height: 14, textY: 10, label: "1.2" }),
      nothing,
    );
    const tagMarkup = renderSvgChildToMarkup(
      svgValueTag({
        x: -0,
        y: -0,
        width: 40,
        height: 14,
        textY: 10,
        label: "<tag>",
        rx: Number.POSITIVE_INFINITY,
        fillOpacity: 5,
      }),
    );
    assert.ok(!tagMarkup.includes("-0.0"));
    assert.ok(tagMarkup.includes("&lt;tag&gt;"));

    assert.equal(renderChartLegend([]), nothing);
    const legendMarkup = renderChartLegend([
      { color: "var(--kc-primary-icon, #0d7db0)", label: "Safe", dot: true },
      { color: "red; background:url(javascript:alert(1))", label: "Blocked" },
      { color: "expression(alert(1))", label: "Blocked 2" },
    ]);
    const legendHost = assertNoXssInjection(legendMarkup, "legend-sanitize");
    const swatches = Array.from(legendHost.querySelectorAll(".chart-swatch"));
    assert.equal(swatches.length, 3);
    assert.equal(swatches[0].getAttribute("style"), "--swatch: var(--kc-primary-icon, #0d7db0);");
    assert.equal(swatches[1].getAttribute("style"), "--swatch: var(--secondary-text-color, #888);");
    assert.equal(swatches[2].getAttribute("style"), "--swatch: var(--secondary-text-color, #888);");
  });

  test("all chart renderers remain numerically safe for NaN, Infinity, -0, inverted bands, and extremes", () => {
    const vpdNan = renderVpdHeatmapSvg({
      airTemp: Number.NaN,
      rh: Number.POSITIVE_INFINITY,
      leafOffset: -300,
      live: { temp: Number.NaN, rh: Number.NEGATIVE_INFINITY },
    });
    const vpdNanHost = parseFragment(vpdNan);
    const vpdNanSvg = parseSingleSvg(vpdNan, "vpd:non-finite");
    assertFiniteSvgGeometry(vpdNanSvg, "vpd:non-finite");
    assert.equal(vpdNanHost.querySelector(".calc-chart-val")?.textContent, "—");
    assert.equal(vpdNanSvg.querySelectorAll("line").length, 0, "no crosshair on non-finite sim");
    assert.equal(vpdNanSvg.querySelectorAll('circle[stroke-dasharray="2 1.5"]').length, 0);

    // Air temp below Magnus lower bound must safely suppress simulation marker.
    const vpdSubMagnus = renderVpdHeatmapSvg({ airTemp: -260, rh: 50, leafOffset: -1.5 });
    assertFiniteSvgGeometry(parseSingleSvg(vpdSubMagnus, "vpd:sub-magnus"), "vpd:sub-magnus");
    assert.equal(parseFragment(vpdSubMagnus).querySelector(".calc-chart-val")?.textContent, "—");

    const dliExtreme = renderToMarkup(
      renderDliChartSvg({
        dli: Number.NaN,
        targetBand: [55, 35],
        liveDli: -10,
      }),
    );
    const dliExtremeHost = parseFragment(dliExtreme);
    const dliExtremeSvg = parseSingleSvg(dliExtreme, "dli:non-finite");
    assertFiniteSvgGeometry(dliExtremeSvg, "dli:non-finite");
    assert.equal(dliExtremeHost.querySelector(".calc-chart-val")?.textContent, "—");
    assert.ok(dliExtreme.includes("Target band (35–55)"), "inverted target band should normalize");
    assert.ok(dliExtreme.includes("Live (0.0)"), "negative live DLI should clamp to 0");

    const nightExtreme = renderToMarkup(
      renderNightSpikeChartSvg({
        dayRh: Number.NaN,
        nightRh: Number.POSITIVE_INFINITY,
        tentAh: Number.MAX_VALUE,
        roomAh: -0,
      }),
    );
    const nightExtremeSvg = parseSingleSvg(nightExtreme, "night:non-finite");
    assertFiniteSvgGeometry(nightExtremeSvg, "night:non-finite");
    assert.ok(nightExtreme.includes("—"));

    const invertedPhases: PhaseReference[] = [
      {
        ...FALLBACK_PHASES[0],
        leaf_vpd_kpa: [1.4, 0.8],
        target_rh_pct: [65, 50],
        hard_max_rh_pct: Number.POSITIVE_INFINITY,
      },
      {
        ...FALLBACK_PHASES[1],
        leaf_vpd_kpa: [Number.NaN, 1.2],
        target_rh_pct: [Number.NEGATIVE_INFINITY, 60],
        hard_max_rh_pct: Number.NaN,
      },
    ];
    const phaseExtreme = renderPhaseProfileChartSvg({
      phases: invertedPhases,
      metric: "vpd",
      activePhase: "seedling",
      live: makeLive({ vpd: Number.NaN }),
    });
    assertFiniteSvgGeometry(parseSingleSvg(phaseExtreme, "phase:non-finite"), "phase:non-finite");

    const invertedSubstrates: SubstrateReference[] = [
      {
        ...FALLBACK_SUBSTRATES[0],
        veg_vwc_pct: [62, 38],
        flower_vwc_pct: [Number.NaN, 50],
      },
    ];
    const vwcExtreme = renderToMarkup(
      renderSubstrateVwcChartSvg({
        substrates: invertedSubstrates,
        liveZones: [
          makeZone({ substrate: "standard_soil", vwc: Number.NaN }),
          makeZone({ substrate: "standard_soil", vwc: Number.POSITIVE_INFINITY }),
          makeZone({ substrate: "standard_soil", vwc: -0 }),
        ],
      }),
    );
    const vwcExtremeHost = parseFragment(vwcExtreme);
    for (const svg of vwcExtremeHost.querySelectorAll("svg")) {
      assertFiniteSvgGeometry(svg, "vwc:non-finite");
    }
    assert.equal(vwcExtremeHost.querySelectorAll(".vwc-live-dot").length, 1);
    assert.ok(
      vwcExtreme.includes("38–62% / —"),
      "inverted veg band normalized, NaN flower band omitted",
    );
  });

  test("all SVG and chart renderers neutralize XSS payloads in IDs, names, labels, and UI strings", () => {
    const symptomXss = renderSymptomSvg(XSS_PAYLOAD, XSS_PAYLOAD);
    const symptomSvg = parseSingleSvg(symptomXss, "xss:symptom");
    assertNoXssInjection(symptomXss, "xss:symptom");
    assertSvgIdsAndRefs(symptomSvg, "xss:symptom");

    const zoneXss = renderZoneSilhouetteSvg(XSS_PAYLOAD);
    parseSingleSvg(zoneXss, "xss:zone");
    assertNoXssInjection(zoneXss, "xss:zone");

    const emblemXss = `<svg viewBox="0 0 120 96">${renderBotanicalLeafEmblem({
      idPrefix: XSS_PAYLOAD,
      topColor: XSS_PAYLOAD,
      midColor: "#489451",
      botColor: "#2d6f34",
      stroke: XSS_PAYLOAD,
      veinColor: XSS_PAYLOAD,
      petioleColor: XSS_PAYLOAD,
    })}</svg>`;
    const emblemSvg = parseSingleSvg(emblemXss, "xss:emblem");
    assertNoXssInjection(emblemXss, "xss:emblem");
    assertSvgIdsAndRefs(emblemSvg, "xss:emblem");

    const vpdXss = renderVpdHeatmapSvg({
      airTemp: 25,
      rh: 55,
      leafOffset: -1.5,
      live: { temp: 24, rh: 52 },
      tentName: XSS_PAYLOAD,
      t: {
        chart_vpd_map_title: XSS_PAYLOAD,
        chart_sim_marker: XSS_PAYLOAD,
        chart_vpd_low: XSS_PAYLOAD,
      },
    });
    assertNoXssInjection(vpdXss, "xss:vpd");

    const dliXss = renderDliChartSvg({
      dli: 40,
      targetBand: [35, 45],
      liveDli: 41,
      tentName: XSS_PAYLOAD,
      t: {
        chart_dli_band_title: XSS_PAYLOAD,
        chart_target_band: XSS_PAYLOAD,
        chart_sim_marker: XSS_PAYLOAD,
      },
    });
    assertNoXssInjection(dliXss, "xss:dli");

    const nightXss = renderNightSpikeChartSvg({
      dayRh: 50,
      nightRh: 72,
      tentAh: 11.5,
      roomAh: 9.0,
      t: {
        chart_night_title: XSS_PAYLOAD,
        chart_night_rh_panel: XSS_PAYLOAD,
        chart_ah_panel: XSS_PAYLOAD,
        chart_day_short: XSS_PAYLOAD,
        chart_night_short: XSS_PAYLOAD,
        chart_tent_short: XSS_PAYLOAD,
        chart_room_short: XSS_PAYLOAD,
      },
    });
    assertNoXssInjection(nightXss, "xss:night");

    const phaseXss = renderPhaseProfileChartSvg({
      phases: [{ ...FALLBACK_PHASES[0], names: { en: XSS_PAYLOAD } }],
      metric: "vpd",
      activePhase: "seedling",
      live: makeLive({ vpd: 0.6, tentName: XSS_PAYLOAD }),
      t: {
        chart_phase_title: XSS_PAYLOAD,
        chart_target_band: XSS_PAYLOAD,
      },
    });
    assertNoXssInjection(phaseXss, "xss:phase");

    const vwcXss = renderSubstrateVwcChartSvg({
      substrates: [{ ...FALLBACK_SUBSTRATES[0], names: { en: XSS_PAYLOAD } }],
      activeSub: "standard_soil",
      liveZones: [makeZone({ substrate: "standard_soil", name: XSS_PAYLOAD, label: XSS_PAYLOAD })],
      t: {
        chart_vwc_title: XSS_PAYLOAD,
        chart_vwc_veg: XSS_PAYLOAD,
        chart_vwc_flower: XSS_PAYLOAD,
      },
    });
    assertNoXssInjection(vwcXss, "xss:vwc");
  });
});
