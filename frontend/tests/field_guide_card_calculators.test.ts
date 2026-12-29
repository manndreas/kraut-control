/**
 * KrautControl Field Guide calculator and cross-tab live-telemetry edge-case tests.
 */

import assert from "node:assert/strict";
import type { ReactiveControllerHost } from "lit";
import { describe, test, vi } from "vitest";

import { FieldGuideCalcController } from "../src/cards/field_guide/calc_controller.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import {
  resolveLocaleVersionQuery,
  setLocaleVersionQuery,
} from "../src/cards/field_guide/locale_controller.ts";
import type { FieldGuideConfig } from "../src/types.ts";
import {
  KrautControlFieldGuideCard,
  mustEl,
  waitForTabReady,
} from "./_field_guide_test_helpers.ts";
import { createMockHass, mountCard, settle, waitFor } from "./dom_helper.ts";

const stubCalcHost: ReactiveControllerHost = {
  addController() {},
  removeController() {},
  requestUpdate() {},
  updateComplete: Promise.resolve(true),
};

function makeCalcConfig(overrides: Partial<FieldGuideConfig> = {}): FieldGuideConfig {
  return {
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "calculators",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    ...overrides,
  };
}

async function setSlider(
  card: KrautControlFieldGuideCard,
  root: ShadowRoot,
  id: string,
  value: string,
): Promise<HTMLInputElement> {
  const el = mustEl<HTMLInputElement>(root.getElementById(id), `#${id}`);
  el.value = value;
  el.dispatchEvent(new Event("input"));
  await card.updateComplete;
  return el;
}

async function clickButton(
  card: KrautControlFieldGuideCard,
  root: ShadowRoot,
  selector: string,
  desc: string,
): Promise<HTMLButtonElement> {
  const btn = mustEl<HTMLButtonElement>(root.querySelector(selector), desc);
  btn.click();
  await card.updateComplete;
  return btn;
}

function assertSliderAria(
  root: ShadowRoot,
  inputId: string,
  outputId: string,
  expectedText?: string,
): string {
  const input = mustEl<HTMLInputElement>(root.getElementById(inputId), `#${inputId}`);
  const output = mustEl<HTMLElement>(root.getElementById(outputId), `#${outputId}`);
  const outText = output.textContent?.trim() ?? "";
  assert.equal(
    input.getAttribute("aria-valuetext"),
    outText,
    `Expected #${inputId} aria-valuetext to match #${outputId} text`,
  );
  if (expectedText !== undefined) {
    assert.equal(outText, expectedText, `Expected #${outputId} text to equal "${expectedText}"`);
  }
  return outText;
}

