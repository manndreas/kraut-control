/**
 * Unit, WAI-ARIA, backend-parity, prototype-safety, RTL, and edge-case tests
 * for `frontend/src/cards/settings/render_controls.ts`.
 */

import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SettingPairSpec } from "../src/cards/settings/helpers.ts";
import type {
  PendingOptionConfirm,
  SettingsLightsOnShiftContext,
  SettingsRowRenderContext,
} from "../src/cards/settings/render_controls.ts";
import {
  renderPairedSettingsRow,
  renderSettingsRow,
} from "../src/cards/settings/render_controls.ts";
import { tCard } from "../src/cards/shared.ts";
import { SETTINGS_CARD_I18N } from "../src/generated/i18n/settings_card.ts";
import type {
  SettingsEntityControl,
  SettingsOptionControl,
  SettingsRowItem,
} from "../src/types.ts";
import { createMockHass, makeSettingsRow } from "./fixtures/payloads.ts";

const mountedContainers: HTMLElement[] = [];

afterEach(() => {
  while (mountedContainers.length > 0) {
    mountedContainers.pop()?.remove();
  }
});

function mountTemplate(tpl: ReturnType<typeof renderSettingsRow>): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  mountedContainers.push(container);
  render(tpl, container);
  return container;
}

function makeCtx(overrides: Partial<SettingsRowRenderContext> = {}): SettingsRowRenderContext {
  const lang = overrides.lang ?? "en";
  return {
    hass: null,
    lang,
    busyIds: new Set<string>(),
    pendingConfirm: null,
    showExpert: false,
    highlightedRowKey: null,
    lightsOnShift: null,
    getLightsOnShift: undefined,
    t: (key, params) => tCard(SETTINGS_CARD_I18N, lang, key, params),
    onOpenMoreInfo: vi.fn(),
    onCallEntityControl: vi.fn(),
    onCommitNumber: vi.fn(),
    onResetEntityRow: vi.fn(),
    onRequestOptionChange: vi.fn(),
    onApplyConfirmed: vi.fn(),
    onCancelConfirm: vi.fn(),
    onDeepLinkClick: vi.fn(),
    ...overrides,
  };
}

function makeShiftCtx(
  overrides: Partial<SettingsLightsOnShiftContext> = {},
): SettingsLightsOnShiftContext {
  return {
    entryId: "entry_alpha",
    statusEntityId: "sensor.alpha_status",
    activeShift: null,
    open: false,
    targetTime: "08:00",
    stepMinutes: "30",
    confirming: false,
    cancelConfirming: false,
    busy: false,
    onToggleOpen: vi.fn(),
    onTargetTimeChange: vi.fn(),
    onStepMinutesChange: vi.fn(),
    onRequestConfirm: vi.fn(),
    onCancelConfirm: vi.fn(),
    onConfirmShift: vi.fn(),
    onRequestCancelActiveShift: vi.fn(),
    onDismissCancelConfirm: vi.fn(),
    onConfirmCancelActiveShift: vi.fn(),
    ...overrides,
  };
}

function makeBoolOption(overrides: Partial<SettingsOptionControl> = {}): SettingsOptionControl {
  return {
    value_type: "bool",
    raw_value: false,
    default_value: false,
    mid_run_risky: false,
    scope: "growbox",
    ...overrides,
  };
}

function makeNumberOption(overrides: Partial<SettingsOptionControl> = {}): SettingsOptionControl {
  return {
    value_type: "number",
    raw_value: 50,
    default_value: 50,
    min: 10,
    max: 100,
    step: 5,
    unit: "%",
    mid_run_risky: false,
    scope: "growbox",
    ...overrides,
  };
}

function makeSelectOption(overrides: Partial<SettingsOptionControl> = {}): SettingsOptionControl {
  return {
    value_type: "select",
    raw_value: "average",
    default_value: "average",
    options: [
      { value: "average", label: "Average" },
      { value: "median", label: "Median" },
    ],
    mid_run_risky: false,
    scope: "growbox",
    ...overrides,
  };
}

function makeTimeOption(overrides: Partial<SettingsOptionControl> = {}): SettingsOptionControl {
  return {
    value_type: "time",
    raw_value: "22:00",
    default_value: "22:00",
    mid_run_risky: false,
    scope: "growbox",
    ...overrides,
  };
}

function makePendingConfirm(
  row: SettingsRowItem,
  overrides: Partial<PendingOptionConfirm> = {},
): PendingOptionConfirm {
  return {
    rowId: row.id,
    entryId: row.entry_id ?? "entry_alpha",
    key: row.key,
    label: row.label,
    currentDisplay: row.value_display,
    currentRawValue: row.option_control?.raw_value ?? false,
    nextDisplay: "Next",
    nextValue: true,
    reset: false,
    midRunRisky: false,
    requiresReload: false,
    ...overrides,
  };
}

