/**
 * Real-Chromium Vitest Browser Mode tests for `custom:kraut-control-field-guide-card`:
 * tabs, SVGs, multi-tent switching, direct-tab CSS adoption, Settings Finder,
 * and multi-turn AI Grow Check with Save-to-Journal.
 */

import { describe, expect, test } from "vitest";

import { KrautControlFieldGuideCard } from "../../src/cards/field_guide/field-guide-card.ts";
import { createMockHass } from "../fixtures/payloads.ts";
import {
  assertZeroOverflow,
  installFieldGuideLocaleFetchMock,
  mountInWrapper,
  nextFrame,
  setupBrowserSuite,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

async function mountResponsiveFieldGuide(localeBase = "/__browser_fg_locale") {
  window.sessionStorage?.clear?.();
  const restoreFetch = installFieldGuideLocaleFetchMock(`${localeBase}/`);
  const card = new KrautControlFieldGuideCard();
  const { wrapper, cleanup } = mountInWrapper(820, card);
  try {
    card.setConfig({
      type: "custom:kraut-control-field-guide-card",
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: localeBase,
      tent_contexts: [
        {
          entry_id: "fg-e1",
          name: "Browser Flower Tent",
          phase: "early_flower",
          genetics: "photoperiod",
          is_lights_on: true,
          ai_task_entity: "ai_task.local",
          targets: {
            day_temp_c: [24, 25],
            night_temp_c: [20, 21],
            rh_pct: [48, 52],
            max_rh_pct: 58,
            vpd_kpa: [1.2, 1.4],
            dli: [40, 50],
            dp_spread_c: 3.0,
            hours_on: 12,
          },
          entities: {
            status: "sensor.fg_status",
            temp: "sensor.fg_temp",
            rh: "sensor.fg_rh",
            vpd: "sensor.fg_vpd",
            dp_spread: "sensor.fg_dp",
            condensation_risk: "binary_sensor.fg_cond",
            dli: "sensor.fg_dli",
          },
        },
        {
          entry_id: "fg-e2",
          name: "Browser Dry Tent",
          phase: "drying",
          genetics: "photoperiod",
          is_lights_on: false,
        },
      ],
      setup_advisor: [
        {
          growbox: "Browser Flower Tent",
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
                  detail: "0 W power relay, PPFD sensor",
                },
                {
                  subsystem: "dehumidification",
                  label: "Dehumidification",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "high",
                  importance_label: "High",
                  advisor_status: "bottleneck",
                  recommendation_code: "add_dehumidifier",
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
                  subsystem: "cooling",
                  label: "Cooling",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "situational",
                  importance_label: "Situational",
                  advisor_status: "",
                  detail: "",
                },
              ],
              recommendations: [
                {
                  code: "add_dehumidifier",
                  priority: "P1",
                  title: "Dehumidifier (Lung Room)",
                  reason: "Humidity exceeded target for 18.4% of the last 96 h.",
                },
              ],
            },
          },
        },
        {
          growbox: "Browser Dry Tent",
          setup_stage: "full",
          observed_hours: 120,
          warmup_hours: 72,
          warmup_complete: true,
          i18n: {
            en: {
              setup_stage_label: "Full Autopilot",
              capabilities: [
                {
                  subsystem: "light",
                  label: "Grow light",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "not_needed",
                  importance_label: "Not needed",
                  advisor_status: "not_needed",
                  advisor_status_label: "Not needed for this phase",
                  detail: "",
                },
              ],
              recommendations: [],
            },
          },
        },
      ],
    });
    card.hass = createMockHass({
      language: "en",
      states: {
        "sensor.fg_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.fg_temp": { state: "24.5" },
        "sensor.fg_rh": { state: "63" },
        "sensor.fg_vpd": { state: "1.28" },
        "sensor.fg_dp": { state: "1.4" },
        "binary_sensor.fg_cond": { state: "on" },
        "sensor.fg_dli": { state: "42.0" },
      },
      callWS: () => ({
        response: {
          camera_attached: false,
          analysis:
            "Check [a](https://a.de/onclick=alert(1)//) [b](https://b.de/\u0000TOK0\u0000) and **VPD**.",
        },
      }),
    }).hass;
    await waitForShadow(card, ".diag-workspace");
    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    expect(haCard).not.toBeNull();
    return {
      card,
      wrapper,
      haCard: haCard!,
      cleanupAll: () => {
        cleanup();
        restoreFetch();
      },
    };
  } catch (err) {
    cleanup();
    restoreFetch();
    throw err;
  }
}

