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

  // Night temperature 19.0 C matches night_temp_c [18, 20] -> badge-ok inline in active phase row (W-37, no live-box!)
  mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
  await card.updateComplete;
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

  // Per-tent AI state isolation in standalone AI Check tab (W-36), Lit XSS auto-escaping, & genetics sync on tent switch
  mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
  await card.updateComplete;
  assert.equal(root.querySelector(".ai-panel"), null);
  mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
  await card.updateComplete;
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
      "/ 80",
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

  // Calculators auto-load & auto-sync live tent values; sub-pills switch active calculator; manual input reveals Reset button
  const tentSel2 = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel2.value = "0";
  tentSel2.dispatchEvent(new Event("change"));
  mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
  await card.updateComplete;
  assert.equal(root.getElementById("btn-load-live"), null);
  assert.equal(root.getElementById("btn-reset-live"), null);
  assert.ok(root.querySelector('[data-calc-panel="dli"]'));
  assert.equal(root.querySelector('[data-calc-panel="vpd"]'), null);

  // Switch to Leaf VPD calculator via sub-pill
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

  // Clicking Reset restores live values and hides Reset button again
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
  assert.ok(setupHtml.includes("badge-tier-4"));
  assert.ok(setupHtml.includes("badge-tier-1"));
  assert.ok(setupHtml.includes("badge-tier-0"));
  assert.ok(setupHtml.includes('data-imp-icon="core"'));
  assert.ok(setupHtml.includes('data-imp-icon="situational"'));
  assert.ok(!setupHtml.includes("★ Kern"));
  assert.ok(setupHtml.includes("Für deinen Raum nicht nötig ✓"));
  assert.ok(setupHtml.includes('data-scroll-rec="rec-0-add_leak_sensor"'));
  // W-41: duplicate report download bar removed from My Setup
  assert.equal(root.querySelector(".setup-download-bar"), null);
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

