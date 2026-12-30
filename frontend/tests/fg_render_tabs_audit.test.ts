/**
 * Exhaustive unit tests for Field Guide `render_tabs.ts` covering shell templates,
 * constructable & fallback style adoption, LTR/RTL phase chart centering, layout sync
 * and safe chapter deep-links, calculator live-value parity, focus restoration, and
 * per-tab dispatch across all six Field Guide tabs.
 */

import { type CSSResult, css, html, nothing, render } from "lit";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { FieldGuideAiController } from "../src/cards/field_guide/ai_controller.ts";
import type { FieldGuideCalcController } from "../src/cards/field_guide/calc_controller.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import type { FieldGuideHydrationController } from "../src/cards/field_guide/hydration_controller.ts";
import {
  type ActiveTabPanelArgs,
  adoptTabStyle,
  centerActivePhaseChart,
  DEFAULT_FIELD_GUIDE_UI_STATE,
  type FieldGuideTabModuleMap,
  PRE_LOCALE_TEXT,
  renderActiveTabPanel,
  renderFieldGuideHeader,
  renderFieldGuideTabBar,
  renderPreLocaleCard,
  syncFieldGuideLayout,
} from "../src/cards/field_guide/render_tabs.ts";
import type { ScrollStripController } from "../src/cards/field_guide/scroll_strip_controller.ts";
import type { AiCheckTabActions, AiCheckTabArgs } from "../src/cards/field_guide/tabs/ai_check.ts";
import type { CalculatorsTabArgs } from "../src/cards/field_guide/tabs/calculators.ts";
import type { ChaptersTabArgs } from "../src/cards/field_guide/tabs/chapters.ts";
import type { DiagnosticsTabArgs } from "../src/cards/field_guide/tabs/diagnostics.ts";
import type { SetupTabArgs } from "../src/cards/field_guide/tabs/setup.ts";
import type { TargetsTabArgs } from "../src/cards/field_guide/tabs/targets.ts";
import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  LiveTentReading,
  TriageSymptom,
} from "../src/cards/field_guide/types.ts";
import { consumeJournalHandoff, consumeSettingsHandoff } from "../src/shared/nav_handoff.ts";
import type {
  FieldGuideConfig,
  FieldGuideTabKey,
  HomeAssistant,
  PhaseReference,
  SubstrateReference,
  TentContext,
} from "../src/types.ts";

import { KrautControlFieldGuideCard, waitForTabReady } from "./_field_guide_test_helpers.ts";
import { mountCard, settle } from "./dom_helper.ts";

const ALL_TAB_KEYS: readonly FieldGuideTabKey[] = [
  "diagnostics",
  "ai_check",
  "calculators",
  "targets",
  "setup",
  "chapters",
];

const cleanups: Array<() => void> = [];

function registerCleanup(fn: () => void): void {
  cleanups.push(fn);
}

function renderToDiv(tpl: unknown): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(tpl, host);
  registerCleanup(() => host.remove());
  return host;
}

function createShadowHost(): { host: HTMLDivElement; root: ShadowRoot } {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  registerCleanup(() => host.remove());
  return { host, root };
}

