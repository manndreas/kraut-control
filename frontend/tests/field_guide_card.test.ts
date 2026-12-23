import assert from "node:assert/strict";
import { test } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import type { FieldGuideLocale } from "../src/cards/field_guide/types.ts";
import type { FieldGuideConfig, HomeAssistant, TentContext } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlFieldGuideCard } = await import("../src/cards/field_guide/field-guide-card.ts");

function mustEl<T extends Node>(el: Node | null | undefined, desc: string): T {
  assert.ok(el, `Expected node: ${desc}`);
  return el as T;
}

async function waitForTabReady(
  card: InstanceType<typeof KrautControlFieldGuideCard>,
): Promise<void> {
  await settle(card);
  for (let i = 0; i < 60; i += 1) {
    const root = card.shadowRoot;
    if (root && !root.querySelector(".fg-skeleton") && !root.querySelector(".fg-tab-skeleton")) {
      return;
    }
    await settle(card);
  }
}

test("Lit Field Guide card renders EN/DE, guards DOM churn, auto-syncs calculators, and escapes XSS", async () => {
  window.sessionStorage?.clear?.();
  assert.ok(customElements.get("kraut-control-field-guide-card"));
  assert.ok(window.customCards?.some((c) => c.type === "kraut-control-field-guide-card"));
  assert.equal(
    KrautControlFieldGuideCard.getStubConfig().type,
    "custom:kraut-control-field-guide-card",
  );

  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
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

  // Lights off: 19.0 C matches night_temp_c [18, 20], rendered inline (no .live-box)
  mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
  await waitForTabReady(card);
  assert.equal(root.querySelector(".live-box"), null);
  assert.ok(root.querySelector("tr.row-active .live-inline.badge-ok"));
  assert.ok(root.innerHTML.includes("18.0–20.0 °C"));
  assert.ok(root.innerHTML.includes("0.0 mol/m²/d"));
  assert.ok(root.innerHTML.includes("Dew-Point Spread"));
  assert.ok(root.querySelector('[data-live-slot="targets-extra"]'));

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

  // Per-tent AI state isolation and Lit XSS escaping in standalone AI Check tab
  mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
  await card.updateComplete;
  assert.equal(root.querySelector(".ai-panel"), null);
  mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
  await waitForTabReady(card);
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
  await card.updateComplete;
  assert.equal(
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-genetics="autoflower"]'),
      "autoflower button",
    ).getAttribute("aria-pressed"),
    "true",
  );

  mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
  await waitForTabReady(card);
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
    mustEl(root.querySelector("[data-search-count]"), "search count").textContent?.includes("/ 80"),
  );

  // hass.locale auto-detection follows HA's live language with no manual switcher
  assert.equal(root.querySelector(".lang-switch"), null);
  assert.equal(root.querySelector(".subtitle"), null);
  card.hass = {
    ...card.hass!,
    locale: { language: "de-DE" },
  };
  await settle(card);
  assert.ok(root.textContent?.includes("Kraut-Praxis-Guide"));

  card.hass = {
    ...card.hass!,
    locale: { language: "en-US" },
  };
  await settle(card);
  assert.ok(root.textContent?.includes("Kraut Field Guide"));

  card.hass = {
    ...card.hass!,
    locale: { language: "de-DE" },
  };
  await settle(card);
  assert.ok(root.textContent?.includes("Kraut-Praxis-Guide"));
  assert.ok(root.innerHTML.includes('role="tabpanel"'));
  assert.ok(root.innerHTML.includes('aria-controls="panel-chapters"'));

  // Calculators auto-sync live tent values; manual edits mark dirty and show Reset
  const tentSel2 = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel2.value = "0";
  tentSel2.dispatchEvent(new Event("change"));
  mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
  await waitForTabReady(card);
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
  const recreated = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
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

  // Setup Advisor tab: hidden when absent, rendered with 2-axis tiers and stage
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
      },
    ],
  });
  await settle(card);
  mustEl<HTMLButtonElement>(root.getElementById("tab-setup"), "#tab-setup").click();
  await waitForTabReady(card);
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

  card.hass = {
    ...(card.hass || { states: {}, callWS: async () => ({}) as never }),
    locale: { language: "en" },
  };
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
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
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
  await waitForTabReady(card);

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
  assert.equal(mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent").value, "1");
  assert.ok(root.querySelector('[data-chart-slot="dli"]'));
  card.remove();
});

test("AI Grow Check 2.0 renders prompt chips, data-source multiselect, photo upload, and safe Markdown", async () => {
  window.sessionStorage?.clear?.();
  const wsCalls: Array<Record<string, unknown>> = [];
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  const cfg = {
    language: "de",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    tent_contexts: [
      {
        entry_id: "ai-t1",
        name: "Flower Tent",
        phase: "late_flower",
        genetics: "photoperiod",
        ai_task_entity: "ai_task.local_ollama",
        ai_sections: ["live_climate", "statistics", "hardware", "lung_room", "energy", "camera"],
        entities: { status: "sensor.flower_status" },
      },
      {
        entry_id: "ai-t2",
        name: "Dry Tent",
        phase: "drying",
        genetics: "photoperiod",
        ai_task_entity: "ai_task.local_ollama",
        ai_sections: ["live_climate", "statistics", "hardware"],
        entities: { status: "sensor.dry_status" },
      },
    ],
  };

  let uploadIdx = 0;
  card.setConfig(cfg);
  card.hass = {
    locale: { language: "de" },
    states: {
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.dry_status": { state: "optimal", attributes: { is_lights_on: false } },
    },
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/ai_upload_photo") {
        uploadIdx += 1;
        return {
          media_content_id: `media-source://kraut_control/ai_upload/tok_${uploadIdx}`,
          media_content_type: "image/jpeg",
          bytes: 42,
        } as T;
      }
      return {
        response: {
          camera_attached: true,
          user_photos_attached: uploadIdx,
          analysis:
            "### Klima-Check\n\n- **VPD:** `1.25 kPa` optimal\n- <script>alert(1)</script> sicher",
        },
      } as T;
    },
  };
  await waitForTabReady(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  // AI Check is its own top-level tab, and Diagnosis offers a direct handoff button
  assert.equal(root.querySelector(".ai-panel"), null);
  const askAiBtn = mustEl<HTMLButtonElement>(
    root.querySelector("[data-ask-ai-symptom]"),
    "ask AI about symptom button",
  );
  askAiBtn.click();
  await waitForTabReady(card);
  assert.equal(
    mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").getAttribute(
      "aria-selected",
    ),
    "true",
  );
  const prefilledFocus = mustEl<HTMLInputElement>(
    root.getElementById("in-ai-focus"),
    "#in-ai-focus",
  );
  assert.ok(prefilledFocus.value.includes("Stickstoff-Mangel"));

  const contextBar = mustEl<HTMLElement>(root.querySelector(".ai-context-bar"), ".ai-context-bar");
  assert.ok(contextBar.textContent?.includes("Schnell-Prompts"));
  assert.ok(contextBar.textContent?.includes("Nur Lesen"));
  assert.ok(contextBar.querySelector("kc-tooltip"));
  assert.ok(!root.innerHTML.includes("✨"));
  assert.ok(!root.innerHTML.includes("📷"));

  assert.ok(root.querySelector('[data-ai-chip="overall"]'));
  assert.ok(root.querySelector('[data-ai-chip="climate"]'));
  assert.ok(root.querySelector('[data-ai-chip="leaf_photo"]'));
  assert.ok(root.querySelector('[data-ai-chip="phase"]'));
  assert.ok(root.querySelector('[data-ai-chip="energy"]'));
  const symChip = root.querySelector('[data-ai-chip^="symptom_"]') as HTMLButtonElement | null;
  assert.ok(symChip);
  assert.ok(symChip.querySelector('ha-icon[icon="mdi:stethoscope"]'));

  // Prompt chips only prefill #in-ai-focus (and toggle off on second click) without backend WS call
  const climateChip = mustEl<HTMLButtonElement>(
    root.querySelector('[data-ai-chip="climate"]'),
    "climate chip",
  );
  climateChip.click();
  await card.updateComplete;
  const focusInput = mustEl<HTMLTextAreaElement>(
    root.getElementById("in-ai-focus"),
    "#in-ai-focus",
  );
  assert.ok(focusInput.value.includes("Blatt-VPD"));
  assert.equal(climateChip.getAttribute("aria-pressed"), "true");
  assert.equal(wsCalls.length, 0);

  // Clicking the active chip toggles it off and clears focus; clicking again restores it
  climateChip.click();
  await card.updateComplete;
  assert.equal(focusInput.value, "");
  assert.equal(climateChip.getAttribute("aria-pressed"), "false");
  climateChip.click();
  await card.updateComplete;
  assert.ok(focusInput.value.includes("Blatt-VPD"));
  // Clear-focus icon button clears textarea
  mustEl<HTMLButtonElement>(
    root.querySelector("[data-ai-clear-focus]"),
    "clear focus button",
  ).click();
  await card.updateComplete;
  assert.equal(focusInput.value, "");
  climateChip.click();
  await card.updateComplete;

  const sourcesBtn = mustEl<HTMLButtonElement>(
    root.getElementById("btn-ai-sources"),
    "#btn-ai-sources",
  );
  assert.ok(sourcesBtn.textContent?.includes("6/6"));
  assert.equal(sourcesBtn.getAttribute("aria-expanded"), "false");
  assert.equal(root.getElementById("ai-sources-drawer"), null);
  sourcesBtn.click();
  await card.updateComplete;
  assert.equal(sourcesBtn.getAttribute("aria-expanded"), "true");
  assert.ok(root.getElementById("ai-sources-drawer"));
  const camBox = mustEl<HTMLInputElement>(
    root.querySelector('input[data-ai-section="camera"]'),
    "camera checkbox",
  );
  camBox.click();
  await card.updateComplete;
  assert.ok(sourcesBtn.textContent?.includes("5/6"));
  // Reset-all button restores all sections cleanly, then toggle camera off again for submit check
  mustEl<HTMLButtonElement>(
    root.querySelector("[data-ai-sources-reset]"),
    "sources reset button",
  ).click();
  await card.updateComplete;
  assert.ok(sourcesBtn.textContent?.includes("6/6"));
  mustEl<HTMLInputElement>(
    root.querySelector('input[data-ai-section="camera"]'),
    "camera checkbox",
  ).click();
  await card.updateComplete;
  assert.ok(sourcesBtn.textContent?.includes("5/6"));

  const jpegBlob = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "leaf1.jpg", {
    type: "image/jpeg",
  });
  const jpegBlob2 = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "leaf2.jpg", {
    type: "image/jpeg",
  });
  const fileInput = mustEl<HTMLInputElement>(root.getElementById("in-ai-photos"), "#in-ai-photos");
  Object.defineProperty(fileInput, "files", { value: [jpegBlob, jpegBlob2], configurable: true });
  fileInput.dispatchEvent(new Event("change"));
  for (let i = 0; i < 40 && root.querySelectorAll(".ai-photo-thumb").length < 2; i += 1) {
    await settle(card);
  }
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 2);

  mustEl<HTMLButtonElement>(root.querySelector(".ai-photo-remove"), "remove btn").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

  await card._runAiCheck();
  await card.updateComplete;
  assert.equal(wsCalls.length, 2);
  assert.equal(wsCalls[0].type, "kraut_control/ai_upload_photo");
  const svcCall = wsCalls[1] as { service_data: Record<string, unknown> };
  assert.deepEqual(svcCall.service_data.include_sections, [
    "live_climate",
    "statistics",
    "hardware",
    "lung_room",
    "energy",
  ]);
  assert.equal("include_camera" in svcCall.service_data, false);
  assert.equal("include_statistics" in svcCall.service_data, false);
  assert.deepEqual(svcCall.service_data.attachments, [
    {
      media_content_id: "media-source://kraut_control/ai_upload/tok_1",
      media_content_type: "image/jpeg",
    },
  ]);

  const aiMd = mustEl<HTMLElement>(root.querySelector(".ai-md"), ".ai-md");
  assert.ok(aiMd.querySelector("h4")?.textContent?.includes("Klima-Check"));
  assert.ok(aiMd.querySelector("strong")?.textContent?.includes("VPD:"));
  assert.equal(aiMd.querySelector("script"), null);
  assert.ok(root.querySelector(".ai-result-box")?.textContent?.includes("+1 Foto(s)"));
  assert.ok(!root.querySelector(".ai-result-box")?.innerHTML.includes("📷"));
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 0);
  // Running AI check auto-closes the inline sources drawer
  assert.equal(root.getElementById("ai-sources-drawer"), null);

  // Copy & Clear result actions
  let copiedText = "";
  const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (txt: string) => {
        copiedText = txt;
      },
    },
  });
  try {
    const copyBtn = mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-copy]"),
      "copy result button",
    );
    copyBtn.click();
    await card.updateComplete;
    assert.ok(copiedText.includes("Klima-Check"));
    assert.ok(copyBtn.classList.contains("is-copied"));
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "clear result button").click();
    await card.updateComplete;
    assert.equal(root.querySelector(".ai-result-box"), null);
  } finally {
    if (origClipboard) {
      Object.defineProperty(navigator, "clipboard", origClipboard);
    }
  }

  // Switching to Dry Tent shows 60/60 drying chip and hides leaf_photo/energy chips
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.ok(root.querySelector('[data-ai-chip="drying"]'));
  assert.equal(root.querySelector('[data-ai-chip="phase"]'), null);
  assert.equal(root.querySelector('[data-ai-chip="leaf_photo"]'), null);
  assert.equal(root.querySelector('[data-ai-chip="energy"]'), null);

  card.remove();
});

