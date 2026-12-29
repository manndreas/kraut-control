/**
 * Comprehensive unit, accessibility, security, and robustness tests for
 * `frontend/src/cards/field_guide/tabs/setup.ts`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  renderSetupTab,
  type SetupTabArgs,
  type SetupTabCallbacks,
  TAB_STYLES,
} from "../src/cards/field_guide/tabs/setup.ts";
import { SETUP_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_setup.ts";
import type { FieldGuideLocale, SettingsFinderSource } from "../src/cards/field_guide/types.ts";
import type { SetupAdvisorReport } from "../src/types.ts";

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

const RECIPES_URL = "https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md";
const GITHUB_DOCS_BASE = "https://github.com/manndreas/kraut-control/blob/main/docs/guide";

function makeCallbacks(overrides: Partial<SetupTabCallbacks> = {}): SetupTabCallbacks {
  return {
    onScrollToRecommendation: vi.fn(),
    onToggleSettingsFinder: vi.fn(),
    onSettingsQueryInput: vi.fn(),
    onClearSettingsQuery: vi.fn(),
    onSelectSettingsSource: vi.fn(),
    onOpenSettingsHub: vi.fn(),
    onOpenChapter: vi.fn(),
    ...overrides,
  };
}

function makeSampleReport(overrides: Partial<SetupAdvisorReport> = {}): SetupAdvisorReport {
  return {
    entry_id: "entry_1",
    status_entity_id: "sensor.main_tent_status",
    growbox: "Main Tent",
    setup_stage: "precision",
    observed_hours: 96,
    warmup_hours: 72,
    warmup_complete: true,
    i18n: {
      en: {
        setup_stage_label: "Precision Autopilot",
        capabilities: [
          {
            subsystem: "light",
            label: "Grow light",
            tier: "variable",
            tier_code: "T4",
            tier_label: "Variable / Loop",
            importance: "core",
            importance_label: "Core",
            advisor_status: "",
            detail: "Dimmer + PPFD",
          },
          {
            subsystem: "safety_sensors",
            label: "Safety & Sensors",
            tier: "passive",
            tier_code: "T1",
            tier_label: "Monitor only",
            importance: "core",
            importance_label: "Core",
            advisor_status: "bottleneck",
            recommendation_code: "add_leak_sensor",
            detail: "Temp & RH",
          },
          {
            subsystem: "exhaust",
            label: "Exhaust",
            tier: "stepped",
            tier_code: "T3",
            tier_label: "Stepped",
            importance: "high",
            importance_label: "High",
            advisor_status: "bottleneck",
            recommendation_code: "upgrade_fan",
            detail: "",
          },
          {
            subsystem: "heating",
            label: "Heating",
            tier: "none",
            tier_code: "T0",
            tier_label: "Not configured",
            importance: "situational",
            importance_label: "Situational",
            advisor_status: "room_ok",
            advisor_status_label: "Not needed for your room",
            detail: "",
          },
          {
            subsystem: "co2",
            label: "CO₂",
            tier: "none",
            tier_code: "T0",
            tier_label: "Not configured",
            importance: "not_needed",
            importance_label: "Not needed",
            advisor_status: "not_needed",
            advisor_status_label: "Open tent",
            detail: "",
          },
          {
            subsystem: "humidifier",
            label: "Humidifier",
            tier: "on_off",
            tier_code: "T2",
            tier_label: "On / Off",
            importance: "optional",
            importance_label: "Optional",
            advisor_status: "",
            detail: "",
          },
        ],
        recommendations: [
          {
            code: "add_leak_sensor",
            priority: "P0",
            title: "Floor water-leak sensor",
            reason: "Flood cutoff safety",
          },
          {
            code: "upgrade_fan",
            priority: "P1",
            title: "PWM Exhaust Controller",
            reason: "Smoother VPD tracking",
          },
        ],
      },
      de: {
        setup_stage_label: "Präzisions-Autopilot",
        capabilities: [
          {
            subsystem: "safety_sensors",
            label: "Sicherheit & Sensoren",
            tier: "passive",
            tier_code: "T1",
            tier_label: "Nur Messung",
            importance: "core",
            importance_label: "Kern",
            advisor_status: "bottleneck",
            recommendation_code: "add_leak_sensor",
            detail: "Zelt-Temp. & rF",
          },
        ],
        recommendations: [
          {
            code: "add_leak_sensor",
            priority: "P0",
            title: "Boden-Wasserlecksensor",
            reason: "Flut-Notabschaltung",
          },
        ],
      },
    },
    ...overrides,
  };
}

function renderTab(overrides: Partial<SetupTabArgs> = {}): {
  host: HTMLDivElement;
  callbacks: SetupTabCallbacks;
} {
  const callbacks = overrides.callbacks ?? makeCallbacks();
  const loc = "loc" in overrides ? (overrides.loc as FieldGuideLocale) : EN_LOCALE;
  const lang = "lang" in overrides ? (overrides.lang as string) : "en";
  const docsLang = loc?.docs_lang || "en";
  const tpl: TemplateResult = renderSetupTab({
    loc,
    lang,
    reports: [makeSampleReport()],
    recipesUrl: RECIPES_URL,
    docsUrl: (file) => `${GITHUB_DOCS_BASE}/${docsLang}/${file}`,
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

describe("field_guide/tabs/setup.ts exports, semantic landmarks, headings, tables, and Safari list roles", () => {
  it("re-exports SETUP_TAB_STYLES as TAB_STYLES", () => {
    expect(TAB_STYLES).toBe(SETUP_TAB_STYLES);
  });

  it("renders unlabeled <section>, named <article> reports, aria-level headings, sr-only <caption>, scope=col, rowheader, and role=list", () => {
    const { host } = renderTab({
      loc: EN_LOCALE,
      lang: "en",
      reports: [makeSampleReport({ warmup_complete: false, observed_hours: 18, warmup_hours: 72 })],
      settingsFinderOpen: true,
    });

    const section = host.querySelector("section.section-block.setup-workspace");
    assert.ok(section);
    expect(section.getAttribute("aria-label")).toBeNull();
    expect(section.getAttribute("aria-labelledby")).toBeNull();

    const article = host.querySelector<HTMLElement>("article.setup-report");
    assert.ok(article);
    const titleHeading = article.querySelector<HTMLElement>(".setup-report-title");
    assert.ok(titleHeading);
    expect(titleHeading.id).toBe("setup-report-heading-0");
    expect(article.getAttribute("aria-labelledby")).toBe("setup-report-heading-0");
    expect(titleHeading.getAttribute("role")).toBe("heading");
    expect(titleHeading.getAttribute("aria-level")).toBe("3");

    const calloutHeads = Array.from(article.querySelectorAll<HTMLElement>(".setup-callout-head"));
    expect(calloutHeads.length).toBe(2);
    for (const head of calloutHeads) {
      expect(head.getAttribute("role")).toBe("heading");
      expect(head.getAttribute("aria-level")).toBe("4");
    }

    // Safari list semantics preserved on list-style: none lists.
    expect(article.querySelector("ul.setup-rec-list")?.getAttribute("role")).toBe("list");
    expect(host.querySelector("ul.setup-where-list")?.getAttribute("role")).toBe("list");

    // Table caption, column header scope, and rowheader semantics.
    const table = article.querySelector<HTMLTableElement>("table.setup-table");
    assert.ok(table);
    const caption = table.querySelector("caption.kc-sr-only");
    assert.ok(caption);
    expect(caption.textContent).toBe("Main Tent — My Setup & Hardware Advisor");

    const colHeaders = Array.from(table.querySelectorAll("thead th"));
    expect(colHeaders.length).toBe(4);
    for (const th of colHeaders) {
      expect(th.getAttribute("scope")).toBe("col");
    }

    const rowHeaders = Array.from(table.querySelectorAll("tbody td.setup-sub-cell"));
    expect(rowHeaders.length).toBe(6);
    for (const cell of rowHeaders) {
      expect(cell.getAttribute("role")).toBe("rowheader");
    }

    // Generic .tier-legend stays unnamed; Settings Finder <summary> has no nested heading role.
    const legend = host.querySelector(".tier-legend");
    assert.ok(legend);
    expect(legend.getAttribute("aria-label")).toBeNull();
    expect(host.querySelector(".setup-devices-hint")).not.toBeNull();

    const summary = host.querySelector("summary.setup-where-summary");
    assert.ok(summary);
    expect(summary.querySelector('[role="heading"], h1, h2, h3, h4, h5, h6')).toBeNull();

    const searchLandmark = host.querySelector("search");
    assert.ok(searchLandmark);
    expect(searchLandmark.getAttribute("aria-label")).toBe("Where is each setting?");

    expect(host.querySelector("footer.result-footer.setup-footer")).not.toBeNull();
  });

  it("omits empty capability table, hides devices hint when blank, and announces empty reports with role=status", () => {
    const locNoHint: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: { ...EN_LOCALE.ui, setup_devices_hint_body: "   " },
      settings_map: [],
    };
    const { host: emptyHost } = renderTab({ loc: locNoHint, reports: [] });
    const emptyState = emptyHost.querySelector(".kc-empty-state");
    assert.ok(emptyState);
    expect(emptyState.getAttribute("role")).toBe("status");
    expect(emptyState.textContent?.trim()).toBe("No setup analysis available yet.");
    expect(emptyHost.querySelector(".setup-devices-hint")).toBeNull();
    expect(emptyHost.querySelector(".setup-where-box")).toBeNull();

    // Report with empty capabilities omits header-only <table>; identical growbox title deduplicates caption.
    const { host: noCapsHost } = renderTab({
      loc: locNoHint,
      reports: [
        {
          growbox: "My Setup & Hardware Advisor",
          warmup_complete: true,
          observed_hours: 100,
          capabilities: [],
          recommendations: [],
        },
      ],
    });
    expect(noCapsHost.querySelector("table.setup-table")).toBeNull();
    expect(noCapsHost.querySelector(".setup-ok-box")).not.toBeNull();
    expect(noCapsHost.querySelector(".setup-stage-pill")).toBeNull();
  });
});

describe("field_guide/tabs/setup.ts multi-tent scoping priority (entry_id > status_entity_id > name)", () => {
  const reports: SetupAdvisorReport[] = [
    {
      entry_id: "entry_a",
      status_entity_id: "sensor.box_a_status",
      growbox: "Growbox",
      setup_stage: "starter",
      warmup_complete: true,
      i18n: { en: { setup_stage_label: "Stage A", capabilities: [], recommendations: [] } },
    },
    {
      entry_id: "entry_b",
      status_entity_id: "sensor.box_b_status",
      growbox: "Growbox",
      setup_stage: "full",
      warmup_complete: true,
      i18n: { en: { setup_stage_label: "Stage B", capabilities: [], recommendations: [] } },
    },
  ];

  it("matches by entry_id first, then status_entity_id, then growbox name, and falls back to all reports when unmatched", () => {
    // 1) entry_id wins over conflicting status_entity_id
    const { host: byId } = renderTab({
      reports,
      activeEntryId: "entry_b",
      activeStatusEntityId: "sensor.box_a_status",
      activeTentName: "Growbox",
    });
    expect(byId.querySelectorAll("article.setup-report").length).toBe(1);
    expect(byId.textContent).toContain("Stage B");
    expect(byId.textContent).not.toContain("Stage A");

    // 2) status_entity_id resolves identically named growboxes when entry_id is absent (case-insensitive)
    const { host: byStatus } = renderTab({
      reports: reports.map((r) => ({ ...r, entry_id: undefined })),
      activeEntryId: null,
      activeStatusEntityId: "SENSOR.BOX_B_STATUS",
      activeTentName: "Growbox",
    });
    expect(byStatus.querySelectorAll("article.setup-report").length).toBe(1);
    expect(byStatus.textContent).toContain("Stage B");
    expect(byStatus.textContent).not.toContain("Stage A");

    // 3) growbox name fallback when both entry_id and status_entity_id are absent
    const { host: byName } = renderTab({
      reports: [
        { growbox: "Alpha Tent", warmup_complete: true, capabilities: [], recommendations: [] },
        { growbox: "Beta Tent", warmup_complete: true, capabilities: [], recommendations: [] },
      ],
      activeEntryId: null,
      activeStatusEntityId: null,
      activeTentName: "beta tent",
    });
    expect(byName.querySelectorAll("article.setup-report").length).toBe(1);
    expect(byName.querySelector(".setup-report-title")?.textContent?.trim()).toBe("Beta Tent");

    // 4) unmatched tent renders all reports; single report renders without filtering
    const { host: unmatched } = renderTab({
      reports,
      activeEntryId: "nonexistent",
      activeStatusEntityId: "sensor.unknown",
      activeTentName: "Other",
    });
    expect(unmatched.querySelectorAll("article.setup-report").length).toBe(2);
  });
});

describe("field_guide/tabs/setup.ts WCAG 2.5.3 Label in Name, recommendations, and bottleneck edge cases", () => {
  it("prefixes every .setup-rec-link aria-label with exact visible text in EN and DE and disambiguates rows cleanly", () => {
    // EN with distinct, identical, sub-only, rec-only, and neither-context rows.
    const report: SetupAdvisorReport = {
      growbox: "Test Tent",
      warmup_complete: true,
      capabilities: [
        {
          subsystem: "exhaust",
          label: "Exhaust",
          tier: "stepped",
          importance: "high",
          advisor_status: "bottleneck",
          recommendation_code: "rec_distinct",
        },
        {
          subsystem: "dehumidifier",
          label: "Dehumidifier",
          tier: "none",
          importance: "high",
          advisor_status: "bottleneck",
          recommendation_code: "rec_same",
        },
        {
          subsystem: "heater",
          label: "Heater",
          tier: "none",
          importance: "situational",
          advisor_status: "bottleneck",
          recommendation_code: "rec_no_title",
        },
        {
          subsystem: "",
          label: "",
          tier: "none",
          importance: "core",
          advisor_status: "bottleneck",
          recommendation_code: "rec_only_title",
        },
        {
          subsystem: "",
          label: "",
          tier: "none",
          importance: "optional",
          advisor_status: "bottleneck",
          recommendation_code: "rec_neither",
        },
        {
          subsystem: "orphan",
          label: "Orphan Row",
          tier: "none",
          importance: "optional",
          advisor_status: "bottleneck",
          advisor_status_label: "Pending review",
          recommendation_code: "does_not_exist",
        },
        {
          subsystem: "orphan_quiet",
          label: "Orphan Quiet",
          tier: "none",
          importance: "optional",
          advisor_status: "bottleneck",
          recommendation_code: "missing_no_label",
        },
      ],
      recommendations: [
        {
          code: "rec_distinct",
          priority: "P0",
          title: "PWM Exhaust Controller",
          reason: "Safety + VPD",
        },
        {
          code: "rec_same",
          priority: "P1",
          title: "dehumidifier",
          reason: "Humidity spike",
        },
        {
          code: "rec_no_title",
          priority: "P2",
          title: "",
          reason: "Cold nights",
        },
        {
          code: "rec_only_title",
          priority: "",
          title: "Smart Valve",
          reason: "",
        },
        {
          code: "rec_neither",
          priority: "P3",
          title: "",
          reason: "Note",
        },
      ],
    };

    const { host, callbacks } = renderTab({
      loc: EN_LOCALE,
      lang: "en",
      reports: [report],
      highlightedRecId: "rec-0-rec_distinct",
    });

    const recButtons = Array.from(
      host.querySelectorAll<HTMLButtonElement>("button.setup-rec-link"),
    );
    expect(recButtons.length).toBe(5);

    expect(recButtons[0].getAttribute("aria-label")).toBe(
      "See recommendation — Exhaust: PWM Exhaust Controller",
    );
    expect(recButtons[0].classList.contains("is-danger")).toBe(true);
    expect(recButtons[1].getAttribute("aria-label")).toBe("See recommendation — Dehumidifier");
    expect(recButtons[1].classList.contains("is-danger")).toBe(false);
    expect(recButtons[2].getAttribute("aria-label")).toBe("See recommendation — Heater");
    expect(recButtons[3].getAttribute("aria-label")).toBe("See recommendation — Smart Valve");
    // Neither subsystem nor recommendation title -> omit redundant aria-label.
    expect(recButtons[4].getAttribute("aria-label")).toBeNull();

    for (const btn of recButtons) {
      const visible = normalizeWs(btn.textContent);
      const aria = btn.getAttribute("aria-label");
      if (aria !== null) {
        expect(normalizeWs(aria).startsWith(visible)).toBe(true);
      }
    }

    // Clicking invokes onScrollToRecommendation with matching DOM id.
    recButtons[0].click();
    expect(callbacks.onScrollToRecommendation).toHaveBeenCalledWith("rec-0-rec_distinct");
    expect(host.querySelector("#rec-0-rec_distinct")?.classList.contains("is-highlighted")).toBe(
      true,
    );

    // Recommendation without priority omits empty .setup-prio-badge chip.
    expect(host.querySelector("#rec-0-rec_only_title .setup-prio-badge")).toBeNull();

    // Orphan recommendation_code never renders a dead scroll button, falls back to note if present.
    expect(host.querySelector('[data-scroll-rec*="does_not_exist"]')).toBeNull();
    expect(host.querySelector(".setup-row-note")?.textContent).toBe("Pending review");

    // DE locale uses German dash separator (` – `) and exact visible DE prefix.
    const { host: deHost } = renderTab({
      loc: DE_LOCALE,
      lang: "de",
      reports: [makeSampleReport()],
    });
    const deBtn = deHost.querySelector<HTMLButtonElement>("button.setup-rec-link");
    assert.ok(deBtn);
    expect(deBtn.getAttribute("aria-label")).toBe(
      "Zur Empfehlung – Sicherheit & Sensoren: Boden-Wasserlecksensor",
    );
    expect(
      normalizeWs(deBtn.getAttribute("aria-label")).startsWith(normalizeWs(deBtn.textContent)),
    ).toBe(true);
  });

  it("handles duplicate/blank/spaced recommendation codes with unique IDs and P0/P1/P2 status pill tones", () => {
    const dupReport: SetupAdvisorReport = {
      growbox: "Info Tent",
      warmup_complete: true,
      capabilities: [
        {
          subsystem: "fan",
          label: "Fan",
          tier: "on_off",
          importance: "high",
          advisor_status: "bottleneck",
          recommendation_code: "fan code",
        },
      ],
      recommendations: [
        { code: "fan code", priority: "P2", title: "Tip One", reason: "First" },
        { code: "fan code", priority: "P3", title: "Tip Dup", reason: "Second" },
        { code: "", priority: "P3", title: "Blank A", reason: "" },
        { code: "", priority: "P3", title: "Blank B", reason: "" },
      ],
    };
    const { host } = renderTab({ reports: [dupReport] });

    const items = Array.from(host.querySelectorAll<HTMLElement>(".setup-rec-item"));
    const ids = items.map((el) => el.id);
    expect(ids).toEqual(["rec-0-fan_code", "rec-0-fan_code-1", "rec-0-item-2", "rec-0-item-3"]);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) {
      expect(/\s/.test(id)).toBe(false);
    }

    // P2/P3-only recommendations use info tone for both callout and header status pill.
    expect(host.querySelector(".setup-rec-box.is-info")).not.toBeNull();
    const pill = host.querySelector(".setup-header-badges .setup-pill");
    expect(pill?.classList.contains("badge-info")).toBe(true);
    expect(pill?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:lightbulb-on-outline");
    expect(host.querySelector('[data-scroll-rec="rec-0-fan_code"]')).not.toBeNull();

    // P1-only recommendation uses warn tone and singular count label.
    const { host: p1Host } = renderTab({
      reports: [
        {
          growbox: "Warn Tent",
          warmup_complete: true,
          capabilities: [],
          recommendations: [{ code: "r1", priority: "P1", title: "Upgrade", reason: "Because" }],
        },
      ],
    });
    const p1Pill = p1Host.querySelector(".setup-header-badges .setup-pill");
    expect(p1Pill?.classList.contains("badge-warn")).toBe(true);
    expect(p1Pill?.textContent?.trim()).toBe("1 recommendation");
  });
});

describe("field_guide/tabs/setup.ts prototype safety, locale resolution, and numeric guards", () => {
  it("blocks Object.prototype lookups on report i18n, badges, icons, tier labels, and Settings Finder sources", () => {
    const protoReport = {
      growbox: "Proto Tent",
      setup_stage: "constructor",
      observed_hours: 12,
      warmup_hours: 72,
      warmup_complete: true,
      i18n: {
        en: {
          setup_stage_label: "Safe English Stage",
          capabilities: [
            {
              subsystem: "sub1",
              label: "Proto Tier Row",
              tier: "toString",
              tier_label: "",
              importance: "__proto__",
              importance_label: "",
            },
            {
              subsystem: "sub2",
              label: "Blank Tier Row",
              tier: "",
              tier_label: "",
              importance: "hasOwnProperty",
              importance_label: "",
            },
            {
              subsystem: "sub3",
              label: "Known None Fallback",
              tier: "none",
              tier_label: "",
              importance: "optional",
              importance_label: "Optional",
            },
          ],
          recommendations: [
            { code: "p1", priority: "toString", title: "Proto Prio", reason: "Check" },
          ],
        },
      },
    } as unknown as SetupAdvisorReport;

    for (const protoLang of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
      const { host } = renderTab({ lang: protoLang, reports: [protoReport] });
      expect(host.textContent).toContain("Safe English Stage");
      expect(host.textContent).not.toContain("[native code]");
    }

    const { host } = renderTab({
      loc: {
        ...EN_LOCALE,
        ui: {
          ...EN_LOCALE.ui,
          setup_tiers: {
            ...EN_LOCALE.ui.setup_tiers,
            none: "  ",
          },
          setup_where_sources: {
            ...EN_LOCALE.ui.setup_where_sources,
            dashboard: "",
          },
        },
        settings_map: [
          {
            id: "proto_src",
            topic: "Proto Source Item",
            source: "toString" as unknown as SettingsFinderSource,
            path: "Path A",
            examples: "Ex A",
            effect: "Immediate",
          },
        ],
      },
      lang: "en",
      reports: [protoReport],
      settingsFinderOpen: true,
    });

    expect(host.querySelector(".setup-stage-pill.badge-tier-0")).not.toBeNull();
    expect(host.querySelector(".setup-prio-badge.badge-soft")).not.toBeNull();
    expect(host.querySelectorAll(".imp-optional").length).toBe(3);
    expect(host.querySelectorAll('ha-icon[data-imp-icon="optional"]').length).toBe(3);
    // Known tier "none" with blank locale override falls back to default "Not configured";
    // unknown tier "toString" renders raw tier text; blank tier renders "—".
    const badges = Array.from(host.querySelectorAll(".setup-tier-badge")).map((el) =>
      el.textContent?.trim(),
    );
    expect(badges).toEqual(["toString", "—", "Not configured"]);
    // Corrupt source `"toString"` normalizes to dashboard with default fallback label.
    expect(host.querySelector(".setup-where-source.src-dashboard")?.textContent?.trim()).toBe(
      "Dashboard",
    );
  });

  it("resolves regional/uppercase language tags (DE, de-DE, de_AT) and non-record i18n entries cleanly", () => {
    const { host: upperDe } = renderTab({
      loc: DE_LOCALE,
      lang: "DE",
      reports: [
        makeSampleReport({ warmup_complete: false, observed_hours: 12.5, warmup_hours: 72 }),
      ],
    });
    expect(upperDe.textContent).toContain("Präzisions-Autopilot");
    expect(upperDe.querySelector(".setup-warmup-stat")?.textContent?.trim()).toBe(
      "12,5 / 72\u00a0Std. (17\u00a0%)",
    );

    const { host: regionalDe } = renderTab({
      loc: DE_LOCALE,
      lang: "de_AT",
      reports: [makeSampleReport()],
    });
    expect(regionalDe.textContent).toContain("Präzisions-Autopilot");

    // Non-record i18n value falls through cleanly to en, then top-level report fields.
    const partialI18n = {
      growbox: "Top Fallback",
      setup_stage_label: "Top Stage",
      warmup_complete: true,
      i18n: { de: null, en: "not-a-record" },
      capabilities: [],
      recommendations: [],
    } as unknown as SetupAdvisorReport;
    const { host: fallbackHost } = renderTab({ lang: "de", reports: [partialI18n] });
    expect(fallbackHost.textContent).toContain("Top Stage");

    // Empty lang with populated i18n falls straight through to i18n.en.
    const { host: emptyLangI18n } = renderTab({
      loc: { ...EN_LOCALE, docs_lang: "", number_locale: "" },
      lang: "",
      reports: [makeSampleReport()],
    });
    expect(emptyLangI18n.textContent).toContain("Precision Autopilot");
  });

  it("guards non-finite, negative, boolean, string, -0, zero, and overflow warmup hours and unknown placeholders", () => {
    const badCases: Array<{
      observed: unknown;
      warmup: unknown;
      complete: unknown;
      expectedStat: string;
      expectedPct: string;
    }> = [
      {
        observed: Number.NaN,
        warmup: Number.POSITIVE_INFINITY,
        complete: "false",
        expectedStat: "0.0 / 72 h (0%)",
        expectedPct: "0",
      },
      {
        observed: -5,
        warmup: -10,
        complete: false,
        expectedStat: "0.0 / 72 h (0%)",
        expectedPct: "0",
      },
      {
        observed: -0,
        warmup: 0,
        complete: false,
        expectedStat: "0.0 / 0 h (0%)",
        expectedPct: "0",
      },
      {
        observed: "18.5",
        warmup: "72",
        complete: false,
        expectedStat: "18.5 / 72 h (26%)",
        expectedPct: "26",
      },
      {
        observed: "-0",
        warmup: "bad",
        complete: false,
        expectedStat: "0.0 / 72 h (0%)",
        expectedPct: "0",
      },
      {
        observed: true,
        warmup: false,
        complete: false,
        expectedStat: "0.0 / 72 h (0%)",
        expectedPct: "0",
      },
      {
        observed: 150,
        warmup: 72,
        complete: false,
        expectedStat: "150.0 / 72 h (100%)",
        expectedPct: "100",
      },
      {
        observed: 1e308,
        warmup: 1e-308,
        complete: false,
        expectedStat: "1e+308 / 0 h (100%)",
        expectedPct: "100",
      },
    ];

    for (const c of badCases) {
      const rep = {
        growbox: "Guard Tent",
        observed_hours: c.observed,
        warmup_hours: c.warmup,
        warmup_complete: c.complete,
        capabilities: [],
        recommendations: [],
      } as unknown as SetupAdvisorReport;
      const { host } = renderTab({ reports: [rep] });
      const pb = host.querySelector<HTMLElement>('[role="progressbar"]');
      assert.ok(pb);
      expect(pb.getAttribute("aria-valuenow")).toBe(c.expectedPct);
      expect(pb.getAttribute("aria-valuetext")).toBe(c.expectedStat);
      expect(pb.getAttribute("aria-valuetext")).not.toContain("NaN");
      expect(pb.getAttribute("aria-valuetext")).not.toContain("Infinity");
      expect(pb.querySelector<HTMLElement>(".setup-progress-fill")?.getAttribute("style")).toBe(
        `width:${c.expectedPct}%`,
      );
    }

    // Unknown placeholder stays literal in interpolate() without throwing.
    const { host: tplHost } = renderTab({
      loc: {
        ...EN_LOCALE,
        ui: {
          ...EN_LOCALE.ui,
          setup_status_warmup: "Warmup {observed}/{warmup} ({keep_literal})",
        },
      },
      reports: [
        {
          growbox: "Placeholder Tent",
          observed_hours: 10,
          warmup_hours: 72,
          warmup_complete: false,
          capabilities: [],
          recommendations: [],
        },
      ],
    });
    expect(tplHost.querySelector(".setup-pill")?.textContent?.trim()).toBe(
      "Warmup 10.0/72 ({keep_literal})",
    );
  });
});

describe("field_guide/tabs/setup.ts fail-closed URL sanitization and footer handling", () => {
  it("enforces fail-closed external link sanitization on recipesUrl and docsUrl and omits empty footers", () => {
    const unsafeRecipesUrls = [
      "",
      "   ",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//evil.example/recipes.md",
      "/relative/recipes.md",
      "https://example.com/docs/../../secret.md",
      "https://example.com/ok\u0000",
      null as unknown as string,
    ];

    for (const badUrl of unsafeRecipesUrls) {
      const { host } = renderTab({
        recipesUrl: badUrl,
        callbacks: makeCallbacks({ onOpenChapter: undefined }),
      });
      // Recipes link omitted; Ch 00 external link remains valid and safe.
      const links = Array.from(host.querySelectorAll<HTMLAnchorElement>("footer.setup-footer a"));
      expect(links.length).toBe(1);
      expect(links[0].getAttribute("href")).toBe(
        `${GITHUB_DOCS_BASE}/en/00-planning-and-setup-basics.md`,
      );
      expect(links[0].getAttribute("target")).toBe("_blank");
      expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
      expect(
        normalizeWs(links[0].getAttribute("aria-label")).startsWith(
          normalizeWs(links[0].textContent),
        ),
      ).toBe(true);
    }

    // Poisoned chapters[0].file fails closed even when onOpenChapter is provided.
    const badCh00Files = [
      "../00-evil.md",
      "/etc/passwd",
      "//evil.example/00-x.md",
      "javascript:00-evil",
      "00-ok.md?next=evil",
      "00-ok.md with space",
      "00-ok.md\u0000",
    ];
    for (const badFile of badCh00Files) {
      const { host } = renderTab({
        loc: {
          ...EN_LOCALE,
          chapters: [{ num: "00", title: "Bad", file: badFile }],
        },
        recipesUrl: "javascript:alert(1)",
      });
      expect(host.querySelector("footer.setup-footer")).toBeNull();
    }

    // Valid safe ch00 file without leading NN- prefix falls back to external docsUrl link.
    const { host: nonNumHost } = renderTab({
      loc: {
        ...EN_LOCALE,
        chapters: [{ num: "00", title: "Overview", file: "setup-overview.md#start" }],
      },
    });
    const nonNumLinks = Array.from(
      nonNumHost.querySelectorAll<HTMLAnchorElement>("footer.setup-footer a"),
    );
    expect(nonNumLinks.length).toBe(2);
    expect(nonNumLinks[1].getAttribute("href")).toBe(
      `${GITHUB_DOCS_BASE}/en/setup-overview.md#start`,
    );

    // Blank chapters[0].file falls back to the default Chapter 00 filename.
    const { host: blankChFileHost } = renderTab({
      loc: {
        ...EN_LOCALE,
        chapters: [{ num: "00", title: "Blank", file: "   " }],
      },
      callbacks: makeCallbacks({ onOpenChapter: undefined }),
    });
    const blankChLinks = Array.from(
      blankChFileHost.querySelectorAll<HTMLAnchorElement>("footer.setup-footer a"),
    );
    expect(blankChLinks[1]?.getAttribute("href")).toBe(
      `${GITHUB_DOCS_BASE}/en/00-planning-and-setup-basics.md`,
    );

    // Internal chapter link invokes onOpenChapter("00") on click.
    const { host: internalHost, callbacks: internalCbs } = renderTab();
    const chBtn = internalHost.querySelector<HTMLButtonElement>('button[data-open-chapter="00"]');
    assert.ok(chBtn);
    chBtn.click();
    expect(internalCbs.onOpenChapter).toHaveBeenCalledWith("00");

    // Unsafe/throwing/non-function docsUrl fails closed; when recipesUrl also invalid, footer is omitted.
    const unsafeDocResolvers: Array<((file: string) => string) | undefined> = [
      () => "javascript:alert(1)",
      () => "//evil.example/00-planning.md",
      () => `${GITHUB_DOCS_BASE}/en/../../evil.md`,
      () => {
        throw new Error("docsUrl boom");
      },
      undefined,
    ];
    for (const resolver of unsafeDocResolvers) {
      const { host } = renderTab({
        recipesUrl: "javascript:alert(1)",
        docsUrl: resolver as unknown as (file: string) => string,
        callbacks: makeCallbacks({ onOpenChapter: undefined }),
      });
      expect(host.querySelector("footer.setup-footer")).toBeNull();
    }
  });
});

describe("field_guide/tabs/setup.ts Settings Finder search, source filters, Escape UX, and callbacks", () => {
  it("handles disclosure toggle, open hub CTA, search input/clear, source toggle, and empty reset", () => {
    const { host, callbacks } = renderTab({
      loc: EN_LOCALE,
      settingsFinderOpen: true,
      settingsFinderQuery: "   ",
      settingsFinderSource: null,
    });

    // Whitespace-only query keeps all 15 entries while exposing clear button.
    expect(host.querySelectorAll(".setup-where-item").length).toBe(15);
    expect(host.querySelector("[data-where-clear]")).not.toBeNull();

    // Summary click prevents native toggle and delegates to onToggleSettingsFinder(false).
    const summary = host.querySelector<HTMLElement>(".setup-where-summary");
    assert.ok(summary);
    const clickEv = new MouseEvent("click", { bubbles: true, cancelable: true });
    summary.dispatchEvent(clickEv);
    expect(clickEv.defaultPrevented).toBe(true);
    expect(callbacks.onToggleSettingsFinder).toHaveBeenCalledWith(false);

    // Open Settings Hub button fires callback.
    host.querySelector<HTMLButtonElement>("[data-where-open-hub]")?.click();
    expect(callbacks.onOpenSettingsHub).toHaveBeenCalledTimes(1);

    // Search input and clear callbacks.
    const input = host.querySelector<HTMLInputElement>("#in-where-search");
    assert.ok(input);
    input.value = "exhaust";
    input.dispatchEvent(new Event("input"));
    expect(callbacks.onSettingsQueryInput).toHaveBeenCalledWith("exhaust");
    host.querySelector<HTMLButtonElement>("[data-where-clear]")?.click();
    expect(callbacks.onClearSettingsQuery).toHaveBeenCalledTimes(1);

    // Source filter chips: All + toggling specific source on and off.
    host.querySelector<HTMLButtonElement>('[data-where-source-filter="all"]')?.click();
    expect(callbacks.onSelectSettingsSource).toHaveBeenNthCalledWith(1, null);
    host.querySelector<HTMLButtonElement>('[data-where-source-filter="settings_hub"]')?.click();
    expect(callbacks.onSelectSettingsSource).toHaveBeenNthCalledWith(2, "settings_hub");

    // Active source chip toggles off to null on second click.
    const { host: activeSrcHost, callbacks: activeSrcCbs } = renderTab({
      loc: EN_LOCALE,
      settingsFinderOpen: true,
      settingsFinderQuery: "quiet",
      settingsFinderSource: "settings_hub",
    });
    const activeChip = activeSrcHost.querySelector<HTMLButtonElement>(
      '[data-where-source-filter="settings_hub"]',
    );
    assert.ok(activeChip);
    expect(activeChip.getAttribute("aria-pressed")).toBe("true");
    activeChip.click();
    expect(activeSrcCbs.onSelectSettingsSource).toHaveBeenCalledWith(null);

    // Unmatched filter shows role=status empty state + reset button clearing both source & query.
    const { host: emptyMatchHost, callbacks: emptyMatchCbs } = renderTab({
      loc: EN_LOCALE,
      settingsFinderOpen: true,
      settingsFinderQuery: "zzz_no_match",
      settingsFinderSource: "subentry",
    });
    expect(emptyMatchHost.querySelector(".setup-where-empty-msg")?.getAttribute("role")).toBe(
      "status",
    );
    emptyMatchHost.querySelector<HTMLButtonElement>("[data-where-reset]")?.click();
    expect(emptyMatchCbs.onSelectSettingsSource).toHaveBeenCalledWith(null);
    expect(emptyMatchCbs.onClearSettingsQuery).toHaveBeenCalledTimes(1);
  });

  it("clears search on unmodified Escape inside .setup-where-search-row and ignores empty/composing/modified/outside Escape", () => {
    const { host, callbacks } = renderTab({
      loc: EN_LOCALE,
      settingsFinderOpen: true,
      settingsFinderQuery: "vpd",
    });

    const input = host.querySelector<HTMLInputElement>("#in-where-search");
    const clearBtn = host.querySelector<HTMLButtonElement>("[data-where-clear]");
    const filterChip = host.querySelector<HTMLButtonElement>('[data-where-source-filter="all"]');
    assert.ok(input);
    assert.ok(clearBtn);
    assert.ok(filterChip);

    // Ignored cases: non-Escape, IME composing, modifier keys, Escape outside .setup-where-search-row.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", altKey: true, bubbles: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true, bubbles: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", metaKey: true, bubbles: true }),
    );
    filterChip.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(callbacks.onClearSettingsQuery).not.toHaveBeenCalled();

    // Valid Escape inside input prevents default and stops propagation.
    let hostSawEscape = false;
    host.addEventListener("keydown", () => {
      hostSawEscape = true;
    });
    const escEv = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    input.dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(true);
    expect(hostSawEscape).toBe(false);
    expect(callbacks.onClearSettingsQuery).toHaveBeenCalledTimes(1);

    // Valid Escape from the clear button inside .setup-where-search-row also clears.
    clearBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expect(callbacks.onClearSettingsQuery).toHaveBeenCalledTimes(2);

    // When query is empty, Escape does not call onClearSettingsQuery and bubbles normally.
    const { host: emptyHost, callbacks: emptyCbs } = renderTab({
      loc: EN_LOCALE,
      settingsFinderOpen: true,
      settingsFinderQuery: "",
    });
    let emptyBubbled = false;
    emptyHost.addEventListener("keydown", () => {
      emptyBubbled = true;
    });
    emptyHost
      .querySelector<HTMLInputElement>("#in-where-search")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(emptyCbs.onClearSettingsQuery).not.toHaveBeenCalled();
    expect(emptyBubbled).toBe(true);
  });

  it("hides intro row and filter bar when single-source and omits optional item fields cleanly", () => {
    const customLoc: FieldGuideLocale = {
      ...EN_LOCALE,
      ui: { ...EN_LOCALE.ui, setup_where_intro: "   " },
      settings_map: [
        {
          id: "",
          topic: "Topic Only",
          source: "options",
          path: "",
          examples: "",
          effect: "",
        },
        {
          id: "path_only",
          topic: "",
          source: "options",
          path: "Settings → Path Only",
          examples: "Only examples",
          effect: "",
        },
        {
          id: "effect_only",
          topic: "Effect Only",
          source: "options",
          path: "Settings → Effect",
          examples: "",
          effect: "Reloads",
        },
      ],
    };

    const { host } = renderTab({
      loc: customLoc,
      settingsFinderOpen: true,
      callbacks: makeCallbacks({ onOpenSettingsHub: undefined }),
    });
    expect(host.querySelector(".setup-where-intro-row")).toBeNull();
    expect(host.querySelector(".setup-where-filters")).toBeNull();
    const items = Array.from(host.querySelectorAll<HTMLElement>(".setup-where-item"));
    expect(items.length).toBe(3);
    expect(items[0].hasAttribute("data-where-id")).toBe(false);
    expect(items[0].querySelector(".setup-where-path")).toBeNull();
    expect(items[0].querySelector(".setup-where-meta")).toBeNull();
    expect(items[1].querySelector(".setup-where-examples")?.textContent).toBe("Only examples");
    expect(items[1].querySelector(".setup-where-effect")).toBeNull();
    expect(items[2].querySelector(".setup-where-examples")).toBeNull();
    expect(items[2].querySelector(".setup-where-effect")?.textContent).toBe("Reloads");
  });
});

describe("field_guide/tabs/setup.ts resilience against null, stripped, and corrupt payloads", () => {
  it("renders safe fallback labels and skips corrupt report, capability, recommendation, and settings_map items", () => {
    const { host: nullHost } = renderTab({
      loc: null as unknown as FieldGuideLocale,
      lang: "",
      reports: null as unknown as SetupAdvisorReport[],
      settingsFinderQuery: null as unknown as string,
      settingsFinderSource: "toString" as unknown as SettingsFinderSource,
    });
    expect(nullHost.querySelector(".kc-empty-state")?.textContent?.trim()).toBe(
      "No setup analysis available yet.",
    );
    expect(nullHost.querySelector(".tier-legend-title")?.textContent?.trim()).toBe(
      "Control tiers:",
    );

    // Stripped locale with German number_locale fallback (empty lang & docs_lang).
    const corruptLoc = {
      docs_lang: "",
      number_locale: "de-DE",
      decimal_sep: "",
      ui: null,
      chapters: [null],
      settings_map: [
        null,
        42,
        { id: "blank", topic: "  ", path: "  ", source: "options" },
        { id: "ok", topic: "Clean Setting", source: "settings_hub", path: "Hub" },
      ],
    } as unknown as FieldGuideLocale;

    const corruptReports = [
      null,
      "bad-report",
      {
        growbox: "",
        warmup_complete: false,
        observed_hours: 10,
        warmup_hours: 72,
        capabilities: [
          null,
          "bad-cap",
          {},
          { subsystem: "exhaust", label: "", tier: "variable", importance: "core" },
        ],
        recommendations: [
          null,
          99,
          {},
          { code: "r1", priority: "P0", title: "Fix", reason: "Now" },
        ],
      },
    ] as unknown as SetupAdvisorReport[];

    const { host: corruptHost } = renderTab({
      loc: corruptLoc,
      lang: "",
      reports: corruptReports,
      settingsFinderOpen: true,
    });
    expect(corruptHost.querySelectorAll("article.setup-report").length).toBe(1);
    expect(corruptHost.querySelector(".setup-report-title")?.textContent?.trim()).toBe(
      "My Setup & Hardware Advisor",
    );
    expect(corruptHost.querySelectorAll("tbody tr").length).toBe(1);
    expect(corruptHost.querySelector(".setup-sub-name")?.textContent?.trim()).toBe("exhaust");
    expect(corruptHost.querySelectorAll(".setup-rec-item").length).toBe(1);
    expect(corruptHost.querySelectorAll(".setup-where-item").length).toBe(1);
    // German decimal separator & Std. inferred from number_locale when lang & docs_lang are empty.
    expect(corruptHost.querySelector(".setup-warmup-stat")?.textContent?.trim()).toBe(
      "10,0 / 72\u00a0Std. (14\u00a0%)",
    );
  });
});
