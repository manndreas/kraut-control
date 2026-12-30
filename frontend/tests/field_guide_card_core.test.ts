/**
 * KrautControl Field Guide card core shell, hydration, locale, keyboard, and lazy-chunk tests.
 */

import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import { FieldGuideHydrationController } from "../src/cards/field_guide/hydration_controller.ts";
import { requestFieldGuideDeepLink } from "../src/shared/nav_handoff.ts";
import type {
  FieldGuideConfig,
  HomeAssistant,
  SetupAdvisorReport,
  TentContext,
} from "../src/types.ts";
import {
  KrautControlFieldGuideCard,
  mustEl,
  waitForTabReady,
} from "./_field_guide_test_helpers.ts";
import { createMockHass, mountCard, settle, waitFor } from "./dom_helper.ts";

const ORIG_TAB_LOADERS = KrautControlFieldGuideCard._tabLoaders;

afterEach(() => {
  KrautControlFieldGuideCard._tabLoaders = ORIG_TAB_LOADERS;
  KrautControlFieldGuideCard._resetTabModuleCache();
});

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fetchUrlOf(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function mustHass(card: KrautControlFieldGuideCard): HomeAssistant {
  assert.ok(card.hass, "Expected card.hass to be assigned");
  return card.hass;
}

function withUpdatedStates(
  hass: HomeAssistant,
  patch: NonNullable<HomeAssistant["states"]>,
): HomeAssistant {
  return {
    ...hass,
    states: {
      ...hass.states,
      ...patch,
    },
  };
}

function makeStatelessHass(user: HomeAssistant["user"]): HomeAssistant {
  const { hass } = createMockHass({ user });
  const { states: _omitted, ...withoutStates } = hass;
  return withoutStates;
}

function withoutCallWs(hass: HomeAssistant): HomeAssistant {
  const copy: HomeAssistant = { ...hass };
  Reflect.deleteProperty(copy, "callWS");
  return copy;
}

function createCoreFieldGuideFixture(flowerTemp = "19.0"): {
  baseConfig: FieldGuideConfig;
  baseHass: HomeAssistant;
} {
  const tentA: TentContext = {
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
  const tentB: TentContext = {
    entry_id: "tent_b",
    name: "Auto <Tent>",
    phase: "early_veg",
    genetics: "autoflower",
    is_lights_on: true,
    ai_task_entity: "ai_task.local",
    targets: { day_temp_c: [24, 26], night_temp_c: [21, 22], rh_pct: [60, 68] },
    entities: { status: "sensor.auto_status" },
  };
  const baseConfig: FieldGuideConfig = {
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    tent_contexts: [tentA, tentB],
  };
  const { hass: baseHass } = createMockHass({
    language: undefined,
    states: {
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: false } },
      "sensor.flower_temp": { state: flowerTemp, attributes: {} },
      "sensor.flower_rh": { state: "45", attributes: {} },
      "sensor.flower_dli": { state: "0.0", attributes: {} },
    },
    payload: {
      response: {
        camera_attached: false,
        analysis: "Flower Tent <script>OK</script>",
      },
    },
  });
  return { baseConfig, baseHass };
}

function makeCoreSetupAdvisorReport(): SetupAdvisorReport {
  return {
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
            importance_label: "Core",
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
            importance_label: "Situational",
            advisor_status: "room_ok",
            advisor_status_label: "Not needed for your room",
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
            importance_label: "Kern",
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
            importance_label: "Kern",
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
            importance_label: "Bedarf",
            advisor_status: "room_ok",
            advisor_status_label: "Für deinen Raum nicht nötig",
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
  };
}

