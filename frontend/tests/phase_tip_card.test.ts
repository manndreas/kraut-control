import assert from "node:assert/strict";
import { test, vi } from "vitest";

import type { PhaseTipCardConfig } from "../src/cards/phase_tip/phase-tip-card.ts";
import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlPhaseTipCard } = await import("../src/cards/phase_tip/phase-tip-card.ts");

test("Lit Phase Tip card hydrates via WS, renders structured targets/markdown, and refreshes live on growth_phase changes", async () => {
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
        phase_title: "Early Veg (Custom Vegi)",
        custom_recipe_name: "Custom Vegi",
        targets_label: "Targets",
        targets: [
          { key: "temp", label: "Temperature", value: "24.5–25.5 °C", detail: "Night 20–21 °C" },
          { key: "rh", label: "Target RH", value: "60–65% RH", detail: "Max 68% RH" },
          { key: "vpd", label: "Leaf VPD", value: "0.80–1.00 kPa" },
          { key: "dli", label: "DLI", value: "20–30 mol/m²/d", detail: "309–463 µmol/m²/s" },
        ],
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
        tips: [
          "Keep **leaf VPD** steady at `0.80–1.00 kPa` without <img src=x onerror=alert(1)>.",
          "**When to advance:** Switch to *Late Veg* once side branches accelerate.",
        ],
        substrate_tips: [
          {
            label: "Substrate",
            name: "Coco",
            vwc_band: "50–68",
            tip: "Pulse at `pH 5.6–6.2` frequently.",
          },
        ],
        field_guide_path: "field-guide",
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
      targets: [
        { key: "temp", label: "Temperature", value: "24–25 °C" },
        { key: "rh", label: "Target RH", value: "48–52% RH" },
        { key: "vpd", label: "Leaf VPD", value: "1.20–1.40 kPa" },
      ],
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

  const root = card.shadowRoot!;
  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].type, "kraut_control/phase_tip");
  assert.equal(wsCalls[0].growbox, "Flower Tent");

  // Phase title deduplicated from custom_recipe_name badge
  assert.equal(root.querySelector(".pt-phase-title")?.textContent?.trim(), "Early Veg");
  assert.ok(root.querySelector(".pt-recipe-badge")?.textContent?.includes("Custom Vegi"));
  assert.equal(root.querySelectorAll(".pt-target-tile").length, 4);
  assert.ok(root.textContent?.includes("Customized vs. recommendation"));
  assert.ok(root.textContent?.includes("Coco"));
  assert.equal(root.querySelector(".pt-sub-vwc")?.textContent?.trim(), "VWC 50–68%");

  // Inline Markdown is rendered as HTML elements with zero raw markdown delimiters & zero XSS
  assert.ok(!root.textContent?.includes("**When to advance:**"));
  assert.ok(!root.textContent?.includes("`0.80–1.00 kPa`"));
  assert.equal(root.querySelector("img"), null, "raw HTML must stay escaped literal text");
  assert.ok(root.querySelector(".pt-tip-body strong")?.textContent === "leaf VPD");
  assert.ok(root.querySelector(".pt-tip-body code.pt-code")?.textContent === "0.80–1.00 kPa");
  assert.ok(root.querySelector(".pt-advance em")?.textContent === "Late Veg");
  assert.ok(root.querySelector(".pt-sub-tip code.pt-code")?.textContent === "pH 5.6–6.2");

  // Clickable Phase button dispatches HA hass-more-info for phase_entity_id and carries accessible Label-in-Name
  const moreInfoEvents: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoEvents.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  });
  const phaseBtn = root.querySelector<HTMLButtonElement>(".pt-phase-btn");
  assert.ok(phaseBtn);
  assert.equal(phaseBtn.getAttribute("aria-label"), "Early Veg — Change growth phase");
  phaseBtn.click();
  assert.deepEqual(moreInfoEvents, ["select.flower_tent_growth_phase"]);

  // Targets grid exposes list semantics with backend targets_label, deviations use role="note",
  // and external chapter link announces new-tab behavior with Label-in-Name.
  const targetsGrid = root.querySelector(".pt-targets-grid");
  assert.equal(targetsGrid?.getAttribute("role"), "list");
  assert.equal(targetsGrid?.getAttribute("aria-label"), "Targets");
  assert.equal(root.querySelectorAll('.pt-target-tile[role="listitem"]').length, 4);
  const deviationsEl = root.querySelector(".pt-deviations");
  assert.equal(deviationsEl?.getAttribute("role"), "note");
  assert.equal(deviationsEl?.getAttribute("aria-label"), "Customized vs. recommendation");
  const chapterLink = root.querySelector<HTMLAnchorElement>("a.pt-chapter-link");
  assert.equal(
    chapterLink?.getAttribute("aria-label"),
    "Read full chapter: 02 — Light & Photosynthesis (opens in new tab)",
  );

  // Clickable in-app Field Guide button triggers HA location-changed navigation
  let navEvents = 0;
  const onNav = () => {
    navEvents += 1;
  };
  window.addEventListener("location-changed", onNav);
  try {
    const guideBtn = root.querySelector<HTMLButtonElement>(".pt-guide-btn");
    assert.ok(guideBtn);
    guideBtn.click();
    assert.equal(navEvents, 1);
  } finally {
    window.removeEventListener("location-changed", onNav);
  }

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

  // Switching growth_phase entity triggers automatic live refresh (3-column grid variant)
  card.hass = {
    ...baseHass,
    states: {
      ...baseHass.states,
      "select.flower_tent_growth_phase": { state: "early_flower", attributes: {} },
    },
  };
  await settle(card);
  assert.equal(wsCalls.length, 2);
  assert.ok(root.textContent?.includes("Early / Mid Flower"));
  assert.ok(root.querySelector(".pt-targets-grid.is-cols-3"));
  card.remove();
});

