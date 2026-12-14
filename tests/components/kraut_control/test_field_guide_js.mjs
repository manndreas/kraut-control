import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Window } from "happy-dom";

// Register a real DOM environment BEFORE importing Lit components so
// LitElement, ShadowRoot, customElements, and CSSStyleSheet work natively.
const happyWindow = new Window({ url: "http://localhost/" });
Object.assign(globalThis, {
  window: happyWindow,
  document: happyWindow.document,
  Document: happyWindow.Document,
  customElements: happyWindow.customElements,
  HTMLElement: happyWindow.HTMLElement,
  Node: happyWindow.Node,
  Element: happyWindow.Element,
  CSSStyleSheet: happyWindow.CSSStyleSheet,
  ShadowRoot: happyWindow.ShadowRoot,
  Event: happyWindow.Event,
  CustomEvent: happyWindow.CustomEvent,
  KeyboardEvent: happyWindow.KeyboardEvent,
});

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const localeDir = path.join(
  repoRoot,
  "custom_components/kraut_control/locale/field_guide",
);
const enLocale = JSON.parse(
  fs.readFileSync(path.join(localeDir, "en.json"), "utf8"),
);
const deLocale = JSON.parse(
  fs.readFileSync(path.join(localeDir, "de.json"), "utf8"),
);

globalThis.fetch = async (url) => {
  const file = String(url).split("/").pop().split("?")[0];
  const p = path.join(localeDir, file);
  if (!fs.existsSync(p)) return { ok: false, status: 404 };
  return {
    ok: true,
    status: 200,
    json: async () => JSON.parse(fs.readFileSync(p, "utf8")),
  };
};

const {
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderPhaseProfileChartSvg,
  renderSubstrateVwcChartSvg,
  renderVpdHeatmapSvg,
} = await import("../../../frontend/src/field_guide/charts.ts");
const { FALLBACK_PHASES, FALLBACK_SUBSTRATES } = await import(
  "../../../frontend/src/field_guide/fallbacks.ts"
);
const { esc } = await import("../../../frontend/src/field_guide/live.ts");
const {
  absHumidityGm3,
  bandClass,
  calcMetrics,
  calcRoMix,
  computeCalculatorState,
  estimateRhAtTemp,
  fmtNum,
  svpKpa,
} = await import("../../../frontend/src/field_guide/physics.ts");
const { renderSymptomSvg, renderZoneSilhouetteSvg } = await import(
  "../../../frontend/src/field_guide/svgs.ts"
);
const {
  buildReportFilename,
  downloadGrowReport,
  serializeExportResponse,
} = await import("../../../frontend/src/report_download.ts");
const {
  KrautControlDashboardStrategy,
  KrautControlSectionStrategy,
  KrautControlViewStrategy,
} = await import("../../../frontend/src/strategy.ts");
await import("../../../frontend/src/cards/field-guide-card.ts");
await import("../../../frontend/src/cards/phase-tip-card.ts");

async function settle(el) {
  await new Promise((r) => setTimeout(r, 15));
  if (el?.updateComplete) {
    await el.updateComplete;
  }
}

