/**
 * Comprehensive unit, accessibility, keyboard/IME, security, dark-period guard,
 * and resilience tests for `frontend/src/cards/field_guide/tabs/ai_check.ts`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import type { FieldGuideAiController } from "../src/cards/field_guide/ai_controller.ts";
import {
  type AiCheckTabActions,
  type AiCheckTabArgs,
  renderAiCheckTab,
  TAB_STYLES,
} from "../src/cards/field_guide/tabs/ai_check.ts";
import { AI_CHECK_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_ai_check.ts";
import type {
  AiChatMessage,
  AiPhotoDraft,
  FieldGuideLocale,
  LiveTentReading,
  TentAiState,
  TriageSymptom,
} from "../src/cards/field_guide/types.ts";
import type { TentContext } from "../src/types.ts";

const LOCALE_DIR = path.resolve(
  import.meta.dirname,
  "../../custom_components/kraut_control/locale/field_guide",
);
const EN_LOCALE = JSON.parse(
  fs.readFileSync(path.join(LOCALE_DIR, "en.json"), "utf8"),
) as FieldGuideLocale;
const DE_LOCALE = JSON.parse(
  fs.readFileSync(path.join(LOCALE_DIR, "de.json"), "utf8"),
) as FieldGuideLocale;

function makeState(overrides: Partial<TentAiState> = {}): TentAiState {
  return {
    focus: "",
    followupText: "",
    busy: false,
    result: null,
    messages: [],
    frozenContext: null,
    refreshContext: false,
    turnCount: 0,
    maxTurns: 6,
    error: null,
    photoError: null,
    selectedSections: null,
    cameraScope: "primary",
    photos: [],
    lastRunPhotos: [],
    saveOpen: false,
    saveMode: "latest",
    saveTargetMessageId: null,
    saveTitle: "",
    saveCameraPhoto: false,
    saveUploadedPhotos: false,
    saving: false,
    saveError: null,
    savedEntry: null,
    savedCurrentThread: false,
    ...overrides,
  };
}

function makeCtx(overrides: Partial<TentContext> = {}): TentContext {
  return {
    entry_id: "tent-1",
    name: "Flower Tent",
    phase: "early_flower",
    genetics: "photoperiod",
    is_lights_on: true,
    ai_task_entity: "ai_task.local_llm",
    ai_sections: ["live_climate", "statistics", "hardware", "camera", "energy"],
    camera_count: 1,
    can_capture_snapshot_now: true,
    dark_period_light_leak_guard: true,
    entities: { status: "sensor.flower_status" },
    ...overrides,
  };
}

function makeLive(overrides: Partial<LiveTentReading> = {}): LiveTentReading {
  return {
    temp: 24.5,
    rh: 52,
    vpd: 1.2,
    dpSpread: 6.0,
    condRisk: false,
    dli: 38,
    ppfd: 780,
    dryingEq: null,
    roomTemp: 21,
    roomRh: 45,
    isLightsOn: true,
    statusState: "optimal",
    leafOffset: -1.5,
    hoursOn: 12,
    zones: [],
    jars: [],
    tentName: "Flower Tent",
    ...overrides,
  };
}

interface MockAiCtrlBundle {
  ctrl: FieldGuideAiController;
  state: TentAiState;
  spies: {
    setFocus: ReturnType<typeof vi.fn>;
    setFollowupText: ReturnType<typeof vi.fn>;
    setRefreshContext: ReturnType<typeof vi.fn>;
    setCameraScope: ReturnType<typeof vi.fn>;
    setSourcesOpen: ReturnType<typeof vi.fn>;
    toggleSection: ReturnType<typeof vi.fn>;
    resetSections: ReturnType<typeof vi.fn>;
    addPhotos: ReturnType<typeof vi.fn>;
    clearPhotoError: ReturnType<typeof vi.fn>;
    removePhoto: ReturnType<typeof vi.fn>;
    copyResult: ReturnType<typeof vi.fn>;
    clearResult: ReturnType<typeof vi.fn>;
    cancelRequest: ReturnType<typeof vi.fn>;
    cancelSave: ReturnType<typeof vi.fn>;
    openSavePanel: ReturnType<typeof vi.fn>;
    closeSavePanel: ReturnType<typeof vi.fn>;
    setSaveMode: ReturnType<typeof vi.fn>;
    setSaveTitle: ReturnType<typeof vi.fn>;
    setSaveCameraPhoto: ReturnType<typeof vi.fn>;
    setSaveUploadedPhotos: ReturnType<typeof vi.fn>;
    saveToJournal: ReturnType<typeof vi.fn>;
    sendFollowup: ReturnType<typeof vi.fn>;
  };
}

function makeMockCtrl(
  stateOverrides: Partial<TentAiState> = {},
  ctrlOverrides: {
    sourcesOpen?: boolean;
    copied?: boolean;
    copiedMessageId?: string | null;
  } = {},
): MockAiCtrlBundle {
  const state = makeState(stateOverrides);
  const spies = {
    setFocus: vi.fn((_ctx: TentContext, val: string) => {
      state.focus = val;
    }),
    setFollowupText: vi.fn((_ctx: TentContext, val: string) => {
      state.followupText = val;
    }),
    setRefreshContext: vi.fn((_ctx: TentContext, val: boolean) => {
      state.refreshContext = val;
    }),
    setCameraScope: vi.fn((_ctx: TentContext, scope: "primary" | "all") => {
      state.cameraScope = scope;
    }),
    setSourcesOpen: vi.fn(),
    toggleSection: vi.fn(),
    resetSections: vi.fn(),
    addPhotos: vi.fn(async () => undefined),
    clearPhotoError: vi.fn(),
    removePhoto: vi.fn(),
    copyResult: vi.fn(async () => true),
    clearResult: vi.fn(),
    cancelRequest: vi.fn(),
    cancelSave: vi.fn(),
    openSavePanel: vi.fn(),
    closeSavePanel: vi.fn(),
    setSaveMode: vi.fn(),
    setSaveTitle: vi.fn((_ctx: TentContext, val: string) => {
      state.saveTitle = val;
    }),
    setSaveCameraPhoto: vi.fn(),
    setSaveUploadedPhotos: vi.fn(),
    saveToJournal: vi.fn(async () => undefined),
    sendFollowup: vi.fn(async () => undefined),
  };
  const ctrl = {
    sourcesOpen: ctrlOverrides.sourcesOpen ?? false,
    copied: ctrlOverrides.copied ?? false,
    copiedMessageId: ctrlOverrides.copiedMessageId ?? null,
    stateFor: () => state,
    ...spies,
  } as unknown as FieldGuideAiController;
  return { ctrl, state, spies };
}

function makeActions(overrides: Partial<AiCheckTabActions> = {}): AiCheckTabActions {
  return {
    onRunAiCheck: vi.fn(),
    onFocusId: vi.fn(),
    onFocusSelectors: vi.fn(),
    onOpenJournalView: vi.fn(),
    ...overrides,
  };
}

function renderTab(
  overrides: Partial<AiCheckTabArgs> = {},
  ctrlBundle?: MockAiCtrlBundle,
): {
  host: HTMLDivElement;
  result: TemplateResult;
  actions: AiCheckTabActions;
  bundle: MockAiCtrlBundle;
} {
  const bundle = ctrlBundle ?? makeMockCtrl();
  const actions = overrides.actions ?? makeActions();
  const args: AiCheckTabArgs = {
    loc: EN_LOCALE,
    activeCtx: makeCtx(),
    live: makeLive(),
    aiCtrl: bundle.ctrl,
    activeSymptom: null,
    ...overrides,
    actions,
  };
  const result = renderAiCheckTab(args);
  const host = document.createElement("div");
  render(result, host);
  return { host, result, actions, bundle };
}

function makePhoto(overrides: Partial<AiPhotoDraft> = {}): AiPhotoDraft {
  return {
    id: "img-1",
    name: "leaf.jpg",
    previewUrl: "data:image/jpeg;base64,AAAA",
    base64: "AAAA",
    mimeType: "image/jpeg",
    ...overrides,
  };
}

function makeSymptom(overrides: Partial<TriageSymptom> = {}): TriageSymptom {
  return {
    id: "ca_def",
    label: "Rusty brown spots",
    cause: "Calcium (Ca) deficiency",
    tag: "Immobile",
    why: "Low VPD",
    check: ["Check VPD"],
    action: "Adjust VPD",
    chapter: "06-nutrients-ph-and-ec.md",
    ...overrides,
  };
}

describe("field_guide/tabs/ai_check.ts exports, empty setup state, and source invariants", () => {
  it("re-exports AI_CHECK_TAB_STYLES as TAB_STYLES and keeps source free of non-null assertions and as any", () => {
    expect(TAB_STYLES).toBe(AI_CHECK_TAB_STYLES);
    const tabDir = path.resolve(import.meta.dirname, "../src/cards/field_guide/tabs");
    const src = ["ai_check.ts", "ai_check_shared.ts", "ai_check_composer.ts", "ai_check_results.ts"]
      .map((f) => fs.readFileSync(path.join(tabDir, f), "utf8"))
      .join("\n");
    expect(src).not.toMatch(/\bas\s+any\b/);
    // No TypeScript postfix non-null assertions on identifiers/properties/calls.
    expect(src).not.toMatch(/[a-zA-Z0-9_)\]]!(?!=)/);
    expect(src).toContain('from "../ai_controller.ts"');
    expect(src).toContain("CameraSkippedReason");
  });

  it("renders semantic empty setup state for null, blank entity, or missing status and interpolates $ safely", () => {
    const onOpenAiSettings = vi.fn();
    const { host: nullHost } = renderTab({
      activeCtx: null,
      actions: makeActions({ onOpenAiSettings, aiSetupCtaKind: "settings" }),
    });
    const emptySec = nullHost.querySelector("section.ai-empty-box");
    assert.ok(emptySec);
    const heading = emptySec.querySelector(".ai-empty-title");
    assert.ok(heading);
    expect(heading.getAttribute("role")).toBe("heading");
    expect(heading.getAttribute("aria-level")).toBe("3");
    expect(emptySec.textContent).toContain("Growbox");

    const settingsBtn = emptySec.querySelector<HTMLButtonElement>('[data-ai-open-settings="true"]');
    assert.ok(settingsBtn);
    expect(settingsBtn.getAttribute("data-ai-setup-target")).toBe("settings");
    expect(settingsBtn.querySelector(".kc-drill-icon")?.getAttribute("icon")).toBe(
      "mdi:chevron-right",
    );
    settingsBtn.click();
    expect(onOpenAiSettings).toHaveBeenCalledTimes(1);

    // Dollar-sign tent name and unknown/prototype placeholder tokens in template stay intact
    const { host: dollarHost } = renderTab({
      loc: {
        ...EN_LOCALE,
        ui: {
          ...EN_LOCALE.ui,
          ai_setup_hint: "Enable AI for {tent} ({toString} {unknown}).",
        },
      },
      activeCtx: makeCtx({
        name: "Tent $$1 $& $'",
        ai_task_entity: "   ",
      }),
      actions: makeActions({ onOpenAiSettings, aiSetupCtaKind: "integration" }),
    });
    expect(dollarHost.querySelector(".ai-empty-body")?.textContent).toContain(
      "Enable AI for Tent $$1 $& $' ({toString} {unknown}).",
    );
    const integBtn = dollarHost.querySelector<HTMLButtonElement>('[data-ai-open-settings="true"]');
    assert.ok(integBtn);
    expect(integBtn.getAttribute("data-ai-setup-target")).toBe("integration");
    expect(integBtn.querySelector(".kc-drill-icon")?.getAttribute("icon")).toBe("mdi:open-in-new");

    // Whitespace-only status entity and omitted CTA hides action button
    const { host: noStatusHost } = renderTab({
      activeCtx: makeCtx({
        name: "   ",
        entities: { status: "   " },
      }),
      actions: makeActions(),
    });
    expect(noStatusHost.querySelector(".ai-empty-body")?.textContent).toContain("Growbox");
    expect(noStatusHost.querySelector('[data-ai-open-settings="true"]')).toBeNull();

    // Missing entities object altogether also routes to empty state cleanly
    const { host: noEntitiesHost } = renderTab({
      activeCtx: makeCtx({ entities: undefined }),
    });
    expect(noEntitiesHost.querySelector("section.ai-empty-box")).not.toBeNull();
  });

  it("falls back cleanly when locale ui strings are stripped or missing", () => {
    const strippedLoc = {
      ...EN_LOCALE,
      ui: undefined as unknown as FieldGuideLocale["ui"],
    };
    const { host: emptyHost } = renderTab({
      loc: strippedLoc,
      activeCtx: null,
      actions: makeActions({ onOpenAiSettings: vi.fn(), aiSetupCtaKind: "integration" }),
    });
    expect(emptyHost.querySelector(".ai-empty-title")?.textContent).toContain("AI Grow Check");
    expect(emptyHost.querySelector('[data-ai-open-settings="true"]')?.textContent).toContain(
      "Open integration",
    );

    const { host: activeHost } = renderTab({
      loc: strippedLoc,
      activeCtx: makeCtx({ camera_count: 2 }),
      actions: makeActions(),
    });
    expect(activeHost.querySelector(".ai-context-label")?.textContent?.trim()).toBe(
      "AI Grow Check",
    );
    expect(activeHost.querySelector("#btn-ai-sources")?.textContent).toContain("Data: All (5/5)");
  });
});

describe("field_guide/tabs/ai_check.ts turn-1 composer, prompt chips, IME enter-to-submit, and live bindings", () => {
  it("renders prompt chips for flowering, drying, curing, uploaded photos, and $-safe symptoms with prototype safety", () => {
    const bundle = makeMockCtrl({ photos: [makePhoto()] });
    const { host } = renderTab(
      {
        activeCtx: makeCtx({
          phase: "drying",
          ai_sections: ["live_climate", "statistics", "hardware", "energy"],
        }),
        activeSymptom: makeSymptom({ id: "   ", cause: "Mg $$1 $& deficiency" }),
      },
      bundle,
    );

    const chipGroup = host.querySelector('.ai-chips-row[role="group"]');
    assert.ok(chipGroup);
    expect(chipGroup.getAttribute("aria-label")).toBe("Quick prompts");
    expect(host.querySelector('[data-ai-chip="overall"]')).not.toBeNull();
    expect(host.querySelector('[data-ai-chip="climate"]')).not.toBeNull();
    // leaf_photo appears because photoCount > 0 even without camera section
    expect(host.querySelector('[data-ai-chip="leaf_photo"]')).not.toBeNull();
    expect(host.querySelector('[data-ai-chip="drying"]')).not.toBeNull();
    expect(host.querySelector('[data-ai-chip="phase"]')).toBeNull();
    expect(host.querySelector('[data-ai-chip="energy"]')).not.toBeNull();

    const symChip = host.querySelector<HTMLButtonElement>('[data-ai-chip="symptom_active"]');
    assert.ok(symChip);
    expect(symChip.textContent).toContain("Check: Mg $$1 $& deficiency");

    // Curing phase also uses drying chip; missing symptom cause omits symptom chip
    const { host: curingHost } = renderTab({
      activeCtx: makeCtx({
        phase: "curing",
        ai_sections: ["live_climate", "statistics", "hardware"],
      }),
      activeSymptom: makeSymptom({ cause: "   " }),
    });
    expect(curingHost.querySelector('[data-ai-chip="drying"]')).not.toBeNull();
    expect(curingHost.querySelector('[data-ai-chip="leaf_photo"]')).toBeNull();
    expect(curingHost.querySelector('[data-ai-chip="energy"]')).toBeNull();
    expect(curingHost.querySelector('[data-ai-chip^="symptom_"]')).toBeNull();

    // Inherited prototype keys on ai_prompts are ignored
    const protoPrompts = Object.create({
      overall_label: "Inherited",
      overall_text: "Should be ignored",
    }) as FieldGuideLocale["ui"]["ai_prompts"];
    const { host: protoHost } = renderTab({
      loc: { ...EN_LOCALE, ui: { ...EN_LOCALE.ui, ai_prompts: protoPrompts } },
    });
    expect(protoHost.querySelector(".ai-chips-row")).toBeNull();
    expect(protoHost.querySelector(".ai-context-label")?.textContent?.trim()).toBe("AI Grow Check");
  });

  it("toggles prompt chips, clears focus, enforces IME-safe Enter submit, and resyncs textarea via live()", () => {
    const bundle = makeMockCtrl({ focus: "Check tips" });
    const actions = makeActions();
    const ctx = makeCtx();
    const args: AiCheckTabArgs = {
      loc: EN_LOCALE,
      activeCtx: ctx,
      live: makeLive(),
      aiCtrl: bundle.ctrl,
      activeSymptom: null,
      actions,
    };
    const host = document.createElement("div");
    render(renderAiCheckTab(args), host);

    const textarea = host.querySelector<HTMLTextAreaElement>("#in-ai-focus");
    assert.ok(textarea);
    expect(textarea.value).toBe("Check tips");

    // Simulate DOM value drift when controller rejects edit -> re-render with live() snaps DOM back
    textarea.value = "Drifted draft";
    render(renderAiCheckTab(args), host);
    expect(textarea.value).toBe("Check tips");

    // Typing updates focus through controller
    textarea.value = "Night RH check";
    textarea.dispatchEvent(new Event("input"));
    expect(bundle.spies.setFocus).toHaveBeenCalledWith(ctx, "Night RH check");

    // Clear button resets focus and returns focus to #in-ai-focus
    const clearBtn = host.querySelector<HTMLButtonElement>("[data-ai-clear-focus]");
    assert.ok(clearBtn);
    clearBtn.click();
    expect(bundle.spies.setFocus).toHaveBeenLastCalledWith(ctx, "");
    expect(actions.onFocusId).toHaveBeenCalledWith("in-ai-focus");

    // Chip click fills focus and focuses textarea; re-rendering reflects active/aria-pressed="true";
    // clicking same chip clears focus without refocusing
    const overallChip = host.querySelector<HTMLButtonElement>('[data-ai-chip="overall"]');
    assert.ok(overallChip);
    overallChip.click();
    expect(bundle.spies.setFocus).toHaveBeenLastCalledWith(
      ctx,
      EN_LOCALE.ui.ai_prompts.overall_text,
    );
    render(renderAiCheckTab(args), host);
    expect(overallChip.classList.contains("active")).toBe(true);
    expect(overallChip.getAttribute("aria-pressed")).toBe("true");
    const focusCallsAfterFill = (actions.onFocusId as ReturnType<typeof vi.fn>).mock.calls.length;
    overallChip.click();
    expect(bundle.spies.setFocus).toHaveBeenLastCalledWith(ctx, "");
    expect((actions.onFocusId as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      focusCallsAfterFill,
    );

    // Non-Enter, modified Enter, defaultPrevented, isComposing, and Safari keyCode 229 do NOT submit
    for (const init of [
      { key: "a" },
      { key: "Enter", shiftKey: true },
      { key: "Enter", altKey: true },
      { key: "Enter", ctrlKey: true },
      { key: "Enter", metaKey: true },
      { key: "Enter", isComposing: true },
    ]) {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init }));
    }
    const safariImeEv = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    Object.defineProperty(safariImeEv, "keyCode", { value: 229 });
    textarea.dispatchEvent(safariImeEv);

    const prePrevented = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    prePrevented.preventDefault();
    textarea.dispatchEvent(prePrevented);
    expect(actions.onRunAiCheck).not.toHaveBeenCalled();

    // Plain Enter submits and prevents default newline
    const plainEnter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    textarea.dispatchEvent(plainEnter);
    expect(plainEnter.defaultPrevented).toBe(true);
    expect(actions.onRunAiCheck).toHaveBeenCalledTimes(1);

    // Form submit also triggers onRunAiCheck
    const form = host.querySelector<HTMLFormElement>("#form-ai-check");
    assert.ok(form);
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(actions.onRunAiCheck).toHaveBeenCalledTimes(2);
  });

  it("blocks composer submit and chip clicks while busy or saving", () => {
    const busyBundle = makeMockCtrl({ busy: true, focus: "In flight" });
    const { host: busyHost, actions: busyActions } = renderTab({}, busyBundle);
    expect(busyHost.querySelector("[data-ai-clear-focus]")).toBeNull();
    expect(busyHost.querySelector<HTMLButtonElement>("#btn-run-ai")?.textContent).toContain(
      "Analyzing telemetry",
    );
    const busyChip = busyHost.querySelector<HTMLButtonElement>('[data-ai-chip="overall"]');
    assert.ok(busyChip);
    expect(busyChip.disabled).toBe(true);
    busyChip.disabled = false;
    busyChip.click();
    expect(busyBundle.spies.setFocus).not.toHaveBeenCalled();
    busyHost
      .querySelector<HTMLFormElement>("#form-ai-check")
      ?.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(busyActions.onRunAiCheck).not.toHaveBeenCalled();

    const savingBundle = makeMockCtrl({ saving: true });
    const { host: savingHost, actions: savingActions } = renderTab({}, savingBundle);
    const savingChip = savingHost.querySelector<HTMLButtonElement>('[data-ai-chip="overall"]');
    assert.ok(savingChip);
    savingChip.disabled = false;
    savingChip.click();
    expect(savingBundle.spies.setFocus).not.toHaveBeenCalled();
    savingHost
      .querySelector<HTMLFormElement>("#form-ai-check")
      ?.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(savingActions.onRunAiCheck).not.toHaveBeenCalled();
  });
});

describe("field_guide/tabs/ai_check.ts sources drawer, camera scope, and photo uploads", () => {
  it("renders prototype-safe source labels, disabled state, Escape handling, reset button, and DE dash label", () => {
    const bundle = makeMockCtrl(
      {
        selectedSections: ["live_climate"],
        busy: true,
      },
      { sourcesOpen: true },
    );
    const ctx = makeCtx({
      ai_sections: ["live_climate", "custom_metric"],
    });
    const { host } = renderTab({ loc: DE_LOCALE, activeCtx: ctx }, bundle);

    const sourcesBtn = host.querySelector<HTMLButtonElement>("#btn-ai-sources");
    assert.ok(sourcesBtn);
    expect(sourcesBtn.getAttribute("aria-expanded")).toBe("true");
    expect(sourcesBtn.getAttribute("aria-controls")).toBe("ai-sources-drawer");
    expect(sourcesBtn.getAttribute("aria-label")).toContain("Daten: 1/2 – Kontext-Datenquellen");

    const drawer = host.querySelector<HTMLElement>("#ai-sources-drawer");
    assert.ok(drawer);
    expect(drawer.getAttribute("aria-labelledby")).toBe("ai-sources-drawer-title");
    const title = drawer.querySelector("#ai-sources-drawer-title");
    assert.ok(title);
    expect(title.getAttribute("role")).toBe("heading");
    expect(title.getAttribute("aria-level")).toBe("4");

    // Disabled checkboxes & reset button match :has(input:disabled) when busy
    const checkboxes = Array.from(
      drawer.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-ai-section]'),
    );
    expect(checkboxes.length).toBe(2);
    expect(checkboxes.every((cb) => cb.disabled)).toBe(true);
    expect(drawer.querySelector<HTMLButtonElement>("[data-ai-sources-reset]")?.disabled).toBe(true);
    // Unknown section falls back to raw section token safely
    expect(drawer.textContent).toContain("custom_metric");
    expect(drawer.textContent).toContain("Live-Klima & Zielwerte");

    // Toggle sources button while idle, click checkbox, reset, non-Escape key, Escape, and close button
    const idleBundle = makeMockCtrl({ selectedSections: ["live_climate"] }, { sourcesOpen: true });
    const { host: idleHost, actions: idleActions } = renderTab({ activeCtx: ctx }, idleBundle);
    idleHost.querySelector<HTMLButtonElement>("#btn-ai-sources")?.click();
    expect(idleBundle.spies.setSourcesOpen).toHaveBeenCalledWith(false);

    const cb = idleHost.querySelector<HTMLInputElement>('input[data-ai-section="custom_metric"]');
    assert.ok(cb);
    cb.dispatchEvent(new Event("change"));
    expect(idleBundle.spies.toggleSection).toHaveBeenCalledWith(ctx, "custom_metric");

    idleHost.querySelector<HTMLButtonElement>("[data-ai-sources-reset]")?.click();
    expect(idleBundle.spies.resetSections).toHaveBeenCalledWith(ctx);

    const idleDrawer = idleHost.querySelector<HTMLElement>("#ai-sources-drawer");
    assert.ok(idleDrawer);
    idleDrawer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(idleActions.onFocusId).not.toHaveBeenCalled();

    const escEv = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
    const stopSpy = vi.spyOn(escEv, "stopPropagation");
    idleDrawer.dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(true);
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(idleActions.onFocusId).toHaveBeenCalledWith("btn-ai-sources");

    // Inherited prototype property on ai_sources is ignored (falls back to key name)
    const protoSources = Object.create({
      custom_metric: "Prototype Polluted Label",
    }) as FieldGuideLocale["ui"]["ai_sources"];
    const { host: protoHost } = renderTab(
      {
        loc: { ...EN_LOCALE, ui: { ...EN_LOCALE.ui, ai_sources: protoSources } },
        activeCtx: ctx,
      },
      makeMockCtrl({ selectedSections: null }, { sourcesOpen: true }),
    );
    expect(protoHost.querySelector("#ai-sources-drawer")?.textContent).not.toContain(
      "Prototype Polluted Label",
    );
    expect(protoHost.querySelector("#ai-sources-drawer")?.textContent).toContain("custom_metric");
    expect(protoHost.querySelector("[data-ai-sources-reset]")).toBeNull();
  });

  it("guards finite non-negative camera_count for multi-camera scope and toggles primary/all", () => {
    for (const badCount of [0, 1, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { host } = renderTab({ activeCtx: makeCtx({ camera_count: badCount }) });
      expect(host.querySelector('[data-ai-camera-scope="true"]')).toBeNull();
    }

    // Float camera_count truncates cleanly to integer 2
    const bundle = makeMockCtrl({ cameraScope: "all" });
    const ctx = makeCtx({ camera_count: 2.9 });
    const { host } = renderTab({ activeCtx: ctx }, bundle);
    const scopeRow = host.querySelector('[data-ai-camera-scope="true"]');
    assert.ok(scopeRow);
    const primaryBtn = scopeRow.querySelector<HTMLButtonElement>('[data-ai-cam-scope="primary"]');
    const allBtn = scopeRow.querySelector<HTMLButtonElement>('[data-ai-cam-scope="all"]');
    assert.ok(primaryBtn && allBtn);
    expect(primaryBtn.getAttribute("aria-pressed")).toBe("false");
    expect(allBtn.getAttribute("aria-pressed")).toBe("true");
    expect(allBtn.textContent?.trim()).toBe("All cameras (2)");

    primaryBtn.click();
    expect(bundle.spies.setCameraScope).toHaveBeenCalledWith(ctx, "primary");
    allBtn.click();
    expect(bundle.spies.setCameraScope).toHaveBeenCalledWith(ctx, "all");
  });

  it("binds ?disabled on #in-ai-photos, validates safe preview URLs, and handles photo remove/error dismiss", () => {
    const validPhotos: AiPhotoDraft[] = [
      makePhoto({
        id: "p1",
        name: "canopy.png",
        previewUrl: "data:image/png;charset=utf-8;base64,iVBORw0K",
      }),
      makePhoto({
        id: "p2",
        name: "   ",
        previewUrl: "blob:https://ha.local/abc-123",
      }),
    ];
    const bundle = makeMockCtrl({
      photos: validPhotos,
      photoError: "Unsupported image type",
    });
    const ctx = makeCtx();
    const { host } = renderTab({ activeCtx: ctx }, bundle);

    const fileInput = host.querySelector<HTMLInputElement>("#in-ai-photos");
    const photoBtn = host.querySelector<HTMLButtonElement>("#btn-ai-photo");
    assert.ok(fileInput && photoBtn);
    expect(fileInput.disabled).toBe(false);
    expect(fileInput.getAttribute("aria-label")).toBe(EN_LOCALE.ui.ai_photo_btn_title);

    // Clicking #btn-ai-photo forwards click to sibling #in-ai-photos even in detached DOM
    const clickSpy = vi.fn();
    fileInput.click = clickSpy;
    photoBtn.click();
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // If #in-ai-photos is disabled or missing, clicking #btn-ai-photo is a safe no-op
    fileInput.disabled = true;
    photoBtn.click();
    expect(clickSpy).toHaveBeenCalledTimes(1);
    fileInput.disabled = false;

    // Empty change event is a no-op; non-empty files calls addPhotos and clears input value
    Object.defineProperty(fileInput, "files", { value: [], configurable: true });
    fileInput.dispatchEvent(new Event("change"));
    expect(bundle.spies.addPhotos).not.toHaveBeenCalled();

    const sampleFile = new File(["jpg"], "a.jpg", { type: "image/jpeg" });
    Object.defineProperty(fileInput, "files", { value: [sampleFile], configurable: true });
    fileInput.dispatchEvent(new Event("change"));
    expect(bundle.spies.addPhotos).toHaveBeenCalledTimes(1);

    // Valid raster & blob previews render <img>; blank name falls back to "photo"
    const imgs = host.querySelectorAll<HTMLImageElement>(".ai-photo-thumb img");
    expect(imgs.length).toBe(2);
    expect(imgs[0].getAttribute("src")).toBe("data:image/png;charset=utf-8;base64,iVBORw0K");
    expect(imgs[1].getAttribute("src")).toBe("blob:https://ha.local/abc-123");
    expect(imgs[1].getAttribute("alt")).toBe("photo");

    // Remove photo and dismiss photo error banner
    host.querySelector<HTMLButtonElement>(".ai-photo-remove")?.click();
    expect(bundle.spies.removePhoto).toHaveBeenCalledWith(ctx, "p1");
    host.querySelector<HTMLButtonElement>("[data-ai-dismiss-photo-error]")?.click();
    expect(bundle.spies.clearPhotoError).toHaveBeenCalledWith(ctx);

    // Detached button click without .ai-tools-group does not throw
    photoBtn.remove();
    photoBtn.click();

    // Unsafe preview URLs (SVG, HTML, javascript:, https:, control chars) fail closed without <img>
    const unsafeBundle = makeMockCtrl({
      photos: [
        makePhoto({ id: "u1", previewUrl: "javascript:alert(1)" }),
        makePhoto({ id: "u2", previewUrl: "data:image/svg+xml;base64,PHN2Zz4=" }),
        makePhoto({ id: "u3", previewUrl: "data:image/jpeg;base64,AA\nAA" }),
      ],
    });
    const { host: unsafeHost } = renderTab({}, unsafeBundle);
    expect(unsafeHost.querySelectorAll(".ai-photo-thumb img").length).toBe(0);
    expect(
      unsafeHost.querySelectorAll(".ai-photo-thumb ha-icon[icon='mdi:image-off-outline']").length,
    ).toBe(3);
    // 3 photos hits AI_MAX_PHOTOS -> disables both #in-ai-photos and #btn-ai-photo
    expect(unsafeHost.querySelector<HTMLInputElement>("#in-ai-photos")?.disabled).toBe(true);
    expect(unsafeHost.querySelector<HTMLButtonElement>("#btn-ai-photo")?.disabled).toBe(true);
  });
});

describe("field_guide/tabs/ai_check.ts conversation thread, camera metadata, Markdown XSS, and follow-ups", () => {
  it("renders log thread, kc-chip on ai-general-pill, narrowed CameraSkippedReason badges, and finite counts", () => {
    const cases: Array<{
      msg: Partial<AiChatMessage>;
      expectedText: string;
      expectedIcon: string;
      expectedTone?: string;
    }> = [
      {
        msg: { cameraAttached: true, cameraCountAttached: 1 },
        expectedText: "Lights-on photo attached",
        expectedIcon: "mdi:camera-outline",
        expectedTone: "is-ok",
      },
      {
        msg: { cameraAttached: true, cameraCountAttached: 3.9 },
        expectedText: "3 lights-on photos attached",
        expectedIcon: "mdi:camera-outline",
        expectedTone: "is-ok",
      },
      {
        msg: { cameraAttached: true, cameraCountAttached: Number.POSITIVE_INFINITY },
        expectedText: "Lights-on photo attached",
        expectedIcon: "mdi:camera-outline",
        expectedTone: "is-ok",
      },
      {
        msg: { cameraAttached: false, cameraSkippedReason: " DARK_PERIOD_GUARD " },
        expectedText: "Dark period — photo skipped",
        expectedIcon: "mdi:weather-night",
        expectedTone: "is-night",
      },
      {
        msg: { cameraAttached: false, cameraSkippedReason: "disabled" },
        expectedText: "Tent camera excluded",
        expectedIcon: "mdi:camera-off-outline",
      },
      {
        msg: { cameraAttached: false, cameraSkippedReason: "camera_unavailable" },
        expectedText: "Tent camera unavailable — skipped",
        expectedIcon: "mdi:camera-off-outline",
      },
      {
        msg: { cameraAttached: false, cameraSkippedReason: "no_camera" },
        expectedText: "Telemetry only (no camera)",
        expectedIcon: "mdi:camera-off-outline",
      },
      {
        msg: { cameraAttached: false, cameraSkippedReason: "unexpected_reason" },
        expectedText: "Telemetry only (no camera)",
        expectedIcon: "mdi:camera-off-outline",
      },
    ];

    for (const item of cases) {
      const bundle = makeMockCtrl({
        turnCount: Number.NaN,
        maxTurns: -5,
        messages: [
          {
            id: "u1",
            role: "user",
            content: "",
            isGeneralCheck: true,
            timestamp: "2026-06-15T12:30:00Z",
            includedSections: ["live_climate", "hardware"],
            userPhotosAttached: 2.7,
            ...item.msg,
          },
          {
            id: "a1",
            role: "assistant",
            content:
              "### Heading\n\nSafe **bold** <script>evil()</script> [bad](javascript:alert(1))",
            timestamp: "2026-06-15T12:30:05Z",
          },
        ],
      });
      const { host } = renderTab({}, bundle);
      const thread = host.querySelector('[data-ai-thread="true"]');
      assert.ok(thread);
      expect(thread.getAttribute("role")).toBe("log");
      expect(thread.getAttribute("aria-live")).toBe("polite");
      // Invalid turnCount/maxTurns fall back to 1 of 6
      expect(host.querySelector(".ai-context-label")?.textContent?.trim()).toBe("Turn 1 of 6");

      const generalPill = host.querySelector(".ai-general-pill");
      assert.ok(generalPill);
      expect(generalPill.classList.contains("kc-chip")).toBe(true);
      expect(host.querySelector("time.ai-bubble-time")?.getAttribute("datetime")).toBe(
        "2026-06-15T12:30:00Z",
      );
      expect(host.querySelector(".ai-bubble-meta")?.textContent).toContain(item.expectedText);
      expect(host.querySelector(".ai-bubble-meta")?.textContent).toContain("+2 photo(s)");
      expect(
        host.querySelector(`.ai-bubble-meta ha-icon[icon="${item.expectedIcon}"]`),
      ).not.toBeNull();
      if (item.expectedTone) {
        expect(host.querySelector(`.ai-meta-chip.${item.expectedTone}`)).not.toBeNull();
      }
      // XSS neutralized in assistant markdown
      const md = host.querySelector(".ai-md");
      assert.ok(md);
      expect(md.querySelector("script")).toBeNull();
      expect(md.querySelector("a")).toBeNull();
    }
  });

  it("handles multi-turn numbering, fallback copy highlight, invalid timestamps, follow-ups, errors, and turn limits", () => {
    const messages: AiChatMessage[] = [
      {
        id: "u1",
        role: "user",
        content: "First question",
        timestamp: "not-a-date",
        userPhotosAttached: Number.POSITIVE_INFINITY,
      },
      {
        id: "a1",
        role: "assistant",
        content: "First answer",
        timestamp: "",
      },
      {
        id: "u2",
        role: "user",
        content: "Second question",
        timestamp: "",
        contextRefreshed: true,
      },
      {
        id: "a2",
        role: "assistant",
        content: "Second answer",
        timestamp: "",
      },
      {
        id: "u3",
        role: "user",
        content: "Third question",
        timestamp: "",
        contextRefreshed: false,
      },
      {
        id: "a3",
        role: "assistant",
        content: "   ",
        timestamp: "",
      },
    ];
    const bundle = makeMockCtrl(
      {
        messages,
        turnCount: 3,
        maxTurns: 6,
        followupText: "Ask more",
        refreshContext: true,
        error: "Provider timeout",
      },
      { copied: true, copiedMessageId: null },
    );
    const ctx = makeCtx();
    const { host, actions } = renderTab({ activeCtx: ctx }, bundle);

    // Invalid timestamp omits <time>
    expect(host.querySelector("time.ai-bubble-time")).toBeNull();
    // Non-finite userPhotosAttached omits photo badge
    expect(host.querySelector(".ai-bubble-meta")?.textContent).not.toContain("photo(s)");
    // Turn 2 refreshed vs turn 3 frozen badges
    const userBubbles = host.querySelectorAll('[data-ai-msg-role="user"]');
    expect(userBubbles[1].textContent).toContain("Live data refreshed");
    expect(userBubbles[2].textContent).toContain("Turn-1 telemetry");

    // Fallback copied highlight targets last assistant message (a3) when copiedMessageId is null
    const copyBtns = host.querySelectorAll<HTMLButtonElement>("[data-ai-copy]");
    expect(copyBtns[0].classList.contains("is-copied")).toBe(false);
    expect(copyBtns[0].getAttribute("aria-label")).toBe(`${EN_LOCALE.ui.ai_copy_btn} (#${1})`);
    expect(copyBtns[2].classList.contains("is-copied")).toBe(true);
    expect(copyBtns[2].getAttribute("aria-label")).toBe(`${EN_LOCALE.ui.ai_copied} (#${3})`);
    expect(copyBtns[2].disabled).toBe(true);

    // Empty assistant reply disables its single-save button
    const saveMsgBtns = host.querySelectorAll<HTMLButtonElement>("[data-ai-save-msg]");
    expect(saveMsgBtns[0].disabled).toBe(false);
    expect(saveMsgBtns[2].disabled).toBe(true);
    saveMsgBtns[0].click();
    expect(bundle.spies.openSavePanel).toHaveBeenCalledWith(ctx, "latest", "a1");
    expect(actions.onFocusId).toHaveBeenCalledWith("in-ai-save-title");

    // Copy button invokes copyResult
    copyBtns[0].click();
    expect(bundle.spies.copyResult).toHaveBeenCalledWith(ctx, "a1");

    // Retry error in thread calls sendFollowup
    host.querySelector<HTMLButtonElement>("[data-ai-retry]")?.click();
    expect(bundle.spies.sendFollowup).toHaveBeenCalledWith(ctx);

    // Follow-up chip, textarea input, form submit, refresh checkbox
    host.querySelector<HTMLButtonElement>('[data-ai-followup-chip="first_check"]')?.click();
    expect(bundle.spies.sendFollowup).toHaveBeenCalledWith(
      ctx,
      EN_LOCALE.ui.ai_followups.first_check_text,
    );

    const followupInput = host.querySelector<HTMLTextAreaElement>("#in-ai-followup");
    assert.ok(followupInput);
    followupInput.value = "Check night VPD";
    followupInput.dispatchEvent(new Event("input"));
    expect(bundle.spies.setFollowupText).toHaveBeenCalledWith(ctx, "Check night VPD");

    host
      .querySelector<HTMLFormElement>('[data-ai-followup-form="true"]')
      ?.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(bundle.spies.sendFollowup).toHaveBeenCalledWith(ctx);

    const refreshCb = host.querySelector<HTMLInputElement>("[data-ai-refresh-context]");
    assert.ok(refreshCb);
    expect(refreshCb.checked).toBe(true);
    refreshCb.checked = false;
    refreshCb.dispatchEvent(new Event("change"));
    expect(bundle.spies.setRefreshContext).toHaveBeenCalledWith(ctx, false);

    // Header New chat clears result and restores focus to #in-ai-focus
    host.querySelector<HTMLButtonElement>("[data-ai-clear]")?.click();
    expect(bundle.spies.clearResult).toHaveBeenCalledWith(ctx);
    expect(actions.onFocusId).toHaveBeenCalledWith("in-ai-focus");

    // Exact copiedMessageId match highlights only that bubble
    const exactCopyBundle = makeMockCtrl(
      { messages: messages.slice(0, 2), turnCount: 1, maxTurns: 6 },
      { copied: true, copiedMessageId: "a1" },
    );
    const { host: exactHost } = renderTab({}, exactCopyBundle);
    const singleCopyBtn = exactHost.querySelector<HTMLButtonElement>('[data-ai-copy="a1"]');
    assert.ok(singleCopyBtn);
    expect(singleCopyBtn.classList.contains("is-copied")).toBe(true);
    expect(singleCopyBtn.getAttribute("aria-label")).toBe("Copied");

    // Turn-1 error retry calls actions.onRunAiCheck; busy loading box cancel calls cancelRequest
    const turn1ErrBundle = makeMockCtrl({ error: "Network failure" });
    const { host: errHost, actions: errActions } = renderTab({}, turn1ErrBundle);
    errHost.querySelector<HTMLButtonElement>("[data-ai-retry]")?.click();
    expect(errActions.onRunAiCheck).toHaveBeenCalledTimes(1);

    const loadingBundle = makeMockCtrl({ busy: true });
    const { host: loadHost } = renderTab({ activeCtx: ctx }, loadingBundle);
    expect(
      loadHost.querySelector('.ai-loading-box[role="status"][aria-busy="true"]'),
    ).not.toBeNull();
    loadHost.querySelector<HTMLButtonElement>("[data-ai-cancel]")?.click();
    expect(loadingBundle.spies.cancelRequest).toHaveBeenCalledWith(ctx);

    // Turn limit reached clamps overflow turnCount and renders limit banner with New chat
    const limitBundle = makeMockCtrl({
      messages: messages.slice(0, 2),
      turnCount: 99,
      maxTurns: 4,
    });
    const { host: limitHost, actions: limitActions } = renderTab({ activeCtx: ctx }, limitBundle);
    expect(limitHost.querySelector(".ai-context-label")?.textContent?.trim()).toBe("Turn 4 of 4");
    const limitBanner = limitHost.querySelector('[data-ai-limit-reached="true"]');
    assert.ok(limitBanner);
    expect(limitBanner.querySelector('[role="status"]')?.textContent).toContain("4 turns");
    limitBanner.querySelector<HTMLButtonElement>("[data-ai-new-chat-limit]")?.click();
    expect(limitBundle.spies.clearResult).toHaveBeenCalledWith(ctx);
    expect(limitActions.onFocusId).toHaveBeenCalledWith("in-ai-focus");

    // Stripped ai_followups (non-record and partial/prototype) omits follow-up chip group cleanly
    const partialFollowups = Object.create({
      first_check_label: "Inherited",
      first_check_text: "Ignored",
    }) as FieldGuideLocale["ui"]["ai_followups"];
    const { host: noFollowupChipsHost } = renderTab(
      {
        loc: { ...EN_LOCALE, ui: { ...EN_LOCALE.ui, ai_followups: partialFollowups } },
      },
      makeMockCtrl({ messages: messages.slice(0, 2), turnCount: 1 }),
    );
    expect(noFollowupChipsHost.querySelector(".ai-chips-row")).toBeNull();

    // Non-array messages/photos and non-string focus in corrupted state degrade safely
    const corruptBundle = makeMockCtrl({
      focus: 42 as unknown as string,
      messages: "corrupt" as unknown as AiChatMessage[],
      photos: "corrupt" as unknown as AiPhotoDraft[],
    });
    const { host: corruptHost } = renderTab({}, corruptBundle);
    expect(corruptHost.querySelector("#form-ai-check")).not.toBeNull();
    expect(corruptHost.querySelector<HTMLTextAreaElement>("#in-ai-focus")?.value).toBe("");
  });
});

describe("field_guide/tabs/ai_check.ts Save-to-Journal disclosure, dark-period guard, cancelable save, and last-saved bar", () => {
  const twoTurnMessages: AiChatMessage[] = [
    { id: "u1", role: "user", content: "Q1", timestamp: "" },
    { id: 'a"1', role: "assistant", content: "Answer 1", timestamp: "" },
    { id: "u2", role: "user", content: "Q2", timestamp: "" },
    { id: "a2", role: "assistant", content: "Answer 2", timestamp: "" },
  ];

  it("enforces dark-period guard on camera checkbox, binds upload opt-ins, and restores escaped focus on close", () => {
    const bundle = makeMockCtrl({
      messages: twoTurnMessages,
      turnCount: 2,
      saveOpen: true,
      saveMode: "latest",
      saveTargetMessageId: 'a"1',
      saveTitle: "VPD check",
      saveCameraPhoto: true,
      saveUploadedPhotos: false,
      saveError: "Disk full",
      lastRunPhotos: [makePhoto()],
    });
    const ctx = makeCtx({
      camera_count: 1,
      is_lights_on: false,
      can_capture_snapshot_now: true,
      dark_period_light_leak_guard: true,
    });
    // Dark period active -> fails closed even if stale payload claims can_capture_snapshot_now=true
    const { host, actions } = renderTab(
      { activeCtx: ctx, live: makeLive({ isLightsOn: false }) },
      bundle,
    );

    const panel = host.querySelector<HTMLElement>('[data-ai-save-panel="true"]');
    assert.ok(panel);
    expect(panel.getAttribute("aria-labelledby")).toBe("ai-save-panel-title");
    expect(panel.getAttribute("aria-busy")).toBeNull();
    expect(panel.querySelector('[data-ai-save-mode="latest"]')?.textContent?.trim()).toBe(
      "Selected answer",
    );

    const camCb = panel.querySelector<HTMLInputElement>("[data-ai-save-cam]");
    assert.ok(camCb);
    expect(camCb.disabled).toBe(true);
    expect(camCb.checked).toBe(false);
    expect(camCb.getAttribute("aria-describedby")).toBe("ai-save-cam-hint");
    expect(camCb.closest("label")?.classList.contains("is-disabled")).toBe(true);
    expect(panel.querySelector("#ai-save-cam-hint")?.textContent).toContain(
      "Blocked during dark period",
    );

    // Save error renders alert role
    expect(panel.querySelector('.kc-error-box[role="alert"]')?.textContent).toContain("Disk full");

    // Non-Escape key ignored; Escape closes panel & escapes special quote in target selector
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(bundle.spies.closeSavePanel).not.toHaveBeenCalled();

    const escEv = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
    panel.dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(true);
    expect(bundle.spies.closeSavePanel).toHaveBeenCalledWith(ctx);
    const selectors = (actions.onFocusSelectors as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as readonly string[];
    expect(selectors[0]).toContain("[data-ai-save-msg=");
    expect(selectors[1]).toBe("[data-ai-save-open]");

    // Mode toggle, title input, upload checkbox, and confirm button
    panel.querySelector<HTMLButtonElement>('[data-ai-save-mode="latest"]')?.click();
    expect(bundle.spies.setSaveMode).toHaveBeenCalledWith(ctx, "latest");
    panel.querySelector<HTMLButtonElement>('[data-ai-save-mode="thread"]')?.click();
    expect(bundle.spies.setSaveMode).toHaveBeenCalledWith(ctx, "thread");

    const titleInput = panel.querySelector<HTMLInputElement>("#in-ai-save-title");
    assert.ok(titleInput);
    expect(titleInput.getAttribute("autocomplete")).toBe("off");
    titleInput.value = "Updated title";
    titleInput.dispatchEvent(new Event("input"));
    expect(bundle.spies.setSaveTitle).toHaveBeenCalledWith(ctx, "Updated title");

    const uploadCb = panel.querySelector<HTMLInputElement>("[data-ai-save-uploads]");
    assert.ok(uploadCb);
    expect(uploadCb.getAttribute("aria-describedby")).toBe("ai-save-uploads-hint");
    uploadCb.checked = true;
    uploadCb.dispatchEvent(new Event("change"));
    expect(bundle.spies.setSaveUploadedPhotos).toHaveBeenCalledWith(ctx, true);

    panel.querySelector<HTMLButtonElement>("[data-ai-save-confirm]")?.click();
    expect(bundle.spies.saveToJournal).toHaveBeenCalledWith(ctx);
  });

  it("exposes cancelSave while saving, handles lights-on camera opt-in, and handles single-turn save panel", () => {
    const savingBundle = makeMockCtrl({
      messages: twoTurnMessages,
      turnCount: 2,
      saveOpen: true,
      saveMode: "thread",
      saveTargetMessageId: null,
      saveTitle: "Saving check",
      saving: true,
      lastRunPhotos: [makePhoto()],
    });
    const ctx = makeCtx({
      camera_count: 1,
      is_lights_on: true,
      can_capture_snapshot_now: true,
    });
    const { host } = renderTab(
      { activeCtx: ctx, live: makeLive({ isLightsOn: true }) },
      savingBundle,
    );

    const panel = host.querySelector<HTMLElement>('[data-ai-save-panel="true"]');
    assert.ok(panel);
    expect(panel.getAttribute("aria-busy")).toBe("true");
    expect(panel.querySelector('[data-ai-save-mode="latest"]')?.textContent?.trim()).toBe(
      "Latest answer",
    );
    expect(panel.querySelector<HTMLButtonElement>("[data-ai-save-close]")?.disabled).toBe(true);
    expect(panel.querySelector<HTMLButtonElement>("[data-ai-save-confirm]")?.disabled).toBe(true);
    expect(panel.querySelector(".ai-save-spin")?.getAttribute("icon")).toBe("mdi:loading");
    expect(
      panel
        .querySelector("[data-ai-save-uploads]")
        ?.closest("label")
        ?.classList.contains("is-disabled"),
    ).toBe(true);

    // Cancel button stays enabled while saving and delegates to aiCtrl.cancelSave(ctx)
    const cancelBtn = panel.querySelector<HTMLButtonElement>("[data-ai-save-cancel]");
    assert.ok(cancelBtn);
    expect(cancelBtn.disabled).toBe(false);
    cancelBtn.click();
    expect(savingBundle.spies.cancelSave).toHaveBeenCalledWith(ctx);
    expect(savingBundle.spies.closeSavePanel).not.toHaveBeenCalled();

    // Escape while saving also aborts in-flight save via cancelSave
    panel.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true }),
    );
    expect(savingBundle.spies.cancelSave).toHaveBeenCalledTimes(2);

    // Lights-on idle save panel allows toggling camera checkbox; single turn hides segmented scope
    const lightsOnBundle = makeMockCtrl({
      messages: twoTurnMessages.slice(0, 2),
      turnCount: 1,
      saveOpen: true,
      saveTitle: "Lights on",
      saveCameraPhoto: false,
      lastRunPhotos: "bad" as unknown as AiPhotoDraft[],
    });
    const { host: lightsOnHost, actions: lightsOnActions } = renderTab(
      { activeCtx: ctx, live: makeLive({ isLightsOn: true }) },
      lightsOnBundle,
    );
    expect(lightsOnHost.querySelector('[data-ai-save-mode="latest"]')).toBeNull();
    expect(lightsOnHost.querySelector("[data-ai-save-uploads]")).toBeNull();
    const camCb = lightsOnHost.querySelector<HTMLInputElement>("[data-ai-save-cam]");
    assert.ok(camCb);
    expect(camCb.disabled).toBe(false);
    expect(camCb.getAttribute("aria-describedby")).toBeNull();
    camCb.checked = true;
    camCb.dispatchEvent(new Event("change"));
    expect(lightsOnBundle.spies.setSaveCameraPhoto).toHaveBeenCalledWith(ctx, true);

    // Closing without saveTargetMessageId restores focus to [data-ai-save-open]
    lightsOnHost.querySelector<HTMLButtonElement>("[data-ai-save-close]")?.click();
    expect(lightsOnActions.onFocusSelectors).toHaveBeenCalledWith(["[data-ai-save-open]"]);

    // No camera omits camera checkbox; header save button opens save panel with focus
    const noCamBundle = makeMockCtrl({
      messages: twoTurnMessages.slice(0, 2),
      turnCount: 1,
      saveOpen: true,
    });
    const { host: noCamHost, actions: noCamActions } = renderTab(
      { activeCtx: makeCtx({ camera_count: 0 }) },
      noCamBundle,
    );
    expect(noCamHost.querySelector("[data-ai-save-cam]")).toBeNull();
    noCamHost.querySelector<HTMLButtonElement>("[data-ai-save-open]")?.click();
    expect(noCamBundle.spies.openSavePanel).toHaveBeenCalledWith(
      ctx.entry_id ? expect.anything() : ctx,
      undefined,
      undefined,
    );
    expect(noCamActions.onFocusId).toHaveBeenCalledWith("in-ai-save-title");
  });

  it("renders last-saved status bar with finite run_day/timestamp guards and safe journal_view_path filtering", () => {
    const nowIso = new Date().toISOString();
    const threeDaysAgoIso = new Date(Date.now() - 3 * 86_400_000 - 60_000).toISOString();

    // 1) Freshly saved current thread exposes polite status role + safe journal link
    const savedNowBundle = makeMockCtrl({
      savedCurrentThread: true,
      savedEntry: {
        entry_id: "entry-99",
        timestamp_utc: nowIso,
        run_day: 21,
        content: "Saved",
      },
    });
    const { host: savedNowHost, actions: savedNowActions } = renderTab(
      { activeCtx: makeCtx({ journal_view_path: "/kraut-control/journal" }) },
      savedNowBundle,
    );
    const statusText = savedNowHost.querySelector(".ai-last-saved-text");
    assert.ok(statusText);
    expect(statusText.getAttribute("role")).toBe("status");
    expect(statusText.getAttribute("aria-live")).toBe("polite");
    expect(statusText.textContent).toContain("Saved to Grow journal.");
    savedNowHost.querySelector<HTMLButtonElement>("[data-ai-open-journal]")?.click();
    expect(savedNowActions.onOpenJournalView).toHaveBeenCalledWith(
      "/kraut-control/journal",
      "entry-99",
    );

    // 2) Historical saved entry today with negative/NaN run_day -> falls back to em-dash
    const { host: todayBadDayHost } = renderTab({
      activeCtx: makeCtx({
        journal_view_path: "tent-journal",
        last_ai_check: {
          entry_id: "   ",
          timestamp_utc: nowIso,
          run_day: Number.NaN,
          content: "Old",
        },
      }),
    });
    const todayText = todayBadDayHost.querySelector(".ai-last-saved-text");
    assert.ok(todayText);
    expect(todayText.getAttribute("role")).toBeNull();
    expect(todayText.textContent).toContain("today (Day —)");
    const { actions: blankIdActions, host: blankIdHost } = renderTab({
      activeCtx: makeCtx({
        journal_view_path: "tent-journal",
        last_ai_check: {
          entry_id: "   ",
          timestamp_utc: threeDaysAgoIso,
          run_day: 14.9,
          content: "Old",
        },
      }),
    });
    expect(blankIdHost.querySelector(".ai-last-saved-text")?.textContent).toContain(
      "3d ago (Day 14)",
    );
    blankIdHost.querySelector<HTMLButtonElement>("[data-ai-open-journal]")?.click();
    expect(blankIdActions.onOpenJournalView).toHaveBeenCalledWith("tent-journal", undefined);

    // 3) Invalid timestamp falls back to today without NaN; unsafe journal paths hide link
    for (const badPath of [
      "",
      "   ",
      "javascript:alert(1)",
      "https://evil.example/journal",
      "//evil.example/journal",
      "bad\\path",
      "bad path",
      "bad\npath",
      123 as unknown as string,
    ]) {
      const { host: badPathHost } = renderTab({
        activeCtx: makeCtx({
          journal_view_path: badPath,
          last_ai_check: {
            entry_id: "e1",
            timestamp_utc: "not-a-timestamp",
            run_day: 0,
            content: "Old",
          },
        }),
      });
      expect(badPathHost.querySelector(".ai-last-saved-text")?.textContent).toContain(
        "today (Day 0)",
      );
      expect(badPathHost.querySelector("[data-ai-open-journal]")).toBeNull();
    }

    // 4) Non-record last_ai_check is ignored cleanly
    const { host: nonRecordHost } = renderTab({
      activeCtx: makeCtx({
        last_ai_check: "corrupt" as unknown as TentContext["last_ai_check"],
      }),
    });
    expect(nonRecordHost.querySelector('[data-ai-last-saved="true"]')).toBeNull();
  });
});
