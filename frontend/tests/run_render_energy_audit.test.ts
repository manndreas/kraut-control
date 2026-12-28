import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  forecastMethodLabelKey,
  type RenderEnergyBlockContext,
  type RunTranslate,
  renderEnergyBlock,
} from "../src/cards/run/render_energy.ts";
import { tCard } from "../src/cards/shared.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../src/generated/i18n/run_card.ts";
import type {
  RunEnergyPayload,
  RunEnergyRoleItem,
  RunForecastMethod,
  RunOverviewPayload,
} from "../src/types.ts";
import { makeRunEnergy, makeRunPayload } from "./fixtures/payloads.ts";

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

interface RenderBlockOptions {
  data?: Partial<RunOverviewPayload>;
  energy?: Partial<RunEnergyPayload>;
  lang?: string;
  t?: RunTranslate;
  onEditTariff?: (() => void) | null;
}

function renderBlock(opts: RenderBlockOptions = {}): {
  host: HTMLDivElement;
  openedEntities: Array<string | null | undefined>;
} {
  const lang = opts.lang ?? "en";
  const energy = makeRunEnergy(opts.energy);
  const data = makeRunPayload({ language: lang, ...opts.data, energy });
  const openedEntities: Array<string | null | undefined> = [];
  const ctx: RenderEnergyBlockContext = {
    data,
    energy,
    lang,
    t: opts.t ?? makeTranslator(lang),
    onOpenMoreInfo: (eid) => {
      openedEntities.push(eid);
    },
    onEditTariff: opts.onEditTariff,
  };
  const host = document.createElement("div");
  render(renderEnergyBlock(ctx), host);
  return { host, openedEntities };
}

