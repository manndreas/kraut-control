import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { html, nothing, render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  clampCarbonFilterBarPercent,
  type RenderCarbonFilterContext,
  type RenderCompactCarbonFilterContext,
  renderCarbonFilterBlock,
  renderCompactCarbonFilterRow,
} from "../src/cards/run/render_carbon_filter.ts";
import type { RunTranslate } from "../src/cards/run/render_energy.ts";
import { tCard } from "../src/cards/shared.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../src/generated/i18n/run_card.ts";
import type {
  RunCarbonFilterPayload,
  RunCarbonFilterSeverity,
  RunCarbonFilterStatus,
} from "../src/types.ts";
import { makeRunCarbonFilter } from "./fixtures/payloads.ts";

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

interface RenderFullOptions {
  akf?: Partial<RunCarbonFilterPayload>;
  lang?: string;
  hasTargetEntity?: boolean;
  isConfirmingReset?: boolean;
  busy?: boolean;
  t?: RunTranslate;
  actionErrorTpl?: TemplateResult | typeof nothing;
  confirmBarTpl?: TemplateResult | typeof nothing;
}

function renderFull(opts: RenderFullOptions = {}): {
  host: HTMLDivElement;
  resetSpy: ReturnType<typeof vi.fn<() => void>>;
  openedEntities: Array<string | null | undefined>;
} {
  const lang = opts.lang ?? "en";
  const akf = makeRunCarbonFilter(opts.akf);
  const resetSpy = vi.fn<() => void>();
  const openedEntities: Array<string | null | undefined> = [];
  const ctx: RenderCarbonFilterContext = {
    akf,
    lang,
    hasTargetEntity: opts.hasTargetEntity ?? true,
    isConfirmingReset: opts.isConfirmingReset ?? false,
    busy: opts.busy ?? false,
    t: opts.t ?? makeTranslator(lang),
    onRequestReset: resetSpy,
    onOpenMoreInfo: (eid) => {
      openedEntities.push(eid);
    },
    actionErrorTpl: opts.actionErrorTpl ?? nothing,
    confirmBarTpl: opts.confirmBarTpl ?? nothing,
  };
  const host = document.createElement("div");
  render(renderCarbonFilterBlock(ctx), host);
  return { host, resetSpy, openedEntities };
}

interface RenderCompactOptions {
  akf?: Partial<RunCarbonFilterPayload>;
  lang?: string;
  t?: RunTranslate;
  onOpenNav?: (() => void) | null;
  navTooltip?: string | null;
}

function renderCompact(opts: RenderCompactOptions = {}): {
  host: HTMLDivElement;
  openedEntities: Array<string | null | undefined>;
} {
  const lang = opts.lang ?? "en";
  const akf = makeRunCarbonFilter(opts.akf);
  const openedEntities: Array<string | null | undefined> = [];
  const ctx: RenderCompactCarbonFilterContext = {
    akf,
    lang,
    t: opts.t ?? makeTranslator(lang),
    onOpenMoreInfo: (eid) => {
      openedEntities.push(eid);
    },
    onOpenNav: opts.onOpenNav,
    navTooltip: opts.navTooltip,
  };
  const host = document.createElement("div");
  render(renderCompactCarbonFilterRow(ctx), host);
  return { host, openedEntities };
}