describe("renderOptionControl — strict boolean, finite numeric, select, and time guards", () => {
  it("enforces strict === true for bool option values and pending edits", () => {
    const falsyOrNonBoolValues: unknown[] = ["false", "true", "on", 1, 0, null, undefined, {}];
    for (const raw of falsyOrNonBoolValues) {
      const row = makeSettingsRow({
        id: "e1:dome",
        key: "propagation_dome_used",
        label: "Propagation dome",
        option_control: makeBoolOption({ raw_value: raw as boolean }),
      });
      const root = mountTemplate(renderSettingsRow(makeCtx(), row));
      const sw = root.querySelector<HTMLButtonElement>('[role="switch"]')!;
      expect(sw.getAttribute("aria-checked")).toBe("false");
      expect(sw.classList.contains("is-on")).toBe(false);
    }

    const rowTrue = makeSettingsRow({
      id: "e1:dome_on",
      key: "propagation_dome_used",
      label: "Propagation dome",
      option_control: makeBoolOption({ raw_value: true }),
    });
    const rootTrue = mountTemplate(renderSettingsRow(makeCtx(), rowTrue));
    const swTrue = rootTrue.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(swTrue.getAttribute("aria-checked")).toBe("true");
    expect(swTrue.classList.contains("is-on")).toBe(true);

    // Pending edit also checks === true strictly
    const pendingNonBool = makePendingConfirm(rowTrue, {
      nextValue: "true" as unknown as boolean,
      reset: false,
    });
    const rootPendingFalse = mountTemplate(
      renderSettingsRow(makeCtx({ pendingConfirm: pendingNonBool }), rowTrue),
    );
    expect(rootPendingFalse.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe(
      "false",
    );

    const rowOff = makeSettingsRow({
      id: "e1:dome_off",
      key: "propagation_dome_used",
      label: "Propagation dome",
      option_control: makeBoolOption({ raw_value: false }),
    });
    const pendingTrue = makePendingConfirm(rowOff, { nextValue: true, reset: false });
    const rootPendingTrue = mountTemplate(
      renderSettingsRow(makeCtx({ pendingConfirm: pendingTrue }), rowOff),
    );
    expect(rootPendingTrue.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("links global mixed ratio via aria-describedby and suppresses blank or On/Off mixed badges", () => {
    const mixedRow = makeSettingsRow({
      id: "global:sidebar",
      key: "register_sidebar_dashboard",
      label: "Sidebar",
      description: "Sidebar toggle.",
      value_display: "  Mixed (1/2)  ",
      default_display: "On",
      is_modified: true,
      option_control: makeBoolOption({ raw_value: true, scope: "global" }),
    });
    const root = mountTemplate(renderSettingsRow(makeCtx(), mixedRow));
    const mixedSpan = root.querySelector<HTMLElement>("[data-mixed-value]")!;
    expect(mixedSpan.textContent).toBe("Mixed (1/2)");
    expect(mixedSpan.id).toBeTruthy();

    const sw = root.querySelector<HTMLButtonElement>('[role="switch"]')!;
    const described = (sw.getAttribute("aria-describedby") ?? "").split(/\s+/);
    expect(described).toContain(mixedSpan.id);
    for (const id of described) {
      expect(root.querySelector(`#${CSS.escape(id)}`)).not.toBeNull();
    }

    // Blank, "On", and "Off" displays omit the mixed ratio span
    for (const display of ["   ", "On", "Off"]) {
      const r = makeSettingsRow({
        id: "global:sidebar2",
        key: "register_sidebar_dashboard",
        value_display: display,
        option_control: makeBoolOption({ raw_value: true, scope: "global" }),
      });
      const el = mountTemplate(renderSettingsRow(makeCtx(), r));
      expect(el.querySelector("[data-mixed-value]")).toBeNull();
    }
  });

  it("enforces strict finite numeric parsing and marks corrupt numeric options aria-invalid", () => {
    const invalidRawValues: unknown[] = [
      "",
      "   ",
      false,
      true,
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "0x10",
      "1e999",
      "abc",
      {},
    ];
    for (const raw of invalidRawValues) {
      const row = makeSettingsRow({
        id: "e1:num_bad",
        key: "quiet_max_fan_pct",
        label: "Quiet max fan",
        option_control: makeNumberOption({ raw_value: raw as number }),
      });
      const root = mountTemplate(renderSettingsRow(makeCtx(), row));
      const input = root.querySelector<HTMLInputElement>(
        '[data-option-number="quiet_max_fan_pct"]',
      )!;
      expect(input.value).toBe("");
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(root.querySelector<HTMLButtonElement>("[data-option-dec]")!.disabled).toBe(true);
      expect(root.querySelector<HTMLButtonElement>("[data-option-inc]")!.disabled).toBe(true);
    }

    // Canonicalizes -0 / "-0" to "0" and parses valid finite string decimals
    const negZeroRow = makeSettingsRow({
      id: "e1:neg_zero",
      key: "temp_offset",
      label: "Offset",
      option_control: makeNumberOption({ raw_value: -0, min: -5, max: 5, step: 0.5, unit: " °C " }),
    });
    const rootNegZero = mountTemplate(renderSettingsRow(makeCtx(), negZeroRow));
    const negInput = rootNegZero.querySelector<HTMLInputElement>("[data-option-number]")!;
    expect(negInput.value).toBe("0");
    expect(negInput.getAttribute("aria-invalid")).toBeNull();
    expect(negInput.getAttribute("inputmode")).toBe("decimal");
    expect(negInput.getAttribute("dir")).toBe("ltr");
    expect(rootNegZero.querySelector(".sh-unit-label")?.textContent).toBe("°C");

    const strZeroRow = makeSettingsRow({
      id: "e1:str_neg_zero",
      key: "temp_offset",
      label: "Offset",
      option_control: makeNumberOption({
        raw_value: " -0 " as unknown as number,
        min: -5,
        max: 5,
        step: 1,
        unit: "   ",
      }),
    });
    const rootStrZero = mountTemplate(renderSettingsRow(makeCtx(), strZeroRow));
    expect(rootStrZero.querySelector<HTMLInputElement>("[data-option-number]")!.value).toBe("0");
    expect(rootStrZero.querySelector(".sh-unit-label")).toBeNull();

    // Pending edit with corrupt nextValue falls back baseNum to currentNum while marking input invalid
    const validRow = makeSettingsRow({
      id: "e1:num_valid",
      key: "quiet_max_fan_pct",
      label: "Quiet max fan",
      option_control: makeNumberOption({ raw_value: "50" as unknown as number }),
    });
    const onRequestOptionChange = vi.fn();
    const pendingBadNum = makePendingConfirm(validRow, {
      nextValue: "bad_num" as unknown as number,
    });
    const rootPendingBad = mountTemplate(
      renderSettingsRow(
        makeCtx({ pendingConfirm: pendingBadNum, onRequestOptionChange }),
        validRow,
      ),
    );
    const badPendingInput = rootPendingBad.querySelector<HTMLInputElement>("[data-option-number]")!;
    expect(badPendingInput.value).toBe("");
    expect(badPendingInput.getAttribute("aria-invalid")).toBe("true");
    rootPendingBad.querySelector<HTMLButtonElement>("[data-option-inc]")!.click();
    expect(onRequestOptionChange).toHaveBeenCalledWith(
      validRow,
      validRow.option_control,
      55,
      false,
    );
  });

  it("normalizes non-finite, inverted, and integer-only numeric bounds cleanly", () => {
    // Non-finite min/max/step are dropped/defaulted instead of emitting invalid HTML attributes
    const nonFiniteRow = makeSettingsRow({
      id: "e1:nf",
      key: "custom_num",
      label: "Custom num",
      option_control: makeNumberOption({
        raw_value: 10,
        min: Number.NaN,
        max: Number.POSITIVE_INFINITY,
        step: Number.POSITIVE_INFINITY,
      }),
    });
    const rootNf = mountTemplate(renderSettingsRow(makeCtx(), nonFiniteRow));
    const nfInput = rootNf.querySelector<HTMLInputElement>("[data-option-number]")!;
    expect(nfInput.hasAttribute("min")).toBe(false);
    expect(nfInput.hasAttribute("max")).toBe(false);
    expect(nfInput.getAttribute("step")).toBe("1");
    expect(nfInput.getAttribute("inputmode")).toBe("numeric");

    // Inverted min > max bounds are swapped and negative zero min is canonicalized
    const invertedRow = makeSettingsRow({
      id: "e1:inv",
      key: "inverted_num",
      label: "Inverted num",
      option_control: makeNumberOption({
        raw_value: 50,
        min: 80,
        max: -0,
        step: 0,
      }),
    });
    const rootInv = mountTemplate(renderSettingsRow(makeCtx(), invertedRow));
    const invInput = rootInv.querySelector<HTMLInputElement>("[data-option-number]")!;
    expect(invInput.getAttribute("min")).toBe("0");
    expect(invInput.getAttribute("max")).toBe("80");
    expect(invInput.getAttribute("step")).toBe("1");

    // value_type="int" enforces integer step >= 1 even if step < 1
    const intRow = makeSettingsRow({
      id: "e1:int_step",
      key: "manual_hold_minutes",
      label: "Hold minutes",
      option_control: makeNumberOption({
        value_type: "int",
        raw_value: 30,
        min: 0,
        max: 240,
        step: 0.4,
        unit: "min",
      }),
    });
    const rootInt = mountTemplate(renderSettingsRow(makeCtx({ lang: "de" }), intRow));
    const intInput = rootInt.querySelector<HTMLInputElement>("[data-option-number]")!;
    expect(intInput.getAttribute("step")).toBe("1");
    expect(intInput.getAttribute("inputmode")).toBe("numeric");
    expect(rootInt.querySelector(".sh-unit-label")?.textContent).toBe("Min.");
  });

  it("validates select controls prototype-safely, marks invalid values, and guards busy/invalid changes", () => {
    const onRequestOptionChange = vi.fn();
    // Finite integer select value matches string option value cleanly (e.g. autoflower_hours_on)
    const intSelectRow = makeSettingsRow({
      id: "e1:auto_h",
      key: "autoflower_hours_on",
      label: "Autoflower hours",
      option_control: makeSelectOption({
        raw_value: 20,
        default_value: 18,
        options: [
          { value: "18", label: "18 h" },
          { value: "20", label: "20 h" },
        ],
      }),
    });
    const rootIntSel = mountTemplate(
      renderSettingsRow(makeCtx({ onRequestOptionChange }), intSelectRow),
    );
    const intSel = rootIntSel.querySelector<HTMLSelectElement>("[data-option-select]")!;
    expect(intSel.value).toBe("20");
    expect(intSel.getAttribute("aria-invalid")).toBeNull();

    // No-op change without pendingEdit is ignored
    intSel.dispatchEvent(new Event("change"));
    expect(onRequestOptionChange).not.toHaveBeenCalled();

    // Disallowed/prototype key value in synthetic change event snaps back without calling handler
    Object.defineProperty(intSel, "value", {
      configurable: true,
      writable: true,
      value: "toString",
    });
    intSel.dispatchEvent(new Event("change"));
    expect(onRequestOptionChange).not.toHaveBeenCalled();
    expect(intSel.value).toBe("20");

    // Non-finite number or boolean raw_value resolves to "" and marks select aria-invalid="true"
    for (const badRaw of [Number.NaN, true, null]) {
      const badRow = makeSettingsRow({
        id: "e1:bad_sel",
        key: "fusion_strategy",
        label: "Fusion",
        option_control: makeSelectOption({ raw_value: badRaw as unknown as string }),
      });
      const badRoot = mountTemplate(renderSettingsRow(makeCtx(), badRow));
      expect(badRoot.querySelector("select")?.getAttribute("aria-invalid")).toBe("true");
    }

    // Empty/undefined options disables select and marks aria-invalid="true"
    const emptyOptsRow = makeSettingsRow({
      id: "e1:empty_sel",
      key: "fusion_strategy",
      label: "Fusion",
      option_control: makeSelectOption({ options: undefined }),
    });
    const emptyRoot = mountTemplate(renderSettingsRow(makeCtx(), emptyOptsRow));
    const emptySel = emptyRoot.querySelector<HTMLSelectElement>("select")!;
    expect(emptySel.disabled).toBe(true);
    expect(emptySel.getAttribute("aria-invalid")).toBe("true");

    // Busy select rejects synthetic change events and snaps back
    const busySelRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({ busyIds: new Set([intSelectRow.id]), onRequestOptionChange }),
        intSelectRow,
      ),
    );
    const busySel = busySelRoot.querySelector<HTMLSelectElement>("select")!;
    expect(busySel.getAttribute("aria-busy")).toBe("true");
    busySel.value = "18";
    busySel.dispatchEvent(new Event("change"));
    expect(onRequestOptionChange).not.toHaveBeenCalled();
    expect(busySel.value).toBe("20");

    // Pending edit allows selecting back to currentVal to cancel confirm bar
    const pendingSel = makePendingConfirm(intSelectRow, { nextValue: "18" });
    const pendingRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({ pendingConfirm: pendingSel, onRequestOptionChange }),
        intSelectRow,
      ),
    );
    const pSel = pendingRoot.querySelector<HTMLSelectElement>("select")!;
    expect(pSel.value).toBe("18");
    pSel.value = "20";
    pSel.dispatchEvent(new Event("change"));
    expect(onRequestOptionChange).toHaveBeenCalledWith(
      intSelectRow,
      intSelectRow.option_control,
      "20",
      false,
    );
  });

  it("enforces HH:MM bounds on option time controls, marks invalid times, and guards busy/no-op changes", () => {
    const onRequestOptionChange = vi.fn();
    // Normalizes HH:MM:SS with horizontal padding to HH:MM
    const timeRow = makeSettingsRow({
      id: "e1:qstart",
      key: "quiet_hours_start",
      label: "Quiet start",
      option_control: makeTimeOption({ raw_value: " 22:00:00 " }),
    });
    const root = mountTemplate(renderSettingsRow(makeCtx({ onRequestOptionChange }), timeRow));
    const timeInput = root.querySelector<HTMLInputElement>(
      '[data-option-time="quiet_hours_start"]',
    )!;
    expect(timeInput.value).toBe("22:00");
    expect(timeInput.getAttribute("dir")).toBe("ltr");
    expect(timeInput.getAttribute("aria-invalid")).toBeNull();

    // Invalid HH:MM inputs ("24:00", "25:99", "06:60", "22:00\n", "") snap back without firing
    for (const bad of ["24:00", "25:99", "06:60", "22:00\n", ""]) {
      Object.defineProperty(timeInput, "value", { configurable: true, writable: true, value: bad });
      timeInput.dispatchEvent(new Event("change"));
      expect(timeInput.value).toBe("22:00");
    }
    expect(onRequestOptionChange).not.toHaveBeenCalled();

    // Unchanged normalized time ("22:00:00") snaps back without pendingEdit
    Object.defineProperty(timeInput, "value", {
      configurable: true,
      writable: true,
      value: "22:00:00",
    });
    timeInput.dispatchEvent(new Event("change"));
    expect(timeInput.value).toBe("22:00");
    expect(onRequestOptionChange).not.toHaveBeenCalled();

    // Valid new time with seconds normalizes to HH:MM and commits
    Object.defineProperty(timeInput, "value", {
      configurable: true,
      writable: true,
      value: "23:15:45",
    });
    timeInput.dispatchEvent(new Event("change"));
    expect(timeInput.value).toBe("23:15");
    expect(onRequestOptionChange).toHaveBeenCalledWith(
      timeRow,
      timeRow.option_control,
      "23:15",
      false,
    );

    // Corrupt persisted/pending time sets aria-invalid="true" and omits aria-describedby when no metadata
    const badTimeRow = makeSettingsRow({
      id: "e1:bad_time",
      key: "quiet_hours_start",
      label: "Quiet start",
      description: "",
      option_control: makeTimeOption({ raw_value: "25:99" }),
    });
    const badTimeRoot = mountTemplate(renderSettingsRow(makeCtx(), badTimeRow));
    const badInput = badTimeRoot.querySelector<HTMLInputElement>("[data-option-time]")!;
    expect(badInput.value).toBe("");
    expect(badInput.getAttribute("aria-invalid")).toBe("true");
    expect(badInput.hasAttribute("aria-describedby")).toBe(false);

    const pendingBadTime = makePendingConfirm(timeRow, { nextValue: "99:99" });
    const pendingBadRoot = mountTemplate(
      renderSettingsRow(makeCtx({ pendingConfirm: pendingBadTime }), timeRow),
    );
    expect(pendingBadRoot.querySelector("[data-option-time]")?.getAttribute("aria-invalid")).toBe(
      "true",
    );

    const pendingGoodTime = makePendingConfirm(timeRow, { nextValue: "21:30:00" });
    const pendingGoodRoot = mountTemplate(
      renderSettingsRow(makeCtx({ pendingConfirm: pendingGoodTime }), timeRow),
    );
    expect(pendingGoodRoot.querySelector<HTMLInputElement>("[data-option-time]")!.value).toBe(
      "21:30",
    );

    // Busy time input ignores synthetic change events and snaps back
    onRequestOptionChange.mockClear();
    const busyRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({ busyIds: new Set([timeRow.id]), onRequestOptionChange }),
        timeRow,
      ),
    );
    const busyTime = busyRoot.querySelector<HTMLInputElement>("[data-option-time]")!;
    expect(busyTime.getAttribute("aria-busy")).toBe("true");
    busyTime.value = "21:00";
    busyTime.dispatchEvent(new Event("change"));
    expect(onRequestOptionChange).not.toHaveBeenCalled();
    expect(busyTime.value).toBe("22:00");
  });

  it("degrades gracefully when runtime domain or option value_type is unrecognized", () => {
    const unknownInlineRow = makeSettingsRow({
      id: "e1:unk_inline",
      key: "unknown_inline",
      label: "Unknown entity",
      value_display: "42",
      deep_link: "/config/integrations/integration/kraut_control",
      entity_control: {
        entity_id: "button.unknown",
        domain: "button" as unknown as SettingsEntityControl["domain"],
        disabled_in_registry: false,
      },
    });
    const inlineRoot = mountTemplate(renderSettingsRow(makeCtx(), unknownInlineRow));
    expect(inlineRoot.querySelector('[data-deep-link="unknown_inline"]')).not.toBeNull();

    const unknownOptionRow = makeSettingsRow({
      id: "e1:unk_opt",
      key: "unknown_option",
      label: "Unknown option",
      value_display: "custom",
      deep_link: "/config/integrations/integration/kraut_control",
      option_control: {
        ...makeNumberOption(),
        value_type: "json" as unknown as SettingsOptionControl["value_type"],
      },
    });
    const optRoot = mountTemplate(renderSettingsRow(makeCtx(), unknownOptionRow));
    expect(optRoot.querySelector('[data-deep-link="unknown_option"]')).not.toBeNull();
  });
});

