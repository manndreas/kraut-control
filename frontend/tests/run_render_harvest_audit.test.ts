import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { html, nothing, render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import type { RunTranslate } from "../src/cards/run/render_energy.ts";
import {
  type RenderHarvestReadinessContext,
  renderHarvestReadinessBlock,
  resolveDryingReadinessPresentation,
  type TrichomeDraft,
} from "../src/cards/run/render_harvest.ts";
import { tCard } from "../src/cards/shared.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../src/generated/i18n/run_card.ts";
import type {
  DryingReadinessStatus,
  HarvestReferenceBasis,
  HarvestSlotPreference,
  HarvestWindowStatus,
  RunHarvestReadinessPayload,
  RunLatestTrichomeReading,
  TrichomeStage,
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
  overrides?: Partial<Record<RunCardI18nKey, string | undefined>>,
): RunTranslate {
  return (key, params) => {
    if (overrides && Object.hasOwn(overrides, key)) {
      return overrides[key] as string;
    }
    return tCard(RUN_CARD_I18N, lang, key, params);
  };
}

function makeHarvestReadiness(
  overrides: Partial<RunHarvestReadinessPayload> = {},
): RunHarvestReadinessPayload {
  return {
    reference_basis: "flower_day",
    current_day: 61,
    window_start_day: 58,
    window_end_day: 68,
    expected_harvest_day: 63,
    window_status: "in_window",
    progress_pct: 96.8,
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
    drying_room_rh_pct: 57.0,
    harvest_slot_entity_id: "binary_sensor.tent_1_harvest_slot_open",
    ...overrides,
  };
}

interface RenderHarnessOptions {
  hr?: Partial<RunHarvestReadinessPayload>;
  lang?: string;
  t?: RunTranslate;
  hasTargetEntity?: boolean;
  editingHarvestTarget?: boolean;
  harvestTargetDraft?: string;
  savingHarvest?: boolean;
  loggingTrichomes?: boolean;
  trichomeDraft?: Partial<TrichomeDraft>;
  savingTrichomes?: boolean;
  canFinishDrying?: boolean;
  isConfirmingFinishDrying?: boolean;
  busy?: boolean;
  finishConfirmBarTpl?: TemplateResult | typeof nothing;
  lifecycleErrorTpl?: TemplateResult | typeof nothing;
  actionErrorTpl?: TemplateResult | typeof nothing;
  host?: HTMLDivElement;
}

function renderHarness(opts: RenderHarnessOptions = {}) {
  const lang = opts.lang ?? "en";
  const hr = makeHarvestReadiness(opts.hr);
  const spies = {
    onToggleHarvestTarget: vi.fn(),
    onHarvestTargetInput: vi.fn(),
    onSaveHarvestTarget: vi.fn(),
    onToggleTrichomeLogger: vi.fn(),
    onTrichomeFieldChange: vi.fn(),
    onSubmitTrichomeCheck: vi.fn(),
    onSetHarvestSlotPreference: vi.fn(),
    onToggleHarvestReady: vi.fn(),
    onRequestFinishDrying: vi.fn(),
  };

  const ctx: RenderHarvestReadinessContext = {
    hr,
    lang,
    hasTargetEntity: opts.hasTargetEntity ?? true,
    editingHarvestTarget: opts.editingHarvestTarget ?? false,
    harvestTargetDraft: Object.hasOwn(opts, "harvestTargetDraft")
      ? (opts.harvestTargetDraft as string)
      : "63",
    savingHarvest: opts.savingHarvest ?? false,
    loggingTrichomes: opts.loggingTrichomes ?? false,
    trichomeDraft: {
      clear: "10",
      cloudy: "75",
      amber: "15",
      note: "",
      ...opts.trichomeDraft,
    },
    savingTrichomes: opts.savingTrichomes ?? false,
    t: opts.t ?? makeTranslator(lang),
    ...spies,
    canFinishDrying: opts.canFinishDrying ?? true,
    isConfirmingFinishDrying: opts.isConfirmingFinishDrying ?? false,
    busy: opts.busy ?? false,
    finishConfirmBarTpl: opts.finishConfirmBarTpl ?? nothing,
    lifecycleErrorTpl: opts.lifecycleErrorTpl ?? nothing,
    actionErrorTpl: opts.actionErrorTpl ?? nothing,
  };

  const host = opts.host ?? document.createElement("div");
  render(renderHarvestReadinessBlock(ctx), host);
  return { host, ctx, spies };
}

function assertHtmlAndAriaInvariants(host: HTMLElement): void {
  for (const button of host.querySelectorAll("button")) {
    expect(button.getAttribute("type")).toMatch(/^(?:button|submit)$/);
    expect(button.querySelector("div")).toBeNull();
    expect(button.querySelector("kc-tooltip")).toBeNull();
  }

  for (const icon of host.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }

  for (const el of host.querySelectorAll("[aria-label]")) {
    expect(el.getAttribute("aria-label")?.trim().length).toBeGreaterThan(0);
  }

  for (const el of host.querySelectorAll("[aria-controls]")) {
    const id = el.getAttribute("aria-controls") ?? "";
    expect(id.length).toBeGreaterThan(0);
    expect(host.querySelector(`#${id}`)).not.toBeNull();
  }

  for (const el of host.querySelectorAll("[aria-describedby]")) {
    const id = el.getAttribute("aria-describedby") ?? "";
    expect(id.length).toBeGreaterThan(0);
    expect(host.querySelector(`#${id}`)).not.toBeNull();
  }
}

describe("cards/run/render_harvest resolveDryingReadinessPresentation and enum safety", () => {
  it("maps every DryingReadinessStatus variant including unavailable warning parity", () => {
    expect(resolveDryingReadinessPresentation("ready")).toEqual({
      status: "ready",
      itemClass: "is-done",
      icon: "mdi:check-circle",
    });

    const warnStatuses: readonly DryingReadinessStatus[] = [
      "warm",
      "humid",
      "dry",
      "cold",
      "unavailable",
    ];
    for (const status of warnStatuses) {
      const pres = resolveDryingReadinessPresentation(status);
      expect(pres).toEqual({
        status,
        itemClass: "is-warn",
        icon: "mdi:alert-circle-outline",
      });
      expect(Object.isFrozen(pres)).toBe(true);
    }

    expect(resolveDryingReadinessPresentation("no_lung_room")).toEqual({
      status: "no_lung_room",
      itemClass: "",
      icon: "mdi:information-outline",
    });
  });

  it("blocks prototype keys, unknown strings, and non-string inputs on drying, window, and basis enums", () => {
    for (const protoKey of OBJECT_PROTOTYPE_KEYS) {
      expect(resolveDryingReadinessPresentation(protoKey)).toEqual({
        status: "no_lung_room",
        itemClass: "",
        icon: "mdi:information-outline",
      });

      const { host } = renderHarness({
        hr: {
          window_status: protoKey as HarvestWindowStatus,
          drying_readiness_status: protoKey as DryingReadinessStatus,
          reference_basis: protoKey as HarvestReferenceBasis,
          harvest_slot_preference: protoKey as HarvestSlotPreference,
          trichome_stage: protoKey as TrichomeStage,
          estimated_days_to_target: null,
        },
      });
      assertHtmlAndAriaInvariants(host);
      expect(
        host
          .querySelector("[data-harvest-window-status]")
          ?.getAttribute("data-harvest-window-status"),
      ).toBe("early");
      expect(host.querySelector(".run-harvest-chip")?.classList.contains("is-muted")).toBe(true);
      expect(
        host.querySelector("[data-drying-readiness]")?.getAttribute("data-drying-readiness"),
      ).toBe("no_lung_room");
      expect(
        host.querySelector('[data-harvest-slot-pref="any_time"]')?.getAttribute("aria-pressed"),
      ).toBe("true");
      expect(
        host
          .querySelector('[data-harvest-slot-pref="end_of_dark_period"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("false");
      expect(host.querySelector('[data-trichome-trend="true"]')?.textContent?.trim()).toBe(
        RUN_CARD_I18N.en.trichome_stage_none,
      );
      expect(host.querySelector(".run-harvest-day-lbl")?.textContent).toContain("Flower day");
    }

    const malformed: readonly unknown[] = [null, undefined, 0, true, {}, ["ready"], "READY"];
    for (const bad of malformed) {
      expect(resolveDryingReadinessPresentation(bad as string).status).toBe("no_lung_room");
      const { host } = renderHarness({
        hr: {
          window_status: bad as HarvestWindowStatus,
          drying_readiness_status: bad as DryingReadinessStatus,
        },
      });
      expect(
        host
          .querySelector("[data-harvest-window-status]")
          ?.getAttribute("data-harvest-window-status"),
      ).toBe("early");
      expect(
        host.querySelector("[data-drying-readiness]")?.getAttribute("data-drying-readiness"),
      ).toBe("no_lung_room");
    }
  });

  it("renders unavailable drying readiness with warning styling and alert icon in EN and DE", () => {
    for (const lang of ["en", "de"] as const) {
      const { host } = renderHarness({
        lang,
        hr: {
          drying_readiness_status: "unavailable",
          drying_room_temp_c: null,
          drying_room_rh_pct: null,
        },
      });
      assertHtmlAndAriaInvariants(host);
      const item = host.querySelector<HTMLLIElement>('[data-drying-readiness="unavailable"]')!;
      expect(item).not.toBeNull();
      expect(item.classList.contains("is-warn")).toBe(true);
      expect(item.classList.contains("is-done")).toBe(false);
      expect(item.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:alert-circle-outline");
      expect(item.textContent?.trim()).toBe(RUN_CARD_I18N[lang].harvest_check_drying_unavailable);
    }
  });
});

describe("cards/run/render_harvest numeric guards and clamping", () => {
  it("clamps progress_pct to [0, 100] and guards NaN, Infinity, negative, and -0 values", () => {
    for (const zeroLike of [
      0,
      -0,
      -15.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      undefined as unknown as number,
    ]) {
      const { host } = renderHarness({ hr: { progress_pct: zeroLike } });
      const track = host.querySelector<HTMLElement>('[role="progressbar"]')!;
      const fill = track.querySelector<HTMLElement>(".run-akf-fill")!;
      expect(track.getAttribute("aria-valuenow")).toBe("0");
      expect(fill.getAttribute("style")).toBe("width: 0.0%");
      expect(fill.classList.contains("has-wear")).toBe(false);
    }

    const over = renderHarness({ hr: { progress_pct: 142.8, window_status: "past_window" } }).host;
    const overTrack = over.querySelector<HTMLElement>('[role="progressbar"]')!;
    const overFill = overTrack.querySelector<HTMLElement>(".run-akf-fill")!;
    expect(overTrack.getAttribute("aria-valuenow")).toBe("100");
    expect(overFill.getAttribute("style")).toBe("width: 100.0%");
    expect(overFill.classList.contains("has-wear")).toBe(true);
    expect(overFill.classList.contains("is-warn")).toBe(true);
  });

  it("guards day ratios, total_day basis, and expected_harvest_day against non-finite, negative, and zero values", () => {
    const totalDayDe = renderHarness({
      lang: "de",
      hr: {
        reference_basis: "total_day",
        current_day: 1200,
        window_start_day: 1050,
        window_end_day: 1250,
        expected_harvest_day: 1210,
      },
    }).host;
    expect(totalDayDe.querySelector(".run-harvest-day-lbl")?.textContent).toBe(
      "Durchgangstag 1.200 · Fenster 1.050–1.250\u00a0T.",
    );
    expect(totalDayDe.querySelector('[data-harvest-target-toggle="true"]')?.textContent).toContain(
      "Zieltag 1.210",
    );

    const zeroDay = renderHarness({
      hr: { current_day: -0, window_start_day: 58, window_end_day: 68 },
    }).host;
    expect(zeroDay.querySelector(".run-harvest-day-lbl")?.textContent).toBe(
      "Flower day 0 · window 58–68 d",
    );

    for (const badDay of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      undefined as unknown as number,
    ]) {
      const { host } = renderHarness({
        hr: {
          current_day: badDay,
          window_start_day: badDay,
          window_end_day: badDay,
          expected_harvest_day: badDay,
        },
        editingHarvestTarget: true,
      });
      const lbl = host.querySelector(".run-harvest-day-lbl")?.textContent ?? "";
      expect(lbl).toBe("Flower day — · window —–— d");
      expect(lbl).not.toMatch(/NaN|Infinity|-5/);
      expect(
        host
          .querySelector('[data-harvest-target-toggle="true"]')
          ?.hasAttribute("data-expected-harvest-day"),
      ).toBe(false);
      expect(host.querySelector('[data-harvest-target-clear="true"]')).toBeNull();
    }

    // 0 / -0 / < 0.5 expected_harvest_day and window bounds are treated as unset
    const unsetZero = renderHarness({
      hasTargetEntity: false,
      hr: {
        window_start_day: 0,
        window_end_day: 0.4,
        expected_harvest_day: 0,
      },
    }).host;
    expect(unsetZero.querySelector(".run-harvest-day-lbl")?.textContent).toBe(
      "Flower day 61 · window —–— d",
    );
    expect(unsetZero.querySelector(".run-harvest-target-chip")).toBeNull();
  });

  it("clamps latest trichome channels, guards run_day and malformed readings, and normalizes days-to-target", () => {
    // Clamped out-of-range channels + non-finite run_day
    const clamped = renderHarness({
      hr: {
        latest_trichomes: {
          clear_pct: -5,
          cloudy_pct: 120,
          amber_pct: Number.NaN,
          timestamp_utc: "2026-06-15T10:00:00Z",
          run_day: Number.NaN,
        },
        estimated_days_to_target: 0.2,
      },
    }).host;
    assertHtmlAndAriaInvariants(clamped);
    const meta = clamped.querySelector(".run-trichome-meta")?.textContent ?? "";
    expect(meta).toContain("0% clear · 100% cloudy · 0% amber (Day —)");
    expect(meta).toContain("Est. 1 d to peak");
    expect(meta).not.toMatch(/NaN|Infinity|-5|-0/);

    // -0 days to target reports ready; large positive days locale-group in DE
    const negZeroEst = renderHarness({ hr: { estimated_days_to_target: -0 } }).host;
    expect(negZeroEst.querySelector('[data-trichome-trend="true"]')?.textContent?.trim()).toBe(
      RUN_CARD_I18N.en.trichome_trend_ready,
    );

    const largeEstDe = renderHarness({
      lang: "de",
      hr: { estimated_days_to_target: 1200 },
    }).host;
    expect(largeEstDe.querySelector('[data-trichome-trend="true"]')?.textContent?.trim()).toBe(
      "Trend: ca. 1.200 T. bis Vollreife",
    );

    // Invalid / negative estimated_days_to_target falls back cleanly to trichome stage
    for (const badEst of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -2]) {
      const { host } = renderHarness({
        hr: { estimated_days_to_target: badEst, trichome_stage: "approaching" },
      });
      expect(host.querySelector('[data-trichome-trend="true"]')?.textContent?.trim()).toBe(
        RUN_CARD_I18N.en.trichome_stage_approaching,
      );
    }

    // All-invalid or non-object latest_trichomes falls back to trichome_none
    const badReadings: readonly unknown[] = [
      null,
      undefined,
      "invalid",
      {
        clear_pct: Number.NaN,
        cloudy_pct: Number.POSITIVE_INFINITY,
        amber_pct: -10,
        timestamp_utc: "",
        run_day: 50,
      },
      { clear_pct: 0, cloudy_pct: -0, amber_pct: 0, timestamp_utc: "", run_day: 50 },
    ];
    for (const badReading of badReadings) {
      const { host } = renderHarness({
        hr: { latest_trichomes: badReading as RunLatestTrichomeReading },
      });
      expect(host.querySelector(".run-trichome-bar")).toBeNull();
      expect(host.querySelector(".run-harvest-muted")?.textContent?.trim()).toBe(
        RUN_CARD_I18N.en.trichome_none,
      );
    }
  });

  it("guards trichome_count checklist states and clamps drying room RH while keeping negative temp valid", () => {
    for (const zeroCount of [0, -0, -3, 0.4, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { host } = renderHarness({ hr: { trichome_count: zeroCount } });
      const firstItem = host.querySelectorAll(".run-harvest-check-item")[0];
      expect(firstItem.classList.contains("is-done")).toBe(false);
      expect(firstItem.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:circle-outline");
      expect(firstItem.textContent?.trim()).toBe(RUN_CARD_I18N.en.harvest_check_trichomes_todo);
    }

    const single = renderHarness({ hr: { trichome_count: 1 } }).host;
    const singleItem = single.querySelectorAll(".run-harvest-check-item")[0];
    expect(singleItem.classList.contains("is-done")).toBe(true);
    expect(singleItem.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:check-circle");
    expect(singleItem.textContent?.trim()).toBe(RUN_CARD_I18N.en.harvest_check_trichomes_done_one);

    const manyDe = renderHarness({ lang: "de", hr: { trichome_count: 1200 } }).host;
    expect(manyDe.querySelectorAll(".run-harvest-check-item")[0].textContent?.trim()).toBe(
      "Trichome geprüft (1.200 Checks)",
    );

    // Drying room clamps finite RH to [0, 100], allows negative temp, normalizes -0, and omits NaN
    const coldClamped = renderHarness({
      hr: {
        drying_readiness_status: "cold",
        drying_room_temp_c: -1.5,
        drying_room_rh_pct: 145,
      },
    }).host;
    expect(coldClamped.querySelector('[data-drying-readiness="cold"]')?.textContent?.trim()).toBe(
      "Lung Room cool for 60/60 (−1.5 °C · 100%)",
    );

    const lowRhNegZeroTemp = renderHarness({
      hr: {
        drying_readiness_status: "dry",
        drying_room_temp_c: -0,
        drying_room_rh_pct: -12,
      },
    }).host;
    expect(
      lowRhNegZeroTemp.querySelector('[data-drying-readiness="dry"]')?.textContent?.trim(),
    ).toBe("Lung Room dry for 60/60 (0.0 °C · 0%)");

    const missingDetail = renderHarness({
      hr: {
        drying_readiness_status: "humid",
        drying_room_temp_c: Number.NaN,
        drying_room_rh_pct: Number.POSITIVE_INFINITY,
      },
    }).host;
    expect(
      missingDetail.querySelector('[data-drying-readiness="humid"]')?.textContent?.trim(),
    ).toBe("Lung Room humid for 60/60 (—)");
  });
});

describe("cards/run/render_harvest inline forms, WCAG 2.5.3 labels, busy locks, and read-only safety", () => {
  it("hides mutation controls and orphaned inline forms in read-only mode without setting aria-busy", () => {
    const { host } = renderHarness({
      hasTargetEntity: false,
      editingHarvestTarget: true,
      loggingTrichomes: true,
      savingHarvest: true,
      hr: { expected_harvest_day: 65 },
    });
    assertHtmlAndAriaInvariants(host);

    expect(host.querySelector('[data-harvest-target-toggle="true"]')).toBeNull();
    expect(host.querySelector('[data-harvest-target-editor="true"]')).toBeNull();
    expect(host.querySelector('[data-trichome-log-toggle="true"]')).toBeNull();
    expect(host.querySelector('[data-trichome-log-form="true"]')).toBeNull();
    expect(host.querySelector('[data-harvest-ready-toggle="true"]')).toBeNull();

    const readOnlyChip = host.querySelector(".run-harvest-target-chip");
    expect(readOnlyChip?.getAttribute("data-expected-harvest-day")).toBe("65");
    expect(readOnlyChip?.textContent?.trim()).toBe("Target day 65");

    const slotButtons = Array.from(
      host.querySelectorAll<HTMLButtonElement>("[data-harvest-slot-pref]"),
    );
    expect(slotButtons).toHaveLength(2);
    for (const btn of slotButtons) {
      expect(btn.disabled).toBe(true);
      expect(btn.hasAttribute("aria-busy")).toBe(false);
    }
  });

  it("disambiguates concurrent Close buttons per WCAG 2.5.3 and links disclosures with aria-controls", () => {
    for (const [lang, expectedTargetClose, expectedTriClose] of [
      ["en", "Close — Target day", "Close — Trichome check"],
      ["de", "Schließen – Zieltag", "Schließen – Trichom-Check"],
    ] as const) {
      const { host } = renderHarness({
        lang,
        editingHarvestTarget: true,
        loggingTrichomes: true,
      });
      assertHtmlAndAriaInvariants(host);

      const targetToggle = host.querySelector<HTMLButtonElement>(
        '[data-harvest-target-toggle="true"]',
      )!;
      const triToggle = host.querySelector<HTMLButtonElement>('[data-trichome-log-toggle="true"]')!;
      const targetVisible = targetToggle.textContent?.trim() ?? "";
      const triVisible = triToggle.textContent?.trim() ?? "";

      expect(targetToggle.getAttribute("aria-expanded")).toBe("true");
      expect(targetToggle.getAttribute("aria-controls")).toBe("run-harvest-target-editor");
      expect(targetToggle.getAttribute("aria-label")).toBe(expectedTargetClose);
      expect(expectedTargetClose.startsWith(targetVisible)).toBe(true);

      expect(triToggle.getAttribute("aria-expanded")).toBe("true");
      expect(triToggle.getAttribute("aria-controls")).toBe("run-trichome-log-form");
      expect(triToggle.getAttribute("aria-label")).toBe(expectedTriClose);
      expect(expectedTriClose.startsWith(triVisible)).toBe(true);
      expect(targetToggle.getAttribute("aria-label")).not.toBe(
        triToggle.getAttribute("aria-label"),
      );
    }

    // Closed toggles omit aria-controls and redundant aria-label
    const closed = renderHarness({
      editingHarvestTarget: false,
      loggingTrichomes: false,
      hr: { expected_harvest_day: null },
    }).host;
    const closedTarget = closed.querySelector<HTMLButtonElement>(
      '[data-harvest-target-toggle="true"]',
    )!;
    const closedTri = closed.querySelector<HTMLButtonElement>('[data-trichome-log-toggle="true"]')!;
    expect(closedTarget.getAttribute("aria-expanded")).toBe("false");
    expect(closedTarget.hasAttribute("aria-controls")).toBe(false);
    expect(closedTarget.hasAttribute("aria-label")).toBe(false);
    expect(closedTarget.textContent?.trim()).toBe(RUN_CARD_I18N.en.harvest_edit_target_btn);
    expect(closedTri.getAttribute("aria-expanded")).toBe("false");
    expect(closedTri.hasAttribute("aria-controls")).toBe(false);
    expect(closedTri.hasAttribute("aria-label")).toBe(false);
  });

  it("validates harvest target form ARIA, persistent role=alert, submit gating, busy locks, and callbacks", () => {
    // Valid draft
    const valid = renderHarness({
      editingHarvestTarget: true,
      harvestTargetDraft: "66",
    });
    assertHtmlAndAriaInvariants(valid.host);
    const form = valid.host.querySelector<HTMLFormElement>("#run-harvest-target-editor")!;
    expect(form.hasAttribute("novalidate")).toBe(true);
    expect(form.getAttribute("aria-labelledby")).toBe("run-harvest-target-label");

    const input = valid.host.querySelector<HTMLInputElement>("#run-harvest-target-input")!;
    expect(input.getAttribute("name")).toBe("expected_harvest_day");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(input.hasAttribute("aria-describedby")).toBe(false);

    const errSpan = valid.host.querySelector<HTMLElement>("#run-harvest-target-err")!;
    expect(errSpan.getAttribute("role")).toBe("alert");
    expect(errSpan.getAttribute("aria-atomic")).toBe("true");
    expect(errSpan.classList.contains("is-empty")).toBe(true);
    expect(errSpan.hasAttribute("data-harvest-target-err")).toBe(false);

    input.value = "70";
    input.dispatchEvent(new Event("input"));
    expect(valid.spies.onHarvestTargetInput).toHaveBeenCalledWith("70");

    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(valid.spies.onSaveHarvestTarget).toHaveBeenCalledWith(false);

    valid.host.querySelector<HTMLButtonElement>('[data-harvest-target-clear="true"]')!.click();
    expect(valid.spies.onSaveHarvestTarget).toHaveBeenCalledWith(true);

    // Invalid draft blocks submit and sets aria-invalid + aria-describedby
    const invalid = renderHarness({
      editingHarvestTarget: true,
      harvestTargetDraft: "15",
    });
    assertHtmlAndAriaInvariants(invalid.host);
    const invInput = invalid.host.querySelector<HTMLInputElement>("#run-harvest-target-input")!;
    const invErr = invalid.host.querySelector<HTMLElement>("#run-harvest-target-err")!;
    expect(invInput.getAttribute("aria-invalid")).toBe("true");
    expect(invInput.getAttribute("aria-describedby")).toBe("run-harvest-target-err");
    expect(invErr.classList.contains("is-empty")).toBe(false);
    expect(invErr.getAttribute("data-harvest-target-err")).toBe("true");
    expect(invErr.textContent?.trim()).toBe(RUN_CARD_I18N.en.harvest_target_range_error);

    invalid.host
      .querySelector<HTMLFormElement>("#run-harvest-target-editor")!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    expect(invalid.spies.onSaveHarvestTarget).not.toHaveBeenCalled();

    // Non-string draft defaults cleanly to empty (no error shown, submit blocked)
    const nonStr = renderHarness({
      editingHarvestTarget: true,
      harvestTargetDraft: undefined as unknown as string,
    });
    expect(nonStr.host.querySelector<HTMLInputElement>("#run-harvest-target-input")?.value).toBe(
      "",
    );
    expect(nonStr.host.querySelector('[data-harvest-target-err="true"]')).toBeNull();

    // Busy lock disables input/save/clear, sets aria-busy="true", and blocks submit
    const saving = renderHarness({
      editingHarvestTarget: true,
      harvestTargetDraft: "66",
      savingHarvest: true,
    });
    expect(saving.host.querySelector<HTMLInputElement>("#run-harvest-target-input")?.disabled).toBe(
      true,
    );
    const saveBtn = saving.host.querySelector<HTMLButtonElement>(
      '[data-harvest-target-save="true"]',
    )!;
    const clearBtn = saving.host.querySelector<HTMLButtonElement>(
      '[data-harvest-target-clear="true"]',
    )!;
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.getAttribute("aria-busy")).toBe("true");
    expect(clearBtn.disabled).toBe(true);
    expect(clearBtn.getAttribute("aria-busy")).toBe("true");
    saving.host
      .querySelector<HTMLFormElement>("#run-harvest-target-editor")!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    expect(saving.spies.onSaveHarvestTarget).not.toHaveBeenCalled();
  });

  it("validates trichome logger form ARIA, field callbacks, submit gating, and busy locks", () => {
    const valid = renderHarness({
      loggingTrichomes: true,
      trichomeDraft: { clear: "10", cloudy: "75", amber: "15", note: "Upper colas" },
    });
    assertHtmlAndAriaInvariants(valid.host);
    const form = valid.host.querySelector<HTMLFormElement>("#run-trichome-log-form")!;
    expect(form.hasAttribute("novalidate")).toBe(true);
    expect(form.getAttribute("aria-labelledby")).toBe("run-trichome-heading");

    for (const [field, nextVal] of [
      ["clear", "20"],
      ["cloudy", "60"],
      ["amber", "20"],
    ] as const) {
      const inp = valid.host.querySelector<HTMLInputElement>(`[data-trichome-input="${field}"]`)!;
      expect(inp.getAttribute("inputmode")).toBe("numeric");
      expect(inp.getAttribute("autocomplete")).toBe("off");
      expect(inp.getAttribute("aria-invalid")).toBe("false");
      expect(inp.hasAttribute("aria-describedby")).toBe(false);
      inp.value = nextVal;
      inp.dispatchEvent(new Event("input"));
      expect(valid.spies.onTrichomeFieldChange).toHaveBeenCalledWith(field, nextVal);
    }

    const noteIn = valid.host.querySelector<HTMLInputElement>("#run-tri-note")!;
    expect(noteIn.getAttribute("name")).toBe("trichome_note");
    expect(noteIn.getAttribute("autocomplete")).toBe("off");
    noteIn.value = "Mostly cloudy";
    noteIn.dispatchEvent(new Event("input"));
    expect(valid.spies.onTrichomeFieldChange).toHaveBeenCalledWith("note", "Mostly cloudy");

    const sumErr = valid.host.querySelector<HTMLElement>("#run-trichome-sum-err")!;
    expect(sumErr.getAttribute("role")).toBe("alert");
    expect(sumErr.getAttribute("aria-atomic")).toBe("true");
    expect(sumErr.classList.contains("is-empty")).toBe(true);

    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(valid.spies.onSubmitTrichomeCheck).toHaveBeenCalledTimes(1);

    // Invalid split blocks submit and exposes error alert across all 3 numeric fields
    const invalid = renderHarness({
      loggingTrichomes: true,
      trichomeDraft: {
        clear: undefined as unknown as string,
        cloudy: "70",
        amber: "15",
        note: undefined as unknown as string,
      },
    });
    assertHtmlAndAriaInvariants(invalid.host);
    for (const field of ["clear", "cloudy", "amber"] as const) {
      const inp = invalid.host.querySelector<HTMLInputElement>(`[data-trichome-input="${field}"]`)!;
      expect(inp.getAttribute("aria-invalid")).toBe("true");
      expect(inp.getAttribute("aria-describedby")).toBe("run-trichome-sum-err");
    }
    expect(invalid.host.querySelector("#run-trichome-sum-err")?.textContent?.trim()).toBe(
      "Percentages must sum to 100% (currently 85%).",
    );
    invalid.host
      .querySelector<HTMLFormElement>("#run-trichome-log-form")!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    expect(invalid.spies.onSubmitTrichomeCheck).not.toHaveBeenCalled();

    // Busy lock disables all inputs + submit, sets aria-busy="true", and shows Saving label
    const saving = renderHarness({
      loggingTrichomes: true,
      savingTrichomes: true,
    });
    for (const inp of saving.host.querySelectorAll<HTMLInputElement>(
      "#run-trichome-log-form input",
    )) {
      expect(inp.disabled).toBe(true);
    }
    const saveBtn = saving.host.querySelector<HTMLButtonElement>('[data-trichome-save="true"]')!;
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.getAttribute("aria-busy")).toBe("true");
    expect(saveBtn.textContent?.trim()).toBe(RUN_CARD_I18N.en.phase_plan_saving);
    saving.host
      .querySelector<HTMLFormElement>("#run-trichome-log-form")!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    expect(saving.spies.onSubmitTrichomeCheck).not.toHaveBeenCalled();
  });
});

describe("cards/run/render_harvest slot controls, RTL roving focus, live checkbox, and finish confirm ARIA", () => {
  it("supports LTR and RTL roving arrow navigation on the harvest-slot group without auto-mutating", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      const { spies } = renderHarness({ host });
      const group = host.querySelector<HTMLElement>(".run-harvest-slot-seg")!;
      const anyBtn = host.querySelector<HTMLButtonElement>('[data-harvest-slot-pref="any_time"]')!;
      const darkBtn = host.querySelector<HTMLButtonElement>(
        '[data-harvest-slot-pref="end_of_dark_period"]',
      )!;

      // LTR: ArrowRight moves from any_time -> end_of_dark_period; Home/End jump cleanly
      anyBtn.focus();
      anyBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      expect(document.activeElement).toBe(darkBtn);
      darkBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
      expect(document.activeElement).toBe(anyBtn);
      anyBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
      expect(document.activeElement).toBe(darkBtn);

      // RTL: ArrowLeft advances forward (any_time -> end_of_dark_period), ArrowRight moves backward
      host.setAttribute("dir", "rtl");
      anyBtn.focus();
      anyBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      expect(document.activeElement).toBe(darkBtn);
      darkBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      expect(document.activeElement).toBe(anyBtn);

      // Keydown directly on group container or non-Element Text node is safely ignored
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      const textNode = Array.from(anyBtn.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
      expect(textNode).toBeDefined();
      textNode?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));

      // Arrow focus never auto-submits preference changes; explicit click does
      expect(spies.onSetHarvestSlotPreference).not.toHaveBeenCalled();
      anyBtn.click();
      darkBtn.click();
      expect(spies.onSetHarvestSlotPreference).toHaveBeenNthCalledWith(1, "any_time");
      expect(spies.onSetHarvestSlotPreference).toHaveBeenNthCalledWith(2, "end_of_dark_period");

      // Disabled group (savingHarvest) ignores arrow navigation and reports aria-busy="true"
      renderHarness({ host, savingHarvest: true });
      const busyAny = host.querySelector<HTMLButtonElement>('[data-harvest-slot-pref="any_time"]')!;
      expect(busyAny.getAttribute("aria-busy")).toBe("true");
      busyAny.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    } finally {
      host.remove();
    }
  });

  it("formats valid open/upcoming slot windows safely and omits malformed or inverted windows", () => {
    const upcoming = renderHarness({
      hr: {
        harvest_slot_preference: "end_of_dark_period",
        slot_available: true,
        slot_open_now: false,
        slot_start_utc: "2026-06-16T04:00:00Z",
        slot_end_utc: "2026-06-16T06:00:00Z",
      },
    }).host;
    const upHint = upcoming.querySelector<HTMLElement>('[data-harvest-slot-hint="upcoming"]')!;
    expect(upHint).not.toBeNull();
    expect(upHint.classList.contains("is-open")).toBe(false);
    expect(upHint.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:clock-outline");
    expect(upHint.textContent).toContain("Next advisory slot:");

    const invalidSlotCases: Array<Partial<RunHarvestReadinessPayload>> = [
      { slot_start_utc: "not-a-date", slot_end_utc: "2026-06-16T06:00:00Z" },
      { slot_start_utc: "2026-06-16T06:00:00Z", slot_end_utc: "2026-06-16T04:00:00Z" },
      { slot_start_utc: "2026-06-16T06:00:00Z", slot_end_utc: "2026-06-16T06:00:00Z" },
      { slot_start_utc: null, slot_end_utc: null },
      { slot_available: false },
      { harvest_slot_preference: "any_time" },
    ];
    for (const overrides of invalidSlotCases) {
      const { host } = renderHarness({ hr: overrides });
      expect(host.querySelector("[data-harvest-slot-hint]")).toBeNull();
    }
  });

  it("associates ready checkbox via explicit for/id and snaps checked state back with live() on failed toggle", () => {
    const host = document.createElement("div");
    const first = renderHarness({
      host,
      hr: { harvest_ready_marked: true },
    });
    assertHtmlAndAriaInvariants(host);

    const lbl = host.querySelector<HTMLLabelElement>('label[for="run-harvest-ready-toggle"]')!;
    const checkbox = host.querySelector<HTMLInputElement>("#run-harvest-ready-toggle")!;
    expect(lbl).not.toBeNull();
    expect(checkbox.getAttribute("name")).toBe("harvest_ready_marked");
    expect(checkbox.checked).toBe(true);
    expect(checkbox.hasAttribute("aria-busy")).toBe(false);

    // Simulate user unchecking -> callback fires -> backend rejects -> re-render with unchanged true snaps DOM back
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event("change"));
    expect(first.spies.onToggleHarvestReady).toHaveBeenCalledWith(false);

    renderHarness({
      host,
      hr: { harvest_ready_marked: true },
      savingHarvest: true,
    });
    expect(checkbox.checked).toBe(true);
    expect(checkbox.disabled).toBe(true);
    expect(checkbox.getAttribute("aria-busy")).toBe("true");
  });

  it("wires finish-drying confirm-bar aria-controls, aria-busy, error slots, and checklist role=list cleanly", () => {
    // Hidden when canFinishDrying is false
    const hidden = renderHarness({ canFinishDrying: false }).host;
    expect(hidden.querySelector('[data-harvest-finish-block="true"]')).toBeNull();
    expect(hidden.querySelector("ul.run-harvest-checklist")?.getAttribute("role")).toBe("list");

    // Idle finish button
    const idle = renderHarness({ canFinishDrying: true, isConfirmingFinishDrying: false });
    assertHtmlAndAriaInvariants(idle.host);
    const idleBtn = idle.host.querySelector<HTMLButtonElement>('[data-harvest-finish-btn="true"]')!;
    expect(idleBtn.getAttribute("aria-expanded")).toBe("false");
    expect(idleBtn.hasAttribute("aria-controls")).toBe(false);
    expect(idleBtn.hasAttribute("aria-busy")).toBe(false);
    idleBtn.click();
    expect(idle.spies.onRequestFinishDrying).toHaveBeenCalledTimes(1);

    // Busy from an unrelated action disables button without setting aria-busy
    const busyUnrelated = renderHarness({
      canFinishDrying: true,
      isConfirmingFinishDrying: false,
      busy: true,
    }).host;
    const busyUnrelatedBtn = busyUnrelated.querySelector<HTMLButtonElement>(
      '[data-harvest-finish-btn="true"]',
    )!;
    expect(busyUnrelatedBtn.disabled).toBe(true);
    expect(busyUnrelatedBtn.hasAttribute("aria-busy")).toBe(false);

    // Confirming with rendered confirm bar sets aria-controls and aria-busy when busy
    const confirming = renderHarness({
      canFinishDrying: true,
      isConfirmingFinishDrying: true,
      busy: true,
      finishConfirmBarTpl: html`<div role="alertdialog" data-confirm-action="finish_drying">Confirm</div>`,
      lifecycleErrorTpl: html`<div data-lifecycle-err="true">Lifecycle error</div>`,
      actionErrorTpl: html`<div data-harvest-err="true">Harvest error</div>`,
    }).host;
    assertHtmlAndAriaInvariants(confirming);
    const confirmBtn = confirming.querySelector<HTMLButtonElement>(
      '[data-harvest-finish-btn="true"]',
    )!;
    expect(confirmBtn.classList.contains("is-confirming")).toBe(true);
    expect(confirmBtn.getAttribute("aria-expanded")).toBe("true");
    expect(confirmBtn.getAttribute("aria-controls")).toBe("run-harvest-finish-confirm");
    expect(confirmBtn.getAttribute("aria-busy")).toBe("true");
    expect(
      confirming.querySelector('#run-harvest-finish-confirm [data-confirm-action="finish_drying"]'),
    ).not.toBeNull();
    expect(confirming.querySelector('[data-lifecycle-err="true"]')).not.toBeNull();
    expect(confirming.querySelector('[data-harvest-err="true"]')).not.toBeNull();

    // Confirming when confirmBarTpl is nothing omits aria-controls (no dangling IDREF)
    const confirmingEmpty = renderHarness({
      canFinishDrying: true,
      isConfirmingFinishDrying: true,
      finishConfirmBarTpl: nothing,
    }).host;
    assertHtmlAndAriaInvariants(confirmingEmpty);
    expect(
      confirmingEmpty
        .querySelector('[data-harvest-finish-btn="true"]')
        ?.hasAttribute("aria-controls"),
    ).toBe(false);
  });

  it("never emits empty aria-label attributes even when translated strings are blank or non-string", () => {
    const blankT = makeTranslator("en", {
      harvest_flower_day_ratio: "",
      harvest_target_close_btn: "   ",
      harvest_edit_target_btn: "",
      trichome_log_close: "Close",
      trichome_heading: "  ",
      harvest_checklist_heading: undefined,
      harvest_slot_heading: "   ",
    });

    const { host } = renderHarness({
      t: blankT,
      editingHarvestTarget: true,
      loggingTrichomes: true,
    });
    assertHtmlAndAriaInvariants(host);
    expect(host.querySelector('[role="progressbar"]')?.hasAttribute("aria-label")).toBe(false);
    expect(host.querySelector("ul.run-harvest-checklist")?.hasAttribute("aria-label")).toBe(false);
    expect(host.querySelector(".run-harvest-slot-seg")?.hasAttribute("aria-label")).toBe(false);
    expect(
      host.querySelector('[data-harvest-target-toggle="true"]')?.hasAttribute("aria-label"),
    ).toBe(false);
    expect(
      host.querySelector('[data-trichome-log-toggle="true"]')?.hasAttribute("aria-label"),
    ).toBe(false);
  });
});

describe("cards/run/render_harvest static type and hygiene guarantees", () => {
  it("contains zero explicit any annotations, zero non-null assertions, and zero physical inline directions", () => {
    const src = readFileSync(
      resolve(import.meta.dirname, "../src/cards/run/render_harvest.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/\bas\s+any\b|:\s*any\b/);
    // Reject TypeScript postfix non-null assertions (`foo!.bar`, `foo!()`, `foo![0]`).
    expect(src).not.toMatch(/[a-zA-Z0-9_)\]]!\s*(?:\.|\[|\(|,|;|\)|$)/m);
    expect(src).not.toMatch(/style="[^"]*(?:left|right)\s*:/i);
  });
});