function mockRect(el: Element, rect: { left: number; width: number }): void {
  el.getBoundingClientRect = () =>
    ({
      left: rect.left,
      right: rect.left + rect.width,
      width: rect.width,
      top: 0,
      bottom: 40,
      height: 40,
      x: rect.left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

function stubReducedMotion(reduced: boolean): void {
  const orig = window.matchMedia;
  window.matchMedia = vi.fn().mockReturnValue({
    matches: reduced,
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }) as unknown as typeof window.matchMedia;
  registerCleanup(() => {
    window.matchMedia = orig;
  });
}

function makeSymptom(id: string, label = `Symptom ${id}`): TriageSymptom {
  return {
    id,
    label,
    cause: `Cause ${id}`,
    tag: "Nutrient",
    why: "Why text",
    check: ["Check pH"],
    action: "Adjust feed",
    chapter: "04-climate.md",
  };
}

function makeLocale(overrides: Partial<FieldGuideLocale> = {}): FieldGuideLocale {
  return {
    docs_lang: "en",
    decimal_sep: ".",
    number_locale: "en-US",
    ui: {
      title: "Kraut Field Guide",
      tent_selector_label: "Select growbox",
      tabs: {
        diagnostics: "Diagnostics",
        ai_check: "AI Check",
        calculators: "Calculators",
        targets: "Targets",
        setup: "My Setup",
        chapters: "Handbook",
      },
    } as FieldGuideUiStrings,
    triage_zones: [
      {
        id: "lower",
        label: "Lower leaves",
        symptoms: [makeSymptom("n_def"), makeSymptom("mg_def")],
      },
      { id: "buds", label: "Buds", symptoms: [makeSymptom("botrytis")] },
    ],
    chapters: [],
    glossary: [],
    ...overrides,
  };
}

function makeLive(overrides: Partial<LiveTentReading> = {}): LiveTentReading {
  return {
    temp: null,
    rh: null,
    vpd: null,
    dpSpread: null,
    condRisk: null,
    dli: null,
    ppfd: null,
    dryingEq: null,
    roomTemp: null,
    roomRh: null,
    isLightsOn: true,
    statusState: null,
    leafOffset: Number.NaN,
    hoursOn: null,
    zones: [],
    jars: [],
    ...overrides,
  };
}

function makeStripStub() {
  return {
    syncObserver: vi.fn(),
    updateHints: vi.fn(),
    scrollBy: vi.fn(),
    scrollElementIntoView: vi.fn(),
  } as unknown as ScrollStripController & {
    syncObserver: ReturnType<typeof vi.fn>;
    updateHints: ReturnType<typeof vi.fn>;
    scrollBy: ReturnType<typeof vi.fn>;
    scrollElementIntoView: ReturnType<typeof vi.fn>;
  };
}

function makeHydrationStub(
  opts: {
    config?: FieldGuideConfig;
    hass?: HomeAssistant | null;
    contexts?: readonly TentContext[];
    phases?: readonly PhaseReference[];
    substrates?: readonly SubstrateReference[];
    livePhaseByEntry?: Readonly<Record<string, string>>;
  } = {},
): FieldGuideHydrationController {
  const contexts = opts.contexts ?? opts.config?.tent_contexts ?? [];
  const phases = opts.phases ?? FALLBACK_PHASES;
  const substrates = opts.substrates ?? FALLBACK_SUBSTRATES;
  const livePhaseByEntry = opts.livePhaseByEntry ?? {};
  return {
    config: opts.config ?? {},
    rawConfig: opts.config ?? {},
    hass: opts.hass === undefined ? { states: {}, callWS: async () => ({}) as never } : opts.hass,
    liveTick: 0,
    disconnected: false,
    isHydrating: false,
    tentContexts: () => contexts,
    withLivePhase: (ctx: TentContext) => {
      const override = ctx.entry_id ? livePhaseByEntry[ctx.entry_id] : undefined;
      return override !== undefined ? { ...ctx, phase: override } : ctx;
    },
    phases: () => phases,
    substrates: () => substrates,
  } as unknown as FieldGuideHydrationController;
}

interface MockTabCaptures {
  diagnostics: DiagnosticsTabArgs[];
  ai_check: AiCheckTabArgs[];
  calculators: CalculatorsTabArgs[];
  targets: TargetsTabArgs[];
  setup: SetupTabArgs[];
  chapters: ChaptersTabArgs[];
}

function makeMockTabModules(): {
  modules: FieldGuideTabModuleMap;
  captures: MockTabCaptures;
} {
  const captures: MockTabCaptures = {
    diagnostics: [],
    ai_check: [],
    calculators: [],
    targets: [],
    setup: [],
    chapters: [],
  };
  const modules: FieldGuideTabModuleMap = {
    diagnostics: {
      renderDiagnosticsTab: (a) => {
        captures.diagnostics.push(a);
        return html`<div data-mock-tab="diagnostics"></div>`;
      },
    },
    ai_check: {
      renderAiCheckTab: (a) => {
        captures.ai_check.push(a);
        return html`<div data-mock-tab="ai_check"></div>`;
      },
    },
    calculators: {
      renderCalculatorsTab: (a) => {
        captures.calculators.push(a);
        return html`<div data-mock-tab="calculators"></div>`;
      },
    },
    targets: {
      renderTargetsTab: (a) => {
        captures.targets.push(a);
        return html`<div data-mock-tab="targets"></div>`;
      },
    },
    setup: {
      renderSetupTab: (a) => {
        captures.setup.push(a);
        return html`<div data-mock-tab="setup"></div>`;
      },
    },
    chapters: {
      renderChaptersTab: (a) => {
        captures.chapters.push(a);
        return html`<div data-mock-tab="chapters"></div>`;
      },
    },
  };
  return { modules, captures };
}

function makePanelArgs(overrides: Partial<ActiveTabPanelArgs> = {}): {
  args: ActiveTabPanelArgs;
  captures: MockTabCaptures;
  spies: {
    patchUi: ReturnType<typeof vi.fn>;
    focusId: ReturnType<typeof vi.fn>;
    focusSelectors: ReturnType<typeof vi.fn>;
    askAiAboutSymptom: ReturnType<typeof vi.fn>;
    runAiCheck: ReturnType<typeof vi.fn>;
    openHandbookChapter: ReturnType<typeof vi.fn>;
    highlightRecommendation: ReturnType<typeof vi.fn>;
    onRetry: ReturnType<typeof vi.fn>;
    symStrip: ReturnType<typeof makeStripStub>;
    catStrip: ReturnType<typeof makeStripStub>;
  };
} {
  const { modules, captures } = makeMockTabModules();
  const symStrip = makeStripStub();
  const catStrip = makeStripStub();
  const spies = {
    patchUi: vi.fn(),
    focusId: vi.fn(),
    focusSelectors: vi.fn(),
    askAiAboutSymptom: vi.fn(),
    runAiCheck: vi.fn(),
    openHandbookChapter: vi.fn(),
    highlightRecommendation: vi.fn(),
    onRetry: vi.fn(),
    symStrip,
    catStrip,
  };
  const args: ActiveTabPanelArgs = {
    activeTab: "diagnostics",
    tabError: undefined,
    getTabModule: <K extends FieldGuideTabKey>(tab: K) => modules[tab],
    ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE },
    eventTarget: document.createElement("div"),
    shadowRoot: null,
    hydration: makeHydrationStub(),
    aiCtrl: {} as FieldGuideAiController,
    calcCtrl: {} as FieldGuideCalcController,
    symStrip,
    catStrip,
    loc: makeLocale(),
    lang: "en",
    activeCtx: null,
    live: null,
    pre: PRE_LOCALE_TEXT.en,
    patchUi: spies.patchUi,
    docsUrl: (file) => `https://example.test/docs/${file}`,
    recipesUrl: () => "https://example.test/recipes.md",
    focusId: spies.focusId,
    focusSelectors: spies.focusSelectors,
    askAiAboutSymptom: spies.askAiAboutSymptom,
    runAiCheck: spies.runAiCheck,
    openHandbookChapter: spies.openHandbookChapter,
    highlightRecommendation: spies.highlightRecommendation,
    onRetry: spies.onRetry,
    ...overrides,
  };
  return { args, captures, spies };
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("dir");
  document.documentElement.style.direction = "";
  window.sessionStorage.clear();
});

describe("shell templates and constants", () => {
  test("DEFAULT_FIELD_GUIDE_UI_STATE is frozen with expected defaults", () => {
    expect(Object.isFrozen(DEFAULT_FIELD_GUIDE_UI_STATE)).toBe(true);
    expect(DEFAULT_FIELD_GUIDE_UI_STATE.zoneId).toBe("lower");
    expect(DEFAULT_FIELD_GUIDE_UI_STATE.symptomId).toBe("n_def");
    expect(DEFAULT_FIELD_GUIDE_UI_STATE.genetics).toBe("photoperiod");
    expect(DEFAULT_FIELD_GUIDE_UI_STATE.phaseChartMetric).toBe("vpd");
    expect(DEFAULT_FIELD_GUIDE_UI_STATE.handbookMode).toBe("chapters");
  });

  test("renderPreLocaleCard renders loading skeleton on null or blank error and retry alert on error", () => {
    const onRetry = vi.fn();
    const loadingHost = renderToDiv(renderPreLocaleCard("de", PRE_LOCALE_TEXT.de, null, onRetry));
    const skel = loadingHost.querySelector(".fg-skeleton");
    expect(skel?.getAttribute("role")).toBe("status");
    expect(skel?.getAttribute("aria-busy")).toBe("true");
    expect(skel?.getAttribute("aria-label")).toBe(PRE_LOCALE_TEXT.de.loading);

    const blankErrHost = renderToDiv(renderPreLocaleCard("en", PRE_LOCALE_TEXT.en, "   ", onRetry));
    expect(blankErrHost.querySelector(".fg-skeleton")).not.toBeNull();
    expect(blankErrHost.querySelector('[role="alert"]')).toBeNull();

    const errHost = renderToDiv(
      renderPreLocaleCard("de", PRE_LOCALE_TEXT.de, "  HTTP 503  ", onRetry),
    );
    const alert = errHost.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(`${PRE_LOCALE_TEXT.de.loadError}: HTTP 503`);
    errHost.querySelector<HTMLButtonElement>(".kc-retry-btn")?.click();
    expect(onRetry).toHaveBeenCalledWith("de");
  });

  test("renderFieldGuideHeader hides selector for <2 tents and clamps out-of-range selectedTentIdx", () => {
    const onChange = vi.fn();
    const singleHost = renderToDiv(
      renderFieldGuideHeader(
        "Field Guide",
        "Select tent",
        [{ entry_id: "e1", name: "Only Tent" }],
        0,
        onChange,
      ),
    );
    expect(singleHost.querySelector("h2.kc-card-title")?.textContent?.trim()).toBe("Field Guide");
    expect(
      singleHost.querySelector('.kc-icon-badge.is-ok ha-icon[icon="mdi:book-open-variant"]'),
    ).not.toBeNull();
    expect(singleHost.querySelector("#sel-tent")).toBeNull();

    const tents: TentContext[] = [
      { entry_id: "e1", name: "Tent A" },
      { entry_id: "e2", name: "Tent B" },
    ];
    const validHost = renderToDiv(
      renderFieldGuideHeader("Field Guide", "Select tent", tents, 1, onChange),
    );
    const sel = validHost.querySelector<HTMLSelectElement>("#sel-tent");
    expect(sel?.value).toBe("1");
    expect(sel?.getAttribute("aria-label")).toBe("Select tent");
    sel?.dispatchEvent(new Event("change"));
    expect(onChange).toHaveBeenCalledTimes(1);

    for (const badIdx of [-1, 5, Number.NaN, 1.5]) {
      const clampedHost = renderToDiv(
        renderFieldGuideHeader("Field Guide", "Select tent", tents, badIdx, onChange),
      );
      expect(clampedHost.querySelector<HTMLSelectElement>("#sel-tent")?.value).toBe("0");
    }
  });

  test("renderFieldGuideTabBar renders clean classes, ARIA wiring, and scroll/select/keydown callbacks", () => {
    const onScrollBy = vi.fn();
    const onScroll = vi.fn();
    const onSelectTab = vi.fn();
    const onKeydown = vi.fn();
    const loc = makeLocale();
    const host = renderToDiv(
      renderFieldGuideTabBar({
        title: loc.ui.title,
        tabLabels: loc.ui.tabs,
        tabKeys: ALL_TAB_KEYS,
        activeTab: "targets",
        pre: PRE_LOCALE_TEXT.en,
        onScrollBy,
        onScroll,
        onSelectTab,
        onKeydown,
      }),
    );

    const activeBtn = host.querySelector<HTMLButtonElement>("#tab-targets");
    expect(activeBtn?.getAttribute("class")).toBe("tab-btn active");
    expect(activeBtn?.getAttribute("aria-selected")).toBe("true");
    expect(activeBtn?.getAttribute("aria-controls")).toBe("panel-targets");
    expect(activeBtn?.getAttribute("tabindex")).toBe("0");

    const inactiveBtn = host.querySelector<HTMLButtonElement>("#tab-diagnostics");
    expect(inactiveBtn?.getAttribute("class")).toBe("tab-btn");
    expect(inactiveBtn?.getAttribute("aria-selected")).toBe("false");
    expect(inactiveBtn?.hasAttribute("aria-controls")).toBe(false);
    expect(inactiveBtn?.getAttribute("tabindex")).toBe("-1");

    host.querySelector<HTMLButtonElement>(".fg-tab-scroll-left")?.click();
    host.querySelector<HTMLButtonElement>(".fg-tab-scroll-right")?.click();
    expect(onScrollBy).toHaveBeenNthCalledWith(1, -1);
    expect(onScrollBy).toHaveBeenNthCalledWith(2, 1);

    host.querySelector(".tab-bar")?.dispatchEvent(new Event("scroll"));
    expect(onScroll).toHaveBeenCalledTimes(1);

    inactiveBtn?.click();
    expect(onSelectTab).toHaveBeenCalledWith("diagnostics");

    activeBtn?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(onKeydown).toHaveBeenCalledTimes(1);
  });
});

describe("adoptTabStyle", () => {
  test("adopts constructable stylesheets, deduplicates, and replaces stale sheets cleanly", () => {
    const { root } = createShadowHost();
    const adoptedMap = new Map<FieldGuideTabKey, CSSResult>();
    const s1 = css`.a { color: red; }`;
    const s2 = css`.b { color: blue; }`;
    const s3 = css`.c { color: green; }`;

    // Null root / undefined styles are safe no-ops.
    adoptTabStyle(null, adoptedMap, "targets", s1);
    adoptTabStyle(root, adoptedMap, "targets", undefined);
    expect(adoptedMap.size).toBe(0);

    // Prepare mock constructable sheets and adoptedStyleSheets array.
    const sheet1 = {} as CSSStyleSheet;
    const sheet2 = {} as CSSStyleSheet;
    const sheet3 = {} as CSSStyleSheet;
    const fake1 = { cssText: s1.cssText, styleSheet: sheet1 } as unknown as CSSResult;
    const fake2 = { cssText: s2.cssText, styleSheet: sheet2 } as unknown as CSSResult;
    const fake3 = { cssText: s3.cssText, styleSheet: sheet3 } as unknown as CSSResult;
    let currentSheets: CSSStyleSheet[] = [];
    Object.defineProperty(root, "adoptedStyleSheets", {
      get: () => currentSheets,
      set: (val: CSSStyleSheet[]) => {
        currentSheets = val;
      },
      configurable: true,
    });

    adoptTabStyle(root, adoptedMap, "targets", fake1);
    expect(currentSheets).toEqual([sheet1]);
    expect(adoptedMap.get("targets")).toBe(fake1);

    // Repeating same style object is a no-op.
    adoptTabStyle(root, adoptedMap, "targets", fake1);
    expect(currentSheets).toEqual([sheet1]);

    // Replacing with a new CSSResult removes prevSheet and appends the new sheet.
    adoptTabStyle(root, adoptedMap, "targets", fake2);
    expect(currentSheets).toEqual([sheet2]);

    // When target sheet is already present in adoptedStyleSheets while prevSheet differs,
    // prevSheet is still stripped without duplicating target sheet.
    currentSheets = [sheet2, sheet3];
    adoptTabStyle(root, adoptedMap, "targets", fake3);
    expect(currentSheets).toEqual([sheet3]);

    // Adopting a distinct CSSResult wrapper sharing the same already-adopted sheet is idempotent.
    const fake3Dup = { cssText: s3.cssText, styleSheet: sheet3 } as unknown as CSSResult;
    adoptTabStyle(root, adoptedMap, "targets", fake3Dup);
    expect(currentSheets).toEqual([sheet3]);
  });

  test("falls back to dataset-matched <style> element with optional CSP nonce and ownerDocument fallback", () => {
    const { root } = createShadowHost();
    const adoptedMap = new Map<FieldGuideTabKey, CSSResult>();
    const existingOther = document.createElement("style");
    existingOther.dataset.fgTabStyle = "setup";
    existingOther.textContent = ".other {}";
    root.appendChild(existingOther);

    const g = globalThis as { litNonce?: unknown };
    const origNonce = g.litNonce;
    registerCleanup(() => {
      if (origNonce === undefined) {
        delete g.litNonce;
      } else {
        g.litNonce = origNonce;
      }
    });

    g.litNonce = "  csp-nonce-123  ";
    const fakeNoSheet1 = {
      cssText: ".x { color: red; }",
      styleSheet: undefined,
    } as unknown as CSSResult;
    adoptTabStyle(root, adoptedMap, "targets", fakeNoSheet1);

    const styleEls = root.querySelectorAll<HTMLStyleElement>("style[data-fg-tab-style]");
    expect(styleEls).toHaveLength(2);
    const targetStyle = Array.from(styleEls).find((el) => el.dataset.fgTabStyle === "targets");
    expect(targetStyle?.getAttribute("nonce")).toBe("csp-nonce-123");
    expect(targetStyle?.textContent).toBe(".x { color: red; }");

    // Updating the same tab reuses the existing <style> element instead of creating another.
    const fakeNoSheet2 = {
      cssText: ".x { color: blue; }",
      styleSheet: undefined,
    } as unknown as CSSResult;
    adoptTabStyle(root, adoptedMap, "targets", fakeNoSheet2);
    expect(root.querySelectorAll('style[data-fg-tab-style="targets"]')).toHaveLength(1);
    expect(targetStyle?.textContent).toBe(".x { color: blue; }");

    // Blank/non-string nonce omits the attribute, and missing ownerDocument falls back to global document.
    g.litNonce = "   ";
    const appended: Node[] = [];
    const mockRoot = {
      adoptedStyleSheets: undefined,
      ownerDocument: undefined,
      querySelectorAll: () => [],
      appendChild: (node: Node) => {
        appended.push(node);
        return node;
      },
    } as unknown as ShadowRoot;
    const mockMap = new Map<FieldGuideTabKey, CSSResult>();
    adoptTabStyle(mockRoot, mockMap, "chapters", fakeNoSheet1);
    expect(appended).toHaveLength(1);
    expect((appended[0] as HTMLStyleElement).hasAttribute("nonce")).toBe(false);
    expect((appended[0] as HTMLStyleElement).dataset.fgTabStyle).toBe("chapters");
  });
});

describe("centerActivePhaseChart (LTR & RTL)", () => {
  function setupChartScroller(
    opts: {
      clientWidth?: number;
      scrollWidth?: number;
      scrollLeft?: number;
      scrollerRect?: { left: number; width: number };
      selectedRect?: { left: number; width: number } | null;
      activeRect?: { left: number; width: number } | null;
    } = {},
  ) {
    const { host, root } = createShadowHost();
    const scroller = document.createElement("div");
    scroller.className = "targets-chart-scroll";
    root.appendChild(scroller);

    Object.defineProperty(scroller, "clientWidth", {
      value: opts.clientWidth ?? 300,
      configurable: true,
    });
    Object.defineProperty(scroller, "scrollWidth", {
      value: opts.scrollWidth ?? 640,
      configurable: true,
    });
    Object.defineProperty(scroller, "scrollLeft", {
      value: opts.scrollLeft ?? 0,
      writable: true,
      configurable: true,
    });
    mockRect(scroller, opts.scrollerRect ?? { left: 10, width: 300 });

    if (opts.activeRect !== null) {
      const activeCol = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      activeCol.setAttribute("data-active-phase-col", "true");
      mockRect(activeCol, opts.activeRect ?? { left: 400, width: 80 });
      scroller.appendChild(activeCol);
    }
    if (opts.selectedRect) {
      const selectedCol = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      selectedCol.setAttribute("data-selected-phase-col", "true");
      mockRect(selectedCol, opts.selectedRect);
      scroller.appendChild(selectedCol);
    }

    return { host, root, scroller };
  }

  test("guards null root, missing scroller, no overflow, missing column, and invalid rects", () => {
    expect(() => centerActivePhaseChart(null)).not.toThrow();

    const { root: emptyRoot } = createShadowHost();
    expect(() => centerActivePhaseChart(emptyRoot)).not.toThrow();

    const noOverflow = setupChartScroller({ clientWidth: 300, scrollWidth: 302, scrollLeft: 12 });
    centerActivePhaseChart(noOverflow.root);
    expect(noOverflow.scroller.scrollLeft).toBe(12);

    const nanOverflow = setupChartScroller({
      clientWidth: Number.NaN,
      scrollWidth: 640,
      scrollLeft: 7,
    });
    centerActivePhaseChart(nanOverflow.root);
    expect(nanOverflow.scroller.scrollLeft).toBe(7);

    const noCol = setupChartScroller({ activeRect: null, scrollLeft: 9 });
    centerActivePhaseChart(noCol.root);
    expect(noCol.scroller.scrollLeft).toBe(9);

    for (const badRects of [
      { scrollerRect: { left: Number.NaN, width: 300 }, activeRect: { left: 400, width: 80 } },
      { scrollerRect: { left: 10, width: 0 }, activeRect: { left: 400, width: 80 } },
      { scrollerRect: { left: 10, width: Number.NaN }, activeRect: { left: 400, width: 80 } },
      { scrollerRect: { left: 10, width: 300 }, activeRect: { left: Number.NaN, width: 80 } },
      { scrollerRect: { left: 10, width: 300 }, activeRect: { left: 400, width: 0 } },
      { scrollerRect: { left: 10, width: 300 }, activeRect: { left: 400, width: Number.NaN } },
    ]) {
      const h = setupChartScroller({ ...badRects, scrollLeft: 15 });
      centerActivePhaseChart(h.root);
      expect(h.scroller.scrollLeft).toBe(15);
    }
  });

  test("centers LTR columns, prefers selected over active column, normalizes NaN scrollLeft, and clamps to [0, maxScroll]", () => {
    const h = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640, // maxScroll = 340
      scrollLeft: Number.NaN,
      scrollerRect: { left: 10, width: 300 }, // center = 160
      activeRect: { left: 40, width: 80 }, // center = 80
      selectedRect: { left: 410, width: 80 }, // center = 450 -> deltaX = +290
    });
    centerActivePhaseChart(h.root);
    expect(h.scroller.scrollLeft).toBe(290);

    // Clamp to upper bound (340) and lower bound (0) in LTR.
    const high = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640,
      scrollLeft: 200,
      scrollerRect: { left: 10, width: 300 },
      activeRect: { left: 600, width: 80 },
    });
    centerActivePhaseChart(high.root);
    expect(high.scroller.scrollLeft).toBe(340);

    const low = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640,
      scrollLeft: 20,
      scrollerRect: { left: 10, width: 300 },
      activeRect: { left: -200, width: 80 },
    });
    centerActivePhaseChart(low.root);
    expect(low.scroller.scrollLeft).toBe(0);
  });

  test("centers RTL columns using CSSOM View negative scrollLeft across computed, inline, attribute, shadow-host, and fallback paths", () => {
    // 1. Computed direction === "rtl"
    const rtlComputed = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640, // maxScroll = 340
      scrollLeft: 0,
      scrollerRect: { left: 10, width: 300 }, // center = 160
      activeRect: { left: -80, width: 80 }, // center = -40 -> deltaX = -200
    });
    const origGetComputed = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el) =>
        ({
          direction: el === rtlComputed.scroller ? "rtl" : "ltr",
        }) as CSSStyleDeclaration,
    );
    centerActivePhaseChart(rtlComputed.root);
    expect(rtlComputed.scroller.scrollLeft).toBe(-200);
    vi.restoreAllMocks();

    // 2. Clamps RTL to -maxScroll and 0 via inline style.direction = "rtl" on element
    const rtlInline = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640,
      scrollLeft: 0,
      scrollerRect: { left: 10, width: 300 },
      activeRect: { left: -230, width: 80 }, // center = -190 -> deltaX = -350 -> clamped to -340
    });
    rtlInline.scroller.style.direction = "rtl";
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ direction: "" } as CSSStyleDeclaration);
    centerActivePhaseChart(rtlInline.root);
    expect(rtlInline.scroller.scrollLeft).toBe(-340);

    rtlInline.scroller.scrollLeft = -200;
    mockRect(rtlInline.scroller.querySelector('[data-active-phase-col="true"]')!, {
      left: 500,
      width: 80,
    });
    centerActivePhaseChart(rtlInline.root);
    expect(Object.is(rtlInline.scroller.scrollLeft, 0)).toBe(true);
    vi.restoreAllMocks();

    // 3. Inherited dir="rtl" across Shadow DOM host boundary
    const rtlHost = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640,
      scrollLeft: 0,
      scrollerRect: { left: 10, width: 300 },
      activeRect: { left: -80, width: 80 },
    });
    rtlHost.host.setAttribute("dir", "rtl");
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      direction: "ltr",
    } as CSSStyleDeclaration);
    centerActivePhaseChart(rtlHost.root);
    expect(rtlHost.scroller.scrollLeft).toBe(-200);
    vi.restoreAllMocks();

    // 4. Child explicitly overridden back to LTR when ancestor computed direction IS "rtl"
    const ltrOverride = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640,
      scrollLeft: 0,
      scrollerRect: { left: 10, width: 300 },
      activeRect: { left: -80, width: 80 },
    });
    ltrOverride.host.setAttribute("dir", "rtl");
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el) =>
        ({
          direction: el === ltrOverride.host ? "rtl" : "ltr",
        }) as CSSStyleDeclaration,
    );
    centerActivePhaseChart(ltrOverride.root);
    expect(ltrOverride.scroller.scrollLeft).toBe(0);
    vi.restoreAllMocks();

    // 5. Explicit dir="ltr" stops ancestor traversal
    const explicitLtr = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640,
      scrollLeft: 0,
      scrollerRect: { left: 10, width: 300 },
      activeRect: { left: -80, width: 80 },
    });
    explicitLtr.host.setAttribute("dir", "rtl");
    explicitLtr.scroller.setAttribute("dir", "ltr");
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ direction: "" } as CSSStyleDeclaration);
    centerActivePhaseChart(explicitLtr.root);
    expect(explicitLtr.scroller.scrollLeft).toBe(0);
    vi.restoreAllMocks();

    // 6. Explicit inline style.direction = "ltr" stops ancestor traversal
    const inlineLtr = setupChartScroller({
      clientWidth: 300,
      scrollWidth: 640,
      scrollLeft: 0,
      scrollerRect: { left: 10, width: 300 },
      activeRect: { left: -80, width: 80 },
    });
    inlineLtr.host.setAttribute("dir", "rtl");
    inlineLtr.scroller.style.direction = "ltr";
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ direction: "" } as CSSStyleDeclaration);
    centerActivePhaseChart(inlineLtr.root);
    expect(inlineLtr.scroller.scrollLeft).toBe(0);
    vi.restoreAllMocks();

    // 7. Detached element with throwing getComputedStyle and fallback when defaultView lacks getComputedStyle
    const detached = document.createElement("div");
    detached.className = "targets-chart-scroll";
    const detachedCol = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    detachedCol.setAttribute("data-active-phase-col", "true");
    detached.appendChild(detachedCol);
    Object.defineProperty(detached, "clientWidth", { value: 300, configurable: true });
    Object.defineProperty(detached, "scrollWidth", { value: 640, configurable: true });
    Object.defineProperty(detached, "scrollLeft", { value: 0, writable: true, configurable: true });
    mockRect(detached, { left: 10, width: 300 });
    mockRect(detachedCol, { left: 410, width: 80 });
    const detachedRoot = { querySelector: () => detached } as unknown as ShadowRoot;

    // Throwing getComputedStyle falls back gracefully.
    vi.spyOn(window, "getComputedStyle").mockImplementation(() => {
      throw new Error("computed style unavailable");
    });
    centerActivePhaseChart(detachedRoot);
    expect(detached.scrollLeft).toBe(290);
    vi.restoreAllMocks();

    // Fallback to globalThis.getComputedStyle when ownerDocument.defaultView has none, and null when global also absent.
    const origDoc = Object.getOwnPropertyDescriptor(Node.prototype, "ownerDocument");
    Object.defineProperty(detached, "ownerDocument", {
      value: { defaultView: null },
      configurable: true,
    });
    const origGlobalGetComputed = globalThis.getComputedStyle;
    globalThis.getComputedStyle = (() => ({
      direction: "rtl",
    })) as unknown as typeof getComputedStyle;
    detached.scrollLeft = 0;
    mockRect(detachedCol, { left: -80, width: 80 });
    centerActivePhaseChart(detachedRoot);
    expect(detached.scrollLeft).toBe(-200);

    // Also cover missing globalThis.getComputedStyle and non-Element shadow host.
    (globalThis as { getComputedStyle?: unknown }).getComputedStyle = undefined;
    Object.defineProperty(detached, "parentNode", {
      value: { host: "not-an-element" },
      configurable: true,
    });
    detached.scrollLeft = 0;
    mockRect(detachedCol, { left: 410, width: 80 });
    centerActivePhaseChart(detachedRoot);
    expect(detached.scrollLeft).toBe(290);

    globalThis.getComputedStyle = origGlobalGetComputed;
    if (origDoc) {
      delete (detached as unknown as Record<string, unknown>).ownerDocument;
    }
    expect(typeof origGetComputed).toBe("function");
  });
});