describe("Field Guide Calculators tab", () => {
  test("handles DLI reverse mode, hour presets, all 13 sliders, aria-valuetext, EN formatting, edge ratios, and live reset", async () => {
    const { hass } = createMockHass({
      language: "en",
      states: {
        "sensor.calc_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.calc_temp": { state: "24.5", attributes: {} },
        "sensor.calc_rh": { state: "58", attributes: {} },
        "sensor.calc_ppfd": { state: "710", attributes: {} },
        "sensor.calc_room_temp": { state: "21.5", attributes: {} },
        "sensor.calc_room_rh": { state: "50", attributes: {} },
      },
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeCalcConfig({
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
      }),
      hass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "calculators" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Zero emojis / raw unicode glyphs in calculator chrome; flat workspace + segmented subnav
    assert.equal(root.querySelector(".panel-card"), null);
    assert.ok(root.querySelector(".kc-segmented.calc-subnav"));
    for (const emoji of ["☀️", "🌡️", "🌙", "💧", "↺", "✓"]) {
      assert.ok(!root.innerHTML.includes(emoji), `Unexpected glyph ${emoji} in Calculators tab`);
    }
    assert.ok(root.querySelector('[data-calc="dli"] ha-icon[icon="mdi:white-balance-sunny"]'));
    assert.ok(root.querySelector("[data-calc-live-bar] .calc-live-state.is-synced"));
    assert.equal(root.getElementById("btn-reset-live"), null);

    // Initial live-synced DLI sliders and aria-valuetext
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd").value, "710");
    assertSliderAria(root, "in-ppfd", "out-ppfd", "710\u00a0µmol/m²/s");
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value,
      "18",
    );
    assertSliderAria(root, "in-hours", "out-hours", "18 h");
    assert.equal(
      mustEl<HTMLButtonElement>(root.querySelector('[data-hours="18"]'), "preset 18h").getAttribute(
        "aria-pressed",
      ),
      "true",
    );
    assert.ok(root.querySelector(".metric-tile.is-primary #out-dli"));
    assert.ok(root.querySelector(".calc-tip-label kc-tooltip"));
    assert.ok(root.querySelector("#out-dli-badge.calc-status-pill ha-icon"));

    // Photoperiod preset buttons toggle aria-pressed, active class, hours slider, and dirty bar
    for (const presetHours of ["20", "12", "18"] as const) {
      await clickButton(card, root, `[data-hours="${presetHours}"]`, `preset ${presetHours}h`);
      assert.equal(
        mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value,
        presetHours,
      );
      assertSliderAria(root, "in-hours", "out-hours", `${presetHours} h`);
      for (const other of ["12", "18", "20"] as const) {
        const btn = mustEl<HTMLButtonElement>(
          root.querySelector(`[data-hours="${other}"]`),
          `preset ${other}h`,
        );
        const expected = other === presetHours;
        assert.equal(btn.getAttribute("aria-pressed"), expected ? "true" : "false");
        assert.equal(btn.classList.contains("is-active"), expected);
      }
    }
    assert.ok(root.querySelector("[data-calc-live-bar] .calc-live-state.is-sim"));
    assert.ok(root.getElementById("btn-reset-live"));
    assert.ok(root.querySelector('#btn-reset-live ha-icon[icon="mdi:restore"]'));

    // Non-preset photoperiod clears all preset aria-pressed states
    await setSlider(card, root, "in-hours", "16");
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value,
      "16",
    );
    assertSliderAria(root, "in-hours", "out-hours", "16 h");
    for (const preset of ["12", "18", "20"] as const) {
      assert.equal(
        mustEl<HTMLButtonElement>(
          root.querySelector(`[data-hours="${preset}"]`),
          `preset ${preset}h`,
        ).getAttribute("aria-pressed"),
        "false",
      );
    }

    // Force a non-numeric value past HTMLInputElement coercion to hit the non-finite guard
    const hoursInput = mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours");
    Object.defineProperty(hoursInput, "value", {
      value: "not-a-num",
      configurable: true,
      writable: true,
    });
    hoursInput.dispatchEvent(new Event("input"));
    Reflect.deleteProperty(hoursInput, "value");
    await card.updateComplete;
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value,
      "16",
    );
    assertSliderAria(root, "in-hours", "out-hours", "16 h");

    // Adjust PPFD slider and verify EN thousands grouping + aria-valuetext
    await setSlider(card, root, "in-ppfd", "1050");
    assertSliderAria(root, "in-ppfd", "out-ppfd", "1,050\u00a0µmol/m²/s");
    assert.match(
      mustEl<HTMLElement>(root.getElementById("out-dli"), "#out-dli").textContent?.trim() ?? "",
      /^\d+\.\d\s+mol\/m²\/d$/,
    );

    // Reverse DLI -> PPFD mode and target DLI slider
    await clickButton(card, root, '[data-dlimode="dli_to_ppfd"]', "dli_to_ppfd btn");
    assert.equal(
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-dlimode="dli_to_ppfd"]'),
        "dli_to_ppfd btn",
      ).getAttribute("aria-pressed"),
      "true",
    );
    await setSlider(card, root, "in-target-dli", "42");
    assertSliderAria(root, "in-target-dli", "out-target-dli", "42 mol/m²/d");
    assert.ok(root.getElementById("out-dli")?.textContent?.includes("µmol/m²/s"));

    await clickButton(card, root, '[data-dlimode="ppfd_to_dli"]', "ppfd_to_dli btn");
    assert.ok(root.getElementById("in-ppfd"));

    // VPD tab: no tent target badge when vpd_kpa target is omitted; all 3 VPD sliders + aria-valuetext
    await clickButton(card, root, '[data-calc="vpd"]', "vpd pill");
    assert.equal(root.getElementById("out-vpd-tent-badge"), null);
    assert.ok(root.querySelector(".calc-tip-label kc-tooltip"));
    await setSlider(card, root, "in-air-temp", "25.5");
    await setSlider(card, root, "in-rh", "62");
    await setSlider(card, root, "in-leaf-offset", "0.5");
    assertSliderAria(root, "in-air-temp", "out-air-temp", "25.5 °C");
    assertSliderAria(root, "in-rh", "out-rh", "62%");
    assertSliderAria(root, "in-leaf-offset", "out-leaf-offset", "+0.5 °C");
    assert.match(
      mustEl<HTMLElement>(root.getElementById("out-vpd"), "#out-vpd").textContent?.trim() ?? "",
      /^\d+\.\d{2}\s+kPa$/,
    );

    // Night tab: daytime tent basis banner with jump-to-VPD action, EN #out-night-rh, and night sliders
    await clickButton(card, root, '[data-calc="night"]', "night pill");
    const nightBasis = mustEl<HTMLElement>(
      root.querySelector("[data-night-basis]"),
      "[data-night-basis]",
    );
    assert.ok(nightBasis.textContent?.includes("25.5 °C"));
    assert.ok(nightBasis.textContent?.includes("62%"));
    await clickButton(card, root, '[data-calc-jump="vpd"]', "night basis edit link");
    assert.ok(root.querySelector('[data-calc-panel="vpd"]'));
    await clickButton(card, root, '[data-calc="night"]', "night pill again");
    await setSlider(card, root, "in-night-temp", "18.5");
    await setSlider(card, root, "in-room-temp", "28");
    await setSlider(card, root, "in-room-rh", "80");
    assertSliderAria(root, "in-night-temp", "out-night-temp", "18.5 °C");
    assertSliderAria(root, "in-room-temp", "out-room-temp", "28.0 °C");
    assertSliderAria(root, "in-room-rh", "out-room-rh", "80%");
    const enNightRh =
      mustEl<HTMLElement>(
        root.getElementById("out-night-rh"),
        "#out-night-rh",
      ).textContent?.trim() ?? "";
    assert.match(enNightRh, /^\d+\.\d%$/);
    assert.ok(!enNightRh.includes("\u00a0%"), "EN #out-night-rh must not insert DIN 5008 spacing");
    assert.ok(root.getElementById("out-delta-ah")?.textContent?.includes("−"));

    // EC tab: PPM scale subtitles, mix-ratio legend, aria-valuetext, and extreme ratios (< 18%)
    await clickButton(card, root, '[data-calc="ec"]', "ec pill");
    assert.ok(root.textContent?.includes("US · Hanna"));
    assert.ok(root.textContent?.includes("EU · Eutech"));
    assert.ok(root.textContent?.includes("AU · Truncheon"));
    assert.ok(root.querySelector(".mix-ratio-legend"));
    await setSlider(card, root, "in-ec", "2.1");
    await setSlider(card, root, "in-mix-l", "25");
    assertSliderAria(root, "in-ec", "out-ec", "2.10 mS/cm");
    assertSliderAria(root, "in-mix-l", "out-mix-l", "25 L");
    assert.equal(
      mustEl<HTMLElement>(root.getElementById("out-ppm-500"), "#out-ppm-500").textContent?.trim(),
      "1,050",
    );
    // tapEc = 1.5, baseEc = 0.05 -> tapPct ~ 3% (< 18%)
    await setSlider(card, root, "in-tap-ec", "1.5");
    await setSlider(card, root, "in-base-ec", "0.05");
    assertSliderAria(root, "in-tap-ec", "out-tap-ec", "1.50 mS/cm");
    assertSliderAria(root, "in-base-ec", "out-base-ec", "0.05 mS/cm");
    assert.equal(root.querySelector(".mix-seg-tap")?.textContent?.trim(), "");
    const roSeg = root.querySelector(".mix-seg-ro")?.textContent?.trim() ?? "";
    assert.match(roSeg, /^\d+%$/);
    // tapEc = 0.4, baseEc = 0.5 -> tapPct = 100%, roPct = 0% (< 18%)
    await setSlider(card, root, "in-tap-ec", "0.4");
    await setSlider(card, root, "in-base-ec", "0.5");
    assert.equal(root.querySelector(".mix-seg-tap")?.textContent?.trim(), "100%");
    assert.equal(root.querySelector(".mix-seg-ro")?.textContent?.trim(), "");

    // Reset to live restores live-synced state and values across panels
    await clickButton(card, root, "#btn-reset-live", "#btn-reset-live");
    assert.ok(root.querySelector("[data-calc-live-bar] .calc-live-state.is-synced"));
    assert.equal(root.getElementById("btn-reset-live"), null);
    await clickButton(card, root, '[data-calc="dli"]', "dli pill after reset");
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd").value, "710");
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value,
      "18",
    );
    await clickButton(card, root, '[data-calc="vpd"]', "vpd pill after reset");
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
      "24.5",
    );
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-rh"), "#in-rh").value, "58");
  });

  test("DLI calculator suppresses contradictory generic Vegetative stage badge when synced Flower tent target matches", async () => {
    const { hass } = createMockHass({
      language: "en",
      states: {
        "sensor.f1_status": { state: "optimal", attributes: { is_lights_on: true } },
        // 900 µmol/m²/s * 12 h = 38.9 mol/m²/d (inside Flower 35–45, avoids clashing with generic Vegetative 18–40)
        "sensor.f1_ppfd": { state: "900", attributes: {} },
      },
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeCalcConfig({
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
      }),
      hass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "calculators" });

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
    await setSlider(card, root, "in-ppfd", "350");
    assert.ok(root.getElementById("out-dli-badge"));
    assert.ok(root.getElementById("out-dli-tent-badge")?.classList.contains("badge-warn"));
  });

  test("German calculators format decimal commas, DIN 5008 percent spacing in #out-night-rh, and aria-valuetext", async () => {
    const { hass } = createMockHass({ language: "de" });
    const deCard = await mountCard(KrautControlFieldGuideCard, {
      config: makeCalcConfig({ language: "de" }),
      hass,
      settle: false,
    });
    await waitForTabReady(deCard, { tab: "calculators" });

    const deRoot = mustEl<ShadowRoot>(deCard.shadowRoot, "de shadowRoot");

    // DLI panel: DE thousands dot, DIN 5008 Std. suffix, decimal comma in DLI output, preset labels
    await setSlider(deCard, deRoot, "in-ppfd", "1050");
    assertSliderAria(deRoot, "in-ppfd", "out-ppfd", "1.050\u00a0µmol/m²/s");
    assertSliderAria(deRoot, "in-hours", "out-hours", "12\u00a0Std.");
    assert.match(
      mustEl<HTMLElement>(deRoot.getElementById("out-dli"), "#out-dli").textContent?.trim() ?? "",
      /^\d+,\d\s+mol\/m²\/d$/,
    );
    await clickButton(deCard, deRoot, '[data-hours="18"]', "de preset 18h");
    assertSliderAria(deRoot, "in-hours", "out-hours", "18\u00a0Std.");
    assert.ok(
      mustEl<HTMLButtonElement>(
        deRoot.querySelector('[data-hours="18"]'),
        "de preset 18h",
      ).textContent?.includes("18\u00a0Std."),
    );

    // VPD panel: decimal commas, DIN 5008 percent spacing, typographic minus, tooltip, aria-valuetext
    await clickButton(deCard, deRoot, '[data-calc="vpd"]', "de vpd");
    assertSliderAria(deRoot, "in-air-temp", "out-air-temp", "24,5 °C");
    assertSliderAria(deRoot, "in-rh", "out-rh", "52\u00a0%");
    assertSliderAria(deRoot, "in-leaf-offset", "out-leaf-offset", "−1,5 °C");
    assert.match(
      mustEl<HTMLElement>(deRoot.getElementById("out-vpd"), "#out-vpd").textContent?.trim() ?? "",
      /^\d+,\d{2}\s+kPa$/,
    );
    assert.ok(deRoot.querySelector(".slider-row.has-tooltip"));

    // Night panel: DIN 5008 non-breaking space + decimal comma in #out-night-rh, basis banner, and SVG
    await clickButton(deCard, deRoot, '[data-calc="night"]', "de night");
    const deNightBasis = mustEl<HTMLElement>(
      deRoot.querySelector("[data-night-basis]"),
      "de [data-night-basis]",
    );
    assert.ok(deNightBasis.textContent?.includes("24,5 °C"));
    assert.ok(deNightBasis.textContent?.includes("52\u00a0%"));
    assertSliderAria(deRoot, "in-night-temp", "out-night-temp", "19,0 °C");
    assertSliderAria(deRoot, "in-room-temp", "out-room-temp", "21,0 °C");
    assertSliderAria(deRoot, "in-room-rh", "out-room-rh", "48\u00a0%");
    const deNightRh =
      mustEl<HTMLElement>(
        deRoot.getElementById("out-night-rh"),
        "#out-night-rh",
      ).textContent?.trim() ?? "";
    assert.match(deNightRh, /^\d+,\d\u00a0%$/);
    assert.match(
      mustEl<HTMLElement>(
        deRoot.getElementById("out-tent-ah"),
        "#out-tent-ah",
      ).textContent?.trim() ?? "",
      /^\d+,\d\s+g\/m³$/,
    );
    const nightSlot = mustEl<HTMLElement>(
      deRoot.querySelector('[data-chart-slot="night"]'),
      "de night chart slot",
    );
    assert.ok(nightSlot.textContent?.includes("70\u00a0%"));
    assert.ok(nightSlot.innerHTML.includes("var(--fg-err-text"));

    // EC panel: decimal commas, DE thousands dot on PPM, DIN 5008 percent spacing in mix legend
    await clickButton(deCard, deRoot, '[data-calc="ec"]', "de ec");
    await setSlider(deCard, deRoot, "in-ec", "2.1");
    assertSliderAria(deRoot, "in-ec", "out-ec", "2,10 mS/cm");
    assertSliderAria(deRoot, "in-tap-ec", "out-tap-ec", "0,75 mS/cm");
    assertSliderAria(deRoot, "in-base-ec", "out-base-ec", "0,35 mS/cm");
    assertSliderAria(deRoot, "in-mix-l", "out-mix-l", "10 L");
    assert.equal(
      mustEl<HTMLElement>(deRoot.getElementById("out-ppm-500"), "#out-ppm-500").textContent?.trim(),
      "1.050",
    );
    assert.match(
      mustEl<HTMLElement>(deRoot.getElementById("out-tap-l"), "#out-tap-l").textContent?.trim() ??
        "",
      /^\d+,\d\s+L$/,
    );
    assert.ok(
      mustEl<HTMLElement>(
        deRoot.querySelector(".mix-ratio-legend"),
        "de .mix-ratio-legend",
      ).textContent?.includes("\u00a0%"),
    );
  });

  test("CalcController and card guard 0h photoperiod and dark-period 0 PPFD on initial sync and reset-to-live", async () => {
    // CalcController skips syncing hours when hoursOn <= 0 (Drying/Curing)
    const dryCalc = new FieldGuideCalcController(stubCalcHost, {
      getLive: () => ({
        temp: 19,
        rh: 58,
        vpd: 0.9,
        dli: null,
        ppfd: null,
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
    dryCalc.hours = 12;
    dryCalc.syncLive();
    assert.equal(dryCalc.hours, 12);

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
      getFallbackTelemetry: () => ({ ppfd: 680 }),
      persistSession: () => {},
    });
    darkCalc.syncLive();
    assert.equal(darkCalc.ppfd, 750);

    // Card-level dark-period ppfd: 0 behavior on initial sync, reset-to-live, and lights-on recovery
    const darkStates = {
      "sensor.dark_status": { state: "optimal", attributes: { is_lights_on: false } },
      "sensor.dark_temp": { state: "20.5", attributes: {} },
      "sensor.dark_rh": { state: "54", attributes: {} },
      "sensor.dark_ppfd": { state: "0", attributes: {} },
    };
    const { hass: darkHass } = createMockHass({ language: "en", states: darkStates });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeCalcConfig({
        tent_contexts: [
          {
            entry_id: "dark_tent",
            name: "Night Flower Tent",
            phase: "late_flower",
            is_lights_on: false,
            targets: { hours_on: 12 },
            entities: {
              status: "sensor.dark_status",
              temp: "sensor.dark_temp",
              rh: "sensor.dark_rh",
              ppfd: "sensor.dark_ppfd",
            },
          },
        ],
      }),
      hass: darkHass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "calculators" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    // Initial dark sync keeps default 750 PPFD instead of clamping dark-period 0 PPFD to 100
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd").value, "750");
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value,
      "12",
    );
    assert.ok(root.querySelector("[data-calc-live-bar] .calc-live-state.is-synced"));

    // Simulate edits across DLI and VPD during dark period
    await setSlider(card, root, "in-ppfd", "920");
    await clickButton(card, root, '[data-hours="18"]', "preset 18h");
    await clickButton(card, root, '[data-calc="vpd"]', "vpd pill");
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-leaf-offset"), "#in-leaf-offset").value,
      "0",
    );
    await setSlider(card, root, "in-air-temp", "26.5");
    await setSlider(card, root, "in-rh", "65");

    const resetBtn = mustEl<HTMLButtonElement>(
      root.getElementById("btn-reset-live"),
      "#btn-reset-live",
    );
    assert.ok(resetBtn.title.includes("Night Flower Tent"));

    // Reset to live restores live temp/RH/hours while guarding dark-period 0 PPFD from clamping to 100
    resetBtn.click();
    await card.updateComplete;
    assert.ok(root.querySelector("[data-calc-live-bar] .calc-live-state.is-synced"));
    assert.equal(root.getElementById("btn-reset-live"), null);
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-air-temp"), "#in-air-temp").value,
      "20.5",
    );
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-rh"), "#in-rh").value, "54");

    await clickButton(card, root, '[data-calc="dli"]', "dli pill");
    assert.equal(
      mustEl<HTMLInputElement>(root.getElementById("in-hours"), "#in-hours").value,
      "12",
    );
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd").value, "920");

    // Once lights turn back ON with positive PPFD, synced calculator auto-updates PPFD live
    card.hass = {
      ...darkHass,
      states: {
        ...darkStates,
        "sensor.dark_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.dark_ppfd": { state: "840", attributes: {} },
      },
    };
    await settle(card);
    assert.equal(mustEl<HTMLInputElement>(root.getElementById("in-ppfd"), "#in-ppfd").value, "840");
    assertSliderAria(root, "in-ppfd", "out-ppfd", "840\u00a0µmol/m²/s");
  });

  test("persists and restores active panel, DLI mode, dirty sliders, and reset-to-live across VPD, Night RH, DLI, and EC", async () => {
    const liveStates = {
      "sensor.sess_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.sess_temp": { state: "24.5", attributes: {} },
      "sensor.sess_rh": { state: "55", attributes: {} },
      "sensor.sess_ppfd": { state: "700", attributes: {} },
      "sensor.sess_room_temp": { state: "20.5", attributes: {} },
      "sensor.sess_room_rh": { state: "46", attributes: {} },
    };
    const config = makeCalcConfig({
      growbox: "session_calc_tent",
      tent_contexts: [
        {
          entry_id: "session_calc_tent",
          name: "Session Tent",
          phase: "early_veg",
          targets: { hours_on: 18 },
          entities: {
            status: "sensor.sess_status",
            temp: "sensor.sess_temp",
            rh: "sensor.sess_rh",
            ppfd: "sensor.sess_ppfd",
            room_temp: "sensor.sess_room_temp",
            room_rh: "sensor.sess_room_rh",
          },
        },
      ],
    });

    // First mount: mutate sliders across DLI, VPD, Night RH, and EC
    const { hass: hass1 } = createMockHass({ language: "en", states: liveStates });
    const card1 = await mountCard(KrautControlFieldGuideCard, {
      config,
      hass: hass1,
      settle: false,
    });
    await waitForTabReady(card1, { tab: "calculators" });
    const root1 = mustEl<ShadowRoot>(card1.shadowRoot, "card1 shadowRoot");

    await setSlider(card1, root1, "in-ppfd", "980");
    await setSlider(card1, root1, "in-hours", "16");
    await clickButton(card1, root1, '[data-dlimode="dli_to_ppfd"]', "card1 dli_to_ppfd");
    await setSlider(card1, root1, "in-target-dli", "44");

    await clickButton(card1, root1, '[data-calc="vpd"]', "card1 vpd");
    await setSlider(card1, root1, "in-air-temp", "27.5");
    await setSlider(card1, root1, "in-rh", "64");
    await setSlider(card1, root1, "in-leaf-offset", "-0.5");

    await clickButton(card1, root1, '[data-calc="night"]', "card1 night");
    await setSlider(card1, root1, "in-night-temp", "17.5");
    await setSlider(card1, root1, "in-room-temp", "23.5");
    await setSlider(card1, root1, "in-room-rh", "58");

    await clickButton(card1, root1, '[data-calc="ec"]', "card1 ec");
    await setSlider(card1, root1, "in-ec", "2.25");
    await setSlider(card1, root1, "in-tap-ec", "0.95");
    await setSlider(card1, root1, "in-base-ec", "0.3");
    await setSlider(card1, root1, "in-mix-l", "40");

    // Second mount in the same session: restores EC panel, dirty state, and all 4 calculators without live overwrite
    const { hass: hass2 } = createMockHass({ language: "en", states: liveStates });
    const card2 = await mountCard(KrautControlFieldGuideCard, {
      config,
      hass: hass2,
      settle: false,
    });
    await waitForTabReady(card2, { tab: "calculators" });
    const root2 = mustEl<ShadowRoot>(card2.shadowRoot, "card2 shadowRoot");

    assert.ok(root2.querySelector('[data-calc-panel="ec"]'));
    assert.equal(
      mustEl<HTMLButtonElement>(
        root2.querySelector('[data-calc="ec"]'),
        "card2 ec pill",
      ).getAttribute("aria-pressed"),
      "true",
    );
    assert.ok(root2.querySelector("[data-calc-live-bar] .calc-live-state.is-sim"));
    assert.ok(root2.getElementById("btn-reset-live"));

    assertSliderAria(root2, "in-ec", "out-ec", "2.25 mS/cm");
    assertSliderAria(root2, "in-tap-ec", "out-tap-ec", "0.95 mS/cm");
    assertSliderAria(root2, "in-base-ec", "out-base-ec", "0.30 mS/cm");
    assertSliderAria(root2, "in-mix-l", "out-mix-l", "40 L");

    await clickButton(card2, root2, '[data-calc="night"]', "card2 night");
    const restoredBasis = mustEl<HTMLElement>(
      root2.querySelector("[data-night-basis]"),
      "card2 [data-night-basis]",
    );
    assert.ok(restoredBasis.textContent?.includes("27.5 °C"));
    assert.ok(restoredBasis.textContent?.includes("64%"));
    assertSliderAria(root2, "in-night-temp", "out-night-temp", "17.5 °C");
    assertSliderAria(root2, "in-room-temp", "out-room-temp", "23.5 °C");
    assertSliderAria(root2, "in-room-rh", "out-room-rh", "58%");

    await clickButton(card2, root2, '[data-calc="vpd"]', "card2 vpd");
    assertSliderAria(root2, "in-air-temp", "out-air-temp", "27.5 °C");
    assertSliderAria(root2, "in-rh", "out-rh", "64%");
    assertSliderAria(root2, "in-leaf-offset", "out-leaf-offset", "−0.5 °C");

    await clickButton(card2, root2, '[data-calc="dli"]', "card2 dli");
    assert.equal(
      mustEl<HTMLButtonElement>(
        root2.querySelector('[data-dlimode="dli_to_ppfd"]'),
        "card2 dli_to_ppfd",
      ).getAttribute("aria-pressed"),
      "true",
    );
    assertSliderAria(root2, "in-target-dli", "out-target-dli", "44 mol/m²/d");
    assertSliderAria(root2, "in-hours", "out-hours", "16 h");
    await clickButton(card2, root2, '[data-dlimode="ppfd_to_dli"]', "card2 ppfd_to_dli");
    assertSliderAria(root2, "in-ppfd", "out-ppfd", "980\u00a0µmol/m²/s");

    // Resetting to live persists calcDirty=false so a subsequent mount starts synced to live sensors
    await clickButton(card2, root2, "#btn-reset-live", "card2 #btn-reset-live");
    assert.ok(root2.querySelector("[data-calc-live-bar] .calc-live-state.is-synced"));

    const { hass: hass3 } = createMockHass({ language: "en", states: liveStates });
    const card3 = await mountCard(KrautControlFieldGuideCard, {
      config,
      hass: hass3,
      settle: false,
    });
    await waitForTabReady(card3, { tab: "calculators" });
    const root3 = mustEl<ShadowRoot>(card3.shadowRoot, "card3 shadowRoot");

    assert.ok(root3.querySelector("[data-calc-live-bar] .calc-live-state.is-synced"));
    assert.equal(root3.getElementById("btn-reset-live"), null);
    assertSliderAria(root3, "in-ppfd", "out-ppfd", "700\u00a0µmol/m²/s");
    assertSliderAria(root3, "in-hours", "out-hours", "18 h");
    await clickButton(card3, root3, '[data-calc="vpd"]', "card3 vpd");
    assertSliderAria(root3, "in-air-temp", "out-air-temp", "24.5 °C");
    assertSliderAria(root3, "in-rh", "out-rh", "55%");
  });
});