test("Field Guide card stops locale fetch loop on 404 and allows explicit retry", async () => {
  let fetchCount = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    return {
      ok: false,
      status: 404,
      json: async () => ({}),
    } as unknown as Response;
  }) as unknown as typeof fetch;

  try {
    const card = new KrautControlFieldGuideCard();
    card.setConfig({
      language: "en",
      locale_base_url: "/kraut_control_missing_locale_test",
      tent_contexts: [],
      phases: [],
    });
    document.body.appendChild(card);
    await card.updateComplete;
    await new Promise((r) => setTimeout(r, 20));
    await card.updateComplete;
    // Must stop after 1 failed attempt instead of infinite render->fetch loop!
    assert.equal(fetchCount, 1);
    const alertEl = card.shadowRoot?.querySelector('[role="alert"]');
    assert.ok(alertEl);
    assert.ok(alertEl.textContent?.includes("HTTP 404"));
    const retryBtn = alertEl.querySelector<HTMLButtonElement>("button");
    assert.ok(retryBtn);
    retryBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    await card.updateComplete;
    assert.equal(fetchCount, 2);
    card.remove();
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Kraut-Guide: glossary alphabetical sort, category pills, hyphen/umlaut search, and EC/Night calculator pills", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  card.setConfig({
    language: "de",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    tent_contexts: [
      {
        entry_id: "t1",
        name: "Box 1",
        phase: "early_flower",
        ai_task_entity: "ai_task.local",
        entities: { status: "sensor.box1_status" },
      },
      {
        entry_id: "t2",
        name: "Box Ohne KI",
        phase: "early_veg",
        entities: { status: "sensor.box2_status" },
      },
    ],
  });
  card.hass = {
    locale: { language: "de" },
    states: {},
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Switching to a tent without ai_task_entity in AI Check tab displays friendly setup hint
  mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
  await card.updateComplete;
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.ok(root.textContent?.includes("Box Ohne KI"));
  assert.equal(root.getElementById("form-ai-check"), null);

  mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
  await card.updateComplete;
  mustEl<HTMLButtonElement>(root.querySelector('[data-calc="night"]'), "night pill").click();
  await card.updateComplete;
  assert.ok(root.querySelector('[data-calc-panel="night"]'));
  assert.ok(root.querySelector('[data-chart-slot="night"]'));
  mustEl<HTMLButtonElement>(root.querySelector('[data-calc="ec"]'), "ec pill").click();
  await card.updateComplete;
  assert.ok(root.querySelector('[data-calc-panel="ec"]'));
  assert.ok(root.querySelector(".mix-ratio-bar"));

  mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
  await waitForTabReady(card);
  assert.equal(root.querySelectorAll(".chapter-row").length, 11);

  mustEl<HTMLButtonElement>(root.querySelector('[data-hbmode="glossary"]'), "glossary").click();
  await card.updateComplete;
  const termEls = Array.from(root.querySelectorAll<HTMLElement>("[data-glossary-term]"));
  assert.equal(termEls.length, 80);

  const terms = termEls.map((el) => el.getAttribute("data-glossary-term") || "");
  const sortedCopy = [...terms].sort((a, b) =>
    a.localeCompare(b, "de-DE", { sensitivity: "base" }),
  );
  assert.deepEqual(terms, sortedCopy);

  // Hyphen/space-normalized search: "Pre-Dark-Purge" finds "Pre-Dark Purge"
  const searchInput = mustEl<HTMLInputElement>(root.getElementById("in-search"), "#in-search");
  searchInput.value = "Pre-Dark-Purge";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.ok(root.querySelector('[data-glossary-term="Pre-Dark Purge"]'));

  // Umlaut-tolerant search: "Naehrstoffbrand" finds "Nährstoffbrand (Blattspitzen)"
  searchInput.value = "Naehrstoffbrand";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.ok(root.querySelector('[data-glossary-term="Nährstoffbrand (Blattspitzen)"]'));

  searchInput.value = "";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  const catPills = root.querySelectorAll<HTMLButtonElement>("[data-glossary-cat]");
  assert.equal(catPills.length, 7); // "Alle" + 6 categories
  mustEl<HTMLButtonElement>(root.querySelector('[data-glossary-cat="5"]'), "cat 5 pill").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 11);
  assert.ok(
    mustEl(root.querySelector("[data-search-count]"), "count").textContent?.includes("11 / 80"),
  );

  // Switching HA language to EN preserves category index filter
  card.hass = {
    ...(card.hass || { states: {}, callWS: async () => ({}) as never }),
    locale: { language: "en" },
  };
  await settle(card);
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 11);
  assert.ok(root.querySelector('[data-glossary-term="Control Tiers (T0–T4)"]'));

  card.remove();
});

test("Setup Advisor tab renders all tiers, priorities, importance icons, stages, warmup/all-good states, multi-tent, and scroll-to-rec", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    hardware_recipes_url: "javascript:alert(1)",
    initial_tab: "setup",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    tent_contexts: [{ entry_id: "t1", name: "Main Tent", phase: "early_flower" }],
    setup_advisor: [
      {
        growbox: "Main Tent",
        setup_stage: "full",
        observed_hours: 96,
        warmup_hours: 72,
        warmup_complete: true,
        i18n: {
          en: {
            setup_stage_label: "Full Autopilot",
            capabilities: [
              {
                subsystem: "exhaust",
                label: "Exhaust",
                tier: "stepped",
                tier_code: "T3",
                tier_label: "Stepped",
                importance: "high",
                importance_label: "● High",
                advisor_status: "bottleneck",
                recommendation_code: "upgrade_fan",
                detail: "3-speed EC fan",
              },
              {
                subsystem: "humidifier",
                label: "Humidifier",
                tier: "on_off",
                tier_code: "T2",
                tier_label: "On / Off",
                importance: "optional",
                importance_label: "○ Optional",
                advisor_status: "",
                detail: "",
              },
              {
                subsystem: "co2",
                label: "",
                tier: "none",
                tier_code: "",
                tier_label: "",
                importance: "not_needed",
                importance_label: "— Not needed",
                advisor_status: "not_needed",
                advisor_status_label: "Skipped for open tent",
                detail: "",
              },
              {
                subsystem: "dehumidifier",
                label: "Dehumidifier",
                tier: "none",
                tier_code: "",
                tier_label: "",
                importance: "situational",
                importance_label: "—",
                advisor_status: "",
                detail: "",
              },
            ],
            recommendations: [
              {
                code: "upgrade_fan",
                priority: "P1",
                title: "PWM Exhaust Controller",
                reason: "Smoother VPD tracking",
              },
              {
                code: "add_humidifier",
                priority: "P2",
                title: "Smart Humidifier",
                reason: "Better seedling RH",
              },
              {
                code: "",
                priority: "P3",
                title: "",
                reason: "",
              },
            ],
          },
        },
      },
      {
        growbox: "Veg Tent",
        setup_stage: "starter",
        observed_hours: 18.5,
        warmup_hours: 72,
        warmup_complete: false,
        i18n: {
          en: {
            setup_stage_label: "Starter",
            capabilities: [
              {
                subsystem: "light",
                label: "Grow Light",
                tier: "variable",
                tier_code: "T4",
                tier_label: "Variable",
                importance: "core",
                importance_label: "★ Core",
                advisor_status: "",
                detail: "Dimmer",
              },
            ],
            recommendations: [],
          },
        },
      },
      {
        growbox: "Dry Box",
        setup_stage: "monitor",
        setup_stage_label: "Monitor Only",
        observed_hours: 120,
        warmup_hours: 0,
        warmup_complete: true,
        capabilities: [
          {
            subsystem: "sensor",
            label: "Temp/RH",
            tier: "passive",
            tier_code: "T1",
            tier_label: "Monitor",
            importance: "core",
            importance_label: "",
            advisor_status: "",
            detail: "BLE sensor",
          },
        ],
        recommendations: [],
      },
    ],
  });
  await waitForTabReady(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  assert.equal(root.querySelectorAll(".setup-report").length, 3);
  assert.ok(root.querySelector('ha-icon[data-imp-icon="high"]'));
  assert.ok(root.querySelector('ha-icon[data-imp-icon="optional"]'));
  assert.ok(root.querySelector('ha-icon[data-imp-icon="not_needed"]'));
  assert.ok(root.querySelector('ha-icon[data-imp-icon="core"]'));
  assert.ok(root.querySelector(".badge-tier-3"));
  assert.ok(root.querySelector(".badge-tier-2"));
  assert.ok(root.querySelector(".badge-warn"));
  assert.ok(root.querySelector(".badge-info"));
  assert.ok(root.querySelector(".badge-soft"));
  assert.ok(root.querySelector(".badge-ok"));
  assert.ok(root.textContent?.includes("Skipped for open tent"));
  assert.ok(root.textContent?.includes("Full Autopilot"));
  assert.ok(root.textContent?.includes("Starter"));
  assert.ok(root.textContent?.includes("Dry Box"));
  // Recommendations sit above the capability table; flat tier legend sits below reports
  const firstReport = mustEl<HTMLElement>(root.querySelector(".setup-report"), ".setup-report");
  const recBox = mustEl<HTMLElement>(firstReport.querySelector(".setup-rec-box"), ".setup-rec-box");
  const setupTable = mustEl<HTMLElement>(firstReport.querySelector(".setup-table"), ".setup-table");
  assert.ok(Boolean(recBox.compareDocumentPosition(setupTable) & Node.DOCUMENT_POSITION_FOLLOWING));
  const tierLegend = mustEl<HTMLElement>(root.querySelector(".tier-legend"), ".tier-legend");
  assert.ok(
    Boolean(firstReport.compareDocumentPosition(tierLegend) & Node.DOCUMENT_POSITION_FOLLOWING),
  );
  // Warmup progressbar reports percentage cleanly
  const prog = mustEl<HTMLElement>(
    root.querySelector('.setup-warmup-box [role="progressbar"]'),
    "warmup progressbar",
  );
  assert.equal(prog.getAttribute("aria-valuenow"), "26");

  // Non-http hardware_recipes_url must safely fall back to DEFAULT_HARDWARE_RECIPES_URL (never javascript:)
  const footerLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>(".result-footer a"));
  assert.equal(footerLinks.length, 2);
  assert.ok(footerLinks[0].href.startsWith("https://"));
  assert.ok(footerLinks[0].href.includes("HARDWARE_RECIPES.md"));
  assert.ok(!footerLinks[0].href.startsWith("javascript:"));
  assert.ok(footerLinks[1].href.includes("00-"));
  assert.ok(footerLinks[1].querySelector(".setup-link-tail"));

  const recTarget = mustEl<HTMLElement>(
    root.getElementById("rec-0-upgrade_fan"),
    "#rec-0-upgrade_fan",
  );
  let scrolledWith: ScrollIntoViewOptions | boolean | undefined;
  recTarget.scrollIntoView = (arg?: boolean | ScrollIntoViewOptions) => {
    scrolledWith = arg;
  };
  mustEl<HTMLButtonElement>(
    root.querySelector('[data-scroll-rec="rec-0-upgrade_fan"]'),
    "scroll rec button",
  ).click();
  await card.updateComplete;
  assert.deepEqual(scrolledWith, { behavior: "smooth", block: "center" });
  assert.ok(recTarget.classList.contains("is-highlighted"));

  // Switch HA language to DE so report 1 falls back to i18n.en and report 3 falls back to top-level fields
  card.hass = {
    ...(card.hass || { states: {}, callWS: async () => ({}) as never }),
    locale: { language: "de" },
  };
  await settle(card);
  assert.ok(root.textContent?.includes("Full Autopilot"));
  assert.ok(root.textContent?.includes("BLE sensor"));

  // With 2+ tent_contexts, Tab 5 follows the global #sel-tent dropdown
  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "setup",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    tent_contexts: [
      { entry_id: "t1", name: "Main Tent", phase: "early_flower" },
      { entry_id: "t2", name: "Veg Tent", phase: "early_veg" },
    ],
    setup_advisor: [
      {
        growbox: "Main Tent",
        setup_stage: "precision",
        observed_hours: 96,
        warmup_hours: 72,
        warmup_complete: true,
        capabilities: [],
        recommendations: [
          { code: "add_leak_sensor", priority: "P0", title: "Leak sensor", reason: "Flood cutoff" },
        ],
      },
      {
        growbox: "Veg Tent",
        setup_stage: "starter",
        observed_hours: 18.5,
        warmup_hours: 72,
        warmup_complete: false,
        capabilities: [],
        recommendations: [],
      },
    ],
  });
  await settle(card);
  assert.equal(root.querySelectorAll(".setup-report").length, 1);
  assert.ok(root.querySelector(".setup-report-title")?.textContent?.includes("Main Tent"));
  assert.ok(root.textContent?.includes("1 Empfehlung"));
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".setup-report").length, 1);
  assert.ok(root.querySelector(".setup-report-title")?.textContent?.includes("Veg Tent"));
  assert.ok(root.querySelector(".setup-warmup-box"));

  // Unmatched activeTentName falls back cleanly to all reports
  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "setup",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    tent_contexts: [
      { entry_id: "t1", name: "Unknown Tent", phase: "early_flower" },
      { entry_id: "t2", name: "Other Tent", phase: "early_veg" },
    ],
    setup_advisor: [
      {
        growbox: "Main Tent",
        setup_stage: "precision",
        observed_hours: 96,
        warmup_hours: 72,
        warmup_complete: true,
        capabilities: [],
        recommendations: [
          { code: "tip_1", priority: "P2", title: "Tip 1", reason: "Reason 1" },
          { code: "tip_2", priority: "P3", title: "Tip 2", reason: "Reason 2" },
        ],
      },
      {
        growbox: "Veg Tent",
        setup_stage: "starter",
        observed_hours: 0,
        warmup_hours: 72,
        warmup_complete: false,
        capabilities: [],
        recommendations: [],
      },
    ],
  });
  await settle(card);
  assert.equal(root.querySelectorAll(".setup-report").length, 2);
  assert.ok(root.querySelector(".setup-rec-box.is-info"));

  card.remove();
});

