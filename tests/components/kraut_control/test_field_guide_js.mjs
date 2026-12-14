import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderPhaseProfileChartSvg,
  renderSubstrateVwcChartSvg,
  renderVpdHeatmapSvg,
} from "../../../custom_components/kraut_control/frontend/field_guide/charts.js";
import {
  FALLBACK_PHASES,
  FALLBACK_SUBSTRATES,
} from "../../../custom_components/kraut_control/frontend/field_guide/fallbacks.js";
import {
  esc,
} from "../../../custom_components/kraut_control/frontend/field_guide/live.js";
import {
  absHumidityGm3,
  bandClass,
  calcMetrics,
  calcRoMix,
  computeCalculatorState,
  estimateRhAtTemp,
  fmtNum,
  svpKpa,
} from "../../../custom_components/kraut_control/frontend/field_guide/physics.js";
import {
  buildReportFilename,
  downloadGrowReport,
  serializeExportResponse,
} from "../../../custom_components/kraut_control/frontend/field_guide/report_download.js";
import {
  renderSymptomSvg,
  renderZoneSilhouetteSvg,
} from "../../../custom_components/kraut_control/frontend/field_guide/svgs.js";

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

test("Field Guide card renders EN/DE, handles night targets, search, and per-tent AI state", async () => {
  const defined = new Map();
  globalThis.customElements = {
    get: (name) => defined.get(name),
    define: (name, cls) => defined.set(name, cls),
  };
  globalThis.window = globalThis;

  class FakeShadowRoot {
    constructor() {
      this._html = "";
      this._listeners = new Map();
      this._app = { innerHTML: "" };
      this._searchResults = { innerHTML: "" };
      this._searchCount = { textContent: "" };
      this._calcToolbar = { innerHTML: "" };
      this._targetsWrites = 0;
      this._targetsHtml = "";
      const self = this;
      this._targetsSlot = {
        get innerHTML() {
          return self._targetsHtml;
        },
        set innerHTML(val) {
          self._targetsWrites += 1;
          self._targetsHtml = val;
        },
      };
    }
    set innerHTML(val) {
      this._html = val;
    }
    get innerHTML() {
      return this._html;
    }
    getElementById(id) {
      if (id === "app") return this._app;
      return null;
    }
    querySelector(sel) {
      if (sel === "[data-search-results]") return this._searchResults;
      if (sel === "[data-search-count]") return this._searchCount;
      if (sel === "[data-calc-toolbar]") return this._calcToolbar;
      if (sel === '[data-live-slot="targets-bar"]') return this._targetsSlot;
      return null;
    }
    querySelectorAll() {
      return [];
    }
    addEventListener(type, fn) {
      this._listeners.set(type, fn);
    }
    dispatch(type, ev) {
      const fn = this._listeners.get(type);
      if (fn) fn(ev);
    }
  }

  globalThis.HTMLElement = class {
    attachShadow() {
      this.shadowRoot = new FakeShadowRoot();
      return this.shadowRoot;
    }
  };
  globalThis.fetch = async (url) => {
    const file = url.split("/").pop().split("?")[0];
    const p = path.join(localeDir, file);
    if (!fs.existsSync(p)) return { ok: false, status: 404 };
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(fs.readFileSync(p, "utf8")),
    };
  };

  await import(
    "../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js"
  );
  const Card = defined.get("kraut-control-field-guide-card");
  assert.ok(Card);

  const card = new Card();
  assert.ok(card.shadowRoot.innerHTML.includes("<style>"));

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
    name: "Auto Tent",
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
  await new Promise((r) => setTimeout(r, 20));

  card.hass = {
    states: {
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: false } },
      "sensor.flower_temp": { state: "19.0", attributes: {} },
      "sensor.flower_rh": { state: "45", attributes: {} },
      "sensor.flower_dli": { state: "0.0", attributes: {} },
    },
    callWS: async () => ({
      response: { camera_attached: false, analysis: "Flower Tent OK" },
    }),
  };

  // Styles define .badge-soft, focus-visible, and 2x2 calc-grid
  assert.ok(card.shadowRoot.innerHTML.includes(".badge-soft"));
  assert.ok(card.shadowRoot.innerHTML.includes(":focus-visible"));
  assert.ok(card.shadowRoot.innerHTML.includes("repeat(2, minmax(0, 1fr))"));

  // Night temperature 19.0 C matches night_temp_c [18, 20] -> badge-ok (not day_temp_c!)
  // Accumulating DLI 0.0 stays neutral (badge-soft, never badge-danger), and dew-point spread
  // is computed automatically even when the optional dp_spread entity is disabled.
  card._tab = "targets";
  card._render();
  assert.ok(card._appEl.innerHTML.includes("18.0–20.0 °C"));
  assert.ok(card._appEl.innerHTML.includes("badge badge-ok"));
  assert.ok(card._appEl.innerHTML.includes('badge badge-soft">0.0 mol/m²/d'));
  assert.ok(card._appEl.innerHTML.includes("Dew-Point Spread"));

  // Unrelated hass updates must not rewrite [data-live-slot="targets-bar"] (DOM churn guard)
  const writesBefore = card.shadowRoot._targetsWrites;
  card.hass = {
    ...card._hass,
    states: {
      ...card._hass.states,
      "sensor.unrelated_clock": { state: "12:01", attributes: {} },
    },
  };
  assert.equal(card.shadowRoot._targetsWrites, writesBefore);

  // Actual tent temperature change updates the live slot once
  card.hass = {
    ...card._hass,
    states: {
      ...card._hass.states,
      "sensor.flower_temp": { state: "19.5", attributes: {} },
    },
  };
  assert.equal(card.shadowRoot._targetsWrites, writesBefore + 1);
  assert.ok(card.shadowRoot._targetsSlot.innerHTML.includes("19.5 °C"));

  // Per-tent AI state isolation + genetics sync on tent switch via delegated change event
  card._tab = "diagnostics";
  await card._runAiCheck();
  assert.ok(card._appEl.innerHTML.includes("Flower Tent OK"));
  card.shadowRoot.dispatch("change", { target: { id: "sel-tent", value: "1" } });
  assert.equal(card._genetics, "autoflower");
  assert.ok(!card._appEl.innerHTML.includes("Flower Tent OK"));

  // Incremental search updates [data-search-results] and [data-search-count] without full rebuild
  card._tab = "chapters";
  card._handbookMode = "glossary";
  card._render();
  assert.ok(card._appEl.innerHTML.includes('class="badge badge-soft"'));
  card.shadowRoot.dispatch("input", { target: { id: "in-search", value: "Botrytis" } });
  assert.ok(card.shadowRoot._searchResults.innerHTML.includes("Botrytis"));
  assert.ok(card.shadowRoot._searchCount.textContent.includes("/ 54"));

  // Browser user locale (hass.locale.language) overrides server fallback until manual switch
  card.hass = {
    ...card._hass,
    locale: { language: "de-DE" },
  };
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(card._lang, "de");
  assert.ok(card._appEl.innerHTML.includes("Kraut-Praxis-Guide"));

  // Delegated language switch back to EN sets manual flag and preserves focus
  let focusedSelector = null;
  const origQuerySelector = card.shadowRoot.querySelector.bind(card.shadowRoot);
  card.shadowRoot.querySelector = (sel) => {
    if (sel.startsWith("[data-lang=")) {
      return { focus: () => { focusedSelector = sel; } };
    }
    return origQuerySelector(sel);
  };
  card.shadowRoot.dispatch("click", {
    target: {
      closest: () => ({
        getAttribute: (attr) => (attr === "data-lang" ? "en" : null),
      }),
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(card._lang, "en");
  assert.equal(focusedSelector, '[data-lang="en"]');
  assert.ok(card._appEl.innerHTML.includes("Kraut Field Guide"));

  // Delegated language switch loads DE catalog cleanly
  card.shadowRoot.dispatch("click", {
    target: {
      closest: () => ({
        getAttribute: (attr) => (attr === "data-lang" ? "de" : null),
      }),
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(card._appEl.innerHTML.includes("Kraut-Praxis-Guide"));
  assert.ok(card._appEl.innerHTML.includes('aria-label="Sprache"'));
  assert.ok(card._appEl.innerHTML.includes('role="tabpanel"'));
  assert.ok(card._appEl.innerHTML.includes('aria-controls="panel-chapters"'));

  // Calculators auto-load & auto-sync live tent values with NO manual load button;
  // moving a slider enables simulation mode (_calcDirty=true) and reveals the Reset button.
  card._tab = "calculators";
  card._selectedTentIdx = 0;
  card._calcDirty = false;
  card._render();
  assert.ok(!card._appEl.innerHTML.includes('id="btn-load-live"'));
  assert.ok(!card._appEl.innerHTML.includes('id="btn-reset-live"'));
  assert.equal(card._airTemp, 19.5);
  assert.equal(card._rh, 45);
  // Incoming live hass update tracks sliders while not dirty
  card.hass = {
    ...card._hass,
    states: {
      ...card._hass.states,
      "sensor.flower_temp": { state: "21.0", attributes: {} },
    },
  };
  assert.equal(card._airTemp, 21.0);
  // Manual slider input switches to simulation mode and reveals Reset button
  card.shadowRoot.dispatch("input", { target: { id: "in-air-temp", value: "27.5" } });
  assert.equal(card._calcDirty, true);
  assert.equal(card._airTemp, 27.5);
  assert.ok(card.shadowRoot._calcToolbar.innerHTML.includes('id="btn-reset-live"'));
  // Subsequent hass updates do NOT clobber simulated slider values
  card.hass = {
    ...card._hass,
    states: {
      ...card._hass.states,
      "sensor.flower_temp": { state: "22.0", attributes: {} },
    },
  };
  assert.equal(card._airTemp, 27.5);
  // Clicking Reset restores live values and hides the Reset button again
  card.shadowRoot.dispatch("click", {
    target: {
      closest: () => ({ id: "btn-reset-live", getAttribute: () => null }),
    },
  });
  assert.equal(card._calcDirty, false);
  assert.equal(card._airTemp, 22.0);
  assert.ok(!card._appEl.innerHTML.includes('id="btn-reset-live"'));

  // Verify sessionStorage persistence survives full element recreation (e.g. Lovelace reload)
  const fakeStore = new Map();
  globalThis.window.sessionStorage = {
    getItem: (k) => (fakeStore.has(k) ? fakeStore.get(k) : null),
    setItem: (k, v) => fakeStore.set(k, String(v)),
  };
  card._tab = "calculators";
  card._selectedTentIdx = 0;
  card._calcDirty = true;
  card._ppfd = 920;
  card._persistSessionState();
  const recreated = new Card();
  assert.equal(recreated._tab, "calculators");
  assert.equal(recreated._calcDirty, true);
  assert.equal(recreated._ppfd, 920);
  assert.equal(recreated._aiState(tentA).result?.analysis, "Flower Tent OK");
  delete globalThis.window.sessionStorage;

  // Setup Advisor tab: hidden when setup_advisor is absent, rendered with 2-axis tiers, stage, & download
  assert.ok(!card._appEl.innerHTML.includes('id="tab-setup"'));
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
              { code: "add_leak_sensor", priority: "P0", title: "Floor water-leak sensor", reason: "Flood safety cutoff" },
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
              { code: "add_leak_sensor", priority: "P0", title: "Boden-Wasserlecksensor", reason: "Flut-Notabschaltung" },
            ],
          },
        },
      },
    ],
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(card._appEl.innerHTML.includes('id="tab-setup"'));
  assert.ok(
    card._appEl.innerHTML.indexOf('id="tab-setup"') <
      card._appEl.innerHTML.indexOf('id="tab-chapters"'),
    "Handbook pill should appear last, after My Setup",
  );
  card._tab = "setup";
  card._lang = "de";
  card._render();
  assert.ok(card._appEl.innerHTML.includes("Mein Setup &amp; Hardware-Empfehlungen"));
  assert.ok(card._appEl.innerHTML.includes("class=\"tier-legend\""));
  assert.ok(card._appEl.innerHTML.includes("Präzisions-Autopilot"));
  assert.ok(card._appEl.innerHTML.includes("★ Kern"));
  assert.ok(card._appEl.innerHTML.includes("T4 · Stufenlos / Regelkreis"));
  assert.ok(card._appEl.innerHTML.includes("Für deinen Raum nicht nötig ✓"));
  assert.ok(card._appEl.innerHTML.includes('data-scroll-rec="rec-0-add_leak_sensor"'));
  assert.ok(card._appEl.innerHTML.includes('data-setup-report-format="markdown"'));
  assert.ok(card._appEl.innerHTML.includes('class="table-wrap"'));
  assert.ok(card._appEl.innerHTML.includes("badge-ok"));
  assert.ok(card._appEl.innerHTML.includes("badge-danger"));
  assert.ok(card._appEl.innerHTML.includes("Boden-Wasserlecksensor"));
  assert.ok(card._appEl.innerHTML.includes("Markenneutrale Hardware-Rezepte"));
  card._lang = "en";
  card._render();
  assert.ok(card._appEl.innerHTML.includes("My Setup &amp; Hardware Advisor"));
  assert.ok(card._appEl.innerHTML.includes("Precision Autopilot"));
  assert.ok(card._appEl.innerHTML.includes("Not needed for your room ✓"));
  assert.ok(card._appEl.innerHTML.includes("Floor water-leak sensor"));
  assert.ok(card._appEl.innerHTML.includes("Brand-neutral Hardware Recipes"));

  // Targets tab charts: phase progression + metric switcher + substrate VWC corridors
  card._tab = "targets";
  card._render();
  assert.ok(card._appEl.innerHTML.includes('data-chart-metric="vpd"'));
  assert.ok(card._appEl.innerHTML.includes('class="guide-svg-chart"'));
  assert.ok(card._appEl.innerHTML.includes("Substrate VWC Corridors"));
  card.shadowRoot.dispatch("click", {
    target: {
      closest: () => ({
        getAttribute: (attr) => (attr === "data-chart-metric" ? "temp" : null),
      }),
    },
  });
  assert.equal(card._phaseChartMetric, "temp");
  assert.ok(card._appEl.innerHTML.includes("Day °C"));
  assert.ok(card._appEl.innerHTML.includes("Night °C"));

  // Calculators tab charts: DLI band, VPD heatmap, Night-Spike & g/m³
  card._tab = "calculators";
  card._render();
  assert.ok(card._appEl.innerHTML.includes('data-chart-slot="dli"'));
  assert.ok(card._appEl.innerHTML.includes('data-chart-slot="vpd"'));
  assert.ok(card._appEl.innerHTML.includes('data-chart-slot="night"'));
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

  // Multi-tent phase progression chart plots color-coded named points in legend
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

test("report download helpers build filenames, serialize formats, and trigger browser download", async () => {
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

  const mdSer = serializeExportResponse({ response: { content: "# Report" } }, "markdown");
  assert.equal(mdSer.content, "# Report");
  assert.equal(mdSer.ext, "md");
  const csvSer = serializeExportResponse({ response: { csv: "a,b\n1,2" } }, "csv");
  assert.equal(csvSer.content, "a,b\n1,2");
  const jsonSer = serializeExportResponse({ response: { format: "json", runs: [] } }, "json");
  assert.ok(jsonSer.content.includes('"format": "json"'));

  const wsCalls = [];
  const clicked = [];
  const origCreateObj = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origDoc = globalThis.document;
  URL.createObjectURL = () => "blob:mock-report";
  URL.revokeObjectURL = () => {};
  globalThis.document = {
    body: { appendChild: () => {} },
    createElement: () => ({
      style: {},
      click() {
        clicked.push({ href: this.href, download: this.download });
      },
      remove() {},
    }),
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
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevoke;
    globalThis.document = origDoc;
  }
});