describe("Lit Field Guide card core rendering, calculator sync, and Setup Advisor", () => {
  test("renders EN/DE locales, guards DOM churn, isolates per-tent AI XSS, and syncs genetics", async () => {
    const { baseConfig, baseHass } = createCoreFieldGuideFixture("19.0");
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: baseConfig,
      hass: baseHass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "diagnostics" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Lights off: 19.0 C matches night_temp_c [18, 20], rendered inline (no .live-box)
    mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
    await waitForTabReady(card, { tab: "targets" });
    assert.equal(root.querySelector(".live-box"), null);
    assert.ok(root.querySelector("tr.row-active .live-inline.badge-ok"));
    assert.ok(root.innerHTML.includes("18.0–20.0 °C"));
    assert.ok(root.innerHTML.includes("0.0 mol/m²/d"));
    assert.ok(root.innerHTML.includes("Dew-point spread"));
    assert.ok(root.querySelector('[data-live-slot="targets-extra"]'));

    // Unrelated hass updates must not trigger a Lit update (DOM churn guard)
    const updateSpy = vi.spyOn(card, "requestUpdate");
    card.hass = withUpdatedStates(baseHass, {
      "sensor.unrelated_clock": { state: "12:01", attributes: {} },
    });
    await card.updateComplete;
    assert.equal(updateSpy.mock.calls.length, 0);

    card.hass = withUpdatedStates(baseHass, {
      "sensor.flower_temp": { state: "19.5", attributes: {} },
    });
    await card.updateComplete;
    assert.ok(updateSpy.mock.calls.length >= 1);
    assert.ok(root.innerHTML.includes("19.5 °C"));
    updateSpy.mockRestore();

    // Per-tent AI state isolation and Lit XSS escaping in standalone AI Check tab
    mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
    await waitForTabReady(card, { tab: "diagnostics" });
    assert.equal(root.querySelector(".ai-panel"), null);
    mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
    await waitForTabReady(card, { tab: "ai_check" });
    await card._runAiCheck();
    await card.updateComplete;
    const aiMd = mustEl<HTMLElement>(root.querySelector(".ai-md"), ".ai-md");
    assert.equal(aiMd.textContent?.trim(), "Flower Tent <script>OK</script>");
    assert.equal(root.querySelector("script"), null);

    const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    tentSel.value = "1";
    tentSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(root.querySelector(".ai-md"), null);

    // Autoflower genetics synced from tentB
    mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
    await waitForTabReady(card, { tab: "targets" });
    assert.equal(
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-genetics="autoflower"]'),
        "autoflower button",
      ).getAttribute("aria-pressed"),
      "true",
    );

    mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
    await waitForTabReady(card, { tab: "chapters" });
    mustEl<HTMLButtonElement>(root.querySelector('[data-hbmode="glossary"]'), "glossary").click();
    await card.updateComplete;
    const searchInput = mustEl<HTMLInputElement>(root.getElementById("in-search"), "#in-search");
    searchInput.value = "Botrytis";
    searchInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.ok(
      mustEl(root.querySelector("[data-search-results]"), "search results").textContent?.includes(
        "Botrytis",
      ),
    );
    assert.ok(
      mustEl(root.querySelector("[data-search-count]"), "search count").textContent?.includes(
        "/ 103",
      ),
    );

    // hass.locale auto-detection follows HA's live language with no manual switcher
    assert.equal(root.querySelector(".lang-switch"), null);
    assert.equal(root.querySelector(".subtitle"), null);
    card.hass = { ...mustHass(card), locale: { language: "de-DE" } };
    await waitFor(() => root.querySelector("ha-card")?.getAttribute("lang") === "de", card);
    assert.ok(root.textContent?.includes("Kraut-Guide"));

    card.hass = { ...mustHass(card), locale: { language: "en-US" } };
    await waitFor(() => root.querySelector("ha-card")?.getAttribute("lang") === "en", card);
    assert.ok(root.textContent?.includes("Kraut Field Guide"));

    card.hass = { ...mustHass(card), locale: { language: "de-DE" } };
    await waitFor(() => root.querySelector("ha-card")?.getAttribute("lang") === "de", card);
    assert.ok(root.textContent?.includes("Kraut-Guide"));
    assert.ok(root.innerHTML.includes('role="tabpanel"'));
    assert.ok(root.innerHTML.includes('aria-controls="panel-chapters"'));

    // Session persistence restores per-tent AI conversation & handbook search across remounts
    const recreated = await mountCard(KrautControlFieldGuideCard, {
      config: baseConfig,
      hass: mustHass(card),
      settle: false,
    });
    await waitForTabReady(recreated, { tab: "chapters" });
    const recRoot = mustEl<ShadowRoot>(recreated.shadowRoot, "recreated shadowRoot");
    mustEl<HTMLButtonElement>(
      recRoot.getElementById("tab-ai_check"),
      "recreated #tab-ai_check",
    ).click();
    await waitForTabReady(recreated, { tab: "ai_check" });
    const recTentSel = mustEl<HTMLSelectElement>(
      recRoot.getElementById("sel-tent"),
      "recreated #sel-tent",
    );
    recTentSel.value = "0";
    recTentSel.dispatchEvent(new Event("change"));
    await recreated.updateComplete;
    assert.equal(
      mustEl<HTMLElement>(recRoot.querySelector(".ai-md"), "recreated .ai-md").textContent?.trim(),
      "Flower Tent <script>OK</script>",
    );
  });

  test("auto-syncs live calculators, locks dirty simulations until reset, and persists session state", async () => {
    const { baseConfig, baseHass } = createCoreFieldGuideFixture("19.5");
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: baseConfig,
      hass: { ...baseHass, locale: { language: "de-DE" } },
      settle: false,
    });
    await waitForTabReady(card, { tab: "diagnostics" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Calculators auto-sync live tent values; manual edits mark dirty and show Reset
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
    await waitForTabReady(card, { tab: "calculators" });
    assert.equal(root.getElementById("btn-load-live"), null);
    assert.equal(root.getElementById("btn-reset-live"), null);
    assert.ok(root.querySelector('[data-calc-panel="dli"]'));
    assert.equal(root.querySelector('[data-calc-panel="vpd"]'), null);

    mustEl<HTMLButtonElement>(root.querySelector('[data-calc="vpd"]'), "calc vpd pill").click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-calc-panel="vpd"]'));
    assert.equal(root.querySelector('[data-calc-panel="dli"]'), null);
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
      "19.5",
    );
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-rh"), "#in-rh").value, "45");

    card.hass = withUpdatedStates(mustHass(card), {
      "sensor.flower_temp": { state: "21.0", attributes: {} },
    });
    await card.updateComplete;
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
      "21",
    );

    const airInput = mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp");
    airInput.value = "27.5";
    airInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(airInput.value, "27.5");
    assert.ok(root.getElementById("btn-reset-live"));

    // Incoming hass update does NOT clobber simulated value while dirty
    card.hass = withUpdatedStates(mustHass(card), {
      "sensor.flower_temp": { state: "22.0", attributes: {} },
    });
    await card.updateComplete;
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
      "27.5",
    );

    mustEl<HTMLButtonElement>(root.getElementById("btn-reset-live"), "#btn-reset-live").click();
    await card.updateComplete;
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
      "22",
    );
    assert.equal(root.getElementById("btn-reset-live"), null);

    // Session persistence survives element recreation (including active calcKind)
    mustEl<HTMLButtonElement>(root.querySelector('[data-calc="dli"]'), "calc dli pill").click();
    await card.updateComplete;
    const ppfdInput = mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd");
    ppfdInput.value = "920";
    ppfdInput.dispatchEvent(new Event("input"));
    await card.updateComplete;

    const recreated = await mountCard(KrautControlFieldGuideCard, {
      config: baseConfig,
      settle: false,
    });
    await waitForTabReady(recreated, { tab: "calculators" });
    assert.equal(
      mustEl<HTMLInputElement>(
        recreated.shadowRoot?.getElementById("in-ppfd"),
        "recreated #in-ppfd",
      ).value,
      "920",
    );
  });

  test("hides Setup Advisor when absent, renders localized 2-axis tiers when configured, and switches Targets temp metric", async () => {
    const { baseConfig, baseHass } = createCoreFieldGuideFixture("19.0");
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: baseConfig,
      hass: { ...baseHass, locale: { language: "de-DE" } },
      settle: false,
    });
    await waitForTabReady(card, { tab: "diagnostics" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Setup Advisor tab: hidden when absent, rendered with 2-axis tiers and stage
    assert.equal(root.getElementById("tab-setup"), null);
    card.setConfig({
      ...baseConfig,
      setup_advisor: [makeCoreSetupAdvisorReport()],
    });
    await card.updateComplete;
    mustEl<HTMLButtonElement>(root.getElementById("tab-setup"), "#tab-setup").click();
    await waitForTabReady(card, { tab: "setup" });
    const setupHtml = root.innerHTML;
    assert.ok(setupHtml.includes("Flower Tent"));
    assert.ok(setupHtml.includes('class="tier-legend"'));
    assert.ok(setupHtml.includes("Präzisions-Autopilot"));
    assert.ok(setupHtml.includes("T4 · Stufenlos / Regelkreis"));
    assert.ok(setupHtml.includes("badge-tier-4"));
    assert.ok(setupHtml.includes("badge-tier-1"));
    assert.ok(setupHtml.includes("badge-tier-0"));
    assert.ok(setupHtml.includes('data-imp-icon="core"'));
    assert.ok(setupHtml.includes('data-imp-icon="situational"'));
    assert.ok(!setupHtml.includes("★ Kern"));
    assert.ok(setupHtml.includes("Für deinen Raum nicht nötig"));
    assert.ok(!setupHtml.includes("✓"));
    assert.ok(!setupHtml.includes("↓"));
    assert.ok(!setupHtml.includes("↗"));
    assert.ok(setupHtml.includes('data-scroll-rec="rec-0-add_leak_sensor"'));
    assert.ok(root.querySelector('.setup-warmup-box [role="progressbar"]'));
    // Duplicate report download bar removed from My Setup
    assert.equal(root.querySelector(".setup-download-bar"), null);
    assert.ok(setupHtml.includes("Boden-Wasserlecksensor"));

    card.hass = { ...mustHass(card), locale: { language: "en" } };
    mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
    await waitForTabReady(card, { tab: "targets" });
    await waitFor(() => root.querySelector("ha-card")?.getAttribute("lang") === "en", card);
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-chart-metric="temp"]'),
      "metric temp",
    ).click();
    await card.updateComplete;
    assert.ok(root.innerHTML.includes("Day °C"));
    assert.ok(root.innerHTML.includes("Night °C"));
  });
});