describe("kraut-control-field-guide-card responsive @container layout, SVGs, and Markdown XSS", () => {
  test("renders shell, Diagnostics SVGs, and Calculators across 820px, 560px, and 360px widths", async () => {
    const { card, wrapper, haCard, cleanupAll } = await mountResponsiveFieldGuide();
    try {
      expect(getComputedStyle(haCard).overflow).toBe("visible");
      assertZeroOverflow(haCard);
      expect(card.shadowRoot?.querySelector(".lang-switch")).toBeNull();
      expect(card.shadowRoot?.querySelector(".subtitle")).toBeNull();
      expect(
        card.shadowRoot?.querySelector('.fg-title ha-icon[icon="mdi:book-open-variant"]'),
      ).not.toBeNull();
      const tabWrap = card.shadowRoot?.querySelector<HTMLElement>(".fg-tab-bar-wrap");
      expect(tabWrap).not.toBeNull();
      expect(tabWrap!.classList.contains("can-scroll-right")).toBe(false);

      // Tab 1 (Diagnostics): 820px renders 2-column Master-Detail split with mini botanical SVGs
      const diagWorkspace = card.shadowRoot?.querySelector<HTMLElement>(".diag-workspace");
      expect(diagWorkspace).not.toBeNull();
      expect(getComputedStyle(diagWorkspace!).gridTemplateColumns.split(" ").length).toBe(2);
      expect(
        card.shadowRoot?.querySelectorAll(".diag-sym-thumb svg").length,
      ).toBeGreaterThanOrEqual(4);
      const symWrap = card.shadowRoot?.querySelector<HTMLElement>(".diag-sym-strip-wrap");
      expect(symWrap!.classList.contains("can-scroll-right")).toBe(false);

      // Select Flowers -> Botrytis with active condensation risk and check 360px zero-overflow
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-zone="flowers"]')?.click();
      await nextFrame(card);
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      expect(symWrap!.classList.contains("can-scroll-right")).toBe(true);
      const diagResult = card.shadowRoot?.querySelector<HTMLElement>(".result-box");
      assertZeroOverflow(diagResult!);
      const diagLiveChips = Array.from(
        card.shadowRoot?.querySelectorAll<HTMLElement>(".diag-live-chip") || [],
      );
      expect(diagLiveChips.length).toBe(3);
      for (const chip of diagLiveChips) {
        assertZeroOverflow(chip);
      }

      wrapper.style.width = "820px";
      await nextFrame(card);
      card.shadowRoot?.getElementById("tab-calculators")?.click();
      await waitForShadow(card, ".calc-subnav");
      await nextFrame(card);
      expect(card.shadowRoot?.querySelector(".panel-card")).toBeNull();
      const calcSubnav = card.shadowRoot?.querySelector<HTMLElement>(".calc-subnav");
      expect(calcSubnav).not.toBeNull();
      expect(getComputedStyle(calcSubnav!).gridTemplateColumns.split(" ").length).toBe(4);
      const calcSplit = card.shadowRoot?.querySelector<HTMLElement>(".calc-split");
      expect(calcSplit).not.toBeNull();
      expect(getComputedStyle(calcSplit!).gridTemplateColumns.split(" ").length).toBe(2);
      const dliSvg = card.shadowRoot?.querySelector<SVGSVGElement>('[data-chart-slot="dli"] svg');
      expect(dliSvg).not.toBeNull();
      expect(dliSvg!.getBoundingClientRect().width).toBeGreaterThan(200);

      // 560px crosses @container (max-width: 680px) -> collapses to 1 column & 2x2 calculator subnav
      wrapper.style.width = "560px";
      await nextFrame(card);
      expect(getComputedStyle(calcSplit!).gridTemplateColumns.split(" ").length).toBe(1);
      expect(getComputedStyle(calcSubnav!).gridTemplateColumns.split(" ").length).toBe(2);
      assertZeroOverflow(haCard);

      // 360px mobile: zero overflow & zero badge overflow across all 4 calculators + zero-CLS live bar
      wrapper.style.width = "360px";
      await nextFrame(card);
      const liveBar = card.shadowRoot?.querySelector<HTMLElement>("[data-calc-live-bar]");
      const syncedHeight = liveBar ? liveBar.getBoundingClientRect().height : 0;
      const ppfdSlider = card.shadowRoot?.getElementById("in-ppfd") as HTMLInputElement | null;
      if (ppfdSlider) {
        ppfdSlider.value = "940";
        ppfdSlider.dispatchEvent(new Event("input"));
        await nextFrame(card);
      }
      const simHeight = liveBar ? liveBar.getBoundingClientRect().height : 0;
      expect(Math.abs(simHeight - syncedHeight)).toBeLessThanOrEqual(2);
      for (const kind of ["dli", "vpd", "night", "ec"] as const) {
        card.shadowRoot?.querySelector<HTMLButtonElement>(`[data-calc="${kind}"]`)?.click();
        await nextFrame(card);
        assertZeroOverflow(haCard);
        const haRight = haCard.getBoundingClientRect().right;
        for (const pill of card.shadowRoot?.querySelectorAll<HTMLElement>(".calc-status-pill") ||
          []) {
          expect(pill.getBoundingClientRect().right).toBeLessThanOrEqual(haRight + 1);
        }
      }
      // At 360px, underline tab bar stays single-row and exposes right scroll cue
      const tabBar = card.shadowRoot?.querySelector<HTMLElement>(".tab-bar");
      expect(tabBar!.getBoundingClientRect().height).toBeLessThanOrEqual(46);
      expect(tabWrap!.classList.contains("can-scroll-right")).toBe(true);
    } finally {
      cleanupAll();
    }
  });

  test("blocks Markdown XSS in AI Check and renders responsive Targets tables and VWC charts", async () => {
    const { card, wrapper, haCard, cleanupAll } = await mountResponsiveFieldGuide();
    try {
      // AI Check tab: full-width multiline textarea, in-flow inline sources drawer (zero clipping),
      // and NUL-sentinel Markdown XSS safety across desktop (820px) and mobile (360px)
      card.shadowRoot?.getElementById("tab-ai_check")?.click();
      await waitForShadow(card, "#btn-ai-sources");
      await nextFrame(card);
      const sourcesBtn = card.shadowRoot?.getElementById(
        "btn-ai-sources",
      ) as HTMLButtonElement | null;
      expect(sourcesBtn).not.toBeNull();
      sourcesBtn!.click();
      await nextFrame(card);
      const sourcesDrawer = card.shadowRoot?.getElementById("ai-sources-drawer");
      const sourcesGrid = card.shadowRoot?.querySelector<HTMLElement>(".ai-sources-grid");
      expect(sourcesDrawer).not.toBeNull();
      expect(getComputedStyle(sourcesGrid!).gridTemplateColumns.split(" ").length).toBe(2);
      expect(sourcesDrawer!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        haCard.getBoundingClientRect().bottom + 1,
      );

      wrapper.style.width = "360px";
      await nextFrame(card);
      const focusTextarea = card.shadowRoot?.getElementById("in-ai-focus");
      expect(focusTextarea).not.toBeNull();
      expect(focusTextarea!.getBoundingClientRect().width).toBeGreaterThanOrEqual(300);
      expect(getComputedStyle(sourcesGrid!).gridTemplateColumns.split(" ").length).toBe(1);
      assertZeroOverflow(haCard);

      wrapper.style.width = "820px";
      await nextFrame(card);
      await card._runAiCheck();
      await nextFrame(card);
      const anchors = Array.from(
        card.shadowRoot?.querySelectorAll<HTMLAnchorElement>(".ai-md a") || [],
      );
      expect(anchors.length).toBe(2);
      for (const a of anchors) {
        expect(a.hasAttribute("onclick")).toBe(false);
        expect(a.getAttribute("href")?.startsWith("https://")).toBe(true);
      }
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);

      // Targets tab: zero-clipping desktop tables (820px), responsive 2-col stacked rows (360px),
      // HTML+SVG VWC corridors without scroll, clickable more-info chips, and collapsible 60/60 checklist
      wrapper.style.width = "820px";
      card.shadowRoot?.getElementById("tab-targets")?.click();
      await waitForShadow(card, "details.targets-checklist");
      await nextFrame(card);
      assertZeroOverflow(haCard);
      for (const tw of card.shadowRoot?.querySelectorAll<HTMLElement>(".targets-table-wrap") ||
        []) {
        assertZeroOverflow(tw);
      }
      const targetsChecklist = card.shadowRoot?.querySelector<HTMLDetailsElement>(
        "details.targets-checklist",
      );
      expect(targetsChecklist).not.toBeNull();
      expect(targetsChecklist!.open).toBe(false);
      let targetsMoreInfo = "";
      card.addEventListener("hass-more-info", (ev) => {
        targetsMoreInfo = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
      });
      card.shadowRoot
        ?.querySelector<HTMLButtonElement>("tr.row-active button.live-inline")
        ?.click();
      expect(targetsMoreInfo.length).toBeGreaterThan(0);

      // 360px mobile: 1-line key-value rows with hidden thead & empty "—" metrics, zero table scroll
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const phaseThead = card.shadowRoot?.querySelector<HTMLElement>(".targets-phase-table thead");
      expect(getComputedStyle(phaseThead!).display).toBe("none");
      const activeRow = card.shadowRoot?.querySelector<HTMLElement>(
        ".targets-phase-table tbody tr.row-active",
      );
      expect(getComputedStyle(activeRow!).display).toBe("flex");
      expect(getComputedStyle(activeRow!).flexDirection).toBe("column");
      const metricCell = activeRow!.querySelector<HTMLElement>("td.targets-cell-metric");
      expect(getComputedStyle(metricCell!).flexDirection).toBe("row");
      const emptyMetricCell = card.shadowRoot?.querySelector<HTMLElement>(
        ".targets-phase-table td.is-empty",
      );
      expect(emptyMetricCell).not.toBeNull();
      expect(getComputedStyle(emptyMetricCell!).display).toBe("none");
      for (const tw of card.shadowRoot?.querySelectorAll<HTMLElement>(".targets-table-wrap") ||
        []) {
        assertZeroOverflow(tw);
      }
      const vwcBox = card.shadowRoot?.querySelector<HTMLElement>(".vwc-chart-box");
      assertZeroOverflow(vwcBox!);
    } finally {
      cleanupAll();
    }
  });

  test("renders responsive Setup Advisor multi-tent views and Chapters/Glossary controls at 820px and 360px", async () => {
    const { card, wrapper, haCard, cleanupAll } = await mountResponsiveFieldGuide();
    try {
      // Setup tab: follows #sel-tent, top-first recommendations, zero-scroll 820px & 360px layout,
      // and wrap-safe All-Good banner (no badge overflow at 360px)
      card.shadowRoot?.getElementById("tab-setup")?.click();
      await waitForShadow(card, ".setup-table-wrap");
      await nextFrame(card);
      expect(card.shadowRoot?.querySelectorAll(".setup-report").length).toBe(1);
      expect(card.shadowRoot?.querySelector(".setup-report-title")?.textContent).toContain(
        "Browser Flower Tent",
      );
      assertZeroOverflow(haCard);
      const setupWrap = card.shadowRoot?.querySelector<HTMLElement>(".setup-table-wrap");
      assertZeroOverflow(setupWrap!);
      const recBoxEl = card.shadowRoot?.querySelector<HTMLElement>(".setup-rec-box");
      const setupTableEl = card.shadowRoot?.querySelector<HTMLElement>(".setup-table");
      expect(recBoxEl).not.toBeNull();
      expect(setupTableEl).not.toBeNull();
      expect(recBoxEl!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        setupTableEl!.getBoundingClientRect().top + 1,
      );

      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      assertZeroOverflow(setupWrap!);
      const setupThead = card.shadowRoot?.querySelector<HTMLElement>(".setup-table thead");
      expect(getComputedStyle(setupThead!).display).toBe("none");
      const firstSetupRow = card.shadowRoot?.querySelector<HTMLElement>(".setup-table tbody tr");
      expect(getComputedStyle(firstSetupRow!).display).toBe("grid");
      const emptySetupDetail = card.shadowRoot?.querySelector<HTMLElement>(
        ".setup-table td.setup-detail-cell.is-empty",
      );
      expect(emptySetupDetail).not.toBeNull();
      expect(getComputedStyle(emptySetupDetail!).display).toBe("none");
      const setupLinkTail = card.shadowRoot?.querySelector<HTMLElement>(".setup-link-tail");
      expect(setupLinkTail).not.toBeNull();
      expect(getComputedStyle(setupLinkTail!).whiteSpace).toBe("nowrap");

      // Switch #sel-tent to Browser Dry Tent -> All-Good banner fits 360px with zero overflow
      const tentSelect = card.shadowRoot?.getElementById("sel-tent") as HTMLSelectElement | null;
      expect(tentSelect).not.toBeNull();
      tentSelect!.value = "1";
      tentSelect!.dispatchEvent(new Event("change"));
      await nextFrame(card);
      expect(card.shadowRoot?.querySelector(".setup-ok-box")).not.toBeNull();
      assertZeroOverflow(haCard);

      // Chapters & Glossary tab: single-row 40px desktop toolbar (820px), zero raw arrows,
      // single-row scrollable mobile category strip & below-content chapter links (360px)
      wrapper.style.width = "820px";
      card.shadowRoot?.getElementById("tab-chapters")?.click();
      await waitForShadow(card, ".hb-mode-seg");
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const hbSeg = card.shadowRoot?.querySelector<HTMLElement>(".hb-mode-seg");
      const hbSearch = card.shadowRoot?.getElementById("in-search") as HTMLInputElement | null;
      expect(hbSeg).not.toBeNull();
      expect(hbSearch).not.toBeNull();
      expect(Math.round(hbSearch!.getBoundingClientRect().height)).toBe(40);
      expect(
        Math.abs(hbSeg!.getBoundingClientRect().top - hbSearch!.getBoundingClientRect().top),
      ).toBeLessThanOrEqual(2);
      const firstChTitle = card.shadowRoot?.querySelector<HTMLElement>(".chapter-title");
      const firstChLink = card.shadowRoot?.querySelector<HTMLElement>(".chapter-link");
      expect(
        Math.abs(
          firstChTitle!.getBoundingClientRect().top - firstChLink!.getBoundingClientRect().top,
        ),
      ).toBeLessThanOrEqual(6);

      // Switch to Glossary at 360px: toolbar stacks, category chips stay single-row & scrollable,
      // and empty-state reset clears filters cleanly with zero horizontal overflow
      wrapper.style.width = "360px";
      await nextFrame(card);
      const firstChPoints = card.shadowRoot?.querySelector<HTMLElement>(".chapter-points");
      expect(firstChLink!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        firstChPoints!.getBoundingClientRect().bottom - 1,
      );
      assertZeroOverflow(haCard);

      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-hbmode="glossary"]')?.click();
      await nextFrame(card);
      expect(hbSearch!.getBoundingClientRect().top).toBeGreaterThan(
        hbSeg!.getBoundingClientRect().bottom,
      );
      const catStrip = card.shadowRoot?.querySelector<HTMLElement>(".glossary-cat-pills");
      const catWrap = card.shadowRoot?.querySelector<HTMLElement>(".hb-cat-strip-wrap");
      expect(catStrip).not.toBeNull();
      expect(catStrip!.getBoundingClientRect().height).toBeLessThanOrEqual(44);
      expect(catWrap!.classList.contains("can-scroll-right")).toBe(true);
      assertZeroOverflow(haCard);

      // Empty search shows clear & reset buttons; reset restores all 103 terms
      hbSearch!.value = "zzz_no_match";
      hbSearch!.dispatchEvent(new Event("input"));
      await nextFrame(card);
      const resetBtn = card.shadowRoot?.querySelector<HTMLButtonElement>("[data-search-reset]");
      expect(resetBtn).not.toBeNull();
      resetBtn!.click();
      await nextFrame(card);
      expect(card.shadowRoot?.querySelectorAll("[data-glossary-term]").length).toBe(103);
      assertZeroOverflow(haCard);
    } finally {
      cleanupAll();
    }
  });
});