function assertHtmlAndAriaInvariants(host: HTMLElement): void {
  for (const button of host.querySelectorAll("button")) {
    expect(button.getAttribute("type")).toBe("button");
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
}

describe("cards/run/render_energy forecastMethodLabelKey", () => {
  it("maps every RunForecastMethod variant to a valid bilingual i18n key", () => {
    const methods: readonly RunForecastMethod[] = [
      "light_index",
      "phase_history",
      "dim_curve",
      "actual_final",
    ];
    for (const method of methods) {
      const key = forecastMethodLabelKey(method);
      expect(key).toBe(`forecast_method_${method}`);
      expect(RUN_CARD_I18N.en[key!].length).toBeGreaterThan(0);
      expect(RUN_CARD_I18N.de[key!].length).toBeGreaterThan(0);
    }
  });

  it("blocks Object.prototype keys, unknown strings, and non-string runtime values", () => {
    for (const protoKey of OBJECT_PROTOTYPE_KEYS) {
      expect(forecastMethodLabelKey(protoKey)).toBeNull();
    }

    for (const unknown of [
      "",
      "   ",
      "DIM_CURVE",
      " dim_curve ",
      "ml_v2",
      "forecast_method_dim_curve",
    ]) {
      expect(forecastMethodLabelKey(unknown)).toBeNull();
    }

    const malformed: readonly unknown[] = [null, undefined, 0, true, {}, ["dim_curve"]];
    for (const bad of malformed) {
      expect(forecastMethodLabelKey(bad as string)).toBeNull();
    }
  });
});

describe("cards/run/render_energy genetics tooltip and forecast presentation", () => {
  it("resolves genetics labels via shared formatGeneticsLabel with safe photoperiod fallback", () => {
    const autoEn = renderBlock({ data: { genetics_type: "  AutoFlower " }, lang: "en" }).host;
    expect(autoEn.querySelector("kc-tooltip")?.getAttribute("text")).toContain("Autoflower");

    const photoDe = renderBlock({ data: { genetics_type: "PHOTOPERIOD" }, lang: "de" }).host;
    expect(photoDe.querySelector("kc-tooltip")?.getAttribute("text")).toContain("Photoperiodisch");

    const custom = renderBlock({ data: { genetics_type: "  Fast Version " }, lang: "en" }).host;
    expect(custom.querySelector("kc-tooltip")?.getAttribute("text")).toContain("Fast Version");

    for (const missing of [
      undefined,
      "",
      "   ",
      null as unknown as string,
      42 as unknown as string,
    ]) {
      const fallbackDe = renderBlock({ data: { genetics_type: missing }, lang: "de" }).host;
      expect(fallbackDe.querySelector("kc-tooltip")?.getAttribute("text")).toContain(
        "Photoperiodisch",
      );
    }
  });

  it("renders forecast range, kWh, method tooltip, and DE DIN 5008 formatting cleanly", () => {
    const { host } = renderBlock({
      lang: "de",
      energy: {
        tariff_per_kwh: 0.3245,
        run_cost: 59.07,
        run_energy_kwh: 184.6,
        lifetime_energy_kwh: 1250.4,
        live_power_w: 1240,
        projected_cost: 68.93,
        projected_cost_low: 62.1,
        projected_cost_high: 75.8,
        projected_total_kwh: 215.4,
        forecast_method: "phase_history",
        avg_daily_cost: 0.79,
        assumed_remaining_days: 1200,
      },
    });

    assertHtmlAndAriaInvariants(host);

    const tooltip = host.querySelector("kc-tooltip");
    expect(tooltip?.getAttribute("label")).toBe(RUN_CARD_I18N.de.energy_tooltip_label);
    expect(tooltip?.getAttribute("text")).toContain("0,3245\u00a0€");

    const livePill = host.querySelector('[data-live-power="true"]');
    expect(livePill?.textContent).toContain("1.240\u00a0W");

    const forecastTile = host.querySelector<HTMLButtonElement>('[data-kpi="projected_cost"]')!;
    const rangeText = forecastTile.querySelector(".run-kpi-range")?.textContent ?? "";
    expect(rangeText).toContain("62,10\u00a0€ – 75,80\u00a0€");
    expect(forecastTile.querySelector(".run-kpi-sub")?.textContent).toContain("1.200\u00a0T. Rest");

    const title = forecastTile.getAttribute("title") ?? "";
    expect(title).toContain("62,10\u00a0€ – 75,80\u00a0€");
    expect(title).toContain("~215,4\u00a0kWh gesamt");
    expect(title).toContain(RUN_CARD_I18N.de.forecast_method_phase_history);
    expect(title).toContain(RUN_CARD_I18N.de.open_details);

    const runEnergyBtn = host.querySelector<HTMLButtonElement>('[data-kpi="run_energy"]')!;
    expect(runEnergyBtn.getAttribute("aria-label")).toBe("184,6\u00a0kWh – Durchgang");
    const lifetimeBtn = host.querySelector<HTMLButtonElement>('[data-kpi="lifetime_energy"]')!;
    expect(lifetimeBtn.getAttribute("aria-label")).toBe("1.250,4\u00a0kWh – Gesamt");
  });

  it("ignores unknown and prototype forecast methods without emitting blank title segments", () => {
    for (const badMethod of ["unknown_model", ...OBJECT_PROTOTYPE_KEYS]) {
      const { host } = renderBlock({
        energy: {
          forecast_method: badMethod as RunForecastMethod,
          projected_total_kwh: 215.4,
        },
      });
      const title = host.querySelector('[data-kpi="projected_cost"]')?.getAttribute("title") ?? "";
      expect(title).not.toContain("undefined");
      expect(title).not.toContain("·  ·");
      expect(title).toContain("~215.4\u00a0kWh total");
    }
  });

  it("suppresses forecast range when bounds are invalid, inverted, negative, or identical after rounding", () => {
    const cases: Array<Partial<RunEnergyPayload>> = [
      { projected_cost_low: 68.921, projected_cost_high: 68.924 },
      { projected_cost_low: 75.0, projected_cost_high: 62.0 },
      { projected_cost_low: 70.0, projected_cost_high: 70.0 },
      { projected_cost_low: -5.0, projected_cost_high: 75.0 },
      { projected_cost_low: Number.NaN, projected_cost_high: 75.0 },
      { projected_cost_low: 62.0, projected_cost_high: Number.POSITIVE_INFINITY },
      { projected_cost_low: 62.0, projected_cost_high: 75.0, assumed_remaining_days: 0 },
    ];

    for (const overrides of cases) {
      const { host } = renderBlock({ energy: overrides });
      expect(host.querySelector('[data-kpi="projected_cost"] .run-kpi-range')).toBeNull();
    }
  });

  it("handles remaining days boundaries (0, -0, fractional, singular, NaN, +/-Inf, negative) and avg_daily_cost safely", () => {
    // 0 and -0 resolve to Final total
    for (const zeroDays of [0, -0]) {
      const { host } = renderBlock({ energy: { assumed_remaining_days: zeroDays } });
      expect(host.querySelector('[data-kpi="projected_cost"] .run-kpi-sub')?.textContent).toBe(
        RUN_CARD_I18N.en.cost_forecast_final,
      );
    }

    // Positive fractional remaining days (< 0.5) floor to 1 day instead of "~0 d left"
    const fracHost = renderBlock({
      energy: { assumed_remaining_days: 0.3, avg_daily_cost: -0 },
    }).host;
    const fracSub = fracHost.querySelector('[data-kpi="projected_cost"] .run-kpi-sub')?.textContent;
    expect(fracSub).toContain("~1 d left");
    expect(fracSub).not.toMatch(/[-−]€0\.00/);

    // Fractional > 1 rounds cleanly
    const roundHost = renderBlock({ energy: { assumed_remaining_days: 12.6 } }).host;
    expect(
      roundHost.querySelector('[data-kpi="projected_cost"] .run-kpi-sub')?.textContent,
    ).toContain("~13 d left");

    // Non-finite or negative remaining days never render "~NaN d left" or fake Final total
    for (const badDays of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5]) {
      const { host } = renderBlock({
        energy: {
          assumed_remaining_days: badDays,
          projected_cost_low: 60,
          projected_cost_high: 80,
        },
      });
      const tile = host.querySelector('[data-kpi="projected_cost"]')!;
      expect(tile.querySelector(".run-kpi-sub")).toBeNull();
      expect(tile.querySelector(".run-kpi-range")).toBeNull();
      expect(tile.textContent).not.toMatch(/NaN|Infinity|-5/);
    }

    // Non-finite or negative avg_daily_cost omits the daily hint cleanly (no "—/d · ~12 d left")
    for (const badDaily of [
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1.25,
    ]) {
      const { host } = renderBlock({
        energy: { assumed_remaining_days: 10, avg_daily_cost: badDaily },
      });
      expect(host.querySelector('[data-kpi="projected_cost"] .run-kpi-sub')).toBeNull();
    }
  });

  it("handles non-finite, negative, and -0 values across costs, kWh, tariff, projected cost, and warmup hours", () => {
    // Non-finite / negative tariff, run cost, run kWh, lifetime kWh, projected kWh render honest "—"
    const badNumbers = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -12.5];
    for (const bad of badNumbers) {
      const { host } = renderBlock({
        energy: {
          tariff_per_kwh: bad,
          run_cost: bad,
          run_energy_kwh: bad,
          lifetime_energy_kwh: bad,
          projected_total_kwh: bad,
        },
      });
      expect(host.querySelector('[data-kpi="run_cost"] .run-kpi-val')?.textContent?.trim()).toBe(
        "—",
      );
      expect(host.querySelector('[data-kpi="run_energy"]')?.textContent?.trim()).toBe("—");
      expect(host.querySelector('[data-kpi="lifetime_energy"]')?.textContent?.trim()).toBe("—");
      const forecastTitle =
        host.querySelector('[data-kpi="projected_cost"]')?.getAttribute("title") ?? "";
      expect(forecastTitle).not.toContain("total");
    }

    // -0 values format cleanly without minus signs
    const negZeroHost = renderBlock({
      energy: {
        tariff_per_kwh: -0,
        run_cost: -0,
        run_energy_kwh: -0,
        lifetime_energy_kwh: -0,
        projected_cost: -0,
        projected_total_kwh: -0,
        live_power_w: -0,
        assumed_remaining_days: 0,
      },
    }).host;
    expect(negZeroHost.textContent).not.toMatch(/[-−]€|[-−]0/);
    expect(negZeroHost.querySelector('[data-live-power="true"]')?.textContent).toContain(
      "0\u00a0W",
    );
    expect(
      negZeroHost.querySelector('[data-kpi="projected_cost"]')?.getAttribute("title"),
    ).toContain("~0.00\u00a0kWh total");

    // Non-finite or negative projected_cost falls back to warmup or no-usage (never unmuted "—")
    for (const badProj of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5]) {
      const noUsage = renderBlock({
        energy: {
          warmup_complete: true,
          projected_cost: badProj,
          warmup_remaining_hours: 0,
        },
      }).host;
      const val = noUsage.querySelector('[data-kpi="projected_cost"] .run-kpi-val')!;
      expect(val.classList.contains("is-muted")).toBe(true);
      expect(val.textContent?.trim()).toBe(RUN_CARD_I18N.en.cost_no_usage);
    }

    // Warmup hours: finite positive ceils cleanly and locale-groups; +Infinity / NaN / negative fall back to no-usage
    const warmupSmall = renderBlock({
      energy: { warmup_complete: false, projected_cost: null, warmup_remaining_hours: 0.1 },
    }).host;
    expect(
      warmupSmall.querySelector('[data-kpi="projected_cost"] .run-kpi-val')?.textContent?.trim(),
    ).toBe("In ~1 h");

    const warmupLarge = renderBlock({
      lang: "de",
      energy: { warmup_complete: false, projected_cost: null, warmup_remaining_hours: 1200 },
    }).host;
    expect(
      warmupLarge.querySelector('[data-kpi="projected_cost"] .run-kpi-val')?.textContent?.trim(),
    ).toBe("In ~1.200\u00a0Std.");

    for (const badWarmup of [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NaN,
      0,
      -0,
      -4,
    ]) {
      const { host } = renderBlock({
        energy: {
          warmup_complete: false,
          projected_cost: null,
          warmup_remaining_hours: badWarmup,
        },
      });
      const text = host.querySelector('[data-kpi="projected_cost"] .run-kpi-val')?.textContent;
      expect(text?.trim()).toBe(RUN_CARD_I18N.en.cost_no_usage);
      expect(text).not.toContain("Infinity");
      expect(text).not.toContain("NaN");
    }
  });
});