describe("Numeric stepper — 1e-6 float tolerance parity, overflow, and busy guards", () => {
  it("applies 1e-6 tolerance to unchanged detection, min/max disabling, and aria-invalid bounds", () => {
    const onRequestOptionChange = vi.fn();
    // Fine step to verify exact 1e-6 threshold on @change
    const fineRow = makeSettingsRow({
      id: "e1:fine",
      key: "fine_factor",
      label: "Fine factor",
      option_control: makeNumberOption({
        raw_value: 0.5,
        min: 0.3,
        max: 0.8,
        step: 1e-7,
        unit: null,
      }),
    });
    const root = mountTemplate(renderSettingsRow(makeCtx({ onRequestOptionChange }), fineRow));
    const input = root.querySelector<HTMLInputElement>("[data-option-number]")!;

    // Within 1e-6 tolerance -> treated as unchanged and snapped back
    input.value = "0.5000005";
    input.dispatchEvent(new Event("change"));
    expect(onRequestOptionChange).not.toHaveBeenCalled();
    expect(input.value).toBe("0.5");

    // Beyond 1e-6 tolerance -> commits cleanly
    input.value = "0.500002";
    input.dispatchEvent(new Event("change"));
    expect(onRequestOptionChange).toHaveBeenCalledWith(
      fineRow,
      fineRow.option_control,
      0.500002,
      false,
    );

    // Invalid non-decimal / hex / empty strings snap back
    onRequestOptionChange.mockClear();
    for (const bad of ["", "0x10", "Infinity", "abc"]) {
      Object.defineProperty(input, "value", { configurable: true, writable: true, value: bad });
      input.dispatchEvent(new Event("change"));
      expect(input.value).toBe("0.5");
    }
    expect(onRequestOptionChange).not.toHaveBeenCalled();

    // Boundary 1e-6 tolerance: within 1e-6 of min disables dec and stays valid
    const nearMinRow = makeSettingsRow({
      id: "e1:near_min",
      key: "near_min",
      option_control: makeNumberOption({ raw_value: 0.3000004, min: 0.3, max: 0.8, step: 0.01 }),
    });
    const nearMinRoot = mountTemplate(renderSettingsRow(makeCtx(), nearMinRow));
    expect(nearMinRoot.querySelector<HTMLButtonElement>("[data-option-dec]")!.disabled).toBe(true);
    expect(
      nearMinRoot.querySelector("[data-option-number]")?.getAttribute("aria-invalid"),
    ).toBeNull();

    // Slightly below min within 1e-6 stays valid; below min - 1e-6 marks aria-invalid="true"
    const barelyBelowMin = makeSettingsRow({
      id: "e1:barely_low",
      key: "barely_low",
      option_control: makeNumberOption({ raw_value: 0.2999995, min: 0.3, max: 0.8, step: 0.01 }),
    });
    expect(
      mountTemplate(renderSettingsRow(makeCtx(), barelyBelowMin))
        .querySelector("[data-option-number]")
        ?.getAttribute("aria-invalid"),
    ).toBeNull();

    const outOfRangeLow = makeSettingsRow({
      id: "e1:too_low",
      key: "too_low",
      option_control: makeNumberOption({ raw_value: 0.29, min: 0.3, max: 0.8, step: 0.01 }),
    });
    expect(
      mountTemplate(renderSettingsRow(makeCtx(), outOfRangeLow))
        .querySelector("[data-option-number]")
        ?.getAttribute("aria-invalid"),
    ).toBe("true");

    const outOfRangeHigh = makeSettingsRow({
      id: "e1:too_high",
      key: "too_high",
      option_control: makeNumberOption({ raw_value: 0.85, min: 0.3, max: 0.8, step: 0.01 }),
    });
    const highRoot = mountTemplate(renderSettingsRow(makeCtx(), outOfRangeHigh));
    expect(highRoot.querySelector("[data-option-number]")?.getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(highRoot.querySelector<HTMLButtonElement>("[data-option-inc]")!.disabled).toBe(true);
  });

  it("guards stepper clicks on busy, null base, overflow, and sub-tolerance step deltas", () => {
    const onCommitNumber = vi.fn();
    const liveRow = makeSettingsRow({
      id: "e1:live_num",
      key: "max_exhaust_speed",
      label: "Max exhaust",
      value_display: "—",
      entity_control: {
        entity_id: "number.exh",
        domain: "number",
        min: 10,
        max: 100,
        step: 5,
        unit: "%",
        disabled_in_registry: false,
      },
    });

    // Unavailable live entity -> baseNum is null -> buttons disabled & invalid @change snaps back to ""
    const unavailRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({
          hass: createMockHass({ states: { "number.exh": { state: "unavailable" } } }).hass,
          onCommitNumber,
        }),
        { ...liveRow, description: "" },
      ),
    );
    const unavailInput = unavailRoot.querySelector<HTMLInputElement>("[data-inline-number]")!;
    expect(unavailInput.hasAttribute("aria-describedby")).toBe(false);
    unavailRoot
      .querySelector<HTMLButtonElement>("[data-step-inc]")!
      .dispatchEvent(new MouseEvent("click"));
    unavailInput.value = "";
    unavailInput.dispatchEvent(new Event("change"));
    expect(unavailInput.value).toBe("");
    expect(onCommitNumber).not.toHaveBeenCalled();

    // Busy live stepper ignores both synthetic step click and change event
    const busyRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({
          hass: createMockHass({ states: { "number.exh": { state: "50" } } }).hass,
          busyIds: new Set([liveRow.id]),
          onCommitNumber,
        }),
        liveRow,
      ),
    );
    const busyInput = busyRoot.querySelector<HTMLInputElement>("[data-inline-number]")!;
    expect(busyInput.getAttribute("aria-busy")).toBe("true");
    busyRoot
      .querySelector<HTMLButtonElement>("[data-step-dec]")!
      .dispatchEvent(new MouseEvent("click"));
    busyInput.value = "60";
    busyInput.dispatchEvent(new Event("change"));
    expect(onCommitNumber).not.toHaveBeenCalled();
    expect(busyInput.value).toBe("50");

    // Floating-point overflow on + step does not emit Infinity
    const onRequestOptionChange = vi.fn();
    const overflowRow = makeSettingsRow({
      id: "e1:overflow",
      key: "huge_val",
      option_control: makeNumberOption({
        raw_value: Number.MAX_VALUE,
        min: null,
        max: null,
        step: Number.MAX_VALUE,
      }),
    });
    const overflowRoot = mountTemplate(
      renderSettingsRow(makeCtx({ onRequestOptionChange }), overflowRow),
    );
    overflowRoot.querySelector<HTMLButtonElement>("[data-option-inc]")!.click();
    expect(onRequestOptionChange).not.toHaveBeenCalled();

    // Step smaller than 1e-6 produces unchanged candidate and skips commit
    const subTolRow = makeSettingsRow({
      id: "e1:subtol",
      key: "tiny_step",
      option_control: makeNumberOption({
        raw_value: 1,
        min: 0,
        max: 2,
        step: 1e-7,
      }),
    });
    const subTolRoot = mountTemplate(
      renderSettingsRow(makeCtx({ onRequestOptionChange }), subTolRow),
    );
    subTolRoot.querySelector<HTMLButtonElement>("[data-option-inc]")!.click();
    expect(onRequestOptionChange).not.toHaveBeenCalled();
  });

  it("supports inline switch, select, and disabled-in-registry controls cleanly", () => {
    const onCallEntityControl = vi.fn();
    const onOpenMoreInfo = vi.fn();
    const swRow = makeSettingsRow({
      id: "e1:sw",
      key: "quiet_hours_enabled",
      label: "Quiet hours",
      value_display: "Off",
      entity_control: {
        entity_id: " switch.quiet ",
        domain: "switch",
        disabled_in_registry: false,
      },
    });
    const swRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({
          hass: createMockHass({ states: { "switch.quiet": { state: "off" } } }).hass,
          onCallEntityControl,
        }),
        swRow,
      ),
    );
    swRoot.querySelector<HTMLButtonElement>('[data-inline-switch="switch.quiet"]')!.click();
    expect(onCallEntityControl).toHaveBeenCalledWith(swRow, "switch", "turn_on", {});

    // Inline select ignores no-op change to same value and handles undefined options
    const selRow = makeSettingsRow({
      id: "e1:sel",
      key: "light_mode",
      label: "Light mode",
      value_display: "Manual",
      entity_control: {
        entity_id: "select.mode",
        domain: "select",
        options: [
          { value: "manual", label: "Manual" },
          { value: "ppfd", label: "PPFD" },
        ],
        disabled_in_registry: false,
      },
    });
    const selRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({
          hass: createMockHass({ states: { "select.mode": { state: "manual" } } }).hass,
          onCallEntityControl,
        }),
        selRow,
      ),
    );
    const selEl = selRoot.querySelector<HTMLSelectElement>('[data-inline-select="select.mode"]')!;
    selEl.dispatchEvent(new Event("change"));
    expect(onCallEntityControl).toHaveBeenCalledTimes(1);

    const noOptsInline = makeSettingsRow({
      id: "e1:sel_empty",
      key: "light_mode_empty",
      label: "Light mode empty",
      description: "",
      entity_control: {
        entity_id: "select.empty",
        domain: "select",
        options: undefined,
        disabled_in_registry: false,
      },
    });
    const noOptsRoot = mountTemplate(renderSettingsRow(makeCtx(), noOptsInline));
    const emptyInlineSel = noOptsRoot.querySelector<HTMLSelectElement>("select")!;
    expect(emptyInlineSel.disabled).toBe(true);
    expect(emptyInlineSel.hasAttribute("aria-describedby")).toBe(false);

    // Disabled in registry attaches aria-describedby when metadata present and omits when absent
    const disabledRow = makeSettingsRow({
      id: "e1:disabled",
      key: "ramp",
      label: "Sunrise ramp",
      description: "Disabled entity description.",
      entity_control: {
        entity_id: "number.ramp",
        domain: "number",
        disabled_in_registry: true,
      },
    });
    const disabledRoot = mountTemplate(renderSettingsRow(makeCtx({ onOpenMoreInfo }), disabledRow));
    const cta = disabledRoot.querySelector<HTMLButtonElement>('[data-open-entity="number.ramp"]')!;
    expect(cta.getAttribute("aria-describedby")).toBeTruthy();
    cta.click();
    expect(onOpenMoreInfo).toHaveBeenCalledWith("number.ramp");

    const disabledNoDescRoot = mountTemplate(
      renderSettingsRow(makeCtx(), { ...disabledRow, description: "" }),
    );
    expect(
      disabledNoDescRoot
        .querySelector('[data-open-entity="number.ramp"]')
        ?.hasAttribute("aria-describedby"),
    ).toBe(false);
  });
});