test("AI Grow Check 2.0 renders prompt chips, data-source multiselect, photo upload, and safe Markdown", async () => {
  window.sessionStorage?.clear?.();
  const wsCalls: Array<Record<string, unknown>> = [];
  const card = document.createElement(
    "kraut-control-field-guide-card",
  ) as InstanceType<typeof KrautControlFieldGuideCard>;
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
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  // W-36: AI Check is its own top-level tab, and Diagnosis offers a direct handoff button
  assert.equal(root.querySelector(".ai-panel"), null);
  const askAiBtn = mustEl<HTMLButtonElement>(
    root.querySelector("[data-ask-ai-symptom]"),
    "ask AI about symptom button",
  );
  askAiBtn.click();
  await card.updateComplete;
  assert.equal(
    mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").getAttribute(
      "aria-selected",
    ),
    "true",
  );
  const prefilledFocus = mustEl<HTMLInputElement>(root.getElementById("in-ai-focus"), "#in-ai-focus");
  assert.ok(prefilledFocus.value.includes("Stickstoff-Mangel"));

  const panelHead = mustEl<HTMLElement>(root.querySelector(".ai-panel-head"), ".ai-panel-head");
  assert.ok(panelHead.textContent?.includes("AI Grow Check"));
  assert.ok(panelHead.textContent?.includes("Nur Lesen"));
  assert.ok(!panelHead.textContent?.includes("Optionaler"));

  // Prompt chips include overall, climate, leaf_photo (camera present), phase, energy, and dynamic symptom
  assert.ok(root.querySelector('[data-ai-chip="overall"]'));
  assert.ok(root.querySelector('[data-ai-chip="climate"]'));
  assert.ok(root.querySelector('[data-ai-chip="leaf_photo"]'));
  assert.ok(root.querySelector('[data-ai-chip="phase"]'));
  assert.ok(root.querySelector('[data-ai-chip="energy"]'));
  const symChip = root.querySelector('[data-ai-chip^="symptom_"]') as HTMLButtonElement | null;
  assert.ok(symChip);

  // Clicking a prompt chip prefills #in-ai-focus without calling the backend!
  mustEl<HTMLButtonElement>(root.querySelector('[data-ai-chip="climate"]'), "climate chip").click();
  await card.updateComplete;
  const focusInput = mustEl<HTMLInputElement>(root.getElementById("in-ai-focus"), "#in-ai-focus");
  assert.ok(focusInput.value.includes("Blatt-VPD"));
  assert.equal(wsCalls.length, 0);

  // Data sources dropdown defaults to All (6/6); unchecking camera updates summary to 5/6
  const summaryEl = mustEl<HTMLElement>(
    root.querySelector("#ai-sources-dropdown summary"),
    "sources summary",
  );
  assert.ok(summaryEl.textContent?.includes("6/6"));
  const camBox = mustEl<HTMLInputElement>(
    root.querySelector('input[data-ai-section="camera"]'),
    "camera checkbox",
  );
  camBox.click();
  await card.updateComplete;
  assert.ok(summaryEl.textContent?.includes("5/6"));

  // Attach 2 user photos via file input helper, remove 1, then run AI Grow Check
  const jpegBlob = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "leaf1.jpg", {
    type: "image/jpeg",
  });
  const jpegBlob2 = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "leaf2.jpg", {
    type: "image/jpeg",
  });
  const fileInput = mustEl<HTMLInputElement>(root.getElementById("in-ai-photos"), "#in-ai-photos");
  Object.defineProperty(fileInput, "files", { value: [jpegBlob, jpegBlob2], configurable: true });
  fileInput.dispatchEvent(new Event("change"));
  await new Promise((r) => setTimeout(r, 30));
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 2);

  mustEl<HTMLButtonElement>(root.querySelector(".ai-photo-remove"), "remove btn").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

  // Submit AI Grow Check -> uploads photo via WS, passes include_sections + attachments, renders Markdown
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
  assert.equal(svcCall.service_data.include_camera, false);
  assert.deepEqual(svcCall.service_data.attachments, [
    {
      media_content_id: "media-source://kraut_control/ai_upload/tok_1",
      media_content_type: "image/jpeg",
    },
  ]);

  // Formatted Markdown rendered, XSS stripped, +1 photo badge shown, and photo draft cleared
  const aiMd = mustEl<HTMLElement>(root.querySelector(".ai-md"), ".ai-md");
  assert.ok(aiMd.querySelector("h4")?.textContent?.includes("Klima-Check"));
  assert.ok(aiMd.querySelector("strong")?.textContent?.includes("VPD:"));
  assert.equal(aiMd.querySelector("script"), null);
  assert.ok(root.querySelector(".ai-result-box")?.textContent?.includes("+1 Foto(s)"));
  assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 0);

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

test("P7 Kraut-Guide: glossary alphabetical sort, category pills, hyphen/umlaut search, and EC/Night calculator pills", async () => {
  window.sessionStorage?.clear?.();
  const card = document.createElement(
    "kraut-control-field-guide-card",
  ) as InstanceType<typeof KrautControlFieldGuideCard>;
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

  // Switchable Calculators: night & ec panels render individually with 2-col split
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

  // Handbook: single-column divider list for chapters and glossary
  mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".chapter-row").length, 11);

  mustEl<HTMLButtonElement>(root.querySelector('[data-hbmode="glossary"]'), "glossary").click();
  await card.updateComplete;
  const termEls = Array.from(root.querySelectorAll<HTMLElement>("[data-glossary-term]"));
  assert.equal(termEls.length, 80);

  // Verify alphabetical sorting via localeCompare (de-DE)
  const terms = termEls.map((el) => el.getAttribute("data-glossary-term") || "");
  const sortedCopy = [...terms].sort((a, b) =>
    a.localeCompare(b, "de-DE", { sensitivity: "base" }),
  );
  assert.deepEqual(terms, sortedCopy);

  // Hyphen/space-normalized search: "Pre-Dark-Purge" finds "Pre-Dark Purge" (W-07 / W-43)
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

  // Clear search & test category filter pills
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

  // Switching language EN preserves category index filter
  mustEl<HTMLButtonElement>(root.querySelector('[data-lang="en"]'), "lang en").click();
  await settle(card);
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 11);
  assert.ok(root.querySelector('[data-glossary-term="Control Tiers (T0–T4)"]'));

  card.remove();
});
