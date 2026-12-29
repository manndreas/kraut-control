/**
 * Focused unit tests for Field Guide calculator SVG charts:
 * numerical safety for non-finite/extreme arguments, CALC_SLIDER_SPECS SSOT axes,
 * WCAG AA theme tokens & contrast, SVG accessibility, unique <defs> IDs,
 * XSS escaping, and prototype isolation.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { html, nothing, render, type TemplateResult } from "lit";
import { describe, test } from "vitest";

import {
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderVpdHeatmapSvg,
} from "../src/cards/field_guide/charts_calculators.ts";
import { CALC_SLIDER_SPECS } from "../src/cards/field_guide/constants.ts";
import { FIELD_GUIDE_STYLES } from "../src/cards/field_guide/styles.ts";
import type { FieldGuideUiStrings } from "../src/cards/field_guide/types.ts";
import { KC_TOKENS } from "../src/styles/tokens.ts";
import type { NumberBand } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");

const XML_NCNAME_RE = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
const GEOM_ATTRS = ["x", "y", "width", "height", "cx", "cy", "r", "rx", "x1", "y1", "x2", "y2"];

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface HaTheme {
  readonly name: string;
  readonly cardBg: Rgb;
  readonly vars: Readonly<Record<string, string>>;
}

const HA_THEMES: readonly HaTheme[] = [
  {
    name: "HA Light",
    cardBg: [255, 255, 255],
    vars: {
      "--ha-card-background": "#ffffff",
      "--card-background-color": "#ffffff",
      "--secondary-background-color": "#f0f0f0",
      "--primary-text-color": "#212121",
      "--secondary-text-color": "#727272",
      "--divider-color": "rgba(0, 0, 0, 0.12)",
      "--primary-color": "#03a9f4",
      "--error-color": "#db4437",
    },
  },
  {
    name: "HA Dark",
    cardBg: [28, 28, 28],
    vars: {
      "--ha-card-background": "#1c1c1c",
      "--card-background-color": "#1c1c1c",
      "--secondary-background-color": "#282828",
      "--primary-text-color": "#e1e1e1",
      "--secondary-text-color": "#9b9b9b",
      "--divider-color": "rgba(225, 225, 225, 0.14)",
      "--primary-color": "#03a9f4",
      "--error-color": "#db4437",
    },
  },
  {
    name: "Unthemed fallback",
    cardBg: [255, 255, 255],
    vars: {},
  },
];

function extractCssVarDefs(cssText: string): Record<string, string> {
  const clean = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
  const defs: Record<string, string> = {};
  for (const m of clean.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    defs[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return defs;
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts;
}

function resolveVarRefs(expr: string, env: Record<string, string>, depth = 0): string {
  assert.ok(depth < 14, `Cyclic CSS var() in ${expr}`);
  let out = expr;
  while (out.includes("var(")) {
    const idx = out.indexOf("var(");
    let paren = 0;
    let end = -1;
    for (let i = idx + 3; i < out.length; i += 1) {
      if (out[i] === "(") paren += 1;
      else if (out[i] === ")") {
        paren -= 1;
        if (paren === 0) {
          end = i;
          break;
        }
      }
    }
    assert.ok(end > idx, `Unclosed var() in ${expr}`);
    const parts = splitTopLevelCommas(out.slice(idx + 4, end));
    const varName = parts[0];
    const fallback = parts.slice(1).join(", ");
    const resolved = Object.hasOwn(env, varName)
      ? resolveVarRefs(env[varName], env, depth + 1)
      : resolveVarRefs(fallback, env, depth + 1);
    out = `${out.slice(0, idx)}${resolved}${out.slice(end + 1)}`;
  }
  return out.trim();
}

function parseHex(hex: string): Rgba {
  const raw = hex.slice(1);
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
    1,
  ];
}

function evalCssColor(expr: string, env: Record<string, string>): Rgba {
  const resolved = resolveVarRefs(expr, env);
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(resolved)) return parseHex(resolved);
  const rgbaMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(resolved);
  if (rgbaMatch) {
    return [
      Number.parseFloat(rgbaMatch[1]),
      Number.parseFloat(rgbaMatch[2]),
      Number.parseFloat(rgbaMatch[3]),
      rgbaMatch[4] === undefined ? 1 : Number.parseFloat(rgbaMatch[4]),
    ];
  }
  assert.ok(
    resolved.startsWith("color-mix(") && resolved.endsWith(")"),
    `Unsupported: ${resolved}`,
  );
  const args = splitTopLevelCommas(resolved.slice("color-mix(".length, -1));
  assert.equal(args[0], "in srgb");
  const parseMixArg = (raw: string): { color: Rgba; pct: number | null } => {
    const m = /^(.*?)\s+([\d.]+)%$/.exec(raw);
    if (m) return { color: evalCssColor(m[1], env), pct: Number.parseFloat(m[2]) / 100 };
    return { color: evalCssColor(raw, env), pct: null };
  };
  const a = parseMixArg(args[1]);
  const b = parseMixArg(args[2]);
  const p1 = a.pct ?? (b.pct !== null ? 1 - b.pct : 0.5);
  const p2 = b.pct ?? 1 - p1;
  const w1 = p1 / (p1 + p2);
  const w2 = p2 / (p1 + p2);
  const alpha = a.color[3] * w1 + b.color[3] * w2;
  return [
    (a.color[0] * a.color[3] * w1 + b.color[0] * b.color[3] * w2) / alpha,
    (a.color[1] * a.color[3] * w1 + b.color[1] * b.color[3] * w2) / alpha,
    (a.color[2] * a.color[3] * w1 + b.color[2] * b.color[3] * w2) / alpha,
    alpha,
  ];
}

function compositeOver(fg: Rgba, bg: Rgb, opacity = 1): Rgb {
  const a = Math.max(0, Math.min(1, fg[3] * opacity));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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

function renderChartToMarkup(tpl: TemplateResult | typeof nothing): string {
  if (tpl === nothing) return "";
  const host = document.createElement("div");
  render(tpl, host);
  return serializeWithoutComments(host);
}

function parseChartContainer(input: string | TemplateResult | typeof nothing): {
  host: HTMLDivElement;
  svg: SVGSVGElement;
  markup: string;
} {
  const host = document.createElement("div");
  if (typeof input === "string") {
    host.innerHTML = input;
  } else if (input !== nothing) {
    render(input, host);
  }
  const svg = host.querySelector("svg");
  assert.ok(svg, "Expected rendered <svg> inside chart markup");
  return { host, svg, markup: serializeWithoutComments(host) };
}

function assertCleanChartGeometry(
  input: string | TemplateResult | typeof nothing,
  label: string,
): {
  host: HTMLDivElement;
  svg: SVGSVGElement;
  markup: string;
} {
  const { host, svg, markup } = parseChartContainer(input);
  assert.ok(!/\b(?:NaN|Infinity|undefined)\b/.test(markup), `${label}: leaked non-finite token`);
  assert.equal(svg.getAttribute("role"), "img", `${label}: role="img"`);
  assert.equal(svg.getAttribute("focusable"), "false", `${label}: focusable="false"`);
  const ariaLabel = svg.getAttribute("aria-label") ?? "";
  assert.ok(ariaLabel.trim().length > 0, `${label}: non-empty aria-label`);
  assert.ok(!/\b(?:NaN|Infinity|undefined)\b/.test(ariaLabel), `${label}: clean aria-label`);

  for (const el of svg.querySelectorAll("*")) {
    for (const attr of GEOM_ATTRS) {
      const raw = el.getAttribute(attr);
      if (raw === null) continue;
      const num = Number(raw);
      assert.ok(Number.isFinite(num), `${label}: non-finite ${el.tagName}[${attr}]="${raw}"`);
      if (attr === "width" || attr === "height" || attr === "r") {
        assert.ok(num >= 0, `${label}: negative ${el.tagName}[${attr}]="${raw}"`);
      }
    }
  }
  return { host, svg, markup };
}

describe("Calculator SVG charts: non-finite & extreme numerical guards", () => {
  test("renderVpdHeatmapSvg guards non-finite airTemp, rh, leafOffset, Magnus underflow, and overflow", () => {
    const cases: readonly {
      readonly name: string;
      readonly args: Parameters<typeof renderVpdHeatmapSvg>[0];
      readonly expectSim: boolean;
      readonly expectLive: boolean;
    }[] = [
      {
        name: "NaN airTemp",
        args: { airTemp: Number.NaN, rh: 52, leafOffset: -1.5 },
        expectSim: false,
        expectLive: false,
      },
      {
        name: "Infinity airTemp with valid live",
        args: {
          airTemp: Number.POSITIVE_INFINITY,
          rh: 52,
          leafOffset: -1.5,
          live: { temp: 24.5, rh: 55 },
          tentName: "Tent A",
        },
        expectSim: false,
        expectLive: true,
      },
      {
        name: "NaN rh",
        args: { airTemp: 25, rh: Number.NaN, leafOffset: -1.5 },
        expectSim: false,
        expectLive: false,
      },
      {
        name: "below Magnus airTemp",
        args: { airTemp: -250, rh: 50, leafOffset: -1.5 },
        expectSim: false,
        expectLive: false,
      },
      {
        name: "sum airTemp + leafOffset overflows to Infinity",
        args: { airTemp: 1e308, rh: 50, leafOffset: 1e308 },
        expectSim: false,
        expectLive: false,
      },
      {
        name: "sum airTemp + leafOffset drops below Magnus domain",
        args: { airTemp: -240, rh: 50, leafOffset: -10 },
        expectSim: false,
        expectLive: false,
      },
      {
        name: "NaN leafOffset falls back to 0 while keeping valid sim point",
        args: { airTemp: 25, rh: 55, leafOffset: Number.NaN },
        expectSim: true,
        expectLive: false,
      },
      {
        name: "below-Magnus leafOffset falls back to 0 for all 110 cells",
        args: { airTemp: 25, rh: 55, leafOffset: -300 },
        expectSim: true,
        expectLive: false,
      },
      {
        name: "out-of-range finite rh and high temp widen and clamp value pill inside plot",
        args: { airTemp: 60, rh: 140, leafOffset: 0 },
        expectSim: true,
        expectLive: false,
      },
      {
        name: "non-finite live telemetry ignored cleanly",
        args: {
          airTemp: 24,
          rh: 55,
          leafOffset: -1.5,
          live: { temp: Number.NaN, rh: Number.POSITIVE_INFINITY },
        },
        expectSim: true,
        expectLive: false,
      },
    ];

    for (const c of cases) {
      const { host, svg, markup } = assertCleanChartGeometry(
        renderVpdHeatmapSvg(c.args),
        `VPD:${c.name}`,
      );
      // Plot frame + 110 heatmap cells (+ optional pill rect).
      assert.ok(
        svg.querySelectorAll("rect").length >= 111,
        `${c.name}: 110 heatmap cells + border`,
      );

      const headerVal = host.querySelector(".calc-chart-val")?.textContent?.trim();
      if (c.expectSim) {
        assert.ok(headerVal?.endsWith("kPa"), `${c.name}: expected kPa header value`);
        assert.ok(markup.includes("chart-swatch-dot"), `${c.name}: sim dot in legend`);
      } else {
        assert.equal(headerVal, "—", `${c.name}: em-dash header when sim point invalid`);
        assert.ok(!markup.includes("chart-swatch-dot"), `${c.name}: omit sim dot in legend`);
        assert.equal(svg.querySelectorAll("line").length, 0, `${c.name}: omit crosshair lines`);
      }

      if (c.expectLive) {
        assert.ok(markup.includes("chart-swatch-ring"), `${c.name}: live ring in legend`);
      } else {
        assert.ok(!markup.includes("chart-swatch-ring"), `${c.name}: omit live ring`);
      }
    }

    // Extreme high temp produces a multi-digit kPa pill that stays inside the plot frame [42, 346].
    const extremeHtml = renderVpdHeatmapSvg({ airTemp: 60, rh: 10, leafOffset: 0 });
    const { svg: extremeSvg } = assertCleanChartGeometry(extremeHtml, "VPD:pill-clamp");
    const rects = Array.from(extremeSvg.querySelectorAll("rect"));
    const pillRect = rects[rects.length - 1];
    const px = Number(pillRect.getAttribute("x"));
    const pw = Number(pillRect.getAttribute("width"));
    assert.ok(pw > 58, `Expected widened pill width > 58 for large kPa, got ${pw}`);
    assert.ok(
      px >= 42 && px + pw <= 346,
      `Expected pill inside plot frame, got [${px}, ${px + pw}]`,
    );
  });

  test("renderDliChartSvg guards non-finite dli, invalid/inverted targetBand, and negative/non-finite liveDli", () => {
    // Non-finite DLI omits simulation marker and dot while preserving target band and live marker.
    const {
      host: nanHost,
      svg: nanSvg,
      markup: nanDli,
    } = assertCleanChartGeometry(
      renderDliChartSvg({
        dli: Number.NaN,
        targetBand: [45, 35], // inverted order should normalize to 35–45
        liveDli: 38.5,
        tentName: "Bloom",
      }),
      "DLI:NaN",
    );
    assert.equal(nanHost.querySelector(".calc-chart-val")?.textContent?.trim(), "—");
    assert.equal(nanSvg.querySelectorAll("line").length, 0, "No sim marker needle for NaN DLI");
    assert.ok(!nanDli.includes("chart-swatch-dot"), "No sim dot in legend for NaN DLI");
    assert.ok(nanDli.includes("Target band (35–45)"), "Inverted target band normalized");
    assert.ok(nanDli.includes("Bloom (38.5)"), "Live DLI legend preserved");

    // Non-finite or short targetBand entries and non-finite liveDli are cleanly ignored.
    const invalidBands: readonly (NumberBand | null | undefined)[] = [
      [Number.NaN, 40],
      [30, Number.POSITIVE_INFINITY],
      [30] as unknown as NumberBand,
      [] as unknown as NumberBand,
      null,
      undefined,
    ];
    for (const band of invalidBands) {
      const { host, markup } = assertCleanChartGeometry(
        renderDliChartSvg({
          dli: -5,
          targetBand: band,
          liveDli: Number.NEGATIVE_INFINITY,
        }),
        "DLI:invalid-band",
      );
      assert.equal(host.querySelector(".calc-chart-val")?.textContent?.trim(), "0.0 mol/m²/d");
      assert.ok(!markup.includes("chart-swatch-outline"));
      assert.ok(!markup.includes("chart-swatch-ring"));
    }

    // Right-edge zero-width band [60, 60] and extreme liveDli clamp cleanly within bar bounds.
    const { svg: edgeSvg, markup: edgeHtml } = assertCleanChartGeometry(
      renderDliChartSvg({
        dli: 120,
        targetBand: [60, 60],
        liveDli: -8,
      }),
      "DLI:right-edge",
    );
    const outlineRect = Array.from(edgeSvg.querySelectorAll("rect")).find(
      (r) => r.getAttribute("fill") === "none",
    );
    assert.ok(outlineRect, "Expected target band outline rect");
    const bx = Number(outlineRect.getAttribute("x"));
    const bw = Number(outlineRect.getAttribute("width"));
    assert.ok(
      bx >= 10 && bx + bw <= 350,
      `Outline rect inside plot [10, 350]: [${bx}, ${bx + bw}]`,
    );
    assert.ok(edgeHtml.includes("Live (0.0)"), "Negative liveDli clamped to 0.0");
  });

  test("renderNightSpikeChartSvg guards non-finite tentAh/roomAh/RH, overflow, negative values, and baseline alignment", () => {
    // Non-finite tentAh must not poison maxAh or roomAh bar height; deltaAh falls back to neutral grey.
    const nanTent = renderNightSpikeChartSvg({
      dayRh: 52,
      nightRh: 68,
      tentAh: Number.NaN,
      roomAh: 12.0,
    });
    const { svg: nanTentSvg } = assertCleanChartGeometry(nanTent, "Night:NaN-tentAh");
    const tentTexts = Array.from(nanTentSvg.querySelectorAll("text")).map((n) => n.textContent);
    assert.ok(tentTexts.includes("—"), "Missing tentAh labeled with em-dash");
    assert.ok(tentTexts.includes("12.0"), "Valid sibling roomAh still formatted");
    const bars = Array.from(nanTentSvg.querySelectorAll("rect")).filter(
      (r) => r.getAttribute("width") === "38",
    );
    assert.equal(bars.length, 4);
    // Bar 2 = tentAh stub (height 2), Bar 3 = roomAh valid bar (height > 30, neutral grey fill).
    assert.equal(Number(bars[2].getAttribute("height")), 2);
    assert.equal(bars[2].getAttribute("fill"), "rgba(127, 127, 127, 0.55)");
    assert.ok(Number(bars[3].getAttribute("height")) > 30, "Valid roomAh bar keeps full height");
    assert.equal(bars[3].getAttribute("fill"), "rgba(127, 127, 127, 0.55)");
    for (const bar of bars) {
      const y = Number(bar.getAttribute("y"));
      const h = Number(bar.getAttribute("height"));
      assert.ok(Math.abs(y + h - 92) < 0.15, `Bar must rest on baseY=92, got y=${y}, h=${h}`);
    }

    // Overflowing AH (Number.MAX_VALUE * 1.15 -> Infinity) falls back to rawPeakAh cleanly.
    const hugeAh = renderNightSpikeChartSvg({
      dayRh: -10,
      nightRh: 150,
      tentAh: Number.MAX_VALUE,
      roomAh: 10,
    });
    const { svg: hugeSvg } = assertCleanChartGeometry(hugeAh, "Night:huge-tentAh");
    const hugeBars = Array.from(hugeSvg.querySelectorAll("rect")).filter(
      (r) => r.getAttribute("width") === "38",
    );
    assert.equal(Number(hugeBars[2].getAttribute("height")), 72, "Overflowing tentAh reaches topY");
    assert.equal(Number(hugeBars[0].getAttribute("height")), 2, "Negative dayRh clamped to 0 stub");
    assert.equal(Number(hugeBars[1].getAttribute("height")), 72, "RH > 100 clamped to 100%");

    // All four values non-finite produce clean em-dash stubs with zero NaN/Infinity.
    const allBad = renderNightSpikeChartSvg({
      dayRh: Number.NaN,
      nightRh: Number.POSITIVE_INFINITY,
      tentAh: Number.NEGATIVE_INFINITY,
      roomAh: Number.NaN,
    });
    const { svg: allBadSvg } = assertCleanChartGeometry(allBad, "Night:all-non-finite");
    const allBadBars = Array.from(allBadSvg.querySelectorAll("rect")).filter(
      (r) => r.getAttribute("width") === "38",
    );
    for (const bar of allBadBars) {
      assert.equal(bar.getAttribute("fill"), "rgba(127, 127, 127, 0.55)");
      assert.equal(Number(bar.getAttribute("height")), 2);
      assert.equal(Number(bar.getAttribute("y")), 90);
    }
    const aria = allBadSvg.getAttribute("aria-label") ?? "";
    assert.ok(aria.includes("Day —, Night —, Tent —, Room —"));
  });
});

describe("Calculator SVG charts: CALC_SLIDER_SPECS SSOT, WCAG AA tokens, and contrast", () => {
  test("VPD heatmap axes and DLI zone span stay synced with CALC_SLIDER_SPECS", () => {
    const vpdHtml = renderVpdHeatmapSvg({
      airTemp: CALC_SLIDER_SPECS.airTemp.defaultVal,
      rh: CALC_SLIDER_SPECS.rh.defaultVal,
      leafOffset: CALC_SLIDER_SPECS.leafOffset.defaultVal,
    });
    const { svg: vpdSvg } = assertCleanChartGeometry(vpdHtml, "VPD:ssot");
    const tickLabels = Array.from(vpdSvg.querySelectorAll("text")).map((n) => n.textContent ?? "");
    assert.ok(tickLabels.includes(`${CALC_SLIDER_SPECS.airTemp.min}\u00a0°C`));
    assert.ok(tickLabels.includes(`${CALC_SLIDER_SPECS.airTemp.max}\u00a0°C`));
    assert.ok(tickLabels.includes(`${CALC_SLIDER_SPECS.rh.min}%`));
    assert.ok(tickLabels.includes(`${CALC_SLIDER_SPECS.rh.max}%`));

    // Verify DLI zone rectangles cover the entire [0, CALC_SLIDER_SPECS.targetDli.max] plot width.
    const dliHtml = renderDliChartSvg({ dli: CALC_SLIDER_SPECS.targetDli.max });
    const { svg: dliSvg } = assertCleanChartGeometry(dliHtml, "DLI:ssot");
    const zoneRects = Array.from(dliSvg.querySelectorAll("g[clip-path] rect"));
    assert.equal(zoneRects.length, 5);
    const totalZoneW = zoneRects.reduce((acc, r) => acc + Number(r.getAttribute("width")), 0);
    assert.ok(Math.abs(totalZoneW - 340) < 0.5, `Expected full 340px bar width, got ${totalZoneW}`);

    // Verify source imports CALC_SLIDER_SPECS and contains zero non-null assertions or raw #888.
    const srcPath = path.resolve(
      import.meta.dirname,
      "../src/cards/field_guide/charts_calculators.ts",
    );
    const src = fs.readFileSync(srcPath, "utf8");
    assert.ok(src.includes("CALC_SLIDER_SPECS"), "Must read bounds from CALC_SLIDER_SPECS");
    assert.ok(
      !src.includes("var(--primary-color"),
      "Must not use raw low-contrast --primary-color",
    );
    assert.ok(!src.includes("#888"), "Must not use low-contrast #888 fallback");
    assert.ok(!/\w+!\./.test(src), "Must contain zero TypeScript non-null assertions");
  });

  test("all rendered strokes, text fills, and legend swatches use AA theme tokens and clear WCAG AA", () => {
    const vpd = renderChartToMarkup(
      renderVpdHeatmapSvg({
        airTemp: 25,
        rh: 55,
        leafOffset: -1.5,
        live: { temp: 24, rh: 52 },
        tentName: "Tent 1",
        t: enLocale.ui,
      }),
    );
    const dli = renderChartToMarkup(
      renderDliChartSvg({
        dli: 38,
        targetBand: [35, 45],
        liveDli: 40,
        tentName: "Tent 1",
        t: enLocale.ui,
      }),
    );
    const night = renderChartToMarkup(
      renderNightSpikeChartSvg({
        dayRh: 52,
        nightRh: 72,
        tentAh: 11.8,
        roomAh: 9.2,
        t: deLocale.ui,
        sep: ",",
      }),
    );

    for (const [name, markup] of [
      ["VPD", vpd],
      ["DLI", dli],
      ["Night", night],
    ] as const) {
      assert.ok(!markup.includes("var(--primary-color"), `${name}: no raw --primary-color`);
      assert.ok(!markup.includes("#888"), `${name}: no raw #888`);
      assert.ok(markup.includes("var(--kc-text-muted"), `${name}: uses --kc-text-muted`);
    }

    // Legend swatches must preserve --kc-primary-icon through renderChartLegendHtml sanitization.
    assert.ok(vpd.includes("--swatch: var(--kc-primary-icon, #0d7db0);"));
    assert.ok(dli.includes("--swatch: var(--kc-primary-icon, #0d7db0);"));
    assert.ok(night.includes('stroke="var(--fg-err-text, #a62820)"'));

    const tokenDefs = {
      ...extractCssVarDefs(KC_TOKENS.cssText),
      ...extractCssVarDefs(FIELD_GUIDE_STYLES.cssText),
    };

    const primaryExpr = "var(--kc-primary-icon, #0d7db0)";
    const mutedExpr = "var(--kc-text-muted, var(--secondary-text-color, #5a5a5a))";
    const textExpr = "var(--primary-text-color, #212121)";
    const errExpr = "var(--fg-err-text, #a62820)";

    for (const theme of HA_THEMES) {
      const env = { ...tokenDefs, ...theme.vars };
      const primaryRgb = compositeOver(evalCssColor(primaryExpr, env), theme.cardBg);
      const mutedRgb = compositeOver(evalCssColor(mutedExpr, env), theme.cardBg);
      const textRgb = compositeOver(evalCssColor(textExpr, env), theme.cardBg);
      const errTextRgb = compositeOver(evalCssColor(errExpr, env), theme.cardBg);
      const errLineRgb = compositeOver(evalCssColor(errExpr, env), theme.cardBg, 0.85);

      assert.ok(
        contrastRatio(primaryRgb, theme.cardBg) >= 4.5,
        `${theme.name}: primary accent must clear >= 4.5:1`,
      );
      assert.ok(
        contrastRatio(mutedRgb, theme.cardBg) >= 4.5,
        `${theme.name}: muted axis labels must clear >= 4.5:1`,
      );
      assert.ok(
        contrastRatio(textRgb, theme.cardBg) >= 4.5,
        `${theme.name}: primary value labels must clear >= 4.5:1`,
      );
      assert.ok(
        contrastRatio(errTextRgb, theme.cardBg) >= 4.5,
        `${theme.name}: 70% threshold text must clear >= 4.5:1`,
      );
      assert.ok(
        contrastRatio(errLineRgb, theme.cardBg) >= 3.0,
        `${theme.name}: 70% threshold dashed line must clear >= 3:1`,
      );
    }
  });
});

describe("Calculator SVG charts: <defs> uniqueness, XSS escaping, and prototype safety", () => {
  test("DLI clipPath lives inside <defs> with unique valid NCName IDs across shared ShadowRoot", () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    render(html`${renderDliChartSvg({ dli: 28 })}${renderDliChartSvg({ dli: 44 })}`, shadow);

    const clipPaths = Array.from(shadow.querySelectorAll("defs > clipPath"));
    assert.equal(clipPaths.length, 2, "Expected both clipPaths wrapped in <defs>");
    const ids = clipPaths.map((el) => el.id);
    assert.notEqual(ids[0], ids[1]);
    for (const id of ids) {
      assert.match(id, XML_NCNAME_RE);
      assert.ok(shadow.innerHTML.includes(`clip-path="url(#${id})"`));
    }
  });

  test("XSS payloads in tentName, sep, and UI strings are escaped across all three charts", () => {
    const payload = '"><script>alert(1)</script><img src=x onerror=alert(2)>';
    const hostileUi: Partial<FieldGuideUiStrings> = {
      chart_vpd_map_title: payload,
      chart_dli_band_title: payload,
      chart_target_band: payload,
      chart_live_marker: payload,
      chart_sim_marker: payload,
      chart_vpd_low: payload,
      chart_vpd_seedling: payload,
      chart_vpd_veg: payload,
      chart_vpd_flower: payload,
      chart_vpd_high: payload,
      chart_night_rh_panel: payload,
      chart_ah_panel: payload,
      chart_day_short: payload,
      chart_night_short: payload,
      chart_tent_short: payload,
      chart_room_short: payload,
      chart_night_title: payload,
    };

    const charts = [
      renderVpdHeatmapSvg({
        airTemp: 25,
        rh: 55,
        leafOffset: -1.5,
        sep: payload,
        live: { temp: 24, rh: 52 },
        tentName: payload,
        t: hostileUi,
      }),
      renderDliChartSvg({
        dli: 35,
        targetBand: [30, 45],
        liveDli: 38,
        sep: payload,
        tentName: payload,
        t: hostileUi,
      }),
      renderNightSpikeChartSvg({
        dayRh: 52,
        nightRh: 68,
        tentAh: 11.5,
        roomAh: 9.0,
        sep: payload,
        t: hostileUi,
      }),
    ];

    for (const tpl of charts) {
      const { host } = parseChartContainer(tpl);
      assert.equal(host.querySelector("script"), null);
      assert.equal(host.querySelector("img"), null);
      assert.equal(host.querySelector("[onerror]"), null);
      for (const el of host.querySelectorAll("*")) {
        for (const attr of Array.from(el.attributes)) {
          assert.ok(!attr.name.toLowerCase().startsWith("on"), `Injected handler: ${attr.name}`);
        }
      }
    }
  });

  test("UI string lookups isolate Object.prototype pollution and reject null/whitespace overrides", () => {
    const proto = Object.prototype as Record<string, unknown>;
    const pollutedKeys = [
      "chart_vpd_map_title",
      "chart_dli_band_title",
      "chart_night_title",
      "chart_live_marker",
    ] as const;
    for (const key of pollutedKeys) {
      proto[key] = "<script>POLLUTED</script>";
    }
    try {
      const vpd = renderChartToMarkup(
        renderVpdHeatmapSvg({
          airTemp: 25,
          rh: 55,
          leafOffset: -1.5,
          live: { temp: 24, rh: 52 },
          tentName: "   ",
          t: {},
        }),
      );
      const dli = renderChartToMarkup(
        renderDliChartSvg({
          dli: 35,
          liveDli: 36,
          tentName: null,
          t: null as unknown as Partial<FieldGuideUiStrings>,
        }),
      );
      const night = renderChartToMarkup(
        renderNightSpikeChartSvg({
          dayRh: 52,
          nightRh: 64,
          tentAh: 11,
          roomAh: 9,
          t: {
            chart_night_title: "   ",
            chart_night_rh_panel: 123 as unknown as string,
          },
        }),
      );

      for (const markup of [vpd, dli, night]) {
        assert.ok(!markup.includes("POLLUTED"), "Object.prototype value must not leak");
      }
      assert.ok(vpd.includes("Leaf VPD map"));
      assert.ok(vpd.includes(">Live<"));
      assert.ok(dli.includes("DLI target band"));
      assert.ok(dli.includes("Live (36.0)"));
      assert.ok(night.includes("RH Spike (%)"));
      assert.ok(night.includes("Night RH spike and absolute humidity"));
    } finally {
      for (const key of pollutedKeys) {
        delete proto[key];
      }
    }
  });

  test("non-object t argument and comma decimal separator render clean DIN 5008 labels", () => {
    const { svg } = assertCleanChartGeometry(
      renderNightSpikeChartSvg({
        dayRh: 55,
        nightRh: 76,
        tentAh: 12.4,
        roomAh: 12.1,
        sep: ",",
        t: "not-an-object" as unknown as Partial<FieldGuideUiStrings>,
      }),
      "Night:de-non-object-t",
    );
    const svgText = svg.textContent ?? "";
    assert.ok(svgText.includes("55\u00a0%"));
    assert.ok(svgText.includes("76\u00a0%"));
    assert.ok(svgText.includes("70\u00a0%"));
    assert.ok(svgText.includes("12,4"));
    assert.ok(svgText.includes("12,1"));
    assert.ok(svg.getAttribute("aria-label")?.includes("12,4 g/m³"));
  });
});
