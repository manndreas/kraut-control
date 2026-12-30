/**
 * Deep behavioral, security, accessibility, lifecycle, and coverage suite for
 * `frontend/src/cards/phase_tip/phase-tip-card.ts`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { cardMeta } from "../src/cards/meta.ts";
import { getPhaseVisualMeta } from "../src/cards/phase_tip/helpers.ts";
import {
  extractChapterNum,
  KrautControlPhaseTipCard,
  type PhaseTipCardConfig,
  sanitizeGuidePath,
} from "../src/cards/phase_tip/phase-tip-card.ts";
import { PHASE_TIP_STYLES } from "../src/cards/phase_tip/styles.ts";
import {
  ACTIVE_GROWBOX_STORAGE_KEY,
  consumeFieldGuideDeepLink,
  FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
  readLastActiveGrowbox,
  rememberActiveGrowbox,
} from "../src/shared/nav_handoff.ts";
import { type GrowthPhaseKey, PHASE_COLORS } from "../src/shared/phases.ts";
import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makePhaseTipPayload } from "./fixtures/payloads.ts";

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "__proto__",
];

const MALFORMED_VALUES: readonly unknown[] = [
  null,
  undefined,
  42,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  true,
  false,
  {},
  [],
  Object.create(null),
  Symbol("kraut"),
];

afterEach(() => {
  cleanupDom();
  vi.restoreAllMocks();
  window.sessionStorage.removeItem(ACTIVE_GROWBOX_STORAGE_KEY);
  window.sessionStorage.removeItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY);
  window.history.replaceState(null, "", "/");
});

describe("KrautControlPhaseTipCard static metadata and registration", () => {
  it("registers the custom element and customCards entry and returns fresh stub/form/grid metadata", () => {
    expect(customElements.get("kraut-control-phase-tip-card")).toBe(KrautControlPhaseTipCard);
    expect(window.customCards?.some((entry) => entry.type === "kraut-control-phase-tip-card")).toBe(
      true,
    );

    const stubA = KrautControlPhaseTipCard.getStubConfig();
    const stubB = KrautControlPhaseTipCard.getStubConfig();
    expect(stubA).toEqual(cardMeta("kraut-control-phase-tip-card").stubConfig());
    expect(stubA).not.toBe(stubB);
    stubA.growbox = "Mutated";
    expect(KrautControlPhaseTipCard.getStubConfig().growbox).toBeUndefined();

    const form = KrautControlPhaseTipCard.getConfigForm();
    const schema = form.schema as Array<{ name: string }>;
    expect(schema.map((field) => field.name)).toEqual([
      "growbox",
      "show_header",
      "field_guide_path",
      "entity",
    ]);
    const computeLabel = form.computeLabel as (field: { name: string }) => string;
    expect(computeLabel({ name: "field_guide_path" })).toBeTruthy();

    const card = new KrautControlPhaseTipCard();
    const gridA = card.getGridOptions();
    const gridB = card.getGridOptions();
    expect(gridA).toEqual(cardMeta("kraut-control-phase-tip-card").gridOptions);
    expect(gridA).not.toBe(gridB);
    gridA.columns = 2;
    expect(card.getGridOptions().columns).toBe("full");
  });
});

describe("sanitizeGuidePath and extractChapterNum", () => {
  it("accepts clean relative/absolute Lovelace paths and rejects unsafe schemes, slashes, whitespace, and control chars", () => {
    expect(sanitizeGuidePath("field-guide")).toBe("field-guide");
    expect(sanitizeGuidePath("  /kraut-control/field-guide?tab=targets#top  ")).toBe(
      "/kraut-control/field-guide?tab=targets#top",
    );
    expect(sanitizeGuidePath("/")).toBe("/");

    for (const bad of [
      ...MALFORMED_VALUES,
      "",
      "   ",
      "//evil.example/guide",
      "///evil.example/guide",
      "/\\evil.example/guide",
      "field\\guide",
      "javascript:alert(1)",
      "JAVASCRIPT:void(0)",
      "data:text/html,<script>",
      "https://evil.example/guide",
      "http://evil.example/guide",
      "vbscript:msgbox(1)",
      "field guide",
      "field\tguide",
      "field\nguide",
      "field\rguide",
      "field\u0000guide",
      "field\u001fguide",
      "field\u007fguide",
      "field\u0085guide",
      "field\u009fguide",
    ]) {
      expect(sanitizeGuidePath(bad)).toBe("");
    }
  });

  it("extracts chapter numbers from safe HTTP(S) filename segments or labels without trusting unsafe URLs or hostnames", () => {
    expect(
      extractChapterNum(
        "https://github.com/manndreas/kraut-control/blob/main/docs/guide/en/02-light.md",
        "Ignored 09",
      ),
    ).toBe("02");
    expect(
      extractChapterNum("  https://example.invalid/docs/08-harvest-curing.md#curing  ", undefined),
    ).toBe("08");
    expect(
      extractChapterNum("http://example.invalid/docs/12-troubleshooting?ref=a/b", undefined),
    ).toBe("12");
    expect(
      extractChapterNum(
        "https://example.invalid/ch02.md",
        "Read full chapter: 05 — Nutrients & Substrates",
      ),
    ).toBe("05");
    expect(extractChapterNum("https://02-host.example.invalid", "No digits here")).toBeUndefined();
    expect(
      extractChapterNum("https://example.invalid/123-three-digits.md", "None"),
    ).toBeUndefined();
    expect(extractChapterNum("javascript:alert(1)/02-evil.md", "Open chapter")).toBeUndefined();
    expect(extractChapterNum("javascript:alert(1)/02-evil.md", "Chapter 04")).toBe("04");
    expect(extractChapterNum(null, null)).toBeUndefined();
    expect(extractChapterNum(undefined, undefined)).toBeUndefined();

    for (const bad of MALFORMED_VALUES) {
      expect(extractChapterNum(bad as string, bad as string)).toBeUndefined();
    }
  });
});

describe("setConfig normalization, Object.hasOwn guards, and WS resync discipline", () => {
  it("ignores non-object configs, prototype-inherited keys, and wrong-typed properties without throwing", async () => {
    const wsCalls: Array<Record<string, unknown>> = [];
    const payload = makePhaseTipPayload({ growbox: "Own Tent" });
    const hass = createMockHass({
      language: "en",
      callWS: (msg) => {
        wsCalls.push(msg);
        return payload;
      },
    }).hass;

    const card = await mountCard(KrautControlPhaseTipCard, { settle: false });

    const proto = {
      type: "custom:inherited",
      growbox: "Inherited Tent",
      entity: "select.inherited_phase",
      language: "de",
      show_header: false,
      field_guide_path: "inherited-guide",
    };
    const inheritedCfg = Object.create(proto) as PhaseTipCardConfig;

    for (const badCfg of [
      null,
      undefined,
      42,
      "bad",
      ["growbox"],
      inheritedCfg,
      {
        type: 123,
        growbox: 456,
        entity: { id: "x" },
        language: true,
        show_header: "false",
        field_guide_path: undefined,
      },
    ]) {
      card.setConfig(badCfg as PhaseTipCardConfig);
    }

    card.hass = hass;
    await settle(card);

    expect(wsCalls).toHaveLength(1);
    expect(wsCalls[0]).toEqual({ type: "kraut_control/phase_tip", language: "en" });
    // Inherited show_header: false was ignored, so header stays visible.
    expect(card.shadowRoot!.querySelector(".kc-card-header")).not.toBeNull();
    // Payload field_guide_path was preserved because own field_guide_path was undefined.
    expect(card.shadowRoot!.querySelector(".pt-guide-btn")).not.toBeNull();

    // Non-string defined field_guide_path fails closed to null, suppressing in-app links.
    card.setConfig({ field_guide_path: 42 as unknown as string });
    await settle(card);
    expect(wsCalls).toHaveLength(1);
    expect(card.shadowRoot!.querySelector(".pt-guide-btn")).toBeNull();
    expect(card.shadowRoot!.querySelector("a.pt-chapter-link")).not.toBeNull();
  });

  it("trims config strings so whitespace-only edits do not churn WS subscriptions", async () => {
    const wsCalls: Array<Record<string, unknown>> = [];
    const card = await mountCard(KrautControlPhaseTipCard, {
      config: {
        type: "  custom:kraut-control-phase-tip-card  ",
        growbox: "  Flower Tent  ",
        entity: "  select.tent_phase  ",
        language: "  de  ",
      },
      hass: createMockHass({
        callWS: (msg) => {
          wsCalls.push(msg);
          return makePhaseTipPayload({ language: "de", growbox: "Flower Tent" });
        },
      }).hass,
    });

    expect(wsCalls).toHaveLength(1);
    expect(wsCalls[0]).toEqual({
      type: "kraut_control/phase_tip",
      language: "de",
      growbox: "Flower Tent",
      entity_id: "select.tent_phase",
    });

    // Equivalent config with different surrounding whitespace must not trigger a second WS call.
    card.setConfig({
      growbox: "Flower Tent",
      entity: "select.tent_phase",
      language: "de",
    });
    await settle(card);
    expect(wsCalls).toHaveLength(1);

    // Changing only entity triggers target reset and resync.
    card.setConfig({
      growbox: "Flower Tent",
      entity: "select.other_phase",
      language: "de",
    });
    await settle(card);
    expect(wsCalls).toHaveLength(2);
    expect(wsCalls[1].entity_id).toBe("select.other_phase");

    // Blank field_guide_path string explicitly disables in-app Field Guide navigation.
    card.setConfig({
      growbox: "Flower Tent",
      entity: "select.other_phase",
      language: "de",
      field_guide_path: "   ",
    });
    await settle(card);
    expect(wsCalls).toHaveLength(2);
    expect(card.shadowRoot!.querySelector(".pt-guide-btn")).toBeNull();
  });

  it("fails closed on unsafe config or payload field_guide_path without queueing orphaned handoffs", async () => {
    const payload = makePhaseTipPayload({
      entry_id: "entry_safe",
      growbox: "Flower Tent",
      field_guide_path: "field-guide",
      chapter_label: "Read full chapter: 02 — Light",
      chapter_url: "https://example.invalid/docs/02-light.md",
    });
    const card = await mountCard(KrautControlPhaseTipCard, {
      config: { growbox: "Flower Tent", field_guide_path: "javascript:alert(1)" },
      hass: createMockHass({ payload }).hass,
    });

    const root = card.shadowRoot!;
    // Unsafe explicit config fails closed (does not fall back to payload's field-guide)
    // and falls back cleanly to the verified external chapter link.
    expect(root.querySelector(".pt-guide-btn")).toBeNull();
    const extLink = root.querySelector<HTMLAnchorElement>("a.pt-chapter-link");
    expect(extLink).not.toBeNull();
    expect(extLink!.getAttribute("href")).toBe("https://example.invalid/docs/02-light.md");
    expect(consumeFieldGuideDeepLink()).toBeNull();

    // Unsafe payload field_guide_path with no config override also fails closed.
    const unsafePayloadCard = await mountCard(KrautControlPhaseTipCard, {
      config: { growbox: "Flower Tent" },
      hass: createMockHass({
        payload: makePhaseTipPayload({
          field_guide_path: "//evil.example/phish",
          chapter_label: "External Guide",
          chapter_url: "https://example.invalid/guide.md",
        }),
      }).hass,
    });
    expect(unsafePayloadCard.shadowRoot!.querySelector(".pt-guide-btn")).toBeNull();
    expect(
      unsafePayloadCard.shadowRoot!.querySelector("a.pt-chapter-link")?.getAttribute("href"),
    ).toBe("https://example.invalid/guide.md");
  });
});

describe("hass.states watch-key Object.hasOwn and finite attribute guards", () => {
  it("guards prototype keys, non-finite numeric attributes, booleans, and null-prototype objects", async () => {
    let wsCalls = 0;
    const buildHass = (
      states: HomeAssistant["states"],
      payloadOverrides: Partial<PhaseTipPayload> = {},
    ): HomeAssistant =>
      createMockHass({
        states,
        callWS: () => {
          wsCalls += 1;
          return makePhaseTipPayload({
            phase_entity_id: "select.tent_phase",
            status_entity_id: "sensor.tent_status",
            ...payloadOverrides,
          });
        },
      }).hass;

    const card = await mountCard(KrautControlPhaseTipCard, {
      config: { entity: "toString" },
      hass: buildHass(
        {
          "select.tent_phase": { state: "early_veg", attributes: {} },
          "sensor.tent_status": {
            state: "optimal",
            attributes: Object.assign(Object.create({ phase: "inherited_phase" }), {
              phase: Number.NaN,
            }),
          },
        },
        { phase_entity_id: "constructor", status_entity_id: "sensor.tent_status" },
      ),
    });
    expect(wsCalls).toBe(1);

    // Non-finite numbers and null-prototype objects normalize to "" without throwing or churning.
    card.hass = buildHass(
      {
        "sensor.tent_status": {
          state: "optimal",
          attributes: { phase: Number.POSITIVE_INFINITY },
        },
      },
      { phase_entity_id: "constructor", status_entity_id: "sensor.tent_status" },
    );
    await settle(card);
    expect(wsCalls).toBe(1);

    card.hass = buildHass(
      {
        "sensor.tent_status": {
          state: "optimal",
          attributes: { phase: Object.create(null) },
        },
      },
      { phase_entity_id: "constructor", status_entity_id: "sensor.tent_status" },
    );
    await settle(card);
    expect(wsCalls).toBe(1);

    // Non-string phase state object is safely ignored as empty string.
    card.hass = buildHass(
      {
        "select.tent_phase": { state: 123 as unknown as string, attributes: {} },
        "sensor.tent_status": { state: "optimal", attributes: { phase: 2 } },
      },
      { phase_entity_id: "select.tent_phase", status_entity_id: "sensor.tent_status" },
    );
    await settle(card);
    expect(wsCalls).toBe(2);

    // Boolean attribute changes still trigger fallback refresh deterministically.
    card.hass = buildHass(
      {
        "select.tent_phase": { state: "early_veg", attributes: {} },
        "sensor.tent_status": { state: "optimal", attributes: { phase: true } },
      },
      { phase_entity_id: "select.tent_phase", status_entity_id: "sensor.tent_status" },
    );
    await settle(card);
    expect(wsCalls).toBe(3);

    // Non-object attributes (array) on status entity do not crash.
    card.hass = buildHass(
      {
        "select.tent_phase": { state: "early_veg", attributes: {} },
        "sensor.tent_status": {
          state: "optimal",
          attributes: [] as unknown as Record<string, unknown>,
        },
      },
      { phase_entity_id: "select.tent_phase", status_entity_id: "sensor.tent_status" },
    );
    await settle(card);
    expect(wsCalls).toBe(4);
  });
});

describe("Malformed runtime payloads, partial items, and navigation handoffs", () => {
  it("handles non-object WS payloads, blank errors, blank empty_message, and active growbox memory safely", async () => {
    for (const badPayload of [null, [], "corrupt", 42]) {
      const card = await mountCard(KrautControlPhaseTipCard, {
        hass: createMockHass({ payload: badPayload }).hass,
      });
      expect(card.shadowRoot!.querySelector(".kc-empty-state")).not.toBeNull();
      expect(card.getCardSize()).toBe(cardMeta("kraut-control-phase-tip-card").cardSize);
      expect(readLastActiveGrowbox()).toBeNull();
    }

    // found: false with whitespace-only empty_message falls back to localized default.
    const blankEmpty = await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        payload: { found: false, language: "en", heading: "", empty_message: "   " },
      }).hass,
    });
    expect(blankEmpty.shadowRoot!.textContent).toContain("No active KrautControl growbox found.");

    // found: true with entry_id remembers active growbox (both with and without growbox name).
    await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        payload: makePhaseTipPayload({ entry_id: "  entry_alpha  ", growbox: "  Alpha Tent  " }),
      }).hass,
    });
    expect(readLastActiveGrowbox()).toEqual({ entryId: "entry_alpha", growbox: "Alpha Tent" });

    await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        payload: makePhaseTipPayload({ entry_id: "entry_only", growbox: "   " }),
      }).hass,
    });
    expect(readLastActiveGrowbox()).toEqual({ entryId: "entry_only" });

    // Whitespace-only backend error string does not render a blank alert box.
    const blankErrCard = await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        callWS: () => {
          throw { message: "   " };
        },
      }).hass,
    });
    // extractHaErrorMessage falls back to localized text for blank message, so error box has real copy.
    expect(
      blankErrCard.shadowRoot!.querySelector(".kc-error-box")?.textContent?.trim(),
    ).toBeTruthy();
  });

  it("sanitizes malformed target, deviation, and substrate arrays and formats partial rows without dangling separators", async () => {
    const protoTarget = Object.assign(
      Object.create({ label: "Inherited", value: "99", key: "temp" }),
      {},
    );
    const inheritedKeyTarget = Object.assign(Object.create({ key: "temp" }), {
      label: "Custom",
      value: "750 µmol/m²/s",
      detail: "   ",
    });
    const protoDeviation = Object.assign(
      Object.create({ label: "Inherited", configured: "1" }),
      {},
    );
    const protoSubstrate = Object.assign(
      Object.create({ name: "Inherited", vwc_band: "50", tip: "Bad" }),
      {},
    );

    const payload = {
      found: true,
      language: "en",
      heading: 123,
      growbox: 456,
      phase: "stretch",
      phase_title: "Stretch",
      targets_label: "   ",
      targets: [
        null,
        "bad",
        {},
        protoTarget,
        { key: "temp", label: "   ", value: "   " },
        inheritedKeyTarget,
        { key: "unknown_key", label: "PPFD", value: "800 µmol/m²/s", detail: "   " },
        { key: "vpd", label: "   ", value: "1.10 kPa", detail: "Leaf" },
        { key: "dli", label: "DLI", value: "   " },
      ],
      deviates_label: "   ",
      rec_short: "   ",
      deviations: [
        null,
        42,
        {},
        protoDeviation,
        { label: "Day temp", configured: "26 °C", recommended: "24 °C", source: "" },
        { label: "", configured: "55%", recommended: "", source: "Recipe" },
        { label: "Light", configured: "", recommended: "", source: "" },
        { label: "", configured: "", recommended: "18/6", source: "Auto" },
      ],
      tips: ["Plain only tip"],
      substrate_tips: [
        null,
        "bad",
        {},
        protoSubstrate,
        { label: "S", name: "   ", vwc_band: " % ", tip: "   " },
        { label: "S", name: "Coco", vwc_band: "50–68%", tip: "   " },
        { label: "S", name: "   ", vwc_band: "   ", tip: "Keep moist with `pH 6.0`." },
        { label: "S", name: "   ", vwc_band: "40–55%%", tip: "Wait for dryback." },
        { label: "S", name: "Soil", vwc_band: "   ", tip: "Water slowly." },
      ],
      field_guide_path: null,
      chapter_label: "   ",
      chapter_url: "https://example.invalid/docs/03-vpd.md",
    } as unknown as PhaseTipPayload;

    const card = await mountCard(KrautControlPhaseTipCard, {
      config: { show_header: true },
      hass: createMockHass({ payload }).hass,
    });
    const root = card.shadowRoot!;

    // Non-string heading falls back; non-string growbox omits badge cleanly.
    expect(root.querySelector("h2.kc-card-title")?.textContent?.trim()).toBe(
      "Field Guide · Phase tip",
    );
    expect(root.querySelector(".kc-badge")).toBeNull();

    // Targets: 4 valid items -> compact inline summary, blank targets_label omits aria-label,
    // inherited or unknown keys get no bogus is-* class and fall back to mdi:target.
    const summary = root.querySelector(".pt-targets-summary")!;
    expect(summary.className).toBe("pt-targets-summary");
    expect(summary.hasAttribute("aria-label")).toBe(false);
    const items = Array.from(root.querySelectorAll(".pt-target-item"));
    expect(items).toHaveLength(4);
    expect(items[0].className).toBe("pt-target-item");
    expect(items[0].querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:target");
    expect(items[1].className).toBe("pt-target-item");
    expect(items[1].querySelector(".pt-target-detail")).toBeNull();
    expect(items[2].classList.contains("is-vpd")).toBe(true);
    expect(items[2].querySelector(".pt-target-lbl")).toBeNull();
    expect(items[2].querySelector(".pt-target-detail")?.textContent?.trim()).toBe("(Leaf)");
    expect(items[3].classList.contains("is-dli")).toBe(true);
    expect(items[3].querySelector(".pt-target-val")).toBeNull();

    // Deviations: blank deviates_label omits header and aria-label; partial rows have zero dangling dots.
    const devBox = root.querySelector(".pt-deviations")!;
    expect(devBox.hasAttribute("aria-label")).toBe(false);
    expect(devBox.querySelector(".pt-dev-header")).toBeNull();
    const devRows = Array.from(devBox.querySelectorAll(".pt-dev-row"));
    expect(devRows).toHaveLength(4);
    expect(devRows[0].querySelector(".pt-dev-meta")?.textContent?.trim()).toBe("24 °C");
    expect(devRows[1].querySelector(".pt-dev-label")).toBeNull();
    expect(devRows[1].querySelector(".pt-dev-val")?.textContent?.trim()).toBe("55%");
    expect(devRows[1].querySelector(".pt-dev-meta")?.textContent?.trim()).toBe("Recipe");
    expect(devRows[2].querySelector(".pt-dev-val")).toBeNull();
    expect(devRows[2].querySelector(".pt-dev-meta")).toBeNull();
    expect(devRows[3].querySelector(".pt-dev-main")).toBeNull();
    expect(devRows[3].querySelector(".pt-dev-meta")?.textContent?.trim()).toBe("18/6 · Auto");

    // Substrates: 4 valid items, deduplicated % unit, optional head/name/vwc/tip handled cleanly.
    const subItems = Array.from(root.querySelectorAll(".pt-sub-item"));
    expect(subItems).toHaveLength(4);
    expect(subItems[0].querySelector(".pt-sub-vwc")?.textContent?.trim()).toBe("VWC 50–68%");
    expect(subItems[0].querySelector(".pt-sub-tip")).toBeNull();
    expect(subItems[1].querySelector(".pt-sub-head")).toBeNull();
    expect(subItems[1].querySelector(".pt-sub-tip code.pt-code")?.textContent).toBe("pH 6.0");
    expect(subItems[2].querySelector(".pt-sub-name")).toBeNull();
    expect(subItems[2].querySelector(".pt-sub-vwc")?.textContent?.trim()).toBe("VWC 40–55%");
    expect(subItems[3].querySelector(".pt-sub-name")?.textContent?.trim()).toBe("Soil");
    expect(subItems[3].querySelector(".pt-sub-vwc")).toBeNull();

    // Blank chapter_label + null field_guide_path omits footer completely.
    expect(root.querySelector(".pt-footer")).toBeNull();
  });

  it("handles 1-target grid class cleanly, DE VWC deduplication, and all footer navigation variants", async () => {
    window.history.replaceState(null, "", "/kraut-control/tent-a");

    // Seed another growbox first so we can verify clicking navigation refreshes active growbox memory.
    rememberActiveGrowbox("other_entry", "Other Tent");

    const card = await mountCard(KrautControlPhaseTipCard, {
      config: { language: "de" },
      hass: createMockHass({
        language: "de",
        payload: makePhaseTipPayload({
          language: "de",
          entry_id: "entry_a",
          growbox: "Tent A",
          targets: [{ key: "temp", label: "Temperatur", value: "24 °C" }],
          substrate_tips: [{ label: "Sub", name: "Coco", vwc_band: "50–68%", tip: "Gießen." }],
          field_guide_path: "field-guide",
          chapter_label: "Kapitel ohne Nummer",
          chapter_url: "  https://example.invalid/docs/guide.md  ",
        }),
      }).hass,
    });

    const root = card.shadowRoot!;
    // Single target renders plain `.pt-targets-summary` with no trailing whitespace.
    expect(root.querySelector(".pt-targets-summary")?.className).toBe("pt-targets-summary");
    expect(root.querySelectorAll(".pt-target-item")).toHaveLength(1);
    // German VWC normalizes duplicate % to DIN 5008 NBSP %.
    expect(root.querySelector(".pt-sub-vwc")?.textContent?.trim()).toBe("VWC 50–68\u00a0%");

    // Overwrite memory again to verify explicit button click refreshes it.
    rememberActiveGrowbox("other_entry", "Other Tent");

    const navEvents: Event[] = [];
    const onNav = (ev: Event) => navEvents.push(ev);
    window.addEventListener("location-changed", onNav);
    try {
      const guideBtn = root.querySelector<HTMLButtonElement>(".pt-guide-btn")!;
      guideBtn.click();
      expect(window.location.pathname).toBe("/kraut-control/field-guide");
      expect(readLastActiveGrowbox()).toEqual({ entryId: "entry_a", growbox: "Tent A" });
      expect(consumeFieldGuideDeepLink()).toEqual({
        tab: "targets",
        entryId: "entry_a",
        growbox: "Tent A",
      });

      // Reset pathname and click in-app chapter button without a chapter number (safe URL fallback).
      window.history.replaceState(null, "", "/kraut-control/tent-a");
      const chapterBtn = root.querySelector<HTMLButtonElement>(
        'button.pt-chapter-link[data-action="open-handbook-chapter"]',
      )!;
      chapterBtn.click();
      expect(window.location.pathname).toBe("/kraut-control/field-guide");
      expect(consumeFieldGuideDeepLink()).toEqual({
        tab: "chapters",
        handbookMode: "chapters",
        entryId: "entry_a",
        growbox: "Tent A",
      });
      expect(navEvents).toHaveLength(2);
    } finally {
      window.removeEventListener("location-changed", onNav);
    }

    // Guide-only footer (no chapter link) when chapter_url is unsafe and chapter_label has no chapter num.
    const guideOnlyCard = await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        payload: makePhaseTipPayload({
          entry_id: undefined,
          growbox: undefined,
          field_guide_path: "/lovelace/guide",
          chapter_label: "Chapter without number",
          chapter_url: "javascript:alert(1)/02-evil.md",
        }),
      }).hass,
    });
    expect(guideOnlyCard.shadowRoot!.querySelector(".pt-guide-btn")).not.toBeNull();
    expect(guideOnlyCard.shadowRoot!.querySelector(".pt-chapter-link")).toBeNull();
    guideOnlyCard.shadowRoot!.querySelector<HTMLButtonElement>(".pt-guide-btn")!.click();
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "targets" });

    // Guide button with entry_id but no growbox refreshes active growbox memory with entryId only.
    const entryOnlyGuideCard = await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        payload: makePhaseTipPayload({
          entry_id: "entry_nameless",
          growbox: "   ",
          field_guide_path: "/lovelace/guide",
        }),
      }).hass,
    });
    rememberActiveGrowbox("other_entry", "Other Tent");
    entryOnlyGuideCard.shadowRoot!.querySelector<HTMLButtonElement>(".pt-guide-btn")!.click();
    expect(readLastActiveGrowbox()).toEqual({ entryId: "entry_nameless" });
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "targets", entryId: "entry_nameless" });

    // External chapter link trims leading/trailing whitespace on chapter_url.
    const extCard = await mountCard(KrautControlPhaseTipCard, {
      config: { field_guide_path: null },
      hass: createMockHass({
        payload: makePhaseTipPayload({
          chapter_label: "Read full chapter: 08 — Harvest",
          chapter_url: "   https://example.invalid/docs/08-harvest.md   ",
        }),
      }).hass,
    });
    const extLink = extCard.shadowRoot!.querySelector<HTMLAnchorElement>("a.pt-chapter-link")!;
    expect(extLink.getAttribute("href")).toBe("https://example.invalid/docs/08-harvest.md");
    expect(extLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(extLink.getAttribute("target")).toBe("_blank");
  });
});

describe("getCardSize comprehensive matrix", () => {
  it("computes consistent, bounded card sizes across error, empty, minimal, partial, and full states", async () => {
    // Error without found data -> 2
    const errCard = await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        callWS: () => {
          throw new Error("offline");
        },
      }).hass,
    });
    expect(errCard.getCardSize()).toBe(2);

    // Minimal found payload with show_header: false and malformed array noise -> clamped min 2
    const minCard = await mountCard(KrautControlPhaseTipCard, {
      config: { show_header: false, field_guide_path: null },
      hass: createMockHass({
        payload: {
          found: true,
          language: "en",
          heading: "",
          targets: [null, {}],
          deviations: [null, {}],
          tips: ["   "],
          substrate_tips: [null, { name: "", vwc_band: "%", tip: "" }],
          chapter_label: "   ",
          chapter_url: "javascript:alert(1)",
        } as unknown as PhaseTipPayload,
      }).hass,
    });
    expect(minCard.getCardSize()).toBe(2);

    // 2 targets (1 unit) + 1 guidance tip + footer -> intermediate size, and refresh error adds +1
    let failRefresh = false;
    const midPayload = makePhaseTipPayload({
      targets: [
        { key: "temp", label: "Temp", value: "24 °C" },
        { key: "rh", label: "RH", value: "55%" },
      ],
      deviations: [],
      tips: ["Single guidance bullet."],
      substrate_tips: [],
      field_guide_path: "field-guide",
      chapter_label: undefined,
      chapter_url: undefined,
    });
    const midCard = await mountCard(KrautControlPhaseTipCard, {
      config: { show_header: true },
      hass: createMockHass({
        states: { "select.flower_tent_growth_phase": { state: "early_veg" } },
        callWS: () => {
          if (failRefresh) throw new Error("refresh failed");
          return midPayload;
        },
      }).hass,
    });
    const healthySize = midCard.getCardSize();
    expect(healthySize).toBe(4);

    failRefresh = true;
    midCard.hass = createMockHass({
      states: { "select.flower_tent_growth_phase": { state: "late_veg" } },
      callWS: () => {
        if (failRefresh) throw new Error("refresh failed");
        return midPayload;
      },
    }).hass;
    await settle(midCard);
    expect(midCard.getCardSize()).toBe(healthySize + 1);

    // Dense payload with 4 targets, 4 deviations, 5 tips + advance, 3 substrates, footer -> clamped max 9
    const maxCard = await mountCard(KrautControlPhaseTipCard, {
      config: { show_header: true },
      hass: createMockHass({
        payload: makePhaseTipPayload({
          deviations: [
            { label: "A", configured: "1", recommended: "2", source: "S" },
            { label: "B", configured: "1", recommended: "2", source: "S" },
            { label: "C", configured: "1", recommended: "2", source: "S" },
            { label: "D", configured: "1", recommended: "2", source: "S" },
          ],
          tips: ["T1", "T2", "T3", "T4", "T5", "**When to advance:** Move on."],
          substrate_tips: [
            { label: "S", name: "Coco", vwc_band: "50–68", tip: "Tip 1" },
            { label: "S", name: "Soil", vwc_band: "30–50", tip: "Tip 2" },
            { label: "S", name: "Rockwool", vwc_band: "55–75", tip: "Tip 3" },
          ],
        }),
      }).hass,
    });
    expect(maxCard.getCardSize()).toBe(9);
  });
});

describe("Lit lifecycle, loading chrome, and Retry focus restoration", () => {
  it("defers subscription until connected, tears down on disconnect, and re-subscribes on reconnect", async () => {
    let subscribeCalls = 0;
    let unsubCalls = 0;
    const pushRef: { cb: ((payload: PhaseTipPayload) => void) | null } = { cb: null };
    const hass: HomeAssistant = {
      locale: { language: "en" },
      states: {},
      connection: {
        subscribeMessage: async (cb) => {
          subscribeCalls += 1;
          pushRef.cb = cb as (payload: PhaseTipPayload) => void;
          return () => {
            unsubCalls += 1;
          };
        },
      },
      callWS: async () => {
        throw new Error("unexpected fallback");
      },
    };

    const card = new KrautControlPhaseTipCard();
    card.setConfig({ growbox: "Tent Alpha", show_header: false });
    // Assigning hass while disconnected must not subscribe yet.
    card.hass = hass;
    await settle();
    expect(subscribeCalls).toBe(0);

    // Connecting starts the subscription and renders headerless loading skeleton with role="status".
    document.body.appendChild(card);
    await settle(card);
    expect(subscribeCalls).toBe(1);
    expect(card.shadowRoot!.querySelector(".kc-card-header")).toBeNull();
    const skel = card.shadowRoot!.querySelector('.kc-skeleton[role="status"][aria-busy="true"]');
    expect(skel).not.toBeNull();
    expect(skel!.querySelector('.kc-skel-row[aria-hidden="true"]')).not.toBeNull();
    expect(skel!.querySelector('.pt-skel-summary[aria-hidden="true"]')).not.toBeNull();

    pushRef.cb?.(makePhaseTipPayload({ phase_title: "Seedling" }));
    await settle(card);
    expect(card.shadowRoot!.textContent).toContain("Seedling");

    // Disconnecting tears down the push stream cleanly; reconnecting re-subscribes.
    card.remove();
    expect(unsubCalls).toBe(1);

    document.body.appendChild(card);
    await settle(card);
    expect(subscribeCalls).toBe(2);
    card.remove();
    expect(unsubCalls).toBe(2);
  });

  it("restores focus cleanly after Retry without stealing active user focus", async () => {
    let attempt = 0;
    let resolveDeferred: ((val: PhaseTipPayload) => void) | null = null;
    const nextPayload: PhaseTipPayload = makePhaseTipPayload();

    const card = await mountCard(KrautControlPhaseTipCard, {
      config: { growbox: "Focus Tent" },
      hass: createMockHass({
        callWS: () => {
          attempt += 1;
          if (attempt <= 2) {
            return Promise.reject(new Error(`failure #${attempt}`));
          }
          return new Promise<PhaseTipPayload>((resolve) => {
            resolveDeferred = resolve;
          });
        },
      }).hass,
    });

    // 1. Initial error -> click Retry -> fails again -> focus returns to new .kc-retry-btn.
    const retry1 = card.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!;
    retry1.focus();
    retry1.click();
    await settle(card);
    const retry2 = card.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!;
    expect(card.shadowRoot!.activeElement).toBe(retry2);

    // 2. Click Retry -> succeeds with phase button -> focus moves to .pt-phase-btn.
    retry2.click();
    await settle(card);
    expect(resolveDeferred).not.toBeNull();
    resolveDeferred!(nextPayload);
    resolveDeferred = null;
    await settle(card);
    expect(card.shadowRoot!.activeElement).toBe(card.shadowRoot!.querySelector(".pt-phase-btn"));

    // 3. Fallback focus targets when phase button is absent: .pt-guide-btn, then .pt-chapter-link, then none.
    card.remove();
    const scenarios: Array<{ payload: PhaseTipPayload; expectedSelector: string | null }> = [
      {
        payload: makePhaseTipPayload({ phase_entity_id: null, field_guide_path: "field-guide" }),
        expectedSelector: ".pt-guide-btn",
      },
      {
        payload: makePhaseTipPayload({
          phase_entity_id: null,
          field_guide_path: null,
          chapter_label: "Chapter 02",
          chapter_url: "https://example.invalid/02-light.md",
        }),
        expectedSelector: "a.pt-chapter-link",
      },
      {
        payload: { found: false, language: "en", heading: "" },
        expectedSelector: null,
      },
    ];

    for (const scenario of scenarios) {
      let calls = 0;
      const c = await mountCard(KrautControlPhaseTipCard, {
        hass: createMockHass({
          callWS: () => {
            calls += 1;
            if (calls === 1) return Promise.reject(new Error("boom"));
            return scenario.payload;
          },
        }).hass,
      });
      c.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!.click();
      await settle(c);
      if (scenario.expectedSelector) {
        expect(c.shadowRoot!.activeElement).toBe(
          c.shadowRoot!.querySelector(scenario.expectedSelector),
        );
      } else {
        expect(c.shadowRoot!.activeElement).toBeNull();
      }
      c.remove();
    }

    // 4. Focus stranded on the shadow host itself still restores inside shadowRoot.
    let hostCalls = 0;
    const hostCard = await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        callWS: () => {
          hostCalls += 1;
          if (hostCalls === 1) return Promise.reject(new Error("boom"));
          return new Promise<PhaseTipPayload>((resolve) => {
            resolveDeferred = resolve;
          });
        },
      }).hass,
    });
    hostCard.tabIndex = 0;
    hostCard.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!.click();
    await settle(hostCard);
    hostCard.focus();
    expect(document.activeElement).toBe(hostCard);
    resolveDeferred!(makePhaseTipPayload());
    resolveDeferred = null;
    await settle(hostCard);
    expect(hostCard.shadowRoot!.activeElement).toBe(
      hostCard.shadowRoot!.querySelector(".pt-phase-btn"),
    );
    hostCard.remove();

    // 5. User moves focus to an external input while Retry is in flight -> do NOT steal focus.
    const extInput = document.createElement("input");
    document.body.appendChild(extInput);
    try {
      let extCalls = 0;
      const extCard = await mountCard(KrautControlPhaseTipCard, {
        hass: createMockHass({
          callWS: () => {
            extCalls += 1;
            if (extCalls === 1) return Promise.reject(new Error("boom"));
            return new Promise<PhaseTipPayload>((resolve) => {
              resolveDeferred = resolve;
            });
          },
        }).hass,
      });
      extCard.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!.click();
      await settle(extCard);
      extInput.focus();
      expect(document.activeElement).toBe(extInput);
      resolveDeferred!(makePhaseTipPayload());
      resolveDeferred = null;
      await settle(extCard);
      expect(document.activeElement).toBe(extInput);
      extCard.remove();
    } finally {
      extInput.remove();
    }

    // 6. Inline refresh error retry when user already moved focus inside shadowRoot -> keep user's focus.
    let inlineCalls = 0;
    const inlineCard = await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        states: { "select.flower_tent_growth_phase": { state: "early_veg" } },
        callWS: () => {
          inlineCalls += 1;
          if (inlineCalls === 2) return Promise.reject(new Error("transient"));
          if (inlineCalls === 3) {
            return new Promise<PhaseTipPayload>((resolve) => {
              resolveDeferred = resolve;
            });
          }
          return makePhaseTipPayload();
        },
      }).hass,
    });
    inlineCard.hass = createMockHass({
      states: { "select.flower_tent_growth_phase": { state: "late_veg" } },
      callWS: () => {
        inlineCalls += 1;
        if (inlineCalls === 2) return Promise.reject(new Error("transient"));
        if (inlineCalls === 3) {
          return new Promise<PhaseTipPayload>((resolve) => {
            resolveDeferred = resolve;
          });
        }
        return makePhaseTipPayload();
      },
    }).hass;
    await settle(inlineCard);
    inlineCard
      .shadowRoot!.querySelector<HTMLButtonElement>(".pt-refresh-error .kc-retry-btn")!
      .click();
    await settle(inlineCard);
    const guideBtn = inlineCard.shadowRoot!.querySelector<HTMLButtonElement>(".pt-guide-btn")!;
    guideBtn.focus();
    resolveDeferred!(makePhaseTipPayload());
    resolveDeferred = null;
    await settle(inlineCard);
    expect(inlineCard.shadowRoot!.activeElement).toBe(guideBtn);
    inlineCard.remove();

    // 7. Canceling pending focus restore on target change, hass=null, and disconnect.
    let cancelCalls = 0;
    const cancelCard = await mountCard(KrautControlPhaseTipCard, {
      config: { growbox: "Tent 1" },
      settle: false,
    });
    cancelCard.hass = createMockHass({
      callWS: () => {
        cancelCalls += 1;
        if (cancelCalls === 1) return Promise.reject(new Error("fail"));
        return new Promise<PhaseTipPayload>((resolve) => {
          resolveDeferred = resolve;
        });
      },
    }).hass;
    await settle(cancelCard);
    cancelCard.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!.click();
    await settle(cancelCard);
    // Changing target resets pending focus restore.
    cancelCard.setConfig({ growbox: "Tent 2" });
    await settle(cancelCard);
    resolveDeferred!(makePhaseTipPayload());
    resolveDeferred = null;
    await settle(cancelCard);
    expect(cancelCard.shadowRoot!.activeElement).toBeNull();

    // Setting hass = null also resets cleanly.
    cancelCard.hass = null;
    await settle(cancelCard);
    expect(cancelCard.hass).toBeNull();
  });
});

describe("Phase visual metadata, ARIA, and RTL style parity", () => {
  it("renders matching icon and tone class across all 8 growth phases and unknown/prototype fallback phases", async () => {
    const phases: Array<string | undefined> = [
      ...(Object.keys(PHASE_COLORS) as GrowthPhaseKey[]),
      ...OBJECT_PROTOTYPE_KEYS,
      "unknown_phase",
      undefined,
    ];

    for (const phase of phases) {
      const expected = getPhaseVisualMeta(phase);
      const card = await mountCard(KrautControlPhaseTipCard, {
        hass: createMockHass({
          payload: makePhaseTipPayload({
            phase,
            phase_title: "Active Phase",
            phase_entity_id: null,
          }),
        }).hass,
      });
      const icon = card.shadowRoot!.querySelector(".pt-phase-identity .pt-phase-icon")!;
      expect(icon.getAttribute("icon")).toBe(expected.icon);
      expect(icon.classList.contains(`is-${expected.tone}`)).toBe(true);
      expect(icon.getAttribute("aria-hidden")).toBe("true");
    }

    // Confirm rendered directional icons match RTL selectors in PHASE_TIP_STYLES.
    const rtlCard = await mountCard(KrautControlPhaseTipCard, {
      hass: createMockHass({
        payload: makePhaseTipPayload({
          tips: ["Tip", "**When to advance:** Advance now."],
          field_guide_path: "field-guide",
        }),
      }).hass,
    });
    rtlCard.setAttribute("dir", "rtl");
    await settle(rtlCard);

    expect(rtlCard.shadowRoot!.querySelector(".pt-guide-chev")).not.toBeNull();
    expect(
      rtlCard.shadowRoot!.querySelector('.pt-chapter-tail ha-icon[icon="mdi:chevron-right"]'),
    ).not.toBeNull();
    expect(rtlCard.shadowRoot!.querySelector(".pt-advance ha-icon")).not.toBeNull();
    expect(PHASE_TIP_STYLES.cssText).toContain(":host(:dir(rtl)) .pt-guide-chev");
    expect(PHASE_TIP_STYLES.cssText).toContain(
      ':host(:dir(rtl)) .pt-chapter-tail ha-icon[icon="mdi:chevron-right"]',
    );
    expect(PHASE_TIP_STYLES.cssText).toContain(":host(:dir(rtl)) .pt-advance ha-icon");
  });
});
