/**
 * Deep audit test suite for `KrautControlFieldGuideCard` (`field-guide-card.ts`)
 * covering scope-change resets, session-restore efficiency, tent resolution &
 * selector safety, tab-key filtering, lazy tab-chunk generation races, detached
 * fetch gating, locale re-normalization & fallback propagation, safe docs/recipes
 * URL validation, special-character focus IDs, and A11y invariants.
 */

import { afterEach, describe, expect, test, vi } from "vitest";

import type { FieldGuideAiController } from "../src/cards/field_guide/ai_controller.ts";
import type { FieldGuideCalcController } from "../src/cards/field_guide/calc_controller.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import type { FieldGuideHydrationController } from "../src/cards/field_guide/hydration_controller.ts";
import type { FieldGuideLocaleController } from "../src/cards/field_guide/locale_controller.ts";
import type { FieldGuideUiState } from "../src/cards/field_guide/render_tabs.ts";
import type { FieldGuideLocale, TriageSymptom } from "../src/cards/field_guide/types.ts";
import { rememberActiveGrowbox, requestFieldGuideDeepLink } from "../src/shared/nav_handoff.ts";
import type {
  FieldGuideConfig,
  FieldGuideTabKey,
  HomeAssistant,
  SetupAdvisorReport,
  TentContext,
} from "../src/types.ts";
import {
  KrautControlFieldGuideCard,
  mustEl,
  waitForTabReady,
} from "./_field_guide_test_helpers.ts";
import { loadFieldGuideLocale, mountCard, settle } from "./dom_helper.ts";

interface CardInternals {
  _tab: FieldGuideTabKey;
  _selectedTentIdx: number;
  _selectedTentEntryId: string | null;
  _geneticsManual: boolean;
  _pendingChapterNum: string | null;
  _pendingSymptomId: string | null;
  _pendingDeepLinkTent: { entryId?: string; growbox?: string } | null;
  _ui: FieldGuideUiState;
  _tabErrors: Map<FieldGuideTabKey, string>;
  _hydration: FieldGuideHydrationController;
  _localeCtrl: FieldGuideLocaleController;
  _aiCtrl: FieldGuideAiController;
  _calcCtrl: FieldGuideCalcController;
  _tabKeys(): FieldGuideTabKey[];
  _docsUrl(file: string): string;
  _recipesUrl(): string;
  _focusId(id: string): void;
  _focusElementById(id: string): void;
  _highlightRecommendation(elementId: string): void;
  _openHandbookChapter(chapterNum: string): void;
  _askAiAboutSymptom(symptom: TriageSymptom): void;
  _onTabKeydown(ev: KeyboardEvent): void;
  _onTentSelectChange(ev: Event): void;
  _ensureTabModule<K extends FieldGuideTabKey>(tab: K, forceRetry?: boolean): Promise<unknown>;
  _findTentIndex(
    contexts: readonly TentContext[],
    target: { entryId?: string | null; growbox?: string | null },
  ): number;
  _restoreSessionState(): void;
  _persistSessionState(): void;
  _afterConnectedUpdate(cb: () => void): void;
  _setupResetBusy: boolean;
  _setupResetError: string | null;
  _setupResetSeq: number;
  _setupResetConfirm: { pending: string | null; close(restore?: boolean): void };
  _requestSetupReset(targetKey: string, triggerId: string): void;
  _confirmSetupReset(target: {
    entryId?: string | null;
    statusEntityId?: string | null;
    growbox?: string | null;
  }): Promise<void>;
  _selectTab(tab: FieldGuideTabKey): void;
  performUpdate(): void;
}

