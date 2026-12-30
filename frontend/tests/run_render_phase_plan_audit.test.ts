import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { html, nothing, render } from "lit";
import { describe, expect, it, vi } from "vitest";

import type { RunTranslate } from "../src/cards/run/render_energy.ts";
import {
  parsePhasePlanDaysDraft,
  type RenderPhasePlanContext,
  type RenderShiftRowContext,
  renderPhasePlanBlock,
  renderShiftRow,
} from "../src/cards/run/render_phase_plan.ts";
import { tCard } from "../src/cards/shared.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../src/generated/i18n/run_card.ts";
import type {
  LightsOnShiftPayload,
  RunPhasePlanItem,
  RunPhasePlanPayload,
  RunPhasePlanStatus,
} from "../src/types.ts";

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__proto__",
];

function makeTranslator(
  lang: string,
  overrides?: Partial<Record<RunCardI18nKey, string>>,
): RunTranslate {
  return (key, params) => {
    if (overrides && Object.hasOwn(overrides, key)) {
      return overrides[key] ?? "";
    }
    return tCard(RUN_CARD_I18N, lang, key, params);
  };
}

function makeShift(overrides: Partial<LightsOnShiftPayload> = {}): LightsOnShiftPayload {
  return {
    start_time: "06:00",
    current_time: "06:30",
    target_time: "08:00",
    max_minutes_per_day: 30,
    direction: "later",
    completed_steps: 1,
    total_steps: 4,
    ...overrides,
  };
}

function makePlanItem(overrides: Partial<RunPhasePlanItem> = {}): RunPhasePlanItem {
  return {
    phase: "early_veg",
    label: "Early Veg",
    planned_days: 15,
    actual_days: null,
    status: "upcoming",
    is_custom: false,
    due: false,
    ...overrides,
  };
}

function makePlan(overrides: Partial<RunPhasePlanPayload> = {}): RunPhasePlanPayload {
  return {
    total_planned_days: 95,
    is_custom: false,
    active_phase_due: false,
    active_planned_days: 15,
    phase_plan_due_entity_id: null,
    items: [
      makePlanItem({
        phase: "seedling",
        label: "Seedling",
        planned_days: 15,
        actual_days: 14,
        status: "completed",
        is_custom: true,
      }),
      makePlanItem({
        phase: "early_veg",
        label: "Early Veg",
        planned_days: 15,
        actual_days: 16,
        status: "active",
        due: true,
      }),
      makePlanItem({
        phase: "drying",
        label: "Drying",
        planned_days: 7,
        actual_days: null,
        status: "upcoming",
      }),
    ],
    ...overrides,
  };
}

function renderShift(
  overrides: Partial<Omit<RenderShiftRowContext, "shift">> & {
    shift?: Partial<LightsOnShiftPayload>;
    lang?: string;
  } = {},
) {
  const lang = overrides.lang ?? "en";
  const onRequestCancel = overrides.onRequestCancel ?? vi.fn();
  const ctx: RenderShiftRowContext = {
    shift: makeShift(overrides.shift),
    hasTargetEntity: overrides.hasTargetEntity ?? true,
    isConfirmingCancel: overrides.isConfirmingCancel ?? false,
    busy: overrides.busy ?? false,
    t: overrides.t ?? makeTranslator(lang),
    onRequestCancel,
    confirmBarTpl: overrides.confirmBarTpl ?? nothing,
    actionErrorTpl: overrides.actionErrorTpl ?? nothing,
  };
  const host = document.createElement("div");
  render(renderShiftRow(ctx), host);
  return { host, onRequestCancel };
}

function renderPlan(
  overrides: Partial<Omit<RenderPhasePlanContext, "plan">> & {
    plan?: Partial<RunPhasePlanPayload>;
    lang?: string;
  } = {},
) {
  const lang = overrides.lang ?? "en";
  const onToggleEditor = overrides.onToggleEditor ?? vi.fn();
  const onPlanInput = overrides.onPlanInput ?? vi.fn();
  const onPlanBlur = overrides.onPlanBlur ?? vi.fn();
  const onSavePlan = overrides.onSavePlan ?? vi.fn();
  const onRequestReset = overrides.onRequestReset ?? vi.fn();
  const ctx: RenderPhasePlanContext = {
    plan: makePlan(overrides.plan),
    isFirstInTab: overrides.isFirstInTab ?? false,
    hasTargetEntity: overrides.hasTargetEntity ?? true,
    editingPlan: overrides.editingPlan ?? false,
    planDraft: overrides.planDraft ?? {},
    savingPlan: overrides.savingPlan ?? false,
    busy: overrides.busy ?? false,
    isConfirmingReset: overrides.isConfirmingReset ?? false,
    t: overrides.t ?? makeTranslator(lang),
    onToggleEditor,
    onPlanInput,
    onPlanBlur,
    onSavePlan,
    onRequestReset,
    actionErrorTpl: overrides.actionErrorTpl ?? nothing,
    confirmBarTpl: overrides.confirmBarTpl ?? nothing,
  };
  const host = document.createElement("div");
  render(renderPhasePlanBlock(ctx), host);
  return {
    host,
    onToggleEditor,
    onPlanInput,
    onPlanBlur,
    onSavePlan,
    onRequestReset,
  };
}