test("Targets tab renders multi-tent deviations, live inline chips, substrate zones, and genetics/metric switches", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  const tent1: TentContext = {
    entry_id: "t_main",
    name: "Main Tent",
    phase: "early_flower",
    genetics: "photoperiod",
    is_lights_on: true,
    targets: {
      day_temp_c: [24, 26],
      night_temp_c: [19, 21],
      rh_pct: [50, 58],
      max_rh_pct: 60,
      vpd_kpa: [1.1, 1.3],
      dli: [35, 45],
      ppfd: [700, 900],
      dp_spread_c: 3.0,
      hours_on: 12,
    },
    entities: {
      status: "sensor.main_status",
      temp: "sensor.main_temp",
      rh: "sensor.main_rh",
      vpd: "sensor.main_vpd",
      dli: "sensor.main_dli",
      ppfd: "sensor.main_ppfd",
      dp_spread: "sensor.main_dp_spread",
      condensation_risk: "binary_sensor.main_cond",
      zones: [
        {
          name: "Coco Bed",
          substrate: "coco_rockwool",
          vwc: "sensor.z1_vwc",
          ec: "sensor.z1_ec",
          ph: "sensor.z1_ph",
          water_temp: "sensor.z1_water_temp",
        },
      ],
      jars: [{ name: "Jar A", rh: "sensor.jar_a_rh", burp_threshold: 64 }],
    },
  };
  const tent2: TentContext = {
    entry_id: "t_veg",
    name: "Veg Tent",
    phase: "early_veg",
    genetics: "autoflower",
    is_lights_on: true,
    entities: {
      status: "sensor.veg_status",
      temp: "sensor.veg_temp",
      rh: "sensor.veg_rh",
      vpd: "sensor.veg_vpd",
      dli: "sensor.veg_dli",
      ppfd: "sensor.veg_ppfd",
      zones: [
        {
          name: "Soil Pot",
          substrate: "soil",
          vwc: "sensor.z2_vwc",
          ph: "sensor.z2_ph",
        },
      ],
    },
  };

  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "targets",
    autoflower_hours_on: 20,
    phases: [
      ...FALLBACK_PHASES.map((p) => ({ ...p, akf_rh_cap_active: false })),
      {
        phase: "custom_stage",
        names: { en: "Custom Stage" },
        photoperiod_h: 0,
        day_temp_c: [18, 20],
        night_temp_c: [16, 18],
        target_rh_pct: [55, 60],
        leaf_vpd_kpa: null,
        dli_mol_m2_d: null,
        hard_max_rh_pct: 65,
        ppfd_18h: null,
        ppfd_12h: null,
        dew_point_spread_c: 3.0,
        default_light_pct: 0,
      },
    ],
    substrates: [
      ...FALLBACK_SUBSTRATES,
      {
        substrate: "custom_inert",
        names: {},
        veg_vwc_pct: [40, 50],
        flower_vwc_pct: [35, 45],
        pulse_seconds: 15,
        soak_minutes: 30,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "5.8–6.0", ec_veg: "1.2", ec_flower: "1.2" } },
      },
    ],
    tent_contexts: [tent1, tent2],
    active_entries: [
      {
        name: "Main Tent",
        phase: "early_flower",
        substrates: ["coco_rockwool"],
        deviations: [
          {
            key: "max_rh",
            i18n: {
              en: {
                label: "Max RH",
                configured: "68%",
                recommended: "58%",
                source: "Early Flower",
              },
            },
          },
          {
            key: "empty_dev",
            i18n: {},
          },
        ],
      },
      {
        name: "Veg Tent",
        phase: "early_veg",
        substrates: ["standard_soil"],
        deviations: [],
      },
    ],
  });

  card.hass = {
    locale: { language: "en" },
    states: {
      "sensor.main_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.main_temp": { state: "25.0", attributes: {} },
      "sensor.main_rh": { state: "64", attributes: {} },
      "sensor.main_vpd": { state: "1.22", attributes: {} },
      "sensor.main_dli": { state: "38.5", attributes: {} },
      "sensor.main_ppfd": { state: "820", attributes: {} },
      "sensor.main_dp_spread": { state: "2.6", attributes: {} },
      "binary_sensor.main_cond": { state: "off", attributes: {} },
      "sensor.z1_vwc": { state: "48.2", attributes: {} },
      "sensor.z1_ec": { state: "1.65", attributes: {} },
      "sensor.z1_ph": { state: "5.9", attributes: {} },
      "sensor.z1_water_temp": { state: "20.1", attributes: {} },
      "sensor.jar_a_rh": { state: "65.0", attributes: {} },
      "sensor.veg_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.veg_temp": { state: "24.5", attributes: {} },
      "sensor.veg_rh": { state: "65", attributes: {} },
      "sensor.veg_vpd": { state: "0.95", attributes: {} },
      "sensor.veg_dli": { state: "22.0", attributes: {} },
      "sensor.veg_ppfd": { state: "450", attributes: {} },
      "sensor.z2_vwc": { state: "55.0", attributes: {} },
      "sensor.z2_ph": { state: "6.4", attributes: {} },
    },
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  const devBox = mustEl<HTMLElement>(root.querySelector(".deviations-box"), ".deviations-box");
  assert.ok(devBox.textContent?.includes("Main Tent"));
  assert.ok(devBox.textContent?.includes("Max RH"));
  assert.ok(devBox.textContent?.includes("68%"));

  assert.ok(root.textContent?.includes("Main Tent"));
  assert.ok(root.textContent?.includes("Veg Tent"));
  assert.ok(root.textContent?.includes("Coco Bed"));
  assert.ok(root.textContent?.includes("Jar A"));

  // Live RH 64 exceeds max_rh_pct 60 -> badge-danger, and clickable live chips open more-info
  assert.ok(root.querySelector("tr.row-active .live-inline.badge-danger"));
  assert.ok(root.textContent?.includes("1.22 kPa"));
  assert.ok(root.textContent?.includes("820"));
  const openedEntities: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    openedEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  });
  mustEl<HTMLButtonElement>(
    root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.main_rh"]'),
    "clickable live RH chip",
  ).click();
  mustEl<HTMLButtonElement>(
    root.querySelector('[data-live-slot="targets-extra"] button[data-entity-id="sensor.jar_a_rh"]'),
    "clickable extra live jar chip",
  ).click();
  assert.deepEqual(openedEntities, ["sensor.main_rh", "sensor.jar_a_rh"]);

  // 60/60 checklist collapses during early_flower, toggles open on click, and stays open across live ticks
  const checklist = mustEl<HTMLDetailsElement>(
    root.querySelector("details.targets-checklist"),
    "60/60 checklist details",
  );
  assert.equal(checklist.open, false);
  mustEl<HTMLElement>(checklist.querySelector("summary"), "checklist summary").click();
  await card.updateComplete;
  assert.equal(checklist.open, true);
  card.hass = {
    ...card.hass,
    states: {
      ...card.hass.states,
      "sensor.main_temp": { state: "25.3", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.equal(checklist.open, true);

  for (const metric of ["temp", "rh", "dli", "vpd"] as const) {
    const btn = mustEl<HTMLButtonElement>(
      root.querySelector(`[data-chart-metric="${metric}"]`),
      `metric ${metric}`,
    );
    btn.click();
    await card.updateComplete;
    assert.equal(btn.getAttribute("aria-pressed"), "true");
  }

  const autoBtn = mustEl<HTMLButtonElement>(
    root.querySelector('[data-genetics="autoflower"]'),
    "autoflower btn",
  );
  autoBtn.click();
  await card.updateComplete;
  assert.equal(autoBtn.getAttribute("aria-pressed"), "true");
  assert.ok(root.textContent?.includes("20/4"));

  const photoBtn = mustEl<HTMLButtonElement>(
    root.querySelector('[data-genetics="photoperiod"]'),
    "photoperiod btn",
  );
  photoBtn.click();
  await card.updateComplete;
  assert.equal(photoBtn.getAttribute("aria-pressed"), "true");

  // Switch to tent 2 (which has no explicit targets -> tests fallback target bands on live chips)
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.ok(root.textContent?.includes("0.95 kPa"));
  assert.ok(root.textContent?.includes("450"));
  // Switching tent resets manual checklist toggle override back to phase-based default (closed in early_veg)
  assert.equal(
    mustEl<HTMLDetailsElement>(root.querySelector("details.targets-checklist"), "checklist").open,
    false,
  );

  // Confirm live-signature diff tracks zone sensors
  card.hass = {
    ...card.hass,
    states: {
      ...card.hass.states,
      "sensor.z2_vwc": { state: "59.5", attributes: {} },
    },
  };
  await card.updateComplete;
  assert.ok(root.textContent?.includes("59.5%"));

  card.setConfig({
    language: "en",
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "targets",
    active_phase: "drying",
    active_substrate: "standard_soil",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    tent_contexts: [],
  });
  await settle(card);
  assert.equal(root.querySelector(".deviations-box"), null);
  assert.ok(root.querySelectorAll("tr.row-active").length >= 2);
  // Drying phase auto-opens and highlights the 60/60 checklist
  const dryingChecklist = mustEl<HTMLDetailsElement>(
    root.querySelector("details.targets-checklist"),
    "drying checklist",
  );
  assert.equal(dryingChecklist.open, true);
  assert.ok(dryingChecklist.classList.contains("is-active"));

  card.remove();
});

test("AI Check tab handles focus input, form submit, photo button/limit/errors, busy guard, WS failures, and camera skip badges", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  let mode: "dark" | "disabled" | "empty" | "error" | "deferred" = "dark";
  const deferredResolvers: Array<(val: unknown) => void> = [];
  let wsCallCount = 0;

  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "ai_check",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    tent_contexts: [
      {
        entry_id: "ai_1",
        name: "Cure Tent",
        phase: "curing",
        ai_task_entity: "ai_task.local",
        entities: { status: "sensor.cure_status" },
      },
    ],
  });
  card.hass = {
    locale: { language: "en" },
    states: { "sensor.cure_status": { state: "optimal", attributes: {} } },
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      wsCallCount += 1;
      if (msg.type === "kraut_control/ai_upload_photo") {
        return {
          media_content_id: `media-source://kraut_control/ai_upload/p_${wsCallCount}`,
          media_content_type: "image/jpeg",
          bytes: 12,
        } as T;
      }
      if (mode === "error") {
        throw { message: "AI backend timeout" };
      }
      if (mode === "deferred") {
        return (await new Promise<unknown>((resolve) => {
          deferredResolvers.push(resolve);
        })) as T;
      }
      if (mode === "dark") {
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "dark_period_guard",
            analysis: "Dark period active.",
          },
        } as T;
      }
      if (mode === "disabled") {
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "disabled",
            analysis: "Camera disabled.",
          },
        } as T;
      }
      return { response: { camera_attached: false, analysis: "" } } as T;
    },
  };
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  // Curing phase renders drying chip and default 3 sections inside inline drawer
  assert.ok(root.querySelector('[data-ai-chip="drying"]'));
  const sourcesBtn = mustEl<HTMLButtonElement>(
    root.getElementById("btn-ai-sources"),
    "#btn-ai-sources",
  );
  assert.ok(sourcesBtn.textContent?.includes("3/3"));
  sourcesBtn.click();
  await card.updateComplete;

  const hwBox = mustEl<HTMLInputElement>(
    root.querySelector('input[data-ai-section="hardware"]'),
    "hardware checkbox",
  );
  hwBox.click();
  await card.updateComplete;
  assert.ok(sourcesBtn.textContent?.includes("2/3"));
  hwBox.click();
  await card.updateComplete;
  assert.ok(sourcesBtn.textContent?.includes("3/3"));
  mustEl<HTMLButtonElement>(root.querySelector(".ai-sources-close"), "sources close btn").click();
  await card.updateComplete;
  assert.equal(root.getElementById("ai-sources-drawer"), null);

  const focusInput = mustEl<HTMLTextAreaElement>(
    root.getElementById("in-ai-focus"),
    "#in-ai-focus",
  );
  focusInput.value = "Check cure humidity";
  focusInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(focusInput.value, "Check cure humidity");
  // Shift+Enter keeps multiline editing without triggering submit
  const wsBeforeShiftEnter = wsCallCount;
  focusInput.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, cancelable: true }),
  );
  await card.updateComplete;
  assert.equal(wsCallCount, wsBeforeShiftEnter);

  const fileInput = mustEl<HTMLInputElement>(root.getElementById("in-ai-photos"), "#in-ai-photos");
  let fileInputClicked = false;
  fileInput.click = () => {
    fileInputClicked = true;
  };
  mustEl<HTMLButtonElement>(root.getElementById("btn-ai-photo"), "#btn-ai-photo").click();
  assert.equal(fileInputClicked, true);

  const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
  Object.defineProperty(fileInput, "files", { value: [badFile], configurable: true });
  fileInput.dispatchEvent(new Event("change"));
  for (let i = 0; i < 40 && !root.querySelector('[role="alert"]'); i += 1) {
    await settle(card);
  }
  assert.ok(
    root
      .querySelector('[data-ai-photo-error="true"]')
      ?.textContent?.includes("Unsupported image type"),
  );
  assert.equal(root.querySelector('[data-ai-retry="true"]'), null);

  // Attach 4 photos at once -> capped at AI_MAX_PHOTOS (3), photo button becomes disabled
  const makeJpg = (name: string) =>
    new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], name, { type: "image/jpeg" });
  Object.defineProperty(fileInput, "files", {
    value: [makeJpg("a.jpg"), makeJpg("b.jpg"), makeJpg("c.jpg"), makeJpg("d.jpg")],
    configurable: true,
  });
  fileInput.dispatchEvent(new Event("change"));
  for (let i = 0; i < 40 && root.querySelectorAll(".ai-photo-thumb").length < 3; i += 1) {
    await settle(card);
  }
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 3);
  assert.equal(
    mustEl<HTMLButtonElement>(root.getElementById("btn-ai-photo"), "#btn-ai-photo").disabled,
    true,
  );
  // Adding another photo when already at limit is a no-op
  Object.defineProperty(fileInput, "files", { value: [makeJpg("e.jpg")], configurable: true });
  fileInput.dispatchEvent(new Event("change"));
  await new Promise((r) => setTimeout(r, 20));
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 3);

  mode = "dark";
  const form = mustEl<HTMLFormElement>(root.getElementById("form-ai-check"), "#form-ai-check");
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);
  assert.ok(root.querySelector(".ai-result-box")?.textContent?.includes("Dark period"));
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 0);

  // Reset via New chat to verify next turn-1 camera-skip badges cleanly
  mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "new chat btn").click();
  await card.updateComplete;
  mode = "disabled";
  mustEl<HTMLFormElement>(root.getElementById("form-ai-check"), "#form-ai-check").dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.ok(root.querySelector(".ai-result-box")?.textContent?.includes("Camera disabled"));

  mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "new chat btn").click();
  await card.updateComplete;
  mode = "empty";
  mustEl<HTMLFormElement>(root.getElementById("form-ai-check"), "#form-ai-check").dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.ok(root.querySelector(".ai-result-box"));

  mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "new chat btn").click();
  await card.updateComplete;
  mode = "error";
  mustEl<HTMLTextAreaElement>(root.getElementById("in-ai-focus"), "#in-ai-focus").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
  );
  await settle(card);
  assert.ok(
    root.querySelector('.kc-error-box[role="alert"]')?.textContent?.includes("AI backend timeout"),
  );
  // Retry button re-runs the AI check cleanly
  mode = "empty";
  mustEl<HTMLButtonElement>(root.querySelector("[data-ai-retry]"), "ai retry btn").click();
  await settle(card);
  assert.ok(root.querySelector(".ai-result-box"));
  assert.equal(
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-copy]"), "empty copy btn").disabled,
    true,
  );

  // Busy guard: reset to new chat so turn-1 composer & photo input are mounted
  mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "new chat before busy").click();
  await card.updateComplete;
  const busyFileInput = mustEl<HTMLInputElement>(
    root.getElementById("in-ai-photos"),
    "#in-ai-photos",
  );
  Object.defineProperty(busyFileInput, "files", {
    value: [makeJpg("busy.jpg")],
    configurable: true,
  });
  busyFileInput.dispatchEvent(new Event("change"));
  for (let i = 0; i < 40 && root.querySelectorAll(".ai-photo-thumb").length < 1; i += 1) {
    await settle(card);
  }
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

  mode = "deferred";
  const beforeCalls = wsCallCount;
  const runPromise = card._runAiCheck();
  await card.updateComplete;
  assert.ok(root.querySelector('.ai-loading-box[aria-busy="true"]'));
  assert.equal(
    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").disabled,
    true,
  );
  assert.equal(
    mustEl<HTMLTextAreaElement>(root.getElementById("in-ai-focus"), "#in-ai-focus").disabled,
    true,
  );
  await card._runAiCheck();
  const removeBtn = mustEl<HTMLButtonElement>(
    root.querySelector(".ai-photo-remove"),
    "remove photo btn",
  );
  assert.equal(removeBtn.disabled, true);
  // Directly invoke click even after clearing disabled to exercise _removeAiPhoto busy guard
  removeBtn.disabled = false;
  removeBtn.click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

  // Resolve deferred WS call (note: 1 upload call already ran before deferred analyze call)
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(wsCallCount >= beforeCalls + 2);
  deferredResolvers.shift()?.({ response: { camera_attached: false, analysis: "Done" } });
  await runPromise;
  await card.updateComplete;
  assert.ok(root.querySelector(".ai-md")?.textContent?.includes("Done"));

  // Calling _runAiCheck with no status entity returns cleanly without throwing
  card.setConfig({
    language: "en",
    locale_base_url: "/kraut_control_static/field_guide_locale",
    phases: [...FALLBACK_PHASES],
    tent_contexts: [],
  });
  await card._runAiCheck();

  card.remove();
});