function assertHtmlAndAriaInvariants(host: HTMLElement): void {
  for (const button of host.querySelectorAll("button")) {
    expect(button.getAttribute("type")).toBe("button");
    expect(button.querySelector("div")).toBeNull();
    expect(button.querySelector("kc-tooltip")).toBeNull();
    expect(button.querySelector('[role="progressbar"]')).toBeNull();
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

  for (const el of host.querySelectorAll("[class]")) {
    const cls = el.getAttribute("class") ?? "";
    expect(cls).toBe(cls.trim());
    expect(cls).not.toContain("  ");
  }
}

describe("cards/run/render_carbon_filter clampCarbonFilterBarPercent", () => {
  it("clamps finite wear percentages to [0, 100] and preserves positive fractional values", () => {
    expect(Object.is(clampCarbonFilterBarPercent(0), 0)).toBe(true);
    expect(clampCarbonFilterBarPercent(0.04)).toBe(0.04);
    expect(clampCarbonFilterBarPercent(15.5)).toBe(15.5);
    expect(clampCarbonFilterBarPercent(94.8)).toBe(94.8);
    expect(clampCarbonFilterBarPercent(100)).toBe(100);
    expect(clampCarbonFilterBarPercent(100.1)).toBe(100);
    expect(clampCarbonFilterBarPercent(112.4)).toBe(100);
    expect(clampCarbonFilterBarPercent(Number.MAX_SAFE_INTEGER)).toBe(100);
  });

  it("fails closed to +0 without -0 on negative, non-finite, and malformed inputs", () => {
    const invalidInputs: readonly unknown[] = [
      -0,
      -0.001,
      -42,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      undefined,
      "50",
      true,
      {},
      [50],
    ];
    for (const raw of invalidInputs) {
      const clamped = clampCarbonFilterBarPercent(raw as number);
      expect(Object.is(clamped, 0), `input=${String(raw)}`).toBe(true);
    }
  });
});

describe("cards/run/render_carbon_filter full block presentation, thresholds, and locales", () => {
  it("renders EN & DE DIN 5008 formatting, tooltip copy, WCAG 2.5.3 labels, and multiplier readout", () => {
    const en = renderFull({
      lang: "en",
      akf: {
        wear_hours: 1240,
        max_hours: 8000,
        wear_pct: 15.5,
        status: "ok",
        severity: "ok",
        current_multiplier: 1.64,
        canopy_rh_pct: 68.4,
      },
    });
    assertHtmlAndAriaInvariants(en.host);

    const tooltipEn = en.host.querySelector("kc-tooltip")!;
    expect(tooltipEn.getAttribute("label")).toBe(RUN_CARD_I18N.en.akf_tooltip_label);
    expect(tooltipEn.getAttribute("text")).toContain("8,000 h");

    const resetBtnEn = en.host.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="reset_akf"]',
    )!;
    expect(resetBtnEn.classList.contains("kc-btn-secondary")).toBe(true);
    expect(resetBtnEn.getAttribute("aria-label")).toBe("Replaced — Carbon filter");
    expect(resetBtnEn.getAttribute("aria-label")?.startsWith(RUN_CARD_I18N.en.akf_reset_btn)).toBe(
      true,
    );
    expect(resetBtnEn.getAttribute("aria-expanded")).toBe("false");
    expect(resetBtnEn.hasAttribute("aria-busy")).toBe(false);
    expect(resetBtnEn.disabled).toBe(false);
    resetBtnEn.click();
    expect(en.resetSpy).toHaveBeenCalledTimes(1);

    const hoursBtnEn = en.host.querySelector<HTMLButtonElement>(".run-akf-hours-btn")!;
    expect(hoursBtnEn.textContent?.trim()).toBe("1,240/8,000 h");
    expect(hoursBtnEn.getAttribute("aria-label")).toBe("1,240/8,000 h — Carbon filter");
    expect(hoursBtnEn.getAttribute("aria-label")?.startsWith("1,240/8,000 h")).toBe(true);
    expect(hoursBtnEn.getAttribute("title")).toBe(RUN_CARD_I18N.en.open_details);

    const statusEn = en.host.querySelector(".run-akf-status")!;
    expect(statusEn.textContent?.trim()).toBe("Good · 15%");
    expect(en.host.querySelector(".run-akf-mult")?.textContent?.trim()).toBe("1.6× wear at 68%");

    const de = renderFull({
      lang: "de",
      akf: {
        wear_hours: 1240,
        max_hours: 8000,
        wear_pct: 84.7,
        status: "warning",
        severity: "warning",
        current_multiplier: 1.64,
        canopy_rh_pct: 68.4,
      },
    });
    assertHtmlAndAriaInvariants(de.host);

    expect(de.host.querySelector("kc-tooltip")?.getAttribute("text")).toContain("8.000\u00a0Std.");
    expect(
      de.host.querySelector('[data-lifecycle-action="reset_akf"]')?.getAttribute("aria-label"),
    ).toBe("Gewechselt – Aktivkohlefilter (AKF)");
    expect(de.host.querySelector(".run-akf-hours-btn")?.getAttribute("aria-label")).toBe(
      "1.240/8.000\u00a0Std. – Aktivkohlefilter (AKF)",
    );
    expect(de.host.querySelector(".run-akf-status")?.textContent?.trim()).toBe(
      "Wechsel planen · 84\u00a0%",
    );
    expect(de.host.querySelector(".run-akf-mult")?.textContent?.trim()).toBe(
      "1,6× Verschleiß bei 68\u00a0%",
    );
  });

  it("keeps aria-valuenow aligned with floored thresholds and exposes >100% overflow via aria-valuetext", () => {
    const boundaries = [
      { wear_pct: 0.04, expectedNow: "0", expectedWidth: "width: 0.0%", hasWear: true },
      { wear_pct: 79.9, expectedNow: "79", expectedWidth: "width: 79.9%", hasWear: true },
      { wear_pct: 94.8, expectedNow: "94", expectedWidth: "width: 94.8%", hasWear: true },
      { wear_pct: 99.9, expectedNow: "99", expectedWidth: "width: 99.9%", hasWear: true },
      { wear_pct: 100.0, expectedNow: "100", expectedWidth: "width: 100.0%", hasWear: true },
    ] as const;

    for (const tc of boundaries) {
      const { host } = renderFull({ akf: { wear_pct: tc.wear_pct } });
      const track = host.querySelector<HTMLElement>('.run-akf-track[role="progressbar"]')!;
      const fill = host.querySelector<HTMLElement>(".run-akf-fill")!;
      expect(track.getAttribute("aria-valuemin")).toBe("0");
      expect(track.getAttribute("aria-valuemax")).toBe("100");
      expect(track.getAttribute("aria-valuenow")).toBe(tc.expectedNow);
      expect(track.hasAttribute("aria-valuetext")).toBe(false);
      expect(track.getAttribute("aria-label")).toContain(`(${tc.expectedNow}%)`);
      expect(fill.getAttribute("style")).toBe(tc.expectedWidth);
      expect(fill.classList.contains("has-wear")).toBe(tc.hasWear);
    }

    const overflowEn = renderFull({
      lang: "en",
      akf: { wear_hours: 8832, max_hours: 8000, wear_pct: 110.4, status: "replace" },
    }).host;
    const trackEn = overflowEn.querySelector<HTMLElement>('.run-akf-track[role="progressbar"]')!;
    expect(trackEn.getAttribute("aria-valuenow")).toBe("100");
    expect(trackEn.getAttribute("aria-valuetext")).toBe("110%");
    expect(overflowEn.querySelector(".run-akf-fill")?.getAttribute("style")).toBe("width: 100.0%");

    const overflowDe = renderFull({
      lang: "de",
      akf: { wear_hours: 8832, max_hours: 8000, wear_pct: 110.4, status: "replace" },
    }).host;
    const trackDe = overflowDe.querySelector<HTMLElement>('.run-akf-track[role="progressbar"]')!;
    expect(trackDe.getAttribute("aria-valuenow")).toBe("100");
    expect(trackDe.getAttribute("aria-valuetext")).toBe("110\u00a0%");
  });

  it("handles status/severity tones cleanly and blocks prototype-key leaks", () => {
    // 95–99% state: status="replace" with advisory severity="warning" -> amber bar + tonal reset button
    const replaceWarn = renderFull({
      akf: { status: "replace", severity: "warning", wear_pct: 96.2 },
    }).host;
    expect(replaceWarn.querySelector(".run-akf-fill.is-warn")).not.toBeNull();
    expect(replaceWarn.querySelector(".run-status-icon.is-warn")?.getAttribute("icon")).toBe(
      "mdi:alert-circle",
    );
    expect(
      replaceWarn
        .querySelector('[data-lifecycle-action="reset_akf"]')
        ?.classList.contains("kc-btn-tonal"),
    ).toBe(true);
    expect(replaceWarn.querySelector(".run-akf-status")?.textContent).toContain("Replace filter");

    // >=100% state: status="replace" with severity="error" -> error tone + tonal reset button
    const replaceErr = renderFull({
      akf: { status: "replace", severity: "error", wear_pct: 104 },
    }).host;
    expect(replaceErr.querySelector(".run-akf-fill.is-error")).not.toBeNull();
    expect(replaceErr.querySelector(".run-status-icon.is-error")?.getAttribute("icon")).toBe(
      "mdi:alert-octagon",
    );

    // Prototype keys & unknown strings fail closed to safe "ok" tone and secondary button
    for (const key of [...OBJECT_PROTOTYPE_KEYS, "", "   ", "REPLACE", "unknown"]) {
      const { host } = renderFull({
        akf: {
          status: key as RunCarbonFilterStatus,
          severity: key as RunCarbonFilterSeverity,
        },
      });
      assertHtmlAndAriaInvariants(host);
      expect(host.querySelector(".run-akf-fill.is-ok")).not.toBeNull();
      expect(host.querySelector(".run-status-icon.is-ok")?.getAttribute("icon")).toBe(
        "mdi:check-circle",
      );
      expect(host.querySelector(".run-akf-status")?.textContent).toContain("Good");
      expect(
        host
          .querySelector('[data-lifecycle-action="reset_akf"]')
          ?.classList.contains("kc-btn-secondary"),
      ).toBe(true);
    }
  });
});

