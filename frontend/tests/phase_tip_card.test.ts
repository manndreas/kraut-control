import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";

import {
  KrautControlPhaseTipCard,
  type PhaseTipCardConfig,
} from "../src/cards/phase_tip/phase-tip-card.ts";
import { PHASE_TIP_STYLES } from "../src/cards/phase_tip/styles.ts";
import { consumeFieldGuideDeepLink, readLastActiveGrowbox } from "../src/shared/nav_handoff.ts";
import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: (value: T) => resolveFn?.(value),
    reject: (reason?: unknown) => rejectFn?.(reason),
  };
}

function getShadowRoot(card: KrautControlPhaseTipCard): ShadowRoot {
  const root = card.shadowRoot;
  assert.ok(root, "expected card shadowRoot to be attached");
  return root;
}

function queryRequired<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  assert.ok(el, `expected element matching "${selector}"`);
  return el;
}

function queryTrimmedText(root: ParentNode, selector: string): string {
  return queryRequired(root, selector).textContent?.trim() ?? "";
}

afterEach(() => {
  cleanupDom();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

test("Lit Phase Tip card hydrates via WS, renders structured targets/markdown, and refreshes live on growth_phase changes", async () => {
  const wsCalls: Array<Record<string, unknown>> = [];
  const card = await mountCard(KrautControlPhaseTipCard, {
    config: { growbox: "Flower Tent" },
    settle: false,
  });

  let phaseCalls = 0;
  const mockCallWS = async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
    wsCalls.push(msg);
    phaseCalls += 1;
    if (phaseCalls === 1) {
      const first: PhaseTipPayload = {
        found: true,
        language: "en",
        entry_id: "entry-flower-1",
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
      entry_id: "entry-flower-1",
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

  const root = getShadowRoot(card);
  assert.equal(wsCalls.length, 1);
  assert.deepEqual(wsCalls[0], {
    type: "kraut_control/phase_tip",
    language: "en",
    growbox: "Flower Tent",
  });
  assert.deepEqual(readLastActiveGrowbox(), {
    entryId: "entry-flower-1",
    growbox: "Flower Tent",
  });

  // Header chrome (Material 3 icon badge + <h2> landmark) and deduplicated phase title + recipe badge
  assert.equal(
    queryRequired(root, "h2.kc-card-title").textContent?.trim(),
    "Field Guide · Phase Tip",
  );
  assert.ok(root.querySelector(".kc-icon-badge.is-ok"));
  assert.equal(queryTrimmedText(root, ".kc-badge"), "Flower Tent");
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Early Veg");
  const phaseIcon = queryRequired(root, ".pt-phase-icon");
  assert.equal(phaseIcon.getAttribute("icon"), "mdi:leaf");
  assert.ok(phaseIcon.classList.contains("is-veg"));
  assert.equal(queryTrimmedText(root, ".pt-recipe-badge span"), "Custom Vegi");

  // Compact inline targets summary exposes list semantics, metric icons, values, and details (no redundant KPI grid)
  assert.equal(root.querySelector(".pt-targets-grid"), null);
  assert.equal(root.querySelector(".pt-target-tile"), null);
  const targetsSummary = queryRequired(root, ".pt-targets-summary");
  assert.equal(targetsSummary.getAttribute("role"), "list");
  assert.equal(targetsSummary.getAttribute("aria-label"), "Targets");
  const targetItems = root.querySelectorAll('.pt-target-item[role="listitem"]');
  assert.equal(targetItems.length, 4);
  assert.equal(queryRequired(targetItems[0], "ha-icon").getAttribute("icon"), "mdi:thermometer");
  assert.equal(queryTrimmedText(targetItems[0], ".pt-target-val"), "24.5–25.5 °C");
  assert.equal(queryTrimmedText(targetItems[0], ".pt-target-detail"), "(Night 20–21 °C)");
  assert.equal(queryRequired(targetItems[1], "ha-icon").getAttribute("icon"), "mdi:water-percent");
  assert.equal(queryRequired(targetItems[2], "ha-icon").getAttribute("icon"), "mdi:gauge");
  assert.equal(targetItems[2].querySelector(".pt-target-detail"), null);
  assert.equal(
    queryRequired(targetItems[3], "ha-icon").getAttribute("icon"),
    "mdi:white-balance-sunny",
  );

  // Deviations block uses role="note" and structured configured/recommended/source columns
  const deviationsEl = queryRequired(root, ".pt-deviations");
  assert.equal(deviationsEl.getAttribute("role"), "note");
  assert.equal(deviationsEl.getAttribute("aria-label"), "Customized vs. recommendation");
  assert.equal(
    queryTrimmedText(deviationsEl, ".pt-dev-header span"),
    "Customized vs. recommendation",
  );
  assert.equal(queryTrimmedText(deviationsEl, ".pt-dev-label"), "Day temp");
  assert.equal(queryTrimmedText(deviationsEl, ".pt-dev-val"), "26.0–27.0 °C");
  assert.equal(queryTrimmedText(deviationsEl, ".pt-dev-meta"), "rec. 24.5–25.5 °C · Offset");

  // Substrate guidance formats EN VWC percentage without NBSP and renders inline code
  assert.equal(queryTrimmedText(root, ".pt-sub-name"), "Coco");
  assert.equal(queryTrimmedText(root, ".pt-sub-vwc"), "VWC 50–68%");
  assert.equal(queryTrimmedText(root, ".pt-sub-tip code.pt-code"), "pH 5.6–6.2");

  // Inline Markdown renders as safe elements with escaped literal HTML and separated advance tip
  const tipsList = queryRequired(root, 'ul.pt-tips-list[role="list"]');
  assert.equal(tipsList.querySelectorAll("li.pt-tip-item").length, 1);
  const tipBody = queryRequired(tipsList, ".pt-tip-body");
  assert.equal(root.querySelector("img"), null, "raw HTML must stay escaped literal text");
  assert.ok(tipBody.textContent?.includes("<img src=x onerror=alert(1)>"));
  assert.ok(!tipBody.textContent?.includes("`0.80–1.00 kPa`"));
  assert.equal(queryTrimmedText(tipBody, "strong"), "leaf VPD");
  assert.equal(queryTrimmedText(tipBody, "code.pt-code"), "0.80–1.00 kPa");

  const advanceEl = queryRequired(root, ".pt-advance");
  assert.ok(!advanceEl.textContent?.includes("**When to advance:**"));
  assert.equal(queryTrimmedText(advanceEl, ".pt-advance-label"), "When to advance:");
  assert.equal(queryTrimmedText(advanceEl, "em"), "Late Veg");

  // Clickable Phase button dispatches composed HA hass-more-info for phase_entity_id with Label-in-Name
  const moreInfoEvents: Array<{ entityId: string; bubbles: boolean; composed: boolean }> = [];
  card.addEventListener("hass-more-info", (ev) => {
    const customEv = ev as CustomEvent<{ entityId: string }>;
    moreInfoEvents.push({
      entityId: customEv.detail.entityId,
      bubbles: customEv.bubbles,
      composed: customEv.composed,
    });
  });
  const phaseBtn = queryRequired<HTMLButtonElement>(root, ".pt-phase-btn");
  assert.equal(phaseBtn.getAttribute("aria-label"), "Early Veg — Change growth phase");
  assert.equal(phaseBtn.getAttribute("title"), "Change growth phase");
  phaseBtn.click();
  assert.deepEqual(moreInfoEvents, [
    { entityId: "select.flower_tent_growth_phase", bubbles: true, composed: true },
  ]);

  // In-app chapter link and guide button styling/icon hooks
  const chapterBtn = queryRequired<HTMLButtonElement>(
    root,
    'button.pt-chapter-link[data-action="open-handbook-chapter"]',
  );
  assert.equal(chapterBtn.textContent?.trim(), "Read full chapter: 02 — Light & Photosynthesis");
  assert.ok(
    chapterBtn.querySelector('.pt-chapter-tail ha-icon.kc-drill-icon[icon="mdi:chevron-right"]'),
  );
  assert.ok(root.querySelector(".pt-guide-btn ha-icon.kc-drill-icon.pt-guide-chev"));
  assert.ok(PHASE_TIP_STYLES.cssText.includes("color: var(--kc-primary-ink)"));
  assert.ok(PHASE_TIP_STYLES.cssText.includes("margin-inline-start: 4px"));
  assert.ok(PHASE_TIP_STYLES.cssText.includes(":host(:dir(rtl)) .pt-guide-chev"));

  // Clicking in-app Field Guide & chapter buttons triggers HA location-changed with exact deep links
  window.history.replaceState(null, "", "/kraut-control/flower-tent");
  const navEvents: Array<{ replace: boolean }> = [];
  const onNav = (ev: Event) => {
    navEvents.push((ev as CustomEvent<{ replace: boolean }>).detail);
  };
  window.addEventListener("location-changed", onNav);
  try {
    const guideBtn = queryRequired<HTMLButtonElement>(root, ".pt-guide-btn");
    assert.equal(queryTrimmedText(guideBtn, "span"), "Open Field Guide");
    guideBtn.click();
    assert.deepEqual(navEvents, [{ replace: false }]);
    assert.equal(window.location.pathname, "/kraut-control/field-guide");
    assert.deepEqual(consumeFieldGuideDeepLink(), {
      tab: "targets",
      entryId: "entry-flower-1",
      growbox: "Flower Tent",
    });

    chapterBtn.click();
    assert.equal(navEvents.length, 2);
    assert.equal(window.location.pathname, "/kraut-control/field-guide");
    assert.deepEqual(consumeFieldGuideDeepLink(), {
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "02",
      entryId: "entry-flower-1",
      growbox: "Flower Tent",
    });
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

  // Switching growth_phase entity triggers automatic live refresh (3-column grid + external chapter fallback)
  card.hass = {
    ...baseHass,
    states: {
      ...baseHass.states,
      "select.flower_tent_growth_phase": { state: "early_flower", attributes: {} },
    },
  };
  await settle(card);
  assert.equal(wsCalls.length, 2);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Early / Mid Flower");
  const updatedIcon = queryRequired(root, ".pt-phase-icon");
  assert.equal(updatedIcon.getAttribute("icon"), "mdi:flower-outline");
  assert.ok(updatedIcon.classList.contains("is-flower"));
  assert.ok(root.querySelector(".pt-targets-summary"));
  assert.equal(root.querySelectorAll('.pt-target-item[role="listitem"]').length, 3);
  assert.equal(root.querySelector(".pt-deviations"), null);
  assert.equal(root.querySelector(".pt-substrates"), null);
  assert.equal(root.querySelector(".pt-advance"), null);
  const externalLink = queryRequired<HTMLAnchorElement>(root, "a.pt-chapter-link");
  assert.equal(externalLink.getAttribute("href"), "https://example.invalid/ch05.md");
  assert.equal(externalLink.getAttribute("target"), "_blank");
  assert.equal(externalLink.getAttribute("rel"), "noopener noreferrer");
  assert.equal(
    externalLink.getAttribute("aria-label"),
    "Read full chapter: 05 — Nutrients (opens in new tab)",
  );
});

test("Phase Tip card sizing, hass getter/setter, waiting/skeleton/empty/error states, cooldown, and Retry button", async () => {
  const card = await mountCard(KrautControlPhaseTipCard, { settle: false });

  let fakeNow = 2_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

  assert.equal(card.getCardSize(), 4);
  assert.equal(card.hass, null);

  await settle(card);
  const root = getShadowRoot(card);
  assert.equal(queryTrimmedText(root, ".kc-empty-state span"), "Waiting for KrautControl…");

  // hass without callWS stays in waiting state safely
  const noWsHass = { locale: { language: "en" } } as unknown as HomeAssistant;
  card.hass = noWsHass;
  assert.equal(card.hass, noWsHass);
  await settle(card);
  assert.equal(queryTrimmedText(root, ".kc-empty-state span"), "Waiting for KrautControl…");

  // Loading state while WS call is in-flight renders pulsing skeleton with role="status" & aria-busy
  const pendingCalls: Array<Deferred<PhaseTipPayload>> = [];
  const sentMsgs: Array<Record<string, unknown>> = [];
  const loadingHass: HomeAssistant = {
    locale: { language: "en" },
    states: { "select.my_phase": { state: "seedling" } },
    callWS: <T>(msg: Record<string, unknown>): Promise<T> => {
      sentMsgs.push(msg);
      const deferred = createDeferred<PhaseTipPayload>();
      pendingCalls.push(deferred);
      return deferred.promise as Promise<T>;
    },
  };
  card.hass = loadingHass;
  await settle(card);
  const skel = queryRequired(root, '.kc-skeleton[aria-busy="true"]');
  assert.equal(skel.getAttribute("role"), "status");
  assert.equal(skel.getAttribute("aria-label"), "Loading KrautControl phase tip…");
  assert.equal(queryTrimmedText(root, "h2.kc-card-title"), "Field Guide · Phase tip");

  // show_header: false hides skeleton header without dropping loading state
  card.setConfig({ show_header: false });
  await settle(card);
  assert.equal(root.querySelector(".kc-card-header"), null);
  assert.ok(root.querySelector('.kc-skeleton[aria-busy="true"]'));

  // Calling setConfig with entity while hass is set triggers refresh with entity_id (and without growbox)
  card.setConfig({ entity: "select.my_phase" });
  await settle(card);
  assert.ok(
    sentMsgs.some(
      (m) =>
        m.type === "kraut_control/phase_tip" &&
        m.entity_id === "select.my_phase" &&
        !("growbox" in m),
    ),
  );
  const latestPending = pendingCalls[pendingCalls.length - 1];
  assert.ok(latestPending);
  latestPending.resolve({
    found: false,
    language: "en",
    heading: "",
    empty_message: "Configure a growbox first.",
  });
  await settle(card);
  assert.equal(queryTrimmedText(root, ".kc-empty-state span"), "Configure a growbox first.");
  assert.equal(card.getCardSize(), 2);

  // found: false without empty_message falls back to default copy even after malformed config
  card.hass = {
    locale: { language: "en" },
    states: {},
    callWS: async <T>(): Promise<T> => ({ found: false, language: "en" }) as T,
  };
  card.setConfig(undefined as unknown as PhaseTipCardConfig);
  await settle(card);
  assert.equal(
    queryTrimmedText(root, ".kc-empty-state span"),
    "No active KrautControl growbox found.",
  );
  assert.equal(card.getCardSize(), 2);

  // Error + 15s cooldown throttling + cooldown expiry + explicit Retry button bypass
  const errCard = await mountCard(KrautControlPhaseTipCard, { settle: false });
  let errCalls = 0;
  const buildErrHass = (): HomeAssistant =>
    createMockHass({
      callWS: async <T>(): Promise<T> => {
        errCalls += 1;
        if (errCalls <= 2) {
          throw { code: "unknown_error", message: `Phase tip error #${errCalls}` };
        }
        return {
          found: true,
          language: "en",
          heading: "Field Guide · Phase Tip",
          phase_title: "Late Veg",
          tips: ["Recovered cleanly."],
        } as PhaseTipPayload as T;
      },
    }).hass;
  errCard.setConfig({ growbox: "Retry Tent" });
  errCard.hass = buildErrHass();
  await settle(errCard);
  const errRoot = getShadowRoot(errCard);
  assert.equal(errCalls, 1);
  assert.equal(errCard.getCardSize(), 2);
  const errEl = queryRequired(errRoot, '.kc-error-box[role="alert"]');
  assert.equal(queryTrimmedText(errEl, ".kc-error-msg span"), "Phase tip error #1");

  // Re-assignment within 15s cooldown is throttled
  fakeNow += 14_999;
  errCard.hass = buildErrHass();
  await settle(errCard);
  assert.equal(errCalls, 1);

  // Advancing past 15s cooldown permits automatic retry on next hass update
  fakeNow += 2;
  errCard.hass = buildErrHass();
  await settle(errCard);
  assert.equal(errCalls, 2);
  assert.equal(queryTrimmedText(errRoot, ".kc-error-msg span"), "Phase tip error #2");

  // Clicking explicit Retry button bypasses the fresh 15s cooldown and recovers immediately
  const retryBtn = queryRequired<HTMLButtonElement>(errRoot, ".kc-retry-btn");
  assert.equal(queryTrimmedText(retryBtn, "span"), "Retry");
  retryBtn.click();
  await settle(errCard);
  assert.equal(errCalls, 3);
  assert.equal(errRoot.querySelector(".kc-error-box"), null);
  assert.equal(queryTrimmedText(errRoot, ".pt-phase-title"), "Late Veg");
  assert.equal(queryTrimmedText(errRoot, ".pt-tip-body"), "Recovered cleanly.");

  card.hass = null;
  assert.equal(card.hass, null);
});

test("Phase Tip card supports show_header toggle, 2-col targets, German locale formatting, missing optionals, and URL safety", async () => {
  const card = await mountCard(KrautControlPhaseTipCard, { settle: false });

  const wsMsgs: Array<Record<string, unknown>> = [];
  let payload: PhaseTipPayload = {
    found: true,
    language: "de",
    heading: "Praxis-Guide · Phasen-Tipp",
    phase: "late_flower",
    phase_title: "Späte Blüte",
    phase_entity_id: "select.zelt_phase",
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
    tips: [
      "Umluft in den letzten Wochen hoch halten.",
      "**Wann weiter:** Ernte einleiten, sobald Trichome milchig sind.",
    ],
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

  // German locale: DIN 5008 en-dash ARIA separator, NBSP before %, structured deviations, DE advance label, unsafe URL blocked
  card.setConfig({ language: "de", show_header: true });
  card.hass = hass;
  await settle(card);

  assert.equal(wsMsgs[0].language, "de");
  const root = getShadowRoot(card);
  assert.equal(queryTrimmedText(root, "h2.kc-card-title"), "Praxis-Guide · Phasen-Tipp");
  assert.equal(root.querySelector(".kc-badge"), null);
  assert.equal(root.querySelector(".pt-targets-summary"), null);

  const phaseBtn = queryRequired<HTMLButtonElement>(root, ".pt-phase-btn");
  assert.equal(phaseBtn.getAttribute("aria-label"), "Späte Blüte – Wachstumsphase wechseln");
  assert.equal(phaseBtn.getAttribute("title"), "Wachstumsphase wechseln");

  assert.equal(queryTrimmedText(root, ".pt-sub-vwc"), "VWC 50–68\u00a0%");
  const devRows = root.querySelectorAll(".pt-dev-row");
  assert.equal(devRows.length, 2);
  assert.equal(queryTrimmedText(devRows[0], ".pt-dev-meta"), "Empf. 22–24 °C · Offset");
  assert.equal(queryTrimmedText(devRows[1], ".pt-dev-label"), "rF max");
  assert.equal(queryTrimmedText(devRows[1], ".pt-dev-meta"), "Empf. 48% · Rezept");

  assert.equal(queryTrimmedText(root, ".pt-advance-label"), "Wann weiter:");
  assert.ok(
    queryRequired(root, ".pt-advance-body").textContent?.includes(
      "Ernte einleiten, sobald Trichome milchig sind.",
    ),
  );
  assert.equal(root.querySelector(".pt-footer"), null, "unsafe chapter_url must not render");

  // show_header: false, 2-col structured targets (drying/post tone), empty arrays, valid http:// chapter_url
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
  const dryingIcon = queryRequired(root, ".pt-phase-icon");
  assert.equal(dryingIcon.getAttribute("icon"), "mdi:weather-windy");
  assert.ok(dryingIcon.classList.contains("is-post"));
  assert.ok(root.querySelector(".pt-targets-summary"));
  assert.equal(root.querySelectorAll('.pt-target-item[role="listitem"]').length, 2);
  assert.equal(root.querySelector(".pt-deviations"), null);
  assert.equal(
    root.querySelector("ul.pt-tips-list"),
    null,
    "empty tips must not render empty <ul>",
  );
  const link = queryRequired<HTMLAnchorElement>(root, "a.pt-chapter-link");
  assert.equal(link.getAttribute("href"), "http://example.invalid/drying");
  assert.equal(link.getAttribute("target"), "_blank");
  assert.equal(link.getAttribute("rel"), "noopener noreferrer");
  assert.equal(link.getAttribute("aria-label"), "Trocknungs-Kapitel (öffnet in neuem Tab)");
  assert.equal(link.textContent?.trim(), "Trocknungs-Kapitel");

  // Minimal payload with no phase_title / no targets renders cleanly without empty blocks
  payload = {
    found: true,
    language: "de",
    heading: "Praxis-Guide",
    field_guide_path: "field-guide",
  };
  card.setConfig({ language: "de", show_header: false, growbox: "Tent C" });
  await settle(card);
  assert.equal(root.querySelector(".pt-phase-row"), null);
  assert.equal(root.querySelector(".pt-targets-summary"), null);
  assert.equal(queryTrimmedText(root, ".pt-guide-btn span"), "Kraut-Guide öffnen");

  // Fallback phase label when phase_entity_id exists without phase_title, plus recipe-only row
  payload = {
    found: true,
    language: "de",
    heading: "Praxis-Guide",
    phase_entity_id: "select.tent_phase",
  };
  card.setConfig({ language: "de", show_header: true, growbox: "Tent D" });
  await settle(card);
  assert.equal(queryTrimmedText(root, ".pt-phase-btn .pt-phase-title"), "Phase");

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
  assert.equal(queryTrimmedText(root, ".pt-recipe-badge span"), "Solo-Rezept");

  // German waiting / loading skeleton / error retry / not-found fallback copy
  const deCard = await mountCard(KrautControlPhaseTipCard, { settle: false });
  deCard.setConfig({ language: "de" });
  await settle(deCard);
  const deRoot = getShadowRoot(deCard);
  assert.equal(queryTrimmedText(deRoot, ".kc-empty-state span"), "Warten auf KrautControl…");

  const deferredDe = createDeferred<PhaseTipPayload>();
  deCard.hass = {
    locale: { language: "de" },
    states: {},
    callWS: <T>(): Promise<T> => deferredDe.promise as Promise<T>,
  };
  await settle(deCard);
  const deSkel = queryRequired(deRoot, '.kc-skeleton[aria-busy="true"]');
  assert.equal(deSkel.getAttribute("role"), "status");
  assert.equal(deSkel.getAttribute("aria-label"), "KrautControl-Phasentipp wird geladen…");
  assert.equal(queryTrimmedText(deRoot, ".kc-card-title span"), "Kraut-Guide · Phasentipp");

  deferredDe.resolve({ found: false, language: "de", heading: "" });
  await settle(deCard);
  assert.equal(
    queryTrimmedText(deRoot, ".kc-empty-state span"),
    "Keine aktive KrautControl-Growbox gefunden.",
  );

  // German error box Retry label
  deCard.setConfig({ language: "de", growbox: "Fehler-Zelt" });
  deCard.hass = {
    locale: { language: "de" },
    states: {},
    callWS: async (): Promise<never> => {
      throw new Error("Verbindung verloren");
    },
  };
  await settle(deCard);
  assert.equal(queryTrimmedText(deRoot, ".kc-error-msg span"), "Verbindung verloren");
  assert.equal(queryTrimmedText(deRoot, ".kc-retry-btn span"), "Erneut versuchen");
});

test("Phase Tip card refreshes on status_entity_id phase attribute change and guards against stale responses", async () => {
  const card = await mountCard(KrautControlPhaseTipCard, { settle: false });

  // 1. Refresh when status_entity_id.attributes.phase changes or config.entity state changes
  let calls = 0;
  const buildHass = (statusPhase: string, entityState: string): HomeAssistant =>
    createMockHass({
      states: {
        "sensor.tent_status": { state: "optimal", attributes: { phase: statusPhase } },
        "select.tent_phase": { state: entityState },
      },
      payload: () => {
        calls += 1;
        return {
          found: true,
          language: "en",
          status_entity_id: "sensor.tent_status",
          heading: "Phase Tip",
          phase_title: `Phase #${calls} (${statusPhase})`,
          tips: [],
        } as PhaseTipPayload;
      },
    }).hass;

  card.setConfig({ entity: "select.tent_phase" });
  card.hass = buildHass("seedling", "seedling");
  await settle(card);
  const root = getShadowRoot(card);
  assert.equal(calls, 1);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Phase #1 (seedling)");

  // Changing status_entity_id phase attribute triggers refresh
  card.hass = buildHass("early_veg", "seedling");
  await settle(card);
  assert.equal(calls, 2);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Phase #2 (early_veg)");

  // Changing config.entity state (fallback when phase_entity_id is omitted) triggers refresh
  card.hass = buildHass("early_veg", "late_veg");
  await settle(card);
  assert.equal(calls, 3);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Phase #3 (early_veg)");

  // 2. Stale sequence guard on resolve and reject
  const pending: Array<Deferred<PhaseTipPayload>> = [];
  const deferredHass: HomeAssistant = {
    locale: { language: "en" },
    states: {},
    callWS: <T>(): Promise<T> => {
      const deferred = createDeferred<PhaseTipPayload>();
      pending.push(deferred);
      return deferred.promise as Promise<T>;
    },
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
  assert.ok(!root.textContent?.includes("STALE PHASE"));

  card.setConfig({ growbox: "Tent 3" });
  assert.equal(pending.length, 3);

  // Stale #2 rejects -> ignored
  pending[1].reject(new Error("stale rejection"));
  await settle(card);
  assert.equal(root.querySelector(".kc-error-box"), null);

  // Fresh #3 resolves -> applied
  pending[2].resolve({
    found: true,
    language: "en",
    heading: "Fresh",
    phase_title: "Flush",
    tips: ["Use plain water if scheduled."],
  });
  await settle(card);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Flush");
  assert.equal(queryTrimmedText(root, ".pt-tip-body"), "Use plain water if scheduled.");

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
  assert.ok(!root.textContent?.includes("LATE_AFTER_DISCONNECT"));
});

test("Phase Tip card subscribes via kraut_control/subscribe_phase_tip push, resets stale data on target change, and falls back to callWS", async () => {
  const card = await mountCard(KrautControlPhaseTipCard, { settle: false });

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

  card.setConfig({ growbox: "Tent Alpha" });
  card.hass = hass;
  await settle(card);

  const root = getShadowRoot(card);
  assert.equal(subMsgs.length, 1);
  assert.deepEqual(subMsgs[0], {
    type: "kraut_control/subscribe_phase_tip",
    language: "en",
    growbox: "Tent Alpha",
  });

  pushRef.cb?.({
    found: true,
    language: "en",
    growbox: "Tent Alpha",
    heading: "Phase Tip",
    phase_title: "Seedling",
    tips: ["Gentle PPFD."],
  });
  await settle(card);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Seedling");
  assert.equal(queryTrimmedText(root, ".pt-tip-body"), "Gentle PPFD.");

  // Switching growbox clears stale data immediately and re-subscribes for Tent Beta
  card.setConfig({ growbox: "Tent Beta" });
  await settle(card);
  assert.equal(unsubCount, 1);
  assert.equal(subMsgs.length, 2);
  assert.equal(subMsgs[1].growbox, "Tent Beta");
  assert.equal(root.querySelector(".pt-phase-title"), null);
  assert.ok(root.querySelector('.kc-skeleton[aria-busy="true"]'));

  pushRef.cb?.({
    found: true,
    language: "en",
    growbox: "Tent Beta",
    heading: "Phase Tip",
    phase_title: "Late Flower",
    tips: ["Watch humidity closely."],
  });
  await settle(card);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Late Flower");

  // Disconnecting tears down active subscription
  card.remove();
  assert.equal(unsubCount, 2);

  // When push subscription is unavailable/rejected, card falls back to one-shot callWS
  const fallbackCard = await mountCard(KrautControlPhaseTipCard, {
    config: { growbox: "Fallback Tent" },
    settle: false,
  });
  const fallbackCalls: Array<Record<string, unknown>> = [];
  fallbackCard.hass = {
    locale: { language: "en" },
    states: {},
    connection: {
      subscribeMessage: async () => {
        throw { code: "unknown_command", message: "Unknown command" };
      },
    },
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      fallbackCalls.push(msg);
      return {
        found: true,
        language: "en",
        growbox: "Fallback Tent",
        heading: "Phase Tip",
        phase_title: "Stretch",
        tips: ["Raise light gradually."],
      } as PhaseTipPayload as T;
    },
  };
  await settle(fallbackCard);
  const fallbackRoot = getShadowRoot(fallbackCard);
  assert.equal(fallbackCalls.length, 1);
  assert.equal(fallbackCalls[0].type, "kraut_control/phase_tip");
  assert.equal(queryTrimmedText(fallbackRoot, ".pt-phase-title"), "Stretch");
});

test("Phase Tip card preserves loaded phase content on transient background refresh error and restores focus after Retry", async () => {
  const card = await mountCard(KrautControlPhaseTipCard, { settle: false });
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

  card.setConfig({ growbox: "Tent Alpha", show_header: true });
  card.hass = createMockHass({
    locale: { language: "en" },
    states: { "select.tent_phase": { state: "early_veg" } },
    callWS: () => {
      if (failNext) throw new Error("temporary network blip");
      return loadedPayload;
    },
  }).hass;
  await settle(card);
  const root = getShadowRoot(card);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Early Veg");
  assert.equal(root.querySelector(".pt-refresh-error"), null);
  const healthyCardSize = card.getCardSize();

  // Watch-key change triggers a background refresh that fails -> keep Early Veg content visible
  failNext = true;
  card.hass = createMockHass({
    locale: { language: "en" },
    states: { "select.tent_phase": { state: "late_veg" } },
    callWS: () => {
      if (failNext) throw new Error("temporary network blip");
      return loadedPayload;
    },
  }).hass;
  await settle(card);

  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Early Veg");
  const refreshErr = queryRequired(root, '.pt-refresh-error[role="alert"]');
  assert.equal(queryTrimmedText(refreshErr, ".kc-error-msg span"), "temporary network blip");
  assert.ok(card.getCardSize() > healthyCardSize);

  // Clicking Retry clears the inline error bar cleanly and restores shadow focus to primary action
  failNext = false;
  const retryBtn = queryRequired<HTMLButtonElement>(refreshErr, ".kc-retry-btn");
  retryBtn.click();
  await settle(card);
  assert.equal(root.querySelector(".pt-refresh-error"), null);
  assert.equal(queryTrimmedText(root, ".pt-phase-title"), "Early Veg");
  assert.equal(root.activeElement, queryRequired(root, ".pt-phase-btn"));
});

test("Phase Tip card guards display-only setConfig, supports field_guide_path override, blocks unsafe guide paths, and scales getCardSize", async () => {
  const card = await mountCard(KrautControlPhaseTipCard, { settle: false });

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
    chapter_url: "https://example.invalid/08-harvest.md",
  };

  const buildHass = (phaseState = "late_flower"): HomeAssistant =>
    createMockHass({
      states: { "select.tent_phase": { state: phaseState } },
      callWS: (msg) => {
        wsCalls.push(msg);
        if (failNext) throw new Error("transient refresh error");
        return activePayload;
      },
    }).hass;

  // Cold-start card size matches meta.ts (4)
  assert.equal(card.getCardSize(), 4);

  card.setConfig({ growbox: "Tent Alpha", show_header: true });
  card.hass = buildHass();
  await settle(card);
  assert.equal(wsCalls.length, 1);

  // Empty heading falls back cleanly, field_guide_path: null hides the guide button, and full payload scales cardSize
  const root = getShadowRoot(card);
  assert.equal(queryTrimmedText(root, "h2.kc-card-title"), "Field Guide · Phase tip");
  assert.equal(root.querySelector(".pt-guide-btn"), null);
  assert.equal(
    queryRequired<HTMLAnchorElement>(root, "a.pt-chapter-link").getAttribute("href"),
    "https://example.invalid/08-harvest.md",
  );
  const fullSize = card.getCardSize();
  assert.ok(fullSize >= 7 && fullSize <= 9);

  // Trigger transient refresh error to verify display-only setConfig preserves error and avoids WS refetch
  failNext = true;
  card.hass = buildHass("drying");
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

  // Custom field_guide_path override reveals the Field Guide button, queues handoff, and navigates to exact path
  const navEvents: Event[] = [];
  const onNav = (ev: Event) => {
    navEvents.push(ev);
  };
  window.addEventListener("location-changed", onNav);
  try {
    const guideBtn = queryRequired<HTMLButtonElement>(root, ".pt-guide-btn");
    guideBtn.click();
    assert.equal(navEvents.length, 1);
    assert.equal(window.location.pathname, "/lovelace/my-guide");
    assert.deepEqual(consumeFieldGuideDeepLink(), { tab: "targets", growbox: "Tent Alpha" });

    // Filename-segment chapter number ("08" from 08-harvest.md) is extracted for in-app handbook handoff
    const chapterBtn = queryRequired<HTMLButtonElement>(
      root,
      'button.pt-chapter-link[data-action="open-handbook-chapter"]',
    );
    chapterBtn.click();
    assert.equal(navEvents.length, 2);
    assert.deepEqual(consumeFieldGuideDeepLink(), {
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "08",
      growbox: "Tent Alpha",
    });
  } finally {
    window.removeEventListener("location-changed", onNav);
  }

  // Unsafe field_guide_path values fail closed and never render in-app guide buttons
  for (const unsafePath of ["javascript:alert(1)", "//evil.example/guide"]) {
    card.setConfig({
      growbox: "Tent Alpha",
      show_header: false,
      field_guide_path: unsafePath,
    });
    await settle(card);
    assert.equal(root.querySelector(".pt-guide-btn"), null);
    assert.equal(wsCalls.length, 2);
  }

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
  assert.equal(root.querySelector(".pt-refresh-error"), null);
  assert.equal(card.getCardSize(), 2);
});

test("Phase Tip card exposes isolated stub config, config form fields, and grid options", () => {
  const stubA = KrautControlPhaseTipCard.getStubConfig();
  const stubB = KrautControlPhaseTipCard.getStubConfig();
  assert.deepEqual(stubA, stubB);
  assert.notEqual(stubA, stubB);

  const form = KrautControlPhaseTipCard.getConfigForm();
  const schema = form.schema as Array<{ name: string }>;
  assert.deepEqual(
    schema.map((field) => field.name),
    ["growbox", "show_header", "field_guide_path", "entity"],
  );

  const card = new KrautControlPhaseTipCard();
  const gridA = card.getGridOptions();
  const gridB = card.getGridOptions();
  assert.deepEqual(gridA, gridB);
  assert.notEqual(gridA, gridB);
});