test("Calculators tab handles DLI reverse mode, hour presets, all 13 sliders, edge ratios, and live telemetry sync", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "calculators",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    live_telemetry: {
      air_temp_c: 23.0,
      rh_pct: 55,
      leaf_offset_c: -1.0,
      ppfd: 680,
      hours_on: 18,
      room_temp_c: 20.5,
      room_rh_pct: 46,
    },
    tent_contexts: [
      {
        entry_id: "calc_t1",
        name: "Calc Tent",
        phase: "early_veg",
        targets: { hours_on: 18 },
        entities: {
          status: "sensor.calc_status",
          temp: "sensor.calc_temp",
          rh: "sensor.calc_rh",
          ppfd: "sensor.calc_ppfd",
          room_temp: "sensor.calc_room_temp",
          room_rh: "sensor.calc_room_rh",
        },
      },
    ],
  });
  card.hass = {
    locale: { language: "en" },
    states: {
      "sensor.calc_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.calc_temp": { state: "24.5", attributes: {} },
      "sensor.calc_rh": { state: "58", attributes: {} },
      "sensor.calc_ppfd": { state: "710", attributes: {} },
      "sensor.calc_room_temp": { state: "21.5", attributes: {} },
      "sensor.calc_room_rh": { state: "50", attributes: {} },
    },
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  const setSlider = async (id: string, value: string) => {
    const el = mustEl<HTMLInputElement>(root.getElementById(id), `#${id}`);
    el.value = value;
    el.dispatchEvent(new Event("input"));
    await card.updateComplete;
  };

  // Zero emojis / raw unicode glyphs in calculator chrome; flat workspace + segmented subnav
  assert.equal(root.querySelector(".panel-card"), null);
  assert.ok(root.querySelector(".kc-segmented.calc-subnav"));
  for (const emoji of ["☀️", "🌡️", "🌙", "💧", "↺", "✓"]) {
    assert.ok(!root.innerHTML.includes(emoji), `Unexpected glyph ${emoji} in Calculators tab`);
  }
  assert.ok(root.querySelector('[data-calc="dli"] ha-icon[icon="mdi:white-balance-sunny"]'));
  assert.ok(root.querySelector("[data-calc-live-bar] .calc-live-state.is-synced"));
  assert.equal(root.getElementById("btn-reset-live"), null);

  assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd").value, "710");
  assert.ok(root.getElementById("out-ppfd")?.textContent?.includes("µmol/m²/s"));
  assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value, "18");
  assert.ok(root.querySelector(".metric-tile.is-primary #out-dli"));
  assert.ok(root.querySelector(".calc-tip-label kc-tooltip"));
  assert.ok(root.querySelector("#out-dli-badge.calc-status-pill ha-icon"));

  mustEl<HTMLButtonElement>(root.querySelector('[data-hours="20"]'), "preset 20h").click();
  await card.updateComplete;
  assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value, "20");
  assert.ok(root.querySelector("[data-calc-live-bar] .calc-live-state.is-sim"));
  assert.ok(root.getElementById("btn-reset-live"));
  assert.ok(root.querySelector('#btn-reset-live ha-icon[icon="mdi:restore"]'));

  await setSlider("in-hours", "16");
  assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value, "16");
  // Force a non-numeric value past HTMLInputElement coercion to hit the non-finite guard
  const hoursInput = mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours");
  Object.defineProperty(hoursInput, "value", {
    value: "not-a-num",
    configurable: true,
    writable: true,
  });
  hoursInput.dispatchEvent(new Event("input"));
  delete (hoursInput as unknown as Record<string, unknown>).value;
  await card.updateComplete;

  mustEl<HTMLButtonElement>(
    root.querySelector('[data-dlimode="dli_to_ppfd"]'),
    "dli_to_ppfd btn",
  ).click();
  await card.updateComplete;
  assert.ok(root.getElementById("in-target-dli"));
  await setSlider("in-target-dli", "42");
  assert.ok(root.getElementById("out-target-dli")?.textContent?.includes("42"));
  assert.ok(root.getElementById("out-dli")?.textContent?.includes("µmol/m²/s"));

  mustEl<HTMLButtonElement>(
    root.querySelector('[data-dlimode="ppfd_to_dli"]'),
    "ppfd_to_dli btn",
  ).click();
  await card.updateComplete;
  assert.ok(root.getElementById("in-ppfd"));

  // VPD tab: no tent target badge when vpd_kpa target is omitted; leaf-offset tooltip present
  mustEl<HTMLButtonElement>(root.querySelector('[data-calc="vpd"]'), "vpd pill").click();
  await card.updateComplete;
  assert.equal(root.getElementById("out-vpd-tent-badge"), null);
  assert.ok(root.querySelector(".calc-tip-label kc-tooltip"));
  await setSlider("in-rh", "62");
  await setSlider("in-leaf-offset", "0.5");
  assert.ok(root.getElementById("out-leaf-offset")?.textContent?.includes("+0.5"));

  // Night tab: displays daytime tent basis banner with jump-to-VPD action + adjust night sliders
  mustEl<HTMLButtonElement>(root.querySelector('[data-calc="night"]'), "night pill").click();
  await card.updateComplete;
  const nightBasis = mustEl<HTMLElement>(
    root.querySelector("[data-night-basis]"),
    "[data-night-basis]",
  );
  assert.ok(nightBasis.textContent?.includes("24.5 °C"));
  assert.ok(nightBasis.textContent?.includes("62%"));
  mustEl<HTMLButtonElement>(
    root.querySelector('[data-calc-jump="vpd"]'),
    "night basis edit link",
  ).click();
  await card.updateComplete;
  assert.ok(root.querySelector('[data-calc-panel="vpd"]'));
  mustEl<HTMLButtonElement>(root.querySelector('[data-calc="night"]'), "night pill again").click();
  await card.updateComplete;
  await setSlider("in-night-temp", "18.5");
  await setSlider("in-room-temp", "28");
  await setSlider("in-room-rh", "80");
  assert.ok(root.getElementById("out-delta-ah")?.textContent?.includes("-"));

  // EC tab: PPM scale subtitles, mix-ratio legend, and extreme ratios where tapPct < 18 and roPct < 18
  mustEl<HTMLButtonElement>(root.querySelector('[data-calc="ec"]'), "ec pill").click();
  await card.updateComplete;
  assert.ok(root.textContent?.includes("US · Hanna"));
  assert.ok(root.textContent?.includes("EU · Eutech"));
  assert.ok(root.textContent?.includes("AU · Truncheon"));
  assert.ok(root.querySelector(".mix-ratio-legend"));
  await setSlider("in-ec", "2.1");
  await setSlider("in-mix-l", "25");
  // tapEc = 1.5, baseEc = 0.05 -> tapPct ~ 3% (< 18%)
  await setSlider("in-tap-ec", "1.5");
  await setSlider("in-base-ec", "0.05");
  assert.equal(root.querySelector(".mix-seg-tap")?.textContent?.trim(), "");
  assert.ok(root.querySelector(".mix-seg-ro")?.textContent?.trim().endsWith("%"));
  // tapEc = 0.4, baseEc = 0.5 -> tapPct = 100%, roPct = 0% (< 18%)
  await setSlider("in-tap-ec", "0.4");
  await setSlider("in-base-ec", "0.5");
  assert.ok(root.querySelector(".mix-seg-tap")?.textContent?.trim().endsWith("%"));
  assert.equal(root.querySelector(".mix-seg-ro")?.textContent?.trim(), "");

  card.remove();
});

test("Diagnostics tab switches zones and symptoms, renders live overlays, hides AI button when unconfigured, and handles empty locale zones", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "diagnostics",
    phases: [...FALLBACK_PHASES],
    tent_contexts: [
      {
        entry_id: "diag_t1",
        name: "No-AI Tent",
        phase: "late_flower",
        targets: { day_temp_c: [22, 24], rh_pct: [45, 50], max_rh_pct: 55, vpd_kpa: [1.2, 1.4] },
        entities: {
          status: "sensor.diag_status",
          temp: "sensor.diag_temp",
          rh: "sensor.diag_rh",
          vpd: "sensor.diag_vpd",
          condensation_risk: "binary_sensor.diag_cond",
        },
      },
    ],
  });
  card.hass = {
    locale: { language: "en" },
    states: {
      "sensor.diag_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.diag_temp": { state: "23.5", attributes: {} },
      "sensor.diag_rh": { state: "58", attributes: {} },
      "sensor.diag_vpd": { state: "1.25", attributes: {} },
      "binary_sensor.diag_cond": { state: "on", attributes: {} },
    },
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  // Without ai_task_entity, "Check with AI" button is hidden
  assert.equal(root.querySelector("[data-ask-ai-symptom]"), null);
  // Zero raw emojis or Unicode arrows in Diagnose tab
  const diagPanel = mustEl<HTMLElement>(root.querySelector(".diag-tab"), ".diag-tab");
  assert.ok(!/[⚡✨→↗]/.test(diagPanel.textContent || ""));
  // Botanical thumbnail and detail SVGs scope <defs> IDs uniquely without collisions
  assert.ok(diagPanel.querySelector(".diag-sym-thumb svg"));
  assert.ok(diagPanel.innerHTML.includes("-thumb-"));

  // Clicking a live telemetry chip dispatches Home Assistant's composed hass-more-info dialog
  const moreInfoIds: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoIds.push(detail.entityId);
  });
  const liveChipBtn = mustEl<HTMLButtonElement>(
    root.querySelector('[data-live-slot="diag-live"] button.diag-live-chip'),
    "clickable live chip",
  );
  liveChipBtn.click();
  assert.deepEqual(moreInfoIds, ["sensor.diag_vpd"]);

  mustEl<HTMLButtonElement>(root.querySelector('[data-zone="flowers"]'), "flowers zone").click();
  await card.updateComplete;
  assert.equal(
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-zone="flowers"]'),
      "flowers zone",
    ).getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(root.querySelector(".diag-sym-counter")?.textContent?.trim(), "1 / 5");
  const symBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-symptom]"));
  assert.ok(symBtns.length >= 2);
  symBtns[1].click();
  await card.updateComplete;
  assert.equal(symBtns[1].getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelector(".diag-sym-counter")?.textContent?.trim(), "2 / 5");

  mustEl<HTMLButtonElement>(root.querySelector('[data-zone="pests"]'), "pests zone").click();
  await card.updateComplete;
  assert.ok(root.querySelector('[data-live-slot="diag-live"]')?.textContent?.includes("23.5"));

  card.remove();

  // Test minimal/empty triage_zones & symptom without confused field via isolated custom locale
  const origFetch = globalThis.fetch;
  try {
    const baseEn = (await (
      await origFetch("/kraut_control_static/field_guide_locale/en.json")
    ).json()) as FieldGuideLocale;
    const minimalLocaleNoZones = {
      ...baseEn,
      decimal_sep: "",
      triage_zones: [],
      chapters: [],
      glossary: [],
      glossary_file: "",
      number_locale: "",
      ui: {
        ...baseEn.ui,
        ai_prompts: {},
        tabs: { ...baseEn.ui.tabs, calculators: "" },
      },
    };
    const minimalLocaleEmptySyms = {
      ...minimalLocaleNoZones,
      triage_zones: [
        { id: "empty_zone", label: "Empty", symptoms: [] },
        {
          id: "plain_zone",
          label: "Plain",
          symptoms: [
            {
              id: "plain_sym",
              label: "Plain Leaf",
              cause: "Plain Cause",
              tag: "Info",
              why: "Because",
              check: ["Step 1"],
              action: "Do something",
              chapter: "01.md",
            },
          ],
        },
      ],
      chapters: [{ num: "01", title: "Basics", file: "01.md" }],
      glossary: [
        { term: "Beta", cat: "Climate", def: "Def B", file: "01.md" },
        { term: "Alpha", cat: "Water", def: "Def A", file: "01.md" },
      ],
    };

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/custom_empty_zones/")) {
        return { ok: true, status: 200, json: async () => minimalLocaleNoZones } as Response;
      }
      if (url.includes("/custom_empty_syms/")) {
        return { ok: true, status: 200, json: async () => minimalLocaleEmptySyms } as Response;
      }
      return origFetch(input);
    }) as typeof fetch;

    const c1 = document.createElement("kraut-control-field-guide-card") as InstanceType<
      typeof KrautControlFieldGuideCard
    >;
    document.body.appendChild(c1);
    c1.setConfig({
      language: "en",
      locale_base_url: "/custom_empty_zones",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [
        {
          entry_id: "m1",
          name: "Min Tent",
          phase: "early_veg",
          ai_task_entity: "ai_task.local",
          entities: { status: "sensor.m1_status" },
        },
        {
          entry_id: "m_no_ai",
          name: "",
          phase: "early_veg",
        },
      ],
      setup_advisor: [{ growbox: "Min Tent", observed_hours: 0, warmup_complete: false }],
    });
    c1.hass = {
      locale: { language: "en" },
      states: { "sensor.m1_status": { state: "optimal", attributes: {} } },
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/ai_upload_photo") {
          return {
            media_content_id: "media-source://kraut_control/ai_upload/min_1",
            media_content_type: "image/jpeg",
            bytes: 10,
          } as T;
        }
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "disabled",
            user_photos_attached: 1,
            analysis: "Minimal check OK",
          },
        } as T;
      },
    };
    await settle(c1);
    const r1 = mustEl<ShadowRoot>(c1.shadowRoot, "c1 shadowRoot");
    assert.equal(r1.querySelector(".result-box"), null);

    // Exercise AI check fallback strings with stripped ui locale and unnamed non-AI tent
    mustEl<HTMLButtonElement>(r1.getElementById("tab-ai_check"), "c1 ai tab").click();
    await c1.updateComplete;
    assert.equal(r1.querySelector(".ai-chips-row"), null);
    mustEl<HTMLButtonElement>(r1.getElementById("btn-ai-sources"), "c1 sources btn").click();
    await c1.updateComplete;
    mustEl<HTMLInputElement>(
      r1.querySelector('input[data-ai-section="hardware"]'),
      "c1 hw box",
    ).click();
    await c1.updateComplete;
    const c1FileIn = mustEl<HTMLInputElement>(r1.getElementById("in-ai-photos"), "c1 file input");
    const minJpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "min.jpg", {
      type: "image/jpeg",
    });
    Object.defineProperty(c1FileIn, "files", { value: [minJpg], configurable: true });
    c1FileIn.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 30));
    await c1.updateComplete;
    await c1._runAiCheck();
    await c1.updateComplete;
    assert.ok(r1.querySelector(".ai-result-box")?.textContent?.includes("+1 photo(s)"));
    const c1TentSel = mustEl<HTMLSelectElement>(r1.getElementById("sel-tent"), "c1 tent sel");
    c1TentSel.value = "1";
    c1TentSel.dispatchEvent(new Event("change"));
    await c1.updateComplete;
    assert.ok(r1.textContent?.includes("Growbox"));

    mustEl<HTMLButtonElement>(r1.getElementById("tab-calculators"), "c1 calc tab").click();
    await c1.updateComplete;
    mustEl<HTMLButtonElement>(r1.querySelector('[data-calc="ec"]'), "c1 ec pill").click();
    await c1.updateComplete;
    mustEl<HTMLButtonElement>(r1.getElementById("tab-targets"), "c1 targets tab").click();
    await c1.updateComplete;
    mustEl<HTMLButtonElement>(r1.getElementById("tab-setup"), "c1 setup tab").click();
    await c1.updateComplete;
    mustEl<HTMLButtonElement>(r1.getElementById("tab-chapters"), "c1 chapters tab").click();
    await c1.updateComplete;
    assert.ok(r1.querySelector("[data-search-results]")?.textContent?.trim());
    c1.remove();

    window.sessionStorage?.clear?.();
    const c2 = document.createElement("kraut-control-field-guide-card") as InstanceType<
      typeof KrautControlFieldGuideCard
    >;
    document.body.appendChild(c2);
    c2.setConfig({
      language: "en",
      locale_base_url: "/custom_empty_syms",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [
        {
          entry_id: "m2",
          name: "Plain Tent",
          phase: "early_veg",
          ai_task_entity: "ai_task.local",
          entities: { status: "sensor.m2_status" },
        },
      ],
    });
    await settle(c2);
    const r2 = mustEl<ShadowRoot>(c2.shadowRoot, "c2 shadowRoot");
    // First zone has empty symptoms -> renders nothing
    assert.equal(r2.querySelector(".result-box"), null);

    // Switch to plain_zone (symptom without confused field, and ask-ai button without ai_prompts)
    window.sessionStorage?.setItem(
      "kraut_control_field_guide_state_v1",
      JSON.stringify({ zoneId: "plain_zone", symptomId: "plain_sym" }),
    );
    const c3 = document.createElement("kraut-control-field-guide-card") as InstanceType<
      typeof KrautControlFieldGuideCard
    >;
    document.body.appendChild(c3);
    c3.setConfig({
      language: "en",
      locale_base_url: "/custom_empty_syms",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [
        {
          entry_id: "m3",
          name: "Plain Tent",
          phase: "early_veg",
          ai_task_entity: "ai_task.local",
          entities: { status: "sensor.m3_status" },
        },
      ],
    });
    await settle(c3);
    const r3 = mustEl<ShadowRoot>(c3.shadowRoot, "c3 shadowRoot");
    assert.ok(r3.querySelector(".result-title")?.textContent?.includes("Plain Cause"));
    // Clicking empty_zone pill triggers onSelectZone with empty firstSymptomId fallback
    mustEl<HTMLButtonElement>(
      r3.querySelector('[data-zone="empty_zone"]'),
      "empty_zone pill",
    ).click();
    await c3.updateComplete;
    assert.equal(r3.querySelector(".result-box"), null);
    c2.remove();
    c3.remove();

    // Verify Ask AI button uses buildSymptomPromptText fallback when ai_prompts is undefined
    window.sessionStorage?.setItem(
      "kraut_control_field_guide_state_v1",
      JSON.stringify({ zoneId: "plain_zone", symptomId: "plain_sym" }),
    );
    const c4 = document.createElement("kraut-control-field-guide-card") as InstanceType<
      typeof KrautControlFieldGuideCard
    >;
    document.body.appendChild(c4);
    c4.setConfig({
      language: "en",
      locale_base_url: "/custom_empty_syms",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [
        {
          entry_id: "m4",
          name: "Plain Tent",
          phase: "early_veg",
          ai_task_entity: "ai_task.local",
          entities: { status: "sensor.m4_status" },
        },
      ],
    });
    await settle(c4);
    const r4 = mustEl<ShadowRoot>(c4.shadowRoot, "c4 shadowRoot");
    mustEl<HTMLButtonElement>(r4.querySelector("[data-ask-ai-symptom]"), "ask ai btn").click();
    await c4.updateComplete;
    assert.equal(
      mustEl<HTMLInputElement>(r4.getElementById("in-ai-focus"), "#in-ai-focus").value,
      "Plain Cause (Plain Leaf)",
    );
    // Exercise chapters/glossary fallbacks when optional locale fields are omitted
    mustEl<HTMLButtonElement>(r4.getElementById("tab-chapters"), "c4 chapters tab").click();
    await c4.updateComplete;
    assert.equal(r4.querySelectorAll(".chapter-row").length, 1);
    mustEl<HTMLButtonElement>(r4.querySelector('[data-hbmode="glossary"]'), "c4 glossary").click();
    await c4.updateComplete;
    assert.equal(r4.querySelectorAll("[data-glossary-term]").length, 2);
    c4.remove();
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Chapters & Glossary tab switches modes, resets category pills, and handles empty search results", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  card.setConfig({
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "chapters",
    phases: [...FALLBACK_PHASES],
    tent_contexts: [],
  });
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  const searchInput = mustEl<HTMLInputElement>(root.getElementById("in-search"), "#in-search");

  // No raw "↗" arrow symbols anywhere in redesigned Chapters & Glossary markup
  assert.ok(!root.innerHTML.includes("↗"));
  assert.equal(root.querySelector("[data-search-clear]"), null);
  assert.equal(
    root.querySelector('[data-chapter-num="00"] .chapter-icon-wrap ha-icon')?.getAttribute("icon"),
    "mdi:floor-plan",
  );
  assert.equal(
    root.querySelector('[data-chapter-num="03"] .chapter-icon-wrap ha-icon')?.getAttribute("icon"),
    "mdi:thermometer-water",
  );
  assert.equal(
    root.querySelector('[data-chapter-num="10"] .chapter-icon-wrap ha-icon')?.getAttribute("icon"),
    "mdi:function-variant",
  );

  searchInput.value = "zzznonexistentchapter999";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".chapter-row").length, 0);
  assert.ok(root.querySelector("[data-search-count]")?.textContent?.includes("0 / 11"));
  assert.ok(root.querySelector("[data-search-clear]"));
  assert.ok(root.querySelector("[data-search-reset]"));

  // Empty-state reset in Chapters mode clears search and restores all 11 chapters
  mustEl<HTMLButtonElement>(root.querySelector("[data-search-reset]"), "chapters reset").click();
  await card.updateComplete;
  assert.equal(searchInput.value, "");
  assert.equal(root.querySelectorAll(".chapter-row").length, 11);

  // Search clear button clears query in place
  searchInput.value = "zzznonexistentchapter999";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  mustEl<HTMLButtonElement>(root.querySelector('[data-hbmode="glossary"]'), "glossary btn").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 0);
  assert.ok(root.querySelector("[data-search-count]")?.textContent?.includes("0 / 80"));
  assert.ok(!root.innerHTML.includes("↗"));

  mustEl<HTMLButtonElement>(root.querySelector("[data-search-clear]"), "clear search btn").click();
  await card.updateComplete;
  assert.equal(searchInput.value, "");
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 80);
  // In "All" view, category badges render on rows and precise Ch. NN / Glossary labels appear
  assert.equal(root.querySelectorAll(".hb-cat-badge").length, 80);
  const vpdRow = mustEl<HTMLElement>(
    root.querySelector('[data-glossary-term="Leaf VPD (kPa)"]'),
    "Leaf VPD row",
  );
  assert.ok(vpdRow.querySelector(".glossary-row-link")?.textContent?.includes("Ch. 03"));
  const advisorRow = mustEl<HTMLElement>(
    root.querySelector('[data-glossary-term="Advisor / Shadow Mode"]'),
    "Advisor row",
  );
  assert.ok(advisorRow.querySelector(".glossary-row-link")?.textContent?.includes("Glossary"));

  // Selecting a category hides redundant per-row category badges
  mustEl<HTMLButtonElement>(root.querySelector('[data-glossary-cat="0"]'), "cat 0 pill").click();
  await card.updateComplete;
  assert.ok(root.querySelectorAll("[data-glossary-term]").length < 80);
  assert.equal(root.querySelectorAll(".hb-cat-badge").length, 0);

  // Empty-state reset in Glossary mode clears BOTH search and category filter
  searchInput.value = "zzznomatch";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 0);
  mustEl<HTMLButtonElement>(root.querySelector("[data-search-reset]"), "glossary reset").click();
  await card.updateComplete;
  assert.equal(searchInput.value, "");
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 80);
  assert.equal(root.querySelectorAll(".hb-cat-badge").length, 80);

  // Exercise mobile category strip scroll buttons, scroll event, and scrollIntoView
  const catStrip = mustEl<HTMLElement>(root.querySelector(".glossary-cat-pills"), "cat strip");
  Object.defineProperty(catStrip, "scrollWidth", { value: 900, configurable: true });
  Object.defineProperty(catStrip, "clientWidth", { value: 300, configurable: true });
  let scrollIntoViewCalled = false;
  const cat0Btn = mustEl<HTMLButtonElement>(root.querySelector('[data-glossary-cat="0"]'), "cat0");
  cat0Btn.scrollIntoView = () => {
    scrollIntoViewCalled = true;
  };
  cat0Btn.click();
  await card.updateComplete;
  assert.equal(scrollIntoViewCalled, true);

  let scrollByLeft: number | null = null;
  catStrip.scrollBy = (opts?: ScrollToOptions | number) => {
    scrollByLeft = typeof opts === "number" ? opts : (opts?.left ?? 0);
  };
  mustEl<HTMLButtonElement>(root.querySelector(".hb-cat-scroll-right"), "cat scroll right").click();
  assert.ok(scrollByLeft !== null && scrollByLeft > 0);
  // Also exercise fallback when scrollBy is unavailable
  (catStrip as unknown as { scrollBy?: unknown }).scrollBy = undefined;
  catStrip.scrollLeft = 200;
  mustEl<HTMLButtonElement>(root.querySelector(".hb-cat-scroll-left"), "cat scroll left").click();
  assert.ok(catStrip.scrollLeft < 200);
  catStrip.dispatchEvent(new Event("scroll"));

  mustEl<HTMLButtonElement>(
    root.querySelector('[data-glossary-cat="all"]'),
    "cat all pill",
  ).click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 80);

  mustEl<HTMLButtonElement>(root.querySelector('[data-hbmode="chapters"]'), "chapters btn").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".chapter-row").length, 11);

  card.remove();
});