describe("cards/run/render_carbon_filter finite, negative, and -0 payload guards", () => {
  it("guards non-finite, negative, and -0 wear_pct, wear_hours, and max_hours without enabling reset", () => {
    const badWearPct: readonly unknown[] = [
      0,
      -0,
      -15.4,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      undefined,
      "50",
    ];
    for (const wearPct of badWearPct) {
      const { host } = renderFull({ akf: { wear_pct: wearPct as number } });
      assertHtmlAndAriaInvariants(host);
      const track = host.querySelector<HTMLElement>('.run-akf-track[role="progressbar"]')!;
      const fill = host.querySelector<HTMLElement>(".run-akf-fill")!;
      expect(fill.getAttribute("style")).toBe("width: 0.0%");
      expect(fill.classList.contains("has-wear")).toBe(false);
      expect(track.getAttribute("aria-valuenow")).toBe("0");
      expect(track.hasAttribute("aria-valuetext")).toBe(false);
      expect(host.querySelector(".run-akf-status")?.textContent).toContain("0%");
      expect(host.textContent).not.toMatch(/NaN|Infinity|-0/);
    }

    // wear_hours = 0 or -0 formats as 0.0 and disables reset cleanly
    for (const zeroHours of [0, -0]) {
      const { host } = renderFull({ akf: { wear_hours: zeroHours } });
      expect(host.querySelector(".run-akf-hours-btn")?.textContent?.trim()).toBe("0.0/8,000 h");
      expect(host.textContent).not.toMatch(/[-−]0/);
      expect(
        host.querySelector<HTMLButtonElement>('[data-lifecycle-action="reset_akf"]')?.disabled,
      ).toBe(true);
    }

    // Negative or non-finite wear_hours render honest "—" and keep reset disabled
    for (const badHours of [
      -5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      undefined,
      "120",
    ]) {
      const { host } = renderFull({ akf: { wear_hours: badHours as number } });
      expect(host.querySelector(".run-akf-hours-btn")?.textContent?.trim()).toBe("—/8,000 h");
      expect(
        host.querySelector<HTMLButtonElement>('[data-lifecycle-action="reset_akf"]')?.disabled,
      ).toBe(true);
    }

    // Zero, negative, or non-finite max_hours render honest "—" in progress and tooltip
    for (const badMax of [
      0,
      -0,
      -8000,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      undefined,
    ]) {
      const { host } = renderFull({ akf: { max_hours: badMax as number } });
      expect(host.querySelector(".run-akf-hours-btn")?.textContent?.trim()).toBe("1,240/— h");
      expect(host.querySelector("kc-tooltip")?.getAttribute("text")).toContain("— h");
      expect(host.textContent).not.toMatch(/NaN|Infinity|−8,000/);
    }
  });

  it("guards current_multiplier and canopy_rh_pct thresholds and suppresses invalid combinations", () => {
    // Threshold: strictly > 1.05 required; boundary 1.05 stays hidden, 1.06 renders
    expect(
      renderFull({ akf: { current_multiplier: 1.05, canopy_rh_pct: 65 } }).host.querySelector(
        ".run-akf-mult",
      ),
    ).toBeNull();

    const boundaryOn = renderFull({
      akf: { current_multiplier: 1.06, canopy_rh_pct: -0 },
    }).host;
    expect(boundaryOn.querySelector(".run-akf-mult")?.textContent?.trim()).toBe("1.1× wear at 0%");

    const rh100 = renderFull({
      akf: { current_multiplier: 2.5, canopy_rh_pct: 100 },
    }).host;
    expect(rh100.querySelector(".run-akf-mult")?.textContent?.trim()).toBe("2.5× wear at 100%");

    // Non-finite, negative, out-of-range RH (>100), or invalid multiplier suppress the readout cleanly
    const suppressedCases: Array<Partial<RunCarbonFilterPayload>> = [
      { current_multiplier: Number.NaN, canopy_rh_pct: 70 },
      { current_multiplier: Number.POSITIVE_INFINITY, canopy_rh_pct: 70 },
      { current_multiplier: Number.NEGATIVE_INFINITY, canopy_rh_pct: 70 },
      { current_multiplier: 0, canopy_rh_pct: 70 },
      { current_multiplier: -2, canopy_rh_pct: 70 },
      { current_multiplier: undefined as unknown as number, canopy_rh_pct: 70 },
      { current_multiplier: 1.8, canopy_rh_pct: null },
      { current_multiplier: 1.8, canopy_rh_pct: undefined as unknown as number },
      { current_multiplier: 1.8, canopy_rh_pct: Number.NaN },
      { current_multiplier: 1.8, canopy_rh_pct: Number.POSITIVE_INFINITY },
      { current_multiplier: 1.8, canopy_rh_pct: Number.NEGATIVE_INFINITY },
      { current_multiplier: 1.8, canopy_rh_pct: -1 },
      { current_multiplier: 1.8, canopy_rh_pct: 100.1 },
    ];
    for (const overrides of suppressedCases) {
      const { host } = renderFull({ akf: overrides });
      expect(host.querySelector(".run-akf-mult")).toBeNull();
    }
  });
});

