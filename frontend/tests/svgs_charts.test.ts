import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "vitest";

import {
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderPhaseProfileChartSvg,
  renderSubstrateVwcChartSvg,
  renderVpdHeatmapSvg,
} from "../src/field_guide/charts.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/field_guide/fallbacks.ts";
import { renderSymptomSvg, renderZoneSilhouetteSvg } from "../src/field_guide/svgs.ts";
import type { LiveTentReading, PhaseChartMetric } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");

function makeLive(overrides: Partial<LiveTentReading>): LiveTentReading {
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

test("SVG helpers render valid markup for all zones and all 27 symptoms", () => {
  const seenGradIds = new Set<string>();
  for (const zone of enLocale.triage_zones) {
    const zSvg = renderZoneSilhouetteSvg(zone.id);
    assert.ok(zSvg.includes("<svg") && zSvg.includes("</svg>"));
    for (const sym of zone.symptoms) {
      const sSvg = renderSymptomSvg(sym.id);
      assert.ok(sSvg.includes("<svg") && sSvg.includes("</svg>"));
      for (const m of sSvg.matchAll(/id="([^"]+)"/g)) {
        assert.ok(!seenGradIds.has(m[1]), `Duplicate SVG gradient ID: ${m[1]}`);
        seenGradIds.add(m[1]);
      }
    }
  }
});

test("Generated handbook SVG diagrams exist for all chapters 00-10", () => {
  const guideDir = path.resolve(import.meta.dirname, "../../docs/images/guide");
  const expectedFiles = [
    "ch00-tent-airflow-setup.svg",
    "ch01-lifecycle-photoperiod.svg",
    "ch02-ppfd-dli-distance.svg",
    "ch03-vpd-coupled-climate.svg",
    "ch04-substrate-dryback-curves.svg",
    "ch05-ph-nutrient-availability.svg",
    "nutrient-deficiencies-overview.svg",
    "ch06-canopy-training-methods.svg",
    "diagnostics-patterns-overview.svg",
    "ch08-trichomes-and-6060-drying.svg",
    "ch09-evidence-hierarchy.svg",
    "ch10-priority-stack-and-dewpoint.svg",
  ];
  for (const name of expectedFiles) {
    const content = fs.readFileSync(path.join(guideDir, name), "utf8");
    assert.ok(content.trimStart().startsWith("<svg "), `${name} starts with <svg`);
    assert.ok(content.trimEnd().endsWith("</svg>"), `${name} ends with </svg>`);
  }
});

test("SVG chart helpers render valid accessible charts for all 4 visualizations", () => {
  const metrics: readonly PhaseChartMetric[] = ["vpd", "temp", "rh", "dli"];
  for (const metric of metrics) {
    const svg = renderPhaseProfileChartSvg({
      phases: FALLBACK_PHASES,
      metric,
      lang: "de",
      sep: ",",
      activePhase: "early_flower",
      live: makeLive({ vpd: 1.32, temp: 24.5, rh: 50, dli: 44 }),
      t: deLocale.ui,
    });
    assert.ok(svg.includes("<svg ") && svg.includes("</svg>"), `metric ${metric}`);
    assert.ok(svg.includes('role="img"'));
  }

  const vpdMap = renderVpdHeatmapSvg({
    airTemp: 25,
    rh: 52,
    leafOffset: -1.5,
    sep: ",",
    live: { temp: 24.5, rh: 50 },
    tentName: "Blütezelt 1",
    t: deLocale.ui,
  });
  assert.ok(vpdMap.includes("<svg ") && vpdMap.includes("kPa"));
  assert.ok(vpdMap.includes("Blütezelt 1"));

  const dliBar = renderDliChartSvg({
    dli: 42.5,
    targetBand: [40, 50],
    liveDli: 44,
    tentName: "Blütezelt 1",
    sep: ",",
    t: deLocale.ui,
  });
  assert.ok(dliBar.includes("<svg ") && dliBar.includes("42,5 mol/m²/d"));
  assert.ok(dliBar.includes("Blütezelt 1"));

  const multiPhase = renderPhaseProfileChartSvg({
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
  });
  assert.ok(multiPhase.includes("Flower Tent A"));
  assert.ok(multiPhase.includes("Flower Tent B"));
  assert.ok(multiPhase.includes("Drying Tent"));
  assert.ok(multiPhase.includes("#9c27b0"));

  const nightChart = renderNightSpikeChartSvg({
    dayRh: 52,
    nightRh: 74,
    tentAh: 11.8,
    roomAh: 9.2,
    sep: ",",
    t: deLocale.ui,
  });
  assert.ok(nightChart.includes("<svg ") && nightChart.includes("70%"));

  const vwcChart = renderSubstrateVwcChartSvg({
    substrates: FALLBACK_SUBSTRATES,
    lang: "de",
    sep: ",",
    activeSub: "coco_rockwool",
    liveZones: [
      {
        name: "Zone 1",
        substrate: "coco_rockwool",
        vwc: 54.5,
        ec: null,
        ph: null,
        waterTemp: null,
      },
      {
        name: "Zone 2",
        substrate: "coco_rockwool",
        vwc: 49.0,
        ec: null,
        ph: null,
        waterTemp: null,
      },
    ],
    t: deLocale.ui,
  });
  assert.ok(vwcChart.includes("<svg ") && vwcChart.includes("54,5% VWC"));
  assert.ok(vwcChart.includes("Zone 1") && vwcChart.includes("Zone 2"));
  assert.ok(vwcChart.includes("#9c27b0"));
});