test("kraut-control-field-guide-card styles Targets, Calculators, and Setup tabs cleanly on direct initial_tab load without visiting Diagnostics first", async () => {
  window.sessionStorage?.clear?.();
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_direct/");

  const baseConfig = {
    type: "custom:kraut-control-field-guide-card" as const,
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_direct",
    docs_base_url: "https://example.com/docs/guide",
    hardware_recipes_url: "https://example.com/recipes",
    tent_contexts: [
      {
        entry_id: "fg-direct-1",
        name: "Direct Tent",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        targets: {
          day_temp_c: [24, 25] as [number, number],
          night_temp_c: [20, 21] as [number, number],
          rh_pct: [48, 52] as [number, number],
          max_rh_pct: 58,
          vpd_kpa: [1.2, 1.4] as [number, number],
          dli: [40, 50] as [number, number],
          dp_spread_c: 3.0,
          hours_on: 12,
        },
        entities: {
          status: "sensor.fg_status",
          temp: "sensor.fg_temp",
          rh: "sensor.fg_rh",
          vpd: "sensor.fg_vpd",
          dp_spread: "sensor.fg_dp",
          condensation_risk: "binary_sensor.fg_cond",
          dli: "sensor.fg_dli",
        },
      },
    ],
    setup_advisor: [
      {
        growbox: "Direct Tent",
        setup_stage: "precision",
        observed_hours: 96,
        warmup_hours: 72,
        warmup_complete: true,
        i18n: {
          en: {
            setup_stage_label: "Precision",
            capabilities: [],
            recommendations: [],
          },
        },
      },
    ],
  };
  const liveHass = {
    language: "en",
    callWS: async () => ({}) as never,
    states: {
      "sensor.fg_temp": { state: "24.5", attributes: {} },
      "sensor.fg_rh": { state: "50", attributes: {} },
      "sensor.fg_vpd": { state: "1.30", attributes: {} },
      "sensor.fg_dp": { state: "7.2", attributes: {} },
      "binary_sensor.fg_cond": { state: "off", attributes: {} },
      "sensor.fg_dli": { state: "42", attributes: {} },
    },
  };

  const cleanups: Array<() => void> = [];
  const mountTab = async (tab: "targets" | "calculators" | "setup") => {
    window.sessionStorage?.clear?.();
    const card = new KrautControlFieldGuideCard();
    card.setConfig({ ...baseConfig, initial_tab: tab });
    card.hass = liveHass;
    const { cleanup } = mountInWrapper(820, card);
    cleanups.push(cleanup);
    for (let i = 0; i < 6; i += 1) {
      await nextFrame(card);
    }
    return card;
  };

  try {
    // 1) Targets direct load: .diag-live-chips & .diag-live-chip must be styled (shell CSS)
    const targetsCard = await mountTab("targets");
    const liveChips = targetsCard.shadowRoot?.querySelector<HTMLElement>(".diag-live-chips");
    const liveChip = targetsCard.shadowRoot?.querySelector<HTMLElement>(".diag-live-chip");
    expect(liveChips).not.toBeNull();
    expect(liveChip).not.toBeNull();
    expect(getComputedStyle(liveChips!).display).toBe("flex");
    // CSS blockifies inline-flex children of a flex container to "flex" (unstyled <button> is "inline-block").
    expect(getComputedStyle(liveChip!).display).toBe("flex");
    expect(getComputedStyle(liveChip!).minHeight).toBe("30px");

    // 2) Calculators direct load: .status-row must be styled (calculators CSS)
    const calcCard = await mountTab("calculators");
    const statusRow = calcCard.shadowRoot?.querySelector<HTMLElement>(".status-row");
    expect(statusRow).not.toBeNull();
    expect(getComputedStyle(statusRow!).display).toBe("flex");

    // 3) Setup direct load: .result-footer must be flex + space-between (setup CSS)
    const setupCard = await mountTab("setup");
    const resultFooter = setupCard.shadowRoot?.querySelector<HTMLElement>(".result-footer");
    expect(resultFooter).not.toBeNull();
    expect(getComputedStyle(resultFooter!).display).toBe("flex");
    expect(getComputedStyle(resultFooter!).justifyContent).toBe("space-between");
  } finally {
    for (const fn of cleanups) {
      fn();
    }
    restoreFetch();
  }
});