test("Field Guide card handles keyboard navigation, sizing APIs, session restore edge cases, locale fallback, and WS hydration errors/stale guards", async () => {
  // 1. Malformed sessionStorage JSON & non-object JSON are ignored safely
  window.sessionStorage?.setItem("kraut_control_field_guide_state_v1", "{bad-json");
  const badCard = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  assert.equal(badCard.getCardSize(), 7);
  assert.deepEqual(badCard.getGridOptions(), { columns: "full", rows: "auto", min_columns: 6 });

  window.sessionStorage?.setItem("kraut_control_field_guide_state_v1", "null");
  const nullCard = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  assert.equal(nullCard.getCardSize(), 7);

  // 2. Session restore with stale indices, partial calc fields, and per-tent AI errors
  window.sessionStorage?.setItem(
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

  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);
  card.setConfig({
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
  });
  // Setting hass to null exercises _computeLiveSignature(null)
  card.hass = null;
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  // Restored "setup" tab is unavailable without setup_advisor -> falls back to "diagnostics"
  assert.equal(
    mustEl<HTMLButtonElement>(
      root.getElementById("tab-diagnostics"),
      "#tab-diagnostics",
    ).getAttribute("aria-selected"),
    "true",
  );
  // Stale selectedTentIdx (99) was clamped to 0, and docs_base_url sanitized to GitHub default
  assert.equal(mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent").value, "0");
  const chapterLink = mustEl<HTMLAnchorElement>(
    root.querySelector(".diag-result-footer a.diag-chapter-link"),
    "chapter link",
  );
  assert.ok(chapterLink.href.startsWith("https://github.com/"));

  // Invalid tent select value is ignored
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  Object.defineProperty(tentSel, "value", { value: "-1", configurable: true, writable: true });
  tentSel.dispatchEvent(new Event("change"));
  delete (tentSel as unknown as Record<string, unknown>).value;
  await card.updateComplete;

  // Keyboard navigation on tablist: ArrowRight, ArrowLeft (wrap), End, Home, and ignored key
  const diagTab = mustEl<HTMLButtonElement>(
    root.getElementById("tab-diagnostics"),
    "#tab-diagnostics",
  );
  diagTab.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await card.updateComplete;
  assert.equal(diagTab.getAttribute("aria-selected"), "true");

  diagTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await card.updateComplete;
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
  await card.updateComplete;
  assert.equal(
    mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").getAttribute(
      "aria-selected",
    ),
    "true",
  );

  mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
  );
  await card.updateComplete;
  assert.equal(diagTab.getAttribute("aria-selected"), "true");

  diagTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await card.updateComplete;
  assert.equal(
    mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").getAttribute(
      "aria-selected",
    ),
    "true",
  );

  // Scoped growbox change in setConfig triggers _restoreSessionState for the new scope
  window.sessionStorage?.setItem(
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
  await settle(card);
  assert.equal(mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent").value, "1");
  card.remove();

  // 3. Non-EN locale 404 falls back cleanly to EN locale
  window.sessionStorage?.clear?.();
  const origFetch = globalThis.fetch;
  try {
    const fetchedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      fetchedUrls.push(url);
      if (url.endsWith("/es.json")) {
        return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
      }
      if (url.includes("/locale_fallback_test/en.json")) {
        return origFetch("/kraut_control_static/field_guide_locale/en.json");
      }
      return origFetch(input);
    }) as typeof fetch;

    const fbCard = document.createElement("kraut-control-field-guide-card") as InstanceType<
      typeof KrautControlFieldGuideCard
    >;
    document.body.appendChild(fbCard);
    fbCard.setConfig({
      language: "es",
      available_locales: ["es", "en"],
      locale_base_url: "/locale_fallback_test",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [],
    });
    await settle(fbCard);
    assert.ok(fetchedUrls.some((u) => u.endsWith("/es.json")));
    assert.ok(fetchedUrls.some((u) => u.endsWith("/en.json")));
    assert.ok(fbCard.shadowRoot?.textContent?.includes("Kraut Field Guide"));
    fbCard.remove();
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. WS hydration: setConfig after hass, stale resolve/reject guards, and WS error fallback
  window.sessionStorage?.clear?.();
  const hydCard = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(hydCard);

  const pendingResolvers: Array<{
    resolve: (v: unknown) => void;
    reject: (e: unknown) => void;
  }> = [];
  hydCard.hass = {
    language: "en",
    states: {},
    callWS: async <T = unknown>(): Promise<T> =>
      (await new Promise<unknown>((resolve, reject) => {
        pendingResolvers.push({ resolve, reject });
      })) as T,
  };

  // Setting hass on unhydrated card starts hydration #1
  assert.equal(pendingResolvers.length, 1);

  // Zero-config setConfig supersedes #1 -> starts hydration #2
  hydCard.setConfig({ type: "custom:kraut-control-field-guide-card", growbox: "Box B" });
  assert.equal(pendingResolvers.length, 2);

  // Resolving stale #1 must be ignored
  pendingResolvers[0].resolve({
    language: "en",
    tent_contexts: [{ entry_id: "stale", name: "Stale Tent", phase: "early_veg" }],
  });
  await new Promise((r) => setTimeout(r, 10));

  // Next setConfig supersedes #2 -> starts hydration #3
  hydCard.setConfig({ type: "custom:kraut-control-field-guide-card", growbox: "Box C" });
  assert.equal(pendingResolvers.length, 3);

  // Rejecting stale #2 must be ignored
  pendingResolvers[1].reject(new Error("stale failure"));
  await new Promise((r) => setTimeout(r, 10));

  // Rejecting current #3 falls back cleanly to built-in FALLBACK_PHASES
  pendingResolvers[2].reject(new Error("ws offline"));
  await settle(hydCard);
  assert.ok(hydCard.shadowRoot?.textContent?.includes("Kraut Field Guide"));

  // Calling setConfig with hass missing callWS does not crash
  hydCard.hass = { language: "en", states: {} } as unknown as HomeAssistant;
  hydCard.setConfig({ type: "custom:kraut-control-field-guide-card" });
  await settle(hydCard);

  hydCard.remove();
});

