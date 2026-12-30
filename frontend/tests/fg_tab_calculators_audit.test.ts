/**
 * Comprehensive unit, accessibility, localization, input-sanitization, and
 * robustness tests for `frontend/src/cards/field_guide/tabs/calculators.ts`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  FieldGuideCalcController,
  VALID_HOURS_PRESETS,
} from "../src/cards/field_guide/calc_controller.ts";
import { CALC_SLIDER_SPECS, VALID_CALC_KINDS } from "../src/cards/field_guide/constants.ts";
import {
  type CalculatorsTabArgs,
  renderCalculatorsTab,
  TAB_STYLES,
} from "../src/cards/field_guide/tabs/calculators.ts";
import { CALCULATORS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_calculators.ts";
import type {
  CalculatorInputs,
  CalculatorKey,
  FieldGuideLocale,
  LiveTentReading,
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

const STUB_HOST = {
  addController() {},
  removeController() {},
  requestUpdate() {},
  updateComplete: Promise.resolve(true),
};

function makeController(
  overrides: Partial<{
    calcKind: CalculatorKey;
    dliMode: CalculatorInputs["dliMode"];
    dirty: boolean;
    live: LiveTentReading | null;
    sliders: Partial<Omit<CalculatorInputs, "dliMode">>;
  }> = {},
): FieldGuideCalcController {
  const ctrl = new FieldGuideCalcController(STUB_HOST, {
    getLive: () => overrides.live ?? null,
    getFallbackTelemetry: () => ({}),
    persistSession: () => {},
  });
  if (overrides.calcKind !== undefined) ctrl.calcKind = overrides.calcKind;
  if (overrides.dliMode !== undefined) ctrl.dliMode = overrides.dliMode;
  if (overrides.dirty !== undefined) ctrl.dirty = overrides.dirty;
  if (overrides.sliders) {
    Object.assign(ctrl, overrides.sliders);
  }
  return ctrl;
}

function makeLive(overrides: Partial<LiveTentReading> = {}): LiveTentReading {
  return {
    temp: 25.0,
    rh: 55,
    vpd: 1.15,
    dpSpread: 8.0,
    condRisk: false,
    dli: 36.5,
    ppfd: 820,
    dryingEq: false,
    roomTemp: 21.0,
    roomRh: 46,
    isLightsOn: true,
    leafOffset: -1.5,
    hoursOn: 12,
    zones: [],
    jars: [],
    ...overrides,
  };
}

function makeTent(overrides: Partial<TentContext> = {}): TentContext {
  return {
    entry_id: "tent_1",
    name: "Bloom Tent",
    phase: "late_flower",
    targets: {
      dli: [35, 45],
      vpd_kpa: [1.1, 1.5],
      hours_on: 12,
    },
    entities: {},
    ...overrides,
  };
}

function renderTab(
  overrides: Partial<CalculatorsTabArgs> = {},
  host: HTMLDivElement = document.createElement("div"),
): {
  host: HTMLDivElement;
  calcCtrl: FieldGuideCalcController;
  onFocusId: ReturnType<typeof vi.fn<(id: string) => void>>;
} {
  const calcCtrl = overrides.calcCtrl ?? makeController();
  const onFocusId = vi.fn<(id: string) => void>();
  const tpl: TemplateResult = renderCalculatorsTab({
    loc: EN_LOCALE,
    calcCtrl,
    activeCtx: null,
    hasLive: false,
    live: null,
    onFocusId,
    ...overrides,
  });
  render(tpl, host);
  return { host, calcCtrl, onFocusId };
}

function mustInput(host: ParentNode, selector: string): HTMLInputElement {
  const el = host.querySelector<HTMLInputElement>(selector);
  assert.ok(el, `Expected input matching ${selector}`);
  return el;
}

function dispatchSliderValue(el: HTMLInputElement, rawValue: string): void {
  Object.defineProperty(el, "value", {
    value: rawValue,
    configurable: true,
    writable: true,
  });
  el.dispatchEvent(new Event("input"));
  delete (el as unknown as Record<string, unknown>).value;
}

describe("field_guide/tabs/calculators.ts exports, subnav iteration, and fallback labels", () => {
  it("re-exports CALCULATORS_TAB_STYLES as TAB_STYLES", () => {
    expect(TAB_STYLES).toBe(CALCULATORS_TAB_STYLES);
  });

  it("iterates VALID_CALC_KINDS for subnav buttons, wires setKind clicks, and falls back to dli on invalid kind", () => {
    const calcCtrl = makeController({ calcKind: "invalid_kind" as CalculatorKey });
    const setKindSpy = vi.spyOn(calcCtrl, "setKind");
    const { host } = renderTab({ calcCtrl });

    const subnav = host.querySelector<HTMLElement>(".kc-segmented.calc-subnav");
    assert.ok(subnav);
    expect(subnav.getAttribute("role")).toBe("group");
    expect(subnav.getAttribute("aria-label")).toBe("Calculators");

    const btns = Array.from(host.querySelectorAll<HTMLButtonElement>(".calc-subnav-btn"));
    expect(btns.map((b) => b.dataset.calc)).toEqual([...VALID_CALC_KINDS]);
    expect(btns[0].classList.contains("is-active")).toBe(true);
    expect(btns[0].getAttribute("aria-pressed")).toBe("true");
    expect(btns[1].getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector('[data-calc-panel="dli"]')).not.toBeNull();

    for (const btn of btns) {
      const icon = btn.querySelector("ha-icon");
      assert.ok(icon);
      expect(icon.getAttribute("aria-hidden")).toBe("true");
      btn.click();
    }
    expect(setKindSpy.mock.calls.map(([k]) => k)).toEqual([...VALID_CALC_KINDS]);
  });

  it("falls back cleanly when t.tabs or t.calc_tabs are missing, blank, or prototype-inherited", () => {
    const protoTabs = Object.create({
      dli: "Inherited DLI",
      vpd: "Inherited VPD",
      night: "Inherited Night",
      ec: "Inherited EC",
      calibration: "Inherited Cal",
    }) as FieldGuideLocale["ui"]["calc_tabs"];
    protoTabs.vpd = "   ";
    protoTabs.ec = "Custom EC";

    const degradedLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: {
        ...EN_LOCALE.ui,
        tabs: undefined as unknown as FieldGuideLocale["ui"]["tabs"],
        calc_tabs: protoTabs,
      },
    };
    const { host } = renderTab({ loc: degradedLoc });

    expect(host.querySelector(".calc-subnav")?.getAttribute("aria-label")).toBe("Calculators");
    const labels = Array.from(host.querySelectorAll<HTMLElement>(".calc-subnav-btn > span")).map(
      (s) => s.textContent?.trim(),
    );
    expect(labels).toEqual(["PPFD ↔ DLI", "VPD", "Night", "Custom EC", "Calibration"]);

    const noCalcTabsLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: {
        ...EN_LOCALE.ui,
        tabs: { ...EN_LOCALE.ui.tabs, calculators: "   " },
        calc_tabs: undefined as unknown as FieldGuideLocale["ui"]["calc_tabs"],
      },
    };
    const { host: host2 } = renderTab({ loc: noCalcTabsLoc });
    expect(host2.querySelector(".calc-subnav")?.getAttribute("aria-label")).toBe("Calculators");
    expect(
      Array.from(host2.querySelectorAll<HTMLElement>(".calc-subnav-btn > span")).map((s) =>
        s.textContent?.trim(),
      ),
    ).toEqual(["PPFD ↔ DLI", "VPD", "Night", "EC & RO", "Calibration"]);
  });
});

describe("field_guide/tabs/calculators.ts live bar, trimmed tent names, and reset action", () => {
  it("omits live bar when hasLive is false and renders synced/sim states with trimmed tent names", () => {
    const { host: noLiveHost } = renderTab({ hasLive: false });
    expect(noLiveHost.querySelector("[data-calc-live-bar]")).toBeNull();

    const syncedCtrl = makeController({ dirty: false });
    const { host: syncedHost } = renderTab({
      calcCtrl: syncedCtrl,
      hasLive: true,
      activeCtx: makeTent({ name: "  Flower Tent 1  " }),
    });
    const syncedState = syncedHost.querySelector<HTMLElement>(".calc-live-state");
    assert.ok(syncedState);
    expect(syncedState.classList.contains("is-synced")).toBe(true);
    expect(syncedState.getAttribute("role")).toBe("status");
    expect(syncedState.querySelector(".calc-live-dot")?.getAttribute("aria-hidden")).toBe("true");
    expect(syncedHost.querySelector(".calc-live-tent")?.textContent).toBe(" · Flower Tent 1");
    expect(syncedHost.querySelector("#btn-reset-live")).toBeNull();

    const dirtyCtrl = makeController({ dirty: true });
    const resetSpy = vi.spyOn(dirtyCtrl, "resetToLive");
    const { host: dirtyHost } = renderTab({
      calcCtrl: dirtyCtrl,
      hasLive: true,
      activeCtx: makeTent({ name: "  Veg Box  " }),
    });
    const simState = dirtyHost.querySelector<HTMLElement>(".calc-live-state");
    assert.ok(simState);
    expect(simState.classList.contains("is-sim")).toBe(true);
    expect(simState.textContent).toContain("Simulation active");
    const resetBtn = dirtyHost.querySelector<HTMLButtonElement>("#btn-reset-live");
    assert.ok(resetBtn);
    expect(resetBtn.title).toBe("Reset to live (Veg Box)");
    resetBtn.click();
    expect(resetSpy).toHaveBeenCalledTimes(1);

    // Whitespace-only tent name is treated as absent (no trailing separator or empty parens).
    const { host: blankNameHost } = renderTab({
      calcCtrl: makeController({ dirty: true }),
      hasLive: true,
      activeCtx: makeTent({ name: "   " }),
    });
    expect(blankNameHost.querySelector(".calc-live-tent")).toBeNull();
    expect(blankNameHost.querySelector<HTMLButtonElement>("#btn-reset-live")?.title).toBe(
      "Reset to live",
    );
  });
});

describe("field_guide/tabs/calculators.ts DLI panel (modes, presets, reverse formatting, badges)", () => {
  it("renders DLI forward and reverse modes with locale-formatted required PPFD and VALID_HOURS_PRESETS", () => {
    const calcCtrl = makeController({
      calcKind: "dli",
      dliMode: "ppfd_to_dli",
      sliders: { ppfd: 1250, hours: 18 },
    });
    const modeSpy = vi.spyOn(calcCtrl, "setDliMode");
    const presetSpy = vi.spyOn(calcCtrl, "setHoursPreset");

    const { host } = renderTab({
      loc: EN_LOCALE,
      calcCtrl,
      activeCtx: makeTent({ targets: undefined }),
      live: makeLive(),
    });

    const modeGroup = host.querySelector<HTMLElement>(".calc-mode-seg");
    assert.ok(modeGroup);
    expect(modeGroup.getAttribute("role")).toBe("group");
    expect(modeGroup.getAttribute("aria-labelledby")).toBe("calc-dli-mode-label");
    expect(host.querySelector("#calc-dli-mode-label")?.textContent?.trim()).toBe("Direction");

    const ppfdInput = host.querySelector<HTMLInputElement>("#in-ppfd");
    assert.ok(ppfdInput);
    expect(ppfdInput.getAttribute("aria-valuetext")).toBe("1,250\u00a0µmol/m²/s");
    expect(host.querySelector("#out-ppfd")?.textContent).toBe("1,250\u00a0µmol/m²/s");
    expect(host.querySelector('label[for="in-ppfd"]')?.textContent).toBe("Canopy PPFD");

    const hoursInput = host.querySelector<HTMLInputElement>("#in-hours");
    assert.ok(hoursInput);
    expect(hoursInput.getAttribute("aria-valuetext")).toBe("18 h");

    const presetBtns = Array.from(host.querySelectorAll<HTMLButtonElement>(".calc-preset-chip"));
    expect(presetBtns.map((b) => Number(b.dataset.hours))).toEqual([...VALID_HOURS_PRESETS]);
    expect(presetBtns[1].classList.contains("is-active")).toBe(true);
    expect(presetBtns[1].getAttribute("aria-pressed")).toBe("true");
    for (const btn of presetBtns) btn.click();
    expect(presetSpy.mock.calls.map(([h]) => h)).toEqual([...VALID_HOURS_PRESETS]);

    host.querySelector<HTMLButtonElement>('[data-dlimode="dli_to_ppfd"]')?.click();
    expect(modeSpy).toHaveBeenCalledWith("dli_to_ppfd");
    host.querySelector<HTMLButtonElement>('[data-dlimode="ppfd_to_dli"]')?.click();
    expect(modeSpy).toHaveBeenCalledWith("ppfd_to_dli");

    // Reverse mode: targetDli = 60, hours = 12 -> 1,389 µmol/m²/s (EN) / 1.389 µmol/m²/s (DE).
    const revCtrl = makeController({
      calcKind: "dli",
      dliMode: "dli_to_ppfd",
      sliders: { targetDli: 60, hours: 12 },
    });
    const { host: enRevHost } = renderTab({ loc: EN_LOCALE, calcCtrl: revCtrl });
    expect(enRevHost.querySelector("#out-target-dli")?.textContent).toBe("60 mol/m²/d");
    expect(
      enRevHost.querySelector<HTMLInputElement>("#in-target-dli")?.getAttribute("aria-valuetext"),
    ).toBe("60 mol/m²/d");
    expect(enRevHost.querySelector("#out-dli")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "1,389 µmol/m²/s",
    );

    const { host: deRevHost } = renderTab({ loc: DE_LOCALE, calcCtrl: revCtrl });
    expect(deRevHost.querySelector("#out-dli")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "1.389 µmol/m²/s",
    );
    expect(deRevHost.querySelector("#out-hours")?.textContent).toBe("12\u00a0Std.");
    expect(
      deRevHost.querySelector<HTMLInputElement>("#in-hours")?.getAttribute("aria-valuetext"),
    ).toBe("12\u00a0Std.");
  });

  it("omits lux tooltip when calc_lux_tip is blank and enforces DLI tent-badge suppression rules", () => {
    const noTipLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: { ...EN_LOCALE.ui, calc_lux_tip: "   " },
    };
    const { host: noTipHost } = renderTab({ loc: noTipLoc });
    expect(noTipHost.querySelector(".metric-tile kc-tooltip")).toBeNull();

    // Matching tent target + non-warn generic stage -> suppresses #out-dli-badge.
    const matchCtrl = makeController({ sliders: { ppfd: 900, hours: 12 } }); // 38.9 mol/m²/d
    const { host: matchHost } = renderTab({
      calcCtrl: matchCtrl,
      activeCtx: makeTent({ targets: { dli: [35, 45] } }),
    });
    expect(matchHost.querySelector("#out-dli-badge")).toBeNull();
    expect(matchHost.querySelector("#out-dli-tent-badge")?.classList.contains("badge-ok")).toBe(
      true,
    );

    // Matching high-DLI tent target (> 50) + warn generic stage -> keeps BOTH badges visible.
    const highCtrl = makeController({ sliders: { ppfd: 1250, hours: 12 } }); // 54.0 mol/m²/d
    const { host: highHost } = renderTab({
      calcCtrl: highCtrl,
      activeCtx: makeTent({ targets: { dli: [48, 58] } }),
    });
    expect(highHost.querySelector("#out-dli-badge")?.classList.contains("badge-warn")).toBe(true);
    expect(highHost.querySelector("#out-dli-tent-badge")?.classList.contains("badge-ok")).toBe(
      true,
    );

    // Out-of-band tent target -> shows both badges (generic info + tent warn).
    const lowCtrl = makeController({ sliders: { ppfd: 250, hours: 12 } }); // 10.8 mol/m²/d
    const { host: lowHost } = renderTab({
      calcCtrl: lowCtrl,
      activeCtx: makeTent({ targets: { dli: [35, 45] } }),
    });
    expect(lowHost.querySelector("#out-dli-badge")?.classList.contains("badge-info")).toBe(true);
    expect(lowHost.querySelector("#out-dli-tent-badge")?.classList.contains("badge-warn")).toBe(
      true,
    );
  });
});

describe("field_guide/tabs/calculators.ts VPD, Night, and EC panels", () => {
  it("renders VPD panel with locale-formatted RH, signed leaf offset, tooltip handling, and tent badge", () => {
    const calcCtrl = makeController({
      calcKind: "vpd",
      sliders: { airTemp: 25.5, rh: 52.5, leafOffset: 0.5 },
    });
    const { host: deHost } = renderTab({
      loc: DE_LOCALE,
      calcCtrl,
      activeCtx: makeTent({ targets: { vpd_kpa: [1.1, 1.5] } }),
      live: makeLive(),
    });
    expect(deHost.querySelector("#out-air-temp")?.textContent).toBe("25,5 °C");
    expect(deHost.querySelector("#out-rh")?.textContent).toBe("52,5\u00a0%");
    expect(deHost.querySelector<HTMLInputElement>("#in-rh")?.getAttribute("aria-valuetext")).toBe(
      "52,5\u00a0%",
    );
    expect(deHost.querySelector("#out-leaf-offset")?.textContent).toBe("+0,5 °C");
    expect(deHost.querySelector(".slider-row.has-tooltip kc-tooltip")).not.toBeNull();
    expect(deHost.querySelector("#out-vpd-tent-badge")).not.toBeNull();
    expect(deHost.querySelector('[data-chart-slot="vpd"] svg')).not.toBeNull();

    // Blank leaf offset tooltip omits .has-tooltip and <kc-tooltip>, negative offset keeps typographic minus.
    const noTipLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: { ...EN_LOCALE.ui, calc_leaf_offset_tip: "  " },
    };
    const lowVpdCtrl = makeController({
      calcKind: "vpd",
      sliders: { airTemp: 20, rh: 85, leafOffset: -2 },
    });
    const { host: enHost } = renderTab({ loc: noTipLoc, calcCtrl: lowVpdCtrl });
    expect(enHost.querySelector(".slider-row.has-tooltip")).toBeNull();
    expect(enHost.querySelector("#out-leaf-offset")?.textContent).toBe("−2.0 °C");
    expect(enHost.querySelector("#out-vpd-badge")?.classList.contains("badge-danger")).toBe(true);
    expect(enHost.querySelector("#out-mold-badge")?.classList.contains("badge-danger")).toBe(true);
    expect(enHost.querySelector("#out-vpd-tent-badge")).toBeNull();
  });

  it("renders Night panel with DIN 5008 NBSP in #out-night-rh, describedby edit jump, and signed delta AH", () => {
    const calcCtrl = makeController({
      calcKind: "night",
      sliders: { airTemp: 24.5, rh: 52.5, nightTemp: 18.0, roomTemp: 21.0, roomRh: 48.5 },
    });
    const setKindSpy = vi.spyOn(calcCtrl, "setKind");
    const { host: deHost, onFocusId } = renderTab({ loc: DE_LOCALE, calcCtrl });

    const basisText = deHost.querySelector<HTMLElement>("#calc-night-basis-text");
    assert.ok(basisText);
    expect(basisText.textContent).toContain("24,5 °C");
    expect(basisText.textContent).toContain("52,5\u00a0%");

    const editBtn = deHost.querySelector<HTMLButtonElement>(".calc-basis-edit");
    assert.ok(editBtn);
    expect(editBtn.getAttribute("aria-describedby")).toBe("calc-night-basis-text");
    editBtn.click();
    expect(setKindSpy).toHaveBeenCalledWith("vpd");
    expect(onFocusId).toHaveBeenCalledWith("in-air-temp");

    expect(deHost.querySelector("#out-room-rh")?.textContent).toBe("48,5\u00a0%");
    expect(
      deHost.querySelector<HTMLInputElement>("#in-room-rh")?.getAttribute("aria-valuetext"),
    ).toBe("48,5\u00a0%");

    // DIN 5008 non-breaking space before `%` in DE, no space before `%` in EN.
    const deNightRhText = deHost.querySelector("#out-night-rh")?.textContent?.trim() ?? "";
    expect(deNightRhText).toMatch(/^\d+,\d\u00a0%$/);
    expect(deHost.querySelector("#out-delta-ah")?.textContent?.trim()).toMatch(/^\+/);

    const enWetCtrl = makeController({
      calcKind: "night",
      sliders: { airTemp: 22.0, rh: 45, nightTemp: 20.0, roomTemp: 28.0, roomRh: 80 },
    });
    const { host: enHost } = renderTab({ loc: EN_LOCALE, calcCtrl: enWetCtrl });
    const enNightRhText = enHost.querySelector("#out-night-rh")?.textContent?.trim() ?? "";
    expect(enNightRhText).toMatch(/^\d+\.\d%$/);
    expect(enHost.querySelector("#out-delta-ah")?.textContent?.trim()).toMatch(/^−/);
    expect(enHost.querySelector("#out-intake-badge")?.classList.contains("badge-danger")).toBe(
      true,
    );
  });

  it("renders EC panel with semantic role=heading level 3, fallback-safe aria-hidden swatches, and mix thresholds", () => {
    const calcCtrl = makeController({
      calcKind: "ec",
      sliders: { ecVal: 2.0, tapEc: 0.75, baseEc: 0.35, mixLiters: 12.5 },
    });
    const { host: deHost } = renderTab({ loc: DE_LOCALE, calcCtrl });

    const headings = Array.from(deHost.querySelectorAll<HTMLElement>(".calc-section-head"));
    expect(headings.length).toBe(2);
    for (const h of headings) {
      expect(h.getAttribute("role")).toBe("heading");
      expect(h.getAttribute("aria-level")).toBe("3");
    }

    expect(deHost.querySelector("#out-ppm-500")?.textContent?.trim()).toBe("1.000");
    expect(deHost.querySelector("#out-ppm-640")?.textContent?.trim()).toBe("1.280");
    expect(deHost.querySelector("#out-ppm-700")?.textContent?.trim()).toBe("1.400");
    expect(deHost.querySelector("#out-mix-l")?.textContent).toBe("12,5 L");
    expect(
      deHost.querySelector<HTMLInputElement>("#in-mix-l")?.getAttribute("aria-valuetext"),
    ).toBe("12,5 L");

    const swatches = Array.from(
      deHost.querySelectorAll<HTMLElement>(".mix-ratio-legend .chart-swatch"),
    );
    expect(swatches.length).toBe(2);
    for (const swatch of swatches) {
      expect(swatch.getAttribute("aria-hidden")).toBe("true");
      const styleAttr = swatch.getAttribute("style") ?? "";
      expect(styleAttr).toContain("rgba(");
      expect(styleAttr).not.toContain("color-mix(");
    }

    // Both segments >= 18% show percentages.
    expect(deHost.querySelector(".mix-seg-tap")?.textContent?.trim()).toBe("47\u00a0%");
    expect(deHost.querySelector(".mix-seg-ro")?.textContent?.trim()).toBe("53\u00a0%");

    // Extreme low tapPct (< 18%) hides tap bar label while keeping RO bar label.
    const lowTapCtrl = makeController({
      calcKind: "ec",
      sliders: { tapEc: 1.5, baseEc: 0.05, mixLiters: 10 },
    });
    const { host: lowTapHost } = renderTab({ loc: EN_LOCALE, calcCtrl: lowTapCtrl });
    expect(lowTapHost.querySelector(".mix-seg-tap")?.textContent?.trim()).toBe("");
    expect(lowTapHost.querySelector(".mix-seg-ro")?.textContent?.trim()).toBe("97%");

    // No RO needed (tapEc <= baseEc -> tapPct = 100%, roPct = 0% < 18%).
    const noRoCtrl = makeController({
      calcKind: "ec",
      sliders: { tapEc: 0.3, baseEc: 0.5, mixLiters: 10 },
    });
    const { host: noRoHost } = renderTab({ loc: EN_LOCALE, calcCtrl: noRoCtrl });
    expect(noRoHost.querySelector(".mix-seg-tap")?.textContent?.trim()).toBe("100%");
    expect(noRoHost.querySelector(".mix-seg-ro")?.textContent?.trim()).toBe("");
  });
});

describe("field_guide/tabs/calculators.ts input validation, Lit live() sync, sanitization, and XSS", () => {
  it("guards onNumInput against non-HTMLInputElement targets, malformed strings, overflow, and -0", () => {
    const calcCtrl = makeController({ calcKind: "ec", sliders: { ecVal: 1.4 } });
    const setValSpy = vi.spyOn(calcCtrl, "setSliderValue");
    const { host } = renderTab({ calcCtrl });

    const ecInput = host.querySelector<HTMLInputElement>("#in-ec");
    assert.ok(ecInput);

    // Non-HTMLInputElement event target is ignored without throwing.
    const spoofedEv = new Event("input");
    Object.defineProperty(spoofedEv, "target", {
      value: document.createElement("div"),
      configurable: true,
    });
    ecInput.dispatchEvent(spoofedEv);
    expect(setValSpy).not.toHaveBeenCalled();

    // Blank, hex, NaN, Infinity, and overflow decimal strings are ignored.
    for (const bad of ["", "   ", "not-a-num", "0x10", "NaN", "Infinity", "9".repeat(310)]) {
      dispatchSliderValue(ecInput, bad);
    }
    expect(setValSpy).not.toHaveBeenCalled();

    // -0 is normalized to +0.
    dispatchSliderValue(ecInput, "-0");
    expect(setValSpy).toHaveBeenCalledTimes(1);
    expect(setValSpy.mock.calls[0][0]).toBe("ecVal");
    expect(Object.is(setValSpy.mock.calls[0][1], 0)).toBe(true);

    // Valid decimal value updates controller.
    dispatchSliderValue(ecInput, "2.15");
    expect(setValSpy).toHaveBeenLastCalledWith("ecVal", 2.15);
  });

  it("wires input handlers for all 13 sliders and keeps DOM input values synced via Lit live()", () => {
    const host = document.createElement("div");

    // DLI forward: ppfd + hours
    const dliCtrl = makeController({ calcKind: "dli", dliMode: "ppfd_to_dli" });
    renderTab({ calcCtrl: dliCtrl }, host);
    const ppfdEl = host.querySelector<HTMLInputElement>("#in-ppfd");
    assert.ok(ppfdEl);
    // Mutate DOM value out of sync while controller value stays 750 -> re-render restores DOM via live().
    ppfdEl.value = "1200";
    renderTab({ calcCtrl: dliCtrl }, host);
    expect(ppfdEl.value).toBe("750");

    dispatchSliderValue(ppfdEl, "820");
    expect(dliCtrl.ppfd).toBe(820);
    dispatchSliderValue(mustInput(host, "#in-hours"), "16");
    expect(dliCtrl.hours).toBe(16);

    // DLI reverse: targetDli
    dliCtrl.dliMode = "dli_to_ppfd";
    renderTab({ calcCtrl: dliCtrl }, host);
    dispatchSliderValue(mustInput(host, "#in-target-dli"), "44");
    expect(dliCtrl.targetDli).toBe(44);

    // VPD: airTemp, rh, leafOffset
    dliCtrl.calcKind = "vpd";
    renderTab({ calcCtrl: dliCtrl }, host);
    dispatchSliderValue(mustInput(host, "#in-air-temp"), "26");
    dispatchSliderValue(mustInput(host, "#in-rh"), "60");
    dispatchSliderValue(mustInput(host, "#in-leaf-offset"), "-1");
    expect(dliCtrl.airTemp).toBe(26);
    expect(dliCtrl.rh).toBe(60);
    expect(dliCtrl.leafOffset).toBe(-1);

    // Night: nightTemp, roomTemp, roomRh
    dliCtrl.calcKind = "night";
    renderTab({ calcCtrl: dliCtrl }, host);
    dispatchSliderValue(mustInput(host, "#in-night-temp"), "18.5");
    dispatchSliderValue(mustInput(host, "#in-room-temp"), "20.5");
    dispatchSliderValue(mustInput(host, "#in-room-rh"), "45");
    expect(dliCtrl.nightTemp).toBe(18.5);
    expect(dliCtrl.roomTemp).toBe(20.5);
    expect(dliCtrl.roomRh).toBe(45);

    // EC: ecVal, tapEc, baseEc, mixLiters
    dliCtrl.calcKind = "ec";
    renderTab({ calcCtrl: dliCtrl }, host);
    dispatchSliderValue(mustInput(host, "#in-ec"), "1.8");
    dispatchSliderValue(mustInput(host, "#in-tap-ec"), "0.9");
    dispatchSliderValue(mustInput(host, "#in-base-ec"), "0.4");
    dispatchSliderValue(mustInput(host, "#in-mix-l"), "30");
    expect(dliCtrl.ecVal).toBe(1.8);
    expect(dliCtrl.tapEc).toBe(0.9);
    expect(dliCtrl.baseEc).toBe(0.4);
    expect(dliCtrl.mixLiters).toBe(30);
  });

  it("sanitizes corrupt controller inputs before computing state and rendering charts", () => {
    const corruptInputs: CalculatorInputs = {
      dliMode: "bogus" as CalculatorInputs["dliMode"],
      ppfd: Number.NaN,
      targetDli: Number.POSITIVE_INFINITY,
      hours: -5,
      airTemp: Number.NaN,
      rh: 999,
      leafOffset: -0,
      nightTemp: "bad" as unknown as number,
      roomTemp: 999,
      roomRh: Number.NEGATIVE_INFINITY,
      ecVal: -0,
      tapEc: Number.NaN,
      baseEc: -10,
      mixLiters: 5000,
    };

    const makeCorruptCtrl = (kind: CalculatorKey): FieldGuideCalcController =>
      ({
        calcKind: kind,
        dirty: false,
        inputs: () => corruptInputs,
        setKind: vi.fn(),
        setDliMode: vi.fn(),
        setHoursPreset: vi.fn(),
        setSliderValue: vi.fn(),
        resetToLive: vi.fn(),
      }) as unknown as FieldGuideCalcController;

    // VPD panel & heatmap chart receive clamped defaults (24.5 °C, 85%, 0.0 °C) and stay finite & consistent.
    const { host: vpdHost } = renderTab({ calcCtrl: makeCorruptCtrl("vpd") });
    expect(vpdHost.querySelector("#out-air-temp")?.textContent).toBe(
      `${CALC_SLIDER_SPECS.airTemp.defaultVal.toFixed(1)} °C`,
    );
    expect(vpdHost.querySelector("#out-rh")?.textContent).toBe("85%");
    expect(vpdHost.querySelector("#out-leaf-offset")?.textContent).toBe("0.0 °C");
    const vpdOut = vpdHost.querySelector("#out-vpd")?.textContent?.replace(/\s+/g, " ").trim();
    const chartVal = vpdHost
      .querySelector('[data-chart-slot="vpd"] .calc-chart-val')
      ?.textContent?.trim();
    expect(chartVal).toBe(vpdOut);
    expect(vpdHost.innerHTML).not.toContain("NaN");

    // Night panel & chart receive sanitized RH (85%) and finite night/AH values.
    const { host: nightHost } = renderTab({ calcCtrl: makeCorruptCtrl("night") });
    expect(nightHost.querySelector("#out-night-temp")?.textContent).toBe(
      `${CALC_SLIDER_SPECS.nightTemp.defaultVal.toFixed(1)} °C`,
    );
    expect(nightHost.querySelector("#out-room-temp")?.textContent).toBe("30.0 °C");
    expect(nightHost.querySelector("#out-room-rh")?.textContent).toBe(
      `${CALC_SLIDER_SPECS.roomRh.defaultVal}%`,
    );
    expect(nightHost.querySelector('[data-chart-slot="night"] svg')?.textContent).toContain("85%");
    expect(nightHost.innerHTML).not.toContain("NaN");

    // EC panel normalizes -0 ecVal -> 0.00, clamps baseEc -> 0.05 and mixLiters -> 100.
    const { host: ecHost } = renderTab({ calcCtrl: makeCorruptCtrl("ec") });
    expect(ecHost.querySelector("#out-ec")?.textContent).toBe("0.00 mS/cm");
    expect(ecHost.querySelector("#out-base-ec")?.textContent).toBe("0.05 mS/cm");
    expect(ecHost.querySelector("#out-mix-l")?.textContent).toBe("100 L");
    expect(ecHost.innerHTML).not.toContain("NaN");
  });

  it("derives fallback number_locale from decimal_sep and safely escapes XSS in tent names", () => {
    const deNoNumLocale: FieldGuideLocale = {
      ...DE_LOCALE,
      number_locale: undefined,
      decimal_sep: ",",
    };
    const { host: deHost } = renderTab({
      loc: deNoNumLocale,
      calcCtrl: makeController({ sliders: { ppfd: 1200, hours: 12 } }),
    });
    expect(deHost.querySelector("#out-ppfd")?.textContent).toBe("1.200\u00a0µmol/m²/s");
    expect(deHost.querySelector("#out-hours")?.textContent).toBe("12\u00a0Std.");

    const enNoLocaleMeta: FieldGuideLocale = {
      ...EN_LOCALE,
      number_locale: "   ",
      decimal_sep: undefined,
    };
    const { host: enHost } = renderTab({
      loc: enNoLocaleMeta,
      calcCtrl: makeController({ sliders: { ppfd: 1200, hours: 12 } }),
    });
    expect(enHost.querySelector("#out-ppfd")?.textContent).toBe("1,200\u00a0µmol/m²/s");
    expect(enHost.querySelector("#out-hours")?.textContent).toBe("12 h");

    const xssPayload = '<img src=x onerror="window.__xss=1">Tent';
    const { host: xssHost } = renderTab({
      calcCtrl: makeController({ dirty: true }),
      hasLive: true,
      activeCtx: makeTent({ name: `  ${xssPayload}  `, targets: { dli: [35, 45] } }),
      live: makeLive(),
    });
    expect(xssHost.querySelector("img")).toBeNull();
    expect(xssHost.querySelector(".calc-live-tent")?.textContent).toBe(` · ${xssPayload}`);
  });

  it("renders the Calibration salt-test panel with bound RH sensors and admin flag", () => {
    const calcCtrl = makeController({ calcKind: "calibration" });
    const onCalibrationApplied = vi.fn();
    const { host } = renderTab({
      loc: EN_LOCALE,
      calcCtrl,
      hasLive: true,
      activeCtx: makeTent({
        calibration_sensors: [
          {
            entity_id: "sensor.tent_rh",
            name: "Tent RH",
            metric: "rh",
            scope: "tent",
            scope_label: "Tent",
            raw_value: 78.0,
            calibrated_value: 75.5,
            offset: -2.5,
            calibrated_at: "2026-03-01",
            calibration_due: false,
            age_days: 40,
            is_unavailable: false,
            is_stale: false,
            unit: "%",
            min_offset: -15,
            max_offset: 15,
          },
        ],
      }),
      isAdmin: true,
      onCalibrationApplied,
    });

    expect(host.querySelector('[data-calc-panel="calibration"]')).not.toBeNull();
    expect(host.querySelector("[data-calc-live-bar]")).toBeNull();
    const assistant = host.querySelector("kc-salt-test-assistant") as HTMLElement & {
      isAdmin: boolean;
      entryId: string;
      sensors: unknown[];
    };
    assert.ok(assistant);
    expect(assistant.isAdmin).toBe(true);
    expect(assistant.entryId).toBe("tent_1");
    expect(assistant.sensors).toHaveLength(1);
    assistant.dispatchEvent(new CustomEvent("kc-calibration-applied", { bubbles: true }));
    expect(onCalibrationApplied).toHaveBeenCalledTimes(1);
  });
});