describe("Field Guide WebSocket hydration, locale loading, and error recovery", () => {
  test("supports zero-config WebSocket hydration with initial_tab and growbox", async () => {
    const { hass, wsCalls } = createMockHass({
      language: "en",
      payload: {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          { entry_id: "e1", name: "Flower Tent", phase: "early_flower", genetics: "photoperiod" },
          { entry_id: "e2", name: "Auto Tent", phase: "early_veg", genetics: "autoflower" },
        ],
      },
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        type: "custom:kraut-control-field-guide-card",
        initial_tab: "calculators",
        growbox: "Auto Tent",
      },
      hass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "calculators" });

    assert.equal(wsCalls.length, 1);
    assert.equal(wsCalls[0].type, "kraut_control/field_guide_config");
    assert.equal(wsCalls[0].growbox, "Auto Tent");
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.equal(
      mustEl<HTMLButtonElement>(
        root.getElementById("tab-calculators"),
        "#tab-calculators",
      ).getAttribute("aria-selected"),
      "true",
    );
    assert.equal(
      mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent").value,
      "1",
    );
    assert.ok(root.querySelector('[data-chart-slot="dli"]'));
  });

  test("stops locale fetch loop on 404 and allows explicit retry", async () => {
    let fetchCount = 0;
    vi.stubGlobal("fetch", async (): Promise<Response> => {
      fetchCount += 1;
      return new Response(null, { status: 404, statusText: "Not Found" });
    });

    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "en",
        locale_base_url: "/kraut_control_missing_locale_test",
        tent_contexts: [],
        phases: [],
      },
      settle: false,
    });
    await waitFor(() => Boolean(card.shadowRoot?.querySelector('[role="alert"]')), card);
    // Must stop after 1 failed attempt instead of infinite render->fetch loop
    assert.equal(fetchCount, 1);
    const alertEl = mustEl<HTMLElement>(
      card.shadowRoot?.querySelector('[role="alert"]'),
      "locale error alert",
    );
    assert.ok(alertEl.textContent?.includes("HTTP 404"));

    const retryBtn = mustEl<HTMLButtonElement>(alertEl.querySelector("button"), "retry button");
    retryBtn.click();
    await waitFor(() => fetchCount === 2, card);
    await settle(card);
    assert.equal(fetchCount, 2);
  });

  test("falls back from non-EN locale 404 to EN locale and updates ha-card lang", async () => {
    const baseFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = fetchUrlOf(input);
        fetchedUrls.push(url);
        if (url.endsWith("/es.json")) {
          return new Response(null, { status: 404, statusText: "Not Found" });
        }
        if (url.includes("/locale_fallback_test/en.json")) {
          return baseFetch("/kraut_control_static/field_guide_locale/en.json", init);
        }
        return baseFetch(input, init);
      },
    );

    const fbCard = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "es",
        available_locales: ["es", "en"],
        locale_base_url: "/locale_fallback_test",
        phases: [...FALLBACK_PHASES],
        tent_contexts: [],
      },
      settle: false,
    });
    await waitForTabReady(fbCard, { tab: "diagnostics" });
    const root = mustEl<ShadowRoot>(fbCard.shadowRoot, "shadowRoot");
    assert.ok(fetchedUrls.some((u) => u.endsWith("/es.json")));
    assert.ok(fetchedUrls.some((u) => u.endsWith("/en.json")));
    assert.equal(
      mustEl<HTMLElement>(root.querySelector("ha-card"), "ha-card").getAttribute("lang"),
      "en",
    );
    assert.ok(root.textContent?.includes("Kraut Field Guide"));
  });

  test("guards WS hydration superseding, stale resolve/reject races, offline fallback, and missing callWS", async () => {
    const hydCard = await mountCard(KrautControlFieldGuideCard, { settle: false });

    const pendingRequests: Array<Deferred<FieldGuideConfig>> = [];
    const { hass } = createMockHass({
      language: "en",
      callWS: async (): Promise<FieldGuideConfig> => {
        const deferred = makeDeferred<FieldGuideConfig>();
        pendingRequests.push(deferred);
        return deferred.promise;
      },
    });

    // Setting hass on unhydrated card starts hydration #1
    hydCard.hass = hass;
    assert.equal(pendingRequests.length, 1);

    // Zero-config setConfig supersedes #1 -> starts hydration #2
    hydCard.setConfig({ type: "custom:kraut-control-field-guide-card", growbox: "Box B" });
    assert.equal(pendingRequests.length, 2);

    // Resolving stale #1 must be ignored
    pendingRequests[0].resolve({
      language: "en",
      tent_contexts: [{ entry_id: "stale", name: "Stale Tent", phase: "early_veg" }],
    });
    await settle(hydCard);

    // Next setConfig supersedes #2 -> starts hydration #3
    hydCard.setConfig({ type: "custom:kraut-control-field-guide-card", growbox: "Box C" });
    assert.equal(pendingRequests.length, 3);

    // Rejecting stale #2 must be ignored
    pendingRequests[1].reject(new Error("stale failure"));
    await settle(hydCard);

    // Rejecting current #3 falls back cleanly to built-in FALLBACK_PHASES
    pendingRequests[2].reject(new Error("ws offline"));
    await waitForTabReady(hydCard, { tab: "diagnostics" });
    const root = mustEl<ShadowRoot>(hydCard.shadowRoot, "shadowRoot");
    assert.ok(root.textContent?.includes("Kraut Field Guide"));
    assert.ok(!root.textContent?.includes("Stale Tent"));

    // Calling setConfig with hass missing callWS does not crash
    hydCard.hass = withoutCallWs(hass);
    hydCard.setConfig({ type: "custom:kraut-control-field-guide-card" });
    await waitForTabReady(hydCard, { tab: "diagnostics" });
  });

  test("handles disconnect cleanup, reconnect recovery, clamped sessionStorage, offline auto PPFD, and A11y", async () => {
    // Seed corrupt/out-of-bounds session state before mounting
    window.sessionStorage.setItem(
      "kraut_control_field_guide_state_v1:retry_box",
      JSON.stringify({
        tab: "calculators",
        calcKind: "dli",
        dliMode: "dli_to_ppfd",
        calcDirty: true,
        _hours: 0,
        _rh: -50,
        _mixLiters: -10,
        aiStateByTent: {
          retry_entry: {
            focus: "check",
            result: "corrupt-non-object",
            error: null,
            selectedSections: ["live_climate"],
          },
        },
      }),
    );

    let wsAttempt = 0;
    const inflightSecond = makeDeferred<FieldGuideConfig>();
    const { hass } = createMockHass({
      language: "en",
      callWS: async (): Promise<FieldGuideConfig> => {
        wsAttempt += 1;
        if (wsAttempt === 1) {
          throw new Error("temporary ws failure");
        }
        if (wsAttempt === 2) {
          return inflightSecond.promise;
        }
        return {
          language: "en",
          autoflower_hours_on: 20,
          tent_contexts: [
            {
              entry_id: "retry_entry",
              name: "Retry Box",
              phase: "early_flower",
              genetics: "autoflower",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.retry_status" },
            },
          ],
        };
      },
    });

    const card: KrautControlFieldGuideCard = await mountCard(KrautControlFieldGuideCard, {
      config: {
        type: "custom:kraut-control-field-guide-card",
        growbox: "retry_box",
        locale_base_url: "/kraut_control_static/field_guide_locale",
      },
      hass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "calculators" });
    assert.equal(wsAttempt, 1);

    // Additional hass ticks do not spam retries until reconnect
    card.hass = withUpdatedStates(mustHass(card), { "sensor.other": { state: "1" } });
    await settle(card);
    assert.equal(wsAttempt, 1);

    // Disconnect & reconnect retries hydration attempt #2, then disconnect cancels in-flight #2
    card.remove();
    document.body.appendChild(card);
    assert.equal(wsAttempt, 2);
    card.remove();
    inflightSecond.resolve({
      language: "en",
      tent_contexts: [{ entry_id: "ignored", name: "Should Be Ignored" }],
    });
    await settle();

    // Reconnect triggers #3 and hydrates cleanly
    document.body.appendChild(card);
    await waitForTabReady(card, { tab: "calculators" });
    assert.equal(wsAttempt, 3);

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.ok(!root.textContent?.includes("Should Be Ignored"));
    // Corrupt _hours: 0 was clamped to 6 -> no Infinity in calculator output
    assert.ok(!root.textContent?.includes("Infinity"));
    assert.equal(root.getElementById("out-hours")?.textContent?.trim(), "6 h");

    const tablist = mustEl<HTMLElement>(root.querySelector('[role="tablist"]'), "tablist");
    assert.ok((tablist.getAttribute("aria-label") || "").length > 0);

    // Offline FALLBACK_PHASES at autoflower_hours_on=20: 40..50 DLI @ 20h -> 556..694 PPFD
    mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
    await waitForTabReady(card, { tab: "targets" });
    assert.ok(root.textContent?.includes("20/4"));
    assert.ok(root.textContent?.includes("556–694"), "Expected 20h auto PPFD fallback 556–694");

    // AI Check tab: Escape closes open inline #ai-sources-drawer and corrupt session result was discarded
    mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
    await waitForTabReady(card, { tab: "ai_check" });
    assert.equal(root.querySelector(".ai-md"), null);
    const sourcesToggle = mustEl<HTMLButtonElement>(
      root.getElementById("btn-ai-sources"),
      "btn-ai-sources",
    );
    sourcesToggle.click();
    await card.updateComplete;
    const drawer = mustEl<HTMLElement>(
      root.getElementById("ai-sources-drawer"),
      "ai-sources-drawer",
    );
    drawer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await card.updateComplete;
    assert.equal(root.getElementById("ai-sources-drawer"), null);
    assert.equal(sourcesToggle.getAttribute("aria-expanded"), "false");

    const firstChip = mustEl<HTMLButtonElement>(root.querySelector(".ai-chip"), ".ai-chip");
    assert.equal(firstChip.getAttribute("aria-pressed"), "false");

    // Setting hass = null cleans up without throwing
    card.hass = null;
    assert.equal(card.hass, null);
  });
});