test("R14 regressions: disconnect cleanup, reconnect recovery, clamped sessionStorage, offline auto PPFD, and A11y", async () => {
  window.sessionStorage?.clear?.();
  // Seed corrupt/out-of-bounds session state before mounting
  window.sessionStorage?.setItem?.(
    "kraut_control_field_guide_state_v1:r14_box",
    JSON.stringify({
      tab: "calculators",
      calcKind: "dli",
      dliMode: "dli_to_ppfd",
      calcDirty: true,
      _hours: 0,
      _rh: -50,
      _mixLiters: -10,
      aiStateByTent: {
        r14_entry: {
          focus: "check",
          result: "corrupt-non-object",
          error: null,
          selectedSections: ["live_climate"],
        },
      },
    }),
  );

  let wsAttempt = 0;
  const pending: { resolve: ((val: FieldGuideConfig) => void) | null } = { resolve: null };
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);
  card.setConfig({
    type: "custom:kraut-control-field-guide-card",
    growbox: "r14_box",
    locale_base_url: "/kraut_control_static/field_guide_locale",
  });
  card.hass = {
    language: "en",
    states: {},
    callWS: async <T = unknown>(): Promise<T> => {
      wsAttempt += 1;
      if (wsAttempt === 1) {
        throw new Error("temporary ws failure");
      }
      if (wsAttempt === 2) {
        return (await new Promise<FieldGuideConfig>((resolve) => {
          pending.resolve = resolve;
        })) as T;
      }
      return {
        language: "en",
        autoflower_hours_on: 20,
        tent_contexts: [
          {
            entry_id: "r14_entry",
            name: "R14 Box",
            phase: "early_flower",
            genetics: "autoflower",
            ai_task_entity: "ai_task.local",
            entities: { status: "sensor.r14_status" },
          },
        ],
      } as T;
    },
  };
  await settle(card);
  assert.equal(wsAttempt, 1);

  // Additional hass ticks do not spam retries until reconnect
  card.hass = { ...card.hass!, states: { "sensor.other": { state: "1" } } };
  await settle(card);
  assert.equal(wsAttempt, 1);

  // Disconnect & reconnect retries hydration (#2), then disconnect cancels in-flight #2
  card.remove();
  document.body.appendChild(card);
  assert.equal(wsAttempt, 2);
  card.remove();
  pending.resolve?.({
    language: "en",
    tent_contexts: [{ entry_id: "ignored", name: "Should Be Ignored" }],
  });
  await new Promise((r) => setTimeout(r, 15));

  // Reconnect triggers #3 and hydrates cleanly
  document.body.appendChild(card);
  await settle(card);
  assert.equal(wsAttempt, 3);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  // Corrupt _hours: 0 was clamped to 6 -> no Infinity in calculator output
  assert.ok(!root.textContent?.includes("Infinity"));
  assert.equal(root.getElementById("out-hours")?.textContent?.trim(), "6 h");

  const tablist = mustEl<HTMLElement>(root.querySelector('[role="tablist"]'), "tablist");
  assert.ok((tablist.getAttribute("aria-label") || "").length > 0);

  // Offline FALLBACK_PHASES at autoflower_hours_on=20: 40..50 DLI @ 20h -> 556..694 PPFD
  mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
  await card.updateComplete;
  assert.ok(root.textContent?.includes("20/4"));
  assert.ok(root.textContent?.includes("556–694"), "Expected 20h auto PPFD fallback 556–694");

  // AI Check tab: Escape closes open inline #ai-sources-drawer and corrupt session result was discarded
  mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
  await card.updateComplete;
  assert.equal(root.querySelector(".ai-md"), null);
  const sourcesToggle = mustEl<HTMLButtonElement>(
    root.getElementById("btn-ai-sources"),
    "btn-ai-sources",
  );
  sourcesToggle.click();
  await card.updateComplete;
  const drawer = mustEl<HTMLElement>(root.getElementById("ai-sources-drawer"), "ai-sources-drawer");
  drawer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await card.updateComplete;
  assert.equal(root.getElementById("ai-sources-drawer"), null);
  assert.equal(sourcesToggle.getAttribute("aria-expanded"), "false");

  const firstChip = root.querySelector<HTMLButtonElement>(".ai-chip");
  assert.ok(firstChip);
  assert.equal(firstChip.getAttribute("aria-pressed"), "false");

  // Setting hass = null cleans up without throwing
  card.hass = null;
  assert.equal(card.hass, null);

  card.remove();
});

test("Field Guide shell renders HA-native header, MDI underline tabs, scroll chevrons, skeleton, and localized error box", async () => {
  window.sessionStorage?.clear?.();
  const origFetch = globalThis.fetch;
  const origRO = globalThis.ResizeObserver;
  let roObserved = 0;
  let roDisconnected = 0;
  const roHolder: { cbs: Array<() => void> } = { cbs: [] };
  globalThis.ResizeObserver = class MockResizeObserver {
    constructor(cb: () => void) {
      roHolder.cbs.push(cb);
    }
    observe(): void {
      roObserved += 1;
    }
    disconnect(): void {
      roDisconnected += 1;
    }
    unobserve(): void {}
  } as unknown as typeof ResizeObserver;

  try {
    // 1. Loading skeleton (DE) with aria-busy before locale resolves
    const fetchHolder: { resolve: ((res: Response) => void) | null } = { resolve: null };
    globalThis.fetch = (async () =>
      new Promise<Response>((resolve) => {
        fetchHolder.resolve = resolve;
      })) as typeof fetch;

    const loadCard = new KrautControlFieldGuideCard();
    loadCard.setConfig({
      language: "de",
      locale_base_url: "/__shell_test_loading",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
    });
    document.body.appendChild(loadCard);
    await loadCard.updateComplete;
    const skel = loadCard.shadowRoot?.querySelector<HTMLElement>(".kc-skeleton");
    assert.ok(skel, "expected .kc-skeleton while locale is loading");
    assert.equal(skel.getAttribute("aria-busy"), "true");
    assert.ok(skel.getAttribute("aria-label")?.includes("Kraut-Praxis-Guide"));
    loadCard.remove();
    fetchHolder.resolve?.({ ok: false, status: 500, json: async () => ({}) } as Response);

    // 2. Locale error box in DE with mdi:alert-outline and .kc-retry-btn
    globalThis.fetch = (async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    })) as unknown as typeof fetch;

    const errCard = new KrautControlFieldGuideCard();
    errCard.setConfig({
      language: "de",
      locale_base_url: "/__shell_test_error_de",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
    });
    document.body.appendChild(errCard);
    await new Promise((r) => setTimeout(r, 25));
    await errCard.updateComplete;
    const errBox = errCard.shadowRoot?.querySelector<HTMLElement>('.kc-error-box[role="alert"]');
    assert.ok(errBox, "expected .kc-error-box on locale load error");
    assert.ok(errBox.textContent?.includes("Praxis-Guide-Übersetzungen"));
    assert.ok(errBox.querySelector('ha-icon[icon="mdi:alert-outline"]'));
    const retryBtn = errBox.querySelector<HTMLButtonElement>(".kc-retry-btn");
    assert.ok(retryBtn);
    assert.ok(retryBtn.textContent?.includes("Erneut versuchen"));
    errCard.remove();

    // 3. Loaded shell: MDI header icon, 6 MDI underline tabs without raw emojis, scroll chevrons, footer links
    globalThis.fetch = origFetch;
    const card = new KrautControlFieldGuideCard();
    card.setConfig({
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
    });
    document.body.appendChild(card);
    await settle(card);

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.ok(root.querySelector('.fg-title ha-icon[icon="mdi:book-open-variant"]'));
    assert.equal(root.querySelector(".subtitle"), null);
    assert.equal(root.querySelector(".lang-switch"), null);

    const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>(".tab-btn"));
    assert.equal(tabs.length, 6);
    for (const tab of tabs) {
      assert.ok(tab.querySelector("ha-icon"), `expected MDI icon on ${tab.id}`);
      assert.ok(!tab.textContent?.includes("✨"), `unexpected raw emoji in ${tab.id}`);
    }

    // Footer external links include mdi:open-in-new
    const footerIcons = root.querySelectorAll(
      '.card-footer .footer-link ha-icon[icon="mdi:open-in-new"]',
    );
    assert.equal(footerIcons.length, 2);

    // Tab scroll overflow & chevron buttons (scrollBy + fallback scrollLeft)
    assert.ok(roObserved >= 1, "expected ResizeObserver attached to .tab-bar");
    const wrap = mustEl<HTMLElement>(root.querySelector(".fg-tab-bar-wrap"), ".fg-tab-bar-wrap");
    const bar = mustEl<HTMLElement>(root.querySelector(".tab-bar"), ".tab-bar");
    Object.defineProperty(bar, "scrollWidth", { value: 640, configurable: true });
    Object.defineProperty(bar, "clientWidth", { value: 320, configurable: true });
    bar.scrollLeft = 0;
    for (const cb of roHolder.cbs) cb();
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
    (bar as unknown as { scrollBy?: unknown }).scrollBy = undefined;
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

    (symList as unknown as { scrollBy?: unknown }).scrollBy = undefined;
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
  } finally {
    globalThis.fetch = origFetch;
    globalThis.ResizeObserver = origRO;
  }
});

test("Field Guide lazy-loads tab chunks with skeleton, isolates chunk errors with Retry, and waits for AI Check before focusing", async () => {
  window.sessionStorage?.clear?.();
  const origLoaders = KrautControlFieldGuideCard._tabLoaders;
  KrautControlFieldGuideCard._resetTabModuleCache();

  const makeDeferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };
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
    ...origLoaders,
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

  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  try {
    card.setConfig({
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
    });
    card.hass = {
      locale: { language: "en" },
      states: { "sensor.lazy_status": { state: "optimal", attributes: { is_lights_on: true } } },
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    };
    await waitForTabReady(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // 1. Clicking Calculators shows height-matched skeleton while chunk is pending
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
    await card.updateComplete;
    assert.equal(calcCalls, 1);
    const skel = root.querySelector('.fg-tab-skeleton[role="status"][aria-busy="true"]');
    assert.ok(skel, "Expected loading skeleton while calculators chunk is pending");

    // Resolving the chunk renders Calculators; revisiting reuses module cache (no second load)
    calcDeferred.resolve(realCalcMod);
    await waitForTabReady(card);
    assert.ok(root.querySelector('[data-chart-slot="dli"]'));

    mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
    await card.updateComplete;
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
    await card.updateComplete;
    assert.equal(calcCalls, 1);
    assert.ok(root.querySelector('[data-chart-slot="dli"]'));

    // 2. Failing Chapters chunk renders error + Retry without breaking other tabs
    mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
    for (let i = 0; i < 30 && !root.querySelector(".fg-tab-error"); i += 1) {
      await settle(card);
    }
    assert.equal(chaptersCalls, 1);
    assert.ok(root.querySelector(".fg-tab-error")?.textContent?.includes("chunk 503 offline"));

    // Switching away and back does not auto-spam retries until user clicks Retry
    mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
    await card.updateComplete;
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
    await waitForTabReady(card);
    assert.equal(chaptersCalls, 2);
    assert.equal(Boolean(root.querySelector(".fg-tab-error")), false);
    assert.equal(root.querySelectorAll(".chapter-row").length, 11);

    // 3. Symptom -> AI Check handoff loads deferred ai_check chunk and focuses #in-ai-focus
    mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
    await card.updateComplete;
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ask-ai-symptom]"),
      "ask AI about symptom button",
    ).click();
    await card.updateComplete;
    assert.ok(root.querySelector(".fg-tab-skeleton"));

    let focused = false;
    aiDeferred.resolve(realAiMod);
    await waitForTabReady(card);
    const aiInput = mustEl<HTMLTextAreaElement>(root.getElementById("in-ai-focus"), "#in-ai-focus");
    assert.ok(aiInput.value.length > 0);
    aiInput.focus = () => {
      focused = true;
    };
    // Triggering handoff again from Diagnostics while ai_check is cached focuses immediately
    mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
    await card.updateComplete;
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ask-ai-symptom]"),
      "ask AI about symptom button",
    ).click();
    await settle(card);
    const aiInputCached = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-focus"),
      "#in-ai-focus",
    );
    assert.ok(aiInputCached.value.length > 0 || focused);
  } finally {
    card.remove();
    KrautControlFieldGuideCard._tabLoaders = origLoaders;
    KrautControlFieldGuideCard._resetTabModuleCache();
  }
});

test("My Setup Settings Finder (#26 Stage 0) starts collapsed, filters bilingual/multi-token queries, and resets cleanly", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);

  try {
    card.setConfig({
      language: "de",
      initial_tab: "setup",
      settings_view_path: "/kraut-control/settings",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      tent_contexts: [
        {
          entry_id: "tent_setup",
          name: "Blütezelt",
          phase: "early_flower",
          genetics: "photoperiod",
          is_lights_on: true,
          targets: {},
          entities: {},
        },
      ],
      setup_advisor: [
        {
          growbox: "Blütezelt",
          setup_stage: "starter",
          observed_hours: 12,
          warmup_hours: 72,
          warmup_complete: false,
          capabilities: [
            {
              subsystem: "exhaust",
              label: "Abluft",
              tier: "variable",
              tier_code: "T4",
              tier_label: "Stufenlos",
              importance: "core",
              importance_label: "Kern",
              detail: "fan.abluft",
            },
          ],
          recommendations: [],
        },
      ],
    });
    card.hass = {
      language: "de",
      states: {},
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    };
    await waitForTabReady(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Collapsed by default so My Setup remains compact
    const details = mustEl<HTMLDetailsElement>(root.querySelector(".setup-where-box"), "where box");
    assert.equal(details.open, false);
    assert.ok(
      mustEl(root.querySelector(".setup-where-title"), "where title").textContent?.includes(
        "Wo finde ich welche Einstellung?",
      ),
    );

    // Expanding opens the full 15-entry map with semantic source badges
    mustEl<HTMLElement>(root.querySelector(".setup-where-summary"), "where summary").click();
    await card.updateComplete;
    assert.equal(details.open, true);
    assert.equal(root.querySelectorAll(".setup-where-item").length, 15);
    assert.equal(
      mustEl(root.querySelector("[data-where-count]"), "where count").textContent?.trim(),
      "15 / 15",
    );
    assert.ok(root.querySelector(".setup-where-source.src-hub"));
    assert.ok(root.querySelector(".setup-where-source.src-live"));
    assert.ok(root.querySelector(".setup-where-source.src-options"));
    assert.ok(root.querySelector(".setup-where-source.src-reconfigure"));
    assert.ok(root.querySelector(".setup-where-source.src-subentry"));
    assert.ok(root.querySelector(".setup-where-source.src-dashboard"));

    // Source filter chip filters to Settings Hub items and toggles back cleanly
    const hubChip = mustEl<HTMLButtonElement>(
      root.querySelector('[data-where-source-filter="settings_hub"]'),
      "settings_hub filter chip",
    );
    hubChip.click();
    await card.updateComplete;
    assert.equal(hubChip.getAttribute("aria-pressed"), "true");
    const hubOnlyCount = root.querySelectorAll(".setup-where-item").length;
    assert.ok(hubOnlyCount >= 3 && hubOnlyCount < 15);
    assert.equal(root.querySelectorAll(".setup-where-source.src-hub").length, hubOnlyCount);
    hubChip.click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".setup-where-item").length, 15);

    // Multi-token + English synonym + umlaut-folded lookup
    const searchInput = mustEl<HTMLInputElement>(
      root.getElementById("in-where-search"),
      "#in-where-search",
    );
    searchInput.value = "quiet hours";
    searchInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    const quietIds = Array.from(root.querySelectorAll<HTMLElement>(".setup-where-item")).map(
      (el) => el.dataset.whereId,
    );
    assert.ok(quietIds.includes("quiet_hours"));
    assert.ok(quietIds.length < 15);
    assert.ok(root.querySelector("[data-where-clear]"));

    // Umlaut folding ("blueten" / "blaetterdach" -> "Blätterdach")
    searchInput.value = "blaetterdach position";
    searchInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    const placementIds = Array.from(root.querySelectorAll<HTMLElement>(".setup-where-item")).map(
      (el) => el.dataset.whereId,
    );
    assert.deepEqual(placementIds, ["sensors_placement"]);

    // Unmatched query renders empty state + Reset button that restores all items & focus
    searchInput.value = "zzzunmatchedsettingxyz";
    searchInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".setup-where-item").length, 0);
    assert.equal(
      mustEl(root.querySelector("[data-where-count]"), "where count").textContent?.trim(),
      "0 / 15",
    );
    let focused = false;
    searchInput.focus = () => {
      focused = true;
    };
    mustEl<HTMLButtonElement>(root.querySelector("[data-where-reset]"), "where reset").click();
    await settle(card);
    assert.equal(root.querySelectorAll(".setup-where-item").length, 15);
    assert.equal(searchInput.value, "");
    assert.equal(focused, true);

    // Clear button also resets query
    searchInput.value = "bewaesserung";
    searchInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".setup-where-item").length, 1);
    mustEl<HTMLButtonElement>(root.querySelector("[data-where-clear]"), "where clear").click();
    await settle(card);
    assert.equal(root.querySelectorAll(".setup-where-item").length, 15);

    // "Open Settings Hub" button inside Settings Finder navigates to the Settings tab
    let navigatedToSettings = false;
    const onLoc = () => {
      navigatedToSettings = window.location.pathname.endsWith("/settings");
    };
    window.addEventListener("location-changed", onLoc);
    try {
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-where-open-hub]"),
        "open settings hub button",
      ).click();
      assert.equal(navigatedToSettings, true);
    } finally {
      window.removeEventListener("location-changed", onLoc);
    }

    // Clicking summary collapses cleanly again
    mustEl<HTMLElement>(root.querySelector(".setup-where-summary"), "where summary").click();
    await card.updateComplete;
    assert.equal(details.open, false);
  } finally {
    card.remove();
  }
});