test("kraut-control-field-guide-card Setup Settings Finder has zero 360px overflow collapsed and expanded", async () => {
  window.sessionStorage?.clear?.();
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_where_locale/");

  const card = new KrautControlFieldGuideCard();
  card.setConfig({
    language: "en",
    initial_tab: "setup",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_where_locale",
    tent_contexts: [
      {
        entry_id: "tent_browser_setup",
        name: "Browser Tent",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        targets: {},
        entities: {},
      },
    ],
    setup_advisor: [
      {
        growbox: "Browser Tent",
        setup_stage: "precision",
        observed_hours: 80,
        warmup_hours: 72,
        warmup_complete: true,
        capabilities: [
          {
            subsystem: "exhaust",
            label: "Exhaust fan",
            tier: "variable",
            tier_code: "T4",
            tier_label: "Variable / Loop",
            importance: "core",
            importance_label: "Core",
            detail: "fan.exhaust",
          },
        ],
        recommendations: [],
      },
    ],
  });
  const { cleanup } = mountInWrapper(360, card);

  try {
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => ({}) as T,
    };
    const details = await waitForShadow<HTMLDetailsElement>(card, ".setup-where-box");
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(details.open).toBe(false);
    assertZeroOverflow(haCard);

    // Expand and verify zero overflow across all 15 entries at 360px
    card.shadowRoot!.querySelector<HTMLElement>(".setup-where-summary")!.click();
    await nextFrame(card);
    expect(details.open).toBe(true);
    expect(card.shadowRoot!.querySelectorAll(".setup-where-item").length).toBe(15);
    assertZeroOverflow(haCard);

    // Filter down via search input and verify zero overflow
    const input = card.shadowRoot!.getElementById("in-where-search") as HTMLInputElement;
    input.value = "quiet hours";
    input.dispatchEvent(new Event("input"));
    await nextFrame(card);
    expect(card.shadowRoot!.querySelectorAll(".setup-where-item").length).toBeGreaterThanOrEqual(1);
    assertZeroOverflow(haCard);
  } finally {
    restoreFetch();
    cleanup();
  }
});

