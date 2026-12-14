import assert from "node:assert/strict";
import test from "node:test";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/field_guide/fallbacks.ts";
import type { FieldGuideConfig, HomeAssistant, TentContext } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlFieldGuideCard } = await import("../src/cards/field-guide-card.ts");

function mustEl<T extends Node>(el: Node | null | undefined, desc: string): T {
  assert.ok(el, `Expected node: ${desc}`);
  return el as T;
}

test("Lit Field Guide card renders EN/DE, guards DOM churn, auto-syncs calculators, and escapes XSS", async () => {
  window.sessionStorage?.clear?.();
  assert.ok(customElements.get("kraut-control-field-guide-card"));
  assert.ok(
    window.customCards?.some((c) => c.type === "kraut-control-field-guide-card"),
  );
  assert.equal(
    KrautControlFieldGuideCard.getStubConfig().type,
    "custom:kraut-control-field-guide-card",
  );

  const card = document.createElement(
    "kraut-control-field-guide-card",
  ) as InstanceType<typeof KrautControlFieldGuideCard>;
  document.body.appendChild(card);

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
  card.setConfig(baseConfig);

  const baseHass: HomeAssistant = {
    states: {
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: false } },
      "sensor.flower_temp": { state: "19.0", attributes: {} },
      "sensor.flower_rh": { state: "45", attributes: {} },
      "sensor.flower_dli": { state: "0.0", attributes: {} },
    },
    callWS: async <T = unknown>(): Promise<T> =>
      ({
        response: {
          camera_attached: false,
          analysis: "Flower Tent <script>OK</script>",
        },
      }) as T,
  };
  card.hass = baseHass;
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Night temperature 19.0 C matches night_temp_c [18, 20] -> badge-ok (not day_temp_c!)
  mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
  await card.updateComplete;
  assert.ok(root.innerHTML.includes("18.0–20.0 °C"));
  assert.ok(root.innerHTML.includes("badge badge-ok"));
  assert.ok(root.innerHTML.includes("0.0 mol/m²/d"));
  assert.ok(root.innerHTML.includes("Dew-Point Spread"));

  // Unrelated hass updates must not trigger a Lit update (DOM churn guard)
  let renderCount = 0;
  const origRequestUpdate = card.requestUpdate.bind(card);
  card.requestUpdate = (...args: Parameters<typeof card.requestUpdate>) => {
    renderCount += 1;
    return origRequestUpdate(...args);
  };
  card.hass = {
    ...baseHass,
    states: {
      ...baseHass.states,
      "sensor.unrelated_clock": { state: "12:01", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.equal(renderCount, 0);

  // Actual tent temperature change triggers one update and reflects 19.5 °C
  card.hass = {
    ...baseHass,
    states: {
      ...baseHass.states,
      "sensor.flower_temp": { state: "19.5", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.ok(renderCount >= 1);
  assert.ok(root.innerHTML.includes("19.5 °C"));
  card.requestUpdate = origRequestUpdate;

  // Per-tent AI state isolation, Lit XSS auto-escaping, & genetics sync on tent switch
  mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
  await card.updateComplete;
  await card._runAiCheck();
  await card.updateComplete;
  const aiPre = mustEl<HTMLElement>(root.querySelector(".ai-pre"), ".ai-pre");
  assert.equal(aiPre.textContent, "Flower Tent <script>OK</script>");
  assert.equal(root.querySelector("script"), null);

  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.equal(root.querySelector(".ai-pre"), null);

  // Autoflower genetics synced from tentB
  mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
  await card.updateComplete;
  assert.equal(
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-genetics="autoflower"]'),
      "autoflower button",
    ).getAttribute("aria-pressed"),
    "true",
  );

  // Live search filters glossary incrementally while keeping input alive
  mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
  await card.updateComplete;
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
      "/ 54",
    ),
  );

  // Browser locale auto-detection switches to DE, then manual click switches back to EN
  card.hass = {
    ...card.hass!,
    locale: { language: "de-DE" },
  };
  await settle(card);
  assert.ok(root.textContent?.includes("Kraut-Praxis-Guide"));

  mustEl<HTMLButtonElement>(root.querySelector('[data-lang="en"]'), "lang en").click();
  await settle(card);
  assert.ok(root.textContent?.includes("Kraut Field Guide"));

  mustEl<HTMLButtonElement>(root.querySelector('[data-lang="de"]'), "lang de").click();
  await settle(card);
  assert.ok(root.textContent?.includes("Kraut-Praxis-Guide"));
  assert.ok(root.innerHTML.includes('aria-label="Sprache"'));
  assert.ok(root.innerHTML.includes('role="tabpanel"'));
  assert.ok(root.innerHTML.includes('aria-controls="panel-chapters"'));

  // Calculators auto-load & auto-sync live tent values; manual input reveals Reset button
  const tentSel2 = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel2.value = "0";
  tentSel2.dispatchEvent(new Event("change"));
  mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
  await card.updateComplete;
  assert.equal(root.getElementById("btn-load-live"), null);
  assert.equal(root.getElementById("btn-reset-live"), null);
  assert.equal(
    mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
    "19.5",
  );
  assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-rh"), "#in-rh").value, "45");

  card.hass = {
    ...card.hass!,
    states: {
      ...card.hass!.states,
      "sensor.flower_temp": { state: "21.0", attributes: {} },
    },
  };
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
  card.hass = {
    ...card.hass!,
    states: {
      ...card.hass!.states,
      "sensor.flower_temp": { state: "22.0", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.equal(
    mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
    "27.5",
  );

  // Clicking Reset restores live values and hides Reset button again
  mustEl<HTMLButtonElement>(root.getElementById("btn-reset-live"), "#btn-reset-live").click();
  await card.updateComplete;
  assert.equal(
    mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
    "22",
  );
  assert.equal(root.getElementById("btn-reset-live"), null);

  // Session persistence survives element recreation
  const ppfdInput = mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd");
  ppfdInput.value = "920";
  ppfdInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  const recreated = document.createElement(
    "kraut-control-field-guide-card",
  ) as InstanceType<typeof KrautControlFieldGuideCard>;
  document.body.appendChild(recreated);
  recreated.setConfig(baseConfig);
  await settle(recreated);
  assert.equal(
    mustEl<HTMLInputElement>(
      recreated.shadowRoot?.getElementById("in-ppfd") ?? null,
      "recreated #in-ppfd",
    ).value,
    "920",
  );
  recreated.remove();

  // Setup Advisor tab: hidden when absent, rendered with 2-axis tiers, stage, & download
  assert.equal(root.getElementById("tab-setup"), null);
  card.setConfig({
    ...baseConfig,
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
  mustEl<HTMLButtonElement>(root.getElementById("tab-setup"), "#tab-setup").click();
  await card.updateComplete;
  const setupHtml = root.innerHTML;
  assert.ok(setupHtml.includes("Mein Setup &amp; Hardware-Empfehlungen"));
  assert.ok(setupHtml.includes('class="tier-legend"'));
  assert.ok(setupHtml.includes("Präzisions-Autopilot"));
  assert.ok(setupHtml.includes("T4 · Stufenlos / Regelkreis"));
  assert.ok(setupHtml.includes("Für deinen Raum nicht nötig ✓"));
  assert.ok(setupHtml.includes('data-scroll-rec="rec-0-add_leak_sensor"'));
  assert.ok(setupHtml.includes('data-setup-report-format="markdown"'));
  assert.ok(setupHtml.includes("Boden-Wasserlecksensor"));

  // Targets tab metric switcher
  mustEl<HTMLButtonElement>(root.querySelector('[data-lang="en"]'), "lang en").click();
  mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
  await settle(card);
  mustEl<HTMLButtonElement>(
    root.querySelector('[data-chart-metric="temp"]'),
    "metric temp",
  ).click();
  await card.updateComplete;
  assert.ok(root.innerHTML.includes("Day °C"));
  assert.ok(root.innerHTML.includes("Night °C"));

  card.remove();
});

test("Field Guide card supports zero-config WebSocket hydration with initial_tab and growbox", async () => {
  window.sessionStorage?.clear?.();
  const wsCalls: Array<Record<string, unknown>> = [];
  const card = document.createElement(
    "kraut-control-field-guide-card",
  ) as InstanceType<typeof KrautControlFieldGuideCard>;
  document.body.appendChild(card);

  card.setConfig({
    type: "custom:kraut-control-field-guide-card",
    initial_tab: "calculators",
    growbox: "Auto Tent",
  });
  card.hass = {
    locale: { language: "en" },
    states: {},
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      wsCalls.push(msg);
      return {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          { entry_id: "e1", name: "Flower Tent", phase: "early_flower", genetics: "photoperiod" },
          { entry_id: "e2", name: "Auto Tent", phase: "early_veg", genetics: "autoflower" },
        ],
      } as T;
    },
  };
  await settle(card);

  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].type, "kraut_control/field_guide_config");
  assert.equal(wsCalls[0].growbox, "Auto Tent");
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  assert.equal(
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").getAttribute(
      "aria-selected",
    ),
    "true",
  );
  assert.equal(
    mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent").value,
    "1",
  );
  assert.ok(root.querySelector('[data-chart-slot="dli"]'));
  card.remove();
});