test("AI Grow Check multi-camera scope selector renders only for >=2 cameras and passes camera_scope (#24)", async () => {
  window.sessionStorage?.clear?.();
  const wsCalls: Array<Record<string, unknown>> = [];
  const card = new KrautControlFieldGuideCard();
  card.setConfig({
    language: "en",
    available_locales: ["en"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "ai_check",
    tent_contexts: [
      {
        entry_id: "single-cam-tent",
        name: "Single Cam Tent",
        phase: "early_flower",
        ai_task_entity: "ai_task.local",
        ai_sections: ["live_climate", "camera"],
        camera_count: 1,
        entities: { status: "sensor.single_status" },
      },
      {
        entry_id: "multi-cam-tent",
        name: "Multi Cam Tent",
        phase: "early_flower",
        ai_task_entity: "ai_task.local",
        ai_sections: ["live_climate", "camera"],
        camera_count: 2,
        entities: { status: "sensor.multi_status" },
      },
    ],
  });
  card.hass = {
    language: "en",
    states: {
      "sensor.single_status": { state: "optimal" },
      "sensor.multi_status": { state: "optimal" },
    },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      return {
        response: {
          camera_attached: true,
          camera_count_attached: 2,
          camera_scope: "all",
          analysis: "### Multi-view summary\n- Both canopy angles look healthy.",
        },
      } as T;
    },
  };
  document.body.appendChild(card);
  try {
    await settle(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // 1) Single-camera tent hides camera scope selector completely
    assert.equal(root.querySelector('[data-ai-camera-scope="true"]'), null);

    // 2) Switch to 2-camera tent -> selector appears defaulting to "primary"
    const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    tentSel.value = "1";
    tentSel.dispatchEvent(new Event("change"));
    await settle(card);

    assert.ok(root.querySelector('[data-ai-camera-scope="true"]'));
    const primaryBtn = mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-cam-scope="primary"]'),
      "primary scope btn",
    );
    const allBtn = mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-cam-scope="all"]'),
      "all scope btn",
    );
    assert.equal(primaryBtn.getAttribute("aria-pressed"), "true");
    assert.equal(allBtn.getAttribute("aria-pressed"), "false");

    // 3) Select "All cameras (2)" and run AI check -> passes camera_scope="all" and renders multi badge
    allBtn.click();
    await settle(card);
    assert.equal(allBtn.getAttribute("aria-pressed"), "true");
    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
    await settle(card);

    const svcCall = wsCalls.find((m) => m.service === "analyze_growbox");
    assert.ok(svcCall);
    assert.equal((svcCall!.service_data as Record<string, unknown>).camera_scope, "all");
    assert.ok(
      (root.querySelector(".ai-result-meta")?.textContent || "").includes(
        "2 lights-on photos attached",
      ),
    );
  } finally {
    card.remove();
  }
});

test("AI Grow Check stateless conversation, turn budget, cancel, refresh toggle, and Save to Journal (#32, #33)", async () => {
  const card = new KrautControlFieldGuideCard();
  const wsCalls: Array<Record<string, unknown>> = [];
  let turnCounter = 0;
  let holdNextResolve: ((val: unknown) => void) | null = null;
  let holdNext = false;

  card.setConfig({
    language: "en",
    initial_tab: "ai_check",
    tent_contexts: [
      {
        entry_id: "tent_chat_1",
        name: "Chat Tent",
        phase: "early_flower",
        ai_task_entity: "ai_task.local_llm",
        ai_sections: ["live_climate", "statistics", "hardware", "camera"],
        camera_count: 1,
        can_capture_snapshot_now: false,
        dark_period_light_leak_guard: true,
        journal_view_path: "chat-tent-journal",
        last_ai_check: {
          entry_id: "prev-ai-1",
          timestamp_utc: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          run_day: 24,
          text: "Previous check",
        },
        entities: { status: "sensor.chat_status" },
      },
    ],
  });

  card.hass = {
    language: "en",
    states: { "sensor.chat_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/save_ai_check_to_journal") {
        return {
          entry_id: "saved-ai-99",
          run_id: "run-001",
          timestamp_utc: "2026-06-15T12:10:00+00:00",
          run_day: 26,
          text: String(msg.text || ""),
          snapshot_status: null,
          snapshot_paths: [],
        } as T;
      }
      if (msg.type === "kraut_control/ai_upload_photo") {
        return {
          media_content_id: "media-source://kraut_control/ai_upload/tok1",
          media_content_type: "image/jpeg",
          bytes: 120,
        } as T;
      }
      if (holdNext) {
        holdNext = false;
        return (await new Promise<T>((resolve) => {
          holdNextResolve = (val: unknown) => resolve(val as T);
        })) as T;
      }
      turnCounter += 1;
      const sdata = (msg.service_data || {}) as Record<string, unknown>;
      return {
        response: {
          growbox: "Chat Tent",
          ai_task_entity: "ai_task.local_llm",
          language: "en",
          focus: typeof sdata.focus === "string" ? sdata.focus : "",
          generated_at: "2026-06-15T12:00:00+00:00",
          turn_number: turnCounter,
          max_turns: 6,
          context_refreshed: turnCounter === 1 || Boolean(sdata.refresh_context),
          context_markdown: "### Frozen Snapshot Turn 1",
          camera_attached: false,
          camera_skipped_reason: "dark_period_guard",
          user_photos_attached: Array.isArray(sdata.attachments) ? sdata.attachments.length : 0,
          included_sections: ["live_climate", "hardware"],
          analysis: `### Answer ${turnCounter}\n- Check **VPD** first.`,
        },
      } as T;
    },
  };

  document.body.appendChild(card);
  try {
    await settle(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // "Last saved analysis: 2d ago" banner + journal link rendered immediately
    const lastSaved = root.querySelector('[data-ai-last-saved="true"]');
    assert.ok(lastSaved?.textContent?.includes("2d ago"));
    assert.ok(root.querySelector("[data-ai-open-journal]"));

    // Turn 1 (general check with empty focus)
    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
    await settle(card);

    assert.equal(root.querySelectorAll('[data-ai-msg-role="user"]').length, 1);
    assert.equal(root.querySelectorAll('[data-ai-msg-role="assistant"]').length, 1);
    assert.ok(root.querySelector(".ai-general-pill")?.textContent?.includes("General check"));
    assert.ok(root.querySelector(".ai-context-label")?.textContent?.includes("1 of 6"));

    // Turn 2 via quick follow-up chip -> passes history + frozen_context (refresh_context off)
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-followup-chip="first_check"]'),
      "followup chip",
    ).click();
    await settle(card);

    const turn2Call = wsCalls.filter((c) => c.service === "analyze_growbox")[1];
    assert.ok(turn2Call);
    const turn2Data = turn2Call.service_data as Record<string, unknown>;
    assert.equal(turn2Data.frozen_context, "### Frozen Snapshot Turn 1");
    assert.equal("include_camera" in turn2Data, false);
    assert.ok(
      !Array.isArray(turn2Data.include_sections) ||
        !(turn2Data.include_sections as string[]).includes("camera"),
    );
    assert.ok(Array.isArray(turn2Data.history) && turn2Data.history.length === 2);
    assert.equal(root.querySelectorAll('[data-ai-msg-role="assistant"]').length, 2);

    // Turn 3 with "Refresh live data" toggled ON via follow-up textarea + Enter
    const refreshCb = mustEl<HTMLInputElement>(
      root.querySelector("[data-ai-refresh-context]"),
      "refresh checkbox",
    );
    refreshCb.checked = true;
    refreshCb.dispatchEvent(new Event("change"));
    await card.updateComplete;

    const followupInput = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-followup"),
      "#in-ai-followup",
    );
    followupInput.value = "How about night RH?";
    followupInput.dispatchEvent(new Event("input"));
    followupInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    await settle(card);

    const turn3Call = wsCalls.filter((c) => c.service === "analyze_growbox")[2];
    const turn3Data = turn3Call.service_data as Record<string, unknown>;
    assert.equal(turn3Data.refresh_context, true);
    assert.equal(turn3Data.frozen_context, undefined);

    // Cancel while in-flight drops late response cleanly
    holdNext = true;
    const cancelInput = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-followup"),
      "#in-ai-followup",
    );
    cancelInput.value = "Will be cancelled";
    cancelInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-followup-send]"),
      "send followup",
    ).click();
    for (let i = 0; i < 20 && !holdNextResolve; i += 1) {
      await settle(card);
    }
    assert.ok(holdNextResolve, "Expected in-flight WS call before cancel");
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-cancel]"), "cancel btn").click();
    await card.updateComplete;
    assert.equal(root.querySelector("[data-ai-cancel]"), null);
    (holdNextResolve as (v: unknown) => void)({ response: { analysis: "Late ignored" } });
    holdNextResolve = null;
    await settle(card);
    assert.equal(root.querySelectorAll('[data-ai-msg-role="assistant"]').length, 3);

    // Open Save-to-Journal panel -> camera checkbox disabled by dark-period guard, test mode toggle & cancel
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "save open").click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-ai-save-panel="true"]'));
    const camCb = mustEl<HTMLInputElement>(root.querySelector("[data-ai-save-cam]"), "save cam cb");
    assert.equal(camCb.disabled, true);
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-save-mode="latest"]'),
      "save mode latest",
    ).click();
    await card.updateComplete;
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-save-mode="thread"]'),
      "save mode thread",
    ).click();
    await card.updateComplete;
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-cancel]"), "save cancel").click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-ai-save-panel="true"]'), null);

    // Per-bubble save button & per-bubble copy button
    const firstAiMsgId = mustEl<HTMLElement>(
      root.querySelector('[data-ai-msg-role="assistant"]'),
      "first ai msg",
    ).getAttribute("data-ai-msg-id")!;
    mustEl<HTMLButtonElement>(
      root.querySelector(`[data-ai-copy="${firstAiMsgId}"]`),
      "bubble copy",
    ).click();
    await card.updateComplete;
    mustEl<HTMLButtonElement>(
      root.querySelector(`[data-ai-save-msg="${firstAiMsgId}"]`),
      "bubble save",
    ).click();
    await card.updateComplete;
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-save-mode="thread"]'),
      "save mode thread 2",
    ).click();
    await card.updateComplete;
    const titleInput = mustEl<HTMLInputElement>(
      root.querySelector("[data-ai-save-title]"),
      "save title",
    );
    titleInput.value = "Saved 3-turn VPD thread";
    titleInput.dispatchEvent(new Event("input"));
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-confirm]"), "save confirm").click();
    await settle(card);

    const saveCall = wsCalls.find((c) => c.type === "kraut_control/save_ai_check_to_journal");
    assert.ok(saveCall);
    assert.equal(saveCall.text, "Saved 3-turn VPD thread");
    assert.equal(saveCall.attach_camera_snapshot, false);
    assert.ok(String(saveCall.body || "").includes("Answer 3"));
    assert.equal((saveCall.ai_metadata as Record<string, unknown>).turn_count, 3);
    assert.ok(root.querySelector('[data-ai-last-saved="true"]')?.textContent?.includes("Saved"));
    // Click Open journal link
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-open-journal]"), "open journal").click();

    // Reach Turn 6 of 6 -> limit reached banner replaces follow-up composer
    for (let i = 0; i < 3; i += 1) {
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-followup-chip="prioritize"]'),
        "followup chip",
      ).click();
      await settle(card);
    }
    assert.ok(root.querySelector('[data-ai-limit-reached="true"]'));
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-new-chat-limit]"),
      "new chat from limit",
    ).click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-ai-thread="true"]'), null);
    assert.ok(root.getElementById("form-ai-check"));

    // Lights-on tent with uploaded photo -> verify camera & upload opt-in checkboxes work end-to-end
    card.setConfig({
      language: "en",
      initial_tab: "ai_check",
      tent_contexts: [
        {
          entry_id: "tent_chat_2",
          name: "Lights On Tent",
          phase: "early_veg",
          ai_task_entity: "ai_task.local_llm",
          ai_sections: ["live_climate", "camera"],
          camera_count: 1,
          can_capture_snapshot_now: true,
          dark_period_light_leak_guard: false,
          entities: { status: "sensor.chat_status" },
        },
      ],
    });
    await settle(card);
    const fileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    const jpgFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "leaf.jpg", {
      type: "image/jpeg",
    });
    Object.defineProperty(fileInput, "files", { value: [jpgFile], configurable: true });
    fileInput.dispatchEvent(new Event("change"));
    for (let i = 0; i < 40 && root.querySelectorAll(".ai-photo-thumb").length < 1; i += 1) {
      await settle(card);
    }
    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
    await settle(card);
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "save open 2").click();
    await card.updateComplete;
    const camCb2 = mustEl<HTMLInputElement>(root.querySelector("[data-ai-save-cam]"), "save cam 2");
    assert.equal(camCb2.disabled, false);
    camCb2.checked = true;
    camCb2.dispatchEvent(new Event("change"));
    const upCb = mustEl<HTMLInputElement>(
      root.querySelector("[data-ai-save-uploads]"),
      "save uploads",
    );
    assert.equal(upCb.checked, false);
    upCb.checked = true;
    upCb.dispatchEvent(new Event("change"));
    await card.updateComplete;
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-save-confirm]"),
      "save confirm 2",
    ).click();
    await settle(card);
    const saveCall2 = wsCalls
      .filter((c) => c.type === "kraut_control/save_ai_check_to_journal")
      .at(-1);
    assert.ok(saveCall2);
    assert.equal(saveCall2.attach_camera_snapshot, true);
    assert.ok(Array.isArray(saveCall2.uploaded_photos) && saveCall2.uploaded_photos.length === 1);
  } finally {
    card.remove();
  }
});