describe("syncFieldGuideLayout and safe chapter deep-linking", () => {
  test("syncs all scroll strips, handles _ui diffs and corrupt prevUi, and centers phase chart on Targets triggers", () => {
    const { root } = createShadowHost();
    const tabBtn = document.createElement("button");
    tabBtn.id = "tab-diagnostics";
    const symWrap = document.createElement("div");
    symWrap.className = "diag-sym-list";
    const symBtn = document.createElement("button");
    symBtn.className = "diag-sym-item active";
    symWrap.appendChild(symBtn);
    const catWrap = document.createElement("div");
    catWrap.className = "glossary-cat-pills";
    const catBtn = document.createElement("button");
    catBtn.className = "hb-cat-chip is-active";
    catWrap.appendChild(catBtn);
    const scroller = document.createElement("div");
    scroller.className = "targets-chart-scroll";
    Object.defineProperty(scroller, "clientWidth", { value: 300, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: 640, configurable: true });
    Object.defineProperty(scroller, "scrollLeft", { value: 0, writable: true, configurable: true });
    mockRect(scroller, { left: 10, width: 300 });
    const activeCol = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    activeCol.setAttribute("data-active-phase-col", "true");
    mockRect(activeCol, { left: 410, width: 80 });
    scroller.appendChild(activeCol);
    root.append(tabBtn, symWrap, catWrap, scroller);

    const tabStrip = makeStripStub();
    const symStrip = makeStripStub();
    const catStrip = makeStripStub();
    const onChapterScrolled = vi.fn();

    // Unrelated _ui change does not trigger strip scroll or chart centering.
    syncFieldGuideLayout({
      root,
      changed: new Map<string, unknown>([
        ["_ui", { ...DEFAULT_FIELD_GUIDE_UI_STATE, search: "old" }],
      ]),
      tab: "targets",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, search: "new" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: null,
      onChapterScrolled,
    });
    expect(tabStrip.syncObserver).toHaveBeenCalledTimes(1);
    expect(symStrip.syncObserver).toHaveBeenCalledTimes(1);
    expect(catStrip.syncObserver).toHaveBeenCalledTimes(1);
    expect(tabStrip.scrollElementIntoView).not.toHaveBeenCalled();
    expect(symStrip.scrollElementIntoView).not.toHaveBeenCalled();
    expect(catStrip.scrollElementIntoView).not.toHaveBeenCalled();
    expect(scroller.scrollLeft).toBe(0);

    // _tab change scrolls tab, symptom, and category strips; also handles null root safely.
    syncFieldGuideLayout({
      root: null,
      changed: new Map<string, unknown>([["_tab", "targets"]]),
      tab: "diagnostics",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: null,
      onChapterScrolled,
    });
    expect(tabStrip.scrollElementIntoView).toHaveBeenCalledWith(undefined, { inline: "nearest" });
    expect(symStrip.scrollElementIntoView).toHaveBeenCalledWith(undefined, {
      inline: "center",
      requireOverflow: true,
    });
    expect(catStrip.scrollElementIntoView).toHaveBeenCalledWith(undefined, {
      inline: "center",
      requireOverflow: true,
      centerViaRect: true,
    });

    // _ui with non-record prevUi treats all ui keys as changed and centers chart on Targets.
    syncFieldGuideLayout({
      root,
      changed: new Map<string, unknown>([["_ui", "corrupt"]]),
      tab: "targets",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, phaseChartMetric: "temp" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: null,
      onChapterScrolled,
    });
    expect(scroller.scrollLeft).toBe(290);

    // Individual triggers: _selectedTentIdx, _tabLoadTick, symptomId, chapterPartIdx, glossaryCategoryIdx, handbookMode.
    scroller.scrollLeft = 0;
    syncFieldGuideLayout({
      root,
      changed: new Map<string, unknown>([["_selectedTentIdx", 0]]),
      tab: "targets",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: null,
      onChapterScrolled,
    });
    expect(scroller.scrollLeft).toBe(290);

    scroller.scrollLeft = 0;
    syncFieldGuideLayout({
      root,
      changed: new Map<string, unknown>([["_tabLoadTick", 1]]),
      tab: "targets",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: null,
      onChapterScrolled,
    });
    expect(scroller.scrollLeft).toBe(290);
  });

  test("dataset-matches pendingChapterNum without selector injection, focuses .chapter-heading, respects reduced motion, and clears unmatched chapters", () => {
    const { root } = createShadowHost();
    const list = document.createElement("div");
    list.className = "chapter-list";

    const ch02 = document.createElement("article");
    ch02.dataset.chapterNum = "02";
    const ch04 = document.createElement("article");
    ch04.dataset.chapterNum = "04";
    const heading04 = document.createElement("span");
    heading04.className = "chapter-heading";
    heading04.setAttribute("tabindex", "-1");
    ch04.appendChild(heading04);

    const ch05 = document.createElement("article");
    ch05.dataset.chapterNum = "05";
    // Chapter row without .chapter-heading or scrollIntoView covers optional chaining cleanly.
    Object.defineProperty(ch05, "scrollIntoView", { value: undefined, configurable: true });

    list.append(ch02, ch04, ch05);
    root.appendChild(list);

    const scrollSpy = vi.fn();
    ch04.scrollIntoView = scrollSpy;
    const focusSpy = vi.spyOn(heading04, "focus");

    const tabStrip = makeStripStub();
    const symStrip = makeStripStub();
    const catStrip = makeStripStub();
    const onChapterScrolled = vi.fn();

    // 1. Standard motion -> smooth scroll + focus .chapter-heading with preventScroll: true
    stubReducedMotion(false);
    syncFieldGuideLayout({
      root,
      changed: new Map(),
      tab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "chapters" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: " 04 ",
      onChapterScrolled,
    });
    expect(onChapterScrolled).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

    // 2. Reduced motion -> auto scroll
    onChapterScrolled.mockClear();
    scrollSpy.mockClear();
    stubReducedMotion(true);
    syncFieldGuideLayout({
      root,
      changed: new Map(),
      tab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "chapters" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: "04",
      onChapterScrolled,
    });
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "auto", block: "center" });

    // 3. Matched row without heading or scrollIntoView still clears cleanly.
    onChapterScrolled.mockClear();
    syncFieldGuideLayout({
      root,
      changed: new Map(),
      tab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "chapters" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: "05",
      onChapterScrolled,
    });
    expect(onChapterScrolled).toHaveBeenCalledTimes(1);

    // 4. Selector-injection payload never throws and clears once .chapter-list is mounted.
    onChapterScrolled.mockClear();
    expect(() =>
      syncFieldGuideLayout({
        root,
        changed: new Map(),
        tab: "chapters",
        ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "chapters" },
        tabStrip,
        symStrip,
        catStrip,
        pendingChapterNum: '04"]',
        onChapterScrolled,
      }),
    ).not.toThrow();
    expect(onChapterScrolled).toHaveBeenCalledTimes(1);

    // 5. Blank pendingChapterNum clears immediately even without root.
    onChapterScrolled.mockClear();
    syncFieldGuideLayout({
      root: null,
      changed: new Map(),
      tab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "chapters" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: "   ",
      onChapterScrolled,
    });
    expect(onChapterScrolled).toHaveBeenCalledTimes(1);

    // 6. Null root with valid pendingChapterNum waits (does not clear prematurely).
    onChapterScrolled.mockClear();
    syncFieldGuideLayout({
      root: null,
      changed: new Map(),
      tab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "chapters" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: "04",
      onChapterScrolled,
    });
    expect(onChapterScrolled).not.toHaveBeenCalled();

    // 7. Skeleton state (no .chapter-list mounted yet) waits instead of clearing pendingChapterNum.
    const { root: skeletonRoot } = createShadowHost();
    const skel = document.createElement("div");
    skel.className = "fg-tab-skeleton";
    skeletonRoot.appendChild(skel);
    syncFieldGuideLayout({
      root: skeletonRoot,
      changed: new Map(),
      tab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "chapters" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: "04",
      onChapterScrolled,
    });
    expect(onChapterScrolled).not.toHaveBeenCalled();

    // 8. Non-chapters mode does not scroll or clear.
    syncFieldGuideLayout({
      root,
      changed: new Map(),
      tab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "glossary" },
      tabStrip,
      symStrip,
      catStrip,
      pendingChapterNum: "04",
      onChapterScrolled,
    });
    expect(onChapterScrolled).not.toHaveBeenCalled();
  });
});