describe("cards/run/render_energy live power pill, entity IDs, and tariff editing", () => {
  it("prioritizes live_power_unavailable over stale wattages and hides non-finite/negative wattages", () => {
    // Explicit unavailability supersedes a stale numeric wattage reading
    const unavailClickable = renderBlock({
      energy: {
        live_power_w: 342,
        live_power_unavailable: true,
        live_power_entity_id: "  sensor.box_power  ",
      },
    });
    assertHtmlAndAriaInvariants(unavailClickable.host);
    const unavailBtn = unavailClickable.host.querySelector<HTMLButtonElement>(
      '[data-live-power="unavailable"]',
    )!;
    expect(unavailBtn.tagName).toBe("BUTTON");
    expect(unavailBtn.getAttribute("title")).toBe(
      `${RUN_CARD_I18N.en.live_power_unavailable_hint} · ${RUN_CARD_I18N.en.open_details}`,
    );
    unavailBtn.click();
    expect(unavailClickable.openedEntities).toEqual(["sensor.box_power"]);

    const unavailStatic = renderBlock({
      energy: {
        live_power_w: 0,
        live_power_unavailable: true,
        live_power_entity_id: "   ",
      },
    });
    assertHtmlAndAriaInvariants(unavailStatic.host);
    const unavailSpan = unavailStatic.host.querySelector('[data-live-power="unavailable"]')!;
    expect(unavailSpan.tagName).toBe("SPAN");
    expect(unavailSpan.getAttribute("title")).toBe(RUN_CARD_I18N.en.live_power_unavailable_hint);

    // Non-finite or negative live_power_w without unavailability omits the pill cleanly
    for (const badWatts of [
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
    ]) {
      const { host } = renderBlock({
        energy: { live_power_w: badWatts, live_power_unavailable: false },
      });
      expect(host.querySelector("[data-live-power]")).toBeNull();
    }
  });

  it("treats whitespace-only entity IDs as static and trims padded entity IDs on click", () => {
    const padded = renderBlock({
      energy: {
        live_power_entity_id: "  sensor.live_w ",
        run_cost_entity_id: " sensor.run_c ",
        projected_cost_entity_id: " sensor.proj_c ",
        run_energy_entity_id: " sensor.run_kwh ",
        lifetime_energy_entity_id: " sensor.life_kwh ",
      },
    });
    assertHtmlAndAriaInvariants(padded.host);
    padded.host.querySelector<HTMLButtonElement>('[data-live-power="true"]')!.click();
    padded.host.querySelector<HTMLButtonElement>('[data-kpi="run_cost"]')!.click();
    padded.host.querySelector<HTMLButtonElement>('[data-kpi="projected_cost"]')!.click();
    padded.host.querySelector<HTMLButtonElement>('[data-kpi="run_energy"]')!.click();
    padded.host.querySelector<HTMLButtonElement>('[data-kpi="lifetime_energy"]')!.click();
    expect(padded.openedEntities).toEqual([
      "sensor.live_w",
      "sensor.run_c",
      "sensor.proj_c",
      "sensor.run_kwh",
      "sensor.life_kwh",
    ]);

    const blankEntities = renderBlock({
      energy: {
        live_power_entity_id: "   ",
        run_cost_entity_id: "\t",
        projected_cost_entity_id: " ",
        run_energy_entity_id: "  ",
        lifetime_energy_entity_id: "",
      },
    });
    assertHtmlAndAriaInvariants(blankEntities.host);
    expect(blankEntities.host.querySelector('[data-live-power="true"]')?.tagName).toBe("SPAN");
    expect(blankEntities.host.querySelector('[data-kpi="run_cost"]')?.tagName).toBe("DIV");
    expect(blankEntities.host.querySelector('[data-kpi="projected_cost"]')?.tagName).toBe("DIV");
    expect(blankEntities.host.querySelector('[data-kpi="run_energy"]')?.tagName).toBe("SPAN");
    expect(blankEntities.host.querySelector('[data-kpi="lifetime_energy"]')?.tagName).toBe("SPAN");
    expect(
      blankEntities.host.querySelector('[data-kpi="run_cost"]')?.getAttribute("title"),
    ).not.toContain(RUN_CARD_I18N.en.open_details);
    expect(
      blankEntities.host.querySelector('[data-kpi="projected_cost"]')?.getAttribute("title"),
    ).not.toContain(RUN_CARD_I18N.en.open_details);
    expect(
      blankEntities.host.querySelector('[data-kpi="run_energy"]')?.hasAttribute("aria-label"),
    ).toBe(false);
    expect(blankEntities.host.querySelector('[data-kpi="run_energy"]')?.hasAttribute("title")).toBe(
      false,
    );
  });

  it("toggles tariff edit control cleanly and suppresses duplicate subtitle under run cost", () => {
    const onEditTariff = vi.fn();
    const editable = renderBlock({ onEditTariff }).host;
    assertHtmlAndAriaInvariants(editable);
    expect(editable.querySelector('[data-kpi="run_cost"] .run-kpi-sub')).toBeNull();
    const editBtn = editable.querySelector<HTMLButtonElement>('[data-action="edit-tariff"]')!;
    expect(editBtn).not.toBeNull();
    expect(editBtn.getAttribute("title")).toBe(RUN_CARD_I18N.en.tariff_edit_title);
    editBtn.click();
    expect(onEditTariff).toHaveBeenCalledTimes(1);

    const readOnly = renderBlock({ onEditTariff: null }).host;
    expect(readOnly.querySelector('[data-action="edit-tariff"]')).toBeNull();
    expect(readOnly.querySelector('[data-kpi="run_cost"] .run-kpi-sub')?.textContent).toContain(
      "0.3245",
    );
  });

  it("never emits empty title or aria-label attributes even when translated labels are blank", () => {
    const blankT = makeTranslator("en", {
      cost_tariff_hint: "",
      open_details: "   ",
      energy_run_label: "",
      energy_total_label: "   ",
      live_power_summed_hint: "",
      live_power_unavailable_hint: "",
      tariff_edit_title: "",
      role_breakdown_heading: "  ",
    });

    const clickable = renderBlock({
      t: blankT,
      onEditTariff: () => {},
      energy: {
        role_breakdown: [{ role: "grow_light", label: "Grow light", kwh: 10, pct: 100 }],
      },
    }).host;
    assertHtmlAndAriaInvariants(clickable);
    expect(clickable.querySelector('[data-kpi="run_energy"]')?.hasAttribute("aria-label")).toBe(
      false,
    );
    expect(clickable.querySelector('[data-kpi="run_cost"]')?.hasAttribute("title")).toBe(false);
    expect(clickable.querySelector('[data-action="edit-tariff"]')?.hasAttribute("title")).toBe(
      false,
    );
    expect(clickable.querySelector(".run-role-bar")?.getAttribute("aria-label")).toBe(
      "Grow light 100%",
    );

    const staticLive = renderBlock({
      t: blankT,
      energy: { live_power_entity_id: null, run_cost_entity_id: null },
    }).host;
    assertHtmlAndAriaInvariants(staticLive);
    expect(staticLive.querySelector('[data-live-power="true"]')?.hasAttribute("title")).toBe(false);
    expect(staticLive.querySelector('[data-kpi="run_cost"]')?.hasAttribute("title")).toBe(false);
  });
});