test("Field Guide covers diagnostics quick-search, live dark-guard save checkbox, live phase watch, Escape save close, multi-token search, 0h calc guard, and locale version query", async () => {
  const { setLocaleVersionQuery, resolveLocaleVersionQuery } = await import(
    "../src/cards/field_guide/locale_controller.ts"
  );
  const { FieldGuideCalcController } = await import("../src/cards/field_guide/calc_controller.ts");

  // 1) Locale controller appends explicit ?v=<version> cache-buster to locale JSON URLs
  const fetchedUrls: string[] = [];
  const origFetch = globalThis.fetch;
  try {
    // Exercise entry-query and build-version resolution branches in resolveLocaleVersionQuery()
    const g = globalThis as {
      __kcBundleVersionQuery?: string;
      __KC_BUILD_VERSION__?: string;
    };
    const origEntryQ = g.__kcBundleVersionQuery;
    const origBuildV = g.__KC_BUILD_VERSION__;
    try {
      setLocaleVersionQuery(null);
      g.__kcBundleVersionQuery = "?v=9.9.9";
      assert.equal(resolveLocaleVersionQuery(), "?v=9.9.9");
      g.__kcBundleVersionQuery = undefined;
      g.__KC_BUILD_VERSION__ = "2.5.0";
      assert.equal(resolveLocaleVersionQuery(), "?v=2.5.0");
      g.__KC_BUILD_VERSION__ = undefined;
      assert.equal(typeof resolveLocaleVersionQuery(), "string");
    } finally {
      g.__kcBundleVersionQuery = origEntryQ;
      g.__KC_BUILD_VERSION__ = origBuildV;
    }

    setLocaleVersionQuery("?v=1.2.3");
    assert.equal(resolveLocaleVersionQuery(), "?v=1.2.3");
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      fetchedUrls.push(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      return origFetch(input, init);
    }) as typeof fetch;

    // 2) CalcController skips syncing hours when hoursOn <= 0 (Drying/Curing)
    const calcHost = {
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
    const calc = new FieldGuideCalcController(calcHost, {
      getLive: () => ({
        temp: 19,
        rh: 58,
        vpd: 0.9,
        dli: null,
        ppfd: null,
        co2: null,
        dpSpread: 7,
        condRisk: false,
        dryingEq: false,
        roomTemp: 20,
        roomRh: 50,
        isLightsOn: false,
        leafOffset: 0,
        hoursOn: 0,
        zones: [],
        jars: [],
      }),
      getFallbackTelemetry: () => ({}),
      persistSession: () => {},
    });
    calc.hours = 12;
    calc.syncLive();
    assert.equal(calc.hours, 12);

    // 3) Field Guide card: Diagnostics quick-search, multi-token chapter search, live phase, live dark guard & AI save UX
    window.sessionStorage?.clear?.();
    const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
      typeof KrautControlFieldGuideCard
    >;
    document.body.appendChild(card);
    try {
      let turn = 0;
      const baseHass: HomeAssistant = {
        language: "en",
        states: {
          "sensor.live_status": { state: "optimal", attributes: { is_lights_on: true } },
          "select.live_phase": { state: "early_veg" },
        },
        callWS: async <T>(msg: Record<string, unknown>) => {
          if (msg.type === "call_service" && msg.service === "analyze_growbox") {
            turn += 1;
            return {
              response: {
                analysis: `Answer turn ${turn}`,
                ai_task_entity: "ai_task.local_llm",
                growbox: "Live Tent",
                context_markdown: "## Context",
                included_sections: ["live_climate"],
                camera_attached: false,
                user_photos_attached: 0,
                generated_at: "2026-06-15T12:00:00+00:00",
                turn_count: turn,
                max_turns: 5,
                conversation_id: "conv-live",
              },
            } as T;
          }
          return {} as T;
        },
      };
      card.setConfig({
        language: "en",
        initial_tab: "diagnostics",
        locale_base_url: "/kraut_control_static/field_guide_locale_version_test",
        tent_contexts: [
          {
            entry_id: "tent_live_1",
            name: "Live Tent",
            phase: "early_veg",
            ai_task_entity: "ai_task.local_llm",
            ai_sections: ["live_climate", "camera"],
            camera_count: 1,
            can_capture_snapshot_now: true,
            dark_period_light_leak_guard: true,
            is_lights_on: true,
            entities: {
              status: "sensor.live_status",
              phase: "select.live_phase",
            },
          },
        ],
      });
      card.hass = baseHass;
      await waitForTabReady(card);
      const root = card.shadowRoot!;

      // Confirm locale fetch URL included ?v=1.2.3
      assert.ok(fetchedUrls.some((u) => u.includes("/en.json?v=1.2.3")));

      // Diagnostics quick-search filters across all 27 symptoms and clears cleanly
      const diagSearch = mustEl<HTMLInputElement>(
        root.getElementById("in-diag-search"),
        "#in-diag-search",
      );
      diagSearch.value = "botrytis";
      diagSearch.dispatchEvent(new Event("input"));
      await card.updateComplete;
      const matches = root.querySelectorAll<HTMLButtonElement>("[data-diag-search-hit]");
      assert.ok(matches.length >= 1);
      matches[0].click();
      await card.updateComplete;
      assert.ok(root.querySelector(".diag-detail"));

      diagSearch.value = "zzzz-nonexistent-symptom";
      diagSearch.dispatchEvent(new Event("input"));
      await card.updateComplete;
      assert.ok(root.querySelector("[data-diag-search-empty]"));
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-diag-search-clear]"),
        "diag search clear",
      ).click();
      await card.updateComplete;
      assert.equal(diagSearch.value, "");

      // Live phase entity update reflects in card state when select.live_phase changes
      card.hass = {
        ...baseHass,
        states: {
          ...baseHass.states,
          "select.live_phase": { state: "late_flower" },
        },
      };
      await settle(card);

      // Multi-token handbook search matches non-adjacent tokens across title/summary
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-tab="chapters"]'),
        "chapters tab",
      ).click();
      await waitForTabReady(card);
      const searchIn = mustEl<HTMLInputElement>(root.getElementById("in-search"), "#in-search");
      searchIn.value = "vpd light";
      searchIn.dispatchEvent(new Event("input"));
      await card.updateComplete;
      assert.ok(root.querySelectorAll(".chapter-row").length >= 1);

      // AI Check: multi-turn per-bubble Save shows "Selected answer", Escape closes Save panel,
      // Sources drawer close button uses proper Close label, and live dark period disables camera checkbox
      mustEl<HTMLButtonElement>(root.querySelector('[data-tab="ai_check"]'), "ai tab").click();
      await waitForTabReady(card);

      // Open Sources drawer (before chat runs) -> close button aria-label is "Close" (not "New chat")
      mustEl<HTMLButtonElement>(root.getElementById("btn-ai-sources"), "#btn-ai-sources").click();
      await card.updateComplete;
      const closeSourcesBtn = mustEl<HTMLButtonElement>(
        root.querySelector("#ai-sources-drawer .ai-sources-close"),
        "sources close",
      );
      assert.equal(closeSourcesBtn.getAttribute("aria-label"), "Close");
      closeSourcesBtn.click();
      await card.updateComplete;

      mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
      await settle(card);
      const followIn = mustEl<HTMLTextAreaElement>(
        root.getElementById("in-ai-followup"),
        "#in-ai-followup",
      );
      followIn.value = "Second turn question";
      followIn.dispatchEvent(new Event("input"));
      await card.updateComplete;
      mustEl<HTMLFormElement>(
        root.querySelector('[data-ai-followup-form="true"]'),
        "followup form",
      ).dispatchEvent(new Event("submit", { cancelable: true }));
      await settle(card);

      // Save first (older) assistant bubble -> scope radio displays "Selected answer"
      const bubbleSaveBtns = root.querySelectorAll<HTMLButtonElement>("[data-ai-save-msg]");
      assert.ok(bubbleSaveBtns.length >= 2);
      bubbleSaveBtns[0].click();
      await card.updateComplete;
      const savePanel = mustEl<HTMLElement>(
        root.querySelector('[data-ai-save-panel="true"]'),
        "save panel",
      );
      assert.ok((savePanel.textContent || "").includes("Selected answer"));

      // Live dark period turns lights OFF -> camera checkbox disables live while panel is open
      assert.equal(
        mustEl<HTMLInputElement>(root.querySelector("[data-ai-save-cam]"), "cam cb").disabled,
        false,
      );
      card.hass = {
        ...baseHass,
        states: {
          ...baseHass.states,
          "select.live_phase": { state: "late_flower" },
          "sensor.live_status": { state: "optimal", attributes: { is_lights_on: false } },
        },
      };
      await settle(card);
      assert.equal(
        mustEl<HTMLInputElement>(root.querySelector("[data-ai-save-cam]"), "cam cb").disabled,
        true,
      );

      // Pressing Escape inside Save panel closes it
      savePanel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await card.updateComplete;
      assert.equal(root.querySelector('[data-ai-save-panel="true"]'), null);
    } finally {
      card.remove();
    }
  } finally {
    globalThis.fetch = origFetch;
    setLocaleVersionQuery(null);
  }
});

test("Setup Advisor scopes identically named growboxes by entry_id and gates Settings Hub button on admin and path", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);
  try {
    const baseCfg = {
      language: "en",
      initial_tab: "setup" as const,
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      tent_contexts: [
        {
          entry_id: "entry_alpha",
          name: "Growbox",
          phase: "early_veg",
          genetics: "photoperiod",
          is_lights_on: true,
        },
        {
          entry_id: "entry_beta",
          name: "Growbox",
          phase: "early_flower",
          genetics: "photoperiod",
          is_lights_on: true,
        },
      ],
      setup_advisor: [
        {
          entry_id: "entry_alpha",
          growbox: "Growbox",
          setup_stage: "starter",
          observed_hours: 10,
          warmup_hours: 72,
          warmup_complete: false,
          i18n: {
            en: {
              setup_stage_label: "Starter Alpha",
              capabilities: [
                {
                  subsystem: "exhaust",
                  label: "Exhaust",
                  tier: "on_off",
                  tier_code: "T2",
                  tier_label: "On/Off",
                  importance: "core",
                  importance_label: "Core",
                  detail: "switch.alpha_fan",
                },
              ],
              recommendations: [],
            },
          },
        },
        {
          entry_id: "entry_beta",
          growbox: "Growbox",
          setup_stage: "full",
          observed_hours: 120,
          warmup_hours: 72,
          warmup_complete: true,
          i18n: {
            en: {
              setup_stage_label: "Full Beta",
              capabilities: [
                {
                  subsystem: "exhaust",
                  label: "Exhaust",
                  tier: "variable",
                  tier_code: "T4",
                  tier_label: "Variable",
                  importance: "core",
                  importance_label: "Core",
                  detail: "fan.beta_ec",
                },
              ],
              recommendations: [],
            },
          },
        },
      ],
    };

    // 1) Admin without settings_view_path -> no Open Settings Hub button
    card.setConfig(baseCfg);
    card.hass = {
      language: "en",
      user: { is_admin: true },
      states: {},
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    };
    await waitForTabReady(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.equal(root.querySelectorAll(".setup-report").length, 1);
    assert.ok(root.textContent?.includes("Starter Alpha"));
    assert.ok(!root.textContent?.includes("Full Beta"));
    mustEl<HTMLElement>(root.querySelector(".setup-where-summary"), "where summary").click();
    await card.updateComplete;
    assert.equal(root.querySelector("[data-where-open-hub]"), null);

    // Switch #sel-tent to second identically-named Growbox -> entry_beta report renders
    const selTent = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    selTent.value = "1";
    selTent.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.ok(root.textContent?.includes("Full Beta"));
    assert.ok(!root.textContent?.includes("Starter Alpha"));

    // 2) Non-admin WITH settings_view_path -> button still hidden
    card.setConfig({ ...baseCfg, settings_view_path: "/kraut-control/settings" });
    card.hass = {
      language: "en",
      user: { is_admin: false },
      states: {},
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    };
    await card.updateComplete;
    assert.equal(root.querySelector("[data-where-open-hub]"), null);

    // 3) Admin WITH settings_view_path -> button renders and navigates to configured path
    card.hass = {
      language: "en",
      user: { is_admin: true },
      states: {},
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    };
    await card.updateComplete;
    const hubBtn = mustEl<HTMLButtonElement>(
      root.querySelector("[data-where-open-hub]"),
      "open settings hub button",
    );
    let targetPathname = "";
    const onLoc = () => {
      targetPathname = window.location.pathname;
    };
    window.addEventListener("location-changed", onLoc);
    try {
      hubBtn.click();
      assert.equal(targetPathname, "/kraut-control/settings");
    } finally {
      window.removeEventListener("location-changed", onLoc);
    }
  } finally {
    card.remove();
  }
});

test("Targets tab switches autoflower hours, AKF RH cap, and deviations per focused tent", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement("kraut-control-field-guide-card") as InstanceType<
    typeof KrautControlFieldGuideCard
  >;
  document.body.appendChild(card);
  try {
    card.setConfig({
      language: "en",
      initial_tab: "targets",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      phases: FALLBACK_PHASES.map((p) => ({ ...p })),
      substrates: FALLBACK_SUBSTRATES.map((s) => ({ ...s })),
      tent_contexts: [
        {
          entry_id: "tent_akf_20h",
          name: "Auto Tent",
          phase: "seedling",
          genetics: "autoflower",
          autoflower_hours_on: 20,
          carbon_filter_installed: true,
          propagation_dome_used: false,
          substrates: ["coco_rockwool"],
          is_lights_on: true,
        },
        {
          entry_id: "tent_dome_18h",
          name: "Clone Dome Tent",
          phase: "seedling",
          genetics: "autoflower",
          autoflower_hours_on: 18,
          carbon_filter_installed: false,
          propagation_dome_used: true,
          substrates: ["standard_soil"],
          is_lights_on: true,
        },
      ],
      active_entries: [
        {
          entry_id: "tent_akf_20h",
          name: "Auto Tent",
          phase: "seedling",
          substrates: ["coco_rockwool"],
          deviations: [
            {
              key: "photoperiod",
              i18n: {
                en: {
                  label: "Photoperiod",
                  configured: "20/4",
                  recommended: "18/6",
                  source: "Autoflower option",
                },
              },
            },
          ],
        },
        {
          entry_id: "tent_dome_18h",
          name: "Clone Dome Tent",
          phase: "seedling",
          substrates: ["standard_soil"],
          deviations: [
            {
              key: "day_temp",
              i18n: {
                en: {
                  label: "Day Temp",
                  configured: "26–27 °C",
                  recommended: "24–25 °C",
                  source: "Custom recipe",
                },
              },
            },
          ],
        },
      ],
    });
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    };
    await waitForTabReady(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Tent 1: 20/4 autoflower schedule, AKF RH cap active (65–68%*), and Auto Tent deviation only
    const autoBtn = mustEl<HTMLButtonElement>(
      root.querySelector('[data-genetics="autoflower"]'),
      "autoflower button",
    );
    assert.ok(autoBtn.textContent?.includes("20/4"));
    assert.ok(root.querySelector(".targets-akf-note"));
    assert.ok(root.textContent?.includes("65–68%*"));
    const devBox1 = mustEl<HTMLElement>(root.querySelector(".deviations-box"), "deviations tent 1");
    assert.ok(devBox1.textContent?.includes("Auto Tent"));
    assert.ok(devBox1.textContent?.includes("20/4"));
    assert.ok(!devBox1.textContent?.includes("Clone Dome Tent"));

    // Switch #sel-tent to Tent 2 -> 18/6 schedule, uncapped 65–72% (no AKF note), Clone Dome deviation only
    const selTent = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    selTent.value = "1";
    selTent.dispatchEvent(new Event("change"));
    await card.updateComplete;
    const autoBtn2 = mustEl<HTMLButtonElement>(
      root.querySelector('[data-genetics="autoflower"]'),
      "autoflower button tent 2",
    );
    assert.ok(autoBtn2.textContent?.includes("18/6"));
    assert.equal(root.querySelector(".targets-akf-note"), null);
    assert.ok(root.textContent?.includes("65–72%"));
    const devBox2 = mustEl<HTMLElement>(root.querySelector(".deviations-box"), "deviations tent 2");
    assert.ok(devBox2.textContent?.includes("Clone Dome Tent"));
    assert.ok(devBox2.textContent?.includes("26–27 °C"));
    assert.ok(!devBox2.textContent?.includes("Auto Tent"));
  } finally {
    card.remove();
  }
});