test("physics helpers match psychrometric, RO-mix, and calculator expectations", () => {
  assert.ok(Math.abs(svpKpa(25) - 3.168) < 0.01);
  assert.ok(Math.abs(absHumidityGm3(25, 50) - 11.53) < 0.15);

  const nightRh = estimateRhAtTemp(25, 55, 19);
  assert.ok(nightRh > 75 && nightRh < 82);

  const mix = calcRoMix(0.8, 0.4, 10);
  assert.equal(mix.noRoNeeded, false);
  assert.equal(mix.tapPct, 50);
  assert.equal(mix.roPct, 50);
  assert.equal(mix.tapL, 5);
  assert.equal(mix.roL, 5);

  const noMix = calcRoMix(0.3, 0.4, 10);
  assert.equal(noMix.noRoNeeded, true);
  assert.equal(noMix.roL, 0);

  const m = calcMetrics(25, 55, -1.5);
  assert.equal(m.leafTempC, 23.5);
  assert.ok(m.leafVpd > 1.0 && m.leafVpd < 1.3);
  assert.ok(m.spreadC > 6.0);

  assert.equal(fmtNum(1.25, ",", 2), "1,25");
  assert.equal(fmtNum(24.0, ","), "24");
  assert.equal(bandClass(1.2, [1.0, 1.4], 0.2), "badge-ok");
  assert.equal(bandClass(0.85, [1.0, 1.4], 0.2), "badge-warn");
  assert.equal(bandClass(0.5, [1.0, 1.4], 0.2), "badge-danger");

  const activeCtx = {
    name: "Flower Tent",
    targets: { dli: [40, 50], vpd_kpa: [1.2, 1.4] },
  };
  const fwd = computeCalculatorState(
    {
      dliMode: "ppfd_to_dli",
      ppfd: 1000,
      targetDli: 35,
      hours: 12,
      airTemp: 25,
      rh: 52,
      leafOffset: -1.5,
      nightTemp: 19,
      roomTemp: 21,
      roomRh: 45,
      ecVal: 1.6,
      tapEc: 0.8,
      baseEc: 0.4,
      mixLiters: 10,
    },
    deLocale,
    activeCtx,
  );
  assert.ok(Math.abs(fwd.dli - 43.2) < 0.01);
  assert.equal(fwd.dliTentBadge?.cls, "badge-ok");
  assert.equal(fwd.ppm500, 800);
  assert.equal(fwd.ppm700, 1120);
  assert.ok(fwd.mixNote.includes("0,40"));

  const rev = computeCalculatorState(
    {
      dliMode: "dli_to_ppfd",
      ppfd: 500,
      targetDli: 43.2,
      hours: 12,
      airTemp: 25,
      rh: 52,
      leafOffset: -1.5,
      nightTemp: 19,
      roomTemp: 21,
      roomRh: 45,
      ecVal: 1.6,
      tapEc: 0.8,
      baseEc: 0.4,
      mixLiters: 10,
    },
    enLocale,
    activeCtx,
  );
  assert.equal(rev.effPpfd, 1000);
});

test("esc escapes all five HTML metacharacters including single quotes", () => {
  assert.equal(
    esc(`<tag attr="a" single='b'>&`),
    "&lt;tag attr=&quot;a&quot; single=&#39;b&#39;&gt;&amp;",
  );
  assert.equal(esc(null), "");
});

test("SVG helpers render valid markup for all zones and all 27 symptoms", () => {
  for (const zone of enLocale.triage_zones) {
    const zSvg = renderZoneSilhouetteSvg(zone.id);
    assert.ok(zSvg.includes("<svg") && zSvg.includes("</svg>"));
    for (const sym of zone.symptoms) {
      const sSvg = renderSymptomSvg(sym.id);
      assert.ok(sSvg.includes("<svg") && sSvg.includes("</svg>"));
    }
  }
});