function internals(card: KrautControlFieldGuideCard): CardInternals {
  return card as unknown as CardInternals;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeTent(overrides: Partial<TentContext> = {}): TentContext {
  return {
    entry_id: "tent_1",
    name: "Flower Tent",
    phase: "early_flower",
    genetics: "photoperiod",
    is_lights_on: true,
    ai_task_entity: "ai_task.local",
    entities: {
      status: "sensor.flower_status",
      temp: "sensor.flower_temp",
      rh: "sensor.flower_rh",
      ppfd: "sensor.flower_ppfd",
    },
    ...overrides,
  };
}

function makeBaseConfig(overrides: Partial<FieldGuideConfig> = {}): FieldGuideConfig {
  return {
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    phases: [...FALLBACK_PHASES],
    substrates: [...FALLBACK_SUBSTRATES],
    tent_contexts: [
      makeTent({ entry_id: "tent_a", name: "Tent Alpha", genetics: "photoperiod" }),
      makeTent({
        entry_id: "tent_b",
        name: "Tent Beta",
        genetics: "autoflower",
        ai_task_entity: "ai_task.local",
        entities: { status: "sensor.beta_status" },
      }),
    ],
    ...overrides,
  };
}

function makeHass(overrides: Partial<HomeAssistant> = {}): HomeAssistant {
  return {
    language: "en",
    locale: { language: "en" },
    user: { is_admin: true },
    states: {
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.flower_temp": { state: "24.0", attributes: {} },
      "sensor.flower_rh": { state: "55", attributes: {} },
      "sensor.flower_ppfd": { state: "700", attributes: {} },
      "sensor.beta_status": { state: "optimal", attributes: { is_lights_on: true } },
    },
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    ...overrides,
  };
}

const origTabLoaders = KrautControlFieldGuideCard._tabLoaders;

afterEach(() => {
  KrautControlFieldGuideCard._tabLoaders = origTabLoaders;
  KrautControlFieldGuideCard._resetTabModuleCache();
});

describe("Field Guide card static metadata, grid options, and scope resets", () => {
  test("exposes stub config, localized config form, card size, and cloned grid options", () => {
    const stub = KrautControlFieldGuideCard.getStubConfig();
    expect(stub.type).toBe("custom:kraut-control-field-guide-card");
    expect(stub.initial_tab).toBe("diagnostics");

    const form = KrautControlFieldGuideCard.getConfigForm();
    expect(Array.isArray(form.schema)).toBe(true);
    expect(typeof form.computeLabel).toBe("function");

    const card = new KrautControlFieldGuideCard();
    expect(card.getCardSize()).toBe(7);

    const gridA = card.getGridOptions();
    const gridB = card.getGridOptions();
    expect(gridA).toEqual(gridB);
    expect(gridA).not.toBe(gridB);
    expect(gridA.columns).toBe("full");
  });

  test("resets tab, UI, tent entry ID, manual genetics, pending links, highlight timer, and calculators on scope change", async () => {
    vi.useFakeTimers();
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig({
        growbox: "Tent Alpha",
        setup_advisor: [{ growbox: "Tent Alpha", capabilities: [], recommendations: [] }],
      }),
      hass: makeHass(),
      settle: false,
    });
    await waitForTabReady(card);
    const ci = internals(card);

    // Dirty every slice of state under scope "Tent Alpha"
    ci._tab = "calculators";
    ci._ui = {
      ...ci._ui,
      handbookMode: "glossary",
      search: "Botrytis",
      chapterPartIdx: 2,
      glossaryCategoryIdx: 3,
      genetics: "autoflower",
      phaseChartMetric: "rh",
    };
    ci._geneticsManual = true;
    ci._selectedTentEntryId = "tent_a";
    ci._pendingChapterNum = "05";
    ci._pendingSymptomId = "botrytis";
    ci._pendingDeepLinkTent = { entryId: "tent_b" };
    ci._calcCtrl.setKind("ec");
    ci._calcCtrl.setDliMode("dli_to_ppfd");
    ci._calcCtrl.setSliderValue("ppfd", 1150);
    ci._calcCtrl.setSliderValue("ecVal", 2.4);
    ci._highlightRecommendation("rec-0-leak");
    expect(ci._ui.highlightedRecId).toBe("rec-0-leak");

    // Switch scope to a fresh growbox with NO saved sessionStorage state
    card.setConfig(
      makeBaseConfig({
        growbox: "Tent Beta",
        tent_contexts: [
          makeTent({ entry_id: "tent_a", name: "Tent Alpha", genetics: "photoperiod" }),
          makeTent({ entry_id: "tent_b", name: "Tent Beta", genetics: "photoperiod" }),
        ],
      }),
    );
    await card.updateComplete;

    expect(ci._tab).toBe("diagnostics");
    expect(ci._selectedTentIdx).toBe(1);
    expect(ci._selectedTentEntryId).toBe("tent_b");
    expect(ci._geneticsManual).toBe(false);
    expect(ci._ui.genetics).toBe("photoperiod");
    expect(ci._ui.handbookMode).toBe("chapters");
    expect(ci._ui.search).toBe("");
    expect(ci._ui.chapterPartIdx).toBeNull();
    expect(ci._ui.glossaryCategoryIdx).toBeNull();
    expect(ci._ui.phaseChartMetric).toBe("vpd");
    expect(ci._ui.highlightedRecId).toBeNull();
    expect(ci._pendingChapterNum).toBeNull();
    expect(ci._pendingSymptomId).toBeNull();
    expect(ci._pendingDeepLinkTent).toBeNull();
    expect(ci._calcCtrl.calcKind).toBe("dli");
    expect(ci._calcCtrl.dliMode).toBe("ppfd_to_dli");
    expect(ci._calcCtrl.dirty).toBe(false);
    expect(ci._calcCtrl.ecVal).toBe(1.4);

    // Highlight timer from previous scope was cleared and never fires later
    vi.advanceTimersByTime(3000);
    expect(ci._ui.highlightedRecId).toBeNull();
  });

  test("skips _aiCtrl.serialize() when building _restoreSessionState defaults, and calls it on persist", async () => {
    window.sessionStorage.setItem(
      "kraut_control_field_guide_state_v1",
      JSON.stringify({
        chapterPartIdx: 1,
        selectedTentIdx: 0,
      }),
    );
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig(),
      hass: makeHass(),
    });
    const ci = internals(card);
    expect(ci._ui.chapterPartIdx).toBe(1);

    const serializeSpy = vi.spyOn(ci._aiCtrl, "serialize");
    ci._restoreSessionState();
    expect(serializeSpy).not.toHaveBeenCalled();

    ci._persistSessionState();
    expect(serializeSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Field Guide tent lookup, selection resolution, and selector safety", () => {
  test("_findTentIndex guards empty normalized scope keys while supporting non-ASCII names", () => {
    const card = new KrautControlFieldGuideCard();
    const ci = internals(card);
    const contexts: TentContext[] = [
      makeTent({ entry_id: "", name: "" }),
      makeTent({ entry_id: "t_punct", name: "???" }),
      makeTent({ entry_id: "t_emoji", name: "🌿" }),
      makeTent({ entry_id: "t_ascii", name: "Main Flower Box" }),
    ];

    // Punctuation-only query with empty normalizeScopeKey must NOT falsely match "" or "???"
    expect(ci._findTentIndex(contexts, { growbox: "!!!" })).toBe(-1);
    // Exact case-insensitive match still works for non-ASCII / emoji tent names
    expect(ci._findTentIndex(contexts, { growbox: "🌿" })).toBe(2);
    // Normalized ASCII match and entry_id match work as expected
    expect(ci._findTentIndex(contexts, { growbox: "main_flower_box" })).toBe(3);
    expect(ci._findTentIndex(contexts, { entryId: "t_ascii" })).toBe(3);
    // Unmatched entryId falls through to growbox
    expect(ci._findTentIndex(contexts, { entryId: "missing", growbox: "t_emoji" })).toBe(2);
    // Whitespace-only target returns -1
    expect(ci._findTentIndex(contexts, { entryId: "  ", growbox: "   " })).toBe(-1);
  });

  test("resolves tent selection across unmatched growbox, unmatched/id-less deep-link, last-active growbox, and clamped bounds", async () => {
    // 1. Deep-link targeting tent without entry_id clears dirty calculators without remembering blank ID
    requestFieldGuideDeepLink({
      tab: "targets",
      growbox: "No ID Auto",
      calcKind: "not_a_real_calc",
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig({
        tent_contexts: [
          makeTent({ entry_id: "e_one", name: "First Tent", genetics: "photoperiod" }),
          makeTent({ entry_id: undefined, name: "No ID Auto", genetics: "autoflower" }),
        ],
      }),
      hass: makeHass(),
    });
    await waitForTabReady(card);
    const ci = internals(card);
    expect(ci._selectedTentIdx).toBe(1);
    expect(ci._selectedTentEntryId).toBeNull();
    expect(ci._ui.genetics).toBe("autoflower");

    // 2. Unmatched config.growbox + unmatched lastActive + unmatched _selectedTentEntryId + negative index clamp to 0
    rememberActiveGrowbox("nonexistent_entry", "Ghost Box");
    ci._selectedTentEntryId = "missing_id";
    ci._selectedTentIdx = -5;
    card.setConfig(
      makeBaseConfig({
        growbox: "Missing Growbox",
        tent_contexts: [
          makeTent({ entry_id: "e_one", name: "First Tent" }),
          makeTent({ entry_id: "e_two", name: "Second Tent" }),
        ],
      }),
    );
    await card.updateComplete;
    expect(ci._selectedTentIdx).toBe(0);
    expect(ci._selectedTentEntryId).toBe("e_one");

    // 3. Matching lastActive selects tent when manual selection is false
    rememberActiveGrowbox("e_two", "Second Tent");
    card.setConfig(
      makeBaseConfig({
        tent_contexts: [
          makeTent({ entry_id: "e_one", name: "First Tent" }),
          makeTent({ entry_id: "e_two", name: "Second Tent" }),
        ],
      }),
    );
    await card.updateComplete;
    expect(ci._selectedTentIdx).toBe(1);

    // 4. Deep-link unmatched tent falls through cleanly; matched config.growbox clears pending deep-link tent
    ci._pendingDeepLinkTent = { entryId: "unknown_dl" };
    card.setConfig(
      makeBaseConfig({
        tent_contexts: [makeTent({ entry_id: "e_one", name: "First Tent" })],
      }),
    );
    await card.updateComplete;
    expect(ci._pendingDeepLinkTent).toBeNull();
    expect(ci._selectedTentIdx).toBe(0);

    // 5. Saved _selectedTentEntryId re-tracks a tent when tent order changes (when manual selection blocks lastActive)
    ci._selectedTentEntryId = "e_two";
    rememberActiveGrowbox("e_one", "First Tent");
    // Simulate manual selection so lastActive is skipped and _selectedTentEntryId resolves
    card.setConfig(
      makeBaseConfig({
        tent_contexts: [
          makeTent({ entry_id: "e_one", name: "First Tent" }),
          makeTent({ entry_id: "e_two", name: "Second Tent" }),
        ],
      }),
    );
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    await waitForTabReady(card);
    const sel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    sel.value = "1";
    sel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    expect(ci._selectedTentEntryId).toBe("e_two");
    // Reverse order -> _selectedTentEntryId keeps "e_two" at index 0
    card.setConfig(
      makeBaseConfig({
        tent_contexts: [
          makeTent({ entry_id: "e_two", name: "Second Tent" }),
          makeTent({ entry_id: "e_one", name: "First Tent" }),
        ],
      }),
    );
    await card.updateComplete;
    expect(ci._selectedTentIdx).toBe(0);
    expect(ci._selectedTentEntryId).toBe("e_two");
  });

  test("_onTentSelectChange rejects invalid events/bounds, cancels in-flight AI save, closes save panel, and handles genetics/missing IDs", async () => {
    const saveDeferred = makeDeferred<unknown>();
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig({
        initial_tab: "ai_check",
        tent_contexts: [
          makeTent({ entry_id: "t1", name: "Tent 1", genetics: "autoflower" }),
          makeTent({ entry_id: undefined, name: "Tent 2", genetics: "photoperiod" }),
          makeTent({ entry_id: "t3", name: "Tent 3", genetics: undefined }),
        ],
      }),
      hass: makeHass({
        callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
          if (msg.type === "kraut_control/save_ai_check_to_journal") {
            return (await saveDeferred.promise) as T;
          }
          return {
            response: {
              analysis: "### Check\nAll good.",
              generated_at: "2026-06-15T12:00:00Z",
            },
          } as T;
        },
      }),
    });
    await waitForTabReady(card, { tab: "ai_check" });
    const ci = internals(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Non-select target, empty value, and out-of-range index are ignored safely
    ci._onTentSelectChange(new Event("change"));
    const fakeSel = document.createElement("select");
    Object.defineProperty(fakeSel, "value", { value: "   ", configurable: true });
    ci._onTentSelectChange({ target: fakeSel } as unknown as Event);
    Object.defineProperty(fakeSel, "value", { value: "99", configurable: true });
    ci._onTentSelectChange({ target: fakeSel } as unknown as Event);
    expect(ci._selectedTentIdx).toBe(0);

    // Run AI check on Tent 1, open save panel, and start in-flight journal save
    await card._runAiCheck();
    await card.updateComplete;
    const tent1 = ci._hydration.tentContexts()[0];
    ci._aiCtrl.openSavePanel(tent1);
    const savePromise = ci._aiCtrl.saveToJournal(tent1);
    const aiState1 = ci._aiCtrl.stateFor(tent1);
    expect(aiState1.saveOpen).toBe(true);
    expect(aiState1.saving).toBe(true);

    // Switching to Tent 2 (no entry_id, photoperiod) cancels save and closes save panel cleanly
    const sel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    sel.value = "1";
    sel.dispatchEvent(new Event("change"));
    await card.updateComplete;

    expect(aiState1.saving).toBe(false);
    expect(aiState1.saveOpen).toBe(false);
    expect(ci._selectedTentIdx).toBe(1);
    expect(ci._selectedTentEntryId).toBeNull();
    expect(ci._ui.genetics).toBe("photoperiod");

    // Resolve stale save promise -> ignored
    saveDeferred.resolve({
      entry_id: "late-id",
      timestamp_utc: "2026-06-15T12:05:00Z",
      run_day: 1,
      content: "Late",
    });
    await savePromise;
    expect(aiState1.savedEntry).toBeNull();

    // Switching to Tent 3 (no genetics) keeps current genetics intact
    sel.value = "2";
    sel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    expect(ci._selectedTentIdx).toBe(2);
    expect(ci._ui.genetics).toBe("photoperiod");
  });
});