describe("cards/run/render_carbon_filter reset ARIA, entity trimming, and slot rendering", () => {
  it("manages hasTargetEntity, confirming/busy states, aria-busy, and confirm/error slots accurately", () => {
    // No target entity omits reset button completely
    const noTarget = renderFull({ hasTargetEntity: false }).host;
    expect(noTarget.querySelector('[data-lifecycle-action="reset_akf"]')).toBeNull();

    // Confirming idle: aria-expanded="true", .is-confirming, no aria-busy, stays enabled
    const confirmingIdle = renderFull({
      isConfirmingReset: true,
      busy: false,
      actionErrorTpl: html`<div data-test-error="true">Error banner</div>`,
      confirmBarTpl: html`<div data-test-confirm="true">Confirm bar</div>`,
    }).host;
    assertHtmlAndAriaInvariants(confirmingIdle);
    const btnIdle = confirmingIdle.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="reset_akf"]',
    )!;
    expect(btnIdle.getAttribute("aria-expanded")).toBe("true");
    expect(btnIdle.hasAttribute("aria-busy")).toBe(false);
    expect(btnIdle.classList.contains("is-confirming")).toBe(true);
    expect(btnIdle.disabled).toBe(false);
    expect(confirmingIdle.querySelector('[data-test-error="true"]')).not.toBeNull();
    expect(confirmingIdle.querySelector('[data-test-confirm="true"]')).not.toBeNull();

    // Confirming busy: AKF reset itself is in flight -> aria-busy="true" and disabled
    const confirmingBusy = renderFull({ isConfirmingReset: true, busy: true }).host;
    const btnBusy = confirmingBusy.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="reset_akf"]',
    )!;
    expect(btnBusy.getAttribute("aria-expanded")).toBe("true");
    expect(btnBusy.getAttribute("aria-busy")).toBe("true");
    expect(btnBusy.disabled).toBe(true);

    // Other action busy (not confirming AKF): disabled, but aria-busy omitted
    const otherBusy = renderFull({ isConfirmingReset: false, busy: true }).host;
    const btnOther = otherBusy.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="reset_akf"]',
    )!;
    expect(btnOther.getAttribute("aria-expanded")).toBe("false");
    expect(btnOther.hasAttribute("aria-busy")).toBe(false);
    expect(btnOther.disabled).toBe(true);
  });

  it("trims padded entity IDs, degrades blank entity IDs to static spans, and omits blank ARIA/title attrs", () => {
    const padded = renderFull({
      akf: { entity_id: "  sensor.tent_1_akf_wear  " },
    });
    assertHtmlAndAriaInvariants(padded.host);
    padded.host.querySelector<HTMLButtonElement>(".run-akf-hours-btn")!.click();
    expect(padded.openedEntities).toEqual(["sensor.tent_1_akf_wear"]);

    for (const blankEid of [null, undefined, "", "   ", "\t\n"]) {
      const { host } = renderFull({ akf: { entity_id: blankEid } });
      assertHtmlAndAriaInvariants(host);
      expect(host.querySelector(".run-akf-hours-btn")).toBeNull();
      expect(host.querySelector(".run-akf-hours-static")?.textContent?.trim()).toBe(
        "1,240/8,000 h",
      );
    }

    const blankT = makeTranslator("en", {
      akf_heading: "  ",
      akf_reset_btn: "",
      akf_progress: "   ",
      akf_aria_progress: "",
      akf_multiplier_hint: "   ",
      open_details: "",
    });
    const blankFull = renderFull({
      t: blankT,
      akf: { current_multiplier: 1.8, canopy_rh_pct: 70 },
    }).host;
    assertHtmlAndAriaInvariants(blankFull);
    expect(
      blankFull.querySelector('[data-lifecycle-action="reset_akf"]')?.hasAttribute("aria-label"),
    ).toBe(false);
    expect(blankFull.querySelector(".run-akf-hours-btn")?.hasAttribute("aria-label")).toBe(false);
    expect(blankFull.querySelector(".run-akf-hours-btn")?.hasAttribute("title")).toBe(false);
    expect(blankFull.querySelector(".run-akf-track")?.hasAttribute("aria-label")).toBe(false);
    expect(blankFull.querySelector(".run-akf-mult")).toBeNull();
  });
});