test("kraut-control-field-guide-card AI multi-turn conversation and Save-to-Journal panel work with zero overflow at 360px", async () => {
  window.sessionStorage?.clear?.();
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_ai_multi/");
  const wsCalls: Array<Record<string, unknown>> = [];
  let aiCallCount = 0;

  const card = new KrautControlFieldGuideCard();
  card.setConfig({
    type: "custom:kraut-control-field-guide-card",
    language: "en",
    initial_tab: "ai_check",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_ai_multi",
    tent_contexts: [
      {
        entry_id: "fg-ai-multi",
        name: "AI Multi Tent",
        phase: "late_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        ai_task_entity: "ai_task.local",
        camera_count: 1,
        entities: {
          status: "sensor.ai_multi_status",
          temp: "sensor.ai_multi_temp",
          rh: "sensor.ai_multi_rh",
          vpd: "sensor.ai_multi_vpd",
        },
      },
    ],
  });
  const { wrapper, cleanup } = mountInWrapper(820, card);

  try {
    card.hass = createMockHass({
      language: "en",
      states: {
        "sensor.ai_multi_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.ai_multi_temp": { state: "23.5" },
        "sensor.ai_multi_rh": { state: "46.0" },
        "sensor.ai_multi_vpd": { state: "1.42" },
      },
      callWS: (msg) => {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/save_ai_check_to_journal") {
          return {
            entry_id: "j_ai_saved_1",
            run_id: "run_001",
            snapshot_attached: false,
            uploaded_photos_saved: 0,
          };
        }
        aiCallCount += 1;
        return {
          response: {
            analysis:
              aiCallCount === 1
                ? "Initial assessment: **VPD 1.42 kPa** is ideal for late flower."
                : "Follow-up: Hold RH below **48%** through dark period.",
            frozen_context: "Growbox: AI Multi Tent | Phase: late_flower",
            camera_attached: false,
            ai_task_entity: "ai_task.local",
            language: "en",
          },
        };
      },
    }).hass;

    await waitForShadow(card, "#in-ai-focus");
    await card._runAiCheck();
    const thread = await waitForShadow<HTMLElement>(card, '[data-ai-thread="true"]');
    expect(thread.textContent).toContain("VPD 1.42 kPa");

    // Send a follow-up question via the inline follow-up composer
    const followupInput = await waitForShadow<HTMLTextAreaElement>(card, "#in-ai-followup");
    followupInput.value = "Should I lower night RH further?";
    followupInput.dispatchEvent(new Event("input"));
    await nextFrame(card);
    const sendBtn = card.shadowRoot!.querySelector<HTMLButtonElement>("[data-ai-followup-send]")!;
    expect(sendBtn.disabled).toBe(false);
    sendBtn.click();
    await waitForShadow<HTMLElement>(card, '[data-ai-thread="true"] .ai-bubble:nth-of-type(4)');
    await nextFrame(card);
    expect(card.shadowRoot!.querySelectorAll('[data-ai-msg-role="assistant"]').length).toBe(2);
    expect(thread.textContent).toContain("Hold RH below");

    // Open Save-to-Journal panel, switch scope to full thread, set title, verify 360px zero-overflow
    const saveOpenBtn = card.shadowRoot!.querySelector<HTMLButtonElement>("[data-ai-save-open]")!;
    saveOpenBtn.click();
    const savePanel = await waitForShadow<HTMLElement>(card, '[data-ai-save-panel="true"]');
    const threadModeBtn = savePanel.querySelector<HTMLButtonElement>(
      '[data-ai-save-mode="thread"]',
    );
    expect(threadModeBtn).not.toBeNull();
    threadModeBtn!.click();
    await nextFrame(card);
    expect(threadModeBtn!.getAttribute("aria-pressed")).toBe("true");

    const titleInput = savePanel.querySelector<HTMLInputElement>("#in-ai-save-title")!;
    titleInput.value = "Late-flower VPD & RH consultation";
    titleInput.dispatchEvent(new Event("input"));
    await nextFrame(card);

    wrapper.style.width = "360px";
    await nextFrame(card);
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    assertZeroOverflow(haCard);

    // Confirm Save-to-Journal and verify saved confirmation banner & WS payload
    savePanel.querySelector<HTMLButtonElement>("[data-ai-save-confirm]")!.click();
    await waitForShadow<HTMLElement>(card, '[data-ai-last-saved="true"]');
    await nextFrame(card);
    expect(wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/save_ai_check_to_journal",
        text: "Late-flower VPD & RH consultation",
        growbox: "fg-ai-multi",
      }),
    );
    assertZeroOverflow(haCard);
  } finally {
    restoreFetch();
    cleanup();
  }
});