describe("Field Guide keyboard navigation, session restore, and scope transitions", () => {
  test("sanitizes sessionStorage and docs_base_url, supports roving tab keys, and resets/restores on growbox scope change", async () => {
    // 1. Malformed sessionStorage JSON & non-object JSON are ignored safely
    window.sessionStorage.setItem("kraut_control_field_guide_state_v1", "{bad-json");
    assert.equal(new KrautControlFieldGuideCard().getCardSize(), 7);

    window.sessionStorage.setItem("kraut_control_field_guide_state_v1", "null");
    assert.equal(new KrautControlFieldGuideCard().getCardSize(), 7);

    // 2. Session restore with stale indices, partial calc fields, and per-tent AI errors
    window.sessionStorage.setItem(
      "kraut_control_field_guide_state_v1",
      JSON.stringify({
        tab: "setup",
        calcKind: "vpd",
        handbookMode: "glossary",
        glossaryCategoryIdx: 2,
        selectedTentIdx: 99,
        zoneId: "unknown_zone",
        symptomId: "unknown_symptom",
        search: "VPD",
        genetics: "autoflower",
        geneticsManual: true,
        dliMode: "dli_to_ppfd",
        phaseChartMetric: "rh",
        calcDirty: true,
        _ppfd: "bad",
        _airTemp: 26,
        aiStateByTent: {
          k1: { focus: 123, result: null, error: "prev err", selectedSections: ["hardware", 99] },
          k2: "ignored",
        },
      }),
    );

    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "en",
        docs_base_url: "javascript:evil()",
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          {
            entry_id: "k1",
            name: "Tent One",
            phase: "early_veg",
            ai_task_entity: "ai_task.local",
            entities: { status: "sensor.t1_status" },
          },
          {
            entry_id: "k2",
            name: "Tent Two",
            phase: "early_flower",
            entities: { status: "sensor.t2_status" },
          },
        ],
      },
      settle: false,
    });
    // Setting hass to null exercises _computeLiveSignature(null)
    card.hass = null;
    await waitForTabReady(card, { tab: "diagnostics" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    // Restored "setup" tab is unavailable without setup_advisor -> falls back to "diagnostics"
    assert.equal(
      mustEl<HTMLButtonElement>(
        root.getElementById("tab-diagnostics"),
        "#tab-diagnostics",
      ).getAttribute("aria-selected"),
      "true",
    );
    // Stale selectedTentIdx (99) was clamped to 0, and diagnostics chapter link routes to in-app Handbook
    assert.equal(
      mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent").value,
      "0",
    );
    const chapterBtn = mustEl<HTMLButtonElement>(
      root.querySelector(".diag-result-footer button.diag-chapter-link[data-open-chapter]"),
      "in-app chapter link button",
    );
    assert.ok(chapterBtn.getAttribute("data-open-chapter"));

    // Verify docs_base_url sanitization to GitHub default by navigating to Handbook and back
    chapterBtn.click();
    await waitForTabReady(card, { tab: "chapters" });
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").getAttribute(
        "aria-selected",
      ),
      "true",
    );
    const handbookLink = mustEl<HTMLAnchorElement>(
      root.querySelector(".chapter-row a.chapter-link"),
      "handbook external chapter link",
    );
    assert.ok(handbookLink.href.startsWith("https://github.com/"));
    mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
    await waitForTabReady(card, { tab: "diagnostics" });

    // Invalid tent select value is ignored
    const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    Object.defineProperty(tentSel, "value", { value: "-1", configurable: true, writable: true });
    tentSel.dispatchEvent(new Event("change"));
    Reflect.deleteProperty(tentSel, "value");
    await card.updateComplete;
    assert.equal(tentSel.value, "0");

    // Keyboard navigation on tablist: ArrowRight, ArrowLeft (wrap), End, Home, and ignored key
    const diagTab = mustEl<HTMLButtonElement>(
      root.getElementById("tab-diagnostics"),
      "#tab-diagnostics",
    );
    diagTab.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await card.updateComplete;
    assert.equal(diagTab.getAttribute("aria-selected"), "true");

    diagTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await waitForTabReady(card, { tab: "ai_check" });
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").getAttribute(
        "aria-selected",
      ),
      "true",
    );

    // Restored AI error from sessionStorage is displayed on Tent One
    assert.ok(root.querySelector('[role="alert"]')?.textContent?.includes("prev err"));

    mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true }),
    );
    await waitForTabReady(card, { tab: "chapters" });
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").getAttribute(
        "aria-selected",
      ),
      "true",
    );

    mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
    );
    await waitForTabReady(card, { tab: "diagnostics" });
    assert.equal(diagTab.getAttribute("aria-selected"), "true");

    diagTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await waitForTabReady(card, { tab: "chapters" });
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").getAttribute(
        "aria-selected",
      ),
      "true",
    );

    // Scoped growbox change in setConfig resets prior scope and restores new scope session
    window.sessionStorage.setItem(
      "kraut_control_field_guide_state_v1:tent_two",
      JSON.stringify({ tab: "targets" }),
    );
    card.setConfig({
      language: "fr",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      growbox: "Tent Two",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [
        { entry_id: "k1", name: "Tent One", phase: "early_veg" },
        { entry_id: "k2", name: "Tent Two", phase: "early_flower" },
      ],
    });
    await waitForTabReady(card, { tab: "targets" });
    assert.equal(
      mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent").value,
      "1",
    );
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").getAttribute(
        "aria-selected",
      ),
      "true",
    );
  });

  test("preserves hydrated payload on display-only setConfig, gates aria-controls on active tab, and localizes external link labels", async () => {
    const { hass, wsCalls } = createMockHass({
      language: "en",
      payload: {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          {
            entry_id: "h1",
            name: "Hydrate Tent",
            phase: "early_flower",
            ai_task_entity: "ai_task.local",
            entities: { status: "sensor.h1_status" },
          },
        ],
        setup_advisor: [{ growbox: "Hydrate Tent", setup_stage: "full", capabilities: [] }],
      },
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        type: "custom:kraut-control-field-guide-card",
        initial_tab: "calculators",
        growbox: "Hydrate Tent",
      },
      hass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "calculators" });
    assert.equal(wsCalls.length, 1);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.ok(root.getElementById("tab-ai_check"));
    assert.ok(root.getElementById("tab-setup"));

    // Only the active tab sets aria-controls (no dangling IDREFs on inactive tabs)
    assert.equal(
      root.getElementById("tab-calculators")?.getAttribute("aria-controls"),
      "panel-calculators",
    );
    assert.equal(root.getElementById("tab-diagnostics")?.getAttribute("aria-controls"), null);

    // Changing only initial_tab preserves hydrated tents/setup with zero extra WS roundtrips
    card.setConfig({
      type: "custom:kraut-control-field-guide-card",
      initial_tab: "targets",
      growbox: "Hydrate Tent",
    });
    await waitForTabReady(card, { tab: "targets" });
    assert.equal(wsCalls.length, 1);
    assert.ok(root.getElementById("tab-ai_check"));
    assert.ok(root.getElementById("tab-setup"));
    assert.equal(root.getElementById("tab-targets")?.getAttribute("aria-selected"), "true");
    assert.equal(
      root.getElementById("tab-targets")?.getAttribute("aria-controls"),
      "panel-targets",
    );
    assert.equal(root.getElementById("tab-calculators")?.getAttribute("aria-controls"), null);

    // External target="_blank" links include localized external_link_suffix in aria-label (EN & DE)
    card.setConfig({
      type: "custom:kraut-control-field-guide-card",
      initial_tab: "chapters",
      language: "en",
      docs_base_url: "https://example.org/docs",
      growbox: "Hydrate Tent",
    });
    await waitForTabReady(card, { tab: "chapters" });
    assert.equal(
      mustEl<HTMLElement>(root.querySelector("ha-card"), "ha-card").getAttribute("lang"),
      "en",
    );
    const enExtLink = mustEl<HTMLAnchorElement>(
      root.querySelector('a[target="_blank"]'),
      "EN external link",
    );
    assert.ok((enExtLink.getAttribute("aria-label") || "").includes("(opens in new tab)"));

    const deCard = await mountCard(KrautControlFieldGuideCard, {
      config: {
        type: "custom:kraut-control-field-guide-card",
        initial_tab: "chapters",
        language: "de",
        locale_base_url: "/kraut_control_static/field_guide_locale",
        docs_base_url: "https://example.org/docs",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
      },
      settle: false,
    });
    await waitForTabReady(deCard, { tab: "chapters" });
    const deRoot = mustEl<ShadowRoot>(deCard.shadowRoot, "DE shadowRoot");
    assert.equal(
      mustEl<HTMLElement>(deRoot.querySelector("ha-card"), "DE ha-card").getAttribute("lang"),
      "de",
    );
    const deExtLink = mustEl<HTMLAnchorElement>(
      deRoot.querySelector('a[target="_blank"]'),
      "DE external link",
    );
    assert.ok((deExtLink.getAttribute("aria-label") || "").includes("(öffnet in neuem Tab)"));
  });

  test("resists YAML initial_tab overwrite on deep-link, switches off glossary on chapterNum, persists & resyncs tent, and tracks admin without hass.states", async () => {
    // Seed prior session stuck in glossary mode + dirty simulation on tent 0
    window.sessionStorage.setItem(
      "kraut_control_field_guide_state_v1",
      JSON.stringify({
        tab: "chapters",
        handbookMode: "glossary",
        selectedTentIdx: 0,
        selectedTentEntryId: "dl_t1",
        calcDirty: true,
        _ppfd: 300,
      }),
    );

    // Queue deep-link targeting chapter 03 WITHOUT handbookMode + targeting Tent B on a card whose YAML initial_tab is "calculators"
    requestFieldGuideDeepLink({
      tab: "chapters",
      chapterNum: "03",
      entryId: "dl_t2",
    });

    const { hass } = createMockHass({
      language: "en",
      states: {
        "sensor.t2_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.t2_ppfd": { state: "880", attributes: {} },
      },
      payload: {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          {
            entry_id: "dl_t1",
            name: "Tent A",
            phase: "early_veg",
            entities: { status: "sensor.t1_status", ppfd: "sensor.t1_ppfd" },
          },
          {
            entry_id: "dl_t2",
            name: "Tent B",
            phase: "late_flower",
            entities: { status: "sensor.t2_status", ppfd: "sensor.t2_ppfd" },
          },
        ],
      },
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        type: "custom:kraut-control-field-guide-card",
        initial_tab: "calculators",
      },
      hass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "chapters" });
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Deep-link tab wins over YAML initial_tab: "calculators" after WS hydration
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").getAttribute(
        "aria-selected",
      ),
      "true",
    );
    // chapterNum without handbookMode automatically switches off glossary to chapters
    assert.equal(
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-hbmode="chapters"]'),
        "chapters mode btn",
      ).getAttribute("aria-pressed"),
      "true",
    );
    assert.ok(root.querySelector('[data-chapter-num="03"]'));
    // Resolved deep-link tent is selected AND persisted in sessionStorage
    assert.equal(
      mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent").value,
      "1",
    );
    const saved = JSON.parse(
      window.sessionStorage.getItem("kraut_control_field_guide_state_v1") || "{}",
    ) as Record<string, unknown>;
    assert.equal(saved.tab, "chapters");
    assert.equal(saved.handbookMode, "chapters");
    assert.equal(saved.selectedTentEntryId, "dl_t2");
    assert.equal(saved.calcDirty, false);

    // Switching to Calculators shows Tent B's synced live PPFD (880), not stale dirty 300 from Tent A
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
    await waitForTabReady(card, { tab: "calculators" });
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd").value, "880");

    // computeLiveSignature includes admin flag even when hass.states is omitted
    const ctrl = new FieldGuideHydrationController(
      {
        addController() {},
        removeController() {},
        requestUpdate() {},
        updateComplete: Promise.resolve(true),
      },
      {
        onScopeChanged() {},
        onConfigApplied() {},
        onLanguageChanged: () => false,
        onLiveChanged() {},
      },
    );
    assert.equal(ctrl.computeLiveSignature(null), "");
    assert.equal(ctrl.computeLiveSignature(makeStatelessHass({ is_admin: true })), "admin=1");
    assert.equal(ctrl.computeLiveSignature(makeStatelessHass({ is_admin: false })), "admin=0");
  });
});