describe("renderActiveTabPanel dispatch, error/loading states, and tab integrations", () => {
  test("renders retry alert on non-empty tabError, loading skeleton for every missing tab module, and nothing for unknown tab", () => {
    const { args, spies } = makePanelArgs({ tabError: "  chunk offline  " });
    const errHost = renderToDiv(renderActiveTabPanel(args));
    const alert = errHost.querySelector(".kc-error-box.fg-tab-error");
    expect(alert?.getAttribute("role")).toBe("alert");
    expect(alert?.textContent).toContain(`${PRE_LOCALE_TEXT.en.tabLoadError}: chunk offline`);
    errHost.querySelector<HTMLButtonElement>(".kc-retry-btn")?.click();
    expect(spies.onRetry).toHaveBeenCalledTimes(1);

    // Blank tabError does not render an error alert.
    const blankErr = makePanelArgs({ tabError: "   ", activeTab: "diagnostics" });
    const blankHost = renderToDiv(renderActiveTabPanel(blankErr.args));
    expect(blankHost.querySelector(".fg-tab-error")).toBeNull();
    expect(blankHost.querySelector('[data-mock-tab="diagnostics"]')).not.toBeNull();

    // Missing module on every single tab safely renders loading skeleton without throwing.
    for (const tab of ALL_TAB_KEYS) {
      const missing = makePanelArgs({
        activeTab: tab,
        getTabModule: () => undefined,
      });
      const skelHost = renderToDiv(renderActiveTabPanel(missing.args));
      const skel = skelHost.querySelector(".fg-tab-skeleton");
      expect(skel?.getAttribute("role")).toBe("status");
      expect(skel?.getAttribute("aria-busy")).toBe("true");
      expect(skel?.getAttribute("aria-label")).toBe(PRE_LOCALE_TEXT.en.tabLoading);
    }

    // Unknown runtime tab fails closed to `nothing`.
    const unknown = makePanelArgs({ activeTab: "unknown_tab" as FieldGuideTabKey });
    expect(renderActiveTabPanel(unknown.args)).toBe(nothing);
  });

  test("diagnostics tab passes substrates, trims canAskAi IDs, and restores focus on search selection", () => {
    const customSubstrates: SubstrateReference[] = [
      {
        ...FALLBACK_SUBSTRATES[0],
        substrate: "custom_coco",
      },
    ];
    const eventTarget = document.createElement("div");
    const moreInfoEvents: string[] = [];
    eventTarget.addEventListener("hass-more-info", (ev) => {
      moreInfoEvents.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });

    // Whitespace-only ai_task_entity or status -> canAskAi = false.
    const whitespaceCtx: TentContext = {
      entry_id: "e1",
      name: "Tent 1",
      ai_task_entity: "   ",
      entities: { status: "sensor.ok" },
    };
    const diagWhitespace = makePanelArgs({
      activeTab: "diagnostics",
      activeCtx: whitespaceCtx,
      hydration: makeHydrationStub({ substrates: customSubstrates }),
      eventTarget,
    });
    renderToDiv(renderActiveTabPanel(diagWhitespace.args));
    expect(diagWhitespace.captures.diagnostics).toHaveLength(1);
    expect(diagWhitespace.captures.diagnostics[0].canAskAi).toBe(false);
    expect(diagWhitespace.captures.diagnostics[0].substrates).toBe(customSubstrates);

    // Trimmed non-empty IDs -> canAskAi = true, and all callbacks behave cleanly.
    const validCtx: TentContext = {
      entry_id: "e1",
      name: "Tent 1",
      ai_task_entity: "  ai_task.local  ",
      entities: { status: "  sensor.t1_status  " },
    };
    const diagValid = makePanelArgs({
      activeTab: "diagnostics",
      activeCtx: validCtx,
      hydration: makeHydrationStub({ substrates: customSubstrates }),
      eventTarget,
    });
    renderToDiv(renderActiveTabPanel(diagValid.args));
    const passed = diagValid.captures.diagnostics[0];
    expect(passed.canAskAi).toBe(true);
    expect(passed.substrates).toBe(customSubstrates);

    passed.callbacks.onSelectZone("buds", "botrytis");
    expect(diagValid.spies.patchUi).toHaveBeenLastCalledWith(
      { zoneId: "buds", symptomId: "botrytis" },
      true,
    );

    passed.callbacks.onSelectSymptom("mg_def");
    expect(diagValid.spies.patchUi).toHaveBeenLastCalledWith({ symptomId: "mg_def" }, true);

    passed.callbacks.onSearchInput("mold");
    expect(diagValid.spies.patchUi).toHaveBeenLastCalledWith({ diagSearch: "mold" });

    passed.callbacks.onClearSearch();
    expect(diagValid.spies.patchUi).toHaveBeenLastCalledWith({ diagSearch: "" });
    expect(diagValid.spies.focusId).toHaveBeenCalledWith("in-diag-search");

    // Search-match selection restores focus to the matched symptom button (CSS-escaped) with fallbacks.
    passed.callbacks.onSelectSearchMatch("buds", 'bot"rytis');
    expect(diagValid.spies.patchUi).toHaveBeenLastCalledWith(
      { zoneId: "buds", symptomId: 'bot"rytis', diagSearch: "" },
      true,
    );
    const selectors = diagValid.spies.focusSelectors.mock.calls[0][0] as readonly string[];
    expect(selectors).toHaveLength(3);
    expect(selectors[0]).toMatch(/^\.diag-sym-item\[data-symptom=".*"]$/);
    expect(selectors[1]).toBe(".diag-sym-item.active");
    expect(selectors[2]).toBe("#in-diag-search");

    // Empty symptomId skips attribute selector and uses active + search fallback.
    diagValid.spies.focusSelectors.mockClear();
    passed.callbacks.onSelectSearchMatch("buds", "   ");
    expect(diagValid.spies.focusSelectors).toHaveBeenCalledWith([
      ".diag-sym-item.active",
      "#in-diag-search",
    ]);

    passed.callbacks.onOpenEntity("sensor.t1_ph");
    expect(moreInfoEvents).toEqual(["sensor.t1_ph"]);

    passed.callbacks.onScrollSymptoms(1);
    expect(diagValid.spies.symStrip.scrollBy).toHaveBeenCalledWith(1);
    passed.callbacks.onSymptomScroll();
    expect(diagValid.spies.symStrip.updateHints).toHaveBeenCalledTimes(1);
    const focusTarget = document.createElement("button");
    passed.callbacks.onFocusSymptomItem?.(focusTarget);
    expect(diagValid.spies.symStrip.scrollElementIntoView).toHaveBeenCalledWith(focusTarget, {
      inline: "center",
      requireOverflow: true,
      centerViaRect: true,
    });
  });

  test("ai_check tab resolves activeSymptom fallbacks, trims handoffs, and sanitizes settings_view_path", () => {
    const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation(() => {});

    // 1. Trimmed zone/symptom match + admin with padded valid settings_view_path
    const adminValid = makePanelArgs({
      activeTab: "ai_check",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, zoneId: " buds ", symptomId: " botrytis " },
      activeCtx: { entry_id: "  tent_1  ", name: "Tent 1" },
      hydration: makeHydrationStub({
        config: { settings_view_path: "  /kraut-control/settings  " },
        hass: { user: { is_admin: true }, states: {}, callWS: async () => ({}) as never },
      }),
    });
    renderToDiv(renderActiveTabPanel(adminValid.args));
    const captured1 = adminValid.captures.ai_check[0];
    expect(captured1.activeSymptom?.id).toBe("botrytis");
    expect(captured1.actions.aiSetupCtaKind).toBe("settings");

    captured1.actions.onOpenJournalView("/kraut-control/journal", "  entry_99  ");
    expect(consumeJournalHandoff("tent_1")).toEqual({
      entryId: "tent_1",
      tab: "all",
      entryKey: "entry_99",
    });
    expect(pushSpy).toHaveBeenLastCalledWith(null, "", "/kraut-control/journal");

    // Blank entryKey and blank entry_id omit optional handoff fields.
    captured1.actions.onOpenJournalView("/kraut-control/journal", "   ");
    expect(consumeJournalHandoff("tent_1")).toEqual({ entryId: "tent_1", tab: "all" });

    captured1.actions.onOpenAiSettings?.();
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "tent_1",
      groupKey: "auxiliary_safety",
    });
    expect(pushSpy).toHaveBeenLastCalledWith(null, "", "/kraut-control/settings");

    // 2. Admin with unsafe or blank settings_view_path falls back to integration CTA
    for (const badPath of [
      null,
      "   ",
      "//evil.example/settings",
      "javascript:alert(1)",
      "/bad path",
      "/bad\npath",
      "/bad\\path",
    ]) {
      const fallbackAdmin = makePanelArgs({
        activeTab: "ai_check",
        activeCtx: { entry_id: "   ", name: "Blank Id Tent" },
        hydration: makeHydrationStub({
          config: { settings_view_path: badPath },
          hass: { user: { is_admin: true }, states: {}, callWS: async () => ({}) as never },
        }),
      });
      renderToDiv(renderActiveTabPanel(fallbackAdmin.args));
      const actions: AiCheckTabActions = fallbackAdmin.captures.ai_check[0].actions;
      expect(actions.aiSetupCtaKind).toBe("integration");
      actions.onOpenAiSettings?.();
      expect(pushSpy).toHaveBeenLastCalledWith(
        null,
        "",
        "/config/integrations/integration/kraut_control",
      );
      actions.onOpenJournalView("/kraut-control/journal");
      expect(consumeJournalHandoff()).toEqual({ tab: "all" });
    }

    // Admin with valid path and blank entry_id omits scopeId in settings handoff
    const noScopeAdmin = makePanelArgs({
      activeTab: "ai_check",
      activeCtx: { entry_id: "   ", name: "No Scope" },
      hydration: makeHydrationStub({
        config: { settings_view_path: "settings" },
        hass: { user: { is_admin: true }, states: {}, callWS: async () => ({}) as never },
      }),
    });
    renderToDiv(renderActiveTabPanel(noScopeAdmin.args));
    noScopeAdmin.captures.ai_check[0].actions.onOpenAiSettings?.();
    expect(consumeSettingsHandoff()).toEqual({ groupKey: "auxiliary_safety" });

    // 3. Non-admin hides AI settings CTA completely
    const nonAdmin = makePanelArgs({
      activeTab: "ai_check",
      hydration: makeHydrationStub({
        config: { settings_view_path: "/kraut-control/settings" },
        hass: { user: { is_admin: false }, states: {}, callWS: async () => ({}) as never },
      }),
    });
    renderToDiv(renderActiveTabPanel(nonAdmin.args));
    expect(nonAdmin.captures.ai_check[0].actions.onOpenAiSettings).toBeUndefined();
    expect(nonAdmin.captures.ai_check[0].actions.aiSetupCtaKind).toBeUndefined();

    // 4. _activeSymptom edge cases: unknown zone/symptom, empty symptoms, non-array triage_zones/symptoms
    const fallbackSym = makePanelArgs({
      activeTab: "ai_check",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, zoneId: "missing", symptomId: "missing" },
    });
    renderToDiv(renderActiveTabPanel(fallbackSym.args));
    expect(fallbackSym.captures.ai_check[0].activeSymptom?.id).toBe("n_def");

    const emptyZones = makePanelArgs({
      activeTab: "ai_check",
      loc: makeLocale({ triage_zones: [] }),
    });
    renderToDiv(renderActiveTabPanel(emptyZones.args));
    expect(emptyZones.captures.ai_check[0].activeSymptom).toBeNull();

    const nonArrayZones = makePanelArgs({
      activeTab: "ai_check",
      loc: makeLocale({ triage_zones: null as unknown as FieldGuideLocale["triage_zones"] }),
    });
    renderToDiv(renderActiveTabPanel(nonArrayZones.args));
    expect(nonArrayZones.captures.ai_check[0].activeSymptom).toBeNull();

    const emptySyms = makePanelArgs({
      activeTab: "ai_check",
      loc: makeLocale({
        triage_zones: [
          {
            id: "empty",
            label: "Empty",
            symptoms: null as unknown as FieldGuideLocale["triage_zones"][number]["symptoms"],
          },
        ],
      }),
    });
    renderToDiv(renderActiveTabPanel(emptySyms.args));
    expect(emptySyms.captures.ai_check[0].activeSymptom).toBeNull();
  });

  test("calculators tab aligns hasLive with calc_controller live-sync semantics", () => {
    const checkHasLive = (
      live: LiveTentReading | null,
      liveTelemetry?: FieldGuideConfig["live_telemetry"],
    ): boolean => {
      const { args, captures } = makePanelArgs({
        activeTab: "calculators",
        live,
        hydration: makeHydrationStub({
          config: liveTelemetry === undefined ? {} : { live_telemetry: liveTelemetry },
        }),
      });
      renderToDiv(renderActiveTabPanel(args));
      return captures.calculators[0].hasLive;
    };

    // No live and no fallback -> false.
    expect(checkHasLive(null, undefined)).toBe(false);
    expect(checkHasLive(null, {})).toBe(false);

    // Dark-period ppfd: 0 and 0h drying/curing schedule do NOT set hasLive = true,
    // and live ppfd: 0 does NOT fall through to stale positive fallback ppfd!
    expect(checkHasLive(null, { ppfd: 0, hours_on: 0 })).toBe(false);
    expect(checkHasLive(null, { ppfd: -10, hours_on: -2 })).toBe(false);
    expect(
      checkHasLive(makeLive({ ppfd: 0, hoursOn: 0 }), {
        ppfd: 680,
        hours_on: 18,
      }),
    ).toBe(false);

    // NaN / Infinity in live fall through to finite fallback values.
    expect(
      checkHasLive(
        makeLive({
          temp: Number.NaN,
          rh: Number.POSITIVE_INFINITY,
          ppfd: Number.NEGATIVE_INFINITY,
        }),
        { air_temp_c: 23.5 },
      ),
    ).toBe(true);
    expect(checkHasLive(makeLive({ ppfd: Number.NaN }), { ppfd: 500 })).toBe(true);

    // Includes leafOffset / leaf_offset_c and hoursOn / hours_on (including 0 / -0 for leafOffset).
    expect(checkHasLive(makeLive({ leafOffset: -0 }), undefined)).toBe(true);
    expect(checkHasLive(null, { leaf_offset_c: -1.5 })).toBe(true);
    expect(checkHasLive(makeLive({ hoursOn: 12 }), undefined)).toBe(true);
    expect(checkHasLive(null, { hours_on: 18 })).toBe(true);

    // Standard positive / finite room & canopy metrics set hasLive = true.
    expect(checkHasLive(makeLive({ roomRh: 48 }), undefined)).toBe(true);
    expect(checkHasLive(null, { room_temp_c: 21 })).toBe(true);

    // Inherited prototype props and throwing getters fail closed cleanly.
    const inherited = Object.create({ temp: 25 }) as LiveTentReading;
    Object.defineProperty(inherited, "rh", {
      enumerable: true,
      get() {
        throw new Error("sensor read failure");
      },
    });
    expect(checkHasLive(inherited, undefined)).toBe(false);
  });

  test("targets tab syncs active_entries with live phases, sets drying/curing checklist default, and wires callbacks", () => {
    const eventTarget = document.createElement("div");
    const moreInfoEvents: string[] = [];
    eventTarget.addEventListener("hass-more-info", (ev) => {
      moreInfoEvents.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });

    const contexts: TentContext[] = [
      { entry_id: "t1", name: "Tent One", phase: "early_veg" },
      { entry_id: "t2", name: "Tent Two", phase: "early_flower" },
    ];

    // 1. Live phase diverges -> active_entries is cloned with synced phase; drying opens checklist by default.
    const synced = makePanelArgs({
      activeTab: "targets",
      eventTarget,
      activeCtx: { entry_id: "t1", name: "Tent One", phase: "  drying  " },
      hydration: makeHydrationStub({
        contexts,
        livePhaseByEntry: { t1: "  late_flower  ", t2: "early_flower" },
        config: {
          active_entries: [
            { entry_id: "t1", name: "Tent One", phase: "early_veg" },
            { entry_id: "t2", name: "Tent Two", phase: "early_flower" },
          ],
        },
      }),
    });
    renderToDiv(renderActiveTabPanel(synced.args));
    const tArgs = synced.captures.targets[0];
    expect(tArgs.config.active_entries?.[0].phase).toBe("late_flower");
    expect(tArgs.config.active_entries?.[1].phase).toBe("early_flower");
    expect(tArgs.checklistOpen).toBe(true);
    expect(tArgs.liveEntries).toHaveLength(2);
    expect(tArgs.liveEntries[0].phase).toBe("  late_flower  ");

    tArgs.callbacks.onSelectPhaseMetric("rh");
    expect(synced.spies.patchUi).toHaveBeenLastCalledWith({ phaseChartMetric: "rh" }, true);
    tArgs.callbacks.onSelectGenetics("autoflower");
    expect(synced.spies.patchUi).toHaveBeenLastCalledWith(
      { genetics: "autoflower", geneticsManual: true },
      true,
    );
    tArgs.callbacks.onOpenEntity("sensor.t1_vpd");
    expect(moreInfoEvents).toEqual(["sensor.t1_vpd"]);
    tArgs.callbacks.onToggleChecklist(false);
    expect(synced.spies.patchUi).toHaveBeenLastCalledWith({ checklistOpenOverride: false });

    // 2. Unchanged phases & empty contexts keep raw config reference; curing config fallback opens checklist; override wins.
    const rawCfg: FieldGuideConfig = {
      active_phase: "curing",
      active_entries: [{ entry_id: "t1", name: "Tent One", phase: "early_veg" }],
    };
    const unchanged = makePanelArgs({
      activeTab: "targets",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, checklistOpenOverride: false },
      activeCtx: null,
      hydration: makeHydrationStub({ contexts: [], config: rawCfg }),
    });
    renderToDiv(renderActiveTabPanel(unchanged.args));
    expect(unchanged.captures.targets[0].config).toBe(rawCfg);
    expect(unchanged.captures.targets[0].checklistOpen).toBe(false);

    const samePhase = makePanelArgs({
      activeTab: "targets",
      activeCtx: null,
      hydration: makeHydrationStub({
        contexts: [{ entry_id: "t1", name: "Tent One", phase: "early_veg" }],
        config: rawCfg,
      }),
    });
    renderToDiv(renderActiveTabPanel(samePhase.args));
    expect(samePhase.captures.targets[0].config).toBe(rawCfg);
    expect(samePhase.captures.targets[0].checklistOpen).toBe(true);

    // Empty active_entries with omitted active_phase falls back to null phase (checklist closed).
    const noEntriesCfg: FieldGuideConfig = {};
    const noEntries = makePanelArgs({
      activeTab: "targets",
      activeCtx: null,
      hydration: makeHydrationStub({ config: noEntriesCfg }),
    });
    renderToDiv(renderActiveTabPanel(noEntries.args));
    expect(noEntries.captures.targets[0].config).toBe(noEntriesCfg);
    expect(noEntries.captures.targets[0].checklistOpen).toBe(false);

    // Non-drying/curing config.active_phase keeps checklist closed by default.
    const vegPhase = makePanelArgs({
      activeTab: "targets",
      activeCtx: null,
      hydration: makeHydrationStub({ config: { active_phase: "early_veg" } }),
    });
    renderToDiv(renderActiveTabPanel(vegPhase.args));
    expect(vegPhase.captures.targets[0].checklistOpen).toBe(false);
  });

  test("setup tab forwards activeStatusEntityId, manages recommendation scroll & focus, and gates Settings Hub", () => {
    const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    const { root } = createShadowHost();

    // Non-focusable <li> recommendation target gets tabindex="-1" and preventScroll focus.
    const recLi = document.createElement("li");
    recLi.id = "rec-0-leak";
    const liScrollSpy = vi.fn();
    recLi.scrollIntoView = liScrollSpy;
    const liFocusSpy = vi.spyOn(recLi, "focus");

    // Natively focusable <button> target keeps its native tabIndex without forcing tabindex="-1".
    const recBtn = document.createElement("button");
    recBtn.id = "rec-0-btn";
    const btnScrollSpy = vi.fn();
    recBtn.scrollIntoView = btnScrollSpy;
    const btnFocusSpy = vi.spyOn(recBtn, "focus");

    // Element with missing scrollIntoView and focus methods still works safely.
    const recStub = document.createElement("div");
    recStub.id = "rec-0-stub";
    Object.defineProperty(recStub, "scrollIntoView", { value: undefined, configurable: true });
    Object.defineProperty(recStub, "focus", { value: undefined, configurable: true });

    root.append(recLi, recBtn, recStub);

    const twoTents: TentContext[] = [
      {
        entry_id: "  e_a  ",
        name: "  Tent A  ",
        entities: { status: "  sensor.tent_a_status  " },
      },
      { entry_id: "e_b", name: "Tent B", entities: { status: "sensor.tent_b_status" } },
    ];

    const setupResetSpy = {
      canReset: true,
      pendingKey: null,
      busy: false,
      error: null,
      onRequestReset: vi.fn(),
      onCancelReset: vi.fn(),
      onConfirmReset: vi.fn(),
      onDismissError: vi.fn(),
    };

    const multi = makePanelArgs({
      activeTab: "setup",
      shadowRoot: root,
      activeCtx: twoTents[0],
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE },
      setupReset: setupResetSpy,
      hydration: makeHydrationStub({
        contexts: twoTents,
        config: { settings_view_path: "/kraut-control/settings", setup_advisor: [] },
        hass: { user: { is_admin: true }, states: {}, callWS: async () => ({}) as never },
      }),
    });
    renderToDiv(renderActiveTabPanel(multi.args));
    const setupArgs = multi.captures.setup[0];
    expect(setupArgs.activeEntryId).toBe("e_a");
    expect(setupArgs.activeStatusEntityId).toBe("sensor.tent_a_status");
    expect(setupArgs.activeTentName).toBe("Tent A");
    expect(setupArgs.resetState).toEqual({
      canReset: true,
      pendingKey: null,
      busy: false,
      error: null,
    });

    // Standard motion scroll + focus on non-focusable <li>.
    stubReducedMotion(false);
    setupArgs.callbacks.onScrollToRecommendation("  rec-0-leak  ");
    expect(liScrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(recLi.getAttribute("tabindex")).toBe("-1");
    expect(liFocusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(multi.spies.highlightRecommendation).toHaveBeenCalledWith("rec-0-leak");

    // Reduced motion scroll + native focusable button retains native tabIndex.
    stubReducedMotion(true);
    setupArgs.callbacks.onScrollToRecommendation("rec-0-btn");
    expect(btnScrollSpy).toHaveBeenCalledWith({ behavior: "auto", block: "center" });
    expect(recBtn.hasAttribute("tabindex")).toBe(false);
    expect(btnFocusSpy).toHaveBeenCalledWith({ preventScroll: true });

    // Element without scrollIntoView/focus and missing/blank IDs.
    setupArgs.callbacks.onScrollToRecommendation("rec-0-stub");
    expect(recStub.getAttribute("tabindex")).toBe("-1");

    multi.spies.highlightRecommendation.mockClear();
    setupArgs.callbacks.onScrollToRecommendation("   ");
    expect(multi.spies.highlightRecommendation).not.toHaveBeenCalled();

    setupArgs.callbacks.onScrollToRecommendation("rec-missing");
    expect(multi.spies.highlightRecommendation).toHaveBeenCalledWith("rec-missing");

    // Setup reset callbacks & Settings Hub shortcut.
    setupArgs.callbacks.onRequestReset?.("e_a", "setup-reset-btn-0");
    expect(setupResetSpy.onRequestReset).toHaveBeenCalledWith("e_a", "setup-reset-btn-0");
    setupArgs.callbacks.onCancelReset?.();
    expect(setupResetSpy.onCancelReset).toHaveBeenCalledTimes(1);
    setupArgs.callbacks.onConfirmReset?.({ key: "e_a", entryId: "e_a" });
    expect(setupResetSpy.onConfirmReset).toHaveBeenCalledWith({ key: "e_a", entryId: "e_a" });
    setupArgs.callbacks.onDismissResetError?.();
    expect(setupResetSpy.onDismissError).toHaveBeenCalledTimes(1);

    setupArgs.callbacks.onOpenSettingsHub?.();
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "e_a" });
    expect(pushSpy).toHaveBeenLastCalledWith(null, "", "/kraut-control/settings");

    // Multi-tent with blank fields -> activeEntryId / activeStatusEntityId / activeTentName are null;
    // blank scopeId omits handoff payload.
    const multiBlank = makePanelArgs({
      activeTab: "setup",
      shadowRoot: null,
      activeCtx: { entry_id: "   ", name: "   ", entities: { status: "   " } },
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE },
      hydration: makeHydrationStub({
        contexts: twoTents,
        config: { settings_view_path: "/kraut-control/settings" },
        hass: { user: { is_admin: true }, states: {}, callWS: async () => ({}) as never },
      }),
    });
    renderToDiv(renderActiveTabPanel(multiBlank.args));
    const blankSetup = multiBlank.captures.setup[0];
    expect(blankSetup.activeEntryId).toBeNull();
    expect(blankSetup.activeStatusEntityId).toBeNull();
    expect(blankSetup.activeTentName).toBeNull();
    blankSetup.callbacks.onScrollToRecommendation("rec-null-root");
    expect(multiBlank.spies.highlightRecommendation).toHaveBeenCalledWith("rec-null-root");
    blankSetup.callbacks.onOpenSettingsHub?.();
    expect(consumeSettingsHandoff()).toBeNull();

    // Single-tent passes null for all active tent scoping fields; non-admin hides onOpenSettingsHub.
    const single = makePanelArgs({
      activeTab: "setup",
      activeCtx: twoTents[0],
      hydration: makeHydrationStub({
        contexts: [twoTents[0]],
        config: { settings_view_path: "/kraut-control/settings" },
        hass: { user: { is_admin: false }, states: {}, callWS: async () => ({}) as never },
      }),
    });
    renderToDiv(renderActiveTabPanel(single.args));
    expect(single.captures.setup[0].activeEntryId).toBeNull();
    expect(single.captures.setup[0].activeStatusEntityId).toBeNull();
    expect(single.captures.setup[0].activeTentName).toBeNull();
    expect(single.captures.setup[0].callbacks.onOpenSettingsHub).toBeUndefined();
  });

  test("chapters tab wires mode, search, clear, mode-aware resetFilters, part/category filters, and scroll strip", () => {
    const ch = makePanelArgs({
      activeTab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "chapters" },
    });
    renderToDiv(renderActiveTabPanel(ch.args));
    const cb = ch.captures.chapters[0].callbacks;

    cb.onSelectHandbookMode("glossary");
    expect(ch.spies.patchUi).toHaveBeenLastCalledWith(
      { handbookMode: "glossary", highlightedChapterNum: null },
      true,
    );
    cb.onSearchInput("vpd");
    expect(ch.spies.patchUi).toHaveBeenLastCalledWith(
      { search: "vpd", highlightedChapterNum: null },
      true,
    );
    cb.onClearSearch();
    expect(ch.spies.patchUi).toHaveBeenLastCalledWith(
      { search: "", highlightedChapterNum: null },
      true,
    );
    expect(ch.spies.focusId).toHaveBeenLastCalledWith("in-search");
    cb.onResetFilters();
    expect(ch.spies.patchUi).toHaveBeenLastCalledWith(
      { search: "", chapterPartIdx: null, highlightedChapterNum: null },
      true,
    );
    expect(ch.spies.focusId).toHaveBeenLastCalledWith("in-search");
    cb.onSelectChapterPart?.(2);
    expect(ch.spies.patchUi).toHaveBeenLastCalledWith(
      { chapterPartIdx: 2, highlightedChapterNum: null },
      true,
    );
    cb.onSelectGlossaryCategory(3);
    expect(ch.spies.patchUi).toHaveBeenLastCalledWith({ glossaryCategoryIdx: 3 }, true);
    cb.onScrollCategories(-1);
    expect(ch.spies.catStrip.scrollBy).toHaveBeenCalledWith(-1);
    cb.onCategoryScroll();
    expect(ch.spies.catStrip.updateHints).toHaveBeenCalledTimes(1);

    // Glossary mode resetFilters clears glossaryCategoryIdx.
    const gloss = makePanelArgs({
      activeTab: "chapters",
      ui: { ...DEFAULT_FIELD_GUIDE_UI_STATE, handbookMode: "glossary" },
    });
    renderToDiv(renderActiveTabPanel(gloss.args));
    gloss.captures.chapters[0].callbacks.onResetFilters();
    expect(gloss.spies.patchUi).toHaveBeenLastCalledWith(
      { search: "", glossaryCategoryIdx: null, highlightedChapterNum: null },
      true,
    );
    expect(gloss.spies.focusId).toHaveBeenLastCalledWith("in-search");
  });
});

