/**
 * Comprehensive unit, accessibility, security, and robustness tests for
 * `frontend/src/cards/field_guide/tabs/targets.ts`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import { TARGETS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_targets.ts";
import {
  renderTargetsTab,
  TAB_STYLES,
  type TargetsTabArgs,
  type TargetsTabCallbacks,
} from "../src/cards/field_guide/tabs/targets.ts";
import type {
  FieldGuideLocale,
  LiveTentReading,
  PhaseChartMetric,
} from "../src/cards/field_guide/types.ts";
import type {
  FieldGuideConfig,
  PhaseReference,
  SubstrateReference,
  TentContext,
} from "../src/types.ts";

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

function makeCallbacks(overrides: Partial<TargetsTabCallbacks> = {}): TargetsTabCallbacks {
  return {
    onSelectPhaseMetric: vi.fn(),
    onSelectGenetics: vi.fn(),
    onOpenEntity: vi.fn(),
    onToggleChecklist: vi.fn(),
    ...overrides,
  };
}

function makeLive(overrides: Partial<LiveTentReading> = {}): LiveTentReading {
  return {
    temp: 24.5,
    rh: 50,
    vpd: 1.25,
    dpSpread: 4.1,
    condRisk: false,
    dli: 42.0,
    ppfd: 950,
    dryingEq: null,
    roomTemp: 21.0,
    roomRh: 45,
    isLightsOn: true,
    leafOffset: -1.5,
    hoursOn: 12,
    zones: [],
    jars: [],
    tentName: "Flower Tent",
    ...overrides,
  };
}

function makeTentContext(overrides: Partial<TentContext> = {}): TentContext {
  return {
    entry_id: "entry_1",
    name: "Flower Tent",
    phase: "early_flower",
    genetics: "photoperiod",
    substrates: ["coco_rockwool"],
    is_lights_on: true,
    targets: {
      day_temp_c: [24, 25],
      night_temp_c: [20, 21],
      rh_pct: [48, 52],
      max_rh_pct: 58,
      vpd_kpa: [1.2, 1.4],
      dli: [40, 50],
      ppfd: [900, 1150],
      dp_spread_c: 3.0,
      hours_on: 12,
    },
    entities: {
      status: "sensor.flower_status",
      temp: "sensor.flower_temp",
      rh: "sensor.flower_rh",
      vpd: "sensor.flower_vpd",
      dli: "sensor.flower_dli",
      ppfd: "sensor.flower_ppfd",
      dp_spread: "sensor.flower_dp",
      zones: [
        {
          name: "Bed 1",
          substrate: "coco_rockwool",
          vwc: "sensor.bed1_vwc",
          ph: "sensor.bed1_ph",
          ec: "sensor.bed1_ec",
          water_temp: "sensor.bed1_water",
        },
      ],
    },
    ...overrides,
  };
}

function renderTab(overrides: Partial<TargetsTabArgs> = {}): {
  host: HTMLDivElement;
  callbacks: TargetsTabCallbacks;
} {
  const callbacks = overrides.callbacks ?? makeCallbacks();
  const tpl: TemplateResult = renderTargetsTab({
    loc: EN_LOCALE,
    lang: "en",
    config: {},
    genetics: "photoperiod",
    phaseMetric: "vpd",
    phases: FALLBACK_PHASES.map((p) => ({ ...p })),
    substrates: FALLBACK_SUBSTRATES.map((s) => ({ ...s })),
    activeCtx: null,
    live: null,
    liveEntries: [],
    ...overrides,
    callbacks,
  });
  const host = document.createElement("div");
  render(tpl, host);
  return { host, callbacks };
}

function normalizeWs(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

describe("field_guide/tabs/targets.ts exports, semantic structure, and WCAG 2.1 AA accessibility", () => {
  it("re-exports TARGETS_TAB_STYLES as TAB_STYLES", () => {
    expect(TAB_STYLES).toBe(TARGETS_TAB_STYLES);
  });

  it("renders unlabeled <section>, heading hierarchy, keyboard-scrollable table regions, captions, scopes, rowheaders, Safari role=list, and WCAG 2.5.3 button labels", () => {
    const activeCtx = makeTentContext();
    const live = makeLive({
      zones: [
        { name: "Bed 1", substrate: "coco_rockwool", vwc: 55, ec: 1.7, ph: 5.9, waterTemp: 20 },
      ],
    });
    const config: FieldGuideConfig = {
      active_entries: [
        {
          entry_id: "entry_1",
          name: "Flower Tent",
          phase: "early_flower",
          substrates: ["coco_rockwool"],
          deviations: [
            {
              key: "max_rh",
              i18n: {
                en: {
                  label: "Max RH",
                  configured: "62%",
                  recommended: "58%",
                  source: "Early Flower",
                },
              },
            },
          ],
        },
      ],
    };

    const { host } = renderTab({ activeCtx, live, config });

    const section = host.querySelector("section.section-block.targets-workspace");
    assert.ok(section);
    expect(section.getAttribute("aria-label")).toBeNull();
    expect(section.getAttribute("aria-labelledby")).toBeNull();

    // Deviations callout landmark + heading levels 3 -> 4 + Safari role="list"
    const devBox = host.querySelector<HTMLElement>(".deviations-box");
    assert.ok(devBox);
    expect(devBox.getAttribute("role")).toBe("note");
    expect(devBox.getAttribute("aria-labelledby")).toBe("targets-dev-heading");
    const devHead = devBox.querySelector<HTMLElement>("#targets-dev-heading");
    assert.ok(devHead);
    expect(devHead.getAttribute("role")).toBe("heading");
    expect(devHead.getAttribute("aria-level")).toBe("3");
    const devTent = devBox.querySelector<HTMLElement>(".deviation-tent");
    assert.ok(devTent);
    expect(devTent.getAttribute("role")).toBe("heading");
    expect(devTent.getAttribute("aria-level")).toBe("4");
    expect(devBox.querySelector("ul.targets-dev-list")?.getAttribute("role")).toBe("list");

    // Section headings (aria-level="3") linked from segmented control groups
    for (const [headingId, groupSel] of [
      ["targets-phase-chart-heading", ".targets-metric-seg"],
      ["targets-phases-heading", ".targets-genetics-seg"],
    ] as const) {
      const heading = host.querySelector<HTMLElement>(`#${headingId}`);
      assert.ok(heading);
      expect(heading.getAttribute("role")).toBe("heading");
      expect(heading.getAttribute("aria-level")).toBe("3");
      const group = host.querySelector<HTMLElement>(groupSel);
      assert.ok(group);
      expect(group.getAttribute("role")).toBe("group");
      expect(group.getAttribute("aria-labelledby")).toBe(headingId);
    }

    const subHeading = host.querySelector<HTMLElement>("#targets-substrates-heading");
    assert.ok(subHeading);
    expect(subHeading.getAttribute("role")).toBe("heading");
    expect(subHeading.getAttribute("aria-level")).toBe("3");

    // Both scrollable table wrappers are keyboard-focusable named regions
    const tableWraps = Array.from(host.querySelectorAll<HTMLElement>(".targets-table-wrap"));
    expect(tableWraps.length).toBe(2);
    expect(tableWraps[0].getAttribute("tabindex")).toBe("0");
    expect(tableWraps[0].getAttribute("role")).toBe("region");
    expect(tableWraps[0].getAttribute("aria-label")).toBe(EN_LOCALE.ui.targets_phases);
    expect(tableWraps[1].getAttribute("tabindex")).toBe("0");
    expect(tableWraps[1].getAttribute("role")).toBe("region");
    expect(tableWraps[1].getAttribute("aria-label")).toBe(EN_LOCALE.ui.targets_substrates);

    // Tables have visually hidden <caption>, <th scope="col">, and rowheader first cells
    const phaseTable = host.querySelector<HTMLTableElement>("table.targets-phase-table");
    assert.ok(phaseTable);
    expect(phaseTable.querySelector("caption.kc-sr-only")?.textContent).toBe(
      EN_LOCALE.ui.targets_phases,
    );
    const phaseThs = Array.from(phaseTable.querySelectorAll("thead th"));
    expect(phaseThs.length).toBe(7);
    for (const th of phaseThs) {
      expect(th.getAttribute("scope")).toBe("col");
    }
    const phaseRowHeaders = Array.from(phaseTable.querySelectorAll("tbody td.targets-cell-name"));
    expect(phaseRowHeaders.length).toBe(FALLBACK_PHASES.length);
    for (const cell of phaseRowHeaders) {
      expect(cell.getAttribute("role")).toBe("rowheader");
    }

    const subTable = host.querySelector<HTMLTableElement>("table.targets-sub-table");
    assert.ok(subTable);
    expect(subTable.querySelector("caption.kc-sr-only")?.textContent).toBe(
      EN_LOCALE.ui.targets_substrates,
    );
    const subThs = Array.from(subTable.querySelectorAll("thead th"));
    expect(subThs.length).toBe(5);
    for (const th of subThs) {
      expect(th.getAttribute("scope")).toBe("col");
    }
    const subRowHeaders = Array.from(subTable.querySelectorAll("tbody td.targets-cell-name"));
    expect(subRowHeaders.length).toBe(FALLBACK_SUBSTRATES.length);
    for (const cell of subRowHeaders) {
      expect(cell.getAttribute("role")).toBe("rowheader");
    }

    // AKF footnote linked via aria-describedby only on capped RH cells
    const akfNote = host.querySelector<HTMLElement>("#targets-akf-note.targets-akf-note");
    assert.ok(akfNote);
    expect(akfNote.getAttribute("role")).toBe("note");
    const rhCells = Array.from(
      phaseTable.querySelectorAll<HTMLElement>('tbody td[data-label="RH"]'),
    );
    expect(rhCells[0].getAttribute("aria-describedby")).toBe("targets-akf-note");
    expect(rhCells[1].getAttribute("aria-describedby")).toBe("targets-akf-note");
    expect(rhCells[2].getAttribute("aria-describedby")).toBeNull();

    // Checklist: no heading inside <summary>, <ol role="list">, aria-hidden decorative step numbers
    const summary = host.querySelector<HTMLElement>("summary.targets-check-summary");
    assert.ok(summary);
    expect(summary.querySelector('[role="heading"], h1, h2, h3, h4, h5, h6')).toBeNull();
    expect(host.querySelector("ol.targets-check-list")?.getAttribute("role")).toBe("list");
    for (const step of host.querySelectorAll(".targets-check-step")) {
      expect(step.getAttribute("aria-hidden")).toBe("true");
    }

    // Every <ha-icon> is decorative (aria-hidden="true")
    const icons = Array.from(host.querySelectorAll("ha-icon"));
    expect(icons.length).toBeGreaterThan(5);
    for (const icon of icons) {
      expect(icon.getAttribute("aria-hidden")).toBe("true");
    }

    // WCAG 2.5.3: every rendered button has a non-empty accessible name containing its visible label
    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
    expect(buttons.length).toBeGreaterThanOrEqual(11);
    for (const btn of buttons) {
      expect(btn.type).toBe("button");
      const visible = normalizeWs(btn.textContent);
      expect(visible.length).toBeGreaterThan(0);
      const ariaLabel = btn.getAttribute("aria-label");
      if (ariaLabel !== null) {
        expect(normalizeWs(ariaLabel)).toContain(visible);
      }
    }
  });
});

describe("field_guide/tabs/targets.ts extra live bar substrate pass-through and callbacks", () => {
  it("passes substrates to renderTargetsExtraLiveBar so custom substrate pH corridors grade live probes accurately", () => {
    const customSubstrates: SubstrateReference[] = [
      {
        substrate: "custom_hydro",
        names: { en: "Custom Hydro" },
        veg_vwc_pct: [60, 80],
        flower_vwc_pct: [55, 75],
        pulse_seconds: 10,
        soak_minutes: 3,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "5.2–5.5", ec_veg: "1.0–1.4", ec_flower: "1.4–1.8" } },
      },
    ];
    const activeCtx = makeTentContext({
      substrates: ["custom_hydro"],
      entities: {
        ...makeTentContext().entities,
        zones: [
          {
            name: "Hydro Bucket",
            substrate: "custom_hydro",
            ph: "sensor.hydro_ph",
          },
        ],
      },
    });
    const live = makeLive({
      zones: [
        {
          name: "Hydro Bucket",
          substrate: "custom_hydro",
          vwc: null,
          ec: null,
          ph: 5.3,
          waterTemp: null,
        },
      ],
    });

    const { host, callbacks } = renderTab({
      substrates: customSubstrates,
      activeCtx,
      live,
    });

    // pH 5.3 is inside custom_hydro's 5.2–5.5 (badge-ok), whereas default standard_soil 6.0–6.8 would be badge-danger
    const phBtn = host.querySelector<HTMLButtonElement>(
      '[data-live-slot="targets-extra"] button[data-entity-id="sensor.hydro_ph"]',
    );
    assert.ok(phBtn);
    expect(phBtn.classList.contains("badge-ok")).toBe(true);
    expect(phBtn.getAttribute("title")).toContain("5.2–5.5");

    phBtn.click();
    expect(callbacks.onOpenEntity).toHaveBeenCalledWith("sensor.hydro_ph");
  });

  it("wires metric toggles, genetics toggles, inline entity buttons, and controlled checklist disclosure callbacks", () => {
    const { host, callbacks } = renderTab({
      activeCtx: makeTentContext(),
      live: makeLive(),
      checklistOpen: false,
    });

    host.querySelector<HTMLButtonElement>('[data-chart-metric="temp"]')?.click();
    expect(callbacks.onSelectPhaseMetric).toHaveBeenCalledWith("temp");

    host.querySelector<HTMLButtonElement>('[data-genetics="autoflower"]')?.click();
    expect(callbacks.onSelectGenetics).toHaveBeenCalledWith("autoflower");

    host.querySelector<HTMLButtonElement>('[data-genetics="photoperiod"]')?.click();
    expect(callbacks.onSelectGenetics).toHaveBeenCalledWith("photoperiod");

    host
      .querySelector<HTMLButtonElement>(
        'button.targets-live-chip[data-entity-id="sensor.flower_temp"]',
      )
      ?.click();
    expect(callbacks.onOpenEntity).toHaveBeenCalledWith("sensor.flower_temp");

    const summary = host.querySelector<HTMLElement>("summary.targets-check-summary");
    assert.ok(summary);
    const clickEv = new MouseEvent("click", { bubbles: true, cancelable: true });
    summary.dispatchEvent(clickEv);
    expect(clickEv.defaultPrevented).toBe(true);
    expect(callbacks.onToggleChecklist).toHaveBeenCalledWith(true);
  });
});

describe("field_guide/tabs/targets.ts prototype safety and regional locale fallbacks", () => {
  it("resolves regional tags (de-DE, de_AT, DE) and blocks prototype property leaks on WS locale maps", () => {
    const phases: PhaseReference[] = [
      {
        ...FALLBACK_PHASES[1],
        names: { de: "Keimling DE", en: "Seedling EN" },
      },
      {
        ...FALLBACK_PHASES[2],
        names: { "de-DE": "Frühe Vegi DE-DE", de: "Frühe Vegi Base", en: "Early Veg EN" },
      },
      {
        ...FALLBACK_PHASES[3],
        names: { de: "   ", en: "Late Veg EN Fallback" },
      },
      {
        ...FALLBACK_PHASES[4],
        names: undefined,
      },
    ];
    const substrates: SubstrateReference[] = [
      {
        ...FALLBACK_SUBSTRATES[0],
        names: { de: "Erde DE", en: "Soil EN" },
        i18n: {
          de: { ph_range: "6,0–6,8", ec_veg: "0,8–1,5", ec_flower: "1,2–2,0" },
          en: { ph_range: "6.0–6.8", ec_veg: "0.8–1.5", ec_flower: "1.2–2.0" },
        },
      },
      {
        ...FALLBACK_SUBSTRATES[1],
        names: { de_AT: "Bio-Erde AT", en: "Living Soil EN" },
        i18n: {
          de: { ph_range: "   ", ec_veg: "", ec_flower: "" },
          en: { ph_range: "6.2–6.8", ec_veg: "Water / organic", ec_flower: "Water / organic" },
        },
      },
      {
        ...FALLBACK_SUBSTRATES[2],
        names: {},
        i18n: undefined,
      },
    ];
    const config: FieldGuideConfig = {
      active_entries: [
        {
          name: "Zelt 1",
          phase: "seedling",
          substrates: ["standard_soil"],
          deviations: [
            {
              key: "dev_de",
              i18n: {
                de: {
                  label: "Max. rF",
                  configured: "66 %",
                  recommended: "62 %",
                  source: "Anzucht",
                },
                en: { label: "Max RH", configured: "66%", recommended: "62%", source: "Seedling" },
              },
            },
          ],
        },
      ],
    };

    // Regional tag `de-DE` resolves exact `de-DE` first, then base `de`, then `en` for blank `de`
    const { host: deHost } = renderTab({
      loc: DE_LOCALE,
      lang: "de-DE",
      phases,
      substrates,
      config,
    });
    expect(deHost.textContent).toContain("Keimling DE");
    expect(deHost.textContent).toContain("Frühe Vegi DE-DE");
    expect(deHost.textContent).toContain("Late Veg EN Fallback");
    expect(deHost.textContent).toContain("stretch");
    expect(deHost.textContent).toContain("Erde DE");
    expect(deHost.textContent).toContain("6,0–6,8");
    expect(deHost.textContent).toContain("6.2–6.8");
    expect(deHost.textContent).toContain("coco_rockwool");
    expect(deHost.textContent).toContain("Max. rF");

    // Underscore regional tag `de_AT` resolves exact `de_AT` key
    const { host: atHost } = renderTab({
      loc: DE_LOCALE,
      lang: "de_AT",
      phases,
      substrates,
      config,
    });
    expect(atHost.textContent).toContain("Bio-Erde AT");

    // Prototype keys (`toString`, `constructor`, `__proto__`) never leak functions and fall back to `en`
    for (const protoLang of ["toString", "constructor", "__proto__", "valueOf"]) {
      const { host: protoHost } = renderTab({
        loc: EN_LOCALE,
        lang: protoLang,
        phases,
        substrates,
        config,
      });
      const text = protoHost.textContent ?? "";
      expect(text).not.toContain("[native code]");
      expect(text).not.toContain("function ");
      expect(text).toContain("Seedling EN");
      expect(text).toContain("Soil EN");
      expect(text).toContain("Max RH");
    }
  });

  it("ignores inherited prototype properties on activeCtx.targets and activeCtx.entities", () => {
    const protoTargets = Object.create({
      day_temp_c: [10, 11],
      night_temp_c: [10, 11],
      rh_pct: [10, 11],
      max_rh_pct: 20,
      vpd_kpa: [0.1, 0.2],
      dli: [1, 2],
      ppfd: [10, 20],
    }) as TentContext["targets"];
    const protoEntities = Object.create({
      temp: "sensor.inherited_temp",
      rh: "sensor.inherited_rh",
      vpd: "sensor.inherited_vpd",
      dli: "sensor.inherited_dli",
      ppfd: "sensor.inherited_ppfd",
    }) as TentContext["entities"];

    const activeCtx = makeTentContext({
      targets: protoTargets,
      entities: protoEntities,
    });
    const live = makeLive({ temp: 24.5, rh: 50, vpd: 1.3, dli: 45, ppfd: 1000 });

    const { host } = renderTab({ activeCtx, live });

    // Inherited targets must NOT turn valid early_flower values red; inherited entities must NOT render clickable buttons
    const activeRow = host.querySelector("table.targets-phase-table tbody tr.row-active");
    assert.ok(activeRow);
    expect(activeRow.querySelectorAll("button.targets-live-chip").length).toBe(0);
    expect(activeRow.querySelectorAll("span.targets-live-chip.badge-ok").length).toBe(5);
  });

  it("interpolates autoflower schedule without `$`-pattern expansion and preserves unknown placeholders", () => {
    const customLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: {
        ...EN_LOCALE.ui,
        targets_genetics_auto: "Auto ({sched}) {keep_me}",
      },
    };
    const { host } = renderTab({
      loc: customLoc,
      config: { autoflower_hours_on: 20 },
    });
    const autoBtn = host.querySelector<HTMLButtonElement>('[data-genetics="autoflower"]');
    assert.ok(autoBtn);
    expect(autoBtn.textContent?.trim()).toBe("Auto (20/4) {keep_me}");
  });
});

describe("field_guide/tabs/targets.ts non-finite, out-of-range, and inverted numeric guards", () => {
  it("guards autoflower_hours_on against negative, zero, >24, NaN, Infinity, and accepts numeric strings & 24/0", () => {
    // Valid numeric string in config
    const { host: strHost } = renderTab({
      config: { autoflower_hours_on: "20" as unknown as number },
    });
    expect(strHost.querySelector('[data-genetics="autoflower"]')?.textContent).toContain("20/4");

    // Continuous 24/0 schedule in activeCtx
    const { host: fullHost } = renderTab({
      activeCtx: makeTentContext({ autoflower_hours_on: 24 }),
    });
    expect(fullHost.querySelector('[data-genetics="autoflower"]')?.textContent).toContain("24/0");

    // Invalid activeCtx + invalid config fall back to 18/6
    for (const badHours of [0, -5, 25, Number.NaN, Number.POSITIVE_INFINITY, "", "bad"]) {
      const { host } = renderTab({
        activeCtx: makeTentContext({ autoflower_hours_on: badHours as unknown as number }),
        config: { autoflower_hours_on: badHours as unknown as number },
      });
      const text = host.querySelector('[data-genetics="autoflower"]')?.textContent ?? "";
      expect(text).toContain("18/6");
      expect(text).not.toContain("NaN");
      expect(text).not.toContain("Infinity");
    }
  });

  it("handles AKF overrides and ppfd_auto recomputation with inverted, non-finite, and overflow bounds", () => {
    const phases: PhaseReference[] = [
      // 1. Inverted unclipped_rh_pct [72, 65] still triggers AKF cap -> 65–68%*
      {
        ...FALLBACK_PHASES[1],
        phase: "inverted_akf",
        names: { en: "Inverted AKF" },
        unclipped_rh_pct: [72, 65],
        target_rh_pct: [72, 65],
        hard_max_rh_pct: 68,
        dli_mol_m2_d: [18, 12],
        autoflower_h: 18,
        ppfd_auto: [Number.NaN, 300],
      },
      // 2. Non-finite unclipped_rh_pct falls back to target_rh_pct; hard_max_rh_pct > 68 triggers cap
      {
        ...FALLBACK_PHASES[2],
        phase: "fallback_rh_cap",
        names: { en: "Fallback RH Cap" },
        unclipped_rh_pct: [Number.NaN, 74],
        target_rh_pct: [60, 65],
        hard_max_rh_pct: 72,
        autoflower_h: 20,
        ppfd_auto: [Number.NaN, 500],
      },
      // 3. Both RH bands invalid, finite hard_max_rh_pct > 68 -> caps hard_max but no `*` or dangling AKF note
      {
        ...FALLBACK_PHASES[3],
        phase: "invalid_rh_finite_hard_max",
        names: { en: "No RH Band" },
        unclipped_rh_pct: [Number.NaN, Number.NaN],
        target_rh_pct: [Number.POSITIVE_INFINITY, 60],
        hard_max_rh_pct: 75,
        dli_mol_m2_d: [12, Number.MAX_VALUE],
        ppfd_auto: null,
        ppfd_18h: null,
      },
      // 4. Both RH bands invalid AND hard_max_rh_pct non-finite -> leaves untouched without crashing
      {
        ...FALLBACK_PHASES[4],
        phase: "all_rh_invalid",
        names: { en: "All RH Invalid" },
        unclipped_rh_pct: undefined,
        target_rh_pct: [Number.NaN, 50],
        hard_max_rh_pct: Number.NaN,
        dli_mol_m2_d: [-5, 20],
      },
      // 5. Non-finite hard_max_rh_pct with valid rawRh when AKF disabled -> hardMaxRh falls back to rawRh[1]
      {
        ...FALLBACK_PHASES[5],
        phase: "valid_rh_nan_hardmax",
        names: { en: "Valid RH NaN HardMax" },
        unclipped_rh_pct: [65, 72],
        target_rh_pct: [65, 68],
        hard_max_rh_pct: Number.NaN,
      },
    ];

    // AKF cap enabled at 20h autoflower
    const { host: cappedHost } = renderTab({
      genetics: "autoflower",
      phases,
      activeCtx: makeTentContext({
        autoflower_hours_on: 20,
        carbon_filter_installed: true,
        propagation_dome_used: false,
      }),
    });
    const rows = Array.from(cappedHost.querySelectorAll("table.targets-phase-table tbody tr"));
    expect(rows[0].textContent).toContain("65–68%*");
    // Inverted DLI [18, 12] at 20h -> 167–250
    expect(rows[0].textContent).toContain("167–250");
    // Row 1: target_rh_pct [60, 65] with hard_max 72 capped -> shows 60–65%* and recomputed ppfd_auto (278–417)
    expect(rows[1].textContent).toContain("60–65%*");
    expect(rows[1].textContent).toContain("278–417");
    // Row 2: invalid RH renders "—" without "*" and overflow DLI skips ppfd_auto
    expect(rows[2].querySelector('td[data-label="RH"]')?.textContent?.trim()).toBe("—");
    expect(rows[2].querySelector('td[data-label="PPFD"]')?.textContent?.trim()).toBe("—");
    expect(cappedHost.querySelector("#targets-akf-note")).not.toBeNull();

    // AKF cap disabled via propagation_dome_used: true (carbon_filter_installed omitted -> exercises both override checks)
    // Include FALLBACK_PHASES[0] (finite hard_max_rh_pct) alongside phases[4] (NaN hard_max_rh_pct)
    const { host: uncappedHost } = renderTab({
      genetics: "autoflower",
      phases: [{ ...FALLBACK_PHASES[0] }, phases[2], phases[4]],
      activeCtx: makeTentContext({
        autoflower_hours_on: 18,
        carbon_filter_installed: undefined,
        propagation_dome_used: true,
      }),
    });
    expect(uncappedHost.querySelector("#targets-akf-note")).toBeNull();
    expect(uncappedHost.textContent).toContain("65–72%");

    // Only invalid-RH phase with AKF enabled -> hard_max capped internally, no dangling AKF note in DOM
    const { host: noNoteHost } = renderTab({
      phases: [phases[2]],
      activeCtx: makeTentContext({ carbon_filter_installed: true }),
    });
    expect(noNoteHost.querySelector("#targets-akf-note")).toBeNull();
  });

  it("normalizes inverted and non-finite phase table metrics (temp, photoperiod, RH, VPD, DLI, PPFD)", () => {
    const phases: PhaseReference[] = [
      {
        phase: "inverted_all",
        names: { en: "Inverted All" },
        photoperiod_h: 18.3,
        day_temp_c: [25, 24],
        night_temp_c: [22, 21],
        target_rh_pct: [65, 60],
        hard_max_rh_pct: 68,
        leaf_vpd_kpa: [1.2, 0.8],
        dli_mol_m2_d: [40, 30],
        ppfd_18h: [617, 463],
        ppfd_12h: [926, 694],
        dew_point_spread_c: 2.5,
        default_light_pct: 70,
      },
      {
        phase: "same_after_norm",
        names: { en: "Same Temp" },
        photoperiod_h: 0,
        day_temp_c: [20, 18],
        night_temp_c: [18, 20],
        target_rh_pct: [60, 55],
        hard_max_rh_pct: 62,
        leaf_vpd_kpa: [Number.NaN, 1.0],
        dli_mol_m2_d: [Number.POSITIVE_INFINITY, 20],
        ppfd_18h: [Number.NaN, 400],
        ppfd_12h: [Number.NaN, 500],
        dew_point_spread_c: 3.0,
        default_light_pct: 0,
      },
      {
        phase: "day_only_temp",
        names: { en: "Day Only" },
        photoperiod_h: -2,
        day_temp_c: [24, 25],
        night_temp_c: [Number.NaN, 20],
        target_rh_pct: [50] as unknown as [number, number],
        hard_max_rh_pct: 60,
        leaf_vpd_kpa: null,
        dli_mol_m2_d: null,
        ppfd_18h: null,
        ppfd_12h: null,
        dew_point_spread_c: 3.0,
        default_light_pct: 0,
      },
      {
        phase: "night_only_temp",
        names: { en: "Night Only" },
        photoperiod_h: 25,
        day_temp_c: [Number.NaN, 25],
        night_temp_c: [20, 18],
        target_rh_pct: [50, 55],
        hard_max_rh_pct: 60,
        leaf_vpd_kpa: null,
        dli_mol_m2_d: null,
        ppfd_18h: null,
        ppfd_12h: null,
        dew_point_spread_c: 3.0,
        default_light_pct: 0,
      },
      {
        phase: "no_temp",
        names: { en: "" },
        photoperiod_h: Number.NaN,
        day_temp_c: null as unknown as [number, number],
        night_temp_c: null as unknown as [number, number],
        target_rh_pct: null as unknown as [number, number],
        hard_max_rh_pct: 60,
        leaf_vpd_kpa: null,
        dli_mol_m2_d: null,
        ppfd_18h: null,
        ppfd_12h: null,
        dew_point_spread_c: 3.0,
        default_light_pct: 0,
      },
      {
        phase: "",
        names: {},
        photoperiod_h: 12,
        day_temp_c: [22, 24],
        night_temp_c: [18, 20],
        target_rh_pct: [50, 55],
        hard_max_rh_pct: 60,
        leaf_vpd_kpa: null,
        dli_mol_m2_d: null,
        ppfd_18h: null,
        ppfd_12h: null,
        dew_point_spread_c: 3.0,
        default_light_pct: 50,
      },
    ];

    const { host } = renderTab({ phases, genetics: "photoperiod" });
    const rows = Array.from(host.querySelectorAll("table.targets-phase-table tbody tr"));
    expect(rows.length).toBe(6);

    // Row 0: all inverted bands reordered ascending, photoperiod rounds 24 - 18.3 = 5.7
    expect(rows[0].querySelector(".targets-light-pill")?.textContent?.trim()).toBe("18.3/5.7");
    expect(rows[0].textContent).toContain("24–25 °C");
    expect(rows[0].textContent).toContain("21–22 °C");
    expect(rows[0].textContent).toContain("60–65%");
    expect(rows[0].textContent).toContain("0.80–1.20");
    expect(rows[0].textContent).toContain("30–40");
    expect(rows[0].textContent).toContain("694–926");

    // Row 1: same after normalization renders single temp without dual separator; non-finite VPD/DLI/PPFD -> "—" + is-empty
    expect(rows[1].querySelector(".targets-light-pill")?.textContent?.trim()).toBe("0/24");
    expect(rows[1].querySelector(".targets-dual-val")).toBeNull();
    expect(rows[1].textContent).toContain("18–20 °C");
    expect(rows[1].querySelector('td[data-label="Leaf VPD"]')?.classList.contains("is-empty")).toBe(
      true,
    );
    expect(rows[1].querySelector('td[data-label="DLI"]')?.classList.contains("is-empty")).toBe(
      true,
    );
    expect(rows[1].querySelector('td[data-label="PPFD"]')?.classList.contains("is-empty")).toBe(
      true,
    );

    // Row 2: day-only temp, negative photoperiod -> "—", short RH array -> is-empty
    expect(rows[2].querySelector(".targets-light-pill")?.textContent?.trim()).toBe("—");
    expect(rows[2].querySelector('td[data-label="Temperature"]')?.textContent?.trim()).toBe(
      "24–25 °C",
    );
    expect(rows[2].querySelector('td[data-label="RH"]')?.classList.contains("is-empty")).toBe(true);

    // Row 3: night-only temp, >24 photoperiod -> "—"
    expect(rows[3].querySelector(".targets-light-pill")?.textContent?.trim()).toBe("—");
    expect(rows[3].querySelector('td[data-label="Temperature"]')?.textContent).toContain(
      "18–20 °C",
    );
    expect(
      rows[3].querySelector('td[data-label="Temperature"] ha-icon[icon="mdi:weather-night"]'),
    ).not.toBeNull();

    // Row 4: both temps null -> "—" + is-empty, NaN photoperiod -> "—"
    expect(rows[4].querySelector(".targets-light-pill")?.textContent?.trim()).toBe("—");
    expect(
      rows[4].querySelector('td[data-label="Temperature"]')?.classList.contains("is-empty"),
    ).toBe(true);

    // Row 5: blank phase key falls back to "—" as row name and never falsely matches activePhase
    expect(rows[5].querySelector(".targets-name")?.textContent?.trim()).toBe("—");
    expect(rows[5].classList.contains("row-active")).toBe(false);

    // Row 0 day/night split displays sun and moon icons with accessible screen-reader labels
    const row0TempCell = rows[0].querySelector('td[data-label="Temperature"]');
    assert.ok(row0TempCell);
    expect(row0TempCell.querySelector('ha-icon.is-day[icon="mdi:weather-sunny"]')).not.toBeNull();
    expect(row0TempCell.querySelector('ha-icon.is-night[icon="mdi:weather-night"]')).not.toBeNull();
    const srLabels = Array.from(row0TempCell.querySelectorAll(".kc-sr-only")).map((el) =>
      el.textContent?.trim(),
    );
    expect(srLabels).toEqual(["Day:", "Night:"]);

    // German locale maps temperature header to "Temperatur" and honors custom non-legacy col_temp overrides
    const { host: deHost } = renderTab({ loc: DE_LOCALE, lang: "de" });
    const deHeaders = Array.from(deHost.querySelectorAll("table.targets-phase-table thead th")).map(
      (th) => th.textContent?.trim(),
    );
    expect(deHeaders[2]).toBe("Temperatur");

    const { host: customColHost } = renderTab({
      loc: { ...EN_LOCALE, ui: { ...EN_LOCALE.ui, col_temp: "Canopy Temp" } },
      lang: "en",
    });
    const customHeaders = Array.from(
      customColHost.querySelectorAll("table.targets-phase-table thead th"),
    ).map((th) => th.textContent?.trim());
    expect(customHeaders[2]).toBe("Canopy Temp");
  });

  it("handles lights-off temp targets, explicit null vs omitted manual axes, max_rh_pct bounds, and non-finite/zero live readings", () => {
    // 1. Lights off with empty targets falls back to phase night_temp_c
    const { host: nightDefaultHost } = renderTab({
      activeCtx: makeTentContext({ phase: "early_flower", targets: {}, entities: {} }),
      live: makeLive({ isLightsOn: false, temp: 20.5, rh: 50, vpd: 1.3, dli: -0, ppfd: -0 }),
    });
    const nightDefaultRow = nightDefaultHost.querySelector(
      "table.targets-phase-table tbody tr.row-active",
    );
    assert.ok(nightDefaultRow);
    const tempChip1 = nightDefaultRow.querySelector<HTMLElement>(
      'td[data-label="Temperature"] .targets-live-chip',
    );
    assert.ok(tempChip1);
    expect(tempChip1.classList.contains("badge-ok")).toBe(true);
    expect(tempChip1.getAttribute("title")).toBe("Target: 20.0–21.0 °C");
    // -0 normalized to 0.0 / 0 (never "-0.0")
    expect(nightDefaultRow.textContent).toContain("Live: 0.0 mol/m²/d");
    expect(nightDefaultRow.textContent).not.toContain("-0.0");

    // 2. Lights off with phase missing night_temp_c falls back to dayBand
    const phaseNoNight: PhaseReference = {
      ...FALLBACK_PHASES[5],
      night_temp_c: [Number.NaN, 20],
    };
    const { host: noNightHost } = renderTab({
      phases: [phaseNoNight],
      activeCtx: makeTentContext({ phase: "early_flower", targets: {}, entities: {} }),
      live: makeLive({ isLightsOn: false, temp: 24.5 }),
    });
    const tempChip2 = noNightHost.querySelector<HTMLElement>(
      'td[data-label="Temperature"] .targets-live-chip',
    );
    expect(tempChip2?.getAttribute("title")).toBe("Target: 24.0–25.0 °C");

    // 3. Lights off with explicit night_temp_c: null stays neutral, while valid max_rh_pct gives <= tooltip when rh_pct is null
    const { host: manualNullHost } = renderTab({
      activeCtx: makeTentContext({
        phase: "early_flower",
        targets: {
          day_temp_c: [24, 25],
          night_temp_c: null,
          rh_pct: null,
          max_rh_pct: 60,
          vpd_kpa: [Number.NaN, 1.4],
          dli: [50, 40],
          ppfd: [1100, 900],
        },
        entities: {},
      }),
      live: makeLive({ isLightsOn: false, temp: 30, rh: 55, vpd: 2.5, dli: 45, ppfd: 1000 }),
    });
    const manualRow = manualNullHost.querySelector("table.targets-phase-table tbody tr.row-active");
    assert.ok(manualRow);
    expect(
      manualRow
        .querySelector('td[data-label="Temperature"] .targets-live-chip')
        ?.classList.contains("badge-soft"),
    ).toBe(true);
    const rhManualChip = manualRow.querySelector<HTMLElement>(
      'td[data-label="RH"] .targets-live-chip',
    );
    expect(rhManualChip?.classList.contains("badge-soft")).toBe(true);
    expect(rhManualChip?.getAttribute("title")).toBe("Target: ≤ 60%");
    const dliChip = manualRow.querySelector<HTMLElement>('td[data-label="DLI"] .targets-live-chip');
    expect(dliChip?.classList.contains("badge-ok")).toBe(true);
    expect(dliChip?.getAttribute("title")).toBe("Target: 40–50 mol/m²/d");
    const ppfdChip = manualRow.querySelector<HTMLElement>(
      'td[data-label="PPFD"] .targets-live-chip',
    );
    expect(ppfdChip?.classList.contains("badge-ok")).toBe(true);
    expect(ppfdChip?.getAttribute("title")).toBe("Target: 900–1,100");

    // 4. Invalid max_rh_pct (0) ignored; valid max_rh_pct exceeded forces badge-danger; null ppfd target omits PPFD tooltip
    const { host: badMaxRhHost } = renderTab({
      activeCtx: makeTentContext({
        phase: "early_flower",
        targets: {
          day_temp_c: undefined,
          rh_pct: null,
          max_rh_pct: 0,
          ppfd: null as unknown as [number, number],
        },
        entities: {},
      }),
      live: makeLive({ isLightsOn: true, temp: 24.5, rh: 55, ppfd: 850 }),
    });
    const rhBadMaxChip = badMaxRhHost.querySelector<HTMLElement>(
      'tr.row-active td[data-label="RH"] .targets-live-chip',
    );
    expect(rhBadMaxChip?.classList.contains("badge-soft")).toBe(true);
    expect(rhBadMaxChip?.getAttribute("title")).toBeNull();
    const ppfdNullTargetChip = badMaxRhHost.querySelector<HTMLElement>(
      'tr.row-active td[data-label="PPFD"] .targets-live-chip',
    );
    expect(ppfdNullTargetChip?.classList.contains("badge-soft")).toBe(true);
    expect(ppfdNullTargetChip?.getAttribute("title")).toBeNull();

    // Hard max_rh_pct ceiling exceeded forces badge-danger immediately
    const { host: hardMaxRhHost } = renderTab({
      activeCtx: makeTentContext({
        phase: "early_flower",
        targets: { rh_pct: [48, 62], max_rh_pct: 60 },
        entities: {},
      }),
      live: makeLive({ isLightsOn: true, rh: 61.5 }),
    });
    expect(
      hardMaxRhHost
        .querySelector('tr.row-active td[data-label="RH"] .targets-live-chip')
        ?.classList.contains("badge-danger"),
    ).toBe(true);

    // 5. Non-finite live sensor readings omit live chips cleanly (no "Live: NaN" / "Live: Infinity")
    const { host: nonFiniteLiveHost } = renderTab({
      activeCtx: makeTentContext({ phase: "early_flower" }),
      live: makeLive({
        temp: Number.NaN,
        rh: Number.POSITIVE_INFINITY,
        vpd: Number.NEGATIVE_INFINITY,
        dli: Number.NaN,
        ppfd: Number.POSITIVE_INFINITY,
      }),
    });
    expect(nonFiniteLiveHost.querySelectorAll(".targets-live-chip").length).toBe(0);
    expect(nonFiniteLiveHost.textContent).not.toContain("NaN");
    expect(nonFiniteLiveHost.textContent).not.toContain("Infinity");
  });

  it("normalizes inverted, non-finite, out-of-bounds, and partial substrate VWC, pulse/soak, pH, and EC values", () => {
    const hugeNum = "9".repeat(310);
    const substrates: SubstrateReference[] = [
      // 0: inverted VWC, inverted pH/EC strings
      {
        substrate: "inverted_sub",
        names: { en: "Inverted Sub" },
        veg_vwc_pct: [62, 38],
        flower_vwc_pct: [58, 32],
        pulse_seconds: 20,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "6.8–6.0", ec_veg: "1.5–0.8", ec_flower: "2.0-1.2" } },
      },
      // 1: veg-only VWC, pulse-only duration, runtime tuple pH/EC, identical EC after normalization
      {
        substrate: "veg_only",
        names: { en: "Veg Only" },
        veg_vwc_pct: [40, 55],
        flower_vwc_pct: [Number.NaN, 50],
        pulse_seconds: 15,
        soak_minutes: -5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: {
          en: {
            ph_range: [6.8, 6.0] as unknown as string,
            ec_veg: "1.8–1.2",
            ec_flower: "1.2–1.8",
          },
        },
      },
      // 2: flower-only VWC, soak-only duration, single-value valid EC veg only, out-of-bounds tuple pH
      {
        substrate: "flower_only",
        names: { en: "Flower Only" },
        veg_vwc_pct: [Number.NaN, 50],
        flower_vwc_pct: [35, 50],
        pulse_seconds: Number.NaN,
        soak_minutes: 10,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: {
          en: {
            ph_range: [6.0, 15.0] as unknown as string,
            ec_veg: "1.2",
            ec_flower: "NaN–2.0",
          },
        },
      },
      // 3: both VWC invalid, overflow soak_minutes, EC flower only, inverted negative range pH
      {
        substrate: "overflow_and_bounds",
        names: { en: "Bounds Check" },
        veg_vwc_pct: [Number.NaN, 50],
        flower_vwc_pct: [Number.POSITIVE_INFINITY, 50],
        pulse_seconds: -1,
        soak_minutes: Number.MAX_VALUE,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: {
          en: {
            ph_range: "−0.5–6.5",
            ec_veg: "-1.2",
            ec_flower: "1.6–2.2",
          },
        },
      },
      // 4: overflow numeric strings & single pH > 14 & invalid tuple
      {
        substrate: "overflow_strings",
        names: { en: "Overflow Strings" },
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [40, 60],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: {
          en: {
            ph_range: "15.0",
            ec_veg: `${hugeNum}–2.0`,
            ec_flower: hugeNum,
          },
        },
      },
      // 5: overflow on second range token + bad tuple in ec_veg + missing key in i18n record
      {
        substrate: "second_overflow",
        names: { en: "" },
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [40, 60],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: {
          en: {
            ph_range: "6.0–15.0",
            ec_veg: [Number.NaN, 1.5] as unknown as string,
            ec_flower: `1.0–${hugeNum}`,
          },
        },
      },
      // 6: empty substrate key + valid single pH + descriptive EC + non-string raw field
      {
        substrate: "",
        names: {},
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [40, 60],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: {
          en: {
            ph_range: "6.2",
            ec_veg: "Water / organic",
            ec_flower: 123 as unknown as string,
          },
        },
      },
      // 7: partial i18n omitting ec_veg/ec_flower
      {
        substrate: "ph_only_sub",
        names: { en: "pH Only Sub" },
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [40, 60],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "5.8–6.2" } },
      },
      // 8: partial i18n omitting ph_range
      {
        substrate: "ec_only_sub",
        names: { en: "EC Only Sub" },
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [40, 60],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ec_veg: "1.0–1.5" } },
      },
    ];

    const { host } = renderTab({ substrates });
    const rows = Array.from(host.querySelectorAll("table.targets-sub-table tbody tr"));
    expect(rows.length).toBe(9);

    // Row 0: inverted VWC, pH, EC normalized ascending
    expect(rows[0].textContent).toContain("38–62%");
    expect(rows[0].textContent).toContain("32–58%");
    expect(rows[0].textContent).toContain("6.0–6.8");
    expect(rows[0].textContent).toContain("0.8–1.5");
    expect(rows[0].textContent).toContain("1.2–2.0");

    // Row 1: veg-only VWC, pulse-only duration, tuple pH normalized, identical normalized EC rendered once
    expect(rows[1].querySelector('td[data-label="Veg / Flower VWC"]')?.textContent).toContain(
      "40–55%",
    );
    expect(rows[1].querySelector('td[data-label="Pulse / Soak"]')?.textContent?.trim()).toBe(
      "15 s / —",
    );
    expect(rows[1].querySelector('td[data-label="pH"]')?.textContent?.trim()).toBe("6.0–6.8");
    expect(rows[1].querySelector('td[data-label="EC (mS/cm)"]')?.textContent?.trim()).toBe(
      "1.2–1.8",
    );

    // Row 2: flower-only VWC, soak-only duration, out-of-bounds pH -> is-empty, veg-only single EC
    expect(rows[2].querySelector('td[data-label="Veg / Flower VWC"]')?.textContent).toContain(
      "35–50%",
    );
    expect(rows[2].querySelector('td[data-label="Pulse / Soak"]')?.textContent?.trim()).toBe(
      "— / 10 min",
    );
    expect(rows[2].querySelector('td[data-label="pH"]')?.classList.contains("is-empty")).toBe(true);
    expect(rows[2].querySelector('td[data-label="EC (mS/cm)"]')?.textContent).toContain("Veg 1.2");

    // Row 3: invalid VWC & pulse/soak -> is-empty; negative pH -> is-empty; flower-only EC
    expect(
      rows[3].querySelector('td[data-label="Veg / Flower VWC"]')?.classList.contains("is-empty"),
    ).toBe(true);
    expect(
      rows[3].querySelector('td[data-label="Pulse / Soak"]')?.classList.contains("is-empty"),
    ).toBe(true);
    expect(rows[3].querySelector('td[data-label="pH"]')?.classList.contains("is-empty")).toBe(true);
    expect(rows[3].querySelector('td[data-label="EC (mS/cm)"]')?.textContent).toContain(
      "Flower 1.6–2.2",
    );

    // Row 4 & 5: overflow / >14 pH rejected cleanly -> "—" + is-empty
    expect(rows[4].querySelector('td[data-label="pH"]')?.classList.contains("is-empty")).toBe(true);
    expect(
      rows[4].querySelector('td[data-label="EC (mS/cm)"]')?.classList.contains("is-empty"),
    ).toBe(true);
    expect(rows[5].querySelector('td[data-label="pH"]')?.classList.contains("is-empty")).toBe(true);
    expect(
      rows[5].querySelector('td[data-label="EC (mS/cm)"]')?.classList.contains("is-empty"),
    ).toBe(true);

    // Row 6: empty substrate key falls back to "—", single pH 6.2 & descriptive text preserved
    expect(rows[6].querySelector(".targets-name")?.textContent?.trim()).toBe("—");
    expect(rows[6].querySelector('td[data-label="pH"]')?.textContent?.trim()).toBe("6.2");
    expect(rows[6].querySelector('td[data-label="EC (mS/cm)"]')?.textContent).toContain(
      "Water / organic",
    );

    // Row 7 & 8: partial substrate i18n objects omit missing pH or EC fields cleanly
    expect(rows[7].querySelector('td[data-label="pH"]')?.textContent?.trim()).toBe("5.8–6.2");
    expect(
      rows[7].querySelector('td[data-label="EC (mS/cm)"]')?.classList.contains("is-empty"),
    ).toBe(true);
    expect(rows[8].querySelector('td[data-label="pH"]')?.classList.contains("is-empty")).toBe(true);
    expect(rows[8].querySelector('td[data-label="EC (mS/cm)"]')?.textContent).toContain(
      "Veg 1.0–1.5",
    );
  });
});

describe("field_guide/tabs/targets.ts active entries, deviations, checklist, empty/malformed inputs, and XSS", () => {
  it("falls back to activePhase and multiple activeCtx.substrates when active_entries is empty, and handles unnamed multi-tent entries", () => {
    // Empty active_entries: [] must NOT hide active_phase / activeCtx.substrates highlights
    const { host: emptyEntriesHost } = renderTab({
      config: { active_entries: [], active_phase: "curing", active_substrate: "living_soil" },
      activeCtx: makeTentContext({
        phase: "curing",
        substrates: ["", "standard_soil", "coco_rockwool"],
      }),
    });
    const activePhaseRows = emptyEntriesHost.querySelectorAll(
      "table.targets-phase-table tbody tr.row-active",
    );
    expect(activePhaseRows.length).toBe(1);
    expect(activePhaseRows[0].textContent).toContain("Curing");
    const activeSubRows = emptyEntriesHost.querySelectorAll(
      "table.targets-sub-table tbody tr.row-active",
    );
    expect(activeSubRows.length).toBe(2);
    // Curing auto-opens checklist when checklistOpen is omitted
    const curingDetails = emptyEntriesHost.querySelector<HTMLDetailsElement>(
      "details.targets-checklist",
    );
    expect(curingDetails?.open).toBe(true);
    expect(curingDetails?.classList.contains("is-active")).toBe(true);

    // Fallback to config.active_substrate when activeCtx is absent
    const { host: configSubHost } = renderTab({
      config: { active_phase: "drying", active_substrate: "living_soil" },
      activeCtx: null,
    });
    const livingSoilRow = configSubHost.querySelector(
      "table.targets-sub-table tbody tr.row-active",
    );
    expect(livingSoilRow?.textContent).toContain("Living soil");

    // Multi-tent entries where matched entry has blank name falls back to plain Active badge (no trailing "· ")
    const { host: unnamedMultiHost } = renderTab({
      config: {
        active_entries: [
          { entry_id: "a", name: "   ", phase: "early_veg", substrates: ["standard_soil"] },
          { entry_id: "b", name: "Tent B", phase: "early_flower", substrates: ["coco_rockwool"] },
        ],
      },
    });
    const vegBadge = unnamedMultiHost.querySelector(
      "table.targets-phase-table tbody tr.row-active .targets-active-pill",
    );
    expect(vegBadge?.textContent?.trim()).toBe("Active");
  });

  it("renders partial deviation records cleanly without orphan separators and skips empty/malformed deviations", () => {
    const config: FieldGuideConfig = {
      active_entries: [
        {
          name: "",
          phase: "early_flower",
          deviations: [
            null as unknown as NonNullable<
              FieldGuideConfig["active_entries"]
            >[number]["deviations"] extends Array<infer T>
              ? T
              : never,
            { key: "empty", i18n: {} },
            { key: "no_i18n" },
            {
              key: "label_only",
              i18n: { en: { label: "Day Temp" } },
            },
            {
              key: "val_and_source",
              i18n: { en: { configured: "26 °C", source: "Custom recipe" } },
            },
            {
              key: "rec_only",
              i18n: { en: { recommended: "24 °C" } },
            },
          ],
        },
        {
          name: "Only Empty Devs",
          phase: "early_veg",
          deviations: [{ key: "blank", i18n: { en: { label: "   " } } }],
        },
      ],
    };

    const { host } = renderTab({ config });
    const devBox = host.querySelector(".deviations-box");
    assert.ok(devBox);
    // Second entry had only blank deviations -> omitted; first entry had blank tent name -> no .deviation-tent
    expect(devBox.querySelectorAll(".deviation-group").length).toBe(1);
    expect(devBox.querySelector(".deviation-tent")).toBeNull();

    const items = Array.from(devBox.querySelectorAll(".targets-dev-item"));
    expect(items.length).toBe(3);

    expect(items[0].querySelector(".targets-dev-label")?.textContent).toBe("Day Temp");
    expect(items[0].querySelector(".targets-dev-val")).toBeNull();
    expect(items[0].querySelector(".targets-dev-meta")).toBeNull();

    expect(items[1].querySelector(".targets-dev-label")).toBeNull();
    expect(items[1].querySelector(".targets-dev-val")?.textContent).toBe("26 °C");
    expect(items[1].querySelector(".targets-dev-meta")?.textContent).toBe("Custom recipe");

    expect(items[2].querySelector(".targets-dev-main")).toBeNull();
    expect(items[2].querySelector(".targets-dev-meta")?.textContent).toBe("rec. 24 °C");
  });

  it("handles unknown phaseMetric, checklist formatting edge cases, and empty/malformed top-level inputs", () => {
    // Unknown phaseMetric falls back to "vpd"
    const customLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      decimal_sep: "",
      docs_lang: "",
      number_locale: "de-DE",
      ui: {
        ...EN_LOCALE.ui,
        drying_checklist_note: "",
        drying_checklist_items: [
          "Lead only:",
          ": Leading colon item",
          "Plain item without any colon separator",
          "   ",
        ],
      },
    };
    const { host: checklistHost } = renderTab({
      loc: customLoc,
      lang: "",
      phaseMetric: "invalid_metric" as PhaseChartMetric,
    });
    expect(
      checklistHost.querySelector('[data-chart-metric="vpd"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(checklistHost.querySelector(".targets-check-note")).toBeNull();
    const checkItems = Array.from(checklistHost.querySelectorAll(".targets-check-item"));
    expect(checkItems.length).toBe(3);
    expect(checkItems[0].querySelector(".targets-check-text")?.textContent?.trim()).toBe(
      "Lead only:",
    );
    expect(checkItems[1].querySelector("strong")).toBeNull();
    expect(checkItems[1].querySelector(".targets-check-text")?.textContent?.trim()).toBe(
      ": Leading colon item",
    );
    expect(checkItems[2].querySelector("strong")).toBeNull();

    // Empty phases & empty substrates with valid extraLiveBar renders only extraLiveBar inside .targets-section
    const { host: extraOnlyHost } = renderTab({
      phases: [],
      substrates: [],
      activeCtx: makeTentContext(),
      live: makeLive({ dpSpread: 4.5 }),
    });
    expect(extraOnlyHost.querySelector('[data-chart-slot="phase-profile"]')).toBeNull();
    expect(extraOnlyHost.querySelector("table.targets-phase-table")).toBeNull();
    expect(extraOnlyHost.querySelector("table.targets-sub-table")).toBeNull();
    expect(extraOnlyHost.querySelector('[data-live-slot="targets-extra"]')).not.toBeNull();

    // Completely nullish/malformed inputs render gracefully with built-in English fallbacks and zero throws
    const { host: malformedHost } = renderTab({
      loc: null as unknown as FieldGuideLocale,
      lang: "",
      config: null as unknown as FieldGuideConfig,
      phases: null as unknown as PhaseReference[],
      substrates: null as unknown as SubstrateReference[],
      activeCtx: null,
      live: null,
      liveEntries: null as unknown as TargetsTabArgs["liveEntries"],
    });
    expect(malformedHost.querySelector(".targets-section")).toBeNull();
    expect(malformedHost.querySelector(".targets-check-title")?.textContent).toBe(
      "Quick 60/60 drying & curing checklist",
    );
    expect(malformedHost.querySelector("ol.targets-check-list")).toBeNull();

    // Non-record loc.ui with English fallback decimal separator "."
    const { host: strippedUiHost } = renderTab({
      loc: { docs_lang: "en", ui: null as unknown as FieldGuideLocale["ui"] } as FieldGuideLocale,
      lang: "",
      phases: [],
      substrates: [],
      activeCtx: makeTentContext(),
      live: makeLive(),
    });
    expect(strippedUiHost.querySelector('[data-live-slot="targets-extra"]')).toBeNull();
  });

  it("escapes HTML/script injection payloads across tent names, deviations, phases, substrates, and checklist items", () => {
    const xss = '<img src=x onerror="alert(1)"><script>window.__xss=1</script>';
    const xssLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: {
        ...EN_LOCALE.ui,
        drying_checklist_title: `Checklist ${xss}`,
        drying_checklist_note: `Note ${xss}`,
        drying_checklist_items: [`Lead ${xss}: Body ${xss}`],
      },
    };
    const xssPhases: PhaseReference[] = [{ ...FALLBACK_PHASES[0], names: { en: `Phase ${xss}` } }];
    const xssSubstrates: SubstrateReference[] = [
      {
        ...FALLBACK_SUBSTRATES[0],
        names: { en: `Sub ${xss}` },
        i18n: { en: { ph_range: xss, ec_veg: xss, ec_flower: xss } },
      },
    ];
    const xssConfig: FieldGuideConfig = {
      active_entries: [
        {
          name: `Tent ${xss}`,
          phase: "seedling",
          substrates: ["standard_soil"],
          deviations: [
            {
              key: "xss",
              i18n: { en: { label: xss, configured: xss, recommended: xss, source: xss } },
            },
          ],
        },
      ],
    };

    const { host } = renderTab({
      loc: xssLoc,
      phases: xssPhases,
      substrates: xssSubstrates,
      config: xssConfig,
      checklistOpen: true,
    });

    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("[onerror]")).toBeNull();
    expect(host.textContent).toContain(`Phase ${xss}`);
    expect(host.textContent).toContain(`Sub ${xss}`);
    expect(host.textContent).toContain(`Tent ${xss}`);
  });
});
