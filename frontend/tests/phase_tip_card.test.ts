import assert from "node:assert/strict";
import test from "node:test";

import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlPhaseTipCard } = await import("../src/cards/phase-tip-card.ts");

test("Lit Phase Tip card hydrates via WS and refreshes live on growth_phase changes", async () => {
  assert.ok(customElements.get("kraut-control-phase-tip-card"));
  assert.ok(
    window.customCards?.some((c) => c.type === "kraut-control-phase-tip-card"),
  );
  assert.equal(
    KrautControlPhaseTipCard.getStubConfig().type,
    "custom:kraut-control-phase-tip-card",
  );

  const wsCalls: Array<Record<string, unknown>> = [];
  const card = document.createElement(
    "kraut-control-phase-tip-card",
  ) as InstanceType<typeof KrautControlPhaseTipCard>;
  document.body.appendChild(card);
  card.setConfig({ growbox: "Flower Tent" });

  let phaseCalls = 0;
  const mockCallWS = async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
    wsCalls.push(msg);
    phaseCalls += 1;
    if (phaseCalls === 1) {
      const first: PhaseTipPayload = {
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
      return first as T;
    }
    const second: PhaseTipPayload = {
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
    return second as T;
  };

  const baseHass: HomeAssistant = {
    locale: { language: "en" },
    states: {
      "select.flower_tent_growth_phase": { state: "early_veg", attributes: {} },
    },
    callWS: mockCallWS,
  };
  card.hass = baseHass;
  await settle(card);

  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].type, "kraut_control/phase_tip");
  assert.equal(wsCalls[0].growbox, "Flower Tent");
  assert.ok(card.shadowRoot?.textContent?.includes("Early Veg"));
  assert.ok(card.shadowRoot?.textContent?.includes("Customized vs. recommendation"));
  assert.ok(card.shadowRoot?.textContent?.includes("Coco"));

  // Unrelated state update does NOT re-fetch
  card.hass = {
    ...baseHass,
    states: {
      ...baseHass.states,
      "sensor.clock": { state: "12:05", attributes: {} },
    },
  };
  await settle(card);
  assert.equal(wsCalls.length, 1);

  // Switching growth_phase entity triggers automatic live refresh
  card.hass = {
    ...baseHass,
    states: {
      ...baseHass.states,
      "select.flower_tent_growth_phase": { state: "early_flower", attributes: {} },
    },
  };
  await settle(card);
  assert.equal(wsCalls.length, 2);
  assert.ok(card.shadowRoot?.textContent?.includes("Early / Mid Flower"));
  card.remove();
});