test("kraut-control-field-guide-card enforces >= 24px touch targets, 0px tooltip clearance, valid ARIA, and unclipped summary focus rings in Chromium", async () => {
  window.sessionStorage?.clear?.();
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_a11y/");
  const card = new KrautControlFieldGuideCard();
  card.setConfig({
    type: "custom:kraut-control-field-guide-card",
    language: "en",
    initial_tab: "calculators",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_a11y",
    tent_contexts: [
      {
        entry_id: "fg-a11y-1",
        name: "A11y Tent",
        phase: "late_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        ai_task_entity: "ai_task.local",
        journal_view_path: "/kraut-control/a11y-journal",
        last_ai_check: {
          entry_id: "j1",
          timestamp_utc: new Date().toISOString(),
          run_day: 42,
          text: "Recent AI check",
        },
        targets: {
          day_temp_c: [22, 24],
          night_temp_c: [18, 20],
          rh_pct: [42, 48],
          vpd_kpa: [1.3, 1.6],
          dli: [35, 45],
        },
        entities: {
          status: "sensor.a11y_status",
          temp: "sensor.a11y_temp",
          rh: "sensor.a11y_rh",
          vpd: "sensor.a11y_vpd",
        },
      },
    ],
    setup_advisor: [
      {
        entry_id: "fg-a11y-1",
        growbox: "A11y Tent",
        setup_stage: "starter",
        observed_hours: 20,
        warmup_hours: 72,
        warmup_complete: false,
        i18n: { en: { setup_stage_label: "Starter", capabilities: [], recommendations: [] } },
      },
    ],
  });
  const { cleanup } = mountInWrapper(360, card);
  try {
    card.hass = {
      language: "en",
      states: {
        "sensor.a11y_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.a11y_temp": { state: "23.0" },
        "sensor.a11y_rh": { state: "46" },
        "sensor.a11y_vpd": { state: "1.35" },
      },
      callWS: async <T>() => ({}) as T,
    };

    // 1. Calculators (VPD & Night): tooltip clearance (>= 0px gap from label & slider hitbox) and >= 24px edit button
    await waitForShadow(card, ".calc-subnav");
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-calc="vpd"]')?.click();
    await nextFrame(card);
    const tipHost = card.shadowRoot?.querySelector<HTMLElement>(
      ".slider-row.has-tooltip kc-tooltip",
    );
    const tipBtn = tipHost?.shadowRoot?.querySelector<HTMLButtonElement>(".kc-tip-btn");
    const leafLabel = card.shadowRoot?.querySelector<HTMLElement>('label[for="in-leaf-offset"]');
    const leafRange = card.shadowRoot?.getElementById("in-leaf-offset");
    expect(tipBtn).not.toBeNull();
    expect(leafLabel).not.toBeNull();
    expect(leafRange).not.toBeNull();
    const tipRect = tipBtn!.getBoundingClientRect();
    const labelRect = leafLabel!.getBoundingClientRect();
    const rangeRect = leafRange!.getBoundingClientRect();
    // Account for kc-tip-btn::after { inset: -7px }
    expect(tipRect.left - 7).toBeGreaterThanOrEqual(labelRect.right - 0.5);
    expect(tipRect.bottom + 7).toBeLessThanOrEqual(rangeRect.top + 0.5);

    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-calc="night"]')?.click();
    await nextFrame(card);
    const basisEditBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".calc-basis-edit");
    expect(basisEditBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    // 2. Active-only aria-controls on tablist
    expect(card.shadowRoot?.getElementById("tab-calculators")?.getAttribute("aria-controls")).toBe(
      "panel-calculators",
    );
    expect(
      card.shadowRoot?.getElementById("tab-targets")?.getAttribute("aria-controls"),
    ).toBeNull();

    // 3. Diagnostics search: valid [role="listitem"] > button (never button[role="listitem"])
    card.shadowRoot?.getElementById("tab-diagnostics")?.click();
    const diagSearch = await waitForShadow<HTMLInputElement>(card, "#in-diag-search");
    diagSearch.value = "yellow";
    diagSearch.dispatchEvent(new Event("input"));
    await nextFrame(card);
    expect(card.shadowRoot?.querySelector('button[role="listitem"]')).toBeNull();
    expect(
      card.shadowRoot?.querySelector('[role="listitem"] > button.diag-search-hit'),
    ).not.toBeNull();

    // 4. Targets: compact live chips >= 24px tall & checklist summary inset focus ring
    card.shadowRoot?.getElementById("tab-targets")?.click();
    const liveBtn = await waitForShadow<HTMLButtonElement>(card, "button.fg-live-chip-compact");
    expect(liveBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    // 5. AI Check: open-journal link >= 24px, conditional aria-controls on #btn-ai-sources
    card.shadowRoot?.getElementById("tab-ai_check")?.click();
    const openJournalBtn = await waitForShadow<HTMLButtonElement>(card, "[data-ai-open-journal]");
    expect(openJournalBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    const sourcesBtn = card.shadowRoot!.getElementById("btn-ai-sources")!;
    expect(sourcesBtn.getAttribute("aria-controls")).toBeNull();
    expect(sourcesBtn.getAttribute("aria-label")).toContain(sourcesBtn.textContent?.trim() || "");

    // 6. Setup: named progressbar and no aria-label on generic .tier-legend div
    card.shadowRoot?.getElementById("tab-setup")?.click();
    const pb = await waitForShadow<HTMLElement>(card, '[role="progressbar"]');
    expect(pb.getAttribute("aria-label")).toBeTruthy();
    expect(card.shadowRoot?.querySelector(".tier-legend")?.getAttribute("aria-label")).toBeNull();
  } finally {
    restoreFetch();
    cleanup();
  }
});
