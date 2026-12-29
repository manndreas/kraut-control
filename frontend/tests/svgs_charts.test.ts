import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "vitest";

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
import { renderSymptomSvg, renderZoneSilhouetteSvg } from "../src/cards/field_guide/svgs.ts";
import type { LiveTentReading, PhaseChartMetric } from "../src/cards/field_guide/types.ts";
import type { PhaseReference, SubstrateReference } from "../src/types.ts";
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

test("Generated handbook SVG diagrams exist for all chapters 00-15", () => {
  const guideDir = path.resolve(import.meta.dirname, "../../docs/images/guide");
  const expectedFiles = [
    "ch00-tent-airflow-setup.svg",
    "ch01-lifecycle-photoperiod.svg",
    "ch02-propagation-clones-breeding.svg",
    "ch03-ppfd-dli-distance.svg",
    "ch04-vpd-coupled-climate.svg",
    "ch05-substrate-dryback-curves.svg",
    "ch06-ph-nutrient-availability.svg",
    "nutrient-deficiencies-overview.svg",
    "ch07-canopy-training-methods.svg",
    "diagnostics-patterns-overview.svg",
    "ch09-trichomes-and-6060-drying.svg",
    "ch10-terpenes-aroma-volatility.svg",
    "ch11-solventless-processing-edibles.svg",
    "ch12-ecs-actives-and-onset.svg",
    "ch13-history-domestication-timeline.svg",
    "ch14-evidence-hierarchy.svg",
    "ch15-priority-stack-and-dewpoint.svg",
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
    assert.ok(svg.includes("targets-chart-scroll"));
    assert.ok(svg.includes("Frühe Blüte"), `compound phase label preserved for ${metric}`);
    assert.ok(svg.includes('data-selected-phase-col="true"'));
  }

  const enPhaseSvg = renderPhaseProfileChartSvg({
    phases: FALLBACK_PHASES,
    metric: "vpd",
    lang: "en",
    sep: ".",
    activePhase: "early_flower",
    live: makeLive({ vpd: 1.3 }),
    t: enLocale.ui,
  });
  assert.ok(enPhaseSvg.includes("Early flower"));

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
  assert.ok(vpdMap.includes("Simulation"));
  assert.ok(vpdMap.includes("chart-swatch-ring"));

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
  assert.ok(dliBar.includes("chart-swatch-outline"));
  assert.ok(dliBar.includes("chart-swatch-ring"));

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
  assert.ok(nightChart.includes("<svg ") && nightChart.includes("70\u00a0%"));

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
  assert.ok(vwcChart.includes("<svg ") && vwcChart.includes("54,5\u00a0% VWC"));
  assert.ok(vwcChart.includes("Zone 1 (54,5\u00a0%)") && vwcChart.includes("Zone 2 (49,0\u00a0%)"));
  assert.ok(vwcChart.includes("vwc-live-dot"));
  assert.ok(vwcChart.includes("#9c27b0"));
});

test("SVG helpers handle fallback symptom and unknown zone IDs cleanly", () => {
  const unknownSym = renderSymptomSvg("nonexistent_symptom");
  assert.ok(unknownSym.includes("<svg ") && unknownSym.includes("</svg>"));
  assert.ok(unknownSym.includes("#489451"));

  const unknownZone = renderZoneSilhouetteSvg("unknown_zone");
  assert.ok(unknownZone.includes("<svg ") && unknownZone.includes("</svg>"));
  assert.ok(!unknownZone.includes("<ellipse"));
});