describe("Field Guide tab keys, activeTab layout sync, and lazy tab-chunk generation races", () => {
  test("_tabKeys trims AI entities and filters non-record items in tent_contexts and setup_advisor", async () => {
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig({
        tent_contexts: [
          makeTent({
            entry_id: "ws_only",
            ai_task_entity: "   ",
            entities: { status: "   " },
          }),
          makeTent({
            entry_id: "bad_entities",
            ai_task_entity: "ai_task.ok",
            entities: "not-a-record" as unknown as TentContext["entities"],
          }),
        ],
        setup_advisor: [],
      }),
      hass: makeHass(),
    });
    await waitForTabReady(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    expect(root.getElementById("tab-ai_check")).toBeNull();
    expect(root.getElementById("tab-setup")).toBeNull();

    // Inject non-record entries into hydrated config arrays to verify defensive filtering in _tabKeys
    const ci = internals(card);
    const spyTents = vi
      .spyOn(ci._hydration, "tentContexts")
      .mockReturnValue([null as unknown as TentContext]);
    ci._hydration.config.setup_advisor = [
      null as unknown as SetupAdvisorReport,
      "bad" as unknown as SetupAdvisorReport,
    ];
    expect(ci._tabKeys()).toEqual(["diagnostics", "calculators", "targets", "chapters"]);
    spyTents.mockRestore();
  });

  test("updated() passes resolved activeTab (not raw unavailable _tab) to syncFieldGuideLayout and handles tab-bar scroll events", async () => {
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig({
        tent_contexts: [makeTent({ ai_task_entity: null })],
        setup_advisor: [],
      }),
      hass: makeHass(),
    });
    await waitForTabReady(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    const diagTab = mustEl<HTMLButtonElement>(
      root.getElementById("tab-diagnostics"),
      "#tab-diagnostics",
    );
    const scrollSpy = vi.fn();
    diagTab.scrollIntoView = scrollSpy;

    // Force raw _tab to unavailable "setup" -> resolved activeTab is "diagnostics", so #tab-diagnostics scrolls
    internals(card)._tab = "setup";
    await card.updateComplete;
    expect(scrollSpy).toHaveBeenCalled();

    // Dispatch scroll event on .tab-bar to exercise scroll-hint listener
    const tabBar = mustEl<HTMLElement>(root.querySelector(".tab-bar"), ".tab-bar");
    tabBar.dispatchEvent(new Event("scroll"));
  });

  test("_ensureTabModule gates detached cards, deduplicates concurrent loads, recovers cached errors, and drops stale chunk races", async () => {
    KrautControlFieldGuideCard._resetTabModuleCache();
    const realCalc = await import("../src/cards/field_guide/tabs/calculators.ts");
    const realChapters = await import("../src/cards/field_guide/tabs/chapters.ts");

    // 1. Detached card never triggers tab module loader
    const detachedLoader = vi.fn(async () => realCalc);
    KrautControlFieldGuideCard._tabLoaders = {
      ...origTabLoaders,
      calculators: detachedLoader,
    };
    const detached = new KrautControlFieldGuideCard();
    detached.setConfig(makeBaseConfig({ initial_tab: "calculators" }));
    expect(await internals(detached)._ensureTabModule("calculators")).toBeNull();
    expect(detachedLoader).not.toHaveBeenCalled();

    // 2. Concurrent in-flight deduplication + stale resolve/reject across cache reset & disconnect
    const d1 = makeDeferred<typeof realCalc>();
    const d2 = makeDeferred<typeof realCalc>();
    const d3 = makeDeferred<typeof realChapters>();
    let calcAttempt = 0;

    KrautControlFieldGuideCard._tabLoaders = {
      ...origTabLoaders,
      calculators: () => {
        calcAttempt += 1;
        return calcAttempt === 1 ? d1.promise : d2.promise;
      },
      chapters: () => d3.promise,
    };

    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig(),
      hass: makeHass(),
    });
    await waitForTabReady(card);
    const ci = internals(card);

    // Two concurrent requests share one in-flight handled promise
    const p1a = ci._ensureTabModule("calculators");
    const p1b = ci._ensureTabModule("calculators");
    expect(p1a).toBe(p1b);
    expect(calcAttempt).toBe(1);

    // Supersede in-flight load via cache reset + newer load (d2)
    KrautControlFieldGuideCard._resetTabModuleCache();
    const p2 = ci._ensureTabModule("calculators");
    expect(calcAttempt).toBe(2);

    // Newer load d2 succeeds first
    d2.resolve(realCalc);
    expect(await p2).toBe(realCalc);

    // Stale d1 rejects AFTER d2 succeeded -> must NOT write stale error or clobber cache
    d1.reject(new Error("stale chunk failure"));
    expect(await p1a).toBeNull();
    expect(ci._tabErrors.has("calculators")).toBe(false);

    // 3. Stale resolve after disconnect is dropped cleanly
    const chapPromise = ci._ensureTabModule("chapters");
    card.remove();
    d3.resolve(realChapters);
    expect(await chapPromise).toBeNull();

    // 4. Stale error entry cleared when another instance populates shared module cache
    document.body.appendChild(card);
    await settle(card);
    ci._tabErrors.set("calculators", "prior error");
    const cachedMod = await ci._ensureTabModule("calculators");
    expect(cachedMod).toBe(realCalc);
    expect(ci._tabErrors.has("calculators")).toBe(false);

    // 5. Stale resolve when superseded by a newer in-flight load while still connected
    KrautControlFieldGuideCard._resetTabModuleCache();
    const s1 = makeDeferred<typeof realChapters>();
    const s2 = makeDeferred<typeof realChapters>();
    let chapAttempt = 0;
    KrautControlFieldGuideCard._tabLoaders = {
      ...origTabLoaders,
      chapters: () => {
        chapAttempt += 1;
        return chapAttempt === 1 ? s1.promise : s2.promise;
      },
    };
    const r1 = ci._ensureTabModule("chapters");
    KrautControlFieldGuideCard._resetTabModuleCache();
    const r2 = ci._ensureTabModule("chapters");
    s1.resolve(realChapters);
    expect(await r1).toBeNull();
    s2.reject(new Error("newer error"));
    expect(await r2).toBeNull();
    expect(ci._tabErrors.get("chapters")).toBe("newer error");
  });
});

