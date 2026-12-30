import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { html, nothing, render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import type { RunCardTab, RunConfirmAction } from "../src/cards/run/helpers.ts";
import type { RunTranslate } from "../src/cards/run/render_energy.ts";
import {
  type ConfirmBarScope,
  type RenderConfirmBarContext,
  type RenderIdentityHeaderContext,
  type RenderLifecycleBlockContext,
  type RenderOverviewTeasersContext,
  type RenderStabilityGridContext,
  type RenderTabsContext,
  type RenderTopAlertsContext,
  renderActionErrorBanner,
  renderHarvestSlotAlert,
  renderLifecycleBlock,
  renderOverviewTeasers,
  renderRunConfirmBar,
  renderRunIdentityHeader,
  renderRunSkeleton,
  renderRunTabs,
  renderRunTopAlerts,
  renderStabilityGrid,
} from "../src/cards/run/render_lifecycle.ts";
import { tCard } from "../src/cards/shared.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../src/generated/i18n/run_card.ts";
import type {
  RunHarvestReadinessPayload,
  RunPhasePlanItem,
  RunPhasePlanPayload,
} from "../src/types.ts";
import { makeRunCarbonFilter, makeRunEnergy, makeRunPayload } from "./fixtures/payloads.ts";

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

function mountTemplate(tpl: TemplateResult | typeof nothing): HTMLDivElement {
  const host = document.createElement("div");
  render(tpl, host);
  return host;
}

function makePlan(overrides: Partial<RunPhasePlanPayload> = {}): RunPhasePlanPayload {
  return {
    total_planned_days: 90,
    is_custom: false,
    active_phase_due: false,
    active_planned_days: 14,
    phase_plan_due_entity_id: null,
    items: [
      {
        phase: "seedling",
        label: "Seedling",
        planned_days: 14,
        actual_days: 14,
        status: "completed",
        is_custom: false,
        due: false,
      },
      {
        phase: "early_veg",
        label: "Early Veg",
        planned_days: 14,
        actual_days: 6,
        status: "active",
        is_custom: false,
        due: false,
      },
      {
        phase: "late_flower",
        label: "Late Flower",
        planned_days: 28,
        actual_days: null,
        status: "upcoming",
        is_custom: false,
        due: false,
      },
    ],
    ...overrides,
  };
}

function makeHarvest(
  overrides: Partial<RunHarvestReadinessPayload> = {},
): RunHarvestReadinessPayload {
  return {
    reference_basis: "flower_day",
    current_day: 60,
    window_start_day: 56,
    window_end_day: 68,
    expected_harvest_day: 63,
    window_status: "in_window",
    progress_pct: 84.5,
    trichome_count: 2,
    latest_trichomes: {
      clear_pct: 10,
      cloudy_pct: 75,
      amber_pct: 15,
      timestamp_utc: "2026-06-15T10:00:00Z",
      run_day: 84,
    },
    trichome_stage: "peak_window",
    estimated_days_to_target: 0,
    harvest_slot_preference: "end_of_dark_period",
    harvest_ready_marked: true,
    slot_available: true,
    slot_open_now: true,
    slot_start_utc: "2026-06-16T04:00:00Z",
    slot_end_utc: "2026-06-16T06:00:00Z",
    drying_readiness_status: "ready",
    drying_room_temp_c: 19.0,
    drying_room_rh_pct: 58.0,
    harvest_slot_entity_id: "binary_sensor.tent_harvest_slot",
    ...overrides,
  };
}

function assertHtmlAndAriaInvariants(host: HTMLElement): void {
  for (const button of host.querySelectorAll("button")) {
    expect(button.getAttribute("type")).toBe("button");
    expect(button.querySelector("div")).toBeNull();
    expect(button.querySelector("kc-tooltip")).toBeNull();
    expect(button.querySelector('[role="heading"]')).toBeNull();

    // WCAG 2.5.3 Label in Name: any explicit aria-label on a button with visible text must contain it.
    const ariaLabel = button.getAttribute("aria-label");
    const visibleText = (button.textContent ?? "").replace(/\s+/g, " ").trim();
    if (ariaLabel !== null && visibleText.length > 0) {
      expect(ariaLabel).toContain(visibleText);
    }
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

  for (const el of host.querySelectorAll("[aria-labelledby]")) {
    const id = el.getAttribute("aria-labelledby")!;
    const target = host.querySelector(`#${CSS.escape(id)}`);
    expect(target).not.toBeNull();
    expect(target?.textContent?.trim().length).toBeGreaterThan(0);
  }

  for (const el of host.querySelectorAll("[aria-describedby]")) {
    const id = el.getAttribute("aria-describedby")!;
    const target = host.querySelector(`#${CSS.escape(id)}`);
    expect(target).not.toBeNull();
    expect(target?.textContent?.trim().length).toBeGreaterThan(0);
  }
}

describe("cards/run/render_lifecycle renderActionErrorBanner", () => {
  it("omits empty, mismatched-scope, or blank-message errors and renders valid scoped alerts", () => {
    const onDismiss = vi.fn();

    expect(renderActionErrorBanner(null, "lifecycle", "Dismiss", onDismiss)).toBe(nothing);
    expect(
      renderActionErrorBanner(
        { scope: "akf", message: "Failed" },
        "lifecycle",
        "Dismiss",
        onDismiss,
      ),
    ).toBe(nothing);
    expect(
      renderActionErrorBanner({ scope: "plan", message: "   " }, "plan", "Dismiss", onDismiss),
    ).toBe(nothing);
    expect(
      renderActionErrorBanner(
        { scope: "plan", message: null as unknown as string },
        "plan",
        "Dismiss",
        onDismiss,
      ),
    ).toBe(nothing);

    const host = mountTemplate(
      renderActionErrorBanner(
        { scope: "harvest", message: "  Backend rejected update  " },
        "harvest",
        "  Dismiss  ",
        onDismiss,
      ),
    );
    assertHtmlAndAriaInvariants(host);
    const alert = host.querySelector<HTMLElement>('[data-action-error-scope="harvest"]')!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Backend rejected update");
    const dismissBtn = host.querySelector<HTMLButtonElement>('[data-dismiss-action-error="true"]')!;
    expect(dismissBtn.getAttribute("aria-label")).toBe("Dismiss");
    dismissBtn.click();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // Blank dismissLabel does not throw or emit whitespace-only text
    const blankDismissHost = mountTemplate(
      renderActionErrorBanner({ scope: "shift", message: "Err" }, "shift", "   ", onDismiss),
    );
    expect(
      blankDismissHost
        .querySelector('[data-dismiss-action-error="true"]')
        ?.getAttribute("aria-label"),
    ).toBe("");
  });
});

describe("cards/run/render_lifecycle renderRunConfirmBar", () => {
  function makeConfirmCtx(
    overrides: Partial<RenderConfirmBarContext> = {},
  ): RenderConfirmBarContext {
    return {
      data: makeRunPayload({ growbox: "Flower Tent 1", phase: "late_flower" }),
      scope: "lifecycle",
      pendingAction: "finish_drying",
      busyAction: null,
      t: makeTranslator("en"),
      onCancel: vi.fn(),
      onConfirm: vi.fn(),
      ...overrides,
    };
  }

  it("rejects null, unknown, prototype-key, and mismatched-scope pending actions", () => {
    expect(renderRunConfirmBar(makeConfirmCtx({ pendingAction: null }))).toBe(nothing);

    for (const badAction of ["unknown_action", "", "  ", ...OBJECT_PROTOTYPE_KEYS]) {
      expect(
        renderRunConfirmBar(makeConfirmCtx({ pendingAction: badAction as RunConfirmAction })),
      ).toBe(nothing);
    }

    const mismatchPairs: Array<[ConfirmBarScope, RunConfirmAction]> = [
      ["akf", "finish_drying"],
      ["plan", "reset_akf"],
      ["shift", "reset_plan"],
      ["lifecycle", "reset_akf"],
      ["lifecycle", "reset_plan"],
      ["lifecycle", "cancel_shift"],
    ];
    for (const [scope, pendingAction] of mismatchPairs) {
      expect(renderRunConfirmBar(makeConfirmCtx({ scope, pendingAction }))).toBe(nothing);
    }
  });

  it("renders every valid confirm action with aria-labelledby, tone semantics, growbox fallback, and busy states", () => {
    const cases: Array<{
      scope: ConfirmBarScope;
      action: RunConfirmAction;
      phase: string;
      destructive: boolean;
    }> = [
      { scope: "lifecycle", action: "finish_drying", phase: "late_flower", destructive: false },
      { scope: "lifecycle", action: "finish_curing", phase: "drying", destructive: false },
      { scope: "lifecycle", action: "start_new", phase: "late_flower", destructive: true },
      { scope: "lifecycle", action: "start_new", phase: "curing", destructive: false },
      { scope: "akf", action: "reset_akf", phase: "early_veg", destructive: true },
      { scope: "plan", action: "reset_plan", phase: "early_veg", destructive: false },
      { scope: "shift", action: "cancel_shift", phase: "early_veg", destructive: false },
    ];

    for (const item of cases) {
      const onCancel = vi.fn();
      const onConfirm = vi.fn();
      const host = mountTemplate(
        renderRunConfirmBar(
          makeConfirmCtx({
            data: makeRunPayload({ growbox: "   ", phase: item.phase }),
            fallbackGrowbox: "  Backup Tent  ",
            scope: item.scope,
            pendingAction: item.action,
            onCancel,
            onConfirm,
          }),
        ),
      );
      assertHtmlAndAriaInvariants(host);

      const bar = host.querySelector<HTMLElement>(`[data-confirm-action="${item.action}"]`)!;
      expect(bar.id).toBe(`run-confirm-bar-${item.action}`);
      expect(bar.getAttribute("role")).toBe("alertdialog");
      expect(bar.getAttribute("aria-modal")).toBe("false");
      expect(bar.getAttribute("aria-labelledby")).toBe(`run-confirm-prompt-${item.action}`);
      expect(bar.classList.contains(item.destructive ? "is-danger" : "is-warn")).toBe(true);
      expect(bar.textContent).toContain("Backup Tent");

      const icon = bar.querySelector(".kc-confirm-text ha-icon")!;
      expect(icon.getAttribute("icon")).toBe(
        item.destructive ? "mdi:alert-octagon-outline" : "mdi:alert-outline",
      );

      const yesBtn = host.querySelector<HTMLButtonElement>(`[data-confirm-yes="${item.action}"]`)!;
      expect(yesBtn.classList.contains("run-confirm-danger")).toBe(item.destructive);
      expect(yesBtn.hasAttribute("aria-busy")).toBe(false);
      yesBtn.click();
      expect(onConfirm).toHaveBeenCalledWith(item.action);

      host.querySelector<HTMLButtonElement>('[data-confirm-cancel="true"]')!.click();
      expect(onCancel).toHaveBeenCalledTimes(1);
    }

    // Matching busyAction sets aria-busy="true", switches label to Working..., and disables controls
    const busySameHost = mountTemplate(
      renderRunConfirmBar(
        makeConfirmCtx({
          data: makeRunPayload({ growbox: "" }),
          fallbackGrowbox: "   ",
          pendingAction: "finish_drying",
          busyAction: "finish_drying",
        }),
      ),
    );
    const busyYes = busySameHost.querySelector<HTMLButtonElement>(
      '[data-confirm-yes="finish_drying"]',
    )!;
    expect(busyYes.getAttribute("aria-busy")).toBe("true");
    expect(busyYes.disabled).toBe(true);
    expect(busyYes.textContent?.trim()).toBe(RUN_CARD_I18N.en.working_btn);
    expect(
      busySameHost.querySelector<HTMLButtonElement>('[data-confirm-cancel="true"]')!.disabled,
    ).toBe(true);

    // Different busyAction disables buttons without setting aria-busy on the non-matching confirm button
    const busyOtherHost = mountTemplate(
      renderRunConfirmBar(
        makeConfirmCtx({
          pendingAction: "finish_drying",
          busyAction: "reset_akf",
        }),
      ),
    );
    const otherYes = busyOtherHost.querySelector<HTMLButtonElement>(
      '[data-confirm-yes="finish_drying"]',
    )!;
    expect(otherYes.hasAttribute("aria-busy")).toBe(false);
    expect(otherYes.disabled).toBe(true);
    expect(otherYes.textContent?.trim()).toBe(RUN_CARD_I18N.en.confirm_finish_drying_yes);

    // Blank prompt omits aria-labelledby cleanly
    const blankPromptHost = mountTemplate(
      renderRunConfirmBar(
        makeConfirmCtx({
          pendingAction: "finish_drying",
          t: makeTranslator("en", { confirm_finish_drying: "   " }),
        }),
      ),
    );
    expect(
      blankPromptHost
        .querySelector('[data-confirm-action="finish_drying"]')
        ?.hasAttribute("aria-labelledby"),
    ).toBe(false);
  });

  it("renders dry-yield field ARIA, input attributes, validation states, and non-string draft guards", () => {
    // Omitted when callback is absent
    const noYieldHost = mountTemplate(
      renderRunConfirmBar(
        makeConfirmCtx({
          data: makeRunPayload({ phase: "drying" }),
          pendingAction: "finish_curing",
          onDryYieldInput: undefined,
        }),
      ),
    );
    expect(noYieldHost.querySelector('[data-dry-yield-field="true"]')).toBeNull();

    // Valid draft (including non-string coerced safely to "")
    const onInput = vi.fn();
    const validHost = mountTemplate(
      renderRunConfirmBar(
        makeConfirmCtx({
          data: makeRunPayload({ phase: "drying" }),
          pendingAction: "finish_curing",
          dryYieldDraft: null as unknown as string,
          onDryYieldInput: onInput,
        }),
      ),
    );
    assertHtmlAndAriaInvariants(validHost);
    const input = validHost.querySelector<HTMLInputElement>("#run-dry-yield-input")!;
    expect(input.value).toBe("");
    expect(input.type).toBe("text");
    expect(input.getAttribute("inputmode")).toBe("decimal");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("autocapitalize")).toBe("none");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("enterkeyhint")).toBe("done");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(input.hasAttribute("aria-describedby")).toBe(false);
    expect(validHost.querySelector('[data-dry-yield-err="true"]')).toBeNull();

    input.value = "142,5";
    input.dispatchEvent(new Event("input"));
    expect(onInput).toHaveBeenCalledWith("142,5");

    // Invalid draft surfaces #run-dry-yield-err, aria-invalid="true", aria-describedby, and disables confirm
    const invalidHost = mountTemplate(
      renderRunConfirmBar(
        makeConfirmCtx({
          data: makeRunPayload({ phase: "drying" }),
          pendingAction: "finish_curing",
          dryYieldDraft: "1e3",
          onDryYieldInput: onInput,
          t: makeTranslator("en", { dry_yield_placeholder: "   " }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(invalidHost);
    const badInput = invalidHost.querySelector<HTMLInputElement>("#run-dry-yield-input")!;
    expect(badInput.hasAttribute("placeholder")).toBe(false);
    expect(badInput.getAttribute("aria-invalid")).toBe("true");
    expect(badInput.getAttribute("aria-describedby")).toBe("run-dry-yield-err");
    expect(invalidHost.querySelector("#run-dry-yield-err")?.textContent?.trim()).toBe(
      RUN_CARD_I18N.en.dry_yield_range_error,
    );
    expect(
      invalidHost.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_curing"]')!.disabled,
    ).toBe(true);
  });
});

describe("cards/run/render_lifecycle renderLifecycleBlock and renderRunSkeleton", () => {
  it("renders phase-appropriate lifecycle actions with aria-expanded, aria-controls, and busy handling", () => {
    const onRequestConfirm = vi.fn();

    const makeCtx = (
      overrides: Partial<RenderLifecycleBlockContext> = {},
    ): RenderLifecycleBlockContext => ({
      phase: "late_flower",
      pendingAction: null,
      busy: false,
      t: makeTranslator("en"),
      onRequestConfirm,
      actionErrorTpl: nothing,
      confirmBarTpl: nothing,
      ...overrides,
    });

    // Late flower with finish_drying confirming (confirmBarTpl mounted alongside)
    const lateHost = mountTemplate(
      renderLifecycleBlock(
        makeCtx({
          phase: "late_flower",
          pendingAction: "finish_drying",
          confirmBarTpl: renderRunConfirmBar({
            data: makeRunPayload({ phase: "late_flower" }),
            scope: "lifecycle",
            pendingAction: "finish_drying",
            busyAction: null,
            t: makeTranslator("en"),
            onCancel: () => {},
            onConfirm: () => {},
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(lateHost);
    const finishBtn = lateHost.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="finish_drying"]',
    )!;
    const startBtn = lateHost.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="start_new"]',
    )!;
    expect(finishBtn.classList.contains("kc-btn-tonal")).toBe(true);
    expect(finishBtn.classList.contains("is-confirming")).toBe(true);
    expect(finishBtn.getAttribute("aria-expanded")).toBe("true");
    expect(finishBtn.getAttribute("aria-controls")).toBe("run-confirm-bar-finish_drying");
    expect(lateHost.querySelector("#run-confirm-bar-finish_drying")).not.toBeNull();
    expect(startBtn.getAttribute("aria-expanded")).toBe("false");
    expect(startBtn.hasAttribute("aria-controls")).toBe(false);
    finishBtn.click();
    startBtn.click();
    expect(onRequestConfirm.mock.calls).toEqual([["finish_drying"], ["start_new"]]);

    // Drying shows finish_curing (primary) + start_new (secondary)
    const dryHost = mountTemplate(
      renderLifecycleBlock(
        makeCtx({ phase: "drying", pendingAction: "finish_curing", busy: true }),
      ),
    );
    assertHtmlAndAriaInvariants(dryHost);
    expect(dryHost.querySelector('[data-lifecycle-action="finish_drying"]')).toBeNull();
    const curingBtn = dryHost.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="finish_curing"]',
    )!;
    expect(curingBtn.classList.contains("kc-btn-tonal")).toBe(true);
    expect(curingBtn.disabled).toBe(true);
    expect(curingBtn.getAttribute("aria-controls")).toBe("run-confirm-bar-finish_curing");

    // Curing shows only primary start_new; prototype phase falls back safely to non-primary finish_drying + start_new
    const curingHost = mountTemplate(renderLifecycleBlock(makeCtx({ phase: "curing" })));
    expect(curingHost.querySelectorAll("[data-lifecycle-action]").length).toBe(1);
    expect(
      curingHost
        .querySelector('[data-lifecycle-action="start_new"]')
        ?.classList.contains("kc-btn-tonal"),
    ).toBe(true);

    const protoHost = mountTemplate(renderLifecycleBlock(makeCtx({ phase: "__proto__" })));
    expect(
      protoHost
        .querySelector('[data-lifecycle-action="finish_drying"]')
        ?.classList.contains("kc-btn-secondary"),
    ).toBe(true);
  });

  it("renders full and compact loading skeletons hidden from assistive technologies", () => {
    const fullHost = mountTemplate(renderRunSkeleton());
    const compactHost = mountTemplate(renderRunSkeleton(true));

    expect(fullHost.querySelector(".kc-skeleton")?.getAttribute("aria-hidden")).toBe("true");
    expect(compactHost.querySelector(".kc-skeleton")?.getAttribute("aria-hidden")).toBe("true");
    expect(fullHost.querySelectorAll(".run-skel-tile").length).toBe(2);
    expect(compactHost.querySelectorAll(".run-skel-tile").length).toBe(0);
  });
});

describe("cards/run/render_lifecycle renderRunTopAlerts and renderHarvestSlotAlert", () => {
  function makeAlertsCtx(overrides: Partial<RenderTopAlertsContext> = {}): RenderTopAlertsContext {
    return {
      data: makeRunPayload(),
      lang: "en",
      activeTab: "overview",
      t: makeTranslator("en"),
      onSelectTab: vi.fn(),
      ...overrides,
    };
  }

  it("guards AKF wear_pct, severity tone, phase_plan due numeric bounds, and WCAG 2.5.3 button labels", () => {
    // Healthy run renders persistent empty live region
    const emptyHost = mountTemplate(renderRunTopAlerts(makeAlertsCtx()));
    const emptyLive = emptyHost.querySelector(".kc-live-region")!;
    expect(emptyLive.classList.contains("is-empty")).toBe(true);
    expect(emptyHost.querySelector('[data-run-top-alerts="true"]')).toBeNull();

    // Non-finite/negative wear_pct clamps safely to 0% and severity="warning" picks .is-warn
    for (const badWear of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -12]) {
      const host = mountTemplate(
        renderRunTopAlerts(
          makeAlertsCtx({
            data: makeRunPayload({
              carbon_filter: makeRunCarbonFilter({
                status: "replace",
                severity: "warning",
                wear_pct: badWear,
              }),
            }),
          }),
        ),
      );
      assertHtmlAndAriaInvariants(host);
      const alert = host.querySelector('[data-akf-alert="replace"]')!;
      expect(alert.classList.contains("is-warn")).toBe(true);
      expect(alert.textContent).toContain("0%");
      expect(alert.textContent).not.toMatch(/NaN|Infinity|-12/);
    }

    // Large wear_pct and phase_day format with DE grouping; phase plan due falls back to active item
    const onSelectTab = vi.fn();
    const deHost = mountTemplate(
      renderRunTopAlerts(
        makeAlertsCtx({
          lang: "de",
          t: makeTranslator("de"),
          onSelectTab,
          data: makeRunPayload({
            language: "de",
            phase_day: 1200,
            carbon_filter: makeRunCarbonFilter({
              status: "replace",
              severity: "error",
              wear_pct: 1250.9,
            }),
            phase_plan: makePlan({
              active_phase_due: true,
              active_planned_days: null,
              items: [
                {
                  phase: "late_flower",
                  label: "Späte Blüte",
                  planned_days: 1100,
                  actual_days: 1200,
                  status: "active",
                  is_custom: false,
                  due: true,
                },
              ],
            }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(deHost);
    expect(deHost.querySelector('[data-akf-alert="replace"]')?.classList.contains("is-error")).toBe(
      true,
    );
    expect(deHost.querySelector('[data-akf-alert="replace"]')?.textContent).toContain(
      "1.250\u00a0%",
    );
    expect(deHost.querySelector('[data-phase-plan-due="true"]')?.textContent).toContain(
      "Tag 1.200 / 1.100",
    );
    const jumpBtn = deHost.querySelector<HTMLButtonElement>('[data-jump-tab="plan"]')!;
    expect(jumpBtn.getAttribute("aria-label")).toBe("Details – Phasenplan");
    jumpBtn.click();
    expect(onSelectTab).toHaveBeenCalledWith("plan");

    // Non-finite/negative phase_day falls back to 1; non-finite/negative planned_days suppresses due alert
    for (const badPlanned of [Number.NaN, Number.POSITIVE_INFINITY, -5, 0]) {
      const noDueHost = mountTemplate(
        renderRunTopAlerts(
          makeAlertsCtx({
            data: makeRunPayload({
              phase_plan: makePlan({
                active_phase_due: true,
                active_planned_days: badPlanned,
                items: [],
              }),
            }),
          }),
        ),
      );
      expect(noDueHost.querySelector('[data-phase-plan-due="true"]')).toBeNull();
    }

    const badPhaseDayHost = mountTemplate(
      renderRunTopAlerts(
        makeAlertsCtx({
          data: makeRunPayload({
            phase_day: Number.NaN,
            phase_plan: makePlan({ active_phase_due: true, active_planned_days: 0.4 }),
          }),
        }),
      ),
    );
    expect(badPhaseDayHost.querySelector('[data-phase-plan-due="true"]')?.textContent).toContain(
      "Day 1 / 1",
    );

    // On Plan tab in full mode: CTA stays mounted as disabled aria-hidden placeholder without aria-label
    const planTabHost = mountTemplate(
      renderRunTopAlerts(
        makeAlertsCtx({
          activeTab: "plan",
          data: makeRunPayload({
            phase_plan: makePlan({ active_phase_due: true, active_planned_days: 14 }),
          }),
        }),
      ),
    );
    const placeholderBtn = planTabHost.querySelector<HTMLButtonElement>('[data-jump-tab="plan"]')!;
    expect(placeholderBtn.classList.contains("is-placeholder")).toBe(true);
    expect(placeholderBtn.getAttribute("aria-hidden")).toBe("true");
    expect(placeholderBtn.getAttribute("tabindex")).toBe("-1");
    expect(placeholderBtn.disabled).toBe(true);
    expect(placeholderBtn.hasAttribute("aria-label")).toBe(false);

    // Compact mode hides AKF alert, uses onOpenPlan when provided, and omits CTA when absent
    const onOpenPlan = vi.fn();
    const compactWithHandler = mountTemplate(
      renderRunTopAlerts(
        makeAlertsCtx({
          compact: true,
          onOpenPlan,
          data: makeRunPayload({
            carbon_filter: makeRunCarbonFilter({ status: "replace" }),
            phase_plan: makePlan({ active_phase_due: true, active_planned_days: 14 }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(compactWithHandler);
    expect(compactWithHandler.querySelector('[data-akf-alert="replace"]')).toBeNull();
    const compactBtn =
      compactWithHandler.querySelector<HTMLButtonElement>('[data-jump-tab="plan"]')!;
    expect(compactBtn.getAttribute("aria-label")).toBe("Details — Phase plan");
    compactBtn.click();
    expect(onOpenPlan).toHaveBeenCalledTimes(1);

    const compactNoHandler = mountTemplate(
      renderRunTopAlerts(
        makeAlertsCtx({
          compact: true,
          onOpenPlan: null,
          data: makeRunPayload({
            phase_plan: makePlan({ active_phase_due: true, active_planned_days: 14 }),
          }),
        }),
      ),
    );
    expect(compactNoHandler.querySelector('[data-jump-tab="plan"]')).toBeNull();

    // Blank translated CTA or heading omits aria-label instead of emitting broken separators
    const blankLabelHost = mountTemplate(
      renderRunTopAlerts(
        makeAlertsCtx({
          t: makeTranslator("en", { phase_plan_heading: "   " }),
          data: makeRunPayload({
            phase_plan: makePlan({ active_phase_due: true, active_planned_days: 14 }),
          }),
        }),
      ),
    );
    expect(blankLabelHost.querySelector('[data-jump-tab="plan"]')?.hasAttribute("aria-label")).toBe(
      false,
    );
  });

  it("renders harvest slot alert with WCAG 2.5.3 label, tab/compact gating, and invalid-timestamp suppression", () => {
    const onSelectTab = vi.fn();
    const openHost = mountTemplate(
      renderHarvestSlotAlert(
        makeAlertsCtx({
          onSelectTab,
          data: makeRunPayload({ harvest_readiness: makeHarvest() }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(openHost);
    const btn = openHost.querySelector<HTMLButtonElement>('[data-jump-tab="plan"]')!;
    expect(btn.getAttribute("aria-label")).toBe("Details — Harvest readiness");
    btn.click();
    expect(onSelectTab).toHaveBeenCalledWith("plan");

    // Full Plan tab suppresses duplicate slot alert; invalid or reversed window suppresses alert
    const planTabHidden = mountTemplate(
      renderHarvestSlotAlert(
        makeAlertsCtx({
          activeTab: "plan",
          data: makeRunPayload({ harvest_readiness: makeHarvest() }),
        }),
      ),
    );
    expect(planTabHidden.querySelector('[data-harvest-slot-alert="open"]')).toBeNull();

    const reversedWindow = mountTemplate(
      renderHarvestSlotAlert(
        makeAlertsCtx({
          data: makeRunPayload({
            harvest_readiness: makeHarvest({
              slot_start_utc: "2026-06-16T06:00:00Z",
              slot_end_utc: "2026-06-16T04:00:00Z",
            }),
          }),
        }),
      ),
    );
    expect(reversedWindow.querySelector('[data-harvest-slot-alert="open"]')).toBeNull();

    // Compact mode renders even with activeTab="plan", invokes onOpenPlan, or omits CTA when null
    const onOpenPlan = vi.fn();
    const compactOpen = mountTemplate(
      renderHarvestSlotAlert(
        makeAlertsCtx({
          lang: "de",
          t: makeTranslator("de"),
          activeTab: "plan",
          compact: true,
          onOpenPlan,
          data: makeRunPayload({ harvest_readiness: makeHarvest() }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(compactOpen);
    const compactBtn = compactOpen.querySelector<HTMLButtonElement>('[data-jump-tab="plan"]')!;
    expect(compactBtn.getAttribute("aria-label")).toBe("Details – Erntereife");
    compactBtn.click();
    expect(onOpenPlan).toHaveBeenCalledTimes(1);

    const compactNoCta = mountTemplate(
      renderHarvestSlotAlert(
        makeAlertsCtx({
          compact: true,
          onOpenPlan: null,
          data: makeRunPayload({ harvest_readiness: makeHarvest() }),
        }),
      ),
    );
    expect(compactNoCta.querySelector('[data-harvest-slot-alert="open"]')).not.toBeNull();
    expect(compactNoCta.querySelector('[data-jump-tab="plan"]')).toBeNull();
  });
});

describe("cards/run/render_lifecycle renderRunIdentityHeader", () => {
  function makeHeaderCtx(
    overrides: Partial<RenderIdentityHeaderContext> = {},
  ): RenderIdentityHeaderContext {
    return {
      data: makeRunPayload(),
      t: makeTranslator("en"),
      onOpenMoreInfo: vi.fn(),
      ...overrides,
    };
  }

  it("guards run/phase day counters, trims entity IDs, omits empty titles, and handles prototype phases", () => {
    const opened: Array<string | null | undefined> = [];
    const paddedHost = mountTemplate(
      renderRunIdentityHeader(
        makeHeaderCtx({
          lang: "de",
          t: makeTranslator("de"),
          onOpenMoreInfo: (eid) => opened.push(eid),
          data: makeRunPayload({
            language: "en",
            display_name: "   ",
            run_name: "  Winter Run #4  ",
            run_id: "  run-4  ",
            phase: "toString",
            phase_label: "  Späte Blüte  ",
            run_day: 1200,
            phase_day: 1050,
            phase_plan: makePlan({ active_planned_days: 1100 }),
            entities: {
              run_day: "  sensor.run_day  ",
              phase_day: "  sensor.phase_day  ",
            },
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(paddedHost);
    expect(paddedHost.querySelector(".run-icon-badge ha-icon")?.getAttribute("icon")).toBe(
      "mdi:sprout-outline",
    );
    expect(paddedHost.querySelector(".run-name")?.textContent).toBe("Winter Run #4");
    expect(paddedHost.querySelector(".run-name")?.getAttribute("title")).toBe(
      "Winter Run #4 (run-4)",
    );
    expect(paddedHost.querySelector(".run-phase-pill")?.getAttribute("title")).toBe("Späte Blüte");
    expect(paddedHost.querySelector(".run-days-row")?.classList.contains("has-start-btn")).toBe(
      true,
    );
    expect(paddedHost.querySelector('[data-day-btn="run_day"]')?.textContent?.trim()).toBe(
      "Tag 1.200",
    );
    expect(paddedHost.querySelector('[data-day-btn="phase_day"]')?.textContent?.trim()).toBe(
      "Phasentag 1.050/1.100",
    );
    paddedHost.querySelector<HTMLButtonElement>('[data-day-btn="run_day"]')!.click();
    paddedHost.querySelector<HTMLButtonElement>('[data-day-btn="phase_day"]')!.click();
    expect(opened).toEqual(["sensor.run_day", "sensor.phase_day"]);

    // Whitespace entity IDs render static spans without .has-start-btn; invalid counters fall back to 1
    const staticHost = mountTemplate(
      renderRunIdentityHeader(
        makeHeaderCtx({
          t: makeTranslator("en", { open_details: "   " }),
          data: makeRunPayload({
            language: "   ",
            display_name: "",
            run_name: "",
            run_id: "run-only",
            phase_label: "   ",
            run_day: Number.NaN,
            phase_day: -5,
            phase_plan: null,
            entities: {
              run_day: "   ",
              phase_day: "\t",
            },
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(staticHost);
    expect(staticHost.querySelector(".run-name")?.getAttribute("title")).toBe("run-only");
    expect(staticHost.querySelector(".run-phase-pill")?.hasAttribute("title")).toBe(false);
    expect(staticHost.querySelector(".run-days-row")?.classList.contains("has-start-btn")).toBe(
      false,
    );
    expect(staticHost.querySelector('[data-day-btn="run_day"]')?.tagName).toBe("SPAN");
    expect(staticHost.querySelector('[data-day-btn="run_day"]')?.textContent?.trim()).toBe("Day 1");
    expect(staticHost.querySelector('[data-day-btn="phase_day"]')?.tagName).toBe("SPAN");
    expect(staticHost.querySelector('[data-day-btn="phase_day"]')?.textContent?.trim()).toBe(
      "Phase day 1",
    );

    // Name without run_id and completely empty name+id omit empty title cleanly
    const nameOnlyHost = mountTemplate(
      renderRunIdentityHeader(
        makeHeaderCtx({
          data: makeRunPayload({ display_name: "Solo Run", run_id: "" }),
        }),
      ),
    );
    expect(nameOnlyHost.querySelector(".run-name")?.getAttribute("title")).toBe("Solo Run");

    const emptyNameHost = mountTemplate(
      renderRunIdentityHeader(
        makeHeaderCtx({
          data: makeRunPayload({ display_name: "", run_name: "", run_id: "" }),
        }),
      ),
    );
    expect(emptyNameHost.querySelector(".run-name")?.hasAttribute("title")).toBe(false);
  });

  it("guards compact journal counts against non-finite, fractional, and negative numbers and handles tooltip fallback", () => {
    const onOpenJournal = vi.fn();
    const pluralHost = mountTemplate(
      renderRunIdentityHeader(
        makeHeaderCtx({
          compact: true,
          lang: "de",
          t: makeTranslator("de"),
          onOpenJournal,
          compactTooltip: "   ",
          data: makeRunPayload({
            language: "de",
            journal_entry_count: 1250.9,
            journal_photo_count: 2048,
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(pluralHost);
    const navBtn = pluralHost.querySelector<HTMLButtonElement>('button[data-run-head-nav="true"]')!;
    expect(navBtn.getAttribute("title")).toBe(RUN_CARD_I18N.de.compact_open_journal);
    expect(
      pluralHost.querySelector('[data-compact-journal-counts="true"]')?.textContent?.trim(),
    ).toBe("1.250 Einträge · 2.048 Fotos");
    navBtn.click();
    expect(onOpenJournal).toHaveBeenCalledTimes(1);

    // Non-finite, negative, zero, and sub-1 counts are omitted cleanly; blank tooltip+i18n omits title
    for (const badCount of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -2,
      0,
      -0,
      0.5,
    ]) {
      const host = mountTemplate(
        renderRunIdentityHeader(
          makeHeaderCtx({
            compact: true,
            onOpenJournal: () => {},
            compactTooltip: "",
            t: makeTranslator("en", { compact_open_journal: "   " }),
            data: makeRunPayload({
              journal_entry_count: badCount,
              journal_photo_count: badCount,
            }),
          }),
        ),
      );
      assertHtmlAndAriaInvariants(host);
      expect(host.querySelector('[data-compact-journal-counts="true"]')).toBeNull();
      expect(host.querySelector('button[data-run-head-nav="true"]')?.hasAttribute("title")).toBe(
        false,
      );
    }

    // Singular 1 entry · 1 photo in compact mode
    const singularHost = mountTemplate(
      renderRunIdentityHeader(
        makeHeaderCtx({
          compact: true,
          onOpenJournal,
          data: makeRunPayload({ journal_entry_count: 1, journal_photo_count: 1 }),
        }),
      ),
    );
    expect(
      singularHost.querySelector('[data-compact-journal-counts="true"]')?.textContent?.trim(),
    ).toBe("1 entry · 1 photo");
    expect(singularHost.querySelectorAll(".run-compact-count-badge")).toHaveLength(2);
    expect(singularHost.querySelector(".run-compact-meta-row")).not.toBeNull();

    // Photos-only compact header renders a single tonal badge cleanly
    const photosOnlyHost = mountTemplate(
      renderRunIdentityHeader(
        makeHeaderCtx({
          compact: true,
          onOpenJournal,
          data: makeRunPayload({ journal_entry_count: 0, journal_photo_count: 4 }),
        }),
      ),
    );
    expect(photosOnlyHost.querySelectorAll(".run-compact-count-badge")).toHaveLength(1);
    expect(
      photosOnlyHost.querySelector('[data-compact-journal-counts="true"]')?.textContent?.trim(),
    ).toBe("4 photos");

    // Static compact header when onOpenJournal is absent, and blank run identity omits empty title
    const staticCompact = mountTemplate(
      renderRunIdentityHeader(
        makeHeaderCtx({
          compact: true,
          onOpenJournal: null,
          data: makeRunPayload({ display_name: "", run_name: "", run_id: "" }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(staticCompact);
    expect(staticCompact.querySelector("div.run-head")).not.toBeNull();
    expect(staticCompact.querySelector(".run-head-chevron")).toBeNull();
    expect(staticCompact.querySelector(".run-name")?.hasAttribute("title")).toBe(false);
  });
});

describe("cards/run/render_lifecycle renderRunTabs", () => {
  function makeTabsCtx(overrides: Partial<RenderTabsContext> = {}): RenderTabsContext {
    return {
      data: makeRunPayload({ phase_plan: makePlan(), energy: makeRunEnergy() }),
      tabs: ["overview", "plan", "energy"],
      activeTab: "overview",
      t: makeTranslator("en"),
      onSelectTab: vi.fn(),
      onTabKeyDown: vi.fn(),
      ...overrides,
    };
  }

  it("filters invalid/prototype tabs, deduplicates, and preserves roving tabindex when activeTab drops out", () => {
    expect(renderRunTabs(makeTabsCtx({ tabs: ["overview"] }))).toBe(nothing);
    expect(renderRunTabs(makeTabsCtx({ tabs: null as unknown as RunCardTab[] }))).toBe(nothing);
    expect(
      renderRunTabs(
        makeTabsCtx({
          tabs: ["overview", ...OBJECT_PROTOTYPE_KEYS.map((k) => k as RunCardTab)],
        }),
      ),
    ).toBe(nothing);

    const onSelectTab = vi.fn();
    const onTabKeyDown = vi.fn();
    const host = mountTemplate(
      renderRunTabs(
        makeTabsCtx({
          tabs: ["overview", "plan", "plan", "toString" as RunCardTab, "__proto__" as RunCardTab],
          activeTab: "energy", // not in validTabs -> falls back to "overview"
          onSelectTab,
          onTabKeyDown,
          t: makeTranslator("en", { tabs_label: "   " }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(host);

    const tablist = host.querySelector('[role="tablist"]')!;
    expect(tablist.hasAttribute("aria-label")).toBe(false);
    const tabBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabBtns.map((b) => b.getAttribute("data-run-tab"))).toEqual(["overview", "plan"]);
    expect(tabBtns[0].getAttribute("aria-selected")).toBe("true");
    expect(tabBtns[0].getAttribute("tabindex")).toBe("0");
    expect(tabBtns[1].getAttribute("aria-selected")).toBe("false");
    expect(tabBtns[1].getAttribute("tabindex")).toBe("-1");
    expect(tabBtns[1].textContent?.trim()).toBe(RUN_CARD_I18N.en.tab_plan);

    tabBtns[1].click();
    tabBtns[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(onSelectTab).toHaveBeenCalledWith("plan");
    expect(onTabKeyDown).toHaveBeenCalledTimes(1);

    // Three-tab layout with harvest_readiness uses "Plan & harvest" and renders semantic badge dots
    const fullTabsHost = mountTemplate(
      renderRunTabs(
        makeTabsCtx({
          tabs: ["overview", "plan", "energy"],
          activeTab: "energy",
          data: makeRunPayload({
            carbon_filter: makeRunCarbonFilter({ status: "warning" }),
            harvest_readiness: makeHarvest({ window_status: "in_window", slot_open_now: true }),
            energy: makeRunEnergy({ live_power_unavailable: true }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(fullTabsHost);
    expect(fullTabsHost.querySelector('[data-run-tab="plan"]')?.textContent?.trim()).toBe(
      RUN_CARD_I18N.en.tab_plan_harvest,
    );
    expect(fullTabsHost.querySelector('[data-run-tab="energy"]')?.textContent?.trim()).toBe(
      RUN_CARD_I18N.en.tab_energy,
    );
    expect(
      fullTabsHost.querySelector('[data-run-tab="overview"] [data-tab-dot="warn"]'),
    ).not.toBeNull();
    expect(fullTabsHost.querySelector('[data-run-tab="plan"] [data-tab-dot="ok"]')).not.toBeNull();
    expect(
      fullTabsHost.querySelector('[data-run-tab="energy"] [data-tab-dot="error"]'),
    ).not.toBeNull();
  });
});

describe("cards/run/render_lifecycle renderStabilityGrid", () => {
  function makeStabilityCtx(
    overrides: Partial<RenderStabilityGridContext> = {},
  ): RenderStabilityGridContext {
    return {
      data: makeRunPayload(),
      lang: "en",
      t: makeTranslator("en"),
      onOpenMoreInfo: vi.fn(),
      ...overrides,
    };
  }

  it("guards stability_current_pct and stability_run_avg_pct against non-finite/negative values and whitespace entities", () => {
    for (const badPct of [
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
    ]) {
      const host = mountTemplate(
        renderStabilityGrid(
          makeStabilityCtx({
            data: makeRunPayload({
              stability_current_pct: badPct,
              stability_run_avg_pct: badPct,
              stability_level: "unknown",
              limiting_factor: "optimal",
              entities: { stability_score: "   " },
            }),
          }),
        ),
      );
      assertHtmlAndAriaInvariants(host);
      const curTile = host.querySelector('[data-kpi="stability_current"]')!;
      expect(curTile.tagName).toBe("DIV");
      expect(curTile.querySelector(".run-kpi-val")?.textContent?.trim()).toBe("—");
      expect(curTile.querySelector(".run-kpi-val")?.classList.contains("is-muted")).toBe(true);

      const avgTile = host.querySelector('[data-kpi="stability_run_avg"]')!;
      expect(avgTile.querySelector(".run-kpi-val")?.textContent?.trim()).toBe(
        RUN_CARD_I18N.en.stability_no_avg,
      );
      expect(avgTile.querySelector(".run-kpi-val")?.classList.contains("is-muted")).toBe(true);
    }

    // -0 normalizes cleanly without minus signs; padded entity ID trims on click; blank open_details omits title
    const opened: Array<string | null | undefined> = [];
    const zeroHost = mountTemplate(
      renderStabilityGrid(
        makeStabilityCtx({
          lang: "de",
          t: makeTranslator("de", { open_details: "   " }),
          onOpenMoreInfo: (eid) => opened.push(eid),
          data: makeRunPayload({
            stability_current_pct: -0,
            stability_run_avg_pct: -0,
            stability_level: "poor",
            limiting_factor: "sensor_unavailable",
            entities: { stability_score: "  sensor.stability_1  " },
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(zeroHost);
    const curBtn = zeroHost.querySelector<HTMLButtonElement>('[data-kpi="stability_current"]')!;
    expect(curBtn.hasAttribute("title")).toBe(false);
    expect(curBtn.classList.contains("is-error")).toBe(true);
    expect(curBtn.querySelector(".run-kpi-val")?.textContent?.trim()).toBe("0,0\u00a0%");
    expect(
      zeroHost.querySelector('[data-kpi="stability_run_avg"] .run-kpi-val')?.textContent?.trim(),
    ).toBe("0,0\u00a0%");
    curBtn.click();
    expect(opened).toEqual(["sensor.stability_1"]);
  });
});

describe("cards/run/render_lifecycle renderOverviewTeasers", () => {
  function makeTeasersCtx(
    overrides: Partial<RenderOverviewTeasersContext> = {},
  ): RenderOverviewTeasersContext {
    return {
      data: makeRunPayload(),
      lang: "en",
      t: makeTranslator("en"),
      onSelectTab: vi.fn(),
      ...overrides,
    };
  }

  it("returns nothing when empty, suppresses phase plan in compact post-harvest phases, and supports trailingRowTpl alone", () => {
    expect(
      renderOverviewTeasers(
        makeTeasersCtx({
          data: makeRunPayload({ harvest_readiness: null, phase_plan: null, energy: null }),
        }),
      ),
    ).toBe(nothing);

    for (const postPhase of ["drying", "curing"]) {
      expect(
        renderOverviewTeasers(
          makeTeasersCtx({
            compact: true,
            data: makeRunPayload({
              phase: postPhase,
              harvest_readiness: null,
              phase_plan: makePlan(),
              energy: null,
            }),
          }),
        ),
      ).toBe(nothing);
    }

    const trailingHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          data: makeRunPayload({ harvest_readiness: null, phase_plan: null, energy: null }),
          trailingRowTpl: html`<div data-trailing="true">AKF</div>`,
        }),
      ),
    );
    expect(trailingHost.querySelector('[data-trailing="true"]')).not.toBeNull();
  });

  it("guards harvest teaser progress_pct, day ratios, trichome percentages, and compact static fallback", () => {
    // Total-day reference basis with invalid day/progress/trichome values renders safe fallbacks
    const badHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          compact: true,
          onOpenCompactHarvest: null,
          data: makeRunPayload({
            energy: null,
            harvest_readiness: makeHarvest({
              reference_basis: "total_day",
              current_day: Number.NaN,
              window_start_day: -1,
              window_end_day: Number.POSITIVE_INFINITY,
              progress_pct: Number.NaN,
              latest_trichomes: {
                clear_pct: Number.NaN,
                cloudy_pct: -5,
                amber_pct: Number.POSITIVE_INFINITY,
                timestamp_utc: "2026-06-15T10:00:00Z",
                run_day: 80,
              },
            }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(badHost);
    const staticTeaser = badHost.querySelector('[data-overview-teaser="harvest"]')!;
    expect(staticTeaser.tagName).toBe("DIV");
    expect(staticTeaser.querySelector(".run-akf-fill")?.getAttribute("style")).toBe("width: 0.0%");
    expect(staticTeaser.querySelector(".run-akf-fill")?.classList.contains("has-wear")).toBe(false);
    expect(staticTeaser.textContent).toContain("—");
    expect(staticTeaser.textContent).toContain(RUN_CARD_I18N.en.trichome_stage_none);
    expect(staticTeaser.textContent).not.toMatch(/NaN|Infinity|-1|-5/);

    // Valid total_day basis + >100% progress clamps to 100.0% + compact handler click + tooltip fallback
    const onCompactHarvest = vi.fn();
    const okHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          compact: true,
          compactTooltip: "   ",
          onOpenCompactHarvest: onCompactHarvest,
          data: makeRunPayload({
            energy: null,
            harvest_readiness: makeHarvest({
              reference_basis: "total_day",
              current_day: 70,
              window_start_day: 65,
              window_end_day: 75,
              progress_pct: 140,
            }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(okHost);
    const btn = okHost.querySelector<HTMLButtonElement>('[data-overview-teaser="harvest"]')!;
    expect(btn.getAttribute("title")).toBe(RUN_CARD_I18N.en.compact_open_journal);
    expect(btn.querySelector(".run-akf-fill")?.getAttribute("style")).toBe("width: 100.0%");
    expect(btn.textContent).toContain("Run day 70 · window 65–75 d");
    btn.click();
    expect(onCompactHarvest).toHaveBeenCalledTimes(1);

    // Full mode harvest teaser clicks select "plan" tab, displays open-plan title, and handles null latest_trichomes
    const onSelectTab = vi.fn();
    const fullHarvestHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          onSelectTab,
          data: makeRunPayload({
            energy: null,
            harvest_readiness: makeHarvest({ latest_trichomes: null }),
          }),
        }),
      ),
    );
    const fullHarvestBtn = fullHarvestHost.querySelector<HTMLButtonElement>(
      '[data-overview-teaser="harvest"]',
    )!;
    expect(fullHarvestBtn.getAttribute("title")).toBe(RUN_CARD_I18N.en.teaser_open_plan);
    expect(fullHarvestBtn.textContent).toContain(RUN_CARD_I18N.en.trichome_stage_none);
    fullHarvestBtn.click();
    expect(onSelectTab).toHaveBeenCalledWith("plan");
  });

  it("guards phase plan teaser against non-array/null items, prototype statuses, and non-finite day counts", () => {
    // Non-array items & invalid total_planned_days omit bar, stat, and empty meta row without throwing
    const malformedPlanHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          data: makeRunPayload({
            energy: null,
            harvest_readiness: null,
            phase_plan: makePlan({
              total_planned_days: Number.NaN,
              items: null as unknown as RunPhasePlanItem[],
            }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(malformedPlanHost);
    const planBtn = malformedPlanHost.querySelector<HTMLButtonElement>(
      '[data-overview-teaser="plan"]',
    )!;
    expect(planBtn.querySelector(".run-mini-plan-bar")).toBeNull();
    expect(planBtn.querySelector(".run-teaser-stat")).toBeNull();
    expect(planBtn.querySelector(".run-teaser-meta")).toBeNull();

    // Prototype/injected statuses normalize to "upcoming"; non-finite planned_days clamp to flex: 1 0 0;
    // blank active label omits leading "·"; full click routes to "plan" tab
    const onSelectTab = vi.fn();
    const edgeItemsHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          onSelectTab,
          data: makeRunPayload({
            energy: null,
            harvest_readiness: null,
            phase_plan: makePlan({
              total_planned_days: 90,
              items: [
                null as unknown as RunPhasePlanItem,
                {
                  phase: "__proto__",
                  label: "Proto",
                  planned_days: Number.NaN,
                  actual_days: null,
                  status: "toString" as RunPhasePlanItem["status"],
                  is_custom: false,
                  due: false,
                },
                {
                  phase: "early_veg",
                  label: "   ",
                  planned_days: 14,
                  actual_days: 0,
                  status: "active",
                  is_custom: false,
                  due: true,
                },
                {
                  phase: "late_flower",
                  label: "Late Flower",
                  planned_days: Number.POSITIVE_INFINITY,
                  actual_days: null,
                  status: "completed injected" as RunPhasePlanItem["status"],
                  is_custom: false,
                  due: false,
                },
              ],
            }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(edgeItemsHost);
    const segs = Array.from(edgeItemsHost.querySelectorAll<HTMLElement>(".run-plan-bar-seg"));
    expect(segs).toHaveLength(3);
    expect(segs[0].className).toContain("is-upcoming");
    expect(segs[0].getAttribute("style")).toBe("flex: 1 0 0; --run-seg-color: #64748b");
    expect(segs[1].className).toContain("is-active");
    expect(segs[1].className).toContain("is-due");
    expect(segs[1].getAttribute("style")).toBe("flex: 14 0 0; --run-seg-color: #22c55e");
    expect(segs[2].className).toContain("is-upcoming");
    expect(segs[2].className).not.toContain("injected");
    expect(segs[2].getAttribute("style")).toBe("flex: 1 0 0; --run-seg-color: #ec4899");
    expect(edgeItemsHost.querySelector(".run-teaser-meta")?.textContent?.trim()).toBe("0/14 d");

    edgeItemsHost.querySelector<HTMLButtonElement>('[data-overview-teaser="plan"]')!.click();
    expect(onSelectTab).toHaveBeenCalledWith("plan");

    // Confirmed completed phase (is_actual: true) uses actual_days for mini-bar flex weight and renders actual badge
    const actualTeaserHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          lang: "de",
          t: makeTranslator("de"),
          data: makeRunPayload({
            energy: null,
            harvest_readiness: null,
            phase_plan: makePlan({
              total_planned_days: 90,
              items: [
                {
                  phase: "seedling",
                  label: "Keimling",
                  planned_days: 14,
                  actual_days: 11,
                  is_actual: true,
                  status: "completed",
                  is_custom: false,
                  due: false,
                },
                {
                  phase: "early_veg",
                  label: "Frühe Vegi",
                  planned_days: 16,
                  actual_days: null,
                  is_actual: false,
                  status: "completed",
                  is_custom: false,
                  due: false,
                },
                {
                  phase: "late_veg",
                  label: "Späte Vegi",
                  planned_days: 14,
                  actual_days: 5,
                  status: "active",
                  is_custom: false,
                  due: false,
                },
              ],
            }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(actualTeaserHost);
    const actualSegs = Array.from(
      actualTeaserHost.querySelectorAll<HTMLElement>(".run-plan-bar-seg"),
    );
    expect(actualSegs[0].getAttribute("style")).toBe("flex: 11 0 0; --run-seg-color: #84cc16");
    expect(actualSegs[1].getAttribute("style")).toBe("flex: 16 0 0; --run-seg-color: #22c55e");
    const teaserActual = actualTeaserHost.querySelector('[data-teaser-actual="true"]');
    expect(teaserActual?.textContent?.trim()).toContain("Keimling");
    expect(teaserActual?.textContent?.trim()).toContain("11\u00a0T.");
    expect(teaserActual?.querySelector('ha-icon[icon="mdi:check"]')).not.toBeNull();

    // Active item with null/invalid actual_days falls back to total_planned_days
    const noActualHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          data: makeRunPayload({
            energy: null,
            harvest_readiness: null,
            phase_plan: makePlan({
              total_planned_days: 95,
              items: [
                {
                  phase: "early_veg",
                  label: "Early Veg",
                  planned_days: 14,
                  actual_days: Number.NaN,
                  status: "active",
                  is_custom: false,
                  due: false,
                },
              ],
            }),
          }),
        }),
      ),
    );
    expect(noActualHost.querySelector(".run-teaser-meta")?.textContent?.trim()).toBe("95 d total");

    // Compact phase plan teaser invokes handler when provided and degrades to static div when omitted
    const onCompactPlan = vi.fn();
    const compactPlanHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          compact: true,
          onOpenCompactPhasePlan: onCompactPlan,
          data: makeRunPayload({ energy: null, harvest_readiness: null, phase_plan: makePlan() }),
        }),
      ),
    );
    compactPlanHost.querySelector<HTMLButtonElement>('[data-overview-teaser="plan"]')!.click();
    expect(onCompactPlan).toHaveBeenCalledTimes(1);

    const staticCompactPlan = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          compact: true,
          onOpenCompactPhasePlan: null,
          data: makeRunPayload({ energy: null, harvest_readiness: null, phase_plan: makePlan() }),
        }),
      ),
    );
    expect(staticCompactPlan.querySelector('[data-overview-teaser="plan"]')?.tagName).toBe("DIV");
  });

  it("enforces full energy teaser parity with render_energy (live_power_unavailable precedence, finite costs/warmup)", () => {
    // 1) live_power_unavailable takes strict precedence over stale or zero live_power_w
    for (const staleWatts of [342, 0, Number.NaN]) {
      const host = mountTemplate(
        renderOverviewTeasers(
          makeTeasersCtx({
            data: makeRunPayload({
              harvest_readiness: null,
              phase_plan: null,
              energy: makeRunEnergy({
                live_power_w: staleWatts,
                live_power_unavailable: true,
              }),
            }),
          }),
        ),
      );
      assertHtmlAndAriaInvariants(host);
      const watts = host.querySelector(".run-teaser-watts")!;
      expect(watts.classList.contains("is-error")).toBe(true);
      expect(watts.textContent).toContain(RUN_CARD_I18N.en.live_power_unavailable);
      expect(watts.textContent).not.toContain("342");
    }

    // 2) Non-finite/negative live_power_w omits readout; -0 renders clean "0 W"
    for (const badWatts of [
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -8,
    ]) {
      const host = mountTemplate(
        renderOverviewTeasers(
          makeTeasersCtx({
            data: makeRunPayload({
              harvest_readiness: null,
              phase_plan: null,
              energy: makeRunEnergy({ live_power_w: badWatts, live_power_unavailable: false }),
            }),
          }),
        ),
      );
      expect(host.querySelector(".run-teaser-watts")).toBeNull();
    }

    const negZeroWattsHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          data: makeRunPayload({
            harvest_readiness: null,
            phase_plan: null,
            energy: makeRunEnergy({
              live_power_w: -0,
              live_power_unavailable: false,
              run_cost: -0,
              run_energy_kwh: -0,
              projected_cost: -0,
              assumed_remaining_days: -0,
            }),
          }),
        }),
      ),
    );
    expect(negZeroWattsHost.querySelector(".run-teaser-watts")?.textContent?.trim()).toBe(
      "0\u00a0W",
    );
    expect(negZeroWattsHost.textContent).toContain(RUN_CARD_I18N.en.cost_forecast_final);
    expect(negZeroWattsHost.textContent).not.toMatch(/[-−]€|[-−]0/);

    // 3) Negative/non-finite run_cost & run_energy_kwh render "—"; invalid projected_cost falls back
    for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -12.5]) {
      const host = mountTemplate(
        renderOverviewTeasers(
          makeTeasersCtx({
            data: makeRunPayload({
              harvest_readiness: null,
              phase_plan: null,
              energy: makeRunEnergy({
                run_cost: badNum,
                run_energy_kwh: badNum,
                warmup_complete: true,
                projected_cost: badNum,
                warmup_remaining_hours: 0,
              }),
            }),
          }),
        ),
      );
      const meta = host.querySelector(".run-teaser-meta")?.textContent ?? "";
      expect(meta).toContain("— · —");
      expect(meta).toContain(RUN_CARD_I18N.en.cost_no_usage);
      expect(meta).not.toMatch(/NaN|Infinity|-12/);
    }

    // 4) Warmup hours: fractional ceils to 1, large DE groups thousands, non-finite/negative falls back to No usage yet
    const warmupDeHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          lang: "de",
          t: makeTranslator("de"),
          data: makeRunPayload({
            harvest_readiness: null,
            phase_plan: null,
            energy: makeRunEnergy({
              warmup_complete: false,
              projected_cost: null,
              warmup_remaining_hours: 1200,
            }),
          }),
        }),
      ),
    );
    expect(warmupDeHost.querySelector(".run-teaser-meta")?.textContent).toContain(
      "In ~1.200\u00a0Std.",
    );

    for (const badWarmup of [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NaN,
      0,
      -4,
    ]) {
      const host = mountTemplate(
        renderOverviewTeasers(
          makeTeasersCtx({
            data: makeRunPayload({
              harvest_readiness: null,
              phase_plan: null,
              energy: makeRunEnergy({
                warmup_complete: false,
                projected_cost: null,
                warmup_remaining_hours: badWarmup,
              }),
            }),
          }),
        ),
      );
      const meta = host.querySelector(".run-teaser-meta")?.textContent ?? "";
      expect(meta).toContain(RUN_CARD_I18N.en.cost_no_usage);
      expect(meta).not.toMatch(/Infinity|NaN/);
    }

    // 5) Fractional remaining days (0.3) and negative/non-finite remaining days do NOT falsely claim "Final total"
    for (const remDays of [0.3, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const host = mountTemplate(
        renderOverviewTeasers(
          makeTeasersCtx({
            data: makeRunPayload({
              harvest_readiness: null,
              phase_plan: null,
              energy: makeRunEnergy({
                warmup_complete: true,
                projected_cost: 68.92,
                assumed_remaining_days: remDays,
              }),
            }),
          }),
        ),
      );
      expect(host.querySelector(".run-teaser-meta")?.textContent).toContain("Forecast");
      expect(host.querySelector(".run-teaser-meta")?.textContent).not.toContain(
        RUN_CARD_I18N.en.cost_forecast_final,
      );
    }

    // 6) Compact mode suppresses even unavailable power indicator; blank title omits title attribute;
    //    full click selects "energy" tab and compact click invokes handler or falls back to static div
    const onCompactEnergy = vi.fn();
    const compactEnergy = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          compact: true,
          compactTooltip: "",
          t: makeTranslator("en", { compact_open_journal: "   " }),
          onOpenCompactEnergy: onCompactEnergy,
          data: makeRunPayload({
            harvest_readiness: null,
            phase_plan: null,
            energy: makeRunEnergy({ live_power_unavailable: true }),
          }),
        }),
      ),
    );
    assertHtmlAndAriaInvariants(compactEnergy);
    expect(compactEnergy.querySelector(".run-teaser-watts")).toBeNull();
    const compactEnergyBtn = compactEnergy.querySelector<HTMLButtonElement>(
      '[data-overview-teaser="energy"]',
    )!;
    expect(compactEnergyBtn.hasAttribute("title")).toBe(false);
    compactEnergyBtn.click();
    expect(onCompactEnergy).toHaveBeenCalledTimes(1);

    const onSelectTab = vi.fn();
    const fullEnergyHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          onSelectTab,
          data: makeRunPayload({ harvest_readiness: null, phase_plan: null }),
        }),
      ),
    );
    fullEnergyHost.querySelector<HTMLButtonElement>('[data-overview-teaser="energy"]')!.click();
    expect(onSelectTab).toHaveBeenCalledWith("energy");

    const staticEnergyHost = mountTemplate(
      renderOverviewTeasers(
        makeTeasersCtx({
          compact: true,
          onOpenCompactEnergy: null,
          data: makeRunPayload({ harvest_readiness: null, phase_plan: null }),
        }),
      ),
    );
    expect(staticEnergyHost.querySelector('[data-overview-teaser="energy"]')?.tagName).toBe("DIV");
  });
});

describe("cards/run/render_lifecycle static type, RTL, and hygiene guarantees", () => {
  it("contains zero explicit any annotations, zero non-null assertions, zero unchecked i18n casts, and zero physical directional inline styles", () => {
    const src = readFileSync(
      resolve(import.meta.dirname, "../src/cards/run/render_lifecycle.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/\bas\s+any\b|:\s*any\b/);
    expect(src).not.toMatch(/[a-zA-Z0-9_\])]!(?!=)/);
    expect(src).not.toContain("as RunCardI18nKey");
    expect(src).not.toMatch(
      /style="[^"]*(?:margin-left|margin-right|padding-left|padding-right|\bleft\s*:|\bright\s*:)/,
    );
  });
});