test("chart helpers cover empty inputs, default labels, activeEntries, thresholds, and edge placements", () => {
  assert.equal(renderPhaseProfileChartSvg({ phases: [] }), "");
  assert.equal(
    renderPhaseProfileChartSvg({ phases: null as unknown as readonly PhaseReference[] }),
    "",
  );

  // Defaults, activeEntries, label truncation, missing names, and unknown metric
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
  const defaultPhaseSvg = renderPhaseProfileChartSvg({
    phases: customPhases,
    metric: "unknown" as PhaseChartMetric,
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
  });
  assert.ok(defaultPhaseSvg.includes("…"));
  assert.ok(defaultPhaseSvg.includes("unnamed_phase"));
  assert.ok(defaultPhaseSvg.includes("Live"));
  assert.ok(defaultPhaseSvg.includes("Target band"));

  const bareSvg = renderPhaseProfileChartSvg({
    phases: [{ ...FALLBACK_PHASES[0], phase: "", names: { en: "" } }],
  });
  assert.ok(bareSvg.includes("<svg "));

  // Single-phase list (no polygon) & metric default labels for temp, rh (with <2 finite caps), dli
  for (const metric of ["temp", "rh", "dli"] as const) {
    const singleSvg = renderPhaseProfileChartSvg({
      phases: [customPhases[0]],
      metric,
      activePhase: "custom_long_phase",
      live: makeLive({ temp: 25, rh: 55, dli: 30, tentName: undefined }),
    });
    assert.ok(singleSvg.includes("<svg "));
    assert.ok(!singleSvg.includes("<polygon"));
    if (metric === "rh") {
      assert.ok(!singleSvg.includes("<polyline"));
    }
  }

  // VPD heatmap: right-edge pill flip, default label, and partial live point
  const heatmapEdge = renderVpdHeatmapSvg({ airTemp: 33.5, rh: 40, leafOffset: -1.5 });
  assert.ok(heatmapEdge.includes("Leaf VPD map"));
  assert.ok(!heatmapEdge.includes('stroke-dasharray="2 1.5"'));

  const heatmapLiveDefault = renderVpdHeatmapSvg({
    airTemp: 20,
    rh: 60,
    leafOffset: -1.5,
    live: { temp: 22, rh: 55 },
  });
  assert.ok(heatmapLiveDefault.includes("Live"));
  assert.ok(heatmapLiveDefault.includes('stroke-dasharray="2 1.5"'));

  const heatmapPartialLive = renderVpdHeatmapSvg({
    airTemp: 24,
    rh: 55,
    leafOffset: -1.5,
    live: { temp: 24, rh: null },
  });
  assert.ok(!heatmapPartialLive.includes('stroke-dasharray="2 1.5"'));

  // DLI chart: minimal defaults (no targetBand, no liveDli) and liveDli without tentName
  const dliMinimal = renderDliChartSvg({ dli: 25 });
  assert.ok(dliMinimal.includes("DLI target band"));
  assert.ok(!dliMinimal.includes("chart-legend"));

  const dliLiveDefault = renderDliChartSvg({ dli: 25, liveDli: 20 });
  assert.ok(dliLiveDefault.includes("Live"));
  assert.ok(dliLiveDefault.includes("Simulation"));
  assert.ok(dliLiveDefault.includes("chart-swatch-ring"));
  const dliTargetOnly = renderDliChartSvg({ dli: 38, targetBand: [35, 45] });
  assert.ok(dliTargetOnly.includes("Target band (35–45)"));
  assert.ok(dliTargetOnly.includes("chart-swatch-outline"));

  // Night spike chart: all 3 nightRh color tiers & all 3 deltaAh color tiers + default labels
  const nightDanger = renderNightSpikeChartSvg({
    dayRh: 55,
    nightRh: 78,
    tentAh: 10.0,
    roomAh: 10.2,
  });
  assert.ok(nightDanger.includes("rgba(244, 67, 54, 0.72)"));
  assert.ok(nightDanger.includes("RH Spike (%)"));

  const nightWarn = renderNightSpikeChartSvg({
    dayRh: 50,
    nightRh: 66,
    tentAh: 10.5,
    roomAh: 10.0,
  });
  assert.ok(nightWarn.includes("rgba(255, 152, 0, 0.72)"));

  const nightOk = renderNightSpikeChartSvg({
    dayRh: 45,
    nightRh: 55,
    tentAh: 12.0,
    roomAh: 9.0,
  });
  assert.ok(nightOk.includes("rgba(76, 175, 80, 0.72)"));

  // Substrate VWC chart: empty inputs, missing bands/names, and label fallbacks
  assert.equal(renderSubstrateVwcChartSvg({ substrates: [] }), "");
  assert.equal(
    renderSubstrateVwcChartSvg({ substrates: null as unknown as readonly SubstrateReference[] }),
    "",
  );

  const customSubstrates: SubstrateReference[] = [
    {
      ...FALLBACK_SUBSTRATES[0],
      substrate: "custom_sub",
      names: undefined,
      veg_vwc_pct: null as unknown as [number, number],
      flower_vwc_pct: null as unknown as [number, number],
    },
    FALLBACK_SUBSTRATES[1],
  ];
  const vwcEdge = renderSubstrateVwcChartSvg({
    substrates: customSubstrates,
    lang: "fr",
    activeEntries: [
      { name: "Tent A", phase: "early_veg", substrates: ["custom_sub"] },
      { name: "Tent B", phase: "early_veg" },
    ],
    liveZones: [
      {
        name: "",
        label: "Custom Label",
        substrate: "custom_sub",
        vwc: 42,
        ec: null,
        ph: null,
        waterTemp: null,
      },
      {
        name: "",
        substrate: "living_soil",
        vwc: 50,
        ec: null,
        ph: null,
        waterTemp: null,
      },
      {
        name: "Null VWC",
        substrate: "living_soil",
        vwc: null,
        ec: null,
        ph: null,
        waterTemp: null,
      },
    ],
  });
  assert.ok(vwcEdge.includes("custom_sub"));
  assert.ok(vwcEdge.includes("Custom Label"));
  assert.ok(vwcEdge.includes("Live"));
  assert.ok(vwcEdge.includes("Substrate VWC corridors"));

  const vwcNoActive = renderSubstrateVwcChartSvg({
    substrates: [FALLBACK_SUBSTRATES[0]],
  });
  assert.ok(vwcNoActive.includes("Standard soil"));
});

