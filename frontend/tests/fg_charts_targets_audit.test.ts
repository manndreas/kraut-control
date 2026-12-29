/**
 * Comprehensive audit tests for `frontend/src/cards/field_guide/charts_targets.ts`:
 * prototype safety (`Object.hasOwn`), keyboard/screen-reader accessibility,
 * WCAG 2.1 AA theme-token contrast across Light/Core Light/Dark/Unthemed cards,
 * numerical hardening (`NaN`/`Infinity`/`-0`/inverted/clamped/dense inputs),
 * XSS neutralization under Lit DOM rendering, and DOM/CSS selector parity.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { html, nothing, render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";

import {
  renderPhaseProfileChartSvg,
  renderSubstrateVwcChartSvg,
} from "../src/cards/field_guide/charts_targets.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import type {
  FieldGuideUiStrings,
  LiveTentReading,
  LiveZoneReading,
  PhaseChartMetric,
} from "../src/cards/field_guide/types.ts";
import type { NumberBand, PhaseReference, SubstrateReference } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");

const PROTOTYPE_KEYS = [
  "__proto__",
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
] as const;

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  const raw = hex.replace("#", "");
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
  ];
}

function mixRgb(a: Rgb, b: Rgb, pctA: number): Rgb {
  const p = pctA / 100;
  return [a[0] * p + b[0] * (1 - p), a[1] * p + b[1] * (1 - p), a[2] * p + b[2] * (1 - p)];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const lin = [r, g, b].map((c) => {
    const n = c / 255;
    return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(fg: Rgb, bg: Rgb): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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
    name: "Zone A",
    substrate: "coco_rockwool",
    vwc: 52.4,
    ec: null,
    ph: null,
    waterTemp: null,
    ...overrides,
  };
}

function makePlainWsPhases(): PhaseReference[] {
  return FALLBACK_PHASES.map((p) => ({
    ...p,
    // Plain object (Object.prototype) mirroring parsed Home Assistant WS JSON payloads.
    names: { en: p.names.en, de: p.names.de },
  }));
}

function makePlainWsSubstrates(): SubstrateReference[] {
  return FALLBACK_SUBSTRATES.map((s) => ({
    ...s,
    names: { en: s.names.en, de: s.names.de },
    i18n: { en: { ...s.i18n.en }, de: { ...s.i18n.de } },
  }));
}

function mountMarkup(tpl: TemplateResult | typeof nothing): HTMLDivElement {
  const host = document.createElement("div");
  if (tpl !== nothing) {
    render(tpl, host);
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

function renderToMarkup(tpl: TemplateResult | typeof nothing): string {
  if (tpl === nothing) return "";
  return serializeWithoutComments(mountMarkup(tpl));
}

describe("charts_targets.ts prototype safety on WS plain objects and null-prototype fallbacks", () => {
  it("guards plain WS names[lang], null-prototype fallback names, metric specs, and UI strings against Object.prototype keys", () => {
    const wsPhases = makePlainWsPhases();
    const wsSubstrates = makePlainWsSubstrates();

    for (const protoKey of PROTOTYPE_KEYS) {
      const wsPhaseMarkup = renderToMarkup(
        renderPhaseProfileChartSvg({
          phases: wsPhases,
          metric: protoKey as PhaseChartMetric,
          lang: protoKey,
          t: enLocale.ui,
        }),
      );
      expect(wsPhaseMarkup).toContain("Seedling");
      expect(wsPhaseMarkup).toContain("0.4");
      expect(wsPhaseMarkup).toContain("1.6");
      expect(wsPhaseMarkup).not.toContain("native code");
      expect(wsPhaseMarkup).not.toContain("[object");

      const fbPhaseMarkup = renderToMarkup(
        renderPhaseProfileChartSvg({
          phases: FALLBACK_PHASES,
          metric: "vpd",
          lang: protoKey,
          t: enLocale.ui,
        }),
      );
      expect(fbPhaseMarkup).toContain("Seedling");
      expect(fbPhaseMarkup).not.toContain("native code");

      const wsSubMarkup = renderToMarkup(
        renderSubstrateVwcChartSvg({
          substrates: wsSubstrates,
          lang: protoKey,
          t: enLocale.ui,
        }),
      );
      expect(wsSubMarkup).toContain("Standard soil");
      expect(wsSubMarkup).not.toContain("native code");

      const fbSubMarkup = renderToMarkup(
        renderSubstrateVwcChartSvg({
          substrates: FALLBACK_SUBSTRATES,
          lang: protoKey,
          t: enLocale.ui,
        }),
      );
      expect(fbSubMarkup).toContain("Standard soil");
      expect(fbSubMarkup).not.toContain("native code");
    }
  });

  it("ignores inherited properties even when Object.prototype is mutated", () => {
    const proto = Object.prototype as Record<string, unknown>;
    const protoLang = "__kc_test_proto_lang__";
    const protoMetric = "__kc_test_proto_metric__";
    proto[protoLang] = "<script>PROTO_LEAK</script>";
    proto[protoMetric] = {
      min: 0,
      max: 1,
      ticks: [0],
      unit: "LEAKED",
      dec: 0,
      tickDec: 0,
      key: "vpd",
    };

    try {
      const wsPhases: PhaseReference[] = [
        {
          ...FALLBACK_PHASES[0],
          names: { en: "Seedling" },
        },
      ];
      const phaseMarkup = renderToMarkup(
        renderPhaseProfileChartSvg({
          phases: wsPhases,
          metric: protoMetric as PhaseChartMetric,
          lang: protoLang,
          t: Object.create({
            chart_phase_title: "INHERITED_TITLE",
          }) as Partial<FieldGuideUiStrings>,
        }),
      );
      expect(phaseMarkup).toContain("Seedling");
      expect(phaseMarkup).toContain("Phase targets (kPa)");
      expect(phaseMarkup).not.toContain("PROTO_LEAK");
      expect(phaseMarkup).not.toContain("LEAKED");
      expect(phaseMarkup).not.toContain("INHERITED_TITLE");

      const wsSubstrates: SubstrateReference[] = [
        {
          ...FALLBACK_SUBSTRATES[0],
          names: { en: "Standard soil" },
        },
      ];
      const subMarkup = renderToMarkup(
        renderSubstrateVwcChartSvg({
          substrates: wsSubstrates,
          lang: protoLang,
          t: Object.create({ chart_vwc_title: "INHERITED_VWC" }) as Partial<FieldGuideUiStrings>,
        }),
      );
      expect(subMarkup).toContain("Standard soil");
      expect(subMarkup).toContain("Substrate VWC corridors");
      expect(subMarkup).not.toContain("PROTO_LEAK");
      expect(subMarkup).not.toContain("INHERITED_VWC");
    } finally {
      delete proto[protoLang];
      delete proto[protoMetric];
    }
  });

  it("handles blank, whitespace-only, non-string, and nullish localized names, fallback keys, and UI maps", () => {
    const phases: PhaseReference[] = [
      {
        ...FALLBACK_PHASES[0],
        phase: "  custom_id  ",
        names: { de: "   ", en: "  English Name  " },
      },
      {
        ...FALLBACK_PHASES[1],
        phase: "  fallback_only  ",
        names: { de: 123 as unknown as string, en: "   " },
      },
      {
        ...FALLBACK_PHASES[2],
        phase: null as unknown as string,
        names: null as unknown as Record<string, string>,
      },
    ];

    const phaseMarkup = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases,
        metric: null as unknown as PhaseChartMetric,
        lang: "",
        t: null as unknown as Partial<FieldGuideUiStrings>,
      }),
    );
    expect(phaseMarkup).toContain("English Name");
    expect(phaseMarkup).toContain("fallback_only");
    expect(phaseMarkup).toContain("Phase targets (kPa)");
    // Unknown/null metric falls back to VPD spec AND uses VPD tick precision (1 decimal).
    expect(phaseMarkup).toContain(">0.4</text>");
    expect(phaseMarkup).toContain(">1.6</text>");
    expect(phaseMarkup).not.toContain("null");

    const subMarkup = renderToMarkup(
      renderSubstrateVwcChartSvg({
        substrates: [
          {
            ...FALLBACK_SUBSTRATES[0],
            substrate: "  my_sub  ",
            names: { de: "   ", en: "  My Soil  " },
          },
          {
            ...FALLBACK_SUBSTRATES[1],
            substrate: null as unknown as string,
            names: undefined,
          },
        ],
        lang: "de",
        t: { chart_vwc_title: "   ", chart_vwc_veg: "", chart_vwc_flower: "   " },
      }),
    );
    expect(subMarkup).toContain("My Soil");
    expect(subMarkup).toContain("Substrate VWC corridors");
    expect(subMarkup).toContain("Veg VWC");
    expect(subMarkup).toContain("Flower VWC");
    expect(subMarkup).not.toContain("null");
  });
});

describe("charts_targets.ts accessibility, keyboard scroll region, and DOM/CSS parity", () => {
  it("renders keyboard-focusable .targets-chart-scroll region, focusable=false SVGs, and preserves CSS/DOM hooks", () => {
    const phaseMarkup = renderPhaseProfileChartSvg({
      phases: FALLBACK_PHASES,
      metric: "rh",
      lang: "de",
      sep: ",",
      activePhase: "early_flower",
      activeEntries: [
        { name: "Tent A", phase: "early_flower" },
        { name: "Tent B", phase: "late_veg" },
      ],
      liveEntries: [
        { name: "Tent A", phase: "early_flower", live: makeLive({ rh: 52 }) },
        { name: "Tent B", phase: "late_veg", live: makeLive({ rh: 58 }) },
      ],
      t: deLocale.ui,
    });

    const host = mountMarkup(phaseMarkup);
    const scroller = host.querySelector(".targets-chart-scroll");
    assert.ok(scroller, "Expected .targets-chart-scroll wrapper");
    expect(scroller.getAttribute("tabindex")).toBe("0");
    expect(scroller.getAttribute("role")).toBe("region");
    expect(scroller.getAttribute("aria-label")).toBe(`${deLocale.ui.chart_phase_title} (%)`);

    const svg = scroller.querySelector("svg.guide-svg-chart");
    assert.ok(svg, "Expected guide-svg-chart");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("focusable")).toBe("false");
    expect(svg.getAttribute("viewBox")).toBe("0 0 640 190");
    const svgAria = svg.getAttribute("aria-label") ?? "";
    expect(svgAria).toContain("Tent A: 52\u00a0%");
    expect(svgAria).toContain("Tent B: 58\u00a0%");

    // Preserve direct-child band <rect> selector and active/selected highlight attributes used by styles_targets.ts & render_tabs.ts.
    expect(svg.querySelectorAll('rect[data-active-phase-col="true"]').length).toBe(2);
    expect(svg.querySelectorAll('rect[data-selected-phase-col="true"]').length).toBe(1);
    expect(svg.querySelectorAll(":scope > rect:not([data-active-phase-col])").length).toBe(
      FALLBACK_PHASES.length,
    );
    expect(svg.querySelector("polyline")).not.toBeNull();
    expect(svg.querySelectorAll("g").length).toBe(2);
    for (const g of svg.querySelectorAll("g")) {
      expect(g.querySelectorAll("circle").length).toBe(3);
      expect(g.querySelector("rect")).not.toBeNull();
      expect(g.querySelector("text")).not.toBeNull();
    }

    // German DIN 5008 non-breaking space before % in RH tooltips.
    const bandTitles = Array.from(
      svg.querySelectorAll(":scope > rect:not([data-active-phase-col]) title"),
    ).map((el) => el.textContent ?? "");
    expect(bandTitles.some((txt) => txt.includes("48–52\u00a0%"))).toBe(true);
  });

  it("renders accessible VWC chart with aria-hidden and focusable=false track SVGs and zero colliding IDs in a ShadowRoot", () => {
    const vwcMarkup = renderSubstrateVwcChartSvg({
      substrates: FALLBACK_SUBSTRATES,
      lang: "en",
      sep: ".",
      activeSub: "coco_rockwool",
      liveZones: [makeZone({ name: "Bed 1", vwc: 51.2 })],
      t: enLocale.ui,
    });
    const phaseMarkup = renderPhaseProfileChartSvg({
      phases: FALLBACK_PHASES,
      metric: "vpd",
      lang: "en",
      activePhase: "early_flower",
      live: makeLive({ vpd: 1.3 }),
      t: enLocale.ui,
    });

    const shadowHost = document.createElement("div");
    const shadow = shadowHost.attachShadow({ mode: "open" });
    render(html`${phaseMarkup}${phaseMarkup}${vwcMarkup}${vwcMarkup}`, shadow);

    // Neither chart emits <defs> or duplicate id attributes across repeated instances.
    const allIds = Array.from(shadow.querySelectorAll("[id]")).map((el) => el.id);
    expect(allIds.length).toBe(0);

    const vwcBox = shadow.querySelector(".vwc-chart-box");
    assert.ok(vwcBox, "Expected .vwc-chart-box");
    expect(vwcBox.getAttribute("role")).toBe("img");
    expect(vwcBox.getAttribute("aria-label")).toContain("Bed 1: 51.2% VWC");

    const trackSvgs = Array.from(vwcBox.querySelectorAll("svg.vwc-track-svg"));
    expect(trackSvgs.length).toBe(FALLBACK_SUBSTRATES.length);
    for (const track of trackSvgs) {
      expect(track.getAttribute("aria-hidden")).toBe("true");
      expect(track.getAttribute("focusable")).toBe("false");
      expect(track.querySelectorAll("line").length).toBe(3);
      expect(track.querySelectorAll("rect").length).toBe(2);
    }
  });
});

describe("charts_targets.ts WCAG 2.1 AA strokes, text fills, and series color contrast", () => {
  it("uses AA theme tokens for DLI, Day/Night Temp, RH cap, VPD, VWC corridors, and axis labels with valid legend swatches", () => {
    const dliMarkup = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "dli",
        t: enLocale.ui,
      }),
    );
    expect(dliMarkup).toContain('stroke="var(--kc-warn-accent, #af760c)"');
    expect(dliMarkup).toContain("--swatch: var(--kc-warn-accent, #af760c);");
    expect(dliMarkup).toContain('fill="var(--kc-text-muted, #5a5a5a)"');
    expect(dliMarkup).not.toContain("rgba(230, 162, 0");
    expect(dliMarkup).not.toContain("#888");

    const tempMarkup = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "temp",
        activePhase: "early_veg",
        t: enLocale.ui,
      }),
    );
    expect(tempMarkup).toContain('stroke="var(--kc-warn-accent, #af760c)"');
    expect(tempMarkup).toContain('stroke="var(--kc-info-accent, #0d7db0)"');
    expect(tempMarkup).toContain('fill="var(--primary-text-color, #212121)"');
    expect(tempMarkup).not.toContain("rgba(230, 126, 0");

    const rhMarkup = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "rh",
        t: enLocale.ui,
      }),
    );
    expect(rhMarkup).toContain('stroke="var(--kc-info-accent, #0d7db0)"');
    expect(rhMarkup).toContain('stroke="var(--error-color, #db4437)"');
    expect(rhMarkup).toContain("--swatch: var(--error-color, #db4437);");
    expect(rhMarkup).not.toContain("rgba(244, 67, 54");

    const vpdMarkup = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "vpd",
        liveEntries: [0, 1, 2, 3, 4, 5, 6].map((idx) => ({
          name: `Tent ${idx}`,
          phase: "early_flower",
          live: makeLive({ vpd: 1.0 + idx * 0.08 }),
        })),
        t: enLocale.ui,
      }),
    );
    expect(vpdMarkup).toContain('stroke="var(--fg-ok-accent, #2e7d32)"');
    expect(vpdMarkup).toContain("--swatch: var(--kc-primary-icon, #0d7db0);");
    expect(vpdMarkup).toContain(
      "color-mix(in srgb, var(--kc-primary-icon, #0d7db0) 74%, var(--primary-text-color, #212121))",
    );
    expect(vpdMarkup).toContain(
      "color-mix(in srgb, #9c27b0 74%, var(--primary-text-color, #212121))",
    );
    expect(vpdMarkup).toContain("#5c6bc0");
    expect(vpdMarkup).not.toContain("var(--secondary-text-color, #888)");

    const vwcMarkup = renderToMarkup(
      renderSubstrateVwcChartSvg({
        substrates: FALLBACK_SUBSTRATES,
        liveZones: [0, 1, 2, 3, 4, 5].map((idx) =>
          makeZone({ name: `Z${idx}`, vwc: 40 + idx * 4 }),
        ),
        t: enLocale.ui,
      }),
    );
    expect(vwcMarkup).toContain('stroke="var(--fg-ok-accent, #2e7d32)"');
    expect(vwcMarkup).toContain('stroke="var(--kc-warn-accent, #af760c)"');
    expect(vwcMarkup).toContain("--dot-color: var(--kc-primary-icon, #0d7db0);");
    expect(vwcMarkup).toContain("--swatch: var(--fg-ok-accent, #2e7d32);");
    expect(vwcMarkup).toContain("--swatch: var(--kc-warn-accent, #af760c);");
    expect(vwcMarkup).not.toContain("var(--secondary-text-color, #888)");
  });

  it("clears WCAG 2.1 AA >= 3.0:1 on all strokes and 6 series inks and >= 4.5:1 on text across HA Light, Core Light, Dark, and Unthemed", () => {
    const themes = [
      {
        name: "HA Light",
        card: parseHex("#ffffff"),
        rec: mixRgb(parseHex("#f0f0f0"), parseHex("#ffffff"), 50),
        text: parseHex("#212121"),
        sec: parseHex("#727272"),
        primary: parseHex("#03a9f4"),
        info: parseHex("#039be5"),
        warn: parseHex("#ffa600"),
        err: parseHex("#db4437"),
        ok: parseHex("#43a047"),
        unthemed: false,
      },
      {
        name: "HA Core Light",
        card: parseHex("#ffffff"),
        rec: mixRgb(parseHex("#e5e5e5"), parseHex("#ffffff"), 50),
        text: parseHex("#212121"),
        sec: parseHex("#727272"),
        primary: parseHex("#03a9f4"),
        info: parseHex("#039be5"),
        warn: parseHex("#ffa600"),
        err: parseHex("#db4437"),
        ok: parseHex("#43a047"),
        unthemed: false,
      },
      {
        name: "HA Dark",
        card: parseHex("#1c1c1c"),
        rec: mixRgb(parseHex("#282828"), parseHex("#1c1c1c"), 50),
        text: parseHex("#e1e1e1"),
        sec: parseHex("#9b9b9b"),
        primary: parseHex("#03a9f4"),
        info: parseHex("#039be5"),
        warn: parseHex("#ffa600"),
        err: parseHex("#db4437"),
        ok: parseHex("#43a047"),
        unthemed: false,
      },
      {
        name: "Unthemed",
        card: parseHex("#ffffff"),
        rec: parseHex("#f7f7f7"),
        text: parseHex("#212121"),
        sec: parseHex("#5a5a5a"),
        primary: parseHex("#0d7db0"),
        info: parseHex("#0d7db0"),
        warn: parseHex("#af760c"),
        err: parseHex("#db4437"),
        ok: parseHex("#2e7d32"),
        unthemed: true,
      },
    ] as const;

    for (const th of themes) {
      const kcPrimary = th.unthemed ? th.primary : mixRgb(th.primary, th.text, 68);
      const kcInfo = th.unthemed ? th.info : mixRgb(th.info, th.text, 72);
      const kcWarn = th.unthemed ? th.warn : mixRgb(th.warn, th.text, 64);
      const fgOk = th.unthemed ? th.ok : mixRgb(th.ok, th.text, 78);
      const kcMuted = th.unthemed ? th.sec : mixRgb(th.sec, th.text, 70);

      expect(contrastRatio(kcMuted, th.card), `${th.name}: muted text`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(th.text, th.card), `${th.name}: primary text`).toBeGreaterThanOrEqual(
        4.5,
      );

      for (const [label, stroke, bg] of [
        ["DLI/day/flower warn stroke on card", kcWarn, th.card],
        ["VWC flower warn stroke on recessed", kcWarn, th.rec],
        ["night/RH info stroke on card", kcInfo, th.card],
        ["VPD/veg ok stroke on card", fgOk, th.card],
        ["VWC veg ok stroke on recessed", fgOk, th.rec],
        ["RH cap error stroke on card", th.err, th.card],
      ] as const) {
        expect(contrastRatio(stroke, bg), `${th.name}: ${label}`).toBeGreaterThanOrEqual(3.0);
      }

      const seriesPalette: readonly Rgb[] = [
        kcPrimary,
        parseHex("#9c27b0"),
        parseHex("#e91e63"),
        parseHex("#009688"),
        parseHex("#ff5722"),
        parseHex("#5c6bc0"),
      ];
      seriesPalette.forEach((base, idx) => {
        const ink = mixRgb(base, th.text, 74);
        expect(
          contrastRatio(ink, th.card),
          `${th.name}: series[${idx}] on card`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(ink, th.rec),
          `${th.name}: series[${idx}] on recessed`,
        ).toBeGreaterThanOrEqual(3.0);
      });
    }
  });
});

describe("charts_targets.ts numerical hardening, inverted bands, clamping, and dense layouts", () => {
  it("returns nothing for empty, nullish, or object-less phase and substrate arrays", () => {
    expect(renderPhaseProfileChartSvg({ phases: [] })).toBe(nothing);
    expect(
      renderPhaseProfileChartSvg({
        phases: [null, undefined, "bad"] as unknown as readonly PhaseReference[],
      }),
    ).toBe(nothing);
    expect(renderSubstrateVwcChartSvg({ substrates: [] })).toBe(nothing);
    expect(
      renderSubstrateVwcChartSvg({
        substrates: [null, undefined, 42] as unknown as readonly SubstrateReference[],
      }),
    ).toBe(nothing);
  });

  it("handles NaN, Infinity, -0, short tuples, inverted bands, point bands, and out-of-range values with zero NaN SVG coordinates", () => {
    const hostilePhases: PhaseReference[] = [
      {
        ...FALLBACK_PHASES[0],
        phase: "corrupt_phase",
        names: { en: "Corrupt Band" },
        leaf_vpd_kpa: [Number.NaN, 1.2],
        day_temp_c: [Number.POSITIVE_INFINITY, 25],
        night_temp_c: [20, Number.NEGATIVE_INFINITY],
        target_rh_pct: [50] as unknown as NumberBand,
        dli_mol_m2_d: ["12", "18"] as unknown as NumberBand,
        hard_max_rh_pct: Number.NaN,
      },
      {
        ...FALLBACK_PHASES[1],
        phase: "inverted_phase",
        names: { en: "Inverted / Stage" },
        leaf_vpd_kpa: [1.5, 0.7],
        day_temp_c: [26, 22],
        night_temp_c: [21, 18],
        target_rh_pct: [65, 50],
        dli_mol_m2_d: [45, 25],
        hard_max_rh_pct: Number.POSITIVE_INFINITY,
      },
      {
        ...FALLBACK_PHASES[2],
        phase: "point_and_extreme",
        names: { en: "(60/60)" },
        leaf_vpd_kpa: [-0, -0],
        day_temp_c: [-50, -40],
        night_temp_c: [99, 120],
        target_rh_pct: [100, 100],
        dli_mol_m2_d: [-10, -5],
        hard_max_rh_pct: 120,
      },
      {
        ...FALLBACK_PHASES[3],
        phase: "second_cap",
        names: { en: "Second   Spaced   Name" },
        leaf_vpd_kpa: [0.9, 1.3],
        day_temp_c: [24, 25],
        night_temp_c: [20, 21],
        target_rh_pct: [52, 58],
        dli_mol_m2_d: [35, 45],
        hard_max_rh_pct: -10,
      },
    ];

    for (const metric of ["vpd", "temp", "rh", "dli"] as const) {
      const tpl = renderPhaseProfileChartSvg({
        phases: hostilePhases,
        metric,
        activePhase: "inverted_phase",
        liveEntries: [
          null as unknown as { name: string; phase: string; live: LiveTentReading },
          {
            name: "NaN Tent",
            phase: "inverted_phase",
            live: makeLive({ vpd: Number.NaN, temp: Number.NaN, rh: Number.NaN, dli: Number.NaN }),
          },
          {
            name: "Inf Tent",
            phase: "inverted_phase",
            live: makeLive({
              vpd: Number.POSITIVE_INFINITY,
              temp: Number.NEGATIVE_INFINITY,
              rh: Number.POSITIVE_INFINITY,
              dli: Number.NEGATIVE_INFINITY,
            }),
          },
          {
            name: "Huge Tent",
            phase: "inverted_phase",
            live: makeLive({ vpd: 1e12, temp: 1e12, rh: 1e12, dli: 1e12 }),
          },
          {
            name: "   ",
            phase: "point_and_extreme",
            live: makeLive({ vpd: -0, temp: -50, rh: -10, dli: -5 }),
          },
        ],
        t: enLocale.ui,
      });

      const host = mountMarkup(tpl);
      const markup = serializeWithoutComments(host);
      expect(markup).not.toMatch(/\b(?:NaN|Infinity)\b/);
      expect(markup).not.toContain("-0.0");

      const svg = host.querySelector("svg");
      assert.ok(svg, `Expected <svg> for ${metric}`);

      // Every SVG rect has valid finite positive dimensions within the plot box.
      for (const rect of svg.querySelectorAll("rect")) {
        const x = Number(rect.getAttribute("x"));
        const y = Number(rect.getAttribute("y"));
        const w = Number(rect.getAttribute("width"));
        const h = Number(rect.getAttribute("height"));
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
        expect(Number.isFinite(w) && w > 0).toBe(true);
        expect(Number.isFinite(h) && h > 0).toBe(true);
      }

      if (metric === "vpd") {
        // Inverted [1.5, 0.7] normalizes to 0.70–1.50 kPa.
        expect(markup).toContain("0.70–1.50 kPa");
        // Paren-only phase name preserved rather than blanked.
        expect(markup).toContain(">(60/60)</text>");
      }
      if (metric === "rh") {
        // 2 finite hard_max_rh_pct entries render a clamped <polyline>.
        expect(svg.querySelector("polyline")).not.toBeNull();
      }
    }
  });

  it("handles high-density phase columns (stepX < 10) and multi-tent live clamping without negative spread", () => {
    const manyPhases: PhaseReference[] = Array.from({ length: 70 }, (_, idx) => ({
      ...FALLBACK_PHASES[0],
      phase: `stage_${idx}`,
      names: { en: `Stage ${idx}` },
    }));

    const tpl = renderPhaseProfileChartSvg({
      phases: manyPhases,
      metric: "vpd",
      liveEntries: [
        { name: "Tent 1", phase: "stage_0", live: makeLive({ vpd: 0.9 }) },
        { name: "Tent 2", phase: "stage_0", live: makeLive({ vpd: 1.75 }) },
        { name: "Tent 3", phase: "stage_69", live: makeLive({ vpd: 0.25 }) },
      ],
      t: enLocale.ui,
    });

    const host = mountMarkup(tpl);
    const markup = serializeWithoutComments(host);
    expect(markup).not.toMatch(/\b(?:NaN|Infinity)\b/);
    const circles = Array.from(host.querySelectorAll("g circle"));
    expect(circles.length).toBe(9);
    for (const c of circles) {
      const cx = Number(c.getAttribute("cx"));
      const cy = Number(c.getAttribute("cy"));
      expect(cx).toBeGreaterThanOrEqual(48);
      expect(cx).toBeLessThanOrEqual(618);
      expect(cy).toBeGreaterThanOrEqual(16);
      expect(cy).toBeLessThanOrEqual(160);
    }
  });

  it("hardens substrate VWC corridors against NaN, Infinity, inverted/point bands, and high-density live zones", () => {
    const substrates: SubstrateReference[] = [
      {
        ...FALLBACK_SUBSTRATES[0],
        substrate: "inverted_sub",
        names: { en: "Inverted Soil" },
        veg_vwc_pct: [68, 50],
        flower_vwc_pct: [62, 35],
      },
      {
        ...FALLBACK_SUBSTRATES[1],
        substrate: "extreme_sub",
        names: { en: "Extreme Sub" },
        veg_vwc_pct: [100, 100],
        flower_vwc_pct: [-10, 125],
      },
      {
        ...FALLBACK_SUBSTRATES[2],
        substrate: "bad_sub",
        names: { en: "Broken Sub" },
        veg_vwc_pct: [Number.NaN, 60],
        flower_vwc_pct: [40, Number.POSITIVE_INFINITY],
      },
    ];

    const liveZones: LiveZoneReading[] = [
      null as unknown as LiveZoneReading,
      makeZone({ substrate: "inverted_sub", name: "NaN Zone", vwc: Number.NaN }),
      makeZone({ substrate: "inverted_sub", name: "Inf Zone", vwc: Number.POSITIVE_INFINITY }),
      makeZone({ substrate: "inverted_sub", name: "Low Zone", vwc: -15 }),
      makeZone({ substrate: "inverted_sub", name: "High Zone", vwc: 130 }),
      ...Array.from({ length: 6 }, (_, idx) =>
        makeZone({ substrate: "inverted_sub", name: `Dense ${idx}`, vwc: 40 + idx * 5 }),
      ),
    ];

    const tpl = renderSubstrateVwcChartSvg({
      substrates,
      lang: "en",
      sep: ".",
      activeEntries: [
        null as unknown as { name: string; phase: string },
        {
          name: "Tent",
          phase: "early_veg",
          substrates: ["inverted_sub", "", 99 as unknown as string],
        },
      ],
      liveZones,
      t: enLocale.ui,
    });

    const host = mountMarkup(tpl);
    const markup = serializeWithoutComments(host);
    expect(markup).not.toMatch(/\b(?:NaN|Infinity)\b/);
    expect(markup).not.toContain("-0.0");
    // Inverted bands normalize cleanly to ascending ranges.
    expect(markup).toContain("50–68% / 35–62%");
    // Non-finite bands fall back to "—" and omit invalid SVG bars.
    expect(markup).toContain("— / —");

    const rows = Array.from(host.querySelectorAll(".vwc-row"));
    expect(rows.length).toBe(3);
    expect(rows[0].classList.contains("is-active")).toBe(true);
    expect(rows[2].querySelectorAll("rect").length).toBe(0);

    // [100, 100] point band stays strictly inside viewBox 0..100 (x + width <= 100).
    const extremeRects = Array.from(rows[1].querySelectorAll("rect"));
    expect(extremeRects.length).toBe(2);
    for (const r of extremeRects) {
      const x = Number(r.getAttribute("x"));
      const w = Number(r.getAttribute("width"));
      expect(x).toBeGreaterThanOrEqual(0);
      expect(w).toBeGreaterThanOrEqual(1.5);
      expect(x + w).toBeLessThanOrEqual(100);
    }

    // 8 live dots on one substrate stay bounded within [-6px, +6px] vertical offset and [0%, 100%] horizontal.
    const dots = Array.from(rows[0].querySelectorAll<HTMLElement>(".vwc-live-dot"));
    expect(dots.length).toBe(8);
    for (const dot of dots) {
      const style = dot.getAttribute("style") ?? "";
      const leftMatch = /left:\s*([0-9.-]+)%/.exec(style);
      const dyMatch = /calc\(50%\s*\+\s*([0-9.-]+)px\)/.exec(style);
      assert.ok(leftMatch && dyMatch, `Unexpected dot style: ${style}`);
      const left = Number(leftMatch[1]);
      const dy = Number(dyMatch[1]);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left).toBeLessThanOrEqual(100);
      expect(Math.abs(dy)).toBeLessThanOrEqual(6);
    }
  });
});

describe("charts_targets.ts XSS neutralization and live-entry fallback precedence", () => {
  it("escapes hostile HTML/SVG payloads in all phase, substrate, zone, and UI strings under Lit DOM rendering", () => {
    const xss = '"><script>window.__xss=1</script><img src=x onerror=alert(1)>';
    const xssTitle = "</title><svg onload=alert(2)>";

    const hostileUi: Partial<FieldGuideUiStrings> = {
      chart_phase_title: `Title ${xss}`,
      chart_day_temp: `Day ${xss}`,
      chart_night_temp: `Night ${xss}`,
      chart_target_band: `Band ${xss}`,
      chart_rh_cap: `Cap ${xss}`,
      chart_live_marker: `Live ${xss}`,
      chart_vwc_title: `VWC ${xss}`,
      chart_vwc_veg: `Veg ${xss}`,
      chart_vwc_flower: `Flw ${xss}`,
    };

    const phaseTpl = renderPhaseProfileChartSvg({
      phases: [
        {
          ...FALLBACK_PHASES[0],
          phase: `p_${xss}`,
          names: { en: `Name ${xssTitle}` },
        },
      ],
      metric: "temp",
      activePhase: `p_${xss}`,
      live: makeLive({ temp: 24.2, tentName: `Tent ${xss}` }),
      t: hostileUi,
    });

    const vwcTpl = renderSubstrateVwcChartSvg({
      substrates: [
        {
          ...FALLBACK_SUBSTRATES[0],
          substrate: `s_${xss}`,
          names: { en: `Sub ${xssTitle}` },
        },
      ],
      activeSub: `s_${xss}`,
      liveZones: [makeZone({ substrate: `s_${xss}`, label: `Lbl ${xss}`, vwc: 50 })],
      t: hostileUi,
    });

    const templates: ReadonlyArray<TemplateResult | typeof nothing> = [phaseTpl, vwcTpl];
    for (const tpl of templates) {
      const host = mountMarkup(tpl);
      const markup = serializeWithoutComments(host);
      expect(markup).toContain("&lt;script&gt;");
      expect(host.querySelector("script")).toBeNull();
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelector("[onload]")).toBeNull();
      expect(host.querySelector("[onerror]")).toBeNull();
      for (const el of host.querySelectorAll("*")) {
        for (const attr of Array.from(el.attributes)) {
          expect(attr.name.toLowerCase().startsWith("on")).toBe(false);
        }
      }
    }
  });

  it("handles empty liveEntries fallback, unmatched activePhase, non-finite single live reading, and zero non-null assertions in source", () => {
    // Empty liveEntries falls back to single `live` reading; non-finite live reading is ignored.
    const fallbackToLive = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "vpd",
        activePhase: "early_flower",
        liveEntries: [],
        live: makeLive({ vpd: 1.35, tentName: "Solo Tent" }),
        t: enLocale.ui,
      }),
    );
    expect(fallbackToLive).toContain("Solo Tent");
    expect(fallbackToLive).toContain("1.35 kPa");

    const unmatchedActive = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "vpd",
        activePhase: "does_not_exist",
        live: makeLive({ vpd: 1.47 }),
      }),
    );
    expect(unmatchedActive).not.toContain("1.47 kPa");
    expect(unmatchedActive).not.toContain("<g>");

    const nonFiniteSingle = renderToMarkup(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "vpd",
        activePhase: "early_flower",
        live: makeLive({ vpd: Number.NaN }),
      }),
    );
    expect(nonFiniteSingle).not.toContain("NaN");

    // Static source check: zero `!` TypeScript non-null assertions or `any` in charts_targets.ts.
    const srcPath = path.resolve(import.meta.dirname, "../src/cards/field_guide/charts_targets.ts");
    const src = fs.readFileSync(srcPath, "utf8");
    expect(src).not.toMatch(/[a-zA-Z0-9_)\]]!\s*[.[\](]/);
    expect(src).not.toMatch(/\bas\s+any\b|:\s*any\b/);
  });
});