describe("renderLightsOnShiftSection — HH:MM validation, counters, ARIA IDs, and busy states", () => {
  it("validates HH:MM bounds on activeShift and row.value_display, clamping invalid steps/counters", () => {
    const onToggleOpen = vi.fn();
    const rowInvalidDisplay = makeSettingsRow({
      id: "e1:lights_on_time",
      key: "lights_on_time",
      label: "Lights-on time",
      value_display: "25:99",
      entry_id: "entry_alpha",
    });
    const shiftCtx = makeShiftCtx({
      onToggleOpen,
      activeShift: {
        start_time: "06:00",
        current_time: "24:00",
        target_time: "99:99",
        max_minutes_per_day: 999,
        direction: "later",
        completed_steps: -3,
        total_steps: Number.NaN,
      },
    });
    const root = mountTemplate(
      renderSettingsRow(makeCtx({ lightsOnShift: shiftCtx }), rowInvalidDisplay),
    );
    // Invalid activeShift times + invalid value_display fall back safely to 06:00 and 30 min/day
    const summaryText =
      root.querySelector('[data-settings-active-shift="true"]')?.textContent ?? "";
    expect(summaryText).toContain("06:00 → 06:00");
    expect(summaryText).toContain("0/0");
    expect(summaryText).toContain("30 min/day");

    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    expect(onToggleOpen).toHaveBeenCalledWith("06:00", 30);

    // Valid row.value_display with seconds (" 07:30:00 ") is used when activeShift is null
    onToggleOpen.mockClear();
    const rowValidDisplay = makeSettingsRow({
      id: "e1:lights_on_time_2",
      key: "lights_on_time",
      label: "Lights-on time",
      value_display: " 07:30:00 ",
      entry_id: "entry_alpha",
    });
    const rootValid = mountTemplate(
      renderSettingsRow(
        makeCtx({ lightsOnShift: makeShiftCtx({ onToggleOpen }) }),
        rowValidDisplay,
      ),
    );
    rootValid.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    expect(onToggleOpen).toHaveBeenCalledWith("07:30", 30);

    // Non-string runtime value_display falls back to 06:00
    onToggleOpen.mockClear();
    const rowNullDisplay = makeSettingsRow({
      id: "e1:lights_on_time_3",
      key: "lights_on_time",
      label: "Lights-on time",
      value_display: null as unknown as string,
      entry_id: "entry_alpha",
    });
    const rootNull = mountTemplate(
      renderSettingsRow(makeCtx({ lightsOnShift: makeShiftCtx({ onToggleOpen }) }), rowNullDisplay),
    );
    rootNull.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    expect(onToggleOpen).toHaveBeenCalledWith("06:00", 30);
  });

  it("handles change events, entry-scoped ARIA IDs, busy attributes, and resolveRowShiftContext guards", () => {
    const onTargetTimeChange = vi.fn();
    const onStepMinutesChange = vi.fn();
    const onConfirmShift = vi.fn();

    const row = makeSettingsRow({
      id: "e:alpha/1:lights_on_time",
      key: "lights_on_time",
      label: "Lights-on time",
      value_display: "06:00",
      entry_id: "e:alpha/1",
    });

    // Busy open shift panel with active shift + both confirm bars verifies aria-busy, aria-controls, aria-describedby
    const shiftOpenBusy = makeShiftCtx({
      entryId: "e:alpha/1",
      activeShift: {
        start_time: "06:00",
        current_time: "06:30",
        target_time: "08:00",
        max_minutes_per_day: 20,
        direction: "later",
        completed_steps: 2.9,
        total_steps: 5,
      },
      open: true,
      targetTime: "09:00",
      stepMinutes: "15",
      confirming: true,
      cancelConfirming: true,
      busy: true,
      onTargetTimeChange,
      onStepMinutesChange,
      onConfirmShift,
    });
    const rootBusy = mountTemplate(
      renderSettingsRow(makeCtx({ getLightsOnShift: () => shiftOpenBusy }), row, {
        compactHardware: true,
      }),
    );

    const toggleBtn = rootBusy.querySelector<HTMLButtonElement>(
      '[data-settings-shift-toggle="true"]',
    )!;
    const panel = rootBusy.querySelector<HTMLElement>('[data-settings-shift-panel="true"]')!;
    expect(toggleBtn.getAttribute("aria-controls")).toBe(panel.id);
    expect(toggleBtn.getAttribute("aria-busy")).toBe("true");
    expect(panel.id).toMatch(/^sh-lights-shift-panel-[a-zA-Z0-9_-]+$/);

    const cancelShiftBtn = rootBusy.querySelector<HTMLButtonElement>(
      '[data-settings-cancel-shift="true"]',
    )!;
    const cancelBar = rootBusy.querySelector<HTMLElement>(
      '[data-shift-cancel-confirm-bar="true"]',
    )!;
    expect(cancelShiftBtn.getAttribute("aria-controls")).toBe(cancelBar.id);
    expect(cancelBar.getAttribute("aria-describedby")).toBeTruthy();
    expect(
      rootBusy.querySelector(`#${CSS.escape(cancelBar.getAttribute("aria-describedby")!)}`),
    ).not.toBeNull();

    const confirmBar = rootBusy.querySelector<HTMLElement>('[data-shift-confirm-bar="true"]')!;
    expect(confirmBar.getAttribute("aria-describedby")).toBeTruthy();
    expect(
      rootBusy.querySelector(`#${CSS.escape(confirmBar.getAttribute("aria-describedby")!)}`),
    ).not.toBeNull();

    const timeInput = rootBusy.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    const stepInput = rootBusy.querySelector<HTMLInputElement>('[data-shift-step-minutes="true"]')!;
    expect(timeInput.getAttribute("aria-busy")).toBe("true");
    expect(timeInput.getAttribute("dir")).toBe("ltr");
    expect(stepInput.getAttribute("aria-busy")).toBe("true");
    expect(stepInput.getAttribute("dir")).toBe("ltr");
    expect(stepInput.getAttribute("inputmode")).toBe("numeric");

    // Labels match input IDs cleanly
    const labels = [...rootBusy.querySelectorAll<HTMLLabelElement>(".sh-shift-field-lbl")];
    expect(labels[0]?.getAttribute("for")).toBe(timeInput.id);
    expect(labels[1]?.getAttribute("for")).toBe(stepInput.id);

    // Dispatch both input and change on both fields
    timeInput.value = "10:00";
    timeInput.dispatchEvent(new Event("change"));
    expect(onTargetTimeChange).toHaveBeenCalledWith("10:00");
    stepInput.value = "25";
    stepInput.dispatchEvent(new Event("change"));
    expect(onStepMinutesChange).toHaveBeenCalledWith("25");

    // Non-confirming busy panel sets aria-busy on schedule button and supports empty entryId fallback
    const shiftScheduleBusy = makeShiftCtx({
      entryId: "",
      open: true,
      targetTime: "09:00",
      stepMinutes: "15",
      confirming: false,
      busy: true,
    });
    const rowNoEntry = makeSettingsRow({
      id: "row_shift_fallback",
      key: "lights_on_time",
      value_display: "06:00",
      entry_id: null,
    });
    const rootSchedBusy = mountTemplate(
      renderSettingsRow(makeCtx({ lightsOnShift: shiftScheduleBusy }), rowNoEntry),
    );
    expect(
      rootSchedBusy.querySelector('[data-shift-schedule-btn="true"]')?.getAttribute("aria-busy"),
    ).toBe("true");
    expect(rootSchedBusy.querySelector('[data-settings-shift-panel="true"]')?.id).toBe(
      "sh-lights-shift-panel-row_shift_fallback",
    );

    // Mismatched entryId or missing shift context suppresses shift section
    const mismatchedRow = makeSettingsRow({
      id: "other:lights_on_time",
      key: "lights_on_time",
      entry_id: "entry_other",
    });
    const mismatchedRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({ lightsOnShift: makeShiftCtx({ entryId: "entry_alpha" }) }),
        mismatchedRow,
      ),
    );
    expect(mismatchedRoot.querySelector('[data-lights-on-shift-controls="true"]')).toBeNull();

    const absentShiftRoot = mountTemplate(
      renderSettingsRow(makeCtx({ lightsOnShift: undefined }), mismatchedRow),
    );
    expect(absentShiftRoot.querySelector('[data-lights-on-shift-controls="true"]')).toBeNull();
  });
});

