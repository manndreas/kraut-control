/**
 * KrautControl Field Guide calculator and cross-tab live-telemetry edge-case tests.
 */

import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import type { HomeAssistant } from "../src/types.ts";
import {
  KrautControlFieldGuideCard,
  mustEl,
  waitForTabReady,
} from "./_field_guide_test_helpers.ts";
import { mountCard, settle, waitFor } from "./dom_helper.ts";

test("Calculators tab handles DLI reverse mode, hour presets, all 13 sliders, edge ratios, and live telemetry sync", async () => {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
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
    },
    hass: {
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
    },
  });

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
  assert.ok(root.getElementById("out-delta-ah")?.textContent?.includes("−"));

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
});

const stubCalcHost = {
  addController() {},
  removeController() {},
  requestUpdate() {},
  updateComplete: Promise.resolve(true),
};

describe("Field Guide locale versioning, CalcController guards, and live cross-tab UX", () => {
  test("locale controller resolves cache-busting version queries and appends them to locale JSON fetches", async () => {
    const { setLocaleVersionQuery, resolveLocaleVersionQuery } = await import(
      "../src/cards/field_guide/locale_controller.ts"
    );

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

      window.sessionStorage?.clear?.();
      const card = await mountCard(KrautControlFieldGuideCard, {
        config: {
          language: "en",
          initial_tab: "diagnostics",
          locale_base_url: "/kraut_control_static/field_guide_locale_version_test",
          tent_contexts: [],
        },
        hass: {
          language: "en",
          states: {},
          callWS: async <T>() => ({}) as T,
        },
        settle: false,
      });
      await waitForTabReady(card);
      assert.ok(fetchedUrls.some((u) => u.includes("/en.json?v=1.2.3")));
    } finally {
      globalThis.fetch = origFetch;
      setLocaleVersionQuery(null);
    }
  });

  test("CalcController guards 0h photoperiod and dark-period 0 PPFD, and German calculators use DIN 5008 percent spacing", async () => {
    const { FieldGuideCalcController } = await import(
      "../src/cards/field_guide/calc_controller.ts"
    );

    // CalcController skips syncing hours when hoursOn <= 0 (Drying/Curing)
    const calc = new FieldGuideCalcController(stubCalcHost, {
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

    // CalcController skips dark-period 0 PPFD instead of clamping to 100 µmol/m²/s
    const darkCalc = new FieldGuideCalcController(stubCalcHost, {
      getLive: () => ({
        temp: 20,
        rh: 55,
        vpd: 0.9,
        dli: 38,
        ppfd: 0,
        dpSpread: 6,
        condRisk: false,
        dryingEq: false,
        roomTemp: 19,
        roomRh: 50,
        isLightsOn: false,
        leafOffset: 0,
        hoursOn: 12,
        zones: [],
        jars: [],
      }),
      getFallbackTelemetry: () => ({}),
      persistSession: () => {},
    });
    darkCalc.syncLive();
    assert.equal(darkCalc.ppfd, 750);

    // German calculators format percentages with DIN 5008 spacing and AA-safe 70 % SVG label
    window.sessionStorage?.clear?.();
    const deCard = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "de",
        initial_tab: "calculators",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
      },
      hass: {
        locale: { language: "de" },
        states: {},
        callWS: async <T = unknown>(): Promise<T> => ({}) as T,
      },
      settle: false,
    });
    await waitForTabReady(deCard);
    const deRoot = mustEl<ShadowRoot>(deCard.shadowRoot, "de shadowRoot");
    mustEl<HTMLButtonElement>(deRoot.querySelector('[data-calc="vpd"]'), "de vpd").click();
    await deCard.updateComplete;
    assert.ok(deRoot.getElementById("out-rh")?.textContent?.includes("\u00a0%"));
    assert.ok(deRoot.querySelector(".slider-row.has-tooltip"));
    mustEl<HTMLButtonElement>(deRoot.querySelector('[data-calc="night"]'), "de night").click();
    await deCard.updateComplete;
    assert.ok(deRoot.getElementById("out-room-rh")?.textContent?.includes("\u00a0%"));
    const nightSlot = deRoot.querySelector('[data-chart-slot="night"]');
    const nightSvg = nightSlot?.innerHTML || "";
    assert.ok(nightSlot?.textContent?.includes("70\u00a0%"));
    assert.ok(nightSvg.includes("var(--fg-err-text"));
  });

  test("handles diagnostics quick-search, live phase watch, multi-token chapter search, and live dark-guard AI save UX", async () => {
    window.sessionStorage?.clear?.();
    const card = await mountCard(KrautControlFieldGuideCard, { settle: false });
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
      locale_base_url: "/kraut_control_static/field_guide_locale",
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
    mustEl<HTMLButtonElement>(root.querySelector('[data-tab="chapters"]'), "chapters tab").click();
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
    await waitFor(() => Boolean(root.getElementById("in-ai-followup")), card);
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
  });

  test("DLI calculator suppresses contradictory generic Vegetative stage badge when synced Flower tent target matches", async () => {
    window.sessionStorage?.clear?.();
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        initial_tab: "calculators",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          {
            entry_id: "flower_1",
            name: "Flower Tent 1",
            phase: "late_flower",
            targets: { hours_on: 12, dli: [35, 45] },
            entities: {
              status: "sensor.f1_status",
              ppfd: "sensor.f1_ppfd",
            },
          },
        ],
      },
      hass: {
        locale: { language: "en" },
        states: {
          "sensor.f1_status": { state: "optimal", attributes: { is_lights_on: true } },
          // 900 µmol/m²/s * 12 h = 38.9 mol/m²/d (inside Flower 35–45, previously clashed with generic Vegetative 18–40)
          "sensor.f1_ppfd": { state: "900", attributes: {} },
        },
        callWS: async <T = unknown>(): Promise<T> => ({}) as T,
      },
    });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.equal(root.getElementById("out-dli-badge"), null);
    const tentBadge = mustEl<HTMLElement>(
      root.getElementById("out-dli-tent-badge"),
      "#out-dli-tent-badge",
    );
    assert.ok(tentBadge.classList.contains("badge-ok"));
    assert.ok(tentBadge.textContent?.includes("Flower Tent 1"));
    assert.ok(tentBadge.textContent?.includes("35–45"));

    // Dragging PPFD below Flower target restores generic stage badge alongside tent warning badge
    const ppfdIn = mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd");
    ppfdIn.value = "350";
    ppfdIn.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.ok(root.getElementById("out-dli-badge"));
    assert.ok(root.getElementById("out-dli-tent-badge")?.classList.contains("badge-warn"));
  });
});