function assertDomA11yAndRtlInvariants(host: HTMLElement): void {
  for (const button of host.querySelectorAll("button")) {
    const type = button.getAttribute("type");
    expect(type === "button" || type === "submit").toBe(true);
    expect(button.querySelector("div")).toBeNull();
    expect(button.querySelector("kc-tooltip")).toBeNull();
    expect(button.querySelector('[role="heading"]')).toBeNull();
  }

  for (const icon of host.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }

  for (const el of host.querySelectorAll("[title]")) {
    expect(el.getAttribute("title")?.trim().length).toBeGreaterThan(0);
  }

  for (const el of host.querySelectorAll("[aria-label]")) {
    expect(el.getAttribute("aria-label")?.trim().length).toBeGreaterThan(0);
  }

  // Inline styles must never introduce physical directional rules that break RTL parity.
  for (const el of host.querySelectorAll("[style]")) {
    const styleAttr = el.getAttribute("style") ?? "";
    expect(styleAttr).not.toMatch(
      /\b(?:left|right|margin-left|margin-right|padding-left|padding-right)\s*:/i,
    );
    expect(styleAttr).not.toMatch(/\b(?:NaN|Infinity)\b/);
  }
}

describe("cards/run/render_phase_plan parsePhasePlanDaysDraft", () => {
  it("accepts whole ASCII integers in 1..365 and trims surrounding whitespace", () => {
    expect(parsePhasePlanDaysDraft("1")).toEqual({ empty: false, valid: true, value: 1 });
    expect(parsePhasePlanDaysDraft("14")).toEqual({ empty: false, valid: true, value: 14 });
    expect(parsePhasePlanDaysDraft("365")).toEqual({ empty: false, valid: true, value: 365 });
    expect(parsePhasePlanDaysDraft("  07  ")).toEqual({ empty: false, valid: true, value: 7 });
  });

  it("treats blank, whitespace-only, and non-string values as empty and invalid", () => {
    expect(parsePhasePlanDaysDraft("")).toEqual({ empty: true, valid: false, value: null });
    expect(parsePhasePlanDaysDraft("   \t ")).toEqual({ empty: true, valid: false, value: null });
    expect(parsePhasePlanDaysDraft(null as unknown as string)).toEqual({
      empty: true,
      valid: false,
      value: null,
    });
    expect(parsePhasePlanDaysDraft(undefined as unknown as string)).toEqual({
      empty: true,
      valid: false,
      value: null,
    });
  });

  it("rejects zero, negative, out-of-range, decimal, scientific, hex, and non-numeric drafts", () => {
    const invalidInputs = [
      "0",
      "00",
      "-1",
      "-0",
      "+14",
      "366",
      "999999999999999999999",
      "14.5",
      "14,5",
      "1e2",
      "0x10",
      "abc",
      "14d",
    ];
    for (const raw of invalidInputs) {
      expect(parsePhasePlanDaysDraft(raw), `draft "${raw}"`).toEqual({
        empty: false,
        valid: false,
        value: null,
      });
    }
  });
});

describe("cards/run/render_phase_plan renderShiftRow", () => {
  it("renders shift chip with tabular numerals, cancel trigger, confirm bar, and action error", () => {
    const { host, onRequestCancel } = renderShift({
      lang: "de",
      confirmBarTpl: html`<div data-slot="confirm">confirm</div>`,
      actionErrorTpl: html`<div data-slot="error">error</div>`,
    });
    assertDomA11yAndRtlInvariants(host);

    const row = host.querySelector('[data-run-lights-on-shift="true"]');
    expect(row).not.toBeNull();
    const chip = row?.querySelector(".run-shift-chip");
    expect(chip?.classList.contains("kc-tabular")).toBe(true);
    expect(chip?.textContent).toContain("Lichtverschiebung 06:30 → 08:00 (1/4)");

    const cancelBtn = host.querySelector<HTMLButtonElement>('[data-run-cancel-shift="true"]')!;
    expect(cancelBtn.textContent?.trim()).toBe(RUN_CARD_I18N.de.shift_cancel_btn);
    expect(cancelBtn.getAttribute("aria-expanded")).toBe("false");
    expect(cancelBtn.hasAttribute("aria-busy")).toBe(false);
    expect(cancelBtn.disabled).toBe(false);
    cancelBtn.click();
    expect(onRequestCancel).toHaveBeenCalledTimes(1);

    expect(host.querySelector('[data-slot="confirm"]')).not.toBeNull();
    expect(host.querySelector('[data-slot="error"]')).not.toBeNull();
  });

  it("manages aria-expanded, aria-busy, disabled, and read-only omission accurately", () => {
    const readOnly = renderShift({ hasTargetEntity: false }).host;
    assertDomA11yAndRtlInvariants(readOnly);
    expect(readOnly.querySelector('[data-run-cancel-shift="true"]')).toBeNull();

    const confirmingIdle = renderShift({ isConfirmingCancel: true, busy: false }).host;
    const confirmBtn = confirmingIdle.querySelector<HTMLButtonElement>(
      '[data-run-cancel-shift="true"]',
    )!;
    expect(confirmBtn.getAttribute("aria-expanded")).toBe("true");
    expect(confirmBtn.hasAttribute("aria-busy")).toBe(false);
    expect(confirmBtn.disabled).toBe(false);

    const busyOther = renderShift({ isConfirmingCancel: false, busy: true }).host;
    const busyOtherBtn = busyOther.querySelector<HTMLButtonElement>(
      '[data-run-cancel-shift="true"]',
    )!;
    expect(busyOtherBtn.getAttribute("aria-expanded")).toBe("false");
    expect(busyOtherBtn.hasAttribute("aria-busy")).toBe(false);
    expect(busyOtherBtn.disabled).toBe(true);

    const cancellingBusy = renderShift({ isConfirmingCancel: true, busy: true }).host;
    const cancellingBtn = cancellingBusy.querySelector<HTMLButtonElement>(
      '[data-run-cancel-shift="true"]',
    )!;
    expect(cancellingBtn.getAttribute("aria-expanded")).toBe("true");
    expect(cancellingBtn.getAttribute("aria-busy")).toBe("true");
    expect(cancellingBtn.disabled).toBe(true);
  });

  it("guards non-finite, negative, -0, fractional, and blank shift fields cleanly", () => {
    const zeroShift = renderShift({
      shift: {
        current_time: "  06:00  ",
        target_time: " 07:30 ",
        completed_steps: -0,
        total_steps: 2.6,
      },
    }).host;
    expect(zeroShift.textContent).toContain("Light shift 06:00 → 07:30 (0/3)");
    expect(zeroShift.textContent).not.toContain("-0");

    for (const badStep of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -2,
      "4" as unknown as number,
    ]) {
      const { host } = renderShift({
        shift: {
          current_time: "   ",
          target_time: undefined as unknown as string,
          completed_steps: badStep,
          total_steps: badStep,
        },
      });
      expect(host.textContent).toContain("Light shift — → — (—/—)");
      expect(host.textContent).not.toMatch(/NaN|Infinity|undefined|-2/);
    }
  });
});