describe("cards/run/render_energy role breakdown safety, clamping, and ARIA", () => {
  it("omits role breakdown when empty, non-array, or containing only invalid/non-positive entries", () => {
    const emptyCases: readonly unknown[] = [
      undefined,
      null,
      "not-an-array",
      [],
      [
        null,
        { role: "grow_light", label: "Grow light", kwh: 10, pct: 0 },
        { role: "exhaust_fan", label: "Exhaust fan", kwh: 10, pct: -0 },
        { role: "heater", label: "Heater", kwh: 10, pct: -5 },
        { role: "cooler", label: "Cooler", kwh: 10, pct: Number.NaN },
        { role: "other", label: "Other", kwh: 10, pct: Number.POSITIVE_INFINITY },
        { role: "other", label: "Other", kwh: 10, pct: "50" },
      ],
    ];

    for (const rawRoles of emptyCases) {
      const { host } = renderBlock({
        energy: { role_breakdown: rawRoles as RunEnergyRoleItem[] },
      });
      expect(host.querySelector('[data-energy-roles="true"]')).toBeNull();
    }
  });

  it("clamps segment widths to [1.0%, 100.0%], guards invalid kWh/labels/roles, and formats DE percentages per DIN 5008", () => {
    const { host } = renderBlock({
      lang: "de",
      energy: {
        role_breakdown: [
          { role: "grow_light", label: "Grow-Licht", kwh: -0, pct: 250 },
          { role: "circulation_fan", label: "Umluft", kwh: Number.NaN, pct: 0.2 },
          { role: "exhaust_fan", label: "   ", kwh: -5, pct: 12.4 },
          { role: "toString", label: "", kwh: 3.5, pct: 4.0 },
          { role: "   ", label: "", kwh: 1.2, pct: 2.0 },
        ],
      },
    });

    assertHtmlAndAriaInvariants(host);

    const roleBar = host.querySelector<HTMLElement>(".run-role-bar")!;
    expect(roleBar.getAttribute("role")).toBe("img");
    const aria = roleBar.getAttribute("aria-label") ?? "";
    expect(aria).toContain("Stromverbrauch nach Gerät:");
    expect(aria).toContain("Grow-Licht 250\u00a0%");
    expect(aria).toContain("Umluft < 1\u00a0%");
    expect(aria).toContain("exhaust fan 12\u00a0%");
    expect(aria).toContain("toString 4\u00a0%");
    expect(aria).toContain("— 2\u00a0%");

    const segs = Array.from(host.querySelectorAll<HTMLElement>(".run-role-seg"));
    expect(segs).toHaveLength(5);

    // Every segment width is strictly finite in [1.0%, 100.0%] and --role-color is a valid hex
    const widths = segs.map((seg) => seg.getAttribute("style") ?? "");
    expect(widths[0]).toBe("width: 100.0%; --role-color: #f59e0b");
    expect(widths[1]).toBe("width: 1.0%; --role-color: #14b8a6");
    expect(widths[2]).toBe("width: 12.4%; --role-color: #0ea5e9");
    expect(widths[3]).toBe("width: 4.0%; --role-color: #64748b");
    expect(widths[4]).toBe("width: 2.0%; --role-color: #64748b");
    for (const styleAttr of widths) {
      expect(styleAttr).not.toMatch(/NaN|Infinity|-0/);
    }

    // Segment titles handle -0 kWh cleanly and omit broken "(—)" for non-finite/negative kWh
    expect(segs[0].getAttribute("title")).toBe("Grow-Licht: 250\u00a0% (0,00\u00a0kWh)");
    expect(segs[1].getAttribute("title")).toBe("Umluft: < 1\u00a0%");
    expect(segs[2].getAttribute("title")).toBe("exhaust fan: 12\u00a0%");
    expect(segs[3].getAttribute("title")).toBe("toString: 4\u00a0% (3,50\u00a0kWh)");
    expect(segs[4].getAttribute("title")).toBe("—: 2\u00a0% (1,20\u00a0kWh)");

    // Blank role omits empty data-energy-role attribute
    const legendItems = Array.from(host.querySelectorAll<HTMLElement>(".run-role-item"));
    expect(legendItems[0].getAttribute("data-energy-role")).toBe("grow_light");
    expect(legendItems[4].hasAttribute("data-energy-role")).toBe(false);
    expect(legendItems[4].querySelector(".run-role-name")?.textContent).toBe("—");
  });
});

describe("cards/run/render_energy static type and hygiene guarantees", () => {
  it("contains zero explicit any annotations and zero unchecked forecast_method template casts", () => {
    const src = readFileSync(
      resolve(import.meta.dirname, "../src/cards/run/render_energy.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/\bas\s+any\b|:\s*any\b/);
    expect(src).not.toContain("as RunCardI18nKey");
  });
});