describe("Field Guide locale re-normalization, detached gating, and effective lang propagation", () => {
  test("trims hass.locale.language, gates detached fetches, re-normalizes cleared/narrowed locales, and passes loadedLang to UI", async () => {
    // 1. Detached card (pre-mount) does not fetch locale JSON on setConfig or hass language update
    const origFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      fetchedUrls.push(url);
      if (url.includes("/audit_detached_test/")) {
        return origFetch(
          url.replace("/audit_detached_test/", "/kraut_control_static/field_guide_locale/"),
          init,
        );
      }
      if (url.includes("/audit_fallback_test/es.json")) {
        return new Response(null, { status: 404, statusText: "Not Found" });
      }
      if (url.includes("/audit_fallback_test/en.json")) {
        return origFetch("/kraut_control_static/field_guide_locale/en.json", init);
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const detached = new KrautControlFieldGuideCard();
      detached.setConfig(
        makeBaseConfig({
          language: "en",
          locale_base_url: "/audit_detached_test",
        }),
      );
      // Whitespace hass.locale.language falls back to trimmed hass.language ("en" -> "de") without fetching while detached
      detached.hass = makeHass({
        locale: { language: "   " },
        language: "de-DE",
      });
      expect(internals(detached)._localeCtrl.lang).toBe("de");
      // Manual performUpdate while detached with missing locale also gates fetch
      internals(detached).performUpdate();
      expect(fetchedUrls.filter((u) => u.includes("/audit_detached_test/"))).toHaveLength(0);

      // Clearing config.language when no hass language resets _localeCtrl back to "en"
      detached.hass = null;
      detached.setConfig(
        makeBaseConfig({
          language: undefined,
          available_locales: ["en", "de"],
          locale_base_url: "/audit_detached_test",
        }),
      );
      expect(internals(detached)._localeCtrl.lang).toBe("en");

      // Narrowing available_locales to ["de"] re-normalizes even without explicit language
      detached.setConfig(
        makeBaseConfig({
          language: undefined,
          available_locales: ["de"],
          locale_base_url: "/audit_detached_test",
        }),
      );
      expect(internals(detached)._localeCtrl.lang).toBe("de");

      // Narrowing available_locales back to ["en"] overrides stale "de"
      detached.setConfig(
        makeBaseConfig({
          language: "de",
          available_locales: ["en"],
          locale_base_url: "/audit_detached_test",
        }),
      );
      expect(internals(detached)._localeCtrl.lang).toBe("en");

      // 2. When requested "es" falls back to "en", <ha-card lang> and formatters receive loadedLang ("en")
      const fbCard = await mountCard(KrautControlFieldGuideCard, {
        config: makeBaseConfig({
          language: "es",
          available_locales: ["es", "en"],
          locale_base_url: "/audit_fallback_test",
          initial_tab: "targets",
        }),
        hass: makeHass({ locale: { language: "   " }, language: "es" }),
      });
      await waitForTabReady(fbCard, { tab: "targets" });
      const fbRoot = mustEl<ShadowRoot>(fbCard.shadowRoot, "shadowRoot");
      const haCard = mustEl<HTMLElement>(fbRoot.querySelector("ha-card"), "ha-card");
      expect(internals(fbCard)._localeCtrl.lang).toBe("es");
      expect(internals(fbCard)._localeCtrl.loadedLang).toBe("en");
      expect(haCard.getAttribute("lang")).toBe("en");
      expect(internals(fbCard)._docsUrl("03-light.md")).toContain("/en/03-light.md");

      // 3. Language change while calculator is dirty skips syncLive()
      internals(fbCard)._calcCtrl.setSliderValue("ppfd", 1110);
      fbCard.setConfig(
        makeBaseConfig({
          language: "en",
          available_locales: ["en", "de"],
          locale_base_url: "/kraut_control_static/field_guide_locale",
          initial_tab: "calculators",
        }),
      );
      fbCard.hass = makeHass({ locale: { language: "de" } });
      await settle(fbCard);
      expect(internals(fbCard)._localeCtrl.lang).toBe("de");
      expect(internals(fbCard)._calcCtrl.ppfd).toBe(1110);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("handles Targets chart centering on locale load when still on targets vs switched away", async () => {
    const origFetch = globalThis.fetch;
    const localeDeferred = makeDeferred<Response>();
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/audit_targets_center/")) {
        return localeDeferred.promise;
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const card = await mountCard(KrautControlFieldGuideCard, {
        config: makeBaseConfig({
          language: "en",
          locale_base_url: "/audit_targets_center",
          initial_tab: "targets",
        }),
        hass: makeHass(),
        settle: false,
      });
      await card.updateComplete;

      // Switch tab away after onLoaded schedules updateComplete, before updateComplete resolves
      const enPayload = JSON.stringify(loadFieldGuideLocale("en"));
      const origReqUpdate = card.requestUpdate.bind(card);
      let switchedOnLoad = false;
      const reqSpy = vi
        .spyOn(card, "requestUpdate")
        .mockImplementation((...args: Parameters<typeof card.requestUpdate>) => {
          origReqUpdate(...args);
          if (!switchedOnLoad && internals(card)._localeCtrl.loadedLang === "en") {
            switchedOnLoad = true;
            queueMicrotask(() => {
              internals(card)._tab = "diagnostics";
            });
          }
        });
      localeDeferred.resolve(
        new Response(enPayload, {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      await settle(card);
      reqSpy.mockRestore();
      expect(switchedOnLoad).toBe(true);
      expect(internals(card)._tab).toBe("diagnostics");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe("Field Guide URL validation, focus safety, highlight timers, and malformed locale resilience", () => {
  test("_docsUrl and _recipesUrl validate file paths, docs_lang, query/hash base URLs, and schemes", async () => {
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig({
        docs_base_url: "  https://docs.example.org/guide///  ",
        hardware_recipes_url: "  https://docs.example.org/recipes.md  ",
      }),
      hass: makeHass(),
    });
    await waitForTabReady(card);
    const ci = internals(card);

    expect(ci._docsUrl("04-climate.md#vpd")).toBe(
      "https://docs.example.org/guide/en/04-climate.md#vpd",
    );
    expect(ci._recipesUrl()).toBe("https://docs.example.org/recipes.md");

    // Reject unsafe doc files fail-closed
    for (const badFile of [
      "",
      "   ",
      "../secret.md",
      "a/../b.md",
      "/etc/passwd",
      "//evil.com/x.md",
      "04-climate.md?x=1",
      "04%2e%2e/x.md",
      "04\\climate.md",
      "has space.md",
    ]) {
      expect(ci._docsUrl(badFile)).toBe("");
    }

    // Reject docs_base_url containing query/hash or invalid scheme -> GitHub default
    card.setConfig(
      makeBaseConfig({
        docs_base_url: "https://docs.example.org/guide?injected=1",
        hardware_recipes_url: "javascript:alert(1)",
      }),
    );
    expect(ci._docsUrl("01-basics.md")).toBe(
      "https://github.com/manndreas/kraut-control/blob/main/docs/guide/en/01-basics.md",
    );
    expect(ci._recipesUrl()).toBe(
      "https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",
    );

    // Malicious docs_lang in locale payload falls back to effectiveLang()
    const origData = ci._localeCtrl.data.bind(ci._localeCtrl);
    const locSpy = vi.spyOn(ci._localeCtrl, "data").mockImplementation(() => {
      const base = origData();
      return base ? { ...base, docs_lang: "../evil?x=1" } : base;
    });
    expect(ci._docsUrl("01-basics.md")).toContain("/en/01-basics.md");
    locSpy.mockRestore();
  });

  test("_focusId handles special-character IDs via getElementById, ignores blank IDs, and tolerates disconnect or rejected updateComplete", async () => {
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig(),
      hass: makeHass(),
    });
    await waitForTabReady(card);
    const ci = internals(card);
    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    // Empty/whitespace ID is a safe no-op
    ci._focusId("   ");

    // Special CSS selector characters in ID work without throwing SyntaxError
    const specialId = '123:weird.id[name="x"]';
    const specialBtn = document.createElement("button");
    specialBtn.id = specialId;
    const focusSpy = vi.fn();
    specialBtn.focus = focusSpy;
    root.appendChild(specialBtn);
    ci._focusId(specialId);
    await settle(card);
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // Missing element ID is a safe no-op
    ci._focusElementById("does-not-exist");

    // Disconnect before updateComplete resolves skips callback
    const afterSpy = vi.fn();
    card.requestUpdate();
    ci._afterConnectedUpdate(afterSpy);
    card.remove();
    await settle();
    expect(afterSpy).not.toHaveBeenCalled();

    // Rejected updateComplete is swallowed cleanly without unhandled rejection
    document.body.appendChild(card);
    const origDesc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(card), "updateComplete");
    Object.defineProperty(card, "updateComplete", {
      configurable: true,
      get: () => Promise.reject(new Error("simulated update rejection")),
    });
    ci._afterConnectedUpdate(afterSpy);
    await settle();
    if (origDesc) {
      Object.defineProperty(card, "updateComplete", origDesc);
    } else {
      Reflect.deleteProperty(card, "updateComplete");
    }
    expect(afterSpy).not.toHaveBeenCalled();
  });

  test("recommendation highlight clears after 1800ms when connected, skips update if disconnected, and cleans up on re-highlight", async () => {
    vi.useFakeTimers();
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig(),
      hass: makeHass(),
      settle: false,
    });
    const ci = internals(card);

    ci._highlightRecommendation("rec-first");
    expect(ci._ui.highlightedRecId).toBe("rec-first");
    // Re-highlighting replaces the active timer cleanly
    ci._highlightRecommendation("rec-second");
    expect(ci._ui.highlightedRecId).toBe("rec-second");
    vi.advanceTimersByTime(1800);
    expect(ci._ui.highlightedRecId).toBeNull();

    // If invoked on a detached card, timer callback respects !isConnected
    card.remove();
    ci._highlightRecommendation("rec-detached");
    expect(ci._ui.highlightedRecId).toBe("rec-detached");
    vi.advanceTimersByTime(1800);
    expect(ci._ui.highlightedRecId).toBe("rec-detached");
  });

  test("guards _openHandbookChapter blank chapter, _onTabKeydown invalid targets, and _askAiAboutSymptom error/tab-switch races", async () => {
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig(),
      hass: makeHass(),
    });
    await waitForTabReady(card);
    const ci = internals(card);

    // Blank chapter number sets _pendingChapterNum to null
    ci._openHandbookChapter("   ");
    expect(ci._pendingChapterNum).toBeNull();
    expect(ci._tab).toBe("chapters");

    // Invalid keydown targets (null currentTarget or invalid data-tab) are ignored safely
    ci._onTabKeydown(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    const badBtn = document.createElement("button");
    badBtn.setAttribute("data-tab", "not_a_tab");
    const badEv = new KeyboardEvent("keydown", { key: "ArrowRight" });
    Object.defineProperty(badEv, "currentTarget", { value: badBtn });
    ci._onTabKeydown(badEv);
    expect(ci._tab).toBe("chapters");

    // _askAiAboutSymptom returns early when no active tent or locale
    const sampleSymptom: TriageSymptom = {
      id: "n_def",
      label: "Yellowing",
      cause: "N deficiency",
      tag: "nutrient",
      why: "mobile",
      check: [],
      action: "feed",
      chapter: "06",
    };
    window.sessionStorage.clear();
    const emptyCard = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig({ tent_contexts: [] }),
      hass: makeHass(),
    });
    await waitForTabReady(emptyCard);
    internals(emptyCard)._askAiAboutSymptom(sampleSymptom);
    expect(internals(emptyCard)._tab).toBe("diagnostics");

    // _askAiAboutSymptom does not focus when ai_check chunk fails or user switches tabs before resolution
    KrautControlFieldGuideCard._resetTabModuleCache();
    const failDeferred = makeDeferred<typeof import("../src/cards/field_guide/tabs/ai_check.ts")>();
    KrautControlFieldGuideCard._tabLoaders = {
      ...origTabLoaders,
      ai_check: () => failDeferred.promise,
    };
    ci._askAiAboutSymptom(sampleSymptom);
    failDeferred.reject(new Error("ai chunk failed"));
    await settle(card);
    expect(ci._tab).toBe("ai_check");

    // Switch away after ai_check resolves before updateComplete fires
    KrautControlFieldGuideCard._resetTabModuleCache();
    ci._tabErrors.clear();
    const realAi = await import("../src/cards/field_guide/tabs/ai_check.ts");
    const okDeferred = makeDeferred<typeof realAi>();
    KrautControlFieldGuideCard._tabLoaders = {
      ...origTabLoaders,
      ai_check: () => okDeferred.promise,
    };
    ci._askAiAboutSymptom(sampleSymptom);
    okDeferred.resolve(realAi);
    await Promise.resolve();
    ci._tab = "targets";
    await settle(card);
    expect(ci._tab).toBe("targets");
  });

  test("willUpdate tolerates malformed triage_zones, empty symptoms, and unmatched pendingSymptomId", async () => {
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig(),
      hass: makeHass(),
    });
    await waitForTabReady(card);
    const ci = internals(card);
    const baseLocale = loadFieldGuideLocale("en");

    // 1. Non-array triage_zones
    const dataSpy = vi.spyOn(ci._localeCtrl, "data").mockReturnValue({
      ...baseLocale,
      triage_zones: null as unknown as FieldGuideLocale["triage_zones"],
    });
    card.requestUpdate();
    await card.updateComplete;

    // 2. Zone with non-array symptoms & unmatched _pendingSymptomId
    dataSpy.mockReturnValue({
      ...baseLocale,
      triage_zones: [
        {
          id: "empty_zone",
          label: "Empty",
          symptoms: null as unknown as FieldGuideLocale["triage_zones"][number]["symptoms"],
        },
      ],
    });
    ci._pendingSymptomId = "does_not_exist";
    ci._ui = { ...ci._ui, zoneId: "missing_zone", symptomId: "keep_sym" };
    card.requestUpdate();
    await card.updateComplete;
    expect(ci._pendingSymptomId).toBeNull();
    expect(ci._ui.zoneId).toBe("empty_zone");
    expect(ci._ui.symptomId).toBe("keep_sym");

    dataSpy.mockRestore();
  });

  test("applies deep-link with explicit handbookMode without chapterNum", async () => {
    requestFieldGuideDeepLink({
      tab: "chapters",
      handbookMode: "glossary",
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig(),
      hass: makeHass(),
    });
    await waitForTabReady(card, { tab: "chapters" });
    expect(internals(card)._ui.handbookMode).toBe("glossary");
    expect(internals(card)._pendingChapterNum).toBeNull();
  });

  test("setup recommendations reset covers target fallbacks, German toast, guards, and stale/disconnect races", async () => {
    const wsPayloads: Record<string, unknown>[] = [];
    let nextResolver: Deferred<unknown> | null = null;
    const hass = makeHass({
      language: "de",
      locale: { language: "de" },
      user: { is_admin: true },
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        wsPayloads.push(msg);
        if (msg.type === "kraut_control/reset_setup_recommendations" && nextResolver) {
          const d = nextResolver;
          nextResolver = null;
          return (await d.promise) as T;
        }
        return {} as T;
      },
    });
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: makeBaseConfig({
        language: "de",
        initial_tab: "setup",
        setup_advisor: [{ entry_id: "tent_1", growbox: "Tent Alpha", observed_hours: 48 }],
      }),
      hass,
    });
    await waitForTabReady(card, { tab: "setup" });
    const ci = internals(card);

    // 1. statusEntityId fallback when entryId is blank (plus German toast branch)
    await ci._confirmSetupReset({ statusEntityId: "sensor.tent_alpha_status" });
    expect(wsPayloads.find((p) => p.type === "kraut_control/reset_setup_recommendations")).toEqual({
      type: "kraut_control/reset_setup_recommendations",
      language: "de",
      entity_id: "sensor.tent_alpha_status",
    });

    // 2. growbox fallback when entryId & statusEntityId are blank
    wsPayloads.length = 0;
    await ci._confirmSetupReset({ growbox: "Tent Alpha" });
    expect(wsPayloads.find((p) => p.type === "kraut_control/reset_setup_recommendations")).toEqual({
      type: "kraut_control/reset_setup_recommendations",
      language: "de",
      growbox: "Tent Alpha",
    });

    // 3. Empty target sends neither entry_id nor entity_id nor growbox
    wsPayloads.length = 0;
    await ci._confirmSetupReset({});
    expect(wsPayloads.find((p) => p.type === "kraut_control/reset_setup_recommendations")).toEqual({
      type: "kraut_control/reset_setup_recommendations",
      language: "de",
    });

    // 4. _requestSetupReset with empty triggerId & _selectTab clearing confirmation/error state
    ci._setupResetError = "old err";
    ci._requestSetupReset("rep-0", "");
    expect(ci._setupResetConfirm.pending).toBe("rep-0");
    expect(ci._setupResetError).toBeNull();
    ci._setupResetError = "transient";
    ci._selectTab("diagnostics");
    expect(ci._setupResetConfirm.pending).toBeNull();
    expect(ci._setupResetError).toBeNull();

    // 5. Busy guard blocks duplicate requests and confirms
    const okDeferred = makeDeferred<unknown>();
    nextResolver = okDeferred;
    const pendingConfirm = ci._confirmSetupReset({ entryId: "tent_1" });
    expect(ci._setupResetBusy).toBe(true);
    ci._requestSetupReset("rep-1", "btn-1");
    expect(ci._setupResetConfirm.pending).toBeNull();
    await ci._confirmSetupReset({ entryId: "tent_1" });
    // Advance seq to simulate stale response while connected
    ci._setupResetSeq += 1;
    okDeferred.resolve({});
    await pendingConfirm;
    ci._setupResetBusy = false;

    // 6. Stale rejection is swallowed without setting error
    const errDeferred = makeDeferred<unknown>();
    nextResolver = errDeferred;
    const failingConfirm = ci._confirmSetupReset({ entryId: "tent_1" });
    ci._setupResetSeq += 1;
    errDeferred.reject(new Error("late failure"));
    await failingConfirm;
    expect(ci._setupResetError).toBeNull();
    ci._setupResetBusy = false;

    // 7. Non-admin guard blocks both request & confirm
    card.hass = makeHass({ user: { is_admin: false } });
    ci._requestSetupReset("rep-2", "btn-2");
    expect(ci._setupResetConfirm.pending).toBeNull();
    await ci._confirmSetupReset({ entryId: "tent_1" });
    expect(ci._setupResetBusy).toBe(false);
  });
});