describe("end-to-end card integration for focus management, status_entity_id setup scoping, and substrate pH forwarding", () => {
  test("moves focus cleanly on diagnostics search select, chapter deep-link, and recommendation scroll, and matches Setup by status_entity_id", async () => {
    const customSubstrates: SubstrateReference[] = [
      ...FALLBACK_SUBSTRATES,
      {
        substrate: "acid_bog",
        names: { en: "Acid Bog" },
        veg_vwc_pct: [40, 50],
        flower_vwc_pct: [35, 45],
        pulse_seconds: 15,
        soak_minutes: 30,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "4.5–5.0", ec_veg: "1.0", ec_flower: "1.2" } },
      },
    ];

    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        phases: [...FALLBACK_PHASES],
        substrates: customSubstrates,
        tent_contexts: [
          {
            entry_id: "tent_1",
            name: "Renamed Alpha",
            phase: "late_flower",
            entities: {
              status: "sensor.alpha_status",
              zones: [{ name: "Zone 1", substrate: "acid_bog", ph: "sensor.z1_ph" }],
            },
          },
          {
            entry_id: "tent_2",
            name: "Renamed Beta",
            phase: "early_veg",
            entities: { status: "sensor.beta_status" },
          },
        ],
        setup_advisor: [
          {
            growbox: "Legacy Alpha Name",
            status_entity_id: "sensor.alpha_status",
            warmup_complete: true,
            capabilities: [
              {
                subsystem: "safety_sensors",
                label: "Safety",
                tier: "passive",
                tier_code: "T1",
                tier_label: "Monitor",
                importance: "core",
                importance_label: "Core",
                advisor_status: "bottleneck",
                recommendation_code: "add_leak",
              },
            ],
            recommendations: [
              {
                code: "add_leak",
                priority: "P0",
                title: "Add leak sensor",
                reason: "Prevent flood",
              },
            ],
          },
          {
            growbox: "Legacy Beta Name",
            status_entity_id: "sensor.beta_status",
            warmup_complete: true,
            capabilities: [],
            recommendations: [],
          },
        ],
      },
      hass: {
        locale: { language: "en" },
        states: {
          "sensor.alpha_status": { state: "optimal", attributes: { is_lights_on: true } },
          "sensor.z1_ph": { state: "4.8", attributes: {} },
        },
        callWS: async <T = unknown>() => ({}) as T,
      },
      settle: false,
    });
    registerCleanup(() => card.remove());
    await waitForTabReady(card);
    const root = card.shadowRoot!;

    // 1. Diagnostics live pH chip honors hydrated custom substrate corridor (4.5–5.0 -> ok at 4.8).
    const phChip = root.querySelector<HTMLElement>(
      '[data-live-slot="diag-live"] [data-entity-id="sensor.z1_ph"]',
    );
    expect(phChip).not.toBeNull();
    expect(phChip?.getAttribute("data-tone")).toBe("is-ok");

    // 2. Diagnostics search selection focuses the newly selected symptom button.
    const diagSearch = root.getElementById("in-diag-search") as HTMLInputElement;
    diagSearch.value = "botrytis";
    diagSearch.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>("[data-diag-search-hit]")?.click();
    await settle(card);
    expect(root.activeElement?.getAttribute("data-symptom")).toBe("botrytis");

    // 3. Clicking internal chapter link moves focus to the deep-linked chapter's `.chapter-heading`.
    const chapterBtn = root.querySelector<HTMLButtonElement>(
      "button.diag-chapter-link[data-open-chapter]",
    );
    expect(chapterBtn).not.toBeNull();
    const expectedChapterNum = chapterBtn!.getAttribute("data-open-chapter");
    chapterBtn!.click();
    await waitForTabReady(card);
    const focusedHeading = root.activeElement as HTMLElement | null;
    expect(focusedHeading?.classList.contains("chapter-heading")).toBe(true);
    expect(focusedHeading?.closest<HTMLElement>("[data-chapter-num]")?.dataset.chapterNum).toBe(
      expectedChapterNum,
    );

    // 4. Setup tab scopes multi-tent reports via forwarded `activeStatusEntityId` even when growbox name changed,
    //    and scrolling to a recommendation focuses the highlighted `<li>` with tabindex="-1".
    root.getElementById("tab-setup")?.click();
    await waitForTabReady(card);
    const reports = root.querySelectorAll(".setup-report");
    expect(reports).toHaveLength(1);
    expect(reports[0].textContent).toContain("Legacy Alpha Name");

    stubReducedMotion(true);
    const recTarget = root.getElementById("rec-0-add_leak")!;
    const scrollSpy = vi.fn();
    recTarget.scrollIntoView = scrollSpy;
    root.querySelector<HTMLButtonElement>('[data-scroll-rec="rec-0-add_leak"]')?.click();
    await settle(card);
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "auto", block: "center" });
    expect(recTarget.getAttribute("tabindex")).toBe("-1");
    expect(root.activeElement).toBe(recTarget);
  });
});