describe("cards/run/render_carbon_filter compact cockpit row, WAI-ARIA 1.2, and RTL parity", () => {
  it("renders nav button with RTL-mirrorable chevron, zero-arg callback, and trimmed/fallback tooltip", () => {
    const navSpy = vi.fn();
    const withCustomTip = renderCompact({
      lang: "en",
      akf: {
        wear_hours: 7650,
        max_hours: 8000,
        wear_pct: 95.6,
        status: "replace",
        severity: "warning",
        entity_id: "sensor.ignored_when_nav",
      },
      onOpenNav: navSpy,
      navTooltip: "  Jump to filter details  ",
    });
    assertHtmlAndAriaInvariants(withCustomTip.host);

    const btn = withCustomTip.host.querySelector<HTMLButtonElement>(
      'button[data-compact-akf="true"]',
    )!;
    expect(btn).not.toBeNull();
    expect(btn.getAttribute("title")).toBe("Jump to filter details");
    // Chevron carries .kc-drill-icon so KC_CARD_CHROME_STYLES mirrors it automatically in RTL.
    const chevron = btn.querySelector(".kc-drill-icon")!;
    expect(chevron.getAttribute("icon")).toBe("mdi:chevron-right");
    expect(chevron.getAttribute("aria-hidden")).toBe("true");
    // WAI-ARIA 1.2: track inside <button> is presentational (aria-hidden), never role="progressbar".
    expect(btn.querySelector('.run-akf-track.is-compact[aria-hidden="true"]')).not.toBeNull();
    expect(btn.querySelector('[role="progressbar"]')).toBeNull();
    expect(btn.querySelector(".run-akf-fill.is-warn.has-wear")?.getAttribute("style")).toBe(
      "width: 95.6%",
    );
    expect(btn.querySelector(".run-compact-akf-stat")?.textContent?.trim()).toBe(
      "Replace filter · 95%",
    );
    expect(btn.querySelector(".run-teaser-meta")?.textContent?.trim()).toBe("7,650/8,000 h");

    btn.click();
    expect(navSpy).toHaveBeenCalledTimes(1);
    expect(navSpy).toHaveBeenCalledWith();
    expect(withCustomTip.openedEntities).toEqual([]);

    // Blank / null / undefined navTooltip falls back to localized compact_open_journal
    for (const blankTip of [undefined, null, "", "   "]) {
      const fallback = renderCompact({
        lang: "de",
        onOpenNav: () => {},
        navTooltip: blankTip,
      }).host;
      assertHtmlAndAriaInvariants(fallback);
      expect(fallback.querySelector('button[data-compact-akf="true"]')?.getAttribute("title")).toBe(
        RUN_CARD_I18N.de.compact_open_journal,
      );
    }

    // Blank translator omits empty title attribute cleanly
    const blankNav = renderCompact({
      t: makeTranslator("en", { compact_open_journal: "  " }),
      onOpenNav: () => {},
      navTooltip: "   ",
    }).host;
    assertHtmlAndAriaInvariants(blankNav);
    expect(blankNav.querySelector('button[data-compact-akf="true"]')?.hasAttribute("title")).toBe(
      false,
    );
  });

  it("renders more-info button when onOpenNav is absent/invalid and entity_id is non-blank", () => {
    const moreInfo = renderCompact({
      akf: { entity_id: "  sensor.akf_wear  ", wear_pct: 42.3 },
      onOpenNav: null,
    });
    assertHtmlAndAriaInvariants(moreInfo.host);

    const btn = moreInfo.host.querySelector<HTMLButtonElement>('button[data-compact-akf="true"]')!;
    expect(btn).not.toBeNull();
    expect(btn.getAttribute("title")).toBe(RUN_CARD_I18N.en.open_details);
    expect(btn.querySelector(".kc-drill-icon")?.getAttribute("icon")).toBe("mdi:open-in-new");
    expect(btn.querySelector('[role="progressbar"]')).toBeNull();

    btn.click();
    expect(moreInfo.openedEntities).toEqual(["sensor.akf_wear"]);

    // Non-function runtime onOpenNav safely falls through to more-info without throwing
    const badNav = renderCompact({
      akf: { entity_id: "sensor.akf_wear" },
      onOpenNav: "not-a-fn" as unknown as () => void,
    });
    badNav.host.querySelector<HTMLButtonElement>('button[data-compact-akf="true"]')!.click();
    expect(badNav.openedEntities).toEqual(["sensor.akf_wear"]);

    // Blank open_details omits empty title attribute
    const blankTitle = renderCompact({
      t: makeTranslator("en", { open_details: "  " }),
      akf: { entity_id: "sensor.akf_wear" },
    }).host;
    assertHtmlAndAriaInvariants(blankTitle);
    expect(blankTitle.querySelector('button[data-compact-akf="true"]')?.hasAttribute("title")).toBe(
      false,
    );
  });

  it("renders static div with full progressbar semantics when neither nav nor valid entity_id exists", () => {
    for (const blankEid of [null, undefined, "", "   "]) {
      const staticRow = renderCompact({
        lang: "de",
        akf: {
          wear_hours: 8800,
          max_hours: 8000,
          wear_pct: 110.2,
          status: "replace",
          severity: "error",
          entity_id: blankEid,
        },
        onOpenNav: null,
      }).host;
      assertHtmlAndAriaInvariants(staticRow);

      const box = staticRow.querySelector('div.run-teaser-btn.is-static[data-compact-akf="true"]')!;
      expect(box).not.toBeNull();
      expect(box.hasAttribute("title")).toBe(false);
      expect(box.querySelector(".kc-drill-icon")).toBeNull();

      const track = box.querySelector<HTMLElement>(
        '.run-akf-track.is-compact[role="progressbar"]',
      )!;
      expect(track).not.toBeNull();
      expect(track.getAttribute("aria-valuemin")).toBe("0");
      expect(track.getAttribute("aria-valuemax")).toBe("100");
      expect(track.getAttribute("aria-valuenow")).toBe("100");
      expect(track.getAttribute("aria-valuetext")).toBe("110\u00a0%");
      expect(track.getAttribute("aria-label")).toBe(
        "Aktivkohlefilter-Verschleiß 8.800 von 8.000 Stunden (110\u00a0%)",
      );
      expect(track.querySelector(".run-akf-fill.is-error.has-wear")?.getAttribute("style")).toBe(
        "width: 100.0%",
      );
    }

    // Static compact row also fails closed on non-finite wear_pct and prototype status/severity
    const invalidStatic = renderCompact({
      akf: {
        wear_hours: Number.NaN,
        max_hours: -10,
        wear_pct: Number.POSITIVE_INFINITY,
        status: "__proto__" as RunCarbonFilterStatus,
        severity: "toString" as RunCarbonFilterSeverity,
        entity_id: null,
      },
    }).host;
    assertHtmlAndAriaInvariants(invalidStatic);
    const track = invalidStatic.querySelector<HTMLElement>('[role="progressbar"]')!;
    expect(track.getAttribute("aria-valuenow")).toBe("0");
    expect(track.hasAttribute("aria-valuetext")).toBe(false);
    expect(track.querySelector(".run-akf-fill.is-ok")?.getAttribute("style")).toBe("width: 0.0%");
    expect(track.querySelector(".run-akf-fill.has-wear")).toBeNull();
  });
});

describe("cards/run/render_carbon_filter static type and hygiene guarantees", () => {
  it("contains zero explicit any annotations and zero non-null assertions", () => {
    const src = readFileSync(
      resolve(import.meta.dirname, "../src/cards/run/render_carbon_filter.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/\bas\s+any\b|:\s*any\b/);
    expect(src).not.toMatch(/[a-zA-Z0-9_)\]]!\s*(?:[.,;)\]]|\()/);
    expect(src).not.toContain("Math.round(barPct)");
  });
});