describe("Prototype safety, deep links, ARIA contracts, DOM IDs, and paired rows", () => {
  it("guards hint tones with Object.hasOwn and keeps aria-describedby synchronized with hint suppression", () => {
    for (const protoTone of ["toString", "constructor", "__proto__", "unknown", null]) {
      const row = makeSettingsRow({
        id: "e1:hint_proto",
        key: "max_exhaust_speed",
        label: "Max exhaust",
        description: "Desc",
        effective_hint: "Calm info note.",
        effective_tone: protoTone as unknown as SettingsRowItem["effective_tone"],
        option_control: makeBoolOption(),
      });
      const root = mountTemplate(renderSettingsRow(makeCtx(), row));
      const hintEl = root.querySelector<HTMLElement>("[data-effective-hint]")!;
      expect(hintEl.className).toBe("sh-note-info");
      expect(hintEl.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:information-outline");
      const sw = root.querySelector<HTMLButtonElement>('[role="switch"]')!;
      expect(sw.getAttribute("aria-describedby")).toContain(hintEl.id);
    }

    // Suppressed inactive info hint is neither rendered nor referenced in aria-describedby
    const suppressedRow = makeSettingsRow({
      id: "e1:suppressed",
      key: "manual_target_temp",
      label: "Manual target",
      description: "",
      effective_hint: "Only in manual mode.",
      effective_tone: "info",
      option_control: makeBoolOption(),
    });
    const suppRoot = mountTemplate(
      renderSettingsRow(makeCtx(), suppressedRow, { suppressInactiveInfoHint: true }),
    );
    expect(suppRoot.querySelector("[data-effective-hint]")).toBeNull();
    expect(suppRoot.querySelector('[role="switch"]')?.hasAttribute("aria-describedby")).toBe(false);

    // Suppressed inactive info hint IS kept for disabled_in_registry entities
    const disabledHintRow = makeSettingsRow({
      id: "e1:disabled_hint",
      key: "ramp",
      label: "Ramp",
      description: "",
      effective_hint: "Disabled in HA.",
      effective_tone: "info",
      entity_control: {
        entity_id: "number.ramp",
        domain: "number",
        disabled_in_registry: true,
      },
    });
    const disabledHintRoot = mountTemplate(
      renderSettingsRow(makeCtx(), disabledHintRow, { suppressInactiveInfoHint: true }),
    );
    expect(disabledHintRoot.querySelector("[data-effective-hint]")).not.toBeNull();

    // Non-info tones render accented .sh-hint.is-warn / .sh-hint.is-ok
    const warnRow = makeSettingsRow({
      id: "e1:warn_hint",
      key: "max_exhaust_speed",
      effective_hint: "Active cap.",
      effective_tone: "warn",
    });
    const warnRoot = mountTemplate(
      renderSettingsRow(makeCtx(), warnRow, { suppressInactiveInfoHint: true }),
    );
    expect(warnRoot.querySelector(".sh-hint.is-warn")).not.toBeNull();
    expect(warnRoot.querySelector(".sh-hint.is-warn ha-icon")?.getAttribute("icon")).toBe(
      "mdi:alert-outline",
    );
  });

  it("sanitizes unsafe deep links to non-link value stacks and renders safe links with ARIA", () => {
    const unsafeLinks: Array<string | null> = [
      "javascript:alert(1)",
      "DATA:text/html,boom",
      "//evil.example/path",
      "/path with spaces",
      "/path\ninjected",
      "/path\u0001ctrl",
      "/path\u007fdel",
      "/path\\backslash",
      "   ",
      null,
    ];
    for (const badLink of unsafeLinks) {
      const row = makeSettingsRow({
        id: "e1:hw_unsafe",
        key: "exhaust_fan",
        label: "Exhaust fan",
        value_display: "fan.exhaust",
        default_display: "None",
        is_modified: true,
        deep_link: badLink as unknown as string,
      });
      const root = mountTemplate(renderSettingsRow(makeCtx(), row, { compactHardware: true }));
      expect(root.querySelector("a")).toBeNull();
      expect(root.querySelector(".sh-value-stack .sh-value-text")?.textContent).toBe("fan.exhaust");
      expect(root.querySelector("[data-default-caption]")).not.toBeNull();
    }

    const onDeepLinkClick = vi.fn();
    const safeRow = makeSettingsRow({
      id: "e1:hw_safe",
      key: "exhaust_fan",
      label: "Exhaust fan",
      description: "Primary exhaust hardware.",
      value_display: "fan.exhaust",
      requires_reload: true,
      is_modified: true,
      deep_link: " /config/integrations/integration/kraut_control ",
    });
    const root = mountTemplate(
      renderSettingsRow(makeCtx({ onDeepLinkClick, highlightedRowKey: "exhaust_fan" }), safeRow, {
        compactHardware: true,
      }),
    );
    expect(root.querySelector(".sh-row.is-hardware.is-modified.is-highlighted")).not.toBeNull();
    expect(root.querySelector(".sh-badge.is-reload")).not.toBeNull();
    const link = root.querySelector<HTMLAnchorElement>('[data-deep-link="exhaust_fan"]')!;
    expect(link.getAttribute("href")).toBe("/config/integrations/integration/kraut_control");
    expect(link.getAttribute("aria-describedby")).toBeTruthy();
    link.click();
    expect(onDeepLinkClick).toHaveBeenCalledWith(
      expect.any(MouseEvent),
      "/config/integrations/integration/kraut_control",
    );

    // Safe hardware link with no description/hint/default omits aria-describedby
    const bareLinkRoot = mountTemplate(
      renderSettingsRow(makeCtx(), { ...safeRow, description: "", is_modified: false }),
    );
    expect(
      bareLinkRoot
        .querySelector('[data-deep-link="exhaust_fan"]')
        ?.hasAttribute("aria-describedby"),
    ).toBe(false);
  });

  it("enforces WAI-ARIA switch, confirm-bar, reset-button, and tooltip edge cases", () => {
    const onRequestOptionChange = vi.fn();
    const onApplyConfirmed = vi.fn();
    const onCancelConfirm = vi.fn();

    // Busy switch exposes aria-disabled="true", aria-busy="true", and ignores synthetic clicks
    const row = makeSettingsRow({
      id: "e1:busy_sw",
      key: "dome",
      label: "Dome",
      description: "   ",
      menu_path: "   ",
      can_reset: true,
      default_display: "   ",
      option_control: makeBoolOption({ raw_value: true }),
    });
    const busyPending = makePendingConfirm(row, {
      rowId: "",
      midRunRisky: false,
      requiresReload: false,
    });
    const root = mountTemplate(
      renderSettingsRow(
        makeCtx({
          busyIds: new Set([row.id, ""]),
          pendingConfirm: { ...busyPending, rowId: row.id },
          onRequestOptionChange,
          onApplyConfirmed,
          onCancelConfirm,
        }),
        row,
      ),
    );
    // Empty menu_path and description omit kc-tooltip
    expect(root.querySelector("kc-tooltip")).toBeNull();

    const sw = root.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw.getAttribute("aria-disabled")).toBe("true");
    expect(sw.getAttribute("aria-busy")).toBe("true");
    sw.dispatchEvent(new MouseEvent("click"));
    expect(onRequestOptionChange).not.toHaveBeenCalled();

    // Reset button uses fallback label without blank default value and guards busy click
    const resetBtn = root.querySelector<HTMLButtonElement>('[data-reset-row="dome"]')!;
    expect(resetBtn.getAttribute("aria-label")).toBe("Reset Dome to default");
    expect(resetBtn.getAttribute("aria-busy")).toBe("true");
    resetBtn.dispatchEvent(new MouseEvent("click"));
    expect(onRequestOptionChange).not.toHaveBeenCalled();

    // Reset button with null default_display falls back to reset_to_default label
    const nullDefaultRoot = mountTemplate(
      renderSettingsRow(makeCtx(), { ...row, default_display: null }),
    );
    expect(
      nullDefaultRoot.querySelector('[data-reset-row="dome"]')?.getAttribute("aria-label"),
    ).toBe("Reset Dome to default");

    // Busy confirm bar omits aria-describedby when no notes, guards busy Apply/Cancel synthetic clicks
    const confirmBar = root.querySelector<HTMLElement>('[data-confirm-bar="dome"]')!;
    expect(confirmBar.hasAttribute("aria-describedby")).toBe(false);
    confirmBar
      .querySelector<HTMLButtonElement>("[data-confirm-apply]")!
      .dispatchEvent(new MouseEvent("click"));
    confirmBar
      .querySelector<HTMLButtonElement>("[data-confirm-cancel]")!
      .dispatchEvent(new MouseEvent("click"));
    expect(onApplyConfirmed).not.toHaveBeenCalled();
    expect(onCancelConfirm).not.toHaveBeenCalled();

    // Confirm bar with empty rowId falls back to pending.key and links both midRunRisky & requiresReload notes
    const emptyIdRow = makeSettingsRow({
      id: "",
      key: "fusion_strategy",
      label: "Fusion",
      description: "Fallback tooltip description.",
      menu_path: "",
      option_control: makeBoolOption(),
    });
    const bothNotesPending = makePendingConfirm(emptyIdRow, {
      rowId: "",
      key: "fusion_strategy",
      midRunRisky: true,
      requiresReload: true,
    });
    const bothNotesRoot = mountTemplate(
      renderSettingsRow(
        makeCtx({
          pendingConfirm: bothNotesPending,
          onApplyConfirmed,
          onCancelConfirm,
        }),
        emptyIdRow,
      ),
    );
    // Empty menu_path falls back to description in tooltip
    expect(bothNotesRoot.querySelector("kc-tooltip")?.getAttribute("text")).toBe(
      "Fallback tooltip description.",
    );
    const bar = bothNotesRoot.querySelector<HTMLElement>('[data-confirm-bar="fusion_strategy"]')!;
    const noteIds = (bar.getAttribute("aria-describedby") ?? "").split(/\s+/);
    expect(noteIds).toHaveLength(2);
    for (const id of noteIds) {
      expect(bothNotesRoot.querySelector(`#${CSS.escape(id)}`)).not.toBeNull();
    }
    bar.querySelector<HTMLButtonElement>("[data-confirm-apply]")!.click();
    bar.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!.click();
    expect(onApplyConfirmed).toHaveBeenCalledWith(bothNotesPending);
    expect(onCancelConfirm).toHaveBeenCalledTimes(1);
  });

  it("generates unique collision-free DOM IDs and renders paired rows with <bdi> isolation", () => {
    // Distinct raw IDs that collapse to the same slug still get distinct hashed DOM IDs
    const rowA = makeSettingsRow({
      id: "box:a/b",
      key: "min_exhaust_speed",
      label: "Min",
      description: "Lower speed bound.",
      value_display: "20%",
      option_control: makeNumberOption({ raw_value: 20 }),
    });
    const rowB = makeSettingsRow({
      id: "box/a:b",
      key: "max_exhaust_speed",
      label: "Max",
      description: "Upper speed bound.",
      value_display: "80%",
      is_modified: true,
      is_active_limit: true,
      option_control: makeNumberOption({ raw_value: 80 }),
    });

    const pairSpec: SettingPairSpec = {
      id: "exhaust_speed",
      firstKey: "min_exhaust_speed",
      secondKey: "max_exhaust_speed",
      titleKey: "pair_exhaust_speed",
      firstLabelKey: "pair_min",
      secondLabelKey: "pair_max",
    };

    const pendingSecond = makePendingConfirm(rowB, { nextValue: 90, nextDisplay: "90%" });
    const root = mountTemplate(
      renderPairedSettingsRow(
        makeCtx({ pendingConfirm: pendingSecond, highlightedRowKey: "max_exhaust_speed" }),
        pairSpec,
        rowA,
        rowB,
      ),
    );

    const bdis = root.querySelectorAll(".sh-pair-summary bdi");
    expect(bdis).toHaveLength(2);
    expect(bdis[0]?.textContent).toBe("20%");
    expect(bdis[1]?.textContent).toBe("80%");

    const descEls = [...root.querySelectorAll<HTMLElement>("[data-row-desc]")];
    expect(descEls).toHaveLength(2);
    expect(descEls[0]!.id).not.toBe(descEls[1]!.id);
    expect(descEls[0]!.id).toMatch(/^sh-desc-[a-zA-Z0-9_-]+$/);
    expect(descEls[1]!.id).toMatch(/^sh-desc-[a-zA-Z0-9_-]+$/);

    // Paired slot with punctuation-only ID (" ::: ") and empty ID/key fallback cleanly
    const punctRow = makeSettingsRow({
      id: ":::",
      key: "quiet_hours_start",
      description: "Punctuation ID.",
      value_display: "22:00",
      deep_link: "/config/integrations/integration/kraut_control",
    });
    const emptyIdKeyRow = makeSettingsRow({
      id: "",
      key: "",
      description: "Empty ID and key.",
      value_display: "07:00",
      deep_link: "/config/integrations/integration/kraut_control",
    });
    const pair2Root = mountTemplate(
      renderPairedSettingsRow(makeCtx(), pairSpec, punctRow, emptyIdKeyRow),
    );
    const descs2 = [...pair2Root.querySelectorAll<HTMLElement>("[data-row-desc]")];
    expect(descs2[0]!.id).toMatch(/^sh-desc-id-[a-z0-9]+$/);
    expect(descs2[1]!.id).toBe("sh-desc-empty");
    expect(pair2Root.querySelectorAll(".sh-hw-link")).toHaveLength(2);
  });

  it("wraps comma-separated multi-entity hardware values as chips, keeps parenthesized text intact, and renders calm metadata with tooltips", () => {
    const multiEntityRow = makeSettingsRow({
      id: "e1:circulation_fans",
      key: "circulation_fans",
      label: "Circulation fans",
      value_display: "fan.tent_circ_top_left, fan.tent_circ_top_right, fan.tent_circ_bottom_left",
      deep_link: "/config/integrations/integration/kraut_control",
      is_modified: true,
      default_display: null,
      requires_reload: true,
    });
    const hwRoot = mountTemplate(
      renderSettingsRow(makeCtx(), multiEntityRow, { compactHardware: true }),
    );
    const chips = [...hwRoot.querySelectorAll(".sh-entity-chip")];
    expect(chips).toHaveLength(3);
    expect(chips.map((c) => c.textContent?.trim())).toEqual([
      "fan.tent_circ_top_left",
      "fan.tent_circ_top_right",
      "fan.tent_circ_bottom_left",
    ]);
    // Calm changed dot + fallback label when default_display is absent; no loud per-row Changed pill.
    expect(hwRoot.querySelector("[data-modified-badge]")).toBeNull();
    expect(hwRoot.querySelector("[data-modified-indicator] .sh-changed-dot")).not.toBeNull();
    // Calm reload metadata tag carries an explanatory <kc-tooltip>.
    const reloadMeta = hwRoot.querySelector("[data-meta-reload]");
    expect(reloadMeta).not.toBeNull();
    expect(reloadMeta?.querySelector("kc-tooltip")?.getAttribute("text")).toContain("Reloads");

    // Parenthesized comma strings (e.g. shared room summaries) stay intact rather than breaking inside parens.
    const parenRow = makeSettingsRow({
      id: "global:shared_lung_rooms",
      key: "shared_lung_rooms",
      label: "Shared lung rooms",
      value_display: "Grow Room (Tent A, Tent B)",
      deep_link: "",
    });
    const parenRoot = mountTemplate(renderSettingsRow(makeCtx(), parenRow));
    expect(parenRoot.querySelector("[data-entity-chips]")).toBeNull();
    expect(parenRoot.querySelector(".sh-value-text")?.textContent).toBe(
      "Grow Room (Tent A, Tent B)",
    );

    // Inline select control line carries .is-select-line for side-by-side narrow layout.
    const selectRow = makeSettingsRow({
      id: "e1:mode",
      key: "light_intensity_mode",
      label: "Light intensity mode",
      is_modified: true,
      default_display: "Manual",
      entity_control: {
        entity_id: "select.light_mode",
        domain: "select",
        options: [
          { value: "manual", label: "Manual" },
          { value: "preset", label: "Preset" },
        ],
      },
    });
    const selRoot = mountTemplate(renderSettingsRow(makeCtx(), selectRow));
    expect(selRoot.querySelector(".sh-ctrl-line.is-select-line")).not.toBeNull();
    expect(selRoot.querySelector("[data-default-caption] .sh-changed-dot")).not.toBeNull();
  });
});