test("Handbook SVGs stay in sync with FALLBACK_PHASES/SUBSTRATES and DLI clipPath IDs are unique", () => {
  const guideDir = path.resolve(import.meta.dirname, "../../docs/images/guide");
  const ch01 = fs.readFileSync(path.join(guideDir, "ch01-lifecycle-photoperiod.svg"), "utf8");
  assert.ok(ch01.includes("RH 60–65%"), "ch01 Early Veg RH must match FALLBACK_PHASES");
  assert.ok(ch01.includes("VPD 1.2–1.4"), "ch01 Early Flower VPD must match FALLBACK_PHASES");
  assert.ok(ch01.includes("RH 55–60%"), "ch01 Drying RH must match FALLBACK_PHASES");

  const ch05 = fs.readFileSync(path.join(guideDir, "ch05-substrate-dryback-curves.svg"), "utf8");
  assert.ok(
    ch05.includes("50–68% veg / 35–62% flw"),
    "ch05 Coco VWC must match SUBSTRATE_PROFILES",
  );
  assert.ok(
    ch05.includes("48–60% veg / 45–56% flw"),
    "ch05 Living Soil VWC must match SUBSTRATE_PROFILES",
  );

  const ch06 = fs.readFileSync(path.join(guideDir, "ch06-ph-nutrient-availability.svg"), "utf8");
  assert.ok(ch06.includes("Coco / Hydro (5.6–6.2)"), "ch06 Coco pH must match FALLBACK_SUBSTRATES");

  // clipPath IDs must be unique across multiple DLI charts in one DOM
  const dli1 = renderDliChartSvg({ dli: 30 });
  const dli2 = renderDliChartSvg({ dli: 40 });
  const id1 = dli1.match(/id="(dli-bar-clip-\d+)"/)?.[1];
  const id2 = dli2.match(/id="(dli-bar-clip-\d+)"/)?.[1];
  assert.ok(id1 && id2 && id1 !== id2, `Expected distinct clipPath IDs, got ${id1} and ${id2}`);

  // Symptom SVG sanitizes unexpected symptom IDs
  const sanitized = renderSymptomSvg('bad"><script>');
  assert.ok(!sanitized.includes("<script>"));
});