describe("cards/run/render_phase_plan numeric safety, totals, segments, and prototype-safe lookups", () => {
  it("renders proportional timeline, accessible summary, semantic list, and clean row classes in EN & DE", () => {
    const { host } = renderPlan({ lang: "en", isFirstInTab: true });
    assertDomA11yAndRtlInvariants(host);

    const block = host.querySelector('[data-phase-plan-block="true"]')!;
    expect(block.classList.contains("run-tab-section")).toBe(true);
    expect(block.classList.contains("run-section")).toBe(false);
    expect(block.getAttribute("data-run-section")).toBe("plan");
    expect(block.querySelector("#run-plan-heading")?.textContent).toBe("Phase plan");
    expect(block.querySelector(".run-plan-total")?.textContent).toContain("95 d total");
    expect(block.querySelector('.run-plan-total [aria-hidden="true"]')?.textContent).toBe("·");

    const bar = block.querySelector<HTMLElement>(".run-plan-bar")!;
    expect(bar.getAttribute("role")).toBe("img");
    expect(bar.getAttribute("aria-label")).toBe(
      "Phase plan timeline (95 days total): Seedling 14 d, Early Veg 16/15 d, Drying 7 d",
    );

    const segs = Array.from(bar.querySelectorAll<HTMLElement>(".run-plan-bar-seg"));
    expect(segs).toHaveLength(3);
    for (const seg of segs) {
      expect(seg.getAttribute("aria-hidden")).toBe("true");
    }
    expect(segs[0].getAttribute("class")).toBe("run-plan-bar-seg is-completed");
    expect(segs[0].getAttribute("style")).toBe("flex: 14 0 0; --run-seg-color: #84cc16");
    expect(segs[0].getAttribute("title")).toBe("Seedling: 14 d");

    expect(segs[1].getAttribute("class")).toBe("run-plan-bar-seg is-active is-due");
    expect(segs[1].getAttribute("style")).toBe("flex: 15 0 0; --run-seg-color: #22c55e");
    expect(segs[1].getAttribute("title")).toBe("Early Veg: 16/15 d");

    expect(segs[2].getAttribute("class")).toBe("run-plan-bar-seg is-upcoming");
    expect(segs[2].getAttribute("style")).toBe("flex: 7 0 0; --run-seg-color: #8b5cf6");
    expect(segs[2].getAttribute("title")).toBe("Drying: 7 d");

    const list = block.querySelector<HTMLElement>(".run-plan-list")!;
    expect(list.getAttribute("role")).toBe("list");
    expect(list.getAttribute("aria-labelledby")).toBe("run-plan-heading");

    const rows = Array.from(list.querySelectorAll<HTMLElement>('[role="listitem"]'));
    expect(rows).toHaveLength(3);
    expect(rows[0].getAttribute("class")).toBe(
      "kc-divider-item run-plan-row is-completed is-custom",
    );
    expect(rows[0].hasAttribute("aria-current")).toBe(false);
    expect(rows[0].querySelector(".run-plan-done-icon")).not.toBeNull();
    expect(rows[0].querySelector(".run-plan-custom-tag")?.textContent).toBe("Custom");

    expect(rows[1].getAttribute("class")).toBe("kc-divider-item run-plan-row is-active is-warn");
    expect(rows[1].getAttribute("aria-current")).toBe("step");
    expect(rows[1].querySelector(".run-plan-done-icon")).toBeNull();

    expect(rows[2].getAttribute("class")).toBe("kc-divider-item run-plan-row is-upcoming");
    expect(rows[2].hasAttribute("aria-current")).toBe(false);

    // Active non-due row does not emit duplicate is-active tokens or stray is-warn
    const nonDue = renderPlan({
      lang: "de",
      isFirstInTab: false,
      plan: {
        items: [
          makePlanItem({
            phase: "late_flower",
            label: "Späte Blüte",
            planned_days: 28,
            actual_days: 10,
            status: "active",
            due: false,
          }),
          makePlanItem({
            phase: "drying",
            label: "Trocknung",
            planned_days: 7,
            status: "upcoming",
            due: true,
          }),
        ],
      },
    }).host;
    assertDomA11yAndRtlInvariants(nonDue);
    expect(nonDue.querySelector('[data-phase-plan-block="true"]')?.className).toBe("run-section");
    const nonDueRows = Array.from(nonDue.querySelectorAll<HTMLElement>('[role="listitem"]'));
    expect(nonDueRows[0].getAttribute("class")).toBe("kc-divider-item run-plan-row is-active");
    expect(nonDueRows[1].getAttribute("class")).toBe("kc-divider-item run-plan-row is-upcoming");
    const nonDueSegs = Array.from(nonDue.querySelectorAll<HTMLElement>(".run-plan-bar-seg"));
    expect(nonDueSegs[0].getAttribute("class")).toBe("run-plan-bar-seg is-active");
    expect(nonDueSegs[1].getAttribute("class")).toBe("run-plan-bar-seg is-upcoming");
    expect(nonDue.querySelector(".run-plan-bar")?.getAttribute("aria-label")).toBe(
      "Phasenplan-Verlauf (95 Tage gesamt): Späte Blüte 10/28\u00a0T., Trocknung 7\u00a0T.",
    );
  });

  it("guards NaN, Infinity, -0, zero, negative, and extreme values across days, totals, and segment weights", () => {
    // Explicit -0 total normalizes to +0 without a minus sign
    const zeroTotalHost = renderPlan({
      plan: {
        total_planned_days: -0,
        items: [
          makePlanItem({
            phase: "seedling",
            label: "Seedling",
            planned_days: 0,
            actual_days: -0,
            status: "active",
          }),
        ],
      },
    }).host;
    assertDomA11yAndRtlInvariants(zeroTotalHost);
    expect(zeroTotalHost.querySelector(".run-plan-total")?.textContent).toContain("0 d total");
    expect(zeroTotalHost.textContent).not.toContain("-0");
    expect(zeroTotalHost.querySelector(".run-plan-bar-seg")?.getAttribute("style")).toBe(
      "flex: 1 0 0; --run-seg-color: #84cc16",
    );
    expect(zeroTotalHost.querySelector(".run-plan-step-days")?.textContent?.trim()).toBe("0/0 d");

    // Non-finite / negative total falls back to finite sum of valid item planned_days
    const fallbackTotalHost = renderPlan({
      plan: {
        total_planned_days: Number.NaN,
        items: [
          makePlanItem({
            phase: "seedling",
            label: "Seedling",
            planned_days: 10,
            status: "completed",
          }),
          makePlanItem({
            phase: "early_veg",
            label: "Early Veg",
            planned_days: Number.POSITIVE_INFINITY,
            actual_days: 5,
            status: "active",
          }),
          makePlanItem({
            phase: "late_veg",
            label: "Late Veg",
            planned_days: 14,
            actual_days: Number.NaN,
            status: "active",
          }),
          makePlanItem({
            phase: "drying",
            label: "Drying",
            planned_days: -5,
            actual_days: -2,
            status: "upcoming",
          }),
        ],
      },
    }).host;
    assertDomA11yAndRtlInvariants(fallbackTotalHost);
    expect(fallbackTotalHost.querySelector(".run-plan-total")?.textContent).toContain("24 d total");
    const daysCells = Array.from(
      fallbackTotalHost.querySelectorAll<HTMLElement>(".run-plan-step-days"),
    ).map((el) => el.textContent?.trim());
    expect(daysCells).toEqual(["10 d", "5/— d", "14 d", "—"]);

    const segStyles = Array.from(
      fallbackTotalHost.querySelectorAll<HTMLElement>(".run-plan-bar-seg"),
    ).map((el) => el.getAttribute("style"));
    expect(segStyles).toEqual([
      "flex: 10 0 0; --run-seg-color: #84cc16",
      "flex: 1 0 0; --run-seg-color: #22c55e",
      "flex: 14 0 0; --run-seg-color: #10b981",
      "flex: 1 0 0; --run-seg-color: #8b5cf6",
    ]);

    // Overflowing item sum & extreme weights scale proportionally without Infinity or NaN
    const extremeHost = renderPlan({
      plan: {
        total_planned_days: Number.NEGATIVE_INFINITY,
        items: [
          makePlanItem({
            phase: "early_veg",
            label: "Early Veg",
            planned_days: 1e308,
            status: "completed",
          }),
          makePlanItem({
            phase: "late_veg",
            label: "Late Veg",
            planned_days: 5e307,
            status: "active",
          }),
          makePlanItem({
            phase: "drying",
            label: "Drying",
            planned_days: 10,
            status: "upcoming",
          }),
        ],
      },
    }).host;
    assertDomA11yAndRtlInvariants(extremeHost);
    // 1e308 + 5e307 + 10 is finite, so test true overflow with two 1e308 items below too
    const extremeFlex = Array.from(
      extremeHost.querySelectorAll<HTMLElement>(".run-plan-bar-seg"),
    ).map((el) => el.getAttribute("style"));
    expect(extremeFlex).toEqual([
      "flex: 1000 0 0; --run-seg-color: #22c55e",
      "flex: 500 0 0; --run-seg-color: #10b981",
      "flex: 1 0 0; --run-seg-color: #8b5cf6",
    ]);

    // True sum overflow (> Number.MAX_VALUE) omits total cleanly and keeps bar aria-label safe
    const overflowTotalHost = renderPlan({
      plan: {
        total_planned_days: -10,
        items: [
          makePlanItem({ phase: "early_veg", label: "Early Veg", planned_days: 1e308 }),
          makePlanItem({ phase: "late_veg", label: "Late Veg", planned_days: 1e308 }),
        ],
      },
    }).host;
    assertDomA11yAndRtlInvariants(overflowTotalHost);
    expect(overflowTotalHost.querySelector(".run-plan-total")).toBeNull();
    expect(overflowTotalHost.querySelector(".run-plan-bar")?.getAttribute("aria-label")).toContain(
      "Phase plan:",
    );

    // All-invalid total and item planned_days omit total span cleanly
    const allInvalidHost = renderPlan({
      plan: {
        total_planned_days: Number.NaN,
        items: [
          makePlanItem({
            phase: "early_veg",
            label: "Early Veg",
            planned_days: Number.NaN,
            actual_days: Number.NaN,
            status: "active",
          }),
        ],
      },
    }).host;
    assertDomA11yAndRtlInvariants(allInvalidHost);
    expect(allInvalidHost.querySelector(".run-plan-total")).toBeNull();
    expect(allInvalidHost.querySelector(".run-plan-bar")?.getAttribute("aria-label")).toBe(
      "Phase plan: Early Veg —",
    );
  });

  it("blocks Object.prototype leaks across phase colors, statuses, labels, and planDraft values", () => {
    const items = OBJECT_PROTOTYPE_KEYS.map((key) =>
      makePlanItem({
        phase: key,
        label: "",
        planned_days: 12,
        status: key as RunPhasePlanStatus,
      }),
    );

    const { host } = renderPlan({
      editingPlan: true,
      plan: { items, total_planned_days: 96 },
      // Normal prototype-bearing object without own properties for any Object.prototype key
      planDraft: { seedling: "14" },
    });
    assertDomA11yAndRtlInvariants(host);

    const segs = Array.from(host.querySelectorAll<HTMLElement>(".run-plan-bar-seg"));
    expect(segs).toHaveLength(OBJECT_PROTOTYPE_KEYS.length);
    for (const seg of segs) {
      expect(seg.getAttribute("class")).toBe("run-plan-bar-seg is-upcoming");
      expect(seg.getAttribute("style")).toBe("flex: 12 0 0; --run-seg-color: #64748b");
    }

    const inputs = Array.from(host.querySelectorAll<HTMLInputElement>("[data-plan-input]"));
    expect(inputs).toHaveLength(OBJECT_PROTOTYPE_KEYS.length);
    for (const input of inputs) {
      // Must fall back to planned_days ("12"), never to Object.prototype.toString function source
      expect(input.value).toBe("12");
      expect(input.getAttribute("aria-invalid")).toBe("false");
    }

    // Also guard non-object planDraft and non-string own property in planDraft
    const malformedDraftHost = renderPlan({
      editingPlan: true,
      plan: {
        items: [
          makePlanItem({ phase: "early_veg", label: "Early Veg", planned_days: 18 }),
          makePlanItem({ phase: "late_veg", label: "Late Veg", planned_days: 16 }),
        ],
      },
      planDraft: null as unknown as Readonly<Record<string, string>>,
    }).host;
    expect(
      malformedDraftHost.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]')?.value,
    ).toBe("18");

    const nonStringDraftHost = renderPlan({
      editingPlan: true,
      plan: {
        items: [makePlanItem({ phase: "early_veg", label: "Early Veg", planned_days: 18 })],
      },
      planDraft: { early_veg: 42 as unknown as string },
    }).host;
    expect(
      nonStringDraftHost.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]')?.value,
    ).toBe("18");
  });

  it("handles non-array/empty/malformed items, blank phases/labels, and blank translations cleanly", () => {
    // Non-array items omit bar, list, editor, and edit toggle while preserving confirmBarTpl
    const nonArrayHost = renderPlan({
      editingPlan: false,
      plan: { items: null as unknown as RunPhasePlanItem[], total_planned_days: Number.NaN },
      confirmBarTpl: html`<div data-slot="stray-confirm">confirm</div>`,
    }).host;
    assertDomA11yAndRtlInvariants(nonArrayHost);
    expect(nonArrayHost.querySelector(".run-plan-bar")).toBeNull();
    expect(nonArrayHost.querySelector(".run-plan-list")).toBeNull();
    expect(nonArrayHost.querySelector('[data-phase-plan-toggle="true"]')).toBeNull();
    expect(nonArrayHost.querySelector('[data-phase-plan-editor="true"]')).toBeNull();
    expect(nonArrayHost.querySelector('[data-slot="stray-confirm"]')).not.toBeNull();

    // If editingPlan is true while items are empty, Close button remains reachable with aria-expanded="false"
    const emptyEditingHost = renderPlan({
      editingPlan: true,
      plan: { items: [] },
    }).host;
    const closeBtn = emptyEditingHost.querySelector<HTMLButtonElement>(
      '[data-phase-plan-toggle="true"]',
    )!;
    expect(closeBtn).not.toBeNull();
    expect(closeBtn.getAttribute("aria-expanded")).toBe("false");
    expect(closeBtn.hasAttribute("aria-controls")).toBe(false);
    expect(emptyEditingHost.querySelector('[data-phase-plan-editor="true"]')).toBeNull();

    // Skips null/primitive entries, omits empty data-plan-phase, falls back label to "—", and excludes blank-phase items from editor
    const mixedHost = renderPlan({
      editingPlan: true,
      plan: {
        items: [
          null as unknown as RunPhasePlanItem,
          "bad" as unknown as RunPhasePlanItem,
          makePlanItem({ phase: "   ", label: "  ", planned_days: 10 }),
          makePlanItem({ phase: "early_veg", label: "   ", planned_days: 14 }),
        ],
      },
    }).host;
    assertDomA11yAndRtlInvariants(mixedHost);
    const rows = Array.from(mixedHost.querySelectorAll<HTMLElement>('[role="listitem"]'));
    expect(rows).toHaveLength(2);
    expect(rows[0].hasAttribute("data-plan-phase")).toBe(false);
    expect(rows[0].querySelector(".run-plan-step-name")?.textContent).toBe("—");
    expect(rows[1].getAttribute("data-plan-phase")).toBe("early_veg");
    expect(rows[1].querySelector(".run-plan-step-name")?.textContent).toBe("early veg");
    // Only the valid-phase item is rendered as an editor input
    expect(mixedHost.querySelectorAll("[data-plan-input]")).toHaveLength(1);

    // Blank translations fall back cleanly without emitting empty attributes or orphan separators
    const blankT = makeTranslator("en", {
      phase_plan_heading: "  ",
      phase_plan_total: "",
      phase_plan_bar_aria: "   ",
      phase_plan_close_btn: " ",
      phase_plan_days_short: "",
      phase_plan_day_ratio: "  ",
    });
    const blankTHost = renderPlan({
      t: blankT,
      editingPlan: true,
      planDraft: { early_veg: "0" },
    }).host;
    assertDomA11yAndRtlInvariants(blankTHost);
    expect(blankTHost.querySelector(".run-plan-total")).toBeNull();
    expect(
      blankTHost.querySelector('[data-phase-plan-toggle="true"]')?.hasAttribute("aria-label"),
    ).toBe(false);
    expect(blankTHost.querySelector(".run-plan-bar")?.getAttribute("aria-label")).toBe(
      "Seedling 14, Early Veg 16/15, Drying 7",
    );
    expect(blankTHost.querySelector('[data-phase-plan-err="true"]')?.textContent?.trim()).toBe(
      "Early Veg: 1–365",
    );

    // When phase_plan_bar_aria is blank but heading is present, bar aria-label falls back to heading
    const partialBlankT = makeTranslator("en", { phase_plan_bar_aria: "" });
    const partialHost = renderPlan({ t: partialBlankT }).host;
    expect(partialHost.querySelector(".run-plan-bar")?.getAttribute("aria-label")).toBe(
      "Phase plan: Seedling 14 d, Early Veg 16/15 d, Drying 7 d",
    );
  });

  it("distinguishes confirmed actual completed durations (is_actual: true) from unconfirmed defaults (is_actual: false)", () => {
    const { host } = renderPlan({
      lang: "de",
      plan: {
        total_planned_days: 70,
        items: [
          makePlanItem({
            phase: "seedling",
            label: "Keimling",
            planned_days: 14,
            actual_days: 11,
            is_actual: true,
            status: "completed",
          }),
          makePlanItem({
            phase: "early_veg",
            label: "Frühe Vegi",
            planned_days: 16,
            actual_days: null,
            is_actual: false,
            status: "completed",
          }),
          makePlanItem({
            phase: "late_veg",
            label: "Späte Vegi",
            planned_days: 14,
            actual_days: 10,
            is_actual: false,
            status: "completed",
          }),
        ],
      },
    });
    assertDomA11yAndRtlInvariants(host);

    const rows = Array.from(host.querySelectorAll<HTMLElement>('[role="listitem"]'));
    expect(rows).toHaveLength(3);

    // Confirmed actual completed phase shows actual duration + checkmark + data-plan-actual="true"
    expect(rows[0].getAttribute("data-plan-actual")).toBe("true");
    expect(rows[0].querySelector(".run-plan-step-days")?.classList.contains("is-unconfirmed")).toBe(
      false,
    );
    expect(rows[0].querySelector(".run-plan-step-days")?.textContent?.trim()).toBe("11\u00a0T.");
    expect(rows[0].querySelector(".run-plan-done-icon")).not.toBeNull();

    // Unconfirmed completed phases omit checkmark and apply .is-unconfirmed on the days badge
    expect(rows[1].hasAttribute("data-plan-actual")).toBe(false);
    expect(rows[1].querySelector(".run-plan-step-days")?.classList.contains("is-unconfirmed")).toBe(
      true,
    );
    expect(rows[1].querySelector(".run-plan-step-days")?.textContent?.trim()).toBe("16\u00a0T.");
    expect(rows[1].querySelector(".run-plan-done-icon")).toBeNull();

    expect(rows[2].hasAttribute("data-plan-actual")).toBe(false);
    expect(rows[2].querySelector(".run-plan-step-days")?.classList.contains("is-unconfirmed")).toBe(
      true,
    );
    expect(rows[2].querySelector(".run-plan-step-days")?.textContent?.trim()).toBe("14\u00a0T.");
    expect(rows[2].querySelector(".run-plan-done-icon")).toBeNull();

    const segs = Array.from(host.querySelectorAll<HTMLElement>(".run-plan-bar-seg"));
    expect(segs[0].getAttribute("style")).toBe("flex: 11 0 0; --run-seg-color: #84cc16");
    expect(segs[1].getAttribute("style")).toBe("flex: 16 0 0; --run-seg-color: #22c55e");
    expect(segs[2].getAttribute("style")).toBe("flex: 14 0 0; --run-seg-color: #10b981");
  });
});