test("Lit Field Guide card renders EN/DE, guards DOM churn, auto-syncs calculators, and escapes XSS", async () => {
  window.sessionStorage?.clear?.();
  const Card = customElements.get("kraut-control-field-guide-card");
  assert.ok(Card);
  assert.ok(
    window.customCards?.some((c) => c.type === "kraut-control-field-guide-card"),
  );
  assert.equal(Card.getStubConfig().type, "custom:kraut-control-field-guide-card");

  const card = document.createElement("kraut-control-field-guide-card");
  document.body.appendChild(card);

  const tentA = {
    entry_id: "tent_a",
    name: "Flower Tent",
    phase: "late_flower",
    genetics: "photoperiod",
    is_lights_on: false,
    day_leaf_offset_c: -1.5,
    night_leaf_offset_c: 0.0,
    ai_task_entity: "ai_task.local",
    targets: {
      day_temp_c: [22, 24],
      night_temp_c: [18, 20],
      rh_pct: [42, 48],
      max_rh_pct: 52,
      vpd_kpa: [1.3, 1.5],
      dli: [35, 45],
      dp_spread_c: 3.5,
      hours_on: 12,
    },
    entities: {
      status: "sensor.flower_status",
      temp: "sensor.flower_temp",
      rh: "sensor.flower_rh",
      dli: "sensor.flower_dli",
    },
  };
  const tentB = {
    entry_id: "tent_b",
    name: "Auto <Tent>",
    phase: "early_veg",
    genetics: "autoflower",
    is_lights_on: true,
    ai_task_entity: "ai_task.local",
    targets: { day_temp_c: [24, 26], night_temp_c: [21, 22], rh_pct: [60, 68] },
    entities: { status: "sensor.auto_status" },
  };

  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    tent_contexts: [tentA, tentB],
  });
  card.hass = {
    states: {
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: false } },
      "sensor.flower_temp": { state: "19.0", attributes: {} },
      "sensor.flower_rh": { state: "45", attributes: {} },
      "sensor.flower_dli": { state: "0.0", attributes: {} },
    },
    callWS: async () => ({
      response: { camera_attached: false, analysis: "Flower Tent <script>OK</script>" },
    }),
  };
  await settle(card);

  // Night temperature 19.0 C matches night_temp_c [18, 20] -> badge-ok (not day_temp_c!)
  // Accumulating DLI 0.0 stays neutral (badge-soft), and dew-point spread is computed.
  card.shadowRoot.getElementById("tab-targets").click();
  await card.updateComplete;
  const htmlTargets = card.shadowRoot.innerHTML;
  assert.ok(htmlTargets.includes("18.0–20.0 °C"));
  assert.ok(htmlTargets.includes("badge badge-ok"));
  assert.ok(htmlTargets.includes("0.0 mol/m²/d"));
  assert.ok(htmlTargets.includes("Dew-Point Spread"));

  // Unrelated hass updates must not bump _liveTick (DOM churn guard)
  const tickBefore = card._liveTick;
  card.hass = {
    ...card.hass,
    states: {
      ...card.hass.states,
      "sensor.unrelated_clock": { state: "12:01", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.equal(card._liveTick, tickBefore);

  // Actual tent temperature change updates live slot once
  card.hass = {
    ...card.hass,
    states: {
      ...card.hass.states,
      "sensor.flower_temp": { state: "19.5", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.equal(card._liveTick, tickBefore + 1);
  assert.ok(card.shadowRoot.innerHTML.includes("19.5 °C"));

  // Per-tent AI state isolation, Lit XSS auto-escaping, & genetics sync on tent switch
  card.shadowRoot.getElementById("tab-diagnostics").click();
  await card.updateComplete;
  await card._runAiCheck();
  await card.updateComplete;
  const aiPre = card.shadowRoot.querySelector(".ai-pre");
  assert.ok(aiPre);
  assert.equal(aiPre.textContent, "Flower Tent <script>OK</script>");
  assert.equal(card.shadowRoot.querySelector("script"), null);

  const tentSel = card.shadowRoot.getElementById("sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.equal(card._genetics, "autoflower");
  assert.equal(card.shadowRoot.querySelector(".ai-pre"), null);

  // Live search filters glossary incrementally while keeping input alive
  card.shadowRoot.getElementById("tab-chapters").click();
  await card.updateComplete;
  card.shadowRoot.querySelector('[data-hbmode="glossary"]').click();
  await card.updateComplete;
  const searchInput = card.shadowRoot.getElementById("in-search");
  searchInput.value = "Botrytis";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.ok(
    card.shadowRoot.querySelector("[data-search-results]").textContent.includes("Botrytis"),
  );
  assert.ok(
    card.shadowRoot.querySelector("[data-search-count]").textContent.includes("/ 54"),
  );

  // Browser locale auto-detection switches to DE, then manual click switches back to EN
  card.hass = {
    ...card.hass,
    locale: { language: "de-DE" },
  };
  await settle(card);
  assert.equal(card._lang, "de");
  assert.ok(card.shadowRoot.textContent.includes("Kraut-Praxis-Guide"));

  card.shadowRoot.querySelector('[data-lang="en"]').click();
  await settle(card);
  assert.equal(card._lang, "en");
  assert.ok(card.shadowRoot.textContent.includes("Kraut Field Guide"));

  card.shadowRoot.querySelector('[data-lang="de"]').click();
  await settle(card);
  assert.ok(card.shadowRoot.textContent.includes("Kraut-Praxis-Guide"));
  assert.ok(card.shadowRoot.innerHTML.includes('aria-label="Sprache"'));
  assert.ok(card.shadowRoot.innerHTML.includes('role="tabpanel"'));
  assert.ok(card.shadowRoot.innerHTML.includes('aria-controls="panel-chapters"'));

  // Calculators auto-load & auto-sync live tent values; manual input shows Reset button
  const tentSel2 = card.shadowRoot.getElementById("sel-tent");
  tentSel2.value = "0";
  tentSel2.dispatchEvent(new Event("change"));
  card.shadowRoot.getElementById("tab-calculators").click();
  await card.updateComplete;
  assert.equal(card.shadowRoot.getElementById("btn-load-live"), null);
  assert.equal(card.shadowRoot.getElementById("btn-reset-live"), null);
  assert.equal(card._airTemp, 19.5);
  assert.equal(card._rh, 45);

  card.hass = {
    ...card.hass,
    states: {
      ...card.hass.states,
      "sensor.flower_temp": { state: "21.0", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.equal(card._airTemp, 21.0);

  const airInput = card.shadowRoot.getElementById("in-air-temp");
  airInput.value = "27.5";
  airInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(card._calcDirty, true);
  assert.equal(card._airTemp, 27.5);
  assert.ok(card.shadowRoot.getElementById("btn-reset-live"));

  // Incoming hass update does NOT clobber simulated value while dirty
  card.hass = {
    ...card.hass,
    states: {
      ...card.hass.states,
      "sensor.flower_temp": { state: "22.0", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.equal(card._airTemp, 27.5);

  // Clicking Reset restores live values and hides Reset button again
  card.shadowRoot.getElementById("btn-reset-live").click();
  await card.updateComplete;
  assert.equal(card._calcDirty, false);
  assert.equal(card._airTemp, 22.0);
  assert.equal(card.shadowRoot.getElementById("btn-reset-live"), null);

  // Session persistence survives element recreation
  card._calcDirty = true;
  card._ppfd = 920;
  card._persistSessionState();
  const recreated = document.createElement("kraut-control-field-guide-card");
  assert.equal(recreated._tab, "calculators");
  assert.equal(recreated._calcDirty, true);
  assert.equal(recreated._ppfd, 920);

  // Setup Advisor tab: hidden when absent, rendered with 2-axis tiers, stage, & download
  assert.equal(card.shadowRoot.getElementById("tab-setup"), null);
  card.setConfig({
    ...card._config,
    setup_advisor: [
      {
        growbox: "Flower Tent",
        setup_stage: "precision",
        status_entity_id: "sensor.flower_status",
        observed_hours: 12.5,
        warmup_hours: 72,
        warmup_complete: false,
        i18n: {
          en: {
            setup_stage_label: "Precision Autopilot",
            capabilities: [
              {
                subsystem: "light",
                label: "Grow light",
                tier: "variable",
                tier_code: "T4",
                tier_label: "Variable / Loop",
                importance: "core",
                importance_label: "★ Core",
                advisor_status: "",
                advisor_status_label: "",
                detail: "PPFD sensor",
              },
              {
                subsystem: "safety_sensors",
                label: "Safety & Sensors",
                tier: "passive",
                tier_code: "T1",
                tier_label: "Monitor only",
                importance: "core",
                importance_label: "★ Core",
                advisor_status: "bottleneck",
                advisor_status_label: "Bottleneck detected — see recommendation",
                recommendation_code: "add_leak_sensor",
                detail: "Canopy Temp & RH",
              },
              {
                subsystem: "heating",
                label: "Heating",
                tier: "none",
                tier_code: "T0",
                tier_label: "Not configured",
                importance: "situational",
                importance_label: "◐ Situational",
                advisor_status: "room_ok",
                advisor_status_label: "Not needed for your room ✓",
                detail: "",
              },
            ],
            recommendations: [
              {
                code: "add_leak_sensor",
                priority: "P0",
                title: "Floor water-leak sensor",
                reason: "Flood safety cutoff",
              },
            ],
          },
          de: {
            setup_stage_label: "Präzisions-Autopilot",
            capabilities: [
              {
                subsystem: "light",
                label: "Beleuchtung",
                tier: "variable",
                tier_code: "T4",
                tier_label: "Stufenlos / Regelkreis",
                importance: "core",
                importance_label: "★ Kern",
                advisor_status: "",
                advisor_status_label: "",
                detail: "PPFD-Sensor",
              },
              {
                subsystem: "safety_sensors",
                label: "Sicherheit & Sensoren",
                tier: "passive",
                tier_code: "T1",
                tier_label: "Nur Messung",
                importance: "core",
                importance_label: "★ Kern",
                advisor_status: "bottleneck",
                advisor_status_label: "Engpass erkannt — siehe Empfehlung",
                recommendation_code: "add_leak_sensor",
                detail: "Zelt-Temp. & rF",
              },
              {
                subsystem: "heating",
                label: "Heizung",
                tier: "none",
                tier_code: "T0",
                tier_label: "Nicht vorhanden",
                importance: "situational",
                importance_label: "◐ Bedarf",
                advisor_status: "room_ok",
                advisor_status_label: "Für deinen Raum nicht nötig ✓",
                detail: "",
              },
            ],
            recommendations: [
              {
                code: "add_leak_sensor",
                priority: "P0",
                title: "Boden-Wasserlecksensor",
                reason: "Flut-Notabschaltung",
              },
            ],
          },
        },
      },
    ],
  });
  await settle(card);
  assert.ok(card.shadowRoot.getElementById("tab-setup"));
  card.shadowRoot.getElementById("tab-setup").click();
  await card.updateComplete;
  const setupHtml = card.shadowRoot.innerHTML;
  assert.ok(setupHtml.includes("Mein Setup &amp; Hardware-Empfehlungen"));
  assert.ok(setupHtml.includes('class="tier-legend"'));
  assert.ok(setupHtml.includes("Präzisions-Autopilot"));
  assert.ok(setupHtml.includes("T4 · Stufenlos / Regelkreis"));
  assert.ok(setupHtml.includes("Für deinen Raum nicht nötig ✓"));
  assert.ok(setupHtml.includes('data-scroll-rec="rec-0-add_leak_sensor"'));
  assert.ok(setupHtml.includes('data-setup-report-format="markdown"'));
  assert.ok(setupHtml.includes("Boden-Wasserlecksensor"));

  // Targets tab metric switcher
  card.shadowRoot.querySelector('[data-lang="en"]').click();
  card.shadowRoot.getElementById("tab-targets").click();
  await settle(card);
  card.shadowRoot.querySelector('[data-chart-metric="temp"]').click();
  await card.updateComplete;
  assert.equal(card._phaseChartMetric, "temp");
  assert.ok(card.shadowRoot.innerHTML.includes("Day °C"));
  assert.ok(card.shadowRoot.innerHTML.includes("Night °C"));

  card.remove();
});

test("Field Guide card supports zero-config WebSocket hydration with initial_tab and growbox", async () => {
  window.sessionStorage?.clear?.();
  const wsCalls = [];
  const card = document.createElement("kraut-control-field-guide-card");
  document.body.appendChild(card);

  card.setConfig({
    type: "custom:kraut-control-field-guide-card",
    initial_tab: "calculators",
    growbox: "Auto Tent",
  });
  card.hass = {
    locale: { language: "en" },
    states: {},
    callWS: async (msg) => {
      wsCalls.push(msg);
      return {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: FALLBACK_PHASES,
        substrates: FALLBACK_SUBSTRATES,
        tent_contexts: [
          { entry_id: "e1", name: "Flower Tent", phase: "early_flower", genetics: "photoperiod" },
          { entry_id: "e2", name: "Auto Tent", phase: "early_veg", genetics: "autoflower" },
        ],
      };
    },
  };
  await settle(card);

  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].type, "kraut_control/field_guide_config");
  assert.equal(wsCalls[0].growbox, "Auto Tent");
  assert.equal(card._tab, "calculators");
  assert.equal(card._selectedTentIdx, 1);
  assert.equal(card._genetics, "autoflower");
  assert.ok(card.shadowRoot.querySelector('[data-chart-slot="dli"]'));
  card.remove();
});

test("Lit Phase Tip card hydrates via WS and refreshes live on growth_phase changes", async () => {
  const Card = customElements.get("kraut-control-phase-tip-card");
  assert.ok(Card);
  assert.ok(
    window.customCards?.some((c) => c.type === "kraut-control-phase-tip-card"),
  );
  assert.equal(Card.getStubConfig().type, "custom:kraut-control-phase-tip-card");

  const wsCalls = [];
  const card = document.createElement("kraut-control-phase-tip-card");
  document.body.appendChild(card);
  card.setConfig({ growbox: "Flower Tent" });

  let phaseCalls = 0;
  const mockCallWS = async (msg) => {
    wsCalls.push(msg);
    phaseCalls += 1;
    if (phaseCalls === 1) {
      return {
        found: true,
        language: "en",
        growbox: "Flower Tent",
        phase: "early_veg",
        phase_entity_id: "select.flower_tent_growth_phase",
        status_entity_id: "sensor.flower_tent_controller_status",
        heading: "Field Guide · Phase Tip",
        phase_title: "Early Veg",
        targets_label: "Targets",
        targets_summary: "24.5–25.5 °C · 60–65% RH · VPD 0.80–1.00 kPa",
        deviates_label: "Customized vs. recommendation",
        rec_short: "rec.",
        deviations: [
          {
            label: "Day temp",
            configured: "26.0–27.0 °C",
            recommended: "24.5–25.5 °C",
            source: "Offset",
          },
        ],
        tips: ["Keep leaf VPD steady in early veg."],
        substrate_tips: [
          {
            label: "Substrate",
            name: "Coco",
            vwc_band: "50–68",
            tip: "Pulse frequently.",
          },
        ],
        chapter_label: "Read full chapter: 02 — Light & Photosynthesis",
        chapter_url: "https://example.invalid/ch02.md",
      };
    }
    return {
      found: true,
      language: "en",
      growbox: "Flower Tent",
      phase: "early_flower",
      phase_entity_id: "select.flower_tent_growth_phase",
      status_entity_id: "sensor.flower_tent_controller_status",
      heading: "Field Guide · Phase Tip",
      phase_title: "Early / Mid Flower",
      targets_label: "Targets",
      targets_summary: "24–25 °C · 48–52% RH",
      deviations: [],
      tips: ["Maintain dehumidification after lights off."],
      substrate_tips: [],
      chapter_label: "Read full chapter: 05 — Nutrients",
      chapter_url: "https://example.invalid/ch05.md",
    };
  };

  card.hass = {
    locale: { language: "en" },
    states: {
      "select.flower_tent_growth_phase": { state: "early_veg", attributes: {} },
    },
    callWS: mockCallWS,
  };
  await settle(card);

  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].type, "kraut_control/phase_tip");
  assert.equal(wsCalls[0].growbox, "Flower Tent");
  assert.ok(card.shadowRoot.textContent.includes("Early Veg"));
  assert.ok(card.shadowRoot.textContent.includes("Customized vs. recommendation"));
  assert.ok(card.shadowRoot.textContent.includes("Coco"));

  // Unrelated state update does NOT re-fetch
  card.hass = {
    ...card.hass,
    states: {
      ...card.hass.states,
      "sensor.clock": { state: "12:05", attributes: {} },
    },
  };
  await settle(card);
  assert.equal(wsCalls.length, 1);

  // Switching growth_phase entity triggers automatic live refresh
  card.hass = {
    ...card.hass,
    states: {
      ...card.hass.states,
      "select.flower_tent_growth_phase": { state: "early_flower", attributes: {} },
    },
  };
  await settle(card);
  assert.equal(wsCalls.length, 2);
  assert.ok(card.shadowRoot.textContent.includes("Early / Mid Flower"));
  card.remove();
});

test("Dashboard, View, and Section Strategies dispatch kraut_control/dashboard_config properly", async () => {
  assert.ok(customElements.get("ll-strategy-dashboard-kraut-control"));
  assert.ok(customElements.get("ll-strategy-view-kraut-control"));
  assert.ok(customElements.get("ll-strategy-section-kraut-control"));

  const calls = [];
  const mockHass = {
    locale: { language: "de-DE" },
    callWS: async (msg) => {
      calls.push(msg);
      return { title: "KrautControl", type: "sections", sections: [] };
    },
  };

  const dash = await KrautControlDashboardStrategy.generate(
    { title: "My Grow" },
    mockHass,
  );
  assert.equal(dash.title, "My Grow");
  assert.deepEqual(calls[0], {
    type: "kraut_control/dashboard_config",
    language: "de-DE",
  });

  const view = await KrautControlViewStrategy.generate(
    { view: "growbox", growbox: "Flower Tent", title: "Custom Tab", icon: "mdi:leaf" },
    mockHass,
  );
  assert.equal(view.title, "Custom Tab");
  assert.equal(view.icon, "mdi:leaf");
  assert.deepEqual(calls[1], {
    type: "kraut_control/dashboard_config",
    view: "growbox",
    growbox: "Flower Tent",
    language: "de-DE",
  });

  const sec = await KrautControlSectionStrategy.generate(
    { section: "phase_tip", growbox: "Flower Tent", column_span: 2 },
    mockHass,
  );
  assert.equal(sec.column_span, 2);
  assert.deepEqual(calls[2], {
    type: "kraut_control/dashboard_config",
    section: "phase_tip",
    growbox: "Flower Tent",
    language: "de-DE",
  });
});

test("SVG chart helpers render valid accessible charts for all 4 visualizations", () => {
  for (const metric of ["vpd", "temp", "rh", "dli"]) {
    const svg = renderPhaseProfileChartSvg({
      phases: FALLBACK_PHASES,
      metric,
      lang: "de",
      sep: ",",
      activePhase: "early_flower",
      live: { vpd: 1.32, temp: 24.5, rh: 50, dli: 44 },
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
      { name: "Flower Tent A", phase: "early_flower", live: { vpd: 1.25 } },
      { name: "Flower Tent B", phase: "early_flower", live: { vpd: 1.4 } },
      { name: "Drying Tent", phase: "drying", live: { vpd: 0.9 } },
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
      { name: "Zone 1", substrate: "coco_rockwool", vwc: 54.5 },
      { name: "Zone 2", substrate: "coco_rockwool", vwc: 49.0 },
    ],
    t: deLocale.ui,
  });
  assert.ok(vwcChart.includes("<svg ") && vwcChart.includes("54,5% VWC"));
  assert.ok(vwcChart.includes("Zone 1") && vwcChart.includes("Zone 2"));
  assert.ok(vwcChart.includes("#9c27b0"));
});

test("report download helpers and Lit card build filenames, serialize formats, and trigger download", async () => {
  const fixedDate = new Date("2026-12-14T12:00:00Z");
  assert.equal(
    buildReportFilename("Blütezelt #1", "current", "markdown", fixedDate),
    "kraut-control-blutezelt-1-current-2026-12-14.md",
  );
  assert.equal(
    buildReportFilename("Veg Tent", "all", "json", fixedDate),
    "kraut-control-veg-tent-all-2026-12-14.json",
  );
  assert.equal(
    buildReportFilename("Veg Tent", "latest", "csv", fixedDate),
    "kraut-control-veg-tent-latest-2026-12-14.csv",
  );

  const mdSer = serializeExportResponse(
    { response: { content: "# Report" } },
    "markdown",
  );
  assert.equal(mdSer.content, "# Report");
  assert.equal(mdSer.ext, "md");
  const csvSer = serializeExportResponse(
    { response: { csv: "a,b\n1,2" } },
    "csv",
  );
  assert.equal(csvSer.content, "a,b\n1,2");
  const jsonSer = serializeExportResponse(
    { response: { format: "json", runs: [] } },
    "json",
  );
  assert.ok(jsonSer.content.includes('"format": "json"'));

  const wsCalls = [];
  const clicked = [];
  const origCreateObj = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origCreateEl = document.createElement.bind(document);
  URL.createObjectURL = () => "blob:mock-report";
  URL.revokeObjectURL = () => {};
  document.createElement = (tag, opts) => {
    const el = origCreateEl(tag, opts);
    if (String(tag).toLowerCase() === "a") {
      el.click = () => {
        clicked.push({ href: el.href, download: el.download });
      };
    }
    return el;
  };
  try {
    const res = await downloadGrowReport(
      {
        callWS: async (msg) => {
          wsCalls.push(msg);
          return { response: { content: "# Interim Report" } };
        },
      },
      {
        entityId: "sensor.flower_controller_status",
        growboxName: "Flower Tent",
        runSelection: "current",
        format: "markdown",
      },
    );
    assert.equal(wsCalls.length, 1);
    assert.equal(wsCalls[0].service, "export_run_data");
    assert.equal(wsCalls[0].target.entity_id, "sensor.flower_controller_status");
    assert.equal(wsCalls[0].service_data.run_selection, "current");
    assert.equal(wsCalls[0].service_data.save_to_file, false);
    assert.equal(wsCalls[0].return_response, true);
    assert.equal(clicked.length, 1);
    assert.equal(clicked[0].href, "blob:mock-report");
    assert.ok(res.filename.endsWith(".md"));
    assert.equal(res.bytes, "# Interim Report".length);

    // Lit <kraut-control-report-download-card> renders and auto-hydrates entity when omitted
    const dlCard = origCreateEl("kraut-control-report-download-card");
    document.body.appendChild(dlCard);
    dlCard.setConfig({ growbox: "Flower Tent" });
    dlCard.hass = {
      locale: { language: "de" },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/phase_tip") {
          return {
            found: true,
            growbox: "Flower Tent",
            status_entity_id: "sensor.flower_controller_status",
          };
        }
        return { response: { content: "# DE Report" } };
      },
    };
    await settle(dlCard);
    assert.ok(dlCard.shadowRoot.textContent.includes("Grow-Bericht herunterladen"));
    dlCard.shadowRoot.querySelector('[data-report-format="markdown"]').click();
    await settle(dlCard);
    assert.ok(dlCard.shadowRoot.textContent.includes("Heruntergeladen:"));
    dlCard.remove();
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevoke;
    document.createElement = origCreateEl;
  }
});