describe("Field Guide shell chrome, scroll strips, and lazy tab chunks", () => {
  test("renders localized DE loading skeleton and error box with retry before locale resolves", async () => {
    // 1. Loading skeleton (DE) with aria-busy before locale resolves
    const pendingFetch = makeDeferred<Response>();
    vi.stubGlobal("fetch", () => pendingFetch.promise);

    const loadCard = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "de",
        locale_base_url: "/__shell_test_loading",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
      },
      settle: false,
    });
    await loadCard.updateComplete;
    const skel = mustEl<HTMLElement>(
      loadCard.shadowRoot?.querySelector(".kc-skeleton"),
      ".kc-skeleton while locale is loading",
    );
    assert.equal(skel.getAttribute("aria-busy"), "true");
    assert.ok(skel.getAttribute("aria-label")?.includes("Kraut-Guide"));
    loadCard.remove();
    pendingFetch.resolve(new Response(null, { status: 500, statusText: "Internal Server Error" }));

    // 2. Locale error box in DE with mdi:alert-outline and .kc-retry-btn
    vi.stubGlobal(
      "fetch",
      async (): Promise<Response> =>
        new Response(null, { status: 503, statusText: "Service Unavailable" }),
    );

    const errCard = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "de",
        locale_base_url: "/__shell_test_error_de",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
      },
      settle: false,
    });
    await waitFor(
      () => Boolean(errCard.shadowRoot?.querySelector('.kc-error-box[role="alert"]')),
      errCard,
    );
    const errBox = mustEl<HTMLElement>(
      errCard.shadowRoot?.querySelector('.kc-error-box[role="alert"]'),
      ".kc-error-box on locale load error",
    );
    assert.ok(errBox.textContent?.includes("Kraut-Guide-Übersetzungen"));
    assert.ok(errBox.querySelector('ha-icon[icon="mdi:alert-outline"]'));
    const retryBtn = mustEl<HTMLButtonElement>(
      errBox.querySelector(".kc-retry-btn"),
      ".kc-retry-btn",
    );
    assert.ok(retryBtn.textContent?.includes("Erneut versuchen"));
  });

  test("renders HA-native header, MDI underline tabs, scroll chevrons with fallback, and disconnects ResizeObserver", async () => {
    let roObserved = 0;
    let roDisconnected = 0;
    const roEntries: Array<{ cb: ResizeObserverCallback; observer: ResizeObserver }> = [];

    class MockResizeObserver implements ResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roEntries.push({ cb, observer: this });
      }
      observe(_target: Element, _options?: ResizeObserverOptions): void {
        roObserved += 1;
      }
      unobserve(_target: Element): void {}
      disconnect(): void {
        roDisconnected += 1;
      }
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "de",
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          {
            entry_id: "t1",
            name: "Zelt 1",
            phase: "early_flower",
            ai_task_entity: "ai_task.local",
            entities: { status: "sensor.t1_status" },
          },
          {
            entry_id: "t2",
            name: "Zelt 2",
            phase: "early_veg",
            entities: { status: "sensor.t2_status" },
          },
        ],
        setup_advisor: [
          {
            growbox: "Zelt 1",
            observed_hours: 72,
            warmup_hours: 48,
            capabilities: [],
            recommendations: [],
          },
        ],
      },
      settle: false,
    });
    await waitForTabReady(card, { tab: "diagnostics" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.equal(
      mustEl<HTMLElement>(root.querySelector("ha-card"), "ha-card").getAttribute("lang"),
      "de",
    );
    assert.ok(root.querySelector('.kc-icon-badge.is-ok ha-icon[icon="mdi:book-open-variant"]'));
    assert.ok(root.querySelector("h2.kc-card-title"));
    assert.equal(root.querySelector(".subtitle"), null);
    assert.equal(root.querySelector(".lang-switch"), null);

    const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>(".tab-btn"));
    assert.equal(tabs.length, 6);
    for (const tab of tabs) {
      assert.ok(tab.querySelector("ha-icon"), `expected MDI icon on ${tab.id}`);
      assert.ok(!tab.textContent?.includes("✨"), `unexpected raw emoji in ${tab.id}`);
    }

    // Footer external links adopt shared KC external-link primitive with mdi:open-in-new
    const footerIcons = root.querySelectorAll(
      '.card-footer .kc-ext-link.footer-link ha-icon.kc-ext-link-icon[icon="mdi:open-in-new"]',
    );
    assert.equal(footerIcons.length, 2);

    // Tab scroll overflow & chevron buttons (scrollBy + fallback scrollLeft)
    assert.ok(roObserved >= 1, "expected ResizeObserver attached to .tab-bar");
    const wrap = mustEl<HTMLElement>(root.querySelector(".fg-tab-bar-wrap"), ".fg-tab-bar-wrap");
    const bar = mustEl<HTMLElement>(root.querySelector(".tab-bar"), ".tab-bar");
    Object.defineProperty(bar, "scrollWidth", { value: 640, configurable: true });
    Object.defineProperty(bar, "clientWidth", { value: 320, configurable: true });
    bar.scrollLeft = 0;
    for (const entry of roEntries) {
      entry.cb([], entry.observer);
    }
    assert.equal(wrap.classList.contains("can-scroll-left"), false);
    assert.equal(wrap.classList.contains("can-scroll-right"), true);

    let scrollByCalls = 0;
    bar.scrollBy = (opts?: ScrollToOptions | number) => {
      scrollByCalls += 1;
      if (opts && typeof opts === "object" && typeof opts.left === "number") {
        bar.scrollLeft += opts.left;
      }
    };
    mustEl<HTMLButtonElement>(root.querySelector(".fg-tab-scroll-right"), "scroll right").click();
    assert.equal(scrollByCalls, 1);
    assert.equal(wrap.classList.contains("can-scroll-left"), true);

    // Fallback path when scrollBy is unavailable
    Object.defineProperty(bar, "scrollBy", { value: undefined, configurable: true });
    const beforeLeft = bar.scrollLeft;
    mustEl<HTMLButtonElement>(root.querySelector(".fg-tab-scroll-left"), "scroll left").click();
    assert.ok(bar.scrollLeft < beforeLeft);

    // Symptom horizontal strip scroll chevrons, fallback scrollLeft, and scrollIntoView
    const symWrap = mustEl<HTMLElement>(
      root.querySelector(".diag-sym-strip-wrap"),
      ".diag-sym-strip-wrap",
    );
    const symList = mustEl<HTMLElement>(root.querySelector(".diag-sym-list"), ".diag-sym-list");
    Object.defineProperty(symList, "scrollWidth", { value: 920, configurable: true });
    Object.defineProperty(symList, "clientWidth", { value: 320, configurable: true });
    symList.scrollLeft = 0;
    symList.dispatchEvent(new Event("scroll"));
    assert.equal(symWrap.classList.contains("can-scroll-left"), false);
    assert.equal(symWrap.classList.contains("can-scroll-right"), true);

    let symScrollByCalls = 0;
    symList.scrollBy = (opts?: ScrollToOptions | number) => {
      symScrollByCalls += 1;
      if (opts && typeof opts === "object" && typeof opts.left === "number") {
        symList.scrollLeft += opts.left;
      }
    };
    mustEl<HTMLButtonElement>(
      root.querySelector(".diag-sym-scroll-right"),
      "symptom scroll right",
    ).click();
    assert.equal(symScrollByCalls, 1);
    assert.equal(symWrap.classList.contains("can-scroll-left"), true);

    Object.defineProperty(symList, "scrollBy", { value: undefined, configurable: true });
    const beforeSymLeft = symList.scrollLeft;
    mustEl<HTMLButtonElement>(
      root.querySelector(".diag-sym-scroll-left"),
      "symptom scroll left",
    ).click();
    assert.ok(symList.scrollLeft < beforeSymLeft);

    const secondSym = mustEl<HTMLButtonElement>(
      root.querySelectorAll<HTMLButtonElement>(".diag-sym-item")[1],
      "second symptom item",
    );
    let symScrolledIntoView = false;
    secondSym.scrollIntoView = () => {
      symScrolledIntoView = true;
    };
    secondSym.click();
    await card.updateComplete;
    assert.equal(symScrolledIntoView, true);

    // Switching tabs calls scrollIntoView on the newly active tab
    const chaptersTab = mustEl<HTMLButtonElement>(
      root.getElementById("tab-chapters"),
      "tab-chapters",
    );
    let tabScrolled = false;
    chaptersTab.scrollIntoView = () => {
      tabScrolled = true;
    };
    chaptersTab.click();
    await card.updateComplete;
    assert.equal(tabScrolled, true);

    card.remove();
    assert.ok(roDisconnected >= 1, "expected ResizeObserver disconnected on card removal");
  });

  test("lazy-loads tab chunks with skeleton, isolates chunk errors with Retry, and focuses AI Check after chunk loads", async () => {
    KrautControlFieldGuideCard._resetTabModuleCache();

    const calcDeferred =
      makeDeferred<typeof import("../src/cards/field_guide/tabs/calculators.ts")>();
    const aiDeferred = makeDeferred<typeof import("../src/cards/field_guide/tabs/ai_check.ts")>();
    let calcCalls = 0;
    let chaptersCalls = 0;
    let chaptersShouldFail = true;

    const realCalcMod = await import("../src/cards/field_guide/tabs/calculators.ts");
    const realChaptersMod = await import("../src/cards/field_guide/tabs/chapters.ts");
    const realAiMod = await import("../src/cards/field_guide/tabs/ai_check.ts");

    KrautControlFieldGuideCard._tabLoaders = {
      ...ORIG_TAB_LOADERS,
      calculators: () => {
        calcCalls += 1;
        return calcDeferred.promise;
      },
      chapters: async () => {
        chaptersCalls += 1;
        if (chaptersShouldFail) {
          throw new Error("chunk 503 offline");
        }
        return realChaptersMod;
      },
      ai_check: () => aiDeferred.promise,
    };

    const { hass } = createMockHass({
      language: "en",
      states: { "sensor.lazy_status": { state: "optimal", attributes: { is_lights_on: true } } },
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        type: "custom:kraut-control-field-guide-card",
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          {
            entry_id: "lazy-1",
            name: "Lazy Tent",
            phase: "early_flower",
            genetics: "photoperiod",
            ai_task_entity: "ai_task.local",
            entities: { status: "sensor.lazy_status" },
          },
        ],
      },
      hass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "diagnostics" });
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // 1. Clicking Calculators shows height-matched skeleton while chunk is pending
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
    await card.updateComplete;
    assert.equal(calcCalls, 1);
    const skel = root.querySelector('.fg-tab-skeleton[role="status"][aria-busy="true"]');
    assert.ok(skel, "Expected loading skeleton while calculators chunk is pending");

    // Resolving the chunk renders Calculators; revisiting reuses module cache (no second load)
    calcDeferred.resolve(realCalcMod);
    await waitForTabReady(card, { tab: "calculators" });
    assert.ok(root.querySelector('[data-chart-slot="dli"]'));

    mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
    await waitForTabReady(card, { tab: "diagnostics" });
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
    await waitForTabReady(card, { tab: "calculators" });
    assert.equal(calcCalls, 1);
    assert.ok(root.querySelector('[data-chart-slot="dli"]'));

    // 2. Failing Chapters chunk renders error + Retry without breaking other tabs
    mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
    await waitFor(() => Boolean(root.querySelector(".fg-tab-error")), card);
    assert.equal(chaptersCalls, 1);
    assert.ok(root.querySelector(".fg-tab-error")?.textContent?.includes("chunk 503 offline"));

    // Switching away and back does not auto-spam retries until user clicks Retry
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
    await waitForTabReady(card, { tab: "calculators" });
    assert.ok(root.querySelector('[data-chart-slot="dli"]'));
    mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
    await card.updateComplete;
    assert.equal(chaptersCalls, 1);

    // Clicking Retry recovers cleanly into Chapters
    chaptersShouldFail = false;
    mustEl<HTMLButtonElement>(
      root.querySelector(".fg-tab-error .kc-retry-btn"),
      "tab retry button",
    ).click();
    await waitForTabReady(card, { tab: "chapters" });
    assert.equal(chaptersCalls, 2);
    assert.equal(root.querySelector(".fg-tab-error"), null);
    assert.equal(root.querySelectorAll(".chapter-row").length, 16);

    // 3. Symptom -> AI Check handoff waits for deferred ai_check chunk before focusing #in-ai-focus
    const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
    await waitForTabReady(card, { tab: "diagnostics" });
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ask-ai-symptom]"),
      "ask AI about symptom button",
    ).click();
    await card.updateComplete;
    assert.ok(root.querySelector(".fg-tab-skeleton"));
    assert.equal(focusSpy.mock.calls.length, 0);

    aiDeferred.resolve(realAiMod);
    await waitForTabReady(card, { tab: "ai_check" });
    const aiInput = mustEl<HTMLTextAreaElement>(root.getElementById("in-ai-focus"), "#in-ai-focus");
    assert.ok(aiInput.value.length > 0);
    assert.equal(focusSpy.mock.calls.length, 1);
    assert.equal(focusSpy.mock.contexts[0], aiInput);

    // Triggering handoff again from Diagnostics while ai_check is cached focuses immediately
    focusSpy.mockClear();
    mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
    await waitForTabReady(card, { tab: "diagnostics" });
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ask-ai-symptom]"),
      "ask AI about symptom button",
    ).click();
    await waitForTabReady(card, { tab: "ai_check" });
    const aiInputCached = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-focus"),
      "#in-ai-focus",
    );
    assert.ok(aiInputCached.value.length > 0);
    assert.equal(focusSpy.mock.calls.length, 1);
    assert.equal(focusSpy.mock.contexts[0], aiInputCached);
  });
});