describe("cards/run/render_phase_plan editor ARIA, validation, WCAG 2.5.3 labels, and submit behavior", () => {
  it("enforces WCAG 2.5.3 toggle labels, explicit label/id pairs, deduplicated IDs, and form landmarks", () => {
    // Collapsed toggle has exact visible text as accessible name (no overriding aria-label)
    const collapsed = renderPlan({ hasTargetEntity: true, editingPlan: false });
    assertDomA11yAndRtlInvariants(collapsed.host);
    const editBtn = collapsed.host.querySelector<HTMLButtonElement>(
      '[data-phase-plan-toggle="true"]',
    )!;
    expect(editBtn.textContent?.trim()).toBe("Edit plan");
    expect(editBtn.hasAttribute("aria-label")).toBe(false);
    expect(editBtn.getAttribute("aria-expanded")).toBe("false");
    expect(editBtn.hasAttribute("aria-controls")).toBe(false);
    editBtn.click();
    expect(collapsed.onToggleEditor).toHaveBeenCalledTimes(1);

    // Read-only card without target entity hides edit button
    const readOnly = renderPlan({ hasTargetEntity: false, editingPlan: false }).host;
    expect(readOnly.querySelector('[data-phase-plan-toggle="true"]')).toBeNull();

    // Expanded toggle disambiguates "Close" while preserving visible text verbatim at start (WCAG 2.5.3)
    const expanded = renderPlan({
      lang: "de",
      editingPlan: true,
      plan: {
        items: [
          makePlanItem({ phase: "early_veg", label: "Frühe Vegi", planned_days: 15 }),
          makePlanItem({ phase: "early_veg", label: "Frühe Vegi 2", planned_days: 12 }),
          makePlanItem({ phase: "!!!", label: "Spezial", planned_days: 500 }),
          makePlanItem({ phase: "drying", label: "Trocknung", planned_days: 0 }),
        ],
      },
      planDraft: {},
    });
    assertDomA11yAndRtlInvariants(expanded.host);

    const closeBtn = expanded.host.querySelector<HTMLButtonElement>(
      '[data-phase-plan-toggle="true"]',
    )!;
    expect(closeBtn.textContent?.trim()).toBe("Schließen");
    expect(closeBtn.getAttribute("aria-label")).toBe("Schließen: Phasenplan");
    expect(closeBtn.getAttribute("aria-expanded")).toBe("true");
    expect(closeBtn.getAttribute("aria-controls")).toBe("run-plan-editor");

    const form = expanded.host.querySelector<HTMLFormElement>("#run-plan-editor")!;
    expect(form.getAttribute("aria-labelledby")).toBe("run-plan-heading");
    expect(form.hasAttribute("aria-busy")).toBe(false);
    expect(form.noValidate).toBe(true);

    // Deduplicated CSS-safe IDs with explicit label[for] association and clamped fallback values
    const labels = Array.from(form.querySelectorAll<HTMLLabelElement>("label.run-plan-field"));
    const inputs = Array.from(form.querySelectorAll<HTMLInputElement>("input.run-plan-input"));
    expect(labels).toHaveLength(4);
    expect(inputs).toHaveLength(4);
    expect(inputs.map((el) => el.id)).toEqual([
      "run-plan-input-early_veg",
      "run-plan-input-early_veg-2",
      "run-plan-input-phase",
      "run-plan-input-drying",
    ]);
    for (let idx = 0; idx < inputs.length; idx += 1) {
      expect(labels[idx].getAttribute("for")).toBe(inputs[idx].id);
      expect(inputs[idx].getAttribute("inputmode")).toBe("numeric");
      expect(inputs[idx].getAttribute("autocomplete")).toBe("off");
      expect(inputs[idx].getAttribute("aria-invalid")).toBe("false");
      expect(inputs[idx].hasAttribute("aria-describedby")).toBe(false);
    }
    // 500 clamps to 365 fallback and 0 clamps to 1 fallback
    expect(inputs[2].value).toBe("365");
    expect(inputs[3].value).toBe("1");

    // Input/change/blur forward phase key and safe clamped fallbackDays
    inputs[2].dispatchEvent(new Event("input"));
    inputs[2].dispatchEvent(new Event("change"));
    inputs[2].dispatchEvent(new Event("blur"));
    inputs[3].dispatchEvent(new Event("blur"));
    expect(expanded.onPlanInput).toHaveBeenCalledTimes(2);
    expect(expanded.onPlanInput).toHaveBeenNthCalledWith(1, "!!!", expect.any(Event));
    expect(expanded.onPlanInput).toHaveBeenNthCalledWith(2, "!!!", expect.any(Event));
    expect(expanded.onPlanBlur).toHaveBeenNthCalledWith(1, "!!!", 365);
    expect(expanded.onPlanBlur).toHaveBeenNthCalledWith(2, "drying", 1);

    // Valid submit invokes onSavePlan and Reset invokes onRequestReset
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(expanded.onSavePlan).toHaveBeenCalledTimes(1);
    form.querySelector<HTMLButtonElement>('[data-phase-plan-reset="true"]')!.click();
    expect(expanded.onRequestReset).toHaveBeenCalledTimes(1);
  });

  it("synchronizes aria-invalid, aria-describedby, live alert messaging, and focus routing on invalid drafts", () => {
    const { host, onSavePlan } = renderPlan({
      lang: "en",
      editingPlan: true,
      planDraft: {
        seedling: "15",
        early_veg: "0",
        drying: "400",
      },
    });
    document.body.appendChild(host);
    try {
      assertDomA11yAndRtlInvariants(host);

      const seedlingIn = host.querySelector<HTMLInputElement>('[data-plan-input="seedling"]')!;
      const vegIn = host.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]')!;
      const dryingIn = host.querySelector<HTMLInputElement>('[data-plan-input="drying"]')!;

      expect(seedlingIn.getAttribute("aria-invalid")).toBe("false");
      expect(seedlingIn.hasAttribute("aria-describedby")).toBe(false);

      expect(vegIn.getAttribute("aria-invalid")).toBe("true");
      expect(vegIn.getAttribute("aria-describedby")).toBe("run-plan-editor-err");
      expect(dryingIn.getAttribute("aria-invalid")).toBe("true");
      expect(dryingIn.getAttribute("aria-describedby")).toBe("run-plan-editor-err");

      const liveRegion = host.querySelector('.kc-live-region[role="alert"]')!;
      expect(liveRegion.classList.contains("is-empty")).toBe(false);
      const errSpan = host.querySelector<HTMLElement>("#run-plan-editor-err")!;
      expect(errSpan.getAttribute("data-phase-plan-err")).toBe("true");
      expect(errSpan.textContent?.trim()).toBe("Early Veg, Drying: 1–365 d");

      const saveBtn = host.querySelector<HTMLButtonElement>('[data-phase-plan-save="true"]')!;
      expect(saveBtn.disabled).toBe(true);

      // Submit is blocked and routes focus directly to the first invalid field
      const form = host.querySelector<HTMLFormElement>("#run-plan-editor")!;
      form.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(onSavePlan).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(vegIn);

      // If the invalid input is detached before a synthetic submit, handler returns cleanly without throwing
      vegIn.remove();
      expect(() => form.dispatchEvent(new Event("submit", { cancelable: true }))).not.toThrow();
      expect(onSavePlan).not.toHaveBeenCalled();
    } finally {
      host.remove();
    }
  });

  it("avoids premature errors on empty draft while blocking submission and routing focus to empty input", () => {
    const { host, onSavePlan } = renderPlan({
      editingPlan: true,
      planDraft: {
        seedling: "15",
        early_veg: "",
        drying: "7",
      },
    });
    document.body.appendChild(host);
    try {
      assertDomA11yAndRtlInvariants(host);
      const vegIn = host.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]')!;
      expect(vegIn.getAttribute("aria-invalid")).toBe("false");
      expect(vegIn.hasAttribute("aria-describedby")).toBe(false);
      expect(
        host.querySelector('.kc-live-region[role="alert"]')?.classList.contains("is-empty"),
      ).toBe(true);
      expect(host.querySelector("#run-plan-editor-err")).toBeNull();
      expect(host.querySelector<HTMLButtonElement>('[data-phase-plan-save="true"]')?.disabled).toBe(
        true,
      );

      const form = host.querySelector<HTMLFormElement>("#run-plan-editor")!;
      form.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(onSavePlan).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(vegIn);
    } finally {
      host.remove();
    }
  });

  it("exposes aria-busy and disabled states across savingPlan, busy, and reset confirmation", () => {
    const saving = renderPlan({
      lang: "de",
      editingPlan: true,
      savingPlan: true,
      busy: false,
      isConfirmingReset: false,
    });
    assertDomA11yAndRtlInvariants(saving.host);

    const form = saving.host.querySelector<HTMLFormElement>("#run-plan-editor")!;
    const saveBtn = form.querySelector<HTMLButtonElement>('[data-phase-plan-save="true"]')!;
    const resetBtn = form.querySelector<HTMLButtonElement>('[data-phase-plan-reset="true"]')!;
    expect(form.getAttribute("aria-busy")).toBe("true");
    expect(saveBtn.getAttribute("aria-busy")).toBe("true");
    expect(saveBtn.textContent?.trim()).toBe(RUN_CARD_I18N.de.phase_plan_saving);
    expect(saveBtn.disabled).toBe(true);
    expect(resetBtn.disabled).toBe(true);
    expect(resetBtn.getAttribute("aria-expanded")).toBe("false");
    expect(resetBtn.hasAttribute("aria-busy")).toBe(false);
    for (const input of form.querySelectorAll<HTMLInputElement>("input")) {
      expect(input.disabled).toBe(true);
    }
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(saving.onSavePlan).not.toHaveBeenCalled();

    const resetting = renderPlan({
      editingPlan: true,
      savingPlan: false,
      busy: true,
      isConfirmingReset: true,
    });
    const resetForm = resetting.host.querySelector<HTMLFormElement>("#run-plan-editor")!;
    const resetBusyBtn = resetForm.querySelector<HTMLButtonElement>(
      '[data-phase-plan-reset="true"]',
    )!;
    expect(resetForm.hasAttribute("aria-busy")).toBe(false);
    expect(resetBusyBtn.getAttribute("aria-expanded")).toBe("true");
    expect(resetBusyBtn.getAttribute("aria-busy")).toBe("true");
    expect(resetBusyBtn.disabled).toBe(true);
    resetForm.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(resetting.onSavePlan).not.toHaveBeenCalled();
  });
});

describe("cards/run/render_phase_plan static type and hygiene guarantees", () => {
  it("contains zero explicit any annotations and zero non-null postfix assertions", () => {
    const src = readFileSync(
      resolve(import.meta.dirname, "../src/cards/run/render_phase_plan.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/\bas\s+any\b|:\s*any\b/);
    // Reject TypeScript postfix non-null assertions (e.g. `foo!.bar`, `foo![0]`, `foo!()`).
    expect(src).not.toMatch(/[a-zA-Z0-9_)\]]!\s*(?:\.|\[|\(|,|;|\))/);
  });
});
