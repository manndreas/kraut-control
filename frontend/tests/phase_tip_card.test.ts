import assert from "node:assert/strict";
import { test, vi } from "vitest";

import type { PhaseTipCardConfig } from "../src/cards/phase-tip-card.ts";
import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlPhaseTipCard } = await import("../src/cards/phase-tip-card.ts");

test("Lit Phase Tip card hydrates via WS and refreshes live on growth_phase changes", async () => {
  assert.ok(customElements.get("kraut-control-phase-tip-card"));
  assert.ok(window.customCards?.some((c) => c.type === "kraut-control-phase-tip-card"));
  assert.equal(
    KrautControlPhaseTipCard.getStubConfig().type,
    "custom:kraut-control-phase-tip-card",
  );

  const wsCalls: Array<Record<string, unknown>> = [];
  const card = document.createElement("kraut-control-phase-tip-card") as InstanceType<
    typeof KrautControlPhaseTipCard
  >;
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

test("Phase Tip card sizing, hass getter/setter, waiting/loading/empty/error states, and retry cooldown", async () => {
  const card = document.createElement("kraut-control-phase-tip-card") as InstanceType<
    typeof KrautControlPhaseTipCard
  >;
  document.body.appendChild(card);

  const nowSpy = vi.spyOn(Date, "now");
  let fakeNow = 2_000_000;
  nowSpy.mockImplementation(() => fakeNow);

  try {
    assert.equal(card.getCardSize(), 4);
    assert.deepEqual(card.getGridOptions(), { columns: 12, rows: "auto" });
    assert.equal(card.hass, null);

    // Waiting state before hass is set
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Waiting for KrautControl…"));

    // hass without callWS stays in waiting state safely
    const noWsHass = { locale: { language: "en" } } as unknown as HomeAssistant;
    card.hass = noWsHass;
    assert.equal(card.hass, noWsHass);
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Waiting for KrautControl…"));

    // Loading state while WS call is in-flight, and setConfig after hass passes entity_id
    let resolvePending!: (val: PhaseTipPayload) => void;
    const sentMsgs: Array<Record<string, unknown>> = [];
    const loadingHass: HomeAssistant = {
      locale: { language: "en" },
      states: { "select.my_phase": { state: "seedling" } },
      callWS: <T>(msg: Record<string, unknown>): Promise<T> => {
        sentMsgs.push(msg);
        return new Promise<T>((resolve) => {
          resolvePending = (val) => resolve(val as T);
        });
      },
    };
    card.hass = loadingHass;
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Loading KrautControl phase tip…"));

    // Calling setConfig while hass is set triggers refresh with entity_id (and without growbox)
    card.setConfig({ entity: "select.my_phase" });
    await settle(card);
    assert.ok(
      sentMsgs.some(
        (m) =>
          m.type === "kraut_control/phase_tip" && m.entity_id === "select.my_phase" && !m.growbox,
      ),
    );
    resolvePending({
      found: false,
      language: "en",
      heading: "",
      empty_message: "Configure a growbox first.",
    });
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Configure a growbox first."));

    // found: false without empty_message falls back to default copy
    card.hass = {
      locale: { language: "en" },
      states: {},
      callWS: async <T>(): Promise<T> => ({ found: false, language: "en" }) as T,
    };
    card.setConfig(undefined as unknown as PhaseTipCardConfig);
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("No active KrautControl growbox found."));

    // Error state + 15s cooldown + recovery after cooldown expires (fresh card so _data starts null)
    const errCard = document.createElement("kraut-control-phase-tip-card") as InstanceType<
      typeof KrautControlPhaseTipCard
    >;
    document.body.appendChild(errCard);
    try {
      let errCalls = 0;
      const makeErrHass = (): HomeAssistant => ({
        locale: { language: "en" },
        states: {},
        callWS: async <T>(): Promise<T> => {
          errCalls += 1;
          if (errCalls === 1) {
            throw { code: "unknown_error", message: "Phase tip backend unreachable" };
          }
          return {
            found: true,
            language: "en",
            heading: "Field Guide · Phase Tip",
            phase_title: "Late Veg",
            tips: ["Recovered cleanly."],
          } as PhaseTipPayload as T;
        },
      });
      errCard.setConfig({ growbox: "Retry Tent" });
      errCard.hass = makeErrHass();
      await settle(errCard);
      assert.equal(errCalls, 1);
      const errEl = errCard.shadowRoot!.querySelector('.pt-error[role="alert"]');
      assert.ok(errEl);
      assert.ok(errEl.textContent!.includes("Phase tip backend unreachable"));

      // Immediate identical hass assignment is throttled by cooldown
      errCard.hass = makeErrHass();
      await settle(errCard);
      assert.equal(errCalls, 1);

      // Advancing past 15s retries and recovers
      fakeNow += 16_000;
      errCard.hass = makeErrHass();
      await settle(errCard);
      assert.equal(errCalls, 2);
      assert.equal(errCard.shadowRoot!.querySelector(".pt-error") !== null, false);
      assert.ok(errCard.shadowRoot!.textContent!.includes("Recovered cleanly."));
    } finally {
      errCard.remove();
    }

    card.hass = null;
    assert.equal(card.hass, null);
  } finally {
    nowSpy.mockRestore();
    card.remove();
  }
});

test("Phase Tip card supports show_header toggle, multiple deviations, German locale, missing optionals, and URL safety", async () => {
  const card = document.createElement("kraut-control-phase-tip-card") as InstanceType<
    typeof KrautControlPhaseTipCard
  >;
  document.body.appendChild(card);

  try {
    const wsMsgs: Array<Record<string, unknown>> = [];
    let payload: PhaseTipPayload = {
      found: true,
      language: "de",
      heading: "Praxis-Guide · Phasen-Tipp",
      phase_title: "Späte Blüte",
      targets_label: "Ziele",
      targets_summary: "22–24 °C · 42–48% rF",
      deviates_label: "Abweichung von Empfehlung",
      rec_short: "Empf.",
      deviations: [
        {
          label: "Tagtemp.",
          configured: "25 °C",
          recommended: "22–24 °C",
          source: "Offset",
        },
        {
          label: "rF max",
          configured: "55%",
          recommended: "48%",
          source: "Rezept",
        },
      ],
      tips: ["Umluft in den letzten Wochen hoch halten."],
      chapter_label: "Kapitel öffnen",
      chapter_url: "javascript:alert(1)",
    };

    const hass: HomeAssistant = {
      locale: { language: "de" },
      states: {},
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        wsMsgs.push(msg);
        return payload as T;
      },
    };

    // German locale, no growbox badge, 2 deviations (joined with ·), unsafe javascript: URL blocked
    card.setConfig({ language: "de", show_header: true });
    card.hass = hass;
    await settle(card);

    assert.equal(wsMsgs[0].language, "de");
    const root = card.shadowRoot!;
    assert.ok(root.querySelector(".pt-header"));
    assert.equal(root.querySelector(".pt-tent-badge"), null);
    assert.ok(root.querySelector(".pt-deviations")?.textContent?.includes(" · "));
    assert.ok(root.querySelector(".pt-deviations")?.textContent?.includes("rF max"));
    assert.equal(root.querySelector(".pt-footer"), null, "unsafe chapter_url must not render");

    // show_header: false, missing targets_summary/arrays, and valid http:// chapter_url
    payload = {
      found: true,
      language: "de",
      heading: "Praxis-Guide",
      phase_title: "Trocknung",
      chapter_label: "Trocknungs-Kapitel",
      chapter_url: "http://example.invalid/drying",
    };
    card.setConfig({ language: "de", show_header: false });
    await settle(card);

    assert.equal(root.querySelector(".pt-header"), null);
    assert.equal(root.querySelector(".pt-targets"), null);
    assert.equal(root.querySelector(".pt-deviations"), null);
    assert.equal(
      root.querySelector("ul.pt-list"),
      null,
      "empty tips/subTips must not render empty <ul>",
    );
    const link = root.querySelector("a.pt-link") as HTMLAnchorElement | null;
    assert.ok(link);
    assert.equal(link.getAttribute("href"), "http://example.invalid/drying");
    assert.ok(link.textContent!.includes("Trocknungs-Kapitel"));

    // German waiting / loading / not-found fallback copy
    const deCard = document.createElement("kraut-control-phase-tip-card") as InstanceType<
      typeof KrautControlPhaseTipCard
    >;
    document.body.appendChild(deCard);
    try {
      deCard.setConfig({ language: "de" });
      await settle(deCard);
      assert.ok(deCard.shadowRoot!.textContent!.includes("Warte auf KrautControl…"));

      let resolveDe!: (v: PhaseTipPayload) => void;
      deCard.hass = {
        locale: { language: "de" },
        states: {},
        callWS: <T>(): Promise<T> =>
          new Promise<T>((resolve) => {
            resolveDe = (v) => resolve(v as T);
          }),
      };
      await settle(deCard);
      assert.ok(deCard.shadowRoot!.textContent!.includes("KrautControl-Phasentipp wird geladen…"));
      resolveDe({ found: false, language: "de", heading: "" });
      await settle(deCard);
      assert.ok(
        deCard.shadowRoot!.textContent!.includes("Keine aktive KrautControl-Growbox gefunden."),
      );
    } finally {
      deCard.remove();
    }
  } finally {
    card.remove();
  }
});