describe("Field Guide locale versioning and live cross-tab UX", () => {
  test("locale controller resolves cache-busting version queries and appends them to locale JSON fetches", async () => {
    const fetchedUrls: string[] = [];
    const origFetch = globalThis.fetch;
    try {
      // Exercise entry-query and build-version resolution branches in resolveLocaleVersionQuery()
      setLocaleVersionQuery(null);
      vi.stubGlobal("__kcBundleVersionQuery", "?v=9.9.9");
      assert.equal(resolveLocaleVersionQuery(), "?v=9.9.9");
      vi.stubGlobal("__kcBundleVersionQuery", undefined);
      vi.stubGlobal("__KC_BUILD_VERSION__", "2.5.0");
      assert.equal(resolveLocaleVersionQuery(), "?v=2.5.0");
      vi.stubGlobal("__KC_BUILD_VERSION__", undefined);
      assert.equal(typeof resolveLocaleVersionQuery(), "string");

      setLocaleVersionQuery("?v=1.2.3");
      assert.equal(resolveLocaleVersionQuery(), "?v=1.2.3");
      vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        fetchedUrls.push(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        );
        return origFetch(input, init);
      });

      const { hass } = createMockHass({ language: "en" });
      const card = await mountCard(KrautControlFieldGuideCard, {
        config: {
          language: "en",
          initial_tab: "diagnostics",
          locale_base_url: "/kraut_control_static/field_guide_locale_version_test",
          tent_contexts: [],
        },
        hass,
        settle: false,
      });
      await waitForTabReady(card, { tab: "diagnostics" });
      assert.ok(fetchedUrls.some((u) => u.includes("/en.json?v=1.2.3")));
    } finally {
      setLocaleVersionQuery(null);
      vi.unstubAllGlobals();
    }
  });

  test("handles diagnostics quick-search, live phase watch, multi-token chapter search, and live dark-guard AI save UX", async () => {
    let turn = 0;
    const { hass: baseHass } = createMockHass({
      language: "en",
      states: {
        "sensor.live_status": { state: "optimal", attributes: { is_lights_on: true } },
        "select.live_phase": { state: "early_veg" },
      },
      callWS: (msg) => {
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
          };
        }
        return {};
      },
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "en",
        initial_tab: "diagnostics",
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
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
      },
      hass: baseHass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "diagnostics" });
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Diagnostics quick-search filters across symptoms and clears cleanly
    const diagSearch = mustEl<HTMLInputElement>(
      root.getElementById("in-diag-search"),
      "#in-diag-search",
    );
    diagSearch.value = "botrytis";
    diagSearch.dispatchEvent(new Event("input"));
    await card.updateComplete;
    const matches = root.querySelectorAll<HTMLButtonElement>("[data-diag-search-hit]");
    assert.ok(matches.length >= 1);
    mustEl<HTMLButtonElement>(matches[0], "first diagnostics search match").click();
    await card.updateComplete;
    assert.ok(root.querySelector(".diag-detail"));

    diagSearch.value = "zzzz-nonexistent-symptom";
    diagSearch.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.ok(root.querySelector("[data-diag-search-empty]"));
    await clickButton(card, root, "[data-diag-search-clear]", "diag search clear");
    assert.equal(diagSearch.value, "");

    // Live phase entity update reflects in Targets active row when select.live_phase changes
    card.hass = {
      ...baseHass,
      states: {
        ...baseHass.states,
        "select.live_phase": { state: "late_flower" },
      },
    };
    await settle(card);
    await clickButton(card, root, '[data-tab="targets"]', "targets tab");
    await waitForTabReady(card, { tab: "targets" });
    assert.ok(
      mustEl<HTMLElement>(
        root.querySelector("tr.row-active"),
        "active phase row",
      ).textContent?.includes("Late flower / ripening"),
    );

    // Multi-token handbook search matches non-adjacent tokens across title/summary
    await clickButton(card, root, '[data-tab="chapters"]', "chapters tab");
    await waitForTabReady(card, { tab: "chapters" });
    const searchIn = mustEl<HTMLInputElement>(root.getElementById("in-search"), "#in-search");
    searchIn.value = "vpd light";
    searchIn.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.ok(root.querySelectorAll(".chapter-row").length >= 1);

    // AI Check: multi-turn per-bubble Save shows "Selected answer", Escape closes Save panel,
    // Sources drawer close button uses proper Close label, and live dark period disables camera checkbox
    await clickButton(card, root, '[data-tab="ai_check"]', "ai tab");
    await waitForTabReady(card, { tab: "ai_check" });

    // Open Sources drawer (before chat runs) -> close button aria-label is "Close" (not "New chat")
    await clickButton(card, root, "#btn-ai-sources", "#btn-ai-sources");
    const closeSourcesBtn = mustEl<HTMLButtonElement>(
      root.querySelector("#ai-sources-drawer .ai-sources-close"),
      "sources close",
    );
    assert.equal(closeSourcesBtn.getAttribute("aria-label"), "Close");
    closeSourcesBtn.click();
    await card.updateComplete;

    await clickButton(card, root, "#btn-run-ai", "#btn-run-ai");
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
    mustEl<HTMLButtonElement>(bubbleSaveBtns[0], "first assistant bubble save button").click();
    await card.updateComplete;
    const savePanel = mustEl<HTMLElement>(
      root.querySelector('[data-ai-save-panel="true"]'),
      "save panel",
    );
    assert.ok((savePanel.textContent ?? "").includes("Selected answer"));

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
});