test("Phase Tip card sizing, hass getter/setter, waiting/skeleton/empty/error states, and Retry button", async () => {
  const card = document.createElement("kraut-control-phase-tip-card") as InstanceType<
    typeof KrautControlPhaseTipCard
  >;
  document.body.appendChild(card);

  const nowSpy = vi.spyOn(Date, "now");
  const fakeNow = 2_000_000;
  nowSpy.mockImplementation(() => fakeNow);

  try {
    assert.equal(card.getCardSize(), 4);
    assert.deepEqual(card.getGridOptions(), { columns: "full", rows: "auto" });
    assert.equal(card.hass, null);

    await settle(card);
    assert.ok(card.shadowRoot!.querySelector(".kc-empty-state"));
    assert.ok(card.shadowRoot!.textContent!.includes("Waiting for KrautControl…"));

    // hass without callWS stays in waiting state safely
    const noWsHass = { locale: { language: "en" } } as unknown as HomeAssistant;
    card.hass = noWsHass;
    assert.equal(card.hass, noWsHass);
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Waiting for KrautControl…"));

    // Loading state while WS call is in-flight renders pulsing skeleton with aria-busy & aria-label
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
    const skel = card.shadowRoot!.querySelector('.kc-skeleton[aria-busy="true"]');
    assert.ok(skel);
    assert.equal(skel.getAttribute("aria-label"), "Loading KrautControl phase tip…");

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

    // Error + 15s cooldown + explicit Retry button recovery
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
      const errEl = errCard.shadowRoot!.querySelector('.kc-error-box[role="alert"]');
      assert.ok(errEl);
      assert.ok(errEl.textContent!.includes("Phase tip backend unreachable"));

      // Immediate identical hass assignment is throttled by 15 s cooldown
      errCard.hass = makeErrHass();
      await settle(errCard);
      assert.equal(errCalls, 1);

      // Clicking explicit Retry button bypasses cooldown and recovers immediately
      const retryBtn = errCard.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn");
      assert.ok(retryBtn);
      retryBtn.click();
      await settle(errCard);
      assert.equal(errCalls, 2);
      assert.equal(errCard.shadowRoot!.querySelector(".kc-error-box"), null);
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

test("Phase Tip card supports show_header toggle, 2-col targets, German locale VWC spacing, missing optionals, and URL safety", async () => {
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
      phase: "late_flower",
      phase_title: "Späte Blüte",
      targets_label: "Ziele",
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
      substrate_tips: [
        {
          label: "Substrat",
          name: "Coco",
          vwc_band: "50–68",
          tip: "Regelmäßig pulsen.",
        },
      ],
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

    // German locale: structured deviations, DE non-breaking space before %, no growbox badge, unsafe URL blocked
    card.setConfig({ language: "de", show_header: true });
    card.hass = hass;
    await settle(card);

    assert.equal(wsMsgs[0].language, "de");
    const root = card.shadowRoot!;
    assert.ok(root.querySelector(".kc-card-header"));
    assert.equal(root.querySelector(".kc-badge"), null);
    assert.equal(root.querySelector(".pt-targets-grid"), null);
    assert.equal(root.querySelector(".pt-sub-vwc")?.textContent?.trim(), "VWC 50–68\u00a0%");
    assert.equal(root.querySelectorAll(".pt-dev-row").length, 2);
    assert.ok(root.querySelector(".pt-deviations")?.textContent?.includes("rF max"));
    assert.equal(root.querySelector(".pt-footer"), null, "unsafe chapter_url must not render");

    // show_header: false, 2-col structured targets (drying), empty arrays, valid http:// chapter_url
    payload = {
      found: true,
      language: "de",
      heading: "Praxis-Guide",
      phase: "drying",
      phase_title: "Trocknung",
      targets: [
        { key: "temp", label: "Temperatur", value: "18–20 °C", detail: "0/24 dunkel" },
        { key: "rh", label: "Ziel-rF", value: "55–60\u00a0% rF", detail: "Max 65\u00a0% rF" },
      ],
      chapter_label: "Trocknungs-Kapitel",
      chapter_url: "http://example.invalid/drying",
    };
    card.setConfig({ language: "de", show_header: false, growbox: "Tent B" });
    await settle(card);

    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.ok(root.querySelector(".pt-targets-grid.is-cols-2"));
    assert.equal(root.querySelector(".pt-deviations"), null);
    assert.equal(
      root.querySelector("ul.pt-tips-list"),
      null,
      "empty tips must not render empty <ul>",
    );
    const link = root.querySelector("a.pt-chapter-link") as HTMLAnchorElement | null;
    assert.ok(link);
    assert.equal(link.getAttribute("href"), "http://example.invalid/drying");
    assert.equal(link.getAttribute("aria-label"), "Trocknungs-Kapitel (öffnet in neuem Tab)");
    assert.ok(link.textContent!.includes("Trocknungs-Kapitel"));

    // Minimal payload with no phase_title / no targets renders cleanly without empty blocks
    payload = {
      found: true,
      language: "de",
      heading: "Praxis-Guide",
    };
    card.setConfig({ language: "de", show_header: false, growbox: "Tent C" });
    await settle(card);
    assert.equal(root.querySelector(".pt-phase-row"), null);
    assert.equal(root.querySelector(".pt-targets-grid"), null);

    // Fallback phase label when phase_entity_id exists without phase_title, plus recipe-only row
    payload = {
      found: true,
      language: "de",
      heading: "Praxis-Guide",
      phase_entity_id: "select.tent_phase",
    };
    card.setConfig({ language: "de", show_header: true, growbox: "Tent D" });
    await settle(card);
    assert.equal(root.querySelector(".pt-phase-btn .pt-phase-title")?.textContent?.trim(), "Phase");

    payload = {
      found: true,
      language: "de",
      heading: "Praxis-Guide",
      custom_recipe_name: "Solo-Rezept",
    };
    card.setConfig({ language: "de", show_header: false, growbox: "Tent E" });
    await settle(card);
    assert.equal(root.querySelector(".pt-phase-btn"), null);
    assert.equal(root.querySelector(".pt-phase-identity"), null);
    assert.ok(root.querySelector(".pt-recipe-badge")?.textContent?.includes("Solo-Rezept"));

    // German waiting / loading skeleton / not-found fallback copy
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
      const deSkel = deCard.shadowRoot!.querySelector('.kc-skeleton[aria-busy="true"]');
      assert.ok(deSkel);
      assert.equal(deSkel.getAttribute("aria-label"), "KrautControl-Phasentipp wird geladen…");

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
    assert.equal(card.shadowRoot!.querySelector(".kc-error-box"), null);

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

test("Phase Tip card subscribes via kraut_control/subscribe_phase_tip push and resets stale data when target changes", async () => {
  const card = document.createElement("kraut-control-phase-tip-card") as InstanceType<
    typeof KrautControlPhaseTipCard
  >;
  document.body.appendChild(card);

  const subMsgs: Array<Record<string, unknown>> = [];
  const pushRef: { cb: ((payload: PhaseTipPayload) => void) | null } = { cb: null };
  let unsubCount = 0;

  const hass: HomeAssistant = {
    locale: { language: "en" },
    states: {},
    connection: {
      subscribeMessage: async (cb, msg) => {
        subMsgs.push(msg);
        pushRef.cb = cb as (payload: PhaseTipPayload) => void;
        return () => {
          unsubCount += 1;
        };
      },
    },
    callWS: async () => {
      throw new Error("should not fall back to callWS while push subscription is active");
    },
  };

  try {
    card.setConfig({ growbox: "Tent Alpha" });
    card.hass = hass;
    await settle(card);

    assert.equal(subMsgs.length, 1);
    assert.equal(subMsgs[0].type, "kraut_control/subscribe_phase_tip");
    assert.equal(subMsgs[0].growbox, "Tent Alpha");

    pushRef.cb?.({
      found: true,
      language: "en",
      growbox: "Tent Alpha",
      heading: "Phase Tip",
      phase_title: "Seedling",
      tips: ["Gentle PPFD."],
    });
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Seedling"));

    // Switching growbox clears stale data immediately and re-subscribes for Tent Beta
    card.setConfig({ growbox: "Tent Beta" });
    await settle(card);
    assert.equal(unsubCount, 1);
    assert.equal(subMsgs.length, 2);
    assert.equal(subMsgs[1].growbox, "Tent Beta");
    assert.ok(!card.shadowRoot!.textContent!.includes("Seedling"));
    assert.ok(card.shadowRoot!.querySelector('.kc-skeleton[aria-busy="true"]'));

    pushRef.cb?.({
      found: true,
      language: "en",
      growbox: "Tent Beta",
      heading: "Phase Tip",
      phase_title: "Late Flower",
      tips: ["Watch humidity closely."],
    });
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Late Flower"));
  } finally {
    card.remove();
  }
});

test("Phase Tip card preserves loaded phase content on transient background refresh error", async () => {
  const card = new KrautControlPhaseTipCard();
  document.body.appendChild(card);
  let failNext = false;
  const loadedPayload: PhaseTipPayload = {
    found: true,
    language: "en",
    growbox: "Tent Alpha",
    heading: "Phase Tip",
    phase_title: "Early Veg",
    phase_entity_id: "select.tent_phase",
    tips: ["Maintain steady VPD."],
  };

  try {
    card.setConfig({ growbox: "Tent Alpha", show_header: true });
    card.hass = {
      locale: { language: "en" },
      states: { "select.tent_phase": { state: "early_veg" } },
      callWS: async <T>() => {
        if (failNext) throw new Error("temporary network blip");
        return loadedPayload as unknown as T;
      },
    };
    await settle(card);
    assert.ok(card.shadowRoot!.textContent!.includes("Early Veg"));
    assert.equal(card.shadowRoot!.querySelector(".pt-refresh-error"), null);

    // Watch-key change triggers a background refresh that fails -> keep Early Veg content visible
    failNext = true;
    card.hass = {
      locale: { language: "en" },
      states: { "select.tent_phase": { state: "late_veg" } },
      callWS: async <T>() => {
        if (failNext) throw new Error("temporary network blip");
        return loadedPayload as unknown as T;
      },
    };
    await settle(card);

    assert.ok(card.shadowRoot!.textContent!.includes("Early Veg"));
    assert.ok(
      card
        .shadowRoot!.querySelector(".pt-refresh-error")
        ?.textContent?.includes("temporary network blip"),
    );

    // Clicking Retry clears the inline error bar cleanly
    failNext = false;
    card.shadowRoot!.querySelector<HTMLButtonElement>(".pt-refresh-error .kc-retry-btn")!.click();
    await settle(card);
    assert.equal(card.shadowRoot!.querySelector(".pt-refresh-error"), null);
    assert.ok(card.shadowRoot!.textContent!.includes("Early Veg"));
  } finally {
    card.remove();
  }
});

test("Phase Tip card guards display-only setConfig, supports field_guide_path override, heading fallback, config form, and dynamic getCardSize", async () => {
  const form = KrautControlPhaseTipCard.getConfigForm() as {
    schema: Array<{ name: string }>;
    computeLabel: (field: { name: string }) => string;
  };
  assert.ok(form.schema.some((f) => f.name === "field_guide_path"));
  assert.equal(
    form.computeLabel({ name: "field_guide_path" }),
    "Field Guide navigation path (optional)",
  );

  const card = new KrautControlPhaseTipCard();
  document.body.appendChild(card);

  const wsCalls: Array<Record<string, unknown>> = [];
  let failNext = false;
  let activePayload: PhaseTipPayload = {
    found: true,
    language: "en",
    growbox: "Tent Alpha",
    heading: "",
    phase: "late_flower",
    phase_title: "Late Flower",
    phase_entity_id: "select.tent_phase",
    targets_label: "Targets",
    targets: [
      { key: "temp", label: "Temperature", value: "22–24 °C", detail: "Night 18–20 °C" },
      { key: "rh", label: "Target RH", value: "42–48% RH", detail: "Max 52% RH" },
      { key: "vpd", label: "Leaf VPD", value: "1.30–1.60 kPa" },
      { key: "dli", label: "DLI", value: "35–45 mol/m²/d", detail: "810–1042 µmol/m²/s" },
    ],
    deviates_label: "Customized vs. recommendation",
    rec_short: "rec.",
    deviations: [
      { label: "Day temp", configured: "23–25 °C", recommended: "22–24 °C", source: "Offset" },
    ],
    tips: ["Tip 1", "Tip 2", "Tip 3", "**When to advance:** Press **Finish run (Drying)**."],
    substrate_tips: [
      { label: "Substrate", name: "Coco", vwc_band: "35–62", tip: "Feed pH 5.6–6.2." },
    ],
    field_guide_path: null,
    chapter_label: "Read full chapter: 08 — Harvest",
    chapter_url: "https://example.invalid/ch08.md",
  };

  const makeHass = (phaseState = "late_flower"): HomeAssistant => ({
    locale: { language: "en" },
    states: { "select.tent_phase": { state: phaseState } },
    callWS: async <T>(msg: Record<string, unknown>) => {
      wsCalls.push(msg);
      if (failNext) throw new Error("transient refresh error");
      return activePayload as unknown as T;
    },
  });

  try {
    // Cold-start card size matches meta.ts (4)
    assert.equal(card.getCardSize(), 4);

    card.setConfig({ growbox: "Tent Alpha", show_header: true });
    card.hass = makeHass();
    await settle(card);
    assert.equal(wsCalls.length, 1);

    // Empty heading falls back cleanly, field_guide_path: null hides the guide button, and full payload scales cardSize > 4
    const root = card.shadowRoot!;
    assert.equal(
      root.querySelector(".kc-card-title span")?.textContent?.trim(),
      "Field Guide · Phase Tip",
    );
    assert.equal(root.querySelector(".pt-guide-btn"), null);
    assert.ok(card.getCardSize() >= 7);

    // Trigger transient refresh error to verify display-only setConfig preserves error and avoids WS refetch
    failNext = true;
    card.hass = makeHass("drying");
    await settle(card);
    assert.equal(wsCalls.length, 2);
    assert.ok(root.querySelector(".pt-refresh-error"));

    // Toggling show_header or setting field_guide_path must NOT refetch or clear the active error
    card.setConfig({
      growbox: "Tent Alpha",
      show_header: false,
      field_guide_path: "/lovelace/my-guide",
    });
    await settle(card);
    assert.equal(wsCalls.length, 2);
    assert.ok(root.querySelector(".pt-refresh-error"));
    assert.equal(root.querySelector(".kc-card-header"), null);

    // Custom field_guide_path override reveals the Field Guide button and navigates to that exact path
    const guideBtn = root.querySelector<HTMLButtonElement>(".pt-guide-btn");
    assert.ok(guideBtn);
    const prevPath = window.location.pathname;
    guideBtn.click();
    assert.equal(window.location.pathname, "/lovelace/my-guide");
    window.history.replaceState(null, "", prevPath || "/");

    // Changing language triggers immediate WS resync and clears error
    failNext = false;
    activePayload = { found: false, language: "de", heading: "Kraut-Guide · Phasen-Tipp" };
    card.setConfig({
      growbox: "Tent Alpha",
      show_header: false,
      field_guide_path: "/lovelace/my-guide",
      language: "de",
    });
    await settle(card);
    assert.equal(wsCalls.length, 3);
    assert.equal(wsCalls[2].language, "de");
    assert.equal(card.getCardSize(), 2);
  } finally {
    card.remove();
  }
});