test("Phase Tip card refreshes on status_entity_id phase attribute change and guards against stale responses", async () => {
  const card = document.createElement("kraut-control-phase-tip-card") as InstanceType<
    typeof KrautControlPhaseTipCard
  >;
  document.body.appendChild(card);

  try {
    // 1. Refresh when status_entity_id.attributes.phase changes or config.entity state changes
    let calls = 0;
    const makeHass = (statusPhase: string, entityState: string): HomeAssistant => ({
      locale: { language: "en" },
      states: {
        "sensor.tent_status": { state: "optimal", attributes: { phase: statusPhase } },
        "select.tent_phase": { state: entityState },
      },
      callWS: async <T>(): Promise<T> => {
        calls += 1;
        return {
          found: true,
          language: "en",
          status_entity_id: "sensor.tent_status",
          heading: "Phase Tip",
          phase_title: `Phase #${calls} (${statusPhase})`,
          tips: [],
        } as PhaseTipPayload as T;
      },
    });

    card.setConfig({ entity: "select.tent_phase" });
    card.hass = makeHass("seedling", "seedling");
    await settle(card);
    assert.equal(calls, 1);

    // Changing status_entity_id phase attribute triggers refresh
    card.hass = makeHass("early_veg", "seedling");
    await settle(card);
    assert.equal(calls, 2);
    assert.ok(card.shadowRoot!.textContent!.includes("Phase #2 (early_veg)"));

    // Changing config.entity state (fallback when phase_entity_id is omitted) triggers refresh
    card.hass = makeHass("early_veg", "late_veg");
    await settle(card);
    assert.equal(calls, 3);

    // 2. Stale sequence guard on resolve and reject
    const pending: Array<{
      resolve: (v: PhaseTipPayload) => void;
      reject: (e: unknown) => void;
    }> = [];
    const deferredHass: HomeAssistant = {
      locale: { language: "en" },
      states: {},
      callWS: <T>(): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          pending.push({ resolve: (v) => resolve(v as T), reject });
        }),
    };
    card.hass = null;
    card.setConfig({ growbox: "Tent 1" });
    card.hass = deferredHass;
    assert.equal(pending.length, 1);

    card.setConfig({ growbox: "Tent 2" });
    assert.equal(pending.length, 2);

    // Stale #1 resolves -> ignored
    pending[0].resolve({
      found: true,
      language: "en",
      heading: "STALE",
      phase_title: "STALE PHASE",
    });
    await settle(card);
    assert.ok(!card.shadowRoot!.textContent!.includes("STALE PHASE"));

    card.setConfig({ growbox: "Tent 3" });
    assert.equal(pending.length, 3);

    // Stale #2 rejects -> ignored
    pending[1].reject(new Error("stale rejection"));
    await settle(card);
    assert.equal(card.shadowRoot!.querySelector(".pt-error"), null);

    // Fresh #3 resolves -> applied
    pending[2].resolve({
      found: true,
      language: "en",
      heading: "Fresh",
      phase_title: "Flush",
      tips: ["Use plain water if scheduled."],
    });
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Flush"));

    // Disconnecting mid-fetch ignores late resolution
    card.setConfig({ growbox: "Tent 4" });
    assert.equal(pending.length, 4);
    card.remove();
    pending[3].resolve({
      found: true,
      language: "en",
      heading: "Late",
      phase_title: "LATE_AFTER_DISCONNECT",
    });
    await settle(card);
    assert.ok(!card.shadowRoot!.textContent!.includes("LATE_AFTER_DISCONNECT"));
  } finally {
    card.remove();
  }
});
